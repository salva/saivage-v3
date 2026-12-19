import { z } from 'zod';
import {
  integerSchema,
  projectNoticeBodySchema,
  utcTimestampSchema,
  stringMap,
  cardGitFactsSchema,
} from '../schemas/index.js';
import { uuidV4Schema, recordAuthorSchema } from '../schemas/index.js';
import {
  outboundCardRecordSchema,
  runtimeStateSchema,
  cardIdSchema,
  cardTypeSchema,
  recordNameSchema,
  positiveSafeIntegerSchema,
  cardStatusSchema,
  cardActionSchema,
  cardLifecycleStateSchema,
  ConversationSessionIdSchema,
  outboundCardVersionChangeSchema,
} from '../schemas/index.js';
import {
  operatorSessionContract,
  publicContract,
  UnauthorizedErrorSchema,
  ValidationErrorSchema,
  UnexpectedInternalServerErrorSchema,
  type OperatorRouteContract,
} from './operator-api-core.js';
import { ServerAvailabilitySchema } from './operator-api-availability.js';
import { actorPauseModeSchema, publicCardActorStateSchema } from '../schemas/index.js';
import { runtimeStatusSchema } from '../schemas/index.js';
import {
  AuthoredRecordHistoricalVersionNotFoundSchema,
  HistoricalVersionNotFoundErrorSchema,
} from './historical-version-not-found.js';

export const CardNotFoundErrorSchema = z
  .object({ error: z.literal('Card not found'), cardId: cardIdSchema })
  .strict();
const CardRecordDefinitionNotFoundErrorSchema = z
  .object({
    error: z.literal('Card record definition not found'),
    cardId: cardIdSchema,
    name: recordNameSchema,
  })
  .strict();
const CardRecordNotFoundErrorSchema = z
  .object({
    error: z.literal('card_record_not_found'),
    cardId: cardIdSchema,
    name: recordNameSchema,
  })
  .strict();
export const CardHistoryEntryNotFoundUnionSchema = z.union([
  CardNotFoundErrorSchema,
  HistoricalVersionNotFoundErrorSchema,
]);
export const CardDiffNotFoundUnionSchema = z.union([
  CardNotFoundErrorSchema,
  HistoricalVersionNotFoundErrorSchema,
]);

const CardIdParamsSchema = z.object({ id: cardIdSchema }).strict();
const CardRecordNameParamsSchema = z.object({ id: cardIdSchema, name: recordNameSchema }).strict();

export const HealthLivenessResponseSchema = z
  .object({ status: z.literal('ok'), version: z.string(), project: z.string() })
  .strict();
const HealthReadinessResponseSchema = z
  .object({ status: z.literal('ready'), serverAvailability: ServerAvailabilitySchema })
  .strict();

const RuntimeGetStateResponseSchema = z
  .object({
    projectId: z.string().min(1),
    runtime: runtimeStateSchema.nullable(),
    serverAvailability: ServerAvailabilitySchema,
  })
  .strict();

export const ContentPolicyRuntimeResponseSchema = z
  .object({
    refusal_high_water: z.number().int().nonnegative().safe(),
    latest: z
      .object({
        card_id: cardIdSchema,
        session_id: ConversationSessionIdSchema,
        marker_id: z.string().min(1),
        evidence_url: z.string().min(1),
        blocked_at: utcTimestampSchema,
      })
      .strict()
      .nullable(),
  })
  .strict();

const refineHierarchyIdentity = (
  value: { id: string; type: string },
  ctx: z.RefinementCtx,
): void => {
  if (value.id === 'project' && value.type !== 'project')
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['type'],
      message: 'The project card is the fixed root.',
    });
  if (value.id !== 'project' && value.type === 'project')
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['type'],
      message: 'Only the fixed project card may have type project.',
    });
};
const hierarchyShape = {
  id: cardIdSchema,
  title: z.string().min(1),
  type: cardTypeSchema,
  status: cardStatusSchema,
  permitted_child_types: z.array(cardTypeSchema),
};
const CardHierarchyParentSchema = z
  .object(hierarchyShape)
  .strict()
  .superRefine(refineHierarchyIdentity);
const CardHierarchyChildSummarySchema = z
  .object(hierarchyShape)
  .strict()
  .superRefine(refineHierarchyIdentity);
export const CardChildrenResponseSchema = z
  .object({ parent: CardHierarchyParentSchema, children: z.array(CardHierarchyChildSummarySchema) })
  .strict()
  .superRefine((value, ctx) => {
    if (new Set(value.children.map(({ id }) => id)).size !== value.children.length)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['children'],
        message: 'Direct child ids must be unique.',
      });
  });
const CardDetailLifecycleSchema = cardLifecycleStateSchema;
export const CardDetailSchema = z
  .object({
    id: cardIdSchema,
    source: z
      .object({ mode: z.enum(['native', 'off']), facts: cardGitFactsSchema.nullable() })
      .strict(),
    title: z.string().min(1),
    type: cardTypeSchema,
    lifecycle: CardDetailLifecycleSchema,
    version_seq: positiveSafeIntegerSchema,
    head_id: uuidV4Schema,
    created_at: utcTimestampSchema,
    updated_at: utcTimestampSchema,
    allowedActions: z.array(cardActionSchema),
  })
  .strict()
  .superRefine(refineHierarchyIdentity);
export const CardDetailResponseSchema = z.object({ card: CardDetailSchema }).strict();
const CardRecordCurrentDescriptorSchema = z
  .object({
    head_id: uuidV4Schema,
    revision: positiveSafeIntegerSchema,
    current_url: z.string().min(1),
    accepted_version_url: z.string().min(1).nullable(),
    state: z.enum(['baseline', 'open', 'closed', 'empty']),
    accepted_source_version: positiveSafeIntegerSchema.nullable(),
    draft_present: z.boolean(),
  })
  .strict();
const CardRecordDescriptorSchema = z
  .object({
    name: recordNameSchema,
    format: z.literal('markdown'),
    schema: z.string().min(1),
    bootstrap: z.boolean(),
    current: CardRecordCurrentDescriptorSchema.nullable(),
  })
  .strict();
export const CardRecordListResponseSchema = z
  .object({ card_id: cardIdSchema, records: z.array(CardRecordDescriptorSchema) })
  .strict()
  .superRefine((value, ctx) => {
    if (new Set(value.records.map(({ name }) => name)).size !== value.records.length)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['records'],
        message: 'Record names must be unique.',
      });
    if (value.records.filter(({ bootstrap }) => bootstrap).length !== 1)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['records'],
        message: 'Exactly one record must be bootstrap.',
      });
  });
const RecordAcceptedWireSchema = z
  .object({
    source_version: positiveSafeIntegerSchema,
    source_entry_id: z.guid(),
    committed_at: utcTimestampSchema,
    author: recordAuthorSchema,
    card_version_seq: positiveSafeIntegerSchema,
    card_history_version: positiveSafeIntegerSchema,
    card_history_entry_id: z.guid(),
    content: z.string(),
    content_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    size_bytes: integerSchema.nonnegative(),
  })
  .strict();
const RecordDraftWireSchema = z
  .object({
    version: z.number().int().safe().nonnegative(),
    target_version: positiveSafeIntegerSchema,
    opened_at: utcTimestampSchema,
    updated_at: utcTimestampSchema,
    content: z.string(),
    content_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();
const CardRecordContentSchema = z
  .object({
    head_id: uuidV4Schema,
    name: recordNameSchema,
    revision: positiveSafeIntegerSchema,
    current_url: z.string().min(1),
    accepted_version_url: z.string().min(1).nullable(),
    state: z.enum(['baseline', 'open', 'closed', 'empty']),
    baseline: z
      .object({
        version: z.literal(0),
        created_at: utcTimestampSchema,
        content: z.string(),
        content_sha256: z.string().regex(/^[0-9a-f]{64}$/),
      })
      .strict()
      .nullable(),
    accepted: RecordAcceptedWireSchema.nullable(),
    draft: RecordDraftWireSchema.nullable(),
    effective_content_source: z.enum(['baseline', 'draft', 'accepted']).nullable(),
  })
  .strict();
export const CardRecordContentResponseSchema = z
  .object({ card_id: cardIdSchema, record: CardRecordContentSchema })
  .strict();
export const canonicalPositiveSafeIntegerStringSchema = z
  .string()
  .regex(/^[1-9][0-9]*$/)
  .superRefine((raw, ctx) => {
    if (!positiveSafeIntegerSchema.safeParse(Number(raw)).success)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Expected a canonical positive safe integer.',
      });
  })
  .transform(Number);
const RecordHistoryVersionSchema = z
  .object({
    entry_id: z.guid(),
    version: positiveSafeIntegerSchema,
    published_at: utcTimestampSchema,
    version_url: z.string().min(1),
  })
  .strict();
const RecordHistoryListResponseSchema = z
  .object({
    card_id: cardIdSchema,
    name: recordNameSchema,
    versions: z.array(RecordHistoryVersionSchema),
    total: integerSchema.nonnegative(),
  })
  .strict();
const RecordVersionContentResponseSchema = z
  .object({
    card_id: cardIdSchema,
    name: recordNameSchema,
    version: positiveSafeIntegerSchema,
    version_url: z.string().min(1),
    entry_id: z.guid(),
    published_at: utcTimestampSchema,
    artifact: z
      .object({
        published_at: utcTimestampSchema,
        accepted: RecordAcceptedWireSchema,
      })
      .strict(),
  })
  .strict();
const RecordDiffQuerySchema = z
  .object({
    from: canonicalPositiveSafeIntegerStringSchema,
    to: z.union([z.literal('current'), canonicalPositiveSafeIntegerStringSchema]).optional(),
    view: z.enum(['effective', 'accepted', 'draft']).optional(),
  })
  .strict();
const RecordDiffHunkSchema = z
  .object({
    old_start: integerSchema.nonnegative(),
    old_lines: integerSchema.nonnegative(),
    new_start: integerSchema.nonnegative(),
    new_lines: integerSchema.nonnegative(),
    lines: z.array(z.string()),
  })
  .strict();
const RecordDiffResponseSchema = z
  .object({
    card_id: cardIdSchema,
    name: recordNameSchema,
    from: positiveSafeIntegerSchema,
    to: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('version'), version: positiveSafeIntegerSchema }).strict(),
      z
        .object({
          kind: z.literal('current'),
          revision: positiveSafeIntegerSchema,
          head_id: uuidV4Schema,
          accepted_version: positiveSafeIntegerSchema.nullable(),
        })
        .strict(),
    ]),
    view: z.enum(['effective', 'accepted', 'draft']),
    hunks: z.array(RecordDiffHunkSchema),
  })
  .strict();
const RecordDiffViewUnavailableSchema = z
  .object({
    error: z.literal('record_diff_view_unavailable'),
    card_id: cardIdSchema,
    name: recordNameSchema,
    side: z.enum(['from', 'to']),
    view: z.enum(['effective', 'accepted', 'draft']),
  })
  .strict();
const CardHistoryParamsSchema = z.object({ id: cardIdSchema }).strict();
const CardRecordVersionParamsSchema = z
  .object({
    id: cardIdSchema,
    name: recordNameSchema,
    version: canonicalPositiveSafeIntegerStringSchema,
  })
  .strict();
export const CardHistoryEntryParamsSchema = z
  .object({ id: cardIdSchema, version: canonicalPositiveSafeIntegerStringSchema })
  .strict();
const diffPivotSchema = z.union([z.literal('current'), canonicalPositiveSafeIntegerStringSchema]);
export const CardDiffQuerySchema = z
  .object({ from: canonicalPositiveSafeIntegerStringSchema, to: diffPivotSchema.optional() })
  .strict();
const cardVersionMetadataSchema = z
  .object({
    entry_id: z.guid(),
    version: positiveSafeIntegerSchema,
    published_at: utcTimestampSchema,
    artifact_kind: z.enum(['card-version', 'card-tombstone']),
    change: outboundCardVersionChangeSchema.nullable(),
  })
  .strict();
export const CardHistoryListResponseSchema = z
  .object({
    card_id: cardIdSchema,
    versions: z.array(cardVersionMetadataSchema),
    total: integerSchema.nonnegative(),
  })
  .strict();
const cardVersionArtifactWireSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('card-version'),
      card: outboundCardRecordSchema,
      change: outboundCardVersionChangeSchema.nullable(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('card-tombstone'),
      final_card: outboundCardRecordSchema,
      change: outboundCardVersionChangeSchema.nullable(),
    })
    .strict(),
]);
export const CardHistoryEntryResponseSchema = z
  .object({
    card_id: cardIdSchema,
    version: positiveSafeIntegerSchema,
    entry_id: z.guid(),
    published_at: utcTimestampSchema,
    artifact: cardVersionArtifactWireSchema,
  })
  .strict();
type CardDiffJsonValue =
  null | boolean | string | number | CardDiffJsonValue[] | { [key: string]: CardDiffJsonValue };

const cardDiffJsonValueSchema: z.ZodType<CardDiffJsonValue> = z.lazy(() =>
  z.union([
    z.null(),
    z.boolean(),
    z.string(),
    z.number().finite(),
    z.array(cardDiffJsonValueSchema),
    stringMap(z.string(), cardDiffJsonValueSchema),
  ]),
);

export const CardDiffRowSchema = z
  .object({
    field: z
      .string()
      .min(1)
      .refine(
        (field) => field !== 'pending_notifications',
        'pending_notifications is not an outbound card diff field.',
      ),
    before: cardDiffJsonValueSchema,
    after: cardDiffJsonValueSchema,
  })
  .strict();
export const CardDiffResponseSchema = z
  .object({
    diff: z.array(CardDiffRowSchema),
    from: positiveSafeIntegerSchema,
    to: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('version'), version: positiveSafeIntegerSchema }).strict(),
      z
        .object({
          kind: z.literal('current'),
          version_seq: positiveSafeIntegerSchema,
          head_id: uuidV4Schema,
          history_version: positiveSafeIntegerSchema,
        })
        .strict(),
    ]),
    card_id: cardIdSchema,
  })
  .strict();
const InvalidCardDiffPivotsErrorSchema = z
  .object({
    error: z.literal('Invalid diff pivots'),
    from: positiveSafeIntegerSchema,
    to: positiveSafeIntegerSchema,
  })
  .strict();
const CardDiffBadRequestSchema = z.union([ValidationErrorSchema, InvalidCardDiffPivotsErrorSchema]);

const RuntimeStatusResponseSchema = z
  .object({
    runtime: runtimeStatusSchema,
    currentCardId: cardIdSchema.nullable(),
    started_at: utcTimestampSchema,
    restart_server_available: z.boolean(),
    pid: integerSchema.positive(),
    actorRuntime: z
      .object({
        pauseMode: actorPauseModeSchema,
        cards: z.array(
          z
            .object({
              cardId: cardIdSchema,
              actorState: publicCardActorStateSchema,
              processState: z
                .discriminatedUnion('kind', [
                  z
                    .object({
                      cardType: cardTypeSchema,
                      stateId: z.string().min(1),
                      kind: z.literal('ready'),
                    })
                    .strict(),
                  z
                    .object({
                      cardType: cardTypeSchema,
                      stateId: z.string().min(1),
                      kind: z.literal('entry'),
                      entry: z.enum(['BACKLOG', 'CHANGED', 'BLOCKED', 'STOPPED']),
                    })
                    .strict(),
                  z
                    .object({
                      cardType: cardTypeSchema,
                      stateId: z.string().min(1),
                      kind: z.literal('node'),
                      nodeId: z.string().min(1),
                      executionOrdinal: z.number().int().nonnegative().safe(),
                    })
                    .strict(),
                  z
                    .object({
                      cardType: cardTypeSchema,
                      stateId: z.string().min(1),
                      kind: z.literal('terminal'),
                      terminal: z.enum(['DONE', 'BLOCKED', 'FAILED']),
                    })
                    .strict(),
                ])
                .nullable(),
            })
            .strict(),
        ),
      })
      .strict(),
    oversight: z
      .object({
        agent_name: z.string().min(1),
        session_id: z.string().min(1),
        enabled: z.boolean(),
        eligible: z.boolean(),
        eligibility_reason: z
          .enum([
            'disabled',
            'stopped',
            'starting',
            'pausing',
            'paused',
            'closing',
            'error',
            'application_closing',
            'check_in_flight',
          ])
          .nullable(),
        state: z.enum(['waiting', 'checking', 'unavailable']),
        remaining_wait_ms: z.number().finite().nonnegative().nullable(),
        last_attempt: z
          .object({
            outcome: z.enum(['succeeded', 'failed', 'cancelled']),
            settled_at: utcTimestampSchema,
          })
          .strict()
          .nullable(),
        last_successful_at: utcTimestampSchema.nullable(),
        service_epoch: utcTimestampSchema,
      })
      .strict(),
    serverAvailability: ServerAvailabilitySchema,
  })
  .strict();

const StopProjectResponseSchema = z
  .object({ status: z.literal('stopped'), contained: z.boolean() })
  .strict();
const RestartServerRequestSchema = z.object({ confirmation: z.literal('RESTART SERVER') }).strict();
const RestartServerResponseSchema = z.object({ status: z.literal('restart_scheduled') }).strict();
const RestartUnavailableErrorSchema = z
  .object({
    code: z.literal('restart_unavailable'),
    message: z.literal('restart unavailable: operator authentication disabled'),
  })
  .strict();

export type ContentPolicyRuntimeResponse = z.infer<typeof ContentPolicyRuntimeResponseSchema>;
export type CardHierarchyParent = z.infer<typeof CardHierarchyParentSchema>;
export type CardHierarchyChildSummary = z.infer<typeof CardHierarchyChildSummarySchema>;
export type CardDetail = z.infer<typeof CardDetailSchema>;
export type CardRecordDescriptor = z.infer<typeof CardRecordDescriptorSchema>;
export type CardHistoryListResponse = z.infer<typeof CardHistoryListResponseSchema>;
export type CardDiffRow = z.infer<typeof CardDiffRowSchema>;
export type RuntimeStatusResponse = z.infer<typeof RuntimeStatusResponseSchema>;

const projectNoticeReceiptSchema = z
  .object({
    published: z.literal(true),
    notice_id: uuidV4Schema,
    created_at: utcTimestampSchema,
  })
  .strict();

export const runtimeCardsOperatorApiContracts = {
  'notices.broadcast': {
    operationId: 'notices.broadcast',
    method: 'POST',
    path: '/api/notices',
    query: z.object({}).strict(),
    body: z.object({ body: projectNoticeBodySchema }).strict(),
    success: projectNoticeReceiptSchema,
    response: {
      200: projectNoticeReceiptSchema,
      400: ValidationErrorSchema,
      401: UnauthorizedErrorSchema,
      409: WorkGcBusyErrorSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    ...operatorSessionContract,
  },
  'health.liveness': {
    operationId: 'health.liveness',
    method: 'GET',
    path: '/health',
    success: HealthLivenessResponseSchema,
    response: { 200: HealthLivenessResponseSchema, 500: UnexpectedInternalServerErrorSchema },
    ...publicContract,
  },
  'health.readiness': {
    operationId: 'health.readiness',
    method: 'GET',
    path: '/health/ready',
    success: HealthReadinessResponseSchema,
    response: { 200: HealthReadinessResponseSchema, 500: UnexpectedInternalServerErrorSchema },
    ...publicContract,
  },
  'runtime.getState': {
    operationId: 'runtime.getState',
    method: 'GET',
    path: '/api/state',
    success: RuntimeGetStateResponseSchema,
    response: {
      200: RuntimeGetStateResponseSchema,
      401: UnauthorizedErrorSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    ...operatorSessionContract,
  },
  'runtime.contentPolicy': {
    operationId: 'runtime.contentPolicy',
    method: 'GET',
    path: '/api/runtime/content-policy',
    success: ContentPolicyRuntimeResponseSchema,
    response: {
      200: ContentPolicyRuntimeResponseSchema,
      401: UnauthorizedErrorSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    ...operatorSessionContract,
  },
  'cards.children': {
    operationId: 'cards.children',
    method: 'GET',
    path: '/api/cards/:id/children',
    params: CardIdParamsSchema,
    success: CardChildrenResponseSchema,
    response: {
      200: CardChildrenResponseSchema,
      400: ValidationErrorSchema,
      401: UnauthorizedErrorSchema,
      404: CardNotFoundErrorSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    failureIdentity: { kind: 'card', parameter: 'id' },
    ...operatorSessionContract,
  },
  'cards.get': {
    operationId: 'cards.get',
    method: 'GET',
    path: '/api/cards/:id',
    params: CardIdParamsSchema,
    success: CardDetailResponseSchema,
    response: {
      200: CardDetailResponseSchema,
      400: ValidationErrorSchema,
      401: UnauthorizedErrorSchema,
      404: CardNotFoundErrorSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    failureIdentity: { kind: 'card', parameter: 'id' },
    ...operatorSessionContract,
  },
  'cards.records.list': {
    operationId: 'cards.records.list',
    method: 'GET',
    path: '/api/cards/:id/records',
    params: CardIdParamsSchema,
    success: CardRecordListResponseSchema,
    response: {
      200: CardRecordListResponseSchema,
      400: ValidationErrorSchema,
      401: UnauthorizedErrorSchema,
      404: CardNotFoundErrorSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    failureIdentity: { kind: 'card', parameter: 'id' },
    ...operatorSessionContract,
  },
  'cards.records.get': {
    operationId: 'cards.records.get',
    method: 'GET',
    path: '/api/cards/:id/records/:name',
    params: CardRecordNameParamsSchema,
    success: CardRecordContentResponseSchema,
    response: {
      200: CardRecordContentResponseSchema,
      400: ValidationErrorSchema,
      401: UnauthorizedErrorSchema,
      404: z.union([
        CardNotFoundErrorSchema,
        CardRecordDefinitionNotFoundErrorSchema,
        CardRecordNotFoundErrorSchema,
      ]),
      500: UnexpectedInternalServerErrorSchema,
    },
    failureIdentity: { kind: 'card', parameter: 'id' },
    ...operatorSessionContract,
  },
  'cards.records.history.list': {
    operationId: 'cards.records.history.list',
    method: 'GET',
    path: '/api/cards/:id/records/:name/history',
    params: CardRecordNameParamsSchema,
    success: RecordHistoryListResponseSchema,
    response: {
      200: RecordHistoryListResponseSchema,
      400: ValidationErrorSchema,
      401: UnauthorizedErrorSchema,
      404: z.union([CardNotFoundErrorSchema, CardRecordDefinitionNotFoundErrorSchema]),
      500: UnexpectedInternalServerErrorSchema,
    },
    failureIdentity: { kind: 'card', parameter: 'id' },
    ...operatorSessionContract,
  },
  'cards.records.versions.get': {
    operationId: 'cards.records.versions.get',
    method: 'GET',
    path: '/api/cards/:id/records/:name/versions/:version',
    params: CardRecordVersionParamsSchema,
    success: RecordVersionContentResponseSchema,
    response: {
      200: RecordVersionContentResponseSchema,
      400: ValidationErrorSchema,
      401: UnauthorizedErrorSchema,
      404: z.union([
        CardNotFoundErrorSchema,
        CardRecordDefinitionNotFoundErrorSchema,
        AuthoredRecordHistoricalVersionNotFoundSchema,
      ]),
      500: UnexpectedInternalServerErrorSchema,
    },
    failureIdentity: { kind: 'card', parameter: 'id' },
    ...operatorSessionContract,
  },
  'cards.records.diff': {
    operationId: 'cards.records.diff',
    method: 'GET',
    path: '/api/cards/:id/records/:name/diff',
    params: CardRecordNameParamsSchema,
    query: RecordDiffQuerySchema,
    success: RecordDiffResponseSchema,
    response: {
      200: RecordDiffResponseSchema,
      400: z.union([ValidationErrorSchema, RecordDiffViewUnavailableSchema]),
      401: UnauthorizedErrorSchema,
      404: z.union([
        CardNotFoundErrorSchema,
        CardRecordDefinitionNotFoundErrorSchema,
        AuthoredRecordHistoricalVersionNotFoundSchema,
      ]),
      500: UnexpectedInternalServerErrorSchema,
    },
    failureIdentity: { kind: 'card', parameter: 'id' },
    ...operatorSessionContract,
  },

  'cards.history.list': {
    operationId: 'cards.history.list',
    method: 'GET',
    path: '/api/cards/:id/history',
    params: CardHistoryParamsSchema,
    success: CardHistoryListResponseSchema,
    response: {
      200: CardHistoryListResponseSchema,
      400: ValidationErrorSchema,
      401: UnauthorizedErrorSchema,
      404: CardNotFoundErrorSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    failureIdentity: { kind: 'card', parameter: 'id' },
    ...operatorSessionContract,
  },
  'cards.history.get': {
    operationId: 'cards.history.get',
    method: 'GET',
    path: '/api/cards/:id/history/:version',
    params: CardHistoryEntryParamsSchema,
    success: CardHistoryEntryResponseSchema,
    response: {
      200: CardHistoryEntryResponseSchema,
      400: ValidationErrorSchema,
      401: UnauthorizedErrorSchema,
      404: CardHistoryEntryNotFoundUnionSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    failureIdentity: { kind: 'card', parameter: 'id' },
    ...operatorSessionContract,
  },
  'cards.diff': {
    operationId: 'cards.diff',
    method: 'GET',
    path: '/api/cards/:id/diff',
    params: CardHistoryParamsSchema,
    query: CardDiffQuerySchema,
    success: CardDiffResponseSchema,
    response: {
      200: CardDiffResponseSchema,
      400: CardDiffBadRequestSchema,
      401: UnauthorizedErrorSchema,
      404: CardDiffNotFoundUnionSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    failureIdentity: { kind: 'card', parameter: 'id' },
    ...operatorSessionContract,
  },
  'runtime.status': {
    operationId: 'runtime.status',
    method: 'GET',
    path: '/api/runtime/status',
    success: RuntimeStatusResponseSchema,
    response: {
      200: RuntimeStatusResponseSchema,
      401: UnauthorizedErrorSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    ...operatorSessionContract,
  },
  'runtime.pause': {
    operationId: 'runtime.pause',
    method: 'POST',
    path: '/api/runtime/pause',
    success: RuntimeStatusResponseSchema,
    response: {
      200: RuntimeStatusResponseSchema,
      400: ValidationErrorSchema,
      401: UnauthorizedErrorSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    ...operatorSessionContract,
  },
  'runtime.resume': {
    operationId: 'runtime.resume',
    method: 'POST',
    path: '/api/runtime/resume',
    success: RuntimeStatusResponseSchema,
    response: {
      200: RuntimeStatusResponseSchema,
      400: ValidationErrorSchema,
      401: UnauthorizedErrorSchema,
      409: WorkGcBusyErrorSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    ...operatorSessionContract,
  },
  stop_project: {
    operationId: 'stop_project',
    method: 'POST',
    path: '/api/runtime/stop-project',
    success: StopProjectResponseSchema,
    response: {
      200: StopProjectResponseSchema,
      400: ValidationErrorSchema,
      401: UnauthorizedErrorSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    ...operatorSessionContract,
  },
  restart_server: {
    operationId: 'restart_server',
    method: 'POST',
    path: '/api/runtime/restart-server',
    body: RestartServerRequestSchema,
    success: RestartServerResponseSchema,
    response: {
      200: RestartServerResponseSchema,
      400: ValidationErrorSchema,
      401: UnauthorizedErrorSchema,
      403: RestartUnavailableErrorSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    ...operatorSessionContract,
  },
} as const satisfies Record<string, OperatorRouteContract>;
import { WorkGcBusyErrorSchema } from './work-gc.js';
