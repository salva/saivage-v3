import { createHash } from 'node:crypto';
import { expect, it } from '@jest/globals';
import { buildCandidateRequest } from '../../src/agents/candidate-request.js';
import { selectLlmProtocolAdapter } from '../../src/agents/llm-protocol-adapter.js';
import { validateConversation } from '../../src/contracts/conversation-validation.js';
import {
  requestExceedsSizeLimits, usableInputTokens,
  type MaterializedImage, type ProviderConversationProjection,
} from '../../src/contracts/index.js';
import { agentMessageSchema, canonicalJson, sha256Hex, type AgentMessage } from '../../src/schemas/index.js';
import { composeContextProjection } from '../../src/runtime/actors/context/composition-projector.js';
import { createSequentialRefineAccumulator } from '../../src/runtime/actors/compaction/refine-accumulator.js';
import type { SummarizerProviderPort, SummaryRequestSerialization } from '../../src/runtime/actors/compaction/summarizer.js';
import { noCompactionProgress } from '../helpers/executing-llm-snapshot.js';
import { ACTIVITY_ROW_POLICY, TEXT_ROW_POLICY, toolRowPolicies } from '../helpers/row-policy-fixtures.js';

const protocols = ['openai-chat-completions', 'openai-responses', 'openai-codex-backend'] as const;
type Protocol = typeof protocols[number];
const session = 'agent:planner:project';
const inputId = '11111111-1111-4111-8111-111111111111';
const candidate = { provider: 'test', account: null, model: 'fixture' };
const timestamp = '2026-09-08T00:00:00.000Z';
const budget = { contextUtilizationFraction: 0.8 };
const role = 'STATIC_é';
const record = 'RECORD_漢';
const long = 'Alpha beta é🙂 "gamma" delta.\n'.repeat(96);
const scripts = {
  long: [long, long, long, long],
  tiny: ['x', 'x', 'x', 'x'],
  changed: [long, `${long}B`, long],
  cut: [long, long, long],
  reentry: [long, long, long],
  mixed: [long, long],
};
type Script = keyof typeof scripts;
type Mode = 'unmarked' | 'marked';

// Materialization double only; no PNG ingress or filesystem lookup.
const image: MaterializedImage = {
  descriptor: { id: inputId, mime_type: 'image/png', width: 64, height: 32, byte_length: 1, sha256: sha256Hex('A') },
  dataUrl: 'data:image/png;base64,QQ==',
};

function source(script: Script, mode: Mode): AgentMessage[] {
  const rows: AgentMessage[] = [];
  function add(fields: Record<string, unknown>) {
    rows.push(agentMessageSchema.parse({
      session_id: session, timestamp, round_id: `r-user-${'1'.repeat(32)}`,
      message_index: rows.length, block_index: 0, ...fields,
    }));
  }
  add({
    id: 'activation', role: 'system', kind: 'activity', context_policy: ACTIVITY_ROW_POLICY,
    round_id: `r-pre-${'0'.repeat(32)}`,
    content: JSON.stringify({ event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' },
      agent_name: 'planner', card_id: 'project', input_id: inputId, timestamp }),
  });
  scripts[script].forEach((piece, index) => {
    add({
      id: `event-${index}`, kind: 'text', role: 'user', instruction_origin: 'workflow_prompt',
      context_policy: mode === 'marked'
        ? { ...TEXT_ROW_POLICY, show_once: [{ start: 0, end: piece.length }] }
        : TEXT_ROW_POLICY,
      content: `${piece}\nEVENT_${index}`,
    });
  });
  const reference = 'changed-record-with-body';
  add({
    id: 'record', kind: 'record_prompt', role: 'user', instruction_origin: 'workflow_prompt',
    content: record, context_policy: TEXT_ROW_POLICY, record_prompt: { reference, node_id: 'plan', reason: 'initial' },
    record_observations: [{
      source: { kind: 'prompt', node_id: 'plan', reference, input_id: inputId },
      observed: { card_id: 'project', record_name: 'brief.md', view: 'accepted', selection_kind: 'current',
        head: { head_id: inputId, revision: 1 },
        selection: { kind: 'accepted', entry_id: inputId, version: 1, locator: 'record:///brief.md?card=project&v=1', content_sha256: sha256Hex(record) },
        exposure: { kind: 'full_body' } },
    }],
  });
  const tool = 'inspect';
  const id = 'inspect-1';
  const content = canonicalJson({
    success: true, data: { label: 'RESULT_é' },
    ...(script === 'mixed' ? { content: [
      { type: 'text', text: 'LEFT' }, { type: 'image', image: image.descriptor }, { type: 'text', text: 'RIGHT' },
    ] } : {}),
  });
  const policies = toolRowPolicies({ content });
  add({
    id: `${inputId}:tool-call:${id}`, kind: 'tool_call', role: 'assistant', tool, tool_call_id: id,
    context_policy: policies.call,
    content: JSON.stringify({ role: 'assistant', tool_calls: [{ id, type: 'function', function: { name: tool, arguments: '{"key":"ARG_1"}' } }] }),
  });
  add({
    id: `${inputId}:tool-result:${id}`, kind: 'tool_result', role: 'tool', tool, tool_call_id: id,
    context_policy: policies.result, content,
  });
  return rows;
}

type Input = Pick<Parameters<SummarizerProviderPort['completeTurn']>[0], 'systemPrompt' | 'providerConversation' | 'inputId'>;

function serialize(protocol: Protocol, input: Input, contextWindowTokens: number): SummaryRequestSerialization {
  const { request } = buildCandidateRequest({
    candidate, adapter: selectLlmProtocolAdapter(protocol),
    capabilities: {
      transportProtocol: protocol, imageInput: protocol !== 'openai-chat-completions',
      toolsMode: 'native', exclusiveToolChoiceSupport: 'native', contextWindowTokens, maxOutputTokens: 2_000, quirks: [],
    },
    systemPrompt: input.systemPrompt, providerConversation: input.providerConversation,
    options: {
      providerSessionId: 'fixed-session', inputId: input.inputId, temperature: 0, max_tokens: 2_000,
      tools: [], tool_choice: 'auto', contract_id: 'fixture.v1', contractName: 'fixture', terminalToolOffered: [],
    },
  });
  return {
    serializedRequest: request.serializedBody, requestSha256: request.requestHash,
    estimatedInputTokens: request.estimatedWireInputTokens, imageCount: request.imageCount,
  };
}

function accounting() {
  const digest = createHash('sha256');
  const totals = { requests: 0, bytes: 0, tokens: 0, imageTokens: 0 };
  return {
    count(wire: SummaryRequestSerialization) {
      const { serializedRequest: body, estimatedInputTokens: tokens, imageCount } = wire;
      const bytes = Buffer.byteLength(body);
      expect(wire.requestSha256 === sha256Hex(body)).toBe(true);
      expect(/show_once|context_policy|instruction_origin|record_observations/u.test(body)).toBe(false);
      expect(tokens).toBe(Math.ceil(bytes / 4) + 4 * imageCount);
      digest.update(wire.requestSha256);
      totals.requests++;
      totals.bytes += bytes;
      totals.tokens += tokens;
      totals.imageTokens += 4 * imageCount;
    },
    finish: () => ({ ...totals, digest: digest.digest('hex') }),
  };
}

function primary(protocol: Protocol, script: Script, mode: Mode, rows: AgentMessage[]) {
  const meter = accounting();
  for (const start of script === 'reentry' ? [0, 2] : [0]) {
    const projection = composeContextProjection({
      sourceSessionId: session, effectiveHistory: null, dynamicBlocks: [], uncoveredRows: rows.slice(start),
    });
    const providerConversation: ProviderConversationProjection = {
      sourceSessionId: session,
      messages: projection.messages.map(item => script === 'mixed' && item.kind === 'tool_result' ? { ...item, images: [image] } : item),
    };
    const input = { systemPrompt: role, providerConversation, inputId };
    expect(canonicalJson(providerConversation).includes('show_once')).toBe(false);
    const build = () => serialize(protocol, input, 100_000);
    if (script === 'mixed' && protocol === 'openai-chat-completions') {
      expect(build).toThrow('Chat image input is unsupported.');
      continue;
    }
    const wire = build();
    meter.count(wire);
    expect(wire.serializedRequest === build().serializedRequest).toBe(true);
    expect(wire.imageCount).toBe(Number(script === 'mixed'));
    expect(requestExceedsSizeLimits({
      estimatedInputTokens: wire.estimatedInputTokens, imageCount: wire.imageCount,
      serializedBytes: Buffer.byteLength(wire.serializedRequest),
      usableInputTokens: usableInputTokens(100_000, 2_000, budget.contextUtilizationFraction),
    })).toBe(false);
    const body = JSON.parse(wire.serializedRequest);
    const chat = protocol === 'openai-chat-completions';
    expect((chat ? body.messages[0].content : body.instructions) === role).toBe(true);
    const items = chat ? body.messages.slice(1) : body.input;
    const texts = items.slice(0, -2).map((item: { content: string | { text: string }[] }) =>
      typeof item.content === 'string' ? item.content : item.content[0]!.text);
    const offset = Math.max(0, start - 1);
    const expected = scripts[script].slice(offset).map((piece, i, pieces) => {
      const visible = mode === 'unmarked' || pieces.indexOf(piece) === i;
      return `${visible ? piece : ''}\nEVENT_${offset + i}`;
    });
    expected.push(record);
    expect(canonicalJson(texts.slice(1)) === canonicalJson(expected)).toBe(true);
    const call = items.at(-2);
    const result = items.at(-1);
    expect((chat ? call.tool_calls[0].id : call.call_id) === 'inspect-1').toBe(true);
    expect((chat ? result.tool_call_id : result.call_id) === 'inspect-1').toBe(true);
    const fn = chat ? call.tool_calls[0].function : call;
    expect(fn.name === 'inspect' && fn.arguments === '{"key":"ARG_1"}').toBe(true);
    if (script === 'mixed') {
      expect(canonicalJson(result.output) === canonicalJson([
        { type: 'input_text', text: canonicalJson({ data: { label: 'RESULT_é' }, success: true }) },
        { type: 'input_text', text: 'LEFT' },
        { type: 'input_image', image_url: image.dataUrl },
        { type: 'input_text', text: 'RIGHT' },
      ])).toBe(true);
    } else {
      expect((chat ? result.content : result.output) === rows.at(-1)!.content).toBe(true);
    }
  }
  return meter.finish();
}

function decodedEvents(protocol: Protocol, input: Input, wire: SummaryRequestSerialization, mode: Mode) {
  const body = JSON.parse(wire.serializedRequest);
  const chat = protocol === 'openai-chat-completions';
  expect((chat ? body.messages[0].content : body.instructions) === input.systemPrompt).toBe(true);
  const items = chat ? body.messages.slice(1) : body.input;
  expect(items.length).toBe(input.providerConversation.messages.length);
  const witnesses = new Map<string, number>();
  const events: string[] = [];
  input.providerConversation.messages.forEach((message, index) => {
    const item = items[index];
    const text: string = typeof item.content === 'string' ? item.content : item.content[0].text;
    expect(item.role === message.role && text === message.content).toBe(true);
    if (message.kind === 'synthetic_context' && message.contentBlocks) {
      expect(canonicalJson(item.content.slice(1)) === canonicalJson([
        { type: 'input_text', text: 'LEFT' },
        { type: 'input_image', image_url: image.dataUrl },
        { type: 'input_text', text: 'RIGHT' },
      ])).toBe(true);
    }
    const label = text.slice(0, text.indexOf('\n'));
    if (!label.includes(' source=event-')) return;
    expect(label.includes(' part=')).toBe(mode === 'marked');
    const content = text.slice(label.length + 1);
    const reference = /repeat_of_order=(\d+) total_bytes=(\d+)/u.exec(label);
    if (reference) {
      expect(content.length).toBe(0);
      expect(label.includes(' part=1/2 ')).toBe(true);
      const first = [...witnesses].find(([, order]) => order === Number(reference[1]));
      if (!first) throw new Error('Missing complete same-request witness.');
      expect(Buffer.byteLength(first[0])).toBe(Number(reference[2]));
      events.push(first[0]);
    } else {
      const range = /range=(\d+):(\d+) total_bytes=(\d+)/u.exec(label);
      if (!range) throw new Error('Missing event range.');
      expect(Buffer.byteLength(content)).toBe(Number(range[2]) - Number(range[1]));
      if (label.includes(' part=1/2 ') && range[1] === '0' && range[2] === range[3]) {
        expect(witnesses.has(content)).toBe(false);
        witnesses.set(content, index + 1);
      }
      events.push(content);
    }
  });
  return events.join('');
}

async function refine(protocol: Protocol, script: Script, mode: Mode, rows: AgentMessage[]) {
  const contextWindowTokens = script === 'cut' ? 5_000 : 100_000;
  const meter = accounting();
  const probes = new WeakMap<Input, SummaryRequestSerialization>();
  let calls = 0;
  let first = '';
  let reconstructed = '';
  const provider: SummarizerProviderPort = {
    candidate, contextWindowTokens, maxOutputTokens: 2_000,
    materializeImage: async () => image,
    projectProviderExchanges() {},
    serializeSummaryRequest(input) {
      const wire = serialize(protocol, input, contextWindowTokens);
      probes.set(input, wire);
      return wire;
    },
    async completeTurn(input, admitted) {
      const probe = probes.get(input);
      expect(probe?.serializedRequest === admitted.serializedRequest).toBe(true);
      expect(probe?.requestSha256 === admitted.requestSha256).toBe(true);
      expect(serialize(protocol, input, contextWindowTokens).serializedRequest === admitted.serializedRequest).toBe(true);
      expect(admitted.estimatedInputTokens).toBeLessThanOrEqual(admitted.usableInputTokens);
      meter.count(admitted);
      const events = decodedEvents(protocol, input, admitted, mode);
      if (calls > 0) reconstructed += events; // The first reply forces a correction.
      const material = canonicalJson(input.providerConversation.messages);
      if (!calls) first = material;
      if (calls === 1) expect(material === first).toBe(true);
      calls++;
      return {
        result: { kind: 'message', content: calls === 1 ? ' ' : 'SUMMARY_1' },
        chatFinishControl: 'absent', provider_exchanges: [],
      };
    },
  };
  const accumulator = createSequentialRefineAccumulator({
    conversation: validateConversation(session, rows), inheritedHistory: null, preparedBlocks: [],
    summarizerProvider: provider, budget, signal: new AbortController().signal, progress: noCompactionProgress,
  });
  if (script === 'reentry') await accumulator.materializeThrough(2);
  expect(await accumulator.materializeThrough(rows.length) === 'SUMMARY_1').toBe(true);
  expect(accumulator.correctionCount).toBe(1);
  expect(accumulator.invocationCount).toBe(calls);
  const folds = calls - accumulator.correctionCount;
  expect(reconstructed === rows.slice(1, -3).map(row => row.content).join('')).toBe(true);
  if ((script === 'cut' && mode === 'unmarked') || script === 'reentry') expect(folds).toBeGreaterThan(1);
  const totals = meter.finish();
  expect(totals.imageTokens).toBe(script === 'mixed' ? 8 : 0);
  return { ...totals, folds, calls, corrections: accumulator.correctionCount };
}

async function measure(protocol: Protocol, mode: Mode) {
  const results = [];
  for (const script of Object.keys(scripts) as Script[]) {
    const rows = source(script, mode);
    const original = canonicalJson(rows);
    const primaryTotals = primary(protocol, script, mode, rows);
    const summary = script === 'mixed' && protocol === 'openai-chat-completions'
      ? null : await refine(protocol, script, mode, rows);
    expect(canonicalJson(rows) === original).toBe(true);
    results.push({ script, primary: primaryTotals, refine: summary });
  }
  console.info(JSON.stringify({ protocol, mode, results }));
  return results;
}

it.each(protocols)('accounts for primary and admitted refine requests on %s', async protocol => {
  const controls = await measure(protocol, 'unmarked');
  const marked = await measure(protocol, 'marked');
  for (const before of controls) {
    const after = marked.find(result => result.script === before.script)!;
    expect(after.primary.requests).toBe(before.primary.requests);
    expect(after.primary.imageTokens).toBe(before.primary.imageTokens);
    expect(after.refine?.imageTokens).toBe(before.refine?.imageTokens);
    if (!before.primary.requests) continue;
    expect(after.primary.digest).not.toBe(before.primary.digest);
    expect(after.primary.bytes).toBeLessThan(before.primary.bytes);
    if (before.script === 'long') {
      expect(after.refine!.bytes).toBeLessThan(before.refine!.bytes);
      expect(after.primary.tokens + after.refine!.tokens).toBeLessThan(before.primary.tokens + before.refine!.tokens);
    }
  }
});
