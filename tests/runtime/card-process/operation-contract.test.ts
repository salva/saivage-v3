import { describe, expect, it } from '@jest/globals';
import { z } from 'zod';
import {
  compileOperations,
  validateOperationReturn,
  validateOperationRunResult,
  validateOperationValues,
  type OperationDefinition,
} from '../../../src/runtime/card-process/operation-contract.js';
import {
  shellOperationConfigSchema,
  shellRunOperation,
} from '../../../src/runtime/card-process/shell-operation.js';

const inspect: OperationDefinition = {
  id: 'acme-analysis.inspect',
  provider: { kind: 'plugin', name: 'acme-analysis' },
  contractVersion: 1,
  bindings: ['node'],
  config: z.object({}).strict(),
  inputs: { scope: { type: 'string', enum: ['changed-files', 'project'], workflow: true } },
  outcomes: {
    finished: {
      status: { type: 'string', enum: ['complete', 'partial'], workflow: true },
      count: { type: 'integer', min: 0, max: 1000, workflow: true },
      paths: { type: 'strings', workflow: false },
    },
  },
  retainFields: ['status', 'count'],
  output: null,
  artifacts: () => [],
  async run(_config, input) {
    return {
      result: {
        outcome: 'finished',
        summary: `Inspected ${input.scope}`,
        values: { status: 'complete', count: 2, paths: ['a.ts', 'b.ts'] },
      },
      output: null,
    };
  },
};

describe('explicit compiled operation contracts', () => {
  it('iterates builtins then qualified plugins without exposing the backing map', () => {
    const operations = compileOperations(
      [shellRunOperation],
      [{ namespace: 'acme-analysis', operations: { inspect } }],
    );
    const expected = ['shell.run', 'acme-analysis.inspect'];
    expect(Object.isFrozen(operations)).toBe(true);
    for (const method of ['set', 'delete', 'clear']) expect(method in operations).toBe(false);
    expect([...operations].map(([key, value]) => {
      expect(value).toBe(operations.get(key));
      return key;
    })).toEqual(expected);

    const receiver = { keys: [] as string[] };
    operations.forEach(function (this: typeof receiver, value, key, map) {
      expect(this).toBe(receiver);
      expect(key).toBe(value.id);
      expect(value).toBe(operations.get(key));
      expect(map).toBe(operations);
      this.keys.push(key);
    }, receiver);
    expect(receiver.keys).toEqual(expected);
  });

  it('bounds the trimmed operation summary in UTF-16 units', () => {
    const summary = '😀'.repeat(1000);
    const result = { outcome: 'finished', values: { status: 'complete', count: 0, paths: [] } };
    expect(validateOperationReturn(inspect, { ...result, summary: ` ${summary} ` }).summary).toBe(summary);
    expect(() => validateOperationReturn(inspect, { ...result, summary: summary + 'x' })).toThrow(z.ZodError);
  });
  it('accepts exact multi-component plugin keys without aliases or normalization', () => {
    const definition = { ...inspect, id: 'acme-analysis.typescript.inspect' };
    const operations = compileOperations([], [{ namespace: 'acme-analysis', operations: { 'typescript.inspect': definition } }]);
    expect(operations.get(definition.id)?.id).toBe(definition.id);
    expect(operations.get('acme-analysis.inspect')).toBeUndefined();
    for (const key of ['TypeScript.inspect', 'typescript..inspect', '.inspect', 'inspect.'])
      expect(() => compileOperations([], [{ namespace: 'acme-analysis', operations: {
        [key]: { ...definition, id: `acme-analysis.${key}` },
      } }])).toThrow();
    expect(() => compileOperations([], [{ namespace: 'acme.analysis', operations: {} }])).toThrow();
  });
  it('keeps copied private output separate from routable fields and rejects undeclared bytes', () => {
    const result = { outcome: 'finished', summary: 'Observed', values: { status: 'complete', count: 1, paths: [] } };
    const bytes = Buffer.from('\uFEFFreport\r\n');
    const completed = validateOperationRunResult({ ...inspect, output: 'returned-text' }, { result, output: bytes });
    bytes.fill(0);
    expect(Buffer.from(completed.output!).toString()).toBe('\uFEFFreport\r\n');
    expect(completed.result.values).toEqual(result.values);
    expect(() => validateOperationRunResult(inspect, { result, output: Buffer.from('report') })).toThrow();
    for (const output of [null, Buffer.from('  '), Buffer.from('a\0b'), Buffer.from([0xff]), Buffer.alloc(1024 * 1024 + 1, 65)])
      expect(() => validateOperationRunResult({ ...inspect, output: 'returned-text' }, { result, output })).toThrow();
    expect(() => validateOperationRunResult(inspect, result)).toThrow();
  });
  it('declares four distinct shell outcomes and keeps script, argv and env literal through the concrete capability', async () => {
    const operations = compileOperations([shellRunOperation]);
    const definition = operations.get('shell.run')!;
    expect(Object.keys(definition.outcomes)).toEqual([
      'passed',
      'failed',
      'signalled',
      'timed_out',
    ]);
    const script = 'printf "%s" "$@"; echo "token=fixture-only"';
    const env = { monkey: 'fixture-banana', API_TOKEN: '${NAME}', project_root: 'fixture-root-label' };
    const config = shellOperationConfigSchema.parse({ script, env });
    let selected: unknown;
    const returned = await definition.run(
      config,
      { args: ['$(not-code)', 'a b'] },
      {
        invocationId: '11111111-1111-4111-8111-111111111111',
        selectedConfigPath: '/synthetic/fixture.yaml',
        command: async (input) => {
          selected = input;
          return { outcome: 'passed', summary: 'Exited', values: { exit_code: 0 } };
        },
      },
      new AbortController().signal,
    );
    expect(selected).toEqual({
      script,
      args: ['$(not-code)', 'a b'],
      cwd: '.',
      env,
      timeoutMs: 120000,
      terminateGraceMs: 2000,
    });
    expect(validateOperationRunResult(definition, returned)).toEqual({
      result: { outcome: 'passed', summary: 'Exited', values: { exit_code: 0 } }, output: null,
    });
    expect(() =>
      validateOperationReturn(definition, {
        outcome: 'signalled',
        summary: 'Signal',
        values: { exit_code: 143 },
      }),
    ).toThrow();
  });
  it('rejects escaping shell cwd, oversized scripts and artifact globs instead of normalizing them', () => {
    for (const change of [
      { cwd: '/outside' },
      { cwd: '../outside' },
      { script: 'é'.repeat(2049) },
      { artifacts: ['reports/*.txt'] },
    ])
      expect(() => shellOperationConfigSchema.parse({ script: 'true', ...change })).toThrow();
  });
  it('admits ordinary shell identifiers without inferring value sensitivity from the name', () => {
    const env = {
      monkey: 'fixture-banana',
      someSecret: 'fixture-label',
      candidate_password: 'fixture-description',
      API_TOKEN: 'fixture-marker',
      project_root: 'fixture-root-label',
    };
    expect(shellOperationConfigSchema.parse({ script: 'true', env }).env).toEqual(env);
    expect(shellOperationConfigSchema.parse({ script: 'true' }).env).toEqual({});
  });
  it.each(['PROJECT_ROOT', 'SAIVAGE_ROOT'])('rejects the exact shell root key %s without printing its value', (key) => {
    const value = 'fixture-root-override';
    const parsed = shellOperationConfigSchema.safeParse({ script: 'true', env: { [key]: value } });
    if (parsed.success) throw new Error(`Expected shell env to reject ${key}.`);
    expect(parsed.error.message).toContain('Shell env cannot override PROJECT_ROOT or SAIVAGE_ROOT.');
    expect(parsed.error.message).not.toContain(value);
  });
  it('rejects an invalid shell environment identifier', () => {
    expect(() => shellOperationConfigSchema.parse({ script: 'true', env: { 'A-B': 'fixture-label' } })).toThrow();
  });
  it('bounds shell environment literals in UTF-8 bytes', () => {
    const env = { NAME: 'é'.repeat(2048) };
    expect(shellOperationConfigSchema.parse({ script: 'true', env }).env).toEqual(env);
    expect(() => shellOperationConfigSchema.parse({ script: 'true', env: { NAME: `${env.NAME}é` } }))
      .toThrow('Shell literal exceeds 4096 bytes.');
  });
  it('keeps plugin values independent of a core output union and freezes the compiled declaration', async () => {
    const operations = compileOperations(
      [],
      [{ namespace: 'acme-analysis', operations: { inspect } }],
    );
    const definition = operations.get('acme-analysis.inspect')!;
    const input = validateOperationValues(definition.inputs, { scope: 'project' });
    const result = validateOperationRunResult(
      definition,
      await definition.run({}, input, { invocationId: '11111111-1111-4111-8111-111111111111', selectedConfigPath: '/synthetic/fixture.yaml' }, new AbortController().signal),
    ).result;
    expect(result).toEqual({
      outcome: 'finished',
      summary: 'Inspected project',
      values: { status: 'complete', count: 2, paths: ['a.ts', 'b.ts'] },
    });
    expect(Object.isFrozen(definition.outcomes.finished)).toBe(true);
    expect('set' in operations).toBe(false);
    expect(operations.get('inspect')).toBeUndefined();
  });
  it('rejects reserved/duplicate namespaces, mismatched qualified IDs and duplicate builtins before map construction', () => {
    const plugin = { namespace: 'acme-analysis', operations: { inspect } };
    expect(() => compileOperations([], [plugin, plugin])).toThrow(/duplicate.*namespace/);
    expect(() => compileOperations([], [{ ...plugin, namespace: 'shell' }])).toThrow(/Reserved/);
    expect(() => compileOperations([], [{ ...plugin, operations: { other: inspect } }])).toThrow(
      /identity/,
    );
    const builtin = {
      ...inspect,
      id: 'shell.run',
      provider: { kind: 'builtin' as const, name: 'shell' },
    };
    expect(() => compileOperations([builtin, builtin])).toThrow(/Duplicate operation/);
  });
  it.each([
    { status: 'complete', count: 1 },
    { status: 'complete', count: -1, paths: [] },
    { status: 'complete', count: '1', paths: [] },
    { status: 'complete', count: 1, paths: [], extra: true },
    { status: 'unknown', count: 1, paths: [] },
    { status: 'complete', count: 1, paths: ['x'.repeat(4097)] },
  ])('rejects invalid effect returns without coercion %#', (values) => {
    expect(() =>
      validateOperationReturn(inspect, { outcome: 'finished', summary: 'Observed', values }),
    ).toThrow();
  });
  it('rejects undeclared outcomes, private retention and aggregate oversized values', () => {
    expect(() =>
      validateOperationReturn(inspect, { outcome: 'other', summary: 'Observed', values: {} }),
    ).toThrow(/undeclared/);
    expect(() =>
      compileOperations(
        [],
        [
          {
            namespace: 'acme-analysis',
            operations: { inspect: { ...inspect, retainFields: ['paths'] } },
          },
        ],
      ),
    ).toThrow(/workflow-safe/);
    expect(() =>
      validateOperationValues(
        { paths: { type: 'strings', workflow: true } },
        { paths: Array.from({ length: 20 }, () => 'x'.repeat(4096)) },
      ),
    ).toThrow(/64KiB/);
  });
});
