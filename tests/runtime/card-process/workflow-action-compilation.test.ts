import { typedPromptRoot } from '../../helpers/system-template-config.js';
import { describe, expect, it } from '@jest/globals';
import { z } from 'zod';
import { effectiveSaivageConfigSchema } from '../../../src/schemas/saivage-config.js';
import {
  bindRuntimeWorkflows,
  compileProjectWorkflows,
  nodeResultSchema,
  processNodeOutcomes,
} from '../../../src/runtime/card-process/card-process-config.js';
import { ProviderRegistry } from '../../../src/agents/provider.js';
import { ModelRouter } from '../../../src/agents/model-router.js';
import { TEST_SAIVAGE_CONFIG } from '../../helpers/test-saivage-config.js';
import { projectCompiledGraphs } from '../../../src/runtime/card-process/compiled-graphs-projection.js';
import { projectWorkflowPresentation } from '../../../src/runtime/card-process/workflow-presentation-projection.js';
import {
  compileOperations,
  type OperationDefinition,
  type OperationPlugin,
} from '../../../src/runtime/card-process/operation-contract.js';
import { shellRunOperation } from '../../../src/runtime/card-process/shell-operation.js';
import {
  resolveExecutionInputs,
  selectOperationRoute,
} from '../../../src/runtime/card-process/operation-routing.js';

const PARTIAL_STATUS = 'token=partial-fixture';
const inspect: OperationDefinition = {
  id: 'acme-analysis.inspect',
  provider: { kind: 'plugin', name: 'acme-analysis' },
  contractVersion: 1,
  bindings: ['node'],
  config: z.object({}).strict(),
  inputs: { scope: { type: 'string', enum: ['project'], workflow: true } },
  outcomes: {
    finished: {
      status: { type: 'string', enum: ['complete', PARTIAL_STATUS], workflow: true },
      count: { type: 'integer', min: 0, max: 1000, workflow: true },
      paths: { type: 'strings', workflow: false },
    },
  },
  retainFields: ['status', 'count'],
  output: null,
  artifacts: () => [],
  async run() {
    return {
      result: {
        outcome: 'finished',
        summary: 'Inspected.',
        values: { status: PARTIAL_STATUS, count: 3, paths: ['private'] },
      },
      output: null,
    };
  },
};
const plugin: OperationPlugin = { namespace: 'acme-analysis', operations: { inspect } };
function fixture() {
  const config = effectiveSaivageConfigSchema.parse(structuredClone(TEST_SAIVAGE_CONFIG));
  config.card_types.code = structuredClone(config.card_types.doc!);
  const workflow = config.card_types.code!.workflow;
  const execute = workflow.nodes.execute!;
  if (execute.execution.kind !== 'agent') throw new Error('Expected fixture agent.');
  const agent = execute.execution;
  workflow.nodes = {
    execute: { ...execute, edges: { ready: { target: { node: 'inspect' } } } },
    inspect: {
      execution: {
        kind: 'action',
        action: inspect.id,
        contract_version: 1,
        config: {},
        inputs: { scope: { literal: 'project' } },
      },
      records: { 'status.md': { mode: 'continue', gate: 'exists' } },
      edges: {
        finished: {
          cases: [
            {
              id: 'partial',
              when: { field: 'status', op: 'eq', value: PARTIAL_STATUS },
              target: { node: 'assess' },
              inputs: { findings: { output: 'count' } },
            },
            {
              id: 'findings',
              when: { field: 'count', op: 'gt', value: 0 },
              target: { node: 'repair' },
              inputs: { findings: { output: 'count' } },
            },
          ],
          otherwise: { target: { node: 'assess' }, inputs: { findings: { output: 'count' } } },
        },
      },
    },
    assess: {
      ...execute,
      execution: { ...agent, data_inputs: { findings: { type: 'integer', min: 0, max: 1000 } } },
    },
    repair: {
      ...execute,
      execution: { ...agent, data_inputs: { findings: { type: 'integer', min: 0, max: 1000 } } },
    },
  };
  return config;
}
function compile(config = fixture()) {
  return compileProjectWorkflows(config, { defaultPromptRoot: typedPromptRoot, operationPlugins: [plugin] });
}

describe('workflow4 typed action compilation', () => {
  it('rejects self-promotion in an expanded action case', () => {
    const config = fixture();
    const edge = config.card_types.code!.workflow.nodes.inspect!.edges.finished!;
    if (!('cases' in edge)) throw new Error('Expected cases.');
    const branch = edge.cases[0]!;
    delete branch.inputs;
    branch.target = { terminal: 'BLOCKED', promote: { latest_node: 'inspect' }, export_records: ['status.md'] };
    expect(() => compile(config)).toThrow(
      "card_types.code.workflow.nodes.inspect.edges.finished latest_node must name a different node; use 'current' for this visit.",
    );
  });

  it('rejects retained workflow3 rather than treating equal-looking inputs as current', () => {
    const config = effectiveSaivageConfigSchema.parse(structuredClone(TEST_SAIVAGE_CONFIG));
    const old = { ...config, card_types: Object.fromEntries(Object.entries(config.card_types).map(
      ([name, type]) => [name, { ...type, workflow: { ...type.workflow, format_version: 3 } }],
    )) };
    expect(effectiveSaivageConfigSchema.safeParse(old).success).toBe(false);
  });
  function stdoutFixture() {
    const config = effectiveSaivageConfigSchema.parse(structuredClone(TEST_SAIVAGE_CONFIG));
    config.card_types.code = structuredClone(config.card_types.doc!);
    const type = config.card_types.code!;
    type.records['check-report.md'] = { format: 'markdown', schema: 'check-report.v1', bootstrap: false };
    const old = type.workflow.nodes.execute!;
    type.workflow.nodes.assess = old;
    type.workflow.entries.STOPPED = { ...type.workflow.entries.STOPPED, node: 'assess' };
    type.workflow.nodes.execute = {
      execution: { kind: 'action', action: 'shell.run', contract_version: 1, config: { script: 'printf report' }, inputs: { args: { literal: [] } } },
      output_record: 'check-report.md',
      records: { 'check-report.md': { mode: 'continue', gate: 'updated' } },
      edges: Object.fromEntries(['passed', 'failed', 'signalled', 'timed_out'].map(outcome => [outcome, { target: { node: 'assess' } }])),
    };
    return config;
  }
  it('compiles exact shell stdout authority without granting agent record permissions', () => {
    const config = stdoutFixture();
    const workflow = compile(config).cardTypes.get('code')!;
    const node = workflow.states.get('node:execute')!;
    if (node.kind !== 'node') throw new Error('Expected node');
    expect(node.outputRecord).toMatchObject({ name: 'check-report.md', bootstrap: false, declared: true });
    expect(node.requirements).toMatchObject([{ definition: { name: 'check-report.md' }, mode: 'continue', gate: 'updated' }]);
    expect(projectWorkflowPresentation(workflow).nodes[0]).toMatchObject({ output_record: 'check-report.md' });
    expect(config.agents).toEqual(TEST_SAIVAGE_CONFIG.agents);
    expect(() => effectiveSaivageConfigSchema.parse({ ...config, card_types: { ...config.card_types, code: { ...config.card_types.code, workflow: { ...config.card_types.code!.workflow, format_version: 1 } } } })).toThrow();
  });
  it.each(['undeclared.md', 'brief.md', '*.md', 'record:///check-report.md?card=project', 'check-report'])('rejects invalid stdout destination %s', destination => {
    const config = stdoutFixture();
    config.card_types.code!.workflow.nodes.execute!.output_record = destination;
    expect(() => compile(effectiveSaivageConfigSchema.parse(config))).toThrow();
  });
  it.each(['missing', 'exists', 'clean', 'initialize'] as const)('requires exact continue/updated destination admission: %s', invalid => {
    const config = stdoutFixture(); const node = config.card_types.code!.workflow.nodes.execute!;
    if (invalid === 'missing') node.records = {};
    if (invalid === 'exists') node.records['check-report.md']!.gate = 'exists';
    if (invalid === 'clean') node.records['check-report.md']!.mode = 'clean';
    if (invalid === 'initialize') node.initialize_records = ['check-report.md'];
    expect(() => compile(config)).toThrow();
  });
  it('rejects output authority on agents, no-output plugins and hooks while leaving unbound requirements narrow', () => {
    const agent = stdoutFixture();
    agent.card_types.code!.workflow.nodes.execute!.execution = structuredClone(TEST_SAIVAGE_CONFIG.card_types.doc!.workflow.nodes.execute!.execution);
    expect(() => compile(agent)).toThrow(/requires an action with declared output/);
    const other = fixture(); other.card_types.code!.workflow.nodes.inspect!.output_record = 'status.md';
    expect(() => compile(other)).toThrow(/requires an action with declared output/);
    const hook = stdoutFixture();
    const node = hook.card_types.code!.workflow.nodes.execute!;
    hook.card_types.code!.workflow.after_activation_commit = { statuses: ['done'], execution: node.execution as Extract<typeof node.execution, { kind: 'action' }> };
    const raw = hook as unknown as { card_types: { code: { workflow: { after_activation_commit: Record<string, unknown> } } } };
    raw.card_types.code.workflow.after_activation_commit.output_record = 'check-report.md';
    expect(() => effectiveSaivageConfigSchema.parse(hook)).toThrow();
    const unbound = stdoutFixture(); delete unbound.card_types.code!.workflow.nodes.execute!.output_record;
    expect(() => compile(unbound)).toThrow(/continue\/exists/);
    unbound.card_types.code!.workflow.nodes.execute!.records['check-report.md']!.gate = 'exists';
    expect(() => compile(unbound)).not.toThrow();
  });
  it('admits a returned-text plugin through its declaration rather than a shell identity', () => {
    const config = stdoutFixture();
    const node = config.card_types.code!.workflow.nodes.execute!;
    node.execution = { kind: 'action', action: inspect.id, contract_version: 1, config: {}, inputs: { scope: { literal: 'project' } } };
    node.edges = { finished: { target: { node: 'assess' } } };
    const definition: OperationDefinition = { ...inspect, output: 'returned-text',
      async run() { return { result: { outcome: 'finished', summary: 'Reported.', values: { status: 'complete', count: 0, paths: [] } }, output: Buffer.from('report') }; },
    };
    const workflow = compileProjectWorkflows(config, { defaultPromptRoot: typedPromptRoot, operationPlugins: [{ namespace: 'acme-analysis', operations: { inspect: definition } }] }).cardTypes.get('code')!;
    const compiled = workflow.states.get('node:execute')!;
    if (compiled.kind !== 'node') throw new Error('Expected node.');
    expect(compiled.outputRecord?.name).toBe('check-report.md');
  });
  it('projects exact action identity and distinct typed branches without agent bindings or executable config disclosure', () => {
    const config = fixture(),
      compiled = compile(config),
      registry = new ProviderRegistry(config);
    const bound = bindRuntimeWorkflows(
      compiled,
      new ModelRouter(registry),
      registry,
      config.compaction.context_utilization_fraction, { internalAnalystEnabled: true },
    );
    const graph = projectCompiledGraphs(bound).graphs.find(
      ({ card_type }) => card_type === 'code',
    )!;
    expect([...bound.cardTypes.get('code')!.cardSessionAgentNames]).toEqual(['executor']);
    const presentation = projectWorkflowPresentation(compiled.cardTypes.get('code')!);
    const identity = {
      kind: 'action',
      action: 'acme-analysis.inspect',
      contract_version: 1,
      provider: { kind: 'plugin', name: 'acme-analysis' },
    };
    expect(graph.nodes.find(({ node_id }) => node_id === 'inspect')!.execution).toEqual(identity);
    expect(graph.nodes.find(({ node_id }) => node_id === 'inspect')!.outcomes).toEqual([
      'finished',
    ]);
    expect(presentation.nodes.find(({ node_id }) => node_id === 'inspect')!.execution).toEqual(
      identity,
    );
    const edges = graph.edges.filter(
      (edge) => edge.source_node_id === 'inspect' && edge.outcome === 'finished',
    );
    expect(edges.map(({ route_id }) => route_id)).toEqual([
      'finished:case:partial',
      'finished:case:findings',
      'finished:otherwise',
    ]);
    expect(edges[0]!.test).toEqual({ field: 'status', op: 'eq', value: PARTIAL_STATUS });
    expect(edges[1]!.test).toEqual({ field: 'count', op: 'gt', value: 0 });
    expect(edges[2]!.test).toBeNull();
    expect(
      presentation.edges
        .filter((edge) => edge.source_node_id === 'inspect' && edge.outcome === 'finished')
        .map(({ route_id, test }) => ({ route_id, test })),
    ).toEqual(edges.map(({ route_id, test }) => ({ route_id, test })));
    expect([...bound.agentBindings.keys()]).not.toContain('acme-analysis.inspect');
    expect(
      Object.keys(graph.nodes.find(({ node_id }) => node_id === 'inspect')!.execution),
    ).not.toContain('config');
  });
  it('preserves exact ordinary case literals in public projections and route selection', () => {
    const config = fixture();
    const edge = config.card_types.code!.workflow.nodes.inspect!.edges.finished!;
    if (!('cases' in edge)) throw new Error('Expected cases.');
    const caseValue = 'api_key=projection-canary';
    edge.cases[0]!.when.value = caseValue;
    const definition: OperationDefinition = {
      ...inspect,
      outcomes: {
        finished: { ...inspect.outcomes.finished, status: { type: 'string', workflow: true } },
      },
    };
    const compiled = compileProjectWorkflows(config, { defaultPromptRoot: typedPromptRoot,
      operationPlugins: [{ namespace: 'acme-analysis', operations: { inspect: definition } }],
    });
    const workflow = compiled.cardTypes.get('code')!;
    expect(
      workflow.states.get('node:inspect')!.on.get('result:finished:case:partial')!.semantic,
    ).toMatchObject({ test: { value: caseValue } });
    const node = workflow.states.get('node:inspect')!;
    if (node.kind !== 'node' || node.execution.kind !== 'action') throw new Error('Expected action.');
    const routes = [...node.on.values()].flatMap(({ semantic }) =>
      semantic.kind === 'configured-outcome' ? [semantic] : [],
    );
    expect(selectOperationRoute(node.execution, routes, {
      outcome: 'finished',
      summary: 'Observed.',
      values: { status: caseValue, count: 3, paths: ['private'] },
    }).routeId).toBe('finished:case:partial');
    const registry = new ProviderRegistry(config);
    const graphs = projectCompiledGraphs(
      bindRuntimeWorkflows(
        compiled,
        new ModelRouter(registry),
        registry,
        config.compaction.context_utilization_fraction, { internalAnalystEnabled: true },
      ),
    );
    const graph = graphs.graphs.find(({ card_type }) => card_type === 'code')!;
    const presentation = projectWorkflowPresentation(workflow);
    for (const { edges } of [graph, presentation]) {
      expect(edges.find(({ source_node_id, route_id }) =>
        source_node_id === 'inspect' && route_id === 'finished:case:partial',
      )?.test).toEqual({ field: 'status', op: 'eq', value: caseValue });
    }
  });
  it('compiles real plugin cases into distinct events while preserving outcomes and binding selected values', () => {
    const compiled = compile();
    const workflow = compiled.cardTypes.get('code')!;
    const node = workflow.states.get('node:inspect')!;
    if (node.kind !== 'node' || node.execution.kind !== 'action')
      throw new Error('Expected action.');
    expect(processNodeOutcomes(workflow, 'node:inspect')).toEqual(['finished']);
    expect([...node.on.keys()]).toContain('result:finished:case:partial');
    const routes = [...node.on.values()].flatMap(({ semantic }) =>
      semantic.kind === 'configured-outcome' ? [semantic] : [],
    );
    const selected = selectOperationRoute(node.execution, routes, {
      outcome: 'finished',
      summary: 'Observed.',
      values: { status: PARTIAL_STATUS, count: 3, paths: ['private'] },
    });
    expect(selected.routeId).toBe('finished:case:partial');
    const target = workflow.states.get('node:assess')!;
    if (target.kind !== 'node' || target.execution.kind !== 'agent')
      throw new Error('Expected agent.');
    expect(
      resolveExecutionInputs(
        target.execution.dataInputs,
        target.execution.inputs,
        routes[0]!.inputs,
        selected.result.values,
        { card_id: 'card-a', card_type: 'code', card_title: 'Check' },
      ),
    ).toEqual({ findings: 3 });
    expect(
      nodeResultSchema(workflow, 'node:assess').safeParse({ outcome: 'done', summary: 'Complete.' })
        .success,
    ).toBe(true);
    expect(
      nodeResultSchema(workflow, 'node:assess').safeParse({
        outcome: 'finished:case:partial',
        summary: 'Wrong.',
      }).success,
    ).toBe(false);
  });
  it('rejects exact identity/version/provider collisions without discovery or aliases', () => {
    for (const id of ['inspect', 'Shell.run', 'shell.run.extra', 'shell_run']) {
      const config = fixture();
      const node = config.card_types.code!.workflow.nodes.inspect!;
      if (node.execution.kind !== 'action') throw new Error('Expected action.');
      node.execution.action = id;
      expect(() => compile(config)).toThrow();
    }
    expect(() => compileOperations([shellRunOperation, shellRunOperation])).toThrow(
      /Duplicate operation/,
    );
    expect(() => compileOperations([shellRunOperation], [plugin, plugin])).toThrow(
      /duplicate operation namespace/,
    );
    expect(() => compileOperations([], [{ namespace: 'git', operations: {} }])).toThrow(/Reserved/);
    expect(() => compileOperations([], [{ namespace: 'other', operations: { inspect } }])).toThrow(
      /identity/,
    );
    const config = fixture();
    const node = config.card_types.code!.workflow.nodes.inspect!;
    if (node.execution.kind !== 'action') throw new Error('Expected action.');
    node.execution.action = 'git.commit';
    expect(() => compile(config)).toThrow(/Unresolved/);
  });
  it('checks every branch, safe fields, complete inputs, recipient gates and action record restrictions', () => {
    const invalid: Array<(config: ReturnType<typeof fixture>) => void> = [
      (config) => {
        config.card_types.code!.workflow.nodes.inspect!.records['status.md']!.mode = 'clean';
      },
      (config) => {
        config.card_types.code!.workflow.nodes.inspect!.records['status.md']!.gate = 'updated';
      },
      (config) => {
        config.card_types.code!.workflow.nodes.inspect!.initialize_records = [];
      },
      (config) => {
        config.card_types.code!.workflow.entries.STOPPED.node = 'inspect';
      },
      (config) => {
        config.card_types.code!.workflow.nodes.execute!.edges.ready = {
          target: { node: 'inspect' },
          prompt: { reference: 'execute', compactable: true },
        };
      },
      (config) => {
        const edge = config.card_types.code!.workflow.nodes.inspect!.edges.finished!;
        if (!('cases' in edge)) throw new Error();
        edge.cases[0]!.when.field = 'paths';
      },
      (config) => {
        const edge = config.card_types.code!.workflow.nodes.inspect!.edges.finished!;
        if (!('cases' in edge)) throw new Error();
        edge.cases[0]!.when.op = 'gt';
      },
      (config) => {
        const edge = config.card_types.code!.workflow.nodes.inspect!.edges.finished!;
        if (!('cases' in edge)) throw new Error();
        edge.cases[1]!.id = 'partial';
      },
      (config) => {
        const edge = config.card_types.code!.workflow.nodes.inspect!.edges.finished!;
        if (!('cases' in edge)) throw new Error();
        edge.otherwise.target = { node: 'missing' };
      },
      (config) => {
        const edge = config.card_types.code!.workflow.nodes.inspect!.edges.finished!;
        if (!('cases' in edge)) throw new Error();
        edge.otherwise.inputs = {};
      },
      (config) => {
        const edge = config.card_types.code!.workflow.nodes.inspect!.edges.finished!;
        if (!('cases' in edge)) throw new Error();
        edge.otherwise.inputs = { findings: { output: 'paths' } };
      },
      (config) => {
        const edge = config.card_types.code!.workflow.nodes.inspect!.edges.finished!;
        if (!('cases' in edge)) throw new Error();
        edge.otherwise = {
          target: { terminal: 'DONE', promote: 'current', export_records: ['status.md'] },
        };
      },
      (config) => {
        const edge = config.card_types.code!.workflow.nodes.inspect!.edges.finished!;
        if (!('cases' in edge)) throw new Error();
        edge.otherwise = {
          target: {
            terminal: 'BLOCKED',
            promote: { latest_node: 'missing' },
            export_records: ['status.md'],
          },
        };
      },
      (config) => {
        const node = config.card_types.code!.workflow.nodes.assess!;
        if (node.execution.kind !== 'agent') throw new Error();
        node.execution.inputs = { findings: { literal: 1 } };
      },
    ];
    for (const change of invalid) {
      const config = fixture();
      change(config);
      expect(() => compile(config)).toThrow();
    }
  });
  it('requires all four shell outcomes and compiles only supported hook bindings', () => {
    const config = fixture();
    const workflow = config.card_types.code!.workflow;
    const node = workflow.nodes.inspect!;
    node.execution = {
      kind: 'action',
      action: 'shell.run',
      contract_version: 1,
      config: { script: 'printf "%s" "$@"' },
      inputs: { args: { literal: [] } },
    };
    node.edges = Object.fromEntries(
      ['passed', 'failed', 'signalled', 'timed_out'].map((outcome) => [
        outcome,
        { target: { node: 'execute' } },
      ]),
    );
    delete workflow.nodes.assess;
    delete workflow.nodes.repair;
    workflow.nodes.execute!.edges.blocked = {
      target: { terminal: 'BLOCKED', promote: 'current', export_records: ['status.md'] },
    };
    workflow.after_activation_commit = { statuses: ['done'], execution: { ...node.execution } };
    expect(
      compile(config).cardTypes.get('code')!.afterActivationCommit?.execution.operation.id,
    ).toBe('shell.run');
    workflow.after_activation_commit.execution = {
      kind: 'action',
      action: inspect.id,
      contract_version: 1,
      config: {},
      inputs: { scope: { literal: 'project' } },
    };
    expect(() => compile(config)).toThrow(/does not support/);
    delete workflow.after_activation_commit;
    delete node.edges.signalled;
    expect(() => compile(config)).toThrow(/every exact operation outcome/);
  });
  it('rejects missing hook argv at compilation while admitting the identical explicit supplier', () => {
    const complete = fixture();
    complete.card_types.code!.workflow.after_activation_commit = {
      statuses: ['done'],
      execution: {
        kind: 'action',
        action: 'shell.run',
        contract_version: 1,
        config: { script: 'printf "%s" "$@"', timeout_ms: 1000, terminate_grace_ms: 50 },
        inputs: { args: { literal: ['explicit hook argument'] } },
      },
    };
    const incomplete = structuredClone(complete);
    incomplete.card_types.code!.workflow.after_activation_commit!.execution.inputs = {};
    const parsedIncomplete = effectiveSaivageConfigSchema.parse(incomplete);
    expect(() => compileProjectWorkflows(parsedIncomplete, { defaultPromptRoot: typedPromptRoot, operationPlugins: [plugin] }))
      .toThrow("Missing required input 'args'");
    const hook = compile(effectiveSaivageConfigSchema.parse(complete))
      .cardTypes.get('code')!.afterActivationCommit!;
    expect(hook.execution.operation.id).toBe('shell.run');
    expect(hook.execution.inputs).toEqual({ args: { literal: ['explicit hook argument'] } });
  });
  it('compiles and resolves a required plain-string hook input from committed status', () => {
    const observe: OperationDefinition = {
      ...inspect,
      id: 'acme-analysis.observe',
      bindings: ['after_activation_commit'],
      inputs: { status: { type: 'string', workflow: true } },
    };
    const config = fixture();
    config.card_types.code!.workflow.after_activation_commit = {
      statuses: ['done'],
      execution: {
        kind: 'action', action: observe.id, contract_version: 1, config: {},
        inputs: { status: { source: 'committed_status' } },
      },
    };
    const hook = compileProjectWorkflows(effectiveSaivageConfigSchema.parse(config), { defaultPromptRoot: typedPromptRoot,
      operationPlugins: [{ namespace: 'acme-analysis', operations: { inspect, observe } }],
    }).cardTypes.get('code')!.afterActivationCommit!;
    expect(resolveExecutionInputs(hook.execution.operation.inputs, hook.execution.inputs, {}, {}, {
      card_id: 'card-a', card_type: 'code', card_title: 'Observed commit', committed_status: 'done',
    })).toEqual({ status: 'done' });
  });
  it('admits an ordinary action required input supplied exclusively by predecessor output', () => {
    const receive: OperationDefinition = {
      ...inspect,
      id: 'acme-analysis.receive',
      inputs: { findings: { type: 'integer', min: 0, max: 1000, workflow: true } },
    };
    const config = fixture();
    config.card_types.code!.workflow.nodes.assess = {
      execution: {
        kind: 'action', action: receive.id, contract_version: 1, config: {}, inputs: {},
      },
      records: {},
      edges: {
        finished: { target: { node: 'repair' }, inputs: { findings: { output: 'count' } } },
      },
    };
    const workflow = compileProjectWorkflows(effectiveSaivageConfigSchema.parse(config), { defaultPromptRoot: typedPromptRoot,
      operationPlugins: [{ namespace: 'acme-analysis', operations: { inspect, receive } }],
    }).cardTypes.get('code')!;
    const target = workflow.states.get('node:assess')!;
    if (target.kind !== 'node' || target.execution.kind !== 'action')
      throw new Error('Expected edge-fed action.');
    expect(target.execution.inputs).toEqual({});
    const predecessor = workflow.states.get('node:inspect')!;
    const incoming = predecessor.on.get('result:finished:case:partial')!.semantic;
    if (incoming.kind !== 'configured-outcome') throw new Error('Expected configured route.');
    expect(resolveExecutionInputs(target.execution.operation.inputs, target.execution.inputs,
      incoming.inputs, { count: 3 }, { card_id: 'card-a', card_type: 'code', card_title: 'Check' },
    )).toEqual({ findings: 3 });
  });
  it('strictly rejects old source config, unsupported fields and incomplete operation returns', () => {
    const old = structuredClone(TEST_SAIVAGE_CONFIG) as unknown as {
      card_types: { code: { workflow: Record<string, unknown> } };
    };
    delete old.card_types.code.workflow.format_version;
    expect(effectiveSaivageConfigSchema.safeParse(old).success).toBe(false);
    const workflow = compile().cardTypes.get('code')!;
    const node = workflow.states.get('node:inspect')!;
    if (node.kind !== 'node' || node.execution.kind !== 'action') throw new Error();
    const routes = [...node.on.values()].flatMap(({ semantic }) =>
      semantic.kind === 'configured-outcome' ? [semantic] : [],
    );
    expect(() =>
      selectOperationRoute(
        node.execution as Extract<typeof node.execution, { kind: 'action' }>,
        routes,
        {
          outcome: 'finished',
          summary: 'Effect happened.',
          values: { status: PARTIAL_STATUS, paths: [] },
        },
      ),
    ).toThrow();
  });
});
