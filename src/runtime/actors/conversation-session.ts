import { randomUUID } from 'node:crypto';
import { sha256Hex } from '../../schemas/index.js';
import {
  agentMessageSchema,
  conversationSessionIdentity,
  DURABLE_PRIMARY_CONTENT_POLICY,
  durablePrimaryContentPolicy,
  MODEL_RECOVERY_NOTICE_TEXT,
  STRUCTURAL_ROW_POLICY,
  type AgentMessage,
  type ShowOnceSpans,
  type MessageRole,
  type ConversationSessionId,
  type CardConversationSessionId,
  type ActivationInstructions,
  type ActivationOpenPayload,
} from '../../schemas/index.js';
import type { ValidatedConversation } from '../../contracts/index.js';
import type { ProviderConversationProjection } from '../../contracts/index.js';
import { composeContextProjection } from './context/composition-projector.js';
import type { DirectRefusalReceipt } from './llm-invocation.js';
import { classifyConversationRowPolicy } from './context/row-policy.js';
import type { ContextBlock, PreparedRecordProjection } from '../../contracts/index.js';
import {
  appendConversationBatch,
  type ConversationFileContext,
} from '../../persistence/session-api.js';
import { deterministicRoundId, generateRoundId } from '../../schemas/round-id-server.js';

type UserContextMessageCategory =
  'notification' | 'reviewer_descendant' | 'process_transition' | 'continuation_hook';

export type ProviderVisibleUserContextMessage = Readonly<{
  role: 'user';
  content: string;
  protection?: Readonly<{ compactable: boolean; compaction_key?: string }>;
  show_once?: ShowOnceSpans;
  instruction_origin?: 'workflow_prompt';
}>;

export function appendUserContextMessage(
  conversations: ConversationFileContext,
  sessionId: ConversationSessionId,
  inputId: string,
  category: UserContextMessageCategory,
  ordinal: number,
  userContextMessage: ProviderVisibleUserContextMessage,
): AgentMessage {
  const message = buildUserContextMessage(
    sessionId,
    inputId,
    category,
    ordinal,
    userContextMessage,
  );
  appendConversationBatch(conversations, [message]);
  return message;
}

export function buildUserContextMessage(
  sessionId: ConversationSessionId,
  inputId: string,
  category: UserContextMessageCategory,
  ordinal: number,
  userContextMessage: ProviderVisibleUserContextMessage,
): AgentMessage {
  const content = userContextMessage.content;
  const timestamp = new Date().toISOString();
  const seed = `${sessionId}:user:${inputId}:${category}:${ordinal}:${timestamp}:${content}`;
  return agentMessageSchema.parse({
    id: `${sessionId}:ctxmsg:${sha256Hex(seed).slice(0, 32)}`,
    session_id: sessionId,
    role: 'user',
    kind: 'text',
    content,
    ...(userContextMessage.instruction_origin === undefined
      ? {}
      : { instruction_origin: userContextMessage.instruction_origin }),
    context_policy: {
      ...(userContextMessage.protection
        ? durablePrimaryContentPolicy(userContextMessage.protection)
        : DURABLE_PRIMARY_CONTENT_POLICY),
      ...(userContextMessage.show_once === undefined
        ? {}
        : { show_once: userContextMessage.show_once }),
    },
    round_id: deterministicRoundId('user', seed),
    message_index: 1,
    block_index: 0,
    timestamp,
  });
}

export function appendActivationMarker(
  conversations: ConversationFileContext,
  sessionId: ConversationSessionId,
  payload: {
    event: ActivationOpenPayload['event'];
    agent_name: string;
    card_id: string;
    input_id: string;
    instructions: ActivationOpenPayload['instructions'];
  },
): AgentMessage {
  const timestamp = new Date().toISOString();
  const seed = `${sessionId}:${payload.input_id}:${timestamp}`;
  const message = agentMessageSchema.parse({
    id: `${sessionId}:activation:${sha256Hex(seed).slice(0, 16)}`,
    session_id: sessionId,
    role: 'system',
    kind: 'activity',
    content: JSON.stringify({ ...payload, timestamp }),
    context_policy: STRUCTURAL_ROW_POLICY.activation_boundary,
    round_id: generateRoundId('pre'),
    message_index: 0,
    block_index: 0,
    timestamp,
  });
  appendConversationBatch(conversations, [message]);
  return message;
}

export function buildGlobalAgentIngressRows(
  sessionId: ConversationSessionId,
  inputId: string,
  userContent: string,
  instructions: ActivationInstructions,
): readonly [AgentMessage, AgentMessage] {
  return [
    buildGlobalAgentActivationMarker(sessionId, inputId, instructions),
    buildContextTextMessage(sessionId, 'user', userContent),
  ];
}

function buildGlobalAgentActivationMarker(
  sessionId: ConversationSessionId,
  inputId: string,
  instructions: ActivationInstructions,
): AgentMessage {
  const timestamp = new Date().toISOString();
  return agentMessageSchema.parse({
    id: `${sessionId}:activation:${randomUUID()}`,
    session_id: sessionId,
    role: 'system',
    kind: 'activity',
    context_policy: STRUCTURAL_ROW_POLICY.activation_boundary,
    content: JSON.stringify({
      event: 'activation_open',
      agent_name: conversationSessionIdentity(sessionId).agentName,
      input_id: inputId,
      instructions,
      timestamp,
    }),
    round_id: generateRoundId('pre'),
    message_index: 0,
    block_index: 0,
    timestamp,
  });
}

export function appendRecoveryNotice(
  conversations: ConversationFileContext,
  sessionId: CardConversationSessionId,
  inputId: string,
): AgentMessage {
  const message = agentMessageSchema.parse({
    id: `${inputId}:model-recovered`,
    session_id: sessionId,
    role: 'system',
    kind: 'model_recovered',
    context_policy: STRUCTURAL_ROW_POLICY.model_recovery_notice,
    content: MODEL_RECOVERY_NOTICE_TEXT,
    round_id: deterministicRoundId('pre', inputId),
    message_index: 0,
    block_index: 1,
    timestamp: new Date().toISOString(),
  });
  appendConversationBatch(conversations, [message]);
  return message;
}

export function isExactRecoveryNotice(
  message: AgentMessage,
  sessionId: CardConversationSessionId,
  inputId: string,
): boolean {
  return (
    message.id === `${inputId}:model-recovered` &&
    message.session_id === sessionId &&
    message.role === 'system' &&
    message.kind === 'model_recovered' &&
    message.content === MODEL_RECOVERY_NOTICE_TEXT &&
    message.round_id === deterministicRoundId('pre', inputId) &&
    message.message_index === 0 &&
    message.block_index === 1
  );
}

function buildContextTextMessage(
  sessionId: ConversationSessionId,
  role: Extract<MessageRole, 'user' | 'system'>,
  content: string,
): AgentMessage {
  const timestamp = new Date().toISOString();
  const seed = `${sessionId}:${role}:${timestamp}:${content}`;
  return agentMessageSchema.parse({
    id: `${sessionId}:context:${sha256Hex(seed).slice(0, 32)}`,
    session_id: sessionId,
    role,
    kind: 'text',
    content,
    context_policy: DURABLE_PRIMARY_CONTENT_POLICY,
    round_id: deterministicRoundId(role === 'system' ? 'pre' : 'user', seed),
    message_index: role === 'system' ? 0 : 1,
    block_index: 0,
    timestamp,
  });
}

export function providerConversationProjection(
  conversation: ValidatedConversation,
  preparedDynamicBlocks: readonly ContextBlock[],
  recordProjections: readonly PreparedRecordProjection[] = [],
  directRefusalReceipt?: DirectRefusalReceipt,
): ProviderConversationProjection {
  const genesis = conversation.compactedGenesis;
  const history = conversation.effectiveCompactedHistory;
  return composeContextProjection({
    sourceSessionId: conversation.sourceSessionId,
    effectiveHistory:
      genesis && history
        ? {
            summaryText: history.summaryText,
            historyMessageId: `${genesis.id}:compacted-history`,
            sourceVersion: genesis.sourceVersion,
            coveredThroughMessageId: genesis.coveredThroughMessageId,
            requiredModelFacts: history.requiredModelFacts,
            protectedPrompts: history.protectedPrompts,
          }
        : conversation.inheritedContext,
    latestRestartVersion: conversation.latestRestartVersion,
    directRefusalReceipt,
    dynamicBlocks: preparedDynamicBlocks,
    recordProjections,
    uncoveredRows: conversation.sourceRows,
  });
}

export function isConversationBudgetVisible(message: AgentMessage): boolean {
  return classifyConversationRowPolicy(message).projection.primaryVisible;
}
