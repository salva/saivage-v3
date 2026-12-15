import { describe, expect, it } from '@jest/globals';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonicalJson, sha256Hex } from '../../src/schemas/index.js';
import { globProject, grepProject, MAX_GREP_LINE_CHARS, MAX_READ_FILE_BYTES, readProject as readWithObservations } from '../../src/tools/project-file-tools.js';
const readProject = async (...args: Parameters<typeof readWithObservations>): Promise<unknown> => (await readWithObservations(...args)).data;
import { DISCOVERY_RESPONSE_MAX_BYTES } from '../../src/contracts/builtin-tool-inputs.js';
import { settledSuccessBytes } from '../../src/contracts/index.js';
import { DiscoveryBudgetTooSmallError, DiscoveryCollectionPositionError, type CollectionPosition } from '../../src/tools/response-packer.js';
import { CardService, initProjectTree } from '../helpers/canonical-project.js';
import { testWorkspaceAuthority } from '../helpers/capability-grants.js';
import { TEST_SELECTED_CONFIG_PATH } from '../helpers/workspace-selected-config.js';

function withTempProject<T>(fn: (projectRoot: string) => Promise<T> | T): Promise<T> | T {
  const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-read-limits-'));
  const result = fn(projectRoot);
  if (result instanceof Promise) return result.finally(() => rmSync(projectRoot, { recursive: true, force: true }));
  rmSync(projectRoot, { recursive: true, force: true });
  return result;
}

function ctx(projectRoot: string) {
  return { authority: testWorkspaceAuthority('card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa'), projectRoot, selectedConfigPath: TEST_SELECTED_CONFIG_PATH, cardId: 'card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa', agentName: 'executor' as const };
}

const envelopeBytes = (data: unknown): number => Buffer.byteLength(canonicalJson({ success: true, data }), 'utf8');
const treeSnapshot = (root: string) => readdirSync(root, { recursive: true, encoding: 'utf8' }).sort().map((path) => {
  const absolute = join(root, path);
  const stat = statSync(absolute);
  return stat.isFile() ? { path, size: stat.size, mtimeMs: stat.mtimeMs, content: readFileSync(absolute).toString('hex') } : { path, directory: true };
});
type GrepMatch = { path: string; line: number; preview: string };
type Line = { line: number; text: string };
type Fragment = { content_hex: string; utf8_bytes: number; offset_bytes: number; next_offset_bytes: number; total_bytes: number };
type ReadLines = { path: string; lines: { total: number; position: CollectionPosition; returned: number; next: CollectionPosition | null; items: Array<Line | Fragment> } };
const range = (start_line: number, end_line: number, page?: CollectionPosition) => ({ kind: 'lines' as const, start_line, end_line, page });
const settledBytes = (data: unknown) => Buffer.byteLength(settledSuccessBytes(data), 'utf8');
const textSlice = (value: unknown): { content: string; utf8_bytes: number; offset_bytes: number; next_offset_bytes: number } => {
  if (typeof value !== 'object' || value === null) throw new Error('expected a text slice');
  return value as { content: string; utf8_bytes: number; offset_bytes: number; next_offset_bytes: number };
};

describe('project file tool read limits', () => {
  it('uses an actual grep hit and returns its exact numbered neighbours, not a preview', async () => withTempProject(async root => {
    const matchedLine = `target ${'λ'.repeat(2500)} tail`;
    writeFileSync(join(root, 'target.txt'), `unselected\n  before  \r\n${matchedLine}\nafter\r\nunselected`);
    const grep = await grepProject(ctx(root), { pattern: 'target ' }) as { matches: { items: GrepMatch[] } };
    const [hit] = grep.matches.items;
    expect(hit).toMatchObject({ path: 'target.txt', line: 3 });
    expect(hit!.preview).toHaveLength(500);
    expect(await readWithObservations(ctx(root), {
      path: hit!.path, read_mode: 'text', position: range(hit!.line - 1, hit!.line + 1),
    })).toEqual({ data: { path: hit!.path, lines: {
      total: 3, returned: 3, position: { item_index: 0, item_byte_offset: 0 }, next: null,
      items: [{ line: 2, text: '  before  ' }, { line: 3, text: matchedLine }, { line: 4, text: 'after' }],
    } }, record_observations: [] });
    expect(await readProject(ctx(root), { path: hit!.path, position: range(3, 3) }))
      .toMatchObject({ lines: { total: 1, next: null, items: [{ line: 3, text: matchedLine }] } });
  }));

  it('interprets only LF and CRLF as separators and clips at the observed EOF', async () => withTempProject(async root => {
    const path = 'source.txt';
    const put = (value: string | Buffer) => writeFileSync(join(root, path), value);
    const read = (position: ReturnType<typeof range>) => readProject(ctx(root), { path, position }) as Promise<ReadLines>;
    put(Buffer.concat([Buffer.from('\uFEFFπ\r\n\nleft\rright'), Buffer.from([0xc3, 0x28]), Buffer.from('\nlast\r')]));
    expect((await read(range(1, Number.MAX_SAFE_INTEGER))).lines).toMatchObject({ total: 4, next: null, items: [
      { line: 1, text: '\uFEFFπ' }, { line: 2, text: '' }, { line: 3, text: 'left\rright�(' }, { line: 4, text: 'last\r' },
    ] });
    put('last\r\n');
    expect((await read(range(2, 99))).lines).toMatchObject({ total: 1, items: [{ line: 2, text: '' }] });
    put('');
    expect((await read(range(1, 2))).lines).toMatchObject({ total: 1, items: [{ line: 1, text: '' }] });
    expect((await read(range(2, 99))).lines).toMatchObject({ total: 0, returned: 0, next: null, items: [] });
    put('\n'.repeat(1_000_000));
    expect((await read(range(999_999, Number.MAX_SAFE_INTEGER, { item_index: 2, item_byte_offset: 0 }))).lines)
      .toMatchObject({ total: 3, next: null, items: [{ line: 1_000_001, text: '' }] });
  }));

  it('reconstructs an escaped multibyte line at a nonzero index across budgets, then reads the following line', async () => withTempProject(async root => {
    const path = 'long-line.txt';
    const body = '🚀 "\\ é \t'.repeat(4000);
    writeFileSync(join(root, path), `not selected\nbefore\n${body}\nafter`);
    const canonical = Buffer.from(canonicalJson({ line: 3, text: body }));
    const caps = [512, 777, 1024, DISCOVERY_RESPONSE_MAX_BYTES];
    let page: CollectionPosition | undefined;
    let offset = 0;
    const chunks: Buffer[] = [];
    const whole: Line[] = [];
    for (let i = 0; i < 100; i += 1) {
      const cap = caps[i % caps.length]!;
      const data = await readProject(ctx(root), { path, position: range(2, 4, page), response_bytes: cap }) as ReadLines;
      expect(settledBytes(data)).toBeLessThanOrEqual(cap);
      expect(data.lines.total).toBe(3);
      expect(data.lines.position).toEqual(page ?? { item_index: 0, item_byte_offset: 0 });
      for (const item of data.lines.items) {
        if ('line' in item) { whole.push(item); continue; }
        const decoded = Buffer.from(item.content_hex, 'hex');
        expect(item.offset_bytes).toBe(offset);
        expect(item.total_bytes).toBe(canonical.length);
        expect(item.next_offset_bytes).toBe(offset + decoded.length);
        expect(item.utf8_bytes).toBe(decoded.length);
        expect(decoded).toEqual(canonical.subarray(offset, item.next_offset_bytes));
        expect(Buffer.from(decoded.toString('utf8'))).toEqual(decoded);
        chunks.push(decoded);
        offset = item.next_offset_bytes;
      }
      page = data.lines.next ?? undefined;
      if (!page) break;
      if (page.item_byte_offset > 0) expect(page).toEqual({ item_index: 1, item_byte_offset: offset });
    }
    expect(page).toBeUndefined();
    expect(whole).toEqual([{ line: 2, text: 'before' }, { line: 4, text: 'after' }]);
    expect(JSON.parse(Buffer.concat(chunks).toString('utf8'))).toEqual({ line: 3, text: body });
  }));

  it('observes current input at a consumed cursor, including invalid and exhausted positions', async () => withTempProject(async root => {
    const path = 'changing.txt';
    const put = (text: string) => writeFileSync(join(root, path), text);
    const read = (position: ReturnType<typeof range>) => readProject(ctx(root), { path, position, response_bytes: 512 }) as Promise<ReadLines>;
    put(`🚀${'x'.repeat(500)}`);
    const first = await read(range(1, 10));
    const next = first.lines.next!;
    expect(next.item_byte_offset).toBeGreaterThan(0);
    const bytes = Buffer.from(canonicalJson({ line: 1, text: `🚀${'x'.repeat(500)}` }));
    for (const offset of [bytes.indexOf(Buffer.from('🚀')) + 1, bytes.length, bytes.length + 1]) {
      await expect(read(range(1, 10, { item_index: 0, item_byte_offset: offset }))).rejects.toThrow(DiscoveryCollectionPositionError);
    }
    await expect(read(range(1, 10, { item_index: 1, item_byte_offset: 1 }))).rejects.toThrow(DiscoveryCollectionPositionError);
    expect((await read(range(1, 10, { item_index: 1, item_byte_offset: 0 }))).lines).toMatchObject({ total: 1, returned: 0, next: null, items: [] });
    put('new short line');
    await expect(read(range(1, 10, next))).rejects.toThrow(DiscoveryCollectionPositionError);
    expect((await read(range(1, 10))).lines.items).toEqual([{ line: 1, text: 'new short line' }]);
  }));

  it('reads just the first and near-end pages of a near-limit line, including a terminal fragment', async () => withTempProject(async root => {
    const path = 'near-limit.txt';
    const bytes = MAX_READ_FILE_BYTES - 1;
    writeFileSync(join(root, path), Buffer.alloc(bytes, 'z'));
    const response_bytes = 512;
    const first = await readProject(ctx(root), { path, position: range(1, 1), response_bytes }) as ReadLines;
    const item = first.lines.items[0] as Fragment;
    expect(first.lines.next).toEqual({ item_index: 0, item_byte_offset: item.next_offset_bytes });
    expect(item.total_bytes).toBe(bytes + Buffer.byteLength(canonicalJson({ line: 1, text: '' })));
    expect(settledBytes(first)).toBeLessThanOrEqual(response_bytes);
    const late = await readProject(ctx(root), { path, position: range(1, 1, { item_index: 0, item_byte_offset: item.total_bytes - 4 }), response_bytes }) as ReadLines;
    expect(late.lines).toMatchObject({ total: 1, next: null, items: [{ content_hex: Buffer.from('zz"}').toString('hex'), utf8_bytes: 4 }] });
    expect(settledBytes(late)).toBeLessThanOrEqual(response_bytes);
  }));

  it('measures oversized file and empty line-page envelopes exactly, including long display paths', async () => withTempProject(async root => {
    const path = join('a'.repeat(210), 'b'.repeat(210), 'source.txt');
    mkdirSync(join(root, path, '..'), { recursive: true });
    const put = (bytes: Buffer | string) => writeFileSync(join(root, path), bytes);
    const read = (response_bytes: number) => readProject(ctx(root), { path, position: range(2, 3), response_bytes });
    put('one');
    const empty = await read(1024);
    expect(empty).toMatchObject({ lines: { total: 0, returned: 0, next: null, items: [] } });
    const assertExactFit = async (candidate: unknown) => {
      const cap = settledBytes(candidate);
      expect(cap).toBeGreaterThan(512);
      await expect(read(cap)).resolves.toEqual(candidate);
      await expect(read(cap - 1)).rejects.toThrow(DiscoveryBudgetTooSmallError);
    };
    await assertExactFit(empty);
    put(Buffer.alloc(MAX_READ_FILE_BYTES + 3, 'a'));
    const oversize = await read(1024);
    expect(oversize).toMatchObject({ path, too_large: true, max_bytes: MAX_READ_FILE_BYTES, total_bytes: MAX_READ_FILE_BYTES + 3, content: null });
    expect(oversize).not.toHaveProperty('lines');
    await assertExactFit(oversize);
    put(Buffer.alloc(32));
    await expect(read(1024)).rejects.toThrow(/binary/);
    put(Buffer.alloc(MAX_READ_FILE_BYTES + 1));
    await expect(read(1024)).rejects.toThrow(/binary/);
  }));
  it('reports the selected accepted author in text and metadata reads without attributing drafts or baselines', async () => withTempProject(async projectRoot => {
    initProjectTree(projectRoot);
    const cards = new CardService(projectRoot);
    const context = { authority: testWorkspaceAuthority(), projectRoot, selectedConfigPath: TEST_SELECTED_CONFIG_PATH, store: cards, cardId: 'project', agentName: 'analyst' as const };
    const path = 'record:///status.md?card=project';
    cards.initializeRecord('project', 'status.md', () => 'baseline report');
    expect(await readProject(context, { path })).toMatchObject({ content_author: null });
    const content = 'captured report';
    const author = { kind: 'action-output' as const, operation: 'shell.run', contract_version: 1 as const,
      provider: { kind: 'builtin' as const, name: 'shell' },
      activation_id: '11111111-1111-4111-8111-111111111111', invocation_id: '22222222-2222-4222-8222-222222222222',
      node_id: 'check', ordinal: 0, process_id: 'proc-123456789abc', outcome: 'failed',
      output: { source: 'command-stdout' as const, size_bytes: Buffer.byteLength(content), sha256: sha256Hex(content) },
      leader_exit: { exit_code: 9, signal: null } };
    cards.acceptRecord('project', 'status.md', content, author);
    for (const metadata_only of [false, true])
      expect(await readProject(context, { path, metadata_only })).toMatchObject({ content_author: author });
    cards.openRecord('project', 'status.md');
    for (const metadata_only of [false, true])
      expect(await readProject(context, { path, metadata_only })).toMatchObject({ content_author: null });
    expect(await readProject(context, { path: `${path}&v=1` })).toMatchObject({ content_author: author });
    const observed = await readWithObservations(context, { path: `${path}&v=1` });
    expect(observed.record_observations).toHaveLength(1);
    expect(observed.record_observations![0]).not.toHaveProperty('author');
  }));
  it('returns small file metadata with sliced path text only', async () => withTempProject(async (projectRoot) => {
    writeFileSync(join(projectRoot, 'notes.txt'), 'hello\nworld', 'utf8');

    const result = await readProject(ctx(projectRoot), { path: 'notes.txt', metadata_only: true }) as Record<string, unknown>;

    expect(result).toEqual({ path: { content: 'notes.txt', utf8_bytes: 9, offset_bytes: 0, next_offset_bytes: 9 }, metadata_only: true, is_directory: false, size: 11, mtime: expect.any(String) });
  }));

  it('returns directory metadata with hidden entries filtered', async () => withTempProject(async (projectRoot) => {
    mkdirSync(join(projectRoot, '.saivage'), { recursive: true });
    mkdirSync(join(projectRoot, 'node_modules'), { recursive: true });
    writeFileSync(join(projectRoot, 'visible.txt'), 'visible', 'utf8');

    const result = await readProject(ctx(projectRoot), { path: '.', metadata_only: true }) as Record<string, unknown>;

    expect(result).toMatchObject({ metadata_only: true, is_directory: true, size: expect.any(Number), mtime: expect.any(String), entries_count: 1 });
    expect(textSlice(result.path).content).toBe('.');
  }));

  it('preserves non-scoped directory read, glob, and grep branches', async () => withTempProject(async (projectRoot) => {
    mkdirSync(join(projectRoot, '.saivage'), { recursive: true });
    mkdirSync(join(projectRoot, 'node_modules'), { recursive: true });
    writeFileSync(join(projectRoot, '.saivage', 'hidden.txt'), 'needle hidden', 'utf8');
    writeFileSync(join(projectRoot, 'node_modules', 'hidden.txt'), 'needle hidden', 'utf8');
    writeFileSync(join(projectRoot, 'visible.txt'), 'needle visible', 'utf8');

    const read = await readProject(ctx(projectRoot), { path: '.' }) as Record<string, unknown>;
    const metadata = await readProject(ctx(projectRoot), { path: '.', metadata_only: true }) as Record<string, unknown>;
    const glob = await globProject(ctx(projectRoot), { directory: '.', pattern: '**/*' }) as { matches: { items: string[] } };
    const grep = await grepProject(ctx(projectRoot), { pattern: 'needle' }) as { matches: { items: Array<{ path: string; preview: string }> } };

    expect(read.path).toBe('.');
    expect(read.total_entries).toBe(1);
    expect(read.entries).toEqual({ total: 1, position: { item_index: 0, item_byte_offset: 0 }, returned: 1, next: null, items: [{ name: 'visible.txt', type: 'file' }] });
    expect(metadata.entries_count).toBe(1);
    expect(glob).toEqual({ matches: { total: 1, position: { item_index: 0, item_byte_offset: 0 }, returned: 1, next: null, items: ['visible.txt'] } });
    expect(grep.matches.items).toEqual([{ path: 'visible.txt', line: 1, preview: 'needle visible' }]);
  }));

  it('matches work directory metadata count to normal listing', async () => withTempProject(async (projectRoot) => {
    mkdirSync(join(projectRoot, '.saivage/work', 'processes', 'proc-1'), { recursive: true });
    writeFileSync(join(projectRoot, '.saivage/work', 'processes', 'proc-1', 'stdout.log'), 'out', 'utf8');

    const listing = await readProject(ctx(projectRoot), { path: 'work:///processes' }) as { total_entries: number };
    const metadata = await readProject(ctx(projectRoot), { path: 'work:///processes', metadata_only: true }) as Record<string, unknown>;

    expect(listing.total_entries).toBeGreaterThan(0);
    expect(metadata.entries_count).toBe(listing.total_entries);
    expect(textSlice(metadata.path).content).toBe('work:///processes');
  }));

  it('matches tmp directory metadata count to normal listing', async () => withTempProject(async (projectRoot) => {
    const tmpDir = join(projectRoot, '.saivage/work', 'cards', 'card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'tmp', 'folder');
    mkdirSync(tmpDir, { recursive: true });
    writeFileSync(join(tmpDir, 'a.txt'), 'a', 'utf8');
    writeFileSync(join(tmpDir, 'b.txt'), 'b', 'utf8');

    const listing = await readProject(ctx(projectRoot), { path: 'tmp:///card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa/folder' }) as { entries: { items: string[]; total: number }; total_entries: number };
    const metadata = await readProject(ctx(projectRoot), { path: 'tmp:///card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa/folder', metadata_only: true }) as Record<string, unknown>;

    expect(listing.total_entries).toBe(2);
    expect(listing.entries).toMatchObject({ total: 2, returned: 2 });
    expect(metadata.entries_count).toBe(listing.total_entries);
    expect(textSlice(metadata.path).content).toBe('.saivage/work/cards/card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa/tmp/folder');
  }));

  it('returns metadata for a file larger than the inline read limit', async () => withTempProject(async (projectRoot) => {
    writeFileSync(join(projectRoot, 'large.txt'), Buffer.alloc(MAX_READ_FILE_BYTES + 1, 'a'));

    const result = await readProject(ctx(projectRoot), { path: 'large.txt', metadata_only: true }) as Record<string, unknown>;

    expect(result).toMatchObject({ metadata_only: true, is_directory: false, size: MAX_READ_FILE_BYTES + 1, mtime: expect.any(String) });
    expect(result).not.toHaveProperty('too_large');
    expect(result).not.toHaveProperty('content');
  }));

  it('returns the too-large refusal without inline content', async () => withTempProject(async (projectRoot) => {
    writeFileSync(join(projectRoot, 'large.txt'), Buffer.alloc(MAX_READ_FILE_BYTES + 1, 'a'));

    const result = await readProject(ctx(projectRoot), { path: 'large.txt' }) as Record<string, unknown>;

    expect(result).toMatchObject({ path: 'large.txt', content: null, total_bytes: MAX_READ_FILE_BYTES + 1, too_large: true, max_bytes: MAX_READ_FILE_BYTES, message: expect.any(String) });
    expect(envelopeBytes(result)).toBeLessThanOrEqual(DISCOVERY_RESPONSE_MAX_BYTES);
  }));

  it('rejects binary files larger than the inline read limit', async () => withTempProject(async (projectRoot) => {
    const content = Buffer.alloc(MAX_READ_FILE_BYTES + 1, 0);
    content.write('not-text');
    writeFileSync(join(projectRoot, 'large.bin'), content);

    await expect(readProject(ctx(projectRoot), { path: 'large.bin' })).rejects.toThrow('Cannot read binary file as text');
  }));

  it('slices a single huge line on UTF-8 boundaries within the byte budget', async () => withTempProject(async (projectRoot) => {
    writeFileSync(join(projectRoot, 'huge-line.txt'), 'x'.repeat(60000), 'utf8');

    const result = await readProject(ctx(projectRoot), { path: 'huge-line.txt' }) as Record<string, unknown>;

    const slice = textSlice(result.content);
    expect(slice.offset_bytes).toBe(0);
    expect(slice.utf8_bytes).toBeGreaterThan(0);
    expect(slice.next_offset_bytes).toBe(slice.utf8_bytes);
    expect(slice.content).toBe('x'.repeat(slice.utf8_bytes));
    expect(result.total_bytes).toBe(60000);
    expect(envelopeBytes(result)).toBeLessThanOrEqual(DISCOVERY_RESPONSE_MAX_BYTES);
  }));

  it('continues a text read exactly at the emitted byte offset', async () => withTempProject(async (projectRoot) => {
    writeFileSync(join(projectRoot, 'lines.txt'), 'a\nb\nc', 'utf8');

    const first = await readProject(ctx(projectRoot), { path: 'lines.txt', response_bytes: 600 }) as Record<string, unknown>;
    expect(textSlice(first.content)).toEqual({ content: 'a\nb\nc', utf8_bytes: 5, offset_bytes: 0, next_offset_bytes: 5 });

    const second = await readProject(ctx(projectRoot), { path: 'lines.txt', position: { kind: 'text', byte_offset: 5 } }) as Record<string, unknown>;
    expect(textSlice(second.content)).toEqual({ content: '', utf8_bytes: 0, offset_bytes: 5, next_offset_bytes: 5 });
  }));

  it('pages a large text file through byte offsets without exceeding the envelope', async () => withTempProject(async (projectRoot) => {
    const payload = Array.from({ length: 2000 }, () => 'x'.repeat(200)).join('\n');
    writeFileSync(join(projectRoot, 'many-lines.txt'), payload, 'utf8');

    let offset = 0;
    const slices: string[] = [];
    for (;;) {
      const result = await readProject(ctx(projectRoot), { path: 'many-lines.txt', response_bytes: 2048, position: { kind: 'text', byte_offset: offset } }) as Record<string, unknown>;
      expect(envelopeBytes(result)).toBeLessThanOrEqual(2048);
      const slice = textSlice(result.content);
      expect(slice.offset_bytes).toBe(offset);
      slices.push(slice.content);
      if (slice.next_offset_bytes >= (result.total_bytes as number)) break;
      offset = slice.next_offset_bytes;
    }

    expect(slices.join('')).toBe(payload);
  }));

  it('keeps every read branch inside the exact envelope budget', async () => withTempProject(async (projectRoot) => {
    writeFileSync(join(projectRoot, 'small.txt'), 'abc', 'utf8');
    const small = await readProject(ctx(projectRoot), { path: 'small.txt' }) as Record<string, unknown>;
    expect(textSlice(small.content).content).toBe('abc');
    expect(small.size).toBe(3);
    expect(envelopeBytes(small)).toBeLessThanOrEqual(DISCOVERY_RESPONSE_MAX_BYTES);

    const unicode = 'título ✓ — ' + 'é'.repeat(40000);
    writeFileSync(join(projectRoot, 'unicode.txt'), unicode, 'utf8');
    const unicodeRead = await readProject(ctx(projectRoot), { path: 'unicode.txt', response_bytes: 700 }) as Record<string, unknown>;
    const slice = textSlice(unicodeRead.content);
    expect(envelopeBytes(unicodeRead)).toBeLessThanOrEqual(700);
    expect(unicode.startsWith(slice.content)).toBe(true);
    expect(slice.next_offset_bytes).toBeLessThan(unicodeRead.total_bytes as number);
  }));

  it('rejects a path/position-kind mismatch as input validation', async () => withTempProject(async (projectRoot) => {
    writeFileSync(join(projectRoot, 'small.txt'), 'abc', 'utf8');
    mkdirSync(join(projectRoot, 'dir'), { recursive: true });

    await expect(readProject(ctx(projectRoot), { path: 'small.txt', position: { kind: 'collection', item_index: 0, item_byte_offset: 0 } })).rejects.toThrow(/requires a text position/);
    await expect(readProject(ctx(projectRoot), { path: 'dir', position: { kind: 'text', byte_offset: 0 } })).rejects.toThrow(/requires a collection position/);
  }));

  it('pages wide directories through stateless collection positions', async () => withTempProject(async (projectRoot) => {
    for (let index = 0; index < 120; index += 1) writeFileSync(join(projectRoot, `entry-${String(index).padStart(3, '0')}.txt`), 'x', 'utf8');

    const first = await readProject(ctx(projectRoot), { path: '.', response_bytes: 700 }) as { entries: { total: number; returned: number; next: { item_index: number; item_byte_offset: number } | null; items: string[] }; total_entries: number };
    expect(first.total_entries).toBe(120);
    expect(first.entries.returned).toBeLessThan(120);
    expect(first.entries.next).toEqual({ item_index: first.entries.returned, item_byte_offset: 0 });

    let position = first.entries.next;
    let seen = first.entries.items.length;
    while (position !== null) {
      const page = await readProject(ctx(projectRoot), { path: '.', response_bytes: 700, position: { kind: 'collection', item_index: position.item_index, item_byte_offset: position.item_byte_offset } }) as { entries: { returned: number; next: { item_index: number; item_byte_offset: number } | null; items: string[] } };
      seen += page.entries.returned;
      position = page.entries.next;
    }
    expect(seen).toBe(120);
  }));

  it('caps work reads by the exact envelope without altering ordinary text', async () => withTempProject(async (projectRoot) => {
    mkdirSync(join(projectRoot, '.saivage/work', 'processes', 'proc-1'), { recursive: true });
    const line = Array.from({ length: 16 }, () => 'token=x').join(' ');
    const source = Array.from({ length: 2000 }, () => line).join('\n');
    writeFileSync(join(projectRoot, '.saivage/work', 'processes', 'proc-1', 'stdout.log'), source, 'utf8');

    const result = await readProject(ctx(projectRoot), { path: 'work:///processes/proc-1/stdout.log', response_bytes: 4096 }) as Record<string, unknown>;

    const slice = textSlice(result.content);
    expect(slice.content).toBe(source.slice(0, slice.utf8_bytes));
    expect(envelopeBytes(result)).toBeLessThanOrEqual(4096);
  }));

  it('streams files larger than the inline read limit and finds matches beyond it', async () => withTempProject(async (projectRoot) => {
    const beforeMatch = Buffer.from('a\n'.repeat(Math.ceil(MAX_READ_FILE_BYTES / 2) + 1));
    writeFileSync(join(projectRoot, 'oversized.txt'), Buffer.concat([beforeMatch, Buffer.from('needle beyond inline limit\n')]));

    const result = await grepProject(ctx(projectRoot), { path: 'oversized.txt', pattern: 'needle beyond' });

    expect(result).toMatchObject({ matches: { items: [{ path: 'oversized.txt', line: Math.ceil(MAX_READ_FILE_BYTES / 2) + 2, preview: 'needle beyond inline limit' }] }, content_truncated: false, max_line_chars: MAX_GREP_LINE_CHARS });
  }));

  it('has no whole-file synchronous read in the grep scanner', () => {
    const source = readFileSync(join(process.cwd(), 'src/tools/project-file-tools.ts'), 'utf8');
    const scanner = source.slice(source.indexOf('async function scanFile'), source.indexOf('export async function editProject'));

    expect(scanner).toContain('createReadStream');
    expect(scanner).not.toContain('readFileSync');
  });

  it('decodes tokens and newline delimiters split across stream chunks', async () => withTempProject(async (projectRoot) => {
    const chunkPrefix = 'a\n'.repeat(32767);
    writeFileSync(join(projectRoot, 'token-boundary.txt'), Buffer.concat([Buffer.from(`${chunkPrefix}x`), Buffer.from('éneedle\n')]));
    writeFileSync(join(projectRoot, 'newline-boundary.txt'), `${chunkPrefix}x\r\nneedle-final`, 'utf8');

    const token = await grepProject(ctx(projectRoot), { path: 'token-boundary.txt', pattern: 'xéneedle' });
    const newline = await grepProject(ctx(projectRoot), { path: 'newline-boundary.txt', pattern: 'needle-final' });

    expect(token).toMatchObject({ matches: { items: [{ line: 32768, preview: 'xéneedle' }] }, content_truncated: false });
    expect(newline).toMatchObject({ matches: { items: [{ line: 32769, preview: 'needle-final' }] }, content_truncated: false });
  }));

  it('counts CRLF and final unterminated lines accurately', async () => withTempProject(async (projectRoot) => {
    writeFileSync(join(projectRoot, 'lines.txt'), 'first\r\nneedle two\r\nthird\nneedle final', 'utf8');

    const result = await grepProject(ctx(projectRoot), { path: 'lines.txt', pattern: 'needle' });

    expect(result).toEqual({
      matches: { total: 2, position: { item_index: 0, item_byte_offset: 0 }, returned: 2, next: null, items: [
        { path: 'lines.txt', line: 2, preview: 'needle two' },
        { path: 'lines.txt', line: 4, preview: 'needle final' },
      ] },
      content_truncated: false,
      max_line_chars: MAX_GREP_LINE_CHARS,
    });
  }));

  it('searches only an overlong line prefix and reports truthful truncation metadata', async () => withTempProject(async (projectRoot) => {
    const prefix = `prefix-needle-${'x'.repeat(MAX_GREP_LINE_CHARS)}`;
    writeFileSync(join(projectRoot, 'overlong.txt'), `${prefix}-suffix-needle`, 'utf8');

    const prefixResult = await grepProject(ctx(projectRoot), { path: 'overlong.txt', pattern: 'prefix-needle' }) as Record<string, unknown>;
    const suffixResult = await grepProject(ctx(projectRoot), { path: 'overlong.txt', pattern: 'suffix-needle' }) as Record<string, unknown>;

    expect(prefixResult).toMatchObject({
      matches: { items: [{ path: 'overlong.txt', line: 1, preview: expect.stringMatching(/^prefix-needle-/) }] },
      content_truncated: true,
      max_line_chars: MAX_GREP_LINE_CHARS,
    });
    expect((((prefixResult.matches as { items: Array<{ preview: string }> }).items)[0]!.preview)).toHaveLength(500);
    expect(suffixResult).toEqual({ matches: { total: 0, position: { item_index: 0, item_byte_offset: 0 }, returned: 0, next: null, items: [] }, content_truncated: true, max_line_chars: MAX_GREP_LINE_CHARS });
  }));

  it('scans completely while retaining only the contiguous max_results window', async () => withTempProject(async (projectRoot) => {
    writeFileSync(join(projectRoot, 'a-match.txt'), 'needle one\nneedle two', 'utf8');
    writeFileSync(join(projectRoot, 'z-match.txt'), 'needle three', 'utf8');

    const first = await grepProject(ctx(projectRoot), { pattern: 'needle', max_results: 1 }) as { matches: { total: number; items: GrepMatch[]; next: { item_index: number; item_byte_offset: number } } };
    const second = await grepProject(ctx(projectRoot), { pattern: 'needle', max_results: 1, position: first.matches.next }) as { matches: { total: number; items: GrepMatch[] } };
    expect(first.matches).toMatchObject({ total: 3, items: [{ preview: 'needle one' }], next: { item_index: 1, item_byte_offset: 0 } });
    expect(second.matches).toMatchObject({ total: 3, items: [{ preview: 'needle two' }] });
  }));

  // The 1002-file packing and byte-pagination workload needs headroom under parallel validation contention.
  it('reports exact totals beyond the count window and reconstructs an oversized glob item from global positions', async () => withTempProject(async (projectRoot) => {
    for (let index = 0; index < 1002; index += 1) writeFileSync(join(projectRoot, `item-${String(index).padStart(4, '0')}.txt`), 'x');
    const counted = await globProject(ctx(projectRoot), { directory: '.', pattern: '*.txt', max_results: 1000 }) as { matches: { total: number; returned: number; next: { item_index: number; item_byte_offset: number } } };
    expect(counted.matches).toMatchObject({ total: 1002, returned: 1000, next: { item_index: 1000, item_byte_offset: 0 } });

    const segments = ['a'.repeat(180), 'b'.repeat(180), 'c'.repeat(180)];
    const directory = join(projectRoot, ...segments);
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, '🚀.txt'), 'x');
    const expected = [...segments, '🚀.txt'].join('/');
    let position: { item_index: number; item_byte_offset: number } | undefined;
    const decoded: Buffer[] = [];
    for (;;) {
      const result = await globProject(ctx(projectRoot), { directory: segments[0]!, pattern: '**/*.txt', max_results: 1, response_bytes: 512, position }) as { matches: { total: number; next: { item_index: number; item_byte_offset: number } | null; items: Array<{ content_hex: string; utf8_bytes: number }> } };
      expect(envelopeBytes(result)).toBeLessThanOrEqual(512);
      expect(result.matches.total).toBe(1);
      const slice = result.matches.items[0]!;
      const bytes = Buffer.from(slice.content_hex, 'hex');
      expect(bytes).toHaveLength(slice.utf8_bytes);
      decoded.push(bytes);
      position = result.matches.next ?? undefined;
      if (!position) break;
    }
    expect(JSON.parse(Buffer.concat(decoded).toString('utf8'))).toBe(expected);
  }), 30_000);

  it('skips binary head samples and continues to later text files', async () => withTempProject(async (projectRoot) => {
    writeFileSync(join(projectRoot, 'a-binary.bin'), Buffer.from([0, 1, 2, 3, 110, 101, 101, 100, 108, 101]));
    writeFileSync(join(projectRoot, 'b-text.txt'), 'needle text', 'utf8');

    const result = await grepProject(ctx(projectRoot), { pattern: 'needle' });

    expect(result).toMatchObject({ matches: { total: 1, items: [{ path: 'b-text.txt', line: 1, preview: 'needle text' }] }, content_truncated: false });
  }));

  it('returns exact streamed work grep previews with path and line', async () => withTempProject(async (projectRoot) => {
    const workDir = join(projectRoot, '.saivage/work', 'processes', 'proc-1');
    mkdirSync(workDir, { recursive: true });
    const line = 'Authorization: Bearer invented-fixture needle';
    writeFileSync(join(workDir, 'stdout.log'), `ordinary output\n${line}\n`, 'utf8');

    const result = await grepProject(ctx(projectRoot), { path: 'work:///processes/proc-1/stdout.log', pattern: 'Authorization' });

    expect(result).toEqual({
      matches: { total: 1, position: { item_index: 0, item_byte_offset: 0 }, returned: 1, next: null, items: [{ path: 'work:///processes/proc-1/stdout.log', line: 2, preview: line }] },
      content_truncated: false,
      max_line_chars: MAX_GREP_LINE_CHARS,
    });
  }));

  it.each(['global', 'card'] as const)('continues %s tmp searches and ranges with known URLs, not private displays', async scope => withTempProject(async projectRoot => {
    const caller = scope === 'card' ? ctx(projectRoot) : {
      projectRoot, selectedConfigPath: TEST_SELECTED_CONFIG_PATH,
      authority: testWorkspaceAuthority(null), agentName: 'analyst' as const,
    };
    const directory = 'tmp:///card-a/search';
    const path = `${directory}/known%3F%23.txt`;
    const display = '.saivage/work/cards/card-a/tmp/search/known?#.txt';
    mkdirSync(join(projectRoot, '.saivage/work/cards/card-a/tmp/search'), { recursive: true });
    const text = `needle ${'λ'.repeat(250)}`;
    writeFileSync(join(projectRoot, display), `before\n${text}\nafter`);
    expect(await globProject(caller, { directory, pattern: '*.txt' }))
      .toMatchObject({ matches: { items: [display] } });
    const grep = (path: string) => grepProject(caller, { path, pattern: 'needle' }) as Promise<{ matches: { items: GrepMatch[] } }>;
    const walked = await grep(directory);
    expect(walked.matches.items).toEqual([{ path: display, line: 2, preview: text }]);
    expect(await grep(path)).toEqual(walked);
    const hit = walked.matches.items[0]!;
    const position = range(hit.line - 1, hit.line + 1);
    await expect(readProject(caller, { path: hit.path, position })).rejects.toThrow(/blocked/);
    const first = await readProject(caller, { path, position, response_bytes: 512 }) as ReadLines;
    expect(first).toMatchObject({ path: display, lines: {
      total: 3, items: [{ line: 1, text: 'before' }], next: { item_index: 1, item_byte_offset: 0 },
    } });
    expect(await readProject(caller, { path, position: { ...position, page: first.lines.next! }, response_bytes: 1024 }))
      .toMatchObject({ path: display, lines: {
        position: first.lines.next, next: null, items: [{ line: 2, text }, { line: 3, text: 'after' }],
      } });
  }));

  it('searches project, tmp, work, system, and effective declared-record scopes through the same page contract', async () => withTempProject(async (projectRoot) => {
    initProjectTree(projectRoot);
    const cardId = 'card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const scopedRoots = [
      { directory: 'project:///project-scope', absolute: join(projectRoot, 'project-scope'), expected: 'project-scope/match.txt' },
      { directory: `tmp:///${cardId}/tmp-scope`, absolute: join(projectRoot, '.saivage/work/cards', cardId, 'tmp', 'tmp-scope'), expected: `.saivage/work/cards/${cardId}/tmp/tmp-scope/match.txt` },
      { directory: 'work:///tmp/stash/work-scope', absolute: join(projectRoot, '.saivage/work/tmp/stash/work-scope'), expected: 'work:///tmp/stash/work-scope/match.txt' },
    ];
    for (const fixture of scopedRoots) {
      mkdirSync(fixture.absolute, { recursive: true });
      writeFileSync(join(fixture.absolute, 'match.txt'), 'needle scoped', 'utf8');
      const before = treeSnapshot(projectRoot);
      const glob = await globProject(ctx(projectRoot), { directory: fixture.directory, pattern: '**/*.txt' }) as { matches: { items: string[] } };
      const grep = await grepProject(ctx(projectRoot), { path: fixture.directory, pattern: 'needle' }) as { matches: { items: GrepMatch[] } };
      expect(glob.matches.items).toEqual([fixture.expected]);
      expect(grep.matches.items).toEqual([{ path: fixture.expected, line: 1, preview: 'needle scoped' }]);
      expect(treeSnapshot(projectRoot)).toEqual(before);
    }

    const systemRoot = join(projectRoot, 'system-scope');
    mkdirSync(systemRoot, { recursive: true });
    writeFileSync(join(systemRoot, 'match.txt'), 'needle system', 'utf8');
    const beforeSystem = treeSnapshot(projectRoot);
    const systemDirectory = `system:///${systemRoot.replace(/^\/+/, '')}`;
    const systemPath = `${systemDirectory}/match.txt`;
    expect((await globProject(ctx(projectRoot), { directory: systemDirectory, pattern: '**/*.txt' }) as { matches: { items: string[] } }).matches.items).toEqual([systemPath]);
    expect((await grepProject(ctx(projectRoot), { path: systemDirectory, pattern: 'needle' }) as { matches: { items: GrepMatch[] } }).matches.items).toEqual([{ path: systemPath, line: 1, preview: 'needle system' }]);
    expect(treeSnapshot(projectRoot)).toEqual(beforeSystem);

    const cards = new CardService(projectRoot);
    const child = cards.create({ type: 'goal', parent: 'project', title: 'Search records', bootstrap_content: 'needle brief', created_by: 'analyst' });
    const recordContext = { ...ctx(projectRoot), store: cards };
    const recordRoot = `record:///${child.id}`;
    const recordPath = `record:///brief.md?card=${encodeURIComponent(child.id)}`;
    const beforeRecord = treeSnapshot(projectRoot);
    expect((await globProject(recordContext, { directory: recordRoot, pattern: '*.md' }) as { matches: { items: string[] } }).matches.items).toEqual([recordPath]);
    expect((await grepProject(recordContext, { path: recordRoot, pattern: 'needle' }) as { matches: { items: GrepMatch[] } }).matches.items).toEqual([{ path: recordPath, line: 1, preview: 'needle brief' }]);
    expect(treeSnapshot(projectRoot)).toEqual(beforeRecord);
  }));
});
