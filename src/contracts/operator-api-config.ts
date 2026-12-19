import { z } from 'zod';
import { externalToolCallSchema } from './app-log.js';
import {
  integerSchema,
  stringMap,
  cardIdSchema,
  controlActionAuditEntrySchema,
  outboundEffectiveSaivageConfigSchema,
} from '../schemas/index.js';
import {
  operatorSessionContract,
  UnauthorizedErrorSchema,
  ValidationErrorSchema,
  UnexpectedInternalServerErrorSchema,
  type OperatorRouteContract,
} from './operator-api-core.js';
export const ConfigGetResponseSchema = z
  .object({
    config: outboundEffectiveSaivageConfigSchema,
    warnings: z.array(z.string()),
  })
  .strict();

const EffectiveProviderCapabilitiesSchema = z
  .object({
    transportProtocol: z.enum([
      'openai-chat-completions',
      'openai-codex-backend',
      'openai-responses',
    ]),
    toolsMode: z.enum(['native', 'unsupported']),
    imageInput: z.boolean(),
    exclusiveToolChoiceSupport: z.enum(['native', 'parallel_off', 'unsupported']),
    responsesReasoning: z
      .object({ effort: z.enum(['minimal', 'low', 'medium', 'high']).optional() })
      .strict()
      .optional(),
    contextWindowTokens: integerSchema.positive().optional(),
    maxOutputTokens: integerSchema.positive().optional(),
    quirks: z.array(z.string()),
  })
  .strict();

const ProviderCandidateSchema = z
  .object({
    provider: z.string(),
    account: z.string().nullable(),
    model: z.string(),
  })
  .strict();

const HealthyProviderAvailabilitySchema = z
  .object({
    candidate: ProviderCandidateSchema,
    state: z.literal('HEALTHY'),
    reason: z.string().optional(),
  })
  .strict();

const UnavailableProviderAvailabilitySchema = (state: 'BLOCKED_UNTIL' | 'COOLING') =>
  z
    .object({
      candidate: ProviderCandidateSchema,
      state: z.literal(state),
      untilMs: z.number().finite().positive(),
      reason: z.string().optional(),
    })
    .strict();

const ProviderAvailabilitySchema = z.discriminatedUnion('state', [
  HealthyProviderAvailabilitySchema,
  UnavailableProviderAvailabilitySchema('BLOCKED_UNTIL'),
  UnavailableProviderAvailabilitySchema('COOLING'),
]);

export const ProviderSummarySchema = z
  .object({
    priority: integerSchema,
    models: z.array(z.string()),
    candidateCount: integerSchema.nonnegative(),
    availableCandidateCount: integerSchema.nonnegative(),
    capabilitiesByModel: stringMap(z.string(), EffectiveProviderCapabilitiesSchema),
    availability: z.array(ProviderAvailabilitySchema),
  })
  .strict();

const ProvidersListResponseSchema = z
  .object({
    availabilityScope: z.literal('process_local_reset_on_restart'),
    providers: stringMap(z.string(), ProviderSummarySchema),
  })
  .strict();

const ControlActionsQuerySchema = z
  .object({
    card_id: cardIdSchema.optional(),
    since: z.string().optional(),
  })
  .strict();

const ControlActionsListResponseSchema = z
  .object({
    control_actions: z.array(controlActionAuditEntrySchema),
    total: integerSchema.nonnegative(),
  })
  .strict();

const ExternalToolCallsResponseSchema = z
  .object({
    external_tool_calls: z.array(externalToolCallSchema),
    total: integerSchema.nonnegative(),
  })
  .strict();
export const configOperatorApiContracts = {
  'externalToolCalls.list': {
    operationId: 'externalToolCalls.list',
    method: 'GET',
    path: '/api/external-tool-calls',
    success: ExternalToolCallsResponseSchema,
    response: {
      200: ExternalToolCallsResponseSchema,
      401: UnauthorizedErrorSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    ...operatorSessionContract,
  },
  'config.get': {
    operationId: 'config.get',
    method: 'GET',
    path: '/api/config',
    success: ConfigGetResponseSchema,
    response: {
      200: ConfigGetResponseSchema,
      401: UnauthorizedErrorSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    ...operatorSessionContract,
  },
  'providers.list': {
    operationId: 'providers.list',
    method: 'GET',
    path: '/api/providers',
    success: ProvidersListResponseSchema,
    response: {
      200: ProvidersListResponseSchema,
      401: UnauthorizedErrorSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    ...operatorSessionContract,
  },
  'controlActions.list': {
    operationId: 'controlActions.list',
    method: 'GET',
    path: '/api/control-actions',
    query: ControlActionsQuerySchema,
    success: ControlActionsListResponseSchema,
    response: {
      200: ControlActionsListResponseSchema,
      400: ValidationErrorSchema,
      401: UnauthorizedErrorSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    ...operatorSessionContract,
  },
} as const satisfies Record<string, OperatorRouteContract>;
