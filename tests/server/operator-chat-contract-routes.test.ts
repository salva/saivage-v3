import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TEST_SELECTED_CONFIG_PATH } from '../helpers/workspace-selected-config.js';
import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';

import { chatOperatorApiContracts } from '../../src/contracts/operator-api-chats.js';
import { agentOperatorApiContracts } from '../../src/contracts/operator-api-agents.js';
import { buildAgentOperatorContractHandlers } from '../../src/server/routes/operator-agent-handlers.js';
import type { RuntimeApplication } from '../../src/application/runtime-composition.js';
import { AuthPolicy } from '../../src/server/auth-policy.js';
import { ContractRuntime } from '../../src/server/contract-runtime.js';
import { testApplicationFatalPort } from '../helpers/test-application-fatal-port.js';
import { buildChatOperatorContractHandlers } from '../../src/server/routes/operator-chat-handlers.js';
import { appendConversationBatch, readConversation } from '../../src/persistence/conversation-file.js';
import { readAppLogEntries } from '../../src/persistence/app-log.js';
import { toolRowPolicies } from '../helpers/row-policy-fixtures.js';
import { AgentOperatorReadModelService } from '../../src/application/read-models/agent-operator-read-model.js';
import { buildGlobalAgentIngressRows } from '../../src/runtime/actors/conversation-session.js';
import { CardService, initProjectTree, TEST_WORKFLOWS, TEST_RUNTIME_WORKFLOWS } from '../helpers/canonical-project.js';
import { createEventLog } from '../../src/observability/index.js';
import { projectLiveToolInvocation } from '../../src/tools/tool-invocation-outbound.js';
import {
  OUTBOUND_IDENTITY,
  OUTBOUND_RAW_MARKER,
  OUTBOUND_TEXT_MARKER,
} from '../helpers/outbound-identity-fixtures.js';
import { globalObservationToolBinders, type GlobalObservationToolContext } from '../../src/tools/global-observation-tools.js';
import { AnalystTurnBusyError } from '../../src/runtime/runtime-api.js';
import { toolFailed } from '../../src/contracts/tool-result.js';
import { settleToolActionOutcome } from '../../src/contracts/index.js';
import { canonicalJson } from '../../src/schemas/index.js';
import { z } from 'zod';
import { AnalystRuntime, AnalystSession } from '../../src/runtime/actors/analyst-session.js';
import { defineTool, OPERATIONAL_RESULT_POLICY_TEMPLATE, type InvocationSurface } from '../../src/tools/invocation.js';
import { scriptedAdmissionProvider, testCompactionPolicy, unusedSummarizerProvider } from '../helpers/llm-test-helpers.js';
import type { ProviderTurnCompletion } from '../../src/contracts/index.js';
import { analystCapacityFixture, capacityAdmission } from '../helpers/analyst-capacity-fixtures.js';
import { deferred } from '../../src/runtime/actors/deferred.js';
import { executedToolOutcome } from '../../src/tools/invocation.js';
import { toolSucceeded } from '../../src/contracts/tool-result.js';
import { LiveSyncSocket } from '../../src/server/live-sync-socket.js';
import sharp from 'sharp';
import { conversationImageFile } from '../../src/persistence/layout.js';
import { materializeConversationImage } from '../../src/persistence/session-api.js';
import { globalWorkspaceObservationToolBinders } from '../../src/tools/workspace-provider.js';
import { testWorkspaceAuthority } from '../helpers/capability-grants.js';
import { InvocationService } from '../../src/agents/invocation-service.js';
import { MemoryCandidateAvailability } from '../../src/agents/candidate-availability.js';
import { NO_FRESHNESS_EFFECTS } from '../../src/contracts/index.js';
import { createInvocationServiceProvider } from '../../src/application/invocation-service-provider.js';
import { invocationProviderRegistry } from '../helpers/invocation-provider-fixture.js';

describe('operator chat route request contracts', () => {
  let fastify: FastifyInstance;
  let projectRoot: string;
  const submit = jest.fn<RuntimeApplication['analystRuntime']['submit']>(async () => ({
    sessionId: 'agent:analyst:global',
    toolInvocations: [],
    restart: null,
  }));
  const acknowledge = jest.fn(async () => undefined);
  const logError = jest.fn(() => undefined);
  const finished = jest.fn(() => undefined);
  const authHeaders = { authorization: 'Bearer route-token' };

  beforeEach(async () => {
    projectRoot = mkdtempSync(join(tmpdir(), 'saivage-chat-routes-'));
    initProjectTree(projectRoot);
    submit.mockClear();
    acknowledge.mockClear();
    logError.mockClear();
    finished.mockClear();
    fastify = Fastify({ logger: false });
    fastify.addHook('onRequest', (request, reply, done) => {
      request.log = Object.assign(Object.create(request.log), { error: logError });
      reply.raw.once('finish', finished);
      done();
    });
    const handlers = buildChatOperatorContractHandlers({
      runtimeApplication: {
        analystRuntime: { submit },
        analystSessionId: 'agent:analyst:global',
        analystAvailability: { mode: 'internal', internal_enabled: true, external_enabled: false },
        cardStore: new CardService(projectRoot),
      } as unknown as RuntimeApplication,
      restartCapability: { available: true, port: { schedule: jest.fn(), acknowledge } },
    });
    new ContractRuntime({
      authPolicy: new AuthPolicy({ apiToken: 'route-token' }),
      eventLogger: createEventLog(projectRoot),
      fatalPort: testApplicationFatalPort,
    }).mount(fastify, chatOperatorApiContracts, handlers);
    new ContractRuntime({ authPolicy: new AuthPolicy({ apiToken: 'route-token' }), eventLogger: createEventLog(projectRoot), fatalPort: testApplicationFatalPort }).mount(fastify, agentOperatorApiContracts, buildAgentOperatorContractHandlers({ projectRoot, workflows: TEST_RUNTIME_WORKFLOWS, captureExecutingLlmSnapshots: () => new Map() }));
    await fastify.ready();
  });

  afterEach(async () => {
    await fastify.close();
    rmSync(projectRoot, { recursive: true, force: true });
  });

  it('admits canonical GET and returns only the Analyst identity', async () => {
    const response = await fastify.inject({
      method: 'GET',
      url: '/api/chat',
      headers: authHeaders,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ session_id: 'agent:analyst:global', mode: 'internal', internal_enabled: true, external_enabled: false });
  });

  it('leaves the removed aggregate chat URL to ordinary Fastify not-found handling', async () => {
    const response = await fastify.inject({
      method: 'GET',
      url: '/api/chats',
      headers: authHeaders,
    });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: 'Not Found', statusCode: 404 });
  });

  it('rejects unauthorized chat requests before validation or Analyst submission', async () => {
    for (const headers of [{}, { authorization: 'Bearer wrong-token' }]) {
      const response = await fastify.inject({
        method: 'POST',
        url: '/api/chat',
        headers,
        payload: { unexpected: true },
      });

      expect(response.statusCode).toBe(401);
      expect(submit).not.toHaveBeenCalled();
      expect(acknowledge).not.toHaveBeenCalled();
    }
  });

  it('admits canonical POST and submits the Analyst turn', async () => {
    const response = await fastify.inject({
      method: 'POST',
      url: '/api/chat',
      headers: authHeaders,
      payload: { content: 'hello' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      toolInvocations: [],
      restart: null,
    });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledWith({
      userContent: 'hello',
      workspaceContext: undefined,
    });
  });

  it.each(['response_validation_failed', 'handler_failed'] as const)(
    'keeps chats.send %s opaque and records only completed response violations',
    async (failureCode) => {
      const invalidName = {
        tool: '',
        params: { note: 'inert-argument' },
        result: { success: false as const, error: 'inert-result' },
        sourceInputId: '11111111-1111-4111-8111-111111111111',
        toolCallId: 'inert-name-call',
      };
      const invalidResult = {
        ...invalidName,
        tool: 'get_tree',
        result: { success: false as const, error: '' },
        toolCallId: 'inert-result-call',
      };
      submit.mockResolvedValueOnce({
        sessionId: 'agent:analyst:global',
        restart: null,
        // A later projection failure prevents even an invalid earlier row reaching validation.
        toolInvocations: failureCode === 'handler_failed' ? [invalidName, invalidResult] : [invalidName],
      });
      const response = await fastify.inject({
        method: 'POST', url: '/api/chat', headers: authHeaders, payload: { content: 'inert-input' },
      });
      expect(response.statusCode).toBe(500);
      expect(response.json()).toStrictEqual({ error: 'InternalServerError', message: 'Internal server error' });
      expect(logError.mock.calls).toStrictEqual([
        [{ operation: 'chats.send', failureCode }, 'Operator contract operation failed'],
      ]);
      const events = readAppLogEntries(projectRoot, 'event').map(entry => entry.data);
      expect(events).toStrictEqual(failureCode === 'handler_failed' ? [] : [{
        id: expect.any(String),
        timestamp: expect.any(String),
        kind: 'runtime_actionable_error',
        actionable_error: {
          code: 'contract_response_violation',
          message: 'Operator contract response validation failed.',
          nextAction: 'Fix the route handler to return the declared contract response shape.',
          currentState: { operation: 'chats.send', statusCode: 200, failureCode },
        },
      }]);
      expect(acknowledge).not.toHaveBeenCalled();
    },
  );

  it('publishes the exact settled durable result through REST while projecting parameters only', async () => {
    const settled = settleToolActionOutcome(toolFailed('denied token=sk-a', { code: 'record_mutation_denied', detail: 'sk-a', formerly_narrowed: true }));
    submit.mockResolvedValueOnce({
      sessionId: 'agent:analyst:global',
      toolInvocations: [{
        tool: 'write',
        params: { path: 'record:///brief.md?card=project', content: `token=${OUTBOUND_RAW_MARKER}` },
        result: settled.providerResult,
        sourceInputId: '11111111-1111-4111-8111-111111111111',
        toolCallId: 'call-rest-settled',
      }],
      restart: null,
    });

    const response = await fastify.inject({ method: 'POST', url: '/api/chat', headers: authHeaders, payload: { content: 'write' } });
    const invocation = (response.json() as { toolInvocations: Array<{ params: unknown; result: unknown }> }).toolInvocations[0]!;

    expect(response.statusCode).toBe(200);
    expect(canonicalJson(invocation.result)).toBe(settled.settledResultBytes);
    expect(invocation.result).toEqual(settled.providerResult);
    expect(invocation.params).toEqual({ path: 'record:///brief.md?card=project', content: `token=${OUTBOUND_RAW_MARKER}` });
  });

  it('shows rejected Webfetch URL slots and malformed containers without changing ordinary neighbors or the settled result', async () => {
    const siblings = {
      read_mode: 'invalid',
      save_as: 'record:///brief.md?card=project',
      note: 'ordinary apiKey: inert-rest-example',
    };
    const cases = [
      { params: { ...siblings, url: 'https://reader:inert-rest-example@example.test/a?x=inert-query#inert-fragment' }, expected: { ...siblings, url: 'https://%5BREDACTED%5D:%5BREDACTED%5D@example.test/a?[REDACTED]' } },
      { params: { ...siblings, url: { text: 'inert-malformed-slot' } }, expected: { ...siblings, url: '[REDACTED]' } },
      { params: { ...siblings, url: 'not a URL with inert-invalid-input' }, expected: { ...siblings, url: '[INVALID_URL]' } },
      { params: '[Invalid Webfetch input suppressed]', expected: '[Invalid Webfetch input suppressed]' },
    ];
    const result = { success: false as const, error: 'Rejected' };
    submit.mockResolvedValueOnce({
      sessionId: 'agent:analyst:global',
      restart: null,
      toolInvocations: cases.map(({ params }, i) => ({
        tool: 'webfetch', params, result, sourceInputId: '11111111-1111-4111-8111-111111111111', toolCallId: `call-rejected-${i}`,
      })),
    });
    const response = await fastify.inject({
      method: 'POST', url: '/api/chat', headers: authHeaders, payload: { content: 'try the example URLs' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      restart: null,
      toolInvocations: cases.map(({ expected }) => ({ tool: 'webfetch', params: expected, result })),
    });
  });

  it.each([
    {
      label: 'settled valid',
      invocation: {
        tool: 'run_command',
        params: { command: `TOKEN=${OUTBOUND_RAW_MARKER} npm test` },
        result: {
          success: true as const,
          data: {
            process_id: 'proc-0123456789ab',
            exit_code: 0,
            status: 'exited',
            stdout: 'ok',
            stderr: '',
            stdout_complete: true,
            stderr_complete: true,
            stdout_url: 'work:///processes/proc-0123456789ab/stdout.log',
            stderr_url: 'work:///processes/proc-0123456789ab/stderr.log',
            stdout_bytes: 1,
            stderr_bytes: 2,
          },
        },
      },
    },
    {
      label: 'settled valid webfetch',
      invocation: {
        tool: 'webfetch',
        params: {
          url: `https://example.test/path?token=${OUTBOUND_RAW_MARKER}#fragment`,
          read_mode: 'text',
          metadata_only: false,
          max_bytes: 123,
          max_inline_bytes: 45,
        },
        result: {
          success: true as const,
          data: { kind: 'text', redacted_url: 'https://example.test/path?[REDACTED]', status: 200, headers: {}, head: 'stable head', head_utf8_bytes: 11, fetched_text_utf8_bytes: 11, head_complete: true, fetch_truncated: false },
        },
      },
    },
    {
      label: 'unsupported',
      invocation: {
        tool: 'unsupported_tok_primary',
        params: { apiKey: OUTBOUND_RAW_MARKER },
        result: { success: false as const, error: 'token=[REDACTED]' },
      },
    },
    {
      label: 'schema-invalid known',
      invocation: {
        tool: 'webfetch',
        params: { url: { unexpected: OUTBOUND_RAW_MARKER }, note: 'neighbor' },
        result: { success: false as const, error: 'token=[REDACTED]' },
      },
    },
    {
      label: 'settled malformed-JSON protocol',
      invocation: {
        tool: 'webfetch',
        params: {},
        result: {
          success: false as const,
          error: 'Tool arguments must be valid JSON: sk-[REDACTED]',
        },
      },
    },
  ])(
    'projects a $label completed invocation before chats.send publication',
    async ({ invocation }) => {
      submit.mockResolvedValueOnce({
        sessionId: 'agent:analyst:global',
        toolInvocations: [
          {
            ...invocation,
            sourceInputId: '11111111-1111-4111-8111-111111111111',
            toolCallId: 'call-tok_primary',
          },
        ],
        restart: null,
      });

      const response = await fastify.inject({
        method: 'POST',
        url: '/api/chat',
        headers: authHeaders,
        payload: { content: 'invoke' },
      });
      expect(response.statusCode).toBe(200);
      const body = response.json() as {
        toolInvocations: Array<{ tool: string; params: unknown; result: unknown }>;
      };
      expect(body.toolInvocations).toHaveLength(1);
      const projected = projectLiveToolInvocation({
        shape: 'complete',
        identity: {
          sessionId: 'agent:analyst:global',
          sourceInputId: '11111111-1111-4111-8111-111111111111',
          toolCallId: 'call-tok_primary',
          toolName: invocation.tool,
        },
        arguments: invocation.params,
        result: invocation.result,
      });
      expect(body.toolInvocations[0]).toEqual({
        tool: projected.identity.toolName,
        params: projected.arguments,
        result: projected.result,
      });
      if (invocation.tool === 'webfetch') expect(response.body).not.toContain(OUTBOUND_RAW_MARKER);
      expect(response.body).not.toContain('sourceInputId');
      expect(response.body).not.toContain('toolCallId');
    },
  );

  it.each(['run_command', 'view_image', 'get_tree'] as const)('publishes %s metadata identically through chat, WebSocket invalidation, Agent, and bounded session paths', async (toolName) => {
    const sourceInputId = '11111111-1111-4111-8111-111111111111';
    const toolCallId = 'call-tok_primary';
    const timestamp = '2026-07-22T10:00:00.000Z';
    const processInvocation = {
      tool: 'run_command',
      params: { command: `TOKEN=${OUTBOUND_RAW_MARKER} npm test` },
      result: {
        success: true as const,
        data: {
          process_id: 'proc-0123456789ab',
          exit_code: 0,
          status: 'exited',
          stdout: 'ok',
          stderr: '',
          stdout_complete: true,
          stderr_complete: true,
          stdout_url: 'work:///processes/proc-0123456789ab/stdout.log',
          stderr_url: 'work:///processes/proc-0123456789ab/stderr.log',
          stdout_bytes: 1,
          stderr_bytes: 2,
        },
      },
      sourceInputId,
      toolCallId,
    };
    const imageInvocation = {
      tool: 'view_image', params: { path: 'screen.png' }, sourceInputId, toolCallId,
      result: { success: true as const, content: [{ type: 'image' as const, image: { id: '00000000-0000-4000-8000-000000000001', mime_type: 'image/png' as const, width: 20, height: 10, byte_length: 120, sha256: 'a'.repeat(64) } }], data: { source_path: 'screen.png', source_dimensions: { width: 20, height: 10 }, oriented_dimensions: { width: 20, height: 10 }, sent_dimensions: { width: 20, height: 10 }, orientation_applied: false, resized: false, scale: { x: 1, y: 1 }, max_dimension: 1600 } },
    };
    const treeInvocation = {
      tool: 'get_tree', params: { rootId: 'project' }, sourceInputId, toolCallId,
      result: { success: false as const, error: 'Synthetic rejection' },
    };
    const invocation = { run_command: processInvocation, view_image: imageInvocation, get_tree: treeInvocation }[toolName];
    const submittedParams = structuredClone(invocation.params);
    const admittedArguments = JSON.stringify(submittedParams, null, toolName === 'get_tree' ? 2 : undefined);
    const callRowId = `${sourceInputId}:tool-call:${toolCallId}`;
    const canonicalCallContent = JSON.stringify({
      role: 'assistant',
      tool_calls: [
        {
          id: toolCallId,
          type: 'function',
          function: { name: invocation.tool, arguments: admittedArguments },
        },
      ],
    });
    const live = new LiveSyncSocket();
    const frames: string[] = [];
    const ws = { OPEN: 1, readyState: 1, send: (frame: string) => frames.push(frame) } as any;
    live.add(ws);
    live.handleClientFrame(ws, { t: 'subscribe', resource: 'conversation', id: 'agent:analyst:global', lease: 'image-confidentiality' });
    submit.mockResolvedValueOnce({
      sessionId: 'agent:analyst:global',
      toolInvocations: [invocation],
      restart: null,
    });
    const sent = await fastify.inject({
      method: 'POST',
      url: '/api/chat',
      headers: authHeaders,
      payload: { content: 'invoke' },
    });
    expect(sent.statusCode).toBe(200);
    const chatInvocation = (
      sent.json() as { toolInvocations: Array<{ tool: string; params: unknown; result: unknown }> }
    ).toolInvocations[0]!;

    appendConversationBatch(
      { projectRoot },
      buildGlobalAgentIngressRows('agent:analyst:global', sourceInputId, 'invoke', { kind: 'unavailable', reason: 'not_recorded' }),
    );
    appendConversationBatch({ projectRoot, changes: { agentMembershipChanged() {}, conversationChanged: (change) => live.invalidate({ resource: 'conversation', id: change.session_id, segment_id: change.segment_id, segment_version: change.segment_version, visible_message_id: change.visible_message_id }) } }, [
      {
        id: callRowId,
        session_id: 'agent:analyst:global',
        role: 'assistant',
        kind: 'tool_call',
        tool: invocation.tool,
        tool_call_id: toolCallId,
        context_policy: toolRowPolicies({ content: '' }).call,
        content: canonicalCallContent,
        round_id: `r-assistant-${sourceInputId.replaceAll('-', '')}`,
        message_index: 3,
        block_index: 0,
        timestamp,
      },
      {
        id: `${sourceInputId}:tool-result:${toolCallId}`,
        session_id: 'agent:analyst:global',
        role: 'tool',
        kind: 'tool_result',
        tool: invocation.tool,
        tool_call_id: toolCallId,
        context_policy: toolRowPolicies({ content: JSON.stringify(invocation.result) }).result,
        content: JSON.stringify(invocation.result),
        round_id: `r-assistant-${sourceInputId.replaceAll('-', '')}`,
        message_index: 4,
        block_index: 0,
        timestamp,
      },
    ]);

    const agentResult = new AgentOperatorReadModelService(
      projectRoot,
      TEST_WORKFLOWS,
       () => new Map(),
    ).getConversation('agent:analyst:global');
    const agentRows = agentResult.entries.slice(-2);
    const conversationResponse = await fastify.inject({ method: 'GET', url: `/api/agents/${encodeURIComponent('agent:analyst:global')}/conversation`, headers: authHeaders });
    expect(conversationResponse.statusCode).toBe(200);
    expect(conversationResponse.json()).toEqual(agentResult);
    expect((await fastify.inject({ method: 'GET', url: `/api/agents/${encodeURIComponent('agent:analyst:global')}/conversation` })).statusCode).toBe(401);
    const got = await fastify.inject({ method: 'GET', url: '/api/chat', headers: authHeaders });
    expect(got.json()).toEqual({ session_id: 'agent:analyst:global', mode: 'internal', internal_enabled: true, external_enabled: false });

    const binder = globalObservationToolBinders.find((candidate) => candidate.name === 'read_agent_session');
    if (!binder) throw new Error('Expected production read_agent_session binder.');
    const tool = binder.bind({
        projectRoot,
        store: new CardService(projectRoot),
        captureExecutingLlmSnapshots: () => new Map(),
      } as unknown as GlobalObservationToolContext);
    const bounded = (await tool.executor(tool.inputSchema.parse({ session_id: 'agent:analyst:global', last_n: 2 }), new AbortController().signal)).providerOutcome;
    if (bounded.kind !== 'succeeded') throw new Error(bounded.error);
    const boundedRows = (bounded.data as { messages: { items: typeof agentRows } }).messages.items;
    expect(boundedRows).toEqual(agentRows);

    const decodeCallArguments = (content: string): unknown =>
      JSON.parse(JSON.parse(content).tool_calls[0].function.arguments);
    const callArguments = decodeCallArguments(agentRows[0]!.content);
    const result = JSON.parse(agentRows[1]!.content);
    expect({ tool: agentRows[0]!.tool, params: callArguments, result }).toEqual(chatInvocation);
    expect(chatInvocation.params).toEqual(submittedParams);
    expect(callArguments).toEqual(submittedParams);
    expect(decodeCallArguments(boundedRows[0]!.content)).toEqual(submittedParams);
    expect(invocation.params).toEqual(submittedParams);
    expect(readConversation(projectRoot, 'agent:analyst:global').sourceRows.find(row => row.id === callRowId)?.content)
      .toBe(canonicalCallContent);
    expect(frames.length).toBeGreaterThan(0);
    expect(JSON.stringify({ chatInvocation, agentRows, bounded, frames })).not.toMatch(/data:image|base64|\/images\//);
    if ('content' in invocation.result) expect(result.content).toEqual(invocation.result.content);
  });

  it.each([
    {},
    { content: '' },
    { content: 'hello', unexpected: true },
    { content: 'hello', workspaceContext: { view: null, entityId: null, refinement: null, unexpected: true } },
  ])('rejects invalid body %j through runtime validation', async (payload) => {
    const response = await fastify.inject({
      method: 'POST',
      url: '/api/chat',
      headers: authHeaders,
      payload,
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: 'ValidationError', message: expect.any(String), issues: expect.any(Array) });
    expect(submit).not.toHaveBeenCalled();
  });

  it('lets an unexpected Analyst submission failure reach the strict contract boundary', async () => {
    const marker = 'hostile-chat-submit-token';
    submit.mockRejectedValueOnce(
      Object.assign(new Error(`message-${marker}`), {
        token: marker,
        path: `/secret/${marker}`,
        cause: { marker },
      }),
    );

    const response = await fastify.inject({
      method: 'POST',
      url: '/api/chat',
      headers: authHeaders,
      payload: { content: 'hello' },
    });

    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({
      error: 'InternalServerError',
      message: 'Internal server error',
    });
    expect(response.body).not.toContain(marker);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('keeps a missing selected image strict and path-free in the real Analyst transcript and REST', async () => {
    await fastify.close();
    const sessionId = 'agent:analyst:global' as const;
    const candidate = { provider: 'image-test', account: null, model: 'gpt-6.1-sol' };
    const fetch = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'image-call', status: 'completed', output: [{ type: 'function_call', id: 'image-item', call_id: 'inspect', name: 'view_image', arguments: '{"path":"screen.png"}' }] }), { status: 200 }));
    const registry = invocationProviderRegistry([candidate], { 'image-test': { transportProtocol: 'openai-responses' } });
    const provider = createInvocationServiceProvider(new InvocationService({ projectRoot, registry, candidateAvailability: new MemoryCandidateAvailability(), freshness: NO_FRESHNESS_EFFECTS }), projectRoot);
    const cardStore = new CardService(projectRoot);
    const tool = globalWorkspaceObservationToolBinders.find(binder => binder.name === 'view_image')!.bind({ projectRoot, selectedConfigPath: TEST_SELECTED_CONFIG_PATH, store: cardStore, agentName: 'analyst', authority: testWorkspaceAuthority() });
    const surface: InvocationSurface = { agentName: 'analyst', tools: new Map([[tool.name, tool]]), providers: [{ providerName: 'workspace', tools: [tool] }] };
    let physicalPath = '';
    const changes = {
      agentMembershipChanged() {},
      conversationChanged(change: { visible_message_id: string | null }) {
        if (!change.visible_message_id?.endsWith(':tool-result:inspect')) return;
        // Simulate loss after known result selection, before the continuation consumes pixels.
        const result = readConversation(projectRoot, sessionId).sourceRows.find(row => row.id === change.visible_message_id)!;
        physicalPath = conversationImageFile(projectRoot, sessionId, JSON.parse(result.content).content[0].image.id);
        unlinkSync(physicalPath);
      },
    };
    const session = new AnalystSession({
      cardTypeVocabulary: ['project'], fatalPort: testApplicationFatalPort, sessionId, agentName: 'analyst', modelParams: { temperature: 0, maxTokens: 1000 }, capabilityRequest: { requiresTools: true, requiresImages: true, requiresExclusiveToolChoice: true }, candidateChain: [candidate], routeUsableInputTokens: 80_000, promptTemplates: { render: () => ({ text: 'Saivage Analyst' }) }, restartCapability: { available: false }, provider, conversations: { projectRoot, changes }, compactionPolicy: testCompactionPolicy, compactor: { shouldCompact: () => false, compact: async () => { throw new Error('unexpected compaction'); } }, summarizerProvider: unusedSummarizerProvider, cardStore, runtimeCurrent: () => ({ status: 'stopped', currentCardId: null }), runtimeProjectionChanged() {}, createInvocationSurface: () => surface, shutdownProcesses: async () => {},
    });
    const runtime = new AnalystRuntime({ assertIngressAllowed() {}, internalEnabled: true, createSession: () => session, getAvailableToolNames: () => ['view_image'], terminateRoot: async () => ({ selected: [], stopped: [], failed: [] }) });
    fastify = Fastify({ logger: false });
    const contracts = new ContractRuntime({ authPolicy: new AuthPolicy({ apiToken: 'route-token' }), eventLogger: createEventLog(projectRoot), fatalPort: testApplicationFatalPort });
    contracts.mount(fastify, chatOperatorApiContracts, buildChatOperatorContractHandlers({ runtimeApplication: { analystAvailability: { mode: 'internal', internal_enabled: true, external_enabled: false }, analystRuntime: runtime, analystSessionId: sessionId, cardStore } as unknown as RuntimeApplication, restartCapability: { available: false } }));
    contracts.mount(fastify, agentOperatorApiContracts, buildAgentOperatorContractHandlers({ projectRoot, workflows: TEST_RUNTIME_WORKFLOWS, captureExecutingLlmSnapshots: () => new Map() }));
    await fastify.ready();
    try {
      writeFileSync(join(projectRoot, 'screen.png'), await sharp({ create: { width: 20, height: 10, channels: 3, background: '#123456' } }).png().toBuffer());
      const failed = await fastify.inject({ method: 'POST', url: '/api/chat', headers: authHeaders, payload: { content: 'inspect screen.png' } });
      expect(failed.statusCode).toBe(500);
      expect(failed.json()).toEqual({ error: 'InternalServerError', message: 'Internal server error' });
      expect(physicalPath).not.toBe('');
      expect(fetch).toHaveBeenCalledTimes(1);
      const rows = readConversation(projectRoot, sessionId).sourceRows;
      const result = rows.at(-1)!;
      expect(result.kind).toBe('tool_result'); // No fabricated delivery or continuation response.
      const diagnostic = await materializeConversationImage(projectRoot, sessionId, JSON.parse(result.content).content[0].image).catch(error => error);
      expect(diagnostic).toBeInstanceOf(Error);
      expect(diagnostic.message).toBe('Selected conversation image read failed (ENOENT).');
      expect(diagnostic).not.toHaveProperty('cause');
      expect(diagnostic).not.toHaveProperty('path');
      const transcript = await fastify.inject({ method: 'GET', url: `/api/agents/${encodeURIComponent(sessionId)}/conversation`, headers: authHeaders });
      expect(transcript.statusCode).toBe(200);
      expect(transcript.body).toContain('screen.png');
      for (const text of [diagnostic.message, failed.body, transcript.body, JSON.stringify(rows)]) {
        expect(text).not.toContain(physicalPath);
        expect(text).not.toContain('/images/');
        expect(text).not.toContain(projectRoot);
      }
    } finally {
      fetch.mockRestore();
      session.disposeSession(new Error('test closed'));
      await session.joinSession();
    }
  });

  it('returns the real Analyst batch receipts in declaration order including a rejected and skipped member', async () => {
    const execute = jest.fn(async () => executedToolOutcome('none', toolSucceeded('done')));
    const tool = defineTool({ name: 'inspect_fixture', description: 'Inspect fixture', resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
      inputSchema: z.object({ index: z.number() }).strict(), executor: execute });
    const complete = jest.fn<() => Promise<ProviderTurnCompletion>>()
      .mockResolvedValueOnce({
        result: { kind: 'tool_calls', tool_calls: [0, 'bad', 2].map(index => ({
          id: `slot:${index}`, type: 'function', function: { name: tool.name, arguments: JSON.stringify({ index }) },
        })) }, chatFinishControl: 'tool_stop', provider_exchanges: [],
      })
      .mockResolvedValueOnce({ result: { kind: 'message', content: 'Finished' }, chatFinishControl: 'absent', provider_exchanges: [] });
    const { session } = analystCapacityFixture(projectRoot, {
      provider: scriptedAdmissionProvider(complete),
      surface: { agentName: 'analyst', tools: new Map([[tool.name, tool]]), providers: [] },
    });
    submit.mockImplementationOnce(input => session.submit(input));
    try {
      const response = await fastify.inject({ method: 'POST', url: '/api/chat', headers: authHeaders, payload: { content: 'batch' } });
      expect(response.statusCode).toBe(200);
      expect(response.json().toolInvocations).toMatchObject([
        { params: { index: 0 }, result: { success: true } },
        { params: { index: 'bad' }, result: { success: false } },
        { params: { index: 2 }, result: { success: false } },
      ]);
      expect(execute).toHaveBeenCalledTimes(1);
      expect(complete).toHaveBeenCalledTimes(2);
      const rows = readConversation(projectRoot, 'agent:analyst:global').sourceRows.filter(row => row.kind === 'tool_result');
      expect(rows.map(row => JSON.parse(row.content))).toEqual(response.json().toolInvocations.map((item: { result: unknown }) => item.result));
    } finally {
      session.disposeSession(new Error('test closed'));
      await session.joinSession();
    }
  });

  it('uses the retained real Analyst owner for HTTP failure followed by fresh-session settlement', async () => {
    await fastify.close();
    const failure = new Error('real Analyst invoked-tool failure');
    const execute = jest.fn(async () => { throw failure; });
    const tool = defineTool({ name: 'explode', description: 'Throw after one test effect.', resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE, inputSchema: z.object({}).strict(), executor: execute });
    const surface: InvocationSurface = { agentName: 'analyst', tools: new Map([[tool.name, tool]]), providers: [] };
    let providerCalls = 0;
    const provider = scriptedAdmissionProvider(jest.fn(async (): Promise<ProviderTurnCompletion> => {
      providerCalls += 1;
      if (providerCalls === 1) return { result: { kind: 'tool_calls', tool_calls: [{ id: 'http-call', type: 'function', function: { name: 'explode', arguments: '{}' } }] }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion;
      return { result: { kind: 'message', content: 'fresh response' }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion;
    }));
    const session = new AnalystSession({
      cardTypeVocabulary: ['project'], fatalPort: testApplicationFatalPort, sessionId: 'agent:analyst:global', agentName: 'analyst', modelParams: { temperature: 0, maxTokens: 1000 }, capabilityRequest: { requiresTools: true, requiresExclusiveToolChoice: true }, candidateChain: [{ provider: 'test', account: null, model: 'test-model' }], routeUsableInputTokens: 80_000, promptTemplates: { render: () => ({ text: 'Saivage Analyst' }) }, restartCapability: { available: false }, provider, conversations: { projectRoot }, compactionPolicy: testCompactionPolicy, compactor: { shouldCompact: () => false, compact: async () => { throw new Error('unexpected compaction'); } }, summarizerProvider: unusedSummarizerProvider, cardStore: new CardService(projectRoot), runtimeCurrent: () => ({ status: 'stopped', currentCardId: null }), runtimeProjectionChanged() {}, createInvocationSurface: () => surface, shutdownProcesses: async () => {},
    });
    const runtime = new AnalystRuntime({ assertIngressAllowed() {}, internalEnabled: true, createSession: () => session, getAvailableToolNames: () => ['explode'], terminateRoot: async () => ({ selected: [], stopped: [], failed: [] }) });
    fastify = Fastify({ logger: false });
    new ContractRuntime({ authPolicy: new AuthPolicy({ apiToken: 'route-token' }), eventLogger: createEventLog(projectRoot), fatalPort: testApplicationFatalPort }).mount(fastify, chatOperatorApiContracts, buildChatOperatorContractHandlers({ runtimeApplication: { analystAvailability: { mode: 'internal', internal_enabled: true, external_enabled: false }, analystRuntime: runtime, analystSessionId: 'agent:analyst:global', cardStore: new CardService(projectRoot) } as unknown as RuntimeApplication, restartCapability: { available: false } }));
    await fastify.ready();

    const first = await fastify.inject({ method: 'POST', url: '/api/chat', headers: authHeaders, payload: { content: 'first' } });
    expect(first.statusCode).toBe(500);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(readConversation(projectRoot, 'agent:analyst:global').outstandingCalls[0]?.toolCallId).toBe('http-call');

    const second = await fastify.inject({ method: 'POST', url: '/api/chat', headers: authHeaders, payload: { content: 'second' } });
    expect(second.statusCode).toBe(200);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(providerCalls).toBe(2);
    const rows = readConversation(projectRoot, 'agent:analyst:global').sourceRows;
    expect(rows.filter((row) => row.kind === 'tool_result' && row.tool_call_id === 'http-call')).toHaveLength(1);
  });

  it('retains one production owner across capacity 500, busy 409, fresh success and focus 400 without replaying durable effects', async () => {
    await fastify.close();
    const started = deferred<void>();
    const finish = deferred<void>();
    const effect = jest.fn(() => null);
    const tool = defineTool({ name: 'http_capacity_effect', description: 'One effect', resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE, inputSchema: z.object({}).strict(), executor: async () => executedToolOutcome('none', toolSucceeded(effect())) });
    let calls = 0;
    let pressure = true;
    const complete = jest.fn(async (): Promise<ProviderTurnCompletion> => {
      calls++;
      return calls === 1
        ? { result: { kind: 'tool_calls', tool_calls: [{ id: 'http-capacity-call', type: 'function', function: { name: tool.name, arguments: '{}' } }] }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion
        : { result: { kind: 'message', content: 'fresh fitting response' }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion;
    });
    const base = scriptedAdmissionProvider(complete);
    const { session } = analystCapacityFixture(projectRoot, {
      provider: { ...base, preparePrimaryRequestAdmission: async (input, signal) => pressure && calls === 1 ? capacityAdmission('local_compaction_required') : base.preparePrimaryRequestAdmission(input, signal) },
      surface: { agentName: 'analyst', tools: new Map([[tool.name, tool]]), providers: [] },
      compactor: { shouldCompact: () => false, compact: async () => { started.resolve(); await finish.promise; return { kind: 'no_smaller_projection', rejectedEstimatedProviderMessageTokens: 10000, smallestCandidateEstimatedProviderMessageTokens: null }; } },
    });
    const createSession = jest.fn(() => session);
    const runtime = new AnalystRuntime({ assertIngressAllowed() {}, internalEnabled: true, createSession, getAvailableToolNames: () => [tool.name], terminateRoot: async () => ({ selected: [], stopped: [], failed: [] }) });
    fastify = Fastify({ logger: false });
    new ContractRuntime({ authPolicy: new AuthPolicy({ apiToken: 'route-token' }), eventLogger: createEventLog(projectRoot), fatalPort: testApplicationFatalPort }).mount(fastify, chatOperatorApiContracts, buildChatOperatorContractHandlers({ runtimeApplication: { analystAvailability: { mode: 'internal', internal_enabled: true, external_enabled: false }, analystRuntime: runtime, analystSessionId: 'agent:analyst:global', cardStore: new CardService(projectRoot) } as unknown as RuntimeApplication, restartCapability: { available: false } }));
    await fastify.ready();
    const first = fastify.inject({ method: 'POST', url: '/api/chat', headers: authHeaders, payload: { content: 'capacity send' } });
    // inject is lazy until its promise is consumed.
    const firstResponse = Promise.resolve(first);
    await started.promise;
    const busy = await fastify.inject({ method: 'POST', url: '/api/chat', headers: authHeaders, payload: { content: 'busy loser' } });
    expect(busy.statusCode).toBe(409);
    expect(busy.json()).toEqual({ error: 'analyst_turn_busy', message: 'Another Analyst turn is active. Retry after it finishes.' });
    finish.resolve();
    const rejected = await firstResponse;
    expect(rejected.statusCode).toBe(500);
    expect(rejected.json()).toEqual({ error: 'InternalServerError', message: 'Internal server error' });
    const afterRejection = readConversation(projectRoot, 'agent:analyst:global');
    expect(afterRejection.outstandingCalls).toHaveLength(0);
    expect(afterRejection.sourceRows.filter((row) => row.kind === 'tool_result' && row.tool_call_id === 'http-capacity-call')).toHaveLength(1);
    expect(afterRejection.sourceRows.filter((row) => row.kind === 'model_issue')).toHaveLength(0);
    expect(complete).toHaveBeenCalledTimes(1);
    pressure = false;
    const success = await fastify.inject({ method: 'POST', url: '/api/chat', headers: authHeaders, payload: { content: 'fresh fitting send' } });
    expect(success.statusCode).toBe(200);
    const beforeFocus = readConversation(projectRoot, 'agent:analyst:global').sourceRows;
    const refinement = Object.fromEntries(Array.from({ length: 105 }, (_, i) => [`k${i}`, 'sk-a']));
    const focus = await fastify.inject({ method: 'POST', url: '/api/chat', headers: authHeaders, payload: { content: 'focus rejected', workspaceContext: { view: 'files', entityId: null, refinement } } });
    expect(focus.statusCode).toBe(400);
    expect(focus.json()).toEqual({
      error: 'ValidationError',
      message: 'Workspace focus exceeds its size limit. Try sending from a simpler workspace view.',
      issues: [{ path: 'workspaceContext', message: 'Workspace focus exceeds its size limit. Try sending from a simpler workspace view.' }],
    });
    const rows = readConversation(projectRoot, 'agent:analyst:global').sourceRows;
    expect(rows).toEqual(beforeFocus);
    expect(rows.filter((row) => row.role === 'user').map((row) => row.content)).toEqual(['capacity send', 'fresh fitting send']);
    expect(rows.filter((row) => row.kind === 'tool_result')).toHaveLength(1);
    expect(effect).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledTimes(2);
    expect(createSession).toHaveBeenCalledTimes(1);
  });

  it('rejects focus whose projected refinement exceeds the size limit before effects and reuses the same Analyst for no-focus', async () => {
    await fastify.close();
    const providerCall = jest.fn(async (): Promise<ProviderTurnCompletion> => ({ result: { kind: 'message', content: 'answered' }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion));
    const provider = scriptedAdmissionProvider(providerCall);
    const cardStore = new CardService(projectRoot);
    const list = jest.spyOn(cardStore, 'list');
    const session = new AnalystSession({
      cardTypeVocabulary: ['project'], fatalPort: testApplicationFatalPort, sessionId: 'agent:analyst:global', agentName: 'analyst', modelParams: { temperature: 0, maxTokens: 1000 }, capabilityRequest: { requiresTools: true, requiresExclusiveToolChoice: true }, candidateChain: [{ provider: 'test', account: null, model: 'test-model' }], routeUsableInputTokens: 80_000, promptTemplates: { render: () => ({ text: 'Saivage Analyst' }) }, restartCapability: { available: false }, provider, conversations: { projectRoot }, compactionPolicy: testCompactionPolicy, compactor: { shouldCompact: () => false, compact: async () => { throw new Error('unexpected compaction'); } }, summarizerProvider: unusedSummarizerProvider, cardStore, runtimeCurrent: () => ({ status: 'stopped', currentCardId: null }), runtimeProjectionChanged() {}, createInvocationSurface: () => ({ agentName: 'analyst', tools: new Map(), providers: [] }), shutdownProcesses: async () => {},
    });
    const runtime = new AnalystRuntime({ assertIngressAllowed() {}, internalEnabled: true, createSession: () => session, getAvailableToolNames: () => [], terminateRoot: async () => ({ selected: [], stopped: [], failed: [] }) });
    fastify = Fastify({ logger: false });
    new ContractRuntime({ authPolicy: new AuthPolicy({ apiToken: 'route-token' }), eventLogger: createEventLog(projectRoot), fatalPort: testApplicationFatalPort }).mount(fastify, chatOperatorApiContracts, buildChatOperatorContractHandlers({ runtimeApplication: { analystAvailability: { mode: 'internal', internal_enabled: true, external_enabled: false }, analystRuntime: runtime, analystSessionId: 'agent:analyst:global', cardStore } as unknown as RuntimeApplication, restartCapability: { available: false } }));
    await fastify.ready();
    const refinement = Object.fromEntries(Array.from({ length: 105 }, (_, i) => [`k${i}`, 'sk-a']));
    const bad = await fastify.inject({ method: 'POST', url: '/api/chat', headers: authHeaders, payload: { content: 'bad', workspaceContext: { view: 'files', entityId: null, refinement } } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toEqual({
      error: 'ValidationError',
      message: 'Workspace focus exceeds its size limit. Try sending from a simpler workspace view.',
      issues: [{ path: 'workspaceContext', message: 'Workspace focus exceeds its size limit. Try sending from a simpler workspace view.' }],
    });
    expect(readConversation(projectRoot, 'agent:analyst:global').sourceRows).toHaveLength(0);
    expect(providerCall).not.toHaveBeenCalled();
    expect(list).toHaveBeenCalledTimes(1);
    const good = await fastify.inject({ method: 'POST', url: '/api/chat', headers: authHeaders, payload: { content: 'good' } });
    expect(good.statusCode).toBe(200);
    expect(providerCall).toHaveBeenCalledTimes(1);
    expect(readConversation(projectRoot, 'agent:analyst:global').sourceRows.map((row) => row.kind)).toEqual(['activity', 'text', 'activity', 'text']);
    expect(readConversation(projectRoot, 'agent:analyst:global').sourceRows.some((row) => row.content.includes('workspace_focus'))).toBe(false);
    const strictFailure = new Error('strict card-list read failed');
    list.mockImplementationOnce(() => { throw strictFailure; });
    const strict = await fastify.inject({ method: 'POST', url: '/api/chat', headers: authHeaders, payload: { content: 'strict failure' } });
    expect(strict.statusCode).toBe(500);
    expect(strict.json()).toEqual({ error: 'InternalServerError', message: 'Internal server error' });
    const retainedFailure = await fastify.inject({ method: 'POST', url: '/api/chat', headers: authHeaders, payload: { content: 'cannot reuse failed owner' } });
    expect(retainedFailure.statusCode).toBe(500);
    expect(providerCall).toHaveBeenCalledTimes(1);
    expect(readConversation(projectRoot, 'agent:analyst:global').sourceRows.filter((row) => row.role === 'user')).toHaveLength(1);
  });

  it('maps only typed Analyst overlap to the exact content-free 409 contract', async () => {
    submit.mockRejectedValueOnce(new AnalystTurnBusyError());
    const response = await fastify.inject({
      method: 'POST',
      url: '/api/chat',
      headers: authHeaders,
      payload: { content: 'overlap' },
    });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({
      error: 'analyst_turn_busy',
      message: 'Another Analyst turn is active. Retry after it finishes.',
    });
  });

  it('returns an immediate typed loser for overlapping REST callers without later execution', async () => {
    let release!: (value: { sessionId: 'agent:analyst:global'; toolInvocations: []; restart: null }) => void;
    const active = new Promise<{ sessionId: 'agent:analyst:global'; toolInvocations: []; restart: null }>((resolve) => { release = resolve; });
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    let submissions = 0;
    submit.mockImplementation(() => {
      submissions += 1;
      if (submissions === 1) { markStarted(); return active; }
      return Promise.reject(new AnalystTurnBusyError());
    });
    const winner = fastify.inject({
      method: 'POST',
      url: '/api/chat',
      headers: authHeaders,
      payload: { content: 'winner' },
    }).then((response) => response);
    await started;

    const loser = await fastify.inject({
      method: 'POST',
      url: '/api/chat',
      headers: authHeaders,
      payload: { content: 'loser' },
    });

    expect(loser.statusCode).toBe(409);
    expect(loser.json()).toEqual({
      error: 'analyst_turn_busy',
      message: 'Another Analyst turn is active. Retry after it finishes.',
    });
    release({ sessionId: 'agent:analyst:global', toolInvocations: [], restart: null });
    expect((await winner).statusCode).toBe(200);
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it('rejects malformed workspace context before Analyst submission', async () => {
    const response = await fastify.inject({
      method: 'POST',
      url: '/api/chat',
      headers: authHeaders,
      payload: {
        content: 'hello',
        workspaceContext: { view: 1, entityId: null, refinement: null },
      },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: 'ValidationError' });
    expect(submit).not.toHaveBeenCalled();
  });

  it('returns the projected restart request without acknowledging confirmation', async () => {
    const restart = { status: 'confirmation_required', confirmationMessage: 'RESTART SERVER' } as const;
    const row = {
      tool: 'restart_server',
      params: {},
      result: { success: true as const, data: { restart: restart.status, confirmationMessage: restart.confirmationMessage } },
    };
    submit.mockResolvedValueOnce({
      sessionId: 'agent:analyst:global',
      toolInvocations: [{
        ...row, sourceInputId: '11111111-1111-4111-8111-111111111111', toolCallId: 'restart-request',
      }],
      restart,
    });
    const response = await fastify.inject({
      method: 'POST', url: '/api/chat', headers: authHeaders, payload: { content: 'restart' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toStrictEqual({ toolInvocations: [row], restart });
    expect(finished).toHaveBeenCalledTimes(1);
    expect(acknowledge).not.toHaveBeenCalled();
  });

  it('acknowledges a scheduled restart after the reply finishes', async () => {
    submit.mockResolvedValueOnce({
      sessionId: 'agent:analyst:global',
      restart: { status: 'scheduled' },
    });

    const response = await fastify.inject({
      method: 'POST',
      url: '/api/chat',
      headers: authHeaders,
      payload: { content: 'RESTART SERVER' },
    });
    await new Promise((resolve) => setImmediate(resolve));

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      toolInvocations: [],
      restart: { status: 'scheduled' },
    });
    expect(acknowledge).toHaveBeenCalledTimes(1);
    expect(finished).toHaveBeenCalledTimes(1);
    expect(acknowledge.mock.invocationCallOrder[0]!).toBeGreaterThan(finished.mock.invocationCallOrder[0]!);
  });

  it('does not advertise a production-impossible 503 response', () => {
    expect(chatOperatorApiContracts['chats.send'].response).not.toHaveProperty('503');
  });

  it('keeps GET identity-only when the durable transcript ends in an unmatched call', async () => {
    const inputId = '11111111-1111-4111-8111-111111111111';
    const ingress = buildGlobalAgentIngressRows(
      'agent:analyst:global',
      inputId,
      'question',
      { kind: 'unavailable', reason: 'not_recorded' },
    );
    appendConversationBatch({ projectRoot }, ingress);
    appendConversationBatch({ projectRoot }, [
      {
        id: `${inputId}:tool-call:call-1`,
        session_id: 'agent:analyst:global',
        role: 'assistant',
        kind: 'tool_call',
        tool: 'webfetch',
        tool_call_id: 'call-1',
        context_policy: toolRowPolicies({ content: '' }).call,
        content: JSON.stringify({
          role: 'assistant',
          tool_calls: [
            {
              id: 'call-1',
              type: 'function',
              function: { name: 'webfetch', arguments: '{"url":"https://example.com"}' },
            },
          ],
        }),
        round_id: `r-assistant-${inputId.replaceAll('-', '')}`,
        message_index: 3,
        block_index: 0,
        timestamp: ingress[1].timestamp,
      },
    ]);
    const response = await fastify.inject({
      method: 'GET',
      url: '/api/chat',
      headers: authHeaders,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ session_id: 'agent:analyst:global', mode: 'internal', internal_enabled: true, external_enabled: false });
  });

  it('leaves unrelated unmatched URLs to Fastify not-found handling', async () => {
    const response = await fastify.inject({
      method: 'GET',
      url: '/api/not-a-chat-route',
      headers: authHeaders,
    });

    expect(response.statusCode).toBe(404);
  });
});
