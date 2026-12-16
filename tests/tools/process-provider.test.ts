import { bindToolProvider } from '../helpers/bind-tool-provider.js';
import { quoteBashWord } from '../helpers/bash-word.js';
import { describe, expect, it, jest } from '@jest/globals';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';


import { invokeTestTool } from '../helpers/invoke-test-tool.js';
import { buildInvocationSurfaceFixture } from '../helpers/invocation-surface-fixture.js';
import { cleanupProcessProvider, processToolBinders, type ProcessProviderContext } from '../../src/tools/process-provider.js';
import { cleanupTestProcessRunners, createTestProcessRunner, type TestProcessRunnerComposition } from '../helpers/test-process-runner.js';
import type { LlmToolInvocationContext } from '../../src/runtime/actors/executing-llm-snapshot.js';
import { testLlmToolInvocationContext } from '../helpers/llm-test-helpers.js';
import { cardProcessOutputRoot, cardPublicWorkRoot, cardReposWorkRoot, cardWorkRoot, nonCardProcessOutputRoot } from '../../src/persistence/layout.js';
import { buildScopedPathUrl, PublicationOutcomeUnknownError } from '../../src/contracts/index.js';
import { invokeToolForLlm } from '../../src/tools/invocation.js';

function executorProvider(root: string, processes: TestProcessRunnerComposition, ownerId = 'activation-1') {
  return bindToolProvider('process', processToolBinders('card'), { projectRoot: root, processRunner: processes.processRunner, directScope: processes.processRunner.createDirectScope(processes.runtimeProcessRootScope, `test:${ownerId}`, 'runtime_card'), category: 'runtime_card', ownerId, cardId: 'card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa', ownerKind: 'agent' });
}

function analystProvider(root: string, processes: TestProcessRunnerComposition) {
  return bindToolProvider('process', processToolBinders('global'), { projectRoot: root, processRunner: processes.processRunner, directScope: processes.processRunner.createDirectScope(processes.analystProcessRootScope, 'test:analyst', 'operator_session'), category: 'operator_session', ownerId: 'agent:analyst:global', ownerKind: 'operator' });
}

function expectUnifiedProcessResult(data: unknown, processId?: string): void {
  expect(data).toEqual(expect.objectContaining({
    ...(processId ? { process_id: processId } : {}),
    status: expect.any(String),
    stdout: expect.any(String),
    stderr: expect.any(String),
    stdout_complete: expect.any(Boolean),
    stderr_complete: expect.any(Boolean),
    stdout_url: expect.stringMatching(/^work:\/\/\/(?:cards\/[^/]+\/)?processes\/[^/]+\/stdout\.log$/),
    stderr_url: expect.stringMatching(/^work:\/\/\/(?:cards\/[^/]+\/)?processes\/[^/]+\/stderr\.log$/),
    stdout_bytes: expect.any(Number),
    stderr_bytes: expect.any(Number),
  }));
  expect(data as Record<string, unknown>).toHaveProperty('exit_code');
  expect(data as Record<string, unknown>).not.toHaveProperty('stdout_tail');
  expect(data as Record<string, unknown>).not.toHaveProperty('stderr_tail');
  expect(data as Record<string, unknown>).not.toHaveProperty('tail_truncated');
}

function withRoot<T>(fn: (root: string) => Promise<T>): Promise<T> {
  const root = mkdtempSync(join(tmpdir(), 'saivage process-provider-'));
  return fn(root).finally(async () => { await cleanupTestProcessRunners(root); rmSync(root, { recursive: true, force: true }); });
}

async function waitForUtf8Prefix(surface: Parameters<typeof invokeTestTool>[0], processId: string) {
  const deadline = Date.now() + 2_000;
  while (true) {
    const result = await invokeTestTool(surface, 'wait_process', { process_id: processId, timeout_ms: 0 });
    const diagnostic = `UTF-8 prefix observation: ${JSON.stringify(result)}`;
    if (!result.success) throw new Error(diagnostic);
    const data = result.data as { status: string; stdout_bytes: number };
    if (data.status !== 'running' || data.stdout_bytes > 2) throw new Error(diagnostic);
    if (Date.now() >= deadline) throw new Error(`Capture readiness exceeded 2 seconds. ${diagnostic}`);
    if (data.stdout_bytes === 2) return result;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe('process provider', () => {
  it.each(['run_command', 'wait_process'] as const)('preserves an entered %s known result and evidence after tree retirement', async (toolName) => withRoot(async (root) => {
    const processes = createTestProcessRunner(root);
    const runner = processes.processRunner;
    const surface = buildInvocationSurfaceFixture('executor', [executorProvider(root, processes)]);
    const command = "trap 'echo trailing; exit 0' TERM; echo ready; while :; do sleep 1; done";
    let processId = '';
    if (toolName === 'wait_process') {
      const background = await invokeTestTool(surface, 'run_command', { command, wait: false });
      if (!background.success) throw new Error(background.error);
      processId = (background.data as { process_id: string }).process_id;
    }
    let entered!: () => void; const entry = new Promise<void>((resolve) => { entered = resolve; });
    let release!: () => void; const delivery = new Promise<void>((resolve) => { release = resolve; });
    const context: LlmToolInvocationContext = {
      ...testLlmToolInvocationContext({ sessionId: 'agent:executor:card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa', toolCallId: 'call-overlap', toolName }),
      waits: {
        waitProcess: async <T>(id: string, pending: Promise<T>): Promise<T> => {
          processId = id; entered();
          const known = await pending;
          await delivery;
          return known;
        },
        waitExternal: async <T>(pending: Promise<T>) => pending,
      },
    };
    const invocation = invokeToolForLlm(surface, toolName, toolName === 'run_command'
      ? { command, timeout_ms: 10000 } : { process_id: processId, timeout_ms: 10000 }, context, new AbortController().signal);
    try {
      await entry;
      const record = runner.get(processId)!;
      const deadline = Date.now() + 5000;
      while (!readFileSync(record.stdout_path, 'utf8').includes('ready')) {
        if (Date.now() >= deadline) throw new Error('Process did not become ready.');
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      await expect(runner.terminateScopeTree({ rootScope: processes.runtimeProcessRootScope, categories: ['runtime_card'], reason: 'overlap', graceMs: 1000 })).resolves.toEqual({ selected: [processId], stopped: [processId], failed: [] });
      expect(runner.get(processId)).toBeNull();
      release();
      const settlement = await invocation;
      expect(settlement.kind).toBe('executed');
      if (settlement.kind !== 'executed') throw new Error('Expected entered tool execution.');
      expect(settlement.execution.evidence).toEqual({ kind: 'none' });
      expect(settlement.execution.providerOutcome).toMatchObject({ kind: 'succeeded', data: {
        process_id: processId, status: 'killed', stdout: 'ready\ntrailing\n', stdout_complete: true,
        stdout_bytes: Buffer.byteLength('ready\ntrailing\n'),
        stderr_complete: true,
      } });
      expect(runner.list()).toEqual([]);
    } finally {
      release();
      await invocation;
    }
  }));

  it('labels every cleanup reason before terminating the direct scope', async () => withRoot(async (root) => {
    const processes = createTestProcessRunner(root);
    const directScope = processes.processRunner.createDirectScope(processes.runtimeProcessRootScope, 'test:cleanup-labels', 'runtime_card');
    const context: ProcessProviderContext = { projectRoot: root, processRunner: processes.processRunner, directScope, category: 'runtime_card', ownerId: 'activation-1', cardId: 'card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa', ownerKind: 'agent' };
    const terminate = jest.spyOn(processes.processRunner, 'closeAndTerminateDirectScope').mockResolvedValue({ selected: [], stopped: [], failed: [] });

    await cleanupProcessProvider(context, { kind: 'activation_settled', status: 'done' });
    await cleanupProcessProvider(context, { kind: 'session_closed' });
    await cleanupProcessProvider(context, { kind: 'runtime_shutdown' });

    expect(terminate.mock.calls.map(([options]) => options)).toEqual([
      { directScope, category: 'runtime_card', reason: 'activation settled: done' },
      { directScope, category: 'runtime_card', reason: 'session closed' },
      { directScope, category: 'runtime_card', reason: 'runtime shutdown' },
    ]);
  }));

  it('segments only unfinished process waits and retires a background process only after terminal consumption', async () => withRoot(async (root) => {
    const processRunner = createTestProcessRunner(root);
    const surface = buildInvocationSurfaceFixture('executor', [executorProvider(root, processRunner)]);
    const waitProcessCalls: string[] = [];
    const waitProcess = async <T>(processId: string, promise: Promise<T>): Promise<T> => {
      waitProcessCalls.push(processId);
      expect(processRunner.processRunner.get(processId)?.status).toBe('running');
      return promise;
    };
    const context: LlmToolInvocationContext = {
      ...testLlmToolInvocationContext({ sessionId: 'agent:executor:card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa', toolCallId: 'call-process', toolName: 'run_command' }),
      waits: { waitProcess, waitExternal: async <T>(_promise: Promise<T>) => { throw new Error('unexpected external wait'); } },
    };

    const foreground = await invokeTestTool(surface, 'run_command', { command: 'sleep 0.05', timeout_ms: 1000 }, new AbortController().signal, context);
    expect(foreground.success).toBe(true);
    expect(waitProcessCalls).toHaveLength(1);

    waitProcessCalls.length = 0;
    const background = await invokeTestTool(surface, 'run_command', { command: 'sleep 0.1', wait: false }, new AbortController().signal, context);
    if (!background.success) throw new Error(background.error);
    const processId = (background.data as { process_id: string }).process_id;
    await invokeTestTool(surface, 'wait_process', { process_id: processId, timeout_ms: 0 }, new AbortController().signal, { ...context, toolName: 'wait_process' });
    expect(waitProcessCalls).toHaveLength(0);
    const consumed = await invokeTestTool(surface, 'wait_process', { process_id: processId, timeout_ms: 1000 }, new AbortController().signal, { ...context, toolName: 'wait_process' });
    expect(consumed.success).toBe(true);
    expect(waitProcessCalls).toHaveLength(1);
    expect(processRunner.processRunner.get(processId)).toBeNull();

    waitProcessCalls.length = 0;
    const repeated = await invokeTestTool(surface, 'wait_process', { process_id: processId, timeout_ms: 1000 }, new AbortController().signal, { ...context, toolName: 'wait_process' });
    const killed = await invokeTestTool(surface, 'kill_process', { process_id: processId }, new AbortController().signal, { ...context, toolName: 'kill_process' });
    expect(repeated.success).toBe(false);
    expect(killed.success).toBe(false);
    expect(waitProcessCalls).toHaveLength(0);
  }));

  it('runs foreground commands with canonical run_command', async () => withRoot(async (root) => {
    const processRunner = createTestProcessRunner(root);
    const surface = buildInvocationSurfaceFixture('executor', [executorProvider(root, processRunner)]);

    const result = await invokeTestTool(surface, 'run_command', { command: 'printf hello', timeout_ms: 1000 });

    expect(result.success).toBe(true);
    if (result.success) {
      expectUnifiedProcessResult(result.data);
      expect(result.data).toEqual(expect.objectContaining({ exit_code: 0, status: 'exited', stdout: 'hello', stderr: '', stdout_complete: true, stderr_complete: true, stdout_bytes: 5, stderr_bytes: 0 }));
      expect(result.data).not.toHaveProperty('log_path');
      expect(result.data).not.toHaveProperty('truncated');
    }
  }));

  it('executes a literal Node path and script through Bash without expanding their contents', async () => withRoot(async (root) => {
    const processes = createTestProcessRunner(root);
    const surface = buildInvocationSurfaceFixture('executor', [executorProvider(root, processes)]);
    const executable = join(root, 'Node 24 \' " $HOME `node`');
    symlinkSync(process.execPath, executable);
    const stdout = 'literal \' " $HOME `node` \\ text\né🙂\n';
    const script = `process.stdout.write(${JSON.stringify(stdout)});`;

    const invocation = await invokeTestTool(surface, 'run_command', {
      command: `${quoteBashWord(executable)} -e ${quoteBashWord(script)}`,
      timeout_ms: 10_000,
    });
    expect(invocation.success).toBe(true);
    if (!invocation.success) throw new Error(invocation.error);
    expectUnifiedProcessResult(invocation.data);
    expect(invocation.data).toEqual(expect.objectContaining({
      status: 'exited', exit_code: 0, stdout, stderr: '',
      stdout_complete: true, stderr_complete: true,
      stdout_bytes: Buffer.byteLength(stdout, 'utf8'), stderr_bytes: 0,
    }));
    const processId = (invocation.data as { process_id: string }).process_id;
    expect(processes.processRunner.get(processId)).toBeNull();
    expect(processes.processRunner.list()).toEqual([]);
  }), 30_000);

  it('captures independent line- and byte-limited heads with exact raw byte counts', async () => withRoot(async (root) => {
    const processes = createTestProcessRunner(root);
    const surface = buildInvocationSurfaceFixture('executor', [executorProvider(root, processes)]);
    const script = [
      `process.stdout.write(${JSON.stringify(`${'out\n'.repeat(30)}after`)});`,
      `process.stderr.write(${JSON.stringify(`${'é'.repeat(1_024)}after`)});`,
    ].join('');

    const invocation = await invokeTestTool(surface, 'run_command', { command: `${quoteBashWord(process.execPath)} -e ${quoteBashWord(script)}`, timeout_ms: 1_000 });
    if (!invocation.success) throw new Error(invocation.error);
    const data = invocation.data as Record<string, unknown>;
    expect(data.stdout).toBe('out\n'.repeat(30));
    expect(data.stdout_complete).toBe(false);
    expect(data.stdout_bytes).toBe(Buffer.byteLength(`${'out\n'.repeat(30)}after`));
    expect(data.stderr).toBe('é'.repeat(1_024));
    expect(data.stderr_complete).toBe(false);
    expect(data.stderr_bytes).toBe(2_053);
  }));

  it('omits an incomplete final UTF-8 sequence from a running capture', async () => withRoot(async (root) => {
    const processes = createTestProcessRunner(root);
    const surface = buildInvocationSurfaceFixture('executor', [executorProvider(root, processes)]);
    const started = await invokeTestTool(surface, 'run_command', { command: `printf '\\360\\237'; sleep 60`, wait: false });
    if (!started.success) throw new Error(started.error);
    const processId = (started.data as { process_id: string }).process_id;
    const observed = await waitForUtf8Prefix(surface, processId);
    expect(observed.data).toEqual(expect.objectContaining({ status: 'running', stdout: '', stdout_complete: false, stdout_bytes: 2 }));
    expect(processes.processRunner.get(processId)).toMatchObject({ status: 'running' });
    const killed = await invokeTestTool(surface, 'kill_process', { process_id: processId });
    expect(killed).toMatchObject({ success: true, data: { status: 'killed', stdout: '', stdout_complete: false, stdout_bytes: 2 } });
    expect(processes.processRunner.get(processId)).toBeNull();
  }));

  it('reconstructs a multibyte character split across running writes before terminal capture', async () => withRoot(async (root) => {
    const processes = createTestProcessRunner(root);
    const surface = buildInvocationSurfaceFixture('executor', [executorProvider(root, processes)]);
    const releasePath = join(root, 'utf8-release');
    const script = `const fs=require('node:fs');process.stdout.write(Buffer.from([0xf0,0x9f]));const timer=setInterval(()=>{try{fs.accessSync(${JSON.stringify(releasePath)});}catch(error){if(error.code==='ENOENT')return;throw error;}clearInterval(timer);process.stdout.write(Buffer.from([0x99,0x82]));},10);`;
    const started = await invokeTestTool(surface, 'run_command', { command: `timeout --kill-after=1s 10s ${quoteBashWord(process.execPath)} -e ${quoteBashWord(script)}`, wait: false });
    if (!started.success) throw new Error(started.error);
    const processId = (started.data as { process_id: string }).process_id;
    const partial = await waitForUtf8Prefix(surface, processId);
    expect(partial).toEqual(expect.objectContaining({ success: true, data: expect.objectContaining({ status: 'running', stdout: '', stdout_complete: false, stdout_bytes: 2 }) }));
    expect(processes.processRunner.get(processId)).toMatchObject({ status: 'running' });
    // Fixture progress stays held beyond the former 500 ms second-write window.
    await new Promise((resolve) => setTimeout(resolve, 750));
    const held = await invokeTestTool(surface, 'wait_process', { process_id: processId, timeout_ms: 0 });
    expect(held).toEqual(partial);
    expect(processes.processRunner.get(processId)).toMatchObject({ status: 'running' });
    writeFileSync(releasePath, 'release');
    const terminal = await invokeTestTool(surface, 'wait_process', { process_id: processId, timeout_ms: 2_000 });
    expect(terminal).toEqual(expect.objectContaining({ success: true, data: expect.objectContaining({ status: 'exited', exit_code: 0, stdout: '🙂', stdout_complete: true, stdout_bytes: 4 }) }));
    expect(processes.processRunner.get(processId)).toBeNull();
  }));

  it('delivers the longest scalar-safe head including literal lookalike text near the byte boundary', async () => withRoot(async (root) => {
    const processes = createTestProcessRunner(root);
    const surface = buildInvocationSurfaceFixture('executor', [executorProvider(root, processes)]);
    const suffix = ' token=ordinary-example sk-[REDAC';
    const head = `${'a'.repeat(2_045 - suffix.length)}${suffix}`;
    const output = `${head}🚀after`;
    const script = `process.stdout.write(${JSON.stringify(output)});`;
    const invocation = await invokeTestTool(surface, 'run_command', { command: `${quoteBashWord(process.execPath)} -e ${quoteBashWord(script)}`, timeout_ms: 1_000 });
    if (!invocation.success) throw new Error(invocation.error);
    expect(invocation.data).toMatchObject({
      status: 'exited',
      stdout: head,
      stdout_complete: false,
      stdout_bytes: 2_054,
    });
  }));

  it('counts raw bytes separately from replacement decoding and reports exact completeness', async () => withRoot(async (root) => {
    const processes = createTestProcessRunner(root);
    const surface = buildInvocationSurfaceFixture('executor', [executorProvider(root, processes)]);
    const invocation = await invokeTestTool(surface, 'run_command', {
      command: `printf 'a\\377b'; printf '%02046d\\377x' 0 >&2`,
      timeout_ms: 1_000,
    });
    expect(invocation).toMatchObject({
      success: true,
      data: {
        status: 'exited',
        stdout: 'a\uFFFDb',
        stdout_complete: true,
        stdout_bytes: 3,
        stderr: '0'.repeat(2_046),
        stderr_complete: false,
        stderr_bytes: 2_048,
      },
    });
  }));

  it('preserves BOM and CRLF text at exact independent byte and line boundaries', async () => withRoot(async (root) => {
    const processes = createTestProcessRunner(root);
    const surface = buildInvocationSurfaceFixture('executor', [executorProvider(root, processes)]);
    const stdout = `\uFEFF${'x'.repeat(2_045)}`;
    const stderr = `${'line\r\n'.repeat(29)}last`;
    const script = `process.stdout.write(${JSON.stringify(stdout)});process.stderr.write(${JSON.stringify(stderr)});`;

    const invocation = await invokeTestTool(surface, 'run_command', { command: `${quoteBashWord(process.execPath)} -e ${quoteBashWord(script)}`, timeout_ms: 1_000 });
    if (!invocation.success) throw new Error(invocation.error);
    expect(invocation.data).toEqual(expect.objectContaining({
      stdout,
      stderr,
      stdout_complete: true,
      stderr_complete: true,
      stdout_bytes: 2_048,
      stderr_bytes: Buffer.byteLength(stderr),
    }));
  }));

  it('retires a known terminal foreground result when capture fails without attempting a kill', async () => withRoot(async (root) => {
    const processes = createTestProcessRunner(root);
    const kill = jest.spyOn(processes.processRunner, 'kill');
    const surface = buildInvocationSurfaceFixture('executor', [executorProvider(root, processes)]);
    let processId = '';
    const context: LlmToolInvocationContext = {
      ...testLlmToolInvocationContext({ sessionId: 'agent:executor:card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa', toolCallId: 'capture-failure', toolName: 'run_command' }),
      waits: {
        waitProcess: async <T>(_id: string, promise: Promise<T>): Promise<T> => {
          const value = await promise;
          const record = (value as { record: { id: string; stdout_path: string } }).record;
          processId = record.id;
          unlinkSync(record.stdout_path);
          return value;
        },
        waitExternal: async <T>(_promise: Promise<T>) => { throw new Error('unexpected external wait'); },
      },
    };

    const invocation = await invokeTestTool(surface, 'run_command', { command: 'printf captured', timeout_ms: 1_000 }, new AbortController().signal, context);
    expect(invocation.success).toBe(false);
    if (!invocation.success) expect(invocation.error).toMatch(/ENOENT/u);
    expect(kill).not.toHaveBeenCalled();
    expect(processes.processRunner.get(processId)).toBeNull();
  }));

  it('retires a terminal wait capture failure without re-entering process termination', async () => withRoot(async (root) => {
    const processes = createTestProcessRunner(root);
    const originalWait = processes.processRunner.wait.bind(processes.processRunner);
    const sentinel = new Error('terminal capture failure');
    jest.spyOn(processes.processRunner, 'wait').mockImplementation(async (processId, timeoutMs, signal) => {
      await originalWait(processId, timeoutMs, signal);
      throw sentinel;
    });
    const kill = jest.spyOn(processes.processRunner, 'kill');
    const surface = buildInvocationSurfaceFixture('executor', [executorProvider(root, processes)]);

    const invocation = await invokeTestTool(surface, 'run_command', { command: 'exit 0', timeout_ms: 1_000 });
    expect(invocation).toEqual({ success: false, error: sentinel.message });
    expect(kill).not.toHaveBeenCalled();
    expect(processes.processRunner.list()).toEqual([]);
  }));

  it('performs no process follow-up after an outcome-unknown wait publication', async () => withRoot(async (root) => {
    const processes = createTestProcessRunner(root);
    const failure = new PublicationOutcomeUnknownError();
    jest.spyOn(processes.processRunner, 'wait').mockRejectedValue(failure);
    const get = jest.spyOn(processes.processRunner, 'get');
    const kill = jest.spyOn(processes.processRunner, 'kill');
    const surface = buildInvocationSurfaceFixture('executor', [executorProvider(root, processes)]);

    await expect(invokeTestTool(surface, 'run_command', { command: 'sleep 60', timeout_ms: 1_000 })).rejects.toBe(failure);
    expect(get).not.toHaveBeenCalled();
    expect(kill).not.toHaveBeenCalled();
  }));

  it('uses the shared semantic validator on producer output and lets oversized fixed metadata escape only as failure', async () => withRoot(async (root) => {
    const processes = createTestProcessRunner(root);
    const originalSpawn = processes.processRunner.spawn.bind(processes.processRunner);
    jest.spyOn(processes.processRunner, 'spawn').mockImplementation((options) => {
      const record = originalSpawn(options);
      record.card_id = `card-${'a'.repeat(40_000)}`;
      return record;
    });
    const surface = buildInvocationSurfaceFixture('executor', [executorProvider(root, processes)]);
    const invocation = await invokeTestTool(surface, 'run_command', { command: 'sleep 60', wait: false });
    expect(invocation.success).toBe(false);
    if (!invocation.success) expect(invocation.error).toMatch(/provider-envelope byte limit/u);
  }));

  it('retires a killed process when terminal capture fails without repeating termination', async () => withRoot(async (root) => {
    const processes = createTestProcessRunner(root);
    const surface = buildInvocationSurfaceFixture('executor', [executorProvider(root, processes)]);
    const started = await invokeTestTool(surface, 'run_command', { command: 'sleep 60', wait: false });
    if (!started.success) throw new Error(started.error);
    const processId = (started.data as { process_id: string }).process_id;
    const stdoutPath = processes.processRunner.get(processId)!.stdout_path;
    const originalKill = processes.processRunner.kill.bind(processes.processRunner);
    const kill = jest.spyOn(processes.processRunner, 'kill').mockImplementation(async (...args) => {
      const record = await originalKill(...args);
      unlinkSync(stdoutPath);
      return record;
    });
    const invocation = await invokeTestTool(surface, 'kill_process', { process_id: processId });
    expect(invocation.success).toBe(false);
    if (!invocation.success) expect(invocation.error).toMatch(/ENOENT/u);
    expect(kill).toHaveBeenCalledTimes(1);
    expect(processes.processRunner.get(processId)).toBeNull();
  }));

  it('performs no follow-up after outcome-unknown kill publication', async () => withRoot(async (root) => {
    const processes = createTestProcessRunner(root);
    const surface = buildInvocationSurfaceFixture('executor', [executorProvider(root, processes)]);
    const started = await invokeTestTool(surface, 'run_command', { command: 'sleep 60', wait: false });
    if (!started.success) throw new Error(started.error);
    const processId = (started.data as { process_id: string }).process_id;
    const failure = new PublicationOutcomeUnknownError();
    jest.spyOn(processes.processRunner, 'kill').mockRejectedValue(failure);
    const get = jest.spyOn(processes.processRunner, 'get');
    await expect(invokeTestTool(surface, 'kill_process', { process_id: processId })).rejects.toBe(failure);
    expect(get).toHaveBeenCalledTimes(1);
  }));

  it('bounds ordinary process errors at the longest scalar-safe 512-byte prefix', async () => withRoot(async (root) => {
    const processes = createTestProcessRunner(root);
    const suffix = ' token=ordinary-example';
    const head = `${'x'.repeat(511 - suffix.length)}${suffix}`;
    jest.spyOn(processes.processRunner, 'get').mockImplementationOnce(() => {
      throw new Error(`${head}🚀after`);
    });
    const surface = buildInvocationSurfaceFixture('executor', [executorProvider(root, processes)]);
    const invocation = await invokeTestTool(surface, 'wait_process', { process_id: 'proc-0123456789ab', timeout_ms: 0 });
    expect(invocation).toMatchObject({ success: false, error: head });
  }));

  it('lazily supplies and reuses canonical card work across activations without changing default cwd', async () => withRoot(async (root) => {
    const processes = createTestProcessRunner(root);
    const spawn = jest.spyOn(processes.processRunner, 'spawn');
    const surface = buildInvocationSurfaceFixture('executor', [executorProvider(root, processes)]);
    const cardId = 'card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const publicRoot = cardPublicWorkRoot(root, cardId);
    const repos = cardReposWorkRoot(root, cardId);
    const oldShell = join(cardWorkRoot(root, cardId), 'shell');
    expect(existsSync(publicRoot)).toBe(false);
    expect(existsSync(repos)).toBe(false);

    const result = await invokeTestTool(surface, 'run_command', {
      command: `set -eu; test -d "$SAIVAGE_CARD_PUBLIC_ROOT"; test -d "$SAIVAGE_CARD_REPOS_ROOT"; test "$SAIVAGE_CARD_SHELL_ROOT" = "$SAIVAGE_CARD_PUBLIC_ROOT"; test ! -e "$SAIVAGE_CARD_WORK_ROOT/shell"; test ! -L "$SAIVAGE_CARD_WORK_ROOT/shell"; printf '%s\\n%s\\n%s\\n%s\\n' "$SAIVAGE_CARD_WORK_ROOT" "$SAIVAGE_CARD_SHELL_ROOT" "$SAIVAGE_CARD_REPOS_ROOT" "$PWD"; mkdir "$SAIVAGE_CARD_SHELL_ROOT/install-check"; printf evidence > "$SAIVAGE_CARD_SHELL_ROOT/install-check/result.txt"`,
      timeout_ms: 1000,
    });

    expect(result).toEqual(expect.objectContaining({ success: true, data: expect.objectContaining({ exit_code: 0 }) }));
    if (!result.success) return;
    const processId = (result.data as { process_id: string }).process_id;
    expect(readFileSync(join(cardProcessOutputRoot(root, cardId, processId), 'stdout.log'), 'utf8')).toBe(`${cardWorkRoot(root, cardId)}\n${publicRoot}\n${repos}\n${root}\n`);
    expect(spawn).toHaveBeenCalledWith(expect.objectContaining({ cwd: root }));
    symlinkSync('public', oldShell);
    const reentry = buildInvocationSurfaceFixture('executor', [executorProvider(root, processes, 'activation-2')]);
    const reused = await invokeTestTool(reentry, 'run_command', {
      command: 'cat "$SAIVAGE_CARD_PUBLIC_ROOT/install-check/result.txt"; printf "\\n%s\\n%s\\n" "$SAIVAGE_CARD_SHELL_ROOT" "$PWD"',
      cwd: publicRoot,
      timeout_ms: 1000,
    });
    expect(reused).toMatchObject({ success: true, data: { exit_code: 0, stdout: `evidence\n${publicRoot}\n${publicRoot}\n` } });
    if (!reused.success) throw new Error(reused.error);
    const data = reused.data as { process_id: string; stdout_url: string };
    expect(data.stdout_url).toBe(`work:///cards/${cardId}/processes/${data.process_id}/stdout.log`);
    expect(readFileSync(join(publicRoot, 'install-check/result.txt'), 'utf8')).toBe('evidence');
    expect(spawn).toHaveBeenLastCalledWith(expect.objectContaining({ cwd: publicRoot, cardId, ownerId: 'activation-2', category: 'runtime_card' }));
    expect(processes.processRunner.list()).toEqual([]);
  }));

  it('does not inherit any host card locator or create card work for global Analyst commands', async () => withRoot(async (root) => {
    const processes = createTestProcessRunner(root);
    const spawn = jest.spyOn(processes.processRunner, 'spawn');
    const surface = buildInvocationSurfaceFixture('analyst', [analystProvider(root, processes)]);

    const keys = ['WORK', 'SHELL', 'PUBLIC', 'REPOS'].map((kind) => `SAIVAGE_CARD_${kind}_ROOT`);
    const previous = keys.map((key) => process.env[key]);
    for (const key of keys) process.env[key] = join(root, `host-${key}-sentinel`);
    let result: Awaited<ReturnType<typeof invokeTestTool>>;
    try {
      result = await invokeTestTool(surface, 'run_command', {
        command: `printf '%s\\n' ${keys.map((key) => `"\${${key}+set}"`).join(' ')} "$PWD"`,
        timeout_ms: 1000,
      });
    } finally {
      keys.forEach((key, i) => {
        if (previous[i] === undefined) delete process.env[key];
        else process.env[key] = previous[i];
      });
    }

    expect(result).toEqual(expect.objectContaining({ success: true, data: expect.objectContaining({ exit_code: 0 }) }));
    if (!result.success) return;
    const processId = (result.data as { process_id: string }).process_id;
    expect(readFileSync(join(nonCardProcessOutputRoot(root, processId), 'stdout.log'), 'utf8')).toBe(`\n\n\n\n${root}\n`);
    expect(spawn).toHaveBeenCalledWith(expect.objectContaining({ cwd: root }));
    expect(spawn.mock.calls[0]![0]).not.toHaveProperty('env');
    expect(existsSync(join(root, '.saivage/work/cards'))).toBe(false);
    for (const key of keys) expect(existsSync(join(root, `host-${key}-sentinel`))).toBe(false);
  }));

  it.each(['file', 'symlink'])('refuses a repos %s without spawning or reverting the earlier public mkdir', async (kind) => withRoot(async (root) => {
    const processes = createTestProcessRunner(root);
    const spawn = jest.spyOn(processes.processRunner, 'spawn');
    const surface = buildInvocationSurfaceFixture('executor', [executorProvider(root, processes)]);
    const cardId = 'card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    mkdirSync(cardWorkRoot(root, cardId), { recursive: true });
    const repos = cardReposWorkRoot(root, cardId);
    if (kind === 'file') writeFileSync(repos, 'existing task data');
    else symlinkSync(root, repos);
    const result = await invokeTestTool(surface, 'run_command', { command: 'touch must-not-launch' });
    expect(result).toMatchObject({ success: false, error: expect.stringContaining('ordinary directories') });
    expect(spawn).not.toHaveBeenCalled();
    expect(existsSync(join(root, 'must-not-launch'))).toBe(false);
    expect(existsSync(cardPublicWorkRoot(root, cardId))).toBe(true);
    if (kind === 'file') expect(readFileSync(repos, 'utf8')).toBe('existing task data');
  }));

  it('rejects the removed inactivity timeout before launching a process', async () => withRoot(async (root) => {
    const processRunner = createTestProcessRunner(root);
    const surface = buildInvocationSurfaceFixture('executor', [executorProvider(root, processRunner)]);

    await expect(invokeTestTool(surface, 'run_command', { command: 'printf never', inactivity_timeout_ms: 1000 })).resolves.toMatchObject({ success: false, error: expect.stringContaining('inactivity_timeout_ms') });
    expect(processRunner.processRunner.list()).toEqual([]);
  }));

  it.each(['native', 'system'] as const)('runs an isolated external installation via %s cwd with project-owned captures', async (cwdKind) => {
    const parent = mkdtempSync(join(tmpdir(), 'saivage-external-install-'));
    const root = join(parent, 'project');
    const source = join(root, 'package-fixture');
    const install = join(parent, 'clean-install-check');
    const sentinel = join(parent, 'unrelated.txt');
    mkdirSync(join(source, 'node_modules', 'fixture-dependency'), { recursive: true });
    mkdirSync(install);
    writeFileSync(sentinel, 'unrelated work stays intact\n');
    writeFileSync(join(source, 'node_modules', 'fixture-dependency', 'index.js'), "module.exports = { answer: 42 };\n");
    writeFileSync(join(source, 'check.cjs'), [
      "const { answer } = require('fixture-dependency');",
      "console.log(JSON.stringify({ cwd: process.cwd(), dependency: require.resolve('fixture-dependency'), answer, workRoot: process.env.SAIVAGE_CARD_WORK_ROOT, shellRoot: process.env.SAIVAGE_CARD_SHELL_ROOT, publicRoot: process.env.SAIVAGE_CARD_PUBLIC_ROOT, reposRoot: process.env.SAIVAGE_CARD_REPOS_ROOT }));",
    ].join('\n'));
    const processes = createTestProcessRunner(root);
    const surface = buildInvocationSurfaceFixture('executor', [executorProvider(root, processes)]);
    const cwd = cwdKind === 'native' ? install : buildScopedPathUrl('system', install.split('/').filter(Boolean));
    const command = [
      'set -eu',
      `test "$(realpath -e -- "$(command -v node)")" = "$(realpath -e -- ${quoteBashWord(process.execPath)})"`,
      `test "$(node --version)" = ${quoteBashWord(process.version)}`,
      `cp -R ${quoteBashWord(`${source}/.`)} .`,
      `${quoteBashWord(process.execPath)} check.cjs`,
    ].join('; ');

    try {
      const result = await invokeTestTool(surface, 'run_command', {
        command: `/usr/bin/timeout -k 1s 5s bash -c ${quoteBashWord(command)}`,
        cwd,
        timeout_ms: 10_000,
      });
      expect(result).toMatchObject({ success: true, data: { status: 'exited', exit_code: 0, stderr: '', stdout_complete: true, stderr_complete: true } });
      if (!result.success) throw new Error(result.error);
      const data = result.data as { process_id: string; stdout: string; stdout_url: string; stderr_url: string };
      expect(JSON.parse(data.stdout)).toEqual({
        cwd: install,
        dependency: join(install, 'node_modules', 'fixture-dependency', 'index.js'),
        answer: 42,
        workRoot: cardWorkRoot(root, 'card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa'),
        shellRoot: cardPublicWorkRoot(root, 'card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa'),
        publicRoot: cardPublicWorkRoot(root, 'card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa'),
        reposRoot: cardReposWorkRoot(root, 'card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa'),
      });
      expect(readFileSync(sentinel, 'utf8')).toBe('unrelated work stays intact\n');
      expect(data.stdout_url).toBe(`work:///cards/card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa/processes/${data.process_id}/stdout.log`);
      expect(data.stderr_url).toBe(`work:///cards/card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa/processes/${data.process_id}/stderr.log`);
      const outputRoot = cardProcessOutputRoot(root, 'card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa', data.process_id);
      expect(readFileSync(join(outputRoot, 'stdout.log'), 'utf8')).toBe(data.stdout);
      expect(readFileSync(join(outputRoot, 'stderr.log'), 'utf8')).toBe('');
      expect(processes.processRunner.get(data.process_id)).toBeNull();
      expect(processes.processRunner.list()).toEqual([]);
    } finally {
      await cleanupTestProcessRunners(root);
      rmSync(parent, { recursive: true, force: true });
    }
  });

  it('completes pwd for native, relative and scoped cwd without moving ownership or capture', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'saivage-command-cwd-'));
    const root = join(parent, 'project');
    const sibling = join(parent, 'sibling');
    mkdirSync(root);
    mkdirSync(sibling);
    mkdirSync(join(root, 'packages', 'api'), { recursive: true });
    for (const name of ['name:part', 'system:/path', 'name:/part', 'literal:%?#']) mkdirSync(join(root, name), { recursive: true });
    const literal = join(sibling, 'literal:%?#');
    mkdirSync(literal);
    const processRunner = createTestProcessRunner(root);
    const spawn = jest.spyOn(processRunner.processRunner, 'spawn');
    const directScope = processRunner.processRunner.createDirectScope(processRunner.runtimeProcessRootScope, 'test:cwd', 'runtime_card');
    const surface = buildInvocationSurfaceFixture('executor', [bindToolProvider('process', processToolBinders('card'), { projectRoot: root, processRunner: processRunner.processRunner, directScope, category: 'runtime_card', ownerId: 'activation-1', cardId: 'card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa', ownerKind: 'agent' })]);
    const cases = [
      [undefined, root],
      ['', root],
      ['project:///', root],
      ['project:///packages/api', join(root, 'packages', 'api')],
      ['packages/api', join(root, 'packages', 'api')],
      [join(root, 'packages', 'api'), join(root, 'packages', 'api')],
      [sibling, sibling],
      [`${sibling}/../sibling`, sibling],
      [buildScopedPathUrl('system', sibling.split('/').filter(Boolean)), sibling],
      [literal, literal],
      [buildScopedPathUrl('system', literal.split('/').filter(Boolean)), literal],
      [buildScopedPathUrl('project', ['literal:%?#']), join(root, 'literal:%?#')],
      ['name:part', join(root, 'name:part')],
      ['system:/path', join(root, 'system:/path')],
      ['./name://part', join(root, 'name:/part')],
      ['literal:%?#', join(root, 'literal:%?#')],
    ] as const;

    try {
      for (const [cwd, expected] of cases) {
        const result = await invokeTestTool(surface, 'run_command', { command: 'timeout --kill-after=1s 5s pwd', ...(cwd === undefined ? {} : { cwd }), timeout_ms: 10_000 });
        expect(result).toMatchObject({ success: true, data: { status: 'exited', exit_code: 0, stdout: `${expected}\n`, stderr: '', stdout_complete: true, stderr_complete: true } });
        if (!result.success) throw new Error(result.error);
        const data = result.data as { process_id: string; stdout_url: string };
        const outputRoot = cardProcessOutputRoot(root, 'card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa', data.process_id);
        expect(readFileSync(join(outputRoot, 'stdout.log'), 'utf8')).toBe(`${expected}\n`);
        expect(data.stdout_url).toBe(`work:///cards/card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa/processes/${data.process_id}/stdout.log`);
        expect(spawn).toHaveBeenLastCalledWith(expect.objectContaining({ cwd: expected, ownerId: 'activation-1', ownerKind: 'agent', category: 'runtime_card', directScope, cardId: 'card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa', env: {
          SAIVAGE_CARD_WORK_ROOT: cardWorkRoot(root, 'card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa'),
          SAIVAGE_CARD_SHELL_ROOT: cardPublicWorkRoot(root, 'card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa'),
          SAIVAGE_CARD_PUBLIC_ROOT: cardPublicWorkRoot(root, 'card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa'),
          SAIVAGE_CARD_REPOS_ROOT: cardReposWorkRoot(root, 'card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa'),
        } }));
        expect(processRunner.processRunner.list()).toEqual([]);
      }
    } finally {
      await cleanupTestProcessRunners(root);
      rmSync(parent, { recursive: true, force: true });
    }
  });

  it('rejects malformed and unsupported scoped cwd values before launch', async () => withRoot(async (parent) => {
    const root = join(parent, 'project');
    const sibling = join(parent, 'sibling');
    mkdirSync(root);
    mkdirSync(sibling);
    const processRunner = createTestProcessRunner(root);
    const spawn = jest.spyOn(processRunner.processRunner, 'spawn');
    symlinkSync(sibling, join(root, 'escape'));
    const surface = buildInvocationSurfaceFixture('executor', [executorProvider(root, processRunner)]);
    const cases = [
      ['record:///', 'not supported for cwd'],
      ['tmp:///', 'not supported for cwd'],
      ['work:///', 'not supported for cwd'],
      ['unknown:///path', "Unsupported scoped URL scheme 'unknown'"],
      ['project://', 'expected project:///'],
      ['project://host/path', 'expected project:///'],
      ['project:///packages?mode=test', 'Invalid project cwd'],
      ['project:///packages#fragment', 'Invalid project cwd'],
      ['system:///tmp?mode=test', 'Invalid system cwd'],
      ['system:///tmp#fragment', 'Invalid system cwd'],
      ['system://host/path', 'expected system:///'],
      ['project:///../outside', 'traversal or separator'],
      ['escape', 'outside'],
      ['project:///escape', 'outside'],
      ['../outside', 'Path traversal detected'],
    ] as const;

    try {
      for (const [cwd, message] of cases) {
        const result = await invokeTestTool(surface, 'run_command', { command: 'timeout --kill-after=1s 5s pwd', cwd, timeout_ms: 10_000 });
        expect(result.success).toBe(false);
        if (!result.success) expect(result.error).toContain(message);
        expect(processRunner.processRunner.list()).toEqual([]);
        expect(spawn).not.toHaveBeenCalled();
        expect(existsSync(cardWorkRoot(root, 'card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa'))).toBe(false);
      }
    } finally {
      await cleanupTestProcessRunners(root);
    }
  }));

  it('executes run_command with Bash semantics', async () => withRoot(async (root) => {
    const processRunner = createTestProcessRunner(root);
    const surface = buildInvocationSurfaceFixture('executor', [executorProvider(root, processRunner)]);

    const result = await invokeTestTool(surface, 'run_command', { command: 'set -o pipefail; [[ value == v* ]]', timeout_ms: 1000 });

    expect(result).toEqual(expect.objectContaining({ success: true, data: expect.objectContaining({ status: 'exited', exit_code: 0 }) }));
  }));

  it('starts and inspects background commands', async () => withRoot(async (root) => {
    const processRunner = createTestProcessRunner(root);
    const surface = buildInvocationSurfaceFixture('executor', [executorProvider(root, processRunner)]);
    const started = await invokeTestTool(surface, 'run_command', { command: 'sleep 1 && printf done', wait: false });
    expect(started.success).toBe(true);
    if (!started.success) return;
    const processId = (started.data as { process_id: string }).process_id;

    const inspected = await invokeTestTool(surface, 'wait_process', { process_id: processId, timeout_ms: 0 });

    expect(inspected.success).toBe(true);
    if (inspected.success) {
      expectUnifiedProcessResult(inspected.data, processId);
      expect(inspected.data).toEqual(expect.objectContaining({ status: 'running', exit_code: null }));
      expect(inspected.data).not.toHaveProperty('still_running');
    }
  }));

  it('keeps wait:false and timed-out observations unconsumed until a terminal wait or kill owns the result', async () => withRoot(async (root) => {
    const processes = createTestProcessRunner(root);
    const surface = buildInvocationSurfaceFixture('executor', [executorProvider(root, processes)]);

    const fast = await invokeTestTool(surface, 'run_command', { command: 'exit 0', wait: false });
    if (!fast.success) throw new Error(fast.error);
    const fastId = (fast.data as { process_id: string }).process_id;
    await processes.processRunner.waitForSettlement(fastId);
    expect(processes.processRunner.get(fastId)).toMatchObject({ status: 'exited' });
    const consumed = await invokeTestTool(surface, 'wait_process', { process_id: fastId, timeout_ms: 0 });
    expect(consumed).toEqual(expect.objectContaining({ success: true, data: expect.objectContaining({ status: 'exited' }) }));
    expect(processes.processRunner.get(fastId)).toBeNull();

    const slow = await invokeTestTool(surface, 'run_command', { command: 'sleep 60', timeout_ms: 5 });
    if (!slow.success) throw new Error(slow.error);
    const slowId = (slow.data as { process_id: string }).process_id;
    expect(slow.data).toEqual(expect.objectContaining({ status: 'running' }));
    expect(processes.processRunner.get(slowId)).toMatchObject({ status: 'running', timed_out: false });
    const kill = jest.spyOn(processes.processRunner, 'kill');
    const killed = await invokeTestTool(surface, 'kill_process', { process_id: slowId });
    expect(await kill.mock.results[0]!.value).toMatchObject({ id: slowId, status: 'killed', timed_out: false });
    expect(killed).toEqual(expect.objectContaining({ success: true, data: expect.objectContaining({ status: 'killed' }) }));
    expect(processes.processRunner.get(slowId)).toBeNull();
  }));

  it('returns a killed partial result when a foreground command is aborted', async () => withRoot(async (root) => {
    const processRunner = createTestProcessRunner(root);
    const kill = jest.spyOn(processRunner.processRunner, 'kill');
    const surface = buildInvocationSurfaceFixture('executor', [executorProvider(root, processRunner)]);
    const controller = new AbortController();
    const script = 'process.stdout.write("before"); setInterval(() => {}, 1000)';
    const pending = invokeTestTool(surface, 'run_command', { command: `exec ${quoteBashWord(process.execPath)} -e ${quoteBashWord(script)}`, timeout_ms: 10_000 }, controller.signal);
    setTimeout(() => controller.abort(new Error('stop')), 50);

    const result = await pending;

    expect(result.success).toBe(true);
    if (result.success) {
      expectUnifiedProcessResult(result.data);
      expect(result.data).toEqual(expect.objectContaining({ status: 'killed' }));
    }
    expect(kill).toHaveBeenCalledWith(expect.any(String), {
      directScope: expect.anything(),
      category: 'runtime_card',
      reason: 'tool invocation interrupted',
    });
  }));

  it.each(['while running', 'after exit'] as const)('preserves background output when the interrupted wait barrier rethrows %s', async (delivery) => withRoot(async (root) => {
    const processes = createTestProcessRunner(root);
    const runner = processes.processRunner;
    const surface = buildInvocationSurfaceFixture('executor', [executorProvider(root, processes)]);
    const releasePath = join(root, 'release');
    const command = `echo ready; while [ ! -f ${quoteBashWord(releasePath)} ]; do (( SECONDS < 10 )) || exit 1; sleep 0.01; done; echo tail`;
    const started = await invokeTestTool(surface, 'run_command', { command, wait: false });
    if (!started.success) throw new Error(started.error);
    const processId = (started.data as { process_id: string }).process_id;
    const kill = jest.spyOn(runner, 'kill');
    const retire = jest.spyOn(runner, 'retireSettled');
    const allocate = jest.spyOn(globalThis, 'setTimeout');
    const clear = jest.spyOn(globalThis, 'clearTimeout');
    async function bounded<T>(pending: Promise<T>): Promise<T> {
      let timer!: ReturnType<typeof setTimeout>;
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Interrupted wait gate timed out.')), 2_000);
      });
      try { return await Promise.race([pending, deadline]); }
      finally { clearTimeout(timer); }
    }
    try {
      const record = runner.get(processId)!;
      const deadline = Date.now() + 2_000;
      while (!readFileSync(record.stdout_path, 'utf8').includes('ready')) {
        if (Date.now() >= deadline) throw new Error('Background child did not become ready.');
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      for (const timeout of delivery === 'while running' ? [123_401, 123_402] : [123_403]) {
        const controller = new AbortController();
        let entered!: (id: string) => void;
        const entry = new Promise<string>((resolve) => { entered = resolve; });
        const reason = new Error(`interrupt wait ${timeout}`);
        const context: LlmToolInvocationContext = {
          ...testLlmToolInvocationContext({ sessionId: 'agent:executor:card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa', toolCallId: `call-${timeout}`, toolName: 'wait_process' }),
          waits: {
            waitExternal: async <T>(pending: Promise<T>) => pending,
            waitProcess: async <T>(id: string, pending: Promise<T>): Promise<T> => {
              entered(id);
              try { return await pending; }
              catch (error) {
                expect(error).toBe(reason);
                if (delivery === 'after exit') {
                  writeFileSync(releasePath, 'release');
                  await bounded(runner.waitForSettlement(id));
                  expect(runner.get(id)?.status).toBe('exited');
                }
                throw error;
              }
            },
          },
        };
        const pending = invokeTestTool(surface, 'wait_process', { process_id: processId, timeout_ms: timeout }, controller.signal, context);
        expect(await bounded(entry)).toBe(processId);
        const index = allocate.mock.calls.findIndex(([, delay]) => delay === timeout);
        expect(index).not.toBe(-1);
        const handle = allocate.mock.results[index]!.value;
        controller.abort(reason);
        await expect(bounded(pending)).resolves.toEqual({ success: false, error: reason.message });
        expect(clear.mock.calls.some(([timer]) => timer === handle)).toBe(true);
        expect(kill).not.toHaveBeenCalled();
        expect(retire).not.toHaveBeenCalled();
        expect(runner.get(processId)).toMatchObject({ status: delivery === 'while running' ? 'running' : 'exited', timed_out: false });
      }
      if (delivery === 'while running') writeFileSync(releasePath, 'release');
      await expect(invokeTestTool(surface, 'wait_process', { process_id: processId, timeout_ms: 2_000 })).resolves.toMatchObject({
        success: true, data: { process_id: processId, status: 'exited', exit_code: 0, stdout: 'ready\ntail\n', stdout_complete: true },
      });
      expect(retire).toHaveBeenCalledTimes(1);
      expect(runner.get(processId)).toBeNull();
    } finally {
      clear.mockRestore();
      allocate.mockRestore();
      retire.mockRestore();
      kill.mockRestore();
      writeFileSync(releasePath, 'release');
    }
  }));

  it('rejects process control from a same-owner sibling scope', async () => withRoot(async (root) => {
    const processRunner = createTestProcessRunner(root);
    const owner = buildInvocationSurfaceFixture('executor', [executorProvider(root, processRunner)]);
    const stranger = buildInvocationSurfaceFixture('executor', [executorProvider(root, processRunner)]);
    const started = await invokeTestTool(owner, 'run_command', { command: 'sleep 1', wait: false });
    expect(started.success).toBe(true);
    if (!started.success) return;
    const processId = (started.data as { process_id: string }).process_id;

    const denied = await invokeTestTool(stranger, 'kill_process', { process_id: processId });

    expect(denied.success).toBe(false);
    if (!denied.success) expect(denied.error).toContain('not bound');
    await invokeTestTool(owner, 'kill_process', { process_id: processId });
  }));

  it('records Analyst command provenance as operator-owned session work', async () => withRoot(async (root) => {
    const processRunner = createTestProcessRunner(root);
    const spawn = jest.spyOn(processRunner.processRunner, 'spawn');
    const surface = buildInvocationSurfaceFixture('analyst', [analystProvider(root, processRunner)]);

    const result = await invokeTestTool(surface, 'run_command', { command: 'printf analyst', timeout_ms: 1000 });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(spawn).toHaveBeenCalledWith(expect.objectContaining({
      cardId: null,
      ownerId: 'agent:analyst:global',
      agentSessionId: 'agent:analyst:global',
      ownerKind: 'operator',
    }));
  }));

  it('records executor command provenance as agent-owned card work', async () => withRoot(async (root) => {
    const processRunner = createTestProcessRunner(root);
    const spawn = jest.spyOn(processRunner.processRunner, 'spawn');
    const surface = buildInvocationSurfaceFixture('executor', [executorProvider(root, processRunner)]);

    const result = await invokeTestTool(surface, 'run_command', { command: 'printf executor', timeout_ms: 1000 });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(spawn).toHaveBeenCalledWith(expect.objectContaining({
      cardId: 'card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      ownerId: 'activation-1',
      agentSessionId: 'activation-1',
      ownerKind: 'agent',
    }));
  }));

  it('proceeds with runtime-owned command spawn even when the gate is closed', async () => withRoot(async (root) => {
    const processRunner = createTestProcessRunner(root);
    const surface = buildInvocationSurfaceFixture('executor', [executorProvider(root, processRunner)]);

    const result = await invokeTestTool(surface, 'run_command', { command: 'printf gated', timeout_ms: 1000 });

    expect(result.success).toBe(true);
    expect(processRunner.processRunner.list()).toHaveLength(0);
  }));

  it('does not gate operator-owned Analyst command spawn', async () => withRoot(async (root) => {
    const processRunner = createTestProcessRunner(root);
    const surface = buildInvocationSurfaceFixture('analyst', [analystProvider(root, processRunner)]);

    const result = await invokeTestTool(surface, 'run_command', { command: 'printf operator', timeout_ms: 1000 });

    expect(result.success).toBe(true);
    expect(processRunner.processRunner.list()).toHaveLength(0);
  }));
});
