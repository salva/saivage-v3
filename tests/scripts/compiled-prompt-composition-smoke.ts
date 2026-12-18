#!/usr/bin/env node
import { agentExecution } from '../helpers/workflow-execution.js';
import type { CompiledNodeContract } from '../../src/runtime/card-process/card-process-config.js';
//
// Compiled per-template prompt-composition smoke.
//
// Compile this smoke alongside production modules, then execute the emitted
// JavaScript with exactly `--source-root <repository>`. Module and packaged
// prompt roots derive from the emitted smoke location; source-root supplies
// the reference prompt bytes and source composition.
//
// Per registered template, the compiled registry's module-relative prompt root
// must resolve inside its own packaged tree under
// dist/src/config/system-templates/<name>/prompts/, that tree must equal the
// source tree file-for-file and byte-for-byte, and compiling the template's
// behavior must resolve no artifact outside its own root.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.argv.length !== 4 || process.argv[2] !== '--source-root' || process.argv[3]!.length === 0) throw new Error('Usage: compiled-prompt-composition-smoke.js --source-root <path>');
const repositoryRoot = resolve(process.argv[3]!);
const distRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const walk = (root: string, current: string = root): string[] => readdirSync(current, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? walk(root, join(current, entry.name)) : [join(current, entry.name).slice(root.length + 1)]).sort();

const { effectiveSaivageConfigSchema } = await import('../../src/schemas/saivage-config.js');
const { DEFAULT_SAIVAGE_CONFIG, SYSTEM_TEMPLATES, resolveSystemTemplate } = await import('../../src/config/system-templates/registry.js');
const { compileProjectWorkflows, bindRuntimeWorkflows, describeNodeResultContract } = await import('../../src/runtime/card-process/card-process-config.js');
const { ProviderRegistry } = await import('../../src/agents/provider.js');
const { ModelRouter } = await import('../../src/agents/model-router.js');
const { createRuntimeApplication } = await import('../../src/application/runtime-composition.js');
const { NO_FRESHNESS_EFFECTS } = await import('../../src/contracts/index.js');
const { CardService } = await import('../../src/cards/card-service.js');
const { createResolvedConfigAuthority } = await import('../../src/config/index.js');
const { createEventLog } = await import('../../src/observability/index.js');
const { ManagedProcessGroupRegistry } = await import('../../src/runtime/managed-process-group-registry.js');
const { ProcessRunner } = await import('../../src/runtime/process-runner.js');
const { renderCompiledPrompt } = await import('../../src/utils/prompt-api.js');
const { formatVocabularySnippet } = await import('../../src/tools/prompt-api.js');
const { createApplicationFatalPort } = await import('../../src/contracts/index.js');
const { globalAgentSessionId } = await import('../../src/schemas/conversation-session-id.js');

function requireValue<T>(value: T | undefined, message: string): T {
  if (value === undefined) throw new Error(message);
  return value;
}

function captureComposition(name: string, value: unknown): void {
  const root = process.env.SAIVAGE_TEST_COMPOSITION_EVIDENCE;
  if (!root) return;
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, `${name}.json`), JSON.stringify(value, null, 2));
}

const WORKFLOW_ROLES = ['planner', 'executor', 'reviewer'] as const;
const LEAN_ROLES = [...WORKFLOW_ROLES, 'manager', 'design-reviewer'] as const;
const SHIPPED_ROLES = [...WORKFLOW_ROLES, 'analyst', 'oversight'] as const;
type ShippedRole = typeof SHIPPED_ROLES[number];
type Role = ShippedRole | typeof LEAN_ROLES[number];

const METHOD_SECTION: Record<ShippedRole, string> = {
  planner: 'Admission and runtime rules:',
  executor: 'Work and evidence:',
  reviewer: 'Review method and completion:',
  analyst: 'File work within Analyst authority:',
  oversight: 'Evidence assessment:',
};

function roleMethodBlock(promptRoot: string, role: ShippedRole): string {
  const host = readFileSync(join(promptRoot, 'agents', '_shared', `${role}.md`), 'utf8');
  // Native capability text can occupy the method section; compare its real
  // fragment bytes, not the unexpanded include spelling, with compiler output.
  const text = host.replace(/{{>(native-source|native-global)}}/g, (_match, fragment: string) =>
    readFileSync(join(promptRoot, 'fragments', '_shared', `${fragment}.md`), 'utf8'));
  const start = text.indexOf(`${METHOD_SECTION[role]}\n`);
  if (start < 0) throw new Error(`Missing ${role} method section.`);
  const end = text.indexOf('\n\n', start);
  return text.slice(start, end < 0 ? text.length : end);
}

function assertGuidanceComposition(text: string, promptRoot: string, role: Role, context: string, lean = false): void {
  const method = lean
    ? readFileSync(join(promptRoot, 'agents', '_shared', `${role}.md`), 'utf8').split('\n\n')[0]
    : roleMethodBlock(promptRoot, role as ShippedRole);
  if (!method || text.split(method).length - 1 !== 1) throw new Error(`Selected role method is not rendered exactly once for ${context}.`);
  if (text.includes('{{')) throw new Error(`Unresolved role template syntax for ${context}.`);
  const fragmentRoot = join(promptRoot, 'fragments', '_shared');
  const common = readFileSync(join(fragmentRoot, 'project-guidance-common.md'), 'utf8');
  const matching = readFileSync(join(fragmentRoot, `project-guidance-${role}.md`), 'utf8');
  const override = readFileSync(join(fragmentRoot, 'operator-policy-overrides.md'), 'utf8');
  if (text.split(common).length - 1 !== 1) throw new Error(`Common project guidance is not rendered exactly once for ${context}.`);
  if (text.split(matching).length - 1 !== 1) throw new Error(`Matching project guidance is not rendered exactly once for ${context}.`);
  if (text.split(override).length - 1 !== 1 || !override.includes('lifecycle admission or authentication') || /dependency admission/i.test(override)) {
    throw new Error(`Current operator override boundaries are not composed exactly once for ${context}.`);
  }
  if (role === 'planner' && /depends_on|declared (?:card )?dependencies|dependency admission/i.test(text)) {
    throw new Error(`Planner composition retains obsolete dependency admission for ${context}.`);
  }
  for (const otherRole of lean ? [...LEAN_ROLES, 'analyst', 'oversight'] : SHIPPED_ROLES) {
    if (otherRole === role) continue;
    const other = readFileSync(join(fragmentRoot, `project-guidance-${otherRole}.md`), 'utf8');
    if (text.includes(other)) throw new Error(`Other-role project guidance '${otherRole}' is rendered for ${context}.`);
  }
}

for (const template of SYSTEM_TEMPLATES) {
  for (const agent of Object.values(templateConfig(template).agents)) {
    if (agent.capabilities.grants.some((grant) => grant.tools.some((name) => name.startsWith('code_quality_'))) || agent.quality_tools)
      throw new Error(`Template '${template.name}' must not grant optional quality analysis by default.`);
  }
  const packagedRoot = join(distRoot, 'src', 'config', 'system-templates', template.name, 'prompts');
  if (resolve(template.promptRoot) !== resolve(packagedRoot)) {
    throw new Error(`Template '${template.name}' must resolve its prompt root at its own packaged tree: ${template.promptRoot}`);
  }
  if (!existsSync(packagedRoot) || !statSync(packagedRoot).isDirectory()) {
    throw new Error(`Compiled prompt smoke requires the packaged prompt tree for '${template.name}' at ${packagedRoot}`);
  }
  const sourceRoot = join(repositoryRoot, 'src', 'config', 'system-templates', template.name, 'prompts');
  const packagedFiles = walk(packagedRoot);
  if (JSON.stringify(packagedFiles) !== JSON.stringify(walk(sourceRoot))) throw new Error(`Packaged prompt tree for '${template.name}' must equal its source tree file-for-file.`);
  for (const file of packagedFiles) {
    if (readFileSync(join(packagedRoot, file), 'utf8') !== readFileSync(join(sourceRoot, file), 'utf8')) throw new Error(`Packaged prompt artifact differs from source for '${template.name}': ${file}`);
  }
}

const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-compiled-prompt-composition-'));
const observeInside = (templateName: string, packagedRoot: string) => (artifact: { path: string }) => {
  const packaged = resolve(packagedRoot);
  const artifactPath = resolve(artifact.path);
  if (artifactPath !== packaged && !artifactPath.startsWith(`${packaged}${process.platform === 'win32' ? '\\' : '/'}`)) {
    throw new Error(`Template '${templateName}' resolved an artifact outside its own packaged root: ${artifact.path}`);
  }
};
let application: ReturnType<typeof createRuntimeApplication> | undefined;

try {
  const classic = resolveSystemTemplate('classic');
  const classicTyped = resolveSystemTemplate('classic-typed');
  const baseConfig = effectiveSaivageConfigSchema.parse({
    ...structuredClone(DEFAULT_SAIVAGE_CONFIG),
    models: {
      ...structuredClone(DEFAULT_SAIVAGE_CONFIG.models),
      routes: Object.fromEntries(Object.keys(DEFAULT_SAIVAGE_CONFIG.models.routes).map((name) => [name, { candidates: ['test-model'], temperature: 0, max_tokens: 200 }])),
    },
    providers: {
      test: {
        models: ['test-model'],
        capabilities: {
          transportProtocol: 'openai-responses',
          imageInput: true,
          toolsMode: 'native',
          exclusiveToolChoiceSupport: 'native',
          contextWindowTokens: 100_000,
          maxOutputTokens: 10_000,
        },
      },
    },
    compaction: {
      ...structuredClone(DEFAULT_SAIVAGE_CONFIG.compaction),
      enabled: true,
      context_utilization_fraction: 0.8,
      summarizer_candidate: { provider: 'test', account: null, model: 'test-model' },
    },
  });
  const { agents: _defaultAgents, card_types: _defaultCardTypes, ...globals } = baseConfig;
  const configFor = (template: typeof classic) => effectiveSaivageConfigSchema.parse({
    ...structuredClone(globals),
    agents: structuredClone(template.config.agents),
    card_types: structuredClone(template.config.card_types),
  });
  const classicTestConfig = configFor(classic);
  const typedTestConfig = configFor(classicTyped);
  const classicWorkflows = compileProjectWorkflows(classicTestConfig, { defaultPromptRoot: classic.promptRoot, projectRoot, artifactObserver: observeInside('classic', classic.promptRoot) });
  const typedWorkflows = compileProjectWorkflows(typedTestConfig, { defaultPromptRoot: classicTyped.promptRoot, projectRoot, artifactObserver: observeInside('classic-typed', classicTyped.promptRoot) });
  const classicSourceRoot = join(repositoryRoot, 'src', 'config', 'system-templates', 'classic', 'prompts');
  const typedSourceRoot = join(repositoryRoot, 'src', 'config', 'system-templates', 'classic-typed', 'prompts');
  const classicSourceWorkflows = compileProjectWorkflows(classicTestConfig, { defaultPromptRoot: classicSourceRoot, projectRoot, artifactObserver: observeInside('classic source', classicSourceRoot) });
  const typedSourceWorkflows = compileProjectWorkflows(typedTestConfig, { defaultPromptRoot: typedSourceRoot, projectRoot, artifactObserver: observeInside('classic-typed source', typedSourceRoot) });
  const derivedDefaultWorkflows = compileProjectWorkflows(structuredClone(DEFAULT_SAIVAGE_CONFIG), { projectRoot, artifactObserver: observeInside('classic-typed', classicTyped.promptRoot) });
  const renderAgentPrompts = (workflows: ReturnType<typeof compileProjectWorkflows>) => [...workflows.cardTypes].flatMap(([cardType, workflow]) => [...workflow.states.values()].filter((state) => state.kind === 'node').map((state) => state.kind === 'node' ? renderCompiledPrompt({ kind: 'workflow-agent', cardType }, agentExecution(state).agent.name, agentExecution(state).selectedAgentPrompt.compiled, { contractDescription: 'contract' }) : ''));
  if (JSON.stringify(renderAgentPrompts(typedWorkflows)) !== JSON.stringify(renderAgentPrompts(derivedDefaultWorkflows))) throw new Error('Derived default rendered prompt baseline changed.');
  const analystText = renderCompiledPrompt({ kind: 'global-agent' }, typedWorkflows.analyst.name, typedWorkflows.analystPrompt.compiled, { vocabularySnippet: 'vocabulary' }).text;
  if (analystText.includes('{{')) throw new Error('Unresolved Analyst template syntax.');
  const oversightText = renderCompiledPrompt({ kind: 'global-agent' }, typedWorkflows.oversight.name, typedWorkflows.oversightPrompt.compiled, { vocabularySnippet: 'vocabulary' }).text;
  if (oversightText.includes('{{')) throw new Error('Unresolved Oversight template syntax.');
  for (const [cardType, workflow] of typedWorkflows.cardTypes) for (const prompt of workflow.processPrompts.values()) {
    if (prompt.text.includes('{{')) throw new Error(`Unresolved process template syntax for ${cardType}/${prompt.reference}`);
    if ((prompt.reference === 'execute' || prompt.reference === 'plan') && !prompt.text.includes(cardType)) throw new Error(`Missing eager cardType rendering for ${cardType}/${prompt.reference}`);
  }
  for (const [cardType, workflow] of typedWorkflows.cardTypes) for (const state of workflow.states.values()) if (state.kind === 'node') {
    const text = renderCompiledPrompt({ kind: 'workflow-agent', cardType }, agentExecution(state).agent.name, agentExecution(state).selectedAgentPrompt.compiled, { contractDescription: 'contract' }).text;
    if (text.includes('{{')) throw new Error(`Unresolved agent template syntax for ${cardType}/${agentExecution(state).agent.name}`);
  }
  const assertRoleComposition = (
    templateName: string,
    packagedRoot: string,
    sourceRoot: string,
    packaged: ReturnType<typeof compileProjectWorkflows>,
    source: ReturnType<typeof compileProjectWorkflows>,
  ) => {
    const lean = templateName === 'lean';
    const workflowRoles = lean ? LEAN_ROLES : WORKFLOW_ROLES;
    const composedWorkflowRoles = new Set<Role>();
    for (const [cardType, packagedProcess] of packaged.cardTypes) {
      const sourceProcess = requireValue(source.cardTypes.get(cardType), `Missing source ${templateName}/${cardType} workflow.`);
      const renders = (workflow: typeof sourceProcess) =>
        [...workflow.processPrompts].map(([id, { text, show_once }]) => ({ id, text, show_once }));
      if (JSON.stringify(renders(packagedProcess)) !== JSON.stringify(renders(sourceProcess)))
        throw new Error(`Source/package process rendering differs for ${templateName}/${cardType}.`);
      if (lean) {
        const processes = renders(packagedProcess);
        if (processes.some(({ text }) => !text.trim() || text.includes('{{')))
          throw new Error(`Incomplete Lean process composition for ${cardType}.`);
        captureComposition(`compiled-lean-${cardType}-processes`, processes);
      }
      for (const [stateId, packagedState] of packagedProcess.states) {
         if (packagedState.kind !== 'node' || packagedState.execution.kind !== 'agent') continue;
        const sourceState = requireValue(sourceProcess.states.get(stateId), `Missing source ${templateName}/${cardType}/${stateId}.`);
        if (sourceState.kind !== 'node') throw new Error(`Source ${templateName}/${cardType}/${stateId} is not a node.`);
        const packagedContract = describeNodeResultContract(packagedProcess, stateId);
        const sourceContract = describeNodeResultContract(sourceProcess, stateId);
        const packagedInstruction = renderCompiledPrompt({ kind: 'workflow-agent', cardType }, agentExecution(packagedState).agent.name, agentExecution(packagedState).selectedAgentPrompt.compiled, { contractDescription: packagedContract });
        const sourceInstruction = renderCompiledPrompt({ kind: 'workflow-agent', cardType }, agentExecution(sourceState).agent.name, agentExecution(sourceState).selectedAgentPrompt.compiled, { contractDescription: sourceContract });
        if (agentExecution(packagedState).agent.name !== agentExecution(sourceState).agent.name || agentExecution(packagedState).selectedAgentPrompt.reference !== agentExecution(sourceState).selectedAgentPrompt.reference || packagedContract !== sourceContract || JSON.stringify(packagedInstruction) !== JSON.stringify(sourceInstruction)) throw new Error(`Source/package role composition differs for ${templateName}/${cardType}/${stateId}.`);
         if (packagedInstruction.text.split(packagedContract).length - 1 !== 1) throw new Error(`Generated role contract is not rendered exactly once for ${templateName}/${cardType}/${stateId}.`);
         if (JSON.stringify(agentExecution(packagedState).agent.tools) !== JSON.stringify(agentExecution(sourceState).agent.tools)) throw new Error(`Source/package selected tools differ for ${templateName}/${cardType}/${stateId}.`);
         const nodeText = requireValue(packagedProcess.processPrompts.get(agentExecution(packagedState).prompt.promptId), `Missing ${templateName}/${cardType}/${stateId} process prompt.`).text;
         if (nodeText.includes('{{')) throw new Error(`Unresolved node syntax for ${templateName}/${cardType}/${stateId}.`);
          const correction = requireValue(packagedProcess.processPrompts.get(agentExecution(packagedState).correctionPrompt.promptId), `Missing ${templateName}/${cardType}/${stateId} correction prompt.`);
          const recordInputs = (node: CompiledNodeContract) => ({
            initializers: node.initializeRecords.map(({ name, initialization }) =>
              renderCompiledPrompt({ kind: 'record-initializer', cardType }, name, initialization!.compiled, {
                cardType, cardId: cardType === 'project' ? 'project' : 'card-a', cardTitle: 'Synthetic', nodeId: node.nodeId, recordName: name,
              }).text),
            observations: node.recordPrompts.map(input => ({
              record: input.record, selection: input.selection, presence: input.presence,
              text: renderCompiledPrompt({ kind: 'record-context', cardType }, input.prompt.promptId, input.artifact.compiled, {
                cardType, recordSelection: 'synthetic-selection', recordContent: 'synthetic-content', recordDataOrWrite: 'synthetic-data',
              }).text,
            })),
          });
          const feeds = lean ? recordInputs(packagedState) : undefined;
          if (lean && (JSON.stringify(feeds) !== JSON.stringify(recordInputs(sourceState)) || correction.reference !== 'correct-result'))
            throw new Error(`Unexpected Lean feed or correction selection for ${cardType}/${stateId}.`);
          captureComposition(`compiled-${templateName}-${cardType}-${stateId.replace(':', '-')}`, {
            template: templateName, cardType, stateId,
            roleSelection: agentExecution(packagedState).selectedAgentPrompt,
            nodeSelection: packagedProcess.processPrompts.get(agentExecution(packagedState).prompt.promptId),
            correctionSelection: correction,
            roleText: packagedInstruction.text, contract: packagedContract, nodeText, correctionText: correction.text,
            tools: agentExecution(packagedState).agent.tools,
            feeds,
          });
        const role = workflowRoles.find((candidate) => candidate === agentExecution(packagedState).selectedAgentPrompt.reference);
        if (lean && role !== agentExecution(packagedState).agent.name) throw new Error(`Wrong Lean role at ${cardType}/${stateId}.`);
        if (role) {
          composedWorkflowRoles.add(role);
          assertGuidanceComposition(packagedInstruction.text, packagedRoot, role, `${templateName} packaged ${cardType}/${stateId}`, lean);
          assertGuidanceComposition(sourceInstruction.text, sourceRoot, role, `${templateName} source ${cardType}/${stateId}`, lean);
          if (role === 'executor') {
            const workspaceDirection = packagedInstruction.text.split('\n').find((line) =>
              (lean || line.startsWith('- ')) && line.includes('disposable command work'));
            if (workspaceDirection === undefined || !/\bpublic\//.test(workspaceDirection) || !/\$SAIVAGE_CARD_PUBLIC_ROOT\b/.test(workspaceDirection) || workspaceDirection.includes('SAIVAGE_CARD_SHELL_ROOT')) {
              throw new Error(`Executor workspace direction must name public/ and $SAIVAGE_CARD_PUBLIC_ROOT together without the legacy locator for ${templateName}/${cardType}/${stateId}.`);
            }
          }
        }
      }
    }
    if (workflowRoles.some((role) => !composedWorkflowRoles.has(role))) throw new Error(`Not all shipped workflow roles were composed for ${templateName}.`);

    if (packaged.analyst.name !== source.analyst.name || packaged.analystPrompt.reference !== 'analyst' || source.analystPrompt.reference !== 'analyst') throw new Error(`Analyst source selection differs for ${templateName}.`);
    const vocabularySnippet = formatVocabularySnippet(packaged.cardTypeVocabulary);
    const packagedAnalyst = renderCompiledPrompt({ kind: 'global-agent' }, packaged.analyst.name, packaged.analystPrompt.compiled, { vocabularySnippet });
    const sourceAnalyst = renderCompiledPrompt({ kind: 'global-agent' }, source.analyst.name, source.analystPrompt.compiled, { vocabularySnippet: formatVocabularySnippet(source.cardTypeVocabulary) });
    if (JSON.stringify(packagedAnalyst) !== JSON.stringify(sourceAnalyst)) throw new Error(`Source/package Analyst composition differs for ${templateName}.`);
    assertGuidanceComposition(packagedAnalyst.text, packagedRoot, 'analyst', `${templateName} packaged Analyst`, lean);
    assertGuidanceComposition(sourceAnalyst.text, sourceRoot, 'analyst', `${templateName} source Analyst`, lean);
    if (packaged.oversight.name !== source.oversight.name || packaged.oversightPrompt.reference !== 'oversight' || source.oversightPrompt.reference !== 'oversight') throw new Error(`Oversight source selection differs for ${templateName}.`);
    const packagedOversight = renderCompiledPrompt({ kind: 'global-agent' }, packaged.oversight.name, packaged.oversightPrompt.compiled, { vocabularySnippet });
    const sourceOversight = renderCompiledPrompt({ kind: 'global-agent' }, source.oversight.name, source.oversightPrompt.compiled, { vocabularySnippet: formatVocabularySnippet(source.cardTypeVocabulary) });
    if (JSON.stringify(packagedOversight) !== JSON.stringify(sourceOversight)) throw new Error(`Source/package Oversight composition differs for ${templateName}.`);
    assertGuidanceComposition(packagedOversight.text, packagedRoot, 'oversight', `${templateName} packaged Oversight`, lean);
    assertGuidanceComposition(sourceOversight.text, sourceRoot, 'oversight', `${templateName} source Oversight`, lean);
    for (const role of ['analyst', 'oversight'] as const) {
      if (JSON.stringify(packaged[role].tools) !== JSON.stringify(source[role].tools))
        throw new Error(`Source/package ${role} tools differ for ${templateName}.`);
    }
    captureComposition(`compiled-${templateName}-globals`, { analyst: { roleText: packagedAnalyst.text, tools: packaged.analyst.tools }, oversight: { roleText: packagedOversight.text, tools: packaged.oversight.tools } });
  };
  assertRoleComposition('classic', classic.promptRoot, classicSourceRoot, classicWorkflows, classicSourceWorkflows);
  assertRoleComposition('classic-typed', classicTyped.promptRoot, typedSourceRoot, typedWorkflows, typedSourceWorkflows);
  const paad = resolveSystemTemplate('paad-typed');
  const paadConfig = configFor(paad);
  const paadSourceRoot = join(repositoryRoot, 'src', 'config', 'system-templates', paad.name, 'prompts');
  const paadWorkflows = compileProjectWorkflows(paadConfig, { defaultPromptRoot: paad.promptRoot, projectRoot, artifactObserver: observeInside(paad.name, paad.promptRoot) });
  const paadSourceWorkflows = compileProjectWorkflows(paadConfig, { defaultPromptRoot: paadSourceRoot, projectRoot, artifactObserver: observeInside('paad source', paadSourceRoot) });
  assertRoleComposition(paad.name, paad.promptRoot, paadSourceRoot, paadWorkflows, paadSourceWorkflows);
  const newloop = resolveSystemTemplate('newloop');
  const newloopConfig = configFor(newloop);
  const newloopSourceRoot = join(repositoryRoot, 'src', 'config', 'system-templates', newloop.name, 'prompts');
  const newloopWorkflows = compileProjectWorkflows(newloopConfig, { defaultPromptRoot: newloop.promptRoot, projectRoot, artifactObserver: observeInside(newloop.name, newloop.promptRoot) });
  const newloopSourceWorkflows = compileProjectWorkflows(newloopConfig, { defaultPromptRoot: newloopSourceRoot, projectRoot, artifactObserver: observeInside('newloop source', newloopSourceRoot) });
  assertRoleComposition(newloop.name, newloop.promptRoot, newloopSourceRoot, newloopWorkflows, newloopSourceWorkflows);
  const newloop2 = resolveSystemTemplate('newloop2');
  const newloop2Config = configFor(newloop2);
  const newloop2SourceRoot = join(repositoryRoot, 'src', 'config', 'system-templates', newloop2.name, 'prompts');
  const newloop2Workflows = compileProjectWorkflows(newloop2Config, { defaultPromptRoot: newloop2.promptRoot, projectRoot, artifactObserver: observeInside(newloop2.name, newloop2.promptRoot) });
  const newloop2SourceWorkflows = compileProjectWorkflows(newloop2Config, { defaultPromptRoot: newloop2SourceRoot, projectRoot, artifactObserver: observeInside('newloop2 source', newloop2SourceRoot) });
  assertRoleComposition(newloop2.name, newloop2.promptRoot, newloop2SourceRoot, newloop2Workflows, newloop2SourceWorkflows);
  const lean = resolveSystemTemplate('lean');
  const leanConfig = effectiveSaivageConfigSchema.parse(lean.config);
  const leanSourceRoot = join(repositoryRoot, 'src', 'config', 'system-templates', lean.name, 'prompts');
  const compileLean = (root: string) => compileProjectWorkflows(leanConfig, {
    defaultPromptRoot: root, projectRoot, artifactObserver: observeInside(lean.name, root),
  });
  assertRoleComposition(lean.name, lean.promptRoot, leanSourceRoot, compileLean(lean.promptRoot), compileLean(leanSourceRoot));
  const native = resolveSystemTemplate('classic-git');
  const nativeConfig = effectiveSaivageConfigSchema.parse({ ...templateConfig(native),
    models: structuredClone(baseConfig.models), providers: structuredClone(baseConfig.providers),
    compaction: structuredClone(baseConfig.compaction) });
  const nativeSourceRoot = join(repositoryRoot, 'src', 'config', 'system-templates', native.name, 'prompts');
  const nativeWorkflows = compileProjectWorkflows(nativeConfig, { defaultPromptRoot: native.promptRoot, projectRoot, artifactObserver: observeInside(native.name, native.promptRoot) });
  const nativeSourceWorkflows = compileProjectWorkflows(nativeConfig, { defaultPromptRoot: nativeSourceRoot, projectRoot, artifactObserver: observeInside('native source', nativeSourceRoot) });
  assertRoleComposition(native.name, native.promptRoot, nativeSourceRoot, nativeWorkflows, nativeSourceWorkflows);
  for (const [template, config] of [[classic, classicTestConfig], [classicTyped, typedTestConfig], [paad, paadConfig], [newloop, newloopConfig]] as const) {
    const custom = structuredClone(config);
    custom.agents['evidence-reader'] = { ...custom.agents.reviewer!, capabilities: {format_version:3,grants:custom.agents.reviewer!.capabilities.grants.map((grant)=>({...grant,tools:grant.tools.filter((name)=>['read','write'].includes(name))})).filter((grant)=>grant.tools.length>0)}, skills: false };
    for (const cardType of Object.values(custom.card_types)) for (const node of Object.values(cardType.workflow.nodes)) {
      if (agentExecution(node).agent === 'reviewer') agentExecution(node).agent = 'evidence-reader';
    }
    const selected = compileProjectWorkflows(custom, { defaultPromptRoot: template.promptRoot, projectRoot });
    const review = requireValue(selected.cardTypes.get('project')?.states.get('node:review'), 'Missing custom review.');
    if (review.kind !== 'node' || agentExecution(review).agent.name !== 'evidence-reader' || agentExecution(review).selectedAgentPrompt.reference !== 'reviewer' || JSON.stringify(agentExecution(review).agent.tools.map((tool) => tool.name)) !== JSON.stringify(['read', 'write'])) throw new Error(`Reduced renamed role selection changed for ${template.name}.`);
    const render = (state: typeof review) => renderCompiledPrompt({ kind: 'workflow-agent', cardType: 'project' }, agentExecution(state).agent.name, agentExecution(state).selectedAgentPrompt.compiled, { contractDescription: describeNodeResultContract(requireValue(selected.cardTypes.get('project'), 'Missing custom project.'), 'node:review') }).text;
    assertGuidanceComposition(render(review), template.promptRoot, 'reviewer', `${template.name} reduced renamed role`);

    const independentRoot = join(projectRoot, '.saivage', 'config', 'prompts', 'agents', '_shared');
    mkdirSync(independentRoot, { recursive: true });
    const independentText = 'Independently assess the supplied evidence within selected permissions.\n\n{{contractDescription}}\n';
    writeFileSync(join(independentRoot, 'independent-review.md'), independentText);
    custom.agents['evidence-reader']!.prompt = { reference: 'independent-review', compactable: true };
    const independent = compileProjectWorkflows(custom, { defaultPromptRoot: template.promptRoot, projectRoot });
    const process = requireValue(independent.cardTypes.get('project'), 'Missing independent project.');
    const node = requireValue(process.states.get('node:review'), 'Missing independent review.');
    if (node.kind !== 'node' || agentExecution(node).selectedAgentPrompt.reference !== 'independent-review' || agentExecution(node).selectedAgentPrompt.source !== 'override-shared') throw new Error('Independent reference was not selected.');
    const contract = describeNodeResultContract(process, 'node:review');
    const text = renderCompiledPrompt({ kind: 'workflow-agent', cardType: 'project' }, agentExecution(node).agent.name, agentExecution(node).selectedAgentPrompt.compiled, { contractDescription: contract }).text;
    if (text !== independentText.replace('{{contractDescription}}', contract) || text.includes(roleMethodBlock(template.promptRoot, 'reviewer')) || text.includes('{{')) throw new Error('Independent prompt gained implied shipped-role inheritance.');
    captureComposition(`compiled-${template.name}-custom-review`, {
      roleSelection: agentExecution(node).selectedAgentPrompt, roleText: text, contract,
      nodeText: process.processPrompts.get(agentExecution(node).prompt.promptId)!.text,
      tools: agentExecution(node).agent.tools,
    });
  }
  const assertPlanningComposition = (templateName: string, packaged: ReturnType<typeof compileProjectWorkflows>, source: ReturnType<typeof compileProjectWorkflows>) => {
    for (const cardType of ['project', 'goal'] as const) {
      const packagedProcess = requireValue(packaged.cardTypes.get(cardType), `Missing packaged ${templateName}/${cardType} workflow.`);
      const sourceProcess = requireValue(source.cardTypes.get(cardType), `Missing source ${templateName}/${cardType} workflow.`);
      for (const nodeId of ['plan', 'recover'] as const) {
        const packagedNode = requireValue(packagedProcess.states.get(`node:${nodeId}`), `Missing packaged ${templateName}/${cardType}/${nodeId}.`);
        const sourceNode = requireValue(sourceProcess.states.get(`node:${nodeId}`), `Missing source ${templateName}/${cardType}/${nodeId}.`);
        if (packagedNode.kind !== 'node' || sourceNode.kind !== 'node') throw new Error(`Planning state is not a node for ${templateName}/${cardType}/${nodeId}.`);
        const packagedContract = describeNodeResultContract(packagedProcess, `node:${nodeId}`);
        const sourceContract = describeNodeResultContract(sourceProcess, `node:${nodeId}`);
        const packagedAgent = renderCompiledPrompt({ kind: 'workflow-agent', cardType }, agentExecution(packagedNode).agent.name, agentExecution(packagedNode).selectedAgentPrompt.compiled, { contractDescription: packagedContract });
        const sourceAgent = renderCompiledPrompt({ kind: 'workflow-agent', cardType }, agentExecution(sourceNode).agent.name, agentExecution(sourceNode).selectedAgentPrompt.compiled, { contractDescription: sourceContract });
        const packagedProcessPrompt = requireValue(packagedProcess.processPrompts.get(agentExecution(packagedNode).prompt.promptId), `Missing packaged ${templateName}/${cardType}/${nodeId} process prompt.`);
        const sourceProcessPrompt = requireValue(sourceProcess.processPrompts.get(agentExecution(sourceNode).prompt.promptId), `Missing source ${templateName}/${cardType}/${nodeId} process prompt.`);
        if (agentExecution(packagedNode).selectedAgentPrompt.source !== 'bundled-shared' || agentExecution(sourceNode).selectedAgentPrompt.source !== 'bundled-shared' || agentExecution(packagedNode).selectedAgentPrompt.reference !== 'planner' || agentExecution(sourceNode).selectedAgentPrompt.reference !== 'planner') throw new Error(`Planner source selection changed for ${templateName}/${cardType}/${nodeId}.`);
        if (packagedContract !== sourceContract || JSON.stringify(packagedAgent) !== JSON.stringify(sourceAgent) || packagedProcessPrompt.reference !== sourceProcessPrompt.reference || packagedProcessPrompt.text !== sourceProcessPrompt.text || JSON.stringify(packagedProcessPrompt.show_once) !== JSON.stringify(sourceProcessPrompt.show_once)) throw new Error(`Source/package Planner rendering differs for ${templateName}/${cardType}/${nodeId}.`);
        if (packagedAgent.text.split(packagedContract).length - 1 !== 1) throw new Error(`Generated Planner contract is not rendered exactly once for ${templateName}/${cardType}/${nodeId}.`);
      }
      const packagedPlan = requireValue(packagedProcess.states.get('node:plan'), `Missing packaged ${templateName}/${cardType}/plan.`);
      const packagedReview = requireValue(packagedProcess.states.get('node:review'), `Missing packaged ${templateName}/${cardType}/review.`);
      const sourcePlan = requireValue(sourceProcess.states.get('node:plan'), `Missing source ${templateName}/${cardType}/plan.`);
      const sourceReview = requireValue(sourceProcess.states.get('node:review'), `Missing source ${templateName}/${cardType}/review.`);
      if (packagedPlan.kind !== 'node' || packagedReview.kind !== 'node' || sourcePlan.kind !== 'node' || sourceReview.kind !== 'node') throw new Error(`Missing planning transition node for ${templateName}/${cardType}.`);
      const transitionShape = (process: typeof packagedProcess, planNode: typeof packagedPlan, reviewNode: typeof packagedReview) => ({
        stopped: process.states.get('entry:STOPPED')?.on.get('entry:route'),
        reviewAdmission: planNode.on.get('result:admit_review'),
        reviewRevision: reviewNode.on.get('result:revision_required'),
      });
      if (JSON.stringify(transitionShape(packagedProcess, packagedPlan, packagedReview)) !== JSON.stringify(transitionShape(sourceProcess, sourcePlan, sourceReview))) throw new Error(`Source/package Planner transition references differ for ${templateName}/${cardType}.`);
    }
  };
  assertPlanningComposition('classic', classicWorkflows, classicSourceWorkflows);
  assertPlanningComposition('classic-typed', typedWorkflows, typedSourceWorkflows);
  assertPlanningComposition(paad.name, paadWorkflows, paadSourceWorkflows);
  assertPlanningComposition(newloop.name, newloopWorkflows, newloopSourceWorkflows);
  assertPlanningComposition(native.name, nativeWorkflows, nativeSourceWorkflows);
  const architecture = requireValue(typedWorkflows.cardTypes.get('architecture'), 'Missing architecture workflow.');
  for (const nodeId of ['component-review', 'system-review']) {
    const node = requireValue(architecture.states.get(`node:${nodeId}`), `Missing ${nodeId}.`);
    if (node.kind !== 'node') throw new Error(`Missing ${nodeId}.`);
    if (agentExecution(node).selectedAgentPrompt.source !== 'bundled-shared' || agentExecution(node).selectedAgentPrompt.reference !== 'reviewer') throw new Error(`${nodeId} does not select the shared Reviewer.`);
    requireValue(architecture.processPrompts.get(agentExecution(node).prompt.promptId), `Missing ${nodeId} prompt.`);
    if (!node.requirements.some(({ definition, mode, gate }) => definition.name === 'review.md' && mode === 'clean' && gate === 'updated')) throw new Error(`${nodeId} lacks its fresh updated review.md gate.`);
  }
  const providerRegistry = new ProviderRegistry(typedTestConfig);
  const workflows = bindRuntimeWorkflows(typedWorkflows, new ModelRouter(providerRegistry), providerRegistry, typedTestConfig.compaction.context_utilization_fraction, { internalAnalystEnabled: true });
  const configAuthority = createResolvedConfigAuthority({
    path: join(projectRoot, '.saivage', 'saivage.yaml'),
    interpolationEnvironment: process.env,
  });
  const processRegistry = new ManagedProcessGroupRegistry();
  const runtimeProcessRootScope = processRegistry.createContainerScope(processRegistry.rootScope, 'runtime-cards');
  const analystProcessRootScope = processRegistry.createContainerScope(processRegistry.rootScope, 'analyst-sessions');
  const fatalPort = createApplicationFatalPort();
  createEventLog(projectRoot);
  const processRunner = new ProcessRunner(projectRoot, processRegistry, fatalPort);
  const mcpToolInvocation = {
    setServerScope() { throw new Error('Unexpected MCP scope'); },
    registerServer() { throw new Error('Unexpected MCP register'); },
    replaceServer() { throw new Error('Unexpected MCP replace'); },
    async unregisterServer() { throw new Error('Unexpected MCP unregister'); },
    getStatus() { throw new Error('Unexpected MCP status'); },
    getServerStatus() { throw new Error('Unexpected MCP status'); },
    async startServer() { throw new Error('Unexpected MCP start in prompt smoke.'); },
    async stopServer() { throw new Error('Unexpected MCP stop in prompt smoke.'); },
    async restartServer() { throw new Error('Unexpected MCP restart in prompt smoke.'); },
    getServerCatalog() { throw new Error('Unexpected MCP catalog read in compiled prompt smoke.'); },
    refreshServerCatalog() { throw new Error('Unexpected MCP refresh in compiled prompt smoke.'); },
    invokeTool() { return Promise.reject(new Error('Unexpected MCP invocation in compiled prompt smoke.')); },
  };

  application = createRuntimeApplication({ assertWorkGcEntryIdle() {}, assertWorkGcReady() {}, analystStartup: { mode: 'internal' }, externalProjectIdentityDigest: null, onExternalAnalystOwnerFailure(error) { throw error; },
    projectRoot,
    processIdentity: { pid: process.pid, startedAt: new Date().toISOString() },
    config: typedTestConfig,
    configAuthority,
    workflows,
    providerRegistry,
    cardStore: new CardService(projectRoot, workflows, NO_FRESHNESS_EFFECTS),
    restartCapability: { available: false },
    freshness: NO_FRESHNESS_EFFECTS,
    processRunner,
    runtimeProcessRootScope,
    analystProcessRootScope,
    mcpToolInvocation,
    fatalPort,
    onOversightOwnerFailure(error) { throw error; },
    analystSessionId: globalAgentSessionId(workflows.analyst.name),
  });
} finally {
  try {
    if (application) {
      application.closeRuntimeAdmission();
      application.processRunner.closeLaunchAdmission();
      application.closeAnalystAdmission();
      application.closeOversightAdmission();
      await Promise.all([
        application.cleanupRuntimeForApplicationStop(),
        application.cleanupAnalystForApplicationStop(),
        application.cleanupOversightForApplicationStop(),
      ]);
    }
  } finally {
    rmSync(projectRoot, { recursive: true, force: true });
  }
}

console.log(`Compiled production composition loaded per-template packaged prompts for ${SYSTEM_TEMPLATES.map((template) => template.name).join(' and ')}.`);
import { templateConfig } from '../helpers/system-template-config.js';
