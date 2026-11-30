import type { AgentConversationEntry } from '../../api/types';
import { DURABLE_PRIMARY_CONTENT_POLICY } from '../../api/contracts';
import { canonicalJson } from '../../../../src/schemas/canonical-json';
import { callEnvelope } from './_helpers';
export function entry(id: string, kind: AgentConversationEntry['kind'], content: string, overrides: Partial<AgentConversationEntry> = {}): AgentConversationEntry {
  return { id, session_id: 'agent:analyst:global', role: kind === 'tool_result' ? 'tool' : 'assistant', kind, content, context_policy: DURABLE_PRIMARY_CONTENT_POLICY, round_id: 'r-assistant-0000000000000000000000000000000a', message_index: 0, block_index: 0, timestamp: '2026-10-07T00:00:00Z', ...overrides };
}
export function refusalEntry(id: string): AgentConversationEntry {
  return entry(id, 'content_policy_refusal', canonicalJson({
    type: 'content_policy_refusal',
    source_input_id: '00000000-0000-4000-8000-000000000001',
    candidate: { provider: 'fixture-provider', account: null, model: 'fixture-model' },
  }), { role: 'system', context_policy: { kind: 'structural', behavior: 'content_policy_refusal' } });
}
export function call(name: string, args: Record<string, unknown> = {}, source = 'call', callId = `${name}:${source}`): AgentConversationEntry {
  return entry(`${source}:tool-call:${callId}`, 'tool_call', callEnvelope(name, args, callId), { tool: name, tool_call_id: callId, context_policy: { kind: 'tool_call' } });
}
export function result(name: string, data: unknown, overrides: Partial<AgentConversationEntry> = {}, source = 'call'): AgentConversationEntry {
  const callId = overrides.tool_call_id ?? `${name}:${source}`;
  return entry(`${source}:tool-result:${callId}`, 'tool_result', JSON.stringify({ success: true, data }), { tool: name, tool_call_id: callId, context_policy: { kind: 'tool_result', settlement_origin: 'executed' }, ...overrides });
}
export const processData = { process_id: 'proc-0123456789ab', exit_code: 0, status: 'exited', stdout: 'first\nsecond', stderr: 'warning', stdout_complete: true, stderr_complete: false, stdout_url: 'work:///processes/proc-0123456789ab/stdout.log', stderr_url: 'work:///processes/proc-0123456789ab/stderr.log', stdout_bytes: 12, stderr_bytes: 100 };
export const collection = (items: unknown[], total = items.length) => ({ total, position: { item_index: 0, item_byte_offset: 0 }, returned: items.length, next: null, items });
export const slice = (content: string, offset = 0) => ({ content, utf8_bytes: new TextEncoder().encode(content).length, offset_bytes: offset, next_offset_bytes: offset + new TextEncoder().encode(content).length });
