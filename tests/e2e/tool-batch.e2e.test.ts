import { expect, it, jest } from '@jest/globals';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { MemoryCandidateAvailability } from '../../src/agents/candidate-availability.js';
import { InvocationService } from '../../src/agents/invocation-service.js';
import { createInvocationServiceProvider } from '../../src/application/invocation-service-provider.js';
import { resolveSystemTemplate } from '../../src/config/system-templates/registry.js';
import { NO_FRESHNESS_EFFECTS } from '../../src/contracts/index.js';
import { readConversation } from '../../src/persistence/conversation-file.js';
import { readProviderExchangeEntries } from '../../src/persistence/provider-exchange-log.js';
import { createObservedCollections } from '../../src/retrieval/index.js';
import { createSupervisorRuntimeApi } from '../../src/runtime/actors/supervisor-runtime-api.js';
import { bindRuntimeWorkflows, compileProjectWorkflows } from '../../src/runtime/card-process/card-process-config.js';
import { RuntimeGate } from '../../src/runtime/runtime-gate.js';
import { CardService, initProjectTree } from '../helpers/canonical-project.js';
import { TEST_SAIVAGE_CONFIG } from '../helpers/test-saivage-config.js';
import { testAutonomousCompaction } from '../helpers/llm-test-helpers.js';
import { invocationProviderRegistry } from '../helpers/invocation-provider-fixture.js';
import { offeredToolNames, waitFor, type ChatCompletionRequest } from '../helpers/production-composition-e2e.js';
import { testApplicationFatalPort } from '../helpers/test-application-fatal-port.js';
import { cleanupTestProcessRunners, createTestProcessRunner } from '../helpers/test-process-runner.js';
import { TEST_SELECTED_CONFIG_PATH } from '../helpers/workspace-selected-config.js';

// Keep real tools and child record acceptance, but no extra parent record or assessment turns.
const config = structuredClone(TEST_SAIVAGE_CONFIG);
config.card_types.project.workflow = {
  format_version: 7, notification_recipient: 'planner',
  entries: {
    BACKLOG: { node: 'plan' }, CHANGED: { node: 'plan' }, BLOCKED: { node: 'plan' },
    STOPPED: { node: 'plan', prompt: { reference: 'stopped-recovery', compactable: true } },
  },
  nodes: {
    plan: {
      execution: {
        kind: 'agent', agent: 'planner', prompt: { reference: 'specialized-plan', compactable: true },
        correction_prompt: { reference: 'correct-plan-result', compactable: true },
      },
      records: {},
      edges: {
        done: { target: { terminal: 'DONE', promote: 'current', export_records: [] } },
        blocked: { target: { terminal: 'BLOCKED', promote: 'current', export_records: [] } },
      },
    },
  },
};
const compiled = compileProjectWorkflows(config, { defaultPromptRoot: resolveSystemTemplate('classic-typed').promptRoot });
const candidate = { provider: 'test', account: null, model: 'test-model' };
const parent = 'agent:planner:project';
const child = 'agent:executor:card-a';
const delayMs = 10;
type Scenario = 'done' | 'dependent' | 'blocked' | 'cancel';

function call(id: string, name: string, args: object) {
  return { id, type: 'function', function: { name, arguments: JSON.stringify(args) } };
}
const segment = [
  call('a', 'read', { path: 'a.txt' }),
  call('b', 'grep', { path: 'b.txt', pattern: 'needle' }),
  call('x', 'activate_card', { card_id: 'card-a', instructions: 'Complete the scoped task.' }),
  call('c', 'read', { path: 'c.txt' }),
  call('d', 'read', { path: 'd.txt' }),
];

async function sample(scenario: Scenario, batch: boolean) {
  const projectRoot = mkdtempSync(join(tmpdir(), 'tool-batch-'));
  initProjectTree(projectRoot, compiled);
  for (const [file, text] of Object.entries({ a: 'alpha', b: 'needle', c: 'charlie', d: 'next=e.txt', e: 'echo' })) {
    writeFileSync(join(projectRoot, `${file}.txt`), text);
  }
  const cards = new CardService(projectRoot, undefined, undefined, compiled);
  const x = cards.create({ type: 'doc', parent: 'project', title: 'X', bootstrap_content: 'Task', created_by: 'planner' });
  const registry = invocationProviderRegistry([candidate]);
  const { processRunner, runtimeProcessRootScope } = createTestProcessRunner(projectRoot);
  const supervisor = createSupervisorRuntimeApi({
    ...testAutonomousCompaction,
    workflows: bindRuntimeWorkflows(compiled, { resolveModels: () => [candidate] }, registry, 0.8, { internalAnalystEnabled: true }),
    retrieval: createObservedCollections(projectRoot), fatalPort: testApplicationFatalPort,
    runtimeGate: new RuntimeGate(), selectedConfigPath: TEST_SELECTED_CONFIG_PATH, projectRoot,
    actorStore: cards, conversations: { projectRoot }, freshness: NO_FRESHNESS_EFFECTS,
    processRunner, runtimeProcessRootScope, promptTemplates: { render: () => ({ text: 'fixture' }) },
    provider: createInvocationServiceProvider(new InvocationService({
      projectRoot, registry, candidateAvailability: new MemoryCandidateAvailability(), freshness: NO_FRESHNESS_EFFECTS,
    }), projectRoot),
  });
  const cancel = scenario === 'cancel';
  const blocked = scenario === 'blocked';
  const outcome = blocked ? 'blocked' : 'done';
  const terminal = call('answer', 'emit_result', { outcome, summary: 'Settled.' });
  const executed = segment.slice(0, cancel ? 2 : blocked ? 3 : 5);
  const turns = batch ? [segment] : segment.slice(0, cancel || blocked ? 3 : 5).map(slot => [slot]);
  const childTurns = [
    [call('status', 'write', { path: 'record:///status.md?card=card-a', content: 'Child status.' })],
    [terminal],
  ];
  const requests: ChatCompletionRequest[] = [];
  const sends = { parent: 0, child: 0, summary: 0 };
  let childStart = 0;
  let childEnd = 0;
  let held = false;
  const start = cards.setStatus.bind(cards);
  let beforeChild: string[] = [];
  jest.spyOn(cards, 'setStatus').mockImplementation((id, status) => {
    if (id === x.id && status === 'running') {
      beforeChild = readConversation(projectRoot, parent).sourceRows
        .filter(row => row.kind === 'tool_result').map(row => row.tool_call_id!);
      childStart = performance.now();
    }
    return start(id, status);
  });
  const commit = cards.commitActivationOutcome.bind(cards);
  jest.spyOn(cards, 'commitActivationOutcome').mockImplementation((...args) => {
    const result = commit(...args);
    if (args[0] === x.id) childEnd = performance.now();
    return result;
  });
  const transport = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    const body = JSON.parse(String(init!.body)) as ChatCompletionRequest;
    const names = offeredToolNames(body);
    const owner = names.includes('activate_card') ? 'parent' : names.includes('emit_result') ? 'child' : 'summary';
    const n = sends[owner]++;
    if (owner === 'parent') requests.push(body);
    await delay(delayMs);
    if (owner === 'child' && cancel) {
      held = true;
      const signal = init!.signal!;
      return new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    }
    if (owner === 'parent' && n === turns.length) {
      if (scenario === 'dependent' && body.messages.at(-1)?.tool_call_id === 'd') {
        const path = /next=(\w+\.txt)/.exec(body.messages.at(-1)!.content)?.[1];
        turns.push([call('e', 'read', { path })]);
      } else if (turns.at(-1)?.[0].id !== 'answer') turns.push([terminal]);
    }
    const tool_calls = owner === 'child' ? childTurns[n] : turns[n];
    if (!tool_calls || owner === 'summary') return new Response('{}', { status: 400 });
    return Response.json({ choices: [{ message: { content: null, tool_calls }, finish_reason: 'tool_calls' }] });
  });
  try {
    const begin = performance.now();
    expect((await supervisor.startProject()).started).toBe(true);
    await waitFor(() => held || supervisor.getStatus().status === 'stopped', 'batch settlement');
    if (held) await supervisor.stopProject();
    const end = performance.now();
    const rows = readConversation(projectRoot, parent);
    const results = rows.sourceRows.filter(row => row.kind === 'tool_result');
    const childRows = readConversation(projectRoot, child).sourceRows;
    const exchanges = ([parent, child] as const).flatMap(id => readProviderExchangeEntries(projectRoot, id));
    const retries = exchanges.filter(entry => entry.data.attempt_index > 0).length;
    const rejected = [...rows.sourceRows, ...childRows].filter(row => row.kind === 'model_issue').length;
    const expectedParent = (batch ? 1 : blocked || cancel ? 3 : 5) + Number(!cancel) + Number(scenario === 'dependent');
    const corrections = [...rows.sourceRows, ...childRows].filter(row => row.kind === 'model_repair').length;
    expect({ sends, retries, corrections, rejected }).toEqual({
      sends: { parent: expectedParent, child: cancel ? 1 : 2, summary: 0 }, retries: 0, corrections: 0, rejected: 0,
    });
    expect(transport).toHaveBeenCalledTimes(sends.parent + sends.child);
    expect(childStart).toBeGreaterThan(begin);
    expect(beforeChild).toEqual(['a', 'b']);
    expect(held).toBe(cancel);
    const ids = executed.map(slot => slot.id);
    if (scenario === 'dependent') ids.push('e');
    expect(results.slice(0, ids.length).map(row => row.tool_call_id)).toEqual(ids);
    for (const row of results.slice(0, ids.length)) expect(JSON.parse(row.content).success).toBe(true);
    if (cancel) {
      expect(supervisor.getStatus().status).toBe('stopped');
      expect(rows.outstandingCalls.map(slot => slot.toolCallId)).toEqual(batch ? ['x', 'c', 'd'] : ['x']);
      expect(results).toHaveLength(2);
      expect(childRows.some(row => row.kind === 'tool_call')).toBe(false);
    } else {
      expect(childEnd).toBeGreaterThan(childStart);
      expect(cards.read('project')!.lifecycle.status).toBe(outcome);
      expect(cards.read(x.id)!.lifecycle.status).toBe(outcome);
      expect(childRows.filter(row => row.kind === 'tool_result').map(row => row.tool_call_id)).toEqual(['status', 'answer']);
      expect(cards.readRecordCurrent(x.id, 'status.md')).toMatchObject({
        kind: 'found', value: { projection: { state: 'closed', accepted: { content: 'Child status.' } } },
      });
      expect(JSON.parse(results[2].content).data.outcome).toBe(outcome);
      expect(results.find(row => row.tool_call_id === 'a')!.content).toContain('alpha');
      expect(results.find(row => row.tool_call_id === 'b')!.content).toContain('needle');
      if (!blocked) {
        expect(results[3].content).toContain('charlie');
        expect(results[4].content).toContain('next=e.txt');
        if (scenario === 'dependent') expect(results[5].content).toContain('echo');
      }
      expect(rows.outstandingCalls).toHaveLength(0);
      const skipped = batch && blocked ? ['c', 'd'] : [];
      expect(results.map(row => row.tool_call_id)).toEqual([...ids, ...skipped, 'answer']);
      expect(results.filter(row => row.context_policy.kind === 'tool_result' &&
        row.context_policy.settlement_origin === 'rejected_before_execution').map(row => row.tool_call_id)).toEqual(skipped);
      if (batch) {
        expect(requests[0]).toMatchObject({ parallel_tool_calls: true });
        const replay = requests[1].messages.slice(-6);
        expect(replay[0]).toMatchObject({ role: 'assistant', tool_calls: segment });
        expect(replay.slice(1).map(message => message.tool_call_id)).toEqual(segment.map(slot => slot.id));
      }
    }
    return {
      wallMs: Math.round(end - begin), childMs: Math.round((childEnd || end) - childStart),
      sends, retries, corrections, rejected, outcome: cancel ? 'cancelled' : outcome,
      resultBytes: results.slice(0, ids.length).map(row => Buffer.byteLength(row.content)),
    };
  } finally {
    transport.mockRestore();
    await cleanupTestProcessRunners(projectRoot);
    rmSync(projectRoot, { recursive: true, force: true });
  }
}

it.each(['done', 'dependent', 'blocked', 'cancel'] as const)('compares native parent/child turns: %s', async scenario => {
  const single = [];
  const batch = [];
  for (let round = 0; round < 4; round++) {
    const first = await sample(scenario, round % 2 === 1);
    const second = await sample(scenario, round % 2 === 0);
    expect(first.resultBytes).toEqual(second.resultBytes);
    if (!round) continue;
    single.push(round % 2 ? second : first);
    batch.push(round % 2 ? first : second);
  }
  function report(samples: Awaited<ReturnType<typeof sample>>[]) {
    const median = (key: 'wallMs' | 'childMs') => samples.map(s => s[key]).sort((a, b) => a - b)[1];
    return { samples, medianWallMs: median('wallMs'), medianChildMs: median('childMs') };
  }
  process.stdout.write(`tool-batch ${JSON.stringify({ scenario, delayMs, warmupPairs: 1, single: report(single), batch: report(batch) })}\n`);
}, 90_000);
