import { bindToolProvider } from '../helpers/bind-tool-provider.js';
import { MCP_OPERATOR_CALLER as mcpCaller } from '../../src/mcp/manager-api.js';
import { broadInspectionAuthority } from '../helpers/capability-grants.js';
import { afterEach, describe, expect, it } from '@jest/globals';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CardService, initProjectTree } from '../helpers/canonical-project.js';
import { buildInvocationSurfaceFixture } from '../helpers/invocation-surface-fixture.js';
import { invokeTestTool } from '../helpers/invoke-test-tool.js';

import { cardInspectionToolBinders } from '../../src/tools/card-inspection-provider.js';
import { cardVersionToolBinders } from '../../src/tools/card-version-provider.js';
import { analystWorkspaceToolBinders, workspaceToolBinders } from '../../src/tools/workspace-provider.js';
import { canonicalJson, canonicalValueSha256 } from '../../src/schemas/index.js';
import type { CollectionPage } from '../../src/tools/response-packer.js';
import { DISCOVERY_RESPONSE_MAX_BYTES, DISCOVERY_RESPONSE_MIN_BYTES } from '../../src/contracts/builtin-tool-inputs.js';
import {
  emptyToolInputSchema,
  globWorkspaceInputSchema,
  grepWorkspaceInputSchema,
  listProcessesInputSchema,
  readAgentSessionInputSchema,
  readControlActionsInputSchema,
  readRuntimeErrorsInputSchema,
  readRuntimeEventsInputSchema,
  readWorkspaceInputSchema,
} from '../../src/contracts/builtin-tool-inputs.js';
import { mcpToolBinders } from '../../src/tools/mcp-provider.js';
import { invokeToolForLlm, llmToolDefinition } from '../../src/tools/invocation.js';
import type { ToolContext } from '../../src/tools/analyst-tool-types.js';
import { testLlmToolInvocationContext } from '../helpers/llm-test-helpers.js';
import { compileInvocationToolContract } from '../../src/runtime/actors/context/context-blocks.js';
import { settleToolResultForConversation } from '../../src/runtime/actors/llm-delivery-log.js';
import { TEST_SELECTED_CONFIG_PATH } from '../helpers/workspace-selected-config.js';

const roots: string[] = [];
afterEach(() => { while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true }); });

const envelopeBytes = (data: unknown): number => Buffer.byteLength(canonicalJson({ success: true, data }), 'utf8');
const UNICODE = 'Ünïcödé-ßtrïng-🚀-';

function analystSurface(cards: CardService, projectRoot: string, cardTypeVocabulary: readonly string[] = ['project', 'goal', 'code']) {
  const context = { authority: testWorkspaceAuthority(), cardTypeVocabulary, store: cards, projectRoot, selectedConfigPath: TEST_SELECTED_CONFIG_PATH, cardId: 'project', sessionId: 'agent:analyst:global', actor: 'analyst', policyAgentName: 'analyst', runtime: { notifyCard: (_id: string, notification: { id: string }) => ({ ok: true, notificationId: notification.id }) } } as unknown as ToolContext;
  return buildInvocationSurfaceFixture('analyst', [
    bindToolProvider('card-inspection', cardInspectionToolBinders, { store: cards, authority: broadInspectionAuthority(), cardTypeVocabulary }),
    bindToolProvider('card-version', cardVersionToolBinders, { store: cards, authority: broadInspectionAuthority() }),
    ...analystWorkspaceToolBinders.map((binder) => bindToolProvider('workspace', [binder], context)).slice(0, 1),
  ]);
}

describe('cut-over discovery surfaces exact envelope contract', () => {
  it('binds get_card pages to the selected head and complete projected collection, and rejects scalar positions', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-card-sections-'));
    roots.push(root);
    initProjectTree(root);
    const cards = new CardService(root);
    for (let i = 0; i < 8; i++) {
      cards.create({ type: 'goal', parent: 'project', title: `Goal ${i}`, bootstrap_content: 'brief', created_by: 'analyst' });
    }
    const surface = analystSurface(cards, root);
    const selected = cards.getCanonicalCard('project');
    if (selected.kind !== 'found') throw new Error('Missing fixture project');
    const { card, headId } = selected.value;
    const start = { item_index: 0, item_byte_offset: 0 };
    for (const section of ['children', 'records']) {
      const args = { id: card.id, section };
      const base = { card_id: card.id, head_id: headId, version_seq: card.version_seq, section };
      const full = await invokeTestTool(surface, 'get_card', args);
      expect(full).toMatchObject({ success: true, data: { ...base, content: { position: start, next: null } } });
      const { items, total } = (full.data as { content: CollectionPage }).content;
      expect(items).toHaveLength(total);
      const observation_sha256 = canonicalValueSha256({ surface: 'get_card', ...base, items });
      expect(full.data).toMatchObject({ observation_sha256 });

      const bounded = { ...args, response_bytes: 640 };
      const first = await invokeTestTool(surface, 'get_card', bounded);
      expect(first).toMatchObject({ success: true, data: { ...base, observation_sha256, content: { total, position: start } } });
      expect(envelopeBytes(first.data)).toBeLessThanOrEqual(bounded.response_bytes);
      const { next } = (first.data as { content: CollectionPage }).content;
      if (!next) throw new Error(`Expected a bounded ${section} continuation`);
      expect(next.item_index > 0 || next.item_byte_offset > 0).toBe(true);
      const second = await invokeTestTool(surface, 'get_card', { ...bounded, position: next });
      expect(second).toMatchObject({ success: true, data: { ...base, observation_sha256, content: { total, position: next } } });
      expect(envelopeBytes(second.data)).toBeLessThanOrEqual(bounded.response_bytes);
    }
    for (const section of ['summary', 'workflow']) {
      expect(await invokeTestTool(surface, 'get_card', { id: card.id, section, position: start }))
        .toMatchObject({ success: false, error: `Section '${section}' is a bounded scalar section and accepts no position.` });
    }
  });

  it('never exceeds the envelope for huge Unicode titles, notifications, versions, diffs, and wide collections', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-discovery-envelope-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const cards = new CardService(projectRoot);
    const wide = 80;
    for (let index = 0; index < wide; index += 1) {
      const child = cards.create({ type: 'goal', parent: 'project', title: `${UNICODE}title-${index}-${'ß'.repeat(40)}`, bootstrap_content: 'brief', created_by: 'analyst' });
      if (index % 5 === 0) cards.enqueueNotification(child.id, { id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, content: `${UNICODE}notification ${'ñ'.repeat(200)}`, created_at: '2026-08-18T00:00:00.000Z' });
      if (index % 7 === 0) cards.editCard(child.id, { title: `${UNICODE}edited-${index}-${'ü'.repeat(60)}` }, 'analyst');
    }
    const surface = analystSurface(cards, projectRoot);

    for (const tool of ['list_cards'] as const) {
      let position: { item_index: number; item_byte_offset: number } | undefined;
      let seen = 0;
      for (;;) {
        const page = await invokeTestTool(surface, tool, { position, response_bytes: 2048 });
        expect(envelopeBytes(page.data)).toBeLessThanOrEqual(2048);
        const cardsPage = (page.data as { cards: { returned: number; next: { item_index: number; item_byte_offset: number } | null } }).cards;
        seen += cardsPage.returned;
        position = cardsPage.next ?? undefined;
        if (!position) break;
      }
      expect(seen).toBe(wide + 1);
    }

    for (const args of [
      { id: 'project', section: 'summary' } as const,
      { id: 'project', section: 'workflow' } as const,
      { id: 'project', section: 'children', response_bytes: 1024 } as const,
      { id: 'project', section: 'records' } as const,
    ]) {
      const result = await invokeTestTool(surface, 'get_card', args);
      expect(envelopeBytes(result.data)).toBeLessThanOrEqual(args.response_bytes ?? DISCOVERY_RESPONSE_MAX_BYTES);
    }
    const firstChild = cards.listChildren('project')[0]!;
    for (const [tool, sections, args] of [
      ['get_card', ['summary', 'workflow', 'children', 'records'], { id: 'project' }],
      ['get_card_version', ['summary', 'children'], { card_id: firstChild, version: 1 }],
    ] as const) {
      const { function: { parameters } } = llmToolDefinition(surface.tools.get(tool)!);
      expect(parameters).toMatchObject({ additionalProperties: false, properties: { section: { enum: sections } } });
      const rejected = await invokeToolForLlm(surface, tool, { ...args, section: 'dependencies' },
        testLlmToolInvocationContext({ sessionId: 'agent:analyst:global', toolName: tool }));
      expect(rejected.kind).toBe('rejected_before_execution');
    }
    await expect(invokeTestTool(surface, 'get_card', { id: firstChild, section: 'notifications', response_bytes: 1024 })).resolves.toMatchObject({ success: false });

    const tree = await invokeTestTool(surface, 'get_tree', { rootId: 'project', depth: 2, response_bytes: 1500 });
    expect(envelopeBytes(tree.data)).toBeLessThanOrEqual(1500);

    const versions = await invokeTestTool(surface, 'list_card_versions', { card_id: firstChild, response_bytes: 900 });
    expect(envelopeBytes(versions.data)).toBeLessThanOrEqual(900);
    const versionPage = (versions.data as { versions: { total: number } }).versions;
    expect(versionPage.total).toBeGreaterThan(1);

    const versionSlice = await invokeTestTool(surface, 'get_card_version', { card_id: firstChild, version: 2, section: 'summary', response_bytes: 800 });
    expect(envelopeBytes(versionSlice.data)).toBeLessThanOrEqual(800);

    const diff = await invokeTestTool(surface, 'diff_card_versions', { card_id: firstChild, from_version: 1, to_version: 2, response_bytes: 700 });
    expect(envelopeBytes(diff.data)).toBeLessThanOrEqual(700);
  }, 180_000);

  it('slices record document reads and record versions on UTF-8 boundaries', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-discovery-record-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const cards = new CardService(projectRoot);
    const child = cards.create({ type: 'goal', parent: 'project', title: 'Record host', bootstrap_content: 'brief', created_by: 'analyst' });
    cards.openRecord(child.id, 'status.md');
    const content = Array.from({ length: 3000 }, (_, index) => `${UNICODE} line ${index}`).join('\n');
    cards.editRecord(child.id, 'status.md', content);
    const surface = analystSurface(cards, projectRoot);

    const recordRead = await invokeTestTool(surface, 'read', { path: `record:///status.md?card=${encodeURIComponent(child.id)}`, response_bytes: 900, position: { kind: 'text', byte_offset: 0 } });
    expect(envelopeBytes(recordRead.data)).toBeLessThanOrEqual(900);
    const slice = (recordRead.data as { content: { content: string; utf8_bytes: number; offset_bytes: number; next_offset_bytes: number } }).content;
    expect(slice.offset_bytes).toBe(0);
    expect(slice.next_offset_bytes).toBe(slice.utf8_bytes);
    expect(content.startsWith(slice.content)).toBe(true);

    const accepted = cards.closeRecord(child.id, 'status.md', 'executor');
    const versioned = await invokeTestTool(surface, 'read', { path: `record:///status.md?card=${encodeURIComponent(child.id)}&v=${accepted.accepted!.source_version}`, response_bytes: 600, position: { kind: 'text', byte_offset: 10 } });
    expect(envelopeBytes(versioned.data)).toBeLessThanOrEqual(600);
    const versionedSlice = (versioned.data as { content: { offset_bytes: number; content: string; utf8_bytes: number } }).content;
    expect(versionedSlice.offset_bytes).toBe(10);
    expect(content.startsWith(versionedSlice.content)).toBe(false);
    expect(Buffer.from(content, 'utf8').subarray(10, 10 + (versionedSlice as { utf8_bytes: number }).utf8_bytes).toString('utf8')).toBe(versionedSlice.content);

    const directory = await invokeTestTool(surface, 'read', { path: `record:///${child.id}`, response_bytes: DISCOVERY_RESPONSE_MIN_BYTES });
    expect(envelopeBytes(directory.data)).toBeLessThanOrEqual(DISCOVERY_RESPONSE_MIN_BYTES);
    expect((directory.data as { records: { items: unknown[] } }).records.items.length).toBeGreaterThan(0);
  });

  it('uses the shared hex JsonSlice wire leaf for project-file and card-inspection collections', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-discovery-shared-json-slice-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const longName = `quoted-"-${'\n'.repeat(200)}.txt`;
    writeFileSync(join(projectRoot, longName), 'content', 'utf8');
    const cards = new CardService(projectRoot);
    const child = cards.create({ type: 'goal', parent: 'project', title: 'Slice host', bootstrap_content: 'brief', created_by: 'analyst' });
    cards.create({ type: 'code', parent: child.id, title: `ask-secret-tail ${'🚀'.repeat(300)}`, bootstrap_content: 'brief', created_by: 'analyst' });
    const surface = analystSurface(cards, projectRoot);

    const directory = await invokeTestTool(surface, 'read', { path: '.', response_bytes: 512 });
    const directorySlice = (directory.data as { entries: { items: unknown[] } }).entries.items[0] as Record<string, unknown>;
    expect(directorySlice).toEqual(expect.objectContaining({ content_hex: expect.stringMatching(/^(?:[0-9a-f]{2})+$/u), offset_bytes: 0 }));
    expect(directorySlice).not.toHaveProperty('content');

    const card = await invokeTestTool(surface, 'get_card', { id: child.id, section: 'children', response_bytes: 700 });
    const cardSlice = (card.data as { content: { items: unknown[] } }).content.items[0] as Record<string, unknown>;
    expect(cardSlice).toEqual(expect.objectContaining({ content_hex: expect.stringMatching(/^(?:[0-9a-f]{2})+$/u), offset_bytes: 0 }));
    expect(cardSlice).not.toHaveProperty('content');
  });

  it('measures the settled envelope while paging exact work file content', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-discovery-work-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const cards = new CardService(projectRoot);
    mkdirSync(join(projectRoot, '.saivage/work/tmp/stash'), { recursive: true });
    writeFileSync(join(projectRoot, '.saivage/work/tmp/stash/output.log'), Array.from({ length: 3000 }, () => 'Authorization: Bearer secret-token-value').join('\n'), 'utf8');
    const surface = analystSurface(cards, projectRoot);

    const result = await invokeTestTool(surface, 'read', { path: 'work:///tmp/stash/output.log', response_bytes: 2048 });
    expect(envelopeBytes(result.data)).toBeLessThanOrEqual(2048);
    expect(JSON.stringify(result.data)).toContain('Authorization: Bearer secret-token-value');
  });

  it('bounds a project read by the final settled ToolResult bytes', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-discovery-project-redaction-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    writeFileSync(join(projectRoot, 'redaction.txt'), 'sk-a '.repeat(3000), 'utf8');
    const surface = analystSurface(new CardService(projectRoot), projectRoot);
    const definition = surface.tools.get('read')!;
    const responseBytes = 512;
    const settlement = await invokeToolForLlm(
      surface,
      'read',
      { path: 'redaction.txt', response_bytes: responseBytes },
      testLlmToolInvocationContext({ toolName: 'read' }),
    );
    const facts = settleToolResultForConversation(
      'read',
      compileInvocationToolContract(llmToolDefinition(definition), definition.resultPolicyTemplate),
      settlement,
    );

    expect(Buffer.byteLength(facts.settledResultBytes, 'utf8')).toBeLessThanOrEqual(responseBytes);
    expect(facts.settledResultBytes).toBe(canonicalJson(facts.providerResult));
    expect(facts.settledResultBytes).toContain('sk-a');
  });

  it('measures the actual settled line page at a constrained response budget', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-discovery-lines-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    writeFileSync(join(projectRoot, 'lines.txt'), `first\n${UNICODE.repeat(400)}\nlast`);
    const surface = analystSurface(new CardService(projectRoot), projectRoot);
    const definition = surface.tools.get('read')!;
    const policy = compileInvocationToolContract(llmToolDefinition(definition), definition.resultPolicyTemplate);
    const request = { path: 'lines.txt', position: { kind: 'lines', start_line: 2, end_line: 3 } };
    const run = async (response_bytes: number, page?: { item_index: number; item_byte_offset: number }) => {
      const result = await invokeToolForLlm(surface, 'read', {
        ...request, response_bytes, position: { ...request.position, ...(page ? { page } : {}) },
      }, testLlmToolInvocationContext({ toolName: 'read' }));
      const facts = settleToolResultForConversation('read', policy, result);
      expect(Buffer.byteLength(facts.settledResultBytes, 'utf8')).toBeLessThanOrEqual(response_bytes);
      expect(facts.settledResultBytes).toBe(canonicalJson(facts.providerResult));
      return facts.providerResult;
    };
    const first = await run(512);
    expect(first).toMatchObject({ success: true, data: { path: request.path, lines: {
      total: 2, next: { item_index: 0, item_byte_offset: expect.any(Number) }, items: [{ content_hex: expect.any(String), offset_bytes: 0 }],
    } } });
    const next = (first.data as { lines: { next: { item_index: number; item_byte_offset: number } } }).lines.next;
    expect(next.item_byte_offset).toBeGreaterThan(0);
    expect(await run(DISCOVERY_RESPONSE_MAX_BYTES, next)).toMatchObject({ success: true, data: { lines: {
      position: next, next: null, items: [{ content_hex: expect.any(String), offset_bytes: next.item_byte_offset }, { line: 3, text: 'last' }],
    } } });
  });

  it('rejects caps below the documented minimum as input validation', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-discovery-minimum-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const cards = new CardService(projectRoot);
    const surface = analystSurface(cards, projectRoot);

    await expect(invokeTestTool(surface, 'list_cards', { response_bytes: DISCOVERY_RESPONSE_MIN_BYTES - 1 })).resolves.toMatchObject({ success: false, error: expect.stringContaining('response_bytes') });
    await expect(invokeTestTool(surface, 'list_cards', { response_bytes: DISCOVERY_RESPONSE_MAX_BYTES + 1 })).resolves.toMatchObject({ success: false, error: expect.stringContaining('response_bytes') });
  });

  it('admits only the strict search paging input shape while deferring item-boundary checks to use time', () => {
    for (const schemaAndBase of [
      [globWorkspaceInputSchema, { directory: '.', pattern: '**/*' }],
      [grepWorkspaceInputSchema, { pattern: 'needle' }],
    ] as const) {
      const [schema, base] = schemaAndBase;
      expect(schema.parse(base)).toMatchObject({ max_results: 200, response_bytes: 32768, position: { item_index: 0, item_byte_offset: 0 } });
      expect(schema.safeParse({ ...base, max_results: 1, response_bytes: 512, position: { item_index: 4, item_byte_offset: 7 } }).success).toBe(true);
      expect(schema.safeParse({ ...base, max_results: 0 }).success).toBe(false);
      expect(schema.safeParse({ ...base, max_results: 1001 }).success).toBe(false);
      expect(schema.safeParse({ ...base, max_results: 1.5 }).success).toBe(false);
      expect(schema.safeParse({ ...base, response_bytes: 511 }).success).toBe(false);
      expect(schema.safeParse({ ...base, position: { item_index: -1, item_byte_offset: 0 } }).success).toBe(false);
      expect(schema.safeParse({ ...base, position: { item_index: 0, item_byte_offset: 0.5 } }).success).toBe(false);
      expect(schema.safeParse({ ...base, position: { item_index: 0, item_byte_offset: 0, extra: true } }).success).toBe(false);
      expect(schema.safeParse({ ...base, extra: true }).success).toBe(false);
    }
  });

  it('ships collection hex reconstruction help while keeping version text slices plaintext', () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-discovery-help-'));
    roots.push(root);
    initProjectTree(root);
    const surface = analystSurface(new CardService(root), root);
    for (const name of ['list_cards', 'get_card', 'get_tree', 'list_card_versions', 'get_card_version']) {
      const description = llmToolDefinition(surface.tools.get(name)!).function.description;
      expect(description).toContain('lowercase-hex content_hex');
      expect(description).toContain('complete outbound-projected canonical JSON');
      expect(description).toContain('decoded-byte');
    }
    for (const name of ['diff_card_versions', 'read_record_version']) {
      const description = llmToolDefinition(surface.tools.get(name)!).function.description;
      expect(description).toContain('plaintext TextSlice');
      expect(description).toContain('not hex encoded');
    }
    const workspaceContext = { authority: testWorkspaceAuthority(), projectRoot: root, cardId: 'project', actor: 'analyst', policyAgentName: 'analyst', store: new CardService(root), runtime: { notifyCard: (_id: string, notification: { id: string }) => ({ ok: true, notificationId: notification.id }) } } as unknown as ToolContext;
    const workspaceSurface = buildInvocationSurfaceFixture('analyst', [bindToolProvider('workspace', analystWorkspaceToolBinders, workspaceContext)]);
    for (const name of ['glob', 'grep']) {
      const binder = analystWorkspaceToolBinders.find((candidate) => candidate.name === name)!;
      expect(binder).toBeDefined();
      const description = llmToolDefinition(workspaceSurface.tools.get(name)!).function.description;
      expect(description).toContain('lowercase-hex content_hex');
      expect(description).toContain('complete outbound-projected canonical JSON');
      expect(description).toContain('Copy a non-null page next exactly into position');
      expect(description).not.toContain('kind:"collection"');
    }
    const cardSurface = buildInvocationSurfaceFixture('planner', [bindToolProvider('workspace', workspaceToolBinders, {
      authority: testWorkspaceAuthority('project'), projectRoot: root, selectedConfigPath: TEST_SELECTED_CONFIG_PATH,
      cardId: 'project', agentName: 'planner', store: workspaceContext.store,
    })]);
    for (const readSurface of [workspaceSurface, cardSurface]) {
      const readHelp = llmToolDefinition(readSurface.tools.get('read')!).function.description;
      expect(readHelp).toContain('plaintext UTF-8 TextSlice {content,utf8_bytes,offset_bytes,next_offset_bytes}');
      expect(readHelp).toContain('position {kind:"text",byte_offset} with byte_offset set to next_offset_bytes');
      expect(readHelp).toContain('copy item_index and item_byte_offset from non-null next unchanged into the request position and add kind:"collection"');
      expect(readHelp).toContain('Protected source and namespace restrictions apply to direct paths and to resolved targets where links are allowed.');
      expect(readHelp).toContain('Cardwork rejects symlinks in every component, including the named root.');
      expect(readHelp).toContain('reuse the hit\'s whole path as path and use its line number to choose position {kind:"lines",start_line,end_line}');
      expect(readHelp).toContain('Both endpoints are required, inclusive, 1-based positive safe integers; end_line must be at least start_line.');
      expect(readHelp).toContain('Whole items are {line,text} with absolute source line numbers.');
      expect(readHelp).toContain('Its item_index is zero-based within the selected interval, not a source line number.');
      expect(readHelp).toContain('Omit position.page on the first call.');
      expect(readHelp).toContain('For a non-null lines.next, copy it unchanged into position.page and keep the same path and endpoints.');
      expect(readHelp).toContain('item_byte_offset addresses UTF-8 bytes in the complete outbound-projected canonical JSON item, not raw file bytes, line text alone, or hex characters.');
      expect(readHelp).toContain('An oversized item is a JsonSlice {content_hex,utf8_bytes,offset_bytes,next_offset_bytes,total_bytes}: hex-decode content_hex, concatenate decoded bytes by item and offset');
      expect(readHelp).toContain('each call observes current input, not a snapshot. If the input changes, request a fresh selection');
      expect(readHelp).toContain('Raw file content is refused for the selected configuration and reserved publication-shaped file names, including through admitted aliases.');
    }
  });

  it('observes fresh state between pages without a cursor registry', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-discovery-fresh-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const cards = new CardService(projectRoot);
    for (let index = 0; index < 20; index += 1) cards.create({ type: 'goal', parent: 'project', title: `Card ${index}`, bootstrap_content: 'brief', created_by: 'analyst' });
    const surface = analystSurface(cards, projectRoot);

    const first = await invokeTestTool(surface, 'list_cards', { response_bytes: DISCOVERY_RESPONSE_MAX_BYTES });
    const firstObservation = (first.data as { observation_sha256: string; cards: { next: unknown } }).observation_sha256;
    const firstNext = (first.data as { cards: { next: unknown } }).cards.next;
    expect(firstNext).toBeNull();

    cards.create({ type: 'goal', parent: 'project', title: 'Late card', bootstrap_content: 'brief', created_by: 'analyst' });
    const second = await invokeTestTool(surface, 'list_cards', { response_bytes: DISCOVERY_RESPONSE_MAX_BYTES });
    const secondData = second.data as { observation_sha256: string; cards: { total: number; position: { item_index: number; item_byte_offset: number } } };
    expect(secondData.cards.total).toBe(22);
    expect(secondData.observation_sha256).not.toBe(firstObservation);
    expect(secondData.cards.position).toEqual({ item_index: 0, item_byte_offset: 0 });
    expect(JSON.stringify(secondData)).not.toMatch(/cursor|token/u);
  });

  it('rejects removed contract inputs across the cut-over surfaces', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-discovery-contracts-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const cards = new CardService(projectRoot);
    const child = cards.create({ type: 'goal', parent: 'project', title: 'Card', bootstrap_content: 'brief', created_by: 'analyst' });
    const surface = analystSurface(cards, projectRoot);

    for (const [name, args] of [
      ['list_cards', { tag: 'obsolete' }],
      ['get_card', { id: child.id, section: 'tags' }],
      ['get_card', { id: child.id, section: 'related' }],
      ['get_card_version', { card_id: child.id, version: 1, section: 'tags' }],
      ['get_card_version', { card_id: child.id, version: 1, section: 'related' }],
      ['read', { path: 'README.md', offset: 0 }],
      ['read', { path: 'README.md', limit: 10 }],
      ['get_card', { id: child.id, section: 'summary', version: 2 }],
      ['get_card', { id: child.id, section: 'summary', record_content: true }],
      ['diff_card_versions', { card_id: child.id, from_version: 1, to_version: 'current' }],
      ['diff_card_versions', { card_id: child.id, from_version: 1 }],
      ['read_record_version', { card_id: child.id, record_name: 'status.md', source_version: 1 }],
      ['read_record_version', { card_id: child.id, record_name: 'status.md' }],
      ['get_card_version', { card_id: child.id, version: 1 }],
      ['get_tree', {}],
    ] as const) {
      await expect(invokeTestTool(surface, name, args)).resolves.toMatchObject({ success: false });
    }
  });

  it('byte-packs shared observations while keeping control-action and MCP surfaces outside the paging API', () => {
    for (const schema of [readRuntimeEventsInputSchema, readRuntimeErrorsInputSchema, listProcessesInputSchema]) {
      expect(schema.safeParse({ response_bytes: 512, position: { item_index: 0, item_byte_offset: 0 } }).success).toBe(true);
    }
    expect(readAgentSessionInputSchema.safeParse({ session_id: 'agent:analyst:global', response_bytes: 512, position: { item_index: 0, item_byte_offset: 0 } }).success).toBe(true);
    for (const schema of [readControlActionsInputSchema, emptyToolInputSchema]) {
      const shape = JSON.stringify(schema.safeParse({ response_bytes: 512, position: { item_index: 0, item_byte_offset: 0 } }));
      expect(shape).toContain('false');
    }
    const readShape = readWorkspaceInputSchema.safeParse({ path: 'a', offset: 0, limit: 1 });
    expect(readShape.success).toBe(false);
    for (const binder of mcpToolBinders) {
      const wire = JSON.stringify(llmToolDefinition(binder.bind({ projectRoot: '/unused', mcpCaller, mcpToolInvocation: {} as never })));
      expect(wire).not.toContain('response_bytes');
      expect(wire).not.toContain('item_byte_offset');
    }
  });
});
import { testWorkspaceAuthority } from '../helpers/capability-grants.js';
