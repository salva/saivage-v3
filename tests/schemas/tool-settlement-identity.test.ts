import { describe, expect, it } from '@jest/globals';
import { sourceInputIdFromToolResultMessageId } from '../../src/schemas/message-identity.js';
import { agentMessageSchema } from '../../src/schemas/index.js';
import { sha256Hex } from '../../src/schemas/sha256.js';
import { toolCallRowPolicy, toolResultRowPolicy } from '../helpers/row-policy-fixtures.js';
import { createHash } from 'node:crypto';

const source = '11111111-1111-4111-8111-111111111111';

describe('tool settlement identity', () => {
  it('requires the batch size independently of the committed result template', () => {
    const policy = toolCallRowPolicy();
    const row = { id: `${source}:tool-call:call-1`, session_id: 'agent:planner:project',
      role: 'assistant', kind: 'tool_call', tool: 'read', tool_call_id: 'call-1',
      content: JSON.stringify({ role: 'assistant', tool_calls: [{ type: 'function', id: 'call-1', function: { name: 'read', arguments: '' } }] }),
      round_id: `r-assistant-${'1'.repeat(32)}`, message_index: 1, block_index: 0, timestamp: '2026-07-15T00:00:00.000Z' };
    for (const batch_size of [undefined, null, 0, 1.5, '2', 17, 1, 16])
      expect(agentMessageSchema.safeParse({ ...row, context_policy: { ...policy, batch_size } }).success)
        .toBe(batch_size === 1 || batch_size === 16);
  });
  it('uses only the original call source UUID and provider tool call id', () => {
    expect(sourceInputIdFromToolResultMessageId(`${source}:tool-result:call-1`, 'call-1')).toBe(source);
    expect(agentMessageSchema.parse({ id: `${source}:tool-result:call-1`, context_policy: toolResultRowPolicy({ content: '{"success":true}', callPolicySha256: '0'.repeat(64) }), session_id: 'agent:planner:project', role: 'tool', kind: 'tool_result', content: '{"success":true}', tool: 'emit_result', tool_call_id: 'call-1', round_id: 'r-user-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', message_index: 2, block_index: 0, timestamp: '2026-07-15T00:00:00.000Z' }).id).toBe(`${source}:tool-result:call-1`);
  });

  it('rejects delivery segments and non-UUID source identities', () => {
    expect(() => agentMessageSchema.parse({ id: `${source}:tool:1:tool-result:call-1`, session_id: 'agent:planner:project', role: 'tool', kind: 'tool_result', content: '{}', tool: 'emit_result', tool_call_id: 'call-1', round_id: 'r-user-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', message_index: 2, block_index: 0, timestamp: '2026-07-15T00:00:00.000Z' })).toThrow();
    expect(() => agentMessageSchema.parse({ id: 'agent:planner:project:1:tool-result:call-1', session_id: 'agent:planner:project', role: 'tool', kind: 'tool_result', content: '{}', tool: 'emit_result', tool_call_id: 'call-1', round_id: 'r-user-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', message_index: 2, block_index: 0, timestamp: '2026-07-15T00:00:00.000Z' })).toThrow();
  });

  it('keeps the schema-level sha256 byte-identical to node crypto for policy commitments', () => {
    for (const value of ['', '{}', '{"data":{"accepted":true},"success":true}', 'ñá€𝄞 multi-byte']) {
      expect(sha256Hex(value)).toBe(createHash('sha256').update(value, 'utf8').digest('hex'));
    }
  });

  it('strictly rejects the removed tool error row kind', () => {
    expect(() => agentMessageSchema.parse({ id: `${source}:tool-result:call-1`, session_id: 'agent:planner:project', role: 'tool', kind: 'tool_error', content: '{"success":false,"error":"failed"}', tool: 'emit_result', tool_call_id: 'call-1', round_id: 'r-user-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', message_index: 2, block_index: 0, timestamp: '2026-07-15T00:00:00.000Z' })).toThrow();
  });
});
