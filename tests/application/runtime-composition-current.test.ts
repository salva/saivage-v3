import { typedPromptRoot } from '../helpers/system-template-config.js';
import type { ProviderTurnCompletion } from '../../src/contracts/index.js';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { WorkGcBusyError } from '../../src/contracts/index.js';
import { projectNoticesFile } from '../../src/persistence/layout.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import Fastify from 'fastify';
import { chatOperatorApiContracts } from '../../src/contracts/operator-api-chats.js';
import { createEventLog } from '../../src/observability/index.js';
import { AuthPolicy } from '../../src/server/auth-policy.js';
import { ContractRuntime } from '../../src/server/contract-runtime.js';
import { buildChatOperatorContractHandlers } from '../../src/server/routes/operator-chat-handlers.js';
import { createRuntimeApplication } from '../../src/application/runtime-composition.js';
import { createInvocationServiceProvider } from '../../src/application/invocation-service-provider.js';
import { InvocationService } from '../../src/agents/invocation-service.js';
import { ProviderRegistry } from '../../src/agents/provider.js';
import { ModelRouter } from '../../src/agents/model-router.js';
import {
  bindRuntimeWorkflows,
  compileProjectWorkflows,
} from '../../src/runtime/card-process/card-process-config.js';
import { ManagedProcessGroupRegistry } from '../../src/runtime/managed-process-group-registry.js';
import { ProcessRunner } from '../../src/runtime/process-runner.js';
import { testApplicationFatalPort } from '../helpers/test-application-fatal-port.js';
import { initProjectTree, TEST_WORKFLOWS } from '../helpers/canonical-project.js';
import { CardService } from '../../src/cards/card-service.js';
import { TEST_SAIVAGE_CONFIG } from '../helpers/test-saivage-config.js';
import { createTestConfigAuthority } from '../helpers/project-config.js';
import { unusedMcpToolInvocation } from '../helpers/llm-test-helpers.js';
import type { LlmInvocationInput } from '../../src/runtime/actors/llm-invocation.js';
import { AnalystRuntime } from '../../src/runtime/runtime-api.js';
import { effectiveSaivageConfigSchema } from '../../src/schemas/saivage-config.js';
import type { AgentMembershipFreshnessTarget } from '../../src/contracts/index.js';
import type { OversightClock } from '../../src/application/project-oversight.js';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { appendConversationBatch, publishConversationImage, readConversation } from '../../src/persistence/session-api.js';
import { toolContentSucceeded, toolSucceeded } from '../../src/contracts/index.js';
import { settleToolActionOutcome } from '../../src/contracts/index.js';
import { OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE } from '../../src/tools/invocation.js';
import { toolRowPolicies } from '../helpers/row-policy-fixtures.js';
import { chatSuccess } from '../helpers/invocation-provider-fixture.js';
import { scriptedResponses } from '../helpers/scripted-responses.js';
import { resolveSystemTemplate } from '../../src/config/system-templates/registry.js';
import { templateConfig } from '../helpers/system-template-config.js';
import { BoundAgentToolSet } from '../../src/tools/runtime-tool-catalog.js';
import { foldHistoricalConversationRows } from '../../src/application/read-models/agent-conversation-read-model.js';
import {
  SKILL_EVIDENCE_NAMES, SKILL_EVIDENCE_TEXT, expectedSkillSourceEvidence, writeSkillSourceEvidence,
} from '../helpers/skill-source-evidence.js';

const roots: string[] = [];
afterEach(() => {
  jest.restoreAllMocks();
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true });
});

class DeterministicOversightClock implements OversightClock {
  now = 0;
  readonly wall = '2026-09-14T00:00:00.000Z';
  #next = 1;
  readonly timers = new Map<number, { at: number; callback: () => void }>();
  monotonicNow = () => this.now;
  wallNow = () => new Date(Date.parse(this.wall) + this.now).toISOString();
  setTimeout = (callback: () => void, delay: number) => {
    const id = this.#next++;
    this.timers.set(id, { at: this.now + delay, callback });
    return id;
  };
  clearTimeout = (handle: unknown) => {
    this.timers.delete(handle as number);
  };
  advance(ms: number) {
    this.now += ms;
    for (;;) {
      const due = [...this.timers].find(([, timer]) => timer.at <= this.now);
      if (!due) return;
      this.timers.delete(due[0]);
      due[1].callback();
    }
  }
}

async function waitUntil(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error('condition not reached');
}

function toolCalls(...calls: Array<{ id: string; name: string; args?: Record<string, unknown> }>): Response {
  return new Response(
    JSON.stringify({
      choices: [
        {
          message: {
            role: 'assistant',
            content: null,
            tool_calls: calls.map(({ id, name, args }) => ({
              id,
              type: 'function',
              function: { name, arguments: JSON.stringify(args ?? {}) },
            })),
          },
          finish_reason: 'tool_calls',
        },
      ],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

describe('current runtime composition', () => {
  it('composes the materialized classic-typed image bindings with its fixed Sol summary on Responses', () => {
    const template = resolveSystemTemplate('classic-typed');
    const config = effectiveSaivageConfigSchema.parse(templateConfig(template));
    config.providers.openai = {
      models: ['gpt-6.2-sol', 'gpt-5.6', 'gpt-6.3-astra'],
      capabilities: {
        transportProtocol: 'openai-responses',
        contextWindowTokens: 1_050_000,
        maxOutputTokens: 128_000,
      },
    };

    const { app, workflows } = composeSummaryFixture(config, template.promptRoot);
    expect(workflows.agentBindings.get('planner')?.candidateChain).toEqual([
      { provider: 'openai', account: null, model: 'gpt-6.3-astra' },
    ]);
    const analyst = workflows.agentBindings.get('analyst');
    expect(analyst?.capabilityRequest.requiresImages).toBe(true);
    expect(analyst?.candidateChain).toEqual([{ provider: 'openai', account: null, model: 'gpt-6.2-sol' }]);
    expect(app.analystRuntime.getAvailableToolNames()).toContain('view_image');
  });

  it.each([
    ['openai-chat-completions', true, false],
    ['openai-responses', false, false],
    ['openai-responses', true, true],
    ['openai-codex-backend', true, true],
  ] as const)('checks image-enabled bindings independently at composition: %s/imageInput=%s', (transportProtocol, imageInput, compatible) => {
    const config = structuredClone(TEST_SAIVAGE_CONFIG);
    config.providers.test.capabilities = { ...config.providers.test.capabilities, transportProtocol: 'openai-responses', imageInput: true };
    config.agents.analyst.capabilities.grants.push({ tools: ['view_image'], resources: [{ kind: 'workspace' }] });
    config.providers.summary = { models: ['summary-model'], capabilities: { transportProtocol, imageInput, toolsMode: 'unsupported', exclusiveToolChoiceSupport: 'unsupported', contextWindowTokens: 100_000, maxOutputTokens: 10_000 } };
    config.compaction.summarizer_candidate = { provider: 'summary', account: null, model: 'summary-model' };
    const compose = () => composeSummaryFixture(config);
    if (compatible) expect(compose).not.toThrow();
    else expect(compose).toThrow('Image-enabled agents require an image-compatible summary candidate.');
  });

  function composeSummaryFixture(config: typeof TEST_SAIVAGE_CONFIG, defaultPromptRoot = typedPromptRoot) {
    const projectRoot = mkdtempSync(join(tmpdir(), 'runtime-composition-summary-'));
    roots.push(projectRoot);
    const structural = compileProjectWorkflows(config, { defaultPromptRoot });
    initProjectTree(projectRoot, structural);
    const registry = new ProviderRegistry(config);
    const workflows = bindRuntimeWorkflows(structural, new ModelRouter(registry), registry, config.compaction.context_utilization_fraction, { internalAnalystEnabled: true });
    const processRegistry = new ManagedProcessGroupRegistry();
    const processRunner = new ProcessRunner(projectRoot, processRegistry, testApplicationFatalPort);
    const freshness = { runtimeChanged: jest.fn(), cardProjectionChanged: jest.fn(), agentMembershipChanged: jest.fn(), conversationChanged: jest.fn(), llmExchangeChanged: jest.fn() };
    const app = createRuntimeApplication({ assertWorkGcEntryIdle() {}, assertWorkGcReady() {}, analystStartup: { mode: 'internal' }, externalProjectIdentityDigest: null, onExternalAnalystOwnerFailure(error) { throw error; },
      projectRoot, config, workflows, providerRegistry: registry,
      processIdentity: { pid: 42, startedAt: '2026-10-15T00:00:00.000Z' },
      configAuthority: createTestConfigAuthority(projectRoot),
      cardStore: new CardService(projectRoot, workflows, freshness), freshness, processRunner,
      runtimeProcessRootScope: processRegistry.createContainerScope(processRegistry.rootScope, 'runtime'),
      analystProcessRootScope: processRegistry.createContainerScope(processRegistry.rootScope, 'analyst'),
      mcpToolInvocation: unusedMcpToolInvocation, restartCapability: { available: false }, fatalPort: testApplicationFatalPort,
      analystSessionId: 'agent:analyst:global', onOversightOwnerFailure(error) { throw error; },
    });
    return { app, projectRoot, workflows };
  }

  it.each([false, true])('independently checks actual retained summary source on text-only Chat (images=%s)', async (images) => {
    const config = structuredClone(TEST_SAIVAGE_CONFIG);
    // No exposed image tool requires capability at composition.
    const { app, projectRoot } = composeSummaryFixture(config);
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_request, init) => {
      const body = JSON.parse(String(init?.body));
      return chatSuccess(body.tools?.length ? 'ordinary answer' : 'short retained observation summary');
    });
    await app.analystRuntime.submit({ userContent: 'Establish the original text-only session.' });
    fetch.mockClear();
    const sessionId = 'agent:analyst:global' as const;
    const image = publishConversationImage(projectRoot, sessionId, await sharp({ create: { width: 1, height: 1, channels: 3, background: '#abcdef' } }).png().toBuffer(), { width: 1, height: 1 });
    const data = { observation: 'retained observation '.repeat(25_000) };
    const content = settleToolActionOutcome(images ? toolContentSucceeded(data, [{ type: 'image', image }]) : toolSucceeded(data)).settledResultBytes;
    const policies = toolRowPolicies({ content, template: { ...OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE, settledAudience: 'primary_and_summarizer' }, evidence: { kind: 'observational_query', observedSha256: createHash('sha256').update(content).digest('hex') } });
    const base = { session_id: sessionId, round_id: `r-assistant-${'0'.repeat(32)}`, message_index: 1, block_index: 0, timestamp: '2026-10-15T00:00:00.000Z', tool: 'fixture_image_producer', tool_call_id: 'retained-image' };
    appendConversationBatch({ projectRoot }, [
      { ...base, id: '00000000-0000-4000-8000-000000000001:tool-call:retained-image', role: 'assistant', kind: 'tool_call', context_policy: policies.call, content: JSON.stringify({ role: 'assistant', tool_calls: [{ id: base.tool_call_id, type: 'function', function: { name: base.tool, arguments: '{}' } }] }) },
      { ...base, id: '00000000-0000-4000-8000-000000000001:tool-result:retained-image', role: 'tool', kind: 'tool_result', context_policy: policies.result, content },
    ]);
    try {
      if (images) {
        await expect(app.analystRuntime.submit({ userContent: 'Continue.' })).rejects.toThrow('Selected summary candidate cannot consume images.');
        expect(fetch).not.toHaveBeenCalled();
      } else {
        await expect(app.analystRuntime.submit({ userContent: 'Continue.' })).resolves.toBeDefined();
        expect(fetch.mock.calls.some(([, init]) => !JSON.parse(String(init?.body)).tools?.length)).toBe(true);
      }
    } finally {
      app.closeAnalystAdmission();
      await app.cleanupAnalystForApplicationStop();
    }
  });

  it('copies a required route pass and forwards separate admitted provider boundaries', async () => {
    const admittedExecution = jest.fn<InvocationService['executeAdmittedWithRecovery']>(
      async () => ({ result: { kind: 'message', content: 'done' }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion),
    );
    const prepareAdmission = jest.fn<InvocationService['preparePrimaryRequestAdmission']>(() => ({
      kind: 'admitted',
      routePass: {
        kind: 'ordinary',
        candidateChain: [{ provider: 'test', account: null, model: 'test-model' }],
      },
      candidates: [],
      executionAuthority: {
        kind: 'ordinary',
        admittedCandidateIdentities: [{ provider: 'test', account: null, model: 'test-model' }],
        admittedCandidateIdentitiesSha256: '0'.repeat(64),
      },
      bindings: {} as never,
      execution: {} as never,
    }));
    const projectProviderExchange = jest.fn<InvocationService['projectProviderExchange']>();
    const service = {
      preparePrimaryRequestAdmission: prepareAdmission,
      executeAdmittedWithRecovery: admittedExecution,
      projectProviderExchange,
    } as unknown as InvocationService;
    const provider = createInvocationServiceProvider(service, '/unused-text-only');
    const signal = new AbortController().signal;
    const candidateChain = [{ provider: 'test', account: null, model: 'test-model' }];
    const input: LlmInvocationInput = {
      inputId: 'turn',
      agentId: 'agent:planner:project',
      agentName: 'planner',
      sessionId: 'agent:planner:project',
      systemPrompt: 'plan',
      providerConversation: { sourceSessionId: 'agent:planner:project', messages: [] },
      tools: [],
      compiledToolContracts: [],
      terminalToolNames: ['emit_result'],
      modelParams: { temperature: 0, maxTokens: 100 },
      capabilityRequest: { requiresTools: true },
      routePass: { kind: 'ordinary', candidateChain },
    };
    const admission = await provider.preparePrimaryRequestAdmission(input as never, signal);
    const request = prepareAdmission.mock.calls[0]![0];
    expect(request.routePass).toEqual({ kind: 'ordinary', candidateChain });
    expect(request.routePass).not.toBe(input.routePass);
    if (admission.kind !== 'admitted') throw new Error('Expected admitted primary request');
    const publish = jest.fn();
    await provider.executeAdmittedWithRecovery(admission, publish, signal);
    expect(admittedExecution).toHaveBeenCalledWith(admission, publish, signal, undefined);
    const context = { assistantOutputIds: [], terminalConversationOutputId: null };
    const attempt = {
      source_input_id: 'turn', attempt_index: 0, status: 'error', terminal_tool_fired: null,
      contract_id: 'test.v1', contract_name: 'test', transport: 'generic', provider: 'test', model: 'test-model',
      started_at: '2026-09-09T00:00:00.000Z', completed_at: '2026-09-09T00:00:01.000Z',
      request_params: { endpoint: 'https://example.invalid', method: 'POST', stream: false, offered_tools_count: 0, temperature: 0, max_tokens: 10 },
      error: { name: 'Error', message: 'transient' },
    } as const;
    provider.projectProviderExchange!('agent:planner:project', 'primary', 'turn', attempt, context);
    expect(projectProviderExchange).toHaveBeenCalledWith(
      'agent:planner:project',
      'primary',
      'turn',
      attempt,
      context,
    );
  });

  it('composes runtime and Analyst without rebinding and gates notices only on hold or shutdown', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'runtime-composition-current-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const config = TEST_SAIVAGE_CONFIG;
    const registry = new ProviderRegistry(config);
    const workflows = bindRuntimeWorkflows(
      TEST_WORKFLOWS,
      new ModelRouter(registry),
      registry,
      config.compaction.context_utilization_fraction, { internalAnalystEnabled: true },
    );
    const processRegistry = new ManagedProcessGroupRegistry();
    const runtimeRoot = processRegistry.createContainerScope(processRegistry.rootScope, 'runtime');
    const analystRoot = processRegistry.createContainerScope(processRegistry.rootScope, 'analyst');
    const processRunner = new ProcessRunner(projectRoot, processRegistry, testApplicationFatalPort);
    const freshness = {
      runtimeChanged: jest.fn(),
      cardProjectionChanged: jest.fn(),
      agentMembershipChanged: jest.fn(),
      conversationChanged: jest.fn(),
      llmExchangeChanged: jest.fn(),
    };
    const app = createRuntimeApplication({ assertWorkGcEntryIdle() {}, assertWorkGcReady() {}, analystStartup: { mode: 'internal' }, externalProjectIdentityDigest: null, onExternalAnalystOwnerFailure(error) { throw error; },
      projectRoot,
      processIdentity: { pid: 42, startedAt: '2026-07-22T00:00:00.000Z' },
      config,
      workflows,
      providerRegistry: registry,
      configAuthority: createTestConfigAuthority(projectRoot),
      cardStore: new CardService(projectRoot, workflows, freshness),
      freshness,
      processRunner,
      runtimeProcessRootScope: runtimeRoot,
      analystProcessRootScope: analystRoot,
      mcpToolInvocation: unusedMcpToolInvocation,
      restartCapability: { available: false },
      fatalPort: testApplicationFatalPort,
      onOversightOwnerFailure(error) {
        throw error;
      },
      analystSessionId: 'agent:analyst:global',
    });
    expect(Object.keys(app).filter((key) => key.startsWith('runtime'))).toEqual(['runtimeApi']);
    expect(app.analystSessionId).toBe('agent:analyst:global');
    expect(app.analystRuntime.getAvailableToolNames()).toEqual([
      ...workflows.agentBindings.get('analyst')!.toolSet.names,
    ]);
    expect(workflows.agentBindings.get('planner')?.candidateChain).toEqual([
      expect.objectContaining({ provider: 'test', model: 'test-model' }),
    ]);
    await app.runtimeApi.start();
    const feed = () => readFileSync(projectNoticesFile(projectRoot), 'utf8');
    await app.runWorkGc({
      signal: new AbortController().signal,
      inventory: async () => {
        expect(app.publishProjectNotice('During inventory').published).toBe(true);
        return feed();
      },
      collect: async before => {
        expect(() => app.publishProjectNotice('During hold')).toThrow(WorkGcBusyError);
        expect(feed()).toBe(before);
      },
    });
    expect(app.publishProjectNotice('After release').published).toBe(true);
    expect(app.runtimeApi.getStatus().status).toBe('stopped');
    const beforeClose = feed();
    app.closeRuntimeAdmission();
    expect(() => app.publishProjectNotice('After close')).toThrow('Application admission is closed.');
    expect(feed()).toBe(beforeClose);
  });

  it('keeps stopped Pause and Resume as settled Analyst failures before Start on the real Supervisor', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'runtime-composition-stopped-tools-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const config = TEST_SAIVAGE_CONFIG;
    const registry = new ProviderRegistry(config);
    const workflows = bindRuntimeWorkflows(
      TEST_WORKFLOWS,
      new ModelRouter(registry),
      registry,
      config.compaction.context_utilization_fraction, { internalAnalystEnabled: true },
    );
    const processRegistry = new ManagedProcessGroupRegistry();
    const runtimeRoot = processRegistry.createContainerScope(processRegistry.rootScope, 'runtime');
    const analystRoot = processRegistry.createContainerScope(processRegistry.rootScope, 'analyst');
    const processRunner = new ProcessRunner(projectRoot, processRegistry, testApplicationFatalPort);
    const freshness = {
      runtimeChanged: jest.fn(),
      cardProjectionChanged: jest.fn(),
      agentMembershipChanged: jest.fn(),
      conversationChanged: jest.fn(),
      llmExchangeChanged: jest.fn(),
    };
    let analystCalls = 0;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (request, init) => {
      const body = String(
        init?.body ?? (request instanceof Request ? await request.clone().text() : ''),
      );
      if (JSON.parse(body).tools.some((tool: {function:{name:string}}) => tool.function.name === 'show_config')) {
        analystCalls += 1;
        if (analystCalls === 1) return toolCalls({ id: 'resume-stopped', name: 'resume_runtime' });
        if (analystCalls === 2) return toolCalls({ id: 'pause-stopped', name: 'pause_runtime' });
        if (analystCalls === 3) return toolCalls({ id: 'start-stopped', name: 'start_project' });
        return new Response(
          JSON.stringify({
            choices: [
              { message: { role: 'assistant', content: 'started' }, finish_reason: 'stop' },
            ],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      const signal = init?.signal ?? (request instanceof Request ? request.signal : undefined);
      return await new Promise<Response>((_resolve, reject) =>
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true }),
      );
    });
    const app = createRuntimeApplication({ assertWorkGcEntryIdle() {}, assertWorkGcReady() {}, analystStartup: { mode: 'internal' }, externalProjectIdentityDigest: null, onExternalAnalystOwnerFailure(error) { throw error; },
      projectRoot,
      processIdentity: { pid: 42, startedAt: '2026-09-21T00:00:00.000Z' },
      config,
      workflows,
      providerRegistry: registry,
      configAuthority: createTestConfigAuthority(projectRoot),
      cardStore: new CardService(projectRoot, workflows, freshness),
      freshness,
      processRunner,
      runtimeProcessRootScope: runtimeRoot,
      analystProcessRootScope: analystRoot,
      mcpToolInvocation: unusedMcpToolInvocation,
      restartCapability: { available: false },
      fatalPort: testApplicationFatalPort,
      onOversightOwnerFailure(error) {
        throw error;
      },
      analystSessionId: 'agent:analyst:global',
    });
    await app.runtimeApi.start();

    const response = await app.analystRuntime.submit({ userContent: 'recover from stopped state' });
    expect(response.toolInvocations?.map(({ tool, result }) => ({ tool, result }))).toEqual([
      {
        tool: 'resume_runtime',
        result: expect.objectContaining({ success: false, data: { runtime_status: 'stopped' } }),
      },
      {
        tool: 'pause_runtime',
        result: expect.objectContaining({ success: false, data: { runtime_status: 'stopped' } }),
      },
      { tool: 'start_project', result: expect.objectContaining({ success: true }) },
    ]);
    expect(analystCalls).toBe(4);
    expect(app.runtimeApi.getStatus().status).toBe('running');
    expect(app.publishProjectNotice('While running').published).toBe(true);

    app.closeRuntimeAdmission();
    app.closeAnalystAdmission();
    app.closeOversightAdmission();
    processRunner.closeLaunchAdmission();
    await Promise.all([
      app.cleanupRuntimeForApplicationStop(),
      app.cleanupAnalystForApplicationStop(),
      app.cleanupOversightForApplicationStop(),
    ]);
  });

  function internalAnalystFixture() {
    const projectRoot = mkdtempSync(join(tmpdir(), 'runtime-composition-capture-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const config = TEST_SAIVAGE_CONFIG;
    const registry = new ProviderRegistry(config);
    const workflows = bindRuntimeWorkflows(
      TEST_WORKFLOWS,
      new ModelRouter(registry),
      registry,
      config.compaction.context_utilization_fraction, { internalAnalystEnabled: true },
    );
    const processRegistry = new ManagedProcessGroupRegistry();
    const runtimeRoot = processRegistry.createContainerScope(processRegistry.rootScope, 'runtime');
    const analystRoot = processRegistry.createContainerScope(processRegistry.rootScope, 'analyst');
    const processRunner = new ProcessRunner(projectRoot, processRegistry, testApplicationFatalPort);
    const freshness = {
      runtimeChanged: jest.fn(),
      cardProjectionChanged: jest.fn(),
      agentMembershipChanged: jest.fn(),
      conversationChanged: jest.fn(),
      llmExchangeChanged: jest.fn(),
    };
    const containers = jest.spyOn(processRunner, 'createContainerScope');
    const directScopes = jest.spyOn(processRunner, 'createDirectScope');
    const terminate = jest.spyOn(processRunner, 'terminateScopeTree');
    const app = createRuntimeApplication({ assertWorkGcEntryIdle() {}, assertWorkGcReady() {}, analystStartup: { mode: 'internal' }, externalProjectIdentityDigest: null, onExternalAnalystOwnerFailure(error) { throw error; },
      projectRoot,
      processIdentity: { pid: 42, startedAt: '2026-07-22T00:00:00.000Z' },
      config,
      workflows,
      providerRegistry: registry,
      configAuthority: createTestConfigAuthority(projectRoot),
      cardStore: new CardService(projectRoot, workflows, freshness),
      freshness,
      processRunner,
      runtimeProcessRootScope: runtimeRoot,
      analystProcessRootScope: analystRoot,
      mcpToolInvocation: unusedMcpToolInvocation,
      restartCapability: { available: false },
      fatalPort: testApplicationFatalPort,
      onOversightOwnerFailure(error) {
        throw error;
      },
      analystSessionId: 'agent:analyst:global',
    });
    const internalContainer = containers.mock.calls.findIndex(([parent, label]) =>
      parent === analystRoot && label === 'internal-analyst');
    const internalRoot = containers.mock.results[internalContainer].value;
    return { app, projectRoot, processRunner, internalRoot, directScopes, terminate };
  }

  it.each(['close only', 'cleanup only', 'delayed POST'])(
    'rejects first Analyst submission after shutdown admission closure (%s)',
    async scenario => {
      const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => chatSuccess('answer'));
      const { app, projectRoot, processRunner, internalRoot, directScopes, terminate } = internalAnalystFixture();
      const fastify = scenario === 'delayed POST' ? Fastify({ logger: false }) : null;
      const closeAdmission = () => {
        processRunner.closeLaunchAdmission();
        app.closeRuntimeAdmission();
        app.closeAnalystAdmission();
        app.closeOversightAdmission();
      };
      let analystCleanup: Promise<void> | undefined;
      try {
        await app.runtimeApi.start();
        expect(app.runtimeApi.getStatus().status).toBe('stopped');
        const before = readConversation(projectRoot, app.analystSessionId).physicalRows;
        let submission: ReturnType<AnalystRuntime['submit']>;
        let http;
        if (fastify) {
          const submit = jest.spyOn(AnalystRuntime.prototype, 'submit');
          fastify.addHook('preHandler', async () => {
            closeAdmission();
            analystCleanup = app.cleanupAnalystForApplicationStop();
            await analystCleanup;
          });
          new ContractRuntime({
            authPolicy: new AuthPolicy({ apiToken: 'route-token' }),
            eventLogger: createEventLog(projectRoot),
            fatalPort: testApplicationFatalPort,
          }).mount(fastify, chatOperatorApiContracts, buildChatOperatorContractHandlers({
            runtimeApplication: app,
            restartCapability: { available: false },
          }));
          const response = await fastify.inject({
            method: 'POST',
            url: '/api/chat',
            headers: { authorization: 'Bearer route-token' },
            payload: { content: 'hello' },
          });
          expect(submit).toHaveBeenCalledTimes(1);
          const result = submit.mock.results[0];
          if (result.type !== 'return') throw new Error('Analyst submit did not return a promise.');
          submission = result.value;
          http = { status: response.statusCode, body: response.json() };
        } else {
          if (scenario === 'close only') app.closeAnalystAdmission();
          else {
            analystCleanup = app.cleanupAnalystForApplicationStop();
            await analystCleanup;
          }
          submission = app.analystRuntime.submit({ userContent: 'hello' });
        }

        const outcome = await submission.then(() => 'accepted', (error: unknown) => error);
        expect({
          outcome,
          http,
          rootTerminations: terminate.mock.calls.filter(([input]) =>
            input.rootScope === internalRoot).map(([input]) => input.categories),
          sessionAllocated: directScopes.mock.calls.some(([parent]) => parent === internalRoot),
          conversationChanged: !isDeepStrictEqual(before, readConversation(projectRoot, app.analystSessionId).physicalRows),
          providerCalls: fetch.mock.calls.length,
        }).toEqual({
          outcome: new Error('Analyst admission is closed.'),
          http: fastify ? {
            status: 500,
            body: { error: 'InternalServerError', message: 'Internal server error' },
          } : undefined,
          rootTerminations: scenario === 'close only' ? [] : [['operator_session']],
          sessionAllocated: false,
          conversationChanged: false,
          providerCalls: 0,
        });
      } finally {
        closeAdmission();
        const cleanup = await Promise.allSettled([
          fastify?.close(),
          analystCleanup ?? app.cleanupAnalystForApplicationStop(),
          app.cleanupRuntimeForApplicationStop(),
          app.cleanupOversightForApplicationStop(),
        ]);
        for (const result of cleanup) if (result.status === 'rejected') throw result.reason;
      }
    },
  );

  it('observes idle Analyst snapshots and natural completion without creating a session', async () => {
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => chatSuccess('answer'));
    const { app, internalRoot, directScopes } = internalAnalystFixture();
    expect(app.captureExecutingLlmSnapshots().size).toBe(0);
    expect(app.analystRuntime.executingLlmSnapshot()).toBeNull();
    await expect(app.analystRuntime.awaitNaturalTurnCompletion()).resolves.toBeUndefined();
    expect(app.captureExecutingLlmSnapshots().size).toBe(0);
    expect(directScopes.mock.calls.some(([parent]) => parent === internalRoot)).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['chat', 'responses', 'responses-inherited'])('composes transition-driven Oversight concurrently with Analyst and autonomous card execution (%s)', async protocol => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'runtime-composition-oversight-e2e-'));
    roots.push(projectRoot);
    const config = structuredClone(TEST_SAIVAGE_CONFIG);
    config.oversight.interval_seconds = 1;
    const responses = protocol !== 'chat';
    if (responses) {
      config.providers.test!.baseUrl = 'https://scripted.invalid';
      config.providers.test!.capabilities!.transportProtocol = 'openai-responses';
      config.models.routes.executor!.reasoning_effort = 'high';
      config.models.routes.analyst!.reasoning_effort = 'max';
      config.models.routes.planner!.reasoning_effort = 'low';
      if (protocol === 'responses') config.models.routes.oversight!.reasoning_effort = 'medium';
    }
    // The auth-profile path contains inert, deliberately non-JSON skill evidence.
    // Use the provider's explicit synthetic credential, not implicit profile lookup.
    config.providers.test!.apiKey = 'inert-composition-provider-key';
    const structural = compileProjectWorkflows(config, { defaultPromptRoot: typedPromptRoot });
    initProjectTree(projectRoot, structural);
    const configAuthority = createTestConfigAuthority(projectRoot, { relativePath: 'ordinary/configured-settings.yaml', config });
    appendFileSync(configAuthority.path, SKILL_EVIDENCE_TEXT);
    writeSkillSourceEvidence(projectRoot, configAuthority.path, ['executor', 'analyst']);
    const binds = jest.spyOn(BoundAgentToolSet.prototype, 'bind');
    const registry = new ProviderRegistry(config);
    const workflows = bindRuntimeWorkflows(
      structural,
      new ModelRouter(registry),
      registry,
      config.compaction.context_utilization_fraction, { internalAnalystEnabled: true },
    );
    const processRegistry = new ManagedProcessGroupRegistry();
    const runtimeRoot = processRegistry.createContainerScope(processRegistry.rootScope, 'runtime');
    const analystRoot = processRegistry.createContainerScope(processRegistry.rootScope, 'analyst');
    const processRunner = new ProcessRunner(projectRoot, processRegistry, testApplicationFatalPort);
    const containers = jest.spyOn(processRunner, 'createContainerScope');
    const directScopes = jest.spyOn(processRunner, 'createDirectScope');
    const clock = new DeterministicOversightClock();
    const requests: string[][] = [];
    const efforts: Array<[string, string, string | undefined]> = [];
    let projectPlannerInput: Array<{ role?: string; content?: Array<{ text?: string }> }> | undefined;
    const nextSkill = new Map<'analyst' | 'executor', number>();
    const skillDeliveries = new Map<'analyst' | 'executor', unknown[]>();
    const freshness = {
      runtimeChanged: jest.fn(),
      cardProjectionChanged: jest.fn(),
      agentMembershipChanged: jest.fn(),
      conversationChanged: jest.fn(),
      llmExchangeChanged: jest.fn(),
    };
    const cardStore = new CardService(projectRoot, workflows, freshness);
    const goal = cardStore.create({
      type: 'goal',
      parent: 'project',
      title: 'deep planning scope',
      bootstrap_content: 'plan',
      created_by: 'planner', bootstrap_author: { kind: 'agent', agent: 'planner' },
    });
    const leaf = cardStore.create({
      type: 'code',
      parent: goal.id,
      title: 'deep active child',
      bootstrap_content: 'execute',
      created_by: 'planner', bootstrap_author: { kind: 'agent', agent: 'planner' },
    });
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (request, init) => {
      const raw = String(init?.body ?? (request instanceof Request ? await request.clone().text() : ''));
      if (responses && String(request) !== 'https://scripted.invalid/v1/responses')
        throw new Error('Unexpected provider endpoint');
      const body = JSON.parse(raw);
      const menu = body.tools.map((tool: { name: string; function: { name: string } }) =>
        responses ? tool.name : tool.function.name);
      const role = menu.includes('skill') ? (menu.includes('show_config') ? 'analyst' : 'executor') : null;
      const skillIndex = role ? nextSkill.get(role) ?? 0 : 0;
      if (skillIndex === 0) requests.push(menu);
      if (responses) efforts.push([
        role ?? (menu.includes('emit_result') ? 'planner' : 'oversight'),
        body.model, body.reasoning?.effort,
      ]);
      const activationTarget =
        !role ? (requests.length === 1 ? goal.id : requests.length === 2 ? leaf.id : null) : null;
      if (responses && activationTarget === goal.id) projectPlannerInput = body.input;
      if (activationTarget) {
        const call = {
          id: `activate-${activationTarget}`, name: 'activate_card',
          args: { instructions: 'Complete the scoped child task with current evidence.', card_id: activationTarget },
        };
        return responses ? scriptedResponses(call) : toolCalls(call);
      }
      if (role) {
        const name = SKILL_EVIDENCE_NAMES[skillIndex];
        if (name !== undefined) {
          nextSkill.set(role, skillIndex + 1);
          const call = { id: `${role}-skill-${name}`, name: 'skill', args: { name } };
          return responses ? scriptedResponses(call) : toolCalls(call);
        }
        skillDeliveries.set(role, responses ? body.input
          .filter((item: { type: string }) => item.type === 'function_call_output')
          .map((item: { output: string }) => JSON.parse(item.output)) : body.messages
          .filter((message: { role: string }) => message.role === 'tool')
          .map((message: { content: string }) => JSON.parse(message.content)));
      }
      const signal = init?.signal ?? (request instanceof Request ? request.signal : undefined);
      return await new Promise<Response>((_resolve, reject) =>
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true }),
      );
    });
    const app = createRuntimeApplication({
      assertWorkGcEntryIdle() {}, assertWorkGcReady() {},
      analystStartup: {
        mode: 'both', host: '127.0.0.1', port: 1, principal: 'fixture',
        tools: ['list_cards', 'pause_runtime'], token: 'inert-fixture',
      },
      externalProjectIdentityDigest: 'a'.repeat(64),
      onExternalAnalystOwnerFailure(error) { throw error; },
      projectRoot,
      processIdentity: { pid: 42, startedAt: clock.wall },
      config,
      workflows,
      providerRegistry: registry,
      configAuthority,
      cardStore,
      freshness,
      processRunner,
      runtimeProcessRootScope: runtimeRoot,
      analystProcessRootScope: analystRoot,
      mcpToolInvocation: unusedMcpToolInvocation,
      restartCapability: { available: false },
      fatalPort: testApplicationFatalPort,
      analystSessionId: 'agent:analyst:global',
      oversightClock: clock,
      onOversightOwnerFailure(error) {
        throw error;
      },
    });
    let analyst: Promise<unknown> | undefined;
    try {
      await app.runtimeApi.start();
      const analystBindings = () => binds.mock.calls.flatMap(([binding]) =>
        binding.scope === 'global' && binding.analystToolContext
          ? [{ binding, context: binding.analystToolContext }] : []);
      expect(analystBindings().map(({ context }) => context.surface)).toEqual(['mcp']);
      const external = app.externalAnalystOperations!;
      expect(external.surface.tools.has('skill')).toBe(false);
      await expect(external.invoke('pause_runtime', {})).resolves.toMatchObject({
        kind: 'executed',
        execution: { providerOutcome: { kind: 'failed', data: { runtime_status: 'stopped' } } },
      });
      await expect(external.invoke('resume_runtime', {})).resolves.toMatchObject({
        kind: 'unsupported_tool',
      });
      clock.advance(10_000);
      expect(requests).toHaveLength(0);
      expect(app.getOversightStatus()).toMatchObject({
        state: 'unavailable',
        eligibility_reason: 'stopped',
        last_attempt: null,
      });
      const started = await app.runtimeApi.startProject();
      expect(started.started).toBe(true);
      await waitUntil(() => skillDeliveries.has('executor'));
      expect(app.captureExecutingLlmSnapshots().has(`agent:executor:${leaf.id}`)).toBe(true);
      analyst = app.analystRuntime.submit({
        userContent: 'Inspect independently while project work runs.',
      });
      void analyst.catch(() => {});
      await waitUntil(() => skillDeliveries.has('analyst'));
      const bound = analystBindings();
      expect(bound.map(({ context }) => context.surface)).toEqual(['mcp', 'web-chat']);
      const [mcp, chat] = bound;
      const internalContainer = containers.mock.calls.findIndex(([parent, label]) =>
        parent === analystRoot && label === 'internal-analyst');
      const internalRoot = containers.mock.results[internalContainer].value;
      for (const { binding, context } of bound) {
        expect(binding.selectedConfigPath).toBe(configAuthority.path);
        expect(context.interventionReadiness).toBe(app.runtimeApi);
        expect(typeof context.assertGlobalSourceWrite).toBe('function');
        expect(binding.assertGlobalSourceWrite).toBe(context.assertGlobalSourceWrite);
        const parent = context.surface === 'mcp' ? analystRoot : internalRoot;
        const scope = directScopes.mock.calls.findIndex(([root]) => root === parent);
        expect(context.qualityProcessParentScope).toBe(parent);
        expect(context.processScope).toBe(directScopes.mock.results[scope].value);
        expect(binding.processScope).toBe(context.processScope);
      }
      expect(mcp.context.processScope).not.toBe(chat.context.processScope);
      expect(mcp.context.actor).toBe('external:fixture');
      expect(mcp.binding.processOwnerId).toBe('external:fixture');
      expect('sessionId' in mcp.context).toBe(false);
      expect(chat.context.actor).toBe(workflows.analyst.name);
      expect(chat.context.sessionId).toBe(app.analystSessionId);
      expect(chat.binding.processOwnerId).toBe(app.analystSessionId);
      clock.advance(999);
      expect(requests).toHaveLength(4);
      clock.advance(1);
      await waitUntil(() => requests.length === 5);
      const oversightBind = binds.mock.calls.findIndex(([context]) =>
        context.scope === 'global' && context.agentName === 'oversight');
      expect(binds.mock.calls[oversightBind]?.[0].selectedConfigPath).toBe(configAuthority.path);
      const oversightSurface = binds.mock.results[oversightBind]?.value;
      if (typeof oversightSurface !== 'object' || oversightSurface === null ||
          !('tools' in oversightSurface) || !(oversightSurface.tools instanceof Map))
        throw new Error('Expected an Oversight tool surface.');
      expect(oversightSurface.tools.has('skill')).toBe(false);
      expect(app.getOversightStatus().state).toBe('checking');
      expect([...app.captureExecutingLlmSnapshots().keys()]).toEqual(
        expect.arrayContaining([
          'agent:analyst:global',
          'agent:oversight:global',
          'agent:planner:project',
          `agent:planner:${goal.id}`,
          `agent:executor:${leaf.id}`,
        ]),
      );
      const menus = requests;
      if (responses) {
        const prompts = readConversation(projectRoot, 'agent:planner:project').physicalRows
          .filter(row => row.kind === 'record_prompt' && row.record_prompt?.reason === 'initial');
        expect(prompts.length).toBeGreaterThan(0);
        const matching = projectPlannerInput?.filter(item => item.role === 'user' &&
          prompts.some(row => row.content === item.content?.[0]?.text));
        expect(matching).toEqual(prompts.map(row => ({
          role: 'user', content: [{ type: 'input_text', text: row.content }],
        })));
      }
      if (responses) expect(efforts).toEqual([
        ['planner', 'test-model', 'low'], ['planner', 'test-model', 'low'],
        ...Array(SKILL_EVIDENCE_NAMES.length + 1).fill(['executor', 'test-model', 'high']),
        ...Array(SKILL_EVIDENCE_NAMES.length + 1).fill(['analyst', 'test-model', 'max']),
        ['oversight', 'test-model', protocol === 'responses' ? 'medium' : undefined],
      ]);
      expect(menus.some(menu => menu.includes('queue_notification') && !menu.includes('show_config') && !menu.includes('emit_result'))).toBe(true);
      expect(menus.some(menu => menu.includes('show_config'))).toBe(true);
      const expected = SKILL_EVIDENCE_NAMES.map(expectedSkillSourceEvidence);
      for (const [role, sessionId] of [
        ['analyst', 'agent:analyst:global'],
        ['executor', `agent:executor:${leaf.id}`],
      ] as const) {
        expect(skillDeliveries.get(role)).toEqual(expected);
        const rows = readConversation(projectRoot, sessionId).physicalRows;
        expect(rows.filter(row => row.kind === 'tool_result').map(row => JSON.parse(row.content))).toEqual(expected);
        expect(foldHistoricalConversationRows(rows).filter(row => row.kind === 'tool_result').map(row => JSON.parse(row.content))).toEqual(expected);
      }
    } finally {
      app.closeRuntimeAdmission();
      app.closeAnalystAdmission();
      app.externalAnalystOperations!.closeAdmission();
      app.closeOversightAdmission();
      processRunner.closeLaunchAdmission();
      await Promise.all([
        app.cleanupRuntimeForApplicationStop(),
        app.cleanupAnalystForApplicationStop(),
        app.externalAnalystOperations!.cleanupForApplicationStop(),
        app.cleanupOversightForApplicationStop(),
      ]);
      if (analyst) await expect(analyst).rejects.toBeDefined();
    }
  });

  it('publishes the global membership target at Analyst projection start and end', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'runtime-composition-analyst-freshness-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const config = effectiveSaivageConfigSchema.parse({
      ...structuredClone(TEST_SAIVAGE_CONFIG),
      providers: {
        test: {
          models: ['test-model'],
          baseUrl: 'https://provider.example.test/v1',
          apiKey: 'synthetic-test-key',
          capabilities: {
            transportProtocol: 'openai-chat-completions',
            toolsMode: 'native',
            exclusiveToolChoiceSupport: 'native',
            contextWindowTokens: 100_000,
            maxOutputTokens: 10_000,
          },
        },
      },
      compaction: {
        ...structuredClone(TEST_SAIVAGE_CONFIG.compaction),
        context_utilization_fraction: 0.8,
      },
    });
    const registry = new ProviderRegistry(config);
    const workflows = bindRuntimeWorkflows(
      compileProjectWorkflows(config, { defaultPromptRoot: typedPromptRoot }),
      new ModelRouter(registry),
      registry,
      config.compaction.context_utilization_fraction, { internalAnalystEnabled: true },
    );
    const processRegistry = new ManagedProcessGroupRegistry();
    const runtimeRoot = processRegistry.createContainerScope(processRegistry.rootScope, 'runtime');
    const analystRoot = processRegistry.createContainerScope(processRegistry.rootScope, 'analyst');
    const processRunner = new ProcessRunner(projectRoot, processRegistry, testApplicationFatalPort);
    const observations: Array<{ target: AgentMembershipFreshnessTarget; live: boolean }> = [];
    let app!: ReturnType<typeof createRuntimeApplication>;
    const freshness = {
      runtimeChanged: jest.fn(),
      cardProjectionChanged: jest.fn(),
      agentMembershipChanged: jest.fn((target: AgentMembershipFreshnessTarget) =>
        observations.push({
          target,
          live: app.captureExecutingLlmSnapshots().has('agent:analyst:global'),
        }),
      ),
      conversationChanged: jest.fn(),
      llmExchangeChanged: jest.fn(),
    };
    app = createRuntimeApplication({ assertWorkGcEntryIdle() {}, assertWorkGcReady() {}, analystStartup: { mode: 'internal' }, externalProjectIdentityDigest: null, onExternalAnalystOwnerFailure(error) { throw error; },
      projectRoot,
      processIdentity: { pid: 42, startedAt: '2026-07-22T00:00:00.000Z' },
      config,
      workflows,
      providerRegistry: registry,
      configAuthority: createTestConfigAuthority(projectRoot),
      cardStore: new CardService(projectRoot, workflows, freshness),
      freshness,
      processRunner,
      runtimeProcessRootScope: runtimeRoot,
      analystProcessRootScope: analystRoot,
      mcpToolInvocation: unusedMcpToolInvocation,
      restartCapability: { available: false },
      fatalPort: testApplicationFatalPort,
      onOversightOwnerFailure(error) {
        throw error;
      },
      analystSessionId: 'agent:analyst:global',
    });
    let resolveFirst!: (response: Response) => void;
    let firstRequested!: () => void;
    const requested = new Promise<void>((resolve) => {
      firstRequested = resolve;
    });
    const firstResponse = new Promise<Response>((resolve) => {
      resolveFirst = resolve;
    });
    const fetch = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('Unexpected Analyst provider request'))
      .mockImplementationOnce(() => {
        firstRequested();
        return firstResponse;
      })
      .mockResolvedValueOnce(
        Response.json({
          choices: [{ message: { role: 'assistant', content: 'Cards listed.' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }),
      );

    const turn = app.analystRuntime.submit({ userContent: 'List project cards.' });
    await requested;
    expect([...app.captureExecutingLlmSnapshots().keys()]).toEqual(['agent:analyst:global']);
    resolveFirst(toolCalls({ id: 'list-project', name: 'list_cards' }));
    await turn;

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(app.captureExecutingLlmSnapshots().size).toBe(0);
    expect(new Set(observations.map(({ target }) => target.scope))).toEqual(
      new Set(['global-session']),
    );
    expect(
      new Set(
        observations.map(({ target }) =>
          target.scope === 'global-session' ? target.sessionId : target.cardId,
        ),
      ),
    ).toEqual(new Set(['agent:analyst:global']));
    expect(observations.some(({ live }) => live)).toBe(true);
    expect(observations.some(({ live }) => !live)).toBe(true);
  });
});
