import { describe, expect, it, jest } from '@jest/globals';
import { MCP_OPERATOR_CALLER as mcpCaller, createMcpToolInvocationInstallation } from '../../src/mcp/manager-api.js';
import type { McpToolInvocationPort } from '../../src/mcp/manager-api.js';
import { invokeToolForLlm } from '../../src/tools/invocation.js';
import { testLlmToolInvocationContext, unusedMcpToolInvocation } from '../helpers/llm-test-helpers.js';
import { mcpToolBinders } from '../../src/tools/mcp-provider.js';
import { settleToolActionOutcome } from '../../src/contracts/index.js';
import { PublicationOutcomeUnknownError } from '../../src/contracts/index.js';
import { bindToolProvider } from '../helpers/bind-tool-provider.js';
import { buildInvocationSurfaceFixture } from '../helpers/invocation-surface-fixture.js';
import { McpInvokeError } from '../../src/mcp/errors.js';
import type { NativeMcpResult } from '../../src/mcp/tool-api.js';
import { mapToolsCallResponse } from '../../src/mcp/tools-call-response.js';
import { McpServerRuntime } from '../../src/mcp/server-runtime.js';
import { McpInvocationStatsRecorder } from '../../src/mcp/invocation-stats.js';
import { PROJECT_MCP_ENTRY_POLICY } from '../helpers/mcp-fixture.js';
import { BoundAgentToolSet, resolveRuntimeTool } from '../../src/tools/runtime-tool-catalog.js';

function invocation(invokeTool: McpToolInvocationPort['invokeTool'], signal?: AbortSignal, toolName = 'tool') {
  const manager = { ...unusedMcpToolInvocation, invokeTool };
  const surface = buildInvocationSurfaceFixture('executor', [bindToolProvider('mcp', mcpToolBinders, { projectRoot: '/unused', mcpCaller, mcpToolInvocation: manager })]);
  return invokeToolForLlm(surface, 'mcp_tool_call', { serverName: 'server', bindingId: '11111111-1111-4111-8111-111111111111', catalogId: '22222222-2222-4222-8222-222222222222', toolName }, testLlmToolInvocationContext({ sessionId: 'agent:executor:project', toolName: 'mcp_tool_call' }), signal);
}
async function result(value: NativeMcpResult) {
  const execution = await invocation(async () => value);
  return settleToolActionOutcome(execution.kind === 'executed' ? execution.execution.providerOutcome : execution.providerOutcome).providerResult;
}

describe('complete native MCP envelope', () => {
  it('preserves large text and safe structured metadata without truncation', async () => {
    const content: NativeMcpResult['content'] = [{ type: 'text', text: 'é'.repeat(60_000) }];
    expect(await result({ content, structuredContent: { ok: true }, _meta: { producer: 'fixture' } })).toEqual({
      success: true, content, data: { result: { structuredContent: { ok: true }, _meta: { producer: 'fixture' } }, native_content: [{ content_index: 0, type: 'text' }] },
    });
  });
  it('preserves complete ordinary text and structured content; JSON-looking text stays text', async () => {
    const content = [{ type: 'text' as const, text: '{"type":"image","password":"ordinary-example"}' }];
    const structuredContent = { type: 'image', password: 'ordinary-example' };
    expect(await result({ content, structuredContent })).toEqual({
      success: true,
      content,
      data: { result: { structuredContent }, native_content: [{ content_index: 0, type: 'text' }] },
    });
  });
  it('settles decoded JSON with ordered text, canonical resource text and opaque extensions intact', async () => {
    const reply = JSON.parse(String.raw`{
      "result": {
        "extension": ["envelope"],
        "structuredContent": {"type":"image","data":"not pixels"},
        "_meta": {"opaque":{"10":"ten","toJSON":[null,["é\n\""]],"constructor":"ordinary","__proto__":{"fixture":true},"2":"two"}},
        "content": [
          {"type":"text","text":"before é\n\"","content_index":42,"_meta":{"origin":"fixture"}},
          {"type":"resource","resource":{"uri":"fixture://note","text":"λ\n","mimeType":"text/plain","_meta":{"source":"fixture"}},"extension":[true,[null,{"z":0,"a":1}]]},
          {"type":"text","text":"after 🚀"}
        ]
      }
    }`);
    const execution = await invocation(async () => mapToolsCallResponse(reply, 'server', 'tool'));
    if (execution.kind !== 'executed') throw new Error('Expected native tool execution');
    const settled = settleToolActionOutcome(execution.execution.providerOutcome);
    const resourceText = String.raw`{"extension":[true,[null,{"a":1,"z":0}]],"resource":{"_meta":{"source":"fixture"},"mimeType":"text/plain","text":"λ\n","uri":"fixture://note"},"type":"resource"}`;
    expect(settled.providerResult).toMatchObject({
      success: true,
      content: [{ type: 'text', text: 'before é\n"' }, { type: 'text', text: resourceText }, { type: 'text', text: 'after 🚀' }],
    });
    expect(settled.settledResultBytes).toBe(
      String.raw`{"content":[{"text":"before é\n\"","type":"text"},{"text":${JSON.stringify(resourceText)},"type":"text"},{"text":"after 🚀","type":"text"}],` +
      String.raw`"data":{"native_content":[{"_meta":{"origin":"fixture"},"content_index":42,"type":"text"},{"content_index":2,"type":"text"}],` +
      String.raw`"result":{"_meta":{"opaque":{"2":"two","10":"ten","__proto__":{"fixture":true},"constructor":"ordinary","toJSON":[null,["é\n\""]]}},"extension":["envelope"],"structuredContent":{"data":"not pixels","type":"image"}}},"success":true}`,
    );
  });
  it.each([
    ['success', false],
    ['failure', true],
  ] as const)('admits a native %s at exactly 1 MiB of canonical UTF-8 but rejects one byte more', async (_label, isError) => {
    const expectedBytes = (text: string) => {
      const content = `[{"text":${JSON.stringify(text)},"type":"text"}]`;
      const metadata = '"native_content":[{"content_index":0,"type":"text"}]';
      return isError
        ? `{"data":{"content":${content},${metadata},"result":{"isError":true}},"error":"MCP tool reported an error; effects may have occurred.","success":false}`
        : `{"content":${content},"data":{${metadata},"result":{"isError":false}},"success":true}`;
    };
    const run = async (text: string) => {
      const reply = JSON.parse(JSON.stringify({ result: { isError, content: [{ type: 'text', text }] } }));
      const execution = await invocation(async () => mapToolsCallResponse(reply, 'server', 'tool'));
      if (execution.kind !== 'executed') throw new Error('Expected native tool execution');
      return settleToolActionOutcome(execution.execution.providerOutcome);
    };
    const limit = 1_048_576;
    const seed = 'é\n"';
    const text = seed + 'x'.repeat(limit - Buffer.byteLength(expectedBytes(seed), 'utf8'));
    const admitted = await run(text);
    expect(admitted.providerResult.success).toBe(!isError);
    expect(Buffer.byteLength(admitted.settledResultBytes, 'utf8')).toBe(limit);
    expect(admitted.settledResultBytes).toBe(expectedBytes(text));
    expect((await run(text + 'x')).providerResult).toStrictEqual({
      success: false, error: 'Complete native MCP text/JSON exceeds 1 MiB.',
    });
  });
  it('settles a protocol mapper rejection as a failed result', async () => {
    const execution = await invocation(async () => mapToolsCallResponse({ result: { content: [{ type: 'text', text: 1 }] } }, 'server', 'tool'));
    expect(settleToolActionOutcome(execution.kind === 'executed' ? execution.execution.providerOutcome : execution.providerOutcome).providerResult).toEqual({ success: false, error: 'Malformed native MCP tool result.' });
  });
  it('retains native errors as safe diagnostic data with no pixel selection', async () => {
    expect(await result({ isError: true, content: [{ type: 'text', text: 'failed' }, { type: 'image', data: 'not selected', mimeType: 'image/png' }] })).toEqual({
      success: false, error: 'MCP tool reported an error; effects may have occurred.', data: { result: { isError: true }, native_content: [{ content_index: 0, type: 'text' }, { content_index: 1, type: 'image', mimeType: 'image/png' }], content: [{ type: 'text', text: 'failed' }] },
    });
  });
  it('bounds ordinary transport diagnostics at the last fitting UTF-8 scalar', async () => {
    const prefix = `token=ordinary-example ${'x'.repeat(488)}`;
    expect(Buffer.byteLength(prefix)).toBe(511);
    const execution = await invocation(async () => { throw new McpInvokeError(`${prefix}🚀after`, 'TRANSPORT_ERROR', 502); });
    const settled = settleToolActionOutcome(execution.kind === 'executed' ? execution.execution.providerOutcome : execution.providerOutcome).providerResult;
    expect(settled).toEqual({ success: false, error: prefix });
  });
  it.each(['dispatch rejection', 'remote result'] as const)('distinguishes actual HTTP %s from configured endpoint data', async (mode) => {
    const endpoint = 'https://sample-user:sample-pass@mcp.example.test/private-path?sample-query=yes';
    const content = [{ type: 'text' as const, text: 'Example: password=ordinary-example; Bearer ordinary-prose 🚀' }];
    const structuredContent = { password: 'ordinary-example' };
    const methods: string[] = [];
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const request = JSON.parse(String(init?.body));
      methods.push(request.method);
      switch (request.method) {
        case 'initialize':
          return Response.json({ jsonrpc: '2.0', id: request.id, result: {} });
        case 'notifications/initialized':
          return new Response(null, { status: 202 });
        case 'tools/list':
          return Response.json({ jsonrpc: '2.0', id: request.id, result: {
            tools: [{ name: 'tool', inputSchema: { type: 'object' } }],
          } });
        case 'tools/call':
          if (mode === 'dispatch rejection') throw new TypeError(`Fetch rejected ${endpoint}`);
          return Response.json({ jsonrpc: '2.0', id: request.id, result: { content, structuredContent } });
        default:
          throw new Error(`Unexpected fixture request: ${request.method}`);
      }
    });
    let id = 0;
    const runtime = new McpServerRuntime({
      name: 'fixture',
      source: 'operator',
      config: { ...PROJECT_MCP_ENTRY_POLICY, transport: 'streamable-http', url: endpoint, autostart: false, disabled: false },
      revision: 'fixture',
      processRunner: { closeAndTerminateDirectScope: async () => ({ failed: [] }) } as never,
      processScope: {} as never,
      ids: { next: () => ++id },
      invocationStats: new McpInvocationStatsRecorder({ appendEventPrepared() {} } as never),
    });
    let transportFailure: unknown;
    const invokeTool: McpToolInvocationPort['invokeTool'] = async (caller, server, binding, catalog, tool, args, options) => {
      expect(caller).toEqual({ principal: { kind: 'card', cardId: 'project' }, operations: ['mcp_tool_call'] });
      expect(server).toBe('fixture');
      try {
        return await runtime.invokeTool(binding, catalog, tool, args, options);
      } catch (error) {
        transportFailure = error;
        throw error;
      }
    };
    const installation = createMcpToolInvocationInstallation();
    installation.installer.install({ ...unusedMcpToolInvocation, invokeTool });
    try {
      await runtime.start();
      expect(runtime.isReady()).toBe(true);
      const { catalogId } = runtime.getCatalog()!;
      const bound = new BoundAgentToolSet([resolveRuntimeTool('card', 'mcp_tool_call')]).bind({
        scope: 'card', cardId: 'project', agentName: 'executor', projectRoot: '/unused',
        mcpToolInvocation: installation.port,
      } as never);
      const execution = await invokeToolForLlm(bound, 'mcp_tool_call', {
        serverName: 'fixture', bindingId: runtime.bindingId, catalogId, toolName: 'tool',
      }, testLlmToolInvocationContext({ sessionId: 'agent:executor:project', toolName: 'mcp_tool_call' }));
      expect(methods).toEqual(['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
      const [address, request] = fetchSpy.mock.calls[3]!;
      expect(address).toBe(endpoint);
      expect(request?.method).toBe('POST');
      expect(JSON.parse(String(request?.body)).params).toEqual({ name: 'tool', arguments: {} });
      if (execution.kind !== 'executed') throw new Error('Expected actual dispatch');
      const settled = settleToolActionOutcome(execution.execution.providerOutcome);
      if (mode === 'dispatch rejection') {
        expect(transportFailure).toMatchObject({ code: 'TRANSPORT_ERROR', statusCode: 502 });
        expect(settled.providerResult).toEqual({
          success: false,
          error: "Transport error on MCP server 'fixture': tools/call HTTP POST dispatch failed",
        });
        for (const privatePart of ['sample-user', 'sample-pass', 'mcp.example.test', 'private-path', 'sample-query']) {
          expect(settled.settledResultBytes).not.toContain(privatePart);
        }
      } else {
        expect(transportFailure).toBeUndefined();
        expect(settled.providerResult).toEqual({
          success: true, content,
          data: { result: { structuredContent }, native_content: [{ content_index: 0, type: 'text' }] },
        });
      }
    } finally {
      try { await runtime.stop(); } finally { fetchSpy.mockRestore(); }
    }
  });
  it('propagates unclassified, containment and publication failures despite later cancellation', async () => {
    for (const failure of [new Error('unexpected rejection'), new Error('containment failed'), new PublicationOutcomeUnknownError()]) {
      const caller = new AbortController();
      await expect(invocation(async () => { caller.abort(new Error('later cancellation')); throw failure; }, caller.signal)).rejects.toBe(failure);
    }
  });
  it('does not swallow unexpected projection errors', async () => {
    const value: NativeMcpResult = { get content(): NativeMcpResult['content'] { throw new Error('projection failed'); } };
    await expect(invocation(jest.fn(async () => value))).rejects.toThrow('projection failed');
  });
});

describe('mapped MCP rejection diagnostics', () => {
  const prefix = "MCP server 'server' returned error for tool 'tool': ";
  const suffix = ' (code -32001)';
  const ascii = 'x'.repeat(512 - prefix.length - suffix.length);
  const longProse = 'remote failure '.repeat(60);

  async function mappedFailure(error: { code: unknown; message: unknown }, toolName?: string) {
    const execution = await invocation(
      async (_caller, server, _binding, _catalog, tool) => mapToolsCallResponse({ error }, server, tool),
      undefined,
      toolName,
    );
    if (execution.kind !== 'executed') throw new Error('Expected executed MCP rejection');
    expect(execution.execution.evidence).toStrictEqual({ kind: 'none' });
    return settleToolActionOutcome(execution.execution.providerOutcome).providerResult;
  }

  it('reserves the whole trailer in the exact 512-byte ASCII diagnostic', async () => {
    const error = prefix + ascii + suffix;
    expect(Buffer.byteLength(error, 'utf8')).toBe(512);
    expect(await mappedFailure({ code: -32001, message: ascii + longProse })).toStrictEqual({
      success: false, error,
    });
  });

  it('stops before a four-byte scalar straddling the reserved boundary', async () => {
    const prose = ascii.slice(0, -3) + 'é';
    const error = prefix + prose + suffix;
    expect(Buffer.byteLength(error, 'utf8')).toBe(511);
    expect(await mappedFailure({ code: -32001, message: `${prose}🚀${longProse}` })).toStrictEqual({
      success: false, error,
    });
  });

  it('retains the trailer even when the tool name displaces all peer prose', async () => {
    const namePrefix = "MCP server 'server' returned error for tool '";
    const toolName = 't'.repeat(600);
    expect(await mappedFailure({ code: -32001, message: 'peer prose' }, toolName)).toStrictEqual({
      success: false,
      error: namePrefix + toolName.slice(0, 512 - namePrefix.length - suffix.length) + suffix,
    });
  });

  it('leaves an already-fitting diagnostic identical', async () => {
    const message = 'short peer prose 🚀';
    expect(await mappedFailure({ code: -32001, message })).toStrictEqual({
      success: false, error: prefix + message + suffix,
    });
  });

  it.each([
    { label: 'fractional code', code: -32001.5, message: longProse },
    { label: 'numeric string code', code: '-32001', message: longProse },
    { label: 'string invalid-arguments code', code: '-32602', message: longProse },
    { label: 'nonnumeric string code', code: 'example', message: longProse },
    { label: 'non-string message', code: -32001, message: [longProse] },
  ])('keeps ordinary clipping and classification for $label', async ({ code, message }) => {
    const error = { code, message };
    const fullMessage = `${prefix}${longProse} (code ${code})`;
    expect(() => mapToolsCallResponse({ error }, 'server', 'tool')).toThrow(expect.objectContaining({
      message: fullMessage, code: `MCP_ERROR_${code}`, statusCode: 502,
    }));
    expect(await mappedFailure(error)).toStrictEqual({
      success: false, error: fullMessage.slice(0, 512),
    });
  });
});
