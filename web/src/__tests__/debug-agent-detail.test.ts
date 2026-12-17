import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import DebugAgentDetail from '../components/agents/DebugAgentDetail.vue';
import source from '../components/agents/DebugAgentDetail.vue?raw';
import { useAgentStore } from '../stores/agents';
import { OperatorApiError } from '../api/client';
import { createRouter, createMemoryHistory } from 'vue-router';
import { reactive, nextTick } from 'vue';
import { call, result, entry } from './tool-presenters/fixtures';
import type { AgentDetailResponse, AgentProviderWait } from '../api/types';
import type { LeaseInvalidation } from '../sync/client';

const api = vi.hoisted(() => ({
  getAgentSession: vi.fn(),
  getAgentConversation: vi.fn(),
  getAgentLlmExchange: vi.fn(),
}));
const live = vi.hoisted(() => ({
  openConversation: vi.fn(),
  openAgents: vi.fn<(_callback: (frame: LeaseInvalidation, lease: string) => Promise<void>) => () => void>(),
  openLlmExchange: vi.fn(),
}));
const sync = reactive({ ...live, connectionState: 'connected' });
vi.mock('../stores/sync', () => ({ useSyncStore: () => sync }));
vi.mock('../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/client')>()),
  getAgentSession: api.getAgentSession,
  getAgentConversation: api.getAgentConversation,
  getAgentLlmExchange: api.getAgentLlmExchange,
  listAgentSessions: vi.fn(),
}));

describe('DebugAgentDetail keyed lifecycle', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    sync.connectionState = 'connected';
    live.openAgents.mockImplementation(() => () => {});
    api.getAgentSession.mockResolvedValue({
      provider_wait: null,
      session: {
        id: 'agent:executor:project',
        agent_name: 'executor',
        session_scope: 'card',
        compaction: null,
        card_id: 'project',
        started_at: '2026-01-01T00:00:00Z',
        status: 'inactive', activity: 'idle',
      },
    });
    api.getAgentConversation.mockResolvedValue({
      session_id: 'agent:executor:project',
      segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1,
      segment_context: null,
      entries: [],
      cursor: { segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1, message_id: null },
    });
    api.getAgentLlmExchange.mockRejectedValue(
      new OperatorApiError('agents.llmExchange', 404, { error: 'llm_exchange_not_found' }),
    );
  });

  it.each(['null after ack', 'wait after ack', 'null before ack'] as const)(
    'keeps held obsolete detail (%s) and its finally inert across reconnect', async (scenario) => {
      const id = 'agent:executor:project';
      const reevaluate_at = '2026-01-01T00:01:00Z';
      const wait: AgentProviderWait = { purpose: 'primary', reason: 'overload', reevaluate_at,
        outage: { attempts: 1, elapsed_ms: 0, last_failure: 'server_overloaded', eligible_at: reevaluate_at } };
      const session = {
        id, agent_name: 'executor', session_scope: 'card', card_id: 'project', compaction: null,
        started_at: '2026-01-01T00:00:00Z', status: 'active', activity: 'busy',
      } as const;
      let releaseObsolete!: (detail: AgentDetailResponse) => void;
      let releaseFresh!: (detail: AgentDetailResponse) => void;
      const obsolete = new Promise<AgentDetailResponse>((resolve) => { releaseObsolete = resolve; });
      const fresh = new Promise<AgentDetailResponse>((resolve) => { releaseFresh = resolve; });
      api.getAgentSession.mockReset()
        .mockResolvedValueOnce({ session, provider_wait: wait })
        .mockReturnValueOnce(obsolete)
        .mockReturnValueOnce(fresh);
      live.openConversation.mockImplementation((_id, callback) => { void callback(null); return () => {}; });
      const wrapper = mount(DebugAgentDetail, {
        props: { sessionId: id, kind: 'conversation' },
        global: { stubs: { ConversationTimeline: true } },
      });
      const agents = live.openAgents.mock.calls[0]![0];
      await agents(null, 'first-ack');
      expect(wrapper.get('[data-testid="provider-wait"]').text()).toContain('Waiting for provider');
      const held = agents({ t: 'invalidate', resource: 'agent-membership', scope: 'card', card_id: 'project' }, 'first-ack');
      const signal: AbortSignal = api.getAgentSession.mock.calls[1]![1];
      expect(signal.aborted).toBe(false);
      sync.connectionState = 'offline';
      expect(signal.aborted).toBe(true);
      sync.connectionState = 'connected';
      await nextTick();
      expect(wrapper.get('[data-testid="provider-wait"]').text()).toContain('Last-known provider wait');

      await wrapper.get('.sv-fetch-btn').trigger('click');
      await flushPromises();
      expect(api.getAgentConversation).toHaveBeenCalledTimes(2);
      expect(api.getAgentSession).toHaveBeenCalledTimes(2);

      if (scenario === 'null before ack') {
        releaseObsolete({ session, provider_wait: null });
        await held;
        expect(wrapper.get('[data-testid="provider-wait"]').text()).toContain('Last-known provider wait');
      }
      const current = agents(null, 'replacement-ack');
      expect(api.getAgentSession).toHaveBeenCalledTimes(3);
      if (scenario !== 'null before ack') {
        releaseObsolete({ session, provider_wait: scenario === 'wait after ack' ? { ...wait, reason: 'availability', outage: null } : null });
        await held;
      }
      await nextTick();
      expect(wrapper.get('[data-testid="provider-wait"]').text()).toContain('Last-known provider wait');
      expect(wrapper.get('[data-testid="provider-wait"]').text()).toContain('Provider overloaded');
      expect(wrapper.get('[data-testid="provider-wait"]').text()).toContain('Latest failure: Provider overloaded');
      expect(useAgentStore().sessionSummaryRefreshing).toBe(true);
      releaseFresh({ session, provider_wait: null });
      await current;
      expect(wrapper.find('[data-testid="provider-wait"]').exists()).toBe(false);
      expect(useAgentStore().selectedDetail?.current).toBe(true);
      wrapper.unmount();
    },
  );

  it('labels failed acknowledged baselines as last-known and discards an old clear on owner switch', async () => {
    const id = 'agent:executor:project';
    const nextId = 'agent:planner:project';
    const reevaluate_at = '2026-01-01T00:01:00Z';
    const wait = { purpose: 'primary', reason: 'outage', reevaluate_at,
      outage: { attempts: 2, elapsed_ms: 30250, last_failure: 'transient_network', eligible_at: reevaluate_at } } satisfies AgentProviderWait;
    const session = {
      id, agent_name: 'executor', session_scope: 'card', card_id: 'project', compaction: null,
      started_at: '2026-01-01T00:00:00Z', status: 'active', activity: 'busy',
    } as const;
    let releaseClear!: (detail: AgentDetailResponse) => void;
    const clear = new Promise<AgentDetailResponse>((resolve) => { releaseClear = resolve; });
    api.getAgentSession.mockReset()
      .mockResolvedValueOnce({ session, provider_wait: wait })
      .mockRejectedValueOnce(new Error('baseline failed'))
      .mockResolvedValueOnce({ session, provider_wait: { ...wait, reevaluate_at: '2026-01-01T00:03:00Z',
        outage: { attempts: 3, elapsed_ms: 90500, last_failure: 'temporary_service', eligible_at: '2026-01-01T00:03:00Z' } } })
      .mockReturnValueOnce(clear)
      .mockResolvedValueOnce({ session: { ...session, id: nextId, agent_name: 'planner' }, provider_wait: { ...wait, reason: 'standard', outage: null } });
    live.openConversation.mockImplementation(() => () => {});
    const first = mount(DebugAgentDetail, { props: { sessionId: id, kind: 'conversation' } });
    const hint = live.openAgents.mock.calls[0]![0];
    await hint(null, 'first');
    sync.connectionState = 'offline';
    sync.connectionState = 'connected';
    await hint(null, 'reconnected');
    expect(first.get('[data-testid="provider-wait"]').text()).toContain('Last-known provider wait');
    expect(first.text()).toContain('Latest failure: Temporary network failure');
    expect(first.text()).toContain('Elapsed at observation: 30.25 s');
    expect(first.text()).toContain('baseline failed');
    const membership = { t: 'invalidate', resource: 'agent-membership', scope: 'card', card_id: 'project' } as const;
    await hint(membership, 'reconnected');
    expect(first.get('[data-testid="provider-wait"]').text()).toContain('Waiting for provider');
    expect(first.text()).toContain('Ordinary request · Provider outage');
    expect(first.text()).toContain('Latest failure: Service temporarily unavailable');
    expect(first.text()).toContain('Consecutive failed attempts: 3');
    expect(first.text()).not.toContain('Temporary network failure');
    expect(first.text()).not.toContain('baseline failed');

    const obsolete = hint(membership, 'reconnected');
    first.unmount();
    expect((api.getAgentSession.mock.calls[3]![1] as AbortSignal).aborted).toBe(true);
    const next = mount(DebugAgentDetail, { props: { sessionId: nextId, kind: 'conversation' } });
    await live.openAgents.mock.calls[1]![0](null, 'replacement-owner');
    releaseClear({ session, provider_wait: null });
    await obsolete;
    expect(next.get('[data-testid="provider-wait"]').text()).toContain(`Source session ${nextId}`);
    expect(next.get('[data-testid="provider-wait"]').text()).toContain('Waiting for provider');
    expect(next.get('[data-testid="provider-wait"]').text()).toContain('Retry delay');
    expect(next.text()).not.toContain('Pending outage');
    next.unmount();
  });

  it('wires acknowledged conversation loading and Reload through the selected conversation', async () => {
    const store = useAgentStore();
    const order: string[] = [];
    const begin = store.beginConversationSelection;
    const fetch = store.refetchConversation;
    const clear = store.clearConversationSelection;
    vi.spyOn(store, 'beginConversationSelection').mockImplementation((id) => {
      order.push('begin');
      return begin(id);
    });
    vi.spyOn(store, 'refetchConversation').mockImplementation((token) => {
      order.push('fetch');
      return fetch(token);
    });
    vi.spyOn(store, 'clearConversationSelection').mockImplementation((token) => {
      order.push('clear');
      clear(token);
    });
    const unregister = vi.fn(() => order.push('unregister'));
    live.openConversation.mockImplementation((_id, callback) => {
      order.push('subscribe');
      void callback(null);
      return unregister;
    });

    const wrapper = mount(DebugAgentDetail, {
      props: { sessionId: 'agent:executor:project', kind: 'conversation' },
      global: { stubs: { ConversationTimeline: true, ViewState: true, StatusBanner: true } },
    });
    await flushPromises();
    expect(order.slice(0, 3)).toEqual(['begin', 'subscribe', 'fetch']);
    expect(live.openConversation).toHaveBeenCalledWith(
      'agent:executor:project',
      expect.any(Function),
    );
    await wrapper.get('.sv-fetch-btn').trigger('click');
    await flushPromises();
    expect(api.getAgentConversation).toHaveBeenCalledTimes(2);

    const callback = live.openConversation.mock.calls[0][1] as () => Promise<void>;
    await callback();
    expect(api.getAgentConversation).toHaveBeenCalledTimes(3);
    wrapper.unmount();
    expect(order.slice(-2)).toEqual(['unregister', 'clear']);
    expect(store.selectedConversationSessionId).toBeNull();
  });

  it('binds the conditional scroll owner across initial loading, refresh and replacement only until departure', async () => {
    const id = 'agent:executor:project';
    const segment = '11111111-1111-4111-8111-111111111111';
    const replacement = '22222222-2222-4222-8222-222222222222';
    const first = { ...call('run_command', { command: 'npm test' }), session_id: id };
    const second = { ...entry('new', 'text', 'accepted arrival'), session_id: id };
    const response = (segment_id: string, rows: typeof first[]) => ({
      session_id: id, segment_id, segment_version: 1, segment_context: null, entries: rows,
      cursor: { segment_id, segment_version: 1, message_id: rows.at(-1)!.id },
    });
    let accept!: (value: unknown) => void;
    api.getAgentConversation.mockReturnValueOnce(new Promise(resolve => { accept = resolve; }));
    live.openConversation.mockImplementation(() => vi.fn());
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { template: '<div />' } }] });
    await router.push('/');
    await router.isReady();
    const wrapper = mount(DebugAgentDetail, { props: { sessionId: id, kind: 'conversation' }, global: { plugins: [router] } });
    const frame = live.openConversation.mock.calls[0][1];
    const loading = frame(null);
    await nextTick();
    expect(wrapper.find('.agent-debug-conversation').exists()).toBe(false);
    expect(wrapper.find('input[type="checkbox"]').exists()).toBe(false);
    const height = vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(1200);
    const viewport = vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(200);
    try {
      accept(response(segment, [first]));
      await loading;
      await flushPromises();
      const owner = wrapper.get('.agent-debug-conversation');
      const el = owner.element as HTMLElement;
      expect(el.scrollTop).toBe(1200);
      el.scrollTop = 995;
      await owner.trigger('scroll');
      await wrapper.get('.tool-chip-toggle').trigger('click');
      const hint = { t: 'invalidate', resource: 'conversation', id, segment_id: segment, segment_version: 1, visible_message_id: second.id };
      api.getAgentConversation.mockResolvedValueOnce(response(segment, [second]));
      await frame(hint);
      await flushPromises();
      expect(owner.text()).toContain(second.content);
      expect(wrapper.get('.agent-debug-jump-latest').text()).toContain('1 new');
      expect(wrapper.get('.tool-chip-toggle').attributes('aria-expanded')).toBe('true');
      api.getAgentConversation.mockRejectedValueOnce(new Error('Reload failed'));
      await wrapper.get('.sv-fetch-btn').trigger('click');
      await flushPromises();
      expect(wrapper.text()).toContain('Reload failed');
      expect(wrapper.get('.agent-debug-conversation').element).toBe(el);
      expect(el.scrollTop).toBe(995);
      api.getAgentConversation.mockResolvedValueOnce(response(replacement, [first, second]));
      await frame({ ...hint, segment_id: replacement });
      await flushPromises();
      expect(wrapper.get('.tool-chip-toggle').attributes('aria-expanded')).toBe('false');
      expect(wrapper.get('.agent-debug-jump-latest').text()).toBe('Jump to latest');
      expect(el.scrollTop).toBe(995);
      const jump = wrapper.get('.agent-debug-jump-latest').trigger('click');
      wrapper.unmount();
      await jump;
      await flushPromises();
      expect(el.scrollTop).toBe(995);
    } finally {
      height.mockRestore();
      viewport.mockRestore();
    }
  });

  it('owns exchange selection independently and renders accepted empty', async () => {
    const store = useAgentStore();
    const clear = vi.spyOn(store, 'clearLlmExchange');
    live.openLlmExchange.mockImplementation((_id, callback) => {
      void callback(null);
      return vi.fn();
    });
    const wrapper = mount(DebugAgentDetail, {
      props: { sessionId: 'agent:executor:project', kind: 'llmExchange' },
      global: { stubs: { CodeBlock: true, ViewState: false, StatusBanner: true } },
    });
    await flushPromises();
    expect(live.openConversation).not.toHaveBeenCalled();
    expect(live.openLlmExchange).toHaveBeenCalledWith(
      'agent:executor:project',
      expect.any(Function),
    );
    expect(api.getAgentLlmExchange).toHaveBeenCalledOnce();
    expect(wrapper.text()).toContain('No LLM exchange recorded');
    wrapper.unmount();
    expect(clear).toHaveBeenCalledOnce();
  });

  it('renders initial 401 as unavailable and refresh 401 as a warning beside accepted content', async () => {
    const store = useAgentStore();
    const unauthorized = new OperatorApiError('agents.conversation', 401, {
      statusCode: 401,
      error: 'Unauthorized',
    });
    let callback!: (frame: any) => Promise<void>;
    live.openConversation.mockImplementation((_id, value) => {
      callback = value;
      return vi.fn();
    });
    api.getAgentConversation.mockRejectedValueOnce(unauthorized);
    const initial = mount(DebugAgentDetail, {
      props: { sessionId: 'agent:executor:project', kind: 'conversation' },
    });
    await expect(callback(null)).rejects.toBe(unauthorized);
    await flushPromises();
    expect(initial.text()).toContain('Conversation unavailable');
    expect(initial.find('.agent-debug-conversation').exists()).toBe(false);
    initial.unmount();

    api.getAgentConversation
      .mockResolvedValueOnce({
        session_id: 'agent:executor:project',
        segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1,
        segment_context: null,
        entries: [],
        cursor: { segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1, message_id: null },
      })
      .mockRejectedValueOnce(unauthorized);
    const loaded = mount(DebugAgentDetail, {
      props: { sessionId: 'agent:executor:project', kind: 'conversation' },
    });
    await live.openAgents.mock.calls.at(-1)![0](null, 'acknowledged-detail');
    await callback(null);
    await flushPromises();
    expect(store.currentSession?.id).toBe('agent:executor:project');
    expect(store.sessionSummaryError).toBeNull();
    expect(store.sessionSummaryRefreshError).toBeNull();
    await expect(callback({
      t: 'invalidate',
      resource: 'conversation',
      id: 'agent:executor:project',
      segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1,
      visible_message_id: 'next',
    })).rejects.toBe(unauthorized);
    await flushPromises();
    expect(store.conversationError).toBeNull();
    expect(store.conversationRefreshError).toBe('Unauthorized');
    expect(loaded.text()).toContain('Unauthorized');
    expect(loaded.text()).not.toContain('Conversation unavailable');
    expect(loaded.find('.agent-debug-conversation').exists()).toBe(true);
    loaded.unmount();
  });

  it('contains no prop/list synchronization watcher', () => {
    expect(source).not.toContain('watch(');
    expect(source).not.toContain('fetchSessions');
    expect(source).toContain("props.kind === 'conversation' ? useSelectedConversation(props.sessionId) : null");
    expect(source).not.toContain('beginConversationSelection');
    expect(source).not.toContain('openConversation(');
  });

  it('uses the shared combined exchange with both source anchors and intervening prose without extra fetch', async () => {
    const id = 'agent:executor:project';
    const rows = [call('edit', { path: 'src/main.ts', old_string: 'before', new_string: 'after' }), entry('correction', 'text', 'Replace only this string'), result('edit', { path: 'src/main.ts', replacements: 1, bytes: 42, edited: true }, { round_id: 'r-user-0000000000000000000000000000000b' })].map((row) => ({ ...row, session_id: id }));
    api.getAgentConversation.mockResolvedValue({ session_id: id, segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1, segment_context: null, entries: rows, cursor: { segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1, message_id: rows[2].id } });
    live.openConversation.mockImplementation((_id, callback) => { void callback(null); return vi.fn(); });
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { template: '<div />' } }] });
    await router.push('/'); await router.isReady();
    const wrapper = mount(DebugAgentDetail, { props: { sessionId: id, kind: 'conversation' }, global: { plugins: [router] } });
    await flushPromises();
    expect(wrapper.findAll('[data-entry-id]').map((row) => row.attributes('data-entry-id'))).toEqual(['correction']);
    const chips = wrapper.findAll('.tool-chip');
    expect(chips).toHaveLength(1);
    expect(chips[0].text()).toContain('Replace text');
    expect(chips[0].text()).toContain('Applied · 1 replacements');
    expect(chips[0].text()).toContain('Result recorded later');
    await chips[0].find('button.tool-chip-toggle').trigger('click');
    expect(wrapper.findAll('[data-entry-id]').map((row) => row.attributes('data-entry-id'))).toEqual([rows[0].id, rows[2].id, 'correction']);
    expect(wrapper.get('.tool-request').text()).toContain(rows[0].round_id);
    expect(wrapper.get('.tool-request').text()).toContain(rows[0].timestamp);
    expect(wrapper.get('.tool-result').text()).toContain(rows[2].round_id);
    expect(wrapper.get('.tool-result').text()).toContain(rows[2].timestamp);
    expect(chips[0].text()).toContain('1 retained entries between request and result');
    expect(chips[0].text()).toContain('Supplied old string');
    expect(chips[0].text()).toContain('before');
    expect((chips[0].get('.tool-request .safe-original').element as HTMLDetailsElement).open).toBe(false);
    expect((chips[0].get('.tool-result .safe-original').element as HTMLDetailsElement).open).toBe(false);
    expect(api.getAgentConversation).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });
});
