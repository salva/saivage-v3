import { typedPromptRoot } from '../../helpers/system-template-config.js';
import { agentExecution, directEdge } from '../../helpers/workflow-execution.js';
import { describe, expect, it } from '@jest/globals';
import { ProviderRegistry } from '../../../src/agents/provider.js';
import { ModelRouter } from '../../../src/agents/model-router.js';
import { createTestConfigAuthority } from '../../helpers/project-config.js';
import { TEST_SAIVAGE_CONFIG, textChatConfig } from '../../helpers/test-saivage-config.js';
import { bindRuntimeWorkflows } from '../../../src/runtime/card-process/card-process-config.js';
import { projectCompiledGraphs } from '../../../src/runtime/card-process/compiled-graphs-projection.js';
import { DebugGraphsResponseSchema } from '../../../src/contracts/index.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compileProjectWorkflows } from '../../../src/runtime/card-process/card-process-config.js';
import { specializedCardTypes, specializedConfig } from '../../helpers/specialized-config.js';
import { DEFAULT_SAIVAGE_CONFIG, resolveSystemTemplate } from '../../../src/config/system-templates/registry.js';
import { effectiveSaivageConfigSchema } from '../../../src/schemas/saivage-config.js';

function bindConfigured(workflows: Parameters<typeof bindRuntimeWorkflows>[0], config: typeof TEST_SAIVAGE_CONFIG) {
  const registry = new ProviderRegistry(config);
  return bindRuntimeWorkflows(workflows, new ModelRouter(registry), registry, config.compaction.context_utilization_fraction, { internalAnalystEnabled: true });
}

describe('compiled Debug graph projection', () => {
  it('projects external-only declarations without a chain and rejects invalid effort', () => {
    const config = structuredClone(TEST_SAIVAGE_CONFIG);
    config.models.routes.analyst!.reasoning_effort = 'max';
    const registry = new ProviderRegistry(config);
    const graphs = projectCompiledGraphs(bindRuntimeWorkflows(compileProjectWorkflows(config, { defaultPromptRoot: typedPromptRoot }),
      new ModelRouter(registry), registry, 0.8, { internalAnalystEnabled: false }));
    const analyst = graphs.global_agents.find(agent => agent.agent_name === 'analyst')!;
    expect(analyst.model).toMatchObject({ candidates: [], reasoning_effort: 'max' });
    Object.assign(analyst.model, { reasoning_effort: 'minimal' });
    expect(DebugGraphsResponseSchema.safeParse(graphs).success).toBe(false);
  });
  it('remains the startup projection after restart-only reconfiguration and changes only with a fresh artifact', () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-graphs-reconfigure-'));
    try {
      const config = structuredClone(TEST_SAIVAGE_CONFIG);
      config.providers.test!.capabilities!.transportProtocol = 'openai-responses';
      config.models.routes.executor!.reasoning_effort = 'xhigh';
      config.models.routes.oversight!.reasoning_effort = 'low';
      const authority = createTestConfigAuthority(root, { config });
      const current = authority.loadEffective();
      const bind = (effective: typeof current) => bindConfigured(effective.workflows, effective.config);
      const startup = bind(current);
      const before = projectCompiledGraphs(startup);
      expect(before.global_agents.find(agent => agent.agent_name === 'oversight')!.model.reasoning_effort).toBe('low');
      const planner = (projection: typeof before) => agentExecution(projection.graphs.find(g => g.card_type === 'project')!.nodes.find(n => n.node_id === 'plan')!).model;
      expect(planner(before)).not.toHaveProperty('reasoning_effort');
      expect(authority.applyChange({ action: 'set_agent_model_route', agent: 'planner', model_route: 'executor' })).toMatchObject({ success: true, requires_restart: true });
      expect(projectCompiledGraphs(startup)).toEqual(before);
      expect(agentExecution(before.graphs.find((graph) => graph.card_type === 'project')!.nodes.find((node) => node.execution.kind === 'agent' && node.execution.agent_name === 'planner')!).model.route).toBe('planner');
      expect(before.global_agents.map(({agent_name})=>agent_name)).toEqual(['analyst','oversight']);
      const afterRestart = projectCompiledGraphs(bind(authority.loadEffective()));
      expect(planner(afterRestart).reasoning_effort).toBe('xhigh');
      expect(agentExecution(afterRestart.graphs.find((graph) => graph.card_type === 'project')!.nodes.find((node) => node.execution.kind === 'agent' && node.execution.agent_name === 'planner')!).model.route).toBe('executor');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('projects cycles, terminal exports and runtime-owned failures without prompt bodies or account identities', () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-graphs-shape-'));
    try {
      const effective = createTestConfigAuthority(root, { config: TEST_SAIVAGE_CONFIG }).loadEffective();
      const workflows = bindConfigured(effective.workflows, effective.config);
      const projected = projectCompiledGraphs(workflows);
      const graph = projected.graphs.find((candidate) => candidate.card_type === 'project')!;
      expect(projected.global_agents).toEqual([
        expect.objectContaining({agent_name:'analyst',session:{scope:'global',identity:'agent:analyst:global'},prompt:expect.objectContaining({declaration:{reference:'analyst',compactable:true}})}),
        expect.objectContaining({agent_name:'oversight',session:{scope:'global',identity:'agent:oversight:global'},prompt:expect.objectContaining({declaration:{reference:'oversight',compactable:true}})}),
      ]);
      expect(graph.notification_recipient).toBe('planner');
      expect(graph.entries).toEqual([
        { entry: 'BACKLOG', node_id: 'plan', prompt: null },
        { entry: 'CHANGED', node_id: 'plan', prompt: null },
        { entry: 'BLOCKED', node_id: 'plan', prompt: null },
        { entry: 'STOPPED', node_id: 'recover', prompt: { reference: 'stopped-recovery', compactable: true } },
      ]);
      expect(graph.edges.slice(0, 7).map((edge) => edge.outcome)).toEqual([
        'notification:interrupt',
        'admit_review',
        'blocked',
        'failed',
        'assess_completion',
        'execution:failed',
        'execution:blocked',
      ]);
      expect(graph.edges).toEqual(expect.arrayContaining([
        expect.objectContaining({ route_id: 'admit_review', test: null,
          source_node_id: 'plan',
          outcome: 'admit_review',
          runtime_owned: false,
          condition: 'default',
          prompt: { reference: 'specialized-plan-to-review', compactable: true },
          target: { kind: 'node', node_id: 'review' },
        }),
        expect.objectContaining({ route_id: 'revision_required', test: null, source_node_id: 'review', outcome: 'revision_required', target: { kind: 'node', node_id: 'plan' } }),
        expect.objectContaining({ source_node_id: 'review', outcome: 'approved', target: { kind: 'node', node_id: 'assess-completion' }, export_records: [], promotion: null }),
        expect.objectContaining({ source_node_id: 'assess-completion', outcome: 'complete_reviewed', export_records: ['status.md'], promotion: { kind: 'latest-node', node_id: 'review' } }),
        expect.objectContaining({ route_id: 'execution:failed', test: null, source_node_id: 'plan', outcome: 'execution:failed', runtime_owned: true, target: { kind: 'terminal', terminal: 'FAILED' } }),
      ]));
      expect(JSON.stringify(graph)).not.toMatch(/prompt body|account|contractDescription|\.saivage/i);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.each(['classic-typed', 'lean'] as const)('projects every %s entry, node, requirement, edge, export, and promotion exactly', profile => {
    const template = resolveSystemTemplate(profile);
    const expected = profile === 'lean' ? template.config.card_types! : specializedCardTypes();
    const selected = profile === 'lean' ? effectiveSaivageConfigSchema.parse(template.config) : specializedConfig();
    selected.models=structuredClone(TEST_SAIVAGE_CONFIG.models);selected.providers=structuredClone(TEST_SAIVAGE_CONFIG.providers);
    selected.providers.test.capabilities={...selected.providers.test.capabilities,transportProtocol:'openai-responses',imageInput:true};
    const config=effectiveSaivageConfigSchema.parse(selected);
    const bound=bindConfigured(compileProjectWorkflows(config,{defaultPromptRoot:template.promptRoot}),config);
    const projected=projectCompiledGraphs(bound);
    const response = DebugGraphsResponseSchema.parse(projected);
    const review = response.graphs.find(graph => graph.card_type === 'project')!.nodes.find(node => node.node_id === 'review')!;
    const planner = response.graphs.find(graph => graph.card_type === 'project')!.nodes.find(node => node.node_id === 'plan')!;
    if (profile === 'lean') {
      const serialized = JSON.stringify(response);
      expect(serialized).not.toMatch(/"account"|contractDescription|\.saivage|vocabularySnippet/);
      expect(review.record_prompts.find(input => input.record === 'status.md')!.placeholders).toEqual(['recordSelection']);
      for (const graph of response.graphs) for (const node of graph.nodes) {
        const execution = agentExecution(node);
        const agent = execution.agent_name;
        expect(execution.session).toEqual({ scope: 'card', identity_pattern: `agent:${agent}:<card-id>` });
        expect(execution.model.route).toBe(config.agents[agent]!.model_route);
        expect(execution.prompt.declaration.reference).toBe(agent);
      }
      for (const workflow of bound.cardTypes.values()) for (const prompt of workflow.processPrompts.values())
        expect(serialized).not.toContain(JSON.stringify(prompt.text));
    }
    for (const [node, record] of [[planner, profile === 'lean' ? 'plan.md' : 'status.md'], [review, 'review.md']] as const) {
      const declaration = node.record_prompts.find(input => input.record === record)!;
      expect(declaration.placeholders).toEqual(['recordSelection', 'recordDataOrWrite']);
      expect(declaration).not.toHaveProperty('continuingOwn');
      expect(declaration).not.toHaveProperty('content');
      Object.assign(declaration, { placeholders: ['unknown'] });
      expect(DebugGraphsResponseSchema.safeParse(response).success).toBe(false);
      declaration.placeholders = ['recordSelection', 'recordDataOrWrite'];
    }
    expect(review.descendant_context?.delivery).toBe('on_demand');
    Object.assign(review.descendant_context!, { delivery: 'inventory' });
    expect(DebugGraphsResponseSchema.safeParse(response).success).toBe(false);
    expect(projected.graphs.map(({card_type})=>card_type)).toEqual(Object.keys(expected));
    for(const [cardType,source] of Object.entries(expected)){
      const graph=projected.graphs.find((candidate)=>candidate.card_type===cardType)!;
      expect(graph.permitted_child_types).toEqual(source.permitted_child_types);
      expect(graph.notification_recipient).toBe(source.workflow.notification_recipient);
      expect(graph.records).toEqual(Object.entries(source.records).map(([name,record])=>({name,...record,initialization:record.initialization??null})));
      expect(graph.entries).toEqual(Object.entries(source.workflow.entries).map(([entry,target])=>({entry,node_id:target.node,prompt:target.prompt?{reference:target.prompt.reference,compactable:target.prompt.compactable??true,...(target.prompt.compaction_key===undefined?{}:{compaction_key:target.prompt.compaction_key})}:null})));
      expect(graph.nodes.map((node)=>({ node_id:node.node_id, process:agentExecution(node).prompt.process, correction:agentExecution(node).prompt.correction, requirements:node.requirements, descendant_context:node.descendant_context, outcomes:node.outcomes, execution: { kind: 'agent', agent_name:agentExecution(node).agent_name } }))).toEqual(Object.entries(source.workflow.nodes).map(([nodeId,node])=>({ node_id:nodeId, process:{reference:agentExecution(node).prompt.reference,compactable:agentExecution(node).prompt.compactable??true}, correction:{reference:agentExecution(node).correction_prompt.reference,compactable:agentExecution(node).correction_prompt.compactable??true,...(agentExecution(node).correction_prompt.compaction_key===undefined?{}:{compaction_key:agentExecution(node).correction_prompt.compaction_key})}, requirements:Object.entries(node.records??{}).map(([record_name,{mode,gate}])=>({record_name,mode,gate})),
        descendant_context: node.descendant_context ? {
          records: node.descendant_context.records,
          require_unchanged_until_accept: node.descendant_context.require_unchanged_until_accept,
          ...(cardType === 'project' && config.agents[agentExecution(node).agent]!.project_descendant_delivery
            ? { delivery: 'on_demand' } : {}),
        } : null,
        outcomes:Object.keys(node.edges), execution: { kind: 'agent', agent_name:agentExecution(node).agent } })));
      const declaredPrompt = (prompt: {reference:string;compactable?:boolean;compaction_key?:string}|undefined) => prompt ? {reference:prompt.reference,compactable:prompt.compactable??true,...(prompt.compaction_key===undefined?{}:{compaction_key:prompt.compaction_key})} : null;
      const expectedEdges=Object.entries(source.workflow.nodes).flatMap(([nodeId,node])=>[
        { route_id:'notification:interrupt',test:null,source_node_id:nodeId,outcome:'notification:interrupt',runtime_owned:true,condition:'default',prompt:declaredPrompt(source.workflow.entries.STOPPED.prompt),target:{kind:'node',node_id:source.workflow.entries.STOPPED.node},export_records:[],promotion:null},
        ...Object.entries(node.edges).flatMap(([outcome,configured])=>{
          const edge=directEdge(configured),target=edge.target,pending=edge.pending_notifications;
          return [
            {route_id:outcome,test:null,source_node_id:nodeId,outcome,runtime_owned:false,condition:'default',prompt:declaredPrompt(edge.prompt),target:'node'in target?{kind:'node',node_id:target.node}:{kind:'terminal',terminal:target.terminal},export_records:'terminal'in target?target.export_records:[],promotion:'terminal'in target?(target.promote==='current'?{kind:'current'}:{kind:'latest-node',node_id:target.promote.latest_node}):null},
            ...(pending?[{route_id:`${outcome}:pending-notifications`,test:null,source_node_id:nodeId,outcome,runtime_owned:false,condition:'pending_notifications',prompt:declaredPrompt(pending.prompt),target:{kind:'node',node_id:pending.node},export_records:[],promotion:null}]:[]),
          ];
        }),
        {route_id:'execution:failed',test:null,source_node_id:nodeId,outcome:'execution:failed',runtime_owned:true,condition:'default',prompt:null,target:{kind:'terminal',terminal:'FAILED'},export_records:[],promotion:null},
        {route_id:'execution:blocked',test:null,source_node_id:nodeId,outcome:'execution:blocked',runtime_owned:true,condition:'default',prompt:null,target:{kind:'terminal',terminal:'BLOCKED'},export_records:[],promotion:null},
      ]);
      expect(graph.edges).toEqual(expectedEdges);
    }
  });

  it('keeps omitted-default projection byte-identical to the explicit Lean default',()=>{
    const lean = textChatConfig(DEFAULT_SAIVAGE_CONFIG);
    const explicit=bindConfigured(compileProjectWorkflows(lean),lean);
    const root=mkdtempSync(join(tmpdir(),'saivage-selected-standard-'));try{const globals=structuredClone(lean) as Record<string,unknown>;delete globals.card_types;const omitted=createTestConfigAuthority(root,{config:globals,prompts:'project'}).loadEffective();const omittedBound=bindConfigured(omitted.workflows,omitted.config);expect(projectCompiledGraphs(omittedBound)).toEqual(projectCompiledGraphs(explicit));}finally{rmSync(root,{recursive:true,force:true});}
  });
});
