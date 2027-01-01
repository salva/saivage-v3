import { setTimeout as delay } from 'node:timers/promises';
import { sha256Hex } from '../../src/schemas/index.js';
import { workflowResult } from '../helpers/workflow-result.js';
import { afterEach, expect, it, jest } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { appendConversationBatch, readConversation } from '../../src/persistence/conversation-file.js';
import { publishProjectBroadcast } from '../../src/persistence/project-notices.js';
import { cardProcessOutputRoot, cardWorkRoot, noticeCursorFile } from '../../src/persistence/layout.js';
import { fixtureGit } from '../helpers/public-native-project.js';
import { quoteBashWord } from '../helpers/bash-word.js';
import { closeServer, createServer, listen } from '../helpers/production-composition-e2e.js';
import { appendActivationMarker, buildUserContextMessage } from '../../src/runtime/actors/conversation-session.js';
import type { PreparedLlmInvocationInput } from '../../src/runtime/actors/llm-invocation.js';
import { testNotificationAuthority } from '../helpers/capability-grants.js';
import { unusedSummarizerProvider } from '../helpers/llm-test-helpers.js';
import { notificationTextFor, pendingNotificationFailure } from '../helpers/notification-presentation.js';
import { decodeTransition, isTransitionRow } from '../helpers/transition-presentation.js';
import { deterministicSummarySerialization } from '../helpers/summary-serialization.js';
import {
  inspectRestart, restartWitness, scriptedWorkflowFixture, selectedNode, verdict, type ScriptedWorkflowFixture, type Step,
} from '../helpers/scripted-workflow-fixture.js';

jest.setTimeout(60000);
let f: ScriptedWorkflowFixture;
afterEach(async () => { await f.cleanup(); });

const roles = {
  plan: 'planner', 'design-review': 'design-reviewer', manage: 'manager',
  review: 'reviewer', execute: 'executor',
} as const;
type Node = keyof typeof roles;
const call = (node: Node, tool: string, args: object, card = 'project'): Step =>
  ({ node, tool, args, card });
const write = (node: Node, content: string, card = 'project') =>
  call(node, 'write', {
    path: `record:///${node === 'manage' || node === 'execute' ? 'status' : node}.md?card=${card}`,
    content,
  }, card);
const decide = (node: Node, outcome: string, content: string, card = 'project') =>
  [write(node, content, card), verdict(node, outcome, card)];
const design = (text: string, card = 'project') => [
  ...decide('plan', 'ready', `Proposal: ${text}`, card),
  ...decide('design-review', 'approved', `Design verdict: verified ${text}`, card),
];
const ready = (fact: string, card = 'project') => decide('manage', 'ready_for_review', fact, card);
const approve = (fact: string, card = 'project') => decide('review', 'approved', fact, card);
const create = (type: string, brief: string, card = 'project') =>
  call('manage', 'create_card', { type, title: `Deliver ${type}`, bootstrap_content: brief }, card);
const dispatch = (id: string, instructions: string, card = 'project') =>
  call('manage', 'activate_card', { card_id: id, instructions }, card);
const reopen = (id: string) => call('manage', 'reopen_card', { card_id: id });
const read = (node: Node, name: string, card = 'project') =>
  call(node, 'read', { path: `project:///${name}` }, card);
const readVersion = (node: Node, record_name: string, version: number, card = 'project') =>
  call(node, 'read_record_version', { card_id: card, record_name, version }, card);
const command = (card: string, js: string) => call('execute', 'run_command', {
  command: `${JSON.stringify(process.execPath)} -e ${JSON.stringify(js)}`, cwd: '.',
}, card);
const text = (input: PreparedLlmInvocationInput) =>
  input.providerConversation.messages.map(row => row.content).join('\n');
function newRows(input: PreparedLlmInvocationInput) {
  const previous = f.requests.slice(0, f.requests.indexOf(input)).reverse().find(r => r.sessionId === input.sessionId);
  const seen = new Set(previous?.providerConversation.messages.flatMap(row =>
    row.kind === 'synthetic_context' ? [] : [row.id]));
  return input.providerConversation.messages.filter(row => row.kind !== 'synthetic_context' && !seen.has(row.id));
}
function handoff(input: PreparedLlmInvocationInput, node: Node, outcome: string, version: number) {
  const { card } = selectedNode(input);
  const record = node === 'manage' ? 'status' : node;
  const rows = newRows(input);
  expect(rows.filter(isTransitionRow).map(row => decodeTransition(row.content))).toEqual([{
    node, outcome, urls: [`record:///${record}.md?card=${card}&v=${version}`],
    summary: `${card}/${node}: ${outcome}`,
  }]);
  return rows.map(row => row.content).join('\n');
}
const receipt = (input: PreparedLlmInvocationInput) => {
  const row = input.providerConversation.messages.filter(message => message.role === 'tool').at(-1);
  if (!row) throw new Error('Missing tool receipt');
  return JSON.parse(row.content);
};
const observed = (content: string) => ({ success: true, data: { content: { content } } });
const exited = { success: true, data: { status: 'exited', exit_code: 0 } };
const returned = (card_id: string, outcome = 'done') => ({
  success: true, data: { card_id, outcome, result: { kind: 'workflow-result' } },
});
const notify = (card: string, content: string, urgency: 'normal' | 'urgent' = 'normal') =>
  f.supervisor.submitNotification(testNotificationAuthority(), card, {
    id: randomUUID(), content, created_at: new Date().toISOString(),
  }, urgency);

async function run(steps: Step[], status = 'done') {
  const start = f.requests.length;
  f.script(steps);
  const owner = await f.launch();
  const result = await Promise.race([
    owner.settlement.promise,
    f.atEnd.then(() => { throw new Error(`Unexpected request: ${JSON.stringify(selectedNode(f.requests.at(-1)!))}`); }),
  ]);
  expect(result).toMatchObject(status === 'done' ? {
    status, result: { node_id: 'review', executor: { agent: 'reviewer' }, outcome: 'approved',
      records: [{ name: 'review.md' }] },
  } : { status });
  const requests = f.requests.slice(start);
  expect(requests).toHaveLength(steps.length);
  for (const [i, request] of requests.entries()) {
    const { card = 'project', node } = steps[i]!;
    const role = roles[node as Node];
    expect(selectedNode(request)).toEqual({ card, node });
    expect(request.sessionId).toBe(`agent:${role}:${card}`);
    expect(request.agentName).toBe(role);
    expect(request.preparedCompaction.triggerMessageThreshold).toBeGreaterThan(0);
    const tools = request.tools.map(tool => tool.function.name);
    for (const control of ['create_card', 'activate_card', 'edit_card', 'reopen_card', 'restart_child_conversation', 'cancel_card'])
      expect(tools.includes(control)).toBe(role === 'manager');
    expect(tools.includes('run_command')).toBe(role === 'executor');
    if (role === 'reviewer' || role === 'design-reviewer') expect(tools).toContain('view_image');
  }
  return requests;
}

it('restarts only the named non-entry reviewer of a completed goal across actual stopped startup', async () => {
  const goal = 'card-a', leaf = 'card-a-a', session = 'agent:design-reviewer:card-a';
  const provider = createServer((_req, res) => res.writeHead(500).end());
  const traffic = jest.fn();
  provider.on('request', traffic);
  const refusalPort = await listen(provider);
  let stale = true;
  const summaries: string[] = [];
  const options = {
    refusalPort,
    shouldCompact: (input: PreparedLlmInvocationInput) => input.sessionId === session &&
      text(input).includes(stale ? 'OLD-DETAIL-' : 'NEW-DETAIL-'),
    summarizerProvider: {
      ...unusedSummarizerProvider, serializeSummaryRequest: deterministicSummarySerialization,
      completeTurn: async (input: Parameters<typeof deterministicSummarySerialization>[0]) => {
        summaries.push(JSON.stringify(input.providerConversation));
        return { result: { kind: 'message' as const, content: stale ? 'OLD-SUMMARY' : 'NEW-SUMMARY' },
          chatFinishControl: 'absent' as const, provider_exchanges: [] as [] };
      },
    },
  };
  const brief = 'Verify the current delivery; preserve the single artifact.';
  try {
    f = scriptedWorkflowFixture([], brief, { ...options, freshInit: true });
    publishProjectBroadcast(f.root, 'Keep the original artifact intact.');
    for (const node of ['plan', 'manage', 'review', 'design-review'])
      writeFileSync(join(f.root, `${node}.txt`), `history-only-${node}-canary`);
    for (const key of ['OLD', 'NEW'])
      writeFileSync(join(f.root, `${key}.txt`), `${key}-DETAIL-` + 'measurement '.repeat(700));
    const work = join(cardWorkRoot(f.root, leaf), 'tmp', 'artifact.txt');
    let unchanged!: () => void;
    const restart = call('manage', 'restart_child_conversation', { card_id: goal, agent_name: 'design-reviewer' });
    await run([
      ...design(brief), create('goal', brief), dispatch(goal, 'Original coordination.'),
      read('plan', 'plan.txt', goal), ...decide('plan', 'ready', 'Compare the bounded artifact.', goal),
      read('design-review', 'OLD.txt', goal), read('design-review', 'design-review.txt', goal),
      ...decide('design-review', 'approved', 'Original checks agreed.', goal),
      read('manage', 'manage.txt', goal), create('doc', 'Produce the artifact.', goal),
      dispatch(leaf, 'Publish once.', goal),
      ...decide('execute', 'done', 'Artifact available.', leaf),
      ...ready('Original delivery.', goal), read('review', 'review.txt', goal),
      ...approve('Original verification.', goal),
      { ...restart, before: input => {
        expect(receipt(input)).toMatchObject(returned(goal));
        mkdirSync(join(work, '..'), { recursive: true });
        writeFileSync(work, 'unchanged artifact');
        expect(existsSync(noticeCursorFile(f.root, session))).toBe(true);
        unchanged = restartWitness(f, goal, 'design-reviewer', work);
      } },
      { ...write('manage', 'Await separate authorization.'), before: input => {
        expect(receipt(input)).toMatchObject({ success: true, data: { session_id: session,
          previous_segment_version: 2, segment_version: 3 } });
        expect(f.cards.read(goal)!.lifecycle.status).toBe('done');
        unchanged();
      } },
      verdict('manage', 'blocked'),
    ], 'blocked');
    const { current, history } = await inspectRestart(f, session);
    expect(current.entries).toEqual([]);
    expect(JSON.stringify(history[0])).toContain('OLD-DETAIL-');
    expect(JSON.stringify(history[1])).toContain('OLD-SUMMARY');
    expect(JSON.stringify(history[1])).toContain('history-only-design-review-canary');
    expect(traffic).not.toHaveBeenCalled();
    unchanged();
    stale = false;
    const oldFolds = summaries.length;
    expect(oldFolds).toBeGreaterThan(0);
    f = scriptedWorkflowFixture([], brief, { ...options, existingRoot: f.root });
    unchanged();
    const next = await run([
      reopen(goal), dispatch(goal, 'Independently verify; preserve the single artifact.'),
      ...decide('manage', 'replan', 'Recheck the current artifact independently.', goal),
      ...decide('plan', 'ready', 'CURRENT-PLAN: verify without republishing.', goal),
      read('design-review', 'NEW.txt', goal),
      ...decide('design-review', 'approved', 'Second independent assessment.', goal),
      ...ready('Verified the preserved artifact.', goal), ...approve('No second publication.', goal),
      ...ready('Child reassessed.'), ...approve('Delivery checked.'),
    ]);
    expect(receipt(next[1]!)).toMatchObject({ success: true });
    expect(text(next[2]!)).toContain('Independently verify');
    for (const node of ['plan', 'manage', 'review'] as const)
      expect(text(next.find(input => input.sessionId === `agent:${roles[node]}:${goal}`)!))
        .toContain(`history-only-${node}-canary`);
    const refreshed = next.filter(input => input.sessionId === session);
    expect(text(refreshed[0]!)).toContain('CURRENT-PLAN');
    expect(text(refreshed[1]!)).toContain('NEW-SUMMARY');
    expect(summaries.length).toBeGreaterThan(oldFolds);
    const staleContent = /OLD-DETAIL-|OLD-SUMMARY|history-only-design-review-canary/;
    expect(summaries.slice(oldFolds).join()).not.toMatch(staleContent);
    for (const input of refreshed) {
      expect(text(input)).not.toMatch(staleContent);
      expect(input.providerConversation.messages).toContainEqual(expect.objectContaining({ origin: 'restart_warning' }));
    }
    expect(readFileSync(work, 'utf8')).toBe('unchanged artifact');
    expect(traffic).not.toHaveBeenCalled();
  } finally {
    await closeServer(provider);
  }
});

it('runs installed Lean through two design challenges, all seven leaf owners and both independent acceptances', async () => {
  const brief = 'Publish the measured sample, its conversion, verification and operating notes.';
  f = scriptedWorkflowFixture([], brief, { freshInit: true });
  const goal = 'card-a';
  const assets = [
    ['research', 'source.md', 'Sample A: 2 metres; single observation only.'],
    ['architecture', 'units.md', 'Use whole centimetres at the interface.'],
    ['data', 'sample.json', '{"metres":2}'],
    ['code', 'convert.cjs', 'module.exports = m => m * 100;'],
    ['test', 'check.cjs', "require('node:assert/strict').equal(require('./convert.cjs')(require('./sample.json').metres),200);"],
    ['doc', 'usage.md', 'Run node check.cjs to verify two metres converts to 200 cm.'],
    ['ops', 'runbook.md', 'A zero exit verifies the fixture only.'],
  ] as const;
  const challenge = (card: string) => [
    ...decide('plan', 'ready', 'Prepare sample output without naming its units.', card),
    ...decide('design-review', 'revise', 'Unit omission makes the result ambiguous.', card),
    ...decide('manage', 'replan', 'Specify output units and conversion before delivery.', card),
    ...design('Centimetre conversion with explicit input, sample check and usage.', card),
  ];
  const steps = [
    ...challenge('project'),
    create('goal', brief), dispatch(goal, 'Coordinate the bounded conversion package.'),
    ...challenge(goal),
  ];
  const checks = new Map<number, object>();
  for (const [i, [type, name, content]] of assets.entries()) {
    const card = `${goal}-${String.fromCharCode(97 + i)}`;
    steps.push(create(type, `Publish ${name} for the conversion package.`, goal));
    checks.set(steps.length, { success: true });
    if (type === 'doc') {
      steps.push(call('manage', 'write', {
        path: `record:///brief.md?card=${card}`, content: 'Publish usage.md with the exact verification command.',
      }, goal));
      checks.set(steps.length, { success: true });
    }
    steps.push(dispatch(card, `Complete ${name} against the sample.`, goal),
      call('execute', 'write', { path: `project:///${name}`, content }, card));
    checks.set(steps.length, { success: true });
    if (type === 'test' || type === 'ops') {
      steps.push(command(card, "require('./check.cjs')"));
      checks.set(steps.length, exited);
    }
    steps.push(...decide('execute', 'done', `Published ${name} for the measured sample.`, card));
    checks.set(steps.length, returned(card));
  }
  for (const card of [goal, 'project']) {
    steps.push(...ready(`Internal delivery detail for ${card}: sample check exited zero.`, card),
      readVersion('review', 'status.md', 2, card));
    checks.set(steps.length, observed(`Internal delivery detail for ${card}: sample check exited zero.`));
    if (card === 'project') {
      steps.push(call('review', 'read', { path: `record:///${goal}` }));
      checks.set(steps.length, { success: true });
      steps.push(call('review', 'read', { path: `record:///status.md?card=${goal}&v=2` }));
      checks.set(steps.length, observed(`Internal delivery detail for ${goal}: sample check exited zero.`));
    }
    for (const [, name, content] of assets) {
      steps.push(read('review', name, card));
      checks.set(steps.length, observed(content));
    }
    steps.push(...approve('Compared conversion, sample and example: 200 cm and verification agree.', card));
    if (card === goal) checks.set(steps.length, returned(goal));
  }
  const requests = await run(steps);
  for (const [index, expected] of checks) expect(receipt(requests[index]!)).toMatchObject(expected);
  for (const card of [goal, 'project']) {
    const own = requests.filter(r => selectedNode(r).card === card);
    const first = text(own.find(r => r.agentName === 'reviewer')!);
    expect(first).toContain(brief);
    expect(first).toContain(`record:///status.md?card=${card}&v=2`);
    expect(first).toContain('Reference only.');
    expect(first).not.toMatch(/Internal delivery detail|Design verdict:|Proposal:|Unit omission/);
    expect(handoff(own[4]!, 'design-review', 'revise', 1)).toContain('Unit omission');
    const revision = handoff(own[6]!, 'manage', 'replan', 1);
    expect(revision).toContain('Specify output units');
    expect(revision).toContain('Unit omission');
    expect(handoff(own[10]!, 'design-review', 'approved', 2)).toContain('Design verdict:');
    for (const [name, agent] of [['plan', 'planner'], ['design-review', 'design-reviewer'],
      ['status', 'manager'], ['review', 'reviewer']] as const) {
      expect(f.record(`${name}.md`, card)!.accepted).toMatchObject({
        source_version: agent === 'reviewer' ? 1 : 2,
        author: { kind: 'card-agent', card_id: card, agent },
      });
    }
    expect(f.record('status.md', card)!.accepted!.content).toBe(`Internal delivery detail for ${card}: sample check exited zero.`);
  }
  for (const [i, [, name, content]] of assets.entries()) {
    const card = f.cards.read(goal)!.active_child_order[i]!;
    expect(readFileSync(join(f.root, name), 'utf8')).toBe(content);
    expect(f.cards.read(card)!.lifecycle).toMatchObject({ status: 'done', result: {
      node_id: 'execute', records: [{ name: 'status.md', version: 1 }],
    } });
    const turns = requests.filter(r => selectedNode(r).card === card);
    expect(text(turns[0]!)).toContain(`Complete ${name} against the sample.`);
    expect(turns.every(r => selectedNode(r).node === 'execute')).toBe(true);
    if (name === 'usage.md') {
      expect(text(turns[0]!)).toContain('exact verification command');
      expect(f.record('brief.md', card)!.accepted).toMatchObject({
        author: { kind: 'card-agent', agent: 'manager', card_id: goal },
      });
    }
  }
});

it('delivers normal direction between the late rejection and replanning on project and goal', async () => {
  const goal = 'card-a', leaf = 'card-a-a';
  const brief = 'Supply a centimetre sample and a compatible client fixture.';
  f = scriptedWorkflowFixture([], brief);
  const rounds = (card: string, type: string, child: string): Step[] => {
    const notice = `${card}: preserve the numeric client and stage its check after conversion.`;
    const blocker = 'Late client parses a number; a labelled string will fail.';
    const correction = `${notice} Split: emit numeric cm first; retain client integration and verification next.`;
    const plan = 'Convert to numeric cm; then verify the client parses 200 for two metres.';
    const approval = 'Approved plan v3: numeric output satisfies the client; verify both stages.';
    return [
      ...decide('plan', 'ready', 'Convert without specifying units.', card),
      ...decide('design-review', 'revise', 'Units are ambiguous.', card),
      ...decide('manage', 'replan', 'Define centimetres.', card),
      ...decide('plan', 'ready', 'Emit a string labelled cm.', card),
      write('design-review', blocker, card),
      { ...verdict('design-review', 'revise', card), before: async () => {
        await expect(notify(card, notice)).resolves.toMatchObject({ queued: true });
        expect(f.cards.read(card)!.pending_notifications).toHaveLength(1);
      } },
      { ...write('manage', correction, card), before: input => {
        const current = handoff(input, 'design-review', 'revise', 2);
        expect(current).toContain(blocker);
        expect(current).toContain(notificationTextFor(notice));
        expect(f.cards.read(card)!.active_child_order).toEqual([]);
      } },
      verdict('manage', 'replan', card),
      { ...write('plan', plan, card), before: input => {
        const current = handoff(input, 'manage', 'replan', 2);
        expect(current).toContain(correction);
        expect(current).toContain(blocker);
        expect(f.cards.read(card)!.pending_notifications).toEqual([]);
        expect(f.record('status.md', card)!.accepted).toMatchObject({ source_version: 2, content: correction });
      } },
      verdict('plan', 'ready', card),
      { ...write('design-review', approval, card), before: input => {
        expect(handoff(input, 'plan', 'ready', 3)).toContain(plan);
      } },
      verdict('design-review', 'approved', card),
      { ...create(type, brief, card), before: input => {
        expect(handoff(input, 'design-review', 'approved', 3)).toContain(approval);
        expect(f.record('plan.md', card)!.accepted).toMatchObject({ source_version: 3, content: plan });
        expect(f.record('design-review.md', card)!.accepted).toMatchObject({ source_version: 3, content: approval });
        expect(f.cards.read(card)!.active_child_order).toEqual([]);
      } },
      { ...dispatch(child, 'Complete both stages.', card), before: input => {
        expect(receipt(input)).toMatchObject({ success: true });
        expect(f.cards.read(card)!.active_child_order).toEqual([child]);
      } },
    ];
  };
  const requests = await run([
    ...rounds('project', 'goal', goal), ...rounds(goal, 'test', leaf),
    command(leaf, "const cm=2*100;require('node:assert/strict').equal(JSON.parse(JSON.stringify(cm)),200)"),
    ...decide('execute', 'done', 'Numeric sample and client round trip checked.', leaf),
    ...ready('Client fixture passed.', goal), ...approve('Both stages covered.', goal),
    ...ready('Goal verified numeric client.'), ...approve('Client and sample agree.'),
  ]);
  expect(receipt(requests.filter(r => r.agentName === 'executor')[1]!)).toMatchObject(exited);
});

it('carries fixed-rule callers through redesign and recovers omitted proof from paged accepted evidence', async () => {
  const goal = 'card-a', leaf = 'card-a-a';
  const rule = 'Convert metres to numeric cm by multiplying by 100.';
  f = scriptedWorkflowFixture([], `${rule} Deliver and check both client conversions.`);
  const first = 'Loader: 2 m -> 200 cm.';
  const second = 'Runner: 3 m -> 300 cm.';
  const checks = `${first} ${second}`;
  const source = `record:///design-review.md?card=${goal}&v=3`;
  const obligation = 'Runner proof must include the observed conversion in proof.json.';
  const assignment = `${rule} ${checks} Publish clients.cjs and both observed values in proof.json.`;
  const finalPlan = `${rule} ${checks} Publish clients.cjs; reject nonfinite inputs.`;
  const padding = 'Comparison of measured inputs (m → cm). '.repeat(420);
  const assessment = `Approved plan v3. ${checks} ${padding}${obligation}${padding}End of assessment.`;
  expect(Buffer.byteLength(assessment)).toBeGreaterThan(32768);
  const leafBrief = `${source} ${assignment} ${obligation}`;
  const missing = 'Runner evidence absent from proof.json; return to the same test owner.';
  const partial = { loader: 200 };
  const complete = { ...partial, runner: 300 };
  const clients = `const cm=m=>{if(!Number.isFinite(m))throw Error('invalid');return m*100};
exports.loader=m=>cm(m);exports.runner=m=>cm(m);`;
  const verify = (both: boolean) => command(leaf,
    `const c=require('./clients.cjs'), assert=require('node:assert/strict');` +
    `const values={loader:c.loader(2)${both ? ',runner:c.runner(3)' : ''}};` +
    `assert.equal(values.loader,200);assert.throws(()=>c.loader(Infinity));` +
    (both ? `assert.equal(values.runner,300);assert.throws(()=>c.runner(NaN));` : '') +
    `const proof=JSON.stringify(values);require('node:fs').writeFileSync('proof.json',proof);process.stdout.write(proof)`);

  // Three bounded responses for this fixture. Only the receipt supplies the next byte offset.
  function recover(node: 'manage' | 'review', next: Step): Step[] {
    let body = '';
    const consume = (input: PreparedLlmInvocationInput) => {
      const result = receipt(input);
      expect(result).toMatchObject({ success: true, data: {
        version_url: source, version: 3, entry_id: f.record('design-review.md', goal)!.accepted!.source_entry_id,
        total_bytes: Buffer.byteLength(assessment), content: { offset_bytes: Buffer.byteLength(body) },
      } });
      const { content, total_bytes } = result.data;
      body += content.content;
      expect(content.next_offset_bytes).toBe(Buffer.byteLength(body));
      return { offset: content.next_offset_bytes, total: total_bytes };
    };
    const page = (firstPage: boolean): Step => ({
      ...readVersion(node, 'design-review.md', 3, goal),
      args: (input: PreparedLlmInvocationInput) => {
        const { offset, total } = firstPage ? { offset: 0, total: Buffer.byteLength(assessment) } : consume(input);
        expect(offset).toBeLessThan(total);
        return { card_id: goal, record_name: 'design-review.md', version: 3, byte_offset: offset, response_bytes: 14000 };
      },
    });
    return [page(true), page(false), page(false), { ...next, before: input => {
      const { offset, total } = consume(input);
      expect(offset).toBe(total);
      expect(body).toBe(assessment);
      expect(body).toContain(obligation);
    } }];
  }
  const checksByRequest = new Map<number, object>();
  const steps: Step[] = [
    ...decide('plan', 'ready', `${rule} Replace the existing client module.`),
    ...decide('design-review', 'revise', `No overwrite authority. Additional caller check: ${first}`),
    ...decide('manage', 'replan', `Deliver separately without replacing existing code. Retain ${first}`),
    ...decide('plan', 'ready', `${rule} Deliver a separate module with checks for all clients, including ${first}`),
    ...decide('design-review', 'approved', `Separate delivery resolves overwrite risk. Include the runner too. ${checks}`),
    create('goal', `record:///design-review.md?card=project&v=2 ${assignment}`),
    dispatch(goal, 'Coordinate the conversion checks.'),
    ...decide('plan', 'ready', `${rule} Output destination unspecified.`, goal),
    ...decide('design-review', 'revise', `Destination undecided. Required delivery checks: ${checks}`, goal),
    ...decide('manage', 'replan', `Choose the module destination. Retain ${checks}`, goal),
    ...decide('plan', 'ready', `${rule} Publish clients.cjs. ${checks}`, goal),
    ...decide('design-review', 'revise', `Nonfinite input behavior undecided. Required delivery checks: ${checks}`, goal),
    ...decide('manage', 'replan', `Define nonfinite failure behavior. Retain ${checks}`, goal),
    ...decide('plan', 'ready', finalPlan, goal),
    ...decide('design-review', 'approved', assessment, goal),
    ...recover('manage', create('test', leafBrief, goal)),
    dispatch(leaf, 'Implement and check the assigned conversions.', goal),
    call('execute', 'write', { path: 'project:///clients.cjs', content: clients }, leaf),
    verify(false), statusFromCommand(leaf, partial), verdict('execute', 'done', leaf),
  ];
  function observe(step: Step, expected: object) {
    steps.push(step);
    checksByRequest.set(steps.length, expected);
  }
  const leafStatus = (node: Node, version: number) =>
    call(node, 'read_record_version', { card_id: leaf, record_name: 'status.md', version }, goal);
  const incomplete = 'Loader checked at 200 cm.';
  const integrated = `${source} ${checks} Combined proof.json: ${JSON.stringify(complete)}`;
  const firstReview = steps.length + 4;
  for (const [version, values, status] of [[1, partial, incomplete], [2, complete, integrated]] as const) {
    checksByRequest.set(steps.length, returned(leaf));
    observe(leafStatus('manage', version), observed(JSON.stringify(values)));
    observe(read('manage', 'proof.json', goal), observed(JSON.stringify(values)));
    steps.push(...ready(status, goal));
    observe(readVersion('review', 'status.md', version + 2, goal), observed(status));
    observe(readVersion('review', 'plan.md', 3, goal), observed(finalPlan));
    steps.push(...recover('review', leafStatus('review', version)));
    checksByRequest.set(steps.length, observed(JSON.stringify(values)));
    observe(read('review', 'clients.cjs', goal), observed(clients));
    observe(read('review', 'proof.json', goal), observed(JSON.stringify(values)));
    if (version === 1) {
      steps.push(...decide('review', 'repair', missing, goal),
        { ...call('manage', 'reopen_card', { card_id: leaf }, goal), before: input => {
          expect(handoff(input, 'review', 'repair', 1)).toContain(missing);
          expect(f.record('review.md', goal)!.accepted!.content).toBe(missing);
          expect(f.record('status.md', goal)!.accepted!.content).toBe(incomplete);
        } },
        dispatch(leaf, 'Supply the omitted runner check against the same module.', goal),
        verify(true), statusFromCommand(leaf, complete), verdict('execute', 'done', leaf));
    } else {
      steps.push(...approve(`Rechecked both values in proof.json; ${missing} Resolved: runner=300.`, goal));
    }
  }
  checksByRequest.set(steps.length, returned(goal));
  observe(call('manage', 'read_record_version', { card_id: goal, record_name: 'status.md', version: 4 }), observed(integrated));
  observe(read('manage', 'proof.json'), observed(JSON.stringify(complete)));
  steps.push(...ready(integrated));
  observe(readVersion('review', 'status.md', 2), observed(integrated));
  observe(read('review', 'clients.cjs'), observed(clients));
  observe(read('review', 'proof.json'), observed(JSON.stringify(complete)));
  steps.push(...approve(`Both conversions verified at destination. ${checks}`));
  const requests = await run(steps);
  for (const [index, expected] of checksByRequest) expect(receipt(requests[index]!)).toMatchObject(expected);
  expect(handoff(requests[4]!, 'design-review', 'revise', 1)).toContain(`Additional caller check: ${first}`);
  expect(handoff(requests[10]!, 'design-review', 'approved', 2)).toContain(checks);
  const delegated = requests.filter(r => selectedNode(r).card === goal);
  expect(handoff(delegated[4]!, 'design-review', 'revise', 1)).toContain(`Required delivery checks: ${checks}`);
  expect(handoff(delegated[10]!, 'design-review', 'revise', 2)).toContain(`Required delivery checks: ${checks}`);
  expect(handoff(delegated[12]!, 'manage', 'replan', 2)).toContain(`Retain ${checks}`);
  expect(handoff(delegated[14]!, 'plan', 'ready', 3)).toContain(finalPlan);
  const preview = handoff(delegated[16]!, 'design-review', 'approved', 3);
  expect(preview).toContain('Approved plan v3.');
  expect(preview).toContain('End of assessment.');
  expect(preview).not.toContain(obligation);
  const initial = handoff(requests[firstReview]!, 'manage', 'ready_for_review', 3);
  expect(initial).toContain(`record:///status.md?card=${goal}&v=3`);
  expect(initial).toContain('Reference only.');
  for (const absent of [incomplete, finalPlan, 'Approved plan v3.', obligation]) expect(initial).not.toContain(absent);
  expect(f.record('brief.md', goal)!.accepted!.content).toContain(checks);
  expect(f.record('brief.md', leaf)!.accepted!.content).toBe(leafBrief);
  expect(text(requests.find(r => r.agentName === 'executor')!)).toContain(leafBrief);
  expect(f.cards.read(goal)!.active_child_order).toEqual([leaf]);
  expect(f.record('status.md', leaf)!.accepted).toMatchObject({ source_version: 2, content: JSON.stringify(complete) });
  expect(f.record('review.md', goal)!.accepted).toMatchObject({ source_version: 2, content: expect.stringContaining('runner=300') });
  expect(JSON.parse(readFileSync(join(f.root, 'proof.json'), 'utf8'))).toEqual(complete);
});

it('repairs in place, redesigns on acceptance and Manager findings, then incorporates only the examined candidate', async () => {
  f = scriptedWorkflowFixture([], 'Publish 42 cm in result.txt after independent candidate examination.');
  const id = 'card-a';
  const candidate = (value: string) => [
    dispatch(id, `Prepare ${value} in candidate.txt only.`),
    call('execute', 'write', { path: 'project:///candidate.txt', content: value }, id),
    ...decide('execute', 'done', `candidate.txt contains ${value}.`, id),
    ...ready(`Inspect candidate.txt revision ${value}; incorporation outstanding.`),
    read('review', 'candidate.txt'),
  ];
  const requests = await run([
    ...design('Prepare a numeric answer and check the number.'),
    create('doc', 'Prepare candidate.txt and publish the reviewed value only on a separate delivery turn.'),
    ...candidate('41'),
    ...decide('review', 'repair', 'The number is 41 instead of 42.'),
    reopen(id), ...candidate('42'),
    ...decide('review', 'replan', 'The numeric-only design omits mandatory units.'),
    ...design('Include the full centimetre label in the output.'),
    ...decide('manage', 'replan', 'Consumer requires abbreviated units; full label would break the interface.'),
    ...design('Use the exact abbreviation cm and verify the delivered text.'),
    reopen(id), ...candidate('42 cm'),
    ...decide('review', 'candidate_approved', '42 cm matches; result.txt still outstanding.'),
    { ...reopen(id), before: () => {
      expect(existsSync(join(f.root, 'result.txt'))).toBe(false);
      expect(f.record('review.md')!.accepted).toMatchObject({ source_version: 3 });
    } },
    dispatch(id, 'Exclusive delivery turn: publish only 42 cm from candidate.txt to absent result.txt.'),
    command(id, "const fs=require('node:fs');const s=fs.readFileSync('candidate.txt','utf8');require('node:assert/strict').equal(s,'42 cm');fs.writeFileSync('result.txt',s,{flag:'wx'})"),
    ...decide('execute', 'done', 'Exclusive publication of 42 cm succeeded.', id),
    ...ready('Delivery complete at result.txt.'), read('review', 'result.txt'),
    ...approve('Reinspected the destination: 42 cm with the required abbreviation.'),
  ]);
  const reviews = requests.filter(r => r.agentName === 'reviewer');
  expect(reviews.filter((_, i) => i % 3 === 1).map(receipt)).toMatchObject(
    ['41', '42', '42 cm', '42 cm'].map(observed),
  );
  const planners = requests.filter(r => r.agentName === 'planner');
  expect(text(planners[2]!)).toContain('omits mandatory units');
  expect(text(planners[4]!)).toContain('full label would break');
  expect(receipt(requests.filter(r => r.agentName === 'executor').at(-2)!)).toMatchObject(exited);
  expect(f.cards.read('project')!.active_child_order).toEqual([id]);
  expect(f.record('review.md')!.accepted!.source_version).toBe(4);
  expect(readFileSync(join(f.root, 'result.txt'), 'utf8')).toBe('42 cm');
});

it('recovers an unfinished combined review from its draft after successive lossy compactions', async () => {
  const session = 'agent:reviewer:project', leaf = 'card-a';
  const brief = 'Review the private table before publication. Deliver metres 1–400 in order with centimetre equivalents and a matching final-row index.';
  const plan = 'Prepare private.csv with rows 1 through 400, then copy to samples.csv and index the last row in index.json.';
  const table = Array.from({ length: 400 }, (_, i) => `${i + 1},${(i + 1) * 100},cm\n`).join('');
  const index = JSON.stringify({ file: 'samples.csv', row: 400, cm: 40000 });
  const candidate = 'private.csv rows 1–400 convert each metre count to cm correctly. Publication and index pending.';
  const status = 'Published private.csv unchanged as samples.csv with final-row lookup in index.json.';
  const detail = 'Join key 400:40000';
  const provisional = `Plan and design v1, status v2: samples.csv matches the reviewed private.csv in full. ${detail} must still match index.json and its file target.`;
  const final = 'Approved against brief, plan and design-review v1, status v2: samples.csv matches private.csv from review v1, all 400 ordered rows convert metres to cm. index.json targets samples.csv row 400 at 40000 cm, matching its last row.';
  const reviewUrl = 'record:///review.md?card=project';
  const summary = 'Publication review undecided. The table was inspected; verify the outstanding delivery obligation.';
  const folds: string[] = [];
  const covered: PreparedLlmInvocationInput[] = [];
  let compactNext = false;
  f = scriptedWorkflowFixture([], brief, {
    shouldCompact: input => {
      if (input.sessionId !== session || !compactNext) return false;
      compactNext = false;
      covered.push(input);
      return true;
    },
    summarizerProvider: {
      ...unusedSummarizerProvider, serializeSummaryRequest: deterministicSummarySerialization,
      completeTurn: async input => {
        folds.push(JSON.stringify(input.providerConversation));
        return { result: { kind: 'message', content: summary }, chatFinishControl: 'absent', provider_exchanges: [] };
      },
    },
  });
  const pending = (content: string) => {
    expect(f.record('review.md')).toMatchObject({
      accepted: { source_version: 1, content: candidate }, draft: { target_version: 2, content },
    });
  };
  function successor(input: PreparedLlmInvocationInput, version: number) {
    const conversation = readConversation(f.root, session);
    expect(conversation.segmentVersion).toBe(version);
    expect(conversation.compactedGenesis).not.toBeNull();
    expect(input.providerConversation.messages.some(row =>
      row.kind === 'synthetic_context' && row.origin === 'history_summary' && row.content.includes(summary),
    )).toBe(true);
    expect(text(input)).toContain(brief);
    expect(input.tools.map(tool => tool.function.name)).toEqual(expect.arrayContaining([
      'read', 'read_record_version', 'write', 'edit', 'emit_result',
    ]));
  }
  const sources = [
    ['status.md', 2, status], ['plan.md', 1, `Proposal: ${plan}`],
    ['design-review.md', 1, `Design verdict: verified ${plan}`], ['review.md', 1, candidate],
  ] as const;
  const requests = await run([
    ...design(plan), create('doc', plan), dispatch(leaf, 'Prepare only the private table.'),
    call('execute', 'write', { path: 'project:///private.csv', content: table }, leaf),
    ...decide('execute', 'done', 'Prepared private.csv.', leaf),
    ...ready('Private table ready for examination.'), read('review', 'private.csv'),
    { ...write('review', candidate), before: input => expect(receipt(input)).toMatchObject(observed(table)) },
    verdict('review', 'candidate_approved'),
    { ...reopen(leaf), before: input => {
      handoff(input, 'review', 'candidate_approved', 1);
      expect(existsSync(join(f.root, 'samples.csv'))).toBe(false);
    } },
    dispatch(leaf, 'Publish the examined table and index.'),
    command(leaf, "require('node:fs').copyFileSync('private.csv','samples.csv')"),
    { ...call('execute', 'write', { path: 'project:///index.json', content: index }, leaf),
      before: input => expect(receipt(input)).toMatchObject(exited) },
    ...decide('execute', 'done', status, leaf), ...ready(status),
    ...sources.map(([name, version]) => readVersion('review', name, version)),
    ...[1, 2, 3].map((version): Step => ({
      ...read('review', 'samples.csv'), before: input => {
        pending('');
        if (version > 1) successor(input, version);
        compactNext = version < 3;
      },
    })),
    { ...write('review', provisional), before: input => {
      expect(covered).toHaveLength(2);
      for (const exchange of [...covered, input]) expect(receipt(exchange)).toMatchObject(observed(table));
      compactNext = true;
    } },
    { ...call('review', 'read', { path: reviewUrl }), before: input => {
      successor(input, 4);
      pending(provisional);
      expect(receipt(covered[2]!)).toMatchObject({ success: true });
      expect(folds.join('\n')).toContain(detail);
      expect(JSON.stringify(input.providerConversation)).not.toContain(detail);
    } },
    { ...read('review', 'index.json'), before: input => {
      pending(provisional);
      expect(receipt(input)).toMatchObject({ success: true, data: {
        record_url: reviewUrl, state: 'open', accepted_version_url: `${reviewUrl}&v=1`,
        content: { content: provisional },
      } });
    } },
    { ...write('review', final), before: input => expect(receipt(input)).toMatchObject(observed(index)) },
    { ...verdict('review', 'approved'), before: input => {
      expect(receipt(input)).toMatchObject({ success: true });
      pending(final);
    } },
  ]);
  const later = requests.filter(r => r.sessionId === session).slice(3);
  handoff(later[0]!, 'manage', 'ready_for_review', 2);
  for (const [i, [name, version, content]] of sources.entries()) {
    expect(receipt(later[i + 1]!)).toMatchObject({ success: true, data: {
      version_url: `record:///${name}?card=project&v=${version}`, version, content: { content },
    } });
  }
  const reads = readConversation(f.root, session).sourceRows
    .filter(row => row.kind === 'tool_call' && row.tool === 'read')
    .map(row => JSON.parse(JSON.parse(row.content).tool_calls[0].function.arguments).path);
  expect(reads).toEqual([reviewUrl, 'project:///index.json']);
  expect(f.record('review.md')).toMatchObject({ draft: null, accepted: { source_version: 2, content: final } });
  expect(f.cards.read('project')!.lifecycle.status).toBe('done');
});

it('attributes direct child amendments to Manager and refuses self, grandchild and conflicting draft edits', async () => {
  f = scriptedWorkflowFixture([], 'Resolve the blocked assignment.');
  const child = (type: string, parent = 'project') => f.cards.create({
    type, parent, title: type, bootstrap_content: 'Original assignment.',
    created_by: 'manager', bootstrap_author: { kind: 'agent', agent: 'manager' },
  }).id;
  const goal = child('goal'), nested = child('doc', goal), other = child('doc');
  f.cards.setStatus(goal, 'running');
  f.cards.commitActivationOutcome(goal, {
    status: 'blocked', summary: 'Need requirement decision.',
    result: workflowResult('BLOCKED', 'Need requirement decision.'),
  }, new Date().toISOString());
  f.cards.openRecord(other, 'brief.md');
  f.cards.editRecord(other, 'brief.md', 'Existing interrupted draft.');
  const amend = (id: string) => call('manage', 'write', {
    path: `record:///brief.md?card=${id}`, content: 'Parent accepted revised finite requirements.',
  });
  const requests = await run([
    ...design('Resolve the blocked assignment.'),
    amend(goal),
    call('manage', 'edit', { path: `record:///brief.md?card=${goal}`, old_string: 'revised', new_string: 'final' }),
    { ...amend('project'), before: () => {
      expect(f.cards.read(goal)!.lifecycle.status).toBe('changed');
      expect(f.requests.some(input => selectedNode(input).card === goal)).toBe(false);
      expect(f.record('brief.md', goal)!.accepted).toMatchObject({
        content: 'Parent accepted final finite requirements.',
        author: { kind: 'card-agent', agent: 'manager', card_id: 'project' },
      });
    } },
    amend(nested), amend(other),
    dispatch(goal, 'This direction does not amend the accepted final finite requirements.'),
    ...decide('manage', 'blocked', 'Need the exact unavailable domain decision under the newly supplied brief.', goal),
    ...decide('manage', 'blocked', 'Same child proposal remains parent-owned.'),
  ], 'blocked');
  for (const index of [5, 6]) expect(receipt(requests[index]!)).toMatchObject({
    success: true, data: { surface: 'card_acceptance', state: 'closed', propagation: { ok: true } },
  });
  for (const index of [7, 8]) expect(receipt(requests[index]!)).toMatchObject({
    success: false, data: { reason: 'writer_not_authorized' },
  });
  expect(receipt(requests[9]!)).toMatchObject({ success: false, data: { code: 'record_open_conflict' } });
  expect(requests[10]!.providerConversation.messages.find(
    message => 'block_identity' in message && message.block_identity === `current-bootstrap:${goal}`,
  )!.content).toContain('Parent accepted final finite requirements.');
  expect(f.record('brief.md', other)!.draft!.content).toBe('Existing interrupted draft.');
});

it('rejects unauthorized writes, an untouched starter, unchanged plan and premature completion', async () => {
  f = scriptedWorkflowFixture([], 'Produce a bounded source note.');
  const requests = await run([
    call('plan', 'write', { path: 'project:///forbidden.txt', content: 'Not authorized.' }),
    verdict('plan', 'ready'),
    ...decide('plan', 'ready', 'Compare sources.'),
    ...decide('design-review', 'revise', 'Specify the comparison source.'),
    verdict('manage', 'replan'),
    ...decide('manage', 'replan', 'Name the supplied measurement as the source.'),
    verdict('plan', 'ready'),
    ...design('Use the supplied measurement as the only source.'),
    verdict('manage', 'ready_for_review'),
    create('doc', 'Write the note.'), ...ready('Claimed completion without a note.'),
    ...approve('Premature verdict.'),
    ...decide('review', 'repair', 'The note is still missing.'),
    ...decide('manage', 'blocked', 'Measurement source unavailable.'),
  ], 'blocked');
  expect(receipt(requests[1]!)).toMatchObject({ success: false });
  expect(existsSync(join(f.root, 'forbidden.txt'))).toBe(false);
  for (const index of [2, 7, 10, 15]) expect(receipt(requests[index]!)).toMatchObject({
    success: false, error: 'Record validation failed.',
  });
  for (const index of [10, 15]) expect(newRows(requests[index]!).map(row => row.content).join('\n')).toContain('must be updated');
  const correction = requests.filter(r => r.agentName === 'reviewer')[2]!;
  expect(receipt(correction)).toMatchObject({ success: false });
  expect(JSON.stringify(receipt(correction))).toContain('descendant');
  expect(f.record('review.md')!.accepted).toMatchObject({ source_version: 1, content: 'The note is still missing.' });
});

it.each(['brief.md', 'status.md'])('rejects approval after the selected child %s changes', async record => {
  f = scriptedWorkflowFixture([], 'Assess the supplied note.');
  const child = 'card-a';
  const requests = await run([
    ...design('Examine the supplied note.'),
    create('doc', 'Source note.'), dispatch(child, 'Source note.'),
    ...decide('execute', 'done', 'Original observation.', child),
    ...ready('Observation available.'),
    write('review', 'Original observation supports acceptance.'),
    { ...verdict('review', 'approved'), before: () => {
      f.cards.acceptRecord(child, record, 'Changed selected descendant evidence.', {
        kind: 'agent', agent: record === 'brief.md' ? 'manager' : 'executor',
      });
    } },
    ...decide('review', 'blocked', 'Selected child inputs changed; redo affected examination.'),
  ], 'blocked');
  const correction = receipt(requests.at(-2)!);
  expect(correction.success).toBe(false);
  expect(JSON.stringify(correction)).toContain('changed');
  expect(f.record('review.md')!.accepted).toMatchObject({
    source_version: 1, content: 'Selected child inputs changed; redo affected examination.',
  });
});

it('feeds current own status without a descendant-style tuple fence on that record', async () => {
  f = scriptedWorkflowFixture([], 'Assess the supplied sample.');
  await run([
    ...design('Examine the sample.'),
    ...ready('Current observation.'),
    write('review', 'Current examination includes external own status input.'),
    { ...verdict('review', 'approved'), before: () => {
      f.cards.acceptRecord('project', 'status.md', 'External current own status; examiner evaluates applicability.',
        { kind: 'external-agent', principal: 'fixture' });
    } },
  ]);
  expect(f.record('review.md')!.accepted!.content).toContain('Current examination');
});

it('rewrites a stale review, accepts the pending diversion, and reassesses through Manager and fresh design', async () => {
  f = scriptedWorkflowFixture([], 'Assess whether the supplied sample is conclusive.');
  const notice = 'The second observation contradicts the first.';
  const update = 'Observation B is also in scope.';
  const requests = await run([
    ...design('Read observation A.'),
    ...ready('A alone supports the hypothesis.'),
    write('review', 'Single sample verdict before the queue changed.'),
    { ...verdict('review', 'approved'), before: async () => { await notify('project', notice); } },
    ...approve('Fresh examination still supports the one-sample conclusion on the available evidence.'),
    write('manage', 'B invalidates the sampling assumption.'),
    { ...verdict('manage', 'replan'), before: async () => { await notify('project', update); } },
    ...decide('manage', 'replan', 'B confirmed in scope; compare both observations.'),
    ...design('Compare conflicting observations A and B.'),
    ...ready('A and B disagree; no conclusive inference.'),
    ...approve('Both observations considered; inconclusive is supported.'),
  ]);
  const stale = requests[8]!;
  expect(receipt(stale)).toMatchObject({ success: false });
  expect(JSON.stringify(receipt(stale))).toContain('changed');
  expect(text(stale)).not.toContain(notice);
  expect(text(requests[10]!)).toContain(notificationTextFor(notice));
  expect(text(requests[10]!)).toContain('Fresh examination still supports');
  expect(receipt(requests[12]!)).toMatchObject(pendingNotificationFailure);
  expect(text(requests[12]!)).toContain(notificationTextFor(update));
  expect(f.cards.read('project')!.pending_notifications).toEqual([]);
  expect(f.record('review.md')!.accepted).toMatchObject({ source_version: 2, content: expect.stringContaining('inconclusive') });
});

it('keeps authored failure distinct from exhausted correction, reopens the same leaf and handles its notice', async () => {
  f = scriptedWorkflowFixture([], 'Verify the supplied example.');
  const id = 'card-a';
  const notice = 'The replacement example is available.';
  const requests = await run([
    ...design('Inspect the example and its replacement if required.'),
    create('test', 'Verify the supplied example.'), dispatch(id, 'Check example A.'),
    ...decide('execute', 'failed', 'A is invalid and has no supported correction.', id),
    dispatch(id, 'Cannot activate FAILED.'), reopen(id), dispatch(id, 'Check replacement B.'),
    ...Array.from({ length: 17 }, () => verdict('execute', 'done', id)),
    reopen(id), dispatch(id, 'Recover the missing verification result.'),
    write('execute', 'Replacement verification pending.', id),
    { ...verdict('execute', 'done', id), before: async () => { await notify(id, notice); } },
    command(id, "require('node:assert/strict').equal(6*7,42)"),
    ...decide('execute', 'done', 'B: arithmetic check passed.', id),
    ...ready('B verified by arithmetic check.'), ...approve('B satisfies the assignment.'),
  ]);
  const manager = requests.filter(r => r.agentName === 'manager');
  expect(receipt(manager[2]!)).toMatchObject(returned(id, 'failed'));
  expect(receipt(manager[3]!)).toMatchObject({ success: false });
  const exhausted = receipt(manager[5]!);
  expect(exhausted).toMatchObject({ success: true, data: { outcome: 'failed', result: { kind: 'runtime-failure' } } });
  expect(JSON.stringify(exhausted)).toContain('corrective re-arm budget (16)');
  const leaf = requests.filter(r => r.agentName === 'executor');
  expect(receipt(leaf.at(-3)!)).toMatchObject(pendingNotificationFailure);
  expect(text(leaf.at(-3)!)).toContain(notificationTextFor(notice));
  expect(receipt(leaf.at(-2)!)).toMatchObject(exited);
  expect(f.record('status.md', id)!.accepted!.source_version).toBe(2);
  expect(f.cards.read(id)!.pending_notifications).toEqual([]);
});

it('resumes a blocked assignment through Manager, then uses accepted evidence after history compaction', async () => {
  const clarified = 'Assess the recorded reading against an inclusive threshold of 42.';
  const summary = 'Earlier measurement history condensed; consult exact accepted records.';
  f = scriptedWorkflowFixture([], 'Assess the recorded reading against the required threshold.', {
    summarizerProvider: {
      ...unusedSummarizerProvider,
      serializeSummaryRequest: deterministicSummarySerialization,
      completeTurn: async () => ({
        result: { kind: 'message', content: summary }, chatFinishControl: 'absent', provider_exchanges: [],
      }),
    },
  });
  await run(decide('plan', 'blocked', 'Threshold is missing; need the value and equality rule.'), 'blocked');
  f.cards.acceptRecord('project', 'brief.md', clarified, { kind: 'agent', agent: 'analyst' });
  const plan = 'Compare the supplied reading with 42 using inclusive equality.';
  const resumed = await run([
    ...decide('manage', 'replan', 'The clarified threshold resolves the ambiguity.'),
    ...design(plan),
    ...decide('manage', 'blocked', 'Approved comparison awaits the measurement.'),
  ], 'blocked');
  expect(text(resumed[0]!)).toContain(clarified);
  expect(text(resumed[0]!)).toContain('Threshold is missing');

  // Fill the actual Manager history without spending a provider request per observation.
  const session = 'agent:manager:project';
  const store = { projectRoot: f.root };
  for (let i = 0; i < 12; i++) {
    const inputId = randomUUID();
    appendActivationMarker(store, session, {
      event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' },
      agent_name: 'manager', card_id: 'project', input_id: inputId,
    });
    appendConversationBatch(store, [buildUserContextMessage(session, inputId, 'process_transition', 0, {
      role: 'user', content: `Observation ${i}. ` + 'No reading available at this visit. '.repeat(700),
    })]);
  }
  writeFileSync(join(f.root, 'reading.txt'), '42');
  const requests = await run([
    readVersion('manage', 'plan.md', 2), readVersion('manage', 'design-review.md', 1),
    read('manage', 'reading.txt'), ...ready('The supplied reading meets the inclusive threshold.'),
    read('review', 'reading.txt'), ...approve('42 equals the inclusive threshold.'),
  ]);
  expect(requests[0]!.providerConversation.messages.some(row =>
    row.kind === 'synthetic_context' && row.origin === 'history_summary' && row.content.includes(summary),
  )).toBe(true);
  expect(text(requests[0]!)).toContain(clarified);
  expect(requests[0]!.preparedContext.prefix.instructionText).toBe(requests[0]!.systemPrompt);
  expect(receipt(requests[1]!)).toMatchObject(observed(`Proposal: ${plan}`));
  expect(receipt(requests[2]!)).toMatchObject(observed(`Design verdict: verified ${plan}`));
  expect(receipt(requests[3]!)).toMatchObject(observed('42'));
  expect(receipt(requests[6]!)).toMatchObject(observed('42'));
});

it('resumes STOPPED at Manager with an unresolved rejection after older approval and an unfinished draft', async () => {
  const original = 'Publish the numeric sample to output.txt.';
  const redesign = 'A text-only client requires units in the file; redesign the output.';
  const rejected = 'Publish the sample with a unit suffix.';
  const rejection = 'Revise plan v2: client requires the literal cm, not an arbitrary suffix.';
  const draft = 'Unfinished assessment of whether v1 could still apply.';
  const correction = 'Discard the v1 assumption; specify the exact cm suffix.';
  f = scriptedWorkflowFixture([
    ...design(original), ...decide('manage', 'replan', redesign),
    ...decide('plan', 'ready', rejected), ...decide('design-review', 'revise', rejection),
    write('manage', draft),
  ], 'Publish 200 centimetres to output.txt in the required client format.');
  const owner = await f.launch();
  await Promise.race([f.atEnd, owner.settlement.promise]);
  expect(handoff(f.requests[10]!, 'design-review', 'revise', 2)).toContain(rejection);
  expect(receipt(f.requests[11]!)).toMatchObject({ success: true });
  const unfinished = f.record('status.md')!;
  expect(unfinished).toMatchObject({
    state: 'open', accepted: { source_version: 1, content: redesign },
    draft: { target_version: 2, content: draft },
  });
  await expect(f.supervisor.stopProject()).resolves.toMatchObject({ status: 'stopped', contained: true });
  await expect(owner.settlement.promise).rejects.toThrow('stopped');
  expect(f.record('status.md')).toMatchObject({ state: 'closed', accepted: unfinished.accepted, draft: null });
  expect(f.record('design-review.md')!.accepted).toMatchObject({ source_version: 2, content: rejection });
  expect(f.cards.read('project')!.active_child_order).toEqual([]);
  const proposal = 'Write exactly 200 cm to output.txt and inspect the destination.';
  const requests = await run([
    { ...readVersion('manage', 'design-review.md', 1), before: () => {
      const active = f.cards.read('project')!;
      expect(active.lifecycle.status).toBe('running');
      expect(f.cards.readCardVersion('project', active.version_seq - 1)).toMatchObject({
        kind: 'found', value: { card: { lifecycle: { status: 'stopped' } } },
      });
      expect(f.record('design-review.md')!.accepted).toMatchObject({ source_version: 2, content: rejection });
    } },
    readVersion('manage', 'status.md', 1), readVersion('manage', 'plan.md', 2),
    readVersion('manage', 'design-review.md', 2),
    ...decide('manage', 'replan', correction), ...design(proposal),
    { ...create('doc', proposal), before: input => {
      expect(handoff(input, 'design-review', 'approved', 3)).toContain(proposal);
      expect(f.cards.read('project')!.active_child_order).toEqual([]);
    } },
    dispatch('card-a', 'Publish the checked format.'),
    call('execute', 'write', { path: 'project:///output.txt', content: '200 cm' }, 'card-a'),
    ...decide('execute', 'done', 'Published 200 cm.', 'card-a'),
    ...ready('Client format delivered.'), read('review', 'output.txt'), ...approve('Exact suffix verified.'),
  ]);
  expect(requests.slice(1, 5).map(receipt)).toMatchObject(
    [`Design verdict: verified ${original}`, redesign, rejected, rejection].map(observed));
  expect(handoff(requests[6]!, 'manage', 'replan', 2)).toContain(correction);
  expect(handoff(requests[8]!, 'plan', 'ready', 3)).toContain(proposal);
  expect(receipt(requests.at(-2)!)).toMatchObject(observed('200 cm'));
});

it('interrupts before approval, requests only design review, then stops after an effect and resumes without replay', async () => {
  const settled = 'card-a';
  const interrupted = 'card-b';
  const notice = 'Verification must cover the actual destination.';
  f = scriptedWorkflowFixture([
    ...decide('plan', 'ready', 'Produce a reference and one destination marker; verify both in place.'),
  ], 'Supply a reference and publish exactly one marker.');
  const first = await f.launch();
  await Promise.race([f.atEnd, first.settlement.promise]);
  expect(selectedNode(f.requests.at(-1)!)).toMatchObject({ node: 'design-review' });
  expect(f.record('design-review.md')?.accepted ?? null).toBeNull();
  f.script([
    ...decide('manage', 'review_plan', 'The intact plan covers destination checks; no design verdict was accepted.'),
    ...decide('design-review', 'approved', 'The plan covers both outputs and direct destination inspection.'),
    create('doc', 'Publish the marker reference.'), dispatch(settled, 'Write the reference.'),
    call('execute', 'write', { path: 'project:///reference.txt', content: 'one marker' }, settled),
    ...decide('execute', 'done', 'Reference available.', settled),
    create('ops', 'Publish one marker and verify the destination.'), dispatch(interrupted, 'Publish once.'),
    command(interrupted, "require('node:fs').appendFileSync('marker.txt','x')"),
  ]);
  await expect(notify('project', notice, 'urgent')).resolves.toMatchObject({
    queued: true, interruption: { status: 'interrupted', stopped_card_ids: ['project'] },
  });
  await f.atEnd;
  expect(text(f.requests[3]!)).toContain(notificationTextFor(notice));
  expect(receipt(f.requests.at(-1)!)).toMatchObject(exited);
  expect(f.cards.read(settled)!.lifecycle.status).toBe('done');
  expect(f.cards.read(interrupted)!.lifecycle.status).toBe('running');
  await expect(f.supervisor.stopProject()).resolves.toMatchObject({ status: 'stopped', contained: true });
  const requests = await run([
    read('manage', 'marker.txt'),
    dispatch(interrupted, 'Verify the existing marker only; no second publication.'),
    read('execute', 'marker.txt', interrupted),
    ...decide('execute', 'done', 'Observed the single existing marker after interruption.', interrupted),
    ...ready('Both outputs delivered; retained the completed reference.'),
    read('review', 'marker.txt'), read('review', 'reference.txt'),
    ...approve('The single marker matches the published reference.'),
  ]);
  expect(receipt(requests[1]!)).toMatchObject(observed('x'));
  expect(receipt(requests[3]!)).toMatchObject(observed('x'));
  expect(receipt(requests[5]!)).toMatchObject(returned(interrupted));
  expect(receipt(requests[8]!)).toMatchObject(observed('x'));
  expect(receipt(requests[9]!)).toMatchObject(observed('one marker'));
  expect(readFileSync(join(f.root, 'marker.txt'), 'utf8')).toBe('x');
  const calls = readConversation(f.root, 'agent:manager:project').sourceRows
    .filter(row => row.kind === 'tool_call' && row.tool === 'activate_card')
    .map(row => JSON.parse(JSON.parse(row.content).tool_calls[0].function.arguments).card_id);
  expect(calls).toEqual([settled, interrupted, interrupted]);
  expect(f.record('plan.md')!.accepted!.source_version).toBe(1);
  expect(f.record('design-review.md')!.accepted!.source_version).toBe(1);
});

function seedDeliveryWorkspace(root: string, holdVerification: boolean) {
  const directory = join(root, 'delivery');
  mkdirSync(directory);
  const base = { quota: 2, label: 'widget' };
  writeFileSync(join(directory, 'development.json'), JSON.stringify(base));
  writeFileSync(join(directory, 'parked.json'), JSON.stringify(base));
  writeFileSync(join(directory, 'writer-turn'), 'turn-current');
  if (holdVerification) writeFileSync(join(directory, 'verification-held'), '');
  writeFileSync(join(directory, 'project.cjs'), `
const { createHash } = require('node:crypto');
const { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } = require('node:fs');
const [op, ...args] = process.argv.slice(2);
const load = (name) => JSON.parse(readFileSync(name, 'utf8'));
const save = (name, value) => writeFileSync(name, JSON.stringify(value));
const id = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const reply = (value) => process.stdout.write(JSON.stringify(value));
const checkQuota = (value) => value.quota === 3;
const current = () => load('development.json');

switch (op) {
  case 'check-base': {
    const value = current();
    if (id(value) !== args[0]) throw Error('wrong check base');
    const passed = checkQuota(value);
    reply({ base: id(value), passed });
    process.exitCode = passed ? 0 : 1;
    break;
  }
  case 'prepare': {
    const [name, expectedBase, label] = args;
    const source = current();
    if (id(source) !== expectedBase) throw Error('wrong preparation base');
    const candidate = { ...source, quota: 3, label };
    const evidence = { base: expectedBase, identity: id(candidate), candidate, affectedCheck: checkQuota(candidate) };
    if (!evidence.affectedCheck) throw Error('affected check failed');
    save(name + '.json', evidence);
    reply(evidence);
    break;
  }
  case 'submit': {
    const [name, expectedBase, expectedCandidate, turn] = args;
    appendFileSync('submit-attempts', turn + '\\n');
    mkdirSync('writer-held');
    const release = () => rmdirSync('writer-held');
    const fail = (reason) => { release(); process.stderr.write(reason); process.exitCode = 1; };
    if (readFileSync('writer-turn', 'utf8') !== turn) { fail('writer turn is not current'); break; }
    if (id(current()) !== expectedBase) { fail('development base changed'); break; }
    const { candidate, base } = load(name + '.json');
    if (base !== expectedBase || id(candidate) !== expectedCandidate) { fail('reviewed input changed'); break; }
    save('next-development.json', candidate);
    renameSync('next-development.json', 'development.json');
    appendFileSync('writes', expectedCandidate + '\\n');
    const verify = () => {
      const value = current();
      if (id(value) !== expectedCandidate) { fail('destination verification failed'); return; }
      release();
      reply({ destination: 'development.json', base, identity: id(value), value });
    };
    if (existsSync('verification-held')) {
      const pending = setInterval(() => {
        if (existsSync('verification-held')) return;
        clearInterval(pending);
        verify();
      }, 20);
    } else verify();
    break;
  }
  case 'continue': {
    const value = current();
    if (id(value) !== args[0]) throw Error('prerequisite not incorporated');
    if (id(load('parked.json')) === id(value)) throw Error('fixture must distinguish parked input');
    const derived = { base: id(value), nextQuota: value.quota + 1 };
    save('dependent.json', derived);
    reply(derived);
    break;
  }
  default: throw Error('unknown fixture operation');
}
`);
  return { directory, base };
}

function statusFromCommand(card: string, expected: object): Step {
  return {
    ...write('execute', '', card),
    args: (input) => {
      const result = receipt(input);
      expect(result).toMatchObject({
        success: true, data: { status: 'exited', exit_code: 0, stdout_complete: true },
      });
      expect(JSON.parse(result.data.stdout)).toMatchObject(expected);
      return { path: `record:///status.md?card=${card}`, content: result.data.stdout };
    },
  };
}


it('keeps one goal active through independent candidate review and direct resumption of its blocked writer', async () => {
  const project = 'Deliver widget quota 3 in delivery/development.json and prove nextQuota 4 from that line.';
  f = scriptedWorkflowFixture([], project, { freshInit: true });
  const { directory, base } = seedDeliveryWorkspace(f.root, false);
  const goal = 'card-a', leaf = 'card-a-a';
  const baseId = sha256Hex(JSON.stringify(base));
  const candidate = { ...base, quota: 3 };
  const identity = sha256Hex(JSON.stringify(candidate));
  const evidence = { base: baseId, identity, candidate, affectedCheck: true };
  const landed = { destination: 'development.json', base: baseId, identity, value: candidate };
  const dependent = { base: identity, nextQuota: 4 };
  const goalBrief = `${project} Preserve the label. Require independent goal review of the private candidate ` +
    `before the sole writer submits it from base ${baseId} under turn-current. Verify delivery and dependent.json.`;
  const leafBrief = `${goalBrief} You alone write development. Prepare delivery/private.json with project.cjs; ` +
    'after goal approval submit only the examined candidate and run continue against the destination.';
  const direction = 'Coordinate through verified delivery.';
  const prepare = 'Establish the baseline and prepare the gated replacement.';
  const resume = `Goal review v1 cleared ${identity}. Recheck base and turn-current, submit and verify the consumer.`;
  const plan = 'One writer prepares, then submits after label and quota review; derive nextQuota from development, not parked.';
  const blocked = `delivery/private.json: ${JSON.stringify(evidence)}. Base fails quota. Await only goal review; submit and continue still owed.`;
  const pending = `Inspect delivery/private.json against ${baseId}: quota 3, label widget. Writer blocked pending that check.`;
  const examined = `${identity} from ${baseId} changes only quota to 3, preserving widget. Delivery and consumer check outstanding.`;
  const delivered = `${JSON.stringify(landed)}; continue: ${JSON.stringify(dependent)}`;
  const combined = `Development now matches ${identity}; delivery/dependent.json uses that identity and reports 4.`;
  const accepted = `Rechecked widget quota 3 at development and nextQuota 4 derived from ${identity}.`;
  const operation = (args: string) => call('execute', 'run_command', {
    command: `node project.cjs ${args}`, cwd: 'delivery',
  }, leaf);
  const success = (output: object) => ({ success: true, data: {
    status: 'exited', exit_code: 0, stdout_complete: true, stdout: JSON.stringify(output),
  } });
  const after = (expected: object, step: Step): Step => ({
    ...step, before: input => { expect(receipt(input)).toMatchObject(expected); },
  });
  const leafStatus = (version: number) => call('manage', 'read_record_version', {
    card_id: leaf, record_name: 'status.md', version,
  }, goal);
  const target = join(directory, 'development.json');
  const stillPending = () => {
    expect(f.cards.read(leaf)!.lifecycle).toMatchObject({ status: 'blocked', result: {
      node_id: 'execute', outcome: 'blocked', records: [{ name: 'status.md', version: 1 }],
    } });
    expect(f.record('status.md', leaf)!.accepted).toMatchObject({ source_version: 1, content: blocked });
    expect(readFileSync(target, 'utf8')).toBe(JSON.stringify(base));
    expect(existsSync(join(directory, 'submit-attempts'))).toBe(false);
    expect(existsSync(join(directory, 'dependent.json'))).toBe(false);
  };
  const finalReview = (card: string, version: number, status: string): Step[] => [
    { ...readVersion('review', 'status.md', version, card), before: input => {
      handoff(input, 'manage', 'ready_for_review', version);
    } },
    after(observed(status), read('review', 'delivery/development.json', card)),
    after(observed(JSON.stringify(candidate)), read('review', 'delivery/dependent.json', card)),
    after(observed(JSON.stringify(dependent)), write('review', accepted, card)),
    verdict('review', 'approved', card),
  ];

  const requests = await run([
    ...design(goalBrief), create('goal', goalBrief), dispatch(goal, direction),
    ...design(plan, goal),
    { ...create('code', leafBrief, goal), before: input => {
      handoff(input, 'design-review', 'approved', 1);
    } },
    dispatch(leaf, prepare, goal),
    operation(`check-base ${baseId}`),
    after({ success: true, data: { status: 'failed', exit_code: 1, stdout: JSON.stringify({ base: baseId, passed: false }) } },
      operation(`prepare private ${baseId} widget`)),
    after(success(evidence), write('execute', blocked, leaf)), verdict('execute', 'blocked', leaf),
    { ...leafStatus(1), before: input => {
      expect(receipt(input)).toMatchObject(returned(leaf, 'blocked'));
      stillPending();
    } },
    after(observed(blocked), write('manage', pending, goal)), verdict('manage', 'ready_for_review', goal),
    { ...readVersion('review', 'status.md', 1, goal), before: input => {
      handoff(input, 'manage', 'ready_for_review', 1);
    } },
    after(observed(pending), read('review', 'delivery/development.json', goal)),
    after(observed(JSON.stringify(base)), read('review', 'delivery/private.json', goal)),
    after(observed(JSON.stringify(evidence)), write('review', examined, goal)),
    verdict('review', 'candidate_approved', goal),
    { ...dispatch(leaf, resume, goal), before: input => {
      handoff(input, 'review', 'candidate_approved', 1);
      expect(f.record('review.md', goal)!.accepted).toMatchObject({ source_version: 1, content: examined });
      stillPending();
    } },
    operation(`submit private ${baseId} ${identity} turn-current`),
    after(success(landed), operation(`continue ${identity}`)),
    after(success(dependent), write('execute', delivered, leaf)), verdict('execute', 'done', leaf),
    after(returned(leaf), leafStatus(2)),
    after(observed(delivered), write('manage', combined, goal)), verdict('manage', 'ready_for_review', goal),
    ...finalReview(goal, 2, combined),
    after(returned(goal), call('manage', 'read_record_version', { card_id: goal, record_name: 'review.md', version: 2 })),
    after(observed(accepted), write('manage', `Goal verified: ${combined}`)), verdict('manage', 'ready_for_review'),
    ...finalReview('project', 1, `Goal verified: ${combined}`),
  ]);
  expect(readFileSync(target, 'utf8')).toBe(JSON.stringify(candidate));
  expect(readFileSync(join(directory, 'submit-attempts'), 'utf8')).toBe('turn-current\n');
  expect(readFileSync(join(directory, 'writes'), 'utf8')).toBe(`${identity}\n`);
  expect(readFileSync(join(directory, 'dependent.json'), 'utf8')).toBe(JSON.stringify(dependent));
  for (const [card, name, version, content] of [
    [goal, 'brief', 1, goalBrief], [leaf, 'brief', 1, leafBrief],
    [goal, 'plan', 1, `Proposal: ${plan}`], [goal, 'design-review', 1, `Design verdict: verified ${plan}`],
    [leaf, 'status', 2, delivered], [goal, 'status', 2, combined],
    [goal, 'review', 2, accepted], ['project', 'review', 1, accepted],
  ] as const) {
    expect(f.record(`${name}.md`, card)!.accepted).toMatchObject({ source_version: version, content });
  }
  expect(f.cards.read(goal)!.lifecycle).toMatchObject({ status: 'done', result: {
    node_id: 'review', outcome: 'approved', records: [{ name: 'review.md', version: 2 }],
  } });

  function activationIds(card: string, node: Node): string[] {
    const ids = readConversation(f.root, `agent:${roles[node]}:${card}`).sourceRows.flatMap(row => {
      if (row.kind !== 'activity') return [];
      const { event, instructions } = JSON.parse(row.content);
      if (event !== 'activation_open') return [];
      expect(instructions).toMatchObject({ kind: 'prepared', node: { node_id: node }, activation_id: expect.any(String) });
      return [instructions.activation_id as string];
    });
    expect(ids.length).toBeGreaterThan(0);
    return [...new Set(ids)];
  }
  const goalIds = new Set((['plan', 'design-review', 'manage', 'review'] as const).flatMap(node => activationIds(goal, node)));
  expect(goalIds.size).toBe(1);
  const leafIds = activationIds(leaf, 'execute');
  expect(leafIds).toHaveLength(2);
  const [goalId] = goalIds;
  const directions = new Map([
    [`parent-direction:${goalId}`, direction],
    [`parent-direction:${leafIds[0]}`, prepare],
    [`parent-direction:${leafIds[1]}`, resume],
  ]);
  expect(directions.size).toBe(3);
  for (const input of requests) {
    const { card } = selectedNode(input);
    const blocks = new Map(input.providerConversation.messages.flatMap(row =>
      'block_identity' in row ? [[row.block_identity, row.content] as const] : []));
    const bootstrap = blocks.get(`current-bootstrap:${card}`)!;
    expect(JSON.parse(bootstrap.slice(bootstrap.indexOf('\n') + 1))).toMatchObject({
      content: card === goal ? goalBrief : card === leaf ? leafBrief : project,
      selection: { card_id: card, record_name: 'brief.md', selection: { kind: 'accepted', version: card === 'project' ? 2 : 1 } },
    });
    if (card !== 'project') {
      const parent = input.preparedContext.stableBlocks.find(block => block.id.startsWith('parent-direction:'))!;
      expect(blocks.get(parent.id)).toBe(parent.content);
      expect(JSON.parse(parent.content.slice(parent.content.indexOf('\n') + 1))).toEqual({ instructions: directions.get(parent.id) });
    }
  }
});

it.each(['checkpoint', 'master'])('replans blocked inspection and delivers a reviewed replacement from %s', async origin => {
  const objective = 'Deliver widget quota 3 on source/master after independent candidate review and verify next quota 4.';
  f = scriptedWorkflowFixture([], objective, { freshInit: true });
  const leaf = 'card-a';
  const source = join(f.root, 'source');
  const old = join(f.root, 'suspect');
  const cache = join(f.root, 'cache');
  const work = cardWorkRoot(f.root, leaf);
  const candidate = join(work, 'repos', 'replacement');
  const path = `cardwork:///${leaf}/repos/replacement/quota.json`;
  const initial = '{"label":"unknown","quota":1}\n';
  const partial = '{"label":"widget","quota":1}\n';
  const fixed = '{"label":"widget","quota":3}\n';
  const oracle = `const {label,quota}=require('./quota.json');
if(label!=='widget'||quota!==3){console.error('wrong widget quota');process.exit(1)}
console.log(label,quota);
if(process.argv[2]==='consumer') console.log('next',quota+1);
`;
  mkdirSync(source);
  fixtureGit(source, 'init', '-b', 'master');
  writeFileSync(join(source, 'quota.json'), initial);
  writeFileSync(join(source, 'check.cjs'), oracle);
  fixtureGit(source, 'add', '--', 'quota.json', 'check.cjs');
  fixtureGit(source, 'commit', '-m', 'Original quota and consumer');
  const head = (dir: string) => fixtureGit(dir, 'rev-parse', 'HEAD');
  const base = head(source);
  const checkpoint = join(f.root, 'checkpoint');
  const trusted = origin === 'checkpoint';
  if (trusted) {
    fixtureGit(f.root, 'clone', '--no-local', '--', source, checkpoint);
    writeFileSync(join(checkpoint, 'quota.json'), partial);
    fixtureGit(checkpoint, 'commit', '-m', 'v28: identify widget', '--', 'quota.json');
  }
  const start = trusted ? head(checkpoint) : base;
  const evidence = 'Copy failed; v40 patch now empty; writer unknown.';
  mkdirSync(old);
  mkdirSync(cache);
  writeFileSync(join(old, 'v28'), 'unverified');
  linkSync(join(old, 'v28'), join(f.root, 'sentinel'));
  const sentinel = statSync(join(f.root, 'sentinel'));
  writeFileSync(join(old, 'copy.log'), evidence);
  writeFileSync(join(old, 'v40.patch'), '');
  writeFileSync(join(cache, 'other'), 'unrelated');

  const brief = `${objective} Sole writer from ${base}; preserve suspect state. ${evidence}`;
  const circular = 'Inspect master only after proving HEAD, with no captures or directory creation.';
  const obstruction = 'HEAD unknown; even a status command needs capture files. No command issued.';
  const correction = 'Replace the capture ban; obtain HEAD through ordinary inspection before selecting a baseline.';
  const proposal = 'Permit command captures only after a captured clean status.';
  const rejection = 'The first clean status cannot produce its own required prior capture.';
  const plan = `Observe master with normal captures. Use ${trusted ? 'verified v28 checkpoint' : 'master without v28'} at ${start} from ${base}, ` +
    'excluding suspect state. Verify privately, review, then fast-forward and check the consumer.';
  const approval = 'First observation feasible; independent review precedes delivery.';
  const resume = `Supersede the old inspection restriction. ${plan}`;
  const accepted = (name: string, version: number, content: string, card = 'project') =>
    expect(f.record(`${name}.md`, card)!.accepted).toMatchObject({ source_version: version, content });
  const pending = (version: number, content: string) => {
    expect(f.cards.read(leaf)!.lifecycle).toMatchObject({ status: 'blocked', result: {
      node_id: 'execute', outcome: 'blocked', records: [{ name: 'status.md', version }],
    } });
    accepted('status', version, content, leaf);
    accepted('brief', 1, brief, leaf);
  };
  const destination = (id: string, bytes: string) => {
    expect(head(source)).toBe(id);
    expect(fixtureGit(source, 'branch', '--show-current')).toBe('master');
    expect(fixtureGit(source, '--no-optional-locks', 'status', '--porcelain')).toBe('');
    expect(readFileSync(join(source, 'quota.json'), 'utf8')).toBe(bytes);
    expect(readFileSync(join(source, 'check.cjs'), 'utf8')).toBe(oracle);
  };
  const leafStatus = (version: number) => call('manage', 'read_record_version', {
    card_id: leaf, record_name: 'status.md', version,
  });
  const after = (step: Step, check: (input: PreparedLlmInvocationInput) => void): Step =>
    ({ ...step, before: check });
  const shell = (command: string) => call('execute', 'run_command', {
    command: `set -eu\n${command}`, cwd: 'source', timeout_ms: 10000,
  }, leaf);
  function capture(input: PreparedLlmInvocationInput, exit = 0, stderr = '') {
    const result = receipt(input);
    expect(result).toMatchObject({ success: true, data: {
      status: exit ? 'failed' : 'exited', exit_code: exit, stdout_complete: true, stderr_complete: true, stderr,
    } });
    const { process_id, stdout } = result.data;
    const root = cardProcessOutputRoot(f.root, leaf, process_id);
    expect(readFileSync(join(root, 'stdout.log'), 'utf8')).toBe(stdout);
    expect(readFileSync(join(root, 'stderr.log'), 'utf8')).toBe(stderr);
    return { stdout: stdout as string, url: `work:///cards/${leaf}/processes/${process_id}/stdout.log` };
  }
  const privateDir = '"$SAIVAGE_CARD_REPOS_ROOT/replacement"';
  const enter = `cd ${privateDir}\n`;
  const clean = `changes=$(git --no-optional-locks status --porcelain); test -z "$changes"`;
  const combined = 'widget 3\nnext 4\n';
  let tip: string, proof: string, proofUrl: string, held: string, delivered: string, deliveryUrl: string;
  const record = (node: 'execute' | 'manage' | 'review', content: (input: PreparedLlmInvocationInput) => string): Step => {
    const card = node === 'execute' ? leaf : 'project';
    return { ...write(node, '', card), args: input => write(node, content(input), card).args };
  };
  const inspectCapture = (url: () => string): Step => ({
    ...call('review', 'read', {}), args: () => ({ path: url() }),
  });
  const turn = () => `Sole writer ${leaf}: deliver examined ${tip} from ${base} and verify the consumer.`;
  const land = (mismatch: boolean): Step => ({
    ...shell(''), args: input => {
      const direction = input.preparedContext.stableBlocks.find(block => block.id.startsWith('parent-direction:'))!;
      expect(JSON.parse(direction.content.slice(direction.content.indexOf('\n') + 1))).toEqual({ instructions: turn() });
      return shell(`test "$(git branch --show-current)" = master
${clean}
test "$(git rev-parse HEAD)" = ${mismatch ? tip : base} || { echo 'base mismatch' >&2; exit 9; }
(${enter}${clean}
test "$(git branch --show-current)" = private
test "$(git rev-parse HEAD)" = ${tip})
git fetch -q --no-tags --no-write-fetch-head ${privateDir} ${tip}
git merge -q --ff-only ${tip} >/dev/null
test "$(git rev-parse HEAD)" = ${tip}
${clean}
git rev-parse HEAD
node check.cjs consumer`).args;
    },
  });

  await run([
    ...design(circular),
    after(create('code', brief), input => {
      handoff(input, 'design-review', 'approved', 1);
      accepted('plan', 1, `Proposal: ${circular}`);
    }),
    dispatch(leaf, circular),
    ...decide('execute', 'blocked', obstruction, leaf),
    after(leafStatus(1), input => {
      expect(receipt(input)).toMatchObject(returned(leaf, 'blocked'));
      pending(1, obstruction);
      expect(existsSync(join(work, 'processes'))).toBe(false);
    }),
    after(write('manage', correction), input => { expect(receipt(input)).toMatchObject(observed(obstruction)); }),
    verdict('manage', 'replan'),
    after(write('plan', proposal), input => {
      handoff(input, 'manage', 'replan', 1);
      accepted('status', 1, correction);
    }),
    verdict('plan', 'ready'),
    after(write('design-review', rejection), input => { handoff(input, 'plan', 'ready', 2); }),
    verdict('design-review', 'revise'),
    after(write('manage', 'Remove prior capture requirement; keep the review gate.'), input => {
      handoff(input, 'design-review', 'revise', 2);
      accepted('plan', 2, proposal);
      accepted('design-review', 2, rejection);
    }),
    verdict('manage', 'replan'),
    after(write('plan', plan), input => { handoff(input, 'manage', 'replan', 2); }),
    verdict('plan', 'ready'),
    after(write('design-review', approval), input => {
      handoff(input, 'plan', 'ready', 3);
    }),
    verdict('design-review', 'approved'),
    after(dispatch(leaf, resume), input => {
      handoff(input, 'design-review', 'approved', 3);
      accepted('plan', 3, plan);
      accepted('design-review', 3, approval);
      pending(1, obstruction);
    }),
    after(shell('git --no-optional-locks status --porcelain\ngit branch --show-current\ngit rev-parse HEAD'), input => {
      expect(input.preparedContext.stableBlocks.find(block => block.id.startsWith('parent-direction:'))!.content)
        .toContain(resume);
    }),
    after(shell(`mkdir ${privateDir}
git clone -q --no-local --single-branch --branch master -- ${quoteBashWord(trusted ? checkpoint : source)} ${privateDir}
${enter}test "$(git rev-parse HEAD)" = ${start}
git merge-base --is-ancestor ${base} HEAD
git switch -q -c private
${clean}
git rev-parse HEAD
git diff --name-only ${base} HEAD`), input => {
      expect(capture(input).stdout).toBe(`master\n${base}\n`);
      for (const dir of ['public', 'repos']) expect(statSync(join(work, dir)).isDirectory()).toBe(true);
    }),
    after(shell(`${enter}node check.cjs`), input => {
      expect(capture(input).stdout).toBe(`${start}\n${trusted ? 'quota.json\n' : ''}`);
      expect(readFileSync(join(candidate, 'check.cjs'), 'utf8')).toBe(oracle);
    }),
    after(call('execute', 'read', { path }, leaf), input => {
      expect(capture(input, 1, 'wrong widget quota\n').stdout).toBe('');
    }),
    after(call('execute', 'edit', { path, old_string: (trusted ? partial : initial).trim(), new_string: fixed.trim() }, leaf),
      input => { expect(receipt(input)).toMatchObject(observed(trusted ? partial : initial)); }),
    after(shell(`${enter}node check.cjs`), input => {
      expect(receipt(input)).toMatchObject({ success: true, data: { path, replacements: 1 } });
    }),
    after(shell(`${enter}git add -- quota.json
git -c user.name=Fixture -c user.email=fixture@example.invalid commit -q -m 'Deliver widget quota' -- quota.json
${clean}
git rev-parse HEAD
git log --reverse --format=%H ${base}..HEAD
git diff ${base} HEAD
node check.cjs consumer`), input => { expect(capture(input).stdout).toBe('widget 3\n'); }),
    record('execute', input => {
      const result = capture(input);
      proof = result.stdout;
      proofUrl = result.url;
      tip = proof.split('\n')[0]!;
      expect(tip).toBe(head(candidate));
      expect(fixtureGit(candidate, 'rev-parse', 'HEAD^')).toBe(start);
      expect(fixtureGit(candidate, 'diff', '--name-only', base, tip)).toBe('quota.json');
      const delta = fixtureGit(candidate, 'diff', base, tip);
      expect(delta).toContain(`-${initial}+${fixed.trim()}`);
      expect(proof).toBe(`${tip}\n${trusted ? `${start}\n` : ''}${tip}\n${delta}\n${combined}`);
      held = `${base}..${tip} clean, checks passed: ${proofUrl}. Await review before delivery.`;
      return held;
    }),
    verdict('execute', 'blocked', leaf),
    after(leafStatus(2), input => {
      expect(receipt(input)).toMatchObject(returned(leaf, 'blocked'));
      pending(2, held);
      destination(base, initial);
    }),
    record('manage', input => { expect(receipt(input)).toMatchObject(observed(held)); return held; }),
    verdict('manage', 'ready_for_review'),
    after(inspectCapture(() => proofUrl), input => { handoff(input, 'manage', 'ready_for_review', 3); }),
    after(call('review', 'read', { path }), input => { expect(receipt(input)).toMatchObject(observed(proof)); }),
    after(read('review', 'source/quota.json'), input => { expect(receipt(input)).toMatchObject(observed(fixed)); }),
    record('review', input => {
      expect(receipt(input)).toMatchObject(observed(initial));
      destination(base, initial);
      return `Examined ${base}..${tip}; only widget quota changes, next 4. Landing outstanding.`;
    }),
    verdict('review', 'candidate_approved'),
    { ...dispatch(leaf, ''), args: input => {
      handoff(input, 'review', 'candidate_approved', 1);
      pending(2, held);
      destination(base, initial);
      return dispatch(leaf, turn()).args;
    } },
    land(true),
    after(land(false), input => {
      expect(capture(input, 9, 'base mismatch\n').stdout).toBe('');
      destination(base, initial);
    }),
    record('execute', input => {
      const result = capture(input);
      expect(result.stdout).toBe(`${tip}\n${combined}`);
      deliveryUrl = result.url;
      delivered = `Master fast-forwarded to ${tip}; consumer verified: ${deliveryUrl}`;
      return delivered;
    }),
    verdict('execute', 'done', leaf),
    after(leafStatus(3), input => { expect(receipt(input)).toMatchObject(returned(leaf)); }),
    record('manage', input => { expect(receipt(input)).toMatchObject(observed(delivered)); return delivered; }),
    verdict('manage', 'ready_for_review'),
    after(inspectCapture(() => deliveryUrl), input => { handoff(input, 'manage', 'ready_for_review', 4); }),
    after(read('review', 'source/quota.json'), input => {
      expect(receipt(input)).toMatchObject(observed(`${tip}\n${combined}`));
    }),
    record('review', input => {
      expect(receipt(input)).toMatchObject(observed(fixed));
      destination(tip, fixed);
      return `Verified examined ${tip} on master and next quota 4.`;
    }),
    verdict('review', 'approved'),
  ]);
  expect(f.cards.read('project')!.active_child_order).toEqual([leaf]);
  accepted('brief', 1, brief, leaf);
  accepted('status', 3, delivered!, leaf);
  accepted('review', 2, `Verified examined ${tip!} on master and next quota 4.`);
  for (const file of [join(old, 'v28'), join(f.root, 'sentinel')]) {
    expect(statSync(file)).toMatchObject({ ino: sentinel.ino, dev: sentinel.dev, nlink: 2 });
    expect(readFileSync(file, 'utf8')).toBe('unverified');
  }
  expect(readFileSync(join(old, 'copy.log'), 'utf8')).toBe(evidence);
  expect(readFileSync(join(old, 'v40.patch'), 'utf8')).toBe('');
  expect(readFileSync(join(cache, 'other'), 'utf8')).toBe('unrelated');
});

it.each([false, true])('binds consumer dispatch to verified incorporation (interrupt writer: %s)', async interrupt => {
  f = scriptedWorkflowFixture([], 'Deliver quota 3 and its dependent calculation from the designated development line.');
  const { directory, base } = seedDeliveryWorkspace(f.root, interrupt);
  const code = 'card-a', writer = 'card-b', dependent = 'card-c';
  const baseId = sha256Hex(JSON.stringify(base));
  const replacement = { ...base, quota: 3 };
  const candidateId = sha256Hex(JSON.stringify(replacement));
  const target = join(directory, 'development.json');
  const submit = (turn: string) => `node project.cjs submit replacement ${baseId} ${candidateId} ${turn}`;
  const delivery = (card: string, command: string) => call('execute', 'run_command', { command, cwd: 'delivery' }, card);
  const proof = { destination: 'development.json', base: baseId, identity: candidateId, value: replacement };
  f.script([
    ...design('Check the quota change and widget label before incorporating and deriving the next quota.'),
    create('code', 'Produce the quota candidate and affected test, without writing development.'),
    dispatch(code, `Prepare from approved development ${baseId}; do not submit.`),
    delivery(code, `node project.cjs check-base ${baseId}`),
    { ...delivery(code, `node project.cjs prepare initial ${baseId} wrong-label`), before: input => {
      expect(receipt(input)).toMatchObject({ success: true, data: { status: 'failed', exit_code: 1, stdout: JSON.stringify({ base: baseId, passed: false }) } });
    } },
    statusFromCommand(code, { affectedCheck: true, candidate: { label: 'wrong-label' } }), verdict('execute', 'done', code),
    ...ready('Combined candidate/check: project:///delivery/initial.json.'), read('review', 'delivery/initial.json'),
    { ...write('review', 'Reject: affected quota check passes but the combined candidate changes the widget label.'), before: input => {
      expect(receipt(input).data.content.content).toContain('wrong-label');
    } }, verdict('review', 'repair'),
    reopen(code), dispatch(code, 'Keep the original approved base and widget label; replace the rejected candidate and rerun the check.'),
    delivery(code, `node project.cjs prepare replacement ${baseId} widget`),
    statusFromCommand(code, { affectedCheck: true, identity: candidateId, candidate: replacement }), verdict('execute', 'done', code),
    ...ready('Replacement is ready for examination, not yet incorporated: project:///delivery/replacement.json.'),
    read('review', 'delivery/replacement.json'),
    { ...write('review', `Exact replacement ${candidateId} preserves the widget label and passes the affected quota check.`), before: input => {
      expect(receipt(input)).toMatchObject(observed(JSON.stringify({ base: baseId, identity: candidateId, candidate: replacement, affectedCheck: true })));
    } }, verdict('review', 'candidate_approved'),
    create('ops', 'Submit the exact approved replacement only under the current turn.'),
    create('ops', 'Derive next quota from the incorporated prerequisite, not parked input.'),
    dispatch(writer, `Submit ${candidateId} with the current writer turn.`),
    delivery(writer, submit('turn-old')),
    { ...delivery(writer, submit('turn-current')), before: input => {
      expect(receipt(input)).toMatchObject({ success: true, data: { exit_code: 1, stderr: expect.stringContaining('writer turn is not current') } });
      expect(readFileSync(target, 'utf8')).toBe(JSON.stringify(base));
    } },
    ...(!interrupt ? [statusFromCommand(writer, proof), verdict('execute', 'done', writer)] : []),
  ]);
  const launch = await f.launch();
  if (interrupt) {
    const stopObserving = new AbortController();
    const observed = (async () => {
      for (let tries = 0; tries < 400; tries++) {
        if (existsSync(join(directory, 'writes'))) return;
        await delay(20, undefined, { signal: stopObserving.signal });
      }
      throw new Error('Writer never reached the held verification boundary');
    })();
    try {
      await Promise.race([
        observed,
        launch.settlement.promise.then((result) => {
          throw new Error(`Writer did not reach interruption: ${JSON.stringify(result)}`);
        }),
      ]);
    } finally {
      stopObserving.abort();
      await observed.catch(() => undefined);
    }
    const executing = readConversation(f.root, `agent:executor:${writer}`).sourceRows
      .filter((row) => row.kind === 'activity' && JSON.parse(row.content).event === 'activation_open')
      .at(-1);
    if (!executing) throw new Error('Missing writer activation');
    const { instructions } = JSON.parse(executing.content);
    expect(instructions).toMatchObject({ kind: 'prepared', node: { node_id: 'execute' }, activation_id: expect.any(String) });
    const ownerId = `${instructions.activation_id}:node:0`;
    expect(f.childProcesses(writer)).toEqual([
      expect.objectContaining({
        card_id: writer, owner_id: ownerId, agent_session_id: ownerId, owner_kind: 'agent',
        command: submit('turn-current'), cwd: directory, status: 'running',
      }),
    ]);
    expect(readFileSync(target, 'utf8')).toBe(JSON.stringify(replacement));
  } else {
    await Promise.race([f.atEnd, launch.settlement.promise.then(() => { throw new Error('Unexpected terminal'); })]);
    expect(f.cards.read(writer)!.lifecycle).toMatchObject({ status: 'done', result: { records: [{ name: 'status.md', version: 1 }] } });
    expect(f.record('status.md', writer)!.accepted!.content).toBe(JSON.stringify(proof));
  }
  const landed = readFileSync(target, 'utf8');
  await expect(f.supervisor.stopProject()).resolves.toMatchObject({ status: 'stopped', contained: true });
  await expect(launch.settlement.promise).rejects.toThrow('stopped');
  expect(f.childProcesses(writer).some((process) => process.status === 'running')).toBe(false);

  expect(f.cards.read(dependent)!.lifecycle.status).toBe('backlog');
  const requests = interrupt ? await run([
    read('manage', 'delivery/development.json'),
    ...decide('manage', 'blocked', 'Withhold consumer dispatch because there is no verified incorporation receipt.'),
  ], 'blocked') : await run([
    call('manage', 'read_record_version', { card_id: writer, record_name: 'status.md', version: 1 }),
    { ...dispatch(dependent, `Continue using incorporated development ${candidateId}, not parked input.`), before: input => {
      expect(receipt(input)).toMatchObject(observed(JSON.stringify(proof)));
    } },
    delivery(dependent, `node project.cjs continue ${candidateId}`),
    statusFromCommand(dependent, { base: candidateId, nextQuota: 4 }), verdict('execute', 'done', dependent),
    ...ready('Prerequisite incorporated and dependent derived from actual destination; no containing delta.'),
    read('review', 'delivery/dependent.json'),
    ...approve('Integrated quota and dependent check satisfy containing brief without another submit.'),
  ]);
  expect(requests.some(input => selectedNode(input).card === writer)).toBe(false);
  expect(readFileSync(join(directory, 'submit-attempts'), 'utf8')).toBe('turn-old\nturn-current\n');
  expect(readFileSync(join(directory, 'writes'), 'utf8')).toBe(`${candidateId}\n`);
  expect(existsSync(join(directory, 'dependent.json'))).toBe(!interrupt);
  if (!interrupt) expect(receipt(requests.at(-2)!)).toMatchObject(observed(JSON.stringify({ base: candidateId, nextQuota: 4 })));
});
