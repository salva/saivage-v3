import { nativeCode, nativeCauseCode } from './llm-native-error.js';
import {
  LlmRequestError,
  PublicationOutcomeUnknownError,
  throwIfPublicationOutcomeUnknown,
  type LlmCompleteResult,
  type LlmUsage,
  type ToolCall,
  type OutboundBodyDisposition,
  type ProviderOutcomePresentation,
} from '../contracts/index.js';
import { extractResponsesUsage } from './llm-usage.js';
import {
  providerCodePresentation,
  providerOutcomePresentation,
} from './provider-outcome-presentation.js';
import {
  classifyDirectProviderFailure,
  parseFiniteRetryAfterMs,
} from './llm-failure-classifiers.js';
import { IncrementalSseReader, SSE_DONE, type SseOutput } from './llm-sse.js';

type CodexCall = {
  id: string;
  itemId?: string;
  index?: number;
  name: unknown;
  args?: string;
  final?: ToolCall;
};

function invalidCall(): never {
  throw codexParseError('Invalid or ambiguous OpenAI Codex function call.');
}

export class CodexCalls {
  readonly #aliases = new Map<string, CodexCall>();
  readonly #calls: CodexCall[] = [];
  readonly #otherIds = new Set<string>();
  readonly #otherIndices = new Set<number>();

  otherItem(item: Record<string, unknown>, index: unknown): void {
    if (typeof item.id === 'string') this.#otherIds.add(item.id);
    if (typeof index === 'number') this.#otherIndices.add(index);
  }

  consume(event: Record<string, unknown>, item?: Record<string, unknown>): void {
    const source = item ?? event;
    const id = realCodexIdentity(source, item ? 'id' : 'item_id');
    const itemId = source[item ? 'id' : 'item_id'];
    if (itemId !== undefined && (typeof itemId !== 'string' || !itemId)) invalidCall();
    const added = event.type === 'response.output_item.added';
    const delta = event.type === 'response.function_call_arguments.delta';
    const index = event.output_index;
    if (
      index !== undefined &&
      (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0)
    )
      invalidCall();
    let call = this.#aliases.get(id);
    if (call) {
      if (
        added ||
        (source.call_id !== undefined && call.id !== id) ||
        (itemId !== undefined && itemId !== call.itemId && call.itemId !== undefined) ||
        (itemId !== undefined && this.#aliases.has(itemId) && this.#aliases.get(itemId) !== call) ||
        (index !== undefined && call.index !== undefined && index !== call.index)
      )
        invalidCall();
    } else {
      if (!item)
        throw codexParseError(
          delta
            ? 'OpenAI Codex argument delta targets an unknown function call.'
            : 'OpenAI Codex completed arguments target an unknown function call.',
        );
      if (itemId !== undefined && this.#aliases.has(itemId)) invalidCall();
      call = { id, name: source.name };
      this.#calls.push(call);
      this.#aliases.set(id, call);
    }
    if (itemId !== undefined) {
      call.itemId = itemId;
      this.#aliases.set(itemId, call);
    }
    if (index !== undefined) call.index = index;
    const args = source.arguments;
    if (args !== undefined && typeof args !== 'string') invalidCall();
    if (added) {
      call.args = args;
      return;
    }
    if (delta) {
      if (call.final || typeof event.delta !== 'string') invalidCall();
      call.args = (call.args ?? '') + event.delta;
      return;
    }
    if (source.status !== undefined && source.status !== 'completed') invalidCall();
    const name = source.name ?? call.name;
    if (typeof name !== 'string' || !name)
      throw codexParseError('OpenAI Codex finalized function name must be a nonempty string.');
    const finalArgs = args ?? call.args;
    if (finalArgs === undefined || (call.final && (name !== call.name || finalArgs !== call.args)))
      invalidCall();
    call.name = name;
    call.args = finalArgs;
    call.final = { id: call.id, type: 'function', function: { name, arguments: finalArgs } };
  }

  complete(output: unknown): ToolCall[] {
    if (this.#calls.some((call) => call.index !== undefined)) {
      const indices = new Set(this.#calls.map((call) => call.index));
      if (indices.has(undefined) || indices.size !== this.#calls.length) invalidCall();
      this.#calls.sort((a, b) => a.index! - b.index!);
    }
    const calls = this.#calls.map((call) => call.final ?? invalidCall());
    if (output !== undefined) {
      if (!Array.isArray(output)) invalidCall();
      let n = 0;
      for (const [index, item] of output.entries()) {
        if (item?.type !== 'function_call') {
          if (item) this.otherItem(item, index);
          continue;
        }
        const call = this.#calls[n++];
        if (
          !call ||
          (call.index !== undefined && call.index !== index) ||
          this.#aliases.get(realCodexIdentity(item, 'id')) !== call
        )
          invalidCall();
        this.consume({ type: 'response.output_item.done' }, item);
      }
      if (n !== calls.length) invalidCall();
    }
    for (const id of this.#otherIds) if (this.#aliases.has(id)) invalidCall();
    for (const call of this.#calls)
      if (call.index !== undefined && this.#otherIndices.has(call.index)) invalidCall();
    return calls;
  }
}

export async function readOpenAICodexStream(
  body: ReadableStream<Uint8Array>,
  responseStatus: number,
  signal?: AbortSignal,
  onData: () => void = () => {},
  suppressBodyPreview = false,
  onBodyDisposition: (value: OutboundBodyDisposition) => void = () => {},
  presentation: ProviderOutcomePresentation = providerOutcomePresentation(),
  hasAuthChallenge = false,
): Promise<LlmCompleteResult> {
  const reader = body.getReader();
  onBodyDisposition('incomplete');
  let naturalEOF = false;
  let reading = false;
  let publicationUnknown = false;
  const sse = new IncrementalSseReader();
  let message: string | undefined;
  let usage: LlmUsage | undefined;
  const setUsage = (value: LlmUsage | undefined): void => {
    usage = value;
  };
  const calls = new CodexCalls();
  const toolCalls: ToolCall[] = [];
  const setMessage = (content: string): void => {
    message = content;
  };

  try {
    for (;;) {
      reading = true;
      const chunk = await reader.read();
      reading = false;
      const { done, value } = chunk;
      if (done) {
        naturalEOF = true;
        onBodyDisposition('consumed');
        if (
          consumeCodexEvents(
            sse.finish(),
            responseStatus,
            calls,
            toolCalls,
            setMessage,
            setUsage,
            onData,
            suppressBodyPreview,
            presentation,
            hasAuthChallenge,
          )
        ) {
          return completedCodexResult(toolCalls, message, usage);
        }
        throw codexParseError('OpenAI Codex stream truncated before response.completed.');
      }
      if (
        consumeCodexEvents(
          sse.push(value),
          responseStatus,
          calls,
          toolCalls,
          setMessage,
          setUsage,
          onData,
          suppressBodyPreview,
          presentation,
          hasAuthChallenge,
        )
      ) {
        onBodyDisposition('cancelled_by_policy');
        return completedCodexResult(toolCalls, message, usage);
      }
    }
  } catch (err) {
    publicationUnknown = err instanceof PublicationOutcomeUnknownError;
    throwIfPublicationOutcomeUnknown(err);
    if (
      (signal?.aborted && err === signal.reason) ||
      ((err instanceof Error || err instanceof DOMException) && err.name === 'AbortError')
    )
      throw err;
    if (err instanceof LlmRequestError) throw err;
    if (reading) {
      const code = bodyReadCode(nativeCode(err)) ?? bodyReadCode(nativeCauseCode(err));
      throw new LlmRequestError({
        kind: 'body_read_error',
        provider: 'openai-codex',
        status: responseStatus,
        message: code
          ? `OpenAI Codex response body read interrupted. (${code})`
          : 'OpenAI Codex response body read interrupted.',
      });
    }
    throw codexParseError('Malformed OpenAI Codex stream.');
  } finally {
    if (!publicationUnknown) {
      // Cancellation may never settle; cleanup must not replace the known result or failure.
      if (!naturalEOF) void reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
}

function bodyReadCode(value: unknown): string | undefined {
  switch (value) {
    case 'UND_ERR_SOCKET':
    case 'UND_ERR_BODY_TIMEOUT':
    case 'ECONNRESET':
    case 'ETIMEDOUT':
    case 'EPIPE':
      return value;
    default:
      return undefined;
  }
}

function codexParseError(message: string): LlmRequestError {
  return new LlmRequestError({ kind: 'parse_error', provider: 'openai-codex', message });
}

function completedCodexResult(
  toolCalls: ToolCall[],
  message: string | undefined,
  usage: LlmUsage | undefined,
): LlmCompleteResult {
  const metadata = usage === undefined ? {} : { usage };
  if (toolCalls.length > 0) return { kind: 'tool_calls', tool_calls: toolCalls, ...metadata };
  if (message !== undefined) return { kind: 'message', content: message, ...metadata };
  throw codexParseError(
    'OpenAI Codex response completed without a finalized tool call or completed assistant message.',
  );
}

function consumeCodexEvents(
  outputs: SseOutput[],
  responseStatus: number,
  calls: CodexCalls,
  toolCalls: ToolCall[],
  setMessage: (content: string) => void,
  setUsage: (usage: LlmUsage | undefined) => void,
  onData: () => void,
  suppressBodyPreview: boolean,
  presentation: ProviderOutcomePresentation,
  hasAuthChallenge: boolean,
): boolean {
  for (const output of outputs) {
    onData();
    if (output === SSE_DONE)
      throw codexParseError('OpenAI Codex stream ended before response.completed.');
    if (
      handleOpenAICodexEvent(
        output.dataText,
        responseStatus,
        calls,
        toolCalls,
        setMessage,
        setUsage,
        suppressBodyPreview,
        presentation,
        hasAuthChallenge,
      )
    )
      return true;
  }
  return false;
}

export function handleOpenAICodexEvent(
  dataText: string,
  responseStatus: number,
  calls: CodexCalls,
  toolCalls: ToolCall[],
  setMessage: (content: string) => void,
  setUsage: (usage: LlmUsage | undefined) => void,
  suppressBodyPreview = false,
  presentation: ProviderOutcomePresentation = providerOutcomePresentation(),
  hasAuthChallenge = false,
): boolean {
  let event: Record<string, unknown>;
  try {
    event = JSON.parse(dataText) as Record<string, unknown>;
  } catch (error) {
    if (error instanceof SyntaxError)
      throw codexParseError('Invalid JSON payload in OpenAI Codex stream.');
    throw error;
  }

  const type = event['type'];
  if (type === 'response.output_text.delta') {
    if (typeof event['delta'] !== 'string')
      throw codexParseError('OpenAI Codex output text delta must be a string.');
  } else if (type === 'response.output_item.added' || type === 'response.output_item.done') {
    const item = directObject(event['item']);
    if (!item) throw codexParseError('OpenAI Codex completed output item must be an object.');
    if (item['type'] === 'function_call') {
      calls.consume(event, item);
    } else {
      calls.otherItem(item, event.output_index);
      if (type === 'response.output_item.done' && item['type'] === 'message')
        setMessage(completedCodexMessageContent(item));
    }
  } else if (
    type === 'response.function_call_arguments.delta' ||
    type === 'response.function_call_arguments.done'
  ) {
    calls.consume(event);
  } else if (type === 'response.incomplete') {
    throw codexParseError('Incomplete OpenAI Codex response.');
  } else if (type === 'response.failed') {
    throw createCodexStreamError(
      'OpenAI Codex response failed',
      event,
      responseStatus,
      dataText,
      suppressBodyPreview,
      presentation,
      hasAuthChallenge,
    );
  } else if (type === 'error') {
    throw createCodexStreamError(
      'OpenAI Codex stream error',
      event,
      responseStatus,
      dataText,
      suppressBodyPreview,
      presentation,
      hasAuthChallenge,
    );
  } else if (type === 'response.completed') {
    const response = directObject(event['response']);
    if (!response || typeof response['id'] !== 'string') {
      throw codexParseError(
        'OpenAI Codex response.completed must carry an object response with a string id.',
      );
    }
    if (response.status !== undefined && response.status !== 'completed')
      throw codexParseError('Contradictory OpenAI Codex completion status.');
    toolCalls.push(...calls.complete(response.output));
    setUsage(extractResponsesUsage(response['usage'], 'openai-codex'));
    return true;
  }
  return false;
}

function realCodexIdentity(value: Record<string, unknown>, fallbackKey: 'id' | 'item_id'): string {
  const selected = value['call_id'] === undefined ? value[fallbackKey] : value['call_id'];
  if (typeof selected !== 'string' || selected.length === 0)
    throw codexParseError('OpenAI Codex function call must carry a nonempty real identity.');
  return selected;
}

function completedCodexMessageContent(item: Record<string, unknown>): string {
  if (item['role'] !== 'assistant')
    throw codexParseError('OpenAI Codex completed message role must be assistant.');
  const content = item['content'];
  if (!Array.isArray(content))
    throw codexParseError('OpenAI Codex completed message content must be an array.');
  let message = '';
  for (const part of content) {
    if (!part || typeof part !== 'object') continue;
    const typedPart = part as Record<string, unknown>;
    if (typedPart['type'] !== 'output_text') continue;
    if (typeof typedPart['text'] !== 'string')
      throw codexParseError('OpenAI Codex completed output text must be a string.');
    message += typedPart['text'];
  }
  return message;
}

function createCodexStreamError(
  prefix: string,
  payload: Record<string, unknown>,
  responseStatus: number,
  providerResponse: string,
  suppressBodyPreview: boolean,
  presentation: ProviderOutcomePresentation,
  hasAuthChallenge: boolean,
): LlmRequestError {
  const direct = codexDirectError(payload);
  const error = direct ?? payload;
  const code = typeof error['code'] === 'string' ? error['code'] : '';
  const exactBody = suppressBodyPreview ? '' : providerResponse;
  const rawMessage = error['message'] ?? payload['message'];
  const imageMessage = `${prefix} (provider diagnostics omitted for image input).`;
  const message = () => {
    if (suppressBodyPreview) return imageMessage;
    const displayedCode = presentation.text(code);
    const codePrefix = displayedCode ? `${displayedCode}: ` : '';
    const displayedMessage =
      rawMessage !== undefined
        ? presentation.text(String(rawMessage))
        : exactBody
          ? presentation.json(exactBody)
          : '';
    return presentation.omitIfMatched(`${prefix}: ${codePrefix}${displayedMessage}`);
  };
  const refusalMessage = () => {
    if (suppressBodyPreview) return imageMessage;
    const directMessage =
      typeof error['message'] === 'string' ? error['message'] : payload['message'];
    const parts = [prefix, presentation.text(code)];
    if (typeof directMessage === 'string') parts.push(presentation.text(directMessage));
    return parts.filter(Boolean).join(': ');
  };
  const embeddedStatus = statusFromCodexPayload(payload, error);
  const retryAfterMs = retryAfterMsFromCodexPayload(payload, error);
  const classified = classifyDirectProviderFailure({
    provider: 'openai-codex',
    source: {
      kind: 'opened_response_terminal',
      responseStatus,
      embeddedStatus,
      serviceTerminal: hasAuthChallenge
        ? undefined
        : codexServiceTerminal(payload, direct, embeddedStatus),
    },
    error,
    allowedContextParams: ['input'],
    message,
    refusalMessage,
    providerResponse: exactBody,
    retryAfterMs,
  });
  const diagnostics = {
    ...(code ? providerCodePresentation(code, presentation) : {}),
    ...(embeddedStatus === undefined ? {} : { embeddedStatus }),
  };
  if (classified)
    return new LlmRequestError(
      { ...classified, message: presentation.omitIfMatched(classified.message) },
      diagnostics,
    );
  return new LlmRequestError(
    {
      kind: 'provider_protocol_error',
      provider: 'openai-codex',
      status: responseStatus,
      message: message(),
    },
    diagnostics,
  );
}

// The recursive diagnostic search alone cannot establish unambiguous service status.
function codexServiceTerminal(
  event: Record<string, unknown>,
  error: Record<string, unknown> | undefined,
  embeddedStatus: number | undefined,
): 'direct_error_event' | 'error_object' | undefined {
  const response = event.type === 'response.failed' ? directObject(event.response) : undefined;
  if (!error && (event.type !== 'error' || event.error != null)) return undefined;
  // An error event has no owning response; a second response there is ambiguous.
  if (event.type === 'error' && event.response != null) return undefined;
  let directStatus: number | undefined;
  for (const slot of [event, response, error]) {
    if (!slot) continue;
    for (const key of ['status', 'response_status', 'http_status']) {
      const value = slot[key];
      if (value == null || (slot === response && key === 'status' && value === 'failed')) continue;
      if (
        embeddedStatus === undefined ||
        (value !== embeddedStatus && value !== String(embeddedStatus))
      )
        return undefined;
      directStatus = embeddedStatus;
    }
  }
  if (directStatus !== embeddedStatus) return undefined;
  return error ? 'error_object' : 'direct_error_event';
}

function codexDirectError(payload: Record<string, unknown>): Record<string, unknown> | undefined {
  if (payload['type'] === 'error') return directObject(payload['error']);
  if (payload['type'] !== 'response.failed') return undefined;
  const response = directObject(payload['response']);
  if (response?.['status'] !== 'failed') return undefined;
  return directObject(response['error']);
}

function directObject(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function statusFromCodexPayload(...payloads: Record<string, unknown>[]): number | undefined {
  for (const payload of payloads) {
    for (const key of ['status', 'response_status', 'http_status']) {
      const value = payload[key];
      if (typeof value === 'number' && Number.isInteger(value)) return value;
      if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
    }
    const response = payload['response'];
    if (response && typeof response === 'object') {
      const status = statusFromCodexPayload(response as Record<string, unknown>);
      if (status !== undefined) return status;
    }
  }
  return undefined;
}

function retryAfterMsFromCodexPayload(...payloads: Record<string, unknown>[]): number | undefined {
  for (const payload of payloads) {
    const ms = payload['retry_after_ms'];
    const parsedMs = parseFiniteRetryAfterMs(ms, 1);
    if (parsedMs !== undefined) return parsedMs;
    const seconds = payload['retry_after'];
    const parsedSeconds = parseFiniteRetryAfterMs(seconds, 1000);
    if (parsedSeconds !== undefined) return parsedSeconds;
  }
  return undefined;
}
