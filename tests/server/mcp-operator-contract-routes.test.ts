import { afterEach, describe, expect, it, jest } from '@jest/globals';
import Fastify from 'fastify';
import { AuthPolicy } from '../../src/server/auth-policy.js';
import { ContractRuntime } from '../../src/server/contract-runtime.js';
import { testApplicationFatalPort } from '../helpers/test-application-fatal-port.js';
import { buildMcpOperatorContractHandlers } from '../../src/server/routes/operator-mcp-handlers.js';
import { mcpOperatorApiContracts } from '../../src/contracts/operator-api-mcp.js';
import type { McpToolsReadModelProvider } from '../../src/mcp/manager-api.js';
import { PROJECT_MCP_ENTRY_POLICY, READY_PROJECT_MCP_STATUS } from '../helpers/mcp-fixture.js';
import { McpLifecycleError } from '../../src/mcp/errors.js';
import { McpServerRuntime } from '../../src/mcp/server-runtime.js';

const fastifies: ReturnType<typeof Fastify>[] = [];
const unusedLifecycle = {
  async startServer(_name: string): Promise<never> { throw new Error('Unexpected start'); },
  async stopServer(_name: string): Promise<never> { throw new Error('Unexpected stop'); },
  async restartServer(_name: string): Promise<never> { throw new Error('Unexpected restart'); },
  async setServerScope(_name: string, _policy: typeof PROJECT_MCP_ENTRY_POLICY.policy): Promise<never> { throw new Error('Unexpected scope'); },
};

afterEach(async () => {
  await Promise.all(fastifies.splice(0).map((fastify) => fastify.close()));
});

function mountRoutes(options: { mcpToolsProvider: McpToolsReadModelProvider }) {
  const fastify = Fastify({ logger: false });
  fastifies.push(fastify);
  const runtime = new ContractRuntime({ authPolicy: new AuthPolicy(), eventLogger: {} as never, fatalPort: testApplicationFatalPort });
  runtime.mount(fastify, mcpOperatorApiContracts, buildMcpOperatorContractHandlers({ ...options, mcpLifecycle: unusedLifecycle }));
  return fastify;
}

describe('MCP operator contract routes', () => {
  it.each(['response', 'dispatch'])('keeps actual discovery %s rejection an authenticated internal failure, not a lifecycle conflict or ToolResult', async failure => {
    const originalFetch = globalThis.fetch;
    const terminate = jest.fn(async () => ({ failed: [] }));
    const endpoint = failure === 'dispatch'
      ? 'https://synthetic-user:synthetic-userinfo@mcp-test.invalid/synthetic-path?value=synthetic-query'
      : 'https://mcp-test.invalid/mcp';
    const runtime = new McpServerRuntime({ name: 'browser', source: 'operator', config: { ...PROJECT_MCP_ENTRY_POLICY, transport: 'streamable-http', url: endpoint, autostart: false, disabled: false }, revision: 'r', processRunner: { closeAndTerminateDirectScope: terminate } as never, processScope: {} as never, ids: { next: () => 1 }, invocationStats: {} as never });
    const fastify = Fastify({ logger: false }); fastifies.push(fastify);
    const startServer = jest.fn(async (name: string) => { await runtime.start(); return { serverName: name, status: 'running' as const, toolCount: 0 }; });
    const handlers = buildMcpOperatorContractHandlers({ mcpToolsProvider: { getToolsReadModel: () => ({ servers: [] }) }, mcpLifecycle: { ...unusedLifecycle, startServer } });
    new ContractRuntime({ authPolicy: new AuthPolicy({ apiToken: 'test-token' }), eventLogger: { appendEventPrepared() {} } as never, fatalPort: testApplicationFatalPort }).mount(fastify, mcpOperatorApiContracts, handlers);
    const fetchMock = jest.fn<typeof fetch>(async (input, init) => {
      if (failure === 'dispatch') {
        new Request(input, init);
        return new Response(null, { status: 204 });
      }
      return Response.json({ jsonrpc: '2.0', id: 1, error: { code: -32005, message: 'secret remote REST text' } });
    });
    globalThis.fetch = fetchMock;
    try {
      const url = '/api/mcp/servers/browser/start';
      expect((await fastify.inject({ method: 'POST', url, payload: {} })).statusCode).toBe(401);
      expect(fetchMock).not.toHaveBeenCalled();
      const response = await fastify.inject({ method: 'POST', url, headers: { authorization: 'Bearer test-token' }, payload: {} });
      expect(response.statusCode).toBe(500);
      expect(response.json()).not.toHaveProperty('success');
      expect(response.body).not.toContain('secret remote REST text');
      if (failure === 'dispatch') {
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock).toHaveBeenCalledWith(endpoint, expect.objectContaining({
          body: expect.stringContaining('"method":"initialize"'),
        }));
        await expect(fetchMock.mock.results[0]?.value).rejects.toThrow(endpoint);
        await expect(startServer.mock.results[0]?.value).rejects.toMatchObject({
          name: 'Error', message: 'initialize HTTP POST dispatch failed',
        });
        for (const marker of [endpoint, 'mcp-test.invalid', 'synthetic-user', 'synthetic-userinfo', 'synthetic-path', 'synthetic-query'])
          expect(response.body).not.toContain(marker);
      }
      expect(runtime.isContained()).toBe(true); expect(runtime.getTools()).toBeUndefined();
      expect(terminate).toHaveBeenCalledTimes(1);
    } finally { globalThis.fetch = originalFetch; }
  });
  it('authenticates before strict empty-body validation and maps only lifecycle conflicts', async () => {
    const fastify = Fastify({ logger: false }); fastifies.push(fastify);
    const calls: string[] = [];
    const handlers = buildMcpOperatorContractHandlers({ mcpToolsProvider: { getToolsReadModel: () => ({ servers: [] }) }, mcpLifecycle: {
      ...unusedLifecycle,
      startServer: async name => { calls.push(name); if (name === 'missing') throw new McpLifecycleError('Unknown', 404); if (name === 'disabled') throw new McpLifecycleError('Disabled', 409); if (name === 'failure') throw new Error('private failure'); return { serverName: name, status: 'running', toolCount: 2 }; },
      stopServer: async name => ({ serverName: name, status: 'stopped', toolCount: 0 }),
      restartServer: async name => { calls.push(name); if (name === 'missing') throw new McpLifecycleError('Unknown', 404); if (name === 'disabled') throw new McpLifecycleError('Disabled', 409); if (name === 'failure') throw new Error('private failure'); return { serverName: name, status: 'running', toolCount: 2 }; },
    } });
    new ContractRuntime({ authPolicy: new AuthPolicy({ apiToken: 'test-token' }), eventLogger: { appendEventPrepared() {} } as never, fatalPort: testApplicationFatalPort }).mount(fastify, mcpOperatorApiContracts, handlers);
    const headers = { authorization: 'Bearer test-token' };
    for (const action of ['start', 'stop', 'restart']) {
      const url = `/api/mcp/servers/browser/${action}`;
      const before = calls.length;
      expect((await fastify.inject({ method: 'POST', url, payload: { command: 'forbidden' } })).statusCode).toBe(401);
      expect(calls).toHaveLength(before);
      expect((await fastify.inject({ method: 'POST', url, headers, payload: { command: 'forbidden' } })).statusCode).toBe(400);
      const response = await fastify.inject({ method: 'POST', url, headers, payload: {} });
      expect(response.statusCode).toBe(200); expect(response.json()).toEqual({ serverName: 'browser', status: action === 'stop' ? 'stopped' : 'running', toolCount: action === 'stop' ? 0 : 2 });
    }
    for (const action of ['start', 'restart'])
      for (const [name, status] of [['missing', 404], ['disabled', 409], ['failure', 500]] as const)
        expect((await fastify.inject({ method: 'POST', url: `/api/mcp/servers/${name}/${action}`, headers, payload: {} })).statusCode).toBe(status);
  });
  it('omits opaque integration payload while preserving exact names, topology, and stats', async () => {
    const stat = { total: 9, success: 8, error: 1, lastInvokedAt: '2026-07-22T12:00:00.000Z' };
    const tool = {
      name: 'tok_tool',
      title: 'opaque-title-marker',
      description: 'opaque-description-marker',
      inputSchema: { type: 'object' as const, properties: { opaque_input_marker: {} } },
      outputSchema: { type: 'object' as const, properties: { opaque_output_marker: {} } },
      annotations: { title: 'opaque-annotation-marker' },
      _meta: { opaque_meta_marker: true },
    };
    const fastify = mountRoutes({
      mcpToolsProvider: { getToolsReadModel: () => ({
        servers: [{ name: 'ghu_server', transport: 'stdio', status: 'error',
              bindingId: null,
              definitionSource: null,
               ...READY_PROJECT_MCP_STATUS, ready: false, containment: 'failed', failureReason: 'containment_failed',
              processId: 'process-1', toolCount: 1, tools: [{ ...tool, stats: stat }] }],
      }) },
    });

    const tools = await fastify.inject({ method: 'GET', url: '/api/mcp/tools' });

    expect(tools.statusCode).toBe(200);
    expect(tools.json()).toEqual({
      servers: [{ name: 'ghu_server', transport: 'stdio', status: 'error',
          bindingId: null,
          definitionSource: null,
           ...READY_PROJECT_MCP_STATUS, ready: false, containment: 'failed', failureReason: 'containment_failed',
          processId: 'process-1', toolCount: 1, tools: [{ name: 'tok_tool', stats: stat }] }],
    });
    const serialized = tools.body;
    for (const marker of ['opaque-title-marker', 'opaque-description-marker', 'opaque_input_marker', 'opaque_output_marker', 'opaque-annotation-marker', 'opaque_meta_marker']) {
      expect(serialized).not.toContain(marker);
    }
  });

  it('preserves an empty MCP tools read model', async () => {
    const response = await mountRoutes({ mcpToolsProvider: { getToolsReadModel: () => ({ servers: [] }) } }).inject({ method: 'GET', url: '/api/mcp/tools' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ servers: [] });
  });
});
