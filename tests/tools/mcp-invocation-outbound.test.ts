import { describe, expect, it } from '@jest/globals';

import { projectLiveToolInvocation } from '../../src/tools/tool-invocation-outbound.js';

function projectArgs(toolName: string, args: unknown) {
  return projectLiveToolInvocation({
    shape: 'complete',
    identity: {
      sessionId: 'agent:analyst:global', toolName, toolCallId: 'one', sourceInputId: 'input',
    },
    arguments: args, result: { success: true },
  }).arguments;
}

describe('MCP invocation outbound leaves', () => {
  it('suppresses the whole malformed private URL or environment slot without altering neighboring values', () => {
    expect(projectArgs('mcp_server_register', {
      note: 'synthetic',
      connection: {
        command: 'ordinary',
        env: { LABEL: ['synthetic'], OTHER: 12 },
        url: { hidden: 'synthetic' },
      },
    })).toEqual({
      note: 'synthetic',
      connection: {
        command: 'ordinary',
        env: { LABEL: '[REDACTED]', OTHER: '[REDACTED]' },
        url: '[REDACTED]',
      },
    });
  });
  it('preserves exact MCP identity and ordinary opaque call arguments', () => {
    expect(projectArgs('mcp_tool_call', {
      serverName: 'ghu_server',
        bindingId: '11111111-1111-4111-8111-111111111111', catalogId: '22222222-2222-4222-8222-222222222222',
      toolName: 'tok_primary',
      max_dimension: 'original',
      args: {
        apiKey: 'synthetic-argument-secret',
        nested: { note: 'token=synthetic-nested-secret', identity: 'sk-model' },
      },
    })).toEqual({
      serverName: 'ghu_server',
      bindingId: '11111111-1111-4111-8111-111111111111', catalogId: '22222222-2222-4222-8222-222222222222',
      toolName: 'tok_primary',
      max_dimension: 'original',
      args: {
        apiKey: 'synthetic-argument-secret',
        nested: { note: 'token=synthetic-nested-secret', identity: 'sk-model' },
      },
    });
  });
});
