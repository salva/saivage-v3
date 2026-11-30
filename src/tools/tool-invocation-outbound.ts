import { z, type ZodTypeAny } from 'zod';
import { qualityToolInputSchema } from '../contracts/index.js';
import {
  listObservedCollectionsInputSchema,
  queryObservedCollectionsInputSchema,
} from '../contracts/index.js';

import { reconfigureParamsSchema } from '../config/index.js';
import {
  analystCancelCardInputSchema,
  analystDeleteCardInputSchema,
  analystReopenCardInputSchema,
  analystReorderChildInputSchema,
  applyPatchInputSchema,
  diffCardVersionsInputSchema,
  editWorkspaceInputSchema,
  emptyToolInputSchema,
  getCardVersionInputSchema,
  getCardInputSchema,
  getTreeInputSchema,
  globWorkspaceInputSchema,
  grepWorkspaceInputSchema,
  killProcessInputSchema,
  listAgentSessionsInputSchema,
  listCardVersionsInputSchema,
  listProcessesInputSchema,
  navigateWorkspaceInputSchema,
  plannerCancelCardInputSchema,
  plannerEditCardInputSchema,
  plannerReopenCardInputSchema,
  plannerReorderChildInputSchema,
  queueNotificationInputSchema,
  readAgentSessionInputSchema,
  readControlActionsInputSchema,
  readRecordVersionInputSchema,
  readRuntimeErrorsInputSchema,
  readRuntimeEventsInputSchema,
  readWorkspaceInputSchema,
  runCommandInputSchema,
  skillInputSchema,
  waitProcessInputSchema,
  websearchInputSchema,
  writeWorkspaceInputSchema,
  TERMINAL_RESULT_TOOL_NAME,
  ToolResultSchema,
  viewImageInputSchema,
  McpToolCallArgumentsSchema,
  McpServerControlArgumentsSchema,
  McpToolsArgumentsSchema,
  McpCatalogRefreshArgumentsSchema,
  McpServerUnregisterArgumentsSchema,
  McpServerSetScopeArgumentsSchema,
  McpServersArgumentsSchema,
  type ToolInvocationProjectionInput,
  type ToolResult,
} from '../contracts/index.js';
import { activateCardArgumentsSchema } from '../contracts/tool-api.js';
import {
  projectDynamicForOutbound,
  projectMcpConnectionDefinitionSlots,
  projectPrivateToolUrl,
} from '../redaction/index.js';
import { projectHistoricalToolResultForOutbound } from '../contracts/index.js';

const emitResultArgumentsSchema = z.object({ outcome: z.string(), summary: z.string() }).strict();

export const KNOWN_TOOL_INVOCATION_NAMES = [
  'code_quality_javascript_eslint',
  'code_quality_typescript_eslint',
  'code_quality_python_ruff',
  'list_observed_collections',
  'query_observed_collections',
  'create_card',
  'cancel_card',
  'delete_card',
  'reorder_child',
  'reopen_card',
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
      if (malformed !== undefined && !isArgumentObject(parsed))
        return { shape: 'call-row', identity, arguments: malformed };
      const projectedArguments = projectParsedArguments(toolName, parsed);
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
  const parsed = inputSchemaFor(toolName).safeParse(value);
  return projectDynamicForOutbound(parsed.success ? parsed.data : value);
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

function inputSchemaFor(
  toolName: Exclude<
    KnownToolInvocationName,
    'webfetch' | 'create_card' | 'list_cards' | 'mcp_server_register' | 'mcp_server_replace'
  >,
): ZodTypeAny {
  switch (toolName) {
    case 'cancel_card':
      return z.union([analystCancelCardInputSchema, plannerCancelCardInputSchema]);
    case 'delete_card':
      return analystDeleteCardInputSchema;
    case 'reorder_child':
      return z.union([analystReorderChildInputSchema, plannerReorderChildInputSchema]);
    case 'reopen_card':
      return z.union([analystReopenCardInputSchema, plannerReopenCardInputSchema]);
    case 'queue_notification':
      return queueNotificationInputSchema;
    case 'get_status':
    case 'start_project':
    case 'pause_runtime':
    case 'resume_runtime':
    case 'stop_project':
    case 'restart_server':
    case 'navigate_back':
    case 'show_config':
      return emptyToolInputSchema;
    case 'list_agent_sessions':
      return listAgentSessionsInputSchema;
    case 'navigate_workspace':
      return navigateWorkspaceInputSchema;
    case 'reconfigure':
      return reconfigureParamsSchema;
    case 'read_runtime_events':
      return readRuntimeEventsInputSchema;
    case 'read_runtime_errors':
      return readRuntimeErrorsInputSchema;
    case 'read_control_actions':
      return readControlActionsInputSchema;
    case 'list_processes_tool':
      return listProcessesInputSchema;
    case 'read_agent_session':
      return readAgentSessionInputSchema;
    case 'get_card':
      return getCardInputSchema;
    case 'get_tree':
      return getTreeInputSchema;
    case 'list_card_versions':
      return listCardVersionsInputSchema;
    case 'get_card_version':
      return getCardVersionInputSchema;
    case 'diff_card_versions':
      return diffCardVersionsInputSchema;
    case 'read_record_version':
      return readRecordVersionInputSchema;
    case 'read':
      return readWorkspaceInputSchema;
    case 'view_image':
      return viewImageInputSchema;
    case 'write':
      return writeWorkspaceInputSchema;
    case 'edit':
      return editWorkspaceInputSchema;
    case 'glob':
      return globWorkspaceInputSchema;
    case 'grep':
      return grepWorkspaceInputSchema;
    case 'apply_patch':
      return applyPatchInputSchema;
    case 'run_command':
      return runCommandInputSchema;
    case 'checkpoint_source':
      return emptyToolInputSchema;
    case 'wait_process':
      return waitProcessInputSchema;
    case 'kill_process':
      return killProcessInputSchema;
    case 'websearch':
      return websearchInputSchema;
    case 'skill':
      return skillInputSchema;
    case 'code_quality_javascript_eslint':
    case 'code_quality_typescript_eslint':
    case 'code_quality_python_ruff':
      return qualityToolInputSchema;
    case 'list_observed_collections':
      return listObservedCollectionsInputSchema;
    case 'query_observed_collections':
      return queryObservedCollectionsInputSchema;
    case 'mcp_tool_call':
      return McpToolCallArgumentsSchema;
    case 'mcp_server_control':
      return McpServerControlArgumentsSchema;
    case 'mcp_tools':
      return McpToolsArgumentsSchema;
    case 'mcp_catalog_refresh':
      return McpCatalogRefreshArgumentsSchema;
    case 'mcp_servers':
      return McpServersArgumentsSchema;
    case 'mcp_server_unregister':
      return McpServerUnregisterArgumentsSchema;
    case 'mcp_server_set_scope':
      return McpServerSetScopeArgumentsSchema;
    case 'edit_card':
      return plannerEditCardInputSchema;
    case 'activate_card':
      return activateCardArgumentsSchema;
    case 'emit_result':
      return emitResultArgumentsSchema;
  }
}
