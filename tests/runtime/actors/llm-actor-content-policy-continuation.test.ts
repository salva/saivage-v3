import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InvocationService } from '../../../src/agents/invocation-service.js';
import { MemoryCandidateAvailability } from '../../../src/agents/candidate-availability.js';
import { createInvocationServiceProvider } from '../../../src/application/invocation-service-provider.js';
import { LlmRequestError, NO_FRESHNESS_EFFECTS, ProviderTurnFailure, PublicationOutcomeUnknownError, type ApplicationFatalPort } from '../../../src/contracts/index.js';
import { AgentOperatorReadModelService } from '../../../src/application/read-models/agent-operator-read-model.js';
import { toolSucceeded } from '../../../src/contracts/tool-result.js';
import { chatCall, chatChoice, chatTurnHttp } from '../../helpers/chat-turn-http.js';
import {
  ConversationLLMActor,
  type LlmTerminalHandoff,
} from '../../../src/runtime/actors/llm-actor.js';
import { compact, prepareCompaction, shouldCompact } from '../../../src/runtime/actors/compaction/compactor.js';
import {
  buildPreparedInvocationContext,
  compileInvocationToolContract,
} from '../../../src/runtime/actors/context/context-blocks.js';
import type { PreparedLlmInvocationInput } from '../../../src/runtime/actors/llm-invocation.js';
import { RuntimeGate } from '../../../src/runtime/runtime-gate.js';
import {
  appendConversationBatch,
  readConversation,
} from '../../../src/persistence/conversation-file.js';
import { readProviderExchangeEntries } from '../../../src/persistence/provider-exchange-log.js';
import { providerConversationProjection } from '../../../src/runtime/actors/conversation-session.js';
import {
  agentMessageSchema,
  CONTENT_POLICY_RETRY_TEXT,
  CONTENT_POLICY_REFUSAL_BLOCKED_SUMMARY,
  contentPolicyEvidenceUrl,
  contentPolicyRefusalProjectionText,
  parseCanonicalContentPolicyRefusal,
  canonicalJson,
  sha256Hex,
} from '../../../src/schemas/index.js';
import {
  executedNoneSettlement,
  OPERATIONAL_RESULT_POLICY_TEMPLATE,
  syntheticToolSettlement,
} from '../../../src/tools/invocation.js';
import { CardService, initProjectTree, TEST_WORKFLOWS } from '../../helpers/canonical-project.js';
import { bootstrapContextSupplier } from '../../../src/runtime/records/bootstrap-context.js';
import {
  chatSuccess,
  invocationProviderRegistry,
} from '../../helpers/invocation-provider-fixture.js';
import { makeCodexJwt, testCompactor, unusedSummarizerProvider } from '../../helpers/llm-test-helpers.js';
import { testApplicationFatalPort } from '../../helpers/test-application-fatal-port.js';
import { capturedHttp } from '../../helpers/http-lifecycle.js';
import { publishProjectBroadcast } from '../../../src/persistence/project-notices.js';
import { deterministicSummarySerialization } from '../../helpers/summary-serialization.js';

const FIRST = { provider: 'first', account: null, model: 'm1' } as const;
const SECOND = { provider: 'second', account: null, model: 'm2' } as const;
const CHAIN = [FIRST, SECOND];
const roots: string[] = [];
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true });
});

function refusal(message = 'content policy refusal'): Response {
  return new Response(JSON.stringify({ error: { code: 'content_filter', message } }), {
    status: 400,
    headers: { 'content-type': 'application/json' },
  });
}
function toolResponse(): Response {
  return new Response(
    JSON.stringify({
      choices: [
        {
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [
              { id: 'probe-call', type: 'function', function: { name: 'probe', arguments: '{}' } },
            ],
          },
          finish_reason: 'tool_calls',
        },
      ],
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}
type WireRequest = {
  tools?: unknown[];
  messages: Array<{
    role: string;
    content: string | null;
    tool_call_id?: string;
    tool_calls?: unknown[];
  }>;
};
function fixture(
  responses: Array<() => Response | Promise<Response>>,
  terminalTool = false,
  contextWindowTokens = 100_000,
  fatalPort: ApplicationFatalPort = testApplicationFatalPort,
  transport: {
    apiKey?: string;
    baseUrl?: string;
    protocol?: 'openai-chat-completions' | 'openai-responses' | 'openai-codex-backend';
    dispatch?: typeof fetch;
    acceptsProbeValue?: boolean;
    childControl?: boolean;
  } = {},
) {
  const root = mkdtempSync(join(tmpdir(), 'llm-content-policy-continuation-'));
  roots.push(root);
  initProjectTree(root);
  const sessionId = 'agent:planner:project' as const;
  const inputId = '00000000-0000-4000-8000-000000000001';
  const timestamp = '2026-10-12T00:00:00.000Z';
  const candidate = transport.protocol === 'openai-codex-backend'
    ? { ...FIRST, provider: 'openai-codex' }
    : FIRST;
  const chain = candidate === FIRST ? CHAIN : [candidate, SECOND];
  appendConversationBatch({ projectRoot: root }, [
    agentMessageSchema.parse({
      id: 'activation',
      session_id: sessionId,
      role: 'system',
      kind: 'activity',
      content: JSON.stringify({
        event: 'activation_open',
        instructions: {
          kind: 'prepared',
          activation_id: inputId, caller: { kind: 'root' },
          card: { cardId: 'project', cardType: 'project', title: 'Synthetic project' }, parent_direction: null,
          role_text: 'system',
          node: { node_id: 'synthetic-probe', text: 'bounded synthetic probe instructions' },
        },
        agent_name: 'planner',
        card_id: 'project',
        input_id: inputId,
        timestamp,
      }),
      context_policy: { kind: 'structural', behavior: 'activation_boundary' },
      round_id: 'r-pre-00000000000000000000000000000000',
      message_index: 0,
      block_index: 0,
      timestamp,
    }),
  ]);
  const contract = compileInvocationToolContract(
    {
      type: 'function',
      function: {
        name: 'probe',
        description: 'bounded synthetic probe',
        parameters: {
          type: 'object',
          properties: transport.acceptsProbeValue ? { value: { type: 'string' } } : {},
          additionalProperties: false,
        },
      },
    },
    OPERATIONAL_RESULT_POLICY_TEMPLATE,
  );
  const contracts = transport.childControl
    ? ['activate_card', 'restart_child_conversation'].map(name => compileInvocationToolContract({
        type: 'function', function: { name, description: name, parameters: {
          type: 'object', properties: { card_id: { type: 'string' }, instructions: { type: 'string' } }, additionalProperties: false,
        } },
      }, OPERATIONAL_RESULT_POLICY_TEMPLATE))
    : [contract];
  const tools = contracts.map(item => item.providerDefinition);
  const terminalToolNames = terminalTool ? ['probe'] : [];
  const preparedCompaction = prepareCompaction(
    {
      context_utilization_fraction: 0.8,
      trigger_fraction: 0.8,
      tail_fraction: transport.childControl ? 0 : 0.25,
      snap: 'compact_straddler',
    },
    'system',
    tools,
    contextWindowTokens,
    100,
  );
  const input: PreparedLlmInvocationInput = {
    inputId,
    agentId: sessionId,
    agentName: 'planner',
    sessionId,
    systemPrompt: 'system',
    providerConversation: { sourceSessionId: sessionId, messages: [] },
    tools,
    compiledToolContracts: contracts,
    terminalToolNames,
    modelParams: { temperature: 0 },
    preparedCompaction,
    preparedContext: buildPreparedInvocationContext({
      instructionText: 'system',
      terminalToolNames,
      compiledTools: contracts,
      stableBlocks: [],
      preparedCompaction,
    }),
    capabilityRequest: { requiresTools: true },
    routePass: { kind: 'ordinary', candidateChain: chain },
  };
  const availability = new MemoryCandidateAvailability();
  const http = capturedHttp();
  const apiKey = transport.apiKey ?? 'synthetic-test-key';
  const baseUrl = transport.baseUrl ?? 'https://first.example.test';
  const service = new InvocationService({
    projectRoot: root,
    registry: invocationProviderRegistry(chain, {
      [candidate.provider]: { contextWindowTokens, transportProtocol: transport.protocol ?? 'openai-chat-completions' },
      second: { contextWindowTokens },
    }, { [candidate.provider]: apiKey }, { [candidate.provider]: baseUrl }),
    candidateAvailability: availability,
    freshness: NO_FRESHNESS_EFFECTS,
    outboundHttp: http.sink,
  });
  const admission = jest.spyOn(service, 'preparePrimaryRequestAdmission');
  const pinned = jest.spyOn(service, 'preflightPinnedContentPolicyRequest');
  const projection = jest.spyOn(service, 'projectProviderExchange');
  const actor = new ConversationLLMActor({
    purpose: { kind: 'autonomous-card', cardId: 'project' },
    gate: new RuntimeGate(),
    agentId: sessionId,
    provider: createInvocationServiceProvider(service, root),
    conversations: { projectRoot: root },
    compactor: transport.childControl ? { shouldCompact: input => !!input.directRefusalReceipt, compact } : testCompactor,
    summarizerProvider: transport.childControl ? {
      ...unusedSummarizerProvider, serializeSummaryRequest: deterministicSummarySerialization,
      completeTurn: async () => ({ result: { kind: 'message', content: 'neutral summary' }, chatFinishControl: 'absent', provider_exchanges: [] }),
    } : unusedSummarizerProvider,
    fatalPort,
  });
  const requests: WireRequest[] = [];
  const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    if (transport.dispatch) return transport.dispatch(url, init);
    expect(new URL(String(url)).hostname).toBe('first.example.test');
    const respond = responses[requests.length];
    if (!respond) throw new Error('Unexpected synthetic provider transport.');
    requests.push(JSON.parse(String(init?.body)) as WireRequest);
    return respond();
  });
  const handoff = jest.fn<LlmTerminalHandoff>();
  const rows = () => readConversation(root, sessionId).sourceRows;
  const reopen = () => new AgentOperatorReadModelService(root, TEST_WORKFLOWS, () => new Map());
  return {
    root,
    input,
    actor,
    service,
    availability,
    admission,
    pinned,
    projection,
    requests,
    fetch,
    http: http.records,
    reopen,
    handoff,
    rows,
  };
}

it('serializes the covered direct refusal exactly once through pinned retry but not later repair', async () => {
  const session_id = 'agent:design-reviewer:card-a';
  const marker_id = 'direct-retry-marker';
  const data = { card_id: 'card-a', outcome: 'blocked', result: {
    kind: 'content-policy-refusal', session_id, marker_id, summary: CONTENT_POLICY_REFUSAL_BLOCKED_SUMMARY,
    evidence_url: contentPolicyEvidenceUrl(session_id, marker_id),
  } };
  const args = JSON.stringify({ card_id: data.card_id, instructions: 'earlier direction '.repeat(400) });
  const f = fixture([
    () => Response.json(chatChoice('tool_calls', [chatCall('activation', 'activate_card', args)])),
    () => refusal(), () => chatSuccess('pinned result'), () => chatSuccess('corrected result'),
  ], false, 100_000, testApplicationFatalPort, { childControl: true });
  const turn = await f.actor.turn(f.input, undefined, f.handoff);
  if (turn.type !== 'tool_turn') throw new Error('Expected activation');
  await f.actor.appendToolWave([{ slot: turn.slots[0]!, settlement: executedNoneSettlement(toolSucceeded(data)) }]);
  expect(f.requests).toHaveLength(3);
  for (const request of f.requests.slice(1)) {
    const items = request.messages.filter(item => item.content?.includes(marker_id));
    expect(items).toHaveLength(1);
    expect(items[0]!.role).toBe('user');
    expect(JSON.parse(items[0]!.content!.split('\n')[1]!)).toEqual({ success: true, data });
    expect(request.messages.some(item => item.role === 'tool')).toBe(false);
  }
  await f.actor.continueAfterPlainText([{ role: 'user', content: 'Correct the result.' }], undefined, f.handoff);
  expect(JSON.stringify(f.requests[3])).not.toContain(marker_id);
  expect(JSON.stringify(f.rows())).not.toContain(marker_id);
});

it('freezes current bootstrap through real pinned admission and exact serialized retry, then refreshes on correction', async () => {
  let store!: CardService;
  const f = fixture([
    () => {
      publishProjectBroadcast(f.root, 'ARRIVED DURING REFUSAL');
      store.acceptRecord('project', 'brief.md', 'NEW B DURING REFUSAL', { kind: 'agent', agent: 'analyst' });
      store.acceptRecord('project', 'status.md', 'FRESH STATUS', { kind: 'agent', agent: 'planner' });
      return refusal();
    },
    () => chatSuccess('pinned result'),
    () => chatSuccess('corrected result'),
  ]);
  store = new CardService(f.root);
  publishProjectBroadcast(f.root, 'ORIGINAL NOTICE');
  store.acceptRecord('project', 'brief.md', 'CAPTURED A', { kind: 'agent', agent: 'analyst' });
  store.acceptRecord('project', 'status.md', 'FROZEN STATUS', { kind: 'agent', agent: 'planner' });
  const node = TEST_WORKFLOWS.cardTypes.get('project')!.states.get('node:plan')!;
  if (node.kind !== 'node') throw new Error('Missing plan');
  const supplier = jest.fn(bootstrapContextSupplier(store, store.read('project')!, node));
  const read = jest.spyOn(store, 'readRecordCurrent');
  try {
    await expect(f.actor.turn(f.input, undefined, f.handoff, supplier)).resolves.toMatchObject({ type: 'result' });
    expect(supplier).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(2);
    const pinned = f.handoff.mock.calls[0]![0].input.preparedContext!;
    expect(pinned.recordProjections[0]!.accepted!.preparedValue).toBe('"FROZEN STATUS"');
    for (const request of f.requests) {
      expect(request.messages).toContainEqual({ role: 'user', content: pinned.noticeBlock!.content });
      expect(pinned.noticeBlock!.content).toContain('ORIGINAL NOTICE');
      expect(JSON.stringify(request)).not.toContain('ARRIVED DURING REFUSAL');
      expect(JSON.stringify(request).includes('FROZEN STATUS')).toBe(true);
      expect(JSON.stringify(request).includes('FRESH STATUS')).toBe(false);
      expect(JSON.stringify(request)).toContain('CAPTURED A');
      expect(JSON.stringify(request)).not.toContain('NEW B DURING REFUSAL');
    }
    await f.actor.continueAfterPlainText([{ role: 'user', content: 'Correct the result.' }], undefined, f.handoff);
    expect(supplier).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenCalledTimes(4);
    expect(f.handoff.mock.calls[1]![0].input.preparedContext!.recordProjections[0]!.accepted!.preparedValue).toBe('"FRESH STATUS"');
    expect(JSON.stringify(f.requests[2]).includes('FRESH STATUS')).toBe(true);
    expect(JSON.stringify(f.requests[2])).toContain('NEW B DURING REFUSAL');
    expect(JSON.stringify(f.requests[2])).toContain('ARRIVED DURING REFUSAL');
    expect(JSON.stringify(f.requests[2])).not.toContain('ORIGINAL NOTICE');
    expect(f.rows().filter(row => row.kind === 'record_observation')).toHaveLength(2);
  } finally {
    f.actor.suppressContinuation(new Error('test complete'));
    await f.actor.join();
  }
});

it('sends prepared context and canonical repair/tool results through real admission with retained commitments', async () => {
  const f = fixture([() => chatSuccess('needs repair'), toolResponse, () => chatSuccess('done')]);
  const stableBlocks = [
    ['card-activation:project', 'CARD ORIENTATION: Synthetic project'],
    ['node-activation:project:synthetic-probe', 'Current workflow node: synthetic-probe'],
    ['parent-direction:activation', 'Parent activation direction: inspect the accepted brief'],
  ].map(([id, content]) => Object.freeze({
    id: id!, content: content!, role: 'system' as const, storage: 'activation_local' as const,
    replacement: { kind: 'retain' as const }, audience: 'primary_and_summarizer' as const,
    evidence: { kind: 'none' as const },
  }));
  const input = { ...f.input, preparedContext: buildPreparedInvocationContext({
    instructionText: f.input.systemPrompt, terminalToolNames: f.input.terminalToolNames,
    compiledTools: f.input.compiledToolContracts, stableBlocks, preparedCompaction: f.input.preparedCompaction,
  }) };
  const store = new CardService(f.root);
  store.acceptRecord('project', 'brief.md', 'ACCEPTED RECORD FOR REAL COMPOSITION', { kind: 'agent', agent: 'analyst' });
  const supplier = bootstrapContextSupplier(store, store.read('project')!, { nodeId: 'synthetic-probe', recordPrompts: [] });
  const actor = new ConversationLLMActor({
    purpose: { kind: 'autonomous-card', cardId: 'project' }, gate: new RuntimeGate(), agentId: input.sessionId,
    provider: createInvocationServiceProvider(f.service, f.root), conversations: { projectRoot: f.root },
    compactor: { compact, shouldCompact }, summarizerProvider: unusedSummarizerProvider,
    fatalPort: testApplicationFatalPort,
  });
  try {
    await expect(actor.turn(input, undefined, f.handoff, supplier)).resolves.toMatchObject({ type: 'result' });
    const tool = await actor.continueAfterPlainText([{ role: 'user', content: 'CONFIGURED REAL REPAIR' }], undefined, f.handoff);
    if (tool.type !== 'tool_turn') throw new Error('Expected probe call after repair.');
    const settled = await actor.appendToolWave([{slot:tool.slots[0]!,settlement:executedNoneSettlement(toolSucceeded({ probe: 'KNOWN SETTLED FACT' }))}]);
    expect(settled).toMatchObject({ outcome: { type: 'result' }, settled: [{
      providerResult: { success: true, data: { probe: 'KNOWN SETTLED FACT' } },
      callPolicySha256: input.compiledToolContracts[0]!.resultPolicyTemplateSha256,
    }] });
    expect(sha256Hex(settled.settled[0]!.settledResultBytes)).toBe(settled.settled[0]!.resultContentSha256);
    expect(f.admission).toHaveBeenCalledTimes(3);
    for (const [index, call] of f.admission.mock.calls.entries()) {
      const admission = f.admission.mock.results[index]!.value as ReturnType<InvocationService['preparePrimaryRequestAdmission']>;
      if (admission.kind !== 'admitted') throw new Error('Expected real admission.');
      const verdict = admission.candidates[0];
      if (verdict?.kind !== 'admitted') throw new Error('Expected admitted candidate.');
      const bytes = String(f.fetch.mock.calls[index]![1]!.body);
      expect(bytes).toBe(verdict.plan.request.serializedBody);
      expect(sha256Hex(bytes)).toBe(verdict.plan.request.requestHash);
      expect(admission.bindings.toolsSha256).toBe(sha256Hex(canonicalJson(input.tools)));
      expect(admission.bindings.terminalToolNamesSha256).toBe(sha256Hex(canonicalJson(input.terminalToolNames)));
      expect(admission.bindings.preparedCompactionSha256).toBe(sha256Hex(canonicalJson(input.preparedCompaction)));
      expect(call[0].tools).toBe(input.tools);
      const body = f.requests[index]!;
      expect(body.tools).toEqual(input.tools);
      const contents = body.messages.map((message) => message.content);
      const stablePositions = stableBlocks.map((block) => contents.indexOf(block.content));
      expect(stablePositions).toEqual([...stablePositions].sort((a, b) => a - b));
      for (const block of stableBlocks)
        expect(contents.filter((content) => content === block.content)).toHaveLength(1);
      expect(contents.findIndex((content) => content?.includes('ACCEPTED RECORD FOR REAL COMPOSITION'))).toBeGreaterThan(stablePositions[2]!);
      expect(bytes).not.toContain('resultPolicyTemplate');
      expect(bytes).not.toContain('settledAudience');
      expect(bytes).not.toContain('evidenceMode');
      for (const block of stableBlocks) expect(bytes).toContain(block.content);
      expect(bytes).toContain('ACCEPTED RECORD FOR REAL COMPOSITION');
    }
    expect(JSON.stringify(f.requests[1])).toContain('CONFIGURED REAL REPAIR');
    expect(f.requests[2]!.messages).toEqual(expect.arrayContaining([
      expect.objectContaining({ role: 'tool', tool_call_id: 'probe-call', content: expect.stringContaining('KNOWN SETTLED FACT') }),
      expect.objectContaining({ role: 'assistant', tool_calls: expect.any(Array) }),
      expect.objectContaining({ content: 'CONFIGURED REAL REPAIR' }),
    ]));
    expect(f.rows().filter(row => row.kind === 'model_repair')).toHaveLength(1);
    expect(f.rows().filter(row => row.kind === 'tool_call')).toHaveLength(1);
    expect(f.rows().filter(row => row.kind === 'tool_result')).toHaveLength(1);
    expect(f.rows().filter(row => row.kind === 'tool_result')[0]!.content).toContain('KNOWN SETTLED FACT');
  } finally {
    actor.suppressContinuation(new Error('test complete'));
    await actor.join();
  }
});

function expectFreshOrdinary(f: ReturnType<typeof fixture>) {
  expect(f.admission).toHaveBeenCalledTimes(2);
  const next = f.admission.mock.calls[1]![0];
  expect(next.routePass).toEqual({ kind: 'ordinary', candidateChain: CHAIN });
  expect(next.inputId).not.toBe(f.input.inputId);
  expect(next.inputId).toMatch(/^[0-9a-f-]{36}$/);
  expect(next.preparedCompaction).toBe(f.input.preparedCompaction);
  expect(next.tools).toBe(f.input.tools);
  expect(next.modelParams).toBe(f.input.modelParams);
  expect(next.capabilityRequest).toBe(f.input.capabilityRequest);
  expect(next.providerConversation.sourceSessionId).toBe(f.input.sessionId);
  expect(next.providerConversation.messages).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: 'synthetic_context',
        origin: 'retry_notice',
        content: CONTENT_POLICY_RETRY_TEXT,
      }),
    ]),
  );
  expect(f.pinned.mock.calls[0]![0]).toMatchObject({
    inputId: f.input.inputId,
    routePass: { kind: 'pinned-content-policy-retry', candidate: FIRST },
  });
  expect(f.projection.mock.calls.map(call => call[3])).toMatchObject([
    { source_input_id: f.input.inputId, attempt_index: 0, status: 'error' },
    { source_input_id: f.input.inputId, attempt_index: 1, status: 'ok' },
    { source_input_id: next.inputId, attempt_index: 0, status: 'ok' },
  ]);
  expect(f.projection.mock.invocationCallOrder[0]).toBeLessThan(f.pinned.mock.invocationCallOrder[0]!);
  expect(f.fetch).toHaveBeenCalledTimes(3);
  expect(f.rows().filter((row) => row.kind === 'content_policy_retry')).toHaveLength(1);
  expect(f.rows().filter((row) => row.kind === 'content_policy_refusal')).toHaveLength(0);
  return next;
}

describe('content-policy successful pin continuation ownership', () => {
  it('does not claim completion or enter the pin after disposal during intermediate publication', async () => {
    const f = fixture([() => refusal()]);
    const reason = new Error('disposed during intermediate publication');
    let disposition: ReturnType<typeof f.actor.dispose> | undefined;
    f.projection.mockImplementation((...args) => {
      InvocationService.prototype.projectProviderExchange.call(f.service, ...args);
      disposition = f.actor.dispose(reason);
    });
    await expect(f.actor.turn(f.input, undefined, f.handoff)).rejects.toBe(reason);
    await new Promise<void>(resolve => setImmediate(resolve));
    await expect(f.actor.join()).resolves.toEqual({ status: 'joined' });
    expect(disposition).toBe('revoked_before_owned_completion');
    expect(f.pinned).not.toHaveBeenCalled();
    expect(f.handoff).not.toHaveBeenCalled();
    expect(f.rows().some(row => row.kind === 'content_policy_retry' || row.kind === 'model_issue')).toBe(false);
    expect(readProviderExchangeEntries(f.root, f.input.sessionId)).toMatchObject([
      { data: { attempt_index: 0, payload: { status: 'error', terminal_conversation_output_id: null } } },
    ]);
  });

  it.each([false, true])('post-overload actor evidence publication retains exact error identity (unknown=%s) and never resends', async unknown => {
    jest.useFakeTimers();
    const failure = unknown ? new PublicationOutcomeUnknownError(new Error('synthetic uncertainty')) : new Error('ordinary evidence publication failure');
    const delivered = new Error('test fatal boundary reached');
    const fatal = jest.fn((_error: PublicationOutcomeUnknownError): never => { throw delivered; });
    const f = fixture([() => refusal(), () => new Response(JSON.stringify({ error: { code: 'overloaded' } }), { status: 503 }), () => chatSuccess('known output')], false, 100_000, { publicationOutcomeUnknown: fatal });
    f.projection.mockImplementation((owner, purpose, id, attempt, context) => {
      if (attempt.status === 'ok') throw failure;
      InvocationService.prototype.projectProviderExchange.call(f.service, owner, purpose, id, attempt, context);
    });
    const pending = f.actor.turn(f.input, undefined, f.handoff).catch(error => error);
    await jest.advanceTimersByTimeAsync(30_000);
    expect(await pending).toBe(unknown ? delivered : failure);
    expect(f.fetch).toHaveBeenCalledTimes(3);
    expect(f.projection).toHaveBeenCalledTimes(3);
    expect(f.handoff).not.toHaveBeenCalled();
    expect(fatal).toHaveBeenCalledTimes(unknown ? 1 : 0);
    if (unknown) {
      expect(fatal).toHaveBeenCalledWith(failure);
      return;
    }
    expect(readProviderExchangeEntries(f.root, f.input.sessionId).map(entry => entry.data)).toMatchObject([
      { attempt_index: 0, payload: { terminal_conversation_output_id: null } },
      { attempt_index: 1, payload: { terminal_conversation_output_id: null } },
    ]);
    await jest.advanceTimersByTimeAsync(7_200_000);
    expect(f.fetch).toHaveBeenCalledTimes(3);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('retries a real admitted pin through overload then retries fresh ordinary tool continuation without replay', async () => {
    jest.useFakeTimers();
    let store!: CardService;
    let changedDuringPin = false;
    let changedDuringContinuation = false;
    const overload = () => {
      if (!changedDuringPin) {
        store.acceptRecord('project', 'brief.md', 'B AFTER PIN ADMISSION', { kind: 'agent', agent: 'analyst' });
        changedDuringPin = true;
      } else if (f.requests.length >= 10 && !changedDuringContinuation) {
        store.acceptRecord('project', 'brief.md', 'C AFTER CONTINUATION ADMISSION', { kind: 'agent', agent: 'analyst' });
        changedDuringContinuation = true;
      }
      return new Response(JSON.stringify({ error: { code: 'server_is_overloaded' } }), { status: 503 });
    };
    const f = fixture([() => refusal(), ...Array.from({ length: 7 }, () => overload), toolResponse,
      ...Array.from({ length: 5 }, () => overload), () => chatSuccess('done')]);
    store = new CardService(f.root);
    store.acceptRecord('project', 'brief.md', 'A BEFORE PIN ADMISSION', { kind: 'agent', agent: 'analyst' });
    const supplier = jest.fn(bootstrapContextSupplier(store, store.read('project')!, { nodeId: 'synthetic-probe', recordPrompts: [] }));
    const read = jest.spyOn(store, 'readRecordCurrent');
    f.availability.markFailed(SECOND, { state: 'BLOCKED_UNTIL', untilMs: Date.now() + 7_200_000, reason: 'rate_limit' });
    const first = f.actor.turn(f.input, undefined, f.handoff, supplier);
    await jest.advanceTimersByTimeAsync(1_350_000);
    const outcome = await first;
    if (outcome.type !== 'tool_turn') throw new Error('Expected probe call.');
    expect(f.pinned).toHaveBeenCalledTimes(1);
    expect(f.requests.slice(1, 9)).toEqual(Array(8).fill(f.requests[1]));
    expect(supplier).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(f.requests.slice(0, 9))).toContain('A BEFORE PIN ADMISSION');
    expect(JSON.stringify(f.requests.slice(0, 9))).not.toContain('B AFTER PIN ADMISSION');
    expect(f.fetch.mock.calls.slice(1, 9).map(call => call[1]?.body)).toEqual(Array(8).fill(f.fetch.mock.calls[1]![1]?.body));
    expect(f.rows().filter(row => row.kind === 'content_policy_retry')).toHaveLength(1);
    expect(f.projection.mock.calls.map(call => call[3].attempt_index)).toEqual(Array.from({ length: 9 }, (_, i) => i));
    const execute = jest.fn(() => executedNoneSettlement(toolSucceeded({ once: true })));
    const continuation = f.actor.appendToolWave([{slot:outcome.slots[0]!,settlement:execute()}]);
    await jest.advanceTimersByTimeAsync(750_000);
    await expect(continuation).resolves.toMatchObject({ outcome: { type: 'result' } });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(f.rows().filter(row => row.kind === 'tool_call')).toHaveLength(1);
    expect(f.rows().filter(row => row.kind === 'tool_result')).toHaveLength(1);
    expect(f.admission).toHaveBeenCalledTimes(2);
    const next = f.admission.mock.calls[1]![0];
    expect(next.inputId).not.toBe(f.input.inputId);
    expect(next.routePass).toEqual({ kind: 'ordinary', candidateChain: CHAIN });
    expect(supplier).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenCalledTimes(2);
    expect(f.rows().filter(row => row.kind === 'record_observation')).toHaveLength(2);
    expect(JSON.stringify(f.requests.slice(9))).toContain('B AFTER PIN ADMISSION');
    expect(JSON.stringify(f.requests.slice(9))).not.toContain('C AFTER CONTINUATION ADMISSION');
    expect(f.fetch.mock.calls.slice(9).map(call => call[1]?.body)).toEqual(Array(6).fill(f.fetch.mock.calls[9]![1]?.body));
    expect(f.requests.slice(9)).toEqual(Array(6).fill(f.requests[9]));
    expect(f.projection.mock.calls.slice(9).map(call => call[3])).toMatchObject(
      Array.from({ length: 6 }, (_, attempt_index) => ({ source_input_id: next.inputId, attempt_index })),
    );
    expect(readProviderExchangeEntries(f.root, f.input.sessionId)).toHaveLength(15);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('overload on the pin followed by a second real refusal blocks once with no third authorization', async () => {
    jest.useFakeTimers();
    const overload = () => new Response(JSON.stringify({ error: { code: 'overloaded' } }), { status: 503 });
    const f = fixture([() => refusal(), ...Array.from({ length: 5 }, () => overload), () => refusal('second refusal')]);
    const pending = f.actor.turn(f.input, undefined, f.handoff);
    await jest.advanceTimersByTimeAsync(750_000);
    await expect(pending).resolves.toMatchObject({ type: 'blocked' });
    expect(f.fetch).toHaveBeenCalledTimes(7);
    expect(f.admission).toHaveBeenCalledTimes(1);
    expect(f.pinned).toHaveBeenCalledTimes(1);
    expect(f.rows().filter(row => row.kind === 'content_policy_retry')).toHaveLength(1);
    expect(f.rows().filter(row => row.kind === 'content_policy_refusal')).toHaveLength(1);
    expect(f.projection).toHaveBeenCalledTimes(7);
    const marker = f.rows().find(row => row.kind === 'content_policy_refusal')!;
    expect(readProviderExchangeEntries(f.root, f.input.sessionId).map(entry => entry.data)).toMatchObject(
      Array.from({ length: 7 }, (_, attempt_index) => ({
        attempt_index, source_input_id: f.input.inputId,
        payload: { status: 'error', terminal_conversation_output_id: attempt_index === 6 ? marker.id : null },
      })),
    );
    expect(jest.getTimerCount()).toBe(0);
  });

  it('settles one synthetic tool once and freshly admits the complete original ordinary chain', async () => {
    const f = fixture([() => refusal(), toolResponse, () => chatSuccess('done')]);
    const outcome = await f.actor.turn(f.input, undefined, f.handoff);
    if (outcome.type !== 'tool_turn') throw new Error('Expected probe call.');
    expect(f.actor.waitingToolInput(outcome)).toMatchObject({
      routePass: f.input.routePass,
    });
    const execute = jest.fn(async (args: unknown) => {
      expect(args).toEqual({});
      return executedNoneSettlement(toolSucceeded({ probe: 'known synthetic result' }));
    });
    const settlement = await execute(JSON.parse(outcome.slots[0]!.toolCallArguments));
    await expect(f.actor.appendToolWave([{slot:outcome.slots[0]!,settlement:settlement}])).resolves.toMatchObject({
      outcome: { type: 'result' },
    });
    expect(execute).toHaveBeenCalledTimes(1);
    const next = expectFreshOrdinary(f);
    expect(f.rows().filter((row) => row.kind === 'tool_call')).toHaveLength(1);
    const results = f.rows().filter((row) => row.kind === 'tool_result');
    expect(results).toHaveLength(1);
    expect(results[0]!.id).toBe(`${f.input.inputId}:tool-result:probe-call`);
    expect(f.requests[2]!.messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          role: 'tool',
          tool_call_id: 'probe-call',
          content: expect.stringContaining('known synthetic result'),
        }),
        expect.objectContaining({ role: 'assistant', tool_calls: expect.any(Array) }),
        expect.objectContaining({ content: CONTENT_POLICY_RETRY_TEXT }),
      ]),
    );
    const evidence = readProviderExchangeEntries(f.root, f.input.sessionId);
    expect(evidence.map((entry) => entry.data)).toMatchObject([
      {
        source_input_id: f.input.inputId,
        attempt_index: 0,
        payload: { status: 'error', terminal_conversation_output_id: null },
      },
      {
        source_input_id: f.input.inputId,
        attempt_index: 1,
        payload: {
          status: 'ok',
          assistant_output_ids: [`${f.input.inputId}:tool-call:probe-call`],
        },
      },
      {
        source_input_id: next.inputId,
        attempt_index: 0,
        payload: { status: 'ok', assistant_output_ids: expect.any(Array) },
      },
    ]);
    expect(evidence).toHaveLength(3);
    expect(f.projection.mock.calls[1]![4]).toMatchObject({
      assistantOutputIds: [`${f.input.inputId}:tool-call:probe-call`],
    });
    expect(next.providerConversation.messages.length).toBeGreaterThan(
      f.pinned.mock.calls[0]![0].providerConversation.messages.length,
    );
    await expect(f.actor.appendToolWave([{slot:outcome.slots[0]!,settlement:settlement}])).rejects.toThrow(
      /not waiting/,
    );
    expect(f.fetch).toHaveBeenCalledTimes(3);
  });

  it('hands off the actual pinned plaintext then uses refreshed history for configured repair', async () => {
    const f = fixture([
      () => refusal(),
      () => chatSuccess('safe answer'),
      () => chatSuccess('repaired'),
    ]);
    await expect(f.actor.turn(f.input, undefined, f.handoff)).resolves.toMatchObject({
      type: 'result',
    });
    const completed = f.handoff.mock.calls[0]![0].input;
    expect(completed.routePass).toEqual({ kind: 'pinned-content-policy-retry', candidate: FIRST });
    expect(completed.preparedContext).toBe(f.input.preparedContext);
    expect(completed.providerConversation.messages.at(-1)).toMatchObject({
      origin: 'retry_notice',
    });
    expect(f.fetch).toHaveBeenCalledTimes(2);
    await expect(
      f.actor.continueAfterPlainText(
        [
          {
            role: 'user',
            content: 'configured repair',
            protection: { compactable: false, compaction_key: 'repair' },
          },
        ],
        undefined,
        f.handoff,
      ),
    ).resolves.toMatchObject({ type: 'result' });
    expectFreshOrdinary(f);
    expect(f.rows().filter((row) => row.kind === 'model_repair')).toHaveLength(1);
    const output = f
      .rows()
      .find((row) => row.role === 'assistant' && row.content === 'safe answer')!;
    expect(
      readProviderExchangeEntries(f.root, f.input.sessionId).map((entry) => entry.data),
    ).toMatchObject([
      {
        source_input_id: f.input.inputId,
        attempt_index: 0,
        payload: { status: 'error', terminal_conversation_output_id: null },
      },
      {
        source_input_id: f.input.inputId,
        attempt_index: 1,
        payload: { status: 'ok', assistant_output_ids: [output.id] },
      },
      { attempt_index: 0, payload: { status: 'ok' } },
    ]);
    expect(f.requests[2]!.messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ role: 'assistant', content: 'safe answer' }),
        expect.objectContaining({ content: 'configured repair' }),
      ]),
    );
  });

  it.each(['pinned', 'hidden', 'mixed', 'contradictory'] as const)('rejects a parsed %s Chat turn before parking', async mode => {
    const pinned = mode === 'pinned';
    const finish = mode === 'hidden' ? 'hidden-reason' : mode === 'pinned' ? 'length' : 'tool_calls';
    const calls = mode === 'contradictory' ? null : [
      chatCall('first', 'ordinary'),
      chatCall('second', 'probe', pinned ? '{' : '{}'),
    ];
    const http = await chatTurnHttp(...(pinned ? [refusal()] : []), chatChoice(finish, calls));
    try {
      const dispatch = globalThis.fetch;
      const f = fixture([], true, 100_000, testApplicationFatalPort, {
        baseUrl: http.url, apiKey: 'hidden-reason',
        dispatch: (url, init) => {
          expect(new URL(String(url)).origin).toBe(http.url);
          return dispatch(url, init);
        },
      });
      const outcome = await f.actor.turn(f.input, undefined, f.handoff);
      expect(outcome).toMatchObject({ type: 'error' });
      expect(f.handoff).toHaveBeenCalledTimes(1);
      expect(f.fetch).toHaveBeenCalledTimes(pinned ? 2 : 1);
      expect(http.requests).toHaveLength(pinned ? 2 : 1);
      expect(http.requests.at(-1)!.parallel_tool_calls).toBe(false);
      const rows = f.rows();
      expect(rows.some(row => ['tool_call', 'tool_result', 'provider_private'].includes(row.kind))).toBe(false);
      const issue = rows.at(-1)!;
      expect(issue.kind).toBe('model_issue');
      expect(issue.content).toContain(mode === 'mixed' ? 'distinct call IDs' : 'finish reason');
      const exchanges = readProviderExchangeEntries(f.root, f.input.sessionId);
      expect(exchanges).toHaveLength(http.requests.length);
      const payload = exchanges.at(-1)!.data.payload;
      expect(payload).toMatchObject({
        status: 'ok', finish_reason: mode === 'hidden' ? null : finish,
        terminal_tool_fired: calls ? 'probe' : null,
        token_usage: { total_tokens: 110 }, assistant_output_ids: [issue.id],
      });
      expect(payload).not.toHaveProperty('terminal_conversation_output_id');
      expect(JSON.stringify([payload, issue])).not.toContain('hidden-reason');
    } finally {
      await http.close();
    }
  });

  it('returns from a pinned tool group to one ordinary continuation only after both publications', async () => {
    const ids = ['one', 'two'];
    const f = fixture([() => refusal(), () => Response.json(chatChoice('tool_calls',
      ids.map(id => chatCall(id, 'probe')))), () => chatSuccess('done')]);
    const turn = await f.actor.turn(f.input, undefined, f.handoff);
    if (turn.type !== 'tool_turn') throw new Error('Expected tool group.');
    const wave = turn.slots.map(slot => ({
      slot, settlement: executedNoneSettlement(toolSucceeded({ known: true })),
    }));
    await f.actor.publishToolWave([wave[0]!]);
    expect(f.fetch).toHaveBeenCalledTimes(2);
    await expect(f.actor.appendToolWave([wave[1]!])).resolves.toMatchObject({ outcome: { type: 'result' } });
    expectFreshOrdinary(f);
    for (const body of f.requests) expect(body).toMatchObject({ parallel_tool_calls: true });
    expect(f.requests[2]!.messages.filter(m => m.tool_calls)).toMatchObject([{ tool_calls: ids.map(id => ({ id })) }]);
    expect(f.requests[2]!.messages.filter(m => m.role === 'tool').map(m => m.tool_call_id)).toEqual(ids);
    expect(readProviderExchangeEntries(f.root, f.input.sessionId)[1]!.data.payload)
      .toMatchObject({ assistant_output_ids: ids.map(id => `${f.input.inputId}:tool-call:${id}`) });
  });

  it('accepts pinned plaintext without creating another turn', async () => {
    const f = fixture([() => refusal(), () => chatSuccess('accepted')]);
    await f.actor.turn(f.input, undefined, f.handoff);
    f.actor.abandonParkedTurn();
    expect(f.fetch).toHaveBeenCalledTimes(2);
    expect(f.admission).toHaveBeenCalledTimes(1);
    expect(f.handoff.mock.calls[0]![0].input.routePass.kind).toBe('pinned-content-policy-retry');
  });

  it('settles a pinned terminal tool exactly once without continuation', async () => {
    const f = fixture([() => refusal(), toolResponse], true);
    const outcome = await f.actor.turn(f.input, undefined, f.handoff);
    if (outcome.type !== 'tool_turn') throw new Error('Expected terminal probe.');
    f.actor.claimResultAndCloseContinuation(
      outcome,
      new Error('accepted terminal result'),
      () => undefined,
    );
    const settlement = executedNoneSettlement(toolSucceeded({ accepted: true }));
    await f.actor.publishToolWave([{slot:outcome.slots[0]!,settlement:settlement}]);
    await expect(
      f.actor.publishToolWave([{slot:outcome.slots[0]!,settlement:settlement}]),
    ).rejects.toThrow(/not waiting/);
    expect(f.rows().filter((row) => row.kind === 'tool_result')).toHaveLength(1);
    expect(f.fetch).toHaveBeenCalledTimes(2);
    expect(f.admission).toHaveBeenCalledTimes(1);
  });

  it('retains known pinned tool success during graceful cancellation without executing or continuing it', async () => {
    let entered!: () => void;
    let release!: (response: Response) => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const f = fixture([
      () => refusal(),
      () =>
        new Promise<Response>((resolve) => {
          release = resolve;
          entered();
        }),
    ]);
    const pending = f.actor.turn(f.input, undefined, f.handoff);
    await started;
    f.actor.requestGracefulCancellation(new Error('controlled pinned interruption'));
    release(toolResponse());
    const outcome = await pending;
    if (outcome.type !== 'tool_turn') throw new Error('Expected retained cancelled probe.');
    await expect(
      f.actor.appendToolWave([{slot:outcome.slots[0]!,settlement:executedNoneSettlement(toolSucceeded({ forbidden: true }))}],
      ),
    ).rejects.toThrow(/admission is closed/);
    await f.actor.publishToolWave([{slot:outcome.slots[0]!,settlement:syntheticToolSettlement('rejected_before_execution', 'cancelled before execution')}],
    );
    expect(f.rows().filter((row) => row.kind === 'tool_call')).toHaveLength(1);
    expect(f.rows().filter((row) => row.kind === 'tool_result')).toHaveLength(1);
    expect(f.projection.mock.calls.map(call => call[3])).toMatchObject([
      { attempt_index: 0, status: 'error' },
      { attempt_index: 1, status: 'ok' },
    ]);
    expect(
      readProviderExchangeEntries(f.root, f.input.sessionId).map((entry) => entry.data),
    ).toMatchObject([
      { source_input_id: f.input.inputId, attempt_index: 0, payload: { status: 'error' } },
      {
        source_input_id: f.input.inputId,
        attempt_index: 1,
        payload: {
          status: 'ok',
          assistant_output_ids: [`${f.input.inputId}:tool-call:probe-call`],
        },
      },
    ]);
    expect(readProviderExchangeEntries(f.root, f.input.sessionId)).toHaveLength(2);
    const result = f.rows().find((row) => row.kind === 'tool_result')!;
    expect(result.id).toBe(`${f.input.inputId}:tool-result:probe-call`);
    expect(result.content).toContain('cancelled before execution');
    expect(result.content).not.toContain('forbidden');
    expect(f.fetch).toHaveBeenCalledTimes(2);
    expect(f.admission).toHaveBeenCalledTimes(1);
    expect(f.handoff).not.toHaveBeenCalled();
    await expect(f.actor.join()).resolves.toEqual({ status: 'joined' });
  });

  it.each(['refusal', 'non-policy'] as const)(
    'keeps pinned %s failure terminal without continuation',
    async (kind) => {
      const f = fixture([
        () => refusal('first refusal'),
        () =>
          kind === 'refusal'
            ? refusal('second refusal')
            : new Response(JSON.stringify({ error: { message: 'upstream timeout' } }), {
                status: 504,
                headers: { 'content-type': 'application/json' },
              }),
      ]);
      const outcome = await f.actor.turn(f.input, undefined, f.handoff);
      expect(outcome.type).toBe(kind === 'refusal' ? 'blocked' : 'error');
      expect(f.fetch).toHaveBeenCalledTimes(2);
      expect(f.admission).toHaveBeenCalledTimes(1);
      expect(f.projection.mock.calls.map(call => call[3])).toMatchObject([
        { attempt_index: 0, status: 'error' },
        { attempt_index: 1, status: 'error' },
      ]);
      const markers = f.rows().filter((row) => row.kind === 'content_policy_refusal');
      expect(markers).toHaveLength(kind === 'refusal' ? 1 : 0);
      if (kind === 'refusal')
        expect(parseCanonicalContentPolicyRefusal(markers[0]!.content)).toMatchObject({
          source_input_id: f.input.inputId,
          candidate: FIRST,
          provider_response: expect.stringContaining('second refusal'),
        });
      expect(f.handoff.mock.calls[0]![0].input.routePass.kind).toBe('pinned-content-policy-retry');
      await expect(f.actor.continueAfterPlainText([], undefined, f.handoff)).rejects.toThrow(
        /no open plain-text result/,
      );
    },
  );

  it.each([
    { apiKey: 'sample-alpha', echo: String.raw`sample-\u0061lpha`, expected: 'before [REDACTED] / sample-beta after' },
    { apiKey: 'sample-alpha', echo: 'sample-alpha', expected: 'before [REDACTED] / sample-beta after' },
    { apiKey: 'sample-alpha', echo: 'ordinary', expected: 'before ordinary / sample-beta after' },
  ])('retains only the exact pinned refusal privately and reopens its public view %#', async ({ apiKey, echo, expected }) => {
    const first = 'FIRST RESPONSE MUST NOT SELECT';
    const rawMessage = String.raw`"before ${echo} / sample-\u0062eta after"`;
    const second = String.raw`{ "error": {"code":"content_filter", "message":${rawMessage}}, "pinned-body-only":[0,"sample-\u0062eta"] }`;
    const f = fixture([
      () => refusal(first),
      () => new Response(second, { status: 403, headers: { 'content-type': 'application/json' } }),
    ], false, 100_000, testApplicationFatalPort, { apiKey });
    const result = await f.actor.turn(f.input, undefined, f.handoff);
    const marker = f.rows().find((row) => row.kind === 'content_policy_refusal')!;
    const privatePayload = {
      version: 3,
      type: 'content_policy_refusal',
      source_input_id: f.input.inputId,
      candidate: FIRST,
      provider_response: second,
    };
    expect(f.rows().filter((row) => row.kind === 'content_policy_refusal')).toEqual([marker]);
    expect(marker.content).toBe(canonicalJson(privatePayload));
    expect(marker.content).not.toContain(first);
    expect(result).toMatchObject({
      type: 'blocked',
      result: { kind: 'content-policy-refusal', session_id: f.input.sessionId, marker_id: marker.id,
        evidence_url: contentPolicyEvidenceUrl(f.input.sessionId, marker.id) },
    });
    const exchanges = readProviderExchangeEntries(f.root, f.input.sessionId).map(({ data }) => data);
    expect(exchanges).toMatchObject([400, 403].map((status, attempt_index) => ({
      source_input_id: f.input.inputId, attempt_index, payload: {
        status: 'error', provider: FIRST.provider, model: FIRST.model,
        response_status: status, terminal_conversation_output_id: attempt_index === 1 ? marker.id : null,
      },
    })));
    expect(f.http.filter((event) => event.event === 'outbound_http_terminal')).toMatchObject([
      { outcome: 'http_error', status: 400, attempt_index: 0 },
      { outcome: 'http_error', status: 403, attempt_index: 1 },
    ]);
    const secondExchange = exchanges[1]!.payload;
    if (secondExchange.status !== 'error') throw new Error('Expected second refusal exchange.');
    expect(secondExchange.error.message).toBe(`LLM request failed (HTTP 403): ${expected}`);
    expect(secondExchange.error.message).not.toContain(apiKey);
    expect(secondExchange.error.message).not.toContain(String.raw`sample-\u0061lpha`);

    f.actor.suppressContinuation(new Error('test complete'));
    await expect(f.actor.join()).resolves.toEqual({ status: 'joined' });
    const reopened = f.reopen();
    expect(reopened.listSessions().sessions).toContainEqual(expect.objectContaining({ id: f.input.sessionId }));
    expect(reopened.getSession(f.input.sessionId).session.id).toBe(f.input.sessionId);
    const entry = reopened.getConversation(f.input.sessionId).entries.find((row) => row.id === marker.id)!;
    const publicContent = canonicalJson({
      type: privatePayload.type, source_input_id: privatePayload.source_input_id, candidate: FIRST,
    });
    expect(entry.content).toBe(publicContent);
    expect(JSON.stringify([entry, exchanges])).not.toContain('pinned-body-only');
    expect(f.fetch).toHaveBeenCalledTimes(2);
    expect(reopened.getConversationVersion(f.input.sessionId, 1).entries).toContainEqual(entry);
    expect(reopened.readCurrentNavigation(f.input.sessionId, { section: 'message', messageId: marker.id }))
      .toMatchObject({ kind: 'populated', conversation: { match: { entry, origin: 'segment_row' } } });
    expect(reopened.readCurrentNavigation(f.input.sessionId, { section: 'diagnostics', lastN: 10 }))
      .toMatchObject({ kind: 'populated', conversation: { diagnostics: expect.arrayContaining([
        expect.objectContaining({ message_id: marker.id, preview_complete: true, preview: publicContent }),
      ]) } });
    const projected = providerConversationProjection(readConversation(f.root, f.input.sessionId), []);
    expect(projected.messages.filter((row) => row.kind === 'synthetic_context' && row.origin === 'refusal_notice'))
      .toEqual([expect.objectContaining({ content: contentPolicyRefusalProjectionText(f.input.sessionId, marker.id) })]);
    expect(JSON.stringify(projected)).not.toContain('pinned-body-only');
    expect(JSON.stringify(projected)).not.toContain(first);
  });

  it.each(['', 'fixture-dispatch-bearer'])('settles a real native Fetch dispatch rejection without private diagnostics %#', async (apiKey) => {
    const baseUrl = 'https://fixture-dispatch-user:fixture-dispatch-password@first.example.test';
    const privateSpellings = ['fixture-dispatch-user', 'fixture-dispatch-password', ...(apiKey ? [apiKey] : [])];
    let calls = 0;
    const f = fixture([], false, 100_000, testApplicationFatalPort, {
      apiKey, baseUrl,
      dispatch: async (url, init) => {
        expect(url).toBe(`${baseUrl}/v1/chat/completions`);
        expect(new Headers(init?.headers).get('authorization')).toBe(apiKey ? `Bearer ${apiKey}` : null);
        if (++calls === 1) return refusal('inert first response');
        new Request(url, init); // Throws before any outbound request.
        throw new Error('Expected native Request to refuse URL userinfo.');
      },
    });
    const pinned = jest.spyOn(f.service, 'executePinnedContentPolicyRequest');
    const message = 'Provider request dispatch failed.';
    await expect(f.actor.turn(f.input, undefined, f.handoff)).resolves.toEqual({ type: 'error', agentId: f.input.sessionId, error: message });
    expect(calls).toBe(2);
    const failure: unknown = await Promise.resolve(pinned.mock.results[0]!.value).catch((error: unknown) => error);
    if (!(failure instanceof ProviderTurnFailure) || !(failure.originalFailure instanceof LlmRequestError))
      throw new Error('Expected classified pinned dispatch failure.');
    expect(failure.originalFailure.failure).toEqual({ kind: 'unknown', provider: FIRST.provider, message });
    expect(failure.cause).toBe(failure.originalFailure);
    expect(failure.originalFailure).not.toHaveProperty('cause');
    expect(f.http.at(-1)).toMatchObject({ event: 'outbound_http_terminal', outcome: 'failed', error_code: 'network' });
    expect(f.http.at(-1)).not.toHaveProperty('status');
    const exchange = readProviderExchangeEntries(f.root, f.input.sessionId).at(-1)!.data.payload;
    expect(exchange).toMatchObject({
      status: 'error', error: { name: 'LlmRequestError', message },
      terminal_conversation_output_id: `${f.input.inputId}:error`,
    });
    expect(exchange).not.toHaveProperty('response_status');
    expect(exchange).not.toHaveProperty('error.status');
    f.actor.suppressContinuation(new Error('test complete'));
    await expect(f.actor.join()).resolves.toEqual({ status: 'joined' });
    const entry = f.reopen().getConversation(f.input.sessionId).entries.at(-1);
    expect(entry).toMatchObject({ kind: 'model_issue', id: `${f.input.inputId}:error`, content: message });
    for (const spelling of privateSpellings)
      expect(JSON.stringify([f.http, exchange, entry])).not.toContain(spelling);
  });

  it.each([
    ['sample-alpha', 'sample-alpha and sample-beta', 'stop', '[REDACTED] and sample-beta', 'stop'],
    ['content_filter', 'content_filter and content_notice', 'content_filter', '[REDACTED] and content_notice', null],
    ['REDACTED', 'a REDACTED echo', 'REDACTED', '', null],
    ['D]x', 'D]xx', 'stop', '', 'stop'],
  ] as const)('reopens safe accepted Chat content and finish attribution %#', async (apiKey, content, finish, safe, publicFinish) => {
    const f = fixture([() => new Response(JSON.stringify({
      choices: [{ message: { content }, finish_reason: finish }],
    }))], false, 100_000, testApplicationFatalPort, { apiKey });
    await expect(f.actor.turn(f.input, undefined, f.handoff)).resolves.toMatchObject({ type: 'result', result: { content: safe } });
    f.actor.abandonParkedTurn();
    const canonical = f.rows().at(-1)!;
    const entries = f.reopen().getConversation(f.input.sessionId).entries;
    expect(canonical).toMatchObject({ role: 'assistant', content: safe });
    expect(entries.at(-1)).toMatchObject({ id: canonical.id, content: safe });
    const exchange = readProviderExchangeEntries(f.root, f.input.sessionId).at(-1)!.data.payload;
    expect(exchange).toMatchObject({
      status: 'ok', response_status: 200, provider: FIRST.provider, model: FIRST.model,
      finish_reason: publicFinish, assistant_output_ids: [canonical.id],
    });
    expect(JSON.stringify([canonical, entries, exchange])).not.toContain(apiKey);
  });

  it('preserves ordinary received prose mentioning non-active URL userinfo', async () => {
    const baseUrl = 'https://fixture-dispatch-user:fixture-dispatch-password@first.example.test';
    const content = `A separately received example discusses ${baseUrl}.`;
    const f = fixture([() => chatSuccess(content)], false, 100_000, testApplicationFatalPort, {
      baseUrl, apiKey: 'fixture-dispatch-bearer',
    });
    await expect(f.actor.turn(f.input, undefined, f.handoff)).resolves.toMatchObject({ type: 'result', result: { content } });
    f.actor.abandonParkedTurn();
    expect(f.reopen().getConversation(f.input.sessionId).entries.at(-1)?.content).toBe(content);
  });

  it.each([true, false])('uses decoded Chat argument evidence before accepting a call (echo: %s)', async (echo) => {
    const apiKey = 'native-alpha';
    const args = echo ? String.raw`{"value":"native-\u0061lpha"}` : String.raw`{"value":"native-\u0062eta"}`;
    const call = { id: 'probe-call', type: 'function', function: { name: 'probe', arguments: args } };
    const f = fixture([() => new Response(JSON.stringify({
      choices: [{ message: { tool_calls: [call] }, finish_reason: 'tool_calls' }],
    }))], true, 100_000, testApplicationFatalPort, { apiKey, acceptsProbeValue: true });
    const outcome = await f.actor.turn(f.input, undefined, f.handoff);
    if (echo) {
      expect(outcome).toMatchObject({ type: 'error' });
      expect(f.rows().some((row) => row.kind === 'tool_call' || row.kind === 'tool_result')).toBe(false);
      expect(readProviderExchangeEntries(f.root, f.input.sessionId).at(-1)?.data.payload).toMatchObject({
        status: 'error', response_status: 200, terminal_tool_fired: null,
      });
    } else {
      if (outcome.type !== 'tool_turn') throw new Error('Expected a harmless admitted call.');
      expect(outcome.slots[0]).toMatchObject({ toolCallId: call.id, toolName: 'probe', toolCallArguments: call.function.arguments });
      const row = f.rows().find((row) => row.kind === 'tool_call')!;
      expect(JSON.parse(row.content).tool_calls).toEqual([call]);
      f.actor.claimResultAndCloseContinuation(outcome, new Error('accepted terminal probe'), () => undefined);
      await f.actor.publishToolWave([{slot:outcome.slots[0]!,settlement:executedNoneSettlement(toolSucceeded({ accepted: true }))}],
      );
      expect(f.rows().filter((row) => row.kind === 'tool_result')).toHaveLength(1);
    }
  });

  it('accepts Codex finalized stream text and reopens only the presented value', async () => {
    const apiKey = makeCodexJwt('fixture-account');
    const ordinary = apiKey.replace(/\.sig$/, '.different-signature');
    const event = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
    const f = fixture([() => new Response(
      event({ type: 'response.output_text.delta', delta: 'not authoritative' }) +
      event({ type: 'response.output_item.done', item: { type: 'message', role: 'assistant', content: [
        { type: 'output_text', text: apiKey.slice(0, -3) },
        { type: 'output_text', text: `${apiKey.slice(-3)} alongside ${ordinary}` },
      ] } }) + event({ type: 'response.completed', response: { id: 'fixture-response' } }),
    )], false, 100_000, testApplicationFatalPort, { apiKey, protocol: 'openai-codex-backend' });
    const safe = `[REDACTED] alongside ${ordinary}`;
    await expect(f.actor.turn(f.input, undefined, f.handoff)).resolves.toMatchObject({ type: 'result', result: { content: safe } });
    f.actor.abandonParkedTurn();
    expect(f.rows().at(-1)?.content).toBe(safe);
    expect(f.reopen().getConversation(f.input.sessionId).entries.at(-1)?.content).toBe(safe);
    expect(readProviderExchangeEntries(f.root, f.input.sessionId).at(-1)?.data.payload).toMatchObject({
      status: 'ok', response_status: 200, provider: 'openai-codex', transport: 'codex',
    });
  });

  it('omits a recreated Codex formatting match from the actual failure, exchange and reopened issue', async () => {
    const stem = makeCodexJwt('fixture-account');
    const apiKey = `${stem}: Q`;
    const data = String.raw`{ "type":"error", "error":{ "code":"${stem}\u003a Q and ${stem}", "message":"Q ordinary message" } }`;
    const f = fixture([() => new Response(`data: ${data}\n\n`)], false, 100_000, testApplicationFatalPort, {
      apiKey, protocol: 'openai-codex-backend',
    });
    const execution = jest.spyOn(f.service, 'executeAdmittedWithRecovery');
    await expect(f.actor.turn(f.input, undefined, f.handoff)).resolves.toMatchObject({ type: 'error', error: '' });
    await expect(execution.mock.results[0]!.value).rejects.toMatchObject({
      originalFailure: { failure: { kind: 'provider_protocol_error', status: 200, message: '' } },
    });
    expect(readProviderExchangeEntries(f.root, f.input.sessionId).at(-1)?.data.payload).toMatchObject({
      status: 'error', response_status: 200, transport: 'codex',
      error: { message: '' }, terminal_conversation_output_id: `${f.input.inputId}:error`,
    });
    expect(f.reopen().getConversation(f.input.sessionId).entries.at(-1)).toMatchObject({ kind: 'model_issue', content: '' });
  });

  it('settles a Responses native echo as a safe reopened issue without accepting a mixed message/call replay pair', async () => {
    const apiKey = 'native-alpha';
    const body = String.raw`{"status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"not retained"}],"annotation":"native-\u0061lpha"},{"type":"function_call","id":"item","call_id":"mixed-call","name":"probe","arguments":"{}"}]}`;
    const f = fixture([() => new Response(body)], false, 100_000, testApplicationFatalPort, {
      apiKey, protocol: 'openai-responses',
    });
    const execution = jest.spyOn(f.service, 'executeAdmittedWithRecovery');
    const result = await f.actor.turn(f.input, undefined, f.handoff);
    if (result.type !== 'error') throw new Error('Expected a safe provider error.');
    await expect(execution.mock.results[0]!.value).rejects.toMatchObject({
      originalFailure: { failure: { kind: 'provider_protocol_error', status: 200, message: result.error } },
    });
    expect(f.rows().some((row) => row.kind === 'provider_private' || row.kind === 'tool_call')).toBe(false);
    const canonical = readConversation(f.root, f.input.sessionId);
    expect(canonical.physicalRows.some((row) => row.kind === 'provider_private')).toBe(false);
    const projected = providerConversationProjection(canonical, []);
    expect(JSON.stringify(projected)).not.toContain('not retained');
    expect(JSON.stringify(projected)).not.toContain('mixed-call');
    const entries = f.reopen().getConversation(f.input.sessionId).entries;
    expect(entries.at(-1)).toMatchObject({ kind: 'model_issue', content: result.error });
    const evidence = readProviderExchangeEntries(f.root, f.input.sessionId).at(-1)?.data.payload;
    expect(evidence).toMatchObject({
      status: 'error', transport: 'openai-responses', response_status: 200,
      error: { message: result.error }, terminal_conversation_output_id: `${f.input.inputId}:error`,
    });
    expect(JSON.stringify([entries, evidence])).not.toContain(apiKey);
    expect(JSON.stringify([entries, evidence])).not.toContain(String.raw`native-\u0061lpha`);
  });

  it('reopens a harmless Responses native pair as visible text while preserving exact account-scoped replay', async () => {
    const apiKey = 'native-alpha';
    const output = [
      { type: 'reasoning', encrypted_content: 'native-beta-ciphertext' },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'visible native-beta' }] },
    ];
    const f = fixture([() => new Response(JSON.stringify({ status: 'completed', output }))],
      false, 100_000, testApplicationFatalPort, { apiKey, protocol: 'openai-responses' });
    await expect(f.actor.turn(f.input, undefined, f.handoff)).resolves.toMatchObject({
      type: 'result', result: { content: 'visible native-beta' },
    });
    f.actor.abandonParkedTurn();
    const entries = f.reopen().getConversation(f.input.sessionId).entries;
    expect(entries.at(-1)?.content).toBe('visible native-beta');
    expect(JSON.stringify(entries)).not.toContain('native-beta-ciphertext');
    const canonical = readConversation(f.root, f.input.sessionId);
    expect(canonical.physicalRows.some((row) => row.kind === 'provider_private')).toBe(true);
    const providerConversation = providerConversationProjection(canonical, []);
    const service = new InvocationService({
      projectRoot: f.root,
      registry: invocationProviderRegistry(CHAIN, {
        first: { transportProtocol: 'openai-responses' },
        second: { transportProtocol: 'openai-responses' },
      }),
      candidateAvailability: new MemoryCandidateAvailability(),
      freshness: NO_FRESHNESS_EFFECTS,
    });
    const input = { ...f.input, providerConversation };
    const admitted = service.preparePrimaryRequestAdmission({
      inputId: '00000000-0000-4000-8000-000000000002', agentName: input.agentName, sessionId: input.sessionId,
      systemPrompt: input.systemPrompt, providerConversation, tools: input.tools,
      terminalToolNames: input.terminalToolNames, modelParams: input.modelParams,
      preparedCompaction: input.preparedCompaction, routePass: input.routePass,
      capabilityRequest: input.capabilityRequest,
    });
    if (admitted.kind !== 'admitted') throw new Error('Expected replay admission.');
    expect(admitted.candidates).toHaveLength(2);
    for (const candidate of admitted.candidates) {
      if (candidate.kind !== 'admitted') throw new Error('Expected each candidate admitted.');
      const replay = JSON.parse(candidate.plan.request.serializedBody).input;
      const expected = candidate.plan.candidate.provider === FIRST.provider ? output : output.slice(1);
      expect(replay.slice(-expected.length)).toEqual(expected);
    }
  });

  it('terminates a real oversized pinned preflight before a second transport', async () => {
    const f = fixture([() => refusal()], false, 350);
    await expect(f.actor.turn(f.input, undefined, f.handoff)).resolves.toMatchObject({
      type: 'error',
    });
    expect(f.pinned).toHaveBeenCalledTimes(1);
    expect(f.pinned.mock.results[0]!.value).toMatchObject({
      kind: 'rejected',
      verdict: { kind: 'projection_too_large' },
    });
    expect(f.fetch).toHaveBeenCalledTimes(1);
    expect(f.admission).toHaveBeenCalledTimes(1);
    expect(f.projection).toHaveBeenCalledTimes(1);
    expect(f.projection.mock.calls[0]![3]).toMatchObject({ attempt_index: 0, status: 'error' });
    expect(readProviderExchangeEntries(f.root, f.input.sessionId)).toMatchObject([
      { data: { payload: { terminal_conversation_output_id: null } } },
    ]);
    expect(f.handoff.mock.calls[0]![0].input.routePass.kind).toBe('pinned-content-policy-retry');
    expect(f.rows().filter((row) => row.kind === 'content_policy_refusal')).toHaveLength(0);
    await expect(f.actor.continueAfterPlainText([], undefined, f.handoff)).rejects.toThrow(
      /no open plain-text result/,
    );
  });
});
