import {
  LlmRequestError,
  type LlmCompleteResult,
  type OpenAIResponsesPrivateContext,
  type ProviderOutcomePresentation,
  type ToolCall,
} from '../contracts/index.js';
import { classifyDirectProviderFailure } from './llm-failure-classifiers.js';
import { extractResponsesUsage } from './llm-usage.js';
import {
  providerCodePresentation,
  providerOutcomePresentation,
} from './provider-outcome-presentation.js';

interface ParsedOpenAIResponsesCompletion {
  result: LlmCompleteResult;
  privateContext: OpenAIResponsesPrivateContext;
  nativeOutputText: string;
  assistantOutputIds: string[];
  responseStatus: string;
}

interface ParserContext {
  provider: string;
  producerAccountId: string;
  model: string;
  sourceInputId: string;
  responseStatus: number;
  suppressBodyPreview?: boolean;
}

const KNOWN_STATUSES = new Set([
  'completed',
  'incomplete',
  'failed',
  'cancelled',
  'queued',
  'in_progress',
]);

export function parseOpenAIResponsesJson(
  text: string,
  ctx: ParserContext,
  presentation: ProviderOutcomePresentation = providerOutcomePresentation(),
): ParsedOpenAIResponsesCompletion {
  let response: Record<string, unknown>;
  try {
    response = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new LlmRequestError({
      kind: 'parse_error',
      provider: ctx.provider,
      message: 'Failed to parse OpenAI Responses payload.',
      bodyPreview: ctx.suppressBodyPreview ? '' : presentation.json(text).slice(0, 500),
    });
  }
  return parseOpenAIResponsesObject(
    response,
    ctx,
    ctx.suppressBodyPreview ? '' : text,
    presentation,
  );
}

function parseOpenAIResponsesObject(
  response: Record<string, unknown>,
  ctx: ParserContext,
  providerResponse: string,
  presentation: ProviderOutcomePresentation,
): ParsedOpenAIResponsesCompletion {
  const status = response.status;
  if (typeof status !== 'string' || !KNOWN_STATUSES.has(status))
    throw new LlmRequestError({
      kind: 'parse_error',
      provider: ctx.provider,
      message: 'OpenAI Responses payload has missing or unknown status.',
      bodyPreview: providerResponse ? presentation.json(providerResponse).slice(0, 500) : '',
    });
  if (status !== 'completed')
    throw nonCompletedFailure(response, ctx, status, providerResponse, presentation);
  const output = response.output;
  if (!Array.isArray(output))
    throw new LlmRequestError({
      kind: 'parse_error',
      provider: ctx.provider,
      message: 'OpenAI Responses completed payload is missing output array.',
      bodyPreview: providerResponse ? presentation.json(providerResponse).slice(0, 500) : '',
    });

  const toolCalls: ToolCall[] = [];
  const textParts: string[] = [];
  const assistantOutputIds: string[] = [];
  for (const item of output) {
    if (
      item !== null &&
      typeof item === 'object' &&
      typeof (item as { id?: unknown }).id === 'string'
    )
      assistantOutputIds.push((item as { id: string }).id);
    if (isFunctionCall(item)) {
      toolCalls.push({
        id: item.call_id,
        type: 'function',
        function: { name: item.name, arguments: item.arguments },
      });
      continue;
    }
    collectOutputText(item, textParts);
  }
  const usage = extractResponsesUsage(response.usage, ctx.provider);
  const nativeOutputText = textParts.join('');
  const result: LlmCompleteResult =
    toolCalls.length > 0
      ? { kind: 'tool_calls', tool_calls: toolCalls, usage }
      : { kind: 'message', content: nativeOutputText, usage };
  return {
    result,
    nativeOutputText,
    privateContext: {
      kind: 'openai_responses',
      producer_account_id: ctx.producerAccountId,
      source_input_id: ctx.sourceInputId,
      provider: ctx.provider,
      model: ctx.model,
      output,
    },
    assistantOutputIds,
    responseStatus: status,
  };
}

function nonCompletedFailure(
  response: Record<string, unknown>,
  ctx: ParserContext,
  status: string,
  providerResponse: string,
  presentation: ProviderOutcomePresentation,
): LlmRequestError {
  const publicBody = providerResponse ? presentation.json(providerResponse) : '';
  if (status === 'incomplete') {
    const reason = incompleteReason(response);
    if (ctx.responseStatus === 200 && reason === 'max_output_tokens')
      return new LlmRequestError({
        kind: 'output_token_limit_exceeded',
        provider: ctx.provider,
        status: ctx.responseStatus,
        message: 'OpenAI Responses exceeded max_output_tokens.',
      });
    return new LlmRequestError({
      kind: 'provider_protocol_error',
      provider: ctx.provider,
      status: ctx.responseStatus,
      message: presentation.omitIfMatched(
        `OpenAI Responses returned incomplete status${reason && !ctx.suppressBodyPreview ? ` (${presentation.text(reason)})` : ''}.`,
      ),
      bodyPreview: publicBody.slice(0, 500),
    });
  }
  if (status === 'cancelled')
    return new LlmRequestError({
      kind: 'server_transient',
      provider: ctx.provider,
      status: ctx.responseStatus,
      message: 'OpenAI Responses provider cancelled response before completion',
    });
  if (status === 'failed') {
    const error = objectField(response, 'error');
    const diagnostics =
      typeof error?.code === 'string'
        ? providerCodePresentation(error.code, presentation)
        : undefined;
    const message = ctx.suppressBodyPreview
      ? 'OpenAI Responses provider failed response before completion.'
      : providerErrorMessage(error, presentation);
    const classified = classifyDirectProviderFailure({
      provider: ctx.provider,
      source: {
        kind: 'opened_response_terminal',
        responseStatus: ctx.responseStatus,
        embeddedStatus: undefined,
      },
      error: ctx.responseStatus === 200 ? error : undefined,
      allowedContextParams: ['input'],
      message,
      providerResponse,
      publicResponseOverride: publicBody === providerResponse ? null : publicBody,
    });
    if (classified)
      return new LlmRequestError(
        { ...classified, message: presentation.omitIfMatched(classified.message) },
        diagnostics,
      );
    return new LlmRequestError(
      {
        kind: 'server_transient',
        provider: ctx.provider,
        status: ctx.responseStatus,
        message,
      },
      diagnostics,
    );
  }
  return new LlmRequestError({
    kind: 'provider_protocol_error',
    provider: ctx.provider,
    status: ctx.responseStatus,
    message: `OpenAI Responses terminal parser received nonterminal status '${status}'.`,
    bodyPreview: publicBody.slice(0, 500),
  });
}

function incompleteReason(response: Record<string, unknown>): string | undefined {
  const details = response.incomplete_details;
  return details !== null &&
    typeof details === 'object' &&
    typeof (details as { reason?: unknown }).reason === 'string'
    ? (details as { reason: string }).reason
    : undefined;
}

function providerErrorMessage(
  error: Record<string, unknown> | undefined,
  presentation: ProviderOutcomePresentation,
): string {
  const prefix = 'OpenAI Responses provider failed response before completion';
  const message = error?.message;
  return presentation.omitIfMatched(
    typeof message === 'string' && message.length > 0
      ? `${prefix}: ${presentation.text(message)}`
      : prefix,
  );
}

function isFunctionCall(
  item: unknown,
): item is { type: 'function_call'; call_id: string; name: string; arguments: string } {
  return (
    item !== null &&
    typeof item === 'object' &&
    (item as { type?: unknown }).type === 'function_call' &&
    typeof (item as { call_id?: unknown }).call_id === 'string' &&
    typeof (item as { name?: unknown }).name === 'string' &&
    typeof (item as { arguments?: unknown }).arguments === 'string'
  );
}

function collectOutputText(item: unknown, textParts: string[]): void {
  if (item === null || typeof item !== 'object') return;
  const typed = item as { type?: unknown; content?: unknown; text?: unknown };
  if (typed.type === 'output_text' && typeof typed.text === 'string') textParts.push(typed.text);
  if (Array.isArray(typed.content)) {
    for (const content of typed.content) {
      if (
        content !== null &&
        typeof content === 'object' &&
        (content as { type?: unknown }).type === 'output_text' &&
        typeof (content as { text?: unknown }).text === 'string'
      )
        textParts.push((content as { text: string }).text);
    }
  }
}

function objectField(
  value: Record<string, unknown>,
  key: string,
): Record<string, unknown> | undefined {
  const field = value[key];
  return field !== null && typeof field === 'object' && !Array.isArray(field)
    ? (field as Record<string, unknown>)
    : undefined;
}
