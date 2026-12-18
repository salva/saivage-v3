import { sha256Hex } from '../schemas/index.js';
import type { ProviderRegistry } from './provider.js';
import { supportsCapabilityRequest } from './provider-capabilities.js';
import {
  AdmissionIntegrityError,
  ProviderTurnFailure,
  LlmRequestError,
  throwIfPublicationOutcomeUnknown,
  type CapabilityRequest,
  type CandidateRequestPlan,
  type ChatFinishControl,
  type LlmCompleteOptions,
  type ProviderOutcomePresentation,
  type ProviderTurnCompletion,
  type ProviderAttemptDiagnosticContext,
} from '../contracts/index.js';
import { CandidateRequestPlanIntegrityError } from './candidate-request.js';
import { classifyTransportFailure, mapModelRejection } from './llm-failure-classifiers.js';
import { createProviderExchangeRecorder } from './provider-exchange-recorder.js';
import { resolveLlmTransportConfig } from './llm-transport.js';
import {
  consumeProviderRequest,
  ProviderInactivityTimeoutError,
  ProviderRequestDeadlineError,
  readBodyTextBestEffort,
} from './llm-request-inactivity.js';
import { providerOutcomePresentation } from './provider-outcome-presentation.js';
import type { FailedProviderRequestDiagnostics } from './failed-provider-request-diagnostics.js';
import type { OutboundHttpEmitter, OutboundHttpObservation } from '../contracts/index.js';
import {
  projectOutboundSource,
  outboundSessionReference,
  outboundIdentityReference,
} from '../observability/index.js';

export async function executeLlmProviderAttempt(args: {
  projectRoot: string;
  registry: ProviderRegistry;
  plan: CandidateRequestPlan;
  options: LlmCompleteOptions;
  capabilityRequest: CapabilityRequest;
  attemptContext: ProviderAttemptDiagnosticContext;
  diagnostics?: FailedProviderRequestDiagnostics;
  outboundHttp?: OutboundHttpEmitter;
  onHttpFinished?: (requestId: string) => void;
}): Promise<ProviderTurnCompletion> {
  const { plan, options } = args;
  options.signal?.throwIfAborted();
  const serializedBody = plan.request.serializedBody;
  const actualHash = sha256Hex(serializedBody);
  if (actualHash !== plan.request.requestHash)
    throw new CandidateRequestPlanIntegrityError(
      plan.candidate,
      plan.request.requestHash,
      actualHash,
    );
  const match = supportsCapabilityRequest(plan.capabilities, {
    ...args.capabilityRequest,
    ...(plan.request.imageCount > 0 ? { requiresImages: true } : {}),
  });
  if (!match.supported)
    throw new AdmissionIntegrityError(
      `Admitted candidate request plan for ${plan.candidate.provider}/${plan.candidate.account ?? '_implicit'}/${plan.candidate.model} no longer supports its bound capability request: ${match.reasons.join(', ')}.`,
    );
  const observation: OutboundHttpObservation = {
    emitter: args.outboundHttp,
    onFinished: args.onHttpFinished,
    context: {
      ...projectOutboundSource(args.attemptContext.sourceSessionId, args.attemptContext.inputId),
      invocation_session: outboundSessionReference(args.attemptContext.invocationSessionId),
      model_ref: outboundIdentityReference(plan.candidate.model),
      attempt_index: args.attemptContext.attemptIndex,
      service: 'provider',
      purpose: args.attemptContext.purpose,
      endpoint:
        plan.capabilities.transportProtocol === 'openai-responses'
          ? 'provider.responses'
          : plan.capabilities.transportProtocol === 'openai-codex-backend'
            ? 'provider.codex'
            : 'provider.chat',
      method: 'POST',
    },
  };
  const transport = await resolveLlmTransportConfig(
    args.projectRoot,
    args.registry,
    plan.candidate,
    plan.adapter.credentialRequirement,
    options.signal,
    observation,
  );
  const wire = plan.adapter.deriveWire(plan.candidate, transport, plan.request.body, options);
  const presentation = providerOutcomePresentation(transport.apiKey);
  const recorder = createProviderExchangeRecorder();
  const handle = await recorder.beginExchange({
    transport: wire.transport,
    contract_id: options.contract_id,
    contractName: options.contractName,
    candidate: {
      provider: plan.candidate.provider,
      model: plan.candidate.model,
      account: plan.candidate.account ?? undefined,
    },
    requestParams: { endpoint: wire.endpoint, method: 'POST', ...wire.requestParams },
    sourceInputId: options.inputId,
  });
  let exchangeRecorded = false;
  let enteredTransport = false;
  let httpStatus: number | null = null;
  let nonOkResponse: Response | undefined;
  let timeout: ProviderInactivityTimeoutError | ProviderRequestDeadlineError | undefined;
  const classifyHttp = (response: Response, bodyText: string) =>
    plan.adapter.classifyHttpFailure(
      plan.candidate,
      response,
      bodyText,
      plan.request.body,
      options,
      plan.request.imageCount > 0,
      presentation,
    );
  let submittedAt: string;
  const capture = (
    observation: 'transport_failure' | 'provider_refusal_finish_reason',
    failure: LlmRequestError | null,
  ) => {
    if (
      !args.diagnostics ||
      options.signal?.aborted ||
      !enteredTransport ||
      failure?.failure.kind === 'cancelled'
    )
      return;
    args.diagnostics.capture(
      {
        context: args.attemptContext,
        serializedBody,
        contractId: options.contract_id,
        protocol: plan.capabilities.transportProtocol,
        provider: plan.candidate.provider,
        model: plan.candidate.model,
        submittedAt,
        completedAt: new Date().toISOString(),
        observation,
        failureKind: failure?.failure.kind ?? 'content_filter',
        providerCode: failure?.diagnostics?.providerCode ?? null,
        providerCodeTruncated: failure?.diagnostics?.providerCodeTruncated ?? false,
        finishReason:
          observation === 'provider_refusal_finish_reason'
            ? presentation.text('content_filter')
            : null,
        httpStatus,
        embeddedStatus: failure?.diagnostics?.embeddedStatus ?? null,
      },
      transport.apiKey,
    );
  };
  try {
    options.signal?.throwIfAborted();
    submittedAt = new Date().toISOString();
    enteredTransport = true;
    const { response, parsed } = await consumeProviderRequest(
      wire.endpoint,
      { method: 'POST', headers: wire.headers, body: serializedBody },
      options.signal,
      async (response, consumption) => {
        httpStatus = response.status;
        if (!response.ok) {
          nonOkResponse = response;
          const bodyText = await readBodyTextBestEffort(consumption, response);
          throw classifyHttp(response, bodyText);
        }
        const parsed = await plan.adapter.parseSuccess(
          plan.candidate,
          response,
          options,
          consumption,
          plan.request.imageCount > 0,
          presentation,
        );
        if (transport.apiKey && containsIndivisibleMatch(parsed, presentation)) {
          throw new LlmRequestError({
            kind: 'provider_protocol_error',
            provider: plan.candidate.provider,
            status: response.status,
            message: presentation.omitIfMatched(
              'Provider response contains private data in retained replay or executable fields.',
            ),
          });
        }
        return { response, parsed };
      },
      observation,
      (error, site) => mapModelRejection(error, site, plan.candidate),
      (reason) => {
        timeout = reason;
      },
    );
    const originalReason = parsed.finishReason;
    const result =
      parsed.result.kind === 'message'
        ? { ...parsed.result, content: presentation.text(parsed.result.content) }
        : parsed.result;
    const chatFinishControl =
      wire.transport === 'generic' ? classifyChatFinish(originalReason) : 'absent';
    exchangeRecorded = true;
    if (chatFinishControl === 'policy_stop') capture('provider_refusal_finish_reason', null);
    await handle.recordResponse(
      {
        status: response.status,
        token_usage: result.usage,
        finish_reason: presentation.matches(originalReason) ? null : originalReason,
      },
      firedTerminal(result, options.terminalToolOffered),
    );
    return {
      result,
      chatFinishControl,
      provider_exchanges: [recorder.settledAttempt()],
      ...(parsed.privateContext ? { provider_private_context: parsed.privateContext } : {}),
    };
  } catch (caught) {
    throwIfPublicationOutcomeUnknown(caught);
    if (exchangeRecorded) throw caught;
    exchangeRecorded = true;
    const ownerCancelled = options.signal?.aborted && caught === options.signal.reason;
    const classifiedFailure = ownerCancelled
      ? null
      : caught instanceof LlmRequestError
        ? caught
        : presentTransportFailure(caught, plan, presentation);
    if (classifiedFailure) capture('transport_failure', classifiedFailure);
    // Keep the factual clock failure in both evidence channels, independently of recovery.
    let originalFailure: unknown = ownerCancelled ? caught : classifiedFailure;
    if (!ownerCancelled && timeout && caught === timeout) {
      if (nonOkResponse) {
        const headers = classifyHttp(nonOkResponse, '');
        if (
          timeout instanceof ProviderInactivityTimeoutError ||
          headers.failure.kind !== 'server_transient'
        )
          originalFailure = headers;
      } else if (timeout instanceof ProviderInactivityTimeoutError) {
        originalFailure = new LlmRequestError({
          kind: 'timeout',
          provider: plan.candidate.provider,
          message: presentation.text(timeout.message),
          outage: 'inactivity',
        });
      }
    }
    const evidence = rawErrorEvidence(caught);
    await handle.recordError({
      errorName: presentation.text(evidence.errorName) || 'unknown',
      message:
        caught instanceof LlmRequestError && !ownerCancelled
          ? caught.message
          : presentation.text(evidence.message),
      status: llmRequestStatus(caught),
    });
    throw new ProviderTurnFailure({
      failure_phase: 'provider_attempt',
      provider_exchanges: [recorder.settledAttempt()],
      originalFailure,
      candidate: plan.candidate,
    });
  }
}

function presentTransportFailure(
  caught: unknown,
  plan: CandidateRequestPlan,
  presentation: ProviderOutcomePresentation,
): LlmRequestError {
  const failure = classifyTransportFailure(caught, {
    provider: plan.candidate.provider,
    model: plan.candidate.model,
  });
  return new LlmRequestError({ ...failure, message: presentation.text(failure.message) });
}

function classifyChatFinish(reason: string | null | undefined): ChatFinishControl {
  switch (reason) {
    case undefined:
    case null:
      return 'absent';
    case 'stop':
      return 'normal_stop';
    case 'tool_calls':
      return 'tool_stop';
    case 'length':
      return 'output_limit';
    case 'content_filter':
      return 'policy_stop';
    default:
      return 'other';
  }
}

function containsIndivisibleMatch(
  parsed: Awaited<ReturnType<CandidateRequestPlan['adapter']['parseSuccess']>>,
  presentation: ProviderOutcomePresentation,
): boolean {
  if (
    parsed.result.kind === 'tool_calls' &&
    parsed.result.tool_calls.some(
      (call) =>
        presentation.matches(call.id) ||
        presentation.matches(call.function?.name) ||
        presentation.argumentsMatch(call.function?.arguments),
    )
  )
    return true;
  if (!parsed.privateContext) return false;
  const { output } = parsed.privateContext;
  return (
    presentation.matches(parsed.nativeOutputText) ||
    jsonValueContainsMatch(output, presentation) ||
    presentation.matches(JSON.stringify(output)) ||
    output.some((value) => {
      const item = value as Record<string, unknown> | null | undefined;
      return (
        item?.type === 'function_call' &&
        typeof item.arguments === 'string' &&
        presentation.argumentsMatch(item.arguments)
      );
    })
  );
}

function jsonValueContainsMatch(
  value: unknown,
  presentation: ProviderOutcomePresentation,
): boolean {
  if (value === null || typeof value !== 'object') return presentation.matches(value);
  if (Array.isArray(value)) return value.some((item) => jsonValueContainsMatch(item, presentation));
  return Object.entries(value).some(
    ([key, child]) => presentation.matches(key) || jsonValueContainsMatch(child, presentation),
  );
}

function rawErrorEvidence(caught: unknown): { errorName: string; message: string } {
  if (caught instanceof Error)
    return { errorName: caught.name || 'Error', message: caught.message };
  return { errorName: 'Error', message: String(caught) };
}

function llmRequestStatus(caught: unknown): number | undefined {
  if (!(caught instanceof LlmRequestError) || !('status' in caught.failure)) return undefined;
  return (caught.failure as { status?: number }).status;
}

function firedTerminal(
  result: ProviderTurnCompletion['result'],
  offeredNames: readonly string[],
): string | null {
  if (result.kind !== 'tool_calls') return null;
  const offered = new Set(offeredNames);
  for (const call of result.tool_calls) {
    if (offered.has(call.function.name)) return call.function.name;
  }
  return null;
}
