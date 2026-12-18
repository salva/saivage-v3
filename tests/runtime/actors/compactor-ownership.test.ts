import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, jest } from '@jest/globals';

import { ConversationLLMActor, type CompactorPort } from '../../../src/runtime/actors/llm-actor.js';
import type { LlmInvocationInput, PreparedLlmInvocationInput } from '../../../src/runtime/actors/llm-invocation.js';
import { compact, CompactionSummaryConstructionError, prepareCompaction, type AutonomousCompactionPolicy } from '../../../src/runtime/actors/compaction/compactor.js';
import { buildPreparedInvocationContext } from '../../../src/runtime/actors/context/context-blocks.js';
import { RuntimeGate } from '../../../src/runtime/runtime-gate.js';
import { agentMessageSchema } from '../../../src/schemas/index.js';
import { appendConversationBatch, readConversation, readConversationCatalog, readCurrentConversationSegment } from '../../../src/persistence/conversation-file.js';
import { initProjectTree } from '../../helpers/canonical-project.js';
import { scriptedAdmissionProvider } from '../../helpers/llm-test-helpers.js';
import { ProviderTurnFailure, type ProviderTurnCompletion, type ProviderWait } from '../../../src/contracts/index.js';
import { testApplicationFatalPort } from '../../helpers/test-application-fatal-port.js';
import { toolSucceeded } from '../../../src/contracts/tool-result.js';
import { PublicationOutcomeUnknownError } from '../../../src/contracts/index.js';
import { SummaryPolicyRefusalError, type SummarizerProviderPort } from '../../../src/runtime/actors/compaction/summarizer.js';
import { LlmRequestError } from '../../../src/contracts/llm-failure.js';
import { providerConversationProjection } from '../../../src/runtime/actors/conversation-session.js';
import { deterministicSummarySerialization } from '../../helpers/summary-serialization.js';
import { ACTIVITY_ROW_POLICY, TEXT_ROW_POLICY } from '../../helpers/row-policy-fixtures.js';

const compactionConfig: AutonomousCompactionPolicy = { context_utilization_fraction: 0.8, trigger_fraction: 0.8, tail_fraction: 0.25, snap: 'compact_straddler' };
const reevaluateAt = '2026-07-16T00:00:30.000Z';
const summaryWait = {
  purpose: 'internal-summary', reason: 'overload', reevaluateAt,
  outage: { attempts: 1, elapsedMs: 0, lastFailure: 'server_overloaded', eligibleAt: reevaluateAt },
} as const;

describe('ConversationLLMActor compaction ownership', () => {
  it('passes no root/session aliases and sends compact returned projection directly to the provider', async () => {
    const ownerRoot = mkdtempSync(join(tmpdir(), 'saivage-actor-owner-'));
    initProjectTree(ownerRoot);
    try {
      const projection = [agentMessageSchema.parse({ id: 'projected', session_id: 'agent:planner:project', role: 'system', kind: 'text', content: 'canonical compacted projection', context_policy: { kind: 'content', storage: 'durable', replacement: { kind: 'retain' }, audience: 'primary_and_summarizer', evidence: { kind: 'none' }, compactable: true }, round_id: 'r-compacted-00000000000000000000000000000000', message_index: 0, block_index: 0, timestamp: '2026-07-16T00:00:00.000Z' })];
      const compact = jest.fn<CompactorPort['compact']>(async () => ({ kind: 'compacted', summaryRefusal: null, providerConversation: { sourceSessionId: 'agent:planner:project', messages: projection }, compactionMessage: projection[0]!, estimatedProviderMessageTokens: 1 }));
      const compactor: CompactorPort = { shouldCompact: () => true, compact };
      const providerInput = jest.fn<Parameters<typeof scriptedAdmissionProvider<LlmInvocationInput>>[0]>(async () => ({ result: { kind: 'message', content: 'done' }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion));
      const provider = scriptedAdmissionProvider<PreparedLlmInvocationInput>(providerInput);
      const actor = new ConversationLLMActor({ purpose:{kind:'autonomous-card',cardId:'project'},gate:new RuntimeGate(),fatalPort: testApplicationFatalPort, agentId: 'agent:planner:project', provider, conversations: { projectRoot: ownerRoot }, runtimeProjectionChanged() {}, compactor, summarizerProvider: summarizer((input, _admitted, publish, signal, observeWait) => providerInput(input, signal, publish, 0, observeWait)) });
      await actor.turn(input(), undefined, terminalHandoff);

      expect(compact).toHaveBeenCalledTimes(1);
      const compactArgs = compact.mock.calls[0]![0];
      expect(Object.keys(compactArgs).sort()).toEqual(['assertEvidenceOwner', 'conversations', 'input', 'observeWait', 'progress', 'signal', 'strategy', 'summarizerProvider', 'summaryRefusal']);
      expect(compactArgs.summaryRefusal).toBeNull();
      expect(compactArgs.strategy).toBe('preventive');
      expect(compactArgs.conversations.projectRoot).toBe(ownerRoot);
      expect(compactArgs.input.sessionId).toBe('agent:planner:project');
      expect(providerInput).toHaveBeenCalledWith(expect.objectContaining({ providerConversation: { sourceSessionId: 'agent:planner:project', messages: projection } }), expect.any(AbortSignal), expect.any(Function), 0, expect.any(Function));
      expect(() => compactArgs.assertEvidenceOwner!()).toThrow(/compaction ownership/);
    } finally {
      rmSync(ownerRoot, { recursive: true, force: true });
    }
  });

  it('publishes actor-owned logical fold progress and clears it after ordinary completion', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-compaction-progress-'));
    initProjectTree(root);
    try {
      let captureArgs!: (args: Parameters<CompactorPort['compact']>[0]) => void;
      const capturedArgs = new Promise<Parameters<CompactorPort['compact']>[0]>((resolve) => { captureArgs = resolve; });
      let release!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      const compactor: CompactorPort = {
        shouldCompact: () => true,
        compact: jest.fn<CompactorPort['compact']>(async (args) => {
          captureArgs(args);
          await held;
          return { kind: 'compacted', summaryRefusal: null, providerConversation: args.input.providerConversation, estimatedProviderMessageTokens: 0 };
        }),
      };
      const changes = jest.fn();
      const provider = scriptedAdmissionProvider(async () => ({ result: { kind: 'message' as const, content: 'done' }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion));
      const actor = new ConversationLLMActor({ purpose:{kind:'autonomous-card',cardId:'project'},gate:new RuntimeGate(),fatalPort: testApplicationFatalPort, agentId: 'agent:planner:project', provider, conversations: { projectRoot: root }, runtimeProjectionChanged: changes, compactor, summarizerProvider: summarizer(async () => ({ result: { kind: 'message', content: 'summary' }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion)) });
      const turn = actor.turn(input(), undefined, terminalHandoff);
      const compactArgs = await capturedArgs;
      expect(actor.compactionProgress()).toEqual(expect.objectContaining({ strategy: 'preventive', foldsDone: 0, foldInFlight: false }));
      compactArgs.progress.foldStarted();
      expect(actor.compactionProgress()).toEqual(expect.objectContaining({ foldsDone: 0, foldInFlight: true }));
      compactArgs.observeWait!(summaryWait);
      expect(actor.providerWait()).toBe(summaryWait);
      expect(actor.compactionProgress()).toMatchObject({ foldsDone: 0, foldInFlight: true });
      compactArgs.observeWait!(null);
      expect(actor.providerWait()).toBeNull();
      expect(actor.compactionProgress()).toMatchObject({ foldsDone: 0, foldInFlight: true });
      compactArgs.progress.foldCompleted();
      expect(actor.compactionProgress()).toEqual(expect.objectContaining({ foldsDone: 1, foldInFlight: false }));
      release();
      await turn;
      expect(actor.compactionProgress()).toBeNull();
      expect(changes.mock.calls.filter(([change]) => change === 'wait-only')).toHaveLength(2);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('delivers publication uncertainty before any progress clear or later hint', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-compaction-progress-fatal-'));
    initProjectTree(root);
    const delivered = new Error('fatal delivered');
    try {
      const changes = jest.fn();
      const compactor: CompactorPort = { shouldCompact: () => true, compact: jest.fn<CompactorPort['compact']>(async (args) => { args.progress.foldStarted(); throw new PublicationOutcomeUnknownError(); }) };
      const provider = scriptedAdmissionProvider(async () => ({ result: { kind: 'message' as const, content: 'unused' }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion));
      const actor = new ConversationLLMActor({ purpose:{kind:'autonomous-card',cardId:'project'},gate:new RuntimeGate(),fatalPort: { publicationOutcomeUnknown(): never { throw delivered; } }, agentId: 'agent:planner:project', provider, conversations: { projectRoot: root }, runtimeProjectionChanged: changes, compactor, summarizerProvider: summarizer(async () => ({ result: { kind: 'message', content: 'summary' }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion)) });
      await expect(actor.turn(input(), undefined, terminalHandoff)).rejects.toBe(delivered);
      expect(actor.compactionProgress()).toEqual(expect.objectContaining({ foldsDone: 0, foldInFlight: true }));
      expect(changes).toHaveBeenCalledTimes(3); // arming, compaction start, fold start
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('clears only current progress on ordinary compaction failure and disposal', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-compaction-progress-clear-'));
    initProjectTree(root);
    try {
      const provider = scriptedAdmissionProvider(async () => ({ result: { kind: 'message' as const, content: 'unused' }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion));
      const failed = new Error('summary failed');
      const failingActor = new ConversationLLMActor({ purpose:{kind:'autonomous-card',cardId:'project'},gate:new RuntimeGate(),fatalPort: testApplicationFatalPort, agentId: 'agent:planner:project', provider, conversations: { projectRoot: root }, runtimeProjectionChanged() {}, compactor: { shouldCompact: () => true, compact: async (args) => { args.progress.foldStarted(); throw failed; } }, summarizerProvider: summarizer(async () => ({ result: { kind: 'message', content: 'summary' }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion)) });
      await expect(failingActor.turn(input(), undefined, terminalHandoff)).rejects.toBe(failed);
      expect(failingActor.compactionProgress()).toBeNull();

      let release!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      let markStarted!: (args: Parameters<CompactorPort['compact']>[0]) => void;
      const started = new Promise<Parameters<CompactorPort['compact']>[0]>((resolve) => { markStarted = resolve; });
      const observed: Array<['wait-only' | undefined, ProviderWait | null]> = [];
      const disposedActor = new ConversationLLMActor({ purpose:{kind:'autonomous-card',cardId:'project'},gate:new RuntimeGate(),fatalPort: testApplicationFatalPort, agentId: 'agent:planner:project', provider, conversations: { projectRoot: root }, runtimeProjectionChanged: change => { observed.push([change, disposedActor.providerWait()]); }, compactor: { shouldCompact: () => true, compact: async (args) => { args.progress.foldStarted(); args.observeWait!(summaryWait); markStarted(args); await held; args.observeWait!(null); return { kind: 'compacted', summaryRefusal: null, providerConversation: args.input.providerConversation, estimatedProviderMessageTokens: 0 }; } }, summarizerProvider: summarizer(async () => ({ result: { kind: 'message', content: 'summary' }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion)) });
      const turn = disposedActor.turn(input(), undefined, terminalHandoff);
      const args = await started;
      args.assertEvidenceOwner!();
      expect(disposedActor.compactionProgress()?.foldInFlight).toBe(true);
      expect(disposedActor.providerWait()).toBe(summaryWait);
      const reason = new Error('disposed');
      disposedActor.dispose(reason);
      expect(() => args.assertEvidenceOwner!()).toThrow();
      expect(disposedActor.compactionProgress()).toBeNull();
      expect(disposedActor.providerWait()).toBeNull();
      expect(observed.slice(-2)).toEqual([['wait-only', summaryWait], [undefined, null]]);
      const count = observed.length;
      args.observeWait!(summaryWait);
      release();
      await expect(turn).rejects.toBe(reason);
      await disposedActor.join();
      expect(observed).toHaveLength(count);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('preserves prepared compaction through a fresh tool-result continuation and rechecks refreshed context', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-tool-continuation-'));
    initProjectTree(root);
    try {
      const first = input();
      const prepared = first.preparedCompaction!;
      const checked: LlmInvocationInput[] = [];
      const compactor: CompactorPort = { shouldCompact: (value) => { checked.push(value); return false; }, compact: jest.fn() as never };
      let calls = 0;
      const providerInputs: LlmInvocationInput[] = [];
      const providerScript = async (value: LlmInvocationInput) => {
        providerInputs.push(value);
        if (++calls === 1) return { result: { kind: 'tool_calls' as const, tool_calls: [{ id: 'call-1', type: 'function' as const, function: { name: 'read', arguments: '{}' } }] }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion;
        return { result: { kind: 'message' as const, content: 'done' }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion;
      };
      const provider = scriptedAdmissionProvider(providerScript);
      const actor = new ConversationLLMActor({ purpose:{kind:'autonomous-card',cardId:'project'},gate:new RuntimeGate(),fatalPort: testApplicationFatalPort, agentId: 'agent:planner:project', provider, conversations: { projectRoot: root }, runtimeProjectionChanged() {}, compactor, summarizerProvider: summarizer(providerScript) });
      const tool = await actor.turn(first, undefined, terminalHandoff);
      if (tool.type !== 'tool_turn') throw new Error('Expected tool call.');
      await actor.appendToolWave([{slot:tool.slots[0]!,settlement:{ kind: 'executed', execution: { providerOutcome: toolSucceeded({ content: 'x'.repeat(4000) }), evidence: { kind: 'none' } } }}]);

      expect(checked).toHaveLength(2);
      expect(checked[0]!.preparedCompaction).toBe(prepared);
      expect(checked[1]!.preparedCompaction).toBe(prepared);
      expect(checked[1]!.systemPrompt).toBe(checked[0]!.systemPrompt);
      expect(checked[1]!.tools).toBe(checked[0]!.tools);
      expect(checked[1]!.inputId).not.toBe(checked[0]!.inputId);
      expect(checked[1]!.preparedContext).toBe(first.preparedContext);
      expect(checked[1]!.providerConversation.messages.length).toBeGreaterThan(checked[0]!.providerConversation.messages.length);
      expect(providerInputs[1]!.providerConversation).not.toBe(providerInputs[0]!.providerConversation);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('preserves prepared compaction through a fresh plain-text repair and rechecks refreshed context', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-plain-repair-'));
    initProjectTree(root);
    try {
      const first = input();
      const prepared = first.preparedCompaction!;
      const checked: LlmInvocationInput[] = [];
      const compactor: CompactorPort = { shouldCompact: (value) => { checked.push(value); return false; }, compact: jest.fn() as never };
      let calls = 0;
      const providerScript = async () => ({ result: { kind: 'message' as const, content: ++calls === 1 ? 'plain' : 'repaired' }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion);
      const provider = scriptedAdmissionProvider(providerScript);
      const actor = new ConversationLLMActor({ purpose:{kind:'autonomous-card',cardId:'project'},gate:new RuntimeGate(),fatalPort: testApplicationFatalPort, agentId: 'agent:planner:project', provider, conversations: { projectRoot: root }, runtimeProjectionChanged() {}, compactor, summarizerProvider: summarizer(providerScript) });
      await actor.turn(first, undefined, terminalHandoff);
      await actor.continueAfterPlainText([{ role: 'user', content: `repair ${'y'.repeat(4000)}` }], undefined, terminalHandoff);

      expect(checked).toHaveLength(2);
      expect(checked[0]!.preparedCompaction).toBe(prepared);
      expect(checked[1]!.preparedCompaction).toBe(prepared);
      expect(checked[1]!.systemPrompt).toBe(checked[0]!.systemPrompt);
      expect(checked[1]!.tools).toBe(checked[0]!.tools);
      expect(checked[1]!.inputId).not.toBe(checked[0]!.inputId);
      expect(checked[1]!.preparedContext).toBe(first.preparedContext);
      expect(checked[1]!.providerConversation.messages.length).toBeGreaterThan(checked[0]!.providerConversation.messages.length);
      expect(checked[1]!.providerConversation).not.toBe(checked[0]!.providerConversation);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('rejects invocation/source mismatch before compaction, append, or provider admission', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-owner-mismatch-'));
    initProjectTree(root);
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const compact = jest.fn<CompactorPort['compact']>();
      const providerCall = jest.fn(async (_input: LlmInvocationInput, _signal: AbortSignal) => new Promise<never>(() => undefined));
      const actor = new ConversationLLMActor({ purpose:{kind:'autonomous-card',cardId:'project'},gate:new RuntimeGate(),fatalPort: testApplicationFatalPort, agentId: 'agent:planner:project', provider: scriptedAdmissionProvider(providerCall), conversations: { projectRoot: root }, runtimeProjectionChanged() {}, compactor: { shouldCompact: () => true, compact }, summarizerProvider: { materializeImage: async () => { throw new Error('Unexpected image.'); }, candidate:{provider:'test',account:null,model:'test-model'},contextWindowTokens:100_000,maxOutputTokens:10_000,serializeSummaryRequest: () => { throw new Error('Unexpected summarizer request serialization in test.'); }, completeTurn: (input, _admitted, _publish, signal) => providerCall(input, signal), projectProviderExchange: jest.fn() } });
      const malformed = { ...input(), providerConversation: { sourceSessionId: 'agent:reviewer:project' as const, messages: [] } };

      await expect(actor.turn(malformed, undefined, terminalHandoff)).rejects.toThrow(/does not match provider conversation source session/);
      expect(compact).not.toHaveBeenCalled();
      expect(providerCall).not.toHaveBeenCalled();
      expect(readConversation(root, 'agent:planner:project').physicalRows).toEqual([]);
      expect(malformed.providerConversation.sourceSessionId).toBe('agent:reviewer:project');
    } finally { consoleError.mockRestore(); rmSync(root, { recursive: true, force: true }); }
  });

  it('rejects a compactor replacement with another source identity before turn-start append or provider use', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-hook-mismatch-'));
    initProjectTree(root);
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const compact = jest.fn<CompactorPort['compact']>(async () => ({ kind: 'compacted', summaryRefusal: null, providerConversation: { sourceSessionId: 'agent:reviewer:project', messages: [] }, compactionMessage: agentMessageSchema.parse({ id: 'compaction', session_id: 'agent:reviewer:project', role: 'system', kind: 'text', content: 'x', context_policy: { kind: 'content', storage: 'durable', replacement: { kind: 'retain' }, audience: 'primary_and_summarizer', evidence: { kind: 'none' }, compactable: true }, round_id: 'r-compacted-00000000000000000000000000000000', message_index: 0, block_index: 0, timestamp: '2026-07-16T00:00:00.000Z' }), estimatedProviderMessageTokens: 1 }));
      const providerCall = jest.fn(async (_input: LlmInvocationInput, _signal: AbortSignal) => new Promise<never>(() => undefined));
      const actor = new ConversationLLMActor({ purpose:{kind:'autonomous-card',cardId:'project'},gate:new RuntimeGate(),fatalPort: testApplicationFatalPort, agentId: 'agent:planner:project', provider: scriptedAdmissionProvider(providerCall), conversations: { projectRoot: root }, runtimeProjectionChanged() {}, compactor: { shouldCompact: () => true, compact }, summarizerProvider: { materializeImage: async () => { throw new Error('Unexpected image.'); }, candidate:{provider:'test',account:null,model:'test-model'},contextWindowTokens:100_000,maxOutputTokens:10_000,serializeSummaryRequest: () => { throw new Error('Unexpected summarizer request serialization in test.'); }, completeTurn: (input, _admitted, _publish, signal) => providerCall(input, signal), projectProviderExchange: jest.fn() } });
      await expect(actor.turn(input(), undefined, terminalHandoff)).rejects.toThrow(/Compaction changed provider conversation source session/);
      expect(providerCall).not.toHaveBeenCalled();
      expect(readConversation(root, 'agent:planner:project').physicalRows).toEqual([]);
    } finally { consoleError.mockRestore(); rmSync(root, { recursive: true, force: true }); }
  });

  it.each([
    ['an unclassified invariant failure', 1],
    ['an infrastructure provider failure', 2],
  ] as const)('rethrows %s unchanged from final-obstruction correction without later effects', async (label, expectedEvidenceCalls) => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-final-correction-owner-'));
    initProjectTree(root);
    try {
      appendCompactionRound(root);
      const conversation = readConversation(root, 'agent:planner:project');
      const preparedCompaction = prepareCompaction({ ...compactionConfig, trigger_fraction: 0.3, tail_fraction: 0.1 }, 'system', [], 8_000, 2_000);
      const invocation = {
        ...input(),
        providerConversation: providerConversationProjection(conversation, []),
        preparedCompaction,
        preparedContext: buildPreparedInvocationContext({ instructionText: 'system', terminalToolNames: [], compiledTools: [], stableBlocks: [], preparedCompaction }),
      };
      let failure!: Error;
      const serializeSummaryRequest = jest.fn(deterministicSummarySerialization);
      const completeTurn = jest.fn(async (request: LlmInvocationInput): Promise<ProviderTurnCompletion> => {
        const attempt = {
          source_input_id: request.inputId, attempt_index: 0, terminal_tool_fired: null,
          contract_id: 'test.v1', contract_name: 'test', transport: 'generic', provider: 'test', model: 'test-model',
          request_params: { endpoint: 'https://example.invalid', method: 'POST', stream: false, offered_tools_count: 0, temperature: 0, max_tokens: 2000 },
          started_at: '2026-08-10T00:00:00.000Z', completed_at: '2026-08-10T00:00:01.000Z',
        } as const;
        if (completeTurn.mock.calls.length === 1)
          return { result: { kind: 'message', content: 'S'.repeat(11_900) }, chatFinishControl: 'absent', provider_exchanges: [{ ...attempt, status: 'ok' }] };
        failure = label === 'an unclassified invariant failure'
          ? new Error('final correction invariant sentinel')
          : new ProviderTurnFailure({
              failure_phase: 'provider_attempt', candidate: { provider: 'test', account: null, model: 'test-model' },
              provider_exchanges: [{ ...attempt, status: 'error', error: { name: 'LlmRequestError', message: 'infrastructure sentinel' } }],
              originalFailure: new LlmRequestError({ kind: 'server_transient', provider: 'test', status: 503, message: 'infrastructure sentinel' }),
            });
        throw failure;
      });
      const projectProviderExchange = jest.fn();
      const foldStarted = jest.fn();
      const foldCompleted = jest.fn();
      const foldFailed = jest.fn();

      const rejection = await compact({ summaryRefusal: null,
        strategy: 'preventive',
        conversations: { projectRoot: root },
        input: invocation,
        summarizerProvider: { materializeImage: async () => { throw new Error('Unexpected image.'); }, candidate: { provider: 'test', account: null, model: 'test-model' }, contextWindowTokens: 100_000, maxOutputTokens: 10_000, serializeSummaryRequest, completeTurn, projectProviderExchange },
        signal: new AbortController().signal,
        progress: { foldStarted, foldCompleted, foldFailed },
      }).catch((error: unknown) => error);

      expect(rejection).toBe(failure);
      expect(rejection).not.toBeInstanceOf(CompactionSummaryConstructionError);
      expect(serializeSummaryRequest.mock.calls.filter(([request]) => request.systemPrompt.includes('6000 UTF-8 bytes'))).toHaveLength(1);
      expect(completeTurn).toHaveBeenCalledTimes(2);
      expect(projectProviderExchange).toHaveBeenCalledTimes(expectedEvidenceCalls);
      expect(foldStarted).toHaveBeenCalledTimes(2);
      expect(foldCompleted).toHaveBeenCalledTimes(1);
      expect(foldFailed).toHaveBeenCalledTimes(1);
      expect(readConversationCatalog(root, 'agent:planner:project').versions).toHaveLength(1);
      expect(readCurrentConversationSegment(root, 'agent:planner:project')!.entry.version).toBe(1);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('publishes local omission after first summary refusal with no corrective summary call', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-summary-policy-owner-'));
    initProjectTree(root);
    try {
      appendCompactionRound(root);
      const conversation = readConversation(root, 'agent:planner:project');
      const preparedCompaction = prepareCompaction({ ...compactionConfig, trigger_fraction: 0.3, tail_fraction: 0.1 }, 'system', [], 8_000, 2_000);
      const invocation = {
        ...input(),
        providerConversation: providerConversationProjection(conversation, []),
        preparedCompaction,
        preparedContext: buildPreparedInvocationContext({ instructionText: 'system', terminalToolNames: [], compiledTools: [], stableBlocks: [], preparedCompaction }),
      };
      const blocked = new SummaryPolicyRefusalError('00000000-0000-4000-8000-000000000099',
        new LlmRequestError({ kind: 'provider_protocol_error', provider: 'test', status: 200, message: 'raw flag', reason: 'prompt_policy_rejection' }));
      const completeTurn = jest.fn(async () => { throw blocked; });
      const serializeSummaryRequest = jest.fn(deterministicSummarySerialization);

      const rejection = await compact({ summaryRefusal: null,
        strategy: 'preventive',
        conversations: { projectRoot: root },
        input: invocation,
        summarizerProvider: { materializeImage: async () => { throw new Error('Unexpected image.'); }, candidate: { provider: 'test', account: null, model: 'test-model' }, contextWindowTokens: 100_000, maxOutputTokens: 10_000, serializeSummaryRequest, completeTurn, projectProviderExchange: jest.fn() },
        signal: new AbortController().signal,
        progress: { foldStarted: jest.fn(), foldCompleted: jest.fn(), foldFailed: jest.fn() },
      }).catch((error: unknown) => error);

      expect(rejection).toMatchObject({ kind: 'compacted', summaryRefusal: { summaryInputId: blocked.summaryInputId } });
      expect(completeTurn).toHaveBeenCalledTimes(1);
      expect(serializeSummaryRequest.mock.calls.filter(([request]) => request.systemPrompt.includes('6000 UTF-8 bytes'))).toHaveLength(0);
      expect(readConversationCatalog(root, 'agent:planner:project').versions).toHaveLength(2);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});

const terminalHandoff = (): void => undefined;

function input(): PreparedLlmInvocationInput {
  const preparedCompaction = prepareCompaction(compactionConfig, 'system', [], 8_000, 2_000);
  return { inputId: '00000000-0000-4000-8000-000000000001', agentId: 'agent:planner:project', agentName: 'planner', sessionId: 'agent:planner:project', systemPrompt: 'system', providerConversation: { sourceSessionId: 'agent:planner:project', messages: [] }, tools: [], compiledToolContracts: [], terminalToolNames: [], modelParams: { temperature: 0 }, preparedCompaction, preparedContext: buildPreparedInvocationContext({ instructionText: 'system', terminalToolNames: [], compiledTools: [], stableBlocks: [], preparedCompaction }), capabilityRequest: {},routePass:{kind:'ordinary',candidateChain:[{provider:'test',account:null,model:'test-model'}]} };
}

function summarizer(completeTurn: SummarizerProviderPort['completeTurn']): SummarizerProviderPort {
  return { materializeImage: async () => { throw new Error('Unexpected image.'); }, candidate:{provider:'test',account:null,model:'test-model'},contextWindowTokens:100_000,maxOutputTokens:10_000,serializeSummaryRequest: () => { throw new Error('Unexpected summarizer request serialization in test.'); }, completeTurn, projectProviderExchange: jest.fn() };
}

function appendCompactionRound(root: string): void {
  const sessionId = 'agent:planner:project' as const;
  const timestamp = '2026-09-11T00:00:00.000Z';
  appendConversationBatch({ projectRoot: root }, [
    { id: 'final-correction-activation', session_id: sessionId, role: 'system', kind: 'activity', context_policy: ACTIVITY_ROW_POLICY, content: JSON.stringify({ event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' }, agent_name: 'planner', card_id: 'project', input_id: '00000000-0000-4000-8000-000000000002', timestamp }), round_id: `r-pre-${'1'.repeat(32)}`, message_index: 0, block_index: 0, timestamp },
    { id: 'final-correction-source', session_id: sessionId, role: 'user', kind: 'text', context_policy: TEXT_ROW_POLICY, content: `FINAL-CORRECTION-SOURCE-${'x'.repeat(3_000)}`, round_id: `r-user-${'2'.repeat(32)}`, message_index: 1, block_index: 0, timestamp },
  ]);
}
