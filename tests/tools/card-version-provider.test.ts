import { bindToolProvider } from '../helpers/bind-tool-provider.js';
import { broadInspectionAuthority } from '../helpers/capability-grants.js';
import { afterEach, describe, expect, it } from '@jest/globals';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

import { cardVersionToolBinders } from '../../src/tools/card-version-provider.js';
import { BoundAgentToolSet, resolveRuntimeTool } from '../../src/tools/runtime-tool-catalog.js';
import { invokeToolForLlm, llmToolDefinition, type InvocationSurface } from '../../src/tools/invocation.js';
import { testLlmToolInvocationContext } from '../helpers/llm-test-helpers.js';
import { invokeTestTool } from '../helpers/invoke-test-tool.js';
import { cardHeadFile, cardRecordHeadFile } from '../../src/persistence/layout.js';
import { buildInvocationSurfaceFixture } from '../helpers/invocation-surface-fixture.js';
import { CardService, initProjectTree } from '../helpers/canonical-project.js';
import { canonicalJson } from '../../src/schemas/index.js';
import { cardInspectionToolBinders } from '../../src/tools/card-inspection-provider.js';
import { compileInvocationToolContract } from '../../src/runtime/actors/context/context-blocks.js';
import { settleToolResultForConversation } from '../../src/runtime/actors/llm-delivery-log.js';
import { CardsReadModelService } from '../../src/application/read-models/cards-read-model.js';
import { CanonicalCardFilesReadModel } from '../../src/application/read-models/canonical-card-files-read-model.js';
import { workflowResult } from '../helpers/workflow-result.js';
import { appendConversationBatch, readConversation, readCurrentConversationSegment } from '../../src/persistence/conversation-file.js';
import { ACTIVITY_ROW_POLICY, toolRowPolicies } from '../helpers/row-policy-fixtures.js';
import { providerConversationProjection } from '../../src/runtime/actors/conversation-session.js';
import { openAIChatAdapter } from '../../src/agents/llm-openai-chat-adapter.js';
import { projectCanonicalConversationRow } from '../../src/application/read-models/canonical-conversation-outbound.js';
import { projectToolInvocation } from '../../src/tools/tool-invocation-outbound.js';
import { projectCardArtifactForOutbound, projectCardDiff } from '../../src/application/read-models/card-outbound.js';
import { settledSuccessBytes } from '../../src/contracts/index.js';
import { DISCOVERY_RESPONSE_MAX_BYTES, DISCOVERY_RESPONSE_MIN_BYTES, type TextSlice } from '../../src/tools/response-packer.js';
import type { AgentMessage, ConversationSessionId } from '../../src/schemas/index.js';

const roots: string[] = [];
afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });

const envelopeBytes = (data: unknown): number => Buffer.byteLength(settledSuccessBytes(data));

function surfaceFor(cards: CardService) {
  return buildInvocationSurfaceFixture('planner', [bindToolProvider('card-version', cardVersionToolBinders, { store: cards, authority: broadInspectionAuthority() })]);
}

function completeSurfaceFor(cards: CardService) {
  return buildInvocationSurfaceFixture('planner', [
    bindToolProvider('card-inspection', cardInspectionToolBinders, { store: cards, authority: broadInspectionAuthority(), cardTypeVocabulary: ['project', 'goal', 'code'] }),
    bindToolProvider('card-version', cardVersionToolBinders, { store: cards, authority: broadInspectionAuthority() }),
  ]);
}

function settleExecution(surface: InvocationSurface, name: string, settlement: Awaited<ReturnType<typeof invokeToolForLlm>>) {
  const definition = surface.tools.get(name)!;
  return settleToolResultForConversation(
    name,
    compileInvocationToolContract(llmToolDefinition(definition), definition.resultPolicyTemplate),
    settlement,
  );
}

function childInput(title: string, parent = 'project') {
  return { type: 'code' as const, parent, title, bootstrap_content: 'Brief', created_by: 'planner' as const };
}

describe('card version provider', () => {
  it('uses bound global all grants without a relative anchor and refuses an unselected history tool', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-history-global-')); roots.push(root); initProjectTree(root);
    const cards = new CardService(root);
    const child = cards.create(childInput('global target'));
    const references = ['list_card_versions', 'get_card_version', 'diff_card_versions'].map(name => resolveRuntimeTool('global', name, [{ kind: 'card', scopes: ['all'] }]));
    references.push(resolveRuntimeTool('global', 'read_record_version', [{ kind: 'record', scopes: ['all'], patterns: ['brief.md'] }]));
    const surface = new BoundAgentToolSet(references).bind({ scope: 'global', projectRoot: root, agentName: 'oversight', store: cards, observationToolContext: { projectRoot: root, agentName: 'oversight', store: cards } } as never);
    for (const id of ['project', child.id]) {
      expect(await invokeTestTool(surface, 'list_card_versions', { card_id: id })).toMatchObject({ success: true });
      expect(await invokeTestTool(surface, 'get_card_version', { card_id: id, version: 1, section: 'summary' })).toMatchObject({ success: true });
      expect(await invokeTestTool(surface, 'diff_card_versions', { card_id: id, from_version: 1, to_version: 1 })).toMatchObject({ success: true });
      expect(await invokeTestTool(surface, 'read_record_version', { card_id: id, record_name: 'brief.md', version: 1 })).toMatchObject({ success: true });
    }
    const missing = buildInvocationSurfaceFixture('planner', [bindToolProvider('card-version', cardVersionToolBinders, { store: cards, authority: { anchorCardId: null, tools: [] } })]);
    expect(await invokeTestTool(missing, 'list_card_versions', { card_id: child.id })).toMatchObject({ success: false, error: expect.stringContaining('not authorized') });
  });

  it('preserves opaque old card-result facts through format-17 retained history, materialization, outbound and actual OpenAI serialization', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-card-opaque-history-')); roots.push(root); initProjectTree(root);
    const cards = new CardService(root);
    const child = cards.create(childInput('Useful card'));
    const obsolete = { subtype: null, assigned_to: null, metrics: null, estimate: null, started_at: null, duration_ms: null, status_text_author_session_id: null, latest_self_report: null, metadata: null, depends_on: ['card-z'] };
    const { pending_notifications: _pending, ...currentCard } = child;
    // Factual opaque observation of a former card shape, not a current canonical artifact.
     const oldCard = { ...currentCard, ...obsolete, lifecycle: { status: 'done', error: null, completed_at: '2026-10-10T00:00:00.000Z',
       result: { kind: 'workflow-result', terminal: 'DONE', agent_name: 'executor', node_id: 'execute', outcome: 'done', summary: 'Historical agent result.', records: [] } } };
    const recordedDigest = createHash('sha256').update(canonicalJson(oldCard)).digest('hex');
    const data = { card_id: child.id, version: 1, artifact_sha256: recordedDigest, card: oldCard };
    const content = JSON.stringify({ success: true, data }, null, 2);
    const policies = toolRowPolicies({ content });
    const session = 'agent:planner:project' as ConversationSessionId;
    const input = '11111111-1111-4111-8111-111111111111';
    const timestamp = '2026-10-10T00:00:00.000Z';
    const args = { card_id: child.id, version: 1, section: 'summary' };
    const round = `r-assistant-${'1'.repeat(32)}`;
    const rows: AgentMessage[] = [
      { id: 'activation', session_id: session, role: 'system', kind: 'activity', context_policy: ACTIVITY_ROW_POLICY,
        content: JSON.stringify({ event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' }, agent_name: 'planner', card_id: 'project', input_id: input, timestamp }),
        round_id: `r-pre-${'0'.repeat(32)}`, message_index: 0, block_index: 0, timestamp },
      { id: `${input}:tool-call:old-card`, session_id: session, role: 'assistant', kind: 'tool_call', tool: 'get_card_version', tool_call_id: 'old-card', context_policy: policies.call,
        content: JSON.stringify({ role: 'assistant', tool_calls: [{ id: 'old-card', type: 'function', function: { name: 'get_card_version', arguments: JSON.stringify(args) } }] }),
        round_id: round, message_index: 1, block_index: 0, timestamp },
      { id: `${input}:tool-result:old-card`, session_id: session, role: 'tool', kind: 'tool_result', tool: 'get_card_version', tool_call_id: 'old-card', context_policy: policies.result,
        content, round_id: round, message_index: 2, block_index: 0, timestamp },
    ];
    appendConversationBatch({ projectRoot: root }, rows);
    const segment = readCurrentConversationSegment(root, session)!;
    expect(segment.index.format_version).toBe(17); expect(segment.genesis.format_version).toBe(17);
    expect(segment.rows).toEqual(rows);
    const materialized = readConversation(root, session);
    expect(materialized.physicalRows).toEqual(rows);
    const providerConversation = providerConversationProjection(materialized, []);
    const request = openAIChatAdapter.buildRequestBody({
      candidate: { provider: 'openai', account: null, model: 'gpt-5.6' }, systemPrompt: 'Retained card observations.', providerConversation,
      options: { providerSessionId: 'card-history', inputId: input, temperature: 0, max_tokens: 512, contract_id: 'card-history', contractName: 'card-history', terminalToolOffered: [], tools: [], tool_choice: 'auto' },
      capabilities: { transportProtocol: 'openai-chat-completions', imageInput: false, toolsMode: 'native', exclusiveToolChoiceSupport: 'native', quirks: [] },
    });
    expect(request.messages).toContainEqual(expect.objectContaining({ role: 'tool', tool_call_id: 'old-card', content }));
    const outbound = projectCanonicalConversationRow(segment.rows[2], projectToolInvocation);
    expect(JSON.parse(outbound.content)).toEqual({ success: true, data });
    expect(outbound.content).not.toBe(content); // Existing transient reserialization is legitimate.
    // Public policy omits the transient projected hash; strict projection above validates it internally.
    expect(outbound.context_policy).toEqual({ kind: 'tool_result', settlement_origin: 'executed' });
    expect(segment.rows[2]!.context_policy).toMatchObject({ result_content_sha256: createHash('sha256').update(content).digest('hex') });
    expect(readCurrentConversationSegment(root, session)!.rows[2]).toEqual(rows[2]);

    // New offline model-facing output retains useful identity/status and derives a new digest from today's projection.
    const surface = completeSurfaceFor(cards);
    const current = await invokeTestTool(surface, 'get_card', { id: child.id, section: 'summary' });
    const selected = settleExecution(surface, 'get_card_version', await invokeToolForLlm(surface, 'get_card_version', args, testLlmToolInvocationContext({ sessionId: session, toolName: 'get_card_version' })));
    expect(current).toMatchObject({ success: true, data: { card: { id: child.id, type: 'code', title: 'Useful card', status: 'backlog', status_text: null } } });
    expect(selected.providerResult).toMatchObject({ success: true, data: { card_id: child.id, version: 1, card: { title: 'Useful card' } } });
    for (const key of Object.keys(obsolete)) {
      expect((current.data as { card: object }).card).not.toHaveProperty(key);
      expect((selected.providerResult as { data: { card: object } }).data.card).not.toHaveProperty(key);
    }
    const rest = new CardsReadModelService(root, cards, { getRuntimeState: () => null }).getHistoryEntry(child.id, 1);
    if ('statusCode' in rest) throw new Error('Expected selected REST artifact');
    expect((selected.providerResult as { data: { artifact_sha256: string } }).data.artifact_sha256).toBe(createHash('sha256').update(canonicalJson(rest.body.artifact)).digest('hex'));
    expect(JSON.stringify([current, selected.providerResult])).not.toContain('pending_notifications');
    expect(JSON.parse(outbound.content).data.artifact_sha256).toBe(recordedDigest);
  });

  it('rejects every supplied summary position and succeeds when position is omitted', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-card-version-summary-position-')); roots.push(root); initProjectTree(root);
    const cards = new CardService(root);
    const child = cards.create(childInput('Scalar summary'));
    const surface = surfaceFor(cards);
    const args = { card_id: child.id, version: 1, section: 'summary' };
    for (const position of [{ item_index: 0, item_byte_offset: 0 }, { item_index: 1, item_byte_offset: 1 }]) {
      await expect(invokeTestTool(surface, 'get_card_version', { ...args, position })).resolves.toMatchObject({ success: false, error: "Section 'summary' is a bounded scalar section and accepts no position." });
    }
    const result = await invokeTestTool(surface, 'get_card_version', args);
    expect(result).toMatchObject({
      success: true, data: { section: 'summary', card: { title: 'Scalar summary' } },
    });
  });

  it("returns the selected row's complete carrier from the historical children section", async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-card-version-children-')); roots.push(root); initProjectTree(root);
    const cards = new CardService(root);
    const first = cards.create(childInput('first'));
    const second = cards.create(childInput('second'));
    const parentVersion = cards.read('project')!.version_seq;
    const { artifact } = installRetainedChildOrder(root, cards.read('project')!, [second.id, first.id]);
    cards.deleteSubtrees([first.id], 'planner');
    writeFileSync(cardHeadFile(root, first.id), 'child liveness must not be read\n');
    writeFileSync(cardHeadFile(root, second.id), 'child liveness must not be read\n');
    const surface = surfaceFor(cards);

    const settled = settleExecution(surface, 'get_card_version', await invokeToolForLlm(surface, 'get_card_version', {
      card_id: 'project', version: parentVersion, section: 'children', response_bytes: 2048,
    }, testLlmToolInvocationContext({ sessionId: 'agent:planner:project', toolName: 'get_card_version' })));
    const result = settled.providerResult as { data: { entry_id: string; artifact_sha256: string; content: { items: string[] } } };
    expect(result.data.content.items).toEqual([first.id, second.id]);
    const retained = await invokeTestTool(surface, 'get_card_version', {
      card_id: 'project', version: artifact.version, section: 'children', response_bytes: 2048,
    });
    expect(retained).toMatchObject({ success: true, data: { content: { items: [second.id, first.id] } } });
    expect(settled.evidence).toEqual({
      kind: 'canonical_locator',
      locator: `card:///project?v=${parentVersion}#entry=${result.data.entry_id}`,
      sha256: result.data.artifact_sha256,
    });

    const summary = settleExecution(surface, 'get_card_version', await invokeToolForLlm(surface, 'get_card_version', { card_id: 'project', version: parentVersion, section: 'summary' }, testLlmToolInvocationContext({ sessionId: 'agent:planner:project', toolName: 'get_card_version' })));
    expect(summary.evidence).toEqual(settled.evidence);
  });

  it('rejects an immutable summary that cannot fit the 512-byte final envelope', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-card-version-summary-reject-')); roots.push(root); initProjectTree(root);
    const cards = new CardService(root);
    const child = cards.create(childInput('oversized-' + 'x'.repeat(1600)));

    await expect(invokeTestTool(surfaceFor(cards), 'get_card_version', {
      card_id: child.id,
      version: 1,
      section: 'summary',
      response_bytes: 512,
    })).resolves.toMatchObject({ success: false, error: "Section 'summary' does not fit the requested response_bytes budget of 512." });
  });

  it('settles a fitting immutable summary with locator evidence while rejecting notification queue reads', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-card-version-summary-parity-')); roots.push(root); initProjectTree(root);
    const cards = new CardService(root);
    const child = cards.create(childInput('Parity title'));
    cards.enqueueNotification(child.id, { id: '11111111-1111-4111-8111-111111111111', content: 'review token=[REDACTED]', created_at: '2026-09-03T10:00:00.000Z' });
    const version = 1;
    const surface = completeSurfaceFor(cards);
    const responseBytes = 2048;

    const currentSummary = await invokeTestTool(surface, 'get_card', { id: child.id, section: 'summary', response_bytes: responseBytes });
    const immutableSummary = settleExecution(surface, 'get_card_version', await invokeToolForLlm(surface, 'get_card_version', { card_id: child.id, version, section: 'summary', response_bytes: responseBytes }, testLlmToolInvocationContext({ sessionId: 'agent:planner:project', toolName: 'get_card_version' })));
    expect(immutableSummary.evidence).toMatchObject({
      kind: 'canonical_locator',
      locator: expect.stringMatching(new RegExp(`^card:///${child.id}\\?v=${version}#entry=`)),
      sha256: expect.stringMatching(/^[0-9a-f]{64}$/u),
    });
    expect(Buffer.byteLength(immutableSummary.settledResultBytes, 'utf8')).toBeLessThanOrEqual(responseBytes);
    expect(immutableSummary.settledResultBytes).toBe(canonicalJson(immutableSummary.providerResult));
    expect((immutableSummary.providerResult as { data: { card: unknown } }).data.card).toMatchObject({title:'Parity title',updated_at:child.updated_at});
    expect((currentSummary.data as {card:unknown}).card).toMatchObject({title:'Parity title',updated_at:cards.read(child.id)!.updated_at});

    await expect(invokeTestTool(surface, 'get_card', { id: child.id, section: 'notifications', response_bytes: responseBytes })).resolves.toMatchObject({ success: false });
    await expect(invokeToolForLlm(surface, 'get_card_version', { card_id: child.id, version, section: 'notifications', response_bytes: responseBytes }, testLlmToolInvocationContext({ sessionId: 'agent:planner:project', toolName: 'get_card_version' }))).resolves.toMatchObject({ kind: 'rejected_before_execution' });
  });

  it('lists stream row metadata paged by byte budget and reads and diffs exact resulting versions', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-card-version-tool-')); roots.push(root); initProjectTree(root);
    const cards = new CardService(root);
    const child = cards.create(childInput('Before'));
    cards.editCard(child.id, { title: 'After' }, 'planner');
    const surface = surfaceFor(cards);

    const listed = await invokeTestTool(surface, 'list_card_versions', { card_id: child.id });
    const listData = listed.data as { observation_sha256: string; versions: { total: number; returned: number; items: Array<{ version: number; entry_id: string; change: unknown }> } };
    expect(listData.versions.total).toBe(2);
    expect(listData.versions.items.map((entry) => entry.version)).toEqual([1, 2]);
    expect(listData.observation_sha256).toMatch(/^[0-9a-f]{64}$/u);
    expect(envelopeBytes(listed.data)).toBeLessThanOrEqual(32768);
    const entries = cards.listCardVersions(child.id);
    if (entries.kind !== 'found') throw new Error('Missing card history.');
    const streamEntryIds = entries.value.map((row) => row.entry_id);
    expect(listData.versions.items.map((entry) => entry.entry_id)).toEqual(streamEntryIds);
    expect(listData.versions.items.map(({ change }) => change)).toEqual([null, { summary: 'title updated', changed_fields: ['title'], actor: 'planner' }]);

    const version = settleExecution(surface, 'get_card_version', await invokeToolForLlm(surface, 'get_card_version', { card_id: child.id, version: 2, section: 'summary' }, testLlmToolInvocationContext({ sessionId: 'agent:planner:project', toolName: 'get_card_version' })));
    expect(version.evidence).toMatchObject({ kind: 'canonical_locator', locator: `card:///${child.id}?v=2#entry=${(listData.versions.items[1]!.entry_id)}`, sha256: expect.any(String) });
    const versionResult = version.providerResult;
    expect(versionResult).toMatchObject({ success: true, data: { card_id: child.id, version: 2, section: 'summary', card: { title: 'After' } } });
    expect(envelopeBytes((versionResult as { data: unknown }).data)).toBeLessThanOrEqual(32768);

    const diff = await invokeTestTool(surface, 'diff_card_versions', { card_id: child.id, from_version: 1, to_version: 2 });
    const diffData = diff.data as { from_version: number; to_version: number; from_artifact: { artifact_sha256: string }; to_artifact: { artifact_sha256: string }; diff: { content: string; offset_bytes: number; next_offset_bytes: number; total_bytes: number } };
    expect(diffData.from_version).toBe(1);
    expect(diffData.to_version).toBe(2);
    expect(diffData.from_artifact.artifact_sha256).not.toBe(diffData.to_artifact.artifact_sha256);
    expect(diffData.diff.content).toContain('Before');
    expect(diffData.diff.content).toContain('After');
    expect(diffData.diff.next_offset_bytes).toBe(diffData.diff.total_bytes);
    expect(envelopeBytes(diff.data)).toBeLessThanOrEqual(32768);
  });

  it('retains one ordinary artifact across queue-only revisions and refuses fake immutable selectors', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-card-version-private-queue-')); roots.push(root); initProjectTree(root);
    const cards = new CardService(root);
    const child = cards.create(childInput('Queue host'));
    cards.enqueueNotification(child.id, { id: '11111111-1111-4111-8111-111111111111', content: 'private body', created_at: '2026-09-09T00:00:00.000Z' });
    cards.removeNotifications(child.id, ['11111111-1111-4111-8111-111111111111']);
    const surface = surfaceFor(cards);
    const selected = await invokeTestTool(surface, 'get_card_version', { card_id: child.id, version: 1, section: 'summary' }) as { data: { artifact_sha256: string } };
    const rest = new CardsReadModelService(root, cards, { getRuntimeState: () => null }).getHistoryEntry(child.id, 1);
    if ('statusCode' in rest) throw new Error('Expected selected REST artifact.');
    expect(selected.data.artifact_sha256).toBe(createHash('sha256').update(canonicalJson(rest.body.artifact)).digest('hex'));
    expect(rest.body.artifact.change).toBeNull();
    expect(JSON.stringify(rest.body.artifact)).not.toMatch(/private-id|private body|pending_notifications|notification_enqueue/);
    const queueFile = new CanonicalCardFilesReadModel(() => cards).content(`.saivage/cards/project/children/a/card.json`);
    if ('statusCode' in queueFile) throw new Error('Expected queue-only Files document.');
    expect(JSON.parse(queueFile.body.content)).toMatchObject({version_seq:3,history_version:1});
    expect(JSON.parse(queueFile.body.content)).not.toHaveProperty('change');
    const catalog = await invokeTestTool(surface, 'list_card_versions', { card_id: child.id, response_bytes: 1024 });
    expect((catalog.data as { versions: { items: Array<{ change: unknown }> } }).versions.items.map(({ change }) => change)).toEqual([null]);
    expect(envelopeBytes(catalog.data)).toBeLessThanOrEqual(1024);
    const removed = await invokeTestTool(surface, 'get_card_version', { card_id: child.id, version: 3, section: 'summary' });
    expect(removed).toMatchObject({success:false,error:'Card version not found.'});
    const diff = await invokeTestTool(surface, 'diff_card_versions', { card_id: child.id, from_version: 1, to_version: 3 });
    expect(diff).toMatchObject({success:false,error:'Card version not found.'});
    expect(JSON.stringify(queueFile)).not.toMatch(/private-id|private body|pending_notifications|notification_enqueue/);
  });

  it('projects a mixed terminal publication through catalog, hashes, diffs, REST, and Files without queue disclosure', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-card-version-mixed-terminal-')); roots.push(root); initProjectTree(root);
    const cards = new CardService(root);
    const child = cards.create(childInput('Terminal host'));
    cards.setStatus(child.id, 'running');
    cards.enqueueNotification(child.id, { id: '11111111-1111-4111-8111-111111111111', content: 'terminal private body', created_at: '2026-09-09T00:00:00.000Z' });
    const beforeTerminal = cards.read(child.id)!.version_seq;
    cards.commitActivationOutcome(child.id, { status: 'done', summary: 'Completed safely', result: workflowResult('DONE', 'Completed safely') }, '2026-09-09T00:01:00.000Z');
    const terminalVersion = beforeTerminal + 1;
    const surface = surfaceFor(cards);
    const listed = await invokeTestTool(surface, 'list_card_versions', { card_id: child.id });
    const terminalChange = { summary: 'lifecycle, status_text, status_text_updated_at updated', changed_fields: ['lifecycle', 'status_text', 'status_text_updated_at'], actor: null };
    expect((listed.data as { versions: { items: Array<{ change: unknown }> } }).versions.items.at(-1)!.change).toEqual(terminalChange);

    const selected = await invokeTestTool(surface, 'get_card_version', { card_id: child.id, version: terminalVersion, section: 'summary' }) as { data: { artifact_sha256: string } };
    const rest = new CardsReadModelService(root, cards, { getRuntimeState: () => null }).getHistoryEntry(child.id, terminalVersion);
    if ('statusCode' in rest) throw new Error('Expected selected REST artifact.');
    expect(rest.body.artifact.change).toEqual(terminalChange);
    expect(selected.data.artifact_sha256).toBe(createHash('sha256').update(canonicalJson(rest.body.artifact)).digest('hex'));

    const diff = await invokeTestTool(surface, 'diff_card_versions', { card_id: child.id, from_version: 2, to_version: terminalVersion });
    const diffData = diff.data as { to_artifact: { artifact_sha256: string }; diff: { content: string } };
    expect(diffData.to_artifact.artifact_sha256).toBe(selected.data.artifact_sha256);
    expect(diffData.diff.content).not.toContain('pending_notifications');

    const files = new CanonicalCardFilesReadModel(() => cards).content(`.saivage/cards/project/children/a/card.json`);
    if ('statusCode' in files) throw new Error('Expected current Files document.');
    const document = JSON.parse(files.body.content) as { change: unknown };
    expect(document).toMatchObject({version_seq:terminalVersion,history_version:terminalVersion});
    expect(document).not.toHaveProperty('change');
    expect(files.body.size).toBe(Buffer.byteLength(files.body.content));
    const serialized = JSON.stringify([listed, rest, diff, document]);
    expect(serialized).not.toMatch(/terminal-private-id|terminal private body|pending_notifications|notification_enqueue|receipt/);
  });

  it('rejects the removed current pivot and missing exact pivots', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-card-version-pivots-')); roots.push(root); initProjectTree(root);
    const cards = new CardService(root);
    const child = cards.create(childInput('Card'));
    const surface = surfaceFor(cards);

    await expect(invokeTestTool(surface, 'diff_card_versions', { card_id: child.id, from_version: 1, to_version: 'current' })).resolves.toMatchObject({ success: false });
    await expect(invokeTestTool(surface, 'diff_card_versions', { card_id: child.id, from_version: 1 })).resolves.toMatchObject({ success: false });
    const reversed = await invokeTestTool(surface, 'diff_card_versions', { card_id: child.id, from_version: 2, to_version: 1 });
    expect(reversed).toMatchObject({ success: false, error: 'Invalid card version pivots.' });
  });

  it('slices an oversized diff across exact byte offsets', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-card-version-diff-slice-')); roots.push(root); initProjectTree(root);
    const cards = new CardService(root);
    const title = 'Ünïcödé ' + 'ß'.repeat(1200);
    const child = cards.create(childInput('Before'));
    cards.editCard(child.id, { title }, 'planner');
    const surface = surfaceFor(cards);

    const comparison = cards.diffCardVersions(child.id, { fromVersion: 1, toVersion: 2 });
    if (comparison.kind !== 'found' || !comparison.toArtifact) throw new Error('Missing comparison.');
    const expected = canonicalJson(projectCardDiff(comparison.diff));
    const total = Buffer.byteLength(expected);
    const args = { card_id: child.id, from_version: 1, to_version: 2 };
    let identity: unknown;
    let offset = 0;
    const chunks: string[] = [];
    while (offset < total) {
      const page = await invokeTestTool(surface, 'diff_card_versions', { ...args, byte_offset: offset, response_bytes: 800 });
      expect(page.success).toBe(true);
      const { diff, ...fixed } = page.data as { diff: TextSlice & { total_bytes: number }; [key: string]: unknown };
      if (offset === 0) {
        expect(fixed).toMatchObject({
          ...args,
          from_artifact: { entry_id: comparison.fromArtifact.entry_id, artifact_sha256: expect.any(String) },
          to_artifact: { entry_id: comparison.toArtifact.entry_id, artifact_sha256: expect.any(String) },
          observation_sha256: expect.any(String),
        });
        identity = fixed;
      } else expect(fixed).toEqual(identity);
      expect(diff.total_bytes).toBe(total);
      expect(diff.offset_bytes).toBe(offset);
      expect(diff.next_offset_bytes).toBeGreaterThan(offset);
      expect(diff.next_offset_bytes).toBeLessThanOrEqual(total);
      expect(diff.next_offset_bytes - offset).toBe(diff.utf8_bytes);
      expect(Buffer.byteLength(diff.content)).toBe(diff.utf8_bytes);
      expect(envelopeBytes(page.data)).toBeLessThanOrEqual(800);
      chunks.push(diff.content);
      offset = diff.next_offset_bytes;
    }
    expect(chunks.join('')).toBe(expected);
    const parsed = JSON.parse(chunks.join('')) as Array<{ field: string; before: unknown; after: unknown }>;
    expect(parsed.find((entry) => entry.field === 'title')).toMatchObject({ before: 'Before', after: title });
  });

  it('refuses an empty-only diff budget and advances at the exact first bracket cap', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-card-version-budget-')); roots.push(root); initProjectTree(root);
    const cards = new CardService(root);
    const child = cards.create(childInput('Before'));
    cards.editCard(child.id, { title: 'Ünïcödé ' + 'ß'.repeat(1200) }, 'planner');
    const surface = surfaceFor(cards);
    const name = 'diff_card_versions';
    const args = { card_id: child.id, from_version: 1, to_version: 2 };
    const read = (response_bytes: number) => invokeTestTool(surface, name, { ...args, response_bytes });
    const data = (await read(800)).data as { diff: TextSlice & { total_bytes: number } };
    const empty = { ...data.diff, content: '', utf8_bytes: 0, offset_bytes: 0, next_offset_bytes: 0 };
    const cap = envelopeBytes({ ...data, diff: empty });
    expect(cap).toBeGreaterThan(DISCOVERY_RESPONSE_MIN_BYTES);
    expect(cap).toBeLessThan(DISCOVERY_RESPONSE_MAX_BYTES);
    const failed = settleExecution(surface, name, await invokeToolForLlm(surface, name, {
      ...args, response_bytes: cap,
    }, testLlmToolInvocationContext({ sessionId: 'agent:planner:project', toolName: name })));
    expect(failed.settlementOrigin).toBe('executed');
    expect(failed.evidence).toEqual({ kind: 'none' });
    expect(failed.providerResult).toEqual({
      success: false,
      error: `The response envelope, including any required progress, cannot fit within response_bytes=${cap}. Try a larger response_bytes value, up to ${DISCOVERY_RESPONSE_MAX_BYTES}.`,
    });
    if (!failed.providerResult.success) expect(Buffer.byteLength(failed.providerResult.error)).toBeLessThanOrEqual(512);
    expect(Buffer.byteLength(failed.settledResultBytes)).toBeLessThanOrEqual(512);
    const first = await read(cap + 1);
    expect(first).toMatchObject({ success: true, data: { diff: { ...empty, content: '[', utf8_bytes: 1, next_offset_bytes: 1 } } });
    expect(envelopeBytes(first.data)).toBe(cap + 1);
  });

  it('settles accepted record UTF-8 starts with evidence only for valid positions', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-record-version-start-')); roots.push(root); initProjectTree(root);
    const cards = new CardService(root);
    const child = cards.create(childInput('Card'));
    cards.openRecord(child.id, 'status.md');
    cards.editRecord(child.id, 'status.md', 'é🚀Z');
    cards.closeRecord(child.id, 'status.md', 'planner');
    const history = cards.readRecordHistory(child.id, 'status.md');
    if (history.kind !== 'found') throw new Error('Missing history.');
    const row = history.value.catalog.versions[0]!;
    const surface = surfaceFor(cards);
    const name = 'read_record_version';
    const read = async (byte_offset: number) => {
      const settlement = await invokeToolForLlm(surface, name, {
        card_id: child.id, record_name: 'status.md', version: 1, byte_offset, response_bytes: 512,
      }, testLlmToolInvocationContext({ sessionId: 'agent:planner:project', toolName: name }));
      expect(settlement.kind).toBe('executed');
      return settleExecution(surface, name, settlement);
    };
    const valid = await read(2);
    expect(valid.providerResult).toMatchObject({ success: true, data: {
      total_bytes: 7, entry_id: row.entry_id, content_sha256: row.accepted.content_sha256,
      content: { content: '🚀Z', offset_bytes: 2, next_offset_bytes: 7, utf8_bytes: 5 },
    } });
    expect(valid.evidence).toMatchObject({ kind: 'canonical_locator', locator: `record:///status.md?card=${child.id}&v=1#entry=${row.entry_id}`, sha256: row.accepted.content_sha256 });
    const invalid = await read(3);
    expect(invalid.providerResult).toMatchObject({ success: false, error: expect.stringContaining('UTF-8 boundary') });
    expect(Buffer.byteLength(invalid.settledResultBytes)).toBeLessThanOrEqual(512);
    expect(invalid.evidence).toEqual({ kind: 'none' });
    expect(invalid.recordObservations).toBeUndefined();
  });

  it('fails a malformed card stream and returns not-found only for an absent numeric row', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-card-version-tool-missing-')); roots.push(root); initProjectTree(root);
    const cards = new CardService(root);
    const child = cards.create(childInput('Card'));
    writeFileSync(cardHeadFile(root, child.id), 'complete malformed head\n');
    const surface = surfaceFor(cards);

    await expect(invokeTestTool(surface, 'list_card_versions', { card_id: child.id })).rejects.toThrow();
    await expect(invokeTestTool(surface, 'get_card_version', { card_id: child.id, version: 1, section: 'summary' })).rejects.toThrow();
    const fresh = mkdtempSync(join(tmpdir(), 'saivage-card-version-tool-absent-')); roots.push(fresh); initProjectTree(fresh);
    const freshCards = new CardService(fresh);
    const freshChild = freshCards.create(childInput('Card'));
    const freshSurface = surfaceFor(freshCards);
    await expect(invokeTestTool(freshSurface, 'get_card_version', { card_id: freshChild.id, version: 9, section: 'summary' })).resolves.toEqual({ success: false, error: 'Card version not found.', data: { code: 'card_version_not_found', card_id: freshChild.id, version: 9 } });
  });

  it('reads exact accepted document versions with stable locators during draft mutations', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-card-version-record-')); roots.push(root); initProjectTree(root);
    const cards = new CardService(root);
    const child = cards.create(childInput('Card'));
    cards.openRecord(child.id, 'status.md');
    cards.editRecord(child.id, 'status.md', 'draft content');
    cards.closeRecord(child.id, 'status.md', 'planner');
    cards.openRecord(child.id, 'status.md');
    cards.editRecord(child.id, 'status.md', 'second draft');
    const surface = surfaceFor(cards);

    const openHead = settleExecution(surface, 'read_record_version', await invokeToolForLlm(surface, 'read_record_version', { card_id: child.id, record_name: 'status.md', version: 1 }, testLlmToolInvocationContext({ sessionId: 'agent:planner:project', toolName: 'read_record_version' })));
    const openHeadResult = openHead.providerResult as { success: boolean; data: { content_source: string; content: { content: string }; entry_id: string; version_url: string } };
    expect(openHead.evidence).toMatchObject({ kind: 'canonical_locator' });
    expect((openHead.evidence as { locator: string }).locator).toBe(`${openHeadResult.data.version_url}#entry=${openHeadResult.data.entry_id}`);
    expect(openHeadResult.data.version_url).toBe(`record:///status.md?card=${encodeURIComponent(child.id)}&v=1`);
    expect(openHeadResult.data.content_source).toBe('accepted');
    expect(openHeadResult.data.content.content).toBe('draft content');
    expect(openHeadResult.data).not.toHaveProperty('revision');
    await expect(invokeTestTool(surface, 'read_record_version', { card_id: child.id, record_name: 'status.md', version: 3 })).resolves.toMatchObject({ success: false, error: 'Record version not found.' });
    await expect(invokeTestTool(surface, 'read_record_version', { card_id: child.id, record_name: 'status.md', version: 5 })).resolves.toMatchObject({ success: false, error: 'Record version not found.' });

    const closed = await invokeTestTool(surface, 'read_record_version', { card_id: child.id, record_name: 'status.md', version: 1 });
    const closedResult = closed as { success: boolean; data: { state: string; content_source: string; content: { content: string } } };
    expect(closedResult.data).not.toHaveProperty('state');
    expect(closedResult.data.content_source).toBe('accepted');
    expect(closedResult.data.content.content).toBe('draft content');

    await expect(invokeTestTool(surface, 'read_record_version', { card_id: child.id, record_name: 'status.md', version: 99 })).resolves.toMatchObject({ success: false, error: 'Record version not found.' });
    await expect(invokeToolForLlm(surface, 'read_record_version', { card_id: child.id, record_name: 'status.md', version: 1, source_version: 1 }, testLlmToolInvocationContext({ sessionId: 'agent:planner:project', toolName: 'read_record_version' }))).resolves.toMatchObject({ kind: 'rejected_before_execution' });
  });

  it('retains accepted locator through discard and provides no historical discard or empty artifact', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-card-version-discarded-')); roots.push(root); initProjectTree(root);
    const cards = new CardService(root);
    const child = cards.create(childInput('Card'));
    cards.openRecord(child.id, 'status.md');
    cards.editRecord(child.id, 'status.md', 'baseline');
    cards.closeRecord(child.id, 'status.md', 'planner');
    cards.openRecord(child.id, 'status.md');
    cards.editRecord(child.id, 'status.md', 'wrong direction draft');
    cards.discardRecord(child.id, 'status.md');
    const surface = surfaceFor(cards);

    const history = cards.readRecordHistory(child.id, 'status.md');
    if (history.kind !== 'found') throw new Error('Missing card.');
    expect(history.value.catalog.versions).toHaveLength(1);
    const closedRow = history.value.catalog.versions[0]!;

    const discardedWithBaseline = settleExecution(surface, 'read_record_version', await invokeToolForLlm(surface, 'read_record_version', { card_id: child.id, record_name: 'status.md', version: 1 }, testLlmToolInvocationContext({ sessionId: 'agent:planner:project', toolName: 'read_record_version' })));
    const discardedResult = discardedWithBaseline.providerResult as { success: boolean; data: { version: number; entry_id: string; state: string; content_source: string; content: { content: string }; content_sha256: string | null; total_bytes: number } };
    expect(discardedResult.data).toMatchObject({ version: 1, entry_id: closedRow.entry_id, content_source: 'accepted', content_sha256: closedRow.accepted.content_sha256 });
    expect(discardedResult.data.content.content).toBe('baseline');
    expect(discardedWithBaseline.evidence).toMatchObject({ kind: 'canonical_locator', locator: `record:///status.md?card=${encodeURIComponent(child.id)}&v=1#entry=${closedRow.entry_id}`, sha256: closedRow.accepted.content_sha256 });
    await expect(invokeTestTool(surface, 'read_record_version', { card_id: child.id, record_name: 'status.md', version: 6 })).resolves.toMatchObject({ success: false });

    const paged = settleExecution(surface, 'read_record_version', await invokeToolForLlm(surface, 'read_record_version', { card_id: child.id, record_name: 'status.md', version: 1, byte_offset: 4, response_bytes: 512 }, testLlmToolInvocationContext({ sessionId: 'agent:planner:project', toolName: 'read_record_version' })));
    expect((paged.evidence as { locator: string }).locator).toBe((discardedWithBaseline.evidence as { locator: string }).locator);
    expect((paged.evidence as { sha256: string }).sha256).toBe((discardedWithBaseline.evidence as { sha256: string }).sha256);

    const other = mkdtempSync(join(tmpdir(), 'saivage-card-version-discarded-none-')); roots.push(other); initProjectTree(other);
    const otherCards = new CardService(other);
    const otherChild = otherCards.create(childInput('Card'));
    otherCards.openRecord(otherChild.id, 'status.md');
    otherCards.discardRecord(otherChild.id, 'status.md');
    const noneResult = await invokeTestTool(surfaceFor(otherCards), 'read_record_version', { card_id: otherChild.id, record_name: 'status.md', version: 2 });
    expect(noneResult).toMatchObject({ success: false, error: 'Record version not found.' });
  });

  it('fails a malformed record stream and never probes card authority for card.md rows', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-card-version-record-md-')); roots.push(root); initProjectTree(root);
    const cards = new CardService(root);
    const child = cards.create(childInput('Card'));
    const surface = surfaceFor(cards);

    const mdPath = cardRecordHeadFile(root, child.id, { filename: 'card.md' });
    expect(mdPath.endsWith('/records/record-card.json')).toBe(true);
    expect(mdPath).not.toBe(cardHeadFile(root, child.id));
    const reads: string[] = [];
    await expect(invokeTestTool(surface, 'read_record_version', { card_id: child.id, record_name: 'card.md', version: 1 })).resolves.toMatchObject({ success: false, error: 'Record version not found.' });
    writeFileSync(mdPath, 'complete malformed record stream\n');
    await expect(invokeTestTool(surface, 'read_record_version', { card_id: child.id, record_name: 'card.md', version: 1 })).rejects.toThrow();
    expect(reads).toEqual([]);
  });

  it('pins an immutable card version row across pages and sections', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-card-version-pin-')); roots.push(root); initProjectTree(root);
    const cards = new CardService(root);
    const child = cards.create({ ...childInput('Card'), type: 'goal' });
    const children = Array.from({ length: 40 }, (_, index) => cards.create(childInput(`child-${index}`, child.id)).id);
    const version = cards.read(child.id)!.version_seq;
    cards.deleteSubtrees([children[0]!]);
    cards.create(childInput('Later linked child', child.id));
    const surface = surfaceFor(cards);

    const first = settleExecution(surface, 'get_card_version', await invokeToolForLlm(surface, 'get_card_version', { card_id: child.id, version, section: 'children', response_bytes: 512 }, testLlmToolInvocationContext({ sessionId: 'agent:planner:project', toolName: 'get_card_version' })));
    const firstData = (first.providerResult as { data: { artifact_sha256: string; entry_id: string; content: { total: number; returned: number; next: unknown; items: string[] } } }).data;
    expect(first.evidence).toMatchObject({ kind: 'canonical_locator' });
    expect((first.evidence as { locator: string }).locator).toBe(`card:///${child.id}?v=${version}#entry=${firstData.entry_id}`);
    expect(firstData.content.total).toBe(children.length);
    expect(firstData.content.returned).toBeGreaterThan(0);
    expect(firstData.content.returned).toBeLessThan(children.length);
    expect(firstData.content.items).toEqual(children.slice(0, firstData.content.returned));

    const position = firstData.content.next as { item_index: number; item_byte_offset: number };
    const second = settleExecution(surface, 'get_card_version', await invokeToolForLlm(surface, 'get_card_version', { card_id: child.id, version, section: 'children', response_bytes: 32768, position }, testLlmToolInvocationContext({ sessionId: 'agent:planner:project', toolName: 'get_card_version' })));
    const secondData = (second.providerResult as { data: { artifact_sha256: string; content: { items: string[] } } }).data;
    expect(secondData.content.items).toEqual(children.slice(firstData.content.returned));
    expect(secondData.artifact_sha256).toBe(firstData.artifact_sha256);
    expect((second.evidence as { sha256: string }).sha256).toBe((first.evidence as { sha256: string }).sha256);
    expect((second.evidence as { locator: string }).locator).toBe((first.evidence as { locator: string }).locator);

    const summary = settleExecution(surface, 'get_card_version', await invokeToolForLlm(surface, 'get_card_version', { card_id: child.id, version, section: 'summary' }, testLlmToolInvocationContext({ sessionId: 'agent:planner:project', toolName: 'get_card_version' })));
    expect((summary.evidence as { locator: string }).locator).toBe((first.evidence as { locator: string }).locator);
    expect((summary.evidence as { sha256: string }).sha256).toBe((first.evidence as { sha256: string }).sha256);
  });

  it('packs a reached deletion diff over the exact projected ordinary and tombstone identities', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-tool-deletion-diff-')); roots.push(root); initProjectTree(root);
    const cards = new CardService(root);
    const child = cards.create(childInput('Before'));
    const ordinary = cards.editCard(child.id, { title: '更新' });
    cards.deleteSubtrees([child.id], 'planner');
    const surface = surfaceFor(cards);
    const from = cards.readCardVersion(child.id, child.version_seq);
    const to = cards.readCardVersion(child.id, ordinary.version_seq + 1);
    if (from.kind !== 'found' || to.kind !== 'found') throw new Error('Expected reached pivots');
    expect(from.value).toMatchObject({ format_version: 8, kind: 'card-version' });
    expect(to.value).toMatchObject({ format_version: 8, kind: 'card-tombstone' });
    const args = { card_id: child.id, from_version: from.value.version, to_version: to.value.version };
    const response = await invokeTestTool(surface, 'diff_card_versions', args);
    expect(response.success).toBe(true);
    const data = (response as { data: { diff: { content: string; total_bytes: number; utf8_bytes: number; next_offset_bytes: number | null } } }).data;
    const diff = JSON.parse(data.diff.content);
    expect(diff).toEqual(expect.arrayContaining([{ field: 'deleted', before: false, after: true }]));
    expect(data.diff.content).not.toContain('pending_notifications');
    const bytes = Buffer.byteLength(data.diff.content, 'utf8');
    expect(bytes).toBeGreaterThan(data.diff.content.length);
    expect(data.diff).toMatchObject({ total_bytes: bytes, utf8_bytes: bytes, next_offset_bytes: bytes });
    const digest = (value: unknown) => createHash('sha256').update(canonicalJson(value)).digest('hex');
    const fromSha = digest(projectCardArtifactForOutbound(from.value));
    const toSha = digest(projectCardArtifactForOutbound(to.value));
    expect(data).toMatchObject({
      ...args,
      from_artifact: { entry_id: from.value.entry_id, artifact_sha256: fromSha },
      to_artifact: { entry_id: to.value.entry_id, artifact_sha256: toSha },
      observation_sha256: digest({ surface: 'diff_card_versions', ...args, from_sha256: fromSha, to_sha256: toSha, diff }),
    });
    await expect(invokeTestTool(surface, 'diff_card_versions', { ...args, to_version: 'current' })).resolves.toMatchObject({ success: false });
  });

});
import { installRetainedChildOrder } from '../helpers/retained-child-order.js';
