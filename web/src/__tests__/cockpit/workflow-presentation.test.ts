import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { reactive } from 'vue';
import { createRouter, createMemoryHistory } from 'vue-router';
import CardFlowHeader from '../../components/cockpit/CardFlowHeader.vue';
import ParticipantRail from '../../components/cockpit/ParticipantRail.vue';
import { useWorkflowPresentationStore } from '../../stores/workflowPresentation';
import { agentSession, cardDetail, cyclicCodePresentation } from './fixtures';
import type { WorkflowPresentation } from '../../api/types';
import type { OperatorApiError } from '../../api/client';

const api = vi.hoisted(() => ({ getWorkflowPresentation: vi.fn(), getDebugGraphs: vi.fn(), getCardAgentSessions: vi.fn() }));
vi.mock('../../api/client', async (original) => ({ ...(await original<{ OperatorApiError: typeof OperatorApiError }>()), ...api }));
function mockSync() {
  return reactive({
    connectionState: 'connected',
    openCardAgentSessions(_id: string, callback: () => Promise<void>) { void callback(); return () => {}; },
  });
}
let sync: ReturnType<typeof mockSync>;
vi.mock('../../stores/sync', () => ({ useSyncStore: () => sync }));
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((accept, fail) => { resolve = accept; reject = fail; });
  return { promise, resolve, reject };
}
beforeEach(() => {
  sync = mockSync();
  setActivePinia(createPinia()); vi.clearAllMocks();
  api.getWorkflowPresentation.mockReset().mockResolvedValue(cyclicCodePresentation());
  api.getDebugGraphs.mockRejectedValue(new Error('Not a cockpit dependency'));
  api.getCardAgentSessions.mockResolvedValue({ card_id: 'card-a', sessions: [agentSession('agent:executor:card-a'), agentSession('agent:reviewer:card-a')] });
});
function header(detail: ReturnType<typeof cardDetail> | null = null, position = observed('code')) {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ name: 'card-detail', path: '/cards/:id', component: { template: '<div />' } }] });
  return mount(CardFlowHeader, { props: { cardId: 'card-a', detail, detailStale: false, position, lastKnownStatusAt: null }, global: { plugins: [router] } });
}
function observed(cardType: string) {
  return { kind: 'node' as const, cardType, stateId: 'node:execute', nodeId: 'execute', executionOrdinal: 1 };
}
const outcomes = '[data-testid="card-flow-outcomes"]';
function participants(detail: ReturnType<typeof cardDetail>) {
  return mount(ParticipantRail, { props: { cardId: 'card-a', detail, selectedSessionId: null } });
}
function reassigned(type = 'code') {
  const graph = cyclicCodePresentation();
  graph.card_type = type;
  graph.nodes[0].execution = { kind: 'agent', agent_name: 'reviewer' };
  graph.edges[0].outcome = graph.edges[0].route_id = 'approved';
  return graph;
}
async function reconnect() {
  sync.connectionState = 'connecting';
  await flushPromises();
  sync.connectionState = 'connected';
  await flushPromises();
}
function expectNoGraph(flow: ReturnType<typeof header>, rail: ReturnType<typeof participants>, type = 'code') {
  expect(flow.find(`.flow-graph-details, ${outcomes}, .observed-node`).exists()).toBe(false);
  expect(flow.text()).not.toContain("executor's step");
  expect(flow.get('[data-testid="card-flow-exact-position"]').text()).toBe(`type ${type}; state node:execute; node execute; execution ordinal 1`);
  expect(rail.find('.rail-node-label').exists()).toBe(false);
  expect(rail.text()).not.toContain('unassociated');
  expect(rail.findAll('.rail-session-identity').map(row => row.text()).sort()).toEqual(['agent:executor:card-a', 'agent:reviewer:card-a']);
}
function expectReassigned(flow: ReturnType<typeof header>, rail: ReturnType<typeof participants>) {
  expect(flow.get(outcomes).text()).toContain('approved');
  expect(flow.get(outcomes).text()).not.toContain('done · default');
  expect(flow.get('[data-testid="card-flow-position"]').text()).toContain("reviewer's step");
  expect(flow.get('[data-node-id="execute"] .observed-node').text()).toBe('Observed node');
  const groups = rail.findAll('.rail-group');
  for (const [agent, node] of [['reviewer', 'execute'], ['executor', 'repair']]) {
    const group = groups.find(item => item.get('h4').text() === agent)!;
    expect(group.findAll('.rail-node-label').map(label => label.text())).toEqual([`Configured node/role: ${node}`]);
  }
}
describe('cockpit workflow presentation ownership', () => {
  it('replaces both mounted views on open without changing detail, observation or sessions', async () => {
    const detail = cardDetail('card-a', { type: 'code' });
    const flow = header(detail);
    const rail = participants(detail);
    await flushPromises();
    const next = deferred<WorkflowPresentation>();
    api.getWorkflowPresentation.mockReturnValueOnce(next.promise);
    sync.connectionState = 'connecting';
    await flushPromises();
    expect(api.getWorkflowPresentation.mock.calls).toEqual([['code']]);
    expect(flow.get(outcomes).text()).toContain('done · default');
    expect(flow.text()).toContain("executor's step");
    expect(rail.findAll('.rail-node-label')).toHaveLength(2);
    sync.connectionState = 'connected';
    await flushPromises();
    expect(api.getWorkflowPresentation.mock.calls).toEqual([['code'], ['code']]);
    expectNoGraph(flow, rail);
    for (const view of [flow, rail]) expect(view.text()).toContain('Loading configured workflow');
    next.resolve(reassigned());
    await flushPromises();
    expectReassigned(flow, rail);
    expect(api.getWorkflowPresentation).toHaveBeenCalledTimes(2);
    flow.unmount(); rail.unmount();
  });
  it('refreshes REST facts on the first open and reuses them on stable visits', async () => {
    sync.connectionState = 'connecting';
    const detail = cardDetail('card-a', { type: 'code' });
    const flow = header(detail);
    await flushPromises();
    expect(flow.text()).toContain("executor's step");
    api.getWorkflowPresentation.mockResolvedValueOnce(reassigned());
    sync.connectionState = 'connected';
    await flushPromises();
    expect(flow.text()).toContain("reviewer's step");
    flow.unmount();
    const visit = header(detail);
    await flushPromises();
    expect(visit.text()).toContain("reviewer's step");
    expect(api.getWorkflowPresentation).toHaveBeenCalledTimes(2);
    visit.unmount();
  });
  it('invalidates an unmounted type at open but waits for a new consumer to read it', async () => {
    const detail = cardDetail('card-a', { type: 'code' });
    const flow = header(detail);
    await flushPromises();
    expect(flow.text()).toContain("executor's step");
    flow.unmount();
    api.getWorkflowPresentation.mockResolvedValueOnce(reassigned());
    await reconnect();
    expect(api.getWorkflowPresentation).toHaveBeenCalledTimes(1);
    const reopened = header(detail);
    await flushPromises();
    expect(reopened.text()).toContain("reviewer's step");
    expect(api.getWorkflowPresentation.mock.calls).toEqual([['code'], ['code']]);
    reopened.unmount();
  });
  it('keeps the replacement pending and joinable after obsolete success', async () => {
    const old = deferred<WorkflowPresentation>();
    const next = deferred<WorkflowPresentation>();
    api.getWorkflowPresentation.mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
    const detail = cardDetail('card-a', { type: 'code' });
    const flow = header(detail);
    await reconnect();
    expect(api.getWorkflowPresentation.mock.calls).toEqual([['code'], ['code']]);
    old.resolve(cyclicCodePresentation());
    await flushPromises();
    expect(flow.text()).toContain('Loading configured workflow');
    const rail = participants(detail);
    await flushPromises();
    expectNoGraph(flow, rail);
    expect(rail.text()).toContain('Loading configured workflow');
    next.resolve(reassigned());
    await flushPromises();
    expectReassigned(flow, rail);
    expect(api.getWorkflowPresentation).toHaveBeenCalledTimes(2);
    flow.unmount(); rail.unmount();
  });
  it('ignores obsolete rejection after replacement success', async () => {
    const old = deferred<WorkflowPresentation>();
    api.getWorkflowPresentation.mockReturnValueOnce(old.promise).mockResolvedValueOnce(reassigned());
    const detail = cardDetail('card-a', { type: 'code' });
    const flow = header(detail);
    const rail = participants(detail);
    await flushPromises();
    await reconnect();
    expectReassigned(flow, rail);
    old.reject(new Error('obsolete failure'));
    await flushPromises();
    expectReassigned(flow, rail);
    for (const view of [flow, rail]) expect(view.text()).not.toContain('obsolete failure');
    expect(useWorkflowPresentationStore().scope('code').error).toBeNull();
    expect(api.getWorkflowPresentation.mock.calls).toEqual([['code'], ['code']]);
    flow.unmount(); rail.unmount();
  });
  it('shows a blank-message replacement failure without stale facts, false absence or automatic retry', async () => {
    const detail = cardDetail('card-a', { type: 'code' });
    const flow = header(detail);
    const rail = participants(detail);
    await flushPromises();
    expect(flow.get(outcomes).text()).toContain('done · default');
    api.getWorkflowPresentation.mockRejectedValueOnce(new Error(''));
    await reconnect();
    expectNoGraph(flow, rail);
    expect(flow.text()).not.toContain('No installed workflow');
    for (const view of [flow, rail]) expect(view.get('[role="alert"]').text()).toContain('Configured workflow unavailable');
    expect(flow.get('[role="alert"] button').text()).toBe('Retry');
    expect(rail.get('[role="alert"] button').text()).toBe('Retry workflow');
    expect(api.getWorkflowPresentation.mock.calls).toEqual([['code'], ['code']]);
    flow.unmount(); rail.unmount();
  });
  it('shares reactive constructor loading, failure, retry and reuse independently of code', async () => {
    const store = useWorkflowPresentationStore();
    expect(store.scope('constructor')).not.toBe(Object);
    const ordinary = header(cardDetail('card-a', { type: 'code' }));
    await flushPromises();
    const first = deferred<WorkflowPresentation>();
    const retry = deferred<WorkflowPresentation>();
    api.getWorkflowPresentation.mockReturnValueOnce(first.promise).mockReturnValueOnce(retry.promise);
    const detail = cardDetail('card-a', { type: 'constructor' });
    const flow = header(detail, observed('constructor'));
    const rail = participants(detail);
    await flushPromises();
    expect(flow.get('.flow-kind').text()).toBe('constructor');
    expectNoGraph(flow, rail, 'constructor');
    for (const view of [flow, rail]) expect(view.text()).toContain('Loading configured workflow');
    expect(api.getWorkflowPresentation.mock.calls).toEqual([['code'], ['constructor']]);
    first.reject(new Error('custom read failed'));
    await flushPromises();
    for (const view of [flow, rail]) expect(view.get('[role="alert"]').text()).toContain('custom read failed');
    await flow.get('[role="alert"] button').trigger('click');
    for (const view of [flow, rail]) {
      expect(view.text()).toContain('Loading configured workflow');
      expect(view.text()).not.toContain('custom read failed');
    }
    retry.resolve(reassigned('constructor'));
    await flushPromises();
    expectReassigned(flow, rail);
    flow.unmount(); rail.unmount();
    const reused = header(detail, observed('constructor'));
    await flushPromises();
    expect(reused.text()).toContain("reviewer's step");
    expect(ordinary.text()).toContain("executor's step");
    expect(api.getWorkflowPresentation.mock.calls).toEqual([['code'], ['constructor'], ['constructor']]);
    for (const key of ['loading', 'pending', 'error', 'value']) expect(Object.hasOwn(Object, key)).toBe(false);
    reused.unmount(); ordinary.unmount();
  });
  it('labels action identity and case routes without associating the action with an agent session', async () => {
    const base=cyclicCodePresentation();
    const parallel: WorkflowPresentation['edges'][number] = {
      source_node_id: 'execute', outcome: 'passed', route_id: 'passed:otherwise',
      condition: 'default', test: null, target: { kind: 'node', node_id: 'repair' },
    };
    const action: WorkflowPresentation = {
      ...base,
      nodes: base.nodes.map(node => node.node_id === 'execute' ? {
        ...node, execution: { kind: 'action', action: 'shell.run', contract_version: 1, provider: { kind: 'builtin', name: 'shell' } },
      } : node),
      edges: [
        { ...parallel, route_id: 'passed:case:counts', test: { field: 'exit_code', op: 'eq', value: 0 } },
        { ...parallel, route_id: 'passed:case:flag', test: { field: 'flag', op: 'eq', value: false } },
        { ...parallel, route_id: 'passed:case:note:pending-notifications', condition: 'pending_notifications', test: { field: 'note', op: 'eq', value: '<b>  "yes"' } },
        { ...parallel, target: { kind: 'terminal', terminal: 'BLOCKED' } },
        ...base.edges.filter(edge => edge.source_node_id === 'repair'),
      ],
    };
    api.getWorkflowPresentation.mockResolvedValue(action);
    const detail=cardDetail('card-a',{type:'code'});
    const flow=header(detail);
    const rail=mount(ParticipantRail,{props:{cardId:'card-a',detail,selectedSessionId:null}});
    await flushPromises();
    expect(flow.get('[data-testid="card-flow-position"]').text()).toContain('shell.run action (contract 1, builtin shell)');
    const node = flow.get('[data-node-id="execute"]');
    expect(node.get('.node-identity').text()).toContain('Action shell.run · contract 1 · provider builtin shell');
    for (const list of [flow.get(outcomes), node.get('ul')]) {
      expect(list.findAll('.json-text').map(value => value.element.textContent)).toEqual(['0', 'false', JSON.stringify('<b>  "yes"')]);
      expect(list.findAll('.json-token-number, .json-token-boolean, .json-token-string')).toHaveLength(3);
      expect(list.find('button, .shell-text').exists()).toBe(false);
      expect(list.findAll('.route-facts').map(row => row.text())).toEqual([
        'passed · route passed:case:counts · default · when exit_code eq 0',
        'passed · route passed:case:flag · default · when flag eq false',
        'passed · route passed:case:note:pending-notifications · pending_notifications · when note eq "<b>  \\"yes\\""',
        'passed · route passed:otherwise · default',
      ]);
      expect(list.find('b').exists()).toBe(false);
      expect(list.findAll('.route-target').map(row => row.text())).toEqual(['to node repair', 'to node repair', 'to node repair', 'to terminal BLOCKED']);
    }
    expect(rail.findAll('.rail-node-label').map((label)=>label.text())).toEqual(['Configured node/role: repair']);
    expect(rail.text()).not.toContain('shell.run');
    flow.unmount();rail.unmount();
  });
  it('shares one pending per-type read across late detail arrival in both consumers and retains full topology', async () => {
    const pending = deferred<WorkflowPresentation>(); api.getWorkflowPresentation.mockReturnValueOnce(pending.promise);
    const flow = header();
    const rail = mount(ParticipantRail, { props: { cardId: 'card-a', detail: null, selectedSessionId: null } });
    expect(api.getWorkflowPresentation).not.toHaveBeenCalled();
    await flow.setProps({ detail: cardDetail('card-a', { type: 'code' }) });
    await rail.setProps({ detail: cardDetail('card-a', { type: 'code' }) });
    expect(api.getWorkflowPresentation.mock.calls).toEqual([['code']]);
    expect(flow.text()).toContain('Loading configured workflow');
    expect(flow.find('.observed-node').exists()).toBe(false);
    const graph = cyclicCodePresentation();
    graph.nodes[1].purpose = 'git-correction';
    graph.records[1].initialization = { format_version: 1, template: 'hidden initialization' };
    graph.edges.push(
      { source_node_id: 'execute', outcome: 'execution:failed', route_id: 'execution:failed', condition: 'default', test: null, target: { kind: 'terminal', terminal: 'FAILED' } },
      { source_node_id: 'repair', outcome: 'again', route_id: 'again', condition: 'default', test: null, target: { kind: 'node', node_id: 'repair' } },
    );
    pending.resolve(graph); await flushPromises();
    expect(flow.get('[data-testid="card-flow-position"]').text()).toContain("executor's step");
    const technical = flow.get('[data-testid="card-flow-technical"]');
    expect(technical.attributes('open')).toBeUndefined();
    const map = technical.get('.flow-graph-details');
    expect(map.get('h3').text()).toBe('Configured workflow (code)');
    expect(map.findAll('h4 .mono').map(item => item.text())).toEqual(['execute', 'repair']);
    expect(map.findAll('.node-identity').map(item => item.text())).toEqual(['Agent executor · Product', 'Agent executor · Git correction']);
    expect(map.findAll('.node-entries')).toHaveLength(1);
    expect(map.get('[data-node-id="execute"] .node-entries').text()).toBe('Entries: BACKLOG, CHANGED, BLOCKED, STOPPED');
    expect(map.findAll('.route-facts').map(item => item.text())).toEqual([
      'done · default', 'needs-repair · default', 'execution:failed · default',
      'needs-repair · default', 'done · default', 'again · default',
    ]);
    expect(map.findAll('.route-target').map(item => item.text())).toEqual([
      'to terminal DONE', 'to node repair', 'to terminal FAILED', 'to node execute', 'to terminal DONE', 'to node repair (same node)',
    ]);
    expect(map.findAll('.flow-labels li').map(item => item.text())).toEqual(['DONE', 'BLOCKED', 'FAILED', 'brief.md (bootstrap)', 'notes.md']);
    expect(map.text()).not.toContain('hidden initialization');
    expect(rail.findAll('.rail-node-label').map((label) => label.text())).toEqual(['Configured node/role: execute', 'Configured node/role: repair']);
    expect(rail.text()).toContain('reviewer'); expect(rail.text()).toContain('unassociated');
    expect(api.getDebugGraphs).not.toHaveBeenCalled();
    flow.unmount(); rail.unmount();
  });
  it('never renders a late prior-type result as the new type and reuses accepted immutable facts', async () => {
    const old = deferred<WorkflowPresentation>(); const current = deferred<WorkflowPresentation>();
    api.getWorkflowPresentation.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
    const flow = header(cardDetail('card-a', { type: 'code' }));
    await flow.setProps({ detail: cardDetail('card-a', { type: 'goal' }) });
    old.resolve(cyclicCodePresentation()); await flushPromises();
    expect(flow.text()).not.toContain("executor's step");
    const goal = cyclicCodePresentation();
    goal.card_type = 'goal';
    goal.nodes[0].execution = { kind: 'agent', agent_name: 'planner' };
    current.resolve(goal); await flushPromises();
    expect(flow.text()).not.toContain("planner's step");
    expect(flow.text()).toContain('does not match');
    expect(flow.get('[data-testid="card-flow-exact-position"]').text()).toBe('type code; state node:execute; node execute; execution ordinal 1');
    expect(flow.find(`${outcomes}, .observed-node`).exists()).toBe(false);
    await flow.setProps({ position: observed('goal') });
    expect(flow.text()).toContain("planner's step");
    expect(flow.get('[data-node-id="execute"] h4 .observed-node').text()).toBe('Observed node');
    await flow.setProps({ detail: cardDetail('card-a', { type: 'code' }), position: observed('code') });
    expect(flow.text()).toContain("executor's step"); expect(api.getWorkflowPresentation).toHaveBeenCalledTimes(2);
    flow.unmount();
  });
  it('offers explicit failure retry and keeps exact no-match position unavailable', async () => {
    api.getWorkflowPresentation.mockRejectedValueOnce(new Error('read failed'));
    const flow = header(cardDetail('card-a', { type: 'code' })); await flushPromises();
    expect(flow.text()).toContain('read failed');
    await flow.get('[data-testid="card-flow-technical"] button').trigger('click'); await flushPromises();
    await flow.setProps({ position: { kind: 'node', cardType: 'code', stateId: 'node:missing', nodeId: 'missing', executionOrdinal: 2 } });
    expect(flow.get('[data-testid="card-flow-position"]').text()).toContain('unavailable for the observed node');
    expect(flow.find(`${outcomes}, .observed-node`).exists()).toBe(false);
    expect(flow.findAll('.flow-node')).toHaveLength(2);
    expect(flow.text()).toContain('node missing; execution ordinal 2');
    await useWorkflowPresentationStore().fetch('code'); expect(api.getWorkflowPresentation).toHaveBeenCalledTimes(2);
    flow.unmount();
  });
  it('rejects a wrong type for both consumers and shares the rail retry', async () => {
    api.getWorkflowPresentation.mockResolvedValueOnce({ ...cyclicCodePresentation(), card_type: 'goal' });
    const detail = cardDetail('card-a', { type: 'code' });
    const flow = header(detail);
    const rail = mount(ParticipantRail, { props: { cardId: 'card-a', detail, selectedSessionId: null } });
    await flushPromises();
    for (const component of [flow, rail]) expect(component.text()).toContain('does not match the requested card type');
    expect(flow.find('.flow-node').exists()).toBe(false);
    expect(rail.find('.rail-node-label').exists()).toBe(false);
    await rail.findAll('button').find(button => button.text() === 'Retry workflow')!.trigger('click');
    await flushPromises();
    expect(flow.findAll('.observed-node')).toHaveLength(1);
    expect(rail.findAll('.rail-node-label')).toHaveLength(2);
    expect(api.getWorkflowPresentation.mock.calls).toEqual([['code'], ['code']]);
    rail.unmount(); flow.unmount();
  });
  it('never selects or requests a map from unavailable or other-card detail', async () => {
    const flow = header(cardDetail('card-b'));
    await flow.setProps({ detail: cardDetail('card-a'), flowUnavailable: true });
    expect(api.getWorkflowPresentation).not.toHaveBeenCalled();
    expect(flow.find('.flow-graph-details').exists()).toBe(false);
    flow.unmount();
  });
});
