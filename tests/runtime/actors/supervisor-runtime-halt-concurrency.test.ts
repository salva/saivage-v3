import { TEST_SELECTED_CONFIG_PATH } from '../../helpers/workspace-selected-config.js';
import { resolveSystemTemplate } from '../../../src/config/system-templates/registry.js';
import { effectiveSaivageConfigSchema } from '../../../src/schemas/saivage-config.js';
import { compileProjectWorkflows } from '../../../src/runtime/card-process/card-process-config.js';
import { appendActivationMarker } from '../../../src/runtime/actors/conversation-session.js';
import { appendConversationBatch, readConversation } from '../../../src/persistence/conversation-file.js';
import { responsesTurn } from '../../helpers/responses-producer-fixture.js';
import { ToolArgumentValidationError } from '../../../src/tools/invocation.js';
import { testPlannerAuthority } from '../../helpers/capability-grants.js';
import { resolveRuntimeTool } from '../../../src/tools/runtime-tool-catalog.js';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CardActivationOwner } from '../../../src/runtime/actors/card-activation-owner.js';
import type { CardProcessActor } from '../../../src/runtime/actors/card-process-actor.js';
import { ChildInvocationLease } from '../../../src/runtime/actors/child-invocation-wait.js';
import { CardInterruptedError } from '../../../src/runtime/actors/card-interrupted-error.js';
import { RuntimeStoppedInterruption } from '../../../src/runtime/actors/runtime-stopped-interruption.js';
import { createSupervisorRuntimeApi } from '../../../src/runtime/actors/supervisor-runtime-api.js';
import { createObservedCollections } from '../../../src/retrieval/index.js';
import type { CardRecord, ConversationSessionId } from '../../../src/schemas/index.js';
import type { CardActivationOutcome } from '../../../src/contracts/tool-api.js';
import type { ApplicationFatalPort } from '../../../src/contracts/publication-outcome.js';
import type { PlannerChildControlPort } from '../../../src/runtime/actors/card-activation-owner.js';
import type { ProcessStopReport } from '../../../src/runtime/managed-process-group-registry.js';
import { workflowResult } from '../../helpers/workflow-result.js';
import { PublicationOutcomeUnknownError } from '../../../src/contracts/publication-outcome.js';
import {
  testApplicationFatalDelivery,
  testApplicationFatalPort,
} from '../../helpers/test-application-fatal-port.js';
import {
  CardService,
  initProjectTree,
  TEST_RUNTIME_WORKFLOWS,
} from '../../helpers/canonical-project.js';
import { createTestProcessRunner } from '../../helpers/test-process-runner.js';
import { createTestPromptTemplateRegistry } from '../../helpers/prompt-template-registry.js';
import {
  scriptedAdmissionProvider,
  testAutonomousCompaction,
} from '../../helpers/llm-test-helpers.js';
import { RuntimeGate } from '../../../src/runtime/runtime-gate.js';
import type { AgentMembershipFreshnessTarget } from '../../../src/contracts/index.js';
import { pause_runtime, resume_runtime, start_project } from '../../../src/tools/analyst-runtime-tools.js';

function barrier<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const processReport: ProcessStopReport = { selected: [], stopped: [], failed: [] };
const interruptionIdentity = {
  sessionId: 'agent:planner:project',
  sourceInputId: 'input-1',
  toolCallId: 'call-1',
  toolName: 'activate_card',
} as const;
const roots: string[] = [];
afterEach(() => {
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true });
});

function card(
  id: string,
  type: 'project' | 'code' = id === 'project' ? 'project' : 'code',
): CardRecord {
  return {
    id,
    type,
    child_membership: [],
    active_child_order: [],
    title: id,
    created_by: 'planner',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    version_seq: 1,
    pending_notifications: [],
    lifecycle: { status: 'running', result: null, error: null, completed_at: null },
    status_text: null,
    status_text_updated_at: null,
    git: null,
  };
}

interface ProcessorHarness {
  actor: CardProcessActor;
  join: ReturnType<typeof barrier<readonly []>>;
  dispose: ReturnType<typeof jest.fn>;
}

function processor(
  snapshot: ReturnType<CardProcessActor['executingLlmSnapshot']> = null,
): ProcessorHarness {
  const join = barrier<readonly []>();
  const dispose = jest.fn();
  let activationJoin: Promise<readonly []> | null = null;
  return {
    join,
    dispose,
    actor: {
      start() {},
      activate: async () => new Promise<never>(() => undefined),
      disposeActivation: dispose,
      prepareForRuntimeHalt: jest.fn((reason: unknown) => dispose(reason)),
      suppressContinuationAndPrepareJoin: jest.fn(),
      afterActivationCommit: jest.fn(async () => undefined),
      joinActivation: jest.fn(() => (activationJoin ??= join.promise)),
      processPosition: () => ({ cardType: 'project', stateId: 'ready', kind: 'ready' }),
      executingLlmSnapshot: () => snapshot,
    } as unknown as CardProcessActor,
  };
}

type HaltTrigger = 'stop' | 'application_close' | 'publication_failure' | 'runtime_failure';
interface SupervisorInternals {
  checkpointSource(owner: CardActivationOwner, ordinal: number, authority: import('../../../src/tools/direct-object-authority.js').DirectObjectAuthority): Promise<unknown>;
  activationOwners: Map<string, CardActivationOwner>;
  runIdentity: object | null;
  currentCardId: string | null;
  status: 'running' | 'closing' | 'error' | 'stopped';
  halt: {
    trigger: HaltTrigger;
    interruption: RuntimeStoppedInterruption;
    owners: readonly CardActivationOwner[];
    promise: Promise<void>;
    failure?: Error;
  } | null;
  beginHalt(
    trigger: HaltTrigger,
    failureOwner?: CardActivationOwner,
    failure?: Error,
  ): Promise<void>;
  publish<T>(owner: CardActivationOwner, write: () => T): T | null;
  boundParentControl(parentCardId: string, activationId: string): PlannerChildControlPort;
  activateChild(
    parent: CardActivationOwner,
    childCardId: string,
    instructions: string,
    lease: ChildInvocationLease,
    authority: import('../../../src/tools/direct-object-authority.js').DirectObjectAuthority,
    signal: AbortSignal,
  ): Promise<CardActivationOutcome>;
  createOwner(...args: never[]): CardActivationOwner;
  activateProcessor(owner: CardActivationOwner): void;
  haltOnSettlementFailure(owner: CardActivationOwner, error: Error): void;
  settleResult(
    owner: CardActivationOwner,
    outcome: Exclude<CardActivationOutcome, { status: 'cancelled' }>,
  ): Promise<void>;
  onProcessorActorMainFailure(cardId: string, activationId: string, error: unknown): void;
}

function harness(withChild = false, fatalPort: ApplicationFatalPort = testApplicationFatalPort) {
  const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-halt-harness-'));
  roots.push(projectRoot);
  initProjectTree(projectRoot);
  const processTermination = barrier<ProcessStopReport>();
  const terminateScopeTree = jest.fn(() => processTermination.promise);
  const lifecycle = new Map<string, CardRecord['lifecycle']['status']>([
    ['project', 'running'],
    ['card-a', 'running'],
  ]);
  const store = {
    read: jest.fn((id: string) => ({
      ...card(id),
      lifecycle: { ...card(id).lifecycle, status: lifecycle.get(id) ?? 'running' },
    })),
    commitActivationOutcome: jest.fn(
      (_id: string, outcome: Exclude<CardActivationOutcome, { status: 'cancelled' }>) => ({
        card: {
          ...card('project'),
          lifecycle: { ...card('project').lifecycle, status: outcome.status },
        },
        artifact: { entry_id: '00000000-0000-4000-8000-000000000001', version: 2 },
      }),
    ),
    setStatus: jest.fn((id: string, status: CardRecord['lifecycle']['status']) => {
      lifecycle.set(id, status);
      return { ...card(id), lifecycle: { ...card(id).lifecycle, status } };
    }),
    listChildren: jest.fn((id: string) => (withChild && id === 'project' ? ['card-a'] : [])),
    stopRunning: jest.fn((id: string) => {
      lifecycle.set(id, 'stopped');
      return { ...card(id), lifecycle: { ...card(id).lifecycle, status: 'stopped' as const } };
    }),
    activateStopped: jest.fn((id: string) => {
      lifecycle.set(id, 'running');
      return { ...card(id), lifecycle: { ...card(id).lifecycle, status: 'running' as const } };
    }),
  };
  const runtimeChanged = jest.fn();
  const membershipRecords: Array<{
    target: { scope: 'card'; cardId: string };
    liveIds: ConversationSessionId[];
    ownersCleared: boolean;
  }> = [];
  let supervisor!: ReturnType<typeof createSupervisorRuntimeApi>;
  const runtimeGate = new RuntimeGate();
  supervisor = createSupervisorRuntimeApi({
    fatalPort,
    ...testAutonomousCompaction,
    runtimeGate,
    projectRoot,
    actorStore: store,
    provider: scriptedAdmissionProvider(
      async (_input: unknown, signal: AbortSignal) =>
        new Promise<never>((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
        ),
    ),
    conversations: { projectRoot },
    freshness: {
      runtimeChanged,
      agentMembershipChanged: (target: AgentMembershipFreshnessTarget) =>
        membershipRecords.push({
          target: target as { scope: 'card'; cardId: string },
          liveIds: [...supervisor.captureAutonomousExecutingLlmSnapshots().keys()],
          ownersCleared: (supervisor as unknown as SupervisorInternals).activationOwners.size === 0,
        }),
    },
    processRunner: { terminateScopeTree },
    runtimeProcessRootScope: {},
    processIdentity: { pid: 1, startedAt: 'now' },
    promptTemplates: createTestPromptTemplateRegistry(),
  } as never);
  const rootProcessor = processor();
  const root = new CardActivationOwner({
    card: card('project'),
    processor: rootProcessor.actor,
    activationId: 'root-activation',
    entry: 'BACKLOG',
    phase: 'prepared_root',
  });
  root.phase = 'active';
  const internals = supervisor as unknown as SupervisorInternals;
  internals.activationOwners.set('project', root);
  internals.runIdentity = {};
  internals.currentCardId = 'project';
  internals.status = 'running';

  let child: CardActivationOwner | null = null;
  let childProcessor: ProcessorHarness | null = null;
  let lease: ChildInvocationLease | null = null;
  if (withChild) {
    lease = new ChildInvocationLease(interruptionIdentity as never, 'card-a');
    void lease.activation.catch(() => undefined);
    lease.markAdmitted();
    childProcessor = processor();
    child = new CardActivationOwner({
      card: card('card-a'),
      processor: childProcessor.actor,
      activationId: 'child-activation',
      entry: 'BACKLOG',
      phase: 'child_admission',
      parentRelationship: {
        parentCardId: 'project',
        instructions: 'Complete the child task.',
        invocation: lease,
      },
    });
    child.phase = 'active';
    root.childCardId = child.cardId;
    internals.activationOwners.set(child.cardId, child);
    internals.currentCardId = child.cardId;
  }
  return {
    supervisor,
    projectRoot,
    runtimeGate,
    internals,
    root,
    rootProcessor,
    child,
    childProcessor,
    lease,
    store,
    lifecycle,
    runtimeChanged,
    membershipRecords,
    processTermination,
    terminateScopeTree,
  };
}

async function nextTurn(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve));
}

describe('Supervisor bound restart selection', () => {
  const lean = resolveSystemTemplate('lean');
  const workflows = compileProjectWorkflows(effectiveSaivageConfigSchema.parse(structuredClone(lean.config)), {
    defaultPromptRoot: lean.promptRoot,
  });
  const sessionId = 'agent:manager:project';
  const child = 'agent:executor:card-a';
  const authority = { anchorCardId: 'project', tools: workflows.agents.get('manager')!.tools };
  const request = { sessionId, childCardId: 'card-a', agentName: 'executor', authority } as const;
  function setup() {
    const h = harness();
    const behavior = (h.internals as unknown as { behavior: object }).behavior;
    Object.assign(behavior, { workflows });
    h.lifecycle.set('card-a', 'done');
    const processor = h.rootProcessor.actor;
    processor.processPosition = () => ({
      kind: 'node', stateId: 'node:manage', cardType: 'project', nodeId: 'manage', executionOrdinal: 2,
    });
    processor.canInterruptNode = ordinal => ordinal === 2;
    processor.executingLlmSnapshot = () => ({
      sessionId, agentName: 'manager', agentId: sessionId, cardId: 'project',
      activity: { mode: 'active', barrier: null }, compaction: null, providerWait: null,
    });
    const port = h.internals.boundParentControl('project', h.root.activationId);
    const publish = jest.spyOn(h.internals, 'publish');
    return { ...h, port, processor, publish, behavior };
  }

  it('rejects stale, closed, interrupted, transitioning, paused, waiting and mismatched callers before target access', () => {
    const h = setup();
    const restart = () => h.port.restartChildConversation(request);
    for (const change of [
      { applicationAdmissionOpen: false }, { inOwnershipTransition: true },
      { workGcHold: { phase: 'collecting' } }, { status: 'paused' }, { status: 'pausing' },
    ]) {
      Object.assign(h.internals, change);
      expect(restart).toThrow(ToolArgumentValidationError);
      Object.assign(h.internals, { applicationAdmissionOpen: true, inOwnershipTransition: false, workGcHold: null, status: 'running' });
    }
    for (const change of [
      { terminalWinner: 'result' }, { terminalWinner: 'interrupt' }, { childCardId: 'card-b' },
      { sourceTask: Promise.resolve() }, { phase: 'settling' },
    ]) {
      Object.assign(h.root, change);
      expect(restart).toThrow(ToolArgumentValidationError);
      Object.assign(h.root, { terminalWinner: 'open', childCardId: null, sourceTask: null, phase: 'active' });
    }
    const stale = h.internals.boundParentControl('project', 'old');
    expect(() => stale.restartChildConversation(request)).toThrow(ToolArgumentValidationError);
    for (const changed of [
      { sessionId: 'agent:planner:project' as const }, { authority: testPlannerAuthority() },
      { authority: { ...authority, anchorCardId: 'card-b' } }, { childCardId: 'card-a-b' },
    ]) expect(() => h.port.restartChildConversation({ ...request, ...changed })).toThrow(ToolArgumentValidationError);
    jest.spyOn(h.processor, 'canInterruptNode').mockReturnValueOnce(false);
    jest.spyOn(h.processor, 'executingLlmSnapshot').mockReturnValueOnce(null);
    expect(restart).toThrow(ToolArgumentValidationError);
    expect(restart).toThrow(ToolArgumentValidationError);
    jest.spyOn(h.processor, 'processPosition').mockReturnValueOnce({
      kind: 'node', stateId: 'node:plan', cardType: 'project', nodeId: 'plan', executionOrdinal: 2,
    });
    expect(restart).toThrow(ToolArgumentValidationError);
    h.root.abortController.abort();
    expect(restart).toThrow(ToolArgumentValidationError);
    expect(h.store.read).not.toHaveBeenCalled();
    expect(h.publish).not.toHaveBeenCalled();
  });

  it('denies any child owner, absent or deleted links, wrong agents, status and missing grants without session I/O', () => {
    const h = setup();
    const restart = () => h.port.restartChildConversation(request);
    const owner = new CardActivationOwner({
      card: card('card-a'), processor: processor().actor, activationId: 'child', entry: 'BACKLOG', phase: 'child_admission',
    });
    h.internals.activationOwners.set('card-a', owner);
    for (const phase of ['child_admission', 'active', 'settling'] as const) {
      owner.phase = phase;
      expect(restart).toThrow(/activation owner/);
    }
    expect(h.store.read).not.toHaveBeenCalled();
    h.internals.activationOwners.delete('card-a');
    h.lifecycle.set('project', 'stopped');
    expect(restart).toThrow(/running parent/);
    h.lifecycle.set('project', 'running');
    for (const status of ['running', 'cancelled'] as const) {
      h.lifecycle.set('card-a', status);
      expect(restart).toThrow(/Only children/);
    }
    h.lifecycle.set('card-a', 'failed');
    for (const agentName of ['analyst', 'oversight', 'manager', 'reviewer', 'plan'])
      expect(() => h.port.restartChildConversation({ ...request, agentName })).toThrow(/not configured/);
    const tools = authority.tools.filter(tool => tool.name !== 'restart_child_conversation');
    expect(() => h.port.restartChildConversation({ ...request, authority: { ...authority, tools } })).toThrow(/not authorized/);
    const cards = new CardService(h.projectRoot);
    Object.assign(h.behavior, { actorStore: cards });
    cards.setStatus('project', 'running');
    expect(restart).toThrow(/No live immediate child/);
    cards.create({ type: 'code', parent: 'project', title: 'Child', bootstrap_content: 'Brief', created_by: 'analyst' });
    cards.deleteSubtrees(['card-a']);
    expect(restart).toThrow(/No live immediate child/);
    expect(h.publish).not.toHaveBeenCalled();
  });

  it.each(['backlog', 'changed', 'blocked', 'stopped', 'done', 'failed'] as const)(
    'publishes a single selection without lifecycle effects for %s and refuses empty, duplicate and outstanding sessions',
    status => {
      const h = setup();
      const files = { projectRoot: h.projectRoot };
      new CardService(h.projectRoot).create({ type: 'code', parent: 'project', title: 'Child', bootstrap_content: 'Brief', created_by: 'analyst' });
      h.lifecycle.set('card-a', status);
      const restart = () => h.port.restartChildConversation(request);
      expect(restart).toThrow(/no conversation segment/);
      const input = '11111111-1111-4111-8111-111111111111';
      appendActivationMarker(files, child, {
        event: 'activation_open', agent_name: 'executor', card_id: 'card-a', input_id: input,
        instructions: { kind: 'unavailable', reason: 'not_recorded' },
      });
      const { privateRow, calls, results } = responsesTurn(child, input, 2);
      appendConversationBatch(files, [privateRow, ...calls, results[0]!]);
      expect(restart).toThrow(/unanswered/);
      expect(readConversation(h.projectRoot, child).outstandingCalls).toHaveLength(1);
      appendConversationBatch(files, [results[1]!]);
      expect(restart()).toEqual({
        card_id: 'card-a', agent_name: 'executor', session_id: child,
        previous_segment_id: expect.any(String), previous_segment_version: 1,
        segment_id: expect.any(String), segment_version: 2,
      });
      expect(restart).toThrow(/already been restarted/);
      expect(h.lifecycle.get('card-a')).toBe(status);
      expect(h.store.setStatus).not.toHaveBeenCalled();
      expect(h.internals.halt).toBeNull();
    },
  );

  it('halts rather than reporting an argument denial for a missing required session index', async () => {
    const h = setup();
    expect(() => h.port.restartChildConversation(request)).toThrow(RuntimeStoppedInterruption);
    expect(h.internals.halt?.trigger).toBe('publication_failure');
    await expect(h.root.settlement.promise).rejects.toThrow(/ENOENT/);
    h.rootProcessor.join.resolve([]);
    h.processTermination.resolve(processReport);
    await h.internals.halt!.promise;
    expect(h.publish).toHaveBeenCalledTimes(1);
  });
});

describe('Supervisor bound direct-object authority at effects', () => {
  it('joins source writers before rejecting interrupted child admission and refuses lease reuse', async () => {
    const h = harness();
    Object.assign((h.internals as unknown as {behavior: object}).behavior, {workflows: {gitPolicy: {}}});
    h.lifecycle.set('card-a', 'backlog');
    const writers = barrier<void>();
    const processor = h.rootProcessor.actor;
    processor.executingLlmSnapshot = () => ({ sessionId: interruptionIdentity.sessionId } as never);
    processor.processPosition = () => ({ kind: 'node', executionOrdinal: 1 } as never);
    processor.settleSourceWriters = () => writers.promise;
    const control = h.internals.boundParentControl('project', h.root.activationId);
    const lease = new ChildInvocationLease(interruptionIdentity, 'card-a');
    const controller = new AbortController();
    const request = { signal: controller.signal, authority: testPlannerAuthority(), childCardId: 'card-a', instructions: 'work', invocation: lease };
    const pending = control.activateChild(request);
    const reason = new CardInterruptedError();
    controller.abort(reason);
    expect(lease.phase()).toBe('reserved');
    writers.resolve();
    await expect(pending).rejects.toBe(reason);
    expect(lease.isConsumable()).toBe(true);
    expect(() => control.activateChild(request)).toThrow('fresh invocation reservation');
    expect(h.internals.halt).toBeNull();
    expect(h.internals.activationOwners.has('card-a')).toBe(false);
    expect(h.store.setStatus).not.toHaveBeenCalled();
  });

  it('refuses reopen/cancel and source checkpoint before publication, containment or writer settlement', async () => {
    const h = harness();
    h.lifecycle.set('card-a', 'done');
    const empty = { anchorCardId: 'project', tools: [] };
    const control = h.internals.boundParentControl('project', h.root.activationId);
    expect(() => control.reopenChild({ authority: empty, childCardId: 'card-a' })).toThrow(/not authorized/);
    h.lifecycle.set('card-a', 'backlog');
    expect(() => control.cancelChild({ authority: empty, childCardId: 'card-a', reason: 'denied' })).toThrow(/not authorized/);
    const settle = jest.fn(async () => undefined);
    h.rootProcessor.actor.canInterruptNode = () => true;
    h.rootProcessor.actor.settleSourceWriters = settle;
    const wrongDestination = { anchorCardId: 'project', tools: [resolveRuntimeTool('card', 'checkpoint_source', [{ kind: 'card', scopes: ['children'] }])] };
    await expect(h.internals.checkpointSource(h.root, 1, wrongDestination)).rejects.toThrow(/not authorized/);
    expect(settle).not.toHaveBeenCalled();
    expect(h.store.setStatus).not.toHaveBeenCalled();
    expect(h.terminateScopeTree).not.toHaveBeenCalled();
    expect(h.rootProcessor.dispose).not.toHaveBeenCalled();
    expect(h.internals.halt).toBeNull();
  });

  it('rejects a denied activation lease without installing a child owner or starting work', async () => {
    const h = harness();
    h.lifecycle.set('card-a', 'backlog');
    h.rootProcessor.actor.executingLlmSnapshot = () => ({ sessionId: interruptionIdentity.sessionId } as never);
    const control = h.internals.boundParentControl('project', h.root.activationId);
    const lease = new ChildInvocationLease(interruptionIdentity as never, 'card-a');
    const authority = { anchorCardId: 'project', tools: [resolveRuntimeTool('card', 'activate_card', [{ kind: 'card', scopes: ['self'] }])] };
    await expect(control.activateChild({ signal: new AbortController().signal, authority, childCardId: 'card-a', instructions: 'Denied', invocation: lease })).rejects.toThrow(/not authorized/);
    expect(lease.phase()).toBe('rejected');
    expect(h.internals.activationOwners.has('card-a')).toBe(false);
    expect(h.store.setStatus).not.toHaveBeenCalled();
  });

  it('refuses model notification capabilities at the publisher while internal notify stays distinct', async () => {
    const h = harness();
    const enqueue = jest.fn();
    Object.assign(h.store, { enqueueNotification: enqueue });
    const notification = { id: '11111111-1111-4111-8111-111111111111', content: 'Finding', created_at: '2026-11-05T00:00:00.000Z' };
    await expect(h.supervisor.submitNotification({ anchorCardId: null, tools: [] }, 'project', notification, 'normal')).rejects.toThrow(/not authorized/);
    expect(enqueue).not.toHaveBeenCalled();
    expect(h.supervisor.notifyCard('project', notification)).toEqual({ ok: true, notificationId: notification.id });
    expect(enqueue).toHaveBeenCalledTimes(1);
  });
});
async function within<T>(promise: Promise<T>): Promise<T> {
  let timer!: NodeJS.Timeout;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('Concurrency promise did not settle.')), 1_000);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function rootLaunch(fatalPort: ApplicationFatalPort = testApplicationFatalPort) {
  const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-halt-prefix-'));
  roots.push(projectRoot);
  initProjectTree(projectRoot);
  const cards = new CardService(projectRoot);
  const processes = createTestProcessRunner(projectRoot);
  const gate = new RuntimeGate();
  const turn = barrier<AbortSignal>();
  const provider = scriptedAdmissionProvider(async (_input, signal) => {
    turn.resolve(signal);
    return new Promise<never>((_resolve, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
    );
  });
  const admission = jest.spyOn(provider, 'preparePrimaryRequestAdmission');
  const execute = jest.spyOn(provider, 'executeAdmittedWithRecovery');
  const pinned = jest.spyOn(provider, 'preflightPinnedContentPolicyRequest');
  const executePinned = jest.spyOn(provider, 'executePinnedContentPolicyRequest');
  const terminate = jest.spyOn(processes.processRunner, 'terminateScopeTree');
  const firstRunning = jest.fn<(owner: CardActivationOwner) => void>();
  const storeAccess = jest.fn<(key: PropertyKey) => void>();
  const supervisor = createSupervisorRuntimeApi({
    fatalPort,
    ...testAutonomousCompaction,
    runtimeGate: gate,
    selectedConfigPath: TEST_SELECTED_CONFIG_PATH, projectRoot,
    processIdentity: { pid: 1, startedAt: 'now' },
    retrieval: createObservedCollections(projectRoot),
    actorStore: fatalPort === testApplicationFatalPort ? cards : new Proxy(cards, {
      get(target, key) {
        storeAccess(key);
        const value = Reflect.get(target, key);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }),
    workflows: TEST_RUNTIME_WORKFLOWS,
    provider,
    conversations: { projectRoot },
    freshness: {
      runtimeChanged() {
        if (internals.status === 'running' && !firstRunning.mock.calls.length)
          firstRunning(internals.activationOwners.get('project')!);
      },
      agentMembershipChanged() {},
    },
    processRunner: processes.processRunner,
    runtimeProcessRootScope: processes.runtimeProcessRootScope,
    promptTemplates: createTestPromptTemplateRegistry(),
  });
  const internals = supervisor as unknown as SupervisorInternals;
  await supervisor.start();
  const beginHalt = jest.spyOn(internals, 'beginHalt');
  const open = jest.spyOn(gate, 'open');
  const commit = jest.spyOn(cards, 'commitActivationOutcome');
  const stopRunning = jest.spyOn(cards, 'stopRunning');
  const activateStopped = jest.spyOn(cards, 'activateStopped');
  function expectNoTurn() {
    for (const call of [admission, execute, pinned, executePinned, commit])
      expect(call).not.toHaveBeenCalled();
  }
  return { cards, supervisor, internals, gate, open, firstRunning, turn, terminate, beginHalt,
    stopRunning, activateStopped, expectNoTurn, storeAccess, scope: processes.runtimeProcessRootScope };
}

describe('consumed root handoff', () => {
  it('rejects the Analyst launch read before containment joins and recovers on fresh Start', async () => {
    const h = await rootLaunch();
    const termination = barrier<ProcessStopReport>();
    h.terminate.mockImplementationOnce(() => termination.promise);
    const write = jest.spyOn(h.cards, 'setStatus');
    const failure = new Error('root launch read');
    const failedRead = jest.fn<(id: string, open: boolean) => void>();
    h.firstRunning.mockImplementationOnce(owner => {
      expect(write.mock.results[0]?.type).toBe('return');
      jest.spyOn(owner.processor, 'activate');
      jest.spyOn(owner.processor, 'joinActivation');
      jest.spyOn(h.cards, 'read').mockImplementationOnce(id => {
        failedRead(id, h.gate.isOpen);
        throw failure;
      });
    });

    await expect(within(start_project({ runtime: h.supervisor } as never))).rejects.toBe(failure);
    const owner = h.firstRunning.mock.calls[0]![0];
    expect(write.mock.calls).toEqual([['project', 'running']]);
    expect(write.mock.results[0]).toMatchObject({ type: 'return', value: { lifecycle: { status: 'running' } } });
    const published = write.mock.results[0]!.value;
    expect(failedRead.mock.calls).toEqual([['project', true]]);
    expect(h.supervisor.getStatus()).toMatchObject({ status: 'closing', currentCardId: 'project' });
    expect(h.gate.isOpen).toBe(false);
    expect(() => h.supervisor.assertInterventionReady()).toThrow();
    expect(h.beginHalt).toHaveBeenCalledTimes(1);
    const halt = h.internals.halt!;
    expect(halt.trigger).toBe('runtime_failure');
    expect(halt.failure).toBe(failure);
    expect(halt.owners).toHaveLength(1);
    expect(halt.owners[0]).toBe(owner);
    expect(h.internals.activationOwners.get('project')).toBe(owner);
    await expect(within(owner.settlement.promise)).rejects.toBe(failure);
    expect(owner.processor.joinActivation).toHaveBeenCalledTimes(1);
    expect(h.terminate).toHaveBeenCalledTimes(1);
    expect(h.terminate.mock.calls[0]![0].rootScope).toBe(h.scope);
    expect(owner.processor.activate).not.toHaveBeenCalled();
    h.expectNoTurn();
    termination.resolve(processReport);
    await within(halt.promise);
    expect(h.supervisor.getStatus()).toMatchObject({ status: 'stopped', currentCardId: null });
    expect(h.supervisor.getRuntimeState()).toBeNull();
    expect(h.internals.runIdentity).toBeNull();
    expect(h.internals.halt).toBeNull();
    expect(h.internals.activationOwners.size).toBe(0);
    expect(h.gate.isOpen).toBe(false);
    expect(h.terminate).toHaveBeenCalledTimes(1);
    expect(() => h.supervisor.assertInterventionReady()).not.toThrow();
    expect(h.cards.read('project')).toEqual(published);
    expect(h.stopRunning).not.toHaveBeenCalled();
    expect(h.activateStopped).not.toHaveBeenCalled();
    h.expectNoTurn();

    await expect(within(h.supervisor.startProject())).resolves.toMatchObject({ started: true, status: 'running' });
    const signal = await within(h.turn.promise);
    expect(signal.aborted).toBe(false);
    expect(h.stopRunning.mock.calls).toEqual([['project']]);
    expect(h.activateStopped.mock.calls).toEqual([['project']]);
    expect(h.stopRunning.mock.invocationCallOrder[0]!).toBeLessThan(h.activateStopped.mock.invocationCallOrder[0]!);
    const fresh = h.internals.activationOwners.get('project')!;
    expect(fresh).not.toBe(owner);
    expect(fresh.entry).toBe('STOPPED');
    expect(h.gate.isOpen).toBe(true);
    const joinFresh = jest.spyOn(fresh.processor, 'joinActivation');
    await expect(within(h.supervisor.stopProject())).resolves.toEqual({ status: 'stopped', contained: true });
    expect(joinFresh).toHaveBeenCalledTimes(1);
    expect(signal.aborted).toBe(true);
  });

  it.each(['Stop', 'throw'])('respects %s during running invalidation', async mode => {
    const h = await rootLaunch();
    const failure = new Error('running invalidation');
    let stop!: ReturnType<typeof h.supervisor.stopProject>;
    let winner!: NonNullable<SupervisorInternals['halt']>;
    h.firstRunning.mockImplementationOnce(owner => {
      jest.spyOn(owner.processor, 'activate');
      if (mode === 'throw') throw failure;
      stop = h.supervisor.stopProject();
      winner = h.internals.halt!;
    });
    const rejection = await within(h.supervisor.startProject().catch(error => error));
    const owner = h.firstRunning.mock.calls[0]![0];
    const cause = mode === 'Stop' ? winner.interruption : failure;
    expect(rejection).toBe(cause);
    expect(h.beginHalt).toHaveBeenCalledTimes(1);
    expect(h.beginHalt.mock.calls[0]![0]).toBe(mode === 'Stop' ? 'stop' : 'runtime_failure');
    await expect(within(owner.settlement.promise)).rejects.toBe(cause);
    if (mode === 'Stop') {
      expect(winner.owners[0]).toBe(owner);
      expect(winner.promise).toBe(h.beginHalt.mock.results[0]!.value);
      await expect(within(stop)).resolves.toEqual({ status: 'stopped', contained: true });
    } else {
      const result = h.beginHalt.mock.results[0]!;
      if (result.type !== 'return') throw new Error('Expected beginHalt to return its promise.');
      await within(result.value);
    }
    expect(h.supervisor.getStatus().status).toBe('stopped');
    expect(h.open).not.toHaveBeenCalled();
    expect(h.gate.isOpen).toBe(false);
    expect(owner.processor.activate).not.toHaveBeenCalled();
    expect(h.terminate).toHaveBeenCalledTimes(1);
    h.expectNoTurn();
  });

  it('delivers launch uncertainty once without follow-up', async () => {
    const unknown = new PublicationOutcomeUnknownError();
    const sentinel = new Error('fatal boundary');
    const publicationOutcomeUnknown = jest.fn((_error: PublicationOutcomeUnknownError): never => { throw sentinel; });
    const h = await rootLaunch({ publicationOutcomeUnknown });
    const calls: unknown[] = [];
    h.firstRunning.mockImplementationOnce(owner => {
      calls.push(jest.spyOn(owner.processor, 'activate'), jest.spyOn(owner.processor, 'disposeActivation'),
        jest.spyOn(owner.processor, 'prepareForRuntimeHalt'), jest.spyOn(owner.processor, 'joinActivation'),
        jest.spyOn(owner.settlement, 'resolve'), jest.spyOn(owner.settlement, 'reject'));
      jest.spyOn(h.cards, 'read').mockImplementationOnce(id => {
        expect(id).toBe('project');
        expect(h.gate.isOpen).toBe(true);
        h.storeAccess.mockClear();
        throw unknown;
      });
    });
    await expect(within(h.supervisor.startProject())).rejects.toBe(sentinel);
    expect(publicationOutcomeUnknown).toHaveBeenCalledTimes(1);
    expect(publicationOutcomeUnknown.mock.calls[0]![0]).toBe(unknown);
    expect(calls).toHaveLength(6);
    for (const call of [...calls, h.storeAccess, h.beginHalt, h.terminate]) expect(call).not.toHaveBeenCalled();
    h.expectNoTurn();
  });
});

describe('Supervisor singular runtime halt concurrency', () => {
  it('returns distinct ordinary Start refusals for running, settled paused and application close', async () => {
    const h = harness();
    await expect(h.supervisor.startProject()).resolves.toMatchObject({ started: false, status: 'running', refusal: { reason: 'runtime_not_stopped' }, error: expect.stringContaining('does not need another Start') });
    h.supervisor.pause();
    const frontier = h.runtimeGate.waitUntilOpen(new AbortController().signal);
    expect(h.supervisor.getStatus().status).toBe('paused');
    await expect(h.supervisor.startProject()).resolves.toMatchObject({ started: false, status: 'paused', refusal: { reason: 'runtime_not_stopped' }, error: expect.stringContaining('resume_runtime') });
    h.supervisor.resume();
    await frontier;
    h.supervisor.closeApplicationAdmission();
    await expect(h.supervisor.startProject()).resolves.toMatchObject({ started: false, refusal: { reason: 'application_closing' } });
    const stop = h.supervisor.cleanupForApplicationStop();
    h.rootProcessor.join.resolve([]); h.processTermination.resolve(processReport);
    await stop;
  });
  it('has no elapsed GC timer during settling or collection beyond the old minute', async () => {
    const h = harness();
    jest.useFakeTimers();
    const timeout = jest.spyOn(AbortSignal, 'timeout');
    const accepted = barrier<void>(), collected = barrier<void>();
    const collect = jest.fn(async () => { await collected.promise; return 7; });
    const gc = h.supervisor.withWorkGcMaintenance({ signal: new AbortController().signal,
      assertEntryIdle() {}, settleAcceptedWork: () => accepted.promise, assertReady() {}, collect });
    const frontier = h.runtimeGate.waitUntilOpen(new AbortController().signal);
    try {
      await jest.advanceTimersByTimeAsync(120_000);
      expect(collect).not.toHaveBeenCalled();
      expect(h.supervisor.hasWorkGcMaintenanceHold()).toBe(true);
      accepted.resolve();
      await jest.advanceTimersByTimeAsync(0);
      expect(collect).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(120_000);
      expect(h.supervisor.hasWorkGcMaintenanceHold()).toBe(true);
      expect(timeout).not.toHaveBeenCalled();
      expect(jest.getTimerCount()).toBe(0);
      collected.resolve();
      await expect(gc).resolves.toEqual({ value: 7, restoredRunning: true });
      await frontier;
    } finally { accepted.resolve(); collected.resolve(); timeout.mockRestore(); jest.useRealTimers(); }
  });

  it.each(['active', 'prepared_root', 'child_admission', 'settling'] as const)(
    'refuses pending native sourceTask at the collecting boundary with %s owner, without abort or replay', async phase => {
      const h = harness();
      const source = barrier<void>();
      h.root.phase = phase;
      h.root.sourceTask = source.promise;
      const collect = jest.fn(async () => 1);
      const gc = h.supervisor.withWorkGcMaintenance({ signal: new AbortController().signal,
        assertEntryIdle() {}, settleAcceptedWork: async () => {}, assertReady() {}, collect });
      const frontier = h.runtimeGate.waitUntilOpen(new AbortController().signal);
      await expect(gc).rejects.toThrow('settled parked');
      await frontier;
      expect(collect).not.toHaveBeenCalled();
      expect(h.root.sourceTask).toBe(source.promise);
      expect(h.root.sourceAbortController.signal.aborted).toBe(false);
      expect(h.rootProcessor.dispose).not.toHaveBeenCalled();
      source.resolve(); h.root.sourceTask = null;
    });

  it('collects after actual Stop without a gate waiter or replacement activation and preserves stopped on cancellation', async () => {
    const h = harness();
    const stop = h.supervisor.stopProject();
    h.rootProcessor.join.resolve([]); h.processTermination.resolve(processReport);
    await stop;
    const wait = jest.spyOn(h.runtimeGate, 'waitUntilOpen');
    const accepted = barrier<void>(), entered = barrier<void>(), release = barrier<void>();
    const gc = h.supervisor.withWorkGcMaintenance({ signal: new AbortController().signal,
      assertEntryIdle() {}, settleAcceptedWork: () => accepted.promise, assertReady() {},
      collect: async signal => { entered.resolve(); await release.promise; signal.throwIfAborted(); return 1; } });
    expect(h.supervisor.getStatus().status).toBe('stopped');
    expect(h.internals.activationOwners.size).toBe(0);
    expect(h.internals.runIdentity).toBeNull();
    await expect(h.supervisor.startProject()).rejects.toThrow('busy');
    expect(() => h.supervisor.resume()).toThrow('busy');
    accepted.resolve(); await entered.promise;
    await expect(h.supervisor.stopProject()).resolves.toEqual({ status: 'stopped', contained: false });
    expect(h.supervisor.hasWorkGcMaintenanceHold()).toBe(true);
    release.resolve(); await expect(gc).rejects.toThrow('stopped');
    expect(wait).not.toHaveBeenCalled();
    expect(h.runtimeGate.isOpen).toBe(false);
    expect(h.runtimeGate.isParked).toBe(false);
    expect(h.supervisor.getStatus().status).toBe('stopped');
    await expect(h.supervisor.withWorkGcMaintenance({ signal: new AbortController().signal,
      assertEntryIdle() {}, settleAcceptedWork: async () => {}, assertReady() {}, collect: async () => 3,
    })).resolves.toEqual({ value: 3, restoredRunning: false });
    wait.mockRestore();
  });

  it('holds ingress immediately, waits for actual parking and accepted work, then restores the same run', async () => {
    const h = harness();
    const identity = h.internals.runIdentity;
    const accepted = barrier<void>();
    const collect = jest.fn(async () => {
      expect(h.runtimeGate.isParked).toBe(true);
      expect(() => h.supervisor.resume()).toThrow('garbage collection');
      expect(() => h.internals.activateProcessor(h.root)).toThrow('collecting');
      return 42;
    });
    const gc = h.supervisor.withWorkGcMaintenance({ signal: new AbortController().signal,
      assertEntryIdle() {}, settleAcceptedWork: () => accepted.promise, assertReady() {}, collect });
    expect(h.supervisor.getStatus().status).toBe('pausing');
    expect(() => h.supervisor.assertWorkGcIngressAllowed()).toThrow('busy');
    await expect(h.supervisor.startProject()).rejects.toThrow('busy');
    await nextTurn();
    expect(collect).not.toHaveBeenCalled();
    const frontier = h.runtimeGate.waitUntilOpen(new AbortController().signal);
    expect(h.supervisor.getStatus().status).toBe('paused');
    await nextTurn();
    expect(collect).not.toHaveBeenCalled();
    accepted.resolve();
    await expect(gc).resolves.toEqual({ value: 42, restoredRunning: true });
    await frontier;
    expect(h.internals.runIdentity).toBe(identity);
    expect(h.supervisor.getStatus().status).toBe('running');
    expect(() => h.supervisor.assertWorkGcIngressAllowed()).not.toThrow();
  });

  it.each(['already paused', 'ordinary pause'] as const)('does not restore running after %s', async mode => {
    const h = harness();
    const frontierAbort = new AbortController();
    const accepted = barrier<void>();
    if (mode === 'already paused') h.supervisor.pause();
    let frontier: Promise<void> | undefined;
    if (mode === 'already paused') frontier = h.runtimeGate.waitUntilOpen(frontierAbort.signal);
    const gc = h.supervisor.withWorkGcMaintenance({ signal: new AbortController().signal,
      assertEntryIdle() {}, settleAcceptedWork: () => accepted.promise, assertReady() {}, collect: async () => 1 });
    if (mode === 'ordinary pause') {
      h.supervisor.pause();
      frontier = h.runtimeGate.waitUntilOpen(frontierAbort.signal);
    }
    accepted.resolve();
    await expect(gc).resolves.toEqual({ value: 1, restoredRunning: false });
    expect(h.supervisor.getStatus().status).toBe('paused');
    h.supervisor.resume();
    await frontier;
  });

  it('cancellation before parking restores only its own pending pause and leaves accepted work alive', async () => {
    const h = harness();
    const abort = new AbortController();
    const accepted = barrier<void>();
    const collect = jest.fn(async () => 1);
    const gc = h.supervisor.withWorkGcMaintenance({ signal: abort.signal,
      assertEntryIdle() {}, settleAcceptedWork: () => accepted.promise, assertReady() {}, collect });
    abort.abort(new Error('request disconnected'));
    await expect(gc).rejects.toThrow('disconnected');
    expect(h.supervisor.getStatus().status).toBe('running');
    await h.runtimeGate.waitUntilOpen(new AbortController().signal);
    accepted.resolve();
    await nextTurn();
    expect(collect).not.toHaveBeenCalled();
    expect(h.rootProcessor.dispose).not.toHaveBeenCalled();
  });

  it('refuses independent MCP work before pause and refuses an unresolved urgent owner before collection', async () => {
    const h = harness();
    await expect(h.supervisor.withWorkGcMaintenance({ signal: new AbortController().signal,
      assertEntryIdle() { throw new Error('MCP active'); }, settleAcceptedWork: async () => {},
      assertReady() {}, collect: async () => 1 })).rejects.toThrow('MCP active');
    expect(h.supervisor.getStatus().status).toBe('running');
    const unresolved = barrier<void>();
    h.root.urgentSettlement = unresolved.promise;
    const collect = jest.fn(async () => 1);
    const gc = h.supervisor.withWorkGcMaintenance({ signal: new AbortController().signal,
      assertEntryIdle() {}, settleAcceptedWork: async () => {}, assertReady() {}, collect });
    const frontier = h.runtimeGate.waitUntilOpen(new AbortController().signal);
    await expect(gc).rejects.toThrow('settled parked');
    await frontier;
    expect(collect).not.toHaveBeenCalled();
    h.root.urgentSettlement = null;
    unresolved.resolve();
  });

  it('Stop cancels maintenance before containment and never restores running from its settlement', async () => {
    const h = harness();
    const accepted = barrier<void>();
    const collect = jest.fn(async () => 1);
    const gc = h.supervisor.withWorkGcMaintenance({ signal: new AbortController().signal,
      assertEntryIdle() {}, settleAcceptedWork: () => accepted.promise, assertReady() {}, collect });
    const stop = h.supervisor.stopProject();
    await expect(gc).rejects.toThrow('stopped');
    accepted.resolve();
    h.rootProcessor.join.resolve([]);
    h.processTermination.resolve(processReport);
    await stop;
    expect(collect).not.toHaveBeenCalled();
    expect(h.supervisor.getStatus().status).toBe('stopped');
    expect(h.runtimeGate.isOpen).toBe(false);
  });

  it('natural root settlement before parking cancels GC without collection, a replacement Run or a late pause', async () => {
    const h = harness();
    const accepted = barrier<void>();
    const collect = jest.fn(async () => 1);
    const gc = h.supervisor.withWorkGcMaintenance({ signal: new AbortController().signal,
      assertEntryIdle() {}, settleAcceptedWork: () => accepted.promise, assertReady() {}, collect });
    const result = gc.catch(error => error);
    const settlement = h.internals.settleResult(h.root, { status: 'done', summary: 'done', result: workflowResult('DONE', 'done') });
    h.rootProcessor.join.resolve([]); h.processTermination.resolve(processReport);
    await settlement;
    expect(await result).toBeInstanceOf(Error);
    accepted.resolve(); await nextTurn();
    expect(collect).not.toHaveBeenCalled();
    expect(h.supervisor.getStatus().status).toBe('stopped');
    expect(h.internals.runIdentity).toBeNull();
    expect(h.runtimeGate.isOpen).toBe(false);
    expect(() => h.supervisor.assertWorkGcIngressAllowed()).not.toThrow();
  });

  it('accepted Analyst controls return known busy results and ordinary Pause withdraws GC restoration', async () => {
    const h = harness();
    const accepted = barrier<void>();
    const context = { runtime: h.supervisor } as never;
    const gc = h.supervisor.withWorkGcMaintenance({ signal: new AbortController().signal,
      assertEntryIdle() {}, settleAcceptedWork: () => accepted.promise, assertReady() {}, collect: async () => 1 });
    const frontier = h.runtimeGate.waitUntilOpen(new AbortController().signal);
    await expect(start_project(context)).resolves.toMatchObject({ kind: 'failed', error: expect.stringContaining('busy') });
    await expect(resume_runtime(context)).resolves.toMatchObject({ kind: 'failed', error: expect.stringContaining('busy') });
    await expect(pause_runtime(context)).resolves.toMatchObject({ kind: 'succeeded' });
    accepted.resolve();
    await expect(gc).resolves.toEqual({ value: 1, restoredRunning: false });
    h.supervisor.resume();
    await frontier;
  });

  it('publication uncertainty reaches fatal before hold release or resume', async () => {
    const h = harness();
    const failure = new PublicationOutcomeUnknownError(new Error('collect publication uncertain'));
    const gc = h.supervisor.withWorkGcMaintenance({ signal: new AbortController().signal,
      assertEntryIdle() {}, settleAcceptedWork: async () => {}, assertReady() {},
      collect: async () => { throw failure; } });
    const abort = new AbortController();
    const frontier = h.runtimeGate.waitUntilOpen(abort.signal);
    await expect(gc).rejects.toBe(testApplicationFatalDelivery);
    expect(() => h.supervisor.assertWorkGcIngressAllowed()).toThrow('busy');
    expect(h.supervisor.getStatus().status).toBe('paused');
    // Dispose only the synthetic gate waiter after observing the fatal boundary.
    abort.abort(new Error('fixture finished'));
    await expect(frontier).rejects.toThrow('fixture finished');
  });

  it.each(['done', 'failed'] as const)(
    'reopens a real %s child through the bound owner port with one status append',
    (status) => {
      const projectRoot = mkdtempSync(join(tmpdir(), `saivage-reopen-${status}-`));
      roots.push(projectRoot);
      initProjectTree(projectRoot);
      const cards = new CardService(projectRoot);
      const child = cards.create({
        type: 'code',
        parent: 'project',
        title: 'child',
        bootstrap_content: 'brief',
        created_by: 'planner',
      });
      cards.setStatus('project', 'running');
      cards.setStatus(child.id, 'running');
      cards.commitActivationOutcome(
        child.id,
        status === 'done'
          ? { status: 'done', summary: 'complete', result: workflowResult('DONE', 'complete') }
          : {
              status: 'failed',
              summary: 'failed',
              result: { kind: 'runtime-failure', summary: 'failed' },
            },
        '2026-09-13T00:00:00.000Z',
      );
      const processes = createTestProcessRunner(projectRoot);
      const supervisor = createSupervisorRuntimeApi({
        fatalPort: testApplicationFatalPort,
        ...testAutonomousCompaction,
        runtimeGate: new RuntimeGate(),
        selectedConfigPath: TEST_SELECTED_CONFIG_PATH, projectRoot,
        actorStore: cards,
        provider: scriptedAdmissionProvider(async () => new Promise<never>(() => undefined)),
        conversations: { projectRoot },
        freshness: { runtimeChanged() {}, agentMembershipChanged() {} },
        processRunner: processes.processRunner,
        runtimeProcessRootScope: processes.runtimeProcessRootScope,
        processIdentity: { pid: 1, startedAt: 'now' },
        promptTemplates: createTestPromptTemplateRegistry(),
      });
      const internals = supervisor as unknown as SupervisorInternals;
      const rootProcessor = processor();
      const root = new CardActivationOwner({
        card: cards.read('project')!,
        processor: rootProcessor.actor,
        activationId: 'real-root',
        entry: 'BACKLOG',
        phase: 'prepared_root',
      });
      root.phase = 'active';
      internals.activationOwners.set('project', root);
      internals.runIdentity = {};
      internals.currentCardId = 'project';
      internals.status = 'running';
      const port = internals.boundParentControl('project', root.activationId);
      const versionsBefore = cards.listCardVersions(child.id);
      if (versionsBefore.kind !== 'found') throw new Error('Expected child version history.');
      const parentBefore = cards.listCardVersions('project');
      const recordBefore = cards.readRecordHistory(child.id, 'brief.md');
      if (recordBefore.kind !== 'found') throw new Error('Expected child record history.');

      expect(port.reopenChild({ authority: testPlannerAuthority(), childCardId: child.id })).toEqual({
        card_id: child.id,
        status: 'changed',
      });
      expect(cards.read(child.id)).toMatchObject({
        version_seq: child.version_seq + 3,
        lifecycle: { status: 'changed', result: null, error: null, completed_at: null },
      });
      const versionsAfter = cards.listCardVersions(child.id);
      expect(versionsAfter.kind).toBe('found');
      if (versionsAfter.kind !== 'found')
        throw new Error('Expected reopened child version history.');
      expect(versionsAfter.value).toHaveLength(versionsBefore.value.length + 1);
      const recordAfter = cards.readRecordHistory(child.id, 'brief.md');
      expect(recordAfter.kind).toBe('found');
      if (recordAfter.kind !== 'found') throw new Error('Expected reopened child record history.');
      expect(recordAfter.value.catalog).toEqual(recordBefore.value.catalog);
      expect(cards.listCardVersions('project')).toEqual(parentBefore);
      expect(() => port.reopenChild({ authority: testPlannerAuthority(), childCardId: child.id })).toThrow(
        "in status 'changed' cannot be reopened",
      );
    },
  );

  it.each(['backlog', 'changed', 'running', 'stopped', 'blocked', 'cancelled'] as const)(
    'denies a %s child before publication without halting',
    (status) => {
      const h = harness();
      h.lifecycle.set('card-a', status);
      const port = h.internals.boundParentControl('project', h.root.activationId);
      expect(() => port.reopenChild({ authority: testPlannerAuthority(), childCardId: 'card-a' })).toThrow(
        `in status '${status}' cannot be reopened`,
      );
      expect(h.store.setStatus).not.toHaveBeenCalled();
      expect(h.internals.halt).toBeNull();
      expect(h.supervisor.getStatus().status).toBe('running');
    },
  );

  it('denies non-child, missing, owned-target, stale-owner, result, cancellation, and application-close fences without a reopen write', () => {
    const h = harness();
    h.lifecycle.set('card-a', 'done');
    const port = h.internals.boundParentControl('project', h.root.activationId);
    expect(() => port.reopenChild({ authority: testPlannerAuthority(), childCardId: 'card-a-b' })).toThrow(
      "only immediate children of 'project'",
    );
    expect(h.store.read).not.toHaveBeenCalled();
    h.store.read.mockImplementationOnce(() => null as never);
    expect(() => port.reopenChild({ authority: testPlannerAuthority(), childCardId: 'card-a' })).toThrow(
      "Child card 'card-a' not found",
    );
    h.store.read.mockClear();

    const owned = harness(true);
    owned.lifecycle.set('card-a', 'done');
    expect(() =>
      owned.internals
        .boundParentControl('project', owned.root.activationId)
        .reopenChild({ authority: testPlannerAuthority(), childCardId: 'card-a' }),
    ).toThrow('still has an activation owner');
    expect(owned.store.read).not.toHaveBeenCalled();

    h.root.terminalWinner = 'result';
    expect(() => port.reopenChild({ authority: testPlannerAuthority(), childCardId: 'card-a' })).toThrow('closed to child reopening');
    expect(h.store.read).not.toHaveBeenCalled();
    h.root.terminalWinner = 'cancel';
    expect(() => port.reopenChild({ authority: testPlannerAuthority(), childCardId: 'card-a' })).toThrow('closed to child reopening');
    expect(h.store.read).not.toHaveBeenCalled();
    h.root.terminalWinner = 'open';
    h.root.phase = 'settling';
    expect(() => port.reopenChild({ authority: testPlannerAuthority(), childCardId: 'card-a' })).toThrow('no longer active');
    expect(h.store.read).not.toHaveBeenCalled();
    h.root.terminalWinner = 'open';
    h.root.phase = 'active';
    (h.supervisor as unknown as { applicationAdmissionOpen: boolean }).applicationAdmissionOpen =
      false;
    expect(() => port.reopenChild({ authority: testPlannerAuthority(), childCardId: 'card-a' })).toThrow('closed to child reopening');
    expect(h.store.read).not.toHaveBeenCalled();
    (h.supervisor as unknown as { applicationAdmissionOpen: boolean }).applicationAdmissionOpen =
      true;
    const replacement = new CardActivationOwner({
      card: card('project'),
      processor: processor().actor,
      activationId: 'replacement',
      entry: 'BACKLOG',
      phase: 'prepared_root',
    });
    replacement.phase = 'active';
    h.internals.activationOwners.set('project', replacement);
    expect(() => port.reopenChild({ authority: testPlannerAuthority(), childCardId: 'card-a' })).toThrow('no longer active');
    expect(h.store.read).not.toHaveBeenCalled();
    expect(h.store.setStatus).not.toHaveBeenCalled();
    expect(h.internals.halt).toBeNull();
  });

  it('rejects a captured reopen port after Stop freezes its owner, before any target access', async () => {
    const h = harness();
    h.lifecycle.set('card-a', 'done');
    const port = h.internals.boundParentControl('project', h.root.activationId);
    const stop = h.supervisor.stopProject();
    expect(() => port.reopenChild({ authority: testPlannerAuthority(), childCardId: 'card-a' })).toThrow(
      h.internals.halt!.interruption,
    );
    expect(h.store.read).not.toHaveBeenCalled();
    expect(h.store.setStatus).not.toHaveBeenCalled();
    h.rootProcessor.join.resolve([]);
    h.processTermination.resolve(processReport);
    await expect(stop).resolves.toEqual({ status: 'stopped', contained: true });
  });

  it('routes a reopen publication failure through the normal halt and exposes only the stop interruption', async () => {
    const h = harness();
    h.lifecycle.set('card-a', 'done');
    const failure = new Error('reopen append failed');
    h.store.setStatus.mockImplementationOnce(() => {
      throw failure;
    });
    const settlement = h.root.settlement.promise.catch((error) => error);
    const port = h.internals.boundParentControl('project', h.root.activationId);
    expect(() => port.reopenChild({ authority: testPlannerAuthority(), childCardId: 'card-a' })).toThrow(RuntimeStoppedInterruption);
    expect(h.store.setStatus).toHaveBeenCalledTimes(1);
    expect(h.internals.halt?.owners).toEqual([h.root]);
    await expect(settlement).resolves.toBe(failure);
    expect(h.rootProcessor.dispose).toHaveBeenCalledTimes(1);
    expect(h.terminateScopeTree).toHaveBeenCalledTimes(1);
    h.rootProcessor.join.resolve([]);
    h.processTermination.resolve(processReport);
    await expect(h.internals.halt!.promise).resolves.toBeUndefined();
  });

  it('returns no reopen success when a stop begins during the append', async () => {
    const h = harness();
    h.lifecycle.set('card-a', 'done');
    let stop!: Promise<unknown>;
    h.store.setStatus.mockImplementationOnce(
      (id: string, status: CardRecord['lifecycle']['status']) => {
        stop = h.supervisor.stopProject();
        h.lifecycle.set(id, status);
        return card(id);
      },
    );
    const port = h.internals.boundParentControl('project', h.root.activationId);
    expect(() => port.reopenChild({ authority: testPlannerAuthority(), childCardId: 'card-a' })).toThrow(RuntimeStoppedInterruption);
    expect(h.store.setStatus).toHaveBeenCalledTimes(1);
    h.rootProcessor.join.resolve([]);
    h.processTermination.resolve(processReport);
    await expect(stop).resolves.toEqual({ status: 'stopped', contained: true });
  });

  it('fails fast if publication returns null without installing a halt', () => {
    const h = harness();
    h.lifecycle.set('card-a', 'done');
    jest.spyOn(h.internals, 'publish').mockReturnValueOnce(null);
    const port = h.internals.boundParentControl('project', h.root.activationId);
    expect(() => port.reopenChild({ authority: testPlannerAuthority(), childCardId: 'card-a' })).toThrow(
      'publication returned no result without stopping the runtime',
    );
    expect(h.store.setStatus).not.toHaveBeenCalled();
    expect(h.internals.halt).toBeNull();
  });

  it('delivers reopen publication uncertainty fatally without retry, halt, or follow-on access', () => {
    const failure = new PublicationOutcomeUnknownError();
    const publicationOutcomeUnknown = jest.fn((error: PublicationOutcomeUnknownError): never => {
      throw error;
    });
    const h = harness(false, { publicationOutcomeUnknown });
    h.lifecycle.set('card-a', 'done');
    h.store.setStatus.mockImplementationOnce(() => {
      throw failure;
    });
    const port = h.internals.boundParentControl('project', h.root.activationId);
    expect(() => port.reopenChild({ authority: testPlannerAuthority(), childCardId: 'card-a' })).toThrow(failure);
    expect(publicationOutcomeUnknown).toHaveBeenCalledWith(failure);
    expect(h.store.setStatus).toHaveBeenCalledTimes(1);
    expect(h.store.read).toHaveBeenCalledTimes(1);
    expect(h.store.read).toHaveBeenCalledWith('card-a');
    expect(h.internals.halt).toBeNull();
    expect(h.terminateScopeTree).not.toHaveBeenCalled();
  });
  it('captures installed autonomous selection, handoff, and ordinary release exactly', () => {
    const h = harness();
    const snapshot = jest.spyOn(h.rootProcessor.actor, 'executingLlmSnapshot');
    snapshot.mockReturnValueOnce({ sessionId: 'agent:planner:project' } as never);
    expect([...h.supervisor.captureAutonomousExecutingLlmSnapshots().keys()]).toEqual([
      'agent:planner:project',
    ]);
    snapshot.mockReturnValueOnce({ sessionId: 'agent:reviewer:project' } as never);
    expect([...h.supervisor.captureAutonomousExecutingLlmSnapshots().keys()]).toEqual([
      'agent:reviewer:project',
    ]);
    snapshot.mockReturnValueOnce(null);
    expect(h.supervisor.captureAutonomousExecutingLlmSnapshots().size).toBe(0);
  });

  it('reports a blocked durable parent before rejecting a durable running child as non-activatable and installs no work', () => {
    const h = harness();
    h.lifecycle.set('project', 'blocked');
    const snapshot = {
      sessionId: interruptionIdentity.sessionId,
      sourceInputId: interruptionIdentity.sourceInputId,
      toolCallId: interruptionIdentity.toolCallId,
      toolName: interruptionIdentity.toolName,
    } as never;
    jest.spyOn(h.rootProcessor.actor, 'executingLlmSnapshot').mockReturnValue(snapshot);
    const createOwner = jest.spyOn(h.internals, 'createOwner');
    const lease = new ChildInvocationLease(interruptionIdentity as never, 'card-a');
    void lease.activation.catch(() => undefined);

    expect(() =>
      h.internals.activateChild(h.root, 'card-a', 'Complete the child task.', lease, testPlannerAuthority(), new AbortController().signal),
    ).toThrow(
      new Error(
        'Runtime invariant failed: operation=activate_child parent=project parent_status=blocked child=card-a child_status=running parent_activation=root-activation.',
      ),
    );
    expect(h.store.read.mock.calls.filter(([id]) => id === 'card-a')).toEqual([['card-a']]);
    expect(h.internals.activationOwners.has('card-a')).toBe(false);
    expect(createOwner).not.toHaveBeenCalled();
    expect(h.root.childCardId).toBeNull();
    expect(lease.phase()).toBe('reserved');
    expect(h.store.activateStopped).not.toHaveBeenCalled();
    expect(h.store.setStatus).not.toHaveBeenCalled();
    expect(h.runtimeChanged).not.toHaveBeenCalled();
  });

  it('reports exact durable owner and child statuses before result settlement effects', async () => {
    const h = harness(true);
    h.root.cachedStatus = 'blocked';
    const outcome = {
      status: 'done' as const,
      summary: 'done',
      result: workflowResult('DONE', 'done'),
    };

    await expect(h.internals.settleResult(h.root, outcome)).rejects.toThrow(
      new Error(
        'Runtime invariant failed: operation=settle_result card=project card_status=running activation=root-activation child=card-a child_status=running.',
      ),
    );
    expect(h.root.phase).toBe('active');
    expect(h.root.terminalWinner).toBe('open');
    expect(h.lease!.phase()).toBe('admitted');
    expect(h.store.read).toHaveBeenNthCalledWith(1, 'project');
    expect(h.store.read).toHaveBeenNthCalledWith(2, 'card-a');
    expect(h.store.read).toHaveBeenCalledTimes(2);
    expect(h.store.commitActivationOutcome).not.toHaveBeenCalled();
  });

  it('reports a missing recorded child without inventing a status before result settlement effects', async () => {
    const h = harness(true);
    h.store.read.mockImplementation((id: string) =>
      id === 'card-a' ? (null as never) : card('project'),
    );
    const outcome = {
      status: 'done' as const,
      summary: 'done',
      result: workflowResult('DONE', 'done'),
    };

    await expect(h.internals.settleResult(h.root, outcome)).rejects.toThrow(
      new Error(
        "Runtime invariant failed: operation=settle_result card=project activation=root-activation; owned child card 'card-a' not found.",
      ),
    );
    expect(h.root.phase).toBe('active');
    expect(h.root.terminalWinner).toBe('open');
    expect(h.lease!.phase()).toBe('admitted');
    expect(h.store.commitActivationOutcome).not.toHaveBeenCalled();
  });

  it.each([
    {
      path: 'fulfillment',
      activate: (
        actor: CardProcessActor,
        outcome: Exclude<CardActivationOutcome, { status: 'cancelled' | 'stopped' }>,
      ) => jest.spyOn(actor, 'activate').mockResolvedValueOnce(outcome),
    },
    {
      path: 'rejection',
      activate: (actor: CardProcessActor) =>
        jest
          .spyOn(actor, 'activate')
          .mockRejectedValueOnce(new Error('processor activation failed')),
    },
  ])(
    'routes $path-path result-settlement rejection through one runtime-failure halt with original evidence',
    async ({ activate }) => {
      const h = harness(true);
      const outcome = {
        status: 'done' as const,
        summary: 'done',
        result: workflowResult('DONE', 'done'),
      };
      const ownerSettlement = h.root.settlement.promise.catch((error) => error);
      const childSettlement = h.child!.settlement.promise.catch((error) => error);
      activate(h.rootProcessor.actor, outcome);

      h.internals.activateProcessor(h.root);
      await nextTurn();

      const halt = h.internals.halt;
      expect(halt).not.toBeNull();
      expect(halt?.trigger).toBe('runtime_failure');
      expect(halt?.failure).toBeInstanceOf(Error);
      expect(halt?.failure?.message).toBe(
        'Runtime invariant failed: operation=settle_result card=project card_status=running activation=root-activation child=card-a child_status=running.',
      );
      await expect(ownerSettlement).resolves.toBe(halt?.failure);
      await expect(childSettlement).resolves.toBe(halt?.interruption);
      expect(h.store.commitActivationOutcome).not.toHaveBeenCalled();

      h.rootProcessor.join.resolve([]);
      h.childProcessor!.join.resolve([]);
      h.processTermination.resolve(processReport);
      await expect(within(halt!.promise)).resolves.toBeUndefined();
      await nextTurn();
    },
  );

  it('ignores a stale settlement observer when no run or halt remains', () => {
    const h = harness();
    const staleProcessor = processor();
    const staleOwner = new CardActivationOwner({
      card: card('project'),
      processor: staleProcessor.actor,
      activationId: 'stale-root',
      entry: 'BACKLOG',
      phase: 'prepared_root',
    });
    staleOwner.phase = 'active';
    h.internals.activationOwners.clear();
    h.internals.runIdentity = null;
    h.internals.currentCardId = null;
    h.internals.status = 'stopped';

    expect(() =>
      h.internals.haltOnSettlementFailure(staleOwner, new Error('stale settlement')),
    ).not.toThrow();

    expect(h.internals.halt).toBeNull();
    expect(h.internals.status).toBe('stopped');
    expect(h.internals.currentCardId).toBeNull();
    expect(h.terminateScopeTree).not.toHaveBeenCalled();
    expect(h.store.commitActivationOutcome).not.toHaveBeenCalled();
    expect(h.store.setStatus).not.toHaveBeenCalled();
    expect(h.store.stopRunning).not.toHaveBeenCalled();
  });

  it('contains a live run once for a distinct stale owner without attributing its failure', async () => {
    const h = harness();
    const staleProcessor = processor();
    const staleOwner = new CardActivationOwner({
      card: card('project'),
      processor: staleProcessor.actor,
      activationId: 'stale-root',
      entry: 'BACKLOG',
      phase: 'prepared_root',
    });
    staleOwner.phase = 'active';
    const currentSettlement = h.root.settlement.promise.catch((error) => error);

    h.internals.haltOnSettlementFailure(staleOwner, new Error('obsolete owner failure'));

    const halt = h.internals.halt;
    expect(halt).not.toBeNull();
    expect(halt?.trigger).toBe('runtime_failure');
    expect(halt?.owners).toEqual([h.root]);
    expect(halt?.failure).toBeUndefined();
    expect(h.terminateScopeTree).toHaveBeenCalledTimes(1);
    await expect(currentSettlement).resolves.toBe(halt?.interruption);

    h.rootProcessor.join.resolve([]);
    h.processTermination.resolve(processReport);
    await expect(within(halt!.promise)).resolves.toBeUndefined();
  });

  it('joins a retained halt for a stale owner without repeating termination', async () => {
    const h = harness();
    const staleProcessor = processor();
    const staleOwner = new CardActivationOwner({
      card: card('project'),
      processor: staleProcessor.actor,
      activationId: 'stale-root',
      entry: 'BACKLOG',
      phase: 'prepared_root',
    });
    staleOwner.phase = 'active';
    void h.root.settlement.promise.catch(() => undefined);
    const stop = h.supervisor.stopProject();
    const halt = h.internals.halt;

    h.internals.haltOnSettlementFailure(staleOwner, new Error('obsolete owner failure'));

    expect(h.internals.halt).toBe(halt);
    expect(h.internals.halt?.promise).toBe(halt?.promise);
    expect(h.terminateScopeTree).toHaveBeenCalledTimes(1);
    h.rootProcessor.join.resolve([]);
    h.processTermination.resolve(processReport);
    await expect(within(stop)).resolves.toEqual({ status: 'stopped', contained: true });
  });

  it.each([
    {
      name: 'missing linked membership',
      configure: (h: ReturnType<typeof harness>) => {
        h.store.listChildren.mockImplementation((id: string) =>
          id === 'project' ? ['card-a'] : [],
        );
        h.store.read.mockImplementation((id: string) =>
          id === 'card-a' ? (null as never) : card('project'),
        );
      },
      error: "Linked child 'card-a' of 'project' is missing.",
    },
    {
      name: 'branching running children',
      configure: (h: ReturnType<typeof harness>) => {
        h.store.listChildren.mockImplementation((id: string) =>
          id === 'project' ? ['card-a', 'card-b'] : [],
        );
      },
      error: "Running card 'project' has more than one running direct child.",
    },
    {
      name: 'discontinuous running descendant',
      configure: (h: ReturnType<typeof harness>) => {
        h.lifecycle.set('card-a', 'stopped');
        h.store.listChildren.mockImplementation((id: string) =>
          id === 'project' ? ['card-a'] : id === 'card-a' ? ['card-a-b'] : [],
        );
      },
      error: "Linked running card 'card-a-b' is outside the unique project-rooted running chain.",
    },
    {
      name: 'additional card in a valid running chain',
      configure: (h: ReturnType<typeof harness>) => {
        h.store.listChildren.mockImplementation((id: string) =>
          id === 'project' ? ['card-a'] : [],
        );
      },
      error:
        "Natural root settlement requires the durable running chain to be exactly ['project'].",
    },
    {
      name: 'empty durable running chain',
      configure: (h: ReturnType<typeof harness>) => {
        h.lifecycle.set('project', 'stopped');
      },
      error:
        "Natural root settlement requires the durable running chain to be exactly ['project'].",
    },
  ])(
    'rejects natural root settlement before publication for $name',
    async ({ configure, error }) => {
      const h = harness();
      configure(h);
      const outcome = {
        status: 'done' as const,
        summary: 'done',
        result: workflowResult('DONE', 'done'),
      };

      await expect(h.internals.settleResult(h.root, outcome)).rejects.toThrow(error);
      expect(h.store.commitActivationOutcome).not.toHaveBeenCalled();
      expect(h.root.phase).toBe('active');
      expect(h.root.terminalWinner).toBe('open');
    },
  );

  it.each([false, true])(
    'halts a running publication whose canonical append is visible=%s, then uses normal recovery',
    async (canonical) => {
      const { cards, supervisor } = await rootLaunch();
      const original = cards.setStatus.bind(cards);
      const failure = new Error('publication outcome unknown');
      const write = jest.spyOn(cards, 'setStatus').mockImplementationOnce((id, status) => {
        if (canonical) original(id, status);
        throw failure;
      });

      await expect(supervisor.startProject()).rejects.toBe(failure);
      expect(write).toHaveBeenCalledTimes(1);
      expect(cards.read('project')!.lifecycle.status).toBe(canonical ? 'running' : 'backlog');
      while (supervisor.getStatus().status === 'closing') await nextTurn();
      expect(supervisor.getStatus().status).toBe('stopped');
      write.mockRestore();

      const recovered = await supervisor.startProject();
      if (!recovered.started) throw new Error('Recovery Run was rejected.');
      expect(cards.read('project')!.lifecycle.status).toBe('running');
      await expect(supervisor.stopProject()).resolves.toEqual({
        status: 'stopped',
        contained: true,
      });
    },
  );

  it.each([false, true])(
    'accepts either valid durable prefix when a terminal publication throws after canonical visibility=%s',
    async (canonical) => {
      const h = harness();
      const publicationFailure = new Error('terminal publication outcome unknown');
      let durableTerminal = false;
      h.store.commitActivationOutcome.mockImplementationOnce(() => {
        if (canonical) durableTerminal = true;
        throw publicationFailure;
      });
      const ownerSettlement = h.root.settlement.promise.catch((error) => error);
      const outcome = {
        status: 'done' as const,
        summary: 'done',
        result: workflowResult('DONE', 'done'),
      };

      await expect(h.internals.settleResult(h.root, outcome)).resolves.toBeUndefined();
      await expect(ownerSettlement).resolves.toBe(publicationFailure);
      expect(h.store.commitActivationOutcome).toHaveBeenCalledTimes(1);
      expect(durableTerminal).toBe(canonical);
      h.rootProcessor.join.resolve([]);
      h.processTermination.resolve(processReport);
      await expect(h.internals.halt!.promise).resolves.toBeUndefined();
      expect(h.store.commitActivationOutcome).toHaveBeenCalledTimes(1);
    },
  );

  it('delivers publication uncertainty before installing the ordinary halt', () => {
    const h = harness(true);
    const failure = new PublicationOutcomeUnknownError();
    expect(() =>
      h.internals.publish(h.child!, () => {
        throw failure;
      }),
    ).toThrow(testApplicationFatalDelivery);
    expect(h.internals.halt).toBeNull();
    expect(h.supervisor.getStatus().status).toBe('running');
    expect(h.rootProcessor.actor.joinActivation).not.toHaveBeenCalled();
    expect(h.childProcessor!.actor.joinActivation).not.toHaveBeenCalled();
    expect(h.terminateScopeTree).not.toHaveBeenCalled();
  });

  it('delivers closing interruption despite failed invalidation and retains it ahead of join failure', async () => {
    const h = harness(true);
    const notification = new Error('closing invalidation');
    h.runtimeChanged.mockImplementationOnce(() => { throw notification; });
    const stop = h.supervisor.stopProject();
    const rejected = expect(within(stop)).rejects.toBe(notification);
    const halt = h.internals.halt!;
    expect(halt.failure).toBeUndefined();
    for (const promise of [h.lease!.activation, h.root.settlement.promise, h.child!.settlement.promise])
      await expect(within(promise)).rejects.toBe(halt.interruption);
    expect(h.rootProcessor.actor.joinActivation).toHaveBeenCalledTimes(1);
    expect(h.childProcessor!.actor.joinActivation).toHaveBeenCalledTimes(1);
    expect(h.terminateScopeTree).toHaveBeenCalledTimes(1);
    h.rootProcessor.join.reject(new Error('later join'));
    h.processTermination.resolve(processReport);
    await nextTurn();
    expect(h.internals.status).toBe('closing');
    h.childProcessor!.join.resolve([]);
    await rejected;
    expect(h.internals.status).toBe('error');
    expect(h.internals.halt).toBe(halt);
  });

  it('delivers closing invalidation uncertainty fatally before joins or termination', () => {
    const failure = new PublicationOutcomeUnknownError();
    const publicationOutcomeUnknown = jest.fn((error: PublicationOutcomeUnknownError): never => { throw error; });
    const h = harness(true, { publicationOutcomeUnknown });
    h.runtimeChanged.mockImplementationOnce(() => { throw failure; });
    expect(() => h.supervisor.stopProject()).toThrow(failure);
    expect(publicationOutcomeUnknown).toHaveBeenCalledTimes(1);
    expect(publicationOutcomeUnknown.mock.calls[0]![0]).toBe(failure);
    expect(h.lease!.phase()).toBe('admitted');
    expect(h.rootProcessor.actor.joinActivation).not.toHaveBeenCalled();
    expect(h.childProcessor!.actor.joinActivation).not.toHaveBeenCalled();
    expect(h.terminateScopeTree).not.toHaveBeenCalled();
  });

  it('shares one freeze, interruption, joins, and process termination across Stop and application close', async () => {
    const h = harness(true);
    const first = h.supervisor.stopProject();
    expect(() => h.supervisor.assertInterventionReady()).toThrow(
      'Analyst mutation requires an intervention-ready stopped or settled paused runtime.',
    );
    const interruption = h.internals.halt!.interruption;
    const second = h.supervisor.stopProject();
    h.supervisor.closeApplicationAdmission();
    const app = h.supervisor.cleanupForApplicationStop();

    expect(h.root.abortController.signal.reason).toBe(interruption);
    expect(h.child!.abortController.signal.reason).toBe(interruption);
    expect(h.rootProcessor.dispose).toHaveBeenCalledTimes(1);
    expect(h.childProcessor!.dispose).toHaveBeenCalledTimes(1);
    expect(h.terminateScopeTree).toHaveBeenCalledTimes(1);
    h.rootProcessor.join.resolve([]);
    h.childProcessor!.join.resolve([]);
    h.processTermination.resolve(processReport);

    await expect(within(first)).resolves.toEqual({ status: 'stopped', contained: true });
    await expect(within(second)).resolves.toEqual({ status: 'stopped', contained: true });
    await expect(within(app)).resolves.toBeUndefined();
    expect(() => h.supervisor.assertInterventionReady()).not.toThrow();
    await expect(h.supervisor.stopProject()).resolves.toEqual({
      status: 'stopped',
      contained: false,
    });
  });

  it('publishes every frozen owner membership target only after authoritative halt removal', async () => {
    const h = harness(true);
    const rootSession = 'agent:planner:project' as const;
    const childSession = 'agent:executor:card-a' as const;
    jest
      .spyOn(h.rootProcessor.actor, 'executingLlmSnapshot')
      .mockReturnValue({ sessionId: rootSession } as never);
    jest
      .spyOn(h.childProcessor!.actor, 'executingLlmSnapshot')
      .mockReturnValue({ sessionId: childSession } as never);
    expect([...h.supervisor.captureAutonomousExecutingLlmSnapshots().keys()].sort()).toEqual(
      [childSession, rootSession].sort(),
    );

    const stop = h.supervisor.stopProject();
    expect(h.internals.activationOwners.size).toBe(2);
    expect(h.membershipRecords).toEqual([]);
    h.runtimeChanged.mockClear();

    h.rootProcessor.join.resolve([]);
    h.childProcessor!.join.resolve([]);
    h.processTermination.resolve(processReport);
    await expect(stop).resolves.toEqual({ status: 'stopped', contained: true });

    expect(h.runtimeChanged).toHaveBeenCalled();
    expect(h.membershipRecords).toHaveLength(2);
    expect(
      h.membershipRecords
        .map(({ target }) => target)
        .sort((a, b) => a.cardId.localeCompare(b.cardId)),
    ).toEqual([
      { scope: 'card', cardId: 'card-a' },
      { scope: 'card', cardId: 'project' },
    ]);
    for (const record of h.membershipRecords) {
      expect(record.ownersCleared).toBe(true);
      expect(record.liveIds).not.toContain(rootSession);
      expect(record.liveIds).not.toContain(childSession);
    }
    expect(h.supervisor.captureAutonomousExecutingLlmSnapshots().size).toBe(0);
  });

  it('abandons a near-terminal result after its possible publication and performs no post-freeze natural release', async () => {
    const h = harness();
    const outcome = {
      status: 'done' as const,
      summary: 'done',
      result: workflowResult('DONE', 'done'),
    };
    const settlement = h.internals.settleResult(h.root, outcome);
    expect(h.store.commitActivationOutcome).toHaveBeenCalledTimes(1);
    const stop = h.supervisor.stopProject();
    expect(h.internals.activationOwners.get('project')).toBe(h.root);

    h.rootProcessor.join.resolve([]);
    h.processTermination.resolve(processReport);
    await expect(settlement).resolves.toBeUndefined();
    await expect(stop).resolves.toEqual({ status: 'stopped', contained: true });
    expect(h.store.commitActivationOutcome).toHaveBeenCalledTimes(1);
  });

  it('fences cancellation publication after Stop freezes a joining cancellation', async () => {
    const h = harness();
    const cancellation = h.supervisor.cancelCard('project', 'cancel now');
    const stop = h.supervisor.stopProject();
    h.rootProcessor.join.resolve([]);
    h.processTermination.resolve(processReport);

    await expect(within(cancellation)).rejects.toBeInstanceOf(RuntimeStoppedInterruption);
    await expect(within(stop)).resolves.toEqual({ status: 'stopped', contained: true });
    expect(h.store.setStatus).not.toHaveBeenCalled();
  });

  it.each(['listChildren', 'stored setStatus', 'owner setStatus'] as const)(
    'rejects cancellation and its joiner before containment finishes on %s failure',
    async (fault) => {
      const h = harness(true);
      const beginHalt = jest.spyOn(h.internals, 'beginHalt');
      const deliver = jest.spyOn(h.lease!, 'deliverOutcome');
      const failure = new Error(`Failed ${fault}`);
      const publication = fault === 'owner setStatus';
      const writes = fault === 'listChildren' ? [] : [[publication ? 'card-a' : 'card-a-a', 'cancelled']];
      if (fault === 'listChildren') {
        h.store.listChildren.mockImplementationOnce(id => {
          expect(id).toBe('card-a');
          throw failure;
        });
      } else {
        if (!publication) {
          h.lifecycle.set('card-a-a', 'backlog');
          h.store.listChildren.mockReturnValueOnce(['card-a-a']);
        }
        h.store.setStatus.mockImplementationOnce(() => { throw failure; });
      }

      const cancellation = h.supervisor.cancelCard(fault === 'stored setStatus' ? 'project' : 'card-a', 'cancel');
      const joiner = h.supervisor.cancelCard('card-a', 'join');
      expect(h.lease!.phase()).toBe('settling');
      expect(h.childProcessor!.actor.joinActivation).toHaveBeenCalledTimes(1);
      h.childProcessor!.join.resolve([]);
      await Promise.all([
        expect(within(cancellation)).rejects.toBe(failure),
        expect(within(joiner)).rejects.toBe(failure),
      ]);

      const halt = h.internals.halt!;
      expect(halt.trigger).toBe(publication ? 'publication_failure' : 'runtime_failure');
      expect(halt.owners).toEqual([h.root, h.child]);
      expect(beginHalt.mock.calls).toEqual(publication
        ? [['publication_failure', h.child, failure]]
        : [['runtime_failure']]);
      expect(h.terminateScopeTree).toHaveBeenCalledTimes(1);
      expect(h.lease!.phase()).toBe('interrupted');
      await expect(within(h.lease!.activation)).rejects.toBe(halt.interruption);
      await expect(within(h.root.settlement.promise)).rejects.toBe(halt.interruption);
      await expect(within(h.child!.settlement.promise)).rejects.toBe(publication ? failure : halt.interruption);
      expect(h.store.setStatus.mock.calls).toEqual(writes);

      const stop = h.supervisor.stopProject();
      expect(h.internals.halt).toBe(halt);
      h.rootProcessor.join.resolve([]);
      h.processTermination.resolve(processReport);
      await expect(within(stop)).resolves.toEqual({ status: 'stopped', contained: true });
      expect(h.internals.activationOwners.size).toBe(0);
      expect(h.internals.halt).toBeNull();
      expect(h.terminateScopeTree).toHaveBeenCalledTimes(1);
      expect(deliver).not.toHaveBeenCalled();
      expect(h.store.setStatus.mock.calls).toEqual(writes);
    },
  );

  it('keeps the original Stop interruption when Stop takes over after a stored cancellation', async () => {
    const h = harness(true);
    const beginHalt = jest.spyOn(h.internals, 'beginHalt');
    const deliver = jest.spyOn(h.lease!, 'deliverOutcome');
    h.lifecycle.set('card-a-a', 'backlog');
    h.lifecycle.set('card-a-b', 'backlog');
    h.store.listChildren.mockReturnValueOnce(['card-a-a', 'card-a-b']);
    const write = h.store.setStatus.getMockImplementation()!;
    let stop!: ReturnType<typeof h.supervisor.stopProject>;
    h.store.setStatus.mockImplementationOnce((id, status) => {
      const result = write(id, status);
      stop = h.supervisor.stopProject();
      return result;
    });
    const cancellation = h.supervisor.cancelCard('card-a', 'cancel').catch(error => error);
    h.childProcessor!.join.resolve([]);
    const rejection = await within(cancellation);
    const halt = h.internals.halt!;
    expect(halt.trigger).toBe('stop');
    expect(rejection).toBe(halt.interruption);
    await expect(within(h.lease!.activation)).rejects.toBe(halt.interruption);
    expect(beginHalt.mock.calls).toEqual([['stop']]);
    h.rootProcessor.join.resolve([]);
    h.processTermination.resolve(processReport);
    await expect(within(stop)).resolves.toEqual({ status: 'stopped', contained: true });
    expect(h.terminateScopeTree).toHaveBeenCalledTimes(1);
    expect(h.store.setStatus.mock.calls).toEqual([['card-a-a', 'cancelled']]);
    expect(h.lifecycle.get('card-a-a')).toBe('cancelled');
    expect(deliver).not.toHaveBeenCalled();
    expect(h.internals.activationOwners.size).toBe(0);
  });

  it('leaves unrelated live work running on a stored-only cancellation failure', async () => {
    const h = harness(true);
    const failure = new Error('Stored write failed');
    h.lifecycle.set('card-b', 'backlog');
    h.store.setStatus.mockImplementationOnce(() => { throw failure; });
    await expect(h.supervisor.cancelCard('card-b', 'stored only')).rejects.toBe(failure);
    expect(h.store.setStatus.mock.calls).toEqual([['card-b', 'cancelled']]);
    expect(h.internals.halt).toBeNull();
    expect(h.terminateScopeTree).not.toHaveBeenCalled();
    expect(h.supervisor.getStatus().status).toBe('running');
    expect(h.lease!.phase()).toBe('admitted');
    expect(h.rootProcessor.dispose).not.toHaveBeenCalled();
    expect(h.childProcessor!.dispose).not.toHaveBeenCalled();
  });

  it.each(['interrupt', 'cancel'] as const)('denies a conflicted %s suffix before claiming or disposing any ancestor', async winner => {
    const h = harness(true);
    if (!h.child) throw new Error('Expected child owner.');
    h.child.terminalWinner = winner;
    h.child.phase = 'settling';

    await expect(h.supervisor.cancelCard('project', 'must be all or deny')).rejects.toThrow(
      "Card 'card-a' cannot be cancelled while activation ownership is 'settling'.",
    );

    expect(h.root.terminalWinner).toBe('open');
    expect(h.root.phase).toBe('active');
    expect(h.rootProcessor.dispose).not.toHaveBeenCalled();
    expect(h.childProcessor!.dispose).not.toHaveBeenCalled();
    expect(h.internals.halt).toBeNull();
    expect(h.terminateScopeTree).not.toHaveBeenCalled();
    expect(h.store.setStatus).not.toHaveBeenCalled();
  });

  it('hands a cancellation preparation exception to the existing halt without stranding claimed owners', async () => {
    const h = harness(true);
    const failure = new Error('cancellation preparation failed');
    jest.spyOn(h.rootProcessor.actor, 'prepareForRuntimeHalt').mockImplementationOnce(() => {
      expect(h.root.terminalWinner).toBe('cancel');
      expect(h.child!.terminalWinner).toBe('cancel');
      throw failure;
    });
    const cancellation = h.supervisor.cancelCard('project', 'cancel suffix');
    void cancellation.catch(() => undefined);
    try {
      await expect(cancellation).rejects.toBe(failure);
      expect(h.internals.halt?.trigger).toBe('runtime_failure');
      expect(h.internals.halt?.owners).toEqual([h.root, h.child]);
      expect(h.root.abortController.signal.aborted).toBe(true);
      expect(h.child!.abortController.signal.aborted).toBe(true);
      expect(h.lease!.phase()).toBe('interrupted');
      expect(h.store.setStatus).not.toHaveBeenCalled();
    } finally {
      h.rootProcessor.join.resolve([]);
      h.childProcessor!.join.resolve([]);
      h.processTermination.resolve(processReport);
      await h.supervisor.stopProject();
    }
    expect(h.internals.activationOwners.size).toBe(0);
    expect(h.supervisor.getStatus().status).toBe('stopped');
  });

  it('prepares the complete claimed cancellation suffix before any activation abort and releases child first', async () => {
    const h = harness(true);
    const prepared = new Map<CardActivationOwner, unknown>();
    for (const owner of [h.root, h.child!]) {
      jest.spyOn(owner.processor, 'prepareForRuntimeHalt').mockImplementation((reason) => {
        expect(h.root.terminalWinner).toBe('cancel');
        expect(h.child!.terminalWinner).toBe('cancel');
        expect(h.root.abortController.signal.aborted).toBe(false);
        expect(h.child!.abortController.signal.aborted).toBe(false);
        prepared.set(owner, reason);
      });
    }
    const cancellation = h.supervisor.cancelCard('project', 'cancel complete suffix');
    void cancellation.catch(() => undefined);
    try {
      expect(prepared.size).toBe(2);
      expect(h.root.abortController.signal.reason).toBe(prepared.get(h.root));
      expect(h.child!.abortController.signal.reason).toBe(prepared.get(h.child!));
      expect(prepared.get(h.root)).not.toBe(prepared.get(h.child!));
      expect(h.childProcessor!.actor.joinActivation).toHaveBeenCalledTimes(1);
      expect(h.rootProcessor.actor.joinActivation).not.toHaveBeenCalled();
      expect(h.store.setStatus).not.toHaveBeenCalled();
      h.childProcessor!.join.resolve([]);
      await nextTurn();
      expect(h.store.setStatus.mock.calls).toEqual([['card-a', 'cancelled']]);
      expect(h.internals.activationOwners.has('card-a')).toBe(false);
      expect(h.internals.activationOwners.get('project')).toBe(h.root);
      expect(h.lease!.phase()).toBe('released');
      await expect(h.lease!.activation).resolves.toEqual({
        status: 'cancelled',
        summary: 'cancel complete suffix',
      });
      expect(h.rootProcessor.actor.joinActivation).toHaveBeenCalledTimes(1);
      h.rootProcessor.join.resolve([]);
      await expect(cancellation).resolves.toEqual({ card_id: 'project', status: 'cancelled', cancelled_card_ids: ['card-a', 'project'] });
      await expect(h.root.settlement.promise).resolves.toEqual({
        status: 'cancelled',
        summary: 'cancel complete suffix',
      });
      expect(h.store.setStatus.mock.calls).toEqual([['card-a', 'cancelled'], ['project', 'cancelled']]);
      expect(h.internals.activationOwners.size).toBe(0);
    } finally {
      h.childProcessor!.join.resolve([]);
      h.rootProcessor.join.resolve([]);
      h.processTermination.resolve(processReport);
      await cancellation.catch(() => undefined);
      await h.supervisor.stopProject().catch(() => undefined);
    }
  });

  it('delivers stored cancellation uncertainty once without further traversal, settlement or containment', async () => {
    const failure = new PublicationOutcomeUnknownError();
    const publicationOutcomeUnknown = jest.fn((error: PublicationOutcomeUnknownError): never => { throw error; });
    const h = harness(true, { publicationOutcomeUnknown });
    const beginHalt = jest.spyOn(h.internals, 'beginHalt');
    const deliver = jest.spyOn(h.lease!, 'deliverOutcome');
    const interrupt = jest.spyOn(h.lease!, 'interrupt');
    h.lifecycle.set('card-a-a', 'backlog');
    h.lifecycle.set('card-a-b', 'backlog');
    h.store.listChildren.mockReturnValueOnce(['card-a-a', 'card-a-b']);
    h.store.setStatus.mockImplementationOnce(() => { throw failure; });
    const cancellation = h.supervisor.cancelCard('project', 'cancel suffix');
    h.childProcessor!.join.resolve([]);
    await expect(within(cancellation)).rejects.toBe(failure);
    expect(publicationOutcomeUnknown).toHaveBeenCalledTimes(1);
    expect(publicationOutcomeUnknown.mock.calls[0]![0]).toBe(failure);
    expect(h.store.listChildren.mock.calls).toEqual([['card-a'], ['card-a-a']]);
    expect(h.store.read.mock.calls).toEqual([['card-a-a']]);
    expect(h.store.setStatus.mock.calls).toEqual([['card-a-a', 'cancelled']]);
    expect(h.rootProcessor.actor.joinActivation).not.toHaveBeenCalled();
    expect(beginHalt).not.toHaveBeenCalled();
    expect(h.terminateScopeTree).not.toHaveBeenCalled();
    expect(deliver).not.toHaveBeenCalled();
    expect(interrupt).not.toHaveBeenCalled();
  });

  it.each(['preparation', 'join'] as const)('delivers cancellation %s uncertainty fatally without follow-on abort, halt or publication', async (phase) => {
    const failure = new PublicationOutcomeUnknownError();
    const publicationOutcomeUnknown = jest.fn((error: PublicationOutcomeUnknownError): never => { throw error; });
    const h = harness(false, { publicationOutcomeUnknown });
    if (phase === 'preparation')
      jest.spyOn(h.rootProcessor.actor, 'prepareForRuntimeHalt').mockImplementationOnce(() => { throw failure; });
    const cancellation = h.supervisor.cancelCard('project', 'cancel with uncertain publication');
    void cancellation.catch(() => undefined);
    if (phase === 'join') h.rootProcessor.join.reject(failure);
    try {
      await expect(cancellation).rejects.toBe(failure);
      expect(publicationOutcomeUnknown).toHaveBeenCalledTimes(1);
      expect(publicationOutcomeUnknown).toHaveBeenCalledWith(failure);
      expect(h.root.abortController.signal.aborted).toBe(phase === 'join');
      expect(h.internals.halt).toBeNull();
      expect(h.terminateScopeTree).not.toHaveBeenCalled();
      expect(h.store.setStatus).not.toHaveBeenCalled();
      expect(h.internals.activationOwners.get('project')).toBe(h.root);
    } finally {
      // The fatal port never returns in production. Release only test-owned deferreds;
      // do not simulate follow-on runtime cleanup after the fatal boundary.
      if (phase === 'preparation') h.rootProcessor.join.resolve([]);
      h.processTermination.resolve(processReport);
    }
  });

  it('interrupts a reserved child admission attempted after freeze without installing work', async () => {
    const h = harness();
    const stop = h.supervisor.stopProject();
    const lease = new ChildInvocationLease(
      { ...interruptionIdentity, toolCallId: 'late' } as never,
      'card-a',
    );
    const activation = h.internals.activateChild(
      h.root,
      'card-a',
      'Complete the child task.',
      lease,
      testPlannerAuthority(),
      new AbortController().signal,
    );

    await expect(within(activation)).rejects.toBe(h.internals.halt!.interruption);
    expect(lease.phase()).toBe('rejected');
    expect(h.internals.activationOwners.has('card-a')).toBe(false);
    h.rootProcessor.join.resolve([]);
    h.processTermination.resolve(processReport);
    await expect(stop).resolves.toEqual({ status: 'stopped', contained: true });
  });

  it('retains a failed halt and frozen graph, rejects Run, and never starts a second cleanup', async () => {
    const h = harness();
    const joinFailure = new Error('join failed');
    const first = h.supervisor.stopProject();
    const concurrent = h.supervisor.stopProject();
    h.rootProcessor.join.reject(joinFailure);
    h.processTermination.resolve(processReport);
    await expect(within(first)).rejects.toBe(joinFailure);
    await expect(within(concurrent)).rejects.toBe(joinFailure);
    expect(h.supervisor.getStatus().status).toBe('error');
    expect(() => h.supervisor.assertInterventionReady()).toThrow(
      'Analyst mutation requires an intervention-ready stopped or settled paused runtime.',
    );
    expect(h.internals.activationOwners.get('project')).toBe(h.root);

    await expect(h.supervisor.stopProject()).rejects.toBe(joinFailure);
    h.supervisor.closeApplicationAdmission();
    await expect(h.supervisor.cleanupForApplicationStop()).rejects.toMatchObject({
      cause: joinFailure,
    });
    const run = await within(h.supervisor.startProject());
    expect(run).toMatchObject({ status: 'error', started: false });
    expect(h.rootProcessor.actor.joinActivation).toHaveBeenCalledTimes(1);
    expect(h.terminateScopeTree).toHaveBeenCalledTimes(1);
    await nextTurn();
  });

  it('routes an exact child actor-main notification through the singular frozen halt with every join observed', async () => {
    const h = harness(true);
    const failure = new Error('child actor-main failure');
    const rootSettlement = h.root.settlement.promise.catch((error) => error);
    const childSettlement = h.child!.settlement.promise.catch((error) => error);
    const leaseSettlement = h.lease!.activation.catch((error) => error);

    h.internals.onProcessorActorMainFailure(h.child!.cardId, h.child!.activationId, failure);
    h.rootProcessor.join.resolve([]);
    h.childProcessor!.join.reject(failure);
    h.processTermination.resolve(processReport);

    await expect(within(rootSettlement)).resolves.toBe(h.internals.halt!.interruption);
    await expect(within(childSettlement)).resolves.toBe(h.internals.halt!.interruption);
    await expect(within(leaseSettlement)).resolves.toBe(h.internals.halt!.interruption);
    await expect(within(h.internals.halt!.promise)).rejects.toBe(failure);
    expect(h.rootProcessor.actor.joinActivation).toHaveBeenCalledTimes(1);
    expect(h.childProcessor!.actor.joinActivation).toHaveBeenCalledTimes(1);
    expect(h.terminateScopeTree).toHaveBeenCalledTimes(1);
    expect(h.store.commitActivationOutcome).not.toHaveBeenCalled();
    expect(h.supervisor.getStatus().status).toBe('error');
  });

  it('retains structurally earlier synchronous containment failure while joining later actor and process failures', async () => {
    const h = harness(true);
    const actorFailure = new Error('actor failure A');
    const cleanupFailure = new Error('cleanup failure B');
    const laterJoinFailure = new Error('later child join failure');
    const terminationFailure = new Error('later termination failure');
    h.rootProcessor.dispose.mockImplementationOnce(() => {
      throw cleanupFailure;
    });
    void h.root.settlement.promise.catch(() => undefined);
    void h.child!.settlement.promise.catch(() => undefined);

    h.internals.onProcessorActorMainFailure(h.root.cardId, h.root.activationId, actorFailure);
    h.rootProcessor.join.reject(actorFailure);
    h.childProcessor!.join.reject(laterJoinFailure);
    h.processTermination.reject(terminationFailure);

    await expect(within(h.internals.halt!.promise)).rejects.toBe(cleanupFailure);
    expect(h.rootProcessor.dispose).toHaveBeenCalledTimes(1);
    expect(h.childProcessor!.dispose).toHaveBeenCalledTimes(1);
    expect(h.rootProcessor.actor.joinActivation).toHaveBeenCalledTimes(1);
    expect(h.childProcessor!.actor.joinActivation).toHaveBeenCalledTimes(1);
    expect(h.terminateScopeTree).toHaveBeenCalledTimes(1);
    expect(h.supervisor.getStatus().status).toBe('error');
  });
});
