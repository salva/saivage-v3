import {
  parsePrivateContent,
  assertProviderItemImageMaterialized,
  type ImageDescriptor,
  parseToolCallMessageForModel,
  type ProviderConversationProjection,
} from '../contracts/index.js';
import {
  OMITTED_WORKSPACE_URL_ARGUMENTS_JSON,
  projectWorkspaceUrlArgumentsForModel,
} from '../redaction/index.js';
import { openAIContentParts, openAIToolResultOutput } from './openai-content-serializer.js';

type ResponsesInputItem = Record<string, unknown>;

// Exact replay cannot rely on JSON.parse alone: duplicate keys hide earlier wire values.
const jsonWhitespace = String.raw`[ \t\r\n]*`;
const jsonString = String.raw`"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"`;
const singleStringMember = new RegExp(
  String.raw`^${jsonWhitespace}\{${jsonWhitespace}${jsonString}${jsonWhitespace}:${jsonWhitespace}${jsonString}${jsonWhitespace}\}${jsonWhitespace}(?![\s\S])`,
);

export function responsesInputFromProviderConversation(
  providerConversation: ProviderConversationProjection,
  targetProducerAccountId: string,
  onImageEmitted?: (descriptor: ImageDescriptor) => void,
): ResponsesInputItem[] {
  const input: ResponsesInputItem[] = [];
  const privateByProjection = new Map<string, ReturnType<typeof parsePrivateContent>>();
  for (const message of providerConversation.messages) {
    if (message.kind === 'synthetic_context') continue;
    if (message.kind === 'provider_private') {
      const row = parsePrivateContent(message);
      for (const id of row.projection_message_ids) privateByProjection.set(id, row);
    }
  }
  for (const message of providerConversation.messages) {
    assertProviderItemImageMaterialized(message);
    if (message.kind === 'synthetic_context') {
      const item = textInput(message.role, message.content);
      if (message.contentBlocks)
        (item.content as unknown[]).push(
          ...openAIContentParts(message.contentBlocks, onImageEmitted),
        );
      input.push(item);
      continue;
    }
    if (message.kind === 'provider_private') continue;
    if (message.provider_projection?.kind === 'openai_responses') {
      const row = privateByProjection.get(message.id);
      if (!row)
        throw new Error(
          `Responses projection '${message.id}' is missing private row '${message.provider_projection.private_message_id}'.`,
        );
      if (message.id !== row.projection_message_ids[0]) continue;
      for (const item of row.output) {
        if (
          row.producer_account_id !== targetProducerAccountId &&
          item !== null &&
          typeof item === 'object' &&
          (item as { type?: unknown }).type === 'reasoning' &&
          Object.hasOwn(item, 'encrypted_content')
        )
          continue;
        const native = item as ResponsesInputItem;
        if (
          native?.type === 'function_call' &&
          native.name === 'resolve_workspace_url' &&
          (typeof native.arguments !== 'string' ||
            !singleStringMember.test(native.arguments) ||
            projectWorkspaceUrlArgumentsForModel(native.arguments) ===
              OMITTED_WORKSPACE_URL_ARGUMENTS_JSON)
        )
          input.push({ ...native, arguments: OMITTED_WORKSPACE_URL_ARGUMENTS_JSON });
        else input.push(native);
      }
      continue;
    }
    if (message.kind === 'tool_result') {
      input.push({
        type: 'function_call_output',
        call_id: message.tool_call_id,
        output: openAIToolResultOutput(message, onImageEmitted),
      });
      continue;
    }
    if (message.kind === 'tool_call') {
      const call = parseToolCallMessageForModel(JSON.parse(message.content));
      input.push({
        type: 'function_call',
        call_id: call.id,
        name: call.name,
        arguments: call.arguments,
      });
      continue;
    }
    if (
      message.kind === 'text' ||
      message.kind === 'model_repair' ||
      message.kind === 'record_prompt'
    ) {
      if (message.role === 'tool')
        throw new Error(`Responses text row '${message.id}' cannot use the tool role.`);
      input.push(textInput(message.role, message.content));
      continue;
    }
    throw new Error(`Unsupported Responses replay row kind '${message.kind}' for '${message.id}'.`);
  }
  return input;
}

function textInput(role: 'system' | 'user' | 'assistant', content: string): ResponsesInputItem {
  return {
    role,
    content: [{ type: role === 'assistant' ? 'output_text' : 'input_text', text: content }],
  };
}
