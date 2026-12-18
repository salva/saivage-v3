import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InvocationService, type InvocationRequest } from '../../src/agents/invocation-service.js';
import { MemoryCandidateAvailability } from '../../src/agents/candidate-availability.js';
import { ProviderRegistry } from '../../src/agents/provider.js';
import { replaceAuthProfiles } from '../../src/auth/index.js';
import { NO_FRESHNESS_EFFECTS, type Candidate, type ObserveProviderWait, type ProviderTurnFailure } from '../../src/contracts/index.js';
import type { SaivageConfig } from '../../src/schemas/saivage-config.js';
import { controlledResponse } from '../helpers/provider-inactivity.js';
import type { PublishIntermediateFailure } from '../../src/contracts/index.js';

const published: Parameters<PublishIntermediateFailure>[0][] = [];
const publish: PublishIntermediateFailure = attempt => published.push(attempt);
afterEach(() => { published.length = 0; });
const roots: string[] = [];
const stalled: Candidate = { provider: 'openai-codex', account: null, model: 'codex-test' };
const healthy: Candidate = { provider: 'healthy', account: null, model: 'chat-test' };
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });

function fixture() {
  const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-inactivity-')); roots.push(projectRoot);
  const payload = Buffer.from(JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_account_id: 'synthetic-account' } })).toString('base64url');
  replaceAuthProfiles(projectRoot, { version: 1, profiles: { codex: { type: 'oauth', provider: 'openai-codex', accessToken: `synthetic.${payload}.signature`, expiresAt: Date.now() + 30_000_000 } } });
  const registry = new ProviderRegistry({ providers: {
    'openai-codex': { models: [stalled.model], authProfile: 'codex', baseUrl: 'https://codex.test', capabilities: { transportProtocol: 'openai-codex-backend', contextWindowTokens: 100000, maxOutputTokens: 10000 } },
    healthy: { models: [healthy.model], apiKey: 'synthetic-key', baseUrl: 'https://healthy.test', capabilities: { transportProtocol: 'openai-chat-completions', contextWindowTokens: 100000, maxOutputTokens: 10000 } },
  } } as unknown as SaivageConfig);
  const availability = new MemoryCandidateAvailability();
  const service = new InvocationService({ projectRoot, registry, candidateAvailability: availability, freshness: NO_FRESHNESS_EFFECTS });
  return { service, availability };
}

function request(chain: Candidate[]): InvocationRequest {
  return { inputId: 'inactivity-input', agentName: 'planner', sessionId: 'agent:planner:project', systemPrompt: 'system', providerConversation: { sourceSessionId: 'agent:planner:project', messages: [] }, tools: [], terminalToolNames: [], modelParams: { temperature: 0, maxTokens: 2000 }, capabilityRequest: {}, routePass: { kind: 'ordinary', candidateChain: chain } };
}

describe('Invocation Service provider inactivity recovery', () => {
  it('classifies continuous valid nonterminal SSE exceeding 15 minutes as finite timeout and uses admitted alternative', async () => {
    jest.useFakeTimers({ now: 0 });
    const { service, availability } = fixture();
    let stream!: ReturnType<typeof controlledResponse>;
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (String(url).includes('codex.test')) { stream = controlledResponse(init!.signal!); return stream.response; }
      return new Response('{"choices":[{"message":{"content":"healthy"},"finish_reason":"stop"}]}');
    });
    const admission = service.preparePrimaryRequestAdmission(request([stalled, healthy]));
    if (admission.kind !== 'admitted') throw new Error('fixture must admit');
    const pending = service.executeAdmittedWithRecovery(admission, publish);
    await jest.advanceTimersByTimeAsync(0);
    for (let i = 0; i < 14; i++) {
      await jest.advanceTimersByTimeAsync(60_000);
      stream.send('data: {"type":"nonterminal"}\n\n');
      await jest.advanceTimersByTimeAsync(0);
    }
    await jest.advanceTimersByTimeAsync(60_000);
    const completion = await pending;
    expect(completion.result).toEqual({ kind: 'message', content: 'healthy' });
    expect(published[0]).toMatchObject({ status: 'error',
      error: { name: 'ProviderRequestDeadlineError', message: 'Provider request exceeded absolute deadline of 900000 ms.' } });
    expect(availability.getEntry(stalled)).toMatchObject({ state: 'COOLING', reason: 'timeout', untilMs: 960_000 });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(stream.response.body!.locked).toBe(false);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('records comments-only Codex timeout and immediately uses a healthy admitted alternative with outage cooling', async () => {
    jest.useFakeTimers({ now: 1000 });
    const owner = new AbortController();
    const { service, availability } = fixture();
    let stream!: ReturnType<typeof controlledResponse>;
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (String(url).includes('codex.test')) { stream = controlledResponse(init!.signal!); return stream.response; }
      expect(jest.getTimerCount()).toBe(2);
      return new Response('{"choices":[{"message":{"content":"healthy"},"finish_reason":"stop"}]}');
    });
    const admission = service.preparePrimaryRequestAdmission(request([stalled, healthy]));
    if (admission.kind !== 'admitted') throw new Error('fixture must admit');
    const pending = service.executeAdmittedWithRecovery(admission, publish, owner.signal);
    try {
      await jest.advanceTimersByTimeAsync(0);
      for (let i = 0; i < 3; i++) { await jest.advanceTimersByTimeAsync(30000); stream.send(': keepalive\n\n'); await jest.advanceTimersByTimeAsync(0); }
      await jest.advanceTimersByTimeAsync(30000);
      const completion = await pending;
      expect(completion.result).toEqual({ kind: 'message', content: 'healthy' });
      expect(completion.provider_exchanges).toHaveLength(1);
      expect(published[0]).toMatchObject({ provider: stalled.provider, attempt_index: 0, status: 'error', error: { name: 'ProviderInactivityTimeoutError', message: 'Provider request inactive for 120000 ms.' } });
      expect(completion.provider_exchanges[0]).toMatchObject({ provider: healthy.provider, attempt_index: 1, status: 'ok' });
      expect(availability.getEntry(stalled)).toMatchObject({ state: 'COOLING', reason: 'inactivity', untilMs: 151000 });
      expect(availability.getEntry(healthy)).toMatchObject({ state: 'HEALTHY' });
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(Date.now()).toBe(121000);
      expect(stream.response.body!.locked).toBe(false);
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      owner.abort(new Error('test cleanup'));
      stream?.close();
      await pending.catch(() => {});
    }
  });

  it.each(['silent 200', 'silent 429', 'trickling 429', 'challenged 401'] as const)('uses header authority and indexed timer evidence for %s', async mode => {
    jest.useFakeTimers({ now: 0 });
    const { service, availability } = fixture();
    const status = mode === 'silent 200' ? 200 : mode === 'challenged 401' ? 401 : 429;
    const deadline = mode === 'trickling 429';
    const failureAt = deadline ? 900_000 : 120_000;
    const retryAt = failureAt + (status === 200 ? 30_000 : 3_600_000);
    let stream!: ReturnType<typeof controlledResponse>;
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementationOnce(async (_url, init) => {
      stream = controlledResponse(init!.signal!, status);
      if (status !== 200) stream.response.headers.set('retry-after', '3600');
      if (status === 401) stream.response.headers.set('www-authenticate', 'challenge');
      return stream.response;
    }).mockImplementation(async () => codexSuccess());
    const admission = service.preparePrimaryRequestAdmission(request([stalled]));
    if (admission.kind !== 'admitted') throw new Error('Expected admission');
    const waits = jest.fn<ObserveProviderWait>();
    const pending = service.executeAdmittedWithRecovery(admission, publish, undefined, waits).catch(error => error);
    await jest.advanceTimersByTimeAsync(0);
    if (deadline) for (let i = 0; i < 14; i++) {
      await jest.advanceTimersByTimeAsync(60_000);
      stream.send(' ');
    }
    await jest.advanceTimersByTimeAsync(failureAt - Date.now());
    expect(stream.response.body!.locked).toBe(false);
    const evidence = { attempt_index: 0, status: 'error', error: { name: deadline ? 'ProviderRequestDeadlineError' : 'ProviderInactivityTimeoutError' } };
    if (status === 401) {
      expect(await pending).toMatchObject({ originalFailure: { failure: { kind: 'auth_permanent' } }, provider_exchanges: [evidence] });
      expect(waits).not.toHaveBeenCalled();
      expect(availability.getEntry(stalled)).toMatchObject({ reason: 'auth_permanent' });
      await jest.advanceTimersByTimeAsync(3_600_000);
      expect(fetch).toHaveBeenCalledTimes(1);
    } else {
      const due = new Date(retryAt).toISOString();
      expect(availability.getEntry(stalled)).toMatchObject({ state: status === 429 ? 'BLOCKED_UNTIL' : 'COOLING', reason: status === 429 ? 'rate_limit' : 'inactivity', untilMs: retryAt });
      expect(waits.mock.calls).toEqual([[{ purpose: 'primary', reason: status === 429 ? 'rate_limit' : 'outage', reevaluateAt: due,
        outage: status === 429 ? null : { attempts: 1, elapsedMs: 0, lastFailure: 'inactivity', eligibleAt: due } }]]);
      await jest.advanceTimersByTimeAsync(retryAt - Date.now() - 1);
      expect(fetch).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      expect(published).toMatchObject([evidence]);
      expect(await pending).toMatchObject({ provider_exchanges: [{ attempt_index: 1, status: 'ok' }] });
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(waits.mock.calls.slice(1)).toEqual([[null]]);
    }
    expect(jest.getTimerCount()).toBe(0);
  });

  it('drops the prior streak on a silent rate limit without refunding finite failures', async () => {
    jest.useFakeTimers({ now: 0 });
    const { service, availability } = fixture();
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_, init) => {
      const index = fetch.mock.calls.length;
      if (index === 2 || index === 4) return new Response('{}', { status: 503 });
      if (index !== 3) return new Response('{}', { status: 500 });
      const { response } = controlledResponse(init!.signal!, 429);
      response.headers.set('retry-after', '3600');
      return response;
    });
    const admission = service.preparePrimaryRequestAdmission(request([stalled]));
    if (admission.kind !== 'admitted') throw new Error('Expected admission');
    const waits = jest.fn<ObserveProviderWait>();
    const pending = service.executeAdmittedWithRecovery(admission, publish, undefined, waits).catch(error => error);
    await jest.advanceTimersByTimeAsync(210_000);
    expect(availability.getEntry(stalled)).toMatchObject({reason: 'rate_limit', untilMs: 3_810_000});
    expect(waits.mock.calls.at(-1)).toMatchObject([{reason: 'rate_limit', outage: null}]);
    await jest.advanceTimersByTimeAsync(3_600_000);
    expect(waits.mock.calls.at(-1)).toMatchObject([{reason: 'outage', outage: {attempts: 1, elapsedMs: 0, eligibleAt: new Date(3_840_000).toISOString()}}]);
    await jest.advanceTimersByTimeAsync(90_000);
    expect(published.map(a => a.attempt_index)).toEqual([0, 1, 2, 3, 4]);
    expect((await pending).provider_exchanges).toMatchObject([{ attempt_index: 5, status: 'error' }]);
    expect(await pending).toMatchObject({ exhausted: true, message: 'Provider recovery exhausted: no remaining eligible route or finite retry budget; model attempts: 6; elapsed: 3900000 ms; last failure: server_transient.' });
    expect(fetch).toHaveBeenCalledTimes(6);
    expect(jest.getTimerCount()).toBe(0);
  });

  it.each(['read', 'timer race', 'rate sleep'] as const)('cancels a non-OK %s with exact owner identity and no later send', async site => {
    jest.useFakeTimers({ now: 0 });
    const { service, availability } = fixture();
    const owner = new AbortController(); const reason = new Error('stop');
    let stream!: ReturnType<typeof controlledResponse>;
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_, init) => {
      const signal = init!.signal!;
      stream = controlledResponse(signal, 429);
      stream.response.headers.set('retry-after', '3600');
      if (site === 'timer race') signal.addEventListener('abort', () => owner.abort(reason), { once: true });
      return stream.response;
    });
    const admission = service.preparePrimaryRequestAdmission(request(site === 'rate sleep' ? [stalled] : [stalled, healthy]));
    if (admission.kind !== 'admitted') throw new Error('Expected admission');
    const waits = jest.fn<ObserveProviderWait>();
    const pending = service.executeAdmittedWithRecovery(admission, publish, owner.signal, waits).catch(error => error);
    await jest.advanceTimersByTimeAsync(site === 'read' ? 1 : 120_000);
    if (site !== 'timer race') owner.abort(reason);
    const failure = await pending;
    expect(failure.originalFailure).toBe(reason);
    expect(failure.provider_exchanges).toHaveLength(site === 'rate sleep' ? 0 : 1);
    expect([...published, ...failure.provider_exchanges]).toMatchObject([{ attempt_index: 0, status: 'error' }]);
    if (site === 'rate sleep') {
      expect(availability.getEntry(stalled)).toMatchObject({reason: 'rate_limit', untilMs: 3_720_000});
      expect(waits.mock.calls).toMatchObject([[{ reason: 'rate_limit', outage: null }], [null]]);
    } else {
      expect(availability.getAllEntries()).toEqual([]);
      expect(waits).not.toHaveBeenCalled();
    }
    expect(stream.response.body!.locked).toBe(false);
    expect(jest.getTimerCount()).toBe(0);
    await jest.advanceTimersByTimeAsync(4_000_000);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each(['incident', 'four reads', 'trailing inactivity', 'mixed', 'cancel capped'] as const)('keeps one exact Codex plan across %s', async mode => {
    jest.useFakeTimers({ now: 0 });
    const { service, availability } = fixture();
    const owner = new AbortController();
    const reason = new Error('stop');
    const read = 'body_read_error';
    const cycle = [read, 'transient_network', 'temporary_service', 'inactivity', 'server_overloaded'];
    const causes = mode === 'incident' ? [read, 'transient_network', read, read] : mode === 'four reads' ? Array(4).fill(read)
      : mode === 'trailing inactivity' ? [read, read, read, 'inactivity'] : Array.from({length: mode === 'mixed' ? 65 : 5}, (_, i) => cycle[i % 5]);
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_, init) => {
      const cause = causes[fetch.mock.calls.length - 1];
      if (!cause) return codexSuccess();
      if (cause === 'transient_network') throw Object.assign(new Error('private-native'), {code: 'ECONNRESET'});
      if (cause === 'temporary_service') return new Response('{}', {status: 503});
      if (cause === 'server_overloaded') return Response.json({error: {code: 'overloaded'}}, {status: 503});
      const stream = controlledResponse(init!.signal!);
      if (cause === read) stream.error(new Error('private-read'));
      return stream.response;
    });
    const admission = service.preparePrimaryRequestAdmission(request([stalled]));
    const verdict = admission.candidates[0];
    if (admission.kind !== 'admitted' || verdict?.kind !== 'admitted') throw new Error('Expected admission');
    const waits = jest.fn<ObserveProviderWait>();
    const pending = service.executeAdmittedWithRecovery(admission, publish, owner.signal, waits).catch(error => error);
    for (const [index, cause] of causes.entries()) {
      await jest.advanceTimersByTimeAsync(cause === 'inactivity' ? 120_000 : 0);
      const delay = [30_000, 60_000, 120_000, 240_000][index] ?? 300_000;
      const due = Date.now() + delay;
      expect(published).toHaveLength(index + 1);
      expect(availability.getEntry(stalled)).toMatchObject({state: 'COOLING', reason: cause, untilMs: due});
      expect(waits.mock.calls.at(-1)).toMatchObject([{ reason: cause === 'server_overloaded' ? 'overload' : 'outage', outage: { attempts: index + 1, elapsedMs: Date.now(), lastFailure: cause, eligibleAt: new Date(due).toISOString() } }]);
      await jest.advanceTimersByTimeAsync(delay - 1);
      expect(fetch).toHaveBeenCalledTimes(index + 1);
      if (mode === 'cancel capped' && index === 4) owner.abort(reason);
      await jest.advanceTimersByTimeAsync(1);
    }
    const result = await pending;
    if (mode === 'mixed') expect(Date.now()).toBeGreaterThan(7_200_000);
    if (mode === 'cancel capped') {
      expect(result.originalFailure).toBe(reason);
      await jest.advanceTimersByTimeAsync(600_000);
    } else expect(result.result).toMatchObject({content: 'done'});
    const count = causes.length + (mode === 'cancel capped' ? 0 : 1);
    expect(fetch).toHaveBeenCalledTimes(count);
    expect(fetch.mock.calls.map(([, init]) => init!.body)).toEqual(Array(count).fill(verdict.plan.request.serializedBody));
    const evidence = [...published, ...result.provider_exchanges];
    expect(evidence).toMatchObject(Array.from({length: count}, (_, attempt_index) => ({attempt_index, status: attempt_index === causes.length ? 'ok' : 'error', source_input_id: 'inactivity-input'})));
    expect(JSON.stringify(evidence)).not.toContain('private-');
    expect(waits.mock.calls.at(-1)).toEqual([null]);
    expect(jest.getTimerCount()).toBe(0);
  });

  it.each(['body_read_error', 'transient_network', 'temporary_service'] as const)('never retries or cools a pin for %s', async cause => {
    jest.useFakeTimers({ now: 0 });
    const { service, availability } = fixture();
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_, init) => {
      if (cause === 'transient_network') throw Object.assign(new Error('private-native'), {code: 'EPIPE'});
      if (cause === 'temporary_service') return new Response('{}', {status: 502});
      const stream = controlledResponse(init!.signal!); stream.error(new Error('read')); return stream.response;
    });
    const pinned = service.preflightPinnedContentPolicyRequest({ ...request([stalled]), routePass: { kind: 'pinned-content-policy-retry', candidate: stalled } });
    if (pinned.kind !== 'admitted') throw new Error('Expected admission');
    const waits = jest.fn<ObserveProviderWait>();
    const pending = service.executePinnedContentPolicyRequest(pinned, { attemptIndex: 3 }, publish, undefined, waits).catch(error => error);
    await jest.advanceTimersByTimeAsync(0);
    expect(jest.getTimerCount()).toBe(0);
    expect((await pending).originalFailure.failure).toMatchObject(cause === 'body_read_error' ? {kind: cause} : {outage: cause});
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(waits).not.toHaveBeenCalled();
    expect(availability.getAllEntries()).toEqual([]);
  });

  it('keeps pinned timeout one-shot, and racing owner cancellation never retries or mutates availability', async () => {
    jest.useFakeTimers();
    const owner = new AbortController(); const reason = new Error('owner stopped');
    let cancelled: Promise<unknown> | undefined;
    const { service, availability } = fixture();
    let stream!: ReturnType<typeof controlledResponse>;
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => { stream = controlledResponse(init!.signal!); return stream.response; });
    const pinned = service.preflightPinnedContentPolicyRequest({ ...request([stalled]), routePass: { kind: 'pinned-content-policy-retry', candidate: stalled } });
    if (pinned.kind !== 'admitted') throw new Error('fixture must admit');
    const pending = service.executePinnedContentPolicyRequest(pinned, { attemptIndex: 0 }, publish, owner.signal).catch(error => error);
    try {
      await jest.advanceTimersByTimeAsync(120000);
      expect(await pending).toMatchObject({ originalFailure: { failure: { kind: 'timeout' } }, provider_exchanges: [{ status: 'error', error: { name: 'ProviderInactivityTimeoutError' } }] });
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(availability.getEntry(stalled)).toBeUndefined();
      fetch.mockImplementation(async (_url, init) => {
        const signal = init!.signal!;
        stream = controlledResponse(signal);
        signal.addEventListener('abort', () => owner.abort(reason), { once: true });
        return stream.response;
      });
      const ordinary = service.preparePrimaryRequestAdmission(request([stalled, healthy]));
      if (ordinary.kind !== 'admitted') throw new Error('fixture must admit');
      cancelled = service.executeAdmittedWithRecovery(ordinary, publish, owner.signal).catch(error => error);
      await jest.advanceTimersByTimeAsync(120000);
      const failure = await cancelled as ProviderTurnFailure;
      expect(failure.originalFailure).toBe(reason);
      expect(failure.provider_exchanges).toMatchObject([{ status: 'error', error: { name: 'Error', message: 'owner stopped' } }]);
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(availability.getEntry(stalled)).toBeUndefined();
      expect(availability.getEntry(healthy)).toBeUndefined();
      expect(stream.response.body!.locked).toBe(false);
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      owner.abort(new Error('test cleanup'));
      stream?.close();
      await pending;
      await cancelled;
    }
  });
});

function codexSuccess() {
  return new Response('data: {"type":"response.output_item.done","item":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"done"}]}}\n\ndata: {"type":"response.completed","response":{"id":"ok"}}\n\n');
}
