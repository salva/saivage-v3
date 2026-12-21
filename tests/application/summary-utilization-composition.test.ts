import { typedPromptRoot } from '../helpers/system-template-config.js';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as invocationProviders from '../../src/application/invocation-service-provider.js';
import type { InvocationService } from '../../src/agents/invocation-service.js';
import type { AdmittedSummaryRequest } from '../../src/runtime/runtime-api.js';
import { testApplicationFatalPort } from '../helpers/test-application-fatal-port.js';
import { scriptedResponses } from '../helpers/scripted-responses.js';

// ESM export instrumentation only: observe the real packed object and forward
// every call to the actual production implementation. Packing/estimation and
// all admission/execution behavior remain real; only provider HTTP is simulated.
const packedRequests: AdmittedSummaryRequest[] = [];
const admissions: Array<Extract<ReturnType<InvocationService['preparePrimaryRequestAdmission']>, { kind: 'admitted' }>> = [];
const observedSummaryTurn: typeof invocationProviders.executeInternalSummaryTurn = (...args) => {
  packedRequests.push(args[2]);
  const service = args[0];
  const prepare = service.preparePrimaryRequestAdmission.bind(service);
  const spy = jest.spyOn(service, 'preparePrimaryRequestAdmission').mockImplementation((request) => {
    expect(request.contextUtilizationFraction).toBe(args[2].contextUtilizationFraction);
    const result = prepare(request);
    expect(result.kind).toBe('admitted');
    if (result.kind !== 'admitted') throw new Error('packed summary rejected at send');
    expect(result.bindings.contextUtilizationFraction).toBe(args[2].contextUtilizationFraction);
    admissions.push(result);
    return result;
  });
  const completion = invocationProviders.executeInternalSummaryTurn(...args);
  spy.mockRestore();
  return completion;
};
jest.unstable_mockModule('../../src/application/invocation-service-provider.js', () => ({ ...invocationProviders, executeInternalSummaryTurn: observedSummaryTurn }));
const { createRuntimeApplication } = await import('../../src/application/runtime-composition.js');
const { ProviderRegistry } = await import('../../src/agents/provider.js');
const { ModelRouter } = await import('../../src/agents/model-router.js');
const { bindRuntimeWorkflows, compileProjectWorkflows } = await import('../../src/runtime/card-process/card-process-config.js');
const { ManagedProcessGroupRegistry } = await import('../../src/runtime/managed-process-group-registry.js');
const { ProcessRunner } = await import('../../src/runtime/process-runner.js');
const { CardService } = await import('../../src/cards/card-service.js');
const { effectiveSaivageConfigSchema } = await import('../../src/schemas/saivage-config.js');
const { TEST_SAIVAGE_CONFIG } = await import('../helpers/test-saivage-config.js');
const { createTestConfigAuthority } = await import('../helpers/project-config.js');
const { initProjectTree, TEST_WORKFLOWS } = await import('../helpers/canonical-project.js');
const { unusedMcpToolInvocation } = await import('../helpers/llm-test-helpers.js');
const { makeCodexJwt } = await import('../helpers/llm-test-helpers.js');

const roots: string[] = [];
afterEach(() => {
  jest.restoreAllMocks();
  packedRequests.length = 0;
  admissions.length = 0;
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true });
});

describe('configured summary utilization through production composition', () => {
  it.each([undefined, 'minimal'] as const)('isolates same-tuple Responses summaries (default %s)', async effort => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'summary-effort-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const config = structuredClone(TEST_SAIVAGE_CONFIG);
    config.models.routes.analyst!.reasoning_effort = 'xhigh';
    config.compaction.tail_fraction = 0;
    config.providers.test = {
      models: ['test-model'], apiKey: 'synthetic', baseUrl: 'https://scripted.invalid',
      capabilities: {
        transportProtocol: 'openai-responses', toolsMode: 'native', exclusiveToolChoiceSupport: 'parallel_off',
        contextWindowTokens: 30_000, maxOutputTokens: 10_000,
        ...(effort ? { responsesReasoning: { effort } } : {}),
      },
    };
    const registry = new ProviderRegistry(config);
    const workflows = bindRuntimeWorkflows(compileProjectWorkflows(config, { defaultPromptRoot: typedPromptRoot }), new ModelRouter(registry), registry,
      config.compaction.context_utilization_fraction, { internalAnalystEnabled: true });
    const processes = new ManagedProcessGroupRegistry();
    const freshness = { runtimeChanged: jest.fn(), cardProjectionChanged: jest.fn(), agentMembershipChanged: jest.fn(), conversationChanged: jest.fn(), llmExchangeChanged: jest.fn() };
    const sent: string[] = [];
    const primary: unknown[] = [];
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (String(url) !== 'https://scripted.invalid/v1/responses') throw new Error('Unexpected endpoint');
      const bytes = String(init!.body);
      const body = JSON.parse(bytes);
      if (body.model !== 'test-model') throw new Error('Unexpected model');
      if (body.tools) primary.push(body.reasoning);
      else sent.push(bytes);
      return scriptedResponses(body.tools ? 'done' : 'compact history');
    });
    const app = createRuntimeApplication({
      assertWorkGcEntryIdle() {}, assertWorkGcReady() {}, analystStartup: { mode: 'internal' },
      externalProjectIdentityDigest: null, onExternalAnalystOwnerFailure(error) { throw error; },
      projectRoot, processIdentity: { pid: 42, startedAt: '2026-10-01T00:00:00.000Z' },
      config, workflows, providerRegistry: registry, configAuthority: createTestConfigAuthority(projectRoot, { config }),
      cardStore: new CardService(projectRoot, workflows, freshness), freshness,
      processRunner: new ProcessRunner(projectRoot, processes, testApplicationFatalPort),
      runtimeProcessRootScope: processes.createContainerScope(processes.rootScope, 'runtime'),
      analystProcessRootScope: processes.createContainerScope(processes.rootScope, 'analyst'),
      mcpToolInvocation: unusedMcpToolInvocation, restartCapability: { available: false },
      fatalPort: testApplicationFatalPort, onOversightOwnerFailure(error) { throw error; },
      analystSessionId: 'agent:analyst:global',
    });
    try {
      await app.analystRuntime.submit({ userContent: 'source material '.repeat(14_000) });
      expect(primary).toEqual([{ effort: 'xhigh' }]);
      expect(sent.length).toBeGreaterThan(1);
      expect(admissions.length).toBe(sent.length);
      expect(packedRequests.length).toBe(sent.length);
      for (const [index, bytes] of sent.entries()) {
        const packed = packedRequests[index]!;
        const admission = admissions[index]!;
        const verdict = admission.candidates[0]!;
        if (verdict.kind !== 'admitted') throw new Error('Missing summary plan');
        expect(admission.bindings.temperature).toBe(0);
        expect(admission.bindings.reasoningEffort).toBeUndefined();
        const body = JSON.parse(bytes);
        expect(body.max_output_tokens).toBe(2000);
        expect(body.reasoning).toEqual(effort ? { effort } : undefined);
        expect(bytes === packed.serializedRequest && bytes === verdict.plan.request.serializedBody).toBe(true);
        const hash = createHash('sha256').update(bytes).digest('hex');
        expect(hash).toBe(packed.requestSha256);
        expect(hash).toBe(verdict.plan.request.requestHash);
        expect(packed.estimatedInputTokens).toBe(Math.ceil(Buffer.byteLength(bytes) / 4));
        expect(verdict.plan.request.estimatedWireInputTokens).toBe(packed.estimatedInputTokens);
      }
    } finally {
      await app.cleanupAnalystForApplicationStop();
    }
  });
  it('retains Codex summary-owner identity from production probes through exact admission and split sends', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'summary-codex-affinity-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const config = effectiveSaivageConfigSchema.parse({
      ...structuredClone(TEST_SAIVAGE_CONFIG),
      providers: { 'openai-codex': { models: ['test-model'], apiKey: makeCodexJwt('synthetic-account'), baseUrl: 'https://codex.example.test', capabilities: { transportProtocol: 'openai-codex-backend', toolsMode: 'native', exclusiveToolChoiceSupport: 'parallel_off', contextWindowTokens: 30_000, maxOutputTokens: 10_000 } } },
      compaction: { ...TEST_SAIVAGE_CONFIG.compaction, tail_fraction: 0, summarizer_candidate: { provider: 'openai-codex', account: null, model: 'test-model' } },
    });
    const registry = new ProviderRegistry(config);
    const workflows = bindRuntimeWorkflows(TEST_WORKFLOWS, new ModelRouter(registry), registry, config.compaction.context_utilization_fraction, { internalAnalystEnabled: true });
    const processes = new ManagedProcessGroupRegistry();
    const freshness = { runtimeChanged: jest.fn(), cardProjectionChanged: jest.fn(), agentMembershipChanged: jest.fn(), conversationChanged: jest.fn(), llmExchangeChanged: jest.fn() };
    const sent: Array<{ body: string; header: string | null }> = [];
    const primary: Array<{ body: string; header: string | null }> = [];
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const body = String(init!.body);
      const parsed = JSON.parse(body);
      const summary = !parsed.tools;
      (summary ? sent : primary).push({ body, header: new Headers(init!.headers).get('session-id') });
      const events = [
        { type: 'response.output_item.done', item: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: summary ? 'compact history' : 'done' }] } },
        { type: 'response.completed', response: { id: 'synthetic-response' } },
      ];
      return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), { status: 200, headers: { 'content-type': 'text/event-stream' } });
    });
    const app = createRuntimeApplication({ assertWorkGcEntryIdle() {}, assertWorkGcReady() {}, analystStartup: { mode: 'internal' }, externalProjectIdentityDigest: null, onExternalAnalystOwnerFailure(error) { throw error; }, projectRoot, processIdentity: { pid: 42, startedAt: '2026-10-01T00:00:00.000Z' }, config, workflows, providerRegistry: registry, configAuthority: createTestConfigAuthority(projectRoot), cardStore: new CardService(projectRoot, workflows, freshness), freshness, processRunner: new ProcessRunner(projectRoot, processes, testApplicationFatalPort), runtimeProcessRootScope: processes.createContainerScope(processes.rootScope, 'runtime'), analystProcessRootScope: processes.createContainerScope(processes.rootScope, 'analyst'), mcpToolInvocation: unusedMcpToolInvocation, restartCapability: { available: false }, fatalPort: testApplicationFatalPort, onOversightOwnerFailure(error) { throw error; }, analystSessionId: 'agent:analyst:global' });
    try {
      await app.analystRuntime.submit({ userContent: 'source material '.repeat(14_000) });
      expect(sent.length).toBeGreaterThan(1);
      expect(sent.length).toBeLessThanOrEqual(16);
      expect(packedRequests).toHaveLength(sent.length);
      expect(admissions).toHaveLength(sent.length);
      const hash = (value: string) => createHash('sha256').update(value).digest('hex');
      const summaryOwner = `internal:compaction-summary:${hash('agent:analyst:global')}`;
      const expected = hash(JSON.stringify(['saivage-provider-session', projectRoot, summaryOwner]));
      for (const [index, wire] of sent.entries()) {
        const packed = packedRequests[index]!;
        const verdict = admissions[index]!.candidates[0]!;
        if (verdict.kind !== 'admitted') throw new Error('expected retained plan');
        expect(wire.body).toBe(packed.serializedRequest);
        expect(hash(wire.body)).toBe(packed.requestSha256);
        expect(verdict.plan.request.serializedBody).toBe(wire.body);
        expect(verdict.plan.request.estimatedWireInputTokens).toBe(packed.estimatedInputTokens);
        expect(packed.estimatedInputTokens).toBe(Math.ceil(Buffer.byteLength(wire.body, 'utf8') / 4));
      }
      expect(new Set(admissions.map(item => item.bindings.inputId)).size).toBe(sent.length);
      expect(sent.map(wire => ({ key: JSON.parse(wire.body).prompt_cache_key, header: wire.header }))).toEqual(sent.map(() => ({ key: expected, header: expected })));
      const primaryKey = hash(JSON.stringify(['saivage-provider-session', projectRoot, 'agent:analyst:global']));
      expect(primary).toHaveLength(1);
      expect(JSON.parse(primary[0]!.body).prompt_cache_key).toBe(primaryKey);
      expect(primary[0]!.header).toBe(primaryKey);
      expect(primaryKey).not.toBe(expected);
    } finally {
      await app.cleanupAnalystForApplicationStop();
    }
  });

  it.each([.90, 1, .60])('retains U=%s through real normal/split/corrective packing to fetch', async (u) => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'summary-utilization-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    // At U=.60: primary trigger 21420−16821=4599 > 0; hard ceiling 6979.
    // Unchanged 210000-byte source (~52500 tokens) exceeds every summary ceiling (max 38000), forcing splits.
    const window = 40_000;
    const ceiling = Math.floor(u * window) - 2000;
    const config = effectiveSaivageConfigSchema.parse({
      ...structuredClone(TEST_SAIVAGE_CONFIG),
      providers: { test: { models: ['test-model'], capabilities: { transportProtocol: 'openai-chat-completions', toolsMode: 'native', exclusiveToolChoiceSupport: 'native', contextWindowTokens: window, maxOutputTokens: 10_000 } } },
      compaction: { ...TEST_SAIVAGE_CONFIG.compaction, context_utilization_fraction: u, tail_fraction: 0 },
    });
    const registry = new ProviderRegistry(config);
    const workflows = bindRuntimeWorkflows(TEST_WORKFLOWS, new ModelRouter(registry), registry, u, { internalAnalystEnabled: true });
    const processes = new ManagedProcessGroupRegistry();
    const freshness = { runtimeChanged: jest.fn(), cardProjectionChanged: jest.fn(), agentMembershipChanged: jest.fn(), conversationChanged: jest.fn(), llmExchangeChanged: jest.fn() };
    const sent: string[] = [];
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const body = String(init!.body);
      const parsed = JSON.parse(body) as { messages: Array<{ content: string }>; max_tokens: number };
      const summary = parsed.max_tokens === 2000;
      if (summary) {
        sent.push(body);
      }
      return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: summary ? 'compact history' : 'done' }, finish_reason: summary && sent.length === 1 ? 'length' : 'stop' }] }), { status: 200 });
    });
    const app = createRuntimeApplication({ assertWorkGcEntryIdle() {}, assertWorkGcReady() {}, analystStartup: { mode: 'internal' }, externalProjectIdentityDigest: null, onExternalAnalystOwnerFailure(error) { throw error; }, projectRoot, processIdentity: { pid: 42, startedAt: '2026-10-01T00:00:00.000Z' }, config, workflows, providerRegistry: registry, configAuthority: createTestConfigAuthority(projectRoot), cardStore: new CardService(projectRoot, workflows, freshness), freshness, processRunner: new ProcessRunner(projectRoot, processes, testApplicationFatalPort), runtimeProcessRootScope: processes.createContainerScope(processes.rootScope, 'runtime'), analystProcessRootScope: processes.createContainerScope(processes.rootScope, 'analyst'), mcpToolInvocation: unusedMcpToolInvocation, restartCapability: { available: false }, fatalPort: testApplicationFatalPort, onOversightOwnerFailure(error) { throw error; }, analystSessionId: 'agent:analyst:global' });
    const result = await app.analystRuntime.submit({ userContent: 'source material '.repeat(14_000) });
    expect(result).toMatchObject({ sessionId: 'agent:analyst:global', restart: null });
    expect(sent.length).toBeGreaterThan(2);
    expect(packedRequests).toHaveLength(sent.length);
    expect(admissions).toHaveLength(sent.length);
    for (const [index, body] of sent.entries()) {
      const packed = packedRequests[index]!;
      const verdict = admissions[index]!.candidates[0]!;
      if (verdict.kind !== 'admitted') throw new Error('expected retained plan');
      expect(packed.contextUtilizationFraction).toBe(u);
      expect(packed.usableInputTokens).toBe(ceiling);
      expect(packed.estimatedInputTokens).toBeLessThanOrEqual(ceiling);
      expect(body).toBe(packed.serializedRequest);
      expect(createHash('sha256').update(body).digest('hex')).toBe(packed.requestSha256);
      expect(verdict.plan.request.serializedBody).toBe(packed.serializedRequest);
      expect(verdict.plan.request.estimatedWireInputTokens).toBe(packed.estimatedInputTokens);
    }
    const retry = JSON.parse(sent[1]!).messages[0].content;
    expect(retry).toContain('Retry: Output hit the limit.');
    expect(retry).toContain('not a continuation.');
    expect(retry).toContain('6000 UTF-8 bytes');
    expect(JSON.parse(sent[1]!).messages.slice(1)).toEqual(JSON.parse(sent[0]!).messages.slice(1));
    expect(JSON.parse(sent[2]!).messages[0].content).toBe(JSON.parse(sent[0]!).messages[0].content);
    expect(packedRequests[0]!.estimatedInputTokens).toBe(ceiling);
    if (u > .8) {
      for (const packed of packedRequests.slice(0, 2))
        expect(packed.estimatedInputTokens).toBeGreaterThan(Math.floor(.8 * window) - 2000);
    } else expect(packedRequests[0]!.estimatedInputTokens).toBeLessThan(Math.floor(.8 * window) - 2000);
    await app.cleanupAnalystForApplicationStop();
  });
});
