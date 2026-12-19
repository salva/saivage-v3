import { afterEach, expect, it } from '@jest/globals';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync, symlinkSync, unlinkSync, utimesSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { initProjectTree, CardService, TEST_WORKFLOWS } from '../helpers/canonical-project.js';
import { compactWorkGcCard, seedCancelledGcChild } from '../helpers/work-gc-compaction.js';
import { createResolvedConfigAuthority } from '../../src/config/index.js';
import { createTestConfigAuthority } from '../helpers/project-config.js';
import { acquireRuntimeLifecycleLock, readRuntimeLockStatus, releaseRuntimeLifecycleLock } from '../../src/runtime/lock.js';
import { appendCardExecutions } from '../../src/persistence/card-execution-log.js';
import { cardExecutionFile, runtimeProcessLockFile, globalAgentConversationVersionIndexFile, globalAgentConversationVersionFile, projectIdentityFile, cardRecordHeadFile } from '../../src/persistence/layout.js';
import { appendConversationBatch, readCurrentConversationSegment } from '../../src/persistence/conversation-file.js';
import { buildGlobalAgentIngressRows } from '../../src/runtime/actors/conversation-session.js';
import { OPERATIONAL_RESULT_POLICY_TEMPLATE } from '../../src/tools/invocation.js';
import { toolRowPolicies } from '../helpers/row-policy-fixtures.js';
import { appendStartupPendingCall } from '../helpers/startup-session-fixtures.js';
import { publicNativeCli, nativeOptions, fixtureGit } from '../helpers/public-native-project.js';
import { nativeGcBefore, seedNativeGcPair, verifyNativeGcAges, nativeGcSnapshot } from '../helpers/native-gc-retention.js';
import { WorkGcResponseSchema } from '../../src/contracts/work-gc.js';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function fixture(cancelProject = true) {
  const root = mkdtempSync(join(tmpdir(), 'gc-offline-')); roots.push(root);
  initProjectTree(root);
  compactWorkGcCard(root, TEST_WORKFLOWS);
  if (cancelProject) new CardService(root).setStatus('project', 'cancelled');
  createTestConfigAuthority(root, { relativePath: '.saivage/saivage.yaml' });
  return root;
}
function work(root: string, path: string, content = 'fixture') {
  const full = join(root, '.saivage/work', path); mkdirSync(dirname(full), { recursive: true }); writeFileSync(full, content); utimesSync(full, 1, 1); return full;
}
function cliCommand(entry: string, ...args: string[]) {
  return [process.execPath, '--import', resolve('node_modules/tsx/dist/loader.mjs'), resolve(entry), ...args];
}
async function cli(root: string, options: {
  separate?: boolean; full?: boolean; delete?: boolean; dryRun?: boolean; listFiles?: boolean;
  before?: string; minFileBytes?: number; targetBytes?: number; phrase?: string; eof?: boolean;
  fault?: 'release' | 'late-stderr'; beforeAck?: () => void; onLock?: (pid: number) => void;
} = {}) {
  const entry = resolve(options.fault ? 'tests/fixtures/offline-gc-child.ts' : 'src/cli.ts');
  const stdoutPath = options.full ? '/dev/full' : join(root, 'gc-stdout.txt');
  const args = [options.fault ?? 'gc-work', ...(options.delete ? ['--delete'] : []),
    ...(options.dryRun ? ['--dry-run'] : []), ...(options.listFiles ? ['--list-files'] : []),
    ...(options.before ? ['--before', options.before] : []),
    ...(options.minFileBytes === undefined ? [] : ['--min-file-bytes', String(options.minFileBytes)]),
    ...(options.targetBytes === undefined ? [] : ['--target-bytes', String(options.targetBytes)])];
  const command = cliCommand(entry, ...args).map(s => `'${s.replaceAll("'", "'\\''")}'`).join(' ') +
    (options.separate || options.full ? ` > '${stdoutPath}'` : '');
  const child = spawn('script', ['-qefc', command, '/dev/null'], { cwd: root, env: { ...process.env, NODE_ENV: 'test' }, stdio: ['pipe', 'pipe', 'pipe'] });
  let output = '', sent = false, lockObserved = false, lockPresentAtResponse: boolean | null = null;
  const watchdog = setTimeout(() => child.kill('SIGKILL'), 20_000);
  const observe = setInterval(() => {
    if (!options.onLock || lockObserved || !existsSync(runtimeProcessLockFile(root))) return;
    const status = readRuntimeLockStatus(root);
    if (status.kind !== 'live') return;
    lockObserved = true;
    expect(status.record.lock_state).toBe('bound'); expect(status.record.control_endpoint).toBeNull();
    options.onLock(status.record.pid);
  }, 1);
  child.stdout.on('data', (chunk: Buffer) => {
    output += chunk.toString();
    if (lockPresentAtResponse === null && /(?:^|\n)\{"mode":/.test(output))
      lockPresentAtResponse = existsSync(runtimeProcessLockFile(root));
    if (!sent && output.includes('to confirm:')) { sent = true; options.beforeAck?.(); child.stdin.write(options.eof ? '\u0004' : `${options.phrase ?? `GC OFFLINE QUIESCENT ${root}`}\n`); }
  });
  child.stderr.on('data', (chunk: Buffer) => { output += chunk.toString(); });
  try {
    const code = await new Promise<number | null>((done, reject) => { child.once('error', reject); child.once('close', done); });
    const stdout = options.full ? '' : options.separate ? readFileSync(stdoutPath, 'utf8') : output;
    const row = (options.listFiles ? output : stdout).split(/\r?\n/).find(line => line.startsWith('{"mode":'));
    return { code, output, stdout, response: row ? JSON.parse(row) : null, lockObserved, lockPresentAtResponse };
  } finally { clearInterval(observe); clearTimeout(watchdog); }
}

it('real offline preview and fresh delete preserve running/unmatched/native selections without replay', async () => {
  const root = fixture(false), cards = new CardService(root);
  const child = seedCancelledGcChild(cards);
  cards.setStatus('project', 'running');
  const input = randomUUID(), session = 'agent:analyst:global' as const;
  appendConversationBatch({ projectRoot: root }, buildGlobalAgentIngressRows(session, input, 'interrupted', { kind: 'unavailable', reason: 'not_recorded' }));
  appendStartupPendingCall(root, session, input);
  const segment = readCurrentConversationSegment(root, session)!;
  const invocation = randomUUID(), processId = 'proc-0123456789ab';
  const indexRelative = `.saivage/work/cards/project/tmp/native-git-${invocation}/index`;
  const index = work(root, indexRelative.slice('.saivage/work/'.length));
  const captures = ['stdout', 'stderr'].map(s => work(root, `cards/project/processes/${processId}/${s}.log`));
  appendCardExecutions(root, 'project', [
    { row_id: randomUUID(), invocation_id: invocation, card_id: 'project', timestamp: '2026-10-27T00:00:00.000Z', kind: 'native_started', step: 'captureRebase', binding: { origin: 'activation', activation_id: randomUUID(), parent_card_id: null, node: { node_id: 'git-rebase-correction', ordinal: 1 } }, artifact_paths: [indexRelative] },
    { row_id: randomUUID(), invocation_id: invocation, card_id: 'project', timestamp: '2026-10-27T00:00:00.000Z', kind: 'native_process_started', process_id: processId, allowed_exit_codes: [0], files: (['stdout', 'stderr'] as const).map(stream => ({ kind: 'capture', stream, path: `.saivage/work/cards/project/processes/${processId}/${stream}.log` })) },
  ]);
  const garbage = work(root, `cards/${child}/tmp/unselected`);
  const global = work(root, 'tmp/stash/global');
  utimesSync(garbage, 2, 2);
  const escaped = work(root, `cards/${child}/tmp/with space\\line\n\r\u001b\u007f\u0085\u202e\u2028\u2029`, 'second fixture');
  const small = work(root, `cards/${child}/tmp/small`, '123456');
  const selected = [index, ...captures, cardExecutionFile(root, 'project'), join(root, '.saivage/cards/project/card-head.json'), globalAgentConversationVersionIndexFile(root, 'analyst')].map(path => [path, readFileSync(path)] as const);
  const preview = await cli(root, { separate: true, minFileBytes: 7 });
  expect(preview).toMatchObject({ code: 0, response: { disposition: 'completed', restoration: 'not_resumed',
    result: { observed_count: 7, observed_logical_bytes: 55, would_delete_count: 2, would_delete_logical_bytes: 21,
      retained: { protected: 4, below_min_file_bytes: 1 }, expected_accounted_logical_bytes_remaining: 34 } } });
  expect(existsSync(runtimeProcessLockFile(root))).toBe(false); expect(existsSync(garbage)).toBe(true);
  const listed = await cli(root, {
    separate: true, listFiles: true, dryRun: true, minFileBytes: 7,
    before: '2026-10-24T00:00:20.000Z', targetBytes: 0,
  });
  expect(listed).toMatchObject({
    code: 0, lockPresentAtResponse: false,
    response: { disposition: 'completed', result: {
      would_delete_count: 2, would_delete_logical_bytes: 21, deleted_count: 0, deleted_logical_bytes: 0,
      retained: { protected: 4, below_min_file_bytes: 1 }, accounted_target_shortfall: 34,
    } },
  });
  expect(WorkGcResponseSchema.parse(listed.response).mode).toBe('dry_run');
  expect(listed.stdout).toBe(
    `cards/${child}/tmp/with space\\\\line\\u{a}\\u{d}\\u{1b}\\u{7f}\\u{85}\\u{202e}\\u{2028}\\u{2029}\n` +
    `cards/${child}/tmp/unselected\n`,
  );
  expect(listed.output).toContain('to confirm:');
  expect(listed.output).toContain('GC selection elapsed_ms=');
  expect(listed.output).not.toContain(`cards/${child}/tmp/unselected`);
  expect(existsSync(runtimeProcessLockFile(root))).toBe(false);
  expect(readFileSync(escaped, 'utf8')).toBe('second fixture');
  for (const path of [garbage, index, ...captures]) expect(readFileSync(path, 'utf8')).toBe('fixture');
  expect(readFileSync(small, 'utf8')).toBe('123456');
  const feed = join(root, '.saivage/agents/project-notices.jsonl');
  expect(existsSync(feed)).toBe(false);
  const deletion = await cli(root, { delete: true, separate: true, minFileBytes: 7 });
  expect(deletion).toMatchObject({ code: 0, response: { disposition: 'completed', restoration: 'not_resumed',
    result: { deleted_count: 2, deleted_logical_bytes: 21, deletion_notices: 'published', retained: { protected: 4, below_min_file_bytes: 1 },
      expected_accounted_logical_bytes_remaining: 34 } } });
  expect(JSON.parse(readFileSync(feed, 'utf8')).rows).toMatchObject([
    { kind: 'work_deleted', card_id: child, deleted_count: 2, deleted_logical_bytes: 21,
      examples: ['tmp/unselected'], omitted_count: 1 },
  ]);
  expect(deletion.stdout).not.toContain('unselected');
  expect(readFileSync(global, 'utf8')).toBe('fixture');
  expect(existsSync(garbage)).toBe(false);
  expect(existsSync(escaped)).toBe(false);
  expect(readFileSync(small, 'utf8')).toBe('123456');
  expect(existsSync(runtimeProcessLockFile(root))).toBe(false);
  for (const result of [preview, deletion]) {
    expect(result.stdout.trim().split('\n')).toHaveLength(1);
    expect(JSON.parse(result.stdout)).toEqual(result.response);
    expect(WorkGcResponseSchema.parse(result.response).result!.first_global_protection).toBeNull();
    expect(result.output).toContain('first_global_protection=null');
    expect(result.output).toContain('GC inventory elapsed_ms=');
    expect(result.output).toContain('GC retention_marking elapsed_ms=');
    expect(result.output).toContain('GC selection elapsed_ms=');
    expect(result.output).not.toContain('"disposition"');
    expect(result.output).toContain('Delete is irreversible');
  }
  for (const [path, bytes] of selected) expect(readFileSync(path)).toEqual(bytes);
  expect(readCurrentConversationSegment(root, session)).toEqual(segment);
}, 45_000);

it('ignores a global unscoped glob, then counts newer entries in an explicit card scope', async () => {
  const root = fixture(), before = '2026-10-24T00:00:20.000Z';
  const old = work(root, 'cards/project/tmp/gc08-old.bin', 'OLD');
  const fresh = work(root, 'cards/project/tmp/gc08-new.bin', 'FRESH');
  const control = work(root, 'cards/project/tmp/control', 'DROP');
  const early = new Date('2026-10-24T00:00:10.000Z');
  const late = new Date('2026-10-24T00:00:30.000Z');
  for (const path of [old, control]) utimesSync(path, early, early);
  utimesSync(fresh, late, late);
  const expectBytes = (controlExists: boolean) => {
    expect(readFileSync(old, 'utf8')).toBe('OLD');
    expect(readFileSync(fresh, 'utf8')).toBe('FRESH');
    if (controlExists) expect(readFileSync(control, 'utf8')).toBe('DROP');
    else expect(existsSync(control)).toBe(false);
  };
  const completed = (run: Awaited<ReturnType<typeof cli>>) => {
    expect(run).toMatchObject({ code: 0, lockPresentAtResponse: false });
    expect(run.output).toContain('to confirm:');
    expect(existsSync(runtimeProcessLockFile(root))).toBe(false);
    const response = WorkGcResponseSchema.parse(run.response);
    expect(response).toMatchObject({ disposition: 'completed', reason: 'completed', restoration: 'not_resumed', failure: null });
    expect(response.result).toMatchObject({ observed_count: 3, observed_logical_bytes: 12, first_global_protection: null });
    return response.result!;
  };
  const unscoped = {
    mode: 'dry_run', retained: { recent: 1, protected: 0, stale: 0, opaque: 0, target: 0 },
    would_delete_count: 2, would_delete_logical_bytes: 7, deleted_count: 0, deleted_logical_bytes: 0,
    expected_accounted_logical_bytes_remaining: 5,
  };
  expect(completed(await cli(root, { before }))).toMatchObject(unscoped);
  expectBytes(true);

  appendConversationBatch({ projectRoot: root }, buildGlobalAgentIngressRows(
    'agent:analyst:global', randomUUID(), '{"pattern":"project:///**/gc08-*.bin"}',
    { kind: 'unavailable', reason: 'not_recorded' },
  ));
  expect(completed(await cli(root, { before }))).toMatchObject(unscoped);
  appendConversationBatch({ projectRoot: root }, buildGlobalAgentIngressRows(
    'agent:analyst:global', randomUUID(), '{"pattern":"./.saivage/work/cards/project/tmp/gc08-*.bin"}',
    { kind: 'unavailable', reason: 'not_recorded' },
  ));
  const retained = { protected: 2, recent: 0, stale: 0, opaque: 0, target: 0 };
  expect(completed(await cli(root, { before }))).toMatchObject({
    mode: 'dry_run', retained, expected_accounted_logical_bytes_remaining: 8,
    would_delete_count: 1, would_delete_logical_bytes: 4, deleted_count: 0, deleted_logical_bytes: 0,
  });
  expectBytes(true);
  expect(completed(await cli(root, { before, delete: true }))).toMatchObject({
    mode: 'delete', retained, expected_accounted_logical_bytes_remaining: 8,
    would_delete_count: 0, would_delete_logical_bytes: 0, deleted_count: 1, deleted_logical_bytes: 4,
  });
  expectBytes(false);
}, 45_000);

it('offline interrupted publication reports confirmed effects after lock release without truncation', async () => {
  const root = fixture(), feed = join(root, '.saivage/agents/project-notices.jsonl');
  const file = work(root, 'cards/project/tmp/scratch', '');
  writeFileSync(feed, '{private-incomplete');
  const result = await cli(root, { delete: true });
  expect(result).toMatchObject({ code: 1, lockPresentAtResponse: false });
  expect(WorkGcResponseSchema.parse(result.response)).toMatchObject({
    disposition: 'interrupted', reason: 'collection_failed', restoration: 'not_resumed',
    result: { deleted_count: 1, deleted_logical_bytes: 0, deletion_notices: 'failed' },
  });
  expect(result.output).not.toContain('private-incomplete');
  expect(existsSync(file)).toBe(false);
  expect(readFileSync(feed, 'utf8')).toBe('{private-incomplete');
  expect(existsSync(runtimeProcessLockFile(root))).toBe(false);
}, 30_000);

it('offline listing and fresh delete keep the valid half of a mixed Webfetch receipt', async () => {
  const root = fixture(), session = 'agent:analyst:global', input = randomUUID();
  const kept = work(root, 'cards/project/public/receipt-only', 'KEEP');
  const control = work(root, 'cards/project/public/%ZZ', 'DROP');
  const content = JSON.stringify({ success: true, data: {
    saved_as: 'cardwork:///project/public/%ZZ',
    write: { kind: 'workspace_file', data: {
      destination_kind: 'cardwork_url', target: 'cardwork:///project/public/receipt-only',
    } },
  } });
  const policy = toolRowPolicies({ content, template: OPERATIONAL_RESULT_POLICY_TEMPLATE });
  const common = { session_id: session, tool: 'webfetch', tool_call_id: 'save',
    round_id: `r-assistant-${input.replaceAll('-', '')}`, message_index: 1, block_index: 0,
    timestamp: '2026-10-24T00:00:00.000Z' } as const;
  appendConversationBatch({ projectRoot: root }, [
    ...buildGlobalAgentIngressRows(session, input, 'Fixture request', { kind: 'unavailable', reason: 'not_recorded' }),
    { ...common, id: `${input}:tool-call:save`, role: 'assistant', kind: 'tool_call', context_policy: policy.call,
      content: JSON.stringify({ role: 'assistant', tool_calls: [
        { id: 'save', type: 'function', function: { name: 'webfetch', arguments: '{}' } },
      ] }) },
    { ...common, id: `${input}:tool-result:save`, role: 'tool', kind: 'tool_result', context_policy: policy.result, content },
  ]);
  const segment = readCurrentConversationSegment(root, session)!;
  const selected = [globalAgentConversationVersionIndexFile(root, 'analyst'),
    globalAgentConversationVersionFile(root, 'analyst', segment.entry.filename)].map(path => [path, readFileSync(path)] as const);
  for (const deleting of [false, true]) {
    const run = await cli(root, deleting ? { delete: true } : { separate: true, dryRun: true, listFiles: true });
    expect(run).toMatchObject({ code: 0, lockPresentAtResponse: false });
    expect(existsSync(runtimeProcessLockFile(root))).toBe(false);
    expect(WorkGcResponseSchema.parse(run.response)).toMatchObject({
      mode: deleting ? 'delete' : 'dry_run', disposition: 'completed', failure: null,
      result: { observed_count: 2, first_global_protection: null, retained: { protected: 1 },
        would_delete_count: deleting ? 0 : 1, deleted_count: deleting ? 1 : 0 },
    });
    if (!deleting) expect(run.stdout).toBe('cards/project/public/%ZZ\n');
    expect(existsSync(control)).toBe(!deleting);
    expect(readFileSync(kept, 'utf8')).toBe('KEEP');
    for (const [path, bytes] of selected) expect(readFileSync(path)).toEqual(bytes);
  }
}, 45_000);

it('offline required reference refusal is safe and terminal after lifecycle release', async () => {
  const root = fixture(), sentinel = 'PRIVATE-offline-global-source';
  const candidate = work(root, `cards/project/tmp/${sentinel}`);
  const alias = join(root, sentinel);
  symlinkSync(join(root, 'missing-alias-target'), alias);
  appendCardExecutions(root, 'project', [{ kind: 'invocation_started', row_id: randomUUID(), invocation_id: randomUUID(),
    card_id: 'project', timestamp: '2026-10-24T00:00:00.000Z', operation: 'shell.run', contract_version: 1,
    provider: { kind: 'builtin', name: 'shell' }, binding: { kind: 'node', activation_id: randomUUID(), node_id: 'run', ordinal: 0 },
    output_source: 'command-stdout', artifact_paths: [sentinel], input: [], config: [],
    shell: { script: 'echo fixture', cwd: root, argv: [], env: {} } }]);
  for (const options of [{}, { delete: true }, { separate: true, listFiles: true }]) {
    const result = await cli(root, options);
    expect(result).toMatchObject({ code: 1, lockPresentAtResponse: false });
    if (options.listFiles) expect(result.stdout).toBe('');
    expect(WorkGcResponseSchema.parse(result.response)).toMatchObject({
      disposition: 'refused', reason: 'reference_scope_unresolved', restoration: 'not_resumed', result: null,
    });
    expect(result.output).not.toContain(sentinel);
    expect(result.output).not.toContain('GC selection');
    expect(existsSync(candidate)).toBe(true);
    expect(existsSync(runtimeProcessLockFile(root))).toBe(false);
  }
}, 30_000);

it.each(['SIGINT', 'SIGTERM'] as const)('holds bound exclusion across inventory yields; %s cancellation settles before release', async signal => {
  const root = fixture(); for (let n = 0; n < 4000; n++) work(root, `cards/project/tmp/item-${n}`);
  const result = await cli(root, { onLock(pid) {
    expect(() => acquireRuntimeLifecycleLock({ projectRoot: root, mode: 'bound' })).toThrow('live PID');
    process.kill(pid, signal);
  } });
  expect(result.lockObserved).toBe(true);
  expect(result.lockPresentAtResponse).toBe(false);
  expect(result).toMatchObject({ code: 1, response: { reason: 'cancelled', restoration: 'not_resumed' } });
  expect(existsSync(runtimeProcessLockFile(root))).toBe(false);
  expect(existsSync(join(root, '.saivage/work/cards/project/tmp/item-3999'))).toBe(true);
}, 30_000);

it('a second real CLI owner cannot initialize under bound null-endpoint exclusion', () => {
  const root = fixture(), lock = acquireRuntimeLifecycleLock({ projectRoot: root, mode: 'bound' });
  try {
    const second = spawnSync(process.execPath, ['--import', resolve('node_modules/tsx/dist/loader.mjs'), resolve('src/cli.ts'), 'init'], { cwd: root, encoding: 'utf8', timeout: 10_000 });
    expect(second.status).toBe(1); expect(second.stderr).toContain('live PID');
    expect(readRuntimeLockStatus(root).kind).toBe('live');
  } finally { releaseRuntimeLifecycleLock(lock); }
}, 15_000);

it('losing acquisition after acknowledgement refuses without reroute, takeover or release of the winner', async () => {
  const root = fixture(); let winner: ReturnType<typeof acquireRuntimeLifecycleLock> | undefined;
  try {
    const result = await cli(root, { beforeAck() { winner = acquireRuntimeLifecycleLock({ projectRoot: root, mode: 'bound' }); } });
    expect(result.code).toBe(1); expect(result.response).toBeNull(); expect(result.output).toContain('live PID');
    expect(readRuntimeLockStatus(root).kind).toBe('live');
  } finally { if (winner) releaseRuntimeLifecycleLock(winner); }
}, 30_000);

it('offline native GC collects historical-only captures but preserves current references, source and canonical history', async () => {
  const root = mkdtempSync(join(tmpdir(), 'gc-offline-native-')); roots.push(root);
  fixtureGit(root, 'init', '-b', 'main'); writeFileSync(join(root, '.gitignore'), '.saivage/\n'); writeFileSync(join(root, 'source.txt'), 'delivery\n');
  fixtureGit(root, 'add', '--all'); fixtureGit(root, 'commit', '-m', 'Fixture delivery');
  expect(publicNativeCli(root, 'init', ...nativeOptions).status).toBe(0);
  const pair = seedNativeGcPair(root), logicalBytes = await verifyNativeGcAges(root, pair);
  const { workflows } = createResolvedConfigAuthority({ path: join(root, '.saivage/saivage.yaml'),
    projectRoot: root, interpolationEnvironment: process.env }).loadEffective();
  new CardService(root, undefined, undefined, workflows).setStatus('project', 'cancelled');
  const before = nativeGcSnapshot(root, pair);
  const collectible = [pair.historical, pair.scratch].map(path => [path, readFileSync(path)] as const);
  const preview = await cli(root, { before: nativeGcBefore });
  expect(preview).toMatchObject({ code: 0, response: { disposition: 'completed', restoration: 'not_resumed', result: { would_delete_count: 2, would_delete_logical_bytes: logicalBytes, deleted_count: 0 } } });
  expect(nativeGcSnapshot(root, pair)).toEqual(before);
  for (const [path, bytes] of collectible) expect(readFileSync(path)).toEqual(bytes);
  expect(existsSync(runtimeProcessLockFile(root))).toBe(false);
  const result = await cli(root, { delete: true, before: nativeGcBefore });
  expect(result).toMatchObject({ code: 0, response: { disposition: 'completed', restoration: 'not_resumed', result: { deleted_count: 2, deleted_logical_bytes: logicalBytes } } });
  for (const [path] of collectible) expect(existsSync(path)).toBe(false);
  expect(nativeGcSnapshot(root, pair)).toEqual(before);
  expect(existsSync(runtimeProcessLockFile(root))).toBe(false);
}, 45_000);

it('refuses wrong acknowledgement before publishing a lock or reading malformed config', async () => {
  const root = fixture(); writeFileSync(join(root, '.saivage/saivage.yaml'), 'malformed: [');
  const result = await cli(root, { phrase: 'unknown writers', minFileBytes: Number.MAX_SAFE_INTEGER });
  expect(result.code).toBe(1); expect(result.output).toContain('acknowledgement refused'); expect(existsSync(runtimeProcessLockFile(root))).toBe(false);
}, 30_000);

it('EOF and noninteractive input refuse without acquiring exclusion', async () => {
  const root = fixture();
  const eof = await cli(root, { eof: true });
  expect(eof.code).toBe(1); expect(eof.response).toBeNull(); expect(existsSync(runtimeProcessLockFile(root))).toBe(false);
  const unattended = spawnSync(process.execPath, ['--import', resolve('node_modules/tsx/dist/loader.mjs'), resolve('src/cli.ts'), 'gc-work'], { cwd: root, encoding: 'utf8', input: `GC OFFLINE QUIESCENT ${root}\n`, timeout: 10_000 });
  expect(unattended.status).toBe(1); expect(unattended.stderr).toContain('interactive'); expect(existsSync(runtimeProcessLockFile(root))).toBe(false);
}, 30_000);

it.each(['identity', 'bootstrap', 'malformed', 'torn'] as const)('offline %s failure remains strict without repair or initialization', async (fault) => {
  const root = fixture();
  let path: string;
  if (fault === 'identity') { path = projectIdentityFile(root); unlinkSync(path); }
  else if (fault === 'bootstrap') { path = cardRecordHeadFile(root, 'project', { filename: 'brief.md' }); unlinkSync(path); }
  else {
    appendConversationBatch({ projectRoot: root }, buildGlobalAgentIngressRows('agent:analyst:global', randomUUID(), 'fixture', { kind: 'unavailable', reason: 'not_recorded' }));
    const segment = readCurrentConversationSegment(root, 'agent:analyst:global')!;
    path = globalAgentConversationVersionFile(root, 'analyst', segment.entry.filename);
    writeFileSync(path, fault === 'torn' ? '{"torn":' : '{"malformed":true}\n');
  }
  work(root, 'cards/project/tmp/required-selection-control');
  const bytes = existsSync(path) ? readFileSync(path) : null;
  const result = await cli(root);
  expect(result.code).toBe(1); expect(existsSync(runtimeProcessLockFile(root))).toBe(false);
  if (bytes) expect(readFileSync(path)).toEqual(bytes); else expect(existsSync(path)).toBe(false);
}, 30_000);

it('strict missing selected index fails without initialization or recovery and releases exclusion', async () => {
  const root = fixture(), path = globalAgentConversationVersionIndexFile(root, 'analyst'); unlinkSync(path);
  work(root, 'cards/project/tmp/required-index-control');
  const result = await cli(root);
  expect(result.code).toBe(1);
  expect(result.response).toEqual({ mode: 'dry_run', disposition: 'refused', reason: 'collection_failed',
    restoration: 'not_resumed', failure: { code: 'unknown', syscall: null }, result: null });
  expect(JSON.stringify(result.response)).not.toContain(root);
  expect(existsSync(path)).toBe(false); expect(existsSync(runtimeProcessLockFile(root))).toBe(false);
}, 30_000);

it('missing required selected segment reports only safe ENOENT metadata after lock release', async () => {
  const root = fixture();
  appendConversationBatch({ projectRoot: root }, buildGlobalAgentIngressRows('agent:analyst:global',
    randomUUID(), 'fixture', { kind: 'unavailable', reason: 'not_recorded' }));
  const selected = readCurrentConversationSegment(root, 'agent:analyst:global')!;
  const path = globalAgentConversationVersionFile(root, 'analyst', selected.entry.filename);
  unlinkSync(path);
  work(root, 'cards/project/tmp/required-segment-control');
  const result = await cli(root);
  expect(result.code).toBe(1);
  expect(result.response).toEqual({ mode: 'dry_run', disposition: 'refused', reason: 'collection_failed',
    restoration: 'not_resumed', failure: { code: 'ENOENT', syscall: 'open' }, result: null });
  expect(JSON.stringify(result.response)).not.toContain(root);
  expect(result.lockPresentAtResponse).toBe(false);
  expect(existsSync(path)).toBe(false);
  expect(existsSync(runtimeProcessLockFile(root))).toBe(false);
}, 30_000);

it.each([false, true])('real offline child release uncertainty exits without delivery or prompt cleanup (list=%s)', async listFiles => {
  const root = fixture(); work(root, 'cards/project/tmp/unselected');
  const result = await cli(root, { fault: 'release', separate: true, listFiles });
  expect(result.code).toBe(1); expect(result.response).toBeNull();
  expect(result.stdout).toBe('RELEASE_UNCERTAIN\n');
  expect(result.output).toContain('Fatal: PublicationOutcomeUnknownError');
  expect(result.output).not.toContain('{"mode":');
  expect(result.output).not.toContain('FORBIDDEN_'); expect(existsSync(runtimeProcessLockFile(root))).toBe(true);
}, 30_000);

it('successful empty list has empty stdout and a completed stderr response', async () => {
  const root = fixture();
  const result = await cli(root, { separate: true, listFiles: true });
  expect(result).toMatchObject({
    code: 0, stdout: '', lockPresentAtResponse: false,
    response: { mode: 'dry_run', disposition: 'completed', result: { would_delete_count: 0 } },
  });
  expect(existsSync(runtimeProcessLockFile(root))).toBe(false);
}, 30_000);

it('failed stdout delivery to /dev/full reports an incomplete list only after release', async () => {
  const root = fixture();
  const candidate = work(root, 'cards/project/tmp/not-delivered');
  const result = await cli(root, { full: true, listFiles: true });
  expect(result).toMatchObject({ code: 1, response: null });
  expect(result.output).toContain('Incomplete GC file list: stdout write failed.');
  expect(result.output).not.toContain('{"mode":');
  expect(existsSync(runtimeProcessLockFile(root))).toBe(false);
  expect(readFileSync(candidate, 'utf8')).toBe('fixture');
}, 30_000);

it('foreground keyboard Ctrl-C terminates list delivery before a blocked stdout pipe is drained', () => {
  const root = fixture();
  const page = spawnSync('getconf', ['PAGESIZE'], { encoding: 'utf8', timeout: 5_000 });
  expect(page.status).toBe(0);
  const capacity = Number(page.stdout.trim());
  // Each escaped line fills a page. Reading only the first line frees a whole
  // pipe buffer; later lines can then fill it again without any partial reads.
  const lines = Array.from({ length: 12 }, (_, index) => {
    const prefix = `cards/project/tmp/item-${String(index).padStart(2, '0')}/`;
    let remaining = capacity - prefix.length - 1;
    let name = prefix, expected = prefix;
    while (remaining > 1000) {
      name += '\n'.repeat(190) + '/';
      expected += '\\u{a}'.repeat(190) + '/';
      remaining -= 951;
    }
    name += '\n'.repeat(Math.floor(remaining / 5)) + 'x'.repeat(remaining % 5);
    expected += '\\u{a}'.repeat(Math.floor(remaining / 5)) + 'x'.repeat(remaining % 5);
    work(root, name);
    return expected + '\n';
  });
  const expected = lines.join('');
  const expectedPath = join(root, 'expected-list.txt');
  writeFileSync(expectedPath, expected);
  const run = spawnSync('python3', [
    resolve('tests/fixtures/offline-gc-blocked-pipe.py'), runtimeProcessLockFile(root), expectedPath,
    ...cliCommand('src/cli.ts', 'gc-work', '--list-files'),
  ], { cwd: root, env: { ...process.env, NODE_ENV: 'test' }, encoding: 'utf8', timeout: 25_000 });
  expect(run.error).toBeUndefined();
  expect({ status: run.status, harnessError: run.status === 0 ? '' : run.stderr }).toEqual({ status: 0, harnessError: '' });
  expect(run.stdout.startsWith(lines[0]!)).toBe(true);
  expect(run.stdout.length).toBeLessThan(expected.length);
  expect(expected.startsWith(run.stdout)).toBe(true);
  expect(run.stderr).not.toContain('{"mode":');
  expect(run.stdout).not.toContain('{"mode":');
  expect(existsSync(runtimeProcessLockFile(root))).toBe(false);
}, 35_000);

it('a late advisory stderr error during stdout delivery does not stop a completed list', async () => {
  const root = fixture();
  work(root, 'cards/project/tmp/first');
  work(root, 'cards/project/tmp/second');
  const result = await cli(root, { separate: true, listFiles: true, fault: 'late-stderr' });
  expect(result.output).toContain('LATE_STDERR_ERROR_EMITTED');
  expect(result.code).toBe(0);
  expect(result.stdout).toBe('cards/project/tmp/first\ncards/project/tmp/second\n');
  expect(existsSync(runtimeProcessLockFile(root))).toBe(false);
}, 30_000);
