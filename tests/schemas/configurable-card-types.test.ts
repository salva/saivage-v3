import { templateConfig } from '../helpers/system-template-config.js';
import { agentExecution } from '../helpers/workflow-execution.js';
import { describe, expect, it } from '@jest/globals';
import { DEFAULT_SAIVAGE_CONFIG, resolveSystemTemplate } from '../../src/config/system-templates/registry.js';
import { cardTypeNameSchema } from '../../src/schemas/index.js';
import { effectiveSaivageConfigSchema, outboundEffectiveSaivageConfigSchema, saivageConfigSchema, systemTemplateNameSchema } from '../../src/schemas/saivage-config.js';
import type { SaivageConfig } from '../../src/schemas/saivage-config.js';

function projectOnly() {
  const config:SaivageConfig=effectiveSaivageConfigSchema.parse(structuredClone(DEFAULT_SAIVAGE_CONFIG));
  const project=structuredClone(config.card_types.project!);
  project.permitted_child_types=[];
  config.card_types={project};
  return config;
}

describe('configuration-owned card types',()=>{
  it('requires workflow7 in every bundled producer and rejects the prior workflow6 contract',()=>{
    for (const name of ['lean', 'classic-typed', 'classic-git'] as const) {
      const config = templateConfig(resolveSystemTemplate(name));
      for (const type of Object.values(config.card_types!)) expect(type.workflow.format_version).toBe(7);
      expect(saivageConfigSchema.safeParse(config).success).toBe(true);
    }
    const old = structuredClone(projectOnly()) as unknown as { card_types: { project: { workflow: { format_version: number } } } };
    old.card_types.project.workflow.format_version = 6;
    expect(saivageConfigSchema.safeParse(old).success).toBe(false);
    expect(effectiveSaivageConfigSchema.safeParse(old).success).toBe(false);
    expect(outboundEffectiveSaivageConfigSchema.safeParse(old).success).toBe(false);
  });
  it('rejects the deleted card_type_set selector while effective contracts require a complete map',()=>{
    const globals=structuredClone(DEFAULT_SAIVAGE_CONFIG) as Record<string,unknown>;
    delete globals.card_types;
    expect(saivageConfigSchema.parse(globals)).not.toHaveProperty('card_types');
    expect(saivageConfigSchema.safeParse({...globals,card_type_set:'standard'}).success).toBe(false);
    expect(saivageConfigSchema.safeParse({...globals,card_type_set:'standard',card_types:structuredClone(DEFAULT_SAIVAGE_CONFIG.card_types)}).success).toBe(false);
    expect(systemTemplateNameSchema.safeParse('Standard').success).toBe(false);
    expect(effectiveSaivageConfigSchema.safeParse({...globals,card_type_set:'standard'}).success).toBe(false);
    expect(outboundEffectiveSaivageConfigSchema.safeParse({...globals,card_type_set:'standard'}).success).toBe(false);
  });

  it('parses the complete specialized identifier inventory while node keys remain compiler-strict',()=>{
    const typedCardTypes=resolveSystemTemplate('classic-typed').config.card_types;
    expect(saivageConfigSchema.parse({ ...structuredClone(resolveSystemTemplate('classic-typed').config), card_types: structuredClone(typedCardTypes) }).card_types).toEqual(typedCardTypes);
    for(const id of ['specialized','project','goal','architecture','code','test','doc','data','research','ops','add-coverage','component-review','system-review'])expect(systemTemplateNameSchema.safeParse(id).success).toBe(true);
    for(const id of ['complete_direct','revision_required','ready_for_component_review'])expect(/^[a-z][a-z0-9_-]{0,63}$/u.test(id)).toBe(true);
  });

  it('accepts project-only and arbitrary valid configured identifiers in declaration order',()=>{
    const only=projectOnly();
    expect(saivageConfigSchema.parse(only).card_types).toEqual(only.card_types);
    const custom=projectOnly();
    custom.card_types.project!.permitted_child_types=['initiative'];
    custom.card_types.initiative=structuredClone(DEFAULT_SAIVAGE_CONFIG.card_types.goal!);
    custom.card_types.initiative.permitted_child_types=[];
    expect(Object.keys(effectiveSaivageConfigSchema.parse(custom).card_types)).toEqual(['project','initiative']);
    expect(Object.keys(outboundEffectiveSaivageConfigSchema.parse(custom).card_types)).toEqual(['project','initiative']);
  });

  it('requires strict designated-recipient and pending-notifications declarations',()=>{
    const missing=structuredClone(projectOnly()) as unknown as {card_types:{project:{workflow:Record<string,unknown>}}};
    delete missing.card_types.project.workflow.notification_recipient;
    expect(saivageConfigSchema.safeParse(missing).success).toBe(false);
    const malformed=structuredClone(projectOnly()) as unknown as {card_types:{project:{workflow:{nodes:{review:{edges:{approved:Record<string,unknown>}}}}}}};
    malformed.card_types.project.workflow.nodes.review.edges.approved.pending_notifications={node:'handle-notifications',prompt:'review-to-notifications',legacy_recipient:'planner'};
    expect(saivageConfigSchema.safeParse(malformed).success).toBe(false);
  });

  it('uses strict site-owned prompt declarations and resolves omitted compactability to true',()=>{
    const omitted=structuredClone(projectOnly());
    delete (omitted.agents.planner!.prompt as {compactable?:boolean}).compactable;
    delete (agentExecution(omitted.card_types.project!.workflow.nodes.plan!).prompt as {compactable?:boolean}).compactable;
    delete (agentExecution(omitted.card_types.project!.workflow.nodes.plan!).correction_prompt as {compactable?:boolean}).compactable;
    const parsed=effectiveSaivageConfigSchema.parse(omitted);
    expect(parsed.agents.planner!.prompt).toEqual({reference:'planner',compactable:true});
    expect(agentExecution(parsed.card_types.project!.workflow.nodes.plan!).prompt).toEqual({reference:'plan',compactable:true});
    expect(agentExecution(parsed.card_types.project!.workflow.nodes.plan!).correction_prompt).toEqual({reference:'correct-result',compactable:true});

    const staticFalse=structuredClone(projectOnly());
    staticFalse.agents.planner!.prompt={reference:'planner',compactable:false};
    agentExecution(staticFalse.card_types.project!.workflow.nodes.plan!).prompt={reference:'plan',compactable:false};
    const parsedStaticFalse=effectiveSaivageConfigSchema.parse(staticFalse);
    expect(parsedStaticFalse.agents.planner!.prompt).toEqual({reference:'planner',compactable:false});
    expect(agentExecution(parsedStaticFalse.card_types.project!.workflow.nodes.plan!).prompt).toEqual({reference:'plan',compactable:false});

    const protectedPrompt=structuredClone(projectOnly());
    agentExecution(protectedPrompt.card_types.project!.workflow.nodes.plan!).correction_prompt={reference:'correct-plan-result',compactable:false,compaction_key:'   '};
    expect(agentExecution(effectiveSaivageConfigSchema.parse(protectedPrompt).card_types.project!.workflow.nodes.plan!).correction_prompt).toEqual({reference:'correct-plan-result',compactable:false,compaction_key:'   '});

    const stringDeclaration=structuredClone(projectOnly()) as any;
    stringDeclaration.card_types.project.workflow.nodes.plan.prompt='plan';
    expect(saivageConfigSchema.safeParse(stringDeclaration).success).toBe(false);
    const staticKey=structuredClone(projectOnly()) as any;
    staticKey.agents.planner.prompt={reference:'planner',compactable:false,compaction_key:'forbidden'};
    expect(saivageConfigSchema.safeParse(staticKey).success).toBe(false);
    const nodeKey=structuredClone(projectOnly()) as any;
    nodeKey.card_types.project.workflow.nodes.plan.prompt={reference:'plan',compactable:false,compaction_key:'forbidden'};
    expect(saivageConfigSchema.safeParse(nodeKey).success).toBe(false);
    const compactableKey=structuredClone(projectOnly()) as any;
    compactableKey.card_types.project.workflow.nodes.plan.correction_prompt={reference:'correct-result',compactable:true,compaction_key:'forbidden'};
    expect(saivageConfigSchema.safeParse(compactableKey).success).toBe(false);
    const emptyKey=structuredClone(projectOnly()) as any;
    emptyKey.card_types.project.workflow.nodes.plan.correction_prompt={reference:'correct-plan-result',compactable:false,compaction_key:''};
    expect(saivageConfigSchema.safeParse(emptyKey).success).toBe(false);
  });

  it('rejects missing project, invalid names, duplicate/project children, and missing references at the referring path',()=>{
    const missing=projectOnly();delete missing.card_types.project;
    expect(saivageConfigSchema.safeParse(missing).error?.issues).toEqual(expect.arrayContaining([expect.objectContaining({path:['card_types','project']})]));
    expect(cardTypeNameSchema.safeParse('Not_valid').success).toBe(false);
    const invalid=projectOnly();
    invalid.card_types.project!.permitted_child_types=['project','missing','missing'];
    const issues=saivageConfigSchema.safeParse(invalid).error?.issues??[];
    expect(issues).toEqual(expect.arrayContaining([
      expect.objectContaining({path:['card_types','project','permitted_child_types',0],message:expect.stringContaining("reserved 'project'")}),
      expect.objectContaining({path:['card_types','project','permitted_child_types',1],message:expect.stringContaining("has no card_types entry")}),
      expect.objectContaining({path:['card_types','project','permitted_child_types',2],message:expect.stringContaining('duplicate')}),
    ]));
    const badKey={...projectOnly(),card_types:{'Bad Key':structuredClone(DEFAULT_SAIVAGE_CONFIG.card_types.project!)}};
    expect(saivageConfigSchema.safeParse(badKey).success).toBe(false);
  });
});
