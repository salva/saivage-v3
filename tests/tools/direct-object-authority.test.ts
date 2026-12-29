import { afterEach, expect, it, jest } from '@jest/globals';
import { TEST_SELECTED_CONFIG_PATH } from '../helpers/workspace-selected-config.js';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CardService, initProjectTree, testAnalystMutationServices } from '../helpers/canonical-project.js';
import { BoundAgentToolSet, resolveRuntimeTool } from '../../src/tools/runtime-tool-catalog.js';
import { allowsReachedObject } from '../../src/tools/direct-object-authority.js';
import { invokeTestTool } from '../helpers/invoke-test-tool.js';
import { cardNamespace, cardHeadFile, cardHistoryFile, cardRecordHeadFile, cardRecordsRoot } from '../../src/persistence/layout.js';
import type { CapabilityScope } from '../../src/schemas/index.js';
import { createAnalystMutationServices } from '../../src/application/analyst-mutation-services.js';

const roots: string[] = [];
afterEach(() => { jest.restoreAllMocks(); for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const projectRoot = mkdtempSync(join(tmpdir(), 'direct-object-authority-')); roots.push(projectRoot);
  initProjectTree(projectRoot);
  const store = new CardService(projectRoot);
  const create = (parent: string, type: string) => store.create({ parent, type, title: 'Target', bootstrap_content: 'Requirements',
    created_by: 'analyst' });
  const parent = create('project', 'goal');
  const child = create(parent.id, 'goal');
  const grandchild = create(child.id, 'code');
  const sibling = create('project', 'code');
  const activateChild = jest.fn(async () => { throw new Error('Unexpected activation'); });
  const bind = (name: string, scopes: CapabilityScope[], patterns?: string[]) => {
    const tool = resolveRuntimeTool('card', name, patterns
      ? [{ kind: 'record', scopes, patterns }] : [{ kind: 'card', scopes }]);
    return new BoundAgentToolSet([tool]).bind({ scope: 'card', agentName: 'planner', projectRoot, selectedConfigPath: TEST_SELECTED_CONFIG_PATH, store, cardId: parent.id,
      sessionId: `agent:planner:${parent.id}`, childCreationTypes: new Set(['goal', 'code']), childActivationTypes: new Set(['goal', 'code']),
      cardTypeVocabulary: store.workflows.cardTypeVocabulary, parentControl: { activateChild, cancelChild: async () => { throw new Error('Unexpected cancellation'); }, reopenChild: () => { throw new Error('Unexpected reopen'); },
        restartChildConversation() { throw new Error('Unexpected restart'); } },
      recordMutations: UNUSED_CARD_RECORD_MUTATIONS,
      notifyCard: () => { throw new Error('Unexpected notification'); }, processRunner: {} as never, mcpToolInvocation: {} as never });
  };
  return { projectRoot, store, parent, child, grandchild, sibling, bind, activateChild };
}

it('matches bound history relationships and same-clause unions without cross-pairing scopes and patterns', async () => {
  const f = fixture();
  const restart = 'restart_child_conversation';
  const parent = { anchorCardId: f.parent.id, tools: [resolveRuntimeTool('card', restart, [{ kind: 'card', scopes: ['children'] }])] };
  for (const { id } of [f.parent, f.child, f.grandchild, f.sibling])
    expect(allowsReachedObject(parent, restart, { kind: 'card', cardId: id })).toBe(id === f.child.id);
  const expected: Record<CapabilityScope, string[]> = {
    self: [f.parent.id], children: [f.child.id], descendants: [f.child.id, f.grandchild.id],
    all: ['project', f.parent.id, f.child.id, f.grandchild.id, f.sibling.id],
  };
  for (const scope of Object.keys(expected) as CapabilityScope[]) {
    for (const id of ['project', f.parent.id, f.child.id, f.grandchild.id, f.sibling.id]) {
      const result = await invokeTestTool(f.bind('list_card_versions', [scope]), 'list_card_versions', { card_id: id });
      if (expected[scope].includes(id)) expect(result).toMatchObject({ success: true });
      else expect(result).toMatchObject({ success: false, error: expect.stringContaining('not authorized') });
      const record = await invokeTestTool(f.bind('read_record_version', [scope], ['brief.md']), 'read_record_version', { card_id: id, record_name: 'brief.md', version: 1 });
      if (expected[scope].includes(id)) expect(record).toMatchObject({ success: true });
      else expect(record).toMatchObject({ success: false, error: expect.stringContaining('not authorized') });
    }
  }
  const authority = { anchorCardId: f.parent.id, tools: [resolveRuntimeTool('card', 'write', [
    { kind: 'record', scopes: ['self'], patterns: ['status.md'] },
    { kind: 'record', scopes: ['children'], patterns: ['brief.md'] },
  ])] };
  expect(allowsReachedObject(authority, 'write', { kind: 'record', cardId: f.parent.id, name: 'brief.md' })).toBe(false);
  expect(allowsReachedObject(authority, 'write', { kind: 'record', cardId: f.child.id, name: 'status.md' })).toBe(false);
  expect(allowsReachedObject(authority, 'write', { kind: 'record', cardId: f.child.id, name: 'brief.md' })).toBe(true);
  expect(allowsReachedObject(authority, 'edit', { kind: 'record', cardId: f.child.id, name: 'brief.md' })).toBe(false);
});

it('filters actual collection/related rows before totals, cursors and projection', async () => {
  const f = fixture();
  expect(await invokeTestTool(f.bind('list_cards', ['children']), 'list_cards', {}))
    .toMatchObject({ success: true, data: { cards: { total: 1, returned: 1, items: [{ id: f.child.id }] } } });
  expect(await invokeTestTool(f.bind('get_tree', ['self', 'children']), 'get_tree', { rootId: f.parent.id, depth: 12 }))
    .toMatchObject({ success: true, data: { nodes: { total: 2, items: [{ id: f.parent.id }, { id: f.child.id }] } } });
  expect(await invokeTestTool(f.bind('get_card', ['self']), 'get_card', { id: f.parent.id, section: 'children' }))
    .toMatchObject({ success: true, data: { content: { total: 0, items: [] } } });
  expect(await invokeTestTool(f.bind('get_card', ['self', 'children']), 'get_card',
    { id: f.parent.id, section: 'children', response_bytes: 512 }))
    .toMatchObject({ success: true, data: { content: { total: 1, items: [{ id: f.child.id }] } } });
});

const collections = ['children', 'records'] as const;

function selectedPaths(root: string, id: string) {
  const head = cardHeadFile(root, id);
  const selection = JSON.parse(readFileSync(head, 'utf8'));
  return [head, cardHistoryFile(root, id, selection.ordinary.entry_id)];
}

function traceCollections(f: ReturnType<typeof fixture>) {
  const events: string[] = [];
  const io = { onRead: (path: string) => events.push(path) };
  const wrap = (check?: (id: string) => void) => (id: string) => {
    events.push(`check:${id}`);
    check!(id);
  };
  const detail = jest.spyOn(f.store, 'getCardDetail');
  const children = f.store.getCardChildren.bind(f.store);
  const records = f.store.listDeclaredRecordMetadata.bind(f.store);
  const childReader = jest.spyOn(f.store, 'getCardChildren').mockImplementation(
    (id, _io, check) => children(id, io, wrap(check)),
  );
  const recordReader = jest.spyOn(f.store, 'listDeclaredRecordMetadata').mockImplementation(
    (id, _io, selection, check) => records(id, io, selection, wrap(check)),
  );
  const invoke = async (id: string, section: typeof collections[number], scope: CapabilityScope) => {
    events.length = 0;
    childReader.mockClear();
    recordReader.mockClear();
    const result = await invokeTestTool(f.bind('get_card', [scope]), 'get_card', { id, section });
    expect(detail).not.toHaveBeenCalled();
    expect(childReader).toHaveBeenCalledTimes(section === 'children' ? 1 : 0);
    expect(recordReader).toHaveBeenCalledTimes(section === 'records' ? 1 : 0);
    return result;
  };
  return { events, invoke };
}

it.each(collections)('selects once and checks the live target before protected %s reads', async section => {
  const f = fixture();
  const { events, invoke } = traceCollections(f);
  const id = f.child.id;
  const prefix = [...['project', f.parent.id, id].flatMap(key => selectedPaths(f.projectRoot, key)), `check:${id}`];
  const protectedPath = section === 'children'
    ? cardHeadFile(f.projectRoot, f.grandchild.id)
    : cardRecordHeadFile(f.projectRoot, id, { filename: 'brief.md' });
  expect(await invoke(id, section, 'descendants')).toMatchObject({ success: true });
  if (section === 'children') {
    expect(events).toEqual([...prefix, ...selectedPaths(f.projectRoot, f.grandchild.id)]);
  } else {
    expect(events.slice(0, prefix.length)).toEqual(prefix);
    const reads = events.slice(prefix.length);
    expect(reads).toContain(protectedPath);
    for (const path of reads) expect(path.startsWith(`${cardRecordsRoot(f.projectRoot, id)}/`)).toBe(true);
  }
  writeFileSync(protectedPath, '{invalid protected head');
  expect(await invoke(id, section, 'self')).toMatchObject({ success: false, error: expect.stringContaining('not authorized') });
  expect(events).toEqual(prefix);
  await expect(invoke(id, section, 'descendants')).rejects.toThrow(/JSON/);
  expect(events.slice(0, prefix.length)).toEqual(prefix);
  expect(events.at(-1)).toBe(protectedPath);
});

it('denies history/record bodies and unlinked exact namespaces without accepting a model anchor', async () => {
  const f = fixture();
  const history = jest.spyOn(f.store, 'readCardVersion');
  expect(await invokeTestTool(f.bind('get_card_version', ['children']), 'get_card_version', { card_id: f.sibling.id, version: 1, section: 'summary' })).toMatchObject({ success: false });
  expect(history).toHaveBeenCalledTimes(1);
  const record = jest.spyOn(f.store, 'readRecordVersion');
  expect(await invokeTestTool(f.bind('read_record_version', ['children'], ['status.md']), 'read_record_version', { card_id: f.child.id, record_name: 'brief.md', version: 1 })).toMatchObject({ success: false });
  expect(record).toHaveBeenCalledTimes(1);
  const orphan = `${f.parent.id}-b`;
  mkdirSync(cardNamespace(f.projectRoot, orphan), { recursive: true });
  writeFileSync(cardHeadFile(f.projectRoot, orphan), 'not canonical JSON');
  expect(await invokeTestTool(f.bind('get_card', ['all']), 'get_card', { id: orphan, section: 'summary' })).toMatchObject({ success: false });
  expect(await invokeTestTool(f.bind('get_card', ['all']), 'get_card', { id: f.child.id, section: 'summary', anchorCardId: f.child.id })).toMatchObject({ success: false });
});

it('reaches once per bound history operation and checks before protected predecessors, including reversed pivots', async () => {
  const f = fixture();
  const first = f.store.readCardVersion(f.child.id, 1);
  if (first.kind !== 'found') throw new Error('Missing fixture artifact');
  const protectedPath = cardHistoryFile(f.projectRoot, f.child.id, first.value.entry_id);
  f.store.editCard(f.child.id, { title: 'new current' });
  writeFileSync(protectedPath, '{broken protected history');
  const reads: string[] = [];
  const list = f.store.listCardVersions.bind(f.store);
  const read = f.store.readCardVersion.bind(f.store);
  const diff = f.store.diffCardVersions.bind(f.store);
  jest.spyOn(f.store, 'listCardVersions').mockImplementation((id, _io, check) => list(id, { onRead: p => reads.push(p) }, check));
  jest.spyOn(f.store, 'readCardVersion').mockImplementation((id, v, _io, check) => read(id, v, { onRead: p => reads.push(p) }, check));
  jest.spyOn(f.store, 'diffCardVersions').mockImplementation((id, pivots, _io, check) => diff(id, pivots, { onRead: p => reads.push(p) }, check));
  const cases = [
    ['list_card_versions', { card_id: f.child.id }],
    ['get_card_version', { card_id: f.child.id, version: 1, section: 'summary' }],
    ['diff_card_versions', { card_id: f.child.id, from_version: 1, to_version: 2 }],
    ['diff_card_versions', { card_id: f.child.id, from_version: 2, to_version: 1 }],
  ] as const;
  for (const [tool, args] of cases) {
    reads.length = 0;
    expect(await invokeTestTool(f.bind(tool, ['self']), tool, args)).toMatchObject({ success: false, error: expect.stringContaining('not authorized') });
    for (const id of ['project', f.parent.id, f.child.id]) expect(reads.filter(p => p === cardHeadFile(f.projectRoot, id))).toHaveLength(1);
    expect(reads).not.toContain(protectedPath);
  }
  reads.length = 0;
  expect(await invokeTestTool(f.bind('diff_card_versions', ['children']), 'diff_card_versions', cases[3][1])).toMatchObject({ success: false, data: { code: 'invalid_card_version_pivots' } });
  expect(reads).not.toContain(protectedPath);
  expect(reads.filter(p => p === cardHeadFile(f.projectRoot, f.child.id))).toHaveLength(1);
  for (const [tool, args] of cases.slice(0, 3)) {
    reads.length = 0;
    await expect(invokeTestTool(f.bind(tool, ['children']), tool, args)).rejects.toThrow();
    expect(reads).toContain(protectedPath);
  }
});

it('preserves generic accepted record locators and denies before malformed protected record heads', async () => {
  const f = fixture();
  f.store.acceptRecord(f.child.id, 'notes.md', 'generic accepted content', { kind: 'agent', agent: 'planner' });
  expect(await invokeTestTool(f.bind('read_record_version', ['children'], ['notes.md']), 'read_record_version', { card_id: f.child.id, record_name: 'notes.md', version: 1 }))
    .toMatchObject({ success: true, data: { version: 1, version_url: `record:///notes.md?card=${f.child.id}&v=1`, content: { content: 'generic accepted content' } } });
  const protectedPath = cardRecordHeadFile(f.projectRoot, f.child.id, { filename: 'notes.md' });
  writeFileSync(protectedPath, '{broken protected record');
  const reads: string[] = [];
  const original = f.store.readRecordVersion.bind(f.store);
  jest.spyOn(f.store, 'readRecordVersion').mockImplementation((id, name, v, _io, check) => original(id, name, v, { onRead: p => reads.push(p) }, check));
  expect(await invokeTestTool(f.bind('read_record_version', ['children'], ['status.md']), 'read_record_version', { card_id: f.child.id, record_name: 'notes.md', version: 1 }))
    .toMatchObject({ success: false, error: expect.stringContaining('not authorized') });
  expect(reads).not.toContain(protectedPath);
  expect(reads.filter(p => p === cardHeadFile(f.projectRoot, f.child.id))).toHaveLength(1);
  await expect(invokeTestTool(f.bind('read_record_version', ['children'], ['notes.md']), 'read_record_version', { card_id: f.child.id, record_name: 'notes.md', version: 1 })).rejects.toThrow();
  expect(reads).toContain(protectedPath);
});

it('distinguishes linked tombstones, hidden descendants and unlinked absence without orphan reads', async () => {
  const f = fixture();
  f.store.deleteSubtrees([f.child.id], 'analyst');
  const tool = 'list_card_versions';
  expect(await invokeTestTool(f.bind(tool, ['children']), tool, { card_id: f.child.id })).toMatchObject({ success: true });
  expect(await invokeTestTool(f.bind(tool, ['self']), tool, { card_id: f.child.id })).toMatchObject({ success: false, error: expect.stringContaining('not authorized') });
  const record = (scopes: CapabilityScope[], id: string) => invokeTestTool(f.bind('read_record_version', scopes, ['brief.md']), 'read_record_version', { card_id: id, record_name: 'brief.md', version: 1 });
  expect(await record(['self'], f.child.id)).toMatchObject({ success: false, error: expect.stringContaining('not authorized') });
  expect(await record(['children'], f.child.id)).toMatchObject({ success: false, data: { code: 'record_version_not_found' } });
  writeFileSync(cardHeadFile(f.projectRoot, f.grandchild.id), '{hidden invalid head');
  const orphan = `${f.parent.id}-z`;
  mkdirSync(cardNamespace(f.projectRoot, orphan), { recursive: true });
  writeFileSync(cardHeadFile(f.projectRoot, orphan), '{orphan invalid head');
  for (const id of [f.grandchild.id, orphan, 'card-z']) {
    expect(await invokeTestTool(f.bind(tool, ['all']), tool, { card_id: id })).toMatchObject({ success: false, error: `Card '${id}' not found.` });
    expect(await record(['all'], id)).toMatchObject({ success: false, error: `Card '${id}' not found.` });
  }
  const { events, invoke } = traceCollections(f);
  for (const section of collections) {
    for (const id of [f.child.id, f.grandchild.id, orphan, 'card-z']) {
      expect(await invoke(id, section, 'self')).toMatchObject({ success: false, error: `Card '${id}' not found.` });
      const reached = id === 'card-z' ? ['project'] : id === orphan
        ? ['project', f.parent.id] : ['project', f.parent.id, f.child.id];
      expect(events).toEqual(reached.flatMap(key => selectedPaths(f.projectRoot, key)));
    }
  }
  unlinkSync(cardHeadFile(f.projectRoot, 'project'));
  for (const section of collections) {
    expect(await invoke('project', section, 'self')).toMatchObject({ success: false, error: "Card 'project' not found." });
    expect(events).toEqual([cardHeadFile(f.projectRoot, 'project')]);
  }
});

it.each(['head', 'current', 'missing-current', 'missing-head'] as const)('strictly rejects broken %s admission before a denied grant', async fault => {
  const f = fixture();
  const selected = JSON.parse(readFileSync(cardHeadFile(f.projectRoot, f.child.id), 'utf8'));
  const path = fault.endsWith('head') ? cardHeadFile(f.projectRoot, f.child.id) : cardHistoryFile(f.projectRoot, f.child.id, selected.ordinary.entry_id);
  const missing = fault.startsWith('missing');
  if (missing) unlinkSync(path); else writeFileSync(path, '{invalid admission');
  const error = missing ? /ENOENT/ : /JSON/;
  await expect(invokeTestTool(f.bind('list_card_versions', ['self']), 'list_card_versions', { card_id: f.child.id })).rejects.toThrow(error);
  const { events, invoke } = traceCollections(f);
  for (const section of collections) {
    await expect(invoke(f.child.id, section, 'self')).rejects.toThrow(error);
    expect(events.at(-1)).toBe(path);
    expect(events.some(event => event.startsWith('check:'))).toBe(false);
  }
});

it('denies Planner parent/metadata effects and activation before namespace claim, edit or lease delegation', async () => {
  const f = fixture();
  const create = jest.spyOn(f.store, 'create');
  const edit = jest.spyOn(f.store, 'editCard');
  expect(await invokeTestTool(f.bind('create_card', ['children']), 'create_card', { type: 'code', title: 'Denied', bootstrap_content: 'Requirements' })).toMatchObject({ success: false });
  expect(await invokeTestTool(f.bind('edit_card', ['self']), 'edit_card', { card_id: f.child.id, title: 'Denied' })).toMatchObject({ success: false });
  expect(await invokeTestTool(f.bind('activate_card', ['self']), 'activate_card', { card_id: f.child.id, instructions: 'Denied' })).toMatchObject({ success: false });
  expect(create).not.toHaveBeenCalled(); expect(edit).not.toHaveBeenCalled(); expect(f.activateChild).not.toHaveBeenCalled();
  expect(await invokeTestTool(f.bind('create_card', ['self']), 'create_card', { type: 'code', title: 'Granted', bootstrap_content: 'Requirements' })).toMatchObject({ success: true });
});

it('checks Analyst compiled capabilities at card effects, not only the invocation wrapper', async () => {
  const f = fixture();
  const cancel = jest.fn(async () => { throw new Error('Unexpected cancellation'); });
  const services = createAnalystMutationServices({ author: { kind: 'agent', agent: 'analyst' },
    authority: { anchorCardId: null, tools: [] }, store: f.store, configAuthority: {} as never,
    notifyCard: () => { throw new Error('Unexpected notification'); },
    submitNotification: async () => { throw new Error('Unexpected notification'); }, cancelCard: cancel });
  const create = jest.spyOn(f.store, 'create'); const deletion = jest.spyOn(f.store, 'deleteSubtrees');
  const heads = [f.child.id, f.sibling.id].map((id) => cardHeadFile(f.projectRoot, id));
  const before = heads.map((head) => readFileSync(head));
  expect(services.cards.create({ parent: f.parent.id, type: 'code', title: 'Denied', bootstrap_content: 'Requirements' })).toEqual({ kind: 'denied', reason: 'direct_object_not_authorized' });
  expect(services.cards.delete([f.child.id, f.sibling.id])).toEqual({ kind: 'denied', reason: 'direct_object_not_authorized' });
  expect(services.cards.reopen(f.child.id)).toEqual({ kind: 'denied', reason: 'direct_object_not_authorized' });
  expect(await services.cards.cancel(f.child.id)).toEqual({ kind: 'denied', reason: 'direct_object_not_authorized' });
  expect(create).not.toHaveBeenCalled(); expect(deletion).not.toHaveBeenCalled(); expect(cancel).not.toHaveBeenCalled();
  expect(heads.map((head) => readFileSync(head))).toEqual(before);
});

it('denies a missing explicitly requested descendant even when its ancestor is admitted', () => {
  const f = fixture();
  const missing = `${f.parent.id}-z`;
  const before = readFileSync(cardHeadFile(f.projectRoot, f.parent.id));
  const deletion = jest.spyOn(f.store, 'deleteSubtrees');
  const notify = (_id: string, notification: { id: string }) => ({ ok: true as const, notificationId: notification.id });
  const services = testAnalystMutationServices(f.projectRoot, f.store, notify);

  expect(services.cards.delete([f.parent.id, missing])).toEqual({ kind: 'denied', reason: `card '${missing}' does not exist` });
  expect(deletion).not.toHaveBeenCalled();
  expect(readFileSync(cardHeadFile(f.projectRoot, f.parent.id))).toEqual(before);
});
import { UNUSED_CARD_RECORD_MUTATIONS } from '../helpers/capability-grants.js';
