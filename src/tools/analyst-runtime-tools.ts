import { listControlActions } from '../persistence/index.js';
import type { AnalystToolOutcome, ToolContext } from './analyst-tool-types.js';
import { emptyInput } from './tool-definition.js';
import { toolFailure, toolFailureFromError } from './analyst-tool-helpers.js';
import {
  defineToolBinder,
  executeToolAction,
  OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE,
  OPERATIONAL_RESULT_POLICY_TEMPLATE,
  type ToolBinder,
} from './invocation.js';
import { EVENT_QUERY_MAX_LIMIT } from '../application/index.js';
import {
  readControlActionsInputSchema,
  toolSucceeded,
  WorkGcBusyError,
} from '../contracts/index.js';

const JSONL_TAIL_DEFAULT = 50;

export async function start_project(
  ctx: ToolContext,
  _params: Record<string, never> = {},
): Promise<AnalystToolOutcome> {
  let data;
  try {
    data = await ctx.runtime.startProject();
  } catch (error) {
    if (error instanceof WorkGcBusyError) return toolFailure(error.message);
    throw error;
  }
  if (data.started) return toolSucceeded(data);
  return toolFailure(data.error, {
    status: data.status,
    started: data.started,
    stopped: data.stopped,
    refusal: data.refusal,
  });
}

export async function pause_runtime(
  ctx: ToolContext,
  _params: Record<string, never> = {},
): Promise<AnalystToolOutcome> {
  const state = ctx.runtime.getStatus();
  if (state.status !== 'running' && !ctx.runtime.hasWorkGcMaintenanceHold())
    return toolFailure(
      state.status === 'stopped'
        ? 'Runtime is stopped. Use start_project to start it; Pause is only available while the runtime is running.'
        : `Cannot pause runtime from '${state.status}'. Pause is only available while the runtime is running.`,
      { runtime_status: state.status },
    );
  ctx.runtime.pause();
  const updated = ctx.runtime.getStatus();
  return toolSucceeded({ status: updated.status });
}

export async function resume_runtime(
  ctx: ToolContext,
  _params: Record<string, never> = {},
): Promise<AnalystToolOutcome> {
  const state = ctx.runtime.getStatus();
  if (state.status === 'error')
    return toolFailure(
      'Runtime is in error state. Inspect Debug Errors and fix the underlying failure before attempting recovery.',
      { runtime_status: state.status },
    );
  if (state.status !== 'paused')
    return toolFailure(
      state.status === 'stopped'
        ? 'Runtime is stopped. Use start_project to start it; Resume is only available for paused execution.'
        : `Cannot resume runtime from '${state.status}'. Resume is only available for paused execution.`,
      { runtime_status: state.status },
    );
  try {
    ctx.runtime.resume();
  } catch (error) {
    if (error instanceof WorkGcBusyError) return toolFailure(error.message);
    throw error;
  }
  const updated = ctx.runtime.getStatus();
  return toolSucceeded({ status: updated.status });
}

export async function stop_project(
  ctx: ToolContext,
  _params: Record<string, never> = {},
): Promise<AnalystToolOutcome> {
  return toolSucceeded(await ctx.runtime.stopProject());
}

export async function restart_server(
  ctx: ToolContext,
  _params: Record<string, never> = {},
): Promise<AnalystToolOutcome> {
  if (!ctx.restartCapability.available)
    return toolFailure('restart unavailable: operator authentication disabled');
  return toolSucceeded({ restart: 'confirmation_required', confirmationMessage: 'RESTART SERVER' });
}

async function read_control_actions(
  ctx: ToolContext,
  params: { limit?: number; since?: string },
): Promise<AnalystToolOutcome> {
  try {
    const limit = Math.min(Math.max(1, params.limit ?? JSONL_TAIL_DEFAULT), EVENT_QUERY_MAX_LIMIT);
    const all = listControlActions(
      ctx.projectRoot,
      params.since ? { since: params.since } : undefined,
    );
    const tail = all.slice(-limit);
    return toolSucceeded({ total_lines: all.length, returned: tail.length, actions: tail });
  } catch (err) {
    return toolFailureFromError(err);
  }
}

export const analystRuntimeToolBinders: readonly ToolBinder<ToolContext, any>[] = Object.freeze([
  defineToolBinder({
    name: 'start_project',
    description:
      'Launch root project execution from stopped runtime; success means launch, not project completion. Paused execution uses resume_runtime for authorized continuation of the same Run. Terminal roots return an ordinary failed result: inspect get_card/get_status and relevant read_agent_session diagnostics. FAILED/DONE require explicit authorized, intervention-ready reopen_card({cardId:"project"}) before a separately authorized Start; DONE may remain done. CANCELLED requires operator disposition. Refusal metadata is an observation, not permission or a retry guarantee; entry refusal may follow effects. Never blindly repeat unknown effects.',
    resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
    inputSchema: () => emptyInput,
    executor: (ctx, args) => executeToolAction('none', () => start_project(ctx, args)),
  }),
  defineToolBinder({
    name: 'pause_runtime',
    description: 'Globally pause the runtime.',
    resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
    inputSchema: () => emptyInput,
    executor: (ctx, args) => executeToolAction('none', () => pause_runtime(ctx, args)),
  }),
  defineToolBinder({
    name: 'resume_runtime',
    description: 'Resume the runtime after a pause.',
    resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
    inputSchema: () => emptyInput,
    executor: (ctx, args) => executeToolAction('none', () => resume_runtime(ctx, args)),
  }),
  defineToolBinder({
    name: 'stop_project',
    description: 'Stop project execution without disposing or restarting the server.',
    resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
    inputSchema: () => emptyInput,
    executor: (ctx, args) => executeToolAction('none', () => stop_project(ctx, args)),
  }),
  defineToolBinder({
    name: 'restart_server',
    description:
      'Request server restart confirmation without scheduling a restart. In the built-in Analyst, make restart_server the only tool call in this response; success ends the current exchange. Only separate authenticated operator confirmation can schedule the restart.',
    resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
    inputSchema: () => emptyInput,
    executor: (ctx, args) => executeToolAction('none', () => restart_server(ctx, args)),
  }),
  defineToolBinder({
    name: 'read_control_actions',
    description:
      'Read retained settled control-action entries for the bounded audited Analyst mutation surface. Historical entries remain readable regardless of recorded actor. This is not a complete mutation or runtime-control history; inspect conversations and runtime events for their respective evidence.',
    resultPolicyTemplate: OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE,
    inputSchema: () => readControlActionsInputSchema,
    executor: (ctx, args) =>
      executeToolAction('observational_query', () => read_control_actions(ctx, args)),
  }),
]);
