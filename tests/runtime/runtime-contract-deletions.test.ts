import { afterEach, describe, expect, it } from '@jest/globals';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendLlmTurnToolCallBatch, appendUncertainPriorToolResults, appendToolResults, selectInvocationResultPolicy } from '../../src/runtime/actors/llm-delivery-log.js';
import { readConversation } from '../../src/persistence/session-api.js';
import { initProjectTree } from '../helpers/canonical-project.js';
import type { CanonicalLlmInvocationInput } from '../../src/runtime/actors/llm-invocation.js';
import { toolSucceeded } from '../../src/contracts/tool-result.js';
import type { RuntimeApi, StartProjectResult, StopProjectResult } from '../../src/runtime/runtime-api.js';
import type { RuntimeState, RuntimeStatus } from '../../src/schemas/index.js';

// Compile-time result/ledger-exclusion protection; validated by typecheck, not Jest.
type Exact<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type Assert<T extends true> = T;
type StartSuccess = Extract<StartProjectResult, { started: true }>;
type StartRefusal = Extract<StartProjectResult, { started: false }>;
type CommonState = { runtime: RuntimeState | null; status: RuntimeStatus; stopped: boolean };
type RuntimeResultContractAssertions = [
  Assert<Exact<Awaited<ReturnType<RuntimeApi['startProject']>>, StartProjectResult>>,
  Assert<Exact<Awaited<ReturnType<RuntimeApi['stopProject']>>, StopProjectResult>>,
  Assert<Exact<keyof StartSuccess, 'runtime' | 'status' | 'stopped' | 'started'>>,
  Assert<Exact<Pick<StartSuccess, keyof CommonState>, CommonState>>,
  Assert<Exact<StartSuccess['started'], true>>,
  Assert<Exact<keyof StartRefusal, 'runtime' | 'status' | 'stopped' | 'started' | 'error' | 'refusal'>>,
  Assert<Exact<Pick<StartRefusal, keyof CommonState>, CommonState>>,
  Assert<Exact<Pick<StartRefusal, 'started' | 'error'>, { started: false; error: string }>>,
  Assert<Exact<StartRefusal['refusal'],
    | { reason: 'application_closing' }
    | { reason: 'runtime_not_stopped' }
    | { reason: 'root_not_startable'; card_id: 'project'; card_status: 'done' | 'failed' | 'cancelled' }
    | { reason: 'entry_refused' }
  >>,
  Assert<Exact<Pick<StartRefusal, 'refusal'>, { refusal: StartRefusal['refusal'] }>>,
  Assert<Exact<StopProjectResult, { readonly status: 'stopped'; readonly contained: boolean }>>,
];

const roots: string[] = [];
afterEach(() => { while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true }); });

describe('runtime ledger contract deletions', () => {
  it('removes public runtime ledger contract exports', async () => {
    const contracts = await import('../../src/contracts/index.js');
    expect('RuntimeCommandRecordSchema' in contracts).toBe(false);
    expect('RuntimeRunRecordSchema' in contracts).toBe(false);
    expect('RuntimeActivationRecordSchema' in contracts).toBe(false);
    expect('RuntimeActivationLedgerPort' in contracts).toBe(false);
  });

  it('removes obsolete runtime lock and runtime public API exports', async () => {
    const [lock, runtimeApi] = await Promise.all([
      import('../../src/runtime/lock.js'),
      import('../../src/runtime/runtime-api.js'),
    ]);

    expect('parseRuntimeLockOwnerRecord' in lock).toBe(false);
    expect('isLocked' in lock).toBe(false);
    expect('parseConversationSessionId' in runtimeApi).toBe(false);
  });

  it('keeps only consumed delivery-log exports and return members', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-delivery-contract-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const inputId = '00000000-0000-4000-8000-000000000001';
    const invocation: CanonicalLlmInvocationInput = { inputId, agentId: 'agent:planner:project', agentName: 'planner', sessionId: 'agent:planner:project', systemPrompt: '', providerConversation: { sourceSessionId: 'agent:planner:project', messages: [] }, tools: [], compiledToolContracts: [], terminalToolNames: [], modelParams: { temperature: 0, maxTokens: 2000 }, capabilityRequest: {}, routePass: { kind: 'ordinary', candidateChain: [{ provider: 'test', account: null, model: 'test-model' }] } };
    appendLlmTurnToolCallBatch({ projectRoot }, invocation, [{ toolCall: { id: 'call-1', type: 'function', function: { name: 'read', arguments: '{}' } }, resultPolicy: selectInvocationResultPolicy(invocation, 'read') }]);

    const settled = appendToolResults({ projectRoot }, [{ block_index: 0, session_id: 'agent:planner:project', source_input_id: inputId, tool_call_id: 'call-1', tool_name: 'read', resultPolicy: selectInvocationResultPolicy(invocation, 'read'), settlement: { kind: 'executed', execution: { providerOutcome: toolSucceeded(), evidence: { kind: 'none' } } } }])[0]!;
    expect(settled).toMatchObject({ providerResult: { success: true }, settlementOrigin: 'executed', callPolicySha256: selectInvocationResultPolicy(invocation, 'read').resultPolicyTemplateSha256 });
    expect(settled.evidence).toEqual({ kind: 'none' });

    const secondInputId = '00000000-0000-4000-8000-000000000002';
    appendLlmTurnToolCallBatch({ projectRoot }, { ...invocation, inputId: secondInputId }, [{ toolCall: { id: 'call-2', type: 'function', function: { name: 'write', arguments: '{}' } }, resultPolicy: selectInvocationResultPolicy(invocation, 'write') }]);
    expect(appendUncertainPriorToolResults({ projectRoot }, readConversation(projectRoot, 'agent:planner:project'), 'actual-use')).toBeUndefined();

    const delivery = await import('../../src/runtime/actors/llm-delivery-log.js');
    expect('appendLlmTurnMessage' in delivery).toBe(false);
  });

  it('removes obsolete schema values while retaining current runtime and logged-event values', async () => {
    const schemas = await import('../../src/schemas/index.js');

    for (const removed of [
      'runtimeDispatchOwnershipSchema',
      'activationCompletionOutcomeSchema',
      'activationCompletionEnvelopeV1Schema',
      'createActivationCompletionEnvelope',
      'parseActivationCompletionEnvelope',
      'runtimeRunStatusSchema',
      'handoffSummarySchema',
    ]) {
      expect(removed in schemas).toBe(false);
    }

    expect(schemas.runtimeStatusSchema).toBeDefined();
    expect(schemas.runtimeStatusSchema.safeParse('uninitialized').success).toBe(false);
    expect(schemas.eventKindValues).toEqual([
      'runtime_diagnostic',
      'runtime_actionable_error',
      'mcp_tool_invocation',
      'operator_runtime_control',
    ]);
  });

  it('keeps the internal initialization state out of public and web runtime contracts', () => {
    for (const relativePath of [
      'src/schemas/types.ts',
      'src/schemas/validators.ts',
      'src/contracts/operator-api-runtime-cards.ts',
      'web/src/api/contracts.ts',
      'web/src/api/types.ts',
    ]) {
      expect(readFileSync(join(process.cwd(), relativePath), 'utf8')).not.toContain('uninitialized');
    }
  });

  it('removes rework results and admits only the exact workflow result in the card lifecycle schema', async () => {
    const schemas = await import('../../src/schemas/index.js');
    const schemaIndexSource = readFileSync(join(process.cwd(), 'src/schemas/index.ts'), 'utf8');
    expect(schemaIndexSource).not.toContain('ReworkResult');
    expect(schemaIndexSource).not.toContain('reworkResultSchema');
    expect('ReworkResult' in schemas).toBe(false);
    expect('reworkResultSchema' in schemas).toBe(false);

    const blockedResult = { kind: 'workflow-result',terminal:'BLOCKED',executor:{kind:'agent',agent:'executor'},node_id:'execute',outcome:'blocked',summary:'waiting',records:[] };
    const reworkResult = { kind: 'rework', summary: 'revise', feedback: 'incorrect' };
    expect(schemas.cardLifecycleStateSchema.parse({ status: 'blocked', result: blockedResult, error: 'waiting', completed_at: null }))
      .toEqual({ status: 'blocked', result: blockedResult, error: 'waiting', completed_at: null });

    expect(schemas.cardLifecycleStateSchema.safeParse({ status: 'blocked', result: reworkResult, error: 'revise', completed_at: null }).success).toBe(false);
  });
});
