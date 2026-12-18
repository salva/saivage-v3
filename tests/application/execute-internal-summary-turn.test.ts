import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { executeInternalSummaryTurn } from '../../src/application/invocation-service-provider.js';
import { InvocationService, type InvocationRequest } from '../../src/agents/invocation-service.js';
import { MemoryCandidateAvailability } from '../../src/agents/candidate-availability.js';
import { AdmissionIntegrityError, LocalExactAdmissionError, NO_FRESHNESS_EFFECTS, ProviderTurnFailure, type ObserveProviderWait } from '../../src/contracts/index.js';
import { internalCompactionSummarySessionId } from '../../src/contracts/provider-exchange-log.js';
import { buildLlmOptions } from '../../src/agents/llm-options-factory.js';
import { buildCandidateRequest } from '../../src/agents/candidate-request.js';
import { selectLlmProtocolAdapter } from '../../src/agents/llm-protocol-adapter.js';
import { admitSummaryRequest, buildSummaryRequestInput, invokeSummaryRequest, type AdmittedSummaryRequest } from '../../src/runtime/actors/compaction/summarizer.js';
import { invocationProviderRegistry, chatSuccess } from '../helpers/invocation-provider-fixture.js';
import { initProjectTree } from '../helpers/canonical-project.js';
import { capturedHttp, assertLifecycles } from '../helpers/http-lifecycle.js';
import { makeCodexJwt } from '../helpers/llm-test-helpers.js';
import { readProviderExchangeEntries } from '../../src/persistence/provider-exchange-log.js';

const CANDIDATE = { provider: 'test', account: null, model: 'summary' } as const;
const roots: string[] = [];
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true });
});

describe('executeInternalSummaryTurn byte reuse', () => {
  it.each(['resume', 'abort', 'auth'] as const)('uses ordinary shared health at the fixed-candidate summary caller: %s', async mode => {
    jest.useFakeTimers({ now: 0 });
    const projectRoot = mkdtempSync(join(tmpdir(), 'internal-summary-shared-health-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const sourceSessionId = 'agent:planner:project';
    const alternate = { provider: 'alternate', account: null, model: 'ordinary' };
    const availability = new MemoryCandidateAvailability();
    const http = capturedHttp();
    const service = new InvocationService({
      projectRoot, registry: invocationProviderRegistry([CANDIDATE, alternate]),
      candidateAvailability: availability, freshness: NO_FRESHNESS_EFFECTS, outboundHttp: http.sink,
    });
    const input = buildSummaryRequestInput({ candidate: CANDIDATE, sourceSessionId, instruction: 'summary instruction', items: [] });
    const ordinary: InvocationRequest = {
      inputId: '11111111-1111-4111-8111-111111111111', agentName: 'planner', sessionId: sourceSessionId,
      systemPrompt: 'ordinary instruction', providerConversation: { sourceSessionId, messages: [] },
      tools: [], terminalToolNames: [], modelParams: { temperature: 0, maxTokens: 2000 }, capabilityRequest: {},
      routePass: { kind: 'ordinary', candidateChain: [CANDIDATE, alternate] },
    };
    const ordinaryAdmission = service.preparePrimaryRequestAdmission(ordinary);
    if (ordinaryAdmission.kind !== 'admitted') throw new Error('Expected ordinary admission');
    const summaryVerdict = service.preparePrimaryRequestAdmission(input).candidates[0];
    if (summaryVerdict?.kind !== 'admitted') throw new Error('Expected summary admission');
    const { request } = summaryVerdict.plan;
    const admitted = admitSummaryRequest({
      serialization: { imageCount: request.imageCount, serializedRequest: request.serializedBody,
        requestSha256: request.requestHash, estimatedInputTokens: request.estimatedWireInputTokens },
      contextUtilizationFraction: .9, contextWindowTokens: 100_000, maxOutputTokens: 10_000,
    });
    if (admitted.kind !== 'admitted') throw new Error('Expected packed summary');

    const status = mode === 'auth' ? 401 : 408;
    const fetch = jest.spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('Unexpected extra provider dispatch'))
      .mockResolvedValueOnce(new Response('synthetic failure', { status }));
    if (mode !== 'auth') fetch.mockResolvedValueOnce(chatSuccess('ordinary alternate'));
    if (mode === 'resume') fetch.mockResolvedValueOnce(chatSuccess('fixed summary'));
    const prior = await service.executeAdmittedWithRecovery(ordinaryAdmission, attempt => {
      service.projectProviderExchange(sourceSessionId, 'primary', ordinary.inputId, attempt, {
        assistantOutputIds: [], terminalConversationOutputId: null,
      });
    }, new AbortController().signal).catch((error: unknown) => {
      if (!(error instanceof ProviderTurnFailure)) throw error;
      return error;
    });
    const priorAttempts = [{ attempt_index: 0, provider: CANDIDATE.provider, response_status: status, status: 'error' },
      ...(mode === 'auth' ? [] : [{ attempt_index: 1, provider: alternate.provider, response_status: 200, status: 'ok' }])];
    expect(prior.provider_exchanges).toMatchObject(priorAttempts.slice(-1));
    if (mode === 'auth') {
      expect(prior).toMatchObject({ originalFailure: { failure: { kind: 'auth_permanent', status } } });
      expect(availability.getEntry(CANDIDATE)).toMatchObject({ reason: 'auth_permanent', untilMs: 3_600_000 });
    } else {
      expect(prior).toMatchObject({ result: { kind: 'message', content: 'ordinary alternate' } });
      expect(availability.getEntry(CANDIDATE)).toMatchObject({ reason: 'server_transient', untilMs: 60_000 });
    }
    service.projectProviderExchange(sourceSessionId, 'primary', ordinary.inputId, prior.provider_exchanges[0]!, {
      assistantOutputIds: [], terminalConversationOutputId: null,
    });
    const evidence = () => readProviderExchangeEntries(projectRoot, sourceSessionId).map(entry => entry.data);
    const priorEvidence = evidence();
    expect(priorEvidence).toMatchObject(priorAttempts.map(({ attempt_index, ...payload }) => ({
      session_id: sourceSessionId, source_input_id: ordinary.inputId, attempt_index, payload,
    })));
    const hosts = () => fetch.mock.calls.map(([url]) => new URL(String(url)).hostname);
    const priorHosts = ['test.example.test', ...(mode === 'auth' ? [] : ['alternate.example.test'])];
    expect(hosts()).toEqual(priorHosts);
    expect(Date.now()).toBe(0);

    const owner = new AbortController();
    const pending = invokeSummaryRequest({ input, admitted, signal: owner.signal, summarizerProvider: {
      candidate: CANDIDATE, contextWindowTokens: 100_000, maxOutputTokens: 10_000,
      materializeImage: async () => { throw new Error('No images'); },
      serializeSummaryRequest: () => { throw new Error('Already admitted'); },
      completeTurn: (...args) => executeInternalSummaryTurn(service, ...args),
      projectProviderExchange: (...args) => service.projectProviderExchange(...args),
    } }).catch((error: unknown) => error);
    await jest.advanceTimersByTimeAsync(0);
    expect(hosts()).toEqual(priorHosts);
    expect(evidence()).toEqual(priorEvidence);
    expect(http.records.filter(record => record.event === 'outbound_http_retry_wait' && record.purpose === 'internal-summary'))
      .toMatchObject(mode === 'auth' ? [] : [{ retry_reason: 'availability', delay_ms: 60_000 }]);
    if (mode === 'auth') {
      expect(jest.getTimerCount()).toBe(0);
      expect(await pending).toMatchObject({
        failure_phase: 'pre_provider', provider_exchanges: [],
        originalFailure: { message: expect.stringContaining('No healthy candidates') },
      });
    } else {
      expect(jest.getTimerCount()).toBe(1);
      await jest.advanceTimersByTimeAsync(59_999);
      expect(hosts()).toEqual(priorHosts);
      expect(evidence()).toEqual(priorEvidence);
      if (mode === 'abort') {
        const reason = new Error('summary owner stopped during shared cooldown');
        owner.abort(reason);
        expect(await pending).toBe(reason);
        expect(jest.getTimerCount()).toBe(0);
      } else {
        await jest.advanceTimersByTimeAsync(1);
        expect(await pending).toBe('fixed summary');
        expect(hosts()).toEqual([...priorHosts, 'test.example.test']);
        const body = String(fetch.mock.calls.at(-1)![1]!.body);
        expect(body).toBe(admitted.serializedRequest);
        expect(createHash('sha256').update(body).digest('hex')).toBe(admitted.requestSha256);
        expect(input.inputId).not.toBe(ordinary.inputId);
        expect(evidence()).toMatchObject([...priorEvidence, {
          session_id: internalCompactionSummarySessionId(sourceSessionId), source_input_id: input.inputId,
          attempt_index: 0, payload: { provider: CANDIDATE.provider, model: CANDIDATE.model, response_status: 200, status: 'ok' },
        }]);
      }
    }
    if (mode !== 'resume') {
      await jest.advanceTimersByTimeAsync(3_600_000);
      expect(hosts()).toEqual(priorHosts);
      expect(evidence()).toEqual(priorEvidence);
    }
    expect(jest.getTimerCount()).toBe(0);
  });

  it.each(['read-failure', 'independent-abort'] as const)(
    'settles admitted Codex summary %s through dispatch and actual exchange publication', async mode => {
      jest.useFakeTimers({ now: 0 });
      const projectRoot = mkdtempSync(join(tmpdir(), 'internal-summary-codex-failure-'));
      roots.push(projectRoot);
      initProjectTree(projectRoot);
      const candidate = { ...CANDIDATE, provider: 'openai-codex' } as const;
      const registry = invocationProviderRegistry([candidate],
        { [candidate.provider]: { transportProtocol: 'openai-codex-backend' } },
        { [candidate.provider]: makeCodexJwt('synthetic-account') });
      const availability = new MemoryCandidateAvailability();
      const markFailed = jest.spyOn(availability, 'markFailed');
      const http = capturedHttp();
      const service = new InvocationService({ projectRoot, registry, candidateAvailability: availability,
        freshness: NO_FRESHNESS_EFFECTS, outboundHttp: http.sink });
      const input = buildSummaryRequestInput({ candidate, sourceSessionId: 'agent:planner:project', instruction: 'instruction', items: [] });
      const verdict = service.preparePrimaryRequestAdmission(input).candidates[0];
      if (verdict?.kind !== 'admitted') throw new Error('Expected Codex admission');
      const request = verdict.plan.request;
      const admitted = admitSummaryRequest({
        serialization: { imageCount: request.imageCount, serializedRequest: request.serializedBody,
          requestSha256: request.requestHash, estimatedInputTokens: request.estimatedWireInputTokens },
        contextUtilizationFraction: .9, contextWindowTokens: 100_000, maxOutputTokens: 10_000,
      });
      if (admitted.kind !== 'admitted') throw new Error('Expected summary admission');
      const controller = new AbortController();
      const independent = mode === 'independent-abort';
      const reason = independent ? new DOMException('synthetic native abort', 'AbortError') : new TypeError('synthetic native read failure');
      const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) =>
        new Response(new ReadableStream({
          pull(stream) {
            expect(init!.signal!.aborted).toBe(false);
            stream.error(reason);
          },
        }), { status: 200 }));
      const project = jest.spyOn(service, 'projectProviderExchange');
      const settled = invokeSummaryRequest({
        input, admitted, signal: controller.signal, summarizerProvider: {
          candidate, contextWindowTokens: 100_000, maxOutputTokens: 10_000,
          materializeImage: async () => { throw new Error('No images'); },
          serializeSummaryRequest: () => { throw new Error('Already admitted'); },
          completeTurn: (...args) => executeInternalSummaryTurn(service, ...args),
          projectProviderExchange: (...args) => service.projectProviderExchange(...args),
        },
      }).catch((error: unknown) => error);
      await jest.advanceTimersByTimeAsync(independent ? 0 : 210_000);
      const interruption = new Error('cancel fourth outage wait');
      if (!independent) {
        expect(project).toHaveBeenCalledTimes(4);
        controller.abort(interruption);
      }
      const final = await settled;
      const count = independent ? 1 : 4;
      const message = independent ? reason.message : 'OpenAI Codex response body read interrupted.';
      if (independent) {
        expect(final).toBeInstanceOf(ProviderTurnFailure);
        expect(final).toMatchObject({ failure_phase: 'provider_attempt', originalFailure: { failure: { kind: 'cancelled', reason: 'abort' } } });
      } else expect(final).toBe(interruption);
      expect(fetch).toHaveBeenCalledTimes(count);
      expect(project).toHaveBeenCalledTimes(count);
      expect(readProviderExchangeEntries(projectRoot, 'agent:planner:project').map(entry => entry.data)).toMatchObject(
        Array.from({ length: count }, (_, index) => ({
          session_id: internalCompactionSummarySessionId('agent:planner:project'),
          source_input_id: input.inputId, attempt_index: index,
          payload: { status: 'error', terminal_conversation_output_id: null,
            ...(independent
              ? { error: { message: expect.stringContaining(message) } }
              : { response_status: 200, error: { name: 'LlmRequestError', message, status: 200 } }),
          },
        })),
      );
      assertLifecycles(http.records, count);
      expect(http.records.filter(record => record.event === 'outbound_http_terminal')).toMatchObject(
        Array.from({ length: count }, () => ({
          status: 200, outcome: 'failed', body_disposition: 'incomplete',
          error_code: independent ? 'protocol' : 'body_read_error',
        })),
      );
      expect(http.records.filter(record => record.event === 'outbound_http_retry_wait')).toMatchObject(
        independent ? [] : [30_000, 60_000, 120_000, 240_000].map(delay_ms => ({ retry_reason: 'outage', delay_ms })),
      );
      expect(controller.signal.aborted).toBe(!independent);
      expect(markFailed).toHaveBeenCalledTimes(independent ? 0 : 4);
      expect(jest.getTimerCount()).toBe(0);
    },
  );

  it('publishes only the real retryable summary attempt when cancellation interrupts its retry wait', async () => {
    jest.useFakeTimers({ now: 0 });
    const projectRoot = mkdtempSync(join(tmpdir(), 'internal-summary-retry-cancellation-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const registry = invocationProviderRegistry([CANDIDATE]);
    let waiting!: () => void;
    const waitEntered = new Promise<void>(resolve => { waiting = resolve; });
    const service = new InvocationService({ projectRoot, registry, candidateAvailability: new MemoryCandidateAvailability(), freshness: NO_FRESHNESS_EFFECTS, outboundHttp: record => { if (record.event === 'outbound_http_retry_wait') waiting(); } });
    const input = buildSummaryRequestInput({ candidate: CANDIDATE, sourceSessionId: 'agent:planner:project', instruction: 'instruction', items: [] });
    const admission = service.preparePrimaryRequestAdmission(input);
    const verdict = admission.candidates[0];
    if (!verdict || verdict.kind !== 'admitted') throw new Error('Expected admission');
    const plan = verdict.plan;
    const admitted = admitSummaryRequest({ serialization: { imageCount: 0, serializedRequest: plan.request.serializedBody, requestSha256: plan.request.requestHash, estimatedInputTokens: plan.request.estimatedWireInputTokens }, contextUtilizationFraction: .9, contextWindowTokens: 100_000, maxOutputTokens: 10_000 });
    if (admitted.kind !== 'admitted') throw new Error('Expected summary admission');
    const controller = new AbortController();
    const reason = new Error('urgent during retry delay');
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('not JSON', { status: 200 }));
    const project = jest.spyOn(service, 'projectProviderExchange');
    const waits = jest.fn<ObserveProviderWait>();
    const pending = invokeSummaryRequest({ input, admitted, signal: controller.signal, observeWait: waits, summarizerProvider: { candidate: CANDIDATE, contextWindowTokens: 100_000, maxOutputTokens: 10_000, materializeImage: async () => { throw new Error('No images'); }, serializeSummaryRequest: () => { throw new Error('Already admitted'); }, completeTurn: (...args) => executeInternalSummaryTurn(service, ...args), projectProviderExchange: (...args) => service.projectProviderExchange(...args) } }).catch(error => error);
    await jest.advanceTimersByTimeAsync(0);
    await waitEntered;
    expect(jest.getTimerCount()).toBe(1);
    expect(waits.mock.calls).toEqual([[{ purpose: 'internal-summary', reason: 'standard', outage: null, reevaluateAt: new Date(60_000).toISOString() }]]);
    expect(project).toHaveBeenCalledTimes(1);
    const prefix = readProviderExchangeEntries(projectRoot, 'agent:planner:project');
    expect(prefix).toMatchObject([{ data: {
      session_id: internalCompactionSummarySessionId('agent:planner:project'),
      source_input_id: input.inputId, attempt_index: 0,
      payload: { status: 'error', terminal_conversation_output_id: null },
    } }]);
    controller.abort(reason);
    expect(await pending).toBe(reason);
    expect(waits.mock.calls.slice(1)).toEqual([[null]]);
    const entries = readProviderExchangeEntries(projectRoot, 'agent:planner:project');
    expect(entries).toHaveLength(1);
    expect(entries[0]!.data).toMatchObject({ source_input_id: input.inputId, attempt_index: 0, payload: { status: 'error' } });
    expect(project).toHaveBeenCalledTimes(1);
    expect(entries).toEqual(prefix);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });
  it.each(['headers', 'streaming_body', 'retry_then_headers'] as const)('projects the real cancelled %s transport attempt before returning the exact summary owner reason', async phase => {
    if (phase === 'retry_then_headers') jest.useFakeTimers({ now: 0 });
    const projectRoot = mkdtempSync(join(tmpdir(), 'internal-summary-cancellation-'));
    roots.push(projectRoot);
    const registry = invocationProviderRegistry([CANDIDATE]);
    const availability = new MemoryCandidateAvailability();
    const failed = jest.spyOn(availability, 'markFailed');
    const service = new InvocationService({ projectRoot, registry, candidateAvailability: availability, freshness: NO_FRESHNESS_EFFECTS });
    const input = buildSummaryRequestInput({ candidate: CANDIDATE, sourceSessionId: 'agent:planner:project', instruction: 'instruction', items: [] });
    const admission = service.preparePrimaryRequestAdmission(input);
    const verdict = admission.candidates[0];
    if (!verdict || verdict.kind !== 'admitted') throw new Error('Expected admitted request');
    const plan = verdict.plan;
    const admitted = admitSummaryRequest({ serialization: { imageCount: 0, serializedRequest: plan.request.serializedBody, requestSha256: plan.request.requestHash, estimatedInputTokens: plan.request.estimatedWireInputTokens }, contextUtilizationFraction: .9, contextWindowTokens: 100_000, maxOutputTokens: 10_000 });
    if (admitted.kind !== 'admitted') throw new Error('Expected summary admission');
    const controller = new AbortController();
    const reason = new Error('urgent summary interruption');
    let entered!: () => void;
    const transportEntered = new Promise<void>(resolve => { entered = resolve; });
    let sends = 0;
    const transport = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      if (++sends === 1 && phase === 'retry_then_headers') return new Response('not JSON', { status: 200 });
      entered();
      if (phase === 'streaming_body') return new Response(new ReadableStream<Uint8Array>({ start(stream) { init!.signal!.addEventListener('abort', () => stream.error(Object.assign(new Error('native body abort'), { name: 'AbortError' })), { once: true }); } }), { status: 200 });
      return await new Promise<never>((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(Object.assign(new Error('native transport abort'), { name: 'AbortError' })), { once: true }));
    });
    const project = jest.fn<import('../../src/runtime/actors/compaction/summarizer.js').SummarizerProviderPort['projectProviderExchange']>();
    const pending = invokeSummaryRequest({ input, admitted, signal: controller.signal, summarizerProvider: { candidate: CANDIDATE, contextWindowTokens: 100_000, maxOutputTokens: 10_000, materializeImage: async () => { throw new Error('No images'); }, serializeSummaryRequest: () => { throw new Error('Already admitted'); }, completeTurn: (...args) => executeInternalSummaryTurn(service, ...args), projectProviderExchange: project } }).catch(error => error);
    if (phase === 'retry_then_headers') await jest.advanceTimersByTimeAsync(60_000);
    await transportEntered;
    controller.abort(reason);
    expect(await pending).toBe(reason);
    const projected = project.mock.calls.map(call => call[3]);
    const count = phase === 'retry_then_headers' ? 2 : 1;
    expect(projected).toHaveLength(count);
    expect(projected.map(attempt => attempt.attempt_index)).toEqual(Array.from({ length: count }, (_, i) => i));
    expect(projected.at(-1)).toMatchObject({ source_input_id: input.inputId, status: 'error', error: { name: 'Error', message: reason.message } });
    expect(transport).toHaveBeenCalledTimes(count);
    expect(failed).not.toHaveBeenCalled();
  });
  it('uses actual successful summary admission, retains U and bytes, and rejects changed hashes or no-fit before fetch', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'internal-summary-turn-'));
    roots.push(projectRoot);
    const registry = invocationProviderRegistry([CANDIDATE]);
    const service = new InvocationService({ projectRoot, registry, candidateAvailability: new MemoryCandidateAvailability(), freshness: NO_FRESHNESS_EFFECTS });
    const input = buildSummaryRequestInput({ candidate: CANDIDATE, sourceSessionId: 'agent:planner:project', instruction: 'instruction', items: [] });
    const capabilities = registry.getEffectiveCapabilities(CANDIDATE);
    const pack = (instruction: string): AdmittedSummaryRequest => {
      const plan = buildCandidateRequest({ candidate: CANDIDATE, capabilities, adapter: selectLlmProtocolAdapter(capabilities.transportProtocol), systemPrompt: instruction, providerConversation: input.providerConversation, options: buildLlmOptions(input.agentName, input.tools, input.terminalToolNames, { temperature: 0, max_tokens: 2000 }, undefined, input.inputId, { projectRoot, sessionId: input.sessionId }) });
      const result = admitSummaryRequest({ serialization: { imageCount: plan.request.imageCount, serializedRequest: plan.request.serializedBody, requestSha256: plan.request.requestHash, estimatedInputTokens: plan.request.estimatedWireInputTokens }, contextUtilizationFraction: .9, contextWindowTokens: capabilities.contextWindowTokens!, maxOutputTokens: capabilities.maxOutputTokens! });
      if (result.kind !== 'admitted') throw new Error('fixture must fit');
      return result;
    };
    const packed = pack(input.systemPrompt);
    const sent: string[] = [];
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => { sent.push(String(init!.body)); return chatSuccess('summary'); });
    const prepare = service.preparePrimaryRequestAdmission.bind(service);
    jest.spyOn(service, 'preparePrimaryRequestAdmission').mockImplementation((request) => {
      expect(request.contextUtilizationFraction).toBe(.9);
      const result = prepare(request);
      expect(result.bindings.contextUtilizationFraction).toBe(.9);
      return result;
    });
    await expect(executeInternalSummaryTurn(service, input, packed, jest.fn(), new AbortController().signal)).resolves.toMatchObject({ result: { kind: 'message', content: 'summary' } });
    expect(sent).toEqual([packed.serializedRequest]);
    expect(createHash('sha256').update(sent[0]!).digest('hex')).toBe(packed.requestSha256);
    await expect(executeInternalSummaryTurn(service, input, pack('different instruction'), jest.fn(), new AbortController().signal)).rejects.toBeInstanceOf(AdmissionIntegrityError);
    const tooLarge = { ...input, systemPrompt: 'x'.repeat(500_000) };
    const rejected = await executeInternalSummaryTurn(service, tooLarge, packed, jest.fn(), new AbortController().signal).catch((error: unknown) => error);
    expect(rejected).toBeInstanceOf(LocalExactAdmissionError);
    expect(rejected).toMatchObject({ source: 'internal_summary', reason: 'capacity' });
    expect(sent).toHaveLength(1);
  });
});
