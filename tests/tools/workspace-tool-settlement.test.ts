import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { bindToolProvider } from '../helpers/bind-tool-provider.js';
import { buildInvocationSurfaceFixture } from '../helpers/invocation-surface-fixture.js';
import { CardService, initProjectTree } from '../helpers/canonical-project.js';
import { testLlmToolInvocationContext } from '../helpers/llm-test-helpers.js';
import { analystWorkspaceToolBinders, globalWorkspaceObservationToolBinders, workspaceToolBinders } from '../../src/tools/workspace-provider.js';
import type { ToolContext } from '../../src/tools/analyst-tool-types.js';
import { invokeToolForLlm, llmToolDefinition } from '../../src/tools/invocation.js';
import { compileInvocationToolContract } from '../../src/runtime/actors/context/context-blocks.js';
import { appendLlmTurnToolCallBatch, appendToolResults, settleToolResultForConversation } from '../../src/runtime/actors/llm-delivery-log.js';
import { readConversation } from '../../src/persistence/session-api.js';
import { projectCanonicalConversationRow } from '../../src/application/read-models/canonical-conversation-outbound.js';
import { projectToolInvocation } from '../../src/tools/tool-invocation-outbound.js';
import { canonicalJson } from '../../src/schemas/index.js';
import { projectDynamicForOutbound } from '../../src/redaction/dynamic.js';
import { PublicationOutcomeUnknownError } from '../../src/contracts/index.js';
import { readProject } from '../../src/tools/project-file-tools.js';
import { testWorkspaceAuthority } from '../helpers/capability-grants.js';
import { admitRecordMutation, mutateRecord } from '../../src/application/record-mutation-service.js';
import { TEST_SELECTED_CONFIG_PATH } from '../helpers/workspace-selected-config.js';

function recordBinding(store: CardService, agent = 'planner') {
  return { selectedConfigPath: TEST_SELECTED_CONFIG_PATH, authority: { anchorCardId: 'project', tools: store.workflows.agents.get(agent)!.tools }, recordMutations: {
    admit: (request: Parameters<typeof admitRecordMutation>[1]) => admitRecordMutation(store, request),
    mutate: (request: Parameters<typeof mutateRecord>[1]) => mutateRecord(store, request),
  } };
}

const roots: string[] = [];
afterEach(() => { jest.restoreAllMocks(); while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });

describe('workspace tool settlement', () => {
  const statusPath = 'record:///status.md?card=project';
  const sentinel = 'ghp_SYNTHETIC_WORKSPACE_EXTRA_KEY_SENTINEL';
  it.each([
    ['resolve_workspace_url', { url: 'project:///', [sentinel]: true }],
    ['write', { 'extra  "雪"\nkey': true }],
    ['read', { path: 'big0', position: { kind: 'lines', start_line: 0, end_line: 'abc' } }],
    ['edit', { path: 'sample.txt', old_string: '', new_string: 'x' }],
    ['edit', { path: 'sample.txt', old_string: '', new_string: 'x', replace_all: true }],
    ['edit', { path: statusPath, old_string: '', new_string: 'x' }],
    ['edit', { path: statusPath, old_string: '', new_string: 'x', replace_all: true }],
  ] as const)('settles a rejected %s before execution and preserves its public diagnostic', async (name, args) => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'workspace-url-settlement-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const store = new CardService(projectRoot);
    const sessionId = 'agent:planner:project' as const;
    const provider = bindToolProvider('workspace', workspaceToolBinders, {
      ...recordBinding(store), projectRoot, cardId: 'project', agentName: 'planner', store,
    });
    const surface = buildInvocationSurfaceFixture('planner', [provider]);
    const definition = surface.tools.get(name)!;
    const sample = join(projectRoot, 'sample.txt');
    if (name === 'edit') {
      writeFileSync(sample, 'AB');
      store.openRecord('project', 'status.md');
      store.editRecord('project', 'status.md', 'AB');
    }
    const before = name === 'edit' ? store.readRecordCurrent('project', 'status.md') : undefined;
    const resultPolicy = compileInvocationToolContract(llmToolDefinition(definition), definition.resultPolicyTemplate);
    const execute = jest.spyOn(definition, 'executor');
    const fetch = jest.spyOn(globalThis, 'fetch');
    const inputId = randomUUID();
    const toolCallId = randomUUID();
    const rawArguments = JSON.stringify(args);
    const input = { sessionId, inputId } as Parameters<typeof appendLlmTurnToolCallBatch>[1];
    appendLlmTurnToolCallBatch({ projectRoot }, input,
      [{ toolCall: { id: toolCallId, type: 'function', function: { name, arguments: rawArguments } }, resultPolicy: resultPolicy }]);
    const settlement = await invokeToolForLlm(surface, name, args,
      testLlmToolInvocationContext({ sessionId, sourceInputId: inputId, toolCallId, toolName: name }));
    const facts = appendToolResults({ projectRoot }, [{ block_index: 0,
      session_id: sessionId, source_input_id: inputId, tool_call_id: toolCallId,
      tool_name: name, resultPolicy, settlement,
    }])[0]!;
    let error = 'Tool arguments do not match the selected tool schema.';
    if (name !== 'resolve_workspace_url') {
      const parsed = definition.inputSchema.safeParse(args);
      if (parsed.success || facts.providerResult.success) throw new Error('Expected schema refusal.');
      const issues = JSON.parse(parsed.error.message);
      if (name === 'edit') {
        expect(issues).toMatchObject([{ path: ['old_string'], code: 'too_small', minimum: 1 }]);
        expect(llmToolDefinition(definition).function.parameters).toMatchObject({
          properties: {
            old_string: { type: 'string', minLength: 1 },
            new_string: expect.not.objectContaining({ minLength: expect.any(Number) }),
          },
        });
        expect(readFileSync(sample, 'utf8')).toBe('AB');
        expect(store.readRecordCurrent('project', 'status.md')).toEqual(before);
      }
      expect(JSON.parse(facts.providerResult.error)).toEqual(issues);
      error = JSON.stringify(issues);
    }
    const result = { success: false, error };
    const content = canonicalJson(result);
    expect(facts.evidence).toEqual({ kind: 'none' });
    expect(facts.settlementOrigin).toBe('rejected_before_execution');
    expect(facts.providerResult).toEqual(result);
    expect(execute).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    const reopened = readConversation(projectRoot, sessionId);
    expect(reopened.outstandingCalls).toHaveLength(0);
    const [call, settled] = reopened.physicalRows.slice(-2);
    expect(JSON.parse(call!.content).tool_calls[0].function.arguments).toBe(rawArguments);
    expect(settled!.content).toBe(content);
    expect(settled!.context_policy).toMatchObject({
      settlement_origin: 'rejected_before_execution',
      result_content_sha256: createHash('sha256').update(content).digest('hex'),
    });
    const outward = [call!, settled!].map(row => projectCanonicalConversationRow(row, projectToolInvocation));
    if (name === 'resolve_workspace_url')
      expect(JSON.parse(outward[0]!.content).tool_calls[0].function.arguments).toBe('[Invalid workspace URL input suppressed]');
    expect(JSON.parse(outward[1]!.content)).toEqual(result);
    expect(JSON.stringify(outward)).not.toContain(sentinel);
  });

  const publicLine = 'apiKey: ordinary-line';
  it.each([
    ['read', { path: 'src/settings.yaml' }, { success: false, error: 'Raw file content is unavailable.' }],
    ['grep', { path: 'src', pattern: 'only-at-selected' }, { success: true, data: { matches: { total: 0, items: [] } } }],
    ['read', { path: 'src/ordinary.txt' }, { success: true, data: { content: { content: publicLine } } }],
    ['grep', { path: 'src', pattern: 'apiKey:' }, { success: true, data: { matches: { total: 1, items: [{ preview: publicLine }] } } }],
  ] as const)('settles, delivers and reopens %s observation %j', async (name, args, expected) => {
    const root = mkdtempSync(join(tmpdir(), 'workspace-selected-settlement-')); roots.push(root);
    initProjectTree(root);
    mkdirSync(join(root, 'src'));
    const selectedConfigPath = join(root, 'src/settings.yaml');
    const privateLine = 'apiKey: inert-only-at-selected-source';
    writeFileSync(selectedConfigPath, privateLine);
    writeFileSync(join(root, 'src/ordinary.txt'), publicLine);
    const store = new CardService(root);
    const surface = buildInvocationSurfaceFixture('planner', [
      bindToolProvider('workspace', workspaceToolBinders, {
        projectRoot: root, selectedConfigPath, cardId: 'project', agentName: 'planner', store,
        authority: testWorkspaceAuthority('project'),
      }),
    ]);
    const sessionId = 'agent:planner:project' as const;
    const inputId = randomUUID();
    const toolCallId = randomUUID();
    const definition = surface.tools.get(name)!;
    const resultPolicy = compileInvocationToolContract(llmToolDefinition(definition), definition.resultPolicyTemplate);
    const input = { sessionId, inputId } as Parameters<typeof appendLlmTurnToolCallBatch>[1];
    appendLlmTurnToolCallBatch({ projectRoot: root }, input,
      [{ toolCall: { id: toolCallId, type: 'function', function: { name, arguments: JSON.stringify(args) } }, resultPolicy: resultPolicy }]);
    const settlement = await invokeToolForLlm(surface, name, args,
      testLlmToolInvocationContext({ sessionId, sourceInputId: inputId, toolCallId, toolName: name }));
    const facts = appendToolResults({ projectRoot: root }, [{ block_index: 0,
      session_id: sessionId, source_input_id: inputId, tool_call_id: toolCallId,
      tool_name: name, resultPolicy, settlement,
    }])[0]!;
    expect(facts.settledResultBytes).not.toContain(privateLine);
    expect(facts.settledResultBytes).toBe(canonicalJson(facts.providerResult));
    const row = readConversation(root, sessionId).physicalRows.at(-1)!;
    expect(row).toMatchObject({ kind: 'tool_result', tool_call_id: toolCallId, content: facts.settledResultBytes });
    const projected = projectCanonicalConversationRow(row, projectToolInvocation);
    expect(JSON.parse(projected.content)).toMatchObject(expected);
    expect(facts.providerResult).toMatchObject(expected);
  });
  it('preserves logical current/historical/absent record observations without giving physical paths provenance', async () => {
    const root = mkdtempSync(join(tmpdir(), 'workspace-read-provenance-')); roots.push(root); initProjectTree(root);
    const store = new CardService(root); const ctx = { ...recordBinding(store), projectRoot: root, cardId: 'project', agentName: 'planner' as const, store };
    const current = await readProject(ctx, { path: 'record:///brief.md?card=project' });
    const data = current.data as { head_id: string; revision: number; accepted_version_url: string };
    expect(data.head_id).toEqual(expect.any(String)); expect(data.revision).toBeGreaterThan(0);
    expect(current.record_observations).toEqual(expect.arrayContaining([
      expect.objectContaining({ view: 'effective', selection_kind: 'current', head: { head_id: data.head_id, revision: data.revision }, exposure: { kind: 'full_body' } }),
      expect.objectContaining({ view: 'accepted', selection_kind: 'current' }),
    ]));
    const historical = await readProject(ctx, { path: data.accepted_version_url });
    expect(historical.record_observations).toHaveLength(1);
    expect(historical.record_observations[0]).toMatchObject({ selection_kind: 'historical', head: null, exposure: { kind: 'full_body' } });
    const absent = await readProject(ctx, { path: 'record:///status.md?card=project' });
    expect(absent.data).toMatchObject({ state: 'absent', head_id: null, revision: null });
    expect(absent.record_observations).toEqual(expect.arrayContaining([expect.objectContaining({ selection: { kind: 'absent' } })]));
    const path = join(root, 'ordinary.txt'); writeFileSync(path, 'ordinary');
    expect((await readProject(ctx, { path })).record_observations).toEqual([]);
    await expect(readProject(ctx, { path: join(root, '.saivage/cards/project/card-head.json') })).rejects.toThrow(/blocked/);
  });
  it('settles external pagination and returned-path reads through card and global binders without leaking synthetic secrets', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'workspace-external-settlement-')); roots.push(parent);
    const root = join(parent, 'project'); const sibling = join(parent, 'sibling');
    mkdirSync(root); mkdirSync(sibling); initProjectTree(root);
    const sentinel = 'ghp_SYNTHETIC_EXTERNAL_SETTLEMENT_SENTINEL';
    for (const name of ['a.txt', 'b.txt']) writeFileSync(join(sibling, name), `needle ${name} ${sentinel}`);
    writeFileSync(join(sibling, '.env'), 'private-source-sentinel');
    const work = join(root, '.saivage/work/stash'); mkdirSync(work, { recursive: true });
    writeFileSync(join(work, 'projection.txt'), `needle ${sentinel}`);
    mkdirSync(join(work, 'space # percent% unicode-é'));
    writeFileSync(join(work, 'space # percent% unicode-é', 'irrelevant.txt'), 'unrelated fixture');
    writeFileSync(join(work, '#.asm'), 'needle hash');
    writeFileSync(join(work, '%23.asm'), 'needle percent');
    const source = 'x'.repeat(480);
    writeFileSync(join(root, 'lines.txt'), `before\n${source}\nlast`);
    const store = new CardService(root);
    const providers = [
      { actor: 'executor', provider: bindToolProvider('workspace', workspaceToolBinders, { ...recordBinding(store, 'executor'), projectRoot: root, cardId: 'project', agentName: 'executor', store }) },
      { actor: 'analyst', provider: bindToolProvider('workspace', globalWorkspaceObservationToolBinders, { authority: testWorkspaceAuthority(), projectRoot: root, selectedConfigPath: TEST_SELECTED_CONFIG_PATH, agentName: 'analyst', store }) },
    ] as const;
    for (const { actor, provider } of providers) {
      const surface = buildInvocationSurfaceFixture(actor, [provider]);
      const invoke = async (name: string, args: unknown) => {
        const result = await invokeToolForLlm(surface, name, args, testLlmToolInvocationContext({ toolName: name }));
        const definition = surface.tools.get(name)!;
        const facts = settleToolResultForConversation(name, compileInvocationToolContract(llmToolDefinition(definition), definition.resultPolicyTemplate), result);
        expect(facts.settledResultBytes).toBe(canonicalJson(facts.providerResult));
        expect(facts.settledResultBytes).not.toContain('private-source-sentinel');
        return facts.providerResult as { success: boolean; data: any };
      };
      expect(await invoke('read', { path: join(sibling, 'a.txt') })).toMatchObject({
        success: true, data: { content: { content: `needle a.txt ${sentinel}` } },
      });
      const position = { kind: 'lines', start_line: 1, end_line: 3 } as const;
      const readArgs = { path: 'lines.txt', position };
      const first = await invoke('read', { ...readArgs, response_bytes: 512 });
      expect(first).toMatchObject({
        success: true, data: { path: readArgs.path, lines: { total: 3, items: [{ line: 1, text: 'before' }], next: { item_index: 1, item_byte_offset: 0 } } },
      });
      expect(await invoke('read', { ...readArgs, position: { ...position, page: first.data.lines.next } })).toMatchObject({
        success: true, data: { lines: { position: first.data.lines.next, items: [{ line: 2, text: source }, { line: 3, text: 'last' }], next: null } },
      });
      for (const args of [
        { ...readArgs, position: { ...position, end_line: 0 } },
        { ...readArgs, position: { ...position, start_line: 4 } },
        { ...readArgs, metadata_only: true },
        { ...readArgs, path: '.' },
        { ...readArgs, path: 'record:///project' },
        { ...readArgs, path: 'record:///brief.md?card=project' },
      ]) expect(await invoke('read', args)).toMatchObject({ success: false, error: expect.any(String) });
      for (const name of ['glob', 'grep']) {
        let position: { item_index: number; item_byte_offset: number } | undefined;
        const paths: string[] = [];
        do {
          const result = await invoke(name, { ...(name === 'glob' ? { directory: sibling, pattern: '*.txt' } : { path: sibling, pattern: 'needle' }), max_results: 1, position });
          expect(result.success).toBe(true);
          expect(result.data.matches.total).toBe(2);
          const item = result.data.matches.items[0]; const path = name === 'glob' ? item : item.path;
          paths.push(path);
          expect((await invoke('read', { path })).success).toBe(true);
          position = result.data.matches.next ?? undefined;
        } while (position);
        expect(paths).toEqual([join(sibling, 'a.txt'), join(sibling, 'b.txt')]);
      }
      for (const [name, args] of [
        ['read', { path: 'work:///stash/projection.txt' }],
        ['grep', { path: 'work:///stash', pattern: 'needle' }],
      ] as const) {
        const result = await invoke(name, args);
        expect(result.success).toBe(true);
        expect(JSON.stringify(result)).toContain(sentinel);
      }
      expect((await invoke('read', { path: join(sibling, '.env') })).success).toBe(false);
      for (const name of ['glob', 'grep']) {
        const result = await invoke(name, name === 'glob' ? { directory: 'work:///stash', pattern: '*.asm' } : { path: 'work:///stash', pattern: 'needle', include: '*.asm' });
        expect(result.success).toBe(true);
        expect(result.data.matches.total).toBe(2);
        const paths = result.data.matches.items.map((item: string | { path: string }) => typeof item === 'string' ? item : item.path);
        expect(paths).toEqual(expect.arrayContaining(['work:///stash/%23.asm', 'work:///stash/%2523.asm']));
        for (const path of paths) {
          const read = await invoke('read', { path });
          expect(read.success).toBe(true);
          expect(read.data.content.content).toBe(path.endsWith('/%23.asm') ? 'needle hash' : 'needle percent');
        }
      }
      expect((await invoke('read', { path: join(sibling, 'b.txt') })).success).toBe(true);
      // Error strings also pass through the settlement boundary.
      expect((await invoke('read', { path: join(sibling, `${sentinel}.missing`) })).success).toBe(false);
    }
  });
  it.each(['unexpected', 'publication_unknown'] as const)('does not settle %s mutation faults as invalid input', async (kind) => {
    const root = mkdtempSync(join(tmpdir(), 'workspace-record-fault-')); roots.push(root); initProjectTree(root);
    const cards = new CardService(root);
    const fault = kind === 'unexpected' ? new Error('mutation fault') : new PublicationOutcomeUnknownError();
    jest.spyOn(cards, 'editRecord').mockImplementation(() => { throw fault; });
    const written = jest.fn();
    const surface = buildInvocationSurfaceFixture('planner', [bindToolProvider('workspace', workspaceToolBinders, { ...recordBinding(cards), projectRoot: root, cardId: 'project', agentName: 'planner', store: cards, onRecordWritten: written })]);
    await expect(invokeToolForLlm(surface, 'write', { path: 'record:///status.md?card=project', content: 'changed' }, testLlmToolInvocationContext({ toolName: 'write' }))).rejects.toBe(fault);
    expect(written).not.toHaveBeenCalled();
  });
  it.each(['write', 'edit'] as const)('settles invalid record %s and leaves an existing head unchanged', async (name) => {
    const root = mkdtempSync(join(tmpdir(), 'workspace-invalid-record-')); roots.push(root); initProjectTree(root);
    const cards = new CardService(root);
    const written = jest.fn();
    const surface = buildInvocationSurfaceFixture('planner', [bindToolProvider('workspace', workspaceToolBinders, { ...recordBinding(cards), projectRoot: root, cardId: 'project', agentName: 'planner', store: cards, onRecordWritten: written })]);
    const before = cards.readRecordCurrent('project', 'brief.md');
    for (const path of ['record:///brief.md', 'record:///%ZZ?card=project', 'record:///brief.md?card=project&v=1']) {
      const args = name === 'write' ? { path, content: 'changed' } : { path, old_string: 'Goal', new_string: 'changed' };
      const settlement = await invokeToolForLlm(surface, name, args, testLlmToolInvocationContext({ toolName: name }));
      const definition = surface.tools.get(name)!;
      const facts = settleToolResultForConversation(name, compileInvocationToolContract(llmToolDefinition(definition), definition.resultPolicyTemplate), settlement);
      expect(facts.providerResult).toMatchObject({ success: false, data: { code: 'record_mutation_invalid_target', operation: name } });
      expect(facts.evidence).toEqual({ kind: 'none' });
      expect(cards.readRecordCurrent('project', 'brief.md')).toEqual(before);
    }
    expect(written).not.toHaveBeenCalled();
  });
  it('settles the exact work root directory and metadata locators with observational evidence', async () => {
    const root = mkdtempSync(join(tmpdir(), 'workspace-work-root-')); roots.push(root); initProjectTree(root);
    const surface = buildInvocationSurfaceFixture('reviewer', [bindToolProvider('workspace', workspaceToolBinders, { ...recordBinding(new CardService(root), 'reviewer'), projectRoot: root, cardId: 'project', agentName: 'reviewer', store: new CardService(root) })]);
    const definition = surface.tools.get('read')!;
    const contract = compileInvocationToolContract(llmToolDefinition(definition), definition.resultPolicyTemplate);
    for (const args of [{ path: 'work:///' }, { path: 'work:///', metadata_only: true }]) {
      const settlement = await invokeToolForLlm(surface, 'read', args, testLlmToolInvocationContext({ toolName: 'read' }));
      const facts = settleToolResultForConversation('read', contract, settlement);
      expect(facts.providerResult).toMatchObject({
        success: true,
        data: {
          path: 'metadata_only' in args
            ? { content: 'work:///', offset_bytes: 0, next_offset_bytes: 8, utf8_bytes: 8 }
            : 'work:///',
          is_directory: true,
        },
      });
      expect(facts.evidence).toMatchObject({ kind: 'observational_query', observedSha256: facts.resultContentSha256 });
    }
  });

  it.each([
    ['write', { path: 'record:///brief.md?card=project', content: 'denied' }],
    ['edit', { path: 'record:///brief.md?card=project', old_string: 'x', new_string: 'y' }],
  ])('settles denied record %s as one top-level failure', async (name, args) => {
    const root = mkdtempSync(join(tmpdir(), 'workspace-settlement-')); roots.push(root); initProjectTree(root);
    const provider = bindToolProvider('workspace', workspaceToolBinders, { ...recordBinding(new CardService(root), 'reviewer'), projectRoot: root, cardId: 'project', agentName: 'reviewer', store: new CardService(root) });
    const surface = buildInvocationSurfaceFixture('reviewer', [provider]);
    const settlement = await invokeToolForLlm(surface, name, args, testLlmToolInvocationContext({ toolName: name }));
    const definition = surface.tools.get(name)!;
    const contract = compileInvocationToolContract(llmToolDefinition(definition), definition.resultPolicyTemplate);
    const facts = settleToolResultForConversation(name, contract, settlement);
    expect(facts.providerResult).toMatchObject({ success: false, data: { code: 'record_mutation_denied' } });
    expect(facts.providerResult.data).not.toHaveProperty('success');
    expect(facts.evidence).toEqual({ kind: 'none' });
    expect(facts.settledResultBytes).toBe(canonicalJson(facts.providerResult));
  });

  function editFixture() {
    const projectRoot = mkdtempSync(join(tmpdir(), 'workspace-edit-')); roots.push(projectRoot);
    initProjectTree(projectRoot);
    const store = new CardService(projectRoot);
    const written = jest.fn();
    const surface = buildInvocationSurfaceFixture('planner', [bindToolProvider('workspace', workspaceToolBinders, {
      ...recordBinding(store), projectRoot, cardId: 'project', agentName: 'planner', store, onRecordWritten: written,
    })]);
    async function invoke(name: 'write' | 'edit', args: unknown) {
      const definition = surface.tools.get(name)!;
      const settlement = await invokeToolForLlm(surface, name, args, testLlmToolInvocationContext({ toolName: name }));
      const facts = settleToolResultForConversation(name, compileInvocationToolContract(llmToolDefinition(definition), definition.resultPolicyTemplate), settlement);
      expect(facts.settlementOrigin).toBe('executed');
      return facts.providerResult;
    }
    return { projectRoot, store, written, invoke };
  }

  const literal = "é[$&][$$][$`][$'][$1]";
  const edits: Array<{
    initial: string;
    args: { old_string: string; new_string: string; replace_all?: boolean };
    expected?: string;
    count?: number;
    refusal?: string;
  }> = [
    ...[{}, { replace_all: false }, { replace_all: true }].map(flag => ({
      initial: 'ABC', args: { old_string: 'B', new_string: literal, ...flag }, expected: `A${literal}C`, count: 1,
    })),
    { initial: 'ABC', args: { old_string: 'B', new_string: '$&' }, expected: 'A$&C', count: 1 },
    { initial: 'A$&C', args: { old_string: '$&', new_string: '$&' }, expected: 'A$&C', count: 1, refusal: 'record_content_unchanged' },
    { initial: 'A C', args: { old_string: ' ', new_string: '' }, expected: 'AC', count: 1 },
    { initial: 'B', args: { old_string: 'B', new_string: '' }, expected: '', count: 1, refusal: 'record_result_content_empty' },
    { initial: 'B', args: { old_string: 'B', new_string: '  ' }, expected: '  ', count: 1, refusal: 'record_result_content_empty' },
    { initial: 'aaaaa', args: { old_string: 'aa', new_string: '$&', replace_all: true }, expected: '$&$&a', count: 2 },
    { initial: 'aaaaa', args: { old_string: 'aa', new_string: 'x' }, refusal: 'record_edit_old_string_multiple_matches' },
    { initial: 'aaaaa', args: { old_string: 'aa', new_string: 'x', replace_all: false }, refusal: 'record_edit_old_string_multiple_matches' },
    { initial: 'ABC', args: { old_string: 'X', new_string: 'x', replace_all: true }, refusal: 'record_edit_old_string_not_found' },
  ];

  it.each([...edits, { initial: '', args: { old_string: 'X', new_string: 'x' } }])(
    'settles literal file edit $initial with $args', async test => {
      const { projectRoot, invoke, written } = editFixture();
      const path = 'sample.txt';
      const file = join(projectRoot, path);
      writeFileSync(file, test.initial);
      const result = await invoke('edit', { path, ...test.args });
      if ('expected' in test && test.expected !== undefined) {
        expect(result).toMatchObject({ success: true, data: {
          path, edited: true, replacements: test.count, bytes: Buffer.byteLength(test.expected),
        } });
        expect(readFileSync(file)).toEqual(Buffer.from(test.expected));
      } else {
        const error = 'refusal' in test && test.refusal === 'record_edit_old_string_multiple_matches'
          ? 'old_string appears multiple times; set replace_all to true.' : 'old_string was not found.';
        expect(result).toEqual({ success: false, error });
        expect(readFileSync(file)).toEqual(Buffer.from(test.initial));
      }
      expect(written).not.toHaveBeenCalled();
    },
  );

  it.each(edits)('settles literal self draft edit $initial with $args', async test => {
    const { store, invoke, written } = editFixture();
    expect(await invoke('write', { path: statusPath, content: test.initial })).toMatchObject({ success: true });
    written.mockClear();
    const before = store.readRecordCurrent('project', 'status.md');
    if (before.kind !== 'found' || !before.value.projection) throw new Error('Missing seeded draft');
    const seed = before.value.projection;
    const result = await invoke('edit', { path: statusPath, ...test.args });
    const after = store.readRecordCurrent('project', 'status.md');
    if (test.refusal) {
      expect(result).toMatchObject({ success: false, data: {
        code: test.refusal, current_head: seed.revision,
        ...(test.refusal === 'record_edit_old_string_multiple_matches' ? { occurrences: 2, replace_all_required: true } : {}),
      } });
      expect(after).toEqual(before);
      expect(written).not.toHaveBeenCalled();
      return;
    }
    if (after.kind !== 'found' || !after.value.projection || test.expected === undefined) throw new Error('Missing edited draft');
    const current = after.value.projection;
    expect(current).toMatchObject({ state: 'open', draft: { content: test.expected }, revision: seed.revision + 1 });
    expect(current.accepted).toEqual(seed.accepted);
    expect(current.headId).not.toBe(seed.headId);
    expect(result).toMatchObject({ success: true, data: {
      surface: 'card_agent', state: 'open', current_url: statusPath, written: true,
      revision: current.revision, head_id: current.headId, bytes: Buffer.byteLength(test.expected),
    } });
    expect(written.mock.calls).toEqual([['status.md']]);
  });

  it('settles filesystem write and edit as singular successes', async () => {
    const root = mkdtempSync(join(tmpdir(), 'workspace-settlement-')); roots.push(root); initProjectTree(root);
    const provider = bindToolProvider('workspace', workspaceToolBinders, { ...recordBinding(new CardService(root)), projectRoot: root, cardId: 'project', agentName: 'planner', store: new CardService(root) });
    const surface = buildInvocationSurfaceFixture('planner', [provider]);
    for (const [name, args] of [['write', { path: 'sample.txt', content: 'before' }], ['edit', { path: 'sample.txt', old_string: 'before', new_string: 'after' }]] as const) {
      const settlement = await invokeToolForLlm(surface, name, args, testLlmToolInvocationContext({ toolName: name }));
      const definition = surface.tools.get(name)!;
      const facts = settleToolResultForConversation(name, compileInvocationToolContract(llmToolDefinition(definition), definition.resultPolicyTemplate), settlement);
      expect(facts.providerResult.success).toBe(true);
      expect(facts.providerResult.data).not.toHaveProperty('success');
    }
  });

  it('settles a successful record write as one top-level success', async () => {
    const root = mkdtempSync(join(tmpdir(), 'workspace-settlement-')); roots.push(root); initProjectTree(root);
    const provider = bindToolProvider('workspace', workspaceToolBinders, { ...recordBinding(new CardService(root)), projectRoot: root, cardId: 'project', agentName: 'planner', store: new CardService(root) });
    const surface = buildInvocationSurfaceFixture('planner', [provider]);
    const definition = surface.tools.get('write')!;
    const settlement = await invokeToolForLlm(
      surface,
      'write',
      { path: 'record:///status.md?card=project', content: 'updated status' },
      testLlmToolInvocationContext({ toolName: 'write' }),
    );
    const facts = settleToolResultForConversation(
      'write',
      compileInvocationToolContract(llmToolDefinition(definition), definition.resultPolicyTemplate),
      settlement,
    );

    expect(facts.providerResult).toMatchObject({
      success: true,
      data: {
        card_id: 'project',
        name: 'status.md',
        current_url: 'record:///status.md?card=project',
        written: true,
      },
    });
    expect(facts.providerResult.data).not.toHaveProperty('success');
    expect(facts.evidence).toEqual({ kind: 'none' });
    expect(facts.settledResultBytes).toBe(canonicalJson(facts.providerResult));
  });

  it.each(['glob', 'grep'] as const)('settles invalid %s collection positions as bounded failures for autonomous and Analyst binders', async (name) => {
    const root = mkdtempSync(join(tmpdir(), 'workspace-settlement-')); roots.push(root); initProjectTree(root);
    const cards = new CardService(root);
    const analystContext = { authority: testWorkspaceAuthority(), projectRoot: root, cardId: 'project', actor: 'analyst', policyAgentName: 'analyst', store: cards, runtime: { notifyCard: (_id: string, notification: { id: string }) => ({ ok: true, notificationId: notification.id }) } } as unknown as ToolContext;
    const providers = [
      bindToolProvider('workspace', workspaceToolBinders, { ...recordBinding(cards), projectRoot: root, cardId: 'project', agentName: 'planner', store: cards }),
      bindToolProvider('workspace', analystWorkspaceToolBinders, { ...analystContext, selectedConfigPath: TEST_SELECTED_CONFIG_PATH }),
    ];
    const args = name === 'glob'
      ? { directory: '.', pattern: '**/*', position: { item_index: 0, item_byte_offset: 1 } }
      : { path: '.', pattern: 'needle', position: { item_index: 0, item_byte_offset: 1 } };

    for (const [index, provider] of providers.entries()) {
      const surface = buildInvocationSurfaceFixture(index === 0 ? 'planner' : 'analyst', [provider]);
      const settlement = await invokeToolForLlm(surface, name, args, testLlmToolInvocationContext({ toolName: name }));
      const definition = surface.tools.get(name)!;
      const facts = settleToolResultForConversation(name, compileInvocationToolContract(llmToolDefinition(definition), definition.resultPolicyTemplate), settlement);
      expect(facts.providerResult).toEqual({ success: false, error: expect.stringContaining('Collection position must identify') });
      expect(Buffer.byteLength(facts.settledResultBytes, 'utf8')).toBeLessThan(600);
    }
  });

  it.each(['glob', 'grep'] as const)('enforces consumed-item byte boundaries for real %s workspace binding', async (name) => {
    const root = mkdtempSync(join(tmpdir(), 'workspace-search-boundary-')); roots.push(root); initProjectTree(root);
    writeFileSync(join(root, 'match🚀.txt'), 'needle preview', 'utf8');
    const surface = buildInvocationSurfaceFixture('planner', [bindToolProvider('workspace', workspaceToolBinders, { ...recordBinding(new CardService(root)), projectRoot: root, cardId: 'project', agentName: 'planner', store: new CardService(root) })]);
    const item = name === 'glob' ? 'match🚀.txt' : { path: 'match🚀.txt', line: 1, preview: 'needle preview' };
    const bytes = Buffer.from(canonicalJson(projectDynamicForOutbound(item)), 'utf8');
    const astral = bytes.indexOf(Buffer.from('🚀', 'utf8'));
    const args = (offset: number) => name === 'glob'
      ? { directory: '.', pattern: '**/*.txt', response_bytes: 512, position: { item_index: 0, item_byte_offset: offset } }
      : { path: '.', pattern: 'needle', response_bytes: 512, position: { item_index: 0, item_byte_offset: offset } };
    const invoke = (offset: number) => invokeToolForLlm(surface, name, args(offset), testLlmToolInvocationContext({ toolName: name }));

    for (const offset of [bytes.length, bytes.length + 1, astral + 1]) {
      const settlement = await invoke(offset);
      expect(settlement.kind).toBe('executed');
      if (settlement.kind !== 'executed') throw new Error('Expected executed bounded workspace failure.');
      expect(settlement.execution.providerOutcome).toEqual({ kind: 'failed', error: expect.stringContaining('Collection position must identify') });
    }
    for (const offset of [0, 1, astral, astral + Buffer.byteLength('🚀'), bytes.length - 1]) {
      const settlement = await invoke(offset);
      expect(settlement.kind).toBe('executed');
      if (settlement.kind !== 'executed') throw new Error('Expected executed workspace result.');
      expect(settlement.execution.providerOutcome.kind).toBe('succeeded');
    }
  });

  it('settles filtered project search through autonomous and Analyst workspace binders', async () => {
    const root = mkdtempSync(join(tmpdir(), 'workspace-search-scope-')); roots.push(root); initProjectTree(root);
    writeFileSync(join(root, '.saivage-search-ignore'), 'generated\n');
    mkdirSync(join(root, 'generated'), { recursive: true });
    writeFileSync(join(root, 'kept.txt'), 'needle kept');
    writeFileSync(join(root, 'generated', 'stale.txt'), 'needle stale');
    const cards = new CardService(root);
    const providers = [
      { actor: 'planner', provider: bindToolProvider('workspace', workspaceToolBinders, { ...recordBinding(cards), projectRoot: root, cardId: 'project', agentName: 'planner', store: cards }) },
      { actor: 'analyst', provider: bindToolProvider('workspace', analystWorkspaceToolBinders, { ...({ authority: testWorkspaceAuthority(), projectRoot: root, cardId: 'project', actor: 'analyst', policyAgentName: 'analyst', store: cards, runtime: { notifyCard: (_id: string, notification: { id: string }) => ({ ok: true, notificationId: notification.id }) } } as unknown as ToolContext), selectedConfigPath: TEST_SELECTED_CONFIG_PATH }) },
    ] as const;
    for (const { actor, provider } of providers) {
      const surface = buildInvocationSurfaceFixture(actor, [provider]);
      for (const [name, args] of [['glob', { directory: 'project:///', pattern: '**/*.txt' }], ['grep', { path: '.', pattern: 'needle' }]] as const) {
        const settlement = await invokeToolForLlm(surface, name, args, testLlmToolInvocationContext({ toolName: name }));
        expect(settlement.kind).toBe('executed');
        if (settlement.kind !== 'executed') throw new Error('Expected executed project search.');
        expect(settlement.execution.providerOutcome.kind).toBe('succeeded');
        expect(JSON.stringify(settlement.execution.providerOutcome)).toContain('kept.txt');
        expect(JSON.stringify(settlement.execution.providerOutcome)).not.toContain('stale.txt');
      }
    }
  });

  it.each([
    ['malformed UTF-8', Buffer.from([0x61, 0x2f, 0xc3, 0x28]), 'file is not valid UTF-8', false],
    ['leading BOM', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('generated')]), 'UTF-8 BOM is not allowed', true],
    ['invalid syntax', Buffer.from('generated/*\n'), 'entry must be a literal project-relative directory path', true],
  ])('settles invalid search policy bytes as bounded expected failures: %s', async (_label, bytes, reason, hasLine) => {
    const root = mkdtempSync(join(tmpdir(), 'workspace-search-policy-')); roots.push(root); initProjectTree(root);
    writeFileSync(join(root, '.saivage-search-ignore'), bytes);
    writeFileSync(join(root, 'visible.txt'), 'needle');
    const surface = buildInvocationSurfaceFixture('planner', [bindToolProvider('workspace', workspaceToolBinders, { ...recordBinding(new CardService(root)), projectRoot: root, cardId: 'project', agentName: 'planner', store: new CardService(root) })]);
    const settlement = await invokeToolForLlm(surface, 'glob', { directory: '.', pattern: '**/*' }, testLlmToolInvocationContext({ toolName: 'glob' }));
    const definition = surface.tools.get('glob')!;
    const facts = settleToolResultForConversation('glob', compileInvocationToolContract(llmToolDefinition(definition), definition.resultPolicyTemplate), settlement);
    expect(facts.providerResult).toEqual({ success: false, error: expect.stringContaining(`.saivage-search-ignore${hasLine ? ' line 1' : ''}`) });
    if (facts.providerResult.success) throw new Error('Expected invalid policy failure.');
    expect(facts.providerResult.error).toContain(reason);
    expect(facts.providerResult.error).not.toMatch(/TextDecoder|continuation|0xc3|generated/);
    expect(Buffer.byteLength(facts.settledResultBytes, 'utf8')).toBeLessThan(600);

    const readSettlement = await invokeToolForLlm(surface, 'read', { path: '.saivage-search-ignore', metadata_only: true }, testLlmToolInvocationContext({ toolName: 'read' }));
    expect(readSettlement.kind).toBe('executed');
    if (readSettlement.kind !== 'executed') throw new Error('Expected direct policy metadata read.');
    expect(readSettlement.execution.providerOutcome.kind).toBe('succeeded');
  });

});
