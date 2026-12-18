import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { MemoryCandidateAvailability } from '../../src/agents/candidate-availability.js';
import { InvocationService, type InvocationRequest } from '../../src/agents/invocation-service.js';
import { responsesProducerAccountId } from '../../src/agents/llm-openai-responses-account.js';
import { responsesInputFromProviderConversation } from '../../src/agents/llm-openai-responses-mapper.js';
import { LocalExactAdmissionError, localAdmissionFailureReason, projectAdmissionDiagnostics } from '../../src/contracts/index.js';
import { prepareCompaction } from '../../src/runtime/actors/compaction/compactor.js';
import { composeContextProjection } from '../../src/runtime/actors/context/composition-projector.js';
import { appendActivationMarker, providerConversationProjection } from '../../src/runtime/actors/conversation-session.js';
import { bootstrapContextSupplier } from '../../src/runtime/records/bootstrap-context.js';
import { appendConversationBatch, readConversation } from '../../src/persistence/conversation-file.js';
import type { ContextBlock } from '../../src/contracts/index.js';
import { agentMessageSchema, canonicalJson, type AgentMessage } from '../../src/schemas/index.js';
import { validateConversation } from '../../src/contracts/index.js';
import { plannerStatusWriter } from '../helpers/status-write.js';
import { toolRowPolicies } from '../helpers/row-policy-fixtures.js';
import type { SaivageConfig } from '../../src/schemas/saivage-config.js';
import type { Candidate } from '../../src/contracts/provider-candidate.js';
import type { ToolDefinition } from '../../src/contracts/index.js';
import { NO_FRESHNESS_EFFECTS } from '../../src/contracts/index.js';
import { ProviderRegistry } from '../../src/agents/provider.js';
import { DEFAULT_SAIVAGE_CONFIG } from '../../src/config/system-templates/registry.js';
import { chatSuccess, invocationProviderRegistry, serverUnavailable } from '../helpers/invocation-provider-fixture.js';
import { CardService, initProjectTree, TEST_WORKFLOWS } from '../helpers/canonical-project.js';
import { publishThreeGenerationCompactedConversation } from '../helpers/compacted-conversation-fixture.js';
import { responsesBundle } from '../helpers/responses-producer-fixture.js';
import { readProviderExchangeEntries } from '../../src/persistence/provider-exchange-log.js';
import { projectProviderExchange } from '../../src/agents/provider-exchange-outbound.js';
import { scriptedResponses } from '../helpers/scripted-responses.js';
import { createHash, randomUUID } from 'node:crypto';

const A: Candidate = { provider: 'cand-a', account: null, model: 'model-a' };
const B: Candidate = { provider: 'cand-b', account: null, model: 'model-b' };
const C: Candidate = { provider: 'cand-c', account: null, model: 'model-c' };
const SESSION = 'agent:planner:project';
const TOOL: ToolDefinition = { type: 'function', function: { name: 'probe_tool', description: 'probe', parameters: { type: 'object', properties: {} } } };
const roots: string[] = [];

function preparedCompactionFixture() {
  return prepareCompaction({ context_utilization_fraction: 0.8, trigger_fraction: 0.8, tail_fraction: 0.25, snap: 'compact_straddler' }, 'system', [TOOL], 80_000, 2_000);
}

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true });
});

function request(chain: readonly Candidate[]): InvocationRequest {
  return {
    inputId: '00000000-0000-4000-8000-000000000002',
    agentName: 'planner',
    sessionId: SESSION,
    systemPrompt: 'system',
    providerConversation: { sourceSessionId: SESSION, messages: [] },
    tools: [TOOL],
    terminalToolNames: [],
    modelParams: { temperature: 0 },
    preparedCompaction: preparedCompactionFixture(),
    capabilityRequest: { requiresTools: true, requiresExclusiveToolChoice: true },
    routePass: { kind: 'ordinary', candidateChain: [...chain] },
  };
}

function message(id: string, content: string) {
  return agentMessageSchema.parse({ id, session_id: SESSION, role: 'user', kind: 'text', content, context_policy: { kind: 'content', storage: 'durable', replacement: { kind: 'retain' }, audience: 'primary_and_summarizer', evidence: { kind: 'none' }, compactable: true }, round_id: `r-pre-${'0'.repeat(32)}`, message_index: 0, block_index: 0, timestamp: '2026-08-16T00:00:00.000Z' });
}

function temporaryRoot() {
  const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-primary-admission-'));
  roots.push(projectRoot);
  return projectRoot;
}

function service(candidates: readonly Candidate[], overrides: Record<string, SaivageConfig['providers'][string]['capabilities']> = {}, projectRoot = temporaryRoot()): InvocationService {
  return new InvocationService({ projectRoot, freshness: NO_FRESHNESS_EFFECTS, registry: invocationProviderRegistry(candidates, overrides), candidateAvailability: new MemoryCandidateAvailability() });
}

describe('ordinary primary-request local admission', () => {
  it('uses only unmarked settled writes across Chat, Codex and native Responses replay', async () => {
    const fetch = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected request'));
    const root = temporaryRoot();
    const files = initProjectTree(root);
    const store = new CardService(root);
    const node = TEST_WORKFLOWS.cardTypes.get('project')!.states.get('node:plan')!;
    if (node.kind !== 'node') throw new Error('Missing plan');
    store.acceptRecord('project', 'brief.md', 'Fixed scope.', { kind: 'agent', agent: 'analyst' });
    store.openRecord('project', 'status.md');
    const supplier = bootstrapContextSupplier(store, store.read('project')!, node);
    const prepare = () => supplier({ inputId: randomUUID(), conversation: readConversation(root, SESSION) });
    const writer = plannerStatusWriter(root, store);
    const svc = service([A, B, C], {
      [A.provider]: { transportProtocol: 'openai-codex-backend' },
      [B.provider]: { transportProtocol: 'openai-responses' },
    }, root);
    const source = randomUUID();
    const body = 'status-unique-α😀"\\\n{{recordSelection}}'.repeat(60);
    appendActivationMarker(files, SESSION, {
      event: 'activation_open', agent_name: 'planner', card_id: 'project', input_id: source,
      instructions: { kind: 'unavailable', reason: 'not_recorded' },
    });
    appendConversationBatch(files, prepare().rows);
    const write = async (value: string) => {
      await writer.write({ inputId: randomUUID(), sessionId: SESSION }, value);
      store.closeRecord('project', 'status.md', 'planner');
      const prepared = prepare();
      appendConversationBatch(files, prepared.rows);
      return prepared;
    };
    const first = await write(body);
    const rows = readConversation(root, SESSION).sourceRows;
    const index = rows.findIndex(row => row.kind === 'tool_call');
    const call = rows[index]!;
    const settlement = rows[index + 1]!;
    const acceptance = rows[index + 2]!;
    const selection = acceptance.record_observations![0]!.observed.selection;
    if (selection.kind !== 'accepted') throw new Error('Missing accepted write');
    const citation = `accepted \`${selection.locator}\` (entry ${selection.entry_id})`;
    expect(acceptance.content.split('\n')[0]).toContain(citation);
    const before = rows.slice(0, index);
    const bundle = responsesBundle(SESSION, randomUUID(), B, '{"success":true,"data":"ok"}');
    const native = JSON.parse(bundle[0]!.content);
    const nativeCall = native.output.at(-1);
    nativeCall.name = 'write';
    nativeCall.id = 'different-native-only';
    nativeCall.arguments = JSON.stringify({ path: 'record:///status.md?card=project', content: 'different-write' });
    bundle[0]!.content = JSON.stringify(native);
    const visible = agentMessageSchema.parse({
      ...message(`${native.source_input_id}:message`, 'Visible assistant text'), role: 'assistant',
      provider_projection: { ...bundle[1]!.provider_projection, projection_kind: 'assistant_message' },
    });
    const textPair = [{ ...bundle[0]!, content: JSON.stringify({ ...native, projection_message_ids: [visible.id] }) }, visible];
    const inputId = call.id.split(':')[0]!;
    const marked = responsesBundle(SESSION, inputId, B, '{"success":true,"data":"ok"}');
    const privateRow = { ...marked[0]!, content: JSON.stringify({ ...native, source_input_id: inputId, projection_message_ids: [call.id] }) };
    const markedCall = { ...call, provider_projection: marked[1]!.provider_projection };
    function check(history: readonly AgentMessage[], hit: boolean, hasNative: boolean, prepared = first) {
      const projection = providerConversationProjection(validateConversation(SESSION, history),
        prepared.recordBlocks, prepared.recordProjections);
      const occurrence = projection.messages.find(m => m.kind === 'record_prompt' && m.id === acceptance.id)!;
      expect(occurrence.content === acceptance.content).toBe(!hit);
      expect(occurrence.content.includes('nearest `write`')).toBe(hit);
      expect(occurrence.content.includes('record:///status.md?card=project&v=1')).toBe(true);
      expect(occurrence.content.split('\n')[0]).toEqual(acceptance.content.split('\n')[0]);
      expect(occurrence.content.split('\n').slice(2)).toEqual(acceptance.content.split('\n').slice(2));
      const admit = (chain: Candidate[]) => {
        const admission = svc.preparePrimaryRequestAdmission({ ...request(chain), tools: [writer.definition], providerConversation: projection });
        if (admission.kind !== 'admitted') throw new Error('Expected local admission');
        return admission.candidates.map(verdict => {
          if (verdict.kind !== 'admitted') throw new Error('Candidate did not fit');
          const plan = verdict.plan.request;
          const wire = plan.serializedBody;
          expect(plan.requestHash === createHash('sha256').update(wire).digest('hex')).toBe(true);
          expect(plan.estimatedWireInputTokens).toBe(Math.ceil(Buffer.byteLength(wire) / 4));
          expect(wire.includes('different-native-only')).toBe(hasNative && verdict.candidate.provider === B.provider);
          expect(wire.includes('recordProjections') || wire.includes('record_observations')).toBe(false);
          const decoded = JSON.parse(wire);
          const items: any[] = decoded.messages ?? decoded.input;
          const users = items.filter(item => item.role === 'user')
            .map(item => typeof item.content === 'string' ? item.content : item.content[0].text);
          expect(users.filter(text => text.includes(citation))).toEqual([occurrence.content]);
          const position = items.findIndex(item => item.role === 'user' &&
            (typeof item.content === 'string' ? item.content : item.content[0].text) === occurrence.content);
          expect(position).toBeGreaterThan(0);
          if (hit) {
            const calls = items.slice(0, position).map(item => item.tool_calls?.[0]?.function ?? item)
              .filter(item => item.name === 'write');
            expect(calls.length).toBe(1);
            expect(JSON.parse(calls[0].arguments).content === body).toBe(true);
            expect(occurrence.content.includes(JSON.stringify(body))).toBe(false);
          }
          if (hasNative && verdict.candidate.provider === B.provider)
            expect(items.some(item => canonicalJson(item) === canonicalJson(nativeCall))).toBe(true);
          return plan.requestHash;
        });
      };
      expect(admit([A, B, C])).toEqual([A, B, C].flatMap(candidate => admit([candidate])));
      return projection.messages;
    }
    check(rows, true, false);
    const protectedOccurrence = agentMessageSchema.parse({
      ...acceptance, context_policy: { ...acceptance.context_policy, compactable: false },
    });
    const protectedMessages = check([...before, call, settlement, protectedOccurrence], false, false);
    expect(protectedMessages.some(m => m.kind === 'synthetic_context' && m.block_identity.startsWith('current-accepted:'))).toBe(false);
    expect(() => validateConversation(SESSION, bundle)).toThrow(/private function item/);
    bundle[1] = agentMessageSchema.parse({ ...bundle[1], tool: 'write', content: JSON.stringify({ role: 'assistant', tool_calls: [
      { type: 'function', id: nativeCall.call_id, function: { name: nativeCall.name, arguments: nativeCall.arguments } },
    ] }) });
    bundle[2] = agentMessageSchema.parse({ ...bundle[2], tool: 'write' });
    check([...before, call, settlement, ...bundle, acceptance], false, true);
    expect(() => validateConversation(SESSION, [...before, call, settlement, ...textPair, acceptance])).toThrow();
    expect(() => validateConversation(SESSION, [...before, privateRow, markedCall, settlement, acceptance])).toThrow();
    expect(() => validateConversation(SESSION, [...before, call, ...textPair, settlement, acceptance])).toThrow();
    const failed = '{"success":false,"error":"synthetic failed write"}';
    const policies = toolRowPolicies({ content: failed, settlementOrigin: 'execution_failed' });
    const failureId = randomUUID();
    const failedCall = agentMessageSchema.parse({
      ...call, id: `${failureId}:tool-call:failed`, tool_call_id: 'failed', context_policy: policies.call,
      content: JSON.stringify({ role: 'assistant', tool_calls: [{ id: 'failed', type: 'function',
        function: { name: 'write', arguments: JSON.stringify({ path: 'other.txt', content: 'other' }) } }] }),
    });
    const failedResult = agentMessageSchema.parse({
      ...settlement, id: `${failureId}:tool-result:failed`, tool_call_id: 'failed', record_observations: undefined,
      context_policy: policies.result, content: failed,
    });
    check([...before, call, settlement, failedCall, failedResult, acceptance], false, false);

    // Direct projection also consumes rows whose embedded identity would fail canonical admission.
    function checkProof(exchange: AgentMessage[], hit: boolean) {
      const projection = composeContextProjection({
        sourceSessionId: SESSION, effectiveHistory: null, dynamicBlocks: first.recordBlocks,
        recordProjections: first.recordProjections, uncoveredRows: [...before, ...exchange, acceptance],
      });
      const prompt = projection.messages.find(m => m.kind === 'record_prompt' && m.id === acceptance.id)!;
      expect(prompt.content.includes('nearest `write`')).toBe(hit);
      expect(prompt.content === acceptance.content).toBe(!hit);
    }
    function later(tool: string, embeddedName: string): AgentMessage[] {
      const wrapper = JSON.parse(failedCall.content);
      wrapper.tool_calls[0].function.name = embeddedName;
      return [{ ...failedCall, tool, content: JSON.stringify(wrapper) }, { ...failedResult, tool }];
    }
    checkProof([call, settlement], true);
    checkProof([call, settlement, ...later('write', 'read')], false);
    checkProof([call, settlement, ...later('read', 'write')], false);
    const wrongId = JSON.parse(call.content);
    wrongId.tool_calls[0].id = 'not-the-logged-id';
    checkProof([{ ...call, content: JSON.stringify(wrongId) }, settlement], false);
    for (const tool of ['read', 'run_command']) {
      checkProof([call, settlement, ...later(tool, tool)], true);
      checkProof([call, ...later(tool, tool), settlement], true);
    }
    checkProof([call, failedCall, settlement, failedResult], false);
    checkProof([call, failedCall, failedResult, settlement], false);
    expect(() => composeContextProjection({
      sourceSessionId: SESSION, effectiveHistory: null, dynamicBlocks: first.recordBlocks,
      recordProjections: first.recordProjections, uncoveredRows: [{ ...call, content: '{}' }],
    })).toThrow(/must have exactly one entry in tool_calls/);

    const altered = JSON.parse(call.content);
    const fn = altered.tool_calls[0].function;
    const raw = fn.arguments;
    for (const [argumentsText, hit] of [
      [JSON.stringify(JSON.parse(raw), null, 2), true],
      [`{"content":"other",${raw.slice(1)}`, false],
      ['{', false],
      [JSON.stringify({ ...JSON.parse(raw), path: 'record:///status.md?card=project&v=1' }), false],
    ] as const) {
      fn.arguments = argumentsText;
      check([...before, { ...call, content: JSON.stringify(altered) }, settlement, acceptance], hit, false);
    }
    store.openRecord('project', 'status.md');
    const second = await write(body);
    const suffix = readConversation(root, SESSION).sourceRows.slice(rows.length);
    const messages = check([...before, call, settlement, ...bundle, acceptance, ...suffix], false, true, second);
    expect(messages.some(m => m.content.includes('nearest `write`') && m.content.includes('&v=2'))).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('replays uncovered Planner record prompts in Responses plans even behind a fitting Codex candidate', async () => {
    const fetch = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected request'));
    const root = temporaryRoot();
    const files = initProjectTree(root);
    const store = new CardService(root);
    const node = TEST_WORKFLOWS.cardTypes.get('project')!.states.get('node:plan')!;
    if (node.kind !== 'node') throw new Error('Missing project plan node.');
    const brief = 'Accepted "scope"\nα';
    const initialStatus = 'Draft "first"\nβ';
    const changedStatus = 'Revised "second"\nγ';
    store.acceptRecord('project', 'brief.md', brief, { kind: 'agent', agent: 'analyst' });
    store.openRecord('project', 'status.md');
    store.editRecord('project', 'status.md', initialStatus);
    const supplier = bootstrapContextSupplier(store, store.read('project')!, node);
    appendActivationMarker(files, SESSION, {
      event: 'activation_open', agent_name: 'planner', card_id: 'project', input_id: randomUUID(),
      instructions: { kind: 'unavailable', reason: 'not_recorded' },
    });
    const svc = service([A, B, C], {
      [A.provider]: { transportProtocol: 'openai-codex-backend' },
      [B.provider]: { transportProtocol: 'openai-responses' },
      [C.provider]: { transportProtocol: 'openai-responses' },
    }, root);

    function prepare() {
      const inputId = randomUUID();
      const prepared = supplier({ inputId, conversation: readConversation(root, SESSION) });
      if (prepared.rows.length) appendConversationBatch(files, prepared.rows);
      const conversation = readConversation(root, SESSION);
      const providerConversation = providerConversationProjection(conversation, prepared.recordBlocks, prepared.recordProjections);
      function admit(chain: Candidate[]) {
        const admission = svc.preparePrimaryRequestAdmission({ ...request(chain), inputId, providerConversation });
        if (admission.kind !== 'admitted') throw new Error('Expected local admission.');
        expect(admission.executionAuthority.admittedCandidateIdentities).toEqual(chain);
        expect(admission.candidates.map(v => v.candidate)).toEqual(chain);
        return admission.candidates.map(verdict => {
          if (verdict.kind !== 'admitted') throw new Error('Expected every candidate to fit.');
          return verdict.plan.request;
        });
      }
      const codex = admit([A])[0]!;
      const responses = admit([B])[0]!;
      const mixed = admit([A, B]);
      expect(mixed.map(plan => plan.serializedBody)).toEqual([codex.serializedBody, responses.serializedBody]);
      function decode(plan: typeof responses) {
        expect(plan.imageCount).toBe(0);
        expect(plan.requestHash).toBe(createHash('sha256').update(plan.serializedBody).digest('hex'));
        expect(plan.estimatedWireInputTokens).toBe(Math.ceil(Buffer.byteLength(plan.serializedBody, 'utf8') / 4));
        const body = JSON.parse(plan.serializedBody);
        expect(body.instructions).toBe('system');
        return body.input as unknown[];
      }
      expect(prepared.recordBlocks).toHaveLength(1);
      expect(prepared.recordBlocks[0]!.content).toContain(JSON.stringify(brief));
      const boundary = providerConversation.messages[1]!;
      expect(boundary).toMatchObject({ kind: 'synthetic_context', origin: 'context_boundary', role: 'system' });
      const prefix = [text('system', prepared.recordBlocks[0]!.content), text('system', boundary.content)];
      const input = decode(responses);
      expect(decode(mixed[1]!)).toEqual(input);
      const other = decode(admit([C])[0]!);
      expect(fetch).not.toHaveBeenCalled();
      return { ...prepared, conversation, prefix, input, other };
    }

    function text(role: 'system' | 'user', content: string) {
      return { role, content: [{ type: 'input_text', text: content }] };
    }

    const first = prepare();
    expect(first.rows.map(row => row.kind)).toEqual(['record_prompt', 'record_prompt', 'record_observation']);
    const prompts = first.rows.filter(row => row.kind === 'record_prompt');
    expect(prompts.map(row => [row.record_prompt!.reason, row.record_observations![0]!.observed.record_name,
      row.record_observations![0]!.observed.exposure.kind])).toEqual([
      ['initial', 'brief.md', 'reference_only'], ['initial', 'status.md', 'full_body'],
    ]);
    expect(prompts[1]!.content).toContain(JSON.stringify(initialStatus));
    expect(prompts[0]!.content).toContain('accepted view, initial observation');
    expect(prompts[0]!.content).toContain('Reference only.');
    expect(prompts[1]!.content).toContain('effective view, initial observation');
    const users = prompts.map(row => text('user', row.content));
    expect(first.input).toEqual([...first.prefix, ...users]);
    expect(first.other).toEqual(first.input);
    const observation = first.rows[2]!;
    expect(() => responsesInputFromProviderConversation(
      { sourceSessionId: SESSION, messages: [observation] }, responsesProducerAccountId(B),
    )).toThrow(/Unsupported Responses replay row kind 'record_observation'/);

    const source = randomUUID();
    const result = '{"success":true,"data":"tool-result"}';
    const bundle = responsesBundle(SESSION, source, B, result);
    appendConversationBatch(files, bundle);
    const native: Record<string, unknown>[] = JSON.parse(bundle[0]!.content).output;
    const portable = native.filter(item => !(item.type === 'reasoning' && Object.hasOwn(item, 'encrypted_content')));
    expect(portable).toHaveLength(native.length - 1);
    const output = { type: 'function_call_output', call_id: `call-${source}`, output: result };
    const unchanged = prepare();
    expect(unchanged.rows).toEqual([]);
    expect(unchanged.input).toEqual([...unchanged.prefix, ...users, ...native, output]);
    expect(unchanged.other).toEqual([...unchanged.prefix, ...users, ...portable, output]);

    store.editRecord('project', 'status.md', changedStatus);
    const changed = prepare();
    expect(changed.rows).toMatchObject([{
      kind: 'record_prompt', record_prompt: { reason: 'changed' },
      record_observations: [{ observed: { record_name: 'status.md', exposure: { kind: 'full_body' } } }],
    }]);
    const update = changed.rows[0]!.content;
    expect(update).toContain('changed unaccepted draft targeting v1 at `record:///status.md?card=project`');
    expect(update).toContain(JSON.stringify(changedStatus));
    expect(changed.input).toEqual([...changed.prefix, ...users, ...native, output, text('user', update)]);
    expect(changed.other).toEqual([...changed.prefix, ...users, ...portable, output, text('user', update)]);

    await publishThreeGenerationCompactedConversation(root);
    const covered = prepare();
    expect(covered.conversation.effectiveCompactedHistory).not.toBeNull();
    expect(covered.conversation.sourceRows.some(row => row.kind === 'record_prompt')).toBe(false);
    expect(covered.rows).toEqual([]);
    for (const item of [...users, text('user', update)]) expect(covered.input).not.toContainEqual(item);
  });

  it.each(['low', 'medium', 'high', 'xhigh', 'max'] as const)('measures, admits and sends exact %s Responses bytes', async reasoningEffort => {
    const expected = `{"include":["reasoning.encrypted_content"],"input":[],"instructions":"system","max_output_tokens":2000,"model":"model-a","reasoning":{"effort":"${reasoningEffort}"},"store":false,"stream":false}`;
    const hash = createHash('sha256').update(expected).digest('hex');
    const estimate = Math.ceil(Buffer.byteLength(expected) / 4);
    const { preparedCompaction: _prepared, ...common } = request([A]);
    const invocation: InvocationRequest = {
      ...common, tools: [], capabilityRequest: {}, contextUtilizationFraction: 1,
      modelParams: { temperature: 0.4, maxTokens: 2000, reasoningEffort },
    };
    const configured = (contextWindowTokens: number) => service([A], {
      'cand-a': { transportProtocol: 'openai-responses', contextWindowTokens },
    });
    const short = configured(estimate + 1999);
    expect(short.preparePrimaryRequestAdmission(invocation).candidates[0]).toMatchObject({
      kind: 'projection_too_large', estimatedInputTokens: estimate, usableInputTokens: estimate - 1,
    });
    const without = structuredClone(invocation);
    delete without.modelParams.reasoningEffort;
    expect(short.preparePrimaryRequestAdmission(without).kind).toBe('admitted');
    const svc = configured(estimate + 2000);
    const admission = svc.preparePrimaryRequestAdmission(invocation);
    if (admission.kind !== 'admitted' || admission.candidates[0]?.kind !== 'admitted') throw new Error('Expected exact fit');
    const plan = admission.candidates[0].plan.request;
    expect(plan.serializedBody === expected).toBe(true);
    expect(plan.requestHash).toBe(hash);
    expect(plan.estimatedWireInputTokens).toBe(estimate);
    const fetch = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected request'))
      .mockResolvedValueOnce(scriptedResponses('done'));
    await svc.executeAdmittedWithRecovery(admission, jest.fn());
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]![1]!.body === expected).toBe(true);
  });

  it('does not downgrade or retry a plain unsupported-effort rejection', async () => {
    const svc = service([A, B], {
      'cand-a': { transportProtocol: 'openai-responses' },
      'cand-b': { transportProtocol: 'openai-responses' },
    });
    const value = request([A, B]);
    value.modelParams.reasoningEffort = 'max';
    const admission = svc.preparePrimaryRequestAdmission(value);
    if (admission.kind !== 'admitted') throw new Error('Expected admission');
    const fetch = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected request'))
      .mockResolvedValueOnce(Response.json({ error: { message: 'Unsupported reasoning.effort', param: 'reasoning.effort' } }, { status: 400 }));
    await expect(svc.executeAdmittedWithRecovery(admission, jest.fn())).rejects.toMatchObject({
      candidate: A, originalFailure: { failure: { kind: 'provider_protocol_error' } },
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetch.mock.calls[0]![1]!.body)).reasoning).toEqual({ effort: 'max' });
  });
  it.each([
    ['gpt-6.2-sol', false], ['gpt-6.2-sol', true],
    ['gpt-6.2-astra', false], ['gpt-6.2-astra', true],
  ] as const)('uses ordinary custom Chat wire and retained evidence for %s (tools=%s)', async (model, withTools) => {
    const selected: Candidate = { provider: 'custom-chat', account: null, model };
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-primary-admission-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const svc = new InvocationService({
      projectRoot, freshness: NO_FRESHNESS_EFFECTS, registry: invocationProviderRegistry([selected]),
      candidateAvailability: new MemoryCandidateAvailability(),
    });
    const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(chatSuccess('settled text'));
    const { preparedCompaction: _compaction, ...base } = request([selected]);
    const invocation: InvocationRequest = {
      ...base,
      providerConversation: { sourceSessionId: SESSION, messages: [message('text-query', 'Inspect this text.')] },
      modelParams: { temperature: 0.37, maxTokens: 2000 },
      tools: withTools ? [TOOL] : [],
      capabilityRequest: { requiresTools: withTools, requiresExclusiveToolChoice: withTools },
    };
    const admission = svc.preparePrimaryRequestAdmission(invocation);
    if (admission.kind !== 'admitted') throw new Error('Expected custom Chat admission.');
    expect(admission.executionAuthority.admittedCandidateIdentities).toEqual([selected]);
    const completion = await svc.executeAdmittedWithRecovery(admission, jest.fn());
    expect(completion.result).toMatchObject({ kind: 'message', content: 'settled text' });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(String(url)).toBe('https://custom-chat.example.test/v1/chat/completions');
    const wire = JSON.parse(String(init?.body));
    expect(wire).toMatchObject({ model, temperature: 0.37, max_tokens: 2000 });
    if (withTools) expect(wire.tools).toEqual([TOOL]);
    else expect(wire).not.toHaveProperty('tools');

    svc.projectProviderExchange(SESSION, 'primary', invocation.inputId, completion.provider_exchanges[0]!, {
      assistantOutputIds: [], terminalConversationOutputId: null,
    });
    const entries = readProviderExchangeEntries(projectRoot, SESSION);
    expect(entries).toHaveLength(1);
    expect(projectProviderExchange(entries[0]!.data.payload)).toMatchObject({
      status: 'ok', transport: 'generic', model: wire.model, source_input_id: invocation.inputId,
      request_params: { temperature: wire.temperature, max_tokens: wire.max_tokens, offered_tools_count: withTools ? 1 : 0 },
    });
  });

  it.each([undefined, .60, .90, 1])('uses absent .80 headroom or exactly supplied U=%s with retained bindings and real wire equality', (u) => {
    const prepared = request([A]);
    const { preparedCompaction: _compaction, ...common } = prepared;
    const unprepared: InvocationRequest = { ...common, modelParams: { temperature: 0, maxTokens: 2000 }, ...(u === undefined ? {} : { contextUtilizationFraction: u }) };
    const baseline = service([A]).preparePrimaryRequestAdmission(unprepared);
    if (baseline.kind !== 'admitted' || baseline.candidates[0]?.kind !== 'admitted') throw new Error('fixture must fit');
    const estimate = baseline.candidates[0].plan.request.estimatedWireInputTokens;
    const fraction = u ?? .8;
    const window = Math.ceil((estimate + 2000) / fraction);
    const exact = service([A], { 'cand-a': { contextWindowTokens: window } }).preparePrimaryRequestAdmission(unprepared);
    expect(Math.floor(fraction * window) - 2000).toBe(estimate);
    expect(exact.kind).toBe('admitted');
    expect(exact.bindings.contextUtilizationFraction).toBe(u ?? null);
    const over = service([A], { 'cand-a': { contextWindowTokens: window - 1 } }).preparePrimaryRequestAdmission(unprepared);
    expect(over.candidates[0]).toMatchObject({ kind: 'projection_too_large', estimatedInputTokens: estimate, usableInputTokens: estimate - 1 });
    expect(over.bindings.contextUtilizationFraction).toBe(u ?? null);
    if (u === undefined) {
      const fetch = jest.spyOn(globalThis, 'fetch');
      const svc = service([A], { 'cand-a': { contextWindowTokens: estimate + 2000 } });
      expect(svc.preparePrimaryRequestAdmission(unprepared).kind).not.toBe('admitted');
      expect(fetch).not.toHaveBeenCalled();
    }
  });
  it('admits the exact production serialization with one full prepared block and retains those bytes', () => {
    const full = 'FULL-PREPARED-CARD-BRIEF-'.repeat(40);
    const block = Object.freeze({ id: 'card-activation:project', role: 'system', content: full, storage: 'activation_local', replacement: { kind: 'retain' }, audience: 'primary_and_summarizer', evidence: { kind: 'none' } } satisfies ContextBlock);
    const providerConversation = composeContextProjection({ sourceSessionId: SESSION, effectiveHistory: null, dynamicBlocks: [block], uncoveredRows: [] });
    const base = request([A]);
    const invocation: InvocationRequest = { ...base, providerConversation };

    const admission = service([A]).preparePrimaryRequestAdmission(invocation);
    expect(admission.kind).toBe('admitted');
    if (admission.kind !== 'admitted') throw new Error('unreachable');
    const verdict = admission.candidates[0]!;
    if (verdict.kind !== 'admitted') throw new Error('unreachable');
    expect(verdict.plan.request.serializedBody.match(/FULL-PREPARED-CARD-BRIEF-/g)).toHaveLength(40);
    expect(verdict.plan.request.serializedBody).not.toContain('card-activation:project');
    expect(verdict.plan.request.serializedBody).not.toContain('synthetic_context');
    expect(verdict.plan.request.serializedBody).not.toContain('block_identity');
    expect(verdict.plan.request.serializedBody).not.toContain('"origin":"dynamic"');
    expect(verdict.plan.request.serializedBody).not.toContain('activation_local');
    expect(verdict.plan.request.serializedBody.match(/"content":"system"/g)).toHaveLength(1);
    expect(verdict.plan.request.requestHash).toHaveLength(64);
    expect(verdict.plan.request.serializedBody).toBe(canonicalJson(verdict.plan.request.body));
  });

  it('classifies an oversized full prepared node block as capacity failure without shortening it', () => {
    const full = `Current workflow node 'work':\n\nBEGIN-FULL-NODE:${'x'.repeat(20_000)}:END-FULL-NODE`;
    const block = Object.freeze({ id: 'node-activation:project:work', role: 'system', content: full, storage: 'activation_local', replacement: { kind: 'retain' }, audience: 'primary_and_summarizer', evidence: { kind: 'none' } } satisfies ContextBlock);
    const providerConversation = composeContextProjection({ sourceSessionId: SESSION, effectiveHistory: null, dynamicBlocks: [block], uncoveredRows: [] });
    expect(providerConversation.messages).toEqual([expect.objectContaining({ kind: 'synthetic_context', content: full })]);
    const base = request([A]);
    const admission = service([A], { 'cand-a': { contextWindowTokens: 3000 } }).preparePrimaryRequestAdmission({ ...base, providerConversation });
    expect(admission.kind).toBe('local_compaction_required');
    if (admission.kind !== 'local_compaction_required') throw new Error('unreachable');
    expect(admission.candidates[0]).toMatchObject({ kind: 'projection_too_large' });
  });

  it('requests local compaction when a capability-ineligible fitting candidate cannot suppress a compatible oversized one', () => {
    const svc = service([A, B], { 'cand-a': { toolsMode: 'unsupported' }, 'cand-b': { contextWindowTokens: 2502 } });
    const admission = svc.preparePrimaryRequestAdmission(request([A, B]));
    expect(admission.kind).toBe('local_compaction_required');
    if (admission.kind !== 'local_compaction_required') throw new Error('unreachable');
    expect(admission.candidates[0]).toMatchObject({ kind: 'candidate_ineligible', reason: { kind: 'capability_mismatch', reasons: ['unsupported_tools_mode'] } });
    expect(admission.candidates[1]).toMatchObject({ kind: 'projection_too_large' });
    expect(localAdmissionFailureReason(admission.candidates)).toBe('capacity');
    const oversized = admission.candidates[1];
    if (oversized.kind !== 'projection_too_large') throw new Error('unreachable');
    expect(oversized.contextWindowTokens).toBe(2502);
    expect(oversized.requestHash).toHaveLength(64);
    expect(oversized.usableInputTokens).toBe(1);
  });

  it('fails locally without compaction when every rejection is non-size-fixable', () => {
    const svc = service([A, B], { 'cand-a': { toolsMode: 'unsupported' }, 'cand-b': { maxOutputTokens: 100 } });
    const admission = svc.preparePrimaryRequestAdmission(request([A, B]));
    expect(admission.kind).toBe('local_admission_failed');
    if (admission.kind !== 'local_admission_failed') throw new Error('unreachable');
    expect(admission.candidates[1]).toMatchObject({ kind: 'candidate_ineligible', reason: { kind: 'max_output_too_small' } });
    expect(localAdmissionFailureReason(admission.candidates)).toBe('capacity');
  });

  it('fails locally for missing declared limits', () => {
    const svc = service([A], { 'cand-a': { contextWindowTokens: undefined, maxOutputTokens: undefined } });
    const admission = svc.preparePrimaryRequestAdmission(request([A]));
    expect(admission.kind).toBe('local_admission_failed');
    if (admission.kind !== 'local_admission_failed') throw new Error('unreachable');
    expect(admission.candidates[0]).toMatchObject({ kind: 'candidate_ineligible', reason: { kind: 'missing_context_window' } });
    expect(localAdmissionFailureReason(admission.candidates)).toBe('configuration');
  });

  it('keeps A capability-ineligible after compaction while the compatible oversized candidate alone becomes admitted', () => {
    const svc = service([A, B], { 'cand-a': { toolsMode: 'unsupported' }, 'cand-b': { contextWindowTokens: 3000 } });
    const big: InvocationRequest = { ...request([A, B]), providerConversation: { sourceSessionId: SESSION, messages: [message('big', 'x'.repeat(8000))] } };
    const first = svc.preparePrimaryRequestAdmission(big);
    expect(first.kind).toBe('local_compaction_required');
    const smaller: InvocationRequest = { ...request([A, B]), providerConversation: { sourceSessionId: SESSION, messages: [message('small', 'compact summary')] } };
    const second = svc.preparePrimaryRequestAdmission(smaller);
    expect(second.kind).toBe('admitted');
    if (second.kind !== 'admitted') throw new Error('unreachable');
    expect(second.candidates[0]).toMatchObject({ kind: 'candidate_ineligible' });
    expect(second.candidates[1]).toMatchObject({ kind: 'admitted' });
    expect(second.executionAuthority.admittedCandidateIdentities).toEqual([B]);
  });

  it.each([[A, B], [B, A]] as const)('excludes a nonfitting small fallback without compacting a fitting large candidate in either order', (first, second) => {
    const large = B;
    const small = A;
    const value: InvocationRequest = { ...request([first, second]), providerConversation: { sourceSessionId: SESSION, messages: [message('mixed-size', 'x'.repeat(8_000))] } };
    const admission = service([first, second], { [small.provider]: { contextWindowTokens: 3_000 }, [large.provider]: { contextWindowTokens: 100_000 } }).preparePrimaryRequestAdmission(value);
    expect(admission.kind).toBe('admitted');
    if (admission.kind !== 'admitted') throw new Error('unreachable');
    expect(admission.executionAuthority.admittedCandidateIdentities).toEqual([large]);
    expect(admission.candidates.find((candidate) => candidate.candidate.provider === small.provider)?.kind).toBe('projection_too_large');
  });

  it('admits exact usable-input equality and rejects one-token overflow', () => {
    const base = service([A]).preparePrimaryRequestAdmission(request([A]));
    if (base.kind !== 'admitted' || base.candidates[0]?.kind !== 'admitted') throw new Error('baseline admission failed');
    const estimated = base.candidates[0].plan.request.estimatedWireInputTokens;
    const exactWindow = Math.ceil((estimated + 2_000) / 0.8);
    expect(service([A], { 'cand-a': { contextWindowTokens: exactWindow } }).preparePrimaryRequestAdmission(request([A])).kind).toBe('admitted');
    expect(service([A], { 'cand-a': { contextWindowTokens: exactWindow - 1 } }).preparePrimaryRequestAdmission(request([A])).kind).toBe('local_compaction_required');
  });

  it('rejects duplicate ordinary candidate identities before admission', () => {
    expect(() => service([A]).preparePrimaryRequestAdmission(request([A, A]))).toThrow(/duplicate configured identity/);
  });

  it('freezes execution authority from admitted verdicts in route order and fails over only among admitted plans', async () => {
    jest.useFakeTimers({ now: 0 });
    const calls: string[] = [];
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const provider = new URL(String(input)).hostname.split('.')[0]!;
      calls.push(provider);
      return provider === 'cand-a' ? serverUnavailable('a-unavailable') : chatSuccess('c-wins');
    });
    const svc = service([A, B, C], { 'cand-b': { toolsMode: 'unsupported' } });
    const admission = svc.preparePrimaryRequestAdmission(request([A, B, C]));
    expect(admission.kind).toBe('admitted');
    if (admission.kind !== 'admitted') throw new Error('unreachable');
    expect(admission.executionAuthority.admittedCandidateIdentities).toEqual([A, C]);
    expect(admission.executionAuthority.admittedCandidateIdentitiesSha256).toHaveLength(64);
    const pending = svc.executeAdmittedWithRecovery(admission, attempt => {
      expect(calls).toEqual(['cand-a']);
      expect(attempt).toMatchObject({ provider: A.provider, attempt_index: 0, status: 'error' });
      calls.push('published');
    });
    await jest.advanceTimersByTimeAsync(0);
    const completion = await pending;
    expect(completion.result).toMatchObject({ kind: 'message', content: 'c-wins' });
    expect(calls).toEqual(['cand-a', 'published', 'cand-c']);
    expect(completion.provider_exchanges).toMatchObject([{ provider: C.provider, attempt_index: 1 }]);
  });

  it('projects bounded diagnostics capped at 32 candidates with 128-byte previews and no account values', () => {
    const longNamed: Candidate = { provider: 'p'.repeat(300), account: null, model: 'm'.repeat(300) };
    const wide = Array.from({ length: 40 }, (_value, index) => ({ provider: `p${String(index).padStart(2, '0')}${'n'.repeat(40)}`, account: null, model: 'model-x' })) as Candidate[];
    const chain = [longNamed, ...wide];
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-primary-admission-'));
    roots.push(projectRoot);
    const providers: SaivageConfig['providers'] = {};
    for (const candidate of chain)
      providers[candidate.provider] = { models: [candidate.model], baseUrl: `https://${candidate.provider}.example.test`, apiKey: 'synthetic-test-key', capabilities: { toolsMode: 'unsupported' } };
    const registry = new ProviderRegistry({
      agents: structuredClone(DEFAULT_SAIVAGE_CONFIG.agents) as unknown as SaivageConfig['agents'], analyst_agent: 'analyst',oversight:structuredClone(DEFAULT_SAIVAGE_CONFIG.oversight),
      models: { routes: { planner: { candidates: ['model-x'], temperature: 0.2, max_tokens: 2000 } }, profiles: {}, equivalents: [], failover: {} },
      providers, server: { port: 8080, host: '127.0.0.1' },
      compaction: { enabled: true, context_utilization_fraction: 0.8, trigger_fraction: 0.8, tail_fraction: 0.25, snap: 'compact_straddler', summarizer_candidate: chain[0]! },
      card_types: structuredClone(DEFAULT_SAIVAGE_CONFIG.card_types),
    });
    const svc = new InvocationService({ projectRoot, freshness: NO_FRESHNESS_EFFECTS, registry, candidateAvailability: new MemoryCandidateAvailability() });
    const admission = svc.preparePrimaryRequestAdmission(request(chain));
    expect(admission.kind).toBe('local_admission_failed');
    if (admission.kind !== 'local_admission_failed') throw new Error('unreachable');
    const failure = new LocalExactAdmissionError({ source: 'primary_local', reason: 'configuration', localCompactionAttempted: false, diagnostics: projectAdmissionDiagnostics(admission.candidates) });
    expect(failure.message).toContain('local_compaction_attempted=false');
    expect(failure.localCompactionAttempted).toBe(false);
    const diagnostics = failure.diagnostics;
    expect(diagnostics.verdictCounts).toEqual({ admitted: 0, projection_too_large: 0, candidate_ineligible: 41 });
    expect(diagnostics.candidates).toHaveLength(32);
    expect(diagnostics.omittedCandidateCount).toBe(9);
    expect(diagnostics.reasonCounts.capability_mismatch).toBe(41);
    expect(localAdmissionFailureReason(admission.candidates)).toBe('configuration');
    const capacityBeyondPreview = [...admission.candidates, { ...admission.candidates[0]!, kind: 'candidate_ineligible' as const, reason: { kind: 'nonpositive_usable_input' as const } }];
    expect(projectAdmissionDiagnostics(capacityBeyondPreview).candidates).toHaveLength(32);
    expect(localAdmissionFailureReason(capacityBeyondPreview)).toBe('capacity');
    for (const entry of diagnostics.candidates) {
      expect(Buffer.byteLength(entry.providerPreview, 'utf8')).toBeLessThanOrEqual(128);
      expect(Buffer.byteLength(entry.modelPreview, 'utf8')).toBeLessThanOrEqual(128);
      expect(entry.accountPresent).toBe(false);
      expect(entry.candidateIdentitySha256).toHaveLength(64);
    }
    expect(diagnostics.candidates.some((entry) => entry.providerPreview.endsWith('…'))).toBe(true);
    expect(JSON.stringify(diagnostics)).not.toContain('serializedBody');
  });
});
