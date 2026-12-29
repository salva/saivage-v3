import { z } from 'zod';

import {
  integerSchema,
  cardIdSchema,
  nonRootCardIdSchema,
  agentNameSchema,
  cardStatusValues,
  ConversationSessionIdSchema,
  eventKindValues,
  positiveSafeIntegerSchema,
  recordNameSchema,
  type CardStatus,
  type CardTypeName,
} from '../schemas/index.js';
import { workspaceNavigationTargetSchema } from './workspace-navigation.js';

export const EVENT_QUERY_MAX_LIMIT = 1000;
export const emptyToolInputSchema = z.object({}).strict();

export const DISCOVERY_RESPONSE_MAX_BYTES = 32768;
export const DISCOVERY_RESPONSE_MIN_BYTES = 512;
const toolInteger = integerSchema.meta({ type: 'integer' });
const toolOffset = integerSchema.min(0).meta({ type: 'integer' });
const responseBytesSchema = z
  .number()
  .int()
  .min(DISCOVERY_RESPONSE_MIN_BYTES)
  .max(DISCOVERY_RESPONSE_MAX_BYTES)
  .describe(
    `Exact UTF-8 byte budget for the complete canonical provider-visible ToolResult envelope; minimum ${DISCOVERY_RESPONSE_MIN_BYTES}, maximum ${DISCOVERY_RESPONSE_MAX_BYTES}.`,
  );
const collectionPositionDescription =
  'Stateless continuation position for a byte-packed collection page. Copy the complete page next position; do not use a slice end as a position independently.';
const discoveryCollectionPositionSchema = z
  .object({
    item_index: toolOffset.describe(
      'Zero-based canonical-order item index from the previously emitted next position; omit for the first page.',
    ),
    item_byte_offset: toolOffset.describe(
      'Decoded UTF-8 byte offset copied exactly from the previously emitted page next position; zero starts an item, while a nonzero value must be a valid boundary strictly inside its complete outbound-projected canonical JSON.',
    ),
  })
  .strict()
  .describe(collectionPositionDescription);
const discoveryReadPositionSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('collection'),
      item_index: toolOffset,
      item_byte_offset: toolOffset,
    })
    .strict(),
  z.object({ kind: z.literal('text'), byte_offset: toolOffset }).strict(),
  z
    .object({
      kind: z.literal('lines'),
      start_line: positiveSafeIntegerSchema,
      end_line: positiveSafeIntegerSchema,
      page: discoveryCollectionPositionSchema
        .extend({
          item_index: discoveryCollectionPositionSchema.shape.item_index.safe(),
          item_byte_offset: discoveryCollectionPositionSchema.shape.item_byte_offset.safe(),
        })
        .describe(collectionPositionDescription)
        .optional(),
    })
    .strict(),
]);
const cardSectionSchema = z
  .enum(['summary', 'workflow', 'children', 'records'])
  .describe('Exactly one current-card section per call. Pending delivery context is not readable.');
const cardVersionSectionSchema = z
  .enum(['summary', 'children'])
  .describe(
    "Exactly one card-artifact-owned section per call. The children section is the selected immutable row's complete active_child_order carrier and may include retained tombstoned links. Pending delivery context is not readable.",
  );

const cardTypeEnum = (cardTypeVocabulary: readonly CardTypeName[]) =>
  z.enum(cardTypeVocabulary as [CardTypeName, ...CardTypeName[]]);

export const createAnalystCreateCardInputSchema = (cardTypeVocabulary: readonly CardTypeName[]) =>
  z
    .object({
      type: cardTypeEnum(cardTypeVocabulary).describe(
        `The non-project card type. Allowed values: ${cardTypeVocabulary.join(', ')}.`,
      ),
      parent: cardIdSchema.describe('The exact existing parent card ID for the new child.'),
      title: z.string().describe('A short title.'),
      bootstrap_content: z
        .string()
        .trim()
        .min(1)
        .describe('Non-empty Markdown content for the child type configured bootstrap record.'),
    })
    .strict();
export type AnalystCreateCardInput = z.infer<ReturnType<typeof createAnalystCreateCardInputSchema>>;
export const analystReopenCardInputSchema = z
  .object({ cardId: cardIdSchema.describe('The exact card id to reopen.') })
  .strict();
export const analystCancelCardInputSchema = z
  .object({
    cardId: z.string().describe('The ID of the card to cancel.'),
    reason: z.string().optional().describe('Optional cancellation reason.'),
  })
  .strict();
export const analystDeleteCardInputSchema = z
  .object({ ids: z.array(z.string()).min(1).describe('Card ids to delete.') })
  .strict();

const notificationUrgencySchema = z.enum(['normal', 'urgent']);
export type NotificationUrgency = z.infer<typeof notificationUrgencySchema>;
export const queueNotificationInputSchema = z
  .object({
    card_id: cardIdSchema.describe('The exact card id.'),
    kind: z.string().min(1).describe('A short categorical label.'),
    body: z.string().min(1).describe('The context text to inject.'),
    urgency: notificationUrgencySchema.describe(
      'Normal queues context only; urgent may stop exact active card machinery and resume the recipient workflow after enqueue. Neither guarantees delivery.',
    ),
  })
  .strict();
const readAgentSessionSharedInput = {
  session_id: ConversationSessionIdSchema,
  position: discoveryCollectionPositionSchema.optional(),
  response_bytes: responseBytesSchema.optional(),
};
export const readAgentSessionInputSchema = z.union([
  z
    .object({
      ...readAgentSessionSharedInput,
      section: z.literal('messages').optional(),
      last_n: z.number().int().min(1).max(1000).optional(),
    })
    .strict(),
  z.object({ ...readAgentSessionSharedInput, section: z.literal('context') }).strict(),
  z
    .object({
      ...readAgentSessionSharedInput,
      section: z
        .literal('diagnostics')
        .describe(
          'Readable actual current-segment diagnostic rows; excludes inherited synthesized notices.',
        ),
      last_n: z
        .number()
        .int()
        .min(1)
        .max(1000)
        .optional()
        .describe('Diagnostic tail limit after kind selection; defaults to 50.'),
    })
    .strict(),
  z
    .object({
      ...readAgentSessionSharedInput,
      section: z
        .literal('message')
        .describe('Exact current-visible entry, losslessly paged if necessary.'),
      message_id: z
        .string()
        .min(1)
        .describe('Exact visible message ID, including entries outside the default tail.'),
    })
    .strict(),
]);
export type ReadAgentSessionInput = z.infer<typeof readAgentSessionInputSchema>;
export const readRuntimeEventsInputSchema = z
  .object({
    limit: z.number().int().positive().max(EVENT_QUERY_MAX_LIMIT).optional(),
    kind: z.enum(eventKindValues).optional(),
    position: discoveryCollectionPositionSchema.optional(),
    response_bytes: responseBytesSchema.optional(),
  })
  .strict();
export const readRuntimeErrorsInputSchema = z
  .object({
    limit: z.number().int().positive().max(EVENT_QUERY_MAX_LIMIT).optional(),
    position: discoveryCollectionPositionSchema.optional(),
    response_bytes: responseBytesSchema.optional(),
  })
  .strict();
export const readControlActionsInputSchema = z
  .object({ limit: toolInteger.optional(), since: z.string().optional() })
  .strict();
export const listProcessesInputSchema = z
  .object({
    status: z.string().optional(),
    cardId: z.string().optional(),
    position: discoveryCollectionPositionSchema.optional(),
    response_bytes: responseBytesSchema.optional(),
  })
  .strict();
export const listAgentSessionsInputSchema = z
  .object({
    position: discoveryCollectionPositionSchema.optional(),
    response_bytes: responseBytesSchema.optional(),
  })
  .strict();
export const navigateWorkspaceInputSchema = z
  .object({ target: workspaceNavigationTargetSchema })
  .strict();
export type NavigateWorkspaceInput = z.infer<typeof navigateWorkspaceInputSchema>;

export interface ListCardsInput {
  status?: CardStatus | CardStatus[];
  type?: CardTypeName | CardTypeName[];
  parent?: string;
  position?: z.infer<typeof discoveryCollectionPositionSchema>;
  response_bytes?: number;
}
export const createListCardsInputSchema = (
  cardTypeVocabulary: readonly CardTypeName[],
): z.ZodType<ListCardsInput> =>
  z
    .object({
      status: z.union([z.enum(cardStatusValues), z.array(z.enum(cardStatusValues))]).optional(),
      type: z
        .union([cardTypeEnum(cardTypeVocabulary), z.array(cardTypeEnum(cardTypeVocabulary))])
        .optional(),
      parent: cardIdSchema.optional(),
      position: discoveryCollectionPositionSchema.optional(),
      response_bytes: responseBytesSchema.optional(),
    })
    .strict();
export const getCardInputSchema = z
  .object({
    id: cardIdSchema.describe('The exact card id.'),
    section: cardSectionSchema,
    position: discoveryCollectionPositionSchema.optional(),
    response_bytes: responseBytesSchema.optional(),
  })
  .strict();
export const getTreeInputSchema = z
  .object({
    rootId: cardIdSchema.describe('The exact card id whose subtree is observed.'),
    depth: z
      .number()
      .int()
      .min(1)
      .max(12)
      .default(3)
      .describe('Maximum observed subtree depth below the root.'),
    position: discoveryCollectionPositionSchema.optional(),
    response_bytes: responseBytesSchema.optional(),
  })
  .strict();
export const listCardVersionsInputSchema = z
  .object({
    card_id: cardIdSchema,
    position: discoveryCollectionPositionSchema.optional(),
    response_bytes: responseBytesSchema.optional(),
  })
  .strict();
export const getCardVersionInputSchema = z
  .object({
    card_id: cardIdSchema,
    version: positiveSafeIntegerSchema,
    section: cardVersionSectionSchema,
    position: discoveryCollectionPositionSchema.optional(),
    response_bytes: responseBytesSchema.optional(),
  })
  .strict();
export const diffCardVersionsInputSchema = z
  .object({
    card_id: cardIdSchema,
    from_version: positiveSafeIntegerSchema,
    to_version: positiveSafeIntegerSchema.describe(
      'Exact committed target version; there is no current pivot.',
    ),
    byte_offset: toolOffset.optional(),
    response_bytes: responseBytesSchema.optional(),
  })
  .strict();
export const readRecordVersionInputSchema = z
  .object({
    card_id: cardIdSchema,
    record_name: recordNameSchema.describe('The exact record name.'),
    version: positiveSafeIntegerSchema.describe(
      "The exact accepted document version N from the immutable record URL's v=N; not a draft or head/mutation revision.",
    ),
    byte_offset: toolOffset.optional(),
    response_bytes: responseBytesSchema.optional(),
  })
  .strict();

export const resolveWorkspaceUrlInputSchema = z.object({ url: z.string() }).strict();

export const readWorkspaceInputSchema = z
  .object({
    path: z.string(),
    position: discoveryReadPositionSchema.optional(),
    read_mode: z.enum(['auto', 'text']).optional(),
    metadata_only: z.boolean().optional(),
    response_bytes: responseBytesSchema.optional(),
  })
  .strict();
export const writeWorkspaceInputSchema = z
  .object({ path: z.string(), content: z.string() })
  .strict();
const searchMaxResultsSchema = z
  .number()
  .int()
  .min(1)
  .max(1000)
  .describe(
    'Maximum candidate items considered for this response; minimum 1, maximum 1000, default 200.',
  );
export const globWorkspaceInputSchema = z
  .object({
    directory: z.string(),
    pattern: z.string(),
    max_results: searchMaxResultsSchema.default(200),
    position: discoveryCollectionPositionSchema.prefault({ item_index: 0, item_byte_offset: 0 }),
    response_bytes: responseBytesSchema.default(DISCOVERY_RESPONSE_MAX_BYTES),
  })
  .strict();
export const grepWorkspaceInputSchema = z
  .object({
    pattern: z.string(),
    path: z.string().optional(),
    include: z.string().optional(),
    max_results: searchMaxResultsSchema.default(200),
    position: discoveryCollectionPositionSchema.prefault({ item_index: 0, item_byte_offset: 0 }),
    response_bytes: responseBytesSchema.default(DISCOVERY_RESPONSE_MAX_BYTES),
  })
  .strict();
export const editWorkspaceInputSchema = z
  .object({
    path: z.string(),
    old_string: z.string().min(1),
    new_string: z.string(),
    replace_all: z.boolean().optional(),
  })
  .strict();
export const applyPatchInputSchema = z.object({ patch: z.string() }).strict();

export const runCommandInputSchema = z
  .object({
    command: z.string().min(1),
    cwd: z.string().optional(),
    timeout_ms: toolInteger.optional(),
    wait: z.boolean().optional(),
  })
  .strict();
export const waitProcessInputSchema = z
  .object({ process_id: z.string().min(1), timeout_ms: toolInteger.optional() })
  .strict();
export const killProcessInputSchema = z.object({ process_id: z.string().min(1) }).strict();
export const websearchInputSchema = z
  .object({ query: z.string(), max_results: toolInteger.optional() })
  .strict();
export const skillInputSchema = z.object({ name: z.string().optional() }).strict();

export function createPlannerCreateCardInputSchema(childCreationTypes: ReadonlySet<CardTypeName>) {
  if (childCreationTypes.size === 0)
    throw new Error('Planner create_card requires a permitted child type.');
  return z
    .object({
      type: cardTypeEnum([...childCreationTypes]),
      title: z.string().regex(/\S/),
      bootstrap_content: z.string().trim().min(1),
    })
    .strict();
}
export const plannerEditCardInputSchema = z
  .object({
    card_id: cardIdSchema,
    title: z.string().regex(/\S/),
  })
  .strict();
export const plannerCancelCardInputSchema = z
  .object({ card_id: cardIdSchema, reason: z.string().optional() })
  .strict();
export const plannerReopenCardInputSchema = z
  .object({
    card_id: cardIdSchema.describe('The exact done or failed direct-child card ID to reopen.'),
  })
  .strict();
export const restartChildConversationInputSchema = z
  .object({
    card_id: nonRootCardIdSchema.describe(
      'Exact ID of one immediate child in BACKLOG, CHANGED, BLOCKED, STOPPED, DONE or FAILED.',
    ),
    agent_name: agentNameSchema.describe(
      'Exact workflow agent name on that child, including hyphens. Required even for a single agent. Supply the name, not a session ID, node or model route.',
    ),
  })
  .strict();
