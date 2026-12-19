import { z } from 'zod';
import { integerSchema, utcTimestampSchema } from './scalar-values.js';
import { cardGitFactsSchema } from './git-source.js';
import { externalActorSchema } from './operation-author.js';
import { uuidV4Schema } from './uuid.js';

import { sha256Hex } from './sha256.js';
import { cardActionValues, cardStatusValues } from './types.js';
import { roundIdGrammar } from './round-id.js';
import { cardLifecycleStateSchema } from './lifecycle.js';
import {
  sourceInputIdFromToolCallMessageId,
  sourceInputIdFromToolResultMessageId,
} from './message-identity.js';
import { cardIdSchema, cardParentId } from './card-id.js';
import { agentNameSchema } from './agent-name.js';
import { cardTypeNameSchema } from './card-type-name.js';
import {
  ConversationSessionIdSchema,
  conversationSessionIdentity,
} from './conversation-session-id.js';
import { parseActivationOpenPayload } from './activation-instructions.js';
import { CONTENT_POLICY_RETRY_TEXT, parseCanonicalContentPolicyRefusal } from './content-policy.js';
import { canonicalJson } from './canonical-json.js';
import {
  rowContextPolicySchema,
  toolGuidanceSchema,
  validShowOnceText,
  type StructuralRowBehavior,
} from './context-policy.js';
import { recordObservationSchema, recordObservationKey } from './record-observation.js';
export { nonRootCardIdSchema } from './card-id.js';
export { cardIdSchema };
export const cardTypeSchema = cardTypeNameSchema;
export const cardStatusSchema = z.enum(cardStatusValues);
export const cardActionSchema = z.enum(cardActionValues);
export const positiveSafeIntegerSchema = z.number().int().safe().positive();
const createdBySchema = z.union([
  externalActorSchema,
  agentNameSchema,
  z.literal('runtime:bootstrap'),
  z.literal('runtime:repair'),
]);
const noteAuthorSchema = z.union([
  z.literal('user'),
  z.literal('runtime'),
  agentNameSchema,
  externalActorSchema,
]);
const controlActionSurfaceSchema = z.enum(['web-chat', 'rest', 'cli', 'runtime', 'web-ui', 'mcp']);
export const cardNotificationSchema: z.ZodType<import('./types.js').CardNotification> = z
  .object({
    id: uuidV4Schema,
    content: z.string().min(1),
    created_at: utcTimestampSchema,
    source: z.string().min(1).optional(),
  })
  .strict();
const cardRecordShape = {
  git: cardGitFactsSchema.nullable(),
  id: cardIdSchema,
  type: cardTypeSchema,
  child_membership: z.array(cardIdSchema),
  active_child_order: z.array(cardIdSchema),
  title: z.string().min(1),
  lifecycle: cardLifecycleStateSchema,
  created_by: createdBySchema,
  created_at: utcTimestampSchema,
  updated_at: utcTimestampSchema,
  version_seq: positiveSafeIntegerSchema,
  status_text: z.string().nullable(),
  status_text_updated_at: utcTimestampSchema.nullable(),
  pending_notifications: z.array(uuidV4Schema),
};
const { pending_notifications: _pendingNotificationsSchema, ...outboundCardRecordShape } =
  cardRecordShape;
function refineCardCommon(
  card: import('./types.js').OutboundCardRecord,
  ctx: z.RefinementCtx,
): void {
  if (card.git && (card.git.kind === 'root') !== (card.id === 'project'))
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Git root binding belongs only to project.',
      path: ['git'],
    });
  if (card.id === 'project' && card.type !== 'project')
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'The project card is the fixed root.',
      path: ['id'],
    });
  if (card.id !== 'project' && card.type === 'project')
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Only the fixed project card may have type project.',
      path: ['type'],
    });
  for (const field of ['child_membership', 'active_child_order'] as const) {
    const ids = card[field];
    if (new Set(ids).size !== ids.length)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Card ${field} must be duplicate-free.`,
        path: [field],
      });
    if (ids.some((id) => cardParentId(id) !== card.id))
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Card ${field} must contain only direct child ids.`,
        path: [field],
      });
  }
  if (
    card.child_membership.length !== card.active_child_order.length ||
    card.child_membership.some((id) => !card.active_child_order.includes(id))
  )
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Card child_membership and active_child_order must contain the same ids.',
      path: ['active_child_order'],
    });
}
function refineCardLifecycle(card: import('./types.js').CardRecord, ctx: z.RefinementCtx): void {
  refineCardCommon(card, ctx);
  if (new Set(card.pending_notifications).size !== card.pending_notifications.length)
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Notification ids must be unique per card.',
      path: ['pending_notifications'],
    });
  if (
    (card.lifecycle.status === 'done' ||
      card.lifecycle.status === 'failed' ||
      card.lifecycle.status === 'cancelled') &&
    card.pending_notifications.length !== 0
  )
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `Cards in status '${card.lifecycle.status}' require empty pending_notifications.`,
      path: ['pending_notifications'],
    });
}
export const outboundCardRecordSchema: z.ZodType<import('./types.js').OutboundCardRecord> = z
  .object(outboundCardRecordShape)
  .strict()
  .superRefine(refineCardCommon);
export const cardRecordSchema: z.ZodType<import('./types.js').CardRecord> = z.lazy(() =>
  z.object(cardRecordShape).strict().superRefine(refineCardLifecycle),
);
const {
  version_seq: _version,
  updated_at: _updated,
  ...ordinaryCardShape
} = outboundCardRecordShape;
export const ordinaryCardPayloadSchema = z.object(ordinaryCardShape).strict();
export const cardViewSchema: z.ZodType<import('./types.js').CardView> = z
  .object({
    card: outboundCardRecordSchema,
    logical_path: z.string().nullable(),
    status: cardStatusSchema,
    parent: cardIdSchema.nullable(),
    operator_summary: z
      .object({
        blocked: z.boolean(),
        hasError: z.boolean(),
        error: z.string().nullable(),
        completedAt: utcTimestampSchema.nullable(),
        stale: z.boolean(),
      })
      .strict(),
  })
  .strict();
export const controlActionAuditEntrySchema: z.ZodType<
  import('./types.js').ControlActionAuditEntry
> = z
  .object({
    id: z.string().min(1),
    actor: noteAuthorSchema,
    surface: controlActionSurfaceSchema,
    action: z.string().min(1),
    target_kind: z.enum(['card', 'note', 'process', 'runtime', 'config', 'session']).nullable(),
    target_id: z.string().nullable(),
    params_summary: z.string(),
    safety_class: z.enum(['read_only', 'low', 'high', 'destructive', 'deployment']).optional(),
    outcome: z.enum(['ok', 'error', 'denied']),
    outcome_summary: z.string(),
    error: z.string().optional(),
    created_at: utcTimestampSchema,
  })
  .strict();
export const projectConfigSchema = z.object({
  id: z.literal('project'),
  name: z.string().min(1),
  context: z.string(),
  goals_summary: z.string(),
  constraints: z.array(z.string()),
  planner_enabled: z.boolean(),
  created_at: utcTimestampSchema,
  updated_at: utcTimestampSchema,
});
export const processStatusSchema = z.enum(['running', 'exited', 'failed', 'killed']);
const messageRoleSchema = z.enum(['user', 'assistant', 'system', 'tool']);
const messageKindSchema = z.enum([
  'text',
  'activity',
  'tool_call',
  'tool_result',
  'model_issue',
  'model_repair',
  'content_policy_retry',
  'content_policy_refusal',
  'model_recovered',
  'provider_private',
  'record_observation',
  'record_prompt',
]);
const entityLinkSchema = z
  .object({
    entity_type: z.enum(['card', 'process', 'artifact', 'attachment']),
    entity_id: z.string().min(1),
    label: z.string().optional(),
  })
  .strict();
const providerProjectionSchema = z
  .object({
    kind: z.literal('openai_responses'),
    source_input_id: z.guid(),
    private_message_id: z.string().min(1),
    projection_kind: z.enum(['assistant_message', 'assistant_tool_call']),
  })
  .strict();
export const agentMessageSchema = z
  .object({
    id: z.string().min(1),
    session_id: ConversationSessionIdSchema,
    role: messageRoleSchema,
    kind: messageKindSchema,
    content: z.string(),
    context_policy: rowContextPolicySchema,
    round_id: z.string().regex(roundIdGrammar),
    message_index: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    block_index: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    tool: z.string().optional(),
    tool_call_id: z.string().optional(),
    timestamp: utcTimestampSchema,
    links: z.array(entityLinkSchema).optional(),
    model_spec: z.string().optional(),
    requested_model_spec: z.string().optional(),
    provider_projection: providerProjectionSchema.optional(),
    instruction_origin: z.literal('workflow_prompt').optional(),
    record_observations: z.array(recordObservationSchema).min(1).optional(),
    record_prompt: z
      .object({
        reference: z.string().min(1),
        node_id: z.string().min(1),
        reason: z.enum(['initial', 'changed']),
      })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((message, ctx) => {
    const policyIssue = (
      message: string,
      path: readonly (string | number)[] = ['context_policy'],
    ): void => ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: [...path] });
    const structuralBehavior: StructuralRowBehavior | undefined =
      message.context_policy.kind === 'structural' ? message.context_policy.behavior : undefined;
    const policy = message.context_policy;
    if (policy.kind === 'content' && policy.show_once !== undefined) {
      const direct =
        (message.kind === 'text' && (message.role === 'user' || message.role === 'system')) ||
        (message.role === 'user' &&
          (message.kind === 'model_repair' || message.kind === 'record_prompt'));
      if (
        !direct ||
        message.provider_projection !== undefined ||
        policy.audience === 'evidence_only' ||
        !validShowOnceText(message.content, policy.show_once)
      )
        policyIssue('Invalid show_once declaration for direct content.', [
          'context_policy',
          'show_once',
        ]);
    }
    let resultSucceeded = false;
    if (
      message.instruction_origin !== undefined &&
      (message.role !== 'user' ||
        !['text', 'model_repair', 'record_prompt'].includes(message.kind) ||
        conversationSessionIdentity(message.session_id).cardId === null)
    )
      policyIssue(
        'Workflow prompt provenance requires a card-session user text or model_repair row.',
        ['instruction_origin'],
      );
    switch (message.kind) {
      case 'record_observation':
        if (
          structuralBehavior !== 'record_observation' ||
          message.role !== 'system' ||
          message.content !== ''
        )
          policyIssue(
            'Descriptor-only record observation requires empty structural system content.',
          );
        break;
      case 'record_prompt':
        if (
          message.context_policy.kind !== 'content' ||
          message.role !== 'user' ||
          message.instruction_origin !== 'workflow_prompt' ||
          !message.record_prompt ||
          !message.content.trim()
        )
          policyIssue(
            'Record prompt requires actual workflow-origin user text and declaration provenance.',
          );
        break;
      case 'text':
      case 'model_repair':
      case 'content_policy_retry':
        if (message.context_policy.kind !== 'content')
          policyIssue(`'${message.kind}' rows require content policy.`);
        break;
      case 'activity':
        if (structuralBehavior !== 'activation_boundary')
          policyIssue("'activity' rows require structural activation_boundary policy.");
        try {
          parseActivationOpenPayload(message.content, message.session_id, message.timestamp);
        } catch (error) {
          policyIssue(`Malformed activation_open marker: ${String(error)}`, ['content']);
        }
        break;
      case 'model_issue':
        if (structuralBehavior !== 'provider_failure')
          policyIssue("'model_issue' rows require structural provider_failure policy.");
        break;
      case 'content_policy_refusal':
        if (structuralBehavior !== 'content_policy_refusal')
          policyIssue(
            "'content_policy_refusal' rows require structural content_policy_refusal policy.",
          );
        break;
      case 'model_recovered':
        if (structuralBehavior !== 'model_recovery_notice')
          policyIssue("'model_recovered' rows require structural model_recovery_notice policy.");
        break;
      case 'provider_private':
        if (structuralBehavior !== 'responses_private')
          policyIssue("'provider_private' rows require structural responses_private policy.");
        break;
      case 'tool_call': {
        if (message.context_policy.kind !== 'tool_call') {
          policyIssue("'tool_call' rows require tool_call policy.");
          break;
        }
        const bytes = canonicalJson(message.context_policy.template);
        if (bytes !== message.context_policy.template_bytes)
          policyIssue(
            'tool_call policy template bytes are not the canonical serialization of the template.',
            ['context_policy', 'template_bytes'],
          );
        if (sha256Hex(bytes) !== message.context_policy.template_sha256)
          policyIssue('tool_call policy template sha256 does not commit to the template bytes.', [
            'context_policy',
            'template_sha256',
          ]);
        break;
      }
      case 'tool_result': {
        if (message.context_policy.kind !== 'tool_result') {
          policyIssue("'tool_result' rows require tool_result policy.");
          break;
        }
        if (sha256Hex(message.content) !== message.context_policy.result_content_sha256)
          policyIssue(
            'tool_result policy result hash does not commit to the exact settled content bytes.',
            ['context_policy', 'result_content_sha256'],
          );
        let decoded: { success?: unknown; guidance?: unknown };
        try {
          decoded = JSON.parse(message.content);
          resultSucceeded = decoded.success === true;
        } catch {
          policyIssue('tool_result content must be the exact settled strict ToolResult bytes.', [
            'content',
          ]);
          break;
        }
        if (
          decoded.guidance !== undefined &&
          !toolGuidanceSchema.safeParse(decoded.guidance).success
        )
          policyIssue('tool_result guidance must be nonempty text.', ['content']);
        if (message.context_policy.show_once !== undefined) {
          if (
            message.role !== 'tool' ||
            !validShowOnceText(decoded.guidance, message.context_policy.show_once)
          )
            policyIssue('Invalid show_once declaration for tool_result guidance.', [
              'context_policy',
              'show_once',
            ]);
          if (canonicalJson(decoded) !== message.content)
            policyIssue('Marked tool_result requires canonical JSON.', ['content']);
        }
        if (!resultSucceeded && message.context_policy.evidence.kind !== 'none')
          policyIssue('A failed tool_result must carry none evidence.', [
            'context_policy',
            'evidence',
          ]);
        if (message.context_policy.settlement_origin !== 'executed' && resultSucceeded)
          policyIssue('A synthetic tool_result must be a failed provider result.', [
            'context_policy',
            'settlement_origin',
          ]);
        if (
          message.context_policy.settlement_origin !== 'executed' &&
          message.context_policy.evidence.kind !== 'none'
        )
          policyIssue('A synthetic tool_result must carry none evidence.', [
            'context_policy',
            'evidence',
          ]);
        break;
      }
    }
    if (message.context_policy.kind === 'content' && !message.context_policy.compactable) {
      if (
        message.role !== 'user' ||
        (message.kind !== 'text' &&
          message.kind !== 'model_repair' &&
          message.kind !== 'record_prompt') ||
        message.context_policy.storage !== 'durable' ||
        message.context_policy.replacement.kind !== 'retain' ||
        message.context_policy.audience !== 'primary_and_summarizer' ||
        message.context_policy.evidence.kind !== 'none' ||
        message.provider_projection !== undefined
      )
        policyIssue(
          'Non-compactable content is allowed only for independent visible configured user text or model_repair rows.',
        );
    }
    if (message.kind === 'content_policy_retry') {
      if (message.role !== 'user' || message.content !== CONTENT_POLICY_RETRY_TEXT)
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'content_policy_retry rows require the exact code-owned user message.',
          path: ['content'],
        });
      if (
        message.tool !== undefined ||
        message.tool_call_id !== undefined ||
        message.links !== undefined ||
        message.provider_projection !== undefined
      )
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'content_policy_retry rows forbid tool, link, and provider metadata.',
        });
    }
    if (message.kind === 'content_policy_refusal') {
      if (message.role !== 'system')
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'content_policy_refusal rows must use system role',
          path: ['role'],
        });
      try {
        parseCanonicalContentPolicyRefusal(message.content);
      } catch (error) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: error instanceof Error ? error.message : String(error),
          path: ['content'],
        });
      }
      if (
        message.tool !== undefined ||
        message.tool_call_id !== undefined ||
        message.links !== undefined ||
        message.provider_projection !== undefined
      )
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'content_policy_refusal rows forbid tool, link, and provider metadata.',
        });
    }
    if (message.record_prompt && message.kind !== 'record_prompt')
      policyIssue('Record prompt provenance is allowed only on record_prompt rows.');
    if (
      ['record_prompt', 'record_observation'].includes(message.kind) &&
      !message.record_observations
    )
      policyIssue('Record context requires owning observation descriptors.');
    if (message.record_observations) {
      if (!['tool_result', 'record_observation', 'record_prompt'].includes(message.kind))
        policyIssue('Record observations require an owning result or record context row.');
      const keys = message.record_observations.map((value) => recordObservationKey(value.observed));
      if (new Set(keys).size !== keys.length)
        policyIssue('One result/context row cannot repeat a record/view observation.');
      for (const observation of message.record_observations) {
        const source = observation.source;
        if (message.kind === 'tool_result') {
          if (source.kind !== 'read' && source.kind !== 'mutation')
            policyIssue('Tool observations require owning read/mutation provenance.');
          else if (
            source.tool_call_id !== message.tool_call_id ||
            source.tool_name !== message.tool ||
            message.id !== `${source.input_id}:tool-result:${source.tool_call_id}`
          )
            policyIssue('Record observation provenance disagrees with exact tool result identity.');
          if (
            message.context_policy.kind !== 'tool_result' ||
            message.context_policy.settlement_origin !== 'executed' ||
            !resultSucceeded
          )
            policyIssue('Only successful executed results may carry record observations.');
        } else if (message.kind === 'record_observation' && source.kind !== 'preparation')
          policyIssue('Preparation descriptor requires preparation provenance.');
        else if (
          message.kind === 'record_prompt' &&
          (source.kind !== 'prompt' ||
            source.reference !== message.record_prompt?.reference ||
            source.node_id !== message.record_prompt?.node_id)
        )
          policyIssue('Record prompt provenance disagrees with its observation source.');
        if (message.kind !== 'tool_result' && observation.observed.selection_kind !== 'current')
          policyIssue('Prepared record context must select current state.');
        if (
          message.kind !== 'tool_result' &&
          observation.observed.card_id !== conversationSessionIdentity(message.session_id).cardId
        )
          policyIssue('Prepared record context requires the exact conversation card.');
      }
    }
    if (message.provider_projection) {
      if (message.role !== 'assistant' || (message.kind !== 'text' && message.kind !== 'tool_call'))
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'provider_projection is allowed only on assistant text/tool_call rows',
          path: ['provider_projection'],
        });
      if (
        message.provider_projection.projection_kind === 'assistant_message' &&
        message.kind !== 'text'
      )
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'assistant_message provider_projection requires a text row',
          path: ['provider_projection', 'projection_kind'],
        });
      if (
        message.provider_projection.projection_kind === 'assistant_tool_call' &&
        message.kind !== 'tool_call'
      )
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'assistant_tool_call provider_projection requires a tool_call row',
          path: ['provider_projection', 'projection_kind'],
        });
    }
    if (message.kind === 'provider_private') {
      if (message.role !== 'system')
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'provider_private rows must use system role',
          path: ['role'],
        });
      if (message.provider_projection)
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'provider_private rows must not carry provider_projection',
          path: ['provider_projection'],
        });
    }
    if (
      (message.kind === 'tool_call' || message.kind === 'tool_result') &&
      message.tool_call_id !== undefined &&
      typeof message.tool_call_id !== 'string'
    )
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'tool_call_id must be a scalar string when present on tool entries',
        path: ['tool_call_id'],
      });
    if (message.kind !== 'tool_call' && message.kind !== 'tool_result') return;
    if (!message.tool)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${message.kind} rows require tool`,
        path: ['tool'],
      });
    if (!message.tool_call_id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${message.kind} rows require tool_call_id`,
        path: ['tool_call_id'],
      });
      return;
    }
    try {
      const sourceInputId =
        message.kind === 'tool_call'
          ? sourceInputIdFromToolCallMessageId(message.id, message.tool_call_id)
          : sourceInputIdFromToolResultMessageId(message.id, message.tool_call_id);
      z.guid().parse(sourceInputId);
    } catch (error) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: error instanceof Error ? error.message : String(error),
        path: ['id'],
      });
    }
  });
export const runtimeStatusSchema = z.enum([
  'stopped',
  'starting',
  'running',
  'pausing',
  'paused',
  'closing',
  'error',
]);
export const runtimeStateSchema = z
  .object({
    status: runtimeStatusSchema,
    project_id: z.literal('project'),
    pid: integerSchema.positive(),
    started_at: utcTimestampSchema,
    current_card_id: cardIdSchema,
    updated_at: utcTimestampSchema,
  })
  .strict();
const skillTargetAgentSchema = agentNameSchema;
const skillFileSchema = z
  .string()
  .min(1)
  .superRefine((file, ctx) => {
    const segments = file.split('/');
    const isAbsolute =
      file.startsWith('/') || /^[A-Za-z]:[\\/]/.test(file) || file.startsWith('\\\\');
    if (
      isAbsolute ||
      file.includes('\\') ||
      segments.some((segment) => segment === '' || segment === '.' || segment === '..')
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'Skill file must be a normalized relative path without empty, dot, or parent segments.',
      });
    }
  });
const skillIndexEntrySchema: z.ZodType<import('./types.js').SkillIndexEntry> = z
  .object({
    name: z.string().min(1),
    file: skillFileSchema,
    target_agents: z
      .array(skillTargetAgentSchema)
      .min(1)
      .superRefine((roles, ctx) => {
        if (new Set(roles).size !== roles.length)
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'Skill target roles must be unique.',
          });
      }),
  })
  .strict();
export const skillIndexSchema = z.array(skillIndexEntrySchema).superRefine((entries, ctx) => {
  const seen = new Set<string>();
  entries.forEach((entry, index) => {
    if (seen.has(entry.name))
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Duplicate skill name '${entry.name}'.`,
        path: [index, 'name'],
      });
    seen.add(entry.name);
  });
});
