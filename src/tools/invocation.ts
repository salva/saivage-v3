import { z } from 'zod';

import {
  throwIfPublicationOutcomeUnknown,
  zodToJsonSchemaMini,
  toolFailed,
  toolContentSucceeded,
  type ToolDefinition as LlmToolDefinition,
  type ToolActionOutcome,
  type ToolResultContentBlock,
} from '../contracts/index.js';
import type { AgentName, RenderedText, ToolResultPolicyTemplate } from '../schemas/index.js';
import type { LlmToolInvocationContext } from '../runtime/runtime-api.js';
import { publishConversationImage } from '../persistence/session-api.js';
import { McpToolInvocationNotInstalledError } from '../mcp/tool-api.js';
import {
  boundedToolError,
  DiscoveryBudgetTooSmallError,
  DiscoveryCollectionPositionError,
  DiscoveryTextPositionError,
} from './response-packer.js';

export type ToolExecutionContext =
  | LlmToolInvocationContext
  | Readonly<{
      kind: 'external';
      invocationId: string;
      principal: string;
      signal: AbortSignal;
    }>;
/** Normalized call-local PNGs. Never part of the durable ToolResult union. */
export type ProducedToolContent =
  | { readonly type: 'text'; readonly text: string }
  | {
      readonly type: 'image';
      readonly bytes: Buffer;
      readonly dimensions: { width: number; height: number };
    };

type ToolEvidenceMode = ToolResultPolicyTemplate['evidenceMode'];

type ToolExecutionEvidenceInput<M extends ToolEvidenceMode> = M extends 'canonical_locator'
  ? { kind: 'canonical_locator'; locator: string; sha256: string }
  : M extends 'observational_query'
    ? { kind: 'observational_result_bytes' }
    : { kind: 'none' };

export type ToolExecutionResult<M extends ToolEvidenceMode> = (
  | Readonly<{ providerOutcome: ToolActionOutcome; evidence: { kind: 'none' } }>
  | Readonly<{
      providerOutcome: ToolActionOutcome;
      evidence: ToolExecutionEvidenceInput<M>;
    }>
) &
  Readonly<{
    /** Producer-owned outbound-safe prose, separate from returned data and native blocks. */
    guidance?: RenderedText;
    stopAfterChild?: true;
    producedContent?: {
      readonly projectRoot: string;
      readonly blocks: readonly ProducedToolContent[];
    };
  }>;

export type ExecutedToolSettlement = Readonly<{
  kind: 'executed';
  execution: ToolExecutionResult<ToolEvidenceMode>;
}>;
type SyntheticToolSettlementOrigin =
  'rejected_before_execution' | 'unsupported_tool' | 'execution_failed';
type SyntheticToolSettlement = Readonly<{
  kind: SyntheticToolSettlementOrigin;
  providerOutcome: ToolActionOutcome;
  guidance?: RenderedText;
}>;
export type ToolSettlementInput = ExecutedToolSettlement | SyntheticToolSettlement;

export function syntheticToolSettlement(
  kind: SyntheticToolSettlementOrigin,
  error: string,
  data?: unknown,
  guidance?: RenderedText,
): SyntheticToolSettlement {
  return Object.freeze({
    kind,
    providerOutcome: toolFailed(error, data),
    ...(guidance === undefined ? {} : { guidance }),
  });
}

export function executedNoneSettlement(providerOutcome: ToolActionOutcome): ExecutedToolSettlement {
  return Object.freeze({
    kind: 'executed',
    execution: Object.freeze({ providerOutcome, evidence: Object.freeze({ kind: 'none' }) }),
  });
}

export const OPERATIONAL_RESULT_POLICY_TEMPLATE: ToolResultPolicyTemplate & {
  evidenceMode: 'none';
} = Object.freeze({
  storage: 'durable',
  replacement: Object.freeze({ kind: 'retain' }),
  settledAudience: 'primary_and_summarizer',
  evidenceMode: 'none',
});
export const OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE: ToolResultPolicyTemplate & {
  evidenceMode: 'observational_query';
} = Object.freeze({
  storage: 'durable',
  replacement: Object.freeze({ kind: 'retain' }),
  settledAudience: 'summarizer_only',
  evidenceMode: 'observational_query',
});
export const CANONICAL_LOCATOR_RESULT_POLICY_TEMPLATE: ToolResultPolicyTemplate & {
  evidenceMode: 'canonical_locator';
} = Object.freeze({
  storage: 'durable',
  replacement: Object.freeze({ kind: 'retain' }),
  settledAudience: 'summarizer_only',
  evidenceMode: 'canonical_locator',
});
export const MCP_RESULT_POLICY_TEMPLATE: ToolResultPolicyTemplate & { evidenceMode: 'none' } =
  OPERATIONAL_RESULT_POLICY_TEMPLATE;
export const EMIT_RESULT_POLICY_TEMPLATE: ToolResultPolicyTemplate & { evidenceMode: 'none' } =
  OPERATIONAL_RESULT_POLICY_TEMPLATE;
export const UNSUPPORTED_TOOL_RESULT_POLICY_TEMPLATE: ToolResultPolicyTemplate & {
  evidenceMode: 'none';
} = OPERATIONAL_RESULT_POLICY_TEMPLATE;

export function executedToolOutcome<M extends 'none' | 'observational_query'>(
  mode: M,
  outcome: ToolActionOutcome,
): ToolExecutionResult<M> {
  if (outcome.kind === 'succeeded' && mode === 'observational_query')
    return {
      providerOutcome: outcome,
      evidence: { kind: 'observational_result_bytes' },
    } as ToolExecutionResult<M>;
  return { providerOutcome: outcome, evidence: { kind: 'none' } } as ToolExecutionResult<M>;
}

export function executeToolAction<M extends 'none' | 'observational_query'>(
  mode: M,
  action: () => Promise<ToolActionOutcome>,
): Promise<ToolExecutionResult<M>> {
  return action().then((outcome) => executedToolOutcome(mode, outcome));
}

export function executeCanonicalLocatorToolAction(
  action: () => Promise<{ outcome: ToolActionOutcome; locator: string; sha256: string }>,
): Promise<ToolExecutionResult<'canonical_locator'>> {
  return action().then((outcome) =>
    outcome.outcome.kind === 'succeeded'
      ? {
          providerOutcome: outcome.outcome,
          evidence: { kind: 'canonical_locator', locator: outcome.locator, sha256: outcome.sha256 },
        }
      : { providerOutcome: outcome.outcome, evidence: { kind: 'none' } },
  );
}

export interface ToolDefinition<Args = unknown, M extends ToolEvidenceMode = ToolEvidenceMode> {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: z.ZodType<Args>;
  readonly resultPolicyTemplate: ToolResultPolicyTemplate & { evidenceMode: M };
  readonly concurrentRead?: (args: unknown) => boolean;
  readonly executor: (
    args: Args,
    signal: AbortSignal,
    context?: ToolExecutionContext,
  ) => Promise<ToolExecutionResult<M>>;
}

interface ToolSpecification<Args = unknown> {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: z.ZodType<Args>;
}

export interface ToolBinder<
  Context,
  Args = unknown,
  M extends ToolEvidenceMode = ToolEvidenceMode,
> {
  readonly name: string;
  readonly description: string;
  readonly resultPolicyTemplate: ToolResultPolicyTemplate & { evidenceMode: M };
  bind(context: Context): ToolDefinition<Args, M>;
}

export type ToolProviderCleanupReason =
  | { kind: 'activation_settled'; status: 'done' | 'blocked' | 'failed' | 'cancelled' | 'stopped' }
  | { kind: 'session_closed' }
  | { kind: 'runtime_shutdown' };

export interface ToolProvider {
  readonly providerName: string;
  readonly tools: readonly ToolDefinition<any>[];
  cleanup?(reason: ToolProviderCleanupReason): Promise<void> | void;
}

export interface InvocationSurface {
  readonly agentName: AgentName;
  readonly tools: ReadonlyMap<string, ToolDefinition<any>>;
  readonly providers: readonly ToolProvider[];
}

export class ToolArgumentValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ToolArgumentValidationError';
  }
}

export function isExpectedToolInputFailure(
  error: unknown,
): error is
  | ToolArgumentValidationError
  | DiscoveryBudgetTooSmallError
  | DiscoveryCollectionPositionError
  | DiscoveryTextPositionError {
  return (
    error instanceof ToolArgumentValidationError ||
    error instanceof DiscoveryBudgetTooSmallError ||
    error instanceof DiscoveryCollectionPositionError ||
    error instanceof DiscoveryTextPositionError
  );
}

export function defineTool<Args, M extends ToolEvidenceMode>(definition: {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: z.ZodType<Args>;
  readonly resultPolicyTemplate: ToolResultPolicyTemplate & { evidenceMode: M };
  readonly concurrentRead?: (args: unknown) => boolean;
  readonly executor: (
    args: Args,
    signal: AbortSignal,
    context?: ToolExecutionContext,
  ) => Promise<ToolExecutionResult<M>>;
}): ToolDefinition<Args, M> {
  return definition;
}

export function defineToolBinder<
  Args,
  Context = any,
  M extends ToolEvidenceMode = ToolEvidenceMode,
>(definition: {
  readonly name: string;
  readonly description: string;
  readonly resultPolicyTemplate: ToolResultPolicyTemplate & { evidenceMode: M };
  readonly inputSchema: (context: Context) => z.ZodType<Args>;
  readonly concurrentRead?: (args: unknown) => boolean;
  readonly executor: (
    context: Context,
    args: Args,
    signal: AbortSignal,
    invocation?: ToolExecutionContext,
  ) => Promise<ToolExecutionResult<M>>;
}): ToolBinder<Context, Args, M> {
  return Object.freeze({
    name: definition.name,
    description: definition.description,
    resultPolicyTemplate: definition.resultPolicyTemplate,
    bind: (context: Context) =>
      defineTool({
        name: definition.name,
        description: definition.description,
        inputSchema: definition.inputSchema(context),
        concurrentRead: definition.concurrentRead,
        resultPolicyTemplate: definition.resultPolicyTemplate,
        executor: (args, signal, invocation) =>
          definition.executor(context, args, signal, invocation),
      }),
  });
}

export function toolSchemaDiagnostic(error: z.ZodError): string {
  return JSON.stringify(error.issues, z.util.jsonStringifyReplacer);
}

export async function invokeTool(
  surface: InvocationSurface,
  name: string,
  args: unknown,
  context: ToolExecutionContext,
  signal?: AbortSignal,
): Promise<ToolSettlementInput> {
  signal = context.kind === 'external' ? context.signal : signal;
  let executorEntered = false;
  try {
    const definition = surface.tools.get(name);
    if (!definition)
      return syntheticToolSettlement(
        'unsupported_tool',
        context.kind === 'external'
          ? 'Unsupported or unavailable tool.'
          : `Unsupported tool '${name}' for agent '${surface.agentName}'.`,
      );
    const parsed = definition.inputSchema.safeParse(args);
    if (!parsed.success)
      return syntheticToolSettlement(
        'rejected_before_execution',
        context.kind === 'external' || name === 'resolve_workspace_url'
          ? 'Tool arguments do not match the selected tool schema.'
          : toolSchemaDiagnostic(parsed.error),
      );
    if (signal?.aborted)
      return syntheticToolSettlement(
        'rejected_before_execution',
        'Tool execution was cancelled before entry.',
      );
    executorEntered = true;
    const execution = await definition.executor(
      parsed.data,
      signal ?? new AbortController().signal,
      context,
    );
    return { kind: 'executed', execution };
  } catch (error) {
    throwIfPublicationOutcomeUnknown(error);
    if (signal?.aborted && error === signal.reason)
      return executorEntered
        ? cancelledExecution(signal)
        : syntheticToolSettlement(
            'rejected_before_execution',
            'Tool execution was cancelled before entry.',
          );
    if (error instanceof McpToolInvocationNotInstalledError) throw error;
    if (isExpectedToolInputFailure(error)) {
      const message = boundedToolError(error.message);
      return executorEntered
        ? executedNoneSettlement(toolFailed(message))
        : syntheticToolSettlement('rejected_before_execution', message);
    }
    throw error;
  }
}

function cancelledExecution({ reason }: AbortSignal): SyntheticToolSettlement {
  return syntheticToolSettlement(
    'execution_failed',
    boundedToolError(reason instanceof Error ? reason.message : String(reason)),
  );
}

/** Only the real LLM owner selects immutable images into its conversation. */
export async function invokeToolForLlm(
  surface: InvocationSurface,
  name: string,
  args: unknown,
  context: LlmToolInvocationContext,
  signal?: AbortSignal,
): Promise<ToolSettlementInput> {
  const settlement = await invokeTool(surface, name, args, context, signal);
  if (settlement.kind !== 'executed') return settlement;
  if (settlement.execution.producedContent && signal?.aborted) return cancelledExecution(signal);
  return { kind: 'executed', execution: settleToolExecutionForLlm(settlement.execution, context) };
}

export function settleToolExecutionForLlm<M extends ToolEvidenceMode>(
  produced: ToolExecutionResult<M>,
  context: LlmToolInvocationContext,
): ToolExecutionResult<M> {
  if (!produced.producedContent) return produced;
  const { producedContent, ...execution } = produced;
  if (execution.providerOutcome.kind !== 'succeeded')
    throw new Error('Produced images require a successful tool outcome.');
  const content: ToolResultContentBlock[] = producedContent.blocks.map((block) =>
    block.type === 'text'
      ? block
      : {
          type: 'image',
          image: publishConversationImage(
            producedContent.projectRoot,
            context.sessionId,
            block.bytes,
            block.dimensions,
          ),
        },
  );
  return {
    ...execution,
    providerOutcome: toolContentSucceeded(execution.providerOutcome.data, content),
  };
}

export async function cleanupInvocationSurface(
  surface: InvocationSurface,
  reason: ToolProviderCleanupReason,
): Promise<void> {
  await Promise.all(surface.providers.map((provider) => provider.cleanup?.(reason)));
}

export function llmToolDefinition(tool: ToolSpecification<unknown>): LlmToolDefinition {
  return {
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: zodToJsonSchemaMini(tool.inputSchema),
    },
  };
}

export function surfaceToolDefinitions(surface: InvocationSurface): LlmToolDefinition[] {
  return Array.from(surface.tools.values(), llmToolDefinition);
}
