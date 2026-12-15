import { afterEach, describe, expect, it, jest } from '@jest/globals';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Instrument real fixture I/O, without replacing the mutation owners. Hooks
// model cancellation after a known file effect and uncertain audit publication.
let afterFileWrite: (() => void) | undefined;
let beforeAppend: (() => void) | undefined;
let fileWrites = 0;
let appendAttempts = 0;
jest.unstable_mockModule('node:fs', () => ({
  ...fs,
  writeFileSync: (...args: Parameters<typeof fs.writeFileSync>) => {
    fs.writeFileSync(...args); fileWrites++; afterFileWrite?.();
  },
  writeSync: (...args: any[]) => {
    appendAttempts++; beforeAppend?.();
    return (fs.writeSync as (...args: any[]) => number)(...args);
  },
}));

const { CardService, initProjectTree, testAnalystMutationServices } = await import('../helpers/canonical-project.js');
const { analystWorkspaceToolBinders, globalWorkspaceObservationToolBinders } = await import('../../src/tools/workspace-provider.js');
const { analystCardToolBinders } = await import('../../src/tools/analyst-card-tools.js');
const { bindToolProvider } = await import('../helpers/bind-tool-provider.js');
const { buildInvocationSurfaceFixture } = await import('../helpers/invocation-surface-fixture.js');
const { testLlmToolInvocationContext, scriptedAdmissionProvider, testCompactionPolicy, unusedSummarizerProvider } = await import('../helpers/llm-test-helpers.js');
const { invokeToolForLlm, llmToolDefinition } = await import('../../src/tools/invocation.js');
const { compileInvocationToolContract } = await import('../../src/runtime/actors/context/context-blocks.js');
const { settleToolResultForConversation } = await import('../../src/runtime/actors/llm-delivery-log.js');
const { readAppLogEntries } = await import('../../src/persistence/app-log.js');
const { PublicationOutcomeUnknownError, AnalystInterventionNotReadyError } = await import('../../src/contracts/index.js');
const { AnalystSession } = await import('../../src/runtime/actors/analyst-session.js');
const { testApplicationFatalPort } = await import('../helpers/test-application-fatal-port.js');
const { workflowResult } = await import('../helpers/workflow-result.js');
const { cardHeadFile } = await import('../../src/persistence/layout.js');
const { testWorkspaceAuthority } = await import('../helpers/capability-grants.js');
const { createTestConfigAuthority } = await import('../helpers/project-config.js');
import type { ToolContext } from '../../src/tools/analyst-tool-types.js';
import type { ProviderTurnCompletion } from '../../src/contracts/index.js';
import type { CardNotification } from '../../src/schemas/index.js';

const roots: string[] = [];
afterEach(() => {
  afterFileWrite = undefined; beforeAppend = undefined; jest.restoreAllMocks();
  while (roots.length) fs.rmSync(roots.pop()!, { recursive: true, force: true });
});

function harness(notify = jest.fn((_id: string, notice: CardNotification) => ({ ok: true as const, notificationId: notice.id }))) {
  const projectRoot = fs.mkdtempSync(join(tmpdir(), 'analyst-mutation-effects-')); roots.push(projectRoot); initProjectTree(projectRoot);
  const configAuthority = createTestConfigAuthority(projectRoot, { relativePath: '.saivage/saivage.yaml' });
  const cards = new CardService(projectRoot);
  const readiness = jest.fn();
  const context = {
    authority: testWorkspaceAuthority(), policyAgentName: 'analyst', projectRoot, actor: 'analyst', surface: 'web-chat', sessionId: 'agent:analyst:global', store: cards,
    configAuthority, selectedConfigPath: configAuthority.path,
    cardTypeVocabulary: [...cards.workflows.cardTypes.keys()],
    interventionReadiness: { assertInterventionReady: readiness },
    runtime: { notifyCard: notify }, analystMutations: testAnalystMutationServices(projectRoot, cards, notify),
  } as unknown as ToolContext & { selectedConfigPath: string };
  const surface = buildInvocationSurfaceFixture('analyst', [bindToolProvider('workspace', analystWorkspaceToolBinders, context), bindToolProvider('cards', analystCardToolBinders, context)]);
  async function invoke(name: string, args: unknown, signal?: AbortSignal) {
    const settlement = await invokeToolForLlm(surface, name, args, testLlmToolInvocationContext({ toolName: name }), signal);
    const definition = surface.tools.get(name)!;
    return settleToolResultForConversation(name, compileInvocationToolContract(llmToolDefinition(definition), definition.resultPolicyTemplate), settlement).providerResult;
  }
  return { projectRoot, cards, readiness, notify, surface, invoke, audits: () => readAppLogEntries(projectRoot, 'control_action').map((entry) => entry.data) };
}

describe('Analyst literal edits', () => {
  const path = 'record:///brief.md?card=project';
  const literal = "é[$&][$$][$`][$'][$1]";
  function seeded(content: string) {
    const h = harness();
    const seed = h.cards.acceptRecord('project', 'brief.md', content, { kind: 'agent', agent: 'analyst' });
    completeProject(h.cards);
    return { ...h, seed };
  }

  it.each([
    { initial: 'AneedleC', flag: {}, expected: `A${literal}C` },
    { initial: 'AneedleCneedleE', flag: { replace_all: true }, expected: `A${literal}C${literal}E` },
  ])('accepts and propagates literal replacements in $initial', async ({ initial, flag, expected }) => {
    const h = seeded(initial);
    const result = await h.invoke('edit', { path, old_string: 'needle', new_string: literal, ...flag });
    const after = h.cards.readRecordCurrent('project', 'brief.md');
    if (after.kind !== 'found' || !after.value.projection) throw new Error('Missing edited brief');
    const current = after.value.projection;
    const version = h.seed.accepted!.source_version + 1;
    const bytes = Buffer.byteLength(expected);
    expect(current).toMatchObject({
      state: 'closed', draft: null, revision: h.seed.revision + 1,
      accepted: { content: expected, author: { kind: 'agent', agent: 'analyst' }, source_version: version, size_bytes: bytes },
    });
    expect(current.headId).not.toBe(h.seed.headId);
    expect(result).toMatchObject({ success: true, data: {
      state: 'closed', surface: 'analyst', written: true, version, revision: current.revision,
      head_id: current.headId, bytes, propagation: { ok: true },
    } });
    expect(h.readiness).toHaveBeenCalledTimes(1);
    expect(h.cards.read('project')!.lifecycle.status).toBe('changed');
    expect(h.notify).toHaveBeenCalledTimes(1);
    expect(h.notify).toHaveBeenCalledWith('project', expect.anything());
    const audits = h.audits();
    expect(audits).toMatchObject([{ action: 'record.edit', outcome: 'ok', target_id: path, params_summary: JSON.stringify({ path, ...flag }) }]);
    expect(JSON.stringify(audits)).not.toContain('needle');
    expect(JSON.stringify(audits)).not.toContain(literal);
  });

  it.each([
    { initial: 'AneedleCneedleE', old_string: 'needle', new_string: literal, code: 'record_edit_old_string_multiple_matches' },
    { initial: 'A$&C', old_string: '$&', new_string: '$&', code: 'record_content_unchanged' },
    { initial: 'AB', old_string: '', new_string: literal, code: null },
  ])('preserves the closed selection on refusal for $initial', async ({ initial, old_string, new_string, code }) => {
    const h = seeded(initial);
    const before = h.cards.readRecordCurrent('project', 'brief.md');
    const result = await h.invoke('edit', { path, old_string, new_string });
    if (code === null) {
      expect(result).toMatchObject({ success: false, error: expect.stringContaining('old_string') });
      expect(h.readiness).not.toHaveBeenCalled();
      expect(h.audits()).toEqual([]);
    } else {
      expect(result).toMatchObject({ success: false, data: { code } });
      expect(h.readiness).toHaveBeenCalledTimes(1);
      expect(h.audits()).toMatchObject([{ action: 'record.edit', outcome: 'error' }]);
    }
    expect(h.cards.readRecordCurrent('project', 'brief.md')).toEqual(before);
    expect(h.cards.read('project')!.lifecycle.status).toBe('done');
    expect(h.notify).not.toHaveBeenCalled();
  });

  it('writes matched equal file text once but never executes an empty needle', async () => {
    const h = harness();
    const path = 'equal.txt';
    fs.writeFileSync(join(h.projectRoot, path), '$&');
    const before = fileWrites;
    expect(await h.invoke('edit', { path, old_string: '$&', new_string: '$&' })).toMatchObject({
      success: true, data: { edited: true, replacements: 1, bytes: 2 },
    });
    expect(fileWrites - before).toBe(1);
    expect(await h.invoke('edit', { path, old_string: '', new_string: 'x', replace_all: true })).toMatchObject({
      success: false, error: expect.stringContaining('old_string'),
    });
    expect(fileWrites - before).toBe(1);
    expect(fs.readFileSync(join(h.projectRoot, path), 'utf8')).toBe('$&');
    expect(h.audits()).toMatchObject([{ action: 'workspace.edit', outcome: 'ok' }]);
    expect(h.readiness).not.toHaveBeenCalled();
  });
});

describe('Analyst non-record editor audit', () => {
  it.each(['unexpected', 'publication_unknown'] as const)('preserves %s record publication failure and its audit boundary', async (kind) => {
    const h = harness();
    const fault = kind === 'unexpected' ? new Error('record mutation fault') : new PublicationOutcomeUnknownError();
    jest.spyOn(h.cards, 'acceptRecord').mockImplementation(() => { throw fault; });
    const close = jest.spyOn(h.cards, 'closeRecord');
    await expect(h.invoke('write', { path: 'record:///brief.md?card=project', content: 'changed' })).rejects.toBe(fault);
    expect(close).not.toHaveBeenCalled(); expect(h.notify).not.toHaveBeenCalled();
    expect(h.audits()).toHaveLength(kind === 'unexpected' ? 1 : 0);
    if (kind === 'unexpected') expect(h.audits()).toMatchObject([{ outcome: 'error', error: fault.message }]);
  });
  it.each(['write', 'edit'] as const)('audits invalid record %s once per call without mutation or propagation', async (name) => {
    const h = harness(); const before = h.cards.readRecordCurrent('project', 'brief.md');
    const read = jest.spyOn(h.cards, 'read'); const classify = jest.spyOn(h.cards, 'classifyCurrentRecord');
    for (const path of ['record:///brief.md', 'record:///%ZZ?card=project', 'record:///brief.md?card=project&v=1']) {
      const args = name === 'write' ? { path, content: 'changed' } : { path, old_string: 'Goal', new_string: 'changed' };
      expect(await h.invoke(name, args)).toMatchObject({ success: false, data: { code: 'record_mutation_invalid_target', operation: name } });
    }
    expect(read).not.toHaveBeenCalled(); expect(classify).not.toHaveBeenCalled();
    expect(h.audits()).toHaveLength(3);
    expect(h.audits()).toMatchObject(Array.from({ length: 3 }, () => ({ action: `record.${name}`, outcome: 'error' })));
    expect(h.readiness).toHaveBeenCalledTimes(3); expect(h.notify).not.toHaveBeenCalled();
    expect(h.cards.readRecordCurrent('project', 'brief.md')).toEqual(before);
  });

  it('keeps invalid-target audit publication uncertainty fatal', async () => {
    const h = harness(); await h.invoke('write', { path: 'seed.txt', content: 'seed audit' });
    const before = appendAttempts; beforeAppend = () => { throw new Error('audit I/O failed'); };
    await expect(h.invoke('write', { path: 'record:///brief.md', content: 'changed' })).rejects.toBeInstanceOf(PublicationOutcomeUnknownError);
    expect(appendAttempts - before).toBe(1);
  });
  it('writes and edits during a real running-session turn, without readiness and without content in audit summaries', async () => {
    const h = harness(); h.cards.setStatus('project', 'running');
    h.readiness.mockImplementation(() => { throw new Error('must not request intervention readiness'); });
    let turn = 0;
    const completeTurn = jest.fn(async (): Promise<ProviderTurnCompletion> => {
      turn++;
      if (turn <= 2) return { result: { kind: 'tool_calls', tool_calls: [{ id: `file-${turn}`, type: 'function', function: { name: turn === 1 ? 'write' : 'edit', arguments: JSON.stringify(turn === 1 ? { path: 'example.txt', content: 'private-before' } : { path: 'example.txt', old_string: 'private-before', new_string: 'private-after', replace_all: true }) } }] }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion;
      return { result: { kind: 'message', content: 'edited' }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion;
    });
    const session = new AnalystSession({
      cardTypeVocabulary: [...h.cards.workflows.cardTypes.keys()], fatalPort: testApplicationFatalPort, sessionId: 'agent:analyst:global', agentName: 'analyst',
      modelParams: { temperature: 0, maxTokens: 1000 }, capabilityRequest: { requiresTools: true, requiresExclusiveToolChoice: true },
      candidateChain: [{ provider: 'test', account: null, model: 'test-model' }], routeUsableInputTokens: 80_000,
      promptTemplates: { render: () => ({ text: 'test' }) }, restartCapability: { available: false }, provider: scriptedAdmissionProvider(completeTurn),
      conversations: { projectRoot: h.projectRoot }, compactionPolicy: testCompactionPolicy,
      compactor: { shouldCompact: () => false, compact: () => Promise.reject(new Error('Unexpected compaction')) }, summarizerProvider: unusedSummarizerProvider,
      cardStore: h.cards, runtimeCurrent: () => ({ status: 'running', currentCardId: 'project' }), runtimeProjectionChanged() {},
      createInvocationSurface: () => h.surface, shutdownProcesses: async () => {},
    });
    const response = await session.submit({ userContent: 'edit file' });
    expect(response.toolInvocations!.map((invocation) => invocation.result.success)).toEqual([true, true]);
    expect(completeTurn).toHaveBeenCalledTimes(3);
    expect(fs.readFileSync(join(h.projectRoot, 'example.txt'), 'utf8')).toBe('private-after');
    expect(h.readiness).not.toHaveBeenCalled();
    expect(h.notify).not.toHaveBeenCalled();
    expect(h.audits()).toMatchObject([
      { action: 'workspace.write', outcome: 'ok', target_kind: null, target_id: 'example.txt', safety_class: 'low', params_summary: '{"path":"example.txt"}' },
      { action: 'workspace.edit', outcome: 'ok', target_kind: null, target_id: 'example.txt', params_summary: '{"path":"example.txt","replace_all":true}' },
    ]);
    expect(JSON.stringify(h.audits())).not.toMatch(/private-before|private-after/);
  });

  it.each(['project', 'system'])('preserves supported scoped routing and one audit per operation: %s', async (scheme) => {
    const h = harness();
    const relative = 'scoped.txt';
    const path = scheme === 'system' ? `system:///${join(h.projectRoot, relative).replace(/^\/+/, '')}` : 'project:///scoped.txt';
    expect(await h.invoke('write', { path, content: 'before' })).toMatchObject({ success: true });
    expect(await h.invoke('edit', { path, old_string: 'before', new_string: 'after' })).toMatchObject({ success: true });
    expect(fs.readFileSync(join(h.projectRoot, relative), 'utf8')).toBe('after');
    expect(h.audits().map((entry) => [entry.action, entry.outcome, entry.target_id])).toEqual([['workspace.write', 'ok', path], ['workspace.edit', 'ok', path]]);
    expect(h.readiness).not.toHaveBeenCalled();
  });

  it('settles expected invalid path and absent edit text failures as errors without mutation', async () => {
    const h = harness(); fs.writeFileSync(join(h.projectRoot, 'existing.txt'), 'unchanged');
    const before = fileWrites;
    expect(await h.invoke('write', { path: '../outside.txt', content: 'blocked' })).toMatchObject({ success: false });
    // Global Analyst has no caller card for tmp mutations, even for an existing file.
    const tmp = join(h.projectRoot, '.saivage/work/cards/project/tmp');
    fs.mkdirSync(tmp, { recursive: true });
    fs.writeFileSync(join(tmp, 'scoped.txt'), 'existing tmp bytes');
    expect(await h.invoke('read', { path: 'tmp:///project/scoped.txt' }))
      .toMatchObject({ success: true, data: { content: { content: 'existing tmp bytes' } } });
    expect(await h.invoke('write', { path: 'tmp:///project/scoped.txt', content: 'blocked' })).toMatchObject({ success: false });
    expect(await h.invoke('edit', { path: 'existing.txt', old_string: 'absent', new_string: 'changed' })).toMatchObject({ success: false });
    expect(fileWrites).toBe(before);
    expect(fs.readFileSync(join(tmp, 'scoped.txt'), 'utf8')).toBe('existing tmp bytes');
    expect(fs.readFileSync(join(h.projectRoot, 'existing.txt'), 'utf8')).toBe('unchanged');
    expect(h.audits().map((entry) => entry.outcome)).toEqual(['error', 'error', 'error']);
    expect(h.readiness).not.toHaveBeenCalled();
  });

  it.each(['write', 'edit'])('pre-entry cancellation of %s has no effect or audit', async (name) => {
    const h = harness(); fs.writeFileSync(join(h.projectRoot, 'existing.txt'), 'before');
    const abort = new AbortController(); abort.abort(); const before = fileWrites;
    const args = name === 'write' ? { path: 'existing.txt', content: 'after' } : { path: 'existing.txt', old_string: 'before', new_string: 'after' };
    expect(await h.invoke(name, args, abort.signal)).toMatchObject({ success: false });
    expect(fileWrites).toBe(before); expect(h.audits()).toEqual([]);
    expect(fs.readFileSync(join(h.projectRoot, 'existing.txt'), 'utf8')).toBe('before');
  });

  it.each(['write', 'edit'])('preserves known %s success when cancellation arrives after the effect', async (name) => {
    const h = harness(); fs.writeFileSync(join(h.projectRoot, 'known.txt'), 'before');
    const abort = new AbortController(); afterFileWrite = () => abort.abort();
    const args = name === 'write' ? { path: 'known.txt', content: 'applied' } : { path: 'known.txt', old_string: 'before', new_string: 'applied' };
    expect(await h.invoke(name, args, abort.signal)).toMatchObject({ success: true });
    expect(h.audits()).toMatchObject([{ outcome: 'ok' }]);
    expect(fs.readFileSync(join(h.projectRoot, 'known.txt'), 'utf8')).toBe('applied');
  });

  it.each(['write', 'edit'])('%s propagates file publication uncertainty without audit or replay', async (name) => {
    const h = harness(); fs.writeFileSync(join(h.projectRoot, 'existing.txt'), 'before');
    const unknown = new PublicationOutcomeUnknownError();
    afterFileWrite = () => { throw unknown; };
    const beforeWrites = fileWrites; const beforeAppends = appendAttempts;
    const args = name === 'write' ? { path: 'existing.txt', content: 'after' } : { path: 'existing.txt', old_string: 'before', new_string: 'after' };
    await expect(h.invoke(name, args)).rejects.toBe(unknown);
    expect(fileWrites - beforeWrites).toBe(1); expect(appendAttempts).toBe(beforeAppends);
    expect(h.audits()).toEqual([]); expect(h.readiness).not.toHaveBeenCalled();
  });

  it('audits an unexpected file-owner exception once and preserves the exception', async () => {
    const h = harness(); const unexpected = new Error('unexpected file-owner fault');
    afterFileWrite = () => { throw unexpected; }; const before = fileWrites;
    await expect(h.invoke('write', { path: 'existing.txt', content: 'applied' })).rejects.toBe(unexpected);
    expect(fileWrites - before).toBe(1); expect(h.audits()).toMatchObject([{ outcome: 'error', error: unexpected.message }]);
    expect(h.audits()).toHaveLength(1);
  });

  it.each(['write', 'edit'])('does not repeat %s or append another audit after uncertain audit publication', async (name) => {
    const h = harness(); fs.writeFileSync(join(h.projectRoot, 'existing.txt'), 'before');
    // Establish the canonical append target so the fault is at append, not a
    // known pre-publication failure writing a first-publication temporary.
    await h.invoke('write', { path: 'seed.txt', content: 'seed audit' });
    const beforeWrites = fileWrites; const beforeAppends = appendAttempts;
    beforeAppend = () => { throw new Error('audit I/O failed'); };
    const args = name === 'write' ? { path: 'existing.txt', content: 'after' } : { path: 'existing.txt', old_string: 'before', new_string: 'after' };
    await expect(h.invoke(name, args)).rejects.toBeInstanceOf(PublicationOutcomeUnknownError);
    expect(fileWrites - beforeWrites).toBe(1); expect(appendAttempts - beforeAppends).toBe(1);
    beforeAppend = undefined;
    // Test-only fresh observation, never follow-up in the uncertain owner.
    expect(fs.readFileSync(join(h.projectRoot, 'existing.txt'), 'utf8')).toBe('after');
  });

  it.each(['write', 'edit'])('retains record %s intervention readiness denial', async (name) => {
    const h = harness(); completeProject(h.cards); h.cards.setStatus('project', 'changed'); const before = h.cards.readRecordCurrent('project', 'brief.md');
    h.readiness.mockImplementation(() => { throw new AnalystInterventionNotReadyError(); });
    const args = name === 'write' ? { path: 'record:///brief.md?card=project', content: 'changed' } : { path: 'record:///brief.md?card=project', old_string: 'x', new_string: 'y' };
    expect(await h.invoke(name, args)).toMatchObject({ success: false, data: { code: 'intervention_not_ready' } });
    expect(h.readiness).toHaveBeenCalledTimes(1); expect(h.audits()).toMatchObject([{ action: `record.${name}`, outcome: 'denied' }]);
    expect(h.cards.readRecordCurrent('project', 'brief.md')).toEqual(before);
  });

  it('preserves named shared observation composition and Analyst binding order', () => {
    expect(analystWorkspaceToolBinders.map((binder) => binder.name)).toEqual(['read', 'view_image', 'write', 'edit', 'glob', 'grep']);
    expect(globalWorkspaceObservationToolBinders.map((binder) => binder.name)).toEqual(['read', 'view_image', 'glob', 'grep']);
    for (const observation of globalWorkspaceObservationToolBinders) expect(analystWorkspaceToolBinders).toContain(observation);
  });
});

function create(cards: InstanceType<typeof CardService>, parent = 'project') {
  return cards.create({ parent, type: 'goal', title: 'fixture', bootstrap_content: 'Brief', created_by: 'analyst' });
}

function cardBytes(projectRoot: string) {
  const directory = join(projectRoot, '.saivage', 'cards');
  return Object.fromEntries(fs.readdirSync(directory, { recursive: true, withFileTypes: true }).map((entry) => {
    const path = join(entry.parentPath, entry.name);
    return [path, entry.isDirectory() ? '<directory>' : fs.readFileSync(path).toString('base64')];
  }));
}

function completeProject(cards: InstanceType<typeof CardService>) {
  cards.setStatus('project', 'running');
  cards.commitActivationOutcome('project', { status: 'done', summary: 'done', result: workflowResult('DONE', 'done') }, '2026-10-01T00:00:00.000Z');
}

describe('Analyst known card effects and best-effort propagation', () => {
  it.each(['done', 'cancelled'] as const)('denies cancellation of a %s descendant with no card effects or descendant rereads', async (status) => {
    const h = harness(); const parent = create(h.cards); const first = create(h.cards, parent.id); const later = create(h.cards, parent.id);
    for (const child of [first, later]) {
      if (status === 'done') {
        h.cards.setStatus(child.id, 'running');
        h.cards.commitActivationOutcome(child.id, { status, summary: status, result: workflowResult('DONE', 'done') }, '2026-10-14T00:00:00.000Z');
      } else h.cards.setStatus(child.id, status);
    }
    const before = [parent, first, later].map((card) => fs.readFileSync(cardHeadFile(h.projectRoot, card.id)));
    const read = jest.spyOn(h.cards, 'read'); const subtree = jest.spyOn(h.cards, 'readCurrentSubtree');
    expect(await h.invoke('cancel_card', { cardId: parent.id })).toMatchObject({ success: false, error: expect.stringContaining(`card '${first.id}' is ${status}`) });
    expect(subtree).toHaveBeenCalledWith(parent.id);
    expect(read.mock.calls.map(([id]) => id)).toEqual([parent.id]);
    expect([parent, first, later].map((card) => fs.readFileSync(cardHeadFile(h.projectRoot, card.id)))).toEqual(before);
    expect(h.audits()).toMatchObject([{ action: 'card.cancel', outcome: 'denied' }]);
    expect(h.notify).not.toHaveBeenCalled();
  });

  it.each(['delete', 'cancel'] as const)('completes strict subtree consumption before %s status denial', async (operation) => {
    const h = harness(); const parent = create(h.cards); const first = create(h.cards, parent.id); const later = create(h.cards, parent.id);
    h.cards.setStatus(first.id, operation === 'cancel' ? 'cancelled' : 'running');
    fs.writeFileSync(cardHeadFile(h.projectRoot, later.id), '{bad json}');
    const mutations = testAnalystMutationServices(h.projectRoot, h.cards, h.notify).cards;
    if (operation === 'cancel') await expect(mutations.cancel(parent.id)).rejects.toThrow();
    else expect(() => mutations.delete([parent.id])).toThrow();
    expect(h.notify).not.toHaveBeenCalled();
  });

  it('keeps root, missing and invalid targets ahead of subtree consumption', async () => {
    const h = harness();
    const mutations = testAnalystMutationServices(h.projectRoot, h.cards, h.notify).cards;
    const subtree = jest.spyOn(h.cards, 'readCurrentSubtree');
    expect(mutations.delete(['project'])).toEqual({ kind: 'denied', reason: 'root project card cannot be deleted' });
    expect(mutations.delete(['card-z'])).toEqual({ kind: 'denied', reason: "card 'card-z' does not exist" });
    expect(() => mutations.delete(['bad'])).toThrow();
    await expect(mutations.cancel('project')).resolves.toEqual({ kind: 'denied', reason: 'root project card cannot be cancelled' });
    await expect(mutations.cancel('card-z')).resolves.toEqual({ kind: 'denied', reason: "card 'card-z' does not exist" });
    await expect(mutations.cancel('bad')).rejects.toThrow();
    expect(subtree).not.toHaveBeenCalled();
  });

  it('real delete freshly rejects a target made running at its owner boundary', async () => {
    const h = harness(); const target = create(h.cards);
    const original = h.cards.deleteSubtrees.bind(h.cards);
    let beforeOwner: ReturnType<typeof cardBytes> | undefined;
    const deletion = jest.spyOn(h.cards, 'deleteSubtrees').mockImplementation((...args) => {
      h.cards.setStatus(target.id, 'running');
      beforeOwner = cardBytes(h.projectRoot);
      return original(...args);
    });
    const reason = `card '${target.id}' is running`;
    const settlement = await invokeToolForLlm(h.surface, 'delete_card', { ids: [target.id] }, testLlmToolInvocationContext({ toolName: 'delete_card' }));
    expect(settlement).toMatchObject({ kind: 'executed', execution: {
      providerOutcome: { kind: 'failed', data: { code: 'analyst_mutation_denied', reason } },
    } });
    expect(deletion.mock.calls).toEqual([[[target.id], 'analyst']]);
    expect(cardBytes(h.projectRoot)).toEqual(beforeOwner);
    expect(h.cards.read(target.id)!.lifecycle.status).toBe('running');
    expect(h.audits()).toHaveLength(1);
    expect(h.audits()).toMatchObject([{ action: 'card.delete', target_id: target.id, outcome: 'denied', outcome_summary: expect.stringContaining(reason) }]);
    expect(h.notify).not.toHaveBeenCalled();
  });

  it('lets a corrupt unrelated linked head escape before the selected running veto', async () => {
    const h = harness(); const target = create(h.cards); const unrelated = create(h.cards);
    h.cards.setStatus(target.id, 'running');
    fs.writeFileSync(cardHeadFile(h.projectRoot, unrelated.id), 'unrelated');
    const before = cardBytes(h.projectRoot);

    await expect(h.invoke('delete_card', { ids: [target.id] })).rejects.toThrow(SyntaxError);
    expect(cardBytes(h.projectRoot)).toEqual(before);
    expect(h.audits()).toHaveLength(1);
    expect(h.audits()).toMatchObject([{
      action: 'card.delete', target_id: target.id, outcome: 'error', error: expect.stringContaining('unrelated'),
    }]);
  });

  function operation(name: 'create_card' | 'cancel_card', h: ReturnType<typeof harness>) {
    const parent = create(h.cards); const first = create(h.cards, parent.id); create(h.cards, parent.id);
    // The main operation is admitted; propagation has a known resting ancestor
    // status effect before its notification throws (or succeeds).
    completeProject(h.cards);
    const args = name === 'create_card' ? { parent: parent.id, type: 'goal', title: 'created', bootstrap_content: 'Brief' }
      : { cardId: first.id, reason: 'requested' };
    function applied() {
      if (name === 'create_card') expect(h.cards.listChildren(parent.id)).toHaveLength(3);
      else expect(h.cards.read(first.id)!.lifecycle.status).toBe('cancelled');
      expect(h.cards.read('project')!.lifecycle.status).toBe('changed');
    }
    return { args, applied };
  }

  it.each(['create_card', 'cancel_card'] as const)('%s reports partial failure after known effects and audits the main success', async (name) => {
    const h = harness(); const fixture = operation(name, h);
    h.notify.mockImplementation(() => { expect(h.cards.read('project')!.lifecycle.status).toBe('changed'); throw new Error('notification failed'); });
    expect(await h.invoke(name, fixture.args)).toMatchObject({ success: true, data: { propagation: { ok: false, partial: true, error: 'notification failed' } } });
    fixture.applied(); expect(h.notify).toHaveBeenCalledTimes(1); expect(h.audits()).toMatchObject([{ outcome: 'ok' }]);
  });

  it.each(['create_card', 'cancel_card'] as const)('%s reports successful propagation', async (name) => {
    const h = harness(); const fixture = operation(name, h);
    expect(await h.invoke(name, fixture.args)).toMatchObject({ success: true, data: { propagation: { ok: true } } });
    fixture.applied(); expect(h.notify).toHaveBeenCalledTimes(1); expect(h.audits()).toMatchObject([{ outcome: 'ok' }]);
  });

  it.each(['create_card', 'cancel_card'] as const)('%s rethrows identical publication uncertainty without audit or follow-up', async (name) => {
    const h = harness(); const fixture = operation(name, h); const unknown = new PublicationOutcomeUnknownError();
    const reads = jest.spyOn(h.cards, 'read'); const statuses = jest.spyOn(h.cards, 'setStatus');
    const ancestors = jest.spyOn(h.cards, 'getAncestors'); const children = jest.spyOn(h.cards, 'listChildren');
    let counts: number[] = []; let appends = 0;
    h.notify.mockImplementation(() => {
      counts = [reads.mock.calls.length, statuses.mock.calls.length, ancestors.mock.calls.length, children.mock.calls.length];
      appends = appendAttempts; throw unknown;
    });
    await expect(h.invoke(name, fixture.args)).rejects.toBe(unknown);
    expect([reads.mock.calls.length, statuses.mock.calls.length, ancestors.mock.calls.length, children.mock.calls.length]).toEqual(counts);
    expect(appendAttempts).toBe(appends); expect(h.notify).toHaveBeenCalledTimes(1);
    expect(h.audits()).toEqual([]);
    // Separate fixture observer can inspect known effects after the failed call.
    fixture.applied();
  });
});
