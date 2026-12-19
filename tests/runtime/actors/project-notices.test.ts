import { afterEach, expect, it, jest } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as sessions from '../../../src/persistence/session-api.js';
import { noticeCursorFile } from '../../../src/persistence/layout.js';
import { publishProjectBroadcast, publishWorkDeletionNotices } from '../../../src/persistence/project-notices.js';
import { PublicationOutcomeUnknownError, type ProviderTurnCompletion } from '../../../src/contracts/index.js';
import { conversationSessionIdentity, type ConversationSessionId } from '../../../src/schemas/index.js';
import type { PreparedLlmInvocationInput } from '../../../src/runtime/actors/llm-invocation.js';

const publish = jest.fn(sessions.publishProjectNoticeCursor);
jest.unstable_mockModule('../../../src/persistence/session-api.js', () => ({
  ...sessions, publishProjectNoticeCursor: publish,
}));
const { ConversationLLMActor } = await import('../../../src/runtime/actors/llm-actor.js');
const { buildGlobalAgentIngressRows } = await import('../../../src/runtime/actors/conversation-session.js');
const { RuntimeGate } = await import('../../../src/runtime/runtime-gate.js');
const { prepareCompaction } = await import('../../../src/runtime/actors/compaction/compactor.js');
const { buildPreparedInvocationContext, compileInvocationToolContract } =
  await import('../../../src/runtime/actors/context/context-blocks.js');
const { OPERATIONAL_RESULT_POLICY_TEMPLATE, executedNoneSettlement } =
  await import('../../../src/tools/invocation.js');
const { toolSucceeded } = await import('../../../src/contracts/tool-result.js');
const { initProjectTree, CardService } = await import('../../helpers/canonical-project.js');
const { scriptedAdmissionProvider, testCompactionPolicy, testCompactor, unusedSummarizerProvider } =
  await import('../../helpers/llm-test-helpers.js');
const { testApplicationFatalDelivery } = await import('../../helpers/test-application-fatal-port.js');

const roots: string[] = [];
afterEach(() => {
  jest.restoreAllMocks();
  publish.mockReset().mockImplementation(sessions.publishProjectNoticeCursor);
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true });
});

function project() {
  const root = mkdtempSync(join(tmpdir(), 'project-notices-'));
  roots.push(root);
  initProjectTree(root);
  return root;
}

const planner = 'agent:planner:project';
function fixture(root: string, sessionId: ConversationSessionId = planner) {
  const { cardId, agentName } = conversationSessionIdentity(sessionId);
  const complete = jest.fn<(input: PreparedLlmInvocationInput) => Promise<ProviderTurnCompletion>>()
    .mockResolvedValue({
      result: { kind: 'message', content: 'done' }, chatFinishControl: 'normal_stop', provider_exchanges: [],
    });
  const fatal = jest.fn((_error: PublicationOutcomeUnknownError): never => {
    throw testApplicationFatalDelivery;
  });
  const common = {
    agentId: sessionId, conversations: { projectRoot: root },
    provider: scriptedAdmissionProvider(complete),
    compactor: testCompactor, summarizerProvider: unusedSummarizerProvider,
    fatalPort: { publicationOutcomeUnknown: fatal },
  };
  const actor = cardId === null
    ? new ConversationLLMActor({ ...common, purpose: { kind: 'global-agent' } })
    : new ConversationLLMActor({ ...common, purpose: { kind: 'autonomous-card', cardId }, gate: new RuntimeGate() });
  const contract = compileInvocationToolContract({
    type: 'function', function: { name: 'probe', description: 'probe', parameters: {
      type: 'object', properties: {}, required: [], additionalProperties: false,
    } },
  }, OPERATIONAL_RESULT_POLICY_TEMPLATE);
  const preparedCompaction = prepareCompaction(testCompactionPolicy, 'system', [], 80000, 2000);
  const terminal = jest.fn();
  const turn = () => {
    const inputId = randomUUID();
    if (cardId === null) {
      sessions.appendConversationBatch({ projectRoot: root }, buildGlobalAgentIngressRows(
        sessionId, inputId, 'question', { kind: 'unavailable', reason: 'not_recorded' },
      ));
    }
    return actor.turn({
      inputId, sessionId, agentId: sessionId, agentName, systemPrompt: 'system',
      providerConversation: { sourceSessionId: sessionId, messages: [] },
      tools: [contract.providerDefinition], compiledToolContracts: [contract], terminalToolNames: [],
      capabilityRequest: { requiresTools: true }, modelParams: { temperature: 0 },
      routePass: { kind: 'ordinary', candidateChain: [{ provider: 'test', account: null, model: 'test-model' }] },
      preparedCompaction,
      preparedContext: buildPreparedInvocationContext({
        instructionText: 'system', terminalToolNames: [], compiledTools: [contract], stableBlocks: [], preparedCompaction,
      }),
    }, undefined, terminal);
  };
  const block = (index = 0) => {
    const request = complete.mock.calls[index]![0];
    const notice = request.preparedContext.noticeBlock!;
    expect(notice).toMatchObject({
      role: 'user', storage: 'activation_local', audience: 'primary_and_summarizer',
      replacement: { kind: 'retain' }, evidence: { kind: 'none' },
    });
    expect(request.providerConversation.messages[0]).toMatchObject({
      role: 'user', block_identity: 'project-notices', content: notice.content,
    });
    return JSON.parse(notice.content.split('\n\n').at(-1)!);
  };
  return { actor, complete, terminal, fatal, turn, block };
}

it('presents broadcasts independently on first use and loss only to agents on the physical owner', async () => {
  const root = project();
  publishProjectBroadcast(root, 'first\n"quoted"');
  publishWorkDeletionNotices(root, [{
    card_id: 'project', examples: ['tmp/example'], deleted_count: 2, omitted_count: 1, deleted_logical_bytes: 12,
  }]);
  publishProjectBroadcast(root, 'last');
  new CardService(root).create({
    parent: 'project', type: 'goal', title: 'Future', created_by: 'analyst', bootstrap_content: 'Goal',
  });
  sessions.initializeMissingConversation(root, 'agent:oversight:global');
  for (const id of [planner, 'agent:reviewer:project', 'agent:planner:card-a',
    'agent:analyst:global', 'agent:oversight:global'] as const) {
    const f = fixture(root, id);
    await expect(f.turn()).resolves.toMatchObject({ type: 'result' });
    const loss = id.endsWith(':project')
      ? [{ sequence: 2, kind: 'work_deleted', examples: ['tmp/example'], omitted_count: 1 }] : [];
    expect(f.block()).toMatchObject({ rows: [
      { sequence: 1, body: 'first\n"quoted"' }, ...loss, { sequence: 3, body: 'last' },
    ], more: false });
    expect(sessions.readConversation(root, id).physicalRows.some(row => row.content.includes('quoted'))).toBe(false);
    f.actor.suppressContinuation(new Error('end'));
    await f.actor.join();
  }
});

it('waits for ordinary continuations to replace a backlog, inherits without advancing, then starts empty', async () => {
  const root = project();
  for (let i = 1; i <= 9; i++) publishProjectBroadcast(root, `announcement ${i}`);
  const f = fixture(root);
  await f.turn();
  expect(f.complete).toHaveBeenCalledTimes(1);
  expect(publish.mock.invocationCallOrder[0]).toBeLessThan(f.terminal.mock.invocationCallOrder[0]!);
  expect(f.block()).toMatchObject({ rows: Array.from({ length: 8 }, (_, i) => ({ sequence: i + 1 })), more: true });
  for (let i = 1; i <= 2; i++) {
    await f.actor.continueAfterPlainText([{ role: 'user', content: 'repair' }], undefined, f.terminal);
    expect(f.block(i)).toMatchObject({ rows: [{ sequence: 9 }], more: false });
  }
  await f.turn();
  expect(f.complete.mock.calls[3]![0].preparedContext.noticeBlock).toBeNull();
  expect(publish).toHaveBeenCalledTimes(2);
});

it('does not advance on an invalid tool declaration', async () => {
  const root = project();
  publishProjectBroadcast(root, 'pending');
  const f = fixture(root);
  f.complete.mockResolvedValueOnce({
    result: { kind: 'tool_calls', tool_calls: [] }, chatFinishControl: 'tool_stop', provider_exchanges: [],
  });
  await expect(f.turn()).resolves.toMatchObject({ type: 'error' });
  expect(publish).not.toHaveBeenCalled();
  expect(sessions.selectProjectNotices(root, planner)?.data).toContain('pending');
});

const tools: ProviderTurnCompletion = {
  result: { kind: 'tool_calls', tool_calls: ['a', 'b'].map(id => ({
    id, type: 'function', function: { name: 'probe', arguments: '{}' },
  })) },
  chatFinishControl: 'tool_stop', provider_exchanges: [],
};

it.each(['message', 'tools'])('preserves %s on known failure and only repeats until progress survives actor restart', async kind => {
  const root = project();
  publishProjectBroadcast(root, 'pending');
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  const f = fixture(root);
  if (kind === 'tools') f.complete.mockResolvedValueOnce(tools);
  publish.mockImplementationOnce(() => { throw new Error('private cause'); });
  const result = await f.turn();
  expect(warn.mock.calls).toEqual([['Project notice progress was not saved; notices may be presented again.']]);
  expect(publish).toHaveBeenCalledTimes(1);
  expect(result.type).toBe(kind === 'tools' ? 'tool_turn' : 'result');
  if (result.type === 'tool_turn') {
    await f.actor.publishToolWave(result.slots.map(slot => ({
      slot, settlement: executedNoneSettlement(toolSucceeded()),
    })));
    expect(sessions.readConversation(root, planner).sourceRows
      .filter(row => row.kind === 'tool_result').map(row => row.tool_call_id)).toEqual(['a', 'b']);
  } else expect(f.terminal).toHaveBeenCalledTimes(1);
  f.actor.suppressContinuation(new Error('restart'));
  await f.actor.join();
  const restarted = fixture(root);
  await restarted.turn();
  expect(restarted.block()).toEqual(f.block());
  restarted.actor.suppressContinuation(new Error('restart'));
  await restarted.actor.join();
  const next = fixture(root);
  await next.turn();
  expect(next.complete.mock.calls[0]![0].preparedContext.noticeBlock).toBeNull();
  expect(publish).toHaveBeenCalledTimes(2);
});

it.each(['message', 'tools'])('dispatches uncertainty before %s handoff or diagnostic', async kind => {
  const root = project();
  publishProjectBroadcast(root, 'pending');
  const f = fixture(root);
  const warn = jest.spyOn(console, 'warn');
  if (kind === 'tools') f.complete.mockResolvedValueOnce(tools);
  const failure = new PublicationOutcomeUnknownError();
  publish.mockImplementationOnce(() => { throw failure; });
  await expect(f.turn()).rejects.toBe(testApplicationFatalDelivery);
  expect(f.fatal).toHaveBeenCalledWith(failure);
  expect(f.terminal).not.toHaveBeenCalled();
  expect(publish).toHaveBeenCalledTimes(1);
  expect(warn).not.toHaveBeenCalled();
});

it('rejects invalid progress before provider work', async () => {
  const root = project();
  writeFileSync(noticeCursorFile(root, planner), '{}');
  const f = fixture(root);
  await expect(f.turn()).rejects.toThrow('Project notice operation failed.');
  expect(f.complete).not.toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
});
