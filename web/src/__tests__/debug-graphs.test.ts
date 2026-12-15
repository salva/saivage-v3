import { createPinia, setActivePinia } from 'pinia';
import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import DebugGraphDiagram from '../components/debug/DebugGraphDiagram.vue';
import GraphsPanel from '../components/debug/GraphsPanel.vue';

const api = vi.hoisted(() => ({ getDebugGraphs: vi.fn() }));
vi.mock('../api/client', async (importOriginal) => ({ ...(await importOriginal<typeof import('../api/client')>()), ...api }));
import { useDebugStore } from '../stores/debug';
import type { DebugGlobalAgent, DebugGraph } from '../api/types';
import { DebugGraphsResponseSchema } from '../api/contracts';

const graph: DebugGraph = {
  card_type: 'goal',
  notification_recipient: 'planner',
  permitted_child_types: ['code'],
  records: [{ name: 'brief.md', format: 'markdown', schema: 'card-brief.v1', bootstrap: true, initialization: null }, { name: 'status.md', format: 'markdown', schema: 'work-status.v1', bootstrap: false, initialization: null }],
  entries: ['BACKLOG', 'CHANGED', 'BLOCKED', 'STOPPED'].map((entry) => ({ entry: entry as 'BACKLOG' | 'CHANGED' | 'BLOCKED' | 'STOPPED', node_id: 'plan', prompt: entry === 'STOPPED' ? { reference: 'stopped-recovery', compactable: true } : null })),
  nodes: [{ purpose: 'product', output_record: null, initialize_records: [], record_prompts: [], node_id: 'plan', child_creation_types: ['code'], child_activation_types: ['code'], readable_records: ['brief.md', 'status.md'], requirements: [{ record_name: 'status.md', mode: 'continue', gate: 'updated' }], descendant_context: null, outcomes: ['again', 'done'], execution: { kind: 'agent', agent_name: 'planner', session: { scope: 'card', identity_pattern: 'agent:planner:<card-id>' }, prompt: { source: 'bundled-shared', declaration: { reference: 'planner', compactable: true }, process: { reference: 'plan', compactable: true }, correction: { reference: 'correct-plan-result', compactable: true } }, model: { route: 'planner', candidates: [{ provider: 'openai', model: 'gpt-5.6' }], temperature: 0.2, max_tokens: 4096 }, skills: false, capabilities:{format_version:3,grants:[{tools:['create_card'],resources:[{kind:'card',scopes:['self']}]},{tools:['activate_card'],resources:[{kind:'card',scopes:['children']}]}]} } }],
  edges: [{ route_id: 'again', test: null, source_node_id: 'plan', outcome: 'again', runtime_owned: false, condition: 'default', prompt: { reference: 'retry', compactable: true }, target: { kind: 'node', node_id: 'plan' }, export_records: [], promotion: null }, { route_id: 'done', test: null, source_node_id: 'plan', outcome: 'done', runtime_owned: false, condition: 'default', prompt: null, target: { kind: 'terminal', terminal: 'DONE' }, export_records: ['status.md'], promotion: { kind: 'current' } }, { route_id: 'execution:failed', test: null, source_node_id: 'plan', outcome: 'execution:failed', runtime_owned: true, condition: 'default', prompt: null, target: { kind: 'terminal', terminal: 'FAILED' }, export_records: [], promotion: null }, { route_id: 'execution:blocked', test: null, source_node_id: 'plan', outcome: 'execution:blocked', runtime_owned: true, condition: 'default', prompt: null, target: { kind: 'terminal', terminal: 'BLOCKED' }, export_records: [], promotion: null }],
  terminals: [{ terminal: 'DONE' }, { terminal: 'BLOCKED' }, { terminal: 'FAILED' }],
};
const globalAgent:DebugGlobalAgent={agent_name:'analyst',session:{scope:'global',identity:'agent:analyst:global'},prompt:{source:'bundled-shared',declaration:{reference:'analyst',compactable:false}},model:{route:'analyst',candidates:[{provider:'openai',model:'gpt-5.6'}],temperature:.2,max_tokens:4096},skills:true,capabilities:{format_version:3,grants:[{tools:['read'],resources:[{kind:'workspace'}]}]}};

describe('Debug Graphs', () => {
  beforeEach(() => { setActivePinia(createPinia()); vi.clearAllMocks(); });

  it('distinguishes selected project delivery from omitted inventory and null context', () => {
    const context = { records: ['status.md'], require_unchanged_until_accept: true };
    const response = { global_agents: [globalAgent], graphs: [
      { ...graph, card_type: 'project', nodes: [{ ...graph.nodes[0], descendant_context: { ...context, delivery: 'on_demand' } }] },
      { ...graph, nodes: [{ ...graph.nodes[0], descendant_context: context }] },
      { ...graph, card_type: 'code' },
    ] };
    expect(DebugGraphsResponseSchema.parse(response)).toEqual(response);
    Object.assign(response.graphs[0]!.nodes[0]!.descendant_context!, { delivery: 'inventory' });
    expect(DebugGraphsResponseSchema.safeParse(response).success).toBe(false);
  });

  it('renders only the installed effort declarations for global and card agents', () => {
    const installed = DebugGraphsResponseSchema.parse({ global_agents: [globalAgent], graphs: [graph] });
    const selected = installed.graphs[0]!;
    selected.nodes[0]!.record_prompts.push({
      record: 'status.md', selection: 'effective', presence: 'optional', source: 'bundled-shared',
      prompt: { reference: 'changed-record-with-body', compactable: true },
      placeholders: ['recordSelection', 'recordDataOrWrite'],
    });
    const execution = selected.nodes[0]!.execution;
    if (execution.kind !== 'agent') throw new Error('Expected agent fixture');
    execution.model.reasoning_effort = 'xhigh';
    installed.global_agents[0]!.model.reasoning_effort = 'low';
    const parsed = DebugGraphsResponseSchema.parse(installed);
    const panel = mount(GraphsPanel, { props: {
      graphs: parsed.graphs, globalAgents: parsed.global_agents, graphsLoading: false, graphsRefreshing: false,
      graphsError: null, graphsRefreshError: null, selectedGraphCardType: 'goal', selectedGraph: parsed.graphs[0]!,
    } });
    expect(panel.get('[data-testid="debug-global-agents"] pre').text()).toContain('"reasoning_effort": "low"');
    const diagram = mount(DebugGraphDiagram, { props: { graph: selected } });
    expect(diagram.get('.graph-details > pre').text()).toContain('"reasoning_effort": "xhigh"');
    expect(diagram.get('.graph-details > pre').text()).toContain('"recordDataOrWrite"');
    Object.assign(execution.model, { reasoning_effort: 'minimal' });
    expect(DebugGraphsResponseSchema.safeParse(installed).success).toBe(false);
  });

  it('owns initial and retained refresh state independently', async () => {
    api.getDebugGraphs.mockResolvedValueOnce({ global_agents:[globalAgent],graphs: [graph] });
    const store = useDebugStore();
    await store.fetchGraphs();
    expect(store.graphs).toEqual([graph]);
    expect(store.globalAgents).toEqual([globalAgent]);
    expect(store.graphsError).toBeNull();

    let rejectRefresh!: (error: Error) => void;
    api.getDebugGraphs.mockReturnValueOnce(new Promise((_resolve, reject) => { rejectRefresh = reject; }));
    const pending = store.fetchGraphs();
    expect(store.graphsRefreshing).toBe(true);
    rejectRefresh(new Error('offline'));
    await pending;
    expect(store.graphs).toEqual([graph]);
    expect(store.graphsRefreshError).toBe('Failed to fetch compiled graphs');
    expect(store.graphsRefreshing).toBe(false);
  });

  it('renders versioned initializer data and independent node selections without interpreting template macros', () => {
    const template = '# {{cardTitle}} at {{nodeId}} ${LITERAL}';
    const selected = DebugGraphsResponseSchema.parse({ global_agents: [globalAgent], graphs: [{ ...graph,
      records: graph.records.map(record => record.name === 'status.md' ? { ...record, initialization: { format_version: 1, template } } : record),
      nodes: graph.nodes.map(node => ({ ...node, initialize_records: ['status.md'] })),
    }] }).graphs[0]!;
    const wrapper = mount(DebugGraphDiagram, { props: { graph: selected } });
    expect(wrapper.get('.graph-summary').text()).toContain('node-entry template (format 1)');
    expect(wrapper.get('.graph-summary pre').text()).toBe(template);
    expect(wrapper.get('.graph-summary').text()).toContain('plan: status.md');
    expect(DebugGraphsResponseSchema.safeParse({ global_agents: [globalAgent], graphs: [{ ...selected,
      records: selected.records.map(record => record.name === 'status.md' ? { ...record, initialization: { content: template, at: ['first_required_entry'] } } : record),
    }] }).success).toBe(false);
  });

  it('renders selected global declarations without prompt bodies or paths',()=>{
    const wrapper=mount(GraphsPanel,{props:{graphs:[graph],globalAgents:[globalAgent],graphsLoading:false,graphsRefreshing:false,graphsError:null,graphsRefreshError:null,selectedGraphCardType:'goal',selectedGraph:graph}});
    const global=wrapper.get('[data-testid="debug-global-agents"]');
    expect(global.text()).toContain('Selected global agents');
    expect(global.text()).toContain('"agent_name": "analyst"');
    expect(global.text()).toContain('"compactable": false');
    expect(global.text()).not.toContain('reasoning_effort');
    expect(global.text()).not.toMatch(/prompt body|\.saivage|"path"/i);
    expect(global.get('pre').element.textContent).toBe(JSON.stringify(globalAgent, null, 2));
    expect(global.find('.json-token-key').exists()).toBe(true);
    expect((global.get('details').element as HTMLDetailsElement).open).toBe(false);
  });

  it('uses the adjoining key to select exact routes on directed connections', async () => {
    const again = graph.edges[0]!;
    const next = {
      ...again, outcome: 'review', route_id: 'review', target: { kind: 'node', node_id: 'review' },
    } as const;
    const routed = DebugGraphsResponseSchema.parse({ global_agents: [], graphs: [{
      ...graph,
      nodes: [
        { ...graph.nodes[0]!, outcomes: ['again', 'retry', 'review', 'verify', 'done'] },
        { ...graph.nodes[0]!, node_id: 'review', outcomes: ['revise', 'wait', 'retry'] },
      ],
      edges: [
        again,
        { ...again, outcome: 'retry', route_id: 'retry', prompt: null },
        { ...next, route_id: 'review:case:partial', test: { field: 'count', op: 'gt', value: 0 } },
        { ...next, route_id: 'review:case:full', test: { field: 'count', op: 'eq', value: 0 } },
        { ...next, outcome: 'verify', route_id: 'verify' },
        { ...next, source_node_id: 'review', outcome: 'revise', route_id: 'revise', target: { kind: 'node', node_id: 'plan' } },
        { ...next, source_node_id: 'review', outcome: 'wait', route_id: 'wait:pending-notifications', condition: 'pending_notifications', target: { kind: 'terminal', terminal: 'BLOCKED' } },
        { ...next, source_node_id: 'review', outcome: 'retry', route_id: 'retry', target: { kind: 'node', node_id: 'review' } },
        ...graph.edges.slice(1),
      ],
    }] }).graphs[0]!;
    const wrapper = mount(DebugGraphDiagram, { props: { graph: routed } });
    const svg = wrapper.get('svg[role="group"]');
    expect(wrapper.get(`#${svg.attributes('aria-labelledby')}`).text()).toBe('goal compiled workflow');
    expect(wrapper.get(`#${svg.attributes('aria-describedby')}`).text()).toContain('adjoining key');
    expect(svg.findAll('[role="button"]')).toHaveLength(routed.entries.length + routed.nodes.length + routed.terminals.length);
    const connections = svg.findAll('path.route-connection');
    expect(connections).toHaveLength(8);
    for (const path of connections) {
      expect(path.attributes('marker-end')).toBeTruthy();
      expect(path.attributes('role')).toBeUndefined();
      expect(path.attributes('tabindex')).toBeUndefined();
    }
    // Two members share the first loop; three alternatives share the forward arrow.
    // The reverse direction and the other node's loop remain separate connections.
    expect(connections[0]!.classes()).not.toContain('cycle');
    expect(connections[1]!.classes()).not.toContain('cycle');
    expect(connections[2]!.classes()).toContain('cycle');
    expect(connections[2]!.attributes('d')).toMatch(/^M 580 .*, 510 \d+$/);
    expect(connections[3]!.classes()).toContain('conditional-edge');
    expect(connections[4]!.classes()).toContain('cycle');
    expect(connections[6]!.classes()).toContain('runtime-edge');
    expect(wrapper.text()).toContain('plan · planner');
    expect(wrapper.text()).toContain('status.md · work-status.v1');
    expect(wrapper.text()).toContain('Notification recipient');

    const buttons = wrapper.findAll('.route-key button');
    expect(buttons.map((button) => button.get('span').text())).toEqual([
      'plan → again → plan',
      'plan → retry → plan',
      'plan → review (review:case:partial) → review',
      'plan → review (review:case:full) → review',
      'plan → verify → review',
      'review → revise → plan',
      'review → wait (wait:pending-notifications) → BLOCKED · pending notifications',
      'review → retry → review',
      'plan → done → DONE',
      'plan → execution:failed → FAILED · runtime-owned',
      'plan → execution:blocked → BLOCKED · runtime-owned',
    ]);
    expect(wrapper.get('.route-key').text()).toContain('installed possibilities, not observed transitions');
    expect(wrapper.get(`#${buttons[2]!.attributes('aria-describedby')}`).text()).toBe('when count gt 0');
    expect(wrapper.get(`#${buttons[8]!.attributes('aria-describedby')}`).text()).toBe('exports status.md; promotion current');
    const detail = () => JSON.parse(wrapper.get('.graph-details > pre').element.textContent!);
    const summary = wrapper.get('[role="status"]');
    expect(wrapper.get('.graph-node').attributes('aria-pressed')).toBe('true');
    expect(wrapper.findAll('.route-button[aria-pressed="true"]')).toHaveLength(0);
    expect(summary.text()).toBe('Selected: plan node');
    expect(detail()).toEqual(routed.nodes[0]);

    for (const [member, connection] of [[0, 0], [1, 0], [2, 1], [3, 1], [4, 1], [5, 2], [6, 3], [7, 4], [8, 5], [9, 6], [10, 7]] as const) {
      const button = buttons[member]!;
      await button.trigger('click');
      expect(wrapper.findAll('.route-button[aria-pressed="true"]')).toHaveLength(1);
      expect(button.attributes('aria-pressed')).toBe('true');
      expect(button.get('.route-selected-cue').text()).toBe('Selected');
      expect(svg.findAll('.selected-connection')).toHaveLength(1);
      expect(connections[connection]!.classes()).toContain('selected-connection');
      expect(wrapper.get('.graph-node').attributes('aria-pressed')).toBe('false');
      expect(summary.text()).toBe(`Selected: ${button.get('span').text()}`);
      expect(detail()).toEqual(routed.edges[member]);
    }
    expect(wrapper.find('.graph-details .json-token-key').exists()).toBe(true);
    expect(wrapper.get('.graph-details').attributes('aria-live')).toBeUndefined();

    const entry = wrapper.get('.graph-entry');
    await entry.trigger('keydown', { key: 'Enter' });
    expect(entry.attributes('aria-pressed')).toBe('true');
    expect(svg.findAll('.selected-connection')).toHaveLength(0);
    expect(summary.text()).toBe('Selected: BACKLOG entry → plan');
    expect(detail()).toEqual(routed.entries[0]);
    const review = wrapper.findAll('.graph-node')[1]!;
    await review.trigger('click');
    expect(entry.attributes('aria-pressed')).toBe('false');
    expect(review.attributes('aria-pressed')).toBe('true');
    expect(summary.text()).toBe('Selected: review node');
    expect(detail()).toEqual(routed.nodes[1]);
    const terminal = wrapper.findAll('.graph-terminal')[2]!;
    await terminal.trigger('keydown', { key: ' ' });
    expect(review.attributes('aria-pressed')).toBe('false');
    expect(terminal.attributes('aria-pressed')).toBe('true');
    expect(summary.text()).toBe('Selected: FAILED terminal');
    expect(detail()).toEqual(routed.terminals[2]);

    await buttons[7]!.trigger('click');
    await wrapper.setProps({ graph: { ...graph, card_type: 'code' } });
    expect(wrapper.findAll('.route-button[aria-pressed="true"]')).toHaveLength(0);
    expect(wrapper.get('.graph-node').attributes('aria-pressed')).toBe('true');
    expect(summary.text()).toBe('Selected: plan node');
    expect(detail()).toEqual(graph.nodes[0]);
  });

  it('accepts and renders a custom leaf type with its effective create_card-free tools',async()=>{
    const custom:DebugGraph={...graph,card_type:'custom-leaf',notification_recipient:'planner',permitted_child_types:[],nodes:graph.nodes.map((node)=>{if(node.execution.kind!=='agent')throw new Error('Expected agent fixture.');return {...node,execution:{...node.execution,capabilities:{format_version:3 as const,grants:node.execution.capabilities.grants.filter((grant)=>grant.tools.includes('activate_card'))}},child_creation_types:[],child_activation_types:[]};})};
    api.getDebugGraphs.mockResolvedValueOnce(DebugGraphsResponseSchema.parse({global_agents:[globalAgent],graphs:[custom]}));
    const store=useDebugStore();await store.fetchGraphs();
    expect(store.graphs?.[0]?.card_type).toBe('custom-leaf');
    const execution=store.graphs![0]!.nodes[0]!.execution;
    if(execution.kind!=='agent')throw new Error('Expected agent fixture.');
    expect(execution.capabilities.grants.flatMap((grant)=>grant.tools)).toEqual(['activate_card']);
    const wrapper=mount(DebugGraphDiagram,{props:{graph:store.graphs![0]!}});
    expect(wrapper.text()).toContain('custom-leaf');
    expect(wrapper.text()).toContain('activate_card');
    expect(wrapper.text()).not.toContain('create_card');
  });

  it('rejects malformed or disclosure-bearing graph payloads at the shared wire contract', () => {
    const node=graph.nodes[0]!;
    if(node.execution.kind!=='agent')throw new Error('Expected agent fixture.');
    expect(DebugGraphsResponseSchema.safeParse({ global_agents:[globalAgent],graphs: [{ ...graph, nodes: [{ ...node, execution:{...node.execution,prompt: { ...node.execution.prompt, text: 'secret prompt body' }} }] }] }).success).toBe(false);
    expect(DebugGraphsResponseSchema.safeParse({ global_agents:[globalAgent],graphs: [{ ...graph, edges: [{ ...graph.edges[0], runtime_owned: undefined }] }] }).success).toBe(false);
    expect(DebugGraphsResponseSchema.safeParse({ global_agents:[{...globalAgent,prompt:{...globalAgent.prompt,path:'/secret'}}],graphs:[graph] }).success).toBe(false);
  });
  it('shows an action and its branch facts without a synthetic agent, model or session', () => {
    const action:DebugGraph={...graph,nodes:graph.nodes.map((node)=>({...node,execution:{kind:'action',action:'acme-analysis.inspect',contract_version:1,provider:{kind:'plugin',name:'acme-analysis'}}})),edges:graph.edges.map((edge,index)=>index===0?{...edge,outcome:'finished',route_id:'finished:case:partial',test:{field:'count',op:'gt',value:0}}:edge)};
    const parsed=DebugGraphsResponseSchema.parse({global_agents:[],graphs:[action]}).graphs[0]!;
    const wrapper=mount(DebugGraphDiagram,{props:{graph:parsed}});
    expect(wrapper.text()).toContain('acme-analysis.inspect');
    expect(wrapper.text()).toContain('contract: 1');
    expect(wrapper.text()).toContain('plugin: acme-analysis');
    expect(wrapper.find('.graph-node').attributes('aria-label')).toContain('action node, acme-analysis.inspect');
    expect(wrapper.get(`#${wrapper.get('.route-button').attributes('aria-describedby')}`).text()).toContain('when count gt 0');
    expect(wrapper.find('.graph-details pre').text()).not.toContain('identity_pattern');
  });
});
