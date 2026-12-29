import { afterEach, expect, it, jest } from '@jest/globals';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProviderTurnCompletion } from '../../../src/contracts/index.js';
import type { CardActivationOutcome } from '../../../src/contracts/tool-api.js';
import type { ChildInvocationLease } from '../../../src/runtime/actors/child-invocation-wait.js';
import type { ToolSlot } from '../../../src/runtime/actors/llm-actor.js';
import type { LlmToolInvocationContext } from '../../../src/runtime/actors/executing-llm-snapshot.js';
import type { InvocationSurface } from '../../../src/tools/invocation.js';
import type { PlannerChildControlPort } from '../../../src/runtime/actors/card-activation-owner.js';

type Read = (
  fd: number,
  buffer: Buffer,
  offset: number,
  length: number,
  position: null,
  cb: (err: NodeJS.ErrnoException | null, n: number, data: Buffer) => void,
) => void;
const read = jest.fn<Read>(fs.read);
const renameSync = jest.fn(fs.renameSync);
const fsyncSync = jest.fn(fs.fsyncSync);
jest.unstable_mockModule('node:fs', () => ({ ...fs, read, renameSync, fsyncSync }));
const { initProjectTree, CardService, TEST_RUNTIME_WORKFLOWS } = await import('../../helpers/canonical-project.js');
const { compileProjectWorkflows } = await import('../../../src/runtime/card-process/card-process-config.js');
const { typedPromptRoot } = await import('../../helpers/system-template-config.js');
const { TEST_SAIVAGE_CONFIG } = await import('../../helpers/test-saivage-config.js');
const { createSupervisorRuntimeApi } = await import('../../../src/runtime/actors/supervisor-runtime-api.js');
const { CardActivationOwner } = await import('../../../src/runtime/actors/card-activation-owner.js');
const { RuntimeStoppedInterruption } = await import('../../../src/runtime/actors/runtime-stopped-interruption.js');
const { appendActivationMarker } = await import('../../../src/runtime/actors/conversation-session.js');
const { scriptedAdmissionProvider, testCompactor, unusedSummarizerProvider } =
  await import('../../helpers/llm-test-helpers.js');
const { testApplicationFatalPort, testApplicationFatalDelivery } = await import('../../helpers/test-application-fatal-port.js');
const { testWorkspaceAuthority, testPlannerAuthority } =
  await import('../../helpers/capability-grants.js');
const { TEST_SELECTED_CONFIG_PATH } = await import('../../helpers/workspace-selected-config.js');
const { workflowResult } = await import('../../helpers/workflow-result.js');
const { deferred } = await import('../../../src/runtime/actors/deferred.js');
const { ConversationLLMActor } = await import('../../../src/runtime/actors/llm-actor.js');
const { RuntimeGate } = await import('../../../src/runtime/runtime-gate.js');
const { runToolBatch } = await import('../../../src/runtime/actors/tool-batch.js');
const { readConversation } = await import('../../../src/persistence/conversation-file.js');
const { prepareCompaction } = await import('../../../src/runtime/actors/compaction/compactor.js');
const { buildPreparedInvocationContext, compileInvocationToolContract } =
  await import('../../../src/runtime/actors/context/context-blocks.js');
const { workspaceToolBinders, globalWorkspaceObservationToolBinders } =
  await import('../../../src/tools/workspace-provider.js');
const { plannerControlToolBinders } =
  await import('../../../src/tools/planner-control-provider.js');
const { llmToolDefinition, defineTool, executedToolOutcome, OPERATIONAL_RESULT_POLICY_TEMPLATE } =
  await import('../../../src/tools/invocation.js');
const { toolSucceeded, toolFailed } = await import('../../../src/contracts/tool-result.js');
const { z } = await import('zod');

const roots: string[] = [];
afterEach(() => {
  read.mockReset().mockImplementation(fs.read);
  renameSync.mockReset().mockImplementation(fs.renameSync);
  fsyncSync.mockReset().mockImplementation(fs.fsyncSync);
  while (roots.length) fs.rmSync(roots.pop()!, { recursive: true, force: true });
});
const sessionId = 'agent:planner:project';
const file = ['read', { path: 'a.txt' }] as const;
const child = ['activate_card', { card_id: 'card-a', instructions: 'work' }] as const;
const probe = ['probe', {}] as const;
const restart = ['restart_child_conversation', { card_id: 'card-a', agent_name: 'executor' }] as const;
const target = 'agent:executor:card-a';
const inputId = '00000000-0000-4000-8000-000000000001';
const configured = structuredClone(TEST_SAIVAGE_CONFIG);
configured.agents.planner!.capabilities.grants.push({
  tools: [restart[0]], resources: [{ kind: 'card', scopes: ['children'] }],
});
const restartWorkflows = compileProjectWorkflows(configured, { defaultPromptRoot: typedPromptRoot });
async function fixture(calls: readonly (readonly [string, object])[]) {
  const projectRoot = fs.mkdtempSync(join(tmpdir(), 'batch-'));
  roots.push(projectRoot);
  initProjectTree(projectRoot);
  fs.writeFileSync(join(projectRoot, 'a.txt'), 'before');
  const store = new CardService(projectRoot);
  const restartChildConversation = jest.fn<PlannerChildControlPort['restartChildConversation']>();
  const withRestart = calls.some(([name]) => name === restart[0]);
  const authority = withRestart
    ? { anchorCardId: 'project', tools: restartWorkflows.agents.get('planner')!.tools }
    : testPlannerAuthority();
  if (withRestart) {
    store.create({ type: 'code', parent: 'project', title: 'Child', bootstrap_content: 'Brief', created_by: 'analyst' });
    store.setStatus('project', 'running');
    for (const [agent_name, card_id] of [['planner', 'project'], ['executor', 'card-a']] as const)
      appendActivationMarker({ projectRoot }, `agent:${agent_name}:${card_id}`, {
        event: 'activation_open', agent_name, card_id, input_id: inputId,
        instructions: { kind: 'unavailable', reason: 'not_recorded' },
      });
  }
  const tools = workspaceToolBinders
    .filter((b) => ['read', 'grep', 'glob', 'write'].includes(b.name))
    .map((b) =>
      b.bind({
        authority: testWorkspaceAuthority('project'),
        projectRoot,
        selectedConfigPath: TEST_SELECTED_CONFIG_PATH,
        agentName: 'planner',
        cardId: 'project',
        store,
      }),
    );
  const leases: ChildInvocationLease[] = [];
  const activation = jest.fn((invocation: ChildInvocationLease) => {
    leases.push(invocation);
    invocation.markAdmitted();
    return invocation.activation;
  });
  tools.push(
    ...plannerControlToolBinders
      .filter((b) => b.name === 'activate_card' || (withRestart && b.name === restart[0]))
      .map(b => b.bind({
        authority,
        agentName: 'planner',
        projectRoot,
        parentCardId: 'project',
        sessionId,
        store: { read: () => ({ id: 'card-a', type: 'code' }) } as unknown as InstanceType<
          typeof CardService
        >,
        parentControl: {
          activateChild: ({ invocation }) => activation(invocation),
          cancelChild: jest.fn<never>(),
          reopenChild: jest.fn<never>(),
          restartChildConversation,
        },
        childActivationTypes: new Set(['code']),
        childCreationTypes: new Set(),
      })),
  );
  const execute = jest.fn(async (_context: LlmToolInvocationContext) =>
    executedToolOutcome('none', toolSucceeded()),
  );
  tools.push(
    defineTool({
      name: 'probe',
      description: 'probe',
      inputSchema: z.object({}),
      resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
      executor: (_, __, ctx) => execute(ctx as LlmToolInvocationContext),
    }),
  );
  const surface: InvocationSurface = {
    agentName: 'planner',
    tools: new Map(tools.map((t) => [t.name, t])),
    providers: [],
  };
  const contracts = tools.map((t) =>
    compileInvocationToolContract(llmToolDefinition(t), t.resultPolicyTemplate),
  );
  const complete = jest
    .fn<() => Promise<ProviderTurnCompletion>>()
    .mockResolvedValueOnce({
      chatFinishControl: 'tool_stop',
      provider_exchanges: [],
      result: {
        kind: 'tool_calls',
        tool_calls: calls.map(([name, args], i) => ({
          id: `c${i}`,
          type: 'function',
          function: { name, arguments: JSON.stringify(args) },
        })),
      },
    })
    .mockResolvedValueOnce({
      chatFinishControl: 'normal_stop',
      provider_exchanges: [],
      result: { kind: 'message', content: 'done' },
    });
  const changed = jest.fn<() => void>();
  const llm = new ConversationLLMActor({
    purpose: { kind: 'autonomous-card', cardId: 'project' },
    gate: new RuntimeGate(),
    agentId: sessionId,
    conversations: {
      projectRoot,
      changes: { conversationChanged: changed, agentMembershipChanged: jest.fn() },
    },
    provider: scriptedAdmissionProvider(complete),
    compactor: testCompactor,
    summarizerProvider: unusedSummarizerProvider,
    fatalPort: testApplicationFatalPort,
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
    80000,
    2000,
  );
  const controller = new AbortController();
  const turn = await llm.turn(
    {
      inputId,
      agentId: sessionId,
      sessionId,
      agentName: 'planner',
      systemPrompt: 'system',
      providerConversation: { sourceSessionId: sessionId, messages: [] },
      tools: contracts.map((c) => c.providerDefinition),
      compiledToolContracts: contracts,
      terminalToolNames: [],
      modelParams: { temperature: 0 },
      preparedCompaction,
      preparedContext: buildPreparedInvocationContext({
        instructionText: 'system',
        terminalToolNames: [],
        compiledTools: contracts,
        stableBlocks: [],
        preparedCompaction,
      }),
      capabilityRequest: { requiresTools: true },
      routePass: {
        kind: 'ordinary',
        candidateChain: [{ provider: 'test', account: null, model: 'fixture' }],
      },
    },
    controller.signal,
    jest.fn(),
  );
  if (turn.type !== 'tool_turn') throw new Error('Expected tool turn');
  changed.mockClear();
  const afterAppend = jest.fn<() => void>();
  const hook = jest.fn(() => ({ messages: [], afterAppend }));
  const published = jest.fn((slot: ToolSlot) => slot.index);
  const run = () =>
    runToolBatch({
      llm,
      turn,
      signal: controller.signal,
      surface,
      prepare: (slot) => ({ args: JSON.parse(slot.toolCallArguments) }),
      assertCurrent: () => controller.signal.throwIfAborted(),
      hook,
      published,
    });
  const history = () => readConversation(projectRoot, sessionId);
  const results = () => history().sourceRows.filter((r) => r.kind === 'tool_result');
  const cancel = (reason: Error) => {
    llm.requestGracefulCancellation(reason);
    controller.abort(reason);
  };
  return {
    projectRoot, store, restartChildConversation,
    llm,
    turn,
    surface,
    controller,
    history,
    results,
    run,
    cancel,
    complete,
    changed,
    published,
    afterAppend,
    hook,
    execute,
    leases,
    activation,
  };
}

async function restartFixture(calls: Parameters<typeof fixture>[0]) {
  const f = await fixture(calls);
  const { projectRoot, store } = f;
  const selected = jest.fn<() => void>();
  const publicationOutcomeUnknown = jest.fn(testApplicationFatalPort.publicationOutcomeUnknown);
  const supervisor = createSupervisorRuntimeApi({
    actorStore: store, projectRoot, runtimeGate: new RuntimeGate(), fatalPort: { publicationOutcomeUnknown },
    conversations: { projectRoot, changes: { conversationChanged: selected, agentMembershipChanged: jest.fn() } },
    workflows: restartWorkflows,
  } as never);
  const parent = new CardActivationOwner({
    card: store.read('project')!, activationId: 'owner', entry: 'BACKLOG', phase: 'prepared_root',
    processor: {
      processPosition: () => ({ kind: 'node', cardType: 'project', stateId: 'node:plan', executionOrdinal: 1 }),
      canInterruptNode: () => true,
      executingLlmSnapshot: () => ({ sessionId, activity: f.llm.executingActivity() }),
    } as never,
  });
  parent.phase = 'active';
  const internals = supervisor as unknown as {
    activationOwners: Map<string, InstanceType<typeof CardActivationOwner>>;
    status: string;
    halt: unknown;
    boundParentControl(parent: string, activation: string): PlannerChildControlPort;
  };
  internals.status = 'running';
  internals.activationOwners.set('project', parent);
  const port = internals.boundParentControl('project', parent.activationId);
  f.restartChildConversation.mockImplementation(port.restartChildConversation);
  return { ...f, selected, publicationOutcomeUnknown, internals };
}

it('does not enter restart dispatch on a stopped signal', async () => {
  const f = await restartFixture([restart]);
  const stop = new RuntimeStoppedInterruption();
  f.controller.abort(stop);
  await expect(f.run()).rejects.toBe(stop);
  expect(f.restartChildConversation).not.toHaveBeenCalled();
  expect(f.selected).not.toHaveBeenCalled();
  expect(f.results()).toHaveLength(0);
});

it('serializes selection between reads, then denies duplicate restart and skips later effects', async () => {
  const f = await restartFixture([file, restart, file, restart, child, probe]);
  const held = holdRead();
  const run = f.run();
  await held.entered;
  expect(f.restartChildConversation).not.toHaveBeenCalled();
  held.release();
  await run;
  expect(f.selected).toHaveBeenCalledTimes(1);
  expect(f.activation).not.toHaveBeenCalled();
  expect(f.execute).not.toHaveBeenCalled();
  expect(f.results().map(r => JSON.parse(r.content).success)).toEqual([true, true, true, false, false, false]);
  expect(JSON.parse(f.results()[1]!.content).data).toMatchObject({ session_id: target, segment_version: 2 });
  expect(f.results()[4]!.context_policy).toMatchObject({ settlement_origin: 'rejected_before_execution' });
});

it.each(['before', 'after'])('keeps selection across interruption %s parent receipt and fresh startup without replay', async timing => {
  const f = await restartFixture([restart, probe]);
  const stop = new RuntimeStoppedInterruption();
  const interrupt = () => f.controller.abort(stop);
  if (timing === 'before') f.selected.mockImplementationOnce(interrupt);
  else f.changed.mockImplementationOnce(interrupt);
  await expect(f.run()).rejects.toBe(stop);
  expect(f.results()).toHaveLength(timing === 'before' ? 0 : 1);
  const { projectRoot } = f;
  const boundary = readConversation(projectRoot, target);
  expect(boundary).toMatchObject({ segmentVersion: 2, physicalRows: [] });
  const fresh = createSupervisorRuntimeApi({
    actorStore: new CardService(projectRoot), projectRoot, runtimeGate: new RuntimeGate(),
    processIdentity: { pid: 1, startedAt: '2026-08-10T00:00:00.000Z' },
    fatalPort: testApplicationFatalPort, workflows: TEST_RUNTIME_WORKFLOWS, conversations: { projectRoot },
  } as never);
  await fresh.start();
  expect(fresh.getStatus()).toMatchObject({ status: 'stopped' });
  expect(readConversation(projectRoot, target)).toEqual(boundary);
  expect(f.history().outstandingCalls).toHaveLength(0);
  const [receipt, skipped] = f.results().map(r => JSON.parse(r.content));
  expect(receipt.success).toBe(timing === 'after');
  if (timing === 'before') expect(receipt).toMatchObject({ data: { outcome_unknown: true } });
  expect(skipped).toMatchObject({ success: false, data: { outcome_unknown: true } });
  expect(f.restartChildConversation).toHaveBeenCalledTimes(1);
  expect(f.execute).not.toHaveBeenCalled();
  expect(f.complete).toHaveBeenCalledTimes(1);
});

it('routes actual index rename uncertainty through Supervisor fatal before hints, halt or parent publication', async () => {
  const f = await restartFixture([restart, probe]);
  renameSync.mockClear().mockImplementation((from, to) => {
    if (String(to).endsWith('/index.json')) throw new Error('injected rename');
    fs.renameSync(from, to);
  });
  await expect(f.run()).rejects.toBe(testApplicationFatalDelivery);
  expect(f.publicationOutcomeUnknown).toHaveBeenCalledTimes(1);
  expect(renameSync).toHaveBeenCalledTimes(2);
  expect(f.internals.halt).toBeNull();
  expect(f.selected).not.toHaveBeenCalled();
  expect(f.changed).not.toHaveBeenCalled();
  expect(f.execute).not.toHaveBeenCalled();
});

it('delivers parent result append uncertainty fatally without another tool, publication or continuation', async () => {
  const f = await restartFixture([restart, probe]);
  f.selected.mockImplementationOnce(() => {
    fsyncSync.mockClear().mockImplementationOnce(() => { throw new Error('injected append sync'); });
  });
  await expect(f.run()).rejects.toBe(testApplicationFatalDelivery);
  expect(fsyncSync).toHaveBeenCalledTimes(1);
  expect(f.selected).toHaveBeenCalledTimes(1);
  expect(f.changed).not.toHaveBeenCalled();
  expect(f.execute).not.toHaveBeenCalled();
  expect(f.complete).toHaveBeenCalledTimes(1);
});

function holdRead() {
  const entered = deferred<void>();
  const release = deferred<Error | undefined>();
  const finished = deferred<void>();
  read.mockImplementationOnce((fd, buffer, offset, length, position, cb) => {
    entered.resolve();
    fs.read(fd, buffer, offset, length, position, (err, n, data) => {
      void release.promise.then((fault) => {
        cb(fault ?? err, n, data);
        finished.resolve();
      });
    });
  });
  return {
    entered: entered.promise,
    release: (error?: Error) => release.resolve(error),
    finished: finished.promise,
  };
}

it('overlaps only two actual descriptor reads, publishes in order, and serializes write then read', async () => {
  const f = await fixture([
    file,
    ['read', { path: 'a.txt', position: { kind: 'lines', start_line: 1, end_line: 1 } }],
    file,
    ['write', { path: 'a.txt', content: 'after' }],
    file,
  ]);
  const a = holdRead(),
    b = holdRead();
  const pending = f.run();
  await Promise.all([a.entered, b.entered]);
  expect(read).toHaveBeenCalledTimes(2);
  b.release();
  await b.finished;
  await new Promise((resolve) => setImmediate(resolve));
  expect(f.changed).not.toHaveBeenCalled();
  expect(f.results()).toHaveLength(0);
  expect(new Set(read.mock.calls.map(([fd]) => fd)).size).toBe(2);
  expect(read.mock.calls.filter(([, , offset]) => offset === 0)).toHaveLength(2);
  const publications: number[] = [];
  f.changed.mockImplementation(() => {
    publications.push(f.results().length);
  });
  a.release();
  await expect(pending).resolves.toMatchObject({ type: 'result' });
  expect(publications).toEqual([2, 3, 4, 5, 5, 5]);
  expect(f.results().map((r) => r.tool_call_id)).toEqual(['c0', 'c1', 'c2', 'c3', 'c4']);
  expect(f.results()[2]!.content).toContain('before');
  expect(f.results()[4]!.content).toContain('after');
  expect(f.complete).toHaveBeenCalledTimes(2);
  expect(f.hook).toHaveBeenCalledTimes(1);
  expect(f.afterAppend).toHaveBeenCalledTimes(1);
  expect(f.published.mock.results.map((r) => r.value)).toEqual([0, 1, 2, 3, 4]);
});

it('retains the successful peer after an ordinary failure, skipping untouched calls', async () => {
  const f = await fixture([['read', { path: 'missing' }], file, probe]);
  await f.run();
  expect(f.execute).not.toHaveBeenCalled();
  expect(f.results().map((r) => JSON.parse(r.content).success)).toEqual([false, true, false]);
  expect(f.results()[2]!.context_policy).toMatchObject({
    settlement_origin: 'rejected_before_execution',
  });
  expect(f.history().outstandingCalls).toHaveLength(0);
});

it('does not enter a second read if the first launch synchronously cancels the turn', async () => {
  const f = await fixture([file, file, probe]);
  const reason = new Error('between launches');
  read.mockImplementationOnce((...args) => {
    f.cancel(reason);
    fs.read(...args);
  });
  await expect(f.run()).rejects.toBe(reason);
  expect(f.results().map((r) => JSON.parse(r.content).success)).toEqual([true, false, false]);
  expect(f.results()[1]!.context_policy).toMatchObject({
    settlement_origin: 'rejected_before_execution',
  });
  expect(f.execute).not.toHaveBeenCalled();
  expect(f.afterAppend).not.toHaveBeenCalled();
});

it('does not run the final afterAppend or arm again on cancellation by the result observer', async () => {
  const f = await fixture([probe, probe]);
  const reason = new Error('final observer');
  f.changed.mockImplementation(() => {
    if (f.results().length === 2) f.cancel(reason);
  });
  await expect(f.run()).rejects.toBe(reason);
  expect(f.published).toHaveBeenCalledTimes(2);
  expect(f.hook).toHaveBeenCalledTimes(1);
  expect(f.afterAppend).not.toHaveBeenCalled();
  expect(f.complete).toHaveBeenCalledTimes(1);
});

it('does not enter the writer if hard revocation occurs inside the continuation hook', async () => {
  const f = await fixture([probe, probe]);
  const reason = new Error('disposed before publication');
  f.hook.mockImplementationOnce(() => {
    f.llm.dispose(reason);
    return { messages: [], afterAppend: f.afterAppend };
  });
  await expect(f.run()).rejects.toBe(reason);
  expect(f.results()).toHaveLength(1);
  expect(f.history().outstandingCalls).toHaveLength(1);
  expect(f.afterAppend).not.toHaveBeenCalled();
  expect(f.complete).toHaveBeenCalledTimes(1);
});

it('keeps the delivered child result on graceful cancellation while held and skips the next effect', async () => {
  const f = await fixture([child, probe]);
  const pending = f.run();
  const lease = f.leases[0]!;
  const reason = new Error('child cancellation');
  f.cancel(reason);
  lease.markSettling();
  lease.markReleased();
  expect(lease.isConsumable()).toBe(false);
  lease.deliverOutcome({ status: 'done', summary: 'done', result: workflowResult('DONE', 'done') });
  await expect(pending).rejects.toBe(reason);
  expect(f.results().map((r) => JSON.parse(r.content).success)).toEqual([true, false]);
  expect(f.execute).not.toHaveBeenCalled();
  await expect(f.llm.join()).resolves.toEqual({ status: 'joined' });
});

it('never selects a produced image after cancellation and records the entered failure', async () => {
  const f = await fixture([probe, probe]);
  const reason = new Error('before image publication');
  f.execute.mockImplementationOnce(async () => {
    f.cancel(reason);
    return {
      ...executedToolOutcome('none', toolSucceeded()),
      producedContent: {
        projectRoot: f.llm.conversations.projectRoot,
        blocks: [
          {
            type: 'image',
            bytes: Buffer.from('not an image'),
            dimensions: { width: 1, height: 1 },
          },
        ],
      },
    };
  });
  await expect(f.run()).rejects.toBe(reason);
  expect(f.results()[0]!.context_policy).toMatchObject({ settlement_origin: 'execution_failed' });
  expect(f.results()[1]!.context_policy).toMatchObject({
    settlement_origin: 'rejected_before_execution',
  });
  expect(f.execute).toHaveBeenCalledTimes(1);
});

it('drains read faults in request order despite abort and leaves the whole failed wave outstanding', async () => {
  const f = await fixture([probe, file, file, probe]);
  const a = holdRead(),
    b = holdRead();
  const pending = f.run();
  await b.entered;
  const first = new Error('first'),
    second = new Error('second');
  b.release(second);
  await b.finished;
  f.cancel(new Error('abort'));
  a.release(first);
  await expect(pending).rejects.toBe(first);
  expect(f.results()).toHaveLength(1);
  expect(f.history().outstandingCalls).toHaveLength(3);
  expect(f.execute).toHaveBeenCalledTimes(1);
  expect(f.complete).toHaveBeenCalledTimes(1);
});

it.each(['graceful', 'hard'] as const)(
  'joins both actual reads through %s cancellation',
  async (mode) => {
    const f = await fixture([file, file, probe]);
    const a = holdRead(),
      b = holdRead();
    const pending = f.run();
    await b.entered;
    const reason = new Error('cancel');
    if (mode === 'hard') {
      f.llm.dispose(reason);
      f.controller.abort(reason);
    } else f.cancel(reason);
    const joined = jest.fn();
    const join = f.llm.join().then(joined);
    b.release();
    await b.finished;
    await new Promise((resolve) => setImmediate(resolve));
    expect(joined).not.toHaveBeenCalled();
    a.release();
    await expect(pending).rejects.toThrow();
    await join;
    expect(f.results().map((r) => JSON.parse(r.content).success)).toEqual(
      mode === 'hard' ? [] : [true, true, false],
    );
    expect(f.execute).not.toHaveBeenCalled();
    expect(f.hook).not.toHaveBeenCalled();
    expect(f.complete).toHaveBeenCalledTimes(1);
  },
);

it('rejects cloned turns and stale contexts, stops after reentrant cancellation during publication', async () => {
  const f = await fixture([probe, probe, probe]);
  expect(() => f.llm.waitingToolInput({ ...f.turn })).toThrow();
  await expect(
    f.llm.publishToolWave([
      {
        slot: { ...f.turn.slots[0]! },
        settlement: {
          kind: 'executed',
          execution: executedToolOutcome('none', toolFailed('invalid')),
        },
      },
    ]),
  ).rejects.toThrow();
  const reason = new Error('cancel');
  f.changed.mockImplementation(() => {
    if (f.results().length === 2) f.cancel(reason);
  });
  const pending = f.run();
  await expect(pending).rejects.toBe(reason);
  const [first, second] = f.execute.mock.calls;
  expect(first![0]).not.toBe(second![0]);
  expect(() => first![0].childInvocation.reserveChild('card-a')).toThrow();
  await expect(first![0].waits.waitExternal(Promise.resolve())).rejects.toThrow();
  expect(f.execute).toHaveBeenCalledTimes(2);
  expect(f.results()).toHaveLength(3);
  expect(f.complete).toHaveBeenCalledTimes(1);
});

it.each(['done', 'failed', 'blocked', 'cancelled', 'stopped'] as const)(
  'publishes consecutive child barriers before dispatch after %s',
  async (status) => {
    const f = await fixture([child, child, probe]);
    const pending = f.run();
    function deliver(lease: ChildInvocationLease, outcome: CardActivationOutcome) {
      lease.markSettling();
      lease.markReleased();
      lease.deliverOutcome(outcome);
    }
    const first = f.leases[0]!;
    expect(f.llm.executingActivity()).toMatchObject({
      mode: 'waiting',
      barrier: { relationship: { toolCallId: 'c0' } },
    });
    deliver(first, { status: 'done', summary: 'done', result: workflowResult('DONE', 'done') });
    await new Promise((resolve) => setImmediate(resolve));
    expect(f.results()).toHaveLength(1);
    const second = f.leases[1]!;
    expect(second).not.toBe(first);
    expect(f.llm.executingActivity()).toMatchObject({
      mode: 'waiting',
      barrier: { relationship: { toolCallId: 'c1' } },
    });
    expect(f.execute).not.toHaveBeenCalled();
    deliver(
      second,
      status === 'cancelled' || status === 'stopped'
        ? { status, summary: status }
        : {
            status,
            summary: status,
            result: workflowResult(
              status === 'failed' ? 'FAILED' : status === 'done' ? 'DONE' : 'BLOCKED',
              status,
            ),
          },
    );
    await pending;
    expect(f.execute).toHaveBeenCalledTimes(status === 'done' ? 1 : 0);
    expect(JSON.parse(f.results()[1]!.content).success).toBe(
      !['cancelled', 'stopped'].includes(status),
    );
    expect(f.results()).toHaveLength(3);
    expect(f.llm.executingActivity().mode).toBe('active');
    expect(f.complete).toHaveBeenCalledTimes(2);
  },
);

it('opts in only bound workspace observations on filesystem arguments', async () => {
  const f = await fixture([probe]);
  const global = globalWorkspaceObservationToolBinders
    .find((b) => b.name === 'read')!
    .bind({} as never);
  for (const definition of [global, f.surface.tools.get('read')!]) {
    expect(definition.concurrentRead?.({ path: 'a.txt' })).toBe(true);
    expect(definition.concurrentRead?.({ path: 'record:///brief.md?card=project' })).toBe(false);
    expect(definition.concurrentRead?.({ path: null })).toBe(false);
  }
  expect(f.surface.tools.get('grep')!.concurrentRead?.({ pattern: 'a' })).toBe(true);
  expect(f.surface.tools.get('glob')!.concurrentRead?.({ directory: 'record:///' })).toBe(false);
  expect(f.surface.tools.get('probe')!.concurrentRead).toBeUndefined();
  await f.run();
});
