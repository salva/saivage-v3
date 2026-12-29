import { randomUUID } from 'node:crypto';
import type { ConversationContinuation } from '../../../persistence/index.js';
import {
  publishCompactedConversationSegment,
  readCurrentConversationSegment,
  type CompactionPublicationOptions,
  type CompactionSuccessorIdentity,
  type ConversationFileContext,
} from '../../../persistence/session-api.js';
import {
  compactedHistorySchema,
  type AgentMessage,
  type CompactedHistory,
} from '../../../schemas/index.js';
import {
  deriveRequiredModelFacts,
  selectConversationProtection,
  validateCompactedHistorySuccessor,
  validateConversation,
  type CompactedGenesisSeed,
  type InheritedConversationActivation,
  type SourceRound,
  type ValidatedConversation,
} from '../../../contracts/index.js';
import type { ProviderConversationProjection, ToolDefinition } from '../../../contracts/index.js';
import type { PreparedLlmInvocationInput } from '../llm-invocation.js';
import type { ObserveProviderWait, PreparedCompaction } from '../../../contracts/index.js';
import { providerConversationProjection } from '../conversation-session.js';
import { composedPreparedBlocks } from '../context/context-blocks.js';
import { classifyConversationRounds, estimateMessageTokens } from './round-classifier.js';
import { throwIfPublicationOutcomeUnknown } from '../../../contracts/index.js';
import {
  createSequentialRefineAccumulator,
  SummaryConstructionLimitError,
} from './refine-accumulator.js';
import {
  SUMMARY_OUTPUT_TARGET_BYTES,
  SummaryResultValidationError,
  SummaryPolicyRefusalError,
  type SummarizerProviderPort,
} from './summarizer.js';
import { ProviderTurnFailure } from '../../../contracts/index.js';
import { LlmRequestError } from '../../../contracts/index.js';
import { versionFilename } from '../../../persistence/index.js';
import { estimateUtf8Tokens } from './token-estimator.js';
import {
  providerItemImageDescriptors,
  imageAccountingBytes,
  imageEstimatedTokens,
} from '../../../contracts/index.js';

export type AutonomousCompactionPolicy = {
  context_utilization_fraction: number;
  trigger_fraction: number;
  tail_fraction: number;
  snap: 'keep_straddler_verbatim' | 'compact_straddler';
};

export class PreparedCompactionCapacityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PreparedCompactionCapacityError';
  }
}

export function prepareCompaction(
  config: AutonomousCompactionPolicy,
  systemPrompt: string,
  tools: readonly ToolDefinition[],
  routeUsableInputTokens: number,
  requestedCompletionTokens: number,
): PreparedCompaction {
  const B = routeUsableInputTokens;
  if (!Number.isInteger(B) || B <= 0)
    throw new Error('routeUsableInputTokens must be a positive integer.');
  if (
    !Number.isFinite(config.context_utilization_fraction) ||
    !(config.context_utilization_fraction > 0 && config.context_utilization_fraction <= 1)
  )
    throw new Error('compaction.context_utilization_fraction must be finite, > 0 and <= 1.');
  if (!(config.trigger_fraction > 0 && config.trigger_fraction <= 1))
    throw new Error('compaction.trigger_fraction must be > 0 and <= 1.');
  if (!(config.tail_fraction >= 0 && config.tail_fraction <= config.trigger_fraction))
    throw new Error(
      'compaction.tail_fraction must satisfy 0 <= tail_fraction <= trigger_fraction.',
    );
  const requested = requestedCompletionTokens;
  if (!Number.isInteger(requested) || requested < 1)
    throw new Error('compaction requestedCompletionTokens must be a positive integer.');
  const tailBudgetTokens = Math.floor(B * config.tail_fraction);
  const triggerLineTokens = Math.floor(B * config.trigger_fraction);
  const estimatedStaticTokens = estimateCanonicalStaticTokens(systemPrompt, tools);
  const triggerMessageThreshold = triggerLineTokens - estimatedStaticTokens;
  const canonicalMessageHardCeiling = B - estimatedStaticTokens;
  const capacityDiagnostic = `Prompt/tool surface does not fit the route usable-input capacity (route_usable_input_tokens=${B}, estimated_static_tokens=${estimatedStaticTokens}, requested_completion_tokens=${requested}, trigger_message_threshold=${triggerMessageThreshold}, canonical_message_hard_ceiling=${canonicalMessageHardCeiling}). Select a larger-window route or reduce the prompt/tool surface.`;
  if (
    !Number.isFinite(estimatedStaticTokens) ||
    estimatedStaticTokens < 0 ||
    triggerLineTokens <= 0 ||
    triggerMessageThreshold > canonicalMessageHardCeiling
  ) {
    throw new Error(capacityDiagnostic);
  }
  if (triggerMessageThreshold <= 0 || canonicalMessageHardCeiling <= 0) {
    throw new PreparedCompactionCapacityError(capacityDiagnostic);
  }
  return {
    routeUsableInputTokens: B,
    requestedCompletionTokens: requested,
    triggerLineTokens,
    estimatedStaticTokens,
    triggerMessageThreshold,
    canonicalMessageHardCeiling,
    tailBudgetTokens,
    triggerFraction: config.trigger_fraction,
    contextUtilizationFraction: config.context_utilization_fraction,
    tailFraction: config.tail_fraction,
    snap: config.snap,
  };
}

function estimateCanonicalStaticTokens(
  systemPrompt: string,
  tools: readonly ToolDefinition[],
): number {
  return estimateUtf8Tokens(systemPrompt) + estimateUtf8Tokens(JSON.stringify(tools));
}

export function shouldCompact(input: PreparedLlmInvocationInput): boolean {
  const budget = input.preparedCompaction;
  const estimatedMessageTokens = input.providerConversation.messages.reduce(
    (sum, item) => sum + estimateProviderItemTokens(item),
    0,
  );
  return estimatedMessageTokens >= budget.triggerMessageThreshold;
}

export type CompactionStrategy =
  'preventive' | 'authoritative_context_recovery' | 'local_exact_admission';
export type CompactionProgressCallbacks = Readonly<{
  foldStarted(): void;
  foldCompleted(): void;
  foldFailed(): void;
}>;
export type CompactionResult =
  | {
      kind: 'compacted';
      providerConversation: ProviderConversationProjection;
      estimatedProviderMessageTokens: number;
      summaryRefusal: Readonly<{ summaryInputId: string }> | null;
    }
  | {
      kind: 'no_smaller_projection';
      rejectedEstimatedProviderMessageTokens: number;
      smallestCandidateEstimatedProviderMessageTokens: number | null;
    };

type CompactionConstructionReason =
  | 'empty_output'
  | 'tool_calls'
  | 'incomplete_output'
  | 'request_context_capacity'
  | 'fold_limit'
  | 'no_reduction'
  | 'residual_capacity';

export class CompactionSummaryConstructionError extends Error {
  readonly reason: CompactionConstructionReason;
  readonly invocationCount: number;
  readonly invocationLimit: number;
  readonly correctionCount: number;
  readonly correctionLimit = 1;

  constructor(args: {
    reason: CompactionConstructionReason;
    invocationCount: number;
    invocationLimit?: number;
    correctionCount: number;
    summaryBytes?: number | null;
    summaryTargetBytes?: number;
    projectionTokens?: number;
    projectionCeiling?: number;
    cause: unknown;
  }) {
    const measurements = [
      args.summaryBytes !== undefined && args.summaryBytes !== null
        ? `summary_bytes=${args.summaryBytes}`
        : null,
      args.summaryTargetBytes !== undefined
        ? `summary_target_bytes=${args.summaryTargetBytes}`
        : null,
      args.projectionTokens !== undefined ? `projection_tokens=${args.projectionTokens}` : null,
      args.projectionCeiling !== undefined ? `projection_ceiling=${args.projectionCeiling}` : null,
    ].filter((value): value is string => value !== null);
    super(
      `Compaction summary construction failed: reason=${args.reason}, invocation_count=${args.invocationCount}, invocation_limit=${args.invocationLimit ?? 16}, correction_count=${args.correctionCount}, correction_limit=1${measurements.length ? `, ${measurements.join(', ')}` : ''}.`,
      { cause: args.cause },
    );
    this.name = 'CompactionSummaryConstructionError';
    this.reason = args.reason;
    this.invocationCount = args.invocationCount;
    this.invocationLimit = args.invocationLimit ?? 16;
    this.correctionCount = args.correctionCount;
  }
}

export class CompactionAppendError extends Error {
  constructor(cause: unknown) {
    super('Failed to append canonical context compaction.', { cause });
    this.name = 'CompactionAppendError';
  }
}

export type CompactArgs = {
  strategy: CompactionStrategy;
  summaryRefusal: Readonly<{ summaryInputId: string }> | null;
  conversations: ConversationFileContext;
  input: PreparedLlmInvocationInput;
  summarizerProvider: SummarizerProviderPort;
  signal: AbortSignal;
  progress: CompactionProgressCallbacks;
  assertEvidenceOwner?: () => void;
  observeWait?: ObserveProviderWait;
  publication?: CompactionPublicationOptions;
};
export const LOCAL_OMISSION_SUMMARY =
  'Earlier compactable conversation narrative and accumulated summary were omitted from active memory without semantic preservation. This notice does not establish tool effects, completion, approval, or authorization. Retained instructions and canonical facts still apply. Missing task context may require ordinary authorized card, record, or source reads; retained history is not automatically restored to this context.';
type Candidate = {
  history: CompactedHistory;
  cutoffSourceIndex: number;
  cutoffMessageId: string;
  providerConversation: ProviderConversationProjection;
  estimatedProviderMessageTokens: number;
  composedProviderConversationAccountingBytes: number;
};

export async function compact(args: CompactArgs): Promise<CompactionResult> {
  args.signal.throwIfAborted();
  const projectRoot = args.conversations.projectRoot;
  const sessionId = args.input.sessionId;
  const budget = args.input.preparedCompaction;
  const segment = readCurrentConversationSegment(projectRoot, sessionId);
  const rejectedEstimatedProviderMessageTokens = estimateProviderConversationTokens(
    args.input.providerConversation,
  );
  const rejectedComposedProviderConversationAccountingBytes =
    composedProviderConversationAccountingBytes(args.input.providerConversation);
  if (!segment) {
    if (args.summaryRefusal)
      throw new SummaryPolicyRefusalError(args.summaryRefusal.summaryInputId, undefined);
    if (args.strategy === 'preventive')
      throw new Error(`Conversation '${sessionId}' has no current segment to compact.`);
    return {
      kind: 'no_smaller_projection',
      rejectedEstimatedProviderMessageTokens,
      smallestCandidateEstimatedProviderMessageTokens: null,
    };
  }
  const conversation = segment.conversation;
  assertFreshCompactionProjection(args.input, conversation);
  const sourceRows = conversation.sourceRows;
  const sourceVersion = segment.entry.version;
  const operationProtection = selectConversationProtection({
    inherited: conversation.inheritedContext?.protectedPrompts ?? [],
    rows: sourceRows,
    sourceVersion,
    cutoffCount: sourceRows.length,
  });
  const classified = classifyConversationRounds(conversation);
  const successorIdentity = allocateSuccessorIdentity(segment.entry.version);
  let smallestCandidateEstimatedProviderMessageTokens: number | null = null;
  const endpoints = selectedCoverageEndpoints(
    conversation,
    classified,
    budget.tailBudgetTokens,
    budget.snap,
  );
  const summaries = args.summaryRefusal
    ? null
    : createSequentialRefineAccumulator({
        conversation,
        inheritedHistory: conversation.effectiveCompactedHistory,
        preparedBlocks: composedPreparedBlocks(args.input.preparedContext),
        summarizerProvider: args.summarizerProvider,
        budget: { contextUtilizationFraction: budget.contextUtilizationFraction },
        signal: args.signal,
        progress: args.progress,
        observeWait: args.observeWait,
        assertEvidenceOwner: args.assertEvidenceOwner,
        protectedPrompts: operationProtection.activePrompts,
        releasedInheritedMessages: operationProtection.releasedInheritedMessages,
      });

  const candidateFor = async (
    cutoffCount: number,
    accumulator: NonNullable<typeof summaries>,
  ): Promise<Candidate | null> => {
    if (cutoffCount === 0) return null;
    if (cutoffCount <= accumulator.materializedThrough)
      throw new Error(
        `Compaction candidate cutoff ${cutoffCount} moved backward from materialized cutoff ${accumulator.materializedThrough}.`,
      );
    const summaryText = await accumulator.materializeThrough(cutoffCount);
    return candidateFromSummary(cutoffCount, summaryText);
  };

  const candidateFromSummary = (cutoffCount: number, summaryText: string): Candidate => {
    args.signal.throwIfAborted();
    const coveredRows = sourceRows.slice(0, cutoffCount);
    const successor = buildSuccessorHistory({
      conversation,
      sourceVersion,
      coveredRows,
      summaryText,
    });
    validateCompactedHistorySuccessor({
      source: conversation,
      sourceVersion,
      successor,
      coveredRows,
    });
    const cutoffSourceIndex = coveredRows.length - 1;
    const tail = sourceRows.slice(coveredRows.length);
    const seed: CompactedGenesisSeed = {
      id: successorIdentity.genesisId,
      timestamp: successorIdentity.timestamp,
      history: successor,
      latestRestartVersion: conversation.latestRestartVersion,
      sourceVersion,
      coveredThroughMessageId: coveredRows[cutoffSourceIndex]!.id,
    };
    const { inherited } = successorContinuation(conversation, coveredRows);
    const prospective = validateConversation(sessionId, tail, inherited, seed);
    const providerConversation = providerConversationProjection(
      prospective,
      composedPreparedBlocks(args.input.preparedContext),
      args.input.preparedContext.recordProjections,
      args.input.directRefusalReceipt,
    );
    const estimatedProviderMessageTokens = estimateProviderConversationTokens(providerConversation);
    smallestCandidateEstimatedProviderMessageTokens =
      smallestCandidateEstimatedProviderMessageTokens === null
        ? estimatedProviderMessageTokens
        : Math.min(smallestCandidateEstimatedProviderMessageTokens, estimatedProviderMessageTokens);
    const candidate = {
      history: successor,
      cutoffSourceIndex,
      cutoffMessageId: coveredRows[cutoffSourceIndex]!.id,
      providerConversation,
      estimatedProviderMessageTokens,
      composedProviderConversationAccountingBytes:
        composedProviderConversationAccountingBytes(providerConversation),
    };
    return candidate;
  };

  let candidate: Candidate | null = null;
  const completed: Candidate[] = [];
  let summaryRefusal = args.summaryRefusal;
  let expectedFailure: unknown = summaryRefusal
    ? new SummaryPolicyRefusalError(summaryRefusal.summaryInputId, undefined)
    : null;
  for (const endpoint of summaryRefusal ? [] : endpoints) {
    try {
      const evaluated = await candidateFor(endpoint, summaries!);
      if (!evaluated) continue;
      completed.push(evaluated);
      if (args.strategy === 'authoritative_context_recovery' && isTokenReduction(evaluated)) {
        candidate = evaluated;
        break;
      }
      if (
        args.strategy === 'preventive' &&
        isPreventiveCandidate(evaluated) &&
        evaluated.estimatedProviderMessageTokens <= budget.triggerMessageThreshold
      ) {
        candidate = evaluated;
        break;
      }
    } catch (error) {
      throwIfPublicationOutcomeUnknown(error);
      if (args.signal.aborted && error === args.signal.reason) throw error;
      if (!isExpectedRecoveryFailure(error)) throw error;
      expectedFailure = error;
      if (error instanceof SummaryPolicyRefusalError)
        summaryRefusal = { summaryInputId: error.summaryInputId };
      const retained = selectQualifying(completed);
      if (retained) candidate = retained;
      break;
    }
  }

  candidate ??= selectQualifying(completed);
  if (
    !candidate &&
    expectedFailure === null &&
    completed.length > 0 &&
    summaries?.canCorrectLatestFold
  ) {
    const reason = obstructionReason(completed.at(-1)!);
    try {
      const correctedSummary = await summaries.correctLatestFold(reason);
      const corrected = candidateFromSummary(summaries.materializedThrough, correctedSummary);
      completed.push(corrected);
      candidate = selectQualifying([corrected]);
      if (!candidate && args.strategy === 'preventive') expectedFailure = obstructionFor(corrected);
    } catch (error) {
      throwIfPublicationOutcomeUnknown(error);
      if (args.signal.aborted && error === args.signal.reason) throw error;
      if (!isExpectedRecoveryFailure(error)) throw error;
      expectedFailure = error;
      if (error instanceof SummaryPolicyRefusalError)
        summaryRefusal = { summaryInputId: error.summaryInputId };
      candidate = selectQualifying(completed);
    }
  }

  if (!candidate) {
    // Ordinary completed candidates always precede declared omission. Local
    // candidates use exactly the existing preferred then furthest safe cutoffs.
    for (const endpoint of endpoints) {
      const omitted = candidateFromSummary(endpoint, LOCAL_OMISSION_SUMMARY);
      if (selectQualifying([omitted])) {
        candidate = omitted;
        break;
      }
    }
  }

  if (!candidate) {
    if (expectedFailure instanceof SummaryPolicyRefusalError) throw expectedFailure;
    if (expectedFailure instanceof ProviderTurnFailure) throw expectedFailure;
    if (
      expectedFailure instanceof SummaryResultValidationError ||
      expectedFailure instanceof SummaryConstructionLimitError
    )
      throw constructionFailure(
        expectedFailure,
        summaries?.invocationCount ?? 0,
        summaries?.correctionCount ?? 0,
      );
    if (expectedFailure instanceof ProjectionObstruction)
      throw constructionFailure(
        expectedFailure,
        summaries?.invocationCount ?? 0,
        summaries?.correctionCount ?? 0,
      );
    if (args.strategy === 'preventive') {
      const obstruction =
        completed.length > 0
          ? obstructionFor(completed.at(-1)!)
          : new ProjectionObstruction('request_context_capacity');
      throw constructionFailure(
        obstruction,
        summaries?.invocationCount ?? 0,
        summaries?.correctionCount ?? 0,
      );
    }
    return {
      kind: 'no_smaller_projection',
      rejectedEstimatedProviderMessageTokens,
      smallestCandidateEstimatedProviderMessageTokens,
    };
  }
  args.signal.throwIfAborted();
  let published: ValidatedConversation;
  try {
    published = publishCompactedConversationSegment(
      args.conversations,
      sessionId,
      {
        identity: successorIdentity,
        history: candidate.history,
        cutoffSourceIndex: candidate.cutoffSourceIndex,
        cutoffMessageId: candidate.cutoffMessageId,
        continuation: successorContinuation(
          conversation,
          sourceRows.slice(0, candidate.cutoffSourceIndex + 1),
        ).continuation,
      },
      args.publication,
    );
  } catch (error) {
    throwIfPublicationOutcomeUnknown(error);
    throw new CompactionAppendError(error);
  }
  const providerConversation = providerConversationProjection(
    published,
    composedPreparedBlocks(args.input.preparedContext),
    args.input.preparedContext.recordProjections,
    args.input.directRefusalReceipt,
  );
  return {
    kind: 'compacted',
    providerConversation,
    estimatedProviderMessageTokens: estimateProviderConversationTokens(providerConversation),
    summaryRefusal,
  };

  function isTokenReduction(value: Candidate): boolean {
    return value.estimatedProviderMessageTokens < rejectedEstimatedProviderMessageTokens;
  }

  function isPreventiveCandidate(value: Candidate): boolean {
    return (
      isTokenReduction(value) &&
      value.estimatedProviderMessageTokens <= budget.canonicalMessageHardCeiling
    );
  }

  function selectQualifying(values: readonly Candidate[]): Candidate | null {
    const qualifying = values.filter((value) =>
      args.strategy === 'preventive'
        ? isPreventiveCandidate(value)
        : args.strategy === 'authoritative_context_recovery'
          ? isTokenReduction(value)
          : value.composedProviderConversationAccountingBytes <
            rejectedComposedProviderConversationAccountingBytes,
    );
    if (args.strategy === 'authoritative_context_recovery') return qualifying[0] ?? null;
    return qualifying.reduce<Candidate | null>((best, value) => {
      if (!best) return value;
      const valueSize =
        args.strategy === 'local_exact_admission'
          ? value.composedProviderConversationAccountingBytes
          : value.estimatedProviderMessageTokens;
      const bestSize =
        args.strategy === 'local_exact_admission'
          ? best.composedProviderConversationAccountingBytes
          : best.estimatedProviderMessageTokens;
      return valueSize < bestSize ||
        (valueSize === bestSize && value.cutoffSourceIndex > best.cutoffSourceIndex)
        ? value
        : best;
    }, null);
  }

  function obstructionReason(value: Candidate): 'no_reduction' | 'residual_capacity' {
    return args.strategy === 'preventive' &&
      value.estimatedProviderMessageTokens > budget.canonicalMessageHardCeiling
      ? 'residual_capacity'
      : 'no_reduction';
  }

  function obstructionFor(value: Candidate): ProjectionObstruction {
    const reason = obstructionReason(value);
    if (reason === 'residual_capacity')
      return new ProjectionObstruction(
        reason,
        value.estimatedProviderMessageTokens,
        budget.canonicalMessageHardCeiling,
      );
    if (args.strategy === 'local_exact_admission') return new ProjectionObstruction(reason);
    return new ProjectionObstruction(
      reason,
      value.estimatedProviderMessageTokens,
      rejectedEstimatedProviderMessageTokens - 1,
    );
  }
}

class ProjectionObstruction extends Error {
  constructor(
    readonly reason: 'request_context_capacity' | 'no_reduction' | 'residual_capacity',
    readonly projectionTokens?: number,
    readonly projectionCeiling?: number,
  ) {
    super(reason);
    this.name = 'ProjectionObstruction';
  }
}

function isExpectedRecoveryFailure(error: unknown): boolean {
  if (
    error instanceof SummaryResultValidationError ||
    error instanceof SummaryConstructionLimitError ||
    error instanceof SummaryPolicyRefusalError ||
    error instanceof ProjectionObstruction
  )
    return true;
  return (
    error instanceof ProviderTurnFailure &&
    error.failure_phase === 'provider_attempt' &&
    error.provider_exchanges[0]?.status === 'error' &&
    error.originalFailure instanceof LlmRequestError &&
    (error.originalFailure.failure.kind === 'output_token_limit_exceeded' ||
      error.originalFailure.failure.kind === 'input_context_exhausted')
  );
}

function constructionFailure(
  cause: SummaryResultValidationError | SummaryConstructionLimitError | ProjectionObstruction,
  invocationCount: number,
  correctionCount: number,
): CompactionSummaryConstructionError {
  if (cause instanceof SummaryResultValidationError)
    return new CompactionSummaryConstructionError({
      reason: cause.reason,
      invocationCount,
      correctionCount,
      summaryBytes: cause.summaryBytes,
      summaryTargetBytes: SUMMARY_OUTPUT_TARGET_BYTES,
      cause,
    });
  if (cause instanceof SummaryConstructionLimitError)
    return new CompactionSummaryConstructionError({
      reason: cause.reason,
      invocationCount: cause.invocationCount,
      invocationLimit: cause.invocationLimit,
      correctionCount,
      cause,
    });
  return new CompactionSummaryConstructionError({
    reason: cause.reason,
    invocationCount,
    correctionCount,
    projectionTokens: cause.projectionTokens,
    projectionCeiling: cause.projectionCeiling,
    cause,
  });
}

function allocateSuccessorIdentity(sourceVersion: number): CompactionSuccessorIdentity {
  const segmentVersion = sourceVersion + 1;
  return {
    genesisId: randomUUID(),
    segmentVersion,
    entryId: randomUUID(),
    timestamp: new Date().toISOString(),
    filename: versionFilename(segmentVersion, randomUUID()),
  };
}

function selectedCoverageEndpoints(
  conversation: ValidatedConversation,
  classified: ReturnType<typeof classifyConversationRounds>,
  tailBudgetTokens: number,
  snap: AutonomousCompactionPolicy['snap'],
): readonly number[] {
  const rounds = classified.rounds;
  const newest = rounds.at(-1);
  let base: number;
  if (newest && newest.estimated_tokens > tailBudgetTokens) {
    let retained = 0;
    let firstRetained = newest.rows.length;
    for (let index = newest.rows.length - 1; index >= 0 && retained < tailBudgetTokens; index--) {
      retained += newest.rows[index]!.estimated_tokens;
      firstRetained = index;
    }
    const desiredBase = conversation.sourceRows.length - newest.rows.length + firstRetained;
    base = 0;
    for (let index = conversation.safeSourcePrefixEnds.length - 1; index >= 0; index--) {
      const end = conversation.safeSourcePrefixEnds[index]!;
      if (end <= desiredBase) {
        base = end;
        break;
      }
    }
  } else {
    let retained = 0;
    let firstRetained = rounds.length;
    for (let index = rounds.length - 1; index >= 0; index--) {
      const round = rounds[index]!;
      if (retained + round.estimated_tokens <= tailBudgetTokens) {
        retained += round.estimated_tokens;
        firstRetained = index;
        continue;
      }
      if (snap === 'keep_straddler_verbatim') firstRetained = index;
      break;
    }
    const desiredBase =
      classified.preamble.length +
      rounds.slice(0, firstRetained).reduce((count, round) => count + round.rows.length, 0);
    base = conversation.safeSourcePrefixEnds.includes(desiredBase) ? desiredBase : 0;
  }
  const furthest = conversation.safeSourcePrefixEnds.at(-1) ?? 0;
  const endpoints = [base, furthest].filter(
    (value, index, values) => value > 0 && (index === 0 || value > values[index - 1]!),
  );
  return Object.freeze(endpoints);
}

function assertFreshCompactionProjection(
  input: PreparedLlmInvocationInput,
  conversation: ValidatedConversation,
): void {
  const fresh = providerConversationProjection(
    conversation,
    composedPreparedBlocks(input.preparedContext),
    input.preparedContext.recordProjections,
    input.directRefusalReceipt,
  );
  if (
    providerConversationFingerprint(fresh) !==
    providerConversationFingerprint(input.providerConversation)
  )
    throw new Error(
      `Compaction rejected provider projection is stale: it is not the exact effective projection of the freshly read conversation '${conversation.sourceSessionId}'.`,
    );
}

function providerConversationFingerprint(projection: ProviderConversationProjection): string {
  return JSON.stringify([
    projection.sourceSessionId,
    projection.messages.map((item) =>
      item.kind === 'synthetic_context'
        ? [
            item.kind,
            item.origin,
            item.block_identity,
            item.role,
            item.content,
            ...(item.contentBlocks
              ? [
                  item.contentBlocks.map((block) =>
                    block.type === 'image'
                      ? { type: 'image', image: block.image.descriptor }
                      : block,
                  ),
                ]
              : []),
          ]
        : [
            item.id,
            item.role,
            item.kind,
            item.content,
            item.tool ?? null,
            item.tool_call_id ?? null,
          ],
    ),
  ]);
}

function composedProviderConversationAccountingBytes(
  projection: ProviderConversationProjection,
): number {
  return (
    Buffer.byteLength(
      JSON.stringify(
        projection.messages.map((item) =>
          item.kind === 'synthetic_context'
            ? [item.kind, item.origin, item.block_identity, item.role, item.content]
            : [item.id, item.role, item.kind, item.content],
        ),
      ),
      'utf8',
    ) +
    projection.messages
      .flatMap(providerItemImageDescriptors)
      .reduce((sum, image) => sum + imageAccountingBytes(image), 0)
  );
}

function buildSuccessorHistory(args: {
  conversation: ValidatedConversation;
  sourceVersion: number;
  coveredRows: readonly AgentMessage[];
  summaryText: string;
}): CompactedHistory {
  const protection = selectConversationProtection({
    inherited: args.conversation.inheritedContext?.protectedPrompts ?? [],
    rows: args.conversation.sourceRows,
    sourceVersion: args.sourceVersion,
    cutoffCount: args.coveredRows.length,
  });
  return compactedHistorySchema.parse({
    summaryText: args.summaryText,
    protectedPrompts: protection.protectedPrompts,
    requiredModelFacts: deriveRequiredModelFacts({
      inherited: args.conversation.inheritedContext?.requiredModelFacts ?? {
        latestRecovery: null,
        latestContentPolicyRefusal: null,
        latestRecordObservations: [],
      },
      coveredRows: args.coveredRows,
      source: args.conversation,
    }),
  });
}

function successorContinuation(
  conversation: ValidatedConversation,
  coveredRows: readonly AgentMessage[],
): {
  inherited: InheritedConversationActivation | undefined;
  continuation: ConversationContinuation;
} {
  const cutoffId = coveredRows.at(-1)!.id;
  const round = conversation.rounds.find((candidate) =>
    candidate.rows.some((row) => row.id === cutoffId),
  );
  if (!round) throw new Error('Compaction cutoff does not identify a validated canonical round.');
  const coveredIds = new Set(coveredRows.map((row) => row.id));
  const fullyCovered = round.rows.every((row) => coveredIds.has(row.id));
  if (fullyCovered && round.state === 'closed')
    return { inherited: undefined, continuation: { kind: 'between_rounds' } };
  const activation =
    round.activation.source === 'row'
      ? {
          marker_id: round.activation.message.id,
          input_id: JSON.parse(round.activation.message.content).input_id as string,
        }
      : { marker_id: round.activation.marker_id, input_id: round.activation.input_id };
  const activeSegmentKind = coveredSegmentKinds(round, coveredIds).at(-1) ?? 'initial';
  return {
    inherited: {
      markerId: activation.marker_id,
      inputId: activation.input_id,
      activeSegmentKind,
      startOrdinal: 0,
    },
    continuation: {
      kind: 'inherited_open_round',
      activation,
      active_segment_kind: activeSegmentKind,
    },
  };
}

function coveredSegmentKinds(
  round: SourceRound,
  coveredIds: ReadonlySet<string>,
): ('initial' | 'repair')[] {
  const kinds: ('initial' | 'repair')[] = [];
  for (const segment of round.segments) {
    if (segment.rows.some((row) => coveredIds.has(row.id))) kinds.push(segment.kind);
  }
  return kinds;
}

function estimateProviderConversationTokens(projection: ProviderConversationProjection): number {
  return projection.messages.reduce((sum, item) => sum + estimateProviderItemTokens(item), 0);
}

function estimateProviderItemTokens(
  item: ProviderConversationProjection['messages'][number],
): number {
  return item.kind === 'synthetic_context'
    ? Math.max(
        1,
        estimateUtf8Tokens(
          `${item.role} ${item.kind} ${item.origin} ${item.block_identity} ${item.content}`,
        ),
      ) +
        providerItemImageDescriptors(item).reduce(
          (sum, image) => sum + imageEstimatedTokens(image),
          0,
        )
    : estimateMessageTokens(item);
}
