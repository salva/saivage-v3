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
  'server_overloaded',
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
  settled: ProviderExchangeAttempt[];
  deadlineMs: number;
  lastFailure: unknown;
  mandatoryFirst: Candidate | null;
  recoveryMode: boolean;
  signal?: AbortSignal;
  observeWait?: ObserveProviderWait;
  diagnosticOffset: number;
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
    signal?: AbortSignal,
    observeWait?: ObserveProviderWait,
  ): Promise<ProviderTurnCompletion> {
    return this.executeWithRecovery(admission, 'primary', signal, observeWait);
  }

  async executeSummaryWithRecovery(
    admission: OrdinaryAdmittedExecution,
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
    return this.executeWithRecovery(admission, 'internal-summary', signal, observeWait);
  }

  private async executeWithRecovery(
    admission: OrdinaryAdmittedExecution,
    purpose: ProviderWait['purpose'],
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
        state: { kind: 'untried', attempts: 0, finiteFailures: 0, overloadDelayMs: 30_000 },
      });
      plans.set(routeIndex, verdict.plan);
    }
    if (records.length !== admission.executionAuthority.admittedCandidateIdentities.length)
      throw new AdmissionIntegrityError(
        'Ordinary admitted records do not match the frozen execution authority membership.',
      );
    return this.runAdmittedExecution({
      mode: 'ordinary',
      diagnosticOffset: 0,
      purpose,
      authority: admission.executionAuthority,
      records,
      plans,
      execution: admission.execution,
      bindings: admission.bindings,
      settled: [],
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
            provider_exchanges: [...suspension.settledProviderAttempts],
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
      records: suspension.records.map((record) =>
        Object.freeze({
          identity: record.identity,
          routeIndex: record.routeIndex,
          state: Object.freeze({ ...record.state }),
        }),
      ),
      plans: Object.freeze(plans),
      mandatoryFirstIdentity: suspension.contextFailedIdentity,
      settledProviderAttempts: suspension.settledProviderAttempts,
      deadlineMs: suspension.deadlineMs,
      execution: Object.freeze({ capabilityRequest, options }),
    });
  }

  async resumeAdmittedExecution(
    preparation: AdmittedRecoveryPreparation,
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
      diagnosticOffset: 0,
      purpose: 'primary',
      authority: preparation.authority,
      records,
      plans,
      execution: preparation.execution,
      bindings: preparation.bindings,
      settled: [...preparation.settledProviderAttempts],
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
    signal?: AbortSignal,
    observeWait?: ObserveProviderWait,
  ): Promise<ProviderTurnCompletion> {
    return this.runAdmittedExecution({
      mode: 'pinned',
      purpose: 'primary',
      diagnosticOffset: diagnosticContext.attemptIndex,
      records: [
        {
          identity: preflight.candidate,
          routeIndex: 0,
          state: { kind: 'untried', attempts: 0, finiteFailures: 0, overloadDelayMs: 30_000 },
        },
      ],
      plans: new Map([[0, preflight.plan]]),
      execution: { options: preflight.options, capabilityRequest: preflight.capabilityRequest },
      bindings: {
        inputId: preflight.inputId,
        sessionId: preflight.invocationSessionId,
        sourceSessionId: preflight.sourceSessionId,
      },
      settled: [],
      deadlineMs: Date.now() + LLM_UNAVAILABILITY_TIMEOUT_MS,
      lastFailure: null,
      mandatoryFirst: null,
      recoveryMode: false,
      signal,
      observeWait,
    });
  }

  projectProviderExchanges(
    ownerSessionId: ConversationSessionId,
    purpose: 'primary' | 'internal-summary',
    sourceInputId: string,
    attempts: ProviderExchangeAttempt[],
    context: ProviderExchangePublicationContext,
  ): void {
    const hasOk = attempts.some((attempt) => attempt.status === 'ok');
    if (context.terminalConversationOutputId !== null && hasOk)
      throw new Error(
        'A terminal conversation output id cannot be published with a successful provider attempt.',
      );
    if (context.assistantOutputIds.length > 0 && !hasOk)
      throw new Error('Assistant output ids require a successful provider attempt.');
    const sessionId =
      purpose === 'primary' ? ownerSessionId : internalCompactionSummarySessionId(ownerSessionId);
    for (const attempt of attempts) {
      if (attempt.attempt_index === undefined)
        throw new Error(`Provider exchange for '${sourceInputId}' is missing attempt_index.`);
      if (attempt.source_input_id !== sourceInputId)
        throw new Error(
          `Provider exchange source_input_id '${attempt.source_input_id}' does not match '${sourceInputId}'.`,
        );
      const payload = projectProviderExchangeForPublication(
        attempt as ProviderExchangeAttempt & { attempt_index: number },
        attempt.status === 'ok'
          ? { assistantOutputIds: context.assistantOutputIds, terminalConversationOutputId: null }
          : {
              assistantOutputIds: [],
              terminalConversationOutputId: hasOk ? null : context.terminalConversationOutputId,
            },
      );
      appendProviderExchangeEntry(this.projectRoot, ownerSessionId, {
        type: 'provider_exchange' as const,
        data: {
          session_id: sessionId,
          source_input_id: sourceInputId,
          attempt_index: attempt.attempt_index,
          timestamp: attempt.completed_at,
          payload,
        },
      });
      if (purpose === 'primary') this.freshness.llmExchangeChanged(ownerSessionId);
    }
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
    try {
      for (;;) {
        throwIfAborted(signal);
        this.refreshRecordStates(run.records, run.deadlineMs, run.mode);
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
          const next = this.nextCandidateState(run.records, run.deadlineMs, run.mode);
          if (next.kind === 'timeout') {
            const message = `No LLM candidate became available for agent '${run.bindings.agentName}' within ${LLM_UNAVAILABILITY_TIMEOUT_MS}ms.`;
            throw new ProviderTurnFailure({
              failure_phase: run.settled.length > 0 ? 'provider_attempt' : 'pre_provider',
              provider_exchanges: run.settled,
              originalFailure: run.lastFailure ?? new Error(message),
              message,
              candidate: null,
            });
          }
          if (next.kind === 'wait') {
            throwIfAborted(signal);
            const waiting = next.record;
            const state = waiting?.state;
            const plan = waiting ? run.plans.get(waiting.routeIndex) : undefined;
            const reason = state?.kind === 'retry_waiting' ? state.wait : 'availability';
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
              request_id: waiting?.lastHttpRequestId,
              attempt_index:
                waiting?.lastHttpAttemptIndex ?? run.diagnosticOffset + run.settled.length,
              retry_reason: reason,
              delay_ms: next.waitMs,
              ...(state?.kind === 'retry_waiting' && state.wait === 'overload'
                ? {}
                : { deadline_ms: run.deadlineMs }),
              // This is the selected wait owner, not a promise of the next dispatch:
              // the existing scheduler recomputes route eligibility after waking.
              ...(waiting
                ? {
                    waiting_candidate_ref: outboundIdentityReference(
                      JSON.stringify(waiting.identity),
                    ),
                  }
                : {}),
            });
            const observeWait = next.waitMs > 0 ? run.observeWait : undefined;
            const sleeping = delayWithAbort(next.waitMs, signal);
            observeWait?.(
              Object.freeze({
                purpose: run.purpose,
                reason,
                reevaluateAt: new Date(Date.now() + next.waitMs).toISOString(),
              }),
            );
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
          if (next.kind === 'none') {
            const originalFailure =
              run.lastFailure ??
              new Error(`No healthy candidates available for agent '${run.bindings.agentName}'.`);
            throw new ProviderTurnFailure({
              failure_phase: run.settled.length > 0 ? 'provider_attempt' : 'pre_provider',
              provider_exchanges: run.settled,
              originalFailure,
              candidate: null,
            });
          }
          record = next.record;
          if (
            run.mode === 'ordinary' &&
            !isLocalOverload(record.state) &&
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
                overloadDelayMs: record.state.overloadDelayMs,
                attempts,
                untilMs: entry.untilMs,
                reason: entry.reason,
              };
            } else {
              record.state = {
                kind: 'exhausted',
                finiteFailures: record.state.finiteFailures,
                overloadDelayMs: record.state.overloadDelayMs,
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
        try {
          const result = await this.executeAdmittedPlan(
            plan,
            { ...run.execution.options, signal },
            run.execution.capabilityRequest,
            {
              sourceSessionId: run.bindings.sourceSessionId,
              invocationSessionId: run.bindings.sessionId,
              inputId: run.bindings.inputId,
              purpose: run.purpose,
              attemptIndex: run.diagnosticOffset + run.settled.length,
            },
            (requestId) => {
              record.lastHttpRequestId = requestId;
              record.lastHttpAttemptIndex = run.diagnosticOffset + run.settled.length;
            },
          );
          run.settled.push(
            ...indexProviderExchangeAttempts(
              run.bindings.inputId,
              run.settled.length,
              result.provider_exchanges,
            ),
          );
          if (!signal?.aborted) this.candidateAvailability.markSucceeded(record.identity);
          return {
            result: result.result,
            provider_exchanges: run.settled,
            chatFinishControl: result.chatFinishControl,
            provider_private_context: result.provider_private_context,
          };
        } catch (err) {
          const outcome = this.handleAdmittedAttemptFailure(run, record, err);
          if (outcome !== null) throw outcome;
        }
      }
    } catch (error) {
      throwIfPublicationOutcomeUnknown(error);
      if (isAbortFromSignal(error, signal) && run.settled.length > 0)
        throw new ProviderTurnFailure({
          failure_phase: 'provider_attempt',
          provider_exchanges: run.settled,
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
  ): unknown {
    const signal = run.signal;
    throwIfPublicationOutcomeUnknown(err);
    if (err instanceof CandidateRequestPlanIntegrityError || err instanceof AdmissionIntegrityError)
      return err;
    const originalFailure = err instanceof ProviderTurnFailure ? err.originalFailure : err;
    if (err instanceof ProviderTurnFailure && err.failure_phase === 'provider_attempt') {
      if (err.provider_exchanges.length === 0)
        return new Error(
          `Provider attempt for input '${run.bindings.inputId}' settled without a provider_exchange envelope.`,
        );
      run.settled.push(
        ...indexProviderExchangeAttempts(
          run.bindings.inputId,
          run.settled.length,
          err.provider_exchanges,
        ),
      );
    }
    // Once aborted, retain the actual failure and all settled evidence, without
    // handing a distinct failure to recovery (which could substitute cancellation).
    if (signal?.aborted) {
      if (run.settled.length === 0) return err;
      return new ProviderTurnFailure({
        failure_phase: 'provider_attempt',
        provider_exchanges: run.settled,
        originalFailure,
        candidate: record.identity,
      });
    }
    const attempts = attemptsOf(record.state) + 1;
    const decision = defaultInvocationRecoveryPolicy.decideFailure(originalFailure, {
      candidate: record.identity,
      recoveryDelayMs: this.recoveryDelayMs,
      overloadDelayMs: record.state.overloadDelayMs,
    });
    if (
      decision.availability &&
      (run.mode === 'ordinary' || (decision.kind === 'retry' && decision.wait === 'overload'))
    ) {
      this.candidateAvailability.markFailed(record.identity, decision.availability);
    }
    const overloaded = decision.kind === 'retry' && decision.wait === 'overload';
    const finiteFailures = record.state.finiteFailures + (overloaded ? 0 : 1);
    const overloadDelayMs = overloaded
      ? Math.min(600_000, record.state.overloadDelayMs * 2)
      : 30_000;
    const accounting = { attempts, finiteFailures, overloadDelayMs };
    const contextExhausted =
      err instanceof ProviderTurnFailure &&
      err.failure_phase === 'provider_attempt' &&
      originalFailure instanceof LlmRequestError &&
      originalFailure.failure.kind === 'input_context_exhausted';
    if (contextExhausted && !run.recoveryMode && run.mode === 'ordinary') {
      record.state = Object.freeze({ kind: 'context_failed', ...accounting, failure: err });
      const turnFailure = new ProviderTurnFailure({
        failure_phase: 'provider_attempt',
        provider_exchanges: run.settled,
        originalFailure,
        candidate: record.identity,
      });
      return new AdmittedProviderTurnFailure(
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
          settledProviderAttempts: Object.freeze([...run.settled]),
          deadlineMs: run.deadlineMs,
          bindings: run.bindings,
        }),
      );
    }
    if (decision.kind === 'terminal' || (run.mode === 'pinned' && !overloaded)) {
      if (contextExhausted && run.recoveryMode) {
        const failure = originalFailure as LlmRequestError;
        return new ProviderTurnFailure({
          failure_phase: 'provider_attempt',
          provider_exchanges: run.settled,
          originalFailure: new LlmRequestError({
            ...failure.failure,
            message: 'Provider input context remained exhausted after one forced compacted retry.',
          }),
          candidate: record.identity,
        });
      }
      return new ProviderTurnFailure({
        failure_phase: run.settled.length > 0 ? 'provider_attempt' : 'pre_provider',
        provider_exchanges: run.settled,
        originalFailure,
        candidate: record.identity,
      });
    }
    run.lastFailure = originalFailure;
    const hasBudget = overloaded || finiteFailures < 1 + this.maxRecoveryRetries;
    if (!hasBudget) {
      record.state = { kind: 'exhausted', ...accounting, lastFailure: originalFailure };
      return null;
    }
    if (decision.wait === 'rate-limit') {
      record.state = {
        kind: 'retry_waiting',
        wait: 'rate_limit',
        ...accounting,
        untilMs: decision.availability.untilMs,
        lastFailure: originalFailure,
      };
    } else {
      record.state = {
        kind: 'retry_waiting',
        wait: decision.wait === 'overload' ? 'overload' : 'standard',
        ...accounting,
        untilMs: Date.now() + decision.retryDelayMs,
        lastFailure: originalFailure,
      };
    }
    return null;
  }

  private nextCandidateState(
    records: MutableAdmittedRecord[],
    deadlineMs: number,
    mode: 'ordinary' | 'pinned',
  ):
    | { kind: 'attempt'; record: MutableAdmittedRecord }
    | { kind: 'wait'; waitMs: number; record?: MutableAdmittedRecord }
    | { kind: 'timeout' }
    | { kind: 'none' } {
    const now = Date.now();
    if (mode === 'pinned') {
      const record = records[0]!;
      if (record.state.kind === 'retry_waiting')
        return { kind: 'wait', waitMs: Math.max(0, record.state.untilMs - now), record };
      return { kind: 'attempt', record };
    }
    const overloads = records.filter((record) => isLocalOverload(record.state));
    if (overloads.length > 0) {
      const finiteReady = records.find(
        (record) =>
          !isLocalOverload(record.state) &&
          (record.state.kind === 'untried' || record.state.kind === 'retry_ready') &&
          this.candidateAvailability.isAvailable(record.identity),
      );
      if (finiteReady) return { kind: 'attempt', record: finiteReady };
      const overloadReady = overloads
        .filter((record) => record.state.kind === 'retry_ready')
        .sort(
          (a, b) => retryDueTime(a.state) - retryDueTime(b.state) || a.routeIndex - b.routeIndex,
        );
      if (overloadReady[0]) return { kind: 'attempt', record: overloadReady[0] };
      const dueTimes: number[] = overloads.map((record) => retryDueTime(record.state));
      for (const record of records) {
        if (isLocalOverload(record.state) || record.state.kind === 'exhausted') continue;
        if (
          record.state.kind === 'retry_waiting' ||
          record.state.kind === 'temporarily_unavailable'
        ) {
          dueTimes.push(Math.min(record.state.untilMs, deadlineMs));
        } else if (record.state.kind === 'untried' || record.state.kind === 'retry_ready') {
          const entry = this.candidateAvailability.getEntry(record.identity);
          if (
            entry?.reason &&
            WAITABLE_UNAVAILABILITY_REASONS.has(entry.reason) &&
            now < deadlineMs
          )
            dueTimes.push(Math.min(entry.untilMs, deadlineMs));
        }
      }
      const due = Math.min(...dueTimes);
      return {
        kind: 'wait',
        waitMs: Math.max(0, due - now),
        record: records.find(
          (record) =>
            (record.state.kind === 'retry_waiting' ||
              record.state.kind === 'temporarily_unavailable') &&
            record.state.untilMs === due,
        ),
      };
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
    const rateWaiting = records
      .map((record) =>
        record.state.kind === 'retry_waiting' && record.state.wait === 'rate_limit'
          ? record.state.untilMs
          : undefined,
      )
      .filter((untilMs): untilMs is number => untilMs !== undefined)
      .sort((a, b) => a - b)[0];
    if (rateWaiting !== undefined)
      return waitUntil(
        rateWaiting,
        now,
        deadlineMs,
        records.find(
          (record) => record.state.kind === 'retry_waiting' && record.state.untilMs === rateWaiting,
        ),
      );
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
  ): void {
    const now = Date.now();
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
        !isLocalOverload(state) &&
        (state.kind === 'retry_waiting' ||
          state.kind === 'retry_ready' ||
          state.kind === 'temporarily_unavailable')
      ) {
        record.state = {
          kind: 'exhausted',
          attempts: state.attempts,
          finiteFailures: state.finiteFailures,
          overloadDelayMs: state.overloadDelayMs,
          lastFailure: lastFailureOf(state),
        };
        continue;
      }
      if (state.kind === 'retry_waiting' && state.untilMs <= now)
        record.state = {
          ...state,
          kind: 'retry_ready',
          wait: state.wait,
          attempts: state.attempts,
          lastFailure: state.lastFailure,
        };
      else if (state.kind === 'temporarily_unavailable') {
        const entry = this.candidateAvailability.getEntry(record.identity);
        if (!entry || entry.state === 'HEALTHY' || now >= entry.untilMs)
          record.state = {
            kind: 'retry_ready',
            finiteFailures: state.finiteFailures,
            overloadDelayMs: state.overloadDelayMs,
            untilMs: state.untilMs,
            wait: 'standard',
            attempts: state.attempts,
            lastFailure: undefined,
          };
        else
          record.state = {
            kind: 'temporarily_unavailable',
            finiteFailures: state.finiteFailures,
            overloadDelayMs: state.overloadDelayMs,
            attempts: state.attempts,
            untilMs: entry.untilMs,
            reason: entry.reason,
          };
      }
    }
  }
}

function isLocalOverload(state: AdmittedCandidateAttemptState): boolean {
  return (
    (state.kind === 'retry_waiting' || state.kind === 'retry_ready') && state.wait === 'overload'
  );
}

function retryDueTime(state: AdmittedCandidateAttemptState): number {
  if (state.kind !== 'retry_waiting' && state.kind !== 'retry_ready')
    throw new Error('Retry due time requires a retry record.');
  return state.untilMs;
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
  record?: MutableAdmittedRecord,
): { kind: 'wait'; waitMs: number; record?: MutableAdmittedRecord } | { kind: 'timeout' } {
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

function indexProviderExchangeAttempts(
  sourceInputId: string,
  offset: number,
  attempts: ProviderExchangeAttempt[],
): ProviderExchangeAttempt[] {
  return attempts.map((attempt, index) => ({
    ...attempt,
    source_input_id: sourceInputId,
    attempt_index: offset + index,
  }));
}
