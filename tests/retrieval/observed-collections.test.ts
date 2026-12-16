import { afterEach, describe, expect, it, jest } from '@jest/globals';
import * as fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { CardService } from '../../src/cards/store-api.js';
import type { ObservedResult } from '../../src/contracts/observed-collections.js';

const shapedMetadata = new Map<string, string>();
jest.unstable_mockModule('node:fs', () => ({
  ...fs,
  realpathSync: (path: string) => shapedMetadata.get(path) ?? fs.realpathSync(path),
}));
const { createObservedCollections } = await import('../../src/retrieval/observed-collections.js');
const { queryObservedCollectionsInputSchema } = await import('../../src/contracts/observed-collections.js');
const { XERJ_MODEL_FILES, XERJ_MODEL_REVISION } = await import('../../src/retrieval/collection-definitions.js');
const { retrievalToolBinders } = await import('../../src/tools/retrieval-provider.js');
const { invokeTool } = await import('../../src/tools/invocation.js');
const { settleToolActionOutcome } = await import('../../src/contracts/index.js');
const { bindToolProvider } = await import('../helpers/bind-tool-provider.js');
const { buildInvocationSurfaceFixture } = await import('../helpers/invocation-surface-fixture.js');
const { invokeBoundObservation } = await import('../helpers/invoke-bound-observation.js');

const roots: string[] = []; const servers: Server[] = [];
afterEach(async () => {
  shapedMetadata.clear();
  for (const server of servers.splice(0)) { server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); }
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const purpose = 'Useful references; api_key=INERT_PURPOSE';
const excerptPrefix = 'api_key=synthetic-secret-canary\n';
const signal = () => new AbortController().signal;
type ScriptedIndex = {
  properties: Record<string, { type: string }>;
  pages: Partial<Record<'lexical' | 'body' | 'impl' | 'text', Record<string, unknown>[] | 'error' | { onStall(): void }>>;
};
async function fixture(options: {
  views?: { name: string; purpose: string }[];
  failCatalog?: boolean;
  indexes?: ScriptedIndex[];
  wrongRoot?: boolean; neural?: boolean; failNeural?: boolean; forbidden?: boolean; oversized?: boolean; stall?: boolean;
  carrier?: 'body' | 'text'; contents?: Record<string, unknown>[];
  properties?: Record<string, { type: string }>;
  destinations?: string[]; stallPhase?: 'catalog' | 'mapping' | 'search';
  rootDirectory?: '.';
  guides?: boolean;
  include?: string[];
} = {}) {
  const root = mkdtempSync(join(tmpdir(), 'observed-query-')); roots.push(root);
  const directory = options.rootDirectory ?? 'docs';
  const member = directory === '.' ? 'docs/allowed.md' : 'allowed.md';
  const selectedConfigPath = join(root, 'selected.yaml');
  const caller = { selectedConfigPath, resolveReadablePath: (path: string) => path };
  mkdirSync(join(root, '.saivage/config'), { recursive: true }); mkdirSync(join(root, 'docs'));
  writeFileSync(join(root, 'docs/allowed.md'), 'Current source, not reread for indexed excerpt.');
  writeFileSync(selectedConfigPath, 'INERT_CONFIG');
  const requests: { method: string; path: string; authorization: string | undefined; body: any }[] = [];
  const indexes = new Map<string, ScriptedIndex>(options.indexes?.map((script, i) => [`index-${i}`, script]));
  const searches: { index: string; field: string; size: number; k?: number; returned: number | null }[] = [];
  const prefix = `sv-v2-${'a'.repeat(32)}`;
  let stalled = false;
  const server = createServer(async (req, res) => {
    const parts: Buffer[] = []; for await (const part of req) parts.push(Buffer.from(part));
    const body = parts.length ? JSON.parse(Buffer.concat(parts).toString()) : null;
    requests.push({ method: req.method!, path: req.url!, authorization: req.headers.authorization, body });
    const index = req.url!.split('/')[1]!;
    const script = indexes.get(index);
    const phase = req.url === '/autoindex-catalog/_search' ? 'catalog' : req.url?.endsWith('/_mapping') ? 'mapping' : 'search';
    if (!stalled && options.stallPhase === phase) {
      stalled = true; res.writeHead(200, { 'Content-Type': 'application/json' }); res.write('{'); return;
    }
    const hits = (rows: Record<string, unknown>[]) => ({ hits: { hits: rows.map((_source, i) => ({ _id: String(i), _source })) } });
    const members = (contents: Record<string, unknown>[]) => hits(contents.map((content, i) => ({
      ax_path: 'excluded.md', ax_paths: options.forbidden ? ['.env'] : ['excluded.md', member],
      ax_file: `axf2-${'a'.repeat(32)}-123`, ax_locator: `b${i}`, start_line: 1, end_line: 9,
      ...content,
    })));
    let value: unknown;
    if (req.url === '/autoindex-catalog/_search') {
      if (options.failCatalog) { res.statusCode = 500; res.end(); return; }
      const run = JSON.stringify(body.query).includes('"run"');
      value = hits(run ? [{ run_id: 'run-1', prefix, root: options.wrongRoot ? '/another-project/docs' : join(root, directory) }]
        : (options.indexes ? [...indexes.keys()] : options.destinations ?? ['native-nested-elected'])
          .map(index_name => ({ index_name, run_id: 'run-1' })));
    } else if (script && req.url === `/${index}/_mapping`) {
      value = { [index]: { mappings: { properties: script.properties } } };
    } else if (script && req.url === `/${index}/_search`) {
      const field: keyof ScriptedIndex['pages'] = body.query.semantic?.field ?? 'lexical';
      const page = script.pages[field] ?? [];
      searches.push({ index, field, size: body.size, k: body.query.semantic?.k, returned: Array.isArray(page) ? page.length : null });
      if (page === 'error') { res.statusCode = 500; res.end(); return; }
      if (!Array.isArray(page)) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.write('{', () => page.onStall());
        return;
      }
      value = members(page);
    } else if (req.url === '/metadata-failed/_mapping') {
      res.statusCode = 500; res.end('private mapping payload'); return;
    } else if (req.url === '/unsupported/_mapping') {
      value = { unsupported: { mappings: { properties: { arbitrary: { type: 'text' } } } } };
    } else if (req.url === '/native-nested-elected/_mapping') {
      value = { 'native-nested-elected': { mappings: { properties: options.properties ?? { [options.carrier ?? 'body']: { type: options.neural ? 'semantic_text' : 'text' } } } } };
    } else if (req.url === '/native-nested-elected/_search') {
      if (options.stall) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.write('{'); return; }
      if (options.oversized) { res.end(JSON.stringify({ private: 'x'.repeat(8 * 1024 * 1024) })); return; }
      if (options.failNeural && JSON.stringify(body.query).includes('semantic')) {
        res.statusCode = 500; res.end('private native error token=do-not-expose'); return;
      }
      value = members(options.contents ?? [{ [options.carrier ?? 'body']: `${excerptPrefix}${'🙂'.repeat(600)}` }]);
    } else { res.statusCode = 404; res.end(); return; }
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value));
  });
  servers.push(server); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('Missing fixture listener');
  const collections = (options.views ?? [{ name: 'docs', purpose }]).map(view => ({
    ...view, kind: 'documentation', directory, include: options.include ?? [member], exclude: [],
  }));
  const adoptedRoots = [{ directory, prefix }];
  if (options.guides) {
    mkdirSync(join(root, 'guides'));
    collections.push({ name: 'guides', purpose, kind: 'documentation', directory: 'guides', include: ['**'], exclude: [] });
    adoptedRoots.push({ directory: 'guides', prefix: `sv-v2-${'b'.repeat(32)}` });
  }
  writeFileSync(join(root, '.saivage/config/observed-collections.json'), JSON.stringify({ format_version: 1, type: 'observed-collections',
    collections }));
  writeFileSync(join(root, '.saivage/config/observed-collections-native.json'), JSON.stringify({ format_version: 2, type: 'xerj-observed-deployment',
    endpoint: `http://127.0.0.1:${address.port}`, native: { executable: '/opt/xerj', release: null, source: 'a'.repeat(40) },
    model: { directory: '/opt/model', revision: XERJ_MODEL_REVISION, mode: 'neural', dimensions: 384, files: XERJ_MODEL_FILES },
    roots: adoptedRoots }));
  writeFileSync(join(root, '.saivage/config/xerj.key'), 'synthetic-auth-key\n');
  return { port: createObservedCollections(root), requests, searches, root, caller };
}
const query = (collections = ['docs']) => queryObservedCollectionsInputSchema.parse({ collections, query: 'stop request' });

type Fixture = Awaited<ReturnType<typeof fixture>>;
function analystScope(f: Fixture) {
  return buildInvocationSurfaceFixture('analyst', [
    bindToolProvider('retrieval', retrievalToolBinders, {
      projectRoot: f.root, selectedConfigPath: f.caller.selectedConfigPath,
      agentName: 'analyst', retrieval: f.port, store: {} as CardService,
    }),
  ]);
}

function boundAnalystQuery(f: Fixture, args: ReturnType<typeof query>) {
  return invokeBoundObservation(analystScope(f), 'query_observed_collections', args);
}

describe('observed result byte budget', () => {
  const controls = '\u0001'.repeat(256);
  const views = (text: string) => Array.from({ length: 32 }, (_, i) => ({
    name: `v${String(31 - i).padStart(63, '0')}`, purpose: text,
  }));

  async function checkedResult(f: Fixture, args?: ReturnType<typeof query>) {
    const result = args ? await f.port.query(args, f.caller, signal()) : await f.port.list(f.caller, signal());
    const name = args ? 'query_observed_collections' : 'list_observed_collections';
    const invocation = await invokeTool(analystScope(f), name, args ?? {}, {
      kind: 'external', invocationId: randomUUID(), principal: 'fixture', signal: signal(),
    });
    if (invocation.kind !== 'executed') throw new Error(`Expected ${name} execution: ${invocation.kind}`);
    const { execution } = invocation;
    const settled = settleToolActionOutcome(execution.providerOutcome, execution.guidance);
    expect(settled.providerResult).toEqual({ success: true, data: result });
    expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(32_000);
    expect(Buffer.byteLength(settled.settledResultBytes)).toBeLessThanOrEqual(32_768);
    return result;
  }

  it.each([false, true])('bounds escaped statuses with catalog failure=%s', async failCatalog => {
    const configured = views(controls);
    const f = await fixture({ views: configured, failCatalog, destinations: ['native-nested-elected', 'metadata-failed'] });
    const result = await checkedResult(f);
    expect(result.collections).toEqual(configured.map(({ name }) => ({
      name, purpose: controls.slice(0, 85), kind: 'documentation',
      queryability: failCatalog ? 'unavailable' : 'available', coverage: 'unknown',
      limitations: failCatalog ? ['native_unavailable'] : ['metadata_unavailable', 'semantic_fields_absent'],
    })));
    expect(result.coverage).toEqual({
      exhaustive: false, failed_channels: [], unavailable_channels: failCatalog ? [] : ['neural'],
      candidate_limit_reached: false, postfilter_removals: false, output_truncated: true,
      limitations: ['observations_may_be_stale', 'embedding_coverage_unknown', ...(failCatalog ? [] : ['metadata_unavailable'])],
    });
    expect(result.hits).toEqual([]);
    const catalog = '/autoindex-catalog/_search';
    const paths = failCatalog ? [catalog] : [catalog, catalog, '/native-nested-elected/_mapping', '/metadata-failed/_mapping'];
    expect(f.requests.map(r => r.path)).toEqual([...paths, ...paths]);
  });

  it('keeps whole characters and ordinary prefixes alongside control-heavy views', async () => {
    const configured = views(controls);
    const quoted = '"\\'.repeat(128);
    const prefix = controls.slice(0, 85);
    configured[0]!.purpose = 'Short description';
    configured[1]!.purpose = quoted;
    configured[2]!.purpose = `${prefix}🙂`;
    const result = await checkedResult(await fixture({ views: configured }));
    expect(result.collections.map(c => c.purpose)).toEqual(['Short description', quoted, ...Array(30).fill(prefix)]);
    expect(result.coverage.output_truncated).toBe(true);
  });

  const printable = '界'.repeat(341);
  it('clips long printable purposes at the raw UTF-8 boundary', async () => {
    const result = await checkedResult(await fixture({ views: views(printable) }));
    expect(result.collections.map(c => c.purpose)).toEqual(Array(32).fill('界'.repeat(85)));
    expect(result.coverage.output_truncated).toBe(true);
  });

  it('leaves fitting lists and ordinary queries intact', async () => {
    const f = await fixture({ views: [{ name: 'docs', purpose: printable }], contents: [{ body: 'ordinary' }] });
    for (const args of [undefined, query()]) {
      const result = await checkedResult(f, args);
      expect(result.collections.map(c => c.purpose)).toEqual([printable]);
      expect(result.hits.map(h => h.excerpt)).toEqual(args ? ['ordinary'] : []);
      expect(result.coverage.output_truncated).toBe(false);
    }
  });

  it('removes lowest-ranked hits before shortening purposes', async () => {
    const contents = Array.from({ length: 18 }, (_, i) => ({ body: `${i}:${'🙂'.repeat(500)}` }));
    const f = await fixture({ views: [{ name: 'docs', purpose: printable }], contents });
    const args = query();
    expect(contents.length).toBeLessThan(args.limit);
    const result = await checkedResult(f, args);
    expect(result.collections.map(c => c.purpose)).toEqual([printable]);
    expect(result.hits.length).toBeGreaterThan(0);
    expect(result.hits.length).toBeLessThan(contents.length);
    expect(result.hits).toMatchObject(contents.slice(0, result.hits.length).map(({ body }, i) => ({
      rank: i + 1, excerpt: body, excerpt_truncated: false,
    })));
    expect(result.coverage).toMatchObject({
      output_truncated: true, postfilter_removals: false, candidate_limit_reached: false, exhaustive: false,
    });
  });
});

describe('observed query candidate budget', () => {
  const semantic = { type: 'semantic_text' };
  const marker = 'late permitted passage';
  const late = { properties: { body: { type: 'text' } }, pages: { lexical: [{ body: marker }] } };
  const denied = Array.from({ length: 200 }, () => ({ body: 'filtered', ax_paths: ['excluded.md'] }));
  const prefix = (rows: Record<string, unknown>[]) => Array.from({ length: 4 }, () => ({
    properties: { body: semantic }, pages: { lexical: rows, body: rows },
  }));
  const threeFields = { body: semantic, impl: semantic, text: semantic };
  const empty = Array.from({ length: 32 }, () => ({ properties: threeFields, pages: {} }));

  it.each([
    { scenario: 'late port', indexes: [...prefix([]), late] },
    { scenario: 'late Analyst', indexes: [...prefix([]), late] },
    { scenario: 'dense filtered', indexes: [...prefix(denied), late] },
    { scenario: '32x3 empty', indexes: empty },
  ])('$scenario', async ({ scenario, indexes }) => {
    const f = await fixture({ indexes });
    const outcome = scenario === 'late Analyst'
      ? await boundAnalystQuery(f, query())
      : { success: true, data: await f.port.query(query(), f.caller, signal()) };
    const result = outcome.success ? outcome.data as ObservedResult : undefined;
    const { requests, searches } = f;
    const catalog = 'POST /autoindex-catalog/_search';
    const paths = requests.map(r => `${r.method} ${r.path}`);
    const starts = searches.filter(s => s.field === 'lexical' || s.field === 'body').length;

    const dense = scenario === 'dense filtered';
    const wide = scenario === '32x3 empty';
    const found = !dense && !wide;
    expect(outcome.success).toBe(true);
    expect(result?.hits).toEqual(found ? [{
      rank: 1, channels: ['lexical'], memberships: [{ collection: 'docs', path: 'docs/allowed.md' }],
      excerpt: marker, transformed: false, excerpt_truncated: false, location: 'unavailable',
    }] : []);
    expect(result?.collections).toMatchObject([{ name: 'docs', queryability: 'available', coverage: 'incomplete' }]);
    expect(result?.coverage).toMatchObject({
      exhaustive: false, candidate_limit_reached: dense, postfilter_removals: dense,
      output_truncated: false, failed_channels: [], unavailable_channels: wide ? [] : ['neural'],
    });
    expect(result?.coverage.limitations.includes('eligible_results_may_be_starved')).toBe(dense);
    expect(starts).toBe(wide ? 64 : dense ? 8 : 9);
    const expectedPaths = [catalog, catalog];
    const expectedSearches = [];
    for (let i = 0; i < indexes.length; i++) {
      const index = `index-${i}`;
      expectedPaths.push(`GET /${index}/_mapping`);
      if (dense && i === 4) continue;
      const fields = wide ? ['lexical', 'body', 'impl', 'text'] : i === 4 ? ['lexical'] : ['lexical', 'body'];
      for (const field of fields) {
        const k = field === 'lexical' ? undefined : !wide ? 200 : field === 'text' ? 66 : 67;
        expectedPaths.push(`POST /${index}/_search`);
        expectedSearches.push({ index, field, size: k ?? 200, k, returned: dense ? 200 : !wide && i === 4 ? 1 : 0 });
      }
    }
    expect(paths).toEqual(expectedPaths);
    expect(searches).toEqual(expectedSearches);
  });

  it('charges duplicate occurrences before filtering and fusion, and flags omitted neural fields', async () => {
    const passage = { body: 'shared passage', ax_locator: 'same' };
    const rows = [passage, passage, ...denied.slice(0, 197)];
    const f = await fixture({ indexes: [
      ...prefix(rows),
      { properties: threeFields, pages: { lexical: denied.slice(0, 7), body: [] } },
    ] });
    const result = await f.port.query(query(), f.caller, signal());
    expect(f.searches.slice(0, 8)).toEqual(Array.from({ length: 8 }, (_, i) => ({
      index: `index-${Math.floor(i / 2)}`, field: i % 2 ? 'body' : 'lexical',
      size: 200, k: i % 2 ? 200 : undefined, returned: 199,
    })));
    expect(f.searches.slice(8)).toEqual([
      { index: 'index-4', field: 'lexical', size: 8, k: undefined, returned: 7 },
      { index: 'index-4', field: 'body', size: 1, k: 1, returned: 0 },
    ]);
    expect(result.hits).toEqual([expect.objectContaining({
      excerpt: passage.body, rank: 1, channels: ['lexical', 'neural'],
      memberships: [{ collection: 'docs', path: 'docs/allowed.md' }],
    })]);
    expect(result.coverage).toMatchObject({
      candidate_limit_reached: true, failed_channels: [], unavailable_channels: [],
      postfilter_removals: true, output_truncated: false, exhaustive: false,
    });
  });

  it('charges the full failed neural allowance and discards its partial response', async () => {
    const rows = denied.slice(0, 199);
    const f = await fixture({ indexes: [
      ...prefix(rows).slice(0, 3),
      { properties: threeFields, pages: {
        lexical: [{ body: 'retained lexical' }, ...rows.slice(1)],
        body: [{ body: 'discarded neural' }], impl: 'error',
      } },
      { properties: threeFields, pages: { lexical: rows.slice(0, 7) } },
      { properties: threeFields, pages: {} },
    ] });
    const result = await f.port.query(query(), f.caller, signal());
    expect(f.searches.slice(0, 7).map(s => [s.size, s.returned])).toEqual(Array(7).fill([200, 199]));
    expect(f.searches.slice(7)).toEqual([
      { index: 'index-3', field: 'body', size: 67, k: 67, returned: 1 },
      { index: 'index-3', field: 'impl', size: 67, k: 67, returned: null },
      { index: 'index-4', field: 'lexical', size: 7, k: undefined, returned: 7 },
    ]);
    expect(f.requests.at(-1)?.path).toBe('/index-5/_mapping');
    expect(result.hits).toEqual([expect.objectContaining({
      excerpt: 'retained lexical', rank: 1, channels: ['lexical'],
    })]);
    expect(result.coverage).toMatchObject({
      candidate_limit_reached: true, failed_channels: ['neural'], unavailable_channels: [],
      postfilter_removals: true, output_truncated: false, exhaustive: false,
    });
  });

  it('rejects instead of returning earlier successes when cancelled during a late response', async () => {
    const controller = new AbortController();
    const f = await fixture({ indexes: [
      ...prefix([]),
      { properties: threeFields, pages: { lexical: { onStall: () => controller.abort('private reason') } } },
      late,
    ] });
    await expect(f.port.query(query(), f.caller, controller.signal)).rejects.toThrow('Observed source query unavailable.');
    expect(controller.signal.aborted).toBe(true);
    expect(f.searches).toHaveLength(9);
    expect(f.searches.at(-1)).toMatchObject({ index: 'index-4', field: 'lexical', returned: null });
    expect(f.requests.length).toBe(16);
    expect(f.requests.at(-1)?.path).toBe('/index-4/_search');
  });
});

describe('two-root observed query settlement', () => {
  const args = query(['docs', 'guides']);
  const guides = { name: 'guides', queryability: 'initializing', coverage: 'unknown' };
  const catalog = '/autoindex-catalog/_search';
  const analystQuery = (f: Awaited<ReturnType<typeof fixture>>) => boundAnalystQuery(f, args);

  it.each([
    { destination: 'unsupported', coverage: 'incomplete', limitations: ['lexical_fields_absent', 'semantic_fields_absent'] },
    { destination: 'metadata-failed', coverage: 'unknown', limitations: ['metadata_unavailable'] },
  ])('does not let initializing guides mask $destination for docs', async ({ destination, coverage, limitations }) => {
    const f = await fixture({ guides: true, destinations: [destination] });
    const list = await f.port.list(f.caller, signal());
    expect(list.collections).toMatchObject([
      { name: 'docs', queryability: 'unavailable', coverage, limitations }, guides,
    ]);
    for (const input of [query(), args]) {
      const start = f.requests.length;
      await expect(f.port.query(input, f.caller, signal())).rejects.toThrow('Observed source query unavailable.');
      expect(f.requests.slice(start).map(r => r.path)).toEqual([catalog, catalog, `/${destination}/_mapping`]);
    }
  });

  it.each(['unsupported', 'metadata-failed'])('returns only the safe Analyst failure for %s', async destination => {
    const f = await fixture({ guides: true, destinations: [destination] });
    expect(await analystQuery(f)).toStrictEqual({ success: false, error: 'Observed source query unavailable or not permitted.' });
    expect(f.requests.map(r => r.path)).toEqual([catalog, catalog, `/${destination}/_mapping`]);
  });

  it('keeps empty dataset discovery uncertain after a valid run', async () => {
    const f = await fixture({ guides: true, destinations: [] });
    const result = await f.port.query(args, f.caller, signal());
    expect(f.requests.map(r => r.path)).toEqual([catalog, catalog]);
    expect(result).toMatchObject({
      collections: [{ name: 'docs', queryability: 'initializing', coverage: 'unknown' }, guides],
      hits: [], coverage: { exhaustive: false },
    });
  });

  it.each([false, true])('keeps empty lexical success with failing neural enabled=%s', async neural => {
    const f = await fixture({ guides: true, contents: [], neural, failNeural: neural });
    const result = await f.port.query(args, f.caller, signal());
    const searches = f.requests.filter(r => r.path === '/native-nested-elected/_search');
    expect(searches.map(r => r.body.query)).toEqual([
      { match: { body: 'stop request' } },
      ...(neural ? [{ semantic: { field: 'body', query: 'stop request', k: 200 } }] : []),
    ]);
    expect(result).toMatchObject({
      collections: [{ name: 'docs', queryability: 'available' }, guides],
      hits: [], coverage: { exhaustive: false, failed_channels: neural ? ['neural'] : [] },
    });
    expect(await analystQuery(f)).toEqual({ success: true, data: result });
  });
});

describe('observed source request-local protocol and projection', () => {
  const cardStream = '.saivage/cards/project/conversations/executor/versions/inert.jsonl';
  const shaped = '.ordinary.01234567-89ab-4cde-8fab-0123456789ab.saivage-tmp';
  it.each([
    ['auth representative', 'auth-profiles.json', 'representative'],
    ['auth member', 'auth-profiles.json', 'member'],
    ['auth alias', 'auth-profiles.json', 'link'],
    ['selected representative', 'selected.yaml', 'representative'],
    ['selected member', 'selected.yaml', 'member'],
    ['selected alias', 'selected.yaml', 'link'],
    ['default config', '.saivage/saivage.yaml', 'member'],
    ['private MCP slot', '.saivage/config/mcp-servers.json', 'member'],
    ['v2 descriptor', '.saivage/config/observed-collections-native.json', 'member'],
    ['v2 descriptor alias', '.saivage/config/observed-collections-native.json', 'link'],
    ['xerj key', '.saivage/config/xerj.key', 'member'],
    ['xerj key alias', '.saivage/config/xerj.key', 'link'],
    ['physical card representative', cardStream, 'representative'],
    ['physical card member', cardStream, 'member'],
    ['physical card alias', cardStream, 'link'],
    ['shaped absent spelling', shaped, 'member'],
    ['shaped alias metadata', shaped, 'shaped-metadata'],
  ])('omits a whole attributed group for %s, not an independent identical excerpt', async (_label, path, slot) => {
    const body = 'api_key=INERT_ATTRIBUTION_µ\n';
    const ordinaryMember = 'docs/allowed.md';
    const alias = 'docs/alias.md';
    const attributed = slot === 'link' || slot === 'shaped-metadata' ? alias : path;
    const f = await fixture({ rootDirectory: '.', contents: [
      {
        body,
        ax_path: slot === 'representative' ? attributed : ordinaryMember,
        ax_paths: slot === 'representative' ? [ordinaryMember] : [ordinaryMember, attributed],
      },
      { body, ax_path: ordinaryMember, ax_paths: [ordinaryMember] },
    ] });
    if (slot === 'link') {
      const target = join(f.root, path);
      if (path === 'auth-profiles.json' || path === cardStream) {
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, 'INERT_SOURCE');
      }
      symlinkSync(target, join(f.root, alias));
    }
    if (slot === 'shaped-metadata') {
      writeFileSync(join(f.root, alias), 'INERT_METADATA_FIXTURE');
      shapedMetadata.set(join(f.root, alias), join(f.root, path));
    }
    const args = queryObservedCollectionsInputSchema.parse({ ...query(), limit: 4 });
    const scope = buildInvocationSurfaceFixture('analyst', [
      bindToolProvider('retrieval', retrievalToolBinders, {
        projectRoot: f.root, selectedConfigPath: f.caller.selectedConfigPath,
        agentName: 'analyst', retrieval: f.port, store: {} as CardService,
      }),
    ]);
    const direct = await f.port.query(args, f.caller, signal());
    expect(direct.hits).toEqual([{
      rank: 1, channels: ['lexical'], memberships: [{ collection: 'docs', path: ordinaryMember }],
      excerpt: body, transformed: false, excerpt_truncated: false, location: 'unavailable',
    }]);
    expect(direct.coverage).toMatchObject({
      postfilter_removals: true, output_truncated: false,
      limitations: expect.arrayContaining(['eligible_results_may_be_starved']),
    });
    const bound = await invokeBoundObservation(scope, 'query_observed_collections', args);
    expect(bound).toMatchObject({
      success: true, data: {
        hits: [{ memberships: [{ collection: 'docs', path: ordinaryMember }], transformed: false, excerpt_truncated: false }],
        coverage: { postfilter_removals: true, output_truncated: false },
      },
    });
    expect(bound).toEqual({ success: true, data: direct });
  });

  it('keeps an otherwise eligible ordinary path even if its spelling resembles an assignment', async () => {
    const alias = 'api_key=INERT_PATH.md';
    const f = await fixture({ include: ['**'], contents: [{ body: 'ordinary', ax_path: alias, ax_paths: [alias] }] });
    writeFileSync(join(f.root, 'docs', alias), 'ordinary');
    const result = await f.port.query(query(), f.caller, signal());
    expect(result.hits.map(hit => hit.memberships)).toEqual([[{ collection: 'docs', path: `docs/${alias}` }]]);
  });

  it('keeps independent member admission for indeterminate and denied ordinary aliases, but requires selected identity', async () => {
    const f = await fixture({ contents: [
      { body: 'ordinary', ax_path: 'loop.md', ax_paths: ['loop.md', 'denied.md', 'allowed.md'] },
    ] });
    const loop = join(f.root, 'docs/loop.md');
    symlinkSync('loop.md', loop);
    writeFileSync(join(f.root, 'docs/denied.md'), 'not evidence');
    const admit = {
      ...f.caller,
      resolveReadablePath(path: string) {
        if (path.endsWith('/denied.md')) throw new Error('not permitted');
        return path;
      },
    };
    const result = await f.port.query(query(), admit, signal());
    expect(result.hits).toEqual([expect.objectContaining({
      memberships: [{ collection: 'docs', path: 'docs/allowed.md' }], excerpt: 'ordinary',
    })]);
    expect(result.coverage.postfilter_removals).toBe(false);
    const unknown = await f.port.query(query(), { ...admit, selectedConfigPath: loop }, signal());
    expect(unknown.hits).toEqual([]);
    expect(unknown.coverage.postfilter_removals).toBe(true);
  });

  it.each([false, true])('selects and fetches text-only mapped carriers, semantic=%s, with exact UTF-8 clipping', async neural => {
    const f = await fixture({ carrier: 'text', neural });
    const result = await f.port.query(query(), f.caller, signal());
    const searches = f.requests.filter(r => r.path === '/native-nested-elected/_search');
    expect(searches[0]!.body.query).toEqual({ match: { text: 'stop request' } });
    expect(searches[0]!.body._source).toEqual(['body', 'impl', 'text', 'ax_path', 'ax_paths', 'ax_file', 'ax_run', 'ax_locator']);
    expect(searches).toHaveLength(neural ? 2 : 1);
    if (neural) expect(searches[1]!.body.query).toEqual({ semantic: { field: 'text', query: 'stop request', k: 200 } });
    else expect(result.coverage.unavailable_channels).toEqual(['neural']);
    expect(result.hits).toHaveLength(1);
    expect(result.hits[0]).toMatchObject({ memberships: [{ collection: 'docs', path: 'docs/allowed.md' }],
      transformed: false, excerpt_truncated: true, location: 'unavailable', channels: neural ? ['lexical', 'neural'] : ['lexical'] });
    expect(result.hits[0]!.excerpt).toBe(excerptPrefix + '🙂'.repeat(Math.floor((2048 - Buffer.byteLength(excerptPrefix)) / 4)));
    expect(result.collections[0]?.purpose).toBe(purpose);
    expect(JSON.stringify(result)).not.toMatch(/excluded\.md|start_line|end_line/);
  });
  it('preserves impl then body then text precedence across mixed records and withholds arbitrary columns', async () => {
    const f = await fixture({ properties: { body: { type: 'text' }, impl: { type: 'text' }, text: { type: 'text' }, arbitrary: { type: 'text' } }, contents: [
      { impl: 'implementation', body: 'not impl', text: 'not impl either' },
      { body: 'document body', text: 'not body' }, { text: 'line window' },
      { impl: 7, body: false, text: 'string window' },
      { text: 5, arbitrary: 'private arbitrary column', title: 'not an excerpt' },
    ] });
    const result = await f.port.query(query(), f.caller, signal());
    expect(result.hits.map(hit => hit.excerpt)).toEqual(['implementation', 'document body', 'line window', 'string window']);
    expect(f.requests.find(r => r.path === '/native-nested-elected/_search')!.body.query).toEqual({ bool: {
      should: [{ match: { body: 'stop request' } }, { match: { impl: 'stop request' } }, { match: { text: 'stop request' } }], minimum_should_match: 1,
    } });
    expect(result.hits.every(hit => hit.location === 'unavailable')).toBe(true);
    expect(result.coverage.postfilter_removals).toBe(true);
    const forbidden = await fixture({ carrier: 'text', forbidden: true });
    expect((await forbidden.port.query(query(), forbidden.caller, signal())).hits).toEqual([]);
  });
  it.each([['metadata-failed', 'native-nested-elected'], ['native-nested-elected', 'metadata-failed']])(
    'retains availability and explicit metadata loss in destination order %s, %s', async (first, second) => {
      const f = await fixture({ destinations: [first, second] });
      for (const result of [await f.port.list(f.caller, signal()), await f.port.query(query(), f.caller, signal())]) {
        expect(result.collections[0]).toMatchObject({ queryability: 'available', coverage: 'unknown', limitations: ['metadata_unavailable', 'semantic_fields_absent'] });
        expect(result.coverage.limitations).toContain('metadata_unavailable');
        expect(JSON.stringify(result)).not.toContain('private mapping payload');
      }
      expect((await f.port.query(query(), f.caller, signal())).hits).toHaveLength(1);
    },
  );
  it.each([['unsupported', 'native-nested-elected'], ['native-nested-elected', 'unsupported']])(
    'does not let unsupported destinations overwrite available ones: %s, %s', async (first, second) => {
      const f = await fixture({ destinations: [first, second] });
      const result = await f.port.query(query(), f.caller, signal());
      expect(result.collections[0]?.queryability).toBe('available'); expect(result.hits).toHaveLength(1);
      expect(result.collections[0]?.limitations).toContain('lexical_fields_absent');
    },
  );
  it('does not turn all failed/unsupported destinations into known-empty success', async () => {
    const f = await fixture({ destinations: ['metadata-failed', 'unsupported'] });
    const list = await f.port.list(f.caller, signal());
    expect(list.collections[0]).toMatchObject({ queryability: 'unavailable', coverage: 'unknown' });
    expect(list.coverage.limitations).toContain('metadata_unavailable');
    await expect(f.port.query(query(), f.caller, signal())).rejects.toThrow('Observed source query unavailable.');
  });
  it.each(['catalog', 'mapping', 'search'] as const)('enforces the real whole 15s deadline on stalled %s without caller timeout', async stallPhase => {
    const f = await fixture({ stallPhase });
    const invocation = new AbortController();
    const started = performance.now();
    await expect(f.port.query(query(), f.caller, invocation.signal)).rejects.toThrow('Observed source query unavailable.');
    const elapsed = performance.now() - started;
    expect(invocation.signal.aborted).toBe(false);
    expect(elapsed).toBeGreaterThanOrEqual(14500);
    expect(elapsed).toBeLessThan(20000);
    expect((await f.port.list(f.caller, signal())).collections[0]?.queryability).toBe('available');
  }, 25000);
  it('joins actual root/run/destination, retains permitted identical-content alias and reports absent neural', async () => {
    const f = await fixture();
    const result = await f.port.query(query(), f.caller, signal());
    expect(result.hits).toHaveLength(1);
    expect(result.hits[0]).toMatchObject({ memberships: [{ collection: 'docs', path: 'docs/allowed.md' }], transformed: false, location: 'unavailable', channels: ['lexical'] });
    expect(Buffer.byteLength(result.hits[0]!.excerpt)).toBeLessThanOrEqual(2048);
    expect(result.hits[0]!.excerpt.startsWith(excerptPrefix)).toBe(true);
    expect(JSON.stringify(result)).not.toContain('excluded.md');
    expect(result.coverage.unavailable_channels).toEqual(['neural']);
    expect(f.requests.every((r) => r.authorization === 'Bearer synthetic-auth-key')).toBe(true);
    expect(f.requests.map((r) => r.path)).toContain('/native-nested-elected/_search');
  });
  it('does not treat matching prefix as proof of root association', async () => {
    const f = await fixture({ wrongRoot: true });
    const result = await f.port.query(query(), f.caller, signal());
    expect(result.collections[0]?.queryability).toBe('initializing');
    expect(result.hits).toEqual([]);
    expect(f.requests).toHaveLength(1);
  });
  it('keeps lexical success when actual neural request fails without exporting native errors', async () => {
    const f = await fixture({ neural: true, failNeural: true });
    const result = await f.port.query(query(), f.caller, signal());
    expect(result.hits).toHaveLength(1); expect(result.coverage.failed_channels).toEqual(['neural']);
    expect(JSON.stringify(result)).not.toContain('do-not-expose');
    expect(result.coverage.limitations).toContain('embedding_coverage_unknown');
  });
  it('reports filtering starvation even when no permitted result remains and honors caller refusal', async () => {
    const f = await fixture({ forbidden: true });
    const result = await f.port.query(query(), f.caller, signal());
    expect(result.hits).toEqual([]); expect(result.coverage.postfilter_removals).toBe(true);
    expect(result.coverage.limitations).toContain('eligible_results_may_be_starved');
    await expect(f.port.query(query(), { ...f.caller, resolveReadablePath() { throw new Error('private refusal'); } }, signal())).rejects.toThrow('not permitted');
  });
  it('fails canceled queries with a fixed safe error', async () => {
    const f = await fixture(); const abort = new AbortController(); abort.abort('private reason');
    await expect(f.port.query(query(), f.caller, abort.signal)).rejects.toThrow('Observed source query unavailable.');
    expect(f.requests).toEqual([]);
  });
  it('bounds streamed bodies and leaves the independently owned server usable after query failure', async () => {
    const f = await fixture({ oversized: true });
    await expect(f.port.query(query(), f.caller, signal())).rejects.toThrow('Observed source query unavailable.');
    expect((await f.port.list(f.caller, signal())).collections[0]?.queryability).toBe('available');
  });
  it('cancels an in-flight body without stopping native lifetime', async () => {
    const f = await fixture({ stall: true });
    await expect(f.port.query(query(), f.caller, AbortSignal.timeout(100))).rejects.toThrow('Observed source query unavailable.');
    expect((await f.port.list(f.caller, signal())).collections[0]?.queryability).toBe('available');
  });
});
