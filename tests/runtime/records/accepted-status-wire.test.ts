import { typedPromptRoot } from '../../helpers/system-template-config.js';
import { expect, it, jest } from '@jest/globals';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryCandidateAvailability } from '../../../src/agents/candidate-availability.js';
import { InvocationService } from '../../../src/agents/invocation-service.js';
import { NO_FRESHNESS_EFFECTS, validateConversation } from '../../../src/contracts/index.js';
import { canonicalJson } from '../../../src/schemas/index.js';
import { appendConversationBatch, readConversation } from '../../../src/persistence/conversation-file.js';
import { compact, prepareCompaction } from '../../../src/runtime/actors/compaction/compactor.js';
import { estimateMessageTokens } from '../../../src/runtime/actors/compaction/round-classifier.js';
import { buildPreparedInvocationContext } from '../../../src/runtime/actors/context/context-blocks.js';
import { appendActivationMarker, buildUserContextMessage, providerConversationProjection } from '../../../src/runtime/actors/conversation-session.js';
import type { PreparedLlmInvocationInput } from '../../../src/runtime/actors/llm-invocation.js';
import { bootstrapContextSupplier } from '../../../src/runtime/records/bootstrap-context.js';
import { compileProjectWorkflows } from '../../../src/runtime/card-process/card-process-config.js';
import { prepareRecordPromptContent } from '../../../src/runtime/records/record-prompt-content.js';
import { TEST_SAIVAGE_CONFIG } from '../../helpers/test-saivage-config.js';
import { CardService, initProjectTree, TEST_WORKFLOWS } from '../../helpers/canonical-project.js';
import { noCompactionProgress } from '../../helpers/executing-llm-snapshot.js';
import { invocationProviderRegistry } from '../../helpers/invocation-provider-fixture.js';
import { deterministicSummarySerialization } from '../../helpers/summary-serialization.js';
import { plannerStatusWriter } from '../../helpers/status-write.js';

const sessionId = 'agent:planner:project' as const;
const chain = ['chat', 'codex', 'responses'].map(provider => ({ provider, account: null, model: 'model-a' }));
const large = 'A'.repeat(16_384);
const cases: { name: string; body: string; cut?: string }[] = [
  { name: 'tiny', body: 'x' },
  { name: 'repeated', body: large },
  { name: 'escaped', body: 'α"\\\n{{recordSelection}}😀'.repeat(640) },
  { name: 'miss', body: large },
  { name: 'edit-only', body: large },
  { name: 'override', body: large },
  { name: 'marked', body: large },
  ...['full', 'preview'].flatMap(size => ['before', 'between', 'after'].map(cut => ({
    name: `${size}-${cut}`, body: 'Z'.repeat(size === 'full' ? 32_768 : 32_769), cut,
  }))),
];

it.each(cases)('measures admitted accepted-status plans: $name', async scenario => {
  const { name, body, cut } = scenario;
  const projectRoot = mkdtempSync(join(tmpdir(), 'accepted-status-'));
  const fetch = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected transport'));
  try {
    const files = initProjectTree(projectRoot);
    const store = new CardService(projectRoot);
    let workflows = TEST_WORKFLOWS;
    if (name === 'override' || name === 'marked') {
      const dir = join(projectRoot, '.saivage/config/prompts/process/project');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'changed-record-with-body.md'),
        `${name === 'marked' ? '{{show_once}}' : ''}{{recordSelection}}\n{{recordDataOrWrite}}`);
      workflows = compileProjectWorkflows(TEST_SAIVAGE_CONFIG, { defaultPromptRoot: typedPromptRoot, projectRoot });
    }
    const plan = workflows.cardTypes.get('project')!.states.get('node:plan')!;
    if (plan.kind !== 'node') throw new Error('Missing plan node');
    const node = plan;
    store.acceptRecord('project', 'brief.md', 'Fixed scope.', { kind: 'agent', agent: 'analyst' });
    store.openRecord('project', 'status.md');
    appendActivationMarker(files, sessionId, {
      event: 'activation_open', agent_name: 'planner', card_id: 'project', input_id: randomUUID(),
      instructions: { kind: 'unavailable', reason: 'not_recorded' },
    });
    const { definition, resultPolicy, write } = plannerStatusWriter(projectRoot, store);
    const tools = [definition];
    const service = new InvocationService({
      projectRoot, freshness: NO_FRESHNESS_EFFECTS, candidateAvailability: new MemoryCandidateAvailability(),
      registry: invocationProviderRegistry(chain, {
        codex: { transportProtocol: 'openai-codex-backend' },
        responses: { transportProtocol: 'openai-responses' },
      }),
    });
    const totals = chain.map(() => ({ bytes: 0, estimate: 0 }));
    const postCut = cut ? chain.map(() => ({ bytes: 0, estimate: 0 })) : undefined;
    let turns = 0, reads = 0, summaries = 0;
    function measure(input: PreparedLlmInvocationInput) {
      const admission = service.preparePrimaryRequestAdmission(input);
      if (admission.kind !== 'admitted') throw new Error('No admitted plan');
      expect(admission.candidates.length).toBe(chain.length);
      turns++;
      admission.candidates.forEach((v, i) => {
        if (v.kind !== 'admitted') throw new Error('Candidate did not fit');
        expect(v.candidate.provider === chain[i]!.provider).toBe(true);
        const request = v.plan.request;
        const decoded = JSON.parse(request.serializedBody);
        const items: { role?: string; content: string | { text: string }[] }[] = decoded.messages ?? decoded.input;
        const texts = (role: string) => items.filter(item => item.role === role)
          .map(item => typeof item.content === 'string' ? item.content : item.content[0]!.text);
        expect(texts('user')).toEqual(input.providerConversation.messages.filter(m => m.role === 'user').map(m => m.content));
        const bootstrap = input.preparedContext.recordBlocks[0]!.content;
        expect(bootstrap).toContain('"content":"Fixed scope."');
        expect(texts('system').filter(text => text === bootstrap)).toHaveLength(1);
        const { name: toolName, description, parameters } = definition.function;
        const offered = { name: toolName, description, parameters };
        expect(decoded.tools).toEqual(decoded.messages
          ? [{ type: 'function', function: offered }] : [{ type: 'function', ...offered }]);
        const bytes = Buffer.byteLength(request.serializedBody);
        expect(request.requestHash === createHash('sha256').update(request.serializedBody).digest('hex')).toBe(true);
        expect(request.estimatedWireInputTokens).toBe(Math.ceil(bytes / 4));
        totals[i]!.bytes += bytes;
        totals[i]!.estimate += request.estimatedWireInputTokens;
        if (postCut && summaries > 0) {
          postCut[i]!.bytes += bytes;
          postCut[i]!.estimate += request.estimatedWireInputTokens;
        }
      });
    }
    const current = () => readConversation(projectRoot, sessionId);
    function prepare(boundary?: string) {
      const inputId = randomUUID();
      const owner = new CardService(projectRoot);
      const read = jest.spyOn(owner, 'readRecordCurrent');
      const prepared = bootstrapContextSupplier(owner, owner.read('project')!, node)({ inputId, conversation: current() });
      expect(read.mock.calls.map(args => args[1])).toEqual(['brief.md', 'status.md']);
      reads += read.mock.calls.length;
      if (prepared.rows.length) appendConversationBatch(files, prepared.rows);
      const conversation = current();
      const rows = conversation.sourceRows;
      const start = boundary === 'before' ? rows.findIndex(row => row.kind === 'tool_call')
        : boundary === 'between' ? rows.findIndex(row => row.id === prepared.rows[0]!.id) : rows.length;
      expect(start).toBeGreaterThanOrEqual(0);
      const tail = rows.slice(start).reduce((sum, row) => sum + estimateMessageTokens(row), 0);
      const preparedCompaction = prepareCompaction({
        context_utilization_fraction: 0.8, trigger_fraction: 0.8,
        tail_fraction: tail / 65_536, snap: 'compact_straddler',
      }, 'system', tools, 65_536, 2000);
      const input: PreparedLlmInvocationInput = {
        inputId, sessionId, agentName: 'planner', agentId: sessionId, systemPrompt: 'system',
        providerConversation: providerConversationProjection(conversation, prepared.recordBlocks, prepared.recordProjections),
        tools, compiledToolContracts: [resultPolicy], terminalToolNames: [], modelParams: { temperature: 0 },
        preparedCompaction, preparedContext: buildPreparedInvocationContext({
          instructionText: 'system', compiledTools: [resultPolicy], terminalToolNames: [], stableBlocks: [],
          recordBlocks: prepared.recordBlocks, recordProjections: prepared.recordProjections, preparedCompaction,
        }),
        capabilityRequest: { requiresTools: true }, routePass: { kind: 'ordinary', candidateChain: chain },
      };
      measure(input);
      return { input, rows: prepared.rows, tailIds: rows.slice(start).map(row => row.id) };
    }
    if (cut) appendConversationBatch(files, [buildUserContextMessage(sessionId, randomUUID(),
      'continuation_hook', 0, { role: 'user', content: 'Earlier work. '.repeat(1800) })]);
    const initial = prepare();
    if (name === 'edit-only') store.editRecord('project', 'status.md', body);
    else await write(initial.input, body);
    if (name === 'miss') store.editRecord('project', 'status.md', 'B'.repeat(body.length));
    store.closeRecord('project', 'status.md', 'planner');
    const accepted = prepare(cut);
    const prompt = accepted.rows.find(row => row.kind === 'record_prompt')!;
    const observation = prompt.record_observations![0]!.observed;
    expect(observation.selection.kind).toBe('accepted');
    expect(observation.exposure.kind).toBe(name.startsWith('preview') ? 'excerpt' : 'full_body');
    const visible = (input: PreparedLlmInvocationInput) =>
      input.providerConversation.messages.some(m => m.content === prompt.content);
    const hit = !name.startsWith('preview') && !['tiny', 'miss', 'edit-only', 'marked'].includes(name);
    const value = prepareRecordPromptContent(name === 'miss' ? 'B'.repeat(body.length) : body, 'record:///status.md?card=project');
    expect(prompt.content).toContain(value);
    expect(visible(accepted.input)).toBe(!hit);
    const check = (input: PreparedLlmInvocationInput, boundary?: string) => {
      const messages = input.providerConversation.messages;
      const reference = messages.filter(m => m.content.includes('nearest `write`'));
      expect(reference.length).toBe(hit && (!boundary || boundary === 'before') ? 1 : 0);
      const supplement = messages.findIndex(m => m.kind === 'synthetic_context' && m.block_identity.startsWith('current-accepted:'));
      expect(supplement).toBe(boundary === 'after' ? 1 : -1);
      if (observation.selection.kind !== 'accepted') throw new Error('Missing acceptance');
      const locator = observation.selection.locator;
      expect(messages.some(m => m.content.includes(locator))).toBe(true);
      const occurrences = messages.filter(m => m.kind === 'record_prompt' && m.id === prompt.id);
      expect(occurrences).toHaveLength(boundary === 'after' ? 0 : 1);
      const line = prompt.content.split('\n')[0]!;
      expect(line).toContain(`accepted \`${locator}\` (entry ${observation.selection.entry_id})`);
      expect(line).toContain(name.startsWith('preview') ? 'Shortened display preview of current.' : 'Data supplied for current.');
      if (boundary === 'after') {
        expect(messages[1]!.content).toContain(value);
        expect(messages[1]!.content).toContain(observation.selection.entry_id);
        expect(messages[2]!).toMatchObject({ origin: 'context_boundary' });
      } else {
        const projected = occurrences[0]!.content;
        expect(projected.split('\n')[0]).toBe(line);
        if (reference.length) {
          expect(projected).not.toContain(value);
          const position = messages.findIndex(m => m === occurrences[0]);
          const call = messages.slice(0, position).find(m => m.kind === 'tool_call')!;
          expect(JSON.parse(JSON.parse(call.content).tool_calls[0].function.arguments).content).toBe(body);
        } else expect(projected).toBe(prompt.content);
      }
    };
    check(accepted.input);
    let expected = accepted.input.providerConversation;
    if (cut) {
      const source = current();
      const result = await compact({
        strategy: 'authoritative_context_recovery', summaryRefusal: null, conversations: files,
        input: accepted.input, signal: new AbortController().signal, progress: noCompactionProgress,
        summarizerProvider: {
          candidate: chain[0]!, contextWindowTokens: 100000, maxOutputTokens: 10000,
          materializeImage: async () => { throw new Error('Unexpected image'); },
          serializeSummaryRequest: deterministicSummarySerialization,
          completeTurn: async request => {
            summaries++;
            const text = request.providerConversation.messages.map(m => m.content).join('\n');
            expect(text.includes('nearest `write`')).toBe(false);
            expect(text.includes(prompt.content)).toBe(cut === 'after');
            return { result: { kind: 'message' as const, content: 'Earlier work summarized.' }, provider_exchanges: [], chatFinishControl: 'absent' as const };
          }, projectProviderExchange: () => [],
        },
      });
      if (result.kind !== 'compacted') throw new Error('Expected reduction');
      expect(summaries).toBeGreaterThan(0);
      const reloaded = current();
      expect(reloaded.sourceRows.map(row => row.id)).toEqual(accepted.tailIds);
      const successor = { ...accepted.input, providerConversation: result.providerConversation };
      const { recordBlocks, recordProjections } = successor.preparedContext;
      const marker = source.sourceRows[0]!;
      const prospective = validateConversation(sessionId,
        source.sourceRows.slice(source.sourceRows.length - accepted.tailIds.length),
        { markerId: marker.id, inputId: JSON.parse(marker.content).input_id, activeSegmentKind: 'initial', startOrdinal: 0 },
        { ...reloaded.compactedGenesis!, latestRestartVersion: reloaded.latestRestartVersion, history: reloaded.effectiveCompactedHistory! });
      for (const conversation of [prospective, reloaded]) {
        const projected = providerConversationProjection(conversation, recordBlocks, recordProjections);
        expect(canonicalJson(projected) === canonicalJson(result.providerConversation)).toBe(true);
      }
      check(successor, cut);
      measure(successor);
      expected = result.providerConversation;
    }
    const reentry = prepare();
    expect(reentry.rows.length).toBe(0);
    expect(reentry.input.providerConversation).toEqual(expected);
    check(reentry.input, cut);
    if (cut === 'before') {
      store.openRecord('project', 'status.md');
      const currentHead = store.discardRecord('project', 'status.md');
      const refresh = prepare();
      expect(refresh.rows.map(row => row.kind)).toEqual(['record_observation']);
      const messages = refresh.input.providerConversation.messages;
      const shown = messages.find(m => m.kind === 'record_prompt' && m.id === prompt.id)!;
      expect(shown.content).toBe(expected.messages.find(m => m.kind === 'record_prompt' && m.id === prompt.id)!.content);
      if (observation.selection.kind !== 'accepted') throw new Error('Missing acceptance');
      expect(messages[1]!.content).toContain('head refresh');
      expect(messages[1]!.content).toContain(currentHead.headId);
      expect(messages[1]!.content).toContain(observation.selection.entry_id);
      expect(messages[1]!.content).toContain(observation.selection.locator);
      expect(messages[1]!.content).not.toContain(value);
    }
    if (name === 'repeated') {
      store.openRecord('project', 'status.md');
      await write(reentry.input, 'C'.repeat(body.length));
      const draft = prepare();
      expect(draft.rows.length).toBe(0);
      expect(draft.input.providerConversation.messages.filter(m => m.content.includes('nearest `write`')).length).toBe(1);
      store.closeRecord('project', 'status.md', 'planner');
      expect(prepare().rows.length).toBe(1);
      const last = prepare();
      expect(last.rows.length).toBe(0);
      expect(last.input.providerConversation.messages.filter(m => m.content.includes('nearest `write`')).length).toBe(2);
      // Matched pre-projection control: same six requests and candidate order.
      totals.forEach(({ bytes, estimate }, i) => {
        expect(bytes).toBeLessThan([283117, 283586, 283850][i]!);
        expect(estimate).toBeLessThan([70782, 70897, 70963][i]!);
      });
    }
    expect(fetch).not.toHaveBeenCalled();
    console.info(JSON.stringify({ name, turns, reads, summaries, totals, postCut }));
  } finally {
    jest.restoreAllMocks();
    rmSync(projectRoot, { recursive: true, force: true });
  }
});
