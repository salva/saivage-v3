import { typedPromptRoot } from '../helpers/system-template-config.js';
import { bindToolProvider } from '../helpers/bind-tool-provider.js';
import { describe, expect, it, jest } from '@jest/globals';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';


import { invokeTestTool } from '../helpers/invoke-test-tool.js';
import { buildInvocationSurfaceFixture } from '../helpers/invocation-surface-fixture.js';
import { webToolBinders, type WebProviderContext } from '../../src/tools/web-tools.js';
import { workspaceToolBinders, type WorkspaceProviderContext } from '../../src/tools/workspace-provider.js';
import { testLlmToolInvocationContext } from '../helpers/llm-test-helpers.js';
import { WebfetchDataSchema, WebfetchTextDataSchema } from '../../src/contracts/webfetch.js';
import { buildCardworkUrl, projectHistoricalToolResultForOutbound } from '../../src/contracts/index.js';
import { canonicalJson } from '../../src/schemas/index.js';
import { cardPublicWorkRoot, cardReposWorkRoot, cardWorkRoot } from '../../src/persistence/layout.js';
import { resolveRuntimeTool } from '../../src/tools/runtime-tool-catalog.js';
import { CardService, initProjectTree, testAnalystMutationServices } from '../helpers/canonical-project.js';
import { readAppLogEntries } from '../../src/persistence/app-log.js';
import { CardService as ConfiguredCardService } from '../../src/cards/card-service.js';
import { compileProjectWorkflows } from '../../src/runtime/card-process/card-process-config.js';
import { TEST_SAIVAGE_CONFIG } from '../helpers/test-saivage-config.js';
import { workflowResult } from '../helpers/workflow-result.js';
import { admitRecordMutation, mutateRecord } from '../../src/application/record-mutation-service.js';
import { testWorkspaceAuthority } from '../helpers/capability-grants.js';
import { TEST_SELECTED_CONFIG_PATH } from '../helpers/workspace-selected-config.js';
import { websearchDestinationArgs, websearchDestinationResult, withWebsearchDestinations } from '../helpers/websearch-destination-fixture.js';

function recordBindings(cards: CardService, cardId:string) {
  return {authority:{anchorCardId:cardId,tools:cards.workflows.agents.get('planner')!.tools},recordMutations:{
    admit:(request:Parameters<typeof admitRecordMutation>[1])=>admitRecordMutation(cards,request),
    mutate:(request:Parameters<typeof mutateRecord>[1])=>mutateRecord(cards,request),
  }};
}

const bindWeb = (context: WebProviderContext) => bindToolProvider('web', webToolBinders(context.cardId ? 'card' : 'global'), { authority: testWorkspaceAuthority(context.cardId ?? null), ...context });
const bindWorkspace = (context: WorkspaceProviderContext) => bindToolProvider('workspace', workspaceToolBinders, { authority: testWorkspaceAuthority(context.cardId ?? null), ...context, selectedConfigPath: TEST_SELECTED_CONFIG_PATH });

describe('WebProvider', () => {
  it('returns exact reusable managed receipts without classifying ordinary names or contents', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cardwork-receipts-'));
    const cardId = 'project';
    const area = 'public' as const;
    const publicRoot = cardPublicWorkRoot(root, cardId);
    const locator = (...pathSegments: string[]) => buildCardworkUrl({ cardId, area, pathSegments });
    const context = { projectRoot: root, cardId, agentName: 'executor' as const };
    const surface = buildInvocationSurfaceFixture('executor', [bindWorkspace(context), bindWeb(context)]);
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('fetched café', { headers: { 'content-type': 'text/plain' } }),
    );
    const url = 'https://93.184.216.34';
    try {
      mkdirSync(publicRoot, { recursive: true });
      const writeTarget = locator('tok_case?.ts');
      const content = 'needle needle\ntoken=example-fixture-value';
      expect(writeTarget).toBe('cardwork:///project/public/tok_case%3F.ts');
      const written = await invokeTestTool(surface, 'write', { path: writeTarget, content });
      expect(written).toMatchObject({
        success: true, data: { target: writeTarget, destination_kind: 'cardwork_url', bytes: Buffer.byteLength(content) },
      });
      if (!written.success) throw new Error(written.error);
      const file = (written.data as { target: string }).target;
      expect(await invokeTestTool(surface, 'read', { path: locator() })).toMatchObject({
        success: true, data: { path: locator(), entries: { total: 1, items: [{ name: 'tok_case?.ts', type: 'file' }] } },
      });
      expect(await invokeTestTool(surface, 'read', { path: file })).toMatchObject({
        success: true, data: { path: file, content: { content } },
      });
      for (const directory of [locator(), file]) {
        expect(await invokeTestTool(surface, 'glob', { directory, pattern: '**/*.ts' })).toMatchObject({
          success: true, data: { matches: { total: 1, items: [file] } },
        });
        expect(await invokeTestTool(surface, 'grep', { path: directory, pattern: 'needle' })).toMatchObject({
          success: true, data: { matches: { total: 1, items: [{ path: file, preview: 'needle needle' }] } },
        });
      }
      const edit = { path: file, old_string: 'needle', new_string: '$&' };
      expect(await invokeTestTool(surface, 'edit', edit)).toMatchObject({ success: false, error: expect.stringContaining('multiple') });
      expect(await invokeTestTool(surface, 'edit', { ...edit, replace_all: true })).toMatchObject({
        success: true, data: { path: file, replacements: 2 },
      });
      expect(readFileSync(join(publicRoot, 'tok_case?.ts'), 'utf8')).toBe('$& $&\ntoken=example-fixture-value');

      const save = locator('token=case*.ts');
      expect(save).toBe('cardwork:///project/public/token%3Dcase%2A.ts');
      const saved = await invokeTestTool(surface, 'webfetch', { url, save_as: save });
      expect(saved).toMatchObject({
        success: true, data: { saved_as: save, bytes: Buffer.byteLength('fetched café'),
          write: { kind: 'workspace_file', data: { target: save, destination_kind: 'cardwork_url' } } },
      });
      if (!saved.success) throw new Error(saved.error);
      const { write: { data: { target } } } = saved.data as { write: { data: { target: string } } };
      expect(await invokeTestTool(surface, 'read', { path: target })).toMatchObject({
        success: true, data: { path: save, content: { content: 'fetched café' } },
      });

      const prefixOnly = 'tok_';
      const ordinaryName = 'fixture.ts';
      const combined = locator(prefixOnly, ordinaryName);
      mkdirSync(join(publicRoot, prefixOnly));
      writeFileSync(join(publicRoot, prefixOnly, ordinaryName), 'untouched');
      expect(await invokeTestTool(surface, 'read', { path: locator(prefixOnly) })).toMatchObject({
        success: true, data: { entries: { total: 1, items: [{ name: ordinaryName, type: 'file' }] } },
      });
      expect(await invokeTestTool(surface, 'edit', { path: combined, old_string: 'untouched', new_string: 'edited' }))
        .toMatchObject({ success: true, data: { path: combined, replacements: 1 } });
      expect(readFileSync(join(publicRoot, prefixOnly, ordinaryName), 'utf8')).toBe('edited');
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      fetchSpy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('requires both workspace clauses before peer fetch and freshly admits the peer checkout at save', async () => {
    const root = mkdtempSync(join(tmpdir(), 'webfetch-cardwork-final-admission-'));
    const cardId = 'card-b';
    const checkout = join(cardReposWorkRoot(root, 'card-a'), 'checkout');
    const context = { projectRoot: root, cardId, agentName: 'executor' as const };
    const args = { url: 'https://93.184.216.34', save_as: 'cardwork:///card-a/repos/checkout/target.txt' };
    mkdirSync(checkout, { recursive: true });
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response('peer save bytes', { headers: { 'content-type': 'text/plain' } }));
    const invoke = (surface: ReturnType<typeof buildInvocationSurfaceFixture>, save_as = args.save_as) =>
      invokeTestTool(surface, 'webfetch', { ...args, save_as }, undefined,
        testLlmToolInvocationContext({ sessionId: `agent:executor:${cardId}`, toolName: 'webfetch' }));
    try {
      for (const denied of ['write', 'webfetch']) {
        const authority = { anchorCardId: cardId, tools: ['write', 'webfetch'].map((tool) =>
          resolveRuntimeTool('card', tool, tool === denied
            ? [{ kind: 'record', scopes: ['self'], patterns: ['*'] }]
            : [{ kind: 'workspace' }]),
        ) };
        const surface = buildInvocationSurfaceFixture('executor', [bindWeb({ ...context, authority })]);
        expect(await invoke(surface)).toMatchObject({ success: false, error: expect.stringContaining(denied) });
      }
      expect(fetchSpy).not.toHaveBeenCalled();
      const surface = buildInvocationSurfaceFixture('executor', [bindWeb(context)]);
      expect(await invoke(surface)).toMatchObject({ success: true, data: { saved_as: args.save_as,
        write: { kind: 'workspace_file', data: { target: args.save_as, destination_kind: 'cardwork_url', written: true } } } });
      const checkoutFile = join(checkout, 'target.txt');
      expect(readFileSync(checkoutFile, 'utf8')).toBe('peer save bytes');
      unlinkSync(checkoutFile);
      fetchSpy.mockImplementationOnce(async () => {
        rmdirSync(checkout);
        symlinkSync(root, checkout);
        return new Response('not saved', { headers: { 'content-type': 'text/plain' } });
      });
      expect(await invoke(surface)).toMatchObject({ success: false, error: expect.stringContaining('ordinary directories') });
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(existsSync(join(root, 'target.txt'))).toBe(false);
      expect(existsSync(checkoutFile)).toBe(false);
    } finally {
      fetchSpy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('refuses missing, invalid and vanished peer roots without creating them during save admission', async () => {
    const root = mkdtempSync(join(tmpdir(), 'webfetch-peer-root-admission-'));
    const cardId = 'card-b';
    const targetRoot = cardWorkRoot(root, 'card-a');
    const surface = buildInvocationSurfaceFixture('executor', [bindWeb({ projectRoot: root, cardId, agentName: 'executor' })]);
    const invoke = (save_as: string) => invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34', save_as }, undefined,
      testLlmToolInvocationContext({ sessionId: `agent:executor:${cardId}`, toolName: 'webfetch' }));
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response('peer tmp bytes', { headers: { 'content-type': 'text/plain' } }));
    try {
      for (const path of ['cardwork:///card-z/public/nested/file.txt', 'tmp:///card-z/nested/file.txt'])
        expect(await invoke(path)).toMatchObject({ success: false, error: expect.stringContaining('ENOENT') });
      expect(await invoke('tmp:///invalid/nested/file.txt')).toMatchObject({ success: false, error: expect.stringContaining('Invalid target card ID') });
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(existsSync(cardWorkRoot(root, 'card-z'))).toBe(false);
      expect(existsSync(cardWorkRoot(root, 'invalid'))).toBe(false);
      mkdirSync(targetRoot, { recursive: true });
      fetchSpy.mockImplementationOnce(async () => {
        expect(existsSync(join(targetRoot, 'public'))).toBe(false);
        rmdirSync(targetRoot);
        return new Response('not saved', { headers: { 'content-type': 'text/plain' } });
      });
      expect(await invoke('cardwork:///card-a/public/nested/file.txt')).toMatchObject({ success: false, error: expect.stringContaining('ENOENT') });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(existsSync(targetRoot)).toBe(false);
      mkdirSync(targetRoot);
      const tmp = 'tmp:///card-a/nested/file.txt';
      expect(await invoke(tmp)).toMatchObject({ success: true, data: { saved_as: tmp,
        write: { kind: 'workspace_file', data: { target: tmp, destination_kind: 'tmp_url', written: true } } } });
      expect(readFileSync(join(targetRoot, 'tmp/nested/file.txt'), 'utf8')).toBe('peer tmp bytes');
    } finally {
      fetchSpy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.each(['write', 'webfetch', 'neither'] as const)('checks both self record grants without workspace access (mismatch: %s)', async (mismatch) => {
    const root = mkdtempSync(join(tmpdir(), 'web-record-grants-'));
    initProjectTree(root);
    const cards = new CardService(root);
    const cardId = 'project';
    const save_as = 'record:///status.md?card=project';
    const requiredTools = ['write', 'webfetch'];
    const bindings = recordBindings(cards, cardId);
    const authority = { anchorCardId: cardId, tools: requiredTools.map((tool) =>
      resolveRuntimeTool('card', tool, [
        { kind: 'record', scopes: ['self'], patterns: [tool === mismatch ? 'brief.md' : 'status.md'] },
      ])) };
    const admit = jest.spyOn(bindings.recordMutations, 'admit');
    const mutate = jest.spyOn(bindings.recordMutations, 'mutate');
    const fetch = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected HTTP request.'));
    try {
      const surface = buildInvocationSurfaceFixture('planner', [bindWeb({
        ...bindings, authority, projectRoot: root, agentName: 'planner', cardId, store: cards,
      })]);
      if (mismatch === 'neither')
        fetch.mockResolvedValueOnce(new Response('fetched status', { headers: { 'content-type': 'text/plain' } }));
      const result = await invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34', save_as });
      const request = { path: save_as, operation: 'write', surface: 'card_agent', authority, requiredTools };
      expect(admit).toHaveBeenCalledWith(expect.objectContaining(request));
      if (mismatch !== 'neither') {
        expect(result).toMatchObject({ success: false, data: { code: 'record_mutation_denied', reason: 'writer_not_authorized' } });
        expect(fetch).not.toHaveBeenCalled();
        expect(mutate).not.toHaveBeenCalled();
        return;
      }
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(mutate).toHaveBeenCalledWith(expect.objectContaining({ ...request, content: 'fetched status' }));
      expect(result).toMatchObject({ success: true, data: { saved_as: save_as,
        write: { kind: 'record', data: { state: 'open', card_id: cardId, name: 'status.md' } } } });
      expect(cards.readRecordCurrent(cardId, 'status.md')).toMatchObject({
        kind: 'found', value: { projection: { state: 'open', draft: { content: 'fetched status' } } },
      });
    } finally { jest.restoreAllMocks(); rmSync(root, { recursive: true, force: true }); }
  });

  it('freshly denies the actual record write when its card is deleted during a deferred fetch', async () => {
    const root = mkdtempSync(join(tmpdir(), 'web-record-final-admission-')); initProjectTree(root);
    const cards = new CardService(root);
    const card = cards.create({ parent: 'project', type: 'goal', title: 'fetch target', bootstrap_content: 'Brief', created_by: 'analyst' });
    let release!: (response: Response) => void;
    const fetched = new Promise<Response>((resolve) => { release = resolve; });
    let enterFetch!: () => void;
    const fetchEntered = new Promise<void>((resolve) => { enterFetch = resolve; });
    const classify = jest.spyOn(cards, 'classifyCurrentRecord');
    const open = jest.spyOn(cards, 'openRecord'); const edit = jest.spyOn(cards, 'editRecord');
    const written = jest.fn();
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(() => { enterFetch(); return fetched; });
    try {
      const context: WebProviderContext = { ...recordBindings(cards,card.id), projectRoot: root, agentName: 'planner', cardId: card.id, store: cards, onRecordWritten: written };
      const surface = buildInvocationSurfaceFixture('planner', [bindWeb(context)]);
      const pending = invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34', save_as: `record:///status.md?card=${card.id}` });
      await fetchEntered;
      expect(classify).toHaveBeenCalledTimes(1);
      expect(open).not.toHaveBeenCalled(); expect(edit).not.toHaveBeenCalled();
      cards.deleteSubtrees([card.id], 'analyst');
      const read = jest.spyOn(cards, 'read');
      release(new Response('fetched replacement', { status: 200, headers: { 'content-type': 'text/plain' } }));
      await expect(pending).resolves.toMatchObject({ success: false, data: { code: 'record_mutation_denied', reason: 'card_not_active', operation: 'write' } });
      expect(read).toHaveBeenCalledWith(card.id);
      expect(classify).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      for (const spy of [open, edit, written]) expect(spy).not.toHaveBeenCalled();
    } finally { jest.restoreAllMocks(); rmSync(root, { recursive: true, force: true }); }
  });

  it.each(['accepted', 'no-write', 'no-webfetch', 'draft'] as const)('uses CHANGED admission and final propagation for prepared record saves: %s', async (condition) => {
    const root = mkdtempSync(join(tmpdir(), 'web-changed-record-')); initProjectTree(root);
    const config = structuredClone(TEST_SAIVAGE_CONFIG);
    if (condition === 'no-write' || condition === 'no-webfetch') {
      const absent = condition === 'no-write' ? 'write' : 'webfetch';
      config.agents.analyst!.capabilities.grants = config.agents.analyst!.capabilities.grants.map((grant) => ({ ...grant, tools: grant.tools.filter((tool) => tool !== absent) })).filter((grant) => grant.tools.length > 0);
    }
    const cards = new ConfiguredCardService(root, compileProjectWorkflows(config, { defaultPromptRoot: typedPromptRoot }));
    cards.setStatus('project', 'running');
    cards.commitActivationOutcome('project', { status: 'blocked', summary: 'blocked', result: workflowResult('BLOCKED', 'blocked') }, '2026-10-02T00:00:00.000Z');
    cards.setStatus('project', 'changed');
    if (condition === 'draft') { cards.openRecord('project', 'brief.md'); cards.editRecord('project', 'brief.md', 'workflow draft'); }
    const before = cards.readRecordCurrent('project', 'brief.md');
    const notify = jest.fn((_id: string, notice: Parameters<CardService['enqueueNotification']>[1]) => ({ ok: true as const, notificationId: notice.id }));
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected HTTP request.'));
    if (condition === 'accepted')
      fetchSpy.mockResolvedValueOnce(new Response('fetched correction', { status: 200, headers: { 'content-type': 'text/plain' } }));
    const open = jest.spyOn(cards, 'openRecord'); const edit = jest.spyOn(cards, 'editRecord'); const close = jest.spyOn(cards, 'closeRecord');
    try {
      const analystToolContext = { projectRoot: root, actor: 'analyst', surface: 'web-chat', sessionId: 'agent:analyst:global', store: cards, interventionReadiness: { assertInterventionReady() {} }, analystMutations: testAnalystMutationServices(root, cards, notify) } as never;
      const surface = buildInvocationSurfaceFixture('analyst', [bindWeb({ projectRoot: root, agentName: 'analyst', analystToolContext })]);
      const result = await invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34', save_as: 'record:///brief.md?card=project' });
      if (condition === 'accepted') {
        expect(result).toMatchObject({ success: true, data: { write: { kind: 'record', data: { state: 'closed', propagation: { ok: true } } } } });
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(cards.readRecordCurrent('project', 'brief.md')).toMatchObject({ kind: 'found', value: { projection: { state: 'closed', accepted: { content: 'fetched correction', author: { kind: 'agent', agent: 'analyst' } } } } });
        expect(notify.mock.calls.map(([id]) => id)).toEqual(['project']);
        expect(readAppLogEntries(root, 'control_action').map(({ data }) => data))
          .toMatchObject([{ action: 'record.write', outcome: 'ok' }]);
      } else {
        expect(result).toMatchObject({ success: false, data: { code: condition === 'draft' ? 'record_open_conflict' : 'record_mutation_denied', ...(condition === 'draft' ? {} : { reason: 'tool_not_authorized' }) } });
        for (const spy of [fetchSpy, open, edit, close, notify]) expect(spy).not.toHaveBeenCalled();
        expect(cards.readRecordCurrent('project', 'brief.md')).toEqual(before);
      }
      expect(cards.read('project')!.lifecycle.status).toBe('changed');
    } finally { jest.restoreAllMocks(); rmSync(root, { recursive: true, force: true }); }
  });

  it.each(['card', 'analyst'] as const)('rejects invalid %s record saves before network or record mutation', async (owner) => {
    const root = mkdtempSync(join(tmpdir(), 'web-invalid-record-')); initProjectTree(root);
    const cards = new CardService(root); const before = cards.readRecordCurrent('project', 'brief.md');
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected HTTP request.'));
    const open = jest.spyOn(cards, 'openRecord'); const edit = jest.spyOn(cards, 'editRecord'); const close = jest.spyOn(cards, 'closeRecord');
    const notify = jest.fn((_id: string, notice: Parameters<CardService['enqueueNotification']>[1]) => ({ ok: true as const, notificationId: notice.id }));
    try {
      const analystToolContext = { projectRoot: root, actor: 'analyst', surface: 'web-chat', sessionId: 'agent:analyst:global', store: cards, interventionReadiness: { assertInterventionReady() {} }, analystMutations: testAnalystMutationServices(root, cards, notify) } as never;
      const context: WebProviderContext = owner === 'analyst'
        ? { projectRoot: root, agentName: 'analyst', analystToolContext }
        : { ...recordBindings(cards,'project'), projectRoot: root, agentName: 'planner', cardId: 'project', store: cards };
      const surface = buildInvocationSurfaceFixture(owner === 'analyst' ? 'analyst' : 'planner', [bindWeb(context)]);
      for (const save_as of ['record:///brief.md', 'record:///%ZZ?card=project', 'record:///brief.md?card=project&v=1']) {
        const result = await invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34', save_as });
        expect(result.success).toBe(false);
        if (owner === 'analyst') expect(result).toMatchObject({ data: { code: 'record_mutation_invalid_target', operation: 'write' } });
      }
      expect(fetchSpy).not.toHaveBeenCalled();
      for (const spy of [open, edit, close, notify]) expect(spy).not.toHaveBeenCalled();
      expect(cards.readRecordCurrent('project', 'brief.md')).toEqual(before);
      const audits = readAppLogEntries(root, 'control_action').map((entry) => entry.data);
      expect(audits).toHaveLength(owner === 'analyst' ? 3 : 0);
      if (owner === 'analyst') expect(audits).toMatchObject(Array.from({ length: 3 }, () => ({ outcome: 'error' })));
    } finally { jest.restoreAllMocks(); rmSync(root, { recursive: true, force: true }); }
  });
  it('waits only around public fetch and resumes before result publication/finalization', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-web-provider-'));
    let release!: (response: Response) => void;
    const fetched = new Promise<Response>((resolve) => { release = resolve; });
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockReturnValue(fetched);
    const events: string[] = [];
    try {
      const surface = buildInvocationSurfaceFixture('executor', [bindWeb({ projectRoot: root, agentName: 'executor' })]);
      const context = {
        ...testLlmToolInvocationContext({ toolCallId: 'call-web', toolName: 'webfetch' }),
        waits: {
          waitExternal: async <T>(promise: Promise<T>) => { events.push('wait-enter'); const value = await promise; events.push('wait-exit'); return value; },
          waitProcess: async <T>(_id: string, _promise: Promise<T>) => { throw new Error('unexpected process wait'); },
        },
      };
      const pending = invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34', metadata_only: true }, new AbortController().signal, context);
      for (let attempt = 0; attempt < 200 && fetchSpy.mock.calls.length === 0; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 5));
      expect(fetchSpy).toHaveBeenCalled();
      expect(events).toEqual(['wait-enter']);
      release(new Response('', { status: 200, headers: { 'content-type': 'text/plain' } }));
      const result = await pending;
      if (!result.success) throw new Error(result.error);
      expect(result).toMatchObject({ success: true });
      expect(events).toEqual(['wait-enter', 'wait-exit']);
    } finally {
      fetchSpy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('exposes websearch and webfetch through an invocation surface', () => {
    const surface = buildInvocationSurfaceFixture('executor', [bindWeb({ projectRoot: '/project', agentName: 'executor' })]);
    expect([...surface.tools.keys()]).toEqual(['websearch', 'webfetch']);
  });

  it('omits parsed Websearch destinations with userinfo before counting hits', async () => {
    await withWebsearchDestinations('/unused', async (surface) => {
      const { invokeTestTool: invokeInFixture } = await import('../helpers/invoke-test-tool.js');
      expect(await invokeInFixture(surface, 'websearch', websearchDestinationArgs))
        .toEqual(websearchDestinationResult);
    });
  });

  it('validates webfetch arguments before execution', async () => {
    const surface = buildInvocationSurfaceFixture('executor', [bindWeb({ projectRoot: '/project', agentName: 'executor' })]);
    await expect(invokeTestTool(surface, 'webfetch', { url: 123 })).resolves.toMatchObject({ success: false, error: expect.stringContaining('url') });
  });

  it('rejects multimodal webfetch before fetch while accepting auto and text modes', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-web-provider-'));
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected HTTP request.'));
    try {
      const surface = buildInvocationSurfaceFixture('executor', [bindWeb({ projectRoot: root, agentName: 'executor' })]);
      await expect(invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34', read_mode: 'multimodal' })).resolves.toMatchObject({
        success: false,
        error: JSON.stringify([{
          code: 'invalid_value', values: ['auto', 'text'], path: ['read_mode'],
          message: 'Invalid option: expected one of "auto"|"text"',
        }]),
      });
      expect(fetchSpy).not.toHaveBeenCalled();

      fetchSpy
        .mockResolvedValueOnce(new Response('automatic', { status: 200, headers: { 'content-type': 'text/plain' } }))
        .mockResolvedValueOnce(new Response('forced', { status: 200, headers: { 'content-type': 'application/octet-stream' } }));
      await expect(invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34/auto', read_mode: 'auto' })).resolves.toMatchObject({ success: true, data: { kind: 'text', head: 'automatic', head_complete: true, fetch_truncated: false } });
      await expect(invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34/text', read_mode: 'text' })).resolves.toMatchObject({ success: true, data: { kind: 'text', head: 'forced', head_complete: true, fetch_truncated: false } });
    } finally {
      fetchSpy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('returns final metadata without acquiring or reading a body reader and cancels a body larger than one byte', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-web-provider-'));
    const response = new Response('body larger than one byte', { status: 404, headers: { 'content-type': 'text/plain', etag: 'final' } });
    const body = response.body!;
    const getReaderSpy = jest.spyOn(body, 'getReader');
    const cancelSpy = jest.spyOn(body, 'cancel');
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(response);
    try {
      const surface = buildInvocationSurfaceFixture('executor', [bindWeb({ projectRoot: root, agentName: 'executor' })]);
      const result = await invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34/final', metadata_only: true });

      expect(result).toMatchObject({ success: true, data: { redacted_url: 'https://93.184.216.34/final', status: 404, headers: { 'content-type': 'text/plain', etag: 'final' }, metadata_only: true } });
      expect(result).not.toHaveProperty('data.url');
      expect(getReaderSpy).not.toHaveBeenCalled();
      expect(cancelSpy).toHaveBeenCalledTimes(1);
      expect(existsSync(join(root, '.saivage/work/tmp/stash'))).toBe(false);
    } finally {
      fetchSpy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('awaits metadata redirect and final body cancellation without acquiring readers', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-web-provider-'));
    const redirect = new Response('redirect body', { status: 302, headers: { location: '/final?raw-final-query-marker=yes' } });
    const final = new Response('final body larger than one byte', { status: 207, headers: { 'content-type': 'text/plain', etag: 'redirect-final' } });
    const redirectReader = jest.spyOn(redirect.body!, 'getReader');
    const finalReader = jest.spyOn(final.body!, 'getReader');
    let releaseRedirect!: () => void;
    let releaseFinal!: () => void;
    const redirectCancellation = new Promise<void>((resolve) => { releaseRedirect = resolve; });
    const finalCancellation = new Promise<void>((resolve) => { releaseFinal = resolve; });
    const redirectCancel = jest.spyOn(redirect.body!, 'cancel').mockImplementation(() => redirectCancellation);
    const finalCancel = jest.spyOn(final.body!, 'cancel').mockImplementation(() => finalCancellation);
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(redirect).mockResolvedValueOnce(final);
    try {
      const surface = buildInvocationSurfaceFixture('executor', [bindWeb({ projectRoot: root, agentName: 'executor' })]);
      let settled = false;
      const pending = invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34/start?raw-query-marker=yes', metadata_only: true }).finally(() => { settled = true; });
      for (let attempt = 0; attempt < 200 && redirectCancel.mock.calls.length === 0; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 5));
      expect(redirectCancel).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(settled).toBe(false);

      releaseRedirect();
      for (let attempt = 0; attempt < 200 && finalCancel.mock.calls.length === 0; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 5));
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(finalCancel).toHaveBeenCalledTimes(1);
      expect(settled).toBe(false);

      releaseFinal();
      await expect(pending).resolves.toMatchObject({
        success: true,
        data: { redacted_url: 'https://93.184.216.34/final?[REDACTED]', status: 207, headers: { 'content-type': 'text/plain', etag: 'redirect-final' }, metadata_only: true },
      });
      expect(JSON.stringify(await pending)).not.toContain('raw-final-query-marker');
      expect(redirectReader).not.toHaveBeenCalled();
      expect(finalReader).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('returns model-visible provider errors for blocked private targets', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-web-provider-'));
    try {
      const surface = buildInvocationSurfaceFixture('executor', [bindWeb({ projectRoot: root, agentName: 'executor' })]);
      const result = await invokeTestTool(surface, 'webfetch', { url: 'http://127.0.0.1:1', metadata_only: true });
      expect(result).toEqual(expect.objectContaining({ success: false }));
      if (!result.success) expect(result.error).toContain('private/internal');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('routes prepared record fetch content through the same brief write operation', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-web-provider-'));
    const content = '# Goal\nFetched\n# Instructions\nUse it\n# Acceptance Criteria\nSaved';
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(content, { status: 200, headers: { 'content-type': 'text/plain' } }));
    const mutationPath = 'record:///brief.md?card=project';
    const write = jest.fn((_path: string, _content: string, _tools: readonly string[]) => ({ kind: 'returned' as const, success: true as const, data: { head_id: '11111111-1111-4111-8111-111111111111', card_id: 'project', name: 'brief.md', state: 'closed', version: 4, target_version: null, revision: 4, current_url: 'record:///brief.md?card=project', accepted_version_url: 'record:///brief.md?card=project&v=4', bytes: Buffer.byteLength(content), written: true, surface: 'analyst', propagation: { ok: true } } }));
    const admitWrite = jest.fn((_path: string) => ({ ok: true as const }));
    const readiness = Object.freeze({ assertInterventionReady() {} });
    try {
      const analystToolContext = { projectRoot: root, actor: 'analyst', surface: 'web-chat', interventionReadiness: readiness, analystMutations: { recordMutations: { admitWrite, write } } } as never;
      const surface = buildInvocationSurfaceFixture('analyst', [bindWeb({ projectRoot: root, agentName: 'analyst', analystToolContext })]);
      const result = await invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34/path?raw-query-marker=yes', save_as: mutationPath });
      expect(result).toMatchObject({ success: true, data: { redacted_url: 'https://93.184.216.34/path?[REDACTED]', saved_as: 'record:///brief.md?card=project', write: { kind: 'record', data: { current_url: 'record:///brief.md?card=project' } } } });
      expect(JSON.stringify(result)).not.toContain('raw-query-marker');
      expect(result).not.toHaveProperty('data.url');
      expect(write).toHaveBeenCalledTimes(1);
      expect(admitWrite).toHaveBeenCalledWith(mutationPath);
      expect(write).toHaveBeenCalledWith(mutationPath, content, ['write', 'webfetch']);
    } finally {
      fetchSpy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('orders audited record save preflight and readiness around the sole fetch before fresh mutation', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-web-provider-order-'));
    const events: string[] = [];
    const content = 'ordered content';
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => { events.push('fetch'); return new Response(content, { status: 200, headers: { 'content-type': 'text/plain' } }); });
    let readinessCount = 0;
    const mutationPath = 'record:///brief.md?card=project';
    const admitWrite = jest.fn(() => { events.push('preflight'); return { ok: true as const }; });
    const write = jest.fn(() => { events.push('mutate'); return { kind: 'returned' as const, success: true as const, data: { head_id: '11111111-1111-4111-8111-111111111111', card_id: 'project', name: 'brief.md', state: 'closed', version: 4, target_version: null, revision: 4, current_url: 'record:///brief.md?card=project', accepted_version_url: 'record:///brief.md?card=project&v=4', bytes: Buffer.byteLength(content), written: true, surface: 'analyst', propagation: { ok: true } } }; });
    try {
      const analystToolContext = { projectRoot: root, actor: 'analyst', surface: 'web-chat', interventionReadiness: { assertInterventionReady() { readinessCount += 1; events.push(`readiness-${readinessCount}`); } }, analystMutations: { recordMutations: { admitWrite, write } } } as never;
      const surface = buildInvocationSurfaceFixture('analyst', [bindWeb({ projectRoot: root, agentName: 'analyst', analystToolContext })]);
      await expect(invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34', save_as: mutationPath })).resolves.toMatchObject({ success: true });
      expect(events).toEqual(['readiness-1', 'preflight', 'fetch', 'readiness-2', 'mutate']);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      fetchSpy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('returns the exact record preflight failure without fetching or mutating', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-web-provider-denied-'));
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected HTTP request.'));
    const write = jest.fn();
    const conflict = { success: false as const, error: 'Record already has an open workflow draft.' as const, data: { code: 'record_open_conflict' as const, card_id: 'project', name: 'brief.md', operation: 'write' as const, current_head: 2 } };
    try {
      const analystToolContext = { projectRoot: root, actor: 'analyst', surface: 'web-chat', interventionReadiness: { assertInterventionReady() {} }, analystMutations: { recordMutations: { admitWrite: () => ({ ok: false as const, result: conflict, audit_outcome: 'error' as const }), write } } } as never;
      const surface = buildInvocationSurfaceFixture('analyst', [bindWeb({ projectRoot: root, agentName: 'analyst', analystToolContext })]);
      await expect(invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34', save_as: 'record:///brief.md?card=project' })).resolves.toEqual(conflict);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(write).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('discards the one fetched body when intervention readiness is lost before fresh mutation', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-web-provider-readiness-loss-'));
    const events:string[]=[]; let readiness=0;
    const fetchSpy=jest.spyOn(globalThis,'fetch').mockImplementation(async()=>{events.push('fetch');return new Response('discarded',{status:200,headers:{'content-type':'text/plain'}});});
    const write=jest.fn();
    try {
      const analystToolContext={projectRoot:root,actor:'analyst',surface:'web-chat',interventionReadiness:{assertInterventionReady(){readiness+=1;events.push(`readiness-${readiness}`);if(readiness===2)throw new Error('intervention unavailable');}},analystMutations:{recordMutations:{admitWrite:()=>{events.push('preflight');return {ok:true as const};},write}}} as never;
      const surface=buildInvocationSurfaceFixture('analyst',[bindWeb({projectRoot:root,agentName:'analyst',analystToolContext})]);
      await expect(invokeTestTool(surface,'webfetch',{url:'https://93.184.216.34',save_as:'record:///brief.md?card=project'})).rejects.toThrow('intervention unavailable');
      expect(events).toEqual(['readiness-1','preflight','fetch','readiness-2']);
      expect(fetchSpy).toHaveBeenCalledTimes(1);expect(write).not.toHaveBeenCalled();
    } finally {fetchSpy.mockRestore();rmSync(root,{recursive:true,force:true});}
  });

  it('keeps Analyst prepared-record overflow ahead of second readiness and mutation', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-web-provider-analyst-overflow-'));
    const events: string[] = [];
    const write = jest.fn();
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => { events.push('fetch'); return new Response('too large', { status: 404, headers: { 'content-type': 'text/plain' } }); });
    try {
      const analystToolContext = { projectRoot: root, actor: 'analyst', surface: 'web-chat', interventionReadiness: { assertInterventionReady() { events.push('readiness'); } }, analystMutations: { recordMutations: { admitWrite: () => { events.push('preflight'); return { ok: true as const }; }, write } } } as never;
      const surface = buildInvocationSurfaceFixture('analyst', [bindWeb({ projectRoot: root, agentName: 'analyst', analystToolContext })]);
      await expect(invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34', save_as: 'record:///brief.md?card=project', max_bytes: 1 })).rejects.toThrow('Response exceeded max_bytes (1).');
      expect(events).toEqual(['readiness', 'preflight', 'fetch']);
      expect(write).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.each(['ordinary', 'prepared record'] as const)('reports non-OK %s status with the projected final URL', async (branch) => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-web-provider-'));
    const fetchSpy = jest.spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('Unexpected fetch in synthetic Webfetch fixture.'))
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: '/final?key=private-query-fixture#private-fragment-fixture' } }))
      .mockResolvedValueOnce(new Response('unavailable', { status: 503, headers: { 'content-type': 'text/plain' } }));
    try {
      const url = 'https://93.184.216.34/start';
      const error = 'HTTP 503 for https://93.184.216.34/final?[REDACTED].';
      if (branch === 'ordinary') {
        const surface = buildInvocationSurfaceFixture('executor', [bindWeb({ projectRoot: root, agentName: 'executor' })]);
        await expect(invokeTestTool(surface, 'webfetch', { url })).resolves.toEqual({ success: false, error });
      } else {
        const write = jest.fn();
        const analystToolContext = { projectRoot: root, actor: 'analyst', surface: 'web-chat', interventionReadiness: { assertInterventionReady() {} }, analystMutations: { recordMutations: { admitWrite: () => ({ ok: true as const }), write } } } as never;
        const surface = buildInvocationSurfaceFixture('analyst', [bindWeb({ projectRoot: root, agentName: 'analyst', analystToolContext })]);
        await expect(invokeTestTool(surface, 'webfetch', { url, save_as: 'record:///brief.md?card=project' })).rejects.toThrow(new Error(error));
        expect(write).not.toHaveBeenCalled();
      }
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    } finally {
      fetchSpy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('returns exact destination-specific saved-write identities', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-web-destinations-'));
    const cardId = 'card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const systemTarget = `${root}/system.txt`;
    const systemUrl = `system:///${systemTarget.replace(/^\/+/, '')}`;
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    fetchSpy.mockImplementation(async () => new Response('saved', { status: 200, headers: { 'content-type': 'text/plain' } }));
    try {
      const surface = buildInvocationSurfaceFixture('executor', [bindWeb({ projectRoot: root, agentName: 'executor', cardId })]);
      const cases = [
        { save_as: './nested/./plain.txt', kind: 'project_relative', target: 'nested/plain.txt' },
        { save_as: 'project:///nested/project.txt', kind: 'project_url', target: 'project:///nested/project.txt' },
        { save_as: `tmp:///${cardId}/tmp.txt`, kind: 'tmp_url', target: `tmp:///${cardId}/tmp.txt` },
        { save_as: systemUrl, kind: 'system_url', target: systemUrl },
      ] as const;
      for (const expected of cases) {
        const result = await invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34/file', save_as: expected.save_as });
        if (!result.success) throw new Error(`${expected.kind}: ${result.error}`);
        expect(result).toMatchObject({ success: true, data: { saved_as: expected.target, write: { kind: 'workspace_file', data: { destination_kind: expected.kind, target: expected.target, bytes: 5, written: true } } } });
      }
      expect(fetchSpy).toHaveBeenCalledTimes(cases.length);
    } finally {
      fetchSpy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('returns an always-present bounded head and readable canonical content_url when incomplete', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-web-provider-'));
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    try {
      fetchSpy.mockResolvedValue(new Response('0123456789abcdef', { status: 200, headers: { 'content-type': 'text/plain' } }));
      const surface = buildInvocationSurfaceFixture('executor', [bindWeb({ projectRoot: root, agentName: 'executor' }), bindWorkspace({ projectRoot: root, agentName: 'executor', cardId: 'card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa' })]);

      const result = await invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34', max_inline_bytes: 4 });

      expect(result.success).toBe(true);
      if (!result.success) return;
      expect(result.data).toEqual(expect.objectContaining({
        kind: 'text',
        head: '0123',
        head_utf8_bytes: 4,
        fetched_text_utf8_bytes: 16,
        head_complete: false,
        fetch_truncated: false,
        content_url: expect.stringMatching(/^work:\/\/\/tmp\/stash\/webfetch-[1-9][0-9]*-[0-9a-f]{16}\.txt$/),
      }));
      expect(result.data).not.toHaveProperty('stash_path');
      expect(result.data).not.toHaveProperty('stash_url');
      expect(result.data).not.toHaveProperty('url');
      expect(result.data).not.toHaveProperty('redacted_text_utf8_bytes');
      const read = await invokeTestTool(surface, 'read', { path: (result.data as { content_url: string }).content_url });
      expect(read).toEqual(expect.objectContaining({ success: true, data: expect.objectContaining({ content: expect.objectContaining({ content: '0123456789abcdef' }) }) }));
    } finally {
      fetchSpy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('omits raw URL metadata from inline, binary, and filesystem-save results', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-web-provider-'));
    const fetchSpy = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('inline', { status: 200, headers: { 'content-type': 'text/plain' } }))
      .mockResolvedValueOnce(new Response('binary', { status: 200, headers: { 'content-type': 'application/octet-stream' } }))
      .mockResolvedValueOnce(new Response('saved', { status: 200, headers: { 'content-type': 'text/plain' } }));
    try {
      const surface = buildInvocationSurfaceFixture('executor', [bindWeb({ projectRoot: root, agentName: 'executor' })]);
      const inline = await invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34/inline?raw-query-marker=yes' });
      const binary = await invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34/binary?raw-query-marker=yes' });
      const saved = await invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34/saved?raw-query-marker=yes', save_as: 'saved.txt' });
      if (!saved.success) throw new Error(saved.error);

      expect(inline).toMatchObject({ success: true, data: { redacted_url: 'https://93.184.216.34/inline?[REDACTED]', kind: 'text', head: 'inline', head_utf8_bytes: 6, fetched_text_utf8_bytes: 6, head_complete: true, fetch_truncated: false } });
      expect(binary).toMatchObject({ success: true, data: { redacted_url: 'https://93.184.216.34/binary?[REDACTED]', content: null, binary: true } });
      expect(saved).toMatchObject({ success: true, data: { redacted_url: 'https://93.184.216.34/saved?[REDACTED]', saved_as: 'saved.txt', write: { kind: 'workspace_file', data: { destination_kind: 'project_relative', target: 'saved.txt', bytes: 5, written: true } } } });
      expect(JSON.stringify([inline, binary, saved])).not.toContain('raw-query-marker');
      for (const result of [inline, binary, saved]) expect(result).not.toHaveProperty('data.url');
    } finally {
      fetchSpy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('preserves multiline text and UTF-8 BOM with no line-count cap', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-web-provider-'));
    const text = `\uFEFF${Array.from({ length: 31 }, (_, index) => `line-${index}`).join('\r\n')}`;
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(Buffer.from(text), { status: 200, headers: { 'content-type': 'text/plain' } }));
    try {
      const surface = buildInvocationSurfaceFixture('executor', [bindWeb({ projectRoot: root, agentName: 'executor' })]);
      const result = await invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34/text' });
      expect(result).toMatchObject({ success: true, data: { head: text, head_complete: true, fetch_truncated: false } });
    } finally {
      fetchSpy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('returns an empty complete text head for a successful response with no body', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-web-provider-'));
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204, headers: { 'content-type': 'text/plain', 'content-length': '999' } }));
    try {
      const surface = buildInvocationSurfaceFixture('executor', [bindWeb({ projectRoot: root, agentName: 'executor' })]);
      await expect(invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34/no-body' })).resolves.toMatchObject({ success: true, data: { head: '', head_utf8_bytes: 0, fetched_text_utf8_bytes: 0, head_complete: true, fetch_truncated: false } });
    } finally {
      fetchSpy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('positively distinguishes exact EOF from one-byte overflow and drops an artificially split code point', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-web-provider-'));
    const cancelReleases: Array<() => void> = [];
    const cancel = jest.fn(() => new Promise<void>((resolve) => { cancelReleases.push(resolve); }));
    const response = (chunks: number[][], close: boolean) => new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(Uint8Array.from(chunk));
        if (close) controller.close();
      },
      cancel,
    }), { status: 200, headers: { 'content-type': 'text/plain' } });
    const fetchSpy = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(response([[97, 98, 99, 100]], true))
      .mockResolvedValueOnce(response([[0xe2, 0x82]], true))
      .mockResolvedValueOnce(response([[97, 98, 99, 100], [101]], false))
      .mockResolvedValueOnce(response([[0xe2, 0x82, 0xac]], false));
    try {
      const surface = buildInvocationSurfaceFixture('executor', [bindWeb({ projectRoot: root, agentName: 'executor' })]);
      await expect(invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34/exact', max_bytes: 4 })).resolves.toMatchObject({ success: true, data: { head: 'abcd', fetch_truncated: false } });
      await expect(invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34/natural-incomplete', max_bytes: 3 })).resolves.toMatchObject({
        success: true, data: { head: '\uFFFD', head_utf8_bytes: 3, fetched_text_utf8_bytes: 3, head_complete: true, fetch_truncated: false },
      });
      let overflowSettled = false;
      const overflow = invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34/overflow', max_bytes: 4 }).finally(() => { overflowSettled = true; });
      for (let attempt = 0; attempt < 200 && cancel.mock.calls.length < 1; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 5));
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(overflowSettled).toBe(false);
      cancelReleases[0]!();
      await expect(overflow).resolves.toMatchObject({ success: true, data: { head: 'abcd', fetch_truncated: true } });

      let splitSettled = false;
      const split = invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34/split', max_bytes: 2 }).finally(() => { splitSettled = true; });
      for (let attempt = 0; attempt < 200 && cancel.mock.calls.length < 2; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 5));
      expect(cancel).toHaveBeenCalledTimes(2);
      expect(splitSettled).toBe(false);
      cancelReleases[1]!();
      await expect(split).resolves.toMatchObject({ success: true, data: { head: '', fetched_text_utf8_bytes: 0, head_complete: true, fetch_truncated: true } });
    } finally {
      fetchSpy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('keeps the default and absolute fetch ceilings exact', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-web-provider-'));
    const fetchSpy = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('x'.repeat(500_000), { status: 200, headers: { 'content-type': 'text/plain' } }))
      .mockResolvedValueOnce(new Response('x'.repeat(500_001), { status: 200, headers: { 'content-type': 'text/plain' } }))
      .mockResolvedValueOnce(new Response('x'.repeat(1_000_001), { status: 200, headers: { 'content-type': 'text/plain' } }));
    try {
      const surface = buildInvocationSurfaceFixture('executor', [bindWeb({ projectRoot: root, agentName: 'executor' })]);
      await expect(invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34/default-exact' })).resolves.toMatchObject({ success: true, data: { fetched_text_utf8_bytes: 500_000, fetch_truncated: false } });
      await expect(invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34/default-overflow' })).resolves.toMatchObject({ success: true, data: { fetched_text_utf8_bytes: 500_000, fetch_truncated: true } });
      await expect(invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34/hard-cap', max_bytes: 2_000_000 })).resolves.toMatchObject({ success: true, data: { fetched_text_utf8_bytes: 1_000_000, fetch_truncated: true } });
    } finally {
      fetchSpy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('clamps tiny and negative fetch and inline limits to one byte', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-web-provider-'));
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('ab', { status: 200, headers: { 'content-type': 'text/plain' } }));
    try {
      const surface = buildInvocationSurfaceFixture('executor', [bindWeb({ projectRoot: root, agentName: 'executor' })]);
      await expect(invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34/clamped', max_bytes: -5, max_inline_bytes: -9 })).resolves.toMatchObject({ success: true, data: { head: 'a', head_utf8_bytes: 1, fetched_text_utf8_bytes: 1, head_complete: true, fetch_truncated: true } });
    } finally {
      fetchSpy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('does not convert eligible overflow cancellation failure into prefix success', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-web-provider-'));
    const response = new Response(new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(Buffer.from('ab')); },
      cancel() { throw new Error('synthetic cancellation failure'); },
    }), { status: 200, headers: { 'content-type': 'text/plain' } });
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(response);
    try {
      const surface = buildInvocationSurfaceFixture('executor', [bindWeb({ projectRoot: root, agentName: 'executor' })]);
      await expect(invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34/cancel', max_bytes: 1 })).resolves.toMatchObject({ success: false, error: 'synthetic cancellation failure' });
      expect(existsSync(join(root, '.saivage/work/tmp/stash'))).toBe(false);
    } finally {
      fetchSpy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('fails replacement-decoded expansion and preserves max-byte precedence for ineligible overflow', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-web-provider-'));
    const cancel = jest.fn(async () => { throw new Error('cancellation must not replace max-bytes failure'); });
    const oversized404 = new Response(new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(Buffer.from('oversized')); },
      cancel,
    }), { status: 404, headers: { 'content-type': 'text/plain' } });
    const fetchSpy = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(Uint8Array.from([0xff]), { status: 200, headers: { 'content-type': 'text/plain' } }))
      .mockResolvedValueOnce(oversized404)
      .mockResolvedValueOnce(new Response('oversized', { status: 200, headers: { 'content-type': 'application/octet-stream' } }))
      .mockResolvedValueOnce(new Response('oversized', { status: 200, headers: { 'content-type': 'text/plain' } }));
    try {
      const surface = buildInvocationSurfaceFixture('executor', [bindWeb({ projectRoot: root, agentName: 'executor' })]);
      await expect(invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34/malformed', max_bytes: 1 })).resolves.toMatchObject({ success: false, error: 'Decoded text exceeded max_bytes (1).' });
      await expect(invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34/missing', max_bytes: 1 })).resolves.toMatchObject({ success: false, error: 'Response exceeded max_bytes (1).' });
      await expect(invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34/binary', max_bytes: 1 })).resolves.toMatchObject({ success: false, error: 'Response exceeded max_bytes (1).' });
      await expect(invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34/save', max_bytes: 1, save_as: 'saved.txt' })).resolves.toMatchObject({ success: false, error: 'Response exceeded max_bytes (1).' });
      expect(existsSync(join(root, '.saivage/work/tmp/stash'))).toBe(false);
      expect(existsSync(join(root, 'saved.txt'))).toBe(false);
      expect(cancel).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('keeps replacement-decoding expansion successful for an ordinary save path', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-web-provider-save-decode-'));
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(Uint8Array.from([0xff]), { status: 200, headers: { 'content-type': 'text/plain' } }));
    try {
      const surface = buildInvocationSurfaceFixture('executor', [bindWeb({ projectRoot: root, agentName: 'executor' })]);
      const result = await invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34/malformed-save', max_bytes: 1, save_as: 'malformed.txt' });
      expect(result).toMatchObject({ success: true, data: { saved_as: 'malformed.txt', bytes: 3, write: { kind: 'workspace_file', data: { bytes: 3, written: true } } } });
      expect(readFileSync(join(root, 'malformed.txt'), 'utf8')).toBe('\uFFFD');
    } finally {
      fetchSpy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('keeps replacement-decoding expansion successful for an Analyst prepared record save', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-web-provider-analyst-decode-'));
    const mutationPath = 'record:///brief.md?card=project';
    const write = jest.fn((_path: string, _content: string, _tools: readonly string[]) => ({ kind: 'returned' as const, success: true as const, data: { head_id: '11111111-1111-4111-8111-111111111111', card_id: 'project', name: 'brief.md', state: 'closed', version: 4, target_version: null, revision: 4, current_url: mutationPath, accepted_version_url: `${mutationPath}&v=4`, bytes: 3, written: true, surface: 'analyst', propagation: { ok: true } } }));
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(Uint8Array.from([0xff]), { status: 200, headers: { 'content-type': 'text/plain' } }));
    try {
      const analystToolContext = { projectRoot: root, actor: 'analyst', surface: 'web-chat', interventionReadiness: { assertInterventionReady() {} }, analystMutations: { recordMutations: { admitWrite: () => ({ ok: true as const }), write } } } as never;
      const surface = buildInvocationSurfaceFixture('analyst', [bindWeb({ projectRoot: root, agentName: 'analyst', analystToolContext })]);
      await expect(invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34/malformed-record', max_bytes: 1, save_as: mutationPath })).resolves.toMatchObject({ success: true, data: { saved_as: mutationPath, bytes: 3 } });
      expect(write).toHaveBeenCalledWith(mutationPath, '\uFFFD', ['write', 'webfetch']);
    } finally {
      fetchSpy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('returns unchanged ordinary text with exact complete counts and no stash', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-web-provider-'));
    const text = '\uFEFF{"apiKey":"ordinary-example"}\n🚀';
    const bytes = Buffer.byteLength(text);
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(text, { headers: { 'content-type': 'text/plain' } }),
    );
    try {
      const surface = buildInvocationSurfaceFixture('executor', [bindWeb({ projectRoot: root, agentName: 'executor' })]);
      const result = await invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34/complete', max_inline_bytes: bytes });
      expect(result).toMatchObject({ success: true, data: {
        head: text, head_utf8_bytes: bytes, fetched_text_utf8_bytes: bytes,
        head_complete: true, fetch_truncated: false,
      } });
      expect(result).not.toHaveProperty('data.content_url');
      expect(result).not.toHaveProperty('data.redacted_text_utf8_bytes');
      expect(existsSync(join(root, '.saivage/work/tmp/stash'))).toBe(false);
      expect(projectHistoricalToolResultForOutbound(result)).toEqual(result);
    } finally {
      fetchSpy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.each(['inline', 'settled'] as const)('selects the largest proper scalar prefix at the %s boundary', async (boundary) => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-web-provider-'));
    const url = 'https://93.184.216.34/boundary';
    const prefix = '\uFEFFtoken=ordinary-example sk-[REDAC';
    const grown = `${prefix}🚀`;
    const text = `${grown}"${'after'.repeat(30)}`;
    const total = Buffer.byteLength(text);
    const timestamp = 1_800_000_000_000;
    const filename = `webfetch-${timestamp}-${createHash('sha256').update(text).digest('hex').slice(0, 16)}.txt`;
    const expected = (head: string, etag: string) => ({
      success: true,
      data: {
        kind: 'text', redacted_url: url, status: 200, headers: { 'content-type': 'text/plain', etag },
        head, head_utf8_bytes: Buffer.byteLength(head), fetched_text_utf8_bytes: total,
        head_complete: false, fetch_truncated: false,
        content_url: `work:///tmp/stash/${filename}`,
      },
    });
    const envelopeBytes = (value: unknown) => Buffer.byteLength(canonicalJson(value));
    const cap = 1_000_000;
    const fullEtag = boundary === 'settled' ? 'x'.repeat(cap - envelopeBytes(expected(grown, ''))) : 'fixture';
    const lowerEtag = boundary === 'settled' ? `${fullEtag}x` : fullEtag;
    const fetchSpy = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(text, { headers: { 'content-type': 'text/plain', etag: lowerEtag } }))
      .mockResolvedValueOnce(new Response(text, { headers: { 'content-type': 'text/plain', etag: fullEtag } }));
    const now = jest.spyOn(Date, 'now').mockReturnValue(timestamp);
    try {
      const surface = buildInvocationSurfaceFixture('executor', [bindWeb({ projectRoot: root, agentName: 'executor' })]);
      const lowerInlineCap = boundary === 'inline' ? Buffer.byteLength(grown) - 1 : total;
      const upperInlineCap = boundary === 'inline' ? Buffer.byteLength(grown) : total;
      const lower = await invokeTestTool(surface, 'webfetch', { url, max_inline_bytes: lowerInlineCap });
      const upper = await invokeTestTool(surface, 'webfetch', { url, max_inline_bytes: upperInlineCap });
      expect(lower).toEqual(expected(prefix, lowerEtag));
      expect(upper).toEqual(expected(grown, fullEtag));
      if (boundary === 'settled') {
        expect(envelopeBytes(expected(grown, lowerEtag))).toBe(cap + 1);
        expect(envelopeBytes(upper)).toBe(cap);
      }
      expect(readFileSync(join(root, '.saivage/work/tmp/stash', filename), 'utf8')).toBe(text);
    } finally {
      now.mockRestore();
      fetchSpy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('strictly rejects old text fields and noncanonical content URLs', () => {
    expect(() => WebfetchDataSchema.parse({ redacted_url: 'https://example.test/', status: 200, headers: {}, text: 'old', bytes: 3, truncated: false })).toThrow();
    const base = { kind: 'text', redacted_url: 'https://example.test/', status: 200, headers: {}, head: 'a', head_utf8_bytes: 1, fetched_text_utf8_bytes: 2, head_complete: false, fetch_truncated: false };
    const valid = { ...base, content_url: 'work:///tmp/stash/webfetch-1-0123456789abcdef.txt' };
    expect(WebfetchTextDataSchema.parse(valid)).toEqual(valid);
    expect(() => WebfetchTextDataSchema.parse({ ...valid, redacted_text_utf8_bytes: 2 })).toThrow();
    const { fetched_text_utf8_bytes: _total, ...missingTotal } = valid;
    expect(() => WebfetchTextDataSchema.parse(missingTotal)).toThrow();
    expect(() => WebfetchTextDataSchema.parse({ ...valid, fetched_text_utf8_bytes: 1_000_001 })).toThrow();
    expect(() => WebfetchTextDataSchema.parse({ ...valid, head: 'abc', head_utf8_bytes: 3 })).toThrow();
    expect(() => WebfetchTextDataSchema.parse(base)).toThrow();
    expect(() => WebfetchTextDataSchema.parse({ ...base, head: 'ab', head_utf8_bytes: 2, head_complete: true, content_url: 'work:///tmp/stash/webfetch-1-0123456789abcdef.txt' })).toThrow();
    expect(() => WebfetchTextDataSchema.parse({ ...base, head_utf8_bytes: 2, content_url: 'work:///tmp/stash/webfetch-1-0123456789abcdef.txt' })).toThrow();
    for (const content_url of [
      'work:///tmp/stash/webfetch-01-0123456789abcdef.txt',
      'work:///tmp/stash/webfetch-1-0123456789ABCDEF.txt',
      'work:///tmp/stash/webfetch-1-0123456789abcdef.txt?x=1',
      'work:///tmp/stash/%77ebfetch-1-0123456789abcdef.txt',
      'work:///tmp/stash/webfetch-1-0123456789abcdef%23.txt',
      'work:///tmp/stash/webfetch-1-0123456789abcdef%3F.txt',
      'work:///tmp/stash/webfetch-1-0123456789abcdef%2523.txt',
    ]) expect(() => WebfetchTextDataSchema.parse({ ...base, content_url })).toThrow();
  });

  it('fails fixed-envelope overflow before creating a stash directory', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-web-provider-'));
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('ordinary text', { status: 200, headers: { 'content-type': 'text/plain', etag: 'x'.repeat(1_000_000) } }));
    try {
      const surface = buildInvocationSurfaceFixture('executor', [bindWeb({ projectRoot: root, agentName: 'executor' })]);
      await expect(invokeTestTool(surface, 'webfetch', { url: 'https://93.184.216.34/fixed', max_inline_bytes: 1 })).resolves.toMatchObject({ success: false, error: 'Webfetch text result metadata exceeded the complete-result byte limit.' });
      expect(existsSync(join(root, '.saivage/work/tmp/stash'))).toBe(false);
    } finally {
      fetchSpy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
