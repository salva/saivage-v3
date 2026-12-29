import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  ToolResultSchema,
  type ValidatedConversation,
  ProviderTurnFailure,
  type LlmCompleteResult,
  type ProviderTurnCompletion,
  type ProviderWait,
  type ObserveProviderWait,
  type PublishIntermediateFailure,
  type Candidate,
  candidatesEqual,
} from '../../contracts/index.js';
import { checkProviderAttempt, currentProviderAttempt } from './provider-settlement.js';
import {
  AdmittedProviderTurnFailure,
  LocalExactAdmissionError,
  localAdmissionFailureReason,
  projectAdmissionDiagnostics,
  type AdmittedRecoveryPreparation,
  type OrdinaryAdmittedExecution,
  type OrdinaryPrimaryRequestAdmission,
  type PinnedAdmittedContentPolicyRequest,
  type PinnedContentPolicyPreflight,
  type SuspendedAdmittedExecution,
} from '../../contracts/index.js';
import { LlmRequestError, type LlmTransportFailure } from '../../contracts/index.js';
import {
  COMPACTION_SUMMARY_BLOCKED_SUMMARY,
  CONTENT_POLICY_REFUSAL_BLOCKED_SUMMARY,
  compactionSummaryBlockedResultSchema,
  cardParentId,
  contentPolicyRefusalBlockedResultSchema,
  contentPolicyEvidenceUrl,
  conversationSessionIdentity,
  parseConversationSessionId,
  type CompactionSummaryBlockedResult,
  type ContentPolicyRefusalBlockedResult,
  type ConversationSessionId,
  type RuntimeOwnedBlockedResult,
} from '../../schemas/index.js';
import {
  buildContentPolicyRefusalMessage,
  buildContentPolicyRetryMessage,
} from './content-policy-messages.js';
import type { CardId } from '../../schemas/index.js';
import type {
  CanonicalLlmInvocationInput,
  DirectRefusalReceipt,
  LlmInvocationInput,
  PreparedLlmInvocationInput,
  RecordContextSupplier,
} from './llm-invocation.js';
import {
  appendLlmTurnError,
  appendLlmTurnMessageBatch,
  appendLlmTurnStarted,
  appendLlmTurnToolCallBatch,
  appendToolResults,
  buildModelRepairMessage,
  buildSettledToolResult,
  selectInvocationResultPolicy,
  type InvocationResultPolicy,
  type SettledToolResultFacts,
} from './llm-delivery-log.js';
import {
  buildUserContextMessage,
  providerConversationProjection,
  type ProviderVisibleUserContextMessage,
} from './conversation-session.js';
import {
  appendConversationBatch,
  publishProjectNoticeCursor,
  readConversation,
  selectProjectNotices,
  type ConversationFileContext,
  type ProjectNoticePosition,
} from '../../persistence/session-api.js';
import type { ToolSettlementInput } from '../../tools/tool-api.js';
import { composedPreparedBlocks, withPreparedRecords } from './context/context-blocks.js';
import { projectNoticeBlock } from './context/project-notices.js';
import type { RuntimeGate } from '../runtime-gate.js';
import { deferred, type Deferred } from './deferred.js';
import {
  InvocationLifecycle,
  type InvocationJoinOutcome,
  type InvocationLease,
} from './invocation-lifecycle.js';
import type {
  ProviderExchangeAttempt,
  ProviderExchangePublicationContext,
} from '../../contracts/index.js';
import {
  CompactionAppendError,
  CompactionSummaryConstructionError,
  type CompactArgs,
  type CompactionResult,
  type CompactionStrategy,
} from './compaction/compactor.js';
import { SummaryPolicyRefusalError, type SummarizerProviderPort } from './compaction/summarizer.js';
import type {
  ChildInvocationReservation,
  CompactionProgress,
  ExactWaitBarrier,
  ExecutingLlmActivity,
  ExternalAndProcessWaits,
  LlmToolInvocationContext,
  ToolInvocationIdentity,
} from './executing-llm-snapshot.js';
import { ChildInvocationLease } from './child-invocation-wait.js';
import {
  PublicationOutcomeUnknownError,
  type ApplicationFatalPort,
} from '../../contracts/index.js';
import { isValidToolTurn } from '../../contracts/index.js';

export type LLMActorOutcome =
  | { type: 'result'; agentId: string; result: Extract<LlmCompleteResult, { kind: 'message' }> }
  | ToolTurn
  | { type: 'blocked'; agentId: string; result: RuntimeOwnedBlockedResult }
  | { type: 'error'; agentId: string; error: string };

export class LastChanceSummaryProviderUnavailableError extends Error {
  constructor(cause: ProviderTurnFailure) {
    super('Provider unavailable while constructing the last-chance compaction summary.', { cause });
    this.name = 'LastChanceSummaryProviderUnavailableError';
  }
}

function requiredProjectionInputs(input: CanonicalLlmInvocationInput) {
  if (!input.preparedCompaction)
    throw new Error(`Persisted LLM invocation '${input.inputId}' has no prepared context blocks.`);
  return [
    composedPreparedBlocks(input.preparedContext),
    input.preparedContext.recordProjections,
    input.directRefusalReceipt,
  ] as const;
}

const directRefusalClaim = z.object({
  outcome: z.literal('blocked'),
  result: z.object({ kind: z.literal('content-policy-refusal') }),
});
const directRefusalData = directRefusalClaim.extend({
  card_id: z.string(),
  result: contentPolicyRefusalBlockedResultSchema,
});

function selectDirectRefusal(
  conversation: ValidatedConversation,
  turn: ToolTurn,
  parentId: CardId,
): DirectRefusalReceipt | undefined {
  for (const call of conversation.calls) {
    if (call.sourceInputId !== turn.inputId || call.toolName !== 'activate_card') continue;
    const slot = turn.slots[call.message.block_index]!;
    if (slot.toolCallId !== call.toolCallId || slot.toolName !== call.toolName)
      throw new Error('Activation receipt does not match the parked tool slot.');
    if (call.resultSourceIndex === null) throw new Error('Unsettled activation at continuation.');
    const row = conversation.sourceRows[call.resultSourceIndex]!;
    if (
      row.context_policy.kind !== 'tool_result' ||
      row.context_policy.settlement_origin !== 'executed'
    )
      continue;
    const receipt = ToolResultSchema.parse(JSON.parse(row.content));
    if (!receipt.success || !directRefusalClaim.safeParse(receipt.data).success) continue;
    const { card_id, result } = directRefusalData.parse(receipt.data);
    if (
      conversationSessionIdentity(result.session_id).cardId !== card_id ||
      JSON.parse(slot.toolCallArguments).card_id !== card_id ||
      cardParentId(card_id) !== parentId ||
      result.evidence_url !== contentPolicyEvidenceUrl(result.session_id, result.marker_id)
    )
      throw new Error('Direct activation refusal does not match the invoked child or evidence.');
    return Object.freeze({ resultRowId: row.id, cardId: card_id, result: Object.freeze(result) });
  }
}

export interface LLMProviderPort {
  preparePrimaryRequestAdmission(
    input: PreparedLlmInvocationInput,
    signal: AbortSignal,
  ): Promise<OrdinaryPrimaryRequestAdmission>;
  executeAdmittedWithRecovery(
    admission: OrdinaryAdmittedExecution,
    publish: PublishIntermediateFailure,
    signal: AbortSignal,
    observeWait?: ObserveProviderWait,
  ): Promise<ProviderTurnCompletion>;
  prepareAdmittedRecovery(
    args: Readonly<{
      suspension: SuspendedAdmittedExecution;
      input: PreparedLlmInvocationInput;
      signal: AbortSignal;
    }>,
  ): Promise<AdmittedRecoveryPreparation>;
  resumeAdmittedExecution(
    preparation: AdmittedRecoveryPreparation,
    publish: PublishIntermediateFailure,
    signal: AbortSignal,
    observeWait?: ObserveProviderWait,
  ): Promise<ProviderTurnCompletion>;
  preflightPinnedContentPolicyRequest(
    input: LlmInvocationInput,
    signal: AbortSignal,
  ): Promise<PinnedContentPolicyPreflight>;
  executePinnedContentPolicyRequest(
    preflight: PinnedAdmittedContentPolicyRequest,
    diagnosticContext: { attemptIndex: number },
    publish: PublishIntermediateFailure,
    signal: AbortSignal,
    observeWait?: ObserveProviderWait,
  ): Promise<ProviderTurnCompletion>;
  projectProviderExchange?(
    ownerSessionId: ConversationSessionId,
    purpose: 'primary',
    sourceInputId: string,
    attempt: ProviderExchangeAttempt,
    context: ProviderExchangePublicationContext,
  ): void;
}

export interface CompactorPort {
  shouldCompact(input: PreparedLlmInvocationInput): boolean;
  compact(args: CompactArgs): Promise<CompactionResult>;
}

export type LlmTerminalHandoff = (
  terminal: Readonly<{
    input: CanonicalLlmInvocationInput;
    outcome: Extract<LLMActorOutcome, { type: 'result' | 'blocked' | 'error' }>;
  }>,
) => void;

type Callbacks = Readonly<{
  terminal: LlmTerminalHandoff;
  recordContextSupplier?: RecordContextSupplier;
}>;
export type ToolTurn = Readonly<{
  type: 'tool_turn';
  agentId: string;
  inputId: string;
  slots: readonly ToolSlot[];
}>;
export type ToolWave = readonly Readonly<{ slot: ToolSlot; settlement: ToolSettlementInput }>[];
export type ToolSlot = Readonly<{
  index: number;
  sourceInputId: string;
  toolCallId: string;
  toolName: string;
  toolCallArguments: string;
  resultPolicy: InvocationResultPolicy;
}>;
type Disposition =
  | { kind: 'open' }
  | { kind: 'continuation_closed'; reason: unknown }
  | { kind: 'graceful_cancellation'; reason: unknown }
  | { kind: 'disposed'; reason: unknown };
type InvocationOperation = {
  nextAttemptIndex: number;
  publish: PublishIntermediateFailure;
  summaryRefusal: Readonly<{ summaryInputId: string }> | null;
  providerWait: ProviderWait | null;
  observeWait: ObserveProviderWait;
  input: CanonicalLlmInvocationInput;
  readonly continuationRoutePass: CanonicalLlmInvocationInput['routePass'];
  callbacks: Callbacks;
  result: Deferred<LLMActorOutcome>;
  settlement: Deferred<void>;
  signal: AbortSignal;
  lease: InvocationLease | null;
  completionPersistenceEntered: boolean;
  providerBoundaryEntered: boolean;
  turnStartedPersisted: boolean;
  disposition: Disposition;
};
type ParkedOperation = {
  input: CanonicalLlmInvocationInput;
  callbacks: Callbacks;
  outcome: ToolTurn;
  cursor: number;
  disposition: Disposition;
  entered: number;
  childLease: ChildInvocationLease | null;
};
type RetainedOperation = {
  input: CanonicalLlmInvocationInput;
  callbacks: Callbacks;
  outcome: Extract<LLMActorOutcome, { type: 'result' }>;
  disposition: Disposition;
};
type ToolSettlementBase = {
  parked: ParkedOperation;
  settlement: Deferred<void>;
  disposal: { reason: unknown } | null;
};
type OrdinaryToolSettlementOperation = ToolSettlementBase & {
  kind: 'ordinary_continuation';
  result: Deferred<{ outcome: LLMActorOutcome; settled: SettledToolResultFacts[] }>;
};
type NoContinuationToolSettlementOperation = ToolSettlementBase & {
  kind: 'no_continuation';
  result: Deferred<SettledToolResultFacts[]>;
};
type ToolSettlementOperation =
  OrdinaryToolSettlementOperation | NoContinuationToolSettlementOperation;
type RepairOperation = {
  retained: RetainedOperation;
  result: Deferred<LLMActorOutcome>;
  settlement: Deferred<void>;
  disposition: Disposition;
};
type ConversationPhase =
  | { kind: 'idle'; disposition: Disposition }
  | { kind: 'arming'; operation: InvocationOperation }
  | { kind: 'invoking'; operation: InvocationOperation }
  | { kind: 'waiting_tool'; operation: ParkedOperation }
  | { kind: 'settling_tool'; operation: ToolSettlementOperation }
  | { kind: 'retained_text'; operation: RetainedOperation }
  | { kind: 'repairing_text'; operation: RepairOperation };

type ConversationDisposalDisposition =
  'revoked_before_owned_completion' | 'joining_owned_completion';
export type LLMToolContinuationContextHook = (
  continuationInputId: string,
) =>
  { messages: readonly ProviderVisibleUserContextMessage[]; afterAppend?: () => void } | undefined;
type ConversationLLMActorPurpose = Readonly<
  { kind: 'autonomous-card'; cardId: CardId } | { kind: 'global-agent' }
>;
type ConversationLLMActorCommonArgs = Readonly<{
  agentId: string;
  provider: LLMProviderPort;
  conversations: ConversationFileContext;
  compactor: CompactorPort;
  summarizerProvider: SummarizerProviderPort;
  runtimeProjectionChanged?: (change?: 'wait-only') => void;
  fatalPort: ApplicationFatalPort;
}>;
type ConversationLLMActorArgs = ConversationLLMActorCommonArgs &
  (
    | Readonly<{ purpose: { kind: 'autonomous-card'; cardId: CardId }; gate: RuntimeGate }>
    | Readonly<{ purpose: { kind: 'global-agent' }; gate?: never }>
  );

export class ConversationLLMActor {
  readonly agentId: ConversationSessionId;
  readonly purpose: ConversationLLMActorPurpose;
  readonly provider: LLMProviderPort;
  readonly #cardGate: RuntimeGate | null;
  readonly conversations: ConversationFileContext;
  readonly compactor: CompactorPort;
  readonly summarizerProvider: SummarizerProviderPort;
  readonly runtimeProjectionChanged?: (change?: 'wait-only') => void;
  readonly #fatalPort: ApplicationFatalPort;
  readonly #invocations = new InvocationLifecycle();
  #phase: ConversationPhase = { kind: 'idle', disposition: { kind: 'open' } };
  #executingActivity: ExecutingLlmActivity = Object.freeze({ mode: 'active', barrier: null });
  #compactionProgress: CompactionProgress | null = null;
  #compactionOwner: InvocationOperation | null = null;
  #localReads: Promise<void> | null = null;

  constructor(args: ConversationLLMActorArgs) {
    this.agentId = parseConversationSessionId(args.agentId);
    const identity = conversationSessionIdentity(this.agentId);
    switch (args.purpose.kind) {
      case 'autonomous-card':
        if (identity.cardId !== args.purpose.cardId)
          throw new Error(
            `Autonomous-card LLM actor purpose '${args.purpose.cardId}' does not match session '${this.agentId}'.`,
          );
        this.#cardGate = (
          args as Extract<ConversationLLMActorArgs, { purpose: { kind: 'autonomous-card' } }>
        ).gate;
        break;
      case 'global-agent':
        if (identity.cardId !== null)
          throw new Error(
            `Global-agent LLM actor requires a global session, received '${this.agentId}'.`,
          );
        this.#cardGate = null;
        break;
    }
    this.purpose = Object.freeze(args.purpose);
    this.provider = args.provider;
    this.conversations = args.conversations;
    this.compactor = args.compactor;
    this.summarizerProvider = args.summarizerProvider;
    this.runtimeProjectionChanged = args.runtimeProjectionChanged;
    this.#fatalPort = args.fatalPort;
  }

  turn(
    input: PreparedLlmInvocationInput,
    signal: AbortSignal | undefined,
    terminal: LlmTerminalHandoff,
    recordContextSupplier?: RecordContextSupplier,
  ): Promise<LLMActorOutcome> {
    if (!input.preparedCompaction)
      return rejected(new Error(`LLMActor '${this.agentId}' requires prepared compaction.`));
    if (input.agentId !== this.agentId)
      return rejected(
        new Error(`Input ${input.inputId} targets ${input.agentId}, not ${this.agentId}.`),
      );
    const phase = this.#phase;
    if (phase.kind !== 'idle' && phase.kind !== 'retained_text')
      return rejected(
        new Error(`LLMActor '${this.agentId}' cannot start a new turn while '${phase.kind}'.`),
      );
    const disposition = phase.kind === 'idle' ? phase.disposition : phase.operation.disposition;
    if (disposition.kind !== 'open')
      return rejected(new Error(`LLMActor '${this.agentId}' invocation admission is closed.`));
    return this.#arm(input, signal, { terminal, recordContextSupplier }, disposition);
  }

  waitingToolInput(outcome: ToolTurn): CanonicalLlmInvocationInput {
    return this.#requireParked(outcome).input;
  }

  async joinLocalReads<T>(turn: ToolTurn, launch: () => Promise<T>): Promise<T> {
    if (this.#requireParked(turn).entered || this.#localReads)
      throw new Error('Tool wave already entered.');
    const drain = deferred<void>();
    this.#localReads = drain.promise;
    try {
      const results = await launch();
      this.#localReads = null;
      drain.resolve();
      return results;
    } catch (error) {
      this.#deliverPublicationFatal(error);
      this.#localReads = null;
      drain.resolve();
      throw error;
    }
  }

  deliverToolFatal(error: unknown): void {
    this.#deliverPublicationFatal(error);
  }

  executingActivity(): ExecutingLlmActivity {
    const lease = this.#parkedOperation()?.childLease;
    if (lease?.isWaitingBarrier())
      return Object.freeze({
        mode: 'waiting',
        barrier: Object.freeze({ kind: 'child', relationship: lease.relationship }),
      });
    return this.#executingActivity;
  }

  compactionProgress(): CompactionProgress | null {
    return this.#compactionProgress;
  }

  providerWait(): ProviderWait | null {
    const phase = this.#phase;
    return phase.kind === 'invoking' ? phase.operation.providerWait : null;
  }

  resetExecutingActivity(): void {
    if (this.#executingActivity.mode === 'waiting' || this.#parkedOperation()?.childLease)
      throw new Error(`LLMActor '${this.agentId}' cannot reset activity while waiting.`);
    this.#executingActivity = Object.freeze({ mode: 'active', barrier: null });
    this.runtimeProjectionChanged?.();
  }

  toolInvocationContext(
    outcome: ToolTurn,
    slot: ToolSlot,
    read: boolean,
  ): LlmToolInvocationContext {
    const parked = this.#requireParked(outcome);
    if (parked.disposition.kind !== 'open') throw parked.disposition.reason;
    if (
      slot !== outcome.slots[parked.cursor + parked.entered] ||
      read !== (this.#localReads !== null) ||
      parked.entered >= (read ? 2 : 1)
    )
      throw new Error('Tool slot is not current.');
    parked.entered++;
    const assertSerial = () => {
      this.#requireExactParked(parked);
      if (read || slot !== outcome.slots[parked.cursor] || parked.disposition.kind !== 'open')
        throw new Error('Tool invocation cannot acquire a wait.');
    };
    const identity = Object.freeze({
      sessionId: this.agentId,
      sourceInputId: slot.sourceInputId,
      toolCallId: slot.toolCallId,
      toolName: slot.toolName,
    });
    const waits = this.#externalAndProcessWaits(identity, parked, assertSerial);
    const childInvocation: ChildInvocationReservation = Object.freeze({
      identity,
      reserveChild: (childCardId: string) => {
        assertSerial();
        if (parked.childLease) {
          if (parked.childLease.childCardId !== childCardId)
            throw new Error(
              `Tool call '${identity.toolCallId}' already reserved child '${parked.childLease.childCardId}'.`,
            );
          return parked.childLease;
        }
        if (this.#executingActivity.mode !== 'active')
          throw new Error(
            `LLMActor '${this.agentId}' cannot reserve a child while another wait barrier is active.`,
          );
        parked.childLease = new ChildInvocationLease(identity, childCardId);
        return parked.childLease;
      },
    });
    return Object.freeze({ kind: 'llm', ...identity, waits, childInvocation });
  }

  appendToolWave(
    wave: ToolWave,
    signal?: AbortSignal,
    continuationContextHook?: LLMToolContinuationContextHook,
    onPublished?: (facts: SettledToolResultFacts[]) => void,
  ): Promise<{ outcome: LLMActorOutcome; settled: SettledToolResultFacts[] }> {
    const parked = this.#claimParked(wave, true, signal);
    if (parked instanceof Error) return Promise.reject(parked);
    const direct = deferred<{ outcome: LLMActorOutcome; settled: SettledToolResultFacts[] }>();
    observe(direct.promise);
    const operation: OrdinaryToolSettlementOperation = {
      kind: 'ordinary_continuation',
      parked,
      result: direct,
      settlement: deferred<void>(),
      disposal: null,
    };
    observe(operation.settlement.promise);
    this.#phase = { kind: 'settling_tool', operation };
    this.#runToolSettlement(operation, wave, signal, continuationContextHook, onPublished);
    return direct.promise;
  }

  publishToolWave(wave: ToolWave): Promise<SettledToolResultFacts[]> {
    const parked = this.#claimParked(wave, false);
    if (parked instanceof Error) return Promise.reject(parked);
    const direct = deferred<SettledToolResultFacts[]>();
    observe(direct.promise);
    const operation: NoContinuationToolSettlementOperation = {
      kind: 'no_continuation',
      parked,
      result: direct,
      settlement: deferred<void>(),
      disposal: null,
    };
    observe(operation.settlement.promise);
    this.#phase = { kind: 'settling_tool', operation };
    try {
      const facts = appendToolResults(this.conversations, this.#records(parked, wave));
      if (operation.disposal) {
        this.#settleDisposedTool(operation);
        return direct.promise;
      }
      parked.cursor += wave.length;
      if (parked.cursor === parked.outcome.slots.length) this.#releaseTool(operation);
      else this.#phase = { kind: 'waiting_tool', operation: parked };
      operation.result.resolve(facts);
      operation.settlement.resolve();
      return direct.promise;
    } catch (error) {
      this.#deliverPublicationFatal(error);
      this.#failTool(operation, error);
      return direct.promise;
    }
  }

  continueAfterPlainText(
    repairDirectives: readonly ProviderVisibleUserContextMessage[],
    signal: AbortSignal | undefined,
    terminal: LlmTerminalHandoff,
    continuationContextHook?: LLMToolContinuationContextHook,
  ): Promise<LLMActorOutcome> {
    if (this.#phase.kind !== 'retained_text' || this.#phase.operation.disposition.kind !== 'open')
      return rejected(
        new Error(`LLMActor '${this.agentId}' has no open plain-text result to continue.`),
      );
    const retained = this.#phase.operation;
    const direct = deferred<LLMActorOutcome>();
    observe(direct.promise);
    const repair: RepairOperation = {
      retained,
      result: direct,
      settlement: deferred<void>(),
      disposition: retained.disposition,
    };
    observe(repair.settlement.promise);
    this.#phase = { kind: 'repairing_text', operation: repair };
    try {
      signal?.throwIfAborted();
      const inputId = randomUUID();
      const input = { ...retained.input, inputId };
      const configuredRepair = repairDirectives[0];
      if (!configuredRepair)
        throw new Error('Plain-text continuation requires configured repair context.');
      const repairMessage = buildModelRepairMessage(input, configuredRepair);
      this.#assertRepairOpen(repair);
      const continuation = continuationContextHook?.(inputId);
      this.#assertRepairOpen(repair);
      const contextRows = [...repairDirectives.slice(1), ...(continuation?.messages ?? [])].map(
        (message, index) =>
          buildUserContextMessage(input.sessionId, inputId, 'continuation_hook', index, message),
      );
      appendConversationBatch(this.conversations, [repairMessage, ...contextRows]);
      this.#assertRepairOpen(repair);
      continuation?.afterAppend?.();
      this.#assertRepairOpen(repair);
      const next = {
        ...input,
        providerConversation: providerConversationProjection(
          readConversation(this.conversations.projectRoot, input.sessionId),
          ...requiredProjectionInputs(input),
        ),
      };
      this.#assertRepairOpen(repair);
      repair.settlement.resolve();
      const nested = this.#arm(
        next,
        signal,
        { ...retained.callbacks, terminal },
        repair.disposition,
      );
      nested.then(repair.result.resolve, (error: unknown) => repair.result.reject(asError(error)));
    } catch (error) {
      this.#deliverPublicationFatal(error);
      {
        this.#phase = { kind: 'idle', disposition: repair.disposition };
        repair.result.reject(asError(error));
        repair.settlement.reject(asError(error));
      }
    }
    return direct.promise;
  }

  claimResultAndCloseContinuation(outcome: ToolTurn, reason: unknown, claim: () => void): void {
    const parked = this.#requireParked(outcome);
    if (parked.disposition.kind !== 'open') throw parked.disposition.reason;
    if (outcome.slots.length !== 1) throw new Error('Terminal claim requires a singleton.');
    claim();
    parked.disposition = { kind: 'continuation_closed', reason };
  }

  abandonParkedTurn(): void {
    if (this.#phase.kind === 'idle') return;
    if (this.#phase.kind === 'retained_text') {
      this.#phase = { kind: 'idle', disposition: this.#phase.operation.disposition };
      return;
    }
    if (this.#phase.kind !== 'waiting_tool')
      throw new Error(`LLMActor '${this.agentId}' cannot abandon '${this.#phase.kind}'.`);
    const parked = this.#phase.operation;
    if (this.#localReads) throw new Error('Cannot abandon an undrained read wave.');
    if (parked.childLease)
      throw new Error(
        `LLMActor '${this.agentId}' cannot abandon a turn with a child invocation lease.`,
      );
    this.#phase = { kind: 'idle', disposition: parked.disposition };
  }

  dispose(reason: unknown): ConversationDisposalDisposition {
    this.#invocations.closeAdmission(reason);
    const phase = this.#phase;
    if (phase.kind === 'idle') {
      this.#phase = { kind: 'idle', disposition: { kind: 'disposed', reason } };
      return 'revoked_before_owned_completion';
    }
    if (phase.kind === 'retained_text') {
      this.#phase = { kind: 'idle', disposition: { kind: 'disposed', reason } };
      return 'revoked_before_owned_completion';
    }
    if (phase.kind === 'waiting_tool') {
      const lease = phase.operation.childLease;
      phase.operation.disposition = { kind: 'disposed', reason };
      if (lease?.phase() === 'reserved') {
        lease.markRejected();
        lease.deliverInterruption(asError(reason));
      }
      if (!lease || lease.phase() === 'rejected') {
        this.#phase = { kind: 'idle', disposition: phase.operation.disposition };
        return 'revoked_before_owned_completion';
      }
      return 'joining_owned_completion';
    }
    if (
      (phase.kind === 'arming' || phase.kind === 'invoking') &&
      phase.operation.disposition.kind === 'graceful_cancellation'
    )
      return 'joining_owned_completion';
    if (
      phase.kind === 'arming' ||
      (phase.kind === 'invoking' && !phase.operation.completionPersistenceEntered)
    ) {
      const operation = phase.operation;
      operation.disposition = { kind: 'disposed', reason };
      this.#phase = { kind: 'idle', disposition: { kind: 'disposed', reason } };
      this.#invocations.revoke(reason);
      if (this.#compactionOwner === operation) this.#clearCompaction(operation);
      else if (operation.providerWait !== null) this.runtimeProjectionChanged?.();
      operation.result.reject(asError(reason));
      operation.settlement.reject(asError(reason));
      return 'revoked_before_owned_completion';
    }
    if (phase.kind === 'settling_tool') {
      if (!phase.operation.disposal) {
        phase.operation.disposal = { reason };
        phase.operation.parked.disposition = { kind: 'disposed', reason };
      }
    } else phase.operation.disposition = { kind: 'disposed', reason };
    return 'joining_owned_completion';
  }

  suppressContinuation(reason: unknown): void {
    this.#invocations.closeAdmission(reason);
    const phase = this.#phase;
    if (phase.kind === 'waiting_tool') {
      phase.operation.disposition = { kind: 'continuation_closed', reason };
      return;
    }
    if (phase.kind === 'idle') {
      this.#phase = { kind: 'idle', disposition: { kind: 'continuation_closed', reason } };
      return;
    }
    if (phase.kind === 'retained_text') {
      phase.operation.disposition = { kind: 'continuation_closed', reason };
      return;
    }
    if (phase.kind === 'arming' || phase.kind === 'invoking') {
      phase.operation.disposition = { kind: 'continuation_closed', reason };
      return;
    }
    if (phase.kind === 'settling_tool') {
      phase.operation.parked.disposition = { kind: 'continuation_closed', reason };
      return;
    }
    if (phase.kind === 'repairing_text') {
      phase.operation.disposition = { kind: 'continuation_closed', reason };
      return;
    }
    throw new Error(`LLMActor '${this.agentId}' has an unknown continuation phase.`);
  }

  requestGracefulCancellation(reason: unknown): void {
    this.#invocations.closeAdmission(reason);
    const phase = this.#phase;
    if (phase.kind === 'waiting_tool')
      phase.operation.disposition = { kind: 'graceful_cancellation', reason };
    else if (phase.kind === 'idle')
      this.#phase = { kind: 'idle', disposition: { kind: 'graceful_cancellation', reason } };
    else if (phase.kind === 'retained_text')
      phase.operation.disposition = { kind: 'graceful_cancellation', reason };
    else if (phase.kind === 'arming' || phase.kind === 'invoking')
      phase.operation.disposition = { kind: 'graceful_cancellation', reason };
    else if (phase.kind === 'settling_tool')
      phase.operation.parked.disposition = { kind: 'graceful_cancellation', reason };
    else if (phase.kind === 'repairing_text')
      phase.operation.disposition = { kind: 'graceful_cancellation', reason };
    if ((phase.kind === 'arming' || phase.kind === 'invoking') && phase.operation.lease !== null)
      this.#invocations.cancelCurrentAndSettle(reason);
  }

  async join(): Promise<InvocationJoinOutcome> {
    const phase = this.#phase;
    const settlements: Promise<unknown>[] = [];
    if (this.#localReads) settlements.push(this.#localReads);
    if (
      phase.kind === 'arming' ||
      phase.kind === 'invoking' ||
      phase.kind === 'settling_tool' ||
      phase.kind === 'repairing_text'
    )
      settlements.push(phase.operation.settlement.promise);
    const parked = this.#parkedOperation();
    if (parked?.childLease) settlements.push(parked.childLease.join());
    const invocationJoin = this.#invocations.join();
    const all = await Promise.allSettled([...settlements, invocationJoin]);
    const publicationFailure = all.find(
      (entry): entry is PromiseRejectedResult =>
        entry.status === 'rejected' && entry.reason instanceof PublicationOutcomeUnknownError,
    );
    if (publicationFailure) this.#fatalPort.publicationOutcomeUnknown(publicationFailure.reason);
    const failure = all.find(
      (entry): entry is PromiseRejectedResult => entry.status === 'rejected',
    );
    if (failure) throw failure.reason;
    return (all[all.length - 1] as PromiseFulfilledResult<InvocationJoinOutcome>).value;
  }

  assertInvocationCanHandoff(): void {
    if (this.#parkedOperation()?.childLease)
      throw new Error(`LLMActor '${this.agentId}' cannot hand off with a child invocation lease.`);
  }
  #arm(
    input: CanonicalLlmInvocationInput,
    signal: AbortSignal | undefined,
    callbacks: Callbacks,
    disposition: Disposition,
  ): Promise<LLMActorOutcome> {
    const result = deferred<LLMActorOutcome>();
    observe(result.promise);
    const settlement = deferred<void>();
    observe(settlement.promise);
    const operation: InvocationOperation = {
      nextAttemptIndex: 0,
      publish: (attempt) => this.#publishIntermediate(operation, attempt),
      summaryRefusal: null,
      providerWait: null,
      observeWait: (wait) => {
        if (this.#phase.kind !== 'invoking' || this.#phase.operation !== operation) return;
        if (operation.providerWait === wait) return;
        operation.providerWait = wait;
        this.runtimeProjectionChanged?.('wait-only');
      },
      input,
      continuationRoutePass: input.routePass,
      callbacks,
      result,
      settlement,
      signal: signal ?? new AbortController().signal,
      lease: null,
      completionPersistenceEntered: false,
      providerBoundaryEntered: false,
      turnStartedPersisted: false,
      disposition,
    };
    this.#phase = { kind: 'arming', operation };
    try {
      this.runtimeProjectionChanged?.();
      this.#beginInvocation(operation);
    } catch (error) {
      this.#deliverPublicationFatal(error);
      this.#failInvocation(operation, error);
    }
    return result.promise;
  }

  #beginInvocation(operation: InvocationOperation): void {
    if (this.#phase.kind !== 'arming' || this.#phase.operation !== operation)
      throw new Error('LLM arming authority changed.');
    const lease = this.#invocations.begin(operation.signal);
    operation.lease = lease;
    this.#phase = { kind: 'invoking', operation };
    const raw = this.#invocations.runExternal(lease, (signal) => {
      this.#invocations.assertCurrent(lease);
      return this.#runProvider(operation, signal).catch((error) => {
        this.#deliverPublicationFatal(error);
        throw error;
      });
    });
    void this.#invocations.trackConsumer(async () => {
      try {
        await this.#completeInvocation(operation, await raw);
      } catch (error) {
        this.#deliverPublicationFatal(error);
        await this.#rejectInvocation(operation, error);
      }
    });
  }

  async #runProvider(
    operation: InvocationOperation,
    signal: AbortSignal,
  ): Promise<PersistedProviderCompletion> {
    let input = operation.input;
    if (!input.preparedCompaction)
      throw new Error(
        `LLMActor '${this.agentId}' admitted an invocation without prepared compaction.`,
      );
    this.#assertPersistenceOwnership(input);
    let noticePosition: ProjectNoticePosition | null = null;
    try {
      const notices = selectProjectNotices(this.conversations.projectRoot, input.sessionId);
      if (notices || operation.callbacks.recordContextSupplier) {
        noticePosition = notices?.position ?? null;
        const conversation = readConversation(this.conversations.projectRoot, input.sessionId);
        const prepared = operation.callbacks.recordContextSupplier?.({
          inputId: input.inputId,
          conversation,
        });
        if (prepared?.rows.length) appendConversationBatch(this.conversations, [...prepared.rows]);
        const context = notices
          ? Object.freeze({
              ...input.preparedContext,
              noticeBlock: projectNoticeBlock(notices.data),
            })
          : input.preparedContext;
        const preparedContext = prepared ? withPreparedRecords(context, prepared) : context;
        input = {
          ...input,
          preparedContext,
          providerConversation: providerConversationProjection(
            prepared?.rows.length
              ? readConversation(this.conversations.projectRoot, input.sessionId)
              : conversation,
            composedPreparedBlocks(preparedContext),
            preparedContext.recordProjections,
            input.directRefusalReceipt,
          ),
        };
        operation.input = input;
      }
    } catch (error) {
      this.#deliverPublicationFatal(error);
      throw error;
    }
    if (this.compactor.shouldCompact(input)) {
      const compacted = await this.#compact(operation, 'preventive', input, signal);
      signal.throwIfAborted();
      if (compacted.kind !== 'compacted')
        throw new Error('Preventive compaction returned no_smaller_projection.');
      if (
        compacted.providerConversation.sourceSessionId !==
        input.providerConversation.sourceSessionId
      )
        throw new Error(
          `Compaction changed provider conversation source session from '${input.providerConversation.sourceSessionId}' to '${compacted.providerConversation.sourceSessionId}'.`,
        );
      input = { ...input, providerConversation: compacted.providerConversation };
      operation.input = input;
    }
    this.#assertPersistenceOwnership(input);
    const admitted = await this.#admitPrimaryRequest(operation, input, signal);
    signal.throwIfAborted();
    this.#invocations.assertCurrent(operation.lease!);
    input = admitted.input;
    operation.input = input;
    appendLlmTurnStarted(this.conversations, input);
    operation.turnStartedPersisted = true;
    if (this.#cardGate) await this.#cardGate.waitUntilOpen(signal);
    this.#invocations.assertCurrent(operation.lease!);
    operation.providerBoundaryEntered = true;
    const completion = await this.#callProvider(operation, input, admitted.admission, signal);
    if (operation.disposition.kind !== 'graceful_cancellation')
      this.#invocations.assertCurrent(operation.lease!);
    if (completion.kind === 'content-policy-blocked') return completion;
    operation.completionPersistenceEntered = true;
    const persisted = this.#persistProviderCompletion(operation, completion.completion);
    if (
      noticePosition &&
      (persisted.kind === 'message' || persisted.kind === 'tool_turn') &&
      operation.disposition.kind !== 'graceful_cancellation' &&
      !signal.aborted
    ) {
      try {
        publishProjectNoticeCursor(this.conversations.projectRoot, noticePosition);
      } catch (error) {
        if (error instanceof PublicationOutcomeUnknownError) {
          this.#deliverPublicationFatal(error);
          throw error;
        }
        console.warn('Project notice progress was not saved; notices may be presented again.');
      }
    }
    return persisted;
  }

  async #admitPrimaryRequest(
    operation: InvocationOperation,
    input: PreparedLlmInvocationInput,
    signal: AbortSignal,
  ): Promise<
    Readonly<{ input: PreparedLlmInvocationInput; admission: OrdinaryAdmittedExecution }>
  > {
    const first = await this.provider.preparePrimaryRequestAdmission(input, signal);
    signal.throwIfAborted();
    this.#invocations.assertCurrent(operation.lease!);
    if (first.kind === 'admitted') return { input, admission: first };
    if (first.kind === 'local_admission_failed')
      throw new LocalExactAdmissionError({
        source: 'primary_local',
        reason: localAdmissionFailureReason(first.candidates),
        localCompactionAttempted: false,
        diagnostics: projectAdmissionDiagnostics(first.candidates),
      });
    signal.throwIfAborted();
    let compacted: Extract<CompactionResult, { kind: 'compacted' }>;
    try {
      const result = await this.#compact(operation, 'local_exact_admission', input, signal);
      signal.throwIfAborted();
      if (result.kind === 'no_smaller_projection')
        throw new LocalExactAdmissionError({
          source: 'primary_local',
          reason: 'capacity',
          localCompactionAttempted: true,
          diagnostics: projectAdmissionDiagnostics(first.candidates),
        });
      compacted = result;
    } catch (error) {
      this.#deliverPublicationFatal(error);
      if (error instanceof LocalExactAdmissionError) throw error;
      if (error instanceof CompactionSummaryConstructionError)
        throw new LocalExactAdmissionError({
          source: 'primary_local',
          reason: 'summary_construction',
          localCompactionAttempted: true,
          diagnostics: projectAdmissionDiagnostics(first.candidates),
          constructionDiagnostic: error.message,
          cause: error,
        });
      throw error;
    }
    if (
      compacted.providerConversation.sourceSessionId !== input.providerConversation.sourceSessionId
    )
      throw new Error(
        `Compaction changed provider conversation source session from '${input.providerConversation.sourceSessionId}' to '${compacted.providerConversation.sourceSessionId}'.`,
      );
    const recomposed: PreparedLlmInvocationInput = {
      ...input,
      providerConversation: compacted.providerConversation,
    };
    const second = await this.provider.preparePrimaryRequestAdmission(recomposed, signal);
    signal.throwIfAborted();
    this.#invocations.assertCurrent(operation.lease!);
    if (second.kind === 'admitted') return { input: recomposed, admission: second };
    throw new LocalExactAdmissionError({
      source: 'primary_local',
      reason: localAdmissionFailureReason(second.candidates),
      localCompactionAttempted: true,
      diagnostics: projectAdmissionDiagnostics(second.candidates),
    });
  }

  async #completeInvocation(
    operation: InvocationOperation,
    persisted: PersistedProviderCompletion,
  ): Promise<void> {
    try {
      if (this.#phase.kind !== 'invoking' || this.#phase.operation !== operation)
        throw new Error('Provider completion lost direct operation authority.');
      const outcome = this.#outcomeFromPersisted(persisted);
      const { directRefusalReceipt: _, ...completed } = persisted.input;
      if (outcome.type === 'tool_turn') {
        const parked: ParkedOperation = {
          input: { ...completed, routePass: operation.continuationRoutePass },
          callbacks: operation.callbacks,
          outcome,
          cursor: 0,
          disposition: operation.disposition,
          entered: 0,
          childLease: null,
        };
        this.#phase = { kind: 'waiting_tool', operation: parked };
      } else {
        if (operation.disposition.kind !== 'graceful_cancellation')
          operation.callbacks.terminal(Object.freeze({ input: persisted.input, outcome }));
        this.#phase =
          outcome.type === 'result'
            ? {
                kind: 'retained_text',
                operation: {
                  input: { ...completed, routePass: operation.continuationRoutePass },
                  callbacks: operation.callbacks,
                  outcome,
                  disposition: operation.disposition,
                },
              }
            : { kind: 'idle', disposition: operation.disposition };
      }
      if (operation.disposition.kind === 'graceful_cancellation')
        this.#invocations.settleKnown(operation.lease!);
      else this.#invocations.settle(operation.lease!);
      operation.lease = null;
      operation.result.resolve(outcome);
      operation.settlement.resolve();
      this.runtimeProjectionChanged?.();
    } catch (error) {
      this.#deliverPublicationFatal(error);
      this.#failInvocation(operation, error);
    }
  }

  async #rejectInvocation(operation: InvocationOperation, error: unknown): Promise<void> {
    this.#deliverPublicationFatal(error);
    try {
      if (this.#phase.kind !== 'invoking' || this.#phase.operation !== operation) return;
      if (operation.completionPersistenceEntered) throw error;
      if (operation.lease === null) throw error;
      const disposition = operation.disposition;
      const gracefulCancellation = disposition.kind === 'graceful_cancellation';
      const cancellationFailure =
        gracefulCancellation && (error === operation.signal.reason || error === disposition.reason);
      if (operation.signal.aborted && !gracefulCancellation) throw error;
      if (error instanceof SummaryPolicyRefusalError) {
        const outcome: Extract<LLMActorOutcome, { type: 'blocked' | 'error' }> =
          this.purpose.kind === 'autonomous-card'
            ? {
                type: 'blocked',
                agentId: this.agentId,
                result: compactionSummaryBlockedResult(
                  operation.input.sessionId,
                  error.summaryInputId,
                ),
              }
            : { type: 'error', agentId: this.agentId, error: COMPACTION_SUMMARY_BLOCKED_SUMMARY };
        if (!gracefulCancellation)
          operation.callbacks.terminal(Object.freeze({ input: operation.input, outcome }));
        this.#phase = { kind: 'idle', disposition };
        if (gracefulCancellation) this.#invocations.settleKnown(operation.lease);
        else this.#invocations.settle(operation.lease);
        operation.lease = null;
        operation.result.resolve(outcome);
        operation.settlement.resolve();
        this.runtimeProjectionChanged?.();
        return;
      }
      if (gracefulCancellation && !operation.providerBoundaryEntered) {
        if (!cancellationFailure) throw error;
        if (operation.turnStartedPersisted) {
          operation.completionPersistenceEntered = true;
          appendLlmTurnError(this.conversations, operation.input, 'Invocation cancelled.');
        }
        this.#phase = { kind: 'idle', disposition: operation.disposition };
        this.#invocations.settleKnown(operation.lease);
        operation.lease = null;
        if (operation.turnStartedPersisted)
          operation.result.resolve({
            type: 'error',
            agentId: this.agentId,
            error: 'Invocation cancelled.',
          });
        else operation.result.reject(disposition.reason);
        operation.settlement.resolve();
        return;
      }
      if (
        disposition.kind === 'open' &&
        !operation.providerBoundaryEntered &&
        error instanceof LocalExactAdmissionError &&
        error.source === 'primary_local' &&
        error.reason === 'capacity'
      ) {
        this.#invocations.settle(operation.lease);
        operation.lease = null;
        this.#phase = { kind: 'idle', disposition };
        this.runtimeProjectionChanged?.();
        operation.settlement.resolve();
        operation.result.reject(error);
        return;
      }
      if (!operation.providerBoundaryEntered) throw error;
      if (!(error instanceof ProviderTurnFailure) && !gracefulCancellation) throw error;
      if (gracefulCancellation && !(error instanceof ProviderTurnFailure)) {
        if (!cancellationFailure) throw error;
        operation.completionPersistenceEntered = true;
        appendLlmTurnError(this.conversations, operation.input, 'Invocation cancelled.');
        const outcome: Extract<LLMActorOutcome, { type: 'error' }> = {
          type: 'error',
          agentId: this.agentId,
          error: 'Invocation cancelled.',
        };
        this.#phase = { kind: 'idle', disposition: operation.disposition };
        this.#invocations.settleKnown(operation.lease);
        operation.lease = null;
        operation.result.resolve(outcome);
        operation.settlement.resolve();
        return;
      }
      if (!(error instanceof ProviderTurnFailure)) throw error;
      const current = currentProviderAttempt(
        operation.input.inputId,
        operation.nextAttemptIndex,
        error,
        pinnedCandidate(operation.input),
      );
      const message =
        !error.exhausted && error.originalFailure instanceof Error
          ? error.originalFailure.message
          : error.message;
      operation.completionPersistenceEntered = true;
      const appended = appendLlmTurnError(this.conversations, operation.input, message);
      this.#projectProviderExchange(operation, current, {
        assistantOutputIds: [],
        terminalConversationOutputId: appended.id,
      });
      const outcome: Extract<LLMActorOutcome, { type: 'error' }> = {
        type: 'error',
        agentId: this.agentId,
        error: message,
      };
      if (operation.disposition.kind !== 'graceful_cancellation')
        operation.callbacks.terminal(Object.freeze({ input: operation.input, outcome }));
      this.#phase = { kind: 'idle', disposition: operation.disposition };
      if (operation.disposition.kind === 'graceful_cancellation')
        this.#invocations.settleKnown(operation.lease!);
      else this.#invocations.settle(operation.lease!);
      operation.lease = null;
      operation.result.resolve(outcome);
      operation.settlement.resolve();
    } catch (fatal) {
      this.#deliverPublicationFatal(fatal);
      this.#failInvocation(operation, fatal);
    }
  }

  #failInvocation(operation: InvocationOperation, error: unknown): void {
    const failure = asError(error);
    if (operation.lease) {
      try {
        this.#invocations.cancelCurrent(operation.lease, failure);
      } catch {
        /* exact failure remains authoritative */
      }
      operation.lease = null;
    }
    this.#deliverPublicationFatal(failure);
    if (
      (this.#phase.kind === 'arming' || this.#phase.kind === 'invoking') &&
      this.#phase.operation === operation
    )
      this.#phase = { kind: 'idle', disposition: operation.disposition };
    operation.result.reject(failure);
    operation.settlement.reject(failure);
  }

  #records(parked: ParkedOperation, wave: ToolWave) {
    return wave.map(({ slot, settlement }) => ({
      session_id: parked.input.sessionId,
      source_input_id: slot.sourceInputId,
      block_index: slot.index,
      tool_call_id: slot.toolCallId,
      tool_name: slot.toolName,
      resultPolicy: slot.resultPolicy,
      settlement,
    }));
  }

  #runToolSettlement(
    operation: OrdinaryToolSettlementOperation,
    wave: ToolWave,
    signal?: AbortSignal,
    hook?: LLMToolContinuationContextHook,
    onPublished?: (facts: SettledToolResultFacts[]) => void,
  ): void {
    try {
      const parked = operation.parked;
      const built = this.#records(parked, wave).map(buildSettledToolResult);
      const facts = built.map((entry) => entry.facts);
      const open = () =>
        parked.disposition.kind === 'open' && !operation.disposal && !signal?.aborted;
      const stop = () => {
        if (operation.disposal) return this.#settleDisposedTool(operation);
        this.#releaseTool(operation);
        operation.result.reject(
          parked.disposition.kind !== 'open' ? parked.disposition.reason : signal?.reason,
        );
        operation.settlement.resolve();
      };
      const inputId = open() ? randomUUID() : null;
      const continuation = inputId ? hook?.(inputId) : undefined;
      if (operation.disposal) return stop();
      const contextRows =
        inputId && open()
          ? (continuation?.messages ?? []).map((message, index) =>
              buildUserContextMessage(
                parked.input.sessionId,
                inputId,
                'continuation_hook',
                index,
                message,
              ),
            )
          : [];
      appendConversationBatch(this.conversations, [
        ...built.map((entry) => entry.message),
        ...contextRows,
      ]);
      if (operation.disposal) return stop();
      onPublished?.(facts);
      if (!inputId || !open()) return stop();
      continuation?.afterAppend?.();
      if (!open()) return stop();
      const conversation = readConversation(this.conversations.projectRoot, parked.input.sessionId);
      const directRefusalReceipt =
        this.purpose.kind === 'autonomous-card' &&
        parked.input.compiledToolContracts.some(
          (tool) => tool.providerDefinition.function.name === 'restart_child_conversation',
        )
          ? selectDirectRefusal(conversation, parked.outcome, this.purpose.cardId)
          : undefined;
      const next = {
        ...parked.input,
        inputId,
        ...(directRefusalReceipt && { directRefusalReceipt }),
      };
      const continuationInput = {
        ...next,
        providerConversation: providerConversationProjection(
          conversation,
          ...requiredProjectionInputs(next),
        ),
      };
      if (!open()) return stop();
      operation.settlement.resolve();
      const nested = this.#arm(continuationInput, signal, parked.callbacks, parked.disposition);
      nested.then(
        (outcome) => operation.result.resolve({ outcome, settled: facts }),
        (error: unknown) => operation.result.reject(asError(error)),
      );
    } catch (error) {
      this.#deliverPublicationFatal(error);
      this.#failTool(operation, error);
    }
  }

  #settleDisposedTool(operation: ToolSettlementOperation): void {
    if (!operation.disposal) throw new Error('Disposed tool settlement has no disposal claim.');
    const { reason } = operation.disposal;
    this.#releaseTool(operation);
    operation.result.reject(reason);
    operation.settlement.resolve();
  }

  #releaseTool(operation: ToolSettlementOperation): void {
    this.#releaseChild(operation.parked);
    this.#phase = { kind: 'idle', disposition: operation.parked.disposition };
  }

  #failTool(operation: ToolSettlementOperation, error: unknown): void {
    const failure = asError(error);
    this.#deliverPublicationFatal(failure);
    if (this.#phase.kind === 'settling_tool' && this.#phase.operation === operation)
      this.#phase = { kind: 'idle', disposition: operation.parked.disposition };
    operation.result.reject(failure);
    operation.settlement.reject(failure);
  }

  #assertRepairOpen(operation: RepairOperation): void {
    if (this.#phase.kind !== 'repairing_text' || this.#phase.operation !== operation)
      throw new Error('Plain-text repair lost direct operation authority.');
    if (operation.disposition.kind !== 'open') throw asError(operation.disposition.reason);
  }

  #claimParked(wave: ToolWave, continuing: boolean, signal?: AbortSignal): ParkedOperation | Error {
    if (this.#phase.kind !== 'waiting_tool')
      return new Error(`LLMActor '${this.agentId}' is not waiting for a tool result.`);
    const parked = this.#phase.operation;
    if (
      this.#localReads ||
      !wave.length ||
      wave.length < parked.entered ||
      wave.some(({ slot }, i) => parked.outcome.slots[parked.cursor + i] !== slot) ||
      (continuing && parked.cursor + wave.length !== parked.outcome.slots.length)
    )
      return new Error('Tool result does not match the current delivered slots.');
    if (
      parked.disposition.kind === 'disposed' ||
      (continuing &&
        parked.disposition.kind !== 'open' &&
        !(parked.disposition.kind === 'graceful_cancellation' && signal?.aborted))
    )
      return new Error(`LLMActor '${this.agentId}' continuation admission is closed.`);
    try {
      this.#releaseChild(parked);
      parked.entered = 0;
    } catch (error) {
      return asError(error);
    }
    return parked;
  }

  #releaseChild(parked: ParkedOperation): void {
    if (!parked.childLease) return;
    if (!parked.childLease.isConsumable())
      throw new Error(
        `LLMActor '${this.agentId}' cannot settle tool call '${parked.childLease.identity.toolCallId}' while child lease is '${parked.childLease.phase()}'.`,
      );
    parked.childLease = null;
  }

  #requireParked(outcome: ToolTurn): ParkedOperation {
    if (this.#phase.kind !== 'waiting_tool')
      throw new Error(`LLMActor '${this.agentId}' is not waiting for a tool call.`);
    const parked = this.#phase.operation;
    if (outcome !== parked.outcome) throw new Error('Tool turn is not the current delivery.');
    return parked;
  }
  #requireExactParked(parked: ParkedOperation): void {
    if (this.#phase.kind !== 'waiting_tool' || this.#phase.operation !== parked)
      throw new Error(`Tool invocation is no longer current for '${this.agentId}'.`);
  }
  #parkedOperation(): ParkedOperation | null {
    return this.#phase.kind === 'waiting_tool'
      ? this.#phase.operation
      : this.#phase.kind === 'settling_tool'
        ? this.#phase.operation.parked
        : null;
  }

  #externalAndProcessWaits(
    identity: ToolInvocationIdentity,
    parked: ParkedOperation,
    assertSerial: () => void,
  ): ExternalAndProcessWaits {
    const wait = async <T>(barrier: ExactWaitBarrier, promise: Promise<T>): Promise<T> => {
      assertSerial();
      if (this.#executingActivity.mode !== 'active' || parked.childLease?.isWaitingBarrier())
        throw new Error(`LLMActor '${this.agentId}' already owns a wait barrier.`);
      this.#executingActivity = Object.freeze({ mode: 'waiting', barrier: Object.freeze(barrier) });
      this.#publishExecutingActivityChange();
      let awaitedCompletion: { kind: 'success'; value: T } | { kind: 'failure'; reason: unknown };
      try {
        awaitedCompletion = { kind: 'success', value: await promise };
      } catch (error) {
        this.#deliverPublicationFatal(error);
        awaitedCompletion = { kind: 'failure', reason: error };
      }
      let settlementCompletion: { kind: 'success' } | { kind: 'failure'; reason: unknown };
      try {
        if (
          this.#executingActivity.mode !== 'waiting' ||
          this.#executingActivity.barrier !== barrier
        )
          throw new Error(`LLMActor '${this.agentId}' wait barrier changed before settlement.`);
        this.#executingActivity = Object.freeze({ mode: 'active', barrier: null });
        this.#publishExecutingActivityChange();
        settlementCompletion = { kind: 'success' };
      } catch (error) {
        settlementCompletion = { kind: 'failure', reason: error };
      }
      if (settlementCompletion.kind === 'failure') throw settlementCompletion.reason;
      if (awaitedCompletion.kind === 'failure') throw awaitedCompletion.reason;
      return awaitedCompletion.value;
    };
    return Object.freeze({
      waitExternal: <T>(promise: Promise<T>) => wait({ kind: 'external', ...identity }, promise),
      waitProcess: <T>(processId: string, promise: Promise<T>) =>
        wait({ kind: 'process', ...identity, processId }, promise),
    });
  }
  #publishExecutingActivityChange(): void {
    this.runtimeProjectionChanged?.();
  }
  #assertPersistenceOwnership(input: CanonicalLlmInvocationInput): void {
    if (input.sessionId !== input.providerConversation.sourceSessionId)
      throw new Error(
        `Persisted LLM invocation '${input.inputId}' session '${input.sessionId}' does not match provider conversation source session '${input.providerConversation.sourceSessionId}'.`,
      );
  }
  async #callProvider(
    operation: InvocationOperation,
    input: CanonicalLlmInvocationInput,
    admission: OrdinaryAdmittedExecution,
    signal: AbortSignal,
  ): Promise<
    | { kind: 'completion'; completion: ProviderTurnCompletion }
    | Extract<PersistedProviderCompletion, { kind: 'content-policy-blocked' }>
  > {
    try {
      return {
        kind: 'completion',
        completion: await this.provider.executeAdmittedWithRecovery(
          admission,
          operation.publish,
          signal,
          operation.observeWait,
        ),
      };
    } catch (error) {
      this.#deliverPublicationFatal(error);
      if (error instanceof AdmittedProviderTurnFailure)
        return this.#recoverAuthoritativeContext(operation, input, signal, error);
      if (!signal.aborted && isAuthoritativeContentPolicyFailure(error))
        return this.#recoverContentPolicyRefusal(operation, input, signal, error);
      throw error;
    }
  }

  async #recoverAuthoritativeContext(
    operation: InvocationOperation,
    input: CanonicalLlmInvocationInput,
    signal: AbortSignal,
    handoff: AdmittedProviderTurnFailure,
  ): Promise<
    | { kind: 'completion'; completion: ProviderTurnCompletion }
    | Extract<PersistedProviderCompletion, { kind: 'content-policy-blocked' }>
  > {
    if (!operation.providerBoundaryEntered || operation.completionPersistenceEntered)
      throw new Error(`LLMActor '${this.agentId}' cannot recover outside the provider boundary.`);
    const firstFailure = handoff.turnFailure;
    if (
      !(firstFailure.originalFailure instanceof LlmRequestError) ||
      firstFailure.originalFailure.failure.kind !== 'input_context_exhausted'
    )
      throw new Error(
        `Admitted provider turn failure for '${input.inputId}' does not carry authoritative input-context exhaustion.`,
      );
    const { suspension } = handoff;
    const failed = suspension.records.find((record) => record.state.kind === 'context_failed');
    if (
      suspension.nextAttemptIndex !== operation.nextAttemptIndex + 1 ||
      suspension.bindings.inputId !== input.inputId ||
      failed?.state.kind !== 'context_failed' ||
      failed.state.failure !== firstFailure ||
      !firstFailure.candidate ||
      !candidatesEqual(firstFailure.candidate, suspension.contextFailedIdentity) ||
      !candidatesEqual(firstFailure.candidate, failed.identity)
    )
      throw new Error(`Context recovery for '${input.inputId}' received an inconsistent handoff.`);
    const current = requiredFailureAttempt(operation, firstFailure);
    if (signal.aborted) throw firstFailure;
    if (!input.preparedCompaction)
      throw new Error(`Context recovery for '${input.inputId}' requires prepared compaction.`);
    operation.publish(current);
    let compaction: CompactionResult;
    try {
      compaction = await this.#compact(operation, 'authoritative_context_recovery', input, signal);
    } catch (error) {
      this.#deliverPublicationFatal(error);
      if (signal.aborted && error === signal.reason) throw error;
      if (error instanceof ProviderTurnFailure)
        throw new LastChanceSummaryProviderUnavailableError(error);
      if (error instanceof CompactionSummaryConstructionError)
        throw normalContextFailure(
          `Provider input context exhausted; last-chance ${error.message} No provider retry was attempted.`,
          firstFailure.originalFailure,
          error,
        );
      if (error instanceof CompactionAppendError) throw error.cause;
      throw error;
    }
    signal.throwIfAborted();
    if (compaction.kind === 'no_smaller_projection')
      throw normalContextFailure(
        'Provider input context exhausted; last-chance compaction found no strictly smaller safe provider projection, so no provider retry was attempted.',
        firstFailure.originalFailure,
      );
    if (
      compaction.providerConversation.sourceSessionId !== input.providerConversation.sourceSessionId
    )
      throw new Error(
        `Compaction changed provider conversation source session from '${input.providerConversation.sourceSessionId}' to '${compaction.providerConversation.sourceSessionId}'.`,
      );
    const recoveryInput: PreparedLlmInvocationInput = {
      ...input,
      providerConversation: compaction.providerConversation,
    };
    operation.input = recoveryInput;
    let preparation: AdmittedRecoveryPreparation;
    try {
      preparation = await this.provider.prepareAdmittedRecovery({
        suspension: handoff.suspension,
        input: recoveryInput,
        signal,
      });
      signal.throwIfAborted();
      this.#invocations.assertCurrent(operation.lease!);
    } catch (error) {
      this.#deliverPublicationFatal(error);
      throw error;
    }
    if (preparation.nextAttemptIndex !== operation.nextAttemptIndex)
      throw new Error(`Context recovery for '${input.inputId}' changed the next attempt index.`);
    try {
      const completion = await this.provider.resumeAdmittedExecution(
        preparation,
        operation.publish,
        signal,
        operation.observeWait,
      );
      return { kind: 'completion', completion };
    } catch (error) {
      this.#deliverPublicationFatal(error);
      if (!(error instanceof AdmittedProviderTurnFailure)) throw error;
    }
    throw new Error(
      `LLMActor '${this.agentId}' authoritative context recovery cannot suspend a second time.`,
    );
  }

  #recoverContentPolicyRefusal(
    operation: InvocationOperation,
    input: CanonicalLlmInvocationInput,
    signal: AbortSignal,
    firstFailure: AuthoritativeContentPolicyFailure,
  ): Promise<
    | { kind: 'completion'; completion: ProviderTurnCompletion }
    | Extract<PersistedProviderCompletion, { kind: 'content-policy-blocked' }>
  > {
    switch (this.purpose.kind) {
      case 'global-agent':
        throw firstFailure;
      case 'autonomous-card':
        break;
    }
    if (!operation.providerBoundaryEntered || operation.completionPersistenceEntered)
      throw new Error(
        `LLMActor '${this.agentId}' cannot recover content policy outside the provider boundary.`,
      );
    if (!firstFailure.candidate)
      throw new Error(
        `Content-policy failure for '${input.inputId}' is missing its refusing candidate.`,
      );
    operation.publish(requiredFailureAttempt(operation, firstFailure));
    appendConversationBatch(this.conversations, [
      buildContentPolicyRetryMessage(input.sessionId, input.inputId),
    ]);
    signal.throwIfAborted();
    const retryInput: CanonicalLlmInvocationInput = {
      ...input,
      providerConversation: providerConversationProjection(
        readConversation(this.conversations.projectRoot, input.sessionId),
        ...requiredProjectionInputs(input),
      ),
      routePass: { kind: 'pinned-content-policy-retry', candidate: firstFailure.candidate },
    };
    operation.input = retryInput;
    return this.#executePolicyRetry(operation, retryInput, firstFailure.candidate, signal);
  }

  async #executePolicyRetry(
    operation: InvocationOperation,
    retryInput: CanonicalLlmInvocationInput,
    candidate: Candidate,
    signal: AbortSignal,
  ): Promise<
    | { kind: 'completion'; completion: ProviderTurnCompletion }
    | Extract<PersistedProviderCompletion, { kind: 'content-policy-blocked' }>
  > {
    let preflight: PinnedContentPolicyPreflight;
    try {
      preflight = await this.provider.preflightPinnedContentPolicyRequest(retryInput, signal);
    } catch (error) {
      this.#deliverPublicationFatal(error);
      if (signal.aborted && error === signal.reason) throw error;
      throw new ProviderTurnFailure({
        failure_phase: 'provider_attempt',
        provider_exchanges: [],
        originalFailure: error,
        candidate,
      });
    }
    signal.throwIfAborted();
    this.#invocations.assertCurrent(operation.lease!);
    if (preflight.kind === 'rejected') {
      throw new ProviderTurnFailure({
        failure_phase: 'provider_attempt',
        provider_exchanges: [],
        originalFailure: new Error(
          `Pinned content-policy retry for '${retryInput.inputId}' was rejected before transport: ${pinnedPreflightRejection(preflight)}.`,
        ),
        candidate,
      });
    }
    if (
      preflight.inputId !== retryInput.inputId ||
      !candidatesEqual(preflight.candidate, candidate)
    )
      throw new Error('Pinned content-policy preflight changed the input or refusing candidate.');
    let refusal: AuthoritativeContentPolicyFailure;
    try {
      const completion = await this.provider.executePinnedContentPolicyRequest(
        preflight,
        { attemptIndex: operation.nextAttemptIndex },
        operation.publish,
        signal,
        operation.observeWait,
      );
      return { kind: 'completion', completion };
    } catch (error) {
      this.#deliverPublicationFatal(error);
      if (signal.aborted || !isAuthoritativeContentPolicyFailure(error)) throw error;
      refusal = error;
    }
    this.#invocations.assertCurrent(operation.lease!);
    if (!refusal.candidate || !candidatesEqual(refusal.candidate, candidate))
      throw new Error(
        `Pinned content-policy retry for '${retryInput.inputId}' did not preserve the refusing candidate.`,
      );
    const current = requiredFailureAttempt(operation, refusal);
    operation.completionPersistenceEntered = true;
    const marker = buildContentPolicyRefusalMessage({
      sessionId: retryInput.sessionId,
      sourceInputId: retryInput.inputId,
      candidate,
      providerResponse: refusal.originalFailure.failure.providerResponse,
    });
    appendConversationBatch(this.conversations, [marker]);
    this.#projectProviderExchange(operation, current, {
      assistantOutputIds: [],
      terminalConversationOutputId: marker.id,
    });
    const result: ContentPolicyRefusalBlockedResult = {
      kind: 'content-policy-refusal',
      summary: CONTENT_POLICY_REFUSAL_BLOCKED_SUMMARY,
      session_id: retryInput.sessionId,
      marker_id: marker.id,
      evidence_url: contentPolicyEvidenceUrl(retryInput.sessionId, marker.id),
    };
    return { kind: 'content-policy-blocked', input: retryInput, result };
  }

  #persistProviderCompletion(
    operation: InvocationOperation,
    completion: ProviderTurnCompletion,
  ): PersistedProviderCompletion {
    const { input, nextAttemptIndex } = operation;
    const current = currentProviderAttempt(
      input.inputId,
      nextAttemptIndex,
      completion,
      pinnedCandidate(input),
    );
    const { result, chatFinishControl } = completion;
    const finishConflict =
      result.kind === 'message'
        ? chatFinishControl === 'tool_stop'
        : chatFinishControl !== 'absent' && chatFinishControl !== 'tool_stop';
    if (
      finishConflict ||
      (result.kind === 'tool_calls' && !isValidToolTurn(result.tool_calls, input.terminalToolNames))
    ) {
      const error = finishConflict
        ? 'The provider finish reason is inconsistent with a complete tool turn. No tool calls from this response were executed.'
        : 'Invalid tool turn. Use 1–16 well-formed function calls with distinct call IDs. Each terminal tool and restart_server must be called alone. No tool calls from this response were executed.';
      const appended = appendLlmTurnError(this.conversations, input, error);
      this.#projectProviderExchange(operation, current, {
        assistantOutputIds: [appended.id],
        terminalConversationOutputId: null,
      });
      return { kind: 'error', input, error };
    }
    if (result.kind === 'message') {
      const appended = appendLlmTurnMessageBatch(
        this.conversations,
        input,
        result.content,
        completion.provider_private_context,
      );
      this.#projectProviderExchange(operation, current, {
        assistantOutputIds: [appended.id],
        terminalConversationOutputId: null,
      });
      return { kind: 'message', input, result };
    }
    const calls = result.tool_calls.map((toolCall) => ({
      toolCall,
      resultPolicy: selectInvocationResultPolicy(input, toolCall.function.name),
    }));
    const outcome: ToolTurn = Object.freeze({
      type: 'tool_turn',
      agentId: this.agentId,
      inputId: input.inputId,
      slots: Object.freeze(
        calls.map(({ toolCall, resultPolicy }, index) =>
          Object.freeze({
            index,
            sourceInputId: input.inputId,
            toolCallId: toolCall.id,
            toolName: toolCall.function.name,
            toolCallArguments: toolCall.function.arguments,
            resultPolicy,
          }),
        ),
      ),
    });
    const appended = appendLlmTurnToolCallBatch(
      this.conversations,
      input,
      calls,
      completion.provider_private_context,
    );
    this.#projectProviderExchange(operation, current, {
      assistantOutputIds: appended.map((row) => row.id),
      terminalConversationOutputId: null,
    });
    return { kind: 'tool_turn', input, outcome };
  }
  #assertEvidenceOwner(operation: InvocationOperation): AbortSignal {
    if (
      this.#phase.kind !== 'invoking' ||
      this.#phase.operation !== operation ||
      !operation.lease ||
      operation.completionPersistenceEntered
    )
      throw new Error('Provider evidence lost invocation ownership.');
    const signal = this.#invocations.signal(operation.lease);
    if (operation.disposition.kind !== 'graceful_cancellation') signal.throwIfAborted();
    return signal;
  }

  #publishIntermediate(
    operation: InvocationOperation,
    attempt: Parameters<PublishIntermediateFailure>[0],
  ): void {
    this.#assertEvidenceOwner(operation);
    checkProviderAttempt(
      operation.input.inputId,
      operation.nextAttemptIndex,
      attempt,
      'error',
      pinnedCandidate(operation.input),
    );
    try {
      this.#projectProviderExchange(operation, attempt, {
        assistantOutputIds: [],
        terminalConversationOutputId: null,
      });
    } catch (error) {
      if (error instanceof PublicationOutcomeUnknownError) {
        this.#fatalPort.publicationOutcomeUnknown(error);
        throw error;
      }
      throw new Error('Failed to publish intermediate provider evidence.', { cause: error });
    }
    this.#assertEvidenceOwner(operation).throwIfAborted();
  }

  #projectProviderExchange(
    operation: InvocationOperation,
    attempt: ProviderExchangeAttempt | undefined,
    context: ProviderExchangePublicationContext,
  ): void {
    if (!attempt) return;
    const { input } = operation;
    if (!this.provider.projectProviderExchange)
      throw new Error(
        `Provider for '${input.inputId}' returned provider exchanges without a projection capability.`,
      );
    this.provider.projectProviderExchange(
      input.sessionId,
      'primary',
      input.inputId,
      attempt,
      context,
    );
    operation.nextAttemptIndex++;
  }
  async #compact(
    operation: InvocationOperation,
    strategy: CompactionStrategy,
    input: PreparedLlmInvocationInput,
    signal: AbortSignal,
  ): Promise<CompactionResult> {
    if (
      this.#phase.kind !== 'invoking' ||
      this.#phase.operation !== operation ||
      operation.lease === null
    )
      throw new Error(
        `LLMActor '${this.agentId}' cannot start compaction without current invocation ownership.`,
      );
    if (this.#compactionOwner !== null || this.#compactionProgress !== null)
      throw new Error(`LLMActor '${this.agentId}' already owns compaction progress.`);
    this.#compactionOwner = operation;
    this.#compactionProgress = Object.freeze({
      strategy,
      startedAt: new Date().toISOString(),
      foldsDone: 0,
      foldInFlight: false,
    });
    this.runtimeProjectionChanged?.();
    const current = (): boolean =>
      this.#compactionOwner === operation &&
      this.#phase.kind === 'invoking' &&
      this.#phase.operation === operation &&
      operation.lease !== null;
    try {
      signal.throwIfAborted();
      const result = await this.compactor.compact({
        strategy,
        summaryRefusal: operation.summaryRefusal,
        conversations: this.conversations,
        input,
        summarizerProvider: this.summarizerProvider,
        signal,
        observeWait: operation.observeWait,
        assertEvidenceOwner: () => {
          if (this.#compactionOwner !== operation)
            throw new Error('Summary evidence lost compaction ownership.');
          this.#assertEvidenceOwner(operation);
        },
        progress: {
          foldStarted: () => {
            if (!current()) return;
            const progress = this.#compactionProgress;
            if (!progress || progress.foldInFlight)
              throw new Error(
                `LLMActor '${this.agentId}' received an invalid compaction fold start.`,
              );
            this.#compactionProgress = Object.freeze({ ...progress, foldInFlight: true });
            this.runtimeProjectionChanged?.();
          },
          foldCompleted: () => {
            if (!current()) return;
            const progress = this.#compactionProgress;
            if (!progress || !progress.foldInFlight)
              throw new Error(
                `LLMActor '${this.agentId}' received an invalid compaction fold completion.`,
              );
            this.#compactionProgress = Object.freeze({
              ...progress,
              foldsDone: progress.foldsDone + 1,
              foldInFlight: false,
            });
            this.runtimeProjectionChanged?.();
          },
          foldFailed: () => {
            if (!current()) return;
            const progress = this.#compactionProgress;
            if (!progress || !progress.foldInFlight)
              throw new Error(
                `LLMActor '${this.agentId}' received an invalid compaction fold failure.`,
              );
            this.#compactionProgress = Object.freeze({ ...progress, foldInFlight: false });
            this.runtimeProjectionChanged?.();
          },
        },
      });
      if (result.kind === 'compacted') operation.summaryRefusal = result.summaryRefusal;
      this.#clearCompaction(operation);
      return result;
    } catch (error) {
      if (error instanceof PublicationOutcomeUnknownError) {
        this.#fatalPort.publicationOutcomeUnknown(error);
        throw error;
      }
      this.#clearCompaction(operation);
      throw error;
    }
  }
  #clearCompaction(operation: InvocationOperation): void {
    if (this.#compactionOwner !== operation) return;
    this.#compactionOwner = null;
    this.#compactionProgress = null;
    this.runtimeProjectionChanged?.();
  }
  #deliverPublicationFatal(error: unknown): void {
    if (error instanceof PublicationOutcomeUnknownError)
      this.#fatalPort.publicationOutcomeUnknown(error);
  }
  #outcomeFromPersisted(persisted: PersistedProviderCompletion): LLMActorOutcome {
    if (persisted.kind === 'content-policy-blocked')
      return { type: 'blocked', agentId: this.agentId, result: persisted.result };
    if (persisted.kind === 'message')
      return { type: 'result', agentId: this.agentId, result: persisted.result };
    if (persisted.kind === 'error')
      return { type: 'error', agentId: this.agentId, error: persisted.error };
    return persisted.outcome;
  }
}

type PersistedProviderCompletion =
  | {
      kind: 'message';
      input: CanonicalLlmInvocationInput;
      result: Extract<LlmCompleteResult, { kind: 'message' }>;
    }
  | {
      kind: 'tool_turn';
      input: CanonicalLlmInvocationInput;
      outcome: ToolTurn;
    }
  | { kind: 'error'; input: CanonicalLlmInvocationInput; error: string }
  | {
      kind: 'content-policy-blocked';
      input: CanonicalLlmInvocationInput;
      result: ContentPolicyRefusalBlockedResult;
    };
type AuthoritativeContentPolicyFailure = ProviderTurnFailure & {
  originalFailure: LlmRequestError & {
    failure: Extract<LlmTransportFailure, { kind: 'content_policy' }>;
  };
};
function isAuthoritativeContentPolicyFailure(
  error: unknown,
): error is AuthoritativeContentPolicyFailure {
  return (
    error instanceof ProviderTurnFailure &&
    error.failure_phase === 'provider_attempt' &&
    error.provider_exchanges[0]?.status === 'error' &&
    error.originalFailure instanceof LlmRequestError &&
    error.originalFailure.failure.kind === 'content_policy'
  );
}
function pinnedPreflightRejection(
  preflight: Extract<PinnedContentPolicyPreflight, { kind: 'rejected' }>,
): string {
  const verdict = preflight.verdict;
  if (verdict.kind === 'candidate_ineligible')
    return `candidate_ineligible(${verdict.reason.kind}${verdict.reason.kind === 'capability_mismatch' ? `: ${verdict.reason.reasons.join(', ')}` : ''}) for ${preflight.candidate.provider}/${preflight.candidate.account ?? '_implicit'}/${preflight.candidate.model}`;
  return `projection_too_large(estimated_input_tokens=${verdict.estimatedInputTokens}, requested_completion_tokens=${verdict.requestedCompletionTokens}, usable_input_tokens=${verdict.usableInputTokens}, context_window_tokens=${verdict.contextWindowTokens}) for ${preflight.candidate.provider}/${preflight.candidate.account ?? '_implicit'}/${preflight.candidate.model}`;
}
function requiredFailureAttempt(
  operation: InvocationOperation,
  error: ProviderTurnFailure,
): Parameters<PublishIntermediateFailure>[0] {
  const attempt = currentProviderAttempt(
    operation.input.inputId,
    operation.nextAttemptIndex,
    error,
  );
  if (attempt?.status !== 'error')
    throw new Error(`Provider recovery for '${operation.input.inputId}' requires a current error.`);
  return attempt;
}
function pinnedCandidate(input: LlmInvocationInput): Candidate | undefined {
  return input.routePass.kind === 'pinned-content-policy-retry'
    ? input.routePass.candidate
    : undefined;
}
function normalContextFailure(
  message: string,
  classifiedFailure: LlmRequestError,
  cause?: unknown,
): ProviderTurnFailure {
  const originalFailure = new LlmRequestError({ ...classifiedFailure.failure, message });
  if (cause !== undefined) originalFailure.cause = cause;
  return new ProviderTurnFailure({
    failure_phase: 'provider_attempt',
    provider_exchanges: [],
    originalFailure,
    candidate: null,
  });
}
function compactionSummaryBlockedResult(
  sessionId: ConversationSessionId,
  summaryInputId: string,
): CompactionSummaryBlockedResult {
  return compactionSummaryBlockedResultSchema.parse({
    kind: 'compaction-summary-blocked',
    summary: COMPACTION_SUMMARY_BLOCKED_SUMMARY,
    session_id: sessionId,
    summary_input_id: summaryInputId,
  });
}
function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
function observe<T>(promise: Promise<T>): void {
  void promise.catch(() => undefined);
}
function rejected(error: Error): Promise<LLMActorOutcome> {
  const promise = Promise.reject<LLMActorOutcome>(error);
  observe(promise);
  return promise;
}
