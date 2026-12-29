import type { ProviderTurnCompletion } from '../../../src/contracts/index.js';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ProviderTurnFailure } from '../../../src/contracts/index.js';
import { InvocationService } from '../../../src/agents/invocation-service.js';
import { MemoryCandidateAvailability } from '../../../src/agents/candidate-availability.js';
import { LlmRequestError } from '../../../src/contracts/llm-failure.js';
import {
  AdmittedProviderTurnFailure,
  ordinaryAdmittedExecutionAuthority,
  type SuspendedAdmittedExecution,
} from '../../../src/contracts/index.js';
import type { ProviderExchangeAttempt } from '../../../src/contracts/provider-exchange.js';
import { PublicationOutcomeUnknownError } from '../../../src/contracts/index.js';
import { appendConversationBatch, readConversation, readCurrentConversationSegment } from '../../../src/persistence/conversation-file.js';
import { ConversationLLMActor, LastChanceSummaryProviderUnavailableError, type CompactorPort, type LLMProviderPort, type LlmTerminalHandoff } from '../../../src/runtime/actors/llm-actor.js';
import { compact, CompactionSummaryConstructionError, LOCAL_OMISSION_SUMMARY, prepareCompaction, shouldCompact } from '../../../src/runtime/actors/compaction/compactor.js';
import { admitSummaryRequest, buildSummaryRequestInput, invokeSummaryRequest, SummaryPolicyRefusalError, type SummarizerProviderPort } from '../../../src/runtime/actors/compaction/summarizer.js';
import { buildPreparedInvocationContext, composedPreparedBlocks, withPreparedRecords } from '../../../src/runtime/actors/context/context-blocks.js';
import { compileInvocationToolContract } from '../../../src/runtime/actors/context/context-blocks.js';
import { providerConversationProjection } from '../../../src/runtime/actors/conversation-session.js';
import type { PreparedLlmInvocationInput } from '../../../src/runtime/actors/llm-invocation.js';
import { OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE } from '../../../src/tools/invocation.js';
import { RuntimeGate } from '../../../src/runtime/runtime-gate.js';
import { createInvocationServiceProvider } from '../../../src/application/invocation-service-provider.js';
import { NO_FRESHNESS_EFFECTS } from '../../../src/contracts/index.js';
import { providerExchangeFile } from '../../../src/persistence/layout.js';
import { agentMessageSchema, contentPolicyEvidenceUrl, CONTENT_POLICY_REFUSAL_BLOCKED_SUMMARY } from '../../../src/schemas/index.js';
import { CardService, initProjectTree } from '../../helpers/canonical-project.js';
import { bootstrapContextSupplier } from '../../../src/runtime/records/bootstrap-context.js';
import { executedToolOutcome, executedNoneSettlement, OPERATIONAL_RESULT_POLICY_TEMPLATE, syntheticToolSettlement } from '../../../src/tools/invocation.js';
import { toolFailed, toolSucceeded } from '../../../src/contracts/tool-result.js';
import { scriptedBindings, scriptedOrdinaryAdmission } from '../../helpers/llm-test-helpers.js';
import { invocationProviderRegistry, contextExhausted } from '../../helpers/invocation-provider-fixture.js';
import { deterministicSummarySerialization } from '../../helpers/summary-serialization.js';
import { ACTIVITY_ROW_POLICY, TEXT_ROW_POLICY } from '../../helpers/row-policy-fixtures.js';
import { capacityAdmission } from '../../helpers/analyst-capacity-fixtures.js';
import { InvocationLifecycle } from '../../../src/runtime/actors/invocation-lifecycle.js';
import { publishProjectBroadcast, selectProjectNotices } from '../../../src/persistence/project-notices.js';

const CANDIDATE = { provider: 'test', account: null, model: 'test-model' } as const;
const roots: string[] = [];

afterEach(() => {
  jest.restoreAllMocks();
  while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true });
});

describe('live direct activation receipt', () => {
  const session_id = 'agent:design-reviewer:card-a';
  const marker_id = 'child-refusal-marker';
  const result = {
    kind: 'content-policy-refusal', session_id, marker_id, summary: CONTENT_POLICY_REFUSAL_BLOCKED_SUMMARY,
    evidence_url: contentPolicyEvidenceUrl(session_id, marker_id),
  };
  const data = { card_id: 'card-a', outcome: 'blocked', result };
  const activation = { id: 'reused', type: 'function' as const, function: { name: 'activate_card', arguments: JSON.stringify({ card_id: 'card-a', instructions: 'current direction' }) } };
  const other = { id: 'later', type: 'function' as const, function: { name: 'lookup', arguments: '{}' } };
  const answer = { result: { kind: 'message', content: 'answer' }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion;
  const settlement = executedNoneSettlement(toolSucceeded(data));

  async function parked(options: { granted?: boolean; skip?: boolean; tail?: number; budget?: number } = {}) {
    const base = invocation();
    const names = ['activate_card', 'lookup', ...(options.granted === false ? [] : ['restart_child_conversation'])];
    const contracts = names.map(name => compileInvocationToolContract({
      type: 'function', function: { name, description: name, parameters: { type: 'object', properties: {}, additionalProperties: false } },
    }, OPERATIONAL_RESULT_POLICY_TEMPLATE));
    const tools = contracts.map(contract => contract.providerDefinition);
    const policy = { context_utilization_fraction: 0.8, trigger_fraction: 1, tail_fraction: options.tail ?? 0, snap: 'compact_straddler' as const };
    const staticTokens = prepareCompaction(policy, base.systemPrompt, tools, 80_000, 100).estimatedStaticTokens;
    const preparedCompaction = prepareCompaction(policy, base.systemPrompt, tools, staticTokens + (options.budget ?? 80_000), 100);
    const f = actorFixture({
      ...base, tools, compiledToolContracts: contracts, preparedCompaction, capabilityRequest: { requiresTools: true },
      preparedContext: buildPreparedInvocationContext({ instructionText: base.systemPrompt, terminalToolNames: [], compiledTools: contracts, stableBlocks: [], preparedCompaction }),
    });
    seedMarkerLedRounds(f.root);
    f.input.providerConversation = providerConversationProjection(readConversation(f.root, f.input.sessionId), []);
    f.execute.mockResolvedValueOnce({ ...answer, result: { kind: 'tool_calls', tool_calls: options.skip ? [activation, other] : [activation] } });
    const terminal = jest.fn<LlmTerminalHandoff>();
    const turn = await f.actor.turn(f.input, undefined, terminal);
    if (turn.type !== 'tool_turn') throw new Error('Expected activation');
    return { ...f, turn, terminal };
  }

  it.each(['local_exact_admission', 'authoritative_context_recovery', 'omission', 'retained'] as const)(
    'matches the earlier wave, refreshes notices and admits one exact receipt through real %s', async mode => {
      const f = await parked({ skip: true, tail: mode === 'retained' ? 0.01 : 0 });
      await f.actor.publishToolWave([{ slot: f.turn.slots[0]!, settlement }]);
      const row = readConversation(f.root, f.input.sessionId).sourceRows.at(-1)!;
      publishProjectBroadcast(f.root, 'LIVE NOTICE');
      const summarize = jest.fn<SummarizerProviderPort['completeTurn']>(async request => {
        if (mode === 'omission') throw new ProviderTurnFailure({
          failure_phase: 'provider_attempt', candidate: CANDIDATE, provider_exchanges: [attempt(request.inputId, 'error', 0)],
          originalFailure: new LlmRequestError({ kind: 'content_policy', provider: 'test', status: 200, message: 'refused', providerResponse: '' }),
        });
        return { ...answer, result: { kind: 'message', content: 'neutral summary' } };
      });
      f.compact.mockImplementation(async args => {
        const compacted = await compact({ ...args, summarizerProvider: {
          ...args.summarizerProvider, completeTurn: summarize, serializeSummaryRequest: deterministicSummarySerialization,
        } });
        if (compacted.kind !== 'compacted') throw new Error('Expected publication');
        const { input } = args;
        const fresh = readConversation(f.root, input.sessionId);
        expect(compacted.providerConversation).toEqual(providerConversationProjection(
          fresh, composedPreparedBlocks(input.preparedContext), input.preparedContext.recordProjections, input.directRefusalReceipt,
        ));
        return compacted;
      });
      if (mode === 'local_exact_admission') f.prepare.mockResolvedValueOnce(rejectedCompactionAdmission());
      else if (mode === 'authoritative_context_recovery') {
        f.execute.mockImplementationOnce(async admission => {
          const failure = providerFailure(admission.bindings.inputId, 'input_context_exhausted');
          throw new AdmittedProviderTurnFailure(failure, {
            ...f.capturedSuspension!, bindings: admission.bindings,
            records: [{ identity: CANDIDATE, routeIndex: 0, state: { kind: 'context_failed', attempts: 1, finiteFailures: 1, failure } }],
          });
        });
        f.resume.mockImplementationOnce(async recovery => ({ ...answer, provider_exchanges: [attempt(recovery.bindings.inputId, 'ok', 1)] }));
      } else f.shouldCompact.mockReturnValueOnce(true);
      f.execute.mockResolvedValue(answer);
      const completed = await f.actor.appendToolWave([{ slot: f.turn.slots[1]!, settlement: syntheticToolSettlement('rejected_before_execution', 'skipped') }]);
      expect(completed.outcome.type).toBe('result');
      const captured = f.compact.mock.calls[0]![0].input;
      expect(captured.directRefusalReceipt).toEqual({ resultRowId: row.id, cardId: 'card-a', result });
      expect(captured.providerConversation.messages.filter(item => item.content.includes(marker_id))).toEqual([row]);
      const admitted = mode === 'authoritative_context_recovery' ? f.prepareRecovery.mock.calls[0]![0].input : f.prepare.mock.calls.at(-1)![0];
      expect(admitted.inputId).toBe(captured.inputId);
      expect(f.terminal.mock.calls[0]![0].input).toBe(admitted);
      const published = readConversation(f.root, f.input.sessionId);
      expect(published.effectiveCompactedHistory!.summaryText).toBe(mode === 'omission' ? LOCAL_OMISSION_SUMMARY : 'neutral summary');
      expect(published.sourceRows.some(item => item.id === row.id)).toBe(mode === 'retained');
      const visible = admitted.providerConversation.messages.filter(item => item.content.includes(marker_id));
      expect(visible).toHaveLength(1);
      if (mode === 'retained') expect(visible[0]).toEqual(row);
      else {
        expect(visible[0]).toMatchObject({ kind: 'synthetic_context', role: 'user', origin: 'covered_receipt', block_identity: row.id });
        expect(JSON.parse(visible[0]!.content.split('\n')[1]!)).toEqual({ success: true, data });
      }
      expect(admitted.providerConversation.messages[0]!.content).toContain('LIVE NOTICE');
      expect(JSON.stringify(summarize.mock.calls).includes('covered_receipt')).toBe(false);
      await f.actor.continueAfterPlainText([{ role: 'user', content: 'correction' }], undefined, f.terminal);
      const corrected = f.prepare.mock.calls.at(-1)![0];
      expect(corrected.directRefusalReceipt).toBeUndefined();
      expect(corrected.providerConversation.messages.some(item => item.kind === 'synthetic_context' && item.origin === 'covered_receipt')).toBe(false);
    },
  );

  it.each([true, false])('includes the covered receipt in the preventive ceiling (granted=%s)', async granted => {
    const f = await parked({ granted, budget: 280 });
    f.shouldCompact.mockReturnValueOnce(true);
    f.execute.mockResolvedValue(answer);
    f.compact.mockImplementation(args => compact({ ...args, summarizerProvider: {
      ...args.summarizerProvider, completeTurn: async () => answer, serializeSummaryRequest: deterministicSummarySerialization,
    } }));
    const continuation = f.actor.appendToolWave([{ slot: f.turn.slots[0]!, settlement }]);
    if (granted) {
      await expect(continuation).rejects.toBeInstanceOf(CompactionSummaryConstructionError);
      expect(f.prepare).toHaveBeenCalledTimes(1);
      expect(f.execute).toHaveBeenCalledTimes(1);
      expect(readConversation(f.root, f.input.sessionId).segmentVersion).toBe(1);
    } else {
      await expect(continuation).resolves.toMatchObject({ outcome: { type: 'result' } });
      expect(readConversation(f.root, f.input.sessionId).segmentVersion).toBe(2);
    }
  });

  it.each(['before', 'after'] as const)('does not arm a continuation interrupted %s receipt publication', async timing => {
    const f = await parked();
    const stop = new Error('interrupted');
    const interrupt = () => f.actor.dispose(stop);
    if (timing === 'before') interrupt();
    await expect(f.actor.appendToolWave([{ slot: f.turn.slots[0]!, settlement }], undefined, undefined, interrupt)).rejects.toThrow();
    expect(f.prepare).toHaveBeenCalledTimes(1);
    expect(readConversation(f.root, f.input.sessionId).sourceRows.some(item => item.content.includes(marker_id))).toBe(timing === 'after');
    await f.actor.join();
  });

  it.each(['session', 'locator', 'malformed', 'child'] as const)('rejects a mismatched direct %s claim before continuation', async mismatch => {
    const f = await parked();
    const invalid = { ...data, result: { ...result } };
    if (mismatch === 'session') invalid.result.session_id = 'agent:manager:card-b';
    if (mismatch === 'locator') invalid.result.evidence_url += 'x';
    if (mismatch === 'malformed') invalid.result.marker_id = '';
    if (mismatch === 'child') invalid.card_id = 'card-b';
    await expect(f.actor.appendToolWave([{ slot: f.turn.slots[0]!, settlement: executedNoneSettlement(toolSucceeded(invalid)) }])).rejects.toThrow();
    expect(f.prepare).toHaveBeenCalledTimes(1);
  });

  it.each(['failed', 'workflow', 'ungranted', 'synthetic'] as const)('does not select a %s receipt', async kind => {
    const f = await parked({ granted: kind !== 'ungranted' });
    f.execute.mockResolvedValue(answer);
    const value = kind === 'failed' ? executedNoneSettlement(toolFailed('failure', data))
      : kind === 'workflow' ? executedNoneSettlement(toolSucceeded({ ...data, result: { kind: 'workflow', summary: 'blocked' } }))
      : kind === 'synthetic' ? syntheticToolSettlement('rejected_before_execution', 'skipped') : settlement;
    await f.actor.appendToolWave([{ slot: f.turn.slots[0]!, settlement: value }]);
    expect(f.prepare.mock.calls[1]![0].directRefusalReceipt).toBeUndefined();
  });

  it('does not carry a refusal into the next unrelated turn reusing the call ID', async () => {
    const f = await parked();
    f.execute.mockResolvedValueOnce({ ...answer, result: { kind: 'tool_calls', tool_calls: [{ ...other, id: activation.id }] } }).mockResolvedValue(answer);
    const { outcome } = await f.actor.appendToolWave([{ slot: f.turn.slots[0]!, settlement }]);
    if (outcome.type !== 'tool_turn') throw new Error('Expected second turn');
    expect(f.prepare.mock.calls[1]![0].directRefusalReceipt?.result).toEqual(result);
    await f.actor.appendToolWave([{ slot: outcome.slots[0]!, settlement: executedNoneSettlement(toolSucceeded('ordinary')) }]);
    expect(f.prepare.mock.calls[2]![0].directRefusalReceipt).toBeUndefined();
  });
});

describe('ConversationLLMActor last-chance summary publication ownership', () => {
  it.each(['preventive', 'local_exact_admission', 'authoritative_context_recovery'] as const)('owns a persistent summary prompt-policy block for %s without a fabricated primary error', async (strategy) => {
    const fixture = actorFixture();
    const blocked = new SummaryPolicyRefusalError('00000000-0000-4000-8000-000000000099', new LlmRequestError({ kind: 'provider_protocol_error', provider: 'test', status: 200, message: 'raw flag', reason: 'prompt_policy_rejection' }));
    fixture.compact.mockRejectedValue(blocked);
    if (strategy === 'preventive') fixture.shouldCompact.mockReturnValue(true);
    if (strategy === 'local_exact_admission') fixture.prepare.mockResolvedValueOnce(rejectedCompactionAdmission());
    const terminal = jest.fn<LlmTerminalHandoff>();

    const outcome = await fixture.actor.turn(fixture.input, undefined, terminal);

    expect(outcome).toEqual({ type: 'blocked', agentId: fixture.input.sessionId, result: { kind: 'compaction-summary-blocked', summary: 'Internal conversation summarization was blocked by the provider after bounded recovery. No further automatic retry was attempted.', session_id: fixture.input.sessionId, summary_input_id: '00000000-0000-4000-8000-000000000099' } });
    if (outcome.type !== 'blocked') throw new Error('Expected blocked summary outcome');
    expect(terminal).toHaveBeenCalledWith({ input: fixture.input, outcome });
    expect(fixture.compact.mock.calls[0]![0].strategy).toBe(strategy);
    expect(readConversation(fixture.root, fixture.input.sessionId).sourceRows.some((row) => row.kind === 'model_issue')).toBe(false);
    if (strategy === 'authoritative_context_recovery') expect(fixture.plannerProjection).toHaveBeenCalledWith(fixture.input.sessionId, 'primary', fixture.input.inputId, fixture.firstFailure.provider_exchanges[0]!, { assistantOutputIds: [], terminalConversationOutputId: null });
    else {
      expect(fixture.execute).not.toHaveBeenCalled();
      expect(fixture.plannerProjection).not.toHaveBeenCalled();
    }
    fixture.actor.suppressContinuation(new Error('test join'));
    await expect(fixture.actor.join()).resolves.toEqual({ status: 'joined' });
  });

  it('settles a global summary prompt-policy block as an ordinary safe error outcome', async () => {
    const input: PreparedLlmInvocationInput = { ...invocation(), inputId: '00000000-0000-4000-8000-000000000011', agentId: 'agent:analyst:global', agentName: 'analyst', sessionId: 'agent:analyst:global', providerConversation: { sourceSessionId: 'agent:analyst:global', messages: [] } };
    const fixture = actorFixture(input, undefined, 'global');
    fixture.shouldCompact.mockReturnValue(true);
    fixture.compact.mockRejectedValue(new SummaryPolicyRefusalError('00000000-0000-4000-8000-000000000099', new Error('raw provider prose')));
    const terminal = jest.fn<LlmTerminalHandoff>();

    const outcome = await fixture.actor.turn(input, undefined, terminal);

    expect(outcome).toEqual({ type: 'error', agentId: 'agent:analyst:global', error: 'Internal conversation summarization was blocked by the provider after bounded recovery. No further automatic retry was attempted.' });
    if (outcome.type !== 'error') throw new Error('Expected global summary error outcome');
    expect(terminal).toHaveBeenCalledWith({ input, outcome });
    expect(readConversation(fixture.root, input.sessionId).sourceRows.some((row) => row.kind === 'model_issue')).toBe(false);
    fixture.actor.suppressContinuation(new Error('test join'));
    await expect(fixture.actor.join()).resolves.toEqual({ status: 'joined' });
  });

  it('keeps original-primary publication uncertainty fatal before a summary-policy blocked handoff', async () => {
    const publication = new PublicationOutcomeUnknownError();
    const fixture = actorFixture(invocation(), publication);
    fixture.compact.mockRejectedValue(new SummaryPolicyRefusalError('00000000-0000-4000-8000-000000000099', new Error('raw provider prose')));
    const terminal = jest.fn<LlmTerminalHandoff>();

    await expect(fixture.actor.turn(fixture.input, undefined, terminal)).rejects.toBe(publication);
    expect(fixture.publicationOutcomeUnknown).toHaveBeenCalledWith(publication);
    expect(terminal).not.toHaveBeenCalled();
    expect(fixture.compact).not.toHaveBeenCalled();
  });

  it('publishes summary and triggering attempts once under separate identities and rejects with the fieldless ownership marker', async () => {
    const fixture = actorFixture();
    const input = buildSummaryRequestInput({ candidate: CANDIDATE, sourceSessionId: fixture.input.sessionId, instruction: 'summary', items: [] });
    const admitted = admitSummaryRequest({ serialization: deterministicSummarySerialization(input), contextUtilizationFraction: .8, contextWindowTokens: 100_000, maxOutputTokens: 10_000 });
    if (admitted.kind !== 'admitted') throw new Error('Expected summary admission.');
    const summaryFailure = providerFailure(input.inputId, 'server_transient');
    fixture.summaryCompletion.mockRejectedValue(summaryFailure);
    fixture.compact.mockImplementation(async ({ summarizerProvider, signal, assertEvidenceOwner }) => {
      await invokeSummaryRequest({ input, admitted, summarizerProvider, signal, assertEvidenceOwner });
      throw new Error('Expected summary failure.');
    });

    let rejection: unknown;
    try { await fixture.actor.turn(fixture.input, undefined, jest.fn()); }
    catch (error) { rejection = error; }

    expect(rejection).toBeInstanceOf(LastChanceSummaryProviderUnavailableError);
    expect((rejection as Error).cause).toBe(summaryFailure);
    expect(rejection).not.toBeInstanceOf(ProviderTurnFailure);
    expect(Object.keys(rejection as object)).toEqual(['name']);
    expect(rejection).not.toHaveProperty('provider_exchanges');
    expect(rejection).not.toHaveProperty('failure_phase');
    expect(rejection).not.toHaveProperty('candidate');
    expect(fixture.summaryProjection).toHaveBeenCalledTimes(1);
    expect(fixture.plannerProjection.mock.invocationCallOrder[0]).toBeLessThan(fixture.compact.mock.invocationCallOrder[0]!);
    expect(fixture.compact.mock.invocationCallOrder[0]).toBeLessThan(fixture.summaryProjection.mock.invocationCallOrder[0]!);
    expect(fixture.summaryProjection).toHaveBeenCalledWith(fixture.input.sessionId, 'internal-summary', input.inputId, summaryFailure.provider_exchanges[0], { assistantOutputIds: [], terminalConversationOutputId: null });
    expect(fixture.plannerProjection).toHaveBeenCalledTimes(1);
    expect(fixture.plannerProjection).toHaveBeenCalledWith(fixture.input.sessionId, 'primary', fixture.input.inputId, expect.objectContaining({ source_input_id: fixture.input.inputId, attempt_index: 0 }), { assistantOutputIds: [], terminalConversationOutputId: null });
    const conversation = readConversation(fixture.root, fixture.input.sessionId);
    expect(conversation.sourceRows.some((row) => row.kind === 'model_issue')).toBe(false);
    expect(conversation.effectiveCompactedHistory).toBeNull();
  });

  it.each([
    new Error('planner exchange publication failed'),
    new PublicationOutcomeUnknownError(),
  ])('keeps triggering-attempt publication failure authoritative instead of creating the marker', async (publicationFailure) => {
    const fixture = actorFixture(invocation(), publicationFailure);
    const turn = fixture.actor.turn(fixture.input, undefined, jest.fn());
    if (publicationFailure instanceof PublicationOutcomeUnknownError)
      await expect(turn).rejects.toBe(publicationFailure);
    else await expect(turn).rejects.toMatchObject({ cause: publicationFailure });
    expect(fixture.plannerProjection).toHaveBeenCalledTimes(1);
    expect(fixture.compact).not.toHaveBeenCalled();
    if (publicationFailure instanceof PublicationOutcomeUnknownError)
      expect(fixture.publicationOutcomeUnknown).toHaveBeenCalledWith(publicationFailure);
  });
});

describe('ConversationLLMActor local exact-admission transition', () => {
  it('settles the exact lease and completion observer before public capacity rejection, without closing reusable admission', async () => {
    const order: string[] = [];
    const settle = InvocationLifecycle.prototype.settle;
    const settlement = jest.spyOn(InvocationLifecycle.prototype, 'settle').mockImplementation(function (this: InvocationLifecycle, lease) {
      settle.call(this, lease);
      order.push('lease settled');
    });
    try {
      const fixture = actorFixture(invocation(), undefined, 'card', () => { if (order.includes('lease settled')) order.push('completion observer'); });
      fixture.prepare.mockResolvedValueOnce(capacityAdmission());
      const failure = await fixture.actor.turn(fixture.input, undefined, jest.fn()).catch((error: unknown) => { order.push('public rejection'); return error; });
      expect(failure).toMatchObject({ source: 'primary_local', reason: 'capacity' });
      expect(order).toEqual(['lease settled', 'completion observer', 'public rejection']);
      fixture.execute.mockResolvedValue({ result: { kind: 'message', content: 'fresh turn' }, chatFinishControl: 'absent', provider_exchanges: [] });
      await expect(fixture.actor.turn({ ...fixture.input, inputId: '00000000-0000-4000-8000-000000000003' }, undefined, jest.fn())).resolves.toMatchObject({ type: 'result' });
      fixture.actor.suppressContinuation(new Error('end of test, not a reuse barrier'));
      await expect(fixture.actor.join()).resolves.toEqual({ status: 'joined' });
    } finally { settlement.mockRestore(); }
  });
  it.each(['openai-chat-completions', 'openai-responses'] as const)('carries a real marker-led P1 through strict authoritative freshness and ordinary no-smaller settlement (%s)', async transportProtocol => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-real-actor-compaction-'));
    roots.push(root);
    initProjectTree(root);
    seedMarkerLedRounds(root);
    publishProjectBroadcast(root, 'COMPACTION ORIENTATION');
    const cardBlock = Object.freeze({ id: 'card-activation:project', role: 'system' as const, content: '{"card":"frozen"}', storage: 'activation_local' as const, replacement: { kind: 'retain' as const }, audience: 'primary_and_summarizer' as const, evidence: { kind: 'none' as const } });
    const nodeBlock = Object.freeze({ id: 'node-activation:project:work', role: 'system' as const, content: "Current workflow node 'work':\n\nFROZEN-COMPILED-NODE", storage: 'activation_local' as const, replacement: { kind: 'retain' as const }, audience: 'primary_and_summarizer' as const, evidence: { kind: 'none' as const } });
    const base = realCompactionInvocation(root, [cardBlock, nodeBlock]);
    if (transportProtocol === 'openai-responses') base.modelParams.reasoningEffort = 'xhigh';
    const recordBlock = Object.freeze({ ...cardBlock, id: 'current-bootstrap:project', content: 'EXACT OPERATION BOOTSTRAP SNAPSHOT' });
    const preparedContext = withPreparedRecords(base.preparedContext, { recordBlocks: [recordBlock], recordProjections: [] });
    const input = { ...base, preparedContext, providerConversation: providerConversationProjection(readConversation(root, base.sessionId), composedPreparedBlocks(preparedContext)) };
    expect(readCurrentConversationSegment(root, input.sessionId)!.entry.version).toBe(1);
    expect(shouldCompact(input)).toBe(false);
    const candidate = input.routePass.kind === 'ordinary' ? input.routePass.candidateChain[0]! : CANDIDATE;
    const service = new InvocationService({ projectRoot: root, freshness: NO_FRESHNESS_EFFECTS, registry: invocationProviderRegistry([candidate], { [candidate.provider]: { transportProtocol, contextWindowTokens: 3_000, maxOutputTokens: 500 } }), candidateAvailability: new MemoryCandidateAvailability() });
    const productionProvider = createInvocationServiceProvider(service, root);
    const admissionInputs: PreparedLlmInvocationInput[] = [];
    const admissionKinds: string[] = [];
    const admissions: Awaited<ReturnType<LLMProviderPort['preparePrimaryRequestAdmission']>>[] = [];
    const provider: LLMProviderPort = {
      ...productionProvider,
      async preparePrimaryRequestAdmission(value, signal) {
        admissionInputs.push(value);
        const admission = await productionProvider.preparePrimaryRequestAdmission(value, signal);
        admissions.push(admission);
        admissionKinds.push(admission.kind);
        return admission;
      },
    };
    const strategies: string[] = [];
    const compactionInputs: PreparedLlmInvocationInput[] = [];
    const compactionSummaryCounts: number[] = [];
    const compactionSummaryProjectionCounts: number[] = [];
    const compactor: CompactorPort = {
      shouldCompact,
      compact: async (args) => {
        strategies.push(args.strategy);
        compactionInputs.push(args.input);
        const result = await compact(args);
        compactionSummaryCounts.push(summaryCompletion.mock.calls.length);
        compactionSummaryProjectionCounts.push(summaryProjection.mock.calls.length);
        return result;
      },
    };
    const summaryCompletion = jest.fn<SummarizerProviderPort['completeTurn']>(async request => ({ result: { kind: 'message' as const, content: 'stable canonical summary '.repeat(8).trim() }, chatFinishControl: 'absent', provider_exchanges: [attempt(request.inputId, 'ok', 0)] } satisfies ProviderTurnCompletion));
    const summaryProjection = jest.fn();
    const sentBodies: string[] = [];
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      sentBodies.push(String(init?.body));
      if (transportProtocol === 'openai-responses')
        return Response.json({ error: { code: 'context_length_exceeded', param: 'input' } }, { status: 400 });
      return contextExhausted();
    });
    const terminal = jest.fn<LlmTerminalHandoff>();
    const actor = new ConversationLLMActor({ purpose: { kind: 'autonomous-card', cardId: 'project' }, gate: new RuntimeGate(), agentId: input.sessionId, provider, conversations: { projectRoot: root }, compactor, summarizerProvider: { materializeImage: async () => { throw new Error('Unexpected image.'); }, candidate: CANDIDATE, contextWindowTokens: 100_000, maxOutputTokens: 10_000, serializeSummaryRequest: deterministicSummarySerialization, completeTurn: summaryCompletion, projectProviderExchange: summaryProjection }, fatalPort: { publicationOutcomeUnknown(error): never { throw error; } } });

    const outcome = await actor.turn(input, undefined, terminal);

    expect(outcome).toMatchObject({ type: 'error', error: expect.stringContaining('no strictly smaller') });
    expect(admissionKinds).toEqual(['local_compaction_required', 'admitted']);
    if (transportProtocol === 'openai-responses') {
      expect(admissions.map(a => a.bindings.reasoningEffort)).toEqual(['xhigh', 'xhigh']);
      expect(JSON.parse(sentBodies[0]!).reasoning).toEqual({ effort: 'xhigh' });
    }
    expect(admissionInputs).toHaveLength(2);
    const p1 = admissionInputs[1]!;
    expect(p1).not.toBe(input);
    expect(p1.providerConversation).not.toEqual(input.providerConversation);
    const p0 = admissionInputs[0]!;
    expect(p1).toEqual({ ...p0, providerConversation: p1.providerConversation });
    expect(p1.preparedContext.noticeBlock).toBe(p0.preparedContext.noticeBlock);
    expect(p1.providerConversation.messages.slice(0, 4).map(row => row.content)).toEqual([
      cardBlock.content, nodeBlock.content, p0.preparedContext.noticeBlock!.content, recordBlock.content,
    ]);
    expect(sentBodies[0]).toContain('COMPACTION ORIENTATION');
    expect(selectProjectNotices(root, input.sessionId)?.data).toContain('COMPACTION ORIENTATION');
    expect(p1.preparedContext.stableBlocks).toEqual([cardBlock, nodeBlock]);
    expect(p1.preparedContext.stableBlocks[0]).toBe(cardBlock);
    expect(p1.preparedContext.stableBlocks[1]).toBe(nodeBlock);
    expect(p1.preparedContext.stableBlocks).toBe(input.preparedContext.stableBlocks);
    expect(p1.preparedContext.recordBlocks).toBe(input.preparedContext.recordBlocks);
    expect(sentBodies[0]).toContain(recordBlock.content);
    expect(summaryCompletion).toHaveBeenCalled();
    for (const [summaryInput] of summaryCompletion.mock.calls) {
      expect(summaryInput.providerConversation.messages.some(row => row.content.includes('COMPACTION ORIENTATION'))).toBe(true);
      expect(summaryInput.providerConversation.messages.some(row => row.content.includes(recordBlock.content))).toBe(true);
    }
    expect(strategies).toEqual(['local_exact_admission', 'authoritative_context_recovery']);
    expect(compactionInputs[0]).toBe(p0);
    expect(compactionInputs[1]).toBe(p1);
    expect(compactionInputs[1]!.providerConversation).toBe(p1.providerConversation);
    expect(readCurrentConversationSegment(root, input.sessionId)!.entry.version).toBe(2);
    expect(sentBodies).toHaveLength(1);
    if (admissions[1]!.kind !== 'admitted') throw new Error('Expected P1 admission.');
    const admittedCandidate = admissions[1]!.candidates.find((entry) => entry.kind === 'admitted');
    if (!admittedCandidate || admittedCandidate.kind !== 'admitted') throw new Error('Expected an admitted P1 candidate.');
    expect(sentBodies[0]).toBe(admittedCandidate.plan.request.serializedBody);
    expect(sentBodies[0]).toContain('stable canonical summary');
    expect(sentBodies[0]).toContain('frozen');
    expect(sentBodies[0]).not.toContain('P0-CONTENT-');
    expect(compactionSummaryCounts[0]).toBeGreaterThan(0);
    expect(compactionSummaryCounts[1]).toBe(compactionSummaryCounts[0]);
    expect(compactionSummaryProjectionCounts[0]).toBeGreaterThan(0);
    expect(compactionSummaryProjectionCounts[1]).toBe(compactionSummaryProjectionCounts[0]);
    expect(terminal).toHaveBeenCalledTimes(1);
    expect(terminal.mock.calls[0]![0].input).toBe(p1);
    expect(readConversation(root, input.sessionId).sourceRows.filter((row) => row.kind === 'model_issue')).toHaveLength(1);
    const providerRows = readFileSync(providerExchangeFile(root, input.sessionId), 'utf8').trim().split('\n').flatMap((line) => (JSON.parse(line) as { rows: Array<{ type: string; data: { source_input_id?: string } }> }).rows).filter((row) => row.type === 'provider_exchange' && row.data.source_input_id === input.inputId);
    expect(providerRows).toHaveLength(1);
  });

  it('invokes one local_exact_admission compaction before turn-start and sends only the re-admitted projection', async () => {
    const fixture = actorFixture();
    const compactedProjection = distinctProjection(fixture.input, 'local-p1');
    fixture.compact.mockResolvedValue({ kind: 'compacted', summaryRefusal: null, providerConversation: compactedProjection, estimatedProviderMessageTokens: 1 });
    fixture.prepare.mockResolvedValueOnce(rejectedCompactionAdmission());
    fixture.execute.mockImplementation(async () => ({ result: { kind: 'message' as const, content: 'post-compaction answer' }, chatFinishControl: 'absent', provider_exchanges: [attempt(fixture.input.inputId, 'ok', 0)] } satisfies ProviderTurnCompletion));
    const terminal = jest.fn<LlmTerminalHandoff>();
    const outcome = await fixture.actor.turn(fixture.input, undefined, terminal);
    expect(outcome.type).toBe('result');
    expect(fixture.compact).toHaveBeenCalledTimes(1);
    expect(fixture.compact.mock.calls[0]![0]).toMatchObject({ strategy: 'local_exact_admission' });
    expect(fixture.compact.mock.calls[0]![0].input).toBe(fixture.input);
    expect(fixture.prepare).toHaveBeenCalledTimes(2);
    expect(fixture.prepare.mock.calls[1]![0].providerConversation).toBe(compactedProjection);
    expect(fixture.prepare.mock.calls[1]![0].systemPrompt).toBe(fixture.input.systemPrompt);
    expect(fixture.prepare.mock.calls[1]![0].preparedCompaction).toBe(fixture.input.preparedCompaction);
    expect(fixture.execute).toHaveBeenCalledTimes(1);
    expect(terminal.mock.calls[0]![0].input.providerConversation).toBe(compactedProjection);
    expect(outcome).toMatchObject({ type: 'result', result: { content: 'post-compaction answer' } });
    expect(readConversation(fixture.root, fixture.input.sessionId).sourceRows.some((row) => row.kind === 'activity')).toBe(true);
  });

  it('terminates with a bounded LocalExactAdmissionError before turn-start or provider I/O when the second admission still does not fit', async () => {
    const fixture = actorFixture();
    fixture.prepare.mockResolvedValueOnce(rejectedCompactionAdmission()).mockResolvedValueOnce(rejectedCompactionAdmission());
    fixture.compact.mockResolvedValue({ kind: 'compacted', summaryRefusal: null, providerConversation: compactedProjectionOf(fixture), estimatedProviderMessageTokens: 1 });
    await expect(fixture.actor.turn(fixture.input, undefined, jest.fn())).rejects.toMatchObject({ name: 'LocalExactAdmissionError', source: 'primary_local', reason: 'capacity', localCompactionAttempted: true });
    expect(fixture.compact).toHaveBeenCalledTimes(1);
    expect(fixture.execute).not.toHaveBeenCalled();
    const rows = readConversation(fixture.root, fixture.input.sessionId).sourceRows;
    expect(rows.some((row) => row.kind === 'activity')).toBe(false);
    expect(rows.some((row) => row.kind === 'model_issue')).toBe(false);
  });

  it('terminates without compaction when no candidate is size-fixable', async () => {
    const fixture = actorFixture();
    fixture.prepare.mockResolvedValueOnce({ kind: 'local_admission_failed', routePass: fixture.input.routePass, candidates: [], bindings: scriptedBindings(fixture.input) });
    await expect(fixture.actor.turn(fixture.input, undefined, jest.fn())).rejects.toMatchObject({ name: 'LocalExactAdmissionError', source: 'primary_local', reason: 'configuration', localCompactionAttempted: false });
    expect(fixture.compact).not.toHaveBeenCalled();
    expect(fixture.execute).not.toHaveBeenCalled();
    expect(readConversation(fixture.root, fixture.input.sessionId).sourceRows.some((row) => row.kind === 'activity')).toBe(false);
  });

  it('terminates when local compaction finds no smaller projection', async () => {
    const fixture = actorFixture();
    fixture.prepare.mockResolvedValueOnce(rejectedCompactionAdmission());
    fixture.compact.mockResolvedValue({ kind: 'no_smaller_projection', rejectedEstimatedProviderMessageTokens: 10, smallestCandidateEstimatedProviderMessageTokens: null });
    await expect(fixture.actor.turn(fixture.input, undefined, jest.fn())).rejects.toMatchObject({ name: 'LocalExactAdmissionError', source: 'primary_local', reason: 'capacity', localCompactionAttempted: true });
    expect(fixture.compact).toHaveBeenCalledTimes(1);
    expect(fixture.execute).not.toHaveBeenCalled();
  });

  it('adds only the fixed construction diagnostic to local exact-admission failure', async () => {
    const fixture = actorFixture();
    fixture.prepare.mockResolvedValueOnce(rejectedCompactionAdmission());
    const construction = new CompactionSummaryConstructionError({ reason: 'fold_limit', invocationCount: 16, correctionCount: 1, cause: new Error('SENTINEL RAW CAUSE') });
    fixture.compact.mockRejectedValue(construction);
    const failure = await fixture.actor.turn(fixture.input, undefined, jest.fn()).catch((error: unknown) => error);
    expect(failure).toMatchObject({ name: 'LocalExactAdmissionError', source: 'primary_local', reason: 'summary_construction', cause: construction });
    expect((failure as Error).message).toContain('reason=fold_limit');
    expect((failure as Error).message).not.toContain('SENTINEL');
    expect(fixture.execute).not.toHaveBeenCalled();
  });
});

describe('ConversationLLMActor authoritative admitted recovery', () => {
  it.each(['card', 'global'] as const)('carries successful refusal metadata through preventive, local and authoritative seams for %s without blocked settlement', async purpose => {
    const input: PreparedLlmInvocationInput = purpose === 'card' ? invocation() : { ...invocation(), agentId: 'agent:analyst:global', agentName: 'analyst', sessionId: 'agent:analyst:global', providerConversation: { sourceSessionId: 'agent:analyst:global', messages: [] } };
    const fixture = actorFixture(input, undefined, purpose);
    if (purpose === 'global') {
      const timestamp = '2026-10-10T00:00:00.000Z';
      appendConversationBatch({ projectRoot: fixture.root }, [agentMessageSchema.parse({ id: 'global-activation', session_id: input.sessionId, role: 'system', kind: 'activity', context_policy: ACTIVITY_ROW_POLICY, content: JSON.stringify({ event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' }, agent_name: 'analyst', input_id: input.inputId, timestamp }), round_id: `r-pre-${'0'.repeat(32)}`, message_index: 0, block_index: 0, timestamp })]);
    }
    const refusal = { summaryInputId: '00000000-0000-4000-8000-000000000099' };
    fixture.shouldCompact.mockReturnValue(true);
    fixture.compact.mockImplementation(async ({ input, summaryRefusal, strategy }) => ({ kind: 'compacted', summaryRefusal: strategy === 'preventive' ? refusal : summaryRefusal, providerConversation: distinctProjection(input, strategy), estimatedProviderMessageTokens: 1 }));
    fixture.prepare.mockResolvedValueOnce(rejectedCompactionAdmission());
    fixture.resume.mockResolvedValue({ result: { kind: 'message', content: 'ordinary benign continuation' }, chatFinishControl: 'absent', provider_exchanges: [attempt(fixture.input.inputId, 'ok', 1)] });
    await expect(fixture.actor.turn(fixture.input, undefined, jest.fn())).resolves.toMatchObject({ type: 'result', result: { content: 'ordinary benign continuation' } });
    expect(fixture.compact.mock.calls.map(([args]) => [args.strategy, args.summaryRefusal])).toEqual([
      ['preventive', null], ['local_exact_admission', refusal], ['authoritative_context_recovery', refusal],
    ]);
    expect(fixture.summaryCompletion).not.toHaveBeenCalled();
    expect(fixture.plannerProjection).toHaveBeenCalledTimes(2);
    expect(fixture.plannerProjection.mock.calls.map(call => call[3].attempt_index)).toEqual([0, 1]);
  });

  it('formats owned construction diagnostics without exposing the internal cause and keeps provider exhaustion on the separate handoff', async () => {
    const fixture = actorFixture();
    const construction = new CompactionSummaryConstructionError({ reason: 'incomplete_output', invocationCount: 2, correctionCount: 1, summaryBytes: 9_999, summaryTargetBytes: 12_000, cause: new Error('SENTINEL INTERNAL CAUSE') });
    fixture.compact.mockRejectedValue(construction);
    const outcome = await fixture.actor.turn(fixture.input, undefined, jest.fn());
    expect(outcome).toMatchObject({ type: 'error', error: expect.stringContaining('reason=incomplete_output') });
    if (outcome.type !== 'error') throw new Error('Expected construction failure outcome.');
    expect(outcome.error).toContain('invocation_count=2');
    expect(outcome.error).toContain('correction_count=1');
    expect(outcome.error).not.toContain('SENTINEL');
    expect(fixture.plannerProjection).toHaveBeenCalledTimes(1);
  });

  it('holds the suspension untouched, compacts authoritatively once, and returns the same suspension to recovery preparation', async () => {
    const fixture = actorFixture();
    const compactedProjection = distinctProjection(fixture.input, 'authoritative-p2');
    const compacted = { kind: 'compacted' as const, summaryRefusal: null, providerConversation: compactedProjection, estimatedProviderMessageTokens: 1 };
    fixture.compact.mockResolvedValue(compacted);
    const resumeCompletion = { result: { kind: 'message' as const, content: 'recovered' }, chatFinishControl: 'absent', provider_exchanges: [attempt(fixture.input.inputId, 'ok', 1)] } satisfies ProviderTurnCompletion;
    fixture.resume.mockResolvedValue(resumeCompletion);
    const terminal = jest.fn<LlmTerminalHandoff>();
    const outcome = await fixture.actor.turn(fixture.input, undefined, terminal);
    expect(outcome).toMatchObject({ type: 'result', result: { content: 'recovered' } });
    expect(fixture.compact).toHaveBeenCalledTimes(1);
    expect(fixture.compact.mock.calls[0]![0]).toMatchObject({ strategy: 'authoritative_context_recovery' });
    expect(fixture.prepareRecovery).toHaveBeenCalledTimes(1);
    const recoveryArgs = fixture.prepareRecovery.mock.calls[0]![0];
    expect(recoveryArgs.suspension).toBe(fixture.capturedSuspension);
    expect(recoveryArgs.input.providerConversation).toBe(compactedProjection);
    expect(recoveryArgs.input).toEqual({ ...fixture.input, providerConversation: compactedProjection });
    expect(recoveryArgs.input.preparedCompaction).toBe(fixture.input.preparedCompaction);
    expect(fixture.resume).toHaveBeenCalledTimes(1);
    const observeWait = fixture.execute.mock.calls[0]![3];
    expect(observeWait).toEqual(expect.any(Function));
    expect(fixture.compact.mock.calls[0]![0].observeWait).toBe(observeWait);
    expect(fixture.resume.mock.calls[0]![3]).toBe(observeWait);
    expect(fixture.resume.mock.calls[0]![1]).toBe(fixture.execute.mock.calls[0]![1]);
    expect(terminal.mock.calls[0]![0].input).toBe(recoveryArgs.input);
    expect(fixture.pinnedPreflight).not.toHaveBeenCalled();
  });

  it('settles a recovery preparation terminal failure as an ordinary error outcome without retry transport', async () => {
    const fixture = actorFixture();
    const compactedProjection = distinctProjection(fixture.input, 'terminal-p2');
    fixture.compact.mockResolvedValue({ kind: 'compacted', summaryRefusal: null, providerConversation: compactedProjection, estimatedProviderMessageTokens: 1 });
    const terminal = new ProviderTurnFailure({
      failure_phase: 'provider_attempt', provider_exchanges: [], candidate: CANDIDATE,
      originalFailure: fixture.firstFailure.originalFailure,
    });
    fixture.prepareRecovery.mockImplementation(() => { throw terminal; });
    const terminalHandoff = jest.fn<LlmTerminalHandoff>();
    const outcome = await fixture.actor.turn(fixture.input, undefined, terminalHandoff);
    expect(outcome).toMatchObject({ type: 'error', error: 'input_context_exhausted' });
    const recoveryInput = fixture.prepareRecovery.mock.calls[0]![0].input;
    expect(recoveryInput.providerConversation).toBe(compactedProjection);
    expect(terminalHandoff.mock.calls[0]![0].input).toBe(recoveryInput);
    expect(fixture.resume).not.toHaveBeenCalled();
  });

  it.each(['content_policy', 'input_context_exhausted'] as const)('links a resumed %s failure without another recovery or pin', async kind => {
    const fixture = actorFixture();
    fixture.compact.mockResolvedValue({ kind: 'compacted', summaryRefusal: null, providerConversation: compactedProjectionOf(fixture), estimatedProviderMessageTokens: 1 });
    fixture.resume.mockRejectedValue(new ProviderTurnFailure({
      failure_phase: 'provider_attempt', provider_exchanges: [attempt(fixture.input.inputId, 'error', 1)], candidate: CANDIDATE,
      originalFailure: kind === 'content_policy'
        ? new LlmRequestError({ kind, provider: 'test', message: kind, providerResponse: 'resumed refusal' })
        : fixture.firstFailure.originalFailure,
    }));
    await expect(fixture.actor.turn(fixture.input, undefined, jest.fn())).resolves.toMatchObject({ type: 'error', error: kind });
    const issue = readConversation(fixture.root, fixture.input.sessionId).sourceRows.find(row => row.kind === 'model_issue')!;
    expect(fixture.plannerProjection.mock.calls.map(([, , , row, context]) => [row.attempt_index, context.terminalConversationOutputId]))
      .toEqual([[0, null], [1, issue.id]]);
    expect(fixture.compact).toHaveBeenCalledTimes(1);
    expect(fixture.pinnedPreflight).not.toHaveBeenCalled();
  });

  it('settles clean no-smaller as one model issue without relinking the earlier attempt', async () => {
    const fixture = actorFixture();
    const before = readCurrentConversationSegment(fixture.root, fixture.input.sessionId);
    fixture.compact.mockResolvedValue({ kind: 'no_smaller_projection', rejectedEstimatedProviderMessageTokens: 10, smallestCandidateEstimatedProviderMessageTokens: null });
    const terminal = jest.fn<LlmTerminalHandoff>();

    const outcome = await fixture.actor.turn(fixture.input, undefined, terminal);

    expect(outcome).toMatchObject({ type: 'error', error: expect.stringContaining('no strictly smaller') });
    expect(fixture.compact).toHaveBeenCalledTimes(1);
    expect(fixture.compact.mock.calls[0]![0].strategy).toBe('authoritative_context_recovery');
    expect(fixture.serializeSummaryRequest).not.toHaveBeenCalled();
    expect(fixture.summaryCompletion).not.toHaveBeenCalled();
    expect(fixture.summaryProjection).not.toHaveBeenCalled();
    expect(fixture.prepareRecovery).not.toHaveBeenCalled();
    expect(fixture.resume).not.toHaveBeenCalled();
    expect(terminal).toHaveBeenCalledTimes(1);
    expect(terminal.mock.calls[0]![0].input).toBe(fixture.input);
    const after = readCurrentConversationSegment(fixture.root, fixture.input.sessionId)!;
    expect(before).toBeNull();
    expect(after.entry.version).toBe(1);
    const issues = after.conversation.sourceRows.filter((row) => row.kind === 'model_issue');
    expect(issues).toHaveLength(1);
    expect(fixture.plannerProjection).toHaveBeenCalledTimes(1);
    expect(fixture.plannerProjection).toHaveBeenCalledWith(
      fixture.input.sessionId,
      'primary',
      fixture.input.inputId,
      fixture.firstFailure.provider_exchanges[0]!,
      { assistantOutputIds: [], terminalConversationOutputId: null },
    );
    fixture.actor.suppressContinuation(new Error('test join'));
    await expect(fixture.actor.join()).resolves.toEqual({ status: 'joined' });
  });

  it('parks a recovered tool call with the exact P2 prepared input and provider-owned attempts', async () => {
    const fixture = actorFixture(withTool(invocation()));
    const compactedProjection = distinctProjection(fixture.input, 'parked-p2');
    fixture.compact.mockResolvedValue({ kind: 'compacted', summaryRefusal: null, providerConversation: compactedProjection, estimatedProviderMessageTokens: 1 });
    const attempts = [attempt(fixture.input.inputId, 'error', 0), attempt(fixture.input.inputId, 'ok', 1)];
    fixture.resume.mockResolvedValue({ result: { kind: 'tool_calls', tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'lookup', arguments: '{"query":"x"}' } }] }, chatFinishControl: 'absent', provider_exchanges: [attempts[1]!] });
    const terminal = jest.fn<LlmTerminalHandoff>();

    const outcome = await fixture.actor.turn(fixture.input, undefined, terminal);

    expect(outcome.type).toBe('tool_turn');
    if (outcome.type !== 'tool_turn') throw new Error('Expected tool call.');
    const capturedRecoveryInput = fixture.prepareRecovery.mock.calls[0]![0].input;
    const waitingInput = fixture.actor.waitingToolInput(outcome);
    expect(waitingInput).toStrictEqual(capturedRecoveryInput);
    expect(waitingInput.preparedContext).toBe(capturedRecoveryInput.preparedContext);
    expect(waitingInput.routePass).toBe(fixture.input.routePass);
    expect(waitingInput.providerConversation).toBe(compactedProjection);
    expect(fixture.prepareRecovery).toHaveBeenCalledTimes(1);
    expect(fixture.prepareRecovery.mock.calls[0]![0].suspension).toBe(fixture.capturedSuspension);
    expect(fixture.resume).toHaveBeenCalledTimes(1);
    expect(terminal).not.toHaveBeenCalled();
    expect(fixture.plannerProjection).toHaveBeenCalledTimes(2);
    expect(fixture.plannerProjection.mock.calls.map(call => call[3])).toEqual(attempts);
    expect(fixture.plannerProjection.mock.calls.map(([, , , entry]) => [entry.source_input_id, entry.attempt_index])).toEqual([[fixture.input.inputId, 0], [fixture.input.inputId, 1]]);
    expect(readConversation(fixture.root, fixture.input.sessionId).sourceRows.filter((row) => row.kind === 'tool_call')).toHaveLength(1);
  });

  it.each(['resolved', 'rejected'] as const)('propagates an exact ProviderTurnFailure abort reason from a %s compactor without summary classification', async (mode) => {
    const fixture = actorFixture();
    const controller = new AbortController();
    const reason = providerFailure(fixture.input.inputId, 'server_transient');
    fixture.compact.mockImplementation(async () => {
      controller.abort(reason);
      if (mode === 'rejected') throw reason;
      return { kind: 'no_smaller_projection', rejectedEstimatedProviderMessageTokens: 10, smallestCandidateEstimatedProviderMessageTokens: null };
    });
    const terminal = jest.fn<LlmTerminalHandoff>();

    await expect(fixture.actor.turn(fixture.input, controller.signal, terminal)).rejects.toBe(reason);
    expect(fixture.plannerProjection).toHaveBeenCalledTimes(1);
    expect(fixture.summaryProjection).not.toHaveBeenCalled();
    expect(fixture.prepareRecovery).not.toHaveBeenCalled();
    expect(fixture.resume).not.toHaveBeenCalled();
    expect(terminal).not.toHaveBeenCalled();
    expect(readConversation(fixture.root, fixture.input.sessionId).sourceRows.some((row) => row.kind === 'model_issue')).toBe(false);
  });

  it('delivers publication uncertainty to fatal ownership before classifying a simultaneous abort', async () => {
    const fixture = actorFixture();
    const controller = new AbortController();
    const reason = providerFailure(fixture.input.inputId, 'server_transient');
    const failure = new PublicationOutcomeUnknownError();
    fixture.compact.mockImplementation(async () => { controller.abort(reason); throw failure; });
    const terminal = jest.fn<LlmTerminalHandoff>();

    await expect(fixture.actor.turn(fixture.input, controller.signal, terminal)).rejects.toBe(reason);
    expect(fixture.publicationOutcomeUnknown).toHaveBeenCalledWith(failure);
    fixture.actor.suppressContinuation(new Error('test join'));
    // Abort settles the wrapper independently. Drain the raw rejection and its
    // abandonment-removal finalizer before requiring a fully joined result.
    await new Promise<void>(resolve => setImmediate(resolve));
    await expect(fixture.actor.join()).resolves.toEqual({ status: 'joined' });
    expect(fixture.plannerProjection).toHaveBeenCalledTimes(1);
    expect(fixture.summaryProjection).not.toHaveBeenCalled();
    expect(fixture.prepareRecovery).not.toHaveBeenCalled();
    expect(terminal).not.toHaveBeenCalled();
  });

  it('fails closed when recovery tries to suspend a second time', async () => {
    const fixture = actorFixture();
    fixture.compact.mockResolvedValue({ kind: 'compacted', summaryRefusal: null, providerConversation: compactedProjectionOf(fixture), estimatedProviderMessageTokens: 1 });
    fixture.resume.mockRejectedValue(new AdmittedProviderTurnFailure(providerFailure(fixture.input.inputId, 'input_context_exhausted'), fixture.capturedSuspension!));
    await expect(fixture.actor.turn(fixture.input, undefined, jest.fn())).rejects.toThrow(/cannot suspend a second time/);
  });

  it('refuses a changed recovery offset before resuming or relinking the context failure', async () => {
    const fixture = actorFixture();
    fixture.compact.mockResolvedValue({ kind: 'compacted', summaryRefusal: null, providerConversation: compactedProjectionOf(fixture), estimatedProviderMessageTokens: 1 });
    fixture.prepareRecovery.mockImplementation(async args => ({ ...recoveryPreparation(args), nextAttemptIndex: 0 }));
    await expect(fixture.actor.turn(fixture.input, undefined, jest.fn())).rejects.toThrow(/changed the next attempt index/);
    expect(fixture.plannerProjection).toHaveBeenCalledTimes(1);
    expect(fixture.plannerProjection.mock.calls[0]![4].terminalConversationOutputId).toBeNull();
    expect(fixture.resume).not.toHaveBeenCalled();
  });
});

it.each(['primary', 'recomposed', 'recovery'] as const)('fences a disposed owner returning from asynchronous %s preparation', async mode => {
  const f = actorFixture();
  let entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  let release!: () => void;
  if (mode === 'recovery') {
    f.compact.mockResolvedValue({ kind: 'compacted', summaryRefusal: null, providerConversation: distinctProjection(f.input, 'recovery'), estimatedProviderMessageTokens: 1 });
    f.prepareRecovery.mockImplementation(args => new Promise(resolve => { release = () => resolve(recoveryPreparation(args)); entered(); }));
  } else {
    if (mode === 'recomposed') {
      f.prepare.mockResolvedValueOnce(rejectedCompactionAdmission());
      f.compact.mockResolvedValue({ kind: 'compacted', summaryRefusal: null, providerConversation: distinctProjection(f.input, 'recomposed'), estimatedProviderMessageTokens: 1 });
    }
    f.prepare.mockImplementation(request => new Promise(resolve => { release = () => resolve(scriptedOrdinaryAdmission(request)); entered(); }));
  }
  const terminal = jest.fn<LlmTerminalHandoff>();
  const pending = f.actor.turn(f.input, undefined, terminal);
  await started;
  const before = readConversation(f.root, f.input.sessionId).physicalRows;
  const reason = new Error('owner disposed during preparation');
  f.actor.dispose(reason);
  await expect(pending).rejects.toBe(reason);
  release();
  await f.actor.join();
  expect(readConversation(f.root, f.input.sessionId).physicalRows).toEqual(before);
  expect(f.execute).toHaveBeenCalledTimes(mode === 'recovery' ? 1 : 0);
  expect(f.resume).not.toHaveBeenCalled();
  expect(terminal).not.toHaveBeenCalled();
});

describe('deferred raw invocation entry authority', () => {
  it.each(['abort', 'revoke'] as const)('rejects %s between arm and raw microtask before compaction or admission', async (mode) => {
    const f = actorFixture();
    const signal = new AbortController();
    const store = new CardService(f.root);
    const supplier = jest.fn(bootstrapContextSupplier(store, store.read('project')!, { nodeId: 'work', recordPrompts: [] }));
    const recordRead = jest.spyOn(store, 'readRecordCurrent');
    const reason = new Error(`interrupted before raw entry: ${mode}`);
    const before = readConversation(f.root, f.input.sessionId).physicalRows;
    const terminal = jest.fn<LlmTerminalHandoff>();
    const enteredLeases: unknown[] = [];
    const checkedLeases: unknown[] = [];
    const runExternal = InvocationLifecycle.prototype.runExternal;
    const assertCurrent = InvocationLifecycle.prototype.assertCurrent;
    const rawEntry = jest.spyOn(InvocationLifecycle.prototype, 'runExternal').mockImplementation(function (this: InvocationLifecycle, lease, run) {
      return runExternal.call(this, lease, (composedSignal) => {
        enteredLeases.push(lease);
        return run(composedSignal);
      });
    });
    const check = jest.spyOn(InvocationLifecycle.prototype, 'assertCurrent').mockImplementation(function (this: InvocationLifecycle, lease) {
      checkedLeases.push(lease);
      return assertCurrent.call(this, lease);
    });
    try {
      const pending = f.actor.turn(f.input, signal.signal, terminal, supplier);
      expect(enteredLeases).toEqual([]);
      if (mode === 'abort') signal.abort(reason);
      else f.actor.dispose(reason);
      await expect(pending).rejects.toBe(reason);
      if (mode === 'abort') f.actor.suppressContinuation(reason);
      await f.actor.join();
      // ContainedOperations really executes the scheduled raw callback even after
      // wrapper rejection. It must check that callback's captured lease first.
      expect(enteredLeases).toHaveLength(1);
      expect(checkedLeases[0]).toBe(enteredLeases[0]);
      expect(supplier).not.toHaveBeenCalled();
      expect(recordRead).not.toHaveBeenCalled();
      expect(f.shouldCompact).not.toHaveBeenCalled();
      expect(f.compact).not.toHaveBeenCalled();
      expect(f.prepare).not.toHaveBeenCalled();
      expect(f.execute).not.toHaveBeenCalled();
      expect(f.prepareRecovery).not.toHaveBeenCalled();
      expect(f.resume).not.toHaveBeenCalled();
      expect(f.plannerProjection).not.toHaveBeenCalled();
      expect(f.summaryProjection).not.toHaveBeenCalled();
      expect(terminal).not.toHaveBeenCalled();
      expect(readConversation(f.root, f.input.sessionId).physicalRows).toEqual(before);
    } finally {
      rawEntry.mockRestore();
      check.mockRestore();
      recordRead.mockRestore();
    }
  });
});

describe('fresh logical bootstrap preparation and retained operation snapshots', () => {
  it('ignores a completed operation observer while a replacement operation owns a wait', async () => {
    const f = actorFixture();
    const firstWait = { purpose: 'primary', reason: 'standard', outage: null, reevaluateAt: '2026-09-08T10:00:30.000Z' } as const;
    const reevaluateAt = '2026-09-08T10:02:30.000Z';
    const secondWait = {
      purpose: 'primary', reason: 'outage', reevaluateAt,
      outage: { attempts: 1, elapsedMs: 0, lastFailure: 'body_read_error', eligibleAt: reevaluateAt },
    } as const;
    const completion = { result: { kind: 'message', content: 'done' }, chatFinishControl: 'absent', provider_exchanges: [] } as const;
    const result = (): ProviderTurnCompletion => ({ ...completion, provider_exchanges: [] });
    f.execute.mockImplementationOnce(async (_admission, _publish, _signal, observeWait) => {
      observeWait!(firstWait);
      expect(f.actor.providerWait()).toBe(firstWait);
      observeWait!(null);
      return result();
    });
    await expect(f.actor.turn(f.input, undefined, jest.fn())).resolves.toMatchObject({ type: 'result' });
    expect(f.actor.providerWait()).toBeNull();
    const stale = f.execute.mock.calls[0]![3]!;
    f.execute.mockImplementationOnce(async (_admission, _publish, _signal, observeWait) => {
      observeWait!(secondWait);
      stale(null);
      stale(firstWait);
      expect(f.actor.providerWait()).toBe(secondWait);
      observeWait!(null);
      return result();
    });
    await expect(f.actor.turn({ ...f.input, inputId: '00000000-0000-4000-8000-000000000003' }, undefined, jest.fn())).resolves.toMatchObject({ type: 'result' });
    expect(f.actor.providerWait()).toBeNull();
  });

  it('rejects missing required accepted bootstrap before compaction, admission, turn-start or provider work', async () => {
    const f = actorFixture();
    const store = new CardService(f.root);
    const supplier = jest.fn(bootstrapContextSupplier(store, store.read('project')!, { nodeId: 'work', recordPrompts: [] }));
    const read = jest.spyOn(store, 'readRecordCurrent').mockReturnValue({ kind: 'found', value: { projection: null } } as never);
    const before = readConversation(f.root, f.input.sessionId).physicalRows;
    try {
      await expect(f.actor.turn(f.input, undefined, jest.fn(), supplier)).rejects.toThrow(/Bootstrap record.*unavailable/);
      expect(supplier).toHaveBeenCalledTimes(1);
      expect(read).toHaveBeenCalledTimes(1);
      expect(f.shouldCompact).not.toHaveBeenCalled();
      expect(f.compact).not.toHaveBeenCalled();
      expect(f.prepare).not.toHaveBeenCalled();
      expect(f.execute).not.toHaveBeenCalled();
      expect(readConversation(f.root, f.input.sessionId).physicalRows).toEqual(before);
    } finally {
      read.mockRestore();
      f.actor.suppressContinuation(new Error('test complete'));
      await f.actor.join();
    }
  });

  it.each(['tool', 'correction'] as const)('replaces A with current accepted B only at a fresh %s input', async (continuation) => {
    const f = actorFixture(withTool(invocation()));
    publishProjectBroadcast(f.root, 'FIRST NOTICE');
    const store = new CardService(f.root);
    store.acceptRecord('project', 'brief.md', 'A ACCEPTED BODY', { kind: 'agent', agent: 'analyst' });
    const supplier = jest.fn(bootstrapContextSupplier(store, store.read('project')!, { nodeId: 'work', recordPrompts: [] }));
    const read = jest.spyOn(store, 'readRecordCurrent');
    const terminal = jest.fn<LlmTerminalHandoff>();
    f.execute.mockResolvedValueOnce({ result: continuation === 'tool'
      ? { kind: 'tool_calls', tool_calls: [{ id: 'call-new', type: 'function', function: { name: 'lookup', arguments: '{"query":"x"}' } }] }
      : { kind: 'message', content: 'needs correction' }, chatFinishControl: 'absent', provider_exchanges: [] });
    f.execute.mockResolvedValueOnce({ result: { kind: 'message', content: 'second logical result' }, chatFinishControl: 'absent', provider_exchanges: [] });
    try {
      const delivered = await f.actor.turn(f.input, undefined, terminal, supplier);
      const first = f.prepare.mock.calls[0]![0];
      expect(first.providerConversation.messages[0]).toMatchObject({
        role: 'user', block_identity: 'project-notices', content: expect.stringContaining('FIRST NOTICE'),
      });
      expect(selectProjectNotices(f.root, f.input.sessionId)).toBeNull();
      if (continuation === 'tool') publishProjectBroadcast(f.root, 'PARKED NOTICE');
      expect(first.preparedContext.recordBlocks[0]!.content).toContain('A ACCEPTED BODY');
      expect(supplier).toHaveBeenCalledTimes(1);
      expect(read).toHaveBeenCalledTimes(1);
      const recordedA = readConversation(f.root, f.input.sessionId).physicalRows.find(row => row.kind === 'record_observation')!;
      expect(recordedA.record_observations![0]!.observed.exposure).toEqual({ kind: 'full_body' });
      expect(recordedA.content).toBe('');
      store.acceptRecord('project', 'brief.md', 'B ACCEPTED BODY {{opaque-data}}', { kind: 'agent', agent: 'analyst' });
      if (continuation === 'tool' && delivered.type !== 'tool_turn') throw new Error('Expected tool turn.');
      if (delivered.type === 'tool_turn')
        await f.actor.appendToolWave([{slot:delivered.slots[0]!,settlement:{ kind: 'executed', execution: executedToolOutcome('observational_query', toolSucceeded('known tool observation')) }}]);
      else
        await f.actor.continueAfterPlainText([{ role: 'user', content: 'Correct the result.' }], undefined, terminal);
      const second = f.prepare.mock.calls[1]![0];
      if (continuation === 'tool') {
        expect(second.providerConversation.messages[0]!.content).toContain('PARKED NOTICE');
        expect(second.providerConversation.messages[0]!.content).not.toContain('FIRST NOTICE');
      } else {
        expect(second.preparedContext.noticeBlock).toBe(first.preparedContext.noticeBlock);
        expect(second.providerConversation.messages[0]).toEqual(first.providerConversation.messages[0]);
      }
      expect(second.inputId).not.toBe(first.inputId);
      expect(second.preparedContext.prefix).toBe(first.preparedContext.prefix);
      expect(second.preparedContext.stableBlocks).toBe(first.preparedContext.stableBlocks);
      expect(second.preparedContext.compiledTools).toBe(first.preparedContext.compiledTools);
      expect(second.preparedContext.recordBlocks[0]!.content).toContain('B ACCEPTED BODY {{opaque-data}}');
      expect(second.preparedContext.recordBlocks[0]!.content).not.toContain('A ACCEPTED BODY');
      expect(first.preparedContext.recordBlocks[0]!.content).toContain('A ACCEPTED BODY');
      expect(Object.isFrozen(second.preparedContext.recordBlocks)).toBe(true);
      expect(f.input.preparedContext.recordBlocks).toEqual([]);
      expect(supplier).toHaveBeenCalledTimes(2);
      expect(read).toHaveBeenCalledTimes(2);
      const conversation = readConversation(f.root, f.input.sessionId);
      expect(conversation.physicalRows.find(row => row.id === recordedA.id)).toEqual(recordedA);
      expect(conversation.effectiveRequiredModelFacts.latestRecordObservations[0]!.observation.observed.selection).toMatchObject({ kind: 'accepted', version: 3 });
      const fullCurrent = second.providerConversation.messages.filter(row => row.kind === 'synthetic_context' && row.origin === 'dynamic' && row.block_identity === 'current-bootstrap:project');
      expect(fullCurrent).toHaveLength(1);
      expect(fullCurrent[0]!.content).toBe(second.preparedContext.recordBlocks[0]!.content);
      expect(second).not.toHaveProperty('recordContextSupplier');
    } finally {
      read.mockRestore();
      f.actor.suppressContinuation(new Error('test complete'));
      await f.actor.join();
    }
  });

  it.each(['preventive', 'local_exact_admission', 'authoritative_context_recovery'] as const)('keeps A through %s when the record mutates during the same operation', async (strategy) => {
    const f = actorFixture();
    publishProjectBroadcast(f.root, 'BEFORE COMPACTION');
    const store = new CardService(f.root);
    store.acceptRecord('project', 'brief.md', 'RETAINED A', { kind: 'agent', agent: 'analyst' });
    const supplier = jest.fn(bootstrapContextSupplier(store, store.read('project')!, { nodeId: 'work', recordPrompts: [] }));
    const read = jest.spyOn(store, 'readRecordCurrent');
    if (strategy === 'preventive') f.shouldCompact.mockReturnValue(true);
    if (strategy === 'local_exact_admission') f.prepare.mockResolvedValueOnce(rejectedCompactionAdmission());
    if (strategy !== 'authoritative_context_recovery')
      f.execute.mockResolvedValue({ result: { kind: 'message', content: 'ordinary result' }, chatFinishControl: 'absent', provider_exchanges: [] });
    f.resume.mockResolvedValue({ result: { kind: 'message', content: 'recovered result' }, chatFinishControl: 'absent', provider_exchanges: [attempt(f.input.inputId, 'ok', 1)] });
    f.compact.mockImplementation(async ({ input }) => {
      publishProjectBroadcast(f.root, 'DURING COMPACTION');
      store.acceptRecord('project', 'brief.md', 'LATER B', { kind: 'agent', agent: 'analyst' });
      // Real canonical composition with the operation's exact captured blocks.
      return { kind: 'compacted', summaryRefusal: null, providerConversation: providerConversationProjection(
        readConversation(f.root, input.sessionId), composedPreparedBlocks(input.preparedContext), input.preparedContext.recordProjections), estimatedProviderMessageTokens: 1 };
    });
    try {
      await expect(f.actor.turn(f.input, undefined, jest.fn(), supplier)).resolves.toMatchObject({ type: 'result' });
      const captured = f.compact.mock.calls[0]![0].input;
      expect(captured.preparedContext.noticeBlock!.content).toContain('BEFORE COMPACTION');
      expect(selectProjectNotices(f.root, f.input.sessionId)?.data).toContain('DURING COMPACTION');
      expect(captured.preparedContext.recordBlocks[0]!.content).toContain('RETAINED A');
      expect(captured.preparedContext.recordBlocks[0]!.content).not.toContain('LATER B');
      const projections = [...f.prepare.mock.calls.map(([input]) => input), ...f.prepareRecovery.mock.calls.map(([args]) => args.input)];
      for (const prepared of projections) {
        expect(prepared.preparedContext.noticeBlock).toBe(captured.preparedContext.noticeBlock);
        expect(prepared.providerConversation.messages[0]!.content).toBe(captured.preparedContext.noticeBlock!.content);
        expect(prepared.preparedContext.recordBlocks).toBe(captured.preparedContext.recordBlocks);
        expect(prepared.preparedContext.recordProjections).toBe(captured.preparedContext.recordProjections);
        expect(prepared.inputId).toBe(captured.inputId);
        expect(prepared.providerConversation.messages.some(row => row.content.includes('LATER B'))).toBe(false);
        expect(prepared.providerConversation.messages.some(row => row.content.includes('RETAINED A'))).toBe(true);
      }
      expect(supplier).toHaveBeenCalledTimes(1);
      expect(read).toHaveBeenCalledTimes(1);
      expect(readConversation(f.root, f.input.sessionId).sourceRows.filter(row => row.kind === 'record_observation')).toHaveLength(1);
    } finally {
      read.mockRestore();
      f.actor.suppressContinuation(new Error('test complete'));
      await f.actor.join();
    }
  });
});

function compactedProjectionOf(fixture: ReturnType<typeof actorFixture>): PreparedLlmInvocationInput['providerConversation'] {
  return copyProjection(fixture.input.providerConversation);
}

function copyProjection(projection: PreparedLlmInvocationInput['providerConversation']): PreparedLlmInvocationInput['providerConversation'] {
  return { sourceSessionId: projection.sourceSessionId, messages: [...projection.messages] } as PreparedLlmInvocationInput['providerConversation'];
}

function distinctProjection(input: PreparedLlmInvocationInput, identity: string): PreparedLlmInvocationInput['providerConversation'] {
  return { sourceSessionId: input.sessionId, messages: [{ kind: 'synthetic_context', origin: 'dynamic', block_identity: identity, role: 'system', content: identity }] };
}

function rejectedCompactionAdmission() {
  return capacityAdmission('local_compaction_required');
}

function recoveryPreparation({ input, suspension }: Parameters<LLMProviderPort['prepareAdmittedRecovery']>[0]) {
  const { candidates, bindings, execution } = scriptedOrdinaryAdmission(input);
  const candidate = candidates[0]!;
  if (candidate.kind !== 'admitted') throw new Error('Expected scripted recovery admission.');
  return {
    kind: 'recovery_prepared' as const, authority: suspension.authority,
    bindings, execution, records: suspension.records,
    plans: [{ routeIndex: 0, plan: candidate.plan }],
    mandatoryFirstIdentity: suspension.contextFailedIdentity,
    nextAttemptIndex: suspension.nextAttemptIndex, deadlineMs: suspension.deadlineMs,
  };
}

function actorFixture(inputOverride: PreparedLlmInvocationInput = invocation(), plannerPublicationFailure?: Error, purpose: 'card' | 'global' = 'card', runtimeProjectionChanged?: () => void) {
  const root = mkdtempSync(join(tmpdir(), 'saivage-last-chance-summary-'));
  roots.push(root);
  initProjectTree(root);
  const input = inputOverride;
  const firstFailure = providerFailure(input.inputId, 'input_context_exhausted');
  const plannerProjection = jest.fn<NonNullable<LLMProviderPort['projectProviderExchange']>>(() => {
    if (plannerPublicationFailure) throw plannerPublicationFailure;
  });
  const summaryProjection = jest.fn();
  const serializeSummaryRequest = jest.fn(() => { throw new Error('unexpected summary provider serialization'); });
  const summaryCompletion = jest.fn(async () => { throw new Error('unexpected summary provider call'); });
  const compact = jest.fn<CompactorPort['compact']>();
  const shouldCompactMock = jest.fn(() => false);
  const publicationOutcomeUnknown = jest.fn((_error: PublicationOutcomeUnknownError) => undefined);
  const prepare = jest.fn<LLMProviderPort['preparePrimaryRequestAdmission']>(async request => scriptedOrdinaryAdmission(request));
  const execute = jest.fn<LLMProviderPort['executeAdmittedWithRecovery']>();
  const prepareRecovery = jest.fn<LLMProviderPort['prepareAdmittedRecovery']>(async args => recoveryPreparation(args));
  const resume = jest.fn<LLMProviderPort['resumeAdmittedExecution']>();
  const pinnedPreflight = jest.fn<LLMProviderPort['preflightPinnedContentPolicyRequest']>();
  let capturedSuspension: SuspendedAdmittedExecution | undefined;
  const provider: LLMProviderPort = {
    preparePrimaryRequestAdmission: prepare,
    executeAdmittedWithRecovery: execute,
    prepareAdmittedRecovery: prepareRecovery,
    resumeAdmittedExecution: resume,
    preflightPinnedContentPolicyRequest: pinnedPreflight,
    executePinnedContentPolicyRequest: () => Promise.reject(new Error('unexpected pinned execution')),
    projectProviderExchange: plannerProjection,
  };
  const suspension: SuspendedAdmittedExecution = Object.freeze({
    authority: ordinaryAdmittedExecutionAuthority([CANDIDATE]),
    records: Object.freeze([Object.freeze({ identity: CANDIDATE, routeIndex: 0, state: Object.freeze({ kind: 'context_failed', attempts: 1, finiteFailures: 1, failure: firstFailure }) })]),
    contextFailedIdentity: CANDIDATE,
    nextAttemptIndex: 1,
    deadlineMs: Number.MAX_SAFE_INTEGER,
    bindings: scriptedBindings(input),
  });
  capturedSuspension = suspension;
  execute.mockImplementation(async () => { throw new AdmittedProviderTurnFailure(firstFailure, suspension); });
  const common = {
    runtimeProjectionChanged,
    agentId: input.sessionId,
    provider,
    conversations: { projectRoot: root },
    compactor: { shouldCompact: shouldCompactMock, compact },
    summarizerProvider: { materializeImage: async () => { throw new Error('Unexpected image.'); }, candidate: CANDIDATE, contextWindowTokens: 100_000, maxOutputTokens: 10_000, serializeSummaryRequest, completeTurn: summaryCompletion, projectProviderExchange: summaryProjection },
    fatalPort: { publicationOutcomeUnknown: publicationOutcomeUnknown as unknown as (error: PublicationOutcomeUnknownError) => never },
  };
  const actor = purpose === 'card'
    ? new ConversationLLMActor({ ...common, purpose: { kind: 'autonomous-card', cardId: 'project' }, gate: new RuntimeGate() })
    : new ConversationLLMActor({ ...common, purpose: { kind: 'global-agent' } });
  return { root, input, actor, compact, shouldCompact: shouldCompactMock, prepare, execute, prepareRecovery, resume, pinnedPreflight, plannerProjection, summaryProjection, serializeSummaryRequest, summaryCompletion, publicationOutcomeUnknown, capturedSuspension, firstFailure };
}

function withTool(input: PreparedLlmInvocationInput): PreparedLlmInvocationInput {
  const contract = compileInvocationToolContract({ type: 'function', function: { name: 'lookup', description: 'Lookup', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false } } }, OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE);
  return {
    ...input,
    tools: [contract.providerDefinition],
    compiledToolContracts: [contract],
    preparedContext: buildPreparedInvocationContext({ instructionText: input.systemPrompt, terminalToolNames: [], compiledTools: [contract], stableBlocks: [], preparedCompaction: input.preparedCompaction! }),
    capabilityRequest: { requiresTools: true },
  };
}

function seedMarkerLedRounds(root: string): void {
  for (let ordinal = 1; ordinal <= 6; ordinal++) {
    const timestamp = `2026-09-09T00:0${ordinal}:00.000Z`;
    const inputId = ordinal === 6 ? '00000000-0000-4000-8000-000000000001' : `00000000-0000-4000-8000-${String(ordinal + 1).padStart(12, '0')}`;
    appendConversationBatch({ projectRoot: root }, [
      agentMessageSchema.parse({ id: `real-activation-${ordinal}`, session_id: 'agent:planner:project', role: 'system', kind: 'activity', context_policy: ACTIVITY_ROW_POLICY, content: JSON.stringify({ event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' }, agent_name: 'planner', card_id: 'project', input_id: inputId, timestamp }), round_id: `r-pre-${String(ordinal).padStart(32, '0')}`, message_index: 0, block_index: 0, timestamp }),
      agentMessageSchema.parse({ id: `real-message-${ordinal}`, session_id: 'agent:planner:project', role: 'user', kind: 'text', context_policy: TEXT_ROW_POLICY, content: `P0-CONTENT-${ordinal}-`.repeat(350), round_id: `r-user-${String(ordinal).padStart(32, '0')}`, message_index: 1, block_index: 0, timestamp }),
    ]);
  }
}

function realCompactionInvocation(root: string, stableBlocks: Parameters<typeof buildPreparedInvocationContext>[0]['stableBlocks']): PreparedLlmInvocationInput {
  const preparedCompaction = prepareCompaction({ context_utilization_fraction: 0.8, trigger_fraction: 0.8, tail_fraction: 0.01, snap: 'compact_straddler' }, 'system', [], 80_000, 500);
  const preparedContext = buildPreparedInvocationContext({ instructionText: 'system', terminalToolNames: [], compiledTools: [], stableBlocks, preparedCompaction });
  return {
    inputId: '00000000-0000-4000-8000-000000000001', agentId: 'agent:planner:project', agentName: 'planner', sessionId: 'agent:planner:project', systemPrompt: 'system',
    providerConversation: providerConversationProjection(readConversation(root, 'agent:planner:project'), preparedContext.stableBlocks),
    tools: [], compiledToolContracts: [], terminalToolNames: [], modelParams: { temperature: 0 }, preparedCompaction, preparedContext, capabilityRequest: {},
    routePass: { kind: 'ordinary', candidateChain: [{ provider: 'real-fixture', account: null, model: 'real-model' }] },
  };
}

function invocation(): PreparedLlmInvocationInput {
  const sessionId = 'agent:planner:project' as const;
  const preparedCompaction = prepareCompaction({ context_utilization_fraction: 0.8, trigger_fraction: 0.8, tail_fraction: 0.25, snap: 'compact_straddler' }, 'system', [], 8_000, 2_000);
  return {
    inputId: '00000000-0000-4000-8000-000000000001', agentId: sessionId, agentName: 'planner', sessionId,
    systemPrompt: 'system', providerConversation: { sourceSessionId: sessionId, messages: [] }, tools: [], compiledToolContracts: [], terminalToolNames: [], modelParams: { temperature: 0 },
    preparedCompaction,
    preparedContext: buildPreparedInvocationContext({ instructionText: 'system', terminalToolNames: [], compiledTools: [], stableBlocks: [], preparedCompaction }),
    capabilityRequest: {}, routePass: { kind: 'ordinary', candidateChain: [CANDIDATE] },
  };
}

function providerFailure(inputId: string, kind: 'input_context_exhausted' | 'server_transient'): ProviderTurnFailure {
  return new ProviderTurnFailure({
    failure_phase: 'provider_attempt',
    provider_exchanges: [attempt(inputId, 'error', 0)],
    originalFailure: new LlmRequestError({ kind, provider: 'test', status: 200, message: kind }),
    candidate: CANDIDATE,
  });
}

function attempt(source_input_id: string, status: 'ok' | 'error', attempt_index: number): ProviderExchangeAttempt {
  const common = { contract_id: 'test.v1', contract_name: 'test', transport: 'generic' as const, provider: 'test', model: 'test-model', source_input_id, attempt_index, request_params: { endpoint: 'https://example.invalid', method: 'POST', stream: false, offered_tools_count: 0, temperature: 0, max_tokens: 10 }, started_at: '2026-08-10T00:00:00.000Z', completed_at: '2026-08-10T00:00:01.000Z', terminal_tool_fired: null };
  return status === 'ok' ? { ...common, status } : { ...common, status, error: { name: 'LlmRequestError', message: 'provider failed' } };
}
