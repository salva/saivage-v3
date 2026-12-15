import { createHash } from 'node:crypto';
import { expect, it } from '@jest/globals';
import { buildCandidateRequest } from '../../src/agents/candidate-request.js';
import { selectLlmProtocolAdapter } from '../../src/agents/llm-protocol-adapter.js';
import { validateConversation } from '../../src/contracts/conversation-validation.js';
import {
  requestExceedsSizeLimits, usableInputTokens,
  type ContextBlock, type MaterializedImage, type ProviderConversationProjection,
} from '../../src/contracts/index.js';
import { agentMessageSchema, canonicalJson, sha256Hex, type AgentMessage } from '../../src/schemas/index.js';
import { composeContextProjection } from '../../src/runtime/actors/context/composition-projector.js';
import { buildUserContextMessage } from '../../src/runtime/actors/conversation-session.js';
import { buildModelRepairMessage } from '../../src/runtime/actors/llm-delivery-log.js';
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

function activation(): AgentMessage {
  return agentMessageSchema.parse({
    session_id: session, timestamp, message_index: 0, block_index: 0,
    id: 'activation', role: 'system', kind: 'activity', context_policy: ACTIVITY_ROW_POLICY,
    round_id: `r-pre-${'0'.repeat(32)}`,
    content: JSON.stringify({ event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' },
      agent_name: 'planner', card_id: 'project', input_id: inputId, timestamp }),
  });
}

function source(script: Script, mode: Mode): AgentMessage[] {
  const rows = [activation()];
  function add(fields: Record<string, unknown>) {
    rows.push(agentMessageSchema.parse({
      session_id: session, timestamp, round_id: `r-user-${'1'.repeat(32)}`,
      message_index: rows.length, block_index: 0, ...fields,
    }));
  }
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

type Piece = {
  id: string; kind: string; role: string; content: string; part?: string; scope?: string;
};

function decodedEvents(protocol: Protocol, input: Input, wire: SummaryRequestSerialization,
  pieces: Piece[], cursor: { piece: number; byte: number }, prepared: ContextBlock[], prior: string | null) {
  const body = JSON.parse(wire.serializedRequest);
  const chat = protocol === 'openai-chat-completions';
  expect((chat ? body.messages[0].content : body.instructions) === input.systemPrompt).toBe(true);
  const items = chat ? body.messages.slice(1) : body.input;
  expect(items.length).toBe(input.providerConversation.messages.length);
  const witnesses = new Map<string, number>();
  const { messages } = input.providerConversation;
  const orientation = prepared.map(block => ({
    role: block.role, text: `[kind=prepared_context source=${block.id}]\n${block.content}`,
  }));
  if (prior !== null) orientation.push({ role: 'system', text: `[kind=inherited_history]\n${prior}` });
  expect(messages.length).toBeGreaterThan(orientation.length);
  let { piece, byte } = cursor;
  let reconstructed = '';
  let repeats = 0;
  const splits: string[] = [];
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
    } else if (Array.isArray(item.content)) expect(item.content).toHaveLength(1);
    const order = `[order ${index + 1}/${messages.length}] `;
    const fixed = orientation[index];
    if (fixed) {
      expect(item.role).toBe(fixed.role);
      expect(text).toBe(order + fixed.text);
      return;
    }
    const expected = pieces[piece]!;
    expect(item.role).toBe(expected.role);
    const { id, kind, part, scope, content } = expected;
    const bytes = Buffer.from(content);
    const key = scope && canonicalJson([scope, content]);
    const first = key && byte === 0 ? witnesses.get(key) : undefined;
    const label = `${order}[kind=new_source source=${id} source_kind=${kind}${part ? ` part=${part}` : ''} `;
    const bodyText = text.slice(text.indexOf('\n') + 1);
    if (first !== undefined) {
      expect(text).toBe(`${label}repeat_of_order=${first} total_bytes=${bytes.length}]\n`);
      reconstructed += content;
      repeats++;
      byte = bytes.length;
    } else {
      const end = byte + Buffer.byteLength(bodyText);
      expect(end).toBeGreaterThan(byte);
      expect(end).toBeLessThanOrEqual(bytes.length);
      expect(Buffer.from(bodyText).equals(bytes.subarray(byte, end))).toBe(true);
      expect(text.slice(0, text.indexOf('\n'))).toBe(
        `${label}range=${byte}:${end} total_bytes=${bytes.length} omitted_source_bytes=0]`);
      if (key && byte === 0 && end === bytes.length) witnesses.set(key, index + 1);
      reconstructed += bodyText;
      byte = end;
    }
    if (byte === bytes.length) {
      piece++;
      byte = 0;
    } else {
      expect(index).toBe(messages.length - 1);
      splits.push(id);
    }
  });
  return { cursor: { piece, byte }, reconstructed, repeats, splits };
}

async function runRefine(protocol: Protocol, rows: AgentMessage[], pieces: Piece[], contextWindowTokens: number,
  preparedBlocks: ContextBlock[], advance?: number, blankCall = 1) {
  const meter = accounting();
  const probes = new WeakMap<Input, SummaryRequestSerialization>();
  let calls = 0;
  let rejected: Input | undefined;
  let cursor = { piece: 0, byte: 0 };
  let repeats = 0;
  const splits: string[] = [];
  let prior: string | null = null;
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
      const sent = serialize(protocol, input, contextWindowTokens);
      expect(sent.serializedRequest === admitted.serializedRequest).toBe(true);
      expect(sent.requestSha256).toBe(admitted.requestSha256);
      expect(admitted.usableInputTokens).toBe(usableInputTokens(contextWindowTokens, 2_000, budget.contextUtilizationFraction));
      expect(requestExceedsSizeLimits({ ...admitted, serializedBytes: Buffer.byteLength(sent.serializedRequest) })).toBe(false);
      expect(admitted.estimatedInputTokens).toBeLessThanOrEqual(admitted.usableInputTokens);
      meter.count(admitted);
      const events = decodedEvents(protocol, input, admitted, pieces, cursor, preparedBlocks, prior);
      calls++;
      if (calls === blankCall + 1) {
        expect(input.inputId).not.toBe(rejected!.inputId);
        expect(input.systemPrompt).toMatch(/^Retry: No nonblank summary was returned\./u);
        expect(input.providerConversation).toEqual(rejected!.providerConversation);
      } else expect(input.systemPrompt).toMatch(/^Produce a complete replacement historical summary/u);
      if (calls === blankCall) rejected = input;
      else {
        reconstructed += events.reconstructed;
        cursor = events.cursor;
        repeats += events.repeats;
        splits.push(...events.splits);
        prior = 'SUMMARY_1';
      }
      return {
        result: { kind: 'message', content: calls === blankCall ? ' ' : 'SUMMARY_1' },
        chatFinishControl: 'absent', provider_exchanges: [],
      };
    },
  };
  const accumulator = createSequentialRefineAccumulator({
    conversation: validateConversation(session, rows), inheritedHistory: null, preparedBlocks,
    summarizerProvider: provider, budget, signal: new AbortController().signal, progress: noCompactionProgress,
  });
  if (advance) await accumulator.materializeThrough(advance);
  expect(await accumulator.materializeThrough(rows.length) === 'SUMMARY_1').toBe(true);
  expect(accumulator.correctionCount).toBe(1);
  expect(accumulator.invocationCount).toBe(calls);
  const folds = calls - accumulator.correctionCount;
  expect(cursor).toEqual({ piece: pieces.length, byte: 0 });
  expect(reconstructed === pieces.map(piece => piece.content).join('')).toBe(true);
  return { totals: meter.finish(), folds, calls, corrections: accumulator.correctionCount, repeats, splits };
}

async function refine(protocol: Protocol, script: Script, mode: Mode, rows: AgentMessage[]) {
  const pieces: Piece[] = [];
  scripts[script].forEach((piece, index) => {
    const event = { id: `event-${index}`, kind: 'workflow:text', role: 'user' };
    if (mode === 'marked') pieces.push(
      { ...event, part: '1/2', scope: 'workflow:user', content: piece },
      { ...event, part: '2/2', content: `\nEVENT_${index}` },
    );
    else pieces.push({ ...event, content: rows[index + 1]!.content });
  });
  pieces.push({ id: 'record', kind: 'workflow:record', role: 'user', content: record });
  const id = `${inputId}:inspect-1`;
  const args = '{"key":"ARG_1"}';
  if (script === 'mixed') pieces.push({
    id, kind: 'tool_bundle:inspect', role: 'user',
    content: canonicalJson({ tool: 'inspect', arguments: args, result: { success: true, data: { label: 'RESULT_é' } } }),
  });
  else pieces.push(
    { id: `${id}:arguments`, kind: 'tool_arguments:inspect', role: 'assistant', content: args },
    { id: `${id}:result`, kind: 'tool_result:inspect', role: 'user', content: rows.at(-1)!.content },
  );
  const { totals, folds, calls, corrections } = await runRefine(protocol, rows, pieces,
    script === 'cut' ? 5_000 : 100_000, [], script === 'reentry' ? 2 : undefined);
  if ((script === 'cut' && mode === 'unmarked') || script === 'reentry') expect(folds).toBeGreaterThan(1);
  expect(totals.imageTokens).toBe(script === 'mixed' ? 8 : 0);
  return { ...totals, folds, calls, corrections };
}

it.each(protocols)('preserves each correction and its own report across admitted folds on %s', async protocol => {
  const prepared: ContextBlock = {
    id: 'current', role: 'system', content: 'CURRENT_漢', storage: 'activation_local',
    replacement: { kind: 'retain' }, audience: 'primary_and_summarizer', evidence: { kind: 'none' },
  };
  for (const scenario of ['plain', 'repeat', 'advance', 'pressure'] as const) {
    const marked = scenario !== 'plain';
    const unit = 'é🙂漢Q'.repeat(scenario === 'pressure' ? 1000 : 8);
    const prefix = 'α:';
    const suffix = ':ω';
    const directive = {
      role: 'user', instruction_origin: 'workflow_prompt', content: prefix + unit + suffix,
      ...(marked && { show_once: [{ start: prefix.length, end: prefix.length + unit.length }] }),
    } as const;
    const next = '22222222-2222-4222-8222-222222222222';
    const repair = buildModelRepairMessage({ inputId, sessionId: session } as never, directive);
    const continuation = buildUserContextMessage(session, next, 'continuation_hook', 0, directive);
    const first = buildUserContextMessage(session, inputId, 'continuation_hook', 0, {
      role: 'user', content: '\n\nValidation errors:\n- emit_result is required.\n\nCorrective attempts remaining before this node fails: 15.',
    });
    const second = buildUserContextMessage(session, next, 'continuation_hook', 1, {
      role: 'user', content: '\n\nValidation errors:\n- status.md is missing.\n\nCorrective attempts remaining before this node fails: 14.',
    });
    const rows = [activation(), repair, first, continuation, second];
    const original = canonicalJson(rows);
    const pieces: Piece[] = [];
    for (const [direction, kind, report] of [
      [repair, 'workflow:repair', first], [continuation, 'workflow:text', second],
    ] as const) {
      const event = { id: direction.id, role: 'user', kind };
      if (marked) pieces.push(
        { ...event, part: '1/3', content: prefix },
        { ...event, part: '2/3', content: unit, scope: 'workflow:user' },
        { ...event, part: '3/3', content: suffix },
      );
      else pieces.push({ ...event, content: directive.content });
      pieces.push({ id: report.id, role: 'user', kind: 'message:direct', content: report.content });
    }
    const advance = scenario === 'advance';
    const result = await runRefine(protocol, rows, pieces, scenario === 'pressure' ? 5_000 : 100_000,
      [prepared], advance ? 3 : undefined, advance ? 2 : 1);
    expect(canonicalJson(rows)).toBe(original);
    expect(pieces.map(piece => piece.content).join('')).toBe(rows.slice(1).map(row => row.content).join(''));
    expect(result.repeats).toBe(Number(scenario === 'repeat'));
    if (scenario === 'pressure') {
      expect(result.folds).toBeGreaterThan(1);
      expect(result.splits).toEqual(expect.arrayContaining([repair.id, continuation.id]));
    } else expect(result.folds).toBe(advance ? 2 : 1);
  }
});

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
