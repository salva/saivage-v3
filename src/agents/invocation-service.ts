import {
  sha256Hex,
  canonicalValueSha256,
  type AgentName,
  type ConversationSessionId,
} from '../schemas/index.js';
import type { FreshnessEffects, LlmModelParams } from '../contracts/index.js';
import { buildLlmOptions } from './llm-options-factory.js';
import {
  candidatesEqual,
  assertProviderConversationSourceRows,
  ProviderTurnFailure,
  internalCompactionSummarySessionId,
  throwIfPublicationOutcomeUnknown,
  LlmRequestError,
  LLM_OUTAGE_CAUSES,
  AdmittedProviderTurnFailure,
  AdmittedRecoveryIntegrityError,
  AdmissionIntegrityError,
  classifyCandidateLocalAdmission,
  ordinaryAdmittedExecutionAuthority,
  retainedAdmissionStateDiagnostics,
  verifySuspendedAdmittedExecution,
  type Candidate,
  type CapabilityRequest,
  type EffectiveProviderCapabilities,
  type LlmCompleteOptions,
  type ProviderConversationProjection,
  type ProviderTurnCompletion,
  type ObserveProviderWait,
  type PublishIntermediateFailure,
  type ProviderWait,
  type ToolDefinition,
  type ProviderExchangeAttempt,
  type ProviderExchangePublicationContext,
  type CandidateRequestPlan,
  type InvocationRoutePass,
  type PreparedCompaction,
  type AdmittedCandidateAttemptState,
  type AdmittedExecutionBindings,
  type AdmittedRecoveryPreparation,
  type AdmissionSizeLimits,
  type CandidateLocalAdmission,
  type CandidateLocalAdmissionVerdict,
  type OrdinaryAdmittedExecution,
  type OrdinaryAdmittedExecutionAuthority,
  type OrdinaryAdmittedExecutionInputs,
  type OrdinaryPrimaryRequestAdmission,
  type PinnedAdmittedContentPolicyRequest,
  type PinnedContentPolicyPreflight,
  type SuspendedAdmittedExecution,
} from '../contracts/index.js';
import type { ProviderRegistry } from './provider.js';
import type { CandidateAvailability } from './candidate-availability.js';
import { supportsCapabilityRequest } from './provider-capabilities.js';
import { providerConversationRequiresImages } from '../contracts/index.js';
import { defaultInvocationRecoveryPolicy } from './invocation-recovery-policy.js';
import { appendProviderExchangeEntry } from '../persistence/index.js';
import { buildCandidateRequest, CandidateRequestPlanIntegrityError } from './candidate-request.js';
import { projectProviderExchangeForPublication } from './provider-exchange-projection.js';
import { selectLlmProtocolAdapter } from './llm-protocol-adapter.js';
import { executeLlmProviderAttempt } from './llm-provider-attempt.js';
import { FailedProviderRequestDiagnostics } from './failed-provider-request-diagnostics.js';
import type { ProviderAttemptDiagnosticContext } from '../contracts/index.js';
import type { OutboundHttpEmitter } from '../contracts/index.js';
import {
  emitOutboundHttp,
  projectOutboundSource,
  outboundSessionReference,
  outboundIdentityReference,
} from '../observability/index.js';

const INVOCATION_RECOVERY_DELAY_MS = 60_000;
const MAX_INVOCATION_RECOVERY_RETRIES = 3;
const LLM_UNAVAILABILITY_TIMEOUT_MS = 2 * 60 * 60 * 1000;
const WAITABLE_UNAVAILABILITY_REASONS = new Set([
  'server_transient',
  ...LLM_OUTAGE_CAUSES,
  'timeout',
  'rate_limit',
  'unknown',
]);

interface InvocationRequestBase {
  inputId: string;
  agentName: AgentName;
  sessionId: string;
  systemPrompt: string;
  providerConversation: ProviderConversationProjection;
  tools: ToolDefinition[];
  terminalToolNames: string[];
  capabilityRequest: CapabilityRequest;
  routePass: InvocationRoutePass;
}

export type InvocationRequest = InvocationRequestBase &
  (
    | {
        preparedCompaction: PreparedCompaction;
        contextUtilizationFraction?: never;
        modelParams: Pick<LlmModelParams, 'temperature' | 'reasoningEffort'> & {
          maxTokens?: never;
        };
      }
    | {
        preparedCompaction?: never;
        contextUtilizationFraction?: number;
        modelParams: Pick<LlmModelParams, 'temperature' | 'reasoningEffort'> & {
          maxTokens: number;
        };
      }
  );

interface InvocationServiceConfig {
  outboundHttp?: OutboundHttpEmitter;
  failedProviderDiagnostics?: string;
  projectRoot: string;
  registry: ProviderRegistry;
  candidateAvailability: CandidateAvailability;
  freshness: Pick<FreshnessEffects, 'llmExchangeChanged'>;
}

type MutableAdmittedRecord = {
  lastHttpRequestId?: string;
  lastHttpAttemptIndex?: number;
  readonly identity: Candidate;
  readonly routeIndex: number;
  state: AdmittedCandidateAttemptState;
};

type AdmittedExecutionRun = {
  purpose: ProviderWait['purpose'];
  records: MutableAdmittedRecord[];
  plans: Map<number, CandidateRequestPlan>;
  execution: OrdinaryAdmittedExecutionInputs;
  nextAttemptIndex: number;
  startIndex: number;
  publishIntermediateFailure: PublishIntermediateFailure;
  deadlineMs: number;
  lastFailure: unknown;
  mandatoryFirst: Candidate | null;
  recoveryMode: boolean;
  signal?: AbortSignal;
  observeWait?: ObserveProviderWait;
} & (
  | {
      mode: 'ordinary';
      authority: OrdinaryAdmittedExecutionAuthority;
      bindings: AdmittedExecutionBindings;
    }
  | {
      mode: 'pinned';
      bindings: Pick<AdmittedExecutionBindings, 'inputId' | 'sessionId' | 'sourceSessionId'> & {
        agentName?: never;
      };
    }
);

export class InvocationService {
  private readonly outboundHttp?: OutboundHttpEmitter;
  private readonly diagnostics: FailedProviderRequestDiagnostics | undefined;
  private readonly projectRoot: string;
  private readonly candidateAvailability: CandidateAvailability;
  private readonly recoveryDelayMs: number;
  private readonly maxRecoveryRetries: number;
  private readonly registry: ProviderRegistry;
  private readonly freshness: Pick<FreshnessEffects, 'llmExchangeChanged'>;

  constructor(config: InvocationServiceConfig) {
    this.outboundHttp = config.outboundHttp;
    this.diagnostics =
      config.failedProviderDiagnostics === undefined
        ? undefined
        : new FailedProviderRequestDiagnostics(
            config.projectRoot,
            config.failedProviderDiagnostics,
          );
    this.projectRoot = config.projectRoot;
    this.registry = config.registry;
    this.candidateAvailability = config.candidateAvailability;
    this.recoveryDelayMs = INVOCATION_RECOVERY_DELAY_MS;
    this.maxRecoveryRetries = MAX_INVOCATION_RECOVERY_RETRIES;
    this.freshness = config.freshness;
  }

  preparePrimaryRequestAdmission(request: InvocationRequest): OrdinaryPrimaryRequestAdmission {
    if (request.routePass.kind !== 'ordinary')
      throw new Error('Ordinary primary-request admission requires an ordinary route pass.');
    assertProviderConversationSourceRows(request.providerConversation);
    const chain = [...request.routePass.candidateChain];
    for (const [index, candidate] of chain.entries())
      if (
        chain.some((other, otherIndex) => otherIndex > index && candidatesEqual(other, candidate))
      )
        throw new Error(
          `Ordinary candidate chain contains a duplicate configured identity: ${candidate.provider}/${candidate.account ?? '_implicit'}/${candidate.model}.`,
        );
    const capabilityRequest = effectiveImageCapabilityRequest(request);
    const capabilityHash = canonicalValueSha256(capabilityRequest);
    const limits = admissionSizeLimits(request);
    const options = this.buildRequestOptions(request);
    const candidates: CandidateLocalAdmission[] = chain.map(
      (candidate): CandidateLocalAdmission => {
        const capabilities = this.registry.getEffectiveCapabilities(candidate);
        const match = supportsCapabilityRequest(capabilities, capabilityRequest);
        if (!match.supported && capabilityRequest.requiresImages)
          return Object.freeze({
            candidate,
            capabilityRequest,
            capabilityRequestSha256: capabilityHash,
            kind: 'candidate_ineligible',
            reason: { kind: 'capability_mismatch' as const, reasons: [...new Set(match.reasons)] },
          });
        const adapter = selectLlmProtocolAdapter(capabilities.transportProtocol);
        const plan = buildCandidateRequest({
          candidate,
          capabilities,
          adapter,
          systemPrompt: request.systemPrompt,
          providerConversation: request.providerConversation,
          options,
        });
        return admissionVerdict(
          candidate,
          capabilityRequest,
          capabilityHash,
          capabilities,
          plan,
          limits,
        );
      },
    );
    const bindings = executionBindings(request, capabilityRequest, capabilityHash);
    const execution: OrdinaryAdmittedExecutionInputs = Object.freeze({
      capabilityRequest,
      options,
    });
    const admitted = candidates.filter(
      (verdict): verdict is Extract<CandidateLocalAdmission, { kind: 'admitted' }> =>
        verdict.kind === 'admitted',
    );
    if (admitted.length > 0)
      return Object.freeze({
        kind: 'admitted',
        routePass: request.routePass,
        candidates: Object.freeze(candidates),
        executionAuthority: ordinaryAdmittedExecutionAuthority(
          admitted.map((verdict) => verdict.candidate),
        ),
        bindings,
        execution,
      });
    if (candidates.some((verdict) => verdict.kind === 'projection_too_large'))
      return Object.freeze({
        kind: 'local_compaction_required',
        routePass: request.routePass,
        candidates: Object.freeze(candidates),
        bindings,
      });
    return Object.freeze({
      kind: 'local_admission_failed',
      routePass: request.routePass,
      candidates: Object.freeze(candidates),
      bindings,
    });
  }

  preflightPinnedContentPolicyRequest(request: InvocationRequest): PinnedContentPolicyPreflight {
    if (request.routePass.kind !== 'pinned-content-policy-retry')
      throw new Error('Pinned content-policy preflight requires a pinned route pass.');
    assertProviderConversationSourceRows(request.providerConversation);
    const candidate = this.registry.assertCandidate(request.routePass.candidate);
    const capabilityRequest = effectiveImageCapabilityRequest(request);
    const capabilityHash = canonicalValueSha256(capabilityRequest);
    const limits = admissionSizeLimits(request);
    const options = this.buildRequestOptions(request);
    const capabilities = this.registry.getEffectiveCapabilities(candidate);
    const match = supportsCapabilityRequest(capabilities, capabilityRequest);
    if (!match.supported && capabilityRequest.requiresImages)
      return Object.freeze({
        kind: 'rejected',
        candidate,
        verdict: {
          candidate,
          capabilityRequest,
          capabilityRequestSha256: capabilityHash,
          kind: 'candidate_ineligible' as const,
          reason: { kind: 'capability_mismatch' as const, reasons: [...new Set(match.reasons)] },
        },
      });
    const adapter = selectLlmProtocolAdapter(capabilities.transportProtocol);
    const plan = buildCandidateRequest({
      candidate,
      capabilities,
      adapter,
      systemPrompt: request.systemPrompt,
      providerConversation: request.providerConversation,
      options,
    });
    const verdict = admissionVerdict(
      candidate,
      capabilityRequest,
      capabilityHash,
      capabilities,
      plan,
      limits,
    );
    if (verdict.kind === 'admitted')
      return Object.freeze({
        kind: 'admitted',
        plan,
        candidate,
        capabilityRequest,
        inputId: request.inputId,
        options,
        sourceSessionId: request.providerConversation.sourceSessionId,
        invocationSessionId: request.sessionId,
      });
    return Object.freeze({ kind: 'rejected', candidate, verdict });
  }

  async executeAdmittedWithRecovery(
    admission: OrdinaryAdmittedExecution,
    publishIntermediateFailure: PublishIntermediateFailure,
    signal?: AbortSignal,
    observeWait?: ObserveProviderWait,
  ): Promise<ProviderTurnCompletion> {
    return this.executeWithRecovery(
      admission,
      'primary',
      publishIntermediateFailure,
      signal,
      observeWait,
    );
  }

  async executeSummaryWithRecovery(
    admission: OrdinaryAdmittedExecution,
    publishIntermediateFailure: PublishIntermediateFailure,
    signal?: AbortSignal,
    observeWait?: ObserveProviderWait,
  ): Promise<ProviderTurnCompletion> {
    if (admission.kind !== 'admitted')
      throw new AdmissionIntegrityError(
        'Internal-summary execution requires an admitted admission object.',
      );
    if (
      admission.candidates.length !== 1 ||
      admission.candidates[0]?.kind !== 'admitted' ||
      admission.executionAuthority.admittedCandidateIdentities.length !== 1
    )
      throw new AdmissionIntegrityError(
        'Internal-summary execution requires exactly one admitted candidate.',
      );
    return this.executeWithRecovery(
      admission,
      'internal-summary',
      publishIntermediateFailure,
      signal,
      observeWait,
    );
  }

  private async executeWithRecovery(
    admission: OrdinaryAdmittedExecution,
    purpose: ProviderWait['purpose'],
    publishIntermediateFailure: PublishIntermediateFailure,
    signal?: AbortSignal,
    observeWait?: ObserveProviderWait,
  ): Promise<ProviderTurnCompletion> {
    if (admission.kind !== 'admitted')
      throw new AdmissionIntegrityError(
        'Ordinary admitted execution requires an admitted admission object.',
      );
    const records: MutableAdmittedRecord[] = [];
    const plans = new Map<number, CandidateRequestPlan>();
    for (const [routeIndex, verdict] of admission.candidates.entries()) {
      if (verdict.kind !== 'admitted') continue;
      records.push({
        identity: verdict.candidate,
        routeIndex,
        state: { kind: 'untried', attempts: 0, finiteFailures: 0 },
      });
      plans.set(routeIndex, verdict.plan);
    }
    if (records.length !== admission.executionAuthority.admittedCandidateIdentities.length)
      throw new AdmissionIntegrityError(
        'Ordinary admitted records do not match the frozen execution authority membership.',
      );
    return this.runAdmittedExecution({
      mode: 'ordinary',
      startIndex: 0,
      publishIntermediateFailure,
      purpose,
      authority: admission.executionAuthority,
      records,
      plans,
      execution: admission.execution,
      bindings: admission.bindings,
      nextAttemptIndex: 0,
      deadlineMs: Date.now() + LLM_UNAVAILABILITY_TIMEOUT_MS,
      lastFailure: null,
      mandatoryFirst: null,
      recoveryMode: false,
      signal,
      observeWait,
    });
  }

  prepareAdmittedRecovery(args: {
    suspension: SuspendedAdmittedExecution;
    request: InvocationRequest;
  }): AdmittedRecoveryPreparation {
    const { suspension, request } = args;
    if (request.routePass.kind !== 'ordinary')
      throw new AdmittedRecoveryIntegrityError(
        'Admitted recovery preparation requires an ordinary route pass.',
      );
    assertProviderConversationSourceRows(request.providerConversation);
    verifySuspendedAdmittedExecution(suspension);
    const capabilityRequest = effectiveImageCapabilityRequest(request);
    const capabilityHash = canonicalValueSha256(capabilityRequest);
    const bindings = executionBindings(request, capabilityRequest, capabilityHash);
    assertBindingsUnchanged(suspension.bindings, bindings);
    const limits = admissionSizeLimits(request);
    const options = this.buildRequestOptions(request);
    const plans: { routeIndex: number; plan: CandidateRequestPlan }[] = [];
    for (const record of suspension.records) {
      if (record.state.kind === 'exhausted') continue;
      const capabilities = this.registry.getEffectiveCapabilities(record.identity);
      const adapter = selectLlmProtocolAdapter(capabilities.transportProtocol);
      const plan = buildCandidateRequest({
        candidate: record.identity,
        capabilities,
        adapter,
        systemPrompt: request.systemPrompt,
        providerConversation: request.providerConversation,
        options,
      });
      const verdict = admissionVerdict(
        record.identity,
        capabilityRequest,
        capabilityHash,
        capabilities,
        plan,
        limits,
      );
      if (record.state.kind === 'context_failed') {
        if (verdict.kind !== 'admitted')
          throw new ProviderTurnFailure({
            failure_phase: 'provider_attempt',
            provider_exchanges: [],
            originalFailure: recoveryTerminalFailure(
              suspension,
              `the mandatory context-failed candidate did not re-admit for the compacted projection (verdict=${verdict.kind})`,
            ),
            candidate: record.identity,
          });
        plans.push({ routeIndex: record.routeIndex, plan });
        continue;
      }
      if (verdict.kind !== 'admitted')
        throw new AdmittedRecoveryIntegrityError(
          `Retained admitted candidate at route index ${record.routeIndex} no longer admits against the strictly smaller compacted projection.`,
        );
      plans.push({ routeIndex: record.routeIndex, plan });
    }
    return Object.freeze({
      kind: 'recovery_prepared',
      authority: suspension.authority,
      bindings,
      records: suspension.records,
      plans: Object.freeze(plans),
      mandatoryFirstIdentity: suspension.contextFailedIdentity,
      nextAttemptIndex: suspension.nextAttemptIndex,
      deadlineMs: suspension.deadlineMs,
      execution: Object.freeze({ capabilityRequest, options }),
    });
  }

  async resumeAdmittedExecution(
    preparation: AdmittedRecoveryPreparation,
    publishIntermediateFailure: PublishIntermediateFailure,
    signal?: AbortSignal,
    observeWait?: ObserveProviderWait,
  ): Promise<ProviderTurnCompletion> {
    if (preparation.kind !== 'recovery_prepared')
      throw new AdmittedRecoveryIntegrityError(
        'Admitted recovery resume requires a recovery preparation object.',
      );
    const records: MutableAdmittedRecord[] = preparation.records.map((record) => ({
      identity: record.identity,
      routeIndex: record.routeIndex,
      state: record.state,
    }));
    const plans = new Map(preparation.plans.map((entry) => [entry.routeIndex, entry.plan]));
    return this.runAdmittedExecution({
      mode: 'ordinary',
      startIndex: 0,
      publishIntermediateFailure,
      purpose: 'primary',
      authority: preparation.authority,
      records,
      plans,
      execution: preparation.execution,
      bindings: preparation.bindings,
      nextAttemptIndex: preparation.nextAttemptIndex,
      deadlineMs: preparation.deadlineMs,
      lastFailure: null,
      mandatoryFirst: preparation.mandatoryFirstIdentity,
      recoveryMode: true,
      signal,
      observeWait,
    });
  }

  async executePinnedContentPolicyRequest(
    preflight: PinnedAdmittedContentPolicyRequest,
    diagnosticContext: { attemptIndex: number },
    publishIntermediateFailure: PublishIntermediateFailure,
    signal?: AbortSignal,
    observeWait?: ObserveProviderWait,
  ): Promise<ProviderTurnCompletion> {
    return this.runAdmittedExecution({
      mode: 'pinned',
      purpose: 'primary',
      startIndex: diagnosticContext.attemptIndex,
      publishIntermediateFailure,
      records: [
        {
          identity: preflight.candidate,
          routeIndex: 0,
          state: { kind: 'untried', attempts: 0, finiteFailures: 0 },
        },
      ],
      plans: new Map([[0, preflight.plan]]),
      execution: { options: preflight.options, capabilityRequest: preflight.capabilityRequest },
      bindings: {
        inputId: preflight.inputId,
        sessionId: preflight.invocationSessionId,
        sourceSessionId: preflight.sourceSessionId,
      },
      nextAttemptIndex: diagnosticContext.attemptIndex,
      deadlineMs: Date.now() + LLM_UNAVAILABILITY_TIMEOUT_MS,
      lastFailure: null,
      mandatoryFirst: null,
      recoveryMode: false,
      signal,
      observeWait,
    });
  }

  projectProviderExchange(
    ownerSessionId: ConversationSessionId,
    purpose: 'primary' | 'internal-summary',
    sourceInputId: string,
    attempt: ProviderExchangeAttempt,
    context: ProviderExchangePublicationContext,
  ): void {
    if (context.terminalConversationOutputId !== null && attempt.status === 'ok')
      throw new Error(
        'A terminal conversation output id cannot be published with a successful provider attempt.',
      );
    if (context.assistantOutputIds.length > 0 && attempt.status !== 'ok')
      throw new Error('Assistant output ids require a successful provider attempt.');
    if (
      purpose === 'internal-summary' &&
      (context.assistantOutputIds.length || context.terminalConversationOutputId !== null)
    )
      throw new Error('Internal summary attempts cannot reference conversation outputs.');
    const sessionId =
      purpose === 'primary' ? ownerSessionId : internalCompactionSummarySessionId(ownerSessionId);
    const index = attempt.attempt_index;
    if (index === undefined || !Number.isSafeInteger(index) || index < 0)
      throw new Error(`Provider exchange for '${sourceInputId}' has invalid attempt_index.`);
    if (attempt.source_input_id !== sourceInputId)
      throw new Error(
        `Provider exchange source_input_id '${attempt.source_input_id}' does not match '${sourceInputId}'.`,
      );
    const payload = projectProviderExchangeForPublication(
      { ...attempt, attempt_index: index },
      context,
    );
    appendProviderExchangeEntry(this.projectRoot, ownerSessionId, {
      type: 'provider_exchange',
      data: {
        session_id: sessionId,
        source_input_id: sourceInputId,
        attempt_index: index,
        timestamp: attempt.completed_at,
        payload,
      },
    });
    if (purpose === 'primary') this.freshness.llmExchangeChanged(ownerSessionId);
  }

  protected async executeAdmittedPlan(
    plan: CandidateRequestPlan,
    options: LlmCompleteOptions,
    capabilityRequest: Readonly<CapabilityRequest>,
    attemptContext: ProviderAttemptDiagnosticContext,
    onHttpFinished?: (requestId: string) => void,
  ): Promise<ProviderTurnCompletion> {
    return executeLlmProviderAttempt({
      projectRoot: this.projectRoot,
      registry: this.registry,
      plan,
      options,
      capabilityRequest,
      attemptContext,
      diagnostics: this.diagnostics,
      outboundHttp: this.outboundHttp,
      onHttpFinished,
    });
  }

  private buildRequestOptions(request: InvocationRequest): LlmCompleteOptions {
    const outputTokens = requestedCompletionTokensOf(request);
    return buildLlmOptions(
      request.agentName,
      request.tools,
      request.terminalToolNames,
      {
        temperature: request.modelParams.temperature,
        reasoningEffort: request.modelParams.reasoningEffort,
        max_tokens: outputTokens,
      },
      undefined,
      request.inputId,
      { projectRoot: this.projectRoot, sessionId: request.sessionId },
    );
  }

  private async runAdmittedExecution(run: AdmittedExecutionRun): Promise<ProviderTurnCompletion> {
    const { signal } = run;
    let pending: Parameters<PublishIntermediateFailure>[0] | undefined;
    try {
      for (;;) {
        throwIfAborted(signal);
        const now = Date.now();
        this.refreshRecordStates(run.records, run.deadlineMs, run.mode, now);
        let record: MutableAdmittedRecord;
        if (run.mandatoryFirst) {
          const mandatory = run.records.find((entry) =>
            candidatesEqual(entry.identity, run.mandatoryFirst!),
          );
          if (!mandatory)
            throw new AdmittedRecoveryIntegrityError(
              'The mandatory context-failed candidate is not part of the retained admission records.',
            );
          run.mandatoryFirst = null;
          record = mandatory;
        } else {
          const next = this.nextCandidateState(run.records, run.deadlineMs, run.mode, now);
          if (next.kind === 'timeout' || next.kind === 'none') {
            const exhausted = run.lastFailure !== null;
            const reason =
              next.kind === 'timeout'
                ? 'finite availability deadline reached'
                : 'no remaining eligible route or finite retry budget';
            const elapsed = Math.max(0, now - (run.deadlineMs - LLM_UNAVAILABILITY_TIMEOUT_MS));
            const lastKind =
              run.lastFailure instanceof LlmRequestError ? run.lastFailure.failure.kind : 'unknown';
            const message = exhausted
              ? `Provider recovery exhausted: ${reason}; model attempts: ${run.nextAttemptIndex - run.startIndex}; elapsed: ${elapsed} ms; last failure: ${lastKind}.`
              : next.kind === 'timeout'
                ? `No LLM candidate became available for agent '${run.bindings.agentName}' within ${LLM_UNAVAILABILITY_TIMEOUT_MS}ms.`
                : `No healthy candidates available for agent '${run.bindings.agentName}'.`;
            throw new ProviderTurnFailure({
              failure_phase:
                run.nextAttemptIndex > run.startIndex ? 'provider_attempt' : 'pre_provider',
              provider_exchanges: pending ? [pending] : [],
              originalFailure: run.lastFailure ?? new Error(message),
              message,
              exhausted,
              candidate: null,
            });
          }
          if (pending) {
            const attempt = pending;
            pending = undefined;
            run.publishIntermediateFailure(attempt);
            // Publication and its observers may advance the clock or cancel this run.
            continue;
          }
          if (next.kind === 'wait') {
            throwIfAborted(signal);
            if (next.waitMs <= 0) continue;
            const waiting = next.record;
            const state = waiting.state;
            const plan = run.plans.get(waiting.routeIndex);
            const outageState = next.outage;
            const outage = outageState
              ? Object.freeze({
                  attempts: outageState.outage.count,
                  elapsedMs: Math.max(0, now - outageState.outage.startedMs),
                  lastFailure: outageState.outage.cause,
                  eligibleAt: new Date(outageState.untilMs).toISOString(),
                })
              : null;
            const reason =
              state.kind !== 'retry_waiting'
                ? 'availability'
                : state.wait !== 'outage'
                  ? state.wait
                  : state.outage.cause === 'server_overloaded'
                    ? 'overload'
                    : 'outage';
            const snapshot: ProviderWait = Object.freeze({
              purpose: run.purpose,
              reason,
              reevaluateAt: new Date(now + next.waitMs).toISOString(),
              outage,
            });
            emitOutboundHttp(this.outboundHttp, {
              ...projectOutboundSource(run.bindings.sourceSessionId, run.bindings.inputId),
              invocation_session: outboundSessionReference(run.bindings.sessionId),
              service: 'provider',
              purpose: run.purpose,
              endpoint: !plan
                ? 'provider.route'
                : plan.capabilities.transportProtocol === 'openai-responses'
                  ? 'provider.responses'
                  : plan.capabilities.transportProtocol === 'openai-codex-backend'
                    ? 'provider.codex'
                    : 'provider.chat',
              method: 'POST',
              event: 'outbound_http_retry_wait',
              request_id: reason === 'availability' ? undefined : waiting.lastHttpRequestId,
              attempt_index: reason === 'availability' ? undefined : waiting.lastHttpAttemptIndex,
              retry_reason: reason,
              delay_ms: next.waitMs,
              ...(outage && (reason === 'outage' || reason === 'overload')
                ? {
                    outage_attempts: outage.attempts,
                    outage_elapsed_ms: outage.elapsedMs,
                    outage_last_failure: outage.lastFailure,
                    outage_eligible_at: outage.eligibleAt,
                  }
                : { deadline_ms: run.deadlineMs }),
              waiting_candidate_ref: outboundIdentityReference(JSON.stringify(waiting.identity)),
            });
            const observeWait = run.observeWait;
            const sleeping = delayWithAbort(next.waitMs, signal);
            observeWait?.(snapshot);
            try {
              await sleeping;
            } catch (error) {
              throwIfPublicationOutcomeUnknown(error);
              observeWait?.(null);
              throw error;
            }
            observeWait?.(null);
            continue;
          }
          record = next.record;
          if (
            run.mode === 'ordinary' &&
            !isLocalOutage(record.state) &&
            !this.candidateAvailability.isAvailable(record.identity)
          ) {
            const entry = this.candidateAvailability.getEntry(record.identity);
            const attempts = attemptsOf(record.state);
            if (
              entry &&
              entry.state !== 'HEALTHY' &&
              entry.reason &&
              WAITABLE_UNAVAILABILITY_REASONS.has(entry.reason)
            ) {
              record.state = {
                kind: 'temporarily_unavailable',
                finiteFailures: record.state.finiteFailures,
                attempts,
                untilMs: entry.untilMs,
                reason: entry.reason,
              };
            } else {
              record.state = {
                kind: 'exhausted',
                finiteFailures: record.state.finiteFailures,
                attempts,
                lastFailure: lastFailureOf(record.state),
              };
            }
            continue;
          }
        }
        const plan = run.plans.get(record.routeIndex);
        if (!plan)
          throw new AdmittedRecoveryIntegrityError(
            `No admitted plan is retained for route index ${record.routeIndex}.`,
          );
        record.lastHttpRequestId = undefined;
        record.lastHttpAttemptIndex = undefined;
        const attemptIndex = run.nextAttemptIndex;
        if (
          !Number.isSafeInteger(attemptIndex) ||
          attemptIndex < 0 ||
          attemptIndex === Number.MAX_SAFE_INTEGER
        )
          throw new AdmissionIntegrityError('Provider settlement index is out of range.');
        let result: ProviderTurnCompletion;
        try {
          result = await this.executeAdmittedPlan(
            plan,
            { ...run.execution.options, signal },
            run.execution.capabilityRequest,
            {
              sourceSessionId: run.bindings.sourceSessionId,
              invocationSessionId: run.bindings.sessionId,
              inputId: run.bindings.inputId,
              purpose: run.purpose,
              attemptIndex,
            },
            (requestId) => {
              record.lastHttpRequestId = requestId;
              record.lastHttpAttemptIndex = attemptIndex;
            },
          );
        } catch (err) {
          pending = this.handleAdmittedAttemptFailure(run, record, err);
          continue;
        }
        const success = indexSettlement(run, record, result.provider_exchanges, 'ok');
        if (!signal?.aborted) this.candidateAvailability.markSucceeded(record.identity);
        return {
          result: result.result,
          provider_exchanges: [success],
          chatFinishControl: result.chatFinishControl,
          provider_private_context: result.provider_private_context,
        };
      }
    } catch (error) {
      throwIfPublicationOutcomeUnknown(error);
      if (isAbortFromSignal(error, signal) && run.nextAttemptIndex > run.startIndex)
        throw new ProviderTurnFailure({
          failure_phase: 'provider_attempt',
          provider_exchanges: pending ? [pending] : [],
          originalFailure: error,
          candidate: null,
        });
      throw error;
    }
  }

  private handleAdmittedAttemptFailure(
    run: AdmittedExecutionRun,
    record: MutableAdmittedRecord,
    err: unknown,
  ): Parameters<PublishIntermediateFailure>[0] | undefined {
    const signal = run.signal;
    throwIfPublicationOutcomeUnknown(err);
    if (err instanceof CandidateRequestPlanIntegrityError || err instanceof AdmissionIntegrityError)
      throw err;
    const originalFailure = err instanceof ProviderTurnFailure ? err.originalFailure : err;
    const modelAttempt =
      err instanceof ProviderTurnFailure && err.failure_phase === 'provider_attempt';
    if (modelAttempt && (!err.candidate || !candidatesEqual(err.candidate, record.identity)))
      throw new AdmissionIntegrityError('Provider failure does not match the admitted candidate.');
    const current = modelAttempt
      ? indexSettlement(run, record, err.provider_exchanges, 'error')
      : undefined;
    const exchanges: ProviderTurnFailure['provider_exchanges'] = current ? [current] : [];
    // Neither a recorder rejection nor a prior settled exchange grants retry authority.
    // On abort keep a distinct racing failure instead of substituting cancellation.
    const setupFailure =
      originalFailure instanceof LlmRequestError &&
      ['local_setup_error', 'auth_permanent', 'server_transient', 'rate_limit'].includes(
        originalFailure.failure.kind,
      );
    if (signal?.aborted || (!modelAttempt && !setupFailure)) {
      if (run.nextAttemptIndex === run.startIndex) throw err;
      throw new ProviderTurnFailure({
        failure_phase: 'provider_attempt',
        provider_exchanges: exchanges,
        originalFailure,
        candidate: record.identity,
      });
    }
    const attempts = attemptsOf(record.state) + 1;
    const previous = isLocalOutage(record.state) ? record.state.outage : null;
    const now = Date.now();
    const decision = defaultInvocationRecoveryPolicy.decideFailure(originalFailure, {
      now,
      recoveryDelayMs: this.recoveryDelayMs,
      modelOutageCount: modelAttempt ? (previous?.count ?? 0) : null,
    });
    const outage = decision.kind === 'retry' && decision.wait === 'outage';
    const repeatPin = outage && decision.cause === 'server_overloaded';
    if (decision.availability && (run.mode === 'ordinary' || repeatPin))
      this.candidateAvailability.markFailed(record.identity, decision.availability);
    const finiteFailures = record.state.finiteFailures + (outage ? 0 : 1);
    const accounting = { attempts, finiteFailures };
    const contextExhausted =
      modelAttempt &&
      originalFailure instanceof LlmRequestError &&
      originalFailure.failure.kind === 'input_context_exhausted';
    if (contextExhausted && !run.recoveryMode && run.mode === 'ordinary') {
      const turnFailure = new ProviderTurnFailure({
        failure_phase: 'provider_attempt',
        provider_exchanges: exchanges,
        originalFailure,
        candidate: record.identity,
      });
      record.state = Object.freeze({ kind: 'context_failed', ...accounting, failure: turnFailure });
      throw new AdmittedProviderTurnFailure(
        turnFailure,
        Object.freeze({
          authority: run.authority,
          records: Object.freeze(
            run.records.map((entry) =>
              Object.freeze({
                identity: entry.identity,
                routeIndex: entry.routeIndex,
                state: Object.freeze({ ...entry.state }),
              }),
            ),
          ),
          contextFailedIdentity: record.identity,
          nextAttemptIndex: run.nextAttemptIndex,
          deadlineMs: run.deadlineMs,
          bindings: run.bindings,
        }),
      );
    }
    if (decision.kind === 'terminal' || (run.mode === 'pinned' && !repeatPin)) {
      if (contextExhausted && run.recoveryMode) {
        const failure = originalFailure as LlmRequestError;
        throw new ProviderTurnFailure({
          failure_phase: 'provider_attempt',
          provider_exchanges: exchanges,
          originalFailure: new LlmRequestError({
            ...failure.failure,
            message: 'Provider input context remained exhausted after one forced compacted retry.',
          }),
          candidate: record.identity,
        });
      }
      throw new ProviderTurnFailure({
        failure_phase: run.nextAttemptIndex > run.startIndex ? 'provider_attempt' : 'pre_provider',
        provider_exchanges: exchanges,
        originalFailure,
        candidate: record.identity,
      });
    }
    run.lastFailure = originalFailure;
    if (outage) {
      record.state = {
        kind: 'retry_waiting',
        wait: 'outage',
        ...accounting,
        untilMs: decision.availability.untilMs,
        lastFailure: originalFailure,
        outage: Object.freeze({
          count: (previous?.count ?? 0) + 1,
          startedMs: previous?.startedMs ?? now,
          cause: decision.cause,
        }),
      };
    } else if (finiteFailures >= 1 + this.maxRecoveryRetries) {
      record.state = { kind: 'exhausted', ...accounting, lastFailure: originalFailure };
    } else {
      record.state = {
        kind: 'retry_waiting',
        ...accounting,
        wait: decision.wait === 'rate-limit' ? 'rate_limit' : 'standard',
        untilMs:
          decision.wait === 'rate-limit'
            ? decision.availability.untilMs
            : now + decision.retryDelayMs,
        lastFailure: originalFailure,
      };
    }
    return current;
  }

  private nextCandidateState(
    records: MutableAdmittedRecord[],
    deadlineMs: number,
    mode: 'ordinary' | 'pinned',
    now: number,
  ):
    | { kind: 'attempt'; record: MutableAdmittedRecord }
    | { kind: 'wait'; waitMs: number; record: MutableAdmittedRecord; outage?: OutageState }
    | { kind: 'timeout' }
    | { kind: 'none' } {
    if (mode === 'pinned') {
      const record = records[0]!;
      if (isLocalOutage(record.state) && record.state.kind === 'retry_waiting')
        return { kind: 'wait', waitMs: record.state.untilMs - now, record, outage: record.state };
      return { kind: 'attempt', record };
    }
    // Records are in route order, so equal due times keep the first owner.
    let earliest: { record: MutableAdmittedRecord; state: OutageState } | undefined;
    for (const record of records) {
      const state = record.state;
      if (isLocalOutage(state) && (!earliest || state.untilMs < earliest.state.untilMs))
        earliest = { record, state };
    }
    if (earliest) {
      let owner = earliest.record;
      let due = earliest.state.untilMs;
      for (const record of records) {
        const state = record.state;
        if (isLocalOutage(state) || state.kind === 'exhausted' || state.kind === 'context_failed')
          continue;
        let until: number;
        if (state.kind === 'untried' || state.kind === 'retry_ready') {
          if (this.candidateAvailability.isAvailable(record.identity))
            return { kind: 'attempt', record };
          const entry = this.candidateAvailability.getEntry(record.identity);
          if (
            !entry?.reason ||
            !WAITABLE_UNAVAILABILITY_REASONS.has(entry.reason) ||
            now >= deadlineMs
          )
            continue;
          until = entry.untilMs;
        } else until = state.untilMs;
        const check = Math.min(until, deadlineMs);
        if (check < due || (check === due && record.routeIndex < owner.routeIndex)) {
          owner = record;
          due = check;
        }
      }
      if (earliest.state.kind === 'retry_ready')
        return { kind: 'attempt', record: earliest.record };
      return { kind: 'wait', waitMs: due - now, record: owner, outage: earliest.state };
    }
    const untried = records.find(
      (record) =>
        record.state.kind === 'untried' && this.candidateAvailability.isAvailable(record.identity),
    );
    const standardWaiting = records.find(
      (record) => record.state.kind === 'retry_waiting' && record.state.wait === 'standard',
    );
    if (standardWaiting && standardWaiting.state.kind === 'retry_waiting') {
      if (untried) return { kind: 'attempt', record: untried };
      return waitUntil(standardWaiting.state.untilMs, now, deadlineMs, standardWaiting);
    }
    const standardReady = records.find(
      (record) => record.state.kind === 'retry_ready' && record.state.wait === 'standard',
    );
    if (standardReady) return { kind: 'attempt', record: standardReady };
    if (untried) return { kind: 'attempt', record: untried };
    const rateReady = records.find(
      (record) => record.state.kind === 'retry_ready' && record.state.wait === 'rate_limit',
    );
    if (rateReady) return { kind: 'attempt', record: rateReady };
    let rateWaiting: { record: MutableAdmittedRecord; due: number } | undefined;
    for (const record of records) {
      const state = record.state;
      if (state.kind !== 'retry_waiting' || state.wait !== 'rate_limit') continue;
      const due = Math.min(state.untilMs, deadlineMs);
      if (!rateWaiting || due < rateWaiting.due) rateWaiting = { record, due };
    }
    if (rateWaiting) return waitUntil(rateWaiting.due, now, deadlineMs, rateWaiting.record);
    for (const record of records) {
      if (record.state.kind === 'exhausted') continue;
      const entry = this.candidateAvailability.getEntry(record.identity);
      if (!entry || entry.state === 'HEALTHY') continue;
      if (entry.reason && WAITABLE_UNAVAILABILITY_REASONS.has(entry.reason))
        return waitUntil(entry.untilMs, now, deadlineMs, record);
    }
    return now >= deadlineMs ? { kind: 'timeout' } : { kind: 'none' };
  }

  private refreshRecordStates(
    records: MutableAdmittedRecord[],
    deadlineMs: number,
    mode: 'ordinary' | 'pinned',
    now: number,
  ): void {
    for (const record of records) {
      if (mode === 'ordinary' && record.state.kind === 'untried') {
        const entry = this.candidateAvailability.getEntry(record.identity);
        if (
          entry &&
          entry.state !== 'HEALTHY' &&
          now < entry.untilMs &&
          entry.reason &&
          WAITABLE_UNAVAILABILITY_REASONS.has(entry.reason)
        )
          record.state = {
            ...record.state,
            kind: 'temporarily_unavailable',
            untilMs: entry.untilMs,
            reason: entry.reason,
          };
      }
      const state = record.state;
      if (
        now >= deadlineMs &&
        !isLocalOutage(state) &&
        (state.kind === 'retry_waiting' ||
          state.kind === 'retry_ready' ||
          state.kind === 'temporarily_unavailable')
      ) {
        record.state = {
          kind: 'exhausted',
          attempts: state.attempts,
          finiteFailures: state.finiteFailures,
          lastFailure: lastFailureOf(state),
        };
        continue;
      }
      if (state.kind === 'retry_waiting' && state.untilMs <= now)
        record.state = {
          ...state,
          kind: 'retry_ready',
        };
      else if (state.kind === 'temporarily_unavailable') {
        const entry = this.candidateAvailability.getEntry(record.identity);
        if (!entry || entry.state === 'HEALTHY' || now >= entry.untilMs)
          record.state = {
            kind: 'retry_ready',
            finiteFailures: state.finiteFailures,
            untilMs: state.untilMs,
            wait: 'standard',
            attempts: state.attempts,
            lastFailure: undefined,
          };
        else
          record.state = {
            kind: 'temporarily_unavailable',
            finiteFailures: state.finiteFailures,
            attempts: state.attempts,
            untilMs: entry.untilMs,
            reason: entry.reason,
          };
      }
    }
  }
}

type OutageState = Extract<AdmittedCandidateAttemptState, { wait: 'outage' }>;

function isLocalOutage(state: AdmittedCandidateAttemptState): state is OutageState {
  return (
    (state.kind === 'retry_waiting' || state.kind === 'retry_ready') && state.wait === 'outage'
  );
}

function attemptsOf(state: AdmittedCandidateAttemptState): number {
  return state.attempts;
}

function lastFailureOf(state: AdmittedCandidateAttemptState): unknown {
  if (state.kind === 'retry_waiting' || state.kind === 'retry_ready' || state.kind === 'exhausted')
    return state.lastFailure;
  return null;
}

function requestedCompletionTokensOf(request: InvocationRequest): number {
  return request.preparedCompaction !== undefined
    ? request.preparedCompaction.requestedCompletionTokens
    : request.modelParams.maxTokens;
}

function contextUtilizationFractionOf(request: InvocationRequest): number | null {
  return request.preparedCompaction !== undefined
    ? request.preparedCompaction.contextUtilizationFraction
    : (request.contextUtilizationFraction ?? null);
}

function effectiveImageCapabilityRequest(request: InvocationRequest): Readonly<CapabilityRequest> {
  return Object.freeze({
    ...request.capabilityRequest,
    ...(providerConversationRequiresImages(request.providerConversation)
      ? { requiresImages: true }
      : {}),
  });
}

function admissionSizeLimits(request: InvocationRequest): AdmissionSizeLimits {
  const requestedCompletionTokens = requestedCompletionTokensOf(request);
  return {
    contextUtilizationFraction: contextUtilizationFractionOf(request),
    requestedCompletionTokens,
  };
}

function admissionVerdict(
  candidate: Candidate,
  capabilityRequest: Readonly<CapabilityRequest>,
  capabilityHash: string,
  capabilities: EffectiveProviderCapabilities,
  plan: CandidateRequestPlan,
  limits: AdmissionSizeLimits,
): CandidateLocalAdmission {
  const match = supportsCapabilityRequest(capabilities, capabilityRequest);
  const verdict: CandidateLocalAdmissionVerdict = classifyCandidateLocalAdmission({
    capabilities,
    match,
    plan,
    limits,
  });
  return Object.freeze({
    candidate,
    capabilityRequest,
    capabilityRequestSha256: capabilityHash,
    ...verdict,
  });
}

function executionBindings(
  request: InvocationRequest,
  capabilityRequest: Readonly<CapabilityRequest>,
  capabilityHash: string,
): AdmittedExecutionBindings {
  const requestedCompletionTokens = requestedCompletionTokensOf(request);
  return Object.freeze({
    inputId: request.inputId,
    sessionId: request.sessionId,
    agentName: request.agentName,
    sourceSessionId: request.providerConversation.sourceSessionId,
    systemPromptSha256: sha256Hex(request.systemPrompt),
    toolsSha256: canonicalValueSha256(request.tools),
    terminalToolNamesSha256: canonicalValueSha256(request.terminalToolNames),
    capabilityRequest,
    capabilityRequestSha256: capabilityHash,
    temperature: request.modelParams.temperature,
    reasoningEffort: request.modelParams.reasoningEffort,
    requestedCompletionTokens,
    contextUtilizationFraction: contextUtilizationFractionOf(request),
    preparedCompactionSha256: canonicalValueSha256(request.preparedCompaction ?? null),
  });
}

function assertBindingsUnchanged(
  expected: AdmittedExecutionBindings,
  actual: AdmittedExecutionBindings,
): void {
  const fields: readonly (keyof AdmittedExecutionBindings)[] = [
    'inputId',
    'sessionId',
    'agentName',
    'sourceSessionId',
    'systemPromptSha256',
    'toolsSha256',
    'terminalToolNamesSha256',
    'capabilityRequestSha256',
    'temperature',
    'reasoningEffort',
    'requestedCompletionTokens',
    'contextUtilizationFraction',
    'preparedCompactionSha256',
  ];
  for (const field of fields) {
    const left = expected[field];
    const right = actual[field];
    if (left !== right)
      throw new AdmittedRecoveryIntegrityError(
        `Suspended admitted execution binding '${field}' changed across authoritative compaction ('${String(left)}' != '${String(right)}').`,
      );
  }
}

function recoveryTerminalFailure(
  suspension: SuspendedAdmittedExecution,
  detail: string,
): LlmRequestError {
  const contextRecord = suspension.records.find((record) => record.state.kind === 'context_failed');
  if (!contextRecord || contextRecord.state.kind !== 'context_failed')
    throw new AdmittedRecoveryIntegrityError(
      'Suspended admitted execution lost its context-failed record.',
    );
  const original = contextRecord.state.failure.originalFailure;
  const diagnostics = JSON.stringify(retainedAdmissionStateDiagnostics(suspension));
  if (original instanceof LlmRequestError)
    return new LlmRequestError({
      ...original.failure,
      message: `Provider input context exhausted; ordinary authoritative recovery terminated because ${detail}. ${diagnostics}`,
    });
  return new LlmRequestError({
    kind: 'input_context_exhausted',
    provider: 'unknown',
    status: 0,
    message: `Provider input context exhausted; ordinary authoritative recovery terminated because ${detail}.`,
  });
}

function waitUntil(
  untilMs: number,
  now: number,
  deadlineMs: number,
  record: MutableAdmittedRecord,
): { kind: 'wait'; waitMs: number; record: MutableAdmittedRecord } | { kind: 'timeout' } {
  const remainingMs = deadlineMs - now;
  if (remainingMs <= 0) return { kind: 'timeout' };
  return { kind: 'wait', waitMs: Math.min(Math.max(0, untilMs - now), remainingMs), record };
}

function delayWithAbort(delayMs: number, signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal);
  if (delayMs <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    const onAbort = () => {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', onAbort);
      reject(abortReason(signal));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortReason(signal);
}

function abortReason(signal?: AbortSignal): unknown {
  if (signal?.reason !== undefined) return signal.reason;
  if (typeof DOMException !== 'undefined')
    return new DOMException('The operation was aborted.', 'AbortError');
  const error = new Error('The operation was aborted.');
  error.name = 'AbortError';
  return error;
}

function isAbortFromSignal(error: unknown, signal?: AbortSignal): boolean {
  return signal?.aborted === true && error === signal.reason;
}

function indexSettlement<S extends ProviderExchangeAttempt['status']>(
  run: AdmittedExecutionRun,
  record: MutableAdmittedRecord,
  attempts: ProviderTurnCompletion['provider_exchanges'],
  status: S,
): Extract<ProviderExchangeAttempt, { status: S }> & { attempt_index: number } {
  const [attempt] = attempts;
  if (
    attempts.length !== 1 ||
    attempt?.status !== status ||
    attempt.attempt_index !== undefined ||
    attempt.source_input_id !== run.bindings.inputId ||
    !candidatesEqual({ ...attempt, account: attempt.account ?? null }, record.identity) ||
    (status === 'error' && attempt.terminal_tool_fired !== null)
  )
    throw new AdmissionIntegrityError(
      `Invalid ${status} provider_exchange settlement for input '${run.bindings.inputId}'.`,
    );
  return {
    ...(attempt as Extract<ProviderExchangeAttempt, { status: S }>),
    attempt_index: run.nextAttemptIndex++,
  };
}
