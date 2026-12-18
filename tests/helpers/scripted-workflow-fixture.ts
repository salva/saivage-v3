import type { ProviderTurnCompletion } from '../../src/contracts/index.js';
import { TEST_SELECTED_CONFIG_PATH } from './workspace-selected-config.js';
import { expect } from '@jest/globals';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createResolvedConfigAuthority } from '../../src/config/resolved-config-authority.js';
import { resolveSystemTemplate } from '../../src/config/system-templates/registry.js';
import { effectiveSaivageConfigSchema } from '../../src/schemas/saivage-config.js';
import {
  compileProjectWorkflows,
  bindRuntimeWorkflows,
} from '../../src/runtime/card-process/card-process-config.js';
import { ProviderRegistry } from '../../src/agents/provider.js';
import { ModelRouter } from '../../src/agents/model-router.js';
import { CardService } from '../../src/cards/card-service.js';
import { createSupervisorRuntimeApi } from '../../src/runtime/actors/supervisor-runtime-api.js';
import { RuntimeGate } from '../../src/runtime/runtime-gate.js';
import { createObservedCollections } from '../../src/retrieval/index.js';
import { createPromptTemplateRegistry } from '../../src/utils/prompt-api.js';
import type { PreparedLlmInvocationInput } from '../../src/runtime/actors/llm-invocation.js';
import type { CardActivationOwner } from '../../src/runtime/actors/card-activation-owner.js';
import { TEST_SAIVAGE_CONFIG } from './test-saivage-config.js';
import { createTestProcessRunner } from './test-process-runner.js';
import { scriptedAdmissionProvider, testAutonomousCompaction } from './llm-test-helpers.js';
import type { SummarizerProviderPort } from '../../src/runtime/actors/compaction/summarizer.js';
import { testApplicationFatalPort } from './test-application-fatal-port.js';
import { publishTestProjectRuntime } from './initial-project-fixture.js';

export type Step = {
  node: string;
  tool: string;
  args: object | ((input: PreparedLlmInvocationInput) => object);
  card?: string;
  before?: (input: PreparedLlmInvocationInput, signal: AbortSignal) => void | Promise<void>;
};
export const verdict = (node: string, outcome: string, card = 'project'): Step => ({
  node,
  card,
  tool: 'emit_result',
  args: { outcome, summary: `${card}/${node}: ${outcome}` },
});
export function selectedNode(input: PreparedLlmInvocationInput) {
  const card = JSON.parse(input.preparedContext.stableBlocks[0]!.content).cardId as string;
  const block = input.providerConversation.messages.find(
    (message) =>
      'block_identity' in message && message.block_identity.startsWith(`node-activation:${card}:`),
  );
  if (!block || !('block_identity' in block))
    throw new Error('Missing actual current-node context');
  return { card, node: block.block_identity.slice(`node-activation:${card}:`.length) };
}

export interface ScriptedWorkflowFixture {
  root: string;
  config: ReturnType<typeof effectiveSaivageConfigSchema.parse>;
  compiled: ReturnType<typeof compileProjectWorkflows>;
  cards: CardService;
  supervisor: ReturnType<typeof createSupervisorRuntimeApi>;
  requests: PreparedLlmInvocationInput[];
  childProcesses(cardId: string): import('../../src/runtime/process-runner.js').ProcessRecord[];
  launch(): Promise<CardActivationOwner>;
  readonly atEnd: Promise<void>;
  script(next: Step[]): void;
  record(
    name: string,
    card?: string,
  ): import('../../src/persistence/index.js').CurrentRecordProjection | null;
  cleanup(): Promise<void>;
}

export function scriptedWorkflowFixture(
  profile: 'newloop2' | 'lean',
  initial: Step[],
  projectBrief: string,
  { freshInit, summarizerProvider = testAutonomousCompaction.summarizerProvider }: {
    freshInit?: boolean;
    summarizerProvider?: SummarizerProviderPort;
  } = {},
): ScriptedWorkflowFixture {
  const root = mkdtempSync(join(tmpdir(), `${profile}-flow-`));
  const template = resolveSystemTemplate(profile);
  const selectedConfigPath = freshInit ? join(root, '.saivage/saivage.yaml') : TEST_SELECTED_CONFIG_PATH;
  if (freshInit) {
    execFileSync(process.execPath, [resolve('dist/src/cli.js'), 'init', '--profile', profile], {
      cwd: root, timeout: 30000,
    });
  }
  const source = freshInit
    ? createResolvedConfigAuthority({ path: selectedConfigPath, projectRoot: root, interpolationEnvironment: {} }).loadEffective().config
    : template.config;
  const models = structuredClone(TEST_SAIVAGE_CONFIG.models);
  if (profile === 'lean') {
    for (const [name, route] of Object.entries(models.routes)) {
      route.max_tokens = source.models.routes[name]!.max_tokens;
    }
  }
  const config = effectiveSaivageConfigSchema.parse({
    ...structuredClone(source),
    models,
    providers: structuredClone(TEST_SAIVAGE_CONFIG.providers),
    compaction: structuredClone(TEST_SAIVAGE_CONFIG.compaction),
  });
  config.providers.test!.capabilities = {
    ...config.providers.test!.capabilities,
    transportProtocol: 'openai-responses',
    imageInput: true,
  };
  const compiled = compileProjectWorkflows(config, freshInit
    ? { projectRoot: root }
    : { defaultPromptRoot: template.promptRoot });
  if (!freshInit) publishTestProjectRuntime(root, compiled);
  const cards = new CardService(root, compiled);
  cards.acceptRecord(
    'project',
    'brief.md',
    projectBrief,
    { kind: 'agent', agent: 'analyst' },
  );
  const registry = new ProviderRegistry(config);
  const workflows = bindRuntimeWorkflows(
    compiled,
    new ModelRouter(registry),
    registry,
    config.compaction.context_utilization_fraction,
    { internalAnalystEnabled: true },
  );
  const processes = createTestProcessRunner(root);
  const requests: PreparedLlmInvocationInput[] = [];
  let steps = initial,
    cursor = 0,
    serial = 0;
  let scriptFailure: unknown;
  let parked!: () => void;
  let atEnd = new Promise<void>((resolve) => {
    parked = resolve;
  });
  const supervisor = createSupervisorRuntimeApi({
    ...testAutonomousCompaction,
    summarizerProvider,
    workflows,
    selectedConfigPath, projectRoot: root,
    actorStore: cards,
    retrieval: createObservedCollections(root),
    fatalPort: testApplicationFatalPort,
    runtimeGate: new RuntimeGate(),
    provider: scriptedAdmissionProvider(
      async (input: PreparedLlmInvocationInput, signal: AbortSignal) => {
        requests.push(input);
        const directory = process.env.SAIVAGE_TEST_COMPOSITION_EVIDENCE;
        if (directory) {
          mkdirSync(directory, { recursive: true });
          writeFileSync(
            join(directory, `${root.split('/').at(-1)}-${requests.length}.json`),
            JSON.stringify(input, null, 2),
          );
        }
        const step = steps[cursor++];
        if (!step) {
          parked();
          await new Promise<void>((_resolve, reject) =>
            signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
          );
          throw new Error('Unreachable aborted request');
        }
        let args: object;
        try {
          if (scriptFailure) throw scriptFailure;
          expect(selectedNode(input)).toEqual({ card: step.card ?? 'project', node: step.node });
          await step.before?.(input, signal);
          args = typeof step.args === 'function' ? step.args(input) : step.args;
        } catch (error) {
          if (!signal.aborted) scriptFailure = error;
          throw error;
        }
        return {
          result: {
            kind: 'tool_calls',
            tool_calls: [
              {
                id: `${profile}-${++serial}`,
                type: 'function',
                function: {
                  name: step.tool,
                  arguments: JSON.stringify(args),
                },
              },
            ],
          },
          chatFinishControl: 'absent',
          provider_exchanges: [],
        } satisfies ProviderTurnCompletion;
      },
    ),
    conversations: { projectRoot: root },
    freshness: { runtimeChanged() {}, agentMembershipChanged() {} },
    processRunner: processes.processRunner,
    runtimeProcessRootScope: processes.runtimeProcessRootScope,
    promptTemplates: createPromptTemplateRegistry(compiled),
  });
  let started = false;
  const launch = async () => {
    if (!started) {
      await supervisor.start();
      started = true;
    }
    const internal = supervisor as unknown as {
      beginStartProject(): Promise<{ accepted: boolean; launch: { owner: CardActivationOwner } }>;
      launchStartedProject(plan: unknown): void;
    };
    const prepared = await internal.beginStartProject();
    if (!prepared.accepted) throw new Error('Rejected project launch');
    void prepared.launch.owner.settlement.promise.catch(() => undefined);
    internal.launchStartedProject(prepared.launch);
    return prepared.launch.owner;
  };
  return {
    root,
    config,
    compiled,
    cards,
    supervisor,
    requests,
    childProcesses: (cardId) => processes.processRunner.list({ cardId }),
    launch,
    get atEnd() {
      return atEnd;
    },
    script(next: Step[]) {
      steps = next;
      cursor = 0;
      scriptFailure = undefined;
      atEnd = new Promise<void>((resolve) => {
        parked = resolve;
      });
    },
    record(name: string, card = 'project') {
      const result = cards.readRecordCurrent(card, name);
      if (result.kind !== 'found') throw new Error('Missing card');
      return result.value.projection;
    },
    async cleanup() {
      if (started) await supervisor.stopProject();
      await processes.processRunner.terminateScopeTree({
        rootScope: processes.runtimeProcessRootScope,
        categories: ['runtime_card'],
        reason: 'test cleanup',
        graceMs: 50,
      });
      rmSync(root, { recursive: true, force: true });
    },
  };
}
