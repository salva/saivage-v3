import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InvocationService, type InvocationRequest } from '../../src/agents/invocation-service.js';
import { MemoryCandidateAvailability } from '../../src/agents/candidate-availability.js';
import { NO_FRESHNESS_EFFECTS, PublicationOutcomeUnknownError, type Candidate, type ObserveProviderWait } from '../../src/contracts/index.js';
import { outboundIdentityReference, projectOutboundSource } from '../../src/observability/index.js';
import { chatSuccess, invocationProviderRegistry } from '../helpers/invocation-provider-fixture.js';
import { capturedHttp, assertLifecycles, assertPrivateMetadata } from '../helpers/http-lifecycle.js';
import { makeCodexJwt } from '../helpers/llm-test-helpers.js';
import type { PublishIntermediateFailure } from '../../src/contracts/index.js';

const publish = jest.fn<PublishIntermediateFailure>();
afterEach(() => { publish.mockClear(); });
const primary = { provider: 'secret-provider', account: null, model: 'secret-model' };
const alternate = { provider: 'other', account: null, model: 'other-model' };
const inputId = '11111111-1111-4111-8111-111111111111';
const source = 'agent:planner:card-a';
const roots: string[] = [];
function request(chain: Candidate[] = [primary]): InvocationRequest {
  return { inputId, agentName: 'planner', sessionId: source, systemPrompt: 'secret-prompt',
    providerConversation: { sourceSessionId: source, messages: [] }, tools: [], terminalToolNames: [],
    modelParams: { temperature: 0, maxTokens: 2000 }, capabilityRequest: {}, routePass: { kind: 'ordinary', candidateChain: chain } };
}
function setup(chain = [primary], throwing = false) {
  const capture = capturedHttp(); const projectRoot = mkdtempSync(join(tmpdir(), 'http-scheduling-')); roots.push(projectRoot);
  const service = new InvocationService({ projectRoot, freshness: NO_FRESHNESS_EFFECTS, registry: invocationProviderRegistry(chain),
    candidateAvailability: new MemoryCandidateAvailability(), outboundHttp: e => { capture.sink(e); if (throwing) throw new Error('sink'); } });
  return { service, ...capture };
}
function invoke(service: InvocationService, value: InvocationRequest, summary = false, signal?: AbortSignal) {
  const admission = service.preparePrimaryRequestAdmission(value);
  if (admission.kind !== 'admitted') throw new Error('Expected admission');
  return summary ? service.executeSummaryWithRecovery(admission, publish, signal) : service.executeAdmittedWithRecovery(admission, publish, signal);
}
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
describe('actual invocation scheduler outbound observations', () => {
  it.each(['abort', 'reject', 'uncertain'] as const)('settles publication %s before a retry wait can become observable', async mode => {
    jest.useFakeTimers({ now: 0 });
    const { service, records } = setup();
    const admission = service.preparePrimaryRequestAdmission(request());
    if (admission.kind !== 'admitted') throw new Error('Expected admission');
    const owner = new AbortController();
    const waits = jest.fn();
    const reason = new Error('cancelled');
    const failure = mode === 'uncertain' ? new PublicationOutcomeUnknownError() : new Error('publication stopped');
    const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 503 }));
    const pending = service.executeAdmittedWithRecovery(admission, attempt => {
      publish(attempt);
      owner.abort(reason);
      if (mode !== 'abort') throw failure;
    }, owner.signal, waits);
    if (mode === 'abort')
      await expect(pending).rejects.toMatchObject({ originalFailure: reason, provider_exchanges: [] });
    else await expect(pending).rejects.toBe(failure);
    expect(publish.mock.calls).toMatchObject([[{ attempt_index: 0, status: 'error' }]]);
    expect(waits).not.toHaveBeenCalled();
    expect(records.map(r => r.event)).not.toContain('outbound_http_retry_wait');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });
  it.each([10, 30])('keeps rate wait owner and separate pending outage when the first route is due at %i s', async seconds => {
    jest.useFakeTimers({now: 0});
    const {service, records} = setup([primary, alternate]);
    const fetch = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('{}', {status: 429, headers: {'retry-after': String(seconds)}}))
      .mockResolvedValueOnce(new Response('secret-response', {status: 503}))
      .mockImplementation(async () => chatSuccess('done'));
    const admission = service.preparePrimaryRequestAdmission(request([primary, alternate]));
    if (admission.kind !== 'admitted') throw new Error('Expected admission');
    const waits = jest.fn<ObserveProviderWait>();
    const pending = service.executeAdmittedWithRecovery(admission, publish, undefined, waits);
    await jest.advanceTimersByTimeAsync(0);
    const wait = waits.mock.calls[0]![0]!;
    expect(Object.isFrozen(wait)).toBe(true);
    expect(Object.isFrozen(wait.outage)).toBe(true);
    expect(wait).toEqual({purpose: 'primary', reason: 'rate_limit', reevaluateAt: new Date(seconds * 1000).toISOString(),
      outage: {attempts: 1, elapsedMs: 0, lastFailure: 'temporary_service', eligibleAt: new Date(30_000).toISOString()}});
    expect(records.at(-1)).toMatchObject({event: 'outbound_http_retry_wait', retry_reason: 'rate_limit', deadline_ms: 7_200_000,
      delay_ms: seconds * 1000, attempt_index: 0, request_id: records[0]!.request_id, waiting_candidate_ref: outboundIdentityReference(JSON.stringify(primary))});
    await jest.advanceTimersByTimeAsync(seconds * 1000);
    expect((await pending).result).toMatchObject({content: 'done'});
    expect(fetch.mock.calls[2]![0]).toEqual(fetch.mock.calls[0]![0]);
    expect(waits.mock.calls.slice(1)).toEqual([[null]]);
    assertPrivateMetadata(records, ['secret-provider', 'secret-model', 'secret-response']);
  });
  it('correlates a changed outage class with its own request and elapsed streak only', async () => {
    jest.useFakeTimers({now: 0});
    const {service, records} = setup();
    jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('{}', {status: 502}))
      .mockRejectedValueOnce(Object.assign(new Error('secret-native'), {code: 'ECONNRESET'}))
      .mockImplementation(async () => chatSuccess('done'));
    const pending = invoke(service, request());
    await jest.advanceTimersByTimeAsync(90_000);
    await pending;
    const terminal = records.filter(record => record.event === 'outbound_http_terminal');
    expect(records.filter(record => record.event === 'outbound_http_retry_wait')).toMatchObject([
      {retry_reason: 'outage', request_id: terminal[0]!.request_id, attempt_index: 0, outage_attempts: 1, outage_elapsed_ms: 0, outage_last_failure: 'temporary_service', outage_eligible_at: new Date(30_000).toISOString()},
      {retry_reason: 'outage', request_id: terminal[1]!.request_id, attempt_index: 1, outage_attempts: 2, outage_elapsed_ms: 30_000, outage_last_failure: 'transient_network', outage_eligible_at: new Date(90_000).toISOString()},
    ]);
    assertPrivateMetadata(records, ['secret-native', 'ECONNRESET', 'secret-model', 'secret-provider']);
  });
  it.each([false, true])('overload waits remain observable before logical completion (ordinary sink throws=%s)', async throwing => {
    jest.useFakeTimers({ now: 0 }); const { service, records } = setup([primary], throwing);
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => fetch.mock.calls.length < 3
      ? new Response(JSON.stringify({ error: { code: 'overloaded', message: 'secret-wire' } }), { status: 503 }) : chatSuccess('done'));
    let settled = false; const pending = invoke(service, request()).then(r => { settled = true; return r; });
    for (const [index, delay] of [30000, 60000].entries()) {
      await jest.advanceTimersByTimeAsync(0); expect(settled).toBe(false); expect(fetch).toHaveBeenCalledTimes(index + 1);
      const wait = records.at(-1); expect(wait).toMatchObject({ event: 'outbound_http_retry_wait', retry_reason: 'overload', delay_ms: delay,
        outage_attempts: index + 1, outage_elapsed_ms: Date.now(), outage_last_failure: 'server_overloaded', outage_eligible_at: new Date(Date.now() + delay).toISOString(),
        attempt_index: index, request_id: records.filter(r => r.event === 'outbound_http_terminal').at(-1)!.request_id,
        waiting_candidate_ref: outboundIdentityReference(JSON.stringify(primary)) });
      await jest.advanceTimersByTimeAsync(delay - 1); expect(fetch).toHaveBeenCalledTimes(index + 1);
      await jest.advanceTimersByTimeAsync(1);
    }
    expect((await pending).result).toMatchObject({ content: 'done' }); assertLifecycles(records, 3);
    expect(records.filter(r => r.event === 'outbound_http_dispatch').map(r => r.attempt_index)).toEqual([0, 1, 2]);
    for (const record of records) {
      expect(record).toMatchObject(projectOutboundSource(source, inputId));
      if (record.event !== 'outbound_http_retry_wait') expect(record).toHaveProperty('model_ref', outboundIdentityReference(primary.model));
    }
    assertPrivateMetadata(records, ['secret-provider', 'secret-model', 'secret-prompt', 'secret-wire']); expect(jest.getTimerCount()).toBe(0);
  });
  it('routes immediately without claiming a wait and globally indexes actual dispatches', async () => {
    const { service, records } = setup([primary, alternate]);
    jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('{}', { status: 503 })).mockResolvedValueOnce(chatSuccess('alternate'));
    expect((await invoke(service, request([primary, alternate]))).result).toMatchObject({ content: 'alternate' });
    assertLifecycles(records, 2); expect(records.filter(r => r.event === 'outbound_http_dispatch').map(r => r.attempt_index)).toEqual([0, 1]);
    expect(records.some(r => r.event === 'outbound_http_retry_wait')).toBe(false);
  });
  it('shared availability wait is visible without fabricating a preceding request', async () => {
    jest.useFakeTimers({ now: 0 }); const { records, sink } = setup(); const availability = new MemoryCandidateAvailability();
    availability.markFailed(primary, { state: 'COOLING', reason: 'server_transient', untilMs: 60000 });
    const svc = new InvocationService({ projectRoot: roots.at(-1)!, freshness: NO_FRESHNESS_EFFECTS, registry: invocationProviderRegistry([primary]), candidateAvailability: availability, outboundHttp: sink });
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => chatSuccess('done'));
    const pending = invoke(svc, request()); await jest.advanceTimersByTimeAsync(0);
    expect(records).toHaveLength(1); expect(records[0]).toMatchObject({ event: 'outbound_http_retry_wait', retry_reason: 'availability', delay_ms: 60000 });
    expect(records[0]).not.toHaveProperty('attempt_index'); expect(records[0]).not.toHaveProperty('request_id'); expect(fetch).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(59999); expect(fetch).not.toHaveBeenCalled(); await jest.advanceTimersByTimeAsync(1);
    expect((await pending).result).toMatchObject({ content: 'done' }); assertLifecycles(records, 1);
  });
  it.each([429, 500])('HTTP %s finite recovery reports the actual wait and four attempts', async status => {
    jest.useFakeTimers({ now: 0 }); const { service, records } = setup();
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}', { status, headers: { 'retry-after': '2' } }));
    const pending = invoke(service, request()).catch(e => e); await jest.advanceTimersByTimeAsync(0);
    expect(records.at(-1)).toMatchObject({ event: 'outbound_http_retry_wait', retry_reason: status === 429 ? 'rate_limit' : 'standard' });
    await jest.advanceTimersByTimeAsync(180000); expect(await pending).toMatchObject({ failure_phase: 'provider_attempt' });
    expect(fetch).toHaveBeenCalledTimes(4); assertLifecycles(records, 4);
    expect(records.filter(r => r.event === 'outbound_http_retry_wait')).toHaveLength(3); expect(jest.getTimerCount()).toBe(0);
  });
  it.each([false, true])('cancels a sleeping retry through the explicit signal without a new dispatch (summary=%s)', async summary => {
    jest.useFakeTimers(); const { service, records } = setup(); const owner = new AbortController(); const reason = { exact: 'stop' };
    const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 503 }));
    const value = { ...request([primary]), ...(summary ? { sessionId: `internal:compaction-summary:${'a'.repeat(64)}` } : {}) };
    const pending = invoke(service, value, summary, owner.signal).catch(e => e); await jest.advanceTimersByTimeAsync(0);
    expect(records.at(-1)!.event).toBe('outbound_http_retry_wait'); owner.abort(reason);
    const failure = await pending;
    expect(failure.originalFailure).toBe(reason);
    expect(publish.mock.calls).toMatchObject([[{ attempt_index: 0, source_input_id: inputId }]]);
    expect(failure.provider_exchanges).toEqual([]);
    const count = records.length; await jest.advanceTimersByTimeAsync(600000); expect(records).toHaveLength(count); expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('pinned and internal summary keep actual indexes and original source, not synthetic owner', async () => {
    const { service, records } = setup(); jest.spyOn(globalThis, 'fetch').mockImplementation(async () => chatSuccess('done'));
    const pinned = service.preflightPinnedContentPolicyRequest({ ...request(), routePass: { kind: 'pinned-content-policy-retry', candidate: primary } });
    if (pinned.kind !== 'admitted') throw new Error('Expected pinned');
    await service.executePinnedContentPolicyRequest(pinned, { attemptIndex: 7 }, publish);
    const internal = `internal:compaction-summary:${'a'.repeat(64)}`;
    await invoke(service, { ...request(), sessionId: internal }, true);
    const dispatches = records.filter(r => r.event === 'outbound_http_dispatch');
    expect(dispatches[0]).toMatchObject({ attempt_index: 7, purpose: 'primary', ...projectOutboundSource(source, inputId) });
    expect(dispatches[1]).toMatchObject({ attempt_index: 0, purpose: 'internal-summary', invocation_session: internal, ...projectOutboundSource(source, inputId) });
    assertLifecycles(records, 2);
  });
  it('internal summary finite retry stays fixed-candidate and retains original source on wait and both dispatches', async () => {
    jest.useFakeTimers({ now: 0 }); const { service, records } = setup();
    const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('{}', { status: 500 })).mockImplementation(async () => chatSuccess('summary'));
    const internal = `internal:compaction-summary:${'b'.repeat(64)}`;
    const pending = invoke(service, { ...request(), sessionId: internal }, true);
    await jest.advanceTimersByTimeAsync(0);
    expect(records.at(-1)).toMatchObject({ event: 'outbound_http_retry_wait', purpose: 'internal-summary', ...projectOutboundSource(source, inputId), invocation_session: internal, attempt_index: 0 });
    expect(fetch).toHaveBeenCalledTimes(1); await jest.advanceTimersByTimeAsync(60000);
    expect((await pending).result).toMatchObject({ content: 'summary' }); assertLifecycles(records, 2);
    expect(records.filter(r => r.event === 'outbound_http_dispatch').map(r => r.attempt_index)).toEqual([0, 1]);
    for (const record of records) expect(record).toMatchObject({ purpose: 'internal-summary', ...projectOutboundSource(source, inputId), invocation_session: internal });
  });
  it.each([
    { type: 'error', error: { code: 'server_is_overloaded', message: 'secret-sse-error' } },
    'malformed-secret-sse',
    { type: 'response.output_text.delta', delta: 'truncated-secret-sse' },
  ])('Codex HTTP-200 SSE failure/malformed/truncated is never successful HTTP handling: %p', async event => {
    jest.useFakeTimers();
    const codex = { provider: 'openai-codex', account: null, model: 'gpt-5' }; const capture = capturedHttp(); const root = mkdtempSync(join(tmpdir(), 'http-sse-')); roots.push(root);
    const service = new InvocationService({ projectRoot: root, freshness: NO_FRESHNESS_EFFECTS, outboundHttp: capture.sink,
      candidateAvailability: new MemoryCandidateAvailability(), registry: invocationProviderRegistry([codex], { 'openai-codex': { transportProtocol: 'openai-codex-backend', exclusiveToolChoiceSupport: 'parallel_off' } }, { 'openai-codex': makeCodexJwt('test') }) });
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(`data: ${typeof event === 'string' ? event : JSON.stringify(event)}\n\n`, { status: 200 }));
    const preflight = service.preflightPinnedContentPolicyRequest({ ...request([codex]), routePass: { kind: 'pinned-content-policy-retry', candidate: codex } });
    if (preflight.kind !== 'admitted') throw new Error('Expected admission');
    const owner = new AbortController();
    const pending = service.executePinnedContentPolicyRequest(preflight, { attemptIndex: 0 }, publish, owner.signal).catch(e => e);
    await jest.advanceTimersByTimeAsync(0);
    expect(capture.records.filter(r => r.event === 'outbound_http_terminal').at(-1)).toMatchObject({ status: 200, outcome: 'failed' });
    owner.abort(new Error('test stop')); expect(await pending).toBeDefined(); assertLifecycles(capture.records, 1);
    assertPrivateMetadata(capture.records, ['secret-sse-error', 'malformed-secret-sse', 'truncated-secret-sse']);
  });
  it('publication-unknown sink stops before retry, availability mutation or provider dispatch', async () => {
    jest.useFakeTimers();
    setup(); const fatal = new PublicationOutcomeUnknownError();
    const availability = new MemoryCandidateAvailability(); const changed = jest.spyOn(availability, 'markFailed');
    const svc = new InvocationService({ projectRoot: roots.at(-1)!, freshness: NO_FRESHNESS_EFFECTS, registry: invocationProviderRegistry([primary]), candidateAvailability: availability, outboundHttp: () => { throw fatal; } });
    const fetch = jest.spyOn(globalThis, 'fetch'); await expect(invoke(svc, request())).rejects.toBe(fatal); expect(fetch).not.toHaveBeenCalled(); expect(changed).not.toHaveBeenCalled();
  });
});
