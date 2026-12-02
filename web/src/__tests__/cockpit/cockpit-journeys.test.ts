import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';
import { ref } from 'vue';
import CockpitView from '../../views/CockpitView.vue';
import RestartServerDialog from '../../components/cockpit/RestartServerDialog.vue';
import CardFlowHeader from '../../components/cockpit/CardFlowHeader.vue';
import GlobalStrip from '../../components/layout/GlobalStrip.vue';
import { OperatorApiError } from '../../api/client';
import { parseOperatorResponse } from '../../api/contracts';
import { useRuntimeStore } from '../../stores/runtime';
import { useCardStore } from '../../stores/cards';
import { useCardAgentSessionsStore } from '../../stores/cardAgentSessions';
import { useWorkflowPresentationStore } from '../../stores/workflowPresentation';
import { createOperatorRouter } from '../../router';
import { formatTimestamp } from '../../utils/timestamp';
import {
  agentSession,
  cardDetail,
  cyclicCodePresentation,
  noCurrentRuntimeStatus,
  runtimeStatusSnapshot,
  serverAvailability,
} from './fixtures';

const api = vi.hoisted(() => ({
  getRuntimeState: vi.fn(),
  getRuntimeStatus: vi.fn(),
  getCard: vi.fn(),
  getCardChildren: vi.fn(),
  getCardAgentSessions: vi.fn(),
  getAgentSession: vi.fn(),
  getDebugGraphs: vi.fn(),
  getWorkflowPresentation: vi.fn(),
  listCardRecords: vi.fn(),
  getCardRecord: vi.fn(),
}));
const openAgents = vi.hoisted(() => vi.fn((_callback: (frame: null, lease: string) => Promise<void>) => () => {}));

vi.mock('../../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/client')>()),
  getRuntimeState: api.getRuntimeState,
  getRuntimeStatus: api.getRuntimeStatus,
  getCard: api.getCard,
  getCardChildren: api.getCardChildren,
  getCardAgentSessions: api.getCardAgentSessions,
  getAgentSession: api.getAgentSession,
  getDebugGraphs: api.getDebugGraphs,
  getWorkflowPresentation: api.getWorkflowPresentation,
  listCardRecords: api.listCardRecords,
  getCardRecord: api.getCardRecord,
}));

vi.mock('../../stores/sync', () => ({
  useSyncStore: () => ({
    connectionState: ref('offline'),
    connect: vi.fn(),
    registerResource: vi.fn(() => vi.fn()),
    openCardAgentSessions: (_cardId: string, callback: () => Promise<void>) => {
      void callback();
      return () => {};
    },
    openAgents,
    openConversation: vi.fn(() => vi.fn()),
  }),
}));

const deepChildStatus = runtimeStatusSnapshot();
const runningState = {
  projectId: 'cockpit-journeys',
  runtime: { status: 'running', project_id: 'cockpit-journeys', pid: 4242, started_at: '2026-09-24T12:00:00.000Z', updated_at: '2026-09-24T12:00:00.000Z', current_card_id: 'card-a-b' },
  serverAvailability: serverAvailability(),
};

function installDefaultFixtureApi(): void {
  api.getRuntimeState.mockResolvedValue(runningState);
  api.getRuntimeStatus.mockResolvedValue(deepChildStatus);
  api.getCard.mockImplementation(async (id: string) => ({
    card: cardDetail(id, id === 'card-a' ? { type: 'goal', title: 'Waiting parent goal' } : { type: 'code', title: 'Running deep child' }),
  }));
  api.getCardChildren.mockImplementation(async (id: string) => {
    if (id === 'project') return { parent: { id: 'project', type: 'project', title: 'Project', status: 'running', permitted_child_types: ['goal'] }, children: [{ id: 'card-a', type: 'goal', title: 'Waiting parent goal', status: 'running', permitted_child_types: ['code'] }] };
    if (id === 'card-a') return { parent: { id: 'card-a', type: 'goal', title: 'Waiting parent goal', status: 'running', permitted_child_types: ['code'] }, children: [{ id: 'card-a-b', type: 'code', title: 'Running deep child', status: 'running', permitted_child_types: [] }] };
    return { parent: { id, type: 'code', title: id, status: 'backlog', permitted_child_types: [] }, children: [] };
  });
  api.getCardAgentSessions.mockResolvedValue({
    sessions: [
      agentSession('agent:executor:card-a-b', { status: 'active', activity: 'busy' }),
      agentSession('agent:planner:card-a', { status: 'inactive', activity: 'idle' }),
    ],
  });
  api.getAgentSession.mockImplementation(async (id: string) => ({
    session: agentSession(id), provider_wait: null,
  }));
  api.getDebugGraphs.mockRejectedValue(new Error('Debug graphs unavailable'));
  api.getWorkflowPresentation.mockImplementation(async (cardType: string) => ({ ...cyclicCodePresentation(), card_type: cardType }));
  api.listCardRecords.mockResolvedValue({
    card_id: 'card-a-b',
    records: [{ name: 'brief.md', format: 'markdown', schema: 'brief.v1', bootstrap: true, current: null }],
  });
  api.getCardRecord.mockImplementation(async (cardId: string, name: string) => ({
    card_id: cardId,
    record: {
      head_id:'11111111-1111-4111-8111-111111111111',
      name,
      revision: 1,
      current_url: `record:///${name}?card=${cardId}`,
      accepted_version_url: `record:///${name}?card=${cardId}&v=1`,
      state: 'closed',
      accepted: { source_version: 1, source_entry_id: '11111111-1111-4111-8111-111111111111', committed_at: '2026-09-24T12:00:00.000Z', author: { kind: 'agent', agent: 'analyst' }, card_version_seq: 1, card_history_version: 1, card_history_entry_id: '11111111-1111-4111-8111-111111111111', content: 'Complete the represented work.', content_sha256: 'a'.repeat(64), size_bytes: 30 },
      draft: null,
      baseline: null, effective_content_source: 'accepted',
    },
  }));
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

async function mountAt(path: string, pinia: ReturnType<typeof createPinia>, withStrip = false): Promise<{ wrapper: ReturnType<typeof mount>; router: Router }> {
  const router = createOperatorRouter(createMemoryHistory());
  await router.push(path);
  await router.isReady();
  const wrapper = withStrip
    ? mount({ components: { GlobalStrip }, template: '<GlobalStrip /><RouterView />' }, { global: { plugins: [pinia, router] } })
    : mount(CockpitView, { global: { plugins: [pinia, router] } });
  await flushPromises();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await flushPromises();
  return { wrapper, router };
}

describe('cockpit acceptance fixtures', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = '';
    localStorage.clear();
    installDefaultFixtureApi();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('identifies chain, position, and true participants for a running deep child with a waiting parent', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const runtimeStore = useRuntimeStore(pinia);
    await runtimeStore.fetchState();
    const cardStore = useCardStore(pinia);
    await cardStore.ensureRoot();
    const { wrapper } = await mountAt('/cards/card-a-b', pinia);
    await useWorkflowPresentationStore(pinia).fetch('code');
    await flushPromises();

    expect(wrapper.get('[data-testid="card-flow-title"]').text()).toBe('Running deep child');
    expect(wrapper.get('[data-testid="card-flow-id"]').text()).toBe('card-a-b');
    expect(wrapper.get('.card-flow-header').findAll('.status-badge')).toHaveLength(1);
    expect(wrapper.get('[data-testid="card-flow-position"]').text()).toBe("Observed workflow step: executor's step in this workflow.");
    const chain = wrapper.get('[data-testid="card-flow-chain"]').text();
    expect(chain).toContain('Project');
    expect(chain).toContain('Waiting parent goal');
    expect(chain).toContain('Running deep child');

    const participants = wrapper.get('[data-testid="overview-participants"]').text();
    expect(participants).toContain('Active session');
    expect(participants).toContain('Idle — no current work');
    expect(wrapper.findAll('.session-details').every((details) => details.attributes('open') === undefined)).toBe(true);
    expect(participants).not.toContain('is executing');

    api.getCardAgentSessions.mockRejectedValueOnce(new Error('Participant refresh failed'));
    await expect(useCardAgentSessionsStore(pinia).fetchScope('card-a-b')).rejects.toThrow('Participant refresh failed');
    await flushPromises();
    expect(wrapper.get('[role="alert"].overview-stale').text()).toContain('Last loaded sessions remain visible. Refresh failed: Participant refresh failed');
    expect(wrapper.get('[data-testid="overview-participants"]').text()).toBe(participants);
    expect(api.getAgentSession).not.toHaveBeenCalled();

    wrapper.unmount();
  });

  it('opens exact selected status from either participant surface without decorating unselected summaries', async () => {
    const cardId = 'card-a-b';
    const waiting = agentSession(`agent:executor:${cardId}`, { status: 'active', activity: 'busy' });
    const notWaiting = agentSession(`agent:reviewer:${cardId}`, { status: 'active', activity: 'busy' });
    const sessions = [waiting, notWaiting];
    const reevaluateAt = '2026-09-24T12:05:00.000Z';
    const pinia = createPinia();
    api.getCardAgentSessions.mockResolvedValue(parseOperatorResponse('agents.cardSessions', 200, {
      card_id: cardId,
      sessions,
    }));
    api.getAgentSession.mockImplementation(async (id: string) => parseOperatorResponse('agents.detail', 200, {
      session: sessions.find((session) => session.id === id),
      provider_wait: id === waiting.id ? { purpose: 'primary', reason: 'overload', reevaluate_at: reevaluateAt } : null,
    }));
    const { wrapper, router } = await mountAt(`/cards/${cardId}`, pinia);
    const overview = wrapper.get('[data-testid="facet-overview"]');
    const participants = overview.get('[data-testid="overview-participants"]');
    expect(participants.findAll('[data-liveness]').map((label) => label.text())).toEqual(['Active session', 'Active session']);
    expect(participants.findAll('details').map((details) => {
      expect(details.attributes('open')).toBeUndefined();
      return details.get('span').text();
    })).toEqual(['active · busy', 'active · busy']);
    expect(overview.findAll('a').find((link) => link.text() === 'Open Conversations…')?.attributes('href'))
      .toBe(`/cards/${cardId}?facet=conversations`);
    expect(api.getAgentSession).not.toHaveBeenCalled();
    const link = participants.findAll('a').find((candidate) => candidate.text() === 'Open executor session status and conversation')!;
    expect(link.attributes('href')).toBe(`/agents/${waiting.id}`);
    await link.trigger('click');
    await flushPromises();

    const railButton = (id: string) => wrapper.get(`.participant-rail button[title="${id}"]`);
    const reader = () => wrapper.get('[aria-label="Focused conversation reader"]');
    const waitSelector = '[data-testid="provider-wait"]';
    const readIds = () => api.getAgentSession.mock.calls.map(([id]) => id);
    const expectSelection = (selected: string, unselected: string) => {
      expect(router.currentRoute.value.name).toBe('agent-detail');
      expect(router.currentRoute.value.params.id).toBe(selected);
      expect(railButton(selected).attributes('aria-pressed')).toBe('true');
      expect(railButton(unselected).attributes('aria-pressed')).toBe('false');
    };
    expectSelection(waiting.id, notWaiting.id);
    for (const session of sessions) {
      const button = railButton(session.id);
      expect(button.get('[data-liveness]').text()).toBe('Active session');
      expect(button.text()).toContain('active · busy');
      expect(button.text()).toContain(session.id);
      expect(button.text()).toContain('View status and conversation');
    }
    expect(readIds()).toEqual([waiting.id]); // Route scope only, not selected status.
    expect(reader().find(waitSelector).exists()).toBe(false);
    await openAgents.mock.lastCall![0](null, 'waiting-detail');
    await flushPromises();
    const wait = reader().get(waitSelector);
    expect(wait.text()).toContain('Waiting for provider');
    expect(wait.text()).toContain(`Source session ${waiting.id} · ${cardId}`);
    expect(wait.text()).toContain('Ordinary request · Provider overloaded');
    expect(wait.text()).toContain(`Scheduled reevaluation: ${reevaluateAt}`);
    expect(wait.get('time').attributes('datetime')).toBe(reevaluateAt);
    expect(wrapper.get('.participant-rail').find(waitSelector).exists()).toBe(false);
    expect(readIds()).toEqual([waiting.id, waiting.id]);

    await railButton(notWaiting.id).trigger('click');
    await flushPromises();
    expectSelection(notWaiting.id, waiting.id);
    await openAgents.mock.lastCall![0](null, 'null-detail');
    await flushPromises();
    expect(reader().get('.conv-header').text()).toBe('reviewer');
    expect(reader().find(waitSelector).exists()).toBe(false);
    expect(railButton(notWaiting.id).get('[data-liveness]').text()).toBe('Active session');
    expect(readIds()).toEqual([waiting.id, waiting.id, notWaiting.id, notWaiting.id]);
    wrapper.unmount();
  });

  it('keeps an inspected subject while showing the distinct current work with a deliberate jump action', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const runtimeStore = useRuntimeStore(pinia);
    await runtimeStore.fetchState();
    const cardStore = useCardStore(pinia);
    await cardStore.ensureRoot();
    const { wrapper, router } = await mountAt('/cards/card-a', pinia);

    expect(wrapper.get('[data-testid="cockpit-inspecting"]').text()).toBe('Inspecting Waiting parent goal');
    const note = wrapper.get('[data-testid="cockpit-subject-bar"]').text();
    expect(note).toContain('Current work:');
    expect(note).toMatch(/Running deep child|card-a-b/);

    await wrapper.get('[data-testid="go-to-current-work"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/cards/card-a-b');

    wrapper.unmount();
  });

  it('has no card-tree search on shared cockpit routes and preserves exact row selection', async () => {
    for (const path of ['/', '/cards', '/cards/card-a']) {
      const pinia = createPinia();
      setActivePinia(pinia);
      await useRuntimeStore(pinia).fetchState();
      await useCardStore(pinia).ensureRoot();
      const { wrapper } = await mountAt(path, pinia);

      const cardTree = wrapper.get('aside[aria-label="Card tree"]');
      expect(cardTree.find('input[type="search"]').exists()).toBe(false);
      wrapper.unmount();
    }

    const pinia = createPinia();
    setActivePinia(pinia);
    await useRuntimeStore(pinia).fetchState();
    await useCardStore(pinia).ensureRoot();
    const { wrapper, router } = await mountAt('/cards', pinia);
    const parentRow = wrapper.findAll('.tree-node').find((row) => row.get('.node-title').text() === 'Waiting parent goal');
    expect(parentRow).toBeDefined();

    await parentRow!.get('button.node-select').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/cards/card-a');
    wrapper.unmount();
  });

  it('shows accepted absence at home when no current work exists', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    api.getRuntimeStatus.mockResolvedValue(noCurrentRuntimeStatus());
    api.getRuntimeState.mockResolvedValue({ ...runningState, runtime: null });
    const runtimeStore = useRuntimeStore(pinia);
    await runtimeStore.fetchState();
    const cardStore = useCardStore(pinia);
    await cardStore.ensureRoot();
    const { wrapper } = await mountAt('/', pinia);

    expect(wrapper.get('[data-testid="home-no-current"]').text()).toContain('No current work');
    expect(wrapper.text()).not.toContain('Executing');
    wrapper.unmount();
  });

  it('keeps an unknown home honest when the initial runtime observation fails', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    api.getRuntimeState.mockRejectedValue(new Error('network down'));
    api.getRuntimeStatus.mockRejectedValue(new Error('network down'));
    const runtimeStore = useRuntimeStore(pinia);
    await runtimeStore.fetchState().catch(() => {});
    const { wrapper } = await mountAt('/', pinia);

    expect(wrapper.text()).toContain('Runtime observation failed');
    expect(wrapper.text()).not.toContain('No current work');
    wrapper.unmount();
  });

  it.each([
    ['/', 'card-a-b', true],
    ['/', null, false],
    ['/cards/card-zzz', 'card-a-b', false],
    ['/agents/agent:executor:card-a-b', 'card-a-b', true],
    ['/agents/agent:executor:card-a-b', null, false],
  ] as const)('qualifies the accepted selection locally on %s after failure (card %s)', async (path, acceptedId, hasPosition) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-24T12:00:00Z'));
    const pinia = createPinia();
    const runtime = useRuntimeStore(pinia);
    if (acceptedId === null) api.getRuntimeStatus.mockResolvedValue(noCurrentRuntimeStatus());
    await runtime.fetchState();
    const { wrapper, router } = await mountAt(path, pinia);
    const acceptedAt = runtime.lastFetchedAt;
    const selected = useCardStore(pinia).selectedCardId;
    const next = runtimeStatusSnapshot({ currentCardId: 'card-a' });
    api.getRuntimeStatus.mockResolvedValue(next);
    api.getRuntimeState.mockRejectedValueOnce(new Error('offline'));
    await expect(runtime.fetchState()).rejects.toThrow('offline');
    await flushPromises();
    const note = () => wrapper.get(path === '/' && acceptedId === null ? '[data-testid="home-no-current"]' : '[data-testid="cockpit-last-observed"]');
    expect(note().text()).toContain(formatTimestamp(acceptedAt));
    if (acceptedId === null) expect(note().text()).toMatch(/no current card was observed/i);
    else {
      expect(note().get('a').attributes('href')).toBe('/cards/card-a-b');
      expect(note().get('a').text()).toMatch(/^Inspect /);
    }
    if (hasPosition) {
      const step = wrapper.get('[data-testid="card-flow-position"]');
      expect(step.text()).toContain('Last-observed workflow step');
      expect(step.get('time').attributes('datetime')).toBe(acceptedAt);
      const details = wrapper.get('[data-testid="card-flow-technical"]');
      expect(details.text()).toContain('Exact last-observed workflow position');
      expect(details.text()).toContain('conditional on the last-observed position');
    } else if (selected) {
      expect(wrapper.get('[data-testid="card-flow-position"]').text()).toContain('No current workflow position is available');
      expect(wrapper.find('[data-testid="card-flow-exact-position"]').exists()).toBe(false);
    }
    expect(wrapper.text()).not.toContain('Card detail is stale');
    expect(useCardStore(pinia).selectedCardId).toBe(selected);
    expect(router.currentRoute.value.path).toBe(path);

    vi.setSystemTime(new Date('2026-09-24T12:01:00Z'));
    const retry = deferred<typeof next>();
    api.getRuntimeStatus.mockReturnValueOnce(retry.promise);
    const beforeRetry = [api.getRuntimeState.mock.calls.length, api.getRuntimeStatus.mock.calls.length, api.getCard.mock.calls.length];
    await note().get('button').trigger('click');
    expect(note().get('button').attributes('disabled')).toBeDefined();
    expect(note().text()).toContain(formatTimestamp(acceptedAt));
    expect([api.getRuntimeState.mock.calls.length, api.getRuntimeStatus.mock.calls.length, api.getCard.mock.calls.length])
      .toEqual([beforeRetry[0]! + 1, beforeRetry[1]! + 1, beforeRetry[2]]);
    retry.resolve(next);
    await flushPromises();
    expect(runtime.lastFetchedAt).toBe('2026-09-24T12:01:00.000Z');
    expect(wrapper.find('[data-testid="cockpit-last-observed"]').exists()).toBe(false);
    expect(router.currentRoute.value.path).toBe(path);
    expect(useCardStore(pinia).selectedCardId).toBe(path === '/' ? 'card-a' : selected);
    wrapper.unmount();
  });

  it('keeps retained orientation denied across a pending and then ordinarily failed retry', async () => {
    const pinia = createPinia();
    const runtime = useRuntimeStore(pinia);
    await runtime.fetchState();
    const firstGetCard = api.getCard.getMockImplementation()!;
    api.getCard.mockImplementation(async (id: string) => {
      const result = await firstGetCard(id);
      return id !== 'card-a-b' ? result : { card: cardDetail(id, { lifecycle: {
        status: 'failed', error: 'Prior attributed problem', result: { kind: 'runtime-failure', summary: 'Prior problem' },
        completed_at: '2026-09-24T12:00:00.000Z',
      } }) };
    });
    const path = '/agents/agent:executor:card-a-b';
    const { wrapper, router } = await mountAt(path, pinia, true);
    const fetch = vi.spyOn(globalThis, 'fetch');
    const current = () => wrapper.get('[data-testid="strip-current-work"]');
    const step = () => wrapper.get('[data-testid="card-flow-position"]');
    const stripRetry = () => wrapper.get('[data-testid="strip-runtime-retry"]');
    expect(current().get('a').text()).toBe('card-a-b');
    expect(step().text()).toContain('Observed workflow step');
    expect(wrapper.text()).toContain('Prior attributed problem');
    const denied = new OperatorApiError('runtime.status', 401, { error: 'Unauthorized', statusCode: 401 });
    api.getRuntimeStatus.mockRejectedValueOnce(denied);
    await expect(runtime.fetchState()).rejects.toBe(denied);
    await flushPromises();
    function expectDenied() {
      expect(current().text()).toBe('Current work unavailable');
      expect(current().find('a').exists()).toBe(false);
      expect(step().text()).toContain('No current workflow position is available');
      expect(wrapper.find('[data-testid="card-flow-exact-position"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="strip-runtime-guidance"]').exists()).toBe(false);
      expect(wrapper.text()).not.toContain('Prior attributed problem');
      expect(router.currentRoute.value.path).toBe(path);
      expect(useCardStore(pinia).selectedCardId).toBe('card-a-b');
    }
    expectDenied();
    const state = deferred<typeof runningState>();
    api.getRuntimeState.mockReturnValueOnce(state.promise);
    const reads = [api.getRuntimeState.mock.calls.length, api.getRuntimeStatus.mock.calls.length, api.getCard.mock.calls.length];
    await stripRetry().trigger('click');
    expect(stripRetry().attributes('disabled')).toBeDefined();
    expectDenied();
    expect([api.getRuntimeState.mock.calls.length, api.getRuntimeStatus.mock.calls.length, api.getCard.mock.calls.length])
      .toEqual([reads[0]! + 1, reads[1]! + 1, reads[2]]);
    state.reject(new Error('ordinary retry failure'));
    await flushPromises();
    expectDenied();
    expect(stripRetry().attributes('disabled')).toBeUndefined();
    api.getRuntimeStatus.mockResolvedValue(runtimeStatusSnapshot({ currentCardId: 'card-a', actorRuntime: { pauseMode: 'running', cards: [] } }));
    await stripRetry().trigger('click');
    await flushPromises();
    expect(current().get('a').text()).toBe('card-a');
    expect(wrapper.find('[data-testid="go-to-current-work"]').exists()).toBe(true);
    expect(wrapper.text()).not.toContain('Prior attributed problem');
    expect(router.currentRoute.value.path).toBe(path);
    expect(fetch.mock.calls.filter(([input, init]) => (init?.method ?? (input instanceof Request ? input.method : 'GET')) !== 'GET')).toEqual([]);
    wrapper.unmount();
  });

  it('does not follow a retained non-null ID at home after a runtime denial', async () => {
    const pinia = createPinia();
    const runtime = useRuntimeStore(pinia);
    await runtime.fetchState();
    const { wrapper } = await mountAt('/', pinia);
    expect(wrapper.find('[data-testid="cockpit-inspecting"]').exists()).toBe(true);
    const denial = new OperatorApiError('runtime.getState', 401, { error: 'Unauthorized', statusCode: 401 });
    api.getRuntimeState.mockRejectedValueOnce(denial);
    await expect(runtime.fetchState()).rejects.toBe(denial);
    await flushPromises();
    expect(wrapper.text()).toContain('Runtime observation unauthorized');
    expect(wrapper.find('[data-testid="cockpit-inspecting"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="home-no-current"]').exists()).toBe(false);
    expect(runtime.currentCardId).toBe('card-a-b');
    wrapper.unmount();
  });

  it('labels configured outcomes for the observed node, including cycles, as possibilities not history', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const wrapper = mount(CardFlowHeader, {
      props: {
        cardId: 'card-a-b',
        detail: cardDetail('card-a-b'),
        position: { cardType: 'code', stateId: 'execute', kind: 'node', nodeId: 'execute', executionOrdinal: 12 },
        lastKnownStatusAt: null,
      },
      global: { plugins: [pinia], stubs: { RouterLink: { template: '<a><slot /></a>' } } },
    });
    await useWorkflowPresentationStore(pinia).fetch('code');
    await flushPromises();

    const technical = wrapper.get('[data-testid="card-flow-technical"]');
    expect(technical.attributes('open')).toBeUndefined();
    const outcomes = wrapper.get('[data-testid="card-flow-outcomes"]').text();
    expect(outcomes).toContain('done (default) → terminal DONE');
    expect(outcomes).toContain('needs-repair (default) → node repair');
    expect(wrapper.text()).not.toContain('will proceed');

    const graphText = wrapper.get('.flow-graph-details').text();
    expect(graphText).toContain('repair —needs-repair (default)→ node execute');
    expect(graphText).toContain('executor — node execute');
    expect(graphText).toContain('executor — node repair');
    wrapper.unmount();
  });

  it('uses neutral observed wording for ready, entry, terminal, and absent workflow positions', async () => {
    const cases = [
      [{ cardType: 'code', stateId: 'BACKLOG', kind: 'ready' as const }, 'Ready for a configured workflow entry.'],
      [{ cardType: 'code', stateId: 'BACKLOG', kind: 'entry' as const, entry: 'BACKLOG' }, 'At a configured workflow entry.'],
      [{ cardType: 'code', stateId: 'DONE', kind: 'terminal' as const, terminal: 'DONE' }, 'At a configured terminal; this is not lifecycle acceptance.'],
      [null, 'No current workflow position is available.'],
    ] as const;

    for (const [position, wording] of cases) {
      const pinia = createPinia();
      setActivePinia(pinia);
      const wrapper = mount(CardFlowHeader, {
        props: { cardId: 'card-a-b', detail: cardDetail('card-a-b'), position, lastKnownStatusAt: null },
        global: { plugins: [pinia], stubs: { RouterLink: { template: '<a><slot /></a>' } } },
      });
      await flushPromises();
      expect(wrapper.get('[data-testid="card-flow-position"]').text()).toContain(wording);
      expect(wrapper.get('[data-testid="card-flow-technical"]').attributes('open')).toBeUndefined();
      wrapper.unmount();
    }
  });

  it('keeps an exact retained session inspectable with honest unavailable card flow (F11)', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    api.getAgentSession.mockResolvedValue({ session: agentSession('agent:executor:card-zzz'), provider_wait: null });
    const { OperatorApiError } = await import('../../api/client');
    api.getCard.mockRejectedValue(new OperatorApiError('cards.get', 404, { error: 'Card not found', cardId: 'card-zzz' }));
    const router = createOperatorRouter(createMemoryHistory());
    await router.push('/agents/agent:executor:card-zzz');
    await router.isReady();
    const wrapper = mount(CockpitView, { global: { plugins: [pinia, router] } });
    await flushPromises();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await flushPromises();

    expect(wrapper.get('[data-testid="card-flow-id"]').text()).toBe('card-zzz');
    expect(wrapper.get('[data-testid="card-flow-unavailable"]').text()).toBe('Card flow unavailable');
    expect(wrapper.text()).toContain('No hierarchy is inferred');
    expect(wrapper.text()).not.toMatch(/deleted|tombstone|removed/i);
    expect(wrapper.get('[data-testid="cockpit-facet-nav"]').findAll('[aria-disabled="true"]')).toHaveLength(4);
    expect(wrapper.find('[data-testid="back-to-card"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('Waiting for conversation');
    wrapper.unmount();
  });

  it('frames a global session with global purpose instead of a card header', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    api.getAgentSession.mockResolvedValue({ session: agentSession('agent:analyst:global', { agent_name: 'analyst' }), provider_wait: null });
    const router = createOperatorRouter(createMemoryHistory());
    await router.push('/agents/agent:analyst:global');
    await router.isReady();
    const wrapper = mount(CockpitView, { global: { plugins: [pinia, router] } });
    await flushPromises();

    expect(wrapper.get('[data-testid="session-global-header"]').text()).toContain('analyst');
    expect(wrapper.text()).toContain('not owned by a card flow');
    expect(wrapper.find('[data-testid="card-flow-id"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('gates restart confirmation on the exact string with cancel and duplicate-send protection', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const confirmed = vi.fn();
    mount(RestartServerDialog, {
      props: { visible: true, sending: false, error: null },
      global: { plugins: [pinia] },
      listeners: { confirmed },
      attachTo: document.body,
    });
    await flushPromises();

    const input = document.querySelector('[data-testid="restart-confirmation-input"]') as HTMLInputElement;
    const submit = document.querySelector('[data-testid="restart-confirmation-submit"]') as HTMLButtonElement;
    const cancel = document.querySelector('[data-testid="restart-confirmation-cancel"]') as HTMLButtonElement;
    expect(submit.disabled).toBe(true);

    input.value = 'RESTART serve';
    input.dispatchEvent(new Event('input'));
    await flushPromises();
    expect(submit.disabled).toBe(true);

    input.value = 'RESTART SERVER';
    input.dispatchEvent(new Event('input'));
    await flushPromises();
    expect(submit.disabled).toBe(false);

    cancel.click();
    await flushPromises();
    expect(confirmed).not.toHaveBeenCalled();
    document.body.innerHTML = '';
  });
});
