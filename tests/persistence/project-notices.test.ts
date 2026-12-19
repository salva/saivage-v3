import { afterEach, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import {
  appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  isSafeWorkDeletionExample, publishProjectBroadcast, publishWorkDeletionNotices,
} from '../../src/persistence/index.js';
import { noticeCursorFile, projectNoticesFile } from '../../src/persistence/layout.js';
import { publishProjectNoticeCursor, selectProjectNotices } from '../../src/persistence/session-api.js';
import { projectNoticeBodySchema } from '../../src/schemas/index.js';

const planner = 'agent:planner:card-a';
const global = 'agent:analyst:global';
const deletion = {
  card_id: 'card-a', deleted_count: 2, deleted_logical_bytes: 0,
  examples: ['tmp/a "quoted" file'], omitted_count: 1,
};
const roots: string[] = [];
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'notices-'));
  roots.push(root);
  const file = projectNoticesFile(root);
  const cursor = noticeCursorFile(root, planner);
  mkdirSync(dirname(file), { recursive: true });
  mkdirSync(dirname(cursor), { recursive: true });
  return { root, file, cursor };
}
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true });
});

describe('lazy project notices', () => {
  it('uses flattened publication order, exact audiences and independent lazy progress', () => {
    const { root, file, cursor } = fixture();
    expect(file).toBe(join(root, '.saivage/agents/project-notices.jsonl'));
    expect(cursor).toBe(join(root, '.saivage/cards/project/children/a/conversations/planner/notice-cursor.json'));
    expect(noticeCursorFile(root, global)).toBe(join(root, '.saivage/agents/conversations/analyst/notice-cursor.json'));
    expect(selectProjectNotices(root, planner)).toBeNull();
    expect(existsSync(file)).toBe(false);
    const body = '  repeat\n🙂 ';
    const first = publishProjectBroadcast(root, body);
    expect(first).toEqual({ published: true, notice_id: expect.any(String), created_at: expect.any(String) });
    const prefix = readFileSync(file, 'utf8');
    expect(prefix.endsWith('\n')).toBe(true);
    expect(JSON.parse(prefix)).toEqual({
      version: 1, type: 'project-notices',
      rows: [{ id: first.notice_id, kind: 'broadcast', created_at: first.created_at, body }],
    });
    publishWorkDeletionNotices(root, [{ ...deletion, card_id: 'project' }, deletion]);
    const last = publishProjectBroadcast(root, body);
    expect(last.notice_id).not.toBe(first.notice_id);
    const feed = readFileSync(file, 'utf8');
    expect(feed.startsWith(prefix)).toBe(true);
    expect(feed.split('\n')).toHaveLength(4);
    const selection = selectProjectNotices(root, planner)!;
    expect(JSON.parse(selection.data)).toEqual({ more: false, rows: [
      { kind: 'broadcast', sequence: 1, created_at: first.created_at, body },
      { kind: 'work_deleted', sequence: 3, created_at: expect.any(String),
        deleted_count: 2, deleted_logical_bytes: 0, examples: deletion.examples, omitted_count: 1 },
      { kind: 'broadcast', sequence: 4, created_at: last.created_at, body },
    ] });
    expect(existsSync(cursor)).toBe(false);
    publishProjectNoticeCursor(root, selection.position);
    expect(JSON.parse(readFileSync(cursor, 'utf8'))).toEqual({
      format_version: 1, kind: 'notice-cursor', session_id: planner, sequence: 4, notice_id: last.notice_id,
    });
    expect(selectProjectNotices(root, planner)).toBeNull();
    expect(selectProjectNotices(root, 'agent:executor:card-a')!.data).toEqual(selection.data);
    for (const session of [global, 'agent:oversight:global', 'agent:planner:card-b', 'agent:planner:project'] as const) {
      const { rows } = JSON.parse(selectProjectNotices(root, session)!.data);
      expect(rows.map((row: { sequence: number }) => row.sequence)).toEqual(
        session === 'agent:planner:project' ? [1, 2, 4] : [1, 4],
      );
    }
    expect(existsSync(dirname(noticeCursorFile(root, global)))).toBe(false);
    publishWorkDeletionNotices(root, [{ ...deletion, card_id: 'card-b' }]);
    expect(selectProjectNotices(root, planner)).toBeNull();
    publishProjectBroadcast(root, 'next');
    publishProjectNoticeCursor(root, selectProjectNotices(root, planner)!.position);
    expect(JSON.parse(readFileSync(cursor, 'utf8')).sequence).toBe(6);
  });

  it('bounds contiguous rendered data by escaped UTF-8 bytes and applicable row count', () => {
    const { root } = fixture();
    const body = '\0'.repeat(1024);
    for (const message of [body, '界'.repeat(1024), ...Array<string>(8).fill('small')])
      publishProjectBroadcast(root, message);
    for (const [sequence, more] of [[1, true], [9, true], [10, false]] as const) {
      const batch = selectProjectNotices(root, planner)!;
      expect(Buffer.byteLength(batch.data)).toBeLessThanOrEqual(8192);
      expect(batch.position.sequence).toBe(sequence);
      expect(JSON.parse(batch.data).more).toBe(more);
      publishProjectNoticeCursor(root, batch.position);
    }
    expect(selectProjectNotices(root, planner)).toBeNull();
  });

  it('preserves accepted UTF-16 text and rejects invalid bodies before first publication', () => {
    const { root, file } = fixture();
    const body = '🙂'.repeat(512);
    expect(projectNoticeBodySchema.parse(body)).toBe(body);
    for (const bad of ['', '\t \n', 'x\uD800', '\uDFFF', body + 'a']) {
      expect(projectNoticeBodySchema.safeParse(bad).success).toBe(false);
      expect(() => publishProjectBroadcast(root, bad)).toThrow('Project notice operation failed.');
    }
    expect(existsSync(file)).toBe(false);
  });

  it('rejects unsafe examples, inconsistent summaries and repeated owners', () => {
    const { root, file } = fixture();
    expect(isSafeWorkDeletionExample('é'.repeat(64))).toBe(true);
    for (const path of [
      '', '/absolute', '../a', 'tmp/./a', 'tmp//a', 'tmp/a\\b', 'C:/file', 'a\nb', 'a\u202eb',
      'é'.repeat(65), 'd/.env/file', 'a/file.key', 'x/.git/objects/y', 'tmp/.saivage/saivage.yaml',
      'a/.config/gcloud/x', 'd/.ssh/x', 'd/credentials/x', 'tmp/ambiguous ', 'a\uD800',
    ]) expect(isSafeWorkDeletionExample(path)).toBe(false);
    for (const invalid of [
      { card_id: 'invalid' }, { deleted_count: 0 }, { deleted_logical_bytes: -1 },
      { deleted_logical_bytes: Number.MAX_SAFE_INTEGER + 1 }, { omitted_count: 0 },
      { examples: ['d/.env'] }, { examples: ['same', 'same'], omitted_count: 0 },
      { examples: ['a', 'b', 'c', 'd', 'e', 'f'], deleted_count: 7 }, { extra: 'invalid' },
    ]) expect(() => publishWorkDeletionNotices(root, [{ ...deletion, ...invalid }])).toThrow();
    expect(() => publishWorkDeletionNotices(root, [deletion, deletion])).toThrow();
    expect(existsSync(file)).toBe(false);
  });

  it('never salvages invalid complete data or discloses rejected input', () => {
    const { root, file } = fixture();
    publishProjectBroadcast(root, 'test');
    const prefix = readFileSync(file, 'utf8');
    const envelope = JSON.parse(prefix);
    const row = { ...envelope.rows[0], id: randomUUID() };
    const loss = { ...deletion, kind: 'work_deleted', id: randomUUID(), created_at: row.created_at };
    for (const bad of [
      envelope, { ...envelope, rows: [] }, { ...envelope, version: 2 }, { ...envelope, type: 'rows' },
      { ...envelope, extra: true }, ...[
        [row, loss], [{ ...row, kind: 'unknown' }], [{ ...row, card_id: 'project' }],
        [{ ...row, body: ' ' }], [{ ...row, id: 'invalid' }], [{ ...row, created_at: 'invalid' }],
        [loss, { ...loss, id: randomUUID() }], [{ ...loss, examples: ['.env'] }],
      ].map((rows) => ({ ...envelope, rows })),
    ]) {
      const bytes = `${prefix}${JSON.stringify(bad)}\npartial`;
      writeFileSync(file, bytes);
      expect(() => selectProjectNotices(root, planner)).toThrow();
      expect(() => publishProjectBroadcast(root, 'next')).toThrow();
      expect(() => publishWorkDeletionNotices(root, [deletion])).toThrow();
      expect(readFileSync(file, 'utf8')).toBe(bytes);
    }
    const invalidUtf8 = Buffer.from(prefix);
    invalidUtf8[invalidUtf8.indexOf('test')] = 255;
    for (const bytes of ['', 'no prefix', `${prefix}\n`, `${prefix}private-sentinel\n`, invalidUtf8]) {
      writeFileSync(file, bytes);
      let failed: unknown;
      try { selectProjectNotices(root, planner); } catch (error) { failed = error; }
      expect(failed).toEqual(new Error('Project notice operation failed.'));
      expect((failed as Error).cause).toBeUndefined();
    }
  });

  it('refuses torn GC input but truncates after a valid prefix for ordinary reads and publication', () => {
    const { root, file } = fixture();
    publishWorkDeletionNotices(root, [deletion]);
    const prefix = readFileSync(file);
    appendFileSync(file, Buffer.from([0xff]));
    expect(() => publishWorkDeletionNotices(root, [deletion])).toThrow();
    expect(readFileSync(file)).toEqual(Buffer.concat([prefix, Buffer.from([0xff])]));
    expect(selectProjectNotices(root, planner)!.position.sequence).toBe(1);
    expect(readFileSync(file)).toEqual(prefix);
    appendFileSync(file, 'unfinished');
    publishProjectBroadcast(root, 'next');
    expect(selectProjectNotices(root, planner)!.position.sequence).toBe(2);
  });

  it('requires an exact applicable cursor even if the feed is absent', () => {
    const { root, file, cursor } = fixture();
    publishProjectBroadcast(root, 'first');
    const { position } = selectProjectNotices(root, planner)!;
    publishWorkDeletionNotices(root, [{ ...deletion, card_id: 'project' }]);
    const other = selectProjectNotices(root, 'agent:planner:project')!.position;
    for (const change of [
      { session_id: global }, { sequence: 0 }, { sequence: 3 }, { notice_id: randomUUID() },
      { ...other, session_id: planner }, { format_version: 2 }, { kind: 'other' }, { extra: true },
    ]) {
      writeFileSync(cursor, JSON.stringify({ ...position, ...change }));
      expect(() => selectProjectNotices(root, planner)).toThrow();
    }
    writeFileSync(cursor, Buffer.from([0xff]));
    expect(() => selectProjectNotices(root, planner)).toThrow();
    writeFileSync(cursor, JSON.stringify(position));
    rmSync(file);
    expect(() => selectProjectNotices(root, planner)).toThrow();
  });
});
