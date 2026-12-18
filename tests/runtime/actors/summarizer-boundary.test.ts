import { describe, expect, it, jest } from '@jest/globals';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { validateConversation } from '../../../src/contracts/conversation-validation.js';
import { agentMessageSchema, type AgentMessage, type ConversationSessionId } from '../../../src/schemas/index.js';
import { ACTIVITY_ROW_POLICY, toolRowPolicies } from '../../helpers/row-policy-fixtures.js';
import { deterministicSummarySerialization } from '../../helpers/summary-serialization.js';
import {
  assertSummarizerCapabilities,
  admitSummaryRequest,
  buildSummaryRequestInput,
  invokeSummaryRequest,
  SummaryResultValidationError,
  SummaryPolicyRefusalError,
  SummaryEvidencePublicationError,
  SUMMARY_POLICY_REFUSAL_MESSAGE,
  SUMMARY_COMPLETION_TOKENS,
  SUMMARY_OUTPUT_TARGET_BYTES,
  type SummaryRequestSerialization,
  type SummarizerProviderPort,
} from '../../../src/runtime/actors/compaction/summarizer.js';
import { internalCompactionSummarySessionId } from '../../../src/contracts/provider-exchange-log.js';
import { createSequentialRefineAccumulator as createAccumulatorWithoutProgress } from '../../../src/runtime/actors/compaction/refine-accumulator.js';
import { NO_FRESHNESS_EFFECTS, ProviderTurnFailure, PublicationOutcomeUnknownError, throwIfPublicationOutcomeUnknown, type ProviderTurnCompletion } from '../../../src/contracts/index.js';
import { LlmRequestError } from '../../../src/contracts/llm-failure.js';
import type { ProviderExchangeAttempt } from '../../../src/contracts/provider-exchange.js';
import { noCompactionProgress } from '../../helpers/executing-llm-snapshot.js';
import { openAIResponsesAdapter } from '../../../src/agents/llm-openai-responses-adapter.js';
import { providerOutcomePresentation } from '../../../src/agents/provider-outcome-presentation.js';
import { InvocationService } from '../../../src/agents/invocation-service.js';
import { ProviderRegistry } from '../../../src/agents/provider.js';
import { MemoryCandidateAvailability } from '../../../src/agents/candidate-availability.js';
import { DEFAULT_SAIVAGE_CONFIG } from '../../../src/config/system-templates/registry.js';

const createSequentialRefineAccumulator = (args: Omit<Parameters<typeof createAccumulatorWithoutProgress>[0], 'progress'>) => createAccumulatorWithoutProgress({ ...args, progress: noCompactionProgress });

const SESSION: ConversationSessionId = 'agent:planner:project';
const SOURCE_INPUT_ID = '11111111-1111-4111-8111-111111111111';
const CANDIDATE = { provider: 'test', account: null, model: 'summary' } as const;
const BUDGET = { contextUtilizationFraction: 0.8 };

describe('compaction summarizer projection boundary', () => {
  it.each(['exact', 'same_message', 'classified', 'projection_failure', 'publication_unknown'] as const)('preserves summary cancellation and evidence precedence: %s', async mode => {
    const input = buildSummaryRequestInput({ candidate: CANDIDATE, sourceSessionId: SESSION, instruction: 'summarize', items: [] });
    const admitted = admitSummaryRequest({ serialization: deterministicSummarySerialization(input), ...BUDGET, contextWindowTokens: 100_000, maxOutputTokens: 10_000 });
    if (admitted.kind !== 'admitted') throw new Error('Expected admission');
    const controller = new AbortController();
    const reason = new Error('urgent cancellation');
    const original = mode === 'same_message' ? new Error(reason.message) : mode === 'classified' ? new LlmRequestError({ kind: 'cancelled', provider: 'test', reason: 'abort', message: reason.message }) : reason;
    const envelope = new ProviderTurnFailure({ failure_phase: 'provider_attempt', candidate: CANDIDATE, originalFailure: original, provider_exchanges: [errorAttempt(input.inputId)] });
    const publicationFailure = mode === 'publication_unknown' ? new PublicationOutcomeUnknownError() : new Error('evidence write failed');
    const project = jest.fn<SummarizerProviderPort['projectProviderExchange']>(() => {
      if (mode === 'projection_failure' || mode === 'publication_unknown') throw publicationFailure;
    });
    const failure = await invokeSummaryRequest({ input, admitted, signal: controller.signal, summarizerProvider: { ...summarizerProvider(async () => { controller.abort(reason); throw envelope; }), projectProviderExchange: project } }).catch(error => error);
    expect(project).toHaveBeenCalledTimes(1);
    if (mode === 'exact') expect(failure).toBe(reason);
    else if (mode === 'projection_failure') expect(failure).toMatchObject({ name: 'SummaryEvidencePublicationError', cause: publicationFailure });
    else if (mode === 'publication_unknown') expect(failure).toBe(publicationFailure);
    else expect(failure).toBe(envelope);
  });
  it('publication uncertainty escapes before fold failure/cleanup even when provider already refused', async () => {
    const rows = durableRound(SESSION, SOURCE_INPUT_ID);
    const uncertainty = new PublicationOutcomeUnknownError();
    const publisher = jest.fn<SummarizerProviderPort['projectProviderExchange']>(() => { throw uncertainty; });
    const progress = { foldStarted: jest.fn(), foldCompleted: jest.fn(), foldFailed: jest.fn() };
    const accumulator = createAccumulatorWithoutProgress({ conversation: validateConversation(SESSION, rows), inheritedHistory: null, preparedBlocks: [], summarizerProvider: { ...summarizerProvider(async input => { throw promptPolicyFailure(input.inputId); }), projectProviderExchange: publisher }, budget: BUDGET, signal: new AbortController().signal, progress });
    await expect(accumulator.materializeThrough(rows.length)).rejects.toBe(uncertainty);
    expect(progress.foldStarted).toHaveBeenCalledTimes(1);
    expect(progress.foldCompleted).not.toHaveBeenCalled();
    expect(progress.foldFailed).not.toHaveBeenCalled();
    expect(publisher).toHaveBeenCalledTimes(1);
  });

  it('does not convert typed policy-shaped pre-provider admission failures', async () => {
    const rows = durableRound(SESSION, SOURCE_INPUT_ID);
    const actual = promptPolicyFailure(SOURCE_INPUT_ID);
    const failure = new ProviderTurnFailure({ failure_phase: 'pre_provider', candidate: CANDIDATE, provider_exchanges: [], originalFailure: actual.originalFailure });
    const accumulator = createSequentialRefineAccumulator({ conversation: validateConversation(SESSION, rows), inheritedHistory: null, preparedBlocks: [], summarizerProvider: summarizerProvider(async () => { throw failure; }), budget: BUDGET, signal: new AbortController().signal });
    await expect(accumulator.materializeThrough(rows.length)).rejects.toBe(failure);
    expect(accumulator.correctionCount).toBe(0);
  });

  it.each(['content_policy', 'prompt_flag', 'content_filter'] as const)('converts only actual %s summary refusal with its exact UUID and once-only evidence', async (kind) => {
    const input = buildSummaryRequestInput({ candidate: CANDIDATE, sourceSessionId: SESSION, instruction: 'summarize', items: [] });
    const admitted = admitSummaryRequest({ serialization: deterministicSummarySerialization(input), ...BUDGET, contextWindowTokens: 100_000, maxOutputTokens: 10_000 });
    if (admitted.kind !== 'admitted') throw new Error('Expected admission');
    const originalFailure = kind === 'prompt_flag' ? promptPolicyFailure(input.inputId) : new ProviderTurnFailure({ failure_phase: 'provider_attempt', candidate: CANDIDATE, provider_exchanges: [errorAttempt(input.inputId)], originalFailure: new LlmRequestError({ kind: 'content_policy', provider: 'test', status: 200, message: 'cyber_policy', providerResponse: '' }) });
    const exchanges: ProviderTurnCompletion['provider_exchanges'] = kind === 'content_filter' ? [okAttempt(input.inputId, 'content_filter')] : originalFailure.provider_exchanges;
    const completeTurn = jest.fn<SummarizerProviderPort['completeTurn']>(async () => {
      if (kind !== 'content_filter') throw originalFailure;
      return { result: { kind: 'message', content: 'FILTERED SENTINEL' }, provider_exchanges: exchanges, chatFinishControl: 'policy_stop' };
    });
    const projected = jest.fn<SummarizerProviderPort['projectProviderExchange']>();
    const failure = await invokeSummaryRequest({ input, admitted, signal: new AbortController().signal, summarizerProvider: { ...summarizerProvider(completeTurn), projectProviderExchange: projected } }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(SummaryPolicyRefusalError);
    expect(failure).toMatchObject({ summaryInputId: input.inputId, cause: kind === 'content_filter' ? { failure: { kind: 'content_policy' } } : originalFailure.originalFailure });
    expect(projected).toHaveBeenCalledTimes(1);
    expect(projected.mock.calls[0]![3]).toBe(exchanges[0]);
    expect(completeTurn).toHaveBeenCalledTimes(1);
    if (kind === 'content_filter') expect(exchanges[0]).toMatchObject({ status: 'ok', finish_reason: 'content_filter' });
  });

  it.each(['intermediate', 'success', 'provider_failure'] as const)('keeps misleading typed evidence-publication failure outside conversion on %s', async (outcome) => {
    const input = buildSummaryRequestInput({ candidate: CANDIDATE, sourceSessionId: SESSION, instruction: 'summarize', items: [] });
    const admitted = admitSummaryRequest({ serialization: deterministicSummarySerialization(input), ...BUDGET, contextWindowTokens: 100_000, maxOutputTokens: 10_000 });
    if (admitted.kind !== 'admitted') throw new Error('Expected admission');
    for (const misleading of [promptPolicyFailure(input.inputId), new SummaryResultValidationError('empty_output', 'misleading'), new SummaryPolicyRefusalError(input.inputId, null)]) {
      const publisher = jest.fn<SummarizerProviderPort['projectProviderExchange']>(() => { throw misleading; });
      const completeTurn: SummarizerProviderPort['completeTurn'] = async (_input, _packed, publish) => {
        if (outcome === 'intermediate') publish(errorAttempt(input.inputId));
        if (outcome === 'provider_failure') throw promptPolicyFailure(input.inputId);
        return { result: { kind: 'message', content: 'summary' }, provider_exchanges: [okAttempt(input.inputId, 'content_filter')], chatFinishControl: 'policy_stop' };
      };
      const failure = await invokeSummaryRequest({ input, admitted, signal: new AbortController().signal, summarizerProvider: { ...summarizerProvider(completeTurn), projectProviderExchange: publisher } }).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(SummaryEvidencePublicationError);
      expect(failure).toMatchObject({ cause: misleading });
      expect(publisher).toHaveBeenCalledTimes(1);
    }
  });

  it('does not convert or republish a prior policy error when the scheduler terminates without a new settlement', async () => {
    const input = buildSummaryRequestInput({ candidate: CANDIDATE, sourceSessionId: SESSION, instruction: 'summarize', items: [] });
    const admitted = admitSummaryRequest({ serialization: deterministicSummarySerialization(input), ...BUDGET, contextWindowTokens: 100_000, maxOutputTokens: 10_000 });
    if (admitted.kind !== 'admitted') throw new Error('Expected admission');
    const failure = new ProviderTurnFailure({
      candidate: CANDIDATE, failure_phase: 'provider_attempt', provider_exchanges: [],
      originalFailure: promptPolicyFailure(input.inputId).originalFailure,
    });
    const provider = summarizerProvider(async (request, _packed, publish) => {
      publish(errorAttempt(request.inputId));
      throw failure;
    });
    await expect(invokeSummaryRequest({ input, admitted, signal: new AbortController().signal, summarizerProvider: provider })).rejects.toBe(failure);
    expect(provider.projectProviderExchange).toHaveBeenCalledTimes(1);
  });

  it('consumes real Responses completed prose once through the accumulator after an earlier failed exchange', async () => {
    const rows = durableRound(SESSION, SOURCE_INPUT_ID);
    const text = 'Responses native completed summary';
    const projected = jest.fn<SummarizerProviderPort['projectProviderExchange']>();
    const completeTurn = jest.fn<SummarizerProviderPort['completeTurn']>(async (input, _packed, publish) => {
      publish(errorAttempt(input.inputId));
      const parsed = await openAIResponsesAdapter.parseSuccess(CANDIDATE, new Response(JSON.stringify({
        id: 'resp-summary', status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }],
      }), { status: 200 }), { providerSessionId: 'synthetic-provider-session', inputId: input.inputId, temperature: 0, max_tokens: 2000, contract_id: 'test.v1', contractName: 'test', terminalToolOffered: [], tools: [], tool_choice: 'auto' }, { signal: new AbortController().signal, onData: () => {}, onBodyDisposition: () => {}, readText: (response) => response.text() }, false, providerOutcomePresentation());
      expect(parsed.finishReason).toBe('completed');
      return { result: parsed.result, provider_exchanges: [{ ...okAttempt(input.inputId, parsed.finishReason), transport: 'openai-responses', attempt_index: 1 }], chatFinishControl: 'absent' };
    });
    const accumulator = createSequentialRefineAccumulator({ conversation: validateConversation(SESSION, rows), inheritedHistory: null, preparedBlocks: [], summarizerProvider: { ...summarizerProvider(completeTurn), projectProviderExchange: projected }, budget: BUDGET, signal: new AbortController().signal });
    await expect(accumulator.materializeThrough(rows.length)).resolves.toBe(text);
    expect(completeTurn).toHaveBeenCalledTimes(1);
    expect(accumulator.invocationCount).toBe(1);
    expect(accumulator.correctionCount).toBe(0);
    expect(projected.mock.calls.map(call => call[3])).toMatchObject([
      { status: 'error', transport: 'generic', attempt_index: 0 },
      { status: 'ok', transport: 'openai-responses', finish_reason: 'completed', attempt_index: 1 },
    ]);
    for (const [source, purpose, id, , context] of projected.mock.calls)
      expect([source, purpose, id, context]).toEqual([SESSION, 'internal-summary', completeTurn.mock.calls[0]![0].inputId, { assistantOutputIds: [], terminalConversationOutputId: null }]);
  });

  it.each(['codex', 'openai-responses'] as const)('retains shared prose validation at the direct %s summary boundary', async (transport) => {
    const input = buildSummaryRequestInput({ candidate: CANDIDATE, sourceSessionId: SESSION, instruction: 'summarize', items: [] });
    const admitted = admitSummaryRequest({ serialization: deterministicSummarySerialization(input), ...BUDGET, contextWindowTokens: 100_000, maxOutputTokens: 10_000 });
    if (admitted.kind !== 'admitted') throw new Error('Test summary request must fit.');
    for (const result of [{ kind: 'message' as const, content: '  native prose  ' }, { kind: 'message' as const, content: '   ' }, { kind: 'tool_calls' as const, tool_calls: [] }]) {
      const provider = summarizerProvider(async () => ({ result, provider_exchanges: [{ ...okAttempt(input.inputId, transport === 'openai-responses' ? 'completed' : undefined), transport }], chatFinishControl: 'absent' }));
      const invocation = invokeSummaryRequest({ input, admitted, summarizerProvider: provider, signal: new AbortController().signal });
      if (result.kind === 'message' && result.content.trim()) await expect(invocation).resolves.toBe('native prose');
      else {
        const failure = await invocation.catch((error: unknown) => error);
        expect(failure).toBeInstanceOf(SummaryResultValidationError);
        expect(failure).toMatchObject({ reason: result.kind === 'message' ? 'empty_output' : 'tool_calls' });
      }
    }
  });

  it.each([null, undefined])('uses ordinary result validation for Chat finish %p', async (finish) => {
    const input = buildSummaryRequestInput({ candidate: CANDIDATE, sourceSessionId: SESSION, instruction: 'summarize', items: [] });
    const admitted = admitSummaryRequest({ serialization: deterministicSummarySerialization(input), ...BUDGET, contextWindowTokens: 100_000, maxOutputTokens: 10_000 });
    if (admitted.kind !== 'admitted') throw new Error('Test summary request must fit.');
    for (const result of [{ kind: 'message' as const, content: '  Chat prose  ' }, { kind: 'message' as const, content: ' ' }, { kind: 'tool_calls' as const, tool_calls: [] }]) {
      const invocation = invokeSummaryRequest({ input, admitted, summarizerProvider: summarizerProvider(async () => ({ result, provider_exchanges: [okAttempt(input.inputId, finish)], chatFinishControl: 'absent' })), signal: new AbortController().signal });
      if (result.kind === 'message' && result.content.trim()) await expect(invocation).resolves.toBe('Chat prose');
      else await expect(invocation).rejects.toBeInstanceOf(SummaryResultValidationError);
    }
  });

  it('requires declared positive fixed-candidate limits and 2000-token output without exclusive tool choice', () => {
    expect(() => assertSummarizerCapabilities({ transportProtocol: 'openai-chat-completions', imageInput: false, toolsMode: 'unsupported', exclusiveToolChoiceSupport: 'unsupported', contextWindowTokens: 10_000, maxOutputTokens: 2_000, quirks: [] })).not.toThrow();
    expect(() => assertSummarizerCapabilities({ transportProtocol: 'openai-chat-completions', imageInput: false, toolsMode: 'native', exclusiveToolChoiceSupport: 'native', quirks: [] })).toThrow(/contextWindowTokens/u);
    expect(() => assertSummarizerCapabilities({ transportProtocol: 'openai-chat-completions', imageInput: false, toolsMode: 'native', exclusiveToolChoiceSupport: 'native', contextWindowTokens: 10_000, maxOutputTokens: 1_999, quirks: [] })).toThrow(/at least 2000/u);
  });

  it('delivers every settled result body unchanged to the summarizer under the internal summary identity', async () => {
    const rows = durableRound(SESSION, SOURCE_INPUT_ID);
    const conversation = validateConversation(SESSION, rows);
    const completeTurn = jest.fn(async (input: Parameters<SummarizerProviderPort['completeTurn']>[0]): Promise<ProviderTurnCompletion> => ({ result: { kind: 'message', content: 'summary' }, provider_exchanges: [], chatFinishControl: 'absent' }));
    const provider: SummarizerProviderPort = { materializeImage: async () => { throw new Error('Unexpected image.'); }, candidate: CANDIDATE, contextWindowTokens: 100_000, maxOutputTokens: 10_000, serializeSummaryRequest: deterministicSummarySerialization, completeTurn, projectProviderExchange: jest.fn() };
    await expect(createSequentialRefineAccumulator({
      conversation,
      inheritedHistory: null,
      preparedBlocks: [],
      summarizerProvider: provider,
      budget: BUDGET,
      signal: new AbortController().signal,
    }).materializeThrough(rows.length)).resolves.toBe('summary');
    expect(completeTurn).toHaveBeenCalledTimes(1);
    const input = completeTurn.mock.calls[0]![0];
    expect(input.capabilityRequest).toEqual({ requiresTools: false, requiresImages: false });
    expect(input.modelParams).toEqual({ temperature: 0, maxTokens: SUMMARY_COMPLETION_TOKENS });
    expect(input.sessionId).toBe(internalCompactionSummarySessionId(SESSION));
    expect(input.sessionId).not.toMatch(/^agent:/);
    const result = input.providerConversation.messages.find((row) => row.content.includes('source_kind=tool_result:read'));
    expect(result!.content).toContain(`x`.repeat(10_000));
  });

  it('measures each request once and sends exactly the admitted serialized bytes', async () => {
    const rows = durableRound(SESSION, SOURCE_INPUT_ID);
    const conversation = validateConversation(SESSION, rows);
    const serializations: SummaryRequestSerialization[] = [];
    const provider: SummarizerProviderPort = {
      candidate: CANDIDATE,
      contextWindowTokens: 100_000,
      maxOutputTokens: 10_000,
      materializeImage: async () => { throw new Error('Unexpected image.'); },
      serializeSummaryRequest: (input) => {
        const serialization = deterministicSummarySerialization(input);
        serializations.push(serialization);
        return serialization;
      },
      completeTurn: async (input, admitted) => {
        expect(deterministicSummarySerialization(input).requestSha256).toBe(admitted.requestSha256);
        expect(admitted.serializedRequest).toBe(serializations.at(-1)!.serializedRequest);
        return { result: { kind: 'message' as const, content: 'summary' }, provider_exchanges: [], chatFinishControl: 'absent' };
      },
      projectProviderExchange: jest.fn(),
    };
    await createSequentialRefineAccumulator({ conversation, inheritedHistory: null, preparedBlocks: [], summarizerProvider: provider, budget: BUDGET, signal: new AbortController().signal }).materializeThrough(rows.length);
    expect(serializations.length).toBeGreaterThan(0);
    expect(serializations.some((entry) => entry.serializedRequest.includes('[kind=new_source source='))).toBe(true);
  });

  it('preserves provider, projection-publication, cancellation, and malformed-success identities', async () => {
    const rows = durableRound(SESSION, SOURCE_INPUT_ID);
    const conversation = validateConversation(SESSION, rows);
    let providerFailure!: ProviderTurnFailure;
    const projected = jest.fn<SummarizerProviderPort['projectProviderExchange']>();
    const emptyCalls = jest.fn(async (): Promise<ProviderTurnCompletion> => ({ result: { kind: 'message', content: '   ' }, provider_exchanges: [], chatFinishControl: 'absent' }));
    const failure = await createSequentialRefineAccumulator({
      conversation,
      inheritedHistory: null,
      preparedBlocks: [],
      summarizerProvider: { ...summarizerProvider(async input => {
        providerFailure = new ProviderTurnFailure({ failure_phase: 'provider_attempt', provider_exchanges: [errorAttempt(input.inputId)], originalFailure: new LlmRequestError({ kind: 'server_transient', provider: 'test', status: 200, message: 'overloaded' }), candidate: CANDIDATE });
        throw providerFailure;
      }), projectProviderExchange: projected },
      budget: BUDGET,
      signal: new AbortController().signal,
    }).materializeThrough(rows.length).catch(error => error);
    expect(failure).toBe(providerFailure);
    expect(projected).toHaveBeenCalledTimes(1);
    expect(projected).toHaveBeenCalledWith(SESSION, 'internal-summary', expect.any(String), providerFailure.provider_exchanges[0]!, { assistantOutputIds: [], terminalConversationOutputId: null });

    const publicationFailure = new Error('summary evidence publication failed');
    await expect(createSequentialRefineAccumulator({
      conversation,
      inheritedHistory: null,
      preparedBlocks: [],
      summarizerProvider: { ...summarizerProvider(async input => ({ result: { kind: 'message', content: 'summary' }, provider_exchanges: [okAttempt(input.inputId)], chatFinishControl: 'absent' })), projectProviderExchange: () => { throw publicationFailure; } },
      budget: BUDGET,
      signal: new AbortController().signal,
    }).materializeThrough(rows.length)).rejects.toMatchObject({ name: 'SummaryEvidencePublicationError', cause: publicationFailure });

    const controller = new AbortController();
    const abortReason = new Error('stop summary admission');
    controller.abort(abortReason);
    const neverCalled = jest.fn(async () => { throw new Error('unexpected provider admission'); });
    await expect(createSequentialRefineAccumulator({
      conversation,
      inheritedHistory: null,
      preparedBlocks: [],
      summarizerProvider: { materializeImage: async () => { throw new Error('Unexpected image.'); }, candidate: CANDIDATE, contextWindowTokens: 100_000, maxOutputTokens: 10_000, serializeSummaryRequest: deterministicSummarySerialization, completeTurn: neverCalled, projectProviderExchange: jest.fn() },
      budget: BUDGET,
      signal: controller.signal,
    }).materializeThrough(rows.length)).rejects.toBe(abortReason);
    expect(neverCalled).not.toHaveBeenCalled();

    await expect(createSequentialRefineAccumulator({
      conversation,
      inheritedHistory: null,
      preparedBlocks: [],
      summarizerProvider: { materializeImage: async () => { throw new Error('Unexpected image.'); }, candidate: CANDIDATE, contextWindowTokens: 100_000, maxOutputTokens: 10_000, serializeSummaryRequest: deterministicSummarySerialization, completeTurn: emptyCalls, projectProviderExchange: jest.fn() },
      budget: BUDGET,
      signal: new AbortController().signal,
    }).materializeThrough(rows.length)).rejects.toBeInstanceOf(SummaryResultValidationError);
    expect(emptyCalls).toHaveBeenCalledTimes(2);

    await expect(createSequentialRefineAccumulator({
      conversation,
      inheritedHistory: null,
      preparedBlocks: [],
      summarizerProvider: { materializeImage: async () => { throw new Error('Unexpected image.'); }, candidate: CANDIDATE, contextWindowTokens: 100_000, maxOutputTokens: 10_000, serializeSummaryRequest: deterministicSummarySerialization, completeTurn: async () => ({ result: { kind: 'message' as const, content: `  ${'x'.repeat(12_001)}  ` }, provider_exchanges: [], chatFinishControl: 'absent' }), projectProviderExchange: jest.fn() },
      budget: BUDGET,
      signal: new AbortController().signal,
    }).materializeThrough(rows.length)).resolves.toBe('x'.repeat(12_001));
  });

  it('converts an exhausted typed prompt-policy failure only after both projections and never corrects it', async () => {
    const rows = durableRound(SESSION, SOURCE_INPUT_ID);
    const conversation = validateConversation(SESSION, rows);
    let providerFailure!: ProviderTurnFailure;
    const projected = jest.fn<SummarizerProviderPort['projectProviderExchange']>();
    const completeTurn = jest.fn<SummarizerProviderPort['completeTurn']>(async (input, _packed, publish) => {
      publish(errorAttempt(input.inputId));
      providerFailure = promptPolicyFailure(input.inputId, 1);
      throw providerFailure;
    });
    const accumulator = createSequentialRefineAccumulator({
      conversation,
      inheritedHistory: null,
      preparedBlocks: [],
      summarizerProvider: { materializeImage: async () => { throw new Error('Unexpected image.'); }, candidate: CANDIDATE, contextWindowTokens: 100_000, maxOutputTokens: 10_000, serializeSummaryRequest: deterministicSummarySerialization, completeTurn, projectProviderExchange: projected },
      budget: BUDGET,
      signal: new AbortController().signal,
    });

    const failure = await accumulator.materializeThrough(rows.length).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(SummaryPolicyRefusalError);
    expect(failure).toMatchObject({ message: SUMMARY_POLICY_REFUSAL_MESSAGE, summaryInputId: expect.any(String), cause: providerFailure.originalFailure });
    expect((failure as SummaryPolicyRefusalError).summaryInputId).toMatch(/^[0-9a-f-]{36}$/u);
    expect(completeTurn).toHaveBeenCalledTimes(1);
    expect(projected.mock.calls.map(call => call[3].attempt_index)).toEqual([0, 1]);
    expect(accumulator.invocationCount).toBe(1);
    expect(accumulator.correctionCount).toBe(0);

    const publicationFailure = new Error('prompt-policy evidence publication failed');
    const publicationProvider = { materializeImage: async () => { throw new Error('Unexpected image.'); }, candidate: CANDIDATE, contextWindowTokens: 100_000, maxOutputTokens: 10_000, serializeSummaryRequest: deterministicSummarySerialization, completeTurn, projectProviderExchange: () => { throw publicationFailure; } };
    await expect(createSequentialRefineAccumulator({ conversation, inheritedHistory: null, preparedBlocks: [], summarizerProvider: publicationProvider, budget: BUDGET, signal: new AbortController().signal }).materializeThrough(rows.length)).rejects.toMatchObject({ name: 'SummaryEvidencePublicationError', cause: publicationFailure });
  });

  it('treats the byte value as a prompt target and accepts complete prose and ordinary phrase use above it', async () => {
    const text = `Recoverable evidence is discussed as ordinary history. ${'é'.repeat(SUMMARY_OUTPUT_TARGET_BYTES)}`;
    const completeTurn = jest.fn<SummarizerProviderPort['completeTurn']>(async input => ({ result: { kind: 'message', content: text }, provider_exchanges: [okAttempt(input.inputId, 'stop')], chatFinishControl: 'normal_stop' }));
    const rows = durableRound(SESSION, SOURCE_INPUT_ID);
    const result = await createSequentialRefineAccumulator({ conversation: validateConversation(SESSION, rows), inheritedHistory: null, preparedBlocks: [], summarizerProvider: { materializeImage: async () => { throw new Error('Unexpected image.'); }, candidate: CANDIDATE, contextWindowTokens: 100_000, maxOutputTokens: 10_000, serializeSummaryRequest: deterministicSummarySerialization, completeTurn, projectProviderExchange: jest.fn() }, budget: BUDGET, signal: new AbortController().signal }).materializeThrough(rows.length);
    expect(Buffer.byteLength(result, 'utf8')).toBeGreaterThan(SUMMARY_OUTPUT_TARGET_BYTES);
    expect(completeTurn).toHaveBeenCalledTimes(1);
  });

  it('uses final successful Chat metadata, correcting length once but never consuming refusal or protocol-invalid sentinel text', async () => {
    const rows = durableRound(SESSION, SOURCE_INPUT_ID);
    const cases = [
      { finish: 'content_filter', kind: 'content_policy' },
      { finish: 'future_reason', kind: 'provider_protocol_error' },
      { finish: 'completed', kind: 'provider_protocol_error' },
      { finish: 'tool_calls', kind: 'provider_protocol_error' },
    ] as const;
    for (const entry of cases) {
      const completeTurn = jest.fn<SummarizerProviderPort['completeTurn']>(async (input, _packed, publish) => {
        publish(errorAttempt(input.inputId));
        return { result: { kind: 'message', content: 'SENTINEL MUST NOT BE USED' }, provider_exchanges: [{ ...okAttempt(input.inputId, entry.finish), attempt_index: 1 }], chatFinishControl: entry.finish === 'content_filter' ? 'policy_stop' : entry.finish === 'tool_calls' ? 'tool_stop' : 'other' };
      });
      const failure = await createSequentialRefineAccumulator({ conversation: validateConversation(SESSION, rows), inheritedHistory: null, preparedBlocks: [], summarizerProvider: summarizerProvider(completeTurn), budget: BUDGET, signal: new AbortController().signal }).materializeThrough(rows.length).catch((error: unknown) => error);
      if (entry.finish === 'content_filter') {
        expect(failure).toBeInstanceOf(SummaryPolicyRefusalError);
        expect(failure).toMatchObject({ cause: { failure: { kind: 'content_policy' } }, summaryInputId: expect.any(String) });
      } else {
        expect(failure).toBeInstanceOf(ProviderTurnFailure);
        expect((failure as ProviderTurnFailure).originalFailure).toMatchObject({ failure: { kind: entry.kind } });
        expect((failure as ProviderTurnFailure).provider_exchanges).toMatchObject([{ status: 'ok', attempt_index: 1 }]);
      }
      expect(completeTurn).toHaveBeenCalledTimes(1);
    }

    let calls = 0;
    const length = jest.fn<SummarizerProviderPort['completeTurn']>(async input => ++calls === 1
      ? { result: { kind: 'message' as const, content: 'INCOMPLETE SENTINEL' }, provider_exchanges: [okAttempt(input.inputId, 'length')], chatFinishControl: 'output_limit' }
      : { result: { kind: 'message' as const, content: 'complete corrected summary' }, provider_exchanges: [okAttempt(input.inputId, 'stop')], chatFinishControl: 'normal_stop' });
    const accumulator = createSequentialRefineAccumulator({ conversation: validateConversation(SESSION, rows), inheritedHistory: null, preparedBlocks: [], summarizerProvider: summarizerProvider(length), budget: BUDGET, signal: new AbortController().signal });
    await expect(accumulator.materializeThrough(rows.length)).resolves.toBe('complete corrected summary');
    expect(accumulator.correctionCount).toBe(1);
    expect(length).toHaveBeenCalledTimes(2);
    expect(length.mock.calls[1]![0].systemPrompt).toContain('6000 UTF-8 bytes');
    expect(length.mock.calls[1]![0].inputId).not.toBe(length.mock.calls[0]![0].inputId);
    expect(length.mock.calls[1]![0].providerConversation.messages).toEqual(length.mock.calls[0]![0].providerConversation.messages);
  });

  it.each(['length', 'content_filter', 'unknown-finish', 'tool_calls', 'stop'] as const)(
    'uses original Chat control when the recorded %s is unavailable',
    async (finish) => {
      const root = mkdtempSync(join(tmpdir(), 'redact-summary-'));
      const diagnosticId = '11111111-1111-4111-8111-111111111122';
      let publicationUnknown = false;
      try {
        mkdirSync(join(root, '.saivage'));
        const registry = new ProviderRegistry({ ...structuredClone(DEFAULT_SAIVAGE_CONFIG), providers: {
          test: {
            models: [CANDIDATE.model], apiKey: finish, baseUrl: 'https://summary.example.test',
            capabilities: { transportProtocol: 'openai-chat-completions', contextWindowTokens: 100_000, maxOutputTokens: 10_000 },
          },
        } });
        const service = new InvocationService({
          projectRoot: root, registry, candidateAvailability: new MemoryCandidateAvailability(), freshness: NO_FRESHNESS_EFFECTS,
          failedProviderDiagnostics: diagnosticId,
        });
        const first = finish === 'stop'
          ? { tool_calls: [{ id: 'inconsistent-call', type: 'function', function: { name: 'fixture', arguments: '{}' } }] }
          : { content: `discarded ${finish} prose` };
        const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({
          choices: [{ finish_reason: finish, message: first }], usage: { total_tokens: 17 },
        }))).mockResolvedValueOnce(new Response(JSON.stringify({
          choices: [{ finish_reason: 'stop', message: { content: 'a fresh correction' } }],
        })));
        const publisher = jest.fn<SummarizerProviderPort['projectProviderExchange']>();
        const complete = jest.fn<SummarizerProviderPort['completeTurn']>(async (input, _packed, publish, signal, observeWait) => {
          if (input.preparedCompaction !== undefined) throw new Error('Expected an unprepared summary invocation.');
          const admission = service.preparePrimaryRequestAdmission({
            ...input,
            modelParams: { temperature: input.modelParams.temperature, maxTokens: SUMMARY_COMPLETION_TOKENS },
            routePass: { kind: 'ordinary', candidateChain: [CANDIDATE] },
          });
          if (admission.kind !== 'admitted') throw new Error('Summary fixture admission failed');
          return service.executeSummaryWithRecovery(admission, publish, signal, observeWait);
        });
        const rows = durableRound(SESSION, SOURCE_INPUT_ID);
        const accumulator = createSequentialRefineAccumulator({
          conversation: validateConversation(SESSION, rows), inheritedHistory: null, preparedBlocks: [],
          summarizerProvider: { ...summarizerProvider(complete), projectProviderExchange: publisher },
          budget: BUDGET, signal: new AbortController().signal,
        });
        const outcome = await accumulator.materializeThrough(rows.length).catch((error: unknown) => {
          throwIfPublicationOutcomeUnknown(error);
          return error;
        });
        const inputId = complete.mock.calls[0]![0].inputId;
        expect(publisher.mock.calls[0]?.[3]).toMatchObject({
          status: 'ok', response_status: 200, transport: 'generic', provider: 'test',
          source_input_id: inputId, attempt_index: 0, finish_reason: null, token_usage: { total_tokens: 17 },
        });
        const directory = join(root, '.saivage', 'diagnostics', 'failed-provider-requests', diagnosticId);
        const captures = readdirSync(directory).filter((name) => name.endsWith('.json'));
        const sent = fetch.mock.calls.map((call) => JSON.parse(call[1]!.body as string));
        if (finish === 'length') {
          expect(outcome).toBe('a fresh correction');
          expect(complete.mock.calls[1]?.[0].inputId).not.toBe(inputId);
          expect(sent[1].messages[0].content).toContain('6000 UTF-8 bytes');
          expect(sent[1].messages).not.toContainEqual(expect.objectContaining({ content: 'discarded length prose' }));
          expect(accumulator.correctionCount).toBe(1);
          expect(publisher).toHaveBeenCalledTimes(2);
          expect(captures).toHaveLength(0);
        } else if (finish === 'content_filter') {
          expect(outcome).toBeInstanceOf(SummaryPolicyRefusalError);
          expect(outcome).toMatchObject({ summaryInputId: inputId, cause: { failure: { kind: 'content_policy', providerResponse: '' } } });
          expect(fetch).toHaveBeenCalledTimes(1);
          expect(publisher).toHaveBeenCalledTimes(1);
          expect(captures).toHaveLength(1);
          const capture = JSON.parse(readFileSync(join(directory, captures[0]!), 'utf8'));
          expect(capture).toMatchObject({ observation: 'provider_refusal_finish_reason', finish_reason: { value: '[REDACTED]' }, http_status: 200 });
        } else {
          expect(outcome).toMatchObject({ originalFailure: { failure: { kind: 'provider_protocol_error', status: 200 } } });
          expect(fetch).toHaveBeenCalledTimes(1);
          expect(captures).toHaveLength(0);
        }
      } catch (error) {
        publicationUnknown = error instanceof PublicationOutcomeUnknownError;
        throw error;
      } finally {
        if (!publicationUnknown) {
          jest.restoreAllMocks();
          rmSync(root, { recursive: true, force: true });
        }
      }
    },
  );
});

function durableRound(sessionId: ConversationSessionId, sourceInputId: string): AgentMessage[] {
  const timestamp = '2026-08-09T00:00:00.000Z';
  const common = { session_id: sessionId, timestamp, round_id: `r-user-${'0'.repeat(32)}` };
  const settled = JSON.stringify({ success: true, data: { content: 'x'.repeat(10_000) } });
  const policies = toolRowPolicies({ content: settled });
  return [
    agentMessageSchema.parse({ ...common, context_policy: ACTIVITY_ROW_POLICY, id: 'activation-1', role: 'system', kind: 'activity', content: JSON.stringify({ event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' }, agent_name: 'planner', card_id: 'project', input_id: sourceInputId, timestamp }), message_index: 0, block_index: 0 }),
    agentMessageSchema.parse({ ...common, context_policy: policies.call, id: `${sourceInputId}:tool-call:call-1`, role: 'assistant', kind: 'tool_call', tool: 'read', tool_call_id: 'call-1', content: JSON.stringify({ role: 'assistant', tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'read', arguments: JSON.stringify({ path: 'large.txt' }) } }] }), message_index: 1, block_index: 0 }),
    agentMessageSchema.parse({ ...common, context_policy: policies.result, id: `${sourceInputId}:tool-result:call-1`, role: 'tool', kind: 'tool_result', tool: 'read', tool_call_id: 'call-1', content: settled, message_index: 2, block_index: 0 }),
  ];
}

function errorAttempt(source_input_id: string): Extract<ProviderExchangeAttempt, {status: 'error'}> & {attempt_index: number} {
  return { contract_id: 'test.v1', contract_name: 'test', transport: 'generic', provider: 'test', model: 'summary', source_input_id, attempt_index: 0, request_params: { endpoint: 'https://example.invalid', method: 'POST', stream: false, offered_tools_count: 0, temperature: 0, max_tokens: 10 }, started_at: '2026-08-10T00:00:00.000Z', completed_at: '2026-08-10T00:00:01.000Z', status: 'error', terminal_tool_fired: null, error: { name: 'LlmRequestError', message: 'overloaded' } };
}

function promptPolicyFailure(sourceInputId: string, attempt_index = 0): ProviderTurnFailure {
  return new ProviderTurnFailure({
    failure_phase: 'provider_attempt',
    provider_exchanges: [{ ...errorAttempt(sourceInputId), attempt_index }],
    originalFailure: new LlmRequestError({ kind: 'provider_protocol_error', provider: 'test', status: 200, message: 'raw provider flag', reason: 'prompt_policy_rejection' }),
    candidate: CANDIDATE,
  });
}

function okAttempt(source_input_id: string, finish_reason?: string | null): ProviderExchangeAttempt {
  return { contract_id: 'test.v1', contract_name: 'test', transport: 'generic', provider: 'test', model: 'summary', source_input_id, attempt_index: 0, request_params: { endpoint: 'https://example.invalid', method: 'POST', stream: false, offered_tools_count: 0, temperature: 0, max_tokens: 2000 }, started_at: '2026-08-10T00:00:00.000Z', completed_at: '2026-08-10T00:00:01.000Z', status: 'ok', finish_reason, terminal_tool_fired: null };
}

function summarizerProvider(completeTurn: SummarizerProviderPort['completeTurn']): SummarizerProviderPort {
  return { materializeImage: async () => { throw new Error('Unexpected image.'); }, candidate: CANDIDATE, contextWindowTokens: 100_000, maxOutputTokens: 10_000, serializeSummaryRequest: deterministicSummarySerialization, completeTurn, projectProviderExchange: jest.fn() };
}
