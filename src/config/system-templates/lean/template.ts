import { fileURLToPath } from 'node:url';
import type {
  AgentCapabilities,
  CapabilityResource,
  CardTypesSource,
  SaivageConfigSource,
} from '../../../schemas/index.js';
import { createClassicConfig, deepFreeze } from '../classic-shared.js';

type CardType = CardTypesSource[string];
type Node = CardType['workflow']['nodes'][string];
type Feed = NonNullable<Node['record_prompts']>[number];
const prompt = (reference: string) => ({ reference, compactable: true });

function planningAgent(
  name: 'planner' | 'design-reviewer' | 'manager' | 'reviewer',
  record: string,
): SaivageConfigSource['agents'][string] {
  const review = name === 'design-reviewer' || name === 'reviewer';
  const cards = (): CapabilityResource => ({ kind: 'card', scopes: ['all'] });
  const records = (): CapabilityResource => ({ kind: 'record', scopes: ['all'], patterns: ['*'] });
  const writes: CapabilityResource[] = [{ kind: 'record', scopes: ['self'], patterns: [record] }];
  const grants: AgentCapabilities['grants'] = [];
  if (name === 'manager') {
    grants.push(
      { tools: ['create_card'], resources: [{ kind: 'card', scopes: ['self'] }] },
      {
        tools: [
          'edit_card',
          'cancel_card',
          'activate_card',
          'reopen_card',
          'restart_child_conversation',
        ],
        resources: [{ kind: 'card', scopes: ['children'] }],
      },
    );
    writes.push({ kind: 'record', scopes: ['children'], patterns: ['brief.md'] });
  }
  if (!review) grants.push({ tools: ['list_cards', 'get_card', 'get_tree'], resources: [cards()] });
  grants.push(
    { tools: ['read'], resources: [{ kind: 'workspace' }, records()] },
    { tools: ['resolve_workspace_url'], resources: [{ kind: 'workspace' }] },
  );
  if (review) grants.push({ tools: ['view_image'], resources: [{ kind: 'workspace' }] });
  grants.push(
    { tools: ['write', 'edit'], resources: writes },
    { tools: ['glob', 'grep'], resources: [{ kind: 'workspace' }, records()] },
    {
      tools: ['list_card_versions', 'get_card_version', 'diff_card_versions'],
      resources: [cards()],
    },
    { tools: ['read_record_version'], resources: [records()] },
    { tools: ['websearch', 'webfetch'] },
    {
      tools: [
        ...(review ? ['skill'] : []),
        'list_observed_collections',
        'query_observed_collections',
      ],
    },
  );
  return {
    prompt: prompt(name),
    capabilities: { format_version: 3, grants },
    model_route: review ? 'reviewer' : 'planner',
    skills: review,
    session: 'card',
    ...(name === 'reviewer' ? { project_descendant_delivery: 'on_demand' } : {}),
  };
}

const brief = () => ({ format: 'markdown' as const, schema: 'card-brief.v1', bootstrap: true });
const initialized = (schema: string) => ({
  format: 'markdown' as const,
  schema,
  bootstrap: false,
  initialization: { format_version: 1 as const, template: '{{>unassessed}}' },
});
const entries = (first: string, resume: string) => ({
  BACKLOG: { node: first },
  CHANGED: { node: resume },
  BLOCKED: { node: resume },
  STOPPED: { node: resume, prompt: prompt('stopped-recovery') },
});
const route = (node: string) => ({ target: { node } });
const terminal = (state: 'DONE' | 'BLOCKED' | 'FAILED', record: string) => ({
  target: { terminal: state, promote: 'current' as const, export_records: [record] },
});
const accepted = (record: string, presence: Feed['presence'] = 'optional'): Feed => ({
  record,
  selection: 'accepted',
  presence,
  prompt: prompt('changed-record-with-body'),
});

function node(
  id: string,
  agent: string,
  record: string,
  inputs: Feed[],
  edges: Node['edges'],
): Node {
  const mode = id === 'design-review' || id === 'review' ? 'clean' : 'continue';
  return {
    execution: {
      kind: 'agent',
      agent,
      prompt: prompt(id),
      correction_prompt: prompt('correct-result'),
    },
    records: { [record]: { mode, gate: 'updated' } },
    initialize_records: [record],
    record_prompts: [
      {
        record,
        selection: 'effective',
        presence: 'optional',
        prompt: prompt('changed-record-with-body'),
      },
      ...inputs,
    ],
    edges: { ...edges, blocked: terminal('BLOCKED', record), failed: terminal('FAILED', record) },
  };
}

function planningCardType(): CardType {
  return {
    permitted_child_types: [
      'goal',
      'architecture',
      'code',
      'test',
      'doc',
      'data',
      'research',
      'ops',
    ],
    records: {
      'brief.md': brief(),
      'plan.md': initialized('work-plan.v1'),
      'design-review.md': initialized('work-review.v1'),
      'status.md': initialized('work-status.v1'),
      'review.md': initialized('work-review.v1'),
    },
    workflow: {
      format_version: 7,
      notification_recipient: 'manager',
      entries: entries('plan', 'manage'),
      nodes: {
        plan: node(
          'plan',
          'planner',
          'plan.md',
          [accepted('design-review.md'), accepted('status.md'), accepted('review.md')],
          { ready: route('design-review') },
        ),
        'design-review': node(
          'design-review',
          'design-reviewer',
          'design-review.md',
          [accepted('plan.md', 'required'), accepted('design-review.md')],
          { approved: route('manage'), revise: route('manage') },
        ),
        manage: node(
          'manage',
          'manager',
          'status.md',
          [accepted('plan.md'), accepted('design-review.md'), accepted('review.md')],
          {
            replan: route('plan'),
            review_plan: route('design-review'),
            ready_for_review: route('review'),
          },
        ),
        review: {
          ...node(
            'review',
            'reviewer',
            'review.md',
            [
              {
                record: 'status.md',
                selection: 'accepted',
                presence: 'required',
                prompt: prompt('changed-record'),
              },
            ],
            {
              repair: route('manage'),
              replan: route('plan'),
              candidate_approved: route('manage'),
              approved: {
                ...terminal('DONE', 'review.md'),
                pending_notifications: { node: 'manage', prompt: prompt('approval-to-manager') },
              },
            },
          ),
          descendant_context: { records: ['status.md'], require_unchanged_until_accept: true },
        },
      },
    },
  };
}

function leafCardType(): CardType {
  return {
    permitted_child_types: [],
    records: { 'brief.md': brief(), 'status.md': initialized('work-status.v1') },
    workflow: {
      format_version: 7,
      notification_recipient: 'executor',
      entries: entries('execute', 'execute'),
      nodes: {
        execute: node('execute', 'executor', 'status.md', [], {
          done: terminal('DONE', 'status.md'),
        }),
      },
    },
  };
}

const cardTypes: CardTypesSource = {
  project: planningCardType(),
  goal: planningCardType(),
  architecture: leafCardType(),
  code: leafCardType(),
  test: leafCardType(),
  doc: leafCardType(),
  data: leafCardType(),
  research: leafCardType(),
  ops: leafCardType(),
};

const base = createClassicConfig(cardTypes, { resolveWorkspaceUrl: true });
const config = deepFreeze({
  ...base,
  agents: {
    analyst: base.agents.analyst!,
    oversight: base.agents.oversight!,
    planner: planningAgent('planner', 'plan.md'),
    'design-reviewer': planningAgent('design-reviewer', 'design-review.md'),
    manager: planningAgent('manager', 'status.md'),
    reviewer: planningAgent('reviewer', 'review.md'),
    executor: base.agents.executor!,
  },
});

export const LEAN_TEMPLATE = Object.freeze({
  name: 'lean',
  config,
  promptRoot: fileURLToPath(new URL('./prompts/', import.meta.url)),
});
