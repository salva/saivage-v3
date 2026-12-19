import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { TEST_SELECTED_CONFIG_PATH } from '../helpers/workspace-selected-config.js';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isSeq } from 'yaml';
import { z } from 'zod';

import { AnalystRuntime, AnalystSession, AnalystTurnBusyError } from '../../src/runtime/actors/analyst-session.js';
import { testApplicationFatalPort } from '../helpers/test-application-fatal-port.js';
import type { ProviderTurnCompletion } from '../../src/contracts/index.js';
import type { LlmToolInvocationContext } from '../../src/runtime/actors/executing-llm-snapshot.js';
import type { LlmInvocationInput } from '../../src/runtime/actors/llm-invocation.js';
import { defineTool, executedToolOutcome, OPERATIONAL_RESULT_POLICY_TEMPLATE, type InvocationSurface, type ToolExecutionResult } from '../../src/tools/invocation.js';
import { toolFailed, toolSucceeded } from '../../src/contracts/tool-result.js';
import { CardService, initProjectTree } from '../helpers/canonical-project.js';
import { createSupervisorRuntimeApi } from '../../src/runtime/actors/supervisor-runtime-api.js';
import { RuntimeGate } from '../../src/runtime/runtime-gate.js';
import { createObservedCollections } from '../../src/retrieval/index.js';
import { createTestDirectProcessScope, createTestProcessRunner } from '../helpers/test-process-runner.js';
import { createTestPromptTemplateRegistry } from '../helpers/prompt-template-registry.js';
import { testAutonomousCompaction } from '../helpers/llm-test-helpers.js';
import { scriptedAdmissionProvider, testCompactionPolicy, unusedMcpToolInvocation, unusedSummarizerProvider } from '../helpers/llm-test-helpers.js';
import { TEST_SAIVAGE_CONFIG } from '../helpers/test-saivage-config.js';
import { appendConversationBatch, readConversation, readCurrentConversationSegment } from '../../src/persistence/conversation-file.js';
import { canonicalJson, joinRenderedText, parseActivationOpenPayload, sha256Hex } from '../../src/schemas/index.js';
import { AnalystInterventionNotReadyError, PublicationOutcomeUnknownError, type ApplicationFatalPort, type RestartCapability } from '../../src/contracts/index.js';
import type { ReconfigureParams } from '../../src/config/index.js';
import { globalAgentConversationVersionFile } from '../../src/persistence/layout.js';
import { deterministicRoundId } from '../../src/schemas/round-id-server.js';
import { buildGlobalAgentIngressRows } from '../../src/runtime/actors/conversation-session.js';
import { toolCallRowPolicy } from '../helpers/row-policy-fixtures.js';
import { ConversationLLMActor } from '../../src/runtime/actors/llm-actor.js';
import { ActivationOperationTracker } from '../../src/runtime/actors/invocation-lifecycle.js';
import { deferred } from '../../src/runtime/actors/deferred.js';
import { analystRuntimeToolBinders } from '../../src/tools/analyst-runtime-tools.js';
import { analystMiscToolBinders } from '../../src/tools/analyst-misc-tools.js';
import { createAnalystMutationServices } from '../../src/application/analyst-mutation-services.js';
import { EventQueryService } from '../../src/application/event-query-service.js';
import { listControlActions } from '../../src/persistence/control-action-audit.js';
import { createTestConfigAuthority } from '../helpers/project-config.js';
import type { ToolContext } from '../../src/tools/analyst-tool-types.js';
import { runtimeFailure } from '../helpers/workflow-result.js';
import { InvocationService } from '../../src/agents/invocation-service.js';
import { MemoryCandidateAvailability } from '../../src/agents/candidate-availability.js';
import { createInvocationServiceProvider } from '../../src/application/invocation-service-provider.js';
import { NO_FRESHNESS_EFFECTS, type Candidate } from '../../src/contracts/index.js';
import { chatSuccess, invocationProviderRegistry } from '../helpers/invocation-provider-fixture.js';
import { foldHistoricalConversationRows } from '../../src/application/read-models/agent-conversation-read-model.js';
import { projectLiveToolInvocation } from '../../src/tools/tool-invocation-outbound.js';
import { ChatToolInvocationSchema } from '../../src/contracts/operator-api-chats.js';

const roots: string[] = [];
afterEach(() => { jest.restoreAllMocks(); while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });

function toolCall(argumentsJson: string, toolName = 'demo'): ProviderTurnCompletion {
  return {
    result: { kind: 'tool_calls', tool_calls: [{ id: 'call-1', type: 'function', function: { name: toolName, arguments: argumentsJson } }] },
    provider_exchanges: [],
    chatFinishControl: 'tool_stop',
  };
}

function analyst(
  argumentsJson: string,
  executor: (args: { value: string }, signal: AbortSignal, context?: LlmToolInvocationContext) => Promise<ToolExecutionResult<'none'>>,
  options: { toolCount?: number; runtimeProjectionChanged?: () => void; prepareSurface?: () => void; toolName?: string; requestedToolName?: string; restartCapability?: RestartCapability; beforeContinuation?: (projectRoot: string) => void; fatalPort?: ApplicationFatalPort; conversationChanged?: (target: { session_id: string; segment_id: string; segment_version: number; visible_message_id: string | null }) => void; chat?: { candidate: Candidate; activeValue: string } } = {},
) {
  const projectRoot = mkdtempSync(join(tmpdir(), 'analyst-tool-invocation-'));
  roots.push(projectRoot);
  initProjectTree(projectRoot);
  const definition = defineTool({
    name: options.toolName ?? 'demo',
    description: 'Demo tool.',
    resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
    inputSchema: z.object({ value: z.string() }).strict(),
    executor: (args, signal, context) => {
      if (context?.kind !== 'llm') throw new Error('Expected real LLM invocation.');
      return executor(args, signal, context);
    },
  });
  let surface: InvocationSurface = { agentName: 'analyst', tools: new Map([[definition.name, definition]]), providers: [{ providerName: 'demo', tools: [definition] }] };
  const capabilityRequest = { requiresTools: true, requiresExclusiveToolChoice: true } as const;
  let turns = 0;
  const completeTurn = jest.fn(async (_input:LlmInvocationInput): Promise<ProviderTurnCompletion> => {
    turns += 1;
    if (turns <= (options.toolCount ?? 1)) return toolCall(argumentsJson, options.requestedToolName ?? options.toolName);
    options.beforeContinuation?.(projectRoot);
    return { result: { kind: 'message', content: 'done' }, provider_exchanges: [], chatFinishControl: 'normal_stop' };
  });
  const cardStore = new CardService(projectRoot);
  const list = jest.spyOn(cardStore, 'list');
  const provider = options.chat
    ? createInvocationServiceProvider(new InvocationService({
        projectRoot,
        registry: invocationProviderRegistry([options.chat.candidate], {}, { [options.chat.candidate.provider]: options.chat.activeValue }),
        candidateAvailability: new MemoryCandidateAvailability(),
        freshness: NO_FRESHNESS_EFFECTS,
      }), projectRoot)
    : scriptedAdmissionProvider(completeTurn);
  const session = new AnalystSession({
    cardTypeVocabulary: ['project','goal','architecture','code','test','doc','data','research','ops'],
    fatalPort: options.fatalPort ?? testApplicationFatalPort,
    sessionId: 'agent:analyst:global',
    agentName: 'analyst', modelParams: { temperature: 0, maxTokens: 1000 }, capabilityRequest,
    candidateChain: [options.chat?.candidate ?? { provider: 'test', account: null, model: 'test-model' }],
    routeUsableInputTokens: 80_000,
    promptTemplates: options.requestedToolName === 'start_project' ? createTestPromptTemplateRegistry() : { render: () => ({ text: 'test analyst prompt' }) },
    restartCapability: options.restartCapability ?? { available: false },
    provider,
    conversations: options.conversationChanged ? { projectRoot, changes: { conversationChanged: options.conversationChanged, agentMembershipChanged() {} } } : { projectRoot },
    compactionPolicy: testCompactionPolicy,
    compactor: { shouldCompact: () => false, compact: () => Promise.reject(new Error('Unexpected compaction.')) },
    summarizerProvider: unusedSummarizerProvider,
    cardStore,
    runtimeCurrent: () => ({ status: 'stopped' as const, currentCardId: null }),
    runtimeProjectionChanged: options.runtimeProjectionChanged ?? (() => {}),
    createInvocationSurface: () => { options.prepareSurface?.(); return surface; },
    shutdownProcesses: async () => {},
  });
  const createSession = jest.fn(() => session);
  const runtime = new AnalystRuntime({ assertIngressAllowed() {}, internalEnabled: true, createSession, getAvailableToolNames: () => [definition.name], terminateRoot: async () => ({ selected: [], stopped: [], failed: [] }) });
  return { session, runtime, createSession, completeTurn, capabilityRequest, projectRoot, list, cardStore, setSurface(next: InvocationSurface) { surface = next; } };
}

describe('Analyst parsed tool invocation', () => {
  it('returns the exact ordered receipts, including skipped members, before a single corrective answer', async () => {
    const executor = jest.fn(async () => executedToolOutcome('none', toolSucceeded({ retained: true })));
    const test = analyst('{}', executor, {toolCount: 0});
    test.completeTurn.mockResolvedValueOnce({
      chatFinishControl: 'tool_stop', provider_exchanges: [],
      result: {kind:'tool_calls', tool_calls:['{"value":"first"}','{','{"value":"third"}'].map((raw,i)=>({
        type:'function',id:`batch-${i}`,function:{name:'demo',arguments:raw},
      }))},
    });
    const response = await test.runtime.submit({userContent:'batch'});
    await test.runtime.awaitNaturalTurnCompletion();
    const results = readConversation(test.projectRoot,'agent:analyst:global').sourceRows.filter(row=>row.kind==='tool_result');
    expect(executor).toHaveBeenCalledTimes(1);
    expect(test.completeTurn).toHaveBeenCalledTimes(2);
    expect(response.toolInvocations?.map(entry=>entry.params)).toEqual([{value:'first'},{},{value:'third'}]);
    expect(response.toolInvocations?.map(entry=>entry.toolCallId)).toEqual(['batch-0','batch-1','batch-2']);
    expect(response.toolInvocations?.map(entry=>entry.result)).toEqual(results.map(row=>JSON.parse(row.content)));
    expect(results[2]!.content).toContain('earlier tool call failed');
  });

  it('settles full safe prose once per call and only shortens the continuation view', async () => {
    const renders = [
      joinRenderedText([{ text: '😀', show_once: true }, { text: 'é', show_once: true }, { text: '\n"\\' }]),
      joinRenderedText([{ text: '😀', show_once: true }, { text: ' unique' }]),
      joinRenderedText([{ text: 'changed', show_once: true }]),
      joinRenderedText([{ text: 'changed', show_once: true }]),
    ];
    let index = 0;
    const executor = jest.fn(async () => {
      const guidance = renders[index++]!;
      return { ...executedToolOutcome('none', index === 2 ? toolFailed('refusal') : toolSucceeded()), guidance };
    });
    const test = analyst('{"value":"safe"}', executor, { toolCount: renders.length });
    const response = await test.runtime.submit({ userContent: 'demo' });
    await test.runtime.awaitNaturalTurnCompletion();
    const rows = readConversation(test.projectRoot, 'agent:analyst:global').sourceRows;
    expect(rows.at(-1)).toMatchObject({ kind: 'text', content: 'done' });
    const results = rows.filter(row => row.kind === 'tool_result');
    const history = foldHistoricalConversationRows(rows).filter(row => row.kind === 'tool_result');
    expect(results).toHaveLength(renders.length);
    expect(response.toolInvocations).toHaveLength(renders.length);
    for (const [i, row] of results.entries()) {
      const guidance = renders[i]!;
      const expected = i === 1 ? { success: false, error: 'refusal', guidance: guidance.text } : { success: true, guidance: guidance.text };
      expect(row.content).toBe(canonicalJson(expected));
      expect(row.context_policy).toMatchObject({ show_once: guidance.show_once, result_content_sha256: sha256Hex(row.content) });
      expect(JSON.parse(history[i]!.content)).toEqual(expected);
      expect(history[i]!.content).not.toBe(row.content);
      expect(history[i]!.context_policy).toEqual({ kind: 'tool_result', settlement_origin: 'executed' });
      const invocation = response.toolInvocations![i]!;
      const live = projectLiveToolInvocation({
        shape: 'complete',
        identity: { sessionId: response.sessionId, sourceInputId: invocation.sourceInputId, toolCallId: invocation.toolCallId, toolName: invocation.tool },
        arguments: invocation.params, result: invocation.result,
      });
      expect(live.result).toEqual(expected);
      expect(ChatToolInvocationSchema.parse({ tool: invocation.tool, params: live.arguments, result: live.result }).result).toEqual(expected);
    }
    const final = test.completeTurn.mock.calls.at(-1)![0].providerConversation.messages.filter(row => row.kind === 'tool_result');
    expect(final.map(row => JSON.parse(row.content))).toEqual([
      { success: true, guidance: '😀é\n"\\' },
      { success: false, error: 'refusal', guidance: ' unique' },
      { success: true, guidance: 'changed' },
      { success: true },
    ]);
    expect(JSON.stringify(final)).not.toContain('show_once');
    expect(test.completeTurn).toHaveBeenCalledTimes(5);
    expect(executor).toHaveBeenCalledTimes(4);
  });

  it.each(['demo', 'restart_server'])('rejects malformed %s guidance after execution without publishing or continuing', async toolName => {
    const changed = jest.fn();
    let before!: Buffer;
    let path!: string;
    const executor = jest.fn(async (): Promise<ToolExecutionResult<'none'>> => {
      const segment = readCurrentConversationSegment(test.projectRoot, 'agent:analyst:global')!;
      path = globalAgentConversationVersionFile(test.projectRoot, 'analyst', segment.entry.filename);
      before = readFileSync(path);
      changed.mockClear();
      return { ...executedToolOutcome('none', toolSucceeded()), guidance: { text: '😀', show_once: [{ start: 0, end: 1 }] } };
    });
    const test = analyst('{"value":"safe"}', executor, { toolName, conversationChanged: changed });
    await expect(test.runtime.submit({ userContent: 'demo' })).rejects.toThrow(/show_once/);
    await expect(test.runtime.awaitNaturalTurnCompletion()).rejects.toThrow(/show_once/);
    expect(test.runtime.executingLlmSnapshot()).toBeNull();
    expect(changed).not.toHaveBeenCalled();
    expect(readFileSync(path)).toEqual(before);
    const history = readConversation(test.projectRoot, 'agent:analyst:global');
    expect(history.outstandingCalls[0]?.message).toBe(history.physicalRows.at(-1));
    expect(history.outstandingCalls[0]?.toolCallId).toBe('call-1');
    expect(history.sourceRows.some(row => row.kind === 'tool_result')).toBe(false);
    expect(test.completeTurn).toHaveBeenCalledTimes(1);
    expect(executor).toHaveBeenCalledTimes(1);
  });

  describe('selected configuration', () => {
    async function invoke(
      name: 'show_config' | 'reconfigure',
      args: object,
      config: unknown,
      assertReady: () => void = () => {},
    ) {
      const test = analyst(JSON.stringify(args), async () => { throw new Error('Demo must not run'); }, {
        requestedToolName: name,
      });
      const configAuthority = createTestConfigAuthority(test.projectRoot, { config });
      if (typeof config === 'string') writeFileSync(configAuthority.path, config);
      const before = readFileSync(configAuthority.path);
      const notUsed = (): never => { throw new Error('Unexpected card/runtime effect'); };
      const processes = createTestProcessRunner(test.projectRoot);
      const readiness = jest.fn(assertReady);
      const analystMutations = createAnalystMutationServices({
        author: { kind: 'agent', agent: 'analyst' },
        authority: { anchorCardId: null, tools: test.cardStore.workflows.analyst.tools },
        store: test.cardStore,
        configAuthority, notifyCard: notUsed, submitNotification: notUsed, cancelCard: notUsed,
      });
      const apply = jest.spyOn(analystMutations.config, 'apply');
      const binder = analystMiscToolBinders.find(tool => tool.name === name)!;
      const definition = binder.bind({
        cardTypeVocabulary: test.cardStore.workflows.cardTypeVocabulary,
        projectRoot: test.projectRoot,
        policyAgentName: 'analyst',
        actor: 'analyst',
        surface: 'web-chat',
        configAuthority,
        interventionReadiness: { assertInterventionReady: readiness },
        processRunner: processes.processRunner,
        processScope: createTestDirectProcessScope(processes, 'operator_session'),
        store: test.cardStore,
        runtime: {
          startProject: notUsed, pause: notUsed, resume: notUsed, stopProject: notUsed,
          notifyCard: notUsed, getStatus: notUsed, hasWorkGcMaintenanceHold: notUsed,
        },
        mcpToolInvocation: unusedMcpToolInvocation,
        restartCapability: { available: false },
        eventQueries: new EventQueryService(test.projectRoot),
        captureExecutingLlmSnapshots: notUsed,
        analystMutations,
      });
      test.setSurface({ agentName: 'analyst', tools: new Map([[name, definition]]), providers: [{ providerName: 'test', tools: [definition] }] });
      const response = await test.runtime.submit({ userContent: 'Try the selected operation once.' });
      await test.runtime.awaitNaturalTurnCompletion();
      const history = readConversation(test.projectRoot, 'agent:analyst:global');
      expect(history.outstandingCalls).toHaveLength(0);
      const results = history.sourceRows.filter(row => row.kind === 'tool_result');
      expect(results).toHaveLength(1);
      const [result] = results;
      expect(result!.context_policy).toMatchObject({ settlement_origin: 'executed' });
      const settled = JSON.parse(result!.content);
      expect(response.toolInvocations).toHaveLength(1);
      expect(response.toolInvocations![0]!.result).toEqual(settled);
      expect(test.completeTurn).toHaveBeenCalledTimes(2);
      expect(test.completeTurn.mock.calls[1]![0].providerConversation.messages.find(row => row.kind === 'tool_result'))
        .toMatchObject({ tool: name, content: result!.content });
      const audit = listControlActions(test.projectRoot);
      return { settled, audit, readiness, apply, configAuthority, before };
    }

    function withFallbacks() {
      const config = structuredClone(TEST_SAIVAGE_CONFIG);
      config.models.routes.executor!.candidates = ['test-model', 'fallback-a', 'fallback-z'];
      return config;
    }

    it.each<[ReconfigureParams, string, string[], unknown]>([
      [{ action: 'set_agent_model_route', agent: 'analyst', model_route: 'executor' },
        'analyst', ['agents', 'analyst', 'model_route'], 'executor'],
      [{ action: 'set_model_failover', for_model: 'test-model', ordered_failover_models: ['fallback-z', 'fallback-a'] },
        'test-model', ['models', 'failover', 'test-model'], ['fallback-z', 'fallback-a']],
      [{ action: 'set_server_setting', key: 'host', value: 'next.invalid' },
        'host', ['server', 'host'], 'next.invalid'],
      [{ action: 'set_server_setting', key: 'port', value: 8181 },
        'port', ['server', 'port'], 8181],
    ])('saves and audits %j once for next start', async (args, target, path, value) => {
      const { settled, audit, readiness, apply, configAuthority } = await invoke('reconfigure', args, withFallbacks());
      expect(readiness).toHaveBeenCalledTimes(1);
      expect(apply).toHaveBeenCalledTimes(1);
      expect(settled).toEqual({ success: true, data: { applied: true, requires_restart: true, ...args } });
      expect(audit).toEqual([{
        id: expect.any(String), created_at: expect.any(String), actor: 'analyst', surface: 'web-chat',
        action: `reconfigure.${args.action}`, safety_class: 'low', target_kind: 'config', target_id: target,
        params_summary: canonicalJson(args), outcome: 'ok', outcome_summary: 'mutation applied',
      }]);
      const saved = configAuthority.readDocument().getIn(path);
      expect(isSeq(saved) ? saved.toJSON() : saved).toEqual(value);
    });

    it('denies duplicate known failover targets at compilation without saving', async () => {
      const args = { action: 'set_model_failover', for_model: 'test-model', ordered_failover_models: ['fallback-z', 'fallback-z'] };
      const { settled, audit, readiness, apply, configAuthority, before } = await invoke('reconfigure', args, withFallbacks());
      const action = 'reconfigure.set_model_failover';
      const reason = 'Configuration workflow compilation failed.';
      expect(readiness).toHaveBeenCalledTimes(1);
      expect(apply).toHaveBeenCalledTimes(1);
      expect(settled).toEqual({
        success: false, error: `Application denied ${action}: ${reason}.`,
        data: { code: 'analyst_mutation_denied', action, reason },
      });
      expect(audit).toEqual([expect.objectContaining({
        action, target_id: args.for_model, params_summary: canonicalJson(args), outcome: 'denied',
        outcome_summary: `application admission denied: ${reason}`,
      })]);
      expect(readFileSync(configAuthority.path).equals(before)).toBe(true);
    });

    it('denies reconfiguration before apply when intervention is not ready', async () => {
      const args = { action: 'set_server_setting', key: 'port', value: 8181 };
      const error = new AnalystInterventionNotReadyError();
      const { settled, audit, readiness, apply, configAuthority, before } = await invoke(
        'reconfigure', args, withFallbacks(), () => { throw error; },
      );
      expect(readiness).toHaveBeenCalledTimes(1);
      expect(apply).not.toHaveBeenCalled();
      expect(settled).toEqual({ success: false, error: error.message, data: { code: 'intervention_not_ready' } });
      expect(audit).toEqual([expect.objectContaining({
        action: 'reconfigure.set_server_setting', target_id: 'port', params_summary: canonicalJson(args),
        outcome: 'denied', outcome_summary: error.message,
      })]);
      expect(readFileSync(configAuthority.path).equals(before)).toBe(true);
    });

    it.each([
      ['show_config', 'syntax'],
      ['reconfigure', 'schema'],
      ['reconfigure', 'compilation'],
    ] as const)('settles the real %s selected-config %s failure without source content', async (name, stage) => {
      const args = name === 'show_config' ? {} : { action: 'set_server_setting', key: 'port', value: 8181 };
      const config = structuredClone(TEST_SAIVAGE_CONFIG);
      if (stage === 'compilation') config.agents.analyst!.model_route = 'inert-history-missing-route';
      const source = stage === 'syntax'
        ? 'providers: {test: {apiKey: inert-history-value, apiKey: inert-history-value}}\n'
        : stage === 'compilation' ? config : {
          ...config,
          providers: { 'inert-history-provider': { apiKey: { 'inert-history-key': 'inert-history-value' } } },
        };
      const { settled, audit, readiness, configAuthority, before } = await invoke(name, args, source);
      if (name === 'show_config') {
        expect(settled).toMatchObject({
          success: false, error: expect.stringMatching(/^Configuration YAML syntax invalid at line 1, column \d+\.$/),
        });
        expect(readiness).not.toHaveBeenCalled();
        expect(audit).toHaveLength(0);
      } else {
        const reason = stage === 'compilation'
          ? "Configuration workflow compilation failed: an agent's model_route does not name a route in models.routes."
          : 'Configuration validation failed: providers: invalid_type.';
        expect(settled).toMatchObject({
          success: false, error: `Application denied reconfigure.set_server_setting: ${reason}.`,
          data: { code: 'analyst_mutation_denied', action: 'reconfigure.set_server_setting', reason },
        });
        expect(readiness).toHaveBeenCalledTimes(1);
        expect(audit).toEqual([expect.objectContaining({
          action: 'reconfigure.set_server_setting', outcome: 'denied',
          outcome_summary: `application admission denied: ${reason}`,
        })]);
      }
      expect(JSON.stringify({ settled, audit })).not.toMatch(/inert-history-(provider|key|value|missing-route)/);
      expect(readFileSync(configAuthority.path).equals(before)).toBe(true);
    });
  });

  it('settles real terminal-root Start refusal and continues the same Analyst turn', async () => {
    const test = analyst('{}', async () => { throw new Error('Demo must not run'); }, { requestedToolName: 'start_project' });
    test.cardStore.setStatus('project', 'running');
    test.cardStore.commitActivationOutcome('project', { status: 'failed', summary: 'failed', result: runtimeFailure('failed') }, new Date().toISOString());
    const processes = createTestProcessRunner(test.projectRoot);
    const projectProvider = jest.fn(async (): Promise<ProviderTurnCompletion> => { throw new Error('No project launch'); });
    const supervisor = createSupervisorRuntimeApi({
      fatalPort: testApplicationFatalPort, ...testAutonomousCompaction,
      selectedConfigPath: TEST_SELECTED_CONFIG_PATH, runtimeGate: new RuntimeGate(), projectRoot: test.projectRoot, actorStore: test.cardStore,
      provider: scriptedAdmissionProvider(projectProvider), conversations: { projectRoot: test.projectRoot },
      retrieval: createObservedCollections(test.projectRoot),
      freshness: { runtimeChanged() {}, agentMembershipChanged() {} },
      processRunner: processes.processRunner, runtimeProcessRootScope: processes.runtimeProcessRootScope,
      processIdentity: { pid: process.pid, startedAt: 'now' }, promptTemplates: createTestPromptTemplateRegistry(),
    });
    await supervisor.start();
    const binder = analystRuntimeToolBinders.find(tool => tool.name === 'start_project')!;
    const definition = binder.bind({ runtime: supervisor } as unknown as ToolContext);
    test.setSurface({ agentName: 'analyst', tools: new Map([['start_project', definition]]), providers: [{ providerName: 'runtime', tools: [definition] }] });
    const before = test.cardStore.read('project');
    try {
      const response = await test.runtime.submit({ userContent: 'Try Start once; report a refusal without retrying or reopening.' });
      await test.runtime.awaitNaturalTurnCompletion();
      expect(test.completeTurn).toHaveBeenCalledTimes(2);
      const expected = { success: false, data: { started: false, stopped: true, status: 'stopped', refusal: { reason: 'root_not_startable', card_id: 'project', card_status: 'failed' } } };
      expect(response.toolInvocations).toHaveLength(1);
      expect(response.toolInvocations![0]!.result).toMatchObject(expected);
      const history = readConversation(test.projectRoot, 'agent:analyst:global');
      expect(history.outstandingCalls).toHaveLength(0);
      expect(history.sourceRows.filter(row => row.kind === 'tool_call')).toHaveLength(1);
      const results = history.sourceRows.filter(row => row.kind === 'tool_result');
      expect(results).toHaveLength(1);
      expect(JSON.parse(results[0]!.content)).toMatchObject(expected);
      const visible = test.completeTurn.mock.calls[1]![0].providerConversation.messages.find(row => row.kind === 'tool_result');
      expect(visible).toMatchObject({ tool: 'start_project', tool_call_id: 'call-1', content: results[0]!.content });
      expect(results[0]!.context_policy).toMatchObject({ settlement_origin: 'executed' });
      expect(results[0]!.content).not.toContain('outcome_unknown');
      expect(test.cardStore.read('project')).toEqual(before);
      expect(projectProvider).not.toHaveBeenCalled();
      expect(supervisor.getRuntimeState()).toBeNull();
      // Opt-in ignored artifact: complete synthetic owner-prepared requests, no live/model traffic.
      if (process.env.SAIVAGE_START_COMPOSITION_ARTIFACT)
        writeFileSync(process.env.SAIVAGE_START_COMPOSITION_ARTIFACT, JSON.stringify({ boundHelp: definition.description, requests: test.completeTurn.mock.calls.map(call => call[0]), settled: response.toolInvocations }, null, 2));
    } finally {
      supervisor.closeApplicationAdmission();
      await supervisor.cleanupForApplicationStop();
    }
  });
  it.each(['natural', 'disconnect', 'caller cancellation', 'stop', 'close'] as const)(
    'actual GC maintenance waits for a real accepted Analyst tool; %s never disposes that turn', async mode => {
      const entered = deferred<void>(), release = deferred<void>();
      let toolSignal: AbortSignal | undefined;
      let completed = false;
      const test = analyst('{"value":"late"}', async (_args, signal) => {
        toolSignal = signal;
        entered.resolve();
        await release.promise;
        signal.throwIfAborted();
        test.cardStore.acceptRecord('project', 'review-late.md', 'Late selected evidence', { kind: 'agent', agent: 'analyst' });
        completed = true;
        return executedToolOutcome('none', toolSucceeded('late write complete'));
      });
      const processes = createTestProcessRunner(test.projectRoot);
      const gate = new RuntimeGate();
      const supervisor = createSupervisorRuntimeApi({
        fatalPort: testApplicationFatalPort, ...testAutonomousCompaction,
      selectedConfigPath: TEST_SELECTED_CONFIG_PATH, runtimeGate: gate, projectRoot: test.projectRoot, actorStore: test.cardStore,
        provider: scriptedAdmissionProvider(async () => { throw new Error('Project provider must remain parked'); }),
        conversations: { projectRoot: test.projectRoot },
        retrieval: createObservedCollections(test.projectRoot),
        freshness: { runtimeChanged() {}, agentMembershipChanged() {} },
        processRunner: processes.processRunner, runtimeProcessRootScope: processes.runtimeProcessRootScope,
        processIdentity: { pid: process.pid, startedAt: 'now' },
        promptTemplates: createTestPromptTemplateRegistry(),
      });
      const runtime = new AnalystRuntime({ internalEnabled: true, createSession: () => test.session,
        getAvailableToolNames: () => ['demo'], terminateRoot: async () => ({ selected: [], stopped: [], failed: [] }),
        assertIngressAllowed: () => supervisor.assertWorkGcIngressAllowed() });
      await supervisor.start();
      await supervisor.startProject();
      supervisor.pause();
      for (let i = 0; i < 1000 && supervisor.getStatus().status === 'pausing'; i++)
        await new Promise<void>(resolve => setImmediate(resolve));
      expect(supervisor.getStatus().status).toBe('paused');
      const turn = runtime.submit({ userContent: 'write late' });
      const turnResult = turn.catch(error => { throw error; });
      await entered.promise;
      const abort = new AbortController();
      const collect = jest.fn(async () => {
        expect(completed).toBe(true);
        expect(readConversation(test.projectRoot, 'agent:analyst:global').sourceRows.some(row => row.kind === 'tool_result')).toBe(true);
        return 'marked';
      });
      const gc = supervisor.withWorkGcMaintenance({ signal: abort.signal,
        assertEntryIdle() {}, settleAcceptedWork: () => runtime.awaitNaturalTurnCompletion(), assertReady() {}, collect });
      const result = gc.then(value => ({ value }), error => ({ error }));
      try {
        await expect(runtime.submit({ userContent: 'new turn forbidden' })).rejects.toThrow('busy');
        await new Promise<void>(resolve => setImmediate(resolve));
        expect(collect).not.toHaveBeenCalled();
        let stopping: Promise<void> | undefined;
        if (mode === 'disconnect') abort.abort(new Error('request disconnected'));
        if (mode === 'caller cancellation') abort.abort(new Error('caller cancelled GC'));
        if (mode === 'stop') stopping = supervisor.stopProject().then(() => undefined);
        if (mode === 'close') { supervisor.closeApplicationAdmission(); stopping = supervisor.cleanupForApplicationStop(); }
        if (mode !== 'natural') {
          expect(await result).toHaveProperty('error');
          expect(toolSignal!.aborted).toBe(false);
          expect(completed).toBe(false);
          expect(collect).not.toHaveBeenCalled();
        }
        release.resolve();
        await turnResult;
        await runtime.awaitNaturalTurnCompletion();
        if (mode === 'natural') expect(await result).toEqual({ value: { value: 'marked', restoredRunning: false } });
        else expect(collect).not.toHaveBeenCalled();
        await stopping;
        expect(completed).toBe(true);
        expect(toolSignal!.aborted).toBe(false);
        if (mode === 'stop' || mode === 'close') expect(gate.isOpen).toBe(false);
        else {
          expect(supervisor.getStatus().status).toBe('paused');
          await runtime.submit({ userContent: 'reuse after GC' });
          await runtime.awaitNaturalTurnCompletion();
        }
      } finally {
        release.resolve(); await turnResult; await result;
        supervisor.closeApplicationAdmission(); await supervisor.cleanupForApplicationStop();
      }
    }, 75_000);
  it('denies held ingress before session creation while preserving later ordinary admission', async () => {
    const test = analyst('{"value":"ok"}', async () => executedToolOutcome('none', toolSucceeded('done')));
    let held = true;
    const createSession = jest.fn(() => test.session);
    const runtime = new AnalystRuntime({ internalEnabled: true, createSession,
      getAvailableToolNames: () => ['demo'], terminateRoot: async () => ({ selected: [], stopped: [], failed: [] }),
      assertIngressAllowed() { if (held) throw new Error('maintenance busy'); } });
    await expect(runtime.submit({ userContent: 'held' })).rejects.toThrow('maintenance busy');
    await runtime.awaitNaturalTurnCompletion();
    expect(createSession).not.toHaveBeenCalled();
    held = false;
    await runtime.submit({ userContent: 'later' });
    await runtime.awaitNaturalTurnCompletion();
    expect(createSession).toHaveBeenCalledTimes(1);
  });
  it('awaits tools, continuations and actual consumer delivery without closing the reusable session', async () => {
    const entered = [deferred<void>(), deferred<void>()];
    const release = [deferred<void>(), deferred<void>()];
    let calls = 0;
    let completed = false;
    let idleProjection = false;
    let test!: ReturnType<typeof analyst>;
    const llmJoin = jest.spyOn(ConversationLLMActor.prototype, 'join');
    const sessionJoin = jest.spyOn(AnalystSession.prototype, 'joinSession');
    test = analyst('{"value":"ok"}', async (_args, signal) => {
      const index = calls++;
      entered[index]!.resolve();
      await release[index]!.promise;
      expect(signal.aborted).toBe(false);
      return executedToolOutcome('none', toolSucceeded('done'));
    }, {
      toolCount: 2,
      runtimeProjectionChanged() {
        if (test && test.runtime.executingLlmSnapshot() === null) {
          idleProjection = true;
          expect(completed).toBe(false);
        }
      },
    });
    await test.runtime.awaitNaturalTurnCompletion();
    expect(test.createSession).not.toHaveBeenCalled();
    const caller = test.runtime.submit({ userContent: 'two tools' });
    const completion = test.runtime.awaitNaturalTurnCompletion().then(() => { completed = true; });
    for (let i = 0; i < 2; i += 1) {
      await entered[i]!.promise;
      expect(completed).toBe(false);
      release[i]!.resolve();
    }
    await caller;
    expect(idleProjection).toBe(true);
    expect(completed).toBe(false);
    await completion;
    expect(readConversation(test.projectRoot, 'agent:analyst:global').sourceRows.filter(row => row.kind === 'tool_result')).toHaveLength(2);
    expect(test.completeTurn).toHaveBeenCalledTimes(3);
    expect(sessionJoin).not.toHaveBeenCalled();
    expect(llmJoin).not.toHaveBeenCalled();
    completed = false;
    await test.runtime.submit({ userContent: 'normal later turn' });
    await test.runtime.awaitNaturalTurnCompletion();
    expect(test.createSession).toHaveBeenCalledTimes(1);
    expect(test.completeTurn).toHaveBeenCalledTimes(4);
  });

  it('retains preparation rejection despite caller handling, then replaces it on a successful turn', async () => {
    const failure = new Error('surface preparation failed');
    let fail = true;
    const test = analyst('{"value":"ok"}', async () => executedToolOutcome('none', toolSucceeded('done')), {
      prepareSurface() { if (fail) throw failure; },
    });
    await expect(test.runtime.submit({ userContent: 'first' })).rejects.toBe(failure);
    await expect(test.runtime.awaitNaturalTurnCompletion()).rejects.toThrow('Analyst pure preparation failed');
    fail = false;
    await test.runtime.submit({ userContent: 'next' });
    await expect(test.runtime.awaitNaturalTurnCompletion()).resolves.toBeUndefined();
    expect(test.createSession).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('rejects actual consumer projection failure (publication uncertainty: %s)', async (uncertain) => {
    const failure = uncertain ? new PublicationOutcomeUnknownError(new Error('projection uncertain')) : new Error('projection failed');
    const fatal = jest.fn((_error: PublicationOutcomeUnknownError) => undefined as never);
    let test!: ReturnType<typeof analyst>;
    test = analyst('{"value":"ok"}', async () => executedToolOutcome('none', toolSucceeded('done')), {
      fatalPort: { publicationOutcomeUnknown: fatal },
      runtimeProjectionChanged() {
        if (test && test.runtime.executingLlmSnapshot() === null) throw failure;
      },
    });
    await test.runtime.submit({ userContent: 'caller succeeds before consumer fails' });
    await expect(test.runtime.awaitNaturalTurnCompletion()).rejects.toBe(failure);
    if (uncertain) expect(fatal).toHaveBeenCalledWith(failure);
    else expect(fatal).not.toHaveBeenCalled();
  });

  it.each(['rejected', 'abandoned'] as const)('refuses a %s closed-turn tracker outcome', async (outcome) => {
    const failure = new Error('closed tracker failure');
    jest.spyOn(ActivationOperationTracker.prototype, 'join').mockImplementation(async () => {
      if (outcome === 'rejected') throw failure;
      return { status: 'external_dependency_abandoned', abandonedCount: 1 };
    });
    const test = analyst('{"value":"ok"}', async () => executedToolOutcome('none', toolSucceeded('done')));
    await test.runtime.submit({ userContent: 'finish' });
    await expect(test.runtime.awaitNaturalTurnCompletion()).rejects.toThrow(outcome === 'rejected' ? 'closed tracker failure' : 'abandoned an external dependency');
  });

  it.each([
    { tool: 'deom', args: '{"value":"ok"}', params: { value: 'ok' } },
    { tool: 'start_project', args: '{}', params: {} },
    { tool: 'start_project', args: '{', params: {} },
  ])('settles unregistered $tool with arguments $args before continuation', async ({ tool, args, params }) => {
    const executor = jest.fn(async () => executedToolOutcome('none', toolSucceeded('unused')));
    let history!: ReturnType<typeof readConversation>;
    const test = analyst(args, executor, {
      requestedToolName: tool,
      beforeContinuation(projectRoot) {
        history = readConversation(projectRoot, 'agent:analyst:global');
      },
    });
    const response = await test.session.submit({ userContent: 'Try the requested tool.' });
    expect(executor).not.toHaveBeenCalled();
    expect(test.completeTurn).toHaveBeenCalledTimes(2);
    const initial = test.completeTurn.mock.calls[0]![0];
    const continuation = test.completeTurn.mock.calls[1]![0];
    expect(initial.tools.map(definition => definition.function.name)).toEqual(['demo']);
    expect(continuation.tools).toEqual(initial.tools);
    expect(continuation.compiledToolContracts).toEqual(initial.compiledToolContracts);

    const result = { success: false, error: 'The requested tool is not registered on this Analyst surface.' };
    expect(response.toolInvocations).toStrictEqual([{
      tool, params, result, sourceInputId: initial.inputId, toolCallId: 'call-1',
    }]);
    expect(history.outstandingCalls).toHaveLength(0);
    const pair = history.sourceRows.filter(row => row.kind === 'tool_call' || row.kind === 'tool_result');
    const identity = { tool, tool_call_id: 'call-1' };
    expect(pair).toMatchObject([
      { ...identity, kind: 'tool_call', id: `${initial.inputId}:tool-call:call-1` },
      {
        ...identity, kind: 'tool_result', id: `${initial.inputId}:tool-result:call-1`,
        context_policy: { settlement_origin: 'unsupported_tool', evidence: { kind: 'none' } },
      },
    ]);
    expect(JSON.parse(pair[0]!.content).tool_calls).toEqual([
      { id: 'call-1', type: 'function', function: { name: tool, arguments: args } },
    ]);
    expect(pair[1]!.content).toBe(canonicalJson(response.toolInvocations![0]!.result));
    expect(continuation.providerConversation.messages.filter(row => row.kind === 'tool_result'))
      .toMatchObject([{ ...identity, content: pair[1]!.content }]);
  });

  it('admits one synchronous turn owner, rejects overlap as typed busy, and never queues the loser', async () => {
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    const executor = jest.fn(async () => {
      await blocked;
      return executedToolOutcome('none', toolSucceeded('done'));
    });
    const test = analyst('{"value":"ok"}', executor);

    const winner = test.session.submit({ userContent: 'first' });
    const loser = test.session.submit({ userContent: 'second', workspaceContext: { view: 'cockpit', entityId: 'project', refinement: null } });
    await expect(loser).rejects.toBeInstanceOf(AnalystTurnBusyError);
    expect(test.list).toHaveBeenCalledTimes(1);
    await new Promise((resolve) => setImmediate(resolve));
    expect(test.completeTurn).toHaveBeenCalledTimes(1);
    expect(test.completeTurn.mock.calls[0]![0].capabilityRequest).toBe(test.capabilityRequest);

    release();
    await expect(winner).resolves.toMatchObject({ sessionId: 'agent:analyst:global' });
    expect(test.completeTurn).toHaveBeenCalledTimes(2);
    const markers = readConversation(test.projectRoot, 'agent:analyst:global').physicalRows.filter(row => row.kind === 'activity' && parseActivationOpenPayload(row.content,row.session_id,row.timestamp));
    expect(markers).toHaveLength(1);
    expect(parseActivationOpenPayload(markers[0]!.content,markers[0]!.session_id,markers[0]!.timestamp)?.instructions).toEqual({
      kind:'prepared',activation_id:null,caller:{kind:'global'},card:null,parent_direction:null,role_text:test.completeTurn.mock.calls[0]![0].preparedContext!.prefix.instructionText,node:null,
    });
    expect(markers[0]!.content).not.toContain('analyst.workspace_focus');
    const initialFocus = test.completeTurn.mock.calls[0]![0].preparedContext!.stableBlocks.find((block) => block.id === 'analyst.workspace_focus')!.content;
    expect(test.completeTurn.mock.calls[1]![0].preparedContext!.stableBlocks.find((block) => block.id === 'analyst.workspace_focus')!.content).toBe(initialFocus);
    expect(JSON.parse(initialFocus).focus).toBe('no_focus');
    expect(test.list).toHaveBeenCalledTimes(1);
    await expect(test.session.submit({ userContent: 'later' })).resolves.toMatchObject({ sessionId: 'agent:analyst:global' });
    expect(test.completeTurn).toHaveBeenCalledTimes(3);
    expect(test.list).toHaveBeenCalledTimes(2);
    expect(executor).toHaveBeenCalledTimes(1);
  });

  it('does not classify ordinary synchronous input rejection as busy', async () => {
    const test = analyst('{"value":"ok"}', jest.fn(async () => executedToolOutcome('none', toolSucceeded('unused'))));
    const rejected = test.session.submit({ userContent: '   ' });
    await expect(rejected).rejects.toThrow('must not be empty');
    await expect(rejected).rejects.not.toBeInstanceOf(AnalystTurnBusyError);
  });

  it.each([
    { raw: '{', violation: 'tool_args_invalid_json' },
    { raw: '[]', violation: 'tool_args_not_object' },
  ])('keeps $violation in the Analyst protocol-violation branch', async ({ raw, violation }) => {
    const executor = jest.fn(async () => executedToolOutcome('none', toolSucceeded('unused')));
    const test = analyst(raw, executor);

    const response = await test.session.submit({ userContent: 'test malformed arguments' });

    expect(executor).not.toHaveBeenCalled();
    expect(response.toolInvocations).toHaveLength(1);
    expect(response.toolInvocations![0]!.params).toEqual({});
    const result = response.toolInvocations![0]!.result;
    if (result.success) throw new Error('Expected malformed arguments to fail.');
    expect(JSON.parse(result.error)).toMatchObject({ kind: 'agent_protocol_violation', violation });
  });

  const active = String.raw`analyst\literal-example`;
  const escapedMatch = `{"value":${JSON.stringify(active)}`;
  it.each([
    { label: 'bare syntax with active value', activeValue: active, raw: '{' },
    { label: 'escaped nonmatch with active value', activeValue: active, raw: String.raw`{"value":"analyst\\lookalike"` },
    { label: 'bare syntax without active value', activeValue: '', raw: '{' },
    { label: 'escaped nonmatch without active value', activeValue: '', raw: String.raw`{"value":"analyst\\lookalike"` },
    { label: 'escaped exact value without active value', activeValue: '', raw: escapedMatch },
    { label: 'escaped exact value with active value', activeValue: active, raw: escapedMatch, refused: true },
    { label: 'broken Webfetch input', activeValue: active, raw: '{"url":"https://reader:inert-private-canary@example.test/a"', toolName: 'webfetch', marker: '[Invalid Webfetch input suppressed]' },
    { label: 'broken MCP register input', activeValue: active, raw: '{"connection":{"env":{"CUSTOM":"inert-private-canary"}}', toolName: 'mcp_server_register', marker: '[Invalid MCP connection input suppressed]' },
    { label: 'nonobject MCP replace input', activeValue: active, raw: '["inert-private-canary"]', toolName: 'mcp_server_replace', marker: '[Invalid MCP connection input suppressed]', nonobject: true },
  ])('keeps actual Chat correction separate from refusal or private presentation: $label', async (fixture) => {
    const { activeValue, raw, toolName = 'demo', marker, refused, nonobject } = fixture;
    const candidate = { provider: 'analyst-chat-test', account: null, model: 'test-model' };
    const executor = jest.fn(async () => executedToolOutcome('none', toolSucceeded('unexpected')));
    const call = { id: 'call-1', type: 'function', function: { name: toolName, arguments: raw } };
    const requests: Array<{ messages: Array<{ role: string; content: string; tool_call_id?: string }> }> = [];
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      expect(String(url)).toBe('https://analyst-chat-test.example.test/v1/chat/completions');
      const authorization = new Headers(init?.headers).get('authorization');
      expect(authorization).toBe(activeValue ? `Bearer ${activeValue}` : null);
      requests.push(JSON.parse(String(init?.body)));
      if (requests.length === 1) return new Response(JSON.stringify({
        choices: [{ message: { role: 'assistant', tool_calls: [call] }, finish_reason: 'tool_calls' }],
      }), { headers: { 'content-type': 'application/json' } });
      return chatSuccess('Corrected answer.');
    });
    const test = analyst(raw, executor, { toolName, chat: { candidate, activeValue } });
    const response = await test.runtime.submit({ userContent: 'Try the example tool.' });
    await test.runtime.awaitNaturalTurnCompletion();
    expect(executor).not.toHaveBeenCalled();
    const conversation = readConversation(test.projectRoot, response.sessionId);
    expect(conversation.outstandingCalls).toHaveLength(0);
    const rows = conversation.sourceRows.filter(row => row.kind === 'tool_call' || row.kind === 'tool_result');
    if (refused) {
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(rows).toEqual([]);
      expect(response.toolInvocations ?? []).toEqual([]);
      expect(conversation.sourceRows.find(row => row.kind === 'model_issue')?.content)
        .toContain('Provider response contains private data in retained replay or executable fields.');
      return;
    }
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(rows.map(row => [row.kind, row.tool, row.tool_call_id])).toEqual([
      ['tool_call', toolName, 'call-1'], ['tool_result', toolName, 'call-1'],
    ]);
    expect(JSON.parse(rows[0]!.content).tool_calls[0].function.arguments).toBe(raw);
    expect(rows[1]!.context_policy).toMatchObject({ settlement_origin: 'rejected_before_execution' });
    const result = JSON.parse(rows[1]!.content);
    expect(JSON.parse(result.error)).toEqual({
      kind: 'agent_protocol_violation', session_id: response.sessionId, agent_name: 'analyst',
      tool_call_id: 'call-1', tool_name: toolName,
      violation: nonobject ? 'tool_args_not_object' : 'tool_args_invalid_json',
      raw_preview: marker ?? raw,
    });
    expect(requests[1]!.messages.find(message => message.role === 'tool')).toMatchObject({
      tool_call_id: 'call-1', content: rows[1]!.content,
    });
    expect(conversation.sourceRows.some(row => row.kind === 'text' && row.content === 'Corrected answer.')).toBe(true);
    expect(response.toolInvocations).toHaveLength(1);
    const invocation = response.toolInvocations![0]!;
    const live = projectLiveToolInvocation({
      shape: 'complete',
      identity: { sessionId: response.sessionId, sourceInputId: invocation.sourceInputId, toolCallId: invocation.toolCallId, toolName },
      arguments: invocation.params,
      result: invocation.result,
    });
    expect(live.arguments).toEqual(marker ?? {});
    expect(live.result).toEqual(result);
    const [publicCall, publicResult] = foldHistoricalConversationRows(rows);
    expect(JSON.parse(publicCall!.content).tool_calls[0].function.arguments).toBe(marker ?? raw);
    expect(JSON.parse(publicResult!.content)).toEqual(result);
  });

  it('passes a valid parsed object and complete actor-built context directly to the LLM invocation boundary', async () => {
    let receivedContext: LlmToolInvocationContext | undefined;
    const executor = jest.fn(async (args: { value: string }, _signal: AbortSignal, context?: LlmToolInvocationContext) => {
      receivedContext = context;
      return executedToolOutcome('none', toolSucceeded(args));
    });
    const test = analyst('{"value":"ok"}', executor);

    const response = await test.session.submit({ userContent: 'test valid arguments' });
    const invocation = response.toolInvocations![0]!;

    expect(executor).toHaveBeenCalledTimes(1);
    expect(executor.mock.calls[0]![0]).toEqual({ value: 'ok' });
    expect(invocation.params).toEqual({ value: 'ok' });
    expect(invocation.result).toEqual({ success: true, data: { value: 'ok' } });
    expect(receivedContext).toMatchObject({
      sessionId: 'agent:analyst:global',
      sourceInputId: invocation.sourceInputId,
      toolCallId: 'call-1',
      toolName: 'demo',
      waits: { waitExternal: expect.any(Function), waitProcess: expect.any(Function) },
      childInvocation: { reserveChild: expect.any(Function) },
    });
    expect(receivedContext!.childInvocation.identity).toEqual({
      sessionId: 'agent:analyst:global',
      sourceInputId: invocation.sourceInputId,
      toolCallId: 'call-1',
      toolName: 'demo',
    });
  });

  it('keeps valid-object schema rejection at the invocation boundary', async () => {
    const executor = jest.fn(async () => executedToolOutcome('none', toolSucceeded('unused')));
    const test = analyst('{"value":1}', executor);

    const response = await test.session.submit({ userContent: 'test schema rejection' });

    expect(executor).not.toHaveBeenCalled();
    expect(response.toolInvocations![0]!.params).toEqual({ value: 1 });
    expect(response.toolInvocations![0]!.result).toMatchObject({ success: false, error: JSON.stringify([{
      expected: 'string', code: 'invalid_type', path: ['value'], message: 'Invalid input: expected string, received number',
    }]) });
  });

  it('returns the exact durable settled failure only after append and before ordinary continuation', async () => {
    let durableAtContinuation: string | undefined;
    const test = analyst(
      '{"value":"denied"}',
      jest.fn(async () => executedToolOutcome('none', toolFailed('denied token=sk-a', { code: 'structured_denial', detail: 'sk-a' }))),
      {
        beforeContinuation(projectRoot) {
          const row = readConversation(projectRoot, 'agent:analyst:global').sourceRows.find((candidate) => candidate.kind === 'tool_result');
          durableAtContinuation = row?.content;
        },
      },
    );

    const response = await test.session.submit({ userContent: 'perform denied operation' });
    const invocation = response.toolInvocations![0]!;
    const durable = readConversation(test.projectRoot, 'agent:analyst:global').sourceRows.find((row) => row.kind === 'tool_result');

    expect(test.completeTurn).toHaveBeenCalledTimes(2);
    expect(durableAtContinuation).toBeDefined();
    expect(durable?.content).toBe(durableAtContinuation);
    expect(canonicalJson(invocation.result)).toBe(durable!.content);
    expect(invocation.result).toEqual({ success: false, error: 'denied token=sk-a', data: { code: 'structured_denial', detail: 'sk-a' } });
  });

  it('durably settles restart success without entering an ordinary continuation', async () => {
    const test = analyst(
      '{"value":"restart"}',
      jest.fn(async () => executedToolOutcome('none', toolSucceeded({ restart: 'confirmation_required', confirmationMessage: 'RESTART SERVER' }))),
      { toolName: 'restart_server', restartCapability: { available: true, port: { schedule() {}, acknowledge: async () => {} } } },
    );

    const response = await test.session.submit({ userContent: 'request restart' });
    const durable = readConversation(test.projectRoot, 'agent:analyst:global').sourceRows.find((row) => row.kind === 'tool_result');

    expect(test.completeTurn).toHaveBeenCalledTimes(1);
    expect(response.restart).toEqual({ status: 'confirmation_required', confirmationMessage: 'RESTART SERVER' });
    expect(response.toolInvocations).toHaveLength(1);
    expect(canonicalJson(response.toolInvocations![0]!.result)).toBe(durable!.content);
    expect(test.list).toHaveBeenCalledTimes(1);
    const confirmed = await test.session.submit({
      userContent: 'RESTART SERVER',
      workspaceContext: { view: 'cockpit', entityId: 'project', refinement: null },
    });
    expect(confirmed.restart).toEqual({ status: 'scheduled' });
    expect(confirmed.toolInvocations).toBeUndefined();
    const markers = readConversation(test.projectRoot, 'agent:analyst:global').physicalRows.filter(row => row.kind === 'activity' && parseActivationOpenPayload(row.content,row.session_id,row.timestamp));
    expect(markers).toHaveLength(2);
    expect(parseActivationOpenPayload(markers[1]!.content,markers[1]!.session_id,markers[1]!.timestamp)?.instructions).toEqual({kind:'not_applicable',reason:'non_model_ingress'});
    expect(test.list).toHaveBeenCalledTimes(1);
    expect(test.completeTurn).toHaveBeenCalledTimes(1);
  });

  it.each([
    { label: 'ordinary raw failure', failure: new Error('raw invoked-tool failure') },
    { label: 'tool-consumed invariant failure', failure: new TypeError('configured tool invariant failure') },
  ])('releases only an abandoned $label for one later explicit submission', async ({ failure }) => {
    let effects = 0;
    const test = analyst('{"value":"effect"}', jest.fn(async () => {
      effects += 1;
      throw failure;
    }));

    await expect(test.runtime.submit({ userContent: 'perform once' })).rejects.toBe(failure);
    await expect(test.runtime.awaitNaturalTurnCompletion()).rejects.toThrow('Analyst tool invocation escaped');
    const stranded = readConversation(test.projectRoot, 'agent:analyst:global');
    expect(stranded.outstandingCalls[0]?.toolCallId).toBe('call-1');
    expect(stranded.sourceRows.filter((row) => row.kind === 'tool_result')).toHaveLength(0);
    expect(effects).toBe(1);
    expect(test.completeTurn).toHaveBeenCalledTimes(1);

    await expect(test.runtime.submit({ userContent: 'fresh request' })).resolves.toMatchObject({ sessionId: 'agent:analyst:global' });
    await expect(test.runtime.awaitNaturalTurnCompletion()).resolves.toBeUndefined();

    const rows = readConversation(test.projectRoot, 'agent:analyst:global').sourceRows;
    const oldCallIndex = rows.findIndex((row) => row.kind === 'tool_call' && row.tool_call_id === 'call-1');
    const mateIndex = rows.findIndex((row) => row.kind === 'tool_result' && row.tool_call_id === 'call-1');
    const freshMarkerIndex = rows.findIndex((row, index) => index > mateIndex && row.kind === 'activity' && (JSON.parse(row.content) as { event?: string }).event === 'activation_open');
    expect(oldCallIndex).toBeGreaterThanOrEqual(0);
    expect(mateIndex).toBe(oldCallIndex + 1);
    expect(freshMarkerIndex).toBe(mateIndex + 1);
    expect(JSON.parse(rows[mateIndex]!.content)).toEqual({
      success: false,
      error: 'Prior activation ended without a recorded tool result. External or domain effects may or may not have happened. The prior call will not be replayed.',
      data: { outcome_unknown: true },
    });
    expect(rows[mateIndex]).toMatchObject({ context_policy: { kind: 'tool_result', settlement_origin: 'execution_failed', evidence: { kind: 'none' } } });
    expect(effects).toBe(1);
    expect(test.completeTurn).toHaveBeenCalledTimes(2);
    expect(test.createSession).toHaveBeenCalledTimes(1);

    await expect(test.runtime.submit({ userContent: 'another fresh request' })).resolves.toMatchObject({ sessionId: 'agent:analyst:global' });
    expect(readConversation(test.projectRoot, 'agent:analyst:global').sourceRows.filter((row) => row.kind === 'tool_result' && row.tool_call_id === 'call-1')).toHaveLength(1);
  });

  it('keeps invoked-tool publication uncertainty fatal and permanently unadmitted for settlement', async () => {
    const publication = new PublicationOutcomeUnknownError(new Error('uncertain tool publication'));
    const publicationOutcomeUnknown = jest.fn((_error: PublicationOutcomeUnknownError) => undefined as never);
    const abandonParkedTurn = jest.spyOn(ConversationLLMActor.prototype, 'abandonParkedTurn');
    const test = analyst('{"value":"uncertain"}', jest.fn(async () => { throw publication; }), {
      fatalPort: { publicationOutcomeUnknown },
    });

    await expect(test.runtime.submit({ userContent: 'uncertain effect' })).rejects.toBe(publication);
    expect(publicationOutcomeUnknown).toHaveBeenCalledWith(publication);
    expect(abandonParkedTurn).not.toHaveBeenCalled();
    expect(test.completeTurn).toHaveBeenCalledTimes(1);
    expect(readConversation(test.projectRoot, 'agent:analyst:global').outstandingCalls[0]?.toolCallId).toBe('call-1');

    await expect(test.runtime.submit({ userContent: 'must not recover' })).rejects.toBe(publication);
    expect(test.completeTurn).toHaveBeenCalledTimes(1);
    expect(readConversation(test.projectRoot, 'agent:analyst:global').sourceRows.filter((row) => row.kind === 'tool_result')).toHaveLength(0);
    expect(abandonParkedTurn).not.toHaveBeenCalled();
  });

  it('preserves a disposal reason thrown across invoked-tool cancellation instead of wrapping it', async () => {
    const reason = new Error('application disposal won tool invocation');
    let test!: ReturnType<typeof analyst>;
    const executor = jest.fn(async (_args: { value: string }, signal: AbortSignal) => {
      test.session.disposeSession(reason);
      signal.throwIfAborted();
      throw new Error('aborted invocation unexpectedly continued');
    });
    test = analyst('{"value":"dispose"}', executor);

    await expect(test.runtime.submit({ userContent: 'dispose during tool invocation' })).rejects.toBe(reason);
    await expect(test.session.submit({ userContent: 'later' })).rejects.toBe(reason);
    expect(executor).toHaveBeenCalledTimes(1);
    expect(readConversation(test.projectRoot, 'agent:analyst:global').sourceRows.filter((row) => row.kind === 'tool_result' && row.tool_call_id === 'call-1')).toHaveLength(1);
  });

  it('keeps the session poisoned when parked-turn abandonment fails', async () => {
    const invocationFailure = new Error('tool escaped');
    const abandonmentFailure = new Error('parked turn abandonment failed');
    jest.spyOn(ConversationLLMActor.prototype, 'abandonParkedTurn').mockImplementationOnce(() => { throw abandonmentFailure; });
    const test = analyst('{"value":"fail"}', jest.fn(async () => { throw invocationFailure; }));

    await expect(test.runtime.submit({ userContent: 'first' })).rejects.toBe(abandonmentFailure);
    await expect(test.runtime.submit({ userContent: 'later' })).rejects.toBe(abandonmentFailure);
    expect(test.completeTurn).toHaveBeenCalledTimes(1);
    expect(readConversation(test.projectRoot, 'agent:analyst:global').outstandingCalls[0]?.toolCallId).toBe('call-1');
  });

  it.each(['settlement', 'following ingress'] as const)('keeps %s publication uncertainty fatal without replay or provider continuation', async (boundary) => {
    const toolFailure = new Error('strand one call');
    const publication = new PublicationOutcomeUnknownError(new Error(`${boundary} uncertain`));
    const publicationOutcomeUnknown = jest.fn((_error: PublicationOutcomeUnknownError) => undefined as never);
    let armed = false;
    let publications = 0;
    const test = analyst('{"value":"strand"}', jest.fn(async () => { throw toolFailure; }), {
      fatalPort: { publicationOutcomeUnknown },
      conversationChanged() {
        if (!armed) return;
        publications += 1;
        if (publications === (boundary === 'settlement' ? 1 : 2)) throw publication;
      },
    });
    await expect(test.runtime.submit({ userContent: 'strand' })).rejects.toBe(toolFailure);
    armed = true;

    await expect(test.runtime.submit({ userContent: 'fresh but uncertain' })).rejects.toBe(publication);
    expect(publicationOutcomeUnknown).toHaveBeenCalledWith(publication);
    expect(test.completeTurn).toHaveBeenCalledTimes(1);
    const rows = readConversation(test.projectRoot, 'agent:analyst:global').sourceRows;
    expect(rows.filter((row) => row.kind === 'tool_result' && row.tool_call_id === 'call-1')).toHaveLength(1);
    expect(rows.filter((row) => row.kind === 'activity' && (JSON.parse(row.content) as { event?: string }).event === 'activation_open')).toHaveLength(boundary === 'settlement' ? 1 : 2);
    await expect(test.runtime.submit({ userContent: 'must remain failed' })).rejects.toBe(publication);
    expect(test.completeTurn).toHaveBeenCalledTimes(1);
  });

  it.each(['complete malformed data', 'nonfinal unmatched call', 'second outstanding turn'] as const)('strictly rejects %s at fresh Analyst submission before ingress or provider work', async (fixture) => {
    const firstFailure = new Error('seed unmatched call');
    const test = analyst('{"value":"seed"}', jest.fn(async () => { throw firstFailure; }));
    await expect(test.runtime.submit({ userContent: 'seed' })).rejects.toBe(firstFailure);
    const segment = readCurrentConversationSegment(test.projectRoot, 'agent:analyst:global')!;
    const path = globalAgentConversationVersionFile(test.projectRoot, 'analyst', segment.entry.filename);
    if (fixture === 'complete malformed data') {
      appendFileSync(path, '{"version":16,"type":"conversation-segment","rows":[{"broken":true}]}\n');
    } else if (fixture === 'nonfinal unmatched call') {
      const marker = readConversation(test.projectRoot, 'agent:analyst:global').sourceRows.find((row) => row.kind === 'activity')!;
      const inputId = '22222222-2222-4222-8222-222222222222';
      appendRaw(path, { ...marker, id: `${marker.id}-later`, content: JSON.stringify({ event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' }, agent_name: 'analyst', input_id: inputId, timestamp: marker.timestamp }), round_id: deterministicRoundId('pre', inputId) });
    } else {
      const call = readConversation(test.projectRoot, 'agent:analyst:global').outstandingCalls[0]!.message;
      const inputId = '33333333-3333-4333-8333-333333333333';
      appendRaw(path, { ...call, id: `${inputId}:tool-call:call-2`, tool_call_id: 'call-2', round_id: deterministicRoundId('assistant', inputId), content: JSON.stringify({ role: 'assistant', tool_calls: [{ id: 'call-2', type: 'function', function: { name: 'demo', arguments: '{"value":"again"}' } }] }) });
    }

    await expect(test.runtime.submit({ userContent: 'must reject corrupt state' })).rejects.toThrow(/malformed|invalid|unmatched/u);
    expect(test.completeTurn).toHaveBeenCalledTimes(1);
  });

  it('settles a seeded selected-session call with its persisted policy before fresh Analyst ingress', async () => {
    const test = analyst('{"value":"new"}', jest.fn(async (args) => executedToolOutcome('none', toolSucceeded(args))));
    const oldInput = '44444444-4444-4444-8444-444444444444';
    const ingress = buildGlobalAgentIngressRows('agent:analyst:global', oldInput, 'old request', { kind: 'unavailable', reason: 'not_recorded' });
    appendConversationBatch({ projectRoot: test.projectRoot }, ingress);
    const oldPolicy = toolCallRowPolicy();
    if (oldPolicy.kind !== 'tool_call') throw new Error('Expected tool-call policy fixture.');
    appendConversationBatch({ projectRoot: test.projectRoot }, [{
      id: `${oldInput}:tool-call:old-policy-call`, session_id: 'agent:analyst:global', role: 'assistant', kind: 'tool_call', tool: 'old_tool', tool_call_id: 'old-policy-call', context_policy: oldPolicy,
      content: JSON.stringify({ role: 'assistant', tool_calls: [{ id: 'old-policy-call', type: 'function', function: { name: 'old_tool', arguments: '{}' } }] }), round_id: deterministicRoundId('assistant', oldInput), message_index: 3, block_index: 0, timestamp: ingress[1].timestamp,
    }]);
    const segment = readCurrentConversationSegment(test.projectRoot, 'agent:analyst:global')!;
    const segmentPath = globalAgentConversationVersionFile(test.projectRoot, 'analyst', segment.entry.filename);
    const prefix = readFileSync(segmentPath);

    await expect(test.runtime.submit({ userContent: 'fresh request' })).resolves.toMatchObject({ sessionId: 'agent:analyst:global' });
    expect(readFileSync(segmentPath).subarray(0, prefix.length)).toEqual(prefix);
    const rows = readConversation(test.projectRoot, 'agent:analyst:global').sourceRows;
    const mate = rows.find((row) => row.kind === 'tool_result' && row.tool_call_id === 'old-policy-call');
    expect(mate).toMatchObject({ context_policy: { kind: 'tool_result', call_policy_sha256: oldPolicy.template_sha256, settlement_origin: 'execution_failed', evidence: { kind: 'none' } } });
    const mateIndex = rows.indexOf(mate!);
    expect(rows[mateIndex + 1]).toMatchObject({ kind: 'activity' });
    expect(readConversation(test.projectRoot, 'agent:analyst:global').outstandingCalls).toHaveLength(0);
  });
});

function appendRaw(path: string, row: unknown): void {
  appendFileSync(path, `${JSON.stringify({ version: 16, type: 'conversation-segment', rows: [row] })}\n`);
}
