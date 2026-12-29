import { afterEach, expect, it, jest } from '@jest/globals';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { initProjectTree, TEST_WORKFLOWS, CardService } from '../helpers/canonical-project.js';
import { compactWorkGcCard } from '../helpers/work-gc-compaction.js';
import {
  readWorkGcCard, readWorkGcRecord, readWorkGcConversation,
  readWorkGcExecutionPaths, readWorkGcNotification,
} from '../../src/persistence/index.js';
import { readCurrentConversationSegment, inspectConversationIndex } from '../../src/persistence/conversation-file.js';
import { cardHeadFile, cardHistoryFile, cardExecutionFile, cardRecordHeadFile, cardConversationVersionIndexFile, cardConversationVersionFile, cardMailboxFile } from '../../src/persistence/layout.js';
import { genericRecordDefinition } from '../../src/schemas/index.js';
import { rowWorkReferences } from '../../src/persistence/work-gc-protection.js';

const roots: string[] = [];
afterEach(() => { jest.restoreAllMocks(); for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'gc-projections-'));
  roots.push(root); initProjectTree(root); return root;
}
it('requires only nested lifecycle status and ignores change and predecessor', () => {
  const root = fixture(), head = JSON.parse(readFileSync(cardHeadFile(root, 'project'), 'utf8'));
  const path = cardHistoryFile(root, 'project', head.ordinary.entry_id);
  const value = JSON.parse(readFileSync(path, 'utf8'));
  expect(value.format_version).toBe(8);
  writeFileSync(path, JSON.stringify({ ...value, format_version: 7 }));
  expect(() => readWorkGcCard(root, 'project')).toThrow(/format_version/);
  Object.assign(value, { predecessor: 'not a reference', change: 12 });
  Object.assign(value.card, { git: 42, status: 'done', dependencies: 'invalid' });
  for (const lifecycle of [undefined, null, {}, { status: 12 }, { status: 'unknown' }]) {
    value.card.lifecycle = lifecycle;
    writeFileSync(path, JSON.stringify(value));
    expect(() => readWorkGcCard(root, 'project')).toThrow(/lifecycle|status/);
  }
  value.card.lifecycle = { status: 'blocked', result: 42, completed_at: false };
  writeFileSync(path, JSON.stringify(value));
  const parse = jest.spyOn(JSON, 'parse');
  expect(readWorkGcCard(root, 'project')).toMatchObject({ id: 'project', lifecycle: { status: 'blocked' } });
  expect(parse).toHaveBeenCalledTimes(2);
  parse.mockRestore();
  expect(() => new CardService(root).read('project')).toThrow();
  value.card.child_membership = ['project'];
  writeFileSync(path, JSON.stringify(value));
  expect(() => readWorkGcCard(root, 'project')).toThrow();
});
it('decodes only the selected current conversation entry and payloads, without reconstructing policy or source joins', () => {
  const root = fixture(); compactWorkGcCard(root, TEST_WORKFLOWS);
  const segment = readCurrentConversationSegment(root, 'agent:planner:project')!;
  const indexPath = cardConversationVersionIndexFile(root, 'project', 'planner');
  const index = JSON.parse(readFileSync(indexPath, 'utf8'));
  index.versions[0] = false;
  index.versions.at(-1).genesis = false;
  writeFileSync(indexPath, JSON.stringify(index) + '\n');
  const path = cardConversationVersionFile(root, 'project', 'planner', segment.entry.filename);
  const envelope = JSON.parse(readFileSync(path, 'utf8'));
  Object.assign(envelope.rows[0], { source: false, continuation: false });
  envelope.rows[0].compaction.requiredModelFacts = false;
  envelope.rows[0].compaction.protectedPrompts = [
    { sourceVersion: false, sourceIndex: false, message: { content: 'protected.txt', context_policy: false } },
  ];
  writeFileSync(path, JSON.stringify(envelope) + '\n');
  const parse = jest.spyOn(JSON, 'parse');
  const result = readWorkGcConversation(root, 'agent:planner:project');
  expect([...result.references]).toEqual(['Synthetic GC boundary.', 'protected.txt'].map(value => ({ kind: 'content', value })));
  expect(result.horizon).toBe(Date.parse('2026-10-24T00:01:00Z'));
  expect(parse).toHaveBeenCalledTimes(2);
  parse.mockRestore();
  expect(() => inspectConversationIndex(root, 'agent:planner:project', readFileSync(indexPath))).toThrow();
  envelope.rows[0].timestamp = 'not a timestamp';
  writeFileSync(path, JSON.stringify(envelope) + '\n');
  expect(() => readWorkGcConversation(root, 'agent:planner:project')).toThrow();
});
it('projects each pending and skipped call once without joining private replay or requiring settlement', () => {
  const root = fixture();
  compactWorkGcCard(root, TEST_WORKFLOWS);
  const session = 'agent:planner:project';
  const segment = readCurrentConversationSegment(root, session)!;
  const path = cardConversationVersionFile(root, 'project', 'planner', segment.entry.filename);
  const envelope = JSON.parse(readFileSync(path, 'utf8'));
  const names = ['tmp/failed', 'tmp/skipped', 'tmp/pending'];
  const calls = names.map((path, block_index) => ({
    session_id: session, kind: 'tool_call', tool: 'read', block_index,
    content: JSON.stringify({ tool_calls: [{ function: { name: 'read', arguments: JSON.stringify({ path }) } }] }),
  }));
  envelope.rows.push(
    { session_id: session, kind: 'provider_private', content: JSON.stringify(calls) },
    ...calls.slice(0, 2),
    ...['execution_failed', 'rejected_before_execution'].map((settlement_origin, block_index) => ({
      session_id: session, kind: 'tool_result', tool: 'read', block_index, context_policy: { settlement_origin },
      content: JSON.stringify({ success: false, error: 'failed' }),
    })),
    calls[2],
  );
  writeFileSync(path, JSON.stringify(envelope) + '\n');
  const references = [...readWorkGcConversation(root, session).references];
  expect(references.filter(ref => ref.kind === 'address')).toEqual(names.map(value => ({ kind: 'address', syntax: 'native', value })));
});
it.each(['torn', 'envelope', 'row', 'association'] as const)('refuses required execution %s without truncating', kind => {
  const root = fixture(), path = cardExecutionFile(root, 'project');
  const row = { kind: kind === 'association' ? 'process_started' : 'unknown',
    card_id: 'project', invocation_id: randomUUID(), process_id: 'p', files: [] };
  const bytes = kind === 'torn' ? '{"version":3' : JSON.stringify({
    version: kind === 'envelope' ? 999 : 3, type: 'card-execution', rows: [row],
  }) + '\n';
  writeFileSync(path, bytes);
  expect(() => readWorkGcExecutionPaths(root, 'project')).toThrow();
  expect(readFileSync(path, 'utf8')).toBe(bytes);
});
it('projects record content without hash, schema or draft grammar', () => {
  const root = fixture(), definition = { ...genericRecordDefinition('extra.md'), filename: 'extra.md', declared: false };
  const path = cardRecordHeadFile(root, 'project', definition);
  mkdirSync(join(path, '..'), { recursive: true });
  const value = { format_version: 3, kind: 'record-head', card_id: 'project',
    record_name: 'extra.md', baseline: { content: 'keep.txt', content_sha256: false },
    draft: null, accepted: null, schema: 17 };
  writeFileSync(path, JSON.stringify(value));
  expect([...readWorkGcRecord(root, 'project', definition)]).toEqual(['keep.txt']);
  for (const key of ['baseline', 'draft', 'accepted']) {
    writeFileSync(path, JSON.stringify({ ...value, [key]: undefined }));
    expect(() => [...readWorkGcRecord(root, 'project', definition)]).toThrow();
  }
  value.baseline.content = 42 as never;
  writeFileSync(path, JSON.stringify(value));
  expect(() => [...readWorkGcRecord(root, 'project', definition)]).toThrow();
});
it('projects the exact selected notification body without auditing notification metadata', () => {
  const root = fixture(), id = randomUUID();
  new CardService(root).enqueueNotification('project', {
    id, content: 'selected-notification.txt', created_at: '2026-10-24T00:00:00.000Z',
  });
  const path = cardMailboxFile(root, 'project', id);
  const value = JSON.parse(readFileSync(path, 'utf8'));
  value.notification.created_at = false;
  value.notification.source = { unused: true };
  writeFileSync(path, JSON.stringify(value));
  expect(readWorkGcNotification(root, 'project', id)).toBe('selected-notification.txt');
  value.notification.content = false;
  writeFileSync(path, JSON.stringify(value));
  expect(() => readWorkGcNotification(root, 'project', id)).toThrow();
  value.notification.content = 'selected-notification.txt';
  value.notification.id = randomUUID();
  writeFileSync(path, JSON.stringify(value));
  expect(() => readWorkGcNotification(root, 'project', id)).toThrow();
});
it('distinguishes established empty and required absent conversations', () => {
  const root = fixture();
  expect(readWorkGcConversation(root, 'agent:planner:project')).toEqual({ horizon: null, references: [] });
  expect(() => readWorkGcConversation(root, 'agent:absent:project')).toThrow();
  expect(readWorkGcConversation(root, 'agent:absent:project', true).horizon).toBeNull();
});
it.each([13, 14, 15, 16].flatMap(version => (['index', 'envelope', 'genesis'] as const).map(part => ({ version, part }))))('refuses a format-$version selected conversation $part without truncating', ({ version, part }) => {
  const root = fixture(); compactWorkGcCard(root, TEST_WORKFLOWS);
  const session = 'agent:planner:project';
  const current = readCurrentConversationSegment(root, session)!;
  const path = part === 'index'
    ? cardConversationVersionIndexFile(root, 'project', 'planner')
    : cardConversationVersionFile(root, 'project', 'planner', current.entry.filename);
  const artifact = JSON.parse(readFileSync(path, 'utf8'));
  if (part === 'index') artifact.format_version = version;
  else if (part === 'envelope') artifact.version = version;
  else artifact.rows[0].format_version = version;
  const bytes = `${JSON.stringify(artifact)}\n`;
  // Replace the fixture artifact, not the linked previous inode.
  if (part === 'index') unlinkSync(path);
  writeFileSync(path, bytes);
  expect(() => [...readWorkGcConversation(root, session).references]).toThrow();
  expect(readFileSync(path, 'utf8')).toBe(bytes);
});
it('folds finished executions before decoding irrelevant artifacts and native facts', () => {
  const root = fixture(), invocation_id = randomUUID();
  const path = cardExecutionFile(root, 'project');
  const rows = [
    { kind: 'native_started', invocation_id, card_id: 'project', artifact_paths: false, binding: false },
    { kind: 'native_finished', invocation_id, card_id: 'project', facts: false },
  ];
  writeFileSync(path, JSON.stringify({ version: 3, type: 'card-execution', rows }) + '\n');
  expect(readWorkGcExecutionPaths(root, 'project')).toEqual([]);
  rows.pop();
  writeFileSync(path, JSON.stringify({ version: 3, type: 'card-execution', rows }) + '\n');
  expect(() => readWorkGcExecutionPaths(root, 'project')).toThrow();
});
it('omits owned shell arguments but preserves arbitrary command fields and ignored rows', () => {
  const content = JSON.stringify({ tool_calls: [{ function: { name: 'run_command',
    arguments: JSON.stringify({ command: 'shell-only.txt', cwd: 'jobs/${name}' }) } }] });
  expect([...rowWorkReferences({ kind: 'tool_call', tool: 'run_command', content })]).toEqual([
    { kind: 'address', syntax: 'native', value: 'jobs/${name}' }, { kind: 'content', value: {} },
  ]);
  expect([...rowWorkReferences({ kind: 'provider_private', content: false })]).toEqual([]);
  expect([...rowWorkReferences({ kind: 'text', content: '{"command":"keep.txt"}' })])
    .toEqual([{ kind: 'content', value: '{"command":"keep.txt"}' }]);
  expect(() => [...rowWorkReferences({ kind: 'unknown' })]).toThrow();
});
it.each([true, false])('selects full guidance once before result dispatch, ignoring span policy (success=%s)', success => {
  const project = (guidance: unknown) => [...rowWorkReferences({
    kind: 'tool_result', tool: 'demo', context_policy: { show_once: false },
    content: JSON.stringify({ success, guidance, ...(success ? {} : { error: 'failed' }) }),
  })];
  const path = 'tmp:///project/only-guidance.txt';
  expect(project(path).filter(ref => ref.kind === 'content' && ref.value === path)).toHaveLength(1);
  for (const invalid of ['', null, 2]) expect(() => project(invalid)).toThrow();
});
it('projects only present alternatives but requires selected tool-result fields', () => {
  const project = (result: unknown, tool = 'demo') => [...rowWorkReferences({
    kind: 'tool_result', tool, context_policy: {}, content: JSON.stringify(result),
  })];
  const image = { path: 'media/image.png' };
  expect(project({ success: true, content: [{ type: 'text', text: 'dir/text' }, { type: 'image', image }] }))
    .toEqual(expect.arrayContaining([{ kind: 'content', value: 'dir/text' }, { kind: 'content', value: image }]));
  expect(() => project({ success: true, content: [{ type: 'text' }] })).toThrow();
  expect(() => project({ success: false })).toThrow();
  expect(() => project({ success: true }, 'run_command')).toThrow();
});
it.each(['inline', 'running', 'incomplete'] as const)('keeps all reference-bearing process result fields (%s)', kind => {
  const data = {
    process_id: 'proc-0123456789ab', exit_code: 0, status: kind === 'running' ? 'running' : 'exited',
    stdout: 'stdout-reference.txt', stderr: 'stderr-reference.log',
    stdout_complete: kind !== 'incomplete', stderr_complete: true,
    stdout_url: 'work:///processes/proc-0123456789ab/stdout.log',
    stderr_url: 'work:///processes/proc-0123456789ab/stderr.log',
    stdout_bytes: 20, stderr_bytes: 20,
  };
  expect([...rowWorkReferences({ kind: 'tool_result', tool: 'run_command',
    content: JSON.stringify({ success: true, data, guidance: 'tmp:///project/report' }) })]).toEqual([
    { kind: 'content', value: 'tmp:///project/report' },
    { kind: 'content', value: ['stdout-reference.txt', 'stderr-reference.log'] },
    ...(kind === 'inline' ? [] : [{ kind: 'address', syntax: 'locator', value: data.stdout_url }]),
    ...(kind === 'running' ? [{ kind: 'address', syntax: 'locator', value: data.stderr_url }] : []),
  ]);
});

it('projects owned call slots just once and leaves independent bodies as content', () => {
  const project = (tool: string, args: unknown) => [...rowWorkReferences({ kind: 'tool_call', tool,
    content: JSON.stringify({ tool_calls: [{ function: { name: tool, arguments: JSON.stringify(args) } }] }),
  })];
  expect(project('grep', { path: 'tmp:///project/search', pattern: 'tmp:///project/do-not-lex.*', include: 'dir/*.md' }))
    .toEqual([{ kind: 'address', syntax: 'locator', value: 'tmp:///project/search' },
      { kind: 'content', value: 'dir/*.md' }, { kind: 'content', value: {} }]);
  expect(project('glob', { directory: 'record:///project', pattern: '*' }))
    .toEqual([{ kind: 'content', value: {} }]);
  expect(project('view_image', { path: 'reports/one?.png' }))
    .toEqual([{ kind: 'address', syntax: 'native', value: 'reports/one?.png' }, { kind: 'content', value: {} }]);
  expect(project('write', { path: 'reports/case${name}.ts', content: './independent.md' }))
    .toEqual([{ kind: 'address', syntax: 'native', value: 'reports/case${name}.ts' },
      { kind: 'content', value: { content: './independent.md' } }]);
});

it('projects only admitted workspace resolver URL slots as advisory locators', () => {
  const tool = 'resolve_workspace_url';
  const project = (url: unknown) => [...rowWorkReferences({ kind: 'tool_call', tool,
    content: JSON.stringify({ tool_calls: [{ function: { name: tool,
      arguments: JSON.stringify({ url, independent: './keep.md' }),
    } }] }),
  })];
  const independent = { kind: 'content', value: { independent: './keep.md' } };
  for (const url of [
    'project:///a%20b', 'work:///cards/project/a%3F', 'system:///a%2A',
    'tmp:///project/a%23', 'cardwork:///project/public/a%2523',
  ]) {
    expect(project(url)).toEqual([{ kind: 'address', syntax: 'locator', value: url }, independent]);
  }
  for (const url of [
    '/path/to/file', 'relative/file', 'file:///path/to/file', 'record:///project/requirements.md',
    'card:///project', 'other:///path/to/file', 'WORK:///cards/project/a',
    'https://fixture.invalid/?path=tmp%3A%2F%2F%2Fproject%2Fignored',
    'work:///cards/project/%00', 'project:///broken%escape', 'tmp:///project',
    'project:///file#fragment', 'project:///file?query=ignored', { nested: 'tmp:///project/ignored' },
  ]) {
    expect(project(url)).toEqual([independent]);
  }
});

it('projects the workspace resolver result path only on same-row execution, without its derived parent', () => {
  const path = '/native/a ?#%3F${name}*.txt', directory = '/native';
  const data = { kind: 'file', path, directory, independent: './keep.md' };
  const result = (origin: string | undefined, payload: unknown) => [...rowWorkReferences({
    kind: 'tool_result', tool: 'resolve_workspace_url', context_policy: { settlement_origin: origin },
    content: JSON.stringify(payload),
  })];
  const success = { success: true, data, content: [{ type: 'text', text: './result.md' }] };
  const independent = [
    { kind: 'content', value: { independent: './keep.md' } },
    { kind: 'content', value: './result.md' },
  ];
  expect(result('executed', success)).toEqual([
    { kind: 'address', syntax: 'native', value: path }, ...independent,
  ]);
  expect(result('unsupported_tool', success)).toEqual(independent);
  expect(result(undefined, success)).toEqual(independent);
  expect(result('executed', { success: true, data: { kind: 'directory', path: directory } })).toEqual([
    { kind: 'address', syntax: 'native', value: directory }, { kind: 'content', value: {} },
  ]);
  expect(result('executed', { success: false, error: './failure.md', data })).toEqual([
    { kind: 'content', value: './failure.md' }, { kind: 'content', value: data },
  ]);
});

it('projects independent advisory write and Webfetch addresses regardless of execution evidence', () => {
  const data = { saved_as: 'cardwork:///project/public/one%3F', write: {
    kind: 'workspace_file', data: { destination_kind: 'cardwork_url', target: 'cardwork:///project/public/two%2A' },
  }, redacted_url: 'https://fixture.invalid/?selected=tmp%3A%2F%2F%2Fproject%2Fevidence' };
  const result = (tool: string, origin: string | undefined, payload: unknown) =>
    [...rowWorkReferences({ kind: 'tool_result', tool, context_policy: { settlement_origin: origin },
      content: JSON.stringify(payload) })];
  const saved = { kind: 'address', syntax: 'cardwork', value: data.saved_as };
  const target = { kind: 'address', syntax: 'cardwork', value: data.write.data.target };
  const fields = { kind: 'content', value: { independent: './keep.md' } };
  const rest = { kind: 'content', value: { redacted_url: data.redacted_url } };
  const write = { ...data.write.data, independent: './keep.md' };
  for (const origin of ['executed', 'unsupported_tool', undefined]) {
    const projectWrite = (value: unknown) =>
      result('write', origin, { success: true, data: { ...write, target: value } });
    const projectFetch = (saved_as: unknown, value: unknown) =>
      result('webfetch', origin, { success: true, data: { ...data, saved_as,
        write: { ...data.write, data: { ...write, target: value } } } });
    expect(projectWrite(target.value)).toEqual([target, fields]);
    expect(projectFetch(saved.value, target.value)).toEqual([saved, target, fields, rest]);
    for (const bad of [undefined, null, 42, { path: 'tmp:///project/ignored' }]) {
      expect(projectWrite(bad)).toEqual([fields]);
      expect(projectFetch(bad, target.value)).toEqual([target, fields, rest]);
      expect(projectFetch(saved.value, bad)).toEqual([saved, fields, rest]);
    }
  }
  expect(result('webfetch', 'executed', { success: false, error: './independent.md', data }))
    .toEqual([{ kind: 'content', value: './independent.md' }, { kind: 'content', value: data }]);
  expect(result('unrelated', 'executed', { success: true, data }))
    .toEqual([{ kind: 'content', value: data }]);
  expect(result('grep', 'executed', { success: true, data: { matches: { items: [
    { content_hex: 'aabb', offset_bytes: 3 }, { path: data.saved_as, preview: './keep.md' },
  ] } } }).filter(ref => ref.kind === 'address')).toEqual([{ kind: 'address', syntax: 'display', value: data.saved_as }]);
});
