import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { TEST_SELECTED_CONFIG_PATH } from '../helpers/workspace-selected-config.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { LlmCompleteResult, ProviderTurnCompletion } from '../../src/contracts/index.js';
import { CardService } from '../helpers/canonical-project.js';
import { testAutonomousCompaction } from '../helpers/llm-test-helpers.js';
import { readConversation } from '../../src/persistence/conversation-file.js';
import type { LlmInvocationInput } from '../../src/runtime/actors/llm-invocation.js';
import { createSupervisorRuntimeApi } from '../../src/runtime/actors/supervisor-runtime-api.js';
import { createObservedCollections } from '../../src/retrieval/index.js';
import { ManagedProcessGroupRegistry } from '../../src/runtime/managed-process-group-registry.js';
import { ProcessRunner } from '../../src/runtime/process-runner.js';
import { testApplicationFatalPort } from '../helpers/test-application-fatal-port.js';
import { selectLinkedRunningChain } from '../../src/runtime/running-card-chain.js';
import { initProjectTree } from '../helpers/canonical-project.js';
import {
  scriptedAdmissionProvider,
} from '../helpers/llm-test-helpers.js';
import { RuntimeGate } from '../../src/runtime/runtime-gate.js';

const roots: string[] = [];
afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true });
});

function complete(result: LlmCompleteResult): ProviderTurnCompletion {
  return { result, chatFinishControl: 'absent', provider_exchanges: [] };
}
function tool(id: string, name: string, args: object): LlmCompleteResult {
  return {
    kind: 'tool_calls',
    tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }],
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
async function settleWithin(promise: Promise<void>, label: string): Promise<void> {
  let timer!: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out waiting for ${label}.`)), 2_000);
  });
  try {
    await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

type RuntimeOwnership = {
  activationOwners: Map<string, { readonly cardId: string }>;
};

function runtime(
  projectRoot: string,
  cards: CardService,
  processRunner: ProcessRunner,
  runtimeProcessRootScope: import('../../src/runtime/managed-process-group-registry.js').ManagedProcessScope,
  provider: import('../../src/runtime/actors/llm-actor.js').LLMProviderPort,
): ReturnType<typeof createSupervisorRuntimeApi> {
  return createSupervisorRuntimeApi({
    selectedConfigPath: TEST_SELECTED_CONFIG_PATH,
    retrieval: createObservedCollections(projectRoot),
    fatalPort: testApplicationFatalPort,
    ...testAutonomousCompaction,
    runtimeGate: new RuntimeGate(),
    projectRoot,
    actorStore: cards,
    provider,
    conversations: { projectRoot },
    freshness: { runtimeChanged() {}, agentMembershipChanged() {} },
    processRunner,
    runtimeProcessRootScope,
    promptTemplates: { render: () => ({ text: 'test prompt' }) },
  });
}

describe('explicit child activation E2E', () => {
  it('runs and returns the later child while the earlier sibling stays backlog and the Run remains open', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-explicit-child-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const cards = new CardService(projectRoot);
    const child = (title: string) => cards.create({
      type: 'doc', parent: 'project', title, bootstrap_content: 'Complete only when expressly selected.', created_by: 'planner',
    });
    const earlier = child('Earlier');
    const later = child('Later');
    expect(cards.listChildren('project')).toEqual([earlier.id, later.id]);
    const entered = deferred<void>();
    const allowWrite = deferred<void>();
    const wrote = deferred<void>();
    const allowDone = deferred<void>();
    const returned = deferred<void>();
    const releasePlanner = deferred<void>();
    let plannerCalls = 0;
    let executorCalls = 0;
    let activationReceipt: unknown;
    const providerCall = jest.fn(async (input: LlmInvocationInput): Promise<ProviderTurnCompletion> => {
      if (input.sessionId === 'agent:planner:project') {
        if (++plannerCalls === 1) return complete(tool('activate-later', 'activate_card', {
          card_id: later.id, instructions: 'Complete this bounded child only.',
        }));
        if (plannerCalls !== 2) throw new Error('Unexpected follow-up Planner call');
        const row = input.providerConversation.messages.find(
          (message) => message.kind === 'tool_result' && message.tool_call_id === 'activate-later',
        );
        activationReceipt = row && JSON.parse(row.content);
        returned.resolve();
        await releasePlanner.promise;
        throw new Error('End of disposable Planner fixture');
      }
      if (input.sessionId === `agent:executor:${later.id}`) {
        if (++executorCalls === 1) {
          entered.resolve();
          await allowWrite.promise;
          return complete(tool('write-later', 'write', { path: `record:///status.md?card=${later.id}`, content: 'Later child verified.' }));
        }
        if (executorCalls !== 2) throw new Error('Unexpected Executor call');
        wrote.resolve();
        await allowDone.promise;
        return complete(tool('done-later', 'emit_result', { outcome: 'done', summary: 'Later child complete.' }));
      }
      throw new Error(`Unexpected provider session '${input.sessionId}'.`);
    });
    const registry = new ManagedProcessGroupRegistry();
    const scope = registry.createContainerScope(registry.rootScope, 'runtime-cards');
    const runner = new ProcessRunner(projectRoot, registry, testApplicationFatalPort);
    const supervisor = runtime(projectRoot, cards, runner, scope, scriptedAdmissionProvider(providerCall));
    const ownership = supervisor as unknown as RuntimeOwnership;
    try {
      expect(await supervisor.startProject()).toMatchObject({ started: true });
      await settleWithin(entered.promise, 'later Executor entry');
      expect(selectLinkedRunningChain(cards).map(({ id }) => id)).toEqual(['project', later.id]);
      expect(supervisor.getStatus().currentCardId).toBe(later.id);
      expect([...ownership.activationOwners.keys()]).toEqual(['project', later.id]);
      expect(cards.read(earlier.id)).toEqual(earlier);
      allowWrite.resolve();
      await settleWithin(wrote.promise, 'later record write');
      expect(cards.readRecordCurrent(later.id, 'status.md')).toMatchObject({
        kind: 'found', value: { projection: { draft: { content: 'Later child verified.' } } },
      });
      allowDone.resolve();
      await settleWithin(returned.promise, 'return to the selecting Planner');
      expect(activationReceipt).toMatchObject({ success: true });
      expect(cards.read(later.id)).toMatchObject({ lifecycle: { status: 'done', result: { summary: 'Later child complete.' } } });
      expect(cards.readRecordCurrent(later.id, 'status.md')).toMatchObject({
        kind: 'found', value: { projection: { accepted: { content: 'Later child verified.' } } },
      });
      expect([...ownership.activationOwners.keys()]).toEqual(['project']);
      expect(selectLinkedRunningChain(cards).map(({ id }) => id)).toEqual(['project']);
      expect(supervisor.getStatus()).toMatchObject({ status: 'running', currentCardId: 'project' });
      expect(cards.read(earlier.id)).toEqual(earlier);
      expect(readConversation(projectRoot, `agent:executor:${earlier.id}`).physicalRows).toEqual([]);
      expect(providerCall.mock.calls.map(([input]) => input.sessionId)).toEqual([
        'agent:planner:project', `agent:executor:${later.id}`, `agent:executor:${later.id}`, 'agent:planner:project',
      ]);
    } finally {
      allowWrite.resolve(); allowDone.resolve(); releasePlanner.resolve();
      await supervisor.cleanupForApplicationStop();
    }
  }, 15_000);
});
