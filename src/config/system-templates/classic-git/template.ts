import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  gitProvisioningSchema,
  saivageConfigSchema,
  type CardTypeName,
  type CardTypesSource,
  type SaivageConfigSource,
} from '../../../schemas/index.js';
import { createClassicConfig, classicRecordContext, projectCompletion } from '../classic-shared.js';

const prompt = (reference: string) => ({ reference, compactable: true });

const allNonRootTypes = [
  'goal',
  'architecture',
  'code',
  'test',
  'doc',
  'data',
  'research',
  'ops',
] as const;

function planningCardType(): CardTypesSource[CardTypeName] {
  return {
    permitted_child_types: [...allNonRootTypes],
    records: {
      'brief.md': { format: 'markdown', schema: 'card-brief.v1', bootstrap: true },
      'status.md': { format: 'markdown', schema: 'work-status.v1', bootstrap: false },
      'review.md': { format: 'markdown', schema: 'work-review.v1', bootstrap: false },
    },
    workflow: {
      format_version: 7,
      notification_recipient: 'planner',
      entries: {
        BACKLOG: { node: 'plan' },
        CHANGED: { node: 'plan' },
        BLOCKED: { node: 'plan' },
        STOPPED: { node: 'recover', prompt: prompt('stopped-recovery') },
      },
      nodes: {
        plan: {
          execution: {
            kind: 'agent',
            agent: 'planner',
            prompt: prompt('plan'),
            correction_prompt: prompt('correct-plan-result'),
          },
          records: { 'status.md': { mode: 'continue', gate: 'updated' } },
          edges: {
            complete_direct: {
              target: { terminal: 'DONE', promote: 'current', export_records: ['status.md'] },
            },
            admit_review: { target: { node: 'review' }, prompt: prompt('plan-to-review') },
            blocked: {
              target: { terminal: 'BLOCKED', promote: 'current', export_records: ['status.md'] },
            },
            failed: {
              target: { terminal: 'FAILED', promote: 'current', export_records: ['status.md'] },
            },
          },
        },
        review: {
          execution: {
            kind: 'agent',
            agent: 'reviewer',
            prompt: prompt('review'),
            correction_prompt: prompt('correct-review-result'),
          },
          records: { 'review.md': { mode: 'clean', gate: 'updated' } },
          descendant_context: { records: ['status.md'], require_unchanged_until_accept: true },
          edges: {
            approved: {
              target: { terminal: 'DONE', promote: 'current', export_records: ['review.md'] },
              pending_notifications: {
                node: 'handle-notifications',
                prompt: prompt('review-to-notifications'),
              },
            },
            revision_required: { target: { node: 'plan' }, prompt: prompt('review-to-plan') },
            blocked: {
              target: { terminal: 'BLOCKED', promote: 'current', export_records: ['review.md'] },
            },
            failed: {
              target: { terminal: 'FAILED', promote: 'current', export_records: ['review.md'] },
            },
          },
        },
        recover: {
          execution: {
            kind: 'agent',
            agent: 'planner',
            prompt: prompt('recover'),
            correction_prompt: prompt('correct-plan-result'),
          },
          records: { 'status.md': { mode: 'continue', gate: 'updated' } },
          edges: {
            complete_direct: {
              target: { terminal: 'DONE', promote: 'current', export_records: ['status.md'] },
            },
            admit_review: { target: { node: 'review' }, prompt: prompt('plan-to-review') },
            blocked: {
              target: { terminal: 'BLOCKED', promote: 'current', export_records: ['status.md'] },
            },
            failed: {
              target: { terminal: 'FAILED', promote: 'current', export_records: ['status.md'] },
            },
          },
        },
        'handle-notifications': {
          execution: {
            kind: 'agent',
            agent: 'planner',
            prompt: prompt('handle-notifications'),
            correction_prompt: prompt('correct-plan-result'),
          },
          records: { 'status.md': { mode: 'continue', gate: 'updated' } },
          edges: {
            admit_review: { target: { node: 'review' }, prompt: prompt('plan-to-review') },
            blocked: {
              target: { terminal: 'BLOCKED', promote: 'current', export_records: ['status.md'] },
            },
            failed: {
              target: { terminal: 'FAILED', promote: 'current', export_records: ['status.md'] },
            },
          },
        },
      },
    },
  };
}

function executionCardType(): CardTypesSource[CardTypeName] {
  return {
    permitted_child_types: [],
    records: {
      'brief.md': { format: 'markdown', schema: 'card-brief.v1', bootstrap: true },
      'status.md': { format: 'markdown', schema: 'work-status.v1', bootstrap: false },
    },
    workflow: {
      notification_recipient: 'executor',
      format_version: 7,
      entries: {
        BACKLOG: { node: 'execute' },
        CHANGED: { node: 'execute' },
        BLOCKED: { node: 'execute' },
        STOPPED: { node: 'execute', prompt: prompt('stopped-recovery') },
      },
      nodes: {
        execute: {
          execution: {
            kind: 'agent',
            agent: 'executor',
            prompt: prompt('execute'),
            correction_prompt: prompt('correct-execution-result'),
          },
          records: { 'status.md': { mode: 'continue', gate: 'updated' } },
          edges: {
            done: {
              target: { terminal: 'DONE', promote: 'current', export_records: ['status.md'] },
            },
            blocked: {
              target: { terminal: 'BLOCKED', promote: 'current', export_records: ['status.md'] },
            },
            failed: {
              target: { terminal: 'FAILED', promote: 'current', export_records: ['status.md'] },
            },
          },
        },
      },
    },
  };
}

const cardTypes: CardTypesSource = {
  project: classicRecordContext(projectCompletion(planningCardType())),
  goal: classicRecordContext(planningCardType()),
  architecture: classicRecordContext(executionCardType()),
  code: classicRecordContext(executionCardType()),
  test: classicRecordContext(executionCardType()),
  doc: classicRecordContext(executionCardType()),
  data: classicRecordContext(executionCardType()),
  research: classicRecordContext(executionCardType()),
  ops: classicRecordContext(executionCardType()),
};

export type GitProvisioning = z.infer<typeof gitProvisioningSchema>;
const nativeGlobalExcludedTools: readonly string[] = [
  'run_command',
  'wait_process',
  'kill_process',
  'mcp_tool_call',
  'mcp_server_control',
  'mcp_tools',
];

/** No effective native configuration exists until the project supplies its policy. */
function createClassicGitConfig(input: GitProvisioning): SaivageConfigSource {
  const provisioning = gitProvisioningSchema.parse(input);
  const config = structuredClone(createClassicConfig(cardTypes));
  // This is the native profile's explicit selection, not runtime tool stripping.
  config.agents.analyst!.capabilities.grants = config.agents
    .analyst!.capabilities.grants.map((grant) => ({
      ...grant,
      tools: grant.tools.filter((name) => !nativeGlobalExcludedTools.includes(name)),
    }))
    .filter((grant) => grant.tools.length > 0);
  config.agents.executor!.capabilities.grants.push({
    tools: ['checkpoint_source'],
    resources: [{ kind: 'card', scopes: ['self'] }],
  });
  for (const grant of config.agents.executor!.capabilities.grants)
    if (grant.tools.some((name) => ['write', 'edit', 'webfetch'].includes(name)))
      grant.resources = [
        ...grant.resources!,
        { kind: 'record', scopes: ['self'], patterns: ['git-correction.md'] },
      ];
  for (const definition of Object.values(config.card_types!)) {
    definition.records['git-correction.md'] = {
      format: 'markdown',
      schema: 'git-correction.v1',
      bootstrap: false,
    };
  }
  config.git_workflow = {
    format_version: 1,
    enabled: true,
    ...provisioning,
    integration: 'squash',
    preservation: {
      source_checkpoint: 'eligible-worktree',
      interrupted_rebase: 'preserve-source-before-abort',
    },
    correction: {
      agent: 'executor',
      prompt: { reference: 'git-rebase-correction', compactable: true },
      correction_prompt: { reference: 'correct-git-rebase-result', compactable: true },
    },
    review_bindings: Object.fromEntries(
      Object.keys(config.card_types!).map((type) => [
        type,
        type === 'project' || type === 'goal'
          ? { node: 'review', approved_outcome: 'approved' }
          : null,
      ]),
    ),
  };
  return saivageConfigSchema.parse(config);
}

export const CLASSIC_GIT_TEMPLATE = Object.freeze({
  name: 'classic-git',
  provisioning: 'native-git' as const,
  materialize: createClassicGitConfig,
  promptRoot: fileURLToPath(new URL('./prompts/', import.meta.url)),
});
