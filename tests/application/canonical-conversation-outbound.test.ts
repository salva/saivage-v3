import { describe, expect, it, jest } from '@jest/globals';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { projectCanonicalConversationRow } from '../../src/application/read-models/canonical-conversation-outbound.js';
import type {
  ToolInvocationProjectionInput,
  ToolInvocationProjector,
} from '../../src/contracts/tool-invocation-projection.js';
import type { AgentMessage, ConversationSessionId } from '../../src/schemas/index.js';
import { TEXT_ROW_POLICY, toolRowPolicies } from '../helpers/row-policy-fixtures.js';
import { projectToolInvocation } from '../../src/tools/tool-invocation-outbound.js';
import { historicalOpaqueToolResults } from '../fixtures/historical-opaque-tool-results.js';
import { foldHistoricalConversationRows } from '../../src/application/read-models/agent-conversation-read-model.js';
import { responsesBundle, RESPONSES_A } from '../helpers/responses-producer-fixture.js';
import { agentMessageSchema, parseActivationOpenPayload, STRUCTURAL_ROW_POLICY } from '../../src/schemas/index.js';
import { AgentConversationEntrySchema } from '../../src/contracts/operator-api-agents.js';
import { OUTBOUND_URL, OUTBOUND_REDACTED_URL, OUTBOUND_RAW_MARKER } from '../helpers/outbound-identity-fixtures.js';
import { workspaceArgumentEgressRows, WORKSPACE_ARGUMENT_PATH } from '../helpers/workspace-argument-egress-fixture.js';
import { BoundAgentToolSet } from '../../src/tools/runtime-tool-catalog.js';
import { compileInvocationToolContract } from '../../src/runtime/actors/context/context-blocks.js';
import { appendLlmTurnToolCallBatch, appendToolResults } from '../../src/runtime/actors/llm-delivery-log.js';
import { invokeToolForLlm, llmToolDefinition } from '../../src/tools/invocation.js';
import { appendConversationBatch, readConversation } from '../../src/persistence/session-api.js';
import { canonicalJson } from '../../src/schemas/index.js';
import { CardService, initProjectTree } from '../helpers/canonical-project.js';
import { testLlmToolInvocationContext, unusedMcpToolInvocation } from '../helpers/llm-test-helpers.js';
import { ProcessRunner } from '../../src/runtime/process-runner.js';
import { ManagedProcessGroupRegistry } from '../../src/runtime/managed-process-group-registry.js';
import { testApplicationFatalPort } from '../helpers/test-application-fatal-port.js';
import {
  SKILL_EVIDENCE_NAMES, SKILL_EVIDENCE_TEXT, expectedSkillSourceEvidence, writeSkillSourceEvidence,
} from '../helpers/skill-source-evidence.js';
import { websearchDestinationArgs, websearchDestinationResult, withWebsearchDestinations } from '../helpers/websearch-destination-fixture.js';
import { webToolBinders } from '../../src/tools/web-tools.js';
import { testWorkspaceAuthority } from '../helpers/capability-grants.js';
import { buildGlobalAgentIngressRows, providerConversationProjection } from '../../src/runtime/actors/conversation-session.js';
import { buildContentPolicyRefusalMessage } from '../../src/runtime/actors/content-policy-messages.js';
import { resolveRuntimeTool } from '../../src/tools/runtime-tool-catalog.js';
import { READY_PROJECT_MCP_STATUS } from '../helpers/mcp-fixture.js';

const timestamp = '2026-07-22T10:00:00.000Z';
const source = '11111111-1111-4111-8111-111111111111';
const sessionId = 'agent:planner:project' as const;
const identityProjector: ToolInvocationProjector = (input) => input;

const classifiedProjector: ToolInvocationProjector = (input) => {
  if (input.shape === 'call-row') {
    return { ...input, arguments: input.arguments.replaceAll('tok_secret', '[REDACTED]') };
  }
  if (input.shape === 'result-row') {
    return input.result.success
      ? { ...input, result: { ...input.result, data: { projected: true } } }
      : {
          ...input,
          result: {
            ...input.result,
            error: input.result.error.replaceAll('tok_secret', '[REDACTED]'),
          },
        };
  }
  return input;
};

describe('canonical conversation outbound row projection', () => {
  it('keeps full marked direct text and guidance after strict source validation and public reserialization', () => {
    const text = '😀 · 😀';
    const show_once = [{ start: 0, end: 2 }, { start: 5, end: 7 }];
    const direct = projectCanonicalConversationRow({
      ...ordinary(), role: 'user', content: text, context_policy: { ...TEXT_ROW_POLICY, show_once },
    }, identityProjector);
    expect(direct.content).toBe(text);
    expect(direct.context_policy).not.toHaveProperty('show_once');
    for (const result of [{ success: true, data: {}, guidance: text }, { success: false, error: 'failed', guidance: text }]) {
      const sourceRow = resultFor('demo', canonicalJson(result));
      const marked = { ...sourceRow, context_policy: { ...sourceRow.context_policy, show_once } };
      const projected = projectCanonicalConversationRow(marked, projectToolInvocation);
      expect(projected.content).not.toBe(sourceRow.content);
      expect(JSON.parse(projected.content)).toEqual(result);
      expect(projected.context_policy).toEqual({ kind: 'tool_result', settlement_origin: 'executed' });
      expect(marked.context_policy.show_once).toEqual(show_once);
      const invalid = { ...marked, context_policy: { ...marked.context_policy, show_once: [{ start: 0, end: 1 }] } };
      expect(() => projectCanonicalConversationRow(invalid, projectToolInvocation)).toThrow(/show_once/);
    }
  });

  it('folds resolver calls without exposing rejected URL bytes and leaves exact results intact', () => {
    const tool = 'resolve_workspace_url';
    const sentinel = 'synthetic-canonical-workspace-secret';
    const locator = 'project:///space%20%2A%3F%23%25.txt';
    const resultContent = canonicalJson({ success: true, data: { kind: 'file', path: '/fixture/space *?#%.txt', directory: '/fixture' } });
    for (const [encoded, expected] of [
      [JSON.stringify({ url: locator }), JSON.stringify({ url: locator })],
      [JSON.stringify({ url: `https://reader:${sentinel}@example.test/?private=${sentinel}` }), '{"url":"[OMITTED_WORKSPACE_URL]"}'],
      [JSON.stringify({ url: { nested: sentinel } }), '{"url":"[OMITTED_WORKSPACE_URL]"}'],
      [JSON.stringify([sentinel]), '[Invalid workspace URL input suppressed]'],
      [`{"url":"${sentinel}"`, '[Invalid workspace URL input suppressed]'],
    ]) {
      const sourceCall = call({ tool, arguments: encoded });
      const settled = resultFor(tool, resultContent);
      const before = JSON.stringify([sourceCall, settled]);
      const outbound = foldHistoricalConversationRows([sourceCall, settled]);
      expect(JSON.parse(outbound[0]!.content).tool_calls[0].function).toEqual({ name: tool, arguments: expected });
      expect(JSON.parse(outbound[1]!.content)).toEqual(JSON.parse(resultContent));
      expect(JSON.stringify(outbound)).not.toContain(sentinel);
      expect(JSON.stringify([sourceCall, settled])).toBe(before);
    }
  });

  it('projects only outward refusal metadata after validating the private row', () => {
    const providerResponse = 'Fixture prose token=ordinary-example';
    const candidate = { provider: 'test', account: 'fixture-account', model: 'fixture-model' };
    const marker = buildContentPolicyRefusalMessage({
      sessionId, sourceInputId: source, candidate, providerResponse,
    });
    const projected = projectCanonicalConversationRow(marker, identityProjector);
    expect(projected.content).toBe(canonicalJson({
      type: 'content_policy_refusal',
      source_input_id: source,
      candidate,
    }));
    expect(JSON.parse(marker.content).provider_response).toBe(providerResponse);
    expect(JSON.stringify(projected)).not.toContain(providerResponse);
    expect(() => agentMessageSchema.parse(projected)).toThrow();
  });

  it('rejects obsolete nested markers before outward projection', () => {
    const marker = buildContentPolicyRefusalMessage({
      sessionId, sourceInputId: source, candidate: { provider: 'test', account: null, model: 'fixture' },
      providerResponse: 'Fixture response',
    });
    const oldPayload = JSON.parse(marker.content);
    expect(() => projectCanonicalConversationRow({
      ...marker, content: canonicalJson({ ...oldPayload, version: 1 }),
    }, identityProjector)).toThrow();
    expect(() => projectCanonicalConversationRow({
      ...marker, content: canonicalJson({ ...oldPayload, version: 2, public_response_override: null }),
    }, identityProjector)).toThrow();
  });

  it('delivers, appends and reopens the exact bound Websearch destination selection', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'canonical-bound-websearch-'));
    try {
      initProjectTree(projectRoot);
      await withWebsearchDestinations(projectRoot, async (surface) => {
        const { invokeToolForLlm, llmToolDefinition } = await import('../../src/tools/invocation.js');
        const { appendLlmTurnToolCallBatch, appendToolResults } = await import('../../src/runtime/actors/llm-delivery-log.js');
        const sessionId = 'agent:analyst:global' as const;
        const toolName = 'websearch';
        const inputId = randomUUID();
        const toolCallId = 'search-destinations';
        const tool = surface.tools.get(toolName)!;
        const resultPolicy = compileInvocationToolContract(llmToolDefinition(tool), tool.resultPolicyTemplate);
        appendConversationBatch({ projectRoot }, buildGlobalAgentIngressRows(
          sessionId, inputId, 'Find the example links.', { kind: 'not_applicable', reason: 'non_model_ingress' },
        ));
        const input = { sessionId, inputId } as Parameters<typeof appendLlmTurnToolCallBatch>[1];
        appendLlmTurnToolCallBatch({ projectRoot }, input, [{ toolCall: {
          id: toolCallId, type: 'function', function: { name: toolName, arguments: JSON.stringify(websearchDestinationArgs) },
        }, resultPolicy: resultPolicy }]);
        const settlement = await invokeToolForLlm(surface, toolName, websearchDestinationArgs,
          testLlmToolInvocationContext({ sessionId, sourceInputId: inputId, toolCallId, toolName }));
        const facts = appendToolResults({ projectRoot }, [{ block_index: 0,
          session_id: sessionId, source_input_id: inputId, tool_call_id: toolCallId,
          tool_name: toolName, resultPolicy, settlement,
        }])[0]!;
        expect(facts.settlementOrigin).toBe('executed');
        expect(facts.providerResult).toEqual(websearchDestinationResult);
        const conversation = readConversation(projectRoot, sessionId);
        for (const rows of [
          conversation.physicalRows,
          providerConversationProjection(conversation, []).messages,
          foldHistoricalConversationRows(conversation.physicalRows),
        ]) {
          const results = rows.filter(row => row.kind === 'tool_result');
          expect(results).toHaveLength(1);
          expect(results[0]).toMatchObject({ tool: toolName, tool_call_id: toolCallId });
          expect(JSON.parse(results[0]!.content)).toEqual(websearchDestinationResult);
        }
      });
    } finally {
      rmSync(projectRoot, { recursive: true, force: true });
    }
  });

  it('settles and reopens the same own catalog schema entries, including __proto__', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'canonical-bound-mcp-tools-'));
    try {
      initProjectTree(projectRoot);
      const bindingId = '11111111-1111-4111-8111-111111111111';
      const catalogId = '22222222-2222-4222-8222-222222222222';
      const serverName = 'one';
      const args = { serverName, toolName: 'probe' };
      const inputSchema = {
        type: 'object' as const,
        properties: JSON.parse('{"password":true,"__proto__":true}'),
      };
      const tools = [{ name: 'probe', description: 'probe description', inputSchema }];
      const surface = new BoundAgentToolSet([resolveRuntimeTool('global', 'mcp_tools')]).bind({
        scope: 'global', agentName: 'analyst', projectRoot,
        mcpToolInvocation: {
          ...unusedMcpToolInvocation,
          getServerStatus: () => ({
            ...READY_PROJECT_MCP_STATUS, name: serverName, transport: 'stdio', status: 'running',
            bindingId, definitionSource: 'operator', processId: null,
          }),
          getServerCatalog: () => ({ serverName, bindingId, catalogId, tools }),
        },
      } as never);
      const toolName = 'mcp_tools';
      const tool = surface.tools.get(toolName)!;
      const resultPolicy = compileInvocationToolContract(llmToolDefinition(tool), tool.resultPolicyTemplate);
      const sessionId = 'agent:analyst:global' as const;
      const inputId = randomUUID();
      const toolCallId = 'catalog-probe';
      appendConversationBatch({ projectRoot }, buildGlobalAgentIngressRows(
        sessionId, inputId, 'Discover the catalog.', { kind: 'not_applicable', reason: 'non_model_ingress' },
      ));
      appendLlmTurnToolCallBatch({ projectRoot }, { sessionId, inputId } as Parameters<typeof appendLlmTurnToolCallBatch>[1],
        [{ toolCall: { id: toolCallId, type: 'function', function: { name: toolName, arguments: JSON.stringify(args) } }, resultPolicy: resultPolicy }]);
      const settlement = await invokeToolForLlm(surface, toolName, args,
        testLlmToolInvocationContext({ sessionId, sourceInputId: inputId, toolCallId, toolName }));
      const facts = appendToolResults({ projectRoot }, [{ block_index: 0,
        session_id: sessionId, source_input_id: inputId, tool_call_id: toolCallId,
        tool_name: toolName, resultPolicy, settlement,
      }])[0]!;
      const expected = `{"data":{"bindingId":"${bindingId}","catalogId":"${catalogId}","serverName":"one","tools":[{"description":"probe description","inputSchema":{"properties":{"__proto__":true,"password":true},"type":"object"},"name":"probe"}]},"success":true}`;
      const check = (value: unknown) => {
        expect(value).toStrictEqual(JSON.parse(expected));
        expect(Object.hasOwn((value as { data: { tools: typeof tools } }).data.tools[0]!.inputSchema.properties, '__proto__')).toBe(true);
      };
      expect(facts.settlementOrigin).toBe('executed');
      expect(facts.settledResultBytes).toBe(expected);
      check(facts.providerResult);
      const conversation = readConversation(projectRoot, sessionId);
      for (const rows of [conversation.physicalRows, providerConversationProjection(conversation, []).messages]) {
        const results = rows.filter(row => row.kind === 'tool_result');
        expect(results).toHaveLength(1);
        expect(results[0]!.content).toBe(expected);
        check(JSON.parse(results[0]!.content));
      }
      const reopened = foldHistoricalConversationRows(conversation.physicalRows).find(row => row.kind === 'tool_result')!;
      check(JSON.parse(reopened.content));
    } finally {
      rmSync(projectRoot, { recursive: true, force: true });
    }
  });

  it('reopens real rejected and unmatched Webfetch calls without private URL or malformed container bytes', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'canonical-rejected-webfetch-'));
    const fetch = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected Webfetch dispatch'));
    try {
      initProjectTree(projectRoot);
      const sessionId = 'agent:analyst:global' as const;
      const toolName = 'webfetch';
      const tool = webToolBinders('global').find(binder => binder.name === toolName)!.bind({
        projectRoot, agentName: 'analyst', authority: testWorkspaceAuthority(),
      });
      const surface = { agentName: 'analyst' as const, tools: new Map([[toolName, tool]]), providers: [{ providerName: 'web', tools: [tool] }] };
      const resultPolicy = compileInvocationToolContract(llmToolDefinition(tool), tool.resultPolicyTemplate);
      const siblings = { read_mode: 'invalid', save_as: 'record:///brief.md?card=project', note: 'ordinary inert-fetch-example' };
      const cases = [
        { arguments: { ...siblings, url: 'https://reader:inert-fetch-example@example.test/a?x=inert-query#inert-fragment' }, expected: { ...siblings, url: 'https://%5BREDACTED%5D:%5BREDACTED%5D@example.test/a?[REDACTED]' } },
        { arguments: { ...siblings, url: { note: 'inert-malformed-slot' } }, expected: { ...siblings, url: '[REDACTED]' } },
        { arguments: { ...siblings, url: 'not a URL with inert-invalid-string' }, expected: { ...siblings, url: '[INVALID_URL]' } },
      ];
      for (const [i, fixture] of cases.entries()) {
        const inputId = randomUUID();
        appendConversationBatch({ projectRoot }, buildGlobalAgentIngressRows(
          sessionId, inputId, 'Try the example fetch.', { kind: 'not_applicable', reason: 'non_model_ingress' },
        ));
        const toolCallId = `webfetch-${i}`;
        const input = { sessionId, inputId } as Parameters<typeof appendLlmTurnToolCallBatch>[1];
        appendLlmTurnToolCallBatch({ projectRoot }, input, [{ toolCall: {
          id: toolCallId, type: 'function', function: { name: toolName, arguments: JSON.stringify(fixture.arguments) },
        }, resultPolicy: resultPolicy }]);
        const settlement = await invokeToolForLlm(surface, toolName, fixture.arguments,
          testLlmToolInvocationContext({ sessionId, sourceInputId: inputId, toolCallId, toolName }));
        const facts = appendToolResults({ projectRoot }, [{ block_index: 0,
          session_id: sessionId, source_input_id: inputId, tool_call_id: toolCallId,
          tool_name: toolName, resultPolicy, settlement,
        }])[0]!;
        expect(facts.settlementOrigin).toBe('rejected_before_execution');
        expect(facts.providerResult.success).toBe(false);
      }
      const inputId = randomUUID();
      appendConversationBatch({ projectRoot }, buildGlobalAgentIngressRows(
        sessionId, inputId, 'Try the example fetch.', { kind: 'not_applicable', reason: 'non_model_ingress' },
      ));
      appendLlmTurnToolCallBatch({ projectRoot }, { sessionId, inputId } as Parameters<typeof appendLlmTurnToolCallBatch>[1], [{ toolCall: {
        id: 'unmatched-fetch', type: 'function', function: { name: toolName, arguments: '{"url":"inert-unmatched-input"' },
      }, resultPolicy: resultPolicy }]);
      const conversation = readConversation(projectRoot, sessionId);
      expect(conversation.outstandingCalls).toHaveLength(1);
      const calls = foldHistoricalConversationRows(conversation.physicalRows).filter(row => row.kind === 'tool_call');
      expect(calls.map(row => JSON.parse(row.content).tool_calls[0].function.arguments)).toEqual([
        ...cases.map(fixture => JSON.stringify(fixture.expected)), '[Invalid Webfetch input suppressed]',
      ]);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      fetch.mockRestore();
      rmSync(projectRoot, { recursive: true, force: true });
    }
  });

  it('settles and reopens bound skill source refusals without replacing the independent ordinary line', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'canonical-bound-skill-'));
    try {
      initProjectTree(projectRoot);
      const selectedConfigPath = join(projectRoot, 'configured-source.yaml');
      writeFileSync(selectedConfigPath, SKILL_EVIDENCE_TEXT);
      writeSkillSourceEvidence(projectRoot, selectedConfigPath, ['analyst']);
      const store = new CardService(projectRoot);
      const skillReferences = store.workflows.analyst.tools.filter(tool => tool.name === 'skill');
      expect(skillReferences).toHaveLength(1);
      const surface = new BoundAgentToolSet(skillReferences).bind({
        scope: 'global', projectRoot, selectedConfigPath, agentName: 'analyst', store,
        processRunner: new ProcessRunner(projectRoot, new ManagedProcessGroupRegistry(), testApplicationFatalPort),
        mcpToolInvocation: unusedMcpToolInvocation,
        cardTypeVocabulary: store.workflows.cardTypeVocabulary,
      });
      const definition = surface.tools.get('skill')!;
      const resultPolicy = compileInvocationToolContract(llmToolDefinition(definition), definition.resultPolicyTemplate);
      const sessionId = 'agent:analyst:global' as const;
      const providerResults = [];
      for (const name of SKILL_EVIDENCE_NAMES) {
        const inputId = randomUUID();
        const toolCallId = randomUUID();
        const args = { name };
        appendConversationBatch({ projectRoot }, buildGlobalAgentIngressRows(
          sessionId, inputId, 'Read the selected skill.', { kind: 'not_applicable', reason: 'non_model_ingress' },
        ));
        const input = { sessionId, inputId } as Parameters<typeof appendLlmTurnToolCallBatch>[1];
        appendLlmTurnToolCallBatch({ projectRoot }, input,
          [{ toolCall: { id: toolCallId, type: 'function', function: { name: 'skill', arguments: JSON.stringify(args) } }, resultPolicy: resultPolicy }]);
        const settlement = await invokeToolForLlm(surface, 'skill', args,
          testLlmToolInvocationContext({ sessionId, sourceInputId: inputId, toolCallId, toolName: 'skill' }));
        const facts = appendToolResults({ projectRoot }, [{ block_index: 0,
          session_id: sessionId, source_input_id: inputId, tool_call_id: toolCallId,
          tool_name: 'skill', resultPolicy, settlement,
        }])[0]!;
        expect(facts.settledResultBytes).toBe(canonicalJson(facts.providerResult));
        providerResults.push(facts.providerResult);
      }
      const rows = readConversation(projectRoot, sessionId).physicalRows;
      const retained = rows.filter(row => row.kind === 'tool_result');
      const reopened = foldHistoricalConversationRows(rows).filter(row => row.kind === 'tool_result');
      const expected = SKILL_EVIDENCE_NAMES.map(expectedSkillSourceEvidence);
      expect(providerResults).toEqual(expected);
      expect(retained.map(row => JSON.parse(row.content))).toEqual(expected);
      expect(reopened.map(row => JSON.parse(row.content))).toEqual(expected);
    } finally {
      rmSync(projectRoot, { recursive: true, force: true });
    }
  });

  it('preserves Unicode-suffix consumption in mixed host and supplier spellings', () => {
    const content = String.raw`Host " unmatched: {"broken": Data: "\u001bapi_key=\"one two\"" tail token=synthetic`;
    const row = agentMessageSchema.parse({
      ...ordinary(), role: 'user', kind: 'record_prompt', content, ...recordContextMetadata(),
    });
    expect(projectCanonicalConversationRow(row, identityProjector).content).toBe(content);
    expect(row.content).toBe(content);
  });
  it.each(['agent:analyst:global', 'agent:planner:project'] as const)('projects failed and unmatched workspace calls in %s without changing canonical bytes or identity', (session) => {
    for (const unmatched of [false, true]) {
      const rows = workspaceArgumentEgressRows(session, unmatched);
      const bytes = JSON.stringify(rows);
      const projected = foldHistoricalConversationRows(rows);
      expect(JSON.parse(JSON.parse(projected[0]!.content).tool_calls[0].function.arguments)).toEqual({ path: WORKSPACE_ARGUMENT_PATH, metadata_only: true });
      expect(projected.map(row => [row.id, row.session_id, row.tool_call_id, row.round_id, row.message_index])).toEqual(rows.map(row => [row.id, row.session_id, row.tool_call_id, row.round_id, row.message_index]));
      expect(projected).toHaveLength(unmatched ? 1 : 2);
      expect(projected.filter(row => row.kind === 'tool_result')).toHaveLength(unmatched ? 0 : 1);
      expect(JSON.stringify(rows)).toBe(bytes);
      expect(projectCanonicalConversationRow(rows[0]!, projectToolInvocation)).toEqual(projected[0]);
    }
  });
  it.each([
    'Notes\n  api_key: "SYNTHETIC_CANARY"\r\nFINAL-SAFE-Z',
    '{"api_key"\t:\n"SYNTHETIC_CANARY\\\\path\\"quote"}\nFINAL-SAFE-Z',
    '\tghp_SYNTHETIC_CANARY\nFINAL-SAFE-Z',
    '\nsk-SYNTHETIC_CANARY.\nFINAL-SAFE-Z',
    '\nsk-SYNTHETIC_CANARY\b\nFINAL-SAFE-Z',
    '\nBearer\tSYNTHETIC_CANARY\nFINAL-SAFE-Z',
    String.raw`\"api_key\": \"SYNTHETIC_CANARY\"` + '\nFINAL-SAFE-Z',
    '\tapi_key="SYNTHETIC_CANARY"\nFINAL-SAFE-Z',
    'https://example.test/?api_key=SYNTHETIC_CANARY\nFINAL-SAFE-Z',
    'Notes\\\napi_key: SYNTHETIC_CANARY\nFINAL-SAFE-Z',
    "api_key='SYNTHETIC_CANARY'\nFINAL-SAFE-Z",
    'api_key=SYNTHETIC_CANARY\nFINAL-SAFE-Z',
    'https://example.test/?custom-token-key=SYNTHETIC_CANARY\nFINAL-SAFE-Z',
  ])('preserves ordinary supplier text exactly: %s', (body) => {
    const content = `Data: ${JSON.stringify(body)}`;
    const row = agentMessageSchema.parse({
      ...ordinary(),
      role: 'user',
      kind: 'record_prompt',
      content,
      ...recordContextMetadata(),
    });
    const projected = projectCanonicalConversationRow(row, identityProjector);
    expect(projected.content).toBe(content);
    expect(projected.content).toContain('FINAL-SAFE-Z');
    expect(() => JSON.parse(projected.content.slice('Data: '.length))).not.toThrow(
      projected.content,
    );
    expect(row.content).toBe(content);
    expect(foldHistoricalConversationRows([row])[0]!.content).toBe(projected.content);
  });

  it('keeps safe encoded bytes, literal backslash-n and exemptions without global decoding', () => {
    for (const body of [
      String.raw`Notes\napi_key: ordinary-example`,
      'api_key: "${NAME} ${OTHER}"\nFINAL-SAFE-Z',
      '{"api_key":"${NAME} ${OTHER}"}',
      'Safe "quotes" \\ path {{recordSelection}} {{> never-expand}}',
    ]) {
      const content = `Data: ${JSON.stringify(body)}`;
      const row = agentMessageSchema.parse({
        ...ordinary(),
        role: 'user',
        kind: 'record_prompt',
        content,
        ...recordContextMetadata(),
      });
      expect(projectCanonicalConversationRow(row, identityProjector).content).toBe(content);
    }
    const content = JSON.stringify('Notes\napi_key: SYNTHETIC_CANARY\nFINAL-SAFE-Z');
    expect(
      projectCanonicalConversationRow({ ...ordinary(), content }, identityProjector).content,
    ).toContain('SYNTHETIC_CANARY');
  });

  it('preserves rendered descriptor text and malformed surrounding prose exactly', () => {
    const descriptor = {
      current: {
        card_id: 'project',
        entry_id: source,
        locator: 'record:///status.md?card=project&v=1',
        note: 'Notes\napi_key: SYNTHETIC_CANARY\nFINAL-SAFE-Z',
      },
      prior: null,
      reason: 'initial',
    };
    const content = `Unmatched prose " and invalid JSON {\nSelection: ${JSON.stringify(descriptor)}\nPlain api_key=prose-canary FINAL-PROSE-Z`;
    const row = agentMessageSchema.parse({
      ...ordinary(),
      role: 'user',
      kind: 'record_prompt',
      content,
      ...recordContextMetadata(),
    });
    const projected = projectCanonicalConversationRow(row, identityProjector);
    expect(projected.content).toBe(content);
    expect(projected.content).toContain('Unmatched prose " and invalid JSON {');
    expect(projected.content).toContain('FINAL-PROSE-Z');
    const publicDescriptor = JSON.parse(
      projected.content.split('\n')[1]!.slice('Selection: '.length),
    );
    expect(publicDescriptor.current).toMatchObject({
      card_id: 'project',
      entry_id: source,
      locator: descriptor.current.locator,
      note: descriptor.current.note,
    });
    expect(row.content).toBe(content);
  });
  it('keeps tool-owned safe URL projection without changing row and embedded call identity', () => {
    const callId = 'token=identity-canary';
    const row = agentMessageSchema.parse({ ...call(), id: `${source}:tool-call:${callId}`, tool_call_id: callId,
      content: JSON.stringify({ role: 'assistant', tool_calls: [{ id: callId, type: 'function', function: { name: 'webfetch', arguments: JSON.stringify({ url: OUTBOUND_URL }) } }] }),
    });
    const projected = projectCanonicalConversationRow(row, projectToolInvocation);
    const embedded = JSON.parse(projected.content).tool_calls[0];
    expect(JSON.parse(embedded.function.arguments).url).toBe(OUTBOUND_REDACTED_URL);
    expect(embedded.id).toBe(projected.tool_call_id);
    expect(projected.tool_call_id).toBe(callId);
    expect(JSON.stringify(projected)).not.toContain(OUTBOUND_RAW_MARKER);
  });
  it('projects record prompt text and source metadata independently without exposing internal selection or policy hashes', () => {
    const reference = 'token=metadata-canary';
    const row = agentMessageSchema.parse({ ...ordinary(), role: 'user', kind: 'record_prompt',
      content: 'Actual rendered instruction token=text-canary FINAL-Z', instruction_origin: 'workflow_prompt',
      record_prompt: { reference, node_id: 'execute', reason: 'initial' },
      context_policy: { ...TEXT_ROW_POLICY, compactable: false, compaction_key: 'token=key-canary' },
      record_observations: [{ observed: { card_id: 'project', record_name: 'status.md', view: 'effective', selection_kind: 'current', head: { head_id: source, revision: 3 }, selection: { kind: 'draft', version: 2, target_version: 2, content_sha256: 'a'.repeat(64), accepted_backing: { kind: 'accepted', entry_id: source, version: 1, locator: 'record:///status.md?card=project&v=1', content_sha256: 'b'.repeat(64) } }, exposure: { kind: 'full_body' } }, source: { kind: 'prompt', input_id: source, node_id: 'execute', reference } }],
    });
    const before = structuredClone(row);
    const publicRow = projectCanonicalConversationRow(row, identityProjector);
    expect(publicRow.content).toBe(row.content);
    expect(publicRow.record_observations![0]!.source).toMatchObject({ reference });
    expect(publicRow.record_observations![0]!.observed.selection).toEqual({ kind: 'draft', version: 2, target_version: 2, accepted_backing: { kind: 'accepted', entry_id: source, version: 1, locator: 'record:///status.md?card=project&v=1' } });
    for (const hidden of ['content_sha256', 'a'.repeat(64), 'b'.repeat(64)]) expect(JSON.stringify(publicRow)).not.toContain(hidden);
    expect(row).toEqual(before);
    expect(() => AgentConversationEntrySchema.parse({ ...publicRow, record_observations: row.record_observations })).toThrow();
  });
  it('positively projects separate role/node instruction strings and rejects private nested fields', () => {
    const payload = {
      event: 'activation_open', agent_name: 'planner', card_id: 'project', input_id: source, timestamp,
      instructions: {kind: 'prepared',activation_id:'11111111-1111-4111-8111-111111111111',caller:{kind:'root'},card:{cardId:'project',cardType:'project',title:'token=tok_secret'},parent_direction:null, role_text: 'ROLE-SENTINEL token=tok_secret', node: {node_id:'plan',text:'NODE-SENTINEL token=tok_secret'}},
    };
    const marker = { ...ordinary(), role:'system', kind:'activity', context_policy:STRUCTURAL_ROW_POLICY.activation_boundary, content:JSON.stringify(payload) };
    const projected = projectCanonicalConversationRow(marker, identityProjector);
    const parsed = parseActivationOpenPayload(projected.content, sessionId, timestamp)!;
    expect(parsed.instructions).toEqual(payload.instructions);
    expect(projected).not.toHaveProperty('model_spec');
    for (const instructions of [
      {...payload.instructions, immutablePrefixBytes:'PRIVATE-PREFIX'},
      {...payload.instructions, node:{...payload.instructions.node, native:'PRIVATE-NATIVE'}},
    ]) expect(() => projectCanonicalConversationRow({...marker,content:JSON.stringify({...payload,instructions})},identityProjector)).toThrow();
    expect(() => projectCanonicalConversationRow({...marker,content:JSON.stringify({...payload,diagnostic_body:'PRIVATE-DIAGNOSTIC'})},identityProjector)).toThrow();
    expect(parseActivationOpenPayload(marker.content, sessionId, timestamp)?.instructions).toEqual(payload.instructions);
  });

  it('accepts only positive card-owned workflow provenance and preserves it without inferring unmarked history', () => {
    const row = {...ordinary(), role:'user', instruction_origin:'workflow_prompt'};
    expect(projectCanonicalConversationRow(row,identityProjector).instruction_origin).toBe('workflow_prompt');
    expect(projectCanonicalConversationRow({...ordinary(),role:'user'},identityProjector).instruction_origin).toBeUndefined();
    for (const override of [
      {instruction_origin:'human'}, {role:'assistant'}, {session_id:'agent:analyst:global'},
      {kind:'activity',role:'system',context_policy:STRUCTURAL_ROW_POLICY.activation_boundary},
    ]) expect(() => agentMessageSchema.parse({...row,...override})).toThrow();
  });
  it('folds historical rows through tool-specific projection without private rows, reordering, or source mutation', () => {
    const privateBundle = responsesBundle(sessionId, source, RESPONSES_A, '{"success":true,"data":null}');
    const rows = [privateBundle[0]!, call(), ordinary(), result()];
    rows[1] = { ...rows[1]!, provider_projection: privateBundle[1]!.provider_projection };
    const stored = structuredClone(rows);
    const projected = foldHistoricalConversationRows(rows);
    expect(projected.map(({ id, timestamp, round_id, message_index, block_index }) => ({ id, timestamp, round_id, message_index, block_index })))
      .toEqual(rows.slice(1).map(({ id, timestamp, round_id, message_index, block_index }) => ({ id, timestamp, round_id, message_index, block_index })));
    const serialized = JSON.stringify(projected);
    for (const excluded of ['private-model', 'private-requested-model', 'producer_account_id', 'ciphertext-', 'provider_projection']) {
      expect(serialized).not.toContain(excluded);
    }
    const argumentsJson = JSON.parse(projected[0]!.content).tool_calls[0].function.arguments;
    expect(JSON.parse(argumentsJson).url).toBe('https://example.test/?[REDACTED]');
    expect(JSON.parse(projected[2]!.content)).toMatchObject({ success: false, error: 'failed tok_secret' });
    expect(projected[2]!.context_policy).toEqual({ kind: 'tool_result', settlement_origin: 'executed' });
    expect(rows).toEqual(stored);
  });

  it('strictly reopens and projects retained reorder call/result evidence without a live binder', () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'canonical-retired-reorder-'));
    const tool = 'reorder_child';
    const args = canonicalJson({ parentId: 'project', orderedChildIds: ['card-b', 'card-a'] });
    const content = canonicalJson({ success: true, data: { parent_id: 'project', changed: 2 } });
    const session = 'agent:analyst:global';
    const rows = [call({ session, tool, arguments: args }), { ...resultFor(tool, content), session_id: session } as const];
    try {
      initProjectTree(projectRoot);
      appendConversationBatch({ projectRoot }, buildGlobalAgentIngressRows(
        session, source, 'Retained synthetic request.', { kind: 'not_applicable', reason: 'non_model_ingress' },
      ));
      appendConversationBatch({ projectRoot }, rows);
      const historicalRows = () => readConversation(projectRoot, session).physicalRows.filter(row => row.kind === 'tool_call' || row.kind === 'tool_result');
      const retained = historicalRows();
      expect(retained).toEqual(rows);
      const [request, receipt] = foldHistoricalConversationRows(retained);
      expect(JSON.parse(request!.content).tool_calls[0].function).toEqual({ name: tool, arguments: args });
      expect(receipt).toMatchObject({ id: rows[1]!.id, tool, context_policy: { settlement_origin: 'executed' } });
      expect(JSON.parse(receipt!.content)).toEqual(JSON.parse(content));
      expect(historicalRows()).toEqual(rows);
    } finally { rmSync(projectRoot, { recursive: true, force: true }); }
  });

  it('rejects malformed historical embedded tool content rather than returning it unprojected', () => {
    expect(() => foldHistoricalConversationRows([{ ...call(), content: '{' }])).toThrow('malformed embedded content');
    expect(() => foldHistoricalConversationRows([{ ...result(), content: '{' }])).toThrow(/tool_result/);
  });

  it('preserves ordinary prose and removes provider/model decoration', () => {
    const projected = projectCanonicalConversationRow(ordinary(), identityProjector);
    expect(projected).toMatchObject({
      id: 'ordinary-row',
      links: [{ entity_id: 'structural-identity' }],
    });
    expect(projected).not.toHaveProperty('model_spec');
    expect(projected).not.toHaveProperty('requested_model_spec');
    expect(projected.content).toContain('tok_secret');
    expect(projected.links?.[0]?.label).toContain('tok_secret');
  });

  it('derives call identity from its row and invents no result', () => {
    const callback = jest.fn(classifiedProjector);
    const projected = projectCanonicalConversationRow(
      call({ arguments: 'malformed tok_secret' }),
      callback,
    );
    expect(callback).toHaveBeenCalledWith({
      shape: 'call-row',
      identity: {
        sessionId,
        sourceInputId: source,
        toolCallId: 'call-a',
        toolName: 'webfetch',
        startedAt: timestamp,
      },
      arguments: 'malformed tok_secret',
    });
    expect(JSON.parse(projected.content).tool_calls[0].function.arguments).toBe(
      'malformed [REDACTED]',
    );
    expect(callback.mock.calls[0]?.[0]).not.toHaveProperty('result');
  });

  it('treats durable result data as opaque and applies only projector redaction', () => {
    const callback = jest.fn(classifiedProjector);
    const projected = projectCanonicalConversationRow(result(), callback);
    expect(callback).toHaveBeenCalledWith({
      shape: 'result-row',
      identity: {
        sessionId,
        sourceInputId: source,
        toolCallId: 'call-a',
        toolName: 'webfetch',
      },
      result: {
        success: false,
        error: 'failed tok_secret',
        data: { historical_wrapper: ['unchanged'] },
      },
    });
    expect(JSON.parse(projected.content)).toEqual({
      success: false,
      error: 'failed [REDACTED]',
      data: { historical_wrapper: ['unchanged'] },
    });
  });

  it('preserves unequal historical Webfetch text counts through canonical outbound projection', () => {
    const content = JSON.stringify({ success: true, data: { kind: 'text', redacted_url: 'https://example.test/path?[REDACTED]', status: 200, headers: {}, head: 'safe head', head_utf8_bytes: 9, redacted_text_utf8_bytes: 20, fetched_text_utf8_bytes: 30, head_complete: false, fetch_truncated: true, content_url: 'work:///tmp/stash/webfetch-1-0123456789abcdef.txt' } });
    const projected = projectCanonicalConversationRow(resultFor('webfetch', content), projectToolInvocation);
    expect(JSON.parse(projected.content)).toEqual(JSON.parse(content));
  });

  it('projects historical search arrays, plaintext JsonSlice, and current hex JsonSlice opaquely without mutating stored bytes', () => {
    for (const fixture of historicalOpaqueToolResults.filter(({ toolName }) => toolName === 'glob' || toolName === 'grep')) {
      const content = JSON.stringify(fixture.result);
      const row = resultFor(fixture.toolName, content);
      const storedPolicy = structuredClone(row.context_policy);
      const projected = projectCanonicalConversationRow(row, projectToolInvocation);
      const body = JSON.parse(projected.content);
      expect(row.content).toBe(content);
      expect(row.context_policy).toEqual(storedPolicy);
      expect(body).toEqual(fixture.result);
      const originalHex = content.match(/"content_hex":"([0-9a-f]+)"/u)?.[1];
      const projectedHex = projected.content.match(/"content_hex":"([0-9a-f]+)"/u)?.[1];
      expect(projectedHex).toBe(originalHex);
      if (content.includes('"content"')) expect(projected.content).toContain('"content"');
      if (content.includes('"matches":[')) expect(Array.isArray(body.data.matches)).toBe(true);
    }
  });

  it('fails malformed row content, embedded identity mismatch, and projector identity changes', () => {
    expect(() =>
      projectCanonicalConversationRow({ ...call(), content: '{' }, identityProjector),
    ).toThrow('malformed embedded content');
    expect(() =>
      projectCanonicalConversationRow(
        {
          ...call(),
          content: JSON.stringify({
            role: 'assistant',
            tool_calls: [
              {
                id: 'wrong',
                type: 'function',
                function: { name: 'webfetch', arguments: '{}' },
              },
            ],
          }),
        },
        identityProjector,
      ),
    ).toThrow('embedded identity');
    expect(() =>
      projectCanonicalConversationRow({ ...result(), content: '{' }, identityProjector),
    ).toThrow(/tool_result/);
    const changingProjector: ToolInvocationProjector = (input) =>
      ({
        ...input,
        identity: { ...input.identity, toolName: 'wrong' },
      }) as ToolInvocationProjectionInput;
    expect(() => projectCanonicalConversationRow(call(), changingProjector)).toThrow(
      'changed canonical call-row shape or identity',
    );
  });
});

function recordContextMetadata() {
  return {
    instruction_origin: 'workflow_prompt',
    record_prompt: { reference: 'changed-record-with-body', node_id: 'plan', reason: 'initial' },
    record_observations: [{ observed: { card_id: 'project', record_name: 'status.md', view: 'effective', selection_kind: 'current', head: { head_id: source, revision: 1 }, selection: { kind: 'accepted', entry_id: source, version: 1, locator: 'record:///status.md?card=project&v=1', content_sha256: 'a'.repeat(64) }, exposure: { kind: 'full_body' } }, source: { kind: 'prompt', input_id: source, node_id: 'plan', reference: 'changed-record-with-body' } }],
  };
}

function call(
  options: {
    session?: ConversationSessionId;
    arguments?: string;
    tool?: string;
  } = {},
): AgentMessage {
  const toolCallId = 'call-a';
  const tool = options.tool ?? 'webfetch';
  return {
    id: `${source}:tool-call:${toolCallId}`,
    session_id: options.session ?? sessionId,
    role: 'assistant',
    kind: 'tool_call',
    tool,
    tool_call_id: toolCallId,
    context_policy: toolRowPolicies({ content: '' }).call,
    content: JSON.stringify({
      role: 'assistant',
      tool_calls: [
        {
          id: toolCallId,
          type: 'function',
          function: {
            name: tool,
            arguments: options.arguments ?? '{"url":"https://example.test/?token=tok_secret"}',
          },
        },
      ],
    }),
    round_id: `r-assistant-${source.replaceAll('-', '')}`,
    message_index: 0,
    block_index: 0,
    timestamp,
    model_spec: 'private-model',
  };
}

function result(): AgentMessage {
  return {
    id: `${source}:tool-result:call-a`,
    session_id: sessionId,
    role: 'tool',
    kind: 'tool_result',
    tool: 'webfetch',
    tool_call_id: 'call-a',
    context_policy: toolRowPolicies({ content: JSON.stringify({
      success: false,
      error: 'failed tok_secret',
      data: { historical_wrapper: ['unchanged'] },
    }) }).result,
    content: JSON.stringify({
      success: false,
      error: 'failed tok_secret',
      data: { historical_wrapper: ['unchanged'] },
    }),
    round_id: `r-assistant-${source.replaceAll('-', '')}`,
    message_index: 1,
    block_index: 0,
    timestamp,
  };
}

function resultFor(tool: string, content: string): AgentMessage {
  const policies = toolRowPolicies({ content });
  return {
    ...result(),
    id: `${source}:tool-result:call-a`,
    tool,
    content,
    context_policy: policies.result,
  };
}

function ordinary(): AgentMessage {
  return {
    id: 'ordinary-row',
    session_id: sessionId,
    role: 'assistant',
    kind: 'text',
    context_policy: TEXT_ROW_POLICY,
    content: 'message tok_secret',
    round_id: `r-assistant-${source.replaceAll('-', '')}`,
    message_index: 0,
    block_index: 0,
    timestamp,
    model_spec: 'private-model',
    requested_model_spec: 'private-requested-model',
    links: [
      {
        entity_type: 'process',
        entity_id: 'structural-identity',
        label: 'label tok_secret',
      },
    ],
  };
}
