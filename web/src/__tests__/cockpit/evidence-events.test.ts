import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import EventsPanel from '../../components/system/EventsPanel.vue';
import ProvidersPanel from '../../components/system/ProvidersPanel.vue';
import ActionsPanel from '../../components/system/ActionsPanel.vue';
import CardEvidenceFacet from '../../components/cockpit/CardEvidenceFacet.vue';
import { useEventsStore } from '../../stores/events';
import { useSystemResourcesStore } from '../../stores/systemResources';
import { formatRecentTimestamp } from '../../utils/timestamp';
import { agentSession } from './fixtures';

const api = vi.hoisted(() => ({
  listEvents: vi.fn(),
  listCardHistory: vi.fn(),
  listRecordHistory: vi.fn(),
  listAgentConversationVersions: vi.fn(),
  listCardRecords: vi.fn(),
  getCardAgentSessions: vi.fn(),
  getCard: vi.fn(),
  getConfig: vi.fn(),
  listProviders: vi.fn(),
  listControlActions: vi.fn(),
}));

vi.mock('../../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/client')>()),
  listEvents: api.listEvents,
  listCardHistory: api.listCardHistory,
  listRecordHistory: api.listRecordHistory,
  listAgentConversationVersions: api.listAgentConversationVersions,
  listCardRecords: api.listCardRecords,
  getCardAgentSessions: api.getCardAgentSessions,
  getCard: api.getCard,
  getConfig: api.getConfig,
  listProviders: api.listProviders,
  listControlActions: api.listControlActions,
}));

vi.mock('../../stores/sync', () => ({
  useSyncStore: () => ({
    connectionState: 'offline',
    openCardAgentSessions: (_cardId: string, callback: () => Promise<void>) => {
      void callback();
      return () => {};
    },
  }),
}));

function diagnosticEvent(id: string, cardId: string | null) {
  return { id, kind: 'runtime_diagnostic' as const, timestamp: `2026-09-24T12:0${id.length}:00.000Z`, error_message: `boom ${id}`, ...(cardId ? { card_id: cardId } : {}) };
}

function numberedEvent(number: number) {
  return {
    ...diagnosticEvent(`event-${number}`, null),
    timestamp: new Date(Date.UTC(2026, 8, 24, 12, 0, number)).toISOString(),
  };
}

function mountSystemEvents(pinia = createPinia()) {
  return mount(EventsPanel, { props: { scope: { cardId: null } }, global: { plugins: [pinia] } });
}

describe('events store bounded observation', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
  });

  it('reads the card-scoped newest tail with limit 50 and offset 0', async () => {
    api.listEvents.mockResolvedValue({ events: [diagnosticEvent('e1', 'card-a')], total: 120 });
    const store = useEventsStore();
    await store.read({ cardId: 'card-a' }, { mode: 'newest_tail' });
    expect(api.listEvents).toHaveBeenCalledWith({ cardId: 'card-a', selection: 'newest_tail', limit: 50, offset: 0, signal: expect.any(AbortSignal) });
    const state = store.scope({ cardId: 'card-a' });
    expect(state.events).toHaveLength(1);
    expect(state.total).toBe(120);
    expect(state.events[0]).toMatchObject({ id: 'e1' });
  });

  it('retains the last accepted observation when a later read fails, with a distinct refresh error', async () => {
    api.listEvents.mockResolvedValueOnce({ events: [diagnosticEvent('e1', null)], total: 1 });
    const store = useEventsStore();
    await store.read({ cardId: null }, { mode: 'newest_tail' });
    api.listEvents.mockRejectedValueOnce(new Error('read failed'));
    await store.refresh({ cardId: null });
    const state = store.scope({ cardId: null });
    expect(state.events).toHaveLength(1);
    expect(state.refreshError).toBe('read failed');
    expect(state.error).toBeNull();
  });

  it('browses an explicit oldest page as a fresh bounded observation', async () => {
    api.listEvents.mockResolvedValue({ events: [], total: 30 });
    const store = useEventsStore();
    await store.browseOldest({ cardId: null }, 50);
    expect(api.listEvents).toHaveBeenCalledWith({ cardId: undefined, selection: 'oldest_page', limit: 50, offset: 50, signal: expect.any(AbortSignal) });
    expect(store.scope({ cardId: null }).mode).toBe('oldest_page');
  });

  it('ignores superseded success and rejection without settling the current read or affecting System', async () => {
    const store = useEventsStore();
    const card = { cardId: 'card-a' };
    const system = { cardId: null };
    const accepted = diagnosticEvent('e1', card.cardId);
    api.listEvents.mockResolvedValueOnce({ events: [accepted], total: 180 });
    await store.browseOldest(card, 50);
    const state = store.scope(card);

    let finishSystem!: () => void;
    let finishOld!: () => void;
    let rejectOld!: (error: Error) => void;
    let finishCurrent!: () => void;
    const systemEvent = diagnosticEvent('e2', null);
    const currentEvents = [diagnosticEvent('e5', card.cardId), diagnosticEvent('e4', card.cardId)];
    api.listEvents
      .mockImplementationOnce(() => new Promise((resolve) => {
        finishSystem = () => resolve({ events: [systemEvent], total: 200 });
      }))
      .mockImplementationOnce(() => new Promise((resolve) => {
        finishOld = () => resolve({ events: [diagnosticEvent('e3', card.cardId)], total: 181 });
      }))
      .mockImplementationOnce(() => new Promise((_, reject) => { rejectOld = reject; }))
      .mockImplementationOnce(() => new Promise((resolve) => {
        finishCurrent = () => resolve({ events: currentEvents, total: 182 });
      }));

    const systemRead = store.read(system, { mode: 'newest_tail' });
    const systemState = store.scope(system);
    const lateSuccess = store.read(card, { mode: 'newest_tail' });
    const lateFailure = store.browseOldest(card, 100);
    const currentRead = store.browseOldest(card, 150);
    const [, [systemQuery], [oldQuery], [failedQuery], [currentQuery]] = api.listEvents.mock.calls;
    expect(oldQuery.signal.aborted).toBe(true);
    expect(failedQuery.signal.aborted).toBe(true);
    expect(currentQuery.signal.aborted).toBe(false);
    expect(systemQuery.signal.aborted).toBe(false);

    const pending = {
      events: [accepted], total: 180, loaded: true, mode: 'oldest_page', offset: 50,
      loading: true, error: null, refreshError: null,
    };
    expect(state).toEqual(pending);
    finishOld();
    await lateSuccess;
    expect(state).toEqual(pending);
    rejectOld(new Error('superseded read failed'));
    await lateFailure;
    expect(state).toEqual(pending);

    finishCurrent();
    await currentRead;
    expect(state).toEqual({ ...pending, events: currentEvents, total: 182, offset: 150, loading: false });

    store.release(card);
    expect(systemQuery.signal.aborted).toBe(false);
    expect(systemState.loading).toBe(true);
    finishSystem();
    await systemRead;
    expect(systemState).toEqual({
      events: [systemEvent], total: 200, loaded: true, mode: 'newest_tail', offset: 0,
      loading: false, error: null, refreshError: null,
    });
  });

  it('leaves a detached observation unchanged when a released read settles without a successor', async () => {
    const store = useEventsStore();
    const card = { cardId: 'card-a' };
    api.listEvents.mockResolvedValueOnce({ events: [diagnosticEvent('e1', card.cardId)], total: 120 });
    await store.browseOldest(card, 50);
    const state = store.scope(card);

    let finish!: () => void;
    api.listEvents.mockImplementationOnce(() => new Promise((resolve) => {
      finish = () => resolve({ events: [diagnosticEvent('e2', card.cardId)], total: 121 });
    }));
    const read = store.read(card, { mode: 'newest_tail' });
    store.release(card);
    expect(api.listEvents.mock.calls[1]![0].signal.aborted).toBe(true);
    expect(state.loading).toBe(true);
    const detached = { ...state, events: [...state.events] };

    finish();
    await read;
    expect(state).toEqual(detached);
  });
});

describe('evidence facet and system sections', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    setActivePinia(createPinia());
    vi.clearAllMocks();
    api.listCardHistory.mockResolvedValue({
      card_id: 'card-a',
      versions: [{ entry_id: '00000000-0000-4000-8000-000000000001', version: 2, published_at: '2026-09-24T12:00:00.000Z', artifact_kind: 'card-version', change: null }],
      total: 1,
    });
    api.listCardRecords.mockResolvedValue({ card_id: 'card-a', records: [{ name: 'brief.md', format: 'markdown', schema: 'brief.v1', bootstrap: true, current: null }] });
    api.getCardAgentSessions.mockResolvedValue({ sessions: [] });
    api.getCard.mockResolvedValue({ card: { source: { mode: 'off', facts: null }, id: 'card-a', type: 'code', title: 'Card A', lifecycle: { status: 'backlog', result: null, error: null, completed_at: null }, version_seq: 1, created_at: '2026-09-24T12:00:00.000Z', updated_at: '2026-09-24T12:00:00.000Z', allowedActions: [] } });
    api.listEvents.mockResolvedValue({ events: [diagnosticEvent('e9', 'card-a')], total: 9 });
  });

  it('indexes distinct card and accepted record versions, with lazy per-record reads and a bounded card events tail', async () => {
    const publishedAt = '2026-09-24T13:00:00.000Z';
    const ordinaryPublishedAt = '2026-09-24T12:00:00.000Z';
    api.listCardHistory.mockResolvedValue({
      card_id: 'card-a',
      versions: [
        { entry_id: '00000000-0000-4000-8000-000000000003', version: 3, published_at: publishedAt, artifact_kind: 'card-version', change: null },
        { entry_id: '00000000-0000-4000-8000-000000000001', version: 2, published_at: ordinaryPublishedAt, artifact_kind: 'card-version',
          change: { summary: 'title updated', changed_fields: ['title'], actor: 'planner' } },
      ],
      total: 2,
    });
    api.listCardRecords.mockResolvedValue({
      card_id: 'card-a',
      records: [
        { name: 'brief.md', format: 'markdown', schema: 'brief.v1', bootstrap: true, current: null },
        { name: 'status.md', format: 'markdown', schema: 'status.v1', bootstrap: false, current: null },
      ],
    });
    api.listRecordHistory.mockResolvedValueOnce({
      card_id: 'card-a', name: 'brief.md', total: 1,
      versions: [{ entry_id: '00000000-0000-4000-8000-000000000002', version: 2, published_at: publishedAt, version_url: 'record:///brief.md?card=card-a&v=2' }],
    }).mockResolvedValueOnce({ card_id: 'card-a', name: 'status.md', versions: [], total: 0 });
    const pinia = createPinia();
    setActivePinia(pinia);
    const cardStoreUse = await import('../../stores/cards');
    const cardStore = cardStoreUse.useCardStore(pinia);
    await cardStore.fetchCardDetail('card-a');
    api.listCardRecords.mockClear();
    const wrapper = mount(CardEvidenceFacet, {
      props: { cardId: 'card-a' },
      global: { plugins: [pinia], stubs: { RouterLink: { name: 'RouterLink', template: '<a><slot /></a>', props: ['to'] } } },
    });
    await flushPromises();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await flushPromises();

    expect(wrapper.get('h2').isVisible()).toBe(true);
    expect(wrapper.get('h2').text()).toBe('Evidence index');
    expect(wrapper.get('.evidence-header p').isVisible()).toBe(true);
    expect(wrapper.get('.evidence-header p').text()).toBe('This card’s retained sources. See Conversations and Executions for details.');
    expect(wrapper.findAll('section > h3.evidence-label').map((heading) => heading.text())).toEqual([
      'Card versions', 'Accepted record versions', 'Session segments', 'Retained events (card scope)',
    ]);
    expect(api.listCardHistory).toHaveBeenCalledExactlyOnceWith('card-a');
    expect(api.listCardRecords).toHaveBeenCalledExactlyOnceWith('card-a', expect.any(AbortSignal));
    expect(api.getCardAgentSessions).toHaveBeenCalledExactlyOnceWith('card-a', expect.any(AbortSignal));
    expect(api.listRecordHistory).not.toHaveBeenCalled();
    expect(api.listAgentConversationVersions).not.toHaveBeenCalled();

    const versions = wrapper.get('[data-testid="evidence-card-versions"]');
    const [unattributed, attributed] = versions.findAll('li');
    expect(unattributed!.get('a').text()).toBe('Card version · v3');
    expect(unattributed!.text()).toContain('change metadata unavailable');
    const ordinary = attributed!.getComponent({ name: 'RouterLink' });
    expect(ordinary.text()).toBe('title updated · v2');
    expect(ordinary.props('to')).toEqual({ name: 'card-detail', params: { id: 'card-a' }, query: { facet: 'records', version: '2' } });
    expect(attributed!.get('.evidence-meta').text()).toBe(`published ${formatRecentTimestamp(ordinaryPublishedAt)} · actor planner`);

    const [brief, status] = wrapper.findAll('.evidence-record');
    expect(brief!.get('h4').text()).toBe('brief.md');
    expect(brief!.get('button').text()).toBe('Load accepted versions');
    await brief!.get('button').trigger('click');
    await flushPromises();
    expect(api.listRecordHistory).toHaveBeenCalledExactlyOnceWith('card-a', 'brief.md');
    const accepted = brief!.getComponent({ name: 'RouterLink' });
    expect(accepted.text()).toBe('v2 · accepted');
    expect(accepted.props('to')).toEqual({ name: 'card-detail', params: { id: 'card-a' }, query: { facet: 'records', record: 'brief.md', version: '2' } });
    expect(brief!.get('li').element.children).toHaveLength(2);
    expect(brief!.get('li .evidence-meta').text()).toBe(`published ${formatRecentTimestamp(publishedAt)}`);

    expect(status!.get('h4').text()).toBe('status.md');
    expect(status!.get('button').text()).toBe('Load accepted versions');
    expect(status!.text()).not.toContain('No accepted versions retained');
    await status!.get('button').trigger('click');
    await flushPromises();
    expect(api.listRecordHistory.mock.calls).toEqual([['card-a', 'brief.md'], ['card-a', 'status.md']]);
    expect(status!.get('.evidence-meta').text()).toBe('No accepted versions retained for this record.');

    const events = wrapper.get('[data-testid="evidence-events"]');
    expect(events.text()).toContain('boom e9');
    expect(events.text()).toContain('card card-a');
    expect(api.listEvents).toHaveBeenCalledWith({ cardId: 'card-a', selection: 'newest_tail', limit: 50, offset: 0, signal: expect.any(AbortSignal) });
    wrapper.unmount();
  });

  it('reopens the same card with a fresh Events observation before its released read settles', async () => {
    const pinia = createPinia();
    const store = useEventsStore(pinia);
    const card = { cardId: 'card-a' };
    const options = {
      props: card,
      global: { plugins: [pinia], stubs: { RouterLink: { name: 'RouterLink', template: '<a><slot /></a>', props: ['to'] } } },
    };
    let finishOld!: () => void;
    let finishCurrent!: () => void;
    api.listEvents
      .mockImplementationOnce(() => new Promise((resolve) => {
        finishOld = () => resolve({ events: [diagnosticEvent('e1', card.cardId)], total: 2 });
      }))
      .mockImplementationOnce(() => new Promise((resolve) => {
        finishCurrent = () => resolve({ events: [diagnosticEvent('e2', card.cardId)], total: 1 });
      }));

    const original = mount(CardEvidenceFacet, options);
    const oldState = store.scope(card);
    expect(api.listEvents).toHaveBeenCalledTimes(1);
    original.unmount();
    expect(api.listEvents.mock.calls[0]![0].signal.aborted).toBe(true);
    expect(oldState.loading).toBe(true);
    const detached = { ...oldState, events: [...oldState.events] };

    const reopened = mount(CardEvidenceFacet, options);
    const panel = reopened.get('[data-testid="evidence-events"]');
    const currentState = store.scope(card);
    expect(currentState).not.toBe(oldState);
    expect(api.listEvents).toHaveBeenCalledTimes(2);
    expect(api.listEvents).toHaveBeenNthCalledWith(2, {
      cardId: card.cardId, selection: 'newest_tail', limit: 50, offset: 0, signal: expect.any(AbortSignal),
    });
    expect(api.listEvents.mock.calls[1]![0].signal.aborted).toBe(false);

    finishOld();
    await flushPromises();
    expect(oldState).toEqual(detached);
    expect(currentState.loading).toBe(true);
    expect(panel.text()).toContain('Reading retained events');

    finishCurrent();
    await flushPromises();
    expect(currentState.loading).toBe(false);
    expect(panel.findAll('.events-summary').map((row) => row.text())).toEqual(['boom e2']);
    expect(panel.text()).toContain('Showing the newest events: 1 of 1 retained events · card card-a');
    reopened.unmount();
  });

  it('pages in retained order and keeps Refresh and Retry on the accepted page until a fresh tail succeeds', async () => {
    const pinia = createPinia();
    const state = useEventsStore(pinia).scope({ cardId: null });
    const retained = Array.from({ length: 105 }, (_, index) => numberedEvent(index + 1));
    const read = ({ selection, limit, offset }: { selection: string; limit: number; offset: number }) => ({
      events: selection === 'newest_tail' ? retained.slice(-limit) : retained.slice(offset, offset + limit),
      total: retained.length,
    });
    api.listEvents.mockImplementation(async (query) => read(query));
    const wrapper = mountSystemEvents(pinia);
    const button = (label: string) => wrapper.findAll('button').find((candidate) => candidate.text() === label)!;
    const browse = () => button('Browse from the oldest page');
    const older = () => button('Older page');
    const newer = () => button('Newer page');
    const tail = () => button('Return to newest events');
    const refresh = () => wrapper.get('[data-testid="events-refresh"]');
    const assertRead = (selection: 'newest_tail' | 'oldest_page', offset: number) => {
      expect(api.listEvents).toHaveBeenLastCalledWith({
        cardId: undefined, selection, limit: 50, offset, signal: expect.any(AbortSignal),
      });
    };
    const assertShowing = (first: number, last: number, mode: 'newest_tail' | 'oldest_page', offset: number, total = 105) => {
      const expected = retained.slice(first - 1, last);
      expect(wrapper.findAll('.events-summary').map((row) => row.text())).toEqual(expected.map((event) => event.error_message));
      expect(wrapper.findAll('.events-time').map((row) => row.attributes('title'))).toEqual(expected.map((event) => event.timestamp));
      expect(state).toMatchObject({ mode, offset, total });
      const coverage = mode === 'newest_tail' ? 'the newest events' : `retained page at offset ${offset}`;
      expect(wrapper.get('.events-toolbar .events-coverage').text()).toBe(
        `Showing ${coverage}: ${last - first + 1} of ${total} retained events · no card filter`,
      );
    };
    await flushPromises();
    assertRead('newest_tail', 0);
    assertShowing(56, 105, 'newest_tail', 0);

    let finishRefresh!: () => void;
    api.listEvents.mockImplementationOnce((query) => new Promise((resolve) => {
      finishRefresh = () => resolve(read(query));
    }));
    await refresh().trigger('click');
    expect(browse().attributes('disabled')).toBeDefined();
    finishRefresh();
    await flushPromises();
    expect(browse().attributes('disabled')).toBeUndefined();

    await browse().trigger('click');
    await flushPromises();
    assertRead('oldest_page', 0);
    assertShowing(1, 50, 'oldest_page', 0);
    expect(older().attributes('disabled')).toBeDefined();
    expect(newer().attributes('disabled')).toBeUndefined();

    await newer().trigger('click');
    await flushPromises();
    assertRead('oldest_page', 50);
    assertShowing(51, 100, 'oldest_page', 50);

    await newer().trigger('click');
    await flushPromises();
    assertRead('oldest_page', 100);
    assertShowing(101, 105, 'oldest_page', 100);
    expect(newer().attributes('disabled')).toBeDefined();
    expect(older().attributes('disabled')).toBeUndefined();
    expect(tail().attributes('disabled')).toBeUndefined();

    await older().trigger('click');
    await flushPromises();
    assertRead('oldest_page', 50);
    assertShowing(51, 100, 'oldest_page', 50);

    const readsBeforeRefresh = api.listEvents.mock.calls.length;
    await refresh().trigger('click');
    await flushPromises();
    expect(api.listEvents).toHaveBeenCalledTimes(readsBeforeRefresh + 1);
    assertRead('oldest_page', 50);
    assertShowing(51, 100, 'oldest_page', 50);

    let failTail!: (error: Error) => void;
    api.listEvents.mockImplementationOnce(() => new Promise((_, reject) => { failTail = reject; }));
    await tail().trigger('click');
    assertRead('newest_tail', 0);
    assertShowing(51, 100, 'oldest_page', 50);
    for (const control of [older(), newer(), tail(), refresh()]) expect(control.attributes('disabled')).toBeDefined();
    failTail(new Error('tail unavailable'));
    await flushPromises();
    assertShowing(51, 100, 'oldest_page', 50);
    expect(wrapper.text()).toContain('Last successful observation is retained; the latest read failed: tail unavailable');
    for (const control of [older(), newer(), tail()]) expect(control.attributes('disabled')).toBeUndefined();

    await wrapper.get('[data-testid="events-retry"]').trigger('click');
    await flushPromises();
    assertRead('oldest_page', 50);
    assertShowing(51, 100, 'oldest_page', 50);
    expect(wrapper.text()).not.toContain('tail unavailable');
    expect(wrapper.find('[data-testid="events-retry"]').exists()).toBe(false);

    retained.push(numberedEvent(106));
    await tail().trigger('click');
    await flushPromises();
    assertRead('newest_tail', 0);
    assertShowing(57, 106, 'newest_tail', 0, 106);
    expect(tail()).toBeUndefined();
    expect(browse().attributes('disabled')).toBeUndefined();
    wrapper.unmount();
  });

  it('retries a first-load failure as the default tail and offers no browse when the tail covers the total', async () => {
    api.listEvents.mockRejectedValueOnce(new Error('initial read failed'));
    api.listEvents.mockResolvedValue({ events: [numberedEvent(1)], total: 1 });
    const wrapper = mountSystemEvents();
    await flushPromises();
    expect(wrapper.text()).toContain('Events unavailable');
    expect(wrapper.text()).toContain('initial read failed');
    expect(wrapper.text()).not.toContain('Last successful observation is retained');
    expect(wrapper.find('[data-testid="events-list"]').exists()).toBe(false);

    await wrapper.get('[data-testid="events-retry"]').trigger('click');
    await flushPromises();
    expect(api.listEvents).toHaveBeenLastCalledWith({
      cardId: undefined, selection: 'newest_tail', limit: 50, offset: 0, signal: expect.any(AbortSignal),
    });
    expect(wrapper.text()).toContain('Showing the newest events: 1 of 1 retained events');
    expect(wrapper.text()).not.toContain('Browse from the oldest page');
    expect(wrapper.text()).not.toContain('Events unavailable');
    wrapper.unmount();
  });

  it('keeps an already accepted empty historical page on mount and offers a fresh tail', async () => {
    const pinia = createPinia();
    const store = useEventsStore(pinia);
    api.listEvents.mockResolvedValueOnce({ events: [], total: 1 });
    await store.browseOldest({ cardId: null }, 50);
    const wrapper = mountSystemEvents(pinia);
    await flushPromises();
    expect(api.listEvents).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).toContain('No retained events in this bounded read');
    expect(wrapper.text()).toContain('Showing retained page at offset 50: 0 of 1 retained events');
    const tail = wrapper.findAll('button').find((candidate) => candidate.text() === 'Return to newest events')!;
    expect(tail.attributes('disabled')).toBeUndefined();
    api.listEvents.mockResolvedValueOnce({ events: [numberedEvent(1)], total: 1 });
    await tail.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Showing the newest events: 1 of 1 retained events');
    wrapper.unmount();
  });

  it('carries the exact numeric segment from Evidence into its session link', async () => {
    api.getCardAgentSessions.mockResolvedValue({ sessions: [agentSession('agent:executor:card-a')] });
    api.listAgentConversationVersions.mockResolvedValue({ versions: [{ entry_id: 'catalog-entry', version: 7, genesis_kind: 'compacted' }] });
    const pinia = createPinia();
    const wrapper = mount(CardEvidenceFacet, { props: { cardId: 'card-a' }, global: { plugins: [pinia], stubs: { RouterLink: { name: 'RouterLink', template: '<a><slot /></a>', props: ['to'] } } } });
    await flushPromises();
    expect(api.listAgentConversationVersions).not.toHaveBeenCalled();
    await wrapper.findAll('button').find((button) => button.text() === 'Load segment catalog')!.trigger('click');
    await flushPromises();
    expect(api.listAgentConversationVersions).toHaveBeenCalledExactlyOnceWith('agent:executor:card-a');
    const link = wrapper.findAllComponents({ name: 'RouterLink' }).find((link) => link.text().includes('Segment 7'))!;
    expect(link.props('to')).toEqual({ name: 'agent-detail', params: { id: 'agent:executor:card-a' }, query: { segment: '7' } });
    wrapper.unmount();
  });

  it('observes process-local provider availability with explicit refresh', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    api.listProviders.mockResolvedValue({
      availabilityScope: 'process_local_reset_on_restart',
      providers: {
        primary: {
          priority: 1,
          models: ['model-one'],
          candidateCount: 2,
          availableCandidateCount: 1,
          capabilitiesByModel: {},
          availability: [
            { candidate: { provider: 'primary', account: null, model: 'model-one' }, state: 'HEALTHY' },
            { candidate: { provider: 'primary', account: 'aux', model: 'model-one' }, state: 'COOLING', untilMs: 1780000000000 },
          ],
        },
      },
    });
    const wrapper = mount(ProvidersPanel, { global: { plugins: [pinia] } });
    await flushPromises();
    expect(wrapper.text()).toContain('process_local_reset_on_restart');
    expect(wrapper.text()).toContain('HEALTHY');
    expect(wrapper.text()).toContain('COOLING');
    await wrapper.get('[data-testid="providers-refresh"]').trigger('click');
    await flushPromises();
    expect(api.listProviders).toHaveBeenCalledTimes(2);
    wrapper.unmount();
  });

  it('renders each bounded direct-control outcome truthfully with no synthetic card links', async () => {
    const results = [
      { operation: 'pause_runtime', outcome: 'returned', runtime_status: 'pausing' },
      { operation: 'resume_runtime', outcome: 'returned', runtime_status: 'running' },
      { operation: 'stop_project', outcome: 'returned', status: 'stopped', contained: true },
      { operation: 'stop_project', outcome: 'returned', status: 'stopped', contained: false },
      { operation: 'restart_server', outcome: 'restart_scheduled' },
      ...['pause_runtime', 'resume_runtime', 'stop_project'].map((operation) => ({ operation, outcome: 'rejected', reason: 'body_not_allowed' })),
      { operation: 'restart_server', outcome: 'rejected', reason: 'restart_unavailable' },
    ];
    api.listEvents.mockResolvedValue({ events: results.map((result, index) => ({ id: String(index), kind: 'operator_runtime_control', actor: 'operator', surface: 'operator_api', timestamp: '2026-10-02T12:00:00.000Z', result })), total: results.length });
    const wrapper = mount(EventsPanel, { props: { scope: { cardId: null } }, global: { plugins: [createPinia()] } });
    await flushPromises();
    const summaries = wrapper.findAll('.events-summary').map((row) => row.text());
    expect(summaries).toEqual([
      'Pause returned runtime status: pausing', 'Resume returned runtime status: running',
      'Stop returned stopped; execution contained (contained: true)',
      'Stop returned stopped; execution not newly contained (contained: false)',
      'Restart scheduled — shutdown and replacement readiness not established',
      'pause_runtime rejected: request body not allowed', 'resume_runtime rejected: request body not allowed', 'stop_project rejected: request body not allowed', 'restart_server rejected: restart unavailable',
    ]);
    expect(wrapper.find('.events-card-link').exists()).toBe(false);
    expect(wrapper.text()).toContain('pre-handler denials, thrown failures and transport loss have no promised row');
    wrapper.unmount();
  });

  it('lists retained settled control actions with ok/denied/error results', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    api.listControlActions.mockResolvedValue({
      control_actions: [
        { id: 'act-1', actor: 'analyst', surface: 'analyst-chat', action: 'reopen_card', target_kind: 'card', target_id: 'card-a', params_summary: 'reopen', outcome: 'ok', outcome_summary: 'reopened', created_at: '2026-09-24T12:00:00.000Z' },
        { id: 'act-2', actor: 'operator', surface: 'operator-ui', action: 'restart_server', target_kind: 'runtime', target_id: null, params_summary: 'RESTART SERVER', outcome: 'denied', outcome_summary: 'authentication disabled', created_at: '2026-09-24T12:01:00.000Z' },
      ],
      total: 2,
    });
    const wrapper = mount(ActionsPanel, { global: { plugins: [pinia] } });
    await flushPromises();
    const rows = wrapper.findAll('[data-testid="actions-list"] li');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.attributes('data-result')).toBe('ok');
    expect(rows[1]!.attributes('data-result')).toBe('denied');
    wrapper.unmount();
  });

  it('keeps system resources read-only with no invalidation registration', () => {
    const store = useSystemResourcesStore();
    expect(Object.keys(store)).toEqual(expect.arrayContaining(['fetchConfig', 'fetchProviders', 'fetchActions']));
    expect(Object.keys(store)).not.toContain('invalidate');
    expect(Object.keys(store)).not.toContain('subscribe');
  });
});
