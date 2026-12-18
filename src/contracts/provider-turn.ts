import type { ProviderExchangeAttempt } from './provider-exchange.js';
import type { Candidate } from './provider-candidate.js';
import type { LlmUsage } from './llm-usage.js';
import type { LlmOutageCause } from './llm-failure.js';

export const providerWaitPurposes = ['primary', 'internal-summary'] as const;
export const providerWaitReasons = [
  'standard',
  'overload',
  'outage',
  'rate_limit',
  'availability',
] as const;

export type ProviderWait = Readonly<{
  purpose: (typeof providerWaitPurposes)[number];
  reason: (typeof providerWaitReasons)[number];
  reevaluateAt: string;
  outage: Readonly<{
    attempts: number;
    elapsedMs: number;
    lastFailure: LlmOutageCause;
    eligibleAt: string;
  }> | null;
}>;

export type ObserveProviderWait = (wait: ProviderWait | null) => void;
export type PublishIntermediateFailure = (
  attempt: Extract<ProviderExchangeAttempt, { status: 'error' }> & { attempt_index: number },
) => void;

interface ToolFunctionDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ToolDefinition {
  type: 'function';
  function: ToolFunctionDefinition;
}

export interface ToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export type LlmCompleteResult =
  | { kind: 'tool_calls'; tool_calls: ToolCall[]; usage?: LlmUsage }
  | { kind: 'message'; content: string; usage?: LlmUsage };

export interface OpenAIResponsesPrivateContext {
  kind: 'openai_responses';
  producer_account_id: string;
  source_input_id: string;
  provider: string;
  model: string;
  output: unknown[];
}

export type ProviderPrivateContext = OpenAIResponsesPrivateContext;

export type ChatFinishControl =
  | 'absent'
  | 'normal_stop'
  | 'tool_stop'
  | 'output_limit'
  | 'policy_stop'
  | 'other';

export interface ProviderTurnCompletion {
  result: LlmCompleteResult;
  provider_exchanges: [] | [ProviderExchangeAttempt];
  chatFinishControl: ChatFinishControl;
  provider_private_context?: ProviderPrivateContext;
}

export class ProviderTurnFailure extends Error {
  readonly failure_phase: 'pre_provider' | 'provider_attempt';
  readonly provider_exchanges: [] | [ProviderExchangeAttempt];
  readonly originalFailure: unknown;
  readonly candidate: Candidate | null;
  readonly exhausted: boolean;

  constructor(args: {
    failure_phase: 'pre_provider' | 'provider_attempt';
    provider_exchanges: [] | [ProviderExchangeAttempt];
    originalFailure: unknown;
    message?: string;
    exhausted?: boolean;
    candidate: Candidate | null;
  }) {
    super(
      args.message ??
        (args.originalFailure instanceof Error
          ? args.originalFailure.message
          : String(args.originalFailure)),
    );
    this.name = 'ProviderTurnFailure';
    this.failure_phase = args.failure_phase;
    this.provider_exchanges = args.provider_exchanges;
    this.originalFailure = args.originalFailure;
    this.candidate = args.candidate;
    this.exhausted = args.exhausted ?? false;
    this.cause = args.originalFailure;
  }
}
