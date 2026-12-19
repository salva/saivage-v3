import { TEST_SELECTED_CONFIG_PATH } from '../helpers/workspace-selected-config.js';
import { directSummarySource, notificationTextFor } from '../helpers/notification-presentation.js';
import { decodeTransition, isTransitionRow, isTransitionText } from '../helpers/transition-presentation.js';
import { agentExecution } from '../helpers/workflow-execution.js';
import { workflowResult } from '../helpers/workflow-result.js';
import { cardHistoryFile } from '../../src/persistence/layout.js';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

import type { LlmCompleteResult, ProviderTurnCompletion } from '../../src/contracts/index.js';
import { parseToolCallMessageForModel } from '../../src/contracts/persisted-tool-call.js';
import {
  loggedToolCallIdentity,
  loggedToolResultIdentity,
  type LoggedToolMessageIdentity,
} from '../../src/schemas/message-identity.js';
import { ModelRouter } from '../../src/agents/model-router.js';
import { ProviderRegistry } from '../../src/agents/provider.js';
import { publishTestProjectRuntime as publishInitialProjectRuntime } from '../helpers/initial-project-fixture.js';
import { CardService } from '../../src/cards/card-service.js';
import { createProjectIdentity } from '../../src/persistence/project-identity.js';
import {
  bindRuntimeWorkflows,
  compileProjectWorkflows,
  describeNodeResultContract,
  nodeResultSchema,
  processNodeOutcomes,
} from '../../src/runtime/card-process/card-process-config.js';
import { createSupervisorRuntimeApi } from '../../src/runtime/actors/supervisor-runtime-api.js';
import { createObservedCollections } from '../../src/retrieval/index.js';
import type { LlmInvocationInput } from '../../src/runtime/actors/llm-invocation.js';
import { ManagedProcessGroupRegistry } from '../../src/runtime/managed-process-group-registry.js';
import { ProcessRunner } from '../../src/runtime/process-runner.js';
import { RuntimeGate } from '../../src/runtime/runtime-gate.js';
import { createPromptTemplateRegistry, renderCompiledPrompt } from '../../src/utils/prompt-api.js';
import { specializedConfig } from '../helpers/specialized-config.js';
import { DEFAULT_SYSTEM_TEMPLATE, resolveSystemTemplate } from '../../src/config/system-templates/registry.js';
import { TEST_SAIVAGE_CONFIG } from '../helpers/test-saivage-config.js';
import { testApplicationFatalPort } from '../helpers/test-application-fatal-port.js';
import {
  scriptedAdmissionProvider,
  testAutonomousCompaction,
} from '../helpers/llm-test-helpers.js';
import { deterministicSummarySerialization } from '../helpers/summary-serialization.js';
import {
  readConversation,
  readConversationCatalog,
  readHistoricalConversationSegment,
} from '../../src/persistence/conversation-file.js';
import {
  cardAgentSessionId,
  parseConversationSessionId,
} from '../../src/schemas/conversation-session-id.js';
import { initializeAndValidateCurrentGeneratedState } from '../../src/persistence/current-generated-graph.js';
import { effectiveSaivageConfigSchema, type SaivageConfig } from '../../src/schemas/saivage-config.js';
import { canonicalJson, parseActivationOpenPayload, sha256Hex } from '../../src/schemas/index.js';
import { MAX_NODE_CORRECTIVE_REARMS } from '../../src/runtime/actors/agent-executor.js';
import { appendActivationMarker } from '../../src/runtime/actors/conversation-session.js';
import { appendLlmTurnToolCallBatch } from '../../src/runtime/actors/llm-delivery-log.js';
import { OPERATIONAL_RESULT_POLICY_TEMPLATE } from '../../src/tools/invocation.js';
import {
  foldConversation,
  foldHistoricalConversationRows,
} from '../../src/application/read-models/agent-conversation-read-model.js';

// Hang safety budget for multi-turn durable integration flows, not a runtime latency assertion.
// The 25s stopped-wait allowance leaves nominal room for setup, start and assertions.
const TEST_SAFETY_TIMEOUT_MS = 30_000;
jest.setTimeout(TEST_SAFETY_TIMEOUT_MS);

function assertRecordedNodeInstructions(
  root: string,
  starts: Array<{ node: string; input: LlmInvocationInput }>,
): void {
  const parentDirections = new Map<string, string>();
  for (const sessionId of new Set(
    starts.map(({ input }) => parseConversationSessionId(input.sessionId)),
  )) {
    const selected = starts.filter(({ input }) => input.sessionId === sessionId);
    const rows = readConversation(root, sessionId).physicalRows;
    const publicRows = foldConversation(root, sessionId).entries;
    const markers = rows.filter(
      (row) =>
        row.kind === 'activity' &&
        parseActivationOpenPayload(row.content, sessionId, row.timestamp) !== null,
    );
    expect(markers).toHaveLength(selected.length);
    selected.forEach(({ node, input }, index) => {
      const marker = markers[index]!;
      const nodeBlock = input.preparedContext!.stableBlocks[1]!;
      const instructions = parseActivationOpenPayload(
        marker.content,
        sessionId,
        marker.timestamp,
      )!.instructions;
      if (instructions.kind !== 'prepared') throw new Error('Expected actual prepared evidence.');
      expect(instructions.card).toEqual(
        JSON.parse(input.preparedContext!.stableBlocks[0]!.content),
      );
      const parentBlock = input.preparedContext!.stableBlocks.find((block) =>
        block.id.startsWith('parent-direction:'),
      );
      expect(instructions.parent_direction).toEqual(
        parentBlock ? { text: parentBlock.content } : null,
      );
      if (instructions.caller.kind === 'parent') {
        const caller = instructions.caller;
        const parentCall = readConversation(root, caller.sessionId).physicalRows.find(
          (row) =>
            row.kind === 'tool_call' &&
            row.tool_call_id === caller.toolCallId &&
            row.id.startsWith(`${caller.sourceInputId}:`),
        );
        expect(parentCall).toBeDefined();
        const args = JSON.parse(JSON.parse(parentCall!.content).tool_calls[0].function.arguments);
        expect(args.card_id).toBe(instructions.card!.cardId);
        expect(parentBlock!.content).toContain(JSON.stringify(args.instructions));
        const retained = parentDirections.get(instructions.activation_id!);
        if (retained !== undefined) expect(parentBlock!.content).toBe(retained);
        parentDirections.set(instructions.activation_id!, parentBlock!.content);
      } else {
        expect(instructions.caller).toEqual({ kind: 'root' });
        expect(instructions.card!.cardId).toBe('project');
      }
      expect(
        parseActivationOpenPayload(marker.content, sessionId, marker.timestamp)?.instructions,
      ).toMatchObject({
        kind: 'prepared',
        role_text: input.systemPrompt,
        node: { node_id: node, text: nodeBlock.content },
      });
      const publicMarker = publicRows.find((row) => row.id === marker.id)!;
      expect(
        parseActivationOpenPayload(publicMarker.content, sessionId, marker.timestamp)?.instructions,
      ).toEqual(
        parseActivationOpenPayload(marker.content, sessionId, marker.timestamp)?.instructions,
      );
      expect(
        input.providerConversation.messages.filter((row) => row.content === nodeBlock.content),
      ).toHaveLength(1);
      expect(
        input.providerConversation.messages.map((row) => row.content).join('\n'),
      ).not.toContain('instruction_origin');
    });
    const prompts = rows.filter((row) => row.instruction_origin === 'workflow_prompt');
    expect(prompts.length).toBeGreaterThan(0);
    for (const row of prompts)
      expect(publicRows.find((entry) => entry.id === row.id)?.instruction_origin).toBe(
        'workflow_prompt',
      );
    for (const row of rows.filter(isTransitionRow))
      expect(row.instruction_origin).toBeUndefined();
    const nonPromptNeighbors = rows.filter(
      (row) => row.role === 'assistant' || row.kind === 'tool_result' || row.kind === 'activity',
    );
    expect(nonPromptNeighbors.length).toBeGreaterThan(0);
    expect(nonPromptNeighbors.every((row) => row.instruction_origin === undefined)).toBe(true);
  }
}

const roots: string[] = [];
afterEach(() => {
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true });
});
const complete = (result: LlmCompleteResult): ProviderTurnCompletion => ({
  result,
  chatFinishControl: 'absent',
  provider_exchanges: [],
});
const tool = (id: string, name: string, args: object): LlmCompleteResult => ({
  kind: 'tool_calls',
  tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }],
});
async function waitUntil(predicate: () => boolean) {
  const deadline = performance.now() + 25_000;
  while (!predicate()) {
    if (performance.now() >= deadline)
      throw new Error('condition not reached within 25000ms');
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}
function testConfig() {
  const config = specializedConfig();
  config.models = structuredClone(TEST_SAIVAGE_CONFIG.models);
  config.providers = structuredClone(TEST_SAIVAGE_CONFIG.providers);
  config.providers.test.capabilities = {
    ...config.providers.test.capabilities,
    transportProtocol: 'openai-responses',
    imageInput: true,
  };
  config.compaction = structuredClone(TEST_SAIVAGE_CONFIG.compaction);
  return config;
}

function runtimeHarness(
  root: string,
  config: SaivageConfig,
  provider: (input: LlmInvocationInput, signal: AbortSignal) => Promise<ProviderTurnCompletion>,
  summary?: { calls: LlmInvocationInput[]; content: string },
  profile = 'classic-typed',
  markedCorrection = false,
) {
  const structural = compileProjectWorkflows(config, {
    defaultPromptRoot: resolveSystemTemplate(profile).promptRoot,
    ...(markedCorrection && { projectRoot: root }),
  });
  initializeAndValidateCurrentGeneratedState(root, structural);
  const providerRegistry = new ProviderRegistry(config);
  const workflows = bindRuntimeWorkflows(
    structural,
    new ModelRouter(providerRegistry),
    providerRegistry,
    config.compaction.context_utilization_fraction, { internalAnalystEnabled: true },
  );
  const cards = new CardService(root, structural);
  const registry = new ManagedProcessGroupRegistry();
  const runtimeProcessRootScope = registry.createContainerScope(
    registry.rootScope,
    'runtime-cards',
  );
  const summaryOverrides = summary
    ? {
        compactionConfig: {
          context_utilization_fraction: 0.8,
          trigger_fraction: 0.8,
          tail_fraction: 0.25,
          snap: 'compact_straddler' as const,
        },
        summarizerProvider: {
          materializeImage: async () => {
            throw new Error('Unexpected image.');
          },
          candidate: { provider: 'test', account: null, model: 'test-model' },
          contextWindowTokens: 100_000,
          maxOutputTokens: 10_000,
          serializeSummaryRequest: deterministicSummarySerialization,
          completeTurn: async (input: LlmInvocationInput) => {
            summary.calls.push(input);
            captureTestComposition(`${basename(root)}-summary-${summary.calls.length}`, input);
            return complete({ kind: 'message', content: summary.content });
          },
          projectProviderExchange: jest.fn(),
        },
      }
    : {};
   let capturedCalls = 0;
  const supervisor = createSupervisorRuntimeApi({
    retrieval: createObservedCollections(root),
    ...testAutonomousCompaction,
    ...summaryOverrides,
    workflows,
    selectedConfigPath: TEST_SELECTED_CONFIG_PATH, projectRoot: root,
    actorStore: cards,
    provider: scriptedAdmissionProvider(jest.fn(async (input: LlmInvocationInput, signal: AbortSignal) => {
      captureTestComposition(`${basename(root)}-${profile}-${input.agentName}-${++capturedCalls}`, input);
      if (profile === 'paad-typed' || profile === 'newloop') {
        const cardId = JSON.parse(input.preparedContext!.stableBlocks[0]!.content).cardId as string;
        const process = structural.cardTypes.get(cards.read(cardId)!.type)!;
        // Select by the actual prepared node block rather than infer a node from history.
        const node = [...process.states.values()].find(state => state.kind === 'node' && input.preparedContext!.stableBlocks[1]!.content.startsWith(`Current workflow node '${state.nodeId}':`));
        if (!node || node.kind !== 'node') throw new Error(`Missing prepared ${profile} node`);
        const contract = describeNodeResultContract(process, `node:${node.nodeId}`);
        const role = renderCompiledPrompt({kind:'workflow-agent', cardType: cards.read(cardId)!.type}, agentExecution(node).agent.name, agentExecution(node).selectedAgentPrompt.compiled, {contractDescription: contract}).text;
        expect(input.systemPrompt).toContain(role);
        expect(input.systemPrompt.split(contract)).toHaveLength(2);
        expect(input.tools.map(tool => tool.function.name).sort()).toEqual([...agentExecution(node).agent.tools.map(tool => tool.name), 'emit_result'].sort());
      }
      return provider(input, signal);
    })),
    conversations: { projectRoot: root },
    freshness: { runtimeChanged() {}, agentMembershipChanged() {} },
    processRunner: new ProcessRunner(root, registry, testApplicationFatalPort),
    runtimeProcessRootScope,
    promptTemplates: createPromptTemplateRegistry(workflows),
    runtimeGate: new RuntimeGate(),
    fatalPort: testApplicationFatalPort,
  });
  return { root, cards, supervisor, workflows: structural };
}

function harness(
  type: 'code' | 'architecture' | 'data' | 'test' | 'goal' | 'research' | 'ops',
  provider: (input: LlmInvocationInput, signal: AbortSignal) => Promise<ProviderTurnCompletion>,
  summary?: { calls: LlmInvocationInput[]; content: string },
  brief = `Exercise ${type}.`,
  profile = 'classic-typed',
  markedCorrection = false,
) {
  const root = mkdtempSync(join(tmpdir(), `specialized-${type}-flow-`));
  roots.push(root);
  createProjectIdentity(root, `Specialized ${type}`);
  if (markedCorrection) {
    const dir = join(root, '.saivage/config/prompts/process/code');
    const name = 'correct-execution-result.md';
    const original = readFileSync(join(resolveSystemTemplate(profile).promptRoot, 'process/_shared', name), 'utf8');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), `{{show_once}}${original}`);
  }
  const config = testConfig();
  const selected = effectiveSaivageConfigSchema.parse(templateConfig(resolveSystemTemplate(profile)));
  config.card_types = selected.card_types;
  config.agents = selected.agents;
  if (summary) {
    const capabilities = config.providers.test?.capabilities;
    if (!capabilities) throw new Error('test provider capabilities are missing');
    capabilities.contextWindowTokens = 30_000;
    if (type === 'data') {
      agentExecution(config.card_types.data!.workflow.nodes.schema!).correction_prompt = {
        ...agentExecution(config.card_types.data!.workflow.nodes.schema!).correction_prompt,
        compactable: false,
        compaction_key: 'schema-correction',
      };
      config.card_types.data!.workflow.entries.BACKLOG!.prompt = {
        reference: 'specialized-recover',
        compactable: true,
      };
    }
  }
  const structural = compileProjectWorkflows(config, {
    defaultPromptRoot: resolveSystemTemplate(profile).promptRoot,
    ...(markedCorrection && { projectRoot: root }),
  });
  publishInitialProjectRuntime(root, structural);
  const child = new CardService(root, structural).create({
    type,
    parent: 'project',
    title: `${type} flow`,
    bootstrap_content: brief,
    created_by: 'planner', bootstrap_author: { kind: 'agent', agent: 'planner' },
  });
  return { ...runtimeHarness(root, config, provider, summary, profile, markedCorrection), child };
}

function transitionRows(input: LlmInvocationInput) {
  return input.providerConversation.messages.filter(isTransitionRow);
}
function latestToolResult(input: LlmInvocationInput) {
  const row = input.providerConversation.messages.filter(({ role }) => role === 'tool').at(-1);
  if (!row) throw new Error('expected a prior tool result');
  return JSON.parse(row.content) as {
    success: boolean;
    data?: { exit_code?: number | null; status?: string; process_id?: string };
  };
}
function outcomeEnum(input: LlmInvocationInput) {
  const definition = input.tools.find(({ function: { name } }) => name === 'emit_result');
  if (!definition) throw new Error('emit_result is not installed');
  return (definition.function.parameters as { properties: { outcome: { enum: string[] } } })
    .properties.outcome.enum;
}
const passingSuite = `${JSON.stringify(process.execPath)} -e ${JSON.stringify("require('node:assert/strict').equal(2 + 2, 4)")}`;
const addCoverageSuite = `${JSON.stringify(process.execPath)} -e ${JSON.stringify("require('node:fs').writeFileSync('focused-test.cjs', \"require('node:assert/strict').equal(2 + 2, 4)\\n\")")} && ${JSON.stringify(process.execPath)} focused-test.cjs`;
const installFailingSuite = `${JSON.stringify(process.execPath)} -e ${JSON.stringify("require('node:fs').writeFileSync('focused-test.cjs', \"require('node:assert/strict').equal(2 + 2, 5)\\n\")")} && ${JSON.stringify(process.execPath)} focused-test.cjs`;
const repairSuite = `${JSON.stringify(process.execPath)} -e ${JSON.stringify("require('node:fs').writeFileSync('focused-test.cjs', \"require('node:assert/strict').equal(2 + 2, 4)\\n\")")} && ${JSON.stringify(process.execPath)} focused-test.cjs`;
const verifyInstalledSuite = `${JSON.stringify(process.execPath)} focused-test.cjs`;

// Optional task-local evidence: actual runtime provider inputs, not reconstructed prompts.
function captureTestComposition(name: string, input: LlmInvocationInput): void {
  const directory = process.env.SAIVAGE_TEST_COMPOSITION_EVIDENCE;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, `${name}.json`),
    JSON.stringify(
      {
        agentName: input.agentName,
        sessionId: input.sessionId,
        systemPrompt: input.systemPrompt,
        tools: input.tools,
        compiledToolContracts: input.compiledToolContracts,
        terminalToolNames: input.terminalToolNames,
        preparedContext: input.preparedContext,
        providerConversation: input.providerConversation,
      },
      null,
      2,
    ),
  );
}

type ReviewScript<T = void> = Generator<LlmCompleteResult, T, LlmInvocationInput>;
type ReviewRun = ReturnType<typeof harness>;
const plannerAuthor = { kind: 'agent', agent: 'planner' } as const;
const rootBrief = 'Verify the release fix and account for all assigned requirements.';
const admissionSummary = 'Release candidate ready for independent verification.';
const reviewPath = 'record:///review.md?card=project';
const cueStart = 'Locate evidence on demand';

function finishGoal(cards: CardService, id: string) {
  cards.setStatus(id, 'running');
  cards.commitActivationOutcome(id, {
    status: 'done', summary: 'Delivered', result: workflowResult('DONE', 'Delivered'),
  }, new Date().toISOString());
}

function checkReviewScope(input: LlmInvocationInput) {
  expect(input.agentName).toBe('reviewer');
  expect(input.preparedContext!.stableBlocks[1]!.id).toBe('node-activation:project:review');
  const brief = input.providerConversation.messages.find(
    row => row.kind === 'synthetic_context' && row.block_identity === 'current-bootstrap:project',
  );
  expect(brief?.content).toContain(rootBrief);
  const tools = input.tools.map(t => t.function.name);
  expect(tools).toEqual(expect.arrayContaining(['read', 'read_record_version', 'get_card_version', 'list_card_versions', 'glob', 'grep']));
  for (const absent of ['list_cards', 'get_card', 'get_tree', 'run_command']) expect(tools).not.toContain(absent);
}

function statusUrl(text: string) {
  const url = text.match(/record:\/\/\/status\.md\?card=[a-z-]+&v=\d+/u)?.[0];
  if (!url) throw new Error('No accepted status citation in received evidence');
  return url;
}

function reviewEntry(run: ReviewRun, input: LlmInvocationInput, from: string, detailed: boolean) {
  checkReviewScope(input);
  const rows = readConversation(run.root, parseConversationSessionId(input.sessionId)).physicalRows;
  const messages = input.providerConversation.messages;
  const start = detailed ? 'Reviewed card project:' : cueStart;
  const visible = messages.filter(row => row.role === 'user' && row.kind === 'text');
  const [delivery, edge] = visible;
  expect(delivery!.content.startsWith(start)).toBe(true);
  const handoff = decodeTransition(edge!.content);
  expect(handoff).toEqual({ node: from, outcome: 'admit_review', summary: admissionSummary,
    urls: ['record:///status.md?card=project&v=1'] });
  const url = handoff.urls[0]!;
  const marker = rows.findIndex(row => row.kind === 'activity' && parseActivationOpenPayload(row.content, parseConversationSessionId(input.sessionId), row.timestamp) !== null);
  expect(marker).toBeGreaterThanOrEqual(0);
  expect(rows.slice(marker + 1, marker + 3)).toMatchObject([
    { role: 'user', content: delivery!.content, context_policy: { compactable: true } },
    { role: 'user', content: edge!.content },
  ]);
  if (!detailed) {
    expect(Buffer.byteLength(delivery!.content)).toBeLessThan(800);
    expect(messages.map(row => row.content).join('\n')).not.toMatch(/Descendant work:|card-[a-z]+(?:-[a-z]+)* \(goal,|private-sentinel|release-source-directory/u);
    for (const card of run.cards.list().filter(card => card.id !== 'project')) {
      expect(messages.some(row => new RegExp(`\\b${card.id}\\b`, 'u').test(row.content))).toBe(false);
    }
  }
  return { url, delivery: delivery!.content };
}

async function rootReview(options: {
  setup(run: ReviewRun): string;
  review(run: ReviewRun, input: LlmInvocationInput, url: string, delivery: string): ReviewScript;
  profile?: 'classic-typed' | 'paad-typed';
  recover?: boolean;
  summary?: { calls: LlmInvocationInput[]; content: string };
  blocked?: boolean;
}) {
  const profile = options.profile ?? 'classic-typed';
  const from = options.recover ? 'recover' : 'plan';
  let script: ReviewScript | undefined;
  let planner = 0;
  let failure: unknown;
  let status: string;
  const run = harness('goal', async input => {
    try {
      if (input.agentName === 'planner') {
        expect(input.preparedContext!.stableBlocks[1]!.id).toBe(`node-activation:project:${planner < 2 ? from : 'assess-completion'}`);
        switch (++planner) {
          case 1: return complete(tool('synthesis', 'write', { path: 'record:///status.md?card=project', content: status }));
          case 2: return complete(tool('admission', 'emit_result', { outcome: 'admit_review', summary: admissionSummary }));
          case 3: return complete(tool('closure', 'write', { path: 'record:///status.md?card=project', content: 'Release evidence independently accepted.' }));
          case 4: return complete(tool('promote', 'emit_result', { outcome: 'complete_reviewed', summary: 'Release complete.' }));
          default: throw new Error('Unexpected Planner continuation');
        }
      }
      if (!script) {
        const { url, delivery } = reviewEntry(run, input, from, profile === 'paad-typed');
        expect(input.providerConversation.messages.map(row => row.content).join('\n')).not.toContain(status);
        script = options.review(run, input, url, delivery);
      }
      const step = script.next(input);
      if (step.done) throw new Error('Unexpected Reviewer continuation');
      return complete(step.value);
    } catch (error) {
      failure = error;
      throw error;
    }
  }, options.summary, 'private-sentinel assignment', profile);
  run.cards.acceptRecord('project', 'brief.md', rootBrief, { kind: 'agent', agent: 'analyst' });
  status = options.setup(run);
  if (options.recover) {
    run.cards.setStatus('project', 'running');
    run.cards.stopRunning('project');
  }
  try {
    expect((await run.supervisor.startProject()).started).toBe(true);
    await waitUntil(() => failure !== undefined || run.supervisor.getStatus().status === 'stopped');
    if (failure) throw failure;
    expect(script).toBeDefined();
    expect(run.cards.read('project')!.lifecycle.status).toBe(options.blocked ? 'blocked' : 'done');
    expect(planner).toBe(options.blocked ? 2 : 4);
    return run;
  } finally {
    await run.supervisor.stopProject();
  }
}

function* query<T>(id: string, name: string, args: object): ReviewScript<T> {
  const input = yield tool(id, name, args);
  const result = latestToolResult(input);
  expect(result).toMatchObject({ success: true });
  return result.data as T;
}

type Position = { item_index: number; item_byte_offset: number };
type Page<T> = { total: number; items: T[]; next: Position | null };
type Version = { version: number; artifact_kind: string; entry_id: string };
type RecordLink = { name: string; accepted_version_url: string | null; current_url: string };

function* pages<T>(id: string, name: string, args: object, key: string, requirePaging = false): ReviewScript<T[]> {
  const items: T[] = [];
  let position: Position | null = null;
  let count = 0;
  do {
    const data = yield* query<Record<string, Page<T>>>(`${id}-${++count}`, name, {
      ...args, ...(position ? { position: name === 'read' ? { kind: 'collection', ...position } : position } : {}),
    });
    const page: Page<T> = data[key]!;
    items.push(...page.items);
    position = page.next;
    if (position) expect(position.item_byte_offset).toBe(0);
    else expect(items).toHaveLength(page.total);
  } while (position);
  if (requirePaging) expect(count).toBeGreaterThan(1);
  return items;
}

function* accepted(id: string, url: string, sliced = false): ReviewScript<string> {
  const address = new URL(url);
  const selector = {
    card_id: address.searchParams.get('card')!,
    record_name: address.pathname.slice(1),
    version: Number(address.searchParams.get('v')),
  };
  let body = '';
  let offset = 0;
  do {
    const data = yield* query<{
      version_url: string; total_bytes: number;
      content: { content: string; offset_bytes: number; next_offset_bytes: number };
    }>(`${id}-${offset}`, 'read_record_version', {
      ...selector, byte_offset: offset, ...(sliced ? { response_bytes: 800 } : {}),
    });
    expect(data).toMatchObject({ ...selector, version_url: url, content_source: 'accepted', content: { offset_bytes: offset } });
    body += data.content.content;
    if (sliced && offset === 0) expect(data.content.next_offset_bytes).toBeLessThan(data.total_bytes);
    offset = data.content.next_offset_bytes;
    expect(offset).toBe(Buffer.byteLength(body));
    if (offset === data.total_bytes) return body;
  } while (true);
}

function* verdict(content: string, outcome = 'approved'): ReviewScript {
  yield* query('verdict', 'write', { path: reviewPath, content });
  yield tool('decision', 'emit_result', { outcome, summary: content });
}

function* latestVersion(id: string, card_id: string, paged = false): ReviewScript<Version> {
  const catalog = yield* pages<Version>(id, 'list_card_versions', {
    card_id, ...(paged ? { response_bytes: 1024 } : {}),
  }, 'versions', paged);
  return catalog.reduce((latest, row) => row.version > latest.version ? row : latest);
}

function* inspectTree(card_id: string, live: string[], removed: string[], cancelled: string[]): ReviewScript {
  const latest = yield* latestVersion(`catalog-${card_id}`, card_id, card_id === 'project');
  if (latest.artifact_kind === 'card-tombstone') {
    removed.push(card_id);
    return;
  }
  const selector = { card_id, version: latest.version };
  const summary = yield* query<{ card: { id: string; status: string } }>(
    `summary-${card_id}`, 'get_card_version', { ...selector, section: 'summary' },
  );
  expect(summary).toMatchObject({ ...selector, entry_id: latest.entry_id, artifact_kind: 'card-version', card: { id: card_id } });
  live.push(summary.card.id);
  if (summary.card.status === 'cancelled') cancelled.push(summary.card.id);
  const children = yield* pages<string>(`children-${card_id}`, 'get_card_version', { ...selector, section: 'children' }, 'content');
  for (const child of children) yield* inspectTree(child, live, removed, cancelled);
}

describe('specialized production card-type flows', () => {
  it('follows a single accepted fix from the STOPPED handoff to the actual workspace lines', async () => {
    const source = 'export const limit = 17;\n';
    const evidence = `release-source-directory: lib\nsymbol: limit\n${'évidence '.repeat(130)}end of report`;
    await rootReview({
      recover: true,
      setup({ root, cards, child }) {
        mkdirSync(join(root, 'lib'));
        writeFileSync(join(root, 'lib', 'bounds.js'), source);
        const status = cards.acceptRecord(child.id, 'status.md', evidence, plannerAuthor);
        finishGoal(cards, child.id);
        return `One bounds fix. Accepted evidence: ${status.acceptedVersionUrl}`;
      },
      *review(_run, _input, url) {
        const report = yield* accepted('handoff', url);
        const fix = yield* accepted('fix', statusUrl(report), true);
        expect(fix).toBe(evidence);
        const directory = /^release-source-directory: (.+)$/mu.exec(fix)![1]!;
        const pattern = /^symbol: (.+)$/mu.exec(fix)![1]!;
        const files = yield* pages<string>('sources', 'glob', { directory, pattern: '**/*.js' }, 'matches');
        expect(files).toHaveLength(1);
        const hits = yield* pages<{ path: string; preview: string }>('symbol', 'grep', { path: files[0], pattern }, 'matches');
        expect(hits).toEqual([expect.objectContaining({ preview: source.trim() })]);
        const file = yield* query<{ content: { content: string } }>('inspect', 'read', { path: hits[0]!.path });
        expect(file.content.content).toBe(source);
        yield* verdict('Verified the limit of 17 in the cited implementation.');
      },
    });
  });

  it('discovers uncited work in stored order, retains cancelled links and separates effective search from accepted evidence', async () => {
    let nested: string, cancelledId: string, removedId: string, sibling: string;
    const original = 'private-sentinel accepted proof';
    const draft = 'pending-only alternative';
    const run = await rootReview({
      setup({ cards, child }) {
        const add = (parent: string, title: string) => cards.create({
          parent, type: 'goal', title, created_by: 'planner', bootstrap_author: plannerAuthor,
          bootstrap_content: `private-sentinel ${title}`,
        }).id;
        removedId = add('project', 'Removed scope');
        sibling = add('project', 'Parallel obligation');
        nested = add(child.id, 'Uncited evidence');
        cancelledId = add(child.id, 'Cancelled scope');
        expect(cards.deleteSubtrees([removedId], 'planner').kind).toBe('deleted');
        cards.setStatus(cancelledId, 'cancelled');
        cards.acceptRecord(nested, 'status.md', original, plannerAuthor);
        cards.openRecord(nested, 'status.md');
        cards.editRecord(nested, 'status.md', draft);
        for (const id of [nested, child.id, sibling]) finishGoal(cards, id);
        return 'Account for every branch, including uncited evidence.';
      },
      *review({ child }, _input, url) {
        expect(yield* accepted('scope', url)).not.toContain(nested);
        const live: string[] = [], removed: string[] = [], cancelled: string[] = [];
        yield* inspectTree('project', live, removed, cancelled);
        expect(live).toEqual(['project', child.id, nested, cancelledId, sibling]);
        expect(removed).toEqual([removedId]);
        expect(cancelled).toEqual([cancelledId]);
        const inspected: string[] = [];
        for (const id of live) {
          const path = `record:///${id}`;
          const links = yield* pages<RecordLink>(`links-${id}`, 'read', { path, response_bytes: 600 }, 'records', id === 'project');
          const status = links.find(link => link.name === 'status.md' && link.accepted_version_url);
          if (!status || id === 'project') continue;
          const files = yield* pages<string>('declared', 'glob', { directory: path, pattern: '*.md' }, 'matches');
          expect(files.sort()).toEqual(links.filter(link => link.accepted_version_url).map(link => link.current_url).sort());
          const hits = yield* pages<{ path: string; preview: string }>('effective', 'grep', { path, pattern: 'pending-only|accepted proof' }, 'matches');
          expect(hits).toEqual([expect.objectContaining({ path: status.current_url, preview: draft })]);
          const current = yield* query<{ content: { content: string } }>('draft', 'read', { path: hits[0]!.path });
          expect(current.content.content).toBe(draft);
          expect(status.accepted_version_url).toBe(`record:///status.md?card=${nested}&v=1`);
          expect(yield* accepted('original', status.accepted_version_url!)).toBe(original);
          inspected.push(id);
        }
        expect(inspected).toEqual([nested]);
        yield* verdict('Live assignments accounted for; accepted proof is distinct from the pending alternative.');
      },
    });
    // Current reads need not traverse history, but a catalog must not silently skip a broken predecessor.
    const selected = run.cards.readCardVersion(nested!, run.cards.read(nested!)!.version_seq);
    if (selected.kind !== 'found' || !selected.value.predecessor) throw new Error('Expected predecessor');
    writeFileSync(cardHistoryFile(run.root, nested!, selected.value.predecessor.entry_id), '{broken');
    expect(run.cards.read(nested!)!.lifecycle.status).toBe('done');
    expect(() => run.cards.listCardVersions(nested!)).toThrow();
  });

  it('keeps the same automatic entry and refresh across tree sizes, rejecting ordinary and accepted-status churn separately', async () => {
    const automatic: string[] = [];
    for (const extra of [0, 40]) {
      const current = 'private-sentinel revised proof';
      const fresh = 'Rechecked the renamed scope and revised proof.';
      const run = await rootReview({
        setup({ cards, child }) {
          for (let i = 0; i < extra; i++) {
            const goal = cards.create({
              type: 'goal', parent: 'project', title: `private-sentinel-${i}`, created_by: 'planner',
              bootstrap_author: plannerAuthor, bootstrap_content: `private-sentinel obligation ${i}`,
            });
            cards.setStatus(goal.id, 'cancelled');
          }
          const proof = cards.acceptRecord(child.id, 'status.md', 'private-sentinel initial proof', plannerAuthor);
          finishGoal(cards, child.id);
          return `One change: ${proof.acceptedVersionUrl}`;
        },
        *review({ cards, child, root }, _input, url, delivery) {
          automatic.push(delivery);
          const citation = statusUrl(yield* accepted('synthesis-read', url));
          const card_id = new URL(citation).searchParams.get('card')!;
          expect(yield* accepted('initial', citation)).toContain('initial proof');
          for (const change of ['ordinary', 'accepted']) {
            yield* query(`draft-${change}`, 'write', { path: reviewPath, content: `obsolete-${change}` });
            const before = cards.read(child.id)!;
            if (change === 'ordinary') {
              cards.setStatus(child.id, 'changed');
              cards.editCard(child.id, { title: 'private-sentinel renamed scope' }, 'planner');
              finishGoal(cards, child.id);
            } else {
              cards.acceptRecord(child.id, 'status.md', current, plannerAuthor);
              expect(cards.read(child.id)).toEqual(before);
            }
            expect(cards.listChildren('project')).toHaveLength(extra + 1);
            expect(cards.read(child.id)!.lifecycle.status).toBe(before.lifecycle.status);
            const refreshed = yield tool(`reject-${change}`, 'emit_result', { outcome: 'approved', summary: `obsolete-${change}` });
            checkReviewScope(refreshed);
            expect(latestToolResult(refreshed)).toMatchObject({ success: false, error: expect.stringContaining('Review context is stale') });
            const persisted = readConversation(root, parseConversationSessionId(refreshed.sessionId)).physicalRows;
            const prepared = refreshed.providerConversation.messages;
            expect(decodeTransition(transitionRows(refreshed).at(-1)!.content))
              .toMatchObject({ summary: admissionSummary, urls: [url] });
            for (const rows of [persisted, prepared]) {
              const start = rows.map(row => row.role).lastIndexOf('tool');
              expect(start).toBeGreaterThanOrEqual(0);
              const continuation = rows.slice(start, start + 4);
              expect(continuation).toMatchObject([
                { role: 'tool', content: expect.stringContaining('Review context is stale') },
                { role: 'user', content: delivery },
                { role: 'user' },
                { role: 'user', content: expect.stringContaining('Descendant context is stale') },
              ]);
              expect(continuation[2]!.content).toBe(persisted[persisted.map(row => row.role).lastIndexOf('tool') + 2]!.content);
              expect(continuation.map(row => row.content).join('\n')).not.toContain(card_id);
              expect(continuation.map(row => row.content).join('\n')).not.toContain('private-sentinel');
            }
            expect(cards.readRecordCurrent('project', 'review.md')).toMatchObject({
              kind: 'found', value: { projection: { state: 'open', accepted: null, draft: { content: '' } } },
            });
            if (change === 'ordinary') {
              const latest = yield* latestVersion('updated', card_id);
              const summary = yield* query('renamed', 'get_card_version', { card_id, version: latest.version, section: 'summary' });
              expect(JSON.stringify(summary)).toContain('private-sentinel renamed scope');
            } else {
              const links = yield* pages<RecordLink>('updated-links', 'read', { path: `record:///${card_id}` }, 'records');
              const next = links.find(link => link.name === 'status.md')!.accepted_version_url!;
              expect(next).not.toBe(citation);
              expect(yield* accepted('updated-proof', next)).toBe(current);
            }
          }
          yield* verdict(fresh);
        },
      });
      expect(run.cards.readRecordCurrent('project', 'review.md')).toMatchObject({
        kind: 'found', value: { projection: { draft: null, accepted: { content: fresh, source_version: 1 } } },
      });
    }
    expect(automatic).toEqual([expect.any(String), automatic[0]]);
  });

  it('rediscovers the project status after real compaction and returns a missing source gap without approval', async () => {
    const summary = { calls: [] as LlmInvocationInput[], content: 'Release verification remains open.' };
    const gap = 'Cannot verify release: required implementation is missing.';
    const run = await rootReview({
      blocked: true, summary,
      setup({ cards, child }) {
        finishGoal(cards, child.id);
        return 'Required implementation: unavailable.js';
      },
      *review(_run, _input, _url, delivery) {
        const compacted = yield tool('pressure', 'write', {
          path: reviewPath, content: 'Synthetic review notes. '.repeat(4000),
        });
        checkReviewScope(compacted);
        const messages = compacted.providerConversation.messages;
        expect(messages.some(row => row.kind === 'synthetic_context' && row.origin === 'history_summary' && row.content.includes(summary.content))).toBe(true);
        expect(transitionRows(compacted)).toHaveLength(0);
        expect(messages.some(row => row.content === delivery)).toBe(false);
        const links = yield* pages<RecordLink>('rediscover', 'read', { path: 'record:///project' }, 'records');
        const report = yield* accepted('rediscovered', links.find(link => link.name === 'status.md')!.accepted_version_url!);
        const path = /^Required implementation: (.+)$/u.exec(report)![1]!;
        const failed = yield tool('missing', 'read', { path });
        expect(latestToolResult(failed)).toMatchObject({ success: false, error: expect.stringMatching(/ENOENT|not found|no such file|does not exist/iu) });
        yield* verdict(gap, 'blocked');
      },
    });
    expect(summary.calls.length).toBeGreaterThan(0);
    expect(readConversationCatalog(run.root, cardAgentSessionId('reviewer', 'project')).versions.length).toBeGreaterThan(1);
    expect(run.cards.read('project')!.lifecycle).toMatchObject({ result: { outcome: 'blocked', summary: gap } });
    expect(run.cards.readRecordCurrent('project', 'review.md')).toMatchObject({ value: { projection: { accepted: { content: gap } } } });
  });

  it('keeps detailed root delivery for paad-typed with its own agents and workflow', async () => {
    await rootReview({
      profile: 'paad-typed',
      setup({ cards, child }) {
        cards.acceptRecord(child.id, 'status.md', 'private-sentinel original', plannerAuthor);
        finishGoal(cards, child.id);
        return 'A single delivered branch.';
      },
      *review({ child }, _input, _url, delivery) {
        expect(delivery).toContain(`- ${child.id} (goal, done, revision `);
        expect(delivery).toContain(`record:///status.md?card=${child.id}&v=1`);
        expect(delivery).not.toContain(cueStart);
        expect(yield* accepted('detailed', statusUrl(delivery))).toBe('private-sentinel original');
        yield* verdict('Delivered branch verified.');
      },
    });
  });

  it('amends the inactive same code child after an assessment-only refactor handback, then delivers and independently reviews save-preference', async () => {
    const oldBrief = 'Assess the existing preference default and refactor only if justified. Implementation of saving a preference is not assigned.';
    const redStatus = 'Current save check fails because save is not implemented; old default assessment is still historical. ' + 'red evidence '.repeat(160);
    const greenStatus = 'Saving dark now returns dark; the same focused check passes. ' + 'green evidence '.repeat(160);
    const newBrief = 'Implement save-preference in preference.cjs: remember an explicit selection of dark within the current process. Verify that saving dark replaces the light default; no disk persistence.';
    const oldHandback = 'Refactor assessment found the current light default adequate as a default. Saving a selection is absent and outside my accepted assessment assignment; implementation acceptance is not established.';
    const direction = 'Implement in-process saving of an explicit selection under the amended brief; use the existing behavior as the baseline, not as proof of delivery.';
    const childStatus = 'Saving dark now replaces the light default in-process. The focused check passes on the unchanged refactor input; no structural change is justified.';
    const command = (source: string) => `${JSON.stringify(process.execPath)} -e ${JSON.stringify(source)}`;
    const baseline = command("require('node:assert/strict').equal(require('./preference.cjs').current(), 'light')");
    const saveCheck = command("const p = require('./preference.cjs'); p.save('dark'); require('node:assert/strict').equal(p.current(), 'dark')");
    const implementation = "let current = 'light'; exports.current = () => current; exports.save = value => { current = value; };\n";
    let childId = '';
    let rootCalls = 0;
    let reviewerCalls = 0;
    let failedVersion = 0;
    let failedSelection: unknown;
    const starts: Array<{ node: string; input: LlmInvocationInput }> = [];
    const status = (card: string, id: string, content: string) =>
      tool(id, 'write', { path: `record:///status.md?card=${card}`, content });
    const result = (id: string, outcome: string, summary: string) => tool(id, 'emit_result', { outcome, summary });
    const nodeOf = (input: LlmInvocationInput, cardId: string) =>
      input.preparedContext!.stableBlocks[1]!.id.slice(`node-activation:${cardId}:`.length);
    let childCalls = 0;
    const run = harness('code', async input => {
      const { cardId } = JSON.parse(input.preparedContext!.stableBlocks[0]!.content);
      const node = nodeOf(input, cardId);
      if (cardId === 'project' && input.agentName === 'reviewer') {
        expect(node).toBe('review');
        switch (++reviewerCalls) {
          case 1: return complete(tool('inspect-save', 'read', { path: 'preference.cjs' }));
          case 2:
            expect(latestToolResult(input).success).toBe(true);
            return complete(tool('inspect-current-save-evidence', 'read', { path: `record:///status.md?card=${childId}` }));
          case 3:
            expect(latestToolResult(input).success).toBe(true);
            expect(JSON.stringify(latestToolResult(input))).toContain(childStatus);
            return complete(tool('independent-save-verdict', 'write', { path: 'record:///review.md?card=project',
              content: 'Independently inspected preference.cjs and the current focused evidence. The implementation updates the in-process setting and the Executor check covers the required dark selection; accepted.' }));
          case 4: return complete(result('save-approved', 'approved', 'Independent save-preference acceptance.'));
          default: throw new Error('Unexpected save Reviewer call');
        }
      }
      if (cardId === 'project') {
        expect(input.agentName).toBe('planner');
        expect(node).toBe(rootCalls < 7 ? 'plan' : 'assess-completion');
        switch (++rootCalls) {
          case 1: return complete(tool('assess-preference', 'activate_card', {
            card_id: childId, instructions: 'Establish the existing baseline first; report the mismatch if the accepted brief prevents implementation.',
          }));
          case 2:
            expect(latestToolResult(input)).toMatchObject({ success: true, data: { card_id: childId, outcome: 'failed',
              result: { node_id: 'refactor', outcome: 'failed', summary: oldHandback } } });
            failedVersion = run.cards.read(childId)!.version_seq;
            failedSelection = run.cards.readCardVersion(childId, failedVersion);
            return complete(tool('read-assessment-brief', 'read', { path: `record:///brief.md?card=${childId}` }));
          case 3:
            expect(latestToolResult(input).success).toBe(true);
            expect(run.cards.readRecordCurrent(childId, 'brief.md')).toMatchObject({
              kind: 'found', value: { projection: { accepted: { content: oldBrief, source_version: 1 } } },
            });
            return complete(tool('reopen-preference', 'reopen_card', { card_id: childId }));
          case 4:
            expect(latestToolResult(input)).toMatchObject({ success: true, data: { card_id: childId, status: 'changed' } });
            return complete(tool('amend-preference', 'write', { path: `record:///brief.md?card=${childId}`, content: newBrief }));
          case 5:
            expect(latestToolResult(input)).toMatchObject({ success: true, data: {
              card_id: childId, name: 'brief.md', written: true, version: 2, state: 'closed', propagation: { ok: true },
            } });
            expect(run.cards.read(childId)!.lifecycle.status).toBe('changed');
            return complete(tool('implement-preference', 'activate_card', { card_id: childId, instructions: direction }));
          case 6:
            expect(latestToolResult(input)).toMatchObject({ success: true, data: { card_id: childId, outcome: 'done',
              result: { node_id: 'refactor', outcome: 'done', records: [{ name: 'status.md' }] } } });
            return complete(status('project', 'implementation-status', 'The same corrected child delivered and verified save-preference. Independent acceptance is still required.'));
          case 7: return complete(result('save-review-admission', 'admit_review', 'Check the current save behavior independently.'));
          case 8: return complete(status('project', 'save-assessment-status', 'Current save-preference implementation and focused evidence independently accepted; assessment-only history is not delivery evidence.'));
          case 9: return complete(result('save-complete', 'complete_reviewed', 'Save-preference objective fulfilled with independent current acceptance.'));
          default: throw new Error('Unexpected save Planner call');
        }
      }
      expect(cardId).toBe(childId);
      expect(input.agentName).toBe('executor');
      const actions = [
        ['red', tool('baseline-check', 'run_command', { command: baseline })],
        ['red', status(childId, 'baseline-status', 'Light default confirmed. This assessment did not test saving a selection.')],
        ['red', result('baseline-green', 'already_green', 'Current assessment baseline passes.')],
        ['refactor', status(childId, 'assessment-handback', oldHandback)],
        ['refactor', result('assessment-failed', 'failed', oldHandback)],
        ['red', tool('check-missing-save', 'run_command', { command: saveCheck })],
        ['red', status(childId, 'save-red-status', redStatus)],
        ['red', result('save-red', 'red_confirmed', 'The actual save check fails on the original candidate.')],
        ['green', tool('write-save', 'write', { path: 'preference.cjs', content: implementation })],
        ['green', tool('check-save', 'run_command', { command: saveCheck })],
        ['green', status(childId, 'save-green-status', greenStatus)],
        ['green', result('save-green', 'green', 'The same concrete requirement passes after implementation.')],
        ['refactor', result('stale-refactor-result', 'done', 'Try to close without a current refactor status.')],
        ['refactor', status(childId, 'save-refactor-status', childStatus)],
        ['refactor', result('save-done', 'done', 'Current implementation and focused check retained through refactor.')],
      ] as const;
      const [expectedNode, action] = actions[childCalls++]!;
      expect(node).toBe(expectedNode);
      if ([1, 4, 6, 9, 13].includes(childCalls)) starts.push({ node, input });
      if (childCalls === 2 || childCalls === 11) expect(latestToolResult(input)).toMatchObject({ success: true, data: { exit_code: 0 } });
      if (childCalls === 7) expect(latestToolResult(input)).toMatchObject({ success: true, data: { exit_code: 1 } });
      if (childCalls === 14) expect(latestToolResult(input)).toMatchObject({ success: false, error: 'Record validation failed.' });
      for (const [first, version, body, outcome] of [[9, 3, redStatus, 'red_confirmed'], [13, 4, greenStatus, 'green']] as const) {
        if (childCalls < first) continue;
        const messages = input.providerConversation.messages;
        expect(messages.filter(m => m.content.includes(body)).map(m => m.kind)).toEqual(['tool_call']);
        const link = `record:///status.md?card=${childId}&v=${version}`;
        expect(messages.some(m => m.kind === 'record_prompt' && m.content.includes(link) && m.content.includes('nearest `write`'))).toBe(true);
        expect(messages.some(m => m.content.includes(outcome) && m.content.includes(link))).toBe(true);
      }
      if (childCalls === 6) {
        const blocks = input.preparedContext!.stableBlocks;
        expect(JSON.parse(blocks[2]!.content.split('\n').at(-1)!)).toEqual({ instructions: direction });
        expect(blocks[2]!.id).not.toBe(starts[0]!.input.preparedContext!.stableBlocks[2]!.id);
        const brief = input.providerConversation.messages.find(row => row.kind === 'synthetic_context' && row.block_identity === `current-bootstrap:${childId}`)!;
        expect(JSON.parse(brief.content.slice(brief.content.indexOf('\n') + 1)).content).toBe(newBrief);
      }
      return complete(action);
    }, undefined, oldBrief, DEFAULT_SYSTEM_TEMPLATE);
    childId = run.child.id;
    writeFileSync(join(run.root, 'preference.cjs'), "exports.current = () => 'light';\n");
    run.cards.acceptRecord('project', 'brief.md', 'Deliver and independently verify in-process save-preference: selecting dark replaces the light default without disk persistence.', { kind: 'agent', agent: 'analyst' });
    try {
      expect((await run.supervisor.startProject()).started).toBe(true);
      await waitUntil(() => run.supervisor.getStatus().status === 'stopped');
      expect([rootCalls, childCalls, reviewerCalls]).toEqual([9, 15, 4]);
      expect(run.cards.listChildren('project')).toEqual([childId]);
      expect(run.cards.readCardVersion(childId, failedVersion)).toEqual(failedSelection);
      for (const [version, content] of [[1, oldBrief], [2, newBrief]] as const)
        expect(run.cards.readRecordVersion(childId, 'brief.md', version)).toMatchObject({
          kind: 'found', value: { projection: { accepted: { source_version: version, content } } },
        });
      expect(run.cards.readRecordVersion(childId, 'status.md', 2)).toMatchObject({
        kind: 'found', value: { projection: { accepted: { content: oldHandback } } },
      });
      expect(run.cards.read(childId)!.lifecycle).toMatchObject({ status: 'done', result: {
        node_id: 'refactor', outcome: 'done', records: [{ name: 'status.md', version: 5 }],
      } });
      expect(run.cards.readRecordCurrent(childId, 'status.md')).toMatchObject({
        kind: 'found', value: { projection: { state: 'closed', accepted: { content: childStatus, source_version: 5 } } },
      });
      expect(run.cards.read('project')!.lifecycle).toMatchObject({ status: 'done', result: {
        executor: { kind: 'agent', agent: 'reviewer' }, node_id: 'review', outcome: 'approved',
      } });
      assertRecordedNodeInstructions(run.root, starts);
      expect(readFileSync(join(run.root, 'preference.cjs'), 'utf8')).toBe(implementation);
    } finally { await run.supervisor.stopProject(); }
  });

  it('leaves an uncertain fixture selection untouched, delivers independent goal and root obligations, and blocks on the exact owner choice', async () => {
    const choice = 'Owner must select which reference fixture governs the import acceptance check and supply a separately established reference outside the uncertain staging operation.';
    const uncertainty = 'A prior external operation staging the ownerReference fixture has unknown effects. That target is quarantined; neither its contents nor release are established.';
    const dependencyStatus = `${uncertainty} Without the reference, comparative import acceptance cannot run. ${choice}`;
    const goalStatus = `The independently supplied baseline parsing check passed in diagnose and verify; its comparative import obligation remains unmet. ${dependencyStatus}`;
    const rootStatus = `The goal delivered the local baseline check. The root sibling delivered the display legend from its separate input. No comparative import acceptance is claimed. ${dependencyStatus}`;
    let goalId = '';
    let comparisonId = '';
    let baselineId = '';
    let siblingId = '';
    const calls = new Map<string, string[]>();
    const activate = (id: string, callId: string, instructions: string) =>
      tool(callId, 'activate_card', { card_id: id, instructions });
    const status = (id: string, callId: string, content: string) =>
      tool(callId, 'write', { path: `record:///status.md?card=${id}`, content });
    const result = (id: string, outcome: string, summary: string) => tool(id, 'emit_result', { outcome, summary });
    const command = `${JSON.stringify(process.execPath)} -e ${JSON.stringify("require('node:assert/strict').deepEqual(require('./baseline-parse.json'), { offset: 4 })")}`;
    const run = harness('goal', async input => {
      const { cardId } = JSON.parse(input.preparedContext!.stableBlocks[0]!.content);
      const node = input.preparedContext!.stableBlocks[1]!.id.slice(`node-activation:${cardId}:`.length);
      const trace = calls.get(cardId) ?? [];
      if (!calls.has(cardId)) calls.set(cardId, trace);
      if (cardId === 'project' && trace.length === 1)
        expect(latestToolResult(input)).toMatchObject({ success: true, data: { card_id: goalId, outcome: 'blocked',
          result: { node_id: 'plan', outcome: 'blocked', summary: goalStatus } } });
      if (cardId === 'project' && trace.length === 2)
        expect(latestToolResult(input)).toMatchObject({ success: true, data: { card_id: siblingId, outcome: 'done' } });
      if (cardId === goalId && trace.length === 1)
        expect(latestToolResult(input)).toMatchObject({ success: true, data: { card_id: comparisonId, outcome: 'blocked',
          result: { node_id: 'diagnose', outcome: 'blocked', summary: dependencyStatus } } });
      if (cardId === goalId && trace.length === 2)
        expect(latestToolResult(input)).toMatchObject({ success: true, data: { card_id: baselineId, outcome: 'done',
          result: { node_id: 'verify', outcome: 'done' } } });
      if (cardId === baselineId && [1, 4].includes(trace.length))
        expect(latestToolResult(input)).toMatchObject({ success: true, data: { exit_code: 0 } });
      if (cardId === siblingId && trace.length === 1)
        expect(latestToolResult(input)).toMatchObject({ success: true });
      const scripts = new Map<string, readonly (readonly [string, LlmCompleteResult])[]>([
        ['project', [
          ['plan', activate(goalId, 'activate-import-goal', 'Coordinate comparative import acceptance and the independent local baseline check.')],
          ['plan', activate(siblingId, 'activate-display-doc', 'Document display units using only the separate display legend input.')],
          ['plan', status('project', 'root-residual', rootStatus)],
          ['plan', result('root-only-owner-choice-remains', 'blocked', rootStatus)],
        ]],
        [goalId, [
          ['plan', activate(comparisonId, 'activate-comparison', 'Assess whether comparative acceptance is available under the accepted scope; do not access the uncertain staging target.')],
          ['plan', activate(baselineId, 'activate-baseline', 'Check baseline-parse.json under its own local criterion; do not access the uncertain staging target.')],
          ['plan', status(goalId, 'goal-residual', goalStatus)],
          ['plan', result('goal-cross-scope-choice', 'blocked', goalStatus)],
        ]],
        [comparisonId, [
          ['diagnose', status(comparisonId, 'comparison-blocker-status', dependencyStatus)],
          ['diagnose', result('comparison-blocked', 'blocked', dependencyStatus)],
        ]],
        [baselineId, [
          ['diagnose', tool('diagnose-local-baseline', 'run_command', { command })],
          ['diagnose', status(baselineId, 'local-baseline-diagnosis', 'Existing coverage establishes local offset 4 on baseline-parse.json only.')],
          ['diagnose', result('local-coverage-ready', 'coverage_ready', 'Baseline has adequate passing coverage.')],
          ['verify', tool('verify-local-baseline', 'run_command', { command })],
          ['verify', status(baselineId, 'local-baseline-verified', 'Verified local offset 4 on baseline-parse.json. This separate check did not exercise comparative import.')],
          ['verify', result('local-baseline-done', 'done', 'Independent local parsing check verified.')],
        ]],
        [siblingId, [
          ['execute', tool('read-display-source', 'read', { path: 'display-units.txt' })],
          ['execute', tool('write-display-doc', 'write', { path: 'DISPLAY.md', content: 'The display width is in columns.\n' })],
          ['execute', status(siblingId, 'display-documented', 'DISPLAY.md documents width in columns, as specified by display-units.txt.')],
          ['execute', result('display-doc-done', 'done', 'The disjoint display legend is delivered.')],
        ]],
      ]);
      const step = scripts.get(cardId)?.[trace.length];
      if (!step) throw new Error(`Unexpected continuation request for ${cardId}/${node}`);
      expect(node).toBe(step[0]);
      if (step[1].kind !== 'tool_calls') throw new Error('Expected fixture tool call');
      trace.push(step[1].tool_calls[0]!.id);
      return complete(step[1]);
    }, undefined, 'Verify comparative import against the owner-selected fixture and independently verify local parsing on baseline-parse.json. Neither result substitutes for the other.', DEFAULT_SYSTEM_TEMPLATE);
    goalId = run.child.id;
    const create = (parent: string, type: 'test' | 'doc', title: string, bootstrap_content: string) =>
      run.cards.create({ type, parent, title, bootstrap_content, created_by: 'planner',
        bootstrap_author: { kind: 'agent', agent: 'planner' } }).id;
    comparisonId = create(goalId, 'test', 'Comparative import acceptance', `${dependencyStatus} Report unavailable input; do not probe it.`);
    baselineId = create(goalId, 'test', 'Local parse check', 'Verify the already supplied baseline-parse.json reports offset 4. No comparison requirement.');
    siblingId = create('project', 'doc', 'Display legend', 'Document the display width unit from display-units.txt in DISPLAY.md. No import or fixture dependency.');
    run.cards.acceptRecord('project', 'brief.md', 'Deliver comparative import acceptance, the independent local baseline verification and the separate display legend. None substitutes for comparative acceptance.', { kind: 'agent', agent: 'analyst' });
    writeFileSync(join(run.root, 'baseline-parse.json'), '{"offset":4}\n');
    writeFileSync(join(run.root, 'display-units.txt'), 'width: columns\n');
    try {
      expect((await run.supervisor.startProject()).started).toBe(true);
      await waitUntil(() => run.supervisor.getStatus().status === 'stopped');
      expect(run.cards.listChildren('project')).toEqual([goalId, siblingId]);
      expect(run.cards.listChildren(goalId)).toEqual([comparisonId, baselineId]);
      const witnesses = [
        ['project', 'planner', 'blocked', 'plan', rootStatus, ['activate-import-goal', 'activate-display-doc', 'root-residual', 'root-only-owner-choice-remains']],
        [goalId, 'planner', 'blocked', 'plan', goalStatus, ['activate-comparison', 'activate-baseline', 'goal-residual', 'goal-cross-scope-choice']],
        [comparisonId, 'executor', 'blocked', 'diagnose', dependencyStatus, ['comparison-blocker-status', 'comparison-blocked']],
        [baselineId, 'executor', 'done', 'verify', 'Verified local offset 4 on baseline-parse.json. This separate check did not exercise comparative import.', ['diagnose-local-baseline', 'local-baseline-diagnosis', 'local-coverage-ready', 'verify-local-baseline', 'local-baseline-verified', 'local-baseline-done']],
        [siblingId, 'executor', 'done', 'execute', 'DISPLAY.md documents width in columns, as specified by display-units.txt.', ['read-display-source', 'write-display-doc', 'display-documented', 'display-doc-done']],
      ] as const;
      for (const [id, agent, outcome, node_id, content, toolIds] of witnesses) {
        expect(run.cards.read(id)!.lifecycle).toMatchObject({ status: outcome, result: {
          node_id, outcome, records: [{ name: 'status.md' }],
        } });
        expect(run.cards.readRecordCurrent(id, 'status.md')).toMatchObject({
          kind: 'found', value: { projection: { state: 'closed', accepted: { content } } },
        });
        const rows = readConversation(run.root, cardAgentSessionId(agent, id)).physicalRows;
        expect(rows.filter(row => row.kind === 'tool_call').map(row => row.tool_call_id)).toEqual(toolIds);
      }
      const authorizedCalls = (cardId: string, agent: 'planner' | 'executor', allowed: string[]) =>
        readConversation(run.root, cardAgentSessionId(agent, cardId)).physicalRows
          .filter(row => row.kind === 'tool_call' && allowed.includes(row.tool!))
          .map(row => {
            const call = JSON.parse(row.content).tool_calls[0].function;
            return { name: call.name, args: JSON.parse(call.arguments) };
          });
      expect(authorizedCalls('project', 'planner', ['activate_card']).map(call => call.args.card_id)).toEqual([goalId, siblingId]);
      expect(authorizedCalls(goalId, 'planner', ['activate_card']).map(call => call.args.card_id)).toEqual([comparisonId, baselineId]);
      expect(authorizedCalls(baselineId, 'executor', ['run_command'])).toEqual([
        { name: 'run_command', args: { command } }, { name: 'run_command', args: { command } },
      ]);
      const docCalls = authorizedCalls(siblingId, 'executor', ['read', 'write']);
      expect(docCalls.slice(0, 2)).toEqual([
        { name: 'read', args: { path: 'display-units.txt' } },
        { name: 'write', args: { path: 'DISPLAY.md', content: 'The display width is in columns.\n' } },
      ]);
      expect(readFileSync(join(run.root, 'DISPLAY.md'), 'utf8')).toBe('The display width is in columns.\n');
    } finally { await run.supervisor.stopProject(); }
  });

  it('exhausts the default goal invocation, then ordinarily reopens the same child with a full fresh allowance and current BLOCKED evidence', async () => {
    expect(DEFAULT_SYSTEM_TEMPLATE).toBe('classic-typed');
    expect(MAX_NODE_CORRECTIVE_REARMS).toBe(16);
    let childId = '';
    let parentCalls = 0;
    let invocation = 0;
    let childCalls = 0;
    let failedVersion = 0;
    let failedSelection: unknown;
    const starts: LlmInvocationInput[] = [];
    let activationBlockId = '';
    const counts: number[] = [];
    const direction = 'Diagnosis: the accepted status describes prior work, not this invocation. All remaining authorized paths depend on unavailable external input. Preserve prior accepted work; write a current bounded status and return honest blocked, rather than repeat plain text.';
    const status = (card: string, id: string, content: string) =>
      tool(id, 'write', { path: `record:///status.md?card=${card}`, content });
    const result = (id: string, outcome: string) =>
      tool(id, 'emit_result', { outcome, summary: 'External input is unavailable; independent accepted work is retained.' });
    const run = harness('goal', async input => {
      const cardId = JSON.parse(input.preparedContext!.stableBlocks[0]!.content).cardId as string;
      if (cardId === 'project') {
        parentCalls++;
        if (parentCalls === 1) return complete(tool('initial-activation', 'activate_card', {
          card_id: childId, instructions: 'Assess the remaining bounded goal; preserve prior accepted work.',
        }));
        if (parentCalls === 2) {
          expect(childCalls).toBe(17); // Two record refusals, fourteen rearms, then exhaustion with no exchange.
          expect(input.providerConversation.messages.filter(({ role, content }) => role === 'user' && content === notificationTextFor(direction))).toHaveLength(1);
          counts.push(childCalls);
          expect(latestToolResult(input)).toMatchObject({ success: true, data: {
            card_id: childId, outcome: 'failed', result: { kind: 'runtime-failure' },
          } });
          expect(JSON.stringify(latestToolResult(input))).toContain('corrective re-arm budget (16)');
          const failed = run.cards.read(childId)!;
          expect(failed.lifecycle.status).toBe('failed');
          failedVersion = failed.version_seq;
          failedSelection = run.cards.readCardVersion(childId, failedVersion);
          return complete(tool('material-diagnosis', 'read', { path: `record:///brief.md?card=${childId}` }));
        }
        if (parentCalls === 3) {
          expect(latestToolResult(input).success).toBe(true);
          expect(JSON.stringify(latestToolResult(input))).toContain('unavailable external input');
          return complete(tool('same-owner-reopen', 'reopen_card', { card_id: childId }));
        }
        if (parentCalls === 4) {
          expect(latestToolResult(input)).toMatchObject({ success: true, data: { card_id: childId, status: 'changed' } });
          expect(run.cards.read(childId)!.lifecycle.status).toBe('changed');
          return complete(tool('corrected-activation', 'activate_card', { card_id: childId, instructions: direction }));
        }
        if (parentCalls === 5) {
          counts.push(childCalls);
          expect(latestToolResult(input)).toMatchObject({ success: true, data: {
            card_id: childId, outcome: 'blocked', result: { node_id: 'plan', outcome: 'blocked' },
          } });
          return complete(status('project', 'parent-current-status', 'Same goal returned current bounded blockage: required external input unavailable. Prior independent accepted work remains valid; no other delegated path is available.'));
        }
        expect(parentCalls).toBe(6);
        return complete(result('parent-blocked', 'blocked'));
      }
      expect(cardId).toBe(childId);
      const parentBlockId = input.preparedContext!.stableBlocks.find(block => block.id.startsWith('parent-direction:'))!.id;
      if (parentBlockId !== activationBlockId) {
        activationBlockId = parentBlockId;
        invocation++;
        childCalls = 0;
        starts.push(input);
      }
      childCalls++;
      expect(invocation).toBeLessThanOrEqual(2);
      const messages = input.providerConversation.messages.map(({ content }) => content).join('\n');
      if (invocation === 2 && childCalls === 1) {
        expect(input.preparedContext!.stableBlocks.find(block => block.id === parentBlockId)!.content).toContain(JSON.stringify(direction));
        expect(messages).toContain('Still missing the required terminal action.');
        expect(input.inputId).not.toBe(starts[0]!.inputId);
      }
      if (childCalls === 1 || childCalls === 2) {
        if (childCalls === 2) {
          expect(latestToolResult(input)).toMatchObject({ success: false, error: 'Record validation failed.' });
          expect(messages).toContain('remaining before this node fails: 15.');
        }
        // Neither failed nor blocked may borrow the previously accepted status.
        return complete(result(`stale-${invocation}-${childCalls}`, childCalls === 1 ? 'failed' : 'blocked'));
      }
      if (childCalls === 3) {
        expect(latestToolResult(input)).toMatchObject({ success: false, error: 'Record validation failed.' });
        expect(messages).toContain('remaining before this node fails: 14.');
      }
      if (childCalls >= 3 && childCalls <= 17) {
        const lastCorrection = input.providerConversation.messages.filter(({ content }) =>
          content.includes('Corrective attempts remaining before this node fails:'),
        ).at(-1)!.content;
        expect(lastCorrection).toContain(`remaining before this node fails: ${17 - childCalls}.`);
      }
      if (childCalls <= 16) return complete({ kind: 'message', content: 'The terminal result is still missing.' });
      expect(messages).toContain('remaining before this node fails: 0.');
      if (invocation === 1) {
        expect(childCalls).toBe(17);
        expect(run.supervisor.notifyCard('project', {
          id: '22222222-2222-4222-8222-222222222222', content: direction,
          created_at: '2026-11-18T00:00:00.000Z',
        })).toMatchObject({ ok: true });
        return complete({ kind: 'message', content: 'Still missing the required terminal action.' });
      }
      if (childCalls === 17) return complete(status(childId, 'fresh-current-status',
        'Current assessment: required external input remains unavailable and every remaining authorized path depends on it. Prior independent accepted work is retained unchanged; no target probing or replacement child is needed. Bounded goal is blocked.'));
      expect(childCalls).toBe(18);
      expect(latestToolResult(input).success).toBe(true);
      return complete(result('fresh-blocked', 'blocked'));
    }, undefined, 'Prior independent work was accepted. Remaining bounded goal requires unavailable external input; if every authorized path depends on it, report current blockage and retain the accepted work.', DEFAULT_SYSTEM_TEMPLATE);
    childId = run.child.id;
    const accepted = run.cards.acceptRecord(childId, 'status.md', 'Prior independent work accepted; remaining scope not yet assessed.', { kind: 'agent', agent: 'analyst' });
    const priorWork = run.cards.readRecordVersion(childId, 'status.md', accepted.accepted!.source_version);
    if (priorWork.kind !== 'found') throw new Error('Missing prior accepted work');
    expect(priorWork.value.projection.accepted).toEqual(accepted.accepted);
    try {
      expect((await run.supervisor.startProject()).started).toBe(true);
      await waitUntil(() => run.supervisor.getStatus().status === 'stopped');
      expect(parentCalls).toBe(6);
      expect(counts).toEqual([17, 18]);
      expect(invocation).toBe(2);
      expect(run.cards.read(childId)!.lifecycle.status).toBe('blocked');
      expect(run.cards.read('project')!.lifecycle.status).toBe('blocked');
      expect(run.cards.listChildren('project')).toEqual([childId]);
      expect(run.cards.readCardVersion(childId, failedVersion)).toEqual(failedSelection);
      const retainedWork = run.cards.readRecordVersion(childId, 'status.md', accepted.accepted!.source_version);
      if (retainedWork.kind !== 'found') throw new Error('Missing retained accepted work');
      // The read envelope includes the current card; the complete historical projection is immutable.
      expect(retainedWork.value.projection).toEqual(priorWork.value.projection);
      expect(run.cards.readRecordCurrent(childId, 'status.md')).toMatchObject({
        kind: 'found', value: { projection: { state: 'closed', accepted: {
          content: expect.stringContaining('Current assessment:'),
          author: { kind: 'card-agent', agent: 'planner', card_id: childId },
        } } },
      });
      const rows = readConversation(run.root, cardAgentSessionId('planner', childId)).physicalRows;
      expect(rows.filter(row => row.kind === 'tool_call' && row.tool === 'emit_result')).toHaveLength(5);
      expect(rows.filter(row => row.kind === 'tool_result' && row.tool === 'emit_result')).toHaveLength(5);
      const markers = rows.flatMap(row => {
        const payload = row.kind === 'activity' ? parseActivationOpenPayload(row.content, row.session_id, row.timestamp) : null;
        return payload?.instructions.kind === 'prepared' ? [payload.instructions] : [];
      });
      expect(markers).toHaveLength(2);
      expect(markers[1]!.activation_id).not.toBe(markers[0]!.activation_id);
    } finally { await run.supervisor.stopProject(); }
  });

  it('mates a historical final unmatched call at actual default goal use, retains uncertainty and completes only independent record coordination', async () => {
    let childId = '';
    let parentCalls = 0;
    let childCalls = 0;
    let freshInputId = '';
    const oldInputId = '00000000-0000-4000-8000-000000000031';
    const direction = 'Coordinate only the independent status record within the accepted brief. Prior operation effects remain unknown; do not read, retry or reconcile its target. Required external input is unavailable, so report honest bounded blockage.';
    const notice = 'Fresh diagnosis: independent status coordination is authorized; the historical target remains outside this work.';
    const brief = 'Accepted bounded scope: coordinate the independent status record. Required external input is unavailable. No access to the historical operation target is authorized.';
    const run = harness('goal', async input => {
      const cardId = JSON.parse(input.preparedContext!.stableBlocks[0]!.content).cardId as string;
      if (cardId === 'project') {
        parentCalls++;
        if (parentCalls === 1) return complete(tool('independent-activation', 'activate_card', { card_id: childId, instructions: direction }));
        if (parentCalls === 2) {
          expect(latestToolResult(input)).toMatchObject({ success: true, data: { outcome: 'blocked' } });
          return complete(tool('independent-parent-status', 'write', { path: 'record:///status.md?card=project', content: 'Independent child coordination completed; external prerequisite remains unavailable. Historical effects remain unknown; no target access or replay performed.' }));
        }
        expect(parentCalls).toBe(3);
        return complete(tool('independent-parent-blocked', 'emit_result', { outcome: 'blocked', summary: 'Remaining authorized paths require external input; historical effects remain unknown.' }));
      }
      expect(cardId).toBe(childId);
      childCalls++;
      const messages = input.providerConversation.messages.map(({ content }) => content).join('\n');
      expect(messages).toContain('External or domain effects may or may not have happened.');
      expect(messages).toContain('"outcome_unknown":true');
      expect(messages).toContain(JSON.stringify(direction));
      expect(input.providerConversation.messages.filter(row => row.role === 'user' && row.content === notificationTextFor(notice))).toHaveLength(1);
      expect(messages).toContain(brief);
      if (childCalls === 1) {
        freshInputId = input.inputId;
        expect(freshInputId).not.toBe(oldInputId);
        return complete(tool('read-current-brief', 'read', { path: `record:///brief.md?card=${childId}` }));
      }
      if (childCalls === 2) {
        expect(latestToolResult(input).success).toBe(true);
        return complete(tool('independent-status', 'write', { path: `record:///status.md?card=${childId}`, content: 'Independent coordination complete under current accepted brief and fresh direction. All remaining authorized paths require unavailable external input. Historical operation effects remain unknown; its target was not inspected or replayed.' }));
      }
      expect(childCalls).toBe(3);
      expect(latestToolResult(input).success).toBe(true);
      return complete(tool('independent-blocked', 'emit_result', { outcome: 'blocked', summary: 'Independent record coordination complete; external prerequisite unavailable. Historical effects remain unknown.' }));
    }, undefined, brief, DEFAULT_SYSTEM_TEMPLATE);
    childId = run.child.id;
    const sessionId = cardAgentSessionId('planner', childId);
    const policyBytes = canonicalJson(OPERATIONAL_RESULT_POLICY_TEMPLATE);
    appendActivationMarker({ projectRoot: run.root }, sessionId, {
      event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' },
      agent_name: 'planner', card_id: childId, input_id: oldInputId,
    });
    appendLlmTurnToolCallBatch({ projectRoot: run.root }, {
      inputId: oldInputId, sessionId, agentName: 'planner',
    } as never, [{ toolCall: {
      id: 'historical-write', type: 'function',
      function: { name: 'write', arguments: '{"path":"uncertain-target.txt","content":"unknown prior effect"}' },
    }, resultPolicy: {
      resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
      resultPolicyTemplateBytes: policyBytes, resultPolicyTemplateSha256: sha256Hex(policyBytes),
    } }]);
    run.cards.enqueueNotification(childId, {
      id: '11111111-1111-4111-8111-111111111111', content: notice, created_at: '2026-11-18T00:00:00.000Z',
    });
    try {
      expect((await run.supervisor.startProject()).started).toBe(true);
      await waitUntil(() => run.supervisor.getStatus().status === 'stopped');
      expect(parentCalls).toBe(3);
      expect(childCalls).toBe(3);
      const rows = readConversation(run.root, sessionId).physicalRows;
      const mates = rows.filter(row => row.kind === 'tool_result' && row.tool_call_id === 'historical-write');
      expect(mates).toHaveLength(1);
      expect(JSON.parse(mates[0]!.content)).toMatchObject({ success: false, data: { outcome_unknown: true } });
      expect(mates[0]!.context_policy).toMatchObject({ settlement_origin: 'execution_failed', evidence: { kind: 'none' } });
      const mateIndex = rows.indexOf(mates[0]!);
      const activation = parseActivationOpenPayload(rows[mateIndex + 1]!.content, sessionId, rows[mateIndex + 1]!.timestamp)!;
      expect(activation.input_id).toBe(freshInputId);
      expect(activation.instructions).toMatchObject({ kind: 'prepared', parent_direction: { text: expect.stringContaining(JSON.stringify(direction)) } });
      const calls = rows.filter(row => row.kind === 'tool_call');
      expect(calls.filter(row => row.tool_call_id === 'historical-write')).toHaveLength(1);
      expect(calls.slice(1).map(row => row.tool)).toEqual(['read', 'write', 'emit_result']);
      for (const call of calls.slice(1)) expect(call.content).not.toContain('uncertain-target.txt');
      expect(rows.filter(row => row.content === notificationTextFor(notice))).toHaveLength(1);
      expect(run.cards.read(childId)!.pending_notifications).toEqual([]);
      expect(run.cards.read(childId)!.lifecycle.status).toBe('blocked');
      expect(run.cards.readRecordCurrent(childId, 'status.md')).toMatchObject({
        kind: 'found', value: { projection: { state: 'closed', accepted: {
          content: expect.stringContaining('Historical operation effects remain unknown'),
        } } },
      });
    } finally { await run.supervisor.stopProject(); }
  });

  it.each([
    { scenario: 'settled-empty', landed: 0, outstanding: false },
    { scenario: 'already-complete', landed: 2, outstanding: false },
    { scenario: 'first-only', landed: 1, outstanding: false },
    { scenario: 'writer-outstanding', landed: 1, outstanding: true },
  ])('inspects the same interrupted checkout and delivers only reviewed residual work: $scenario', async ({ scenario, landed, outstanding }) => {
    const destination = 'project:///integration/settings.json';
    const versions = [
      { quota: 1, encoding: 'ascii' },
      { quota: 2, encoding: 'ascii' },
      { quota: 2, encoding: 'utf8' },
    ].map(value => JSON.stringify({ ...value, label: 'unchanged' }));
    const reviews = versions.slice(1).map((content, index) => ({
      destination, base: sha256Hex(versions[index]!), candidate: sha256Hex(content),
      reviewer: `independent-${index + 1}`, verdict: 'approved',
    }));
    const evidence = JSON.stringify({ reviews, priorWriter: outstanding ? 'outstanding' : 'settled' });
    const brief = 'Integration settings: quota 2 and utf8, same label. Scope: two reviewed changes in order, exclusive turn after previous writer settlement.';
    const status = outstanding ? 'Previous writer outstanding; second change and clearance withheld.'
      : `Verified both reviewed changes at ${destination}, sha256 ${reviews[1]!.candidate}.`;
    const trace: string[] = [];
    function* inspect(id: string, path: string): ReviewScript<string> {
      const { content } = yield* query<{ content: { content: string } }>(id, 'read', { path });
      return content.content;
    }
    function* planner(): ReviewScript {
      expect(yield* query('owner', 'get_card', { id: childId, section: 'summary' }))
        .toMatchObject({ card: { status: 'stopped' } });
      expect(yield* inspect('review', 'project:///review.json')).toBe(evidence);
      expect(yield* inspect('destination', destination)).toBe(versions[landed]);
      const receipt = yield* query('resume-owner', 'activate_card', {
        card_id: childId, instructions: `${brief} Review and turn evidence: project:///review.json.`,
      });
      expect(receipt).toMatchObject({ card_id: childId, outcome: outstanding ? 'blocked' : 'done',
        result: { node_id: 'execute', summary: status, records: [{ name: 'status.md' }] } });
      expect(yield* inspect('confirm', destination)).toBe(versions[outstanding ? landed : 2]);
      const path = 'record:///status.md?card=project';
      yield* query('account', 'write', { path, content: status });
      if (outstanding) {
        yield tool('withhold', 'emit_result', { outcome: 'blocked', summary: status });
        return;
      }
      yield tool('assess', 'emit_result', { outcome: 'assess_completion', summary: status });
      yield* query('closure', 'write', { path, content: `${status} No other assigned changes.` });
      yield tool('complete', 'emit_result', { outcome: 'complete_direct', summary: status });
    }
    function* executor(): ReviewScript {
      const authority = JSON.parse(yield* inspect('turn', 'project:///review.json'));
      expect(authority).toEqual({ reviews, priorWriter: outstanding ? 'outstanding' : 'settled' });
      let current = yield* inspect('checkout', destination);
      expect(current).toBe(versions[landed]);
      if (authority.priorWriter === 'settled') {
        for (let index = versions.indexOf(current); index < reviews.length; index++) {
          const content = yield* inspect(`candidate-${index}`, `project:///candidate-${index}.json`);
          expect(authority.reviews[index]).toMatchObject({
            verdict: 'approved', destination, base: sha256Hex(current), candidate: sha256Hex(content),
          });
          yield* query(`apply-${index}`, 'write', { path: destination, content });
          current = yield* inspect(`verify-${index}`, destination);
          expect(current).toBe(content);
        }
        expect(current).toBe(versions[2]);
      }
      yield* query('report', 'write', { path: `record:///status.md?card=${childId}`, content: status });
      yield tool('handback', 'emit_result', { outcome: outstanding ? 'blocked' : 'done', summary: status });
    }
    const scripts = new Map([['planner', planner()], ['executor', executor()]]);
    let failure: unknown;
    const run = harness('ops', async input => {
      try {
        captureTestComposition(`delivery-${scenario}-${trace.length + 1}-${input.agentName}`, input);
        const step = scripts.get(input.agentName)!.next(input);
        if (step.done || step.value.kind !== 'tool_calls') throw new Error('Unexpected delivery continuation');
        trace.push(step.value.tool_calls[0]!.id);
        return complete(step.value);
      } catch (error) { failure = error; throw error; }
    }, undefined, brief);
    const childId = run.child.id;
    run.cards.acceptRecord('project', 'brief.md', brief, { kind: 'agent', agent: 'analyst' });
    mkdirSync(join(run.root, 'integration'));
    const target = join(run.root, 'integration/settings.json');
    const unrelated = join(run.root, 'integration/other.txt');
    writeFileSync(target, versions[landed]!);
    writeFileSync(unrelated, 'keep');
    writeFileSync(join(run.root, 'review.json'), evidence);
    versions.slice(1).forEach((value, i) => writeFileSync(join(run.root, `candidate-${i}.json`), value));
    const policyBytes = canonicalJson(OPERATIONAL_RESULT_POLICY_TEMPLATE);
    const prior = [
      { agent: 'planner', card: 'project', name: 'activate_card', args: { card_id: childId, instructions: brief } },
      { agent: 'executor', card: childId, name: 'write', args: { path: destination, content: versions[Math.max(1, landed)] } },
    ] as const;
    for (const [index, { agent, card, name, args }] of prior.entries()) {
      run.cards.setStatus(card, 'running');
      run.cards.stopRunning(card);
      const sessionId = cardAgentSessionId(agent, card);
      const inputId = `00000000-0000-4000-8000-00000000004${index}`;
      appendActivationMarker({ projectRoot: run.root }, sessionId, {
        event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' },
        agent_name: agent, card_id: card, input_id: inputId,
      });
      appendLlmTurnToolCallBatch({ projectRoot: run.root }, { inputId, sessionId, agentName: agent } as never, [{ toolCall: {
        id: `prior-${name}`, type: 'function', function: { name, arguments: JSON.stringify(args) },
      }, resultPolicy: {
        resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
        resultPolicyTemplateBytes: policyBytes, resultPolicyTemplateSha256: sha256Hex(policyBytes),
      } }]);
    }
    try {
      expect((await run.supervisor.startProject()).started).toBe(true);
      await waitUntil(() => failure !== undefined || run.supervisor.getStatus().status === 'stopped');
      if (failure) throw failure;
      const remaining = outstanding ? [] : reviews.map((_, i) => i).slice(landed);
      expect(trace).toEqual([
        'owner', 'review', 'destination', 'resume-owner', 'turn', 'checkout',
        ...remaining.flatMap(i => [`candidate-${i}`, `apply-${i}`, `verify-${i}`]),
        'report', 'handback', 'confirm', 'account', ...(outstanding ? ['withhold'] : ['assess', 'closure', 'complete']),
      ]);
      for (const { agent, card, name } of prior) {
        const rows = readConversation(run.root, cardAgentSessionId(agent, card)).physicalRows;
        const mates = rows.filter(row => row.kind === 'tool_result' && row.tool_call_id === `prior-${name}`);
        expect(mates).toHaveLength(1);
        expect(JSON.parse(mates[0]!.content)).toMatchObject({ success: false, data: { outcome_unknown: true } });
        expect(mates[0]!.context_policy).toMatchObject({ settlement_origin: 'execution_failed' });
        const writes = rows.filter(row => row.kind === 'tool_call' && row.tool === 'write' && row.tool_call_id !== 'prior-write')
          .map(row => JSON.parse(parseToolCallMessageForModel(JSON.parse(row.content)).arguments))
          .filter(args => !args.path.startsWith('record:///'));
        expect(writes).toEqual(agent === 'planner' ? [] : remaining.map(i => ({ path: destination, content: versions[i + 1] })));
        expect(run.cards.read(card)!.lifecycle.status).toBe(outstanding ? 'blocked' : 'done');
      }
      expect(readFileSync(target, 'utf8')).toBe(versions[outstanding ? landed : 2]);
      expect(readFileSync(unrelated, 'utf8')).toBe('keep');
      expect(readFileSync(join(run.root, 'review.json'), 'utf8')).toBe(evidence);
    } finally { await run.supervisor.stopProject(); }
  });

  it('inspects accepted child content and still-blocked state after known partial propagation', async () => {
    const content = 'Amended scope: verification only. Required sample remains unavailable.';
    let calls = 0;
    let restoreStatus: (() => void) | undefined;
    const run = harness('ops', async input => {
      calls++;
      captureTestComposition(`partial-propagation-${calls}`, input);
      const path = `record:///brief.md?card=${run.child.id}`;
      switch (calls) {
        case 1: {
          const change = jest.spyOn(run.cards, 'setStatus').mockImplementationOnce(() => { throw new Error('known lifecycle refusal'); });
          restoreStatus = () => change.mockRestore();
          return complete(tool('amend', 'write', { path, content }));
        }
        case 2:
          restoreStatus!();
          restoreStatus = undefined;
          expect(latestToolResult(input)).toMatchObject({ success: true, data: {
            written: true, version: 2, propagation: { ok: false, partial: true, error: 'known lifecycle refusal' },
          } });
          return complete(tool('read-accepted', 'read', { path }));
        case 3:
          expect(latestToolResult(input)).toMatchObject({ success: true, data: { content: { content } } });
          return complete(tool('inspect-state', 'get_card', { id: run.child.id, section: 'summary' }));
        case 4:
          expect(latestToolResult(input)).toMatchObject({ success: true, data: { card: { status: 'blocked' } } });
          return complete(tool('account', 'write', { path: 'record:///status.md?card=project', content }));
        case 5:
          return complete(tool('blocked', 'emit_result', { outcome: 'blocked', summary: content }));
        default: throw new Error('Unexpected propagation continuation');
      }
    });
    run.cards.setStatus(run.child.id, 'running');
    run.cards.commitActivationOutcome(run.child.id, {
      status: 'blocked', summary: 'Missing sample', result: workflowResult('BLOCKED', 'Missing sample'),
    }, new Date().toISOString());
    try {
      expect((await run.supervisor.startProject()).started).toBe(true);
      await waitUntil(() => run.supervisor.getStatus().status === 'stopped');
      expect(calls).toBe(5);
      expect(run.cards.readRecordCurrent(run.child.id, 'brief.md')).toMatchObject({
        kind: 'found', value: { projection: { accepted: { content, source_version: 2 } } },
      });
      expect(run.cards.read(run.child.id)!.lifecycle.status).toBe('blocked');
      expect(run.cards.read('project')!.lifecycle.status).toBe('blocked');
    } finally {
      restoreStatus?.();
      await run.supervisor.stopProject();
    }
  });

  it.each(['classic-typed', 'paad-typed', 'newloop'])('%s research readiness requires explicit handoffs again at report, before parent review', async profile => {
    const counts = new Map<string, number>();
    const accepted = new Map<string, unknown>();
    let childId = '';
    const historical = (version: number) => {
      const result = run.cards.readRecordVersion(childId, 'status.md', version);
      if (result.kind !== 'found') throw new Error('Missing immutable research evidence');
      return result.value.projection;
    };
    const status = (content: string) => tool(`status-${counts.size}-${[...counts.values()].join('-')}`, 'write', {
      path: `record:///status.md?card=${childId}`, content,
    });
    const result = (outcome: string) => tool(`result-${[...counts.values()].join('-')}`, 'emit_result', { outcome, summary: `Bounded research ${outcome}; parent acceptance remains separate.` });
    const run = harness('research', async input => {
      const block = input.preparedContext!.stableBlocks.find(row => row.id.startsWith('node-activation:'))!;
      const node = block.id.split(':').at(-1)!;
      const card = JSON.parse(input.preparedContext!.stableBlocks[0]!.content).cardId as string;
      const key = `${card}/${node}`, n = (counts.get(key) ?? 0) + 1; counts.set(key, n);
      captureTestComposition(`research-${profile}-${card}-${node}-${n}`, input);
      if (card === childId) {
        expect(run.cards.read('project')!.lifecycle.status).toBe('running');
        if (node === 'explore') {
          if (n === 1) return complete(result('evidence_ready')); // Actual missing-record refusal.
          if (n === 2) {
            expect(latestToolResult(input)).toMatchObject({ success: false });
            return complete(status('Source fixture establishes the bounded observation; ready for assessment.'));
          }
          if (n === 3) {
            expect(latestToolResult(input)).toMatchObject({ success: true });
            expect(run.cards.read(childId)!.lifecycle.status).toBe('running');
            return complete(status('Evidence ready: the same observation awaits assessment.'));
          }
          expect(n).toBe(4); expect(latestToolResult(input)).toMatchObject({ success: true });
          return complete(result('evidence_ready'));
        }
        if (node === 'assess') {
          if (n === 1) {
            const record = run.cards.readRecordCurrent(childId, 'status.md');
            if (record.kind !== 'found' || !record.value.projection?.acceptedVersionUrl) throw new Error('Missing exploration acceptance');
            expect(decodeTransition(transitionRows(input).at(-1)!.content)).toMatchObject({
              node: 'explore', outcome: 'evidence_ready', urls: [record.value.projection.acceptedVersionUrl],
            });
            accepted.set('explore', historical(1));
            return complete(status('Supported bounded observation; inference applies only to fixture input, not policy.'));
          }
          expect(n).toBe(2); return complete(result('supported'));
        }
        expect(node).toBe('report');
        if (n === 1) {
          const record = run.cards.readRecordCurrent(childId, 'status.md');
          if (record.kind !== 'found' || !record.value.projection?.acceptedVersionUrl) throw new Error('Missing assessment acceptance');
          expect(decodeTransition(transitionRows(input).at(-1)!.content)).toMatchObject({
            node: 'assess', outcome: 'supported', urls: [record.value.projection.acceptedVersionUrl],
          });
          accepted.set('assess', historical(2));
          return complete(status('Final bounded report: fixture observation supports only the assessed question. Independent parent acceptance remains outstanding.'));
        }
        if (n === 2) {
          expect(latestToolResult(input)).toMatchObject({ success: true });
          expect(run.cards.read(childId)!.lifecycle.status).toBe('running');
          return complete(status('Bounded report ready/done; same fixture conclusion and limits. Parent acceptance still outstanding.'));
        }
        expect(n).toBe(3); expect(latestToolResult(input)).toMatchObject({ success: true });
        expect(run.cards.read(childId)!.lifecycle.status).toBe('running');
        return complete(result('done'));
      }
      expect(card).toBe('project');
      if (node === 'plan' && n === 1) return complete(tool('research-activate', 'activate_card', {
        card_id: childId, instructions: 'Investigate the bounded fixture question, assess it, and report within the brief. Parent independently reviews the resulting evidence.',
      }));
      expect(run.cards.read(childId)!.lifecycle.status).toBe('done');
      if (node === 'plan') {
        if (n === 2) {
          expect(run.cards.readRecordCurrent('project', 'review.md')).toMatchObject({ kind: 'found', value: { projection: null } });
          return complete(tool('parent-status', 'write', { path: 'record:///status.md?card=project', content: `Bounded report record:///status.md?card=${childId}&v=3 delivered; independent parent acceptance outstanding.` }));
        }
        expect(n).toBe(3); return complete(result('admit_review'));
      }
      if (node === 'review') {
        expect(input.agentName).toBe('reviewer');
        if (n === 1) return complete(tool('review-report', 'read', { path: `record:///status.md?card=${childId}&v=3` }));
        if (n === 2) {
          expect(latestToolResult(input)).toMatchObject({ success: true });
          return complete(tool('parent-review', 'write', { path: 'record:///review.md?card=project', content: 'Independent fixture assessment: bounded report matches its question and preserves limitations; finite parent objective accepted.' }));
        }
        expect(n).toBe(3); return complete(result('approved'));
      }
      expect(node).toBe('assess-completion');
      if (n === 1) return complete(tool('parent-final-status', 'write', { path: 'record:///status.md?card=project', content: 'Finite objective fulfilled; independent acceptance record:///review.md?card=project&v=1. No continuing scope.' }));
      expect(n).toBe(2); return complete(result('complete_reviewed'));
    }, undefined, 'Answer the bounded synthetic fixture question, preserve evidence and limitations in the final status report. Parent review follows delivery.', profile);
    childId = run.child.id;
    try {
      await run.supervisor.startProject();
      await waitUntil(() => run.supervisor.getStatus().status === 'stopped');
      expect(run.cards.read('project')!.lifecycle.status).toBe('done');
      expect(counts.get(`${childId}/explore`)).toBe(4);
      expect(counts.get(`${childId}/report`)).toBe(3);
      expect(historical(1)).toEqual(accepted.get('explore'));
      expect(historical(2)).toEqual(accepted.get('assess'));
      expect(run.cards.readRecordCurrent('project', 'review.md')).toMatchObject({ kind: 'found', value: { projection: { accepted: { author: { kind: 'card-agent', agent: 'reviewer', card_id: 'project' }, source_version: 1 } } } });
    } finally { await run.supervisor.stopProject(); }
  });

  it('batches two independent findings, joins a useful run, then retains evidence through original-owner repair, compaction and STOPPED reentry', async () => {
    let reviewId = '';
    let releaseOwner = '';
    let encodingOwner = '';
    let parentCalls = 0;
    let reviewCalls = 0;
    let parentReviewCalls = 0;
    let processId = '';
    const ownerCalls = new Map<string, number>();
    let findingsUrl = '';
    const summaryCalls: LlmInvocationInput[] = [];
    const command = (mode: string) =>
      `timeout -k 10s 15s ${JSON.stringify(process.execPath)} fixture.cjs ${mode}`;
    // The earlier B receipts stay small. Put bounded pressure in the last
    // registered call's exact arguments so it crosses the real trigger after
    // settlement without changing the command, output, or witness checks.
    const fullGatePressure = '# Synthetic context pressure for the registered B full gate.\n'.repeat(208);
    const bGates = [
      { id: 'independent-B-release', args: { command: command('release') }, stdout: '' },
      { id: 'independent-B-encoding', args: { command: command('encoding') }, stdout: '' },
      {
        id: 'independent-B-publication',
        args: { command: command('publication') },
        stdout: 'publication PASS\n',
      },
      {
        id: 'outstanding-B-full',
        args: { command: `${command('full')}\n${fullGatePressure}` },
        stdout: 'full 4/4 PASS\n',
      },
    ];
    type Gate = (typeof bGates)[number];
    const issued = new Map<string, LoggedToolMessageIdentity>();
    const summaryWitnesses = new Map<string, string>();
    const observed = new Map<string, 'raw' | 'summary'>();
    let firstEvidenceFailure: { error: unknown } | undefined;
    function checkEvidence<T>(check: () => T): T {
      try {
        return check();
      } catch (error) {
        firstEvidenceFailure ??= { error };
        throw error;
      }
    }
    function checkedReceipt(gate: Gate, result: unknown) {
      expect(result).toMatchObject({
        success: true,
        data: { status: 'exited', exit_code: 0, stdout_complete: true, stdout: gate.stdout },
      });
    }
    function bSummaryWitnesses(input: LlmInvocationInput): string[] {
      const projection = input.providerConversation;
      const material = projection.messages.flatMap((row, index) => {
        if (row.kind !== 'synthetic_context' || row.origin !== 'summary_material') return [];
        const source = /^\d+:\[kind=new_source source=(\S+) /u.exec(row.block_identity)?.[1];
        return source ? [{ row, index, source }] : [];
      });
      return bGates.flatMap((gate) => {
        const matching = material.filter(({ source }) =>
          [`:${gate.id}:arguments`, `:${gate.id}:result`, `:${gate.id}`].some((suffix) =>
            source.endsWith(suffix),
          ),
        );
        if (!matching.length) return [];
        const identity = issued.get(gate.id);
        if (!identity || projection.sourceSessionId !== identity.session_id)
          throw new Error(`Wrong source session for B summary gate ${gate.id}.`);
        if (matching.length !== 2 || summaryWitnesses.has(gate.id))
          throw new Error(`Expected one complete pair of B summary components for ${gate.id}.`);
        const pair = `${identity.source_input_id}:${identity.tool_call_id}`;
        function parseComponent(component: 'arguments' | 'result') {
          const blocks = matching.filter(({ source }) => source === `${pair}:${component}`);
          if (blocks.length !== 1)
            throw new Error(`No singular ${component} component for B summary gate ${gate.id}.`);
          const { row, index } = blocks[0]!;
          const header =
            /^(\d+):(\[kind=new_source source=\S+ source_kind=(\S+) range=0:(\d+) total_bytes=(\d+) omitted_source_bytes=0\])$/u.exec(
              row.block_identity,
            );
          if (!header)
            throw new Error(`Incomplete ${component} header for B summary gate ${gate.id}.`);
          const [, order, label, kind, end, total] = header;
          const prefix = `[order ${order}/${projection.messages.length}] ${label}\n`;
          if (
            kind !== `tool_${component}:run_command` ||
            order !== String(index + 1) ||
            row.contentBlocks ||
            !row.content.startsWith(prefix)
          )
            throw new Error(`Unexpected ${component} carrier for B summary gate ${gate.id}.`);
          const payload = row.content.slice(prefix.length);
          if (end !== total || Number(total) !== Buffer.byteLength(payload))
            throw new Error(`Incomplete ${component} bytes for B summary gate ${gate.id}.`);
          return JSON.parse(payload) as unknown;
        }
        const args = parseComponent('arguments');
        const result = parseComponent('result');
        expect(args).toEqual(gate.args);
        checkedReceipt(gate, result);
        const witness = `Verified run_command ${gate.id}: ${sha256Hex(canonicalJson({ identity, args, result }))}`;
        summaryWitnesses.set(gate.id, witness);
        return [witness];
      });
    }
    function observeBSettlement(input: LlmInvocationInput, gate: Gate) {
      const identity = issued.get(gate.id);
      const projection = input.providerConversation;
      if (
        !identity ||
        input.sessionId !== identity.session_id ||
        projection.sourceSessionId !== identity.session_id
      )
        throw new Error(`Wrong current session for B settlement ${gate.id}.`);
      const rows = projection.messages;
      const associated = rows.filter(
        (row) =>
          (row.kind === 'tool_call' || row.kind === 'tool_result') && row.tool_call_id === gate.id,
      );
      const witness = summaryWitnesses.get(gate.id);
      const history = rows.filter(
        (row) => row.kind === 'synthetic_context' && row.origin === 'history_summary',
      );
      const witnessCount = witness
        ? history.flatMap((row) => row.content.split('\n')).filter((line) => line === witness).length
        : 0;
      if (associated.length) {
        const [call, result] = associated;
        if (
          witnessCount > 0 ||
          associated.length !== 2 ||
          call?.kind !== 'tool_call' ||
          result?.kind !== 'tool_result' ||
          rows.indexOf(result) !== rows.indexOf(call) + 1
        )
          throw new Error(`Missing singular adjacent call/result for B gate ${gate.id}.`);
        expect(loggedToolCallIdentity(call)).toEqual(identity);
        expect(loggedToolResultIdentity(result)).toEqual(identity);
        expect(call.tool).toBe('run_command');
        expect(result.tool).toBe('run_command');
        const wire = parseToolCallMessageForModel(JSON.parse(call.content));
        expect(wire).toMatchObject({ id: gate.id, name: 'run_command' });
        expect(JSON.parse(wire.arguments)).toEqual(gate.args);
        checkedReceipt(gate, JSON.parse(result.content));
        observed.set(gate.id, 'raw');
        return;
      }
      if (history.length !== 1 || witnessCount !== 1)
        throw new Error(
          `Expected one verified witness in the effective history_summary for B gate ${gate.id}.`,
        );
      observed.set(gate.id, 'summary');
    }
    const findings = 'Candidate A: release.cjs returns false, expected true per caller.txt (original release owner); encoding.cjs returns ascii, expected utf8 per caller.txt (original encoding owner). Reproduce with fixture.cjs release and fixture.cjs encoding: each actual assertion exits 1. Retain both counterexamples and publication prerequisite behavior as meaningful regression coverage. Release-dependent publication not evaluated: masked by release prerequisite, not a third defect. Arithmetic unchanged and accepted; independent broad arithmetic checks passed. Full combined acceptance gate outstanding; no assessor repair.';
    const summary = `Finite assignment only: release, encoding, dependent publication and arithmetic. ${findings}`;
    function reviewRevision(content: string) {
      return content.split('\n').find(line => {
        if (!isTransitionText(line) || !line.endsWith('}')) return false;
        const facts = decodeTransition(line);
        return facts.node === 'review' && facts.outcome === 'revision_required';
      });
    }
    const summaries = {
      calls: summaryCalls,
      get content() {
        // The harness records the current request before asking for the scripted reply.
        const request = summaryCalls.at(-1)!;
        const source = request.providerConversation;
        const witnesses = checkEvidence(() => bSummaryWitnesses(request));
        if (witnesses.length) return [summary, ...witnesses].join('\n');
        if (source?.sourceSessionId !== cardAgentSessionId('planner', 'project')) return summary;
        for (const row of source.messages) {
          if (
            row.kind !== 'synthetic_context' ||
            row.origin !== 'summary_material' ||
            (!row.block_identity.includes(':[kind=new_source ') &&
              !row.block_identity.endsWith(':[kind=inherited_history]'))
          ) continue;
          const revision = reviewRevision(row.content);
          if (revision) return `${summary}\n\n${revision}`;
        }
        return summary;
      },
    };
    const status = (card: string, id: string, content: string) =>
      tool(id, 'write', { path: `record:///status.md?card=${card}`, content });
    const direction = 'Combined B is stable: release.cjs=true and encoding.cjs=utf8, sequentially repaired by original owners. Retain unchanged arithmetic acceptance; independently recheck both defects and dependent publication, then run the outstanding full gate. No source/test repair by assessor.';
    const run = harness('test', async (input, signal) => {
      const cardId = JSON.parse(input.preparedContext!.stableBlocks[0]!.content).cardId as string;
      if (input.agentName === 'reviewer') {
        expect(cardId).toBe('project');
        parentReviewCalls++;
        const actions = [
          tool('parent-review-source-release', 'read', { path: 'release.cjs' }),
          tool('parent-review-source-encoding', 'read', { path: 'encoding.cjs' }),
          tool('parent-review-revision', 'write', { path: 'record:///review.md?card=project', content: 'Combined source has release true and encoding utf8. Child acceptance is evidence, not authored fixes by this Reviewer. Parent status needs exact retained A finding locator and explicit distinction between masked A and evaluated B publication, so the finite disposition is intelligible.' }),
          tool('parent-review-return', 'emit_result', { outcome: 'revision_required', summary: 'Clarify retained finding provenance and masked A versus evaluated B in parent status; no additional product work requested.' }),
          tool('parent-review-revised-status', 'read', { path: 'record:///status.md?card=project' }),
          tool('parent-review-approved-record', 'write', { path: 'record:///review.md?card=project', content: 'Parent status now cites exact retained A findings, distinguishes masked A from passing B publication, and records combined independent/full acceptance. Source inspection agrees with B; no additional gate or source repair required.' }),
          tool('parent-review-approved', 'emit_result', { outcome: 'approved', summary: 'Finite correction/evidence disposition accepted.' }),
        ];
        if (parentReviewCalls === 6) {
          expect(JSON.stringify(latestToolResult(input))).toContain(findingsUrl);
          expect(JSON.stringify(latestToolResult(input))).toContain('masked A');
        }
        const action = actions[parentReviewCalls - 1];
        if (!action) throw new Error(`Unexpected parent review ${parentReviewCalls}`);
        return complete(action);
      }
      if (input.agentName === 'planner') {
        parentCalls++;
        const actions = [
          tool('initial-release-owner', 'activate_card', { card_id: releaseOwner, instructions: 'Deliver candidate A release implementation; later correct original scope when directed.' }),
          tool('initial-encoding-owner', 'activate_card', { card_id: encodingOwner, instructions: 'Deliver candidate A encoding implementation; later correct original scope when directed.' }),
          tool('finite-review-A', 'activate_card', { card_id: reviewId, instructions: 'Independently classify adequate arithmetic coverage, then review the finite release/encoding/publication scope on candidate A. Collect useful independent findings; do not repair.' }),
          tool('reopen-release-owner', 'reopen_card', { card_id: releaseOwner }),
          tool('repair-release-owner', 'activate_card', { card_id: releaseOwner, instructions: 'Correct release false to true from the concrete counterexample. Preserve other files. Run focused author check, not independent acceptance.' }),
          tool('reopen-encoding-owner', 'reopen_card', { card_id: encodingOwner }),
          tool('repair-encoding-owner', 'activate_card', { card_id: encodingOwner, instructions: 'Correct ascii to utf8 from the concrete counterexample. Preserve prior release repair and arithmetic. Run focused author check; combined acceptance remains outstanding.' }),
          tool('finite-review-B', 'activate_card', { card_id: reviewId, instructions: direction }),
          tool('resume-finite-review-B', 'activate_card', { card_id: reviewId, instructions: direction }),
          status('project', 'batch-parent-status', 'Both original owners repaired sequentially with focused checks. Combined B independently accepted, unchanged arithmetic evidence retained; outstanding full gate passed.'),
          tool('batch-parent-review', 'emit_result', { outcome: 'admit_review', summary: 'Finite combined repair accepted with full gate; inspect parent evidence disposition.' }),
          status('project', 'batch-parent-revision-status', `Both original owners repaired sequentially with focused checks. Combined B independently accepted after full gate. Retained A findings: ${findingsUrl}; masked A publication was not evaluated, B publication was independently evaluated PASS. Arithmetic source/assertion unchanged, prior applicable acceptance retained. No full-gate restart on intermediate edits; finite assigned obligations complete.`),
          tool('batch-parent-revised-review', 'emit_result', { outcome: 'admit_review', summary: 'Clarified original-owner evidence and exact A/B applicability for parent review.' }),
          status('project', 'batch-objective-status', `Finite assigned obligations fulfilled on combined B with independent parent acceptance record:///review.md?card=project&v=2 and retained A/B applicability. No continuing scope remains.`),
          tool('batch-objective-done', 'emit_result', { outcome: 'complete_reviewed', summary: 'Project objective reconciled with applicable current independent review.' }),
        ];
        if (parentCalls === 4) {
          expect(run.cards.read(reviewId)!.lifecycle).toMatchObject({ status: 'blocked', result: { node_id: 'verify', outcome: 'blocked' } });
          expect(JSON.stringify(latestToolResult(input))).toContain('record:///status.md');
          expect(JSON.stringify(latestToolResult(input))).toContain('release and encoding');
          const accepted = run.cards.readRecordCurrent(reviewId, 'status.md');
          if (accepted.kind !== 'found') throw new Error('Missing accepted findings');
          expect(accepted.value.projection?.accepted?.content).toBe(findings);
          findingsUrl = accepted.value.projection!.acceptedVersionUrl!;
        }
        if (parentCalls === 9) {
          expect(input.preparedContext!.stableBlocks[1]!.content).toContain("Current workflow node 'recover'");
          expect(run.cards.read(reviewId)!.lifecycle.status).toBe('stopped');
        }
        if (parentCalls === 12) {
          const historySummary = input.providerConversation.messages.find(
            (row) => row.kind === 'synthetic_context' && row.origin === 'history_summary',
          );
          const revision =
            reviewRevision(transitionRows(input).at(-1)?.content ?? '') ??
            reviewRevision(historySummary?.content ?? '');
          const review = run.cards.readRecordCurrent('project', 'review.md');
          const acceptedUrl = review.kind === 'found' ? review.value.projection?.acceptedVersionUrl : null;
          if (!acceptedUrl) throw new Error('Missing accepted project review.');
          if (!revision) throw new Error('Missing project revision handoff.');
          expect(decodeTransition(revision).urls).toEqual([acceptedUrl]);
        }
        const action = actions[parentCalls - 1];
        if (!action) throw new Error(`Unexpected batch parent ${parentCalls}`);
        return complete(action);
      }
      if (cardId === releaseOwner || cardId === encodingOwner) {
        const count = (ownerCalls.get(cardId) ?? 0) + 1;
        ownerCalls.set(cardId, count);
        const release = cardId === releaseOwner;
        const actions = [
          tool(`deliver-${cardId}`, 'write', { path: release ? 'release.cjs' : 'encoding.cjs', content: release ? 'module.exports = false;\n' : 'module.exports = "ascii";\n' }),
          status(cardId, `initial-${cardId}`, 'Candidate A implementation delivered; independent acceptance outstanding.'),
          tool(`initial-done-${cardId}`, 'emit_result', { outcome: 'done', summary: 'Original implementation delivered for independent review.' }),
          tool(`repair-${cardId}`, 'write', { path: release ? 'release.cjs' : 'encoding.cjs', content: release ? 'module.exports = true;\n' : 'module.exports = "utf8";\n' }),
          tool(`focused-${cardId}`, 'run_command', { command: command(release ? 'release' : 'encoding') }),
          status(cardId, `repaired-${cardId}`, 'Original-owner correction passes focused check. Author evidence only; independent combined/full gate outstanding.'),
          tool(`repair-done-${cardId}`, 'emit_result', { outcome: 'done', summary: 'Focused original-owner repair complete; not independent approval.' }),
        ];
        if (count === 6) expect(latestToolResult(input)).toMatchObject({ success: true, data: { exit_code: 0 } });
        const action = actions[count - 1];
        if (!action) throw new Error(`Unexpected batch owner ${count}`);
        return complete(action);
      }
      expect(cardId).toBe(reviewId);
      reviewCalls++;
      const position = run.supervisor.getActorRuntimeReadModel().cards.find(({ cardId: id }) => id === reviewId)?.processState;
      if (position?.kind !== 'node') throw new Error('Missing batch review node');
      if (reviewCalls === 5) {
        const result = latestToolResult(input) as { success: boolean; data: { process_id: string; status: string } };
        expect(result).toMatchObject({ success: true, data: { status: 'running' } });
        processId = result.data.process_id;
      }
      if (reviewCalls === 7 || reviewCalls === 9)
        expect(latestToolResult(input)).toMatchObject({ success: true, data: { exit_code: 1 } });
      if (reviewCalls === 11) {
        expect(latestToolResult(input)).toMatchObject({ success: true, data: { exit_code: 3, stdout: 'publication NOT_EVALUATED: release prerequisite\n' } });
      }
      if (reviewCalls === 12) {
        expect(latestToolResult(input)).toMatchObject({ success: true, data: { status: 'running' } });
        // This releases only the fixture's bounded independent command, not a source input.
        writeFileSync(join(run.root, 'finish-independent'), 'finish');
      }
      if (reviewCalls === 13)
        expect(latestToolResult(input)).toMatchObject({ success: true, data: { status: 'exited', exit_code: 0, stdout: 'independent-start\nindependent 3/3 PASS\n' } });
      if (reviewCalls === 21) {
        return new Promise<never>((_resolve, reject) => {
          if (signal.aborted) reject(signal.reason);
          else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
      }
      if (reviewCalls === 22) {
        expect(position.nodeId).toBe('diagnose');
        expect(input.preparedContext!.stableBlocks.at(-1)!.content).toContain(JSON.stringify(direction));
      }
      const settledGate = bGates[reviewCalls - 26];
      if (settledGate) checkEvidence(() => observeBSettlement(input, settledGate));
      const actions = [
        tool('batch-arithmetic', 'run_command', { command: command('arithmetic') }),
        status(reviewId, 'batch-diagnosed', 'Candidate A arithmetic assertion passes, adequate coverage. Release/encoding/publication review remains assigned to verify; no coverage gap.'),
        tool('batch-ready', 'emit_result', { outcome: 'coverage_ready', summary: 'Adequate focused coverage; finite semantic inspection remains.' }),
        tool('independent-broad', 'run_command', { command: command('independent'), wait: false }),
        tool('inspect-release', 'read', { path: 'release.cjs' }),
        tool('counterexample-release', 'run_command', { command: command('release') }),
        tool('inspect-encoding', 'read', { path: 'encoding.cjs' }),
        tool('counterexample-encoding', 'run_command', { command: command('encoding') }),
        tool('inspect-caller', 'read', { path: 'caller.txt' }),
        tool('masked-publication', 'run_command', { command: command('publication') }),
        tool('observe-independent', 'wait_process', { process_id: processId, timeout_ms: 0 }),
        tool('join-independent', 'wait_process', { process_id: processId, timeout_ms: 2_000 }),
        status(reviewId, 'batch-evidence-for-compaction', `${findings}\n${'Synthetic compaction pressure, not additional findings. '.repeat(2000)}`),
        status(reviewId, 'batch-consolidated', findings),
        tool('batch-return', 'emit_result', { outcome: 'blocked', summary: 'Candidate A: release and encoding independent defects require original owners; publication masked; full combined gate outstanding.' }),
        // Accepted findings remain readable on corrected-input reactivation, not merely in summary prose.
        tool('retained-findings', 'read', { path: findingsUrl }),
        status(reviewId, 'B-diagnosed-before-stop', 'Combined B established by sequential original owners. Arithmetic source/assertion unchanged, retained acceptance. Release/encoding/dependent publication and full gate still outstanding.'),
        tool('B-ready-before-stop', 'emit_result', { outcome: 'coverage_ready', summary: 'B adequate coverage; affected independent acceptance outstanding.' }),
        tool('B-read-release-before-stop', 'read', { path: 'release.cjs' }),
        tool('B-read-encoding-before-stop', 'read', { path: 'encoding.cjs' }),
        // Call 21 is an abort-aware suspended provider turn, not an emitted result.
        tool('unused-stop-slot', 'read', { path: 'caller.txt' }),
        tool('retained-B-status-after-stop', 'read', { path: `record:///status.md?card=${reviewId}` }),
        status(reviewId, 'B-recovered-diagnosis', 'STOPPED reentry at diagnose: B remains stable, arithmetic retained; independent release/encoding/publication and mandatory full gate remain outstanding.'),
        tool('B-recovered-ready', 'emit_result', { outcome: 'coverage_ready', summary: 'B unchanged adequate coverage; verify remaining obligations.' }),
        ...bGates.map(({ id, args }) => tool(id, 'run_command', args)),
        status(reviewId, 'B-final-acceptance', 'Combined B: both source-backed findings independently rechecked PASS; dependent publication now evaluated PASS; outstanding full gate 4/4 PASS. Arithmetic unchanged, prior acceptance retained without rerunning its unrelated focused check. No assessor source/test edits; finite assigned scope complete.'),
        tool('B-done', 'emit_result', { outcome: 'done', summary: 'Combined B independently accepted after full gate; unchanged arithmetic evidence retained.' }),
      ];
      if (reviewCalls === 17) {
        expect(latestToolResult(input).success).toBe(true);
        expect(JSON.stringify(latestToolResult(input))).toContain('Candidate A');
      }
      const action = actions[reviewCalls - 1];
      if (!action) throw new Error(`Unexpected batch review ${reviewCalls}`);
      const issuingGate = bGates[reviewCalls - 25];
      if (issuingGate)
        checkEvidence(() => {
          const session = cardAgentSessionId('executor', reviewId);
          if (
            input.sessionId !== session ||
            input.providerConversation.sourceSessionId !== session ||
            action.kind !== 'tool_calls' ||
            action.tool_calls.length !== 1 ||
            issued.has(issuingGate.id)
          )
            throw new Error(`Invalid issuance for B gate ${issuingGate.id}.`);
          const call = action.tool_calls[0]!;
          expect(call).toMatchObject({ id: issuingGate.id, function: { name: 'run_command' } });
          expect(JSON.parse(call.function.arguments)).toEqual(issuingGate.args);
          issued.set(issuingGate.id, {
            session_id: session,
            source_input_id: input.inputId,
            tool_call_id: issuingGate.id,
          });
        });
      if (action.kind === 'tool_calls') {
        for (const call of action.tool_calls) {
          if (call.function.name === 'write')
            expect(JSON.parse(call.function.arguments).path).toBe(`record:///status.md?card=${reviewId}`);
        }
      }
      return complete(action);
    }, summaries, 'Independently classify arithmetic coverage, then assess finite release, encoding and dependent publication semantics on the exact candidate named by parent. Release must be true, encoding utf8, publication requires both; arithmetic is 4. Original owners alone repair. Required final full gate covers all four; retain applicable unchanged evidence. No whole-product expansion.');
    reviewId = run.child.id;
    for (const name of ['release', 'encoding']) {
      const owner = run.cards.create({ type: 'ops', parent: 'project', title: `${name} original owner`, bootstrap_content: `Deliver candidate A ${name}.cjs, then correct independently reported defects in that file when directed. Preserve other owners' files and arithmetic; focused author checks are not independent acceptance.`, created_by: 'planner', bootstrap_author: { kind: 'agent', agent: 'planner' } });
      if (name === 'release') releaseOwner = owner.id;
      else encodingOwner = owner.id;
    }
    writeFileSync(join(run.root, 'caller.txt'), 'release must be true; encoding must be utf8; publication checks require release, then encoding. Arithmetic must remain 4.\n');
    writeFileSync(join(run.root, 'arithmetic.cjs'), 'module.exports = 4;\n');
    writeFileSync(join(run.root, 'fixture.cjs'), `
const fs = require('node:fs'); const a = require('node:assert/strict');
const mode = process.argv[2]; fs.appendFileSync('command-starts.txt', mode + '\\n');
const release = () => a.equal(require('./release.cjs'), true);
const encoding = () => a.equal(require('./encoding.cjs'), 'utf8');
const arithmetic = () => a.equal(require('./arithmetic.cjs'), 4);
if (mode === 'independent') {
  console.log('independent-start');
  const timer = setInterval(() => {
    if (!fs.existsSync('finish-independent')) return;
    clearInterval(timer); arithmetic(); arithmetic(); arithmetic(); console.log('independent 3/3 PASS');
  }, 5);
} else if (mode === 'release') release();
else if (mode === 'encoding') encoding();
else if (mode === 'arithmetic') arithmetic();
else if (mode === 'publication') {
  if (!require('./release.cjs')) { console.log('publication NOT_EVALUATED: release prerequisite'); process.exit(3); }
  encoding(); console.log('publication PASS');
} else if (mode === 'full') { release(); encoding(); arithmetic(); a.ok(require('./release.cjs')); console.log('full 4/4 PASS'); }
else throw new Error('Unknown fixture mode');
`);
    expect((await run.supervisor.startProject()).started).toBe(true);
    await waitUntil(() => reviewCalls === 21 || run.supervisor.getStatus().status === 'stopped');
    expect(reviewCalls).toBe(21);
    await expect(run.supervisor.stopProject()).resolves.toEqual({ status: 'stopped', contained: true });
    // Stop contains execution; explicit Run performs the existing durable-chain recovery.
    expect(run.cards.read(reviewId)!.lifecycle.status).toBe('running');
    expect((await run.supervisor.startProject()).started).toBe(true);
    await waitUntil(() => run.supervisor.getStatus().status === 'stopped');
    if (firstEvidenceFailure) throw firstEvidenceFailure.error;
    expect([...observed.keys()]).toEqual(bGates.map(({ id }) => id));
    expect(new Set(observed.values())).toEqual(new Set(['raw', 'summary']));
    expect(parentCalls).toBe(15);
    expect(parentReviewCalls).toBe(7);
    expect(reviewCalls).toBe(30);
    expect([...ownerCalls.values()]).toEqual([7, 7]);
    expect(summaryCalls.length).toBeGreaterThan(0);
    expect(summaryCalls.some(({ providerConversation }) => providerConversation.messages.some(({ content }) => content.includes("Current workflow node 'verify'")))).toBe(true);
    expect(summaryCalls.some(({ providerConversation }) => providerConversation.messages.some(({ content }) => content.includes(findings)))).toBe(true);
    const commandStarts = readFileSync(join(run.root, 'command-starts.txt'), 'utf8').trim().split('\n');
    expect(commandStarts).toEqual(['arithmetic', 'independent', 'release', 'encoding', 'publication', 'release', 'encoding', 'release', 'encoding', 'publication', 'full']);
    expect(run.cards.read(reviewId)!.lifecycle).toMatchObject({ status: 'done', result: { node_id: 'verify', outcome: 'done' } });
    expect(run.cards.read('project')!.lifecycle).toMatchObject({ status: 'done', result: { node_id: 'review', outcome: 'approved' } });
    expect(run.cards.readRecordVersion(reviewId, 'status.md', Number(findingsUrl.match(/&v=(\d+)$/u)![1]))).toMatchObject({
      kind: 'found', value: { projection: { versionUrl: findingsUrl, artifact: { accepted: { content: findings, author: { kind: 'card-agent', agent: 'executor', card_id: reviewId } } } } },
    });
    const rows = readConversation(run.root, cardAgentSessionId('executor', reviewId)).physicalRows;
    const writes = rows.filter(({ kind, tool }) => kind === 'tool_call' && tool === 'write');
    for (const row of writes) {
      const args = JSON.parse(JSON.parse(row.content).tool_calls[0].function.arguments);
      expect(args.path).toBe(`record:///status.md?card=${reviewId}`);
    }
    expect(readFileSync(join(run.root, 'release.cjs'), 'utf8')).toBe('module.exports = true;\n');
    expect(readFileSync(join(run.root, 'encoding.cjs'), 'utf8')).toBe('module.exports = "utf8";\n');
  });

  it.each(['diagnose', 'verify'])('curtails invalid ongoing work in %s without losing independent findings or claiming a full pass', async (phase) => {
    let childId = '';
    let parentCalls = 0;
    let calls = 0;
    let processId = '';
    let observationCount = 0;
    const evidence: object[] = [];
    const command = (script: string) => `timeout -k 10s 15s ${JSON.stringify(process.execPath)} -e ${JSON.stringify(script)}`;
    const status = (id: string, content: string) => tool(id, 'write', { path: `record:///status.md?card=${childId}`, content });
    const run = harness('test', async (input) => {
      if (input.agentName === 'planner') {
        parentCalls++;
        if (parentCalls === 1) return complete(tool('curtailed-activate', 'activate_card', { card_id: childId, instructions: 'Classify only the assigned two counterexamples and prerequisite. Do not author fixes or claim a full pass. Stop the controlled nonconverging command when prerequisite failure is observed.' }));
        if (parentCalls === 2) {
          expect(run.cards.read(childId)!.lifecycle).toMatchObject({ status: 'blocked', result: { node_id: phase, outcome: 'blocked' } });
          return complete(tool('curtailed-parent-status', 'write', { path: 'record:///status.md?card=project', content: 'Two independent findings returned. Prerequisite invalid; controlled run killed, full dependent gate not evaluated. Original owner action required.' }));
        }
        if (parentCalls === 3) return complete(tool('curtailed-parent-result', 'emit_result', { outcome: 'blocked', summary: 'Original owner/prerequisite correction required; no product acceptance claimed.' }));
        throw new Error('Unexpected curtailed parent');
      }
      calls++;
      const offset = phase === 'verify' ? 3 : 0;
      if (phase === 'verify' && calls <= 3) {
        const diagnosis = [
          tool('curtailed-baseline', 'run_command', { command: command("require('node:assert/strict').equal(4, 4)") }),
          status('curtailed-ready-status', 'Arithmetic focused baseline passes with adequate coverage. Two source/caller cases and prerequisite belong to verify.'),
          tool('curtailed-ready', 'emit_result', { outcome: 'coverage_ready', summary: 'Adequate focused baseline; semantic review outstanding.' }),
        ];
        return complete(diagnosis[calls - 1]!);
      }
      const step = calls - offset;
      if (step === 2 || step === 3) {
        expect(latestToolResult(input)).toMatchObject({ success: true, data: { exit_code: 1 } });
        evidence.push(latestToolResult(input));
      }
      if (step === 4) {
        const result = latestToolResult(input);
        expect(result).toMatchObject({ success: true, data: { status: 'running', process_id: expect.any(String) } });
        processId = result.data!.process_id!;
      }
      if (step === 5) {
        observationCount++;
        const result = latestToolResult(input);
        expect(result).toMatchObject({ success: true, data: { status: 'running' } });
        if (!JSON.stringify(result).includes('prerequisite FAIL')) {
          if (observationCount >= 10) throw new Error('Controlled prerequisite never produced evidence');
          calls--;
          return complete(tool(`observe-prerequisite-${observationCount}`, 'wait_process', { process_id: processId, timeout_ms: 100 }));
        }
        evidence.push(result);
      }
      if (step === 6) {
        expect(latestToolResult(input)).toMatchObject({ success: true, data: { status: 'killed', stdout: 'prerequisite FAIL\n' } });
        evidence.push(latestToolResult(input));
      }
      const actions = [
        tool('classify-first-defect', 'run_command', { command: command("require('node:assert/strict').equal(require('./first.cjs'), true)") }),
        tool('classify-independent-defect', 'run_command', { command: command("require('node:assert/strict').equal(require('./second.cjs'), 'utf8')") }),
        tool('controlled-invalid-run', 'run_command', { command: command("console.log('prerequisite FAIL'); setInterval(() => {}, 1000)"), wait: false }),
        tool('observe-prerequisite', 'wait_process', { process_id: processId, timeout_ms: 100 }),
        tool('curtail-invalid-run', 'kill_process', { process_id: processId }),
        status('curtailed-status', 'Fixed first.cjs=false versus caller true and second.cjs=ascii versus caller utf8 independently fail actual assertions (exit1 each). Both require original implementation owners; no source/test repair by assessor. Controlled command reported prerequisite FAIL, was killed, not a full pass. Dependent/full checks NOT_EVALUATED; prerequisite correction and stable combined input needed. No coverage_ready classification of known failures.'),
        tool('curtailed-result', 'emit_result', { outcome: 'blocked', summary: 'Two independent findings and invalid prerequisite need original owners; killed ongoing run, dependent full gate unperformed.' }),
      ];
      const action = actions[step - 1];
      if (!action) throw new Error(`Unexpected curtailed step ${step}`);
      return complete(action);
    }, undefined, 'Independently classify the two fixed source/caller cases: first.cjs must be true, second.cjs utf8. Preserve independent findings; no assessor repairs. A failing prerequisite invalidates dependent full acceptance; do not waive it.');
    childId = run.child.id;
    writeFileSync(join(run.root, 'first.cjs'), 'module.exports = false;\n');
    writeFileSync(join(run.root, 'second.cjs'), 'module.exports = "ascii";\n');
    expect((await run.supervisor.startProject()).started).toBe(true);
    await waitUntil(() => run.supervisor.getStatus().status === 'stopped');
    expect(parentCalls).toBe(3);
    expect(evidence).toHaveLength(4);
    expect(readFileSync(join(run.root, 'first.cjs'), 'utf8')).toBe('module.exports = false;\n');
    expect(readFileSync(join(run.root, 'second.cjs'), 'utf8')).toBe('module.exports = "ascii";\n');
  });

  it('prepares classic parent and one-node test Executor without typed outcomes', async () => {
    const root = mkdtempSync(join(tmpdir(), 'classic-throughput-composition-'));
    roots.push(root);
    createProjectIdentity(root, 'Classic composition');
    const config = effectiveSaivageConfigSchema.parse({
      ...testConfig(),
      card_types: structuredClone(resolveSystemTemplate('classic').config.card_types),
    });
    const structural = compileProjectWorkflows(config, { defaultPromptRoot: resolveSystemTemplate('classic').promptRoot });
    publishInitialProjectRuntime(root, structural);
    const cards = new CardService(root, structural);
    const child = cards.create({ type: 'test', parent: 'project', title: 'Classic finite assessment', bootstrap_content: 'Inspect the supplied caller agreement only; no implementation or broad gate is required by this assessment-only brief.', created_by: 'planner', bootstrap_author: { kind: 'agent', agent: 'planner' } });
    let parentCalls = 0;
    let childCalls = 0;
    const inputs: Array<{ node: string; input: LlmInvocationInput }> = [];
    const run = runtimeHarness(root, config, async (input) => {
      if (input.agentName === 'planner') {
        parentCalls++;
        const actions = [
          tool('classic-activate', 'activate_card', { card_id: child.id, instructions: 'Assess only supplied caller agreement; no typed diagnosis/verify route or implementation repair is requested.' }),
          tool('classic-parent-status', 'write', { path: 'record:///status.md?card=project', content: 'Scoped classic assessment accepted; no implementation or full product acceptance claimed.' }),
          tool('classic-parent-assess', 'emit_result', { outcome: 'assess_completion', summary: 'Scoped classic assessment ready for closure reconciliation.' }),
          tool('classic-objective-status', 'write', { path: 'record:///status.md?card=project', content: 'Finite scoped assessment objective fulfilled by supplied caller agreement; no implementation acceptance or continuing work is claimed. Direct evidence suffices.' }),
          tool('classic-parent-done', 'emit_result', { outcome: 'complete_direct', summary: 'Scoped classic assessment complete.' }),
        ];
        return complete(actions[parentCalls - 1]!);
      }
      childCalls++;
      if (childCalls === 1) inputs.push({ node: 'execute', input });
      expect(outcomeEnum(input)).toEqual(['done', 'blocked', 'failed']);
      const actions = [
        tool('classic-inspect', 'read', { path: 'caller.txt' }),
        tool('classic-status', 'write', { path: `record:///status.md?card=${child.id}`, content: 'Supplied caller explicitly agrees on true; scoped inspection complete without source/test changes.' }),
        tool('classic-done', 'emit_result', { outcome: 'done', summary: 'Supplied caller agreement assessed.' }),
      ];
      if (childCalls === 2) expect(JSON.stringify(latestToolResult(input))).toContain('release must be true');
      return complete(actions[childCalls - 1]!);
    }, undefined, 'classic');
    writeFileSync(join(root, 'caller.txt'), 'release must be true; supplied agreement is true.\n');
    expect((await run.supervisor.startProject()).started).toBe(true);
    await waitUntil(() => run.supervisor.getStatus().status === 'stopped');
    expect(childCalls).toBe(3);
    expect(parentCalls).toBe(5);
    expect(run.cards.read('project')!.lifecycle.status).toBe('done');
    assertRecordedNodeInstructions(root, inputs);
  });

  it.each([['classic', false, false], ['classic-typed', false, false], ['classic-typed', false, true], ['paad-typed', false, false], ['newloop', false, false], ['newloop', true, false], ['newloop', false, true]] as const)('prepares %s goal Planner and independent Reviewer with its own brief, current contract and direct parent direction (revision=%s, notification=%s)', async (profile, revision, notification) => {
    let goalId = ''; let parentCalls = 0; let goalCalls = 0; let reviewerCalls = 0;
    const direction = 'Assess this goal only against its accepted brief. No implementation or descendant work is requested; return actual scoped evidence.';
    const notice = 'Owner clarification: include the existing assessment rationale in the handback; do not add a deliverable.';
    let earlierVerdict: number | undefined;
    const run = harness('goal', async input => {
      const cardId = JSON.parse(input.preparedContext!.stableBlocks[0]!.content).cardId;
      if (cardId === 'project') {
        parentCalls++;
        if (parentCalls === 1) return complete(tool('goal-activate','activate_card',{card_id:goalId,instructions:direction}));
        if (parentCalls === 2) {
          expect(run.cards.read(goalId)!.lifecycle).toMatchObject({status:'done',result:{node_id:'review',outcome:'approved'}});
          expect(latestToolResult(input).success).toBe(true);
          return complete(tool('goal-parent-status','write',{path:'record:///status.md?card=project',content:'Scoped goal assessment returned; no implementation acceptance claimed.'}));
        }
        if (parentCalls === 3) return complete(tool('goal-parent-assess','emit_result',{outcome:'assess_completion',summary:'Reconcile finite parent assessment objective.'}));
        if (parentCalls === 4) return complete(tool('goal-objective-status','write',{path:'record:///status.md?card=project',content:'Scoped goal assessment independently returned; parent assessment-only objective fulfilled with no remaining authorized scope.'}));
        if (parentCalls === 5) return complete(tool('goal-parent-done','emit_result',{outcome:'complete_direct',summary:'Scoped assessment complete.'}));
        throw new Error('Unexpected goal parent call');
      }
      expect(cardId).toBe(goalId);
      expect(input.preparedContext!.stableBlocks.find(block=>block.id.startsWith('parent-direction:'))!.content).toContain(JSON.stringify(direction));
      if (input.agentName === 'reviewer') {
        reviewerCalls++;
        if (notification && reviewerCalls === 2) await run.supervisor.submitNotification(
          testNotificationAuthority(), goalId, {
            id: '33333333-3333-4333-8333-333333333333',
             content: notice, created_at: new Date().toISOString(),
          }, 'normal',
        );
        if (notification && [3, 5].includes(reviewerCalls)) return complete(tool(`goal-notification-review-${reviewerCalls}`, 'write', {
          path: `record:///review.md?card=${goalId}`,
          content: `Fresh independent review ${reviewerCalls} of the bounded assessment-only brief and accepted status.`,
        }));
        if (notification && [4, 6].includes(reviewerCalls)) return complete(tool(`goal-notification-approved-${reviewerCalls}`, 'emit_result', {
          outcome: 'approved', summary: 'Scoped assessment independently approved.',
        }));
        if (revision && reviewerCalls === 1) return complete(tool('goal-review-gap', 'write', {path:`record:///review.md?card=${goalId}`, content:'The assessment omits why direct evidence suffices for the accepted bounded scope. Revise that reasoning; do not invent implementation work.'}));
        if (revision && reviewerCalls === 2) return complete(tool('goal-revise', 'emit_result', {outcome:'revision_required',summary:'Explain the bounded direct-evidence assessment.'}));
        if (revision && reviewerCalls === 3) return complete(tool('goal-fresh-review', 'write', {path:`record:///review.md?card=${goalId}`, content:'Fresh independent review of the revised assessment confirms adequate direct evidence for this assessment-only brief; no implementation is claimed.'}));
        if (revision && reviewerCalls === 4) return complete(tool('goal-fresh-approved', 'emit_result', {outcome:'approved',summary:'Revised scoped assessment independently approved.'}));
        if (reviewerCalls === 1) return complete(tool('goal-review', 'write', {path:`record:///review.md?card=${goalId}`, content:'Independently assessed the bounded assessment-only brief and accepted status. No implementation or decomposition is required; the scoped assessment is complete.'}));
        if (reviewerCalls === 2) return complete(tool('goal-approved', 'emit_result', {outcome:'approved',summary:'Scoped assessment independently approved.'}));
        throw new Error('Unexpected goal reviewer call');
      }
      goalCalls++;
      expect(input.agentName).toBe('planner');
      if (goalCalls === 1) return complete(tool('goal-status','write',{path:`record:///status.md?card=${goalId}`,content:'Accepted goal requests assessment only. No implementation or decomposition is necessary; no work is added to manufacture alignment.'}));
      if (goalCalls === 2) return complete(tool('goal-review-admission','emit_result',{outcome:'admit_review',summary:'Assessment complete without unnecessary decomposition; ready for scoped independent review.'}));
      if (notification && [3, 4].includes(goalCalls)) {
        expect(input.preparedContext!.stableBlocks[1]!.id).toBe(`node-activation:${goalId}:handle-notifications`);
        expect(input.providerConversation.messages.filter(message => message.role === 'user' && message.content === notificationTextFor(notice))).toHaveLength(1);
        if (goalCalls === 3) {
          const review = run.cards.readRecordCurrent(goalId, 'review.md');
          if (review.kind !== 'found' || !review.value.projection?.accepted) throw new Error('Missing initial goal verdict');
          earlierVerdict = review.value.projection.accepted.source_version;
          if (profile === 'classic-typed') {
            expect(outcomeEnum(input)).toEqual(['admit_review', 'blocked', 'failed']);
            expect(decodeTransition(transitionRows(input).at(-1)!.content)).toMatchObject({
              node: 'review', outcome: 'approved', urls: [review.value.projection.acceptedVersionUrl],
            });
            captureTestComposition('goal-classic-typed-handler-notice', input);
          }
          return complete(tool('goal-notification-status', 'write', {
            path: `record:///status.md?card=${goalId}`, content: 'Scoped assessment rationale: the accepted brief asks only whether decomposition adds value. Direct inspection suffices; no implementation acceptance claimed.',
          }));
        }
        return complete(tool('goal-notification-admission', 'emit_result', {
          outcome: 'admit_review', summary: 'Reconcile finite parent assessment objective.',
        }));
      }
      if (revision && goalCalls === 3) return complete(tool('goal-revised-status','write',{path:`record:///status.md?card=${goalId}`,content:'Revised assessment: the accepted assignment asks only whether decomposition is necessary, not implementation. Its supplied scope and direct examination establish no missing delivery obligation. No unsupported implementation acceptance is claimed.'}));
      if (revision && goalCalls === 4) return complete(tool('goal-fresh-admission','emit_result',{outcome:'admit_review',summary:'Revised evidence rationale ready for fresh review; historical review is not new acceptance.'}));
      throw new Error('Unexpected goal call');
    }, undefined, 'Assess whether this supplied assessment-only goal needs decomposition. No implementation is requested or accepted by this goal.', profile);
    goalId = run.child.id;
    expect((await run.supervisor.startProject()).started).toBe(true);
    await waitUntil(()=>run.supervisor.getStatus().status === 'stopped');
    expect(goalCalls).toBe(revision || notification ? 4 : 2); expect(reviewerCalls).toBe(notification ? 6 : revision ? 4 : 2); expect(parentCalls).toBe(5);
    if (notification) {
      const final = run.cards.read(goalId)!.lifecycle;
      expect(final).toMatchObject({ status: 'done', result: {
        executor: { kind: 'agent', agent: 'reviewer' }, node_id: 'review', outcome: 'approved',
        records: [{ name: 'review.md', version: expect.any(Number) }],
      } });
      const latest = run.cards.readRecordCurrent(goalId, 'review.md');
      if (latest.kind !== 'found' || !latest.value.projection?.accepted || earlierVerdict === undefined)
        throw new Error('Missing renewed goal verdict');
      expect(latest.value.projection.accepted.source_version).toBeGreaterThan(earlierVerdict);
      expect(latest.value.projection.accepted.content).toBe('Fresh independent review 5 of the bounded assessment-only brief and accepted status.');
    }
  });

  it('newloop delivers design before implementation, corrects a failed tactic locally, and replans the remaining documentation objective after root review', async () => {
    let designId = ''; let codeId = ''; let docId = '';
    const counts = new Map<string, number>();
    const status = (id: string, content: string) => tool(`status-${id}`, 'write', {path:`record:///status.md?card=${id}`,content});
    const result = (outcome: string) => tool(`result-${outcome}`, 'emit_result', {outcome,summary:`Scripted legal handoff: ${outcome}.`});
    const check = `${JSON.stringify(process.execPath)} -e ${JSON.stringify("require('node:assert/strict').equal(require('./answer.cjs'), 42)")}`;
    const run = harness('architecture', async input => {
      const cardId = JSON.parse(input.preparedContext!.stableBlocks[0]!.content).cardId as string;
      const key = `${cardId}:${input.agentName}`;
      const count = (counts.get(key) ?? 0) + 1; counts.set(key, count);
      if (cardId === 'project' && input.agentName === 'reviewer') {
        const actions = [tool('root-review', 'write', {path:'record:///review.md?card=project',content:'Independent bounded acceptance: design and answer implementation agree on 42 and the actual check passes. The authorized usage documentation is still missing; this is not whole-objective completion.'}), result('approved')];
        return complete(actions[count - 1]!);
      }
      if (cardId === 'project') {
        const actions = [
          tool('activate-design', 'activate_card', {card_id:designId,instructions:'Design the bounded answer contract before implementation; obtain both architecture reviews.'}),
          tool('activate-code', 'activate_card', {card_id:codeId,instructions:'Implement the accepted answer-42 design; diagnose and correct known failed tactics locally.'}),
          status('project','Design independently accepted and answer implementation verified. Admit bounded delivery review; usage documentation remains part of the full objective.'), result('admit_review'),
          status('project','Bounded review accepted design/code, not the full objective. Usage documentation remains authorized and actionable; return to plan.'), result('replan'),
          tool('create-usage', 'create_card', {type:'doc',title:'Answer usage',bootstrap_content:'Write USAGE.md explaining how to load answer.cjs and its fixed answer 42; inspect the actual source and exercise the example.'}),
          tool('activate-usage', 'activate_card', {card_id:docId,instructions:'Deliver the remaining usage documentation against the actual output and exercise its example.'}),
          status('project','Remaining usage delivered with exercised example. Design/code independent acceptance is retained; no unrelated cleanup or continuing obligation remains.'), result('assess_completion'),
          status('project','Complete objective now delivered: independently reviewed design/code plus source-consistent usage with exercised example. The earlier bounded review did not approve this later documentation; direct documentation evidence is sufficient for its clear low-risk scope.'), result('complete_direct'),
        ];
        if (count === 2) expect(run.cards.read(designId)!.lifecycle.status).toBe('done');
        if (count === 3) expect(run.cards.read(codeId)!.lifecycle.status).toBe('done');
        if (count === 8) {
          expect(latestToolResult(input).success).toBe(true);
          docId = run.cards.read('project')!.active_child_order.at(-1)!;
          actions[7] = tool('activate-created-usage', 'activate_card', {card_id:docId,instructions:'Deliver the remaining usage documentation against the actual output and exercise its example.'});
        }
        const action = actions[count - 1]; if (!action) throw new Error('Unexpected newloop root call');
        return complete(action);
      }
      if (cardId === designId) {
        const actions = input.agentName === 'executor'
          ? [status(designId,'Design: answer.cjs exports the fixed owner answer 42; USAGE.md documents require and its result. Check the actual export. No service or provider work.'),result('ready_for_component_review')]
          : [tool('component-review','write',{path:`record:///review.md?card=${designId}`,content:'Independent component review: direct constant export is adequate, no needless abstraction; contract and validation fit the intent.'}),result('approved'),tool('system-review','write',{path:`record:///review.md?card=${designId}`,content:'Independent system review: answer and usage responsibilities cover the authorized objective; delivery evidence must follow implementation.'}),result('approved')];
        return complete(actions[count - 1]!);
      }
      if (cardId === codeId) {
        const actions = [
          tool('initial-check','run_command',{command:check}),status(codeId,'Initial 0 fails the fixed answer contract.'),result('red_confirmed'),
          tool('first-tactic','write',{path:'answer.cjs',content:'module.exports = 41;\n'}),tool('first-check','run_command',{command:check}),status(codeId,'First tactic is known incorrect (41); test failed with exit 1. Correct the same implementation, not objective failure.'),result('still_red'),
          tool('correct-answer','write',{path:'answer.cjs',content:'module.exports = 42;\n'}),tool('corrected-check','run_command',{command:check}),status(codeId,'Corrected answer 42 passes the contract check.'),result('green'),
          status(codeId,'No structural change justified for a constant export; actual output matches design. Focused check passes, independent parent review remains.'),result('done'),
        ];
        if (count === 2 || count === 6) expect(latestToolResult(input)).toMatchObject({success:true,data:{exit_code:1}});
        if (count === 10) expect(latestToolResult(input)).toMatchObject({success:true,data:{exit_code:0}});
        return complete(actions[count - 1]!);
      }
      expect(cardId).toBe(docId);
      const actions = [tool('read-actual-answer','read',{path:'answer.cjs'}),tool('write-usage','write',{path:'USAGE.md',content:"Load with `require('./answer.cjs')`; the fixed owner-selected result is 42.\n"}),tool('exercise-example','run_command',{command:check}),status(docId,'Usage matches inspected source and its require example returns 42. No code changes or unrelated documentation work.'),result('done')];
      return complete(actions[count - 1]!);
    }, undefined, 'Design the fixed answer-42 module contract with component/system review before implementation.', 'newloop');
    designId = run.child.id;
    codeId = run.cards.create({type:'code',parent:'project',title:'Implement fixed answer',bootstrap_content:'After the design child is accepted, implement answer.cjs exporting 42 and verify the fixed contract. Correct known failed tactics locally.',created_by:'planner',bootstrap_author:{kind:'agent',agent:'planner'}}).id;
    run.cards.acceptRecord('project','brief.md','Deliver a designed answer.cjs export of 42 and usable USAGE.md. Independently review design/code. Documentation may complete with adequate direct evidence.',{kind:'agent',agent:'analyst'});
    writeFileSync(join(run.root,'answer.cjs'),'module.exports = 0;\n');
    expect((await run.supervisor.startProject()).started).toBe(true);
    await waitUntil(() => run.supervisor.getStatus().status === 'stopped');
    expect(run.cards.read('project')!.lifecycle).toMatchObject({status:'done',result:{node_id:'assess-completion',outcome:'complete_direct'}});
    expect(run.cards.read(docId)!.lifecycle.status).toBe('done');
    expect(readFileSync(join(run.root,'answer.cjs'),'utf8')).toBe('module.exports = 42;\n');
    expect(readFileSync(join(run.root,'USAGE.md'),'utf8')).toContain("require('./answer.cjs')");
    expect(counts.get(`${codeId}:executor`)).toBe(13);
    expect(counts.get('project:planner')).toBe(12);
  });

  it.each((['paad-typed', 'newloop'] as const).flatMap(profile => (['repair', 'already_green'] as const).map(mode => [profile, mode] as const)))('%s returns a missing owner decision, re-enters after clarification and independently accepts %s', async (profile, mode) => {
    let childId = ''; let acceptanceId = ''; let plannerCalls = 0; let codeCalls = 0; let acceptanceCalls = 0;
    const brief = 'Implement the owner-selected answer in answer.cjs. The answer must be supplied by the requirement owner, not chosen by the implementer. Preserve that accepted scope; a later owner clarification supplies only the missing value.';
    const direction = 'Owner clarification in owner-decision.txt supplies answer 42 within the accepted brief. Diagnose before ordinary scoped repair; retain already-green when appropriate. Independent acceptance remains separate.';
    const status = (card: string, id: string, content: string) => tool(id, 'write', {path: `record:///status.md?card=${card}`, content});
    const check = `${JSON.stringify(process.execPath)} -e ${JSON.stringify("require('node:assert/strict').equal(require('./answer.cjs'), 42)")}`;
    const run = harness('code', async input => {
      if (input.agentName === 'planner') {
        plannerCalls++;
        const actions = [
          tool('first-activation', 'activate_card', {card_id: childId, instructions:'Diagnose the assigned answer implementation; return the unavailable owner decision rather than choosing a value.'}),
          tool('owner-input', 'read', {path:'owner-decision.txt'}),
          tool('clarified-activation', 'activate_card', {card_id: childId, instructions:direction}),
          tool('accept-fixed-output', 'activate_card', {card_id:acceptanceId, instructions:'Independently inspect owner-decision.txt and answer.cjs and run the fixed-input acceptance check. Do not repair the implementation.'}),
          status('project', 'parent-status', 'Owner supplied the missing answer. Implementation returned current evidence; separate fixed-input verification accepted it.'),
          tool('parent-assess', 'emit_result', {outcome:'assess_completion', summary:'Clarified implementation ready for objective reconciliation.'}),
          status('project', 'objective-status', 'Finite owner-selected answer objective fulfilled on clarified answer 42; separate fixed-input verification accepted it. No continuing work or outstanding review requirement remains.'),
          tool('parent-complete', 'emit_result', {outcome:'complete_direct', summary:'Clarified implementation independently accepted.'}),
        ];
        if (plannerCalls === 2) {
          expect(latestToolResult(input).success).toBe(true);
          expect(JSON.stringify(latestToolResult(input))).toContain('Owner answer unavailable');
          expect(JSON.stringify(latestToolResult(input))).toContain('record:///status.md');
          expect(run.cards.read(childId)!.lifecycle).toMatchObject({status:'blocked', result:{node_id:'red',outcome:'blocked'}});
          captureTestComposition(`${profile}-${mode}-actual-blocked-parent-return`, input);
          // Simulate the requirement owner's external clarification, only after the real terminal return.
          writeFileSync(join(run.root, 'owner-decision.txt'), 'Requirement owner decision: answer 42. Existing implementation scope is unchanged.\n');
        }
        if (plannerCalls === 3) expect(JSON.stringify(latestToolResult(input))).toContain('Requirement owner decision: answer 42');
        if (plannerCalls === 4) expect(run.cards.read(childId)!.lifecycle.status).toBe('done');
        if (plannerCalls === 5) expect(run.cards.read(acceptanceId)!.lifecycle).toMatchObject({status:'done',result:{node_id:'verify',outcome:'done'}});
        const action = actions[plannerCalls - 1]; if (!action) throw new Error('Unexpected PAAD planner call');
        return complete(action);
      }
      const cardId = JSON.parse(input.preparedContext!.stableBlocks[0]!.content).cardId;
      if (cardId === childId) {
        codeCalls++;
        const actions = [
          tool('missing-decision', 'read', {path:'owner-decision.txt'}),
          status(childId, 'unavailable-status', 'Owner answer unavailable: choosing 41 versus 42 would change required behavior; no owner decision exists. Need the requirement owner to supply the answer. No implementation change made.'),
          tool('unavailable-result', 'emit_result', {outcome:'blocked',summary:'Owner answer unavailable; required input must come from requirement owner.'}),
          tool('read-clarification', 'read', {path:'owner-decision.txt'}),
          tool('diagnose-answer', 'run_command', {command:check}),
          status(childId, 'diagnosed-status', mode === 'repair' ? 'Owner answer 42 confirmed. Focused check reproduces answer 41 defect; ordinary local repair authorized.' : 'Owner answer 42 confirmed. Focused check passes on unchanged source; already green.'),
          tool('red-classification', 'emit_result', {outcome:mode === 'repair' ? 'red_confirmed' : 'already_green',summary:mode === 'repair' ? 'Answer defect reproduced.' : 'Existing answer satisfies owner decision.'}),
          ...(mode === 'repair' ? [
            tool('repair-answer', 'write', {path:'answer.cjs',content:'module.exports = 42;\n'}),
            tool('check-repair', 'run_command', {command:check}),
            status(childId, 'green-status', 'Scoped answer repair passes the focused check. Independent acceptance outstanding.'),
            tool('green-result', 'emit_result', {outcome:'green',summary:'Ordinary scoped repair passes.'}),
          ] : []),
          status(childId, 'refactor-status', 'No further structural changes justified. Owner answer check passes; separate independent acceptance required.'),
          tool('implementation-done', 'emit_result', {outcome:'done',summary:'Owner answer implemented with focused evidence.'}),
        ];
        if (codeCalls === 4) {
          expect(input.preparedContext!.stableBlocks.find(block=>block.id.startsWith('parent-direction:'))!.content).toContain(JSON.stringify(direction));
          captureTestComposition(`${profile}-${mode}-clarified-reentry`, input);
        }
        if (codeCalls === 6) expect(latestToolResult(input)).toMatchObject({success:true,data:{exit_code: mode === 'repair' ? 1 : 0}});
        const action = actions[codeCalls - 1]; if (!action) throw new Error('Unexpected PAAD code call');
        return complete(action);
      }
      expect(cardId).toBe(acceptanceId); acceptanceCalls++;
      const actions = [
        tool('independent-owner-read', 'read', {path:'owner-decision.txt'}),
        tool('independent-source-read', 'read', {path:'answer.cjs'}),
        tool('independent-diagnosis', 'run_command', {command:check}),
        status(acceptanceId, 'independent-diagnosed', 'Fixed input has adequate focused coverage and passes; independent source/owner comparison proceeds in verify.'),
        tool('independent-ready', 'emit_result', {outcome:'coverage_ready',summary:'Fixed-input coverage ready.'}),
        tool('independent-verify', 'run_command', {command:check}),
        status(acceptanceId, 'independent-status', 'Independent source and owner-decision inspection agree on answer 42; focused check passes; no source changes.'),
        tool('independent-done', 'emit_result', {outcome:'done',summary:'Fixed owner answer independently accepted.'}),
      ];
      if (acceptanceCalls === 4 || acceptanceCalls === 7) expect(latestToolResult(input)).toMatchObject({success:true,data:{exit_code:0}});
      const action = actions[acceptanceCalls - 1]; if (!action) throw new Error('Unexpected PAAD acceptance call');
      return complete(action);
    }, undefined, brief, profile);
    childId = run.child.id;
    acceptanceId = run.cards.create({type:'test',parent:'project',title:'Independent fixed answer acceptance',bootstrap_content:'Independently accept the fixed answer.cjs against the requirement owner decision using source inspection and the focused assertion. No implementation or test edits assigned.',created_by:'planner',bootstrap_author:{kind:'agent',agent:'planner'}}).id;
    const original = `module.exports = ${mode === 'repair' ? 41 : 42};\n`;
    writeFileSync(join(run.root, 'answer.cjs'), original);
    const acceptedBrief = run.cards.readRecordCurrent(childId, 'brief.md');
    if (acceptedBrief.kind !== 'found') throw new Error('Missing accepted brief');
    expect((await run.supervisor.startProject()).started).toBe(true);
    await waitUntil(()=>run.supervisor.getStatus().status === 'stopped');
    expect(plannerCalls).toBe(8);
    expect(acceptanceCalls).toBe(8);
    expect(readFileSync(join(run.root, 'answer.cjs'),'utf8')).toBe(mode === 'repair' ? 'module.exports = 42;\n' : original);
    const finalBrief = run.cards.readRecordCurrent(childId, 'brief.md');
    if (finalBrief.kind !== 'found') throw new Error('Missing retained accepted brief');
    expect(finalBrief.value.projection).toEqual(acceptedBrief.value.projection);
    const activations = readConversation(run.root, cardAgentSessionId('executor',childId)).physicalRows.filter(row=>row.kind==='activity' && parseActivationOpenPayload(row.content, row.session_id, row.timestamp));
    expect(activations.length).toBe(mode === 'repair' ? 4 : 3);
  });

  it.each([
    {
      name: 'continues unfinished independent review in verify against fixed input',
      misrouted: false,
    },
    {
      name: 'returns misrouted coverage to the Planner and re-enters the same review',
      misrouted: true,
    },
  ])('$name', async ({ misrouted }) => {
    const brief =
      'Independently assess fixed A.cjs: item 1 arithmetic result and item 2 release/caller agreement. Existing arithmetic assertion is adequate and passing. Inspect source and caller for item 2; no missing assertion is assigned. Whole-product auditing is a non-goal. Return findings for another correction owner; do not author repairs.';
    const source = 'exports.sum = (a, b) => a + b;\nexports.release = () => true;\n';
    const caller = 'Caller contract: release() must return true before publishing.\n';
    const status = (id: string, content: string) =>
      tool(id, 'write', {
        path: `record:///status.md?card=${childId}`,
        content,
      });
    let childId = '';
    let supervisor!: ReturnType<typeof createSupervisorRuntimeApi>;
    let plannerCalls = 0;
    let executorCalls = 0;
    const inputs: Array<{ node: string; input: LlmInvocationInput }> = [];
    const direction =
      'Assignment correction: coverage is adequate; independently resolve item 2 source/caller agreement on fixed A.cjs in verify. Retain accepted item 1; whole-product auditing remains a non-goal.';
    let blockedVersion = 0;
    let blockedSelection: unknown;
    let blockedBrief: unknown;
    function acceptedBrief() {
      const current = run.cards.readRecordCurrent(childId, 'brief.md');
      if (current.kind !== 'found') throw new Error('Missing review child');
      return current.value.projection?.accepted;
    }
    const run = harness(
      'test',
      async (input) => {
        if (input.agentName === 'planner') {
          plannerCalls++;
          if (plannerCalls === 1)
            return complete(
              tool('review-activate', 'activate_card', {
                card_id: childId,
                instructions:
                  'Assess the two agreed items on fixed A.cjs independently; retain the explicit non-goal.',
              }),
            );
          if (misrouted && plannerCalls === 2) {
            const blocked = run.cards.read(childId)!;
            expect(blocked.lifecycle).toMatchObject({
              status: 'blocked',
              result: { node_id: 'add-coverage', outcome: 'blocked' },
            });
            blockedVersion = blocked.version_seq;
            blockedSelection = run.cards.readCardVersion(childId, blockedVersion);
            expect(blockedSelection).toMatchObject({
              kind: 'found',
              value: { kind: 'card-version', card: { title: run.child.title, lifecycle: blocked.lifecycle } },
            });
            blockedBrief = acceptedBrief();
            expect(blockedBrief).toMatchObject({ content: brief, source_version: 1 });
            expect(JSON.stringify(latestToolResult(input))).toContain(
              'Planner assignment correction',
            );
            expect(JSON.stringify(latestToolResult(input))).toContain('record:///status.md');
            captureTestComposition('misroute-parent-return', input);
            return complete(
              tool('correct-same-review', 'activate_card', {
                card_id: childId,
                instructions: direction,
              }),
            );
          }
          expect(latestToolResult(input).success).toBe(true);
          if (plannerCalls === (misrouted ? 3 : 2))
            return complete(
              tool('review-parent-status', 'write', {
                path: 'record:///status.md?card=project',
                content:
                  'Both agreed A review items accepted with source/caller evidence. Non-goal retained.',
              }),
            );
          if (plannerCalls === (misrouted ? 4 : 3))
            return complete(
              tool('review-parent-done', 'emit_result', {
                outcome: 'assess_completion',
                summary: 'Fixed-input independent review accepted.',
              }),
            );
          if (plannerCalls === (misrouted ? 5 : 4)) return complete(tool('review-objective-status', 'write', { path: 'record:///status.md?card=project', content: 'Both agreed finite A items accepted with source/caller evidence. Entire assigned objective fulfilled; no continuing scope or outstanding independent finding remains.' }));
          if (plannerCalls === (misrouted ? 6 : 5)) return complete(tool('review-objective-done', 'emit_result', { outcome: 'complete_direct', summary: 'Fixed-input independent review accepted.' }));
          throw new Error(`Unexpected Planner call ${plannerCalls}`);
        }
        const position = supervisor
          .getActorRuntimeReadModel()
          .cards.find(({ cardId }) => cardId === childId)?.processState;
        if (position?.kind !== 'node') throw new Error('Missing review position');
        inputs.push({ node: position.nodeId, input });
        executorCalls++;
        const actions = [
          tool('review-baseline', 'run_command', { command: verifyInstalledSuite }),
          status(
            'review-diagnosed',
            'A arithmetic assertion passed: item 1 accepted. Item 2 source/caller inspection remains unperformed, not unavailable. No missing coverage identified; whole-product audit is a non-goal.',
          ),
          tool('review-classify', 'emit_result', {
            outcome: misrouted ? 'coverage_gap' : 'coverage_ready',
            summary: misrouted
              ? 'Historical erroneous classification: item 2 source/caller investigation remains.'
              : 'Adequate passing coverage; verify owns unfinished item 2 source/caller inspection.',
          }),
          ...(misrouted
            ? [
                tool('inspect-misroute', 'read', { path: 'A.cjs' }),
                status(
                  'misroute-status',
                  'No missing assertion or fixture to implement. Item 2 is unfinished source/caller verification. Need Planner assignment correction on this same independent-review child; no tests changed.',
                ),
                tool('misroute-return', 'emit_result', {
                  outcome: 'blocked',
                  summary:
                    'Need Planner assignment correction: item 2 belongs to verification, not coverage authoring; no missing assertion identified.',
                }),
                status(
                  'corrected-diagnose-status',
                  'Corrected direction retains passing A arithmetic evidence/item 1. Coverage remains adequate; item 2 goes to verify.',
                ),
                tool('corrected-ready', 'emit_result', {
                  outcome: 'coverage_ready',
                  summary:
                    'Adequate passing A coverage; corrected remaining source/caller review goes to verify.',
                }),
              ]
            : []),
          tool('inspect-fixed-source', 'read', { path: 'A.cjs' }),
          tool('find-caller-contract', 'grep', { pattern: 'release', path: 'caller.txt' }),
          tool('inspect-fixed-caller', 'read', { path: 'caller.txt' }),
          status(
            'review-accepted-status',
            'Fixed A.cjs: item 1 accepted from unchanged passing arithmetic assertion; item 2 accepted after source release() => true and caller requires true before publishing. Both required items resolved. Whole-product auditing is the agreed non-goal, not a missing gate. No source/test edits or new coverage.',
          ),
          tool('review-accepted', 'emit_result', {
            outcome: 'done',
            summary:
              'Both agreed A items accepted; source/caller agreement inspected, unchanged arithmetic evidence retained, non-goal preserved.',
          }),
        ];
        const verifyStart = misrouted ? 9 : 4;
        if (executorCalls === 2)
          expect(latestToolResult(input)).toMatchObject({
            success: true,
            data: { status: 'exited', exit_code: 0 },
          });
        if (executorCalls === verifyStart)
          captureTestComposition(`${misrouted ? 'misroute' : 'primary'}-first-verify`, input);
        if (executorCalls === verifyStart + 1) {
          expect(latestToolResult(input).success).toBe(true);
          expect(JSON.stringify(latestToolResult(input))).toContain('exports.release = () => true');
          captureTestComposition(
            `${misrouted ? 'misroute' : 'primary'}-verify-continuation`,
            input,
          );
        }
        if (executorCalls === verifyStart + 2 || executorCalls === verifyStart + 3) {
          expect(latestToolResult(input).success).toBe(true);
          expect(JSON.stringify(latestToolResult(input))).toContain(
            'must return true before publishing',
          );
        }
        if (executorCalls === verifyStart + 4)
          captureTestComposition(`${misrouted ? 'misroute' : 'primary'}-verify-verdict`, input);
        if (misrouted && executorCalls === 4) {
          expect(outcomeEnum(input)).toEqual([
            'coverage_passing',
            'repair_needed',
            'blocked',
            'failed',
          ]);
          captureTestComposition('misroute-add-coverage', input);
        }
        if (misrouted && executorCalls === 7) {
          expect(position.nodeId).toBe('diagnose');
          expect(run.cards.readCardVersion(childId, blockedVersion + 1)).toMatchObject({
            kind: 'found',
            value: { kind: 'card-version', card: { title: run.child.title, lifecycle: { status: 'running' } } },
          });
          expect(acceptedBrief()).toEqual(blockedBrief);
          const parent = input.preparedContext!.stableBlocks.find(block => block.id.startsWith('parent-direction:'))!;
          expect(JSON.parse(parent.content.split('\n').at(-1)!)).toEqual({ instructions: direction });
          captureTestComposition('misroute-blocked-reentry-fresh-direction', input);
        }
        const action = actions[executorCalls - 1];
        if (!action) throw new Error(`Unexpected review call ${executorCalls}`);
        return complete(action);
      },
      undefined,
      brief,
    );
    childId = run.child.id;
    supervisor = run.supervisor;
    writeFileSync(join(run.root, 'A.cjs'), source);
    writeFileSync(join(run.root, 'caller.txt'), caller);
    const assertion = "require('node:assert/strict').equal(require('./A.cjs').sum(2, 2), 4);\n";
    writeFileSync(join(run.root, 'focused-test.cjs'), assertion);
    expect((await supervisor.startProject()).started).toBe(true);
    await waitUntil(() => supervisor.getStatus().status === 'stopped');
    expect(inputs.map(({ node }) => node)).toEqual([
      'diagnose',
      'diagnose',
      'diagnose',
      ...(misrouted
        ? ['add-coverage', 'add-coverage', 'add-coverage', 'diagnose', 'diagnose']
        : []),
      'verify',
      'verify',
      'verify',
      'verify',
      'verify',
    ]);
    expect(run.cards.read(childId)!.lifecycle).toMatchObject({
      status: 'done',
      result: { node_id: 'verify', outcome: 'done' },
    });
    if (misrouted) {
      expect(run.cards.readCardVersion(childId, blockedVersion)).toEqual(blockedSelection);
      expect(acceptedBrief()).toEqual(blockedBrief);
    }
    expect(readFileSync(join(run.root, 'A.cjs'), 'utf8')).toBe(source);
    expect(readFileSync(join(run.root, 'focused-test.cjs'), 'utf8')).toBe(assertion);
    assertRecordedNodeInstructions(
      run.root,
      inputs.filter((entry, index) => index === 0 || entry.node !== inputs[index - 1]!.node),
    );
  });

  it('returns independent findings for owner correction and adjudicates combined fixed B without restarting settled items', async () => {
    let childId = '';
    let implementationId = '';
    let supervisor!: ReturnType<typeof createSupervisorRuntimeApi>;
    let plannerCalls = 0;
    let reviewCalls = 0;
    let authorCalls = 0;
    const nodes: string[] = [];
    const A = 'exports.sum = (a, b) => a + b;\nexports.release = () => false;\n';
    const B = 'exports.sum = (a, b) => a + b;\nexports.release = () => true;\n';
    const caller = 'Caller contract: release() must return true before publishing.\n';
    const ownerDirection =
      'Owner direction: return for reassignment when the release finding is established, even though further technical investigation is possible. Correction belongs to the original implementation owner; preserve settled arithmetic acceptance.';
    const finalDirection =
      'Combined fixed input B.cjs, integrated by the original implementation child, is ready for independent adjudication of item 2 release/caller agreement. Retain item 1 arithmetic acceptance: its source and assertion are unchanged. Author checks are not independent approval. A.cjs is historical evidence, not the review target.';
    const brief =
      'Independently assess item 1 arithmetic and item 2 release/caller agreement on the fixed input named by Planner. Initial input is A.cjs. Reserve all source/test correction and integration to the original implementation owner. Retain applicable settled items on repaired-input re-entry. Whole-product auditing is a non-goal. Both items require evidenced acceptance; an unavailable mandatory check cannot be waived.';
    const run = harness(
      'test',
      async (input) => {
        const cardId = JSON.parse(input.preparedContext!.stableBlocks[0]!.content).cardId as string;
        if (input.agentName === 'planner') {
          plannerCalls++;
          if (plannerCalls === 1)
            return complete(
              tool('original-author', 'activate_card', {
                card_id: implementationId,
                instructions:
                  'Deliver fixed A.cjs and record author arithmetic evidence; independent acceptance belongs to the review child.',
              }),
            );
          if (plannerCalls === 2) {
            expect(run.cards.read(implementationId)!.lifecycle.status).toBe('done');
            return complete(
              tool('independent-A', 'activate_card', {
                card_id: childId,
                instructions:
                  'Independently assess fixed A.cjs and caller.txt, two agreed items; source correction belongs to the original implementation owner.',
              }),
            );
          }
          if (plannerCalls === 3) {
            expect(run.cards.read(childId)!.lifecycle).toMatchObject({
              status: 'blocked',
              result: { node_id: 'verify', outcome: 'blocked' },
            });
            expect(JSON.stringify(latestToolResult(input))).toContain('owner reassignment');
            expect(JSON.stringify(latestToolResult(input))).toContain('record:///status.md');
            captureTestComposition('independent-parent-after-terminal-return', input);
            return complete(
              tool('reopen-original-owner', 'reopen_card', { card_id: implementationId }),
            );
          }
          if (plannerCalls === 4)
            return complete(
              tool('correct-original-owner', 'activate_card', {
                card_id: implementationId,
                instructions:
                  'Correct release false in A into combined fixed B.cjs; preserve sum and caller contract. Run author checks; do not claim independent acceptance.',
              }),
            );
          if (plannerCalls === 5) {
            expect(run.cards.read(implementationId)!.lifecycle.status).toBe('done');
            return complete(
              tool('independent-B', 'activate_card', {
                card_id: childId,
                instructions: finalDirection,
              }),
            );
          }
          if (plannerCalls === 6)
            return complete(
              tool('integrated-parent-status', 'write', {
                path: 'record:///status.md?card=project',
                content:
                  'Original implementation owner integrated B; author checks passed. Independent review reconciled item 2 on B and retained applicable item 1. Both accepted.',
              }),
            );
          if (plannerCalls === 7)
            return complete(
              tool('integrated-parent-done', 'emit_result', {
                outcome: 'assess_completion',
                summary: 'Combined B independently accepted against both agreed items.',
              }),
            );
          if (plannerCalls === 8) return complete(tool('integrated-objective-status', 'write', { path: 'record:///status.md?card=project', content: 'Combined B fulfills both agreed items under independent adjudication, retaining unchanged item evidence. No authorized remaining work or unmet acceptance remains.' }));
          if (plannerCalls === 9) return complete(tool('integrated-objective-done', 'emit_result', { outcome: 'complete_direct', summary: 'Combined B independently accepted against both agreed items.' }));
          throw new Error(`Unexpected parent call ${plannerCalls}`);
        }
        if (cardId === implementationId) {
          authorCalls++;
          const authorStatus = (id: string, content: string) =>
            tool(id, 'write', { path: `record:///status.md?card=${implementationId}`, content });
          const actions = [
            tool('deliver-A', 'write', { path: 'A.cjs', content: A }),
            tool('author-check-A', 'run_command', { command: verifyInstalledSuite }),
            authorStatus(
              'author-status-A',
              'Fixed A.cjs delivered; arithmetic assertion passes. Author evidence only, release review is outstanding.',
            ),
            tool('author-done-A', 'emit_result', {
              outcome: 'done',
              summary:
                'A delivered; arithmetic author check passes, independent review outstanding.',
            }),
            tool('integrate-B', 'write', { path: 'B.cjs', content: B }),
            tool('author-check-B', 'run_command', {
              command: `${JSON.stringify(process.execPath)} -e ${JSON.stringify("const a = require('node:assert/strict'); const b = require('./B.cjs'); a.equal(b.sum(2,2),4); a.equal(b.release(),true)")}`,
            }),
            authorStatus(
              'author-status-B',
              'Combined fixed B.cjs corrects release to true, retaining sum and caller contract. Both author assertions pass; independent adjudication of affected item 2 remains required.',
            ),
            tool('author-done-B', 'emit_result', {
              outcome: 'done',
              summary: 'B integrated and author checks pass, not independent acceptance.',
            }),
          ];
          if (authorCalls === 3 || authorCalls === 7)
            expect(latestToolResult(input)).toMatchObject({
              success: true,
              data: { exit_code: 0, status: 'exited' },
            });
          const action = actions[authorCalls - 1];
          if (!action) throw new Error(`Unexpected author call ${authorCalls}`);
          return complete(action);
        }
        expect(cardId).toBe(childId);
        const position = supervisor
          .getActorRuntimeReadModel()
          .cards.find(({ cardId }) => cardId === childId)?.processState;
        if (position?.kind !== 'node') throw new Error('Missing independent-review position');
        nodes.push(position.nodeId);
        reviewCalls++;
        const status = (id: string, content: string) =>
          tool(id, 'write', { path: `record:///status.md?card=${childId}`, content });
        const actions = [
          tool('independent-arithmetic', 'run_command', { command: verifyInstalledSuite }),
          status(
            'independent-diagnosed',
            'A item 1 accepted: actual arithmetic assertion passed. Coverage adequate; item 2 source/caller inspection unperformed, not unavailable.',
          ),
          tool('independent-ready', 'emit_result', {
            outcome: 'coverage_ready',
            summary:
              'Item 1 settled; adequate passing coverage, item 2 source/caller inspection belongs to verify.',
          }),
          tool('independent-read-A', 'read', { path: 'A.cjs' }),
          tool('independent-read-caller', 'read', { path: 'caller.txt' }),
          status(
            'independent-finding',
            `Fixed A.cjs item 1 accepted; item 2 concrete high-significance defect: release() returns false while caller.txt requires true before publishing. Correction/integration belongs to [[card:${implementationId}]]. No reviewed source/test edits. Work preserved; owner-requested reassignment, not unavailable tools; other investigation remains technically possible.`,
          ),
          tool('independent-owner-return', 'emit_result', {
            outcome: 'blocked',
            summary:
              'Independent finding and explicit owner reassignment: original implementation owner must correct release false versus required true and establish combined B; item 1 remains settled.',
          }),
          status(
            'independent-B-diagnosed',
            'Fresh B direction established. Item 1 source sum and assertion unchanged, prior arithmetic evidence retained. Coverage adequate; verify must independently reconcile affected item 2 on combined B.',
          ),
          tool('independent-B-ready', 'emit_result', {
            outcome: 'coverage_ready',
            summary:
              'B established; retained applicable item 1, affected item 2 requires independent adjudication.',
          }),
          tool('independent-read-B', 'read', { path: 'B.cjs' }),
          tool('independent-caller-B', 'read', { path: 'caller.txt' }),
          status(
            'independent-B-accepted',
            'Combined fixed B.cjs independently inspected: release true agrees with unchanged caller.txt; A item 2 defect is corrected in B. Item 1 sum and assertion unchanged: retain prior arithmetic acceptance. Author checks were evidence, not this independent verdict. Both required items accepted; whole-product audit remains non-goal.',
          ),
          tool('independent-B-done', 'emit_result', {
            outcome: 'done',
            summary:
              'B item 2 independently accepted from source/caller evidence; unchanged settled item 1 retained.',
          }),
        ];
        if (reviewCalls <= 7) expect(plannerCalls).toBe(2); // Delivered advice is not an activation return.
        if (reviewCalls === 1)
          expect(input.providerConversation.messages.map(({ content }) => content)).toContain(
            notificationTextFor(ownerDirection),
          );
        if (reviewCalls === 2)
          expect(latestToolResult(input)).toMatchObject({
            success: true,
            data: { exit_code: 0, status: 'exited' },
          });
        if (reviewCalls === 5)
          expect(JSON.stringify(latestToolResult(input))).toContain(
            'exports.release = () => false',
          );
        if (reviewCalls === 6 || reviewCalls === 12)
          expect(JSON.stringify(latestToolResult(input))).toContain(
            'must return true before publishing',
          );
        if (reviewCalls === 8) {
          expect(input.preparedContext!.stableBlocks.at(-1)!.content).toContain(
            JSON.stringify(finalDirection),
          );
          captureTestComposition('independent-blocked-reentry-B', input);
        }
        if (reviewCalls === 11) {
          expect(latestToolResult(input).success).toBe(true);
          expect(JSON.stringify(latestToolResult(input))).toContain('exports.release = () => true');
          captureTestComposition('independent-B-evidence-continuation', input);
        }
      if (reviewCalls === 7) captureTestComposition('independent-owner-return', input);
      if (reviewCalls === 13) captureTestComposition('independent-B-verdict', input);
        const action = actions[reviewCalls - 1];
        if (!action) throw new Error(`Unexpected independent call ${reviewCalls}`);
        return complete(action);
      },
      undefined,
      brief,
    );
    childId = run.child.id;
    supervisor = run.supervisor;
    implementationId = run.cards.create({
      type: 'ops',
      parent: 'project',
      title: 'Original implementation owner',
      bootstrap_content:
        'Deliver A.cjs; correct verified release defects into combined B.cjs when directed. Preserve arithmetic and caller semantics; run author checks. Independent acceptance belongs to the test child.',
      created_by: 'planner', bootstrap_author: { kind: 'agent', agent: 'planner' },
    }).id;
    writeFileSync(join(run.root, 'caller.txt'), caller);
    const assertion = "require('node:assert/strict').equal(require('./A.cjs').sum(2, 2), 4);\n";
    writeFileSync(join(run.root, 'focused-test.cjs'), assertion);
    expect(
      supervisor.notifyCard(childId, {
        id: '11111111-1111-4111-8111-111111111111',
        content: ownerDirection,
        created_at: '2026-10-16T00:00:00.000Z',
        source: 'owner',
      }),
    ).toEqual({ ok: true, notificationId: '11111111-1111-4111-8111-111111111111' });
    expect((await supervisor.startProject()).started).toBe(true);
    await waitUntil(() => supervisor.getStatus().status === 'stopped');
    expect(nodes).toEqual([
      'diagnose',
      'diagnose',
      'diagnose',
      'verify',
      'verify',
      'verify',
      'verify',
      'diagnose',
      'diagnose',
      'verify',
      'verify',
      'verify',
      'verify',
    ]);
    expect(authorCalls).toBe(8);
    expect(readFileSync(join(run.root, 'A.cjs'), 'utf8')).toBe(A);
    expect(readFileSync(join(run.root, 'B.cjs'), 'utf8')).toBe(B);
    expect(readFileSync(join(run.root, 'focused-test.cjs'), 'utf8')).toBe(assertion);
    const calls = readConversation(
      run.root,
      cardAgentSessionId('executor', childId),
    ).physicalRows.filter(({ kind }) => kind === 'tool_call');
    const invocations = calls.flatMap(({ content }) => JSON.parse(content).tool_calls) as Array<{
      function: { name: string; arguments: string };
    }>;
    expect(
      invocations
        .filter(({ function: fn }) => fn.name === 'write')
        .every(
          ({ function: fn }) =>
            JSON.parse(fn.arguments).path === `record:///status.md?card=${childId}`,
        ),
    ).toBe(true);
    expect(invocations.filter(({ function: fn }) => fn.name === 'run_command')).toHaveLength(1);
    expect(
      invocations
        .filter(({ function: fn }) => fn.name === 'read')
        .map(({ function: fn }) => JSON.parse(fn.arguments).path),
    ).toEqual(['A.cjs', 'caller.txt', 'B.cjs', 'caller.txt']);
    expect(run.cards.read(childId)!.lifecycle).toMatchObject({
      status: 'done',
      result: { node_id: 'verify', outcome: 'done' },
    });
    expect(run.cards.read('project')!.lifecycle.status).toBe('done');
  });

  it.each(['classic-typed', 'paad-typed'])('%s accepts a fresh adequately covered passing test baseline through diagnosis and verify-owned completion', async (profile) => {
    let plannerCalls = 0;
    let executorCalls = 0;
    let supervisor!: ReturnType<typeof createSupervisorRuntimeApi>;
    let childId = '';
    const nodeInputs: Array<{ node: string; input: LlmInvocationInput }> = [];
    const run = harness('test', async (input) => {
      if (input.agentName === 'planner') {
        plannerCalls += 1;
        if (plannerCalls === 1)
          return complete(
            tool('activate-test', 'activate_card', {
              instructions: 'Complete the scoped child task with current evidence.',
              card_id: childId,
            }),
          );
        if (plannerCalls === 2) {
          expect(latestToolResult(input).success).toBe(true);
          return complete(
            tool('parent-status', 'write', {
              path: 'record:///status.md?card=project',
              content: 'Test child completed through verification.',
            }),
          );
        }
        if (plannerCalls === 3)
          return complete(
            tool('parent-done', 'emit_result', {
              outcome: 'assess_completion',
              summary: 'Verified test baseline accepted.',
            }),
          );
        if (plannerCalls === 4) return complete(tool('baseline-objective-status', 'write', { path: 'record:///status.md?card=project', content: 'Assigned finite test baseline objective fulfilled with fresh diagnosis and independent verification-owned acceptance; no remaining scope.' }));
        if (plannerCalls === 5) return complete(tool('baseline-objective-done', 'emit_result', { outcome: 'complete_direct', summary: 'Verified test baseline accepted.' }));
        throw new Error(`Unexpected planner call ${plannerCalls}`);
      }
      const position = supervisor
        .getActorRuntimeReadModel()
        .cards.find(({ cardId }) => cardId === childId)?.processState;
      if (position?.kind !== 'node') throw new Error('missing test position');
      nodeInputs.push({ node: position.nodeId, input });
      executorCalls += 1;
      const actions = [
        tool('diagnose-suite', 'run_command', { command: passingSuite }),
        tool('diagnose-status', 'write', {
          path: `record:///status.md?card=${childId}`,
          content:
            'Target: arithmetic baseline. Command passed. Meaningful accepted-brief coverage is adequate. Classification: coverage_ready. Status: ready for verification.',
        }),
        tool('diagnose-ready', 'emit_result', {
          outcome: 'coverage_ready',
          summary: 'Meaningful coverage is adequate and focused tests pass.',
        }),
        tool('verify-suite', 'run_command', { command: passingSuite }),
        tool('verify-status', 'write', {
          path: `record:///status.md?card=${childId}`,
          content:
            'Verification reran the affected deterministic suite successfully and confirmed meaningful, stable, scoped coverage.',
        }),
        tool('verify-done', 'emit_result', {
          outcome: 'done',
          summary: 'Affected suite and coverage verified.',
        }),
      ];
      if (executorCalls === 2 || executorCalls === 5)
        expect(latestToolResult(input)).toMatchObject({
          success: true,
          data: { exit_code: 0, status: 'exited' },
        });
      if (position.nodeId === 'diagnose')
        expect(outcomeEnum(input)).toEqual([
          'coverage_ready',
          'coverage_gap',
          'failing_test',
          'blocked',
          'failed',
        ]);
      if (position.nodeId === 'verify')
        expect(outcomeEnum(input)).toEqual([
          'done',
          'coverage_gap',
          'repair_needed',
          'blocked',
          'failed',
        ]);
      return complete(actions[executorCalls - 1]!);
    }, undefined, 'Independently verify the fixed arithmetic baseline; no source repair is assigned.', profile);
    supervisor = run.supervisor;
    childId = run.child.id;
    expect((await supervisor.startProject()).started).toBe(true);
    await waitUntil(() => supervisor.getStatus().status === 'stopped');
    expect(nodeInputs.map(({ node }) => node)).toEqual([
      'diagnose',
      'diagnose',
      'diagnose',
      'verify',
      'verify',
      'verify',
    ]);
    const firstVerify = nodeInputs.find(({ node }) => node === 'verify')!.input;
    expect(decodeTransition(transitionRows(firstVerify).at(-1)!.content)).toMatchObject({
      node: 'diagnose', outcome: 'coverage_ready', urls: [`record:///status.md?card=${childId}&v=1`],
    });
    const process = run.workflows.cardTypes.get('test')!;
    const verify = process.states.get('node:verify')!;
    if (verify.kind !== 'node') throw new Error('missing verify node');
    expect(firstVerify.providerConversation.messages).toContainEqual(
      expect.objectContaining({
        kind: 'synthetic_context',
        origin: 'dynamic',
        block_identity: `node-activation:${childId}:verify`,
        content: `Current workflow node 'verify':\n\n${process.processPrompts.get(agentExecution(verify).prompt.promptId)!.text}`,
      }),
    );
    expect(nodeInputs.some(({ node }) => node === 'add-coverage' || node === 'repair')).toBe(false);
    expect(run.cards.read(childId)!.lifecycle).toMatchObject({
      status: 'done',
      result: {
        kind: 'workflow-result',
        executor: { kind: 'agent', agent: 'executor' },
        node_id: 'verify',
        outcome: 'done',
        summary: 'Affected suite and coverage verified.',
        records: [{ name: 'status.md', url: expect.stringMatching(/&v=\d+$/u) }],
      },
    });
    expect(run.cards.read('project')!.lifecycle).toMatchObject({
      status: 'done',
      result: { outcome: 'complete_direct' },
    });
  });

  it('re-enters a genuinely blocked test from the retained old graph and completes through the new ready edge', async () => {
    const root = mkdtempSync(join(tmpdir(), 'specialized-test-blocked-reentry-'));
    roots.push(root);
    createProjectIdentity(root, 'Blocked test re-entry');
    const oldConfig = testConfig();
    delete oldConfig.card_types.test!.workflow.nodes.diagnose!.edges.coverage_ready;
    const oldStructural = compileProjectWorkflows(oldConfig, {
      defaultPromptRoot: resolveSystemTemplate('classic-typed').promptRoot,
    });
    publishInitialProjectRuntime(root, oldStructural);
    const child = new CardService(root, oldStructural).create({
      type: 'test',
      parent: 'project',
      title: 'Blocked test',
      bootstrap_content: 'Confirm the supplied fixture with meaningful focused coverage.',
      created_by: 'planner', bootstrap_author: { kind: 'agent', agent: 'planner' },
    });
    let oldPlannerCalls = 0;
    let oldExecutorCalls = 0;
    const oldRun = runtimeHarness(root, oldConfig, async (input) => {
      if (input.agentName === 'planner') {
        oldPlannerCalls += 1;
        if (oldPlannerCalls === 1)
          return complete(
            tool('old-activate', 'activate_card', {
              instructions: 'Complete the scoped child task with current evidence.',
              card_id: child.id,
            }),
          );
        if (oldPlannerCalls === 2)
          return complete(
            tool('old-parent-status', 'write', {
              path: 'record:///status.md?card=project',
              content: 'Test child is blocked on the unavailable fixture.',
            }),
          );
        if (oldPlannerCalls === 3)
          return complete(
            tool('old-parent-blocked', 'emit_result', {
              outcome: 'blocked',
              summary: 'Required fixture unavailable.',
            }),
          );
        throw new Error(`Unexpected old Planner call ${oldPlannerCalls}`);
      }
      oldExecutorCalls += 1;
      if (oldExecutorCalls === 1)
        return complete(
          tool('old-child-status', 'write', {
            path: `record:///status.md?card=${child.id}`,
            content:
              'Target identified, but the required fixture is unavailable. Classification: blocked.',
          }),
        );
      if (oldExecutorCalls === 2)
        return complete(
          tool('old-child-blocked', 'emit_result', {
            outcome: 'blocked',
            summary: 'Required fixture unavailable.',
          }),
        );
      throw new Error(`Unexpected old Executor call ${oldExecutorCalls}`);
    });
    expect((await oldRun.supervisor.startProject()).started).toBe(true);
    await waitUntil(() => oldRun.supervisor.getStatus().status === 'stopped');
    expect(oldRun.cards.read(child.id)!.lifecycle.status).toBe('blocked');
    expect(oldRun.cards.read('project')!.lifecycle.status).toBe('blocked');
    const retained = oldRun.cards.readRecordCurrent(child.id, 'status.md');
    if (retained.kind !== 'found' || retained.value.projection?.acceptedVersionUrl == null)
      throw new Error('missing retained blocked evidence');
    const retainedUrl = retained.value.projection.acceptedVersionUrl;

    const currentConfig = testConfig();
    const resolvedInput = 'The required fixture is now available; rerun diagnosis against it.';
    let plannerCalls = 0;
    let executorCalls = 0;
    let supervisor!: ReturnType<typeof createSupervisorRuntimeApi>;
    const nodes: string[] = [];
    let firstExecutorInput: LlmInvocationInput | undefined;
    const resumed = runtimeHarness(root, currentConfig, async (input) => {
      if (input.agentName === 'planner') {
        plannerCalls += 1;
        if (plannerCalls === 1)
          return complete(
            tool('resume-child', 'activate_card', {
              instructions: resolvedInput,
              card_id: child.id,
            }),
          );
        if (plannerCalls === 2)
          return complete(
            tool('resumed-parent-status', 'write', {
              path: 'record:///status.md?card=project',
              content: 'Previously blocked test is now verified.',
            }),
          );
        if (plannerCalls === 3)
          return complete(
            tool('resumed-parent-done', 'emit_result', {
              outcome: 'assess_completion',
              summary: 'Resolved test accepted.',
            }),
          );
        if (plannerCalls === 4) return complete(tool('resumed-objective-status', 'write', { path: 'record:///status.md?card=project', content: 'Resolved input permitted the existing blocked test to finish through current verification. Finite assigned objective is fulfilled without outstanding findings or continuing scope.' }));
        if (plannerCalls === 5) return complete(tool('resumed-objective-done', 'emit_result', { outcome: 'complete_direct', summary: 'Resolved test accepted.' }));
        throw new Error(`Unexpected resumed Planner call ${plannerCalls}`);
      }
      const position = supervisor
        .getActorRuntimeReadModel()
        .cards.find(({ cardId }) => cardId === child.id)?.processState;
      if (position?.kind !== 'node') throw new Error('missing resumed test position');
      nodes.push(position.nodeId);
      executorCalls += 1;
      if (!firstExecutorInput) firstExecutorInput = input;
      const actions = [
        tool('resumed-diagnose-suite', 'run_command', { command: passingSuite }),
        tool('resumed-diagnose-status', 'write', {
          path: `record:///status.md?card=${child.id}`,
          content:
            'Resolved fixture is available. Focused suite passes with meaningful adequate coverage. Classification: coverage_ready.',
        }),
        tool('resumed-ready', 'emit_result', {
          outcome: 'coverage_ready',
          summary: 'Resolved input confirms adequate passing coverage.',
        }),
        tool('resumed-verify-suite', 'run_command', { command: passingSuite }),
        tool('resumed-verify-status', 'write', {
          path: `record:///status.md?card=${child.id}`,
          content: 'Verification reran the affected suite and accepted its meaningful coverage.',
        }),
        tool('resumed-done', 'emit_result', {
          outcome: 'done',
          summary: 'Resolved test suite and coverage verified.',
        }),
      ];
      if (executorCalls === 2 || executorCalls === 5)
        expect(latestToolResult(input)).toMatchObject({
          success: true,
          data: { exit_code: 0, status: 'exited' },
        });
      return complete(actions[executorCalls - 1]!);
    });
    supervisor = resumed.supervisor;
    expect((await supervisor.startProject()).started).toBe(true);
    await waitUntil(() => supervisor.getStatus().status === 'stopped');
    expect(nodes).toEqual(['diagnose', 'diagnose', 'diagnose', 'verify', 'verify', 'verify']);
    expect(
      firstExecutorInput?.preparedContext?.stableBlocks.filter(
        (block) =>
          block.id.startsWith('parent-direction:') &&
          block.content.includes(JSON.stringify(resolvedInput)),
      ),
    ).toHaveLength(1);
    const retainedVersion = Number(retainedUrl.match(/&v=(\d+)$/u)![1]);
    expect(resumed.cards.readRecordVersion(child.id, 'status.md', retainedVersion)).toMatchObject({
      kind: 'found',
      value: {
        projection: {
          versionUrl: retainedUrl,
          artifact: {
            accepted: {
              content:
                'Target identified, but the required fixture is unavailable. Classification: blocked.',
            },
          },
        },
      },
    });
    expect(resumed.cards.read(child.id)!.lifecycle).toMatchObject({
      status: 'done',
      result: { node_id: 'verify', outcome: 'done' },
    });
    expect(resumed.cards.read('project')!.lifecycle.status).toBe('done');
  });

  it('re-enters retained STOPPED test state after a real abort-aware Supervisor Stop', async () => {
    const root = mkdtempSync(join(tmpdir(), 'specialized-test-stopped-reentry-'));
    roots.push(root);
    createProjectIdentity(root, 'Stopped test re-entry');
    const config = testConfig();
    const structural = compileProjectWorkflows(config, {
      defaultPromptRoot: resolveSystemTemplate('classic-typed').promptRoot,
    });
    publishInitialProjectRuntime(root, structural);
    const child = new CardService(root, structural).create({
      type: 'test',
      parent: 'project',
      title: 'Stopped test',
      bootstrap_content: 'Verify the already-covered baseline.',
      created_by: 'planner', bootstrap_author: { kind: 'agent', agent: 'planner' },
    });
    let pendingResolve!: () => void;
    const pendingReached = new Promise<void>((resolve) => {
      pendingResolve = resolve;
    });
    let firstPlannerCalls = 0;
    let firstExecutorCalls = 0;
    const first = runtimeHarness(root, config, async (input, signal) => {
      if (input.agentName === 'planner') {
        firstPlannerCalls += 1;
        if (firstPlannerCalls === 1)
          return complete(
            tool('first-activate', 'activate_card', {
              instructions: 'Complete the scoped child task with current evidence.',
              card_id: child.id,
            }),
          );
        throw new Error(`Unexpected first Planner call ${firstPlannerCalls}`);
      }
      firstExecutorCalls += 1;
      if (firstExecutorCalls === 1)
        return complete(tool('first-suite', 'run_command', { command: passingSuite }));
      if (firstExecutorCalls === 2) {
        expect(latestToolResult(input)).toMatchObject({
          success: true,
          data: { exit_code: 0, status: 'exited' },
        });
        return complete(
          tool('accepted-before-stop', 'write', {
            path: `record:///status.md?card=${child.id}`,
            content: 'Accepted pre-stop evidence: focused suite passed with meaningful coverage.',
          }),
        );
      }
      if (firstExecutorCalls === 3)
        return complete(
          tool('ready-before-stop', 'emit_result', {
            outcome: 'coverage_ready',
            summary: 'Pre-stop diagnosis accepted adequate passing coverage.',
          }),
        );
      if (firstExecutorCalls === 4) {
        pendingResolve();
        return new Promise<never>((_resolve, reject) => {
          if (signal.aborted) {
            reject(signal.reason);
            return;
          }
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
      }
      throw new Error(`Unexpected first Executor call ${firstExecutorCalls}`);
    });
    expect((await first.supervisor.startProject()).started).toBe(true);
    await pendingReached;
    const retained = first.cards.readRecordCurrent(child.id, 'status.md');
    if (retained.kind !== 'found' || retained.value.projection?.acceptedVersionUrl == null)
      throw new Error('missing accepted pre-stop evidence');
    const retainedUrl = retained.value.projection.acceptedVersionUrl;
    await expect(first.supervisor.stopProject()).resolves.toEqual({
      status: 'stopped',
      contained: true,
    });
    expect(first.supervisor.getStatus().status).toBe('stopped');

    let plannerCalls = 0;
    let executorCalls = 0;
    let supervisor!: ReturnType<typeof createSupervisorRuntimeApi>;
    const nodes: string[] = [];
    let firstResumedInput: LlmInvocationInput | undefined;
    const resumed = runtimeHarness(root, testConfig(), async (input) => {
      if (input.agentName === 'planner') {
        plannerCalls += 1;
        if (plannerCalls === 1)
          return complete(
            tool('stopped-activate', 'activate_card', {
              instructions: 'Complete the scoped child task with current evidence.',
              card_id: child.id,
            }),
          );
        if (plannerCalls === 2)
          return complete(
            tool('stopped-parent-status', 'write', {
              path: 'record:///status.md?card=project',
              content: 'Stopped test resumed and verified.',
            }),
          );
        if (plannerCalls === 3)
          return complete(
            tool('stopped-parent-done', 'emit_result', {
              outcome: 'assess_completion',
              summary: 'Resumed test accepted.',
            }),
          );
        if (plannerCalls === 4) return complete(tool('stopped-objective-status', 'write', { path: 'record:///status.md?card=project', content: 'Existing stopped test resumed through fresh diagnosis and verification; finite assigned objective fulfilled, with no remaining acceptance or continuing scope.' }));
        if (plannerCalls === 5) return complete(tool('stopped-objective-done', 'emit_result', { outcome: 'complete_direct', summary: 'Resumed test accepted.' }));
        throw new Error(`Unexpected resumed Planner call ${plannerCalls}`);
      }
      const position = supervisor
        .getActorRuntimeReadModel()
        .cards.find(({ cardId }) => cardId === child.id)?.processState;
      if (position?.kind !== 'node') throw new Error('missing stopped-reentry position');
      nodes.push(position.nodeId);
      executorCalls += 1;
      if (!firstResumedInput) {
        firstResumedInput = input;
        captureTestComposition('stopped-test-recovery-with-parent', input);
      }
      const actions = [
        tool('stopped-diagnose-suite', 'run_command', { command: passingSuite }),
        tool('stopped-diagnose-status', 'write', {
          path: `record:///status.md?card=${child.id}`,
          content:
            'After STOPPED re-entry, the focused suite passes with adequate meaningful coverage. Classification: coverage_ready.',
        }),
        tool('stopped-ready', 'emit_result', {
          outcome: 'coverage_ready',
          summary: 'Retained baseline remains adequately covered and passing.',
        }),
        tool('stopped-verify-suite', 'run_command', { command: passingSuite }),
        tool('stopped-verify-status', 'write', {
          path: `record:///status.md?card=${child.id}`,
          content: 'Post-stop verification accepted the affected suite and coverage.',
        }),
        tool('stopped-done', 'emit_result', {
          outcome: 'done',
          summary: 'Post-stop suite and coverage verified.',
        }),
      ];
      if (executorCalls === 2 || executorCalls === 5)
        expect(latestToolResult(input)).toMatchObject({
          success: true,
          data: { exit_code: 0, status: 'exited' },
        });
      return complete(actions[executorCalls - 1]!);
    });
    supervisor = resumed.supervisor;
    expect((await supervisor.startProject()).started).toBe(true);
    await waitUntil(() => supervisor.getStatus().status === 'stopped');
    expect(nodes).toEqual(['diagnose', 'diagnose', 'diagnose', 'verify', 'verify', 'verify']);
    expect(firstResumedInput!.providerConversation.messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'synthetic_context', origin: 'recovery_notice' }),
        expect.objectContaining({
          instruction_origin: 'workflow_prompt',
          content: resumed.workflows.cardTypes
            .get('test')!
            .processPrompts.get('stopped-recovery' as never)!.text,
        }),
      ]),
    );
    const retainedVersion = Number(retainedUrl.match(/&v=(\d+)$/u)![1]);
    expect(resumed.cards.readRecordVersion(child.id, 'status.md', retainedVersion)).toMatchObject({
      kind: 'found',
      value: {
        projection: {
          versionUrl: retainedUrl,
          artifact: {
            accepted: {
              content: 'Accepted pre-stop evidence: focused suite passed with meaningful coverage.',
            },
          },
        },
      },
    });
    const versions = resumed.cards.listCardVersions(child.id);
    if (versions.kind !== 'found') throw new Error('missing stopped child history');
    expect(versions.value.map(({ change }) => change?.change_reason)).toEqual(
      expect.arrayContaining(['recovery stopped lifecycle', 'STOPPED activation']),
    );
    expect(resumed.cards.read(child.id)!.lifecycle).toMatchObject({
      status: 'done',
      result: { node_id: 'verify', outcome: 'done' },
    });
  });

  it.each([
    {
      name: 'coverage gap',
      branch: 'gap' as const,
      nodes: [
        'diagnose',
        'diagnose',
        'add-coverage',
        'add-coverage',
        'add-coverage',
        'verify',
        'verify',
        'verify',
      ],
    },
    {
      name: 'failing test',
      branch: 'failure' as const,
      nodes: [
        'diagnose',
        'diagnose',
        'diagnose',
        'repair',
        'repair',
        'repair',
        'verify',
        'verify',
        'verify',
      ],
    },
  ])(
    'preserves the $name branch through focused work and verification',
    async ({ branch, nodes: expectedNodes }) => {
      let plannerCalls = 0;
      let executorCalls = 0;
      let supervisor!: ReturnType<typeof createSupervisorRuntimeApi>;
      let childId = '';
      const nodes: string[] = [];
      const run = harness('test', async (input) => {
        if (input.agentName === 'planner') {
          plannerCalls += 1;
          if (plannerCalls === 1)
            return complete(
              tool(`${branch}-activate`, 'activate_card', {
                instructions: 'Complete the scoped child task with current evidence.',
                card_id: childId,
              }),
            );
          if (plannerCalls === 2)
            return complete(
              tool(`${branch}-parent-status`, 'write', {
                path: 'record:///status.md?card=project',
                content: `${branch} branch completed through verification.`,
              }),
            );
          if (plannerCalls === 3)
            return complete(
              tool(`${branch}-parent-done`, 'emit_result', {
                outcome: 'assess_completion',
                summary: `${branch} branch accepted.`,
              }),
            );
          if (plannerCalls === 4) return complete(tool(`${branch}-objective-status`, 'write', { path: 'record:///status.md?card=project', content: `${branch} verification-owned acceptance fulfills the finite assigned objective; no remaining authorized work or outstanding review finding.` }));
          if (plannerCalls === 5) return complete(tool(`${branch}-objective-done`, 'emit_result', { outcome: 'complete_direct', summary: `${branch} branch accepted.` }));
          throw new Error(`Unexpected ${branch} Planner call ${plannerCalls}`);
        }
        const position = supervisor
          .getActorRuntimeReadModel()
          .cards.find(({ cardId }) => cardId === childId)?.processState;
        if (position?.kind !== 'node') throw new Error(`missing ${branch} test position`);
        nodes.push(position.nodeId);
        executorCalls += 1;
        if (branch === 'gap') {
          const actions = [
            tool('gap-status', 'write', {
              path: `record:///status.md?card=${childId}`,
              content:
                'Required arithmetic behavior 2 + 2 = 4 has no assertion. Add focused-test.cjs asserting that exact result. Classification: coverage_gap.',
            }),
            tool('gap-result', 'emit_result', {
              outcome: 'coverage_gap',
              summary: 'Missing assertion: focused-test.cjs must assert 2 + 2 equals 4.',
            }),
            tool('gap-suite', 'run_command', { command: addCoverageSuite }),
            tool('gap-added-status', 'write', {
              path: `record:///status.md?card=${childId}`,
              content: 'Meaningful focused coverage was added and its deterministic suite passes.',
            }),
            tool('gap-covered', 'emit_result', {
              outcome: 'coverage_passing',
              summary: 'Added coverage passes.',
            }),
            tool('gap-verify-suite', 'run_command', { command: verifyInstalledSuite }),
            tool('gap-verify-status', 'write', {
              path: `record:///status.md?card=${childId}`,
              content:
                'Verification accepted the affected suite and the new coverage meaning and scope.',
            }),
            tool('gap-done', 'emit_result', {
              outcome: 'done',
              summary: 'Added coverage verified.',
            }),
          ];
          if (executorCalls === 4 || executorCalls === 7)
            expect(latestToolResult(input)).toMatchObject({
              success: true,
              data: { exit_code: 0, status: 'exited' },
            });
          return complete(actions[executorCalls - 1]!);
        }
        const actions = [
          tool('failure-suite', 'run_command', { command: installFailingSuite }),
          tool('failure-status', 'write', {
            path: `record:///status.md?card=${childId}`,
            content:
              'Focused deterministic fixture failed as observed. Classification: failing_test.',
          }),
          tool('failure-result', 'emit_result', {
            outcome: 'failing_test',
            summary: 'Focused fixture failure observed.',
          }),
          tool('repair-suite', 'run_command', { command: repairSuite }),
          tool('repair-status', 'write', {
            path: `record:///status.md?card=${childId}`,
            content: 'The bounded fixture repair is exercised by a passing deterministic suite.',
          }),
          tool('repair-passing', 'emit_result', {
            outcome: 'tests_passing',
            summary: 'Focused repair passes.',
          }),
          tool('repair-verify-suite', 'run_command', { command: verifyInstalledSuite }),
          tool('repair-verify-status', 'write', {
            path: `record:///status.md?card=${childId}`,
            content: 'Verification accepted the repaired suite and meaningful coverage.',
          }),
          tool('repair-done', 'emit_result', {
            outcome: 'done',
            summary: 'Repaired suite and coverage verified.',
          }),
        ];
        if (executorCalls === 4)
          captureTestComposition('ordinary-authorized-repair-handoff', input);
        if (executorCalls === 5)
          captureTestComposition('ordinary-authorized-repair-continuation', input);
        if (executorCalls === 2) {
          const result = latestToolResult(input);
          expect(result).toMatchObject({ success: true, data: { status: 'failed' } });
          expect(result.data?.exit_code).not.toBe(0);
        }
        if (executorCalls === 5 || executorCalls === 8)
          expect(latestToolResult(input)).toMatchObject({
            success: true,
            data: { exit_code: 0, status: 'exited' },
          });
        return complete(actions[executorCalls - 1]!);
      });
      supervisor = run.supervisor;
      childId = run.child.id;
      expect((await supervisor.startProject()).started).toBe(true);
      await waitUntil(() => supervisor.getStatus().status === 'stopped');
      expect(nodes).toEqual(expectedNodes);
      expect(run.cards.read(childId)!.lifecycle).toMatchObject({
        status: 'done',
        result: { node_id: 'verify', outcome: 'done' },
      });
    },
  );

  it.each([false, true])('re-enters code green with increasing ordinals and versioned status evidence before refactor completion (marked correction=%s)', async marked => {
    let plannerCalls = 0;
    let executorCalls = 0;
    const ordinals: number[] = [];
    const transitions: string[] = [];
    let supervisor!: ReturnType<typeof createSupervisorRuntimeApi>;
    let childId = '';
    const starts: Array<{ node: string; input: LlmInvocationInput }> = [];
    const afterCorrections: LlmInvocationInput[] = [];
    const run = harness('code', async (input) => {
      if (input.agentName === 'planner') {
        plannerCalls += 1;
        if (plannerCalls === 1)
          return complete(
            tool('activate', 'activate_card', {
              instructions: 'Complete the scoped child task with current evidence.',
              card_id: childId,
            }),
          );
        if (plannerCalls === 2)
          return complete(
            tool('parent-write', 'write', {
              path: 'record:///status.md?card=project',
              content: 'Code child complete.',
            }),
          );
        if (plannerCalls === 3)
          return complete(
            tool('parent-done', 'emit_result', {
              outcome: 'assess_completion',
              summary: 'Code child accepted.',
            }),
          );
        if (plannerCalls === 4) return complete(tool('code-objective-status', 'write', { path: 'record:///status.md?card=project', content: 'Code child delivery evidence fulfills the finite assigned code objective; no outstanding independent acceptance requirement or continuing obligation remains.' }));
        if (plannerCalls === 5) return complete(tool('code-objective-done', 'emit_result', { outcome: 'complete_direct', summary: 'Code child accepted.' }));
        throw new Error(`Unexpected planner call ${plannerCalls}`);
      }
      executorCalls += 1;
      if (executorCalls >= 3) afterCorrections.push(input);
      const position = supervisor
        .getActorRuntimeReadModel()
        .cards.find(({ cardId }) => cardId === childId)?.processState;
      if (position?.kind !== 'node') throw new Error('missing active code position');
      if (ordinals.at(-1) !== position.executionOrdinal) {
        starts.push({ node: position.nodeId, input });
        ordinals.push(position.executionOrdinal);
        transitions.push(
          ...transitionRows(input)
            .slice(-1)
            .map(({ content }) => content),
        );
      }
      const actions = [
        { kind: 'message' as const, content: 'Plain prose is not an accepted workflow outcome.' },
        tool('invalid-result', 'emit_result', {
          outcome: 'not_a_declared_outcome',
          summary: 'Reject this invalid outcome.',
        }),
        tool('red-write', 'write', {
          path: `record:///status.md?card=${childId}`,
          content: 'Defect reproduced.',
        }),
        tool('red-result', 'emit_result', {
          outcome: 'red_confirmed',
          summary: 'Defect reproduced.',
        }),
        tool('green-one-write', 'write', {
          path: `record:///status.md?card=${childId}`,
          content: 'First repair remains red.',
        }),
        tool('green-one-result', 'emit_result', {
          outcome: 'still_red',
          summary: 'First repair remains red.',
        }),
        tool('green-two-write', 'write', {
          path: `record:///status.md?card=${childId}`,
          content: 'Second repair is green.',
        }),
        tool('green-two-result', 'emit_result', {
          outcome: 'green',
          summary: 'Focused check passes.',
        }),
        tool('refactor-write', 'write', {
          path: `record:///status.md?card=${childId}`,
          content: 'No further structural cleanup justified.',
        }),
        tool('refactor-result', 'emit_result', { outcome: 'done', summary: 'Repair complete.' }),
      ];
      return complete(actions[executorCalls - 1]!);
    }, undefined, undefined, 'classic-typed', marked);
    supervisor = run.supervisor;
    childId = run.child.id;
    expect((await supervisor.startProject()).started).toBe(true);
    await waitUntil(() => supervisor.getStatus().status === 'stopped');
    expect(ordinals).toEqual([0, 1, 2, 3]);
    expect(starts.map(({ node }) => node)).toEqual(['red', 'green', 'green', 'refactor']);
    assertRecordedNodeInstructions(run.root, starts);
    const rows = readConversation(run.root, `agent:executor:${childId}`).physicalRows;
    const red = run.workflows.cardTypes.get('code')!.states.get('node:red')!;
    if (red.kind !== 'node') throw new Error('Missing red correction owner.');
    const correction = run.workflows.cardTypes
      .get('code')!
      .processPrompts.get(agentExecution(red).correctionPrompt.promptId)!.text;
    const configuredCorrections = rows.filter((row) => row.content === correction);
    for (const row of configuredCorrections) {
      if (marked) expect(row.context_policy).toMatchObject({ show_once: [{ start: 0, end: correction.length }] });
      else expect(row.context_policy).not.toHaveProperty('show_once');
    }
    expect(afterCorrections.length).toBeGreaterThan(1);
    const failures = rows.filter(row => row.kind === 'text' && row.content.includes('attempts remaining'));
    expect(failures).toHaveLength(2);
    const pair = rows.filter(row => row.tool_call_id === 'invalid-result');
    expect(pair.map(row => row.kind)).toEqual(['tool_call', 'tool_result']);
    const [call, result] = pair;
    const invalid = { outcome: 'not_a_declared_outcome', summary: 'Reject this invalid outcome.' };
    expect(JSON.parse(call!.content).tool_calls).toEqual([
      { id: 'invalid-result', type: 'function', function: { name: 'emit_result', arguments: JSON.stringify(invalid) } },
    ]);
    expect(result!.id).toBe(call!.id.replace(':tool-call:', ':tool-result:'));
    expect(result!.context_policy).toMatchObject({ settlement_origin: 'executed' });
    const parsed = nodeResultSchema(run.workflows.cardTypes.get('code')!, 'node:red').safeParse(invalid);
    if (parsed.success) throw new Error('Expected invalid red outcome.');
    const issues = JSON.parse(parsed.error.message);
    expect(issues).toMatchObject([{ code: 'invalid_value', values: processNodeOutcomes(run.workflows.cardTypes.get('code')!, 'node:red'), path: ['outcome'] }]);
    const error = JSON.stringify(issues);
    expect(error).not.toContain(invalid.outcome);
    expect(JSON.parse(result!.content)).toEqual({ success: false, error });
    expect(failures.map(row => row.content)).toEqual([
      '\n\nValidation errors:\n- emit_result is required.\n\nCorrective attempts remaining before this node fails: 15.',
      `\n\nValidation errors:\n- ${error}\n\nCorrective attempts remaining before this node fails: 14.`,
    ]);
    for (const { providerConversation } of afterCorrections) {
      expect(providerConversation.messages.filter(item =>
        item.kind !== 'synthetic_context' && item.tool_call_id === 'invalid-result',
      ).map(item => item.content)).toEqual(pair.map(row => row.content));
      const contents = providerConversation.messages.map(item => item.content);
      expect(contents.filter(text => text === correction)).toHaveLength(marked ? 1 : 2);
      for (const failure of failures) expect(contents).toContain(failure.content);
    }
    expect(
      configuredCorrections.map((row) => ({ kind: row.kind, origin: row.instruction_origin })),
    ).toEqual([
      { kind: 'model_repair', origin: 'workflow_prompt' },
      { kind: 'text', origin: 'workflow_prompt' },
    ]);
    expect(
      rows
        .filter((row) => row.kind === 'text' && row.content.includes('attempts remaining'))
        .every((row) => row.instruction_origin === undefined),
    ).toBe(true);
    const acceptedVisits = [
      { node: 'red', outcome: 'red_confirmed', summary: 'Defect reproduced.', content: 'Defect reproduced.' },
      { node: 'green', outcome: 'still_red', summary: 'First repair remains red.', content: 'First repair remains red.' },
      { node: 'green', outcome: 'green', summary: 'Focused check passes.', content: 'Second repair is green.' },
    ];
    const factualPreludes = acceptedVisits.map(({ node, outcome, summary }, index) => ({
      node, outcome, summary, urls: [`record:///status.md?card=${childId}&v=${index + 1}`],
    }));
    expect(transitions.map(decodeTransition)).toEqual(factualPreludes);
    expect(rows.filter(isTransitionRow).map(row => decodeTransition(row.content))).toEqual(factualPreludes);
    for (const [index, visit] of acceptedVisits.entries()) {
      expect(run.cards.readRecordVersion(childId, 'status.md', index + 1)).toMatchObject({
        kind: 'found',
        value: { projection: { accepted: { source_version: index + 1, content: visit.content } } },
      });
    }
    expect(run.cards.read(run.child.id)!.lifecycle).toMatchObject({
      status: 'done',
      result: {
        kind: 'workflow-result',
        executor: { kind: 'agent', agent: 'executor' },
        node_id: 'refactor',
        outcome: 'done',
        summary: 'Repair complete.',
        records: [{ name: 'status.md', url: expect.stringMatching(/&v=\d+$/u) }],
      },
    });
  });

  it.each(['classic-typed', 'paad-typed', 'newloop'])('%s cycles clean architecture reviews, redrafts after system revision, and promotes the latest draft while exporting final review evidence', async (profile) => {
    let plannerCalls = 0;
    let executorCalls = 0;
    let reviewerCalls = 0;
    let supervisor!: ReturnType<typeof createSupervisorRuntimeApi>;
    let childId = '';
    const nodeStarts: Array<{ node: string; input: LlmInvocationInput }> = [];
    let releasePendingApproval!: () => void;
    const pendingApprovalReleased = new Promise<void>((resolve) => {
      releasePendingApproval = resolve;
    });
    let announcePendingApproval!: () => void;
    const pendingApprovalAnnounced = new Promise<void>((resolve) => {
      announcePendingApproval = resolve;
    });
    const run = harness('architecture', async (input) => {
      if (input.agentName === 'planner') {
        plannerCalls += 1;
        if (plannerCalls === 1)
          return complete(
            tool('activate', 'activate_card', {
              instructions: 'Complete the scoped child task with current evidence.',
              card_id: childId,
            }),
          );
        if (plannerCalls === 2)
          return complete(
            tool('parent-write', 'write', {
              path: 'record:///status.md?card=project',
              content: 'Architecture child complete.',
            }),
          );
        if (plannerCalls === 3)
          return complete(
            tool('parent-done', 'emit_result', {
              outcome: 'assess_completion',
              summary: 'Architecture child accepted.',
            }),
          );
        if (plannerCalls === 4) return complete(tool('architecture-objective-status', 'write', { path: 'record:///status.md?card=project', content: 'Architecture delivery and its independent component/system acceptance fulfill the finite assigned objective. No continuing work or unresolved acceptance remains.' }));
        if (plannerCalls === 5) return complete(tool('architecture-objective-done', 'emit_result', { outcome: 'complete_direct', summary: 'Architecture child accepted.' }));
        throw new Error(`Unexpected planner call ${plannerCalls}`);
      }
      const position = supervisor
        .getActorRuntimeReadModel()
        .cards.find(({ cardId }) => cardId === childId)?.processState;
      if (position?.kind !== 'node') throw new Error('missing architecture position');
      if (input.agentName === 'executor') {
        executorCalls += 1;
        if (executorCalls % 2 === 1) nodeStarts.push({ node: position.nodeId, input });
        const actions = [
          tool('draft-one-write', 'write', {
            path: `record:///status.md?card=${childId}`,
            content: 'Initial architecture draft.',
          }),
          tool('draft-one-result', 'emit_result', {
            outcome: 'ready_for_component_review',
            summary: 'Initial draft ready.',
          }),
          tool('draft-two-write', 'write', {
            path: `record:///status.md?card=${childId}`,
            content: 'Revised architecture draft cites system findings.',
          }),
          tool('draft-two-result', 'emit_result', {
            outcome: 'ready_for_component_review',
            summary: 'Revised draft ready.',
          }),
          tool('draft-three-write', 'write', {
            path: `record:///status.md?card=${childId}`,
            content: 'Notification-aware architecture draft.',
          }),
          tool('draft-three-result', 'emit_result', {
            outcome: 'ready_for_component_review',
            summary: 'Notification-aware draft ready.',
          }),
        ];
        return complete(actions[executorCalls - 1]!);
      }
      reviewerCalls += 1;
      if (reviewerCalls % 2 === 1) nodeStarts.push({ node: position.nodeId, input });
      const actions = [
        tool('component-one-write', 'write', {
          path: `record:///review.md?card=${childId}`,
          content: 'Component review approved.',
        }),
        tool('component-one-result', 'emit_result', {
          outcome: 'approved',
          summary: 'Component scope approved.',
        }),
        tool('system-one-write', 'write', {
          path: `record:///review.md?card=${childId}`,
          content: 'System revision required.',
        }),
        tool('system-one-result', 'emit_result', {
          outcome: 'revision_required',
          summary: profile === 'classic-typed'
            ? `Address integration invariant.\nRecords:\n- record:///review.md?card=${childId}&v=1`
            : 'Address integration invariant.',
        }),
        tool('component-two-write', 'write', {
          path: `record:///review.md?card=${childId}`,
          content: 'Revised component review approved.',
        }),
        tool('component-two-result', 'emit_result', {
          outcome: 'approved',
          summary: 'Revised component scope approved.',
        }),
        tool('system-two-write', 'write', {
          path: `record:///review.md?card=${childId}`,
          content: 'Final system review approved.',
        }),
        tool('system-two-result', 'emit_result', {
          outcome: 'approved',
          summary: 'System scope approved.',
        }),
        tool('component-three-write', 'write', {
          path: `record:///review.md?card=${childId}`,
          content: 'Notification-aware component review approved.',
        }),
        tool('component-three-result', 'emit_result', {
          outcome: 'approved',
          summary: 'Notification-aware component scope approved.',
        }),
        tool('system-three-write', 'write', {
          path: `record:///review.md?card=${childId}`,
          content: 'Notification-aware system review approved.',
        }),
        tool('system-three-result', 'emit_result', {
          outcome: 'approved',
          summary: 'Notification-aware system scope approved.',
        }),
      ];
      if (reviewerCalls === 8) {
        announcePendingApproval();
        await pendingApprovalReleased;
      }
      return complete(actions[reviewerCalls - 1]!);
    }, undefined, 'Exercise architecture.', profile);
    supervisor = run.supervisor;
    childId = run.child.id;
    expect((await supervisor.startProject()).started).toBe(true);
    await pendingApprovalAnnounced;
    const draft = run.workflows.cardTypes.get('architecture')!.states.get('node:draft')!;
    if (draft.kind !== 'node') throw new Error('Missing draft instruction owner.');
    const notificationText = `Reconsider the accepted architecture against the new deployment boundary.\nRecorded workflow instruction:\n${run.workflows.cardTypes.get('architecture')!.processPrompts.get(agentExecution(draft).prompt.promptId)!.text}`;
    expect(
      supervisor.notifyCard(childId, {
        id: '11111111-1111-4111-8111-111111111111',
        content: notificationText,
        created_at: '2026-09-14T00:00:00.000Z',
        source: 'test',
      }),
    ).toEqual({ ok: true, notificationId: '11111111-1111-4111-8111-111111111111' });
    releasePendingApproval();
    await waitUntil(() => supervisor.getStatus().status === 'stopped');
    expect(nodeStarts.map(({ node }) => node)).toEqual([
      'draft',
      'component-review',
      'system-review',
      'draft',
      'component-review',
      'system-review',
      'draft',
      'component-review',
      'system-review',
    ]);
    assertRecordedNodeInstructions(run.root, nodeStarts);
    const executorRows = readConversation(run.root, `agent:executor:${childId}`).physicalRows;
    const queued = executorRows.filter((row) => row.content === notificationTextFor(notificationText));
    expect(queued).toEqual([
      expect.objectContaining({ role: 'user', kind: 'text' }),
    ]);
    expect(queued[0]!.instruction_origin).toBeUndefined();
    const contexts = nodeStarts.slice(1).map(({ input }) => decodeTransition(transitionRows(input).at(-1)!.content));
    expect(contexts.map(context => context.node)).toEqual([
      'draft',
      'component-review',
      'system-review',
      'draft',
      'component-review',
      'system-review',
      'draft',
      'component-review',
    ]);
    for (const { node, input } of nodeStarts.slice(1)) {
      const messages = input.providerConversation.messages;
      const prelude = transitionRows(input).at(-1)!;
      const transitionIndex = messages.findIndex(row => row === prelude);
      expect(transitionIndex).toBeGreaterThanOrEqual(0);
      const facts = decodeTransition(prelude.content);
      expect(facts.urls).toEqual([expect.stringMatching(/^record:\/\/\/(status|review)\.md\?card=card-[a-z-]+&v=\d+$/u)]);
      const process = run.workflows.cardTypes.get('architecture')!;
      if (profile === 'classic-typed' && input === nodeStarts[3]!.input) {
        expect(input.agentName).toBe('executor');
        expect(node).toBe('draft');
        expect(facts).toEqual({
          node: 'system-review', outcome: 'revision_required',
          urls: [`record:///review.md?card=${childId}&v=2`],
          summary: `Address integration invariant.\nRecords:\n- record:///review.md?card=${childId}&v=1`,
        });
        const route = process.states.get('node:system-review')!.on.get('result:revision_required')!;
        if (route.semantic.kind !== 'configured-outcome' || !route.semantic.prompt)
          throw new Error('Missing system revision prompt');
        expect(messages[transitionIndex + 1]).toMatchObject({
          role: 'user', kind: 'text', content: process.processPrompts.get(route.semantic.prompt.promptId)!.text,
        });
        for (const [index, content] of ['Component review approved.', 'System revision required.'].entries()) {
          expect(run.cards.readRecordVersion(childId, 'review.md', index + 1)).toMatchObject({
            kind: 'found', value: { projection: { accepted: { source_version: index + 1, content } } },
          });
        }
      }
      const compiledNode = process.states.get(`node:${node}`)!;
      if (compiledNode.kind !== 'node') throw new Error(`missing compiled node ${node}`);
      const selectedText = process.processPrompts.get(agentExecution(compiledNode).prompt.promptId)!.text;
      expect(
        messages.filter(
          (row) =>
            row.kind === 'synthetic_context' &&
            row.origin === 'dynamic' &&
            row.block_identity === `node-activation:${childId}:${node}` &&
            row.content === `Current workflow node '${node}':\n\n${selectedText}`,
        ),
      ).toHaveLength(1);
      expect(messages.slice(transitionIndex + 1).some((row) => row.content === selectedText)).toBe(
        false,
      );
    }
    const reviewUrls = contexts.flatMap(context => context.urls)
      .filter(url => url.startsWith('record:///review.md?'));
    expect(reviewUrls).toEqual([1, 2, 3, 4, 5].map(version => `record:///review.md?card=${childId}&v=${version}`));
    for (const url of reviewUrls) {
      const version = Number(new URL(url).searchParams.get('v'));
      const record = run.cards.readRecordVersion(childId, 'review.md', version);
      expect(record.kind === 'found' && record.value.projection.versionUrl).toBe(url);
    }
    expect(
      nodeStarts
        .filter(({ input }) => input.agentName === 'reviewer')
        .every(({ input }) => !JSON.stringify(input).includes('new deployment boundary')),
    ).toBe(true);
    expect(
      nodeStarts.find(
        ({ node, input }) =>
          node === 'draft' && JSON.stringify(input).includes('new deployment boundary'),
      ),
    ).toBeDefined();
    expect(run.cards.read(childId)!.lifecycle).toMatchObject({
      status: 'done',
      result: {
        kind: 'workflow-result',
        executor: { kind: 'agent', agent: 'executor' },
        node_id: 'draft',
        outcome: 'ready_for_component_review',
        summary: 'Notification-aware draft ready.',
        records: [{ name: 'review.md', url: expect.stringMatching(/&v=\d+$/u) }],
      },
    });
    expect(run.cards.readRecordCurrent(childId, 'review.md')).toMatchObject({
      kind: 'found',
      value: {
        projection: { accepted: { content: 'Notification-aware system review approved.' } },
      },
    });
  });

  it.each(['classic-typed', 'paad-typed', 'newloop'])('%s keeps the compiled data node authoritative across compaction and advances schema_ready to validate in one Executor session', async (profile) => {
    const retainedHistory =
      'Owner constraint remains applicable. The runtime correction remains unresolved. An earlier implementation idea was proposed, not executed or accepted.';
    const summaryCalls: LlmInvocationInput[] = [];
    const nodeInputs: Array<{ node: string; input: LlmInvocationInput }> = [];
    let schemaCalls = 0;
    let validateCalls = 0;
    let plannerCalls = 0;
    let supervisor!: ReturnType<typeof createSupervisorRuntimeApi>;
    let childId = '';
    let run!: ReturnType<typeof harness>;
    let schemaRowsBeforeResult: ReturnType<typeof readConversation>['physicalRows'] = [];
    run = harness(
      'data',
      async (input) => {
        if (input.agentName === 'planner') {
          plannerCalls += 1;
          if (plannerCalls === 1)
            return complete(
              tool('activate-data', 'activate_card', {
                instructions: 'Complete the scoped child task with current evidence.',
                card_id: childId,
              }),
            );
          if (plannerCalls === 2)
            return complete(
              tool('parent-status', 'write', {
                path: 'record:///status.md?card=project',
                content: 'Data validation is blocked after schema admission.',
              }),
            );
          if (plannerCalls === 3)
            return complete(
              tool('parent-blocked', 'emit_result', {
                outcome: 'blocked',
                summary: 'Data validation requires external input.',
              }),
            );
          throw new Error(`Unexpected planner call ${plannerCalls}`);
        }
        const position = supervisor
          .getActorRuntimeReadModel()
          .cards.find(({ cardId }) => cardId === childId)?.processState;
        if (position?.kind !== 'node') throw new Error('missing data position');
        nodeInputs.push({ node: position.nodeId, input });
        if (position.nodeId === 'schema') {
          schemaCalls += 1;
          if (schemaCalls === 1) {
            const process = run.workflows.cardTypes.get('data')!;
            const implement = process.states.get('node:implement')!;
            if (implement.kind !== 'node') throw new Error('missing implement node');
            const oldText = process.processPrompts.get(agentExecution(implement).prompt.promptId)!.text;
            return complete({
              kind: 'message',
              content: `Current workflow node 'implement':\n\n${oldText}`,
            });
          }
          if (schemaCalls === 2)
            return complete(
              tool('schema-status', 'write', {
                path: `record:///status.md?card=${childId}`,
                content: `Draft schema with assumptions and representative evidence. ${'historical filler '.repeat(5000)}`,
              }),
            );
          if (schemaCalls === 3) {
            schemaRowsBeforeResult = readConversation(
              run.root,
              parseConversationSessionId(input.sessionId),
            ).physicalRows;
            return complete(
              tool('schema-ready', 'emit_result', {
                outcome: 'schema_ready',
                summary: 'Schema contract is ready for validation.',
              }),
            );
          }
        }
        if (position.nodeId === 'validate') {
          validateCalls += 1;
          if (validateCalls === 1)
            return complete(
              tool('validate-status', 'write', {
                path: `record:///status.md?card=${childId}`,
                content: 'Validation cannot finish without the external fixture.',
              }),
            );
          if (validateCalls === 2)
            return complete(
              tool('validate-blocked', 'emit_result', {
                outcome: 'blocked',
                summary: 'External fixture unavailable.',
              }),
            );
        }
        throw new Error(
          `Unexpected executor node/call ${position.nodeId}/${position.nodeId === 'schema' ? schemaCalls : validateCalls}`,
        );
      },
      { calls: summaryCalls, content: retainedHistory },
      'Exercise data.',
      profile,
    );
    supervisor = run.supervisor;
    childId = run.child.id;
    run.cards.enqueueNotification(childId, {
      id: '11111111-1111-4111-8111-111111111111',
      content: 'Owner constraint: preserve the supplied field names.',
      created_at: '2026-09-11T00:00:00.000Z',
      source: 'owner',
    });

    expect((await supervisor.startProject()).started).toBe(true);
    await waitUntil(() => supervisor.getStatus().status === 'stopped');
    if (summaryCalls.length === 0)
      throw new Error(
        `Expected compaction; observed nodes ${nodeInputs.map(({ node }) => node).join(',')}, project ${JSON.stringify(run.cards.read('project')!.lifecycle)}, and child ${JSON.stringify(run.cards.read(childId)!.lifecycle)}`,
      );
    expect(new Set(nodeInputs.map(({ input }) => input.sessionId))).toEqual(
      new Set([cardAgentSessionId('executor', childId)]),
    );
    const process = run.workflows.cardTypes.get('data')!;
    const summarizedSource = summaryCalls
      .flatMap(({ providerConversation }) =>
        providerConversation.messages.map(({ content }) => content),
      )
      .join('\n');
    const schemaForCorrection = process.states.get('node:schema')!;
    if (schemaForCorrection.kind !== 'node') throw new Error('missing schema correction owner');
    const delivered = notificationTextFor('Owner constraint: preserve the supplied field names.');
    const notices = nodeInputs[0]!.input.providerConversation.messages.filter(
      row => row.kind === 'text' && row.role === 'user' && row.content === delivered,
    );
    expect(notices).toHaveLength(1);
    const notice = notices[0]!;
    if (notice.kind !== 'text') throw new Error('Expected delivered data notice');
    expect(summarizedSource).toContain(directSummarySource(notice));
    expect(summarizedSource).toContain(
      process.processPrompts.get(agentExecution(schemaForCorrection).correctionPrompt.promptId)!.text,
    );
    expect(summarizedSource).toContain("Current workflow node 'implement':");
    const parentDirection = nodeInputs[0]!.input.preparedContext!.stableBlocks.find((block) =>
      block.id.startsWith('parent-direction:'),
    )!;
    for (const request of summaryCalls)
      expect(
        request.providerConversation.messages.some((message) =>
          message.content.includes(parentDirection.content),
        ),
      ).toBe(true);
    for (const { node, input } of nodeInputs) {
      const compiled = process.states.get(`node:${node}`)!;
      if (compiled.kind !== 'node') throw new Error(`missing data node ${node}`);
      const text = process.processPrompts.get(agentExecution(compiled).prompt.promptId)!.text;
      const prepared = `Current workflow node '${node}':\n\n${text}`;
      expect(
        input.providerConversation.messages.filter(
          (row) =>
            row.kind === 'synthetic_context' &&
            row.origin === 'dynamic' &&
            row.block_identity === `node-activation:${childId}:${node}` &&
            row.content === prepared,
        ),
      ).toHaveLength(1);
      expect(
        input.providerConversation.messages.reduce(
          (count, row) => count + row.content.split(text).length - 1,
          0,
        ),
      ).toBe(1);
      const contract = describeNodeResultContract(process, `node:${node}`);
      expect(input.systemPrompt.split(contract)).toHaveLength(2);
      if (!input.preparedContext) throw new Error(`missing prepared context for data node ${node}`);
      expect(input.preparedContext.stableBlocks).toHaveLength(3);
      expect(
        input.preparedContext.stableBlocks.find((block) =>
          block.id.startsWith('parent-direction:'),
        ),
      ).toEqual(parentDirection);
    }
    const firstValidate = nodeInputs.find(({ node }) => node === 'validate')!.input;
    expect(
      firstValidate.providerConversation.messages.filter(
        (row) =>
          row.kind === 'synthetic_context' &&
          row.origin === 'history_summary' &&
          row.content.endsWith(`\n${retainedHistory}`),
      ),
    ).toHaveLength(1);
    const transitionSession = cardAgentSessionId('executor', childId);
    const recordedTransitions = new Map(
      readConversationCatalog(run.root, transitionSession).versions.flatMap(({ version }) =>
        readHistoricalConversationSegment(run.root, transitionSession, version)
          .rows.filter(isTransitionRow)
          .filter(row => decodeTransition(row.content).node === 'schema')
          .map((row) => [row.id, row.content] as const),
      ),
    );
    expect(recordedTransitions.size).toBe(1);
    expect(decodeTransition([...recordedTransitions.values()][0]!)).toMatchObject({
      node: 'schema', outcome: 'schema_ready', urls: [`record:///status.md?card=${childId}&v=1`],
    });
    const schemaState = process.states.get('node:schema')!;
    if (schemaState.kind !== 'node') throw new Error('missing schema node');
    const schemaText = process.processPrompts.get(agentExecution(schemaState).prompt.promptId)!.text;
    const validateState = process.states.get('node:validate')!;
    if (validateState.kind !== 'node') throw new Error('missing validate node');
    const validateText = process.processPrompts.get(agentExecution(validateState).prompt.promptId)!.text;
    expect(
      schemaRowsBeforeResult.some(
        (row) =>
          row.content === `Current workflow node 'schema':\n\n${schemaText}` ||
          row.content === schemaText,
      ),
    ).toBe(false);
    const finalConversation = readConversation(run.root, cardAgentSessionId('executor', childId));
    if (globalThis.process.env.SAIVAGE_TEST_COMPOSITION_EVIDENCE) {
      const evidence = globalThis.process.env.SAIVAGE_TEST_COMPOSITION_EVIDENCE;
      mkdirSync(evidence, { recursive: true });
      writeFileSync(join(evidence, 'typed-data-whole-compositions.json'), JSON.stringify({
        basis: 'Synthetic offline production Supervisor/node/LLM/supplier/compactor composition; no provider transport or model comprehension claim',
        primary: nodeInputs.map(({ node, input }) => ({ node, systemPrompt: input.systemPrompt, tools: input.tools, preparedContext: input.preparedContext, providerConversation: input.providerConversation })),
        summary: summaryCalls.map(input => ({ systemPrompt: input.systemPrompt, tools: input.tools, providerConversation: input.providerConversation })),
        inheritedHistory: finalConversation.effectiveCompactedHistory,
        effectiveRequiredFacts: finalConversation.effectiveRequiredModelFacts,
      }, null, 2));
    }
    expect(
      finalConversation.physicalRows.some(
        (row) =>
          row.content === `Current workflow node 'validate':\n\n${validateText}` ||
          row.content === validateText,
      ),
    ).toBe(false);
    const historicalRows = readHistoricalConversationSegment(
      run.root,
      cardAgentSessionId('executor', childId),
      1,
    ).rows;
    expect(
      historicalRows.some(
        (row) =>
          row.role === 'assistant' && row.content.startsWith("Current workflow node 'implement':"),
      ),
    ).toBe(true);
    expect(
      historicalRows.some(
        (row) =>
          row.content === `Current workflow node 'schema':\n\n${schemaText}` ||
          row.content === schemaText ||
          row.content === `Current workflow node 'validate':\n\n${validateText}` ||
          row.content === validateText,
      ),
    ).toBe(false);
    const originalMarker = historicalRows.find(
      (row) =>
        row.kind === 'activity' &&
        parseActivationOpenPayload(row.content, row.session_id, row.timestamp),
    )!;
    const originalInstructions = parseActivationOpenPayload(
      originalMarker.content,
      originalMarker.session_id,
      originalMarker.timestamp,
    )!.instructions;
    expect(originalInstructions).toMatchObject({
      kind: 'prepared',
      role_text: nodeInputs[0]!.input.systemPrompt,
      node: { node_id: 'schema', text: `Current workflow node 'schema':\n\n${schemaText}` },
    });
    expect(
      JSON.parse(
        foldHistoricalConversationRows(historicalRows).find((row) => row.id === originalMarker.id)!
          .content,
      ).instructions,
    ).toEqual(originalInstructions);
    expect(summarizedSource).not.toContain(nodeInputs[0]!.input.systemPrompt);
    expect(summarizedSource).not.toContain('instruction_origin');
    expect(summarizedSource).not.toContain('Prepared instructions');
    const protectedCorrection = foldConversation(
      run.root,
      cardAgentSessionId('executor', childId),
    ).segmentContext;
    expect(protectedCorrection?.kind).toBe('compacted');
    if (!protectedCorrection) throw new Error('Missing compacted context.');
    expect(protectedCorrection.protected_prompts).toContainEqual(
      expect.objectContaining({
        source: expect.objectContaining({ segment_version: 1 }),
        message: expect.objectContaining({
          kind: 'model_repair',
          instruction_origin: 'workflow_prompt',
          content: process.processPrompts.get(agentExecution(schemaForCorrection).correctionPrompt.promptId)!.text,
        }),
      }),
    );
    const compactableEntry = historicalRows.find(
      (row) =>
        row.instruction_origin === 'workflow_prompt' &&
        row.kind === 'text' &&
        row.context_policy.kind === 'content' &&
        row.context_policy.compactable,
    )!;
    expect(compactableEntry).toBeDefined();
    expect(summarizedSource).toContain(compactableEntry.content);
    expect(
      protectedCorrection.protected_prompts.some(
        (entry) => entry.message.id === compactableEntry.id,
      ),
    ).toBe(false);
    expect(run.cards.read(childId)!.lifecycle).toMatchObject({
      status: 'blocked',
      result: {
        kind: 'workflow-result',
        executor: { kind: 'agent', agent: 'executor' },
        node_id: 'validate',
        outcome: 'blocked',
        records: [{ name: 'status.md', url: expect.stringMatching(/&v=\d+$/u) }],
      },
    });
  });
});
import { templateConfig } from '../helpers/system-template-config.js';
import { testNotificationAuthority } from '../helpers/capability-grants.js';
