import { typedPromptRoot, templateConfig } from '../../helpers/system-template-config.js';
import { agentExecution, directEdge } from '../../helpers/workflow-execution.js';
import { setRecordWriteGrants, writeRecordPatterns } from '../../helpers/capability-grants.js';
import { afterEach,describe,expect,it } from '@jest/globals';
import { mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Ajv } from 'ajv';

import { DEFAULT_SAIVAGE_CONFIG,resolveSystemTemplate } from '../../../src/config/system-templates/registry.js';
import { EMIT_RESULT_SUMMARY_MAX_CHARS,MissingAgentModelRouteError,bindRuntimeWorkflows,cardProcessEntryForStatus,compileProjectWorkflows,describeNodeResultContract,nodeResultSchema,nodeResultToolDefinition,processNodeOutcomes } from '../../../src/runtime/card-process/card-process-config.js';
import { effectiveSaivageConfigSchema,saivageConfigSchema,type SaivageConfig } from '../../../src/schemas/saivage-config.js';
import type { CardStatus } from '../../../src/schemas/index.js';
import { ProviderRegistry } from '../../../src/agents/provider.js';
import { ModelRouter } from '../../../src/agents/model-router.js';
import { formatVocabularySnippet } from '../../../src/tools/prompt-api.js';
import { createPromptTemplateRegistry, renderCompiledPrompt } from '../../../src/utils/prompt-api.js';
import { projectCompiledGraphs } from '../../../src/runtime/card-process/compiled-graphs-projection.js';
import { specializedCardTypes, specializedConfig } from '../../helpers/specialized-config.js';

const source = specializedConfig;
function bundledProviders(): SaivageConfig['providers'] {
  return { test: {
    models: ['gpt-5.6', 'gpt-6.2-sol', 'gpt-6.3-astra'],
    capabilities: { transportProtocol: 'openai-responses', contextWindowTokens: 100_000, maxOutputTokens: 10_000 },
  } };
}
function leanSource():SaivageConfig{return effectiveSaivageConfigSchema.parse(structuredClone(resolveSystemTemplate('lean').config));}
const leanPromptRoot=resolveSystemTemplate('lean').promptRoot;
function failure(change:(value:SaivageConfig)=>void,message:RegExp,profile:'lean'|'classic-typed'='classic-typed'):void{const value=profile==='lean'?leanSource():source();change(value);expect(()=>compileProjectWorkflows(value,profile==='lean'?{defaultPromptRoot:leanPromptRoot}:{defaultPromptRoot:typedPromptRoot})).toThrow(message);}
function compiledDeclaration(value:{reference:string;compactable?:boolean;compaction_key?:string}|undefined|null){return value?{promptId:value.reference,compactable:value.compactable??true,...(value.compaction_key===undefined?{}:{compactionKey:value.compaction_key})}:null;}
const roots:string[]=[];afterEach(()=>{while(roots.length)rmSync(roots.pop()!,{recursive:true,force:true});});

describe('named-agent card-type workflow compilation',()=>{
  it('uses the selected global fragment declaration and keeps loaded renders independent of later edits', () => {
    const root = mkdtempSync(join(tmpdir(), 'marked-global-'));
    roots.push(root);
    const overrides = join(root, '.saivage/config/prompts');
    for (const kind of ['agents', 'fragments']) mkdirSync(join(overrides, kind, '_shared'), { recursive: true });
    writeFileSync(join(overrides, 'agents/_shared/analyst.md'), '{{>piece}}\n{{>piece}}');
    const path = join(overrides, 'fragments/_shared/piece.md');
    writeFileSync(path, '{{show_once}}{{vocabularySnippet}}');
    const registry = () => createPromptTemplateRegistry(compileProjectWorkflows(source(), { defaultPromptRoot: typedPromptRoot, projectRoot: root }));
    const marked = registry();
    writeFileSync(path, '{{vocabularySnippet}}');
    const render = (templates: ReturnType<typeof registry>) =>
      templates.render({ kind: 'global-agent' }, 'analyst', { vocabularySnippet: '😀' });
    expect(render(marked)).toStrictEqual({ text: '😀\n😀', show_once: [{ start: 0, end: 2 }, { start: 3, end: 5 }] });
    expect(render(registry())).toStrictEqual({ text: '😀\n😀' });
  });

  it('freezes the selected delivery only for project review, not goal or leaf nodes', () => {
    const compiled = compileProjectWorkflows(source(), { defaultPromptRoot: typedPromptRoot });
    const selections = [];
    for (const [type, workflow] of compiled.cardTypes) {
      for (const state of workflow.states.values()) {
        if (state.kind !== 'node' || !state.descendantContext) continue;
        expect(Object.isFrozen(state.descendantContext)).toBe(true);
        selections.push([type, state.nodeId, state.descendantContext.delivery]);
      }
    }
    expect(selections).toEqual([
      ['project', 'review', 'on_demand'],
      ['goal', 'review', 'inventory'],
    ]);
  });
  it('compiles initializer source fields into an independently rendered entry-context template', () => {
    const value=source(); const template='{{cardType}}/{{cardId}}/{{cardTitle}}/{{nodeId}}/{{recordName}} ${LITERAL}';
    value.card_types.project!.records['status.md']!.initialization={format_version:1,template};
    const initialized=compileProjectWorkflows(value, { defaultPromptRoot: typedPromptRoot }).cardTypes.get('project')!.records.get('status.md')!.initialization!;
    expect({format_version:initialized.format_version,template:initialized.template}).toEqual(value.card_types.project!.records['status.md']!.initialization);
    expect(Object.isFrozen(initialized.compiled)).toBe(true);
    expect(renderCompiledPrompt({kind:'record-initializer',cardType:'project'},'status.md',initialized.compiled,{cardType:'project',cardId:'project',cardTitle:'Literal {{cardId}}',nodeId:'plan',recordName:'status.md'}).text).toBe('project/project/Literal {{cardId}}/plan/status.md ${LITERAL}');
  });
  it('requires recipient-first STOPPED across Lean, typed architecture and custom child-bearing workflows without enforcing dispatch tools',()=>{
    for (const profile of ['lean','classic-typed'] as const) {
      const config=effectiveSaivageConfigSchema.parse(structuredClone(resolveSystemTemplate(profile).config));
      const compiled=compileProjectWorkflows(config,{defaultPromptRoot:resolveSystemTemplate(profile).promptRoot});
      for (const [type, process] of compiled.cardTypes) {
        const entry=process.states.get('entry:STOPPED')!.on.get('entry:route')!;
        const recipient=process.states.get(entry.targetStateId)!;
        if (recipient.kind!=='node') throw new Error(`Missing STOPPED node for ${type}.`);
        expect(agentExecution(recipient).agent.name).toBe(process.notificationRecipient);
        for (const state of process.states.values()) if(state.kind==='node') expect(state.on.get('notification:interrupt')).toMatchObject({targetStateId:entry.targetStateId,semantic:{kind:'notification-interrupt'}});
      }
      if (profile==='classic-typed') {
        const architecture=compiled.cardTypes.get('architecture')!;
        for (const node of ['draft','component-review','system-review']) expect(architecture.states.get(`node:${node}`)!.on.get('notification:interrupt')?.targetStateId).toBe('node:draft');
      }
      const broken=structuredClone(config);
      broken.card_types.project!.workflow.entries.STOPPED.node='review';
      expect(()=>compileProjectWorkflows(broken,{defaultPromptRoot:resolveSystemTemplate(profile).promptRoot})).toThrow(/entries\.STOPPED must target a node run by notification recipient/);
    }
    const custom=source();
    custom.agents.advisor={...custom.agents.planner!,capabilities:{format_version:3,grants:custom.agents.planner!.capabilities.grants.map((grant)=>({...grant,tools:grant.tools.filter((tool)=>tool!=='activate_card'&&tool!=='create_card')})).filter((grant)=>grant.tools.length>0)},model_route:'planner'};
    const goal=custom.card_types.goal!;
    goal.workflow.notification_recipient='advisor';
    for(const node of Object.values(goal.workflow.nodes)) if(agentExecution(node).agent==='planner') agentExecution(node).agent='advisor';
    expect(compileProjectWorkflows(custom, { defaultPromptRoot: typedPromptRoot }).cardTypes.get('goal')?.planningNotificationTarget).toBe(false);
  });
  it('enforces the trimmed UTF-16 summary limit at runtime without a wire maxLength',()=>{
    const process=compileProjectWorkflows(source(), { defaultPromptRoot: typedPromptRoot }).cardTypes.get('project')!;
    const [stateId]=[...process.states].find(([,candidate])=>candidate.kind==='node')!;
    const outcome=processNodeOutcomes(process,stateId)[0]!;
    const schema=nodeResultSchema(process,stateId);
    const parameters=nodeResultToolDefinition(process,stateId).function.parameters;
    const description=`After trimming leading and trailing whitespace, the summary must be a nonempty string of at most ${EMIT_RESULT_SUMMARY_MAX_CHARS} UTF-16 code units.`;
    expect(parameters).toEqual({type:'object',properties:{outcome:{type:'string',enum:processNodeOutcomes(process,stateId)},summary:{type:'string',minLength:1,description}},required:['outcome','summary'],additionalProperties:false});
    expect(describeNodeResultContract(process,stateId)).toContain(`and summary. ${description}`);
    const validate=new Ajv().compile(parameters);
    expect(EMIT_RESULT_SUMMARY_MAX_CHARS).toBe(2000);
    const boundary='x'.repeat(1998)+'😀';
    for(const [summary,expected] of [
      ['x'.repeat(2000),'x'.repeat(2000)],
      [`  ${boundary}  `,boundary],
      [' \tfirst\nsecond \n','first\nsecond'],
    ] as const){
      expect(schema.parse({outcome,summary})).toEqual({outcome,summary:expected});
      expect(validate({outcome,summary})).toBe(true);
    }
    for(const summary of ['x'.repeat(2001),'x'.repeat(1999)+'😀','   ']){
      expect(schema.safeParse({outcome,summary}).success).toBe(false);
      expect(validate({outcome,summary})).toBe(true);
    }
    for(const result of [{outcome,summary:''},{outcome:'not-a-node-outcome',summary:'result'},{outcome},{summary:'result'},{outcome,summary:'result',extra:true}]){
      expect(schema.safeParse(result).success).toBe(false);
      expect(validate(result)).toBe(false);
    }
  });
  it('compiles the Lean template source and the derived default identically',()=>{
    const template=resolveSystemTemplate('lean');
    const fromTemplate=compileProjectWorkflows(effectiveSaivageConfigSchema.parse(structuredClone(template.config)),{defaultPromptRoot:template.promptRoot});
    const derived=compileProjectWorkflows(DEFAULT_SAIVAGE_CONFIG);
    expect(fromTemplate).toEqual(derived);
  });
  it('compiles and projects each consuming declaration policy without changing selected prompt text',()=>{
    const baseline=compileProjectWorkflows(effectiveSaivageConfigSchema.parse(templateConfig(resolveSystemTemplate('classic-git'))),{defaultPromptRoot:resolveSystemTemplate('classic-git').promptRoot}).cardTypes.get('goal')!;
    const config=effectiveSaivageConfigSchema.parse(templateConfig(resolveSystemTemplate('classic-git')));
    config.agents.planner!.prompt={reference:'planner',compactable:false};
    config.agents.analyst!.prompt={reference:'analyst',compactable:false};
    const project=config.card_types.goal!;
    agentExecution(project.workflow.nodes.plan!).prompt={reference:'plan',compactable:false};
    agentExecution(project.workflow.nodes.plan!).correction_prompt={reference:'correct-plan-result',compactable:false,compaction_key:' correction key '};
    project.workflow.entries.STOPPED.prompt={reference:'stopped-recovery',compactable:false,compaction_key:' entry key '};
    directEdge(project.workflow.nodes.plan!.edges.admit_review!).prompt={reference:'plan-to-review',compactable:false,compaction_key:' edge key '};
    directEdge(project.workflow.nodes.review!.edges.approved!).pending_notifications!.prompt={reference:'review-to-notifications',compactable:false,compaction_key:' notification key '};
    const compiled=compileProjectWorkflows(config,{defaultPromptRoot:resolveSystemTemplate('classic-git').promptRoot});
    const workflow=compiled.cardTypes.get('goal')!;
    const plan=workflow.states.get('node:plan')!;
    if(plan.kind!=='node')throw new Error('Missing compiled plan node.');
    expect(agentExecution(plan).agent.prompt).toEqual({reference:'planner',compactable:false});
    expect(agentExecution(plan).prompt).toEqual({promptId:'plan',compactable:false});
    expect(agentExecution(plan).correctionPrompt).toEqual({promptId:'correct-plan-result',compactable:false,compactionKey:' correction key '});
    expect(workflow.processPrompts.get(agentExecution(plan).prompt.promptId)?.text).toBe(baseline.processPrompts.get('plan' as never)?.text);
    config.providers=bundledProviders();
    const registry=new ProviderRegistry(config);
    const bound=bindRuntimeWorkflows(compiled,new ModelRouter(registry),registry,config.compaction.context_utilization_fraction, { internalAnalystEnabled: true });
    const projected = projectCompiledGraphs(bound);
    const graph = projected.graphs.find(({ card_type }) => card_type === 'goal')!;
    const analyst = projected.global_agents.find(({ agent_name }) => agent_name === 'analyst')!;
    const execution = agentExecution(graph.nodes.find(({ node_id }) => node_id === 'plan')!);
    for (const { capabilities } of [analyst, execution]) {
      expect(capabilities.format_version).toBe(3);
      expect(capabilities.grants.flatMap(({ tools }) => tools)).not.toContain('reorder_child');
    }
    expect(analyst.prompt.declaration).toEqual({reference:'analyst',compactable:false});
    expect(execution.prompt).toMatchObject({
      declaration:{reference:'planner',compactable:false},
      process:{reference:'plan',compactable:false},
      correction:{reference:'correct-plan-result',compactable:false,compaction_key:' correction key '},
    });
    expect(graph.entries.find(({entry})=>entry==='STOPPED')?.prompt).toEqual({reference:'stopped-recovery',compactable:false,compaction_key:' entry key '});
    expect(graph.edges).toEqual(expect.arrayContaining([
      expect.objectContaining({source_node_id:'plan',outcome:'admit_review',condition:'default',prompt:{reference:'plan-to-review',compactable:false,compaction_key:' edge key '}}),
      expect.objectContaining({source_node_id:'review',outcome:'approved',condition:'pending_notifications',prompt:{reference:'review-to-notifications',compactable:false,compaction_key:' notification key '}}),
    ]));
  });
  it('compiles exact selected globals and capability-derived planning targets',()=>{const compiled=compileProjectWorkflows(source(), { defaultPromptRoot: typedPromptRoot });expect([...compiled.selectedGlobalParticipants.keys()]).toEqual(['analyst','oversight']);expect(compiled.oversight).toMatchObject({name:'oversight',session:'global',skills:false});expect(compiled.cardTypes.get('project')?.planningNotificationTarget).toBe(true);expect(compiled.cardTypes.get('code')?.planningNotificationTarget).toBe(false);expect(createPromptTemplateRegistry(compiled).render({kind:'global-agent'},'oversight',{vocabularySnippet:formatVocabularySnippet(compiled.cardTypeVocabulary)}).text).toBe(renderCompiledPrompt({kind:'global-agent'},compiled.oversight.name,compiled.oversightPrompt.compiled,{vocabularySnippet:formatVocabularySnippet(compiled.cardTypeVocabulary)}).text);});
  it('admits configured Oversight subsets without requiring or restoring the shipped full policy',()=>{
    for(const tools of [[], ['get_card', 'queue_notification']]){
      const config=source();config.agents.oversight!.capabilities.grants=config.agents.oversight!.capabilities.grants.map((grant)=>({...grant,tools:grant.tools.filter((tool)=>tools.includes(tool))})).filter((grant)=>grant.tools.length>0);
      expect(compileProjectWorkflows(config, { defaultPromptRoot: typedPromptRoot }).oversight.tools.map((tool)=>tool.name)).toEqual(tools);
    }
  });
  it('rejects every invalid selected Oversight authority even while disabled',()=>{
    failure((value)=>{value.oversight.enabled=false;value.oversight.agent=value.analyst_agent;value.agents.oversight!.capabilities.grants=[];},/must differ/);
    failure((value)=>{value.oversight.enabled=false;value.agents.oversight!.session='card';value.agents.oversight!.capabilities.grants=[];},/global session/);
    failure((value)=>{value.agents.oversight!.capabilities.grants.push({tools:['create_card'],resources:[{kind:'card',scopes:['all']}]});},/forbidden/);
    failure((value)=>{value.agents.oversight!.capabilities.grants.push({tools:['write'],resources:[{kind:'record',scopes:['all'],patterns:['status.md']}]});},/forbidden/);
    failure((value)=>{value.agents.oversight!.skills=true;value.agents.oversight!.capabilities.grants.push({tools:['skill']});},/skills: false/);
    failure((value)=>{value.agents.oversight!.capabilities.grants=[{tools:['run_command']}];},/forbidden/);
  });
  it('requires the complete Oversight section and validates its disabled route without provider I/O',()=>{
    const missing=structuredClone(DEFAULT_SAIVAGE_CONFIG) as Record<string,unknown>;delete missing.oversight;
    expect(()=>saivageConfigSchema.parse(missing)).toThrow();
    const config=source();config.oversight.enabled=false;delete config.models.routes.oversight;
    const registry=new ProviderRegistry(config);
    expect(()=>bindRuntimeWorkflows(compileProjectWorkflows(config, { defaultPromptRoot: typedPromptRoot }),new ModelRouter(registry),registry,config.compaction.context_utilization_fraction, { internalAnalystEnabled: true })).toThrow(expect.objectContaining({
      constructor: MissingAgentModelRouteError,
      message: "Configuration workflow compilation failed: an agent's model_route does not name a route in models.routes.",
    }));
  });
  it('derives planning eligibility from custom recipient capabilities rather than role or type spelling',()=>{
    const config=source();
    config.agents.strategist={...config.agents.planner!,model_route:'planner'};
    delete config.agents.planner;
    for(const cardType of Object.values(config.card_types)){
      if(cardType.workflow.notification_recipient==='planner')cardType.workflow.notification_recipient='strategist';
      for(const node of Object.values(cardType.workflow.nodes))if(agentExecution(node).agent==='planner')agentExecution(node).agent='strategist';
    }
    const custom=structuredClone(config.card_types.goal!);custom.permitted_child_types=[];config.card_types.project!.permitted_child_types=['strategy-scope'];config.card_types={'project':config.card_types.project!,'strategy-scope':custom};
    const compiled=compileProjectWorkflows(config, { defaultPromptRoot: typedPromptRoot });
    expect(compiled.cardTypes.get('project')).toMatchObject({notificationRecipient:'strategist',planningNotificationTarget:true});
    expect(compiled.cardTypes.get('strategy-scope')).toMatchObject({notificationRecipient:'strategist',planningNotificationTarget:false});
    const names = compiled.cardTypes.get('strategy-scope')!.cardSessionAgentNames;
    expect([...names]).toEqual(['strategist', 'reviewer']);
    expect(Object.isFrozen(names)).toBe(true);
    for (const mutator of ['add', 'delete', 'clear']) expect(names).not.toHaveProperty(mutator);
  });
  it('compiles the exact complete specialized set with only defined roles and compiler-owned runtime edges',()=>{
    const expected=specializedCardTypes();
    const config=specializedConfig();
    const compiled=compileProjectWorkflows(config,{defaultPromptRoot:resolveSystemTemplate('classic-typed').promptRoot});
    expect([...compiled.cardTypes.keys()]).toEqual(Object.keys(expected));
    const roles=new Set<string>();
    for(const [cardType,expectedCardType] of Object.entries(expected)){
      const workflow=compiled.cardTypes.get(cardType as never)!;
      expect(workflow.notificationRecipient).toBe(expectedCardType.workflow.notification_recipient);
      expect([...workflow.permittedChildTypes]).toEqual(expectedCardType.permitted_child_types);
      expect([...workflow.records.values()].map(({name,format,schema,bootstrap,initialization})=>({name,format,schema,bootstrap,initialization:initialization?{format_version:initialization.format_version,template:initialization.template}:null}))).toEqual(Object.entries(expectedCardType.records).map(([name,record])=>({name,...record,initialization:record.initialization??null})));
      for(const [entry,expectedEntry] of Object.entries(expectedCardType.workflow.entries)){
        const route=workflow.states.get(`entry:${entry}`)!.on.get('entry:route')!;
        expect(route).toMatchObject({targetStateId:`node:${expectedEntry.node}`,reenter:false,semantic:{kind:'entry-route',prompt:compiledDeclaration(expectedEntry.prompt)}});
      }
      for(const [nodeId,expectedNode] of Object.entries(expectedCardType.workflow.nodes)){
        const state=workflow.states.get(`node:${nodeId}`)!;if(state.kind!=='node')throw new Error(`missing ${cardType}/${nodeId}`);
        roles.add(agentExecution(state).agent.name);
        expect({agent:agentExecution(state).agent.name,prompt:agentExecution(state).prompt,correction:agentExecution(state).correctionPrompt,requirements:state.requirements.map(({definition,mode,gate})=>[definition.name,mode,gate]),descendant:state.descendantContext&&{records:state.descendantContext.records.map(({name})=>name),require_unchanged_until_accept:state.descendantContext.requireUnchangedUntilAccept}}).toEqual({agent:agentExecution(expectedNode).agent,prompt:compiledDeclaration(agentExecution(expectedNode).prompt),correction:compiledDeclaration(agentExecution(expectedNode).correction_prompt),requirements:Object.entries(expectedNode.records??{}).map(([name,{mode,gate}])=>[name,mode,gate]),descendant:expectedNode.descendant_context?{records:expectedNode.descendant_context.records,require_unchanged_until_accept:expectedNode.descendant_context.require_unchanged_until_accept}:null});
        for(const [outcome,expectedEdge] of Object.entries(expectedNode.edges)){
          const expectedRoute = directEdge(expectedEdge);
          const expectedTarget = expectedRoute.target;
          const route=state.on.get(`result:${outcome}`)!;
          expect(route.semantic).toMatchObject({kind:'configured-outcome',outcome,prompt:compiledDeclaration(expectedRoute.prompt)});
          if('node' in expectedTarget){expect(route).toMatchObject({targetStateId:`node:${expectedTarget.node}`,reenter:expectedTarget.node===nodeId});}
          else {expect(route.targetStateId).toBe(`terminal:${expectedTarget.terminal}`);if(route.semantic.kind!=='configured-outcome'||!route.semantic.terminalBehavior)throw new Error('missing terminal behavior');expect(route.semantic.terminalBehavior).toEqual({promotion:expectedTarget.promote==='current'?{kind:'current'}:{kind:'latest-node',nodeId:expectedTarget.promote.latest_node},exportRecords:expectedTarget.export_records.map((name)=>workflow.records.get(name)!)});}
          if(expectedRoute.pending_notifications)expect(state.on.get(`result:${outcome}:pending-notifications`)).toEqual({targetStateId:`node:${expectedRoute.pending_notifications.node}`,reenter:expectedRoute.pending_notifications.node===nodeId,semantic:{kind:'configured-pending-notifications',outcome,routeId:`${outcome}:pending-notifications`,prompt:compiledDeclaration(expectedRoute.pending_notifications.prompt)}});
        }
        expect([...state.on.keys()]).toEqual(['notification:interrupt',...Object.entries(expectedNode.edges).flatMap(([outcome,edge])=>[`result:${outcome}`,...(directEdge(edge).pending_notifications?[`result:${outcome}:pending-notifications`]:[])]),'execution:failed','execution:blocked']);
        expect(state.on.get('execution:failed')!.semantic).toEqual({kind:'runtime-terminal',cause:'failed'});
        expect(state.on.get('execution:blocked')!.semantic).toEqual({kind:'runtime-terminal',cause:'blocked'});
      }
    }
    expect(roles).toEqual(new Set(['planner','reviewer','executor']));
    const sources=Object.values(expected);const nodes=sources.flatMap(({workflow})=>Object.keys(workflow.nodes));const references=sources.flatMap(({workflow})=>[...Object.values(workflow.entries).flatMap(({node,prompt})=>[node,...(prompt?[prompt.reference]:[])]),...Object.values(workflow.nodes).flatMap((node)=>[agentExecution(node).prompt.reference,agentExecution(node).correction_prompt.reference,...Object.values(node.edges).flatMap((edgeSource)=>(({target,prompt,pending_notifications}) => [...('node'in target?[target.node]:[]),...('terminal'in target&&target.promote!=='current'?[target.promote.latest_node]:[]),...(prompt?[prompt.reference]:[]),...(pending_notifications?[pending_notifications.node,pending_notifications.prompt.reference]:[])])(directEdge(edgeSource)))])]);const outcomes=sources.flatMap(({workflow})=>Object.values(workflow.nodes).flatMap(({edges})=>Object.keys(edges)));
    expect([...new Set(nodes)]).toEqual(['plan','review','recover','assess-completion','handle-notifications','draft','component-review','system-review','red','green','refactor','diagnose','add-coverage','repair','verify','execute','schema','validate','implement','explore','assess','report']);
    expect([...new Set(outcomes)]).toEqual(['admit_review','blocked','failed','assess_completion','approved','revision_required','replan','complete_direct','complete_reviewed','ready_for_component_review','red_confirmed','already_green','green','still_red','done','regressed','coverage_ready','coverage_gap','failing_test','coverage_passing','repair_needed','tests_passing','still_failing','schema_ready','valid','schema_invalid','implementation_retry','schema_revision','evidence_ready','more_exploration','supported','refuted','bounded_inconclusive','evidence_gap']);
    expect(references.every((id)=>/^[a-z][a-z0-9-]{0,63}$/u.test(id))).toBe(true);expect(outcomes.every((id)=>/^[a-z][a-z0-9_-]{0,63}$/u.test(id))).toBe(true);
  });

  it('compiles the exact typed test graph and derives its ready contract from the configured edge',()=>{
    const template=resolveSystemTemplate('classic-typed');
    const process=compileProjectWorkflows(specializedConfig(),{defaultPromptRoot:template.promptRoot}).cardTypes.get('test')!;
    const expectedEntries={BACKLOG:{node:'diagnose',prompt:null},CHANGED:{node:'diagnose',prompt:null},BLOCKED:{node:'diagnose',prompt:null},STOPPED:{node:'diagnose',prompt:'stopped-recovery'}} as const;
    for(const [entry,expected] of Object.entries(expectedEntries))expect(process.states.get(`entry:${entry}`)!.on.get('entry:route')).toMatchObject({targetStateId:`node:${expected.node}`,semantic:{kind:'entry-route',prompt:expected.prompt===null?null:{promptId:expected.prompt,compactable:true}}});
    const expectedNodes={
      diagnose:{prompt:'test-diagnose',outcomes:[['coverage_ready','verify','test-to-verify'],['coverage_gap','add-coverage','test-to-add-coverage'],['failing_test','repair','test-to-repair'],['blocked','BLOCKED',null],['failed','FAILED',null]]},
      'add-coverage':{prompt:'test-add-coverage',outcomes:[['coverage_passing','verify','test-to-verify'],['repair_needed','repair','test-to-repair'],['blocked','BLOCKED',null],['failed','FAILED',null]]},
      repair:{prompt:'test-repair',outcomes:[['tests_passing','verify','test-to-verify'],['still_failing','repair','test-repair-retry'],['blocked','BLOCKED',null],['failed','FAILED',null]]},
      verify:{prompt:'test-verify',outcomes:[['done','DONE',null],['coverage_gap','add-coverage','test-to-add-coverage'],['repair_needed','repair','test-to-repair'],['blocked','BLOCKED',null],['failed','FAILED',null]]},
    } as const;
    for(const [nodeId,expected] of Object.entries(expectedNodes)){
      const state=process.states.get(`node:${nodeId}`)!;if(state.kind!=='node')throw new Error(`missing test/${nodeId}`);
      expect(agentExecution(state).prompt.promptId).toBe(expected.prompt);expect(state.requirements.map(({definition,mode,gate})=>[definition.name,mode,gate])).toEqual([['status.md','continue','updated']]);
      expect(processNodeOutcomes(process,`node:${nodeId}`)).toEqual(expected.outcomes.map(([outcome])=>outcome));
      for(const [outcome,target,promptId] of expected.outcomes){const edge=state.on.get(`result:${outcome}`)!;expect(edge.semantic).toMatchObject({kind:'configured-outcome',outcome,prompt:promptId===null?null:{promptId,compactable:true}});expect(edge.targetStateId).toBe(target==='DONE'||target==='BLOCKED'||target==='FAILED'?`terminal:${target}`:`node:${target}`);}
    }
    const diagnoseOutcomes=expectedNodes.diagnose.outcomes.map(([outcome])=>outcome);
    expect(nodeResultSchema(process,'node:diagnose').safeParse({outcome:'coverage_ready',summary:'Adequate meaningful coverage passes.'}).success).toBe(true);
    expect(nodeResultSchema(process,'node:diagnose').safeParse({outcome:'done',summary:'Bypass verification.'}).success).toBe(false);
    expect(nodeResultSchema(process,'node:verify').safeParse({outcome:'coverage_ready',summary:'Wrong node.'}).success).toBe(false);
    expect(describeNodeResultContract(process,'node:diagnose')).toContain(`outcome (one of: ${diagnoseOutcomes.join(' | ')})`);
    expect(nodeResultToolDefinition(process,'node:diagnose').function.parameters).toMatchObject({type:'object',properties:{outcome:{type:'string',enum:diagnoseOutcomes}},required:['outcome','summary'],additionalProperties:false});
    expect(process.processPrompts.get('test-to-verify' as never)?.text).toBe(readFileSync(join(template.promptRoot,'process','test','test-to-verify.md'),'utf8'));
  });

  it('rejects underscore-bearing workflow node keys without widening or normalization',()=>{
    const config=specializedConfig();
    const node=config.card_types.test!.workflow.nodes['add-coverage']!;
    config.card_types.test!.workflow.nodes['add_coverage']=node;
    delete config.card_types.test!.workflow.nodes['add-coverage'];
    expect(()=>compileProjectWorkflows(config,{defaultPromptRoot:resolveSystemTemplate('classic-typed').promptRoot})).toThrow(/workflow\.nodes key must be a lowercase identifier/);
  });
  it('treats a configured global card type as card-scoped for agents, fragments, processes, and registry rendering',()=>{
    const projectRoot=mkdtempSync(join(tmpdir(),'workflow-global-card-'));roots.push(projectRoot);
    const config=leanSource();
    config.card_types.project!.permitted_child_types=['global'];
    config.card_types={project:config.card_types.project!,global:structuredClone(config.card_types.code!)};
    const promptRoot=join(projectRoot,'.saivage','config','prompts');
    const write=(purpose:string,scope:string,id:string,text:string)=>{const dir=join(promptRoot,purpose,scope);mkdirSync(dir,{recursive:true});writeFileSync(join(dir,`${id}.md`),text);};
    write('agents','global','executor','GLOBAL CARD {{> scope-fragment}} {{contractDescription}}');
    write('fragments','global','scope-fragment','CARD FRAGMENT');
    write('process','global','execute','GLOBAL PROCESS {{cardType}}');
    const compiled=compileProjectWorkflows(config,{projectRoot,defaultPromptRoot:leanPromptRoot});
    expect(compiled.cardTypeVocabulary).toEqual(['project','global']);
    const workflow=compiled.cardTypes.get('global')!;const node=workflow.states.get('node:execute')!;if(node.kind!=='node')throw new Error('missing global execute node');
    expect(renderCompiledPrompt({kind:'workflow-agent',cardType:'global'},agentExecution(node).agent.name,agentExecution(node).selectedAgentPrompt.compiled,{contractDescription:'contract'}).text).toBe('GLOBAL CARD CARD FRAGMENT contract');
    expect(workflow.processPrompts.get('execute' as never)?.text).toBe('GLOBAL PROCESS global');
    const registry=createPromptTemplateRegistry(compiled);
    expect(registry.render({kind:'workflow-agent',cardType:'global'},'executor',{contractDescription:'contract'}).text).toBe('GLOBAL CARD CARD FRAGMENT contract');
    expect(registry.render({kind:'global-agent'},'analyst',{vocabularySnippet:'types'}).text).toBe(renderCompiledPrompt({kind:'global-agent'},compiled.analyst.name,compiled.analystPrompt.compiled,{vocabularySnippet:'types'}).text);
    expect(registry.render({kind:'global-agent'},'oversight',{vocabularySnippet:'custom vocabulary'}).text).toContain('custom vocabulary');
  });
  it('projects exactly configured graphs and the same effective leaf tool selection used by execution',()=>{
    const config=source();config.providers=bundledProviders();
    const project=structuredClone(config.card_types.project!);project.permitted_child_types=['leaf-plan'];
    const leaf=structuredClone(config.card_types.goal!);leaf.permitted_child_types=[];
    config.card_types={project,'leaf-plan':leaf};
    const registry=new ProviderRegistry(config);const bound=bindRuntimeWorkflows(compileProjectWorkflows(config, { defaultPromptRoot: typedPromptRoot }),new ModelRouter(registry),registry,config.compaction.context_utilization_fraction, { internalAnalystEnabled: true });
    const graphs=projectCompiledGraphs(bound).graphs;
    expect(graphs.map((graph)=>graph.card_type)).toEqual(['project','leaf-plan']);
    const projectPlan=graphs[0]!.nodes.find((node)=>node.node_id==='plan')!;
    const leafPlan=graphs[1]!.nodes.find((node)=>node.node_id==='plan')!;
    expect(agentExecution(projectPlan).capabilities.grants.flatMap((grant)=>grant.tools)).toContain('create_card');
    expect(agentExecution(leafPlan).capabilities.grants.flatMap((grant)=>grant.tools)).not.toContain('create_card');
    const leafState=bound.cardTypes.get('leaf-plan')!.states.get('node:plan')!;if(leafState.kind!=='node')throw new Error('missing leaf plan node');
    expect(agentExecution(leafPlan).capabilities.grants.flatMap((grant)=>grant.tools)).toEqual(agentExecution(leafState).agent.tools.filter((tool)=>tool.name!=='create_card').map((tool)=>tool.name));
  });
  it.each([
    ['backlog','BACKLOG'],['running',null],['blocked','BLOCKED'],['changed','CHANGED'],['stopped','STOPPED'],['done',null],['failed',null],['cancelled',null],
  ] satisfies Array<[CardStatus,'BACKLOG'|'CHANGED'|'BLOCKED'|'STOPPED'|null]>)('maps %s to its workflow entry',(status,entry)=>expect(cardProcessEntryForStatus(status)).toBe(entry));

  it('publishes one deeply immutable state table in exact source order',()=>{
    const compiled = compileProjectWorkflows(source(), { defaultPromptRoot: typedPromptRoot });
    expect([...compiled.cardTypes.keys()]).toEqual([
      'project','goal','architecture','code','test','doc','data','research','ops',
    ]);
    const goal = compiled.cardTypes.get('goal')!;
    expect([...goal.states.keys()]).toEqual([
      'lifecycle:ready',
      'entry:BACKLOG',
      'entry:CHANGED',
      'entry:BLOCKED',
      'entry:STOPPED',
      'node:plan',
      'node:review',
      'node:recover',
      'node:handle-notifications',
      'terminal:DONE',
      'terminal:BLOCKED',
      'terminal:FAILED',
    ]);
    expect([...goal.states.get('lifecycle:ready')!.on.keys()]).toEqual([
      'activate:BACKLOG',
      'activate:CHANGED',
      'activate:BLOCKED',
      'activate:STOPPED',
    ]);
    const plan = goal.states.get('node:plan')!;
    expect(plan.kind).toBe('node');
    if(plan.kind!=='node') throw new Error('missing plan node');
    expect([...plan.on.keys()]).toEqual([
      'notification:interrupt',
      'result:complete_direct',
      'result:admit_review',
      'result:blocked',
      'result:failed',
      'execution:failed',
      'execution:blocked',
    ]);
    expect(agentExecution(plan).agent.name).toBe('planner');
    expect([...plan.childCreationTypes]).toContain('code');
    expect(goal.records.get('brief.md')!.bootstrap).toBe(true);
    const activation = goal.states.get('lifecycle:ready')!.on.get('activate:BACKLOG')!;
    expect(activation.semantic).toEqual({kind:'activation'});
    expect(goal.states.get(activation.targetStateId)).toMatchObject({
      kind:'entry',entry:'BACKLOG',
    });
    const entryRoute = goal.states.get(activation.targetStateId)!.on.get('entry:route')!;
    expect(entryRoute.semantic).toEqual({kind:'entry-route',prompt:null});
    expect(goal.states.get(entryRoute.targetStateId)).toBe(plan);
    const admitReview = plan.on.get('result:admit_review')!;
    expect(admitReview.semantic).toEqual({
      kind:'configured-outcome',
      outcome:'admit_review',
      routeId:'admit_review',test:null,inputs:{},
      prompt:{promptId:'specialized-plan-to-review',compactable:true},
      terminalBehavior:null,
    });
    expect(goal.states.get(admitReview.targetStateId)).toBe(goal.states.get('node:review'));
    const complete = plan.on.get('result:complete_direct')!;
    expect(goal.states.get(complete.targetStateId)).toMatchObject({
      kind:'terminal',terminal:'DONE',isTerminal:true,isParked:false,
    });
    if (complete.semantic.kind !== 'configured-outcome' || !complete.semantic.terminalBehavior)
      throw new Error('missing configured terminal behavior');
    expect(complete.semantic.terminalBehavior.promotion).toEqual({kind:'current'});
    expect(complete.semantic.terminalBehavior.exportRecords.map((record)=>record.name)).toEqual([
      'status.md',
    ]);
    expect(Object.isFrozen(complete.semantic.terminalBehavior)).toBe(true);
    expect(Object.isFrozen(complete.semantic.terminalBehavior.promotion)).toBe(true);
    expect(Object.isFrozen(complete.semantic.terminalBehavior.exportRecords)).toBe(true);
    const runtimeFailed = plan.on.get('execution:failed')!;
    expect(runtimeFailed.semantic).toEqual({kind:'runtime-terminal',cause:'failed'});
    expect(goal.states.get(runtimeFailed.targetStateId)).toMatchObject({
      kind:'terminal',terminal:'FAILED',
    });

    const review = goal.states.get('node:review')!;
    if (review.kind !== 'node' || !review.descendantContext)
      throw new Error('missing review node descendant context');
    expect(Object.isFrozen(review.requirements)).toBe(true);
    expect(Object.isFrozen(review.descendantContext)).toBe(true);
    expect(Object.isFrozen(review.descendantContext.records)).toBe(true);
    expect(Object.isFrozen(agentExecution(plan).agent.tools)).toBe(true);
    expect(Object.isFrozen(agentExecution(plan).agent.model)).toBe(true);
    expect(Object.isFrozen(agentExecution(plan).agent.model.orderedModelIds)).toBe(true);

    for (const state of goal.states.values()) {
      expect(Object.isFrozen(state)).toBe(true);
      expect(Object.isFrozen(state.on)).toBe(true);
      if (state.kind === 'terminal') {
        expect(state.on.size).toBe(0);
        expect(state.isTerminal).toBe(true);
        expect(state.isParked).toBe(false);
      }
      for (const transition of state.on.values()) {
        expect(Object.keys(transition)).toEqual(['targetStateId','reenter','semantic']);
        expect(Object.isFrozen(transition)).toBe(true);
        expect(Object.isFrozen(transition.semantic)).toBe(true);
        if (transition.semantic.kind === 'activation') {
          expect(Object.keys(transition.semantic)).toEqual(['kind']);
        } else if (transition.semantic.kind === 'entry-route') {
          expect(Object.keys(transition.semantic)).toEqual(['kind','prompt']);
        } else if (transition.semantic.kind === 'runtime-terminal') {
          expect(Object.keys(transition.semantic)).toEqual(['kind','cause']);
        } else if (transition.semantic.kind === 'configured-pending-notifications') {
          expect(Object.keys(transition.semantic)).toEqual(['kind','outcome','routeId','prompt']);
        } else if (transition.semantic.kind === 'notification-interrupt') {
          expect(Object.keys(transition.semantic)).toEqual(['kind','prompt']);
        } else {
          expect(Object.keys(transition.semantic)).toEqual([
            'kind','outcome','routeId','test','inputs','prompt','terminalBehavior',
          ]);
        }
        expect(goal.states.has(transition.targetStateId)).toBe(true);
      }
    }
    expect(Object.isFrozen(goal.states)).toBe(true);
    expect(Object.isFrozen(goal.processPrompts)).toBe(true);
    expect((goal.states as Map<unknown,unknown>).set).toBeUndefined();
    expect((plan.on as Map<unknown,unknown>).set).toBeUndefined();
    expect((goal.processPrompts as Map<unknown,unknown>).set).toBeUndefined();
    expect(goal).not.toHaveProperty('definition');
    expect(goal).not.toHaveProperty('nodes');
    expect(goal).not.toHaveProperty('transitionPrompts');
    expect(plan).not.toHaveProperty('edges');
    expect(plan).not.toHaveProperty('outcomes');
    expect(plan).not.toHaveProperty('nodePrompt');
    expect(plan).not.toHaveProperty('correctionPromptText');
    expect((compiled.cardTypes as Map<unknown,unknown>).set).toBeUndefined();
    expect(compiled.cardTypes.get('project')).not.toBe(compiled.cardTypes.get('goal'));
    for(const type of ['doc','ops'] as const)expect(compiled.cardTypes.get(type)?.states.get('node:execute')).toMatchObject({kind:'node',nodeId:'execute'});
    expect(compiled.cardTypes.get('code')?.states.get('node:red')).toMatchObject({kind:'node',nodeId:'red'});
    expect(compiled.cardTypes.get('architecture')?.states.get('node:draft')).toMatchObject({kind:'node',nodeId:'draft'});
    expect(compiled.cardTypes.get('test')?.states.get('node:diagnose')).toMatchObject({kind:'node',nodeId:'diagnose'});
    expect(compiled.agents.get('planner')?.tools.map((tool)=>tool.name)).toEqual(['create_card','edit_card','cancel_card','activate_card','reopen_card','list_cards','get_card','get_tree','read','resolve_workspace_url','write','edit','glob','grep','list_card_versions','get_card_version','diff_card_versions','read_record_version','websearch','webfetch','list_observed_collections','query_observed_collections']);
    expect(compiled.agents.get('reviewer')?.tools.map((tool)=>tool.name)).not.toContain('mcp_tool_call');
    expect(compiled.agents.get('executor')?.tools.map((tool)=>tool.name)).toContain('mcp_tool_call');
    expect(compiled.agents.get('analyst')?.tools.map((tool)=>tool.name)).toEqual(source().agents.analyst!.capabilities.grants.flatMap((grant)=>grant.tools));
    expect(compiled.agents.get('analyst')?.tools[1]?.name).toBe('reopen_card');
  });

  it('accepts literal negative guidance in a selected override while enforcing the compiled node result schema',()=>{
    const projectRoot=mkdtempSync(join(tmpdir(),'workflow-literal-guidance-'));roots.push(projectRoot);
    const path=join(projectRoot,'.saivage','config','prompts','agents','code');
    mkdirSync(path,{recursive:true});
    const guidance='When reporting a node result, do not claim done, blocked, or failed from an earlier workflow.';
    writeFileSync(join(path,'executor.md'),`${guidance}\n{{contractDescription}}`);
    const compiled=compileProjectWorkflows(leanSource(),{projectRoot,defaultPromptRoot:leanPromptRoot});
    const process=compiled.cardTypes.get('code')!;
    const stateId='node:execute';
    const node=process.states.get(stateId)!;
    if(node.kind!=='node')throw new Error('missing execute node');
    expect(agentExecution(node).selectedAgentPrompt.source).toBe('override-card');
    const contract=describeNodeResultContract(process,stateId);
    expect(renderCompiledPrompt({kind:'workflow-agent',cardType:'code'},agentExecution(node).agent.name,agentExecution(node).selectedAgentPrompt.compiled,{contractDescription:contract}).text).toBe(`${guidance}\n${contract}`);
    const schema=nodeResultSchema(process,stateId);
    expect(schema.safeParse({outcome:'done',summary:'Current node work is complete.'}).success).toBe(true);
    expect(schema.safeParse({outcome:'complete_direct',summary:'Outcome from another node.'}).success).toBe(false);
    expect(schema.safeParse({status:'done',summary:'Old result shape.'}).success).toBe(false);
  });

  it('keeps agent, node, and correction prompt snapshots under their compiled owners',()=>{
    const projectRoot=mkdtempSync(join(tmpdir(),'workflow-prompts-'));
    roots.push(projectRoot);
    const path=join(projectRoot,'.saivage','config','prompts','agents','code');
    mkdirSync(path,{recursive:true});
    const override='UNIQUE EXECUTOR OVERRIDE {{contractDescription}}';
    writeFileSync(join(path,'executor.md'),override);
    const processPath=join(projectRoot,'.saivage','config','prompts','process','code');
    mkdirSync(processPath,{recursive:true});
    writeFileSync(join(processPath,'execute.md'),'Selected node prompt');
    writeFileSync(join(processPath,'correct-result.md'),'Selected correction prompt');
    const compiled=compileProjectWorkflows(leanSource(),{projectRoot,defaultPromptRoot:leanPromptRoot});
    const process=compiled.cardTypes.get('code')!;
    const node=process.states.get('node:execute')!;
    if(node.kind!=='node') throw new Error('missing execute node');
    expect(agentExecution(node).selectedAgentPrompt).toMatchObject({source:'override-card'});
    expect(renderCompiledPrompt({kind:'workflow-agent',cardType:'code'},agentExecution(node).agent.name,agentExecution(node).selectedAgentPrompt.compiled,{contractDescription:'contract'}).text).toBe('UNIQUE EXECUTOR OVERRIDE contract');
    const cardRunCommand=agentExecution(node).agent.tools.find((tool)=>tool.name==='run_command');
    const analystRunCommand=compiled.agents.get('analyst')!.tools.find((tool)=>tool.name==='run_command');
    expect(cardRunCommand).toBeDefined();
    expect(analystRunCommand).toBeDefined();
    expect(cardRunCommand!.description.length).toBeGreaterThan(0);
    expect(cardRunCommand?.description).toContain('SAIVAGE_CARD_SHELL_ROOT exactly equals SAIVAGE_CARD_PUBLIC_ROOT');
    expect(analystRunCommand?.description).toContain('no card workspace variables');
    expect(agentExecution(node).prompt).toEqual({promptId:'execute',compactable:true});
    expect(agentExecution(node).correctionPrompt).toEqual({promptId:'correct-result',compactable:true});
    expect(process.processPrompts.get(agentExecution(node).prompt.promptId)).toMatchObject({
      source:'override-card',text:'Selected node prompt',
    });
    expect(process.processPrompts.get(agentExecution(node).correctionPrompt.promptId)).toMatchObject({
      source:'override-card',text:'Selected correction prompt',
    });
    expect(Object.isFrozen(process.processPrompts.get(agentExecution(node).prompt.promptId))).toBe(true);
    expect(Object.isFrozen(process.processPrompts.get(agentExecution(node).correctionPrompt.promptId))).toBe(true);
    expect(node).not.toHaveProperty('nodePrompt');
    expect(node).not.toHaveProperty('correctionPromptText');
    writeFileSync(join(path,'executor.md'),'changed after compile');
    writeFileSync(join(processPath,'execute.md'),'changed node after compile');
    writeFileSync(join(processPath,'correct-result.md'),'changed correction after compile');
    expect(renderCompiledPrompt({kind:'workflow-agent',cardType:'code'},agentExecution(node).agent.name,agentExecution(node).selectedAgentPrompt.compiled,{contractDescription:'contract'}).text).toBe('UNIQUE EXECUTOR OVERRIDE contract');
    expect(process.processPrompts.get(agentExecution(node).prompt.promptId)!.text).toBe('Selected node prompt');
    expect(process.processPrompts.get(agentExecution(node).correctionPrompt.promptId)!.text).toBe(
      'Selected correction prompt',
    );
  });

  it('uses reference-keyed root-major selection and host-card fragment precedence',()=>{
    const root=mkdtempSync(join(tmpdir(),'workflow-precedence-'));roots.push(root);
    const defaults=join(root,'defaults');const overrides=join(root,'.saivage','config','prompts');
    const write=(base:string,purpose:string,scope:string,id:string,text:string)=>{const dir=join(base,purpose,scope);mkdirSync(dir,{recursive:true});writeFileSync(join(dir,`${id}.md`),text);};
    for(const id of ['analyst','oversight','planner','reviewer','executor'])write(defaults,'agents','_shared',id,id==='analyst'?'{{vocabularySnippet}}':id==='oversight'?'{{> oversight-vocabulary}}':`${id} {{contractDescription}}`);
    for(const id of ['specialized-plan','specialized-recover','specialized-review','specialized-plan-to-review','specialized-review-to-plan','assess-completion','handle-notifications','correct-plan-result','correct-review-result','review-to-notifications','execute','correct-execution-result','stopped-recovery'])write(defaults,'process','_shared',id,`${id} {{cardType}}`);
    write(defaults,'process','_shared','changed-record','{{recordSelection}}');
    write(defaults,'process','_shared','changed-record-with-body','{{recordSelection}} {{recordContent}}');
    write(defaults,'agents','code','executor','bundled-card {{contractDescription}}');
    write(overrides,'agents','_shared','executor','override-shared {{> shared-piece}} {{contractDescription}}');
    write(defaults,'fragments','_shared','shared-piece','bundled-fragment');
    write(defaults,'fragments','_shared','oversight-vocabulary','oversight {{vocabularySnippet}}');
    write(overrides,'fragments','code','shared-piece','override-code-fragment');
    write(defaults,'process','code','execute','bundled-card-process {{cardType}}');
    write(overrides,'process','_shared','execute','override-shared-process {{cardType}}');
    const value=source();value.card_types={project:value.card_types.project!,goal:value.card_types.goal!,code:structuredClone(value.card_types.doc!)};value.card_types.project!.permitted_child_types=['goal','code'];value.card_types.goal!.permitted_child_types=['code'];value.agents.executor!.prompt={reference:'executor',compactable:true};value.agents.reviewer!.prompt={reference:'executor',compactable:true};
    const observations:Array<{source:string;path:string}>=[];
    const compiled=compileProjectWorkflows(value,{defaultPromptRoot:defaults,projectRoot:root,artifactObserver:(artifact)=>observations.push(artifact)});
    expect(renderCompiledPrompt({kind:'global-agent'},compiled.oversight.name,compiled.oversightPrompt.compiled,{vocabularySnippet:'custom types'}).text).toBe('oversight custom types');
    const code=compiled.cardTypes.get('code')!;const node=code.states.get('node:execute')!;if(node.kind!=='node')throw new Error('missing node');
    expect(agentExecution(node).selectedAgentPrompt.source).toBe('override-shared');
    expect(renderCompiledPrompt({kind:'workflow-agent',cardType:'code'},agentExecution(node).agent.name,agentExecution(node).selectedAgentPrompt.compiled,{contractDescription:'contract'}).text).toBe('override-shared override-code-fragment contract');
    expect(code.processPrompts.get('execute' as never)).toMatchObject({source:'override-shared',text:'override-shared-process code'});
    expect(observations).toEqual(expect.arrayContaining([
      expect.objectContaining({source:'override-shared',path:join(overrides,'agents','_shared','executor.md')}),
      expect.objectContaining({source:'override-card',path:join(overrides,'fragments','code','shared-piece.md')}),
      expect.objectContaining({source:'override-shared',path:join(overrides,'process','_shared','execute.md')}),
    ]));
    const review=compiled.cardTypes.get('goal')!.states.get('node:review')!;if(review.kind!=='node')throw new Error('missing review');
    expect(agentExecution(review).selectedAgentPrompt.reference).toBe('executor');
    expect(agentExecution(review).selectedAgentPrompt.source).toBe('override-shared');
    value.card_types.code!.workflow.nodes.verify=structuredClone(value.card_types.code!.workflow.nodes.execute!);
    value.card_types.code!.workflow.nodes.execute!.edges.done={target:{node:'verify'},prompt:{reference:'execute',compactable:true}};
    value.card_types.code!.workflow.nodes.verify!.edges.done={target:{terminal:'DONE',promote:'current',export_records:['status.md']}};
    const shared=compileProjectWorkflows(value,{defaultPromptRoot:defaults,projectRoot:root}).cardTypes.get('code')!;
    const executeNode=shared.states.get('node:execute')!;const verifyNode=shared.states.get('node:verify')!;
    if(executeNode.kind!=='node'||verifyNode.kind!=='node')throw new Error('missing shared-reference nodes');
    expect(agentExecution(verifyNode).selectedAgentPrompt).toBe(agentExecution(executeNode).selectedAgentPrompt);
    delete value.card_types.code!.workflow.nodes.verify;
    value.card_types.code!.workflow.nodes.execute!.edges.done={target:{terminal:'DONE',promote:'current',export_records:['status.md']}};
    expect(compiled.analystPrompt.source).toBe('bundled-shared');

    write(overrides,'agents','code','executor','override-card {{contractDescription}}');
    write(overrides,'process','code','execute','override-card-process {{cardType}}');
    let selected=compileProjectWorkflows(value,{defaultPromptRoot:defaults,projectRoot:root});
    let selectedNode=selected.cardTypes.get('code')!.states.get('node:execute')!;if(selectedNode.kind!=='node')throw new Error('missing node');
    expect(agentExecution(selectedNode).selectedAgentPrompt.source).toBe('override-card');
    expect(selected.cardTypes.get('code')!.processPrompts.get('execute' as never)?.source).toBe('override-card');

    rmSync(join(overrides,'agents','code','executor.md'));rmSync(join(overrides,'agents','_shared','executor.md'));
    rmSync(join(overrides,'process','code','execute.md'));rmSync(join(overrides,'process','_shared','execute.md'));
    selected=compileProjectWorkflows(value,{defaultPromptRoot:defaults,projectRoot:root});
    selectedNode=selected.cardTypes.get('code')!.states.get('node:execute')!;if(selectedNode.kind!=='node')throw new Error('missing node');
    expect(agentExecution(selectedNode).selectedAgentPrompt.source).toBe('bundled-card');
    expect(selected.cardTypes.get('code')!.processPrompts.get('execute' as never)?.source).toBe('bundled-card');

    rmSync(join(defaults,'agents','code','executor.md'));rmSync(join(defaults,'process','code','execute.md'));
    selected=compileProjectWorkflows(value,{defaultPromptRoot:defaults,projectRoot:root});
    selectedNode=selected.cardTypes.get('code')!.states.get('node:execute')!;if(selectedNode.kind!=='node')throw new Error('missing node');
    expect(agentExecution(selectedNode).selectedAgentPrompt.source).toBe('bundled-shared');
    expect(selected.cardTypes.get('code')!.processPrompts.get('execute' as never)?.source).toBe('bundled-shared');

    write(defaults,'agents','code','executor','host {{> shared-piece}} {{contractDescription}}');
    write(defaults,'fragments','code','shared-piece','bundled-code-fragment');
    rmSync(join(overrides,'fragments','code','shared-piece.md'));
    selected=compileProjectWorkflows(value,{defaultPromptRoot:defaults,projectRoot:root});
    selectedNode=selected.cardTypes.get('code')!.states.get('node:execute')!;if(selectedNode.kind!=='node')throw new Error('missing node');
    expect(renderCompiledPrompt({kind:'workflow-agent',cardType:'code'},agentExecution(selectedNode).agent.name,agentExecution(selectedNode).selectedAgentPrompt.compiled,{contractDescription:'contract'}).text).toContain('bundled-code-fragment');
    write(overrides,'fragments','_shared','shared-piece','override-shared-fragment');
    selected=compileProjectWorkflows(value,{defaultPromptRoot:defaults,projectRoot:root});
    selectedNode=selected.cardTypes.get('code')!.states.get('node:execute')!;if(selectedNode.kind!=='node')throw new Error('missing node');
    expect(renderCompiledPrompt({kind:'workflow-agent',cardType:'code'},agentExecution(selectedNode).agent.name,agentExecution(selectedNode).selectedAgentPrompt.compiled,{contractDescription:'contract'}).text).toContain('override-shared-fragment');
    rmSync(join(overrides,'fragments','_shared','shared-piece.md'));rmSync(join(defaults,'fragments','code','shared-piece.md'));
    selected=compileProjectWorkflows(value,{defaultPromptRoot:defaults,projectRoot:root});
    selectedNode=selected.cardTypes.get('code')!.states.get('node:execute')!;if(selectedNode.kind!=='node')throw new Error('missing node');
    expect(renderCompiledPrompt({kind:'workflow-agent',cardType:'code'},agentExecution(selectedNode).agent.name,agentExecution(selectedNode).selectedAgentPrompt.compiled,{contractDescription:'contract'}).text).toContain('bundled-fragment');
  });

  it('renders every typed process prompt eagerly and preserves corrected agent guidance',()=>{
    const compiled=compileProjectWorkflows(source(), { defaultPromptRoot: typedPromptRoot });
    for(const[cardType,workflow]of compiled.cardTypes){
      for(const prompt of workflow.processPrompts.values())expect(prompt.text).not.toMatch(/\{\{[^}]+\}\}/u);
      for(const state of workflow.states.values())if(state.kind==='node'){
        const rendered=renderCompiledPrompt({kind:'workflow-agent',cardType},agentExecution(state).agent.name,agentExecution(state).selectedAgentPrompt.compiled,{contractDescription:'GENERATED CONTRACT'}).text;
        expect(rendered.match(/GENERATED CONTRACT/gu)).toHaveLength(1);
        expect(rendered).not.toMatch(/\{\{[^}]+\}\}/u);
      }
    }
    expect(compiled.cardTypes.get('doc')!.processPrompts.get('execute' as never)?.text).toContain('`doc`');
    expect(compiled.cardTypes.get('ops')!.processPrompts.get('execute' as never)?.text).toContain('`ops`');
    const goal=compiled.cardTypes.get('goal')!;
    const plan=goal.states.get('node:plan')!;const review=goal.states.get('node:review')!;
    if(plan.kind!=='node'||review.kind!=='node')throw new Error('missing goal nodes');
    const variables={contractDescription:'contract'};
    expect(renderCompiledPrompt({kind:'workflow-agent',cardType:'goal'},agentExecution(plan).agent.name,agentExecution(plan).selectedAgentPrompt.compiled,variables).text).not.toContain('canonical project card');
    expect(renderCompiledPrompt({kind:'workflow-agent',cardType:'goal'},agentExecution(review).agent.name,agentExecution(review).selectedAgentPrompt.compiled,variables).text).not.toContain('project/root tree');
    const executor=compiled.cardTypes.get('doc')!.states.get('node:execute')!;if(executor.kind!=='node')throw new Error('missing executor');
    const executorText=renderCompiledPrompt({kind:'workflow-agent',cardType:'doc'},agentExecution(executor).agent.name,agentExecution(executor).selectedAgentPrompt.compiled,variables).text;
    expect(executorText).not.toContain('code card');
    const registry=createPromptTemplateRegistry(compiled);
    expect(registry.render({kind:'workflow-agent',cardType:'doc'},agentExecution(executor).agent.name,variables).text).toBe(executorText);
    expect(registry.render({kind:'workflow-agent',cardType:'goal'},agentExecution(review).agent.name,variables).text).toBe(renderCompiledPrompt({kind:'workflow-agent',cardType:'goal'},agentExecution(review).agent.name,agentExecution(review).selectedAgentPrompt.compiled,variables).text);
  });

  it('fails rather than falling through when an exact prompt candidate is present but unreadable as a file',()=>{
    const root=mkdtempSync(join(tmpdir(),'workflow-prompt-error-'));roots.push(root);
    const candidate=join(root,'.saivage','config','prompts','agents','code','executor.md');
    mkdirSync(candidate,{recursive:true});
    expect(()=>compileProjectWorkflows(source(),{ defaultPromptRoot: typedPromptRoot,projectRoot:root})).toThrow(/EISDIR|illegal operation on a directory/u);
  });

  it('binds configured provider candidates once and fails when a required route has none',()=>{
    const valid=source();valid.providers=bundledProviders();const structural=compileProjectWorkflows(valid, { defaultPromptRoot: typedPromptRoot });const registry=new ProviderRegistry(valid);const bound=bindRuntimeWorkflows(structural,new ModelRouter(registry),registry,valid.compaction.context_utilization_fraction, { internalAnalystEnabled: true });
    expect(bound.agentBindings.get('planner')?.candidateChain).toEqual([{ provider: 'test', account: null, model: 'gpt-6.3-astra' }]);
    expect(bound.runtimeBound).toBe(true);expect(bound.agentBindings.get('reviewer')?.candidateChain).toEqual([expect.objectContaining({provider:'test',model:'gpt-6.2-sol'})]);
    const unavailable=source();const unbound=compileProjectWorkflows(unavailable, { defaultPromptRoot: typedPromptRoot });const unavailableRegistry=new ProviderRegistry(unavailable);expect(()=>bindRuntimeWorkflows(unbound,new ModelRouter(unavailableRegistry),unavailableRegistry,unavailable.compaction.context_utilization_fraction, { internalAnalystEnabled: true })).toThrow(/no capability-compatible configured provider candidate/);
  });

  describe('bundled Planner eligibility', () => {
    const model = 'gpt-6.3-astra';
    const unavailable = /Agent 'planner' model route 'planner' has no capability-compatible configured provider candidate/;
    const insufficient = /Agent 'planner' model route 'planner' has no configured candidate with positive usable input capacity for max_tokens 4096/;
    function bind(overrides: SaivageConfig['providers'][string]) {
      const config = source();
      config.providers = { test: { ...bundledProviders().test, ...overrides } };
      const registry = new ProviderRegistry(config);
      return bindRuntimeWorkflows(compileProjectWorkflows(config, { defaultPromptRoot: typedPromptRoot }), new ModelRouter(registry), registry,
        config.compaction.context_utilization_fraction, { internalAnalystEnabled: true });
    }

    it('requires provider membership even when the account lists Astra', () => {
      expect(() => bind({
        models: ['gpt-5.6', 'gpt-6.2-sol'], accounts: { selected: { models: [model] } },
      })).toThrow(unavailable);
    });

    it('uses the implicit account when no named account lists Astra', () => {
      const bound = bind({ accounts: { excluded: { models: ['gpt-5.6'] } } });
      expect(bound.agentBindings.get('planner')!.candidateChain).toEqual([{ provider: 'test', account: null, model }]);
    });

    it.each([
      { override: { toolsMode: 'unsupported' as const }, error: unavailable },
      { override: { exclusiveToolChoiceSupport: 'unsupported' as const }, error: unavailable },
      { override: { maxOutputTokens: 4095 }, error: insufficient },
      { override: { contextWindowTokens: 4096 }, error: insufficient },
    ])('rejects the sole Astra candidate with $override', ({ override, error }) => {
      expect(() => bind({ modelCapabilities: { [model]: override } })).toThrow(error);
    });
  });

  it('rejects missing agents, invalid record-write authority, invalid child authority, and graph defects',()=>{
    failure((value)=>{agentExecution(value.card_types.code!.workflow.nodes.execute!).agent='missing';},/missing agent/,'lean');
    failure((value)=>{setRecordWriteGrants(value.agents.executor!,[]);},/self write/);
    failure((value)=>{value.card_types.code!.workflow.nodes.execute!.edges={loop:{target:{node:'execute'},prompt:{reference:'execute',compactable:true}}};},/no path to a terminal/,'lean');
  });

  it('requires one card-scoped designated recipient and explicit valid alternatives for nonrecipient DONE edges',()=>{
    failure((value)=>{value.card_types.project!.workflow.notification_recipient='missing';},/notification_recipient references missing agent/);
    failure((value)=>{value.card_types.project!.workflow.notification_recipient='analyst';},/notification_recipient must use card session scope/);
    failure((value)=>{value.card_types.project!.workflow.notification_recipient='executor';},/is not used by any workflow node/);
    failure((value)=>{delete directEdge(value.card_types.goal!.workflow.nodes.review!.edges.approved!).pending_notifications;},/requires pending_notifications/);
    failure((value)=>{directEdge(value.card_types.goal!.workflow.nodes.review!.edges.approved!).pending_notifications={node:'review',prompt:{reference:'review-to-notifications',compactable:true}};},/target must run notification recipient/);
    failure((value)=>{directEdge(value.card_types.goal!.workflow.nodes.plan!.edges.complete_direct!).pending_notifications={node:'plan',prompt:{reference:'review-to-notifications',compactable:true}};},/allowed only on a nonrecipient DONE edge/);
    failure((value)=>{directEdge(value.card_types.project!.workflow.nodes.review!.edges.revision_required!).pending_notifications={node:'plan',prompt:{reference:'review-to-notifications',compactable:true}};},/allowed only on a nonrecipient DONE edge/);
  });

  it('rejects unknown and wrong-scope tools during offline structural compilation',()=>{
    expect(source().agents.analyst!.capabilities.grants.flatMap((grant)=>grant.tools)).toContain('reopen_card');
    failure((value)=>{value.agents.planner!.capabilities.grants.push({tools:['get_status']});},/unknown tool 'get_status' for card session scope/);
    const selected=source();selected.agents.planner!.capabilities.grants=selected.agents.planner!.capabilities.grants.map((grant)=>({...grant,tools:grant.tools.filter((name)=>name!=='reopen_card')})).filter((grant)=>grant.tools.length>0);expect(compileProjectWorkflows(selected, { defaultPromptRoot: typedPromptRoot }).agents.get('planner')!.tools.map(({name})=>name)).not.toContain('reopen_card');
    failure((value)=>{value.agents.analyst!.capabilities.grants.push({tools:['activate_card'],resources:[{kind:'card',scopes:['all']}]});},/unknown tool 'activate_card' for global session scope/);
    failure((value)=>{value.agents.reviewer!.capabilities.grants.push({tools:['not_a_tool']});},/unknown tool 'not_a_tool' for card session scope/);
  });

  it.each(['none', 'direct', 'indirect'])('rejects latest-node self-promotion with return path: %s', (path) => {
    const value = leanSource();
    const nodes = value.card_types.code!.workflow.nodes;
    const execute = nodes.execute!;
    if (path === 'direct') execute.edges.retry = { target: { node: 'execute' }, prompt: { reference: 'execute', compactable: true } };
    if (path === 'indirect') {
      nodes.retry = { ...execute, edges: { again: { target: { node: 'execute' } } } };
      execute.edges.retry = { target: { node: 'retry' } };
    }
    execute.edges.done = { target: { terminal: 'DONE', promote: { latest_node: 'execute' }, export_records: ['status.md'] } };
    expect(() => compileProjectWorkflows(value, { defaultPromptRoot: leanPromptRoot })).toThrow(
      "card_types.code.workflow.nodes.execute.edges.done latest_node must name a different node; use 'current' for this visit.",
    );
  });

  it('searches shared cyclic paths independently for each terminal source', () => {
    const value = leanSource();
    const { nodes, entries } = value.card_types.code!.workflow;
    const execute = nodes.execute!;
    const route = (node: string) => ({ target: { node } });
    const split = (next: string) => ({ left: route(next), right: route(next) });
    for (let i = 1; i < 16; i++) {
      nodes[`step-${i}`] = { ...execute, edges: split(`step-${i + 1}`) };
    }
    nodes['step-16'] = { ...execute, edges: { again: route('execute'), done: execute.edges.done! } };
    for (const id of ['verify', 'confirm']) {
      nodes[id] = { ...execute, edges: {
        done: { target: { terminal: 'DONE', promote: { latest_node: 'execute' }, export_records: ['status.md'] } },
      } };
    }
    execute.edges = { ...split('step-1'), verify: route('verify'), confirm: route('confirm') };
    const compile = () => compileProjectWorkflows(value, { defaultPromptRoot: leanPromptRoot }).cardTypes.get('code')!;
    const process = compile();
    for (let i = 0; i < 16; i++) {
      const state = process.states.get(i === 0 ? 'node:execute' : `node:step-${i}`)!;
      if (state.kind !== 'node') throw new Error('Missing branching node.');
      for (const outcome of ['left', 'right']) {
        expect(state.on.get(`result:${outcome}`)).toMatchObject({
          targetStateId: `node:step-${i + 1}`, semantic: { outcome, routeId: outcome },
        });
      }
    }
    for (const id of ['verify', 'confirm']) {
      const state = process.states.get(`node:${id}`)!;
      if (state.kind !== 'node') throw new Error('Missing terminal source.');
      expect(state.on.get('result:done')!.semantic).toMatchObject({
        terminalBehavior: { promotion: { kind: 'latest-node', nodeId: 'execute' } },
      });
    }
    delete execute.edges.verify;
    entries.CHANGED.node = 'verify';
    expect(compile).toThrow("card_types.code.workflow.nodes.verify.edges.done has no path from promoted node 'execute' to its terminal source.");
  });

  it('rejects a missing promoted node before searching for a path', () => {
    failure(value => {
      value.card_types.code!.workflow.nodes.execute!.edges.done = {
        target: { terminal: 'DONE', promote: { latest_node: 'missing' }, export_records: ['status.md'] },
      };
    }, /execute\.edges\.done promotes missing node 'missing'/, 'lean');
  });

  it('admits promotion through the pending-notifications alternative alone', () => {
    const value = source();
    value.card_types.goal!.workflow.nodes['handle-notifications']!.edges.blocked = {
      target: { terminal: 'BLOCKED', promote: { latest_node: 'review' }, export_records: ['status.md'] },
    };
    const goal = compileProjectWorkflows(value, { defaultPromptRoot: typedPromptRoot }).cardTypes.get('goal')!;
    const review = goal.states.get('node:review')!;
    const handler = goal.states.get('node:handle-notifications')!;
    if (review.kind !== 'node' || handler.kind !== 'node') throw new Error('Missing notification route.');
    expect(review.on.get('result:approved')).toMatchObject({ targetStateId: 'terminal:DONE' });
    expect(review.on.get('result:approved:pending-notifications')).toMatchObject({
      targetStateId: 'node:handle-notifications', semantic: { kind: 'configured-pending-notifications' },
    });
    expect(handler.on.get('result:blocked')).toMatchObject({
      targetStateId: 'terminal:BLOCKED',
      semantic: { terminalBehavior: {
        promotion: { kind: 'latest-node', nodeId: 'review' }, exportRecords: [goal.records.get('status.md')],
      } },
    });
  });

  it('uses intentionally local export and latest-node promotion validation',()=>{
    failure((value)=>{directEdge(value.card_types.code!.workflow.nodes.execute!.edges.done!).target={terminal:'DONE',promote:'current',export_records:['brief.md']};},/without a source-node requirement/,'lean');
    const value=leanSource();
    const code=value.card_types.code!;
    code.workflow.nodes.verify=structuredClone(code.workflow.nodes.execute!);
    code.workflow.nodes.execute!.edges.done={target:{node:'verify'},prompt:{reference:'execute',compactable:true}};
    code.workflow.nodes.verify!.edges.done={target:{terminal:'DONE',promote:{latest_node:'execute'},export_records:['status.md']}};
    const process=compileProjectWorkflows(value,{defaultPromptRoot:leanPromptRoot}).cardTypes.get('code')!;
    const verify=process.states.get('node:verify')!;
    if(verify.kind!=='node') throw new Error('missing verify node');
    const done=verify.on.get('result:done')!;
    expect(done.semantic).toMatchObject({
      kind:'configured-outcome',
      terminalBehavior:{promotion:{kind:'latest-node',nodeId:'execute'}},
    });
    expect(process.states.get(done.targetStateId)).toMatchObject({
      kind:'terminal',terminal:'DONE',
    });
  });

  it('compiles strict record-write patterns, generic requirements, and the exact capability matrix',()=>{
    const defaults=compileProjectWorkflows(source(), { defaultPromptRoot: typedPromptRoot });
    expect(writeRecordPatterns(defaults.agents.get('analyst')!).map(({source})=>source)).toEqual(['brief.md']);
    expect(writeRecordPatterns(defaults.agents.get('reviewer')!).map(({source})=>source)).toEqual(['review.md','review-*.md']);
    expect(writeRecordPatterns(defaults.agents.get('reviewer')!)[1]!.matcher.test('review-notes-1.md')).toBe(true);
    expect(defaults.cardTypes.get('goal')!.states.get('node:review')).toMatchObject({requirements:[{mode:'clean',gate:'updated'}]});
    failure((value)=>{setRecordWriteGrants(value.agents.executor!,[{kind:'record',scopes:['self'],patterns:['status.md','status.md']}]);},/Duplicate record pattern/);
    expect(saivageConfigSchema.safeParse({...structuredClone(DEFAULT_SAIVAGE_CONFIG),agents:{...structuredClone(DEFAULT_SAIVAGE_CONFIG.agents),executor:{...structuredClone(DEFAULT_SAIVAGE_CONFIG.agents.executor!),record_writes:['status?.md']}}}).success).toBe(false);

    for(const [mode,gate,needsWrite] of [['clean','exists',true],['clean','updated',true],['continue','updated',true],['continue','exists',false]] as const){
      const value=leanSource();value.agents.matrix={...structuredClone(value.agents.executor!),capabilities:{format_version:3,grants:[{tools:['edit'],resources:[{kind:'record',scopes:['self'],patterns:['notes.md']}]}]},skills:false};const execute=value.card_types.code!.workflow.nodes.execute!;agentExecution(execute).agent='matrix';value.card_types.code!.workflow.notification_recipient='matrix';execute.records={'notes.md':{mode,gate}};for(const edge of Object.values(execute.edges)){const target=directEdge(edge).target;if('terminal'in target)target.export_records=['notes.md'];}
      value.card_types.code!.records['status.md']!.initialization=null;
      execute.initialize_records=[];
      if(needsWrite)expect(()=>compileProjectWorkflows(value,{defaultPromptRoot:leanPromptRoot})).toThrow(/requires the write tool/);else expect(()=>compileProjectWorkflows(value,{defaultPromptRoot:leanPromptRoot})).not.toThrow();
      if(needsWrite){value.agents.matrix!.capabilities.grants[0]!.tools.push('write');const node=compileProjectWorkflows(value,{defaultPromptRoot:leanPromptRoot}).cardTypes.get('code')!.states.get('node:execute')!;if(node.kind!=='node')throw new Error('missing node');expect(node.requirements[0]!.definition).toMatchObject({name:'notes.md',schema:'authored-record.v1',declared:false});}
    }
  });

  it('requires descendant-context records across the transitive declared closure without glob coupling',()=>{
    const value = leanSource();
    const reviewerWrites = value.agents.reviewer!.capabilities.grants.find(
      ({ tools }) => tools.length === 2 && tools.includes('write') && tools.includes('edit'),
    )!;
    reviewerWrites.resources = [{ kind: 'record', scopes: ['self'], patterns: ['review.md'] }];
    expect(()=>compileProjectWorkflows(value,{defaultPromptRoot:leanPromptRoot})).not.toThrow();
    delete value.card_types.architecture!.records['status.md'];
    value.card_types.architecture!.workflow.nodes.execute!.record_prompts = [];
    value.card_types.architecture!.workflow.nodes.execute!.initialize_records = [];
    expect(()=>compileProjectWorkflows(value,{defaultPromptRoot:leanPromptRoot})).toThrow(/descendant_context record 'status.md'.*architecture/);
  });

  it('marks configured same-node outcomes as semantic reentry without another destination locator',()=>{
    const value=leanSource();value.card_types.code!.workflow.nodes.execute!.edges.retry={target:{node:'execute'},prompt:{reference:'execute',compactable:true}};
    const process=compileProjectWorkflows(value,{defaultPromptRoot:leanPromptRoot}).cardTypes.get('code')!;const node=process.states.get('node:execute')!;if(node.kind!=='node')throw new Error('missing execute node');
    const route=node.on.get('result:retry')!;
    expect(route).toEqual({
      targetStateId:'node:execute',
      reenter:true,
      semantic:{kind:'configured-outcome',outcome:'retry',routeId:'retry',test:null,inputs:{},prompt:{promptId:'execute',compactable:true},terminalBehavior:null},
    });
    expect(process.states.get(route.targetStateId)).toBe(node);
    expect(node.on.get('result:done')).toMatchObject({
      targetStateId: 'terminal:DONE', semantic: { terminalBehavior: { promotion: { kind: 'current' } } },
    });
    expect(Object.keys(route.semantic)).toEqual([
      'kind','outcome','routeId','test','inputs','prompt','terminalBehavior',
    ]);
  });

  it('keeps provider capacity out of structural workflow compilation',()=>{
    const value=source();
    value.agents['unused-worker']={...structuredClone(value.agents.executor!),model_route:'unused-route'};
    value.models.routes['unused-route']={candidates:['gpt-5.6'],temperature:0.3,max_tokens:32000};
    expect(()=>compileProjectWorkflows(value, { defaultPromptRoot: typedPromptRoot })).not.toThrow();
  });

});
