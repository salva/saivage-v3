import type { ProviderTurnCompletion } from '../../../src/contracts/index.js';
import { TEST_SELECTED_CONFIG_PATH } from '../../helpers/workspace-selected-config.js';
import { testNotificationAuthority } from '../../helpers/capability-grants.js';
import { afterEach, expect, test, jest } from '@jest/globals';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createSupervisorRuntimeApi } from '../../../src/runtime/actors/supervisor-runtime-api.js';
import type { CardActivationOwner } from '../../../src/runtime/actors/card-activation-owner.js';
import { RuntimeGate } from '../../../src/runtime/runtime-gate.js';
import { NO_FRESHNESS_EFFECTS } from '../../../src/contracts/index.js';
import { CardService, initProjectTree, TEST_RUNTIME_WORKFLOWS } from '../../helpers/canonical-project.js';
import { cleanupTestProcessRunners, createTestProcessRunner } from '../../helpers/test-process-runner.js';
import { createTestPromptTemplateRegistry } from '../../helpers/prompt-template-registry.js';
import { scriptedAdmissionProvider, testAutonomousCompaction } from '../../helpers/llm-test-helpers.js';
import { testApplicationFatalPort } from '../../helpers/test-application-fatal-port.js';
import { nativeGitRefs } from '../../../src/runtime/git-workflow.js';
import { readCardExecutions } from '../../../src/persistence/card-execution-log.js';
import type { GitWorkflowPolicy } from '../../../src/runtime/card-process/card-process-config.js';
import { createObservedCollections } from '../../../src/retrieval/index.js';

const roots: string[] = [];
const identity = { GIT_AUTHOR_NAME: 'Native Supervisor', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
  GIT_COMMITTER_NAME: 'Native Supervisor', GIT_COMMITTER_EMAIL: 'fixture@example.invalid' };
const prior = Object.fromEntries(Object.keys(identity).map(key => [key, process.env[key]]));
afterEach(async () => {
  for (const root of roots.splice(0)) await cleanupTestProcessRunners(root);
  for (const [key, value] of Object.entries(prior)) value === undefined ? delete process.env[key] : process.env[key] = value;
});
function git(root: string, ...args: string[]): string {
  const result = spawnSync('git', args, { cwd: root, env: { ...process.env, ...identity }, encoding: 'utf8', timeout: 5000 });
  if (result.status !== 0) throw new Error(`Fixture Git ${args[0]} failed: ${result.stderr}`);
  return result.stdout.trim();
}
function fixture() {
  Object.assign(process.env, identity);
  const root = mkdtempSync(join(tmpdir(), 'native-source-')); roots.push(root);
  git(root, 'init', '-b', 'main');
  writeFileSync(join(root, '.gitignore'), '.saivage/\n');
  writeFileSync(join(root, 'source.txt'), 'delivery source\n');
  git(root, 'add', '--all'); git(root, 'commit', '-m', 'fixture delivery');
  const tip = git(root, 'rev-parse', 'HEAD');
  initProjectTree(root);
  const store = new CardService(root);
  const namespace = 'refs/saivage/supervisor';
  const branch = nativeGitRefs({ namespace, card_id: 'project' }, randomUUID()).branch_ref;
  git(root, 'branch', branch.slice('refs/heads/'.length));
  store.publishGitFacts('project', { kind: 'root', policy_digest: 'a'.repeat(64), branch_ref: branch,
    observed_tip: tip, base_oid: tip, parent: { branch_ref: 'refs/heads/main', observed_tip: tip },
    candidate: null, last_delivery: null, correction: null });
  // Source-owner integration fixture only: commissioning/compiler ON remain closed.
  const gitPolicy = { enabled: true, format_version: 1, delivery_branch: 'main', private_ref_namespace: namespace,
    source_roots: ['.'], excluded_paths: ['.git', '.saivage', 'excluded'], integration: 'squash',
    preservation: { source_checkpoint: 'eligible-worktree', interrupted_rebase: 'preserve-source-before-abort' },
    correction: { agent: 'executor', prompt: { reference: 'unused', compactable: true }, correction_prompt: { reference: 'unused', compactable: true } },
    review_bindings: {} } as GitWorkflowPolicy;
  return { root, store, tip, branch, workflows: { ...TEST_RUNTIME_WORKFLOWS, gitPolicy }, processes: createTestProcessRunner(root) };
}

test('consumed root handoff contains native correction selection failure without a detached rejection', async () => {
  const f = fixture();
  const gate = new RuntimeGate();
  const failure = new Error('native correction selection');
  const provider = scriptedAdmissionProvider(async () => { throw new Error('Unexpected provider turn'); });
  const admission = jest.spyOn(provider, 'preparePrimaryRequestAdmission');
  const execute = jest.spyOn(provider, 'executeAdmittedWithRecovery');
  const pinned = jest.spyOn(provider, 'preflightPinnedContentPolicyRequest');
  const executePinned = jest.spyOn(provider, 'executePinnedContentPolicyRequest');
  const commit = jest.spyOn(f.store, 'commitActivationOutcome');
  const terminate = jest.spyOn(f.processes.processRunner, 'terminateScopeTree');
  const reads: string[] = [];
  let owner!: CardActivationOwner;
  const supervisor = createSupervisorRuntimeApi({ ...testAutonomousCompaction, workflows: f.workflows,
    retrieval: createObservedCollections(f.root),
    selectedConfigPath: TEST_SELECTED_CONFIG_PATH, projectRoot: f.root, actorStore: f.store,
    conversations: { projectRoot: f.root }, runtimeGate: gate,
    processRunner: f.processes.processRunner, runtimeProcessRootScope: f.processes.runtimeProcessRootScope,
    processIdentity: { pid: 1, startedAt: '2026-10-26T00:00:00.000Z' },
    promptTemplates: createTestPromptTemplateRegistry(), fatalPort: testApplicationFatalPort,
    provider, freshness: NO_FRESHNESS_EFFECTS,
    runtimeStatusChanged(status) {
      if (status !== 'running') return;
      owner = internals.activationOwners.get('project')!;
      const read = f.store.read.bind(f.store);
      const selection = jest.spyOn(f.store, 'read').mockImplementationOnce(id => {
        reads.push(`input:${id}`);
        return read(id);
      });
      const activate = owner.processor.activate.bind(owner.processor);
      jest.spyOn(owner.processor, 'joinActivation');
      jest.spyOn(owner.processor, 'activate').mockImplementationOnce((input, signal) => {
        const correction = jest.spyOn(input.nativeSource!, 'correctionPending');
        selection.mockImplementationOnce(id => {
          expect(gate.isOpen).toBe(true);
          expect(correction).toHaveBeenCalledTimes(1);
          reads.push(`correction:${id}`);
          throw failure;
        });
        return activate(input, signal);
      });
    },
  });
  const internals = supervisor as unknown as {
    activationOwners: Map<string, CardActivationOwner>;
    beginHalt(trigger: string, owner: CardActivationOwner, failure: Error): Promise<void>;
  };
  const halt = jest.spyOn(internals, 'beginHalt');
  await expect(supervisor.startProject()).rejects.toBe(failure);
  expect(reads).toEqual(['input:project', 'correction:project']);
  expect(halt).toHaveBeenCalledTimes(1);
  expect(halt.mock.calls[0]![0]).toBe('runtime_failure');
  expect(halt.mock.calls[0]![1]).toBe(owner);
  expect(halt.mock.calls[0]![2]).toBe(failure);
  await expect(owner.settlement.promise).rejects.toBe(failure);
  await expect(halt.mock.results[0]!.value).resolves.toBeUndefined();
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(owner.processor.joinActivation).toHaveBeenCalledTimes(1);
  expect(terminate).toHaveBeenCalledTimes(1);
  expect(gate.isOpen).toBe(false);
  expect(supervisor.getStatus()).toMatchObject({ status: 'stopped', currentCardId: null });
  expect(internals.activationOwners.size).toBe(0);
  for (const call of [admission, execute, pinned, executePinned, commit]) expect(call).not.toHaveBeenCalled();
  expect(f.store.read('project')!.lifecycle.status).toBe('running');
  expect(readCardExecutions(f.root, 'project').filter(row => row.kind === 'native_finished').map(row => row.outcome))
    .toEqual(['entered']);
}, 120000);

test('real public Run enters root source and provider failure returns source before FAILED publication', async () => {
  const f = fixture();
  let stopped!: () => void;
  const settled = new Promise<void>(resolve => { stopped = resolve; });
  let calls = 0;
  const supervisor = createSupervisorRuntimeApi({ ...testAutonomousCompaction, workflows: f.workflows,
    retrieval: createObservedCollections(f.root),
    selectedConfigPath: TEST_SELECTED_CONFIG_PATH, projectRoot: f.root, actorStore: f.store, conversations: { projectRoot: f.root }, runtimeGate: new RuntimeGate(),
    processRunner: f.processes.processRunner, runtimeProcessRootScope: f.processes.runtimeProcessRootScope,
    processIdentity: { pid: 1, startedAt: '2026-10-26T00:00:00.000Z' },
    promptTemplates: createTestPromptTemplateRegistry(), fatalPort: testApplicationFatalPort,
    freshness: NO_FRESHNESS_EFFECTS, runtimeStatusChanged: status => { if (status === 'stopped' && calls) stopped(); },
    provider: scriptedAdmissionProvider(async () => {
      calls++;
      expect(git(f.root, 'symbolic-ref', 'HEAD')).toBe(f.branch);
      writeFileSync(join(f.root, 'source.txt'), 'unfinished root work\n');
      throw new Error('synthetic provider failure');
    }) });
  try {
    expect((await supervisor.startProject()).started).toBe(true);
    await settled;
    expect(calls).toBe(1);
    expect(git(f.root, 'symbolic-ref', 'HEAD')).toBe('refs/heads/main');
    expect(readFileSync(join(f.root, 'source.txt'), 'utf8')).toBe('delivery source\n');
    const card = f.store.read('project')!;
    expect(card.lifecycle.status).toBe('failed');
    expect(git(f.root, 'show', `${card.git!.observed_tip}:source.txt`)).toBe('unfinished root work');
    expect(card.git!.observed_tip).not.toBe(f.tip);
    expect(readCardExecutions(f.root, 'project').filter(row => row.kind === 'native_finished').map(row => row.outcome))
      .toEqual(['entered', 'returned']);
  } finally { await supervisor.cleanupForApplicationStop(); }
}, 120000);

test.each([false, true])('parent checkpoint precedes fresh child admission (new lifecycle refuses: %s)', async (refuseFreshChild) => {
  const f = fixture();
  const child = f.store.create({ type: 'code', parent: 'project', title: 'Native child', bootstrap_content: 'Scoped work',
    created_by: 'analyst' });
  let stopped!: () => void;
  const settled = new Promise<void>(resolve => { stopped = resolve; });
  let rootCalls = 0, childCalls = 0;
  let requested = false;
  let checkpoint = false;
  let freshSelectionServed = false;
  const ordered: string[] = [];
  const owners: Array<{ cards: string[]; current: string | null }> = [];
  const read = f.store.read.bind(f.store);
  const publish = f.store.publishGitFacts.bind(f.store);
  if (refuseFreshChild) {
    jest.spyOn(f.store, 'read').mockImplementation((id) => {
      const card = read(id);
      if (requested && id === child.id) {
        if (!checkpoint) {
          expect(card?.lifecycle.status).toBe('backlog');
          ordered.push('exact child backlog');
        } else if (!freshSelectionServed) {
          if (!card) throw new Error('Expected real linked child');
          freshSelectionServed = true;
          ordered.push('fresh exact child cancelled');
          const cancelled = { status: 'cancelled', result: null, error: null, completed_at: null } as const;
          return { ...card, lifecycle: cancelled };
        }
      }
      return card;
    });
    jest.spyOn(f.store, 'publishGitFacts').mockImplementation((id, facts) => {
      const result = publish(id, facts);
      if (requested && id === 'project' && !checkpoint && facts.observed_tip !== f.tip) {
        expect(git(f.root, 'show', `${facts.observed_tip}:source.txt`)).toBe('parent remainder');
        ordered.push('changed checkpoint published');
        checkpoint = true;
      }
      return result;
    });
  }
  const setStatus = jest.spyOn(f.store, 'setStatus');
  const activateStopped = jest.spyOn(f.store, 'activateStopped');
  const supervisor = createSupervisorRuntimeApi({ ...testAutonomousCompaction, workflows: f.workflows,
    retrieval: createObservedCollections(f.root), selectedConfigPath: TEST_SELECTED_CONFIG_PATH, projectRoot: f.root, actorStore: f.store,
    conversations: { projectRoot: f.root }, runtimeGate: new RuntimeGate(),
    processRunner: f.processes.processRunner, runtimeProcessRootScope: f.processes.runtimeProcessRootScope,
    processIdentity: { pid: 1, startedAt: '2026-10-26T00:00:00.000Z' },
    promptTemplates: createTestPromptTemplateRegistry(), fatalPort: testApplicationFatalPort,
    freshness: { ...NO_FRESHNESS_EFFECTS, runtimeChanged() {
      owners.push({ cards: supervisor.getActorRuntimeReadModel().cards.map(({ cardId }) => cardId),
        current: supervisor.getStatus().currentCardId });
    } }, runtimeStatusChanged: status => { if (status === 'stopped' && rootCalls) stopped(); },
    provider: scriptedAdmissionProvider(async input => {
      if (input.sessionId === 'agent:planner:project') {
        rootCalls++;
        if (rootCalls === 1) {
          writeFileSync(join(f.root, 'source.txt'), 'parent remainder\n');
          requested = true;
          return { result: { kind: 'tool_calls', tool_calls: [{ id: 'native-child', type: 'function',
            function: { name: 'activate_card', arguments: JSON.stringify({ card_id: child.id, instructions: 'Bounded child work.' }) } }] },
            chatFinishControl: 'absent',
            provider_exchanges: [] } satisfies ProviderTurnCompletion;
        }
        expect(f.store.read(child.id)!.lifecycle.status).toBe('failed');
        expect(git(f.root, 'symbolic-ref', 'HEAD')).toBe(f.branch);
        expect(readFileSync(join(f.root, 'source.txt'), 'utf8')).toBe('parent remainder\n');
        expect(git(f.root, 'status', '--porcelain')).toBe('');
        throw new Error('finish parent fixture');
      }
      childCalls++;
      const current = f.store.read(child.id)!;
      expect(current.lifecycle.status).toBe('running');
      expect(current.git!.parent.observed_tip).toBe(f.store.read('project')!.git!.observed_tip);
      expect(current.git!.base_oid).not.toBe(f.tip);
      expect(git(f.root, 'symbolic-ref', 'HEAD')).toBe(current.git!.branch_ref);
      writeFileSync(join(f.root, 'source.txt'), 'unfinished child work\n');
      throw new Error('synthetic child provider failure');
    }) });
  const beginHalt = jest.spyOn(supervisor as unknown as {
    beginHalt: (trigger: string, owner: unknown, error: Error) => Promise<void>;
  }, 'beginHalt');
  try {
    await supervisor.startProject();
    await settled;
    if (refuseFreshChild) {
      // One provider precheck and one Supervisor admission read precede native work.
      expect(ordered).toEqual(['exact child backlog', 'exact child backlog', 'changed checkpoint published', 'fresh exact child cancelled']);
      expect(beginHalt).toHaveBeenCalledWith('runtime_failure', expect.objectContaining({ cardId: 'project' }),
        new Error('Child is no longer activatable after source handoff.'));
      expect(owners.some(({ cards, current }) => cards.includes('project') && current === 'project')).toBe(true);
      expect(owners.every(({ cards, current }) => !cards.includes(child.id) && current !== child.id)).toBe(true);
      expect(supervisor.getStatus()).toMatchObject({ status: 'stopped', currentCardId: null });
      expect(setStatus.mock.calls.some(([id]) => id === child.id)).toBe(false);
      expect(activateStopped.mock.calls.some(([id]) => id === child.id)).toBe(false);
      expect(read(child.id)).toEqual(child);
      expect(rootCalls).toBe(1); expect(childCalls).toBe(0);
      return;
    }
    expect(rootCalls).toBe(2); expect(childCalls).toBe(1);
    const current = f.store.read(child.id)!;
    expect(git(f.root, 'show', `${current.git!.observed_tip}:source.txt`)).toBe('unfinished child work');
    expect(git(f.root, 'symbolic-ref', 'HEAD')).toBe('refs/heads/main');
    expect(readCardExecutions(f.root, child.id).filter(row => row.kind === 'native_finished').map(row => row.outcome))
      .toEqual(['entered', 'returned']);
  } finally { await supervisor.cleanupForApplicationStop(); }
}, 180000);

test('Stop takes over the saved real native command settlement before root provider admission', async () => {
  const f = fixture();
  let stop: Promise<unknown> | undefined;
  let calls = 0;
  const supervisor = createSupervisorRuntimeApi({ ...testAutonomousCompaction, workflows: f.workflows,
    retrieval: createObservedCollections(f.root), selectedConfigPath: TEST_SELECTED_CONFIG_PATH, projectRoot: f.root, actorStore: f.store,
    conversations: { projectRoot: f.root }, runtimeGate: new RuntimeGate(),
    processRunner: f.processes.processRunner, runtimeProcessRootScope: f.processes.runtimeProcessRootScope,
    processIdentity: { pid: 1, startedAt: '2026-10-26T00:00:00.000Z' },
    promptTemplates: createTestPromptTemplateRegistry(), fatalPort: testApplicationFatalPort, freshness: NO_FRESHNESS_EFFECTS,
    provider: scriptedAdmissionProvider(async () => { calls++; throw new Error('Provider must not be admitted.'); }) });
  const spawn = f.processes.processRunner.spawnCaptured.bind(f.processes.processRunner);
  let switchLaunch: ReturnType<typeof spawn> | undefined;
  const commands: readonly string[][] = [];
  const trace = commands as string[][];
  jest.spyOn(f.processes.processRunner, 'spawnCaptured').mockImplementation(spec => {
    trace.push([...spec.args]);
    const launch = spawn({ ...spec, onSpawn(record) {
      spec.onSpawn(record);
      if (spec.args[0] === 'switch') stop = supervisor.stopProject();
    } });
    if (spec.args[0] === 'switch') switchLaunch = launch;
    return launch;
  });
  try {
    await expect(supervisor.startProject()).rejects.toThrow(/stopped/);
    expect(stop).toBeDefined(); await stop;
    expect(calls).toBe(0);
    expect(trace.at(-1)?.[0]).toBe('switch');
    expect(switchLaunch?.snapshot().timed_out).toBe(false);
    expect(supervisor.getStatus().status).toBe('stopped');
    expect(f.processes.processRunner.list()).toEqual([]);
    expect(f.store.read('project')!.lifecycle.status).toBe('backlog');
  } finally { await supervisor.cleanupForApplicationStop(); }
}, 120000);

test.each(['cancel', 'urgent-root', 'urgent-held'] as const)('%s joins native source leaf-to-root before continuation', async mode => {
  const f = fixture();
  const child = f.store.create({ type: 'code', parent: 'project', title: 'Interrupted native child', bootstrap_content: 'Scoped work',
    created_by: 'analyst' });
  let entered!: () => void, resumed!: () => void;
  const active = new Promise<void>(resolve => { entered = resolve; });
  const continuation = new Promise<void>(resolve => { resumed = resolve; });
  let rootCalls = 0;
  const wait = (signal: AbortSignal) => new Promise<never>((_resolve, reject) => {
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  const supervisor = createSupervisorRuntimeApi({ ...testAutonomousCompaction, workflows: f.workflows,
    retrieval: createObservedCollections(f.root), selectedConfigPath: TEST_SELECTED_CONFIG_PATH, projectRoot: f.root, actorStore: f.store,
    conversations: { projectRoot: f.root }, runtimeGate: new RuntimeGate(),
    processRunner: f.processes.processRunner, runtimeProcessRootScope: f.processes.runtimeProcessRootScope,
    processIdentity: { pid: 1, startedAt: '2026-10-26T00:00:00.000Z' },
    promptTemplates: createTestPromptTemplateRegistry(), fatalPort: testApplicationFatalPort, freshness: NO_FRESHNESS_EFFECTS,
    provider: scriptedAdmissionProvider(async (input, signal) => {
      if (input.sessionId === 'agent:planner:project') {
        rootCalls++;
        if (rootCalls === 1) {
          writeFileSync(join(f.root, 'source.txt'), 'parent remainder\n');
          return { result: { kind: 'tool_calls', tool_calls: [{ id: 'interrupted-native-child', type: 'function',
            function: { name: 'activate_card', arguments: JSON.stringify({ card_id: child.id, instructions: 'Scoped child.' }) } }] }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion;
        }
        expect(git(f.root, 'symbolic-ref', 'HEAD')).toBe(f.branch);
        expect(readFileSync(join(f.root, 'source.txt'), 'utf8')).toBe('parent remainder\n');
        resumed(); return wait(signal);
      }
      writeFileSync(join(f.root, 'source.txt'), 'interrupted child bytes\n');
      if (mode === 'urgent-held') {
        mkdirSync(join(f.root, 'excluded')); writeFileSync(join(f.root, 'excluded/data'), 'uncaptured source');
      }
      entered(); return wait(signal);
    }) });
  try {
    await supervisor.startProject(); await active;
    if (mode === 'cancel') await supervisor.cancelCard(child.id, 'fixture cancellation');
    else {
      const result = await supervisor.submitNotification(testNotificationAuthority(), 'project', { id: randomUUID(), content: 'Reconsider current work',
        created_at: new Date().toISOString(), source: 'fixture' }, 'urgent');
      expect(result).toMatchObject({ queued: true, interruption: mode === 'urgent-held'
        ? { status: 'suppressed', reason: 'runtime_ineligible', stopped_card_ids: [] }
        : { status: 'interrupted', stopped_card_ids: [child.id, 'project'] } });
      if (mode === 'urgent-held') {
        // Held-source halt may retain the interrupted actor's rejected join;
        // this is fail-closed runtime error, not a successful source return.
        await supervisor.stopProject().catch(error => { expect(String(error)).toMatch(/stopped/); });
        expect(rootCalls).toBe(1);
        expect(readFileSync(join(f.root, 'excluded/data'), 'utf8')).toBe('uncaptured source');
        expect(f.store.read(child.id)!.lifecycle.status).toBe('running');
        expect(readCardExecutions(f.root, child.id).some(row => row.kind === 'native_finished' && row.outcome === 'returned')).toBe(false);
        expect(f.processes.processRunner.list()).toEqual([]);
        return;
      }
    }
    await continuation;
    expect(f.store.read(child.id)!.lifecycle.status).toBe(mode === 'cancel' ? 'cancelled' : 'stopped');
    const facts = f.store.read(child.id)!.git!;
    expect(git(f.root, 'show', `${facts.observed_tip}:source.txt`)).toBe('interrupted child bytes');
    expect(readCardExecutions(f.root, child.id).filter(row => row.kind === 'native_finished' && row.outcome === 'returned')).toHaveLength(1);
    const rootReturns = readCardExecutions(f.root, 'project').filter(row => row.kind === 'native_finished' && row.outcome === 'returned');
    expect(rootReturns).toHaveLength(mode === 'urgent-root' ? 1 : 0);
  } finally {
    if (mode === 'urgent-held') {
      await supervisor.stopProject().catch(error => { expect(String(error)).toMatch(/stopped/); });
      await supervisor.cleanupForApplicationStop().catch(error => {
        expect(error).toBeInstanceOf(Error);
        expect(error.message).toBe('Runtime application cleanup failed.');
        expect(String(error.cause)).toMatch(/stopped/);
      });
    } else { await supervisor.stopProject(); await supervisor.cleanupForApplicationStop(); }
  }
}, 180000);
