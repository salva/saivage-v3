import { effectiveSaivageConfigSchema } from '../../src/schemas/saivage-config.js';
import { TYPED_CONFIG } from './system-template-config.js';

export function textChatConfig(source = TYPED_CONFIG) {
  return effectiveSaivageConfigSchema.parse({
    ...structuredClone(source),
    // This shared fixture deliberately exercises text-only Chat routes.
    agents: Object.fromEntries(Object.entries(source.agents).map(([name, agent]) => [name, { ...agent, capabilities: { ...agent.capabilities, grants: agent.capabilities.grants.map((grant) => ({ ...grant, tools: grant.tools.filter((tool) => tool !== 'view_image') })).filter((grant) => grant.tools.length > 0) } }])),
    models: { routes:Object.fromEntries(Object.keys(source.models.routes).map((name)=>[name,{candidates:['test-model'],temperature:0.2,max_tokens:200}])),profiles:{},equivalents:[],failover:{} },
    providers: { test: { models: ['test-model'], capabilities: { transportProtocol: 'openai-chat-completions', toolsMode: 'native', exclusiveToolChoiceSupport: 'native', contextWindowTokens: 100000, maxOutputTokens: 10000 } } },
    compaction: {
      ...structuredClone(source.compaction),
      enabled: true,
      context_utilization_fraction: 0.8,
      summarizer_candidate: { provider: 'test', account: null, model: 'test-model' },
    },
  });
}

export const TEST_SAIVAGE_CONFIG = textChatConfig();
