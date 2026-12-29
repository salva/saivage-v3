import { NO_FRESHNESS_EFFECTS, type ProviderTurnCompletion } from '../../src/contracts/index.js';
import { MemoryCandidateAvailability } from '../../src/agents/candidate-availability.js';
import { InvocationService } from '../../src/agents/invocation-service.js';
import { createInvocationServiceProvider } from '../../src/application/invocation-service-provider.js';
import type { ConversationFileContext } from '../../src/persistence/conversation-file.js';
import { TEST_SELECTED_CONFIG_PATH } from './workspace-selected-config.js';
import { expect } from '@jest/globals';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
import { cardAgentSessionId, type ConversationSessionId } from '../../src/schemas/index.js';
import { readConversationCatalog } from '../../src/persistence/conversation-file.js';
import {
  cardAcceptedRecordFile, cardConversationVersionFile, cardConversationVersionIndexFile,
  cardHeadFile, cardHistoryFile, cardMailboxFile, cardRecordHeadFile,
  noticeCursorFile, projectNoticesFile, providerExchangeFile,
} from '../../src/persistence/layout.js';
import { AgentConversationResponseSchema, ConversationVersionContentResponseSchema } from '../../src/contracts/operator-api-agents.js';
import { appOrigin, startProductionApp, writeProductionConfig } from './production-composition-e2e.js';

// Only exact selected files, including all previously indexed bodies of the target.
export function restartWitness(f: ScriptedWorkflowFixture, card: string, target: string, work: string) {
  const paths = [work, projectNoticesFile(f.root)];
  function include(id: string, agents: string[]) {
    const head = cardHeadFile(f.root, id);
    const { ordinary, pending } = JSON.parse(readFileSync(head, 'utf8'));
    paths.push(head, cardHistoryFile(f.root, id, ordinary.entry_id),
      ...pending.map((key: string) => cardMailboxFile(f.root, id, key)));
    for (const filename of ['brief.md', 'status.md', 'plan.md', 'design-review.md', 'review.md'] as const) {
      if (agents.length === 1 && filename !== 'brief.md' && filename !== 'status.md') continue;
      const path = cardRecordHeadFile(f.root, id, { filename });
      paths.push(path);
      if (existsSync(path)) {
        const { accepted } = JSON.parse(readFileSync(path, 'utf8'));
        if (accepted) paths.push(cardAcceptedRecordFile(f.root, id, accepted.entry_id));
      }
    }
    for (const agent of agents) {
      const session = cardAgentSessionId(agent, id);
      paths.push(noticeCursorFile(f.root, session), providerExchangeFile(f.root, session));
      if (id !== card || agent !== target) paths.push(cardConversationVersionIndexFile(f.root, id, agent));
      for (const { filename } of readConversationCatalog(f.root, session).versions)
        paths.push(cardConversationVersionFile(f.root, id, agent, filename));
    }
  }
  include(card, target === 'executor' ? ['executor'] : ['planner', 'design-reviewer', 'manager', 'reviewer']);
  for (const child of f.cards.read(card)!.active_child_order) include(child, ['executor']);
  const bytes = paths.map(path => existsSync(path) ? readFileSync(path) : null);
  return () => paths.forEach((path, i) => {
    const prior = bytes[i];
    expect({ path, unchanged: prior ? readFileSync(path).equals(prior) : !existsSync(path) })
      .toEqual({ path, unchanged: true });
  });
}

export async function inspectRestart(f: ScriptedWorkflowFixture, session: ConversationSessionId) {
  await f.close();
  const catalog = readConversationCatalog(f.root, session);
  const token = 'isolated-restart-test';
  const app = await startProductionApp(f.root, token);
  try {
    const runtime = app.server.runtimeApplication.runtimeApi;
    expect(runtime.getStatus().status).toBe('stopped');
    expect(runtime.getRuntimeState()).toBeNull();
    const base = `${appOrigin(app)}/api/agents/${encodeURIComponent(session)}/conversation`;
    const get = async (suffix: string) => {
      const response = await fetch(base + suffix, { headers: { authorization: `Bearer ${token}` } });
      expect(response.status).toBe(200);
      return response.json();
    };
    const current = AgentConversationResponseSchema.parse(await get(''));
    expect(current).toMatchObject({
      segment_id: catalog.versions.at(-1)!.entry_id, segment_version: catalog.currentVersion,
      segment_context: { kind: 'restarted', source_version: catalog.currentVersion! - 1,
        timeline: { source_segment_id: catalog.versions.at(-2)!.entry_id, retained_entry_count: 0 } },
    });
    const history = [];
    for (const { version, entry_id } of catalog.versions) {
      const exact = ConversationVersionContentResponseSchema.parse(await get(`/versions/${version}`));
      expect(exact).toMatchObject({ version, entry_id, session_id: session });
      history.push(exact);
    }
    expect(history.at(-1)!.entries).toEqual([]);
    return { current, history };
  } finally {
    await app.stop();
  }
}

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
  close(): Promise<void>;
  checkScript(): void;
  script(next: Step[]): void;
  record(
    name: string,
    card?: string,
  ): import('../../src/persistence/index.js').CurrentRecordProjection | null;
  cleanup(): Promise<void>;
}

export function scriptedWorkflowFixture(
  initial: Step[],
  projectBrief: string,
  { freshInit, existingRoot, refusalPort, changes, shouldCompact,
    summarizerProvider = testAutonomousCompaction.summarizerProvider }: {
    freshInit?: boolean;
    existingRoot?: string;
    refusalPort?: number;
    changes?: ConversationFileContext['changes'];
    shouldCompact?: (input: PreparedLlmInvocationInput) => boolean;
    summarizerProvider?: SummarizerProviderPort;
  } = {},
): ScriptedWorkflowFixture {
  const root = existingRoot ?? mkdtempSync(join(tmpdir(), `lean-flow-`));
  const installed = freshInit || existingRoot !== undefined;
  const template = resolveSystemTemplate('lean');
  const selectedConfigPath = installed ? join(root, '.saivage/saivage.yaml') : TEST_SELECTED_CONFIG_PATH;
  if (freshInit) {
    execFileSync(process.execPath, [resolve('dist/src/cli.js'), 'init'], {
      cwd: root, timeout: 30000,
    });
  }
  const source = installed
    ? createResolvedConfigAuthority({ path: selectedConfigPath, projectRoot: root, interpolationEnvironment: {} }).loadEffective().config
    : template.config;
  const models = structuredClone(TEST_SAIVAGE_CONFIG.models);
  for (const [name, route] of Object.entries(models.routes)) route.max_tokens = source.models.routes[name]!.max_tokens;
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
  if (refusalPort !== undefined) {
    config.providers.test!.baseUrl = `http://127.0.0.1:${refusalPort}/v1`;
    config.providers.test!.apiKey = 'synthetic-only';
    if (freshInit) writeProductionConfig(root, config, 'project');
  }
  const compiled = compileProjectWorkflows(config, installed
    ? { projectRoot: root }
    : { defaultPromptRoot: template.promptRoot });
  if (!installed) publishTestProjectRuntime(root, compiled);
  const cards = new CardService(root, compiled);
  if (!existingRoot) cards.acceptRecord(
    'project',
    'brief.md',
    projectBrief,
    { kind: 'agent', agent: 'analyst' },
  );
  const registry = new ProviderRegistry(config);
  const refusal = refusalPort === undefined ? undefined : createInvocationServiceProvider(
    new InvocationService({ projectRoot: root, registry,
      candidateAvailability: new MemoryCandidateAvailability(), freshness: NO_FRESHNESS_EFFECTS }),
    root,
  );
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
    ...(shouldCompact && {
      compactor: { ...testAutonomousCompaction.compactor, shouldCompact },
      compactionConfig: { ...testAutonomousCompaction.compactionConfig, tail_fraction: 0 },
    }),
    summarizerProvider,
    workflows,
    selectedConfigPath, projectRoot: root,
    actorStore: cards,
    retrieval: createObservedCollections(root),
    fatalPort: testApplicationFatalPort,
    runtimeGate: new RuntimeGate(),
    provider: {
      projectProviderExchange: refusal?.projectProviderExchange,
      ...scriptedAdmissionProvider(
      async (input: PreparedLlmInvocationInput, signal, publish, attemptIndex, observeWait) => {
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
          if (step.tool === 'fixture-policy-refusal') {
            if (!refusal) throw new Error('Missing local refusal provider');
            if (input.routePass.kind === 'ordinary') {
              const admission = await refusal.preparePrimaryRequestAdmission(input, signal);
              if (admission.kind !== 'admitted') throw new Error('Expected ordinary admission');
              return refusal.executeAdmittedWithRecovery(admission, publish, signal, observeWait);
            }
            const pinned = await refusal.preflightPinnedContentPolicyRequest(input, signal);
            if (pinned.kind !== 'admitted') throw new Error('Expected pinned admission');
            return refusal.executePinnedContentPolicyRequest(pinned, { attemptIndex }, publish, signal, observeWait);
          }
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
                id: `lean-${++serial}`,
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
    ) },
    conversations: { projectRoot: root, changes },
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
    checkScript() {
      if (scriptFailure) throw scriptFailure;
      expect(cursor).toBe(steps.length);
    },
    async close() {
      await supervisor.cleanupForApplicationStop();
    },
    async cleanup() {
      await this.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
}
