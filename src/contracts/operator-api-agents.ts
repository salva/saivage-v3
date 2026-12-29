import { z } from 'zod';
import { ImageIdSchema } from './image.js';
import { providerWaitPurposes, providerWaitReasons } from './provider-turn.js';
import { LLM_OUTAGE_CAUSES } from './llm-failure.js';
import { providerExchangePayloadSchema } from './provider-exchange.js';
import {
  integerSchema,
  utcTimestampSchema,
  agentMessageSchema,
  agentNameSchema,
  cardIdSchema,
  cardTypeNameSchema,
  ConversationSessionIdSchema,
  conversationSessionIdentity,
  positiveSafeIntegerSchema,
  requiredModelFactSlotsSchema,
} from '../schemas/index.js';
import {
  operatorSessionContract,
  ImageBytesResponseSchema,
  UnauthorizedErrorSchema,
  ValidationErrorSchema,
  UnexpectedInternalServerErrorSchema,
  type OperatorRouteContract,
} from './operator-api-core.js';
import { CardNotFoundErrorSchema } from './operator-api-runtime-cards.js';
import { ConversationHistoricalVersionNotFoundSchema } from './historical-version-not-found.js';
import {
  publicRecordObservationSchema,
  publicLatestRecordObservationSchema,
} from '../schemas/index.js';

const AgentSessionParamsSchema = z.object({ id: ConversationSessionIdSchema }).strict();
const ConversationImageLocatorQuerySchema = z
  .object({
    segment_version: z
      .string()
      .regex(/^[1-9][0-9]*$/u)
      .transform(Number)
      .pipe(positiveSafeIntegerSchema),
    segment_id: z.guid(),
    message_id: z.string().min(1),
    content_index: z
      .string()
      .regex(/^(0|[1-9][0-9]*)$/u)
      .transform(Number)
      .pipe(z.number().int().nonnegative().safe()),
    image_id: ImageIdSchema,
  })
  .strict();
const AgentConversationParamsSchema = AgentSessionParamsSchema;
const AgentLlmExchangeParamsSchema = AgentSessionParamsSchema;
const CardAgentSessionsParamsSchema = z.object({ id: cardIdSchema }).strict();
const AgentConversationQuerySchema = z.union([
  z
    .object({
      segment_id: z.undefined().optional(),
      segment_version: z.undefined().optional(),
      since: z.undefined().optional(),
    })
    .strict(),
  z
    .object({
      segment_id: z.guid(),
      segment_version: z
        .string()
        .regex(/^[1-9][0-9]*$/)
        .transform(Number)
        .pipe(positiveSafeIntegerSchema),
      since: z.string().min(1),
    })
    .strict(),
]);
const agentSessionBase = z
  .object({
    id: ConversationSessionIdSchema,
    agent_name: agentNameSchema,
    session_scope: z.enum(['global', 'card']),
    card_id: cardIdSchema.nullable(),
    started_at: utcTimestampSchema,
    status: z.enum(['active', 'inactive']),
    activity: z.enum(['busy', 'idle']),
    compaction: z
      .object({
        strategy: z.enum(['preventive', 'authoritative_context_recovery', 'local_exact_admission']),
        started_at: utcTimestampSchema,
        folds_done: z.number().int().safe().nonnegative(),
        fold_in_flight: z.boolean(),
      })
      .strict()
      .nullable(),
  })
  .strict();
function requireMatchingIdentity(
  value: z.infer<typeof agentSessionBase>,
  ctx: z.RefinementCtx,
): void {
  const identity = conversationSessionIdentity(value.id);
  if (value.agent_name !== identity.agentName)
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['agent_name'],
      message: 'Agent name must match session identity.',
    });
  if (value.card_id !== identity.cardId)
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['card_id'],
      message: 'Card ownership must match session identity.',
    });
  if (value.session_scope !== (identity.cardId === null ? 'global' : 'card'))
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['session_scope'],
      message: 'Session scope must match identity.',
    });
  if ((value.status === 'active') !== (value.activity === 'busy'))
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['activity'],
      message: 'Agent session status and activity must be active/busy or inactive/idle.',
    });
  if (value.compaction !== null && value.status !== 'active')
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['compaction'],
      message: 'Compaction progress requires an active executing session.',
    });
}
export const AgentSessionSummarySchema = agentSessionBase.superRefine(requireMatchingIdentity);
export const AgentConversationEntrySchema = z
  .strictObject(agentMessageSchema.shape)
  .omit({ model_spec: true, requested_model_spec: true, provider_projection: true })
  .extend({
    record_observations: z.array(publicRecordObservationSchema).min(1).optional(),
    context_policy: z.discriminatedUnion('kind', [
      z
        .object({
          kind: z.literal('structural'),
          behavior: z.enum([
            'activation_boundary',
            'provider_failure',
            'model_recovery_notice',
            'content_policy_refusal',
            'responses_private',
            'record_observation',
          ]),
        })
        .strict(),
      z.object({ kind: z.literal('tool_call') }).strict(),
      z
        .object({
          kind: z.literal('tool_result'),
          settlement_origin: z.enum([
            'executed',
            'rejected_before_execution',
            'unsupported_tool',
            'execution_failed',
          ]),
        })
        .strict(),
      z
        .object({
          kind: z.literal('content'),
          compactable: z.boolean(),
          compaction_key: z.string().optional(),
        })
        .strict(),
    ]),
  });
const continuationSchema = z.union([
  z.object({ kind: z.literal('between_rounds') }).strict(),
  z
    .object({
      kind: z.literal('inherited_open_round'),
      activation: z.object({ marker_id: z.string().min(1), input_id: z.guid() }).strict(),
      active_segment_kind: z.enum(['initial', 'repair']),
    })
    .strict(),
]);
const CompactedContextSchema = z
  .object({
    kind: z.literal('compacted'),
    source_version: positiveSafeIntegerSchema,
    covered_through_message_id: z.string().min(1),
    summary_text: z.string().min(1),
    protected_prompts: z.array(
      z
        .object({
          source: z
            .object({
              segment_version: positiveSafeIntegerSchema,
              row_index: z.number().int().safe().nonnegative(),
            })
            .strict(),
          message: AgentConversationEntrySchema,
        })
        .strict(),
    ),
    required_model_facts: z
      .strictObject(requiredModelFactSlotsSchema.shape)
      .extend({ latestRecordObservations: z.array(publicLatestRecordObservationSchema) }),
    continuation: continuationSchema,
  })
  .strict();
const RestartedContextSchema = CompactedContextSchema.pick({
  source_version: true,
  protected_prompts: true,
}).extend({
  kind: z.literal('restarted'),
  required_model_facts: CompactedContextSchema.shape.required_model_facts.extend({
    latestRecordObservations: z.array(publicLatestRecordObservationSchema).max(0),
  }),
});
const timelineSchema = z.strictObject({
  source_segment_id: z.uuid(),
  retained_entry_count: z.number().int().safe().nonnegative(),
  notice_ids: z
    .array(z.string().min(1))
    .max(2)
    .refine((ids) => new Set(ids).size === ids.length),
});
const OperatorSegmentContextSchema = z
  .discriminatedUnion('kind', [
    CompactedContextSchema.extend({ timeline: timelineSchema }),
    RestartedContextSchema.extend({
      timeline: timelineSchema.extend({ retained_entry_count: z.literal(0) }),
    }),
  ])
  .nullable();

function matchesSourceVersion(version: number, context: ConversationSegmentContext): boolean {
  return context === null ? version === 1 : context.source_version === version - 1;
}
export const AgentListResponseSchema = z
  .object({
    sessions: z.array(AgentSessionSummarySchema),
  })
  .strict()
  .superRefine(requireUniqueSortedSessions);
export const CardAgentSessionsResponseSchema = z
  .object({
    card_id: cardIdSchema,
    sessions: z.array(AgentSessionSummarySchema),
  })
  .strict()
  .superRefine((value, ctx) => {
    requireUniqueSortedSessions({ sessions: value.sessions }, ctx);
    for (const [index, session] of value.sessions.entries())
      if (session.card_id !== value.card_id)
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['sessions', index, 'card_id'],
          message: 'Session must belong to the requested card.',
        });
  });
export const AgentDetailResponseSchema = z
  .object({
    session: AgentSessionSummarySchema,
    provider_wait: z
      .object({
        purpose: z.enum(providerWaitPurposes),
        reason: z.enum(providerWaitReasons),
        reevaluate_at: utcTimestampSchema,
        outage: z
          .object({
            attempts: integerSchema.positive(),
            elapsed_ms: integerSchema.nonnegative(),
            last_failure: z.enum(LLM_OUTAGE_CAUSES),
            eligible_at: utcTimestampSchema,
          })
          .strict()
          .nullable(),
      })
      .strict()
      .refine(({ reason, outage, reevaluate_at }) => {
        if (reason !== 'outage' && reason !== 'overload')
          return !outage || Date.parse(reevaluate_at) <= Date.parse(outage.eligible_at);
        return (
          outage !== null &&
          outage.eligible_at === reevaluate_at &&
          (reason === 'overload') === (outage.last_failure === 'server_overloaded')
        );
      }, 'Inconsistent provider wait outage detail.')
      .nullable(),
  })
  .strict()
  .superRefine(({ session, provider_wait }, ctx) => {
    if (provider_wait === null) return;
    if (session.status !== 'active' || session.activity !== 'busy')
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['provider_wait'],
        message: 'A provider wait requires an active, busy session.',
      });
    if (provider_wait.purpose === 'internal-summary' && !session.compaction?.fold_in_flight)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['provider_wait', 'purpose'],
        message: 'An internal-summary wait requires a logical fold in flight.',
      });
  });
export const AgentConversationResponseSchema = z
  .object({
    session_id: ConversationSessionIdSchema,
    segment_id: z.guid(),
    segment_version: positiveSafeIntegerSchema,
    segment_context: OperatorSegmentContextSchema,
    entries: z.array(AgentConversationEntrySchema),
    cursor: z
      .object({
        segment_id: z.guid(),
        segment_version: positiveSafeIntegerSchema,
        message_id: z.string().min(1).nullable(),
      })
      .strict(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!matchesSourceVersion(value.segment_version, value.segment_context))
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['segment_context'],
        message: 'Conversation segment context must match the current version.',
      });
    if (
      value.cursor.segment_id !== value.segment_id ||
      value.cursor.segment_version !== value.segment_version
    )
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['cursor'],
        message: 'Conversation cursor must identify the enclosing segment.',
      });
    for (const [index, entry] of value.entries.entries())
      if (entry.session_id !== value.session_id)
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['entries', index, 'session_id'],
          message: 'Conversation entry session must match the enclosing session.',
        });
  });
export const AgentLlmExchangeResponseSchema = z
  .object({
    session_id: ConversationSessionIdSchema,
    exchange: providerExchangePayloadSchema,
  })
  .strict();
const AgentSessionNotFoundErrorSchema = z
  .object({
    error: z.literal('Agent session not found'),
  })
  .strict();
export const AgentCurrentInstructionsResponseSchema = z
  .object({
    session_id: ConversationSessionIdSchema,
    basis: z.literal('server_loaded_configuration'),
    scope: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('global') }).strict(),
      z
        .object({
          kind: z.literal('card'),
          card_id: cardIdSchema,
          card_type: cardTypeNameSchema,
          ownership: z.enum(['active', 'retained_tombstone']),
        })
        .strict(),
    ]),
    bindings: z
      .array(
        z.discriminatedUnion('kind', [
          z.object({ kind: z.literal('global'), instructions: z.string() }).strict(),
          z
            .object({
              kind: z.literal('workflow_node'),
              node_id: z.string().min(1),
              instructions: z.string(),
            })
            .strict(),
        ]),
      )
      .nonempty(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const identity = conversationSessionIdentity(value.session_id);
    const validScope =
      value.scope.kind === 'global'
        ? identity.cardId === null &&
          value.bindings.length === 1 &&
          value.bindings[0]!.kind === 'global'
        : identity.cardId === value.scope.card_id &&
          value.bindings.every((binding) => binding.kind === 'workflow_node');
    const nodeIds = value.bindings.flatMap((binding) =>
      binding.kind === 'workflow_node' ? [binding.node_id] : [],
    );
    if (!validScope || new Set(nodeIds).size !== nodeIds.length)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Instructions scope and unique bindings must match the session identity.',
      });
  });
const AgentLlmExchangeNotFoundErrorSchema = z
  .object({
    error: z.literal('llm_exchange_not_found'),
  })
  .strict();
const AgentConversationCursorNotFoundErrorSchema = z
  .object({
    error: z.literal('conversation_cursor_not_found'),
    session_id: ConversationSessionIdSchema,
    segment_id: z.guid(),
    segment_version: positiveSafeIntegerSchema,
    since: z.string().min(1),
  })
  .strict();
const ConversationSegmentChangedErrorSchema = z
  .object({
    error: z.literal('conversation_segment_changed'),
    session_id: ConversationSessionIdSchema,
    requested_segment_id: z.guid(),
    current_segment_id: z.guid(),
    requested_segment_version: positiveSafeIntegerSchema,
    current_segment_version: positiveSafeIntegerSchema,
  })
  .strict();
const ConversationVersionMetadataSchema = z
  .object({
    entry_id: z.guid(),
    version: positiveSafeIntegerSchema,
    published_at: utcTimestampSchema,
    genesis_kind: z.enum(['ordinary', 'compacted', 'restarted']),
    source_version: positiveSafeIntegerSchema.nullable(),
  })
  .strict();
export const ConversationVersionListResponseSchema = z
  .object({
    session_id: ConversationSessionIdSchema,
    versions: z.array(ConversationVersionMetadataSchema),
    total: z.number().int().safe().nonnegative(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.total !== value.versions.length)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['total'],
        message: 'Conversation version total must equal the catalog length.',
      });
    value.versions.forEach((entry, index) => {
      if (entry.version !== index + 1)
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['versions', index, 'version'],
          message: 'Conversation versions must be contiguous.',
        });
      if (
        (entry.genesis_kind === 'ordinary') !== (entry.version === 1) ||
        (entry.source_version === null) !== (entry.genesis_kind === 'ordinary') ||
        (entry.source_version !== null && entry.source_version !== entry.version - 1)
      )
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['versions', index],
          message: 'Conversation version genesis metadata is inconsistent.',
        });
    });
  });
const ConversationVersionParamsSchema = z
  .object({
    id: ConversationSessionIdSchema,
    version: z
      .string()
      .regex(/^[1-9][0-9]*$/)
      .transform(Number)
      .pipe(positiveSafeIntegerSchema),
  })
  .strict();
export const ConversationVersionContentResponseSchema = z
  .object({
    session_id: ConversationSessionIdSchema,
    version: positiveSafeIntegerSchema,
    entry_id: z.guid(),
    published_at: utcTimestampSchema,
    segment_context: OperatorSegmentContextSchema,
    entries: z.array(AgentConversationEntrySchema),
  })
  .strict()
  .superRefine((value, ctx) => {
    value.entries.forEach((entry, index) => {
      if (entry.session_id !== value.session_id)
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['entries', index, 'session_id'],
          message: 'Conversation entry session must match the enclosing session.',
        });
    });
    if (!matchesSourceVersion(value.version, value.segment_context))
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['segment_context'],
        message: 'Conversation segment context must match the selected version.',
      });
    const timeline = value.segment_context?.timeline;
    if (
      timeline &&
      (timeline.notice_ids.length || timeline.retained_entry_count > value.entries.length)
    )
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['segment_context', 'timeline'],
        message: 'Historical coordinates must describe only the selected physical entries.',
      });
  });
const ConversationHistoricalUnavailableSchema = z
  .object({
    error: z.literal('historical_version_content_unavailable'),
    resource: z.literal('conversation'),
    owner_id: ConversationSessionIdSchema,
    version: positiveSafeIntegerSchema,
    reason: z.enum(['missing', 'corrupt', 'io_error']),
  })
  .strict();
export const CurrentStateUnavailableSchema = z
  .object({
    error: z.literal('current_state_unavailable'),
    resource: z.enum(['card', 'authored_record', 'conversation', 'provider_exchange_log']),
    owner_id: z.string().min(1),
    restart_required: z.literal(true),
  })
  .strict();
const AgentConversationBadRequestSchema = z.union([
  ValidationErrorSchema,
  AgentConversationCursorNotFoundErrorSchema,
]);

export type AgentSessionSummary = z.infer<typeof AgentSessionSummarySchema>;
export type AgentConversationEntry = z.infer<typeof AgentConversationEntrySchema>;
export type ConversationSegmentContext =
  z.infer<typeof CompactedContextSchema> | z.infer<typeof RestartedContextSchema> | null;
export const agentOperatorApiContracts = {
  'agents.conversationImage': {
    operationId: 'agents.conversationImage',
    method: 'GET',
    path: '/api/agents/:id/conversation/images',
    params: AgentSessionParamsSchema,
    query: ConversationImageLocatorQuerySchema,
    responseEncoding: 'binary',
    success: ImageBytesResponseSchema,
    response: {
      200: ImageBytesResponseSchema,
      400: ValidationErrorSchema,
      401: UnauthorizedErrorSchema,
      404: z.union([
        AgentSessionNotFoundErrorSchema,
        ConversationHistoricalVersionNotFoundSchema,
        ConversationHistoricalUnavailableSchema,
        z.object({ error: z.literal('conversation_image_not_found') }).strict(),
      ]),
      409: z.union([
        ConversationHistoricalUnavailableSchema,
        z.object({ error: z.literal('conversation_image_segment_changed') }).strict(),
      ]),
      503: z.union([CurrentStateUnavailableSchema, ConversationHistoricalUnavailableSchema]),
      500: UnexpectedInternalServerErrorSchema,
    },
    failureIdentity: { kind: 'session', parameter: 'id' },
    ...operatorSessionContract,
  },
  'agents.currentInstructions': {
    operationId: 'agents.currentInstructions',
    method: 'GET',
    path: '/api/agents/:id/current-instructions',
    params: AgentSessionParamsSchema,
    query: z.object({}).strict(),
    success: AgentCurrentInstructionsResponseSchema,
    response: {
      200: AgentCurrentInstructionsResponseSchema,
      400: ValidationErrorSchema,
      401: UnauthorizedErrorSchema,
      404: AgentSessionNotFoundErrorSchema,
      503: CurrentStateUnavailableSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    failureIdentity: { kind: 'session', parameter: 'id' },
    ...operatorSessionContract,
  },
  'agents.list': {
    operationId: 'agents.list',
    method: 'GET',
    path: '/api/agents',
    success: AgentListResponseSchema,
    response: {
      200: AgentListResponseSchema,
      401: UnauthorizedErrorSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    ...operatorSessionContract,
  },
  'agents.detail': {
    operationId: 'agents.detail',
    method: 'GET',
    path: '/api/agents/:id',
    params: AgentSessionParamsSchema,
    success: AgentDetailResponseSchema,
    response: {
      200: AgentDetailResponseSchema,
      400: ValidationErrorSchema,
      401: UnauthorizedErrorSchema,
      404: AgentSessionNotFoundErrorSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    failureIdentity: { kind: 'session', parameter: 'id' },
    ...operatorSessionContract,
  },
  'agents.conversationVersions.list': {
    operationId: 'agents.conversationVersions.list',
    method: 'GET',
    path: '/api/agents/:id/conversation/versions',
    params: AgentConversationParamsSchema,
    success: ConversationVersionListResponseSchema,
    response: {
      200: ConversationVersionListResponseSchema,
      400: ValidationErrorSchema,
      401: UnauthorizedErrorSchema,
      404: AgentSessionNotFoundErrorSchema,
      503: CurrentStateUnavailableSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    failureIdentity: { kind: 'session', parameter: 'id' },
    ...operatorSessionContract,
  },
  'agents.conversationVersions.get': {
    operationId: 'agents.conversationVersions.get',
    method: 'GET',
    path: '/api/agents/:id/conversation/versions/:version',
    params: ConversationVersionParamsSchema,
    success: ConversationVersionContentResponseSchema,
    response: {
      200: ConversationVersionContentResponseSchema,
      400: ValidationErrorSchema,
      401: UnauthorizedErrorSchema,
      404: z.union([
        AgentSessionNotFoundErrorSchema,
        ConversationHistoricalVersionNotFoundSchema,
        ConversationHistoricalUnavailableSchema,
      ]),
      409: ConversationHistoricalUnavailableSchema,
      503: z.union([CurrentStateUnavailableSchema, ConversationHistoricalUnavailableSchema]),
      500: UnexpectedInternalServerErrorSchema,
    },
    failureIdentity: { kind: 'session', parameter: 'id' },
    ...operatorSessionContract,
  },
  'agents.cardSessions': {
    operationId: 'agents.cardSessions',
    method: 'GET',
    path: '/api/cards/:id/agent-sessions',
    params: CardAgentSessionsParamsSchema,
    success: CardAgentSessionsResponseSchema,
    response: {
      200: CardAgentSessionsResponseSchema,
      400: ValidationErrorSchema,
      401: UnauthorizedErrorSchema,
      404: CardNotFoundErrorSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    failureIdentity: { kind: 'card', parameter: 'id' },
    ...operatorSessionContract,
  },
  'agents.conversation': {
    operationId: 'agents.conversation',
    method: 'GET',
    path: '/api/agents/:id/conversation',
    params: AgentConversationParamsSchema,
    query: AgentConversationQuerySchema,
    success: AgentConversationResponseSchema,
    response: {
      200: AgentConversationResponseSchema,
      400: AgentConversationBadRequestSchema,
      401: UnauthorizedErrorSchema,
      404: AgentSessionNotFoundErrorSchema,
      409: ConversationSegmentChangedErrorSchema,
      503: CurrentStateUnavailableSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    failureIdentity: { kind: 'session', parameter: 'id' },
    ...operatorSessionContract,
  },
  'agents.llmExchange': {
    operationId: 'agents.llmExchange',
    method: 'GET',
    path: '/api/agents/:id/llm-exchange',
    params: AgentLlmExchangeParamsSchema,
    success: AgentLlmExchangeResponseSchema,
    response: {
      200: AgentLlmExchangeResponseSchema,
      400: ValidationErrorSchema,
      401: UnauthorizedErrorSchema,
      404: z.union([AgentLlmExchangeNotFoundErrorSchema, AgentSessionNotFoundErrorSchema]),
      503: CurrentStateUnavailableSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    failureIdentity: { kind: 'session', parameter: 'id' },
    ...operatorSessionContract,
  },
} as const satisfies Record<string, OperatorRouteContract>;

function requireUniqueSortedSessions(
  value: { sessions: readonly z.infer<typeof AgentSessionSummarySchema>[] },
  ctx: z.RefinementCtx,
): void {
  const ids = value.sessions.map((session) => session.id);
  if (new Set(ids).size !== ids.length)
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['sessions'],
      message: 'Session ids must be unique.',
    });
  if (ids.some((id, index) => index > 0 && ids[index - 1]!.localeCompare(id) > 0))
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['sessions'],
      message: 'Sessions must be sorted by id.',
    });
}
