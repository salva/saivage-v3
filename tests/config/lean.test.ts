import { describe, expect, it } from '@jest/globals';
import { resolveSystemTemplate } from '../../src/config/system-templates/registry.js';
import {
  compileProjectWorkflows,
  describeNodeResultContract,
  processNodeOutcomes,
} from '../../src/runtime/card-process/card-process-config.js';
import { effectiveSaivageConfigSchema } from '../../src/schemas/saivage-config.js';
import { toolCapabilityResources } from '../../src/tools/runtime-tool-catalog.js';
import { agentExecution } from '../helpers/workflow-execution.js';

const template = resolveSystemTemplate('lean');
const source = template.config.card_types!;
const compiled = compileProjectWorkflows(
  effectiveSaivageConfigSchema.parse(structuredClone(template.config)),
  { defaultPromptRoot: template.promptRoot },
);
const leaves = ['architecture', 'code', 'test', 'doc', 'data', 'research', 'ops'];
const planningRoles = ['planner', 'design-reviewer', 'manager', 'reviewer'];
const roles = ['analyst', 'oversight', ...planningRoles, 'executor'];

describe('lean declarations and effective authority', () => {
  it('freezes the independent graph and reuses the OFF globals, routes and extended Executor', () => {
    const classic = resolveSystemTemplate('classic-typed').config;
    const { card_types: _types, agents, ...settings } = template.config;
    const { card_types: _classicTypes, agents: classicAgents, ...defaults } = classic;
    expect(settings).toEqual(defaults);
    expect(Object.keys(agents)).toEqual(roles);
    for (const name of ['analyst', 'oversight', 'executor'])
      expect(agents[name]).toEqual(classicAgents[name]);
    expect(Object.keys(source)).toEqual(['project', 'goal', ...leaves]);
    expect(source.project).not.toBe(source.goal);
    expect(source.code).not.toBe(source.test);
    const checkFrozen = (value: unknown) => {
      if (value === null || typeof value !== 'object') return;
      expect(Object.isFrozen(value)).toBe(true);
      for (const child of Object.values(value)) checkFrozen(child);
    };
    checkFrozen(template);
  });

  it.each([
    ['planner', 'planner', 'plan.md'],
    ['design-reviewer', 'reviewer', 'design-review.md'],
    ['manager', 'planner', 'status.md'],
    ['reviewer', 'reviewer', 'review.md'],
  ] as const)(
    '%s keeps investigation but writes only its assigned records',
    (name, route, record) => {
      const agent = compiled.agents.get(name)!;
      const review = route === 'reviewer';
      expect(agent).toMatchObject({
        session: 'card',
        modelRoute: route,
        skills: review,
        model: { maxTokens: 4096 },
      });
      expect(agent.model.reasoningEffort).toBeUndefined();
      expect(agent.projectDescendantDelivery).toBe(name === 'reviewer' ? 'on_demand' : undefined);
      const classic = resolveSystemTemplate('classic-typed').config.agents[route]!;
      const controls = ['create_card', 'edit_card', 'cancel_card', 'activate_card', 'reopen_card'];
      const tools = classic.capabilities.grants
        .flatMap((grant) => grant.tools)
        .flatMap((tool) => name === 'manager' && tool === 'reopen_card'
          ? [tool, 'restart_child_conversation'] : [tool])
        .filter((tool) => name !== 'planner' || !controls.includes(tool));
      expect(agent.tools.map((tool) => tool.name)).toEqual(tools);
      for (const tool of agent.tools) {
        const original = classic.capabilities.grants.find((grant) =>
          grant.tools.includes(tool.name),
        )!;
        const resources = toolCapabilityResources(tool);
        if (tool.name === 'write' || tool.name === 'edit')
          expect(resources).toEqual([
            { kind: 'record', scopes: ['self'], patterns: [record] },
            ...(name === 'manager'
              ? [{ kind: 'record', scopes: ['children'], patterns: ['brief.md'] }]
              : []),
          ]);
        else if (tool.name === 'restart_child_conversation')
          expect(resources).toEqual([{ kind: 'card', scopes: ['children'] }]);
        else if (tool.name === 'webfetch') expect(resources).toEqual([]);
        else expect(resources).toEqual(original.resources ?? []);
      }
    },
  );
});

const planning = [
  {
    id: 'plan',
    agent: 'planner',
    record: 'plan.md',
    mode: 'continue',
    inputs: ['design-review.md', 'status.md', 'review.md'],
    exits: { ready: 'node:design-review' },
  },
  {
    id: 'design-review',
    agent: 'design-reviewer',
    record: 'design-review.md',
    mode: 'clean',
    inputs: ['plan.md', 'design-review.md'],
    exits: { approved: 'node:manage', revise: 'node:manage' },
  },
  {
    id: 'manage',
    agent: 'manager',
    record: 'status.md',
    mode: 'continue',
    inputs: ['plan.md', 'design-review.md', 'review.md'],
    exits: {
      replan: 'node:plan',
      review_plan: 'node:design-review',
      ready_for_review: 'node:review',
    },
  },
  {
    id: 'review',
    agent: 'reviewer',
    record: 'review.md',
    mode: 'clean',
    inputs: ['status.md'],
    exits: {
      repair: 'node:manage',
      replan: 'node:plan',
      candidate_approved: 'node:manage',
      approved: 'terminal:DONE',
    },
  },
];
const execution = [
  {
    id: 'execute',
    agent: 'executor',
    record: 'status.md',
    mode: 'continue',
    inputs: [],
    exits: { done: 'terminal:DONE' },
  },
];

describe.each(['project', 'goal', ...leaves])('lean %s', (type) => {
  const parent = type === 'project' || type === 'goal';
  const nodes = parent ? planning : execution;
  const process = compiled.cardTypes.get(type)!;
  const resume = parent ? 'manage' : 'execute';
  const children = parent ? ['goal', ...leaves] : [];
  const { workflow, records } = source[type]!;

  it('binds only participating sessions and enters the first decision on fresh work', () => {
    expect([...process.cardSessionAgentNames]).toEqual(parent ? planningRoles : ['executor']);
    expect([...process.permittedChildTypes]).toEqual(children);
    expect(process.notificationRecipient).toBe(parent ? 'manager' : 'executor');
    expect(process.planningNotificationTarget).toBe(parent);
    expect(workflow.format_version).toBe(7);
    expect(Object.keys(workflow.nodes)).toEqual(nodes.map(({ id }) => id));
    expect(workflow.entries).toEqual({
      BACKLOG: { node: nodes[0]!.id },
      CHANGED: { node: resume },
      BLOCKED: { node: resume },
      STOPPED: { node: resume, prompt: { reference: 'stopped-recovery', compactable: true } },
    });
    expect(process.bootstrapRecord.name).toBe('brief.md');
    expect(records['brief.md']).toEqual({
      format: 'markdown',
      schema: 'card-brief.v1',
      bootstrap: true,
    });
    expect(Object.keys(records)).toEqual(['brief.md', ...nodes.map(({ record }) => record)]);
  });

  for (const { id, agent, record, mode, inputs, exits } of nodes) {
    it(`${id} requires its own update, selects bounded feeds and exposes only its decision`, () => {
      const stateId = `node:${id}`;
      const state = process.states.get(stateId)!;
      if (state.kind !== 'node') throw new Error(stateId);
      const binding = agentExecution(state);
      expect(binding.agent.name).toBe(agent);
      expect(binding.agent.session).toBe('card');
      expect(binding.prompt.promptId).toBe(id);
      expect(binding.correctionPrompt.promptId).toBe('correct-result');
      expect([...state.childCreationTypes]).toEqual(agent === 'manager' ? children : []);
      expect([...state.childActivationTypes]).toEqual(agent === 'manager' ? children : []);
      expect(records[record]).toEqual({
        format: 'markdown',
        bootstrap: false,
        schema:
          mode === 'clean' ? 'work-review.v1' : id === 'plan' ? 'work-plan.v1' : 'work-status.v1',
        initialization: { format_version: 1, template: '{{>unassessed}}' },
      });
      expect(state.initializeRecords.map(({ name }) => name)).toEqual([record]);
      expect(state.requirements).toMatchObject([
        { definition: { name: record }, mode, gate: 'updated' },
      ]);
      expect(
        state.recordPrompts.map((feed) => [
          feed.record,
          feed.selection,
          feed.presence,
          feed.prompt.promptId,
          feed.prompt.compactable,
        ]),
      ).toEqual([
        [record, 'effective', 'optional', 'changed-record-with-body', true],
        ...inputs.map((input) => [
          input,
          'accepted',
          id === 'review' || (id === 'design-review' && input === 'plan.md')
            ? 'required'
            : 'optional',
          id === 'review' ? 'changed-record' : 'changed-record-with-body',
          true,
        ]),
      ]);
      if (id === 'review')
        expect(state.descendantContext).toMatchObject({
          delivery: type === 'project' ? 'on_demand' : 'inventory',
          records: [{ name: 'status.md' }],
          requireUnchangedUntilAccept: true,
        });
      else expect(state.descendantContext).toBeNull();

      const targets = { ...exits, blocked: 'terminal:BLOCKED', failed: 'terminal:FAILED' };
      expect(processNodeOutcomes(process, stateId)).toEqual(Object.keys(targets));
      const contract = describeNodeResultContract(process, stateId);
      expect(contract).toContain(Object.keys(targets).join(' | '));
      expect(contract).toContain(`${record} (${mode} + updated)`);
      for (const [outcome, targetStateId] of Object.entries(targets)) {
        expect(state.on.get(`result:${outcome}`)).toMatchObject({
          targetStateId,
          semantic: {
            kind: 'configured-outcome',
            outcome,
            prompt: null,
            terminalBehavior: targetStateId.startsWith('terminal:')
              ? { promotion: { kind: 'current' }, exportRecords: [{ name: record }] }
              : null,
          },
        });
      }
      expect(state.on.get('notification:interrupt')).toMatchObject({
        targetStateId: `node:${resume}`,
        semantic: { prompt: { promptId: 'stopped-recovery' } },
      });
      const pending = state.on.get('result:approved:pending-notifications');
      if (id === 'review')
        expect(pending).toMatchObject({
          targetStateId: 'node:manage',
          semantic: {
            kind: 'configured-pending-notifications',
            prompt: { promptId: 'approval-to-manager' },
          },
        });
      else expect(pending).toBeUndefined();
      for (const cause of ['blocked', 'failed'])
        expect(state.on.get(`execution:${cause}`)).toMatchObject({
          targetStateId: `terminal:${cause.toUpperCase()}`,
          semantic: { kind: 'runtime-terminal', cause },
        });
    });
  }
});
