import { typedPromptRoot } from '../helpers/system-template-config.js';
import { readProviderExchangeEntries } from '../../src/persistence/provider-exchange-log.js';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { chatCall, chatChoice, chatTurnHttp } from '../helpers/chat-turn-http.js';
import Fastify from 'fastify';
import { agentOperatorApiContracts } from '../../src/contracts/operator-api-agents.js';
import { providerExchangeFile } from '../../src/persistence/layout.js';
import { AuthPolicy } from '../../src/server/auth-policy.js';
import { ContractRuntime } from '../../src/server/contract-runtime.js';
import { buildAgentOperatorContractHandlers } from '../../src/server/routes/operator-agent-handlers.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { WebSocket } from 'ws';

import { ModelRouter } from '../../src/agents/model-router.js';
import { ProviderRegistry } from '../../src/agents/provider.js';
import { createRuntimeApplication } from '../../src/application/runtime-composition.js';
import { CardService } from '../../src/cards/card-service.js';
import type { LiveSyncInvalidateFrame } from '../../src/contracts/index.js';
import { createEventLog } from '../../src/observability/index.js';
import { readAppLogEntries } from '../../src/persistence/app-log.js';
import { readConversation } from '../../src/persistence/conversation-file.js';
import { bindRuntimeWorkflows, compileProjectWorkflows } from '../../src/runtime/card-process/card-process-config.js';
import { ManagedProcessGroupRegistry } from '../../src/runtime/managed-process-group-registry.js';
import { ProcessRunner } from '../../src/runtime/process-runner.js';
import { effectiveSaivageConfigSchema } from '../../src/schemas/saivage-config.js';
import { LiveSyncSocket } from '../../src/server/live-sync-socket.js';
import { SyncHub } from '../../src/server/sync-hub.js';
import { initProjectTree } from '../helpers/canonical-project.js';
import { unusedMcpToolInvocation } from '../helpers/llm-test-helpers.js';
import { createTestConfigAuthority } from '../helpers/project-config.js';
import { testApplicationFatalPort } from '../helpers/test-application-fatal-port.js';
import { TEST_SAIVAGE_CONFIG } from '../helpers/test-saivage-config.js';

const roots: string[] = [];

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
  while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true });
});

function toolCalls(...calls: Array<{ id: string; name: string }>): Response {
  return new Response(JSON.stringify({
    choices: [{
      message: {
        role: 'assistant',
        content: null,
        tool_calls: calls.map(({ id, name }) => ({
          id,
          type: 'function',
          function: { name, arguments: '{}' },
        })),
      },
      finish_reason: 'tool_calls',
    }],
    usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110, prompt_tokens_details: { cached_tokens: 40, audio_tokens: 99 }, completion_tokens_details: { reasoning_tokens: 5 }, private_marker: 'must-not-escape' },
  }), { status: 200, headers: { 'content-type': 'application/json' } });
}

function fakeSocket(): WebSocket {
  return {
    OPEN: 1,
    CONNECTING: 0,
    readyState: 1,
    send: jest.fn(),
    close: jest.fn(),
    removeAllListeners: jest.fn(),
  } as unknown as WebSocket;
}

describe('production-composed Analyst provider-exchange recording', () => {
  it.each(['recover', 'cancel', 'expire', 'exhaust', 'length', 'truncated', 'content_filter', 'stop', 'unknown', 'restart', 'mixed', 'empty', 'absent', 'null', 'tool_calls', 'malformed'] as const)('preserves exact terminal joins: %s', async mode => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'analyst-provider-exchange-recording-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);

    const socket = fakeSocket();
    const live = new LiveSyncSocket();
    live.add(socket);
    const hub = new SyncHub(live, 10);
    const http = Fastify({ logger: false });
    const complete = ['absent', 'null', 'tool_calls', 'malformed'].includes(mode);
    const finish = mode === 'absent' ? undefined : mode === 'null' ? null :
      mode === 'truncated' ? 'length' : mode === 'restart' ? 'content_filter' :
      ['mixed', 'empty', 'malformed'].includes(mode) ? 'tool_calls' : mode;
    const first = chatCall('first', 'write', JSON.stringify({ path: 'batch.txt', content: 'once' }));
    const restart = chatCall('restart', 'restart_server');
    const calls = mode === 'restart' ? [restart] : mode === 'mixed' ? [first, restart] :
      mode === 'empty' ? [] : [
        first,
        chatCall('second', 'list_cards', ['truncated', 'malformed'].includes(mode) ? '{' : '{}'),
        chatCall('last', 'list_cards'),
      ];
    const fixture = ['recover', 'cancel', 'expire', 'exhaust'].includes(mode) ? null :
      await chatTurnHttp(chatChoice(finish, calls), chatChoice('stop', null));

    try {
      createEventLog(projectRoot).appendEvent({
        id: 'seed-current-app-log-event',
        timestamp: '2026-07-26T11:59:59.000Z',
        kind: 'runtime_diagnostic',
        error_message: 'Current-format app-log seed.',
      });

      const config = effectiveSaivageConfigSchema.parse({
        ...structuredClone(TEST_SAIVAGE_CONFIG),
        providers: {
          test: {
            models: ['test-model'],
            baseUrl: fixture?.url ?? 'https://provider.example.test/v1',
            apiKey: 'synthetic-test-key',
            capabilities: {
              transportProtocol: 'openai-chat-completions',
              toolsMode: 'native',
              exclusiveToolChoiceSupport: 'native',
              contextWindowTokens: 100_000,
              maxOutputTokens: 10_000,
            },
          },
        },
        compaction: {
          ...structuredClone(TEST_SAIVAGE_CONFIG.compaction),
          context_utilization_fraction: 0.8,
        },
      });
      const registry = new ProviderRegistry(config);
      const workflows = bindRuntimeWorkflows(
        compileProjectWorkflows(config, { defaultPromptRoot: typedPromptRoot }),
        new ModelRouter(registry),
        registry,
        config.compaction.context_utilization_fraction, { internalAnalystEnabled: true },
      );
      const handlers = buildAgentOperatorContractHandlers({ projectRoot, workflows, captureExecutingLlmSnapshots: () => new Map() });
      new ContractRuntime({
        authPolicy: new AuthPolicy({ apiToken: 'fixture-token' }),
        eventLogger: createEventLog(projectRoot), fatalPort: testApplicationFatalPort,
      }).mount(http, { 'agents.llmExchange': agentOperatorApiContracts['agents.llmExchange'] },
        { 'agents.llmExchange': handlers['agents.llmExchange']! });
      await http.ready();

      // Keep Fastify's lifecycle and injection queues independent of the provider retry clock.
      if (!fixture) jest.useFakeTimers({
        now: new Date('2026-07-26T12:00:00.000Z'),
        doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'clearImmediate'],
      });
      const processRegistry = new ManagedProcessGroupRegistry();
      const runtimeProcessRootScope = processRegistry.createContainerScope(processRegistry.rootScope, 'runtime');
      const analystProcessRootScope = processRegistry.createContainerScope(processRegistry.rootScope, 'analyst');
      const processRunner = new ProcessRunner(projectRoot, processRegistry, testApplicationFatalPort);
      const cardStore = new CardService(projectRoot, workflows, hub);
      const app = createRuntimeApplication({ assertWorkGcEntryIdle() {}, assertWorkGcReady() {}, analystStartup: { mode: 'internal' }, externalProjectIdentityDigest: null, onExternalAnalystOwnerFailure(error) { throw error; },
        projectRoot,
        processIdentity: { pid: 42, startedAt: '2026-07-26T11:00:00.000Z' },
        config,
        workflows,
        providerRegistry: registry,
        configAuthority: createTestConfigAuthority(projectRoot),
        cardStore,
        freshness: hub,
        processRunner,
        runtimeProcessRootScope,
        analystProcessRootScope,
        mcpToolInvocation: unusedMcpToolInvocation,
        restartCapability: { available: true, port: { schedule() { throw new Error('Unexpected restart'); }, async acknowledge() {} } },
        fatalPort: testApplicationFatalPort,
        onOversightOwnerFailure(error) { throw error; },
        analystSessionId: 'agent:analyst:global',
      });

      if (fixture) {
        const response = await app.analystRuntime.submit({ userContent: 'Exercise fixture tools.' });
        const rows = readConversation(projectRoot, app.analystSessionId).physicalRows;
        const exchanges = readProviderExchangeEntries(projectRoot, app.analystSessionId);
        expect(fixture.requests).toHaveLength(complete ? 2 : 1);
        expect(exchanges).toHaveLength(fixture.requests.length);
        expect(fixture.requests[0]!.parallel_tool_calls).toBe(true);
        expect(fixture.requests[0]!.tools.find(t => t.function.name === 'restart_server')?.function.description)
          .toContain('In the built-in Analyst');
        expect(response.restart).toBeNull();
        const links = rows.filter(r => r.kind === (complete ? 'tool_call' : 'model_issue'));
        expect(links).toHaveLength(complete ? 3 : 1);
        expect(exchanges[0]!.data.payload).toMatchObject({
          status: 'ok', token_usage: { total_tokens: 110 }, terminal_tool_fired: null,
          ...(finish === undefined ? {} : { finish_reason: finish }),
          assistant_output_ids: links.map(r => r.id),
        });
        expect(exchanges[0]!.data.payload).not.toHaveProperty('terminal_conversation_output_id');
        const path = join(projectRoot, 'batch.txt');
        if (!complete) {
          expect(existsSync(path)).toBe(false);
          expect(response.toolInvocations).toBeUndefined();
          expect(rows.some(r => ['tool_call', 'provider_private', 'tool_result'].includes(r.kind))).toBe(false);
          expect(rows.slice(-2)).toMatchObject([links[0]!, { kind: 'text', content: `Analyst LLM unavailable: ${links[0]!.content}` }]);
          return;
        }
        expect(readFileSync(path, 'utf8')).toBe('once');
        const ids = ['first', 'second', 'last'];
        expect(response.toolInvocations!.map(r => r.toolCallId)).toEqual(ids);
        expect(response.toolInvocations!.map(r => r.result.success)).toEqual([true, mode !== 'malformed', mode !== 'malformed']);
        const results = rows.filter(r => r.kind === 'tool_result');
        expect(results.map(r => r.tool_call_id)).toEqual(ids);
        if (mode === 'malformed') expect(results.slice(1)).toMatchObject([1, 2].map(() => ({
          context_policy: { settlement_origin: 'rejected_before_execution' },
        })));
        const messages = fixture.requests[1]!.messages;
        expect(messages.filter(m => m.tool_calls)).toMatchObject([{ tool_calls: ids.map(id => ({ id })) }]);
        expect(messages.filter(m => m.role === 'tool').map(m => m.tool_call_id)).toEqual(ids);
        return;
      }

      expect(live.handleClientFrame(socket, {
        t: 'subscribe',
        resource: 'llm-exchange',
        id: app.analystSessionId,
        lease: 'analyst-exchange-regression',
      })).toBe(true);
      expect(socket.send).toHaveBeenCalledWith(JSON.stringify({
        t: 'subscribed',
        resource: 'llm-exchange',
        id: app.analystSessionId,
        lease: 'analyst-exchange-regression',
      }));
      jest.mocked(socket.send).mockClear();

      const url = `/api/agents/${encodeURIComponent(app.analystSessionId)}/llm-exchange`;
      const latest = async () => {
        const denied = await http.inject({ method: 'GET', url });
        expect(denied.statusCode).toBe(401);
        const allowed = await http.inject({ method: 'GET', url, headers: { authorization: 'Bearer fixture-token' } });
        expect(allowed.statusCode).toBe(200);
        expect(allowed.body).not.toMatch(/must-not-escape|synthetic-test-key/);
        return allowed.json().exchange;
      };
      const refresh = JSON.stringify({ t: 'invalidate', resource: 'llm-exchange', id: app.analystSessionId });
      const fetch = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected extra request'));
      const unavailable = () => new Response('synthetic-test-key', { status: 408 });
      if (mode === 'exhaust') fetch.mockImplementation(async () => unavailable());
      else fetch
        .mockResolvedValueOnce(mode === 'expire'
          ? new Response('{}', { status: 429, headers: { 'retry-after': '20000' } })
          : unavailable())
        .mockResolvedValueOnce(toolCalls({ id: 'list-project', name: 'list_cards' }))
        .mockResolvedValueOnce(toolCalls(
          { id: 'unsupported-second-a', name: 'list_cards' },
          { id: 'unsupported-second-a', name: 'list_cards' },
        ));

      const pending = app.analystRuntime.submit({ userContent: 'List the project cards.' });
      await jest.advanceTimersByTimeAsync(10);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(app.analystRuntime.executingLlmSnapshot()?.providerWait).toBeTruthy();
      const path = providerExchangeFile(projectRoot, app.analystSessionId);
      const prefix = readFileSync(path);
      const initial = readProviderExchangeEntries(projectRoot, app.analystSessionId);
      expect(initial).toHaveLength(1);
      const source = initial[0]!.data.source_input_id;
      const unlinked = { source_input_id: source, attempt_index: 0, status: 'error', terminal_conversation_output_id: null };
      expect(initial[0]!.data.payload).toMatchObject(unlinked);
      expect(socket.send).toHaveBeenCalledWith(refresh);
      expect(await latest()).toMatchObject(unlinked);
      jest.mocked(socket.send).mockClear();
      const before = readConversation(projectRoot, app.analystSessionId).physicalRows;
      expect(before.filter(row => row.role === 'user')).toHaveLength(1);
      expect(before.some(row => row.kind === 'model_issue')).toBe(false);
      if (mode === 'cancel' || mode === 'expire') {
        if (mode === 'cancel') {
          app.analystRuntime.closeAdmission();
          await expect(pending).rejects.toThrow('Application stopping.');
        } else {
          await jest.advanceTimersByTimeAsync(7_200_000);
          await pending;
          expect(readConversation(projectRoot, app.analystSessionId).physicalRows.filter(row => row.kind === 'model_issue')).toHaveLength(1);
        }
        await jest.advanceTimersByTimeAsync(10);
        expect(readFileSync(path)).toEqual(prefix);
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(socket.send).not.toHaveBeenCalledWith(refresh);
        expect(await latest()).toMatchObject(unlinked);
        return;
      }
      if (mode === 'exhaust') {
        await jest.advanceTimersByTimeAsync(120_000);
        expect(readConversation(projectRoot, app.analystSessionId).physicalRows).toEqual(before);
        expect(readProviderExchangeEntries(projectRoot, app.analystSessionId)).toHaveLength(3);
        jest.mocked(socket.send).mockClear();
        await jest.advanceTimersByTimeAsync(60_010);
        await pending;
        const issues = readConversation(projectRoot, app.analystSessionId).physicalRows.filter(row => row.kind === 'model_issue');
        expect(issues).toHaveLength(1);
        const expected = [0, 1, 2, 3].map(attempt_index => ({
          ...unlinked, attempt_index, terminal_conversation_output_id: attempt_index === 3 ? issues[0]!.id : null,
        }));
        expect(readProviderExchangeEntries(projectRoot, app.analystSessionId).map(row => row.data.payload)).toMatchObject(expected);
        expect(fetch).toHaveBeenCalledTimes(4);
        expect(socket.send).toHaveBeenCalledWith(refresh);
        expect(await latest()).toMatchObject(expected[3]!);
        return;
      }
      await jest.advanceTimersByTimeAsync(59_990);
      const response = await pending;

      expect(fetch).toHaveBeenCalledTimes(3);
      expect(fetch.mock.calls[0]![1]!.body).toEqual(fetch.mock.calls[1]![1]!.body);
      expect(response.toolInvocations).toMatchObject([
        {
          tool: 'list_cards',
          params: {},
          toolCallId: 'list-project',
          result: {
            success: true,
            data: { cards: { items: [{ id: 'project' }] } },
          },
        },
      ]);

      const conversation = readConversation(projectRoot, app.analystSessionId);
      const rows = conversation.physicalRows;
      expect(rows.slice(0, 2)).toMatchObject([
        { role: 'system', kind: 'activity' },
        { role: 'user', kind: 'text', content: 'List the project cards.' },
      ]);
      const ingressUser = rows.findIndex((row) => row.role === 'user' && row.content === 'List the project cards.');
      const firstToolCall = rows.findIndex((row) => row.kind === 'tool_call' && row.tool_call_id === 'list-project');
      const firstToolResult = rows.findIndex((row) => row.kind === 'tool_result' && row.tool_call_id === 'list-project');
      const continuationIssue = rows.findIndex((row) => row.kind === 'model_issue' && row.content.includes('distinct call IDs'));
      const analystNotice = rows.findIndex((row) => row.kind === 'text' && row.content === `Analyst LLM unavailable: ${rows[continuationIssue]!.content}`);
      const expectedOrder = [ingressUser, firstToolCall, firstToolResult, continuationIssue, analystNotice];
      expect(expectedOrder.every((index) => index >= 0)).toBe(true);
      expect(expectedOrder).toEqual([...expectedOrder].sort((left, right) => left - right));

      const toolResult = JSON.parse(rows[firstToolResult]!.content) as { success: boolean; data: { cards: { items: Array<{ id: string }> } } };
      expect(toolResult).toMatchObject({ success: true, data: { cards: { items: [expect.objectContaining({ id: 'project' })] } } });

      const appLog = readAppLogEntries(projectRoot);
      expect(appLog).toContainEqual(expect.objectContaining({ type: 'event', data: expect.objectContaining({ id: 'seed-current-app-log-event' }) }));
      expect(readFileSync(path).subarray(0, prefix.length)).toEqual(prefix);
      const exchanges = readProviderExchangeEntries(projectRoot, app.analystSessionId).slice(1);
      expect(exchanges).toHaveLength(2);
      for (const exchange of exchanges) expect(exchange.data.payload).toMatchObject({ token_usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110, cached_input_tokens: 40, reasoning_output_tokens: 5 } });
      expect(JSON.stringify(exchanges)).not.toContain('must-not-escape');
      const toolCallRow = rows[firstToolCall]!;
      const issueRow = rows[continuationIssue]!;
      expect(exchanges[0]!.data.payload).toMatchObject({
        attempt_index: 1,
        status: 'ok',
        source_input_id: toolCallRow.id.slice(0, toolCallRow.id.indexOf(':tool-call:')),
        assistant_output_ids: [toolCallRow.id],
      });
      expect(exchanges[0]!.data.payload).not.toHaveProperty('terminal_conversation_output_id');
      expect(exchanges[1]!.data.payload).toMatchObject({
        attempt_index: 0,
        status: 'ok',
        source_input_id: issueRow.id.slice(0, -':error'.length),
        assistant_output_ids: [issueRow.id],
      });
      expect(exchanges[1]!.data.payload).not.toHaveProperty('terminal_conversation_output_id');

      expect(socket.send).not.toHaveBeenCalled();
      jest.advanceTimersByTime(10);
      const frames = jest.mocked(socket.send).mock.calls.map(([payload]) => JSON.parse(payload as string) as LiveSyncInvalidateFrame);
      expect(frames).toContainEqual({ t: 'invalidate', resource: 'llm-exchange', id: app.analystSessionId });
      expect(await latest()).toMatchObject({ status: 'ok', source_input_id: source, attempt_index: 1 });
    } finally {
      hub.dispose();
      jest.useRealTimers();
      await http.close();
      await fixture?.close();
    }
  });
});
