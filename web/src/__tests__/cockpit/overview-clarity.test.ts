import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type DOMWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import { nextTick } from 'vue';
import CardOverviewFacet from '../../components/cockpit/CardOverviewFacet.vue';
import { useCardStore } from '../../stores/cards';
import { OperatorApiError } from '../../api/client';
import type { CardDetail } from '../../api/types';
import { cardDetail, hierarchyParent, hierarchyRecord } from './fixtures';

const api = vi.hoisted(() => ({
  getCard: vi.fn(),
  getCardChildren: vi.fn(),
  listCardRecords: vi.fn(),
  getCardRecord: vi.fn(),
  getCardAgentSessions: vi.fn(),
}));

vi.mock('../../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/client')>()),
  getCard: api.getCard,
  getCardChildren: api.getCardChildren,
  listCardRecords: api.listCardRecords,
  getCardRecord: api.getCardRecord,
  getCardAgentSessions: api.getCardAgentSessions,
}));

vi.mock('../../stores/sync', () => ({
  useSyncStore: () => ({
    openCardAgentSessions: (_cardId: string, callback: () => Promise<void>) => {
      void callback();
      return () => {};
    },
  }),
}));

const now = '2026-09-28T10:00:00.000Z';
const correctionSentence = 'Source correction required — the configured Executor reconstructs original work; this is not product acceptance.';
const branchRef = 'refs/heads/saivage/card-a';
const parent = { branch_ref: 'refs/heads/main', observed_tip: 'b'.repeat(40) };
const nativeFacts: NonNullable<CardDetail['source']['facts']> & { kind: 'child' } = {
  kind: 'child',
  branch_ref: branchRef,
  parent,
  base_oid: 'a'.repeat(40),
  observed_tip: 'c'.repeat(40),
  candidate: null,
  last_delivery: { child_tip: 'd'.repeat(40), parent_before: 'e'.repeat(40), parent_after: parent.observed_tip },
  correction: null,
};
const stoppedLifecycle: CardDetail['lifecycle'] = { status: 'stopped', result: null, error: null, completed_at: null };
const correctingCard = cardDetail('card-a', {
  lifecycle: stoppedLifecycle,
  source: {
    mode: 'native',
    facts: {
      ...nativeFacts,
      correction: {
        branch_ref: branchRef,
        base_oid: nativeFacts.base_oid,
        original_tip: nativeFacts.observed_tip,
        onto: parent,
        retained_original_ref: 'refs/saivage/test/retained/card-a',
        preserved_source: null,
      },
    },
  },
});
const descriptors = [
  { name: 'mission-custom.md', format: 'markdown' as const, schema: 'mission.v1', bootstrap: true, current: { head_id:'11111111-1111-4111-8111-111111111111', revision: 5, current_url: 'record:///mission-custom.md?card=card-a', accepted_version_url: 'record:///mission-custom.md?card=card-a&v=2', state: 'open' as const, accepted_source_version: 2, draft_present: true } },
  { name: 'constraints.md', format: 'markdown' as const, schema: 'plain.v1', bootstrap: false, current: { head_id:'11111111-1111-4111-8111-111111111111', revision: 3, current_url: 'record:///constraints.md?card=card-a', accepted_version_url: 'record:///constraints.md?card=card-a&v=2', state: 'closed' as const, accepted_source_version: 2, draft_present: false } },
  { name: 'source-notes.md', format: 'markdown' as const, schema: 'plain.v1', bootstrap: false, current: null },
  { name: 'review-custom.md', format: 'markdown' as const, schema: 'plain.v1', bootstrap: false, current: { head_id:'11111111-1111-4111-8111-111111111111', revision: 1, current_url: 'record:///review-custom.md?card=card-a', accepted_version_url: 'record:///review-custom.md?card=card-a&v=1', state: 'closed' as const, accepted_source_version: 1, draft_present: false } },
];

function acceptedArtifact(name: string, content: string, headRevision = 3, sourceVersion = 2) {
  return {
    card_id: 'card-a',
    record: {
      name,
      head_id:'11111111-1111-4111-8111-111111111111',
      revision: headRevision,
      current_url: `record:///${name}?card=card-a`,
      accepted_version_url: `record:///${name}?card=card-a&v=${sourceVersion}`,
      state: 'closed' as const,
      accepted: { source_version: sourceVersion, source_entry_id: '11111111-1111-4111-8111-111111111111', committed_at: now, author: { kind: 'agent', agent: 'analyst' }, card_version_seq: 2, card_history_version: 1, card_history_entry_id: '11111111-1111-4111-8111-111111111111', content, content_sha256: 'a'.repeat(64), size_bytes: content.length },
      draft: null,
      baseline: null, effective_content_source: 'accepted' as const,
    },
  };
}

function draftArtifact(content: string) {
  return {
    card_id: 'card-a',
    record: {
      name: 'mission-custom.md',
      head_id:'11111111-1111-4111-8111-111111111111',
      revision: 5,
      current_url: 'record:///mission-custom.md?card=card-a',
      accepted_version_url: 'record:///mission-custom.md?card=card-a&v=2',
      state: 'open' as const,
      baseline: null,
      accepted: { source_version: 2, source_entry_id: '11111111-1111-4111-8111-111111111111', committed_at: now, author: { kind: 'agent', agent: 'analyst' }, card_version_seq: 2, card_history_version: 1, card_history_entry_id: '11111111-1111-4111-8111-111111111111', content: 'Earlier accepted objective', content_sha256: 'a'.repeat(64), size_bytes: 26 },
      draft: { version: 3, target_version: 3, opened_at: now, updated_at: now, content, content_sha256: 'b'.repeat(64) },
      effective_content_source: 'draft' as const,
    },
  };
}

async function mountOverview(detail = cardDetail('card-a')) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const store = useCardStore(pinia);
  await store.ensureRoot();
  await store.fetchCardDetail('card-a');
  await flushPromises();
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/cards/:id', name: 'card-detail', component: { template: '<div />' } },
      { path: '/agents/:id', name: 'agent-detail', component: { template: '<div />' } },
    ],
  });
  await router.push('/cards/card-a');
  await router.isReady();
  const wrapper = mount(CardOverviewFacet, { props: { cardId: 'card-a', detail }, global: { plugins: [pinia, router] } });
  await flushPromises();
  return { wrapper, store };
}

function expectObjectiveCorrection(overview: Pick<DOMWrapper<Element>, 'get' | 'text'>): void {
  const firstSection = overview.get(':scope > section:first-child');
  expect(firstSection.attributes('data-testid')).toBe('overview-objective');
  const correction = firstSection.get(':scope > p:last-child');
  expect(correction.text()).toBe(correctionSentence);
  expect(correction.isVisible()).toBe(true);
  expect(overview.text().split(correctionSentence)).toHaveLength(2);
}

describe('work-first Overview clarity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getCard.mockResolvedValue({ card: cardDetail('card-a') });
    api.getCardChildren.mockImplementation(async (id: string) => id === 'project'
      ? { parent: hierarchyParent('project', { title: 'Project root title' }), children: [hierarchyRecord('card-a', { title: 'Parented work' })] }
      : { parent: hierarchyParent(id), children: [] });
    api.listCardRecords.mockResolvedValue({ card_id: 'card-a', records: descriptors });
    api.getCardAgentSessions.mockResolvedValue({ sessions: [] });
    api.getCardRecord.mockImplementation(async (_cardId: string, name: string) => {
      if (name === 'mission-custom.md') return draftArtifact('Draft objective ' + 'x'.repeat(650));
      if (name === 'constraints.md') return acceptedArtifact(name, 'These are source constraints, not a progress report.', 3, 2);
      if (name === 'source-notes.md') throw new OperatorApiError('cards.records.get', 500, { error: 'InternalServerError', message: 'Internal server error' });
      return acceptedArtifact(name, '# Review notes\nSubstantive observations only.', 1, 1);
    });
  });

  it('leads with the objective and keeps recorded source ownership separate from the lifecycle result', async () => {
    const { wrapper } = await mountOverview();
    const overview = wrapper.get('[data-testid="facet-overview"]');
    expect(overview.findAll(':scope > section > h3').map((heading) => heading.text())).toEqual([
      'Objective',
      'Activity and participants',
      'Recorded result and records',
      'Source ownership',
      'Problems and waiting',
      'Parent and related work',
    ]);

    const source = overview.get('[data-testid="overview-source"]');
    expect(source.text()).toContain('Agent-managed Git (native mode off)');
    expect(source.text()).not.toContain('no initialized source selection yet');
    expect(source.find('a').exists()).toBe(false);

    await wrapper.setProps({ detail: cardDetail('card-a', { source: { mode: 'native', facts: null } }) });
    expect(source.text()).toContain('Native Git');
    expect(source.text()).toContain('This card has no initialized source selection yet.');
    expect(source.text()).not.toContain('native mode off');
    expect(source.find('a').exists()).toBe(false);
    expect(overview.text()).not.toContain('Source correction required');

    await wrapper.setProps({ detail: correctingCard });
    expectObjectiveCorrection(overview);
    expect(overview.get('[data-testid="overview-no-result"]').text()).toBe('No result recorded.');
    expect(source.text()).toContain(`Private branch: ${branchRef}`);
    expect(source.text()).toContain(`Observed tip: ${nativeFacts.observed_tip}`);
    expect(source.text()).toContain(`Parent selection: ${parent.branch_ref} · ${parent.observed_tip}`);
    expect(source.text()).toContain(`Last completed delivery: ${parent.observed_tip}`);
    expect(source.get('details summary').text()).toBe('Recorded source selections');
    const guidance = source.get(':scope > p.overview-muted');
    expect(guidance.text()).toBe('Recorded selections are not live checkout verification. Stopped or queued does not prove source returned; inspect execution evidence for held or uncertain effects.');
    expect(guidance.isVisible()).toBe(true);
    const evidence = source.get('a');
    expect(evidence.text()).toBe('Source execution evidence');
    expect(evidence.attributes('href')).toBe('/cards/card-a?facet=executions');

    await wrapper.setProps({ detail: cardDetail('card-a', { lifecycle: stoppedLifecycle, source: { mode: 'native', facts: nativeFacts } }) });
    expect(overview.text()).not.toContain('Source correction required');
    expect(evidence.isVisible()).toBe(true);
    wrapper.unmount();
  });

  it('keeps the recorded correction visible while objective descriptors load, fail, and recover on Retry', async () => {
    let rejectDescriptors!: (error: Error) => void;
    api.listCardRecords.mockReturnValueOnce(new Promise<never>((_resolve, reject) => {
      rejectDescriptors = reject;
    }));
    const { wrapper } = await mountOverview(correctingCard);
    const overview = wrapper.get('[data-testid="facet-overview"]');
    const objective = overview.get('[data-testid="overview-objective"]');
    const state = objective.get('.view-state');
    expect(state.text()).toContain('Loading objective source');
    expect(state.isVisible()).toBe(true);
    expectObjectiveCorrection(overview);

    rejectDescriptors(new OperatorApiError('cards.records.list', 500, { error: 'InternalServerError', message: 'Internal server error' }));
    await flushPromises();
    const errorState = objective.get('.view-state');
    expect(errorState.text()).toContain('Objective source unavailable');
    expect(errorState.isVisible()).toBe(true);
    expectObjectiveCorrection(overview);
    expect(api.listCardRecords).toHaveBeenCalledTimes(1);
    expect(api.getCardRecord).not.toHaveBeenCalled();

    const retry = errorState.get('button');
    expect(retry.text()).toBe('Retry');
    await retry.trigger('click');
    await flushPromises();
    expect(api.listCardRecords).toHaveBeenCalledTimes(2);
    expect(api.listCardRecords).toHaveBeenLastCalledWith('card-a', expect.any(AbortSignal));
    expect(objective.text()).not.toContain('Objective source unavailable');
    expect(objective.get('[data-testid="record-excerpt"]').text()).toContain('Draft objective');
    expectObjectiveCorrection(overview);
    wrapper.unmount();
  });

  it('keeps the recorded correction visible if the declared bootstrap record itself fails', async () => {
    const getRecord = api.getCardRecord.getMockImplementation()!;
    api.getCardRecord.mockImplementation(async (cardId: string, name: string) => {
      if (name === 'mission-custom.md') throw new OperatorApiError('cards.records.get', 500, { error: 'InternalServerError', message: 'Internal server error' });
      return getRecord(cardId, name);
    });
    const { wrapper } = await mountOverview(correctingCard);
    const overview = wrapper.get('[data-testid="facet-overview"]');
    const state = overview.get('[data-testid="overview-objective"] [data-record-name="mission-custom.md"] .view-state');
    expect(state.text()).toContain('Could not load mission-custom.md');
    expect(state.isVisible()).toBe(true);
    expectObjectiveCorrection(overview);
    wrapper.unmount();
  });

  it('renders custom sources in declaration order with truthful state, bounded plain text, and direct full content', async () => {
    const { wrapper, store } = await mountOverview();

    const objective = wrapper.get('[data-testid="overview-objective"]');
    expect(objective.text()).toContain('From mission-custom.md');
    expect(objective.get('[data-testid="record-source-state"]').text()).toBe('Draft for v3');
    const objectiveExcerpt = objective.get('[data-testid="record-excerpt"]').text();
    expect(Array.from(objectiveExcerpt).length).toBe(601);
    expect(objectiveExcerpt.endsWith('…')).toBe(true);
    expect(objective.get('.record-full-content').text()).toContain('Draft objective');
    expect(objective.get('.record-details').text()).toContain('Head revision5');
    expect(objective.get('.record-details').text()).toContain('Accepted document version2');
    expect(store.cardRecords['mission-custom.md']!.content).toMatchObject({ kind: 'content', revision: 5, timestamp: now });
    expect(store.cardRecords['mission-custom.md']!.current?.record.accepted?.source_version).toBe(2);
    expect(store.cardRecords['mission-custom.md']!.current?.record.draft).toMatchObject({ version: 3, target_version: 3 });
    expect(store.cardRecords['constraints.md']!.content).toMatchObject({ kind: 'content', revision: 3, timestamp: now });
    expect(store.cardRecords['constraints.md']!.current?.record.accepted?.source_version).toBe(2);

    const records = wrapper.get('[data-testid="overview-records"]');
    expect(records.findAll('article').map((article) => article.get('h4').text())).toEqual(['constraints.md', 'source-notes.md', 'review-custom.md']);
    expect(records.text()).toContain('These are source constraints, not a progress report.');
    expect(records.text()).toContain('Could not load source-notes.md');
    expect(records.text()).toContain('Review notes');
    expect(records.text()).not.toMatch(/percent|approved progress/i);

    store.cardRecords['constraints.md'] = {
      ...store.cardRecords['constraints.md']!,
      refreshing: false,
      stale: true,
      staleReason: 'refresh-failed',
      refreshError: 'constraints refresh failed',
    };
    await nextTick();
    expect(records.text()).toContain('Last loaded · stale');
    expect(records.text()).toContain('constraints refresh failed');

    const recordsLink = wrapper.findAll('a').find((link) => link.text() === 'Records & History');
    expect(recordsLink?.attributes('href')).toBe('/cards/card-a?facet=records');
    expect(recordsLink?.attributes('href')).not.toMatch(/record=|version=/);
    wrapper.unmount();
  });

  it('keeps result and reason language neutral across done, failed, and unexplained stopped states', async () => {
    const done = cardDetail('card-a', {
      lifecycle: { status: 'done', completed_at: now, error: null, result: { kind: 'workflow-result', terminal: 'DONE', executor: { kind: 'agent', agent: 'reviewer' }, node_id: 'review', outcome: 'done', summary: 'Recorded output', records: [] } },
    });
    const { wrapper } = await mountOverview(done);
    expect(wrapper.get('[data-testid="overview-result-line"]').text()).toContain('Recorded result — Recorded output');
    expect(wrapper.text()).toContain('Accepted as done; not independently verified correctness.');

    await wrapper.setProps({ detail: cardDetail('card-a', { lifecycle: { status: 'failed', completed_at: now, error: 'Tool execution failed', result: { kind: 'runtime-failure', summary: 'Runtime stopped the attempt' } } }) });
    expect(wrapper.text()).toContain('Recorded result — Runtime stopped the attempt');
    expect(wrapper.text()).toContain('Ended');
    expect(wrapper.get('[data-testid="overview-problems"]').text()).toContain('Tool execution failed');
    expect(wrapper.text()).not.toContain('Accepted result');

    const blockedError = 'Provider declined this card';
    const blockedLifecycle = {
      status: 'blocked',
      completed_at: null,
      error: blockedError,
      result: {
        kind: 'content-policy-refusal',
        summary: 'Provider content policy blocked this card after one safety-respecting reframing attempt.',
        session_id: 'agent:executor:card-a',
        marker_id: 'marker-1',
        evidence_url: '/api/debug/provider-exchanges/marker-1',
      },
    } as CardDetail['lifecycle'];
    await wrapper.setProps({ detail: cardDetail('card-a', { lifecycle: blockedLifecycle }) });
    expect(wrapper.get('[data-testid="overview-result-line"]').text()).toContain('Provider content policy blocked');
    expect(wrapper.text().split(blockedError)).toHaveLength(2);

    await wrapper.setProps({ detail: cardDetail('card-a', { lifecycle: { status: 'stopped', completed_at: null, error: null, result: null } }) });
    expect(wrapper.text()).toContain('No result recorded.');
    expect(wrapper.text()).toContain('No card error reported.');
    expect(wrapper.text()).toContain('No reason is supplied by the current card detail');
    wrapper.unmount();
  });

  it('distinguishes unpublished sessions and undiscovered child work without inventing absence', async () => {
    const { wrapper } = await mountOverview();
    expect(wrapper.text()).toContain('No published sessions');
    expect(wrapper.text()).toContain('does not prove that nobody has ever worked');
    expect(wrapper.get('[data-testid="overview-related-work"]').text()).toContain('Child work has not been requested.');
    expect(wrapper.get('[data-testid="overview-related-work"]').text()).toContain('Parent: Project root title');
    wrapper.unmount();
  });
});
