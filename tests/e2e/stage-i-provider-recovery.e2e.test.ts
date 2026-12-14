import { afterEach, describe, expect, it } from '@jest/globals';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendConversationBatch, readConversation, readCurrentConversationSegment } from '../../src/persistence/conversation-file.js';
import { cardConversationVersionFile, cardConversationVersionIndexFile } from '../../src/persistence/layout.js';
import { EXPECTED_RECOVERY_PRESENTATION } from '../helpers/recovery-presentation.js';
import { stabilizeAgentSession } from '../../src/runtime/actors/conversation-recovery.js';
import { type AgentMessage, type ConversationSessionId, MODEL_RECOVERY_NOTICE_TEXT } from '../../src/schemas/index.js';
import { ACTIVITY_ROW_POLICY, TEXT_ROW_POLICY as TEXT_ROW_POLICY_FIXTURE, toolRowPolicies } from '../helpers/row-policy-fixtures.js';
import { buildContentPolicyRefusalMessage } from '../../src/runtime/actors/content-policy-messages.js';
import { providerConversationProjection } from '../../src/runtime/actors/conversation-session.js';
import { selectLlmProtocolAdapter } from '../../src/agents/llm-protocol-adapter.js';
import { initProjectTree } from '../helpers/canonical-project.js';
import { deterministicRoundId } from '../../src/schemas/round-id-server.js';

const roots: string[] = [];
const source = '11111111-1111-4111-8111-111111111111';
const expectedNotice = {
  id: `${source}:model-recovered`,
  role: 'system',
  kind: 'model_recovered',
  content: MODEL_RECOVERY_NOTICE_TEXT,
  round_id: deterministicRoundId('pre', source),
  message_index: 0,
  block_index: 1,
};

afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });

describe('stable same-session recovery', () => {
  it('settles an ordinary unmatched activate_card call without a reconstructed child candidate as outcome unknown', () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-recovery-'));
    initProjectTree(projectRoot);
    roots.push(projectRoot);
    const sessionId: ConversationSessionId = 'agent:planner:project';
    const base = { context_policy: ACTIVITY_ROW_POLICY, session_id: sessionId, round_id: 'r-pre-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', message_index: 0, block_index: 0, timestamp: '2026-07-15T00:00:00.000Z' };
    const rows: AgentMessage[] = [
      { ...base, id: `${sessionId}:activation:one`, role: 'system', kind: 'activity', content: JSON.stringify({ event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' }, agent_name: 'planner', card_id: 'project', input_id: source, timestamp: base.timestamp }) },
      { ...base, context_policy: toolRowPolicies({ content: '' }).call, id: `${source}:tool-call:call-1`, role: 'assistant', kind: 'tool_call', content: JSON.stringify({ role: 'assistant', tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'activate_card', arguments: JSON.stringify({ card_id: 'card-bbbbbbbbbbbbbbbbbbbbbbbbbbbb' }) } }] }), tool: 'activate_card', tool_call_id: 'call-1', message_index: 1 },
    ];
    appendConversationBatch({ projectRoot }, rows);
    stabilizeAgentSession({ sessionId, conversations: { projectRoot }, terminalToolNames: new Set(['emit_result']) });
    const recovered = readConversation(projectRoot, sessionId).physicalRows;
    expect(recovered).toHaveLength(rows.length + 2);
    const settlement = recovered.at(-2)!;
    expect(settlement.id).toBe(`${source}:tool-result:call-1`);
    expect(settlement).toMatchObject({ role: 'tool', kind: 'tool_result', tool: 'activate_card', tool_call_id: 'call-1' });
    expect(JSON.parse(settlement.content)).toEqual({ success: false, error: 'Runtime activation was interrupted before completion. External or domain effects may or may not have happened.', data: { outcome_unknown: true } });
    expect(recovered.slice(0, rows.length)).toEqual(rows);
    expect(recovered.at(-1)).toMatchObject({ ...expectedNotice, session_id: sessionId });
  });

  it('adds only one recovery notice after a matched nonterminal tool result and is read-only on repetition', () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-recovery-matched-result-'));
    initProjectTree(projectRoot);
    roots.push(projectRoot);
    const sessionId: ConversationSessionId = 'agent:planner:project';
    const timestamp = '2026-07-15T00:00:00.000Z';
    const resultContent = JSON.stringify({ success: true, data: { cards: [] } });
    const base = { session_id: sessionId, round_id: 'r-pre-eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', message_index: 0, block_index: 0, timestamp };
    appendConversationBatch({ projectRoot }, [
      { ...base, context_policy: ACTIVITY_ROW_POLICY, id: `${sessionId}:activation:matched`, role: 'system', kind: 'activity', content: JSON.stringify({ event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' }, agent_name: 'planner', card_id: 'project', input_id: source, timestamp }) },
      { ...base, context_policy: toolRowPolicies({ content: resultContent }).call, id: `${source}:tool-call:list-1`, role: 'assistant', kind: 'tool_call', content: JSON.stringify({ role: 'assistant', tool_calls: [{ id: 'list-1', type: 'function', function: { name: 'list_cards', arguments: '{}' } }] }), tool: 'list_cards', tool_call_id: 'list-1', message_index: 1 },
      { ...base, context_policy: toolRowPolicies({ content: resultContent }).result, id: `${source}:tool-result:list-1`, role: 'tool', kind: 'tool_result', content: resultContent, tool: 'list_cards', tool_call_id: 'list-1', message_index: 2 },
    ] satisfies AgentMessage[]);

    const original = readConversation(projectRoot, sessionId).physicalRows;
    stabilizeAgentSession({ sessionId, conversations: { projectRoot }, terminalToolNames: new Set(['emit_result']) });
    const recovered = readConversation(projectRoot, sessionId).physicalRows;
    expect(recovered).toHaveLength(original.length + 1);
    expect(recovered.slice(0, original.length)).toEqual(original);
    expect(recovered.filter((row) => row.kind === 'tool_result')).toHaveLength(1);
    expect(recovered.filter((row) => row.kind === 'model_recovered')).toHaveLength(1);
    expect(recovered.at(-1)).toMatchObject({ ...expectedNotice, session_id: sessionId });

    const segment = readCurrentConversationSegment(projectRoot, sessionId)!;
    const segmentPath = cardConversationVersionFile(projectRoot, 'project', 'planner', segment.entry.filename);
    const indexPath = cardConversationVersionIndexFile(projectRoot, 'project', 'planner');
    const segmentBefore = readFileSync(segmentPath);
    const indexBefore = readFileSync(indexPath);
    stabilizeAgentSession({ sessionId, conversations: { projectRoot }, terminalToolNames: new Set(['emit_result']) });
    expect(readFileSync(segmentPath)).toEqual(segmentBefore);
    expect(readFileSync(indexPath)).toEqual(indexBefore);
    expect(readConversation(projectRoot, sessionId).physicalRows).toEqual(recovered);
  });

  it.each<ConversationSessionId>([
    'agent:planner:project',
    'agent:reviewer:project',
  ])('treats pending-notification settlement as an interrupted continuation for %s', (sessionId) => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-recovery-prefix-'));
    initProjectTree(projectRoot);
    roots.push(projectRoot);
    const base = { context_policy: ACTIVITY_ROW_POLICY, session_id: sessionId, round_id: 'r-pre-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', message_index: 0, block_index: 0, timestamp: '2026-07-15T00:00:00.000Z' };
    appendConversationBatch({ projectRoot }, [
      { ...base, id: `${sessionId}:activation:one`, role: 'system', kind: 'activity', content: JSON.stringify({ event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' }, agent_name: sessionId.split(':')[1], card_id: sessionId.split(':').slice(2).join(':'), input_id: source, timestamp: base.timestamp }) },
      { ...base, context_policy: toolRowPolicies({ content: '' }).call, id: `${source}:tool-call:emit-1`, role: 'assistant', kind: 'tool_call', content: JSON.stringify({ role: 'assistant', tool_calls: [{ id: 'emit-1', type: 'function', function: { name: 'emit_result', arguments: '{}' } }] }), tool: 'emit_result', tool_call_id: 'emit-1', message_index: 1 },
      { ...base, context_policy: toolRowPolicies({ content: JSON.stringify({ success: false, error: 'deferred', data: { reason: 'pending_notifications' } }) }).result, id: `${source}:tool-result:emit-1`, role: 'tool', kind: 'tool_result', content: JSON.stringify({ success: false, error: 'deferred', data: { reason: 'pending_notifications' } }), tool: 'emit_result', tool_call_id: 'emit-1', message_index: 2 },
    ] satisfies AgentMessage[]);

    const original = readConversation(projectRoot, sessionId).physicalRows;
    stabilizeAgentSession({ sessionId, conversations: { projectRoot }, terminalToolNames: new Set(['emit_result']) });
    const recovered = readConversation(projectRoot, sessionId).physicalRows;
    expect(recovered).toHaveLength(original.length + 1);
    expect(recovered.slice(0, original.length)).toEqual(original);
    expect(recovered.filter((row) => row.kind === 'tool_result')).toHaveLength(1);
    expect(JSON.parse(recovered.at(-2)!.content)).toEqual({ success: false, error: 'deferred', data: { reason: 'pending_notifications' } });
    expect(recovered.filter((row) => row.kind === 'model_recovered')).toHaveLength(1);
    expect(recovered.at(-1)).toMatchObject({ ...expectedNotice, session_id: sessionId });
  });

  it('projects the synthetic failed settlement and recovery notice through Generic, Chat, Codex, and Responses', () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-recovery-transports-'));
    initProjectTree(projectRoot);
    roots.push(projectRoot);
    const sessionId: ConversationSessionId = 'agent:planner:project';
    const base = { context_policy: ACTIVITY_ROW_POLICY, session_id: sessionId, round_id: 'r-pre-cccccccccccccccccccccccccccccccc', message_index: 0, block_index: 0, timestamp: '2026-07-15T00:00:00.000Z' };
    appendConversationBatch({ projectRoot }, [
      { ...base, id: `${sessionId}:activation:one`, role: 'system', kind: 'activity', content: JSON.stringify({ event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' }, agent_name: 'planner', card_id: 'project', input_id: source, timestamp: base.timestamp }) },
      { ...base, context_policy: toolRowPolicies({ content: '' }).call, id: `${source}:tool-call:call-1`, role: 'assistant', kind: 'tool_call', content: JSON.stringify({ role: 'assistant', tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'read', arguments: '{}' } }] }), tool: 'read', tool_call_id: 'call-1', message_index: 1 },
    ] satisfies AgentMessage[]);
    stabilizeAgentSession({ sessionId, conversations: { projectRoot }, terminalToolNames: new Set(['emit_result']) });
    const providerConversation = providerConversationProjection(readConversation(projectRoot, sessionId), []);
    const generic = providerConversation.messages;
    const notices = generic.filter(row => row.kind === 'synthetic_context' && row.origin === 'recovery_notice');
    const failed = generic.find((row) => row.kind === 'tool_result');
    if (!failed || failed.kind === 'synthetic_context') throw new Error('Expected a canonical recovered tool-result row.');
    expect(failed.id).toBe(`${source}:tool-result:call-1`);
    expect(JSON.parse(failed.content)).toMatchObject({ success: false, data: { outcome_unknown: true } });
    expect(notices).toEqual([expect.objectContaining({ role: 'system', block_identity: `${source}:model-recovered`, content: EXPECTED_RECOVERY_PRESENTATION })]);

    const options = { providerSessionId: 'synthetic-provider-session', inputId: 'wire-check', contract_id: 'test.v1', contractName: 'test', tools: [], tool_choice: 'auto' as const, terminalToolOffered: [], temperature: 0, max_tokens: 10 };
    const codex = selectLlmProtocolAdapter('openai-codex-backend').buildRequestBody({
      candidate: { provider: 'openai-codex', model: 'gpt-test', account: 'default' },
      systemPrompt: 'system',
      providerConversation,
      options,
      capabilities: { transportProtocol: 'openai-codex-backend', imageInput: false, toolsMode: 'native', exclusiveToolChoiceSupport: 'parallel_off', quirks: [] },
    });
    expect(codex.input).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'function_call', call_id: 'call-1' }),
      expect.objectContaining({ type: 'function_call_output', call_id: 'call-1', output: failed.content }),
    ]));
    const responses = selectLlmProtocolAdapter('openai-responses').buildRequestBody({
      candidate: { provider: 'openai', model: 'gpt-test', account: 'default' },
      systemPrompt: 'system',
      providerConversation,
      options,
      capabilities: { transportProtocol: 'openai-responses', imageInput: false, toolsMode: 'native', exclusiveToolChoiceSupport: 'native', quirks: [] },
    });
    expect(responses.input).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'function_call', call_id: 'call-1' }),
      expect.objectContaining({ type: 'function_call_output', call_id: 'call-1', output: failed.content }),
    ]));
    const chat = selectLlmProtocolAdapter('openai-chat-completions').buildRequestBody({
      candidate: { provider: 'openai', model: 'gpt-test', account: 'default' },
      systemPrompt: 'system',
      providerConversation,
      options,
      capabilities: { transportProtocol: 'openai-chat-completions', imageInput: false, toolsMode: 'native', exclusiveToolChoiceSupport: 'native', quirks: [] },
    });
    expect(chat.messages).toEqual(expect.arrayContaining([
      expect.objectContaining({ role: 'assistant', tool_calls: [expect.objectContaining({ id: 'call-1' })] }),
      { role: 'tool', content: failed.content, tool_call_id: 'call-1' },
      { role: 'system', content: EXPECTED_RECOVERY_PRESENTATION },
    ]));
    for (const wire of [chat.messages, responses.input, codex.input]) {
      expect(JSON.stringify(wire).split(EXPECTED_RECOVERY_PRESENTATION)).toHaveLength(2);
      expect(JSON.stringify(wire)).not.toContain(MODEL_RECOVERY_NOTICE_TEXT);
    }
  });

  it('treats one exact final content-policy refusal marker as clean and rejects rows after it', () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-refusal-recovery-')); initProjectTree(projectRoot); roots.push(projectRoot);
    const sessionId: ConversationSessionId = 'agent:planner:project';
    const timestamp = '2026-07-26T00:00:00.000Z';
    const activation: AgentMessage = { context_policy: ACTIVITY_ROW_POLICY, session_id: sessionId, id: `${sessionId}:activation:one`, role: 'system', kind: 'activity', content: JSON.stringify({ event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' }, agent_name: 'planner', card_id: 'project', input_id: source, timestamp }), round_id: 'r-pre-dddddddddddddddddddddddddddddddd', message_index: 0, block_index: 0, timestamp };
    const marker = buildContentPolicyRefusalMessage({ sessionId, sourceInputId: source, candidate: { provider: 'test', account: null, model: 'model' }, providerResponse: 'raw' });
    appendConversationBatch({ projectRoot }, [activation, marker]);
    const before = readConversation(projectRoot, sessionId).physicalRows;
    stabilizeAgentSession({ sessionId, conversations: { projectRoot }, terminalToolNames: new Set(['emit_result']) });
    expect(readConversation(projectRoot, sessionId).physicalRows).toEqual(before);
    expect(readConversation(projectRoot, sessionId).sourceRows.at(-1)?.kind).toBe('content_policy_refusal');
    const after = { ...marker, context_policy: TEXT_ROW_POLICY_FIXTURE, id: 'after-marker', kind: 'text' as const, role: 'user' as const, content: 'invalid suffix' };
    appendConversationBatch({ projectRoot }, [after]);
    expect(() => stabilizeAgentSession({ sessionId, conversations: { projectRoot }, terminalToolNames: new Set(['emit_result']) })).toThrow(/rows after or colliding/);
  });

});
