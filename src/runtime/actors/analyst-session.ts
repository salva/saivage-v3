import {
  cardParentId,
  type CardTypeName,
  type GlobalConversationSessionId,
  type RuntimeStatus,
} from '../../schemas/index.js';
import { formatVocabularySnippet } from '../../tools/prompt-api.js';
import {
  parseProtocolToolArgs,
  PublicationOutcomeUnknownError,
  LocalExactAdmissionError,
  type Candidate,
  type LlmModelParams,
  type CapabilityRequest,
  type ToolResult,
  type RestartCapability,
  type RestartChatAcknowledgement,
  type ContextBlock,
  type ApplicationFatalPort,
  type ChatWorkspaceContext,
} from '../../contracts/index.js';
import type { CardService } from '../../cards/store-api.js';
import { buildAgentProtocolViolation } from './agent-protocol-violation.js';
import {
  buildGlobalAgentIngressRows,
  providerConversationProjection,
} from './conversation-session.js';
import {
  ConversationLLMActor,
  type LLMActorOutcome,
  type LLMProviderPort,
  type LlmTerminalHandoff,
} from './llm-actor.js';
import { buildLlmTurnMessage } from './llm-delivery-log.js';
import { settleFinalUnmatchedCall } from './conversation-recovery.js';
import {
  appendConversationBatch,
  readConversation,
  type ConversationFileContext,
} from '../../persistence/session-api.js';
import type { PreparedLlmInvocationInput } from './llm-invocation.js';
import {
  invokeToolForLlm,
  malformedPrivateToolArguments,
  surfaceToolContracts,
  surfaceToolDefinitions,
  syntheticToolSettlement,
  type InvocationSurface,
  type ToolSettlementInput,
} from '../../tools/tool-api.js';
import { deferred, type Deferred } from './deferred.js';
import { type PromptTemplateRegistry } from '../../utils/prompt-api.js';
import {
  buildAnalystOrientationSnapshot,
  AnalystOrientationBudgetError,
  buildAnalystWorkspaceFocus,
  type AnalystOrientationCard,
  type AnalystOrientationSnapshot,
  type WorkspaceFocusResult,
} from '../../application/index.js';
import { ActivationOperationTracker, type InvocationJoinOutcome } from './invocation-lifecycle.js';
import type { CompactorPort } from './llm-actor.js';
import {
  prepareCompaction,
  PreparedCompactionCapacityError,
  type AutonomousCompactionPolicy,
} from './compaction/compactor.js';
import {
  buildPreparedInvocationContext,
  composedPreparedBlocks,
} from './context/context-blocks.js';
import type { SummarizerProviderPort } from './compaction/summarizer.js';
import type { ExecutingLlmSnapshot } from './executing-llm-snapshot.js';
import type { CanonicalLlmInvocationInput } from './llm-invocation.js';
import { randomUUID } from 'node:crypto';
import type { ProcessStopReport } from '../process-runner.js';
import { settleReturnedToolCallWithoutEntry } from './returned-tool-call-settlement.js';
import { sha256Hex } from '../../schemas/index.js';

function unsupportedAnalystAction(capabilityClass: string, toolNames: string[]): string {
  const suffix =
    toolNames.length > 0
      ? ` Closest available capability: ${capabilityClass}. Available tools in that class: ${toolNames.join(', ')}.`
      : '';
  return `That action is not supported by the Analyst on this surface.${suffix}`;
}

interface AnalystResponse {
  sessionId: GlobalConversationSessionId;
  restart: RestartChatAcknowledgement | null;
  toolInvocations?: Array<{
    tool: string;
    params: Record<string, unknown> | string;
    result: ToolResult;
    sourceInputId: string;
    toolCallId: string;
  }>;
}

export interface AnalystTurnInput {
  userContent: string;
  workspaceContext?: ChatWorkspaceContext;
}

type AnalystTurnResult = AnalystResponse;

type AnalystToolInvocations = NonNullable<AnalystResponse['toolInvocations']>;

type RestartConfirmation = Readonly<{ kind: 'restart_confirmation' }>;
type TerminalCompletion = Readonly<{
  input: CanonicalLlmInvocationInput;
  outcome: Extract<LLMActorOutcome, { type: 'result' | 'error' }>;
}>;
type AnalystTurnStep =
  | { kind: 'preparing' }
  | { kind: 'starting'; ingress: 'publishing' | 'published' }
  | { kind: 'nested'; input: CanonicalLlmInvocationInput }
  | {
      kind: 'waiting_tool';
      input: CanonicalLlmInvocationInput;
      outcome: Extract<LLMActorOutcome, { type: 'tool_call' }>;
    }
  | { kind: 'fatal_tool_invocation' }
  | { kind: 'confirmed_restart_preparing' }
  | { kind: 'confirmed_restart_publishing'; request: { kind: 'dispose'; reason: unknown } | null }
  | { kind: 'confirmed_restart_published' }
  | { kind: 'confirmed_restart_scheduling' }
  | { kind: 'settling_llm'; completion: TerminalCompletion; noticeEntered: boolean }
  | { kind: 'settled_cancelled' };
type AnalystTurnOperation = {
  readonly input: AnalystTurnInput;
  readonly acceptedOperationId: string;
  restartConfirmation: RestartConfirmation | null;
  readonly caller: Deferred<AnalystTurnResult>;
  readonly abort: AbortController;
  readonly tracker: ActivationOperationTracker;
  step: AnalystTurnStep;
  readonly toolInvocations: AnalystToolInvocations;
  newlyRequestedRestart: boolean;
};
type AnalystSessionPhase =
  | { kind: 'idle'; restartConfirmation: RestartConfirmation | null }
  | { kind: 'conversing'; operation: AnalystTurnOperation }
  | { kind: 'failed'; cause: unknown }
  | { kind: 'disposed'; reason: unknown; settling: AnalystTurnOperation | null };

class RecoverablePreparationError extends Error {
  constructor(readonly causeValue: unknown) {
    super('Analyst pure preparation failed.', { cause: causeValue });
  }
}

class AbandonedToolInvocationError extends Error {
  constructor(readonly causeValue: unknown) {
    super('Analyst tool invocation escaped.', { cause: causeValue });
  }
}

export class AnalystDisabledError extends Error {
  constructor() {
    super('Internal Analyst interaction is disabled.');
    this.name = 'AnalystDisabledError';
  }
}
export class AnalystTurnBusyError extends Error {
  constructor() {
    super('Another Analyst turn is active. Retry after it finishes.');
    this.name = 'AnalystTurnBusyError';
  }
}

export class AnalystWorkspaceContextBudgetError extends Error {
  constructor() {
    super('Workspace focus exceeds its size limit. Try sending from a simpler workspace view.');
    this.name = 'AnalystWorkspaceContextBudgetError';
  }
}

export class AnalystSession {
  readonly #sessionId: GlobalConversationSessionId;
  readonly #agentName: import('../../schemas/index.js').AgentName;
  readonly #modelParams: Readonly<
    Pick<LlmModelParams, 'temperature' | 'reasoningEffort'> & { maxTokens: number }
  >;
  readonly #capabilityRequest: CapabilityRequest;
  readonly #candidateChain: readonly Candidate[];
  readonly #routeUsableInputTokens: number;
  readonly #promptTemplates: PromptTemplateRegistry;
  readonly #restartCapability: RestartCapability;
  readonly #conversations: ConversationFileContext;
  readonly #compactionPolicy: AutonomousCompactionPolicy;
  readonly #cardStore: CardService;
  readonly #runtimeCurrent: () => Readonly<{ status: RuntimeStatus; currentCardId: string | null }>;
  readonly #runtimeProjectionChanged: () => void;
  readonly #createInvocationSurface: () => InvocationSurface;
  readonly #shutdownProcesses: () => Promise<void>;
  readonly #llm: ConversationLLMActor;
  readonly #fatalPort: ApplicationFatalPort;
  readonly #cardTypeVocabulary: readonly CardTypeName[];
  #phase: AnalystSessionPhase = { kind: 'idle', restartConfirmation: null };
  #lastTurnCompletion: Promise<void> = Promise.resolve();
  readonly #retiredOperationTrackers = new Set<ActivationOperationTracker>();

  constructor(input: {
    sessionId: GlobalConversationSessionId;
    agentName: import('../../schemas/index.js').AgentName;
    modelParams: Readonly<
      Pick<LlmModelParams, 'temperature' | 'reasoningEffort'> & { maxTokens: number }
    >;
    capabilityRequest: CapabilityRequest;
    candidateChain: readonly Candidate[];
    routeUsableInputTokens: number;
    promptTemplates: PromptTemplateRegistry;
    restartCapability: RestartCapability;
    provider: LLMProviderPort;
    conversations: ConversationFileContext;
    compactionPolicy: AutonomousCompactionPolicy;
    compactor: CompactorPort;
    summarizerProvider: SummarizerProviderPort;
    cardStore: CardService;
    runtimeCurrent(): Readonly<{ status: RuntimeStatus; currentCardId: string | null }>;
    runtimeProjectionChanged(): void;
    createInvocationSurface(): InvocationSurface;
    shutdownProcesses(): Promise<void>;
    fatalPort: ApplicationFatalPort;
    cardTypeVocabulary: readonly CardTypeName[];
  }) {
    this.#sessionId = input.sessionId;
    this.#agentName = input.agentName;
    this.#modelParams = input.modelParams;
    this.#capabilityRequest = input.capabilityRequest;
    this.#candidateChain = Object.freeze([...input.candidateChain]);
    this.#routeUsableInputTokens = input.routeUsableInputTokens;
    this.#promptTemplates = input.promptTemplates;
    this.#restartCapability = input.restartCapability;
    this.#conversations = input.conversations;
    this.#compactionPolicy = input.compactionPolicy;
    this.#cardStore = input.cardStore;
    this.#runtimeCurrent = input.runtimeCurrent;
    this.#runtimeProjectionChanged = input.runtimeProjectionChanged;
    this.#createInvocationSurface = input.createInvocationSurface;
    this.#shutdownProcesses = input.shutdownProcesses;
    this.#fatalPort = input.fatalPort;
    this.#cardTypeVocabulary = input.cardTypeVocabulary;
    this.#llm = new ConversationLLMActor({
      purpose: { kind: 'global-agent' },
      agentId: input.sessionId,
      provider: input.provider,
      conversations: input.conversations,
      compactor: input.compactor,
      summarizerProvider: input.summarizerProvider,
      runtimeProjectionChanged: input.runtimeProjectionChanged,
      fatalPort: input.fatalPort,
    });
  }

  submit(input: AnalystTurnInput): Promise<AnalystTurnResult> {
    if (this.#phase.kind === 'failed') return Promise.reject(this.#phase.cause);
    if (this.#phase.kind === 'disposed') return Promise.reject(this.#phase.reason);
    if (this.#phase.kind === 'conversing') return Promise.reject(new AnalystTurnBusyError());
    if (!input.userContent.trim())
      return Promise.reject(new Error('Analyst turn content must not be empty.'));
    const caller = deferred<AnalystTurnResult>();
    void caller.promise.catch(() => undefined);
    const operation: AnalystTurnOperation = {
      input,
      acceptedOperationId: randomUUID(),
      restartConfirmation: this.#phase.restartConfirmation,
      caller,
      abort: new AbortController(),
      tracker: new ActivationOperationTracker(),
      step:
        this.#phase.restartConfirmation && input.userContent === 'RESTART SERVER'
          ? { kind: 'confirmed_restart_preparing' }
          : { kind: 'preparing' },
      toolInvocations: [],
      newlyRequestedRestart: false,
    };
    this.#phase = { kind: 'conversing', operation };
    const wrapper = operation.tracker.run(operation.abort.signal, (signal) =>
      this.runAnalystTurn(operation, signal),
    );
    const consumer = operation.tracker.trackConsumer(() => this.consumeTurn(operation, wrapper));
    this.#lastTurnCompletion = (async () => {
      await consumer;
      // The consumer handles caller errors; retain the producer's actual outcome.
      await wrapper;
      const outcome = await operation.tracker.join();
      if (outcome.status !== 'joined')
        throw new Error('Analyst turn completion abandoned an external dependency.');
    })();
    void this.#lastTurnCompletion.catch((error) => this.#deliverPublicationFatal(error));
    this.#runtimeProjectionChanged();
    return caller.promise;
  }

  awaitNaturalTurnCompletion(): Promise<void> {
    return this.#lastTurnCompletion;
  }

  executingLlmSnapshot(): ExecutingLlmSnapshot | null {
    if (this.#phase.kind !== 'conversing') return null;
    return Object.freeze({
      sessionId: this.#sessionId,
      agentId: this.#llm.agentId,
      agentName: this.#agentName,
      cardId: null,
      activity: this.#llm.executingActivity(),
      compaction: this.#llm.compactionProgress(),
      providerWait: this.#llm.providerWait(),
    });
  }

  private async runAnalystTurn(
    operation: AnalystTurnOperation,
    signal: AbortSignal,
  ): Promise<AnalystResponse> {
    this.assertCurrent(operation, signal);
    if (operation.step.kind === 'confirmed_restart_preparing')
      return this.runConfirmedRestart(operation);
    let surface: InvocationSurface;
    try {
      surface = this.#createInvocationSurface();
    } catch (error) {
      this.#deliverPublicationFatal(error);
      throw new RecoverablePreparationError(error);
    }
    let preparedInput: Omit<PreparedLlmInvocationInput, 'providerConversation'>;
    try {
      preparedInput = this.prepareInvocationInput(surface, operation.input.workspaceContext);
    } catch (error) {
      if (
        error instanceof AnalystOrientationBudgetError ||
        error instanceof PreparedCompactionCapacityError
      )
        throw new RecoverablePreparationError(error);
      throw error;
    }
    this.assertCurrent(operation, signal);
    settleFinalUnmatchedCall(this.#conversations, this.#sessionId);
    operation.step = { kind: 'starting', ingress: 'publishing' };
    appendConversationBatch(
      this.#conversations,
      buildGlobalAgentIngressRows(
        this.#sessionId,
        operation.acceptedOperationId,
        operation.input.userContent,
        {
          kind: 'prepared',
          role_text: preparedInput.preparedContext.prefix.instructionText,
          activation_id: null,
          caller: { kind: 'global' },
          card: null,
          parent_direction: null,
          node: null,
        },
      ),
    );
    operation.step = { ...operation.step, ingress: 'published' };
    this.assertCurrent(operation, signal);
    const invocationInput: PreparedLlmInvocationInput = {
      ...preparedInput,
      providerConversation: providerConversationProjection(
        readConversation(this.#conversations.projectRoot, this.#sessionId),
        composedPreparedBlocks(preparedInput.preparedContext),
      ),
    };
    operation.step = { kind: 'nested', input: invocationInput };
    const terminal = this.terminalHandoff(operation);
    let outcome = await this.#llm.turn(invocationInput, signal, terminal);
    for (;;) {
      const disposal = this.ownedDisposal(operation);
      const step = operation.step as AnalystTurnStep;
      if (disposal && step.kind !== 'settling_llm') {
        if (step.kind !== 'nested' && step.kind !== 'waiting_tool')
          throw new Error(`Analyst cancelled outcome arrived from '${step.kind}'.`);
        if (outcome.type === 'blocked')
          throw new Error('Analyst-purpose LLM actor produced an autonomous-card blocked outcome.');
        if (outcome.type === 'tool_call') {
          operation.step = {
            kind: 'waiting_tool',
            input: this.#llm.waitingToolInput(outcome),
            outcome,
          };
          const parsed = parseProtocolToolArgs(this.#llm.waitingToolArguments(outcome));
          const params =
            parsed.kind === 'ok'
              ? parsed.args
              : (malformedPrivateToolArguments(outcome.toolName) ?? {});
          const settlement = settleReturnedToolCallWithoutEntry(
            this.#llm,
            outcome,
            'Analyst tool execution was cancelled before entry.',
          );
          if (!settlement) throw new Error('Analyst cancellation lost its returned tool call.');
          const settled = await settlement;
          operation.toolInvocations.push({
            tool: outcome.toolName,
            params,
            result: settled.providerResult,
            sourceInputId: outcome.inputId,
            toolCallId: outcome.toolCallId,
          });
        }
        operation.step = { kind: 'settled_cancelled' };
        throw disposal.reason;
      }
      this.assertCurrentOrSettling(operation, signal);
      if (outcome.type === 'error' || outcome.type === 'result')
        return this.settleTerminalCompletion(operation, outcome);
      if (outcome.type === 'blocked')
        throw new Error('Analyst-purpose LLM actor produced an autonomous-card blocked outcome.');
      operation.step = {
        kind: 'waiting_tool',
        input: this.#llm.waitingToolInput(outcome),
        outcome,
      };
      const rawArguments = this.#llm.waitingToolArguments(outcome);
      const parsed = parseProtocolToolArgs(rawArguments);
      const malformed =
        parsed.kind === 'violation' ? malformedPrivateToolArguments(outcome.toolName) : undefined;
      let params: AnalystToolInvocations[number]['params'];
      let settlement: ToolSettlementInput;
      if (!surface.tools.has(outcome.toolName)) {
        params = parsed.kind === 'ok' ? parsed.args : (malformed ?? {});
        settlement = syntheticToolSettlement(
          'unsupported_tool',
          unsupportedAnalystAction('Analyst', Array.from(surface.tools.keys())),
        );
      } else if (parsed.kind === 'violation') {
        params = malformed ?? {};
        const violation = buildAgentProtocolViolation({
          session_id: this.#sessionId,
          agent_name: this.#agentName,
          tool_call_id: outcome.toolCallId,
          tool_name: outcome.toolName,
          violation: parsed.violation,
          raw: malformed ?? rawArguments,
        });
        settlement = syntheticToolSettlement(
          'rejected_before_execution',
          JSON.stringify(violation),
        );
      } else {
        params = parsed.args;
        try {
          settlement = await invokeToolForLlm(
            surface,
            outcome.toolName,
            parsed.args,
            this.#llm.toolInvocationContext(outcome),
            signal,
          );
        } catch (error) {
          if (this.ownedDisposal(operation)?.reason === error) throw error;
          if (error instanceof PublicationOutcomeUnknownError) {
            operation.step = { kind: 'fatal_tool_invocation' };
            throw error;
          }
          throw new AbandonedToolInvocationError(error);
        }
        if (
          signal.aborted ||
          (this.#phase.kind === 'disposed' && this.#phase.settling === operation)
        ) {
          const settled = await this.#llm.settleToolResultWithoutContinuation(
            outcome.toolCallId,
            settlement,
          );
          operation.toolInvocations.push({
            tool: outcome.toolName,
            params,
            result: settled.providerResult,
            sourceInputId: outcome.inputId,
            toolCallId: outcome.toolCallId,
          });
          operation.step = { kind: 'settled_cancelled' };
          throw this.ownedDisposal(operation)?.reason ?? signal.reason;
        }
        this.assertCurrent(operation, signal);
      }
      const actionOutcome =
        settlement.kind === 'executed'
          ? settlement.execution.providerOutcome
          : settlement.providerOutcome;
      if (outcome.toolName === 'restart_server' && actionOutcome.kind === 'succeeded') {
        const settled = await this.#llm.settleToolResultWithoutContinuation(
          outcome.toolCallId,
          settlement,
        );
        operation.toolInvocations.push({
          tool: outcome.toolName,
          params,
          result: settled.providerResult,
          sourceInputId: outcome.inputId,
          toolCallId: outcome.toolCallId,
        });
        const disposal = this.ownedDisposal(operation);
        if (disposal) {
          operation.step = { kind: 'settled_cancelled' };
          throw disposal.reason;
        }
        operation.newlyRequestedRestart = true;
        return this.response(operation, {
          status: 'confirmation_required',
          confirmationMessage: 'RESTART SERVER',
        });
      }
      const appended = await this.#llm.appendToolResult(outcome.toolCallId, settlement, signal);
      operation.toolInvocations.push({
        tool: outcome.toolName,
        params,
        result: appended.settled.providerResult,
        sourceInputId: outcome.inputId,
        toolCallId: outcome.toolCallId,
      });
      outcome = appended.outcome;
    }
  }

  private runConfirmedRestart(operation: AnalystTurnOperation): AnalystResponse {
    if (!operation.restartConfirmation || !this.#restartCapability.available)
      throw new RecoverablePreparationError(
        new Error(
          'Restart confirmation is unavailable without authenticated operator restart capability.',
        ),
      );
    operation.step = { kind: 'confirmed_restart_publishing', request: null };
    appendConversationBatch(
      this.#conversations,
      buildGlobalAgentIngressRows(
        this.#sessionId,
        operation.acceptedOperationId,
        operation.input.userContent,
        { kind: 'not_applicable', reason: 'non_model_ingress' },
      ),
    );
    const request = operation.step.request;
    operation.step = { kind: 'confirmed_restart_published' };
    if (request) throw request.reason;
    operation.step = { kind: 'confirmed_restart_scheduling' };
    this.#restartCapability.port.schedule();
    operation.restartConfirmation = null;
    return this.response(operation, { status: 'scheduled' });
  }

  private terminalHandoff(operation: AnalystTurnOperation): LlmTerminalHandoff {
    return (completion) => {
      const ownsOperation =
        (this.#phase.kind === 'conversing' && this.#phase.operation === operation) ||
        (this.#phase.kind === 'disposed' && this.#phase.settling === operation);
      if (!ownsOperation) throw new Error('Analyst terminal handoff lost outer ownership.');
      if (operation.step.kind !== 'nested' && operation.step.kind !== 'waiting_tool')
        throw new Error(`Analyst terminal handoff arrived from '${operation.step.kind}'.`);
      if (completion.outcome.type === 'blocked')
        throw new Error('Analyst-purpose LLM actor handed off an autonomous-card blocked outcome.');
      operation.step = {
        kind: 'settling_llm',
        completion: { input: completion.input, outcome: completion.outcome },
        noticeEntered: false,
      };
    };
  }

  private settleTerminalCompletion(
    operation: AnalystTurnOperation,
    outcome: Extract<LLMActorOutcome, { type: 'result' | 'error' }>,
  ): AnalystResponse {
    if (operation.step.kind !== 'settling_llm' || operation.step.completion.outcome !== outcome)
      throw new Error('Analyst terminal promise disagrees with synchronous handoff.');
    if (outcome.type === 'error') {
      operation.step.noticeEntered = true;
      appendConversationBatch(this.#conversations, [
        buildLlmTurnMessage(operation.step.completion.input, this.errorMessage(outcome.error)),
      ]);
    }
    return this.response(operation);
  }

  private prepareInvocationInput(
    surface: InvocationSurface,
    workspaceContext?: ChatWorkspaceContext,
  ): Omit<PreparedLlmInvocationInput, 'providerConversation'> {
    const tools = surfaceToolDefinitions(surface);
    const compiledToolContracts = surfaceToolContracts(surface);
    const cards = this.#cardStore.list();
    const orientation = buildAnalystOrientationSnapshot(
      this.orientationCards(cards),
      this.#runtimeCurrent(),
    );
    const focus = buildAnalystWorkspaceFocus(workspaceContext, cards);
    if (focus.kind === 'budget_exceeded')
      throw new RecoverablePreparationError(new AnalystWorkspaceContextBudgetError());
    const systemPrompt = this.#promptTemplates.render({ kind: 'global-agent' }, this.#agentName, {
      vocabularySnippet: formatVocabularySnippet(this.#cardTypeVocabulary),
    });
    const preparedCompaction = prepareCompaction(
      this.#compactionPolicy,
      systemPrompt,
      tools,
      this.#routeUsableInputTokens,
      this.#modelParams.maxTokens,
    );
    return {
      inputId: randomUUID(),
      agentId: this.#llm.agentId,
      agentName: this.#agentName,
      sessionId: this.#sessionId,
      systemPrompt,
      tools,
      compiledToolContracts,
      terminalToolNames: [],
      modelParams: {
        temperature: this.#modelParams.temperature,
        reasoningEffort: this.#modelParams.reasoningEffort,
      },
      preparedCompaction,
      preparedContext: buildPreparedInvocationContext({
        instructionText: systemPrompt,
        terminalToolNames: [],
        compiledTools: compiledToolContracts,
        stableBlocks: [this.projectTreeBlock(orientation), this.workspaceFocusBlock(focus)],
        preparedCompaction,
      }),
      capabilityRequest: this.#capabilityRequest,
      routePass: { kind: 'ordinary', candidateChain: this.#candidateChain },
    };
  }

  private orientationCards(
    cards: ReturnType<CardService['list']>,
  ): readonly AnalystOrientationCard[] {
    const activeIds = new Set(cards.map((card) => card.id));
    return cards.map((card) => ({
      id: card.id,
      parent: cardParentId(card.id),
      type: card.type,
      status: card.lifecycle.status,
      title: card.title,
      version_seq: card.version_seq,
      children: card.active_child_order.filter((id) => activeIds.has(id)),
    }));
  }

  private workspaceFocusBlock(
    focus: Extract<WorkspaceFocusResult, { kind: 'rendered' }>,
  ): ContextBlock {
    return Object.freeze({
      id: 'analyst.workspace_focus',
      role: 'system',
      content: focus.content,
      storage: 'activation_local',
      replacement: Object.freeze({
        kind: 'latest_snapshot',
        key: 'analyst.workspace_focus',
        contentSha256: sha256Hex(focus.content),
      }),
      audience: 'primary_and_summarizer',
      evidence: Object.freeze({ kind: 'none' }),
    });
  }

  private projectTreeBlock(orientation: AnalystOrientationSnapshot): ContextBlock {
    return Object.freeze({
      id: 'analyst.project_tree',
      role: 'system',
      content: orientation.content,
      storage: 'activation_local',
      replacement: Object.freeze({
        kind: 'latest_snapshot',
        key: 'analyst.project_tree',
        contentSha256: orientation.contentSha256,
      }),
      audience: 'primary_and_summarizer',
      evidence: Object.freeze({ kind: 'none' }),
    });
  }

  private errorMessage(err: unknown): string {
    const error = typeof err === 'string' ? err : err instanceof Error ? err.message : String(err);
    return `Analyst LLM unavailable: ${error}`;
  }

  private response(
    operation: AnalystTurnOperation,
    restart: RestartChatAcknowledgement | null = null,
  ): AnalystResponse {
    const acknowledgement =
      restart ??
      (operation.restartConfirmation || operation.newlyRequestedRestart
        ? { status: 'confirmation_required' as const, confirmationMessage: 'RESTART SERVER' }
        : null);
    return {
      sessionId: this.#sessionId,
      restart: acknowledgement,
      toolInvocations: operation.toolInvocations.length > 0 ? operation.toolInvocations : undefined,
    };
  }

  #deliverPublicationFatal(error: unknown): void {
    if (error instanceof PublicationOutcomeUnknownError)
      this.#fatalPort.publicationOutcomeUnknown(error);
  }
  private assertCurrent(operation: AnalystTurnOperation, signal: AbortSignal): void {
    if (this.#phase.kind !== 'conversing' || this.#phase.operation !== operation)
      throw signal.aborted
        ? signal.reason
        : new Error('Analyst turn lost exact operation authority.');
    signal.throwIfAborted();
  }
  private assertCurrentOrSettling(operation: AnalystTurnOperation, signal: AbortSignal): void {
    const ownsOperation =
      (this.#phase.kind === 'conversing' && this.#phase.operation === operation) ||
      (this.#phase.kind === 'disposed' && this.#phase.settling === operation);
    if (!ownsOperation)
      throw signal.aborted
        ? signal.reason
        : new Error('Analyst turn lost exact operation authority.');
  }

  private ownedDisposal(operation: AnalystTurnOperation): { reason: unknown } | null {
    return this.#phase.kind === 'disposed' && this.#phase.settling === operation
      ? { reason: this.#phase.reason }
      : null;
  }

  private async consumeTurn(
    operation: AnalystTurnOperation,
    wrapper: Promise<AnalystResponse>,
  ): Promise<void> {
    let response: AnalystResponse | null = null;
    let failure: unknown;
    let rejected = false;
    try {
      response = await wrapper;
    } catch (error) {
      this.#deliverPublicationFatal(error);
      rejected = true;
      failure = error;
    }
    operation.tracker.closeAdmission(new Error('Analyst turn settled.'));
    this.#retiredOperationTrackers.add(operation.tracker);
    this.#deliverPublicationFatal(failure);
    let cleanupFailure: unknown;
    try {
      if (operation.step.kind === 'waiting_tool') this.#llm.abandonParkedTurn();
    } catch (error) {
      this.#deliverPublicationFatal(error);
      cleanupFailure = error;
    }
    const disposedPhase = this.#phase.kind === 'disposed' ? this.#phase : null;
    const disposed = disposedPhase !== null;
    const completedDisposal =
      disposedPhase?.settling === operation &&
      rejected &&
      failure === disposedPhase.reason &&
      (operation.step.kind === 'nested' ||
        operation.step.kind === 'waiting_tool' ||
        operation.step.kind === 'settled_cancelled')
        ? disposedPhase
        : null;
    const cancelledDisposalReason = completedDisposal ? { value: completedDisposal.reason } : null;
    if (completedDisposal) {
      try {
        this.#llm.dispose(completedDisposal.reason);
        await this.#llm.join();
      } catch (error) {
        this.#deliverPublicationFatal(error);
        cleanupFailure ??= error;
      }
    }
    const finalFailure = cleanupFailure ?? failure;
    if (!rejected && response && !cleanupFailure) {
      const confirmation =
        operation.restartConfirmation ??
        (operation.newlyRequestedRestart
          ? Object.freeze({ kind: 'restart_confirmation' as const })
          : null);
      if (disposedPhase) disposedPhase.settling = null;
      else this.#phase = { kind: 'idle', restartConfirmation: confirmation };
      operation.caller.resolve(response);
    } else if (
      (finalFailure instanceof RecoverablePreparationError ||
        finalFailure instanceof AbandonedToolInvocationError ||
        (finalFailure instanceof LocalExactAdmissionError &&
          finalFailure.source === 'primary_local' &&
          finalFailure.reason === 'capacity')) &&
      !cleanupFailure &&
      !disposed
    ) {
      this.#phase = {
        kind: 'idle',
        restartConfirmation:
          finalFailure instanceof RecoverablePreparationError
            ? operation.restartConfirmation
            : null,
      };
      operation.caller.reject(
        finalFailure instanceof LocalExactAdmissionError
          ? finalFailure
          : asError(finalFailure.causeValue),
      );
    } else {
      if (disposedPhase) disposedPhase.settling = null;
      else this.#phase = { kind: 'failed', cause: finalFailure };
      operation.caller.reject(
        cancelledDisposalReason && !cleanupFailure
          ? cancelledDisposalReason.value
          : asError(finalFailure),
      );
    }
    this.pruneRetiredTrackers();
    this.#runtimeProjectionChanged();
  }

  private pruneRetiredTrackers(): void {
    for (const tracker of this.#retiredOperationTrackers)
      void tracker.join().then(
        (outcome) => {
          if (outcome.status === 'joined') this.#retiredOperationTrackers.delete(tracker);
        },
        (error) => {
          this.#deliverPublicationFatal(error);
        },
      );
  }

  async shutdownProcesses(): Promise<void> {
    await this.#shutdownProcesses();
  }

  disposeSession(reason: unknown): void {
    if (this.#phase.kind === 'disposed') return;
    if (this.#phase.kind === 'failed' || this.#phase.kind === 'idle') {
      this.#phase = { kind: 'disposed', reason, settling: null };
      this.#llm.dispose(reason);
      return;
    }
    const operation = this.#phase.operation;
    this.#phase = { kind: 'disposed', reason, settling: operation };
    operation.tracker.closeAdmission(reason);
    if (operation.step.kind === 'confirmed_restart_publishing') {
      operation.step.request ??= { kind: 'dispose', reason };
      this.#llm.dispose(reason);
      return;
    }
    if (
      operation.step.kind === 'confirmed_restart_scheduling' ||
      operation.step.kind === 'settling_llm'
    ) {
      this.#llm.dispose(reason);
      return;
    }
    if (operation.step.kind === 'nested' || operation.step.kind === 'waiting_tool') {
      this.#llm.requestGracefulCancellation(reason);
      operation.tracker.cancelAndSettle(reason);
      if (!operation.abort.signal.aborted) operation.abort.abort(reason);
      return;
    }
    const disposition = this.#llm.dispose(reason);
    if (disposition === 'revoked_before_owned_completion') {
      operation.tracker.revoke(reason);
      if (!operation.abort.signal.aborted) operation.abort.abort(reason);
    }
  }

  async joinSession(): Promise<readonly InvocationJoinOutcome[]> {
    const trackers = new Set(this.#retiredOperationTrackers);
    if (this.#phase.kind === 'conversing') trackers.add(this.#phase.operation.tracker);
    if (this.#phase.kind === 'disposed' && this.#phase.settling)
      trackers.add(this.#phase.settling.tracker);
    const joins = [...trackers].map((tracker) => tracker.join());
    const llmJoin = this.#llm.join();
    const settled = await Promise.allSettled([...joins, llmJoin]);
    const failure = settled.find(
      (entry): entry is PromiseRejectedResult => entry.status === 'rejected',
    );
    if (failure) {
      this.#deliverPublicationFatal(failure.reason);
      throw failure.reason;
    }
    return settled.map((entry) => (entry as PromiseFulfilledResult<InvocationJoinOutcome>).value);
  }
}

export class AnalystRuntime {
  readonly #internalEnabled: boolean;
  #session: AnalystSession | null = null;
  #admissionOpen = true;
  readonly #createSession: (input: AnalystTurnInput) => AnalystSession;
  readonly #getAvailableToolNames: () => string[];
  readonly #terminateRoot: (reason: string) => Promise<ProcessStopReport>;
  readonly #assertIngressAllowed: () => void;

  constructor(input: {
    internalEnabled: boolean;
    createSession(input: AnalystTurnInput): AnalystSession;
    getAvailableToolNames(): string[];
    terminateRoot(reason: string): Promise<ProcessStopReport>;
    assertIngressAllowed(): void;
  }) {
    this.#internalEnabled = input.internalEnabled;
    this.#createSession = input.createSession;
    this.#getAvailableToolNames = input.getAvailableToolNames;
    this.#terminateRoot = input.terminateRoot;
    this.#assertIngressAllowed = input.assertIngressAllowed;
  }

  submit(input: AnalystTurnInput): Promise<AnalystTurnResult> {
    if (!this.#internalEnabled) return Promise.reject(new AnalystDisabledError());
    if (!this.#admissionOpen) return Promise.reject(new Error('Analyst admission is closed.'));
    try {
      this.#assertIngressAllowed();
    } catch (error) {
      return Promise.reject(error);
    }
    return this.getOrCreateSession(input).submit(input);
  }

  executingLlmSnapshot(): ExecutingLlmSnapshot | null {
    return this.#session?.executingLlmSnapshot() ?? null;
  }

  getAvailableToolNames(): string[] {
    return this.#getAvailableToolNames();
  }

  awaitNaturalTurnCompletion(): Promise<void> {
    return this.#session?.awaitNaturalTurnCompletion() ?? Promise.resolve();
  }

  closeAdmission(): void {
    this.#admissionOpen = false;
    this.#session?.disposeSession(new Error('Application stopping.'));
  }

  async cleanupForApplicationStop(): Promise<void> {
    this.closeAdmission();
    const session = this.#session;
    let directContainment: Promise<void>;
    try {
      directContainment = session ? session.shutdownProcesses() : Promise.resolve();
    } catch (error) {
      directContainment = Promise.reject(error);
    }
    let rootContainment: Promise<ProcessStopReport>;
    try {
      rootContainment = this.#terminateRoot('application stopping');
    } catch (error) {
      rootContainment = Promise.reject(error);
    }
    let sessionJoin: Promise<readonly InvocationJoinOutcome[]>;
    try {
      sessionJoin = session ? session.joinSession() : Promise.resolve([]);
    } catch (error) {
      sessionJoin = Promise.reject(error);
    }
    const [directSettlement, rootSettlement, joinSettlement] = await Promise.allSettled([
      directContainment,
      rootContainment,
      sessionJoin,
    ]);
    if (rootSettlement.status === 'rejected') throw rootSettlement.reason;
    if (
      rootSettlement.value.failed.length !== 0 ||
      directSettlement.status === 'rejected' ||
      joinSettlement.status === 'rejected'
    )
      throw new Error('Analyst application cleanup failed.');
  }

  private getOrCreateSession(input: AnalystTurnInput): AnalystSession {
    if (!this.#session) this.#session = this.#createSession(input);
    return this.#session;
  }
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
