import { TYPED_CONFIG, typedPromptRoot } from '../../helpers/system-template-config.js';
import { expect, test, type Locator, type Page, type Route, type TestInfo } from '@playwright/test';
import { parseOperatorResponse } from '../../../src/contracts/operator-api.js';
import type { WorkflowPresentation } from '../../../src/contracts/operator-api-workflows.js';
import { DEFAULT_SAIVAGE_CONFIG, DEFAULT_SYSTEM_TEMPLATE } from '../../../src/config/system-templates/registry.js';
import { compileProjectWorkflows } from '../../../src/runtime/card-process/card-process-config.js';
import { projectWorkflowPresentation } from '../../../src/runtime/card-process/workflow-presentation-projection.js';
import { installOperatorRestRoutes, smokeCardId, smokeServerAvailability } from './fixtures/operator-rest-fixtures.js';
import { installOperatorWebSocketShim } from './fixtures/operator-websocket-shim.js';

const token = 'synthetic-overview-clarity-token';
const now = '2026-09-28T12:00:00.000Z';
const sessionId = `agent:executor:${smokeCardId}`;
const otherSessionId = `agent:reviewer:${smokeCardId}`;
const reevaluateAt = '2026-09-28T12:05:00.000Z';
const sessionDetailPath = (id: string) => `/api/agents/${encodeURIComponent(id)}`;
const objectiveName = 'mission-custom.md';
const extraNames = ['constraints.md', 'source-notes.md', 'review-custom.md'] as const;
const longTailMarker = 'OBJECTIVE-FULL-CONTENT-LAST-MARKER';
const transcriptLastMarker = 'TRANSCRIPT-LAST-MESSAGE-MARKER';
const graphLastMarker = 'final-custom-record-with-a-very-long-name.md';
const longCardTitle = `Clarify the cockpit overview while preserving an unusually long selected-card title ${'across constrained contextual conversation navigation '.repeat(7)}`.trim();

const objective = [
  '# Custom objective',
  '',
  'Make the operator overview explain the real work before implementation mechanics, while preserving exact source material.',
  `A deliberately long unbroken address must wrap without widening the cockpit: https://example.invalid/${'source-segment-'.repeat(65)}`,
  'This paragraph makes the source exceed the bounded excerpt. '.repeat(20),
  longTailMarker,
].join('\n');

const contents: Record<string, string> = {
  [objectiveName]: objective,
  'constraints.md': '# Constraints\n\nThese are neutral source constraints, not a progress report.\n\n' + 'Keep factual source wording. '.repeat(35),
  'source-notes.md': '# Source notes\n\nReference material with no inferred completion meaning.\n\n' + 'https://example.invalid/' + 'very-long-source-token-'.repeat(45),
  'review-custom.md': '# Custom observations\n\nSubstantive neutral prose; the generic name does not imply approval.',
};

const descriptors = [
  { name: objectiveName, format: 'markdown' as const, schema: 'mission.v1', bootstrap: true, current: { head_id:'11111111-1111-4111-8111-111111111111', revision: 5, current_url: `record:///${objectiveName}?card=${smokeCardId}`, accepted_version_url: `record:///${objectiveName}?card=${smokeCardId}&v=2`, state: 'open' as const, accepted_source_version: 2, draft_present: true } },
  { name: 'constraints.md', format: 'markdown' as const, schema: 'plain.v1', bootstrap: false, current: { head_id:'11111111-1111-4111-8111-111111111111', revision: 3, current_url: `record:///constraints.md?card=${smokeCardId}`, accepted_version_url: `record:///constraints.md?card=${smokeCardId}&v=2`, state: 'closed' as const, accepted_source_version: 2, draft_present: false } },
  { name: 'source-notes.md', format: 'markdown' as const, schema: 'plain.v1', bootstrap: false, current: { head_id:'11111111-1111-4111-8111-111111111111', revision: 4, current_url: `record:///source-notes.md?card=${smokeCardId}`, accepted_version_url: `record:///source-notes.md?card=${smokeCardId}&v=4`, state: 'closed' as const, accepted_source_version: 4, draft_present: false } },
  { name: 'review-custom.md', format: 'markdown' as const, schema: 'plain.v1', bootstrap: false, current: { head_id:'11111111-1111-4111-8111-111111111111', revision: 1, current_url: `record:///review-custom.md?card=${smokeCardId}`, accepted_version_url: `record:///review-custom.md?card=${smokeCardId}&v=1`, state: 'closed' as const, accepted_source_version: 1, draft_present: false } },
];

const card = {
  head_id:'11111111-1111-4111-8111-111111111111',
  id: smokeCardId,
  type: 'code',
  title: longCardTitle,
  lifecycle: {
    status: 'failed',
    result: { kind: 'workflow-result', terminal: 'FAILED', executor: { kind: 'agent', agent: 'executor' }, node_id: 'node-01', outcome: 'execution:failed', summary: 'The source refresh failed after retaining the last useful observation.', records: [{ name: 'constraints.md', url: `record:///constraints.md?card=${smokeCardId}&v=2`, version: 2 }] },
    error: 'Synthetic blocked source: upstream evidence could not be refreshed.',
    completed_at: now,
  },
  source: { mode: 'off', facts: null }, created_at: now, updated_at: now, allowedActions: [], version_seq: 9,
};

const railSessions = [
  { id: sessionId, agent_name: 'executor', session_scope: 'card', card_id: smokeCardId, started_at: now, status: 'active', activity: 'busy', compaction: null },
  ...Array.from({ length: 18 }, (_, index) => {
    const suffix = String(index + 1).padStart(2, '0');
    const agentName = `fixture-worker-${suffix}`;
    return { id: `agent:${agentName}:${smokeCardId}`, agent_name: agentName, session_scope: 'card', card_id: smokeCardId, started_at: now, status: 'inactive', activity: 'idle', compaction: null };
  }),
  { id: otherSessionId, agent_name: 'reviewer', session_scope: 'card', card_id: smokeCardId, started_at: now, status: 'active', activity: 'busy', compaction: null },
] as const;

function acceptedRecord(name: string, content: string, headRevision: number, documentVersion: number) {
  return parseOperatorResponse('cards.records.get', 200, {
    card_id: smokeCardId,
    record: {
      head_id:'11111111-1111-4111-8111-111111111111', name, revision: headRevision, current_url: `record:///${name}?card=${smokeCardId}`, accepted_version_url: `record:///${name}?card=${smokeCardId}&v=${documentVersion}`, state: 'closed',
      accepted: { source_version: documentVersion, source_entry_id: '55555555-5555-4555-8555-555555555555', committed_at: now, author: { kind: 'agent', agent: 'executor' }, card_version_seq: 8, card_history_version: 8, card_history_entry_id: '11111111-1111-4111-8111-111111111111', content, content_sha256: 'a'.repeat(64), size_bytes: content.length },
      baseline: null, draft: null, effective_content_source: 'accepted',
    },
  });
}

function objectiveRecord() {
  return parseOperatorResponse('cards.records.get', 200, {
    card_id: smokeCardId,
    record: {
      head_id:'11111111-1111-4111-8111-111111111111', name: objectiveName, revision: 5, current_url: `record:///${objectiveName}?card=${smokeCardId}`, accepted_version_url: `record:///${objectiveName}?card=${smokeCardId}&v=2`, state: 'open',
      accepted: { source_version: 2, source_entry_id: '66666666-6666-4666-8666-666666666666', committed_at: now, author: { kind: 'agent', agent: 'analyst' }, card_version_seq: 4, card_history_version: 4, card_history_entry_id: '11111111-1111-4111-8111-111111111111', content: 'Earlier accepted objective.', content_sha256: 'b'.repeat(64), size_bytes: 27 },
      baseline: null, draft: { version: 3, target_version: 3, opened_at: now, updated_at: now, content: objective, content_sha256: 'c'.repeat(64) },
      effective_content_source: 'draft',
    },
  });
}

function largeGraph() {
  const nodes = Array.from({ length: 42 }, (_, index) => {
    const ordinal = String(index + 1).padStart(2, '0');
    return { purpose: 'product', node_id: `node-${ordinal}`, output_record: null, initialize_records: [], record_prompts: [], child_creation_types: [], child_activation_types: [], readable_records: descriptors.map((record) => record.name), requirements: [], descendant_context: null, outcomes: [`continue-along-the-long-custom-cycle-${ordinal}`], execution: { kind: 'agent', agent_name: `custom-worker-${ordinal}`, session: { scope: 'card', identity_pattern: `agent:custom-worker-${ordinal}:<card-id>` }, prompt: { source: 'bundled-shared', declaration: { reference: 'executor', compactable: true }, process: { reference: 'execute', compactable: true }, correction: { reference: 'correct-execute-result', compactable: true } }, model: { route: 'executor', candidates: [{ provider: 'synthetic', model: 'synthetic-model' }], temperature: 0.2, max_tokens: 4096 }, skills: true, capabilities:{format_version:3,grants:[{tools:['read'],resources:[{kind:'workspace'},{kind:'record',scopes:['all'],patterns:['*']}]}]} } };
  });
  const edges = nodes.map((node, index) => ({ route_id: node.outcomes[0], test: null,
    source_node_id: node.node_id,
    outcome: node.outcomes[0], runtime_owned: false,
    condition: 'default', prompt: null,
    target: { kind: 'node', node_id: nodes[(index + 1) % nodes.length]!.node_id }, export_records: [], promotion: null,
  }));
  return {
    card_type: 'code', notification_recipient: 'executor', permitted_child_types: [],
    records: [...descriptors.map(({ current: _current, ...record }) => ({ ...record, initialization: null })), { name: graphLastMarker, format: 'markdown', schema: 'plain.v1', bootstrap: false, initialization: null }],
    entries: ['BACKLOG', 'CHANGED', 'BLOCKED', 'STOPPED'].map((entry) => ({ entry, node_id: nodes[0]!.node_id, prompt: null })), nodes, edges,
    terminals: [{ terminal: 'DONE' }, { terminal: 'BLOCKED' }, { terminal: 'FAILED' }],
  };
}

function cyclePresentation(): WorkflowPresentation {
  const graph = largeGraph();
  return parseOperatorResponse('workflows.presentation', 200, {
    card_type: graph.card_type,
    nodes: graph.nodes.map(({ purpose, node_id, execution, initialize_records, output_record }) => ({ purpose, node_id, execution: { kind: 'agent', agent_name: execution.agent_name }, initialize_records, output_record })),
    entries: graph.entries.map(({ entry, node_id }) => ({ entry, node_id })),
    edges: graph.edges.map(({ source_node_id, outcome, route_id, test, condition, target }) => ({ source_node_id, outcome, route_id, test, condition, target })),
    terminals: graph.terminals,
    records: graph.records.map(({ name, bootstrap, initialization }) => ({ name, bootstrap, initialization })),
  });
}

function transcriptEntries() {
  return Array.from({ length: 18 }, (_, index) => ({
    id: `77777777-7777-4777-8${String(index).padStart(3, '0')}-777777777777`,
    session_id: sessionId, role: 'assistant', kind: 'text',
    content: index === 17 ? transcriptLastMarker : `Real synthetic fixture transcript message ${index + 1}: ${'readable transcript body '.repeat(8)}`,
    context_policy: { kind: 'content', compactable: true },
    round_id: `r-assistant-${String(index + 1).padStart(32, '0')}`, message_index: index, block_index: 0, timestamp: now,
  }));
}

type Fixture = {
  requests: string[];
  recordReads: string[];
  recordOrder: string[];
  releaseHeldRefresh: () => void;
};

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((accept) => { resolve = accept; });
  return { promise, resolve };
}

async function json(route: Route, payload: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
}

type WorkflowSample = { graph: WorkflowPresentation; nodeId: string };

async function installClarityFixture(page: Page, sample?: WorkflowSample): Promise<Fixture> {
  const requests: string[] = [];
  const recordReads: string[] = [];
  const recordOrder: string[] = [];
  const heldRefresh = deferred();
  let constraintsReads = 0;
  const graph = sample?.graph ?? cyclePresentation();
  const nodeId = sample?.nodeId ?? 'node-01';
  const type = graph.card_type;

  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (request.method() !== 'GET') return route.fallback();
    requests.push(path);
    if (path === '/api/debug/graphs') return json(route, { error: 'InternalServerError', message: 'Internal server error' }, 500);

    if (path === '/api/state') return json(route, parseOperatorResponse('runtime.getState', 200, { projectId: 'project', runtime: { status: 'running', project_id: 'project', pid: 4242, started_at: now, current_card_id: smokeCardId, updated_at: now }, serverAvailability: smokeServerAvailability }));
    if (path === '/api/runtime/status') return json(route, parseOperatorResponse('runtime.status', 200, {
      runtime: 'running', currentCardId: smokeCardId, started_at: now, pid: 4242,
      actorRuntime: { pauseMode: 'running', cards: [{ cardId: smokeCardId, actorState: 'running', processState: { cardType: type, stateId: `node:${nodeId}`, kind: 'node', nodeId, executionOrdinal: 37 } }] },
      oversight: { agent_name: 'oversight', session_id: 'agent:oversight:global', enabled: true, eligible: true, eligibility_reason: null, state: 'waiting', remaining_wait_ms: 7_200_000, last_attempt: null, last_successful_at: null, service_epoch: now }, restart_server_available: false, serverAvailability: smokeServerAvailability,
    }));
    if (path === '/api/cards/project/children') return json(route, parseOperatorResponse('cards.children', 200, {
      parent: { id: 'project', type: 'project', title: 'Synthetic Project', status: 'running', permitted_child_types: [...new Set(['goal', 'code', type])] },
      children: [
        { id: smokeCardId, type, title: longCardTitle, status: sample ? 'running' : 'failed', permitted_child_types: [] },
        ...Array.from({ length: 24 }, (_, index) => ({
          id: `card-${String.fromCharCode(98 + index)}`,
          type: 'code',
          title: `Independent scrolling tree row ${String(index + 1).padStart(2, '0')}`,
          status: 'backlog',
          permitted_child_types: [],
        })),
      ],
    }));
    if (path === `/api/cards/${smokeCardId}`) return json(route, parseOperatorResponse('cards.get', 200, {
      card: sample ? { ...card, type, lifecycle: { status: 'running', result: null, error: null, completed_at: null } } : card,
    }));
    if (path === `/api/cards/${smokeCardId}/records`) {
      await json(route, parseOperatorResponse('cards.records.list', 200, { card_id: smokeCardId, records: descriptors }));
      recordOrder.push('descriptors:response');
      return;
    }
    if (path.startsWith(`/api/cards/${smokeCardId}/records/`)) {
      const name = decodeURIComponent(path.split('/').at(-1)!);
      recordReads.push(name);
      recordOrder.push(`content:request:${name}`);
      if (name === 'constraints.md') {
        constraintsReads += 1;
        if (constraintsReads > 1) {
          await heldRefresh.promise;
          return json(route, parseOperatorResponse('cards.records.get', 500, { error: 'InternalServerError', message: 'Internal server error' }), 500);
        }
      }
      if (name === objectiveName) return json(route, objectiveRecord());
      const current = descriptors.find(descriptor => descriptor.name === name)!.current;
      return json(route, acceptedRecord(name, contents[name]!, current.revision, current.accepted_source_version));
    }
    if (path === `/api/cards/${smokeCardId}/agent-sessions`) return json(route, parseOperatorResponse('agents.cardSessions', 200, { card_id: smokeCardId, sessions: railSessions }));
    if (path === sessionDetailPath(sessionId) || path === sessionDetailPath(otherSessionId)) {
      const session = railSessions.find(({ id }) => path === sessionDetailPath(id))!;
      return json(route, parseOperatorResponse('agents.detail', 200, {
        session,
        provider_wait: session.id === sessionId ? { purpose: 'primary', reason: 'overload', reevaluate_at: reevaluateAt,
          outage: { attempts: 5, elapsed_ms: 450000, last_failure: 'server_overloaded', eligible_at: reevaluateAt } } : null,
      }));
    }
    if (path === `${sessionDetailPath(sessionId)}/conversation` || path === `${sessionDetailPath(otherSessionId)}/conversation`) {
      const id = decodeURIComponent(path.split('/')[3]!);
      const entries = id === sessionId ? transcriptEntries() : [];
      const segmentId = '11111111-1111-4111-8111-111111111111';
      return json(route, parseOperatorResponse('agents.conversation', 200, { session_id: id, segment_id: segmentId, segment_version: 1, segment_context: null, entries, cursor: { segment_id: segmentId, segment_version: 1, message_id: entries.at(-1)?.id ?? null } }));
    }
    if (path === `/api/workflows/${type}/presentation`) return json(route, parseOperatorResponse('workflows.presentation', 200, graph));
    return route.fallback();
  });
  return { requests, recordReads, recordOrder, releaseHeldRefresh: heldRefresh.resolve };
}

async function setup(page: Page, sample?: WorkflowSample): Promise<{ base: Awaited<ReturnType<typeof installOperatorRestRoutes>>; fixture: Fixture }> {
  await page.addInitScript((value) => localStorage.setItem('saivage_api_token', value), token);
  await installOperatorWebSocketShim(page);
  const base = await installOperatorRestRoutes(page);
  const fixture = await installClarityFixture(page, sample);
  return { base, fixture };
}

async function openAfterSocket(page: Page, query = '') {
  const connected = deferred();
  await page.route(`**/api/cards/${smokeCardId}`, async route => {
    await connected.promise;
    await route.fallback();
  });
  try {
    await page.goto(`/cards/${smokeCardId}${query}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('strip-socket')).toHaveText('Connected');
  } finally {
    connected.resolve();
  }
}

function detailReads(fixture: Fixture): string[] {
  return fixture.requests.filter((path) => /^\/api\/agents\/[^/]+$/.test(path));
}

async function screenshot(page: Page, testInfo: TestInfo, name: string): Promise<string> {
  const path = testInfo.outputPath(name);
  await page.screenshot({ path, fullPage: false });
  return path;
}

async function openDetailsByKeyboard(page: Page, summary: ReturnType<Page['locator']>): Promise<void> {
  await summary.focus();
  await expect(summary).toBeFocused();
  await page.keyboard.press('Enter');
}

const literal = `quoted "case"  ${'segment-'.repeat(16)}`;

function actionSample(): WorkflowSample {
  const graph = cyclePresentation();
  const nodeId = graph.nodes[0].node_id;
  graph.nodes[0].execution = { kind: 'action', action: 'shell.run', contract_version: 1, provider: { kind: 'builtin', name: 'shell' } };
  const edge = { ...graph.edges[0], outcome: 'passed' };
  graph.edges.splice(0, 1,
    { ...edge, route_id: 'passed:case:note', test: { field: 'message', op: 'eq', value: literal } },
    { ...edge, route_id: 'passed:case:zero', test: { field: 'exit_code', op: 'eq', value: 0 } },
    { ...edge, route_id: 'passed:otherwise', target: { kind: 'terminal', terminal: 'BLOCKED' } },
  );
  return { graph, nodeId };
}

async function tabTo(page: Page, target: Locator) {
  for (let i = 0; i < 80; i++) {
    await page.keyboard.press('Tab');
    if (await target.evaluate(element => element === document.activeElement)) break;
  }
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport();
  expect(await target.evaluate(element => element.matches(':focus-visible') && parseFloat(getComputedStyle(element).outlineWidth) > 0)).toBe(true);
}

async function pageDownHeader(page: Page, header: Locator) {
  await header.focus();
  const progress = await header.evaluateHandle(async element => {
    element.scrollTop = 0;
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const state = { settled: false };
    function onEnd() {
      if (element.scrollTop <= 0) return;
      state.settled = true;
      element.removeEventListener('scrollend', onEnd);
    }
    element.addEventListener('scrollend', onEnd);
    return state;
  });
  try {
    await page.keyboard.press('PageDown');
    await expect.poll(() => progress.evaluate(state => state.settled)).toBe(true);
    expect(await header.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  } finally {
    await progress.dispose();
  }
}

async function positionInHeader(target: Locator, align: 'center' | 'start' | 'end' = 'center') {
  await target.evaluate((element, align) => {
    const header = element.closest<HTMLElement>('.card-flow-header')!;
    const box = element.getBoundingClientRect();
    const offset = align === 'start' ? -2 : align === 'end' ? box.height - header.clientHeight + 2 : (box.height - header.clientHeight) / 2;
    header.scrollTop += box.top - header.getBoundingClientRect().top - header.clientTop + offset;
  }, align);
  await expect(target).toBeInViewport();
}

async function inspectRow(row: Locator, page: Page, info: TestInfo, name: string) {
  await positionInHeader(row);
  const metrics = await row.evaluate(element => {
    const header = element.closest<HTMLElement>('.card-flow-header')!;
    const center = header.closest<HTMLElement>('.cockpit-center')!;
    const body = center.querySelector<HTMLElement>('[data-testid="facet-overview"]')!;
    const facts = element.querySelector<HTMLElement>('.route-facts')!;
    const target = element.querySelector<HTMLElement>('.route-target')!;
    const rect = (item: Element) => {
      const { top, bottom, left, right, width, height } = item.getBoundingClientRect();
      return { top, bottom, left, right, width, height, overflow: item.scrollWidth - item.clientWidth };
    };
    return {
      center: rect(center), header: rect(header), body: rect(body), row: rect(element),
      facts: rect(facts), target: rect(target), lines: facts.offsetHeight / parseFloat(getComputedStyle(facts).lineHeight),
      scrollTop: header.scrollTop, headerClient: header.clientHeight, bodyScroll: body.scrollHeight - body.clientHeight,
      viewport: [innerWidth, innerHeight], font: getComputedStyle(facts).fontSize,
    };
  });
  const { center, header, body, facts, target } = metrics;
  expect(metrics.scrollTop).toBeGreaterThan(0);
  expect(header.height).toBeLessThanOrEqual(center.height * 0.32 + 2);
  expect(header.bottom).toBeLessThanOrEqual(body.top + 1);
  expect(header.left).toBeGreaterThanOrEqual(center.left - 1);
  expect(header.right).toBeLessThanOrEqual(center.right + 1);
  expect(body.height).toBeGreaterThan(160);
  expect(metrics.bodyScroll).toBeGreaterThan(0);
  for (const box of [center, header, metrics.row, facts, target]) expect(box.overflow).toBeLessThanOrEqual(1);
  expect(facts.right <= target.left || facts.bottom <= target.top).toBe(true);
  expect(metrics.row.left).toBeGreaterThanOrEqual(header.left);
  expect(metrics.row.right).toBeLessThanOrEqual(header.right);
  if (metrics.row.height <= metrics.headerClient - 2) {
    await expect(row).toBeInViewport({ ratio: 1 });
  } else {
    for (const edge of ['start', 'end'] as const) {
      await positionInHeader(row, edge);
      const bounds = await row.evaluate(element => {
        const head = element.closest<HTMLElement>('.card-flow-header')!;
        const top = head.getBoundingClientRect().top + head.clientTop;
        const box = element.getBoundingClientRect();
        return { start: box.top - top, end: top + head.clientHeight - box.bottom, scrollTop: head.scrollTop };
      });
      expect(bounds[edge]).toBeGreaterThanOrEqual(0);
      expect(bounds[edge]).toBeLessThanOrEqual(3);
      console.log('Workflow row edge', await screenshot(page, info, `${name}-${edge}.png`), JSON.stringify(bounds));
    }
    await positionInHeader(row);
  }
  const path = await screenshot(page, info, `${name}.png`);
  console.log('Workflow row', path, JSON.stringify(metrics));
  return metrics;
}

for (const scenario of [
  { type: 'code', nodeId: 'green', width: 1920, height: 1080 },
  { type: 'goal', nodeId: 'review', width: 900, height: 700 },
  { type: 'goal', nodeId: 'manage', width: 900, height: 720 },
  { type: 'action', nodeId: 'node-01', width: 900, height: 700 },
  { type: 'action', nodeId: 'node-01', width: 1920, height: 1080 },
] as const) {
  const { type, nodeId, width, height } = scenario;
  const zoom = type === 'action' && width === 1920;
  const name = `workflow-${type}-${width}x${height}${zoom ? '-text150' : ''}`;
  test(`${name}: read configured routes in the keyboard scrollport`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    expect(DEFAULT_SYSTEM_TEMPLATE).toBe('lean');
    const sample = type === 'action' ? actionSample() : {
      graph: projectWorkflowPresentation((type === 'code' ? compileProjectWorkflows(TYPED_CONFIG, { defaultPromptRoot: typedPromptRoot }) : compileProjectWorkflows(DEFAULT_SAIVAGE_CONFIG)).cardTypes.get(type)!),
      nodeId,
    };
    const { fixture, base } = await setup(page, sample);
    await openAfterSocket(page);
    const overview = page.getByTestId('facet-overview');
    await expect(overview.getByText('Parent and related work')).toBeAttached();
    const header = page.locator('.card-flow-header');
    const summary = header.locator('summary');
    const technical = page.getByTestId('card-flow-technical');
    const map = header.locator('.flow-graph-details');
    const node = map.locator(`[data-node-id="${nodeId}"]`);
    const marker = node.locator('h4 .observed-node');
    await expect(marker).toBeAttached();
    await expect(map).toBeHidden();
    const initialUrl = page.url();
    await tabTo(page, header);
    await tabTo(page, summary);
    await page.keyboard.press('Enter');
    await expect(map.getByRole('heading', { name: `Configured workflow (${sample.graph.card_type})`, exact: true })).toBeVisible();
    if (zoom) {
      await header.evaluate(root => {
        const sizes = Array.from(root.querySelectorAll<HTMLElement>('*'), item => [item, parseFloat(getComputedStyle(item).fontSize)] as const);
        for (const [item, size] of sizes) item.style.fontSize = `${size * 1.5}px`;
      });
    }
    await expect(map.locator('.observed-node')).toHaveCount(1);
    await expect(marker).toHaveText('Observed node');
    await expect(map.locator('h4 .mono')).toHaveText(sample.graph.nodes.map(item => item.node_id));
    const items = node.getByRole('listitem');
    const outgoing = sample.graph.edges.filter(edge => edge.source_node_id === nodeId);
    await expect(items.locator('.route-facts strong')).toHaveText(outgoing.map(edge => edge.outcome));
    await pageDownHeader(page, header);
    await positionInHeader(marker);
    await expect(marker).toBeInViewport({ ratio: 1 });
    await screenshot(page, info, `${name}-heading.png`);
    if (type === 'code') {
      const loop = items.filter({ hasText: 'still_red' });
      await expect(loop.locator('.route-target')).toHaveText('to node green (same node)');
      await inspectRow(loop, page, info, `${name}-loop`);
      const back = map.locator('[data-node-id="refactor"] li').filter({ hasText: 'regressed' });
      await expect(back.locator('.route-target')).toHaveText('to node green');
      await inspectRow(back, page, info, `${name}-return`);
    } else if (nodeId === 'manage') {
      await inspectRow(items.filter({ hasText: 'ready_for_review' }), page, info, `${name}-review`);
    } else if (type === 'goal') {
      const approved = items.filter({ has: page.getByText('approved', { exact: true }) });
      await expect(approved.locator('.route-facts')).toHaveText([
        'approved · default', 'approved · route approved:pending-notifications · pending_notifications',
      ]);
      await expect(approved.locator('.route-target')).toHaveText(['to terminal DONE', 'to node manage']);
      await inspectRow(approved.first(), page, info, `${name}-approved`);
      await inspectRow(approved.last(), page, info, `${name}-pending`);
    } else {
      await expect(node.locator('.node-identity')).toContainText('Action shell.run · contract 1 · provider builtin shell');
      await expect(items.locator('.route-target')).toHaveText(['to node node-02', 'to node node-02', 'to terminal BLOCKED']);
      expect(await items.first().locator('.route-facts').textContent()).toBe(`passed · route passed:case:note · default · when message eq ${JSON.stringify(literal)}`);
      const metrics = await inspectRow(items.first(), page, info, `${name}-predicate`);
      expect(metrics.lines).toBeGreaterThan(1.5);
      if (zoom) expect(parseFloat(metrics.font)).toBeGreaterThanOrEqual(19);
    }
    await header.evaluate(element => { element.scrollTop = element.scrollHeight; });
    const records = map.locator('.flow-labels').last().locator('li');
    await expect(records).toHaveText(sample.graph.records.map(record => record.name + (record.bootstrap ? ' (bootstrap)' : '')));
    if (type === 'goal') await expect(records.filter({ hasText: /^review\.md$/ })).toHaveCount(1);
    await expect(records.last()).toBeInViewport({ ratio: 1 });
    const end = await header.evaluate(element => element.scrollTop);
    await overview.evaluate(element => { element.scrollTop = element.scrollHeight; });
    expect(await overview.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    expect(await header.evaluate(element => element.scrollTop)).toBe(end);
    await summary.focus();
    await page.keyboard.press('Space');
    await expect(technical).not.toHaveAttribute('open', '');
    await expect(map).toBeHidden();
    expect(page.url()).toBe(initialUrl);
    expect(fixture.requests.filter(path => path.startsWith('/api/workflows/'))).toEqual([`/api/workflows/${sample.graph.card_type}/presentation`]);
    expect(fixture.requests).not.toContain('/api/debug/graphs');
    expect(detailReads(fixture)).toEqual([]);
    expect(base.unknown).toEqual([]);
  });
}

test('a keyboard retry replaces a mismatched presentation without leaving the inspected card', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 });
  await setup(page);
  await page.route('**/api/workflows/code/presentation', route => json(route, parseOperatorResponse(
    'workflows.presentation', 200, { ...cyclePresentation(), card_type: 'goal' },
  )), { times: 1 });
  await openAfterSocket(page);
  const header = page.locator('.card-flow-header');
  await openDetailsByKeyboard(page, header.locator('summary'));
  const retry = header.getByRole('button', { name: 'Retry', exact: true });
  await expect(retry).toBeVisible();
  await expect(header.locator('.flow-graph-details')).toHaveCount(0);
  await tabTo(page, retry);
  await page.keyboard.press('Enter');
  await expect(header.locator('[data-node-id="node-01"] h4 .observed-node')).toHaveText('Observed node');
  await expect(page).toHaveURL(url => url.pathname === `/cards/${smokeCardId}`);
});

test('a reconnect replaces shared constructor routes and assignments in the open Conversations facet', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const graph = cyclePresentation();
  graph.card_type = 'constructor';
  const nodeId = graph.nodes[0].node_id;
  graph.nodes[0].execution = { kind: 'agent', agent_name: 'executor' };
  const initialOutcome = graph.edges[0].outcome;
  const { fixture, base } = await setup(page, { graph, nodeId });
  const path = '/api/workflows/constructor/presentation';
  const workflowReads = () => fixture.requests.filter(request => request.startsWith('/api/workflows/'));
  await openAfterSocket(page, '?facet=conversations');
  const header = page.locator('.card-flow-header');
  const selected = page.locator('.cockpit-tree-scroll .node-select[aria-current="true"]');
  const selectionLabel = `${longCardTitle}, Path 1, constructor`;
  await expect(header.locator('.flow-kind')).toHaveText('constructor');
  await expect(selected.locator('.node-kind')).toHaveText('constructor');
  await expect(selected).toHaveAttribute('title', selectionLabel);
  await expect(selected).toHaveAccessibleName(selectionLabel);
  await openDetailsByKeyboard(page, header.locator('summary'));
  const outcomes = header.getByTestId('card-flow-outcomes');
  const position = header.getByTestId('card-flow-position');
  const rail = page.getByRole('complementary', { name: 'Card participants' });
  const assignment = (agent: string) => rail.locator('.rail-group')
    .filter({ has: page.getByRole('heading', { name: agent, exact: true }) }).locator('.rail-node-label');
  await expect(outcomes.locator('.route-facts strong')).toHaveText(initialOutcome);
  await expect(position).toContainText("executor's step");
  await expect(assignment('executor')).toHaveText(`Configured node/role: ${nodeId}`);
  await expect(assignment('reviewer')).toHaveCount(0);
  expect(workflowReads()).toEqual([path]);
  const initialUrl = page.url();

  graph.nodes[0].execution = { kind: 'agent', agent_name: 'reviewer' };
  graph.edges[0] = { ...graph.edges[0], outcome: 'approved', route_id: 'approved', target: { kind: 'terminal', terminal: 'DONE' } };
  const release = deferred();
  let replacementReads = 0;
  await page.route(`**${path}`, async route => {
    replacementReads++;
    await release.promise;
    await route.fallback();
  });
  try {
    const sockets = await page.evaluate(() => {
      const fixture = window.__saivageWsFixture!;
      const count = fixture.sockets.length;
      fixture.closeAll();
      return count;
    });
    await expect.poll(() => page.evaluate(() => window.__saivageWsFixture!.sockets.length)).toBe(sockets + 1);
    await expect(page.getByTestId('strip-socket')).toHaveText('Connected');
    await expect.poll(() => replacementReads).toBe(1);
    for (const view of [header, rail]) await expect(view.getByText('Loading configured workflow')).toBeVisible();
    await expect(outcomes).toHaveCount(0);
    await expect(header.locator('.flow-graph-details, .observed-node')).toHaveCount(0);
    await expect(position).not.toContainText("executor's step");
    await expect(rail.locator('.rail-node-label')).toHaveCount(0);
    await expect(rail.getByText(sessionId, { exact: true })).toBeVisible();
    await expect(rail.getByText(otherSessionId, { exact: true })).toBeVisible();
  } finally {
    release.resolve();
  }
  await expect(outcomes.locator('.route-facts strong')).toHaveText('approved');
  await expect(outcomes.locator('.route-target')).toHaveText('to terminal DONE');
  await expect(position).toContainText("reviewer's step");
  await expect(assignment('reviewer')).toHaveText(`Configured node/role: ${nodeId}`);
  await expect(assignment('executor')).toHaveCount(0);
  await expect(header.getByTestId('card-flow-technical')).toHaveAttribute('open', '');
  expect(page.url()).toBe(initialUrl);
  expect(replacementReads).toBe(1);
  expect(workflowReads()).toEqual([path, path]);
  expect(fixture.requests).not.toContain('/api/debug/graphs');
  expect(base.unknown).toEqual([]);
});

test('work-first Overview uses custom current sources without request fan-out at desktop size', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { base, fixture } = await setup(page);
  await page.goto(`/cards/${smokeCardId}`);

  const overview = page.getByTestId('facet-overview');
  const firstSection = overview.locator(':scope > section:first-child');
  await expect(firstSection.getByRole('heading', { name: 'Objective', exact: true })).toBeVisible();
  const sourceAfterResults = overview.locator(':scope > [data-testid="overview-results-records"] + [data-testid="overview-source"]');
  await expect(sourceAfterResults.getByRole('heading', { name: 'Source ownership', exact: true })).toBeVisible();
  await expect(sourceAfterResults).toContainText('Agent-managed Git (native mode off)');
  await expect(overview.getByText(/^Source correction required/)).toHaveCount(0);
  const objectivePreview = firstSection.locator(`[data-record-name="${objectiveName}"]`);
  await expect(objectivePreview).toContainText(`From ${objectiveName}`);
  await expect(objectivePreview.getByTestId('record-source-state')).toHaveText('Draft for v3');
  await expect(objectivePreview.getByTestId('record-excerpt')).toContainText('Make the operator overview');
  const participants = overview.getByTestId('overview-participants');
  await expect(participants.locator('[data-liveness="active-busy"]')).toHaveText(['Active session', 'Active session']);
  const executorRow = participants.getByRole('listitem').filter({ has: page.getByRole('link', { name: 'Open executor session status and conversation' }) });
  const rawPair = executorRow.getByText('active · busy', { exact: true });
  await expect(rawPair).toBeHidden();
  await openDetailsByKeyboard(page, executorRow.getByText('Session details', { exact: true }));
  await expect(rawPair).toBeVisible();
  await openDetailsByKeyboard(page, executorRow.getByText('Session details', { exact: true }));
  await expect(overview.getByTestId('overview-result-line')).toContainText('The source refresh failed');
  await expect(overview.getByText('Synthetic blocked source: upstream evidence could not be refreshed.')).toBeVisible();
  await expect(overview.getByTestId('overview-records').locator('article > h4')).toHaveText([...extraNames]);
  await expect(overview.getByText('Synthetic Project', { exact: true }).last()).toBeVisible();
  await expect(page.getByTestId('card-flow-outcomes').getByText('continue-along-the-long-custom-cycle-01', { exact: false })).toBeHidden();

  await openDetailsByKeyboard(page, objectivePreview.locator('summary', { hasText: 'Full content' }));
  await expect(objectivePreview.getByText(longTailMarker)).toBeVisible();
  const recordDetails = objectivePreview.locator('summary', { hasText: 'Record details' });
  await openDetailsByKeyboard(page, recordDetails);
  await expect(objectivePreview).toContainText('Head revision5');
  await expect(objectivePreview).toContainText('Accepted document version2');
  await openDetailsByKeyboard(page, recordDetails);
  await openDetailsByKeyboard(page, objectivePreview.locator('summary', { hasText: 'Full content' }));

  await expect.poll(() => fixture.recordReads).toEqual([objectiveName, ...extraNames]);
  const descriptorIndex = fixture.requests.indexOf(`/api/cards/${smokeCardId}/records`);
  const firstContentIndex = fixture.requests.findIndex((path) => path.startsWith(`/api/cards/${smokeCardId}/records/`));
  expect(descriptorIndex).toBeGreaterThanOrEqual(0);
  expect(firstContentIndex).toBeGreaterThan(descriptorIndex);
  expect(fixture.recordOrder[0]).toBe('descriptors:response');
  expect(fixture.recordOrder.slice(1, 5)).toEqual([
    `content:request:${objectiveName}`,
    ...extraNames.map((name) => `content:request:${name}`),
  ]);
  expect(fixture.requests.some((path) => path.includes('/history') || path.includes('/diff'))).toBe(false);
  expect(fixture.requests).not.toContain(`/api/agents/${encodeURIComponent(sessionId)}/conversation`);
  expect(detailReads(fixture)).toEqual([]);
  expect(base.counts.get('GET /api/agents') ?? 0).toBe(0);

  await page.evaluate(({ cardId }) => window.__saivageWsFixture?.emit({ t: 'invalidate', resource: 'cards', scope: 'record', card_id: cardId, record_name: 'constraints.md' }), { cardId: smokeCardId });
  const constraints = overview.locator('[data-record-name="constraints.md"]');
  await expect(constraints).toContainText('Last loaded · stale');
  await expect(constraints).toContainText('These are neutral source constraints');
  fixture.releaseHeldRefresh();
  await expect(constraints).toContainText('Internal server error');
  await expect(objectivePreview).toContainText('Make the operator overview');

  await overview.evaluate((element) => { element.scrollTop = 0; });
  await screenshot(page, testInfo, 'cockpit-overview-collapsed-1440x900.png');
  const recordsLink = overview.getByRole('link', { name: 'Records & History', exact: true });
  await recordsLink.click();
  await expect(page).toHaveURL(new RegExp(`facet=records`));
  await expect(page.getByTestId('facet-records')).toBeVisible();
  await screenshot(page, testInfo, 'cockpit-records-collapsed-header-1440x900.png');
  const query = new URL(page.url()).searchParams;
  expect([...query.keys()]).toEqual(['facet']);
  expect(query.get('facet')).toBe('records');
  expect(base.unknown).toEqual([]);
});

test('constrained shared Cockpit keeps exact conversation context and independent scrolling', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 900, height: 700 });
  const { base, fixture } = await setup(page);
  await page.goto(`/cards/${smokeCardId}`);
  await expect(page.getByTestId('facet-overview').getByText('Parent and related work')).toBeAttached();

  await screenshot(page, testInfo, 'cockpit-overview-collapsed-900x700.png');
  await page.getByTestId('cockpit-facet-nav').getByRole('link', { name: 'Records & History', exact: true }).click();
  await expect(page.getByTestId('facet-records')).toBeVisible();
  await screenshot(page, testInfo, 'cockpit-records-collapsed-header-900x700.png');
  await page.getByTestId('cockpit-facet-nav').getByRole('link', { name: 'Overview', exact: true }).click();
  await expect(page.getByTestId('facet-overview')).toBeVisible();

  const cockpitCenter = page.locator('.cockpit-center');
  const header = cockpitCenter.locator('.card-flow-header');
  const technicalSummary = header.locator('summary', { hasText: 'Workflow & technical details' });
  await openDetailsByKeyboard(page, technicalSummary);
  await expect(header.getByTestId('card-flow-outcomes').getByText('continue-along-the-long-custom-cycle-01', { exact: false })).toBeVisible();
  const topology = header.locator('.flow-graph-details');
  await expect(topology.locator('.flow-node')).toHaveCount(42);
  await expect(topology.locator('[data-node-id="node-01"] .node-entries')).toHaveText('Entries: BACKLOG, CHANGED, BLOCKED, STOPPED');
  const last = topology.locator('[data-node-id="node-42"]');
  await expect(last.locator('.node-identity')).toContainText('Agent custom-worker-42');
  await expect(last.locator('.route-facts')).toHaveText('continue-along-the-long-custom-cycle-42 · default');
  await expect(last.locator('.route-target')).toHaveText('to node node-01');
  await expect(topology.locator('.flow-labels').first().getByRole('listitem')).toHaveText(['DONE', 'BLOCKED', 'FAILED']);
  await expect(topology).toContainText(`${objectiveName} (bootstrap)`);

  const cockpitMetrics = await page.evaluate(() => {
    const center = document.querySelector<HTMLElement>('.cockpit-center')!;
    const head = center.querySelector<HTMLElement>('.card-flow-header')!;
    const body = center.querySelector<HTMLElement>('[data-testid="facet-overview"]')!;
    const rect = (element: HTMLElement) => { const value = element.getBoundingClientRect(); return { top: value.top, bottom: value.bottom, left: value.left, right: value.right, width: value.width, height: value.height }; };
    return { viewport: { width: innerWidth, height: innerHeight }, center: rect(center), header: rect(head), body: rect(body), centerClient: center.clientHeight, centerScroll: center.scrollHeight, headerClient: head.clientHeight, headerScroll: head.scrollHeight, bodyClient: body.clientHeight, bodyScroll: body.scrollHeight };
  });
  expect(cockpitMetrics.header.height).toBeLessThanOrEqual(cockpitMetrics.center.height * 0.32 + 2);
  expect(cockpitMetrics.headerScroll).toBeGreaterThan(cockpitMetrics.headerClient);
  expect(cockpitMetrics.body.height).toBeGreaterThanOrEqual(200);
  expect(cockpitMetrics.bodyScroll).toBeGreaterThan(cockpitMetrics.bodyClient);
  expect(cockpitMetrics.centerScroll).toBeLessThanOrEqual(cockpitMetrics.centerClient + 1);
  expect(cockpitMetrics.center.top).toBeGreaterThanOrEqual(0);
  expect(cockpitMetrics.header.left).toBeGreaterThanOrEqual(0);
  expect(cockpitMetrics.center.bottom).toBeLessThanOrEqual(cockpitMetrics.viewport.height + 1);
  expect(cockpitMetrics.header.right).toBeLessThanOrEqual(cockpitMetrics.viewport.width + 1);

  await pageDownHeader(page, header);
  await header.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await expect(header.getByText(graphLastMarker)).toBeVisible();
  const overview = page.getByTestId('facet-overview');
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await header.evaluate((element) => { element.scrollTop = 137; });
  const settledHeaderScroll = await header.evaluate((element) => element.scrollTop);
  await overview.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await expect(overview.getByText('Parent and related work')).toBeVisible();
  expect(await header.evaluate((element) => element.scrollTop)).toBe(settledHeaderScroll);
  await header.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await expect(header.getByText(graphLastMarker)).toBeInViewport({ ratio: 1 });
  await screenshot(page, testInfo, 'cockpit-overview-expanded-900x700.png');

  const openSession = overview.getByRole('link', { name: 'Open executor session status and conversation', exact: true });
  await expect(openSession).toBeVisible();
  expect(detailReads(fixture)).toEqual([]);
  await openSession.click();
  await expect(page).toHaveURL((url) => decodeURIComponent(url.pathname) === `/agents/${sessionId}`);
  const session = page.getByTestId('route-cockpit');
  await expect(page.getByLabel('Analyst chat composer')).toBeVisible();
  await expect(session.getByTestId('card-flow-title')).toHaveText(longCardTitle);
  await expect(session.getByTestId('cockpit-facet-nav')).toContainText('Records & History');
  const conversationsTab = session.getByTestId('cockpit-facet-nav').getByRole('link', { name: 'Conversations', exact: true });
  await expect(conversationsTab).toHaveClass(/active/);
  await conversationsTab.focus();
  await expect(conversationsTab).toBeFocused();
  const participantRail = session.getByRole('complementary', { name: 'Card participants' });
  const selectedParticipant = participantRail.getByRole('button', { name: /Active session/ }).filter({ hasText: sessionId });
  await expect(selectedParticipant).toHaveAttribute('aria-pressed', 'true');
  await expect(selectedParticipant.getByText('active · busy', { exact: true })).toBeVisible();
  await expect(selectedParticipant.getByText('View status and conversation', { exact: true })).toBeVisible();
  await selectedParticipant.focus();
  await expect(selectedParticipant).toBeFocused();
  const reader = session.getByRole('region', { name: 'Focused conversation reader' });
  const wait = reader.getByTestId('provider-wait');
  await expect(wait).toContainText('Waiting for provider');
  await expect(wait).toContainText(`Source session ${sessionId} · ${smokeCardId}`);
  await expect(wait).toContainText('Ordinary request · Provider overloaded');
  await expect(wait).toContainText('Consecutive failed attempts: 5');
  await expect(wait).toContainText('Latest failure: Provider overloaded');
  await expect(wait).toContainText(`Outage eligibility check: ${reevaluateAt}`);
  await expect(wait).toContainText(`Scheduled reevaluation: ${reevaluateAt}`);
  await expect(participantRail.getByTestId('provider-wait')).toHaveCount(0);
  expect(detailReads(fixture)).toEqual([sessionDetailPath(sessionId), sessionDetailPath(sessionId)]);
  const firstTranscriptMessage = session.getByText(/^Real synthetic fixture transcript message 1:/);
  await expect(firstTranscriptMessage).toBeAttached();
  const sessionHeader = session.locator('.card-flow-header');
  await openDetailsByKeyboard(page, sessionHeader.locator('summary', { hasText: 'Workflow & technical details' }));
  const rounds = session.locator('.conv-rounds');
  const sessionMetrics = await page.evaluate(() => {
    const route = document.querySelector<HTMLElement>('[data-testid="route-cockpit"]')!;
    const head = route.querySelector<HTMLElement>('.card-flow-header')!;
    const transcript = route.querySelector<HTMLElement>('.conv-rounds')!;
    const rect = (element: HTMLElement) => { const value = element.getBoundingClientRect(); return { top: value.top, bottom: value.bottom, left: value.left, right: value.right, width: value.width, height: value.height }; };
    return { viewport: { width: innerWidth, height: innerHeight }, route: rect(route), header: rect(head), transcript: rect(transcript), routeClient: route.clientHeight, routeScroll: route.scrollHeight, headerClient: head.clientHeight, headerScroll: head.scrollHeight, transcriptClient: transcript.clientHeight, transcriptScroll: transcript.scrollHeight };
  });
  expect(sessionMetrics.header.height).toBeLessThanOrEqual(sessionMetrics.route.height * 0.21 + 2);
  expect(sessionMetrics.headerScroll).toBeGreaterThan(sessionMetrics.headerClient);
  expect(sessionMetrics.transcript.height).toBeGreaterThanOrEqual(160);
  expect(sessionMetrics.transcriptScroll).toBeGreaterThan(sessionMetrics.transcriptClient);
  expect(sessionMetrics.routeScroll).toBeLessThanOrEqual(sessionMetrics.routeClient + 1);
  expect(sessionMetrics.route.top).toBeGreaterThanOrEqual(0);
  expect(sessionMetrics.header.left).toBeGreaterThanOrEqual(0);
  expect(sessionMetrics.route.bottom).toBeLessThanOrEqual(sessionMetrics.viewport.height + 1);
  expect(sessionMetrics.transcript.right).toBeLessThanOrEqual(sessionMetrics.viewport.width + 1);

  const treeScroll = session.locator('.cockpit-tree-scroll');
  const independentScrollMetrics = await Promise.all([
    treeScroll.evaluate((element) => ({ client: element.clientHeight, scroll: element.scrollHeight })),
    participantRail.evaluate((element) => ({ client: element.clientHeight, scroll: element.scrollHeight })),
    rounds.evaluate((element) => ({ client: element.clientHeight, scroll: element.scrollHeight })),
  ]);
  for (const metrics of independentScrollMetrics) expect(metrics.scroll).toBeGreaterThan(metrics.client);
  await treeScroll.evaluate((element) => { element.scrollTop = 0; });
  await participantRail.evaluate((element) => { element.scrollTop = 0; });
  await rounds.evaluate((element) => { element.scrollTop = 0; });
  await treeScroll.evaluate((element) => { element.scrollTop = 120; });
  const treePosition = await treeScroll.evaluate((element) => element.scrollTop);
  expect(treePosition).toBeGreaterThan(0);
  expect(await participantRail.evaluate((element) => element.scrollTop)).toBe(0);
  expect(await rounds.evaluate((element) => element.scrollTop)).toBe(0);
  await participantRail.evaluate((element) => { element.scrollTop = 120; });
  const railPosition = await participantRail.evaluate((element) => element.scrollTop);
  expect(railPosition).toBeGreaterThan(0);
  expect(await treeScroll.evaluate((element) => element.scrollTop)).toBe(treePosition);
  expect(await rounds.evaluate((element) => element.scrollTop)).toBe(0);
  await rounds.evaluate((element) => { element.scrollTop = 120; });
  expect(await rounds.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  expect(await treeScroll.evaluate((element) => element.scrollTop)).toBe(treePosition);
  expect(await participantRail.evaluate((element) => element.scrollTop)).toBe(railPosition);

  const analystComposer = page.getByLabel('Analyst chat composer');
  await analystComposer.focus();
  await expect(analystComposer).toBeFocused();

  await pageDownHeader(page, sessionHeader);
  await sessionHeader.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await expect(sessionHeader.getByText(graphLastMarker)).toBeVisible();
  await rounds.evaluate((element) => { element.scrollTop = 0; });
  await expect(firstTranscriptMessage).toBeVisible();
  await rounds.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await expect(session.getByText(transcriptLastMarker)).toBeVisible();
  await expect(sessionHeader.getByText(graphLastMarker)).toBeInViewport({ ratio: 1 });
  await screenshot(page, testInfo, 'cockpit-conversation-expanded-900x700.png');

  const otherParticipant = participantRail.getByRole('button', { name: /View status and conversation/ }).filter({ hasText: otherSessionId });
  const otherCue = otherParticipant.getByText('View status and conversation', { exact: true });
  await otherCue.scrollIntoViewIfNeeded();
  await expect(otherCue).toBeInViewport({ ratio: 1 });
  await expect(otherParticipant.getByText('Active session', { exact: true })).toBeVisible();
  await expect(otherParticipant.getByText('active · busy', { exact: true })).toBeVisible();
  await expect(otherParticipant).toHaveAttribute('aria-pressed', 'false');
  await otherParticipant.focus();
  await expect(otherParticipant).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL((url) => decodeURIComponent(url.pathname) === `/agents/${otherSessionId}`);
  await expect(otherParticipant).toHaveAttribute('aria-pressed', 'true');
  await expect(selectedParticipant).toHaveAttribute('aria-pressed', 'false');
  await expect(reader.locator('.conv-header')).toHaveText('reviewer');
  await expect(reader.getByTestId('activation-index')).toContainText(`Session ${otherSessionId} · segment 1`);
  await expect(wait).toHaveCount(0);
  const detailPaths = [sessionDetailPath(sessionId), sessionDetailPath(otherSessionId)];
  expect(detailReads(fixture)).toEqual(detailPaths.flatMap((path) => [path, path]));

  expect(base.unknown).toEqual([]);
  expect(base.counts.get('GET /api/debug/graphs') ?? 0).toBe(0);
  expect(fixture.requests).not.toContain('/api/debug/graphs');
});
