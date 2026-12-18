import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEventListeners } from 'node:events';

import { MemoryCandidateAvailability } from '../../src/agents/candidate-availability.js';
import { responsesProducerAccountId } from '../../src/agents/llm-openai-responses-account.js';
import { InvocationService, type InvocationRequest } from '../../src/agents/invocation-service.js';
import type { CandidateRequestPlan } from '../../src/contracts/index.js';
import { AdmittedProviderTurnFailure, ProviderTurnFailure, type ObserveProviderWait, type ProviderTurnCompletion } from '../../src/contracts/index.js';
import { createInvocationServiceProvider } from '../../src/application/invocation-service-provider.js';
import type { Candidate } from '../../src/contracts/provider-candidate.js';
import type { ProviderExchangeAttempt } from '../../src/contracts/provider-exchange.js';
import { CodexCalls, handleOpenAICodexEvent } from '../../src/agents/llm-codex-parser.js';
import { LlmRequestError } from '../../src/contracts/llm-failure.js';
import { NO_FRESHNESS_EFFECTS } from '../../src/contracts/index.js';
import { chatSuccess, invocationProviderRegistry, serverUnavailable } from '../helpers/invocation-provider-fixture.js';
import { makeCodexJwt } from '../helpers/llm-test-helpers.js';
import { createProviderExchangeRecorder as realRecorder } from '../../src/agents/provider-exchange-recorder.js';
import type { LlmCompleteOptions, ProviderAttemptDiagnosticContext, PublishIntermediateFailure } from '../../src/contracts/index.js';

const candidate: Candidate = { provider: 'p', account: null, model: 'm' };
const alternate: Candidate = { provider: 'alt', account: null, model: 'm-alt' };

const soleMessageOverload = { message: 'Upstream HTTP 503: Too many concurrent requests' };
const structuredOverload = {
  type: 'authentication_error',
  code: null,
  param: null,
  message: 'authentication failed (status=503): {"error":"Too many concurrent requests"}',
};

function wrappedModel401(error: Record<string, unknown>, headers: Record<string, string> = {}): Response {
  return new Response(
    JSON.stringify({ error }),
    { status: 401, headers: { 'content-type': 'application/json', ...headers } },
  );
}

function request(chain: Candidate[] = [candidate]): InvocationRequest {
  return {
    inputId: 'agent:planner:card:1',
    agentName: 'planner',
    sessionId: 'agent:planner:card',
    systemPrompt: 'system',
    providerConversation: { sourceSessionId: 'agent:planner:card', messages: [] },
    tools: [],
    terminalToolNames: [],
    modelParams: { temperature: 0, maxTokens: 2000 },
    capabilityRequest: {},
    routePass: {kind:'ordinary',candidateChain:chain},
  };
}

const roots: string[] = [];
const published: Parameters<PublishIntermediateFailure>[0][] = [];
const publish: PublishIntermediateFailure = attempt => published.push(attempt);

async function invoke(service: InvocationService, value: InvocationRequest, signal?: AbortSignal, observeWait?: ObserveProviderWait): Promise<ProviderTurnCompletion> {
  const admission = service.preparePrimaryRequestAdmission(value);
  if (admission.kind !== 'admitted') throw new Error('Unexpected local admission failure in unavailability-wait test.');
  if (observeWait)
    return createInvocationServiceProvider(service, '/unused-execution-only')
      .executeAdmittedWithRecovery(admission, publish, signal ?? new AbortController().signal, observeWait);
  return service.executeAdmittedWithRecovery(admission, publish, signal);
}

function service(args: { chain?: Candidate[]; availability?: MemoryCandidateAvailability } = {}): InvocationService {
  const chain = args.chain ?? [candidate];
  const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-invoke-wait-'));
  roots.push(projectRoot);
  return new InvocationService({
    freshness: NO_FRESHNESS_EFFECTS,
    projectRoot,
    registry: invocationProviderRegistry(chain.length > 0 ? chain : [candidate]),
    candidateAvailability: args.availability ?? new MemoryCandidateAvailability(),
  });
}

afterEach(() => {
  published.length = 0;
  jest.useRealTimers();
  jest.restoreAllMocks();
  while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true });
});

describe('InvocationService temporary LLM unavailability wait', () => {
  it.each(['ordinary', 'summary', 'pin'] as const)('bounds reachable %s state through long outage sleeps and settlement', async route => {
    jest.useFakeTimers({ now: 0 });
    const owner = new AbortController();
    const start = route === 'pin' ? 12 : 0;
    const indexes: number[] = [];
    const bodies = new Set<string>();
    class ScriptedService extends InvocationService {
      override async executeAdmittedPlan(
        plan: CandidateRequestPlan,
        options: LlmCompleteOptions,
        _capability: object,
        context: ProviderAttemptDiagnosticContext,
      ): Promise<ProviderTurnCompletion> {
        const n = indexes.length;
        indexes.push(context.attemptIndex);
        bodies.add(plan.request.serializedBody);
        if (n === (route === 'ordinary' ? 66 : 65))
          return { result: { kind: 'message', content: 'done' }, chatFinishControl: 'absent', provider_exchanges: [exchange('ok')] };
        const originalFailure = new LlmRequestError(n === 65
          ? { kind: 'input_context_exhausted', message: 'context', provider: candidate.provider, status: 400 }
          : { kind: 'server_overloaded', message: 'busy', provider: candidate.provider, status: 503 });
        Object.defineProperty(originalFailure, 'cause', { value: { marker: `past-${n}` } });
        const attempt = { ...exchange('error'), source_input_id: options.inputId, request_params: { marker: `past-${n}` } };
        throw new ProviderTurnFailure({ failure_phase: 'provider_attempt', originalFailure, candidate, provider_exchanges: [attempt] });
      }
    }
    const svc = new ScriptedService({ projectRoot: mkdtempRoot(), freshness: NO_FRESHNESS_EFFECTS,
      registry: invocationProviderRegistry([candidate]), candidateAvailability: new MemoryCandidateAvailability() });
    // Intercept without a spy's call history; inspect only the current run.
    let live: unknown;
    const target = svc as unknown as { handleAdmittedAttemptFailure: (run: unknown, ...args: unknown[]) => unknown };
    const handle = target.handleAdmittedAttemptFailure;
    target.handleAdmittedAttemptFailure = function (run, ...args) {
      live = run;
      return handle.call(this, run, ...args);
    };
    const input = request();
    const admitted = svc.preparePrimaryRequestAdmission(input);
    const pinned = svc.preflightPinnedContentPolicyRequest({ ...input, routePass: { kind: 'pinned-content-policy-retry', candidate } });
    if (admitted.kind !== 'admitted' || pinned.kind !== 'admitted') throw new Error('Expected admission');
    const pending = (route === 'ordinary'
      ? svc.executeAdmittedWithRecovery(admitted, publish, owner.signal)
      : route === 'summary'
        ? svc.executeSummaryWithRecovery(admitted, publish, owner.signal)
        : svc.executePinnedContentPolicyRequest(pinned, { attemptIndex: start }, publish, owner.signal)
    ).catch(error => {
      if (!(error instanceof AdmittedProviderTurnFailure)) throw error;
      return error;
    });
    await jest.advanceTimersByTimeAsync(0);
    const early = retainedState(live);
    expect(early.markers).toEqual(['past-0']);
    expect(live).toMatchObject({ nextAttemptIndex: start + 1, records: [{ state: { attempts: 1 } }] });
    expect(getEventListeners(owner.signal, 'abort')).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(450_000 + 60 * 300_000);
    expect(retainedState(live)).toEqual({ ...early, markers: ['past-64'] });
    expect(getEventListeners(owner.signal, 'abort')).toHaveLength(1);
    expect(published).toMatchObject(Array.from({ length: 65 }, (_, i) => ({
      source_input_id: input.inputId, attempt_index: start + i, status: 'error', provider: candidate.provider,
      request_params: { marker: `past-${i}` },
    })));
    await jest.advanceTimersByTimeAsync(300_000);
    let result = await pending;
    if (route === 'ordinary') {
      if (!(result instanceof AdmittedProviderTurnFailure)) throw new Error('Expected context suspension');
      expect(result.turnFailure.provider_exchanges).toMatchObject([{ attempt_index: 65 }]);
      const { suspension } = result;
      const preparation = svc.prepareAdmittedRecovery({ suspension, request: input });
      for (const value of [suspension, preparation]) {
        expect(value.nextAttemptIndex).toBe(66);
        expect(value.records).toHaveLength(1);
        expect(retainedState(value).markers).toEqual(['past-65']);
      }
      result = await svc.resumeAdmittedExecution(preparation, publish, owner.signal);
    }
    const last = start + (route === 'ordinary' ? 66 : 65);
    expect(result).toMatchObject({ provider_exchanges: [{ status: 'ok', attempt_index: last }] });
    expect(retainedState(result).markers).toEqual([]);
    expect(indexes).toEqual(Array.from({ length: last - start + 1 }, (_, i) => start + i));
    expect(bodies.size).toBe(1);
    expect(getEventListeners(owner.signal, 'abort')).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('does not republish a rate limit on expiry and charges synchronous publication time only once', async () => {
    jest.useFakeTimers({ now: 0 });
    const svc = service();
    const admission = svc.preparePrimaryRequestAdmission(request());
    if (admission.kind !== 'admitted') throw new Error('Expected admission');
    const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 429, headers: { 'retry-after': '20000' } }));
    let sleeping!: () => void;
    const observed = new Promise<void>(resolve => { sleeping = resolve; });
    const waits = jest.fn<ObserveProviderWait>(() => sleeping());
    const pending = svc.executeAdmittedWithRecovery(admission, attempt => {
      publish(attempt);
      jest.setSystemTime(10_000);
    }, undefined, waits).catch(error => error);
    await observed;
    expect(published).toMatchObject([{ attempt_index: 0, response_status: 429 }]);
    expect(waits.mock.calls).toMatchObject([[{ reason: 'rate_limit', reevaluateAt: new Date(7_200_000).toISOString() }]]);
    await jest.advanceTimersByTimeAsync(7_190_000);
    expect(await pending).toMatchObject({
      failure_phase: 'provider_attempt', exhausted: true, provider_exchanges: [],
      message: 'Provider recovery exhausted: finite availability deadline reached; model attempts: 1; elapsed: 7200000 ms; last failure: rate_limit.',
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(published).toHaveLength(1);
  });

  it.each(['success', 'exhaustion'] as const)('uses finite cooling and frozen request bytes for actual HTTP 408: %s', async mode => {
    jest.useFakeTimers({ now: 0 });
    const availability = new MemoryCandidateAvailability();
    const svc = service({ availability });
    const input = request();
    const admission = svc.preparePrimaryRequestAdmission(input);
    const verdict = admission.candidates[0];
    if (admission.kind !== 'admitted' || verdict?.kind !== 'admitted') throw new Error('Expected admission');
    const sentAt: number[] = [];
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      sentAt.push(Date.now());
      return mode === 'success' && sentAt.length === 2
        ? chatSuccess('recovered')
        : new Response('request timed out', { status: 408 });
    });
    let settled = false;
    const pending = svc.executeAdmittedWithRecovery(admission, publish).catch((error: unknown) => error)
      .then(result => { settled = true; return result; });
    await jest.advanceTimersByTimeAsync(0);
    const attempts = mode === 'success' ? 2 : 4;
    for (let index = 0; index < attempts - 1; index++) {
      expect(settled).toBe(false);
      expect(fetch).toHaveBeenCalledTimes(index + 1);
      expect(availability.getEntry(candidate)).toMatchObject({
        state: 'COOLING', reason: 'server_transient', untilMs: Date.now() + 60_000,
      });
      await jest.advanceTimersByTimeAsync(59_999);
      expect(fetch).toHaveBeenCalledTimes(index + 1);
      await jest.advanceTimersByTimeAsync(1);
    }
    expect(settled).toBe(true);
    const exchanges = Array.from({ length: attempts }, (_, attempt_index) => {
      const succeeded = mode === 'success' && attempt_index === 1;
      return { source_input_id: input.inputId, attempt_index, response_status: succeeded ? 200 : 408,
        status: succeeded ? 'ok' : 'error' };
    });
    expect(published).toMatchObject(exchanges.slice(0, -1));
    if (mode === 'success') {
      expect(await pending).toMatchObject({ result: { kind: 'message', content: 'recovered' }, provider_exchanges: exchanges.slice(-1) });
    } else {
      expect(await pending).toMatchObject({
        failure_phase: 'provider_attempt',
        originalFailure: { failure: { kind: 'server_transient', status: 408 } },
        provider_exchanges: exchanges.slice(-1),
      });
    }
    await jest.advanceTimersByTimeAsync(120_000);
    expect(fetch.mock.calls.map(([, init]) => init!.body)).toEqual(Array(attempts).fill(verdict.plan.request.serializedBody));
    expect(sentAt).toEqual(Array.from({ length: attempts }, (_, index) => index * 60_000));
    expect(jest.getTimerCount()).toBe(0);
  });

  it.each([
    ['sole-message', soleMessageOverload],
    ['structured', structuredOverload],
  ] as const)('retries a %s wrapped model HTTP 401 on the same admitted bytes at 30 seconds', async (_shape, error) => {
    jest.useFakeTimers({ now: 0 });
    const availability = new MemoryCandidateAvailability();
    const failed = jest.spyOn(availability, 'markFailed');
    const succeeded = jest.spyOn(availability, 'markSucceeded');
    const svc = service({ chain: [candidate, alternate], availability });
    const input = request();
    const admission = svc.preparePrimaryRequestAdmission(input);
    const verdict = admission.candidates[0];
    if (admission.kind !== 'admitted' || verdict?.kind !== 'admitted')
      throw new Error('Expected admission');

    const waits = jest.fn<ObserveProviderWait>();
    const wait = { purpose: 'primary', reason: 'overload', outage: { attempts: 1, elapsedMs: 0, lastFailure: 'server_overloaded', eligibleAt: new Date(30_000).toISOString() }, reevaluateAt: new Date(30_000).toISOString() };
    const sentAt: number[] = [];
    const fetch = jest.spyOn(globalThis, 'fetch')
      .mockImplementationOnce(async () => {
        sentAt.push(Date.now());
        return wrappedModel401(error);
      })
      .mockImplementationOnce(async () => {
        expect(waits.mock.calls).toEqual([[wait], [null]]);
        sentAt.push(Date.now());
        return chatSuccess('recovered');
      })
      .mockRejectedValue(new Error('Unexpected extra provider attempt'));
    const pending = createInvocationServiceProvider(svc, '/unused-execution-only')
      .executeAdmittedWithRecovery(admission, publish, new AbortController().signal, waits)
      .catch((failure: unknown) => failure);

    await jest.advanceTimersByTimeAsync(0);
    const cooling = { state: 'COOLING', reason: 'server_overloaded', untilMs: 30_000 };
    expect(availability.getEntry(candidate)).toMatchObject(cooling);
    expect(availability.getEntry(alternate)).toBeUndefined();
    await jest.advanceTimersByTimeAsync(29_999);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(waits.mock.calls).toEqual([[wait]]);
    expect(succeeded).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(published).toMatchObject([{
      source_input_id: input.inputId, attempt_index: 0, provider: candidate.provider, model: candidate.model,
      status: 'error', response_status: 401, error: { status: 401 },
    }]);
    expect(await pending).toMatchObject({
      result: { kind: 'message', content: 'recovered' },
      provider_exchanges: [
        {
          source_input_id: input.inputId, attempt_index: 1, provider: candidate.provider, model: candidate.model,
          status: 'ok', response_status: 200,
        },
      ],
    });
    expect(sentAt).toEqual([0, 30_000]);
    expect(fetch.mock.calls.map(([, init]) => init!.body)).toEqual([
      verdict.plan.request.serializedBody,
      verdict.plan.request.serializedBody,
    ]);
    expect(failed.mock.calls).toEqual([[candidate, expect.objectContaining(cooling)]]);
    expect(succeeded.mock.calls).toEqual([[candidate]]);
    expect(waits.mock.calls).toEqual([[wait], [null]]);
    expect(availability.getEntry(candidate)).toMatchObject({ state: 'HEALTHY' });
    expect(availability.getEntry(alternate)).toBeUndefined();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('blocks a challenged structured model HTTP 401 for one hour without waiting or retrying', async () => {
    jest.useFakeTimers({ now: 0 });
    const availability = new MemoryCandidateAvailability();
    const failed = jest.spyOn(availability, 'markFailed');
    const succeeded = jest.spyOn(availability, 'markSucceeded');
    const waits = jest.fn<ObserveProviderWait>();
    const input = request();
    const fetch = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(wrappedModel401(structuredOverload, { 'WWW-Authenticate': '' }))
      .mockRejectedValue(new Error('Unexpected extra provider attempt'));
    const pending = invoke(service({ availability }), input, undefined, waits)
      .catch((failure: unknown) => failure);

    await jest.advanceTimersByTimeAsync(0);
    const blocked = { state: 'BLOCKED_UNTIL', reason: 'auth_permanent', untilMs: 3_600_000 };
    expect(availability.getEntry(candidate)).toMatchObject(blocked);
    expect(failed.mock.calls).toEqual([[candidate, expect.objectContaining(blocked)]]);
    expect(succeeded).not.toHaveBeenCalled();
    expect(waits).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await pending).toMatchObject({
      failure_phase: 'provider_attempt',
      originalFailure: { failure: { kind: 'auth_permanent', status: 401 } },
      provider_exchanges: [
        {
          source_input_id: input.inputId, attempt_index: 0, provider: candidate.provider, model: candidate.model,
          status: 'error', response_status: 401, error: { status: 401 },
        },
      ],
    });
  });

  it('runs real Codex HTTP-200 overload terminals beyond four attempts and two hours on frozen bytes', async () => {
    jest.useFakeTimers({ now: 0 });
    const codex = { provider: 'openai-codex', account: null, model: 'gpt-5' };
    const availability = new MemoryCandidateAvailability();
    const bodies: string[] = [];
    const sentAt: number[] = [];
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      bodies.push(init!.body as string); sentAt.push(Date.now());
      const event = bodies.length <= 30
        ? { type: 'error', error: { code: 'server_is_overloaded', message: 'busy' } }
        : { type: 'response.completed', response: { id: 'recovered-response' } };
      const message = bodies.length <= 30 ? '' : `data: ${JSON.stringify({ type: 'response.output_item.done', item: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'recovered' }] } })}\n\n`;
      return new Response(`${message}data: ${JSON.stringify(event)}\n\n`, { status: 200 });
    });
    const svc = new InvocationService({ projectRoot: mkdtempRoot(), freshness: NO_FRESHNESS_EFFECTS, candidateAvailability: availability,
      registry: invocationProviderRegistry([codex], { 'openai-codex': { transportProtocol: 'openai-codex-backend', exclusiveToolChoiceSupport: 'parallel_off' } }, { 'openai-codex': makeCodexJwt('test-account') }) });
    let settled = false;
    const pending = invoke(svc, request([codex])).then(result => { settled = true; return result; });
    await jest.advanceTimersByTimeAsync(0);
    const delays = [30_000, 60_000, 120_000, 240_000, ...Array<number>(26).fill(300_000)];
    for (const [index, delay] of delays.entries()) {
      expect(settled).toBe(false);
      expect(fetch).toHaveBeenCalledTimes(index + 1);
      expect(availability.getEntry(codex)).toMatchObject({ reason: 'server_overloaded', untilMs: Date.now() + delay });
      await jest.advanceTimersByTimeAsync(delay - 1);
      expect(fetch).toHaveBeenCalledTimes(index + 1);
      await jest.advanceTimersByTimeAsync(1);
    }
    const completion = await pending;
    expect(Date.now()).toBeGreaterThan(7_200_000);
    expect(completion.result).toMatchObject({ kind: 'message', content: 'recovered' });
    expect(completion.provider_exchanges).toHaveLength(1);
    expect(published).toHaveLength(30);
    [...published, ...completion.provider_exchanges].forEach((attempt, index) => expect(attempt).toMatchObject({ source_input_id: request().inputId, attempt_index: index, response_status: 200 }));
    expect(new Set(bodies).size).toBe(1);
    expect(sentAt.slice(1).map((time, index) => time - sentAt[index]!)).toEqual(delays);
    expect(jest.getTimerCount()).toBe(0);
  });

  it.each(['success', 'rate_limit', 'transient', 'auth'] as const)('tries admitted B promptly after A overload; B %s respects local overload authority', async outcome => {
    jest.useFakeTimers({ now: 0 });
    const sent: string[] = [];
    let aCalls = 0;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async url => {
      const provider = new URL(String(url)).hostname.split('.')[0]!; sent.push(provider);
      if (provider === 'p') {
        aCalls++;
        if (aCalls <= 6) return new Response(JSON.stringify({ error: { code: 'overloaded' } }), { status: 503 });
        return chatSuccess('A recovered');
      }
      if (outcome === 'success') return chatSuccess('B recovered');
      if (outcome === 'auth') return new Response('{}', { status: 401 });
      if (outcome === 'rate_limit') return new Response('{}', { status: 429, headers: { 'retry-after': '20000' } });
      return new Response('{}', { status: 500 });
    });
    const pending = invoke(service({ chain: [candidate, alternate] }), request([candidate, alternate]));
    const observed = pending.catch(error => error);
    await jest.advanceTimersByTimeAsync(0);
    expect(sent.slice(0, 2)).toEqual(['p', 'alt']);
    if (outcome === 'auth') expect(await observed).toMatchObject({ originalFailure: { failure: { kind: 'auth_permanent' } } });
    else {
      if (outcome !== 'success') await jest.advanceTimersByTimeAsync(1_050_000);
      expect(await observed).toMatchObject({ result: { kind: 'message', content: outcome === 'success' ? 'B recovered' : 'A recovered' } });
      if (outcome === 'transient') expect(sent.filter(p => p === 'alt')).toHaveLength(4);
    }
    expect(jest.getTimerCount()).toBe(0);
  });

  it('uses oldest-due overload order and does not let a newly cooled earlier route jump a ready later route', async () => {
    jest.useFakeTimers({ now: 0 });
    const sent: string[] = [];
    jest.spyOn(globalThis, 'fetch').mockImplementation(async url => {
      const provider = new URL(String(url)).hostname.split('.')[0]!; sent.push(provider);
      return sent.length <= 5 ? new Response(JSON.stringify({ error: { code: 'overloaded' } }), { status: 503 }) : chatSuccess('done');
    });
    const pending = invoke(service({ chain: [candidate, alternate] }), request([candidate, alternate]));
    await jest.advanceTimersByTimeAsync(90_000);
    await pending;
    expect(sent).toEqual(['p', 'alt', 'p', 'alt', 'p', 'alt']);
  });

  it('loses overload authority on later finite failures and counts only four finite failures', async () => {
    jest.useFakeTimers({ now: 0 });
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => fetch.mock.calls.length <= 6
      ? new Response(JSON.stringify({ error: { code: 'overloaded' } }), { status: 503 }) : new Response('{}', { status: 500 }));
    const caught = invoke(service(), request()).catch(error => error);
    await jest.advanceTimersByTimeAsync(1_230_000);
    expect(await caught).toMatchObject({ originalFailure: { failure: { kind: 'server_transient' } }, provider_exchanges: [{ attempt_index: 9 }] });
    expect(published).toHaveLength(9);
    expect(fetch).toHaveBeenCalledTimes(10);
    expect(jest.getTimerCount()).toBe(0);
  });

  it.each(['server_transient', 'rate_limit', 'auth_permanent', 'content_policy', 'timeout'] as const)('does not grant a later %s unlimited recovery after the finite wait horizon', async kind => {
    jest.useFakeTimers({ now: 0 });
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      if (fetch.mock.calls.length <= 30) return new Response(JSON.stringify({ error: { code: 'overloaded' } }), { status: 503 });
      if (kind === 'timeout') throw new Error('ETIMEDOUT');
      return new Response(JSON.stringify({ error: { code: kind === 'content_policy' ? 'content_filter' : 'other' } }),
        { status: kind === 'rate_limit' ? 429 : kind === 'auth_permanent' ? 401 : kind === 'content_policy' ? 400 : 500 });
    });
    const caught = invoke(service(), request()).catch(error => error);
    await jest.advanceTimersByTimeAsync(8_250_000);
    const result = await caught;
    const exhausted = kind !== 'auth_permanent' && kind !== 'content_policy';
    expect(result).toMatchObject({ exhausted, originalFailure: { failure: { kind } }, provider_exchanges: [{ attempt_index: 30 }] });
    expect(published).toHaveLength(30);
    if (exhausted) expect(result.message).toBe(`Provider recovery exhausted: finite availability deadline reached; model attempts: 31; elapsed: 8250000 ms; last failure: ${kind}.`);
    expect(fetch).toHaveBeenCalledTimes(31);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('keeps new calls on shared advice and active outages on local time despite unrelated success or a longer block', async () => {
    jest.useFakeTimers({now: 0});
    const availability = new MemoryCandidateAvailability();
    const svc = service({availability});
    const waits = jest.fn<ObserveProviderWait>();
    const freshWaits = jest.fn<ObserveProviderWait>();
    const fetch = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(serverUnavailable())
      .mockResolvedValueOnce(serverUnavailable())
      .mockImplementation(async () => chatSuccess('done'));
    const active = invoke(svc, request(), undefined, waits);
    await jest.advanceTimersByTimeAsync(0);
    const fresh = invoke(svc, {...request(), inputId: 'other-input'}, undefined, freshWaits);
    await jest.advanceTimersByTimeAsync(0);
    expect(freshWaits.mock.calls).toEqual([[{purpose: 'primary', reason: 'availability', reevaluateAt: new Date(30_000).toISOString(), outage: null}]]);
    availability.markSucceeded(candidate);
    await jest.advanceTimersByTimeAsync(29_999);
    expect(fetch).toHaveBeenCalledTimes(1);
    availability.markFailed(candidate, {state: 'BLOCKED_UNTIL', reason: 'rate_limit', untilMs: 180_000});
    await jest.advanceTimersByTimeAsync(1);
    expect(waits.mock.calls.at(-1)).toMatchObject([{outage: {attempts: 2, elapsedMs: 30_000, eligibleAt: new Date(90_000).toISOString()}}]);
    expect(availability.getEntry(candidate)?.untilMs).toBe(180_000);
    await jest.advanceTimersByTimeAsync(60_000);
    expect((await active).provider_exchanges).toMatchObject([{ attempt_index: 2 }]);
    expect(published.map(a => a.attempt_index)).toEqual([0, 1]);
    expect(fetch).toHaveBeenCalledTimes(3);
    await jest.advanceTimersByTimeAsync(90_000);
    expect((await fresh).provider_exchanges).toMatchObject([{attempt_index: 0, source_input_id: 'other-input'}]);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('does not inherit unlimited overload authority from shared availability on a fresh invocation', async () => {
    jest.useFakeTimers({ now: 0 });
    const availability = new MemoryCandidateAvailability();
    availability.markFailed(candidate, { state: 'COOLING', untilMs: 10_800_000, reason: 'server_overloaded' });
    const fetch = jest.spyOn(globalThis, 'fetch');
    const caught = invoke(service({ availability }), request()).catch(error => error);
    await jest.advanceTimersByTimeAsync(7_200_000);
    expect(await caught).toBeInstanceOf(ProviderTurnFailure);
    expect(fetch).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('carries a capped outage through mandatory compaction and rejects corrupt handoffs', async () => {
    jest.useFakeTimers({ now: 0 });
    const availability = new MemoryCandidateAvailability();
    availability.markFailed(alternate, {state: 'BLOCKED_UNTIL', reason: 'rate_limit', untilMs: 500_000});
    const svc = service({chain: [candidate, alternate], availability});
    const input = request([candidate, alternate]);
    let a = 0, b = 0;
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async url => {
      if (String(url).includes('alt.example')) return ++b === 1
        ? Response.json({ error: { code: 'context_length_exceeded' } }, {status: 400})
        : new Response('{}', {status: 429, headers: {'retry-after': '20000'}});
      return ++a <= 6 ? serverUnavailable() : chatSuccess('done');
    });
    const suspended = invoke(svc, input).catch(error => error);
    await jest.advanceTimersByTimeAsync(500_000);
    const { suspension, turnFailure } = await suspended as AdmittedProviderTurnFailure;
    expect(turnFailure.provider_exchanges).toMatchObject([{ attempt_index: 5, provider: alternate.provider }]);
    const [first, second] = suspension.records;
    if (!first || !second || first.state.kind !== 'retry_waiting' || first.state.wait !== 'outage')
      throw new Error('Expected retained outage');
    expect(first.state).toMatchObject({untilMs: 750_000, outage: {count: 5, startedMs: 0, cause: 'temporary_service'}});
    const streak = first.state.outage;
    for (const bad of [{ count: 6 }, { count: 0 }, { count: 1.5 }, { startedMs: NaN }, { cause: 'inactivity' }, { cause: 'invalid' }]) {
      const state = {...first.state, outage: {...streak, ...bad}} as typeof first.state;
      expect(() => svc.prepareAdmittedRecovery({suspension: {...suspension, records: [{...first, state}, second]}, request: input})).toThrow(/retry accounting/);
    }
    const stray = {...second, state: {...second.state, outage: streak}};
    expect(() => svc.prepareAdmittedRecovery({suspension: {...suspension, records: [first, stray]}, request: input})).toThrow(/retry accounting/);
    const preparation = svc.prepareAdmittedRecovery({suspension, request: input});
    expect(preparation.deadlineMs).toBe(7_200_000);
    const waits = jest.fn<ObserveProviderWait>();
    const pending = svc.resumeAdmittedExecution(preparation, publish, undefined, waits);
    await jest.advanceTimersByTimeAsync(0);
    expect(b).toBe(2);
    expect(waits.mock.calls.at(-1)).toMatchObject([{outage: {attempts: 5, elapsedMs: 500_000, eligibleAt: new Date(750_000).toISOString()}}]);
    await jest.advanceTimersByTimeAsync(250_000);
    expect(waits.mock.calls.at(-1)).toMatchObject([{outage: {attempts: 6, elapsedMs: 750_000, eligibleAt: new Date(1_050_000).toISOString()}}]);
    await jest.advanceTimersByTimeAsync(299_999);
    expect(fetch).toHaveBeenCalledTimes(8);
    await jest.advanceTimersByTimeAsync(1);
    expect(published.map(attempt => attempt.attempt_index)).toEqual([0,1,2,3,4,6,7]);
    expect((await pending).provider_exchanges.map(attempt => attempt.attempt_index)).toEqual([8]);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('retains finite accounting and overload due/backoff through another candidate context suspension', async () => {
    jest.useFakeTimers({ now: 0 });
    const availability = new MemoryCandidateAvailability();
    const sent: Array<[string, number]> = [];
    let aCalls = 0; let bCalls = 0;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async url => {
      const provider = new URL(String(url)).hostname.split('.')[0]!; sent.push([provider, Date.now()]);
      if (provider === 'p') {
        aCalls++;
        return aCalls <= 2 ? new Response(JSON.stringify({ error: { code: 'overloaded' } }), { status: 503 }) : chatSuccess('A recovered');
      }
      bCalls++;
      return bCalls === 1 ? new Response(JSON.stringify({ error: { code: 'context_length_exceeded' } }), { status: 400 })
        : new Response('{}', { status: 429, headers: { 'retry-after': '20000' } });
    });
    const svc = service({ chain: [candidate, alternate], availability });
    const caught = await invoke(svc, request([candidate, alternate])).catch(error => error);
    expect(caught).toBeInstanceOf(AdmittedProviderTurnFailure);
    const suspension = (caught as AdmittedProviderTurnFailure).suspension;
    expect(suspension.records.map(record => record.state)).toMatchObject([
      { kind: 'retry_waiting', wait: 'outage', attempts: 1, finiteFailures: 0, untilMs: 30_000, outage: { count: 1, startedMs: 0, cause: 'server_overloaded' } },
      { kind: 'context_failed', attempts: 1, finiteFailures: 1 },
    ]);
    const preparation = svc.prepareAdmittedRecovery({ suspension, request: request([candidate, alternate]) });
    const waits = jest.fn<ObserveProviderWait>();
    const pending = createInvocationServiceProvider(svc, '/unused-execution-only')
      .resumeAdmittedExecution(preparation, publish, new AbortController().signal, waits);
    await jest.advanceTimersByTimeAsync(90_000);
    expect((await pending).result).toMatchObject({ kind: 'message', content: 'A recovered' });
    expect(sent).toEqual([['p',0], ['alt',0], ['alt',0], ['p',30_000], ['p',90_000]]);
    expect(waits.mock.calls).toEqual([
      [{ purpose: 'primary', reason: 'overload', outage: { attempts: 1, elapsedMs: 0, lastFailure: 'server_overloaded', eligibleAt: new Date(30_000).toISOString() }, reevaluateAt: new Date(30_000).toISOString() }],
      [null],
      [{ purpose: 'primary', reason: 'overload', outage: { attempts: 2, elapsedMs: 30_000, lastFailure: 'server_overloaded', eligibleAt: new Date(90_000).toISOString() }, reevaluateAt: new Date(90_000).toISOString() }],
      [null],
    ]);
  });

  it.each([false, true])('expires a finite alternative at two hours without zero-delay spin or killing pending overload (shared initial wait=%s)', async sharedInitialWait => {
    jest.useFakeTimers({ now: 0 });
    const availability = new MemoryCandidateAvailability();
    if (sharedInitialWait) availability.markFailed(alternate, { state: 'COOLING', reason: 'server_overloaded', untilMs: 7_300_000 });
    const sent: Array<[string, number]> = [];
    let aCalls = 0;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async url => {
      const provider = new URL(String(url)).hostname.split('.')[0]!; sent.push([provider, Date.now()]);
      if (provider === 'alt') return new Response('{}', { status: 429, headers: { 'retry-after': '20000' } });
      aCalls++;
      return aCalls <= 30 ? new Response(JSON.stringify({ error: { code: 'overloaded' } }), { status: 503 }) : chatSuccess('A recovered');
    });
    const waits = jest.fn<ObserveProviderWait>();
    const pending = invoke(service({ chain: [candidate, alternate], availability }), request([candidate, alternate]), undefined, waits);
    await jest.advanceTimersByTimeAsync(7_050_000);
    expect(waits.mock.calls.at(-1)).toMatchObject([{reason: sharedInitialWait ? 'availability' : 'rate_limit', reevaluateAt: new Date(7_200_000).toISOString(),
      outage: {elapsedMs: 7_050_000, lastFailure: 'server_overloaded', eligibleAt: new Date(7_350_000).toISOString()}}]);
    await jest.advanceTimersByTimeAsync(150_000);
    expect(waits.mock.calls.at(-1)).toMatchObject([{reason: 'overload', reevaluateAt: new Date(7_350_000).toISOString(), outage: {elapsedMs: 7_200_000}}]);
    await jest.advanceTimersByTimeAsync(1_050_000);
    expect((await pending).result).toMatchObject({ kind: 'message', content: 'A recovered' });
    expect(sent.filter(([provider]) => provider === 'alt')).toEqual(sharedInitialWait ? [] : [['alt',0]]);
    expect(sent).toHaveLength(sharedInitialWait ? 31 : 32);
    expect(jest.getTimerCount()).toBe(0);
  });

  it.each([503, 401])('cancels local overload delay after HTTP %s with exact reason and no later send or availability mutation', async status => {
    jest.useFakeTimers({ now: 0 });
    const controller = new AbortController();
    const reason = new Error('stop overload');
    const availability = new MemoryCandidateAvailability();
    const failed = jest.spyOn(availability, 'markFailed');
    const succeeded = jest.spyOn(availability, 'markSucceeded');
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      status === 401
        ? wrappedModel401(soleMessageOverload)
        : new Response(JSON.stringify({ error: { code: 'overloaded' } }), { status }),
    );
    const waits = jest.fn<ObserveProviderWait>();
    const input = request();
    const caught = invoke(service({ availability }), input, controller.signal, waits).catch((error: unknown) => error);
    await jest.advanceTimersByTimeAsync(10_000);
    expect(waits.mock.calls).toEqual([[{ purpose: 'primary', reason: 'overload', outage: { attempts: 1, elapsedMs: 0, lastFailure: 'server_overloaded', eligibleAt: new Date(30_000).toISOString() }, reevaluateAt: new Date(30_000).toISOString() }]]);
    const cooling = availability.getEntry(candidate);
    expect(cooling).toMatchObject({ state: 'COOLING', reason: 'server_overloaded', untilMs: 30_000 });
    controller.abort(reason);
    const failure = await caught;
    if (!(failure instanceof ProviderTurnFailure)) throw new Error('Expected provider turn failure');
    expect(failure.originalFailure).toBe(reason);
    expect(failure.provider_exchanges).toEqual([]);
    expect(published).toMatchObject([{
      source_input_id: input.inputId, attempt_index: 0, provider: candidate.provider,
      status: 'error', response_status: status, error: { status },
    }]);
    expect(waits.mock.calls.slice(1)).toEqual([[null]]);
    await jest.advanceTimersByTimeAsync(600_000);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(failed).toHaveBeenCalledTimes(1);
    expect(succeeded).not.toHaveBeenCalled();
    expect(availability.getEntry(candidate)).toEqual(cooling);
    expect(jest.getTimerCount()).toBe(0);
  });

  it.each([503, 403, 429])('applies truthful HTTP %s plus Retry-After to real availability and retry selection', async (status) => {
    jest.useFakeTimers({ now: 1000 });
    const availability = new MemoryCandidateAvailability();
    const svc = service({ chain: [candidate, alternate], availability });
    const fetch = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('{}', { status, headers: { 'retry-after': '120' } }))
      .mockResolvedValue(chatSuccess('healthy alternate'));
    if (status === 403) {
      await expect(invoke(svc, request([candidate, alternate]))).rejects.toMatchObject({ originalFailure: { failure: { kind: 'auth_permanent', status: 403 } }, provider_exchanges: [{ response_status: 403 }] });
      expect(fetch).toHaveBeenCalledTimes(1);
    } else {
      const completion = await invoke(svc, request([candidate, alternate]));
      expect(published).toMatchObject([{ response_status: status }]);
      expect(completion.provider_exchanges).toMatchObject([{ attempt_index: 1, status: 'ok' }]);
      expect(fetch).toHaveBeenCalledTimes(2);
    }
    expect(availability.getEntry(candidate)).toMatchObject(status === 503
      ? { state: 'COOLING', untilMs: 31000, reason: 'temporary_service' }
      : status === 403
        ? { state: 'BLOCKED_UNTIL', untilMs: 3601000, reason: 'auth_permanent' }
        : { state: 'BLOCKED_UNTIL', untilMs: 121000, reason: 'rate_limit' });
  });
  it.each([
    [new DOMException('stream stopped', 'AbortError'), false],
    [Object.assign(new Error('stream stopped'), { name: 'AbortError' }), false],
    [new Error('custom owner stopped'), true],
  ] satisfies Array<[Error | DOMException, boolean]>)('preserves actual Codex adapter/runner stream cancellation evidence without retry or availability effects: %p', async (reason, abortOwner) => {
    jest.useFakeTimers({ now: 0 });
    const codex = { provider: 'openai-codex', account: null, model: 'gpt-5' };
    const availability = new MemoryCandidateAvailability();
    const failed = jest.spyOn(availability, 'markFailed');
    const succeeded = jest.spyOn(availability, 'markSucceeded');
    const controller = new AbortController();
    let firstBody!: ReadableStream<Uint8Array>;
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      firstBody = new ReadableStream<Uint8Array>({ pull(streamController) {
        if (abortOwner) controller.abort(reason);
        streamController.error(reason);
      } }, { highWaterMark: 0 });
      return new Response(firstBody, { status: 200 });
    });
    const svc = new InvocationService({ projectRoot: mkdtempRoot(), freshness: NO_FRESHNESS_EFFECTS, candidateAvailability: availability,
      registry: invocationProviderRegistry([codex], { 'openai-codex': { transportProtocol: 'openai-codex-backend', exclusiveToolChoiceSupport: 'parallel_off' } }, { 'openai-codex': makeCodexJwt('test-account') }) });
    let caught: unknown;
    const pending = invoke(svc, request([codex]), controller.signal).catch((error: unknown) => { caught = error; });
    await jest.advanceTimersByTimeAsync(0);
    expect(caught).toMatchObject({
      originalFailure: abortOwner ? reason : { failure: { kind: 'cancelled', reason: 'abort' } },
      provider_exchanges: [{ attempt_index: 0, status: 'error', error: { name: reason instanceof Error ? reason.name : 'Error', message: reason instanceof Error ? reason.message : String(reason) } }],
    });
    if (abortOwner) expect((caught as ProviderTurnFailure).originalFailure).toBe(reason);
    await pending;
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(firstBody.locked).toBe(false);
    expect(failed).not.toHaveBeenCalled();
    expect(succeeded).not.toHaveBeenCalled();
  });

  it('sends to a healthy untried alternate immediately after a real primary 503, preserving ordered evidence', async () => {
    jest.useFakeTimers({ now: 0 });
    const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(serverUnavailable()).mockResolvedValueOnce(chatSuccess('alternate'));
    const pending = invoke(service({ chain: [candidate, alternate] }), request([candidate, alternate]));
    await jest.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(published).toMatchObject([{ attempt_index: 0, provider: 'p', status: 'error', error: { status: 503 } }]);
    await expect(pending).resolves.toMatchObject({ result: { kind: 'message', content: 'alternate' }, provider_exchanges: [
      { attempt_index: 1, provider: 'alt', status: 'ok' },
    ] });
    expect(Date.now()).toBe(0);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('keeps a real earlier Codex 503 before an identity-equal stream cancellation with no later retry or availability mutation', async () => {
    jest.useFakeTimers({ now: 0 });
    const codex = { provider: 'openai-codex', account: null, model: 'gpt-5' };
    const availability = new MemoryCandidateAvailability();
    const failed = jest.spyOn(availability, 'markFailed');
    const succeeded = jest.spyOn(availability, 'markSucceeded');
    const controller = new AbortController();
    const reason = new Error('stream owner stopped');
    let body!: ReadableStream<Uint8Array>;
    const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(serverUnavailable()).mockImplementationOnce(async () => {
      body = new ReadableStream<Uint8Array>({ pull(streamController) { controller.abort(reason); streamController.error(reason); } }, { highWaterMark: 0 });
      return new Response(body, { status: 200 });
    });
    const svc = new InvocationService({ projectRoot: mkdtempRoot(), freshness: NO_FRESHNESS_EFFECTS, candidateAvailability: availability,
      registry: invocationProviderRegistry([codex], { 'openai-codex': { transportProtocol: 'openai-codex-backend', exclusiveToolChoiceSupport: 'parallel_off' } }, { 'openai-codex': makeCodexJwt('test-account') }) });
    const pending = invoke(svc, request([codex]), controller.signal);
    const rejection = expect(pending).rejects.toMatchObject({ originalFailure: reason, provider_exchanges: [
      { attempt_index: 1, status: 'error', error: { name: 'Error', message: reason.message } },
    ] });
    await jest.advanceTimersByTimeAsync(60_000);
    await rejection;
    expect(published).toMatchObject([{ attempt_index: 0, status: 'error', error: { status: 503 } }]);
    expect(body.locked).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(failed).toHaveBeenCalledTimes(1);
    expect(succeeded).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  it.each(['ordinary', 'pinned'] as const)('retains successful Responses result/private context and indexed evidence through racing abort: %s', async (route) => {
    jest.useFakeTimers({ now: 0 });
    const availability = new MemoryCandidateAvailability();
    const succeeded = jest.spyOn(availability, 'markSucceeded');
    const controller = new AbortController();
    const output = [{ type: 'reasoning', id: 'rs-1', encrypted_content: 'opaque' }, { type: 'message', id: 'msg-1', content: [{ type: 'output_text', text: 'known' }] }];
    let release!: (response: Response) => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const fetch = jest.spyOn(globalThis, 'fetch');
    if (route === 'ordinary') fetch.mockResolvedValueOnce(serverUnavailable());
    fetch.mockImplementation(() => new Promise((resolve) => { release = resolve; entered(); }));
    const svc = new InvocationService({ projectRoot: mkdtempRoot(), freshness: NO_FRESHNESS_EFFECTS, candidateAvailability: availability, registry: invocationProviderRegistry([candidate], { p: { transportProtocol: 'openai-responses' } }) });
    let pending: Promise<ProviderTurnCompletion>;
    if (route === 'ordinary') pending = invoke(svc, request([candidate]), controller.signal);
    else {
      const preflight = svc.preflightPinnedContentPolicyRequest({ ...request([candidate]), routePass: { kind: 'pinned-content-policy-retry', candidate } });
      if (preflight.kind !== 'admitted') throw new Error('Expected admitted pinned request.');
      pending = svc.executePinnedContentPolicyRequest(preflight, { attemptIndex: 0 }, publish, controller.signal);
    }
    await jest.advanceTimersByTimeAsync(route === 'ordinary' ? 60_000 : 0);
    await started;
    controller.abort(new Error('owner stopped'));
    release(new Response(JSON.stringify({ status: 'completed', output }), { status: 200 }));
    expect(published).toMatchObject(route === 'ordinary' ? [{ source_input_id: request().inputId, attempt_index: 0, status: 'error' }] : []);
    const expectedAttempts = [{ source_input_id: request().inputId, attempt_index: published.length, status: 'ok' }];
    await expect(pending).resolves.toMatchObject({ result: { kind: 'message', content: 'known' }, provider_private_context: { kind: 'openai_responses', producer_account_id: responsesProducerAccountId(candidate), source_input_id: 'agent:planner:card:1', provider: 'p', model: 'm', output }, provider_exchanges: expectedAttempts });
    expect(fetch).toHaveBeenCalledTimes(route === 'ordinary' ? 2 : 1);
    expect(succeeded).not.toHaveBeenCalled();
  });

  it('indexes an identity-equal owner cancellation without retry or availability mutation', async () => {
    const availability = new MemoryCandidateAvailability();
    const markFailed = jest.spyOn(availability, 'markFailed');
    const markSucceeded = jest.spyOn(availability, 'markSucceeded');
    const controller = new AbortController();
    const reason = new Error('owner stopped');
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      controller.abort(reason);
      throw init?.signal?.reason;
    });
    const invocation = invoke(service({ availability }), request([candidate]), controller.signal);

    await expect(invocation).rejects.toMatchObject({
      originalFailure: reason,
      provider_exchanges: [{ source_input_id: 'agent:planner:card:1', attempt_index: 0, status: 'error', error: { name: 'Error', message: 'owner stopped' } }],
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(markFailed).not.toHaveBeenCalled();
    expect(markSucceeded).not.toHaveBeenCalled();
  });

  it('keeps earlier retry evidence before a final indexed owner cancellation without another availability mutation', async () => {
    jest.useFakeTimers({ now: 0 });
    const availability = new MemoryCandidateAvailability();
    const markFailed = jest.spyOn(availability, 'markFailed');
    const markSucceeded = jest.spyOn(availability, 'markSucceeded');
    const controller = new AbortController();
    const reason = new Error('owner stopped');
    const bodies: string[] = [];
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      bodies.push(init?.body as string);
      if (fetch.mock.calls.length === 1) return serverUnavailable();
      controller.abort(reason);
      throw init?.signal?.reason;
    });
    const invocation = invoke(service({ availability }), request([candidate]), controller.signal);

    const rejection = expect(invocation).rejects.toMatchObject({
      provider_exchanges: [
        { attempt_index: 1, error: { name: 'Error', message: 'owner stopped' } },
      ],
    });
    await jest.advanceTimersByTimeAsync(60_000);
    await rejection;
    expect(published).toMatchObject([{ attempt_index: 0, error: { message: expect.stringContaining('try again'), status: 503 } }]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(bodies).toHaveLength(2);
    expect(bodies[1]).toBe(bodies[0]);
    expect(markFailed).toHaveBeenCalledTimes(1);
    expect(markSucceeded).not.toHaveBeenCalled();
  });

  it('returns a known late success without a late availability update after its owner closes', async () => {
    const availability = new MemoryCandidateAvailability();
    const controller = new AbortController();
    let release!: (value: Response) => void;
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    jest.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise((resolve) => {
      release = resolve;
      markStarted();
    }));
    const pending = invoke(service({ availability }), request([candidate]), controller.signal);
    await started;
    controller.abort(new Error('owner stopped'));
    release(chatSuccess('late'));
    await expect(pending).resolves.toMatchObject({ result: { kind: 'message', content: 'late' }, provider_exchanges: [{ attempt_index: 0, status: 'ok' }] });
    expect(availability.getEntry(candidate)).toBeUndefined();
  });

  it('waits and retries after a temporary failed candidate cools down', async () => {
    jest.useFakeTimers({ now: 0 });
    const bodies: string[] = [];
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      bodies.push(init?.body as string);
      return fetch.mock.calls.length === 1 ? serverUnavailable() : chatSuccess('ok');
    });
    const invocation = invoke(service(), request());

    await jest.advanceTimersByTimeAsync(60_000);

    await expect(invocation).resolves.toMatchObject({ result: { kind: 'message', content: 'ok' } });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(bodies).toHaveLength(2);
    expect(bodies[1]).toBe(bodies[0]);
  });

  it('terminates after four pre-provider transient attempts without waiting for the exhausted candidate cooldown', async () => {
    jest.useFakeTimers({ now: 0 });
    const availability = new MemoryCandidateAvailability();
    const failure = new LlmRequestError({ kind: 'server_transient', provider: 'p', status: 0, message: 'refresh unavailable' });
    let calls = 0;
    class ScriptedService extends InvocationService {
      override async executeAdmittedPlan(): Promise<ProviderTurnCompletion> {
        calls++;
        throw failure;
      }
    }
    const scripted = new ScriptedService({ projectRoot: mkdtempRoot(), freshness: NO_FRESHNESS_EFFECTS, registry: invocationProviderRegistry([candidate]), candidateAvailability: availability });
    const pending = invoke(scripted, request());
    const rejection = pending.then(
      () => { throw new Error('Expected exhausted pre-provider attempts to reject.'); },
      (error: unknown) => error,
    );

    await jest.advanceTimersByTimeAsync(60_000);
    await jest.advanceTimersByTimeAsync(60_000);
    await jest.advanceTimersByTimeAsync(60_000);

    const caught = await rejection;
    expect(caught).toBeInstanceOf(ProviderTurnFailure);
    expect(caught).toMatchObject({ exhausted: true, message: 'Provider recovery exhausted: no remaining eligible route or finite retry budget; model attempts: 0; elapsed: 180000 ms; last failure: server_transient.', failure_phase: 'pre_provider', provider_exchanges: [] });
    expect((caught as ProviderTurnFailure).originalFailure).toBe(failure);
    expect(calls).toBe(4);
    expect(Date.now()).toBe(180_000);
    expect(availability.getEntry(candidate)).toMatchObject({ state: 'COOLING', untilMs: 240_000, reason: 'server_transient' });
    expect(jest.getTimerCount()).toBe(0);
  });

  it('does not count the pin offset as a settlement on setup failure or allow unsafe indexes', async () => {
    const failure = new LlmRequestError({ kind: 'server_transient', provider: 'p', status: 0, message: 'setup failed' });
    let calls = 0;
    class ScriptedService extends InvocationService {
      override async executeAdmittedPlan(): Promise<ProviderTurnCompletion> {
        calls++;
        throw failure;
      }
    }
    const svc = new ScriptedService({ projectRoot: mkdtempRoot(), freshness: NO_FRESHNESS_EFFECTS, registry: invocationProviderRegistry([candidate]), candidateAvailability: new MemoryCandidateAvailability() });
    const pin = svc.preflightPinnedContentPolicyRequest({ ...request(), routePass: { kind: 'pinned-content-policy-retry', candidate } });
    if (pin.kind !== 'admitted') throw new Error('Expected pin');
    for (const attemptIndex of [-1, 0.1, Number.MAX_SAFE_INTEGER, 2 ** 53])
      await expect(svc.executePinnedContentPolicyRequest(pin, { attemptIndex }, publish)).rejects.toThrow(/index/);
    expect(calls).toBe(0);
    await expect(svc.executePinnedContentPolicyRequest(pin, { attemptIndex: 7 }, publish)).rejects.toMatchObject({
      candidate, failure_phase: 'pre_provider', originalFailure: failure, provider_exchanges: [],
    });
    expect(calls).toBe(1);
    expect(published).toEqual([]);
  });

  it.each(['missing', 'wrong source', 'wrong member', 'indexed', 'fired tool', 'wrong status'] as const)(
    'rejects a malformed runner settlement (%s) before availability or retry',
    async defect => {
      const availability = new MemoryCandidateAvailability();
      class ScriptedService extends InvocationService {
        override async executeAdmittedPlan(): Promise<ProviderTurnCompletion> {
          if (defect === 'missing')
            return { result: { kind: 'message', content: 'unexpected' }, chatFinishControl: 'absent', provider_exchanges: [] };
          const raw = exchange(defect === 'wrong status' ? 'ok' : 'error', defect === 'wrong member' ? alternate : candidate);
          if (defect === 'wrong source') raw.source_input_id = 'other';
          if (defect === 'indexed') raw.attempt_index = 0;
          if (defect === 'fired tool') raw.terminal_tool_fired = 'done';
          throw new ProviderTurnFailure({
            failure_phase: 'provider_attempt', candidate, provider_exchanges: [raw],
            originalFailure: new LlmRequestError({ kind: 'server_overloaded', provider: candidate.provider, status: 503, message: 'busy' }),
          });
        }
      }
      const svc = new ScriptedService({ projectRoot: mkdtempRoot(), freshness: NO_FRESHNESS_EFFECTS, registry: invocationProviderRegistry([candidate]), candidateAvailability: availability });
      await expect(invoke(svc, request())).rejects.toThrow(/provider_exchange settlement/);
      expect(published).toEqual([]);
      expect(availability.getAllEntries()).toEqual([]);
    },
  );

  it('selects an alternative immediately after a primary pre-provider transient and retains only real exchange evidence', async () => {
    jest.useFakeTimers({ now: 0 });
    const availability = new MemoryCandidateAvailability();
    const failure = new LlmRequestError({ kind: 'server_transient', provider: 'p', status: 0, message: 'refresh unavailable' });
    const seen: Candidate[] = [];
    class ScriptedService extends InvocationService {
      override async executeAdmittedPlan(plan: CandidateRequestPlan): Promise<ProviderTurnCompletion> {
        seen.push(plan.candidate);
        if (plan.candidate.provider === candidate.provider) throw failure;
        return { result: { kind: 'message', content: 'alternative succeeded' }, chatFinishControl: 'absent', provider_exchanges: [exchange('ok', alternate)] };
      }
    }
    const scripted = new ScriptedService({ projectRoot: mkdtempRoot(), freshness: NO_FRESHNESS_EFFECTS, registry: invocationProviderRegistry([candidate, alternate]), candidateAvailability: availability });
    const pending = invoke(scripted, request([candidate, alternate]));

    await jest.advanceTimersByTimeAsync(0);
    expect(seen).toEqual([candidate, alternate]);

    await expect(pending).resolves.toMatchObject({
      result: { kind: 'message', content: 'alternative succeeded' },
      provider_exchanges: [{ source_input_id: 'agent:planner:card:1', attempt_index: 0, status: 'ok', provider: 'alt', model: 'm-alt' }],
    });
    expect(availability.getEntry(candidate)).toMatchObject({ state: 'COOLING', untilMs: 60_000, reason: 'server_transient' });
    expect(jest.getTimerCount()).toBe(0);
  });

  it('retries exact Codex server_is_overloaded on one fixed candidate and indexes error then success', async () => {
    jest.useFakeTimers({ now: 0 });
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-overload-recovery-'));
    roots.push(projectRoot);
    const seen: Candidate[] = [];
    let calls = 0;
    class ScriptedService extends InvocationService {
      override async executeAdmittedPlan(plan: CandidateRequestPlan): Promise<ProviderTurnCompletion> {
        seen.push(plan.candidate);
        calls++;
        if (calls === 1) {
          const originalFailure = codexOverloadFailure();
          throw new ProviderTurnFailure({ failure_phase: 'provider_attempt', provider_exchanges: [exchange('error')], originalFailure, candidate: plan.candidate });
        }
        return { result: { kind: 'message', content: 'summary recovered' }, chatFinishControl: 'absent', provider_exchanges: [exchange('ok')] };
      }
    }
    const scripted = new ScriptedService({ projectRoot, freshness: NO_FRESHNESS_EFFECTS, registry: invocationProviderRegistry([candidate]), candidateAvailability: new MemoryCandidateAvailability() });
    const pending = invoke(scripted, request([candidate]));

    await jest.advanceTimersByTimeAsync(60_000);

    expect(published).toMatchObject([{ source_input_id: request().inputId, attempt_index: 0, status: 'error' }]);
    await expect(pending).resolves.toMatchObject({ result: { kind: 'message', content: 'summary recovered' }, provider_exchanges: [{ source_input_id: request().inputId, attempt_index: 1, status: 'ok' }] });
    expect(seen).toEqual([candidate, candidate]);
  });

  it('waits when the only candidate is already cooling, then invokes it after the horizon', async () => {
    jest.useFakeTimers({ now: 0 });
    const availability = new MemoryCandidateAvailability();
    availability.markFailed(candidate, { state: 'COOLING', untilMs: 60_000, reason: 'server_transient' });
    const wait = { purpose: 'primary', reason: 'availability', outage: null, reevaluateAt: new Date(60_000).toISOString() };
    const waits = jest.fn<ObserveProviderWait>();
    let release!: (response: Response) => void;
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(() => {
      expect(waits.mock.calls).toEqual([[wait], [null]]);
      return new Promise((resolve) => { release = resolve; });
    });
    const invocation = invoke(service({ availability }), request(), undefined, waits);

    await jest.advanceTimersByTimeAsync(59_999);
    expect(fetch).not.toHaveBeenCalled();
    expect(waits.mock.calls).toEqual([[wait]]);
    await jest.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    release(chatSuccess('ok'));
    await expect(invocation).resolves.toMatchObject({ result: { kind: 'message', content: 'ok' }, provider_exchanges: [{ attempt_index: 0 }] });
    expect(waits.mock.calls).toEqual([[wait], [null]]);
  });

  it('fails after the fixed two-hour timeout when a temporary candidate never becomes usable', async () => {
    jest.useFakeTimers({ now: 0 });
    const availability = new MemoryCandidateAvailability();
    availability.markFailed(candidate, { state: 'COOLING', untilMs: 3 * 60 * 60 * 1000, reason: 'server_transient' });
    const waits = jest.fn<ObserveProviderWait>();
    const invocation = invoke(service({ availability }), request(), undefined, waits);
    const rejection = expect(invocation).rejects.toThrow("No LLM candidate became available for agent 'planner' within 7200000ms.");

    await jest.advanceTimersByTimeAsync(2 * 60 * 60 * 1000);

    await rejection;
    expect(waits.mock.calls).toEqual([[{ purpose: 'primary', reason: 'availability', outage: null, reevaluateAt: new Date(7_200_000).toISOString() }], [null]]);
  });

  it('reports the local rate-limit sleep rather than its raw HTTP details', async () => {
    jest.useFakeTimers({ now: 1_000 });
    const waits = jest.fn<ObserveProviderWait>();
    const fetch = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('{}', { status: 429, headers: { 'retry-after': '120' } }))
      .mockResolvedValueOnce(chatSuccess('ok'));
    const pending = invoke(service(), request(), undefined, waits);
    await jest.advanceTimersByTimeAsync(119_999);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(waits.mock.calls).toEqual([[{ purpose: 'primary', reason: 'rate_limit', outage: null, reevaluateAt: new Date(121_000).toISOString() }]]);
    await jest.advanceTimersByTimeAsync(1);
    expect(published).toMatchObject([{ response_status: 429 }]);
    await expect(pending).resolves.toMatchObject({ provider_exchanges: [{ response_status: 200 }] });
    expect(waits.mock.calls.slice(1)).toEqual([[null]]);
  });

  it('does not wait when no configured or capability-compatible candidates exist', async () => {
    const admission = service({ chain: [] }).preparePrimaryRequestAdmission({ ...request([]), routePass: { kind: 'ordinary', candidateChain: [] } });
    expect(admission.kind).toBe('local_admission_failed');
  });

  it('does not wait for auth-permanent-only unavailability', async () => {
    jest.useFakeTimers({ now: 0 });
    const availability = new MemoryCandidateAvailability();
    availability.markFailed(candidate, { state: 'BLOCKED_UNTIL', untilMs: 60_000, reason: 'auth_permanent' });

    const waits = jest.fn<ObserveProviderWait>();
    await expect(invoke(service({ availability }), request(), undefined, waits)).rejects.toThrow("No healthy candidates available for agent 'planner'.");
    expect(waits).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('tries an available alternate before waiting for a cooled primary', async () => {
    jest.useFakeTimers({ now: 0 });
    const availability = new MemoryCandidateAvailability();
    availability.markFailed(candidate, { state: 'COOLING', untilMs: 60_000, reason: 'server_transient' });
    const seen: string[] = [];
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const provider = new URL(String(input)).hostname.split('.')[0]!;
      seen.push(provider);
      return chatSuccess(provider);
    });
    const waits = jest.fn<ObserveProviderWait>();
    const completion = await invoke(service({ availability, chain: [candidate, alternate] }), request([candidate, alternate]), undefined, waits);

    expect(waits).not.toHaveBeenCalled();
    expect(completion.result).toMatchObject({ kind: 'message', content: 'alt' });
    expect(seen).toEqual(['alt']);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('propagates aborts during an availability wait without wrapping them', async () => {
    jest.useFakeTimers({ now: 0 });
    const availability = new MemoryCandidateAvailability();
    availability.markFailed(candidate, { state: 'COOLING', untilMs: 60_000, reason: 'server_transient' });
    const controller = new AbortController();
    const reason = new Error('stop');
    const invocation = invoke(service({ availability }), request([candidate]), controller.signal);

    controller.abort(reason);

    await expect(invocation).rejects.toBe(reason);
  });
});

function retainedState(root: unknown) {
  const seen = new Set<object>();
  const markers = new Set<string>();
  let slots = 0;
  function visit(value: unknown): void {
    if (typeof value === 'string' && /^past-\d+$/.test(value)) markers.add(value);
    if (typeof value !== 'object' || value === null || seen.has(value)) return;
    seen.add(value);
    if (value instanceof Map) {
      slots += value.size;
      for (const [key, item] of value) { visit(key); visit(item); }
    }
    if (value instanceof Set) {
      slots += value.size;
      for (const item of value) visit(item);
    }
    for (const key of Reflect.ownKeys(value)) {
      slots++;
      visit(Object.getOwnPropertyDescriptor(value, key)?.value);
    }
  }
  visit(root);
  return { objects: seen.size, slots, markers: [...markers] };
}

function codexOverloadFailure(): LlmRequestError {
  try {
    handleOpenAICodexEvent(JSON.stringify({ type: 'error', error: { code: 'server_is_overloaded', message: 'busy' } }), 200, new CodexCalls(), [], () => { throw new Error('Unexpected completed message.'); }, () => { throw new Error('Unexpected terminal usage.'); });
  } catch (error) {
    if (error instanceof LlmRequestError) return error;
    throw error;
  }
  throw new Error('Expected exact Codex overload event to fail.');
}

function exchange(status: 'ok' | 'error', identity: Candidate = candidate): ProviderExchangeAttempt {
  const common = { contract_id: 'test.v1', contract_name: 'test', transport: 'generic' as const, provider: identity.provider, model: identity.model, source_input_id: request().inputId, request_params: { endpoint: 'https://example.invalid', method: 'POST', stream: false, offered_tools_count: 0, temperature: 0, max_tokens: 10 }, started_at: '2026-08-10T00:00:00.000Z', completed_at: '2026-08-10T00:00:01.000Z', terminal_tool_fired: null };
  return status === 'ok' ? { ...common, status } : { ...common, status, error: { name: 'LlmRequestError', message: 'busy' } };
}

function mkdtempRoot(): string {
  const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-invoke-wait-'));
  roots.push(projectRoot);
  return projectRoot;
}

it.each([
  ['recordResponse', 0], ['recordError', 0], ['recordResponse', 1], ['recordError', 1],
] as const)('does not retry a bare %s rejection after %i prior outages', async (method, prior) => {
  jest.useFakeTimers({now: 0});
  const failure = new Error('recorder rejected');
  let started = 0;
  jest.resetModules();
  jest.unstable_mockModule('../../src/agents/provider-exchange-recorder.js', () => ({
    createProviderExchangeRecorder() {
      const recorder = realRecorder();
      return { ...recorder, async beginExchange(meta: Parameters<typeof recorder.beginExchange>[0]) {
        const handle = await recorder.beginExchange(meta);
        if (++started <= prior) return handle;
        return {...handle, [method]: async () => { throw failure; }};
      }};
    },
  }));
  try {
    const { InvocationService: Service } = await import('../../src/agents/invocation-service.js');
    const availability = new MemoryCandidateAvailability();
    const failed = jest.spyOn(availability, 'markFailed');
    const succeeded = jest.spyOn(availability, 'markSucceeded');
    const svc = new Service({projectRoot: mkdtempRoot(), registry: invocationProviderRegistry([candidate]), candidateAvailability: availability, freshness: NO_FRESHNESS_EFFECTS});
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      started <= prior || method === 'recordError' ? serverUnavailable() : chatSuccess('done'));
    const pending = invoke(svc, request()).catch(error => error);
    await jest.advanceTimersByTimeAsync(prior * 30_000);
    expect(jest.getTimerCount()).toBe(0);
    const result = await pending;
    if (!prior) expect(result).toBe(failure);
    else {
      expect(result.originalFailure).toBe(failure);
      expect(result.provider_exchanges).toEqual([]);
      expect(published).toMatchObject([{ attempt_index: 0, status: 'error' }]);
    }
    expect(failed).toHaveBeenCalledTimes(prior);
    expect(succeeded).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(prior + 1);
  } finally {
    jest.unstable_unmockModule('../../src/agents/provider-exchange-recorder.js');
    jest.resetModules();
  }
});
