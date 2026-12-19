import { z } from 'zod';
import {
  integerSchema,
  cardIdSchema,
  eventKindValues,
  loggedEventSchema,
} from '../schemas/index.js';
import {
  operatorSessionContract,
  UnauthorizedErrorSchema,
  ValidationErrorSchema,
  UnexpectedInternalServerErrorSchema,
  type OperatorRouteContract,
} from './operator-api-core.js';

export const EventsQuerySchema = z
  .object({
    kind: z.enum(eventKindValues).optional(),
    card_id: cardIdSchema.optional(),
    selection: z.enum(['oldest_page', 'newest_tail']).optional(),
    limit: z
      .string()
      .regex(/^[1-9][0-9]*$/)
      .transform(Number)
      .refine((value) => Number.isSafeInteger(value) && value <= 1000)
      .optional(),
    offset: z
      .string()
      .regex(/^(0|[1-9][0-9]*)$/)
      .transform(Number)
      .refine(Number.isSafeInteger)
      .optional(),
  })
  .strict()
  .refine((query) => query.selection !== 'newest_tail' || (query.offset ?? 0) === 0, {
    path: ['offset'],
    message: 'newest_tail forbids nonzero offset',
  });

export const EventsListResponseSchema = z
  .object({
    events: z.array(loggedEventSchema),
    total: integerSchema.nonnegative(),
  })
  .strict();

export const eventsOperatorApiContracts = {
  'events.list': {
    operationId: 'events.list',
    method: 'GET',
    path: '/api/events',
    query: EventsQuerySchema,
    success: EventsListResponseSchema,
    response: {
      200: EventsListResponseSchema,
      400: ValidationErrorSchema,
      401: UnauthorizedErrorSchema,
      500: UnexpectedInternalServerErrorSchema,
    },
    ...operatorSessionContract,
  },
} as const satisfies Record<string, OperatorRouteContract>;
