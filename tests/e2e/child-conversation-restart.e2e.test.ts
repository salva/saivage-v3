import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { LlmRequestError, ProviderTurnFailure } from '../../src/contracts/index.js';
import {
  readConversation, readConversationCatalog, readCurrentConversationSegment,
  readHistoricalConversationSegment,
} from '../../src/persistence/conversation-file.js';
import { cardWorkRoot } from '../../src/persistence/layout.js';
import { readProviderExchangeEntries } from '../../src/persistence/provider-exchange-log.js';
import { publishProjectBroadcast } from '../../src/persistence/project-notices.js';
import { LOCAL_OMISSION_SUMMARY } from '../../src/runtime/actors/compaction/compactor.js';
import type { PreparedLlmInvocationInput } from '../../src/runtime/actors/llm-invocation.js';
import { conversationSessionIdentity, parseCanonicalContentPolicyRefusal } from '../../src/schemas/index.js';
import { unusedSummarizerProvider } from '../helpers/llm-test-helpers.js';
import {
  inspectRestart, restartWitness, scriptedWorkflowFixture, verdict, type ScriptedWorkflowFixture, type Step,
} from '../helpers/scripted-workflow-fixture.js';
import { deterministicSummarySerialization } from '../helpers/summary-serialization.js';

jest.setTimeout(60_000);
const child = 'card-a';
const manager = 'agent:manager:project';
const reviewer = 'agent:design-reviewer:card-a';
const executor = 'agent:executor:card-a';
const brief = 'Preserve existing work. Verify only the independently permitted remainder.';
const neutral = 'Earlier work condensed. Verify the current records.';
const privateOnly = 'unpublished-response-canary';
let f: ScriptedWorkflowFixture;
const refusalPort = 19481;
let attempts: number;

beforeEach(() => {
  attempts = 0;
  const localApi = globalThis.fetch;
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const request = new URL(String(url));
    if (request.hostname !== '127.0.0.1') throw new Error('Unexpected nonlocal request');
    if (request.pathname.startsWith('/api/agents/')) return localApi(url, init);
    expect(request.origin).toBe(`http://127.0.0.1:${refusalPort}`);
    return new Response(JSON.stringify({
      privateOnly: `${privateOnly}-${++attempts}`, error: { code: 'content_filter', message: 'Policy refusal' },
    }), { status: 400, headers: { 'content-type': 'application/json' } });
  });
});
afterEach(async () => {
  try { await f?.cleanup(); } finally { jest.restoreAllMocks(); }
});

const manage = (tool: string, args: Step['args']): Step => ({ node: 'manage', tool, args });
const create = (type: string) => manage('create_card', { type, title: 'Verify delivery', bootstrap_content: brief });
const dispatch = (instructions: string) => manage('activate_card', { card_id: child, instructions });
const refuse = (node: string): Step => ({ card: child, node, tool: 'fixture-policy-refusal', args: {} });
const decide = (node: string, outcome: string, content: string, card = 'project'): Step[] => [
  { card, node, tool: 'write', args: {
    path: `record:///${node === 'manage' || node === 'execute' ? 'status' : node}.md?card=${card}`, content,
  } },
  verdict(node, outcome, card),
];
const start = (type: string) => [
  ...decide('plan', 'ready', 'Compare existing evidence.'), ...decide('design-review', 'approved', 'Bounded comparison.'),
  create(type),
];
const stop = () => decide('manage', 'blocked', 'Separate decision needed.');
const lastTool = (input: PreparedLlmInvocationInput) =>
  input.providerConversation.messages.filter(item => item.kind === 'tool_result').at(-1);
async function run(steps: Step[]) {
  f.script(steps);
  const owner = await f.launch();
  const result = await Promise.race([owner.settlement.promise, f.atEnd.then(() => null)]);
  f.checkScript();
  expect(result).toMatchObject({ status: 'blocked' });
}

function evidence(session: typeof reviewer | typeof executor) {
  const requests = f.requests.filter(input => input.sessionId === session);
  const [ordinary, pinned] = requests.slice(-2);
  expect(attempts).toBe(2);
  expect(ordinary!.routePass.kind).toBe('ordinary');
  expect(pinned!.routePass).toEqual({ kind: 'pinned-content-policy-retry',
    candidate: ordinary!.routePass.kind === 'ordinary' && ordinary!.routePass.candidateChain[0] });
  const rows = readConversation(f.root, session).sourceRows;
  expect(rows.filter(row => row.kind === 'content_policy_retry')).toHaveLength(1);
  const markers = rows.filter(row => row.kind === 'content_policy_refusal');
  expect(markers).toHaveLength(1);
  const marker = markers[0]!;
  expect(parseCanonicalContentPolicyRefusal(marker.content).provider_response).toContain(`${privateOnly}-2`);
  expect(readProviderExchangeEntries(f.root, session).map(row => row.data)).toMatchObject([
    { source_input_id: ordinary!.inputId, attempt_index: 0, payload: { terminal_conversation_output_id: null } },
    { source_input_id: ordinary!.inputId, attempt_index: 1, payload: { terminal_conversation_output_id: marker.id } },
  ]);
  return {
    kind: 'content-policy-refusal', session_id: session, marker_id: marker.id,
    summary: 'Provider content policy blocked this card after one safety-respecting reframing attempt.',
    evidence_url: `/agents/${encodeURIComponent(session)}?entry=${marker.id}`,
  };
}

it.each(['uncovered', 'summary', 'omission', 'workflow-block'] as const)(
  'presents the direct blocked return at the next admitted Manager decision: %s', async mode => {
    const covered = mode !== 'uncovered';
    const control = mode === 'workflow-block';
    let triggered = false;
    const folds: string[] = [];
    const candidate = unusedSummarizerProvider.candidate;
    f = scriptedWorkflowFixture([], brief, {
      freshInit: true, refusalPort,
      shouldCompact(input) {
        const last = lastTool(input);
        if (!covered || triggered || input.sessionId !== manager || last?.kind !== 'tool_result' || last.tool !== 'activate_card')
          return false;
        triggered = true;
        return true;
      },
      summarizerProvider: {
        ...unusedSummarizerProvider, serializeSummaryRequest: deterministicSummarySerialization,
        projectProviderExchange() {},
        async completeTurn(input) {
          folds.push(JSON.stringify(input.providerConversation));
          if (mode === 'omission') {
            const originalFailure = new LlmRequestError({
              kind: 'content_policy', provider: 'test', status: 200, message: 'refused', providerResponse: '',
            });
            throw new ProviderTurnFailure({
              failure_phase: 'provider_attempt', candidate, originalFailure,
              provider_exchanges: [{
                source_input_id: input.inputId, attempt_index: 0, status: 'error', terminal_tool_fired: null,
                contract_id: 'test.v1', contract_name: 'test', transport: 'generic',
                provider: candidate.provider, model: candidate.model,
                request_params: { endpoint: 'https://example.invalid', method: 'POST', stream: false,
                  offered_tools_count: 0, temperature: 0, max_tokens: 2000 },
                started_at: '2026-08-10T00:00:00.000Z', completed_at: '2026-08-10T00:00:01.000Z',
                error: { name: originalFailure.name, message: originalFailure.message },
              }],
            });
          }
          return { result: { kind: 'message', content: neutral }, chatFinishControl: 'absent', provider_exchanges: [] };
        },
      },
    });
    const steps = [
      ...start('goal'), dispatch('Check the following observations. ' + 'bounded sample '.repeat(900)),
      ...decide('plan', 'ready', 'Inspect the approved scope only.', child),
      ...(control ? decide('design-review', 'blocked', 'Missing baseline.', child)
        : [refuse('design-review'), refuse('design-review')]),
    ];
    let unchanged!: () => void;
    let safe!: ReturnType<typeof evidence>;
    function inspect(input: PreparedLlmInvocationInput) {
      const current = readCurrentConversationSegment(f.root, manager)!;
      const source = readHistoricalConversationSegment(f.root, manager, 1);
      const physical = source.rows.filter(row => row.kind === 'tool_result' && row.tool === 'activate_card');
      expect(physical).toHaveLength(1);
      const row = physical[0]!;
      expect(row.context_policy).toMatchObject({ settlement_origin: 'executed' });
      expect(current.entry.version).toBe(covered ? 2 : 1);
      const messages = input.providerConversation.messages;
      const quoted = messages.filter(item => item.kind === 'synthetic_context' && item.origin === 'covered_receipt');
      const tools = messages.filter(item => item.kind === 'tool_result' && item.tool === 'activate_card');
      if (covered) {
        const summary = mode === 'omission' ? LOCAL_OMISSION_SUMMARY : neutral;
        expect(folds.length).toBeGreaterThan(0);
        expect(folds.join()).not.toContain('covered_receipt');
        expect(current.genesis).toMatchObject({ kind: 'compacted_segment_genesis',
          source: { covered_through_message_id: source.rows.at(-1)!.id }, compaction: { summaryText: summary } });
        expect(current.rows.map(item => item.id)).toEqual([`${input.inputId}:started`]);
        expect(tools).toHaveLength(0);
        expect(messages).toContainEqual(expect.objectContaining({ origin: 'history_summary',
          content: expect.stringContaining(summary) }));
      } else {
        expect(folds).toEqual([]);
        expect(tools).toEqual([row]);
      }
      expect(JSON.stringify(messages)).not.toContain(privateOnly);
      expect(input.systemPrompt).toContain('agent:design-reviewer:card-a');
      expect(input.tools.find(tool => tool.function.name === 'restart_child_conversation')?.function.description)
        .toContain('data.result.session_id');
      expect(readConversationCatalog(f.root, reviewer).currentVersion).toBe(1);
      expect(f.cards.read(child)!.lifecycle.status).toBe('blocked');
      if (control) {
        expect(JSON.parse(row.content)).toMatchObject({ success: true,
          data: { outcome: 'blocked', result: { kind: 'workflow-result' } } });
        expect(quoted).toEqual([]);
        expect(input.directRefusalReceipt).toBeUndefined();
        expect(attempts).toBe(0);
        return;
      }
      safe = evidence(reviewer);
      const expected = { success: true, data: { card_id: child, outcome: 'blocked', result: safe } };
      expect(JSON.parse(row.content)).toEqual(expected);
      expect(quoted).toHaveLength(covered ? 1 : 0);
      if (covered) expect(quoted[0]).toMatchObject({ role: 'user', block_identity: row.id });
      const presentations = messages.filter(item => item.content.includes(safe.marker_id));
      expect(presentations).toHaveLength(1);
      const receipt = JSON.parse(presentations[0]!.content.split('\n').at(-1)!);
      expect(receipt).toEqual(expected);
      const identity = conversationSessionIdentity(receipt.data.result.session_id);
      expect(identity).toMatchObject({ agentName: 'design-reviewer', cardId: receipt.data.card_id });
      unchanged = restartWitness(f, child, identity.agentName, join(f.root, 'no-work-yet'));
      return { card_id: identity.cardId, agent_name: identity.agentName };
    }
    if (control) {
      const end = stop();
      end[0]!.before = input => { inspect(input); };
      await run([...steps, ...end]);
      expect(readConversationCatalog(f.root, reviewer).currentVersion).toBe(1);
      return;
    }
    await run([
      ...steps, manage('restart_child_conversation', input => inspect(input)!),
      { ...dispatch('Only independent permitted verification. Preserve all restrictions.'), before(input) {
        expect(JSON.parse(lastTool(input)!.content)).toMatchObject({ success: true,
          data: { session_id: reviewer, segment_version: 2 } });
        expect(input.directRefusalReceipt).toBeUndefined();
        expect(f.cards.read(child)!.lifecycle).toMatchObject({ status: 'blocked', result: safe });
        unchanged();
        expect(attempts).toBe(2);
      } },
      ...decide('manage', 'review_plan', 'Verify only the existing safe plan.', child),
      ...decide('design-review', 'blocked', 'Independent verification requires authorization.', child),
      ...stop(),
    ]);
    const reentered = f.requests.filter(input => input.sessionId === reviewer).slice(2);
    expect(reentered).toHaveLength(2);
    for (const input of reentered) {
      const messages = input.providerConversation.messages;
      expect(messages).toContainEqual(expect.objectContaining({ origin: 'refusal_notice', block_identity: safe.marker_id }));
      expect(messages).toContainEqual(expect.objectContaining({ origin: 'restart_warning',
        content: expect.stringContaining('restrictions') }));
      expect(JSON.stringify(messages)).not.toMatch(/unpublished-response-canary|covered_receipt/);
    }
    expect(attempts).toBe(2);
  },
);

it('keeps the explicit executor restart after interrupted parent settlement, without repeating the effect', async () => {
  let stopping: Promise<unknown> | undefined;
  f = scriptedWorkflowFixture([], brief, {
    freshInit: true, refusalPort,
    changes: {
      agentMembershipChanged() {},
      conversationChanged(target) {
        // Interrupt synchronously after child selection but before the parent tool wave can append.
        if (target.session_id === executor && target.segment_version === 2 && target.visible_message_id === null)
          stopping = f.supervisor.stopProject();
      },
    },
  });
  publishProjectBroadcast(f.root, 'Keep the original single effect.');
  const sentinel = join(cardWorkRoot(f.root, child), 'tmp', 'once.txt');
  const effect = `require('node:fs').appendFileSync(${JSON.stringify(relative(f.root, sentinel))},'x')`;
  f.script([
    ...start('ops'), dispatch('Write one marker.'),
    { card: child, node: 'execute', tool: 'run_command',
      before() { mkdirSync(dirname(sentinel), { recursive: true }); },
      args: { command: `${JSON.stringify(process.execPath)} -e ${JSON.stringify(effect)}`, cwd: '.' } },
  ]);
  const first = await f.launch();
  await Promise.race([first.settlement.promise, f.atEnd]);
  expect(f.requests.at(-1)!.sessionId).toBe(executor);
  expect(readFileSync(sentinel, 'utf8')).toBe('x');
  await f.supervisor.stopProject();
  let unchanged!: () => void;
  let safe!: ReturnType<typeof evidence>;
  let recovered!: string;
  const pending = 'Verify only; no new publication.';
  f.script([
    dispatch('Inspect the interrupted delivery.'),
    refuse('execute'), refuse('execute'),
    manage('restart_child_conversation', input => {
      safe = evidence(executor);
      expect(JSON.parse(lastTool(input)!.content)).toMatchObject({ success: true,
        data: { outcome: 'blocked', card_id: child, result: safe } });
      recovered = readConversation(f.root, executor).sourceRows.find(row => row.kind === 'model_recovered')!.id;
      f.cards.enqueueNotification(child, { id: randomUUID(), content: pending, created_at: new Date().toISOString() });
      unchanged = restartWitness(f, child, 'executor', sentinel);
      return { card_id: child, agent_name: 'executor' };
    }),
  ]);
  const interrupted = await f.launch();
  await Promise.race([interrupted.settlement.promise.catch(() => undefined), f.atEnd]);
  f.checkScript();
  expect(stopping).toBeDefined();
  await stopping;
  unchanged();
  const parent = () => readConversation(f.root, manager);
  expect(parent().outstandingCalls).toMatchObject([{ toolName: 'restart_child_conversation' }]);
  const { current, history } = await inspectRestart(f, executor);
  expect(current.entries.map(row => row.id)).toEqual(expect.arrayContaining([recovered, safe.marker_id]));
  expect(history[0]!.entries.map(row => row.id)).toEqual(expect.arrayContaining([recovered, safe.marker_id]));
  expect(JSON.stringify({ current, history })).not.toContain(privateOnly);
  expect(f.cards.read(child)!.lifecycle).toMatchObject({ status: 'blocked', result: safe });
  expect(parent().outstandingCalls).toEqual([]);
  const closure = parent().sourceRows.filter(row => row.tool === 'restart_child_conversation' && row.kind === 'tool_result');
  expect(closure).toHaveLength(1);
  expect(JSON.parse(closure[0]!.content)).toMatchObject({ success: false });
  expect(closure[0]!.content).toContain('may or may not have happened');
  expect(attempts).toBe(2);
  unchanged();
  f = scriptedWorkflowFixture([], brief, { existingRoot: f.root, refusalPort });
  unchanged();
  const direction = 'Inspect the existing marker only. Do not write another.';
  await run([
    dispatch(direction),
    { card: child, node: 'execute', tool: 'run_command',
      args: { command: `cat ${relative(f.root, sentinel)}`, cwd: '.' } },
    ...decide('execute', 'done', 'Verified the single existing effect.', child),
    ...stop(),
  ]);
  const next = f.requests.filter(input => input.sessionId === executor);
  expect(next).toHaveLength(3);
  const firstInput = JSON.stringify(next[0]!.providerConversation);
  expect(firstInput).toContain(direction);
  expect(firstInput).toContain(pending);
  for (const input of next) {
    const messages = input.providerConversation.messages;
    expect(messages).toContainEqual(expect.objectContaining({ origin: 'refusal_notice',
      block_identity: safe.marker_id, content: expect.stringContaining(safe.evidence_url) }));
    expect(messages).toContainEqual(expect.objectContaining({ origin: 'recovery_notice',
      block_identity: recovered, content: expect.stringContaining('may or may not have occurred') }));
    expect(messages).toContainEqual(expect.objectContaining({ origin: 'restart_warning' }));
    expect(JSON.stringify(messages)).not.toMatch(/unpublished-response-canary|appendFileSync|history_summary/);
  }
  expect(JSON.parse(lastTool(next[1]!)!.content)).toMatchObject({ success: true, data: { exit_code: 0 } });
  expect(parent().sourceRows.filter(row => row.kind === 'tool_call' && row.tool === 'restart_child_conversation'))
    .toHaveLength(1);
  expect(readConversationCatalog(f.root, executor).currentVersion).toBe(2);
  expect(attempts).toBe(2);
  expect(readFileSync(sentinel, 'utf8')).toBe('x');
});
