import type { InvocationRequest, InvocationService } from '../agents/execution-api.js';
import {
  AdmittedProviderTurnFailure,
  AdmissionIntegrityError,
  LocalExactAdmissionError,
  localAdmissionFailureReason,
  projectAdmissionDiagnostics,
} from '../contracts/index.js';
import type { LLMProviderPort, AdmittedSummaryRequest } from '../runtime/runtime-api.js';
import type { LlmInvocationInput } from '../runtime/runtime-api.js';
import type {
  ObserveProviderWait,
  ProviderTurnCompletion,
  PublishIntermediateFailure,
} from '../contracts/index.js';
import { materializeProviderConversation } from './conversation-image-materialization.js';

export function createInvocationServiceProvider(
  invocationService: InvocationService,
  projectRoot: string,
): LLMProviderPort {
  return {
    preparePrimaryRequestAdmission: async (input, signal) => {
      const providerConversation = await materializeProviderConversation(
        projectRoot,
        input.providerConversation,
        signal,
      );
      signal.throwIfAborted();
      return invocationService.preparePrimaryRequestAdmission(
        invocationRequest({ ...input, providerConversation }),
      );
    },
    executeAdmittedWithRecovery: (admission, publish, signal, observeWait) =>
      invocationService.executeAdmittedWithRecovery(admission, publish, signal, observeWait),
    prepareAdmittedRecovery: async ({ suspension, input, signal }) => {
      const providerConversation = await materializeProviderConversation(
        projectRoot,
        input.providerConversation,
        signal,
      );
      signal.throwIfAborted();
      return invocationService.prepareAdmittedRecovery({
        suspension,
        request: invocationRequest({ ...input, providerConversation }),
      });
    },
    resumeAdmittedExecution: (preparation, publish, signal, observeWait) =>
      invocationService.resumeAdmittedExecution(preparation, publish, signal, observeWait),
    preflightPinnedContentPolicyRequest: async (input, signal) => {
      const providerConversation = await materializeProviderConversation(
        projectRoot,
        input.providerConversation,
        signal,
      );
      signal.throwIfAborted();
      return invocationService.preflightPinnedContentPolicyRequest(
        invocationRequest({ ...input, providerConversation }),
      );
    },
    executePinnedContentPolicyRequest: (
      preflight,
      diagnosticContext,
      publish,
      signal,
      observeWait,
    ) =>
      invocationService.executePinnedContentPolicyRequest(
        preflight,
        diagnosticContext,
        publish,
        signal,
        observeWait,
      ),
    projectProviderExchange: (sessionId, purpose, sourceInputId, attempt, context) =>
      invocationService.projectProviderExchange(
        sessionId,
        purpose,
        sourceInputId,
        attempt,
        context,
      ),
  };
}

export async function executeInternalSummaryTurn(
  service: InvocationService,
  input: LlmInvocationInput,
  packed: AdmittedSummaryRequest,
  publish: PublishIntermediateFailure,
  signal: AbortSignal,
  observeWait?: ObserveProviderWait,
): Promise<ProviderTurnCompletion> {
  const admission = service.preparePrimaryRequestAdmission({
    ...invocationRequestBase(input),
    modelParams: {
      temperature: input.modelParams.temperature,
      maxTokens: input.modelParams.maxTokens!,
    },
    contextUtilizationFraction: packed.contextUtilizationFraction,
  });
  if (admission.kind !== 'admitted')
    throw new LocalExactAdmissionError({
      source: 'internal_summary',
      reason: localAdmissionFailureReason(admission.candidates),
      localCompactionAttempted: false,
      diagnostics: projectAdmissionDiagnostics(admission.candidates),
    });
  const admitted = admission.candidates.filter((verdict) => verdict.kind === 'admitted');
  if (admitted.length !== 1 || admitted[0]!.plan.request.requestHash !== packed.requestSha256)
    throw new AdmissionIntegrityError(
      'Summary request bytes changed between measured admission and provider send.',
    );
  try {
    return await service.executeSummaryWithRecovery(admission, publish, signal, observeWait);
  } catch (error) {
    if (error instanceof AdmittedProviderTurnFailure) throw error.turnFailure;
    throw error;
  }
}

function invocationRequestBase(input: LlmInvocationInput) {
  return {
    inputId: input.inputId,
    agentName: input.agentName,
    sessionId: input.sessionId,
    systemPrompt: input.systemPrompt,
    providerConversation: input.providerConversation,
    tools: input.tools,
    terminalToolNames: input.terminalToolNames,
    capabilityRequest: input.capabilityRequest,
    routePass:
      input.routePass.kind === 'ordinary'
        ? { kind: 'ordinary' as const, candidateChain: [...input.routePass.candidateChain] }
        : { kind: 'pinned-content-policy-retry' as const, candidate: input.routePass.candidate },
  };
}

function invocationRequest(input: LlmInvocationInput): InvocationRequest {
  const common = invocationRequestBase(input);
  return input.preparedCompaction
    ? {
        ...common,
        modelParams: input.modelParams,
        preparedCompaction: input.preparedCompaction,
      }
    : { ...common, modelParams: input.modelParams };
}
