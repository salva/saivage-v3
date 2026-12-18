import { COPILOT_CLIENT_IDENTITY } from './copilot-client-identity.js';
import {
  parseToolCallMessageForModel,
  providerConversationRequiresImages,
  assertProviderItemImageMaterialized,
  LlmRequestError,
  type Candidate,
  type LlmCompleteOptions,
  type LlmCompleteResult,
  type ProviderConversationItem,
  type ProviderConversationProjection,
  type ToolCall,
  type LlmProtocolAdapter,
} from '../contracts/index.js';
import { classifyHttpFailure } from './llm-failure-classifiers.js';
import { extractChatUsage } from './llm-usage.js';
import {
  allowsParallelToolCalls,
  serializeToolsForChat,
  type WireToolDefinitionChat,
} from './tool-definition-serializer.js';

interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}
interface ChatCompletionRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  max_tokens: number;
  stream: false;
  tools?: readonly WireToolDefinitionChat[];
  tool_choice?: 'auto';
  parallel_tool_calls?: boolean;
}
interface ChatCompletionResponse {
  choices: Array<{
    message?: { role?: string; content?: string | null; tool_calls?: ToolCall[] | null };
    finish_reason?: string | null;
  }>;
  usage?: unknown;
}

export const openAIChatAdapter: LlmProtocolAdapter = {
  credentialRequirement: 'standard',
  buildRequestBody: ({ candidate, systemPrompt, providerConversation, options }) =>
    buildOpenAIChatRequest(
      candidate,
      systemPrompt,
      providerConversation,
      options,
    ) as unknown as Record<string, unknown>,
  deriveWire(candidate, transport, body, options) {
    const baseUrl = transport.baseUrl.replace(/\/+$/, '');
    const isCopilot = candidate.provider === 'github-copilot';
    const endpoint =
      isCopilot || /\/v1$/.test(baseUrl)
        ? `${baseUrl}/chat/completions`
        : `${baseUrl}/v1/chat/completions`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Connection: 'close',
    };
    if (isCopilot) Object.assign(headers, COPILOT_CLIENT_IDENTITY);
    if (transport.apiKey) headers.Authorization = `Bearer ${transport.apiKey}`;
    const request = body as unknown as ChatCompletionRequest;
    return {
      endpoint,
      headers,
      transport: 'generic',
      requestParams: {
        ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
        max_tokens: options.max_tokens,
        stream: false,
        offered_tools_count: request.tools?.length ?? 0,
      },
    };
  },
  classifyHttpFailure(candidate, response, bodyText, _body, _options, imageBearing, presentation) {
    return classifyHttpFailure(
      'chat',
      response,
      bodyText,
      { provider: candidate.provider, model: candidate.model, suppressBodyPreview: imageBearing },
      presentation,
    );
  },
  async parseSuccess(candidate, response, _options, consumption) {
    const rawText = await consumption.readText(response);
    let parsed: ChatCompletionResponse;
    try {
      parsed = JSON.parse(rawText) as ChatCompletionResponse;
    } catch {
      throw new LlmRequestError({
        kind: 'parse_error',
        provider: candidate.provider,
        message: 'Failed to parse chat completions response.',
      });
    }
    if (!Array.isArray(parsed?.choices) || !parsed.choices.length)
      throw new LlmRequestError({
        kind: 'parse_error',
        provider: candidate.provider,
        message: 'Chat completions response contains no choices',
      });
    const choice = parsed.choices[0]!;
    const toolCalls = choice?.message?.tool_calls ?? [];
    if (
      !choice?.message ||
      typeof choice.message !== 'object' ||
      Array.isArray(choice.message) ||
      (choice.message.role !== undefined && choice.message.role !== 'assistant') ||
      (choice.message.content != null && typeof choice.message.content !== 'string') ||
      (choice.finish_reason != null && typeof choice.finish_reason !== 'string') ||
      !Array.isArray(toolCalls) ||
      toolCalls.some(
        (call) =>
          call?.type !== 'function' ||
          typeof call.id !== 'string' ||
          typeof call.function?.name !== 'string' ||
          typeof call.function.arguments !== 'string',
      )
    )
      throw new LlmRequestError({
        kind: 'parse_error',
        provider: candidate.provider,
        message: 'Invalid chat completions choice.',
      });
    const usage = extractChatUsage(parsed.usage, candidate.provider);
    const result: LlmCompleteResult = toolCalls.length
      ? { kind: 'tool_calls', tool_calls: toolCalls, usage }
      : { kind: 'message', content: choice.message?.content ?? '', usage };
    return { result, finishReason: choice.finish_reason };
  },
};

function buildOpenAIChatRequest(
  candidate: Candidate,
  systemPrompt: string,
  providerConversation: ProviderConversationProjection,
  opts: LlmCompleteOptions,
): ChatCompletionRequest {
  if (providerConversationRequiresImages(providerConversation))
    throw new Error('Chat image input is unsupported.');
  const messages: ChatMessage[] = [{ role: 'system', content: systemPrompt }];
  for (const m of providerConversation.messages) {
    if (m.kind === 'provider_private') continue;
    assertProviderItemImageMaterialized(m);
    if (m.kind === 'tool_call') {
      // Canonical declarations are contiguous, separated by their result runs.
      const call = parseToolCallMessageForModel(JSON.parse(m.content));
      const member: ToolCall = {
        id: call.id,
        type: 'function',
        function: { name: call.name, arguments: call.arguments },
      };
      const group = messages.at(-1)?.tool_calls;
      if (group) group.push(member);
      else messages.push({ role: 'assistant', content: '', tool_calls: [member] });
    } else if (m.role === 'tool')
      messages.push({ role: 'tool', content: m.content, tool_call_id: m.tool_call_id });
    else messages.push({ role: toChatRole(m.role), content: m.content });
  }
  const body: ChatCompletionRequest = {
    model: candidate.model,
    messages,
    ...(candidate.model === 'gpt-6.1-sol' || candidate.model === 'gpt-6-astra'
      ? {}
      : { temperature: opts.temperature }),
    max_tokens: opts.max_tokens,
    stream: false,
  };
  if (opts.tools.length) {
    body.tools = serializeToolsForChat(opts.tools);
    body.tool_choice = opts.tool_choice;
    body.parallel_tool_calls = allowsParallelToolCalls(opts);
  }
  return body;
}

function toChatRole(role: ProviderConversationItem['role']): ChatMessage['role'] {
  switch (role) {
    case 'system':
      return 'system';
    case 'user':
      return 'user';
    case 'assistant':
      return 'assistant';
    case 'tool':
      return 'tool';
  }
}
