import { randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';
import {
  ProviderTurnFailure,
  type LlmCompleteResult,
  type ObserveProviderWait,
  type PublishIntermediateFailure,
  type ProviderTurnCompletion,
} from '../../../contracts/index.js';
import { isPromptPolicyRejection, LlmRequestError } from '../../../contracts/index.js';
import type {
  ProviderExchangeAttempt,
  ProviderExchangePublicationContext,
} from '../../../contracts/index.js';
import { throwIfPublicationOutcomeUnknown } from '../../../contracts/index.js';
import type { ConversationSessionId } from '../../../schemas/index.js';
import { internalCompactionSummarySessionId } from '../../../contracts/index.js';
import type { LlmInvocationInput } from '../llm-invocation.js';
import { checkProviderAttempt, currentProviderAttempt } from '../provider-settlement.js';
import type { Candidate } from '../../../contracts/index.js';
import type { EffectiveProviderCapabilities } from '../../../contracts/index.js';
import { usableInputTokens, requestExceedsSizeLimits } from '../../../contracts/index.js';
import { COMPACTION_SUMMARY_BLOCKED_SUMMARY } from '../../../schemas/index.js';
import type { ImageDescriptor, MaterializedImage } from '../../../contracts/index.js';

export const SUMMARY_COMPLETION_TOKENS = 2000;
export const SUMMARY_OUTPUT_TARGET_BYTES = 12_000;
export const SUMMARY_POLICY_REFUSAL_MESSAGE = COMPACTION_SUMMARY_BLOCKED_SUMMARY;

const INTERNAL_SUMMARY_LABEL = 'internal-compaction-summary';

export type SummaryRequestSerialization = Readonly<{
  serializedRequest: string;
  requestSha256: string;
  estimatedInputTokens: number;
  imageCount: number;
}>;

export interface SummarizerProviderPort {
  materializeImage(
    sourceSessionId: ConversationSessionId,
    descriptor: ImageDescriptor,
  ): Promise<MaterializedImage>;
  readonly candidate: Candidate;
  readonly contextWindowTokens: number;
  readonly maxOutputTokens: number;
  serializeSummaryRequest(input: LlmInvocationInput): SummaryRequestSerialization;
  completeTurn(
    input: LlmInvocationInput,
    admitted: AdmittedSummaryRequest,
    publish: PublishIntermediateFailure,
    signal: AbortSignal,
    observeWait?: ObserveProviderWait,
  ): Promise<ProviderTurnCompletion>;
  projectProviderExchange(
    ownerSessionId: ConversationSessionId,
    purpose: 'internal-summary',
    sourceInputId: string,
    attempt: ProviderExchangeAttempt,
    context: ProviderExchangePublicationContext,
  ): void;
}

type SummaryRequestAdmission =
  | Readonly<{
      kind: 'admitted';
      imageCount: number;
      serializedRequest: string;
      requestSha256: string;
      estimatedInputTokens: number;
      usableInputTokens: number;
      contextUtilizationFraction: number;
    }>
  | Readonly<{ kind: 'too_large'; estimatedInputTokens: number; usableInputTokens: number }>;

export type AdmittedSummaryRequest = Extract<SummaryRequestAdmission, { kind: 'admitted' }>;

export function admitSummaryRequest(args: {
  serialization: SummaryRequestSerialization;
  contextUtilizationFraction: number;
  contextWindowTokens: number;
  maxOutputTokens: number;
}): SummaryRequestAdmission {
  if (SUMMARY_COMPLETION_TOKENS > args.maxOutputTokens)
    throw new Error(
      `The fixed ${SUMMARY_COMPLETION_TOKENS}-token summary completion request exceeds the candidate output limit (${args.maxOutputTokens} tokens).`,
    );
  const inputCapacity = usableInputTokens(
    args.contextWindowTokens,
    SUMMARY_COMPLETION_TOKENS,
    args.contextUtilizationFraction,
  );
  if (inputCapacity <= 0)
    throw new Error('The fixed summary candidate has no positive usable input capacity.');
  if (
    requestExceedsSizeLimits({
      estimatedInputTokens: args.serialization.estimatedInputTokens,
      usableInputTokens: inputCapacity,
      imageCount: args.serialization.imageCount,
      serializedBytes: Buffer.byteLength(args.serialization.serializedRequest, 'utf8'),
    })
  )
    return {
      kind: 'too_large',
      estimatedInputTokens: args.serialization.estimatedInputTokens,
      usableInputTokens: inputCapacity,
    };
  return {
    kind: 'admitted',
    imageCount: args.serialization.imageCount,
    contextUtilizationFraction: args.contextUtilizationFraction,
    serializedRequest: args.serialization.serializedRequest,
    requestSha256: args.serialization.requestSha256,
    estimatedInputTokens: args.serialization.estimatedInputTokens,
    usableInputTokens: inputCapacity,
  };
}

export type SummaryRequestItem = Readonly<{
  label: string;
  role: 'system' | 'user' | 'assistant';
  content: string;
  contentBlocks?: readonly import('../../../contracts/index.js').MaterializedContentBlock[];
}>;

export function buildSummaryRequestInput(args: {
  candidate: Candidate;
  sourceSessionId: ConversationSessionId;
  instruction: string;
  items: readonly SummaryRequestItem[];
}): LlmInvocationInput {
  const messages = args.items.map((item, index) =>
    Object.freeze({
      kind: 'synthetic_context' as const,
      role: item.role,
      content: `[order ${index + 1}/${args.items.length}] ${item.label}\n${item.content}`,
      origin: 'summary_material' as const,
      block_identity: `${index + 1}:${item.label}`,
      ...(item.contentBlocks ? { contentBlocks: item.contentBlocks } : {}),
    }),
  );
  return {
    inputId: randomUUID(),
    agentId: `llm:${INTERNAL_SUMMARY_LABEL}`,
    agentName: INTERNAL_SUMMARY_LABEL,
    sessionId: internalCompactionSummarySessionId(args.sourceSessionId),
    systemPrompt: args.instruction,
    providerConversation: { sourceSessionId: args.sourceSessionId, messages },
    tools: [],
    compiledToolContracts: [],
    terminalToolNames: [],
    modelParams: { temperature: 0, maxTokens: SUMMARY_COMPLETION_TOKENS },
    capabilityRequest: {
      requiresTools: false,
      requiresImages: args.items.some(
        (item) => item.contentBlocks?.some((block) => block.type === 'image') === true,
      ),
    },
    routePass: { kind: 'ordinary', candidateChain: [args.candidate] },
  };
}

type SummaryInvocation = {
  input: LlmInvocationInput;
  admitted: AdmittedSummaryRequest;
  summarizerProvider: SummarizerProviderPort;
  signal: AbortSignal;
  observeWait?: ObserveProviderWait;
  assertEvidenceOwner?: () => void;
};

export async function invokeSummaryRequest(args: SummaryInvocation): Promise<string> {
  args.signal.throwIfAborted();
  const completion = await sendAdmittedSummaryRequest(args);
  args.signal.throwIfAborted();
  try {
    return validateSummaryCompletion(completion, args.summarizerProvider.candidate);
  } catch (error) {
    if (isSummaryProviderRefusal(error))
      throw new SummaryPolicyRefusalError(args.input.inputId, error.originalFailure);
    throw error;
  }
}

async function sendAdmittedSummaryRequest(
  args: SummaryInvocation,
): Promise<ProviderTurnCompletion> {
  const { input, summarizerProvider: provider } = args;
  const source = input.providerConversation.sourceSessionId;
  if (source === null || input.sessionId !== internalCompactionSummarySessionId(source))
    throw new Error('Summary request has no matching canonical source session.');
  let nextIndex = 0;
  const publish = (attempt: ProviderExchangeAttempt): void => {
    args.assertEvidenceOwner?.();
    try {
      provider.projectProviderExchange(source, 'internal-summary', input.inputId, attempt, {
        assistantOutputIds: [],
        terminalConversationOutputId: null,
      });
    } catch (error) {
      throwIfPublicationOutcomeUnknown(error);
      throw new SummaryEvidencePublicationError(error);
    }
    nextIndex++;
    args.assertEvidenceOwner?.();
  };
  const intermediate: PublishIntermediateFailure = (attempt) => {
    checkProviderAttempt(input.inputId, nextIndex, attempt, 'error', provider.candidate);
    publish(attempt);
    args.signal.throwIfAborted();
  };
  let outcome:
    | { kind: 'completed'; completion: ProviderTurnCompletion }
    | { kind: 'failed'; failure: ProviderTurnFailure };
  try {
    outcome = {
      kind: 'completed',
      completion: await args.summarizerProvider.completeTurn(
        args.input,
        args.admitted,
        intermediate,
        args.signal,
        args.observeWait,
      ),
    };
  } catch (error) {
    throwIfPublicationOutcomeUnknown(error);
    if (!(error instanceof ProviderTurnFailure)) throw error;
    outcome = { kind: 'failed', failure: error };
  }
  const current = currentProviderAttempt(
    input.inputId,
    nextIndex,
    outcome.kind === 'failed' ? outcome.failure : outcome.completion,
    provider.candidate,
  );
  if (current) publish(current);
  if (outcome.kind === 'failed') {
    if (args.signal.aborted && outcome.failure.originalFailure === args.signal.reason)
      throw args.signal.reason;
    if (isSummaryProviderRefusal(outcome.failure))
      throw new SummaryPolicyRefusalError(args.input.inputId, outcome.failure.originalFailure);
    throw outcome.failure;
  }
  return outcome.completion;
}

function isSummaryProviderRefusal(error: unknown): error is ProviderTurnFailure {
  return (
    error instanceof ProviderTurnFailure &&
    error.failure_phase === 'provider_attempt' &&
    error.provider_exchanges.length === 1 &&
    ((error.originalFailure instanceof LlmRequestError &&
      error.originalFailure.failure.kind === 'content_policy') ||
      isPromptPolicyRejection(error.originalFailure))
  );
}

export class SummaryPolicyRefusalError extends Error {
  readonly summaryInputId: string;

  constructor(summaryInputId: string, cause: unknown) {
    super(SUMMARY_POLICY_REFUSAL_MESSAGE, { cause });
    this.name = 'SummaryPolicyRefusalError';
    this.summaryInputId = summaryInputId;
  }
}

// Preserve evidence ownership even if its publisher throws an object that looks
// like a provider/construction failure. Enclosing maintenance catches must not
// reinterpret this failure as permission to discard active memory.
export class SummaryEvidencePublicationError extends Error {
  constructor(cause: unknown) {
    super('Failed to publish internal-summary provider evidence.', { cause });
    this.name = 'SummaryEvidencePublicationError';
  }
}

export class SummaryResultValidationError extends Error {
  readonly reason: 'empty_output' | 'tool_calls' | 'incomplete_output';
  readonly summaryBytes: number | null;

  constructor(
    reason: 'empty_output' | 'tool_calls' | 'incomplete_output',
    message: string,
    summaryBytes: number | null = null,
  ) {
    super(message);
    this.name = 'SummaryResultValidationError';
    this.reason = reason;
    this.summaryBytes = summaryBytes;
  }
}

function validateSummaryCompletion(
  completion: ProviderTurnCompletion,
  candidate: Candidate,
): string {
  const finish = completion.chatFinishControl;
  if (finish === 'output_limit') {
    const bytes =
      completion.result.kind === 'message'
        ? Buffer.byteLength(completion.result.content.trim(), 'utf8')
        : null;
    throw new SummaryResultValidationError(
      'incomplete_output',
      'Summary refine output ended at the native output limit.',
      bytes,
    );
  }
  if (finish === 'policy_stop')
    throw rejectedChatCompletion(
      candidate,
      completion,
      'content_policy',
      'Summary provider refused the compaction request.',
    );
  if (finish !== 'absent') {
    const consistent =
      (finish === 'normal_stop' && completion.result.kind === 'message') ||
      (finish === 'tool_stop' && completion.result.kind === 'tool_calls');
    if (!consistent)
      throw rejectedChatCompletion(
        candidate,
        completion,
        'provider_protocol_error',
        'Summary provider returned inconsistent completion metadata.',
      );
  }
  return validateSummaryResult(completion.result);
}

function rejectedChatCompletion(
  candidate: Candidate,
  completion: ProviderTurnCompletion,
  kind: 'content_policy' | 'provider_protocol_error',
  message: string,
): ProviderTurnFailure {
  const status = completion.provider_exchanges.at(-1)?.response_status ?? 200;
  const originalFailure =
    kind === 'content_policy'
      ? new LlmRequestError({
          kind,
          provider: candidate.provider,
          status,
          message,
          providerResponse: '',
        })
      : new LlmRequestError({ kind, provider: candidate.provider, status, message });
  return new ProviderTurnFailure({
    failure_phase: 'provider_attempt',
    provider_exchanges: completion.provider_exchanges,
    originalFailure,
    candidate,
    message,
  });
}

function validateSummaryResult(result: LlmCompleteResult): string {
  if (result.kind !== 'message')
    throw new SummaryResultValidationError(
      'tool_calls',
      'Summary refine expected prose summary text, got tool calls.',
    );
  const text = result.content.trim();
  if (!text)
    throw new SummaryResultValidationError(
      'empty_output',
      'Summary refine returned an empty summary.',
      0,
    );
  return text;
}

export function assertSummarizerCapabilities(
  capabilities: EffectiveProviderCapabilities,
): asserts capabilities is EffectiveProviderCapabilities & {
  contextWindowTokens: number;
  maxOutputTokens: number;
} {
  if (!Number.isInteger(capabilities.contextWindowTokens) || capabilities.contextWindowTokens! <= 0)
    throw new Error(
      'The compaction summarizer candidate must declare a positive contextWindowTokens capability.',
    );
  if (!Number.isInteger(capabilities.maxOutputTokens) || capabilities.maxOutputTokens! <= 0)
    throw new Error(
      'The compaction summarizer candidate must declare a positive maxOutputTokens capability.',
    );
  if (capabilities.maxOutputTokens! < SUMMARY_COMPLETION_TOKENS)
    throw new Error(
      `The compaction summarizer candidate must support at least ${SUMMARY_COMPLETION_TOKENS} output tokens.`,
    );
}
