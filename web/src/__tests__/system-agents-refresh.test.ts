import { createPinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SystemView from '../views/SystemView.vue';
import { getAgentSession, listAgentSessions, OperatorApiError } from '../api/client';
import type { AgentSession } from '../api/types';
import { useAgentStore } from '../stores/agents';
import type { LeaseInvalidation } from '../sync/client';

vi.mock('../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/client')>()),
  listAgentSessions: vi.fn(),
  getAgentSession: vi.fn(),
}));
// Register without acknowledging: only an explicit click or delivered hint starts work.
const openAgents = vi.hoisted(() => vi.fn((_callback: (frame: LeaseInvalidation) => Promise<void>) => vi.fn()));
vi.mock('../stores/sync', () => ({
  useSyncStore: () => ({ openAgents }),
}));

const analyst = {
  id: 'agent:analyst:global', agent_name: 'analyst', session_scope: 'global',
  card_id: null, compaction: null, started_at: '2026-10-01T00:00:00.000Z',
  status: 'inactive', activity: 'idle',
} as const;
const oversight = { ...analyst, id: 'agent:oversight:global', agent_name: 'oversight' } as const;
const sidebar = 'aside[aria-label="Persisted agent sessions"]';
const denied = () => new OperatorApiError('agents.list', 401, { error: 'Unauthorized', statusCode: 401 });

function holdNextList() {
  let resolve!: (value: { sessions: AgentSession[] }) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<{ sessions: AgentSession[] }>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  vi.mocked(listAgentSessions).mockReturnValueOnce(promise);
  return { resolve, reject };
}

async function mountParticipants(pinia = createPinia()) {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/system', name: 'system', component: SystemView }] });
  await router.push('/system?section=participants');
  await router.isReady();
  const wrapper = mount(SystemView, {
    global: { plugins: [pinia, router], stubs: { DebugAgentDetail: true } },
  });
  const button = () => wrapper.get<HTMLButtonElement>('.system-content .sv-fetch-btn');
  async function refresh() {
    await button().trigger('click');
    await flushPromises();
  }
  function expectRecovered() {
    expect(wrapper.findAll(`${sidebar} .agent-debug-session`)).toHaveLength(1);
    expect(wrapper.get(`${sidebar} .selected [title]`).attributes('title')).toBe(oversight.id);
    expect(wrapper.find('.system-content .view-state, .system-content .status-banner').exists()).toBe(false);
    expect(button().element.disabled).toBe(false);
  }
  return { wrapper, router, button, refresh, expectRecovered, store: useAgentStore(pinia) };
}

describe('System participant refresh event boundary', () => {
  beforeEach(() => {
    openAgents.mockClear();
    vi.mocked(listAgentSessions).mockReset();
    vi.mocked(getAgentSession).mockReset();
  });

  it('retains explicit Oversight selection when an Analyst membership hint updates the global partition', async () => {
    const { wrapper, store, refresh } = await mountParticipants();
    vi.mocked(listAgentSessions).mockResolvedValueOnce({ sessions: [analyst, oversight] });
    await refresh();
    await wrapper.get(`${sidebar} [title="${oversight.id}"]`).trigger('click');
    const updated = { ...analyst, started_at: '2026-10-01T01:00:00.000Z', status: 'active', activity: 'busy' } as const;
    vi.mocked(getAgentSession).mockResolvedValueOnce({
      session: updated,
      provider_wait: { purpose: 'primary', reason: 'overload', reevaluate_at: '2026-10-01T01:01:00.000Z',
        outage: { attempts: 1, elapsed_ms: 0, last_failure: 'server_overloaded', eligible_at: '2026-10-01T01:01:00.000Z' } },
    });
    await openAgents.mock.calls[0][0]({ t: 'invalidate', resource: 'agent-membership', scope: 'global-session', session_id: analyst.id });
    await flushPromises();
    expect(wrapper.get(`${sidebar} .selected [title]`).attributes('title')).toBe(oversight.id);
    expect(store.sessions).toContainEqual(oversight);
    expect(store.sessions).toContainEqual(updated);
    expect(store.selectedDetail).toBeNull();
    wrapper.unmount();
  });

  it.each([false, true])('retains store-owned failure feedback (baseline loaded: %s)', async (loaded) => {
    const { wrapper, store, refresh, button } = await mountParticipants();
    if (loaded) {
      vi.mocked(listAgentSessions).mockResolvedValueOnce({ sessions: [analyst] });
      await refresh();
    }
    vi.mocked(listAgentSessions).mockRejectedValueOnce(new Error('inventory read failed'));
    await refresh();
    expect(wrapper.text()).toContain('inventory read failed');
    expect(loaded ? store.sessionsRefreshError : store.sessionsError).toBe('inventory read failed');
    expect(store.sessions).toEqual(loaded ? [analyst] : []);
    expect(button().element.disabled).toBe(false);
    if (loaded) expect(wrapper.get(sidebar).text()).toContain(analyst.id);
    else expect(wrapper.text()).toContain('Failed to load agent conversations');
    wrapper.unmount();
  });

  it('hides even an accepted inventory on denial and restores the winning selection on manual retry', async () => {
    const { wrapper, refresh, button, expectRecovered } = await mountParticipants();
    vi.mocked(listAgentSessions).mockResolvedValueOnce({ sessions: [analyst] }).mockRejectedValueOnce(denied());
    await refresh();
    expect(wrapper.get(sidebar).text()).toContain(analyst.id);
    await refresh();
    expect(wrapper.text()).toContain('Agent sessions unavailable');
    expect(wrapper.find(sidebar).exists()).toBe(false);
    expect(button().element.disabled).toBe(false);
    const retry = holdNextList();
    await refresh();
    expect(listAgentSessions).toHaveBeenCalledTimes(3);
    expect(button().element.disabled).toBe(true);
    expect(wrapper.find(sidebar).exists()).toBe(false);
    expect(wrapper.text()).toContain('Agent sessions unavailable');
    retry.resolve({ sessions: [oversight] });
    await flushPromises();
    expectRecovered();
    wrapper.unmount();
  });

  it.each([
    { departure: 'switch', loaded: false },
    { departure: 'switch', loaded: true },
    { departure: 'unmount', loaded: false },
    { departure: 'unmount', loaded: true },
  ])('releases pending inventory on $departure (baseline loaded: $loaded)', async ({ departure, loaded }) => {
    const pinia = createPinia();
    let view = await mountParticipants(pinia);
    expect(openAgents).toHaveBeenCalledTimes(1);
    const unregister = openAgents.mock.results[0].value;
    if (loaded) {
      vi.mocked(listAgentSessions).mockResolvedValueOnce({ sessions: [analyst] });
      await view.refresh();
    }
    vi.mocked(listAgentSessions).mockRejectedValueOnce(loaded ? new Error('old warning') : denied());
    await view.refresh();
    expect(view.wrapper.text()).toContain(loaded ? 'old warning' : 'Agent sessions unavailable');
    const old = holdNextList();
    await view.refresh();
    const calls = loaded ? 3 : 2;
    expect(listAgentSessions).toHaveBeenCalledTimes(calls);
    const signal = vi.mocked(listAgentSessions).mock.lastCall?.[0];
    expect(view.button().element.disabled).toBe(true);
    expect(view.wrapper.text()).toContain(loaded ? 'Refreshing agent sessions' : 'Loading agent conversations');
    if (loaded) expect(view.wrapper.get(sidebar).text()).toContain(analyst.id);
    if (departure === 'switch') await view.router.push('/system');
    else view.wrapper.unmount();
    await flushPromises();
    expect(unregister).toHaveBeenCalledTimes(1);
    expect(signal?.aborted).toBe(true);

    if (departure === 'switch') await view.router.push('/system?section=participants');
    else view = await mountParticipants(pinia);
    await flushPromises();
    expect(openAgents).toHaveBeenCalledTimes(2);
    expect(listAgentSessions).toHaveBeenCalledTimes(calls);
    expect(view.button().element.disabled).toBe(false);
    expect(view.wrapper.get(sidebar).findAll('.agent-debug-session')).toHaveLength(0);
    expect(view.wrapper.find('.system-content .view-state, .system-content .status-banner').exists()).toBe(false);

    const replacement = holdNextList();
    await view.refresh();
    expect(listAgentSessions).toHaveBeenCalledTimes(calls + 1);
    const settleOld = () => loaded ? old.resolve({ sessions: [analyst] }) : old.reject(denied());
    if (departure === 'switch') {
      settleOld();
      await flushPromises();
      expect(view.store.sessions).toEqual([]);
      expect(view.store.sessionsUnauthorized).toBe(false);
    }
    expect(view.button().element.disabled).toBe(true);
    expect(view.wrapper.text()).toContain('Loading agent conversations');
    replacement.resolve({ sessions: [oversight] });
    await flushPromises();
    view.expectRecovered();
    if (departure === 'unmount') {
      settleOld();
      await flushPromises();
      view.expectRecovered();
    }
    view.wrapper.unmount();
  });
});
