import { z } from 'zod';
import {
  operatorSessionContract,
  UnauthorizedErrorSchema,
  UnexpectedInternalServerErrorSchema,
  ValidationErrorSchema,
  type OperatorRouteContract,
} from './operator-api-core.js';
import { stringMap, utf16String, ConversationSessionIdSchema } from '../schemas/index.js';
import { ToolResultSchema } from './tool-result.js';

export const MAX_INBOUND_ANALYST_TEXT_CHARS = 1_048_576;
export const MAX_ANALYST_WORKSPACE_CONTEXT_BYTES = 2048;

export const ChatWorkspaceContextSchema = z
  .object({
    view: z.enum(['cockpit', 'files', 'system']).nullable(),
    entityId: z.string().nullable(),
    refinement: stringMap(z.string(), z.string()).nullable(),
  })
  .strict()
  .superRefine((context, refinement) => {
    if (context.view === null && (context.entityId !== null || context.refinement !== null))
      refinement.addIssue({
        code: 'custom',
        message: 'No-view context cannot include an entity or refinement.',
      });
    if (
      new TextEncoder().encode(JSON.stringify(context)).byteLength >
      MAX_ANALYST_WORKSPACE_CONTEXT_BYTES
    )
      refinement.addIssue({
        code: 'custom',
        message: `Workspace context exceeds the ${MAX_ANALYST_WORKSPACE_CONTEXT_BYTES}-byte limit.`,
      });
  });
export const ChatSendRequestSchema = z
  .object({
    content: utf16String({ minLength: 1, maxLength: MAX_INBOUND_ANALYST_TEXT_CHARS }),
    workspaceContext: ChatWorkspaceContextSchema.optional(),
  })
  .strict();
export const ChatIdentityResponseSchema = z
  .object({
    session_id: ConversationSessionIdSchema,
    internal_enabled: z.boolean(),
    external_enabled: z.boolean(),
    mode: z.enum(['internal', 'external', 'both']),
  })
  .strict();
const RestartChatAcknowledgementSchema = z.discriminatedUnion('status', [
  z
    .object({
      status: z.literal('confirmation_required'),
      confirmationMessage: z.literal('RESTART SERVER'),
    })
    .strict(),
  z.object({ status: z.literal('scheduled') }).strict(),
]);
export const ChatToolInvocationSchema = z
  .object({
    tool: z.string().min(1),
    params: z.unknown().optional(),
    result: ToolResultSchema,
  })
  .strict();
export const ChatSendResponseSchema = z
  .object({
    toolInvocations: z.array(ChatToolInvocationSchema),
    restart: RestartChatAcknowledgementSchema.nullable(),
  })
  .strict();

export const AnalystTurnBusyErrorSchema = z
  .object({
    error: z.literal('analyst_turn_busy'),
    message: z.literal('Another Analyst turn is active. Retry after it finishes.'),
  })
  .strict();
export const ANALYST_TURN_BUSY_ERROR = Object.freeze(
  AnalystTurnBusyErrorSchema.parse({
    error: 'analyst_turn_busy',
    message: 'Another Analyst turn is active. Retry after it finishes.',
  }),
);

export type ChatWorkspaceContext = z.infer<typeof ChatWorkspaceContextSchema>;
const AnalystDisabledErrorSchema = z
  .object({
    error: z.literal('analyst_disabled'),
    message: z.literal('Internal Analyst interaction is disabled.'),
  })
  .strict();
export const ANALYST_DISABLED_ERROR = Object.freeze(
  AnalystDisabledErrorSchema.parse({
    error: 'analyst_disabled',
    message: 'Internal Analyst interaction is disabled.',
  }),
);
export type RestartChatAcknowledgement = z.infer<typeof RestartChatAcknowledgementSchema>;
export const chatOperatorApiContracts = {
  'chats.get': {
    operationId: 'chats.get',
    method: 'GET',
    path: '/api/chat',
    success: ChatIdentityResponseSchema,
    response: {
      200: ChatIdentityResponseSchema,
      401: UnauthorizedErrorSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    ...operatorSessionContract,
  },
  'chats.send': {
    operationId: 'chats.send',
    method: 'POST',
    path: '/api/chat',
    body: ChatSendRequestSchema,
    success: ChatSendResponseSchema,
    response: {
      200: ChatSendResponseSchema,
      400: ValidationErrorSchema,
      401: UnauthorizedErrorSchema,
      409: z.union([AnalystTurnBusyErrorSchema, AnalystDisabledErrorSchema, WorkGcBusyErrorSchema]),
      500: UnexpectedInternalServerErrorSchema,
    },
    ...operatorSessionContract,
  },
} as const satisfies Record<string, OperatorRouteContract>;
import { WorkGcBusyErrorSchema } from './work-gc.js';
