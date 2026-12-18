import { agentExecution } from '../helpers/workflow-execution.js';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, jest } from '@jest/globals';

import {
  AgentOperatorReadModelService,
  AgentSessionNotFoundError,
  AgentCurrentStateUnavailableError,
  CardAgentScopeNotFoundError,
} from '../../src/application/read-models/agent-operator-read-model.js';
import { appendConversationBatch, initializeMissingConversation, readConversationCatalog } from '../../src/persistence/conversation-file.js';
import {
  agentMessageSchema,
  cardAgentSessionId,
  conversationSessionIdentity,
  globalAgentSessionId,
  type ConversationSessionId,
} from '../../src/schemas/index.js';
import { CardService, initProjectTree, TEST_WORKFLOWS } from '../helpers/canonical-project.js';
import { currentConversationSegmentPath } from '../helpers/current-conversation-segment-path.js';
import { cardConversationsRoot, cardHeadFile, cardHistoryFile } from '../../src/persistence/layout.js';
import { executingLlmSnapshots } from '../helpers/executing-llm-snapshot.js';
import {
  COMPACTED_FIXTURE_REFUSAL_METADATA, COMPACTED_FIXTURE_REFUSAL_PRIVATE,
  publishThreeGenerationCompactedConversation,
} from '../helpers/compacted-conversation-fixture.js';
import { RESPONSES_A } from '../helpers/responses-producer-fixture.js';
import { responsesProducerAccountId } from '../../src/agents/llm-openai-responses-account.js';
import { compilePromptTemplate, createPromptTemplateRegistry } from '../../src/utils/prompt-api.js';
import { describeNodeResultContract } from '../../src/runtime/runtime-api.js';
import { compileProjectWorkflows } from '../../src/runtime/card-process/card-process-config.js';
import { resolveSystemTemplate } from '../../src/config/system-templates/registry.js';
import { effectiveSaivageConfigSchema } from '../../src/schemas/saivage-config.js';
import { publishTestProjectRuntime } from '../helpers/initial-project-fixture.js';
import { formatVocabularySnippet } from '../../src/tools/prompt-api.js';
import { globalAgentConversationsRoot, globalAgentConversationVersionIndexFile } from '../../src/persistence/layout.js';

const roots: string[] = [];
const timestamp = '2026-07-24T00:00:00.000Z';

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true });
});

describe('AgentOperatorReadModelService granular resources', () => {
  it('lists four separate Lean project histories and renders only each owner’s loaded node', () => {
    const root = mkdtempSync(join(tmpdir(), 'lean-operator-'));
    roots.push(root);
    const template = resolveSystemTemplate('lean');
    const workflows = compileProjectWorkflows(effectiveSaivageConfigSchema.parse(template.config), {
      projectRoot: root, defaultPromptRoot: template.promptRoot,
    });
    publishTestProjectRuntime(root, workflows);
    const service = new AgentOperatorReadModelService(root, workflows, () => new Map());
    const prompts = createPromptTemplateRegistry(workflows);
    const workflow = workflows.cardTypes.get('project')!;
    const owners = { planner: 'plan', 'design-reviewer': 'design-review', manager: 'manage', reviewer: 'review' };
    const ids = Object.entries(owners).map(([agent, node_id]) => {
      const session_id = cardAgentSessionId(agent, 'project');
      publishMarker(root, session_id);
      const contractDescription = describeNodeResultContract(workflow, `node:${node_id}`);
      expect(service.getCurrentInstructions(session_id)).toEqual({
        session_id, basis: 'server_loaded_configuration',
        scope: { kind: 'card', card_id: 'project', card_type: 'project', ownership: 'active' },
        bindings: [{ kind: 'workflow_node', node_id, instructions: prompts.render(
          { kind: 'workflow-agent', cardType: 'project' }, agent, { contractDescription },
        ).text }],
      });
      return session_id;
    });
    expect(service.listCardSessions('project').sessions.map(({ id }) => id).sort()).toEqual(ids.sort());
  });
  it('renders real bundled Executor and Reviewer compositions for every matching node in declaration order', () => {
    const root = createRoot(); const cards = new CardService(root);
    const child = cards.create({ type: 'code', parent: 'project', title: 'Loaded composition', bootstrap_content: 'Non-secret fixture', created_by: 'analyst', bootstrap_author: {kind:'agent',agent:'analyst'} });
    const service = new AgentOperatorReadModelService(root, TEST_WORKFLOWS, () => new Map());
    const templates = createPromptTemplateRegistry(TEST_WORKFLOWS);
    for (const { agent, cardId, cardType } of [
      { agent: 'executor', cardId: child.id, cardType: 'code' },
      { agent: 'reviewer', cardId: 'project', cardType: 'project' },
    ]) {
      const workflow = TEST_WORKFLOWS.cardTypes.get(cardType)!;
      const bindings = [...workflow.states].flatMap(([key, state]) => state.kind === 'node' && agentExecution(state).agent.name === agent
        ? [{ kind: 'workflow_node', node_id: state.nodeId, instructions: templates.render(
          { kind: 'workflow-agent', cardType }, agent, { contractDescription: describeNodeResultContract(workflow, key) },
        ).text }] : []);
      expect(bindings.length).toBeGreaterThan(0);
      const sessionId = cardAgentSessionId(agent, cardId);
      expect(service.getCurrentInstructions(sessionId)).toEqual({
        session_id: sessionId, basis: 'server_loaded_configuration',
        scope: { kind: 'card', card_id: cardId, card_type: cardType, ownership: 'active' }, bindings,
      });
    }
  });
  it('renders both configured globals from loaded composition without consuming or creating conversations', () => {
    const root = createRoot();
    const before = readFileSync(cardHeadFile(root, 'project'));
    const capture = jest.fn(() => new Map());
    const service = new AgentOperatorReadModelService(root, TEST_WORKFLOWS, capture);
    const templates = createPromptTemplateRegistry(TEST_WORKFLOWS);
    const oversightRoot = join(globalAgentConversationsRoot(root), TEST_WORKFLOWS.oversight.name);
    expect(existsSync(oversightRoot)).toBe(false);
    for (const { agent } of TEST_WORKFLOWS.selectedGlobalParticipants.values()) {
      const result = service.getCurrentInstructions(globalAgentSessionId(agent.name));
      expect(result).toEqual({ session_id: globalAgentSessionId(agent.name), basis: 'server_loaded_configuration',
        scope: { kind: 'global' }, bindings: [{ kind: 'global', instructions: templates.render(
          { kind: 'global-agent' }, agent.name, { vocabularySnippet: formatVocabularySnippet(TEST_WORKFLOWS.cardTypeVocabulary) },
        ).text }] });
    }
    expect(capture).not.toHaveBeenCalled();
    expect(existsSync(oversightRoot)).toBe(false);
    expect(readFileSync(cardHeadFile(root, 'project'))).toEqual(before);
    expect(() => service.getCurrentInstructions(globalAgentSessionId('unconfigured'))).toThrow(AgentSessionNotFoundError);
  });

  it('renders every matching node in declaration order using actual outcome/gate builders', () => {
    const root = createRoot();
    const workflow = TEST_WORKFLOWS.cardTypes.get('project')!;
    const selected = [...workflow.states].find(([, state]) => state.kind === 'node' && agentExecution(state).agent.name === 'planner')!;
    const [stateId, state] = selected;
    if (state.kind !== 'node') throw new Error('Expected planner node');
    // Workflow templates require exactly one contract placeholder. Put the secret seam
    // across adjacent fragment/literal tokens instead of duplicating that placeholder.
    const seamCompiled = compilePromptTemplate({ host: { kind: 'workflow-agent', cardType: 'project' },
      name: 'planner', path: '/fixture-only/prompt.md', text: '{{> safety}}seam-canary\n{{contractDescription}}\nFINAL',
      resolveFragment: () => ({ path: '/fixture-only/fragment.md', text: 'api_key=fragment-canary\nsk-' }) });
    const node = { ...state, execution: { ...agentExecution(state), selectedAgentPrompt: { ...agentExecution(state).selectedAgentPrompt, compiled: seamCompiled } },
      requirements: [{ definition: { ...workflow.bootstrapRecord, name: 'sk-substituted-canary.md' }, mode: 'clean' as const, gate: 'updated' as const }] };
    const outcomeRoute = [...node.on.values()].find(route => route.semantic.kind === 'configured-outcome')!;
    if (outcomeRoute.semantic.kind !== 'configured-outcome') throw new Error('Expected configured outcome');
    const second = { ...node, nodeId: 'second', on: new Map(node.on).set('result:second-outcome', {
      ...outcomeRoute, semantic: { ...outcomeRoute.semantic, outcome: 'second-outcome' },
    }) };
    const expanded = { ...workflow, states: new Map(workflow.states).set(stateId, node).set('node:second', second) };
    const workflows = { ...TEST_WORKFLOWS, cardTypes: new Map(TEST_WORKFLOWS.cardTypes).set('project', expanded) };
    const service = new AgentOperatorReadModelService(root, workflows, () => { throw new Error('No runtime snapshot work'); });
    const before = readFileSync(cardHeadFile(root, 'project'));
    const result = service.getCurrentInstructions(cardAgentSessionId('planner', 'project'));
    const templates = createPromptTemplateRegistry(workflows);
    const expected = [...expanded.states].flatMap(([key, value]) => value.kind === 'node' && agentExecution(value).agent.name === 'planner'
      ? [{ kind: 'workflow_node', node_id: value.nodeId, instructions: templates.render(
        { kind: 'workflow-agent', cardType: 'project' }, 'planner', { contractDescription: describeNodeResultContract(expanded, key) },
      ).text }] : []);
    expect(result.bindings).toEqual(expected);
    expect(result.bindings.at(-1)!.instructions).toContain('second-outcome');
    expect(result.bindings[0]!.instructions).not.toContain('second-outcome');
    expect(result.bindings[0]!.instructions).toContain('Required record gates:');
    expect(result.scope).toEqual({ kind: 'card', card_id: 'project', card_type: 'project', ownership: 'active' });
    expect(result.bindings[0]!.instructions).toContain('sk-seam-canary');
    expect(JSON.stringify(result)).not.toContain('/fixture-only');
    expect(result.bindings.every(binding => binding.instructions.endsWith('FINAL'))).toBe(true);
    expect(readFileSync(cardHeadFile(root, 'project'))).toEqual(before);
    expect(Object.keys(result).sort()).toEqual(['basis', 'bindings', 'scope', 'session_id']);
  });

  it('projects fragment seams and substituted vocabulary for both configured global compositions', () => {
    const root = createRoot();
    const participants = new Map(TEST_WORKFLOWS.selectedGlobalParticipants);
    for (const [name, participant] of participants) {
      const compiled = compilePromptTemplate({ host: { kind: 'global-agent' }, name,
        path: '/fixture-only/global.md', text: '{{> safety}}seam-canary\n{{vocabularySnippet}}\nGLOBAL-FINAL',
        resolveFragment: () => ({ path: '/fixture-only/fragment.md', text: 'api_key=fragment-canary\nsk-' }) });
      participants.set(name, { ...participant, prompt: { ...participant.prompt, compiled } });
    }
    const workflows = { ...TEST_WORKFLOWS, selectedGlobalParticipants: participants,
      cardTypeVocabulary: [...TEST_WORKFLOWS.cardTypeVocabulary, 'sk-vocabulary-canary'] };
    const service = new AgentOperatorReadModelService(root, workflows, () => { throw new Error('No invocation observation'); });
    const registry = createPromptTemplateRegistry(workflows);
    const before = readFileSync(cardHeadFile(root, 'project'));
    const analystPath = globalAgentConversationVersionIndexFile(root, workflows.analyst.name);
    const analystBefore = readFileSync(analystPath);
    for (const { agent } of workflows.selectedGlobalParticipants.values()) {
      const raw = registry.render({ kind: 'global-agent' }, agent.name,
        { vocabularySnippet: formatVocabularySnippet(workflows.cardTypeVocabulary) }).text;
      expect(raw).toContain('sk-seam-canary');
      expect(raw).toContain('sk-vocabulary-canary');
      const result = service.getCurrentInstructions(globalAgentSessionId(agent.name));
      expect(result.bindings).toEqual([{ kind: 'global', instructions: raw }]);
      expect(result.bindings[0]!.instructions.endsWith('GLOBAL-FINAL')).toBe(true);
      expect(Object.keys(result.bindings[0]!).sort()).toEqual(['instructions', 'kind']);
    }
    expect(readFileSync(cardHeadFile(root, 'project'))).toEqual(before);
    expect(readFileSync(analystPath)).toEqual(analystBefore);
    expect(existsSync(join(globalAgentConversationsRoot(root), workflows.oversight.name))).toBe(false);
  });

  it('uses current card type and retained final-card orientation, and rejects damaged exact selections', () => {
    const root = createRoot(); const cards = new CardService(root);
    const child = cards.create({ type: 'code', parent: 'project', title: 'Private dynamic title', bootstrap_content: 'Private dynamic brief', created_by: 'analyst', bootstrap_author: {kind:'agent',agent:'analyst'} });
    const service = new AgentOperatorReadModelService(root, TEST_WORKFLOWS, () => new Map());
    const session = cardAgentSessionId('executor', child.id);
    const active = service.getCurrentInstructions(session);
    expect(active.bindings).toMatchObject([
      {kind:'workflow_node',node_id:'red'},
      {kind:'workflow_node',node_id:'green'},
      {kind:'workflow_node',node_id:'refactor'},
    ]);
    expect(JSON.stringify(active)).not.toContain('Private dynamic');
    cards.deleteSubtrees([child.id]);
    expect(service.getCurrentInstructions(session)).toEqual({ ...active,
      scope: { kind: 'card', card_id: child.id, card_type: 'code', ownership: 'retained_tombstone' } });
    expect(() => service.getCurrentInstructions(cardAgentSessionId('planner', child.id))).toThrow(AgentSessionNotFoundError);
    expect(() => service.getCurrentInstructions(cardAgentSessionId('executor', 'card-z'))).toThrow(AgentSessionNotFoundError);
    writeFileSync(cardHeadFile(root, child.id), '{broken');
    expect(() => service.getCurrentInstructions(session)).toThrow(AgentCurrentStateUnavailableError);
  });
  it('hides private producer provenance in actual current, historical, compacted and tool-tail projections', async () => {
    const root = createRoot();
    const session = await publishThreeGenerationCompactedConversation(root, 'visible summary', undefined, RESPONSES_A);
    const service = new AgentOperatorReadModelService(root, TEST_WORKFLOWS, () => new Map());
    const current = service.getConversation(session);
    const historical = [1, 2, 3].map(version => service.getConversationVersion(session, version));
    for (const value of [current, ...historical, service.readCurrentSegmentTail(session, 100)]) {
      expect(JSON.stringify(value)).not.toContain('producer_account_id');
      expect(JSON.stringify(value)).not.toContain(responsesProducerAccountId(RESPONSES_A));
      expect(JSON.stringify(value)).not.toContain('ciphertext-');
      expect(JSON.stringify(value)).not.toContain('provider_projection');
      expect(JSON.stringify(value)).not.toContain(COMPACTED_FIXTURE_REFUSAL_PRIVATE);
    }
    expect(JSON.stringify(current)).toContain('retained-tool');
    expect(JSON.stringify(historical[0])).toContain('covered-tool');
    const marker = historical[0]!.entries.find(row => row.kind === 'content_policy_refusal')!;
    expect(JSON.parse(marker.content)).toEqual(COMPACTED_FIXTURE_REFUSAL_METADATA);
    expect(service.readCurrentNavigation(session, { section: 'message', messageId: marker.id }))
      .toMatchObject({ kind: 'populated', conversation: { match: { origin: 'carried_synthesized_notice',
        entry: { id: marker.id, content: expect.stringContaining(`/agents/${encodeURIComponent(session)}?entry=${marker.id}`) },
      } } });
  });
  it.each(['missing', 'malformed'] as const)('admits the exact session without consuming a %s old predecessor', fault => {
    const root = createRoot(); const cards = new CardService(root);
    const child = cards.create({ type: 'code', parent: 'project', title: 'Child', bootstrap_content: 'brief', created_by: 'analyst', bootstrap_author: {kind:'agent',agent:'analyst'} });
    const initial = JSON.parse(readFileSync(cardHeadFile(root, child.id), 'utf8')).ordinary;
    const session = cardAgentSessionId('executor', child.id); publishMarker(root, session);
    cards.editCard(child.id, { title: 'Current' });
    const oldPath = cardHistoryFile(root, child.id, initial.entry_id);
    if (fault === 'missing') unlinkSync(oldPath); else writeFileSync(oldPath, '{broken');
    const service = new AgentOperatorReadModelService(root, TEST_WORKFLOWS, () => new Map());
    expect(service.getSession(session).session.id).toBe(session);
    expect(() => cards.readCardVersion(child.id, 1)).toThrow();
    expect(() => service.getSession(cardAgentSessionId('planner', child.id))).toThrow(AgentSessionNotFoundError);
    expect(() => service.getSession(cardAgentSessionId('executor', 'card-z'))).toThrow(AgentSessionNotFoundError);
    const selected = JSON.parse(readFileSync(cardHeadFile(root, child.id), 'utf8')).ordinary;
    writeFileSync(cardHistoryFile(root, child.id, selected.entry_id), '{broken');
    expect(() => service.getSession(session)).toThrow(AgentCurrentStateUnavailableError);
  });

  it('admits a retained final tombstone but blocks a descendant below a tombstoned ancestor', () => {
    const root = createRoot(); const cards = new CardService(root);
    const parent = cards.create({ type: 'goal', parent: 'project', title: 'Goal', bootstrap_content: 'brief', created_by: 'analyst', bootstrap_author: {kind:'agent',agent:'analyst'} });
    const child = cards.create({ type: 'code', parent: parent.id, title: 'Child', bootstrap_content: 'brief', created_by: 'analyst', bootstrap_author: {kind:'agent',agent:'analyst'} });
    const parentSession = cardAgentSessionId('planner', parent.id); const childSession = cardAgentSessionId('executor', child.id);
    publishMarker(root, parentSession); publishMarker(root, childSession);
    cards.deleteSubtrees([parent.id]);
    const service = new AgentOperatorReadModelService(root, TEST_WORKFLOWS, () => new Map());
    expect(service.getSession(parentSession).session.id).toBe(parentSession);
    expect(() => service.getSession(childSession)).toThrow(AgentSessionNotFoundError);
  });
  it('derives compiled-workflow candidates and reads index metadata for summaries', () => {
    const projectRoot = createRoot();
    const cards = new CardService(projectRoot);
    const child = cards.create({
      type: 'code',
      parent: 'project',
      title: 'Code child',
      bootstrap_content: 'brief',
      created_by: 'analyst', bootstrap_author: {kind:'agent',agent:'analyst'},
    });
    const analyst = globalAgentSessionId(TEST_WORKFLOWS.analyst.name);
    const oversight = globalAgentSessionId(TEST_WORKFLOWS.oversight.name);
    const planner = cardAgentSessionId('planner', 'project');
    const reviewer = cardAgentSessionId('reviewer', 'project');
    const executor = cardAgentSessionId('executor', child.id);
    for (const sessionId of [analyst, oversight, planner, reviewer, executor]) publishMarker(projectRoot, sessionId);

    appendFileSync(currentConversationSegmentPath(projectRoot, planner), '{malformed later envelope}\n');
    const capture = jest.fn(() => executingLlmSnapshots([analyst, planner, reviewer]));
    const service = new AgentOperatorReadModelService(projectRoot, TEST_WORKFLOWS, capture);

    const firstList = service.listSessions();
    expect(firstList.sessions.map(({ id }) => id)).toEqual(
      [analyst, oversight, executor, planner, reviewer].sort(),
    );
    expect(firstList.sessions.find(({ id }) => id === executor)).toEqual({
      id: executor,
      agent_name: 'executor',
      session_scope: 'card',
      card_id: child.id,
      started_at: readConversationCatalog(projectRoot, executor).createdAt,
      status: 'inactive',
      activity: 'idle',
      compaction: null,
    });
    expect(service.listSessions().sessions).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: analyst, status: 'active', activity: 'busy' }),
      expect.objectContaining({ id: oversight, status: 'inactive', activity: 'idle' }),
      expect.objectContaining({ id: planner, status: 'active', activity: 'busy' }),
      expect.objectContaining({ id: reviewer, status: 'active', activity: 'busy' }),
      expect.objectContaining({ id: executor, status: 'inactive', activity: 'idle' }),
    ]));
    expect(capture).toHaveBeenCalledTimes(2);
    expect(new Date(service.getSession(planner).session.started_at).toString()).not.toBe('Invalid Date');
    expect(capture).toHaveBeenCalledTimes(3);
    expect(() => service.getConversation(planner)).toThrow(/unavailable/i);
  });

  it('admits only selected globals and does not invent an Oversight row before publication', () => {
    const projectRoot = createRoot();
    const analyst = globalAgentSessionId(TEST_WORKFLOWS.analyst.name);
    const oversight = globalAgentSessionId(TEST_WORKFLOWS.oversight.name);
    publishMarker(projectRoot, analyst);
    const service = new AgentOperatorReadModelService(projectRoot, TEST_WORKFLOWS, () => new Map());
    expect(service.listSessions().sessions.map(({ id }) => id)).toEqual([analyst]);
    expect(() => service.getSession(oversight)).toThrow(AgentSessionNotFoundError);
    expect(() => service.getSession('agent:unused-global:global' as ConversationSessionId)).toThrow(AgentSessionNotFoundError);
    publishMarker(projectRoot, oversight);
    expect(service.listSessions().sessions.map(({ id }) => id)).toEqual([analyst, oversight].sort());
  });

  it('keeps card scope exact and never filters global inventory', () => {
    const projectRoot = createRoot();
    const cards = new CardService(projectRoot);
    const first = cards.create({
      type: 'code', parent: 'project', title: 'First', bootstrap_content: 'brief',
      created_by: 'analyst', bootstrap_author: {kind:'agent',agent:'analyst'},
    });
    const second = cards.create({
      type: 'code', parent: 'project', title: 'Second', bootstrap_content: 'brief',
      created_by: 'analyst', bootstrap_author: {kind:'agent',agent:'analyst'},
    });
    const firstSession = cardAgentSessionId('executor', first.id);
    const secondSession = cardAgentSessionId('executor', second.id);
    publishMarker(projectRoot, firstSession);
    publishMarker(projectRoot, secondSession);

    const response = new AgentOperatorReadModelService(
      projectRoot,
      TEST_WORKFLOWS,
      () => executingLlmSnapshots([secondSession]),
    ).listCardSessions(first.id);
    expect(response).toEqual({ card_id: first.id, sessions: [expect.objectContaining({ id: firstSession, status: 'inactive', activity: 'idle' })] });
    expect(response.sessions).not.toContainEqual(expect.objectContaining({ id: secondSession }));
  });

  it('retains historical exact summary after tombstone while active scopes exclude it', () => {
    const projectRoot = createRoot();
    const cards = new CardService(projectRoot);
    const child = cards.create({
      type: 'code', parent: 'project', title: 'Child', bootstrap_content: 'brief',
      created_by: 'analyst', bootstrap_author: {kind:'agent',agent:'analyst'},
    });
    const sessionId = cardAgentSessionId('executor', child.id);
    publishMarker(projectRoot, sessionId);
    const service = new AgentOperatorReadModelService(projectRoot, TEST_WORKFLOWS, () => new Map());
    expect(service.listSessions().sessions).toContainEqual(expect.objectContaining({ id: sessionId }));

    cards.deleteSubtrees([child.id]);

    expect(service.listSessions().sessions).not.toContainEqual(expect.objectContaining({ id: sessionId }));
    expect(service.getSession(sessionId).session).toEqual(expect.objectContaining({ id: sessionId, status: 'inactive', activity: 'idle' }));
    expect(() => service.listCardSessions(child.id)).toThrow(CardAgentScopeNotFoundError);
  });

  it('omits only exact ENOENT candidates and keeps exact missing detail distinct', () => {
    const projectRoot = createRoot();
    const capture = jest.fn(() => executingLlmSnapshots(['agent:analyst:global']));
    const service = new AgentOperatorReadModelService(projectRoot, TEST_WORKFLOWS, capture);
    expect(service.listSessions()).toEqual({ sessions: [] });
    expect(capture).toHaveBeenCalledTimes(1);
    expect(() => service.getSession('agent:analyst:global')).toThrow(AgentSessionNotFoundError);
    expect(capture).toHaveBeenCalledTimes(2);
  });

  it('captures live IDs exactly once for every summary-producing operation', () => {
    const projectRoot = createRoot();
    const sessionId = cardAgentSessionId('planner', 'project');
    const inactiveSessionId = cardAgentSessionId('reviewer', 'project');
    publishMarker(projectRoot, sessionId);
    publishMarker(projectRoot, inactiveSessionId);
    const capture = jest.fn(() => executingLlmSnapshots([sessionId]));
    const service = new AgentOperatorReadModelService(projectRoot, TEST_WORKFLOWS, capture);
    service.listSessions();
    service.listCardSessions('project');
    service.getSession(sessionId);
    service.readCurrentSegmentTail(sessionId, 1);
    expect(capture).toHaveBeenCalledTimes(4);
  });

  it('projects ephemeral wait only on the exact executing detail with its captured fold progress', () => {
    const projectRoot = createRoot();
    const sessionId = cardAgentSessionId('planner', 'project');
    const inactiveSessionId = cardAgentSessionId('reviewer', 'project');
    publishMarker(projectRoot, sessionId);
    publishMarker(projectRoot, inactiveSessionId);
    const progress = { strategy: 'local_exact_admission' as const, startedAt: '2026-09-08T10:00:00.000Z', foldsDone: 3, foldInFlight: true };
    const reevaluateAt = '2026-09-08T10:01:00.000Z';
    const outage = { attempts: 2, elapsedMs: 30100, lastFailure: 'server_overloaded', eligibleAt: reevaluateAt } as const;
    const capture = jest.fn(() => executingLlmSnapshots([sessionId], progress, { purpose: 'internal-summary', reason: 'overload', reevaluateAt, outage }));
    const service = new AgentOperatorReadModelService(projectRoot, TEST_WORKFLOWS, capture);
    const detail = service.getSession(sessionId);
    expect(detail.session.compaction).toEqual({ strategy: 'local_exact_admission', started_at: progress.startedAt, folds_done: 3, fold_in_flight: true });
    expect(detail.provider_wait).toEqual({ purpose: 'internal-summary', reason: 'overload', reevaluate_at: reevaluateAt,
      outage: { attempts: 2, elapsed_ms: 30100, last_failure: 'server_overloaded', eligible_at: reevaluateAt } });
    expect(detail.session).not.toHaveProperty('provider_wait');
    expect(capture).toHaveBeenCalledTimes(1);
    expect(service.getSession(inactiveSessionId).provider_wait).toBeNull();
    expect(service.listSessions().sessions.find((session) => session.id === sessionId)).toEqual(detail.session);
    expect(service.listCardSessions('project').sessions.find((session) => session.id === sessionId)).toEqual(detail.session);
  });

  it('refreshes global outage detail independently of the route check and clears it on wake', () => {
    const root = createRoot();
    const id = globalAgentSessionId(TEST_WORKFLOWS.analyst.name);
    publishMarker(root, id);
    const eligibleAt = '2026-09-08T10:02:00.000Z';
    const earlier = '2026-09-08T10:01:00.000Z';
    const outage = { attempts: 3, elapsedMs: 90000, lastFailure: 'inactivity', eligibleAt } as const;
    const capture = jest.fn(() => executingLlmSnapshots([id]))
      .mockReturnValueOnce(executingLlmSnapshots([id], null, { purpose: 'primary', reason: 'standard', reevaluateAt: earlier, outage }))
      .mockReturnValueOnce(executingLlmSnapshots([id], null, { purpose: 'primary', reason: 'outage', reevaluateAt: eligibleAt,
        outage: { ...outage, elapsedMs: 150000 } }));
    const service = new AgentOperatorReadModelService(root, TEST_WORKFLOWS, capture);
    const projected = { attempts: 3, elapsed_ms: 90000, last_failure: 'inactivity', eligible_at: eligibleAt };
    expect(service.getSession(id).provider_wait).toEqual({ purpose: 'primary', reason: 'standard', reevaluate_at: earlier, outage: projected });
    expect(service.getSession(id).provider_wait).toEqual({ purpose: 'primary', reason: 'outage', reevaluate_at: eligibleAt,
      outage: { ...projected, elapsed_ms: 150000 } });
    expect(service.getSession(id).provider_wait).toBeNull();
    expect(capture).toHaveBeenCalledTimes(3);
  });

  it('reads each card stream exactly once and no conversation segments during the global list', () => {
    const projectRoot = createRoot();
    const cards = new CardService(projectRoot);
    const goal = cards.create({
      type: 'goal', parent: 'project', title: 'Goal', bootstrap_content: 'brief',
      created_by: 'analyst', bootstrap_author: {kind:'agent',agent:'analyst'},
    });
    const code = cards.create({
      type: 'code', parent: goal.id, title: 'Code', bootstrap_content: 'brief',
      created_by: 'analyst', bootstrap_author: {kind:'agent',agent:'analyst'},
    });
    publishMarker(projectRoot, cardAgentSessionId('planner', 'project'));
    publishMarker(projectRoot, cardAgentSessionId('executor', code.id));
    const snapshot = runReadCountChild(projectRoot);
    expect(Object.keys(snapshot.cardStreamOpens).sort()).toEqual(
      ['project', goal.id, code.id].map((cardId) => cardHeadFile(projectRoot, cardId)).sort(),
    );
    for (const opens of Object.values(snapshot.cardStreamOpens)) expect(opens).toBe(1);
    expect(snapshot.conversationSegmentOpens).toBe(0);
    expect(Object.keys(snapshot.conversationIndexReads).length).toBeGreaterThan(0);
    for (const ledger of Object.values(snapshot.conversationIndexReads)) {
      expect(ledger.readFileCalls).toBe(1);
      expect(ledger.opens).toBe(1);
    }
  }, 60_000);

  it('throws the same session-not-found failure for a non-global analyst during the global list', () => {
    const projectRoot = createRoot();
    const nonGlobalAnalyst = { ...TEST_WORKFLOWS, analyst: { ...TEST_WORKFLOWS.analyst, session: 'card' as const } };
    const service = new AgentOperatorReadModelService(projectRoot, nonGlobalAnalyst, () => new Map());
    expect(() => service.listSessions()).toThrow(AgentSessionNotFoundError);
    expect(() => service.listSessions()).toThrow(/Agent session 'agent:analyst:global' not found/);
  });

  it('throws the same missing-workflow failure during candidate enumeration', () => {
    const projectRoot = createRoot();
    const cards = new CardService(projectRoot);
    const child = cards.create({
      type: 'code', parent: 'project', title: 'Child', bootstrap_content: 'brief',
      created_by: 'analyst', bootstrap_author: {kind:'agent',agent:'analyst'},
    });
    const cardTypes = new Map(TEST_WORKFLOWS.cardTypes);
    cardTypes.delete(child.type);
    const missingWorkflow = { ...TEST_WORKFLOWS, cardTypes };
    const service = new AgentOperatorReadModelService(projectRoot, missingWorkflow as typeof TEST_WORKFLOWS, () => new Map());
    expect(() => service.listSessions()).toThrow(`No compiled workflow for '${child.type}'.`);
  });

  it('omits an exact missing candidate conversation during the global list', () => {
    const projectRoot = createRoot();
    const cards = new CardService(projectRoot);
    const child = cards.create({
      type: 'code', parent: 'project', title: 'Child', bootstrap_content: 'brief',
      created_by: 'analyst', bootstrap_author: {kind:'agent',agent:'analyst'},
    });
    const sessionId = cardAgentSessionId('executor', child.id);
    publishMarker(projectRoot, sessionId);
    rmSync(cardConversationsRoot(projectRoot, child.id), { recursive: true, force: true });
    const service = new AgentOperatorReadModelService(projectRoot, TEST_WORKFLOWS, () => new Map());
    expect(service.listSessions().sessions).not.toEqual(expect.arrayContaining([expect.objectContaining({id:sessionId})]));
  });
});

function createRoot(): string {
  const projectRoot = mkdtempSync(join(tmpdir(), 'agent-operator-read-model-'));
  roots.push(projectRoot);
  initProjectTree(projectRoot);
  return projectRoot;
}

function runReadCountChild(projectRoot: string): {
  cardStreamOpens: Record<string, number>;
  conversationIndexReads: Record<string, { opens: number; readCalls: number; readFileCalls: number }>;
  conversationSegmentOpens: number;
} {
  const inputPath = join(tmpdir(), `agent-list-read-count-${process.pid}-${Date.now()}.json`);
  writeFileSync(inputPath, JSON.stringify({ root: projectRoot }));
  try {
    const result = spawnSync(process.execPath, ['--import', 'tsx', join('tests', 'fixtures', 'agent-list-read-count-child.ts'), inputPath], { encoding: 'utf8' });
    expect(result.status).toBe(0);
    const line = result.stdout.trim().split('\n').at(-1)!;
    return JSON.parse(line);
  } finally {
    rmSync(inputPath, { force: true });
  }
}

function publishMarker(projectRoot: string, sessionId: ConversationSessionId): void {
  initializeMissingConversation(projectRoot, sessionId);
  const identity = conversationSessionIdentity(sessionId);
  appendConversationBatch(
    { projectRoot },
    [
      agentMessageSchema.parse({
        id: `${sessionId}:marker`,
        session_id: sessionId,
        role: 'system',
        kind: 'activity',
        context_policy: { kind: 'structural', behavior: 'activation_boundary' },
        content: JSON.stringify({
          agent_name: identity.agentName,
          ...(identity.cardId === null ? {} : { card_id: identity.cardId }),
          event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' },
          input_id: '00000000-0000-4000-8000-000000000001',
          timestamp,
        }),
        round_id: `r-user-${'0'.repeat(32)}`,
        message_index: 0,
        block_index: 0,
        timestamp,
      }),
    ],
  );
}
