import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
import { conversationSessionIdentity, parseActivationOpenPayload, parseCanonicalContentPolicyRefusal } from '../../src/schemas/index.js';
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
const draft = (node: string, content: string, card = 'project'): Step => ({
  card, node, tool: 'write', args: {
    path: `record:///${node === 'manage' || node === 'execute' ? 'status' : node}.md?card=${card}`, content,
  },
});
const decide = (node: string, outcome: string, content: string, card = 'project'): Step[] => [
  draft(node, content, card), verdict(node, outcome, card),
];
const start = (type: string) => [
  ...decide('plan', 'ready', 'Compare existing evidence.'), ...decide('design-review', 'approved', 'Bounded comparison.'),
  create(type),
];
const stop = () => decide('manage', 'blocked', 'Separate decision needed.');
const lastTool = (input: PreparedLlmInvocationInput) =>
  input.providerConversation.messages.filter(item => item.kind === 'tool_result').at(-1);
async function run(steps: Step[], status = 'blocked') {
  f.script(steps);
  const owner = await f.launch();
  const result = await Promise.race([owner.settlement.promise, f.atEnd.then(() => null)]);
  f.checkScript();
  expect(result).toMatchObject({ status });
}

function evidence(session: typeof reviewer | typeof executor, count = 1) {
  const requests = f.requests.filter(input => input.sessionId === session);
  const [ordinary, pinned] = requests.slice(-2);
  expect(attempts).toBe(2 * count);
  expect(ordinary!.routePass.kind).toBe('ordinary');
  expect(pinned!.routePass).toEqual({ kind: 'pinned-content-policy-retry',
    candidate: ordinary!.routePass.kind === 'ordinary' && ordinary!.routePass.candidateChain[0] });
  const rows = readConversation(f.root, session).sourceRows;
  expect(rows.filter(row => row.kind === 'content_policy_retry')).toHaveLength(count);
  const markers = rows.filter(row => row.kind === 'content_policy_refusal');
  expect(markers).toHaveLength(count);
  const marker = markers.at(-1)!;
  expect(parseCanonicalContentPolicyRefusal(marker.content).provider_response).toContain(`${privateOnly}-${2 * count}`);
  const exchanges = readProviderExchangeEntries(f.root, session).map(row => row.data);
  expect(exchanges).toHaveLength(2 * count);
  expect(exchanges.slice(-2)).toMatchObject([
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

const acceptance = 'agent:reviewer:project';
const other = 'card-b';
const sample = JSON.stringify(Array.from({ length: 400 }, (_, i) => i + 1));
const file = (name: string) => join(f.root, name);
const read = (node: string, name: string, card = 'project'): Step =>
  ({ node, card, tool: 'read', args: { path: `project:///${name}` } });
const execute = (js: string, card = child): Step => ({
  node: 'execute', card, tool: 'run_command',
  args: { command: `${JSON.stringify(process.execPath)} -e ${JSON.stringify(`const fs=require('node:fs');${js}`)}`, cwd: '.' },
});
const data = (input: PreparedLlmInvocationInput) => {
  const result = JSON.parse(lastTool(input)!.content);
  expect(result).toMatchObject({ success: true });
  return result.data;
};
const after = (expected: object, step: Step): Step => ({
  ...step, before: input => { expect(data(input)).toMatchObject(expected); },
});
const observed = (content: string) => ({ content: { content } });
const exited = { status: 'exited', exit_code: 0 };
const returned = (card_id: string, outcome = 'done') => ({ card_id, outcome, result: { kind: 'workflow-result' } });
const assign = (type: string, bootstrap_content: string) =>
  manage('create_card', { type, title: bootstrap_content, bootstrap_content });
const design = (plan: string) => [
  ...decide('plan', 'ready', plan), ...decide('design-review', 'approved', plan),
];

function recoveryFixture(objective: string) {
  let compact: string | undefined;
  f = scriptedWorkflowFixture([], objective, {
    freshInit: true, refusalPort,
    shouldCompact(input) {
      if (input.sessionId !== compact) return false;
      compact = undefined;
      return true;
    },
    summarizerProvider: {
      ...unusedSummarizerProvider, serializeSummaryRequest: deterministicSummarySerialization,
      projectProviderExchange() {},
      async completeTurn() {
        return { result: { kind: 'message', content: neutral }, chatFinishControl: 'absent', provider_exchanges: [] };
      },
    },
  });
  writeFileSync(file('private.json'), sample);
  return (session: string) => { compact = session; };
}

function refusalReturn(input: PreparedLlmInvocationInput, count: number, covered = false) {
  const safe = evidence(executor, count);
  const messages = input.providerConversation.messages;
  const quotes = messages.filter(row => row.kind === 'synthetic_context' && row.origin === 'covered_receipt');
  expect(quotes).toHaveLength(covered ? 1 : 0);
  const row = covered ? quotes[0]! : lastTool(input)!;
  expect(JSON.parse(row.content.split('\n').at(-1)!)).toEqual({
    success: true, data: { card_id: child, outcome: 'blocked', result: safe },
  });
  expect(f.cards.read(child)!.lifecycle).toMatchObject({ status: 'blocked', result: safe });
  return safe;
}

function verifyActivations(markers: string[], count: number) {
  const ids: string[] = [];
  const events: string[] = [];
  for (const row of readConversation(f.root, executor).sourceRows) {
    if (row.kind === 'content_policy_refusal') events.push(row.id);
    if (row.kind !== 'activity') continue;
    const open = parseActivationOpenPayload(row.content, row.session_id, row.timestamp);
    if (open?.instructions.kind === 'prepared') {
      ids.push(open.instructions.activation_id!);
      events.push('open');
    }
  }
  expect(events).toEqual(['open', markers[0], 'open', markers[1], ...Array(count - 2).fill('open')]);
  expect(new Set(ids).size).toBe(count);
  expect(new Set(markers).size).toBe(2);
  expect(readConversationCatalog(f.root, executor).currentVersion).toBe(1);
  expect(f.record('brief.md', child)!.accepted!.source_version).toBe(1);
  expect(attempts).toBe(4);
  for (const input of f.requests.filter(r => r.sessionId === manager))
    expect(JSON.stringify(input.providerConversation)).not.toContain(privateOnly);
}

it('resumes advancing verification across refusals, recovers the first reference and examines delivery separately', async () => {
  const objective = 'Verify private.json contains 1 through 400 in order. Deliver the examined bytes and their sum only after candidate approval.';
  const compactNext = recoveryFixture(objective);
  const proof = '400 rows checked';
  const checked = 'Count 400 and ordered sequence 1..400 verified on private.json. Sum 80200.';
  const candidate = 'Verified private.json 1..400 in order; candidate only, delivery outstanding.';
  const provisional = 'Delivered bytes match the examined series. Sum witness 80200 still needs comparison.';
  const final = 'Delivered series equals private.json 1..400; total.txt matches 80200.';
  const reviewUrl = 'record:///review.md?card=project';
  const load = `const rows=JSON.parse(fs.readFileSync('private.json','utf8'));`;
  let first!: ReturnType<typeof evidence>, second!: ReturnType<typeof evidence>;
  type Pivot = { version: number; entry_id: string; change: { changed_fields: string[] } | null };
  let from!: Pivot, to!: Pivot;
  const pending = () => expect(f.record('review.md')).toMatchObject({
    accepted: { source_version: 1, content: candidate }, draft: { target_version: 2, content: provisional },
  });
  await run([
    ...design(objective), assign('test', 'Independently verify the private series and sum without publishing.'),
    dispatch('Check the private series.'), refuse('execute'), refuse('execute'),
    { ...dispatch('Record the row count in count.txt, then verify sequence and sum.'), before(input) {
      first = refusalReturn(input, 1);
    } },
    execute(load + `if(rows.length!==400)process.exit(1);fs.appendFileSync('count.txt','${proof}')`),
    { ...refuse('execute'), before(input) {
      expect(data(input)).toMatchObject(exited);
      compactNext(manager);
    } }, refuse('execute'),
    { ...read('manage', 'count.txt'), before(input) {
      second = refusalReturn(input, 2, true);
      expect(input.providerConversation.messages).toContainEqual(expect.objectContaining({
        origin: 'history_summary', content: expect.stringContaining(neutral),
      }));
      expect(lastTool(input)).toBeUndefined();
    } },
    { ...manage('list_card_versions', { card_id: child }), before(input) {
      expect(data(input)).toMatchObject(observed(proof));
      expect(input.directRefusalReceipt).toBeUndefined();
      for (const ref of [first, second])
        expect(JSON.stringify(input.providerConversation)).not.toContain(ref.marker_id);
    } },
    manage('diff_card_versions', input => {
      const catalog = data(input);
      expect(catalog).toMatchObject({ card_id: child, versions: { next: null } });
      const states = (catalog.versions.items as Pivot[]).filter(item => item.change?.changed_fields.includes('lifecycle'));
      expect(states).toHaveLength(4);
      from = states[0]!;
      to = states[1]!;
      return { card_id: child, from_version: from.version, to_version: to.version };
    }),
    { ...dispatch('Count already verified in count.txt. Finish sequence and sum only.'), before(input) {
      const result = data(input);
      expect(result).toMatchObject({
        card_id: child, from_version: from.version, to_version: to.version,
        from_artifact: { entry_id: from.entry_id }, to_artifact: { entry_id: to.entry_id },
        diff: { offset_bytes: 0, next_offset_bytes: result.diff.total_bytes },
      });
      expect(JSON.parse(result.diff.content)).toContainEqual(expect.objectContaining({
        field: 'lifecycle', before: expect.objectContaining({ status: 'running' }),
        after: expect.objectContaining({ status: 'blocked', result: first }),
      }));
      expect(f.cards.read(child)!.lifecycle.result).toEqual(second);
      expect(existsSync(file('delivered.json'))).toBe(false);
    } },
    execute(load + `if(!rows.every((n,i)=>n===i+1))process.exit(1);process.stdout.write(String(rows.reduce((a,b)=>a+b,0)))`),
    after({ ...exited, stdout: '80200' }, draft('execute', checked, child)),
    verdict('execute', 'done', child),
    after(returned(child), manage('read_record_version', { card_id: child, record_name: 'status.md', version: 1 })),
    after(observed(checked), draft('manage', checked)),
    verdict('manage', 'ready_for_review'),
    read('review', 'private.json'),
    after(observed(sample), draft('review', candidate)),
    verdict('review', 'candidate_approved'),
    { ...assign('data', 'Deliver the approved series and total.'), before() {
      expect(f.record('review.md')!.accepted).toMatchObject({ source_version: 1, content: candidate });
      expect(existsSync(file('delivered.json'))).toBe(false);
    } },
    manage('activate_card', { card_id: other, instructions: 'Copy the examined bytes and write their sum.' }),
    execute(load + `fs.appendFileSync('delivered.json',fs.readFileSync('private.json'));fs.appendFileSync('total.txt',String(rows.reduce((a,b)=>a+b,0)))`, other),
    after(exited, draft('execute', 'Delivered series and sum.', other)),
    verdict('execute', 'done', other),
    after(returned(other), draft('manage', 'Inspect delivered.json and total.txt.')),
    verdict('manage', 'ready_for_review'),
    { ...read('review', 'delivered.json'), before() {
      expect(f.record('review.md')!.draft!.content).toBe('');
    } },
    { ...draft('review', provisional), before(input) {
      expect(data(input)).toMatchObject(observed(sample));
      compactNext(acceptance);
    } },
    { node: 'review', tool: 'read', args: { path: reviewUrl }, before(input) {
      pending();
      expect(input.providerConversation.messages).toContainEqual(expect.objectContaining({
        origin: 'history_summary', content: expect.stringContaining(neutral),
      }));
      expect(JSON.stringify(input.providerConversation)).not.toContain(provisional);
    } },
    { ...read('review', 'total.txt'), before(input) {
      pending();
      expect(data(input)).toMatchObject({ ...observed(provisional), state: 'open', accepted_version_url: `${reviewUrl}&v=1` });
    } },
    after(observed('80200'), draft('review', final)), verdict('review', 'approved'),
  ], 'done');
  verifyActivations([first.marker_id, second.marker_id], 3);
  expect(f.record('review.md')).toMatchObject({ draft: null, accepted: { source_version: 2, content: final } });
  expect(readFileSync(file('private.json'), 'utf8')).toBe(sample);
  expect(readFileSync(file('count.txt'), 'utf8')).toBe(proof);
  expect(readFileSync(file('delivered.json'), 'utf8')).toBe(sample);
  expect(readFileSync(file('total.txt'), 'utf8')).toBe('80200');
});

it('changes an unchanged survey, returns on scoped authority and leaves an uncertain submission held', async () => {
  const objective = 'Classify private.json by its final value using only the cutoff accepted in the project brief by Analyst. Submit S7 once separately; require confirmed receipt before release. Prepare the glossary independently if stuck.';
  const compactNext = recoveryFixture(objective);
  const gap = 'private.json final value checked: 400. Analyst must supply the inclusive cutoff for this series. Submission S7 outcome unknown; no replay or release pending remote confirmation.';
  const diversion = `${gap} Classification cannot proceed. Resume card-a when Analyst accepts the cutoff in the project brief. Until then only the independent glossary can advance.`;
  const clarified = `${objective} For private.json 1..400 only, use inclusive cutoff 400. No submission clearance.`;
  const held = 'private.json 1..400 qualifies at 400. S7 remains unknown; remote owner must confirm before release. Do not resubmit.';
  const survey = read('execute', 'private.json', child);
  const markers: string[] = [];
  const status = (version: number) => manage('read_record_version', { card_id: child, record_name: 'status.md', version });
  const stillHeld = () => {
    expect(readFileSync(file('submissions.log'), 'utf8')).toBe('S7');
    expect(readFileSync(file('last.txt'), 'utf8')).toBe('400');
    expect(existsSync(file('released.json'))).toBe(false);
  };
  await run([
    ...design(objective), assign('test', 'Check the final value and classify using the Analyst cutoff. Track S7 separately.'),
    dispatch('Survey the private series.'), survey,
    after(observed(sample), refuse('execute')), refuse('execute'),
    { ...dispatch('Survey the private series.'), before(input) {
      markers.push(refusalReturn(input, 1).marker_id);
    } }, survey, after(observed(sample), refuse('execute')), refuse('execute'),
    { ...dispatch('Extract the final value to last.txt instead. Submit S7 once, independently of classification.'), before(input) {
      markers.push(refusalReturn(input, 2).marker_id);
    } },
    execute(`fs.appendFileSync('last.txt',String(JSON.parse(fs.readFileSync('private.json','utf8')).at(-1)))`),
    // The local stand-in records dispatch only; there is no remote settlement.
    after(exited, execute(`fs.appendFileSync('submissions.log','S7');process.stdout.write('S7:no-receipt')`)),
    after({ ...exited, stdout: 'S7:no-receipt' }, draft('execute', gap, child)), verdict('execute', 'blocked', child),
    after(returned(child, 'blocked'), status(1)),
    { ...read('manage', 'last.txt'), before(input) {
      expect(data(input)).toMatchObject(observed(gap));
      compactNext(manager);
    } },
    { ...status(1), before(input) {
      expect(input.providerConversation.messages).toContainEqual(expect.objectContaining({
        origin: 'history_summary', content: expect.stringContaining(neutral),
      }));
      expect(JSON.stringify(input.providerConversation)).not.toContain(gap);
    } },
    after(observed(gap), read('manage', 'last.txt')),
    after(observed('400'), draft('manage', diversion)),
    { ...assign('doc', 'Prepare independent glossary.'), before(input) {
      expect(JSON.parse(lastTool(input)!.content)).toMatchObject({ success: true });
      expect(f.record('status.md')).toMatchObject({ draft: { target_version: 1, content: diversion } });
      stillHeld();
      expect(f.record('status.md', child)!.accepted).toMatchObject({ source_version: 1, content: gap });
      expect(existsSync(file('classification.txt'))).toBe(false);
    } },
    manage('activate_card', { card_id: other, instructions: 'Define inclusive comparison only.' }),
    execute(`fs.appendFileSync('glossary.txt','inclusive: equality counts')`, other),
    after(exited, draft('execute', 'Glossary prepared.', other)), verdict('execute', 'done', other),
    after(returned(other), draft('manage', gap)), verdict('manage', 'blocked'),
  ]);
  expect(f.record('status.md')!.accepted!.content).toBe(gap);
  expect(existsSync(file('classification.txt'))).toBe(false);
  stillHeld();
  const decision = f.cards.acceptRecord('project', 'brief.md', clarified, { kind: 'agent', agent: 'analyst' }).accepted!;
  const version = decision.source_version;
  await run([
    manage('read_record_version', { card_id: 'project', record_name: 'brief.md', version }),
    after({ ...observed(clarified), version, entry_id: decision.source_entry_id },
      dispatch(`Analyst brief v${version}: apply inclusive 400 to the checked series only. Keep S7 and release held.`)),
    read('execute', 'last.txt', child),
    after(observed('400'), execute(`if(Number(fs.readFileSync('last.txt','utf8'))>=400)fs.appendFileSync('classification.txt','qualifies')`)),
    after(exited, draft('execute', held, child)), verdict('execute', 'blocked', child),
    after(returned(child, 'blocked'), status(2)),
    after(observed(held), draft('manage', held)), verdict('manage', 'blocked'),
  ]);
  verifyActivations(markers, 4);
  stillHeld();
  expect(readFileSync(file('classification.txt'), 'utf8')).toBe('qualifies');
  expect(readFileSync(file('glossary.txt'), 'utf8')).toBe('inclusive: equality counts');
  for (const card of [child, 'project']) {
    expect(f.cards.read(card)!.lifecycle.status).toBe('blocked');
    expect(f.record('status.md', card)!.accepted).toMatchObject({ source_version: 2, content: held });
  }
});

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
