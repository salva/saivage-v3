import type { ProviderTurnCompletion } from '../../../src/contracts/index.js';
import { TEST_SELECTED_CONFIG_PATH } from '../../helpers/workspace-selected-config.js';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { createObservedCollections } from '../../../src/retrieval/index.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createAppTerminalCoordinator } from '../../../src/boot/app.js';
import { createSupervisorRuntimeApi } from '../../../src/runtime/actors/supervisor-runtime-api.js';
import { testApplicationFatalPort } from '../../helpers/test-application-fatal-port.js';
import type { CardActivationOwner } from '../../../src/runtime/actors/card-activation-owner.js';
import { CardProcessActor } from '../../../src/runtime/actors/card-process-actor.js';
import { AgentExecutor } from '../../../src/runtime/actors/agent-executor.js';
import { NodeExecution as AgentNodeExecution } from '../../../src/runtime/actors/node-execution.js';
import { InternalActorError } from '../../../src/runtime/micro-actor/micro-actor.js';
import {
  ConversationLLMActor,
  type LLMProviderPort,
} from '../../../src/runtime/actors/llm-actor.js';
import { ActivationOperationTracker } from '../../../src/runtime/actors/invocation-lifecycle.js';
import { RuntimeStoppedInterruption } from '../../../src/runtime/actors/runtime-stopped-interruption.js';
import type { CardActivationOutcome } from '../../../src/contracts/tool-api.js';
import { CardService, initProjectTree } from '../../helpers/canonical-project.js';
import { testNotificationAuthority } from '../../helpers/capability-grants.js';
import { createTestProcessRunner } from '../../helpers/test-process-runner.js';
import { createTestPromptTemplateRegistry } from '../../helpers/prompt-template-registry.js';
import {
  scriptedAdmissionProvider,
  testAutonomousCompaction,
} from '../../helpers/llm-test-helpers.js';
import { RuntimeGate } from '../../../src/runtime/runtime-gate.js';
import { SummaryPolicyRefusalError } from '../../../src/runtime/actors/compaction/summarizer.js';
import { COMPACTION_SUMMARY_BLOCKED_SUMMARY } from '../../../src/schemas/index.js';
import type { CompactorPort } from '../../../src/runtime/actors/llm-actor.js';
import { readConversation } from '../../../src/persistence/conversation-file.js';

const roots: string[] = [];
afterEach(() => {
  jest.restoreAllMocks();
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true });
});

interface LaunchPlan {
  readonly owner: CardActivationOwner;
}
interface SupervisorInternals {
  activationOwners: Map<string, CardActivationOwner>;
  halt: { interruption: RuntimeStoppedInterruption; promise: Promise<void> } | null;
  beginStartProject(): Promise<{ accepted: true; launch: LaunchPlan } | { accepted: false }>;
  launchStartedProject(launch: LaunchPlan): unknown;
}

function harness(
  provider: LLMProviderPort = scriptedAdmissionProvider(
    async (_input: unknown, signal: AbortSignal) =>
      new Promise<never>((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
      ),
  ),
  compactor?: CompactorPort,
) {
  const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-actor-main-failure-'));
  roots.push(projectRoot);
  initProjectTree(projectRoot);
  const cards = new CardService(projectRoot);
  const processes = createTestProcessRunner(projectRoot);
  const actorFailure = new Error('actor-main invariant failure');
  let armed = false;
  let failureDelivered = false;
  const supervisor = createSupervisorRuntimeApi({
    retrieval: createObservedCollections(projectRoot),
    fatalPort: testApplicationFatalPort,
    ...testAutonomousCompaction,
    ...(compactor ? { compactor } : {}),
    runtimeGate: new RuntimeGate(),
    selectedConfigPath: TEST_SELECTED_CONFIG_PATH, projectRoot,
    actorStore: cards,
    provider,
    conversations: { projectRoot },
    freshness: {
      runtimeChanged() {
        if (
          armed &&
          !failureDelivered &&
          new Error().stack?.includes('CardProcessActor.onTransition')
        ) {
          failureDelivered = true;
          throw actorFailure;
        }
      },
      agentMembershipChanged() {},
    },
    processRunner: processes.processRunner,
    runtimeProcessRootScope: processes.runtimeProcessRootScope,
    promptTemplates: createTestPromptTemplateRegistry(),
  });
  const terminate = jest.spyOn(processes.processRunner, 'terminateScopeTree');
  return {
    projectRoot,
    supervisor,
    cards,
    actorFailure,
    terminate,
    armActorTransitionFailure() {
      armed = true;
      failureDelivered = false;
    },
  };
}

async function launchCapturingActivation(h: ReturnType<typeof harness>) {
  await h.supervisor.start();
  const internals = h.supervisor as unknown as SupervisorInternals;
  const prepared = await internals.beginStartProject();
  if (!prepared.accepted) throw new Error('test launch was rejected');
  const owner = prepared.launch.owner;
  void owner.settlement.promise.catch(() => undefined);
  const original = owner.processor.activate.bind(owner.processor);
  let activation!: Promise<Exclude<CardActivationOutcome, { status: 'cancelled' }>>;
  let activationInput!: Parameters<CardProcessActor['activate']>[0];
  let activationSignal!: AbortSignal;
  jest.spyOn(owner.processor, 'activate').mockImplementation((input, signal) => {
    activationInput = input;
    activationSignal = signal;
    return (activation = original(input, signal));
  });
  internals.launchStartedProject(prepared.launch);
  return { owner, activation, activationInput, activationSignal };
}

async function within<T>(promise: Promise<T>): Promise<T> {
  let timer!: NodeJS.Timeout;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error('Actor-main regression promise did not settle.')),
      1_000,
    );
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function waitForError(
  supervisor: ReturnType<typeof createSupervisorRuntimeApi>,
): Promise<void> {
  await within(
    (async () => {
      while (supervisor.getStatus().status !== 'error')
        await new Promise((resolve) => setTimeout(resolve, 5));
    })(),
  );
}

function fatalNotificationSpy(supervisor: ReturnType<typeof createSupervisorRuntimeApi>) {
  return jest.spyOn(
    supervisor as unknown as {
      onProcessorActorMainFailure(cardId: string, activationId: string, error: unknown): void;
    },
    'onProcessorActorMainFailure',
  );
}

describe('real CardProcess actor-main fatal containment', () => {
  it('preserves a claimed node consumer failure through actor-main delivery and containment', async () => {
    const h = harness();
    const child = h.cards.create({
      type: 'code',
      parent: 'project',
      title: 'Inactive child',
      bootstrap_content: 'Await activation',
      created_by: 'planner',
    });
    const sentinel = new Error('distinct executor failure during node interruption');
    let enter!: (signal: AbortSignal) => void;
    const entered = new Promise<AbortSignal>((resolve) => {
      enter = resolve;
    });
    const executor = jest.spyOn(AgentExecutor.prototype, 'execute').mockImplementationOnce(
      ({ signal }) =>
        new Promise<never>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(sentinel), { once: true });
          enter(signal);
        }),
    );
    const execute = jest.spyOn(AgentNodeExecution.prototype, 'execute');
    const commit = jest.spyOn(h.cards, 'commitActivationOutcome');
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const notification = fatalNotificationSpy(h.supervisor);
    const internals = h.supervisor as unknown as SupervisorInternals;

    // Compare by identity, but show both failure channels without dumping arbitrary errors.
    function identify(error: unknown) {
      if (error === sentinel) return 'executor sentinel';
      if (error instanceof InternalActorError && error.message.startsWith('Actor stuck'))
        return 'InternalActorError: Actor stuck';
      return 'unexpected failure';
    }
    const observe = (promise: Promise<unknown>) => promise.then(() => 'fulfilled', identify);
    function observeReturn(result: { type: string; value: unknown } | undefined) {
      if (result?.type !== 'return' || !(result.value instanceof Promise))
        throw new Error('Expected the observed method to return a promise.');
      return observe(result.value);
    }
    const { owner, activation } = await within(launchCapturingActivation(h));
    const activationResult = observe(activation);
    const signal = await within(entered);
    const position = owner.processor.processPosition();
    const claim = jest.spyOn(owner.processor, 'claimNodeInterruption');
    const retiring = jest.spyOn(owner.processor, 'joinInterruptedNode');
    const join = jest.spyOn(owner.processor, 'joinActivation');
    const nodeResult = observeReturn(execute.mock.results[0]);
    const submission = observe(
      h.supervisor.submitNotification(
        testNotificationAuthority(),
        child.id,
        {
          id: '00000000-0000-4000-8000-00000000001a',
          content: 'Attend to inactive child',
          created_at: '2026-09-09T00:00:03.000Z',
        },
        'urgent',
      ),
    );
    const [node, urgent, processor] = await within(
      Promise.all([nodeResult, submission, activationResult]),
    );
    const halt = internals.halt!;
    const [retiringJoin, activationJoin, containment, settlement] = await within(
      Promise.all([
        observeReturn(retiring.mock.results[0]),
        observeReturn(join.mock.results[0]),
        observe(halt.promise),
        owner.settlement.promise.then(() => false, (error) => error === halt.interruption),
      ]),
    );
    const stop = await within(observe(h.supervisor.stopProject()));

    expect(position).toMatchObject({ kind: 'node', executionOrdinal: 0 });
    expect(claim).toHaveBeenCalledTimes(1);
    expect(claim.mock.calls[0]![0]).toBe(executor.mock.calls[0]![0].nodeOrdinal);
    expect(claim.mock.calls[0]![2]).toBe(signal.reason);
    expect(signal.aborted).toBe(true);
    expect(signal.reason).not.toBe(sentinel);
    expect(executor).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(commit).not.toHaveBeenCalled();
    expect(join).toHaveBeenCalledTimes(1);
    expect(h.terminate).toHaveBeenCalledTimes(1);
    expect(internals.halt).toBe(halt);
    expect(h.supervisor.getStatus().status).toBe('error');
    expect(halt.interruption).toBeInstanceOf(RuntimeStoppedInterruption);
    expect(settlement).toBe(true);
    expect({
      node,
      retiringJoin,
      urgent,
      activation: processor,
      primaryLog: log.mock.calls
        .filter(([message]) => message === 'BaseActor main loop failed')
        .map(([, error]) => identify(error)),
      supervisor: notification.mock.calls.map(([, , error]) => identify(error)),
      activationJoin,
      containment,
      stop,
    }).toEqual({
      node: 'executor sentinel',
      retiringJoin: 'executor sentinel',
      urgent: 'executor sentinel',
      activation: 'executor sentinel',
      primaryLog: ['executor sentinel'],
      supervisor: ['executor sentinel'],
      activationJoin: 'executor sentinel',
      containment: 'executor sentinel',
      stop: 'executor sentinel',
    });
    expect(notification.mock.calls[0]!.slice(0, 2)).toEqual(['project', owner.activationId]);
    expect(
      log.mock.calls.some(([message]) => message === 'BaseActor main-loop failure hook failed'),
    ).toBe(false);
  });

  it('retains a required process cleanup rejection under public Stop after joining the real actor', async () => {
    let providerEntered!: () => void;
    const entered = new Promise<void>((resolve) => {
      providerEntered = resolve;
    });
    const h = harness(
      scriptedAdmissionProvider(async (_input, signal) => {
        providerEntered();
        return new Promise<never>((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
        );
      }),
    );
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const { owner, activation } = await launchCapturingActivation(h);
    const interrupted = expect(activation).rejects.toBeInstanceOf(RuntimeStoppedInterruption);
    await entered;
    const failure = new Error('required runtime process cleanup failed');
    h.terminate.mockRejectedValueOnce(failure);
    const actorJoin = jest.spyOn(owner.processor, 'joinActivation');

    await expect(h.supervisor.stopProject()).rejects.toBe(failure);
    await interrupted;
    expect(h.terminate).toHaveBeenCalledTimes(1);
    expect(actorJoin).toHaveBeenCalledTimes(1);
    await expect(actorJoin.mock.results[0]!.value).resolves.toBeDefined();
    expect(h.supervisor.getStatus().status).toBe('error');
    expect((h.supervisor as unknown as SupervisorInternals).activationOwners.get('project')).toBe(
      owner,
    );
    await expect(h.supervisor.stopProject()).rejects.toBe(failure);
    expect(h.terminate).toHaveBeenCalledTimes(1);
  });

  it('retains an actual node rejection as a FAILED result rather than a failed containment join', async () => {
    const failure = new Error('selected Planner provider failed');
    const complete = jest.fn(async () => {
      throw failure;
    });
    const h = harness(scriptedAdmissionProvider(complete));
    const notification = fatalNotificationSpy(h.supervisor);
    const execute = jest.spyOn(AgentNodeExecution.prototype, 'execute');
    const { owner, activation } = await launchCapturingActivation(h);

    const failed = {
      status: 'failed',
      summary: failure.message,
      result: { kind: 'runtime-failure', summary: failure.message },
    };
    await expect(activation).resolves.toEqual(failed);
    await expect(owner.settlement.promise).resolves.toEqual(failed);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledTimes(1);
    await expect(execute.mock.results[0]!.value).rejects.toBe(failure);
    expect(h.cards.read('project')).toMatchObject({
      lifecycle: {
        status: 'failed',
        error: failure.message,
        result: failed.result,
      },
    });
    expect(notification).not.toHaveBeenCalled();
    expect((h.supervisor as unknown as SupervisorInternals).activationOwners.size).toBe(0);
    await expect(h.supervisor.stopProject()).resolves.toEqual({
      status: 'stopped',
      contained: false,
    });
  });

  it.each([
    ['create_card', { type: 'code', title: '', bootstrap_content: 'Brief' }],
    ['create_card', { type: 'project', title: 'valid', bootstrap_content: 'Brief' }],
    ['create_card', { type: 'code', title: ' \t\n', bootstrap_content: 'Brief' }],
    [
      'create_card',
      { type: 'code', title: 'valid', bootstrap_content: 'Brief', urgency: 'urgent' },
    ],
    ['edit_card', { card_id: 'card-a', title: '' }],
    ['edit_card', { card_id: 'card-a', title: ' \t\n' }],
    ['edit_card', { card_id: 'card-a' }],
    ['edit_card', { card_id: 'card-a', title: 'valid', urgency: 'urgent' }],
  ] as Array<[string, Record<string, unknown>]>)(
    'continues real card activation after malformed Planner %s input %#',
    async (name, args) => {
      let calls = 0;
      const complete = jest.fn(async () => {
        calls += 1;
        const tool =
          calls === 1
            ? { name, arguments: JSON.stringify(args) }
            : calls === 2 || calls === 4
              ? {
                  name: 'write',
                  arguments: JSON.stringify({
                    path: 'record:///status.md?card=project',
                    content: calls === 2 ? 'completed after rejected Planner input' : 'Finite objective fulfilled after rejected malformed input; no remaining scope or acceptance obligation.',
                  }),
                }
              : {
                  name: 'emit_result',
                  arguments: JSON.stringify({
                    outcome: calls === 3 ? 'assess_completion' : 'complete_direct',
                    summary: 'completed normally',
                  }),
                };
        if (calls > 5) throw new Error('Unexpected activation repair/continuation.');
        return {
          result: {
            kind: 'tool_calls' as const,
            tool_calls: [
              { id: `planner-call-${calls}`, type: 'function' as const, function: tool },
            ],
          },
          chatFinishControl: 'absent',
          provider_exchanges: [],
        } satisfies ProviderTurnCompletion;
      });
      const h = harness(scriptedAdmissionProvider(complete));
      const create = jest.spyOn(h.cards, 'create');
      const edit = jest.spyOn(h.cards, 'editCard');
      const { owner, activation } = await launchCapturingActivation(h);
      await expect(within(activation)).resolves.toMatchObject({
        status: 'done',
        summary: 'completed normally',
      });
      await expect(within(owner.settlement.promise)).resolves.toMatchObject({ status: 'done' });
       expect(complete).toHaveBeenCalledTimes(5);
      expect(create).not.toHaveBeenCalled();
      expect(edit).not.toHaveBeenCalled();
      expect(h.cards.read('project')).toMatchObject({ lifecycle: { status: 'done', error: null } });
      const history = readConversation(h.projectRoot, 'agent:planner:project');
      expect(history.outstandingCalls).toHaveLength(0);
      const call = history.sourceRows.find(
        (row) => row.kind === 'tool_call' && row.tool_call_id === 'planner-call-1',
      )!;
      const result = history.sourceRows.find(
        (row) => row.kind === 'tool_result' && row.tool_call_id === 'planner-call-1',
      )!;
      expect(call.tool).toBe(name);
      expect(JSON.parse(result.content)).toMatchObject({ success: false });
      expect(result.context_policy).toMatchObject({
        settlement_origin: 'rejected_before_execution',
        evidence: { kind: 'none' },
      });
      expect(history.sourceRows.indexOf(result)).toBeGreaterThan(history.sourceRows.indexOf(call));
    },
  );

  it('owns a summary prompt-policy block through the normal card terminal and cleanup path', async () => {
    const complete = jest.fn(async () => {
      throw new Error('primary provider must not run');
    });
    const compact = jest
      .fn<CompactorPort['compact']>()
      .mockRejectedValue(
        new SummaryPolicyRefusalError(
          '00000000-0000-4000-8000-000000000099',
          new Error('RAW FLAG'),
        ),
      );
    const h = harness(scriptedAdmissionProvider(complete), { shouldCompact: () => true, compact });
    const { owner, activation } = await launchCapturingActivation(h);

    await expect(within(activation)).resolves.toEqual({
      status: 'blocked',
      summary: COMPACTION_SUMMARY_BLOCKED_SUMMARY,
      result: {
        kind: 'compaction-summary-blocked',
        summary: COMPACTION_SUMMARY_BLOCKED_SUMMARY,
        session_id: 'agent:planner:project',
        summary_input_id: '00000000-0000-4000-8000-000000000099',
      },
    });
    await expect(within(owner.settlement.promise)).resolves.toMatchObject({
      status: 'blocked',
      result: { kind: 'compaction-summary-blocked' },
    });
    expect(h.cards.read('project')).toMatchObject({
      lifecycle: {
        status: 'blocked',
        error: COMPACTION_SUMMARY_BLOCKED_SUMMARY,
        completed_at: null,
        result: { kind: 'compaction-summary-blocked' },
      },
    });
    expect(complete).not.toHaveBeenCalled();
    expect(compact).toHaveBeenCalledTimes(1);
    expect((h.supervisor as unknown as SupervisorInternals).activationOwners.has('project')).toBe(
      false,
    );
    expect(h.supervisor.captureAutonomousExecutingLlmSnapshots()).toEqual(new Map());
  });

  it('throws repeated activation synchronously without replacing the first activation', async () => {
    const h = harness();
    const { owner, activation, activationInput, activationSignal } =
      await launchCapturingActivation(h);

    expect(() => owner.processor.activate(activationInput, activationSignal)).toThrow(
      "Card process 'project' must be activated exactly once.",
    );
    const stop = h.supervisor.stopProject();
    await expect(within(activation)).rejects.toBeInstanceOf(RuntimeStoppedInterruption);
    await expect(within(stop)).resolves.toEqual({ status: 'stopped', contained: true });
  });

  it('rejects an actor-first root activation exactly, publishes no ordinary result, and retains one failed halt', async () => {
    const h = harness();
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const notification = fatalNotificationSpy(h.supervisor);
    await h.supervisor.start();
    const internals = h.supervisor as unknown as SupervisorInternals;
    const prepared = await internals.beginStartProject();
    if (!prepared.accepted) throw new Error('test launch was rejected');
    const commit = jest.spyOn(h.cards, 'commitActivationOutcome');
    const owner = prepared.launch.owner;
    void owner.settlement.promise.catch(() => undefined);
    const original = owner.processor.activate.bind(owner.processor);
    let activation!: Promise<Exclude<CardActivationOutcome, { status: 'cancelled' }>>;
    jest
      .spyOn(owner.processor, 'activate')
      .mockImplementation((input, signal) => (activation = original(input, signal)));
    h.armActorTransitionFailure();

    internals.launchStartedProject(prepared.launch);

    await expect(within(activation)).rejects.toBe(h.actorFailure);
    expect(log.mock.calls).toEqual(
      expect.not.arrayContaining([
        expect.arrayContaining(['BaseActor main-loop failure hook failed']),
      ]),
    );
    expect(h.supervisor.getStatus().status).not.toBe('running');
    await waitForError(h.supervisor);
    expect(commit).not.toHaveBeenCalled();
    expect(h.terminate).toHaveBeenCalledTimes(1);
    expect(notification).toHaveBeenCalledTimes(1);
    expect(notification).toHaveBeenCalledWith('project', owner.activationId, h.actorFailure);
    expect(
      log.mock.calls.filter(
        ([message, error]) => message === 'BaseActor main loop failed' && error === h.actorFailure,
      ),
    ).toHaveLength(1);
    await expect(h.supervisor.stopProject()).rejects.toBe(h.actorFailure);
  });

  it.each(['cancel', 'stop', 'application-close'] as const)(
    '%s-first settles activation first, then the callback joins one halt with no pending lane',
    async (race) => {
      const h = harness();
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
      const notification = fatalNotificationSpy(h.supervisor);
      const { owner, activation } = await launchCapturingActivation(h);
      h.armActorTransitionFailure();

      let coordinator: ReturnType<typeof createAppTerminalCoordinator> | null = null;
      let operation: Promise<unknown>;
      if (race === 'cancel') operation = h.supervisor.cancelCard('project', 'cancel first');
      else if (race === 'stop') operation = h.supervisor.stopProject();
      else {
        coordinator = createAppTerminalCoordinator();
        coordinator.registerAdmissionCloser('runtime', () =>
          h.supervisor.closeApplicationAdmission(),
        );
        coordinator.registerCleanupLeaf('runtime', () => h.supervisor.cleanupForApplicationStop());
        operation = coordinator.stop();
      }

      await expect(within(activation)).rejects.not.toBe(h.actorFailure);
      if (race === 'application-close')
        await expect(within(operation)).resolves.toEqual({
          warnings: [{ component: 'runtime', code: 'cleanup_failed' }],
        });
      else await expect(within(operation)).rejects.toBe(h.actorFailure);
      await waitForError(h.supervisor);
      expect(h.terminate).toHaveBeenCalledTimes(1);
      expect(notification).toHaveBeenCalledTimes(1);
      expect(notification).toHaveBeenCalledWith('project', owner.activationId, h.actorFailure);
      await expect(h.supervisor.stopProject()).rejects.toBe(h.actorFailure);
    },
  );

  it('keeps actor-first identity locally while a structurally earlier pre-join cleanup failure is retained by the halt', async () => {
    let releaseFirst!: () => void;
    const first = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let calls = 0;
    const provider: LLMProviderPort = scriptedAdmissionProvider(async () => {
      calls += 1;
      if (calls === 1) await first;
      return {
        result: {
          kind: 'tool_calls',
          tool_calls: [
            {
              id: String(calls),
              type: 'function',
              function: {
                name: calls === 1 ? 'write' : 'emit_result',
                arguments:
                  calls === 1
                    ? JSON.stringify({ path: 'record:///status.md?card=project', content: 'done' })
                    : JSON.stringify({ outcome: 'assess_completion', summary: 'done' }),
              },
            },
          ],
        },
        chatFinishControl: 'absent',
        provider_exchanges: [],
      } satisfies ProviderTurnCompletion;
    });
    const h = harness(provider);
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const notification = fatalNotificationSpy(h.supervisor);
    const { owner, activation } = await launchCapturingActivation(h);
    for (let index = 0; index < 100 && calls === 0; index++)
      await new Promise((resolve) => setImmediate(resolve));
    expect(calls).toBe(1);
    const cleanupFailure = new Error('pre-join cleanup failure B');
    const llmFailure = new Error('later LLM join failure');
    const trackerFailure = new Error('later tracker join failure');
    const originalDispose = ConversationLLMActor.prototype.dispose;
    jest.spyOn(ConversationLLMActor.prototype, 'dispose').mockImplementation(function (
      this: ConversationLLMActor,
      reason,
    ) {
      originalDispose.call(this, reason);
      throw cleanupFailure;
    });
    const llmJoin = jest
      .spyOn(ConversationLLMActor.prototype, 'join')
      .mockRejectedValue(llmFailure);
    const originalTrackerJoin = ActivationOperationTracker.prototype.join;
    const trackerJoin = jest
      .spyOn(ActivationOperationTracker.prototype, 'join')
      .mockImplementation(async function (this: ActivationOperationTracker) {
        await originalTrackerJoin.call(this);
        throw trackerFailure;
      });
    h.armActorTransitionFailure();
    releaseFirst();

    await expect(within(activation)).rejects.toBe(h.actorFailure);
    await waitForError(h.supervisor);
    await expect(h.supervisor.stopProject()).rejects.toBe(cleanupFailure);
    expect(
      log.mock.calls.filter(
        ([message, error]) => message === 'BaseActor main loop failed' && error === h.actorFailure,
      ),
    ).toHaveLength(1);
    expect(h.terminate).toHaveBeenCalledTimes(1);
    expect(llmJoin).toHaveBeenCalledTimes(1);
    expect(trackerJoin).toHaveBeenCalledTimes(1);
    expect(notification).toHaveBeenCalledTimes(1);
    expect(notification).toHaveBeenCalledWith('project', owner.activationId, h.actorFailure);
  });

  it('keeps a completed normal result authoritative when a later Stop observes no live runtime', async () => {
    let calls = 0;
    const provider: LLMProviderPort = scriptedAdmissionProvider(async () => {
      calls += 1;
      return {
        result: {
          kind: 'tool_calls',
          tool_calls: [
            {
              id: String(calls),
              type: 'function',
              function: {
                name: calls % 2 === 1 ? 'write' : 'emit_result',
                arguments:
                  calls % 2 === 1
                    ? JSON.stringify({ path: 'record:///status.md?card=project', content: calls === 1 ? 'done' : 'Finite objective fulfilled by current evidence, no remaining obligation.' })
                    : JSON.stringify({ outcome: calls === 2 ? 'assess_completion' : 'complete_direct', summary: 'normal result wins' }),
              },
            },
          ],
        },
        chatFinishControl: 'absent',
        provider_exchanges: [],
      } satisfies ProviderTurnCompletion;
    });
    const h = harness(provider);
    const notification = fatalNotificationSpy(h.supervisor);
    const { activation } = await launchCapturingActivation(h);

    await expect(within(activation)).resolves.toMatchObject({
      status: 'done',
      summary: 'normal result wins',
    });
    for (let index = 0; index < 100 && h.supervisor.getStatus().status !== 'stopped'; index++)
      await new Promise((resolve) => setTimeout(resolve, 5));
    expect(h.supervisor.getStatus().status).toBe('stopped');
    await expect(h.supervisor.stopProject()).resolves.toEqual({
      status: 'stopped',
      contained: false,
    });
    expect(h.cards.read('project')).toMatchObject({
      lifecycle: { status: 'done', result: { summary: 'normal result wins' } },
    });
    expect(notification).not.toHaveBeenCalled();
  });

  it('rejects a real child actor-first activation exactly and interrupts its real lease/owners without ordinary publication', async () => {
    let releaseRoot!: () => void;
    const rootBarrier = new Promise<void>((resolve) => {
      releaseRoot = resolve;
    });
    let rootStarted = false;
    let childId = '';
    const provider: LLMProviderPort = scriptedAdmissionProvider(async (input) => {
      if (input.sessionId !== 'agent:planner:project')
        throw new Error(`Unexpected child-fatal provider session '${input.sessionId}'.`);
      rootStarted = true;
      await rootBarrier;
      return {
        result: {
          kind: 'tool_calls',
          tool_calls: [
            {
              id: 'activate-child',
              type: 'function',
              function: { name: 'activate_card', arguments: JSON.stringify({ instructions: 'Complete the scoped child task with current evidence.', card_id: childId }) },
            },
          ],
        },
        chatFinishControl: 'absent',
        provider_exchanges: [],
      } satisfies ProviderTurnCompletion;
    });
    const h = harness(provider);
    childId = h.cards.create({
      type: 'code',
      parent: 'project',
      title: 'Fatal child',
      bootstrap_content: 'Fail in actor callback',
      created_by: 'planner',
    }).id;
    const commit = jest.spyOn(h.cards, 'commitActivationOutcome');
    const notification = fatalNotificationSpy(h.supervisor);
    const internals = h.supervisor as unknown as SupervisorInternals;
    const originalCreateOwner = (h.supervisor as any).createOwner.bind(h.supervisor);
    jest.spyOn(h.supervisor as any, 'createOwner').mockImplementation((...args: unknown[]) => {
      const owner = originalCreateOwner(...args) as CardActivationOwner;
      void owner.settlement.promise.catch(() => undefined);
      return owner;
    });
    const originalActivate = CardProcessActor.prototype.activate;
    let childActivation!: Promise<Exclude<CardActivationOutcome, { status: 'cancelled' }>>;
    jest.spyOn(CardProcessActor.prototype, 'activate').mockImplementation(function (
      this: CardProcessActor,
      input,
      signal,
    ) {
      const activation = originalActivate.call(this, input, signal);
      if (this.cardId === childId) childActivation = activation;
      return activation;
    });
    jest.spyOn(console, 'error').mockImplementation(() => undefined);

    const started = await h.supervisor.startProject();
    if (!started.started) throw new Error('child-fatal Run was rejected');
    for (let index = 0; index < 100 && !rootStarted; index++)
      await new Promise((resolve) => setImmediate(resolve));
    expect(rootStarted).toBe(true);
    h.armActorTransitionFailure();
    releaseRoot();
    for (let index = 0; index < 100 && !childActivation; index++)
      await new Promise((resolve) => setImmediate(resolve));
    const childOwner = internals.activationOwners.get(childId);
    const rootOwner = internals.activationOwners.get('project');
    if (!childOwner?.parentRelationship)
      throw new Error('real child owner was not retained by fatal halt');
    if (!rootOwner) throw new Error('real root owner was not retained by child-fatal halt');
    const lease = childOwner.parentRelationship.invocation;

    await expect(within(childActivation)).rejects.toBe(h.actorFailure);
    await expect(within(childOwner.settlement.promise)).rejects.toBe(internals.halt!.interruption);
    await expect(within(rootOwner.settlement.promise)).rejects.toBe(internals.halt!.interruption);
    await expect(within(lease.activation)).rejects.toBe(internals.halt!.interruption);
    await waitForError(h.supervisor);
    await expect(within(internals.halt!.promise)).rejects.toBe(h.actorFailure);
    expect(notification).toHaveBeenCalledTimes(1);
    expect(notification).toHaveBeenCalledWith(childId, childOwner.activationId, h.actorFailure);
    expect(commit).not.toHaveBeenCalled();
    expect(h.cards.read('project')!.lifecycle.status).toBe('running');
    expect(h.cards.read(childId)!.lifecycle.status).toBe('running');
    expect(h.terminate).toHaveBeenCalledTimes(1);
  });

  it.each(['llm-order', 'tracker', 'lifecycle'] as const)(
    'selects CardProcess %s precedence while observing both LLMs, tracker, and lifecycle',
    async (winner) => {
      let reviewerStarted = false;
      let calls = 0;
      const provider: LLMProviderPort = scriptedAdmissionProvider(async (input, signal) => {
        if (input.sessionId === 'agent:planner:project') {
          calls += 1;
          if (calls === 1)
            return {
              result: {
                kind: 'tool_calls',
                tool_calls: [
                  {
                    id: 'write-plan',
                    type: 'function',
                    function: {
                      name: 'write',
                      arguments: JSON.stringify({
                        path: 'record:///status.md?card=project',
                        content: 'plan',
                      }),
                    },
                  },
                ],
              },
              chatFinishControl: 'absent',
              provider_exchanges: [],
            } satisfies ProviderTurnCompletion;
          return {
            result: {
              kind: 'tool_calls',
              tool_calls: [
                {
                  id: 'review-plan',
                  type: 'function',
                  function: {
                    name: 'emit_result',
                    arguments: JSON.stringify({ outcome: 'admit_review', summary: 'review' }),
                  },
                },
              ],
            },
            chatFinishControl: 'absent',
            provider_exchanges: [],
          } satisfies ProviderTurnCompletion;
        }
        if (input.sessionId === 'agent:reviewer:project') {
          reviewerStarted = true;
          return await new Promise<never>((_resolve, reject) =>
            signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
          );
        }
        throw new Error(`Unexpected precedence provider session '${input.sessionId}'.`);
      });
      const h = harness(provider);
      const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      const notification = fatalNotificationSpy(h.supervisor);
      await launchCapturingActivation(h);
      for (let index = 0; index < 200 && !reviewerStarted; index++)
        await new Promise((resolve) => setTimeout(resolve, 2));
      expect(reviewerStarted).toBe(true);
      const plannerFailure = new Error('frozen planner join failure');
      const reviewerFailure = new Error('frozen reviewer join failure');
      const trackerFailure = new Error('tracker join failure');
      const joined: string[] = [];
      let releasePlanner!: () => void;
      let releaseReviewer!: () => void;
      const plannerJoin = new Promise<never>((_resolve, reject) => {
        releasePlanner = () => reject(plannerFailure);
      });
      const reviewerJoin = new Promise<never>((_resolve, reject) => {
        releaseReviewer = () => reject(reviewerFailure);
      });
      jest.spyOn(ConversationLLMActor.prototype, 'join').mockImplementation(function (
        this: ConversationLLMActor,
      ) {
        joined.push(this.agentId);
        if (winner !== 'llm-order') return Promise.resolve({ status: 'joined' });
        return this.agentId === 'agent:planner:project' ? plannerJoin : reviewerJoin;
      });
      const originalTrackerJoin = ActivationOperationTracker.prototype.join;
      const trackerJoin = jest
        .spyOn(ActivationOperationTracker.prototype, 'join')
        .mockImplementation(async function (this: ActivationOperationTracker) {
          const outcome = await originalTrackerJoin.call(this);
          if (winner === 'tracker' || winner === 'llm-order') throw trackerFailure;
          return outcome;
        });
      h.armActorTransitionFailure();
      const stop = h.supervisor.stopProject();
      if (winner === 'llm-order') {
        for (let index = 0; index < 100 && joined.length < 2; index++)
          await new Promise((resolve) => setImmediate(resolve));
        releaseReviewer();
        await new Promise((resolve) => setImmediate(resolve));
        releasePlanner();
      }
      const expected =
        winner === 'llm-order'
          ? plannerFailure
          : winner === 'tracker'
            ? trackerFailure
            : h.actorFailure;

      await expect(within(stop)).rejects.toBe(expected);
      expect(joined).toEqual(['agent:planner:project', 'agent:reviewer:project']);
      expect(trackerJoin).toHaveBeenCalledTimes(1);
      expect(
        log.mock.calls.some(
          ([message, error]) =>
            message === 'BaseActor main loop failed' && error === h.actorFailure,
        ),
      ).toBe(true);
      expect(notification).toHaveBeenCalledTimes(1);
      expect(h.supervisor.getStatus().status).toBe('error');
    },
  );
});
