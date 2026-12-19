import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProviderExchangeRecorder as realRecorder } from '../../../src/agents/provider-exchange-recorder.js';
import type { ProviderWait } from '../../../src/contracts/index.js';
import { NO_FRESHNESS_EFFECTS, PublicationOutcomeUnknownError } from '../../../src/contracts/index.js';
import type { OutboundHttpEmitter } from '../../../src/contracts/outbound-http.js';
import { publishProjectBroadcast, selectProjectNotices } from '../../../src/persistence/project-notices.js';

const roots: string[] = [];
let holdRecorder: (() => Promise<void>) | undefined;
jest.unstable_mockModule('../../../src/agents/provider-exchange-recorder.js', () => ({
  createProviderExchangeRecorder() {
    const recorder = realRecorder();
    if (!holdRecorder) return recorder;
    const hold = holdRecorder;
    return { ...recorder, async beginExchange(meta: Parameters<typeof recorder.beginExchange>[0]) {
      const handle = await recorder.beginExchange(meta);
      await hold();
      return handle;
    } };
  },
}));
// Load the runner with the recorder interception installed before the actor
// and project fixtures can transitively import it.
const { InvocationService } = await import('../../../src/agents/invocation-service.js');
const { MemoryCandidateAvailability } = await import('../../../src/agents/candidate-availability.js');
const { ConversationLLMActor } = await import('../../../src/runtime/actors/llm-actor.js');
const { createInvocationServiceProvider } = await import('../../../src/application/invocation-service-provider.js');
const { appendConversationBatch, readConversation } = await import('../../../src/persistence/conversation-file.js');
const { providerExchangeFile } = await import('../../../src/persistence/layout.js');
const { readProviderExchangeEntries } = await import('../../../src/persistence/provider-exchange-log.js');
const { agentMessageSchema } = await import('../../../src/schemas/index.js');
const { prepareCompaction } = await import('../../../src/runtime/actors/compaction/compactor.js');
const { buildPreparedInvocationContext } = await import('../../../src/runtime/actors/context/context-blocks.js');
const { initProjectTree } = await import('../../helpers/canonical-project.js');
const { testCompactor, unusedSummarizerProvider } = await import('../../helpers/llm-test-helpers.js');
const { chatSuccess, invocationProviderRegistry } = await import('../../helpers/invocation-provider-fixture.js');
afterEach(() => { holdRecorder = undefined; jest.useRealTimers(); jest.restoreAllMocks(); while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });

function fixture(outboundHttp?: OutboundHttpEmitter, fallback = false) {
  const root = mkdtempSync(join(tmpdir(), 'llm-real-provider-cancel-')); roots.push(root); initProjectTree(root);
  const sessionId = 'agent:analyst:global' as const;
  const inputId = '00000000-0000-4000-8000-000000000001';
  const candidate = { provider: 'test', account: null, model: 'test-model' };
  const candidates = [candidate];
  if (fallback) candidates.push({ ...candidate, provider: 'alternate' });
  const conversationChanged = jest.fn();
  const exchangeChanged = jest.fn();
  const conversations = { projectRoot: root, changes: { conversationChanged, agentMembershipChanged: jest.fn() } };
  appendConversationBatch(conversations, [agentMessageSchema.parse({ id: 'activation', session_id: sessionId, role: 'system', kind: 'activity', content: JSON.stringify({ event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' }, agent_name: 'analyst', input_id: inputId, timestamp: '2026-10-01T00:00:00.000Z' }), context_policy: { kind: 'structural', behavior: 'activation_boundary' }, round_id: 'r-pre-00000000000000000000000000000000', message_index: 0, block_index: 0, timestamp: '2026-10-01T00:00:00.000Z' })]);
  const availability = new MemoryCandidateAvailability();
  const service = new InvocationService({ projectRoot: root, registry: invocationProviderRegistry(candidates), candidateAvailability: availability, outboundHttp, freshness: { ...NO_FRESHNESS_EFFECTS, llmExchangeChanged: exchangeChanged } });
  let fatalEntered!: (error: PublicationOutcomeUnknownError) => void;
  const fatalDelivery = new Promise<PublicationOutcomeUnknownError>((resolve) => { fatalEntered = resolve; });
  const fatal = jest.fn((error: PublicationOutcomeUnknownError): never => { fatalEntered(error); throw error; });
  const projections: { change: 'wait-only' | undefined; wait: ProviderWait | null }[] = [];
  const actor = new ConversationLLMActor({ purpose: { kind: 'global-agent' }, agentId: sessionId, provider: createInvocationServiceProvider(service, root), conversations, compactor: testCompactor, summarizerProvider: unusedSummarizerProvider, fatalPort: { publicationOutcomeUnknown: fatal }, runtimeProjectionChanged: change => { projections.push({ change, wait: actor.providerWait() }); } });
  const preparedCompaction = prepareCompaction({ context_utilization_fraction: .8, trigger_fraction: .8, tail_fraction: .25, snap: 'compact_straddler' }, 'system', [], 8_000, 2_000);
  const input = { inputId, agentId: sessionId, agentName: 'analyst' as const, sessionId, systemPrompt: 'system', providerConversation: { sourceSessionId: sessionId, messages: [] }, tools: [], compiledToolContracts: [], terminalToolNames: [], modelParams: { temperature: 0 }, preparedCompaction, preparedContext: buildPreparedInvocationContext({ instructionText: 'system', terminalToolNames: [], compiledTools: [], stableBlocks: [], preparedCompaction }), capabilityRequest: {}, routePass: { kind: 'ordinary' as const, candidateChain: candidates } };
  let release!: (response: Response) => void;
  let entered!: () => void;
  const started = new Promise<void>((resolve) => { entered = resolve; });
  const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise((resolve) => { release = resolve; entered(); }));
  return { root, actor, input, service, availability, fatal, fatalDelivery, conversationChanged, exchangeChanged, projections, fetch, started, release: (response: Response) => release(response) };
}

describe('real InvocationService actor settlement ownership', () => {
  it('publishes the unlinked failure before fallback dispatch and the assistant link before handoff', async () => {
    const f = fixture(undefined, true);
    const terminal = jest.fn();
    const turn = f.actor.turn(f.input, undefined, terminal);
    await f.started;
    const before = readConversation(f.root, f.input.sessionId).physicalRows;
    let dispatched!: () => void;
    const fallback = new Promise<void>(resolve => { dispatched = resolve; });
    let complete!: (response: Response) => void;
    f.fetch.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; dispatched(); }));
    f.release(new Response('{}', { status: 408 }));
    await fallback;
    expect(readConversation(f.root, f.input.sessionId).physicalRows).toEqual(before);
    expect(readProviderExchangeEntries(f.root, f.input.sessionId)).toMatchObject([
      { data: { attempt_index: 0, payload: { provider: 'test', status: 'error', terminal_conversation_output_id: null } } },
    ]);
    complete(chatSuccess('fallback result'));
    await expect(turn).resolves.toMatchObject({ type: 'result' });
    const assistant = readConversation(f.root, f.input.sessionId).sourceRows.find(row => row.role === 'assistant')!;
    expect(readProviderExchangeEntries(f.root, f.input.sessionId)).toMatchObject([
      { data: { attempt_index: 0, payload: { terminal_conversation_output_id: null } } },
      { data: { attempt_index: 1, payload: { provider: 'alternate', status: 'ok', assistant_output_ids: [assistant.id] } } },
    ]);
    expect(f.exchangeChanged.mock.invocationCallOrder[0]).toBeLessThan(f.fetch.mock.invocationCallOrder[1]!);
    expect(f.exchangeChanged.mock.invocationCallOrder[1]).toBeLessThan(terminal.mock.invocationCallOrder[0]!);
    f.actor.dispose(new Error('test complete'));
    await expect(f.actor.join()).resolves.toEqual({ status: 'joined' });
  });

  it.each(['graceful', 'revoked'] as const)('settles %s cancellation across recorder entry without dispatch', async mode => {
    const f = fixture();
    publishProjectBroadcast(f.root, 'Pending after cancellation');
    const terminal = jest.fn();
    let entered!: () => void;
    let release!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const held = new Promise<void>(resolve => { release = resolve; });
    holdRecorder = () => { entered(); return held; };
    const execution = jest.spyOn(f.service, 'executeAdmittedWithRecovery');
    f.fetch.mockResolvedValue(chatSuccess('unexpected dispatch'));
    const pending = f.actor.turn(f.input, undefined, terminal);
    const reason = new Error('cancel during recorder entry');
    try {
      await Promise.race([started, pending.then(() => { throw new Error('Turn completed without recorder interception.'); })]);
      if (mode === 'graceful') f.actor.requestGracefulCancellation(reason);
      else {
        f.actor.dispose(reason);
        await expect(pending).rejects.toBe(reason);
        await expect(f.actor.join()).resolves.toEqual({ status: 'external_dependency_abandoned', abandonedCount: 1 });
      }
    } finally {
      holdRecorder = undefined;
      release();
    }
    await expect(execution.mock.results[0]!.value).rejects.toMatchObject({
      originalFailure: reason, provider_exchanges: [{ source_input_id: f.input.inputId, attempt_index: 0, status: 'error' }],
    });
    if (mode === 'graceful') {
      await expect(pending).resolves.toMatchObject({ type: 'error', error: reason.message });
      expect(readProviderExchangeEntries(f.root, f.input.sessionId)).toMatchObject([{ data: {
        source_input_id: f.input.inputId, attempt_index: 0,
        payload: { status: 'error', terminal_conversation_output_id: `${f.input.inputId}:error` },
      } }]);
    } else await new Promise<void>(resolve => setImmediate(resolve));
    await expect(f.actor.join()).resolves.toEqual({ status: 'joined' });
    expect(f.fetch).not.toHaveBeenCalled();
    expect(f.exchangeChanged).toHaveBeenCalledTimes(mode === 'graceful' ? 1 : 0);
    expect(selectProjectNotices(f.root, f.input.sessionId)?.data).toContain('Pending after cancellation');
    expect(terminal).not.toHaveBeenCalled();
  });

  it('joins terminal ownership when disposal occurs in the assistant observer, before exchange and handoff', async () => {
    const f = fixture();
    const terminal = jest.fn();
    const pending = f.actor.turn(f.input, undefined, terminal);
    await f.started;
    const order: string[] = [];
    f.conversationChanged.mockImplementationOnce(() => {
      order.push(f.actor.dispose(new Error('dispose during assistant publication')));
    });
    f.exchangeChanged.mockImplementation(() => { order.push('exchange'); });
    terminal.mockImplementation(() => { order.push('handoff'); });
    f.release(chatSuccess('owned result'));
    await expect(pending).resolves.toMatchObject({ type: 'result' });
    await expect(f.actor.join()).resolves.toEqual({ status: 'joined' });
    expect(order).toEqual(['joining_owned_completion', 'exchange', 'handoff']);
    const output = readConversation(f.root, f.input.sessionId).sourceRows.find(row => row.role === 'assistant')!;
    expect(readProviderExchangeEntries(f.root, f.input.sessionId)).toMatchObject([
      { data: { payload: { status: 'ok', assistant_output_ids: [output.id] } } },
    ]);
  });

  it('clears and re-enters the overload wait when the timer wakes one millisecond before eligibility', async () => {
    jest.useFakeTimers({ now: Date.UTC(2026, 9, 1, 0, 0, 1) });
    const sleeps: { delay: number; attempt: number | undefined }[] = [];
    const f = fixture(event => {
      if (event.event === 'outbound_http_retry_wait')
        sleeps.push({ delay: event.delay_ms, attempt: event.attempt_index });
    });
    const samples = () => f.projections.filter(({ change }) => change === 'wait-only').map(({ wait }) => wait);
    const turn = f.actor.turn(f.input, undefined, jest.fn());
    await f.started;
    f.release(new Response('{"error":{"code":"server_is_overloaded"}}', { status: 503 }));
    await jest.advanceTimersByTimeAsync(0);
    const due = Date.now() + 30_000;
    const reevaluateAt = new Date(due).toISOString();
    const overload = (elapsedMs: number): ProviderWait => ({
      purpose: 'primary', reason: 'overload', reevaluateAt,
      outage: { attempts: 1, elapsedMs, lastFailure: 'server_overloaded', eligibleAt: reevaluateAt },
    });
    const initial = overload(0);
    const residual = overload(29_999);
    expect(samples()).toStrictEqual([initial]);
    jest.setSystemTime(Date.now() - 1);
    await jest.advanceTimersByTimeAsync(30_000);
    expect(Date.now()).toBe(due - 1);
    expect(f.fetch).toHaveBeenCalledTimes(1);
    expect(f.exchangeChanged).toHaveBeenCalledTimes(1);
    expect(readProviderExchangeEntries(f.root, f.input.sessionId)).toMatchObject([
      { data: { attempt_index: 0, payload: { status: 'error', response_status: 503, terminal_conversation_output_id: null } } },
    ]);
    expect(samples()).toStrictEqual([initial, null, residual]);
    const expectedSleeps = [{ delay: 30_000, attempt: 0 }, { delay: 1, attempt: 0 }];
    expect(sleeps).toStrictEqual(expectedSleeps);

    let atDispatch: { wait: ProviderWait | null; samples: ReturnType<typeof samples> } | undefined;
    f.fetch.mockImplementationOnce(async () => {
      atDispatch = { wait: f.actor.providerWait(), samples: samples() };
      return chatSuccess('retry result');
    });
    await jest.advanceTimersByTimeAsync(1);
    const edges = [initial, null, residual, null];
    expect(atDispatch).toStrictEqual({ wait: null, samples: edges });
    await expect(turn).resolves.toMatchObject({ type: 'result' });
    f.actor.dispose(new Error('test complete'));
    await expect(f.actor.join()).resolves.toEqual({ status: 'joined' });
    expect(samples()).toStrictEqual(edges);
    expect(sleeps).toStrictEqual(expectedSleeps);
    expect(f.fetch).toHaveBeenCalledTimes(2);
    expect(f.exchangeChanged).toHaveBeenCalledTimes(2);
    expect(readProviderExchangeEntries(f.root, f.input.sessionId)).toMatchObject([
      { data: { attempt_index: 0, payload: { status: 'error', terminal_conversation_output_id: null } } },
      { data: { attempt_index: 1, payload: { status: 'ok' } } },
    ]);
  });

  it('retains the wait through graceful cancellation until the owning delay aborts', async () => {
    jest.useFakeTimers({ now: Date.UTC(2026, 9, 1, 0, 0, 1) });
    const f = fixture();
    const terminal = jest.fn();
    const turn = f.actor.turn(f.input, undefined, terminal);
    await f.started;
    expect(f.actor.providerWait()).toBeNull();
    const before = readConversation(f.root, f.input.sessionId).physicalRows;
    f.release(new Response('{"error":{"code":"server_is_overloaded"}}', { status: 503 }));
    await jest.advanceTimersByTimeAsync(0);
    const wait = f.actor.providerWait();
    const reevaluateAt = new Date(Date.now() + 30_000).toISOString();
    expect(wait).toEqual({
      purpose: 'primary', reason: 'overload', reevaluateAt,
      outage: { attempts: 1, elapsedMs: 0, lastFailure: 'server_overloaded', eligibleAt: reevaluateAt },
    });
    expect(readConversation(f.root, f.input.sessionId).physicalRows).toEqual(before);
    const prefix = readProviderExchangeEntries(f.root, f.input.sessionId);
    expect(prefix).toMatchObject([{ data: {
      source_input_id: f.input.inputId, attempt_index: 0,
      payload: { status: 'error', response_status: 503, terminal_conversation_output_id: null },
    } }]);
    expect(f.exchangeChanged).toHaveBeenCalledTimes(1);
    const reason = new Error('cancel during the provider sleep');
    f.actor.requestGracefulCancellation(reason);
    expect(f.actor.providerWait()).toBe(wait);
    await expect(turn).resolves.toMatchObject({ type: 'error', error: reason.message });
    expect(f.actor.providerWait()).toBeNull();
    expect(f.projections.filter(({ change }) => change === 'wait-only')).toEqual([
      { change: 'wait-only', wait },
      { change: 'wait-only', wait: null },
    ]);
    await expect(f.actor.join()).resolves.toEqual({ status: 'joined' });
    await jest.advanceTimersByTimeAsync(30_001);
    expect(readProviderExchangeEntries(f.root, f.input.sessionId)).toEqual(prefix);
    expect(f.exchangeChanged).toHaveBeenCalledTimes(1);
    expect(f.fetch).toHaveBeenCalledTimes(1);
    expect(terminal).not.toHaveBeenCalled();
  });
  it.each([
    [500, 4, 180_000, 'no remaining eligible route or finite retry budget', 'server_transient'],
    [429, 1, 7_200_000, 'finite availability deadline reached', 'rate_limit'],
  ] as const)('reports scheduler exhaustion after HTTP %i in the outcome and sole linked issue', async (status, attempts, elapsed, reason, kind) => {
    jest.useFakeTimers({ now: Date.UTC(2026, 9, 1, 0, 0, 1) });
    const f = fixture();
    const terminal = jest.fn();
    f.fetch.mockImplementation(async () => new Response('{"error":{"message":"private detail"}}', {
      status, headers: status === 429 ? { 'Retry-After': '10800' } : {},
    }));
    const turn = f.actor.turn(f.input, undefined, terminal);
    await jest.advanceTimersByTimeAsync(0);
    const prefix = readProviderExchangeEntries(f.root, f.input.sessionId);
    expect(prefix).toMatchObject([{ data: { attempt_index: 0, payload: { terminal_conversation_output_id: null } } }]);
    await jest.advanceTimersByTimeAsync(elapsed);
    const message = `Provider recovery exhausted: ${reason}; model attempts: ${attempts}; elapsed: ${elapsed} ms; last failure: ${kind}.`;
    await expect(turn).resolves.toMatchObject({ type: 'error', error: message });
    const id = `${f.input.inputId}:error`;
    expect(readConversation(f.root, f.input.sessionId).sourceRows.filter(row => row.kind === 'model_issue'))
      .toMatchObject([{ id, content: message }]);
    expect(readProviderExchangeEntries(f.root, f.input.sessionId)).toMatchObject(
      Array.from({ length: attempts }, (_, attempt_index) => ({
        data: { attempt_index, payload: { status: 'error', response_status: status, terminal_conversation_output_id: status === 500 && attempt_index === attempts - 1 ? id : null } },
      })),
    );
    if (status === 429) expect(readProviderExchangeEntries(f.root, f.input.sessionId)).toEqual(prefix);
    expect(f.exchangeChanged).toHaveBeenCalledTimes(attempts);
    expect(f.fetch).toHaveBeenCalledTimes(attempts);
    expect(f.actor.providerWait()).toBeNull();
    expect(terminal).toHaveBeenCalledTimes(1);
    expect(terminal).toHaveBeenCalledWith(expect.objectContaining({
      outcome: expect.objectContaining({ type: 'error', error: message }),
    }));
    f.actor.dispose(new Error('test complete'));
    await expect(f.actor.join()).resolves.toEqual({ status: 'joined' });
    expect(jest.getTimerCount()).toBe(0);
  });
  it('keeps a genuine primary provider failure racing graceful cancellation as an error with its real exchange', async () => {
    const f = fixture();
    const failed = jest.spyOn(f.availability, 'markFailed');
    const terminal = jest.fn();
    const pending = f.actor.turn(f.input, undefined, terminal);
    await f.started;
    const reason = new Error('controlled interruption');
    f.actor.requestGracefulCancellation(reason);
    f.release(new Response('{}', { status: 503 }));
    const outcome = await pending;
    expect(outcome).toMatchObject({ type: 'error' });
    if (outcome.type !== 'error') throw new Error('Expected genuine provider error');
    expect(outcome.error).not.toBe(reason.message);
    const rows = readConversation(f.root, f.input.sessionId).sourceRows;
    expect(rows.filter(row => row.kind === 'model_issue')).toMatchObject([{ id: `${f.input.inputId}:error`, content: outcome.error }]);
    const evidence = readFileSync(providerExchangeFile(f.root, f.input.sessionId), 'utf8').trim().split('\n').flatMap(line => JSON.parse(line).rows);
    expect(evidence).toMatchObject([{ data: { attempt_index: 0, payload: { status: 'error', response_status: 503, terminal_conversation_output_id: `${f.input.inputId}:error` } } }]);
    expect(f.fetch).toHaveBeenCalledTimes(1);
    expect(failed).not.toHaveBeenCalled();
    expect(terminal).not.toHaveBeenCalled();
    await expect(f.actor.join()).resolves.toEqual({ status: 'joined' });
  });
  it('persists known graceful success and its one linked exchange through the normal actor completion, without terminal callback', async () => {
    const f = fixture();
    const succeeded = jest.spyOn(f.availability, 'markSucceeded');
    const terminal = jest.fn();
    const pending = f.actor.turn(f.input, undefined, terminal);
    await f.started;
    f.actor.requestGracefulCancellation(new Error('controlled interruption'));
    f.release(chatSuccess('known result'));
    await expect(pending).resolves.toMatchObject({ type: 'result' });
    const rows = readConversation(f.root, f.input.sessionId).sourceRows;
    const output = rows.find((row) => row.role === 'assistant' && row.content === 'known result');
    expect(output).toBeDefined();
    expect(rows.some((row) => row.kind === 'model_issue' || row.content.includes('llm_turn_error'))).toBe(false);
    const evidence = readFileSync(providerExchangeFile(f.root, f.input.sessionId), 'utf8').trim().split('\n').flatMap((line) => JSON.parse(line).rows).filter((row) => row.type === 'provider_exchange');
    expect(evidence).toHaveLength(1);
    expect(evidence[0].data).toMatchObject({ source_input_id: f.input.inputId, attempt_index: 0, payload: { status: 'ok', assistant_output_ids: [output!.id] } });
    expect(f.fetch).toHaveBeenCalledTimes(1);
    expect(succeeded).not.toHaveBeenCalled();
    expect(terminal).not.toHaveBeenCalled();
    await expect(f.actor.continueAfterPlainText([], undefined, terminal)).rejects.toThrow(/no open plain-text result/);
    await expect(f.actor.join()).resolves.toEqual({ status: 'joined' });
  });

  it('fences a late known success after immediate owner revocation from all output, evidence, hints and delivery', async () => {
    const f = fixture();
    const terminal = jest.fn();
    const pending = f.actor.turn(f.input, undefined, terminal);
    await f.started;
    const before = readConversation(f.root, f.input.sessionId).sourceRows;
    const hints = f.conversationChanged.mock.calls.length;
    const reason = new Error('immediate revocation');
    expect(f.actor.dispose(reason)).toBe('revoked_before_owned_completion');
    await expect(pending).rejects.toBe(reason);
    f.release(chatSuccess('late result'));
    await f.actor.join();
    expect(readConversation(f.root, f.input.sessionId).sourceRows).toEqual(before);
    expect(existsSync(providerExchangeFile(f.root, f.input.sessionId))).toBe(false);
    expect(f.conversationChanged).toHaveBeenCalledTimes(hints);
    expect(f.exchangeChanged).not.toHaveBeenCalled();
    expect(terminal).not.toHaveBeenCalled();
  });

  it.each(['projection', 'hint'] as const)('halts on ordinary intermediate %s failure before waiting or issuing', async stage => {
    const f = fixture();
    const failure = new Error('cannot publish evidence');
    const projection = jest.spyOn(f.service, 'projectProviderExchange');
    const terminal = jest.fn();
    if (stage === 'hint') f.exchangeChanged.mockImplementation(() => { throw failure; });
    else projection.mockImplementation(() => { throw failure; });
    const turn = f.actor.turn(f.input, undefined, terminal);
    await f.started;
    const before = readConversation(f.root, f.input.sessionId).physicalRows;
    f.release(new Response('{}', { status: 503 }));
    await expect(turn).rejects.toMatchObject({ cause: failure });
    expect(readConversation(f.root, f.input.sessionId).physicalRows).toEqual(before);
    if (stage === 'hint') expect(readProviderExchangeEntries(f.root, f.input.sessionId)).toHaveLength(1);
    expect(f.fetch).toHaveBeenCalledTimes(1);
    expect(projection).toHaveBeenCalledTimes(1);
    expect(f.projections.filter(({ change }) => change === 'wait-only')).toHaveLength(0);
    expect(terminal).not.toHaveBeenCalled();
  });

  it('halts at uncertain outage observation after projection but before sleep or terminal delivery', async () => {
    jest.useFakeTimers();
    const failure = new PublicationOutcomeUnknownError();
    const events: string[] = [];
    const f = fixture(record => {
      events.push(record.event);
      if (record.event === 'outbound_http_retry_wait') throw failure;
    });
    const projection = jest.spyOn(f.service, 'projectProviderExchange');
    const terminal = jest.fn();
    void f.actor.turn(f.input, undefined, terminal);
    await f.started;
    f.release(new Response('{}', { status: 503 }));
    await expect(f.fatalDelivery).resolves.toBe(failure);
    expect(events).toEqual(['outbound_http_dispatch', 'outbound_http_headers', 'outbound_http_terminal', 'outbound_http_retry_wait']);
    expect(f.fetch).toHaveBeenCalledTimes(1);
    expect(f.projections.filter(({ change }) => change === 'wait-only')).toHaveLength(0);
    expect(projection).toHaveBeenCalledTimes(1);
    expect(terminal).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('hands completion evidence publication uncertainty to fatal ownership without a secondary error append', async () => {
    const f = fixture();
    const failure = new PublicationOutcomeUnknownError();
    const projection = jest.spyOn(f.service, 'projectProviderExchange').mockImplementation(() => { throw failure; });
    const terminal = jest.fn();
    void f.actor.turn(f.input, undefined, terminal);
    await f.started;
    f.actor.requestGracefulCancellation(new Error('controlled interruption'));
    f.release(chatSuccess('known result'));
    // The fatal owner terminates production; it does not promise caller settlement.
    await expect(f.fatalDelivery).resolves.toBe(failure);
    expect(f.fatal).toHaveBeenCalledWith(failure);
    expect(projection).toHaveBeenCalledTimes(1);
    expect(f.conversationChanged.mock.invocationCallOrder.at(-1)).toBeLessThan(projection.mock.invocationCallOrder[0]!);
    expect(terminal).not.toHaveBeenCalled();
  });
});
