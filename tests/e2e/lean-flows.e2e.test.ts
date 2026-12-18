import { afterEach, expect, it, jest } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { appendConversationBatch, readConversation } from '../../src/persistence/conversation-file.js';
import { appendActivationMarker, buildUserContextMessage } from '../../src/runtime/actors/conversation-session.js';
import type { PreparedLlmInvocationInput } from '../../src/runtime/actors/llm-invocation.js';
import { testNotificationAuthority } from '../helpers/capability-grants.js';
import { unusedSummarizerProvider } from '../helpers/llm-test-helpers.js';
import { notificationTextFor, pendingNotificationFailure } from '../helpers/notification-presentation.js';
import { deterministicSummarySerialization } from '../helpers/summary-serialization.js';
import {
  scriptedWorkflowFixture, selectedNode, verdict, type ScriptedWorkflowFixture, type Step,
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
    for (const control of ['create_card', 'activate_card', 'edit_card', 'reopen_card', 'cancel_card'])
      expect(tools.includes(control)).toBe(role === 'manager');
    expect(tools.includes('run_command')).toBe(role === 'executor');
    if (role === 'reviewer' || role === 'design-reviewer') expect(tools).toContain('view_image');
  }
  return requests;
}

it('runs installed Lean through two design challenges, all seven leaf owners and both independent acceptances', async () => {
  const brief = 'Publish the measured sample, its conversion, verification and operating notes.';
  f = scriptedWorkflowFixture('lean', [], brief, { freshInit: true });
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
      readVersion('review', 'status.md', 1, card));
    checks.set(steps.length, observed(`Internal delivery detail for ${card}: sample check exited zero.`));
    if (card === 'project') {
      steps.push(call('review', 'read', { path: `record:///${goal}` }));
      checks.set(steps.length, { success: true });
      steps.push(call('review', 'read', { path: `record:///status.md?card=${goal}&v=1` }));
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
    expect(first).toContain(`record:///status.md?card=${card}&v=1`);
    expect(first).toContain('Reference only.');
    expect(first).not.toMatch(/Internal delivery detail|Design verdict:|Proposal:|Unit omission/);
    expect(text(own.find(r => r.agentName === 'manager')!)).toContain('Design verdict:');
    expect(text(own.filter(r => r.agentName === 'planner')[2]!)).toContain('Unit omission');
    for (const [name, agent] of [['plan', 'planner'], ['design-review', 'design-reviewer'],
      ['status', 'manager'], ['review', 'reviewer']] as const) {
      expect(f.record(`${name}.md`, card)!.accepted).toMatchObject({
        source_version: agent === 'planner' || agent === 'design-reviewer' ? 2 : 1,
        author: { kind: 'card-agent', card_id: card, agent },
      });
    }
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

it('repairs in place, redesigns on acceptance and Manager findings, then incorporates only the examined candidate', async () => {
  f = scriptedWorkflowFixture('lean', [], 'Publish 42 cm in result.txt after independent candidate examination.');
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

it('rejects unauthorized writes, an untouched starter, unchanged plan and premature completion', async () => {
  f = scriptedWorkflowFixture('lean', [], 'Produce a bounded source note.');
  const requests = await run([
    call('plan', 'write', { path: 'project:///forbidden.txt', content: 'Not authorized.' }),
    verdict('plan', 'ready'),
    ...decide('plan', 'ready', 'Compare sources.'),
    ...decide('design-review', 'revise', 'Specify the comparison source.'),
    verdict('plan', 'ready'),
    ...design('Use the supplied measurement as the only source.'),
    create('doc', 'Write the note.'), ...ready('Claimed completion without a note.'),
    ...approve('Premature verdict.'),
    ...decide('review', 'repair', 'The note is still missing.'),
    ...decide('manage', 'blocked', 'Measurement source unavailable.'),
  ], 'blocked');
  expect(receipt(requests[1]!)).toMatchObject({ success: false });
  expect(existsSync(join(f.root, 'forbidden.txt'))).toBe(false);
  for (const index of [2, 7]) expect(receipt(requests[index]!)).toMatchObject({
    success: false, error: 'Record validation failed.',
  });
  expect(text(requests[7]!)).toContain('must be updated');
  const correction = requests.filter(r => r.agentName === 'reviewer')[2]!;
  expect(receipt(correction)).toMatchObject({ success: false });
  expect(JSON.stringify(receipt(correction))).toContain('descendant');
  expect(f.record('review.md')!.accepted).toMatchObject({ source_version: 1, content: 'The note is still missing.' });
});

it('rewrites a stale review, accepts the pending diversion, and reassesses through Manager and fresh design', async () => {
  f = scriptedWorkflowFixture('lean', [], 'Assess whether the supplied sample is conclusive.');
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
  f = scriptedWorkflowFixture('lean', [], 'Verify the supplied example.');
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
  f = scriptedWorkflowFixture('lean', [], 'Assess the recorded reading against the required threshold.', {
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

it('interrupts before approval, requests only design review, then stops after an effect and resumes without replay', async () => {
  const settled = 'card-a';
  const interrupted = 'card-b';
  const notice = 'Verification must cover the actual destination.';
  f = scriptedWorkflowFixture('lean', [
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
