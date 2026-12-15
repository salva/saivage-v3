import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { CardService, initProjectTree } from '../helpers/canonical-project.js';
import { cardHeadFile, cardPublicWorkRoot, cardRecordHeadFile, cardReposWorkRoot, cardWorkRoot } from '../../src/persistence/layout.js';
import { cardAgentSessionId } from '../../src/schemas/index.js';
import { resolveScopedPath } from '../../src/workspace/vfs.js';
import { BoundAgentToolSet, resolveRuntimeTool } from '../../src/tools/runtime-tool-catalog.js';
import { readProject, globProject, grepProject, writeProject, editProject, applyProjectPatch, readWorkspaceImageSource, resolveWorkspaceUrl, type WorkspaceContext, type WorkspaceContentContext } from '../../src/tools/project-file-tools.js';
import { TEST_SELECTED_CONFIG_PATH } from '../helpers/workspace-selected-config.js';
import type { DirectObjectAuthority } from '../../src/tools/direct-object-authority.js';
import { testWorkspaceAuthority, UNUSED_CARD_RECORD_MUTATIONS } from '../helpers/capability-grants.js';
import { webToolBinders } from '../../src/tools/web-tools.js';
import { bindToolProvider } from '../helpers/bind-tool-provider.js';
import { buildInvocationSurfaceFixture } from '../helpers/invocation-surface-fixture.js';
import { invokeTestTool } from '../helpers/invoke-test-tool.js';
import { testLlmToolInvocationContext } from '../helpers/llm-test-helpers.js';
import { readAppLogEntries } from '../../src/persistence/app-log.js';

const roots: string[] = [];
afterEach(() => { jest.restoreAllMocks(); for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'workspace-authority-')); roots.push(root);
  initProjectTree(root); const cards = new CardService(root);
  const child = cards.create({ parent: 'project', type: 'goal', title: 'child', bootstrap_content: 'child needle', created_by: 'analyst' });
  return { root, cards, child };
}
function recordAuthority(): DirectObjectAuthority {
  return { anchorCardId: 'project', tools: ['read', 'glob', 'grep'].map(name => resolveRuntimeTool('card', name, [
    { kind: 'record', scopes: ['self'], patterns: ['status.md'] },
    { kind: 'record', scopes: ['children'], patterns: ['brief.md'] },
  ])) };
}

function cardWorkspace(projectRoot: string, cardId: string): WorkspaceContentContext {
  return { projectRoot, selectedConfigPath: TEST_SELECTED_CONFIG_PATH, cardId, agentName: 'executor', authority: testWorkspaceAuthority(cardId) };
}

describe('workspace direct-object consumption and effects', () => {
  it('resolves an exact peer path only with its own selected card workspace grant', async () => {
    const { root, cards, child } = fixture();
    const name = 'resolve_workspace_url';
    const directory = cardPublicWorkRoot(root, child.id);
    const path = join(directory, "a b*'$.txt");
    const args = { url: `cardwork:///${child.id}/public/a%20b%2A%27%24.txt` };
    mkdirSync(directory, { recursive: true });
    writeFileSync(path, 'not a result field');
    const reference = resolveRuntimeTool('card', name, [{ kind: 'workspace' }]);
    const sessionId = cardAgentSessionId('executor', 'project');
    const runtime = {
      scope: 'card' as const, projectRoot: root, selectedConfigPath: TEST_SELECTED_CONFIG_PATH,
      store: cards, cardId: 'project', agentName: 'executor' as const, sessionId,
      recordMutations: UNUSED_CARD_RECORD_MUTATIONS,
      childCreationTypes: new Set<string>(), childActivationTypes: new Set<string>(),
      cardTypeVocabulary: cards.workflows.cardTypeVocabulary,
      parentControl: {} as never, notifyCard: () => { throw new Error('Unexpected notification'); },
      processRunner: {} as never, mcpToolInvocation: {} as never,
    };
    const surface = new BoundAgentToolSet([reference]).bind(runtime);
    expect([...surface.tools.keys()]).toEqual([name]);
    expect(surface.tools.get(name)!.inputSchema.safeParse({ ...args, path }).success).toBe(false);
    const invocation = testLlmToolInvocationContext({ sessionId, toolName: name });
    expect(await invokeTestTool(surface, name, args, undefined, invocation)).toEqual({
      success: true, data: { kind: 'file', path, directory },
    });
    expect(await invokeTestTool(surface, name, { url: 'cardwork:///card-z/public/missing.txt' }, undefined, invocation)).toEqual({
      success: false, error: 'Workspace path does not exist.',
    });
    expect(existsSync(cardWorkRoot(root, 'card-z'))).toBe(false);

    const readOnly = new BoundAgentToolSet([resolveRuntimeTool('card', 'read', [{ kind: 'workspace' }])]).bind(runtime);
    expect(await invokeTestTool(readOnly, name, args, undefined, invocation)).toMatchObject({
      success: false, error: expect.stringContaining('Unsupported tool'),
    });
    expect(() => resolveRuntimeTool('card', name, [{ kind: 'record', scopes: ['self'], patterns: ['*'] }]))
      .toThrow(/does not support record/);
    expect(() => resolveWorkspaceUrl({
      ...cardWorkspace(root, 'project'),
      authority: { anchorCardId: child.id, tools: [reference] },
    }, args)).toThrow(/caller's card binding/);
  });

  it('hands off the exact original sibling patch receipt and applies its literal text through bound tools', async () => {
    const { root, cards, child: author } = fixture();
    const verifier = cards.create({ parent: 'project', type: 'goal', title: 'Verifier', bootstrap_content: 'Verify the patch', created_by: 'analyst' });
    const bind = (projectRoot: string, store: CardService, cardId: string, names: string[]) => {
      const agentName = 'executor';
      const sessionId = cardAgentSessionId(agentName, cardId);
      const surface = new BoundAgentToolSet(names.map(name => resolveRuntimeTool('card', name, [{ kind: 'workspace' }]))).bind({
        scope: 'card', projectRoot, selectedConfigPath: TEST_SELECTED_CONFIG_PATH, store, cardId, agentName, sessionId,
        recordMutations: UNUSED_CARD_RECORD_MUTATIONS,
        childCreationTypes: new Set(), childActivationTypes: new Set(), cardTypeVocabulary: store.workflows.cardTypeVocabulary,
        parentControl: {} as never, notifyCard: () => { throw new Error('Unexpected notification'); },
        processRunner: {} as never, mcpToolInvocation: {} as never,
      });
      return (name: string, args: unknown) =>
        invokeTestTool(surface, name, args, undefined, testLlmToolInvocationContext({ sessionId, toolName: name }));
    };
    const authorCall = bind(root, cards, author.id, ['write', 'read']);
    const verify = bind(root, cards, verifier.id, ['read', 'glob', 'grep', 'apply_patch', 'write']);
    const area = `cardwork:///${author.id}/public`;
    const patch = '--- a/ordinary.txt\n+++ b/ordinary.txt\n@@ -1 +1 @@\n-before\n+after\n';
    const fixtureFile = join(root, 'ordinary.txt');
    writeFileSync(fixtureFile, 'before\n');
    const rootEntries = readdirSync(root);
    const written = await authorCall('write', { path: `${area}/change%3F.patch`, content: patch });
    expect(written).toMatchObject({ success: true, data: { target: `${area}/change%3F.patch`, destination_kind: 'cardwork_url' } });
    if (!written.success) throw new Error(written.error);
    const { target } = written.data as { target: string };
    const expectedRead = { success: true, data: { path: target, content: { content: patch, next_offset_bytes: Buffer.byteLength(patch) } } };
    expect(await authorCall('read', { path: target })).toMatchObject(expectedRead);
    const read = await verify('read', { path: target });
    expect(read).toMatchObject(expectedRead);
    if (!read.success) throw new Error(read.error);
    const { content: { content: exactPatch } } = read.data as { content: { content: string } };
    expect(await verify('apply_patch', { patch: exactPatch })).toMatchObject({ success: true });
    expect(readFileSync(fixtureFile, 'utf8')).toBe('after\n');
    expect(readFileSync(join(cardPublicWorkRoot(root, author.id), 'change?.patch'), 'utf8')).toBe(patch);
    expect(readdirSync(root)).toEqual(rootEntries);
    expect(readdirSync(cardPublicWorkRoot(root, author.id))).toEqual(['change?.patch']);
    expect(existsSync(cardWorkRoot(root, verifier.id))).toBe(false);

    const grep = await verify('grep', { path: area, pattern: 'after' });
    if (!grep.success) throw new Error(grep.error);
    const hit = (grep.data as { matches: { items: { path: string; line: number }[] } }).matches.items[0]!;
    expect(hit).toEqual({ path: target, line: 5, preview: '+after' });
    const position = { kind: 'lines', start_line: hit.line, end_line: hit.line };
    expect(await verify('read', { path: hit.path, position })).toMatchObject({ success: true, data: { path: target, lines: { items: [{ line: 5, text: '+after' }] } } });
    expect(await verify('read', { path: target, metadata_only: true })).toMatchObject({ success: true, data: { path: { content: target }, is_directory: false, size: Buffer.byteLength(patch) } });
    expect(await verify('read', { path: area })).toMatchObject({ success: true, data: { path: area, entries: { items: [{ name: 'change?.patch', type: 'file' }] } } });
    expect(await verify('glob', { directory: area, pattern: '*.patch' })).toMatchObject({ success: true, data: { matches: { items: [target] } } });
    await expect(readProject(cardWorkspace(root, verifier.id), { path: target })).resolves.toMatchObject({ record_observations: [] });

    const other = fixture();
    expect(other.child.id).toBe(author.id);
    const otherVerifier = other.cards.create({ parent: 'project', type: 'goal', title: 'Other verifier', bootstrap_content: 'Inspect the other project', created_by: 'analyst' });
    expect(otherVerifier.id).toBe(verifier.id);
    const otherAuthorCall = bind(other.root, other.cards, other.child.id, ['write']);
    expect(await otherAuthorCall('write', { path: target, content: 'separate project\n' })).toMatchObject({ success: true });
    const otherVerify = bind(other.root, other.cards, otherVerifier.id, ['read']);
    expect(await otherVerify('read', { path: target })).toMatchObject({ success: true, data: { path: target, content: { content: 'separate project\n' } } });
    expect(await verify('read', { path: target })).toMatchObject(expectedRead);

    for (const path of ['cardwork:///card-z/public/new/absent.txt', 'tmp:///card-z/new/absent.txt'])
      expect(await verify('write', { path, content: 'never create this root' })).toMatchObject({ success: false });
    expect(existsSync(cardWorkRoot(root, 'card-z'))).toBe(false);
  });

  it('requires the named card binding and selected workspace grants for cardwork', async () => {
    const { root, child } = fixture();
    const path = 'cardwork:///project/public/own.ts';
    const position = { kind: 'lines', start_line: 1, end_line: 1 } as const;
    const self = cardWorkspace(root, 'project');
    const recordOnly = ['read', 'glob', 'grep', 'write', 'edit'].map(name =>
      resolveRuntimeTool('card', name, [{ kind: 'record', scopes: ['self'], patterns: ['*'] }]));
    await expect(writeProject(self, { path, content: 'root card is a bound card' })).resolves.toMatchObject({ kind: 'applied' });
    for (const ctx of [
      { ...self, cardId: child.id }, // The selected anchor matches the target, not the caller.
      { ...self, cardId: undefined, authority: testWorkspaceAuthority() },
      { ...self, cardId: undefined },
      { ...self, authority: testWorkspaceAuthority() },
      { ...self, agentName: undefined },
      { ...self, authority: { anchorCardId: 'project', tools: recordOnly } },
      { ...self, authority: { anchorCardId: 'project', tools: [] } },
    ]) {
      await expect(readProject(ctx, { path })).rejects.toThrow();
      await expect(readProject(ctx, { path, position })).rejects.toThrow();
      await expect(globProject(ctx, { directory: path, pattern: '*' })).rejects.toThrow();
      await expect(grepProject(ctx, { path, pattern: 'root' })).rejects.toThrow();
      await expect(writeProject(ctx, { path, content: 'never overwrite' })).rejects.toThrow();
      await expect(editProject(ctx, { path, old_string: 'root', new_string: 'never edit' })).rejects.toThrow();
    }
    expect(() => readWorkspaceImageSource(self, path, 1024)).toThrow(/only/);
    await expect(readProject(self, { path })).resolves.toMatchObject({ data: { path, content: { content: 'root card is a bound card' } } });
    await expect(readProject(self, { path, position })).resolves.toMatchObject({
      data: { path, lines: { items: [{ line: 1, text: 'root card is a bound card' }] } },
      record_observations: [],
    });
    await expect(readProject(cardWorkspace(root, child.id), { path })).resolves.toMatchObject({ data: { path, content: { content: 'root card is a bound card' } } });
  });

  it.each(['public', 'tmp'] as const)('allows an owner to establish its root through %s, then a peer to create below it', async firstArea => {
    const { root, child } = fixture();
    const targetRoot = cardWorkRoot(root, child.id);
    const owner = cardWorkspace(root, child.id);
    const peer = cardWorkspace(root, 'project');
    const publicAddress = `cardwork:///${child.id}/public`;
    const tmpAddress = `tmp:///${child.id}`;
    const [ownArea, peerArea] = firstArea === 'public' ? [publicAddress, tmpAddress] : [tmpAddress, publicAddress];
    const nextArea = firstArea === 'public' ? 'tmp' : 'public';
    expect(existsSync(targetRoot)).toBe(false);
    await expect(writeProject(peer, { path: `${peerArea}/nested/new.txt`, content: 'denied' })).rejects.toThrow(/ENOENT/);
    expect(existsSync(targetRoot)).toBe(false);
    await expect(writeProject(owner, { path: `${ownArea}/origin.txt`, content: 'owner bytes' })).resolves.toMatchObject({ kind: 'applied' });
    expect(existsSync(join(targetRoot, nextArea))).toBe(false);
    const path = `${peerArea}/nested/new.txt`;
    await expect(writeProject(peer, { path, content: 'peer bytes' })).resolves.toMatchObject({ kind: 'applied', data: { target: path } });
    await expect(editProject(peer, { path, old_string: 'peer', new_string: 'edited' })).resolves.toMatchObject({ kind: 'applied' });
    expect(readFileSync(join(targetRoot, nextArea, 'nested/new.txt'), 'utf8')).toBe('edited bytes');
    expect(readFileSync(join(targetRoot, firstArea, 'origin.txt'), 'utf8')).toBe('owner bytes');
    await expect(writeProject(peer, { path: 'tmp:///invalid/new.txt', content: 'denied' })).rejects.toThrow('Invalid target card ID');
    expect(existsSync(cardWorkRoot(root, 'invalid'))).toBe(false);
  });

  it.each(['public', 'tmp', 'checkout'] as const)('does not recreate a removed peer %s floor during real write', async area => {
    const { root, child } = fixture();
    const cardRoot = cardWorkRoot(root, child.id);
    const checkout = join(cardReposWorkRoot(root, child.id), 'checkout');
    const floor = area === 'checkout' ? checkout : cardRoot;
    const [address, base] = area === 'checkout'
      ? [`cardwork:///${child.id}/repos/checkout`, checkout]
      : [area === 'public' ? `cardwork:///${child.id}/public` : `tmp:///${child.id}`, join(cardRoot, area)];
    mkdirSync(floor, { recursive: true });
    const checked: string[] = [];
    const ctx = {
      ...cardWorkspace(root, 'project'),
      assertGlobalSourceWrite(destination: string) {
        checked.push(destination);
        rmdirSync(floor);
      },
    };
    const destination = join(base, 'nested/deeper/file.txt');
    await expect(writeProject(ctx, { path: `${address}/nested/deeper/file.txt`, content: 'not written' })).rejects.toMatchObject({ code: 'ENOENT' });
    expect(checked).toEqual([destination]);
    expect(existsSync(floor)).toBe(false);
    expect(existsSync(destination)).toBe(false);
  });

  it('integrates current/versioned generic reads once, preserves optional absence, and checks before protected heads', async () => {
    const { root, cards, child } = fixture();
    const reads: string[] = [];
    const current = cards.readRecordCurrent.bind(cards);
    const version = cards.readRecordVersion.bind(cards);
    jest.spyOn(cards, 'readRecordCurrent').mockImplementation((id, name, _io, check) => current(id, name, { onRead: p => reads.push(p) }, check));
    jest.spyOn(cards, 'readRecordVersion').mockImplementation((id, name, v, _io, check) => version(id, name, v, { onRead: p => reads.push(p) }, check));
    const authority: DirectObjectAuthority = { anchorCardId: 'project', tools: [resolveRuntimeTool('card', 'read', [{ kind: 'record', scopes: ['children'], patterns: ['notes.md'] }])] };
    const ctx = { projectRoot: root, agent: { cardId: 'project', agentName: 'planner' as const }, records: cards, selection: { authority, tool: 'read' }, fail: (message: string) => new Error(message) };
    const url = `record:///notes.md?card=${child.id}`;
    expect(resolveScopedPath(ctx, url, 'read')).toMatchObject({ kind: 'record', schema: 'authored-record.v1', format: 'markdown', state: 'absent', content: '', currentSelection: true });
    expect(reads.filter(p => p === cardHeadFile(root, 'project'))).toHaveLength(1);
    expect(reads.filter(p => p === cardHeadFile(root, child.id))).toHaveLength(1);
    expect(current(child.id, 'notes.md')).toMatchObject({ kind: 'found', value: { definition: { declared: false, bootstrap: false, schema: 'authored-record.v1' }, projection: null } });
    cards.acceptRecord(child.id, 'notes.md', 'generic exact bytes', { kind: 'agent', agent: 'planner' });
    reads.length = 0;
    expect(resolveScopedPath(ctx, `${url}&v=1`, 'read')).toMatchObject({ kind: 'record', content: 'generic exact bytes', currentSelection: false, acceptedVersionUrl: `${url}&v=1` });
    for (const id of ['project', child.id]) expect(reads.filter(p => p === cardHeadFile(root, id))).toHaveLength(1);
    const protectedPath = cardRecordHeadFile(root, child.id, { filename: 'notes.md' });
    writeFileSync(protectedPath, '{malformed protected head');
    const denied = { ...ctx, selection: { authority: recordAuthority(), tool: 'read' } };
    for (const suffix of ['', '&v=1']) {
      reads.length = 0;
      expect(() => resolveScopedPath(denied, url + suffix, 'read')).toThrow('not authorized');
      expect(reads).not.toContain(protectedPath);
      expect(reads.filter(p => p === cardHeadFile(root, child.id))).toHaveLength(1);
      expect(() => resolveScopedPath(ctx, url + suffix, 'read')).toThrow();
      expect(reads).toContain(protectedPath);
    }
  });

  it('applies relative scope and same-clause name matching to current and versioned VFS reads', async () => {
    const { root, cards, child } = fixture();
    const grandchild = cards.create({ parent: child.id, type: 'code', title: 'grandchild', bootstrap_content: 'grandchild', created_by: 'analyst' });
    for (const scopes of [['self'], ['children'], ['descendants'], ['all']] as const) {
      const ctx: WorkspaceContentContext = { projectRoot: root, selectedConfigPath: TEST_SELECTED_CONFIG_PATH, cardId: 'project', agentName: 'planner', store: cards, authority: { anchorCardId: 'project', tools: [resolveRuntimeTool('card', 'read', [{ kind: 'record', scopes: [...scopes], patterns: ['brief.md'] }])] } };
      for (const id of ['project', child.id, grandchild.id]) for (const suffix of ['', '&v=1']) {
        const permitted = scopes[0] === 'all' || (scopes[0] === 'self' && id === 'project') || (scopes[0] === 'children' && id === child.id) || (scopes[0] === 'descendants' && id !== 'project');
        const result = readProject(ctx, { path: `record:///brief.md?card=${id}${suffix}` });
        if (permitted) await expect(result).resolves.toHaveProperty('data');
        else await expect(result).rejects.toThrow('not authorized');
      }
    }
    const surface = new BoundAgentToolSet([resolveRuntimeTool('global', 'read', [{ kind: 'record', scopes: ['all'], patterns: ['brief.md'] }])]).bind({ scope: 'global', projectRoot: root, agentName: 'oversight', store: cards, observationToolContext: { projectRoot: root, agentName: 'oversight', store: cards } } as never);
    for (const suffix of ['', '&v=1']) expect(await invokeTestTool(surface, 'read', { path: `record:///brief.md?card=${grandchild.id}${suffix}` })).toMatchObject({ success: true });
    const ctx: WorkspaceContentContext = { projectRoot: root, selectedConfigPath: TEST_SELECTED_CONFIG_PATH, cardId: 'project', agentName: 'planner', store: cards, authority: recordAuthority() };
    for (const suffix of ['', '&v=1']) {
      await expect(readProject(ctx, { path: `record:///status.md?card=${child.id}${suffix}` })).rejects.toThrow('not authorized');
      await expect(readProject(ctx, { path: `record:///brief.md?card=project${suffix}` })).rejects.toThrow('not authorized');
      await expect(readProject({ ...ctx, authority: { anchorCardId: 'project', tools: [] } }, { path: `record:///brief.md?card=${child.id}${suffix}` })).rejects.toThrow('not selected');
    }
  });

  it('preserves selected record absence/tombstone errors and required/malformed strict failures', async () => {
    const { root, cards, child } = fixture();
    const authority: DirectObjectAuthority = { anchorCardId: 'project', tools: [resolveRuntimeTool('card', 'read', [{ kind: 'record', scopes: ['all'], patterns: ['*.md'] }])] };
    const ctx: WorkspaceContentContext = { projectRoot: root, selectedConfigPath: TEST_SELECTED_CONFIG_PATH, cardId: 'project', agentName: 'planner', store: cards, authority };
    await expect(readProject(ctx, { path: `record:///notes.md?card=${child.id}&v=99` })).rejects.toThrow('Record not found.');
    await expect(readProject(ctx, { path: 'record:///notes.md?card=card-z' })).rejects.toThrow("Card 'card-z' not found.");
    await expect(readProject(ctx, { path: `record:///INVALID.md?card=${child.id}` })).rejects.toThrow();
    unlinkSync(cardRecordHeadFile(root, child.id, { filename: 'brief.md' }));
    await expect(readProject(ctx, { path: `record:///brief.md?card=${child.id}` })).rejects.toThrow(/Required bootstrap/);
    // Tombstone publication consumes card state only, not the now-unavailable record.
    cards.deleteSubtrees([child.id], 'analyst');
    for (const suffix of ['', '&v=1']) {
      await expect(readProject(ctx, { path: `record:///notes.md?card=${child.id}${suffix}` })).rejects.toThrow('Record not found.');
      await expect(readProject({ ...ctx, authority: recordAuthority() }, { path: `record:///notes.md?card=${child.id}${suffix}` })).rejects.toThrow('not authorized');
    }
  });

  it('carries the actual bound global policy into observations and audited Analyst file writes/edits/patches', async () => {
    const { root, cards } = fixture(); writeFileSync(join(root, 'ordinary.txt'), 'old\n');
    const selected = join(root, 'settings.yaml');
    const selectedConfigPath = join(root, 'selection-link');
    writeFileSync(selected, 'apiKey: inert config bytes');
    symlinkSync(selected, selectedConfigPath);
    const analyst = { projectRoot: root, policyAgentName: 'analyst', actor: 'analyst', surface: 'web-chat', store: cards,
      runtime: { notifyCard() { throw new Error('Unexpected notification.'); } }, analystMutations: {},
    };
    const bind = (references: DirectObjectAuthority['tools'], useAnalyst: boolean) => new BoundAgentToolSet(references).bind({
      scope: 'global', projectRoot: root, selectedConfigPath, agentName: useAnalyst ? 'analyst' : 'oversight', store: cards,
      ...(useAnalyst ? { analystToolContext: analyst } : { observationToolContext: { projectRoot: root, agentName: 'oversight', store: cards } }),
    } as never);
    const recordOnly = [resolveRuntimeTool('global', 'read', [{ kind: 'record', scopes: ['all'], patterns: ['brief.md'] }])];
    for (const useAnalyst of [false, true]) {
      const surface = bind(recordOnly, useAnalyst);
      expect(await invokeTestTool(surface, 'read', { path: 'ordinary.txt' })).toMatchObject({ success: false });
      expect(await invokeTestTool(surface, 'read', { path: 'record:///brief.md?card=project' })).toMatchObject({ success: true });
      const workspace = bind(['read', 'grep'].map(name => resolveRuntimeTool('global', name, [{ kind: 'workspace' }])), useAnalyst);
      for (const path of [selected, selectedConfigPath]) {
        expect(await invokeTestTool(workspace, 'read', { path })).toEqual({ success: false, error: 'Raw file content is unavailable.' });
        expect(await invokeTestTool(workspace, 'grep', { path, pattern: 'apiKey:' })).toEqual({ success: false, error: 'Raw file content is unavailable.' });
      }
      expect(await invokeTestTool(workspace, 'read', { path: 'ordinary.txt' })).toMatchObject({ success: true, data: { content: { content: 'old\n' } } });
    }
    const files = ['write', 'edit', 'apply_patch'].map(name => resolveRuntimeTool('global', name, [{ kind: 'workspace' }]));
    const surface = bind(files, true);
    expect(await invokeTestTool(surface, 'write', { path: 'ordinary.txt', content: 'new\n' })).toMatchObject({ success: true });
    expect(await invokeTestTool(surface, 'edit', { path: 'ordinary.txt', old_string: 'new', new_string: 'edited' })).toMatchObject({ success: true });
    expect(await invokeTestTool(surface, 'apply_patch', { patch: '--- a/ordinary.txt\n+++ b/ordinary.txt\n@@ -1 +1 @@\n-edited\n+patched\n' })).toMatchObject({ success: true });
    expect(readFileSync(join(root, 'ordinary.txt'), 'utf8')).toBe('patched\n');
    const actions = readAppLogEntries(root).filter(entry => entry.type === 'control_action');
    expect(JSON.stringify(actions)).toContain('workspace.write'); expect(JSON.stringify(actions)).toContain('workspace.edit');
    const denied = bind([resolveRuntimeTool('global', 'write', [{ kind: 'record', scopes: ['all'], patterns: ['brief.md'] }])], true);
    expect(await invokeTestTool(denied, 'write', { path: 'ordinary.txt', content: 'denied' })).toMatchObject({ success: false });
    expect(readFileSync(join(root, 'ordinary.txt'), 'utf8')).toBe('patched\n');
  });
  it('filters declaration names and canonical scopes before selected record access, totals and pages', async () => {
    const { root, cards, child } = fixture();
    cards.acceptRecord('project', 'status.md', 'root needle', { kind: 'agent', agent: 'planner' });
    // A denied current head is malformed: even metadata-only access would fail if eagerly consumed.
    writeFileSync(cardRecordHeadFile(root, 'project', { filename: 'brief.md' }), 'not json');
    writeFileSync(cardRecordHeadFile(root, child.id, { filename: 'status.md' }), 'not json');
    const ctx: WorkspaceContentContext = { projectRoot: root, selectedConfigPath: TEST_SELECTED_CONFIG_PATH, cardId: 'project', agentName: 'planner', store: cards, authority: recordAuthority() };
    const listing = (await readProject(ctx, { path: 'record:///project' })).data as any;
    expect(listing.total_entries).toBe(1); expect(listing.records.total).toBe(1);
    expect(listing.records.items.map((row: any) => row.name)).toEqual(['status.md']);
    expect((await readProject(ctx, { path: 'record:///project', position: { kind: 'collection', item_index: 1, item_byte_offset: 0 } })).data)
      .toMatchObject({ records: { total: 1, items: [], next: null } });
    expect((await readProject(ctx, { path: 'record:///project', metadata_only: true })).data).toMatchObject({ entries_count: 1 });
    const childListing = (await readProject(ctx, { path: `record:///${child.id}` })).data as any;
    expect(childListing.records.items.map((row: any) => row.name)).toEqual(['brief.md']);
    expect(await globProject(ctx, { directory: 'record:///project', pattern: '*' })).toMatchObject({ matches: { total: 1, items: ['record:///status.md?card=project'], next: null } });
    expect(await grepProject(ctx, { path: `record:///${child.id}`, pattern: 'needle' })).toMatchObject({ matches: { total: 1, items: [{ path: `record:///brief.md?card=${child.id}` }] } });
    await expect(readProject(ctx, { path: `record:///status.md?card=${child.id}` })).rejects.toThrow('not authorized');
    await expect(readProject(ctx, { path: 'record:///brief.md?card=project&v=1' })).rejects.toThrow('not authorized');
    const unavailable = { ...ctx, authority: { ...ctx.authority!, tools: [] } };
    await expect(readProject(unavailable, { path: 'record:///project' })).rejects.toThrow('not selected');
    await expect(readProject({ ...ctx, authority: testWorkspaceAuthority() }, { path: 'record:///project' })).rejects.toThrow();
  });

  it('distinguishes workspace from records and refuses missing tools before file content/effects', async () => {
    const { root, cards } = fixture(); writeFileSync(join(root, 'file.txt'), 'original');
    const ctx: WorkspaceContentContext = { projectRoot: root, selectedConfigPath: TEST_SELECTED_CONFIG_PATH, agentName: 'planner', store: cards, authority: recordAuthority() };
    await expect(readProject(ctx, { path: 'file.txt' })).rejects.toThrow('not authorized');
    await expect(readProject(ctx, { path: 'file.txt', position: { kind: 'lines', start_line: 1, end_line: 1 } })).rejects.toThrow('not authorized');
    await expect(globProject(ctx, { directory: '.', pattern: '*' })).rejects.toThrow('not authorized');
    await expect(grepProject(ctx, { path: 'file.txt', pattern: '.' })).rejects.toThrow('not authorized');
    await expect(writeProject(ctx, { path: 'file.txt', content: 'changed' })).rejects.toThrow('not authorized');
    await expect(editProject(ctx, { path: 'file.txt', old_string: 'original', new_string: 'changed' })).rejects.toThrow('not authorized');
    expect(() => readWorkspaceImageSource(ctx, 'file.txt', 100)).toThrow('not authorized');
    expect(readFileSync(join(root, 'file.txt'), 'utf8')).toBe('original');
    const permitted = { ...ctx, authority: testWorkspaceAuthority() };
    await writeProject(permitted, { path: 'file.txt', content: 'allowed' });
    await editProject(permitted, { path: 'file.txt', old_string: 'allowed', new_string: 'updated' });
    expect((await readProject(permitted, { path: 'file.txt' })).data).toMatchObject({ content: { content: 'updated' } });
    expect(readWorkspaceImageSource(permitted, 'file.txt', 100).bytes.toString()).toBe('updated');
  });

  it('checks every patch destination/source guard before any file is changed', async () => {
    const { root } = fixture(); writeFileSync(join(root, 'one.txt'), 'old\n'); writeFileSync(join(root, 'two.txt'), 'old\n');
    const patch = ['diff --git a/one.txt b/one.txt', '--- a/one.txt', '+++ b/one.txt', '@@ -1 +1 @@', '-old', '+new', 'diff --git a/two.txt b/two.txt', '--- a/two.txt', '+++ b/two.txt', '@@ -1 +1 @@', '-old', '+new', ''].join('\n');
    const checked: string[] = [];
    const ctx: WorkspaceContext = { projectRoot: root, authority: testWorkspaceAuthority(), assertGlobalSourceWrite(path) { checked.push(path); if (path.endsWith('two.txt')) throw new Error('source owner refuses'); } };
    await expect(applyProjectPatch(ctx, { patch })).rejects.toThrow('source owner refuses');
    expect(checked).toEqual([join(root, 'one.txt'), join(root, 'two.txt')]);
    expect(readFileSync(join(root, 'one.txt'), 'utf8')).toBe('old\n');
    await expect(applyProjectPatch({ ...ctx, authority: recordAuthority() }, { patch })).rejects.toThrow('not authorized');
    await expect(applyProjectPatch({ projectRoot: root, authority: testWorkspaceAuthority() }, { patch })).resolves.toMatchObject({ applied: true });
  });

  it('requires both Webfetch and write workspace destinations before network, and freshly at final save', async () => {
    const { root } = fixture();
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('fetched', { headers: { 'content-type': 'text/plain' } }));
    const authority = (web: boolean, write: boolean): DirectObjectAuthority => ({ anchorCardId: null, tools: [
      resolveRuntimeTool('global', 'webfetch', web ? [{ kind: 'workspace' }] : undefined),
      ...(write ? [resolveRuntimeTool('global', 'write', [{ kind: 'workspace' }])] : []),
    ] });
    const invoke = (bound: DirectObjectAuthority, save_as?: string) => {
      const surface = buildInvocationSurfaceFixture('analyst', [bindToolProvider('web', webToolBinders('global'), { projectRoot: root, agentName: 'analyst', authority: bound })]);
      return invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34/', ...(save_as ? { save_as } : {}) });
    };
    for (const [web, write] of [[false, true], [true, false]]) {
      const result = await invoke(authority(web!, write!), 'saved.txt'); expect(result.success).toBe(false);
    }
    for (const deniedTool of ['write', 'webfetch']) {
      const mismatched: DirectObjectAuthority = { anchorCardId: null, tools: ['webfetch', 'write'].map(name =>
        resolveRuntimeTool('global', name, name === deniedTool
          ? [{ kind: 'record', scopes: ['all'], patterns: ['brief.md'] }]
          : [{ kind: 'workspace' }])) };
      expect((await invoke(mismatched, 'saved.txt')).success).toBe(false);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    expect((await invoke(authority(false, false))).success).toBe(true);
    for (const index of [0, 1]) {
      const selected = authority(true, true);
      fetchSpy.mockImplementationOnce(async () => {
        (selected.tools as any[]).splice(index, 1);
        return new Response('late', { headers: { 'content-type': 'text/plain' } });
      });
      expect((await invoke(selected, 'saved.txt')).success).toBe(false);
      expect(existsSync(join(root, 'saved.txt'))).toBe(false);
    }
    expect((await invoke(authority(true, true), 'saved.txt')).success).toBe(true);
    expect(readFileSync(join(root, 'saved.txt'), 'utf8')).toBe('fetched');
  });
});
