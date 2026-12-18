import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { canonicalValueSha256 } from '../../src/schemas/index.js';
import { scriptedResponses } from '../helpers/scripted-responses.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { MemoryCandidateAvailability } from '../../src/agents/candidate-availability.js';
import { InvocationService, type InvocationRequest } from '../../src/agents/invocation-service.js';
import {
  AdmittedProviderTurnFailure,
  AdmittedRecoveryIntegrityError,
  candidateIdentitySha256,
  ordinaryAdmittedExecutionAuthority,
  type SuspendedAdmittedExecution,
} from '../../src/contracts/index.js';
import { ProviderTurnFailure } from '../../src/contracts/index.js';
import { prepareCompaction } from '../../src/runtime/actors/compaction/compactor.js';
import { agentMessageSchema } from '../../src/schemas/index.js';
import type { Candidate } from '../../src/contracts/provider-candidate.js';
import { NO_FRESHNESS_EFFECTS } from '../../src/contracts/index.js';
import { chatSuccess, contextExhausted, invocationProviderRegistry, serverUnavailable } from '../helpers/invocation-provider-fixture.js';

const A: Candidate = { provider: 'cand-a', account: null, model: 'model-a' };
const B: Candidate = { provider: 'cand-b', account: null, model: 'model-b' };
const C: Candidate = { provider: 'cand-c', account: null, model: 'model-c' };
const SESSION = 'agent:planner:project';
const roots: string[] = [];
type Corruption = [string, (value: SuspendedAdmittedExecution) => SuspendedAdmittedExecution];

function preparedCompactionFixture() {
  return prepareCompaction({ context_utilization_fraction: 0.8, trigger_fraction: 0.8, tail_fraction: 0.25, snap: 'compact_straddler' }, 'system', [], 80_000, 2_000);
}

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true });
});

function message(id: string, content: string) {
  return agentMessageSchema.parse({ id, session_id: SESSION, role: 'user', kind: 'text', content, context_policy: { kind: 'content', storage: 'durable', replacement: { kind: 'retain' }, audience: 'primary_and_summarizer', evidence: { kind: 'none' }, compactable: true }, round_id: `r-pre-${'0'.repeat(32)}`, message_index: 0, block_index: 0, timestamp: '2026-08-16T00:00:00.000Z' });
}

function request(chain: readonly Candidate[], messages = [message('m1', 'x'.repeat(4000)), message('m2', 'y'.repeat(4000))]): InvocationRequest {
  return {
    inputId: '00000000-0000-4000-8000-000000000001',
    agentName: 'planner',
    sessionId: SESSION,
    systemPrompt: 'system',
    providerConversation: { sourceSessionId: SESSION, messages },
    tools: [],
    terminalToolNames: [],
    modelParams: { temperature: 0 },
    preparedCompaction: preparedCompactionFixture(),
    capabilityRequest: {},
    routePass: { kind: 'ordinary', candidateChain: [...chain] },
  };
}

function service(candidates: readonly Candidate[], availability = new MemoryCandidateAvailability(), windows: Record<string, number> = {}): InvocationService {
  const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-context-route-pass-'));
  roots.push(projectRoot);
  const overrides = Object.fromEntries(Object.entries(windows).map(([provider, contextWindowTokens]) => [provider, { contextWindowTokens }]));
  return new InvocationService({ projectRoot, freshness: NO_FRESHNESS_EFFECTS, registry: invocationProviderRegistry(candidates, overrides), candidateAvailability: availability });
}

function admitted(service: InvocationService, value: InvocationRequest) {
  const admission = service.preparePrimaryRequestAdmission(value);
  if (admission.kind !== 'admitted') throw new Error(`Expected admitted route pass, got ${admission.kind}.`);
  return admission;
}

function compacted(value: InvocationRequest): InvocationRequest {
  return withMessages(value, ['compact summary']);
}

function withMessages(value: InvocationRequest, contents: readonly string[]): InvocationRequest {
  return { ...value, providerConversation: { sourceSessionId: SESSION, messages: contents.map((content, index) => message(`m${index + 1}`, content)) } };
}

describe('ordinary admitted execution immutable-membership recovery', () => {
  it.each([undefined, 'xhigh'] as const)('binds effort (%s) before compacted retry and admitted failover', async effort => {
    jest.useFakeTimers({ now: 0 });
    const projectRoot = mkdtempSync(join(tmpdir(), 'effort-recovery-'));
    roots.push(projectRoot);
    const svc = new InvocationService({
      projectRoot, freshness: NO_FRESHNESS_EFFECTS, candidateAvailability: new MemoryCandidateAvailability(),
      registry: invocationProviderRegistry([A, B], {
        'cand-a': { transportProtocol: 'openai-responses', responsesReasoning: { effort: 'low' } },
        'cand-b': { transportProtocol: 'openai-responses', responsesReasoning: { effort: 'high' } },
      }),
    });
    const value = request([A, B]);
    if (effort) value.modelParams.reasoningEffort = effort;
    const fetch = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected request'))
      .mockResolvedValueOnce(Response.json({ error: { code: 'context_length_exceeded', param: 'input' } }, { status: 400 }))
      .mockResolvedValueOnce(serverUnavailable())
      .mockResolvedValueOnce(scriptedResponses('done'));
    const suspension = await svc.executeAdmittedWithRecovery(admitted(svc, value), jest.fn()).then(
      () => { throw new Error('Expected suspension'); },
      (error: unknown) => {
        if (!(error instanceof AdmittedProviderTurnFailure)) throw error;
        return error.suspension;
      },
    );
    for (const changed of effort ? [undefined, 'max'] as const : ['max'] as const) {
      const drift = compacted(structuredClone(value));
      if (changed) drift.modelParams.reasoningEffort = changed;
      else delete drift.modelParams.reasoningEffort;
      expect(() => svc.prepareAdmittedRecovery({ suspension, request: drift })).toThrow(/reasoningEffort/);
    }
    expect(fetch).toHaveBeenCalledTimes(1);
    const recovery = svc.prepareAdmittedRecovery({ suspension, request: compacted(value) });
    expect(recovery.mandatoryFirstIdentity).toEqual(A);
    expect(recovery.plans.map(({ plan }) => plan.candidate)).toEqual([A, B]);
    const completion = svc.resumeAdmittedExecution(recovery, jest.fn());
    await jest.advanceTimersByTimeAsync(0);
    await completion;
    const bodies = fetch.mock.calls.map(([, init]) => String(init!.body));
    expect(bodies.map(raw => {
      const body = JSON.parse(raw);
      return [body.model, body.reasoning.effort];
    })).toEqual([['model-a', effort ?? 'low'], ['model-a', effort ?? 'low'], ['model-b', effort ?? 'high']]);
    expect(bodies[0] !== bodies[1]).toBe(true);
    expect(recovery.plans.every(({ plan }, index) => plan.request.serializedBody === bodies[index + 1])).toBe(true);
  });
  it('distinguishes the unattempted rate-limited member from the context-failed and untried members', async () => {
    jest.useFakeTimers({ now: 0 });
    const availability = new MemoryCandidateAvailability();
    const blockedUntilMs = 3_600_000;
    availability.markFailed(A, { state: 'BLOCKED_UNTIL', untilMs: blockedUntilMs, reason: 'rate_limit' });
    const calls: string[] = [];
    let bCalls = 0;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const provider = new URL(String(input)).hostname.split('.')[0]!;
      calls.push(provider);
      if (provider === 'cand-b') {
        bCalls += 1;
        return bCalls === 1 ? contextExhausted() : chatSuccess('b-recovered');
      }
      return chatSuccess('unexpected');
    });
    const value = request([A, B, C]);
    const svc = service([A, B, C], availability);
    let suspension: SuspendedAdmittedExecution;
    try {
      await svc.executeAdmittedWithRecovery(admitted(svc, value), jest.fn());
      throw new Error('Expected context failure suspension.');
    } catch (error) {
      if (!(error instanceof AdmittedProviderTurnFailure)) throw error;
      suspension = error.suspension;
      expect(suspension.records[1]!.state).toMatchObject({ failure: error.turnFailure });
      if (suspension.records[1]!.state.kind === 'context_failed')
        expect(suspension.records[1]!.state.failure).toBe(error.turnFailure);
      expect(error.turnFailure.provider_exchanges).toMatchObject([{ provider: B.provider, model: B.model, source_input_id: value.inputId, attempt_index: 0, status: 'error' }]);
    }
    expect(calls).toEqual(['cand-b']);
    expect(suspension!.contextFailedIdentity).toEqual(B);
    expect(suspension!.authority).toEqual(ordinaryAdmittedExecutionAuthority([A, B, C]));
    expect(suspension!.records.map((record) => [record.identity, record.routeIndex, record.state.kind, record.state.attempts, record.state.finiteFailures])).toEqual([
      [A, 0, 'temporarily_unavailable', 0, 0],
      [B, 1, 'context_failed', 1, 1],
      [C, 2, 'untried', 0, 0],
    ]);
    expect(suspension!.records[0]!.state).toMatchObject({ untilMs: blockedUntilMs, reason: 'rate_limit' });
    expect(suspension!.nextAttemptIndex).toBe(1);
    expect((suspension!.records[1]!.state as { failure: ProviderTurnFailure }).failure.failure_phase).toBe('provider_attempt');

    const preparation = svc.prepareAdmittedRecovery({ suspension: suspension!, request: compacted(value) });
    expect(preparation.mandatoryFirstIdentity).toEqual(B);
    expect(preparation.plans.map((plan) => plan.routeIndex)).toEqual([0, 1, 2]);
    const completion = await svc.resumeAdmittedExecution(preparation, jest.fn());
    expect(completion.result).toMatchObject({ kind: 'message', content: 'b-recovered' });
    expect(calls).toEqual(['cand-b', 'cand-b']);
    expect(completion.provider_exchanges.map((attempt) => [attempt.provider, attempt.attempt_index, attempt.status])).toEqual([['cand-b', 1, 'ok']]);
  });

  it('retries the mandatory member first, then immediately selects an available untried alternative', async () => {
    jest.useFakeTimers({ now: 0 });
    const availability = new MemoryCandidateAvailability();
    availability.markFailed(A, { state: 'BLOCKED_UNTIL', untilMs: Date.now() + 3_600_000, reason: 'rate_limit' });
    const calls: string[] = [];
    let bCalls = 0;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const provider = new URL(String(input)).hostname.split('.')[0]!;
      calls.push(provider);
      if (provider === 'cand-b') {
        bCalls += 1;
        return bCalls === 1 ? contextExhausted() : new Response('{}', { status: 500 });
      }
      if (provider === 'cand-c') return chatSuccess('c-wins');
      throw new Error(`Unexpected provider ${provider}.`);
    });
    const value = request([A, B, C]);
    const svc = service([A, B, C], availability);
    const handoff = await svc.executeAdmittedWithRecovery(admitted(svc, value), jest.fn()).then(
      () => { throw new Error('Expected suspension.'); },
      (error: unknown) => {
        if (!(error instanceof AdmittedProviderTurnFailure)) throw error;
        return error.suspension;
      },
    );
    const preparation = svc.prepareAdmittedRecovery({ suspension: handoff, request: compacted(value) });
    const published = jest.fn();
    const pending = svc.resumeAdmittedExecution(preparation, published);
    await jest.advanceTimersByTimeAsync(0);
    const completion = await pending;
    expect(calls).toEqual(['cand-b', 'cand-b', 'cand-c']);
    expect(completion.result).toMatchObject({ kind: 'message', content: 'c-wins' });
    expect(published.mock.calls).toMatchObject([[{ attempt_index: 1, status: 'error' }]]);
    expect(completion.provider_exchanges.map((attempt) => attempt.attempt_index)).toEqual([2]);
    expect(Date.now()).toBe(0);
  });

  it('waits for the mandatory member standard retry when retained alternatives are unavailable', async () => {
    jest.useFakeTimers({ now: 0 });
    const availability = new MemoryCandidateAvailability();
    availability.markFailed(A, { state: 'BLOCKED_UNTIL', untilMs: 3_600_000, reason: 'rate_limit' });
    const calls: [string, number][] = [];
    let bCalls = 0;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const provider = new URL(String(input)).hostname.split('.')[0]!;
      calls.push([provider, Date.now()]);
      if (provider !== 'cand-b') throw new Error(`Unexpected provider ${provider}.`);
      bCalls += 1;
      if (bCalls === 1) return contextExhausted();
      if (bCalls === 2) return new Response('{}', { status: 500 });
      return chatSuccess('b-recovered');
    });
    const value = request([A, B, C]);
    const svc = service([A, B, C], availability);
    const handoff = await svc.executeAdmittedWithRecovery(admitted(svc, value), jest.fn()).then(
      () => { throw new Error('Expected suspension.'); },
      (error: unknown) => {
        if (!(error instanceof AdmittedProviderTurnFailure)) throw error;
        return error.suspension;
      },
    );
    // C was admitted untried, but is no longer eligible when ordinary scheduling resumes.
    availability.markFailed(C, { state: 'BLOCKED_UNTIL', untilMs: 120_000, reason: 'rate_limit' });
    const preparation = svc.prepareAdmittedRecovery({ suspension: handoff, request: compacted(value) });
    expect(preparation.mandatoryFirstIdentity).toEqual(B);
    const published = jest.fn();
    const pending = svc.resumeAdmittedExecution(preparation, published);
    await jest.advanceTimersByTimeAsync(0);
    expect(calls).toEqual([['cand-b', 0], ['cand-b', 0]]);
    await jest.advanceTimersByTimeAsync(59_999);
    expect(calls).toEqual([['cand-b', 0], ['cand-b', 0]]);
    expect(availability.isAvailable(C)).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    const completion = await pending;
    expect(calls).toEqual([['cand-b', 0], ['cand-b', 0], ['cand-b', 60_000]]);
    expect(completion.result).toMatchObject({ kind: 'message', content: 'b-recovered' });
    expect(published.mock.calls).toMatchObject([[{ provider: B.provider, attempt_index: 1, status: 'error' }]]);
    expect(completion.provider_exchanges.map((attempt) => [attempt.provider, attempt.attempt_index, attempt.status])).toEqual([
      ['cand-b', 2, 'ok'],
    ]);
    expect(availability.isAvailable(C)).toBe(false);
    expect(Date.now()).toBe(60_000);
  });

  it('excludes an exhausted member from compacted recovery while the context-failed member still retries first', async () => {
    jest.useFakeTimers({ now: 0 });
    const calls: string[] = [];
    let bCalls = 0;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const provider = new URL(String(input)).hostname.split('.')[0]!;
      calls.push(provider);
      if (provider === 'cand-a') {
        return new Response('{}', { status: 408 });
      }
      bCalls += 1;
      return bCalls === 1 ? contextExhausted() : chatSuccess('b-recovered');
    });
    const value = request([A, B]);
    const availability = new MemoryCandidateAvailability();
    // Keep B unavailable until A exhausts: a healthy untried B now wins over cooling A.
    availability.markFailed(B, { state: 'BLOCKED_UNTIL', untilMs: 240_000, reason: 'rate_limit' });
    const svc = service([A, B], availability);
    const handoffPromise = svc.executeAdmittedWithRecovery(admitted(svc, value), jest.fn()).then(
      () => { throw new Error('Expected suspension.'); },
      (error: unknown) => {
        if (!(error instanceof AdmittedProviderTurnFailure)) throw error;
        return error.suspension;
      },
    );
    await jest.advanceTimersByTimeAsync(4 * 60_000);
    const handoff = await handoffPromise;
    expect(handoff.records.map((record) => [record.identity.provider, record.state.kind])).toEqual([['cand-a', 'exhausted'], ['cand-b', 'context_failed']]);
    const preparation = svc.prepareAdmittedRecovery({ suspension: handoff, request: compacted(value) });
    expect(preparation.plans.map((entry) => entry.routeIndex)).toEqual([1]);
    const pendingResume = svc.resumeAdmittedExecution(preparation, jest.fn());
    await jest.advanceTimersByTimeAsync(60_000);
    const completion = await pendingResume;
    expect(completion.result).toMatchObject({ kind: 'message', content: 'b-recovered' });
    expect(calls.filter((provider) => provider === 'cand-a')).toHaveLength(4);
    expect(calls.filter((provider) => provider === 'cand-b')).toHaveLength(2);
  });

  it.each(['content_policy', 'input_context_exhausted'] as const)(
    'returns only a fresh terminal %s on mandatory resume without another recovery pass',
    async kind => {
      const fetch = jest.spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(contextExhausted())
        .mockResolvedValueOnce(kind === 'content_policy'
          ? Response.json({ error: { code: 'content_filter', message: 'content policy refusal' } }, { status: 400 })
          : contextExhausted());
      const value = request([A, B]);
      const svc = service([A, B], new MemoryCandidateAvailability());
      const publish = jest.fn();
      const handoff = await svc.executeAdmittedWithRecovery(admitted(svc, value), publish).catch(error => error);
      if (!(handoff instanceof AdmittedProviderTurnFailure)) throw new Error('Expected context suspension');
      const preparation = svc.prepareAdmittedRecovery({ suspension: handoff.suspension, request: compacted(value) });
      const terminal = await svc.resumeAdmittedExecution(preparation, publish).catch(error => error);
      expect(terminal).toBeInstanceOf(ProviderTurnFailure);
      expect(terminal).toMatchObject({
        candidate: A, originalFailure: { failure: { kind } },
        provider_exchanges: [{ attempt_index: 1, source_input_id: value.inputId, status: 'error' }],
      });
      expect(publish).not.toHaveBeenCalled();
      expect(fetch).toHaveBeenCalledTimes(2);
    },
  );

  it('returns no new settlement when the mandatory member does not re-admit', async () => {
    const availability = new MemoryCandidateAvailability();
    availability.markFailed(A, { state: 'BLOCKED_UNTIL', untilMs: Date.now() + 3_600_000, reason: 'rate_limit' });
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
      new URL(String(input)).hostname.startsWith('cand-b') ? contextExhausted() : chatSuccess('unexpected'));
    const value = request([B], [message('m1', 'x'.repeat(1000)), message('m2', 'y'.repeat(1000))]);
    const svc = service([B], new MemoryCandidateAvailability(), { 'cand-b': 5000 });
    const handoff = await svc.executeAdmittedWithRecovery(admitted(svc, value), jest.fn()).then(
      () => { throw new Error('Expected suspension.'); },
      (error: unknown) => {
        if (!(error instanceof AdmittedProviderTurnFailure)) throw error;
        return error.suspension;
      },
    );
    const still = withMessages(value, ['z'.repeat(9000), 'z'.repeat(9000)]);
    try {
      svc.prepareAdmittedRecovery({ suspension: handoff, request: still });
      throw new Error('Expected mandatory rejection');
    } catch (error) {
      expect(error).toBeInstanceOf(ProviderTurnFailure);
      expect(error).toMatchObject({ failure_phase: 'provider_attempt', provider_exchanges: [], candidate: B });
    }
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it.each<Corruption>([
    ['reordered records', (suspension: SuspendedAdmittedExecution) => ({ ...suspension, records: [...suspension.records].reverse() })],
    ['extra record', (suspension: SuspendedAdmittedExecution) => ({ ...suspension, records: [...suspension.records, suspension.records[0]!] })],
    ['missing record', (suspension: SuspendedAdmittedExecution) => ({ ...suspension, records: suspension.records.slice(0, -1) })],
    ['duplicated context failure', (suspension: SuspendedAdmittedExecution) => ({ ...suspension, records: suspension.records.map((record) => record.state.kind === 'untried' && suspension.records[1]!.state.kind === 'context_failed' ? { ...record, state: suspension.records[1]!.state } : record) })],
    ...[0, 2, 1.5, 2 ** 53].map<Corruption>(nextAttemptIndex => [
      `invalid count ${nextAttemptIndex}`, (suspension: SuspendedAdmittedExecution) => ({ ...suspension, nextAttemptIndex }),
    ]),
    ...[{ attempt_index: 5 }, { model: 'wrong' }, { source_input_id: 'wrong' }, { terminal_tool_fired: 'wrong' }].map<Corruption>(change => [
      `invalid settlement ${JSON.stringify(change)}`, (suspension: SuspendedAdmittedExecution) => ({
        ...suspension,
        records: suspension.records.map(record => {
          if (record.state.kind !== 'context_failed') return record;
          const failure = new ProviderTurnFailure({
            ...record.state.failure,
            provider_exchanges: [{ ...record.state.failure.provider_exchanges[0]!, ...change }],
          });
          return { ...record, state: { ...record.state, failure } };
        }),
      }),
    ]),
    ['mutated authority membership', (suspension: SuspendedAdmittedExecution) => ({ ...suspension, authority: ordinaryAdmittedExecutionAuthority([C, B]) })],
  ])('fails recovery preparation before retry transport for %s', async (_name, corrupt) => {
    const availability = new MemoryCandidateAvailability();
    availability.markFailed(A, { state: 'BLOCKED_UNTIL', untilMs: Date.now() + 3_600_000, reason: 'rate_limit' });
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
      new URL(String(input)).hostname.startsWith('cand-b') ? contextExhausted() : chatSuccess('unexpected'));
    const value = request([A, B, C]);
    const svc = service([A, B, C], availability);
    const handoff = await svc.executeAdmittedWithRecovery(admitted(svc, value), jest.fn()).then(
      () => { throw new Error('Expected suspension.'); },
      (error: unknown) => {
        if (!(error instanceof AdmittedProviderTurnFailure)) throw error;
        return error.suspension;
      },
    );
    expect(() => svc.prepareAdmittedRecovery({ suspension: corrupt(handoff), request: compacted(value) })).toThrow(AdmittedRecoveryIntegrityError);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('fails recovery preparation for changed bindings across compaction', async () => {
    const availability = new MemoryCandidateAvailability();
    availability.markFailed(A, { state: 'BLOCKED_UNTIL', untilMs: Date.now() + 3_600_000, reason: 'rate_limit' });
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
      new URL(String(input)).hostname.startsWith('cand-b') ? contextExhausted() : chatSuccess('unexpected'));
    const value = request([A, B]);
    const svc = service([A, B], availability);
    const handoff = await svc.executeAdmittedWithRecovery(admitted(svc, value), jest.fn()).then(
      () => { throw new Error('Expected suspension.'); },
      (error: unknown) => {
        if (!(error instanceof AdmittedProviderTurnFailure)) throw error;
        return error.suspension;
      },
    );
    expect(() => svc.prepareAdmittedRecovery({ suspension: handoff, request: { ...compacted(value), systemPrompt: 'different prompt' } })).toThrow(AdmittedRecoveryIntegrityError);
    expect(() => svc.prepareAdmittedRecovery({ suspension: handoff, request: { ...compacted(value), inputId: '00000000-0000-4000-8000-000000000099' } })).toThrow(AdmittedRecoveryIntegrityError);
    expect(() => svc.prepareAdmittedRecovery({ suspension: handoff, request: { ...compacted(value), capabilityRequest: { requiresTools: true } } })).toThrow(AdmittedRecoveryIntegrityError);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('carries the immutable capability request and identity hashes on every verdict', () => {
    const svc = service([A, B]);
    const admission = svc.preparePrimaryRequestAdmission(request([A, B]));
    expect(admission.kind).toBe('admitted');
    if (admission.kind !== 'admitted') throw new Error('unreachable');
    const hash = canonicalValueSha256(admission.candidates[0]!.capabilityRequest);
    for (const verdict of admission.candidates) {
      expect(verdict.capabilityRequest).toEqual({});
      expect(verdict.capabilityRequestSha256).toBe(hash);
      expect(candidateIdentitySha256(verdict.candidate)).toHaveLength(64);
    }
  });

  it('terminates without failover at the first authoritative context rejection inside one execution pass', async () => {
    const calls: string[] = [];
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      calls.push(new URL(String(input)).hostname.split('.')[0]!);
      return contextExhausted();
    });
    const value = request([A, B]);
    const svc = service([A, B]);
    await expect(svc.executeAdmittedWithRecovery(admitted(svc, value), jest.fn())).rejects.toBeInstanceOf(AdmittedProviderTurnFailure);
    expect(calls).toEqual(['cand-a']);
    expect(calls).toHaveLength(1);
  });
});
