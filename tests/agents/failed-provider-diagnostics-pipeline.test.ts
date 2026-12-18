import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { performance } from 'node:perf_hooks';
import { InvocationService } from '../../src/agents/invocation-service.js';
import { FailedProviderRequestDiagnostics } from '../../src/agents/failed-provider-request-diagnostics.js';
import { MemoryCandidateAvailability } from '../../src/agents/candidate-availability.js';
import { buildCandidateRequest } from '../../src/agents/candidate-request.js';
import { buildLlmOptions } from '../../src/agents/llm-options-factory.js';
import { selectLlmProtocolAdapter } from '../../src/agents/llm-protocol-adapter.js';
import {
  createInvocationServiceProvider,
  executeInternalSummaryTurn,
} from '../../src/application/invocation-service-provider.js';
import { AdmittedProviderTurnFailure, NO_FRESHNESS_EFFECTS, ProviderTurnFailure } from '../../src/contracts/index.js';
import { internalCompactionSummarySessionId } from '../../src/contracts/provider-exchange-log.js';
import { ConversationLLMActor } from '../../src/runtime/actors/llm-actor.js';
import {
  buildSummaryRequestInput,
  admitSummaryRequest,
  invokeSummaryRequest,
  type SummarizerProviderPort,
} from '../../src/runtime/actors/compaction/summarizer.js';
import { prepareCompaction } from '../../src/runtime/actors/compaction/compactor.js';
import { buildPreparedInvocationContext } from '../../src/runtime/actors/context/context-blocks.js';
import { RuntimeGate } from '../../src/runtime/runtime-gate.js';
import { agentMessageSchema } from '../../src/schemas/index.js';
import {
  appendConversationBatch,
  readConversation,
  readCurrentConversationSegment,
} from '../../src/persistence/conversation-file.js';
import { providerConversationProjection } from '../../src/runtime/actors/conversation-session.js';
import {
  appendLlmTurnToolCallBatch,
  appendToolResults,
  selectInvocationResultPolicy,
} from '../../src/runtime/actors/llm-delivery-log.js';
import { syntheticToolSettlement } from '../../src/tools/tool-api.js';
import { readProviderExchangeEntries } from '../../src/persistence/provider-exchange-log.js';
import { initProjectTree } from '../helpers/canonical-project.js';
import {
  invocationProviderRegistry,
  chatSuccess,
  contextExhausted,
} from '../helpers/invocation-provider-fixture.js';
import {
  makeCodexJwt,
  testCompactor,
  unusedSummarizerProvider,
} from '../helpers/llm-test-helpers.js';
import { testApplicationFatalPort } from '../helpers/test-application-fatal-port.js';
import { controlledResponse } from '../helpers/provider-inactivity.js';
import { toolRowPolicies } from '../helpers/row-policy-fixtures.js';
import { responsesProducerAccountId } from '../../src/agents/llm-openai-responses-account.js';
import {
  createSequentialRefineAccumulator,
  SUMMARY_REFINE_INSTRUCTION,
} from '../../src/runtime/actors/compaction/refine-accumulator.js';
import { validateConversation } from '../../src/contracts/conversation-validation.js';
import { noCompactionProgress } from '../helpers/executing-llm-snapshot.js';

const roots: string[] = [];
const servers: Server[] = [];
const candidate = { provider: 'test', account: null, model: 'model' };
const session = 'agent:planner:project' as const;
const inputId = '00000000-0000-4000-8000-000000000001';
const hash = (body: string) => createHash('sha256').update(body).digest('hex');
function fixture(
  protocol: 'openai-chat-completions' | 'openai-codex-backend' | 'openai-responses',
  enabled = true,
  baseUrl?: string,
  credential?: string,
) {
  const selected =
    protocol === 'openai-codex-backend' ? { ...candidate, provider: 'openai-codex' } : candidate;
  const root = mkdtempSync(join(tmpdir(), 'failed-diagnostics-'));
  roots.push(root);
  initProjectTree(root);
  const activation = randomUUID();
  const registry = invocationProviderRegistry(
    [selected],
    {
      [selected.provider]: {
        transportProtocol: protocol,
        contextWindowTokens: 100_000,
        maxOutputTokens: 10_000,
      },
    },
    {
      [selected.provider]:
        credential ?? (protocol === 'openai-codex-backend'
          ? makeCodexJwt('synthetic-account')
          : 'synthetic-test-key'),
    },
    baseUrl ? { [selected.provider]: baseUrl } : {},
  );
  const service = new InvocationService({
    projectRoot: root,
    registry,
    candidateAvailability: new MemoryCandidateAvailability(),
    freshness: NO_FRESHNESS_EFFECTS,
    ...(enabled ? { failedProviderDiagnostics: activation } : {}),
  });
  const directory = join(root, '.saivage/diagnostics/failed-provider-requests', activation);
  return {
    root,
    registry,
    service,
    directory,
    candidate: selected,
    dumps: () =>
      existsSync(directory)
        ? readdirSync(directory)
            .filter((name) => name.endsWith('.json'))
            .map((name) => JSON.parse(readFileSync(join(directory, name), 'utf8')))
            .sort((a, b) => a.attempt_index - b.attempt_index)
        : [],
  };
}
beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(async () => {
  jest.restoreAllMocks();
  jest.useRealTimers();
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true });
});
function cyberFailure() {
  return new Response(
    `data: ${JSON.stringify({ type: 'response.failed', status: 403, response: { status: 'failed', error: { code: 'cyber_policy', message: 'synthetic terminal refusal' } } })}\n\n`,
    { status: 200, headers: { 'content-type': 'text/event-stream' } },
  );
}
function refusal() {
  return new Response(
    JSON.stringify({ error: { code: 'content_filter', message: 'content policy refusal' } }),
    { status: 400 },
  );
}

describe('failed diagnostics through real invocation owners', () => {
  it.each(['read', 'read-without-capture', 'delta', 'done'] as const)(
    'projects only bounded Codex failure evidence for %s', async mode => {
      jest.useFakeTimers();
      const enabled = mode !== 'read-without-capture';
      const f = fixture('openai-codex-backend', enabled);
      const sentinel = `synthetic-private-codex-${mode}`;
      const isRead = mode === 'read' || mode === 'read-without-capture';
      const failureKind = isRead ? 'body_read_error' : 'parse_error';
      const message = isRead
        ? 'OpenAI Codex response body read interrupted. (UND_ERR_SOCKET)'
        : mode === 'delta'
          ? 'OpenAI Codex argument delta targets an unknown function call.'
          : 'OpenAI Codex completed arguments target an unknown function call.';
      const failed = isRead
        ? new Response(new ReadableStream({
          start(controller) {
            controller.error(new TypeError(sentinel, { cause: { code: 'UND_ERR_SOCKET', message: sentinel } }));
          },
        }), { status: 200 })
        : new Response(`data: ${JSON.stringify({
          type: `response.function_call_arguments.${mode}`, item_id: sentinel, delta: '{}', arguments: '{}',
        })}\n\n`, { status: 200 });
      const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(failed);
      const admission = f.service.preflightPinnedContentPolicyRequest({
        inputId, agentName: 'planner', sessionId: session, systemPrompt: 'system',
        providerConversation: { sourceSessionId: session, messages: [] }, tools: [], terminalToolNames: [],
        modelParams: { temperature: 0, maxTokens: 100 }, capabilityRequest: {},
        routePass: { kind: 'pinned-content-policy-retry', candidate: f.candidate },
      });
      if (admission.kind !== 'admitted') throw new Error('must admit');
      const failure = await f.service.executePinnedContentPolicyRequest(admission, { attemptIndex: 0 }, jest.fn())
        .catch((error: unknown) => error);
      if (!(failure instanceof ProviderTurnFailure)) throw new Error('Expected failed provider turn');
      expect(failure.originalFailure).toMatchObject({ failure: { kind: failureKind, message } });
      expect(fetch).toHaveBeenCalledTimes(1);
      if (enabled) expect(f.dumps()).toMatchObject([{
        format_version: 7, privacy_policy: 'failed-provider-request-privacy-5',
        observation: 'transport_failure', failure_kind: failureKind, provider_code: null,
        http_status: 200, attempt_index: 0,
      }]);
      else expect(f.dumps()).toEqual([]);
      f.service.projectProviderExchange(session, 'primary', inputId, failure.provider_exchanges[0]!,
        { assistantOutputIds: [], terminalConversationOutputId: null });
      const entries = readProviderExchangeEntries(f.root, session);
      expect(entries.map(entry => entry.data)).toMatchObject([
        { attempt_index: 0, payload: { status: 'error', error: { name: 'LlmRequestError', message } } },
      ]);
      const recorded = entries[0]!.data.payload;
      if (recorded.status !== 'error') throw new Error('Expected recorded error exchange');
      expect(recorded.error.message).not.toContain(sentinel);
      if (isRead) {
        expect(recorded.response_status).toBe(200);
        expect(recorded.error.status).toBe(200);
      }
      expect(jest.getTimerCount()).toBe(0);
    },
  );

  it('writes a strict diagnostic for overload with its original-attempt offset', async () => {
    jest.useFakeTimers();
    const f = fixture('openai-chat-completions');
    const fetch = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: 'server_is_overloaded' } }), { status: 503 }))
      .mockResolvedValueOnce(chatSuccess('recovered'));
    const admission = f.service.preflightPinnedContentPolicyRequest({
      inputId, agentName: 'planner', sessionId: session, systemPrompt: 'system',
      providerConversation: { sourceSessionId: session, messages: [] }, tools: [], terminalToolNames: [],
      modelParams: { temperature: 0, maxTokens: 100 }, capabilityRequest: {},
      routePass: { kind: 'pinned-content-policy-retry', candidate: f.candidate },
    });
    if (admission.kind !== 'admitted') throw new Error('must admit');
    const pending = f.service.executePinnedContentPolicyRequest(admission, { attemptIndex: 4 }, attempt =>
      f.service.projectProviderExchange(session, 'primary', inputId, attempt,
        { assistantOutputIds: [], terminalConversationOutputId: null }));
    await jest.advanceTimersByTimeAsync(0);
    expect(readProviderExchangeEntries(f.root, session).map(row => row.data)).toMatchObject([
      { attempt_index: 4, payload: { status: 'error', terminal_conversation_output_id: null } },
    ]);
    await jest.advanceTimersByTimeAsync(30_000);
    await expect(pending).resolves.toMatchObject({ result: { content: 'recovered' }, provider_exchanges: [{ attempt_index: 5 }] });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(f.dumps()).toHaveLength(1);
    expect(f.dumps()[0]).toMatchObject({ format_version: 7, privacy_policy: 'failed-provider-request-privacy-5',
      failure_kind: 'server_overloaded', input_id: inputId, source_session_id: session,
      invocation_session_id: session, attempt_index: 4, http_status: 503,
      raw_request_sha256: hash(String(fetch.mock.calls[0]![1]!.body)) });
    expect(jest.getTimerCount()).toBe(0);
  });

  it.each(['lookup', 'resolve_workspace_url'])('projects actual parsed, published and replayed native Responses for %s without altering durable evidence', async (tool) => {
    const f = fixture('openai-responses');
    const sentinel = 'synthetic-resolver-pipeline-private';
    const args = tool === 'lookup'
      ? '{ "type": "reasoning", "id": "row-7", "file_id": "document-3", "auth": {"value":"ordinary-argument"} }'
      : JSON.stringify({ url: `https://reader:${sentinel}@example.test/?q=${sentinel}#${sentinel}` });
    const replayArgs = tool === 'lookup' ? args : '{"url":"[OMITTED_WORKSPACE_URL]"}';
    const output = [
      {
        type: 'message',
        id: 'hidden-message-id',
        role: 'assistant',
        status: 'completed',
        content: [
          {
            type: 'output_text',
            text: 'Visible cited prose',
            annotations: [{ type: 'file_citation', file_id: 'hidden-citation-id' }],
            'hidden-extension-key': { value: 'hidden-extension' },
          },
          {
            type: 'input_image',
            image_url: 'data:image/png;base64,UElYRUxT',
            file_id: 'hidden-image-id',
          },
        ],
      },
      {
        type: 'file_search_call',
        id: 'hidden-search-id',
        'hidden-opaque-key': { private: 'hidden-opaque' },
      },
      { type: 'reasoning', id: 'hidden-reasoning-id', encrypted_content: 'hidden-ciphertext' },
      { type: 'item_reference', id: 'hidden-reference-id' },
      { type: 'function_call', call_id: 'first', name: 'lookup', arguments: '{}' },
      {
        type: 'function_call',
        id: 'hidden-call-id',
        status: 'completed',
        call_id: 'call-native',
        name: tool,
        arguments: args,
      },
    ];
    const request = {
      inputId,
      agentName: 'planner',
      sessionId: session,
      agentId: session,
      systemPrompt: 'system',
      providerConversation: { sourceSessionId: session, messages: [] },
      tools: [],
      compiledToolContracts: [],
      terminalToolNames: [],
      modelParams: { temperature: 0, maxTokens: 100 },
      capabilityRequest: {},
      routePass: { kind: 'pinned-content-policy-retry' as const, candidate: f.candidate },
    };
    appendConversationBatch({ projectRoot: f.root }, [
      agentMessageSchema.parse({
        id: 'activation',
        session_id: session,
        role: 'system',
        kind: 'activity',
        content: JSON.stringify({
          event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' },
          agent_name: 'planner',
          card_id: 'project',
          input_id: inputId,
          timestamp: '2026-10-09T00:00:00.000Z',
        }),
        context_policy: { kind: 'structural', behavior: 'activation_boundary' },
        round_id: 'r-pre-00000000000000000000000000000000',
        message_index: 0,
        block_index: 0,
        timestamp: '2026-10-09T00:00:00.000Z',
      }),
    ]);
    const fetch = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 'completed', output }), { status: 200 }),
      )
      .mockResolvedValueOnce(refusal());
    const first = f.service.preflightPinnedContentPolicyRequest(request);
    if (first.kind !== 'admitted') throw new Error('must admit');
    const completion = await f.service.executePinnedContentPolicyRequest(first, {
      attemptIndex: 0,
    }, jest.fn());
    expect(completion.result.kind).toBe('tool_calls');
    if (completion.result.kind !== 'tool_calls') throw new Error('must return call');
    expect(completion.provider_private_context).toMatchObject({
      producer_account_id: responsesProducerAccountId(f.candidate),
      output,
    });
    const members = completion.result.tool_calls.map(toolCall => ({
      toolCall, resultPolicy: selectInvocationResultPolicy(request, toolCall.function.name),
    }));
    appendLlmTurnToolCallBatch(
      { projectRoot: f.root },
      request,
      members,
      completion.provider_private_context,
    );
    appendToolResults(
      { projectRoot: f.root },
      members.map(({ toolCall: call, resultPolicy }, block_index) => ({
        block_index,
        session_id: session,
        source_input_id: inputId,
        tool_call_id: call.id,
        tool_name: call.function.name,
        resultPolicy,
        settlement: syntheticToolSettlement('execution_failed', 'ordinary settled result'),
      })),
    );
    const durableBefore = readCurrentConversationSegment(f.root, session)!.rows;
    expect(
      JSON.parse(durableBefore.find((row) => row.kind === 'provider_private')!.content).output,
    ).toEqual(output);
    expect(durableBefore.filter((row) => row.kind === 'tool_call')).toHaveLength(2);
    expect(durableBefore.filter((row) => row.kind === 'tool_result')).toHaveLength(2);
    const projection = providerConversationProjection(readConversation(f.root, session), []);
    const nextId = randomUUID();
    const next = f.service.preflightPinnedContentPolicyRequest({
      ...request,
      inputId: nextId,
      providerConversation: projection,
    });
    if (next.kind !== 'admitted') throw new Error('must admit replay');
    await expect(
      f.service.executePinnedContentPolicyRequest(next, { attemptIndex: 2 }, jest.fn()),
    ).rejects.toMatchObject({ originalFailure: { failure: { kind: 'content_policy' } } });
    expect(fetch).toHaveBeenCalledTimes(2);
    const submitted = String(fetch.mock.calls[1]![1]!.body);
    const raw = JSON.parse(submitted);
    expect(raw.input.slice(1, output.length + 1)).toEqual([
      ...output.slice(0, -1), { ...output.at(-1), arguments: replayArgs },
    ]);
    expect(submitted).not.toContain(sentinel);
    expect(
      raw.input.filter((item: { type: string }) => item.type === 'function_call'),
    ).toHaveLength(2);
    expect(
      raw.input.filter((item: { type: string }) => item.type === 'function_call_output'),
    ).toHaveLength(2);
    expect(readCurrentConversationSegment(f.root, session)!.rows).toEqual(durableBefore);
    expect(f.dumps()).toHaveLength(1);
    const [dump] = f.dumps();
    expect(dump).toMatchObject({
      format_version: 7,
      privacy_policy: 'failed-provider-request-privacy-5',
      source_session_id: session,
      invocation_session_id: session,
      input_id: nextId,
      purpose: 'primary',
      attempt_index: 2,
      http_status: 400,
      raw_request_sha256: hash(submitted),
      raw_request_utf8_bytes: Buffer.byteLength(submitted),
      stored_body_sha256: hash(dump.stored_body),
      stored_body_utf8_bytes: Buffer.byteLength(dump.stored_body),
      counts: {
        private_replay: 7,
        images: 1,
        structured_private: 0,
        tool_arguments_reencoded: 2,
        unprojectable_tool_arguments: 0,
        tool_results_reencoded: 2,
        text_redactions: 0,
        data_urls: 0,
      },
    });
    const stored = JSON.parse(dump.stored_body);
    expect(stored.input).toHaveLength(9);
    expect(stored.input[0]).toEqual(raw.input[0]);
    expect(stored.input[1]).toEqual({
      type: 'message',
      _diagnostic_omitted_extensions: '[OMITTED_PRIVATE_REPLAY]',
      role: 'assistant',
      status: 'completed',
      content: [
        {
          type: 'output_text',
          text: 'Visible cited prose',
          _diagnostic_omitted_extensions: '[OMITTED_PRIVATE_REPLAY]',
        },
        '[OMITTED_IMAGE]',
      ],
    });
    expect(stored.input.slice(2, 5)).toEqual(Array(3).fill('[OMITTED_PRIVATE_REPLAY]'));
    expect(stored.input[5]).toMatchObject({ type: 'function_call', call_id: 'first' });
    expect(stored.input[6]).toMatchObject({
      type: 'function_call',
      status: 'completed',
      name: tool,
      call_id: 'call-native',
    });
    expect(JSON.parse(stored.input[6].arguments)).toEqual(JSON.parse(replayArgs));
    expect(stored.input[7]).toMatchObject({ type: 'function_call_output', call_id: 'first' });
    expect(stored.input[8]).toMatchObject({
      type: 'function_call_output',
      call_id: 'call-native',
      output: raw.input[8].output,
    });
    expect(dump.stored_body).not.toContain('hidden-');
    expect(dump.stored_body).not.toContain('annotations');
    expect(dump.stored_body).not.toContain('UElYRUxT');
    expect(JSON.stringify(dump)).not.toContain(sentinel);
  });

  it('still refuses a native resolver completion carrying the exact active credential', async () => {
    const credential = 'synthetic-active-workspace-credential';
    const f = fixture('openai-responses', true, undefined, credential);
    const before = readConversation(f.root, session).physicalRows;
    const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({
        status: 'completed',
        output: [{
          type: 'function_call', call_id: 'resolver-native-call', name: 'resolve_workspace_url',
          arguments: `{"u\\u0072l":"https://reader:${credential[0]}\\u0079${credential.slice(2)}@example.test/","url":"project:///"}`,
        }],
      }), { status: 200 }),
    );
    const preflight = f.service.preflightPinnedContentPolicyRequest({
      inputId, agentName: 'planner', sessionId: session, systemPrompt: 'system',
      providerConversation: { sourceSessionId: session, messages: [] },
      tools: [], terminalToolNames: [], modelParams: { temperature: 0, maxTokens: 100 },
      capabilityRequest: {}, routePass: { kind: 'pinned-content-policy-retry', candidate: f.candidate },
    });
    if (preflight.kind !== 'admitted') throw new Error('must admit');
    await expect(f.service.executePinnedContentPolicyRequest(preflight, { attemptIndex: 0 }, jest.fn()))
      .rejects.toMatchObject({ originalFailure: { failure: { kind: 'provider_protocol_error' } } });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(new Headers(fetch.mock.calls[0]![1]!.headers).get('authorization')).toBe(`Bearer ${credential}`);
    expect(readConversation(f.root, session).physicalRows).toEqual(before);
    expect(JSON.stringify(f.dumps())).not.toContain(credential);
  });

  it.each([false, true])(
    'preserves actual prepared Codex synthetic and ordinary system strings (text redaction=%s)',
    async (redact) => {
      const f = fixture('openai-codex-backend');
      const benign = '{"type":"reasoning","file_id":"ordinary-system-prose"}';
      const secretText = redact
        ? ` ${makeCodexJwt('synthetic-account')} data:image/png;base64,UElYRUxT`
        : '';
      const ordinarySystem = agentMessageSchema.parse({
        id: 'system-row',
        session_id: session,
        role: 'system',
        kind: 'text',
        content: `ordinary ${benign}${secretText}`,
        context_policy: {
          kind: 'content',
          storage: 'durable',
          replacement: { kind: 'retain' },
          audience: 'primary_and_summarizer',
          evidence: { kind: 'none' },
          compactable: true,
        },
        round_id: 'r-pre-00000000000000000000000000000000',
        message_index: 0,
        block_index: 0,
        timestamp: '2026-10-09T00:00:00.000Z',
      });
      const messages = [
        {
          kind: 'synthetic_context' as const,
          role: 'system' as const,
          content: `synthetic ${benign}${secretText}`,
          origin: 'dynamic' as const,
          block_identity: 'synthetic-system',
        },
        {
          kind: 'synthetic_context' as const,
          role: 'user' as const,
          content: 'neighbor user',
          origin: 'dynamic' as const,
          block_identity: 'user',
        },
        ordinarySystem,
        {
          kind: 'synthetic_context' as const,
          role: 'assistant' as const,
          content: 'neighbor assistant',
          origin: 'dynamic' as const,
          block_identity: 'assistant',
        },
      ];
      const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(cyberFailure());
      const preflight = f.service.preflightPinnedContentPolicyRequest({
        inputId,
        agentName: 'planner',
        sessionId: session,
        systemPrompt: 'separate top-level instructions',
        providerConversation: { sourceSessionId: session, messages },
        tools: [],
        terminalToolNames: [],
        modelParams: { temperature: 0, maxTokens: 100 },
        capabilityRequest: {},
        routePass: { kind: 'pinned-content-policy-retry', candidate: f.candidate },
      });
      if (preflight.kind !== 'admitted') throw new Error('must admit');
      await expect(
        f.service.executePinnedContentPolicyRequest(preflight, { attemptIndex: 3 }, jest.fn()),
      ).rejects.toMatchObject({ originalFailure: { failure: { kind: 'content_policy' } } });
      expect(fetch).toHaveBeenCalledTimes(1);
      const submitted = String(fetch.mock.calls[0]![1]!.body);
      const raw = JSON.parse(submitted);
      expect(raw.input).toEqual([
        { role: 'system', content: messages[0]!.content },
        { role: 'user', content: [{ type: 'input_text', text: 'neighbor user' }] },
        { role: 'system', content: ordinarySystem.content },
        { role: 'assistant', content: [{ type: 'output_text', text: 'neighbor assistant' }] },
      ]);
      const [dump] = f.dumps();
      expect(f.dumps()).toHaveLength(1);
      expect(dump).toMatchObject({
        format_version: 7,
        privacy_policy: 'failed-provider-request-privacy-5',
        body_disposition: 'redacted',
        reencoded: true,
        input_id: inputId,
        source_session_id: session,
        invocation_session_id: session,
        purpose: 'primary',
        attempt_index: 3,
        provider_code: { value: 'cyber_policy' },
        http_status: 200,
        embedded_status: 403,
        raw_request_sha256: hash(submitted),
        raw_request_utf8_bytes: Buffer.byteLength(submitted),
        stored_body_sha256: hash(dump.stored_body),
        stored_body_utf8_bytes: Buffer.byteLength(dump.stored_body),
        counts: {
          structured_private: 1,
          private_replay: 0,
          images: 0,
          data_urls: redact ? 2 : 0,
          text_redactions: redact ? 2 : 0,
        },
      });
      const stored = JSON.parse(dump.stored_body);
      expect(stored.instructions).toBe(raw.instructions);
      expect(stored).not.toHaveProperty('prompt_cache_key');
      const suffix = redact ? ' [REDACTED] [OMITTED_DATA_URL]' : '';
      expect(stored.input).toEqual([
        { role: 'system', content: `synthetic ${benign}${suffix}` },
        raw.input[1],
        { role: 'system', content: `ordinary ${benign}${suffix}` },
        raw.input[3],
      ]);
      if (redact) {
        expect(dump.stored_body).not.toContain(makeCodexJwt('synthetic-account'));
        expect(dump.stored_body).not.toContain('UElYRUxT');
      }
    },
  );
  it('uses one service budget across distinct invocations and checks expiry at failure completion, not request start', async () => {
    let now = 0;
    jest.spyOn(performance, 'now').mockImplementation(() => now);
    const f = fixture('openai-chat-completions');
    const request = (source: 'agent:planner:project' | 'agent:analyst:global') => ({
      inputId: randomUUID(),
      agentName: 'planner',
      sessionId: source,
      systemPrompt: 'system',
      providerConversation: { sourceSessionId: source, messages: [] },
      tools: [],
      terminalToolNames: [],
      modelParams: { temperature: 0, maxTokens: 100 },
      capabilityRequest: {},
      routePass: { kind: 'pinned-content-policy-retry' as const, candidate },
    });
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => refusal());
    for (let index = 0; index < 17; index++) {
      const preflight = f.service.preflightPinnedContentPolicyRequest(
        request(index % 2 === 0 ? session : 'agent:analyst:global'),
      );
      if (preflight.kind !== 'admitted') throw new Error('must admit');
      await f.service
        .executePinnedContentPolicyRequest(preflight, { attemptIndex: 0 }, jest.fn())
        .catch(() => {});
    }
    expect(fetch).toHaveBeenCalledTimes(17);
    expect(f.dumps()).toHaveLength(16);
    expect(new Set(f.dumps().map((dump) => dump.source_session_id))).toEqual(
      new Set([session, 'agent:analyst:global']),
    );
    const expired = fixture('openai-chat-completions');
    let release!: (response: Response) => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    fetch.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          release = resolve;
          entered();
        }),
    );
    const preflight = expired.service.preflightPinnedContentPolicyRequest(request(session));
    if (preflight.kind !== 'admitted') throw new Error('must admit');
    const pending = expired.service
      .executePinnedContentPolicyRequest(preflight, { attemptIndex: 0 }, jest.fn())
      .catch((error) => error);
    await started;
    now = 3_600_000;
    release(refusal());
    expect((await pending).originalFailure.failure.kind).toBe('content_policy');
    expect(expired.dumps()).toEqual([]);
  });
  it.each([
    ['openai-chat-completions', 'string', false],
    ['openai-codex-backend', 'string', false],
    ['openai-responses', 'string', false],
    ['openai-codex-backend', 'typed', false],
    ['openai-responses', 'typed', false],
    ['openai-chat-completions', 'string', true],
    ['openai-codex-backend', 'string', true],
    ['openai-responses', 'string', true],
  ] as const)(
    'projects real %s serialized argument and %s result history (invalid arguments=%s)',
    async (protocol, shape, invalid) => {
      const credential =
        (protocol === 'openai-codex-backend' ? makeCodexJwt('synthetic-account') : 'synthetic') +
        '\\fixture';
      const f = fixture(protocol, true, undefined, credential);
      const selected = f.candidate;
      const ordinaryProse = '{"auth":{"value":"sk-lookalike"},"type":"reasoning"}';
      const args = invalid
        ? '{"auth":{"value":"fixture-credential"'
        : JSON.stringify({
            [credential]: credential,
            auth: { value: 'fixture-credential' },
            rows: [{ config: { value: 'nested-config-credential' }, safe: 'quote " slash \\' }],
            ordered: [2, 1],
          });
      const data = { [credential]: credential, headers: 'Bearer fixture-lookalike', note: ordinaryProse };
      const content = JSON.stringify({
        success: true,
        data,
        ...(shape === 'typed' ? { content: [{ type: 'text', text: ordinaryProse }] } : {}),
      });
      const policy = toolRowPolicies({ content });
      const base = {
        session_id: session,
        round_id: 'r-assistant-00000000000000000000000000000000',
        message_index: 1,
        block_index: 0,
        timestamp: '2026-10-09T00:00:00.000Z',
        tool: 'fixture_tool',
        tool_call_id: 'call-fixture',
      };
      const messages = [
        agentMessageSchema.parse({
          ...base,
          id: `${inputId}:tool-call:call-fixture`,
          role: 'assistant',
          kind: 'tool_call',
          context_policy: policy.call,
          content: JSON.stringify({
            role: 'assistant',
            tool_calls: [
              {
                id: 'call-fixture',
                type: 'function',
                function: { name: 'fixture_tool', arguments: args },
              },
            ],
          }),
        }),
        agentMessageSchema.parse({
          ...base,
          id: `${inputId}:tool-result:call-fixture`,
          role: 'tool',
          kind: 'tool_result',
          context_policy: policy.result,
          content,
        }),
      ];
      if (protocol === 'openai-responses') {
        const privateId = `${inputId}:provider-private:openai-responses`;
        messages[0] = agentMessageSchema.parse({
          ...messages[0],
          provider_projection: {
            kind: 'openai_responses',
            source_input_id: inputId,
            private_message_id: privateId,
            projection_kind: 'assistant_tool_call',
          },
        });
        messages.unshift(
          agentMessageSchema.parse({
            session_id: session,
            id: privateId,
            role: 'system',
            kind: 'provider_private',
            context_policy: { kind: 'structural', behavior: 'responses_private' },
            round_id: base.round_id,
            message_index: 1,
            block_index: 0,
            timestamp: base.timestamp,
            content: JSON.stringify({
              transport: 'openai-responses',
              producer_account_id: responsesProducerAccountId(selected),
              source_input_id: inputId,
              projection_message_ids: [`${inputId}:tool-call:call-fixture`],
              provider: selected.provider,
              model: selected.model,
              output: [
                {
                  type: 'reasoning',
                  id: 'private-reasoning-id',
                  encrypted_content: 'private-encrypted-replay',
                },
                {
                  type: 'function_call',
                  id: 'private-native-reference',
                  call_id: 'call-fixture',
                  name: 'fixture_tool',
                  arguments: args,
                },
              ],
            }),
          }),
        );
      }
      let submitted = '';
      const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
        submitted = String(init!.body);
        return refusal();
      });
      const preflight = f.service.preflightPinnedContentPolicyRequest({
        inputId,
        agentName: 'planner',
        sessionId: session,
        systemPrompt: 'system',
        providerConversation: { sourceSessionId: session, messages: [
          ...messages,
          { kind: 'synthetic_context', role: 'user', origin: 'dynamic', block_identity: 'nearby-user', content: ordinaryProse },
        ] },
        tools: [],
        terminalToolNames: [],
        modelParams: { temperature: 0, maxTokens: 100, reasoningEffort: protocol === 'openai-responses' ? 'xhigh' : undefined },
        capabilityRequest: {},
        routePass: { kind: 'pinned-content-policy-retry', candidate: selected },
      });
      if (preflight.kind !== 'admitted') throw new Error('must admit');
      await f.service
        .executePinnedContentPolicyRequest(preflight, { attemptIndex: 0 }, jest.fn())
        .catch(() => {});
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(new Headers(fetch.mock.calls[0]![1]!.headers).get('authorization')).toBe(`Bearer ${credential}`);
      const raw = JSON.parse(submitted);
      expect(f.dumps()).toHaveLength(1);
      const [dump] = f.dumps();
      const stored = JSON.parse(dump.stored_body);
      const rawArguments =
        protocol === 'openai-chat-completions'
          ? raw.messages.find((item: { tool_calls?: unknown }) => item.tool_calls).tool_calls[0]
              .function.arguments
          : raw.input.find((item: { type: string }) => item.type === 'function_call').arguments;
      const storedArguments =
        protocol === 'openai-chat-completions'
          ? stored.messages.find((item: { tool_calls?: unknown }) => item.tool_calls).tool_calls[0]
              .function.arguments
          : stored.input.find((item: { type: string }) => item.type === 'function_call').arguments;
      expect(rawArguments).toBe(args);
      expect(dump).toMatchObject({
        raw_request_sha256: hash(submitted),
        raw_request_utf8_bytes: Buffer.byteLength(submitted),
        stored_body_sha256: hash(dump.stored_body),
        stored_body_utf8_bytes: Buffer.byteLength(dump.stored_body),
        body_disposition: 'redacted',
        reencoded: true,
        counts: {
          text_redactions: invalid ? 2 : 4,
          tool_results_reencoded: 1,
          unprojectable_tool_results: 0,
          tool_arguments_reencoded: invalid ? 0 : 1,
          unprojectable_tool_arguments: invalid ? 1 : 0,
        },
      });
      const result = (body: typeof raw) =>
        protocol === 'openai-chat-completions'
          ? body.messages.find((item: { role: string }) => item.role === 'tool').content
          : body.input.find((item: { type: string }) => item.type === 'function_call_output').output;
      const metadata = (output: string | { text: string }[]) =>
        JSON.parse(typeof output === 'string' ? output : output[0]!.text);
      expect(metadata(result(raw))).toEqual({ success: true, data });
      expect(metadata(result(stored))).toEqual({
        success: true,
        data: { '[REDACTED]': '[REDACTED]', headers: data.headers, note: ordinaryProse },
      });
      if (shape === 'typed') {
        expect(result(raw).slice(1)).toEqual([{ type: 'input_text', text: ordinaryProse }]);
        expect(result(stored).slice(1)).toEqual(result(raw).slice(1));
      }
      const user = (body: typeof raw) => (body.messages ?? body.input).at(-1).content;
      expect(user(stored)).toEqual(user(raw));
      expect(JSON.stringify(user(stored))).toContain('sk-lookalike');
      if (invalid) {
        expect(storedArguments).toBe('[OMITTED_TOOL_ARGUMENTS]');
      } else
        expect(JSON.parse(storedArguments)).toEqual({
          '[REDACTED]': '[REDACTED]',
          auth: { value: 'fixture-credential' },
          rows: [{ config: { value: 'nested-config-credential' }, safe: 'quote " slash \\' }],
          ordered: [2, 1],
        });
      if (protocol === 'openai-responses') {
        expect(raw.reasoning).toEqual({ effort: 'xhigh' });
        expect(stored.reasoning).toEqual(raw.reasoning);
        expect(submitted).toContain('private-encrypted-replay');
        expect(submitted).toContain('private-native-reference');
        expect(JSON.stringify(f.dumps())).not.toContain('private-encrypted-replay');
        expect(JSON.stringify(f.dumps())).not.toContain('private-native-reference');
        expect(f.dumps()[0].counts.private_replay).toBe(2);
      }
    },
  );
  it.each([
    ['http', 'openai-chat-completions', () => refusal(), 'content_policy', 400, 'content_filter'],
    [
      'codex terminal',
      'openai-codex-backend',
      () => cyberFailure(),
      'content_policy',
      200,
      'cyber_policy',
    ],
    [
      'Responses terminal',
      'openai-responses',
      () =>
        new Response(
          JSON.stringify({
            status: 'failed',
            error: { code: 'cyber_policy', message: 'synthetic terminal refusal' },
          }),
          { status: 200 },
        ),
      'content_policy',
      200,
      'cyber_policy',
    ],
    [
      'malformed stream',
      'openai-codex-backend',
      () => new Response('data: {invalid}\n\n', { status: 200 }),
      'parse_error',
      200,
      null,
    ],
    [
      'network',
      'openai-chat-completions',
      () => {
        throw new TypeError('synthetic network disconnected');
      },
      'unknown',
      null,
      null,
    ],
    [
      'nonstring provider code',
      'openai-chat-completions',
      () =>
        new Response(
          JSON.stringify({
            error: { code: ['cyber_policy'], message: 'synthetic server failure' },
          }),
          { status: 503 },
        ),
      'server_transient',
      503,
      null,
    ],
    [
      'code-like prose without structured code',
      'openai-chat-completions',
      () =>
        new Response(
          JSON.stringify({ error: { message: 'cyber_policy synthetic server failure' } }),
          { status: 503 },
        ),
      'server_transient',
      503,
      null,
    ],
  ] as const)(
    'observes %s through the shared executor without changing routing, bytes or failures',
    async (_name, protocol, respond, kind, status, code) => {
      const outcomes: unknown[] = [];
      const bodies: string[] = [];
      for (const enabled of [false, true]) {
        const f = fixture(protocol, enabled);
        const selected = f.candidate;
        const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
          bodies.push(String(init!.body));
          return respond();
        });
        const preflight = f.service.preflightPinnedContentPolicyRequest({
          inputId,
          agentName: 'planner',
          sessionId: session,
          systemPrompt: 'system',
          providerConversation: { sourceSessionId: session, messages: [] },
          tools: [],
          terminalToolNames: [],
          modelParams: { temperature: 0, maxTokens: 100 },
          capabilityRequest: {},
          routePass: { kind: 'pinned-content-policy-retry', candidate: selected },
        });
        if (preflight.kind !== 'admitted') throw new Error('must admit');
        const failure = await f.service
          .executePinnedContentPolicyRequest(preflight, { attemptIndex: 2 }, jest.fn())
          .catch((error) => error);
        expect(failure.originalFailure.failure.kind).toBe(kind);
        outcomes.push(failure.originalFailure.failure);
        if (enabled)
          expect(f.dumps()).toMatchObject([
            {
              attempt_index: 2,
              http_status: status,
              provider_code: code === null ? null : { value: code },
              raw_request_sha256: hash(bodies.at(-1)!),
            },
          ]);
        else expect(f.dumps()).toEqual([]);
        expect(fetch).toHaveBeenCalledTimes(1);
        fetch.mockRestore();
      }
      expect(outcomes[1]).toEqual(outcomes[0]);
      const normalized = bodies.map((body) => {
        const value = JSON.parse(body);
        delete value.prompt_cache_key;
        return value;
      });
      expect(normalized[1]).toEqual(normalized[0]);
    },
  );

  it.each([false, true])('captures explicit Chat finish refusal once while returning the unchanged successful completion (batch %s)', async batch => {
    const f = fixture('openai-chat-completions');
    const tool_calls = batch ? ['a', 'b'].map(id => ({
      id, type: 'function', function: { name: 'read', arguments: '{}' },
    })) : undefined;
    const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            { message: { content: 'unchanged refusal text', tool_calls }, finish_reason: 'content_filter' },
          ],
        }),
        { status: 200 },
      ),
    );
    const preflight = f.service.preflightPinnedContentPolicyRequest({
      inputId,
      agentName: 'planner',
      sessionId: session,
      systemPrompt: 'system',
      providerConversation: { sourceSessionId: session, messages: [] },
      tools: [],
      terminalToolNames: [],
      modelParams: { temperature: 0, maxTokens: 100 },
      capabilityRequest: {},
      routePass: { kind: 'pinned-content-policy-retry', candidate },
    });
    if (preflight.kind !== 'admitted') throw new Error('must admit');
    await expect(
      f.service.executePinnedContentPolicyRequest(preflight, { attemptIndex: 0 }, jest.fn()),
    ).resolves.toMatchObject({
      result: batch ? { kind: 'tool_calls', tool_calls } : { kind: 'message', content: 'unchanged refusal text' },
      chatFinishControl: 'policy_stop',
      provider_exchanges: [{ status: 'ok', finish_reason: 'content_filter' }],
    });
    expect(f.dumps()).toMatchObject([
      {
        observation: 'provider_refusal_finish_reason',
        failure_kind: 'content_filter',
        finish_reason: { value: 'content_filter' },
        provider_code: null,
        http_status: 200,
      },
    ]);
    expect(f.dumps()).toHaveLength(1);
    const submitted = String(fetch.mock.calls[0]![1]!.body);
    expect(f.dumps()[0]).toMatchObject({
      format_version: 7,
      privacy_policy: 'failed-provider-request-privacy-5',
      body_disposition: 'exact',
      reencoded: false,
      stored_body: submitted,
      raw_request_sha256: hash(submitted),
      stored_body_sha256: hash(submitted),
      raw_request_utf8_bytes: Buffer.byteLength(submitted),
      stored_body_utf8_bytes: Buffer.byteLength(submitted),
    });
  });

  it.each(['refusal', 'intermediate-fault', 'terminal-fault'] as const)('records Chat summary waits without reclassifying %s', async mode => {
    jest.useFakeTimers();
    const f = fixture('openai-chat-completions');
    const fetch = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('{}', { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        choices: [{
          message: { content: 'unchanged summary refusal' },
          finish_reason: 'content_filter',
        }],
      }), { status: 200 }));
    const input = buildSummaryRequestInput({
      candidate,
      sourceSessionId: session,
      instruction: 'Summarize supplied material',
      items: [{ label: '[kind=new_source]', role: 'user', content: 'synthetic summary material' }],
    });
    const capabilities = f.registry.getEffectiveCapabilities(candidate);
    const plan = buildCandidateRequest({
      candidate,
      capabilities,
      adapter: selectLlmProtocolAdapter(capabilities.transportProtocol),
      systemPrompt: input.systemPrompt,
      providerConversation: input.providerConversation,
      options: buildLlmOptions(
        input.agentName,
        [],
        [],
        { temperature: 0, max_tokens: 2000 },
        undefined,
        input.inputId,
        { projectRoot: f.root, sessionId: input.sessionId },
      ),
    });
    const admitted = admitSummaryRequest({
      serialization: {
        serializedRequest: plan.request.serializedBody,
        requestSha256: plan.request.requestHash,
        estimatedInputTokens: plan.request.estimatedWireInputTokens,
        imageCount: 0,
      },
      contextUtilizationFraction: 0.8,
      contextWindowTokens: 100_000,
      maxOutputTokens: 10_000,
    });
    if (admitted.kind !== 'admitted') throw new Error('must admit');
    const fault = new ProviderTurnFailure({
      failure_phase: 'pre_provider', provider_exchanges: [], candidate,
      originalFailure: new Error('summary evidence failure'),
    });
    const provider: SummarizerProviderPort = {
      candidate,
      contextWindowTokens: 100_000,
      maxOutputTokens: 10_000,
      materializeImage: async () => {
        throw new Error('no images');
      },
      serializeSummaryRequest: () => {
        throw new Error('already prepared');
      },
      completeTurn: (...args) => executeInternalSummaryTurn(f.service, ...args),
      projectProviderExchange: (...args) => {
        if (mode === (args[3].status === 'ok' ? 'terminal-fault' : 'intermediate-fault')) throw fault;
        f.service.projectProviderExchange(...args);
      },
    };
    const pending = invokeSummaryRequest({
      input, admitted, summarizerProvider: provider, signal: new AbortController().signal,
    }).catch(error => error);
    await jest.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(1);
    const entries = () => readProviderExchangeEntries(f.root, session).map(entry => entry.data);
    const intermediate = {
      session_id: input.sessionId, source_input_id: input.inputId, attempt_index: 0,
      payload: { status: 'error', terminal_conversation_output_id: null },
    };
    expect(entries()).toMatchObject(mode === 'intermediate-fault' ? [] : [intermediate]);
    await jest.advanceTimersByTimeAsync(30_000);
    const outcome = await pending;
    if (mode !== 'refusal') {
      expect(outcome.name).toBe('SummaryEvidencePublicationError');
      expect(outcome.cause).toBe(fault);
      expect(fetch).toHaveBeenCalledTimes(mode === 'intermediate-fault' ? 1 : 2);
      expect(entries()).toMatchObject(mode === 'intermediate-fault' ? [] : [intermediate]);
      return;
    }
    expect(outcome).toMatchObject({
      name: 'SummaryPolicyRefusalError',
      summaryInputId: input.inputId,
      cause: {
        failure: {
          kind: 'content_policy',
          message: 'Summary provider refused the compaction request.',
        },
      },
    });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(f.dumps()).toHaveLength(2);
    expect(f.dumps()[1]).toMatchObject({
      attempt_index: 1,
      purpose: 'internal-summary',
      source_session_id: session,
      input_id: input.inputId,
      provider_code: null,
      observation: 'provider_refusal_finish_reason',
      raw_request_sha256: hash(String(fetch.mock.calls[1]![1]!.body)),
    });
    expect(entries()).toMatchObject([intermediate, {
      attempt_index: 1,
      session_id: input.sessionId,
      source_input_id: input.inputId,
      payload: { status: 'ok', finish_reason: 'content_filter' },
    }]);
  });

  it.each(['stream cancellation', 'inactivity', 'classified then cancellation'] as const)(
    'handles %s without recapture or cancellation masking',
    async (mode) => {
      jest.useFakeTimers();
      const f = fixture('openai-chat-completions');
      const controller = new AbortController();
      let stream: ReturnType<typeof controlledResponse> | undefined;
      const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
        if (mode === 'classified then cancellation') return refusal();
        stream = controlledResponse(init!.signal!);
        return stream.response;
      });
      const preflight = f.service.preflightPinnedContentPolicyRequest({
        inputId,
        agentName: 'planner',
        sessionId: session,
        systemPrompt: 'system',
        providerConversation: { sourceSessionId: session, messages: [] },
        tools: [],
        terminalToolNames: [],
        modelParams: { temperature: 0, maxTokens: 100 },
        capabilityRequest: {},
        routePass: { kind: 'pinned-content-policy-retry', candidate },
      });
      if (preflight.kind !== 'admitted') throw new Error('must admit');
      if (mode === 'classified then cancellation') {
        const classify = preflight.plan.adapter.classifyHttpFailure;
        preflight.plan.adapter = {
          ...preflight.plan.adapter,
          classifyHttpFailure: (...args) => {
            const failure = classify(...args);
            controller.abort(new Error('stopped after classification'));
            return failure;
          },
        };
      }
      const pending = f.service
        .executePinnedContentPolicyRequest(preflight, { attemptIndex: 0 }, jest.fn(), controller.signal)
        .catch((error) => error);
      await jest.advanceTimersByTimeAsync(0);
      if (mode === 'stream cancellation') controller.abort(new Error('owner stopped'));
      if (mode === 'inactivity') await jest.advanceTimersByTimeAsync(120_000);
      const outcome = await pending;
      if (mode === 'inactivity') {
        expect(outcome.originalFailure.failure.kind).toBe('timeout');
        expect(f.dumps()).toMatchObject([
          { failure_kind: 'timeout', http_status: 200, provider_code: null },
        ]);
      } else expect(f.dumps()).toEqual([]);
      expect(fetch).toHaveBeenCalledTimes(1);
      stream?.close();
      expect(jest.getTimerCount()).toBe(0);
    },
  );
  it('retains ordinary diagnostic offsets across real context-recovery suspension and resume', async () => {
    const f = fixture('openai-chat-completions');
    const submitted: string[] = [];
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      submitted.push(String(init!.body));
      return submitted.length === 1 ? contextExhausted() : refusal();
    });
    const preparedCompaction = prepareCompaction(
      {
        context_utilization_fraction: 0.8,
        trigger_fraction: 0.8,
        tail_fraction: 0.25,
        snap: 'compact_straddler',
      },
      'system',
      [],
      8000,
      2000,
    );
    const message = (content: string) =>
      agentMessageSchema.parse({
        id: 'source',
        session_id: session,
        role: 'user',
        kind: 'text',
        content,
        context_policy: {
          kind: 'content',
          storage: 'durable',
          replacement: { kind: 'retain' },
          audience: 'primary_and_summarizer',
          evidence: { kind: 'none' },
          compactable: true,
        },
        round_id: 'r-pre-00000000000000000000000000000000',
        message_index: 0,
        block_index: 0,
        timestamp: '2026-10-09T00:00:00.000Z',
      });
    const request = {
      inputId,
      agentName: 'planner',
      sessionId: session,
      systemPrompt: 'system',
      providerConversation: {
        sourceSessionId: session,
        messages: [message('long context '.repeat(1000))],
      },
      tools: [],
      terminalToolNames: [],
      modelParams: { temperature: 0 },
      preparedCompaction,
      capabilityRequest: {},
      routePass: { kind: 'ordinary' as const, candidateChain: [candidate] },
    };
    const admission = f.service.preparePrimaryRequestAdmission(request);
    if (admission.kind !== 'admitted') throw new Error('must admit');
    const publish = jest.fn();
    const first = await f.service.executeAdmittedWithRecovery(admission, publish).catch((error) => error);
    expect(first).toBeInstanceOf(AdmittedProviderTurnFailure);
    expect(first.turnFailure.provider_exchanges).toMatchObject([{ attempt_index: 0, source_input_id: inputId }]);
    expect(first.suspension.nextAttemptIndex).toBe(1);
    expect(first.suspension.records[0].state.failure).toBe(first.turnFailure);
    const recovery = f.service.prepareAdmittedRecovery({
      suspension: first.suspension,
      request: {
        ...request,
        providerConversation: { sourceSessionId: session, messages: [message('compact summary')] },
      },
    });
    const failure = await f.service.resumeAdmittedExecution(recovery, publish).catch((error) => error);
    expect(recovery.nextAttemptIndex).toBe(1);
    expect(failure.provider_exchanges).toMatchObject([{ attempt_index: 1 }]);
    expect(publish).not.toHaveBeenCalled();
    expect(
      f.dumps().map((dump) => [dump.input_id, dump.attempt_index, dump.raw_request_sha256]),
    ).toEqual(submitted.map((body, index) => [inputId, index, hash(body)]));
    expect(submitted).toHaveLength(2);
  });
  it('captures the actual prepared Codex summary, not a reconstructed conversation or refusal marker', async () => {
    const submitted: string[] = [];
    const server = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      submitted.push(Buffer.concat(chunks).toString('utf8'));
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.end(await cyberFailure().text());
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const f = fixture(
      'openai-codex-backend',
      true,
      `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    );
    const candidate = f.candidate;
    const timestamp = '2026-10-09T00:00:00.000Z';
    const common = {
      session_id: session,
      round_id: 'r-assistant-00000000000000000000000000000000',
      message_index: 0,
      block_index: 0,
      timestamp,
    };
    const text = (id: string, role: 'user' | 'assistant' | 'system', content: string) =>
      agentMessageSchema.parse({
        ...common,
        id,
        role,
        kind: 'text',
        content,
        context_policy: {
          kind: 'content',
          storage: 'durable',
          replacement: { kind: 'retain' },
          audience: 'primary_and_summarizer',
          evidence: { kind: 'none' },
          compactable: true,
        },
      });
    const rows = [
      agentMessageSchema.parse({
        ...common,
        id: 'activation',
        role: 'system',
        kind: 'activity',
        context_policy: { kind: 'structural', behavior: 'activation_boundary' },
        content: JSON.stringify({
          event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' },
          agent_name: 'planner',
          card_id: 'project',
          input_id: inputId,
          timestamp,
        }),
      }),
      text('batch-one', 'user', 'First labeled batch'),
      text('batch-two', 'assistant', 'Second labeled batch'),
    ];
    const protectedMessage = agentMessageSchema.parse({
      ...text('retained-instruction', 'user', 'Protected instruction text'),
      context_policy: {
        kind: 'content',
        storage: 'durable',
        replacement: { kind: 'retain' },
        audience: 'primary_and_summarizer',
        evidence: { kind: 'none' },
        compactable: false,
        compaction_key: 'retained-instruction',
      },
    });
    let input!: Parameters<SummarizerProviderPort['completeTurn']>[0];
    let admitted!: Parameters<SummarizerProviderPort['completeTurn']>[1];
    const capabilities = f.registry.getEffectiveCapabilities(candidate);
    const provider: SummarizerProviderPort = {
      candidate,
      contextWindowTokens: 100_000,
      maxOutputTokens: 10_000,
      materializeImage: async () => {
        throw new Error('no images');
      },
      serializeSummaryRequest: (value) => {
        const plan = buildCandidateRequest({
          candidate,
          capabilities,
          adapter: selectLlmProtocolAdapter(capabilities.transportProtocol),
          systemPrompt: value.systemPrompt,
          providerConversation: value.providerConversation,
          options: buildLlmOptions(
            value.agentName,
            [],
            [],
            { temperature: 0, max_tokens: 2000 },
            undefined,
            value.inputId,
            { projectRoot: f.root, sessionId: value.sessionId },
          ),
        });
        return {
          serializedRequest: plan.request.serializedBody,
          requestSha256: plan.request.requestHash,
          estimatedInputTokens: plan.request.estimatedWireInputTokens,
          imageCount: plan.request.imageCount,
        };
      },
      completeTurn: (value, packed, publish, signal, observeWait) => {
        input = value;
        admitted = packed;
        return executeInternalSummaryTurn(f.service, value, packed, publish, signal, observeWait);
      },
      projectProviderExchange: (...args) => f.service.projectProviderExchange(...args),
    };
    const accumulator = createSequentialRefineAccumulator({
      conversation: validateConversation(session, rows),
      inheritedHistory: {
        summaryText: 'Inherited summary text',
        protectedPrompts: [],
        requiredModelFacts: { latestRecovery: null, latestContentPolicyRefusal: null, latestRecordObservations: [] },
      },
      preparedBlocks: [
        {
          id: 'prepared.orientation',
          role: 'system',
          content: 'Prepared context text',
          storage: 'activation_local',
          replacement: {
            kind: 'latest_snapshot',
            key: 'prepared.orientation',
            contentSha256: hash('Prepared context text'),
          },
          audience: 'primary_and_summarizer',
          evidence: { kind: 'none' },
        },
      ],
      protectedPrompts: [{ source: { segmentVersion: 1, rowIndex: 1 }, message: protectedMessage }],
      summarizerProvider: provider,
      budget: { contextUtilizationFraction: 0.8 },
      signal: new AbortController().signal,
      progress: noCompactionProgress,
    });
    await expect(accumulator.materializeThrough(rows.length)).rejects.toMatchObject({
      name: 'SummaryPolicyRefusalError',
      cause: { failure: { kind: 'content_policy' } },
    });
    expect(submitted).toEqual([admitted.serializedRequest]);
    const [dump] = f.dumps();
    expect(f.dumps()).toHaveLength(1);
    const body = JSON.parse(submitted[0]!);
    delete body.prompt_cache_key;
    const projectedBody = JSON.stringify(body);
    expect(dump).toMatchObject({
      source_session_id: session,
      invocation_session_id: internalCompactionSummarySessionId(session),
      input_id: input.inputId,
      purpose: 'internal-summary',
      attempt_index: 0,
      http_status: 200,
      embedded_status: 403,
      provider_code: { value: 'cyber_policy' },
      raw_request_sha256: hash(submitted[0]!),
      body_disposition: 'redacted',
      stored_body: projectedBody,
      stored_body_sha256: hash(projectedBody),
    });
    expect(body.instructions).toBe(SUMMARY_REFINE_INSTRUCTION);
    expect(body.tools).toBeUndefined();
    const material = body.input.map((item: { content: string | { text: string }[] }) =>
      typeof item.content === 'string'
        ? item.content
        : item.content.map((part) => part.text).join(''),
    );
    expect(material).toEqual(input.providerConversation.messages.map((message) => message.content));
    const all = material.join('\n');
    for (const value of [
      '[kind=prepared_context source=prepared.orientation]',
      'Prepared context text',
      '[kind=protected_instruction source=1:1:retained-instruction]',
      'Protected instruction text',
      'Inherited summary text',
      'First labeled batch',
      'Second labeled batch',
    ])
      expect(all).toContain(value);
    expect(all.indexOf('First labeled batch')).toBeLessThan(all.indexOf('Second labeled batch'));
    expect(
      material.every((value: string, index: number) =>
        value.startsWith(`[order ${index + 1}/${material.length}] `),
      ),
    ).toBe(true);
    expect(readProviderExchangeEntries(f.root, session).map((entry) => entry.data)).toMatchObject([
      { source_input_id: input.inputId, attempt_index: 0 },
    ]);
  });

  it.each([false, true])(
    'correlates incremental pinned indexes after transient=%s and preserves disabled call counts',
    async (transient) => {
      const counts: number[] = [];
      const bodies: string[][] = [];
      for (const enabled of [false, true]) {
        if (transient) jest.useFakeTimers();
        const f = fixture('openai-chat-completions', enabled);
        const submitted: string[] = [];
        bodies.push(submitted);
        const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
          submitted.push(String(init!.body));
          return transient && submitted.length === 1
            ? new Response('{"error":{"message":"try again"}}', { status: 503 })
            : refusal();
        });
        appendConversationBatch({ projectRoot: f.root }, [
          agentMessageSchema.parse({
            id: 'activation',
            session_id: session,
            role: 'system',
            kind: 'activity',
            content: JSON.stringify({
              event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' },
              agent_name: 'planner',
              card_id: 'project',
              input_id: inputId,
              timestamp: '2026-10-09T00:00:00.000Z',
            }),
            context_policy: { kind: 'structural', behavior: 'activation_boundary' },
            round_id: 'r-pre-00000000000000000000000000000000',
            message_index: 0,
            block_index: 0,
            timestamp: '2026-10-09T00:00:00.000Z',
          }),
        ]);
        const preparedCompaction = prepareCompaction(
          {
            context_utilization_fraction: 0.8,
            trigger_fraction: 0.8,
            tail_fraction: 0.25,
            snap: 'compact_straddler',
          },
          'system',
          [],
          8000,
          2000,
        );
        const actor = new ConversationLLMActor({
          provider: createInvocationServiceProvider(f.service, f.root),
          conversations: { projectRoot: f.root },
          compactor: testCompactor,
          summarizerProvider: unusedSummarizerProvider,
          fatalPort: testApplicationFatalPort,
          agentId: session,
          purpose: { kind: 'autonomous-card', cardId: 'project' },
          gate: new RuntimeGate(),
        });
        const pending = actor.turn(
          {
            inputId,
            agentId: session,
            agentName: 'planner',
            sessionId: session,
            systemPrompt: 'system',
            providerConversation: { sourceSessionId: session, messages: [] },
            tools: [],
            compiledToolContracts: [],
            terminalToolNames: [],
            modelParams: { temperature: 0 },
            preparedCompaction,
            preparedContext: buildPreparedInvocationContext({
              instructionText: 'system',
              terminalToolNames: [],
              compiledTools: [],
              stableBlocks: [],
              preparedCompaction,
            }),
            capabilityRequest: {},
            routePass: { kind: 'ordinary', candidateChain: [candidate] },
          },
          undefined,
          () => {},
        );
        if (transient) {
          await jest.advanceTimersByTimeAsync(0);
          expect(readProviderExchangeEntries(f.root, session).map(entry => entry.data)).toMatchObject([
            { source_input_id: inputId, attempt_index: 0, payload: { terminal_conversation_output_id: null } },
          ]);
          await jest.advanceTimersByTimeAsync(30_000);
        }
        await expect(pending).resolves.toMatchObject({
          type: 'blocked',
          result: { kind: 'content-policy-refusal' },
        });
        const entries = readProviderExchangeEntries(f.root, session).map((entry) => entry.data);
        expect(entries.map((entry) => entry.attempt_index)).toEqual(transient ? [0, 1, 2] : [0, 1]);
        const marker = readConversation(f.root, session).physicalRows.find(row => row.kind === 'content_policy_refusal');
        expect(marker).toBeDefined();
        expect(entries.map(entry => entry.payload)).toMatchObject(entries.map((_, index) => ({
          source_input_id: inputId, status: 'error',
          terminal_conversation_output_id: index === entries.length - 1 ? marker!.id : null,
        })));
        if (enabled) {
          expect(
            f.dumps().map((dump) => [dump.source_session_id, dump.input_id, dump.attempt_index]),
          ).toEqual(entries.map((entry) => [session, entry.source_input_id, entry.attempt_index]));
          expect(f.dumps().map((dump) => dump.raw_request_sha256)).toEqual(submitted.map(hash));
        } else {
          expect(f.dumps()).toEqual([]);
          expect(existsSync(join(f.root, '.saivage/diagnostics'))).toBe(false);
        }
        counts.push(fetch.mock.calls.length);
        fetch.mockRestore();
        jest.useRealTimers();
      }
      expect(counts).toEqual(transient ? [3, 3] : [2, 2]);
      // Provider session affinity is deliberately fresh per owner; all model content/routing stays identical.
      expect(bodies[0]!.map((body) => JSON.parse(body))).toEqual(
        bodies[1]!.map((body) => JSON.parse(body)),
      );
    },
  );

  it('does not capture success, rejected pinned preflight, or pre-transport cancellation', async () => {
    const capture = jest.spyOn(FailedProviderRequestDiagnostics.prototype, 'capture');
    const f = fixture('openai-chat-completions');
    const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(chatSuccess('ok'));
    const request = {
      inputId,
      agentName: 'planner',
      sessionId: session,
      systemPrompt: 'system',
      providerConversation: { sourceSessionId: session, messages: [] },
      tools: [],
      terminalToolNames: [],
      modelParams: { temperature: 0, maxTokens: 100 },
      capabilityRequest: {},
      routePass: { kind: 'ordinary' as const, candidateChain: [candidate] },
    };
    const admission = f.service.preparePrimaryRequestAdmission(request);
    if (admission.kind !== 'admitted') throw new Error('must admit');
    await f.service.executeAdmittedWithRecovery(admission, jest.fn());
    expect(
      f.service.preflightPinnedContentPolicyRequest({
        ...request,
        systemPrompt: 'x'.repeat(500_000),
        routePass: { kind: 'pinned-content-policy-retry', candidate },
      }).kind,
    ).toBe('rejected');
    const abort = new AbortController();
    abort.abort(new Error('stopped'));
    await expect(
      f.service.executeAdmittedWithRecovery(admission, jest.fn(), abort.signal),
    ).rejects.toBeDefined();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(f.dumps()).toEqual([]);
    expect(capture).not.toHaveBeenCalled();
  });
});
