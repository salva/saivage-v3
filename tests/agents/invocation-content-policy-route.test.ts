import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InvocationService, type InvocationRequest } from '../../src/agents/invocation-service.js';
import { MemoryCandidateAvailability } from '../../src/agents/candidate-availability.js';
import { scriptedResponses } from '../helpers/scripted-responses.js';
import type { Candidate } from '../../src/contracts/provider-candidate.js';
import type { SaivageConfig } from '../../src/schemas/saivage-config.js';
import { NO_FRESHNESS_EFFECTS, type ObserveProviderWait } from '../../src/contracts/index.js';
import { createInvocationServiceProvider } from '../../src/application/invocation-service-provider.js';
import { chatSuccess, contextExhausted, invocationProviderRegistry } from '../helpers/invocation-provider-fixture.js';

const first: Candidate = { provider: 'first', account: null, model: 'm1' };
const second: Candidate = { provider: 'second', account: null, model: 'm2' };
const roots: string[] = [];
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });

function refusal(): Response {
  const body = JSON.stringify({ error: { code: 'content_filter', message: 'content policy refusal' } });
  return new Response(body, { status: 400, headers: { 'content-type': 'application/json' } });
}

function service(availability = new MemoryCandidateAvailability(), overrides: Record<string, SaivageConfig['providers'][string]['capabilities']> = {}): InvocationService {
  const projectRoot = mkdtempSync(join(tmpdir(), 'content-policy-route-'));
  roots.push(projectRoot);
  return new InvocationService({ projectRoot, registry: invocationProviderRegistry([first, second], overrides), candidateAvailability: availability, freshness: NO_FRESHNESS_EFFECTS });
}

function request(routePass: InvocationRequest['routePass']): InvocationRequest {
  return {
    inputId: '00000000-0000-4000-8000-000000000001', agentName: 'planner', sessionId: 'agent:planner:project', systemPrompt: 'system',
    providerConversation: { sourceSessionId: 'agent:planner:project', messages: [] }, tools: [], terminalToolNames: [],
    modelParams: { temperature: 0, maxTokens: 100 }, capabilityRequest: {}, routePass,
  };
}

describe('content-policy route passes', () => {
  it('reuses pinned Responses effort bytes on an overload retry', async () => {
    jest.useFakeTimers({ now: 0 });
    const svc = service(new MemoryCandidateAvailability(), {
      first: { transportProtocol: 'openai-responses', responsesReasoning: { effort: 'low' } },
    });
    const value = request({ kind: 'pinned-content-policy-retry', candidate: first });
    value.modelParams.reasoningEffort = 'max';
    const preflight = svc.preflightPinnedContentPolicyRequest(value);
    if (preflight.kind !== 'admitted') throw new Error('Expected pinned plan');
    expect(preflight.plan.request.body.reasoning).toEqual({ effort: 'max' });
    const fetch = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected request'))
      .mockResolvedValueOnce(Response.json({ error: { code: 'overloaded' } }, { status: 503 }))
      .mockResolvedValueOnce(scriptedResponses('done'));
    const completion = svc.executePinnedContentPolicyRequest(preflight, { attemptIndex: 0 }, jest.fn(), new AbortController().signal);
    await jest.advanceTimersByTimeAsync(30_000);
    await completion;
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls.every(([, init]) => init!.body === preflight.plan.request.serializedBody)).toBe(true);
  });
  it.each(['success', 'refusal', 'rate', 'context', 'auth', 'timeout'] as const)('retries only pinned overload on exact retained bytes, then %s settles without route leakage', async outcome => {
    jest.useFakeTimers({ now: 0 });
    const availability = new MemoryCandidateAvailability();
    availability.markFailed(first, { state: 'BLOCKED_UNTIL', untilMs: 99_000_000, reason: 'rate_limit' });
    const reads = jest.spyOn(availability, 'isAvailable');
    const bodies: string[] = [];
    const hosts: string[] = [];
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      bodies.push(init!.body as string); hosts.push(new URL(String(url)).hostname);
      if (bodies.length <= 65) return new Response(JSON.stringify({ error: { code: 'overloaded' } }), { status: 503 });
      if (outcome === 'success') return chatSuccess('pinned success');
      if (outcome === 'refusal') return refusal();
      if (outcome === 'context') return contextExhausted();
      if (outcome === 'timeout') throw new Error('ETIMEDOUT');
      return new Response('{}', { status: outcome === 'rate' ? 429 : 401 });
    });
    const svc = service(availability);
    const preflight = svc.preflightPinnedContentPolicyRequest(request({ kind: 'pinned-content-policy-retry', candidate: first }));
    if (preflight.kind !== 'admitted') throw new Error('Expected pinned admission.');
    const waits = jest.fn<ObserveProviderWait>();
    const publish = jest.fn();
    const pending = createInvocationServiceProvider(svc, '/unused-pinned-execution')
      .executePinnedContentPolicyRequest(preflight, { attemptIndex: 3 }, publish, new AbortController().signal, waits).catch(error => error);
    const due = [30_000, 90_000, 210_000, 450_000, ...Array.from({ length: 61 }, (_, i) => 750_000 + i * 300_000)];
    await jest.advanceTimersByTimeAsync(due.at(-1)!);
    const settled = await pending;
    if (outcome === 'success') expect(settled).toMatchObject({ result: { kind: 'message', content: 'pinned success' } });
    else expect(settled).toMatchObject({ candidate: first, originalFailure: { failure: { kind: { refusal: 'content_policy', rate: 'rate_limit', context: 'input_context_exhausted', auth: 'auth_permanent', timeout: 'timeout' }[outcome] } } });
    expect(publish.mock.calls).toMatchObject(due.map((_, i) => [{ attempt_index: 3 + i, provider: first.provider, status: 'error' }]));
    expect(settled.provider_exchanges).toMatchObject([{ attempt_index: 68, provider: first.provider }]);
    expect(new Set(bodies)).toEqual(new Set([preflight.plan.request.serializedBody]));
    expect(new Set(hosts)).toEqual(new Set(['first.example.test']));
    expect(reads).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(66);
    expect(waits.mock.calls).toEqual(due
      .flatMap((ms, index, times) => [[{ purpose: 'primary', reason: 'overload', outage: { attempts: index + 1, elapsedMs: times[index - 1] ?? 0, lastFailure: 'server_overloaded', eligibleAt: new Date(ms).toISOString() }, reevaluateAt: new Date(ms).toISOString() }], [null]]));
    expect(jest.getTimerCount()).toBe(0);
  });

  it('returns a known pinned success despite racing abort without availability effects', async () => {
    const availability = new MemoryCandidateAvailability();
    const reads = jest.spyOn(availability, 'isAvailable');
    const failed = jest.spyOn(availability, 'markFailed');
    const succeeded = jest.spyOn(availability, 'markSucceeded');
    const controller = new AbortController();
    let release!: (response: Response) => void;
    let started!: () => void;
    const entered = new Promise<void>((resolve) => { started = resolve; });
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise((resolve) => { release = resolve; started(); }));
    const svc = service(availability);
    const preflight = svc.preflightPinnedContentPolicyRequest(request({ kind: 'pinned-content-policy-retry', candidate: first }));
    if (preflight.kind !== 'admitted') throw new Error('Expected pinned admission.');
    const pending = svc.executePinnedContentPolicyRequest(preflight, { attemptIndex: 0 }, jest.fn(), controller.signal);
    await entered;
    controller.abort(new Error('owner stopped'));
    release(chatSuccess('retained'));
    await expect(pending).resolves.toMatchObject({ result: { kind: 'message', content: 'retained' }, provider_exchanges: [{ attempt_index: 0, status: 'ok' }] });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(reads).not.toHaveBeenCalled();
    expect(failed).not.toHaveBeenCalled();
    expect(succeeded).not.toHaveBeenCalled();
  });

  it('terminates ordinary routing at the refusing candidate without availability effects', async () => {
    const availability = new MemoryCandidateAvailability();
    const isAvailable = jest.spyOn(availability, 'isAvailable');
    const markFailed = jest.spyOn(availability, 'markFailed');
    const calls: string[] = [];
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => { calls.push(new URL(String(input)).hostname); return refusal(); });
    const svc = service(availability);
    const admission = svc.preparePrimaryRequestAdmission(request({ kind: 'ordinary', candidateChain: [first, second] }));
    if (admission.kind !== 'admitted') throw new Error(`Expected admitted route pass, got ${admission.kind}.`);
    await expect(svc.executeAdmittedWithRecovery(admission, jest.fn())).rejects.toMatchObject({ failure_phase: 'provider_attempt', originalFailure: { failure: { kind: 'content_policy' } }, candidate: first });
    expect(calls).toEqual(['first.example.test']);
    expect(isAvailable).toHaveBeenCalled();
    expect(markFailed).not.toHaveBeenCalled();
  });

  it('rejects a capability-ineligible pinned candidate before any transport or availability effect', async () => {
    const availability = new MemoryCandidateAvailability();
    const reads = jest.spyOn(availability, 'isAvailable');
    const fetch = jest.spyOn(globalThis, 'fetch');
    const preflight = service(availability, { first: { toolsMode: 'unsupported' } })
      .preflightPinnedContentPolicyRequest({ ...request({ kind: 'pinned-content-policy-retry', candidate: first }), capabilityRequest: { requiresTools: true, requiresExclusiveToolChoice: true }, tools: [{ type: 'function', function: { name: 'x', description: 'x', parameters: {} } }] });
    expect(preflight.kind).toBe('rejected');
    if (preflight.kind !== 'rejected') throw new Error('unreachable');
    expect(preflight.verdict).toMatchObject({ kind: 'candidate_ineligible', reason: { kind: 'capability_mismatch', reasons: ['unsupported_tools_mode'] } });
    expect(fetch).not.toHaveBeenCalled();
    expect(reads).not.toHaveBeenCalled();
  });

  it('rejects an oversized pinned candidate before any transport', async () => {
    const fetch = jest.spyOn(globalThis, 'fetch');
    const preflight = service(new MemoryCandidateAvailability(), { first: { contextWindowTokens: 127 } })
      .preflightPinnedContentPolicyRequest(request({ kind: 'pinned-content-policy-retry', candidate: first }));
    expect(preflight.kind).toBe('rejected');
    if (preflight.kind !== 'rejected') throw new Error('unreachable');
    expect(preflight.verdict.kind).toBe('projection_too_large');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('makes one pinned call without any availability read/write or recovery', async () => {
    const availability = new MemoryCandidateAvailability();
    const reads = jest.spyOn(availability, 'isAvailable');
    const writes = jest.spyOn(availability, 'markFailed');
    const successes = jest.spyOn(availability, 'markSucceeded');
    const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(refusal());
    const svc = service(availability);
    const preflight = svc.preflightPinnedContentPolicyRequest(request({ kind: 'pinned-content-policy-retry', candidate: first }));
    if (preflight.kind !== 'admitted') throw new Error('Expected admitted pinned preflight.');
    await expect(svc.executePinnedContentPolicyRequest(preflight, { attemptIndex: 1 }, jest.fn())).rejects.toMatchObject({ failure_phase: 'provider_attempt', originalFailure: { failure: { kind: 'content_policy' } }, candidate: first, provider_exchanges: [{ attempt_index: 1 }] });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(reads).not.toHaveBeenCalled();
    expect(writes).not.toHaveBeenCalled();
    expect(successes).not.toHaveBeenCalled();
  });

  it('returns one pinned success with a single indexed attempt', async () => {
    const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(chatSuccess('safe answer'));
    const svc = service();
    const preflight = svc.preflightPinnedContentPolicyRequest(request({ kind: 'pinned-content-policy-retry', candidate: first }));
    if (preflight.kind !== 'admitted') throw new Error('Expected admitted pinned preflight.');
    const completion = await svc.executePinnedContentPolicyRequest(preflight, { attemptIndex: 1 }, jest.fn());
    expect(completion.result).toMatchObject({ kind: 'message', content: 'safe answer' });
    expect(completion.provider_exchanges).toHaveLength(1);
    expect(completion.provider_exchanges[0]).toMatchObject({ attempt_index: 1, status: 'ok' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['input context exhaustion', () => contextExhausted()],
    ['rate limit', () => new Response(JSON.stringify({ error: { message: 'slow down' } }), { status: 429, headers: { 'content-type': 'application/json' } })],
    ['timeout', () => new Response(JSON.stringify({ error: { message: 'upstream timeout' } }), { status: 504, headers: { 'content-type': 'application/json' } })],
  ])('terminates a pinned non-refusal provider failure (%s) after its sole call', async (_name, respond) => {
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => respond());
    const svc = service();
    const preflight = svc.preflightPinnedContentPolicyRequest(request({ kind: 'pinned-content-policy-retry', candidate: first }));
    if (preflight.kind !== 'admitted') throw new Error('Expected admitted pinned preflight.');
    await expect(svc.executePinnedContentPolicyRequest(preflight, { attemptIndex: 0 }, jest.fn())).rejects.toMatchObject({ failure_phase: 'provider_attempt', provider_exchanges: [{ attempt_index: 0, status: 'error' }] });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('forwards observed pre-transport cancellation without a pinned send', async () => {
    const controller = new AbortController();
    controller.abort(new Error('cancel before transport'));
    const fetch = jest.spyOn(globalThis, 'fetch');
    const svc = service();
    const preflight = svc.preflightPinnedContentPolicyRequest(request({ kind: 'pinned-content-policy-retry', candidate: first }));
    if (preflight.kind !== 'admitted') throw new Error('Expected admitted pinned preflight.');
    await expect(svc.executePinnedContentPolicyRequest(preflight, { attemptIndex: 7 }, jest.fn(), controller.signal)).rejects.toBe(controller.signal.reason);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects an unconfigured pinned candidate during preflight before transport', async () => {
    const fetch = jest.spyOn(globalThis, 'fetch');
    const invalid = { provider: 'first', account: null, model: 'not-configured' };
    expect(() => service().preflightPinnedContentPolicyRequest(request({ kind: 'pinned-content-policy-retry', candidate: invalid }))).toThrow(/does not identify a configured provider/);
    expect(fetch).not.toHaveBeenCalled();
  });
});
