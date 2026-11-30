import { describe, expect, it, jest } from '@jest/globals';
import { McpServerControlArgumentsSchema, McpToolsArgumentsSchema, McpCatalogRefreshArgumentsSchema, McpToolCallArgumentsSchema } from '../../src/contracts/index.js';
import { BoundAgentToolSet, resolveRuntimeTool } from '../../src/tools/runtime-tool-catalog.js';
import { invokeToolForLlm, surfaceToolDefinitions } from '../../src/tools/invocation.js';
import { McpInvokeError } from '../../src/mcp/tool-api.js';
import { settleToolActionOutcome } from '../../src/contracts/index.js';
import { testLlmToolInvocationContext, unusedMcpToolInvocation } from '../helpers/llm-test-helpers.js';
import type { McpCaller, McpToolInvocationPort } from '../../src/mcp/manager-api.js';
import { PROJECT_MCP_ENTRY_POLICY, READY_PROJECT_MCP_STATUS } from '../helpers/mcp-fixture.js';
import { DEFAULT_SAIVAGE_CONFIG } from '../../src/config/system-templates/registry.js';
import { compileProjectWorkflows } from '../../src/runtime/card-process/card-process-config.js';
import { McpServerRuntime } from '../../src/mcp/server-runtime.js';
import { createMcpToolInvocationInstallation } from '../../src/mcp/tool-invocation-installation.js';

function surface(names:string[], port:McpToolInvocationPort) {
  return new BoundAgentToolSet(names.map(name => resolveRuntimeTool('card', name))).bind({ scope: 'card', cardId: 'project', agentName: 'reviewer', projectRoot: '/', mcpToolInvocation: port } as never);
}
async function callSettled(names:string[], port:McpToolInvocationPort, toolName:string, args:unknown) {
  const settlement = await invokeToolForLlm(surface(names, port), toolName, args, testLlmToolInvocationContext({ sessionId: 'agent:reviewer:project', toolName }));
  return settleToolActionOutcome(settlement.kind === 'executed' ? settlement.execution.providerOutcome : settlement.providerOutcome);
}
async function call(names:string[], port:McpToolInvocationPort, toolName:string, args:unknown) {
  return (await callSettled(names, port, toolName, args)).providerResult;
}
describe('independent configured MCP admissions', () => {
  it.each(['start', 'stop', 'restart'] as const)('preserves known %s success despite cancellation after return through the installed port', async action => {
    const caller = new AbortController();
    const result = { serverName: 'one', status: action === 'stop' ? 'stopped' as const : 'running' as const, toolCount: 0 };
    const operation = jest.fn<McpToolInvocationPort['startServer']>(async () => { caller.abort(new Error('after known result')); return result; });
    const installation = createMcpToolInvocationInstallation();
    installation.installer.install({ ...unusedMcpToolInvocation, startServer: operation, stopServer: operation, restartServer: operation });
    const bound = surface(['mcp_server_control'], installation.port);
    const definitions = surfaceToolDefinitions(bound);
    expect(definitions[0]!.function.parameters).toMatchObject({ properties: { action: { enum: ['start', 'stop', 'restart'] } }, additionalProperties: false });
    const invoked = await invokeToolForLlm(bound, 'mcp_server_control', { serverName: 'one', action }, testLlmToolInvocationContext({ sessionId: 'agent:reviewer:project', toolName: 'mcp_server_control' }), caller.signal);
    expect(invoked).toMatchObject({ kind: 'executed', execution: { providerOutcome: { kind: 'succeeded', data: result } } });
    expect(operation).toHaveBeenCalledTimes(1);
    const authority: McpCaller = { principal: { kind: 'card', cardId: 'project' }, operations: ['mcp_server_control'] };
    if (action !== 'stop') expect(operation).toHaveBeenCalledWith(authority, 'one', expect.objectContaining({ signal: caller.signal, observationSource: expect.any(Object) }));
    else expect(operation).toHaveBeenCalledWith(authority, 'one');
  });
  it('strictly admits refresh separately, preserves known success and classifies bounded failures', async () => {
    const bindingId = '11111111-1111-4111-8111-111111111111';
    const catalogId = '22222222-2222-4222-8222-222222222222';
    const args = { serverName: 'one', bindingId };
    for (const bad of [{ serverName: 'one' }, { ...args, bindingId: 'bad' }, { ...args, serverName: '' }, { ...args, catalogId }])
      expect(McpCatalogRefreshArgumentsSchema.safeParse(bad).success).toBe(false);
    expect(McpToolCallArgumentsSchema.safeParse({ ...args, toolName: 'ping' }).success).toBe(false);
    expect(McpToolCallArgumentsSchema.safeParse({ ...args, catalogId, toolName: 'ping' }).success).toBe(true);
    const refreshServerCatalog = jest.fn(async () => ({ ...args, catalogId, toolCount: 0 }));
    const port = { ...unusedMcpToolInvocation, refreshServerCatalog };
    const definitions = surfaceToolDefinitions(surface(['mcp_catalog_refresh', 'mcp_tool_call'], port));
    expect(definitions.find(tool => tool.function.name === 'mcp_catalog_refresh')!.function.parameters).toMatchObject({ required: ['serverName', 'bindingId'], additionalProperties: false });
    expect(definitions.find(tool => tool.function.name === 'mcp_tool_call')!.function.parameters).toMatchObject({ required: expect.arrayContaining(['bindingId', 'catalogId']), additionalProperties: false });
    expect(await call(['mcp_catalog_refresh'], port, 'mcp_catalog_refresh', args)).toEqual({ success: true, data: { ...args, catalogId, toolCount: 0 } });
    for (const selected of ['mcp_tools', 'mcp_tool_call', 'mcp_server_control'])
      expect(await call([selected], port, 'mcp_catalog_refresh', args)).toMatchObject({ success: false, error: expect.stringContaining('Unsupported tool') });
    for (const name of ['mcp_tools', 'mcp_tool_call', 'mcp_server_control'])
      expect(await call(['mcp_catalog_refresh'], port, name, { ...args, catalogId, toolName: 'ping' })).toMatchObject({ success: false, error: expect.stringContaining('Unsupported tool') });
    expect(refreshServerCatalog).toHaveBeenCalledTimes(1);
    const installation = createMcpToolInvocationInstallation();
    await expect(call(['mcp_catalog_refresh'], installation.port, 'mcp_catalog_refresh', args)).rejects.toThrow('not installed');
    const prefix = 'token=ordinary-refresh-example ';
    const diagnostic = prefix + 'X'.repeat(512 - Buffer.byteLength(prefix));
    const failed = { ...port, refreshServerCatalog: async () => { throw new McpInvokeError(diagnostic + 'trailing', 'TRANSPORT_ERROR', 502); } };
    const refused = await call(['mcp_catalog_refresh'], failed, 'mcp_catalog_refresh', args);
    expect(refused).toEqual({ success: false, error: diagnostic });
    const caller = new AbortController();
    const known = { ...port, refreshServerCatalog: async () => { caller.abort(new Error('after publication')); return { ...args, catalogId, toolCount: 0 }; } };
    const result = await invokeToolForLlm(surface(['mcp_catalog_refresh'], known), 'mcp_catalog_refresh', args, testLlmToolInvocationContext({ toolName: 'mcp_catalog_refresh' }), caller.signal);
    expect(result).toMatchObject({ kind: 'executed', execution: { providerOutcome: { kind: 'succeeded', data: { catalogId } } } });
  });
  it('settles actual discovery rejection through the installed lifecycle port as executed failure with no evidence', async () => {
    const originalFetch = globalThis.fetch;
    const terminate = jest.fn(async () => ({ failed: [] }));
    const runtime = new McpServerRuntime({ name: 'one', source: 'operator', config: { ...PROJECT_MCP_ENTRY_POLICY, transport: 'streamable-http', url: 'http://localhost/mcp', autostart: false, disabled: false }, revision: 'r', processRunner: { closeAndTerminateDirectScope: terminate } as never, processScope: {} as never, ids: { next: () => 1 }, invocationStats: {} as never });
    const installation = createMcpToolInvocationInstallation();
    installation.installer.install({ ...unusedMcpToolInvocation, startServer: async (_caller, name, options) => { await runtime.start(options); return { serverName: name, status: 'running', toolCount: runtime.getTools()!.length }; } });
    globalThis.fetch = jest.fn(async () => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32004, message: 'secret-remote-text'.repeat(1000) } }))) as typeof fetch;
    try {
      const outcome = await invokeToolForLlm(surface(['mcp_server_control'], installation.port), 'mcp_server_control', { serverName: 'one', action: 'start' }, testLlmToolInvocationContext({ toolName: 'mcp_server_control' }));
      expect(outcome).toMatchObject({ kind: 'executed', execution: { providerOutcome: { kind: 'failed', error: expect.stringContaining('initialize rejected (code -32004)') } } });
      if (outcome.kind !== 'executed') throw new Error('Expected executor entry');
      const settled = settleToolActionOutcome(outcome.execution.providerOutcome);
      expect(settled.providerResult).toMatchObject({ success: false });
      expect(outcome.execution).toMatchObject({ evidence: { kind: 'none' } });
      const text = (settled.providerResult as { error: string }).error;
      expect(Buffer.byteLength(text)).toBeLessThanOrEqual(512);
      expect(text).not.toContain('secret-remote-text');
      expect(runtime.isContained()).toBe(true); expect(runtime.getTools()).toBeUndefined();
      expect(terminate).toHaveBeenCalledTimes(1);
    } finally { globalThis.fetch = originalFetch; }
  });
  it.each(['dispatch rejection', 'cancellation'] as const)('keeps actual startup %s distinct from a settled tool result', async mode => {
    const originalFetch = globalThis.fetch;
    const caller = new AbortController(); const reason = new TypeError('exact unknown/caller failure');
    const runtime = new McpServerRuntime({ name: 'one', source: 'operator', config: { ...PROJECT_MCP_ENTRY_POLICY, transport: 'streamable-http', url: 'http://localhost/mcp', autostart: false, disabled: false }, revision: 'r', processRunner: { closeAndTerminateDirectScope: async () => ({ failed: [] }) } as never, processScope: {} as never, ids: { next: () => 1 }, invocationStats: {} as never });
    const port = { ...unusedMcpToolInvocation, startServer: async (_caller: McpCaller, name: string, options?: Parameters<McpServerRuntime['start']>[0]) => { await runtime.start(options); return { serverName: name, status: 'running' as const, toolCount: 0 }; } };
    globalThis.fetch = jest.fn(async () => { if (mode === 'cancellation') caller.abort(reason); throw reason; }) as typeof fetch;
    try {
      const invoked = invokeToolForLlm(surface(['mcp_server_control'], port), 'mcp_server_control', { serverName: 'one', action: 'start' }, testLlmToolInvocationContext({ toolName: 'mcp_server_control' }), caller.signal);
      if (mode === 'dispatch rejection') await expect(invoked).rejects.toThrow(/^initialize HTTP POST dispatch failed$/);
      else await expect(invoked).resolves.toMatchObject({ kind: 'execution_failed' });
      expect(runtime.isContained()).toBe(true);
    } finally { globalThis.fetch = originalFetch; }
  });
  it.each(['start', 'restart'] as const)('uses compiled default role selections for %s and rejects even explicit MCP selection for Oversight', async action => {
    const workflows = compileProjectWorkflows(DEFAULT_SAIVAGE_CONFIG as never);
    const startServer = jest.fn(async (_caller: McpCaller, serverName:string) => ({ serverName, status:'running' as const, toolCount:0 }));
    const port = { ...unusedMcpToolInvocation, startServer, restartServer: startServer };
    for (const name of ['analyst', 'executor', 'reviewer', 'oversight']) {
      const agent = workflows.agents.get(name)!;
      const selected = agent.tools.filter(tool => ['mcp_server_control', 'mcp_tools', 'mcp_tool_call'].includes(tool.name));
      const scope = agent.session === 'global' ? 'global' : 'card';
       const bound = new BoundAgentToolSet(selected).bind({ scope, cardId: 'project', agentName:name, projectRoot:'/', mcpToolInvocation:port } as never);
       const invocation = await invokeToolForLlm(bound, 'mcp_server_control', {serverName:'one',action},
        testLlmToolInvocationContext({sessionId:scope === 'global' ? `agent:${name}:global` : `agent:${name}:project`,toolName:'mcp_server_control'}));
      const result = settleToolActionOutcome(invocation.kind === 'executed' ? invocation.execution.providerOutcome : invocation.providerOutcome).providerResult;
      expect(result.success).toBe(name === 'analyst' || name === 'executor');
    }
    expect(startServer).toHaveBeenCalledTimes(2);
    for (const tool of ['mcp_server_control', 'mcp_tools', 'mcp_tool_call']) {
      const config = structuredClone(DEFAULT_SAIVAGE_CONFIG);
      config.agents.oversight!.capabilities.grants.push({ tools: [tool] });
      expect(() => compileProjectWorkflows(config as never)).toThrow(`oversight.agent tool '${tool}' is forbidden`);
    }
    const config = structuredClone(DEFAULT_SAIVAGE_CONFIG);
    config.agents.reviewer!.capabilities.grants.push({ tools: ['mcp_server_control', 'mcp_tools'] });
    const reviewer = compileProjectWorkflows(config as never).agents.get('reviewer')!;
    expect(await call(reviewer.tools.filter(tool => ['mcp_server_control', 'mcp_tools'].includes(tool.name)).map(tool => tool.name), port,
      'mcp_server_control', {serverName:'one',action})).toMatchObject({success:true});
    expect(startServer).toHaveBeenCalledTimes(3);
  });
  it('requires strict explicit nonempty control/discovery arguments', () => {
    expect(McpServerControlArgumentsSchema.safeParse({ serverName: '', action: 'start' }).success).toBe(false);
    expect(McpServerControlArgumentsSchema.safeParse({ serverName: 'one', action: 'install' }).success).toBe(false);
    expect(McpServerControlArgumentsSchema.safeParse({ serverName: 'one', action: 'start', command: 'node' }).success).toBe(false);
    expect(McpToolsArgumentsSchema.safeParse({ serverName: 'one', toolName: '' }).success).toBe(false);
    expect(McpToolsArgumentsSchema.safeParse({ serverName: 'one', args: {} }).success).toBe(false);
  });
  it('permits explicitly selected Reviewer discovery/control without granting invocation, and invocation alone grants neither', async () => {
    const startServer = jest.fn(async (_caller: McpCaller, serverName:string) => ({ serverName, status: 'running' as const, toolCount: 1 }));
    const schema = { type: 'object' as const, $schema: 'https://json-schema.org/draft/2020-12/schema', properties: JSON.parse('{"scale":{"enum":["css"]},"password":true,"__proto__":true}'), required: ['scale'], additionalProperties: false };
    const port = { ...unusedMcpToolInvocation, startServer,
      getServerStatus: () => ({
        name: 'one',
        transport: 'stdio' as const,
        status: 'running' as const,
        bindingId: '11111111-1111-4111-8111-111111111111',
        definitionSource: 'operator' as const,
        ...READY_PROJECT_MCP_STATUS,
        processId: null,
       }), getServerCatalog: () => ({ serverName: 'one', bindingId: '11111111-1111-4111-8111-111111111111', catalogId: '22222222-2222-4222-8222-222222222222', tools: [{ name: 'screenshot', description: 'Native screenshot', inputSchema: schema }] }) };
    expect(await call(['mcp_tools'], port, 'mcp_tools', { serverName: 'one', toolName: 'screenshot' })).toEqual({ success: true, data: { serverName: 'one',
        bindingId: '11111111-1111-4111-8111-111111111111', catalogId: '22222222-2222-4222-8222-222222222222', tools: [{ name: 'screenshot', description: 'Native screenshot', inputSchema: schema }] } });
    expect(await call(['mcp_server_control'], port, 'mcp_server_control', { serverName: 'one', action: 'start' })).toMatchObject({ success: true, data: { status: 'running' } });
    expect(startServer).toHaveBeenCalledTimes(1);
    for (const toolName of ['mcp_tools', 'mcp_server_control']) expect(await call(['mcp_tool_call'], port, toolName, { serverName: 'one', action: 'start' })).toMatchObject({ success: false, error: expect.stringContaining('Unsupported tool') });
    expect(await call(['mcp_tools', 'mcp_server_control'], port, 'mcp_tool_call', { serverName: 'one', toolName: 'screenshot' })).toMatchObject({ success: false, error: expect.stringContaining('Unsupported tool') });
    expect(startServer).toHaveBeenCalledTimes(1);
  });
  it('counts the exact own schema members in the settled 1 MiB discovery cap', async () => {
    const name = 'mcp_tools';
    const serverName = 'one';
    const toolName = 'exact';
    const bindingId = '11111111-1111-4111-8111-111111111111';
    const catalogId = '22222222-2222-4222-8222-222222222222';
    const args = { serverName, toolName };
    const maxBytes = 1024 * 1024;
    const expectedBytes = (description: string) =>
      `{"data":{"bindingId":"${bindingId}","catalogId":"${catalogId}","serverName":"one","tools":[{"description":"Example tool","inputSchema":{"description":"${description}","properties":{"__proto__":true,"password":true},"type":"object"},"name":"exact"}]},"success":true}`;
    const description = 'X'.repeat(maxBytes - Buffer.byteLength(expectedBytes('')));
    const snapshot = (text: string) => ({
      serverName, bindingId, catalogId,
      tools: [{ name: toolName, description: 'Example tool', inputSchema: {
        type: 'object' as const,
        description: text,
        properties: JSON.parse('{"password":true,"__proto__":true}'),
      } }],
    });
    const ready = snapshot(description);
    const getServerCatalog = jest.fn<McpToolInvocationPort['getServerCatalog']>().mockReturnValue(ready);
    const port = { ...unusedMcpToolInvocation, getServerCatalog };
    const settled = await callSettled([name], port, name, args);
    expect(getServerCatalog).toHaveBeenCalledTimes(1);
    expect(getServerCatalog).toHaveBeenCalledWith({
      principal: { kind: 'card', cardId: 'project' }, operations: ['mcp_tools'],
    }, serverName);
    expect(settled.providerResult).toEqual({ success: true, data: ready });
    if (!settled.providerResult.success) throw new Error('Expected exact catalog result');
    const { tools } = settled.providerResult.data as typeof ready;
    expect(Object.hasOwn(tools[0]!.inputSchema.properties, '__proto__')).toBe(true);
    expect(tools[0]!.inputSchema.properties.__proto__).toBe(true);
    expect(settled.settledResultBytes === expectedBytes(description)).toBe(true);
    expect(Buffer.byteLength(settled.settledResultBytes)).toBe(maxBytes);

    const over = expectedBytes(`${description}X`);
    expect(Buffer.byteLength(over)).toBe(maxBytes + 1);
    expect(Buffer.byteLength(over.replace('"__proto__":true,', ''))).toBeLessThanOrEqual(maxBytes);
    getServerCatalog.mockReturnValue(snapshot(`${description}X`));
    expect(await call([name], port, name, args)).toMatchObject({ success: false, error: expect.stringContaining('exceeds 1 MiB') });
    expect(await call([name], port, name, { serverName, toolName: 'missing' })).toEqual({ success: false, error: 'MCP tool not found.' });
    getServerCatalog.mockReturnValue(undefined);
    expect(await call([name], port, name, args)).toMatchObject({ success: false, error: expect.stringContaining('stopped') });
  });
});
