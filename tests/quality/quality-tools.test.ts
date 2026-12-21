import { typedPromptRoot } from '../helpers/system-template-config.js';
import { expect, it, jest } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { TEST_SAIVAGE_CONFIG } from '../helpers/test-saivage-config.js';
import { BoundAgentToolSet } from '../../src/tools/runtime-tool-catalog.js';
import { invokeTool } from '../../src/tools/invocation.js';
import type { GlobalToolBindingContext } from '../../src/tools/runtime-tool-catalog.js';
import { CardService } from '../../src/cards/card-service.js';
import { createMcpToolInvocationInstallation } from '../../src/mcp/tool-invocation-installation.js';
import { testApplicationFatalPort } from '../helpers/test-application-fatal-port.js';
import { PublicationOutcomeUnknownError } from '../../src/contracts/publication-outcome.js';

const fs = await import('node:fs');
const readFileSync = jest.fn(fs.readFileSync);
const realpathSync = jest.fn(fs.realpathSync);
jest.unstable_mockModule('node:fs', () => ({ ...fs, readFileSync, realpathSync }));
const { compileProjectWorkflows } = await import('../../src/runtime/card-process/card-process-config.js');
const { bindQualityToolExecution } = await import('../../src/runtime/quality-tool-execution.js');
const { resolveOperationReadablePath } = await import('../../src/runtime/operation-execution.js');
const { ProcessRunner } = await import('../../src/runtime/process-runner.js');
const { ManagedProcessGroupRegistry } = await import('../../src/runtime/managed-process-group-registry.js');

const name = 'code_quality_javascript_eslint';
const config = { cwd: '.', native_config: 'eslint.config.mjs', source_paths: ['src'], exclusions: [],
  node_binary: '/opt/node/bin/node', eslint_module: 'node_modules/eslint', timeout_ms: 30000, terminate_grace_ms: 100 };

it('compiles independent frozen policy-agent bindings without default grants', () => {
  const source = structuredClone(TEST_SAIVAGE_CONFIG);
  const baseline = compileProjectWorkflows(source, { defaultPromptRoot: typedPromptRoot });
  expect([...baseline.agents.values()].every((agent) => !agent.tools.some((tool) => tool.name === name))).toBe(true);
  const keys = Object.keys(source.agents).filter((key) => source.agents[key]!.session === 'card').slice(0, 2);
  expect(keys).toHaveLength(2);
  for (const [index, key] of keys.entries()) {
    source.agents[key]!.capabilities.grants.push({ tools: [name] });
    source.agents[key]!.quality_tools = { format_version: 1,
      [name]: { ...config, source_paths: [`source-${index}`] } };
  }
  const compiled = compileProjectWorkflows(source, { defaultPromptRoot: typedPromptRoot });
  for (const [index, key] of keys.entries()) {
    const agent = [...compiled.agents.values()].find((agent) => agent.name === key)!;
    expect(agent.qualityTools?.[name]?.source_paths).toEqual([`source-${index}`]);
    expect(Object.isFrozen(agent.qualityTools?.[name]?.source_paths)).toBe(true);
    source.agents[key]!.quality_tools![name]!.source_paths.push('later');
    expect(agent.qualityTools?.[name]?.source_paths).toEqual([`source-${index}`]);
  }
});

it('rejects request substitution and unselected tools before entering the runtime port', async () => {
  const source = structuredClone(TEST_SAIVAGE_CONFIG);
  source.agents[source.analyst_agent]!.capabilities.grants.push({ tools: [name] });
  source.agents[source.analyst_agent]!.quality_tools = { format_version: 1, [name]: config };
  const workflows = compileProjectWorkflows(source, { defaultPromptRoot: typedPromptRoot });
  let entered = 0;
  // No workspace/process access is available in this admission-only witness.
  const context = { scope: 'global', agentName: workflows.analyst.name,
    projectRoot: '/unavailable-quality-admission-fixture', quality: { async invoke() { entered++; throw new Error('entered'); } },
  } as unknown as GlobalToolBindingContext;
  const surface = new BoundAgentToolSet(workflows.analyst.tools.filter((tool) => tool.name === name)).bind(context);
  const invocation = { kind: 'external' as const, invocationId: 'quality-request-test', principal: 'external-fixture',
    signal: new AbortController().signal };
  for (const args of [{ node_binary: '/other/node' }, { native_config: 'other' }, { source_paths: ['other'] },
    { operation: 'shell.run' }, { argv: [] }, { output_record: 'status.md' }, { agent: 'other' }]) {
    expect((await invokeTool(surface, name, args, invocation)).kind).toBe('rejected_before_execution');
  }
  expect((await invokeTool(surface, 'code_quality_python_ruff', {}, invocation)).kind).toBe('unsupported_tool');
  expect(entered).toBe(0);
  await expect(invokeTool(surface, name, {}, invocation)).rejects.toThrow('entered');
  expect(entered).toBe(1);
});

it('the actual quality tool binding refuses selected source, native and pinned inputs before launch', async () => {
  const root = fs.mkdtempSync(join(tmpdir(), 'quality-tool-protection-'));
  const selectedConfigPath = join(root, 'selected.yaml');
  const executable = join(root, 'synthetic-node');
  const shaped = join(root, '.node.11111111-1111-4111-8111-111111111111.saivage-tmp');
  try {
    fs.mkdirSync(join(root, 'node_modules/eslint/lib'), { recursive: true });
    for (const path of ['selected.yaml', 'source.js', 'eslint.config.mjs', 'synthetic-node'])
      fs.writeFileSync(join(root, path), 'inert fixture');
    for (const path of ['alias.js', 'alias.mjs', 'node_modules/eslint/lib/api.js'])
      fs.symlinkSync(selectedConfigPath, join(root, path));
    const registry = new ManagedProcessGroupRegistry();
    const runner = new ProcessRunner(root, registry, testApplicationFatalPort);
    const launch = jest.spyOn(runner, 'spawnCaptured').mockImplementation(() => {
      throw new Error('Unexpected helper launch.');
    });
    for (const override of [
      { source_paths: ['alias.js'] },
      { native_config: 'alias.mjs' },
      { native_config: basename(shaped) },
      { node_binary: shaped },
      {},
    ]) {
      readFileSync.mockClear();
      realpathSync.mockClear();
      const source = structuredClone(TEST_SAIVAGE_CONFIG);
      source.agents[source.analyst_agent]!.capabilities.grants.push({ tools: [name] });
      source.agents[source.analyst_agent]!.quality_tools = { format_version: 1,
        [name]: { ...config, source_paths: ['source.js'], node_binary: executable, ...override } };
      const workflows = compileProjectWorkflows(source, { defaultPromptRoot: typedPromptRoot });
      const quality = bindQualityToolExecution({
        projectRoot: root, selectedConfigPath, operations: workflows.operations, processRunner: runner,
        parentScope: registry.rootScope, ownerId: 'quality-fixture', bindings: workflows.analyst.qualityTools,
      });
      const surface = new BoundAgentToolSet(workflows.analyst.tools.filter((tool) => tool.name === name)).bind({
        scope: 'global', agentName: workflows.analyst.name,
        projectRoot: root, selectedConfigPath, quality, processRunner: runner,
        store: new CardService(root, workflows), cardTypeVocabulary: workflows.cardTypeVocabulary,
        mcpToolInvocation: createMcpToolInvocationInstallation().port,
      });
      const settled = await invokeTool(surface, name, {}, {
        kind: 'external', invocationId: randomUUID(), principal: 'quality-fixture',
        signal: new AbortController().signal,
      });
      expect(settled).toMatchObject({
        kind: 'executed', execution: { providerOutcome: { kind: 'failed', error: 'Quality input is unavailable for raw content.' } },
      });
      expect(launch).not.toHaveBeenCalled();
      expect(readFileSync.mock.calls.map(([path]) => path)).not.toContain(selectedConfigPath);
      expect(realpathSync.mock.calls.map(([path]) => path)).not.toContain(shaped);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it('protects the operation-owned hash read without turning absent optional inputs into failures', async () => {
  const root = fs.mkdtempSync(join(tmpdir(), 'quality-hash-'));
  let fatal = false;
  try {
    const selectedConfigPath = join(root, 'selected.yaml');
    const sourceFile = join(root, 'source.js');
    const executable = join(root, 'synthetic-node');
    const hashInput = join(root, 'requirements.txt');
    for (const path of ['selected.yaml', 'source.js', 'eslint.config.mjs', 'synthetic-node'])
      fs.writeFileSync(join(root, path), 'inert fixture');
    fs.mkdirSync(join(root, 'node_modules/eslint'), { recursive: true });
    const operation = compileProjectWorkflows(TEST_SAIVAGE_CONFIG, { defaultPromptRoot: typedPromptRoot }).operations.get('code-quality.javascript.eslint')!;
    const run = (invocationId: string) => operation.run(
      { ...config, source_paths: ['source.js'], node_binary: executable }, {}, {
        invocationId, projectRoot: root, selectedConfigPath,
        resolveReadablePath: (path) => resolveOperationReadablePath(root, path),
        command: async () => ({ outcome: 'passed', summary: 'Synthetic helper result.', values: {} }),
        readCommandStdout: () => Buffer.from(JSON.stringify({
          invocation: invocationId, outcome: 'clean', native_exit: 0, tool_versions: {},
          diagnostic: null, native: [], findings: [], limitations: [],
          coverage: [{ file: sourceFile, status: 'analyzed', detail: null }],
          git: { head: null, status: null, applicability: 'unknown', diagnostic: null },
        })),
      }, new AbortController().signal).catch((error: unknown) => {
        if (error instanceof PublicationOutcomeUnknownError) fatal = true;
        throw error;
      });
    const invocationId = randomUUID();
    await expect(run(invocationId)).resolves.toMatchObject({
      result: { outcome: 'clean', values: { coverage_complete: true, analyzed_files: 1 } },
    });
    const metadata = JSON.parse(fs.readFileSync(join(root, '.saivage/work/quality', invocationId, 'metadata.json'), 'utf8'));
    expect(metadata.input_hashes.map(({ path }: { path: string }) => path)).toEqual(['eslint.config.mjs']);

    fs.symlinkSync(selectedConfigPath, hashInput);
    readFileSync.mockClear();
    await expect(run(randomUUID())).rejects.toThrow(/unavailable for raw content/);
    expect(readFileSync.mock.calls.map(([path]) => path)).not.toContain(hashInput);
    expect(readFileSync.mock.calls.map(([path]) => path)).not.toContain(selectedConfigPath);
  } finally {
    if (!fatal) fs.rmSync(root, { recursive: true, force: true });
  }
});
