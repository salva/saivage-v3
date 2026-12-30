import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { reactive } from 'vue';
import { createMemoryHistory } from 'vue-router';
import CockpitView from '../../views/CockpitView.vue';
import ParticipantRail from '../../components/cockpit/ParticipantRail.vue';
import { createOperatorRouter } from '../../router';
import { useCardStore } from '../../stores/cards';
import { useCardAgentSessionsStore } from '../../stores/cardAgentSessions';
import { useWorkspaceRouteStore } from '../../stores/workspaceRoute';
import { OperatorApiError } from '../../api/client';
import type { OperatorApiSuccess } from '../../api/contracts';
import { agentSession, cardDetail, hierarchyParent, hierarchyRecord, cyclicCodePresentation } from './fixtures';

const api = vi.hoisted(() => ({
  getAgentSession: vi.fn(),
  getCard: vi.fn(),
  getCardChildren: vi.fn(),
  getCardAgentSessions: vi.fn(),
  getWorkflowPresentation: vi.fn(),
  listCardHistory: vi.fn(),
  listEvents: vi.fn(),
  listCardRecords: vi.fn(),
}));

vi.mock('../../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/client')>()),
  getAgentSession: api.getAgentSession,
  getCard: api.getCard,
  getCardChildren: api.getCardChildren,
  getCardAgentSessions: api.getCardAgentSessions,
  getWorkflowPresentation: api.getWorkflowPresentation,
  listCardHistory: api.listCardHistory,
  listEvents: api.listEvents,
  listCardRecords: api.listCardRecords,
}));

const openMembership = vi.hoisted(() => vi.fn<(id: string, callback: () => Promise<void>) => () => void>());

function mockSync() {
  return reactive({ connectionState: 'connected', openCardAgentSessions: openMembership });
}
let sync: ReturnType<typeof mockSync>;
vi.mock('../../stores/sync', () => ({ useSyncStore: () => sync }));
beforeEach(() => { sync = mockSync(); });

const entryId = '11111111-1111-4111-8111-111111111111';
const conversations = '/cards/card-a?facet=conversations';
type Membership = OperatorApiSuccess<'agents.cardSessions'>;

function membership(...sessions: Membership['sessions']): Membership {
  return { card_id: 'card-a', sessions };
}

function controlMembership() {
  const leases: { id: string; observe: () => Promise<void>; close: ReturnType<typeof vi.fn> }[] = [];
  openMembership.mockImplementation((id, observe) => {
    const close = vi.fn();
    leases.push({ id, observe, close });
    return close;
  });
  return leases;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((accept, fail) => { resolve = accept; reject = fail; });
  return { promise, resolve, reject };
}

async function settle(): Promise<void> {
  await flushPromises();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await flushPromises();
}

function installDefaults(): void {
  openMembership.mockImplementation((_id, observe) => {
    void observe();
    return () => {};
  });
  api.getAgentSession.mockImplementation(async (id: string) => ({ session: agentSession(id), provider_wait: null }));
  api.getCard.mockImplementation(async (id: string) => ({ card: cardDetail(id, { title: `Title ${id}` }) }));
  api.getCardChildren.mockImplementation(async (id: string) => {
    if (id === 'project') return {
      parent: hierarchyParent('project', { title: 'Project' }),
      children: [hierarchyRecord('card-a', { title: 'Card A' }), hierarchyRecord('card-b', { title: 'Card B' })],
    };
    return { parent: hierarchyParent(id), children: [] };
  });
  api.getCardAgentSessions.mockImplementation(async (card_id: string) => ({ card_id, sessions: [] }));
  api.listCardHistory.mockResolvedValue({ card_id: 'card-a', versions: [] });
  api.listEvents.mockResolvedValue({ events: [], total: 0 });
  api.getWorkflowPresentation.mockImplementation(async (cardType: string) => ({ ...cyclicCodePresentation(), card_type: cardType }));
  api.listCardRecords.mockImplementation(async (cardId: string) => ({
    card_id: cardId,
    records: [{ name: 'brief.md', format: 'markdown', schema: 'card-brief.v1', bootstrap: true, current: null }],
  }));
}

async function mountRoute(path: string) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const router = createOperatorRouter(createMemoryHistory());
  await router.push(path);
  await router.isReady();
  useWorkspaceRouteStore(pinia).registerRouterListener(router);
  await useCardStore(pinia).ensureRoot();
  const wrapper = mount(CockpitView, {
    global: {
      plugins: [pinia, router],
      stubs: {
        AgentConversationView: {
          props: ['sessionId', 'entryId'],
          template: '<div data-testid="exact-reader" :data-session="sessionId" :data-entry="entryId" />',
        },
      },
    },
  });
  await settle();
  return { wrapper, router, pinia };
}

async function mountUnselectedRail() {
  const leases = controlMembership();
  const { wrapper, router, pinia } = await mountRoute(conversations);
  const replace = vi.spyOn(router, 'replace');
  const rail = () => wrapper.get('.participant-rail');
  const scope = useCardAgentSessionsStore(pinia).scope('card-a');
  function expectUnselected(reads: number, rows: string[] = []) {
    expect(api.getCardAgentSessions).toHaveBeenCalledTimes(reads);
    expect(replace).not.toHaveBeenCalled();
    expect(router.currentRoute.value.fullPath).toBe(conversations);
    expect(api.getAgentSession).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="exact-reader"]').exists()).toBe(false);
    expect(leases).toHaveLength(1);
    expect(leases[0]!.close).not.toHaveBeenCalled();
    expect(rail().findAll('button.rail-session').map(row => row.attributes('title'))).toEqual(rows);
  }
  async function expectSelected(session: Membership['sessions'][number], reads: number) {
    expect(leases.map(lease => lease.id)).toEqual(['card-a', 'card-a']);
    expect(leases[0]!.close).toHaveBeenCalledTimes(1);
    expect(api.getCardAgentSessions).toHaveBeenCalledTimes(reads);
    api.getCardAgentSessions.mockResolvedValueOnce(membership(session));
    await leases[1]!.observe();
    await flushPromises();
    expect(api.getCardAgentSessions).toHaveBeenCalledTimes(reads + 1);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(router.currentRoute.value.fullPath).toBe(`/agents/${session.id}`);
    expect(api.getAgentSession).toHaveBeenCalledExactlyOnceWith(session.id, expect.any(AbortSignal));
    expect(wrapper.get('[data-testid="exact-reader"]').attributes('data-session')).toBe(session.id);
    expect(rail().get('button.rail-session[aria-pressed="true"]').attributes('title')).toBe(session.id);
  }
  return { wrapper, rail, scope, observe: leases[0]!.observe, expectUnselected, expectSelected };
}

function membershipNotFound() {
  return new OperatorApiError('agents.cardSessions', 404, { error: 'Card not found', cardId: 'card-a' });
}

describe('shared cockpit conversation navigation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installDefaults();
  });

  it('follows the visible membership lease across Overview, the rail and back despite a late baseline', async () => {
    const leases = controlMembership();
    const old = deferred<Membership>();
    const current = deferred<Membership>();
    const reviewer = agentSession('agent:reviewer:card-a');
    const executor = agentSession('agent:executor:card-a', { status: 'active', activity: 'busy' });
    const { wrapper, router } = await mountRoute('/cards/card-a');
    api.getCardAgentSessions.mockReturnValueOnce(old.promise);
    const obsolete = leases[0]!.observe();
    const signal = api.getCardAgentSessions.mock.calls[0]![1];
    await router.push(conversations);
    await settle();
    expect(leases[0]!.close).toHaveBeenCalledTimes(1);
    expect(signal.aborted).toBe(true);

    api.getCardAgentSessions.mockReturnValueOnce(current.promise);
    const baseline = leases[1]!.observe();
    current.resolve(membership(reviewer));
    await baseline;
    await settle();
    const buttons = () => wrapper.findAll('button.rail-session').map((button) => button.attributes('title'));
    expect(buttons()).toEqual([reviewer.id]);
    old.resolve(membership(executor));
    await obsolete;
    await settle();
    expect(buttons()).toEqual([reviewer.id]);
    expect(router.currentRoute.value.fullPath).toBe(conversations);

    api.getCardAgentSessions.mockResolvedValueOnce(membership(executor));
    await leases[1]!.observe();
    await settle();
    expect(buttons()).toEqual([executor.id]);
    expect(wrapper.get('.rail-session-liveness').attributes('data-liveness')).toBe('active-busy');
    expect(router.currentRoute.value.fullPath).toBe(conversations);

    await router.push('/cards/card-a');
    await settle();
    expect(leases[1]!.close).toHaveBeenCalledTimes(1);
    expect(wrapper.find('.overview-sessions').exists()).toBe(false);
    api.getCardAgentSessions.mockResolvedValueOnce(membership(reviewer));
    await leases[2]!.observe();
    await settle();
    const links = () => wrapper.findAll('.overview-sessions a').map((link) => link.attributes('href'));
    expect(links()).toEqual([`/agents/${reviewer.id}`]);
    api.getCardAgentSessions.mockResolvedValueOnce(membership(executor));
    await leases[2]!.observe();
    await settle();
    expect(links()).toEqual([`/agents/${executor.id}`]);
    expect(leases.map(({ id }) => id)).toEqual(['card-a', 'card-a', 'card-a']);
    wrapper.unmount();
    expect(leases[2]!.close).toHaveBeenCalledTimes(1);
  });

  it('replaces populated membership on entry to Evidence and again on returning to Conversations', async () => {
    const leases = controlMembership();
    const { wrapper, router } = await mountRoute(conversations);
    const reviewer = agentSession('agent:reviewer:card-a');
    const executor = agentSession('agent:executor:card-a');
    api.getCardAgentSessions.mockResolvedValueOnce(membership(reviewer));
    await leases[0]!.observe();
    await settle();
    expect(wrapper.get('.rail-session').attributes('title')).toBe(reviewer.id);
    await router.push('/cards/card-a?facet=evidence');
    await settle();
    expect(leases[0]!.close).toHaveBeenCalledTimes(1);
    api.getCardAgentSessions.mockResolvedValueOnce(membership(executor));
    await leases[1]!.observe();
    await settle();
    expect(wrapper.find(`.evidence-record-name [title="${executor.id}"]`).exists()).toBe(true);
    expect(wrapper.find(`.evidence-record-name [title="${reviewer.id}"]`).exists()).toBe(false);
    await router.push(conversations);
    await settle();
    expect(leases[1]!.close).toHaveBeenCalledTimes(1);
    expect(wrapper.get('.participant-rail').text()).toContain('Loading card sessions');
    api.getCardAgentSessions.mockResolvedValueOnce(membership(reviewer));
    await leases[2]!.observe();
    await settle();
    expect(wrapper.findAll('.rail-session').map((row) => row.attributes('title'))).toEqual([reviewer.id]);
    wrapper.unmount();
  });

  it.each([
    ['/cards/card-a', 'Loading card sessions'],
    [conversations, 'Loading card sessions'],
    ['/cards/card-a?facet=evidence', 'Reading card sessions'],
  ] as const)('waits for the callback and its successful empty response at %s', async (path, loading) => {
    const leases = controlMembership();
    const { wrapper, router } = await mountRoute(path);
    function expectPending() {
      expect(wrapper.text()).toContain(loading);
      expect(wrapper.text()).not.toContain('No published sessions');
      expect(router.currentRoute.value.fullPath).toBe(path);
      expect(api.getAgentSession).not.toHaveBeenCalled();
    }
    expect(api.getCardAgentSessions).not.toHaveBeenCalled();
    expectPending();
    const read = deferred<Membership>();
    api.getCardAgentSessions.mockReturnValueOnce(read.promise);
    const baseline = leases[0]!.observe();
    await settle();
    expect(api.getCardAgentSessions).toHaveBeenCalledExactlyOnceWith('card-a', expect.any(AbortSignal));
    expectPending();
    read.resolve(membership());
    await baseline;
    await settle();
    expect(wrapper.text()).toContain('No published sessions');
    expect(wrapper.text()).not.toContain(loading);
    if (path === conversations) {
      const active = agentSession('agent:executor:card-a', { status: 'active', activity: 'busy' });
      api.getCardAgentSessions.mockResolvedValueOnce(membership(active));
      await leases[0]!.observe();
      await settle();
      expect(wrapper.get('.rail-session').attributes('title')).toBe(active.id);
      expect(router.currentRoute.value.fullPath).toBe(path);
    }
    wrapper.unmount();
  });

  it.each([
    new OperatorApiError('agents.cardSessions', 404, { error: 'Card not found', cardId: 'card-a' }),
    new Error(''),
    new DOMException('read interrupted', 'AbortError'),
  ])('shows failed membership as unavailable and focuses once after Retry: %s', async (failure) => {
    const leases = controlMembership();
    const { wrapper, router } = await mountRoute(conversations);
    const replace = vi.spyOn(router, 'replace');
    api.getCardAgentSessions.mockRejectedValueOnce(failure);
    await leases[0]!.observe();
    await settle();
    const rail = wrapper.get('.participant-rail');
    expect(rail.text()).toContain('Card sessions unavailable');
    expect(rail.text()).not.toContain('No published sessions');
    expect(replace).not.toHaveBeenCalled();
    const sole = agentSession('agent:executor:card-a', { status: 'active', activity: 'busy' });
    api.getCardAgentSessions.mockResolvedValueOnce(membership(sole));
    await rail.get('button').trigger('click');
    await settle();
    expect(router.currentRoute.value.fullPath).toBe(`/agents/${sole.id}`);
    expect(wrapper.get('[data-testid="exact-reader"]').attributes('data-session')).toBe(sole.id);
    expect(replace).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it.each([
    { source: 'card hint after a 404', afterFailure: true, oldActive: true },
    { source: 'first baseline', afterFailure: false, oldActive: false },
  ])('ignores a late $source before reconnect acknowledgement', async ({ afterFailure, oldActive }) => {
    const { wrapper, rail, observe, expectUnselected, expectSelected } = await mountUnselectedRail();
    const reviewer = agentSession('agent:reviewer:card-a', { status: 'active', activity: 'busy' });
    const executor = agentSession('agent:executor:card-a', { status: 'active', activity: 'busy' });
    const failure = membershipNotFound();
    if (afterFailure) {
      api.getCardAgentSessions.mockRejectedValueOnce(failure);
      await observe();
      await flushPromises();
      expect(rail().text()).toContain('Card sessions unavailable');
    }
    const reads = afterFailure ? 2 : 1;
    const old = deferred<Membership>();
    api.getCardAgentSessions.mockReturnValueOnce(old.promise);
    const obsolete = observe();
    const signal = api.getCardAgentSessions.mock.calls[reads - 1]![1];
    sync.connectionState = 'connecting';
    const abortedOnLoss = signal.aborted;
    sync.connectionState = 'connected';
    old.resolve(oldActive ? membership(reviewer) : membership());
    await obsolete;
    await flushPromises();
    expectUnselected(reads);
    expect(rail().text()).not.toContain('No published sessions');
    if (afterFailure) {
      expect(rail().text()).toContain('Card sessions unavailable');
      expect(rail().text()).toContain(failure.message);
      expect(rail().get('button').text()).toBe('Retry');
    } else {
      expect(rail().text()).toContain('Loading card sessions');
      expect(rail().text()).not.toContain('Card sessions unavailable');
    }
    expect(abortedOnLoss).toBe(true);

    api.getCardAgentSessions.mockResolvedValueOnce(oldActive ? membership() : membership(executor));
    await observe();
    await flushPromises();
    if (oldActive) {
      expectUnselected(reads + 1);
      expect(rail().text()).toContain('No published sessions');
      api.getCardAgentSessions.mockResolvedValueOnce(membership(executor));
      await observe();
      await flushPromises();
      expectUnselected(reads + 2, [executor.id]);
    } else {
      await expectSelected(executor, reads + 1);
    }
    wrapper.unmount();
  });

  it('keeps accepted rows and the spent focus decision across an obsolete 404 and reconnect', async () => {
    const { wrapper, rail, scope, observe, expectUnselected } = await mountUnselectedRail();
    const reviewer = agentSession('agent:reviewer:card-a');
    const executor = agentSession('agent:executor:card-a', { status: 'active', activity: 'busy' });
    api.getCardAgentSessions.mockResolvedValueOnce(membership(reviewer));
    await observe();
    await flushPromises();
    expectUnselected(1, [reviewer.id]);
    const old = deferred<Membership>();
    api.getCardAgentSessions.mockReturnValueOnce(old.promise);
    const obsolete = observe();
    expect(scope.refreshing).toBe(true);
    sync.connectionState = 'connecting';
    sync.connectionState = 'connected';
    expect.soft(scope.refreshing).toBe(false);
    old.reject(membershipNotFound());
    await obsolete;
    await flushPromises();
    expectUnselected(2, [reviewer.id]);
    expect(rail().text()).not.toContain('Card sessions unavailable');
    expect(scope.refreshing).toBe(false);
    expect(api.getCardAgentSessions.mock.calls[1]![1].aborted).toBe(true);
    api.getCardAgentSessions.mockResolvedValueOnce(membership(executor));
    await observe();
    await flushPromises();
    expectUnselected(3, [executor.id]);
    wrapper.unmount();
  });

  it('retires a connecting Retry on open and keeps the replacement pending until its own failure', async () => {
    const { wrapper, rail, scope, observe, expectUnselected, expectSelected } = await mountUnselectedRail();
    api.getCardAgentSessions.mockRejectedValueOnce(new Error('initial failure'));
    await observe();
    await flushPromises();
    sync.connectionState = 'connecting';
    const retry = deferred<Membership>();
    api.getCardAgentSessions.mockReturnValueOnce(retry.promise);
    await rail().get('button').trigger('click');
    const signal = api.getCardAgentSessions.mock.calls[1]![1];
    expect(signal.aborted).toBe(false);
    expect(rail().text()).toContain('Loading card sessions');
    sync.connectionState = 'connected';
    await flushPromises();
    expectUnselected(2);
    expect.soft(signal.aborted).toBe(true);
    expect.soft(rail().text()).toContain('initial failure');
    expect.soft(rail().text()).toContain('Retry');
    const current = deferred<Membership>();
    api.getCardAgentSessions.mockReturnValueOnce(current.promise);
    const baseline = observe();
    retry.resolve(membership(agentSession('agent:reviewer:card-a', { status: 'active', activity: 'busy' })));
    await flushPromises();
    expectUnselected(3);
    expect(scope.loading).toBe(true);
    expect(rail().text()).toContain('Loading card sessions');
    expect(rail().text()).not.toContain('No published sessions');
    expect(rail().text()).not.toContain('Card sessions unavailable');
    current.reject(new Error('replacement failed'));
    await baseline;
    await flushPromises();
    expectUnselected(3);
    expect(rail().text()).toContain('replacement failed');
    const executor = agentSession('agent:executor:card-a', { status: 'active', activity: 'busy' });
    api.getCardAgentSessions.mockResolvedValueOnce(membership(executor));
    await rail().get('button').trigger('click');
    await flushPromises();
    await expectSelected(executor, 4);
    wrapper.unmount();
  });

  it('does not spend the first successful focus decision on a superseded Retry', async () => {
    const leases = controlMembership();
    const { wrapper, router } = await mountRoute(conversations);
    api.getCardAgentSessions.mockRejectedValueOnce(new Error('offline'));
    await leases[0]!.observe();
    await settle();
    const retry = deferred<Membership>();
    const winner = deferred<Membership>();
    api.getCardAgentSessions.mockReturnValueOnce(retry.promise).mockReturnValueOnce(winner.promise);
    await wrapper.get('.participant-rail button').trigger('click');
    const refresh = leases[0]!.observe();
    expect(api.getCardAgentSessions.mock.calls[1]![1].aborted).toBe(true);
    retry.resolve(membership(agentSession('agent:reviewer:card-a', { status: 'active', activity: 'busy' })));
    await settle();
    expect(router.currentRoute.value.fullPath).toBe(conversations);
    expect(api.getAgentSession).not.toHaveBeenCalled();
    const sole = agentSession('agent:executor:card-a', { status: 'active', activity: 'busy' });
    winner.resolve(membership(sole));
    await refresh;
    await settle();
    expect(router.currentRoute.value.fullPath).toBe(`/agents/${sole.id}`);
    wrapper.unmount();
  });

  it('aborts pending rail reads on card changes and final unmount, with fresh membership on return', async () => {
    const leases = controlMembership();
    const { wrapper, router } = await mountRoute(conversations);
    const replace = vi.spyOn(router, 'replace');
    const old = deferred<Membership>();
    api.getCardAgentSessions.mockReturnValueOnce(old.promise);
    const first = leases[0]!.observe();
    await router.push('/cards/card-b?facet=conversations');
    await settle();
    expect(leases[0]!.close).toHaveBeenCalledTimes(1);
    expect(api.getCardAgentSessions.mock.calls[0]![1].aborted).toBe(true);
    const member = agentSession('agent:reviewer:card-b');
    api.getCardAgentSessions.mockResolvedValueOnce({ card_id: 'card-b', sessions: [member] });
    await leases[1]!.observe();
    await settle();
    expect(wrapper.get('.rail-session').attributes('title')).toBe(member.id);
    await router.push(conversations);
    await settle();
    expect(leases[1]!.close).toHaveBeenCalledTimes(1);
    expect(leases.map(({ id }) => id)).toEqual(['card-a', 'card-b', 'card-a']);
    const final = deferred<Membership>();
    api.getCardAgentSessions.mockReturnValueOnce(final.promise);
    const last = leases[2]!.observe();
    const active = agentSession('agent:executor:card-a', { status: 'active', activity: 'busy' });
    old.resolve(membership(active));
    await first;
    await settle();
    expect(wrapper.get('.participant-rail').text()).toContain('Loading card sessions');
    expect(wrapper.find('.rail-session').exists()).toBe(false);
    expect(router.currentRoute.value.fullPath).toBe(conversations);
    wrapper.unmount();
    expect(leases[2]!.close).toHaveBeenCalledTimes(1);
    expect(api.getCardAgentSessions.mock.calls[2]![1].aborted).toBe(true);
    final.resolve(membership(active));
    await last;
    await settle();
    expect(api.getAgentSession).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  it('renders a direct exact card session in the shared cockpit with five tabs and one entry-preserving reader', async () => {
    const sessionId = 'agent:reviewer:card-a';
    api.getCardAgentSessions.mockResolvedValue({ sessions: [agentSession(sessionId)] });
    const { wrapper, router } = await mountRoute(`/agents/${sessionId}?entry=${entryId}`);

    expect(router.currentRoute.value.fullPath).toBe(`/agents/${sessionId}?entry=${entryId}`);
    expect(wrapper.findAll('[data-testid="route-cockpit"]')).toHaveLength(1);
    expect(wrapper.get('[data-testid="cockpit-facet-nav"]').text()).toContain('Overview');
    expect(wrapper.get('[data-testid="cockpit-facet-nav"]').text()).toContain('Records & History');
    expect(wrapper.findAll('.cockpit-facet-link')).toHaveLength(5);
    expect(wrapper.get('.cockpit-facet-link.active').text()).toBe('Conversations');
    expect(wrapper.findAll('[data-testid="exact-reader"]')).toHaveLength(1);
    expect(wrapper.get('[data-testid="exact-reader"]').attributes()).toMatchObject({
      'data-session': sessionId,
      'data-entry': entryId,
    });
    wrapper.unmount();
  });

  it('does not auto-replace an explicitly addressed inactive session', async () => {
    const selected = 'agent:reviewer:card-a';
    api.getCardAgentSessions.mockResolvedValue({ sessions: [
      agentSession('agent:executor:card-a', { status: 'active', activity: 'busy' }),
      agentSession(selected),
    ] });
    const { wrapper, router } = await mountRoute(`/agents/${selected}`);
    await settle();

    expect(router.currentRoute.value.fullPath).toBe(`/agents/${selected}`);
    expect(wrapper.get('[data-testid="exact-reader"]').attributes('data-session')).toBe(selected);
    wrapper.unmount();
  });

  it('rejects malformed and missing exact sessions without card lookup or replacement search', async () => {
    const malformed = await mountRoute('/agents/not-an-agent');
    expect(malformed.wrapper.find('[data-testid="session-invalid"]').exists()).toBe(true);
    expect(api.getAgentSession).not.toHaveBeenCalled();
    expect(api.getCard).not.toHaveBeenCalled();
    malformed.wrapper.unmount();

    vi.clearAllMocks();
    installDefaults();
    api.getAgentSession.mockRejectedValue(new OperatorApiError('agents.detail', 404, { error: 'Agent session not found' }));
    const missing = await mountRoute('/agents/agent:executor:card-a');
    expect(missing.wrapper.text()).toContain('No replacement is searched');
    expect(api.getAgentSession).toHaveBeenCalledTimes(1);
    expect(api.getCard).not.toHaveBeenCalled();
    expect(api.getCardAgentSessions).not.toHaveBeenCalled();
    missing.wrapper.unmount();
  });

  it('fences late scope and card completions after a newer exact route wins', async () => {
    const scopeA = deferred<{ session: ReturnType<typeof agentSession>; provider_wait: null }>();
    const cardA = deferred<{ card: ReturnType<typeof cardDetail> }>();
    api.getAgentSession.mockImplementation((id: string) => id.endsWith('card-a')
      ? scopeA.promise
      : Promise.resolve({ session: agentSession(id), provider_wait: null }));
    api.getCard.mockImplementation((id: string) => id === 'card-a'
      ? cardA.promise
      : Promise.resolve({ card: cardDetail(id, { title: 'Newer Card B' }) }));
    const { wrapper, router } = await mountRoute('/agents/agent:executor:card-a');
    await router.push('/agents/agent:executor:card-b');
    await settle();
    expect(wrapper.get('[data-testid="card-flow-id"]').text()).toBe('card-b');

    scopeA.resolve({ session: agentSession('agent:executor:card-a'), provider_wait: null });
    await settle();
    expect(router.currentRoute.value.params.id).toBe('agent:executor:card-b');
    expect(wrapper.get('[data-testid="card-flow-id"]').text()).toBe('card-b');

    api.getAgentSession.mockImplementation(async (id: string) => ({ session: agentSession(id), provider_wait: null }));
    await router.push('/agents/agent:executor:card-a');
    await settle();
    expect(api.getCard).toHaveBeenCalledWith('card-a', expect.any(AbortSignal));
    await router.push('/agents/agent:executor:card-b');
    await settle();
    cardA.resolve({ card: cardDetail('card-a', { title: 'Late Card A' }) });
    await settle();
    expect(router.currentRoute.value.params.id).toBe('agent:executor:card-b');
    expect(wrapper.get('[data-testid="card-flow-id"]').text()).toBe('card-b');
    expect(wrapper.text()).not.toContain('Late Card A');
    wrapper.unmount();
  });

  it('keeps the exact reader with typed retry and disabled tabs on initial non-404 card failure', async () => {
    api.getCard.mockRejectedValue(new Error('card network unavailable'));
    const { wrapper } = await mountRoute('/agents/agent:executor:card-a');

    expect(wrapper.findAll('[data-testid="exact-reader"]')).toHaveLength(1);
    expect(wrapper.text()).toContain('Network error');
    expect(wrapper.text()).toContain('card network unavailable');
    expect(wrapper.findAll('[aria-disabled="true"]')).toHaveLength(4);
    expect(wrapper.findAll('button').some((button) => button.text().includes('Retry'))).toBe(true);
    wrapper.unmount();
  });

  it('retains the exact reader but tears down rail and card-owned presentation after an authoritative 404', async () => {
    api.getCardAgentSessions.mockResolvedValue({ sessions: [agentSession('agent:executor:card-a')] });
    const { wrapper, pinia } = await mountRoute('/agents/agent:executor:card-a');
    expect(wrapper.find('.participant-rail').exists()).toBe(true);
    expect(wrapper.findAll('[data-testid="exact-reader"]')).toHaveLength(1);

    api.getCard.mockRejectedValueOnce(new OperatorApiError('cards.get', 404, { error: 'Card not found', cardId: 'card-a' }));
    await useCardStore(pinia).fetchCardDetail('card-a');
    await settle();

    expect(wrapper.findAll('[data-testid="exact-reader"]')).toHaveLength(1);
    expect(wrapper.find('.participant-rail').exists()).toBe(false);
    expect(wrapper.get('[data-testid="card-flow-unavailable"]').text()).toBe('Card flow unavailable');
    expect(wrapper.findAll('[aria-disabled="true"]')).toHaveLength(4);
    wrapper.unmount();
  });
});

describe('ParticipantRail automatic initial selection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installDefaults();
    setActivePinia(createPinia());
  });

  function mountRail() {
    return mount(ParticipantRail, {
      props: { cardId: 'card-a', detail: cardDetail('card-a'), selectedSessionId: null },
      global: { plugins: [createPinia()] },
    });
  }

  it.each([
    ['zero active sessions', [agentSession('agent:reviewer:card-a')]],
    ['multiple active sessions', [
      agentSession('agent:executor:card-a', { status: 'active', activity: 'busy' }),
      agentSession('agent:reviewer:card-a', { status: 'active', activity: 'busy' }),
    ]],
  ])('does not auto-select for %s', async (_label, sessions) => {
    api.getCardAgentSessions.mockResolvedValue({ sessions });
    const wrapper = mountRail();
    await settle();
    expect(wrapper.emitted('auto-select')).toBeUndefined();
    wrapper.unmount();
  });

  it('never selects retained stale membership after failure, then selects once after successful Retry', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const sole = agentSession('agent:executor:card-a', { status: 'active', activity: 'busy' });
    api.getCardAgentSessions.mockResolvedValueOnce({ sessions: [sole] });
    await useCardAgentSessionsStore(pinia).fetchScope('card-a');
    api.getCardAgentSessions.mockRejectedValueOnce(new Error('initial observation failed'));
    const wrapper = mount(ParticipantRail, {
      props: { cardId: 'card-a', detail: cardDetail('card-a'), selectedSessionId: null },
      global: { plugins: [pinia] },
    });
    await settle();
    expect(wrapper.emitted('auto-select')).toBeUndefined();
    expect(wrapper.text()).toContain('initial observation failed');

    api.getCardAgentSessions.mockResolvedValueOnce({ sessions: [sole] });
    await wrapper.get('button').trigger('click');
    await settle();
    expect(wrapper.emitted('auto-select')).toEqual([[sole.id]]);

    api.getCardAgentSessions.mockResolvedValueOnce({ sessions: [sole] });
    await useCardAgentSessionsStore(pinia).fetchScope('card-a');
    await settle();
    expect(wrapper.emitted('auto-select')).toEqual([[sole.id]]);
    wrapper.unmount();
  });
});
