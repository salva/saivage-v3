import { TEST_SAIVAGE_CONFIG } from '../helpers/test-saivage-config.js';
import { typedPromptRoot } from '../helpers/system-template-config.js';
import { compileProjectWorkflows, bindRuntimeWorkflows } from '../../src/runtime/card-process/card-process-config.js';
import { ModelRouter } from '../../src/agents/model-router.js';
import { ProviderRegistry } from '../../src/agents/provider.js';
import { TEST_SELECTED_CONFIG_PATH } from '../helpers/workspace-selected-config.js';
import { transitionText } from '../helpers/transition-presentation.js';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { currentConversationSegmentPath } from '../helpers/current-conversation-segment-path.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { LlmCompleteResult, ProviderTurnCompletion } from '../../src/contracts/index.js';
import { CardService } from '../helpers/canonical-project.js';
import { testAutonomousCompaction as compaction } from '../helpers/llm-test-helpers.js';
import { readConversation } from '../../src/persistence/conversation-file.js';
import { workflowResult } from '../helpers/workflow-result.js';
import { ManagedProcessGroupRegistry } from '../../src/runtime/managed-process-group-registry.js';
import { ProcessRunner } from '../../src/runtime/process-runner.js';
import { testApplicationFatalPort } from '../helpers/test-application-fatal-port.js';
import type { LLMProviderPort } from '../../src/runtime/actors/llm-actor.js';
import type { LlmInvocationInput } from '../../src/runtime/actors/llm-invocation.js';
import { createSupervisorRuntimeApi } from '../../src/runtime/actors/supervisor-runtime-api.js';
import { createObservedCollections } from '../../src/retrieval/index.js';
import { initProjectTree as initialize } from '../helpers/canonical-project.js';
import {
  scriptedAdmissionProvider,
} from '../helpers/llm-test-helpers.js';
import { RuntimeGate } from '../../src/runtime/runtime-gate.js';
import type { AgentMembershipFreshnessTarget } from '../../src/contracts/index.js';
import { appendActivationMarker } from '../../src/runtime/actors/conversation-session.js';
import {
  appendLlmTurnToolCallBatch,
  type InvocationResultPolicy,
} from '../../src/runtime/actors/llm-delivery-log.js';
import { canonicalJson, type CardConversationSessionId } from '../../src/schemas/index.js';
import { sha256Hex } from '../../src/schemas/index.js';
import { OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE } from '../../src/tools/invocation.js';
import { BoundAgentToolSet } from '../../src/tools/runtime-tool-catalog.js';
import { cardHeadFile } from '../../src/persistence/layout.js';

const REVIEW_SUMMARY = 'Add explicit remediation evidence before approval.';
const FEEDBACK_HANDOFF = transitionText('review', 'revision_required',
  ['record:///review.md?card=project&v=1'], 'Add explicit remediation evidence before approval.') + '\n\n';
const config = structuredClone(TEST_SAIVAGE_CONFIG);
delete config.agents.reviewer!.project_descendant_delivery;
const TEST_WORKFLOWS = compileProjectWorkflows(config, { defaultPromptRoot: typedPromptRoot });
const registry = new ProviderRegistry(config);
const testAutonomousCompaction = { ...compaction, workflows: bindRuntimeWorkflows(TEST_WORKFLOWS,
  new ModelRouter(registry), registry, config.compaction.context_utilization_fraction, { internalAnalystEnabled: true }) };
const initProjectTree = (root: string) => initialize(root, TEST_WORKFLOWS);
const FEEDBACK_PROMPT = TEST_WORKFLOWS.cardTypes
  .get('project')!
  .processPrompts.get('specialized-review-to-plan' as never)!.text;
const REVISED_EVIDENCE = 'Revised remediation evidence addressing the concrete review.';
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

const READ_POLICY: InvocationResultPolicy = (() => {
  const resultPolicyTemplateBytes = canonicalJson(OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE);
  return Object.freeze({
    resultPolicyTemplate: OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE,
    resultPolicyTemplateBytes,
    resultPolicyTemplateSha256: sha256Hex(resultPolicyTemplateBytes),
  });
})();

function seedFinalUnmatchedRead(
  projectRoot: string,
  sessionId: CardConversationSessionId,
  inputId: string,
  callId: string,
): void {
  appendActivationMarker({ projectRoot }, sessionId, {
    event: 'activation_open',
    instructions: { kind: 'unavailable', reason: 'not_recorded' },
    agent_name: sessionId.split(':')[1]!,
    card_id: sessionId.split(':')[2]!,
    input_id: inputId,
  });
  appendLlmTurnToolCallBatch(
    { projectRoot },
    { inputId, sessionId, agentName: sessionId.split(':')[1] } as never,
    [{ toolCall: {
      id: callId,
      type: 'function',
      function: { name: 'read', arguments: JSON.stringify({ path: 'work:///' }) },
    }, resultPolicy: READ_POLICY }],
  );
}

async function waitUntil(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error('condition not reached');
}

describe('reviewer rework completion E2E', () => {
  it.each(['empty', 'card', 'record'] as const)(
    'composes exact selected subtree context and freshly accepts only the %s baseline',
    async (change) => {
      const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-reviewer-projection-e2e-'));
      roots.push(projectRoot);
      initProjectTree(projectRoot);
      const cards = new CardService(projectRoot, undefined, undefined, TEST_WORKFLOWS);
      const create = (parent: string, type: 'goal' | 'doc', title: string) => cards.create({
        parent, type, title, bootstrap_content: `Deliver ${title}.`, created_by: 'planner',
      });
      const descendants: Array<{ id: string; type: string; title: string }> = [];
      if (change !== 'empty') {
        const sibling = create('project', 'doc', 'First displayed sibling');
        const branch = create('project', 'goal', 'Branch with nested evidence');
        const nested = create(branch.id, 'doc', 'Nested completed work');
        const removed = create('project', 'goal', 'Tombstoned branch');
        create(removed.id, 'doc', 'Hidden nested work');
        cards.deleteSubtrees([removed.id], 'analyst');
        for (const card of [nested, branch, sibling]) {
          cards.setStatus(card.id, 'running');
          cards.commitActivationOutcome(card.id, {
            status: 'done', summary: `${card.title} complete.`,
            result: workflowResult('DONE', `${card.title} complete.`),
          }, '2026-07-17T00:00:00.000Z');
        }
        for (const card of [sibling, nested]) {
          cards.acceptRecord(card.id, 'status.md', `${card.title} evidence.`, { kind: 'agent', agent: 'executor' });
        }
        // Known fixture preorder, not the inspection/formatting implementation under test.
        descendants.push(sibling, branch, nested);
      }
      const expectedContext = () => {
        const stamp = (id: string) => {
          const head = JSON.parse(readFileSync(cardHeadFile(projectRoot, id), 'utf8'));
          return `revision ${cards.read(id)!.version_seq}, head ${head.head_id}`;
        };
        const recordReference = (id: string, filename: string) => {
          const result = cards.readRecordCurrent(id, filename);
          if (result.kind !== 'found' || !result.value.projection?.accepted) return `${filename}=missing`;
          const accepted = result.value.projection.accepted;
          return `record:///${filename}?card=${id}&v=${accepted.source_version} (entry ${accepted.source_entry_id})`;
        };
        return `Reviewed card project: ${stamp('project')}\nDescendant work:\n${
          descendants.length ? descendants.map((card) =>
            `- ${card.id} (${card.type}, done, ${stamp(card.id)}): ${card.title}; ${
              recordReference(card.id, 'status.md')
            }, ${recordReference(card.id, 'brief.md')}`,
          ).join('\n') : '(none)'
        }`;
      };
      const reviewerSession = 'agent:reviewer:project' as const;
      let plannerCalls = 0;
      let reviewerCalls = 0;
      let initialContext = '';
      let refreshedContext = '';
      const observedContexts: string[] = [];
      const discard = jest.spyOn(cards, 'discardRecord');
      const reopen = jest.spyOn(cards, 'openRecord');
      const providerTurn = jest.fn(async (input: LlmInvocationInput) => {
        if (input.agentName === 'planner') {
          plannerCalls += 1;
          if (plannerCalls === 1) return complete(tool('projection-status', 'write', {
            path: 'record:///status.md?card=project', content: 'All selected work is complete.',
          }));
          if (plannerCalls === 2) return complete(tool('projection-admit', 'emit_result', {
            outcome: 'admit_review', summary: 'Inspect completed work.',
          }));
          if (plannerCalls === 3) return complete(tool('projection-objective-status', 'write', { path: 'record:///status.md?card=project', content: 'Full finite assigned objective reconciled with current independent review record:///review.md?card=project&v=1; no outstanding obligation.' }));
          if (plannerCalls === 4) return complete(tool('projection-objective-done', 'emit_result', { outcome: 'complete_reviewed', summary: 'Objective fulfilled under applicable review.' }));
          throw new Error(`Unexpected Planner call ${plannerCalls}.`);
        }
        reviewerCalls += 1;
        const contexts = input.providerConversation.messages.filter(
          (row) => row.kind === 'text' && row.role === 'user' &&
            row.content.startsWith('Reviewed card project:'),
        ).map((row) => row.content);
        if (reviewerCalls === 1) {
          initialContext = expectedContext();
          expect(contexts).toEqual([initialContext]);
          observedContexts.push(initialContext);
          expect(readConversation(projectRoot, reviewerSession).sourceRows.filter(
            (row) => row.kind === 'text' && row.role === 'user' && row.content === initialContext,
          )).toHaveLength(1);
          return complete(tool('projection-review-initial', 'write', {
            path: 'record:///review.md?card=project', content: 'Initial review draft.',
          }));
        }
        if (reviewerCalls === 2) {
          if (change === 'card') {
            const descendant = descendants[0]!;
            cards.setStatus(descendant.id, 'changed');
            descendant.title = 'Revised completed sibling';
            cards.editCard(descendant.id, { title: descendant.title }, 'planner');
            cards.setStatus(descendant.id, 'running');
            cards.commitActivationOutcome(descendant.id, {
              status: 'done', summary: 'Revised sibling complete.',
              result: workflowResult('DONE', 'Revised sibling complete.'),
            }, '2026-07-17T00:00:01.000Z');
          } else if (change === 'record') {
            const id = descendants[0]!.id;
            cards.acceptRecord(id, 'status.md', 'New independently accepted evidence.', { kind: 'agent', agent: 'executor' });
          }
          if (change !== 'empty') {
            refreshedContext = expectedContext();
            expect(refreshedContext).not.toBe(initialContext);
            discard.mockClear();
            reopen.mockClear();
          }
          return complete(tool('projection-review-first-result', 'emit_result', {
            outcome: 'approved', summary: 'Initial approval attempt.',
          }));
        }
        if (reviewerCalls === 3 && change !== 'empty') {
          expect(contexts).toEqual([initialContext, refreshedContext]);
          observedContexts.push(refreshedContext);
          const rejected = input.providerConversation.messages.find(
            (row) => row.kind === 'tool_result' && row.tool_call_id === 'projection-review-first-result',
          );
          expect(JSON.parse(rejected!.content)).toMatchObject({
            success: false, error: 'Review context is stale: reviewed subtree or included records changed during review.',
          });
          expect(discard).toHaveBeenCalledWith('project', 'review.md');
          expect(reopen).toHaveBeenCalledWith('project', 'review.md');
          expect(discard.mock.invocationCallOrder[0]).toBeLessThan(reopen.mock.invocationCallOrder[0]!);
          expect(cards.readRecordCurrent('project', 'review.md')).toMatchObject({
            kind: 'found', value: { projection: { state: 'open', accepted: null, draft: { content: '' } } },
          });
          expect(readConversation(projectRoot, reviewerSession).sourceRows.filter(
            (row) => row.kind === 'text' && row.role === 'user' && row.content === refreshedContext,
          )).toHaveLength(1);
          return complete(tool('projection-review-refreshed', 'write', {
            path: 'record:///review.md?card=project', content: 'Fresh review of changed evidence.',
          }));
        }
        if (reviewerCalls === 4 && change !== 'empty') return complete(
          tool('projection-review-fresh-result', 'emit_result', {
            outcome: 'approved', summary: 'Fresh approval.',
          }),
        );
        throw new Error(`Unexpected Reviewer call ${reviewerCalls}.`);
      });
      const processRegistry = new ManagedProcessGroupRegistry();
      const runtime = createSupervisorRuntimeApi({
        retrieval: createObservedCollections(projectRoot),
        fatalPort: testApplicationFatalPort, ...testAutonomousCompaction,
        runtimeGate: new RuntimeGate(), selectedConfigPath: TEST_SELECTED_CONFIG_PATH, projectRoot, actorStore: cards,
        provider: scriptedAdmissionProvider(providerTurn), conversations: { projectRoot },
        freshness: { runtimeChanged() {}, agentMembershipChanged() {} },
        processRunner: new ProcessRunner(projectRoot, processRegistry, testApplicationFatalPort),
        runtimeProcessRootScope: processRegistry.createContainerScope(processRegistry.rootScope, 'runtime-cards'),
        promptTemplates: { render: () => ({ text: 'test prompt' }) },
      });
      try {
        expect((await runtime.startProject()).started).toBe(true);
        await waitUntil(() => runtime.getStatus().status === 'stopped');
        expect(cards.read('project')).toMatchObject({ lifecycle: {
          status: 'done', result: { summary: change === 'empty' ? 'Initial approval attempt.' : 'Fresh approval.' },
        } });
        expect(reviewerCalls).toBe(change === 'empty' ? 2 : 4);
        expect(observedContexts).toEqual(change === 'empty' ? [initialContext] : [initialContext, refreshedContext]);
        expect(cards.readRecordCurrent('project', 'review.md')).toMatchObject({
          kind: 'found', value: { projection: { state: 'closed', accepted: {
            content: change === 'empty' ? 'Initial review draft.' : 'Fresh review of changed evidence.',
            author: { kind: 'card-agent', agent: 'reviewer', card_id: 'project' },
          } } },
        });
        const history = cards.readRecordHistory('project', 'review.md');
        expect(history.kind === 'found' && history.value.catalog.versions).toHaveLength(1);
      } finally {
        discard.mockRestore();
        reopen.mockRestore();
      }
    }, 30_000,
  );

  it.each(['continue', 'clean'] as const)(
    'checks %s/updated against review entry after stale draft discard over accepted v1',
    async (mode) => {
      const local = structuredClone(config);
      const requirement = local.card_types.project!.workflow.nodes.review!.records['review.md']!;
      requirement.mode = mode;
      expect(requirement.gate).toBe('updated');
      const compiled = compileProjectWorkflows(local, { defaultPromptRoot: typedPromptRoot });
      const providers = new ProviderRegistry(local);
      const workflows = bindRuntimeWorkflows(compiled, new ModelRouter(providers), providers,
        local.compaction.context_utilization_fraction, { internalAnalystEnabled: true });
      const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-review-refresh-'));
      roots.push(projectRoot);
      initialize(projectRoot, compiled);
      const cards = new CardService(projectRoot, undefined, undefined, compiled);
      const child = cards.create({
        parent: 'project', type: 'doc', title: 'Reviewed child',
        bootstrap_content: 'Complete the child.', created_by: 'planner',
      });
      cards.setStatus(child.id, 'running');
      cards.commitActivationOutcome(child.id, {
        status: 'done', summary: 'Child complete.', result: workflowResult('DONE', 'Child complete.'),
      }, '2026-07-17T00:00:00.000Z');
      const replaceStatus = (content: string) => {
        const status = cards.acceptRecord(child.id, 'status.md', content, { kind: 'agent', agent: 'executor' });
        return `${status.acceptedVersionUrl} (entry ${status.accepted!.source_entry_id})`;
      };
      const originalPointer = replaceStatus('Original child evidence.');
      const prior = cards.acceptRecord('project', 'review.md', 'Earlier accepted review.',
        { kind: 'agent', agent: 'reviewer' });
      expect(prior).toMatchObject({
        state: 'closed', accepted: { source_version: 1, content: 'Earlier accepted review.' },
      });
      const review = () => {
        const read = cards.readRecordCurrent('project', 'review.md');
        if (read.kind !== 'found' || !read.value.projection) throw new Error('Missing review head.');
        return read.value.projection;
      };
      const prepared = mode === 'continue'
        ? { state: 'closed', draft: null, accepted: prior.accepted }
        : { state: 'open', draft: { content: '' }, accepted: prior.accepted };
      const session = 'agent:reviewer:project';
      const path = 'record:///review.md?card=project';
      const blocked = (id: string, summary: string) =>
        complete(tool(id, 'emit_result', { outcome: 'blocked', summary }));
      const secondSummary = 'Blocked after input refresh without another write.';
      const freshSummary = 'Blocked after writing a replacement review.';
      const freshContent = 'Replacement review of revised evidence.';
      let entry: ReturnType<typeof review>;
      let refreshedPointer: string;
      let plannerCalls = 0;
      let reviewerCalls = 0;
      const providerTurn = async (input: LlmInvocationInput) => {
        if (input.sessionId === 'agent:planner:project') {
          plannerCalls += 1;
          if (plannerCalls === 1) return complete(tool('status', 'write', {
            path: 'record:///status.md?card=project', content: 'Child ready for review.',
          }));
          if (plannerCalls === 2) return complete(tool('admit', 'emit_result', {
            outcome: 'admit_review', summary: 'Inspect child evidence.',
          }));
        }
        if (input.sessionId !== session) throw new Error(`Unexpected turn for ${input.sessionId}.`);
        reviewerCalls += 1;
        const messages = input.providerConversation.messages;
        const contexts = messages.filter((row) => row.kind === 'text' && row.role === 'user' &&
          row.content.startsWith('Reviewed card project:')).map((row) => row.content);
        if (reviewerCalls === 1) {
          entry = review();
          expect(entry).toMatchObject(prepared);
          expect(contexts).toEqual([expect.stringContaining(originalPointer)]);
          return complete(tool('draft', 'write', { path, content: 'Draft on original evidence.' }));
        }
        if (reviewerCalls === 2) {
          expect(review()).toMatchObject({
            state: 'open', draft: { content: 'Draft on original evidence.' }, accepted: prior.accepted,
          });
          refreshedPointer = replaceStatus('Revised child evidence.');
          expect(refreshedPointer).not.toBe(originalPointer);
          return blocked('stale', 'Blocked on original evidence.');
        }
        if (reviewerCalls === 3) {
          expect(contexts).toEqual([
            expect.stringContaining(originalPointer), expect.stringContaining(refreshedPointer),
          ]);
          expect(messages.some((row) => row.role === 'user' &&
            row.content.includes('Recreate required records and call emit_result again.'))).toBe(true);
          const refreshed = review();
          expect(refreshed).toMatchObject(prepared);
          expect(refreshed.headId).not.toBe(entry.headId);
          expect(refreshed.revision).toBeGreaterThan(entry.revision);
          return blocked('resubmit', secondSummary);
        }
        if (mode === 'clean' && reviewerCalls === 4) {
          expect(messages.some((row) => row.role === 'user' &&
            row.content.includes(`Required record '${path}' is missing, empty or document 0`))).toBe(true);
          return complete(tool('replacement', 'write', { path, content: freshContent }));
        }
        if (mode === 'clean' && reviewerCalls === 5) return blocked('fresh', freshSummary);
        throw new Error(`Unexpected Reviewer turn ${reviewerCalls}.`);
      };
      const processes = new ManagedProcessGroupRegistry();
      const runtime = createSupervisorRuntimeApi({
        ...compaction, workflows, projectRoot, actorStore: cards, selectedConfigPath: TEST_SELECTED_CONFIG_PATH,
        retrieval: createObservedCollections(projectRoot), fatalPort: testApplicationFatalPort,
        runtimeGate: new RuntimeGate(), provider: scriptedAdmissionProvider(providerTurn),
        conversations: { projectRoot }, freshness: { runtimeChanged() {}, agentMembershipChanged() {} },
        processRunner: new ProcessRunner(projectRoot, processes, testApplicationFatalPort),
        runtimeProcessRootScope: processes.createContainerScope(processes.rootScope, 'runtime-cards'),
        promptTemplates: { render: () => ({ text: 'test prompt' }) },
      });
      expect((await runtime.startProject()).started).toBe(true);
      await waitUntil(() => runtime.getStatus().status === 'stopped');

      const conversation = readConversation(projectRoot, session);
      expect(conversation.outstandingCalls).toHaveLength(0);
      const settlements = conversation.physicalRows.filter((row) => row.kind === 'tool_result')
        .map((row) => ({ id: row.tool_call_id, tool: row.tool, result: JSON.parse(row.content) }));
      const accepted = { success: true, data: { accepted: true } };
      expect(settlements).toMatchObject([
        { id: 'draft', tool: 'write', result: { success: true } },
        { id: 'stale', tool: 'emit_result', result: {
          success: false, error: 'Review context is stale: reviewed subtree or included records changed during review.',
        } },
        { id: 'resubmit', tool: 'emit_result', result: mode === 'continue' ? accepted :
          { success: false, error: 'Record validation failed.' } },
        ...(mode === 'clean' ? [
          { id: 'replacement', tool: 'write', result: { success: true } },
          { id: 'fresh', tool: 'emit_result', result: accepted },
        ] : []),
      ]);
      expect(plannerCalls).toBe(2);
      expect(reviewerCalls).toBe(mode === 'continue' ? 3 : 5);
      const version = mode === 'continue' ? 1 : 2;
      expect(cards.read('project')).toMatchObject({ lifecycle: {
        status: 'blocked', result: {
          kind: 'workflow-result', terminal: 'BLOCKED', node_id: 'review', outcome: 'blocked',
          summary: mode === 'continue' ? secondSummary : freshSummary,
          records: [{ name: 'review.md', url: `${path}&v=${version}`, version }],
        },
      } });
      expect(review()).toMatchObject({
        state: 'closed', draft: null,
        accepted: mode === 'continue' ? prior.accepted : { source_version: 2, content: freshContent },
      });
      const history = cards.readRecordHistory('project', 'review.md');
      expect(history.kind === 'found' && history.value.catalog.versions).toHaveLength(version);
    }, 30_000,
  );

  it('delivers durable review feedback through ordinary planner projection and completes after one rework', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-reviewer-rework-e2e-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const cards = new CardService(projectRoot, undefined, undefined, TEST_WORKFLOWS);
    const child = cards.create({
      type: 'doc',
      parent: 'project',
      title: 'Completed child',
      bootstrap_content: 'Complete the child.',
      created_by: 'planner',
    });
    cards.setStatus(child.id, 'running');
    cards.commitActivationOutcome(
      child.id,
      {
        status: 'done',
        summary: 'Child complete.',
        result: workflowResult('DONE', 'Child complete.'),
      },
      '2026-07-17T00:00:00.000Z',
    );
    const untouched = cards.create({
      type: 'doc',
      parent: 'project',
      title: 'Unselected child',
      bootstrap_content: 'Remain unselected.',
      created_by: 'planner',
    });
    cards.setStatus(untouched.id, 'cancelled');
    const oldReviewerInputId = '00000000-0000-4000-8000-000000000091';
    const oldReviewerCallId = 'old-reviewer-root-read';
    const reviewerSession = 'agent:reviewer:project' as const;
    const untouchedSession = `agent:executor:${untouched.id}` as const;
    seedFinalUnmatchedRead(projectRoot, reviewerSession, oldReviewerInputId, oldReviewerCallId);
    const reviewerPrefix = readConversation(projectRoot, reviewerSession).physicalRows;
    const reviewerBytePrefix = readFileSync(
      currentConversationSegmentPath(projectRoot, reviewerSession),
    );
    seedFinalUnmatchedRead(
      projectRoot,
      untouchedSession,
      '00000000-0000-4000-8000-000000000092',
      'unselected-read',
    );
    const untouchedBefore = readConversation(projectRoot, untouchedSession).physicalRows;

    let plannerCalls = 0;
    let reviewerCalls = 0;
    let remediationProjection: LlmInvocationInput['providerConversation'] | null = null;
    const providerTurn = jest.fn(async (input: LlmInvocationInput) => {
      if (input.agentName === 'planner') {
        plannerCalls += 1;
        if (plannerCalls === 1)
          return complete(
            tool('planner-write-initial', 'write', {
              path: 'record:///status.md?card=project',
              content: 'Initial completion evidence.',
            }),
          );
        if (plannerCalls === 2)
          return complete(
            tool('planner-done-initial', 'emit_result', {
              outcome: 'admit_review',
              summary: 'Initial submission.',
            }),
          );
        if (plannerCalls === 3) {
          remediationProjection = input.providerConversation;
          const feedbackRows = input.providerConversation.messages.filter(
            (row) =>
              row.role === 'user' &&
              row.kind === 'text' &&
              (row.content === FEEDBACK_HANDOFF || row.content === FEEDBACK_PROMPT),
          );
          if (feedbackRows.length !== 2)
            throw new Error(
              `Expected the projected reviewer handoff and configured prompt rows, received ${feedbackRows.length}.`,
            );
          return complete(
            tool('planner-write-revised', 'write', {
              path: 'record:///status.md?card=project',
              content: REVISED_EVIDENCE,
            }),
          );
        }
        if (plannerCalls === 4)
          return complete(
            tool('planner-done-revised', 'emit_result', {
              outcome: 'admit_review',
              summary: 'Concrete remediation complete.',
            }),
          );
        if (plannerCalls === 5) return complete(tool('rework-objective-status', 'write', { path: 'record:///status.md?card=project', content: `Full finite objective fulfilled after independently reviewed remediation under record:///review.md?card=project&v=2: ${REVISED_EVIDENCE}` }));
        if (plannerCalls === 6) return complete(tool('rework-objective-done', 'emit_result', { outcome: 'complete_reviewed', summary: 'Full objective reconciled with fresh independent acceptance.' }));
        throw new Error(`Unexpected planner provider call ${plannerCalls}.`);
      }

      reviewerCalls += 1;
      if (reviewerCalls === 1) {
        const descendants = input.providerConversation.messages.find(
          (row) => row.content.startsWith('Reviewed card project:') && row.content.includes('Descendant work:'),
        );
        expect(descendants?.content).toContain(`${child.id} (doc, done, revision `);
        expect(descendants?.content).toContain(child.title);
        expect(descendants?.content).toContain('head ');
        expect(readConversation(projectRoot, reviewerSession).sourceRows.some(
          (row) => row.kind === 'text' && row.role === 'user' && row.content === descendants?.content,
        )).toBe(true);
        const settled = input.providerConversation.messages.find(
          (row) => row.kind === 'tool_result' && row.tool_call_id === oldReviewerCallId,
        );
        if (!settled || JSON.parse(settled.content).data?.outcome_unknown !== true)
          throw new Error('Reviewer did not receive the prior uncertainty settlement.');
        return complete(tool('reviewer-read-root', 'read', { path: 'work:///' }));
      }
      if (reviewerCalls === 2) {
        const result = input.providerConversation.messages.find(
          (row) => row.kind === 'tool_result' && row.tool_call_id === 'reviewer-read-root',
        );
        if (
          !result ||
          JSON.parse(result.content).success !== true ||
          JSON.parse(result.content).data?.path !== 'work:///'
        )
          throw new Error('Reviewer work-root read did not settle successfully.');
        return complete(
          tool('reviewer-read-missing', 'read', { path: 'work:///missing-review-evidence.txt' }),
        );
      }
      if (reviewerCalls === 3) {
        const result = input.providerConversation.messages.find(
          (row) => row.kind === 'tool_result' && row.tool_call_id === 'reviewer-read-missing',
        );
        if (!result || JSON.parse(result.content).success !== false)
          throw new Error('Reviewer missing-file read was not an ordinary failed result.');
        return complete(
          tool('reviewer-write-rework', 'write', {
            path: 'record:///review.md?card=project',
            content: 'Rework required: add explicit remediation evidence.',
          }),
        );
      }
      if (reviewerCalls === 4)
        return complete(
          tool('reviewer-request-rework', 'emit_result', {
            outcome: 'revision_required',
            summary: REVIEW_SUMMARY,
          }),
        );
      if (reviewerCalls === 5) {
        const status = cards.readRecordCurrent('project', 'status.md');
        if (
          status.kind !== 'found' ||
          status.value.projection?.accepted?.content !== REVISED_EVIDENCE
        )
          throw new Error('Reviewer did not observe revised remediation evidence.');
        return complete(
          tool('reviewer-write-free-notes', 'write', {
            path: 'record:///review-notes-1.md?card=project',
            content: 'Initial wildcard note.',
          }),
        );
      }
      if (reviewerCalls === 6)
        return complete(
          tool('reviewer-edit-free-notes', 'edit', {
            path: 'record:///review-notes-1.md?card=project',
            old_string: 'Initial wildcard note.',
            new_string: 'Repeatedly edited wildcard note.',
          }),
        );
      if (reviewerCalls === 7)
        return complete(
          tool('reviewer-write-done', 'write', {
            path: 'record:///review.md?card=project',
            content: 'Approved after concrete remediation.',
          }),
        );
      if (reviewerCalls === 8)
        return complete(
          tool('reviewer-done', 'emit_result', {
            outcome: 'approved',
            summary: 'Approved after concrete remediation.',
          }),
        );
      throw new Error(`Unexpected reviewer provider call ${reviewerCalls}.`);
    });
    const provider: LLMProviderPort = scriptedAdmissionProvider(providerTurn);
    const processRegistry = new ManagedProcessGroupRegistry();
    const runtimeProcessRootScope = processRegistry.createContainerScope(
      processRegistry.rootScope,
      'runtime-cards',
    );
    const membershipRecords: Array<{ target: AgentMembershipFreshnessTarget; liveIds: string[] }> =
      [];
    let runtime!: ReturnType<typeof createSupervisorRuntimeApi>;
    runtime = createSupervisorRuntimeApi({
      retrieval: createObservedCollections(projectRoot),
      fatalPort: testApplicationFatalPort,
      ...testAutonomousCompaction,
      runtimeGate: new RuntimeGate(),
      selectedConfigPath: TEST_SELECTED_CONFIG_PATH, projectRoot,
      actorStore: cards,
      provider,
      conversations: { projectRoot },
      freshness: {
        runtimeChanged() {},
        agentMembershipChanged(target) {
          membershipRecords.push({
            target,
            liveIds: [...runtime.captureAutonomousExecutingLlmSnapshots().keys()],
          });
        },
      },
      processRunner: new ProcessRunner(projectRoot, processRegistry, testApplicationFatalPort),
      runtimeProcessRootScope,
      promptTemplates: { render: () => ({ text: 'test prompt' }) },
    });

    const started = await runtime.startProject();
    if (!started.started) throw new Error('Run was not accepted.');
    await waitUntil(() => runtime.getStatus().status === 'stopped');

    expect(runtime.getStatus()).toMatchObject({ status: 'stopped', currentCardId: null });
    expect(runtime.getRuntimeState()).toBeNull();
    expect(cards.read('project')).toMatchObject({
      lifecycle: {
        status: 'done',
        result: { kind: 'workflow-result', summary: 'Approved after concrete remediation.' },
      },
    });
    expect(plannerCalls).toBe(6);
    expect(reviewerCalls).toBe(8);
    expect(providerTurn).toHaveBeenCalledTimes(14);
    expect(membershipRecords.length).toBeGreaterThan(0);
    expect(new Set(membershipRecords.map(({ target }) => target.scope))).toEqual(new Set(['card']));
    expect(
      new Set(
        membershipRecords.map(({ target }) =>
          target.scope === 'card' ? target.cardId : target.sessionId,
        ),
      ),
    ).toEqual(new Set(['project']));
    expect(membershipRecords.some(({ liveIds }) => liveIds.includes('agent:planner:project'))).toBe(
      true,
    );
    expect(
      membershipRecords.some(({ liveIds }) => liveIds.includes('agent:reviewer:project')),
    ).toBe(true);
    expect(membershipRecords.some(({ liveIds }) => liveIds.length === 0)).toBe(true);

    expect(remediationProjection).not.toBeNull();
    expect(
      remediationProjection!.messages.filter(
        (row) => row.role === 'user' && row.kind === 'text' && row.content === FEEDBACK_HANDOFF,
      ),
    ).toHaveLength(1);
    expect(
      remediationProjection!.messages.filter(
        (row) => row.role === 'user' && row.kind === 'text' && row.content === FEEDBACK_PROMPT,
      ),
    ).toHaveLength(1);
    const plannerRows = readConversation(projectRoot, 'agent:planner:project').physicalRows;
    expect(
      plannerRows.filter(
        (row) => row.role === 'user' && row.kind === 'text' && row.content === FEEDBACK_HANDOFF,
      ),
    ).toHaveLength(1);
    expect(
      plannerRows.filter(
        (row) => row.role === 'user' && row.kind === 'text' && row.content === FEEDBACK_PROMPT,
      ),
    ).toHaveLength(1);
    expect(cards.readRecordVersion('project', 'status.md', 2)).toMatchObject({
      kind: 'found',
      value: { projection: { artifact: { accepted: { content: REVISED_EVIDENCE } } } },
    });
    expect(cards.readRecordVersion('project', 'review.md', 6)).toEqual({
      kind: 'version-not-found',
      version: 6,
    });
    expect(cards.readRecordVersion('project', 'review.md', 1)).toMatchObject({
      kind: 'found',
      value: {
        projection: {
          versionUrl: 'record:///review.md?card=project&v=1',
          artifact: {
            accepted: { content: 'Rework required: add explicit remediation evidence.' },
          },
        },
      },
    });
    expect(cards.readRecordVersion('project', 'review.md', 2)).toMatchObject({
      kind: 'found',
      value: {
        projection: { artifact: { accepted: { content: 'Approved after concrete remediation.' } } },
      },
    });
    expect(cards.readRecordCurrent('project', 'review-notes-1.md')).toMatchObject({
      kind: 'found',
      value: {
        projection: {
          state: 'closed',
          accepted: { content: 'Repeatedly edited wildcard note.', author: { kind: 'card-agent', agent: 'reviewer', card_id: 'project' } },
        },
      },
    });
    const reviewerRows = readConversation(projectRoot, reviewerSession).physicalRows;
    const reviewerFinalBytes = readFileSync(
      currentConversationSegmentPath(projectRoot, reviewerSession),
    );
    expect(reviewerFinalBytes.subarray(0, reviewerBytePrefix.length)).toEqual(reviewerBytePrefix);
    expect(reviewerRows.slice(0, reviewerPrefix.length)).toEqual(reviewerPrefix);
    expect(
      reviewerRows.filter(
        (row) => row.kind === 'tool_result' && row.tool_call_id === oldReviewerCallId,
      ),
    ).toEqual([
      expect.objectContaining({
        tool: 'read',
        context_policy: expect.objectContaining({
          settlement_origin: 'execution_failed',
          call_policy_sha256: READ_POLICY.resultPolicyTemplateSha256,
          evidence: { kind: 'none' },
        }),
      }),
    ]);
    const oldResultIndex = reviewerRows.findIndex(
      (row) => row.kind === 'tool_result' && row.tool_call_id === oldReviewerCallId,
    );
    expect(JSON.parse(reviewerRows[oldResultIndex]!.content)).toEqual({
      success: false,
      error:
        'Prior activation ended without a recorded tool result. External or domain effects may or may not have happened. The prior call will not be replayed.',
      data: { outcome_unknown: true },
    });
    expect(reviewerRows[oldResultIndex + 1]).toMatchObject({ kind: 'activity' });
    expect(reviewerRows.some((row) => row.kind === 'model_recovered')).toBe(false);
    expect(readConversation(projectRoot, untouchedSession).physicalRows).toEqual(untouchedBefore);
  });

  // Durable multi-activation correction needs headroom under parallel validation contention.
  it('lets the owning goal Planner reopen the same completed child for reviewed correction', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-reviewer-child-reopen-e2e-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const cards = new CardService(projectRoot, undefined, undefined, TEST_WORKFLOWS);
    const goal = cards.create({
      type: 'goal',
      parent: 'project',
      title: 'Reviewed goal',
      bootstrap_content: 'Deliver the implementation and correct review findings.',
      created_by: 'planner',
    });
    const implementation = cards.create({
      type: 'doc',
      parent: goal.id,
      title: 'Implementation',
      bootstrap_content: 'Implement the reviewed behavior.',
      created_by: 'planner',
    });
    const correction =
      'Correction required: preserve the explicit cleanup guarantee when finalization throws.';
    const firstReview =
      'Revision required: prove cleanup still closes the resource when finalization throws.';
    const approvedReview =
      'Approved: corrected implementation demonstrates the required cleanup guarantee.';

    let rootPlannerCalls = 0;
    let goalPlannerCalls = 0;
    let executorCalls = 0;
    let reviewerCalls = 0;
    let rootGrandchildReopenResult: unknown;
    let goalReviewContext: string | undefined;
    let correctedExecutorInput: LlmInvocationInput | undefined;
    const observedImplementationStatuses: string[] = [];
    const plannerToolMenus: string[][] = [];
    const implementationInputs: LlmInvocationInput[] = [];

    const providerTurn = jest.fn(async (input: LlmInvocationInput) => {
      if (input.sessionId === 'agent:planner:project') {
        rootPlannerCalls += 1;
        plannerToolMenus.push(input.tools.map((definition) => definition.function.name));
        if (rootPlannerCalls === 1)
          return complete(
            tool('root-activate-goal', 'activate_card', {
              instructions: 'Coordinate the goal within its accepted brief.',
              card_id: goal.id,
            }),
          );
        if (rootPlannerCalls === 2)
          return complete(
            tool('root-reopen-grandchild', 'reopen_card', { card_id: implementation.id }),
          );
        if (rootPlannerCalls === 3) {
          const row = [...input.providerConversation.messages]
            .reverse()
            .find(
              (message) =>
                message.kind === 'tool_result' && message.tool_call_id === 'root-reopen-grandchild',
            );
          rootGrandchildReopenResult = row ? JSON.parse(row.content) : null;
          return complete(
            tool('root-status', 'write', {
              path: 'record:///status.md?card=project',
              content: 'Reviewed goal and corrected implementation are complete.',
            }),
          );
        }
        if (rootPlannerCalls === 4)
          return complete(
            tool('root-complete', 'emit_result', {
              outcome: 'assess_completion',
              summary: 'Project completed after owned correction.',
            }),
          );
        if (rootPlannerCalls === 5) return complete(tool('root-objective-status', 'write', { path: 'record:///status.md?card=project', content: 'Finite project objective fulfilled by reviewed goal and corrected original implementation. No remaining obligation or unresolved acceptance.' }));
        if (rootPlannerCalls === 6) return complete(tool('root-objective-done', 'emit_result', { outcome: 'complete_direct', summary: 'Project completed after owned correction.' }));
        throw new Error(`Unexpected root Planner call ${rootPlannerCalls}.`);
      }

      if (input.sessionId === `agent:planner:${goal.id}`) {
        goalPlannerCalls += 1;
        plannerToolMenus.push(input.tools.map((definition) => definition.function.name));
        if (goalPlannerCalls === 1)
          return complete(
            tool('goal-activate-initial', 'activate_card', {
              instructions: 'Implement the original bounded change and provide verification.',
              card_id: implementation.id,
            }),
          );
        if (goalPlannerCalls === 2)
          return complete(
            tool('goal-status-initial', 'write', {
              path: `record:///status.md?card=${goal.id}`,
              content: 'Initial implementation is ready for review.',
            }),
          );
        if (goalPlannerCalls === 3)
          return complete(
            tool('goal-review-initial', 'emit_result', {
              outcome: 'admit_review',
              summary: 'Review the initial implementation.',
            }),
          );
        if (goalPlannerCalls === 4) {
          goalReviewContext = input.providerConversation.messages.find(
            (message) =>
              message.role === 'user' &&
              message.kind === 'text' &&
              message.content.includes(firstReview),
          )?.content;
          observedImplementationStatuses.push(cards.read(implementation.id)!.lifecycle.status);
          return complete(tool('goal-reopen-child', 'reopen_card', { card_id: implementation.id }));
        }
        if (goalPlannerCalls === 5) {
          observedImplementationStatuses.push(cards.read(implementation.id)!.lifecycle.status);
          return complete(
            tool('goal-activate-correction', 'activate_card', {
              instructions: correction,
              card_id: implementation.id,
            }),
          );
        }
        if (goalPlannerCalls === 6)
          return complete(
            tool('goal-status-corrected', 'write', {
              path: `record:///status.md?card=${goal.id}`,
              content: 'The same implementation child completed the requested correction.',
            }),
          );
        if (goalPlannerCalls === 7)
          return complete(
            tool('goal-review-corrected', 'emit_result', {
              outcome: 'admit_review',
              summary: 'Review the corrected implementation.',
            }),
          );
        throw new Error(`Unexpected goal Planner call ${goalPlannerCalls}.`);
      }

      if (input.sessionId === `agent:executor:${implementation.id}`) {
        executorCalls += 1;
        implementationInputs.push(input);
        if (executorCalls === 1)
          return complete(
            tool('implementation-status-initial', 'write', {
              path: `record:///status.md?card=${implementation.id}`,
              content:
                'Initial implementation completed without explicit exceptional cleanup evidence.',
            }),
          );
        if (executorCalls === 2)
          return complete(
            tool('implementation-complete-initial', 'emit_result', {
              outcome: 'done',
              summary: 'Initial implementation complete.',
            }),
          );
        if (executorCalls === 3) {
          correctedExecutorInput = input;
          observedImplementationStatuses.push(cards.read(implementation.id)!.lifecycle.status);
          return complete(
            tool('implementation-status-corrected', 'write', {
              path: `record:///status.md?card=${implementation.id}`,
              content:
                'Corrected implementation closes the resource even when finalization throws.',
            }),
          );
        }
        if (executorCalls === 4)
          return complete(
            tool('implementation-complete-corrected', 'emit_result', {
              outcome: 'done',
              summary: 'Reviewed correction complete.',
            }),
          );
        throw new Error(`Unexpected implementation Executor call ${executorCalls}.`);
      }

      if (input.sessionId === `agent:reviewer:${goal.id}`) {
        reviewerCalls += 1;
        if (reviewerCalls === 1)
          return complete(
            tool('goal-review-write-revision', 'write', {
              path: `record:///review.md?card=${goal.id}`,
              content: firstReview,
            }),
          );
        if (reviewerCalls === 2)
          return complete(
            tool('goal-review-revision', 'emit_result', {
              outcome: 'revision_required',
              summary: firstReview,
            }),
          );
        if (reviewerCalls === 3)
          return complete(
            tool('goal-review-write-approved', 'write', {
              path: `record:///review.md?card=${goal.id}`,
              content: approvedReview,
            }),
          );
        if (reviewerCalls === 4)
          return complete(
            tool('goal-review-approved', 'emit_result', {
              outcome: 'approved',
              summary: approvedReview,
            }),
          );
        throw new Error(`Unexpected goal Reviewer call ${reviewerCalls}.`);
      }

      throw new Error(`Unexpected provider session '${input.sessionId}'.`);
    });
    const provider: LLMProviderPort = scriptedAdmissionProvider(providerTurn);
    const processRegistry = new ManagedProcessGroupRegistry();
    const runtimeProcessRootScope = processRegistry.createContainerScope(
      processRegistry.rootScope,
      'runtime-cards',
    );
    const runtime = createSupervisorRuntimeApi({
      retrieval: createObservedCollections(projectRoot),
      fatalPort: testApplicationFatalPort,
      ...testAutonomousCompaction,
      runtimeGate: new RuntimeGate(),
      selectedConfigPath: TEST_SELECTED_CONFIG_PATH, projectRoot,
      actorStore: cards,
      provider,
      conversations: { projectRoot },
      freshness: { runtimeChanged() {}, agentMembershipChanged() {} },
      processRunner: new ProcessRunner(projectRoot, processRegistry, testApplicationFatalPort),
      runtimeProcessRootScope,
      promptTemplates: { render: () => ({ text: 'test prompt' }) },
    });

    const started = await runtime.startProject();
    if (!started.started) throw new Error('Run was not accepted.');
    await waitUntil(() => runtime.getStatus().status === 'stopped');

    expect(cards.read('project')).toMatchObject({
      lifecycle: {
        status: 'done',
        result: { summary: 'Project completed after owned correction.' },
      },
    });
    expect(cards.read(goal.id)).toMatchObject({
      lifecycle: { status: 'done', result: { summary: approvedReview } },
    });
    expect(cards.read(implementation.id)).toMatchObject({
      lifecycle: { status: 'done', result: { summary: 'Reviewed correction complete.' } },
    });
    expect(cards.getCardChildren(goal.id)).toMatchObject({
      kind: 'found',
      value: { activeChildren: [{ id: implementation.id }] },
    });
    expect(rootGrandchildReopenResult).toEqual({
      success: false,
      error: `reopen_card can target only immediate children of 'project'.`,
    });

    const configuredPlannerMenu = testAutonomousCompaction.workflows.agents
      .get('planner')!
      .tools.map(({ name }) => name)
      .concat('emit_result');
    expect(plannerToolMenus.length).toBeGreaterThan(0);
    expect(
      plannerToolMenus.every(
        (menu) => JSON.stringify(menu) === JSON.stringify(configuredPlannerMenu),
      ),
    ).toBe(true);
    expect(configuredPlannerMenu).toContain('reopen_card');
    expect(configuredPlannerMenu).not.toContain('queue_notification');

    expect(observedImplementationStatuses).toEqual(['done', 'changed', 'running']);
    const versions = cards.listCardVersions(implementation.id);
    if (versions.kind !== 'found') throw new Error('Implementation version history is missing.');
    const statusHistory = versions.value.map(({ version }) => {
      const artifact = cards.readCardVersion(implementation.id, version);
      if (artifact.kind !== 'found' || artifact.value.kind !== 'card-version')
        throw new Error(`Implementation version ${version} is missing.`);
      return artifact.value.card.lifecycle.status;
    });
    expect(
      statusHistory.filter((status, index) => index === 0 || status !== statusHistory[index - 1]),
    ).toEqual(['backlog', 'running', 'done', 'changed', 'running', 'done']);

    expect(correctedExecutorInput?.sessionId).toBe(`agent:executor:${implementation.id}`);
    for (const input of implementationInputs) {
      expect(
        input.preparedContext!.stableBlocks.find((block) =>
          block.id.startsWith('parent-direction:'),
        )!.content,
      ).not.toContain(JSON.stringify('Coordinate the goal within its accepted brief.'));
    }
    expect(implementationInputs).toHaveLength(4);
    const implementationActivations = readConversation(projectRoot, `agent:executor:${implementation.id}`).sourceRows
      .filter(row => row.kind === 'activity')
      .map(row => JSON.parse(row.content) as { event: string; instructions: unknown })
      .filter(row => row.event === 'activation_open');
    expect(implementationActivations).toEqual(expect.arrayContaining([
      expect.objectContaining({ instructions: expect.objectContaining({
        kind: 'prepared', card: expect.objectContaining({ cardId: implementation.id }),
        caller: expect.objectContaining({ kind: 'parent', cardId: goal.id, sessionId: `agent:planner:${goal.id}` }),
      }) }),
    ]));
    expect(new Set(implementationInputs.map(({ sessionId }) => sessionId))).toEqual(
      new Set([`agent:executor:${implementation.id}`]),
    );
    expect(
      correctedExecutorInput?.preparedContext?.stableBlocks.filter(
        (block) =>
          block.id.startsWith('parent-direction:') &&
          block.content.includes(JSON.stringify(correction)),
      ),
    ).toHaveLength(1);
    const goalPlannerRows = readConversation(projectRoot, `agent:planner:${goal.id}`).physicalRows;
    expect(goalPlannerRows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'tool_call',
          tool: 'reopen_card',
          tool_call_id: 'goal-reopen-child',
        }),
        expect.objectContaining({
          kind: 'tool_call',
          tool: 'activate_card',
          tool_call_id: 'goal-activate-correction',
        }),
      ]),
    );
    expect(goalReviewContext).toContain(`record:///review.md?card=${goal.id}&v=1`);
    expect(cards.readRecordVersion(goal.id, 'review.md', 1)).toMatchObject({
      kind: 'found',
      value: {
        projection: { artifact: { accepted: { content: firstReview, author: { kind: 'card-agent', agent: 'reviewer', card_id: goal.id } } } },
      },
    });
    expect(cards.readRecordVersion(goal.id, 'review.md', 2)).toMatchObject({
      kind: 'found',
      value: {
        projection: {
          artifact: { accepted: { content: approvedReview, author: { kind: 'card-agent', agent: 'reviewer', card_id: goal.id } } },
        },
      },
    });
    expect(rootPlannerCalls).toBe(6);
    expect(goalPlannerCalls).toBe(7);
    expect(executorCalls).toBe(4);
    expect(reviewerCalls).toBe(4);
  }, 30_000);

  it('propagates a plain Error from the real bound Reviewer read without settling the live call', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-reviewer-bound-error-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const cards = new CardService(projectRoot, undefined, undefined, TEST_WORKFLOWS);
    const failure = new Error('BOUND_REVIEWER_READ_SENTINEL');
    const originalBind = BoundAgentToolSet.prototype.bind;
    const bind = jest.spyOn(BoundAgentToolSet.prototype, 'bind').mockImplementation(function (
      this: BoundAgentToolSet,
      runtime: Parameters<BoundAgentToolSet['bind']>[0],
    ) {
      const surface = originalBind.call(this, runtime);
      if (runtime.scope !== 'card' || runtime.agentName !== 'reviewer') return surface;
      const read = surface.tools.get('read');
      if (!read) throw new Error('Reviewer read tool is missing.');
      return {
        ...surface,
        tools: new Map(surface.tools).set('read', {
          ...read,
          executor: async () => {
            throw failure;
          },
        }),
      };
    });
    let plannerCalls = 0;
    let reviewerCalls = 0;
    const providerTurn = jest.fn(async (input: LlmInvocationInput) => {
      if (input.agentName === 'planner') {
        plannerCalls += 1;
        if (plannerCalls === 1)
          return complete(
            tool('bound-error-status', 'write', {
              path: 'record:///status.md?card=project',
              content: 'Ready for bound error review.',
            }),
          );
        if (plannerCalls === 2)
          return complete(
            tool('bound-error-admit', 'emit_result', {
              outcome: 'admit_review',
              summary: 'Ready.',
            }),
          );
      }
      if (input.agentName === 'reviewer') {
        reviewerCalls += 1;
        if (reviewerCalls === 1)
          return complete(tool('bound-error-read', 'read', { path: 'work:///' }));
      }
      throw new Error(`Unexpected provider call for ${input.agentName}.`);
    });
    const processRegistry = new ManagedProcessGroupRegistry();
    const runtime = createSupervisorRuntimeApi({
      retrieval: createObservedCollections(projectRoot),
      fatalPort: testApplicationFatalPort,
      ...testAutonomousCompaction,
      runtimeGate: new RuntimeGate(),
      projectRoot,
      selectedConfigPath: TEST_SELECTED_CONFIG_PATH,
      actorStore: cards,
      provider: scriptedAdmissionProvider(providerTurn),
      conversations: { projectRoot },
      freshness: { runtimeChanged() {}, agentMembershipChanged() {} },
      processRunner: new ProcessRunner(projectRoot, processRegistry, testApplicationFatalPort),
      runtimeProcessRootScope: processRegistry.createContainerScope(
        processRegistry.rootScope,
        'runtime-cards',
      ),
      promptTemplates: { render: () => ({ text: 'test prompt' }) },
    });
    try {
      const started = await runtime.startProject();
      if (!started.started) throw new Error('Run was not accepted.');
      await waitUntil(() => runtime.getStatus().status === 'stopped');
      expect(cards.read('project')).toMatchObject({
        lifecycle: { status: 'failed', error: failure.message },
      });
      expect(providerTurn).toHaveBeenCalledTimes(3);
      const reviewer = readConversation(projectRoot, 'agent:reviewer:project');
      expect(reviewer.outstandingCalls[0]?.toolCallId).toBe('bound-error-read');
      expect(
        reviewer.physicalRows.filter(
          (row) => row.kind === 'tool_result' && row.tool_call_id === 'bound-error-read',
        ),
      ).toHaveLength(0);
    } finally {
      bind.mockRestore();
    }
  });
});
