import { describe, expect, it } from '@jest/globals';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  appendConversationBatch,
  readConversation,
  readCurrentConversationSegment,
  readConversationCatalog,
} from '../../src/persistence/conversation-file.js';
import { initProjectTree } from '../helpers/canonical-project.js';
import { ACTIVITY_ROW_POLICY, toolRowPolicies } from '../helpers/row-policy-fixtures.js';
import { providerConversationProjection } from '../../src/runtime/actors/conversation-session.js';
import { openAIChatAdapter } from '../../src/agents/llm-openai-chat-adapter.js';
import { projectToolInvocation } from '../../src/tools/tool-invocation-outbound.js';
import type { AgentMessage, ConversationSessionId } from '../../src/schemas/index.js';

describe('durable-preserving MCP topology history', () => {
  it('strict current readers/materialization and outbound projection retain topology and start/stop/restart facts without execution or a format bump', () => {
    const root = mkdtempSync(join(tmpdir(), 'mcp-historical-'));
    const session = 'agent:planner:project' as ConversationSessionId;
    const input = '11111111-1111-4111-8111-111111111111';
    const turnInput = (index: number) => `11111111-1111-4111-8111-${String(index).padStart(12, '0')}`;
    const timestamp = '2026-10-10T00:00:00.000Z';
    const facts = [
      {
        tool: 'mcp_tool_call',
        args: { serverName: 'one', toolName: 'ping', args: {} },
        data: { prior: true },
      },
      {
        tool: 'mcp_tool_call',
        args: {
          serverName: 'one',
          bindingId: '22222222-2222-4222-8222-222222222222',
          toolName: 'ping',
          args: {},
        },
        data: { bound: true },
      },
      {
        tool: 'mcp_server_register',
        args: {
          serverName: 'two',
          connection: { transport: 'stdio', command: 'node', env: { CUSTOM: 'private-env-value' } },
        },
        data: { serverName: 'two', registered: true },
      },
      {
        tool: 'mcp_tool_call',
        args: { serverName: 'one', bindingId: '22222222-2222-4222-8222-222222222222', catalogId: '33333333-3333-4333-8333-333333333333', toolName: 'ping', args: {} },
        data: { catalogBound: true },
      },
      {
        tool: 'mcp_catalog_refresh',
        args: { serverName: 'one', bindingId: '22222222-2222-4222-8222-222222222222' },
        data: { serverName: 'one', bindingId: '22222222-2222-4222-8222-222222222222', catalogId: '33333333-3333-4333-8333-333333333333', toolCount: 0 },
      },
      ...(['start', 'stop', 'restart'] as const).map(action => ({
        tool: 'mcp_server_control',
        args: { serverName: 'one', action },
        data: { serverName: 'one', status: action === 'stop' ? 'stopped' : 'running', toolCount: action === 'stop' ? 0 : 1 },
      })),
      {
        tool: 'mcp_server_replace',
        args: { serverName: 'two', connection: { transport: 'stdio', command: 'node', env: { CUSTOM: 'private-replacement-env' } } },
        data: { serverName: 'two', replaced: true, status: 'stopped' },
      },
    ];
    const rows: AgentMessage[] = [
      {
        id: 'activation',
        session_id: session,
        role: 'system',
        kind: 'activity',
        context_policy: ACTIVITY_ROW_POLICY,
        content: JSON.stringify({
          event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' },
          agent_name: 'planner',
          card_id: 'project',
          input_id: input,
          timestamp,
        }),
        round_id: `r-pre-${'0'.repeat(32)}`,
        message_index: 0,
        block_index: 0,
        timestamp,
      },
    ];
    facts.forEach(({ tool, args, data }, index) => {
      const id = `call-${index}`;
      const content = JSON.stringify({ success: true, data });
      const policies = toolRowPolicies({ content });
      const round = `r-assistant-${String(index).padStart(32, '0')}`;
      rows.push({
        id: `${turnInput(index)}:tool-call:${id}`,
        session_id: session,
        role: 'assistant',
        kind: 'tool_call',
        tool,
        tool_call_id: id,
        context_policy: policies.call,
        content: JSON.stringify({
          role: 'assistant',
          tool_calls: [
            { id, type: 'function', function: { name: tool, arguments: JSON.stringify(args) } },
          ],
        }),
        round_id: round,
        message_index: index * 2 + 1,
        block_index: 0,
        timestamp,
      });
      rows.push({
        id: `${turnInput(index)}:tool-result:${id}`,
        session_id: session,
        role: 'tool',
        kind: 'tool_result',
        tool,
        tool_call_id: id,
        context_policy: policies.result,
        content,
        round_id: round,
        message_index: index * 2 + 2,
        block_index: 0,
        timestamp,
      });
    });
    try {
      initProjectTree(root);
      appendConversationBatch({ projectRoot: root }, rows);
      expect(readConversationCatalog(root, session).versions).toHaveLength(1);
      const segment = readCurrentConversationSegment(root, session)!;
      expect(segment.index.format_version).toBe(16);
      expect(segment.genesis.format_version).toBe(16);
      expect(segment.rows).toEqual(rows);
      const materialized = readConversation(root, session);
      expect(materialized.physicalRows).toEqual(rows);
      const providerConversation = providerConversationProjection(materialized, []);
      const projected = providerConversation.messages;
      const request = openAIChatAdapter.buildRequestBody({
        candidate: { provider: 'openai', account: null, model: 'gpt-5.6' },
        systemPrompt: 'Historical MCP facts.',
        providerConversation,
        options: {
          providerSessionId: 'historical-mcp', inputId: input, temperature: 0,
          max_tokens: 512, contract_id: 'historical-mcp', contractName: 'historical-mcp',
          terminalToolOffered: [], tools: [], tool_choice: 'auto',
        },
        capabilities: {
          transportProtocol: 'openai-chat-completions', imageInput: false,
          toolsMode: 'native', exclusiveToolChoiceSupport: 'native', quirks: [],
        },
      });
      expect(JSON.stringify(projected)).toContain('prior');
      expect(JSON.stringify(projected)).toContain('bound');
      expect(JSON.stringify(projected)).toContain('catalogBound');
      expect(JSON.stringify(projected)).toContain('mcp_catalog_refresh');
      // These are retained facts, not requests to execute against today's manager.
      for (const action of ['start', 'stop', 'restart']) {
        expect(request.messages).toEqual(expect.arrayContaining([expect.objectContaining({
          role: 'assistant', tool_calls: [expect.objectContaining({ function: { name: 'mcp_server_control', arguments: JSON.stringify({ serverName: 'one', action }) } })],
        })]));
      }
      facts.forEach(({ tool, args, data }, index) => {
        const result = projectToolInvocation({
          shape: 'complete',
          identity: {
            sessionId: session,
            sourceInputId: turnInput(index),
            toolCallId: `call-${index}`,
            toolName: tool,
          },
          arguments: args,
          result: { success: true, data },
        });
        expect(result).toMatchObject({ result: { success: true, data } });
        if (tool === 'mcp_server_control') {
          expect(result).toMatchObject({ arguments: args });
          const retainedResult = expect.objectContaining({ role: 'tool', tool_call_id: `call-${index}`, content: JSON.stringify({ success: true, data }) });
          expect(projected).toEqual(expect.arrayContaining([retainedResult]));
          expect(request.messages).toEqual(expect.arrayContaining([retainedResult]));
        }
        if (index === 0) {
          expect(result).toMatchObject({ arguments: args });
          expect(JSON.stringify(result)).not.toContain('bindingId');
        }
        if (index === 1) {
          expect(result).toMatchObject({ arguments: args });
          expect(JSON.stringify(result)).not.toContain('catalogId');
        }
        if (tool === 'mcp_server_replace') {
          expect(JSON.stringify(result)).not.toContain('private-replacement-env');
          expect(request.messages).toEqual(expect.arrayContaining([expect.objectContaining({ role: 'assistant', tool_calls: [expect.objectContaining({ function: { name: tool, arguments: JSON.stringify(args) } })] })]));
          expect(request.messages).toEqual(expect.arrayContaining([expect.objectContaining({ role: 'tool', content: JSON.stringify({ success: true, data }) })]));
        } else if (index >= 3) expect(result).toMatchObject({ arguments: args });
        if (index === 2) expect(JSON.stringify(result)).not.toContain('private-env-value');
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
