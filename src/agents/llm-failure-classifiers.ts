import {
  LlmRequestError,
  type LlmTransportFailure,
  type ProviderOutcomePresentation,
} from '../contracts/index.js';
import {
  providerCodePresentation,
  providerOutcomePresentation,
} from './provider-outcome-presentation.js';
import {
  ProviderInactivityTimeoutError,
  ProviderRequestDeadlineError,
} from './llm-request-inactivity.js';
import { nativeCauseCode, nativeCode } from './llm-native-error.js';

interface ClassifierContext {
  provider: string;
  model: string;
  suppressBodyPreview?: boolean;
}

export type LlmHttpTransport = 'chat' | 'responses' | 'codex';

export function parseFiniteRetryAfterMs(
  value: unknown,
  millisecondsPerUnit: number,
): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined;
  const milliseconds = Math.round(value * millisecondsPerUnit);
  return Number.isFinite(milliseconds) && milliseconds >= 0 ? milliseconds : undefined;
}

function detail(bodyText: string): string {
  if (!bodyText) return '';
  return `: ${bodyText}`;
}

export function parseRetryAfterMs(headers: Headers): number | undefined {
  const raw = headers.get('retry-after');
  if (!raw) return undefined;
  const seconds = Number(raw);
  const numericMilliseconds = parseFiniteRetryAfterMs(seconds, 1000);
  if (numericMilliseconds !== undefined) return numericMilliseconds;
  const dateMs = Date.parse(raw);
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now();
    return delta > 0 ? delta : 0;
  }
  return undefined;
}

function parseResetsAt(headers: Headers): string | undefined {
  const raw = headers.get('x-ratelimit-reset') ?? headers.get('x-ratelimit-reset-requests');
  if (!raw) return undefined;
  if (Number.isFinite(Date.parse(raw))) return raw;
  return undefined;
}

const CONTENT_POLICY_TOKENS = new Set(['cyber_policy', 'content_filter']);
const CONTENT_POLICY_PHRASES = [
  'content policy',
  'safety policy',
  'safety refusal',
  'request was blocked for safety',
  'cannot assist with this request',
];
const RATE_LIMIT_TOKENS = new Set(['rate_limit', 'rate_limit_exceeded', 'usage_limit_reached']);
const SERVICE_TOKENS = new Set(['service_unavailable', 'temporarily_unavailable']);
const TRANSIENT_TOKENS = new Set(['server_error', 'internal_server_error', ...SERVICE_TOKENS]);
const OVERLOAD_TOKENS = new Set(['overloaded', 'server_is_overloaded']);
const AUTH_TOKENS = new Set([
  'auth',
  'authentication_error',
  'unauthorized',
  'forbidden',
  'permission_denied',
]);
const PROMPT_POLICY_REJECTION_TOKEN = 'invalid_prompt';
const PROMPT_POLICY_REJECTION_PHRASE =
  'your prompt was flagged as potentially violating our usage policy';

function directText(
  error: Record<string, unknown>,
  key: 'code' | 'type' | 'message',
): string | undefined {
  const value = error[key];
  return typeof value === 'string' ? value : undefined;
}

function directToken(error: Record<string, unknown>, tokens: ReadonlySet<string>): boolean {
  return [directText(error, 'code'), directText(error, 'type')].some(
    (value) => value !== undefined && tokens.has(value.toLowerCase()),
  );
}

function hasContentPolicyEvidence(error: Record<string, unknown>): boolean {
  if (directToken(error, CONTENT_POLICY_TOKENS)) return true;
  const message = directText(error, 'message')?.toLowerCase();
  return message !== undefined && CONTENT_POLICY_PHRASES.some((phrase) => message.includes(phrase));
}

function hasPromptPolicyRejectionEvidence(error: Record<string, unknown>): boolean {
  const marker = [directText(error, 'code'), directText(error, 'type')].some(
    (value) => value?.toLowerCase() === PROMPT_POLICY_REJECTION_TOKEN,
  );
  const message = directText(error, 'message')?.toLowerCase();
  return marker && message !== undefined && message.includes(PROMPT_POLICY_REJECTION_PHRASE);
}

type DirectProviderFailureSource =
  | { kind: 'non_ok_http_response'; responseStatus: number; hasAuthChallenge: boolean }
  | {
      kind: 'opened_response_terminal';
      responseStatus: number;
      embeddedStatus: number | undefined;
      serviceTerminal?: 'direct_error_event' | 'error_object';
    };

function temporaryService(
  source: DirectProviderFailureSource,
  error: Record<string, unknown> | undefined,
): boolean {
  let status: number | undefined;
  if (source.kind === 'non_ok_http_response') {
    if (source.hasAuthChallenge) return false;
    status = source.responseStatus;
  } else {
    if (!source.serviceTerminal) return false;
    status = source.embeddedStatus;
  }
  if (status !== undefined && (status < 500 || status > 599)) return false;
  if (error) {
    if (hasContentPolicyEvidence(error)) return false;
    for (const key of ['code', 'type']) {
      if (
        key === 'type' &&
        source.kind === 'opened_response_terminal' &&
        source.serviceTerminal === 'direct_error_event'
      )
        continue;
      const marker = error[key];
      if (
        marker != null &&
        (typeof marker !== 'string' || !TRANSIENT_TOKENS.has(marker.toLowerCase()))
      )
        return false;
    }
  }
  return (
    status === 502 ||
    status === 503 ||
    status === 504 ||
    (error !== undefined && directToken(error, SERVICE_TOKENS))
  );
}

function isWrappedOverload(error: Record<string, unknown>): boolean {
  if (!Object.hasOwn(error, 'message')) return false;
  const { message } = error;
  const keyCount = Object.keys(error).length;
  return (
    (keyCount === 1 && message === 'Upstream HTTP 503: Too many concurrent requests') ||
    (keyCount === 4 &&
      Object.hasOwn(error, 'type') &&
      Object.hasOwn(error, 'code') &&
      Object.hasOwn(error, 'param') &&
      error.type === 'authentication_error' &&
      error.code === null &&
      error.param === null &&
      message === 'authentication failed (status=503): {"error":"Too many concurrent requests"}')
  );
}

export function classifyDirectProviderFailure(args: {
  provider: string;
  source: DirectProviderFailureSource;
  error?: Record<string, unknown>;
  allowedContextParams: readonly string[];
  message: () => string;
  refusalMessage: () => string;
  providerResponse: string;
  retryAfterMs?: number;
  resetsAt?: string;
}): LlmTransportFailure | undefined {
  const { provider, error, source } = args;
  const responseStatus = source.responseStatus;
  const embeddedStatus =
    source.kind === 'opened_response_terminal' ? source.embeddedStatus : undefined;
  const overloaded = error !== undefined && directToken(error, OVERLOAD_TOKENS);
  if (
    overloaded &&
    (responseStatus === 403 || embeddedStatus === 403 || directToken(error!, AUTH_TOKENS))
  )
    return { kind: 'auth_permanent', provider, status: responseStatus, message: args.message() };
  if (responseStatus === 401 || embeddedStatus === 401) {
    const wrappedOverload =
      source.kind === 'non_ok_http_response' &&
      source.hasAuthChallenge === false &&
      error !== undefined &&
      isWrappedOverload(error);
    return {
      kind: wrappedOverload ? 'server_overloaded' : 'auth_permanent',
      provider,
      status: responseStatus,
      message: args.message(),
    };
  }
  const rateLimit = (): LlmTransportFailure => ({
    kind: 'rate_limit',
    provider,
    status: responseStatus,
    message: args.message(),
    ...(args.retryAfterMs !== undefined ? { retryAfterMs: args.retryAfterMs } : {}),
    ...(args.resetsAt !== undefined ? { resetsAt: args.resetsAt } : {}),
  });
  if (
    responseStatus === 429 ||
    embeddedStatus === 429 ||
    (error !== undefined && directToken(error, RATE_LIMIT_TOKENS))
  ) {
    return rateLimit();
  }
  if (
    !overloaded &&
    ((embeddedStatus !== undefined && embeddedStatus >= 500) ||
      responseStatus >= 500 ||
      (error !== undefined && directToken(error, TRANSIENT_TOKENS)))
  )
    return {
      kind: 'server_transient',
      provider,
      status: responseStatus,
      ...(temporaryService(source, error) ? { outage: 'temporary_service' } : {}),
      message: args.message(),
    };
  const contextEligible = source.kind === 'opened_response_terminal' || responseStatus === 400;
  const context =
    contextEligible &&
    error !== undefined &&
    isInputContextErrorObject(error, args.allowedContextParams);
  const content = error !== undefined && hasContentPolicyEvidence(error);
  if (context && content)
    return {
      kind: 'provider_protocol_error',
      provider,
      status: responseStatus,
      message: `Ambiguous provider failure contains both input-context and content-policy evidence.`,
    };
  if (context)
    return {
      kind: 'input_context_exhausted',
      provider,
      status: responseStatus,
      message: args.message(),
    };
  if (content)
    return {
      kind: 'content_policy',
      provider,
      status: responseStatus,
      message: args.refusalMessage(),
      providerResponse: args.providerResponse,
    };
  if (
    responseStatus === 403 ||
    embeddedStatus === 403 ||
    (error !== undefined && directToken(error, AUTH_TOKENS))
  )
    return { kind: 'auth_permanent', provider, status: responseStatus, message: args.message() };
  if (
    source.kind === 'opened_response_terminal' &&
    responseStatus === 200 &&
    error !== undefined &&
    hasPromptPolicyRejectionEvidence(error)
  )
    return {
      kind: 'provider_protocol_error',
      provider,
      status: responseStatus,
      message: args.message(),
      reason: 'prompt_policy_rejection',
    };
  if (overloaded)
    return { kind: 'server_overloaded', provider, status: responseStatus, message: args.message() };
  if (args.retryAfterMs !== undefined || args.resetsAt !== undefined) return rateLimit();
  if (responseStatus === 408 || embeddedStatus === 408)
    return { kind: 'server_transient', provider, status: responseStatus, message: args.message() };
  return undefined;
}

export function classifyHttpFailure(
  transport: LlmHttpTransport,
  response: Response,
  bodyText: string,
  ctx: ClassifierContext,
  presentation: ProviderOutcomePresentation = providerOutcomePresentation(),
): LlmRequestError {
  if (response.ok) throw new Error('classifyHttpFailure requires a non-OK HTTP response.');
  const status = response.status;
  const provider = ctx.provider;
  // Consume structured error markers for classification, never echo submitted pixels.
  const providerResponse = ctx.suppressBodyPreview ? '' : bodyText;
  const isJson =
    /(?:\/|\+)json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '') ||
    /^\s*(?:\{|\[)/.test(providerResponse);
  const presentedBodyDetail = () =>
    (!providerResponse
      ? ''
      : isJson
        ? presentation.json(providerResponse)
        : presentation.text(providerResponse)
    ).slice(0, 500);
  const body = parseJsonObject(bodyText);
  const error = body === undefined ? undefined : directObject(body['error']);
  const prefix = `LLM request failed (HTTP ${status})`;
  const classified = classifyDirectProviderFailure({
    provider,
    source: {
      kind: 'non_ok_http_response',
      responseStatus: status,
      hasAuthChallenge: response.headers.has('www-authenticate'),
    },
    error,
    allowedContextParams: transport === 'chat' ? ['input', 'messages'] : ['input'],
    message: () => `${prefix}${detail(presentedBodyDetail())}`,
    refusalMessage: () => {
      const rawMessage = ctx.suppressBodyPreview ? undefined : error?.['message'];
      return typeof rawMessage === 'string'
        ? `${prefix}${detail(presentation.text(rawMessage).slice(0, 500))}`
        : prefix;
    },
    providerResponse,
    retryAfterMs: parseRetryAfterMs(response.headers),
    resetsAt: parseResetsAt(response.headers),
  });
  const failure: LlmTransportFailure = classified ?? {
    kind: 'provider_protocol_error',
    provider,
    status,
    message: `LLM provider protocol error (HTTP ${status})${detail(presentedBodyDetail())}`,
  };
  return new LlmRequestError(
    { ...failure, message: presentation.omitIfMatched(failure.message) },
    typeof error?.code === 'string'
      ? providerCodePresentation(error.code, presentation)
      : undefined,
  );
}

function isInputContextErrorObject(
  error: Record<string, unknown>,
  allowedParams: readonly string[],
): boolean {
  const code = error['code'];
  const type = error['type'];
  const markerMatches =
    code === 'context_length_exceeded'
      ? type === undefined ||
        type === null ||
        type === 'invalid_request_error' ||
        type === 'context_length_exceeded'
      : (code === undefined || code === null) && type === 'context_length_exceeded';
  if (!markerMatches) return false;
  const param = error['param'];
  return (
    param === undefined ||
    param === null ||
    (typeof param === 'string' && allowedParams.includes(param))
  );
}

function parseJsonObject(bodyText: string): Record<string, unknown> | undefined {
  try {
    return directObject(JSON.parse(bodyText));
  } catch {
    return undefined;
  }
}

function directObject(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function defaultTransportClassifier(
  err: unknown,
  ctx: ClassifierContext,
): LlmTransportFailure | undefined {
  if (err instanceof DOMException && err.name === 'AbortError') {
    return {
      kind: 'cancelled',
      provider: ctx.provider,
      reason: 'abort',
      message: 'LLM request aborted',
    };
  }
  if (err instanceof Error && err.name === 'AbortError') {
    return {
      kind: 'cancelled',
      provider: ctx.provider,
      reason: 'abort',
      message: err.message || 'LLM request aborted',
    };
  }
  if (err instanceof Error) {
    const message = err.message;
    if (/ETIMEDOUT|ECONNRESET|ESOCKETTIMEDOUT/i.test(message) || /timeout/i.test(message)) {
      return { kind: 'timeout', provider: ctx.provider, message };
    }
    const errnoCode = nativeCode(err);
    if (
      typeof errnoCode === 'string' &&
      /^(ETIMEDOUT|ECONNRESET|ESOCKETTIMEDOUT)$/i.test(errnoCode)
    ) {
      return { kind: 'timeout', provider: ctx.provider, message };
    }
  }
  return undefined;
}

const NETWORK_CODES = new Set<unknown>([
  'ECONNRESET',
  'ETIMEDOUT',
  'ESOCKETTIMEDOUT',
  'EPIPE',
  'EAI_AGAIN',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
]);

export function mapModelRejection(
  error: unknown,
  site: 'fetch' | 'read',
  ctx: ClassifierContext,
): unknown {
  if (
    error instanceof LlmRequestError ||
    error instanceof ProviderInactivityTimeoutError ||
    error instanceof ProviderRequestDeadlineError
  )
    return error;
  const failure = defaultTransportClassifier(error, ctx) ?? {
    kind: 'unknown' as const,
    provider: ctx.provider,
  };
  if (
    (failure.kind === 'unknown' || failure.kind === 'timeout') &&
    (NETWORK_CODES.has(nativeCode(error)) || NETWORK_CODES.has(nativeCauseCode(error)))
  )
    return new LlmRequestError({
      ...failure,
      outage: 'transient_network',
      message:
        site === 'fetch' ? 'Provider request dispatch failed.' : 'Provider response read failed.',
    });
  return site === 'fetch'
    ? new LlmRequestError({ ...failure, message: 'Provider request dispatch failed.' })
    : error;
}

export function classifyTransportFailure(
  err: unknown,
  ctx: ClassifierContext,
): LlmTransportFailure {
  if (err instanceof ProviderInactivityTimeoutError || err instanceof ProviderRequestDeadlineError)
    return { kind: 'timeout', provider: ctx.provider, message: err.message };
  return (
    defaultTransportClassifier(err, ctx) ?? {
      kind: 'unknown',
      provider: ctx.provider,
      message: err instanceof Error ? err.message : String(err),
    }
  );
}
