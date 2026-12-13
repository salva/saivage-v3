import { describe, expect, it, jest } from '@jest/globals';
import { z } from 'zod';

import { NodeExecution as AgentNodeExecution } from '../../../src/runtime/actors/node-execution.js';
import { MAX_NODE_CORRECTIVE_REARMS, NodeCorrectiveBudgetExceededError } from '../../../src/runtime/actors/agent-executor.js';
import type { LLMActorOutcome } from '../../../src/runtime/actors/llm-actor.js';
import type { ManagedProcessScope, ProcessRunner } from '../../../src/runtime/process-runner.js';
import { PublicationOutcomeUnknownError } from '../../../src/contracts/publication-outcome.js';
import { defineTool, executedNoneSettlement, executedToolOutcome, OPERATIONAL_RESULT_POLICY_TEMPLATE, type InvocationSurface, type ToolProviderCleanupReason } from '../../../src/tools/invocation.js';
import { toolFailed, toolSucceeded } from '../../../src/contracts/tool-result.js';
import { BoundAgentToolSet, resolveRuntimeTool } from '../../../src/tools/tool-api.js';
import { describeNodeResultContract } from '../../../src/runtime/card-process/card-process-config.js';

type ToolOutcome = Extract<LLMActorOutcome, { type: 'tool_call' }>;

const resultOutcome: Extract<LLMActorOutcome, { type: 'result' }> = {
  type: 'result',
  agentId: 'agent:planner:project',
  result: { kind: 'message', content: 'plain text' },
};

function terminal(id: string, ...provided: [unknown?]): ToolOutcome {
  const args = provided.length === 0 ? { outcome: 'complete', summary: 'finished' } : provided[0];
  return { type: 'tool_call', agentId: 'agent:planner:project', inputId: id, toolCallId: id, toolName: 'emit_result', args };
}

function nonterminal(id: string): ToolOutcome {
  return { type: 'tool_call', agentId: 'agent:planner:project', inputId: id, toolCallId: id, toolName: 'lookup', args: {} };
}

function harness(args: {
  initial: LLMActorOutcome;
  continuations?: LLMActorOutcome[];
  toolExecutor?: () => Promise<{ success: true; data: string }>;
  cleanupError?: Error;
  terminalVariant?: 'pending' | 'records' | 'stale' | 'incomplete';
  agentTools?: string[];
  reviewerPreparationError?: Error;
  writtenRecords?: string[];
  discardError?: Error;
  useRealCorrection?: boolean;
  protectedCorrection?: boolean;
  executeContinuationHook?: boolean;
  recordRejections?: number;
}) {
  const events: string[] = [];
  const handoffs: unknown[] = [];
  const cleanupReasons: ToolProviderCleanupReason[] = [];
  const appendedToolResults: Array<{ toolCallId: string; result: unknown }> = [];
  const settledToolResults: Array<{ toolCallId: string; result: unknown }> = [];
  const llmInputArguments: unknown[][] = [];
  const plainTextCorrections: string[] = [];
  const plainTextCorrectionMessages: Array<readonly { content: string; protection?: { compactable: boolean; compaction_key?: string } }[]> = [];
  const continuationContextCallbacks: Array<unknown> = [];
  const continuations = [...(args.continuations ?? [])];
  const next = (): LLMActorOutcome => {
    const outcome = continuations.shift();
    if (!outcome) throw new Error('Test continuation queue exhausted.');
    return outcome;
  };
  const llm = {
    turn: async (_input: unknown, _signal: AbortSignal, handoff: unknown) => { events.push('turn'); handoffs.push(handoff); return args.initial; },
    continueAfterPlainText: async (correction: readonly { content: string; protection?: { compactable: boolean; compaction_key?: string } }[], _signal: AbortSignal, handoff: unknown, context: unknown) => { events.push('continue-plain-text'); plainTextCorrections.push(correction.map(({content})=>content).join('')); plainTextCorrectionMessages.push(correction); handoffs.push(handoff); continuationContextCallbacks.push(context); return next(); },
    appendToolResult: async (toolCallId: string, result: unknown, _signal: AbortSignal, context?: unknown) => { events.push(`append:${toolCallId}`); appendedToolResults.push({ toolCallId, result }); continuationContextCallbacks.push(context); if(args.executeContinuationHook&&typeof context==='function'){const prepared=(context as (inputId:string)=>{afterAppend?:()=>void})('continuation-input');prepared.afterAppend?.();} return { outcome: next(), settled: {} }; },
    toolInvocationContext: () => { events.push('tool-context'); return {}; },
    claimResultAndCloseContinuation: (_outcome: ToolOutcome, _reason: Error, claim: () => void) => { events.push('claim-continuation'); claim(); },
    settleToolResultWithoutContinuation: async (toolCallId: string, result: unknown) => { events.push('settle-terminal'); settledToolResults.push({ toolCallId, result }); },
  };
  const provider = {
    providerName: 'node-test',
    tools: args.toolExecutor ? [defineTool({ name: 'lookup', description: 'lookup', resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE, inputSchema: z.object({}).strict(), executor: async () => {
      events.push('tool-execute');
      const result = await args.toolExecutor!();
      return executedToolOutcome('none', toolSucceeded(result.data));
    } })] : [],
    cleanup: async (reason: ToolProviderCleanupReason) => {
      events.push('cleanup');
      cleanupReasons.push(reason);
      if (args.cleanupError) throw args.cleanupError;
    },
  };
  const surface: InvocationSurface = {
    agentName: 'planner',
    tools: new Map(provider.tools.map((tool) => [tool.name, tool])),
    providers: [provider],
  };
  const card = { id: 'project', type: 'project', title: 'Project' };
  const node = {
    kind: 'node',
    nodeId: 'work',
    execution: { kind: 'agent', dataInputs: {}, inputs: {},
    prompt: { promptId: 'work', compactable: true },
    correctionPrompt: args.protectedCorrection ? { promptId: 'correct', compactable: false, compactionKey: ' ${POLICY_KEY} ' } : { promptId: 'correct', compactable: true },
    agent: { name: 'planner', tools: [
      ...(args.agentTools ?? []).map((name) => resolveRuntimeTool('card', name)),
      ...(args.writtenRecords?.length ? [resolveRuntimeTool('card', 'write', [{ kind: 'record', scopes: ['self'], patterns: args.writtenRecords }])] : []),
    ], model: { temperature: 0, maxTokens: 100 } } },
    initializeRecords: [],
    requirements: args.terminalVariant === 'records' ? [{ mode: 'continue', gate: 'updated', definition: { name: 'status.md' } }] : [],
    descendantContext: args.terminalVariant === 'stale' || args.reviewerPreparationError ? { records: [], delivery: 'inventory' } : null,
    on: new Map([['result:complete', Object.freeze({targetStateId:'terminal:DONE',reenter:false,semantic:Object.freeze({kind:'configured-outcome',outcome:'complete',prompt:null,terminalBehavior:Object.freeze({promotion:Object.freeze({kind:'current'}),exportRecords:Object.freeze([])})})})]]),
    childCreationTypes: new Set(),
    childActivationTypes: new Set(),
  };
  const stateId = 'node:work';
  const process = {
    cardType: 'project',
    notificationRecipient: 'planner',
    states: new Map<string, unknown>([
      [stateId, node],
      ['terminal:DONE', { kind: 'terminal', terminal: 'DONE' }],
    ]),
    processPrompts: new Map([['work', { text: 'perform the current work' }], ['correct', { text: 'correct the result' }]]),
  };
  const selectNotifications: () => Array<{ id: string; content: string }> = args.terminalVariant === 'pending'
    ? jest.fn<() => Array<{ id: string; content: string }>>().mockReturnValueOnce([{ id: '00000000-0000-4000-8000-000000000001', content: 'operator context' }]).mockReturnValue([])
    : args.terminalVariant === 'stale' && args.executeContinuationHook
      ? jest.fn<() => Array<{ id: string; content: string }>>().mockReturnValueOnce([]).mockReturnValueOnce([{ id: '00000000-0000-4000-8000-000000000001', content: 'operator context' }]).mockReturnValue([])
      : () => [];
  const removeNotifications=jest.fn((_ids: readonly string[]) => { events.push('remove-notifications'); });
  const input = {
    card,
    activationId: '00000000-0000-4000-8000-000000000001',
    notificationDelivery: { hasPendingNotifications: () => selectNotifications().length > 0, selectNotifications, removeNotifications },
    claimResult: () => { events.push('claim-result'); },
  };
  const directScope = {} as ManagedProcessScope;
  const createDirectScope = jest.fn(() => directScope);
  const closeAndTerminateDirectScope = jest.fn<ProcessRunner['closeAndTerminateDirectScope']>(async () => ({ selected: [], stopped: [], failed: [] }));
  const execution = new AgentNodeExecution({
    cardId: 'project',
    store: {
      read: (id: string) => id === 'card-a' ? { id, lifecycle: { status: 'running' } } : card,
      readRecordCurrent: (_cardId: string, name: string) => { events.push(`read-record:${name}`); return { kind: 'found', value: { projection: { revision: 1, currentUrl: `record:///${name}?card=project`, acceptedVersionUrl: null, state: 'open', accepted: null, draft: { content: 'draft' } } } }; },
      discardRecord: (_cardId: string, name: string) => { events.push(`discard-record:${name}`); if (name === 'beta.md' && args.discardError) throw args.discardError; },
      listChildren: args.terminalVariant === 'incomplete' ? jest.fn().mockReturnValueOnce(['card-a']).mockReturnValue([]) : () => [],
    },
    processRunner: { createDirectScope, closeAndTerminateDirectScope },
    runtimeProcessRootScope: {},
    workflows: { agentBindings: new Map([['planner', { toolSet: new BoundAgentToolSet(node.execution.agent.tools) }]]) },
  } as never, {
    createLlm: () => llm,
    selectLlm: () => undefined,
    freshInputId: () => 'input-1',
    assertCurrentActivation: () => { events.push('current'); },
    assertPromotionAvailable: () => { events.push('promotion'); },
    claimResultHandoff: () => undefined,
    claimedNodeInterruption: () => false,
  } as never);
  const recordInternals = execution as unknown as {
    prepareRecordRequirements: () => void;
    captureRecordHead: () => number | null;
    closeAcceptedRecords: () => Array<{ name: string; url: string; version: number }>;
    validateRecords: () => { candidates: Map<string, unknown> } | { violations: string[] };
  };
  const internals = (execution as unknown as { agentExecutor: unknown }).agentExecutor as {
    prepareNodeEntry: () => void;
    prepareRecordRequirements: () => void;
    captureRecordHead: () => number | null;
    prepareNodeInvocation: (...args: unknown[]) => object;
    enterNodeConversation: (prepared: object) => object;
    buildSurface: (...args: unknown[]) => InvocationSurface;
    correctionContext: (_process: unknown, _node: unknown, violations: readonly string[], remaining: number) => readonly { role: 'user'; content: string }[];
    closeAcceptedRecords: () => Array<{ name: string; url: string; version: number }>;
    validateRecords: () => { candidates: Map<string, unknown> } | { violations: string[] };
    captureReviewerPair: () => unknown;
    reviewerStaleReason: () => string | null;
  };
  internals.prepareNodeEntry = () => undefined;
  recordInternals.prepareRecordRequirements = () => undefined;
  recordInternals.captureRecordHead = () => 1;
  internals.prepareNodeInvocation = (...values) => { llmInputArguments.push(values); return { inputId: '00000000-0000-4000-8000-000000000001', activationInstructions: { kind: 'prepared',activation_id:'00000000-0000-4000-8000-000000000001',caller:{kind:'root'},card:{cardId:'project',cardType:'project',title:'Synthetic project'},parent_direction:null, role_text: 'fixture role', node: { node_id: 'work', text: 'fixture node' } }, preparedContext: {prefix:{instructionText:'fixture role'},stableBlocks:[{content:'fixture card'},{content:'fixture node'}]} }; };
  internals.enterNodeConversation = (prepared) => ({ ...prepared, providerConversation: { sourceSessionId: 'agent:planner:project', messages: [] } });
  internals.buildSurface = (...values) => { const written=values[5] as Set<string>;for(const name of args.writtenRecords??[])written.add(name);return surface; };
  if (!args.useRealCorrection) internals.correctionContext = (_process, _node, violations, remaining) => [{ role: 'user', content: `correction: ${violations.join('; ')}\nCorrective attempts remaining before this node fails: ${remaining}.` }];
  recordInternals.closeAcceptedRecords = () => { events.push('close-records'); return []; };
  if (args.reviewerPreparationError) internals.captureReviewerPair = () => { throw args.reviewerPreparationError; };
  if (args.terminalVariant === 'records') {
    let validationCount = 0;
    recordInternals.validateRecords = () => validationCount++ < (args.recordRejections ?? 1)
      ? { violations: ['required record is invalid'] }
      : { candidates: new Map() };
  }
  if (args.terminalVariant === 'stale') {
    internals.captureReviewerPair = () => ({ message: { role: 'user', content: 'context' }, snapshot: {} });
    let staleCount = 0;
    internals.reviewerStaleReason = () => staleCount++ === 0 ? 'changed' : null;
  }

  return {
    events,
    handoffs,
    cleanupReasons,
    appendedToolResults,
    settledToolResults,
    llmInputArguments,
    process,
    stateId,
    plainTextCorrections,
    plainTextCorrectionMessages,
    continuationContextCallbacks,
    removeNotifications,
    createDirectScope,
    directScope,
    closeAndTerminateDirectScope,
    run: () => execution.execute({ process, stateId, node, transition: { context: { source: 'entry:BACKLOG', event: 'entry:route', target: stateId }, acceptedResult: null }, input, signal: new AbortController().signal, nodeOrdinal: 0 } as never),
  };
}

const correctionWithRemaining = (correction: string, remaining: number) => `${correction}\nCorrective attempts remaining before this node fails: ${remaining}.`;
const runtimeViolation = (correction: string) => correction.replace(/^correction: /u, '').replace(/\nCorrective attempts remaining before this node fails: \d+\.$/u, '');
const objectGuardCorrection = correctionWithRemaining("correction: Terminal tool 'emit_result' arguments must be a JSON object.", 15);
const missingSummaryCorrection = `correction: [
  {
    "code": "invalid_type",
    "expected": "string",
    "received": "undefined",
    "path": [
      "summary"
    ],
    "message": "Required"
  }
]\nCorrective attempts remaining before this node fails: 15.`;
const extraFieldCorrection = `correction: [
  {
    "code": "unrecognized_keys",
    "keys": [
      "extra"
    ],
    "path": [],
    "message": "Unrecognized key(s) in object: 'extra'"
  }
]\nCorrective attempts remaining before this node fails: 15.`;
const unknownOutcomeCorrection = `correction: [
  {
    "received": "unknown",
    "code": "invalid_enum_value",
    "options": [
      "complete"
    ],
    "path": [
      "outcome"
    ],
    "message": "Invalid enum value. Expected 'complete', received 'unknown'"
  }
]\nCorrective attempts remaining before this node fails: 15.`;
const nonStringSummaryCorrection = `correction: [
  {
    "code": "invalid_type",
    "expected": "string",
    "received": "number",
    "path": [
      "summary"
    ],
    "message": "Expected string, received number"
  }
]\nCorrective attempts remaining before this node fails: 15.`;
const whitespaceSummaryCorrection = `correction: [
  {
    "code": "too_small",
    "minimum": 1,
    "type": "string",
    "inclusive": true,
    "exact": false,
    "message": "Provide a summary that is not empty after trimming leading and trailing whitespace.",
    "path": [
      "summary"
    ]
  }
]\nCorrective attempts remaining before this node fails: 15.`;
const overLimitSummaryCorrection = `correction: [
  {
    "code": "too_big",
    "maximum": 2000,
    "type": "string",
    "inclusive": true,
    "exact": false,
    "message": "Shorten the summary. After trimming leading and trailing whitespace, the summary must be a nonempty string of at most 2000 UTF-16 code units.",
    "path": [
      "summary"
    ]
  }
]\nCorrective attempts remaining before this node fails: 15.`;

describe('AgentNodeExecution contract repair behavior', () => {
  it.each([
    ['null', null],
    ['array', []],
    ['non-object scalar', 42],
    ['undefined', undefined],
    ['false', false],
    ['zero', 0],
    ['empty string', ''],
  ])('preserves the exact pre-schema object-guard correction for %s arguments', async (_label, args) => {
    const test = harness({ initial: terminal('invalid', args), continuations: [terminal('accepted')] });

    await expect(test.run()).resolves.toMatchObject({ outcome: 'complete' });
    expect(test.appendedToolResults[0]).toEqual({ toolCallId: 'invalid', result: executedNoneSettlement(toolFailed("Terminal tool 'emit_result' arguments must be a JSON object.")) });
    expect(test.continuationContextCallbacks[0]).toEqual(expect.any(Function));
    const context = (test.continuationContextCallbacks[0] as (inputId:string) => { messages: Array<{ content: string }> })('input-2');
    expect(context.messages.map(({content})=>content).join('')).toBe(objectGuardCorrection);
  });

  it.each([
    ['missing summary', { outcome: 'complete' }, missingSummaryCorrection],
    ['extra field', { outcome: 'complete', summary: 'ok', extra: true }, extraFieldCorrection],
    ['unknown outcome', { outcome: 'unknown', summary: 'ok' }, unknownOutcomeCorrection],
    ['non-string summary', { outcome: 'complete', summary: 42 }, nonStringSummaryCorrection],
    ['whitespace-only summary', { outcome: 'complete', summary: '   ' }, whitespaceSummaryCorrection],
    ['over-limit summary', { outcome: 'complete', summary: 'x'.repeat(2001) }, overLimitSummaryCorrection],
  ])('preserves the exact strict-schema correction for an object with %s', async (_label, args, expected) => {
    const test = harness({ initial: terminal('invalid', args), continuations: [terminal('accepted')] });

    await expect(test.run()).resolves.toMatchObject({ outcome: 'complete' });
    expect(test.appendedToolResults[0]).toEqual({ toolCallId: 'invalid', result: executedNoneSettlement(toolFailed(runtimeViolation(expected))) });
    expect(expected).not.toContain("Terminal tool 'emit_result' arguments must be a JSON object.");
  });

  it('reports supplementary-character overflow in the failed result and real continuation before accepting a replacement', async () => {
    const test = harness({
      initial: terminal('invalid', { outcome: 'complete', summary: 'x'.repeat(1999) + '😀' }),
      continuations: [terminal('accepted', { outcome: 'complete', summary: '  corrected  ' })],
      useRealCorrection: true,
    });

    await expect(test.run()).resolves.toMatchObject({ outcome: 'complete', summary: 'corrected' });
    const violation = runtimeViolation(overLimitSummaryCorrection);
    expect(test.appendedToolResults).toEqual([{ toolCallId: 'invalid', result: executedNoneSettlement(toolFailed(violation)) }]);
    const callback = test.continuationContextCallbacks[0] as (inputId: string) => { messages: Array<{ content: string }> };
    expect(callback('input-2').messages.map(({ content }) => content).join('')).toBe(
      `correct the result\n\nValidation errors:\n- ${violation}\n\nCorrective attempts remaining before this node fails: 15.`,
    );
    expect(test.settledToolResults).toEqual([{ toolCallId: 'accepted', result: executedNoneSettlement(toolSucceeded({ accepted: true })) }]);
  });

  it('accepts a terminal result after fifteen corrective re-arms', async () => {
    const invalid = (id: string) => terminal(id, { outcome: 'complete' });
    const test = harness({
      initial: invalid('invalid-0'),
      continuations: [...Array.from({ length: 14 }, (_, index) => invalid(`invalid-${index + 1}`)), terminal('accepted', { outcome: 'complete', summary: '  finished  ' })],
    });

    await expect(test.run()).resolves.toMatchObject({ outcome: 'complete', summary: 'finished' });
    expect(test.events.filter((event) => event.startsWith('append:'))).toHaveLength(15);
    expect(test.appendedToolResults).toEqual(Array.from({ length: 15 }, (_, index) => ({
      toolCallId: `invalid-${index}`,
      result: executedNoneSettlement(toolFailed(runtimeViolation(missingSummaryCorrection))),
    })));
  });

  it('fails after exactly sixteen plain-text corrective re-arms', async () => {
    const test = harness({ initial: resultOutcome, continuations: Array.from({ length: MAX_NODE_CORRECTIVE_REARMS }, () => resultOutcome), useRealCorrection: true });

    const failure = test.run();
    await expect(failure).rejects.toMatchObject({
      name: 'NodeCorrectiveBudgetExceededError',
      message: "Node 'work' exhausted its corrective re-arm budget (16).",
      rearmCount: 16,
      rearmLimit: 16,
    });
    await expect(failure).rejects.toBeInstanceOf(NodeCorrectiveBudgetExceededError);
    expect(test.events.filter((event) => event === 'continue-plain-text')).toHaveLength(16);
    expect(test.plainTextCorrections.at(-1)).toContain('Corrective attempts remaining before this node fails: 0.');
    expect(test.settledToolResults).toEqual([]);
    expect(test.cleanupReasons).toEqual([{ kind: 'activation_settled', status: 'failed' }]);
  });

  it('definitively settles the pending emit_result call when the joint corrective budget is exhausted', async () => {
    const invalid = (id: string) => terminal(id, { outcome: 'complete' });
    const test = harness({ initial: invalid('invalid-0'), continuations: Array.from({ length: MAX_NODE_CORRECTIVE_REARMS }, (_, index) => invalid(`invalid-${index + 1}`)) });

    await expect(test.run()).rejects.toBeInstanceOf(NodeCorrectiveBudgetExceededError);
    expect(test.appendedToolResults).toHaveLength(16);
    expect(test.settledToolResults).toEqual([{
      toolCallId: 'invalid-16',
      result: executedNoneSettlement(toolFailed('emit_result was not accepted: the node corrective budget is exhausted.')),
    }]);
    expect(test.cleanupReasons).toEqual([{ kind: 'activation_settled', status: 'failed' }]);
  });

  it('shares one corrective budget across plain text and rejected emit_result calls', async () => {
    const invalid = (id: string) => terminal(id, { outcome: 'complete' });
    const test = harness({ initial: resultOutcome, continuations: Array.from({ length: MAX_NODE_CORRECTIVE_REARMS }, (_, index) => invalid(`invalid-${index}`)) });

    await expect(test.run()).rejects.toBeInstanceOf(NodeCorrectiveBudgetExceededError);
    expect(test.events.filter((event) => event === 'continue-plain-text')).toHaveLength(1);
    expect(test.appendedToolResults).toHaveLength(15);
    expect(test.settledToolResults).toEqual([{
      toolCallId: 'invalid-15',
      result: executedNoneSettlement(toolFailed('emit_result was not accepted: the node corrective budget is exhausted.')),
    }]);
  });

  it('exhausts two stale-record results plus fourteen missing-terminal rearms without an extra exchange', async () => {
    const test = harness({
      initial: terminal('stale-1'),
      continuations: [terminal('stale-2'), ...Array.from({ length: 15 }, () => resultOutcome)],
      terminalVariant: 'records',
      recordRejections: 2,
    });
    const failure = test.run();
    await expect(failure).rejects.toMatchObject({
      name: 'NodeCorrectiveBudgetExceededError',
      rearmCount: MAX_NODE_CORRECTIVE_REARMS,
      rearmLimit: 16,
    });
    expect(test.appendedToolResults.map(({ toolCallId }) => toolCallId)).toEqual(['stale-1', 'stale-2']);
    expect(test.appendedToolResults.every(({ result }) =>
      JSON.stringify(result).includes('Record validation failed.'),
    )).toBe(true);
    expect(test.plainTextCorrections).toHaveLength(14);
    expect(test.plainTextCorrections.at(-1)).toContain('remaining before this node fails: 0.');
    expect(test.events.filter(event => event === 'turn')).toHaveLength(1);
    expect(test.events.filter(event => event.startsWith('append:') || event === 'continue-plain-text')).toHaveLength(16);
    expect(test.settledToolResults).toEqual([]);
    expect(test.cleanupReasons).toEqual([{ kind: 'activation_settled', status: 'failed' }]);
  });

  it('throws an actor provider error and still cleans up the failed activation', async () => {
    const test = harness({ initial: { type: 'error', agentId: 'agent:planner:project', error: 'provider unavailable' } });

    await expect(test.run()).rejects.toThrow('provider unavailable');
    expect(test.cleanupReasons).toEqual([{ kind: 'activation_settled', status: 'failed' }]);
  });

  it('retires the allocated process scope when reviewer preparation fails', async () => {
    const preparationFailure = new Error('reviewer context preparation failed');
    const test = harness({ initial: terminal('unused'), agentTools: ['run_command'], reviewerPreparationError: preparationFailure });

    await expect(test.run()).rejects.toBe(preparationFailure);
    expect(test.createDirectScope).toHaveBeenCalledTimes(1);
    expect(test.closeAndTerminateDirectScope).toHaveBeenCalledTimes(1);
    expect(test.closeAndTerminateDirectScope).toHaveBeenCalledWith({
      directScope: test.directScope,
      category: 'runtime_card',
      reason: 'activation settled',
    });
    expect(test.closeAndTerminateDirectScope.mock.calls[0]?.[0].directScope).toBe(test.directScope);
    expect(test.events).not.toContain('turn');
    expect(test.events.filter((event) => event.startsWith('continue-') || event.startsWith('append:') || event === 'claim-continuation')).toEqual([]);
    expect(test.events).not.toContain('tool-execute');
    expect(test.appendedToolResults).toEqual([]);
    expect(test.settledToolResults).toEqual([]);
    // Reviewer preparation fails before invocation-surface construction, not common scope retirement.
    expect(test.cleanupReasons).toEqual([]);
  });

  it('checks currentness around plain-text repair before accepting the continuation', async () => {
    const test = harness({ initial: resultOutcome, continuations: [terminal('accepted')], useRealCorrection: true });

    await expect(test.run()).resolves.toMatchObject({ outcome: 'complete' });
    expect(test.events.slice(0, 5)).toEqual(['turn', 'current', 'current', 'continue-plain-text', 'current']);
    expect(test.handoffs).toHaveLength(2);
    expect(test.handoffs[1]).toBe(test.handoffs[0]);
    expect(test.plainTextCorrections).toEqual(['correct the result\n\nValidation errors:\n- emit_result is required.\n\nCorrective attempts remaining before this node fails: 15.']);
    expect(test.continuationContextCallbacks[0]).toEqual(expect.any(Function));
  });

  it('keeps configured correction text separate from runtime diagnostics on the plain-result path', async () => {
    const test = harness({ initial: resultOutcome, continuations: [terminal('accepted')], useRealCorrection: true, protectedCorrection: true });

    await expect(test.run()).resolves.toMatchObject({ outcome: 'complete' });
    expect(test.plainTextCorrectionMessages[0]).toEqual([
      { role: 'user', content: 'correct the result', instruction_origin: 'workflow_prompt', protection: { compactable: false, compaction_key: ' ${POLICY_KEY} ' } },
      { role: 'user', content: '\n\nValidation errors:\n- emit_result is required.\n\nCorrective attempts remaining before this node fails: 15.' },
    ]);
  });

  it.each([
    ['invalid terminal arguments', undefined, terminal('rejected', null), []],
    ['record validation', 'records' as const, terminal('rejected'), []],
    ['descendant completion gate', 'incomplete' as const, terminal('rejected'), []],
    ['pending recipient notifications', 'pending' as const, terminal('rejected'), ['operator context']],
    ['stale Reviewer context', 'stale' as const, terminal('rejected'), ['operator context', 'context']],
  ])('orders ordinary context before protected configured correction and ordinary diagnostics for %s', async (_label, terminalVariant, initial, expectedPrefix) => {
    const test = harness({ initial, continuations: [terminal('accepted')], terminalVariant, useRealCorrection: true, protectedCorrection: true, executeContinuationHook: true });

    await expect(test.run()).resolves.toMatchObject({ outcome: 'complete' });
    const callback = test.continuationContextCallbacks[0] as (inputId: string) => { messages: Array<{ content: string; protection?: { compactable: boolean; compaction_key?: string } }>; afterAppend?: () => void };
    const continuation = callback('continuation-input');
    expect(continuation.messages.slice(0, expectedPrefix.length).map(({content})=>content)).toEqual(expectedPrefix);
    expect(continuation.messages.slice(expectedPrefix.length, expectedPrefix.length + 2)).toEqual([
      { role: 'user', content: 'correct the result', instruction_origin: 'workflow_prompt', protection: { compactable: false, compaction_key: ' ${POLICY_KEY} ' } },
      expect.objectContaining({ role: 'user', content: expect.stringMatching(/^\n\nValidation errors:\n- .+\n\nCorrective attempts remaining before this node fails: 15\.$/us) }),
    ]);
    if(terminalVariant==='pending'||terminalVariant==='stale'){
      expect(test.removeNotifications).toHaveBeenCalledWith(['00000000-0000-4000-8000-000000000001']);
      expect(test.events.indexOf('append:rejected')).toBeLessThan(test.events.indexOf('remove-notifications'));
    }
  });

  it('invokes and appends a nonterminal result before continuing to terminal acceptance', async () => {
    const test = harness({ initial: nonterminal('lookup-1'), continuations: [terminal('accepted')], toolExecutor: async () => ({ success: true, data: 'found' }) });

    await expect(test.run()).resolves.toMatchObject({ outcome: 'complete' });
    expect(test.events).toEqual(expect.arrayContaining(['tool-context', 'tool-execute', 'append:lookup-1', 'settle-terminal', 'cleanup']));
    expect(test.events.indexOf('tool-execute')).toBeLessThan(test.events.indexOf('append:lookup-1'));
    expect(test.events.indexOf('append:lookup-1')).toBeLessThan(test.events.indexOf('claim-continuation'));
    expect(test.events[test.events.indexOf('append:lookup-1') - 1]).toBe('current');
    expect(test.appendedToolResults[0]).toEqual({ toolCallId: 'lookup-1', result: executedNoneSettlement(toolSucceeded('found')) });
    expect(test.continuationContextCallbacks[0]).toEqual(expect.any(Function));
  });

  it('accepts an immutable terminal result before successful cleanup', async () => {
    const test = harness({ initial: terminal('accepted') });

    const accepted = await test.run();
    if ('kind' in accepted) throw new Error('Expected accepted node result.');
    expect(Object.isFrozen(accepted)).toBe(true);
    expect(Object.isFrozen(accepted.acceptedRecords)).toBe(true);
    expect(test.llmInputArguments[0]?.[3]).toBe(describeNodeResultContract(test.process as never, test.stateId));
    expect(test.llmInputArguments[0]?.[5]).toEqual({
      type: 'function',
      function: {
        name: 'emit_result',
        description: 'Emit the configured process-node result as the final action of this turn.',
        parameters: {
          type: 'object',
          properties: {
            outcome: { type: 'string', enum: ['complete'] },
            summary: { type: 'string', minLength: 1, description: 'After trimming leading and trailing whitespace, the summary must be a nonempty string of at most 2000 UTF-16 code units.' },
          },
          additionalProperties: false,
          required: ['outcome', 'summary'],
        },
      },
    });
    expect(test.events.slice(-9)).toEqual([
      'promotion',
      'claim-continuation',
      'claim-result',
      'current',
      'close-records',
      'settle-terminal',
      'current',
      'current',
      'cleanup',
    ]);
    expect(test.cleanupReasons).toEqual([{ kind: 'activation_settled', status: 'done' }]);
    expect(test.settledToolResults).toEqual([{ toolCallId: 'accepted', result: executedNoneSettlement(toolSucceeded({ accepted: true })) }]);
  });

  const settlementCases: Array<[string, NonNullable<Parameters<typeof harness>[0]['terminalVariant']>, unknown]> = [
    ['pending notifications', 'pending', { success: false, error: 'emit_result was not accepted because operator context is pending.', data: { reason: 'pending_notifications' } }],
    ['record violations', 'records', { success: false, error: 'Record validation failed.' }],
    ['stale descendant context', 'stale', { success: false, error: 'Review context is stale: changed.' }],
    ['incomplete descendant completion', 'incomplete', { success: false, error: "Completion gate failed: descendant 'card-a' is 'running'." }],
  ];
  it.each(settlementCases)('validates the %s settlement before append', async (_label, terminalVariant, expected) => {
    const test = harness({ initial: terminal('rejected'), continuations: [terminal('accepted')], terminalVariant });
    await expect(test.run()).resolves.toMatchObject({ outcome: 'complete' });
    const failure = expected as { error: string; data?: unknown };
    expect(test.appendedToolResults[0]).toEqual({ toolCallId: 'rejected', result: executedNoneSettlement(toolFailed(failure.error, failure.data)) });
    expect(test.continuationContextCallbacks[0]).toEqual(expect.any(Function));
    if (terminalVariant === 'pending' || terminalVariant === 'stale' || terminalVariant === 'records' || terminalVariant === 'incomplete') {
      const context = (test.continuationContextCallbacks[0] as () => { messages: Array<{ content: string }> })();
      expect(context.messages.at(-1)?.content).toContain('Corrective attempts remaining before this node fails: 15.');
    }
  });

  it('rethrows publication uncertainty before cleanup', async () => {
    const publication = new PublicationOutcomeUnknownError();
    const cleanup = new Error('cleanup failed');
    const test = harness({ initial: nonterminal('lookup-1'), toolExecutor: async () => { throw publication; }, cleanupError: cleanup });

    await expect(test.run()).rejects.toBe(publication);
    expect(test.cleanupReasons).toEqual([]);
    expect(test.events.at(-1)).toBe('tool-execute');
  });

  it('discards activation-written drafts in sorted prefix order before cleanup on graceful failure', async () => {
    const test=harness({initial:{type:'error',agentId:'agent:planner:project',error:'provider unavailable'},writtenRecords:['gamma.md','beta.md','alpha.md'],discardError:new Error('discard failed')});
    await expect(test.run()).rejects.toThrow('discard failed');
    expect(test.events.filter((event)=>event.startsWith('read-record:')||event.startsWith('discard-record:')||event==='cleanup')).toEqual([
      'read-record:alpha.md','discard-record:alpha.md','read-record:beta.md','discard-record:beta.md','cleanup',
    ]);
  });

  it('bypasses invocation-surface cleanup after publication-unknown draft discard', async () => {
    const publication=new PublicationOutcomeUnknownError();
    const test=harness({initial:{type:'error',agentId:'agent:planner:project',error:'provider unavailable'},writtenRecords:['beta.md','alpha.md'],discardError:publication});
    await expect(test.run()).rejects.toBe(publication);
    expect(test.events.filter((event)=>event.startsWith('read-record:')||event.startsWith('discard-record:')||event==='cleanup')).toEqual([
      'read-record:alpha.md','discard-record:alpha.md','read-record:beta.md','discard-record:beta.md',
    ]);
  });
});
