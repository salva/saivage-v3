import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConversationLLMActor } from '../../../src/runtime/actors/llm-actor.js';
import { InvocationService } from '../../../src/agents/invocation-service.js';
import { MemoryCandidateAvailability } from '../../../src/agents/candidate-availability.js';
import { createInvocationServiceProvider } from '../../../src/application/invocation-service-provider.js';
import { NO_FRESHNESS_EFFECTS, PublicationOutcomeUnknownError, type ProviderWait } from '../../../src/contracts/index.js';
import type { OutboundHttpEmitter } from '../../../src/contracts/outbound-http.js';
import { appendConversationBatch, readConversation } from '../../../src/persistence/conversation-file.js';
import { providerExchangeFile } from '../../../src/persistence/layout.js';
import { readProviderExchangeEntries } from '../../../src/persistence/provider-exchange-log.js';
import { agentMessageSchema } from '../../../src/schemas/index.js';
import { prepareCompaction } from '../../../src/runtime/actors/compaction/compactor.js';
import { buildPreparedInvocationContext } from '../../../src/runtime/actors/context/context-blocks.js';
import { initProjectTree } from '../../helpers/canonical-project.js';
import { testCompactor, unusedSummarizerProvider } from '../../helpers/llm-test-helpers.js';
import { chatSuccess, invocationProviderRegistry } from '../../helpers/invocation-provider-fixture.js';

const roots: string[] = [];
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });

function fixture(outboundHttp?: OutboundHttpEmitter) {
  const root = mkdtempSync(join(tmpdir(), 'llm-real-provider-cancel-')); roots.push(root); initProjectTree(root);
  const sessionId = 'agent:analyst:global' as const;
  const inputId = '00000000-0000-4000-8000-000000000001';
  const candidate = { provider: 'test', account: null, model: 'test-model' };
  const conversationChanged = jest.fn();
  const exchangeChanged = jest.fn();
  const conversations = { projectRoot: root, changes: { conversationChanged, agentMembershipChanged: jest.fn() } };
  appendConversationBatch(conversations, [agentMessageSchema.parse({ id: 'activation', session_id: sessionId, role: 'system', kind: 'activity', content: JSON.stringify({ event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' }, agent_name: 'analyst', input_id: inputId, timestamp: '2026-10-01T00:00:00.000Z' }), context_policy: { kind: 'structural', behavior: 'activation_boundary' }, round_id: 'r-pre-00000000000000000000000000000000', message_index: 0, block_index: 0, timestamp: '2026-10-01T00:00:00.000Z' })]);
  const availability = new MemoryCandidateAvailability();
  const service = new InvocationService({ projectRoot: root, registry: invocationProviderRegistry([candidate]), candidateAvailability: availability, outboundHttp, freshness: { ...NO_FRESHNESS_EFFECTS, llmExchangeChanged: exchangeChanged } });
  let fatalEntered!: (error: PublicationOutcomeUnknownError) => void;
  const fatalDelivery = new Promise<PublicationOutcomeUnknownError>((resolve) => { fatalEntered = resolve; });
  const fatal = jest.fn((error: PublicationOutcomeUnknownError): never => { fatalEntered(error); throw error; });
  const projections: { change: 'wait-only' | undefined; wait: ProviderWait | null }[] = [];
  const actor = new ConversationLLMActor({ purpose: { kind: 'global-agent' }, agentId: sessionId, provider: createInvocationServiceProvider(service, root), conversations, compactor: testCompactor, summarizerProvider: unusedSummarizerProvider, fatalPort: { publicationOutcomeUnknown: fatal }, runtimeProjectionChanged: change => { projections.push({ change, wait: actor.providerWait() }); } });
  const preparedCompaction = prepareCompaction({ context_utilization_fraction: .8, trigger_fraction: .8, tail_fraction: .25, snap: 'compact_straddler' }, 'system', [], 8_000, 2_000);
  const input = { inputId, agentId: sessionId, agentName: 'analyst' as const, sessionId, systemPrompt: 'system', providerConversation: { sourceSessionId: sessionId, messages: [] }, tools: [], compiledToolContracts: [], terminalToolNames: [], modelParams: { temperature: 0 }, preparedCompaction, preparedContext: buildPreparedInvocationContext({ instructionText: 'system', terminalToolNames: [], compiledTools: [], stableBlocks: [], preparedCompaction }), capabilityRequest: {}, routePass: { kind: 'ordinary' as const, candidateChain: [candidate] } };
  let release!: (response: Response) => void;
  let entered!: () => void;
  const started = new Promise<void>((resolve) => { entered = resolve; });
  const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise((resolve) => { release = resolve; entered(); }));
  return { root, actor, input, service, availability, fatal, fatalDelivery, conversationChanged, exchangeChanged, projections, fetch, started, release: (response: Response) => release(response) };
}

describe('real InvocationService successful-return cancellation ownership', () => {
  it('retains the wait through graceful cancellation until the owning delay aborts', async () => {
    jest.useFakeTimers({ now: Date.UTC(2026, 9, 1, 0, 0, 1) });
    const f = fixture();
    const terminal = jest.fn();
    const turn = f.actor.turn(f.input, undefined, terminal);
    await f.started;
    expect(f.actor.providerWait()).toBeNull();
    f.release(new Response('{"error":{"code":"server_is_overloaded"}}', { status: 503 }));
    await jest.advanceTimersByTimeAsync(0);
    const wait = f.actor.providerWait();
    const reevaluateAt = new Date(Date.now() + 30_000).toISOString();
    expect(wait).toEqual({
      purpose: 'primary', reason: 'overload', reevaluateAt,
      outage: { attempts: 1, elapsedMs: 0, lastFailure: 'server_overloaded', eligibleAt: reevaluateAt },
    });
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
    await jest.advanceTimersByTimeAsync(elapsed);
    const message = `Provider recovery exhausted: ${reason}; model attempts: ${attempts}; elapsed: ${elapsed} ms; last failure: ${kind}.`;
    await expect(turn).resolves.toMatchObject({ type: 'error', error: message });
    const id = `${f.input.inputId}:error`;
    expect(readConversation(f.root, f.input.sessionId).sourceRows.filter(row => row.kind === 'model_issue'))
      .toMatchObject([{ id, content: message }]);
    expect(readProviderExchangeEntries(f.root, f.input.sessionId)).toMatchObject(
      Array.from({ length: attempts }, (_, attempt_index) => ({
        data: { attempt_index, payload: { status: 'error', response_status: status, terminal_conversation_output_id: id } },
      })),
    );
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

  it('halts at uncertain outage observation before sleep, evidence projection or terminal delivery', async () => {
    jest.useFakeTimers();
    const failure = new PublicationOutcomeUnknownError();
    const events: string[] = [];
    const f = fixture(record => {
      events.push(record.event);
      if (record.event === 'outbound_http_retry_wait') throw failure;
    });
    const projection = jest.spyOn(f.service, 'projectProviderExchanges');
    const terminal = jest.fn();
    void f.actor.turn(f.input, undefined, terminal);
    await f.started;
    f.release(new Response('{}', { status: 503 }));
    await expect(f.fatalDelivery).resolves.toBe(failure);
    expect(events).toEqual(['outbound_http_dispatch', 'outbound_http_headers', 'outbound_http_terminal', 'outbound_http_retry_wait']);
    expect(f.fetch).toHaveBeenCalledTimes(1);
    expect(f.projections.filter(({ change }) => change === 'wait-only')).toHaveLength(0);
    expect(projection).not.toHaveBeenCalled();
    expect(terminal).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('hands completion evidence publication uncertainty to fatal ownership without a secondary error append', async () => {
    const f = fixture();
    const failure = new PublicationOutcomeUnknownError();
    const projection = jest.spyOn(f.service, 'projectProviderExchanges').mockImplementation(() => { throw failure; });
    const terminal = jest.fn();
    void f.actor.turn(f.input, undefined, terminal);
    await f.started;
    f.actor.requestGracefulCancellation(new Error('controlled interruption'));
    f.release(chatSuccess('known result'));
    // The fatal owner terminates production; it does not promise caller settlement.
    await expect(f.fatalDelivery).resolves.toBe(failure);
    expect(f.fatal).toHaveBeenCalledWith(failure);
    expect(projection).toHaveBeenCalledTimes(1);
    const rows = readConversation(f.root, f.input.sessionId).sourceRows;
    expect(rows.filter((row) => row.content === 'known result')).toHaveLength(1);
    expect(rows.some((row) => row.kind === 'model_issue' || row.content.includes('llm_turn_error'))).toBe(false);
    expect(terminal).not.toHaveBeenCalled();
  });
});
