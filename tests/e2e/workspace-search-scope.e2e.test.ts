import { searchOffers } from '../helpers/workspace-offers.js';
import { afterEach, describe, expect, it } from '@jest/globals';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ToolDefinition } from '../../src/contracts/index.js';
import type { App } from '../../src/boot/app.js';
import { parseToolCallMessageForModel } from '../../src/contracts/index.js';
import { readConversation } from '../../src/persistence/conversation-file.js';
import {
  appOrigin, closeServer, createServer, initializeProject, listen, offeredToolNames,
  productionTestConfig, readJsonRequest, sendFinalMessage, sendToolCall,
  startProductionApp, writeProductionConfig, type ChatCompletionRequest,
} from '../helpers/production-composition-e2e.js';

const TOKEN = 'workspace-search-scope-e2e-token';
const roots: string[] = [];
const apps = new Set<App>();

afterEach(async () => {
  for (const app of [...apps]) await app.stop();
  apps.clear();
  while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true });
});

function resultOf(request: ChatCompletionRequest): { success: boolean; data?: Record<string, any>; error?: string } {
  const message = request.messages.at(-1);
  if (message?.role !== 'tool') throw new Error('Expected a provider continuation ending in a tool result.');
  return JSON.parse(message.content) as { success: boolean; data?: Record<string, any>; error?: string };
}

describe('workspace search scope production composition', () => {
  it('reads numbered neighbours from the returned nonfirst grep hit and retains both observed pages', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-grep-read-range-e2e-')); roots.push(root);
    initializeProject(root);
    const source = 'range-hit-marker ' + 'π'.repeat(2300) + ' retained tail';
    const directory = 'ordinary';
    mkdirSync(join(root, directory));
    writeFileSync(join(root, directory, 'source.txt'),
      `${'unselected\n'.repeat(50)}before\n${source}\nafter\n${'unselected\n'.repeat(100)}`);
    let request: { path: string; position: { kind: 'lines'; start_line: number; end_line: number } } | undefined;
    let next: { item_index: number; item_byte_offset: number } | undefined;
    const readEvidence: string[] = [];
    let initialSearch: ToolDefinition[];
    let calls = 0;
    let fixtureFailure: Error | null = null;
    const provider = createServer(async (incoming, response) => {
      try {
        const body = await readJsonRequest(incoming) as ChatCompletionRequest;
        calls += 1;
        const offers = searchOffers('global', body.tools as ToolDefinition[], body.messages);
        if (calls === 1) initialSearch = offers;
        else expect(offers).toEqual(initialSearch);
        if (calls === 1) {
          sendToolCall(response, 'grep-for-range', 'grep', { path: `project:///${directory}`, pattern: 'range-hit-marker' });
          return;
        }
        const result = resultOf(body);
        expect(result.success).toBe(true);
        if (calls === 2) {
          const [hit] = result.data!.matches.items;
          expect(hit).toMatchObject({ path: 'ordinary/source.txt', line: 52 });
          request = { path: hit.path, position: { kind: 'lines', start_line: hit.line - 1, end_line: hit.line + 1 } };
          sendToolCall(response, 'first-range-page', 'read', { ...request, response_bytes: 512 });
        } else if (calls === 3) {
          expect(result.data).toMatchObject({ path: request!.path, lines: {
            total: 3, next: { item_index: 1, item_byte_offset: 0 }, items: [{ line: 51, text: 'before' }],
          } });
          const wire = body.messages.at(-1)!.content;
          expect(Buffer.byteLength(wire, 'utf8')).toBeLessThanOrEqual(512);
          readEvidence.push(wire);
          next = result.data!.lines.next;
          sendToolCall(response, 'second-range-page', 'read', { ...request!, position: { ...request!.position, page: next }, response_bytes: 8192 });
        } else if (calls === 4) {
          expect(result.data).toMatchObject({ path: request!.path, lines: {
            total: 3, position: next, next: null, items: [{ line: 52, text: source }, { line: 53, text: 'after' }],
          } });
          const wire = body.messages.at(-1)!.content;
          expect(Buffer.byteLength(wire, 'utf8')).toBeLessThanOrEqual(8192);
          readEvidence.push(wire);
          sendFinalMessage(response, 'Numbered neighbours verified.');
        } else throw new Error(`Unexpected Analyst request ${calls}.`);
      } catch (error) { fixtureFailure = error as Error; sendFinalMessage(response, 'Fixture assertion failed.'); }
    });
    const port = await listen(provider); let app: App | null = null;
    try {
      writeProductionConfig(root, productionTestConfig(port));
      app = await startProductionApp(root, TOKEN); apps.add(app);
      const response = await fetch(`${appOrigin(app)}/api/chat`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ content: 'Find the marker and inspect its neighbours.' }) });
      expect(response.status).toBe(200); await response.json();
      if (fixtureFailure) throw fixtureFailure;
      expect(calls).toBe(4);
      const retained = readConversation(root, 'agent:analyst:global').physicalRows;
      const results = retained.filter(row => row.kind === 'tool_result' && row.tool === 'read');
      expect(results.map(row => row.content)).toEqual(readEvidence);
      expect(results.map(row => row.context_policy)).toEqual([
        expect.objectContaining({ settlement_origin: 'executed' }),
        expect.objectContaining({ settlement_origin: 'executed' }),
      ]);
      const readCalls = retained.filter(row => row.kind === 'tool_call' && row.tool === 'read');
      expect(readCalls.map(row => JSON.parse(parseToolCallMessageForModel(JSON.parse(row.content)).arguments))).toEqual([
        { ...request, response_bytes: 512 },
        { ...request, position: { ...request!.position, page: next }, response_bytes: 8192 },
      ]);
    } finally {
      if (app) { apps.delete(app); await app.stop(); }
      await closeServer(provider);
    }
  }, 60_000);

  it('settles real Analyst work discovery and reads distinct punctuation targets before a subsequent ordinary read', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-work-punctuation-e2e-')); roots.push(root);
    initializeProject(root);
    const work = join(root, '.saivage/work/cards');
    const incident = 'space # percent% unicode-é';
    mkdirSync(join(work, incident), { recursive: true });
    writeFileSync(join(work, incident, 'unrelated.txt'), 'unrelated fixture');
    writeFileSync(join(work, 'formation.asm'), 'formation needle');
    writeFileSync(join(work, '#.asm'), 'literal hash needle');
    writeFileSync(join(work, '%23.asm'), 'literal percent needle');
    writeFileSync(join(root, 'ordinary.txt'), 'subsequent ordinary read');
    const steps = [
      { tool: 'glob', args: { directory: 'work:///cards', pattern: 'formation.asm' }, check: (data: Record<string, any>) => expect(data.matches.items).toEqual(['work:///cards/formation.asm']) },
      { tool: 'grep', args: { path: 'work:///cards', pattern: 'formation', include: '*.asm' }, check: (data: Record<string, any>) => expect(data.matches.items.map((item: { path: string }) => item.path)).toEqual(['work:///cards/formation.asm']) },
      { tool: 'glob', args: { directory: 'work:///cards', pattern: '*.asm' }, check: (data: Record<string, any>) => { expect(data.matches.total).toBe(3); expect(data.matches.items).toEqual(expect.arrayContaining(['work:///cards/%23.asm', 'work:///cards/%2523.asm'])); } },
      { tool: 'read', args: { path: 'work:///cards/%23.asm' }, check: (data: Record<string, any>) => expect(data.content.content).toBe('literal hash needle') },
      { tool: 'read', args: { path: 'work:///cards/%2523.asm' }, check: (data: Record<string, any>) => expect(data.content.content).toBe('literal percent needle') },
      { tool: 'read', args: { path: 'ordinary.txt' }, check: (data: Record<string, any>) => expect(data.content.content).toBe('subsequent ordinary read') },
    ];
    let completed = 0; let fixtureFailure: Error | null = null;
    const provider = createServer(async (request, response) => {
      try {
        const body = await readJsonRequest(request) as ChatCompletionRequest;
        if (completed > 0) {
          const result = resultOf(body);
          expect(result.success).toBe(true);
          steps[completed - 1]!.check(result.data!);
        }
        const step = steps[completed++];
        if (step) sendToolCall(response, `punctuation-${completed}`, step.tool, step.args);
        else sendFinalMessage(response, 'Work discovery and subsequent read verified.');
      } catch (error) { fixtureFailure = error as Error; sendFinalMessage(response, 'Fixture assertion failed.'); }
    });
    const port = await listen(provider); let app: App | null = null;
    try {
      writeProductionConfig(root, productionTestConfig(port));
      app = await startProductionApp(root, TOKEN); apps.add(app);
      const response = await fetch(`${appOrigin(app)}/api/chat`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ content: 'Inspect ordinary work fixtures.' }) });
      expect(response.status).toBe(200); await response.json();
      if (fixtureFailure) throw fixtureFailure;
      expect(completed).toBe(steps.length + 1);
      const results = readConversation(root, 'agent:analyst:global').physicalRows.filter(row => row.kind === 'tool_result');
      expect(results).toHaveLength(steps.length);
    } finally {
      if (app) { apps.delete(app); await app.stop(); }
      await closeServer(provider);
    }
  }, 60_000);

  it('delivers sibling pagination and reusable absolute paths to the scripted Analyst, with private provider and stored results', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'saivage-absolute-read-e2e-')); roots.push(parent);
    const projectRoot = join(parent, 'project'); const sibling = join(parent, 'sibling');
    mkdirSync(projectRoot); mkdirSync(sibling); initializeProject(projectRoot);
    const sentinel = 'ghp_SYNTHETIC_ABSOLUTE_READ_E2E_SENTINEL';
    const privateSentinel = 'synthetic-private-file-must-not-be-read';
    for (const name of ['a.txt', 'b.txt']) writeFileSync(join(sibling, name), `needle ${name} ${sentinel}`);
    writeFileSync(join(sibling, '.env'), privateSentinel);
    type Step = { tool: string; args: Record<string, unknown>; check: (result: ReturnType<typeof resultOf>) => void };
    const seen: string[] = [];
    const steps: Step[] = [];
    const expectRead = (path: string): Step => ({ tool: 'read', args: { path }, check: (result) => {
      expect(result.success).toBe(true); expect(result.data?.path).toBe(path);
      expect(result.data?.content.content).toContain('needle');
    } });
    const discover = (tool: 'glob' | 'grep', position?: unknown): Step => ({
      tool, args: { ...(tool === 'glob' ? { directory: sibling, pattern: '*.txt' } : { path: sibling, pattern: 'needle' }), max_results: 1, ...(position ? { position } : {}) },
      check: (result) => {
        expect(result.success).toBe(true); expect(result.data?.matches.total).toBe(2);
        const item = result.data!.matches.items[0]; const path = tool === 'glob' ? item : item.path;
        seen.push(path);
        if (result.data!.matches.next) steps.unshift(discover(tool, result.data!.matches.next));
        steps.unshift(expectRead(path));
      },
    });
    steps.push(expectRead(join(sibling, 'a.txt')), discover('glob'), discover('grep'), {
      tool: 'read', args: { path: join(sibling, '.env') }, check: (result) => { expect(result.success).toBe(false); },
    }, {
      tool: 'read', args: { path: join(sibling, `${sentinel}.missing`) }, check: (result) => { expect(result.success).toBe(false); },
    });
    let pending: Step | undefined; let fixtureFailure: Error | null = null; let calls = 0;
    const provider = createServer(async (request, response) => {
      try {
        const body = await readJsonRequest(request) as ChatCompletionRequest;
        // Check settled tool messages, not the provider's own literal call arguments.
        const toolMessages = body.messages.filter((message) => message.role === 'tool');
        expect(JSON.stringify(toolMessages)).not.toContain(privateSentinel);
        expect(offeredToolNames(body)).toEqual(expect.arrayContaining(['read', 'glob', 'grep']));
        if (pending) pending.check(resultOf(body));
        pending = steps.shift(); calls += 1;
        if (pending) sendToolCall(response, `external-${calls}`, pending.tool, pending.args);
        else sendFinalMessage(response, 'Absolute inspection verified.');
      } catch (error) { fixtureFailure = error as Error; sendFinalMessage(response, 'Fixture assertion failed.'); }
    });
    const providerPort = await listen(provider); let app: App | null = null;
    try {
      writeProductionConfig(projectRoot, productionTestConfig(providerPort));
      app = await startProductionApp(projectRoot, TOKEN); apps.add(app);
      const response = await fetch(`${appOrigin(app)}/api/chat`, {
        method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify({ content: 'Inspect the ordinary sibling files.' }),
      });
      expect(response.status).toBe(200); await response.json();
      if (fixtureFailure) throw fixtureFailure;
      expect(calls).toBe(12);
      expect(seen).toEqual([join(sibling, 'a.txt'), join(sibling, 'b.txt'), join(sibling, 'a.txt'), join(sibling, 'b.txt')]);
      const results = readConversation(projectRoot, 'agent:analyst:global').physicalRows.filter((row) => row.kind === 'tool_result');
      expect(results).toHaveLength(11);
      expect(JSON.stringify(results)).toContain(sentinel);
      expect(JSON.stringify(results)).not.toContain(privateSentinel);
    } finally {
      if (app) { apps.delete(app); await app.stop(); }
      await closeServer(provider);
    }
  }, 60_000);

  it('filters real Analyst project searches while retaining fixtures and explicit reads', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-search-scope-e2e-'));
    roots.push(projectRoot);
    const observed: Array<{ tool: string; result: ReturnType<typeof resultOf> }> = [];
    let calls = 0;
    let fixtureFailure: Error | null = null;

    const provider = createServer(async (request, response) => {
      try {
        if (request.url !== '/v1/chat/completions') throw new Error(`Unexpected provider URL '${request.url}'.`);
        const body = await readJsonRequest(request) as ChatCompletionRequest;
        const tools = offeredToolNames(body);
        if (!tools.includes('glob') || !tools.includes('grep') || !tools.includes('read')) throw new Error(`Unexpected Analyst tools: ${tools.join(',')}.`);
        calls += 1;
        if (calls === 1) {
          sendToolCall(response, 'glob-project-relative', 'glob', { directory: '.', pattern: '**/*.txt' });
        } else if (calls === 2) {
          observed.push({ tool: 'glob', result: resultOf(body) });
          sendToolCall(response, 'grep-project-url', 'grep', { path: 'project:///', pattern: 'scope-e2e-needle' });
        } else if (calls === 3) {
          observed.push({ tool: 'grep', result: resultOf(body) });
          sendToolCall(response, 'read-excluded-file', 'read', { path: 'artifacts/prior-runs/stale.txt' });
        } else if (calls === 4) {
          observed.push({ tool: 'read', result: resultOf(body) });
          sendFinalMessage(response, 'Search scope verified.');
        } else throw new Error(`Unexpected Analyst request ${calls}.`);
      } catch (error) {
        fixtureFailure = error as Error;
        response.statusCode = 500;
        response.end();
      }
    });
    const providerPort = await listen(provider);
    let app: App | null = null;
    try {
      initializeProject(projectRoot);
      mkdirSync(join(projectRoot, 'src'), { recursive: true });
      mkdirSync(join(projectRoot, 'artifacts', 'fixtures'), { recursive: true });
      mkdirSync(join(projectRoot, 'artifacts', 'prior-runs'), { recursive: true });
      writeFileSync(join(projectRoot, '.saivage-search-ignore'), 'artifacts/prior-runs\n');
      writeFileSync(join(projectRoot, 'src', 'current.txt'), 'scope-e2e-needle current');
      writeFileSync(join(projectRoot, 'artifacts', 'fixtures', 'required.txt'), 'scope-e2e-needle required fixture');
      writeFileSync(join(projectRoot, 'artifacts', 'prior-runs', 'stale.txt'), 'scope-e2e-needle stale output');
      writeProductionConfig(projectRoot, productionTestConfig(providerPort));
      app = await startProductionApp(projectRoot, TOKEN);
      apps.add(app);

      const response = await fetch(`${appOrigin(app)}/api/chat`, {
        method: 'POST',
        headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify({ content: 'Inspect the project search scope.' }),
      });
      expect(response.status).toBe(200);
      await response.json();
      if (fixtureFailure) throw fixtureFailure;
      expect(calls).toBe(4);

      expect(observed).toHaveLength(3);
      const glob = observed[0]!.result;
      expect(glob.success).toBe(true);
      expect(glob.data?.matches.items).toEqual(expect.arrayContaining(['src/current.txt', 'artifacts/fixtures/required.txt']));
      expect(JSON.stringify(glob)).not.toContain('artifacts/prior-runs/stale.txt');
      const grep = observed[1]!.result;
      expect(grep.success).toBe(true);
      expect(grep.data?.matches.items.map((match: { path: string }) => match.path)).toEqual(['artifacts/fixtures/required.txt', 'src/current.txt']);
      expect(JSON.stringify(grep)).not.toContain('stale output');
      const read = observed[2]!.result;
      expect(read.success).toBe(true);
      expect(read.data?.path).toBe('artifacts/prior-runs/stale.txt');
      expect(read.data?.content.content).toBe('scope-e2e-needle stale output');
    } finally {
      if (app) { apps.delete(app); await app.stop(); }
      await closeServer(provider);
    }
  }, 60_000);
});
