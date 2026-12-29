import { z } from 'zod';
import {
  assertReachedObjectAuthority,
  type DirectObjectAuthority,
} from './direct-object-authority.js';
import { isRuntimeStoppedInterruption } from '../runtime/runtime-api.js';

import type { CardService, NewChildCardInput } from '../cards/store-api.js';
import {
  activateCardArgumentsSchema,
  formatActivateCardResult,
  type ActivateCardArguments,
} from '../contracts/tool-api.js';
import type { CardRecord, CardTypeName } from '../schemas/index.js';
import {
  defineToolBinder,
  executeToolAction,
  executedToolOutcome,
  type ToolExecutionResult,
  OPERATIONAL_RESULT_POLICY_TEMPLATE,
  type ToolBinder,
} from './invocation.js';
import {
  toolFailed,
  toolSucceeded,
  throwIfPublicationOutcomeUnknown,
  plannerCancelCardInputSchema,
  createPlannerCreateCardInputSchema,
  plannerEditCardInputSchema,
  plannerReopenCardInputSchema,
  restartChildConversationInputSchema,
  type ToolActionOutcome,
} from '../contracts/index.js';
import type { ToolExecutionContext } from './invocation.js';
import type { PlannerChildControlPort } from '../runtime/runtime-api.js';
import { cardParentId } from '../schemas/index.js';

interface PlannerControlStore {
  read(cardId: string): CardRecord | null;
  create?(input: NewChildCardInput): CardRecord;
  editCard?: CardService['editCard'];
}

export interface PlannerControlProviderContext {
  readonly authority: DirectObjectAuthority;
  readonly agentName: import('../schemas/index.js').AgentName;
  readonly projectRoot: string;
  readonly parentCardId: string;
  readonly sessionId: string;
  readonly store: PlannerControlStore;
  readonly parentControl: PlannerChildControlPort;
  readonly childCreationTypes: ReadonlySet<CardTypeName>;
  readonly childActivationTypes: ReadonlySet<CardTypeName>;
}

export const plannerControlToolBinders: readonly ToolBinder<PlannerControlProviderContext, any>[] =
  Object.freeze([
    defineToolBinder({
      name: 'create_card',
      description:
        'Create a direct child with the complete assignment supplied in bootstrap_content. The parent is inferred from the planner session and cannot be supplied.',
      resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
      inputSchema: (ctx) => createPlannerCreateCardInputSchema(ctx.childCreationTypes),
      executor: (ctx, args) => executeToolAction('none', async () => createCard(ctx, args)),
    }),
    defineToolBinder({
      name: 'edit_card',
      description:
        'Change only an immediate child’s title. RUNNING, DONE and CANCELLED refuse edits. An admitted unchanged title publishes nothing. A title change on BLOCKED or FAILED publishes CHANGED before the title; other editable statuses retain their status. You cannot request a status or activate the child here. Use permitted record write/edit tools to amend its accepted brief.',
      resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
      inputSchema: () => plannerEditCardInputSchema,
      executor: (ctx, args) => executeToolAction('none', async () => editCard(ctx, args)),
    }),
    defineToolBinder({
      name: 'cancel_card',
      description:
        'Destructively cancel a planner-managed immediate child only when it is obsolete, duplicate, mis-scoped, or explicitly rejected; not a scheduling/defer primitive and not for avoiding actionable backlog work.',
      resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
      inputSchema: () => plannerCancelCardInputSchema,
      executor: (ctx, args) => executeToolAction('none', async () => cancelCard(ctx, args)),
    }),
    defineToolBinder({
      name: 'activate_card',
      description:
        'Where permitted, activate one immediate child from BACKLOG, CHANGED, BLOCKED or STOPPED and return its result. DONE, FAILED and CANCELLED cannot start directly. When progress is plausible under a sound brief, you can activate a BLOCKED child directly without editing or reopening. Supply nonblank instructions for this activation, not replacement requirements. Batch up to 16 tool calls per response. Earlier calls settle before activation; later calls wait for the child and run only if its outcome is done. A tool failure stops unstarted calls. If a call depends on a result, wait for that result before requesting it.',
      resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
      inputSchema: () => activateCardArgumentsSchema,
      executor: (ctx, args, signal, invocation) => activateCard(ctx, args, signal, invocation),
    }),
    defineToolBinder({
      name: 'reopen_card',
      description:
        'As the active parent, reopen one authorized immediate child in DONE or FAILED with no activation owner for reconsideration. Success changes it to CHANGED without editing its content, erasing history or starting work. If further work is warranted and permitted, activate separately.',
      resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
      inputSchema: () => plannerReopenCardInputSchema,
      executor: (ctx, args) => executeToolAction('none', async () => reopenCard(ctx, args)),
    }),
    defineToolBinder({
      name: 'restart_child_conversation',
      description:
        "As the active parent, restart one named workflow agent’s working conversation on an immediate child with no activation owner. Use only for obstructive stale reasoning, not stale direction or a refusal alone. Prior dialogue and summary leave working context; protected instructions, safety facts, obligations and prior effects remain. For a direct activate_card return or its quoted copy with success:true, data.outcome:'blocked' and data.result.kind:'content-policy-refusal', match data.card_id and the card in data.result.session_id (agent:<agent_name>:<card_id>) to the activated child. The full agent_name identifies the refusing agent but grants no permission. Never guess from summary prose. Success selects a segment only. Wait for the result before deciding on separate activation; restart neither reopens nor starts work.",
      resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
      inputSchema: () => restartChildConversationInputSchema,
      executor: (ctx, args, signal, invocation) =>
        executeToolAction('none', async () => {
          signal.throwIfAborted();
          if (
            invocation?.kind !== 'llm' ||
            invocation.toolName !== 'restart_child_conversation' ||
            invocation.sessionId !== ctx.sessionId
          )
            return failure('restart_child_conversation requires a current parent LLM invocation.');
          if (cardParentId(args.card_id) !== ctx.parentCardId)
            return failure(
              'restart_child_conversation can target only an immediate child of the invoking card.',
            );
          return toolSucceeded(
            ctx.parentControl.restartChildConversation({
              authority: ctx.authority,
              sessionId: invocation.sessionId,
              childCardId: args.card_id,
              agentName: args.agent_name,
            }),
          );
        }),
    }),
  ]);

function createCard(
  ctx: PlannerControlProviderContext,
  record: z.infer<ReturnType<typeof createPlannerCreateCardInputSchema>>,
): ToolActionOutcome {
  const parent = ctx.store.read(ctx.parentCardId);
  if (!parent) return failure(`Planner parent card '${ctx.parentCardId}' not found.`);
  assertPlannerTarget(ctx, 'create_card', parent.id);
  if (!ctx.store.create) throw new Error('Planner create_card requires a mutable card store.');
  const input: NewChildCardInput = {
    type: record.type,
    parent: ctx.parentCardId,
    title: record.title,
    bootstrap_content: record.bootstrap_content,
    created_by: ctx.agentName,
    bootstrap_author: { kind: 'card-agent', agent: ctx.agentName, card_id: ctx.parentCardId },
  };
  return toolSucceeded({ card: compactPlannerToolCard(ctx.store.create(input)) });
}

function editCard(
  ctx: PlannerControlProviderContext,
  record: z.infer<typeof plannerEditCardInputSchema>,
): ToolActionOutcome {
  const child = requireImmediateChild(ctx, record.card_id, 'edit_card');
  if (!child.success) return failure(child.error);
  assertPlannerTarget(ctx, 'edit_card', child.card.id);
  if (['running', 'done', 'cancelled'].includes(child.card.lifecycle.status))
    return failure(
      `edit_card cannot edit ${child.card.lifecycle.status} child '${record.card_id}'.`,
    );
  if (!ctx.store.editCard) throw new Error('Planner edit_card requires a mutable card store.');
  const updated = ctx.store.editCard(record.card_id, { title: record.title }, ctx.agentName);
  return toolSucceeded({ card: compactPlannerToolCard(updated) });
}

async function cancelCard(
  ctx: PlannerControlProviderContext,
  record: z.infer<typeof plannerCancelCardInputSchema>,
): Promise<ToolActionOutcome> {
  if (record.card_id.length === 0) return failure('cancel_card requires card_id.');
  if (record.card_id === 'project' || cardParentId(record.card_id) !== ctx.parentCardId)
    return failure(`cancel_card can target only immediate children of '${ctx.parentCardId}'.`);
  try {
    return toolSucceeded(
      await ctx.parentControl.cancelChild({
        authority: ctx.authority,
        childCardId: record.card_id,
        reason: record.reason ?? 'planner_cancel_card',
      }),
    );
  } catch (error) {
    throwIfPublicationOutcomeUnknown(error);
    if (isRuntimeStoppedInterruption(error)) throw error;
    return failure(error instanceof Error ? error.message : String(error));
  }
}

async function reopenCard(
  ctx: PlannerControlProviderContext,
  record: z.infer<typeof plannerReopenCardInputSchema>,
): Promise<ToolActionOutcome> {
  if (record.card_id === 'project' || cardParentId(record.card_id) !== ctx.parentCardId)
    return failure(`reopen_card can target only immediate children of '${ctx.parentCardId}'.`);
  try {
    return toolSucceeded(
      ctx.parentControl.reopenChild({ childCardId: record.card_id, authority: ctx.authority }),
    );
  } catch (error) {
    throwIfPublicationOutcomeUnknown(error);
    if (isRuntimeStoppedInterruption(error)) throw error;
    return failure(error instanceof Error ? error.message : String(error));
  }
}

async function activateCard(
  ctx: PlannerControlProviderContext,
  record: ActivateCardArguments,
  signal: AbortSignal,
  invocation?: ToolExecutionContext,
): Promise<ToolExecutionResult<'none'>> {
  const reject = (message: string) => executedToolOutcome('none', failure(message));
  if (cardParentId(record.card_id) !== ctx.parentCardId)
    return reject(`Planner can activate only immediate children of '${ctx.parentCardId}'.`);
  const child = ctx.store.read(record.card_id);
  if (!child) return reject(`Child '${record.card_id}' not found.`);
  assertPlannerTarget(ctx, 'activate_card', child.id);
  if (!ctx.childActivationTypes.has(child.type))
    return reject(`Child type '${child.type}' is not permitted for activation by this node.`);
  if (invocation?.kind !== 'llm')
    throw new Error('activate_card requires an LLM invocation context.');
  const lease = invocation.childInvocation.reserveChild(record.card_id);
  try {
    const activation = await ctx.parentControl.activateChild({
      signal,
      authority: ctx.authority,
      childCardId: record.card_id,
      instructions: record.instructions,
      invocation: lease,
    });
    const result = executedToolOutcome(
      'none',
      formatActivateCardResult(record.card_id, activation),
    );
    return activation.status === 'done' ? result : { ...result, stopAfterChild: true };
  } catch (error) {
    throwIfPublicationOutcomeUnknown(error);
    if (isRuntimeStoppedInterruption(error) || (signal.aborted && error === signal.reason))
      throw error;
    return executedToolOutcome(
      'none',
      toolFailed(error instanceof Error ? error.message : String(error)),
    );
  }
}

function assertPlannerTarget(
  ctx: PlannerControlProviderContext,
  tool: string,
  reachedCardId: string,
): void {
  if (ctx.authority.anchorCardId !== ctx.parentCardId)
    throw new Error('Planner capability anchor does not match its bound parent.');
  assertReachedObjectAuthority(ctx.authority, tool, { kind: 'card', cardId: reachedCardId });
}

function requireImmediateChild(
  ctx: PlannerControlProviderContext,
  cardId: string,
  toolName: string,
): { success: true; card: CardRecord } | { success: false; error: string } {
  const child = ctx.store.read(cardId);
  if (!child) return { success: false, error: `${toolName} target child '${cardId}' not found.` };
  if (cardParentId(child.id) !== ctx.parentCardId)
    return {
      success: false,
      error: `${toolName} can target only immediate children of '${ctx.parentCardId}'.`,
    };
  if (child.type === 'project')
    return { success: false, error: `${toolName} cannot target project cards.` };
  return { success: true, card: child };
}

function compactPlannerToolCard(card: CardRecord): {
  id: string;
  type: CardTypeName;
  parent: string | null;
  status: CardRecord['lifecycle']['status'];
  title: string;
} {
  return {
    id: card.id,
    type: card.type,
    parent: cardParentId(card.id),
    status: card.lifecycle.status,
    title: card.title,
  };
}

function failure(error: string): ToolActionOutcome {
  return toolFailed(error);
}
