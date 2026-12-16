import { describe, expect, it } from '@jest/globals';
import { decodeTransition, isTransitionRow, transitionText } from '../helpers/transition-presentation.js';
import { directSummarySource, notificationTextFor } from '../helpers/notification-presentation.js';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { env } from 'node:process';
import { agentExecution } from '../helpers/workflow-execution.js';
import { noCompactionProgress } from '../helpers/executing-llm-snapshot.js';
import { resolveSystemTemplate } from '../../src/config/system-templates/registry.js';
import { effectiveSaivageConfigSchema } from '../../src/schemas/saivage-config.js';
import { compileProjectWorkflows, describeNodeResultContract, nodeResultToolDefinition, processNodeOutcomes, type CompiledCardTypeWorkflow, type CompiledNodeContract } from '../../src/runtime/card-process/card-process-config.js';
import { bootstrapContextSupplier } from '../../src/runtime/records/bootstrap-context.js';
import { ShowOnceWalk } from '../../src/runtime/actors/context/show-once.js';
import { createPromptTemplateRegistry } from '../../src/utils/prompt-api.js';
import { AgentExecutor } from '../../src/runtime/actors/agent-executor.js';
import type { NodeTransition, AcceptedNodeResult } from '../../src/runtime/actors/node-execution.js';
import type { CardActivationInput } from '../../src/runtime/actors/card-activation-owner.js';
import type { ContextBlock } from '../../src/contracts/index.js';
import { buildUserContextMessage } from '../../src/runtime/actors/conversation-session.js';
import { composeContextProjection } from '../../src/runtime/actors/context/composition-projector.js';
import { agentMessageSchema, compactedHistorySchema, DURABLE_PRIMARY_CONTENT_POLICY, STRUCTURAL_ROW_POLICY, sha256Hex, type AgentMessage, type ConversationSessionId } from '../../src/schemas/index.js';
import { deriveRequiredModelFacts, validateCompactedHistorySuccessor, validateConversation } from '../../src/contracts/conversation-validation.js';
import { createSequentialRefineAccumulator } from '../../src/runtime/actors/compaction/refine-accumulator.js';
import type { SummarizerProviderPort } from '../../src/runtime/actors/compaction/summarizer.js';

const INPUT = '11111111-1111-4111-8111-111111111111';
const SESSION: ConversationSessionId = 'agent:executor:card-a';
const renderer = new AgentExecutor({} as never, {} as never) as unknown as {
  transitionContext(process: CompiledCardTypeWorkflow, transition: NodeTransition): readonly { role: 'user'; content: string }[];
  nodeStableBlocks(input: CardActivationInput, node: CompiledNodeContract, prompt: import('../../src/schemas/index.js').RenderedText): { card: ContextBlock; node: ContextBlock; parent: ContextBlock | null };
};
const routes = [
  ['code', 'green', 'still_red', 'green', null],
  ['research', 'explore', 'evidence_ready', 'assess', null],
  ['test', 'diagnose', 'coverage_ready', 'verify', 'test-to-verify'],
  ['test', 'add-coverage', 'coverage_passing', 'verify', 'test-to-verify'],
  ['test', 'repair', 'tests_passing', 'verify', 'test-to-verify'],
] as const;

const D = 'message:direct';
const T = 'workflow:text';
const R = 'workflow:record';

function workflowSummarySource(kind: typeof T | typeof R, { id, content }: Pick<AgentMessage, 'id' | 'content'>): string {
  const bytes = Buffer.byteLength(content);
  return `[kind=new_source source=${id} source_kind=${kind} range=0:${bytes} total_bytes=${bytes} omitted_source_bytes=0]\n${content}`;
}

function node(process: CompiledCardTypeWorkflow, id: string): CompiledNodeContract {
  const state = process.states.get(`node:${id}`);
  if (state?.kind !== 'node') throw new Error(`Missing ${process.cardType}/${id}`);
  return state;
}

function transition(process: CompiledCardTypeWorkflow, source: string, outcome: string, version: number): NodeTransition {
  const from = node(process, source);
  const route = from.on.get(`result:${outcome}`)!;
  const acceptedResult: AcceptedNodeResult = {
    nodeOrdinal: version, source: null, nodeId: source,
    executor: { kind: 'agent', agent: agentExecution(from).agent.name },
    values: {}, outcome, event: `result:${outcome}`,
    summary: `Synthetic accepted visit ${version}: ${source}/${outcome}; unresolved obligation O-1; effects U-1 unknown.`,
    acceptedRecords: from.requirements.map(({ definition: { name } }) =>
      ({ name, url: `record:///${name}?card=card-a&v=${version}`, version })),
  };
  return { context: { source: `node:${source}`, event: acceptedResult.event, target: route.targetStateId }, acceptedResult } as NodeTransition;
}

function initialRows(): AgentMessage[] {
  const base = { session_id: SESSION, round_id: `r-pre-${'0'.repeat(32)}`, message_index: 0, block_index: 0, timestamp: '2026-11-14T00:00:00.000Z' };
  return [
    agentMessageSchema.parse({ ...base, id: 'boundary', role: 'system', kind: 'activity', context_policy: STRUCTURAL_ROW_POLICY.activation_boundary,
      content: JSON.stringify({ event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' }, agent_name: 'executor', card_id: 'card-a', input_id: INPUT, timestamp: base.timestamp }) }),
    agentMessageSchema.parse({ ...base, id: 'obligation', role: 'user', kind: 'text', context_policy: DURABLE_PRIMARY_CONTENT_POLICY,
      content: 'Synthetic parent obligation O-1 unresolved; prior check failed; interrupted effects U-1 unknown.' }),
  ];
}

async function summaryRequest(rows: AgentMessage[], preparedBlocks: ContextBlock[], conversation = validateConversation(SESSION, rows)) {
  let captured: Parameters<SummarizerProviderPort['completeTurn']>[0] | undefined;
  const stop = new Error('Offline request captured');
  const accumulator = createSequentialRefineAccumulator({
    conversation, inheritedHistory: conversation.effectiveCompactedHistory, preparedBlocks,
    summarizerProvider: {
      candidate: { provider: 'test', account: null, model: 'capture-only' }, contextWindowTokens: 1_000_000, maxOutputTokens: 10_000,
      serializeSummaryRequest(input) {
        const serializedRequest = JSON.stringify(input.providerConversation.messages);
        return { serializedRequest, requestSha256: sha256Hex(serializedRequest), estimatedInputTokens: Buffer.byteLength(serializedRequest) / 4, imageCount: 0 };
      },
      async completeTurn(input) { captured = input; throw stop; },
      async materializeImage() { throw new Error('Unexpected image'); },
      projectProviderExchanges() { throw new Error('Unexpected exchange'); },
    },
    budget: { contextUtilizationFraction: 0.8 }, signal: new AbortController().signal, progress: noCompactionProgress,
  });
  await expect(accumulator.materializeThrough(rows.length)).rejects.toBe(stop);
  expect(captured).toBeDefined();
  return captured!;
}

describe.each(['classic-typed', 'paad-typed', 'newloop', 'newloop2'] as const)('%s typed edge composition', profile => {
  const template = resolveSystemTemplate(profile);
  const workflows = compileProjectWorkflows(effectiveSaivageConfigSchema.parse(structuredClone(template.config)), { defaultPromptRoot: template.promptRoot });
  const registry = createPromptTemplateRegistry(workflows);

  it.each(routes)('preserves %s %s/%s -> %s acceptance and actual transition context', (type, source, outcome, target, promptId) => {
    const process = workflows.cardTypes.get(type)!;
    const from = node(process, source);
    const route = from.on.get(`result:${outcome}`)!;
    expect(route.targetStateId).toBe(`node:${target}`);
    expect(route.semantic).toMatchObject({ kind: 'configured-outcome', outcome, prompt: promptId ? { promptId } : null });
    for (const selected of [from, node(process, target)]) {
      expect(agentExecution(selected).agent.name).toBe('executor');
      expect(selected.requirements.map(({ definition, mode, gate }) => [definition.name, mode, gate]))
        .toEqual([['status.md', 'continue', 'updated']]);
      const contract = describeNodeResultContract(process, `node:${selected.nodeId}`);
      const role = registry.render({ kind: 'workflow-agent', cardType: type }, agentExecution(selected).agent.name, { contractDescription: contract }).text;
      expect(role.split(contract)).toHaveLength(2);
      expect(processNodeOutcomes(process, `node:${selected.nodeId}`)).toEqual([...selected.on.values()]
        .flatMap(edge => edge.semantic.kind === 'configured-outcome' ? [edge.semantic.outcome] : []));
    }
    const accepted = transition(process, source, outcome, 2);
    const messages = renderer.transitionContext(process, accepted);
    expect(messages).toHaveLength(promptId ? 2 : 1);
    const facts = accepted.acceptedResult!;
    expect(messages[0]).toEqual({ role: 'user', content:
      transitionText(source, outcome, ['record:///status.md?card=card-a&v=2'], facts.summary) + (promptId ? '\n\n' : '') });
    if (route.semantic.kind === 'configured-outcome' && route.semantic.prompt)
      expect(messages[1]!.content).toBe(process.processPrompts.get(route.semantic.prompt.promptId)!.text);
  });

  if (profile === 'classic-typed') {
    it('separates architecture review evidence, pending returns and current tasks across both sessions and compaction', async () => {
      const process = workflows.cardTypes.get('architecture')!;
      expect(process.notificationRecipient).toBe('executor');
      const histories = { executor: [] as AgentMessage[], reviewer: [] as AgentMessage[] };
      const configuredHandoffs = new Set<AgentMessage>();
      const evidence = env.SAIVAGE_TEST_COMPOSITION_EVIDENCE;
      const pairs: unknown[] = [];
      const brief = 'Synthetic brief: design a cursor reader with restart validation.';
      const records = new Map<string, { url: string; version: number; content: string; id: string }[]>();
      function publish(name: string, content: string) {
        const versions = records.get(name) ?? [];
        const version = versions.length + 1;
        const record = { version, url: `record:///${name}?card=card-a&v=${version}`, content, id: randomUUID() };
        versions.push(record);
        records.set(name, versions);
        return record;
      }
      publish('brief.md', brief);
      let ordinal = 0;
      function result(source: string, outcome: string, summary: string, body: string, pending = false): NodeTransition {
        const from = node(process, source);
        const name = source === 'draft' ? 'status.md' : 'review.md';
        const { version, url } = publish(name, body);
        const event = `result:${outcome}${pending ? ':pending-notifications' : ''}`;
        const route = from.on.get(event)!;
        expect(route.semantic).toMatchObject({
          kind: pending ? 'configured-pending-notifications' : 'configured-outcome', outcome,
        });
        return {
          context: { source: `node:${source}`, event, target: route.targetStateId, reentered: false },
          acceptedResult: {
            nodeOrdinal: ++ordinal, source: null, nodeId: source, event, outcome, values: {}, summary,
            executor: { kind: 'agent', agent: agentExecution(from).agent.name },
            acceptedRecords: [{ name, version, url }],
          },
        };
      }

      async function visit(label: string, destination: string, incoming: NodeTransition, edge: string | null,
        options: { notice?: string; branch?: boolean; coverPrevious?: boolean; continuation?: boolean } = {}) {
        expect(incoming.context.target).toBe(`node:${destination}`);
        const current = node(process, destination);
        const execution = agentExecution(current);
        const agent = destination === 'draft' ? 'executor' : 'reviewer';
        expect(execution.agent.name).toBe(agent);
        expect(execution.prompt.promptId).toBe(`architecture-${destination}`);
        expect(current.requirements.map(({ definition, mode, gate }) => [definition.name, mode, gate]))
          .toEqual([agent === 'executor' ? ['status.md', 'continue', 'updated'] : ['review.md', 'clean', 'updated']]);
        const session: ConversationSessionId = `agent:${agent}:card-a`;
        const rows = options.branch ? [...histories[agent]] : histories[agent];
        const prior = rows.length;
        const inputId = randomUUID();
        const input = {
          activationId: inputId, card: { id: 'card-a', type: 'architecture', title: 'Synthetic cursor design' },
          caller: { kind: 'parent', cardId: 'project', sessionId: 'agent:planner:project', sourceInputId: INPUT,
            toolCallId: 'synthetic', toolName: 'activate_card', instructions: 'Account for restart behavior.' },
        } as unknown as CardActivationInput;
        const timestamp = '2026-12-15T00:00:00.000Z';
        rows.push(agentMessageSchema.parse({
          id: `boundary-${inputId}`, session_id: session, timestamp, round_id: `r-pre-${'0'.repeat(32)}`,
          message_index: 0, block_index: 0, role: 'system', kind: 'activity', context_policy: STRUCTURAL_ROW_POLICY.activation_boundary,
          content: JSON.stringify({ event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' },
            agent_name: agent, card_id: 'card-a', input_id: inputId, timestamp }),
        }));
        if (options.notice) {
          expect(agent).toBe(process.notificationRecipient);
          rows.push(buildUserContextMessage(session, inputId, 'notification', 0,
            { role: 'user', content: notificationTextFor(options.notice) }));
        }
        const messages = renderer.transitionContext(process, incoming);
        const accepted = incoming.acceptedResult;
        expect(messages).toHaveLength(edge ? 2 : 0);
        const { source, event } = incoming.context;
        const semantic = process.states.get(source)!.on.get(event)!.semantic;
        if (!('prompt' in semantic)) throw new Error(`Unexpected architecture route ${source}/${event}`);
        expect(semantic.prompt?.promptId ?? null).toBe(edge);
        if (semantic.prompt) expect(messages[1]!.content).toBe(process.processPrompts.get(semantic.prompt.promptId)!.text);
        const handoff = messages.map((message, index) => buildUserContextMessage(session, inputId, 'process_transition', index, message));
        if (edge !== null) configuredHandoffs.add(handoff[1]!);
        expect(handoff.filter(isTransitionRow).map(row => decodeTransition(row.content))).toEqual(accepted ? [{
          node: accepted.nodeId, outcome: accepted.outcome, urls: accepted.acceptedRecords.map(r => r.url), summary: accepted.summary,
        }] : []);
        rows.push(...handoff);
        if (options.notice) expect(rows.slice(prior + 1).map(row => row.content)).toEqual([
          notificationTextFor(options.notice), ...messages.map(message => message.content),
        ]);
        if (!accepted) rows.push(buildUserContextMessage(session, inputId, 'continuation_hook', 0,
          { role: 'user', content: 'Synthetic source: restart validation remains in scope. A note quotes “approved”.' }));

        const store = { workflows, readRecordCurrent(_card: string, name: string) {
          const latest = records.get(name)?.at(-1);
          const version = latest?.version ?? 0;
          const clean = name === 'review.md';
          const starter = latest ? '' : `Synthetic starter for ${name}`;
          return { kind: 'found', value: { projection: {
            currentUrl: `record:///${name}?card=card-a`, acceptedVersionUrl: latest?.url ?? null,
            headId: latest && !clean ? latest.id : inputId, revision: version + 1,
            accepted: latest ? { source_entry_id: latest.id, source_version: version,
              content_sha256: sha256Hex(latest.content), content: latest.content } : null,
            baseline: null, draft: clean || !latest ? { version: latest ? version + 1 : 0, target_version: version + 1,
              content: starter, content_sha256: sha256Hex(starter) } : null,
          } } };
        } };
        const bootstrap = bootstrapContextSupplier(store as never, input.card, current)({
          inputId, conversation: validateConversation(session, rows),
        });
        rows.push(...bootstrap.rows);
        const contract = describeNodeResultContract(process, `node:${destination}`);
        const role = new ShowOnceWalk().project('role', registry.render({ kind: 'workflow-agent', cardType: 'architecture' },
          agent, { contractDescription: contract }));
        expect(role.split(contract)).toHaveLength(2);
        const resultTool = nodeResultToolDefinition(process, `node:${destination}`);
        expect(resultTool.function.parameters).toMatchObject({
          properties: { outcome: { enum: processNodeOutcomes(process, `node:${destination}`) } }, required: ['outcome', 'summary'],
        });
        const blocks = renderer.nodeStableBlocks(input, current, process.processPrompts.get(execution.prompt.promptId)!);
        const prepared = [blocks.card, blocks.node, blocks.parent!, ...bootstrap.recordBlocks];
        expect(bootstrap.recordBlocks[0]!.content).toContain(brief);

        async function project(phase: string, cutoff = 0) {
          const coveredRows = rows.slice(0, cutoff);
          const suffix = rows.slice(cutoff);
          const source = validateConversation(session, rows);
          const history = cutoff ? compactedHistorySchema.parse({
            summaryText: 'Scripted lossy history: prior design work considered restart behavior. Verify current evidence.',
            protectedPrompts: [],
            requiredModelFacts: deriveRequiredModelFacts({ source, coveredRows,
              inherited: { latestRecordObservations: [], latestRecovery: null, latestContentPolicyRefusal: null } }),
          }) : null;
          if (history) validateCompactedHistorySuccessor({ source, sourceVersion: 1, successor: history, coveredRows });
          const genesis = history ? { id: randomUUID(), timestamp, sourceVersion: 1,
            coveredThroughMessageId: coveredRows.at(-1)!.id, history } : undefined;
          const conversation = validateConversation(session, suffix, genesis && cutoff > prior
            ? { markerId: rows[prior]!.id, inputId, activeSegmentKind: 'initial', startOrdinal: 0 }
            : undefined, genesis);
          const primary = composeContextProjection({
            sourceSessionId: session, uncoveredRows: suffix, dynamicBlocks: prepared, recordProjections: bootstrap.recordProjections,
            effectiveHistory: genesis ? { ...genesis.history, historyMessageId: `${genesis.id}:compacted-history`,
              sourceVersion: 1, coveredThroughMessageId: genesis.coveredThroughMessageId } : null,
          });
          const refine = await summaryRequest(suffix, prepared, conversation);
          expect(refine.providerConversation.sourceSessionId).toBe(session);
          expect(refine.tools).toEqual([]);
          const material = refine.providerConversation.messages;
          expect(primary.messages.slice(0, prepared.length)).toEqual(prepared.map(block =>
            expect.objectContaining({ origin: 'dynamic', block_identity: block.id, content: block.content })));
          expect(material.slice(0, prepared.length).map(m => m.content)).toEqual(prepared.map((block, i) =>
            `[order ${i + 1}/${material.length}] [kind=prepared_context source=${block.id}]\n${block.content}`));
          const visible = suffix.filter(row => row.kind === 'text' || row.kind === 'record_prompt');
          expect(primary.messages.filter(m => m.kind !== 'synthetic_context').map(m => m.content)).toEqual(visible.map(r => r.content));
          expect(material.slice(prepared.length).map(m => m.content.replace(/^\[order \d+\/\d+\] /u, ''))).toEqual([
            ...(history ? [`[kind=inherited_history]\n${history.summaryText}`] : []),
            ...visible.map(row => {
              if (row.kind === 'record_prompt') return workflowSummarySource(R, row);
              return configuredHandoffs.has(row) ? workflowSummarySource(T, row) : directSummarySource(row);
            }),
          ]);
          expect(primary.messages.filter(m => m.kind === 'synthetic_context' && m.origin === 'history_summary').map(m => m.content))
            .toEqual(history ? [expect.stringContaining(history.summaryText)] : []);
          const summaryText = [refine.systemPrompt, ...material.map(m => m.content)].join('\n');
          expect(summaryText).not.toContain(role);
          expect(summaryText).not.toContain(contract);
          for (const row of rows.filter(isTransitionRow))
            for (const block of prepared) expect(block.content).not.toContain(decodeTransition(row.content).summary);
          for (const surface of [primary.messages.map(m => m.content).join('\n'), summaryText]) {
            if (agent === 'executor') expect(surface).not.toContain('Component submission #');
            else expect(surface).not.toContain('Queued claim:');
            for (const row of coveredRows.filter(isTransitionRow)) expect(surface).not.toContain(row.content);
          }
          const rendered = (items: typeof primary.messages) => items.map(({ role, content }) => ({ role, content }));
          if (evidence) pairs.push({ label, phase, session, destination, coveredRows: cutoff,
            primaryProjection: { systemPrompt: role, resultTool, messages: rendered(primary.messages) },
            refineRequest: { systemPrompt: refine.systemPrompt, tools: refine.tools, messages: rendered(material) } });
        }
        await project('uncovered');
        if (options.coverPrevious) await project('covered prior visits, new handoff', prior);
        if (options.continuation) {
          const cutoff = rows.length;
          rows.push(buildUserContextMessage(session, inputId, 'continuation_hook', 1,
            { role: 'user', content: 'Synthetic continuation: restart validation still needs attention.' }));
          await project('continuation');
          await project('continuation after covered handoff', cutoff);
        }
      }

      function entry(status: string) {
        const source = `entry:${status}`;
        const route = process.states.get(source)!.on.get('entry:route')!;
        return visit(status, 'draft', { context: { source, event: 'entry:route', target: route.targetStateId, reentered: false },
          acceptedResult: null }, status === 'STOPPED' ? 'stopped-recovery' : null, { branch: status !== 'BACKLOG' });
      }
      await entry('BACKLOG');
      for (const cycle of [1, 2, 3, 4, 5]) {
        const ready = result('draft', 'ready_for_component_review', `Proposal #${cycle} ready for component review.`,
          `Cursor design #${cycle}: validate the saved offset before use.`);
        await visit(`ready-${cycle}`, 'component-review', ready, 'architecture-to-component-review');
        if (cycle === 4) {
          const revision = result('component-review', 'revision_required', 'Reject negative offsets.', 'Offset lower bound missing.');
          await visit('component revision', 'draft', revision, 'architecture-component-revision', { coverPrevious: true });
          continue;
        }
        const submission = `Component submission #${cycle}: approved locally; restart integration not assessed.`;
        const component = result('component-review', 'approved', submission, `Component assessment #${cycle}: bounds contract satisfied; local scope only.`);
        const citation = component.acceptedResult!.acceptedRecords[0]!.url;
        await visit(`component approval-${cycle}`, 'system-review', component, 'architecture-to-system-review',
          { continuation: cycle === 1, coverPrevious: cycle === 2 });
        const revision = cycle === 2;
        const pending = cycle === 1 || cycle === 3;
        const assessment = `Component approved locally only: ${citation}.\n${revision ? 'Missing restart check.' : 'Restart integration satisfied.'}`;
        const system = result('system-review', revision ? 'revision_required' : 'approved',
          revision ? 'Add restart validation.' : `System integration accepted #${cycle}.\nComponent evidence:\n${citation}`, assessment, pending);
        const reviews = records.get('review.md')!;
        expect(reviews.at(-2)).toMatchObject({ url: citation, content: expect.not.stringContaining(submission) });
        expect(reviews.at(-1)).toMatchObject({ url: system.acceptedResult!.acceptedRecords[0]!.url, content: expect.stringContaining(citation) });
        if (pending) {
          await visit(`pending-${cycle}`, 'draft', system, 'architecture-notifications-to-draft',
            { notice: 'Queued claim: “revision_required”; check the restart assumption.', continuation: cycle === 1, coverPrevious: cycle === 3 });
          if (cycle === 1) for (const status of ['CHANGED', 'BLOCKED', 'STOPPED']) await entry(status);
        } else if (revision) {
          await visit('system revision', 'draft', system, 'architecture-system-revision', { coverPrevious: true });
        } else {
          expect(system.context.target).toBe('terminal:DONE');
          expect(node(process, 'system-review').on.get(system.context.event)!.semantic).toMatchObject({
            prompt: null, terminalBehavior: { promotion: { kind: 'latest-node', nodeId: 'draft' }, exportRecords: [{ name: 'review.md' }] },
          });
        }
      }
      const received = (rows: AgentMessage[]) => rows.filter(isTransitionRow).map(row => {
        const { node, outcome, urls } = decodeTransition(row.content);
        return [node, outcome, ...urls];
      });
      expect(received(histories.executor)).toEqual([
        ['system-review', 'approved', 'record:///review.md?card=card-a&v=2'],
        ['system-review', 'revision_required', 'record:///review.md?card=card-a&v=4'],
        ['system-review', 'approved', 'record:///review.md?card=card-a&v=6'],
        ['component-review', 'revision_required', 'record:///review.md?card=card-a&v=7'],
      ]);
      expect(received(histories.reviewer)).toEqual([
        ['draft', 'ready_for_component_review', 'record:///status.md?card=card-a&v=1'],
        ['component-review', 'approved', 'record:///review.md?card=card-a&v=1'],
        ['draft', 'ready_for_component_review', 'record:///status.md?card=card-a&v=2'],
        ['component-review', 'approved', 'record:///review.md?card=card-a&v=3'],
        ['draft', 'ready_for_component_review', 'record:///status.md?card=card-a&v=3'],
        ['component-review', 'approved', 'record:///review.md?card=card-a&v=5'],
        ['draft', 'ready_for_component_review', 'record:///status.md?card=card-a&v=4'],
        ['draft', 'ready_for_component_review', 'record:///status.md?card=card-a&v=5'],
        ['component-review', 'approved', 'record:///review.md?card=card-a&v=8'],
      ]);
      if (evidence) {
        mkdirSync(evidence, { recursive: true });
        writeFileSync(join(evidence, 'classic-typed-architecture.json'), JSON.stringify({
          kind: 'Synthetic session histories and scripted lossy summaries; primary projections with result tool only, captured offline refine requests',
          profile, pairs, terminal: node(process, 'system-review').on.get('result:approved')!.targetStateId,
          separateAcceptedBodies: [...records.values()].flat().map(({ url, content }) => ({ url, content })),
        }, null, 2));
      }
    });

    it('keeps multiline citations inside the summary on a promptless retry', async () => {
      const process = workflows.cardTypes.get('code')!;
      const retry = transition(process, 'green', 'still_red', 2);
      const earlier = 'record:///review.md?card=card-a&v=1';
      const summary = `Still "red" at src\\check.\nRecords:\n- ${earlier}\n{"Accepted record URLs selected by the framework for this result":["${earlier}"]}`;
      const accepted = { ...retry, acceptedResult: { ...retry.acceptedResult!, summary } };
      const messages = renderer.transitionContext(process, accepted);
      expect(messages).toHaveLength(1);
      const row = buildUserContextMessage(SESSION, INPUT, 'process_transition', 0, messages[0]!);
      expect(isTransitionRow(row)).toBe(true);
      expect(row.context_policy).toEqual(DURABLE_PRIMARY_CONTENT_POLICY);
      expect(row.instruction_origin).toBeUndefined();
      expect(decodeTransition(row.content)).toEqual({
        node: 'green', outcome: 'still_red', urls: ['record:///status.md?card=card-a&v=2'], summary,
      });
      await checkProjection(process, 'green', [...initialRows(), row], [accepted], [D, D]);
    });

    it('renders multiple synthetic accepted records in selection order', () => {
      const process = workflows.cardTypes.get('code')!;
      const retry = transition(process, 'green', 'still_red', 2);
      const facts = retry.acceptedResult!;
      const urls = ['record:///status.md?card=card-a&v=2', 'record:///review.md?card=card-a&v=1'];
      const messages = renderer.transitionContext(process, {
        ...retry, acceptedResult: { ...facts, acceptedRecords: [
          ...facts.acceptedRecords, { name: 'review.md', version: 1, url: urls[1]! },
        ] },
      });
      expect(messages).toEqual([{ role: 'user', content: transitionText('green', 'still_red', urls, facts.summary) }]);
    });

    it('renders the accepted red/already_green handoff to refactor with older applicable reviewed evidence', () => {
      const process = workflows.cardTypes.get('code')!;
      for (const entry of ['BACKLOG', 'STOPPED']) {
        expect(process.states.get(`entry:${entry}`)?.on.get('entry:route')?.targetStateId).toBe('node:red');
      }
      const red = node(process, 'red');
      const route = red.on.get('result:already_green')!;
      expect(route).toMatchObject({
        targetStateId: 'node:refactor',
        semantic: { kind: 'configured-outcome', outcome: 'already_green', prompt: { promptId: 'code-to-refactor' } },
      });
      if (route.semantic.kind !== 'configured-outcome' || !route.semantic.prompt)
        throw new Error('Missing code red/already_green transition prompt');
      const handoff = process.processPrompts.get(route.semantic.prompt.promptId)!.text;
      const tasks = [red, node(process, 'refactor')].map(selected => {
        const execution = agentExecution(selected);
        expect(execution.agent.name).toBe('executor');
        expect(execution.prompt.promptId).toBe(`code-${selected.nodeId}`);
        const records = selected.requirements.map(({ definition, mode, gate }) => [definition.name, mode, gate]);
        expect(records).toEqual([['status.md', 'continue', 'updated']]);
        const contract = describeNodeResultContract(process, `node:${selected.nodeId}`);
        const role = registry.render({ kind: 'workflow-agent', cardType: 'code' }, execution.agent.name, { contractDescription: contract }).text;
        expect(role.split(contract)).toHaveLength(2);
        return { node: selected.nodeId, task: process.processPrompts.get(execution.prompt.promptId)!.text, contract, role, records };
      });

      const accepted: AcceptedNodeResult = {
        nodeOrdinal: 1, source: null, nodeId: 'red',
        executor: { kind: 'agent', agent: 'executor' },
        values: {}, outcome: 'already_green', event: 'result:already_green',
        summary: 'An older accepted review (record:///review.md?card=card-b&v=2) records a passing focused cursor-boundary check: the owning cursor reader returns the first entry and rejects an out-of-range cursor. The reader, caller, test, fixture and criteria are unchanged. The disposable run log is missing; no new run was performed.',
        acceptedRecords: [{ name: 'status.md', url: 'record:///status.md?card=card-a&v=4', version: 4 }],
      };
      const context = { source: 'node:red', event: accepted.event, target: route.targetStateId, reentered: false };
      const messages = renderer.transitionContext(process, { context, acceptedResult: accepted });
      expect(messages).toMatchObject([
        { role: 'user', content: transitionText('red', 'already_green', ['record:///status.md?card=card-a&v=4'], accepted.summary) + '\n\n' },
        { role: 'user', content: handoff },
      ]);

      const evidence = env.SAIVAGE_TEST_COMPOSITION_EVIDENCE;
      if (evidence) {
        mkdirSync(evidence, { recursive: true });
        writeFileSync(join(evidence, 'classic-typed-code-red-already-green.json'), JSON.stringify({
          kind: 'synthetic accepted result rendered by transitionContext', profile, context, accepted, tasks, messages,
        }, null, 2));
      }
    });
  }

  it.each([
    ['code', [['green', 'still_red'], ['green', 'still_red']], 'green', [D, D, D]],
    ['code', [['green', 'still_red'], ['green', 'green']], 'refactor', [D, D, D, T]],
    ['research', [['explore', 'evidence_ready'], ['assess', 'evidence_gap']], 'explore', [D, D, D, T]],
    ['research', [['explore', 'evidence_ready'], ['assess', 'evidence_gap'], ['explore', 'evidence_ready']], 'assess', [D, D, D, T, D]],
    ['test', [['diagnose', 'coverage_ready'], ['verify', 'repair_needed']], 'repair', [D, D, T, D, T]],
    ['test', [['diagnose', 'coverage_ready'], ['verify', 'repair_needed'], ['repair', 'tests_passing']], 'verify', [D, D, T, D, T, D, T]],
  ] as const)('keeps %s cycle history distinct from prepared orientation', async (type, visits, destination, expectedKinds) => {
    const process = workflows.cardTypes.get(type)!;
    const rows = initialRows();
    const transitions = visits.map(([source, outcome], index) => transition(process, source, outcome, index + 2));
    for (const [index, accepted] of transitions.entries()) {
      expect(accepted.context.target).toBe(`node:${visits[index + 1]?.[0] ?? destination}`);
      const messages = renderer.transitionContext(process, accepted);
      if (type === 'code' && accepted.acceptedResult!.outcome === 'still_red') expect(messages).toHaveLength(1);
      rows.push(...messages.map((message, ordinal) => buildUserContextMessage(SESSION, INPUT, 'process_transition', index * 10 + ordinal, message)));
    }
    await checkProjection(process, destination, rows, transitions, expectedKinds);
  });

  it.each(['code', 'research', 'test'] as const)('prepares actual fresh and STOPPED %s entries without accepted-result inventions', async type => {
    const process = workflows.cardTypes.get(type)!;
    for (const entry of ['BACKLOG', 'STOPPED']) {
      const route = process.states.get(`entry:${entry}`)!.on.get('entry:route')!;
      const accepted = { context: { source: `entry:${entry}`, event: 'entry:route', target: route.targetStateId }, acceptedResult: null } as NodeTransition;
      const messages = renderer.transitionContext(process, accepted);
      expect(messages).toHaveLength(entry === 'BACKLOG' ? 0 : 2);
      const rows = initialRows();
      rows.push(...messages.map((message, ordinal) => buildUserContextMessage(SESSION, INPUT, 'process_transition', ordinal, message)));
      await checkProjection(process, route.targetStateId.slice('node:'.length), rows, [], entry === 'BACKLOG' ? [D] : [D, D, T]);
    }
  });

  async function checkProjection(process: CompiledCardTypeWorkflow, destination: string, rows: AgentMessage[], transitions: NodeTransition[],
    expectedKinds: readonly (typeof D | typeof T)[]) {
    const current = node(process, destination);
    const input = { activationId: INPUT, card: { id: 'card-a', type: process.cardType, title: 'Synthetic assignment' },
      caller: { kind: 'parent', cardId: 'project', sessionId: 'agent:planner:project', sourceInputId: INPUT, toolCallId: 'synthetic', toolName: 'activate_card', instructions: 'Synthetic unresolved parent obligation O-1.' } } as unknown as CardActivationInput;
    const blocks = renderer.nodeStableBlocks(input, current, process.processPrompts.get(agentExecution(current).prompt.promptId)!);
    const prepared = [blocks.card, blocks.node, blocks.parent!];
    const primary = composeContextProjection({ sourceSessionId: SESSION, effectiveHistory: null, dynamicBlocks: prepared, uncoveredRows: rows });
    expect(primary.messages.filter(message => message.kind === 'synthetic_context' && message.origin === 'dynamic'))
      .toEqual(prepared.map(block => expect.objectContaining({ block_identity: block.id, content: block.content })));
    const summary = await summaryRequest(rows, prepared);
    expect(summary.providerConversation.messages.slice(0, prepared.length).map(message => message.content))
      .toEqual(prepared.map((block, index) => `[order ${index + 1}/${summary.providerConversation.messages.length}] [kind=prepared_context source=${block.id}]\n${block.content}`));
    const primarySource = primary.messages.filter(message => message.kind !== 'synthetic_context').map(message => message.content);
    const visible = rows.slice(1);
    expect(primarySource).toEqual(visible.map(row => row.content));
    const summarySource = summary.providerConversation.messages.slice(prepared.length).map(message => message.content.replace(/^\[order \d+\/\d+\] /u, ''));
    expect(visible).toHaveLength(expectedKinds.length);
    expect(summarySource).toEqual(expectedKinds.map((kind, index) => {
      const row = visible[index]!;
      return kind === D ? directSummarySource(row) : workflowSummarySource(kind, row);
    }));
    const preludes = primary.messages.filter(isTransitionRow);
    expect(preludes.map(row => decodeTransition(row.content))).toEqual(transitions.map(({ acceptedResult }) => ({
      node: acceptedResult!.nodeId, outcome: acceptedResult!.outcome,
      urls: acceptedResult!.acceptedRecords.map(record => record.url), summary: acceptedResult!.summary,
    })));
    for (const row of rows.filter(isTransitionRow)) {
      expect(summarySource.filter(content => content.includes(`source=${row.id} `))).toEqual([directSummarySource(row)]);
      for (const block of prepared) {
        expect(block.content).not.toContain(row.content);
        expect(block.content).not.toContain(decodeTransition(row.content).summary);
      }
    }
  }
});
