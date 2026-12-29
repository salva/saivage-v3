import {
  TERMINAL_RESULT_TOOL_NAME,
  ToolResultSchema,
  projectHistoricalToolResultForOutbound,
  type ToolInvocationProjectionInput,
  type ToolResult,
} from '../contracts/index.js';
import {
  projectDynamicForOutbound,
  projectMcpConnectionDefinitionSlots,
  projectPrivateToolUrl,
  projectWorkspaceUrlArguments,
} from '../redaction/index.js';

export const KNOWN_TOOL_INVOCATION_NAMES = [
  'code_quality_javascript_eslint',
  'code_quality_typescript_eslint',
  'code_quality_python_ruff',
  'list_observed_collections',
  'query_observed_collections',
  'create_card',
  'cancel_card',
  'delete_card',
  'reopen_card',
  'restart_child_conversation',
  'queue_notification',
  'get_status',
  'start_project',
  'pause_runtime',
  'resume_runtime',
  'stop_project',
  'restart_server',
  'navigate_workspace',
  'navigate_back',
  'show_config',
  'reconfigure',
  'read_runtime_events',
  'read_runtime_errors',
  'read_control_actions',
  'list_processes_tool',
  'list_agent_sessions',
  'read_agent_session',
  'list_cards',
  'get_card',
  'get_tree',
  'list_card_versions',
  'get_card_version',
  'diff_card_versions',
  'read_record_version',
  'read',
  'resolve_workspace_url',
  'view_image',
  'write',
  'edit',
  'glob',
  'grep',
  'apply_patch',
  'run_command',
  'checkpoint_source',
  'wait_process',
  'kill_process',
  'websearch',
  'webfetch',
  'skill',
  'mcp_tool_call',
  'mcp_server_control',
  'mcp_tools',
  'mcp_catalog_refresh',
  'mcp_server_register',
  'mcp_server_replace',
  'mcp_server_unregister',
  'mcp_server_set_scope',
  'mcp_servers',
  'edit_card',
  'activate_card',
  TERMINAL_RESULT_TOOL_NAME,
] as const;

export type KnownToolInvocationName = (typeof KNOWN_TOOL_INVOCATION_NAMES)[number];
const knownToolNames = new Set<string>(KNOWN_TOOL_INVOCATION_NAMES);

export function malformedPrivateToolArguments(toolName: string): string | undefined {
  switch (toolName) {
    case 'webfetch':
      return '[Invalid Webfetch input suppressed]';
    case 'resolve_workspace_url':
      return '[Invalid workspace URL input suppressed]';
    case 'mcp_server_register':
    case 'mcp_server_replace':
      return '[Invalid MCP connection input suppressed]';
  }
}

export function projectToolInvocation(
  input: ToolInvocationProjectionInput,
): ToolInvocationProjectionInput {
  if (!knownToolNames.has(input.identity.toolName)) return projectUnsupportedInvocation(input);
  const toolName = input.identity.toolName as KnownToolInvocationName;

  switch (input.shape) {
    case 'complete': {
      const identity = { ...input.identity };
      const projectedArguments = projectParsedArguments(toolName, input.arguments);
      return {
        shape: 'complete',
        identity,
        arguments: projectedArguments,
        result: projectOpaqueResult(input.result),
      };
    }
    case 'call-row': {
      const identity = { ...input.identity };
      let parsed: unknown;
      try {
        parsed = JSON.parse(input.arguments) as unknown;
      } catch {
        return {
          shape: 'call-row',
          identity,
          arguments: malformedPrivateToolArguments(toolName) ?? input.arguments,
        };
      }
      const malformed = malformedPrivateToolArguments(toolName);
      const projectedArguments = projectParsedArguments(toolName, parsed);
      if (malformed !== undefined && projectedArguments === malformed)
        return { shape: 'call-row', identity, arguments: malformed };
      return { shape: 'call-row', identity, arguments: JSON.stringify(projectedArguments) };
    }
    case 'result-row':
      return {
        shape: 'result-row',
        identity: { ...input.identity },
        result: projectOpaqueResult(input.result),
      };
  }
}

function projectUnsupportedInvocation(
  input: ToolInvocationProjectionInput,
): ToolInvocationProjectionInput {
  switch (input.shape) {
    case 'complete':
      return {
        shape: 'complete',
        identity: { ...input.identity },
        arguments: projectDynamicForOutbound(input.arguments),
        result: projectOpaqueResult(input.result),
      };
    case 'call-row':
      return { shape: 'call-row', identity: { ...input.identity }, arguments: input.arguments };
    case 'result-row':
      return {
        shape: 'result-row',
        identity: { ...input.identity },
        result: projectOpaqueResult(input.result),
      };
  }
}

function isArgumentObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function projectParsedArguments(toolName: KnownToolInvocationName, value: unknown): unknown {
  const malformed = malformedPrivateToolArguments(toolName);
  if (toolName === 'resolve_workspace_url') return projectWorkspaceUrlArguments(value) ?? malformed;
  if (malformed !== undefined && !isArgumentObject(value)) return malformed;
  if (toolName === 'mcp_server_register' || toolName === 'mcp_server_replace')
    return projectDynamicForOutbound(projectMcpConnectionDefinitionSlots(value));
  if (toolName === 'webfetch') {
    const input = value as Record<string, unknown>;
    return projectDynamicForOutbound({
      ...input,
      ...(Object.hasOwn(input, 'url') ? { url: projectPrivateToolUrl(input['url']) } : {}),
    });
  }
  if (toolName === 'list_cards' || toolName === 'create_card') return structuredClone(value);
  return projectDynamicForOutbound(value);
}

function projectOpaqueResult(value: unknown): ToolResult {
  return projectHistoricalToolResultForOutbound(value);
}

export function projectLiveToolInvocation(
  input: Extract<ToolInvocationProjectionInput, { shape: 'complete' }>,
): Extract<ToolInvocationProjectionInput, { shape: 'complete' }> {
  const projectedArguments = knownToolNames.has(input.identity.toolName)
    ? projectParsedArguments(input.identity.toolName as KnownToolInvocationName, input.arguments)
    : projectDynamicForOutbound(input.arguments);
  return {
    shape: 'complete',
    identity: { ...input.identity },
    arguments: projectedArguments,
    result: ToolResultSchema.parse(input.result),
  };
}
