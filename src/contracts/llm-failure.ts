export const LLM_OUTAGE_CAUSES = [
  'server_overloaded',
  'body_read_error',
  'transient_network',
  'inactivity',
  'temporary_service',
] as const;
export type LlmOutageCause = (typeof LLM_OUTAGE_CAUSES)[number];

export function llmOutageCause(failure: LlmTransportFailure): LlmOutageCause | undefined {
  switch (failure.kind) {
    case 'body_read_error':
    case 'server_overloaded':
      return failure.kind;
    case 'unknown':
    case 'timeout':
    case 'server_transient':
      return failure.outage;
  }
}

/**
 * Transport-layer LLM failure taxonomy. Contract / envelope-shape violations
 * are no longer modeled as failures — they are first-class values produced by
 * the verifier and routed through the loop driver.
 *
 * `provider_protocol_error` covers gateway / wire-level protocol breaches
 * (e.g. an HTTP 400 from a provider whose body the classifier cannot interpret).
 */
export type LlmTransportFailure =
  | { kind: 'auth_permanent'; provider: string; message: string; status: number }
  | {
      kind: 'rate_limit';
      provider: string;
      message: string;
      status: number;
      retryAfterMs?: number;
      resetsAt?: string;
    }
  | {
      kind: 'server_transient';
      provider: string;
      message: string;
      status: number;
      outage?: 'temporary_service';
    }
  | { kind: 'server_overloaded'; provider: string; message: string; status: number }
  | {
      kind: 'timeout';
      provider: string;
      message: string;
      outage?: 'transient_network' | 'inactivity';
    }
  | {
      kind: 'provider_protocol_error';
      provider: string;
      message: string;
      status: number;
      reason?: 'prompt_policy_rejection';
    }
  | {
      kind: 'capability_mismatch';
      provider: string;
      message: string;
      model: string;
      requested: string[];
      supported: string[];
    }
  | { kind: 'input_context_exhausted'; provider: string; message: string; status: number }
  | {
      kind: 'content_policy';
      provider: string;
      message: string;
      status?: number;
      providerResponse: string;
    }
  | { kind: 'output_token_limit_exceeded'; provider: string; message: string; status: number }
  | { kind: 'body_read_error'; provider: string; message: string; status: number }
  | { kind: 'parse_error'; provider: string; message: string }
  | { kind: 'cancelled'; provider: string; message: string; reason: 'abort' | 'timeout' }
  | {
      kind: 'local_setup_error';
      provider: string;
      message: string;
      reason: LocalSetupErrorReason;
      model?: string;
      account?: string;
    }
  | { kind: 'unknown'; provider: string; message: string; outage?: 'transient_network' };

type LocalSetupErrorReason =
  | 'missing_provider'
  | 'missing_account'
  | 'invalid_account'
  | 'missing_auth_profile'
  | 'invalid_auth_profile'
  | 'ambiguous_auth_profile'
  | 'auth_profile_store_error'
  | 'missing_required_credential'
  | 'invalid_required_credential';

export class LlmRequestError extends Error {
  readonly failure: LlmTransportFailure;
  readonly diagnostics?: {
    providerCode?: string;
    providerCodeTruncated?: boolean;
    embeddedStatus?: number;
  };
  constructor(failure: LlmTransportFailure, diagnostics?: LlmRequestError['diagnostics']) {
    super(failure.message);
    this.name = 'LlmRequestError';
    this.failure = failure;
    this.diagnostics = diagnostics;
  }
}

export function isPromptPolicyRejection(error: unknown): error is LlmRequestError & {
  failure: Extract<LlmTransportFailure, { kind: 'provider_protocol_error' }> & {
    reason: 'prompt_policy_rejection';
  };
} {
  return (
    error instanceof LlmRequestError &&
    error.failure.kind === 'provider_protocol_error' &&
    error.failure.reason === 'prompt_policy_rejection'
  );
}

export function unwrapFailure(err: unknown): LlmTransportFailure {
  if (err instanceof LlmRequestError) return err.failure;
  const message = err instanceof Error ? err.message : String(err);
  return { kind: 'unknown', provider: 'unknown', message };
}

export function localSetupFailure(args: {
  provider: string;
  reason: LocalSetupErrorReason;
  message: string;
  model?: string;
  account?: string | null;
}): LlmRequestError {
  return new LlmRequestError({
    kind: 'local_setup_error',
    provider: args.provider,
    reason: args.reason,
    message: args.message,
    ...(args.model !== undefined ? { model: args.model } : {}),
    ...(args.account ? { account: args.account } : {}),
  });
}
