import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { cardConversationVersionFile, cardConversationVersionIndexFile, conversationPreviousIndexFile } from '../../src/persistence/layout.js';
import { conversationSegmentEnvelopeSchema, conversationVersionIndexSchema } from '../../src/persistence/canonical-conversation-artifacts.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, jest } from '@jest/globals';

import { appendConversationBatch, initializeConversation, readConversation, readConversationCatalog, readCurrentConversationSegment, readHistoricalConversationSegment } from '../../src/persistence/conversation-file.js';
import { compact as compactWithoutProgress, LOCAL_OMISSION_SUMMARY, prepareCompaction, type AutonomousCompactionPolicy, type CompactArgs, type CompactionResult } from '../../src/runtime/actors/compaction/compactor.js';
import { providerConversationProjection } from '../../src/runtime/actors/conversation-session.js';
import type { PreparedLlmInvocationInput } from '../../src/runtime/actors/llm-invocation.js';
import { buildPreparedInvocationContext } from '../../src/runtime/actors/context/context-blocks.js';
import { agentMessageSchema, ConversationSessionIdSchema, globalAgentSessionId, type AgentMessage, type CompactedHistory, type ConversationSessionId } from '../../src/schemas/index.js';
import { PublicationOutcomeUnknownError } from '../../src/contracts/index.js';
import { type SummaryRequestSerialization, type SummarizerProviderPort } from '../../src/runtime/actors/compaction/summarizer.js';
import { internalCompactionSummarySessionId } from '../../src/contracts/provider-exchange-log.js';
import { validateCompactedHistorySuccessor, type ValidatedConversation } from '../../src/contracts/conversation-validation.js';
import { publishFreshFile } from '../../src/persistence/replace-file.js';
import { publicationWitness, type PublicationFault } from '../helpers/segment-publication-io.js';
import { publishHeadFile } from '../../src/persistence/publish-head.js';
import { initProjectTree } from '../helpers/canonical-project.js';
import { ACTIVITY_ROW_POLICY, TEXT_ROW_POLICY, toolRowPolicies } from '../helpers/row-policy-fixtures.js';
import { deterministicSummarySerialization } from '../helpers/summary-serialization.js';
import { noCompactionProgress } from '../helpers/executing-llm-snapshot.js';
import { ProviderTurnFailure } from '../../src/contracts/index.js';
import { LlmRequestError, type LlmTransportFailure } from '../../src/contracts/llm-failure.js';

const compact = (args: Omit<CompactArgs, 'progress'>): Promise<CompactionResult> => compactWithoutProgress({ ...args, progress: noCompactionProgress });

const SESSION: ConversationSessionId = 'agent:planner:project';
const CANDIDATE = { provider: 'test', account: null, model: 'test' } as const;
const POLICY: AutonomousCompactionPolicy = { context_utilization_fraction: 0.8, trigger_fraction: 0.8, tail_fraction: 0.25, snap: 'compact_straddler' };
const BIG = 'x'.repeat(12_000);

type SummaryCall = { sessionId: string; systemPrompt: string; contents: string[] };

function summaryExchange(inputId: string) {
  return {
    contract_id: 'summary', contract_name: 'summary', transport: 'generic',
    provider: CANDIDATE.provider, model: CANDIDATE.model, source_input_id: inputId,
    attempt_index: 0, request_params: {}, terminal_tool_fired: null,
    started_at: '2026-07-17T00:00:00.000Z', completed_at: '2026-07-17T00:00:00.001Z',
  } as const;
}

function summarizer(args: { calls: SummaryCall[]; summaryOf: (call: SummaryCall) => string }): SummarizerProviderPort {
  return {
    candidate: CANDIDATE,
    contextWindowTokens: 100_000,
    maxOutputTokens: 10_000,
    materializeImage: async () => { throw new Error('Unexpected image materialization.'); },
    serializeSummaryRequest: deterministicSummarySerialization,
    completeTurn: async (input) => {
      const call: SummaryCall = { sessionId: input.sessionId, systemPrompt: input.systemPrompt, contents: input.providerConversation.messages.map((row) => row.content) };
      args.calls.push(call);
      return { result: { kind: 'message' as const, content: args.summaryOf(call) }, provider_exchanges: [{ ...summaryExchange(input.inputId), status: 'ok' }], chatFinishControl: 'absent' };
    },
    projectProviderExchange: jest.fn(),
  };
}

const constantSummary = (text: string) => (): string => text;

function invocation(conversation: ValidatedConversation, overrides: Partial<PreparedLlmInvocationInput> = {}): PreparedLlmInvocationInput {
  const preparedCompaction = prepareCompaction(POLICY, 'system', [], 8_000, 2_000);
  return {
    inputId: '00000000-0000-4000-8000-000000000001',
    agentId: SESSION,
    agentName: 'planner',
    sessionId: SESSION,
    systemPrompt: 'system',
    providerConversation: providerConversationProjection(conversation, []),
    tools: [],
    compiledToolContracts: [],
    terminalToolNames: [],
    modelParams: { temperature: 0 },
    preparedCompaction,
    preparedContext: buildPreparedInvocationContext({ instructionText: 'system', terminalToolNames: [], compiledTools: [], stableBlocks: [], preparedCompaction }),
    capabilityRequest: {},
    routePass: { kind: 'ordinary', candidateChain: [CANDIDATE] },
    ...overrides,
  };
}

async function compactOnce(root: string, strategy: 'preventive' | 'authoritative_context_recovery' | 'local_exact_admission', provider: SummarizerProviderPort, conversation: ValidatedConversation, publication?: Parameters<typeof compact>[0]['publication']) {
  return compact({ summaryRefusal: null, strategy, conversations: { projectRoot: root }, input: invocation(conversation), summarizerProvider: provider, signal: new AbortController().signal, publication });
}

function activation(ordinal: number, sessionId: ConversationSessionId = SESSION): AgentMessage {
  const inputId = `00000000-0000-4000-8000-${String(ordinal).padStart(12, '0')}`;
  const timestamp = `2026-08-18T00:${String(ordinal).padStart(2, '0')}:00.000Z`;
  return {
    id: `activation-${ordinal}`,
    session_id: sessionId,
    role: 'system',
    kind: 'activity',
    context_policy: ACTIVITY_ROW_POLICY,
    content: JSON.stringify(sessionId === SESSION
      ? { event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' }, agent_name: 'planner', card_id: 'project', input_id: inputId, timestamp }
      : { event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' }, agent_name: 'compaction-summarizer', input_id: inputId, timestamp }),
    round_id: `r-pre-${String(ordinal).padStart(32, '0')}`,
    message_index: 0,
    block_index: 0,
    timestamp,
  } as AgentMessage;
}

function text(id: string, content: string, sessionId: ConversationSessionId = SESSION): AgentMessage {
  return {
    id,
    session_id: sessionId,
    role: 'user',
    kind: 'text',
    context_policy: TEXT_ROW_POLICY,
    content,
    round_id: `r-user-${'2'.repeat(32)}`,
    message_index: 1,
    block_index: 0,
    timestamp: '2026-08-18T00:00:01.000Z',
  } as AgentMessage;
}
function protectedText(id: string, content: string, key?: string): AgentMessage { const message = text(id, content); return { ...message, context_policy: { ...TEXT_ROW_POLICY, compactable: false, ...(key === undefined ? {} : { compaction_key: key }) } } as AgentMessage; }

function settledBundle(inputId: string, callId: string, body: string, sessionId: ConversationSessionId = SESSION): AgentMessage[] {
  const result = JSON.stringify({ success: true, data: { content: body } });
  const policies = toolRowPolicies({ content: result });
  return [
    { id: `${inputId}:tool-call:${callId}`, session_id: sessionId, role: 'assistant', kind: 'tool_call', tool: 'read', tool_call_id: callId, content: JSON.stringify({ role: 'assistant', tool_calls: [{ id: callId, type: 'function', function: { name: 'read', arguments: '{}' } }] }), context_policy: policies.call, round_id: `r-assistant-${'3'.repeat(32)}`, message_index: 2, block_index: 0, timestamp: '2026-08-18T00:00:02.000Z' } as AgentMessage,
    { id: `${inputId}:tool-result:${callId}`, session_id: sessionId, role: 'tool', kind: 'tool_result', tool: 'read', tool_call_id: callId, content: result, context_policy: policies.result, round_id: `r-assistant-${'3'.repeat(32)}`, message_index: 3, block_index: 0, timestamp: '2026-08-18T00:00:03.000Z' } as AgentMessage,
  ];
}

function unmatchedCall(inputId: string, callId: string): AgentMessage {
  const policies = toolRowPolicies({ content: JSON.stringify({ role: 'assistant', tool_calls: [{ id: callId, type: 'function', function: { name: 'read', arguments: '{}' } }] }) });
  return { id: `${inputId}:tool-call:${callId}`, session_id: SESSION, role: 'assistant', kind: 'tool_call', tool: 'read', tool_call_id: callId, content: JSON.stringify({ role: 'assistant', tool_calls: [{ id: callId, type: 'function', function: { name: 'read', arguments: '{}' } }] }), context_policy: policies.call, round_id: `r-assistant-${'6'.repeat(32)}`, message_index: 4, block_index: 0, timestamp: '2026-08-18T00:00:07.000Z' } as AgentMessage;
}

describe('compaction fallback, successor identity, and internal summary identity', () => {
  it('roundtrips distinct expanded/literal keys and anonymous provenance through repeated real compaction', async () => {
    const root = mkdtempSync(join(tmpdir(), 'literal-compaction-')); initProjectTree(root);
    const prior = process.env.POLICY_KEY;
    try {
      process.env.POLICY_KEY = 'expanded-name';
      appendConversationBatch({ projectRoot: root }, [activation(1), protectedText('expanded', 'old expanded instruction', 'expanded-name'), protectedText('literal-old', 'old literal instruction', '${POLICY_KEY}'), protectedText('anonymous', 'anonymous instruction'), text('t1', BIG), activation(2), text('t2', BIG), activation(3), text('t3', BIG)]);
      expect((await compactOnce(root, 'preventive', summarizer({ calls: [], summaryOf: constantSummary('summary') }), readConversation(root, SESSION))).kind).toBe('compacted');
      const inherited = readConversation(root, SESSION).effectiveCompactedHistory!.protectedPrompts;
      expect(inherited.map(row => row.message.id)).toEqual(['expanded', 'literal-old', 'anonymous']);
      delete process.env.POLICY_KEY;
      appendConversationBatch({ projectRoot: root }, [activation(4), protectedText('literal-new', 'new literal instruction', '${POLICY_KEY}'), text('t4', BIG), activation(5), text('t5', BIG), activation(6), text('t6', BIG)]);
      expect((await compactOnce(root, 'preventive', summarizer({ calls: [], summaryOf: constantSummary('summary two') }), readConversation(root, SESSION))).kind).toBe('compacted');
      const retained = readConversation(root, SESSION).effectiveCompactedHistory!.protectedPrompts;
      expect(retained.map(row => row.message.id)).toEqual(['expanded', 'anonymous', 'literal-new']);
      expect(retained[0]).toEqual(inherited[0]);
      expect(retained[1]).toEqual(inherited[2]);
      expect(retained[2]!.message.context_policy).toMatchObject({ compaction_key: '${POLICY_KEY}' });
      expect(retained[2]!.source).toMatchObject({ segmentVersion: 2 });
    } finally {
      if (prior === undefined) delete process.env.POLICY_KEY; else process.env.POLICY_KEY = prior;
      rmSync(root, { recursive: true, force: true });
    }
  });
  it('freshly rejects a complete invalid result in indexed old history even before valid later rows', async () => {
    const root = mkdtempSync(join(tmpdir(), 'compaction-result-history-')); initProjectTree(root);
    try {
      const bundle = settledBundle('00000000-0000-4000-8000-000000000001', 'historical', 'old result').map(row => agentMessageSchema.parse(row));
      appendConversationBatch({ projectRoot: root }, [activation(1), ...bundle, text('t1', BIG), activation(2), text('t2', BIG), activation(3), text('t3', BIG)]);
      const old = readCurrentConversationSegment(root, SESSION)!;
      await compactOnce(root, 'preventive', summarizer({ calls: [], summaryOf: constantSummary('summary') }), old.conversation);
      expect(readHistoricalConversationSegment(root, SESSION, 1).rows).toEqual(old.rows);
      const current = readCurrentConversationSegment(root, SESSION)!;
      expect(current.entry.version).toBe(2);
      const path = cardConversationVersionFile(root, 'project', 'planner', old.entry.filename);
      const envelopes = readFileSync(path, 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
      const result = envelopes.flatMap(envelope => envelope.rows).find((row: AgentMessage) => row.kind === 'tool_result');
      result.content = '{"success":true,"content":[]}';
      result.context_policy = toolRowPolicies({ content: result.content }).result;
      expect(agentMessageSchema.parse(result).content).toBe(result.content);
      const complete = `${envelopes.map(envelope => JSON.stringify(envelope)).join('\n')}\n`;
      const indexPath = cardConversationVersionIndexFile(root, 'project', 'planner');
      const indexBefore = readFileSync(indexPath);
      for (const suffix of ['', '{torn']) {
        writeFileSync(path, complete + suffix);
        const before = readFileSync(path);
        expect(() => readHistoricalConversationSegment(root, SESSION, 1)).toThrow();
        expect(readFileSync(path)).toEqual(before);
        expect(readFileSync(indexPath)).toEqual(indexBefore);
        // Unconsumed predecessors do not invalidate the independently valid current selection.
        expect(readCurrentConversationSegment(root, SESSION)!.rows).toEqual(current.rows);
      }
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
  it.each([9, 11, 13, 14, 15, 16].flatMap(version => (['envelope', 'genesis'] as const).map(part => ({ version, part }))))('strict historical consumer rejects format $version $part beneath a current format 17 index without rewriting bytes', async ({ version, part }) => {
    const root = mkdtempSync(join(tmpdir(), 'compaction-old-history-')); initProjectTree(root);
    try {
      appendConversationBatch({ projectRoot: root }, [activation(1), text('t1', BIG), activation(2), text('t2', BIG), activation(3), text('t3', BIG)]);
      const old = readCurrentConversationSegment(root, SESSION)!;
      await compactOnce(root, 'preventive', summarizer({ calls: [], summaryOf: constantSummary('summary') }), old.conversation);
      expect(readHistoricalConversationSegment(root, SESSION, 1).rows).toEqual(old.rows);
      const path = cardConversationVersionFile(root, 'project', 'planner', old.entry.filename);
      const envelopes = readFileSync(path, 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
      if (part === 'envelope') envelopes[0].version = version;
      else envelopes[0].rows[0].format_version = version;
      writeFileSync(path, envelopes.map(envelope => JSON.stringify(envelope)).join('\n') + '\n');
      const before = readFileSync(path);
      expect(readCurrentConversationSegment(root, SESSION)!.index.format_version).toBe(17);
      expect(() => readHistoricalConversationSegment(root, SESSION, 1)).toThrow();
      expect(readFileSync(path)).toEqual(before);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it.each(['endpoint', 'correction'] as const)('forbids retained and local fallback for infrastructure/protocol failures at %s', async stage => {
    for (const kind of ['server_transient', 'auth_permanent', 'rate_limit', 'parse_error', 'unknown', 'provider_protocol_error'] as const) {
      const root = mkdtempSync(join(tmpdir(), 'compaction-narrow-taxonomy-')); initProjectTree(root);
      try {
        appendConversationBatch({ projectRoot: root }, [activation(1), text('t1', BIG), activation(2), text('t2', BIG), activation(3), text('t3', BIG)]);
        let failure: ProviderTurnFailure;
        const completeTurn = jest.fn<SummarizerProviderPort['completeTurn']>(async input => {
          if (completeTurn.mock.calls.length === (stage === 'endpoint' ? 2 : 3)) {
            failure = summaryProviderFailure(kind, input.inputId);
            throw failure;
          }
          return { result: { kind: 'message', content: 'S'.repeat(stage === 'endpoint' ? 6_000 : 40_000) }, provider_exchanges: [], chatFinishControl: 'absent' };
        });
        const preparedCompaction = prepareCompaction({ ...POLICY, trigger_fraction: 0.3, tail_fraction: 0.1 }, 'system', [], 8_000, 2_000);
        const preparedContext = buildPreparedInvocationContext({ instructionText: 'system', terminalToolNames: [], compiledTools: [], stableBlocks: [], preparedCompaction });
        const rejection = await compact({ summaryRefusal: null, strategy: 'preventive', conversations: { projectRoot: root }, input: invocation(readConversation(root, SESSION), { preparedCompaction, preparedContext }), summarizerProvider: { ...summarizer({ calls: [], summaryOf: constantSummary('unused') }), completeTurn }, signal: new AbortController().signal }).catch(error => error);
        expect(rejection).toBe(failure!);
        expect(completeTurn).toHaveBeenCalledTimes(stage === 'endpoint' ? 2 : 3);
        expect(readConversationCatalog(root, SESSION).versions).toHaveLength(1);
      } finally { rmSync(root, { recursive: true, force: true }); }
    }
  });

  it.each(['endpoint', 'correction'] as const)('evidence publisher typed capacity/refusal errors cannot authorize fallback at %s', async stage => {
    for (const kind of ['input_context_exhausted', 'content_policy'] as const) {
      const root = mkdtempSync(join(tmpdir(), 'compaction-evidence-owner-')); initProjectTree(root);
      try {
        appendConversationBatch({ projectRoot: root }, [activation(1), text('t1', BIG), activation(2), text('t2', BIG), activation(3), text('t3', BIG)]);
        const completeTurn = jest.fn<SummarizerProviderPort['completeTurn']>(async input => ({ result: { kind: 'message', content: 'S'.repeat(stage === 'endpoint' ? 6_000 : 40_000) }, provider_exchanges: [{ ...summaryExchange(input.inputId), status: 'ok' }], chatFinishControl: 'absent' }));
        let misleading: ProviderTurnFailure;
        const projectProviderExchange = jest.fn<SummarizerProviderPort['projectProviderExchange']>((_source, _purpose, inputId) => {
          if (projectProviderExchange.mock.calls.length === (stage === 'endpoint' ? 2 : 3)) {
            misleading = summaryProviderFailure(kind, inputId);
            throw misleading;
          }
        });
        const preparedCompaction = prepareCompaction({ ...POLICY, trigger_fraction: 0.3, tail_fraction: 0.1 }, 'system', [], 8_000, 2_000);
        const preparedContext = buildPreparedInvocationContext({ instructionText: 'system', terminalToolNames: [], compiledTools: [], stableBlocks: [], preparedCompaction });
        const rejection = await compact({ summaryRefusal: null, strategy: 'preventive', conversations: { projectRoot: root }, input: invocation(readConversation(root, SESSION), { preparedCompaction, preparedContext }), summarizerProvider: { ...summarizer({ calls: [], summaryOf: constantSummary('unused') }), completeTurn, projectProviderExchange }, signal: new AbortController().signal }).catch(error => error);
        expect(rejection.name).toBe('SummaryEvidencePublicationError');
        expect(rejection.cause).toBe(misleading!);
        expect(completeTurn).toHaveBeenCalledTimes(stage === 'endpoint' ? 2 : 3);
        expect(projectProviderExchange).toHaveBeenCalledTimes(stage === 'endpoint' ? 2 : 3);
        expect(readConversationCatalog(root, SESSION).versions).toHaveLength(1);
      } finally { rmSync(root, { recursive: true, force: true }); }
    }
  });

  it('refusal during final correction publishes local omission and makes no fourth summary call', async () => {
    const root = mkdtempSync(join(tmpdir(), 'compaction-correction-refusal-')); initProjectTree(root);
    try {
      appendConversationBatch({ projectRoot: root }, [activation(1), text('t1', BIG), activation(2), text('t2', BIG), activation(3), text('t3', BIG)]);
      const completeTurn = jest.fn<SummarizerProviderPort['completeTurn']>(async input => {
        if (completeTurn.mock.calls.length === 3) throw summaryProviderFailure('content_policy', input.inputId);
        return { result: { kind: 'message', content: 'S'.repeat(40_000) }, provider_exchanges: [], chatFinishControl: 'absent' };
      });
      await expect(compactOnce(root, 'preventive', { ...summarizer({ calls: [], summaryOf: constantSummary('unused') }), completeTurn }, readConversation(root, SESSION))).resolves.toMatchObject({ kind: 'compacted', summaryRefusal: { summaryInputId: expect.any(String) } });
      expect(completeTurn).toHaveBeenCalledTimes(3);
      expect(readConversation(root, SESSION).effectiveCompactedHistory!.summaryText).toBe(LOCAL_OMISSION_SUMMARY);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it.each([11, 13, 14, 15, 16].flatMap(version => (['index', 'envelope', 'compacted-genesis'] as const).map(part => ({ version, part }))))('rejects old format $version at the exact current compacted $part consumer without changing bytes', async ({ part, version }) => {
    const root = mkdtempSync(join(tmpdir(), 'compaction-old-format-')); initProjectTree(root);
    try {
      appendConversationBatch({ projectRoot: root }, [activation(1), text('t1', BIG), activation(2), text('t2', BIG), activation(3), text('t3', BIG)]);
      await compactOnce(root, 'preventive', summarizer({ calls: [], summaryOf: constantSummary('summary') }), readConversation(root, SESSION));
      const current = readCurrentConversationSegment(root, SESSION)!;
      expect(current.genesis.kind).toBe('compacted_segment_genesis');
      const indexPath = cardConversationVersionIndexFile(root, 'project', 'planner');
      const segmentPath = cardConversationVersionFile(root, 'project', 'planner', current.entry.filename);
      const path = part === 'index' ? indexPath : segmentPath;
      if (part === 'index') writeFileSync(path, JSON.stringify({ ...current.index, format_version: version }) + '\n');
      else {
        const envelopes = readFileSync(path, 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
        if (part === 'envelope') envelopes[0].version = version;
        else envelopes[0].rows[0].format_version = version;
        writeFileSync(path, envelopes.map(envelope => JSON.stringify(envelope)).join('\n') + '\n');
      }
      const before = readFileSync(path); const indexBefore = readFileSync(indexPath);
      expect(() => readCurrentConversationSegment(root, SESSION)).toThrow();
      expect(readFileSync(path)).toEqual(before); expect(readFileSync(indexPath)).toEqual(indexBefore);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('uses strict format 17 and rejects old/mixed formats and prospectively mutated protected rows and coordinates', async () => {
    const root = mkdtempSync(join(tmpdir(), 'compaction-protected-derivation-')); initProjectTree(root);
    try {
      appendConversationBatch({ projectRoot: root }, [activation(1), protectedText('protected-source', 'EXACT SOURCE INSTRUCTION', 'workflow.rule'), text('t1', BIG), activation(2), text('t2', BIG), activation(3), text('t3', BIG)]);
      const source = readConversation(root, SESSION);
      const result = await compactOnce(root, 'preventive', summarizer({ calls: [], summaryOf: constantSummary('summary') }), source);
      expect(result.kind).toBe('compacted');
      const segment = readCurrentConversationSegment(root, SESSION)!;
      if (segment.genesis.kind !== 'compacted_segment_genesis') throw new Error('expected compacted genesis');
      const history = segment.genesis.compaction;
      expect(segment.index.format_version).toBe(17);
      expect(segment.genesis.format_version).toBe(17);
      const first = segment.index.versions[0]!;
      const thirdFilename = segment.entry.filename.replace(/^2-/, '3-');
      expect(conversationVersionIndexSchema.safeParse({
        ...segment.index,
        versions: [first, { ...segment.entry, filename: first.filename }],
        current_filename: first.filename,
      }).success).toBe(false);
      expect(conversationVersionIndexSchema.safeParse({
        ...segment.index,
        versions: [first, { ...segment.entry, version: 3, filename: thirdFilename }],
        current_version: 3,
        current_filename: thirdFilename,
      }).success).toBe(false);
      expect(conversationVersionIndexSchema.safeParse({ ...segment.index, current_version: first.version }).success).toBe(false);
      expect(conversationVersionIndexSchema.safeParse({ ...segment.index, current_filename: first.filename }).success).toBe(false);
      const envelope = JSON.parse(readFileSync(cardConversationVersionFile(root, 'project', 'planner', segment.entry.filename), 'utf8'));
      expect(envelope.version).toBe(17);
      expect(conversationVersionIndexSchema.safeParse({ ...segment.index, format_version: 13 }).success).toBe(false);
      expect(conversationSegmentEnvelopeSchema.safeParse({ ...envelope, version: 13 }).success).toBe(false);
      expect(conversationSegmentEnvelopeSchema.safeParse({ ...envelope, rows: [{ ...segment.genesis, format_version: 13 }, ...segment.rows] }).success).toBe(false);
      expect(conversationVersionIndexSchema.safeParse({ ...segment.index, format_version: 11 }).success).toBe(false);
      expect(conversationSegmentEnvelopeSchema.safeParse({ ...envelope, version: 11 }).success).toBe(false);
      expect(conversationSegmentEnvelopeSchema.safeParse({ ...envelope, rows: [{ ...segment.genesis, format_version: 11 }, ...segment.rows] }).success).toBe(false);
      expect(conversationVersionIndexSchema.safeParse({ ...segment.index, format_version: 9 }).success).toBe(false);
      expect(conversationSegmentEnvelopeSchema.safeParse({ ...envelope, version: 9 }).success).toBe(false);
      expect(conversationSegmentEnvelopeSchema.safeParse({ ...envelope, rows: [{ ...segment.genesis, format_version: 9 }, ...segment.rows] }).success).toBe(false);
      expect(conversationVersionIndexSchema.safeParse({ ...segment.index, format_version: 8 }).success).toBe(false);
      expect(conversationSegmentEnvelopeSchema.safeParse({ ...envelope, version: 8 }).success).toBe(false);
      expect(conversationVersionIndexSchema.safeParse({ ...segment.index, format_version: 6 }).success).toBe(false);
      expect(conversationSegmentEnvelopeSchema.safeParse({ ...envelope, version: 6 }).success).toBe(false);
      expect(conversationSegmentEnvelopeSchema.safeParse({ ...envelope, rows: [{ ...segment.genesis, format_version: 6 }, ...segment.rows] }).success).toBe(false);
      expect(conversationVersionIndexSchema.safeParse({ ...segment.index, format_version: 3 }).success).toBe(false);
      expect(conversationSegmentEnvelopeSchema.safeParse({ ...envelope, version: 3 }).success).toBe(false);
      expect(conversationSegmentEnvelopeSchema.safeParse({ ...envelope, rows: [{ ...segment.genesis, format_version: 3 }, ...segment.rows] }).success).toBe(false);
      expect(conversationVersionIndexSchema.safeParse({ ...segment.index, format_version: 5 }).success).toBe(false);
      expect(conversationSegmentEnvelopeSchema.safeParse({ ...envelope, version: 5 }).success).toBe(false);
      expect(conversationSegmentEnvelopeSchema.safeParse({ ...envelope, rows: [{ ...segment.genesis, format_version: 5 }, ...segment.rows] }).success).toBe(false);
      for (const field of ['source_sha256', 'compaction_payload_sha256', 'continuation_sha256', 'retained_rows_sha256']) {
        expect(conversationVersionIndexSchema.safeParse({ ...segment.index, versions: segment.index.versions.map(entry => entry.version === segment.entry.version ? { ...entry, genesis: { ...entry.genesis, [field]: '0'.repeat(64) } } : entry) }).success).toBe(false);
      }
      expect(conversationSegmentEnvelopeSchema.safeParse({ ...envelope, rows: [{ ...segment.genesis, retained_rows: {} }, ...segment.rows] }).success).toBe(false);
      expect(conversationSegmentEnvelopeSchema.safeParse({ ...envelope, rows: [{ ...segment.genesis, source: { ...segment.genesis.source, sha256: '0'.repeat(64) } }, ...segment.rows] }).success).toBe(false);
      expect(readConversation(root, SESSION).effectiveCompactedHistory).toEqual(history);
      expect(history.protectedPrompts).toHaveLength(1);
      const cutoffId = segment.genesis.source.covered_through_message_id;
      const cutoff = source.sourceRows.findIndex(({ id }) => id === cutoffId) + 1;
      const validate = (successor: CompactedHistory) => validateCompactedHistorySuccessor({ source, sourceVersion: 1, successor, coveredRows: source.sourceRows.slice(0, cutoff) });
      expect(() => validate(history)).not.toThrow();

      const changedMessage = [{ ...history.protectedPrompts[0]!, message: { ...history.protectedPrompts[0]!.message, content: 'MUTATED INSTRUCTION' } }];
      expect(() => validate({ ...history, protectedPrompts: changedMessage })).toThrow(/do not exactly derive/);
      const original = history.protectedPrompts[0]!;
      const policy = original.message.context_policy;
      if (policy.kind !== 'content') throw new Error('Expected protected content');
      expect(policy).not.toHaveProperty('show_once');
      const marked = { ...original, message: { ...original.message, context_policy: { ...policy, show_once: [{ start: 0, end: 5 }] } } };
      expect(() => validate({ ...history, protectedPrompts: [marked] })).toThrow(/do not exactly derive/);
      const malformed = structuredClone(envelope);
      malformed.rows[0].compaction.protectedPrompts[0].message.context_policy.show_once = [{ start: 0, end: 100 }];
      expect(conversationSegmentEnvelopeSchema.safeParse(malformed).success).toBe(false);
      const changedCoordinate = [{ ...history.protectedPrompts[0]!, source: { ...history.protectedPrompts[0]!.source, rowIndex: history.protectedPrompts[0]!.source.rowIndex + 1 } }];
      expect(() => validate({ ...history, protectedPrompts: changedCoordinate })).toThrow(/do not exactly derive/);
      expect(() => validate({ ...history, protectedPrompts: [] })).toThrow(/do not exactly derive/);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('advances past a nonreducing preferred prefix including header overhead while retaining the final unmatched call', async () => {
    const root = mkdtempSync(join(tmpdir(), 'compaction-fallback-open-'));
    initProjectTree(root);
    try {
      const bundle = settledBundle('00000000-0000-4000-8000-000000000003', 'call-3', 'OPEN-BODY'.concat('-open'.repeat(2000)));
      appendConversationBatch({ projectRoot: root }, [
        activation(1), text('t1', 'small-one'),
        activation(2), text('t2', 'small-two'),
        activation(3), text('t3', 'small-three'), ...bundle, unmatchedCall('00000000-0000-4000-8000-000000000004', 'call-unmatched'),
      ]);
      const calls: SummaryCall[] = [];
      const result = await compactOnce(root, 'authoritative_context_recovery', summarizer({ calls, summaryOf: constantSummary('covered summary') }), readConversation(root, SESSION));
      expect(result.kind).toBe('compacted');
      const segment = readCurrentConversationSegment(root, SESSION)!;
      expect(segment.genesis.kind).toBe('compacted_segment_genesis');
      // The tiny preferred prefix no longer pays for the truthful summary header.
      // Ordinary authoritative fallback covers the entire settled bundle, never half of it.
      expect(segment.rows.map((row) => row.id)).toEqual([unmatchedCall('00000000-0000-4000-8000-000000000004', 'call-unmatched').id]);
      expect(segment.genesis.kind === 'compacted_segment_genesis' && segment.genesis.continuation.kind).toBe('inherited_open_round');
      expect(segment.conversation.rounds.at(-1)!.state).toBe('open');
      expect(segment.entry.genesis).toMatchObject({ covered_through_message_id: bundle.at(-1)!.id });
      expect(calls).toHaveLength(2);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('local exact admission uses refined packing to reach the furthest qualifying endpoint', async () => {
    const root = mkdtempSync(join(tmpdir(), 'compaction-local-exact-smallest-'));
    initProjectTree(root);
    try {
      const LOCAL_BIG = 'x'.repeat(9000);
      appendConversationBatch({ projectRoot: root }, [activation(1), text('t1', `${LOCAL_BIG}T1-PLAIN`), activation(2), text('t2', `${LOCAL_BIG}T2-EXPLODE`), activation(3), text('t3', `${LOCAL_BIG}T3-PLAIN`)]);
      const calls: SummaryCall[] = [];
      const conversation = readConversation(root, SESSION);
      const localPolicy = { ...POLICY, tail_fraction: 0.25 };
      const preparedCompaction = prepareCompaction(localPolicy, 'system', [], 8_000, 2_000);
      const result = compact({ summaryRefusal: null, strategy: 'local_exact_admission', conversations: { projectRoot: root }, input: invocation(conversation, {
        preparedCompaction,
        preparedContext: buildPreparedInvocationContext({ instructionText: 'system', terminalToolNames: [], compiledTools: [], stableBlocks: [], preparedCompaction }),
      }), summarizerProvider: summarizer({
        calls,
        summaryOf: (call) => (call.contents.some((content) => content.includes('T3-PLAIN')) ? '   ' : 'Q'.repeat(200)),
      }), signal: new AbortController().signal });
      await expect(result).resolves.toMatchObject({ kind: 'compacted' });
      expect(readConversationCatalog(root, SESSION).versions).toHaveLength(2);
      expect(readCurrentConversationSegment(root, SESSION)!.entry.genesis).toMatchObject({ covered_through_message_id: 'activation-3' });
      const rawInputs = calls.flatMap((call) => call.contents);
      expect(rawInputs.filter((content) => content.includes('T1-PLAIN'))).toHaveLength(1);
      expect(rawInputs.filter((content) => content.includes('T2-EXPLODE'))).toHaveLength(1);
      expect(rawInputs.filter((content) => content.includes('T3-PLAIN'))).toHaveLength(2);
    } finally { rmSync(root, { recursive: true, force: true }); }

    const rootFurthest = mkdtempSync(join(tmpdir(), 'compaction-local-exact-furthest-'));
    initProjectTree(rootFurthest);
    try {
      const LOCAL_BIG = 'x'.repeat(9000);
      appendConversationBatch({ projectRoot: rootFurthest }, [activation(1), text('t1', `${LOCAL_BIG}T1-PLAIN`), activation(2), text('t2', `${LOCAL_BIG}T2-EXPLODE`), activation(3), text('t3', `${LOCAL_BIG}T3-PLAIN`)]);
      const furthestCalls: SummaryCall[] = [];
      const result = await compactOnce(rootFurthest, 'local_exact_admission', summarizer({ calls: furthestCalls, summaryOf: constantSummary('Q'.repeat(200)) }), readConversation(rootFurthest, SESSION));
      if (result.kind !== 'compacted') throw new Error('expected compacted');
      const segment = readCurrentConversationSegment(rootFurthest, SESSION)!;
      expect(segment.entry.genesis).toMatchObject({ covered_through_message_id: 't3' });
      expect(segment.rows).toEqual([]);
      expect(furthestCalls.flatMap((call) => call.contents).filter((content) => content.includes('T2-EXPLODE'))).toHaveLength(1);
    } finally { rmSync(rootFurthest, { recursive: true, force: true }); }
  });

  it.each([
    [11_900, 'The conversation did not shrink.'],
    [40_000, 'The conversation is still over budget.'],
  ] satisfies Array<[number, string]>)('uses local omission only after both ordinary endpoints and correction fail qualification (%i bytes)', async (bytes, cue) => {
    const root = mkdtempSync(join(tmpdir(), 'compaction-selected-endpoints-'));
    initProjectTree(root);
    try {
      appendConversationBatch({ projectRoot: root }, [
        activation(1), text('t1', 'ROW-ONE'.concat('x'.repeat(3000))),
        activation(2), text('t2', 'ROW-TWO'.concat('x'.repeat(3000))),
        activation(3), text('t3', 'ROW-THREE'.concat('x'.repeat(3000))),
      ]);
      const conversation = readConversation(root, SESSION);
      const restrictivePolicy: AutonomousCompactionPolicy = {
        context_utilization_fraction: 0.8, trigger_fraction: 0.3,
        tail_fraction: 0.1,
        snap: 'compact_straddler',
      };
      const preparedCompaction = prepareCompaction(restrictivePolicy, 'system', [], 8_000, 2_000);
      const input = invocation(conversation, {
        preparedCompaction,
        preparedContext: buildPreparedInvocationContext({ instructionText: 'system', terminalToolNames: [], compiledTools: [], stableBlocks: [], preparedCompaction }),
      });
      const calls: SummaryCall[] = [];
      await expect(compact({ summaryRefusal: null,
        strategy: 'preventive', conversations: { projectRoot: root }, input,
        summarizerProvider: summarizer({ calls, summaryOf: constantSummary('S'.repeat(bytes)) }), signal: new AbortController().signal,
      })).resolves.toMatchObject({ kind: 'compacted', summaryRefusal: null });
      expect(calls).toHaveLength(3);
      expect(calls[2]!.systemPrompt).toContain(`Retry: ${cue}`);
      expect(calls[2]!.contents).toEqual(calls[1]!.contents);
      expect(readConversation(root, SESSION).effectiveCompactedHistory!.summaryText).toBe(LOCAL_OMISSION_SUMMARY);
      expect(readCurrentConversationSegment(root, SESSION)!.entry.genesis).toMatchObject({ covered_through_message_id: 't2' });
      const leafInputs = calls.flatMap((call) => call.contents);
      expect(leafInputs.filter((content) => content.includes('ROW-ONE'))).toHaveLength(1);
      expect(leafInputs.filter((content) => content.includes('ROW-TWO'))).toHaveLength(1);
      expect(leafInputs.filter((content) => content.includes('ROW-THREE'))).toHaveLength(2);
      expect(readConversationCatalog(root, SESSION).versions).toHaveLength(2);

      const exactCalls: SummaryCall[] = [];
      const noSmaller = await compact({ summaryRefusal: null,
        strategy: 'local_exact_admission', conversations: { projectRoot: root }, input: invocation(readConversation(root, SESSION)),
        summarizerProvider: summarizer({ calls: exactCalls, summaryOf: constantSummary('S'.repeat(11_900)) }), signal: new AbortController().signal,
      });
      expect(noSmaller.kind).toBe('compacted');
      expect(exactCalls).toHaveLength(2);
      expect(exactCalls[1]!.systemPrompt).toContain('Retry: The conversation did not shrink.');
      expect(exactCalls[1]!.contents).toEqual(exactCalls[0]!.contents);
      expect(readConversation(root, SESSION).effectiveCompactedHistory!.summaryText).toBe(LOCAL_OMISSION_SUMMARY);
      expect(readConversationCatalog(root, SESSION).versions).toHaveLength(3);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it.each([
    ['content_policy', true],
    ['input_context_exhausted', true],
    ['output_token_limit_exceeded', true],
    ['server_transient', false],
    ['provider_protocol_error', false],
  ] satisfies Array<['content_policy' | 'input_context_exhausted' | 'output_token_limit_exceeded' | 'server_transient' | 'provider_protocol_error', boolean]>)('retains a complete preferred candidate across eligible %s exhaustion only', async (kind, allowsFallback) => {
    const root = mkdtempSync(join(tmpdir(), `compaction-retained-${kind}-`));
    initProjectTree(root);
    try {
      appendConversationBatch({ projectRoot: root }, [activation(1), text('t1', BIG), activation(2), text('t2', BIG), activation(3), text('t3', BIG)]);
      let calls = 0;
      let failure: ProviderTurnFailure;
      const provider: SummarizerProviderPort = {
        candidate: CANDIDATE,
        contextWindowTokens: 100_000,
        maxOutputTokens: 10_000,
        materializeImage: async () => { throw new Error('Unexpected image materialization.'); },
        serializeSummaryRequest: deterministicSummarySerialization,
        completeTurn: async input => {
          calls++;
          if (calls === 1) return { result: { kind: 'message' as const, content: 'R'.repeat(6_000) }, provider_exchanges: [], chatFinishControl: 'absent' as const };
          failure = summaryProviderFailure(kind, input.inputId);
          throw failure;
        },
        projectProviderExchange: jest.fn(),
      };
      const conversation = readConversation(root, SESSION);
      const policy = { ...POLICY, trigger_fraction: 0.3, tail_fraction: 0.1 };
      const preparedCompaction = prepareCompaction(policy, 'system', [], 8_000, 2_000);
      const preparedContext = buildPreparedInvocationContext({ instructionText: 'system', terminalToolNames: [], compiledTools: [], stableBlocks: [], preparedCompaction });
      const operation = compact({ summaryRefusal: null, strategy: 'preventive', conversations: { projectRoot: root }, input: invocation(conversation, { preparedCompaction, preparedContext }), summarizerProvider: provider, signal: new AbortController().signal });
      if (allowsFallback) {
        await expect(operation).resolves.toMatchObject({ kind: 'compacted' });
        expect(readConversationCatalog(root, SESSION).versions).toHaveLength(2);
        expect(readConversation(root, SESSION).effectiveCompactedHistory!.summaryText).toBe('R'.repeat(6_000));
        expect(readCurrentConversationSegment(root, SESSION)!.entry.genesis).toMatchObject({ covered_through_message_id: 'activation-3' });
      } else {
        const rejection = await operation.catch(error => error);
        expect(rejection).toBe(failure!);
        expect(readConversationCatalog(root, SESSION).versions).toHaveLength(1);
      }
      expect(calls).toBe(kind === 'output_token_limit_exceeded' ? 3 : 2);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('never treats successful folds from a later failed endpoint advance as completed candidate coverage', async () => {
    const root = mkdtempSync(join(tmpdir(), 'compaction-partial-advance-')); initProjectTree(root);
    try {
      appendConversationBatch({ projectRoot: root }, [activation(1), text('t1', BIG), activation(2), text('t2', BIG), activation(3), text('t3', BIG)]);
      let laterFolds = 0;
      const completeTurn = jest.fn<SummarizerProviderPort['completeTurn']>(async input => {
        if (input.providerConversation.messages.some(row => row.content.includes('kind=new_source source=t3 '))) {
          if (++laterFolds === 2) throw summaryProviderFailure('content_policy', input.inputId);
          return { result: { kind: 'message', content: 'PARTIAL MUST NOT SELECT T3' }, provider_exchanges: [], chatFinishControl: 'absent' };
        }
        return { result: { kind: 'message', content: 'R'.repeat(6_000) }, provider_exchanges: [], chatFinishControl: 'absent' };
      });
      const preparedCompaction = prepareCompaction({ ...POLICY, trigger_fraction: 0.3, tail_fraction: 0.1 }, 'system', [], 8_000, 2_000);
      const preparedContext = buildPreparedInvocationContext({ instructionText: 'system', terminalToolNames: [], compiledTools: [], stableBlocks: [], preparedCompaction });
      const result = await compact({ summaryRefusal: null, strategy: 'preventive', conversations: { projectRoot: root }, input: invocation(readConversation(root, SESSION), { preparedCompaction, preparedContext }), summarizerProvider: { ...summarizer({ calls: [], summaryOf: constantSummary('unused') }), contextWindowTokens: 6_000, completeTurn }, signal: new AbortController().signal });
      expect(result).toMatchObject({ kind: 'compacted', summaryRefusal: { summaryInputId: expect.any(String) } });
      expect(laterFolds).toBe(2);
      const segment = readCurrentConversationSegment(root, SESSION)!;
      expect(segment.entry.genesis).toMatchObject({ covered_through_message_id: 'activation-3' });
      expect(segment.conversation.effectiveCompactedHistory!.summaryText).toBe('R'.repeat(6_000));
      expect(segment.rows.map(row => row.id)).toEqual(['t3']);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('fails freshness before summary or publication when the prepared projection is stale', async () => {
    const root = mkdtempSync(join(tmpdir(), 'compaction-freshness-'));
    initProjectTree(root);
    try {
      appendConversationBatch({ projectRoot: root }, [activation(1), text('t1', BIG), activation(2), text('t2', BIG), activation(3), text('t3', BIG)]);
      const conversation = readConversation(root, SESSION);
      const stale = invocation(conversation, {
        providerConversation: { sourceSessionId: SESSION, messages: providerConversationProjection(conversation, []).messages.slice(0, 1) },
      });
      const calls: SummaryCall[] = [];
      await expect(compact({ summaryRefusal: null, strategy: 'preventive', conversations: { projectRoot: root }, input: stale, summarizerProvider: summarizer({ calls, summaryOf: constantSummary('s') }), signal: new AbortController().signal })).rejects.toThrow(/stale/);
      expect(calls).toHaveLength(0);
      expect(readConversationCatalog(root, SESSION).versions).toHaveLength(1);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('returns the exact published successor projection with the preallocated genesis identity', async () => {
    const root = mkdtempSync(join(tmpdir(), 'compaction-identity-'));
    initProjectTree(root);
    try {
      appendConversationBatch({ projectRoot: root }, [activation(1), text('t1', BIG), activation(2), text('t2', BIG), activation(3), text('t3', BIG)]);
      const publicationTrace: string[] = []; let preparedEnvelope: Buffer | undefined; let selectedPath = '';
      const indexPath = cardConversationVersionIndexFile(root, 'project', 'planner');
      const priorIndex = readFileSync(indexPath); const priorInode = statSync(indexPath).ino;
      const factory = jest.fn(() => `00000000-0000-4000-8000-${String(publicationTrace.length).padStart(12, '0')}`);
      const result = await compact({ summaryRefusal: null, strategy: 'preventive', conversations: { projectRoot: root, changes: { conversationChanged() { publicationTrace.push('hint'); }, agentMembershipChanged() { publicationTrace.push('membership'); } } }, input: invocation(readConversation(root, SESSION)), summarizerProvider: summarizer({ calls: [], summaryOf: constantSummary('identity summary') }), signal: new AbortController().signal, publication: {
        temporary: factory,
        io: {
          publishFreshFile: (path, bytes, temporary) => {
            selectedPath = path; preparedEnvelope = bytes; publicationTrace.push('segment-start');
            publishFreshFile(path, bytes, temporary); publicationTrace.push('segment-done');
          },
          publishHeadFile: (path, previous, bytes, mode, temporary) => {
            publicationTrace.push('index-start'); publishHeadFile(path, previous, bytes, mode, temporary); publicationTrace.push('index-done');
          },
        },
      } });
      publicationTrace.push('returned');
      if (result.kind !== 'compacted') throw new Error('expected compacted');
      const segment = readCurrentConversationSegment(root, SESSION)!;
      expect(segment.genesis.kind).toBe('compacted_segment_genesis');
      const genesis = segment.genesis.kind === 'compacted_segment_genesis' ? segment.genesis : null;
      expect(genesis).not.toBeNull();
      const historyRow = result.providerConversation.messages.find((row) => row.kind === 'synthetic_context' && row.origin === 'history_summary');
      if (!historyRow || historyRow.kind !== 'synthetic_context' || historyRow.origin !== 'history_summary') throw new Error('expected synthetic compacted history');
      expect(historyRow.block_identity).toBe(`${genesis!.id}:compacted-history`);
      expect(publicationTrace).toEqual(['segment-start', 'segment-done', 'index-start', 'index-done', 'hint', 'returned']);
      expect(factory).toHaveBeenCalledTimes(2);
      expect(statSync(conversationPreviousIndexFile(indexPath)).ino).toBe(priorInode);
      expect(readFileSync(conversationPreviousIndexFile(indexPath))).toEqual(priorIndex);
      expect(selectedPath).toBe(join(root, '.saivage', 'cards', 'project', 'conversations', 'planner', 'versions', segment.entry.filename));
      expect(preparedEnvelope).toEqual(readFileSync(cardConversationVersionFile(root, 'project', 'planner', segment.entry.filename)));
      expect(JSON.parse(preparedEnvelope!.toString()).rows[0].id).toBe(genesis!.id);
      expect(result.providerConversation).toEqual(providerConversationProjection(segment.conversation, []));
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it.each(([
    ['segment', 'temp-open'], ['segment', 'write'], ['segment', 'file-fsync'], ['segment', 'file-close'],
    ['segment', 'rename'], ['segment', 'rename-effect-throw'], ['segment', 'parent-open'], ['segment', 'parent-fsync'], ['segment', 'parent-close'],
    ['index', 'temp-open'], ['index', 'rename'], ['index', 'parent-fsync'],
  ] satisfies Array<['segment' | 'index', PublicationFault]>).flatMap(([owner, phase]) => [false, true].map(omission => ({ owner, phase, omission }))))('stops at actual $owner $phase publication failure (omission=$omission), preserving its identity', async ({ owner, phase, omission }) => {
    const root = mkdtempSync(join(tmpdir(), 'compaction-publication-')); initProjectTree(root);
    try {
      appendConversationBatch({ projectRoot: root }, [activation(1), text('t1', BIG), activation(2), text('t2', BIG), activation(3), text('t3', BIG)]);
      const source = readConversation(root, SESSION);
      const witness = publicationWitness(phase); const effects: string[] = []; const calls: SummaryCall[] = [];
      const provider = summarizer({ calls, summaryOf: constantSummary('s') });
      const completeTurn = jest.fn<SummarizerProviderPort['completeTurn']>(async (...args) => {
        if (omission) throw summaryProviderFailure('content_policy', args[0].inputId);
        return provider.completeTurn(...args);
      });
      let classified: unknown; let segmentAttempts = 0; let indexAttempts = 0; const allocated: string[] = [];
      const temporary = () => { const id = `00000000-0000-4000-8000-${String(allocated.length + 1).padStart(12, '0')}`; allocated.push(id); return id; };
      const preserve = (publish: () => void) => { try { publish(); } catch (error) { classified = error; throw error; } };
      let thrown: unknown;
      try {
        await compact({ summaryRefusal: null, strategy: 'preventive', conversations: { projectRoot: root, changes: { conversationChanged() { effects.push('hint'); }, agentMembershipChanged() { effects.push('membership'); } } }, input: invocation(source), summarizerProvider: { ...provider, completeTurn }, signal: new AbortController().signal, publication: {
          temporary,
          io: {
            publishFreshFile: (path, bytes, factory) => {
              segmentAttempts++; effects.push('segment');
              preserve(() => publishFreshFile(path, bytes, factory, owner === 'segment' ? witness.io : undefined));
            },
            publishHeadFile: (path, previous, bytes, mode, factory) => {
              indexAttempts++; effects.push('index');
              preserve(() => publishHeadFile(path, previous, bytes, mode, factory, witness.io));
            },
          },
        } });
      } catch (error) { thrown = error; }
      const fatal = ['rename', 'rename-effect-throw', 'parent-open', 'parent-fsync', 'parent-close'].includes(phase);
      if (fatal) { expect(thrown).toBe(classified); expect(thrown).toBeInstanceOf(PublicationOutcomeUnknownError); expect((thrown as Error).cause).toBe(witness.failure); }
      else { expect(classified).toBe(witness.failure); expect(thrown).toMatchObject({ name: 'CompactionAppendError', cause: witness.failure }); }
      expect(segmentAttempts).toBe(1); expect(indexAttempts).toBe(owner === 'index' ? 1 : 0);
      expect(effects).toEqual(owner === 'index' ? ['segment', 'index'] : ['segment']);
      expect(allocated).toHaveLength(owner === 'index' && phase !== 'parent-fsync' ? 2 : 1);
      expect(witness.trace.at(-1)).toBe(phase === 'rename-effect-throw' ? 'rename' : phase);
      expect(completeTurn).toHaveBeenCalledTimes(1); // No fallback/summary work after failed publication.
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('publishes summary evidence under the internal namespace even beside a legal configured compaction-summarizer agent', async () => {
    const root = mkdtempSync(join(tmpdir(), 'compaction-internal-identity-'));
    initProjectTree(root);
    try {
      const agentSession = globalAgentSessionId('compaction-summarizer');
      initializeConversation(root, agentSession);
      appendConversationBatch({ projectRoot: root }, [activation(1, agentSession), text('t1', BIG, agentSession), activation(2, agentSession), text('t2', BIG, agentSession), activation(3, agentSession), text('t3', BIG, agentSession)]);
      const conversation = readConversation(root, agentSession);
      const preparedCompaction = prepareCompaction(POLICY, 'system', [], 8_000, 2_000);
      const input: PreparedLlmInvocationInput = {
        ...invocation(conversation),
        sessionId: agentSession,
        agentId: agentSession,
        agentName: 'compaction-summarizer',
        preparedContext: buildPreparedInvocationContext({ instructionText: 'system', terminalToolNames: [], compiledTools: [], stableBlocks: [], preparedCompaction }),
      };
      const calls: SummaryCall[] = [];
      const projectedSessions: string[] = [];
      const provider = summarizer({ calls, summaryOf: constantSummary('internal summary') });
      const result = await compact({ summaryRefusal: null,
        strategy: 'preventive',
        conversations: { projectRoot: root },
        input,
        summarizerProvider: { ...provider, projectProviderExchange: (sessionId) => { projectedSessions.push(sessionId); } },
        signal: new AbortController().signal,
      });
      if (result.kind !== 'compacted') throw new Error('expected compacted');
      expect(calls.length).toBeGreaterThan(0);
      expect(new Set(calls.map((call) => call.sessionId))).toEqual(new Set([internalCompactionSummarySessionId(agentSession)]));
      expect(ConversationSessionIdSchema.safeParse(internalCompactionSummarySessionId(agentSession)).success).toBe(false);
      expect(internalCompactionSummarySessionId(agentSession)).not.toBe(agentSession);
      expect(projectedSessions).toEqual([agentSession]);
      expect(readConversationCatalog(root, agentSession).versions).toHaveLength(2);
      expect(readCurrentConversationSegment(root, agentSession)!.rows.every((row) => row.session_id === agentSession)).toBe(true);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('materializes a large uncovered body within the refine ceiling into admitted compacted bytes', async () => {
    const root = mkdtempSync(join(tmpdir(), 'compaction-local-exact-large-'));
    initProjectTree(root);
    try {
      const body = 'MCP-SHAPED-'.repeat(20_000);
      appendConversationBatch({ projectRoot: root }, [activation(1), text('t1', BIG), ...settledBundle('00000000-0000-4000-8000-000000000001', 'call-1', body), activation(2), text('t2', 'small')]);
      const conversation = readConversation(root, SESSION);
      expect(providerConversationProjection(conversation, []).messages.some((row) => row.content.includes('MCP-SHAPED-'))).toBe(true);
      const calls: SummaryCall[] = [];
      const result = await compactOnce(root, 'local_exact_admission', summarizer({ calls, summaryOf: (call) => `seg:${call.contents.length}` }), conversation);
      if (result.kind !== 'compacted') throw new Error('expected compacted');
      const segment = readCurrentConversationSegment(root, SESSION)!;
      expect(segment.rows.some((row) => row.content.includes('MCP-SHAPED-'))).toBe(false);
      expect(result.providerConversation.messages.some((row) => row.content.includes('MCP-SHAPED-'))).toBe(false);
      expect(segment.conversation.effectiveCompactedHistory!.summaryText.length).toBeGreaterThan(0);
      const serialized: SummaryRequestSerialization = deterministicSummarySerialization({
        systemPrompt: 'probe',
        providerConversation: { sourceSessionId: SESSION, messages: result.providerConversation.messages },
      } as never);
      expect(serialized.estimatedInputTokens).toBeLessThan(
        deterministicSummarySerialization({ systemPrompt: 'probe', providerConversation: { sourceSessionId: SESSION, messages: providerConversationProjection(conversation, []).messages } } as never).estimatedInputTokens,
      );
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});

function summaryProviderFailure(kind: 'content_policy' | 'input_context_exhausted' | 'output_token_limit_exceeded' | 'server_transient' | 'provider_protocol_error' | 'auth_permanent' | 'rate_limit' | 'parse_error' | 'unknown', inputId: string): ProviderTurnFailure {
  const common = { provider: 'test', message: 'SENTINEL PROVIDER DETAIL', status: kind === 'server_transient' ? 503 : 400 };
  let failure: LlmTransportFailure;
  if (kind === 'content_policy') failure = { kind, provider: common.provider, message: common.message, status: common.status, providerResponse: 'SENTINEL RAW RESPONSE' };
  else failure = { kind, ...common };
  return new ProviderTurnFailure({
    failure_phase: 'provider_attempt', originalFailure: new LlmRequestError(failure), candidate: CANDIDATE,
    provider_exchanges: [{
      ...summaryExchange(inputId), status: 'error', response_status: common.status,
      error: { name: 'LlmRequestError', message: common.message, status: common.status },
    }],
  });
}
