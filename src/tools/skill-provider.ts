import type { AgentName } from '../schemas/index.js';
import { skillInputSchema, toolFailed, toolSucceeded } from '../contracts/index.js';
import {
  defineToolBinder,
  executeToolAction,
  OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE,
  type ToolBinder,
} from './invocation.js';
import { SkillCatalog } from './skill-catalog.js';

export interface SkillProviderContext {
  readonly projectRoot: string;
  readonly selectedConfigPath: string;
  readonly agentName: AgentName;
}

export const skillToolBinders: readonly ToolBinder<SkillProviderContext, any>[] = Object.freeze([
  defineToolBinder({
    name: 'skill',
    description:
      'Omit name for the ordered list of role-available skill names; listing reads the index, not the named targets. Provide name to load one role-available skill. An absent ordinary index gives an empty list or an unavailable name. A refused index fails either call before reading its contents. A named target that is selected configuration or otherwise protected, including through an alias, is refused rather than returned; an admitted ordinary target returns its exact UTF-8 text.',
    resultPolicyTemplate: OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE,
    inputSchema: () => skillInputSchema,
    executor: (ctx, args) =>
      executeToolAction('observational_query', async () => {
        const catalog = new SkillCatalog(ctx.projectRoot, ctx.selectedConfigPath);
        try {
          if (args.name === undefined)
            return toolSucceeded({ skills: catalog.list(ctx.agentName) });
          const skill = catalog.read(ctx.agentName, args.name);
          return toolSucceeded({ skill_name: skill.name, skill_content: skill.content });
        } catch (error) {
          return toolFailed(error instanceof Error ? error.message : String(error));
        }
      }),
  }),
]);
