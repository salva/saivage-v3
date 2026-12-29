import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from '@jest/globals';

import {
  agentMessageSchema,
  canonicalJson,
  recordObservationKey,
  CONTENT_POLICY_RETRY_TEXT,
  contentPolicyRefusalProjectionText,
  DURABLE_PRIMARY_CONTENT_POLICY,
  MODEL_RECOVERY_NOTICE_TEXT,
  STRUCTURAL_ROW_POLICY,
  compactedHistorySchema,
  type RecordSelectionObservation,
  type AgentMessage,
  type ConversationSessionId,
  type SettledToolEvidence,
  type ToolResultPolicyTemplate,
} from '../../../../src/schemas/index.js';
import type { ProcessToolResult } from '../../../../src/contracts/operator-api-processes.js';
import { deterministicRoundId } from '../../../../src/schemas/round-id-server.js';
import { compilePromptTemplate } from '../../../../src/utils/prompt-api.js';
import { renderRecordPrompt } from '../../../../src/runtime/records/record-prompt-content.js';
import { EXPECTED_RECOVERY_PRESENTATION } from '../../../helpers/recovery-presentation.js';
import {
  composeContextProjection,
  currentCoveredRequiredFactRows,
  appendRefineSources,
  type RefineSourceComponent,
  type EffectiveCompactedHistoryFacts,
} from '../../../../src/runtime/actors/context/composition-projector.js';
import { joinRenderedText, sha256Hex } from '../../../../src/schemas/index.js';
import { type ContextBlock } from '../../../../src/contracts/index.js';
import { buildContentPolicyRefusalMessage } from '../../../../src/runtime/actors/content-policy-messages.js';
import { invokeToolForLlm, llmToolDefinition, OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE, OPERATIONAL_RESULT_POLICY_TEMPLATE, UNSUPPORTED_TOOL_RESULT_POLICY_TEMPLATE } from '../../../../src/tools/invocation.js';
import { toolRowPolicies } from '../../../helpers/row-policy-fixtures.js';
import { DISCOVERY_RESPONSE_MAX_BYTES, settledSuccessBytes, toolSucceeded, WebfetchTextDataSchema } from '../../../../src/contracts/index.js';
import { buildAnalystOrientationSnapshot } from '../../../../src/application/read-models/analyst-orientation.js';
import { deriveRequiredModelFacts, selectConversationProtection, validateConversation, validateCompactedHistorySuccessor } from '../../../../src/contracts/conversation-validation.js';
import { buildGlobalAgentIngressRows, providerConversationProjection } from '../../../../src/runtime/actors/conversation-session.js';
import { formatActivateCardResult } from '../../../../src/contracts/tool-api.js';
import { settleToolActionOutcome } from '../../../../src/contracts/tool-result-projection.js';
import { workflowResult } from '../../../helpers/workflow-result.js';
import { projectCanonicalConversationRow } from '../../../../src/application/read-models/canonical-conversation-outbound.js';
import { projectToolInvocation } from '../../../../src/tools/tool-invocation-outbound.js';
import { appendConversationBatch, readCurrentConversationSegment } from '../../../../src/persistence/conversation-file.js';
import { appendLlmTurnToolCallBatch, appendToolResults } from '../../../../src/runtime/actors/llm-delivery-log.js';
import { compileInvocationToolContract } from '../../../../src/runtime/actors/context/context-blocks.js';
import { processToolBinders } from '../../../../src/tools/process-provider.js';
import { webToolBinders } from '../../../../src/tools/web-tools.js';
import { bindToolProvider } from '../../../helpers/bind-tool-provider.js';
import { quoteBashWord } from '../../../helpers/bash-word.js';
import { initProjectTree } from '../../../helpers/canonical-project.js';
import { buildInvocationSurfaceFixture } from '../../../helpers/invocation-surface-fixture.js';
import { testLlmToolInvocationContext } from '../../../helpers/llm-test-helpers.js';
import { cleanupTestProcessRunners, createTestDirectProcessScope, createTestProcessRunner } from '../../../helpers/test-process-runner.js';

const SESSION: ConversationSessionId = 'agent:planner:project';
const INPUT_A = '11111111-1111-4111-8111-111111111111';
const INPUT_B = '22222222-2222-4222-8222-222222222222';
const TS = '2026-08-17T00:00:00.000Z';
const EVIDENCE_ONLY_LOCATOR_TEMPLATE: ToolResultPolicyTemplate = { storage: 'durable', replacement: { kind: 'retain' }, settledAudience: 'evidence_only', evidenceMode: 'canonical_locator' };

function row(partial: Omit<AgentMessage, 'session_id' | 'context_policy' | 'round_id' | 'message_index' | 'block_index' | 'timestamp'> & Partial<Pick<AgentMessage, 'context_policy' | 'round_id' | 'block_index'>>): AgentMessage {
  return { session_id: SESSION, round_id: `r-pre-${'0'.repeat(32)}`, message_index: 0, block_index: 0, timestamp: TS, context_policy: DURABLE_PRIMARY_CONTENT_POLICY, ...partial } as AgentMessage;
}

function callRow(inputId: string, callId: string, tool = 'get_card', template: ToolResultPolicyTemplate = OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE, argumentsJson = '{"id":"card-a"}'): AgentMessage {
  return row({
    id: `${inputId}:tool-call:${callId}`,
    role: 'assistant',
    kind: 'tool_call',
    tool,
    tool_call_id: callId,
    content: JSON.stringify({ role: 'assistant', tool_calls: [{ id: callId, type: 'function', function: { name: tool, arguments: argumentsJson } }] }),
    context_policy: toolRowPolicies({ content: '', template }).call,
  });
}

function resultRow(inputId: string, callId: string, tool: string, content: string, template: ToolResultPolicyTemplate, evidence?: SettledToolEvidence): AgentMessage {
  return row({
    id: `${inputId}:tool-result:${callId}`,
    role: 'tool',
    kind: 'tool_result',
    tool,
    tool_call_id: callId,
    content,
    context_policy: toolRowPolicies({ content, template, evidence }).result,
  });
}

function dynamicBlock(id: string, overrides: Partial<Omit<ContextBlock, 'id'>> = {}): ContextBlock {
  return { id, role: 'user', content: `content:${id}`, storage: 'activation_local', replacement: { kind: 'retain' }, audience: 'primary_and_summarizer', evidence: { kind: 'none' }, ...overrides };
}

const historyFacts = (partial: Omit<EffectiveCompactedHistoryFacts, 'historyMessageId' | 'sourceVersion' | 'coveredThroughMessageId' | 'protectedPrompts'>): EffectiveCompactedHistoryFacts =>
  ({ historyMessageId: 'genesis-1:compacted-history', sourceVersion: 1, coveredThroughMessageId: 'covered-prefix-end', protectedPrompts: [], ...partial });

const compose = (uncoveredRows: readonly AgentMessage[], args: { effectiveHistory?: EffectiveCompactedHistoryFacts | null; dynamicBlocks?: readonly ContextBlock[] } = {}) =>
  composeContextProjection({ sourceSessionId: SESSION, effectiveHistory: args.effectiveHistory ?? null, dynamicBlocks: args.dynamicBlocks ?? [], uncoveredRows });

function refine(rows: readonly AgentMessage[], session: ConversationSessionId = SESSION) {
  const components: RefineSourceComponent[] = [];
  appendRefineSources(session, rows, components);
  return components;
}

function rejectBoth(rows: readonly AgentMessage[], reason?: RegExp) {
  expect(() => compose(rows)).toThrow(reason);
  expect(() => refine(rows)).toThrow(reason);
}

const recoveryRow = (inputId: string): AgentMessage =>
  row({ id: `${inputId}:model-recovered`, role: 'system', kind: 'model_recovered', content: MODEL_RECOVERY_NOTICE_TEXT, context_policy: STRUCTURAL_ROW_POLICY.model_recovery_notice, round_id: deterministicRoundId('pre', inputId), block_index: 1 });

const refusalRow = (inputId: string): AgentMessage =>
  buildContentPolicyRefusalMessage({ sessionId: SESSION, sourceInputId: inputId, candidate: { provider: 'test', account: null, model: 'model' }, providerResponse: `RAW-REFUSAL-${inputId}` });

it('frames a structural-only cutoff by its source coordinates, not the genesis creation time', () => {
  const marker = agentMessageSchema.parse(row({ id: 'structural-cutoff', role: 'system', kind: 'activity', context_policy: STRUCTURAL_ROW_POLICY.activation_boundary,
    content: JSON.stringify({ event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' }, agent_name: 'planner', card_id: 'project', input_id: INPUT_A, timestamp: TS }) }));
  const source = validateConversation(SESSION, [marker]);
  const history = compactedHistorySchema.parse({ summaryText: 'These rounds contained no provider-visible conversation content.', protectedPrompts: [], requiredModelFacts: { latestRecovery: null, latestContentPolicyRefusal: null, latestRecordObservations: [] } });
  validateCompactedHistorySuccessor({ source, sourceVersion: 1, successor: history, coveredRows: [marker] });
  const successor = validateConversation(SESSION, [], { markerId: marker.id, inputId: INPUT_A, activeSegmentKind: 'initial', startOrdinal: 0 }, { id: INPUT_B, timestamp: '2026-10-15T12:00:00.000Z', sourceVersion: 1, latestRestartVersion: null, coveredThroughMessageId: marker.id, history });
  const projected = providerConversationProjection(successor, []);
  const summary = projected.messages.find(item => item.kind === 'synthetic_context' && item.origin === 'history_summary')!;
  expect(summary.content).toContain(`source segment 1, message ${marker.id}`);
  expect(summary.content.endsWith(`\n${history.summaryText}`)).toBe(true);
  expect(summary.content).not.toContain('2026-10-15T12:00:00.000Z');
  expect(summary.content).not.toContain(TS);
});

const PROCESS_ID = 'proc-0123456789ab';

function processData(overrides: Partial<ProcessToolResult> = {}, cardId?: string): ProcessToolResult {
  const directory = cardId ? `cards/${cardId}/processes/${PROCESS_ID}` : `processes/${PROCESS_ID}`;
  return {
    process_id: PROCESS_ID,
    exit_code: 0,
    status: 'exited',
    stdout: 'output',
    stderr: 'warning',
    stdout_complete: true,
    stderr_complete: false,
    stdout_url: `work:///${directory}/stdout.log`,
    stderr_url: `work:///${directory}/stderr.log`,
    stdout_bytes: 6,
    stderr_bytes: 7,
    ...overrides,
  };
}

function processRows(tool: 'run_command' | 'wait_process' | 'kill_process', data: unknown, content = canonicalJson({ success: true, data })): readonly [AgentMessage, AgentMessage] {
  const call = callRow(INPUT_A, `call-${tool}`, tool, OPERATIONAL_RESULT_POLICY_TEMPLATE, '{}');
  const result = resultRow(INPUT_A, `call-${tool}`, tool, content, OPERATIONAL_RESULT_POLICY_TEMPLATE);
  return [agentMessageSchema.parse(call), agentMessageSchema.parse(result)];
}

describe('composition projector selection pass', () => {
  it('walks only live prepared snapshots and eligible rows, isolating authority, role and requests', () => {
    const word = '😀é';
    const show_once = [{ start: 0, end: word.length }];
    const snapshot = (id: string, content: string) => dynamicBlock(id, {
      content, show_once,
      replacement: { kind: 'latest_snapshot', key: 'current', contentSha256: sha256Hex(content) },
    });
    const dynamicBlocks = [
      snapshot('dead', word), dynamicBlock('first', { content: word, show_once }),
      dynamicBlock('duplicate', { content: word, show_once }), snapshot('current', '😀e'),
    ];
    const marked = (id: string, role: 'user' | 'system', content = word) => agentMessageSchema.parse(row({
      id, role, content, kind: 'text', context_policy: { ...DURABLE_PRIMARY_CONTENT_POLICY, show_once },
    }));
    const rows = [
      row({ id: 'plain', role: 'user', content: word, kind: 'text' }),
      marked('runtime', 'user'), marked('different', 'user', '😀e'),
      marked('other-role', 'system'), marked('again', 'user', `${word} \t\n`),
      { ...marked('workflow', 'user'), instruction_origin: 'workflow_prompt' as const },
      { ...marked('repair', 'user'), kind: 'model_repair' as const, instruction_origin: 'workflow_prompt' as const },
    ];
    const messages = compose(rows, { dynamicBlocks }).messages;
    expect(messages.slice(0, 3)).toMatchObject([
      { block_identity: 'first', content: word }, { block_identity: 'current', content: '😀e' },
      { origin: 'context_boundary' },
    ]);
    expect(messages.slice(3).map(item => item.content)).toEqual([word, word, '😀e', word, ' \t\n', word]);
    expect(JSON.stringify(messages)).not.toContain('show_once');
    expect(compose([], { dynamicBlocks }).messages).toEqual(messages.slice(0, 2));
    expect(compose(rows.slice(-1)).messages.at(-1)?.content).toBe(word);
    expect(refine(rows).slice(-2).map(item => item.marks)).toEqual(Array(2).fill({ scope: 'workflow:user', show_once }));
    const controls = [
      ...rows,
      row({ id: 'answer', role: 'assistant', content: word, kind: 'text' }),
      row({ id: 'repair-only', role: 'user', content: word, kind: 'model_repair' }),
      { ...marked('span-only', 'user'), kind: 'model_repair' as const },
      row({ id: 'direction', role: 'user', content: word, kind: 'text', instruction_origin: 'workflow_prompt' }),
      row({ id: 'configured', role: 'user', content: word, kind: 'model_repair', instruction_origin: 'workflow_prompt' }),
    ].map(item => agentMessageSchema.parse(item));
    const original = canonicalJson(controls);
    const kinds = [
      'message:direct', 'message:direct', 'message:direct', 'message:direct', 'message:direct',
      'workflow:text', 'workflow:repair', 'message:direct', 'message:direct', 'message:direct',
      'workflow:text', 'workflow:repair',
    ];
    expect(refine(controls)).toEqual(controls.map(({ id, role, content, context_policy }, i) => ({
      identity: id, role, content, kind: kinds[i],
      ...(context_policy.kind === 'content' && context_policy.show_once && {
        marks: { scope: kinds[i] === 'message:direct' ? `runtime:${role}` : 'workflow:user', show_once },
      }),
    })));
    expect(canonicalJson(controls)).toBe(original);
  });

  it('selects factual retained opaque activation bytes and new settled bytes without normalizing either', () => {
    const result = workflowResult('FAILED', 'Partial changes remain; verification failed and resource release is unconfirmed.', {
      records: [{ name: 'status.md', url: 'record:///status.md?card=card-a&v=3', version: 3 }],
    });
    const current = settleToolActionOutcome(formatActivateCardResult('card-a', { status: 'failed', summary: 'Internal lifecycle narrative', result })).settledResultBytes;
    const retained = canonicalJson({ success: true, data: { card_id: 'card-a', outcome: 'failed', summary: 'Recorded outer narrative', result } });
    for (const content of [retained, current]) {
      const call = callRow(INPUT_A, 'activation', 'activate_card', OPERATIONAL_RESULT_POLICY_TEMPLATE, '{"card_id":"card-a","instructions":"Complete scoped work."}');
      const settled = resultRow(INPUT_A, 'activation', 'activate_card', content, OPERATIONAL_RESULT_POLICY_TEMPLATE);
      const rows = [call, settled];
      const before = structuredClone(rows);
      const conversation = validateConversation(SESSION, rows);
      const primary = providerConversationProjection(conversation, []);
      const selected = primary.messages.find(message => message.kind === 'tool_result')!;
      if (selected.kind !== 'tool_result') throw new Error('Expected selected activation result.');
      expect(selected.content).toBe(content);
      expect(selected.context_policy).toEqual(settled.context_policy);
      expect(refine(rows).at(-1)).toMatchObject({ kind: 'tool_result:activate_card', content });
      const outbound = projectCanonicalConversationRow(settled, projectToolInvocation);
      expect(JSON.parse(outbound.content)).toEqual(JSON.parse(content));
      expect(JSON.parse(outbound.content).data.result).toEqual(result);
      expect(Object.hasOwn(JSON.parse(outbound.content).data, 'summary')).toBe(content === retained);
      expect(rows).toEqual(before);
    }
  });

  it('places prepared blocks before canonical rows and folds only the increment', () => {
    const resultContent = JSON.stringify({ success: true, data: { card: 'a' } });
    const observed = createHash('sha256').update(resultContent, 'utf8').digest('hex');
    const rows = [
      row({ id: 'u1', role: 'user', kind: 'text', content: 'question' }),
      callRow(INPUT_A, 'call-1'),
      resultRow(INPUT_A, 'call-1', 'get_card', resultContent, OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE, { kind: 'observational_query', observedSha256: observed }),
    ];
    const composed = compose(rows, { dynamicBlocks: [dynamicBlock('tree')] });
    expect(composed.messages).toEqual([
      expect.objectContaining({ origin: 'dynamic', block_identity: 'tree' }),
      expect.objectContaining({ origin: 'context_boundary' }), ...rows,
    ]);
    expect(refine(rows)).toEqual([
      { kind: 'message:direct', identity: 'u1', role: 'user', content: 'question' },
      { kind: 'tool_arguments:get_card', identity: `${INPUT_A}:call-1:arguments`, role: 'assistant', content: '{"id":"card-a"}' },
      { kind: 'tool_result:get_card', identity: `${INPUT_A}:call-1:result`, role: 'user', content: resultContent },
    ]);
    expect(compose(rows).messages.map((row) => row.kind === 'synthetic_context' ? row.origin : row.id)).toEqual(['context_boundary', 'u1', `${INPUT_A}:tool-call:call-1`, `${INPUT_A}:tool-result:call-1`]);
  });

  it('drops superseded snapshots after verifying every represented-content hash', () => {
    const stale = dynamicBlock('tree-1', { content: 'tree-v1', replacement: { kind: 'latest_snapshot', key: 'analyst.project_tree', contentSha256: sha256Hex('tree-v1') } });
    const latest = dynamicBlock('tree-2', { content: 'tree-v2', replacement: { kind: 'latest_snapshot', key: 'analyst.project_tree', contentSha256: sha256Hex('tree-v2') } });
    const composed = compose([], { dynamicBlocks: [stale, latest] });
    expect(composed.messages).toHaveLength(1);
    expect(composed.messages[0]).toMatchObject({ origin: 'dynamic', block_identity: 'tree-2' });
    const mismatch = dynamicBlock('tree-3', { content: 'tree-v3', replacement: { kind: 'latest_snapshot', key: 'analyst.project_tree', contentSha256: sha256Hex('other') } });
    expect(() => compose([], { dynamicBlocks: [mismatch, latest] })).toThrow(/replacement hash does not commit/);
    expect(() => compose([], { dynamicBlocks: [dynamicBlock('bad', { role: 'tool' })] })).toThrow(/tool role/);
    expect(() => compose([], { effectiveHistory: {
      ...historyFacts({ summaryText: 'prior', requiredModelFacts: { latestRecovery: null, latestContentPolicyRefusal: null, latestRecordObservations: [] } }),
      protectedPrompts: [{ source: { segmentVersion: 1, rowIndex: 2 }, message: row({ id: 'bad', role: 'tool', kind: 'text', content: 'bad' }) }],
    } })).toThrow(/tool role/);
  });

  it('selects only the last prepared snapshot but keeps both same-key tool occurrences', () => {
    const replacement = { kind: 'latest_snapshot', key: 'current' } as const;
    const dynamicBlocks = ['old', 'new'].map(content => dynamicBlock(content, {
      content, replacement: { ...replacement, contentSha256: sha256Hex(content) },
    }));
    const guidance = 'shared guidance';
    const show_once = [{ start: 0, end: guidance.length }];
    const evidence = { kind: 'canonical_locator', locator: 'card://project/version/1', sha256: 'a'.repeat(64) } as const;
    const pair = (id: string, template: ToolResultPolicyTemplate, settled?: SettledToolEvidence) => {
      const content = canonicalJson({ success: true, data: id, guidance });
      const result = resultRow(INPUT_A, id, 'read', content, template, settled);
      return [
        callRow(INPUT_A, id, 'read', template, JSON.stringify({ path: id })),
        agentMessageSchema.parse({ ...result, context_policy: { ...result.context_policy, show_once } }),
      ] as const;
    };
    const first = pair('first', { ...OPERATIONAL_RESULT_POLICY_TEMPLATE, replacement });
    const second = pair('second', { ...EVIDENCE_ONLY_LOCATOR_TEMPLATE, replacement }, evidence);
    const rows = [...first, ...second];
    const original = JSON.stringify(rows);
    const repeated = canonicalJson({ success: true, data: 'second' });
    expect(compose(rows, { dynamicBlocks }).messages).toMatchObject([
      { origin: 'dynamic', block_identity: 'new', content: 'new' },
      { origin: 'context_boundary' },
      first[0], { id: first[1].id, content: first[1].content },
      second[0], { id: second[1].id, content: repeated, context_policy: { result_content_sha256: sha256Hex(repeated) } },
    ]);
    expect(refine(rows)).toEqual([
      { identity: `${INPUT_A}:first:arguments`, kind: 'tool_arguments:read', role: 'assistant', content: '{"path":"first"}' },
      { identity: `${INPUT_A}:first:result`, kind: 'tool_result:read', role: 'user',
        content: canonicalJson({ success: true, data: 'first' }), marks: { scope: 'tool:read', show_once, guidance } },
      { identity: second[0].id, kind: 'evidence:canonical_locator', role: 'user', content: canonicalJson(evidence) },
    ]);
    expect(JSON.stringify(rows)).toBe(original);
  });

  it('reuses the exact frozen prepared block after its source state changes', () => {
    let currentBrief = 'brief prepared at activation';
    const prepared = Object.freeze(dynamicBlock('card-activation:project', { role: 'system', content: currentBrief }));
    currentBrief = 'new card state that must wait for the next activation';

    const first = compose([], { dynamicBlocks: [prepared] });
    const continuation = compose([row({ id: 'u2', role: 'user', kind: 'text', content: 'continue' })], { dynamicBlocks: [prepared] });

    expect(first.messages[0]).toMatchObject({ kind: 'synthetic_context', block_identity: prepared.id, content: 'brief prepared at activation' });
    expect(continuation.messages[0]).toEqual(first.messages[0]);
    expect(continuation.messages[1]).toMatchObject({ kind: 'synthetic_context', origin: 'context_boundary' });
    expect(JSON.stringify(continuation)).not.toContain(currentBrief);
  });

  it('adds one request-only context boundary only before non-dynamic context and labels only the request summary', () => {
    const card = dynamicBlock('card-activation:project', { role: 'system', content: 'CARD' });
    const node = dynamicBlock('node-activation:project:work', { role: 'system', content: "Current workflow node 'work':\n\nCURRENT-NODE" });
    const oldNode = row({ id: 'old-node-looking-row', role: 'user', kind: 'text', content: 'CURRENT-NODE' });
    const ownerRequirement = row({ id: 'owner-requirement', role: 'user', kind: 'text', content: 'Still-applicable owner requirement' });
    const effectiveHistory = historyFacts({ summaryText: 'Draft proposal, not approval', requiredModelFacts: { latestRecovery: null, latestContentPolicyRefusal: null, latestRecordObservations: [] } });

    const provider = compose([oldNode, ownerRequirement], { effectiveHistory, dynamicBlocks: [card, node] });
    expect(provider.messages.map((item) => item.kind === 'synthetic_context' ? item.origin : item.id)).toEqual([
      'dynamic', 'dynamic', 'context_boundary', 'history_summary', 'old-node-looking-row', 'owner-requirement',
    ]);
    expect(provider.messages.filter((item) => item.kind === 'synthetic_context' && item.origin === 'context_boundary')).toHaveLength(1);
    expect(provider.messages[3]).toMatchObject({ kind: 'synthetic_context', origin: 'history_summary', content: expect.stringContaining('source segment 1, message covered-prefix-end') });
    expect(provider.messages[3]!.content.endsWith('\nDraft proposal, not approval')).toBe(true);
    expect(provider.messages[4]).toMatchObject({ kind: 'text', content: 'CURRENT-NODE' });
    expect(provider.messages[5]).toMatchObject({ kind: 'text', content: 'Still-applicable owner requirement' });
    expect(effectiveHistory.summaryText).toBe('Draft proposal, not approval');
    expect(compose([], { dynamicBlocks: [card, node] }).messages).toHaveLength(2);
    expect(compose([], { dynamicBlocks: [card, node] }).messages.every((item) => item.kind !== 'synthetic_context' || item.origin !== 'context_boundary')).toBe(true);
  });

  it('gives Analyst conditional historical framing without fabricating a workflow node', () => {
    const snapshot = buildAnalystOrientationSnapshot([
      { id: 'project', parent: null, type: 'project', status: 'backlog', title: 'Project token=synthetic-orientation-secret', version_seq: 1, children: [] },
    ], { status: 'stopped', currentCardId: null });
    const orientation = Object.freeze(dynamicBlock('analyst-submission:one', { role: 'system', content: snapshot.content, replacement: { kind: 'latest_snapshot', key: 'analyst.project_tree', contentSha256: snapshot.contentSha256 } }));
    const provider = compose([
      row({ id: 'analyst-question', role: 'user', kind: 'text', content: 'Investigate this' }),
    ], { dynamicBlocks: [orientation] });

    expect(provider.messages.map((item) => item.kind === 'synthetic_context' ? item.origin : item.id)).toEqual(['dynamic', 'context_boundary', 'analyst-question']);
    expect(provider.messages[1]).toMatchObject({ kind: 'synthetic_context', role: 'system', origin: 'context_boundary' });
    expect(provider.messages[1].content).not.toHaveLength(0);
    expect(provider.messages[0]).toMatchObject({ kind: 'synthetic_context', block_identity: orientation.id, content: snapshot.content });
    expect(JSON.parse(provider.messages[0]!.content).root.title).toBe('Project token=synthetic-orientation-secret');
    expect(JSON.stringify(provider.messages)).not.toContain('node-activation:');
  });

  it('omits activation boundaries and provider failures from both projections', () => {
    const rows = [
      agentMessageSchema.parse(row({ id: 'act', role: 'system', kind: 'activity', content: JSON.stringify({event:'activation_open',agent_name:'planner',card_id:'project',input_id:INPUT_A,timestamp:TS,instructions:{kind:'prepared',activation_id:INPUT_A,caller:{kind:'root'},card:{cardId:'project',cardType:'project',title:'Synthetic project'},parent_direction:null,role_text:'ROLE-EVIDENCE-NOT-CONTEXT',node:{node_id:'plan',text:'NODE-EVIDENCE-NOT-CONTEXT'}}}), context_policy: STRUCTURAL_ROW_POLICY.activation_boundary })),
      row({ id: 'issue', role: 'assistant', kind: 'model_issue', content: 'provider blew up', context_policy: STRUCTURAL_ROW_POLICY.provider_failure }),
      row({ id: 't1', role: 'user', kind: 'text', content: 'hello' }),
    ];
    expect(compose([]).messages).toEqual([]);
    expect(compose(rows.slice(0, 2)).messages).toEqual([]);
    expect(compose(rows).messages).toEqual([expect.objectContaining({ origin: 'context_boundary' }), rows[2]]);
    expect(refine(rows)).toEqual([{ kind: 'message:direct', identity: 't1', role: 'user', content: 'hello' }]);
  });

  it('routes summarizer-only and evidence-only content rows by audience', () => {
    const summarizerOnly = { kind: 'content' as const, storage: 'durable' as const, replacement: { kind: 'retain' as const }, audience: 'summarizer_only' as const, evidence: { kind: 'none' as const }, compactable: true };
    const evidenceOnly = { kind: 'content' as const, storage: 'durable' as const, replacement: { kind: 'retain' as const }, audience: 'evidence_only' as const, evidence: { kind: 'canonical_locator' as const, locator: 'card://project/version/1', sha256: 'b'.repeat(64) }, compactable: true };
    const rows = [
      row({ id: 'so', role: 'user', kind: 'text', content: 'hidden from primary? no', context_policy: summarizerOnly }),
      row({ id: 'eo', role: 'user', kind: 'text', content: 'body never summarized', context_policy: evidenceOnly }),
    ];
    expect(compose(rows).messages.slice(1)).toEqual(rows);
    expect(refine(rows)).toEqual([
      { kind: 'message:direct', identity: 'so', role: 'user', content: 'hidden from primary? no' },
      { kind: 'evidence:canonical_locator', identity: 'eo', role: 'user', content: canonicalJson(evidenceOnly.evidence) },
    ]);
  });
});

describe('latest record observation source order', () => {
  it('does not count identical prose or a summary as the selected acceptance occurrence', () => {
    const body = 'status with {{recordSelection}} and "quotes"'.repeat(20);
    const observed: RecordSelectionObservation = {
      card_id: 'project', record_name: 'status.md', view: 'effective', selection_kind: 'current',
      head: { head_id: INPUT_A, revision: 3 },
      selection: { kind: 'accepted', entry_id: INPUT_B, version: 1,
        locator: 'record:///status.md?card=project&v=1', content_sha256: sha256Hex(body) },
      exposure: { kind: 'full_body' },
    };
    const reference = 'changed-record-with-body';
    const compiled = compilePromptTemplate({
      host: { kind: 'record-context', cardType: 'project' }, name: reference, path: 'fixture.md',
      text: '{{recordSelection}}\n{{recordDataOrWrite}}', resolveFragment: () => { throw new Error('Unexpected include'); },
    });
    const feed = { key: recordObservationKey(observed), cardType: 'project', reference, compiled,
      accepted: { observed, preparedValue: canonicalJson(body) } };
    const content = renderRecordPrompt(feed, observed, undefined, feed.accepted.preparedValue, 'projectable').text;
    const prose = agentMessageSchema.parse(row({ id: 'other', kind: 'text', role: 'user', content }));
    const prompt = agentMessageSchema.parse(row({
      id: 'occurrence', kind: 'record_prompt', role: 'user', instruction_origin: 'workflow_prompt', content,
      record_prompt: { reference, node_id: 'plan', reason: 'initial' },
      record_observations: [{ observed, source: { kind: 'prompt', node_id: 'plan', reference, input_id: INPUT_A } }],
    }));
    const project = (uncoveredRows: AgentMessage[]) => composeContextProjection({
      sourceSessionId: SESSION, dynamicBlocks: [], recordProjections: [feed], uncoveredRows,
      effectiveHistory: { historyMessageId: 'history', sourceVersion: 1, coveredThroughMessageId: 'covered',
        summaryText: content, protectedPrompts: [],
        requiredModelFacts: { latestRecordObservations: [], latestRecovery: null, latestContentPolicyRefusal: null } },
    }).messages;
    expect(project([prose])[0]).toMatchObject({ kind: 'synthetic_context', origin: 'dynamic', role: 'user' });
    expect(project([prose, prompt])[0]).toMatchObject({ origin: 'context_boundary' });
    expect(refine([prose, prompt])).toEqual([
      { identity: 'other', kind: 'message:direct', role: 'user', content },
      { identity: 'occurrence', kind: 'workflow:record', role: 'user', content },
    ]);
    expect(project([prose, { ...prompt, content: `${content} ` }])[0]).toMatchObject({ origin: 'dynamic' });
    if (observed.selection.kind !== 'accepted') throw new Error('Expected accepted selection');
    const competing: RecordSelectionObservation = {
      ...observed, selection: { ...observed.selection, entry_id: INPUT_A },
    };
    const occurrence = (id: string, current: RecordSelectionObservation, prior?: RecordSelectionObservation) =>
      agentMessageSchema.parse({
        ...prompt, id,
        content: renderRecordPrompt(feed, current, prior, feed.accepted.preparedValue, 'projectable').text,
        record_prompt: { ...prompt.record_prompt, reason: prior ? 'changed' : 'initial' },
        record_observations: [{ ...prompt.record_observations![0]!, observed: current }],
      });
    const other = occurrence('other-entry', competing);
    expect(project([other])[0]!.content).toContain(JSON.stringify(body));
    // Even a copied citation cannot supply the typed selection.
    expect(project([{ ...other, content }])[0]!.content).toContain(JSON.stringify(body));
    const restored = occurrence('restored', observed, competing);
    expect(restored.content).toContain(`different accepted entry at \`${observed.selection.locator}\` (entry ${INPUT_B})`);
    expect(project([other, restored])[0]).toMatchObject({ origin: 'context_boundary' });
    const newer: RecordSelectionObservation = {
      ...observed, head: { head_id: INPUT_B, revision: 4 },
      selection: { ...observed.selection, entry_id: INPUT_A, version: 2, locator: 'record:///status.md?card=project&v=2' },
    };
    const changed = occurrence('newer', newer, observed);
    const latest = { ...newer, head: { head_id: INPUT_A, revision: 5 } };
    const visible = composeContextProjection({
      sourceSessionId: SESSION, dynamicBlocks: [], effectiveHistory: null, uncoveredRows: [prompt, changed],
      recordProjections: [{ ...feed, accepted: { ...feed.accepted, observed: latest } }],
    }).messages;
    expect(visible[0]!.content).toContain('head refresh');
    expect(visible[0]!.content).toContain(`"entry_id":"${INPUT_A}"`);
    expect(visible[0]!.content).toContain('&v=2');
    expect(visible[0]!.content).not.toContain('&v=1');
    expect(visible[0]!.content).not.toContain(JSON.stringify(body));
    expect(visible.filter(item => item.kind === 'record_prompt')).toEqual([prompt, changed]);
    const whole = (message: AgentMessage, id: string) => agentMessageSchema.parse({
      ...message, id, context_policy: { ...message.context_policy, show_once: [{ start: 0, end: content.length }] },
    });
    const refresh = { ...prompt, record_observations: [{
      ...prompt.record_observations![0]!, observed: { ...observed, head: { head_id: INPUT_B, revision: 4 } },
    }] };
    const occurrences = [
      whole({ ...prose, instruction_origin: 'workflow_prompt' }, 'workflow'),
      whole(prompt, 'original'), whole(prompt, 'duplicate'), whole(refresh, 'refresh'),
    ];
    const marked = project(occurrences);
    expect(marked[0]).toMatchObject({ origin: 'context_boundary' });
    expect(marked.flatMap(item => item.kind === 'record_prompt' ? [item.id] : [])).toEqual(['original', 'refresh']);
    expect(refine(occurrences)).toEqual(occurrences.map((item, index) => ({
      identity: item.id, role: 'user', content, kind: index ? 'workflow:record' : 'workflow:text',
      marks: {
        scope: index ? `record:${canonicalJson([prompt.record_prompt, [item.record_observations![0]!.observed]])}` : 'workflow:user',
        show_once: [{ start: 0, end: content.length }],
      },
    })));
  });

  it.each([false, true])('preserves surviving newest occurrences in production primary and summarizer (compacted=%s)', (compacted) => {
    const selection = (record: string, revision: number, view: 'accepted' | 'effective' = 'accepted'): RecordSelectionObservation => ({
      card_id: 'project', record_name: record, view, selection_kind: 'current',
      head: { head_id: INPUT_A, revision },
      selection: { kind: 'accepted', entry_id: INPUT_B, version: revision,
        locator: `record:///${record}?card=project&v=${revision}`, content_sha256: 'a'.repeat(64) },
      exposure: { kind: 'metadata' },
    });
    const descriptor = (id: string, observed: RecordSelectionObservation[]) => agentMessageSchema.parse(row({
      id, role: 'system', kind: 'record_observation', content: '',
      context_policy: STRUCTURAL_ROW_POLICY.record_observation,
      record_observations: observed.map((observed) => ({ observed, source: { kind: 'preparation', input_id: INPUT_A, node_id: 'plan' } })),
    }));
    const a1 = descriptor('A1', [selection('brief.md', 9)]);
    // Within-row order and accepted/effective keys remain distinct.
    const b1 = descriptor('B1', [selection('status.md', 4), selection('brief.md', 7, 'effective')]);
    const instruction = agentMessageSchema.parse(row({
      id: 'protected-instruction', role: 'user', kind: 'text', content: 'Retained owner requirement: verify the actual source.',
      context_policy: { ...DURABLE_PRIMARY_CONTENT_POLICY, compactable: false },
    }));
    const prefix = [instruction, a1, b1];
    // All timestamps are equal, and the later revision is lower: neither is a sort key.
    const a2 = descriptor('A2', [selection('brief.md', 1)]);
    const call = agentMessageSchema.parse(callRow(INPUT_A, 'historical', 'read'));
    const historicalContent = canonicalJson({ success: true, data: { body: 'Historical body is not a descriptor fact.' } });
    const result = agentMessageSchema.parse({
      ...resultRow(INPUT_A, 'historical', 'read', historicalContent, OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE, { kind: 'observational_query', observedSha256: sha256Hex(historicalContent) }),
      record_observations: [{
        observed: { ...selection('status.md', 99), selection_kind: 'historical', head: null },
        source: { kind: 'read', input_id: INPUT_A, tool_call_id: 'historical', tool_name: 'read' },
      }],
    });
    const suffix = [a2, call, result];
    const prefixSource = validateConversation(SESSION, prefix);
    const history = compactedHistorySchema.parse({
      summaryText: 'Prior investigation, not approval.',
      requiredModelFacts: deriveRequiredModelFacts({
        inherited: { latestRecovery: null, latestContentPolicyRefusal: null, latestRecordObservations: [] },
        coveredRows: prefix, source: prefixSource,
      }),
      protectedPrompts: selectConversationProtection({ inherited: [], rows: prefix, sourceVersion: 1, cutoffCount: prefix.length }).protectedPrompts,
    });
    validateCompactedHistorySuccessor({ source: prefixSource, sourceVersion: 1, successor: history, coveredRows: prefix });
    const original = structuredClone({ prefix, suffix, history });
    const conversation = compacted
      ? validateConversation(SESSION, suffix, undefined, { id: INPUT_B, timestamp: TS, sourceVersion: 1, latestRestartVersion: null, coveredThroughMessageId: prefix.at(-1)!.id, history })
      : validateConversation(SESSION, [...prefix, ...suffix]);
    const facts = conversation.effectiveRequiredModelFacts.latestRecordObservations;
    expect(facts.map((fact) => [fact.observation.observed.record_name, fact.observation.observed.view, fact.source.messageId])).toEqual([
      ['status.md', 'accepted', 'B1'], ['brief.md', 'effective', 'B1'], ['brief.md', 'accepted', 'A2'],
    ]);
    expect(facts.slice(0, 2)).toEqual(history.requiredModelFacts.latestRecordObservations.slice(1));
    expect(facts[2]).toEqual({ source: { segmentVersion: compacted ? 2 : 1, rowIndex: compacted ? 0 : 3, messageId: 'A2', timestamp: TS }, observation: a2.record_observations![0] });
    const primary = providerConversationProjection(conversation, [dynamicBlock('current-node', { role: 'system', content: 'Current task: verify the actual source before deciding.' })]);
    expect(primary.messages.some((item) => item.kind === 'synthetic_context' && item.block_identity === 'latest-record-observations')).toBe(false);
    expect(refine(conversation.sourceRows.filter(item => item.id !== instruction.id))).toEqual([
      { kind: 'tool_arguments:read', identity: `${INPUT_A}:historical:arguments`, role: 'assistant', content: '{"id":"card-a"}' },
      { kind: 'tool_result:read', identity: `${INPUT_A}:historical:result`, role: 'user', content: historicalContent },
    ]);
    expect(primary.messages.at(-1)).toEqual(result);
    expect(primary.messages.some((item) => item.content === instruction.content)).toBe(true);
    // Re-entry with only genuinely derived compacted facts: no body reconstruction,
    // and recovery/refusal/protected instructions remain without a descriptor snapshot.
    const inheritedRefusal = refusalRow(INPUT_A);
    const inheritedProvider = compose([], { effectiveHistory: {
      ...history, historyMessageId: 'reentry-history', sourceVersion: 1,
      coveredThroughMessageId: prefix.at(-1)!.id,
      requiredModelFacts: { ...history.requiredModelFacts,
        latestRecovery: { sourceMessageId: `${INPUT_A}:model-recovered`, activationInputId: INPUT_A },
        latestContentPolicyRefusal: { markerId: inheritedRefusal.id, activationInputId: INPUT_A },
      },
    }, dynamicBlocks: [dynamicBlock('reentry-node', { role: 'system', content: 'Current task: inspect, not approve.' })] });
    expect(inheritedProvider.messages.map(item => item.kind === 'synthetic_context' ? item.origin : item.kind)).toEqual([
      'dynamic', 'context_boundary', 'history_summary', 'recovery_notice', 'refusal_notice', 'retained_instruction',
    ]);
    expect(inheritedProvider.messages.at(-1)).toMatchObject({ role: 'user', content: instruction.content });
    expect({ prefix, suffix, history }).toEqual(original);
  });
});

describe('bounded repeated-event rule', () => {
  it('keeps A historical on immediate re-entry and after B completes, including when A and B are covered at C', () => {
    const marker = (inputId: string) => agentMessageSchema.parse(row({
      id: `${SESSION}:activation:${inputId}`, role: 'system', kind: 'activity',
      context_policy: STRUCTURAL_ROW_POLICY.activation_boundary, round_id: deterministicRoundId('pre', inputId),
      content: JSON.stringify({ event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' }, agent_name: 'planner', card_id: 'project', input_id: inputId, timestamp: TS }),
    }));
    const a = marker(INPUT_A);
    const b = marker(INPUT_B);
    const c = marker('33333333-3333-4333-8333-333333333333');
    const notice = agentMessageSchema.parse(recoveryRow(INPUT_A));
    const call = agentMessageSchema.parse(callRow(INPUT_B, 'finish', 'emit_result', OPERATIONAL_RESULT_POLICY_TEMPLATE, '{"outcome":"admit_review","summary":"Ready for review."}'));
    const result = agentMessageSchema.parse(resultRow(INPUT_B, 'finish', 'emit_result', canonicalJson({ success: true, data: {} }), OPERATIONAL_RESULT_POLICY_TEMPLATE));
    const coveredRows = [a, notice, b, call, result];
    const original = structuredClone(coveredRows);
    const source = validateConversation(SESSION, [...coveredRows, c]);
    const history = compactedHistorySchema.parse({
      summaryText: 'B submitted for review.',
      requiredModelFacts: deriveRequiredModelFacts({
        inherited: { latestRecovery: null, latestContentPolicyRefusal: null, latestRecordObservations: [] },
        coveredRows, source,
      }),
      protectedPrompts: [],
    });
    validateCompactedHistorySuccessor({ source, sourceVersion: 1, successor: history, coveredRows });
    const successor = validateConversation(SESSION, [c], undefined, {
      id: INPUT_B, timestamp: TS, sourceVersion: 1, latestRestartVersion: null, coveredThroughMessageId: result.id, history,
    });
    const originalHistory = structuredClone(history);
    const immediate = validateConversation(SESSION, [a, notice, b]);
    const warning = expect.objectContaining({ kind: 'synthetic_context', origin: 'recovery_notice', block_identity: notice.id, role: 'system', content: EXPECTED_RECOVERY_PRESENTATION });
    const summaryWarning = { kind: 'message:recovery_notice', identity: notice.id, role: 'system', content: EXPECTED_RECOVERY_PRESENTATION };
    for (const conversation of [immediate, source, successor]) {
      const composed = compose(conversation.sourceRows, { effectiveHistory: conversation === successor ? {
        ...history, historyMessageId: `${INPUT_B}:compacted-history`, sourceVersion: 1, coveredThroughMessageId: result.id,
      } : null });
      const projection = providerConversationProjection(conversation, []);
      expect(projection).toEqual(composed);
      expect(projection.messages).toEqual([
        expect.objectContaining({ origin: 'context_boundary' }),
        ...(conversation === successor ? [expect.objectContaining({ origin: 'history_summary', content: expect.stringContaining(history.summaryText) })] : []),
        warning,
        ...(conversation === source ? [call, result] : []),
      ]);
      expect(refine(conversation.sourceRows)).toEqual([
        ...(conversation === successor ? [] : [summaryWarning]),
        ...(conversation === source ? [
          expect.objectContaining({ kind: 'tool_arguments:emit_result', identity: `${INPUT_B}:finish:arguments` }),
          expect.objectContaining({ kind: 'tool_result:emit_result', content: result.content }),
        ] : []),
      ]);
    }
    expect(currentCoveredRequiredFactRows({ sourceSessionId: SESSION, requiredModelFacts: history.requiredModelFacts, uncoveredRows: [c] })).toEqual([
      expect.objectContaining({ id: notice.id, content: MODEL_RECOVERY_NOTICE_TEXT }),
    ]);
    expect(coveredRows).toEqual(original);
    expect(history).toEqual(originalHistory);
    expect(compose([b, call, result, c]).messages.slice(1)).toEqual([call, result]);
    rejectBoth([{ ...notice, content: EXPECTED_RECOVERY_PRESENTATION }], /exact canonical recovery warning/);
  });

  it('projects only the newest uncovered recovery and refusal, each exactly once, without mutating genesis', () => {
    const refusalA = refusalRow(INPUT_A);
    const refusalB = refusalRow(INPUT_B);
    const effectiveHistory: EffectiveCompactedHistoryFacts = historyFacts({
      summaryText: 'prior prose',
      requiredModelFacts: {
        latestRecordObservations: [],
        latestRecovery: { sourceMessageId: `${INPUT_A}:model-recovered`, activationInputId: INPUT_A },
        latestContentPolicyRefusal: { markerId: refusalA.id, activationInputId: INPUT_A },
      },
    });
    const increment = [recoveryRow(INPUT_A), recoveryRow(INPUT_B), refusalA, refusalB];
    const composed = compose(increment, { effectiveHistory });
    const rows = composed.messages.slice(2);
    expect(rows.filter((row) => row.content === EXPECTED_RECOVERY_PRESENTATION)).toHaveLength(1);
    const notices = (rows: AgentMessage[]) => compose(rows, { effectiveHistory }).messages.slice(2)
      .map(item => item.kind === 'synthetic_context' ? item.block_identity : item.id);
    expect(notices([recoveryRow(INPUT_B)])).toEqual([refusalA.id, `${INPUT_B}:model-recovered`]);
    expect(notices([refusalB])).toEqual([`${INPUT_A}:model-recovered`, refusalB.id]);
    expect(notices(increment)).toEqual([`${INPUT_B}:model-recovered`, refusalB.id]);
    expect(rows.filter((row) => row.content === contentPolicyRefusalProjectionText(SESSION, refusalB.id))).toHaveLength(1);
    expect(JSON.stringify(composed)).not.toContain('RAW-REFUSAL');
    expect(effectiveHistory.requiredModelFacts.latestRecovery!.sourceMessageId).toBe(`${INPUT_A}:model-recovered`);
    expect(refine(increment)).toEqual([
      { kind: 'message:recovery_notice', identity: `${INPUT_B}:model-recovered`, role: 'system', content: EXPECTED_RECOVERY_PRESENTATION },
      { kind: 'message:refusal_notice', identity: refusalB.id, role: 'user', content: contentPolicyRefusalProjectionText(SESSION, refusalB.id) },
    ]);
    expect(composed.messages[1]).toMatchObject({ origin: 'history_summary', content: expect.stringContaining('\nprior prose'), block_identity: 'genesis-1:compacted-history' });
  });

  it('synthesizes the exact notices from inherited slots when no newer uncovered occurrence exists', () => {
    const recovery = { sourceMessageId: `${INPUT_A}:model-recovered`, activationInputId: INPUT_A };
    const markerId = refusalRow(INPUT_A).id;
    const effectiveHistory: EffectiveCompactedHistoryFacts = historyFacts({
      summaryText: 'accumulated',
      requiredModelFacts: { latestRecovery: recovery, latestContentPolicyRefusal: { markerId, activationInputId: INPUT_A }, latestRecordObservations: [] },
    });
    const composed = compose([], { effectiveHistory });
    const rows = composed.messages.slice(2);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ block_identity: recovery.sourceMessageId, role: 'system', origin: 'recovery_notice', content: EXPECTED_RECOVERY_PRESENTATION });
    expect(rows[1]).toMatchObject({ block_identity: markerId, role: 'user', origin: 'refusal_notice', content: contentPolicyRefusalProjectionText(SESSION, markerId) });
  });

  it('rejects an inherited recovery slot that does not match its activation identity', () => {
    const effectiveHistory: EffectiveCompactedHistoryFacts = historyFacts({ summaryText: 'x', requiredModelFacts: { latestRecovery: { sourceMessageId: 'not-the-identity', activationInputId: INPUT_A }, latestContentPolicyRefusal: null, latestRecordObservations: [] } });
    expect(() => compose([], { effectiveHistory })).toThrow(/does not match its activation identity/);
  });

  it('emits the exact code-owned retry text and never a raw refusal marker body', () => {
    const retry = row({ id: `${INPUT_A}:content-policy-retry`, role: 'user', kind: 'content_policy_retry', content: CONTENT_POLICY_RETRY_TEXT });
    const refusal = refusalRow(INPUT_A);
    const composed = compose([retry, refusal]);
    const rows = composed.messages;
    expect(rows.filter((row) => row.content === CONTENT_POLICY_RETRY_TEXT)).toHaveLength(1);
    expect(rows.at(-1)).toMatchObject({ block_identity: retry.id, role: 'user', origin: 'retry_notice' });
    expect(JSON.stringify(composed)).not.toContain('RAW-REFUSAL');
    expect(refine([retry, refusal])).toEqual([
      { kind: 'message:refusal_notice', identity: refusal.id, role: 'user', content: contentPolicyRefusalProjectionText(SESSION, refusal.id) },
      { kind: 'message:retry_notice', identity: retry.id, role: 'user', content: CONTENT_POLICY_RETRY_TEXT },
    ]);
  });
});

describe('tool bundle indivisibility', () => {
  it('scopes decoded guidance by tool across audiences and failures without losing data or evidence', () => {
    const guidance = '😀\n"\\';
    const show_once = [{ start: 0, end: guidance.length }];
    const evidence = { kind: 'canonical_locator', locator: 'card://project/version/3#entry=e1', sha256: 'a'.repeat(64) } as const;
    const pair = (id: string, tool: string, success: boolean, locator = false) => {
      const template = locator ? EVIDENCE_ONLY_LOCATOR_TEMPLATE : OPERATIONAL_RESULT_POLICY_TEMPLATE;
      const content = canonicalJson({ success, guidance, data: { guidance }, ...(!success && { error: id }) });
      const result = resultRow(INPUT_A, id, tool, content, template, locator ? evidence : undefined);
      return [callRow(INPUT_A, id, tool, template), agentMessageSchema.parse({
        ...result, context_policy: { ...result.context_policy, show_once },
      })];
    };
    const rows = [...pair('one', 'read', true, true), ...pair('two', 'read', false), ...pair('three', 'other', true)];
    const projected = compose(rows).messages.slice(1);
    expect(projected.filter(item => item.kind === 'tool_call')).toEqual(rows.filter(item => item.kind === 'tool_call'));
    expect(projected.filter(item => item.kind === 'tool_result').map(item => JSON.parse(item.content))).toEqual([
      { success: true, guidance, data: { guidance } },
      { success: false, error: 'two', data: { guidance } },
      { success: true, guidance, data: { guidance } },
    ]);
    expect(projected[1]).toMatchObject({ context_policy: { evidence } });
    expect(refine(rows)).toMatchObject([
      { kind: 'evidence:canonical_locator' }, { kind: 'tool_arguments:read' },
      { content: canonicalJson({ success: false, error: 'two', data: { guidance } }), marks: { guidance, show_once, scope: 'tool:read' } },
      { kind: 'tool_arguments:other' }, { marks: { guidance, show_once, scope: 'tool:other' } },
    ]);
  });

  it('projects resolver arguments into both model audiences after pairing the original rows', () => {
    const tool = 'resolve_workspace_url';
    const sentinel = 'synthetic-composition-workspace-private';
    const locator = 'project:///space%20%2A%3F%23%25.txt';
    const success = '{"success":true,"data":{"kind":"file","path":"/fixture/space *?#%.txt","directory":"/fixture"}}';
    const failure = '{"success":false,"error":"Workspace URL rejected."}';
    const safeArgs = '{"url":"[OMITTED_WORKSPACE_URL]"}';
    const template = { ...OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE, settledAudience: 'primary_and_summarizer' } as const;
    for (const [encoded, expected, result] of [
      [JSON.stringify({ url: locator }), JSON.stringify({ url: locator }), success],
      [JSON.stringify({ url: `https://reader:${sentinel}@example.test/?q=${sentinel}` }), safeArgs, failure],
      [JSON.stringify({ url: { nested: sentinel } }), safeArgs, failure],
      [JSON.stringify({ url: locator, [sentinel]: true }), safeArgs, failure],
      [JSON.stringify([sentinel]), safeArgs, failure],
      [`{"url":"${sentinel}"`, safeArgs, failure],
    ]) {
      const call = callRow(INPUT_A, 'resolver-call', tool, template, encoded);
      const settled = resultRow(INPUT_A, 'resolver-call', tool, result, template,
        result === success ? { kind: 'observational_query', observedSha256: sha256Hex(result) } : undefined);
      const original = JSON.stringify([call, settled]);
      const composed = compose([call, settled]);
      const primary = composed.messages.slice(-2);
      expect(primary[0]).toMatchObject({ id: call.id, tool_call_id: 'resolver-call' });
      expect(JSON.parse(primary[0]!.content).tool_calls[0].function).toEqual({ name: tool, arguments: expected });
      expect(primary[1]).toEqual(settled);
      const components = refine([call, settled]);
      expect(components).toEqual([
        { identity: `${INPUT_A}:resolver-call:arguments`, kind: `tool_arguments:${tool}`, role: 'assistant', content: expected },
        { identity: `${INPUT_A}:resolver-call:result`, kind: `tool_result:${tool}`, role: 'user', content: result },
      ]);
      expect(JSON.stringify([primary, components])).not.toContain(sentinel);
      expect(JSON.stringify([call, settled])).toBe(original);
    }
  });

  it('projects one indivisible settled bundle and keeps an unmatched final call visible but uncoverable', () => {
    const resultContent = JSON.stringify({ success: true, data: { card: 'a' } });
    const observed = createHash('sha256').update(resultContent, 'utf8').digest('hex');
    const rows = [
      callRow(INPUT_A, 'call-1'),
      resultRow(INPUT_A, 'call-1', 'get_card', resultContent, OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE, { kind: 'observational_query', observedSha256: observed }),
      callRow(INPUT_A, 'call-2'),
    ];
    const composed = compose(rows);
    expect(composed.messages.slice(1)).toEqual(rows);
    expect(refine(rows)).toEqual([
      { kind: 'tool_arguments:get_card', identity: `${INPUT_A}:call-1:arguments`, role: 'assistant', content: '{"id":"card-a"}' },
      { kind: 'tool_result:get_card', identity: `${INPUT_A}:call-1:result`, role: 'user', content: resultContent },
    ]);
  });

  it('pairs interleaved calls by source when the provider repeats an ID and results arrive in reverse', () => {
    const template = OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE;
    const pair = (source: string, path: string) => {
      const content = canonicalJson({ success: true, data: path });
      return [
        callRow(source, 'same', 'read', template, JSON.stringify({ path })),
        resultRow(source, 'same', 'read', content, template, { kind: 'observational_query', observedSha256: sha256Hex(content) }),
      ] as const;
    };
    const a = pair(INPUT_A, 'one');
    const b = pair(INPUT_B, 'two');
    const rows = [a[0], b[0], b[1], a[1]];
    expect(compose(rows).messages.slice(1)).toEqual(rows);
    expect(refine(rows).map(({ identity, content }) => [identity, content])).toEqual([
      [`${INPUT_B}:same:arguments`, '{"path":"two"}'], [`${INPUT_B}:same:result`, b[1].content],
      [`${INPUT_A}:same:arguments`, '{"path":"one"}'], [`${INPUT_A}:same:result`, a[1].content],
    ]);
  });

  it('requires observational argument JSON only after success and the evidence-kind check', () => {
    const template = OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE;
    const call = callRow(INPUT_A, 'bad-args', 'read', template, '{');
    const content = canonicalJson({ success: false, error: 'invalid' });
    for (const settlementOrigin of ['execution_failed', 'rejected_before_execution'] as const) {
      const result = {
        ...resultRow(INPUT_A, 'bad-args', 'read', content, template),
        context_policy: toolRowPolicies({ content, template, settlementOrigin }).result,
      };
      expect(compose([call, result]).messages.slice(1)).toEqual([call, result]);
      expect(refine([call, result]).map(item => item.content)).toEqual(['{', content]);
    }
    const success = '{"success":true}';
    rejectBoth([call, resultRow(INPUT_A, 'bad-args', 'read', success, template)], /requires observational settled evidence/);
    const observed = resultRow(INPUT_A, 'bad-args', 'read', success, template,
      { kind: 'observational_query', observedSha256: sha256Hex(success) });
    rejectBoth([call, observed], new RegExp(`Tool call '${call.id}' has malformed JSON arguments`));
  });

  it('emits only the bounded typed evidence representation for evidence-only bundles', () => {
    const resultContent = JSON.stringify({ success: true, data: {} });
    const call = callRow(INPUT_A, 'call-9', 'get_card_version', EVIDENCE_ONLY_LOCATOR_TEMPLATE);
    const result = resultRow(INPUT_A, 'call-9', 'get_card_version', resultContent, EVIDENCE_ONLY_LOCATOR_TEMPLATE, { kind: 'canonical_locator', locator: 'card://project/version/3#entry=e1', sha256: 'a'.repeat(64) });
    const composed = compose([call, result]);
    expect(composed.messages.slice(1)).toEqual([call, result]);
    expect(refine([call, result])).toEqual([{ kind: 'evidence:canonical_locator', identity: call.id, role: 'user', content: canonicalJson({ kind: 'canonical_locator', locator: 'card://project/version/3#entry=e1', sha256: 'a'.repeat(64) }) }]);
  });

  it('does not impose primary process validation or ordinary bundle parsing on evidence-only sources', () => {
    const evidence = { kind: 'canonical_locator', locator: 'card://project/version/3#entry=e1', sha256: 'a'.repeat(64) } as const;
    for (const tool of ['read', 'run_command']) {
      const call = callRow(INPUT_A, 'evidence', tool, EVIDENCE_ONLY_LOCATOR_TEMPLATE);
      const result = resultRow(INPUT_A, 'evidence', tool, '{"success":true,"extra":1}', EVIDENCE_ONLY_LOCATOR_TEMPLATE, evidence);
      expect(refine([call, result])).toEqual([
        { identity: call.id, kind: 'evidence:canonical_locator', role: 'user', content: canonicalJson(evidence) },
      ]);
      if (tool === 'run_command') expect(() => compose([call, result])).toThrow();
      else expect(compose([call, result]).messages.slice(1)).toEqual([call, result]);
    }
  });

  it('fails fast on results without their call and on repeated composite identities', () => {
    const resultContent = JSON.stringify({ success: true });
    const orphan = resultRow(INPUT_A, 'call-x', 'get_card', resultContent, OPERATIONAL_RESULT_POLICY_TEMPLATE);
    rejectBoth([orphan], /settles no prior unmatched tool call/);
    const call = callRow(INPUT_A, 'call-1', 'get_card', OPERATIONAL_RESULT_POLICY_TEMPLATE);
    const result = resultRow(INPUT_A, 'call-1', 'get_card', resultContent, OPERATIONAL_RESULT_POLICY_TEMPLATE);
    rejectBoth([call, call], /repeats the composite identity/);
    rejectBoth([call, result, call], /repeats the composite identity/);
    rejectBoth([call, result, result], /settles no prior unmatched tool call/);
    rejectBoth([{ ...call, tool_call_id: undefined }], /missing its composite identity/);
    rejectBoth([call, { ...result, tool_call_id: undefined }], /missing its composite identity/);
    rejectBoth([{ ...call, id: 'bad' }], /Malformed tool_call/);
    rejectBoth([call, { ...result, id: 'bad' }], /Malformed tool_result/);
    rejectBoth([call, { ...result, tool: 'other' }], /does not name/);
    rejectBoth([callRow(INPUT_A, 'call-1'), result], /policy template hash/);
    rejectBoth([callRow(INPUT_A, 'call-1'), { ...result, content: '{' }], /policy template hash/);
    rejectBoth([callRow(INPUT_A, 'call-1'), resultRow(INPUT_A, 'call-1', 'get_card', resultContent, OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE)], /observational settled evidence/);
    const invalid = { ...call, content: '{}' };
    expect(compose([invalid]).messages.slice(1)).toEqual([invalid]);
    expect(refine([invalid])).toEqual([]);
    rejectBoth([invalid, result], /must have exactly one entry in tool_calls/);
    rejectBoth([{ ...invalid, tool: 'resolve_workspace_url' }], /must have exactly one entry in tool_calls/);
    for (const content of ['{"success":true,"extra":1}', '{"success":true,"content":[{"type":"text","text":1}]}'])
      rejectBoth([call, resultRow(INPUT_A, 'call-1', 'get_card', content, OPERATIONAL_RESULT_POLICY_TEMPLATE)]);
    rejectBoth([row({ id: 'invalid', role: 'tool', kind: 'text', content: 'bad' })], /tool role/);
    rejectBoth([{ ...call, session_id: 'agent:analyst:global' }], /belongs to another session/);
  });

  it('keeps text-only settlements as exact argument and full result strings without attachments', () => {
    const blocks = [{ type: 'text', text: '' }, { type: 'text', text: 'next' }];
    const content = JSON.stringify({ success: true, data: 1, content: blocks });
    const rows = [
      callRow(INPUT_A, 'blocks', 'read', OPERATIONAL_RESULT_POLICY_TEMPLATE, ''),
      resultRow(INPUT_A, 'blocks', 'read', content, OPERATIONAL_RESULT_POLICY_TEMPLATE),
    ];
    expect(compose(rows).messages.slice(1)).toEqual(rows);
    expect(refine(rows)).toStrictEqual([
      { kind: 'tool_arguments:read', identity: `${INPUT_A}:blocks:arguments`, role: 'assistant', content: '' },
      { kind: 'tool_result:read', identity: `${INPUT_A}:blocks:result`, role: 'user', content },
    ]);
  });
});

it('reopens two-count Webfetch history for primary and summarizer composition', () => {
  const projectRoot = mkdtempSync(join(tmpdir(), 'retained-webfetch-result-'));
  const sessionId = 'agent:analyst:global';
  const toolName = 'webfetch';
  const toolCallId = 'webfetch-fixture';
  const url = 'https://example.test/retained';
  const head = 'Retained café';
  const total = Buffer.byteLength(head, 'utf8');
  const oldData = {
    kind: 'text', redacted_url: url, status: 200, headers: { 'content-type': 'text/plain' },
    head, head_utf8_bytes: total, redacted_text_utf8_bytes: total, fetched_text_utf8_bytes: total,
    head_complete: true, fetch_truncated: false,
  };
  const { redacted_text_utf8_bytes: _removed, ...currentData } = oldData;
  expect(WebfetchTextDataSchema.safeParse(oldData).success).toBe(false);
  expect(WebfetchTextDataSchema.parse(currentData)).toEqual(currentData);
  const resultContent = settledSuccessBytes(oldData);

  try {
    initProjectTree(projectRoot);
    const surface = buildInvocationSurfaceFixture('analyst', [
      bindToolProvider('web', webToolBinders('global'), { projectRoot, agentName: 'analyst' }),
    ]);
    const tool = surface.tools.get(toolName)!;
    const resultPolicy = compileInvocationToolContract(llmToolDefinition(tool), tool.resultPolicyTemplate);
    appendConversationBatch({ projectRoot }, buildGlobalAgentIngressRows(
      sessionId, INPUT_A, 'Fetch the synthetic text fixture.', { kind: 'not_applicable', reason: 'non_model_ingress' },
    ));
    appendLlmTurnToolCallBatch({ projectRoot }, { sessionId, inputId: INPUT_A } as Parameters<typeof appendLlmTurnToolCallBatch>[1], [{ toolCall: {
      id: toolCallId, type: 'function', function: { name: toolName, arguments: JSON.stringify({ url }) },
    }, resultPolicy: resultPolicy }]);
    appendToolResults({ projectRoot }, [{ block_index: 0,
      session_id: sessionId, source_input_id: INPUT_A, tool_call_id: toolCallId,
      tool_name: toolName, resultPolicy, settlement: {
        kind: 'executed',
        execution: { providerOutcome: toolSucceeded(oldData), evidence: { kind: 'none' } },
      },
    }]);

    const reopened = readCurrentConversationSegment(projectRoot, sessionId)!;
    const retained = reopened.rows.filter(row => row.kind === 'tool_result');
    expect(retained.map(row => row.content)).toEqual([resultContent]);
    expect(retained[0]?.context_policy).toMatchObject({ settlement_origin: 'executed' });
    const composed = composeContextProjection({
      sourceSessionId: reopened.conversation.sourceSessionId,
      effectiveHistory: null,
      dynamicBlocks: [],
      uncoveredRows: reopened.conversation.sourceRows,
    });
    const primary = composed.messages.filter(row => row.kind === 'tool_result');
    expect(primary.map(row => row.content)).toEqual([resultContent]);
    expect(refine(reopened.conversation.sourceRows, sessionId).filter(entry => entry.kind === `tool_result:${toolName}`)).toMatchObject([
      { content: resultContent },
    ]);
  } finally {
    rmSync(projectRoot, { recursive: true, force: true });
  }
});

describe('primary process-result projection', () => {
  it('fits the complete escaped guidance at the byte cap before URL or repeat suppression', () => {
    const data = processData();
    const prefix = '😀\n"\\';
    const spare = DISCOVERY_RESPONSE_MAX_BYTES - Buffer.byteLength(settledSuccessBytes(data, { text: prefix }));
    const guidance = joinRenderedText([{ text: prefix + 'x'.repeat(spare), show_once: true }]);
    const fit = (value: ProcessToolResult) => {
      const bytes = settledSuccessBytes(value, guidance);
      if (Buffer.byteLength(bytes) > DISCOVERY_RESPONSE_MAX_BYTES) throw new Error('Over cap');
      return bytes;
    };
    const exact = fit(data);
    expect(Buffer.byteLength(exact)).toBe(DISCOVERY_RESPONSE_MAX_BYTES);
    const larger = processData({ stdout: 'output!', stdout_bytes: 7 });
    expect(() => fit(larger)).toThrow('Over cap');
    const pair = (id: string, content: string) => {
      const template = OPERATIONAL_RESULT_POLICY_TEMPLATE;
      const result = resultRow(id, 'process', 'run_command', content, template);
      return [
        callRow(id, 'process', 'run_command', template, '{}'),
        agentMessageSchema.parse({ ...result, context_policy: { ...result.context_policy, show_once: guidance.show_once } }),
      ];
    };
    const first = pair(INPUT_A, exact);
    const projected = compose([...first, ...pair(INPUT_B, exact)]).messages
      .filter(message => message.kind === 'tool_result').map(message => JSON.parse(message.content));
    const { stdout_url: _removed, ...inline } = data;
    expect(projected).toEqual([{ success: true, data: inline, guidance: guidance.text }, { success: true, data: inline }]);
    expect(() => compose([...first, ...pair(INPUT_B, settledSuccessBytes(larger, guidance))])).toThrow(/provider-envelope byte limit/);
  });

  it('composes the exact bounded stdout from a bound producer after settlement and reopening', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'primary-process-result-'));
    const sessionId = 'agent:analyst:global';
    const toolName = 'run_command';
    const toolCallId = 'run-fixture';
    const suffix = ' token=ordinary-example sk-[REDAC';
    const head = `${'a'.repeat(2_045 - suffix.length)}${suffix}`;
    const output = `${head}🚀after`;
    const script = `process.stdout.write(${JSON.stringify(output)});`;
    const args = { command: `${quoteBashWord(process.execPath)} -e ${quoteBashWord(script)}`, timeout_ms: 5_000 };
    try {
      initProjectTree(projectRoot);
      const processes = createTestProcessRunner(projectRoot);
      const surface = buildInvocationSurfaceFixture('analyst', [
        bindToolProvider('process', processToolBinders('global'), {
          projectRoot, processRunner: processes.processRunner,
          directScope: createTestDirectProcessScope(processes, 'operator_session'),
          category: 'operator_session', ownerId: sessionId, ownerKind: 'operator',
        }),
      ]);
      const tool = surface.tools.get(toolName)!;
      const resultPolicy = compileInvocationToolContract(llmToolDefinition(tool), tool.resultPolicyTemplate);
      appendConversationBatch({ projectRoot }, buildGlobalAgentIngressRows(
        sessionId, INPUT_A, 'Run the inert output fixture.', { kind: 'not_applicable', reason: 'non_model_ingress' },
      ));
      appendLlmTurnToolCallBatch({ projectRoot }, { sessionId, inputId: INPUT_A } as Parameters<typeof appendLlmTurnToolCallBatch>[1], [{ toolCall: {
        id: toolCallId, type: 'function', function: { name: toolName, arguments: JSON.stringify(args) },
      }, resultPolicy: resultPolicy }]);
      const settlement = await invokeToolForLlm(surface, toolName, args,
        testLlmToolInvocationContext({ sessionId, sourceInputId: INPUT_A, toolCallId, toolName }));
      const facts = appendToolResults({ projectRoot }, [{ block_index: 0,
        session_id: sessionId, source_input_id: INPUT_A, tool_call_id: toolCallId,
        tool_name: toolName, resultPolicy, settlement,
      }])[0]!;
      expect(facts.settlementOrigin).toBe('executed');
      expect(facts.providerResult).toMatchObject({
        success: true,
        data: {
          status: 'exited', exit_code: 0,
          stdout: head, stdout_complete: false, stdout_bytes: Buffer.byteLength(output),
          stderr: '', stderr_complete: true, stderr_bytes: 0,
        },
      });
      if (!facts.providerResult.success) throw new Error('Expected successful fixture output.');
      const settledData = facts.providerResult.data as ProcessToolResult;
      const { stderr_url: _omitted, ...primaryData } = settledData;
      const reopened = readCurrentConversationSegment(projectRoot, sessionId)!;
      expect(reopened.index.format_version).toBe(17);
      expect(reopened.genesis.format_version).toBe(17);
      const retained = reopened.rows.filter(message => message.kind === 'tool_result');
      expect(retained.map(message => message.content)).toEqual([settledSuccessBytes(settledData)]);
      const primary = providerConversationProjection(reopened.conversation, []).messages.filter(message => message.kind === 'tool_result');
      expect(primary.map(message => message.content)).toEqual([settledSuccessBytes(primaryData)]);
    } finally {
      await cleanupTestProcessRunners(projectRoot);
      rmSync(projectRoot, { recursive: true, force: true });
    }
  });

  it.each(['run_command', 'wait_process', 'kill_process'] as const)('omits each eligible URL independently for %s without changing durable or summarizer bytes', (tool) => {
    const data = processData();
    const equivalentDataJson = JSON.stringify(data).replace('"output"', '"\\u006futput"');
    const sourceContent = ` { "data" : ${equivalentDataJson}, "success" : true } `;
    const rows = processRows(tool, data, sourceContent);
    const original = structuredClone(rows[1]);
    const provider = compose(rows);
    const copied = provider.messages.find((message) => message.kind === 'tool_result');
    if (!copied || copied.kind === 'synthetic_context') throw new Error('Missing projected process result.');
    const parsed = JSON.parse(copied.content) as { success: true; data: Record<string, unknown> };

    expect(parsed.data).not.toHaveProperty('stdout_url');
    expect(parsed.data.stderr_url).toBe(data.stderr_url);
    expect(copied.content).toBe(canonicalJson(parsed));
    expect(copied.context_policy).toEqual({ ...rows[1].context_policy, result_content_sha256: sha256Hex(copied.content) });
    expect(agentMessageSchema.parse(copied)).toEqual(copied);
    expect(rows[1]).toEqual(original);
    expect(refine(rows).at(-1)).toMatchObject({ kind: `tool_result:${tool}`, content: sourceContent });
  });

  it('retains both URLs for a running result and still canonicalizes the provider copy', () => {
    const data = processData({ status: 'running', exit_code: null, stdout_complete: true, stderr_complete: true });
    const sourceContent = `${' '.repeat(33_000)}${JSON.stringify({ data, success: true })}`;
    const rows = processRows('wait_process', data, sourceContent);
    const composed = compose(rows);
    const copied = composed.messages.find((message): message is AgentMessage => message.kind === 'tool_result')!;

    expect(copied.content).toBe(settledSuccessBytes(data));
    expect(Buffer.byteLength(copied.content, 'utf8')).toBeLessThan(32_768);
    expect(JSON.parse(copied.content).data).toEqual(data);
    expect(rows[1].content).toBe(sourceContent);
    expect(refine(rows).at(-1)).toMatchObject({ content: sourceContent });
  });

  it.each(['failed', 'killed'] as const)('treats %s as done for independently complete stream omission', (status) => {
    const data = processData({ status, stderr_complete: true });
    const rows = processRows('wait_process', data);
    const copied = compose(rows).messages.find((message) => message.kind === 'tool_result')!;
    const projected = (JSON.parse(copied.content) as { data: Record<string, unknown> }).data;
    expect(projected).not.toHaveProperty('stdout_url');
    expect(projected).not.toHaveProperty('stderr_url');
  });

  it('omits both eligible URLs from padded retained JSON while preserving prepared and retained instruction context', () => {
    const data = processData({ stderr_complete: true });
    const sourceContent = `\n${' '.repeat(33_000)}{ "data": ${JSON.stringify(data)}, "success": true }`;
    const rows = processRows('run_command', data, sourceContent);
    const retained = agentMessageSchema.parse(row({ id: 'retained', role: 'user', kind: 'text', content: 'EXACT RETAINED INSTRUCTION' }));
    const prepared = Object.freeze(dynamicBlock('prepared', { role: 'system', content: 'EXACT PREPARED PREFIX' }));
    const effectiveHistory: EffectiveCompactedHistoryFacts = {
      ...historyFacts({ summaryText: 'prior', requiredModelFacts: { latestRecovery: null, latestContentPolicyRefusal: null, latestRecordObservations: [] } }),
      protectedPrompts: [{ source: { segmentVersion: 2, rowIndex: 7 }, message: retained }],
    };
    const provider = compose(rows, { effectiveHistory, dynamicBlocks: [prepared] });
    const copied = provider.messages.find((message): message is AgentMessage => message.kind === 'tool_result')!;
    const copiedData = (JSON.parse(copied.content) as { data: Record<string, unknown> }).data;
    const expectedData: Record<string, unknown> = { ...data };
    delete expectedData.stdout_url;
    delete expectedData.stderr_url;

    expect(copiedData).not.toHaveProperty('stdout_url');
    expect(copiedData).not.toHaveProperty('stderr_url');
    expect(copied.content).toBe(canonicalJson({ success: true, data: expectedData }));
    expect(Buffer.byteLength(copied.content, 'utf8')).toBeLessThan(Buffer.byteLength(settledSuccessBytes(data), 'utf8'));
    expect(provider.messages.map((message) => message.kind === 'synthetic_context' ? [message.origin, message.content, message.block_identity] : message.id)).toEqual([
      ['dynamic', prepared.content, prepared.id],
      ['context_boundary', expect.any(String), `${SESSION}:context-boundary`],
      ['history_summary', expect.stringContaining('source segment 1, message covered-prefix-end'), 'genesis-1:compacted-history'],
      ['retained_instruction', retained.content, '2:7:retained'],
      rows[0].id,
      rows[1].id,
    ]);
    expect(rows[1].content).toBe(sourceContent);
    expect(refine(rows).at(-1)).toMatchObject({ content: sourceContent });
    const invalidSourceHash = { ...rows[1], context_policy: { ...rows[1].context_policy, result_content_sha256: '0'.repeat(64) } };
    expect(agentMessageSchema.safeParse(invalidSourceHash).success).toBe(false);
  });

  it('passes failed process results and non-process results through unchanged', () => {
    const failed = canonicalJson({ success: false, error: 'command failed' });
    const process = processRows('kill_process', undefined, failed);
    const otherContent = canonicalJson({ success: true, data: { value: 1 } });
    const other = [
      callRow(INPUT_B, 'call-other', 'get_card', OPERATIONAL_RESULT_POLICY_TEMPLATE, '{}'),
      resultRow(INPUT_B, 'call-other', 'get_card', otherContent, OPERATIONAL_RESULT_POLICY_TEMPLATE),
    ] as const;
    const rows = [...process, ...other];
    const projected = compose(rows);
    expect(projected.messages.filter((message): message is AgentMessage => message.kind === 'tool_result')).toEqual([rows[1], rows[3]]);
  });

  it.each([
    ['oversized stdout', () => processData({ stdout: 'x'.repeat(2_049) })],
    ['oversized stdout lines', () => processData({ stdout: 'x\n'.repeat(31) })],
    ['oversized stderr', () => processData({ stderr: 'x'.repeat(2_049) })],
    ['oversized stderr lines', () => processData({ stderr: 'x\n'.repeat(31) })],
    ['invalid byte count', () => processData({ stdout_bytes: -1 })],
    ['missing URL', () => { const { stdout_url: _removed, ...data } = processData({ stderr_complete: true }); return data; }],
    ['mismatched URL', () => processData({ stderr_complete: true, stdout_url: 'work:///processes/proc-aaaaaaaaaaaa/stdout.log' })],
    ['inconsistent URL directories', () => processData({ stderr_complete: true, stderr_url: `work:///cards/card-a/processes/${PROCESS_ID}/stderr.log` })],
    ['noncanonical URL', () => processData({ stderr_complete: true, stdout_url: `work:///processes/${PROCESS_ID}/stdout.log?raw=1` })],
    ['oversized fixed metadata', () => processData({ stderr_complete: true }, `card-${'a'.repeat(40_000)}`)],
  ])('rejects %s at direct primary use without mutating the canonical row', (_label, makeData) => {
    const rows = processRows('run_command', makeData());
    const original = structuredClone(rows[1]);
    expect(() => compose(rows)).toThrow();
    expect(refine(rows).at(-1)).toMatchObject({ content: original.content });
    expect(rows[1]).toEqual(original);
  });

  it('rejects malformed process ToolResult JSON at direct use', () => {
    const call = callRow(INPUT_A, 'call-malformed', 'run_command', OPERATIONAL_RESULT_POLICY_TEMPLATE, '{}');
    const malformed = resultRow(INPUT_A, 'call-malformed', 'run_command', '{not-json', OPERATIONAL_RESULT_POLICY_TEMPLATE);
    expect(() => compose([call, malformed])).toThrow(SyntaxError);
  });

  it('strictly rejects extra successful ToolResult envelope members', () => {
    const data = processData();
    const content = canonicalJson({ success: true, data, extra: true });
    expect(() => compose(processRows('run_command', data, content))).toThrow();
  });
});

describe('responses private pairs', () => {
  it('keeps the exact private/visible pair in the primary projection and never summarizes the private row', () => {
    const output = [{ type: 'reasoning', encrypted_content: 'opaque' }, { type: 'function_call', call_id: 'call-1', name: 'read', arguments: '{}' }];
    const privateRow = row({
      id: `${INPUT_A}:provider-private:openai-responses`,
      role: 'system',
      kind: 'provider_private',
      content: JSON.stringify({ transport: 'openai-responses', producer_account_id: 'a'.repeat(64), source_input_id: INPUT_A, projection_message_ids: [`${INPUT_A}:tool-call:call-1`], provider: 'openai', model: 'gpt-5.6', output }),
      context_policy: STRUCTURAL_ROW_POLICY.responses_private,
    });
    const visible = { ...callRow(INPUT_A, 'call-1', 'read', UNSUPPORTED_TOOL_RESULT_POLICY_TEMPLATE, '{}'), provider_projection: { kind: 'openai_responses' as const, source_input_id: INPUT_A, private_message_id: privateRow.id, projection_kind: 'assistant_tool_call' as const } };
    const composed = compose([privateRow, visible]);
    expect(composed.messages.slice(1)).toEqual([privateRow, visible]);
    expect(refine([privateRow, visible])).toEqual([]);
    rejectBoth([privateRow]);
    rejectBoth([visible], /missing private row/);
    rejectBoth([privateRow, privateRow, visible], /duplicated/);
    rejectBoth([privateRow, visible, visible], /duplicated/);
    rejectBoth([privateRow, { ...visible, provider_projection: { ...visible.provider_projection, source_input_id: INPUT_B } }], /mismatched/);
    rejectBoth([privateRow, { ...visible, id: 'wrong' }], /not referenced/);
  });
});
