import { z } from 'zod';
import {
  integerSchema,
  numberValueSchema,
  agentCapabilitiesSchema,
  routeReasoningEffortSchema,
} from '../schemas/index.js';
import {
  agentNameSchema,
  cardIdSchema,
  cardTypeSchema,
  errorEventSchema,
  recordNameSchema,
} from '../schemas/index.js';
import {
  operatorSessionContract,
  ImageBytesResponseSchema,
  UnauthorizedErrorSchema,
  ValidationErrorSchema,
  UnexpectedInternalServerErrorSchema,
  type OperatorRouteContract,
} from './operator-api-core.js';
import { CurrentStateUnavailableSchema } from './operator-api-agents.js';
import { HistoricalVersionNotFoundSchema } from './historical-version-not-found.js';
import { WorkflowActionIdentitySchema, WorkflowRouteTestSchema } from './operator-api-workflows.js';

const WorkspaceFilesQuerySchema = z.object({ path: z.string().optional() }).strict();
const WorkspaceFileContentQuerySchema = z.object({ path: z.string().optional() }).strict();
export const WorkspaceFilesListResponseSchema = z
  .object({
    path: z.string(),
    files: z.array(
      z
        .object({
          name: z.string(),
          path: z.string(),
          type: z.enum(['directory', 'file']),
          size: integerSchema.nonnegative().optional(),
          modifiedAt: z.string(),
        })
        .strict(),
    ),
  })
  .strict();
const WorkspaceTextContentResponseSchema = z
  .object({
    path: z.string(),
    size: integerSchema.nonnegative(),
    contentType: z.string(),
    content: z.string(),
    version: integerSchema.nonnegative().optional(),
    modifiedAt: z.string().nullable().optional(),
  })
  .strict();

const WorkspaceFileContentResponseSchema = z.union([
  WorkspaceTextContentResponseSchema.extend({
    redacted: z.literal(false),
    sensitivity: z.enum(['normal', 'virtual-card']),
  }),
  WorkspaceTextContentResponseSchema.extend({
    redacted: z.literal(true),
    sensitivity: z.literal('sensitive-redacted'),
  }),
  z
    .object({
      path: z.string(),
      size: integerSchema.nonnegative(),
      contentType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
      image: z
        .object({ width: integerSchema.positive(), height: integerSchema.positive() })
        .strict(),
      redacted: z.literal(false),
      sensitivity: z.literal('ordinary-image'),
    })
    .strict(),
]);

const WorkspaceFileErrorSchema = z.object({ error: z.string() }).strict();
const WorkspaceFilePathErrorSchema = z.object({ error: z.string(), path: z.string() }).strict();
const WorkspaceFileTooLargeErrorSchema = z
  .object({
    error: z.string(),
    path: z.string(),
    size: integerSchema.nonnegative(),
    maxSize: integerSchema.positive(),
  })
  .strict();
const WorkspaceCardNotFoundSchema = z
  .object({
    error: z.literal('workspace_card_not_found'),
    path: z.string(),
    card_id: cardIdSchema,
  })
  .strict();
export const WorkspaceHistoricalVersionNotFoundSchema = z
  .object({
    error: z.literal('workspace_historical_version_not_found'),
    path: z.string(),
    historical: HistoricalVersionNotFoundSchema,
  })
  .strict();
const WorkspaceCurrentStateUnavailableSchema = z
  .object({
    error: z.literal('workspace_current_state_unavailable'),
    path: z.string(),
    current: CurrentStateUnavailableSchema,
  })
  .strict();
const WorkspaceFilesListBadRequestSchema = z.union([
  ValidationErrorSchema,
  WorkspaceFilePathErrorSchema,
]);
const WorkspaceFileContentBadRequestSchema = z.union([
  ValidationErrorSchema,
  WorkspaceFileErrorSchema,
  WorkspaceFilePathErrorSchema,
]);
const WorkspaceFileContentForbiddenSchema = z.union([
  WorkspaceFileErrorSchema,
  WorkspaceFilePathErrorSchema,
]);

const DebugErrorsResponseSchema = z
  .object({ errors: z.array(errorEventSchema), total: integerSchema.nonnegative() })
  .strict()
  .refine((response) => response.total === response.errors.length, {
    path: ['total'],
    message: 'total must equal errors.length',
  });

const DebugGraphRecordSchema = z
  .object({
    name: recordNameSchema,
    format: z.literal('markdown'),
    schema: z.string().min(1),
    bootstrap: z.boolean(),
    initialization: z
      .object({ format_version: z.literal(1), template: z.string() })
      .strict()
      .nullable(),
  })
  .strict();
const ResolvedPromptDeclarationSchema = z
  .object({
    reference: z.string().min(1),
    compactable: z.boolean(),
    compaction_key: z.string().min(1).optional(),
  })
  .strict();
const DebugGraphPromptSourceSchema = z.enum([
  'override-card',
  'override-shared',
  'bundled-card',
  'bundled-shared',
]);
const DebugGraphModelSchema = z
  .object({
    route: z.string().min(1),
    candidates: z.array(
      z.object({ provider: z.string().min(1), model: z.string().min(1) }).strict(),
    ),
    temperature: numberValueSchema,
    reasoning_effort: routeReasoningEffortSchema.optional(),
    max_tokens: integerSchema.positive(),
  })
  .strict();
const DebugGlobalAgentSchema = z
  .object({
    agent_name: agentNameSchema,
    session: z.object({ scope: z.literal('global'), identity: z.string().min(1) }).strict(),
    prompt: z
      .object({
        source: DebugGraphPromptSourceSchema,
        declaration: ResolvedPromptDeclarationSchema,
      })
      .strict(),
    model: DebugGraphModelSchema,
    skills: z.boolean(),
    capabilities: agentCapabilitiesSchema,
  })
  .strict();
const DebugGraphEntrySchema = z
  .object({
    entry: z.enum(['BACKLOG', 'CHANGED', 'BLOCKED', 'STOPPED']),
    node_id: z.string().min(1),
    prompt: ResolvedPromptDeclarationSchema.nullable(),
  })
  .strict();
const DebugGraphPromotionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('current') }).strict(),
  z.object({ kind: z.literal('latest-node'), node_id: z.string().min(1) }).strict(),
]);
const DebugGraphEdgeSchema = z
  .object({
    source_node_id: z.string().min(1),
    outcome: z.string().min(1),
    route_id: z.string().min(1),
    test: WorkflowRouteTestSchema.nullable(),
    runtime_owned: z.boolean(),
    condition: z.enum(['default', 'pending_notifications']),
    prompt: ResolvedPromptDeclarationSchema.nullable(),
    target: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('node'), node_id: z.string().min(1) }).strict(),
      z
        .object({ kind: z.literal('terminal'), terminal: z.enum(['DONE', 'BLOCKED', 'FAILED']) })
        .strict(),
    ]),
    export_records: z.array(recordNameSchema),
    promotion: DebugGraphPromotionSchema.nullable(),
  })
  .strict();
const DebugGraphAgentExecutionSchema = z
  .object({
    kind: z.literal('agent'),
    agent_name: agentNameSchema,
    session: z.object({ scope: z.literal('card'), identity_pattern: z.string().min(1) }).strict(),
    prompt: z
      .object({
        source: DebugGraphPromptSourceSchema,
        declaration: ResolvedPromptDeclarationSchema,
        process: ResolvedPromptDeclarationSchema,
        correction: ResolvedPromptDeclarationSchema,
      })
      .strict(),
    model: DebugGraphModelSchema,
    skills: z.boolean(),
    capabilities: agentCapabilitiesSchema,
  })
  .strict();
const DebugGraphNodeSchema = z
  .object({
    purpose: z.enum(['product', 'git-correction']),
    node_id: z.string().min(1),
    execution: z.discriminatedUnion('kind', [
      DebugGraphAgentExecutionSchema,
      WorkflowActionIdentitySchema,
    ]),
    child_creation_types: z.array(cardTypeSchema),
    child_activation_types: z.array(cardTypeSchema),
    readable_records: z.array(recordNameSchema),
    initialize_records: z.array(recordNameSchema),
    output_record: recordNameSchema.nullable(),
    requirements: z.array(
      z
        .object({
          record_name: recordNameSchema,
          mode: z.enum(['clean', 'continue']),
          gate: z.enum(['exists', 'updated']),
        })
        .strict(),
    ),
    record_prompts: z.array(
      z
        .object({
          record: recordNameSchema,
          selection: z.enum(['accepted', 'effective']),
          presence: z.enum(['required', 'optional']),
          prompt: ResolvedPromptDeclarationSchema,
          source: DebugGraphPromptSourceSchema,
          placeholders: z.array(
            z.enum(['cardType', 'recordSelection', 'recordContent', 'recordDataOrWrite']),
          ),
        })
        .strict(),
    ),
    descendant_context: z
      .object({
        records: z.array(recordNameSchema),
        require_unchanged_until_accept: z.boolean(),
        delivery: z.literal('on_demand').optional(),
      })
      .strict()
      .nullable(),
    outcomes: z.array(z.string().min(1)),
  })
  .strict();
const DebugGraphSchema = z
  .object({
    card_type: cardTypeSchema,
    notification_recipient: agentNameSchema,
    permitted_child_types: z.array(cardTypeSchema),
    records: z.array(DebugGraphRecordSchema),
    entries: z.array(DebugGraphEntrySchema).length(4),
    nodes: z.array(DebugGraphNodeSchema).min(1),
    edges: z.array(DebugGraphEdgeSchema).min(1),
    terminals: z
      .array(z.object({ terminal: z.enum(['DONE', 'BLOCKED', 'FAILED']) }).strict())
      .length(3),
  })
  .strict();
export const DebugGraphsResponseSchema = z
  .object({ global_agents: z.array(DebugGlobalAgentSchema), graphs: z.array(DebugGraphSchema) })
  .strict();

const DoctorCardsLoadableOkCheckSchema = z
  .object({
    name: z.literal('cards_loadable'),
    passed: z.literal(true),
    details: z.literal('Cards loaded successfully.'),
  })
  .strict();
const DoctorCardsLoadableFailedCheckSchema = z
  .object({
    name: z.literal('cards_loadable'),
    passed: z.literal(false),
    details: z.literal('Cards failed to load.'),
  })
  .strict();
const DoctorCardsLoadFailedIssueSchema = z
  .object({
    severity: z.literal('error'),
    message: z.literal('Cards failed to load.'),
  })
  .strict();
export const DoctorResponseSchema = z.discriminatedUnion('status', [
  z
    .object({
      status: z.literal('ok'),
      checks: z.tuple([DoctorCardsLoadableOkCheckSchema]),
      issues: z.tuple([]),
    })
    .strict(),
  z
    .object({
      status: z.literal('issues_found'),
      checks: z.tuple([DoctorCardsLoadableFailedCheckSchema]),
      issues: z.tuple([DoctorCardsLoadFailedIssueSchema]),
    })
    .strict(),
]);

export type WorkspaceFilesListResponse = z.infer<typeof WorkspaceFilesListResponseSchema>;
export type DebugGraphsResponse = z.infer<typeof DebugGraphsResponseSchema>;
export const filesDebugOperatorApiContracts = {
  'files.image': {
    operationId: 'files.image',
    method: 'GET',
    path: '/api/files/image',
    query: z.object({ path: z.string().min(1) }).strict(),
    responseEncoding: 'binary',
    success: ImageBytesResponseSchema,
    response: {
      200: ImageBytesResponseSchema,
      400: WorkspaceFileContentBadRequestSchema,
      401: UnauthorizedErrorSchema,
      403: WorkspaceFileContentForbiddenSchema,
      404: WorkspaceFilePathErrorSchema,
      413: WorkspaceFileTooLargeErrorSchema,
      415: WorkspaceFilePathErrorSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    ...operatorSessionContract,
  },
  'files.list': {
    operationId: 'files.list',
    method: 'GET',
    path: '/api/files',
    query: WorkspaceFilesQuerySchema,
    success: WorkspaceFilesListResponseSchema,
    response: {
      200: WorkspaceFilesListResponseSchema,
      400: WorkspaceFilesListBadRequestSchema,
      401: UnauthorizedErrorSchema,
      403: WorkspaceFileErrorSchema,
      404: WorkspaceFilePathErrorSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    ...operatorSessionContract,
  },
  'files.content': {
    operationId: 'files.content',
    method: 'GET',
    path: '/api/files/content',
    query: WorkspaceFileContentQuerySchema,
    success: WorkspaceFileContentResponseSchema,
    response: {
      200: WorkspaceFileContentResponseSchema,
      400: WorkspaceFileContentBadRequestSchema,
      401: UnauthorizedErrorSchema,
      403: WorkspaceFileContentForbiddenSchema,
      404: z.union([
        WorkspaceFilePathErrorSchema.refine((value) => value.error !== 'workspace_card_not_found', {
          path: ['error'],
          message: 'Card absence requires card_id.',
        }),
        WorkspaceCardNotFoundSchema,
        WorkspaceHistoricalVersionNotFoundSchema,
      ]),
      413: WorkspaceFileTooLargeErrorSchema,
      415: WorkspaceFilePathErrorSchema,
      500: UnexpectedInternalServerErrorSchema,
      503: WorkspaceCurrentStateUnavailableSchema,
    },
    ...operatorSessionContract,
  },
  'debug.errors': {
    operationId: 'debug.errors',
    method: 'GET',
    path: '/api/debug/errors',
    success: DebugErrorsResponseSchema,
    response: {
      200: DebugErrorsResponseSchema,
      401: UnauthorizedErrorSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    ...operatorSessionContract,
  },
  'debug.graphs': {
    operationId: 'debug.graphs',
    method: 'GET',
    path: '/api/debug/graphs',
    success: DebugGraphsResponseSchema,
    response: {
      200: DebugGraphsResponseSchema,
      401: UnauthorizedErrorSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    ...operatorSessionContract,
  },
  'debug.doctor': {
    operationId: 'debug.doctor',
    method: 'GET',
    path: '/api/debug/doctor',
    success: DoctorResponseSchema,
    response: {
      200: DoctorResponseSchema,
      401: UnauthorizedErrorSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    ...operatorSessionContract,
  },
} as const satisfies Record<string, OperatorRouteContract>;
