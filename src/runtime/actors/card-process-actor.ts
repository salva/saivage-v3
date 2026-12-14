import { randomUUID } from 'node:crypto';
import {
  BaseActor,
  type ActorLifecycleContext,
  type ActorTransitionContext,
} from '../micro-actor/index.js';
import type { CardActivationOutcome } from '../../contracts/tool-api.js';
import type {
  AcceptedSource,
  CardActivationInput,
  PlannerChildControlPort,
} from './card-activation-owner.js';
import { ConversationLLMActor, type CompactorPort, type LLMProviderPort } from './llm-actor.js';
import type { ConversationFileContext } from '../../persistence/session-api.js';
import { RuntimeGate } from '../runtime-gate.js';
import { invokeOperation } from './operation-execution.js';
import { resolveExecutionInputs } from '../card-process/operation-routing.js';
import type { CardService } from '../../cards/store-api.js';
import type { McpToolInvocationPort } from '../../mcp/manager-api.js';
import type { ProcessRunner } from '../process-runner.js';
import type { ManagedProcessScope } from '../managed-process-group-registry.js';
import type { PromptTemplateRegistry } from '../../utils/prompt-api.js';
import type { AutonomousCompactionPolicy } from './compaction/compactor.js';
import type { SummarizerProviderPort } from './compaction/summarizer.js';
import {
  type CompiledCardTypeWorkflow,
  type CompiledRuntimeWorkflows,
  type ProcessPosition,
} from '../card-process/card-process-config.js';
import {
  NodeExecution,
  type AcceptedNodeResult,
  type NodeExecutionResult,
  type NodeTransition,
} from './node-execution.js';
import type { ExecutingLlmSnapshot } from './executing-llm-snapshot.js';
import { deferred, type Deferred } from './deferred.js';
import { ActivationOperationTracker, type InvocationJoinOutcome } from './invocation-lifecycle.js';
import { isRuntimeStoppedInterruption } from './runtime-stopped-interruption.js';
import {
  conversationSessionIdentity,
  parseConversationSessionId,
  type RuntimeOwnedBlockedResult,
} from '../../schemas/index.js';
import {
  PublicationOutcomeUnknownError,
  type ApplicationFatalPort,
} from '../../contracts/index.js';

type ProcessOutcome = Exclude<CardActivationOutcome, { status: 'cancelled' | 'stopped' }>;

export class CardProcessActor extends BaseActor {
  readonly cardId: string;
  readonly process: CompiledCardTypeWorkflow;
  readonly #provider: LLMProviderPort;
  readonly #conversations: ConversationFileContext;
  readonly #gate: RuntimeGate;
  readonly #compactor: CompactorPort;
  readonly #summarizerProvider: SummarizerProviderPort;
  readonly #runtimeProjectionChanged: (change?: 'wait-only') => void;
  readonly #notifyActorMainFailure: (error: unknown) => void;
  readonly #fatalPort: ApplicationFatalPort;
  readonly #activeLlmActors = new Map<string, ConversationLLMActor>();
  readonly #runner: NodeExecution;
  readonly #operationResources: Pick<
    import('./operation-execution.js').OperationInvocation,
    'projectRoot' | 'selectedConfigPath' | 'processRunner' | 'runtimeProcessRootScope'
  >;
  #result: Deferred<ProcessOutcome> | null = null;
  #activationInput: CardActivationInput | null = null;
  #activationSignal: AbortSignal | null = null;
  #operationTracker: ActivationOperationTracker | null = null;
  #joiningLlmActors: readonly ConversationLLMActor[] | null = null;
  #activationJoin: Promise<readonly InvocationJoinOutcome[]> | null = null;
  #llmInvocationsDisposed = false;
  #currentExecutingLlm: ConversationLLMActor | null = null;
  #executionOrdinal: number | null = null;
  #correctionReturnEntry: CardActivationInput['entry'] | undefined;
  #stagedResult: AcceptedNodeResult | null = null;
  #stagedBlocked: RuntimeOwnedBlockedResult | null = null;
  #stagedFailure: Error | null = null;
  readonly #acceptedByNode = new Map<string, AcceptedNodeResult>();
  #terminalSource: AcceptedSource | null = null;
  #activationSettled = false;
  #preJoinFailure: { readonly error: unknown } | null = null;
  #interruptionReason: unknown | null = null;
  #finalLlmDisposalReason: unknown | null = null;
  #nodeControl: 'open' | 'result' | 'interrupt' | null = null;
  #retiringNode: {
    ordinal: number;
    reason: Error;
    tracker: ActivationOperationTracker;
    actors: readonly ConversationLLMActor[];
    completion: Promise<void>;
    join: Promise<readonly InvocationJoinOutcome[]> | null;
  } | null = null;
  #successorGuard: Promise<void> | null = null;
  #nonagentInFlight: { kind: 'node'; ordinal: number } | { kind: 'card-hook' } | null = null;

  constructor(args: {
    projectRoot: string;
    selectedConfigPath: string;
    cardId: string;
    process: CompiledCardTypeWorkflow;
    workflows: CompiledRuntimeWorkflows;
    store: CardService;
    parentControl: PlannerChildControlPort;
    notifyCard: import('./node-execution.js').NodeExecutionDeps['notifyCard'];
    provider: LLMProviderPort;
    conversations: ConversationFileContext;
    processRunner: ProcessRunner;
    runtimeProcessRootScope: ManagedProcessScope;
    promptTemplates: PromptTemplateRegistry;
    runtimeProjectionChanged(change?: 'wait-only'): void;
    onActorMainFailure(error: unknown): void;
    fatalPort: ApplicationFatalPort;
    gate: RuntimeGate;
    mcpToolInvocation: McpToolInvocationPort;
    retrieval?: import('../../contracts/observed-collections.js').RetrievalPort;
    outboundHttp?: import('../../contracts/index.js').OutboundHttpEmitter;
    compactor: CompactorPort;
    compactionConfig: AutonomousCompactionPolicy;
    summarizerProvider: SummarizerProviderPort;
  }) {
    super(args.process.initialStateId, args.process.states);
    this.cardId = args.cardId;
    this.process = args.process;
    this.#provider = args.provider;
    this.#conversations = args.conversations;
    this.#gate = args.gate;
    this.#compactor = args.compactor;
    this.#summarizerProvider = args.summarizerProvider;
    this.#runtimeProjectionChanged = args.runtimeProjectionChanged;
    this.#notifyActorMainFailure = args.onActorMainFailure;
    this.#fatalPort = args.fatalPort;
    this.#operationResources = {
      projectRoot: args.projectRoot,
      selectedConfigPath: args.selectedConfigPath,
      processRunner: args.processRunner,
      runtimeProcessRootScope: args.runtimeProcessRootScope,
    };
    this.#runner = new NodeExecution(
      {
        projectRoot: args.projectRoot,
        selectedConfigPath: args.selectedConfigPath,
        cardId: args.cardId,
        store: args.store,
        parentControl: args.parentControl,
        notifyCard: args.notifyCard,
        processRunner: args.processRunner,
        runtimeProcessRootScope: args.runtimeProcessRootScope,
        mcpToolInvocation: args.mcpToolInvocation,
        retrieval: args.retrieval,
        outboundHttp: args.outboundHttp,
        promptTemplates: args.promptTemplates,
        conversations: args.conversations,
        compactionConfig: args.compactionConfig,
        workflows: args.workflows,
      },
      {
        createLlm: (id) => this.#createMainLlm(id),
        selectLlm: (llm) => this.#selectExecutingLlm(llm),
        freshInputId: () => this.#freshSourceInputId(),
        assertCurrentActivation: (input) => this.#assertCurrentActivation(input),
        assertCurrentNode: (ordinal) => {
          if (!this.canInterruptNode(ordinal))
            throw new Error('Source acceptance lost its current node control.');
        },
        assertPromotionAvailable: (transition) => {
          if (
            transition.semantic.kind !== 'configured-outcome' ||
            !transition.semantic.terminalBehavior
          )
            throw new Error('Terminal acceptance requires configured terminal behavior.');
          const promotion = transition.semantic.terminalBehavior.promotion;
          if (promotion.kind === 'latest-node' && !this.#acceptedByNode.has(promotion.nodeId))
            throw new Error(`Promoted node '${promotion.nodeId}' has no accepted result.`);
        },
        promotedResult: (transition) => {
          if (transition.semantic.kind !== 'configured-outcome')
            throw new Error('Source promotion requires a configured outcome.');
          const promotion = transition.semantic.terminalBehavior?.promotion;
          if (promotion?.kind !== 'latest-node')
            throw new Error('Source promotion requires a previous accepted node.');
          return this.#acceptedByNode.get(promotion.nodeId) ?? null;
        },
        claimResultHandoff: (ordinal) => {
          // Result handoff and urgent claim compete for the same exact node control winner.
          if (this.#executionOrdinal !== ordinal || this.#nodeControl !== 'open')
            throw new Error(`Node '${this.cardId}' result handoff lost control admission.`);
          this.#nodeControl = 'result';
        },
        claimedNodeInterruption: (ordinal) => this.#retiringNode?.ordinal === ordinal,
        retainSettlementFailure: (error) => this.#retainPreJoinFailure(error),
      },
    );
  }

  activate(input: CardActivationInput, signal: AbortSignal): Promise<ProcessOutcome> {
    if (this.#result !== null)
      throw new Error(`Card process '${this.cardId}' must be activated exactly once.`);
    const event = input.nativeSource?.correctionPending()
      ? 'native:correction'
      : `activate:${input.entry}`;
    this.#activationInput = input;
    this.#correctionReturnEntry = input.entry;
    this.#activationSignal = signal;
    this.#executionOrdinal = null;
    this.#activationSettled = false;
    this.#preJoinFailure = null;
    this.#operationTracker = new ActivationOperationTracker();
    this.#acceptedByNode.clear();
    this.#result = deferred<ProcessOutcome>();
    this.parkedSendEvent(event);
    return this.#result.promise;
  }

  disposeActivation(reason: unknown): void {
    if (this.#nonagentInFlight) {
      this.prepareForRuntimeHalt(reason);
      return;
    }
    if (this.#result) this.#rejectActivation(reason, true);
    this.#joiningLlmActors ??= [...this.#activeLlmActors.values()];
    if (!this.#llmInvocationsDisposed) {
      for (const llm of this.#joiningLlmActors)
        this.#capturePreJoinFailure(() => llm.dispose(reason));
      this.#llmInvocationsDisposed = true;
    }
    if (this.#operationTracker)
      this.#capturePreJoinFailure(() => this.#operationTracker!.revoke(reason));
  }

  settleSourceWriters(): Promise<void> {
    return this.#runner.settleSourceWriters();
  }

  acceptedTerminalSource(): AcceptedSource | null {
    return this.#terminalSource;
  }

  /** Natural settlement only; the Supervisor supplies the exact known committed publication. */
  afterActivationCommit(
    committed: ReturnType<CardService['commitActivationOutcome']>,
    activationId: string,
    signal: AbortSignal,
  ): Promise<void> {
    const hook = this.process.afterActivationCommit;
    const status = committed.card.lifecycle.status;
    if (!hook || !hook.statuses.some((selected) => selected === status)) return Promise.resolve();
    if (status !== 'done' && status !== 'blocked' && status !== 'failed')
      throw new Error('Card hook requires a natural committed outcome.');
    const tracker = this.#operationTracker;
    if (!tracker || this.#nonagentInFlight)
      throw new Error('Card hook requires the settled node consumer and activation tracker.');
    let settlementFailure: { error: unknown } | null = null;
    this.#nonagentInFlight = { kind: 'card-hook' };
    return tracker
      .run(signal, async (operationSignal) => {
        try {
          operationSignal.throwIfAborted();
          const inputs = resolveExecutionInputs(
            hook.execution.operation.inputs,
            hook.execution.inputs,
            {},
            {},
            {
              card_id: committed.card.id,
              card_type: committed.card.type,
              card_title: committed.card.title,
              committed_status: status,
            },
          );
          await invokeOperation({
            collectOutput: false,
            ...this.#operationResources,
            cardId: this.cardId,
            execution: hook.execution,
            inputs,
            signal: operationSignal,
            binding: {
              kind: 'card-hook',
              activation_id: activationId,
              hook: 'after_activation_commit',
              committed_card_artifact: committed.artifact,
              status,
            },
            retainSettlementFailure: (error) => {
              settlementFailure ??= { error };
              this.#retainPreJoinFailure(error);
            },
          });
        } catch (error) {
          if (error instanceof PublicationOutcomeUnknownError)
            this.#fatalPort.publicationOutcomeUnknown(error);
          throw error;
        }
      })
      .then(
        () =>
          tracker.trackConsumer(() => {
            this.#nonagentInFlight = null;
          }),
        (error) => {
          if (error instanceof PublicationOutcomeUnknownError)
            this.#fatalPort.publicationOutcomeUnknown(error);
          return tracker.trackConsumer(() => {
            this.#nonagentInFlight = null;
            if (settlementFailure) throw settlementFailure.error;
            if (signal.aborted && error !== signal.reason) throw error;
            // Ordinary operation failure is advisory. Exact halt interruption is consumed too;
            // the Supervisor's owner/halt recheck, not this consumer, decides release.
          });
        },
      );
  }

  // Stop and active-card cancellation select local settlement policy before activation abort.
  prepareForRuntimeHalt(reason: unknown): void {
    if (!this.#nonagentInFlight && !this.#retiringNode && this.#interruptionReason === null) {
      this.disposeActivation(reason);
      return;
    }
    this.#interruptionReason ??= reason;
    this.#finalLlmDisposalReason ??= this.#interruptionReason;
    this.stopAfterCurrentTask();
    if (this.#result) this.#rejectActivation(this.#interruptionReason, true);
    this.#joiningLlmActors ??= [...this.#activeLlmActors.values()];
    for (const llm of this.#joiningLlmActors)
      this.#capturePreJoinFailure(() => llm.requestGracefulCancellation(this.#interruptionReason));
    this.#operationTracker?.cancelAndSettle(this.#interruptionReason);
  }

  canInterruptNode(ordinal: number): boolean {
    const node = this.process.states.get(this.state());
    return (
      this.#result !== null &&
      !this.#activationSettled &&
      this.#executionOrdinal === ordinal &&
      node?.kind === 'node' &&
      this.#nodeControl === 'open' &&
      this.#retiringNode === null
    );
  }

  claimNodeInterruption(ordinal: number, completion: Promise<void>, reason: Error): void {
    if (!this.canInterruptNode(ordinal) || !this.#operationTracker)
      throw new Error(`Processor '${this.cardId}' node interruption is no longer claimable.`);
    this.#nodeControl = 'interrupt';
    // Capture old resources before successor admission can replace the current tracker/LLMs.
    this.#retiringNode = {
      ordinal,
      completion,
      reason,
      tracker: this.#operationTracker,
      actors: [...this.#activeLlmActors.values()],
      join: null,
    };
  }

  interruptClaimedNodeGracefully(): void {
    const claim = this.#retiringNode;
    if (!claim) throw new Error(`Processor '${this.cardId}' has no claimed node interruption.`);
    for (const llm of claim.actors) llm.requestGracefulCancellation(claim.reason);
    claim.tracker.cancelAndSettle(claim.reason);
  }

  joinInterruptedNode(): Promise<readonly InvocationJoinOutcome[]> {
    const claim = this.#retiringNode;
    if (!claim) throw new Error(`Processor '${this.cardId}' has no retiring node.`);
    claim.join ??= (async () => {
      const trackerOutcome = await claim.tracker.join();
      for (const llm of claim.actors) llm.dispose(claim.reason);
      const llmOutcomes = await Promise.all(claim.actors.map((llm) => llm.join()));
      for (const llm of claim.actors) {
        if (this.#activeLlmActors.get(llm.agentId) === llm)
          this.#activeLlmActors.delete(llm.agentId);
      }
      this.#runtimeProjectionChanged();
      return [...llmOutcomes, trackerOutcome];
    })();
    return claim.join;
  }

  interruptActivationGracefully(reason: unknown): void {
    if (!this.#result || this.#activationSettled || this.#interruptionReason !== null)
      throw new Error(`Processor '${this.cardId}' has no open activation to interrupt.`);
    this.#interruptionReason = reason;
    this.#finalLlmDisposalReason = reason;
    this.stopAfterCurrentTask();
    this.#rejectActivation(reason, false);
    this.#joiningLlmActors ??= [...this.#activeLlmActors.values()];
    for (const llm of this.#joiningLlmActors)
      this.#capturePreJoinFailure(() => llm.requestGracefulCancellation(reason));
    this.#operationTracker?.cancelAndSettle(reason);
  }

  suppressContinuationAndPrepareJoin(reason: unknown): void {
    this.#joiningLlmActors ??= [...this.#activeLlmActors.values()];
    for (const llm of this.#joiningLlmActors)
      this.#capturePreJoinFailure(() => llm.suppressContinuation(reason));
    if (this.#operationTracker)
      this.#capturePreJoinFailure(() => this.#operationTracker!.closeAdmission(reason));
  }

  joinActivation(): Promise<readonly InvocationJoinOutcome[]> {
    const actors = this.#joiningLlmActors;
    if (!actors)
      throw new Error(`Processor '${this.cardId}' must dispose activation admission before join.`);
    this.#activationJoin ??= this.#performActivationJoin(actors);
    return this.#activationJoin;
  }

  async #performActivationJoin(
    actors: readonly ConversationLLMActor[],
  ): Promise<readonly InvocationJoinOutcome[]> {
    const trackerJoin = this.#operationTracker
      ? (() => {
          try {
            return this.#operationTracker!.join();
          } catch (error) {
            return Promise.reject(error);
          }
        })()
      : Promise.resolve<InvocationJoinOutcome | null>(null);
    const retiringJoin = this.#retiringNode
      ? this.joinInterruptedNode()
      : Promise.resolve<readonly InvocationJoinOutcome[]>([]);
    const lifecycleJoin = trackerJoin.then(
      () => this.awaitLifecycleSettlement(),
      () => this.awaitLifecycleSettlement(),
    );
    const operationSettled = await Promise.allSettled([trackerJoin, lifecycleJoin, retiringJoin]);
    if (this.#finalLlmDisposalReason !== null && !this.#llmInvocationsDisposed) {
      for (const llm of actors)
        this.#capturePreJoinFailure(() => llm.dispose(this.#finalLlmDisposalReason));
      this.#llmInvocationsDisposed = true;
    }
    const actorJoins = actors.map((llm) => {
      try {
        return llm.join();
      } catch (error) {
        return Promise.reject(error);
      }
    });
    const actorSettled = await Promise.allSettled(actorJoins);
    let selectedFailure = this.#preJoinFailure;
    for (let index = 0; index < actorJoins.length; index++) {
      const result = actorSettled[index]!;
      if (!selectedFailure && result.status === 'rejected')
        selectedFailure = { error: result.reason };
    }
    const trackerResult = operationSettled[0]!;
    if (!selectedFailure && trackerResult.status === 'rejected')
      selectedFailure = { error: trackerResult.reason };
    const lifecycleResult = operationSettled[1]!;
    if (!selectedFailure && lifecycleResult.status === 'rejected')
      selectedFailure = { error: lifecycleResult.reason };
    const retiringResult = operationSettled[2]!;
    if (!selectedFailure && retiringResult.status === 'rejected')
      selectedFailure = { error: retiringResult.reason };
    const hadActors = this.#activeLlmActors.size > 0;
    this.#activeLlmActors.clear();
    if (hadActors) {
      try {
        this.#runtimeProjectionChanged();
      } catch (error) {
        selectedFailure ??= { error };
      }
    }
    if (selectedFailure) throw selectedFailure.error;
    const outcomes = actorSettled.map(
      (entry) => (entry as PromiseFulfilledResult<InvocationJoinOutcome>).value,
    );
    const trackerOutcome = (trackerResult as PromiseFulfilledResult<InvocationJoinOutcome | null>)
      .value;
    return [
      ...outcomes,
      ...(trackerOutcome ? [trackerOutcome] : []),
      ...(retiringResult as PromiseFulfilledResult<readonly InvocationJoinOutcome[]>).value,
    ];
  }

  processPosition(): ProcessPosition {
    const stateId = this.state();
    const metadata = this.process.states.get(stateId);
    if (!metadata)
      throw new Error(
        `Workflow '${this.process.cardType}' has no metadata for current state '${stateId}'.`,
      );
    if (metadata.kind === 'ready')
      return Object.freeze({ cardType: this.process.cardType, stateId, kind: 'ready' });
    if (metadata.kind === 'entry')
      return Object.freeze({
        cardType: this.process.cardType,
        stateId,
        kind: 'entry',
        entry: metadata.entry,
      });
    if (metadata.kind === 'terminal')
      return Object.freeze({
        cardType: this.process.cardType,
        stateId,
        kind: 'terminal',
        terminal: metadata.terminal,
      });
    if (this.#executionOrdinal === null)
      throw new Error(`Process node '${stateId}' has no execution ordinal.`);
    return Object.freeze({
      cardType: this.process.cardType,
      stateId,
      kind: 'node',
      nodeId: metadata.nodeId,
      executionOrdinal: this.#executionOrdinal,
    });
  }

  executingLlmSnapshot(): ExecutingLlmSnapshot | null {
    if (!this.#result || this.process.states.get(this.state())?.kind !== 'node') return null;
    const llm = this.#currentExecutingLlm;
    if (!llm) return null;
    const identity = conversationSessionIdentity(parseConversationSessionId(llm.agentId));
    if (identity.cardId !== this.cardId)
      throw new Error(
        `Current LLM actor '${llm.agentId}' does not belong to processor '${this.cardId}'.`,
      );
    return Object.freeze({
      sessionId: parseConversationSessionId(llm.agentId),
      agentId: llm.agentId,
      agentName: identity.agentName,
      cardId: identity.cardId,
      activity: llm.executingActivity(),
      compaction: llm.compactionProgress(),
      providerWait: llm.providerWait(),
    });
  }

  protected onStateEntered(context: ActorLifecycleContext): void {
    const metadata = this.process.states.get(context.target);
    if (!metadata)
      throw new Error(
        `Workflow '${this.process.cardType}' entered unknown state '${context.target}'.`,
      );
    if (metadata.kind === 'ready') return;
    if (
      !this.#result ||
      !this.#activationInput ||
      !this.#activationSignal ||
      !this.#operationTracker
    )
      throw new Error(
        `Card process '${this.cardId}' entered '${context.target}' without an activation.`,
      );
    if (metadata.kind === 'entry') {
      if (this.#activationInput.entry !== metadata.entry)
        throw new Error(
          `Card process '${this.cardId}' activation entry disagrees with state '${context.target}'.`,
        );
      this.sendEvent('entry:route');
      return;
    }
    if (metadata.kind === 'terminal') {
      this.#settleTerminal(metadata.terminal, context);
      return;
    }
    if (context.event === 'notification:interrupt' && this.#interruptionReason !== null) return;
    if (context.source === null || this.#executionOrdinal === null)
      throw new Error(
        `Process node '${context.target}' requires an external transition and ordinal.`,
      );
    const transition: NodeTransition = Object.freeze({
      context,
      acceptedResult: this.#stagedResult,
    });
    this.#stagedResult = null;
    const input = this.#activationInput;
    const activationSignal = this.#activationSignal;
    const tracker = this.#operationTracker;
    const ordinal = this.#executionOrdinal;
    const guard =
      context.event === 'notification:interrupt' ||
      context.event === 'native:correction' ||
      context.event === 'native:verified:STOPPED'
        ? this.#successorGuard
        : null;
    if (context.event === 'notification:interrupt' && !guard)
      throw new Error('Interrupted node successor has no settlement guard.');
    this.#nodeControl = guard ? 'interrupt' : 'open';
    if (metadata.execution.kind === 'action') {
      if (this.#nonagentInFlight) throw new Error('Nonagent operation is already in flight.');
      this.#nonagentInFlight = { kind: 'node', ordinal };
    }
    // Capture the guard into ordinary tracked work; execute owns all preparation and stays below it.
    this.runTask(
      () =>
        tracker.run(activationSignal, async (operationSignal) => {
          try {
            if (guard) {
              await guard;
              operationSignal.throwIfAborted();
              this.#assertCurrentActivation(input);
              this.#retiringNode = null;
              this.#successorGuard = null;
              this.#nodeControl = 'open';
            }
            return await this.#runner.execute({
              process: this.process,
              stateId: context.target,
              node: metadata,
              transition,
              input,
              signal: operationSignal,
              nodeOrdinal: ordinal,
              correctionReturnEntry: this.#correctionReturnEntry,
            });
          } catch (error) {
            if (error instanceof PublicationOutcomeUnknownError)
              this.#fatalPort.publicationOutcomeUnknown(error);
            throw error;
          }
        }),
      {
        onDone: (accepted) => {
          void tracker.trackConsumer(() => {
            this.#retireNonagentNode(ordinal);
            if (this.#interruptionReason !== null) return;
            this.#acceptNodeResult(context.target, accepted);
          });
        },
        onFailed: (error) => {
          if (error instanceof PublicationOutcomeUnknownError)
            this.#fatalPort.publicationOutcomeUnknown(error);
          void tracker.trackConsumer(() => {
            this.#retireNonagentNode(ordinal);
            this.#acceptNodeFailure(error);
          });
        },
      },
    );
  }

  protected onTransition(context: ActorTransitionContext): void {
    const source = this.process.states.get(context.source);
    const target = this.process.states.get(context.target);
    if (!source || !target)
      throw new Error(
        `Process transition '${context.source}' -> '${context.target}' has missing metadata.`,
      );
    const semantic = source.on.get(context.event)?.semantic;
    if (
      source.kind === 'ready' &&
      target.kind === 'node' &&
      target.purpose === 'git-correction' &&
      semantic?.kind === 'native-correction-entry'
    )
      this.#executionOrdinal = 0;
    else if (source.kind === 'entry' && target.kind === 'node') this.#executionOrdinal = 0;
    else if (source.kind === 'node' && target.kind === 'node') {
      if (
        (!context.event.startsWith('result:') &&
          context.event !== 'notification:interrupt' &&
          semantic?.kind !== 'native-correction-entry' &&
          semantic?.kind !== 'native-correction-return') ||
        this.#executionOrdinal === null
      )
        throw new Error(`Process node transition '${context.event}' cannot reserve an ordinal.`);
      this.#executionOrdinal += 1;
    }
    this.#runtimeProjectionChanged();
  }

  protected onActorMainFailure(error: unknown): void {
    let hookFailure: unknown;
    let hasHookFailure = false;
    try {
      if (!this.#result)
        throw new Error(
          `Card process '${this.cardId}' actor main failed without activation ownership.`,
        );
      this.#rejectActivation(error, true);
    } catch (settlementError) {
      hookFailure = settlementError;
      hasHookFailure = true;
    }
    try {
      this.#notifyActorMainFailure(error);
    } catch (notificationError) {
      if (!hasHookFailure) {
        hookFailure = notificationError;
        hasHookFailure = true;
      }
    }
    if (hasHookFailure) throw hookFailure;
  }

  protected onFatalTaskError(error: unknown): void {
    if (error instanceof PublicationOutcomeUnknownError)
      this.#fatalPort.publicationOutcomeUnknown(error);
  }

  #acceptNodeResult(sourceState: string, accepted: NodeExecutionResult): void {
    if (this.state() !== sourceState)
      throw new Error(`Node result for '${sourceState}' arrived in '${this.state()}'.`);
    if ('kind' in accepted && accepted.kind === 'node-interrupted') {
      const claim = this.#retiringNode;
      if (!claim || claim.ordinal !== accepted.ordinal)
        throw new Error(`Processor '${this.cardId}' received an unclaimed node interruption.`);
      this.#currentExecutingLlm = null;
      if (this.#interruptionReason === null) {
        // The old consumer acknowledges by installing one guarded successor/event, not awaiting
        // Supervisor completion: that completion first joins this captured retiring consumer.
        this.#operationTracker = new ActivationOperationTracker();
        this.#successorGuard = claim.completion;
        this.#correctionReturnEntry = 'STOPPED';
        const interrupted = this.process.states.get(sourceState);
        this.sendEvent(
          this.#activationInput?.nativeSource?.correctionPending()
            ? 'native:correction'
            : interrupted?.kind === 'node' && interrupted.purpose === 'git-correction'
              ? 'native:verified:STOPPED'
              : 'notification:interrupt',
        );
      }
      this.#runtimeProjectionChanged();
      return;
    }
    if (isRuntimeOwnedBlocked(accepted)) {
      this.#stagedBlocked = accepted;
      this.sendEvent('execution:blocked');
      return;
    }
    const event = accepted.event;
    const sourceNode = this.process.states.get(sourceState);
    if (sourceNode?.kind === 'node' && sourceNode.purpose === 'git-correction') {
      const route = sourceNode.on.get(event);
      if (
        !route ||
        (route.semantic.kind !== 'native-correction-return' &&
          route.semantic.kind !== 'native-correction-outcome')
      )
        throw new Error('Correction result lacks its native route.');
      this.#stagedResult = accepted;
      this.sendEvent(event);
      return;
    }
    const transition = this.process.states.get(sourceState)?.on.get(event);
    if (
      !transition ||
      (transition.semantic.kind !== 'configured-outcome' &&
        transition.semantic.kind !== 'configured-pending-notifications') ||
      transition.semantic.outcome !== accepted.outcome
    )
      throw new Error(`Node '${sourceState}' returned unconfigured event '${event}'.`);
    this.#stagedResult = accepted;
    this.#acceptedByNode.set(accepted.nodeId, accepted);
    this.sendEvent(event);
  }

  #acceptNodeFailure(error: Error): void {
    if (
      this.#retiringNode &&
      this.#nodeControl === 'interrupt' &&
      this.#interruptionReason === null
    )
      throw error;
    if (this.#interruptionReason !== null) {
      if (error === this.#interruptionReason) return;
      this.#retainPreJoinFailure(error);
      return;
    }
    this.#stagedFailure = error;
    this.sendEvent('execution:failed');
  }

  #settleTerminal(terminal: 'DONE' | 'BLOCKED' | 'FAILED', context: ActorLifecycleContext): void {
    if (context.source === null)
      throw new Error(`Process terminal '${terminal}' cannot be an initial state.`);
    const transition = this.process.states.get(context.source)?.on.get(context.event);
    if (!transition || transition.targetStateId !== context.target)
      throw new Error(
        `Process terminal transition '${context.source}'/'${context.event}' is not compiled.`,
      );
    const target = this.process.states.get(transition.targetStateId);
    if (!target || target.kind !== 'terminal' || target.terminal !== terminal)
      throw new Error(
        `Process terminal transition '${context.source}'/'${context.event}' has invalid target.`,
      );
    const failure = this.#stagedFailure;
    const accepted = this.#stagedResult;
    const blocked = this.#stagedBlocked;
    if (transition.semantic.kind === 'runtime-terminal' && transition.semantic.cause === 'failed') {
      if (!failure || accepted)
        throw new Error(`FAILED terminal has invalid staged failure state.`);
    } else if (
      transition.semantic.kind === 'runtime-terminal' &&
      transition.semantic.cause === 'blocked'
    ) {
      if (!blocked || failure || accepted || terminal !== 'BLOCKED')
        throw new Error(`BLOCKED terminal has invalid staged runtime-owned state.`);
    } else {
      if (
        (transition.semantic.kind !== 'configured-outcome' &&
          transition.semantic.kind !== 'native-correction-outcome') ||
        !accepted ||
        failure ||
        blocked ||
        context.event !== accepted.event ||
        transition.semantic.outcome !== accepted.outcome
      )
        throw new Error(`Process terminal '${terminal}' has invalid staged result state.`);
    }
    if (
      this.#currentExecutingLlm?.executingActivity().mode === 'waiting' &&
      !this.#joiningLlmActors
    )
      throw new Error(
        `Processor '${this.cardId}' settled while its current LLM actor was waiting.`,
      );
    this.#currentExecutingLlm = null;
    this.#runtimeProjectionChanged();
    if (!this.#joiningLlmActors) {
      for (const llm of this.#activeLlmActors.values()) llm.abandonParkedTurn();
      const hadActors = this.#activeLlmActors.size > 0;
      this.#activeLlmActors.clear();
      if (hadActors) this.#runtimeProjectionChanged();
    }
    if (failure && isRuntimeStoppedInterruption(failure)) this.#rejectActivation(failure, true);
    else {
      const correctionOutcome = transition.semantic.kind === 'native-correction-outcome';
      const behavior =
        transition.semantic.kind === 'configured-outcome'
          ? transition.semantic.terminalBehavior
          : null;
      const promoted = behavior
        ? behavior.promotion.kind === 'current'
          ? accepted!
          : this.#acceptedByNode.get(behavior.promotion.nodeId)
        : null;
      if (!failure && !blocked && !correctionOutcome && (!behavior || !promoted))
        throw new Error('Accepted terminal route has no promoted result.');
      this.#terminalSource = terminal === 'DONE' ? promoted!.source : null;
      const summary =
        blocked?.summary ??
        failure?.message ??
        (correctionOutcome ? accepted!.summary : promoted!.summary);
      const result =
        blocked ??
        (failure
          ? { kind: 'runtime-failure' as const, summary }
          : {
              kind: 'workflow-result' as const,
              terminal,
              executor: (correctionOutcome ? accepted! : promoted!).executor,
              node_id: (correctionOutcome ? accepted! : promoted!).nodeId,
              outcome: (correctionOutcome ? accepted! : promoted!).outcome,
              summary,
              records: (behavior?.exportRecords ?? []).map((record) => {
                const projection = accepted!.acceptedRecords.find(
                  (value) => value.name === record.name,
                );
                if (!projection)
                  throw new Error(`Accepted terminal export '${record.name}' is missing.`);
                return projection;
              }),
            });
      const outcome: ProcessOutcome =
        terminal === 'DONE'
          ? {
              status: 'done',
              summary,
              result: result as import('../../schemas/index.js').DoneResult,
            }
          : terminal === 'BLOCKED'
            ? {
                status: 'blocked',
                summary,
                result: result as import('../../schemas/index.js').BlockedResult,
              }
            : {
                status: 'failed',
                summary,
                result: result as import('../../schemas/index.js').FailedResult,
              };
      this.#resolveActivation(outcome, true);
    }
    this.#activationInput = null;
    this.#activationSignal = null;
    this.#stagedResult = null;
    this.#stagedBlocked = null;
    this.#stagedFailure = null;
  }

  #createMainLlm(agentId: string): ConversationLLMActor {
    const existing = this.#activeLlmActors.get(agentId);
    if (existing) return existing;
    const llm = new ConversationLLMActor({
      purpose: { kind: 'autonomous-card', cardId: this.cardId },
      agentId,
      provider: this.#provider,
      conversations: this.#conversations,
      gate: this.#gate,
      compactor: this.#compactor,
      summarizerProvider: this.#summarizerProvider,
      runtimeProjectionChanged: this.#runtimeProjectionChanged,
      fatalPort: this.#fatalPort,
    });
    this.#activeLlmActors.set(agentId, llm);
    this.#runtimeProjectionChanged();
    return llm;
  }
  #retireNonagentNode(ordinal: number): void {
    if (this.#nonagentInFlight?.kind === 'node' && this.#nonagentInFlight.ordinal === ordinal)
      this.#nonagentInFlight = null;
  }
  #selectExecutingLlm(llm: ConversationLLMActor | null): void {
    const current = this.#currentExecutingLlm;
    if (!current) {
      this.#currentExecutingLlm = llm;
      llm?.resetExecutingActivity();
      this.#runtimeProjectionChanged();
      return;
    }
    if (current === llm) return;
    current.assertInvocationCanHandoff();
    if (current.executingActivity().mode !== 'active')
      throw new Error(`Processor '${this.cardId}' cannot hand off an LLM actor while waiting.`);
    this.#currentExecutingLlm = llm;
    llm?.resetExecutingActivity();
    this.#runtimeProjectionChanged();
  }
  #freshSourceInputId(): string {
    return randomUUID();
  }
  #assertCurrentActivation(input: CardActivationInput): void {
    if (this.#activationInput === input && this.#interruptionReason !== null)
      throw this.#interruptionReason;
    if (this.#activationInput !== input || this.#activationSettled)
      throw new Error(`Card process '${this.cardId}' activation is no longer current.`);
  }
  #capturePreJoinFailure(run: () => void): void {
    try {
      run();
    } catch (error) {
      this.#retainPreJoinFailure(error);
    }
  }
  #retainPreJoinFailure(error: unknown): void {
    this.#preJoinFailure ??= { error };
  }
  #resolveActivation(outcome: ProcessOutcome, allowSettledContainmentLoss = false): boolean {
    if (!this.#result) throw new Error(`Card process '${this.cardId}' has no activation result.`);
    if (this.#activationSettled) {
      if (allowSettledContainmentLoss) return false;
      throw new Error(`Card process '${this.cardId}' activation was already settled.`);
    }
    this.#activationSettled = true;
    this.#result.resolve(outcome);
    return true;
  }
  #rejectActivation(error: unknown, allowSettledContainmentLoss: boolean): boolean {
    if (!this.#result) throw new Error(`Card process '${this.cardId}' has no activation result.`);
    if (this.#activationSettled) {
      if (allowSettledContainmentLoss) return false;
      throw new Error(`Card process '${this.cardId}' activation was already settled.`);
    }
    this.#activationSettled = true;
    this.#result.reject(error);
    return true;
  }
}

function isRuntimeOwnedBlocked(
  result: import('./node-execution.js').NodeExecutionResult,
): result is RuntimeOwnedBlockedResult {
  return (
    'kind' in result &&
    (result.kind === 'content-policy-refusal' ||
      result.kind === 'compaction-summary-blocked' ||
      result.kind === 'git-workflow-blocked')
  );
}
