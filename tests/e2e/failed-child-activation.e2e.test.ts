import { TEST_SELECTED_CONFIG_PATH } from '../helpers/workspace-selected-config.js';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CardsReadModelService } from '../../src/application/read-models/cards-read-model.js';
import { CardService, TEST_WORKFLOWS } from '../helpers/canonical-project.js';
import { testAutonomousCompaction } from '../helpers/llm-test-helpers.js';
import { ProviderTurnFailure, type ProviderTurnCompletion, type PublishIntermediateFailure, type ObserveProviderWait } from '../../src/contracts/index.js';
import { LlmRequestError } from '../../src/contracts/llm-failure.js';
import type { ProviderExchangeAttempt } from '../../src/contracts/provider-exchange.js';
import { ManagedProcessGroupRegistry } from '../../src/runtime/managed-process-group-registry.js';
import { ProcessRunner } from '../../src/runtime/process-runner.js';
import { testApplicationFatalPort } from '../helpers/test-application-fatal-port.js';
import { createSupervisorRuntimeApi } from '../../src/runtime/actors/supervisor-runtime-api.js';
import { createObservedCollections } from '../../src/retrieval/index.js';
import type { LlmInvocationInput } from '../../src/runtime/actors/llm-invocation.js';
import type { LlmCompleteResult } from '../../src/contracts/index.js';
import { selectLinkedRunningChain } from '../../src/runtime/running-card-chain.js';
import { readConversation } from '../../src/persistence/conversation-file.js';
import { initProjectTree } from '../helpers/canonical-project.js';
import {
  makeCodexJwt,
  scriptedAdmissionProvider,
} from '../helpers/llm-test-helpers.js';
import { parseCanonicalContentPolicyRefusal } from '../../src/schemas/index.js';
import { buildContentPolicyReadModel } from '../../src/application/read-models/content-policy-read-model.js';
import { RuntimeGate } from '../../src/runtime/runtime-gate.js';
import { sha256Hex } from '../../src/schemas/index.js';
import { NO_FRESHNESS_EFFECTS } from '../../src/contracts/index.js';
import { InvocationService } from '../../src/agents/invocation-service.js';
import { MemoryCandidateAvailability } from '../../src/agents/candidate-availability.js';
import { createInvocationServiceProvider } from '../../src/application/invocation-service-provider.js';
import { invocationProviderRegistry } from '../helpers/invocation-provider-fixture.js';
import type { PreparedLlmInvocationInput } from '../../src/runtime/actors/llm-invocation.js';
import { readProviderExchangeEntries } from '../../src/persistence/provider-exchange-log.js';
import { AgentOperatorReadModelService } from '../../src/application/read-models/agent-operator-read-model.js';
import { bindRuntimeWorkflows } from '../../src/runtime/card-process/card-process-config.js';
import { projectProviderExchange } from '../../src/agents/execution-api.js';

const roots: string[] = [];
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true });
});

function complete(result: LlmCompleteResult): ProviderTurnCompletion {
  return { result, provider_exchanges: [], chatFinishControl: 'absent' };
}
function tool(id: string, name: string, args: object): LlmCompleteResult {
  return {
    kind: 'tool_calls',
    tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }],
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
async function waitUntil(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error('condition not reached');
}
function history(cards: CardService, cardId: string) {
  const result = cards.listCardVersions(cardId);
  if (result.kind !== 'found') throw new Error(`missing ${cardId}`);
  return result.value.flatMap((entry) => (entry.change ? [entry.change] : []));
}

type RuntimeOwnership = {
  activationOwners: Map<string, { readonly cardId: string }>;
};

function runtime(
  projectRoot: string,
  cards: CardService,
  provider: import('../../src/runtime/actors/llm-actor.js').LLMProviderPort,
  processes?: {
    processRunner: ProcessRunner;
    runtimeProcessRootScope: import('../../src/runtime/managed-process-group-registry.js').ManagedProcessScope;
  },
  workflows = testAutonomousCompaction.workflows,
): ReturnType<typeof createSupervisorRuntimeApi> {
  const registry = processes ? null : new ManagedProcessGroupRegistry();
  const processRunner =
    processes?.processRunner ?? new ProcessRunner(projectRoot, registry!, testApplicationFatalPort);
  const runtimeProcessRootScope =
    processes?.runtimeProcessRootScope ??
    registry!.createContainerScope(registry!.rootScope, 'runtime-cards');
  return createSupervisorRuntimeApi({
    retrieval: createObservedCollections(projectRoot),
    fatalPort: testApplicationFatalPort,
    ...testAutonomousCompaction,
    workflows,
    runtimeGate: new RuntimeGate(),
    selectedConfigPath: TEST_SELECTED_CONFIG_PATH, projectRoot,
    actorStore: cards,
    provider,
    conversations: { projectRoot },
    freshness: { runtimeChanged() {}, agentMembershipChanged() {} },
    processRunner,
    runtimeProcessRootScope,
    promptTemplates: { render: () => ({ text: 'test prompt' }) },
  });
}

function permanentFailure(input: LlmInvocationInput): ProviderTurnFailure {
  if (input.routePass.kind !== 'ordinary') throw new Error('Expected ordinary child request');
  const candidate = input.routePass.candidateChain[0]!;
  const message = 'LLM authentication failed permanently';
  const originalFailure = new LlmRequestError({
    kind: 'auth_permanent',
    provider: candidate.provider,
    status: 401,
    message,
  });
  const exchange: ProviderExchangeAttempt = {
    contract_id: 'test-contract',
    contract_name: 'test contract',
    transport: 'generic',
    provider: candidate.provider,
    model: candidate.model,
    account: candidate.account ?? undefined,
    source_input_id: input.inputId,
    attempt_index: 0,
    request_params: {
      endpoint: 'https://provider.example.test/v1/chat/completions',
      method: 'POST',
      stream: false,
      offered_tools_count: input.tools.length,
      temperature: 0,
      max_tokens: 256,
    },
    started_at: '2026-07-17T00:00:00.000Z',
    completed_at: '2026-07-17T00:00:00.001Z',
    status: 'error',
    response_status: 401,
    terminal_tool_fired: null,
    error: { name: 'LlmRequestError', message, status: 401 },
  };
  return new ProviderTurnFailure({
    failure_phase: 'provider_attempt',
    provider_exchanges: [exchange],
    originalFailure,
    candidate,
  });
}
describe('failed child activation lifecycle E2E', () => {
  it('keeps one child activation through interrupted finalized Codex tools and their continuation', async () => {
    jest.useFakeTimers();
    const root = mkdtempSync(join(tmpdir(), 'saivage-interrupted-child-'));
    roots.push(root);
    initProjectTree(root);
    const cards = new CardService(root);
    const child = cards.create({
      type: 'doc', parent: 'project', title: 'Interrupted child',
      bootstrap_content: 'Complete scoped work', created_by: 'planner',
    });
    cards.setStatus('project', 'running');
    const edits = jest.spyOn(cards, 'editRecord');
    const session = `agent:executor:${child.id}` as const;
    const candidate = { provider: 'openai-codex', account: null, model: 'test-model' };
    const registry = invocationProviderRegistry([candidate], {
      [candidate.provider]: { transportProtocol: 'openai-codex-backend', exclusiveToolChoiceSupport: 'parallel_off' },
    }, { [candidate.provider]: makeCodexJwt('fixture-account') });
    const workflows = bindRuntimeWorkflows(TEST_WORKFLOWS, { resolveModels: () => [candidate] }, registry, 0.8, { internalAnalystEnabled: true });
    const childPort = createInvocationServiceProvider(new InvocationService({
      projectRoot: root, registry, candidateAvailability: new MemoryCandidateAvailability(), freshness: NO_FRESHNESS_EFFECTS,
    }), root);
    const calls: string[] = [];
    const event = (value: object) => `data: ${JSON.stringify(value)}\n\n`;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const wire = calls.push(String(init!.body));
      if (wire > 7) return new Response('{}', { status: 400 });
      const write = wire <= 5;
      const completed = wire === 5 || wire === 7;
      const callId = completed ? (write ? 'write-once' : 'finish-once') : `discard-${wire}`;
      const finalized = event({
        type: 'response.output_item.done',
        item: {
          type: 'function_call', id: `item-${wire}`, call_id: callId, name: write ? 'write' : 'emit_result',
          arguments: JSON.stringify(write
            ? { path: `record:///status.md?card=${child.id}`, content: completed ? 'Done once.' : 'Discard this.' }
            : { outcome: 'done', summary: 'Child complete.' }),
        },
      });
      return new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(finalized));
          if (completed) {
            controller.enqueue(new TextEncoder().encode(event({ type: 'response.completed', response: { id: `resp-${wire}` } })));
            controller.close();
          }
        },
        pull(controller) { controller.error(new TypeError('synthetic disconnected read')); },
      }), { headers: { 'content-type': 'text/event-stream' } });
    });
    const statusPath = 'record:///status.md?card=project';
    const parent = [
      tool('activate-once', 'activate_card', { card_id: child.id, instructions: 'Complete scoped work with current evidence.' }),
      tool('status', 'write', { path: statusPath, content: 'Child complete.' }),
      tool('assess', 'emit_result', { outcome: 'assess_completion', summary: 'Ready for reconciliation.' }),
      tool('objective', 'write', { path: statusPath, content: 'All scoped work complete. No outstanding acceptance.' }),
      tool('done', 'emit_result', { outcome: 'complete_direct', summary: 'Project complete.' }),
    ];
    const inputs: string[] = [];
    const supervisor = runtime(root, cards, {
      ...scriptedAdmissionProvider(async (input: PreparedLlmInvocationInput, signal, publish, _index, observeWait) => {
        if (input.sessionId === 'agent:planner:project' && parent.length) return complete(parent.shift()!);
        if (input.sessionId !== session) throw new Error('Unexpected parent or child session');
        inputs.push(input.inputId);
        const admission = await childPort.preparePrimaryRequestAdmission(input, signal);
        if (admission.kind !== 'admitted') throw new Error('Expected child admission');
        return childPort.executeAdmittedWithRecovery(admission, publish, signal, observeWait);
      }),
      projectProviderExchange: (...args) => {
        if (args[0] === session) childPort.projectProviderExchange!(...args);
      },
    }, undefined, workflows);
    expect((await supervisor.startProject()).started).toBe(true);
    const rows = () => readConversation(root, session).sourceRows;
    await jest.advanceTimersByTimeAsync(449_999);
    expect(calls).toHaveLength(4);
    const sleeping = readProviderExchangeEntries(root, session);
    expect(sleeping.map(entry => entry.data)).toMatchObject([0, 1, 2, 3].map(attempt_index => ({
      source_input_id: inputs[0], attempt_index, payload: { status: 'error', terminal_conversation_output_id: null },
    })));
    expect(rows().filter(row => row.kind === 'tool_call')).toHaveLength(0);
    expect(selectLinkedRunningChain(cards).map(card => card.id)).toEqual(['project', child.id]);
    await jest.advanceTimersByTimeAsync(30_000);
    expect(calls).toHaveLength(6);
    expect(rows().filter(row => row.kind === 'tool_result').map(row => row.tool_call_id)).toEqual(['write-once']);
    await jest.advanceTimersByTimeAsync(1);
    expect(supervisor.getStatus().status).toBe('stopped');
    expect(parent).toHaveLength(0);
    expect(new Set(inputs).size).toBe(2);
    expect(inputs).toHaveLength(2);
    expect(calls).toEqual([...Array(5).fill(calls[0]), calls[5], calls[5]]);
    expect(calls[5]).not.toBe(calls[0]);
    for (const id of ['project', child.id]) {
      expect(cards.read(id)?.lifecycle.status).toBe('done');
      expect(history(cards, id).filter(change => change.change_reason === 'terminal lifecycle commit')).toHaveLength(1);
    }
    expect(cards.readRecordCurrent(child.id, 'status.md')).toMatchObject({
      kind: 'found', value: { projection: { state: 'closed', accepted: { content: 'Done once.' } } },
    });
    expect(edits.mock.calls.filter(([id]) => id === child.id)).toEqual([[child.id, 'status.md', 'Done once.']]);
    expect(rows().filter(row => row.kind === 'model_issue')).toHaveLength(0);
    expect(rows().filter(row => row.kind === 'tool_call').map(row => row.tool_call_id)).toEqual(['write-once', 'finish-once']);
    const results = rows().filter(row => row.kind === 'tool_result');
    expect(results.map(row => row.tool_call_id)).toEqual(['write-once', 'finish-once']);
    expect(results.map(row => JSON.parse(row.content).success)).toEqual([true, true]);
    const activation = readConversation(root, 'agent:planner:project').sourceRows.filter(row => row.tool_call_id === 'activate-once');
    expect(activation.map(row => row.kind)).toEqual(['tool_call', 'tool_result']);
    expect(JSON.parse(activation[1]!.content)).toMatchObject({ success: true, data: { card_id: child.id, outcome: 'done' } });
    const settled = readProviderExchangeEntries(root, session);
    expect(settled.slice(0, sleeping.length)).toEqual(sleeping);
    expect(settled.map(entry => entry.data)).toMatchObject(
      [5, 2].flatMap((length, index) => Array.from({ length }, (_, attempt_index) => ({
        source_input_id: inputs[index], attempt_index,
        payload: attempt_index === length - 1
          ? { status: 'ok', response_status: 200 }
          : { status: 'error', terminal_conversation_output_id: null, response_status: 200, error: { message: 'OpenAI Codex response body read interrupted.' } },
      }))),
    );
    expect(jest.getTimerCount()).toBe(0);
  });

  it.each(['http', 'codex'] as const)('pins one autonomous safety reframing after %s refusal and returns only nested safe parent evidence', async route => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-content-policy-child-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const cards = new CardService(projectRoot);
    const child = cards.create({
      type: 'doc',
      parent: 'project',
      title: 'Refusal child',
      bootstrap_content: 'Perform scoped work',
      created_by: 'planner',
    });
    cards.setStatus('project', 'running');
    let plannerCalls = 0;
    let parentResult: unknown;
    let parentResultContent: string | undefined;
    const childInputs: PreparedLlmInvocationInput[] = [];
    const sessionId = `agent:executor:${child.id}` as const;
    const candidate = { provider: route === 'http' ? 'test' : 'openai-codex', account: null, model: 'test-model' };
    const active = route === 'http' ? 'fixture-body-alpha' : makeCodexJwt('fixture-account');
    const registry = invocationProviderRegistry([candidate], route === 'http' ? {} : {
      [candidate.provider]: { transportProtocol: 'openai-codex-backend', exclusiveToolChoiceSupport: 'parallel_off' },
    }, { [candidate.provider]: active }, { [candidate.provider]: 'https://child-provider.example.test' });
    const workflows = bindRuntimeWorkflows(TEST_WORKFLOWS, { resolveModels: () => [candidate] }, registry, 0.8, { internalAnalystEnabled: true });
    const privateValues = [`${route}-first-private-fixture`, `${route}-second-private-fixture`];
    const bodies = privateValues.map((privateOnly, index) => route === 'http'
      ? JSON.stringify({ privateOnly, error: { code: 'content_filter', message: `safe refusal prose ${index + 1}` } })
      : JSON.stringify({ type: 'error', privateOnly, error: { code: 'content_filter' } }));
    const status = route === 'http' ? 400 : 200;
    let childWireCalls = 0;
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      expect(new URL(String(url)).hostname).toBe('child-provider.example.test');
      expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${active}`);
      const body = bodies[childWireCalls++];
      if (body === undefined) throw new Error('Unexpected third child request');
      return route === 'http'
        ? new Response(body, { status, headers: { 'content-type': 'application/json' } })
        : new Response(`data: ${body}\n\n`, { status, headers: { 'content-type': 'text/event-stream' } });
    });
    let childPort: ReturnType<typeof createInvocationServiceProvider> | undefined;
    const provider = {
      projectProviderExchange: (...args: Parameters<NonNullable<ReturnType<typeof createInvocationServiceProvider>['projectProviderExchange']>>) => {
        if (args[0] === sessionId) childPort!.projectProviderExchange!(...args);
      },
      ...scriptedAdmissionProvider(
        jest.fn(async (input: PreparedLlmInvocationInput, signal: AbortSignal, publish: PublishIntermediateFailure, attemptIndex: number, observeWait?: ObserveProviderWait): Promise<ProviderTurnCompletion> => {
          if (input.sessionId === 'agent:planner:project') {
            plannerCalls += 1;
            if (plannerCalls === 1)
              return complete(
                tool('activate-refusal-child', 'activate_card', { instructions: 'Complete the scoped child task with current evidence.', card_id: child.id }),
              );
            if (plannerCalls === 2) {
              const row = [...input.providerConversation.messages]
                .reverse()
                .find(
                  (message) =>
                    message.kind === 'tool_result' &&
                    message.tool_call_id === 'activate-refusal-child',
                );
              parentResultContent = row?.content;
              parentResult = row ? JSON.parse(row.content) : null;
              return complete(
                tool('write-refusal-status', 'write', {
                  path: 'record:///status.md?card=project',
                  content: 'Child blocked; parent safely continued.',
                }),
              );
            }
            return complete(
              tool('finish-after-refusal', 'emit_result', {
                outcome: 'failed',
                summary: 'Parent continued after blocked child.',
              }),
            );
          }
          if (input.sessionId === sessionId) {
            childInputs.push(input);
            if (input.routePass.kind === 'ordinary') {
              childPort = createInvocationServiceProvider(new InvocationService({
                projectRoot,
                registry,
                candidateAvailability: new MemoryCandidateAvailability(),
                freshness: NO_FRESHNESS_EFFECTS,
              }), projectRoot);
              const admission = await childPort.preparePrimaryRequestAdmission(input, signal);
              if (admission.kind !== 'admitted') throw new Error('Expected ordinary child request admission');
              return childPort.executeAdmittedWithRecovery(admission, publish, signal, observeWait);
            }
            const preflight = await childPort!.preflightPinnedContentPolicyRequest(input, signal);
            if (preflight.kind !== 'admitted') throw new Error('Expected pinned child request admission');
            return childPort!.executePinnedContentPolicyRequest(preflight, { attemptIndex }, publish, signal, observeWait);
          }
          throw new Error(`Unexpected provider session '${input.sessionId}'.`);
        }),
      ),
    };
    const supervisor = runtime(projectRoot, cards, provider, undefined, workflows);
    const started = await supervisor.startProject();
    if (!started.started) throw new Error('Run was not accepted.');
    await waitUntil(() => supervisor.getStatus().status === 'stopped');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(childInputs).toHaveLength(2);
    expect(childInputs[0]!.routePass.kind).toBe('ordinary');
    expect(childInputs[1]!.routePass).toEqual({
      kind: 'pinned-content-policy-retry',
      candidate:
        childInputs[0]!.routePass.kind === 'ordinary'
          ? childInputs[0]!.routePass.candidateChain[0]
          : null,
    });
    expect(
      childInputs[1]!.providerConversation.messages.filter(
        (row) =>
          row.role === 'user' && row.content.startsWith('Saivage authorizes only assistance'),
      ),
    ).toHaveLength(1);
    expect(
      childInputs.every((input) =>
        input.providerConversation.messages.every((row) => row.kind !== 'content_policy_refusal'),
      ),
    ).toBe(true);
    const sourceRows = readConversation(projectRoot, sessionId).sourceRows;
    expect(sourceRows.filter((row) => row.kind === 'content_policy_retry')).toHaveLength(1);
    const markers = sourceRows.filter((row) => row.kind === 'content_policy_refusal');
    expect(markers).toHaveLength(1);
    const marker = markers[0]!;
    const privateMarker = parseCanonicalContentPolicyRefusal(marker.content);
    const publicMetadata = {
      type: 'content_policy_refusal',
      source_input_id: childInputs[0]!.inputId,
      candidate,
    };
    expect(privateMarker).toEqual({ version: 3, ...publicMetadata, provider_response: bodies[1] });
    expect(marker.content).not.toContain(privateValues[0]);
    const exchanges = readProviderExchangeEntries(projectRoot, sessionId).map(({ data }) => data);
    expect(exchanges).toMatchObject(
      [0, 1].map((attempt_index) => ({
        attempt_index, source_input_id: childInputs[0]!.inputId,
        payload: {
          status: 'error', terminal_conversation_output_id: attempt_index === 0 ? null : marker.id, response_status: status,
          provider: candidate.provider, model: candidate.model,
          transport: route === 'http' ? 'generic' : 'codex',
          error: { message: route === 'http' ? `LLM request failed (HTTP 400): safe refusal prose ${attempt_index + 1}` : 'OpenAI Codex stream error: content_filter' },
        },
      })),
    );
    const reopened = new AgentOperatorReadModelService(projectRoot, workflows, () => new Map());
    const publicEntry = reopened.getConversation(sessionId).entries.find(({ id }) => id === marker.id)!;
    expect(JSON.parse(publicEntry.content)).toEqual(publicMetadata);
    const publicObjects = [publicEntry, ...exchanges.map(({ payload }) => projectProviderExchange(payload))];
    for (const object of publicObjects) {
      for (const value of [...privateValues, ...bodies, 'provider_response', 'public_response_override'])
        expect(JSON.stringify(object)).not.toContain(value);
    }
    expect(parentResult).toEqual({
      success: true,
      data: {
        card_id: child.id,
        outcome: 'blocked',
        result: {
          kind: 'content-policy-refusal',
          summary:
            'Provider content policy blocked this card after one safety-respecting reframing attempt.',
          session_id: `agent:executor:${child.id}`,
          marker_id: marker.id,
          evidence_url: `/agents/${encodeURIComponent(`agent:executor:${child.id}`)}?entry=${marker.id}`,
        },
      },
    });
    const parentConversation = readConversation(projectRoot, 'agent:planner:project');
    const persisted = parentConversation.sourceRows.find(
      (row) => row.kind === 'tool_result' && row.tool_call_id === 'activate-refusal-child',
    )!;
    expect(persisted.content).toBe(parentResultContent);
    expect(JSON.parse(persisted.content)).toEqual(parentResult);
    expect(JSON.parse(persisted.content).data).not.toHaveProperty('summary');
    expect(persisted.context_policy).toMatchObject({
      kind: 'tool_result',
      result_content_sha256: sha256Hex(persisted.content),
    });
    expect(parentConversation.physicalRows.find((row) => row.id === persisted.id)).toEqual(persisted);
    expect(parentConversation.sourceRows.some(
      (row) => row.kind === 'tool_call' && row.tool_call_id === 'write-refusal-status',
    )).toBe(true);
    expect(JSON.stringify(parentResult)).not.toContain('content_filter');
    expect(buildContentPolicyReadModel(projectRoot)).toMatchObject({
      refusal_high_water: 1,
      latest: { card_id: child.id, marker_id: marker.id },
    });
  });
  // Finite safety budget for durable setup and lifecycle settlement, not a latency assertion.
  it('rejects autonomous reactivation of a failed child without ownership, then continues through a sibling to natural completion', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-failed-child-siblings-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const cards = new CardService(projectRoot);
    const parent = cards.create({
      type: 'goal',
      parent: 'project',
      title: 'Parent',
      bootstrap_content: 'Plan children',
      created_by: 'planner',
    });
    const failedChild = cards.create({
      type: 'doc',
      parent: parent.id,
      title: 'A',
      bootstrap_content: 'Fail once',
      created_by: 'planner',
    });
    const sibling = cards.create({
      type: 'doc',
      parent: parent.id,
      title: 'B',
      bootstrap_content: 'Run second',
      created_by: 'planner',
    });
    cards.setStatus('project', 'running');

    const parentAfterRejectedRetry = deferred<void>();
    const continueParent = deferred<void>();
    const siblingAdmitted = deferred<void>();
    const releaseSibling = deferred<void>();
    let parentCalls = 0;
    let failedChildCalls = 0;
    let siblingCalls = 0;
    let projectCalls = 0;
    let failedRunningVersion = 0;
    let failureToolResult: unknown;
    let failureToolResultContent: string | undefined;
    let rejectedRetryToolResult: unknown;
    const provider = {
      projectProviderExchange: jest.fn(),
      ...scriptedAdmissionProvider(
        jest.fn(
          async (
            input: LlmInvocationInput,
            _signal: AbortSignal,
          ): Promise<ProviderTurnCompletion> => {
            if (input.sessionId === 'agent:planner:project') {
              projectCalls += 1;
              if (projectCalls === 1)
                return complete(tool('activate-parent', 'activate_card', { instructions: 'Complete the scoped child task with current evidence.', card_id: parent.id }));
              if (projectCalls === 2)
                return complete(
                  tool('write-project-status', 'write', {
                    path: 'record:///status.md?card=project',
                    content: 'Parent workflow complete.',
                  }),
                );
              return complete(
                tool('fail-project', 'emit_result', {
                  outcome: 'failed',
                  summary: 'Project failed after child failure.',
                }),
              );
            }
            if (input.sessionId === `agent:planner:${parent.id}`) {
              parentCalls += 1;
              if (parentCalls === 1)
                return complete(tool('activate-a', 'activate_card', { instructions: 'Complete the scoped child task with current evidence.', card_id: failedChild.id }));
              if (parentCalls === 2) {
                const row = [...input.providerConversation.messages]
                  .reverse()
                  .find(
                    (message) =>
                      message.kind === 'tool_result' && message.tool_call_id === 'activate-a',
                  );
                failureToolResultContent = row?.content;
                failureToolResult = row ? JSON.parse(row.content) : null;
                return complete(
                  tool('retry-failed-a', 'activate_card', { instructions: 'Complete the scoped child task with current evidence.', card_id: failedChild.id }),
                );
              }
              if (parentCalls === 3) {
                const row = [...input.providerConversation.messages]
                  .reverse()
                  .find(
                    (message) =>
                      message.kind === 'tool_result' && message.tool_call_id === 'retry-failed-a',
                  );
                rejectedRetryToolResult = row ? JSON.parse(row.content) : null;
                parentAfterRejectedRetry.resolve();
                await continueParent.promise;
                return complete(tool('activate-b', 'activate_card', { instructions: 'Complete the scoped child task with current evidence.', card_id: sibling.id }));
              }
              if (parentCalls === 4)
                return complete(
                  tool('write-parent-status', 'write', {
                    path: `record:///status.md?card=${parent.id}`,
                    content: 'Sibling complete; failed child retained.',
                  }),
                );
              return complete(
                tool('fail-parent', 'emit_result', {
                  outcome: 'failed',
                  summary: 'Parent failed after child failure.',
                }),
              );
            }
            if (input.sessionId === `agent:executor:${failedChild.id}`) {
              failedChildCalls += 1;
              if (failedChildCalls === 1) {
                failedRunningVersion = cards.read(failedChild.id)!.version_seq;
                throw permanentFailure(input);
              }
              throw new Error('Failed child received an unexpected extra turn.');
            }
            if (input.sessionId === `agent:executor:${sibling.id}`) {
              siblingCalls += 1;
              if (siblingCalls === 1) {
                siblingAdmitted.resolve();
                await releaseSibling.promise;
                return complete(
                  tool('write-b', 'write', {
                    path: `record:///status.md?card=${sibling.id}`,
                    content: 'B complete.',
                  }),
                );
              }
              return complete(
                tool('done-b', 'emit_result', { outcome: 'done', summary: 'B complete.' }),
              );
            }
            throw new Error(`Unexpected provider session '${input.sessionId}'.`);
          },
        ),
      ),
    };
    const supervisor = runtime(projectRoot, cards, provider);
    const started = await supervisor.startProject();
    if (!started.started) throw new Error('Run was not accepted.');
    await parentAfterRejectedRetry.promise;
    expect(supervisor.getStatus().currentCardId).toBe(parent.id);
    expect(supervisor.getRuntimeState()?.current_card_id).toBe(parent.id);

    const ownership = supervisor as unknown as RuntimeOwnership;
    const failed = cards.read(failedChild.id)!;
    expect(failed).toMatchObject({
      version_seq: failedRunningVersion + 1,
      lifecycle: {
        status: 'failed',
        result: {
          kind: 'runtime-failure',
          summary: expect.stringContaining('authentication failed permanently'),
        },
        error: expect.stringContaining('authentication failed permanently'),
      },
    });
    expect(failureToolResult).toEqual({
      success: true,
      data: {
        card_id: failedChild.id,
        outcome: 'failed',
        result: {
          kind: 'runtime-failure',
          summary: expect.stringContaining('authentication failed permanently'),
        },
      },
    });
    const persistedFailure = readConversation(projectRoot, `agent:planner:${parent.id}`).sourceRows.find(
      (row) => row.kind === 'tool_result' && row.tool_call_id === 'activate-a',
    )!;
    expect(persistedFailure.content).toBe(failureToolResultContent);
    expect(JSON.parse(persistedFailure.content)).toEqual(failureToolResult);
    expect(JSON.parse(persistedFailure.content).data).not.toHaveProperty('summary');
    expect(persistedFailure.context_policy).toMatchObject({
      kind: 'tool_result',
      result_content_sha256: sha256Hex(persistedFailure.content),
    });
    expect(rejectedRetryToolResult).toEqual({
      success: false,
      error: `Card '${failedChild.id}' in status 'failed' is not activatable.`,
    });
    expect(ownership.activationOwners.has(failedChild.id)).toBe(false);
    expect([...ownership.activationOwners.keys()]).toEqual(['project', parent.id]);
    expect(supervisor.getActorRuntimeReadModel().cards.map(({ cardId }) => cardId)).toEqual([
      'project',
      parent.id,
    ]);
    expect(
      history(cards, failedChild.id).filter(
        (entry) => entry.change_reason === 'terminal lifecycle commit',
      ),
    ).toHaveLength(1);

    continueParent.resolve();
    await siblingAdmitted.promise;
    expect(supervisor.getStatus().currentCardId).toBe(sibling.id);
    expect(supervisor.getRuntimeState()?.current_card_id).toBe(sibling.id);
    const runningChain = selectLinkedRunningChain(cards).map((card) => card.id);
    expect(runningChain).toEqual(['project', parent.id, sibling.id]);
    expect(cards.read(failedChild.id)?.lifecycle.status).toBe('failed');
    expect(ownership.activationOwners.has(failedChild.id)).toBe(false);
    expect(ownership.activationOwners.get(sibling.id)?.cardId).toBe(sibling.id);
    const cardProjection = new CardsReadModelService(projectRoot, cards, supervisor).getCard(
      failedChild.id,
    );
    if ('statusCode' in cardProjection) throw new Error('expected card projection');
    expect(cardProjection.body.card.lifecycle.status).toBe('failed');
    expect(
      supervisor
        .getActorRuntimeReadModel()
        .cards.some((card) => card.cardId === failedChild.id && card.actorState === 'running'),
    ).toBe(false);

    releaseSibling.resolve();
    await waitUntil(() => supervisor.getStatus().status === 'stopped');
    expect(cards.read(failedChild.id)).toMatchObject({
      lifecycle: { status: 'failed', result: { kind: 'runtime-failure' } },
    });
    expect(failedChildCalls).toBe(1);
    expect(
      history(cards, failedChild.id).filter(
        (entry) => entry.change_reason === 'terminal lifecycle commit',
      ),
    ).toHaveLength(1);
    expect(cards.read(parent.id)).toMatchObject({
      lifecycle: {
        status: 'failed',
        result: { kind: 'workflow-result', summary: 'Parent failed after child failure.' },
      },
    });
    expect(cards.read('project')).toMatchObject({
      lifecycle: {
        status: 'failed',
        result: { kind: 'workflow-result', summary: 'Project failed after child failure.' },
      },
    });
    expect(selectLinkedRunningChain(cards)).toEqual([]);
    expect(ownership.activationOwners.size).toBe(0);
    expect(supervisor.getRuntimeState()).toBeNull();
  }, 30_000);

  it('constructs a fresh actor when a failed child is changed and autonomously retried', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-failed-child-changed-retry-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const cards = new CardService(projectRoot);
    const child = cards.create({
      type: 'doc',
      parent: 'project',
      title: 'Retry child',
      bootstrap_content: 'Fail, change, and retry',
      created_by: 'planner',
    });
    cards.setStatus('project', 'running');
    const retryAdmitted = deferred<void>();
    const releaseRetry = deferred<void>();
    let projectCalls = 0;
    let childCalls = 0;
    let firstActivationResult: unknown;
    const provider = {
      projectProviderExchange: jest.fn(),
      ...scriptedAdmissionProvider(
        jest.fn(async (input: LlmInvocationInput): Promise<ProviderTurnCompletion> => {
          if (input.sessionId === 'agent:planner:project') {
            projectCalls += 1;
            if (projectCalls === 1)
              return complete(tool('activate-child-first', 'activate_card', { instructions: 'Complete the scoped child task with current evidence.', card_id: child.id }));
            if (projectCalls === 2) {
              const row = [...input.providerConversation.messages]
                .reverse()
                .find(
                  (message) =>
                    message.kind === 'tool_result' &&
                    message.tool_call_id === 'activate-child-first',
                );
              firstActivationResult = row ? JSON.parse(row.content) : null;
              return complete(
                tool('edit-failed-child', 'edit_card', {
                  card_id: child.id,
                  title: 'Retry child changed',
                }),
              );
            }
            if (projectCalls === 3)
              return complete(
                tool('activate-child-second', 'activate_card', { instructions: 'Complete the scoped child task with current evidence.', card_id: child.id }),
              );
            if (projectCalls === 4)
              return complete(
                tool('write-project-status', 'write', {
                  path: 'record:///status.md?card=project',
                  content: 'Changed child retry complete.',
                }),
              );
            if (projectCalls === 5) return complete(tool('assess-project', 'emit_result', { outcome: 'assess_completion', summary: 'Changed retry ready for objective reconciliation.' }));
            if (projectCalls === 6) return complete(tool('project-objective-status', 'write', { path: 'record:///status.md?card=project', content: 'Finite retry objective fulfilled by original changed child and its successful current evidence. No outstanding acceptance or remaining scope.' }));
            return complete(
              tool('complete-project', 'emit_result', {
                outcome: 'complete_direct',
                summary: 'Project complete after changed retry.',
              }),
            );
          }
          if (input.sessionId === `agent:executor:${child.id}`) {
            childCalls += 1;
            if (childCalls === 1) throw permanentFailure(input);
            if (childCalls === 2) {
              retryAdmitted.resolve();
              await releaseRetry.promise;
              return complete(
                tool('write-child-status', 'write', {
                  path: `record:///status.md?card=${child.id}`,
                  content: 'Retry succeeded.',
                }),
              );
            }
            if (childCalls === 3)
              return complete(
                tool('complete-child', 'emit_result', {
                  outcome: 'done',
                  summary: 'Changed child completed.',
                }),
              );
          }
          throw new Error(`Unexpected provider session '${input.sessionId}'.`);
        }),
      ),
    };
    const supervisor = runtime(projectRoot, cards, provider);
    const ownership = supervisor as unknown as RuntimeOwnership;
    const started = await supervisor.startProject();
    if (!started.started) throw new Error('Run was not accepted.');

    await retryAdmitted.promise;
    expect(firstActivationResult).toEqual({
      success: true,
      data: {
        card_id: child.id,
        outcome: 'failed',
        result: {
          kind: 'runtime-failure',
          summary: expect.stringContaining('authentication failed permanently'),
        },
      },
    });
    expect(cards.read(child.id)).toMatchObject({
      title: 'Retry child changed',
      lifecycle: { status: 'running' },
    });
    expect(ownership.activationOwners.get(child.id)?.cardId).toBe(child.id);
    expect(supervisor.getStatus().currentCardId).toBe(child.id);
    releaseRetry.resolve();

    await waitUntil(() => supervisor.getStatus().status === 'stopped');
    expect(cards.read(child.id)).toMatchObject({
      title: 'Retry child changed',
      lifecycle: {
        status: 'done',
        result: { kind: 'workflow-result', summary: 'Changed child completed.' },
      },
    });
    expect(
      history(cards, child.id).filter(
        (entry) => entry.change_reason === 'terminal lifecycle commit',
      ),
    ).toHaveLength(2);
    expect(childCalls).toBe(3);
    expect(ownership.activationOwners.size).toBe(0);
  });

  it('selects cleanup failure after accepted executor terminal handling as the only terminal publication', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-cleanup-failure-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const cards = new CardService(projectRoot);
    const child = cards.create({
      type: 'doc',
      parent: 'project',
      title: 'Cleanup',
      bootstrap_content: 'Fail cleanup',
      created_by: 'planner',
    });
    cards.setStatus('project', 'running');
    const initialVersion = cards.read(child.id)!.version_seq;
    const registry = new ManagedProcessGroupRegistry();
    const runtimeProcessRootScope = registry.createContainerScope(
      registry.rootScope,
      'runtime-cards',
    );
    const processRunner = new ProcessRunner(projectRoot, registry, testApplicationFatalPort);
    jest
      .spyOn(processRunner, 'closeAndTerminateDirectScope')
      .mockResolvedValue({
        selected: ['cleanup'],
        stopped: [],
        failed: [{ groupId: 'cleanup', state: 'unconfirmed', diagnostic: 'cleanup exploded' }],
      });
    let executorCalls = 0;
    let plannerCalls = 0;
    const provider = scriptedAdmissionProvider(
      jest.fn(async (input: LlmInvocationInput, signal: AbortSignal) => {
        if (input.agentName === 'planner') {
          plannerCalls += 1;
          if (plannerCalls === 1)
            return complete(tool('activate-cleanup-child', 'activate_card', { instructions: 'Complete the scoped child task with current evidence.', card_id: child.id }));
          if (plannerCalls === 2)
            return complete(
              tool('write-project-failure', 'write', {
                path: 'record:///status.md?card=project',
                content: 'Child cleanup failed.',
              }),
            );
          return complete(
            tool('fail-project', 'emit_result', {
              outcome: 'failed',
              summary: 'Child cleanup failed.',
            }),
          );
        }
        if (input.agentName === 'executor')
          return complete(
            ++executorCalls === 1
              ? tool('write', 'write', {
                  path: `record:///status.md?card=${child.id}`,
                  content: 'Accepted output.',
                })
              : tool('accepted', 'emit_result', {
                  outcome: 'done',
                  summary: 'Accepted before cleanup.',
                }),
          );
        return new Promise<ProviderTurnCompletion>((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
        );
      }),
    );
    const supervisor = runtime(projectRoot, cards, provider, {
      processRunner,
      runtimeProcessRootScope,
    });
    const started = await supervisor.startProject();
    if (!started.started) throw new Error('Run was not accepted.');
    await waitUntil(() => cards.read(child.id)?.lifecycle.status === 'failed');
    await waitUntil(
      () => !(supervisor as unknown as RuntimeOwnership).activationOwners.has(child.id),
    );

    expect(cards.read(child.id)).toMatchObject({
      version_seq: initialVersion + 2,
      lifecycle: {
        status: 'failed',
        result: { kind: 'runtime-failure', summary: 'cleanup: unconfirmed: cleanup exploded' },
        error: 'cleanup: unconfirmed: cleanup exploded',
      },
    });
    expect(
      history(cards, child.id).filter(
        (entry) => entry.change_reason === 'terminal lifecycle commit',
      ),
    ).toHaveLength(1);
    expect(cards.readRecordCurrent(child.id, 'status.md')).toMatchObject({
      kind: 'found',
      value: { projection: { accepted: { content: 'Accepted output.' }, state: 'closed' } },
    });
    const terminalRows = readConversation(
      projectRoot,
      `agent:executor:${child.id}`,
    ).physicalRows.filter((row) => row.tool_call_id === 'accepted');
    expect(terminalRows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'tool_result',
          content: '{"data":{"accepted":true},"success":true}',
        }),
      ]),
    );
    expect((supervisor as unknown as RuntimeOwnership).activationOwners.has(child.id)).toBe(false);
    await waitUntil(() => supervisor.getStatus().status === 'stopped');
  });

  it('publishes one failed lifecycle for malformed provider failure metadata through the real processor stack', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-malformed-provider-failure-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const cards = new CardService(projectRoot);
    cards.setStatus('project', 'running');
    const runningVersion = cards.read('project')!.version_seq;
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const supervisor = runtime(
      projectRoot,
      cards,
      scriptedAdmissionProvider(async () => {
        throw new Error('malformed provider envelope');
      }),
    );
    const started = await supervisor.startProject();
    if (!started.started) throw new Error('Run was not accepted.');
    await waitUntil(() => supervisor.getStatus().status === 'stopped');

    expect(cards.read('project')).toMatchObject({
      lifecycle: {
        status: 'failed',
        result: { kind: 'runtime-failure', summary: 'malformed provider envelope' },
        error: 'malformed provider envelope',
      },
    });
    expect(cards.read('project')!.version_seq).toBeGreaterThan(runningVersion);
    expect(
      history(cards, 'project').filter(
        (entry) => entry.change_reason === 'terminal lifecycle commit',
      ),
    ).toHaveLength(1);
    expect((supervisor as unknown as RuntimeOwnership).activationOwners.size).toBe(0);
    consoleError.mockRestore();
  });
});
