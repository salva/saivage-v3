import type { RouteReasoningEffort } from '../schemas/index.js';
import type { Candidate } from './provider-candidate.js';
import type { EffectiveProviderCapabilities } from './provider-capabilities.js';
import type { CapabilityRequest } from './provider-capabilities.js';
import type { ToolDefinition, LlmCompleteResult, ProviderPrivateContext } from './provider-turn.js';
import type { ProviderConversationProjection } from './provider-conversation.js';
import type { LlmRequestError } from './llm-failure.js';
import type { ImageDescriptor } from './image.js';

interface BuiltCandidateRequest {
  body: Record<string, unknown>;
  serializedBody: string;
  estimatedWireInputTokens: number;
  imageCount: number;
  requestHash: string;
}

export interface LlmModelParams {
  temperature: number;
  reasoningEffort?: RouteReasoningEffort;
  max_tokens: number;
}

export interface LlmCompleteOptions extends LlmModelParams {
  inputId: string;
  providerSessionId: string;
  signal?: AbortSignal;
  capabilityRequest?: CapabilityRequest;
  contract_id: string;
  contractName: string;
  terminalToolOffered: readonly string[];
  tools: ToolDefinition[];
  tool_choice: 'auto';
}

export interface ProviderAttemptDiagnosticContext {
  sourceSessionId: string | null;
  invocationSessionId: string;
  inputId: string;
  attemptIndex: number;
  purpose: 'primary' | 'internal-summary';
}

export interface LlmTransportConfig {
  baseUrl: string;
  apiKey?: string;
  openAICodexAccountId?: string;
}

export type LlmCredentialRequirement = 'standard' | 'openai_responses_api_key';

interface LlmAdapterRequestInput {
  candidate: Candidate;
  systemPrompt: string;
  providerConversation: ProviderConversationProjection;
  options: LlmCompleteOptions;
  capabilities: EffectiveProviderCapabilities;
  onImageEmitted?: (descriptor: ImageDescriptor) => void;
}

interface LlmAdapterWire {
  endpoint: string;
  headers: Record<string, string>;
  requestParams: Record<string, unknown>;
  transport: 'generic' | 'codex' | 'openai-responses';
}

type LlmAdapterSuccess = {
  result: LlmCompleteResult;
  finishReason?: string | null;
} & (
  | { privateContext?: undefined }
  | { privateContext: ProviderPrivateContext; nativeOutputText: string }
);

export interface ProviderOutcomePresentation {
  matches(value: unknown): boolean;
  omitIfMatched(value: string): string;
  text(value: string): string;
  json(source: string): string;
  argumentsMatch(value: string): boolean;
}

export interface LlmResponseConsumption {
  onBodyDisposition(disposition: import('./outbound-http.js').OutboundBodyDisposition): void;
  signal: AbortSignal;
  onData(): void;
  readText(response: Response): Promise<string>;
}

export interface LlmProtocolAdapter {
  readonly credentialRequirement: LlmCredentialRequirement;
  buildRequestBody(input: LlmAdapterRequestInput): Record<string, unknown>;
  deriveWire(
    candidate: Candidate,
    transport: LlmTransportConfig,
    body: Record<string, unknown>,
    options: LlmCompleteOptions,
  ): LlmAdapterWire;
  classifyHttpFailure(
    candidate: Candidate,
    response: Response,
    bodyText: string,
    body: Record<string, unknown>,
    options: LlmCompleteOptions,
    imageBearing: boolean,
    presentation: ProviderOutcomePresentation,
  ): LlmRequestError;
  parseSuccess(
    candidate: Candidate,
    response: Response,
    options: LlmCompleteOptions,
    consumption: LlmResponseConsumption,
    imageBearing: boolean,
    presentation: ProviderOutcomePresentation,
  ): Promise<LlmAdapterSuccess>;
}

export interface CandidateRequestPlan {
  candidate: Candidate;
  capabilities: EffectiveProviderCapabilities;
  adapter: LlmProtocolAdapter;
  request: BuiltCandidateRequest;
}
