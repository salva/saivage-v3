import { installTypedPrompts } from '../helpers/system-template-config.js';
import { afterEach, expect, it, jest } from '@jest/globals';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { PassThrough } from 'node:stream';
import { stringify } from 'yaml';
import { CardService, initProjectTree, TEST_WORKFLOWS } from '../helpers/canonical-project.js';
import { TEST_SAIVAGE_CONFIG } from '../helpers/test-saivage-config.js';
import {
  cardHeadFile,
  cardPreviousHeadFile,
  cardRecordHeadFile,
  cardRecordPreviousHeadFile,
  cardAcceptedRecordFile,
  cardHistoryRoot,
  cardHistoryFile,
  cardMailboxRoot,
  cardRecordsRoot,
  cardConversationsRoot,
  runtimeProcessLockFile,
  cardConversationVersionIndexFile,
  cardConversationVersionFile,
  conversationPreviousIndexFile,
  globalAgentConversationVersionIndexFile,
  appLogFile,
} from '../../src/persistence/layout.js';
import { initializeAndValidateCurrentGeneratedState } from '../../src/persistence/current-generated-graph.js';
import { cardHeadSchema, validateInitialCard } from '../../src/persistence/canonical-card-artifacts.js';
import { recordHeadSchema } from '../../src/persistence/canonical-record-artifacts.js';
import { inspectCardSelection } from '../../src/persistence/card-files.js';
import { inspectAuthoredRecordSelection } from '../../src/persistence/authored-record-files.js';
import { appendAppLogEntry } from '../../src/persistence/app-log.js';
import {
  appendConversationBatch,
  restartConversation,
  readCurrentConversationSegment,
  readHistoricalConversationSegment,
} from '../../src/persistence/conversation-file.js';
import { TEXT_ROW_POLICY } from '../helpers/row-policy-fixtures.js';
import { publishThreeGenerationCompactedConversation } from '../helpers/compacted-conversation-fixture.js';
import {
  acquireRuntimeLifecycleLock,
  releaseRuntimeLifecycleLock,
} from '../../src/runtime/lock.js';

const question = jest.fn<(question: string) => Promise<string>>();
const close = jest.fn();
jest.unstable_mockModule('node:readline/promises', () => ({
  createInterface: () => ({ question, close }),
}));
const { run } = await import('../../src/cli.js');
const roots: string[] = [];
const originalCwd = process.cwd();
const stdin = Object.getOwnPropertyDescriptor(process, 'stdin')!;
afterEach(() => {
  process.chdir(originalCwd);
  Object.defineProperty(process, 'stdin', stdin);
  jest.restoreAllMocks();
  syncBuiltinESMExports();
  question.mockReset();
  close.mockReset();
  while (roots.length) fs.rmSync(roots.pop()!, { recursive: true, force: true });
});
function fixture() {
  const external = fs.mkdtempSync(join(tmpdir(), 'repair-cli-'));
  roots.push(external);
  const root = join(external, 'project');
  initProjectTree(root);
  installTypedPrompts(root);
  fs.writeFileSync(join(root, '.saivage', 'saivage.yaml'), stringify(TEST_SAIVAGE_CONFIG));
  const backup = join(external, 'backup');
  fs.mkdirSync(backup);
  const report = join(external, 'report.md');
  const input = new PassThrough();
  Object.assign(input, { isTTY: true });
  Object.defineProperty(process, 'stdin', { configurable: true, value: input });
  process.chdir(root);
  jest.spyOn(console, 'log').mockImplementation(() => {});
  const cards = new CardService(root);
  const child = cards.create({
    type: 'code',
    parent: 'project',
    title: 'first',
    bootstrap_content: 'brief',
    created_by: 'analyst', bootstrap_author: { kind: 'agent', agent: 'analyst' },
  });
  return {
    root,
    backup,
    report,
    cards,
    child,
    args: (target: string) => [
      'node',
      'saivage',
      'repair',
      '--target',
      target,
      '--backup',
      backup,
      '--report',
      report,
    ],
  };
}
it('allows absolute ordinary project source-side backup and fresh report paths', async () => {
  const f = fixture();
  const target = `card:${f.child.id}`;
  const backup = join(f.root, 'operator-backup');
  fs.mkdirSync(backup);
  const report = join(f.root, 'operator-repair-report.md');
  f.cards.editCard(f.child.id, { title: 'latest' });
  fs.unlinkSync(cardHeadFile(f.root, f.child.id));
  fs.writeFileSync(cardHeadFile(f.root, f.child.id), 'broken selector');
  question.mockImplementation(async (text) =>
    text.includes('BACKUP COMPLETE') ? `BACKUP COMPLETE ${target}` : `REPAIR ${target}`,
  );
  await run([
    'node',
    'saivage',
    'repair',
    '--target',
    target,
    '--backup',
    backup,
    '--report',
    report,
  ]);
  expect(f.cards.read(f.child.id)!.title).toBe('first');
  expect(fs.readFileSync(report, 'utf8')).toContain('Exact repaired owner validated');
  expect(fs.existsSync(runtimeProcessLockFile(f.root))).toBe(false);
});
it.each(['cards', 'agents', 'logs', 'work', 'repair-attic', 'locks'] as const)(
  'refuses exact/aliased generated %s backup and report destinations before inspection',
  async (name) => {
    const f = fixture();
    const target = `card:${f.child.id}`;
    const generated = join(f.root, '.saivage', name);
    fs.mkdirSync(generated, { recursive: true });
    const alias = join(f.root, 'source-side-alias');
    fs.symlinkSync(generated, alias, 'dir');
    const before = fs.readFileSync(cardHeadFile(f.root, f.child.id));
    for (const destination of [generated, alias])
      for (const role of ['backup', 'report']) {
        const backup = role === 'backup' ? destination : f.backup;
        const report = role === 'report' ? join(destination, 'fresh-report.md') : f.report;
        await expect(
          run([
            'node',
            'saivage',
            'repair',
            '--target',
            target,
            '--backup',
            backup,
            '--report',
            report,
          ]),
        ).rejects.toThrow('outside generated/lifecycle roots');
        expect(question).not.toHaveBeenCalled();
        expect(fs.existsSync(runtimeProcessLockFile(f.root))).toBe(false);
        expect(fs.existsSync(report)).toBe(false);
      }
    expect(fs.readFileSync(cardHeadFile(f.root, f.child.id))).toEqual(before);
  },
);
it('refuses a lexically generated destination even when its root resolves to ordinary source-side storage', async () => {
  const f = fixture();
  const target = `card:${f.child.id}`;
  const ordinary = join(f.root, 'ordinary-files');
  fs.mkdirSync(ordinary);
  fs.symlinkSync(ordinary, join(f.root, '.saivage', 'repair-attic'), 'dir');
  await expect(
    run([
      'node',
      'saivage',
      'repair',
      '--target',
      target,
      '--backup',
      join(f.root, '.saivage/repair-attic'),
      '--report',
      f.report,
    ]),
  ).rejects.toThrow('outside generated/lifecycle roots');
  expect(question).not.toHaveBeenCalled();
  expect(fs.existsSync(runtimeProcessLockFile(f.root))).toBe(false);
});
it('refuses a report inside the declared backup, including a resolved source-side alias', async () => {
  const f = fixture();
  const target = `card:${f.child.id}`;
  const alias = join(f.root, 'backup-alias');
  fs.symlinkSync(f.backup, alias, 'dir');
  for (const directory of [f.backup, alias])
    await expect(
      run([
        'node',
        'saivage',
        'repair',
        '--target',
        target,
        '--backup',
        f.backup,
        '--report',
        join(directory, 'fresh-report.md'),
      ]),
    ).rejects.toThrow('outside the declared backup');
  expect(question).not.toHaveBeenCalled();
  expect(fs.existsSync(runtimeProcessLockFile(f.root))).toBe(false);
});
it.each(['json', 'utf8'] as const)(
  'holds exclusive bound null ownership across acknowledgement/report/consent and restores a corrupt %s card selector without scans',
  async (encoding) => {
    const f = fixture();
    f.cards.editCard(f.child.id, { title: 'second' });
    const target = `card:${f.child.id}`;
    const path = cardHeadFile(f.root, f.child.id);
    const prev = cardPreviousHeadFile(f.root, f.child.id);
    const previous = JSON.parse(fs.readFileSync(prev, 'utf8'));
    fs.unlinkSync(path);
    const corrupt = encoding === 'json' ? Buffer.from('corrupt selector') : Buffer.from([0xff]);
    fs.writeFileSync(path, corrupt);
    question.mockImplementation(async (text) => {
      const owner = JSON.parse(fs.readFileSync(runtimeProcessLockFile(f.root), 'utf8'));
      expect(owner).toMatchObject({ lock_state: 'bound', control_endpoint: null });
      if (text.includes('BACKUP COMPLETE')) {
        expect(fs.existsSync(f.report)).toBe(false);
        return `BACKUP COMPLETE ${target}`;
      }
      expect(fs.readFileSync(f.report, 'utf8')).toContain('Proposed');
      expect(fs.readFileSync(path)).toEqual(corrupt);
      return `REPAIR ${target}`;
    });
    const scan = jest.spyOn(fs, 'readdirSync').mockImplementation(() => {
      throw new Error('scan forbidden');
    });
    syncBuiltinESMExports();
    await run(f.args(target));
    expect(scan).not.toHaveBeenCalled();
    expect(f.cards.read(f.child.id)?.title).toBe('first');
    expect(JSON.parse(fs.readFileSync(path, 'utf8')).head_id).not.toBe(previous.head_id);
    expect(fs.readFileSync(f.report, 'utf8')).toContain('Exact repaired owner validated');
    expect(fs.existsSync(runtimeProcessLockFile(f.root))).toBe(false);
  },
);
it.each(['backup', 'consent'] as const)(
  'refused %s leaves torn conversation and selector bytes unchanged',
  async (refusal) => {
    const f = fixture();
    const session = 'agent:planner:project';
    const target = `conversation:${session}`;
    appendConversationBatch({ projectRoot: f.root }, [
      {
        id: 'text',
        session_id: session,
        role: 'user',
        kind: 'text',
        content: 'hello',
        timestamp: '2026-10-04T00:00:00.000Z',
        context_policy: TEXT_ROW_POLICY,
        round_id: `r-user-${'0'.repeat(32)}`,
        message_index: 1,
        block_index: 0,
      },
    ]);
    const segment = readCurrentConversationSegment(f.root, session)!;
    const path = join(
      f.root,
      '.saivage',
      'cards',
      'project',
      'conversations',
      'planner',
      'versions',
      segment.entry.filename,
    );
    const indexPath = cardConversationVersionIndexFile(f.root, 'project', 'planner');
    fs.appendFileSync(path, 'torn');
    const body = fs.readFileSync(path);
    const index = fs.readFileSync(indexPath);
    question.mockImplementation(async (text) =>
      text.includes('BACKUP COMPLETE') && refusal !== 'backup' ? `BACKUP COMPLETE ${target}` : 'NO',
    );
    await expect(run(f.args(target))).rejects.toThrow('Repair stopped');
    expect(fs.readFileSync(path)).toEqual(body);
    expect(fs.readFileSync(indexPath)).toEqual(index);
    expect(fs.existsSync(f.report)).toBe(refusal === 'consent');
    expect(fs.existsSync(runtimeProcessLockFile(f.root))).toBe(false);
  },
);
it('tail-only consent reports then truncates without replacing the selector', async () => {
  const f = fixture();
  const session = 'agent:planner:project';
  const target = `conversation:${session}`;
  appendConversationBatch({ projectRoot: f.root }, [
    {
      id: 'text',
      session_id: session,
      role: 'user',
      kind: 'text',
      content: 'hello',
      timestamp: '2026-10-04T00:00:00.000Z',
      context_policy: TEXT_ROW_POLICY,
      round_id: `r-user-${'0'.repeat(32)}`,
      message_index: 1,
      block_index: 0,
    },
  ]);
  const segment = readCurrentConversationSegment(f.root, session)!;
  const path = join(
    f.root,
    '.saivage',
    'cards',
    'project',
    'conversations',
    'planner',
    'versions',
    segment.entry.filename,
  );
  const indexPath = cardConversationVersionIndexFile(f.root, 'project', 'planner');
  const index = fs.readFileSync(indexPath);
  const segmentBytes = fs.readFileSync(path);
  fs.appendFileSync(path, 'torn');
  question.mockImplementation(async (text) =>
    text.includes('BACKUP COMPLETE') ? `BACKUP COMPLETE ${target}` : `REPAIR ${target}`,
  );
  await run(f.args(target));
  expect(fs.readFileSync(path)).toEqual(segmentBytes);
  expect(fs.readFileSync(indexPath)).toEqual(index);
  expect(fs.readFileSync(f.report, 'utf8')).toContain('discard 4 unterminated suffix bytes');
});
it('rechecks inspected bytes after consent and refuses changed data', async () => {
  const f = fixture();
  f.cards.editCard(f.child.id, { title: 'second' });
  const target = `card:${f.child.id}`;
  const path = cardHeadFile(f.root, f.child.id);
  fs.unlinkSync(path);
  fs.writeFileSync(path, 'bad');
  question.mockImplementation(async (text) => {
    if (text.includes('BACKUP COMPLETE')) return `BACKUP COMPLETE ${target}`;
    fs.writeFileSync(path, 'changed');
    return `REPAIR ${target}`;
  });
  await expect(run(f.args(target))).rejects.toThrow('Repair stopped');
  expect(fs.readFileSync(path, 'utf8')).toBe('changed');
  expect(fs.readFileSync(f.report, 'utf8')).not.toContain('Completed:');
});
async function expectInspectionRefusal(
  f: ReturnType<typeof fixture>,
  target: string,
  paths: string[],
) {
  const before = paths.map((path) => fs.readFileSync(path));
  question.mockImplementation(async (text) =>
    text.includes('BACKUP COMPLETE') ? `BACKUP COMPLETE ${target}` : `REPAIR ${target}`,
  );
  await expect(run(f.args(target))).rejects.toThrow('Repair stopped without further effects.');
  expect(question.mock.calls).toEqual([[expect.stringContaining(`BACKUP COMPLETE ${target}`)]]);
  expect(fs.existsSync(f.report)).toBe(false);
  expect(fs.existsSync(join(f.root, '.saivage', 'repair-attic'))).toBe(false);
  expect(paths.map((path) => fs.readFileSync(path))).toEqual(before);
  expect(fs.existsSync(runtimeProcessLockFile(f.root))).toBe(false);
}
it('refuses a v2 card reference to the valid v1 body before proposing restoration', async () => {
  const f = fixture();
  const id = f.child.id;
  f.cards.editCard(id, { title: 'second' });
  const path = cardHeadFile(f.root, id);
  const prev = cardPreviousHeadFile(f.root, id);
  const previous = () => inspectCardSelection(f.root, id, fs.readFileSync(prev));
  const first = previous();
  expect(first.current.card).toMatchObject({ version_seq: 1, title: 'first' });
  const entryId = first.selection.ordinary.entry_id;
  const current = JSON.parse(fs.readFileSync(path, 'utf8'));
  current.ordinary.entry_id = entryId;
  expect(cardHeadSchema.parse(current).ordinary.version).toBe(2);
  fs.unlinkSync(path);
  fs.writeFileSync(path, JSON.stringify(current));
  const read = () => f.cards.read(id);
  const mismatch = `Card '${id}' history reference and document identity disagree.`;
  expect(read).toThrow(mismatch);

  await expectInspectionRefusal(f, `card:${id}`, [path, prev, cardHistoryFile(f.root, id, entryId)]);
  expect(previous().current.card).toMatchObject({ version_seq: 1, title: 'first' });
  expect(read).toThrow(mismatch);
});
it.each(['other record', 'wrong version'] as const)(
  'refuses a status reference to a valid acceptance with %s before proposing restoration',
  async (fault) => {
    const f = fixture();
    const id = f.child.id;
    const definition = {
      filename: 'status.md',
      format: 'markdown' as const,
      schema: 'work-status.v1',
      bootstrap: false,
      declared: true,
    };
    f.cards.acceptRecord(id, 'status.md', 'first', { kind: 'agent', agent: 'analyst' });
    f.cards.acceptRecord(id, 'status.md', 'second', { kind: 'agent', agent: 'analyst' });
    const path = cardRecordHeadFile(f.root, id, definition);
    const prev = cardRecordPreviousHeadFile(f.root, id, definition);
    const briefPath = cardRecordHeadFile(f.root, id, { filename: 'brief.md' });
    const previous = () =>
      inspectAuthoredRecordSelection(f.root, id, definition, fs.readFileSync(prev));
    const first = previous();
    expect(first.projection.accepted).toMatchObject({ source_version: 1, content: 'first' });
    const brief = recordHeadSchema.parse(JSON.parse(fs.readFileSync(briefPath, 'utf8')));
    const readBrief = () => f.cards.readRecordCurrent(id, 'brief.md');
    const originalBrief = readBrief();
    expect(originalBrief).toMatchObject({
      kind: 'found',
      value: {
        projection: {
          filename: 'brief.md',
          accepted: { source_entry_id: brief.accepted!.entry_id, content: 'brief' },
        },
      },
    });
    const current = JSON.parse(fs.readFileSync(path, 'utf8'));
    if (fault === 'other record') current.accepted = brief.accepted;
    else current.accepted.entry_id = first.head.accepted!.entry_id;
    expect(recordHeadSchema.parse(current)).toMatchObject({
      record_name: 'status.md',
      draft: null,
      accepted: { version: fault === 'other record' ? 1 : 2 },
    });
    fs.unlinkSync(path);
    fs.writeFileSync(path, JSON.stringify(current));
    const read = () => f.cards.readRecordCurrent(id, 'status.md');
    const mismatch =
      fault === 'other record'
        ? `Record '${id}/status.md' exact identity mismatch.`
        : 'Accepted record reference identity mismatch.';
    expect(read).toThrow(mismatch);

    await expectInspectionRefusal(f, `record:${id}/status.md`, [
      path,
      prev,
      briefPath,
      cardAcceptedRecordFile(f.root, id, first.head.accepted!.entry_id),
      cardAcceptedRecordFile(f.root, id, brief.accepted!.entry_id),
    ]);
    expect(previous().projection.accepted).toMatchObject({ source_version: 1, content: 'first' });
    expect(read).toThrow(mismatch);
    expect(readBrief()).toEqual(originalBrief);
  },
);
function expectRestorationReport(
  f: ReturnType<typeof fixture>,
  source: string | null,
  order: 'head' | 'body',
) {
  const lines = fs.readFileSync(f.report, 'utf8').split('\n');
  const proposed = lines.filter((line) => line.startsWith('Proposed '));
  const completed = lines.filter((line) => line.startsWith('Completed: '));
  const publish = expect.stringContaining('Fresh-publish previous');
  const move = source && expect.stringContaining(`Move exact corrupt canonical path ${relative(f.root, source)} to `);
  expect(proposed).toEqual(!source ? [publish] : order === 'head' ? [move, publish] : [publish, move]);
  expect(completed).toEqual(proposed.map((line) => line.replace(/^Proposed \d+:/, 'Completed:')));
  expect(lines).toContainEqual(expect.stringContaining('Exact repaired owner validated'));
  expect(fs.existsSync(join(f.root, '.saivage', 'repair-attic'))).toBe(source !== null);
  expect(fs.existsSync(runtimeProcessLockFile(f.root))).toBe(false);
}
it.each(['malformed', 'missing', 'changed'] as const)(
  'handles a distinct %s selected card body without moving the selector',
  async (fault) => {
    const f = fixture();
    const id = f.child.id;
    const target = `card:${id}`;
    f.cards.editCard(id, { title: 'second' });
    const path = cardHeadFile(f.root, id);
    const prev = cardPreviousHeadFile(f.root, id);
    const current = fs.readFileSync(path);
    const previous = fs.readFileSync(prev);
    const head = cardHeadSchema.parse(JSON.parse(current.toString()));
    const prior = cardHeadSchema.parse(JSON.parse(previous.toString()));
    const body = cardHistoryFile(f.root, id, head.ordinary.entry_id);
    if (fault === 'missing') fs.unlinkSync(body);
    else fs.writeFileSync(body, 'bad current body');
    question.mockImplementation(async (text) => {
      if (text.includes('BACKUP COMPLETE')) return `BACKUP COMPLETE ${target}`;
      if (fault === 'changed') fs.writeFileSync(body, 'changed at consent');
      return `REPAIR ${target}`;
    });
    if (fault === 'changed') {
      await expect(run(f.args(target))).rejects.toThrow('Repair stopped');
      expect(fs.readFileSync(body, 'utf8')).toBe('changed at consent');
      expect(fs.readFileSync(path)).toEqual(current);
      expect(fs.readFileSync(prev)).toEqual(previous);
      expect(fs.readFileSync(f.report, 'utf8')).not.toContain('Completed:');
      expect(fs.existsSync(join(f.root, '.saivage', 'repair-attic'))).toBe(false);
      expect(fs.existsSync(runtimeProcessLockFile(f.root))).toBe(false);
      return;
    }
    await run(f.args(target));
    expectRestorationReport(f, fault === 'missing' ? null : body, 'body');
    expect(fs.existsSync(body)).toBe(false);
    expect(fs.readFileSync(prev)).toEqual(current);
    const restored = cardHeadSchema.parse(JSON.parse(fs.readFileSync(path, 'utf8')));
    expect([head.head_id, prior.head_id]).not.toContain(restored.head_id);
    expect(f.cards.read(id)).toMatchObject({ version_seq: 1, title: 'first' });
  },
);
it.each(['selector', 'identity', 'artifact', 'hash', 'origin'] as const)(
  'restores previous record with exact corrupt %s move in the reported order',
  async (fault) => {
    const f = fixture();
    const target = `record:${f.child.id}/status.md`;
    const definition = {
      filename: 'status.md',
      format: 'markdown' as const,
      schema: 'work-status.v1',
      bootstrap: false,
      declared: true,
    };
    f.cards.acceptRecord(f.child.id, 'status.md', 'first', { kind: 'agent', agent: 'analyst' });
    f.cards.acceptRecord(f.child.id, 'status.md', 'second', { kind: 'agent', agent: 'analyst' });
    const path = cardRecordHeadFile(f.root, f.child.id, definition);
    const current = JSON.parse(fs.readFileSync(path, 'utf8'));
    const prev = cardRecordPreviousHeadFile(f.root, f.child.id, definition);
    const previous = JSON.parse(fs.readFileSync(prev, 'utf8'));
    const selector = fault === 'selector' || fault === 'identity';
    const badPath = selector
      ? path
      : cardAcceptedRecordFile(f.root, f.child.id, current.accepted.entry_id);
    if (selector) fs.unlinkSync(path);
    if (fault === 'hash' || fault === 'origin') {
      const artifact = JSON.parse(fs.readFileSync(badPath, 'utf8'));
      if (fault === 'hash') artifact.accepted.content_sha256 = '0'.repeat(64);
      else artifact.accepted.author = { kind: 'runtime', purpose: 'bootstrap' };
      fs.writeFileSync(badPath, JSON.stringify(artifact));
      expect(() => f.cards.readRecordCurrent(f.child.id, 'status.md')).toThrow(
        fault === 'hash' ? 'Invalid accepted content, hash or size.' : 'Invalid runtime bootstrap acceptance.',
      );
    } else {
      fs.writeFileSync(
        badPath,
        fault === 'identity'
          ? JSON.stringify({ ...current, record_name: 'other.md' })
          : 'bad selected data',
      );
    }
    question.mockImplementation(async (text) =>
      text.includes('BACKUP COMPLETE') ? `BACKUP COMPLETE ${target}` : `REPAIR ${target}`,
    );
    await run(f.args(target));
    const restored = f.cards.readRecordCurrent(f.child.id, 'status.md');
    expect(restored).toMatchObject({
      kind: 'found',
      value: { projection: { accepted: { content: 'first' } } },
    });
    const fresh = recordHeadSchema.parse(JSON.parse(fs.readFileSync(path, 'utf8')));
    expect([current.head_id, previous.head_id]).not.toContain(fresh.head_id);
    expectRestorationReport(f, badPath, selector ? 'head' : 'body');
    if (selector) expect(fs.existsSync(prev)).toBe(false);
    else {
      expect(fs.existsSync(badPath)).toBe(false);
      expect(JSON.parse(fs.readFileSync(prev, 'utf8'))).toEqual(current);
    }
  },
);
it('refuses existing owner and invalid or unattended options before prompts/effects', async () => {
  const f = fixture();
  const target = `card:${f.child.id}`;
  const lock = acquireRuntimeLifecycleLock({ projectRoot: f.root, mode: 'bound' });
  try {
    await expect(run(f.args(target))).rejects.toThrow();
    expect(question).not.toHaveBeenCalled();
  } finally {
    releaseRuntimeLifecycleLock(lock);
  }
  fs.writeFileSync(runtimeProcessLockFile(f.root), 'malformed');
  await expect(run(f.args(target))).rejects.toThrow();
  expect(question).not.toHaveBeenCalled();
  fs.unlinkSync(runtimeProcessLockFile(f.root));
  await expect(run([...f.args(target), '--yes'])).rejects.toThrow();
  await expect(run(f.args('card:invalid'))).rejects.toThrow();
  Object.defineProperty(process, 'stdin', { configurable: true, value: new PassThrough() });
  await expect(run(f.args(target))).rejects.toThrow('interactive');
  expect(fs.existsSync(f.report)).toBe(false);
});
it('refuses positively dead and indeterminate pre-existing locks without removal or prompts', async () => {
  const f = fixture();
  const target = `card:${f.child.id}`;
  const path = runtimeProcessLockFile(f.root);
  const lock = acquireRuntimeLifecycleLock({ projectRoot: f.root, mode: 'bound' });
  const record = JSON.parse(fs.readFileSync(path, 'utf8'));
  const denial = jest.spyOn(process, 'kill').mockImplementation(() => {
    throw Object.assign(new Error('denied'), { code: 'EPERM' });
  });
  try {
    const before = fs.readFileSync(path);
    await expect(run(f.args(target))).rejects.toThrow();
    expect(fs.readFileSync(path)).toEqual(before);
    expect(question).not.toHaveBeenCalled();
  } finally {
    denial.mockRestore();
    releaseRuntimeLifecycleLock(lock);
  }
  fs.writeFileSync(path, JSON.stringify({ ...record, pid: 99999999, process_start_identity: '0' }));
  const dead = fs.readFileSync(path);
  await expect(run(f.args(target))).rejects.toThrow();
  expect(fs.readFileSync(path)).toEqual(dead);
  expect(question).not.toHaveBeenCalled();
});
it('requires an existing external backup before inspection or lifecycle ownership', async () => {
  const f = fixture();
  fs.rmSync(f.backup, { recursive: true });
  const head = fs.readFileSync(cardHeadFile(f.root, f.child.id));
  await expect(run(f.args(`card:${f.child.id}`))).rejects.toThrow();
  expect(question).not.toHaveBeenCalled();
  expect(fs.existsSync(runtimeProcessLockFile(f.root))).toBe(false);
  expect(fs.readFileSync(cardHeadFile(f.root, f.child.id))).toEqual(head);
});
it.each(['unreachable', 'missing-prev', 'same-selected-damage'] as const)(
  'refuses %s without searching immutable files or publishing a candidate',
  async (fault) => {
    const f = fixture();
    const id = fault === 'unreachable' ? 'card-z' : f.child.id;
    const target = `card:${id}`;
    question.mockImplementation(async (text) =>
      text.includes('BACKUP COMPLETE') ? `BACKUP COMPLETE ${target}` : `REPAIR ${target}`,
    );
    if (fault === 'missing-prev') {
      fs.unlinkSync(cardHeadFile(f.root, id));
      fs.writeFileSync(cardHeadFile(f.root, id), 'bad');
    }
    if (fault === 'same-selected-damage') {
      f.cards.enqueueNotification(id, {
        id: '11111111-1111-4111-8111-111111111111',
        content: 'queue-only',
        created_at: new Date().toISOString(),
      });
      const current = cardHeadFile(f.root, id);
      const previous = cardPreviousHeadFile(f.root, id);
      const head = cardHeadSchema.parse(JSON.parse(fs.readFileSync(current, 'utf8')));
      expect(JSON.parse(fs.readFileSync(previous, 'utf8')).ordinary).toEqual(head.ordinary);
      const body = cardHistoryFile(f.root, id, head.ordinary.entry_id);
      fs.writeFileSync(body, 'bad artifact');
      await expectInspectionRefusal(f, target, [current, previous, body]);
      return;
    }
    const path = cardHeadFile(f.root, f.child.id);
    const before = fs.readFileSync(path);
    await expect(run(f.args(target))).rejects.toThrow('Repair stopped');
    expect(fs.readFileSync(path)).toEqual(before);
    expect(fs.existsSync(f.report)).toBe(false);
    expect(question).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(runtimeProcessLockFile(f.root))).toBe(false);
  },
);
function breakSelections(root: string, id: string) {
  for (const path of [cardHeadFile(root, id), cardPreviousHeadFile(root, id)]) {
    if (fs.existsSync(path)) fs.unlinkSync(path);
    fs.writeFileSync(path, 'unusable selector');
  }
}
it.each([
  'missing-first-body',
  'complete-malformed',
  'complete-malformed-with-tail',
  'broken-prev-index',
  'old-prev-index',
] as const)('refuses conversation %s without empty synthesis or prefix salvage', async (fault) => {
  const f = fixture();
  const session = 'agent:planner:project' as const;
  const target = `conversation:${session}`;
  appendConversationBatch({ projectRoot: f.root }, [
    {
      id: 'text',
      session_id: session,
      role: 'user',
      kind: 'text',
      content: 'hello',
      timestamp: '2026-10-04T00:00:00.000Z',
      context_policy: TEXT_ROW_POLICY,
      round_id: `r-user-${'0'.repeat(32)}`,
      message_index: 1,
      block_index: 0,
    },
  ]);
  const segment = readCurrentConversationSegment(f.root, session)!;
  const path = join(
    f.root,
    '.saivage/cards/project/conversations/planner/versions',
    segment.entry.filename,
  );
  const index = cardConversationVersionIndexFile(f.root, 'project', 'planner');
  const previous = conversationPreviousIndexFile(index);
  if (fault === 'missing-first-body') fs.unlinkSync(path);
  else if (fault === 'broken-prev-index' || fault === 'old-prev-index') {
    const previousIndex = JSON.parse(fs.readFileSync(previous, 'utf8'));
    expect(previousIndex.format_version).toBe(17);
    fs.unlinkSync(index);
    fs.writeFileSync(index, 'broken');
    fs.writeFileSync(previous, fault === 'broken-prev-index'
      ? 'broken previous'
      : JSON.stringify({ ...previousIndex, format_version: 13 }));
  } else
    fs.writeFileSync(
      path,
      `{complete malformed}\n${fault === 'complete-malformed-with-tail' ? 'torn' : ''}`,
    );
  const before = fs.existsSync(path) ? fs.readFileSync(path) : null;
  const selector = fs.readFileSync(index);
  const previousSelector = fs.readFileSync(previous);
  question.mockImplementation(async (text) =>
    text.includes('BACKUP COMPLETE') ? `BACKUP COMPLETE ${target}` : `REPAIR ${target}`,
  );
  await expect(run(f.args(target))).rejects.toThrow('Repair stopped');
  expect(fs.readFileSync(index)).toEqual(selector);
  expect(fs.readFileSync(previous)).toEqual(previousSelector);
  if (before !== null) expect(fs.readFileSync(path)).toEqual(before);
  else expect(fs.existsSync(path)).toBe(false);
  expect(fs.existsSync(f.report)).toBe(false);
  expect(question).toHaveBeenCalledTimes(1);
});
it.each(['lost', 'restored'])('reports a %s restart boundary in exact conversation repair', async mode => {
  const f = fixture();
  const session = 'agent:executor:card-a';
  const target = `conversation:${session}`;
  const files = {projectRoot:f.root};
  const append = (id: string) => appendConversationBatch(files, [{
    id, session_id:session, role:'user', kind:'text', content:id, timestamp:'2026-10-04T00:00:00.000Z',
    context_policy:TEXT_ROW_POLICY, round_id:`r-user-${'0'.repeat(32)}`, message_index:1, block_index:0,
  }]);
  append('old');
  restartConversation(files, session);
  if (mode === 'restored') {
    append('new');
    restartConversation(files, session);
    fs.writeFileSync(cardConversationVersionIndexFile(f.root, f.child.id, 'executor'), 'broken');
  } else {
    const current = readCurrentConversationSegment(f.root, session)!;
    fs.writeFileSync(cardConversationVersionFile(f.root, f.child.id, 'executor', current.entry.filename), 'broken\n');
  }
  question.mockImplementation(async text => text.includes('BACKUP COMPLETE') ? `BACKUP COMPLETE ${target}` : `REPAIR ${target}`);
  await run(f.args(target));
  const report = fs.readFileSync(f.report, 'utf8');
  expect(report).toContain(mode === 'lost' ? 'restart_boundary_loss=true source_version=1' : 'genesis_kind=restarted source_version=1');
  expect(report).toContain('Restoring the earlier selection may lose days of interactions; tool effects are not undone.');
  expect(report).not.toMatch(/since compaction|Known compaction coverage boundary/);
  expect(report).toContain('stale_input=possible');
  if (mode === 'restored') expect(report).toContain('restart_boundary_loss=possible');
  expect(report).toContain('notice_progress_rewound=false');
  expect(readCurrentConversationSegment(f.root, session)!.rows.map(row => row.id)).toEqual([mode === 'lost' ? 'old' : 'new']);
});

it('refuses an old immediate predecessor under a current index without choosing a valid older segment or previous selector', async () => {
  const f = fixture();
  const session = await publishThreeGenerationCompactedConversation(f.root);
  const current = readCurrentConversationSegment(f.root, session)!;
  const target = `conversation:${session}`;
  const index = cardConversationVersionIndexFile(f.root, 'project', 'planner');
  const previous = conversationPreviousIndexFile(index);
  const versions = join(f.root, '.saivage/cards/project/conversations/planner/versions');
  const path = join(versions, current.entry.filename);
  const predecessor = join(versions, current.index.versions[1]!.filename);
  expect(current.entry.version).toBe(3);
  expect(readHistoricalConversationSegment(f.root, session, 1).genesis.format_version).toBe(17);
  const [line, ...rest] = fs.readFileSync(predecessor, 'utf8').split('\n');
  const envelope = JSON.parse(line!);
  expect(envelope.rows[0].format_version).toBe(17);
  envelope.rows[0].format_version = 13;
  fs.writeFileSync(predecessor, [JSON.stringify(envelope), ...rest].join('\n'));
  fs.writeFileSync(path, '{complete malformed}\n');
  const artifacts = [index, previous, path, predecessor];
  const before = artifacts.map(artifact => fs.readFileSync(artifact));
  question.mockImplementation(async () => `BACKUP COMPLETE ${target}`);

  await expect(run(f.args(target))).rejects.toThrow('Repair stopped');
  expect(artifacts.map(artifact => fs.readFileSync(artifact))).toEqual(before);
  expect(fs.existsSync(f.report)).toBe(false);
  expect(question).toHaveBeenCalledTimes(1);
});
function consentDiscard(target: string) {
  question.mockImplementation(async (text) =>
    text.includes('BACKUP COMPLETE')
      ? `BACKUP COMPLETE ${target}`
      : text.includes('DISCARD CARD')
        ? `DISCARD CARD ${target}`
        : `REPAIR ${target}`,
  );
}
it('discards only six exact own roots with no inventory, preserves children/siblings/parent/globals/source/logs, and publishes strict synthetic loss records and sessions', async () => {
  const f = fixture();
  const goal = f.cards.create({
    type: 'goal',
    parent: 'project',
    title: 'lost goal',
    bootstrap_content: 'lost requirements',
    created_by: 'analyst', bootstrap_author: { kind: 'agent', agent: 'analyst' },
  });
  const descendant = f.cards.create({
    type: 'code',
    parent: goal.id,
    title: 'unlinked child',
    bootstrap_content: 'child brief',
    created_by: 'analyst', bootstrap_author: { kind: 'agent', agent: 'analyst' },
  });
  initializeAndValidateCurrentGeneratedState(f.root, TEST_WORKFLOWS);
  appendAppLogEntry(f.root, 'event', () => ({
    type: 'event',
    data: {
      kind: 'runtime_diagnostic',
      id: 'retained-log',
      timestamp: '2026-10-04T00:00:00.000Z',
      error_message: 'preserved diagnostic',
    },
  }));
  fs.writeFileSync(join(f.root, 'source.md'), 'retained source');
  const preserved = [
    cardHeadFile(f.root, 'project'),
    cardHeadFile(f.root, f.child.id),
    cardHeadFile(f.root, descendant.id),
    globalAgentConversationVersionIndexFile(f.root, 'analyst'),
    appLogFile(f.root),
    join(f.root, 'source.md'),
    join(f.root, '.saivage', 'saivage.yaml'),
  ].map((path) => ({ path, bytes: fs.readFileSync(path) }));
  breakSelections(f.root, goal.id);
  const own = [
    cardHeadFile(f.root, goal.id),
    cardPreviousHeadFile(f.root, goal.id),
    cardHistoryRoot(f.root, goal.id),
    cardMailboxRoot(f.root, goal.id),
    cardRecordsRoot(f.root, goal.id),
    cardConversationsRoot(f.root, goal.id),
  ];
  const target = `card:${goal.id}`;
  consentDiscard(target);
  const scan = jest.spyOn(fs, 'readdirSync').mockImplementation(() => {
    throw new Error('discard inventory forbidden');
  });
  const originalRename = fs.renameSync;
  const moves: string[] = [];
  const openDirectory = jest.spyOn(fs, 'opendirSync').mockImplementation(() => {
    throw new Error('discard inventory forbidden');
  });
  const originalRead = fs.readFileSync;
  const forbiddenReads: string[] = [];
  const ownedRead = jest.spyOn(fs, 'readFileSync').mockImplementation(((...args: unknown[]) => {
    const path = String(args[0]);
    if (
      path.includes('/repair-attic/') ||
      path.startsWith(cardHeadFile(f.root, descendant.id).replace('/card-head.json', '/')) ||
      path.startsWith(cardHeadFile(f.root, f.child.id).replace('/card-head.json', '/'))
    ) {
      forbiddenReads.push(path);
      throw new Error('unrelated own-root content inspection forbidden');
    }
    return Reflect.apply(originalRead, fs, args);
  }) as typeof fs.readFileSync);
  jest.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
    if (own.includes(String(from))) moves.push(String(from));
    originalRename(from, to);
  });
  syncBuiltinESMExports();
  jest.resetModules();
  jest.unstable_mockModule('node:fs', () => ({ ...fs }));
  const { run: instrumentedRun } = await import('../../src/cli.js');
  scan.mockClear();
  await instrumentedRun([...f.args(target), '--discard-card', '--card-type', 'goal']);
  expect(scan).not.toHaveBeenCalled();
  expect(openDirectory).not.toHaveBeenCalled();
  expect(forbiddenReads).toEqual([]);
  expect(moves).toEqual(own);
  ownedRead.mockRestore();
  syncBuiltinESMExports();
  for (const row of preserved) expect(fs.readFileSync(row.path)).toEqual(row.bytes);
  expect(f.cards.read(goal.id)).toMatchObject({
    created_by: 'runtime:repair',
    version_seq: 1,
    title: `Recovered card ${goal.id} — data discarded`,
    child_membership: [],
    active_child_order: [],
    pending_notifications: [],
    lifecycle: {
      status: 'failed',
      result: { kind: 'runtime-failure' },
      error: expect.any(String),
      completed_at: expect.any(String),
    },
  });
  const synthetic = f.cards.read(goal.id)!;
  expect(synthetic).not.toHaveProperty('subtype');
  expect(synthetic).not.toHaveProperty('metadata');
  expect(synthetic).not.toHaveProperty('priority');
  expect(synthetic).not.toHaveProperty('urgency');
  const syntheticHead = JSON.parse(fs.readFileSync(cardHeadFile(f.root, goal.id), 'utf8'));
  expect(syntheticHead.format_version).toBe(1);
  expect(JSON.parse(fs.readFileSync(cardHistoryFile(f.root, goal.id, syntheticHead.ordinary.entry_id), 'utf8'))).toMatchObject({ format_version: 8, kind: 'card-version', card: { created_by: 'runtime:repair', git: null } });
  expect(() =>
    validateInitialCard({ ...synthetic, title: 'invented original title' }, 'repair test'),
  ).toThrow(/synthetic/);
  expect(() =>
    validateInitialCard(
      {
        ...synthetic,
        lifecycle: { status: 'backlog', result: null, error: null, completed_at: null },
      },
      'repair test',
    ),
  ).toThrow(/synthetic/);
  expect(f.cards.read(descendant.id)).toBeNull();
  expect(fs.existsSync(cardHeadFile(f.root, descendant.id))).toBe(true);
  for (const name of ['brief.md', 'status.md'])
    expect(f.cards.readRecordCurrent(goal.id, name)).toMatchObject({
      kind: 'found',
      value: {
        projection: {
          state: 'closed',
          draft: null,
          accepted: {
            author: { kind: 'runtime', purpose: 'repair' },
            card_version_seq: 1,
            card_history: { version: 1 },
            content: expect.stringContaining('placeholder requirements'),
          },
        },
      },
    });
  for (const name of ['planner', 'reviewer'])
    expect(readCurrentConversationSegment(f.root, `agent:${name}:${goal.id}`)).toBeNull();
  expect(() => initializeAndValidateCurrentGeneratedState(f.root, TEST_WORKFLOWS)).not.toThrow();
  const report = fs.readFileSync(f.report, 'utf8');
  expect(report).toContain('UNKNOWN count/content');
  expect(report).toContain('later explicit ancestor Run');
  expect(question).toHaveBeenCalledTimes(3);
  // The existing status operation remains available; exact active-parent authority is exercised in the next E2E slice.
  expect(f.cards.setStatus(goal.id, 'changed').lifecycle.status).toBe('changed');
});
it.each([
  'missing-type',
  'unknown-type',
  'incompatible-type',
  'previous-usable',
  'healthy-record-damage',
  'refused-destructive',
] as const)('refuses discard %s without canonical effects', async (fault) => {
  const f = fixture();
  const target = `card:${f.child.id}`;
  f.cards.editCard(f.child.id, { title: 'second' });
  if (fault === 'healthy-record-damage') {
    const definition = {
      filename: 'brief.md',
      format: 'markdown' as const,
      schema: 'card-brief.v1',
      bootstrap: true,
      declared: true,
    };
    fs.writeFileSync(cardRecordHeadFile(f.root, f.child.id, definition), 'bad record');
  } else if (fault === 'previous-usable') {
    fs.unlinkSync(cardHeadFile(f.root, f.child.id));
    fs.writeFileSync(cardHeadFile(f.root, f.child.id), 'bad');
  } else breakSelections(f.root, f.child.id);
  const paths = [cardHeadFile(f.root, f.child.id), cardPreviousHeadFile(f.root, f.child.id)];
  const before = paths.map((path) => fs.readFileSync(path));
  consentDiscard(target);
  if (fault === 'refused-destructive')
    question.mockImplementation(async (text) =>
      text.includes('BACKUP COMPLETE')
        ? `BACKUP COMPLETE ${target}`
        : text.includes('DISCARD CARD')
          ? 'NO'
          : `REPAIR ${target}`,
    );
  const type =
    fault === 'unknown-type' ? 'unknown-type' : fault === 'incompatible-type' ? 'project' : 'code';
  const args = [
    ...f.args(target),
    '--discard-card',
    ...(fault === 'missing-type' ? [] : ['--card-type', type]),
  ];
  await expect(run(args)).rejects.toThrow('Repair stopped');
  paths.forEach((path, index) => expect(fs.readFileSync(path)).toEqual(before[index]));
  expect(fs.existsSync(join(f.root, '.saivage', 'repair-attic'))).toBe(false);
  expect(fs.existsSync(runtimeProcessLockFile(f.root))).toBe(false);
});
it('project discard leaves nested children and globals physically intact and reports the whole project consequence', async () => {
  const f = fixture();
  const childPath = cardHeadFile(f.root, f.child.id);
  const childBytes = fs.readFileSync(childPath);
  const global = globalAgentConversationVersionIndexFile(f.root, 'analyst');
  const globalBytes = fs.readFileSync(global);
  breakSelections(f.root, 'project');
  fs.rmSync(cardMailboxRoot(f.root, 'project'), { recursive: true });
  const target = 'card:project';
  consentDiscard(target);
  await run([...f.args(target), '--discard-card']);
  expect(fs.readFileSync(childPath)).toEqual(childBytes);
  expect(fs.readFileSync(global)).toEqual(globalBytes);
  expect(f.cards.read(f.child.id)).toBeNull();
  expect(fs.readFileSync(f.report, 'utf8')).toContain('PROJECT DISCARD');
  expect(fs.readFileSync(f.report, 'utf8')).toContain('Absent own root:');
  expect(() => initializeAndValidateCurrentGeneratedState(f.root, TEST_WORKFLOWS)).not.toThrow();
});
it('refuses a supplied non-leaf type at depth twelve before any discard effect', async () => {
  const f = fixture();
  let parent = 'project';
  for (let depth = 1; depth < 12; depth++)
    parent = f.cards.create({
      type: 'goal',
      parent,
      title: `level ${depth}`,
      bootstrap_content: 'brief',
      created_by: 'analyst', bootstrap_author: { kind: 'agent', agent: 'analyst' },
    }).id;
  const leaf = f.cards.create({
    type: 'code',
    parent,
    title: 'level 12',
    bootstrap_content: 'brief',
    created_by: 'analyst', bootstrap_author: { kind: 'agent', agent: 'analyst' },
  });
  breakSelections(f.root, leaf.id);
  const target = `card:${leaf.id}`;
  consentDiscard(target);
  const before = fs.readFileSync(cardHeadFile(f.root, leaf.id));
  await expect(run([...f.args(target), '--discard-card', '--card-type', 'goal'])).rejects.toThrow(
    'Repair stopped',
  );
  expect(fs.readFileSync(cardHeadFile(f.root, leaf.id))).toEqual(before);
  expect(fs.existsSync(join(f.root, '.saivage', 'repair-attic'))).toBe(false);
});
it.each(['discard-no-previous', 'discard-unsupported-previous', 'restore-usable-previous'] as const)(
  'refuses unsupported card artifact before report, effect consent or selection changes (%s)', async (scenario) => {
    const f = fixture();
    const target = `card:${f.child.id}`;
    const current = cardHeadFile(f.root, f.child.id);
    const previous = cardPreviousHeadFile(f.root, f.child.id);
    if (scenario !== 'discard-no-previous') f.cards.editCard(f.child.id, { title: 'second' });
    const artifactPath = (selector: string) => cardHistoryFile(f.root, f.child.id, JSON.parse(fs.readFileSync(selector, 'utf8')).ordinary.entry_id);
    const selected = artifactPath(scenario === 'discard-unsupported-previous' ? previous : current);
    fs.writeFileSync(selected, JSON.stringify({ ...JSON.parse(fs.readFileSync(selected, 'utf8')), format_version: 7 }));
    if (scenario === 'discard-unsupported-previous') fs.writeFileSync(artifactPath(current), 'malformed current');
    const observed = [current, previous, selected].filter((path) => fs.existsSync(path))
      .map((path) => [path, fs.readFileSync(path)] as const);
    question.mockResolvedValue(`BACKUP COMPLETE ${target}`);
    const args = scenario === 'restore-usable-previous' ? [] : ['--discard-card', '--card-type', 'code'];
    await expect(run([...f.args(target), ...args])).rejects.toThrow('Repair stopped');
    expect(question).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(f.report)).toBe(false);
    expect(fs.existsSync(join(f.root, '.saivage', 'repair-attic'))).toBe(false);
    expect(fs.existsSync(previous)).toBe(scenario !== 'discard-no-previous');
    for (const [path, before] of observed) expect(fs.readFileSync(path)).toEqual(before);
  },
);
it.each(['ftruncate', 'fsync', 'close'] as const)(
  'tail %s uncertainty reaches fatal without report update, follow-up reads or descriptor/lock/prompt cleanup',
  async (phase) => {
    const f = fixture();
    const session = 'agent:planner:project';
    const target = `conversation:${session}`;
    appendConversationBatch({ projectRoot: f.root }, [
      {
        id: 'text',
        session_id: session,
        role: 'user',
        kind: 'text',
        content: 'hello',
        timestamp: '2026-10-04T00:00:00.000Z',
        context_policy: TEXT_ROW_POLICY,
        round_id: `r-user-${'0'.repeat(32)}`,
        message_index: 1,
        block_index: 0,
      },
    ]);
    const segment = readCurrentConversationSegment(f.root, session)!;
    const path = join(
      f.root,
      '.saivage',
      'cards',
      'project',
      'conversations',
      'planner',
      'versions',
      segment.entry.filename,
    );
    fs.appendFileSync(path, 'torn');
    question.mockImplementation(async (text) =>
      text.includes('BACKUP COMPLETE') ? `BACKUP COMPLETE ${target}` : `REPAIR ${target}`,
    );
    const originalOpen = fs.openSync,
      originalTruncate = fs.ftruncateSync,
      originalFsync = fs.fsyncSync,
      originalClose = fs.closeSync,
      originalRead = fs.readFileSync,
      originalUnlink = fs.unlinkSync;
    let fd: number | undefined;
    let failed = false;
    const followups: string[] = [];
    jest.spyOn(fs, 'openSync').mockImplementation((path, flags, ...rest) => {
      if (failed) followups.push('open');
      const opened = originalOpen(path, flags, ...rest);
      if (flags === fs.constants.O_RDWR) fd = opened;
      return opened;
    });
    const fail = (name: string, descriptor: number) => {
      if (failed) followups.push(name);
      if (descriptor === fd && name === phase) {
        failed = true;
        throw new Error('uncertain truncation');
      }
    };
    jest.spyOn(fs, 'ftruncateSync').mockImplementation((descriptor, length) => {
      fail('ftruncate', descriptor);
      originalTruncate(descriptor, length);
    });
    jest.spyOn(fs, 'fsyncSync').mockImplementation((descriptor) => {
      fail('fsync', descriptor);
      originalFsync(descriptor);
    });
    jest.spyOn(fs, 'closeSync').mockImplementation((descriptor) => {
      fail('close', descriptor);
      originalClose(descriptor);
    });
    jest.spyOn(fs, 'readFileSync').mockImplementation(((...args: unknown[]) => {
      if (failed) followups.push('read');
      return Reflect.apply(originalRead, fs, args);
    }) as typeof fs.readFileSync);
    jest.spyOn(fs, 'unlinkSync').mockImplementation((path) => {
      if (failed) followups.push('unlink');
      originalUnlink(path);
    });
    syncBuiltinESMExports();
    // Reload the real owner modules after replacing Node primitives: growing-file owns
    // its I/O function tuple at module evaluation, rather than exposing a CLI test seam.
    jest.resetModules();
    jest.unstable_mockModule('node:fs', () => ({ ...fs }));
    const { handleRepair } = await import('../../src/cli-repair.js');
    const sentinel = new Error('fatal boundary');
    const fatal = {
      publicationOutcomeUnknown: jest.fn((_error: unknown): never => {
        throw sentinel;
      }),
    };
    await expect(handleRepair({ target, backup: f.backup, report: f.report }, fatal)).rejects.toBe(
      sentinel,
    );
    expect(fatal.publicationOutcomeUnknown).toHaveBeenCalledTimes(1);
    expect(followups).toEqual([]);
    expect(close).not.toHaveBeenCalled();
    expect(originalRead(f.report, 'utf8')).not.toContain('Completed:');
    expect(fs.existsSync(runtimeProcessLockFile(f.root))).toBe(true);
    // Test teardown only: a real fatal boundary terminates the process with this descriptor open.
    if (fd !== undefined) originalClose(fd);
  },
);
it.each(['discard-move', 'restored-head'] as const)(
  '%s rename uncertainty is fatal before report completion, reads, logs, descriptor cleanup or lifecycle release',
  async (mode) => {
    const f = fixture();
    if (mode === 'discard-move') breakSelections(f.root, f.child.id);
    else {
      f.cards.editCard(f.child.id, { title: 'newer' });
      fs.unlinkSync(cardHeadFile(f.root, f.child.id));
      fs.writeFileSync(cardHeadFile(f.root, f.child.id), 'broken');
    }
    const target = `card:${f.child.id}`;
    consentDiscard(target);
    const source = cardHeadFile(f.root, f.child.id);
    let failed = false;
    const after: string[] = [];
    const originalRename = fs.renameSync,
      originalRead = fs.readFileSync,
      originalClose = fs.closeSync,
      originalUnlink = fs.unlinkSync,
      originalOpen = fs.openSync;
    jest.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (failed) after.push('rename');
      if (mode === 'discard-move' ? String(from) === source : String(to) === source) {
        failed = true;
        throw new Error('unknown publication');
      }
      originalRename(from, to);
    });
    jest.spyOn(fs, 'readFileSync').mockImplementation(((...args: unknown[]) => {
      if (failed) after.push('read');
      return Reflect.apply(originalRead, fs, args);
    }) as typeof fs.readFileSync);
    jest.spyOn(fs, 'closeSync').mockImplementation((fd) => {
      if (failed) after.push('close');
      originalClose(fd);
    });
    jest.spyOn(fs, 'unlinkSync').mockImplementation((path) => {
      if (failed) after.push('unlink');
      originalUnlink(path);
    });
    jest.spyOn(fs, 'openSync').mockImplementation((...args) => {
      if (failed) after.push('open');
      return originalOpen(...args);
    });
    jest.spyOn(console, 'log').mockImplementation(() => {
      if (failed) after.push('log');
    });
    syncBuiltinESMExports();
    jest.resetModules();
    jest.unstable_mockModule('node:fs', () => ({ ...fs }));
    const { handleRepair } = await import('../../src/cli-repair.js');
    const sentinel = new Error('fatal discard');
    const fatal = {
      publicationOutcomeUnknown: jest.fn((_error: unknown): never => {
        throw sentinel;
      }),
    };
    await expect(
      handleRepair(
        {
          target,
          backup: f.backup,
          report: f.report,
          discardCard: mode === 'discard-move',
          cardType: mode === 'discard-move' ? 'code' : undefined,
        },
        fatal,
      ),
    ).rejects.toBe(sentinel);
    expect(after).toEqual([]);
    expect(fatal.publicationOutcomeUnknown).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
    expect(originalRead(f.report, 'utf8')).not.toContain('Exact repaired owner validated');
    expect(fs.existsSync(runtimeProcessLockFile(f.root))).toBe(true);
  },
);
it('reports six known discard moves but not failed synthetic publication, releases known-failure ownership and never retries', async () => {
  const f = fixture();
  breakSelections(f.root, f.child.id);
  const target = `card:${f.child.id}`;
  consentDiscard(target);
  const path = cardHistoryRoot(f.root, f.child.id);
  const original = fs.mkdirSync;
  let attempts = 0;
  jest.spyOn(fs, 'mkdirSync').mockImplementation(((
    name: fs.PathLike,
    options?: fs.MakeDirectoryOptions,
  ) => {
    if (String(name) === path) {
      attempts++;
      throw new Error('known directory failure');
    }
    return original(name, options);
  }) as typeof fs.mkdirSync);
  syncBuiltinESMExports();
  jest.resetModules();
  jest.unstable_mockModule('node:fs', () => ({ ...fs }));
  const { run: freshRun } = await import('../../src/cli.js');
  await expect(
    freshRun([...f.args(target), '--discard-card', '--card-type', 'code']),
  ).rejects.toThrow('Repair stopped');
  expect(attempts).toBe(1);
  const report = fs.readFileSync(f.report, 'utf8');
  expect(report.split('\n').filter((line) => line.startsWith('Completed:'))).toHaveLength(6);
  expect(report).not.toContain('Completed: Publish synthetic');
  expect(fs.existsSync(cardHeadFile(f.root, f.child.id))).toBe(false);
  expect(fs.existsSync(runtimeProcessLockFile(f.root))).toBe(false);
  expect(close).toHaveBeenCalledTimes(1);
});
