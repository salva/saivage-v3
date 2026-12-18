import type { Candidate, LlmCompleteOptions, ObserveProviderWait, PublishIntermediateFailure } from '../../src/contracts/index.js';
import type { LlmCompleteResult, ProviderTurnCompletion, ToolCall } from '../../src/contracts/index.js';
import { compact, shouldCompact, type AutonomousCompactionPolicy } from '../../src/runtime/actors/compaction/compactor.js';
import type { CompactorPort, LLMProviderPort } from '../../src/runtime/actors/llm-actor.js';
import type { LlmInvocationInput, PreparedLlmInvocationInput } from '../../src/runtime/actors/llm-invocation.js';
import type { OrdinaryAdmittedExecution, OrdinaryAdmittedExecutionAuthority, PinnedAdmittedContentPolicyRequest } from '../../src/contracts/index.js';
import { ordinaryAdmittedExecutionAuthority } from '../../src/contracts/index.js';
import type { CandidateRequestPlan } from '../../src/contracts/index.js';
import { selectLlmProtocolAdapter } from '../../src/agents/llm-protocol-adapter.js';
import type { SummarizerProviderPort } from '../../src/runtime/actors/compaction/summarizer.js';
import { bindRuntimeWorkflows } from '../../src/runtime/card-process/card-process-config.js';
import type { McpToolInvocationPort } from '../../src/mcp/manager-api.js';
import { ChildInvocationLease } from '../../src/runtime/actors/child-invocation-wait.js';
import type { LlmToolInvocationContext, ToolInvocationIdentity } from '../../src/runtime/actors/executing-llm-snapshot.js';
import { TEST_WORKFLOWS } from './canonical-project.js';
import { TEST_SAIVAGE_CONFIG } from './test-saivage-config.js';
import { ProviderRegistry } from '../../src/agents/provider.js';
import { ModelRouter } from '../../src/agents/model-router.js';

export const testCompactionPolicy: AutonomousCompactionPolicy = {
  context_utilization_fraction: 0.8,
  trigger_fraction: 0.8,
  tail_fraction: 0.25,
  snap: 'compact_straddler',
};

const scriptedCandidate = { provider: 'test', account: null, model: 'test-model' } as const;

function scriptedPlan(candidate: Candidate): CandidateRequestPlan {
  return {
    candidate,
    capabilities: { transportProtocol: 'openai-chat-completions', imageInput: false, toolsMode: 'native', exclusiveToolChoiceSupport: 'native', quirks: [] },
    adapter: selectLlmProtocolAdapter('openai-chat-completions'),
    request: { body: {}, serializedBody: '{}', imageCount: 0, estimatedWireInputTokens: 1, requestHash: '0'.repeat(64) },
  };
}

export function scriptedOrdinaryAdmission(input?: LlmInvocationInput): OrdinaryAdmittedExecution {
  const candidate = input?.routePass.kind === 'ordinary' ? input.routePass.candidateChain[0]! : scriptedCandidate;
  const authority: OrdinaryAdmittedExecutionAuthority = ordinaryAdmittedExecutionAuthority([candidate]);
  const plan = scriptedPlan(candidate);
  return Object.freeze({
    kind: 'admitted',
    routePass: { kind: 'ordinary' as const, candidateChain: [candidate] },
    candidates: Object.freeze([Object.freeze({ kind: 'admitted', plan, candidate, capabilityRequest: Object.freeze({}), capabilityRequestSha256: '0'.repeat(64) })]),
    executionAuthority: authority,
    bindings: scriptedBindings(input),
    execution: Object.freeze({ capabilityRequest: Object.freeze({}), options: toolsOpts() }),
  });
}

export function scriptedBindings(input?: LlmInvocationInput) {
  return Object.freeze({
    inputId: input?.inputId ?? 'scripted', sessionId: input?.sessionId ?? 'agent:planner:project',
    agentName: input?.agentName ?? 'planner' as const,
    sourceSessionId: input ? input.providerConversation.sourceSessionId : 'agent:planner:project',
    systemPromptSha256: '0'.repeat(64), toolsSha256: '0'.repeat(64), terminalToolNamesSha256: '0'.repeat(64),
    capabilityRequest: Object.freeze({}), capabilityRequestSha256: '0'.repeat(64), temperature: 0,
    requestedCompletionTokens: 1, contextUtilizationFraction: null, preparedCompactionSha256: '0'.repeat(64),
  });
}

export function scriptedPinnedAdmittedPreflight(input: LlmInvocationInput): PinnedAdmittedContentPolicyRequest {
  if (input.routePass.kind !== 'pinned-content-policy-retry') throw new Error('Expected pinned input.');
  const { candidate } = input.routePass;
  return Object.freeze({ kind: 'admitted', plan: scriptedPlan(candidate), candidate, capabilityRequest: Object.freeze({}), inputId: input.inputId, options: toolsOpts(), sourceSessionId: input.providerConversation.sourceSessionId, invocationSessionId: input.sessionId });
}

export function scriptedAdmissionProvider<S extends LlmInvocationInput>(script: (
  input: S, signal: AbortSignal, publish: PublishIntermediateFailure, attemptIndex: number, observeWait?: ObserveProviderWait,
) => Promise<ProviderTurnCompletion>): LLMProviderPort {
  let ordinaryInput: PreparedLlmInvocationInput | undefined;
  let pinnedInput: LlmInvocationInput | undefined;
  return {
    preparePrimaryRequestAdmission: async (input) => { ordinaryInput = input; return scriptedOrdinaryAdmission(input); },
    executeAdmittedWithRecovery: (_admission, publish, signal, observeWait) => {
      if (!ordinaryInput) return Promise.reject(new Error('Scripted provider executed an ordinary turn before admission.'));
      return script(ordinaryInput as S, signal, publish, 0, observeWait);
    },
    prepareAdmittedRecovery: () => { throw new Error('Unexpected admitted recovery preparation in scripted provider.'); },
    resumeAdmittedExecution: () => Promise.reject(new Error('Unexpected admitted recovery resume in scripted provider.')),
    preflightPinnedContentPolicyRequest: async (input) => { pinnedInput = input; return scriptedPinnedAdmittedPreflight(input); },
    executePinnedContentPolicyRequest: (_preflight, { attemptIndex }, publish, signal, observeWait) => {
      if (!pinnedInput) return Promise.reject(new Error('Scripted provider executed a pinned turn before preflight.'));
      return script(pinnedInput as S, signal, publish, attemptIndex, observeWait);
    },
  };
}

export const testCompactor: CompactorPort = { shouldCompact, compact };
export const unusedSummarizerProvider: SummarizerProviderPort = {
  materializeImage: async () => { throw new Error('Unexpected image materialization.'); },
  candidate:{provider:'test',account:null,model:'test-model'},
  contextWindowTokens: 100_000,
  maxOutputTokens: 10_000,
  serializeSummaryRequest: () => { throw new Error('Unexpected summarizer request serialization in test.'); },
  completeTurn: () => Promise.reject(new Error('Unexpected summarizer call in test.')),
  projectProviderExchange: () => { throw new Error('Unexpected summarizer exchange projection in test.'); },
};
export const unusedMcpToolInvocation: McpToolInvocationPort = {
  registerServer: () => { throw new Error('Unexpected MCP register'); },
  replaceServer: () => { throw new Error('Unexpected MCP replace'); },
  unregisterServer: async () => { throw new Error('Unexpected MCP unregister'); },
  getStatus: () => { throw new Error('Unexpected MCP status'); },
  getServerStatus: () => { throw new Error('Unexpected MCP server status'); },
  startServer: async () => { throw new Error('Unexpected MCP start'); },
  stopServer: async () => { throw new Error('Unexpected MCP stop'); },
  restartServer: async () => { throw new Error('Unexpected MCP restart'); },
  getServerCatalog: () => { throw new Error('Unexpected MCP catalog read in test.'); },
  refreshServerCatalog: async () => { throw new Error('Unexpected MCP refresh in test.'); },
  setServerScope: () => { throw new Error('Unexpected MCP scope edit in test.'); },
  invokeTool: () => Promise.reject(new Error('Unexpected MCP invocation in test.')),
};

export function testLlmToolInvocationContext(overrides: Partial<ToolInvocationIdentity> = {}): LlmToolInvocationContext {
  const identity: ToolInvocationIdentity = Object.freeze({
    sessionId: 'agent:executor:card-a',
    sourceInputId: '11111111-1111-4111-8111-111111111111',
    toolCallId: 'test-tool-call',
    toolName: 'test_tool',
    ...overrides,
  });
  let lease: ChildInvocationLease | null = null;
  return Object.freeze({
    ...identity,
    kind: 'llm',
    waits: Object.freeze({
      waitExternal: <T>(promise: Promise<T>) => promise,
      waitProcess: <T>(_processId: string, promise: Promise<T>) => promise,
    }),
    childInvocation: Object.freeze({
      identity,
      reserveChild: (childCardId: string) => {
        if (lease && lease.childCardId !== childCardId) throw new Error(`Already reserved '${lease.childCardId}'.`);
        lease ??= new ChildInvocationLease(identity, childCardId);
        return lease;
      },
    }),
  });
}

export const testAutonomousCompaction = {
  processIdentity: { pid: 4242, startedAt: '2026-07-18T00:00:00.000Z' },
  compactor: testCompactor,
  compactionConfig: testCompactionPolicy,
  summarizerProvider: unusedSummarizerProvider,
  mcpToolInvocation: unusedMcpToolInvocation,
  workflows: (()=>{const registry=new ProviderRegistry(TEST_SAIVAGE_CONFIG);return bindRuntimeWorkflows(TEST_WORKFLOWS,new ModelRouter(registry),registry,TEST_SAIVAGE_CONFIG.compaction.context_utilization_fraction, { internalAnalystEnabled: true });})(),
};

export function toolsOpts(extra: Partial<LlmCompleteOptions> = {}): LlmCompleteOptions {
  return { providerSessionId: 'synthetic-provider-session', inputId: 'test:input:1', temperature: 0, max_tokens: 2000, tools: [], tool_choice: 'auto', contract_id: 'test.v1', contractName: 'test', terminalToolOffered: [], ...extra };
}

export function asMessage(value: LlmCompleteResult | ProviderTurnCompletion): { content: string; tool_calls: ToolCall[]; finishReason: string } {
  const r = 'result' in value ? value.result : value;
  if (r.kind === 'message') return { content: r.content, tool_calls: [], finishReason: 'stop' };
  return { content: '', tool_calls: r.tool_calls, finishReason: 'tool_calls' };
}

export function makeCodexJwt(accountId: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_account_id: accountId } })).toString('base64url');
  return `${header}.${payload}.sig`;
}
