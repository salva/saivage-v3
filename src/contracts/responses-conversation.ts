import { z } from 'zod';
import {
  loggedToolCallIdentity,
  MAX_TOOL_BATCH_SIZE,
  type AgentMessage,
  type ConversationSessionId,
} from '../schemas/index.js';
import { parseToolCallMessageForModel } from './persisted-tool-call.js';

const privateContent = z
  .object({
    transport: z.literal('openai-responses'),
    producer_account_id: z.string().regex(/^[0-9a-f]{64}$/),
    source_input_id: z.string().min(1),
    projection_message_ids: z.array(z.string().min(1)).min(1).max(MAX_TOOL_BATCH_SIZE),
    provider: z.string().min(1),
    model: z.string().min(1),
    output: z.array(z.unknown()),
  })
  .strict();

export function parsePrivateContent(message: AgentMessage): z.infer<typeof privateContent> {
  if (message.kind !== 'provider_private')
    throw new Error(`Message '${message.id}' is not a provider_private row.`);
  const parsed = privateContent.safeParse(JSON.parse(message.content));
  if (!parsed.success) {
    if (parsed.error.issues.some((issue) => issue.path[0] === 'producer_account_id'))
      throw new Error(
        `Provider private row '${message.id}' has invalid producer account identity.`,
      );
    throw new Error(`Provider private row '${message.id}' is malformed.`);
  }
  return parsed.data;
}

export function validateResponsesPairs(
  sourceSessionId: ConversationSessionId,
  messages: readonly AgentMessage[],
): void {
  const inputs = new Set<string>();
  const privateIds = new Set<string>();
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index]!;
    if (message.session_id !== sourceSessionId)
      throw new Error(`Responses projection row '${message.id}' belongs to another session.`);
    if (message.provider_projection)
      throw new Error(
        `Responses visible projection '${message.id}' is duplicated or missing private row.`,
      );
    if (message.kind !== 'provider_private') continue;
    const { source_input_id, projection_message_ids, output } = parsePrivateContent(message);
    if (
      inputs.has(source_input_id) ||
      privateIds.has(message.id) ||
      new Set(projection_message_ids).size !== projection_message_ids.length
    )
      throw new Error('Responses private input or projection is duplicated.');
    inputs.add(source_input_id);
    privateIds.add(message.id);
    const functions = output.filter(
      (item): item is Record<string, unknown> =>
        typeof item === 'object' &&
        item !== null &&
        'type' in item &&
        item.type === 'function_call',
    );
    const size = functions.length || 1;
    if (projection_message_ids.length !== size || message.role !== 'system')
      throw new Error('Responses private row has mismatched projection size or role.');
    for (const [position, id] of projection_message_ids.entries()) {
      const visible = messages[++index];
      if (visible?.kind === 'provider_private')
        throw new Error('Responses private row is duplicated.');
      if (!visible || visible.id !== id)
        throw new Error('Responses projection is missing or not referenced in order.');
      const marker = visible.provider_projection;
      if (
        visible.session_id !== sourceSessionId ||
        visible.role !== 'assistant' ||
        marker?.kind !== 'openai_responses' ||
        marker.private_message_id !== message.id ||
        marker.source_input_id !== source_input_id
      )
        throw new Error('Responses projection has mismatched session, role or source identity.');
      if (!functions.length) {
        if (visible.kind !== 'text' || marker.projection_kind !== 'assistant_message')
          throw new Error('Responses private output requires one assistant text projection.');
        continue;
      }
      if (
        marker.projection_kind !== 'assistant_tool_call' ||
        loggedToolCallIdentity(visible)?.source_input_id !== source_input_id ||
        visible.context_policy.kind !== 'tool_call' ||
        visible.context_policy.batch_size !== size ||
        visible.block_index !== position
      )
        throw new Error('Responses private output has mismatched tool declaration.');
      const call = parseToolCallMessageForModel(JSON.parse(visible.content));
      const native = functions[position]!;
      if (
        native.call_id !== call.id ||
        native.name !== call.name ||
        native.arguments !== call.arguments ||
        (native.status !== undefined && native.status !== 'completed')
      )
        throw new Error('Responses private function item does not match the visible call.');
    }
  }
}
