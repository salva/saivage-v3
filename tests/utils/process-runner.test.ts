import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { CardService, initProjectTree, TEST_WORKFLOWS } from '../helpers/canonical-project.js';
import { inventoryWorkGarbage, collectWorkGarbage } from '../../src/workspace/work-garbage-collector.js';
import type { ManagedProcessScope, ProcessCategory, ProcessRunner } from '../../src/runtime/process-runner.js';
import { ManagedProcessGroupRegistry } from '../../src/runtime/managed-process-group-registry.js';
import { ProcessRunner as ProcessRunnerImplementation } from '../../src/runtime/process-runner.js';
import { testApplicationFatalPort } from '../helpers/test-application-fatal-port.js';
import { EventEmitter, getEventListeners } from 'node:events';
import { PassThrough } from 'node:stream';
import { nonCardProcessOutputRoot } from '../../src/persistence/layout.js';
import { inspectWorkGcCanonicalState } from '../../src/persistence/index.js';
import { compactWorkGcCard } from '../helpers/work-gc-compaction.js';

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function compactGcFixture(root: string): Promise<void> {
  compactWorkGcCard(root, TEST_WORKFLOWS);
  new CardService(root).setStatus('project', 'cancelled');
  const horizons = await inspectWorkGcCanonicalState(root, TEST_WORKFLOWS, () => {}, {
    async content() {},
    async operational() {},
    async conversation() {},
    async path() {},
    async dependencies() {},
  });
  expect(horizons.get('project')).toEqual({ status: 'cancelled', horizon: Date.parse('2026-10-24T00:01:00Z') });
}

describe('ProcessRunner call-local wait timers', () => {
  let root: string;
  let runner: ProcessRunner;
  let child: EventEmitter & { stdout: PassThrough; stderr: PassThrough };
  let absent: () => void;
  let id: string;
  const authority = { directScope: {} as ManagedProcessScope, category: 'runtime_card' as const };
  let unconfirmed: boolean;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'proc-wait-timer-'));
    child = new EventEmitter() as typeof child;
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    unconfirmed = false;
    const registry = {
      launch(input: { onAbsent(): void }) { absent = input.onAbsent; return child; },
      async terminateGroup() {
        return unconfirmed
          ? { selected: [id], stopped: [], failed: [{ groupId: id, state: 'unconfirmed', diagnostic: 'still live' }] }
          : { selected: [], stopped: [], failed: [] };
      },
    };
    runner = new ProcessRunnerImplementation(root, registry as never, testApplicationFatalPort);
    id = runner.spawn({ command: 'synthetic', ...authority, ownerId: 'owner', ownerKind: 'agent' }).id;
    // Only synthetic events use fake timers; never fake real registry polling.
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
    child.stdout.destroy();
    child.stderr.destroy();
    rmSync(root, { recursive: true, force: true });
  });

  function settle() {
    child.emit('exit', 0, null);
    absent();
    child.stdout.end();
    child.stderr.end();
  }

  it('rejects pre-abort before lookup without installing a listener or timer', async () => {
    const controller = new AbortController();
    const reason = { interrupted: true };
    controller.abort(reason);
    const add = jest.spyOn(controller.signal, 'addEventListener');
    const allocate = jest.spyOn(globalThis, 'setTimeout');
    await expect(runner.wait('unknown', 60_000, controller.signal)).rejects.toBe(reason);
    expect(allocate).not.toHaveBeenCalled();
    expect(add).not.toHaveBeenCalled();
  });

  it('cancels concurrent observations independently and preserves a later capture rejection', async () => {
    const allocate = jest.spyOn(globalThis, 'setTimeout');
    const clear = jest.spyOn(globalThis, 'clearTimeout');
    const first = new AbortController();
    const second = new AbortController();
    const one = runner.wait(id, 120_000, first.signal);
    let delivered = false;
    const two = runner.wait(id, 600_000, second.signal).finally(() => { delivered = true; });
    const handles = allocate.mock.results.map(({ value }) => value);
    expect(handles).toHaveLength(2);
    for (const { signal } of [first, second]) expect(getEventListeners(signal, 'abort')).toHaveLength(1);
    const reason = new Error('first interruption');
    first.abort(reason);
    await expect(one).rejects.toBe(reason);
    expect(clear).toHaveBeenCalledTimes(1);
    expect(clear.mock.calls[0]![0]).toBe(handles[0]);
    expect(getEventListeners(first.signal, 'abort')).toHaveLength(0);
    expect(getEventListeners(second.signal, 'abort')).toHaveLength(1);
    expect(delivered).toBe(false);
    expect(jest.getTimerCount()).toBe(1);
    const running = { status: 'running', timed_out: false, evidence: { group: 'tracked', stdout: 'open', stderr: 'open' } };
    expect(runner.get(id)).toMatchObject(running);
    const otherReason = { interrupted: true };
    second.abort(otherReason);
    await expect(two).rejects.toBe(otherReason);
    expect(clear).toHaveBeenCalledTimes(2);
    expect(clear.mock.calls[1]![0]).toBe(handles[1]);
    expect(getEventListeners(second.signal, 'abort')).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
    expect(runner.get(id)).toMatchObject(running);
    expect(child.stdout.destroyed || child.stderr.destroyed).toBe(false);
    const failure = new Error('late capture failure');
    child.stdout.emit('error', failure);
    settle();
    await new Promise<void>((resolve) => setImmediate(resolve));
    await expect(runner.wait(id, 0)).rejects.toBe(failure);
  });

  it.each([
    { outcome: 'success', signalled: false },
    { outcome: 'capture rejection', signalled: false },
    { outcome: 'success', signalled: true },
    { outcome: 'capture rejection', signalled: true },
  ])('clears the exact referenced timeout before delivering early $outcome (signalled: $signalled)', async ({ outcome, signalled }) => {
    const allocate = jest.spyOn(globalThis, 'setTimeout');
    const clear = jest.spyOn(globalThis, 'clearTimeout');
    const sentinel = new Error('capture sentinel');
    const { signal } = new AbortController();
    const waiting = runner.wait(id, 60_000, signalled ? signal : undefined);
    expect(getEventListeners(signal, 'abort')).toHaveLength(signalled ? 1 : 0);
    expect(allocate).toHaveBeenCalledTimes(1);
    const handle = allocate.mock.results[0]!.value as ReturnType<typeof setTimeout>;
    expect(handle.hasRef()).toBe(true);
    const delivered = waiting.then(
      (result) => { expect(clear).toHaveBeenCalledWith(handle); return result; },
      (error: unknown) => { expect(clear).toHaveBeenCalledWith(handle); throw error; },
    );
    const assertion = outcome === 'success'
      ? expect(delivered).resolves.toMatchObject({ id, status: 'exited', exitCode: 0, timedOut: false })
      : expect(delivered).rejects.toBe(sentinel);
    if (outcome === 'capture rejection') child.stdout.emit('error', sentinel);
    settle();
    await assertion;
    expect(getEventListeners(signal, 'abort')).toHaveLength(0);
    expect(clear).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('clears a winning timeout without terminating or retiring the running presentation', async () => {
    const allocate = jest.spyOn(globalThis, 'setTimeout');
    const clear = jest.spyOn(globalThis, 'clearTimeout');
    const { signal } = new AbortController();
    const waiting = runner.wait(id, 20, signal);
    expect(getEventListeners(signal, 'abort')).toHaveLength(1);
    const handle = allocate.mock.results[0]!.value as ReturnType<typeof setTimeout>;
    await jest.advanceTimersByTimeAsync(20);
    await expect(waiting).resolves.toMatchObject({ id, status: 'running', timedOut: true, exitCode: null });
    expect(getEventListeners(signal, 'abort')).toHaveLength(0);
    expect(clear).toHaveBeenCalledWith(handle);
    expect(clear).toHaveBeenCalledTimes(1);
    expect(runner.get(id)).toMatchObject({ status: 'running', timed_out: false, evidence: { group: 'tracked', stdout: 'open', stderr: 'open' } });
    expect(child.stdout.destroyed).toBe(false);
    expect(child.stderr.destroyed).toBe(false);
    settle();
    await expect(runner.waitForSettlement(id)).resolves.toMatchObject({ status: 'exited', exitCode: 0 });
    expect(runner.get(id)?.status).toBe('exited');
  });

  it.each(['success', 'capture rejection'] as const)('allocates no timer for running zero or terminal positive/zero with %s', async (outcome) => {
    const allocate = jest.spyOn(globalThis, 'setTimeout');
    const { signal } = new AbortController();
    const add = jest.spyOn(signal, 'addEventListener');
    await expect(runner.wait(id, 0, signal)).resolves.toMatchObject({ status: 'running', timedOut: false });
    await expect(runner.wait(id, 0)).resolves.toMatchObject({ status: 'running', timedOut: false });
    const sentinel = new Error('terminal capture sentinel');
    if (outcome === 'capture rejection') child.stdout.emit('error', sentinel);
    settle();
    const settlement = runner.waitForSettlement(id);
    if (outcome === 'success') await settlement;
    else await expect(settlement).rejects.toBe(sentinel);
    for (const timeout of [60_000, 0]) {
      const waiting = runner.wait(id, timeout, timeout ? signal : undefined);
      if (outcome === 'success') await expect(waiting).resolves.toMatchObject({ status: 'exited', exitCode: 0, timedOut: false });
      else await expect(waiting).rejects.toBe(sentinel);
    }
    await expect(runner.wait('unknown', 60_000)).rejects.toThrow("Unknown process 'unknown'");
    expect(allocate).not.toHaveBeenCalled();
    expect(add).not.toHaveBeenCalled();
  });

  it('joins open drains on single kill even when prior absence leaves an empty report', async () => {
    child.emit('exit', 0, null);
    absent();
    let delivered = false;
    const killed = runner.kill(id, authority).finally(() => { delivered = true; });
    child.stdout.end('late output');
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(delivered).toBe(false);
    child.stderr.end();
    await expect(killed).resolves.toMatchObject({ id, status: 'exited', evidence: { group: 'absent', stdout: 'eof', stderr: 'eof' } });
  });

  it('reports an unconfirmed ordinary kill without joining absence or drains', async () => {
    unconfirmed = true;
    await expect(runner.kill(id, authority)).rejects.toThrow(`${id}: unconfirmed: still live`);
    expect(runner.get(id)).toMatchObject({ status: 'running', evidence: { group: 'tracked', stdout: 'open', stderr: 'open' } });
    settle();
    await runner.waitForSettlement(id);
  });
});

describe('ProcessRunner managed process groups', () => {
  let root: string;
  let runner: ProcessRunner;
  let registry: ManagedProcessGroupRegistry;
  let runtimeRootScope: ManagedProcessScope;
  let analystRootScope: ManagedProcessScope;
  let mcpRootScope: ManagedProcessScope;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'proc-runner-'));
    initProjectTree(root);
    registry = new ManagedProcessGroupRegistry();
    runtimeRootScope = registry.createContainerScope(registry.rootScope, 'runtime');
    analystRootScope = registry.createContainerScope(registry.rootScope, 'analyst');
    mcpRootScope = registry.createContainerScope(registry.rootScope, 'mcp');
    runner = new ProcessRunnerImplementation(root, registry, testApplicationFatalPort);
  });

  afterEach(async () => {
    await runner.terminateScopeTree({ rootScope: registry.rootScope, categories: ['runtime_card', 'operator_session', 'service_infrastructure'], reason: 'test cleanup', graceMs: 100 });
    rmSync(root, { recursive: true, force: true });
  });

  function direct(category: ProcessCategory, label: string = category): ManagedProcessScope {
    const parent = category === 'runtime_card' ? runtimeRootScope : category === 'operator_session' ? analystRootScope : mcpRootScope;
    return runner.createDirectScope(parent, label, category);
  }

  function launch(command: string, scope = direct('runtime_card'), category: ProcessCategory = 'runtime_card') {
    return runner.spawn({ command, directScope: scope, category, cardId: category === 'runtime_card' ? 'card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa' : null, ownerId: 'same-owner', ownerKind: category === 'operator_session' ? 'operator' : 'agent' });
  }

  it('records output and keeps the registry instance-local and memory-only', async () => {
    const record = launch('echo stdout; echo stderr >&2');
    await runner.waitForSettlement(record.id);
    expect(runner.get(record.id)).toMatchObject({ status: 'exited', exit_code: 0 });
    expect(readFileSync(record.stdout_path, 'utf8')).toContain('stdout');
    expect(readFileSync(record.stderr_path, 'utf8')).toContain('stderr');
    expect(existsSync(join(root, '.saivage', 'state', 'processes.json'))).toBe(false);
    expect(new ProcessRunnerImplementation(root, new ManagedProcessGroupRegistry(), testApplicationFatalPort).list()).toEqual([]);
  });

  it('actual GC retains all work for a live group and whole unconsumed capture directories after buffered output settles', async () => {
    await compactGcFixture(root);
    const scope = direct('runtime_card', 'gc-live');
    const record = runner.spawn({ command: `${JSON.stringify(process.execPath)} -e 'console.log("first"); setTimeout(()=>console.log("last"),1000)'`,
      directScope: scope, category: 'runtime_card', cardId: 'project', ownerId: 'gc-live', ownerKind: 'agent' });
    const scratch = join(root, '.saivage/work/cards/project/tmp/free');
    mkdirSync(dirname(scratch), { recursive: true }); writeFileSync(scratch, 'scratch');
    const old = new Date('2026-10-24T00:00:00Z');
    utimesSync(scratch, old, old);
    const sibling = join(dirname(record.stdout_path), 'additional-capture'); writeFileSync(sibling, 'capture');
    utimesSync(sibling, old, old);
    const collect = async () => collectWorkGarbage(await inventoryWorkGarbage(root, new AbortController().signal), { mode: 'delete' }, {
      workflows: TEST_WORKFLOWS, operationalInputs: {}, protection: runner.workGcProtection(),
      assertCollecting() {}, fatal: error => testApplicationFatalPort.publicationOutcomeUnknown(error),
    });
    expect(runner.workGcProtection().retainAll).toBe(true);
    runner.retireSettled(record.id, scope);
    expect(runner.get(record.id)).not.toBeNull();
    expect((await collect()).deleted_count).toBe(0);
    expect(existsSync(scratch)).toBe(true); expect(existsSync(sibling)).toBe(true);
    await runner.waitForSettlement(record.id);
    expect(readFileSync(record.stdout_path, 'utf8')).toBe('first\nlast\n');
    for (const path of [record.stdout_path, record.stderr_path]) utimesSync(path, old, old);
    expect(runner.workGcProtection()).toMatchObject({ retainAll: false, capturePaths: [record.stdout_path, record.stderr_path] });
    expect((await collect()).deleted_count).toBe(1);
    expect(existsSync(scratch)).toBe(false); expect(existsSync(sibling)).toBe(true);
    expect(readFileSync(record.stdout_path, 'utf8')).toBe('first\nlast\n');
    runner.retireSettled(record.id, scope);
    expect(runner.workGcProtection()).toEqual({ retainAll: false, capturePaths: [] });
    expect(await collect()).toMatchObject({ deleted_count: 2, opaque_entries: 1 });
    expect([record.stdout_path, record.stderr_path].some(existsSync)).toBe(false);
    expect(existsSync(sibling)).toBe(true); // Not an inventoried stream name.
  });

  it('preserves the observed command and executes the same original command', async () => {
    const record = launch('token=synthetic-command-secret ; test "${#token}" -eq 24');
    expect(record.command).toBe('token=synthetic-command-secret ; test "${#token}" -eq 24');
    await expect(runner.waitForSettlement(record.id)).resolves.toMatchObject({ status: 'exited', exitCode: 0 });
    expect(runner.get(record.id)?.command).toBe(record.command);
  });

  it('contains a real spawn error and remains usable after a nonexistent cwd', async () => {
    const failedScope = direct('runtime_card', 'failed-launch');
    expect(() => runner.spawn({
      command: 'exit 0',
      directScope: failedScope,
      category: 'runtime_card',
      ownerId: 'same-owner',
      ownerKind: 'agent',
      cwd: join(root, 'missing-cwd'),
    })).toThrow('has no leader PID');
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(runner.list()).toEqual([]);

    const subsequent = launch('exit 0');
    await expect(runner.waitForSettlement(subsequent.id)).resolves.toMatchObject({ status: 'exited', exitCode: 0 });
  });

  it.each<ProcessCategory>(['runtime_card', 'operator_session', 'service_infrastructure'])('does not finalize an exited wrapper while its %s descendant remains', async (category) => {
    const scope = direct(category);
    const pidFile = join(root, `${category}.pid`);
    const record = launch(`sleep 60 & echo $! > ${JSON.stringify(pidFile)}; exit`, scope, category);
    for (let attempt = 0; attempt < 100 && !existsSync(pidFile); attempt += 1) await delay(10);
    await delay(75);
    expect(runner.get(record.id)).toMatchObject({ status: 'running' });
    const report = await runner.closeAndTerminateDirectScope({ directScope: scope, category, reason: 'scope complete', graceMs: 100 });
    expect(report).toEqual({ selected: [record.id], stopped: [record.id], failed: [] });
    expect(runner.get(record.id)).toBeNull();
  });

  it('uses exact direct scope and category rather than owner metadata for kill authorization', async () => {
    const ownerScope = direct('runtime_card', 'duplicate');
    const siblingScope = direct('runtime_card', 'duplicate');
    const record = launch('sleep 60', ownerScope);
    await expect(runner.kill(record.id, { directScope: siblingScope, category: 'runtime_card' })).rejects.toThrow('not bound');
    await expect(runner.kill(record.id, { directScope: ownerScope, category: 'operator_session' })).rejects.toThrow('does not authorize');
    await expect(runner.kill(record.id, { directScope: ownerScope, category: 'runtime_card', graceMs: 100 })).resolves.toMatchObject({ status: 'killed' });
  });

  it('joins trailing captured output on all three successful termination surfaces', async () => {
    const command = "trap 'echo trailing; exit 0' TERM; echo ready; while :; do sleep 1; done";
    const waitReady = async (path: string): Promise<void> => {
      for (let attempt = 0; attempt < 100; attempt += 1) {
        if (readFileSync(path, 'utf8').includes('ready')) return;
        await delay(10);
      }
      throw new Error('process did not become ready');
    };

    const killScope = direct('runtime_card', 'kill-drain');
    const killed = launch(command, killScope);
    await waitReady(killed.stdout_path);
    await runner.kill(killed.id, { directScope: killScope, category: 'runtime_card', graceMs: 100 });
    expect(readFileSync(killed.stdout_path, 'utf8')).toContain('trailing');

    const treeScope = direct('runtime_card', 'tree-drain');
    const tree = launch(command, treeScope);
    await waitReady(tree.stdout_path);
    await runner.terminateScopeTree({ rootScope: runtimeRootScope, categories: ['runtime_card'], reason: 'tree drain', graceMs: 100 });
    expect(readFileSync(tree.stdout_path, 'utf8')).toContain('trailing');

    const directScope = direct('operator_session', 'direct-drain');
    const directRecord = launch(command, directScope, 'operator_session');
    await waitReady(directRecord.stdout_path);
    await runner.closeAndTerminateDirectScope({ directScope, category: 'operator_session', reason: 'direct drain', graceMs: 100 });
    expect(readFileSync(directRecord.stdout_path, 'utf8')).toContain('trailing');
  });

  it.each(['kill', 'terminateScopeTree', 'closeAndTerminateDirectScope'] as const)('%s joins group absence with both readable drains in either event order', async (surface) => {
    const syntheticRoot = mkdtempSync(join(tmpdir(), `proc-runner-${surface}-`));
    initProjectTree(syntheticRoot);
    await compactGcFixture(syntheticRoot);
    const stdout = new PassThrough(); const stderr = new PassThrough();
    const child = new EventEmitter() as EventEmitter & { stdout: PassThrough; stderr: PassThrough };
    child.stdout = stdout; child.stderr = stderr;
    let absent: ((reason?: string) => void) | undefined;
    const report = { selected: ['proc'], stopped: ['proc'], failed: [] };
    let groupPresent = true;
    const fakeRegistry = {
      launch(input: { groupId: string; onAbsent(reason?: string): void }) { report.selected[0] = input.groupId; report.stopped[0] = input.groupId; absent = input.onAbsent; return child; },
      hasUncontainedGroups: () => groupPresent,
      terminateGroup: async () => { groupPresent = false; absent?.(); return report; },
      terminateScopeTree: async () => { groupPresent = false; absent?.(); return report; },
      closeAndTerminateDirectScope: async () => { groupPresent = false; absent?.(); return report; },
    };
    const synthetic = new ProcessRunnerImplementation(syntheticRoot, fakeRegistry as never, testApplicationFatalPort);
    const syntheticScope = {} as ManagedProcessScope;
    const record = synthetic.spawn({ command: 'synthetic', directScope: syntheticScope, category: 'runtime_card', cardId: 'project', ownerId: 'owner', ownerKind: 'agent' });
    const heldWait = synthetic.waitForSettlement(record.id);
    const terminal = surface === 'kill'
      ? synthetic.kill(record.id, { directScope: syntheticScope, category: 'runtime_card' })
      : synthetic[surface]({ ...(surface === 'terminateScopeTree' ? { rootScope: {} as never, categories: ['runtime_card'] as const } : { directScope: syntheticScope, category: 'runtime_card' as const }), reason: 'test' } as never);
    let settled = false; void terminal.then(() => { settled = true; });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(settled).toBe(false);
    expect(await synthetic.wait(record.id, 0)).toMatchObject({ status: 'running', timedOut: false });
    expect(await synthetic.wait(record.id, 1)).toMatchObject({ status: 'running', timedOut: true });
    const garbage = join(syntheticRoot, '.saivage/work/cards/project/tmp/garbage');
    mkdirSync(dirname(garbage), { recursive: true }); writeFileSync(garbage, 'scratch');
    const old = new Date('2026-10-24T00:00:00Z');
    utimesSync(garbage, old, old);
    for (const path of [record.stdout_path, record.stderr_path]) utimesSync(path, old, old);
    const protection = synthetic.workGcProtection();
    expect(protection.retainAll).toBe(false);
    expect(protection.capturePaths).toContain(record.stdout_path);
    expect(protection.capturePaths).toContain(record.stderr_path);
    const gc = await collectWorkGarbage(await inventoryWorkGarbage(syntheticRoot, new AbortController().signal), { mode: 'delete' }, {
      workflows: TEST_WORKFLOWS, operationalInputs: {}, protection, assertCollecting() {}, fatal(error) { throw error; },
    });
    expect(gc.deleted_count).toBe(1); expect(existsSync(garbage)).toBe(false);
    expect(existsSync(record.stdout_path) && existsSync(record.stderr_path)).toBe(true);
    expect(settled).toBe(false); // Group is absent, but real capture streams are still open.
    stdout.write('late-out'); stderr.write('late-err'); child.emit('exit', 0, null); stdout.end(); stderr.end();
    await terminal;
    await expect(heldWait).resolves.toMatchObject({ record: { id: record.id, exit_code: 0 }, status: expect.any(String) });
    expect(readFileSync(record.stdout_path, 'utf8')).toBe('late-out');
    expect(readFileSync(record.stderr_path, 'utf8')).toBe('late-err');
    if (surface !== 'kill') expect(synthetic.get(record.id)).toBeNull();
    else expect(synthetic.get(record.id)?.status).not.toBe('running');
    rmSync(syntheticRoot, { recursive: true, force: true });
  });

  it.each([
    { api: 'spawn', sentinel: new Error('spawn registry boundary sentinel') },
    { api: 'spawnInteractive', sentinel: new Error('spawnInteractive registry boundary sentinel') },
  ] as const)('$api publishes both output files before registry launch', ({ api, sentinel }) => {
    const syntheticRoot = mkdtempSync(join(tmpdir(), `proc-runner-${api}-publication-`));
    try {
      initProjectTree(syntheticRoot);
      let boundaryCalls = 0;
      const fakeRegistry = {
        launch(input: { groupId: string }) {
          boundaryCalls += 1;
          const outputRoot = nonCardProcessOutputRoot(syntheticRoot, input.groupId);
          expect(existsSync(join(outputRoot, 'stdout.log'))).toBe(true);
          expect(existsSync(join(outputRoot, 'stderr.log'))).toBe(true);
          throw sentinel;
        },
      };
      const synthetic = new ProcessRunnerImplementation(syntheticRoot, fakeRegistry as never, testApplicationFatalPort);
      const common = { directScope: {} as ManagedProcessScope, category: 'runtime_card' as const, ownerId: 'owner', ownerKind: 'agent' as const };
      const invoke = api === 'spawn'
        ? () => synthetic.spawn({ ...common, command: 'printf publication-boundary' })
        : () => synthetic.spawnInteractive({ ...common, file: 'node', args: ['--version'], stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env } });

      expect(invoke).toThrow(sentinel);
      expect(boundaryCalls).toBe(1);
    } finally {
      rmSync(syntheticRoot, { recursive: true, force: true });
    }
  });

  it('joins stopped siblings but never waits for failed/unconfirmed process ids', async () => {
    const syntheticRoot = mkdtempSync(join(tmpdir(), 'proc-runner-mixed-')); initProjectTree(syntheticRoot);
    const stdout = new PassThrough(); const stderr = new PassThrough(); const child = new EventEmitter() as EventEmitter & { stdout: PassThrough; stderr: PassThrough }; child.stdout = stdout; child.stderr = stderr;
    let absent!: () => void; let id = '';
    const fakeRegistry = { launch(input: { groupId: string; onAbsent(): void }) { id = input.groupId; absent = input.onAbsent; return child; }, terminateScopeTree: async () => { absent(); return { selected: [id, 'unconfirmed'], stopped: [id], failed: [{ groupId: 'unconfirmed', state: 'unverifiable', diagnostic: 'still live' }] }; } };
    const synthetic = new ProcessRunnerImplementation(syntheticRoot, fakeRegistry as never, testApplicationFatalPort);
    const record = synthetic.spawn({ command: 'synthetic', directScope: {} as never, category: 'runtime_card', ownerId: 'owner', ownerKind: 'agent' });
    const termination = synthetic.terminateScopeTree({ rootScope: {} as never, categories: ['runtime_card'], reason: 'mixed' });
    let settled = false; void termination.then(() => { settled = true; }); await new Promise<void>((resolve) => setImmediate(resolve)); expect(settled).toBe(false);
    child.emit('exit', 0, null); stdout.end('tail'); stderr.end();
    await expect(termination).resolves.toMatchObject({ stopped: [record.id], failed: [{ groupId: 'unconfirmed' }] });
    rmSync(syntheticRoot, { recursive: true, force: true });
  });

  it.each(['stream-error', 'append-open'] as const)('observes a background %s capture failure immediately and preserves its identity for later terminal consumers', async (failureKind) => {
    const syntheticRoot = mkdtempSync(join(tmpdir(), `proc-runner-capture-${failureKind}-`));
    initProjectTree(syntheticRoot);
    const stdout = new PassThrough(); const stderr = new PassThrough();
    const child = new EventEmitter() as EventEmitter & { stdout: PassThrough; stderr: PassThrough };
    child.stdout = stdout; child.stderr = stderr;
    let absent!: () => void;
    const fakeRegistry = {
      launch(input: { onAbsent(): void }) { absent = input.onAbsent; return child; },
      closeAndTerminateDirectScope: async () => ({ selected: [], stopped: [], failed: [] }),
    };
    const sentinel = Object.assign(new Error(`${failureKind} sentinel`), failureKind === 'append-open' ? { code: 'EMFILE' } : {});
    const output = failureKind === 'append-open'
      ? { open: () => { throw sentinel; } }
      : undefined;
    const synthetic = new ProcessRunnerImplementation(syntheticRoot, fakeRegistry as never, testApplicationFatalPort, { output: output as never });
    const scope = {} as ManagedProcessScope;
    const record = synthetic.spawn({ command: 'synthetic', directScope: scope, category: 'runtime_card', ownerId: 'owner', ownerKind: 'agent' });

    if (failureKind === 'stream-error') stdout.emit('error', sentinel);
    else stdout.write('capture me');
    child.emit('exit', 0, null); stdout.end(); stderr.end(); absent();

    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(synthetic.get(record.id)).toMatchObject({ status: 'failed', exit_code: 0 });
    await expect(synthetic.wait(record.id, 0)).rejects.toBe(sentinel);
    await expect(synthetic.waitForSettlement(record.id)).rejects.toBe(sentinel);
    await expect(synthetic.closeAndTerminateDirectScope({ directScope: scope, category: 'runtime_card', reason: 'consume capture failure' })).rejects.toBe(sentinel);
    expect(synthetic.get(record.id)).toBeNull();
    rmSync(syntheticRoot, { recursive: true, force: true });
  });

  it('routes a raw child-error diagnostic append failure through the same terminal capture settlement', async () => {
    const syntheticRoot = mkdtempSync(join(tmpdir(), 'proc-runner-child-error-capture-'));
    initProjectTree(syntheticRoot);
    const stdout = new PassThrough(); const stderr = new PassThrough();
    const child = new EventEmitter() as EventEmitter & { stdout: PassThrough; stderr: PassThrough };
    child.stdout = stdout; child.stderr = stderr;
    let absent!: () => void;
    const fakeRegistry = { launch(input: { onAbsent(): void }) { absent = input.onAbsent; return child; } };
    const sentinel = Object.assign(new Error('child diagnostic EMFILE'), { code: 'EMFILE' });
    const synthetic = new ProcessRunnerImplementation(syntheticRoot, fakeRegistry as never, testApplicationFatalPort, {
      output: { open: () => { throw sentinel; } } as never,
    });
    const record = synthetic.spawn({ command: 'synthetic', directScope: {} as ManagedProcessScope, category: 'runtime_card', ownerId: 'owner', ownerKind: 'agent' });

    child.emit('error', new Error('spawn error')); stdout.end(); stderr.end(); absent();

    await expect(synthetic.waitForSettlement(record.id)).rejects.toBe(sentinel);
    expect(synthetic.get(record.id)).toMatchObject({ status: 'failed', exit_code: null, evidence: { leader_exit: null, leader_error: { diagnostic: 'spawn error' } } });
    rmSync(syntheticRoot, { recursive: true, force: true });
  });

  it.each(['closeAndTerminateDirectScope', 'terminateScopeTree'] as const)('%s joins and retires every selected presentation before propagating the first capture failure', async (surface) => {
    const syntheticRoot = mkdtempSync(join(tmpdir(), 'proc-runner-close-rejections-'));
    initProjectTree(syntheticRoot);
    const launches: Array<{ child: EventEmitter & { stdout: PassThrough; stderr: PassThrough }; absent(): void; id: string }> = [];
    const fakeRegistry = {
      launch(input: { groupId: string; onAbsent(): void }) {
        const child = new EventEmitter() as EventEmitter & { stdout: PassThrough; stderr: PassThrough };
        child.stdout = new PassThrough(); child.stderr = new PassThrough();
        launches.push({ child, absent: input.onAbsent, id: input.groupId });
        return child;
      },
      closeAndTerminateDirectScope: async () => ({ selected: launches.map(({ id }) => id), stopped: launches.map(({ id }) => id), failed: [] }),
      terminateScopeTree: async () => ({ selected: launches.map(({ id }) => id), stopped: launches.map(({ id }) => id), failed: [] }),
    };
    const synthetic = new ProcessRunnerImplementation(syntheticRoot, fakeRegistry as never, testApplicationFatalPort);
    const scope = {} as ManagedProcessScope;
    const first = synthetic.spawn({ command: 'first', directScope: scope, category: 'runtime_card', ownerId: 'owner', ownerKind: 'agent' });
    const second = synthetic.spawn({ command: 'second', directScope: scope, category: 'runtime_card', ownerId: 'owner', ownerKind: 'agent' });
    const sentinel = new Error('first capture failure');
    launches[0]!.child.stdout.emit('error', sentinel);
    launches[0]!.child.emit('exit', 0, null); launches[0]!.child.stdout.end(); launches[0]!.child.stderr.end(); launches[0]!.absent();
    launches[1]!.child.emit('exit', 0, null); launches[1]!.absent();

    const closing = surface === 'terminateScopeTree'
      ? synthetic.terminateScopeTree({ rootScope: scope, categories: ['runtime_card'], reason: 'close all' })
      : synthetic.closeAndTerminateDirectScope({ directScope: scope, category: 'runtime_card', reason: 'close all' });
    let settled = false; void closing.then(() => { settled = true; }, () => { settled = true; });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(settled).toBe(false);
    launches[1]!.child.stdout.emit('error', new Error('second capture failure'));
    launches[1]!.child.stdout.end(); launches[1]!.child.stderr.end();

    await expect(closing).rejects.toBe(sentinel);
    expect(synthetic.get(first.id)).toBeNull();
    expect(synthetic.get(second.id)).toBeNull();
    rmSync(syntheticRoot, { recursive: true, force: true });
  });

  it('runtime-card cleanup excludes Analyst and service groups', async () => {
    const runtime = launch('sleep 60', direct('runtime_card'), 'runtime_card');
    const analyst = launch('sleep 60', direct('operator_session'), 'operator_session');
    const service = launch('sleep 60', direct('service_infrastructure'), 'service_infrastructure');
    const report = await runner.terminateScopeTree({ rootScope: registry.rootScope, categories: ['runtime_card'], reason: 'runtime shutdown', graceMs: 100 });
    expect(report.selected).toEqual([runtime.id]);
    expect(runner.get(runtime.id)).toBeNull();
    expect(runner.get(analyst.id)?.status).toBe('running');
    expect(runner.get(service.id)?.status).toBe('running');
  });

  it('retires a selected natural exit during containment but leaves failed and historical presentations alone', async () => {
    const launches: Array<{ id: string; absent(): void; child: EventEmitter & { stdout: PassThrough; stderr: PassThrough } }> = [];
    const fakeRegistry = {
      launch(input: { groupId: string; onAbsent(): void }) {
        const child = new EventEmitter() as EventEmitter & { stdout: PassThrough; stderr: PassThrough };
        child.stdout = new PassThrough(); child.stderr = new PassThrough();
        launches.push({ id: input.groupId, absent: input.onAbsent, child });
        return child;
      },
      terminateScopeTree: async () => {
        const natural = launches[1]!;
        natural.child.emit('exit', 0, null);
        natural.absent();
        natural.child.stdout.end('natural tail'); natural.child.stderr.end();
        return { selected: [natural.id, launches[2]!.id], stopped: [natural.id], failed: [{ groupId: launches[2]!.id, state: 'unverifiable', diagnostic: 'still live' }] };
      },
    };
    const synthetic = new ProcessRunnerImplementation(root, fakeRegistry as never, testApplicationFatalPort);
    const scope = {} as ManagedProcessScope;
    const spawn = () => synthetic.spawn({ command: 'synthetic', directScope: scope, category: 'runtime_card', ownerId: 'owner', ownerKind: 'agent' });
    const historical = spawn(); const natural = spawn(); const failed = spawn();
    launches[0]!.child.emit('exit', 0, null); launches[0]!.absent();
    launches[0]!.child.stdout.end(); launches[0]!.child.stderr.end();
    await synthetic.waitForSettlement(historical.id);
    const held = synthetic.waitForSettlement(natural.id);
    await expect(synthetic.terminateScopeTree({ rootScope: scope, categories: ['runtime_card'], reason: 'natural overlap' })).resolves.toMatchObject({ stopped: [natural.id], failed: [{ groupId: failed.id }] });
    await expect(held).resolves.toMatchObject({ status: 'exited', exitCode: 0 });
    expect(readFileSync(natural.stdout_path, 'utf8')).toBe('natural tail');
    expect(synthetic.get(natural.id)).toBeNull();
    expect(synthetic.list().map(({ id }) => id)).toEqual([historical.id, failed.id]);
    expect(synthetic.get(failed.id)?.status).toBe('running');
    launches[2]!.child.emit('exit', 0, null); launches[2]!.absent();
    launches[2]!.child.stdout.end(); launches[2]!.child.stderr.end();
    await synthetic.waitForSettlement(failed.id);
  });

  it('joins a real natural exit concurrent with containment without losing the held waiter output', async () => {
    const releasePath = join(root, 'natural-release');
    const signals: NodeJS.Signals[] = [];
    const naturalRegistry = new ManagedProcessGroupRegistry({
      spawn: (file, args, options) => spawn(file, args, options),
      probe: (pgid) => { process.kill(-pgid, 0); },
      signal: (_pgid, signal) => {
        signals.push(signal);
        // Let the command finish normally while containment already owns its selection.
        writeFileSync(releasePath, 'release');
      },
    });
    const naturalRunner = new ProcessRunnerImplementation(root, naturalRegistry, testApplicationFatalPort);
    const scope = naturalRunner.createDirectScope(naturalRegistry.rootScope, 'natural-overlap', 'runtime_card');
    const record = naturalRunner.spawn({ command: `echo ready; while [ ! -f ${JSON.stringify(releasePath)} ]; do sleep 0.01; done; echo natural-tail`, directScope: scope, category: 'runtime_card', ownerId: 'owner', ownerKind: 'agent' });
    const held = naturalRunner.waitForSettlement(record.id);
    await expect(naturalRunner.terminateScopeTree({ rootScope: naturalRegistry.rootScope, categories: ['runtime_card'], reason: 'natural overlap', graceMs: 1000 })).resolves.toEqual({ selected: [record.id], stopped: [record.id], failed: [] });
    expect(signals).toEqual(['SIGTERM']);
    // Existing containment presentation records the termination reason, even when
    // the command naturally exits during the grace period.
    await expect(held).resolves.toMatchObject({ status: 'killed', record: { id: record.id } });
    expect(readFileSync(record.stdout_path, 'utf8')).toBe('ready\nnatural-tail\n');
    expect(naturalRunner.get(record.id)).toBeNull();
    expect(naturalRunner.list()).toEqual([]);
  });

});
