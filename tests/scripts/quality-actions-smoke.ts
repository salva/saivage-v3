import { typedPromptRoot } from '../helpers/system-template-config.js';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createAnalystOperationSurface } from '../../src/application/analyst-operation-surface.js';
import type { ToolContext } from '../../src/tools/analyst-tool-types.js';
import { invokeTool } from '../../src/tools/invocation.js';
import { CardService } from '../../src/cards/card-service.js';
import { settleToolActionOutcome } from '../../src/contracts/index.js';
import { qualityToolBindingsSchema, type QualityToolName } from '../../src/schemas/quality-operation-config.js';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { compileProjectWorkflows } from '../../src/runtime/card-process/card-process-config.js';
import { compileActionExecution } from '../../src/runtime/card-process/operation-routing.js';
import { invokeOperation } from '../../src/runtime/actors/operation-execution.js';
import { ManagedProcessGroupRegistry } from '../../src/runtime/managed-process-group-registry.js';
import { ProcessRunner } from '../../src/runtime/process-runner.js';
import { readCardExecutions } from '../../src/persistence/card-execution-log.js';
import { TEST_SAIVAGE_CONFIG } from '../helpers/test-saivage-config.js';

// Run the built script: its action owner resolves the actual packaged helper.js.
const tools = process.env.SAIVAGE_QUALITY_NATIVE_ROOT;
const scratch = process.env.SAIVAGE_QUALITY_TEST_SCRATCH;
if (!tools || !scratch) throw new Error('Set explicit provisioned SAIVAGE_QUALITY_NATIVE_ROOT and workspace SAIVAGE_QUALITY_TEST_SCRATCH.');
const root = mkdtempSync(join(resolve(scratch), 'quality-actions-'));
const selectedConfigPath = join(root, 'fixtures/selected.yaml');
let fatal = false;
const registry = new ManagedProcessGroupRegistry();
const runner = new ProcessRunner(root, registry, { publicationOutcomeUnknown(error): never { fatal = true; throw error; } });
try {
  cpSync(join(tools, 'node_modules'), join(root, 'node_modules'), { recursive: true });
  cpSync(join(tools, 'fixtures'), join(root, 'fixtures'), { recursive: true });
  writeFileSync(selectedConfigPath, '{}\n');
  symlinkSync(selectedConfigPath, join(root, 'fixtures/source-alias.js'));
  symlinkSync(selectedConfigPath, join(root, 'fixtures/native-alias.mjs'));
  mkdirSync(join(root, '.saivage/cards/project/records'), { recursive: true });
  const workflows = compileProjectWorkflows(TEST_SAIVAGE_CONFIG, { defaultPromptRoot: typedPromptRoot });
  const invoke = (execution: ReturnType<typeof compileActionExecution>, selectedPath = selectedConfigPath) =>
    invokeOperation({ projectRoot: root, selectedConfigPath: selectedPath, cardId: 'project', execution, inputs: {}, collectOutput: true,
      binding: { kind: 'node', activation_id: randomUUID(), node_id: 'quality', ordinal: 0 },
      processRunner: runner, runtimeProcessRootScope: registry.rootScope, signal: new AbortController().signal,
      retainSettlementFailure(error) { throw error; },
    });
  for (const [language, suffix, filename] of [
    ['javascript', 'eslint', 'defect.js'], ['typescript', 'eslint', 'defect.ts'], ['python', 'ruff', 'defect.py'],
  ] as const) {
    const config = { cwd: 'fixtures', native_config: `fixtures/${language === 'python' ? 'ruff.toml' : 'eslint.config.mjs'}`,
      source_paths: [`fixtures/${filename}`], exclusions: [], timeout_ms: 30000, terminate_grace_ms: 100,
      ...(language === 'python' ? { ruff_binary: join(resolve(tools), 'venv/bin/ruff') }
        : { node_binary: process.execPath, eslint_module: 'node_modules/eslint' }),
      ...(language === 'typescript' ? { tsconfig: 'fixtures/tsconfig.json',
        typescript_eslint_module: 'node_modules/typescript-eslint', typescript_module: 'node_modules/typescript' } : {}),
    };
    const before = readFileSync(join(root, 'fixtures', filename));
    const execution = compileActionExecution({ action: `code-quality.${language}.${suffix}`, contract_version: 1, config, inputs: {} }, workflows.operations, 'node');
    const result = await invoke(execution);
    assert.equal(result.result.outcome, 'findings');
    assert.equal(result.result.values.coverage_complete, true);
    const metadata = JSON.parse(readFileSync(
      join(root, '.saivage/work/quality', result.invocationId, 'metadata.json'), 'utf8'));
    const pins = {
      javascript: { eslint: '10.17.0' },
      typescript: { eslint: '10.17.0', typescript_eslint: '8.76.0', typescript: '6.0.3' },
      python: { ruff: '0.17.8' },
    }[language];
    assert.deepEqual(metadata.expected_tool_pins, pins);
    assert.deepEqual(metadata.observed_tool_versions, {
      ...pins, helper_node: process.version, ...(language === 'typescript' ? { parser: '8.76.0' } : {}),
    });
    assert.equal(result.completedOutput?.descriptor.source, 'returned-text');
    assert.match(result.completedOutput!.content, /not product acceptance/i);
    assert(result.completedOutput!.processId);
    assert.deepEqual(readFileSync(join(root, 'fixtures', filename)), before);
    const rows = readCardExecutions(root, 'project');
    const finish = rows.at(-1)!;
    assert.equal(finish.kind, 'invocation_finished');
    if (finish.kind !== 'invocation_finished') throw new Error('Expected finish.');
    assert.equal(finish.files.filter((file) => file.kind === 'artifact').length, 5);
    assert.deepEqual(finish.absent_artifacts, []);
    assert.equal(finish.output?.source, 'returned-text');
    const toolName = `code_quality_${language}_${suffix}` as QualityToolName;
    const toolConfig = structuredClone(TEST_SAIVAGE_CONFIG);
    toolConfig.agents[toolConfig.analyst_agent]!.capabilities.grants.push({ tools: [toolName] });
    toolConfig.agents[toolConfig.analyst_agent]!.quality_tools = qualityToolBindingsSchema.parse({ format_version: 1, [toolName]: config });
    const otherAgent = Object.values(toolConfig.agents).find((agent) => agent.session === 'card')!;
    otherAgent.capabilities.grants.push({ tools: [toolName] });
    otherAgent.quality_tools = qualityToolBindingsSchema.parse({ format_version: 1,
      [toolName]: { ...config, source_paths: ['never-select-this-other-agent-scope'] } });
    const toolWorkflows = compileProjectWorkflows(toolConfig, { defaultPromptRoot: typedPromptRoot });
    // Unused mutation/control services deliberately have no implementation. This
    // actual selected surface must use only Analyst policy and the finite owner.
    const context = { projectRoot: root, store: new CardService(root, toolWorkflows),
      configAuthority: { path: selectedConfigPath },
      processRunner: runner, processScope: registry.rootScope, qualityProcessParentScope: registry.rootScope, sessionId: 'quality-native-smoke',
      runtime: {},
    } as unknown as Omit<ToolContext, 'actor' | 'surface' | 'policyAgentName' | 'analystMutations'>;
    const surface = createAnalystOperationSurface({ workflows: toolWorkflows,
      author: { kind: 'external-agent', principal: 'quality-native-smoke' }, allowedTools: [toolName], context,
      submitNotification: async () => { throw new Error('Unexpected notification'); },
      cancelCard: async () => { throw new Error('Unexpected cancellation'); }, currentProcessPosition: () => null,
    });
    assert.deepEqual([...surface.tools.keys()], [toolName]);
    const toolSettlement = await invokeTool(surface, toolName, {}, { kind: 'external',
      invocationId: randomUUID(), principal: 'quality-native-smoke', signal: new AbortController().signal });
    assert.equal(toolSettlement.kind, 'executed');
    if (toolSettlement.kind !== 'executed') throw new Error('Quality tool was not executed.');
    const projected = settleToolActionOutcome(toolSettlement.execution.providerOutcome).providerResult;
    assert.equal(projected.success, true, JSON.stringify(projected));
    const toolResult = projected.data as import('../../src/contracts/quality-tools.js').QualityToolResult;
    assert.equal(toolResult.operation, execution.operation.id);
    assert.equal(toolResult.outcome, result.result.outcome);
    assert.deepEqual(toolResult.values, result.result.values);
    assert.equal(toolResult.artifacts.length, 5);
    assert(toolResult.artifacts.every((artifact) => artifact.path.startsWith('work:///quality/')));
    assert.equal(readCardExecutions(root, 'project').length, rows.length, 'global tool must not append card execution history');
    assert.deepEqual(readFileSync(join(root, 'fixtures', filename)), before);
  }
  const excludeClean = 'fixtures/exclude-clean.toml';
  writeFileSync(join(root, excludeClean), 'exclude = ["clean.py"]\n[lint]\nselect = ["F"]\n');
  const clean = realpathSync(join(root, 'fixtures/clean.py'));
  const failure = 'parse-or-execution-failed';
  for (const { nativeConfig, extra, rule } of [
    { nativeConfig: 'fixtures/bad-ruff.toml', extra: null, rule: null },
    { nativeConfig: excludeClean, extra: null, rule: null },
    { nativeConfig: excludeClean, extra: 'fixtures/defect.py', rule: 'F821' },
    { nativeConfig: excludeClean, extra: 'fixtures/parse.py', rule: 'invalid-syntax' },
  ]) {
    const execution = compileActionExecution({
      action: 'code-quality.python.ruff', contract_version: 1, inputs: {},
      config: {
        cwd: 'fixtures', native_config: nativeConfig, exclusions: [],
        source_paths: extra ? ['fixtures/clean.py', extra] : ['fixtures/clean.py'],
        ruff_binary: join(resolve(tools), 'venv/bin/ruff'), timeout_ms: 30000, terminate_grace_ms: 100,
      },
    }, workflows.operations, 'node');
    const { invocationId, result } = await invoke(execution);
    assert.equal(result.outcome, 'analysis_failed');
    assert.equal(result.values.coverage_complete, false);
    assert.equal(result.values.analyzed_files, rule === 'F821' ? 1 : 0);
    const artifact = (name: string) =>
      JSON.parse(readFileSync(join(root, '.saivage/work/quality', invocationId, name), 'utf8'));
    const metadata = artifact('metadata.json');
    const observations = artifact('native.json').complete_helper_result;
    const badConfig = nativeConfig !== excludeClean;
    const selected = extra ? realpathSync(join(root, extra)) : null;
    assert.equal(metadata.invocation, invocationId);
    assert.equal(metadata.outcome, 'analysis_failed');
    assert.equal(metadata.coverage_complete, false);
    assert.deepEqual(metadata.skipped, []);
    assert.match(metadata.diagnostic, /\S/);
    assert.deepEqual(metadata.coverage, [
      { file: clean, status: badConfig ? failure : 'ignored', detail: null },
      ...(selected ? [{ file: selected, status: rule === 'F821' ? 'analyzed' : failure, detail: null }] : []),
    ]);
    assert.equal(observations.length, badConfig ? 2 : 3);
    assert.deepEqual(observations[0].args, ['--version']);
    assert.equal(observations[0].stdout.trim(), 'ruff 0.17.8');
    const selection = observations[1];
    assert(selection.args.includes('--show-files'));
    if (badConfig) {
      assert.match(metadata.diagnostic, /Native file selection failed/);
      assert.notEqual(selection.exit_code, 0);
      assert.match(selection.stderr, /\S/);
      assert.equal(result.values.finding_count, 0);
      continue;
    }
    assert.equal(selection.exit_code, 0);
    assert.deepEqual(selection.stdout.split(/\r?\n/u).filter(Boolean), selected ? [selected] : []);
    const check = observations[2];
    assert(check.args.includes('--output-format'));
    assert.equal(check.exit_code, selected ? 1 : 0);
    const diagnostics = JSON.parse(check.stdout);
    assert.equal(result.values.finding_count, diagnostics.length);
    if (!selected) {
      assert.deepEqual(diagnostics, []);
      continue;
    }
    assert(diagnostics.some((item: { filename: string; code: string }) =>
      item.filename === selected && item.code === rule));
    const findings = artifact('findings.json');
    assert.equal(findings.length, diagnostics.length);
    assert(findings.some((item: { file: string; rule: string }) =>
      item.file === selected && item.rule === rule));
  }
  writeFileSync(join(root, 'fixtures/unsupported.txt'), 'This is not JavaScript.');
  const compileJavaScript = (scope: { source_paths: string[]; exclusions: string[]; native_config?: string }) =>
    compileActionExecution({ action: 'code-quality.javascript.eslint', contract_version: 1,
      inputs: {}, config: { cwd: 'fixtures', native_config: 'fixtures/eslint.config.mjs',
        node_binary: process.execPath, eslint_module: 'node_modules/eslint', timeout_ms: 30000, terminate_grace_ms: 100,
        ...scope,
      },
    }, workflows.operations, 'node');
  for (const selection of [
    { source_paths: ['fixtures/missing.js'], exclusions: [], expected: 'analysis_failed' },
    { source_paths: ['fixtures/unsupported.txt'], exclusions: [], expected: 'analysis_failed' },
    { source_paths: ['fixtures/clean.js'], exclusions: ['fixtures/clean.js'], expected: 'analysis_failed' },
    { source_paths: ['fixtures/clean.js', 'fixtures/defect.js'], exclusions: ['fixtures/defect.js'],
      expected: 'clean', selected: 'fixtures/defect.js', reason: 'excluded' },
    { source_paths: ['fixtures/clean.js', 'fixtures/selected.yaml'], exclusions: [],
      expected: 'analysis_failed', selected: 'fixtures/selected.yaml', reason: 'unsupported' },
  ]) {
    const execution = compileJavaScript({ source_paths: selection.source_paths, exclusions: selection.exclusions });
    const selected = await invoke(execution, selection.selected ? join(root, selection.selected) : selectedConfigPath);
    assert.equal(selected.result.outcome, selection.expected);
    assert.equal(selected.result.values.coverage_complete, selection.expected === 'clean');
    if (selection.reason) {
      assert.equal(selected.result.values.analyzed_files, 1);
      assert.equal(selected.result.values.finding_count, 0);
      const path = join(root, '.saivage/work/quality', selected.invocationId, 'metadata.json');
      const metadata = JSON.parse(readFileSync(path, 'utf8'));
      assert.deepEqual(metadata.skipped, [{ path: selection.selected, reason: selection.reason }]);
      assert.deepEqual(metadata.input_hashes.map((input: { path: string }) => input.path), ['fixtures/eslint.config.mjs']);
    }
  }
  for (const scope of [
    { source_paths: ['fixtures/source-alias.js'], exclusions: [] },
    { source_paths: ['fixtures/clean.js'], exclusions: [], native_config: 'fixtures/native-alias.mjs' },
  ]) {
    const before = readCardExecutions(root, 'project').length;
    await assert.rejects(invoke(compileJavaScript(scope)), /unavailable for raw content/);
    const rows = readCardExecutions(root, 'project').slice(before);
    assert.deepEqual(rows.map((row) => row.kind), ['invocation_started', 'invocation_finished']);
    const finish = rows[1];
    assert(finish?.kind === 'invocation_finished');
    assert.equal(finish.process, null);
    assert.deepEqual(finish.files, []);
  }
  console.log('Three compiled quality actions and external tools plus missing/unsupported/excluded scope cases passed actual native execution.');
} finally {
  if (!fatal) {
    await runner.terminateScopeTree({ rootScope: registry.rootScope, categories: ['runtime_card'], reason: 'quality smoke cleanup', graceMs: 100 });
    rmSync(root, { recursive: true, force: true });
  }
}
