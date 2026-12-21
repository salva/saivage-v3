import { typedPromptRoot } from './system-template-config.js';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { publishTestProjectRuntime as publishInitialProjectRuntime } from './initial-project-fixture.js';
import { CardService as ProductionCardService } from '../../src/cards/card-service.js';
import { createResolvedConfigAuthority, type ResolvedConfigAuthority } from '../../src/config/index.js';
import { NO_FRESHNESS_EFFECTS, type FreshnessEffects } from '../../src/contracts/index.js';
import { createAnalystMutationServices, type AnalystMutationServices } from '../../src/application/analyst-mutation-services.js';
import { createProjectIdentity, readProjectIdentity } from '../../src/persistence/project-identity.js';
import type { ReplacementFileIo } from '../../src/persistence/replace-file.js';
import { bindRuntimeWorkflows, compileProjectWorkflows } from '../../src/runtime/card-process/card-process-config.js';
import { TEST_SAIVAGE_CONFIG } from './test-saivage-config.js';
import { ModelRouter } from '../../src/agents/model-router.js';
import { ProviderRegistry } from '../../src/agents/provider.js';

export const TEST_WORKFLOWS=compileProjectWorkflows(TEST_SAIVAGE_CONFIG, { defaultPromptRoot: typedPromptRoot });
const TEST_PROVIDER_REGISTRY=new ProviderRegistry(TEST_SAIVAGE_CONFIG);
export const TEST_RUNTIME_WORKFLOWS=bindRuntimeWorkflows(TEST_WORKFLOWS,new ModelRouter(TEST_PROVIDER_REGISTRY),TEST_PROVIDER_REGISTRY,TEST_SAIVAGE_CONFIG.compaction.context_utilization_fraction, { internalAnalystEnabled: true });

export function initProjectTree(projectRoot: string, workflows = TEST_WORKFLOWS): { projectRoot: string } {
  mkdirSync(projectRoot, { recursive: true });
  if (readProjectIdentity(projectRoot) === null) createProjectIdentity(projectRoot, projectRoot.split('/').at(-1) || 'saivage-project');
  if (!existsSync(join(projectRoot, '.saivage', 'cards', 'project', 'card-head.json'))) {
    publishInitialProjectRuntime(projectRoot, workflows);
  }
  for (const relative of ['skills', 'config/prompts', 'agents/conversations', 'instructions', 'work/cards', 'work/processes', 'work/tmp/stash']) mkdirSync(join(projectRoot, '.saivage', relative), { recursive: true });
  const skills = join(projectRoot, '.saivage', 'skills', 'index.json');
  if (!existsSync(skills)) { mkdirSync(dirname(skills), { recursive: true }); writeFileSync(skills, '[]\n'); }
  return { projectRoot };
}

export function testConfigAuthority(projectRoot: string, env: Readonly<Record<string, string | undefined>> = process.env): ResolvedConfigAuthority {
  return createResolvedConfigAuthority({ path: join(projectRoot, '.saivage', 'saivage.yaml'), interpolationEnvironment: env,projectRoot });
}

export class CardService extends ProductionCardService {
  constructor(projectRoot: string, freshness: Pick<FreshnessEffects, 'cardProjectionChanged' | 'runtimeChanged'|'agentMembershipChanged'> = NO_FRESHNESS_EFFECTS, io?: ReplacementFileIo, workflows = TEST_WORKFLOWS) {
    super(projectRoot, workflows,freshness, io);
  }
  override create(input: Omit<Parameters<ProductionCardService['create']>[0], 'bootstrap_author'> & { bootstrap_author?: import('../../src/schemas/index.js').RecordAuthor }) {
    const author: import('../../src/schemas/index.js').RecordAuthor = input.created_by.startsWith('external:')
      ? { kind: 'external-agent', principal: input.created_by.slice('external:'.length) }
      : { kind: 'agent', agent: input.created_by };
    return super.create({ ...input, bootstrap_author: input.bootstrap_author ?? author });
  }
  override editCard(id: string,changes:Parameters<ProductionCardService['editCard']>[1],agentName:Parameters<ProductionCardService['editCard']>[2]='planner'){return super.editCard(id,changes,agentName);}
  override deleteSubtrees(ids:readonly string[],agentName:Parameters<ProductionCardService['deleteSubtrees']>[1]='analyst'){return super.deleteSubtrees(ids,agentName);}
  override closeRecord(cardId:string,filename:string,agentName?:Parameters<ProductionCardService['closeRecord']>[2]){
    const type=this.read(cardId)!.type;const fallback=type==='code'||type==='test'||type==='doc'||type==='data'||type==='research'||type==='ops'||type==='architecture'?'executor':filename==='review.md'?'reviewer':'planner';
    return super.closeRecord(cardId,filename,agentName??fallback);
  }
}

export function testAnalystMutationServices(projectRoot: string, store: ProductionCardService, notifyCard: (...args: any[]) => any): AnalystMutationServices {
  return createAnalystMutationServices({
    author: { kind: 'agent', agent: store.workflows.analyst.name },
    authority: { anchorCardId: null, tools: store.workflows.analyst.tools },
    store,
    configAuthority: testConfigAuthority(projectRoot),
    notifyCard,
    submitNotification: async (_authority, cardId, notification, urgency) => {
      const result = notifyCard(cardId, notification);
      return result.ok ? { ...result, cardId, interruption: { status: urgency === 'urgent' ? 'not_applicable' as const : 'not_requested' as const } } : result;
    },
    cancelCard: async (cardId, reason) => {
      const card = store.read(cardId);
      if (!card) throw new Error(`Card '${cardId}' not found.`);
      store.setStatus(cardId, 'cancelled');
      return { card_id: cardId, status: 'cancelled', cancelled_card_ids: [cardId], reason };
    },
  });
}

export function closeTestProject(_projectRoot: string): void {}
