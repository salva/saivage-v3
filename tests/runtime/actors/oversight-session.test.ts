import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { TEST_SELECTED_CONFIG_PATH } from '../../helpers/workspace-selected-config.js';
import { chatCall, chatChoice, chatTurnHttp } from '../../helpers/chat-turn-http.js';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { OversightSession } from '../../../src/runtime/actors/oversight-session.js';
import { ProjectOversight } from '../../../src/application/project-oversight.js';
import { Clock } from '../../helpers/oversight-clock.js';
import type { LlmInvocationInput } from '../../../src/runtime/actors/llm-invocation.js';
import { CardService } from '../../../src/cards/card-service.js';
import { deterministicSummarySerialization } from '../../helpers/summary-serialization.js';
import type { ProviderTurnCompletion } from '../../../src/contracts/index.js';
import type { LLMProviderPort } from '../../../src/runtime/actors/llm-actor.js';
import { surfaceToolDefinitions, type InvocationSurface } from '../../../src/tools/invocation.js';
import {
  BoundAgentToolSet,
  surfaceToolContracts,
} from '../../../src/tools/runtime-tool-catalog.js';
import { initProjectTree } from '../../helpers/canonical-project.js';
import {
  scriptedAdmissionProvider,
  testCompactionPolicy,
  testCompactor,
  unusedSummarizerProvider,
} from '../../helpers/llm-test-helpers.js';
import {
  testApplicationFatalDelivery,
  testApplicationFatalPort,
} from '../../helpers/test-application-fatal-port.js';
import { globalAgentConversationRoot } from '../../../src/persistence/layout.js';
import { PublicationOutcomeUnknownError, usableInputTokens } from '../../../src/contracts/index.js';
import { z } from 'zod';
import {
  defineTool,
  executedToolOutcome,
  OPERATIONAL_RESULT_POLICY_TEMPLATE,
} from '../../../src/tools/invocation.js';
import { toolSucceeded } from '../../../src/contracts/tool-result.js';
import { readConversation } from '../../../src/persistence/conversation-file.js';
import { readProviderExchangeEntries } from '../../../src/persistence/provider-exchange-log.js';
import { parseActivationOpenPayload, parseConversationSessionId } from '../../../src/schemas/index.js';
import { SummaryPolicyRefusalError } from '../../../src/runtime/actors/compaction/summarizer.js';
import type { CompactorPort } from '../../../src/runtime/actors/llm-actor.js';
import { InvocationService } from '../../../src/agents/invocation-service.js';
import { MemoryCandidateAvailability } from '../../../src/agents/candidate-availability.js';
import { createInvocationServiceProvider } from '../../../src/application/invocation-service-provider.js';
import { NO_FRESHNESS_EFFECTS } from '../../../src/contracts/index.js';
import { invocationProviderRegistry } from '../../helpers/invocation-provider-fixture.js';
import { DEFAULT_SYSTEM_TEMPLATE, resolveSystemTemplate } from '../../../src/config/system-templates/registry.js';
import { compileProjectWorkflows } from '../../../src/runtime/card-process/card-process-config.js';
import { effectiveSaivageConfigSchema } from '../../../src/schemas/saivage-config.js';
import { createPromptTemplateRegistry } from '../../../src/utils/prompt-api.js';
import { formatVocabularySnippet } from '../../../src/tools/prompt-api.js';
import {
  composeContextProjection,
} from '../../../src/runtime/actors/context/composition-projector.js';

const roots: string[] = [];
afterEach(() => {
  jest.restoreAllMocks();
  while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true });
});

function projectRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'oversight-session-'));
  roots.push(root);
  initProjectTree(root);
  return root;
}

function session(
  root: string,
  provider: LLMProviderPort,
  runtimeProjectionChanged = () => {},
  surface: InvocationSurface = { agentName: 'oversight', tools: new Map(), providers: [] },
  compactor: CompactorPort = testCompactor,
): OversightSession {
  return new OversightSession({
    sessionId: 'agent:oversight:global',
    agentName: 'oversight',
    surface,
    provider,
    conversations: {
      projectRoot: root,
      changes: { conversationChanged() {}, agentMembershipChanged: runtimeProjectionChanged },
    },
    promptTemplates: { render: () => ({ text: 'Perform proportionate project oversight.' }) },
    modelParams: { temperature: 0.2, maxTokens: 1000 },
    capabilityRequest: { requiresTools: false, requiresExclusiveToolChoice: true },
    candidateChain: [{ provider: 'test', account: null, model: 'test-model' }],
    routeUsableInputTokens: 80_000,
    compactionPolicy: testCompactionPolicy,
    compactor,
    summarizerProvider: unusedSummarizerProvider,
    runtimeProjectionChanged,
    fatalPort: testApplicationFatalPort,
    cardTypeVocabulary: ['project', 'goal', 'code'],
  });
}

const finalMessage = (content = 'No action needed.'): ProviderTurnCompletion => ({
  result: { kind: 'message', content },
  chatFinishControl: 'absent',
  provider_exchanges: [],
});

function assertPreparedCheck(root: string): void {
  const rows = readConversation(root, 'agent:oversight:global').physicalRows;
  const markers = rows.filter(
    (row) =>
      row.kind === 'activity' &&
      parseActivationOpenPayload(row.content, row.session_id, row.timestamp),
  );
  expect(markers).toHaveLength(1);
  const marker = markers[0]!;
  expect(
    parseActivationOpenPayload(marker.content, marker.session_id, marker.timestamp)?.instructions,
  ).toEqual({
    kind: 'prepared',
    activation_id: null,
    caller: { kind: 'global' },
    card: null,
    parent_direction: null,
    role_text: 'Perform proportionate project oversight.',
    node: null,
  });
}

function compiledCheck(root: string, profile: string, emptyGrants = false) {
  const template = resolveSystemTemplate(profile);
  const config = effectiveSaivageConfigSchema.parse(templateConfig(template));
  if (emptyGrants) config.agents[config.oversight.agent]!.capabilities.grants = [];
  const workflows = compileProjectWorkflows(config, { projectRoot: root, defaultPromptRoot: template.promptRoot });
  const prompts = createPromptTemplateRegistry(workflows);
  const store = new CardService(root, workflows);
  const queueNotification = jest.fn(async () => { throw new Error('no notification expected'); });
  const agentName = workflows.oversight.name;
  const sessionId = 'agent:oversight:global' as const;
  const cardTypeVocabulary = [...workflows.cardTypes.keys()];
  const surface = new BoundAgentToolSet(workflows.oversight.tools).bind({
    selectedConfigPath: TEST_SELECTED_CONFIG_PATH,
    scope: 'global',
    agentName,
    projectRoot: root,
    store,
    processRunner: {} as never,
    processOwnerId: sessionId,
    mcpToolInvocation: {} as never,
    observationToolContext: {
      agentName,
      projectRoot: root,
      store,
      processRunner: {} as never,
      eventQueries: {} as never,
      runtime: {} as never,
      queueNotification,
      captureExecutingLlmSnapshots: () => new Map(),
    },
    cardTypeVocabulary,
  });
  const expectedRole = prompts.render({ kind: 'global-agent' }, agentName, {
    vocabularySnippet: formatVocabularySnippet(cardTypeVocabulary),
  }).text;
  const lean = profile === 'lean';
  const options = {
    sessionId, agentName, surface, cardTypeVocabulary,
    conversations: {
      projectRoot: root,
      changes: { conversationChanged() {}, agentMembershipChanged() {} },
    },
    promptTemplates: prompts,
    modelParams: lean ? workflows.oversight.model : { temperature: 0.2, maxTokens: 1000 },
    capabilityRequest: { requiresTools: lean, requiresExclusiveToolChoice: true },
    candidateChain: [{ provider: 'test', account: null, model: 'test-model' }],
    routeUsableInputTokens: lean ? usableInputTokens(100_000, workflows.oversight.model.maxTokens, config.compaction.context_utilization_fraction) : 80_000,
    compactionPolicy: lean ? config.compaction : testCompactionPolicy,
    compactor: testCompactor,
    summarizerProvider: unusedSummarizerProvider,
    runtimeProjectionChanged() {},
    fatalPort: testApplicationFatalPort,
  };
  function inspect(input: LlmInvocationInput, label: string) {
    expect(input.systemPrompt).toBe(expectedRole);
    expect(input.preparedContext!.prefix.instructionText).toBe(expectedRole);
    expect(input.preparedContext!.stableBlocks).toEqual([]);
    expect(input.tools).toEqual(surfaceToolDefinitions(surface));
    expect(input.tools.map(tool => tool.function.name)).toEqual(workflows.oversight.tools.map(tool => tool.name));
    expect(input.compiledToolContracts).toEqual(surfaceToolContracts(surface));
    const directory = process.env.SAIVAGE_TEST_COMPOSITION_EVIDENCE;
    if (directory) {
      mkdirSync(directory, { recursive: true });
      writeFileSync(join(directory, `oversight-${profile}-${label}.json`), JSON.stringify({
        provenance: 'Synthetic project; actual actor input to scripted provider.',
        inputId: input.inputId,
        agentName: input.agentName,
        ...(lean && { capacity: input.preparedCompaction }),
        sessionId: input.sessionId,
        systemPrompt: input.systemPrompt,
        tools: input.tools,
        compiledToolContracts: input.compiledToolContracts,
        preparedContext: input.preparedContext,
        providerConversation: input.providerConversation,
      }, null, 2));
    }
  }
  return { options, inspect, store, queueNotification };
}

describe('OversightSession owned check settlement', () => {
  it('delivers fresh scheduled assignments and observed results alongside retained Oversight history', async () => {
    const root = projectRoot();
    const clock = new Clock();
    const intervalMs = 7_200_000;
    const activations = new Set<string>();
    let rowCount = 0;
    type Read = { id: string; section: 'children' | 'summary'; expected: object };

    function epoch(emptyGrants: boolean) {
      const { options, store, inspect, queueNotification } = compiledCheck(root, DEFAULT_SYSTEM_TEMPLATE, emptyGrants);
      let provider: LLMProviderPort;
      const owner = new ProjectOversight({
        enabled: true, intervalMs, clock, serviceEpoch: clock.wallNow(),
        agentName: options.agentName, sessionId: options.sessionId,
        createCheck: () => new OversightSession({ ...options, provider }),
        changed() {},
        onOwnerFailure(error) { throw error; },
      });
      owner.runtimeStatusChanged('running');

      async function tick(label: string, reads: Read[], final: string) {
        const inputs: LlmInvocationInput[] = [];
        const calls = reads.map(({ id, section }, index) => ({
          id: `${label}-${index}`, type: 'function' as const,
          function: { name: 'get_card', arguments: JSON.stringify({ id, section }) },
        }));
        provider = scriptedAdmissionProvider(async input => {
          const call = calls[inputs.length];
          inputs.push(input);
          if (!call) return finalMessage(final);
          return {
            result: { kind: 'tool_calls', tool_calls: [call] },
            chatFinishControl: 'absent', provider_exchanges: [],
          };
        });
        expect(owner.status()).toMatchObject({ state: 'waiting', remaining_wait_ms: intervalMs });
        clock.advance(intervalMs);
        expect(owner.status().state).toBe('checking');
        await owner.awaitCancelledCheck();
        expect(owner.status()).toMatchObject({
          state: 'waiting', remaining_wait_ms: intervalMs, last_attempt: { outcome: 'succeeded' },
        });
        expect(queueNotification).not.toHaveBeenCalled();
        expect(inputs).toHaveLength(reads.length + 1);
        const rows = readConversation(root, options.sessionId).physicalRows;
        const current = rows.slice(rowCount).filter(row =>
          row.kind !== 'activity' || JSON.parse(row.content).event !== 'llm_turn_started',
        );
        rowCount = rows.length;
        expect(current).toMatchObject([
          { kind: 'activity' },
          { kind: 'text', role: 'user' },
          ...calls.flatMap(call => [
            { kind: 'tool_call', tool: 'get_card', tool_call_id: call.id },
            { kind: 'tool_result', tool: 'get_card', tool_call_id: call.id },
          ]),
          { kind: 'text', role: 'assistant', content: final },
        ]);
        const marker = current[0]!;
        const entry = inputs[0]!;
        expect(parseActivationOpenPayload(marker.content, marker.session_id, marker.timestamp)).toMatchObject({
          input_id: entry.inputId, instructions: { kind: 'prepared', role_text: entry.systemPrompt },
        });
        expect(activations.has(entry.inputId)).toBe(false);
        activations.add(entry.inputId);
        if (emptyGrants) {
          expect(entry.tools).toEqual([]);
          expect(entry.compiledToolContracts).toEqual([]);
        } else {
          expect(entry.tools.map(tool => tool.function.name)).toContain('get_card');
        }
        const history = rows.filter(row => row.kind !== 'activity');
        const results: unknown[] = [];
        for (const [index, input] of inputs.entries()) {
          const phase = index === 0 ? 'entry' : `after-read-${index}`;
          inspect(input, `scheduled-${label}-${phase}`);
          const messages = input.providerConversation.messages.filter(row => row.kind !== 'synthetic_context');
          const last = current[1 + 2 * index]!;
          const visible = history.slice(0, history.indexOf(last) + 1);
          expect(messages).toMatchObject(visible.map(({ id, kind, content }) =>
            kind === 'text' ? { id, kind, content } : { id, kind },
          ));
          if (index > 0) {
            const result = JSON.parse(messages.at(-1)!.content);
            expect(result).toEqual(JSON.parse(last.content));
            expect(result).toMatchObject(reads[index - 1]!.expected);
            results.push(result);
          }
        }
        return results;
      }
      return { store, tick, close: () => owner.cleanupForApplicationStop() };
    }

    const children = (items: object[]): Read => ({
      id: 'project', section: 'children',
      expected: { success: true, data: { card_id: 'project', section: 'children', content: { items, next: null } } },
    });
    const scheduled = epoch(false);
    try {
      const baseline = await scheduled.tick('baseline', [children([])], 'Project has no linked children. No advice on child work.');
      const unchanged = await scheduled.tick('unchanged', [children([])], 'Project still has no linked children. No advice on child work.');
      expect(unchanged).toEqual(baseline);
      const goal = scheduled.store.create({
        parent: 'project', type: 'goal', title: 'Index coverage', bootstrap_content: 'Cover index selection.',
        created_by: 'analyst', bootstrap_author: { kind: 'agent', agent: 'analyst' },
      });
      const child = { id: goal.id, type: goal.type, title: goal.title };
      await scheduled.tick('changed', [
        children([child]),
        { id: goal.id, section: 'summary', expected: { success: true, data: { card: child, section: 'summary' } } },
      ], 'Project now links the Index coverage goal. Its summary alone suggests no useful advice.');
      await scheduled.tick('failed-read', [
        { id: 'card-missing', section: 'summary', expected: { success: false, error: expect.stringContaining('card-missing') } },
      ], 'The requested card was not found. I cannot assess its current progress.');
    } finally {
      await scheduled.close();
    }

    const restricted = epoch(true);
    try {
      await restricted.tick('no-grants', [], 'No observation tools are available. I cannot assess current progress.');
    } finally {
      await restricted.close();
    }
  });

  it.each(['classic', 'classic-typed', 'paad-typed', 'classic-git', 'newloop', 'newloop2', 'lean'])(
    'prepares the selected %s role again but still accepts a history-only second final without enforcing inspection',
    async (profile) => {
      const root = projectRoot();
      const { options, inspect } = compiledCheck(root, profile);
      const lean = profile === 'lean';
      let calls = 0;
      let compactions = 0;
      const captureCompaction = profile === 'classic';
      const readRows = () => readConversation(root, options.sessionId).sourceRows;
      let beforeCompaction: ReturnType<typeof readRows> | undefined;
      const provider = scriptedAdmissionProvider(async (input) => {
        calls++;
        inspect(input, `check-${calls === 3 ? '2-entry' : calls === 1 ? '1-entry' : '1-continuation'}`);
        if (lean) {
          expect(input.preparedCompaction!.triggerMessageThreshold).toBeGreaterThan(0);
          expect(input.preparedCompaction!.canonicalMessageHardCeiling).toBeGreaterThan(0);
        }
        if (calls === 2) {
          const result = input.providerConversation.messages.find(row => row.kind === 'tool_result' && row.tool_call_id === 'inspect-cards');
          expect(result).toBeDefined();
          expect(JSON.parse(result!.content)).toMatchObject({ success: true });
        }
        if (captureCompaction && calls === 3) expect(input.providerConversation.messages.some(
          row => row.kind === 'synthetic_context' && row.origin === 'history_summary',
        )).toBe(true);
        const directory = process.env.SAIVAGE_TEST_COMPOSITION_EVIDENCE;
        if (directory) {
          if (calls === 3) {
            const projection = composeContextProjection({
              sourceSessionId: parseConversationSessionId(input.sessionId),
              effectiveHistory: {
                summaryText:
                  'The previous scripted Oversight check returned "No action needed."',
                historyMessageId: 'synthetic-history-summary',
                sourceVersion: 1,
                coveredThroughMessageId: 'synthetic-previous-check-end',
                requiredModelFacts: {
                  latestRecovery: null,
                  latestContentPolicyRefusal: null,
                  latestRecordObservations: [],
                },
                protectedPrompts: [],
              },
              dynamicBlocks: [],
              uncoveredRows: (beforeCompaction ?? readRows())
                .filter((row) => row.role === 'user' && row.kind === 'text')
                .slice(-1),
            });
            writeFileSync(
              join(directory, `oversight-${profile}-synthetic-summary-projection.json`),
              JSON.stringify(
                {
                  provenance:
                    'Synthetic effective-history input, not an actual compaction or model summary; existing context projector with the actual current ingress suffix.',
                  providerConversation: projection,
                },
                null,
                2,
              ),
            );
          }
        }
        if (calls === 1) return {
          result: { kind: 'tool_calls', tool_calls: [{
            id: 'inspect-cards', type: 'function',
            function: { name: 'list_cards', arguments: '{}' },
          }] }, chatFinishControl: 'absent', provider_exchanges: [],
        } satisfies ProviderTurnCompletion;
        return finalMessage();
      });
      const createCheck = () =>
        new OversightSession({
          ...options,
          provider,
          compactionPolicy: captureCompaction ? { ...testCompactionPolicy, tail_fraction: 0.001 } : options.compactionPolicy,
          compactor: captureCompaction ? {
            shouldCompact: () => calls === 2 && compactions === 0,
            compact: async (input) => {
              // The cut can cover the activation marker or even the request itself.
              beforeCompaction = readRows();
              const result = await testCompactor.compact(input);
              expect(result.kind).toBe('compacted');
              compactions++;
              return result;
            },
          } : testCompactor,
          summarizerProvider: captureCompaction ? {
            ...unusedSummarizerProvider,
            serializeSummaryRequest: deterministicSummarySerialization,
            completeTurn: async (input) => {
              const directory = process.env.SAIVAGE_TEST_COMPOSITION_EVIDENCE;
              if (directory) writeFileSync(join(directory, `oversight-classic-summary-orientation-${compactions}.json`), JSON.stringify({
                kind: 'actual compactor execution with scripted summarizer; not model judgment',
                input,
              }, null, 2));
              return finalMessage();
            },
            projectProviderExchange: () => {},
          } : unusedSummarizerProvider,
        });
      await expect(createCheck().run()).resolves.toBe('succeeded');
      const firstInstructions = readConversation(root, 'agent:oversight:global').physicalRows.flatMap(row => {
        const marker = row.kind === 'activity' ? parseActivationOpenPayload(row.content, row.session_id, row.timestamp) : null;
        return marker ? [marker.instructions] : [];
      });
      expect(firstInstructions).toHaveLength(1);
      await expect(createCheck().run()).resolves.toBe('succeeded');
      expect(calls).toBe(3);
      if (captureCompaction) expect(compactions).toBe(1);
      const markers = (beforeCompaction ?? readRows()).flatMap(
        (row) => {
          const marker =
            row.kind === 'activity'
              ? parseActivationOpenPayload(row.content, row.session_id, row.timestamp)
              : null;
          return marker ? [marker] : [];
        },
      );
      expect(markers).toHaveLength(2);
      expect(markers[1]!.input_id).not.toBe(markers[0]!.input_id);
      expect(markers.at(-1)!.instructions).toEqual(firstInstructions[0]);
    },
  );

  it.each(['content_filter', 'length', 'stop', 'other'])('fails one parsed %s check before executor entry', async finish => {
    const root = projectRoot();
    const executor = jest.fn(async () => executedToolOutcome('none', toolSucceeded({ known: true })));
    const definition = defineTool({
      name: 'probe', description: 'probe', resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
      inputSchema: z.object({}).strict(), executor,
    });
    const surface: InvocationSurface = {
      agentName: 'oversight', tools: new Map([[definition.name, definition]]),
      providers: [{ providerName: 'probe', tools: [definition] }],
    };
    const http = await chatTurnHttp(chatChoice(finish, [
      chatCall('one', 'probe'), chatCall('two', 'probe', finish === 'length' ? '{' : '{}'),
    ]));
    try {
      const service = new InvocationService({
        projectRoot: root,
        registry: invocationProviderRegistry([{ provider: 'test', account: null, model: 'test-model' }], {}, {}, { test: http.url }),
        candidateAvailability: new MemoryCandidateAvailability(), freshness: NO_FRESHNESS_EFFECTS,
      });
      const check = session(root, createInvocationServiceProvider(service, root), () => {}, surface);
      await expect(check.run()).resolves.toBe('failed');
      expect(executor).not.toHaveBeenCalled();
      expect(http.requests).toHaveLength(1);
      expect(http.requests[0]!.parallel_tool_calls).toBe(true);
      const rows = readConversation(root, 'agent:oversight:global').physicalRows;
      expect(rows.some(r => ['tool_call', 'tool_result', 'provider_private'].includes(r.kind))).toBe(false);
      expect(rows.at(-1)!.kind).toBe('model_issue');
      expect(readProviderExchangeEntries(root, 'agent:oversight:global')).toMatchObject([
        { data: { payload: { status: 'ok', token_usage: { total_tokens: 110 }, finish_reason: finish,
          terminal_tool_fired: null, assistant_output_ids: [rows.at(-1)!.id] } } },
      ]);
    } finally {
      await http.close();
    }
  });

  it('matches a real-service late successful tool call through existing cancellation settlement without execution or continuation', async () => {
    const root = projectRoot();
    const executor = jest.fn(async () =>
      executedToolOutcome('none', toolSucceeded({ known: true })),
    );
    const definition = defineTool({
      name: 'probe',
      description: 'probe',
      resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
      inputSchema: z.object({}).strict(),
      executor,
    });
    const surface: InvocationSurface = {
      agentName: 'oversight',
      tools: new Map([[definition.name, definition]]),
      providers: [{ providerName: 'probe', tools: [definition] }],
    };
    const service = new InvocationService({
      projectRoot: root,
      registry: invocationProviderRegistry([
        { provider: 'test', account: null, model: 'test-model' },
      ]),
      candidateAvailability: new MemoryCandidateAvailability(),
      freshness: NO_FRESHNESS_EFFECTS,
    });
    const check = session(root, createInvocationServiceProvider(service, root), () => {}, surface);
    let release!: (response: Response) => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
          entered();
        }),
    );
    const pending = check.run();
    await started;
    check.cancel(new Error('runtime paused'));
    release(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                role: 'assistant',
                tool_calls: [
                  {
                    id: 'call-real',
                    type: 'function',
                    function: { name: 'probe', arguments: '{}' },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            },
          ],
        }),
        { status: 200 },
      ),
    );
    await expect(pending).resolves.toBe('cancelled');
    const rows = readConversation(root, 'agent:oversight:global').sourceRows;
    const marker = rows.find(
      (row) =>
        row.kind === 'activity' &&
        parseActivationOpenPayload(row.content, row.session_id, row.timestamp),
    )!;
    expect(
      parseActivationOpenPayload(marker.content, marker.session_id, marker.timestamp)?.instructions,
    ).toEqual({
      kind: 'prepared',
      activation_id: null,
      caller: { kind: 'global' },
      card: null,
      parent_direction: null,
      role_text: 'Perform proportionate project oversight.',
      node: null,
    });
    expect(rows.filter((row) => row.kind === 'tool_call')).toHaveLength(1);
    expect(rows.filter((row) => row.kind === 'tool_result')).toHaveLength(1);
    expect(rows.find((row) => row.kind === 'tool_result')).toMatchObject({
      tool_call_id: 'call-real',
      content: expect.stringContaining('operation was cancelled before it started'),
    });
    expect(rows.some((row) => row.kind === 'model_issue')).toBe(false);
    expect(executor).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
    await check.join();
  });

  it('renders the compiled global vocabulary values for every check', async () => {
    const root = projectRoot();
    const render = jest.fn(
      (_purpose, _agent, values: Record<string, string>) => ({ text: values.vocabularySnippet! }),
    );
    const check = new OversightSession({
      sessionId: 'agent:oversight:global',
      agentName: 'oversight',
      surface: { agentName: 'oversight', tools: new Map(), providers: [] },
      provider: scriptedAdmissionProvider(async input => {
        expect(input.modelParams).toStrictEqual({ temperature: 0.2, reasoningEffort: 'high' });
        return finalMessage();
      }),
      conversations: {
        projectRoot: root,
        changes: { conversationChanged() {}, agentMembershipChanged() {} },
      },
      promptTemplates: { render } as never,
      modelParams: { temperature: 0.2, maxTokens: 1000, reasoningEffort: 'high' },
      capabilityRequest: { requiresTools: false, requiresExclusiveToolChoice: true },
      candidateChain: [{ provider: 'test', account: null, model: 'test-model' }],
      routeUsableInputTokens: 80_000,
      compactionPolicy: testCompactionPolicy,
      compactor: testCompactor,
      summarizerProvider: unusedSummarizerProvider,
      runtimeProjectionChanged() {},
      fatalPort: testApplicationFatalPort,
      cardTypeVocabulary: ['project', 'custom-leaf'],
    });
    await expect(check.run()).resolves.toBe('succeeded');
    expect(render).toHaveBeenCalledWith({ kind: 'global-agent' }, 'oversight', {
      vocabularySnippet: expect.stringContaining('custom-leaf'),
    });
  });

  it('creates no conversation eagerly and invalidates global membership at first ingress publication', async () => {
    const root = projectRoot();
    const changed = jest.fn();
    expect(existsSync(globalAgentConversationRoot(root, 'oversight'))).toBe(false);
    const check = session(
      root,
      scriptedAdmissionProvider(async () => finalMessage()),
      changed,
    );
    expect(existsSync(globalAgentConversationRoot(root, 'oversight'))).toBe(false);
    await expect(check.run()).resolves.toBe('succeeded');
    expect(existsSync(globalAgentConversationRoot(root, 'oversight'))).toBe(true);
    expect(changed).toHaveBeenCalled();
  });

  it('settles an ordinary final response and permits a later check on the same durable session', async () => {
    const root = projectRoot();
    const complete = jest.fn(async () => finalMessage());
    await expect(session(root, scriptedAdmissionProvider(complete)).run()).resolves.toBe(
      'succeeded',
    );
    await expect(session(root, scriptedAdmissionProvider(complete)).run()).resolves.toBe(
      'succeeded',
    );
    expect(complete).toHaveBeenCalledTimes(2);
  });

  it('settles a prompt-policy summary block as one failed check and lets a fresh check reuse the canonical session', async () => {
    const root = projectRoot();
    const complete = jest.fn(async () => finalMessage());
    const compact = jest
      .fn<CompactorPort['compact']>()
      .mockRejectedValueOnce(
        new SummaryPolicyRefusalError(
          '00000000-0000-4000-8000-000000000099',
          new Error('RAW PROVIDER FLAG'),
        ),
      )
      .mockImplementationOnce(async ({ input }) => ({
        kind: 'compacted' as const,
        summaryRefusal: null,
        providerConversation: input.providerConversation,
        estimatedProviderMessageTokens: 1,
      }));
    const compactor: CompactorPort = { shouldCompact: () => true, compact };

    await expect(
      session(root, scriptedAdmissionProvider(complete), () => {}, undefined, compactor).run(),
    ).resolves.toBe('failed');
    expect(complete).not.toHaveBeenCalled();
    assertPreparedCheck(root);
    const rows = readConversation(root, 'agent:oversight:global').physicalRows;
    expect(
      rows.filter(
        (row) => row.kind === 'activity' && JSON.parse(row.content).event === 'llm_turn_started',
      ),
    ).toEqual([]);
    expect(readProviderExchangeEntries(root, 'agent:oversight:global')).toEqual([]);
    expect(
      readConversation(root, 'agent:oversight:global').sourceRows.some((row) =>
        row.content.includes('RAW PROVIDER FLAG'),
      ),
    ).toBe(false);

    await expect(
      session(root, scriptedAdmissionProvider(complete), () => {}, undefined, compactor).run(),
    ).resolves.toBe('succeeded');
    expect(compact).toHaveBeenCalledTimes(2);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it('invalidates scoped membership after outer check ownership clears', async () => {
    const root = projectRoot();
    let release!: () => void;
    let check!: OversightSession;
    const snapshots: Array<ReturnType<OversightSession['executingLlmSnapshot']>> = [];
    const changed = jest.fn(() => snapshots.push(check.executingLlmSnapshot()));
    const wait = { purpose: 'primary', reason: 'standard', outage: null, reevaluateAt: '2026-09-08T10:00:30.000Z' } as const;
    const provider: LLMProviderPort = {
      ...scriptedAdmissionProvider(async () => finalMessage()),
      async executeAdmittedWithRecovery(_admitted, _publish, _signal, observeWait) {
        observeWait!(wait);
        await new Promise<void>((resolve) => { release = resolve; });
        observeWait!(null);
        return finalMessage();
      },
    };
    check = session(root, provider, changed);
    const task = check.run();
    while (!release) await Promise.resolve();
    expect(snapshots.at(-1)).toMatchObject({ sessionId: 'agent:oversight:global', cardId: null, providerWait: wait });
    snapshots.length = 0;
    release();
    await expect(task).resolves.toBe('succeeded');
    expect(changed).toHaveBeenCalled();
    expect(snapshots[0]).toMatchObject({ sessionId: 'agent:oversight:global', providerWait: null });
    expect(snapshots.at(-1)).toBeNull();
  });

  it('classifies known local exact-admission failure as reusable ordinary failure', async () => {
    const root = projectRoot();
    const base = scriptedAdmissionProvider(async () => finalMessage());
    const provider: LLMProviderPort = {
      ...base,
      async preparePrimaryRequestAdmission(input, signal) {
        const admitted = await base.preparePrimaryRequestAdmission(input, signal);
        return {
          kind: 'local_admission_failed',
          routePass: admitted.routePass,
          candidates: admitted.candidates,
          bindings: admitted.bindings,
        };
      },
    };
    await expect(session(root, provider).run()).resolves.toBe('failed');
    assertPreparedCheck(root);
    await expect(
      session(
        root,
        scriptedAdmissionProvider(async () => finalMessage()),
      ).run(),
    ).resolves.toBe('succeeded');
  });

  it('settles provider cancellation without turning it into owner failure', async () => {
    const root = projectRoot();
    let entered!: () => void;
    const provider = scriptedAdmissionProvider(async (_input, signal) => {
      entered();
      return new Promise<ProviderTurnCompletion>((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
      );
    });
    const check = session(root, provider);
    const providerEntered = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const task = check.run();
    await providerEntered;
    expect(() => check.assertEffectSignal(new AbortController().signal)).toThrow(/does not belong/);
    check.cancel(new Error('runtime paused'));
    await expect(task).resolves.toBe('cancelled');
    assertPreparedCheck(root);
  });

  it('retains only prepared instruction evidence when cancelled after ingress before provider admission', async () => {
    const root = projectRoot();
    const complete = jest.fn(async () => finalMessage());
    const base = scriptedAdmissionProvider(complete);
    let check!: OversightSession;
    const provider: LLMProviderPort = {
      ...base,
      async preparePrimaryRequestAdmission(_input, signal) {
        check.cancel(new Error('cancel before admission'));
        signal.throwIfAborted();
        throw new Error('Cancellation did not abort admission.');
      },
    };
    check = session(root, provider);
    await expect(check.run()).resolves.toBe('cancelled');
    expect(complete).not.toHaveBeenCalled();
    assertPreparedCheck(root);
  });

  it('publishes an entered tool result exactly once when cancellation wins after executor entry', async () => {
    const root = projectRoot();
    const reason = new Error('runtime paused');
    let check!: OversightSession;
    let providerCalls = 0;
    let executions = 0;
    const definition = defineTool({
      name: 'probe',
      description: 'bounded probe',
      resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
      inputSchema: z.object({}).strict(),
      executor: async () => {
        executions += 1;
        check.cancel(reason);
        return executedToolOutcome('none', toolSucceeded({ known: true }));
      },
    });
    const surface: InvocationSurface = {
      agentName: 'oversight',
      tools: new Map([[definition.name, definition]]),
      providers: [{ providerName: 'probe', tools: [definition] }],
    };
    const provider = scriptedAdmissionProvider(async () => {
      providerCalls += 1;
      if (providerCalls > 1) throw new Error('cancelled check continued to the model');
      return {
        result: {
          kind: 'tool_calls',
          tool_calls: [
            { id: 'probe-1', type: 'function', function: { name: 'probe', arguments: '{}' } },
          ],
        },
        chatFinishControl: 'absent',
        provider_exchanges: [],
      } satisfies ProviderTurnCompletion;
    });
    check = session(root, provider, () => {}, surface);
    await expect(check.run()).resolves.toBe('cancelled');
    expect(executions).toBe(1);
    expect(providerCalls).toBe(1);
    const rows = readConversation(root, 'agent:oversight:global').physicalRows;
    expect(
      rows.filter((row) => row.kind === 'tool_call' && row.tool_call_id === 'probe-1'),
    ).toHaveLength(1);
    const results = rows.filter(
      (row) => row.kind === 'tool_result' && row.tool_call_id === 'probe-1',
    );
    expect(results).toHaveLength(1);
    expect(results[0]!.content).toContain('known');
  });

  it('rejects an unexpected provider-boundary invariant instead of masking it as ordinary failure', async () => {
    const root = projectRoot();
    const failure = new Error('provider invariant');
    const check = session(
      root,
      scriptedAdmissionProvider(async () => {
        throw failure;
      }),
    );
    await expect(check.run()).rejects.toBe(failure);
    assertPreparedCheck(root);
  });

  it('delivers publication uncertainty to the nonreturning fatal boundary rather than ordinary failure', async () => {
    const root = projectRoot();
    const publication = new PublicationOutcomeUnknownError();
    const check = session(
      root,
      scriptedAdmissionProvider(async () => {
        throw publication;
      }),
    );
    await expect(check.run()).rejects.toBe(testApplicationFatalDelivery);
  });
});
import { templateConfig } from '../../helpers/system-template-config.js';
