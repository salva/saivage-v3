import { LlmRequestError, ProviderTurnFailure, settleToolActionOutcome, type ProviderTurnCompletion } from '../../../../src/contracts/index.js';
import { MCP_RESULT_POLICY_TEMPLATE, settleToolExecutionForLlm } from '../../../../src/tools/invocation.js';
import { projectNativeMcpResult } from '../../../../src/tools/mcp-native-result.js';
import type { NativeMcpResult } from '../../../../src/mcp/tool-api.js';
import { testLlmToolInvocationContext } from '../../../helpers/llm-test-helpers.js';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { describe, expect, it, jest } from '@jest/globals';

import { validateConversation } from '../../../../src/contracts/conversation-validation.js';
import { agentMessageSchema, canonicalJson, type AgentMessage, type ConversationSessionId } from '../../../../src/schemas/index.js';
import { ACTIVITY_ROW_POLICY, TEXT_ROW_POLICY, toolRowPolicies } from '../../../helpers/row-policy-fixtures.js';
import { compactedHistorySchema, MODEL_RECOVERY_NOTICE_TEXT, STRUCTURAL_ROW_POLICY } from '../../../../src/schemas/index.js';
import { deterministicRoundId } from '../../../../src/schemas/round-id-server.js';
import { EXPECTED_RECOVERY_PRESENTATION } from '../../../helpers/recovery-presentation.js';
import {
  createSequentialRefineAccumulator as createAccumulatorWithoutProgress,
  EMPTY_COVERAGE_SUMMARY,
  MAX_REFINE_INVOCATIONS,
  SUMMARY_REFINE_INSTRUCTION,
  SummaryConstructionLimitError,
} from '../../../../src/runtime/actors/compaction/refine-accumulator.js';
import type { SummarizerProviderPort, SummaryRequestSerialization, AdmittedSummaryRequest } from '../../../../src/runtime/actors/compaction/summarizer.js';
import { noCompactionProgress } from '../../../helpers/executing-llm-snapshot.js';
import { buildCandidateRequest } from '../../../../src/agents/candidate-request.js';
import { selectLlmProtocolAdapter } from '../../../../src/agents/llm-protocol-adapter.js';
import { buildAnalystOrientationSnapshot } from '../../../../src/application/read-models/analyst-orientation.js';
import type { ContextBlock } from '../../../../src/contracts/index.js';
import { composeContextProjection } from '../../../../src/runtime/actors/context/composition-projector.js';

const createSequentialRefineAccumulator = (args: Omit<Parameters<typeof createAccumulatorWithoutProgress>[0], 'progress'>) => createAccumulatorWithoutProgress({ ...args, progress: noCompactionProgress });

const SESSION: ConversationSessionId = 'agent:planner:project';
const CANDIDATE = { provider: 'test', account: null, model: 'summary' } as const;
function summaryAttempt(source_input_id: string) {
  return {
    source_input_id, attempt_index: 0, terminal_tool_fired: null,
    contract_id: 'test.v1', contract_name: 'test', transport: 'generic', provider: CANDIDATE.provider, model: CANDIDATE.model,
    request_params: { endpoint: 'https://example.invalid', method: 'POST', stream: false, offered_tools_count: 0, temperature: 0, max_tokens: 2000 },
    started_at: '2026-08-10T00:00:00.000Z', completed_at: '2026-08-10T00:00:01.000Z',
  } as const;
}
const BUDGET = { contextUtilizationFraction: 0.8 };
type SummaryInput = Parameters<SummarizerProviderPort['completeTurn']>[0];
type ParsedSummaryMessage = Readonly<{ label: string; body: string }>;
type ParsedSourceRange = Readonly<{
  source: string;
  sourceKind: string;
  start: number;
  end: number;
  totalBytes: number;
  role: 'system' | 'user' | 'assistant';
  content: string;
}>;

function parseSummaryMessages(input: SummaryInput): ParsedSummaryMessage[] {
  const messages = input.providerConversation.messages;
  return messages.map((message, index) => {
    const match = /^\[order (\d+)\/(\d+)\] ([^\n]+)\n([\s\S]*)$/u.exec(message.content);
    if (!match) throw new Error(`summary message ${index + 1} has an invalid wrapper`);
    expect(Number(match[1])).toBe(index + 1);
    expect(Number(match[2])).toBe(messages.length);
    return { label: match[3]!, body: match[4]! };
  });
}

function expectCorrection(ordinary: SummaryInput, correction: SummaryInput, cue: string) {
  expect(ordinary.systemPrompt).toBe(SUMMARY_REFINE_INSTRUCTION);
  expect(correction.inputId).not.toBe(ordinary.inputId);
  expect(correction).toEqual({ ...ordinary, inputId: correction.inputId, systemPrompt: correction.systemPrompt });
  const [opening, ...body] = ordinary.systemPrompt.split('\n\n');
  const [retry, ...retryBody] = correction.systemPrompt.split('\n\n');
  expect(opening).toContain('12000 UTF-8 bytes');
  expect(retry).toContain(`Retry: ${cue}`);
  expect(retry).toContain('replacement historical summary');
  expect(retry).toContain('Aim for at most 6000 UTF-8 bytes.');
  expect(retryBody).toEqual(body);
  expect(body.join('\n\n')).toContain('consequential prior omission');
  expect(body.join('\n\n')).toContain('prove neither loss nor completeness');
  const escapedBytes = (text: string) => Buffer.byteLength(JSON.stringify(text));
  expect(escapedBytes(retry!)).toBeLessThanOrEqual(escapedBytes(opening!));
  expect(escapedBytes(correction.systemPrompt)).toBeLessThanOrEqual(escapedBytes(ordinary.systemPrompt));
  for (const protocol of ['openai-chat-completions', 'openai-responses', 'openai-codex-backend'] as const) {
    const before = realSerialization(ordinary, protocol);
    const after = realSerialization(correction, protocol);
    expect(Buffer.byteLength(after.serializedRequest)).toBeLessThanOrEqual(Buffer.byteLength(before.serializedRequest));
    expect(after.estimatedInputTokens).toBeLessThanOrEqual(before.estimatedInputTokens);
    expect(after.serializedRequest).not.toContain('REJECTED_SENTINEL');
  }
}

describe('sequential contextual refine accumulator', () => {
  it('keeps orientation distinct from released history and roles on admitted ordinary and corrective requests', async () => {
    const word = '😀é';
    const span = [{ start: 0, end: word.length }];
    const retained = marked(protectedText('active', word, 'rule'), span);
    const another = marked(protectedText('other', word), span);
    const released = marked(protectedText('released', word, 'rule'), span);
    const prepared: ContextBlock = {
      id: 'now', role: 'user', content: word + word, storage: 'activation_local',
      replacement: { kind: 'retain' }, audience: 'primary_and_summarizer', evidence: { kind: 'none' },
      show_once: [...span, { start: word.length, end: word.length * 2 }],
    };
    const rows = [
      activation(), retained, another,
      marked(text('past', ` ${word}\n`), [{ start: 1, end: 4 }]),
      marked({ ...text('system', word), role: 'system' }, span),
      text('plain', word),
    ];
    const sent: SummaryInput[] = [];
    const accumulator = createSequentialRefineAccumulator({
      conversation: validateConversation(SESSION, rows), inheritedHistory: null, preparedBlocks: [prepared],
      protectedPrompts: [retained, another].map((message, index) => ({
        source: { segmentVersion: 1, rowIndex: index + 1 }, message,
      })),
      releasedInheritedMessages: [released],
      summarizerProvider: recordingProvider({
        contextWindowTokens: 100_000,
        serialize: input => realSerialization(input, 'openai-responses'),
        completeTurn: async (input, admitted) => {
          expect(admitted).toMatchObject(realSerialization(input, 'openai-responses'));
          sent.push(input);
          return { result: { kind: 'message', content: sent.length === 1 ? ' ' : 'done' }, chatFinishControl: 'absent', provider_exchanges: [] };
        },
      }),
      budget: BUDGET, signal: new AbortController().signal,
    });
    await expect(accumulator.materializeThrough(rows.length)).resolves.toBe('done');
    expect(sent).toHaveLength(2);
    expect(sent[1]!.systemPrompt).toMatch(/^Retry:/u);
    expect(sent[1]!.systemPrompt.split('\n\n').slice(1)).toEqual(sent[0]!.systemPrompt.split('\n\n').slice(1));
    for (const input of sent) {
      expect(input.systemPrompt.split('\n\n')[3]).toContain('repeat_of_order');
      const items = parseSummaryMessages(input);
      expect(items.map(item => item.body)).toEqual([word, '', word, '', word, ' ', '', '\n', word, word]);
      expect(items[0]!.label).toBe('[kind=prepared_context source=now part=1/2 range=0:6 total_bytes=6 omitted_source_bytes=0]');
      expect(items[1]!.label).toContain('part=2/2 repeat_of_order=1 total_bytes=6]');
      expect(items[3]!.label).toBe('[kind=protected_instruction source=1:2:other part=1/1 repeat_of_order=3 total_bytes=6]');
      expect(items[4]!.label).toContain('source=released source_kind=released_protected_instruction part=1/1 range=0:6');
      expect(items[6]!.label).toContain('source=past source_kind=message:direct part=2/3 repeat_of_order=5 total_bytes=6]');
      expect(input.providerConversation.messages[8]!.role).toBe('system');
      expect(items[9]!.label).not.toContain('part=');
    }
  });

  it('uses the partition paragraph even for plain gaps alone or orientation alone', async () => {
    const sent: SummaryInput[] = [];
    const rows = [activation(), marked(text('gap', 'plain!'), [{ start: 5, end: 6 }])];
    for (const orientationOnly of [false, true]) {
      const accumulator = createSequentialRefineAccumulator({
        conversation: validateConversation(SESSION, orientationOnly ? [activation(), text('plain', '!')] : rows),
        inheritedHistory: null,
        preparedBlocks: orientationOnly ? [{
          id: 'only', role: 'system', content: '!', show_once: [{ start: 0, end: 1 }],
          storage: 'activation_local', replacement: { kind: 'retain' },
          audience: 'primary_and_summarizer', evidence: { kind: 'none' },
        }] : [],
        summarizerProvider: recordingProvider({
          contextWindowTokens: 10_000,
          serialize: input => serialization(input, !orientationOnly && parseSummaryMessages(input).some(
            item => item.label.includes('part=1/2') && item.body.length > 3) ? 100_000 : 100),
          complete: async input => { sent.push(input); return 'summary'; },
        }),
        budget: BUDGET, signal: new AbortController().signal,
      });
      await accumulator.materializeThrough(2);
    }
    expect(sent.map(input => parseSummaryMessages(input).map(item => item.body))).toEqual([
      ['pla'], ['summary', 'in', '!'], ['!', '!'],
    ]);
    for (const input of sent) expect(input.systemPrompt).toContain('repeat_of_order');
  });

  it('flushes a rejected repeat intact, then counts inherited history but never borrows its text', async () => {
    const word = 'ééé';
    const rows = [activation(), ...['one', 'two', 'three'].map(id =>
      marked(text(id, word), [{ start: 0, end: word.length }]))];
    const sent: ParsedSummaryMessage[][] = [];
    const accumulator = createSequentialRefineAccumulator({
      conversation: validateConversation(SESSION, rows), inheritedHistory: null, preparedBlocks: [],
      summarizerProvider: recordingProvider({
        contextWindowTokens: 10_000,
        serialize: input => {
          const items = parseSummaryMessages(input);
          const reject = items.some(item => item.label.includes('source=one ')) && items.length > 1;
          if (reject) expect(items[1]).toEqual({ label: expect.stringContaining('repeat_of_order=1'), body: '' });
          return serialization(input, reject ? 100_000 : 100);
        },
        complete: async input => { sent.push(parseSummaryMessages(input)); return word; },
      }),
      budget: BUDGET, signal: new AbortController().signal,
    });
    await accumulator.materializeThrough(rows.length);
    expect(sent.map(items => items.map(item => item.body))).toEqual([[word], [word, word, '']]);
    expect(sent[1]![1]!.label).toContain('source=two source_kind=message:direct part=1/1 range=0:6');
    expect(sent[1]![2]!.label).toContain('repeat_of_order=2');
  });

  it('reconstructs UTF-8 parts across cuts; a nonzero suffix never witnesses the next full copy', async () => {
    const word = '😀éX';
    const original = ` \n${word}${word}${word}`;
    const rows = [activation(), marked(text('cut', original), [
      { start: 2, end: 6 }, { start: 6, end: 10 }, { start: 10, end: 14 },
    ]), text('later', word)];
    const sent: SummaryInput[] = [];
    const accumulator = createSequentialRefineAccumulator({
      conversation: validateConversation(SESSION, rows), inheritedHistory: null, preparedBlocks: [],
      summarizerProvider: recordingProvider({
        contextWindowTokens: 10_000,
        serialize: input => {
          const reject = parseSummaryMessages(input).some(({ label, body }) =>
            label.includes('part=2/4 range=0:') && Buffer.byteLength(body) > 4);
          return serialization(input, reject ? 100_000 : 100);
        },
        complete: async input => { sent.push(input); return 'summary'; },
      }),
      budget: BUDGET, signal: new AbortController().signal,
    });
    await accumulator.materializeThrough(2);
    await accumulator.materializeThrough(3);
    const [first, second] = sent.map(parseSummaryMessages);
    expect(first![1]!.label).toContain('part=2/4 range=0:4 total_bytes=7');
    expect(second![1]!.label).toContain('part=2/4 range=4:7 total_bytes=7');
    expect(second![2]!.body).toBe(word);
    expect(second![3]!.label).toContain('part=4/4 repeat_of_order=3 total_bytes=7]');
    const recovered = [first!, second!].flatMap(items => items.filter(item => item.label.includes('source=cut ')).map(({ label, body }) => {
      const repeat = /repeat_of_order=(\d+)/u.exec(label);
      return repeat ? items[Number(repeat[1]) - 1]!.body : body;
    })).join('');
    expect(recovered).toBe(original);
    expect(sent[2]!.systemPrompt).toBe(SUMMARY_REFINE_INSTRUCTION);
  });

  it('retains failures and tool scope, expanding guidance after ordered native blocks atomically', async () => {
    const word = 'é"\n';
    const image = {
      id: '12345678-1234-4234-8234-123456789abc', width: 1, height: 1, mime_type: 'image/png',
      byte_length: 3, sha256: createHash('sha256').update('abc').digest('hex'),
    };
    const blocks = [{ type: 'text', text: 'left' }, { type: 'image', image }, { type: 'text', text: 'right' }];
    const rows = [activation()];
    for (const [id, tool, result] of [
      ['a', 'fixture', { success: false, error: 'one' }],
      ['b', 'another', { success: false, error: 'two' }],
      ['c', 'fixture', { success: true, content: blocks }],
    ] as const) {
      const content = canonicalJson({ ...result, guidance: `${word} ${id}` });
      const [call, response] = settledToolRows(id, rows.length, '{}', content, tool, undefined, `11111111-1111-4111-8111-11111111111${rows.length}`);
      rows.push(call!, marked(response!, [{ start: 0, end: word.length }]));
    }
    const conversation = validateConversation(SESSION, rows);
    for (const mode of ['admit', 'reject', 'cancel'] as const) {
      const controller = new AbortController();
      const reason = new Error('cancel image');
      const sent: SummaryInput[] = [];
      const provider: SummarizerProviderPort = {
        ...recordingProvider({
          contextWindowTokens: 100_000,
          serialize: input => {
            const wire = realSerialization(input, 'openai-responses');
            if (wire.imageCount) {
              const items = parseSummaryMessages(input);
              expect(items.slice(-3).map(item => item.label.includes('field=guidance'))).toEqual([false, true, true]);
              if (mode === 'reject') return { ...wire, estimatedInputTokens: 100_000 };
            }
            return wire;
          },
          completeTurn: async (input, admitted) => {
            sent.push(input);
            expect(admitted).toMatchObject(realSerialization(input, 'openai-responses'));
            return { result: { kind: 'message', content: 'done' }, chatFinishControl: 'absent', provider_exchanges: [] };
          },
        }),
        materializeImage: async (_, descriptor) => {
          if (mode === 'cancel') controller.abort(reason);
          return { descriptor, dataUrl: 'data:image/png;base64,YWJj' };
        },
      };
      const accumulator = createSequentialRefineAccumulator({
        conversation, inheritedHistory: null, preparedBlocks: [], summarizerProvider: provider,
        budget: BUDGET, signal: controller.signal,
      });
      const advance = accumulator.materializeThrough(rows.length);
      if (mode === 'cancel') {
        await expect(advance).rejects.toBe(reason);
        expect(sent).toHaveLength(0);
      } else if (mode === 'reject') {
        await expect(advance).rejects.toMatchObject({ reason: 'request_context_capacity' });
        expect(sent.length).toBeGreaterThan(0);
        for (const input of sent) expect(input.capabilityRequest.requiresImages).toBe(false);
      } else {
        await expect(advance).resolves.toBe('done');
        expect(sent).toHaveLength(1);
        const items = parseSummaryMessages(sent[0]!);
        expect(items.map(item => item.body)).toEqual([
          '{}', canonicalJson({ success: false, error: 'one' }), word, ' a',
          '{}', canonicalJson({ success: false, error: 'two' }), word, ' b',
          canonicalJson({ tool: 'fixture', arguments: '{}', result: { success: true } }), '', ' c',
        ]);
        expect(items[9]!.label).toContain('source_kind=tool_bundle:fixture field=guidance part=1/2 repeat_of_order=3 total_bytes=4]');
        const wire = JSON.parse(realSerialization(sent[0]!, 'openai-responses').serializedRequest);
        expect(wire.input[8].content.slice(1)).toEqual([
          { type: 'input_text', text: 'left' }, { type: 'input_image', image_url: 'data:image/png;base64,YWJj' },
          { type: 'input_text', text: 'right' },
        ]);
      }
    }
  });

  it.each(['openai-chat-completions', 'openai-responses', 'openai-codex-backend'] as const)(
    'preserves native text on admitted %s folds and the original primary tool exchange',
    async protocol => {
      const sourceInputId = '11111111-1111-4111-8111-111111111111';
      const toolName = 'mcp_tool_call';
      const toolCallId = 'native-text';
      const argumentsJson = JSON.stringify({
        serverName: 'server', bindingId: sourceInputId, catalogId: '22222222-2222-4222-8222-222222222222', toolName: 'fixture',
      });
      const context = testLlmToolInvocationContext({ sessionId: SESSION, sourceInputId, toolName, toolCallId });
      const large: NativeMcpResult = {
        _meta: { origin: 'ENVELOPE_ONLY' }, structuredContent: { type: 'image', data: 'not pixels' },
        content: [
          { type: 'text', text: 'BEGIN_ONLY', _meta: { origin: 'BLOCK_ONLY' } },
          { type: 'resource', resource: { uri: 'fixture://note', text: 'RESOURCE_ONLY' } },
          { type: 'text', text: `MIDDLE_ONLY${'é漢🙂"\\\n'.repeat(1200)}` },
          { type: 'text', text: 'END_ONLY' },
        ],
      };
      const fixtures: NativeMcpResult[] = [
        { content: [{ type: 'text', text: 'FIRST_ONLY' }, { type: 'text', text: 'LAST_ONLY' }] },
        { content: [] },
        { content: [{ type: 'text', text: 'ERROR_ONLY' }], isError: true },
        large,
      ];
      for (const native of fixtures) {
        const signal = new AbortController().signal;
        const execution = settleToolExecutionForLlm(await projectNativeMcpResult(native, '/unused', signal), context);
        const { settledResultBytes } = settleToolActionOutcome(execution.providerOutcome);
        const policies = toolRowPolicies({ content: settledResultBytes, template: MCP_RESULT_POLICY_TEMPLATE });
        const rows = [activation(sourceInputId), ...settledToolRows(toolCallId, 1, argumentsJson, settledResultBytes, toolName, policies)];
        const conversation = validateConversation(SESSION, rows);
        const { content, ...envelope } = native;
        const texts = content.map(block => block.type === 'text' ? block.text : canonicalJson(block));
        const metadata = content.flatMap((block, content_index) => {
          if (block.type !== 'text') return [];
          const { text: _text, ...rest } = block;
          return [{ content_index, ...rest }];
        });
        const blocks = texts.map(text => ({ type: 'text', text }));
        const data = { result: envelope, ...(metadata.length ? { native_content: metadata } : {}) };
        const expected = native.isError
          ? { success: false, error: 'MCP tool reported an error; effects may have occurred.', data: { ...data, content: blocks } }
          : { success: true, data, ...(blocks.length ? { content: blocks } : {}) };

        const providerConversation = composeContextProjection({
          sourceSessionId: SESSION, effectiveHistory: null, dynamicBlocks: [], uncoveredRows: rows,
        });
        const primary = realSerialization({ providerConversation, inputId: sourceInputId, systemPrompt: 'Primary' }, protocol);
        expect(primary.imageCount).toBe(0);
        const body = JSON.parse(primary.serializedRequest);
        const boundary = providerConversation.messages[0]!.content;
        if (protocol === 'openai-chat-completions') {
          expect(body.messages).toStrictEqual([
            { role: 'system', content: 'Primary' },
            { role: 'system', content: boundary },
            { role: 'assistant', content: '', tool_calls: [{ id: toolCallId, type: 'function', function: { name: toolName, arguments: argumentsJson } }] },
            { role: 'tool', tool_call_id: toolCallId, content: settledResultBytes },
          ]);
        } else {
          const output = native.isError || !blocks.length ? settledResultBytes : [
            { type: 'input_text', text: canonicalJson({ success: true, data }) },
            ...texts.map(text => ({ type: 'input_text', text })),
          ];
          expect(body.input).toStrictEqual([
            { role: 'system', content: protocol === 'openai-responses' ? [{ type: 'input_text', text: boundary }] : boundary },
            { type: 'function_call', call_id: toolCallId, name: toolName, arguments: argumentsJson },
            { type: 'function_call_output', call_id: toolCallId, output },
          ]);
        }

        for (const split of native === large ? [false, true] : [false]) {
          const contextWindowTokens = split ? 5_000 : 100_000;
          const usableInputTokens = Math.floor(BUDGET.contextUtilizationFraction * contextWindowTokens) - 2_000;
          const probes = new Map<SummaryInput, SummaryRequestSerialization>();
          const sent: ParsedSourceRange[][] = [];
          const provider = recordingProvider({
            contextWindowTokens,
            serialize: input => {
              const wire = realSerialization(input, protocol);
              probes.set(input, wire);
              return wire;
            },
            completeTurn: async (input, admitted) => {
              expect(input.systemPrompt).toBe(SUMMARY_REFINE_INSTRUCTION);
              expect(input.capabilityRequest.requiresImages).toBe(false);
              expect(probes.has(input)).toBe(true);
              expect(admitted).toStrictEqual({
                ...probes.get(input), kind: 'admitted', ...BUDGET, usableInputTokens,
              });
              probes.clear();
              expect(admitted.imageCount).toBe(0);
              expect(admitted.requestSha256).toBe(createHash('sha256').update(admitted.serializedRequest).digest('hex'));
              expect(admitted.estimatedInputTokens).toBe(Math.ceil(Buffer.byteLength(admitted.serializedRequest) / 4));
              expect(admitted.estimatedInputTokens).toBeLessThanOrEqual(usableInputTokens);
              const wire = JSON.parse(admitted.serializedRequest);
              const chat = protocol === 'openai-chat-completions';
              if (chat) expect(wire.messages[0]).toStrictEqual({ role: 'system', content: SUMMARY_REFINE_INSTRUCTION });
              else expect(wire.instructions).toBe(SUMMARY_REFINE_INSTRUCTION);
              const items = chat ? wire.messages.slice(1) : wire.input;
              const messages = input.providerConversation.messages.map(({ role, content }) => ({
                role,
                content: chat || (protocol === 'openai-codex-backend' && role === 'system')
                  ? content : [{ type: role === 'assistant' ? 'output_text' : 'input_text', text: content }],
              }));
              expect(items).toStrictEqual(messages);
              const decoded = (items as typeof messages).map(({ role, content }) => ({
                role, content: typeof content === 'string' ? content : content[0].text,
              }));
              const ranges = messageRanges(decoded);
              expect(ranges.length).toBeGreaterThan(0);
              expect(parseSummaryMessages(input)).toEqual([
                ...(sent.length ? [{ label: '[kind=inherited_history]', body: 'Short history.' }] : []),
                ...ranges.map(r => ({
                  label: `[kind=new_source source=${r.source} source_kind=${r.sourceKind} range=${r.start}:${r.end} total_bytes=${r.totalBytes} omitted_source_bytes=0]`,
                  body: r.content,
                })),
              ]);
              sent.push(ranges);
              return { result: { kind: 'message', content: 'Short history.' }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion;
            },
          });
          const accumulator = createSequentialRefineAccumulator({
            conversation, inheritedHistory: null, preparedBlocks: [], summarizerProvider: provider, budget: BUDGET, signal,
          });
          await expect(accumulator.materializeThrough(rows.length)).resolves.toBe('Short history.');
          expect(accumulator.materializedThrough).toBe(rows.length);
          expect(accumulator.correctionCount).toBe(0);
          expect(sent.length).toBeLessThanOrEqual(MAX_REFINE_INVOCATIONS);
          const [args, ...results] = sent.flat();
          const id = `${sourceInputId}:${toolCallId}`;
          expect(args).toStrictEqual({
            source: `${id}:arguments`, sourceKind: `tool_arguments:${toolName}`, role: 'assistant',
            start: 0, end: Buffer.byteLength(argumentsJson), totalBytes: Buffer.byteLength(argumentsJson), content: argumentsJson,
          });
          if (split) {
            expect(sent.length).toBeGreaterThan(1);
            expect(results.length).toBeGreaterThan(1);
          } else {
            expect(sent).toHaveLength(1);
            expect(results).toHaveLength(1);
          }
          const bytes = Buffer.from(settledResultBytes);
          let start = 0;
          for (const range of results) {
            const end = start + Buffer.byteLength(range.content);
            expect(end).toBeGreaterThan(start);
            expect(range).toStrictEqual({
              source: `${id}:result`, sourceKind: `tool_result:${toolName}`, role: 'user',
              start, end, totalBytes: bytes.length, content: new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(start, end)),
            });
            start = end;
          }
          expect(start).toBe(bytes.length);
          const reconstructed = results.map(range => range.content).join('');
          expect(reconstructed).toBe(settledResultBytes);
          expect(JSON.parse(reconstructed)).toStrictEqual(expected);
        }
      }
    },
  );

  it.each([false, true])('folds recovery once, carrying unchanged slots and attributing superseded history (split=%s)', async split => {
    const first = '11111111-1111-4111-8111-111111111111';
    const next = '22222222-2222-4222-8222-222222222222';
    const recovery = (inputId: string) => agentMessageSchema.parse({
      ...activation(), id: `${inputId}:model-recovered`, kind: 'model_recovered',
      context_policy: STRUCTURAL_ROW_POLICY.model_recovery_notice, content: MODEL_RECOVERY_NOTICE_TEXT,
      round_id: deterministicRoundId('pre', inputId), block_index: 1,
    });
    const a = recovery(first);
    const b = recovery(next);
    const sends: SummaryInput[] = [];
    const requests: { phase: string; input: SummaryInput; admitted: AdmittedSummaryRequest }[] = [];
    let phase = 'new';
    const options = {
      preparedBlocks: [], budget: BUDGET, signal: new AbortController().signal,
      summarizerProvider: recordingProvider({
        contextWindowTokens: split ? 10_000 : 1_000_000,
        serialize: input => split
          ? serialization(input, sourceByteCount(input) > 160 ? 10_000 : 1)
          : realSerialization(input, 'openai-chat-completions'),
        completeTurn: async (input, admitted) => {
          sends.push(input);
          requests.push({ phase, input, admitted });
          return { result: { kind: 'message', content: 'Recorded history.' }, chatFinishControl: 'absent', provider_exchanges: [] };
        },
      }),
    };
    function expectFold(source: string, sourceKind: string, body: string, parts: ParsedSourceRange[]) {
      if (split) expect(parts.length).toBeGreaterThan(1);
      else expect(parts).toHaveLength(1);
      let start = 0;
      for (const part of parts) {
        const end = start + Buffer.byteLength(part.content);
        expect(part).toMatchObject({ source, sourceKind, role: 'system', start, end, totalBytes: Buffer.byteLength(body) });
        start = end;
      }
      expect(parts.map(part => part.content).join('')).toBe(body);
    }
    const initial = createSequentialRefineAccumulator({
      ...options, conversation: validateConversation(SESSION, [activation(), a]), inheritedHistory: null,
    });
    await initial.materializeThrough(2);
    expectFold(a.id, 'message:recovery_notice', EXPECTED_RECOVERY_PRESENTATION, sends.flatMap(sourceRanges));
    const last = sends.at(-1)!;
    phase = 'new-correction';
    const summaryText = await initial.correctLatestFold('no_reduction');
    expectCorrection(last, sends.at(-1)!, 'The conversation did not shrink.');
    expect(parseSummaryMessages(sends.at(-1)!)).toEqual(parseSummaryMessages(last));
    sends.length = 0;

    const inheritedHistory = compactedHistorySchema.parse({
      summaryText, protectedPrompts: [],
      requiredModelFacts: { latestRecovery: { sourceMessageId: a.id, activationInputId: first }, latestContentPolicyRefusal: null, latestRecordObservations: [] },
    });
    const ordinary = text('later', 'Later ordinary work.');
    const conversation = validateConversation(SESSION, [activation(next), ordinary, b], undefined, {
      id: next, sourceVersion: 1, timestamp: a.timestamp, latestRestartVersion: null, coveredThroughMessageId: a.id, history: inheritedHistory,
    });
    const subsequent = createSequentialRefineAccumulator({ ...options, conversation, inheritedHistory });
    phase = 'inherited-unchanged';
    await subsequent.materializeThrough(2);
    expect(sends).toHaveLength(1);
    expect(sends.flatMap(sourceRanges)).toEqual([expect.objectContaining({ source: ordinary.id, content: ordinary.content })]);
    sends.length = 0;
    phase = 'superseded-and-new';
    await subsequent.materializeThrough(3);
    const parts = sends.flatMap(sourceRanges);
    const boundary = parts.findIndex(part => part.source === b.id);
    expectFold(a.id, 'superseded_recovery_notice',
      `Runtime activation ${first} was interrupted. External or domain effects may or may not have occurred. That notice did not establish the eventual result or grant authority. Later evidence may establish what was completed; preserve any remaining uncertainty.`,
      parts.slice(0, boundary));
    expectFold(b.id, 'message:recovery_notice', EXPECTED_RECOVERY_PRESENTATION, parts.slice(boundary));
    const previous = sends.at(-1)!;
    phase = 'supersession-correction';
    await subsequent.correctLatestFold('residual_capacity');
    expectCorrection(previous, sends.at(-1)!, 'The conversation is still over budget.');
    expect(parseSummaryMessages(sends.at(-1)!)).toEqual(parseSummaryMessages(previous));
    const directory = process.env.SAIVAGE_TEST_COMPOSITION_EVIDENCE;
    if (directory) writeFileSync(`${directory}/recovery-refine-split-${split}.json`,
      JSON.stringify({ split, requests }, null, 2));
  });

  it('keeps observation bookkeeping internal through structural coverage, actual folds and correction while retaining requested inspection data', async () => {
    const inputId = '11111111-1111-4111-8111-111111111111';
    const descriptor = agentMessageSchema.parse({
      ...text('record-descriptor', ''), role: 'system', kind: 'record_observation',
      context_policy: STRUCTURAL_ROW_POLICY.record_observation,
      record_observations: [{
        source: { kind: 'preparation', input_id: inputId, node_id: 'plan' },
        observed: { card_id: 'project', record_name: 'brief.md', view: 'accepted', selection_kind: 'current',
          head: { head_id: inputId, revision: 1 },
          selection: { kind: 'accepted', entry_id: inputId, version: 1, locator: 'record:///brief.md?card=project&v=1', content_sha256: 'a'.repeat(64) },
          exposure: { kind: 'full_body' } },
      }],
    });
    const inspection = JSON.stringify({ success: true, data: { required_model_facts: { latestRecordObservations: descriptor.record_observations }, summary_text: 'Historical quoted ledger remains data.' } });
    const pair = settledToolRows('inspect-session', 2, '{"session_id":"agent:planner:project"}', inspection).map(row => agentMessageSchema.parse({
      ...row, tool: 'read_agent_session',
      ...(row.kind === 'tool_call' ? { content: JSON.stringify({ role: 'assistant', tool_calls: [{ id: 'inspect-session', type: 'function', function: { name: 'read_agent_session', arguments: '{"session_id":"agent:planner:project"}' } }] }) } : {}),
    }));
    const retained = protectedText('retained', 'Owner requirement: verify actual source; submit the supported result only after the gate passes.');
    const rows = [activation(), descriptor, retained, ...pair];
    const conversation = validateConversation(SESSION, rows);
    expect(conversation.effectiveRequiredModelFacts.latestRecordObservations).toHaveLength(1);
    const prepared: ContextBlock = { id: 'bootstrap', role: 'system', content: 'Full changed accepted bootstrap: correct the implementation, preserve unresolved requirements, reread needed evidence with existing tools.', storage: 'activation_local', replacement: { kind: 'retain' }, audience: 'primary_and_summarizer', evidence: { kind: 'none' } };
    const sends: SummaryInput[] = [];
    const admittedRequests: AdmittedSummaryRequest[] = [];
    const accumulator = createSequentialRefineAccumulator({
      conversation, inheritedHistory: null, preparedBlocks: [prepared],
      protectedPrompts: [{ source: { segmentVersion: 1, rowIndex: 2 }, message: retained }],
      summarizerProvider: recordingProvider({ contextWindowTokens: 1_000_000,
        serialize: input => realSerialization(input, 'openai-chat-completions'),
        completeTurn: async (input, admitted) => {
          sends.push(input); admittedRequests.push(admitted);
          return { result: { kind: 'message', content: sends.length === 1 ? ' ' : 'Consequential history and unresolved gate; no new approval.' }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion;
        },
      }), budget: BUDGET, signal: new AbortController().signal,
    });
    await expect(accumulator.materializeThrough(2)).resolves.toBe(EMPTY_COVERAGE_SUMMARY);
    expect(sends).toHaveLength(0);
    await expect(accumulator.materializeThrough(rows.length)).resolves.toBe('Consequential history and unresolved gate; no new approval.');
    expect(sends).toHaveLength(2);
    expect(accumulator.correctionCount).toBe(1);
    for (const input of sends) {
      expect(parseSummaryMessages(input)).toEqual([
        { label: '[kind=prepared_context source=bootstrap]', body: prepared.content },
        { label: '[kind=protected_instruction source=1:2:retained]', body: retained.content },
        ...sourceRanges(input).map(part => ({ label: `[kind=new_source source=${part.source} source_kind=${part.sourceKind} range=${part.start}:${part.end} total_bytes=${part.totalBytes} omitted_source_bytes=0]`, body: part.content })),
      ]);
      expect(sourceRanges(input).map(part => [part.sourceKind, part.content])).toEqual([
        ['tool_arguments:read_agent_session', '{"session_id":"agent:planner:project"}'],
        ['tool_result:read_agent_session', inspection],
      ]);
    }
    const primary = composeContextProjection({ sourceSessionId: SESSION, effectiveHistory: null, dynamicBlocks: [prepared], uncoveredRows: rows });
    expect(primary.messages.map(message => message.content)).toEqual([prepared.content, expect.any(String), retained.content, pair[0]!.content, inspection]);
    if (process.env.SAIVAGE_TEST_RECORD_PREFIX_DIR) writeFileSync(`${process.env.SAIVAGE_TEST_RECORD_PREFIX_DIR}/actual-primary-refine-correction.json`, JSON.stringify({ primary, sends, admittedRequests, facts: conversation.effectiveRequiredModelFacts }, null, 2));
  });

  it.each(['openai-chat-completions', 'openai-responses', 'openai-codex-backend'] as const)(
    'packs many whole components geometrically with exact %s wire authority and monotone count labels',
    async (protocol) => {
      for (const count of [7, 8, 97, 98, 250, 500, 1000]) {
        const probes: Array<{ input: SummaryInput; wire: SummaryRequestSerialization }> = [];
        const sends: Array<{ input: SummaryInput; admitted: AdmittedSummaryRequest }> = [];
        const provider = recordingProvider({
          contextWindowTokens: 1_000_000,
          serialize: (input) => {
            parseSummaryMessages(input);
            const wire = realSerialization(input, protocol);
            probes.push({ input, wire });
            return wire;
          },
          completeTurn: async (input, admitted) => {
            sends.push({ input, admitted });
            return {
              result: { kind: 'message', content: `summary-${sends.length}` },
              chatFinishControl: 'absent',
              provider_exchanges: [],
            } satisfies ProviderTurnCompletion;
          },
        });
        const source = Array.from({ length: count }, (_, index) =>
          text(`source-${index}`, `row ${index}: é🙂 \\"\n`),
        );
        const rows = [activation(), text('warmup', 'first genuine source'), ...source];
        const accumulator = createSequentialRefineAccumulator({
          conversation: validateConversation(SESSION, rows),
          inheritedHistory: null,
          preparedBlocks: [
            {
              id: 'orientation',
              role: 'system',
              content: 'fixed orientation',
              storage: 'activation_local',
              replacement: { kind: 'retain' },
              audience: 'primary_and_summarizer',
              evidence: { kind: 'none' },
            },
          ],
          summarizerProvider: provider,
          budget: BUDGET,
          signal: new AbortController().signal,
        });
        await accumulator.materializeThrough(2);
        probes.length = 0;
        await expect(accumulator.materializeThrough(rows.length)).resolves.toBe('summary-2');
        expect(sends).toHaveLength(2);
        expect(probes.length).toBeLessThanOrEqual(Math.ceil(Math.log2(count)) + 1);
        const sent = sends[1]!;
        const winner = probes.at(-1)!;
        expect(sent.input).toBe(winner.input);
        expect(sent.admitted).toMatchObject({
          ...winner.wire,
          contextUtilizationFraction: BUDGET.contextUtilizationFraction,
        });
        expect(createHash('sha256').update(sent.admitted.serializedRequest).digest('hex')).toBe(
          sent.admitted.requestSha256,
        );
        expect(
          sourceRanges(sent.input).map(({ source, content }) => ({ source, content })),
        ).toEqual(source.map(({ id, content }) => ({ source: id, content })));
        expect(
          parseSummaryMessages(sent.input).find(
            ({ label }) => label === '[kind=inherited_history]',
          )!.body,
        ).toBe('summary-1');
        const bytes = probes.map(({ wire }) => Buffer.byteLength(wire.serializedRequest));
        expect(bytes.reduce((sum, value) => sum + value, 0)).toBeLessThan(
          4 * bytes.at(-1)! + probes.length * 4000,
        );
        for (let index = 1; index < probes.length; index++) {
          expect(bytes[index]).toBeGreaterThanOrEqual(bytes[index - 1]!);
          expect(probes[index]!.wire.estimatedInputTokens).toBeGreaterThanOrEqual(
            probes[index - 1]!.wire.estimatedInputTokens,
          );
        }
        // Explicitly compare adjacent total-item digit boundaries, not just geometric endpoints.
        if (count === 8 || count === 98) {
          const conversation = sent.input.providerConversation;
          if (conversation.sourceSessionId === null)
            throw new Error('summary request must have a source session');
          const before = realSerialization(
            {
              ...sent.input,
              providerConversation: {
                ...conversation,
                messages: conversation.messages.slice(0, -1).map((message, index, messages) => ({
                  ...message,
                  content: message.content.replace(
                    /^\[order \d+\/\d+\]/u,
                    `[order ${index + 1}/${messages.length}]`,
                  ),
                })),
              },
            },
            protocol,
          );
          expect(Buffer.byteLength(winner.wire.serializedRequest)).toBeGreaterThan(
            Buffer.byteLength(before.serializedRequest),
          );
          expect(winner.wire.estimatedInputTokens).toBeGreaterThanOrEqual(
            before.estimatedInputTokens,
          );
        }
      }
    },
  );

  it('carries full prepared orientation and the genuine returned accumulator while ranges reassemble multibyte source exactly', async () => {
    const title = 'Project token=synthetic-orientation-secret';
    const snapshot = buildAnalystOrientationSnapshot([
      { id: 'project', parent: null, type: 'project', status: 'backlog', title, version_seq: 1, children: [] },
    ], { status: 'stopped', currentCardId: null });
    const prepared = Object.freeze<ContextBlock>({ id: 'analyst.project_tree', role: 'system', content: snapshot.content, storage: 'activation_local', replacement: { kind: 'latest_snapshot', key: 'analyst.project_tree', contentSha256: snapshot.contentSha256 }, audience: 'primary_and_summarizer', evidence: { kind: 'none' } });
    const primary = composeContextProjection({ sourceSessionId: SESSION, effectiveHistory: null, dynamicBlocks: [prepared], uncoveredRows: [] });
    expect(primary.messages[0]).toMatchObject({ kind: 'synthetic_context', block_identity: prepared.id, content: snapshot.content });
    expect(JSON.parse(snapshot.content).root.title).toBe(title);
    const source = `before\u0000${'🙂'.repeat(4_000)}after`;
    const sent: Parameters<SummarizerProviderPort['completeTurn']>[0][] = [];
    const providerResults: string[] = [];
    const provider = recordingProvider({
      contextWindowTokens: 7_000,
      complete: async (input) => {
        sent.push(input);
        const result = `accumulator-${providerResults.length + 1}`;
        providerResults.push(result);
        return result;
      },
    });
    const rows = [activation(), text('source', source)];
    const accumulator = createSequentialRefineAccumulator({
      conversation: validateConversation(SESSION, rows),
      inheritedHistory: null,
      preparedBlocks: [
        prepared,
        { id: 'analyst.workspace_focus', role: 'system', content: '{"focus":"no_focus"}', storage: 'activation_local', replacement: { kind: 'latest_snapshot', key: 'analyst.workspace_focus', contentSha256: '0'.repeat(64) }, audience: 'primary_and_summarizer', evidence: { kind: 'none' } },
      ],
      summarizerProvider: provider,
      budget: BUDGET,
      signal: new AbortController().signal,
    });

    const materialized = await accumulator.materializeThrough(rows.length);
    expect(sent.length).toBeGreaterThan(1);
    expect(providerResults).toHaveLength(sent.length);
    expect(materialized).toBe(providerResults.at(-1));
    const parsedSent = sent.map(parseSummaryMessages);
    for (const messages of parsedSent) {
      const orientation = messages.filter(({ label }) => label === '[kind=prepared_context source=analyst.project_tree]');
      expect(orientation).toHaveLength(1);
      expect(orientation[0]!.body).toBe(primary.messages[0]!.content);
      expect(JSON.parse(orientation[0]!.body).root.title).toBe(title);
      expect(messages.filter(({ label }) => label === '[kind=prepared_context source=analyst.workspace_focus]').map(({ body }) => body)).toEqual(['{"focus":"no_focus"}']);
      expect(messages.filter(({ label }) => label.startsWith('[kind=new_source')).every(({ body }) => !body.includes('"focus":"no_focus"'))).toBe(true);
      expect(messages.reduce(
        (count, { body }) => count + body.split(snapshot.content).length - 1,
        0,
      )).toBe(1);
    }
    for (let index = 1; index < parsedSent.length; index++) {
      const inheritedSummary = providerResults[index - 1]!;
      const inheritedHistory = parsedSent[index]!.filter(({ label }) => label === '[kind=inherited_history]');
      expect(inheritedHistory).toHaveLength(1);
      expect(inheritedHistory[0]!.body).toBe(inheritedSummary);
      expect(parsedSent[index]!.reduce(
        (count, { body }) => count + body.split(inheritedSummary).length - 1,
        0,
      )).toBe(1);
    }

    const ranges = parsedSent.flatMap((messages) => messages.flatMap(({ label, body }) => {
      if (!label.startsWith('[kind=new_source ') || !label.endsWith(']')) return [];
      const match = /(?:^| )range=(\d+):(\d+)(?= |\])/u.exec(label);
      return match ? [{ start: Number(match[1]), end: Number(match[2]), content: body }] : [];
    }));
    expect(ranges.length).toBeGreaterThan(0);
    expect(ranges[0]!.start).toBe(0);
    expect(ranges.at(-1)!.end).toBe(Buffer.byteLength(source, 'utf8'));
    expect(ranges.every((entry, index) => index === 0 || entry.start === ranges[index - 1]!.end)).toBe(true);
    expect(ranges.map((entry) => entry.content).join('')).toBe(source);
  });

  it('discards the entire increment before serialization or coverage when later source selection fails', async () => {
    const rows = [activation(), text('early', 'first source'), ...settledToolRows('late', 2, '{}', '{"success":true}')];
    const validated = validateConversation(SESSION, rows);
    const malformed = [...rows.slice(0, -1), { ...rows.at(-1)!, content: '{"success":true,"content":[]}' }];
    const provider = recordingProvider({ contextWindowTokens: 100_000 });
    const serialize = jest.spyOn(provider, 'serializeSummaryRequest');
    const complete = jest.spyOn(provider, 'completeTurn');
    const accumulator = createSequentialRefineAccumulator({
      conversation: { ...validated, sourceRows: malformed }, inheritedHistory: null, preparedBlocks: [],
      summarizerProvider: provider, budget: BUDGET, signal: new AbortController().signal,
    });
    await expect(accumulator.materializeThrough(rows.length)).rejects.toThrow();
    expect(serialize).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
    expect(accumulator.materializedThrough).toBe(0);
    expect(accumulator.invocationCount).toBe(0);
    expect(accumulator.canCorrectLatestFold).toBe(false);
  });

  it('refines a private batch only at its end, retaining process bytes, bounded resolver arguments and typed evidence', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const privateId = `${id}:provider-private:openai-responses`;
    const processBytes = '  ' + JSON.stringify({ success: true, data: {
      process_id: 'proc-0123456789ab', exit_code: 0, status: 'exited', stdout: 'done', stderr: '',
      stdout_complete: true, stderr_complete: true, stdout_bytes: 4, stderr_bytes: 0,
      stdout_url: 'work:///processes/proc-0123456789ab/stdout.log', stderr_url: 'work:///processes/proc-0123456789ab/stderr.log',
    } });
    const [call, result] = settledToolRows('run', 1, '{}', processBytes, 'run_command');
    const privateRow = agentMessageSchema.parse({
      ...activation(), id: privateId, kind: 'provider_private', context_policy: STRUCTURAL_ROW_POLICY.responses_private,
      content: JSON.stringify({ transport: 'openai-responses', producer_account_id: 'a'.repeat(64), source_input_id: id,
        projection_message_ids: [call!.id, `${id}:tool-call:resolve`], provider: 'openai', model: 'gpt-5.6', output: [
          { type: 'reasoning', encrypted_content: 'private-prose' },
          { type: 'function_call', call_id: 'run', name: 'run_command', arguments: '{}' },
          { type: 'function_call', call_id: 'resolve', name: 'resolve_workspace_url', arguments: '{"invalid":"unsafe-value"}' },
        ] }),
    });
    const failure = '{"success":false,"error":"Workspace URL rejected."}';
    const [resolve, rejected] = settledToolRows('resolve', 3, '{"invalid":"unsafe-value"}', failure, 'resolve_workspace_url');
    const evidence = { kind: 'canonical_locator', locator: 'card://project/version/3#entry=e1', sha256: 'a'.repeat(64) } as const;
    const body = '{"success":true,"data":"evidence-body"}';
    const policies = toolRowPolicies({ content: body, evidence, template: {
      storage: 'durable', replacement: { kind: 'retain' }, settledAudience: 'evidence_only', evidenceMode: 'canonical_locator',
    } });
    const rows = [
      activation(), privateRow,
      ...[call!, resolve!].map((row, block_index) => agentMessageSchema.parse({
        ...row, block_index, context_policy: { ...row.context_policy, batch_size: 2 },
        provider_projection: { kind: 'openai_responses', source_input_id: id, private_message_id: privateId, projection_kind: 'assistant_tool_call' },
      })),
      result!,
      { ...rejected!, block_index: 1 },
      ...settledToolRows('inspect', 5, '{}', body, 'get_card_version', policies, '33333333-3333-4333-8333-333333333333'),
    ];
    const sent: SummaryInput[] = [];
    const provider = recordingProvider({
      contextWindowTokens: 100_000, serialize: input => realSerialization(input, 'openai-responses'),
      complete: async input => { sent.push(input); return 'summary'; },
    });
    const accumulator = createSequentialRefineAccumulator({ conversation: validateConversation(SESSION, rows), inheritedHistory: null, preparedBlocks: [], summarizerProvider: provider, budget: BUDGET, signal: new AbortController().signal });
    await expect(accumulator.materializeThrough(5)).rejects.toThrow(/split a provider turn/);
    expect(accumulator.materializedThrough).toBe(0);
    expect(sent).toHaveLength(0);
    await accumulator.materializeThrough(rows.length);
    expect(sent).toHaveLength(1);
    expect(sourceRanges(sent[0]!)).toEqual([
      ['run:arguments', 'tool_arguments:run_command', 'assistant', '{}'],
      ['run:result', 'tool_result:run_command', 'user', processBytes],
      ['resolve:arguments', 'tool_arguments:resolve_workspace_url', 'assistant', '{"url":"[OMITTED_WORKSPACE_URL]"}'],
      ['resolve:result', 'tool_result:resolve_workspace_url', 'user', failure],
      ['tool-call:inspect', 'evidence:canonical_locator', 'user', canonicalJson(evidence)],
    ].map(([suffix, sourceKind, role, content], index) => ({
      source: `${index < 4 ? id : '33333333-3333-4333-8333-333333333333'}:${suffix}`, sourceKind, role, content, start: 0, end: Buffer.byteLength(content!), totalBytes: Buffer.byteLength(content!),
    })));
    expect(realSerialization(sent[0]!, 'openai-responses').serializedRequest).not.toMatch(/private-prose|unsafe-value|evidence-body/);
  });

  it('preserves exact projected source semantics for mixed Unicode and legitimate empty tool components', async () => {
    const mixed = `A\u0000é中🙂\uD800B\uDC00Z`;
    const settledResult = '{"success":true}';
    const sourceId = (index: number) => `11111111-1111-4111-8111-${String(index).padStart(12, '0')}`;
    const emptyBundles = Array.from({ length: 12 }, (_, index) => settledToolRows(`empty-call-${index + 1}`, 2 + index * 2, '', settledResult, undefined, undefined, sourceId(index))).flat();
    const rows = [
      activation(),
      text('mixed-source', mixed),
      ...emptyBundles,
    ];
    const sent: SummaryInput[] = [];
    const provider = recordingProvider({
      contextWindowTokens: 10_000,
      complete: async (input) => {
        sent.push(input);
        return `summary-${sent.length}`;
      },
    });
    const accumulator = createSequentialRefineAccumulator({ conversation: validateConversation(SESSION, rows), inheritedHistory: null, preparedBlocks: [], summarizerProvider: provider, budget: BUDGET, signal: new AbortController().signal });

    await accumulator.materializeThrough(rows.length);

    const ranges = sent.flatMap(sourceRanges);
    const expectedSources = [
      { source: 'mixed-source', sourceKind: 'message:direct', role: 'user' as const, content: mixed },
      ...Array.from({ length: 12 }, (_, index) => {
        const callId = `empty-call-${index + 1}`;
        return [
          { source: `${sourceId(index)}:${callId}:arguments`, sourceKind: 'tool_arguments:empty_tool', role: 'assistant' as const, content: '' },
          { source: `${sourceId(index)}:${callId}:result`, sourceKind: 'tool_result:empty_tool', role: 'user' as const, content: settledResult },
        ];
      }).flat(),
    ];
    expect(ranges.filter((entry, index) => index === 0 || entry.source !== ranges[index - 1]!.source).map((entry) => entry.source)).toEqual(expectedSources.map(({ source }) => source));
    for (const expected of expectedSources) {
      const sourceRangesInOrder = ranges.filter(({ source }) => source === expected.source);
      expect(sourceRangesInOrder).not.toHaveLength(0);
      expect(sourceRangesInOrder[0]!.start).toBe(0);
      expect(sourceRangesInOrder.at(-1)!.end).toBe(Buffer.byteLength(expected.content, 'utf8'));
      expect(sourceRangesInOrder.every((entry, index) => index === 0 || entry.start === sourceRangesInOrder[index - 1]!.end)).toBe(true);
      expect(sourceRangesInOrder.map(({ content }) => content).join('')).toBe(expected.content);
      for (const range of sourceRangesInOrder) {
        expect(range).toMatchObject({
          sourceKind: expected.sourceKind,
          role: expected.role,
          totalBytes: Buffer.byteLength(expected.content, 'utf8'),
        });
        expect(Buffer.byteLength(range.content, 'utf8')).toBe(range.end - range.start);
      }
    }
    expect(ranges.filter(({ content }) => content === '')).toHaveLength(12);
  });

  it('brackets whole mixed components, flushes before a rejected minimum, and resumes split Unicode without gaps', async () => {
    const long = `\"\\\n\té漢🙂\uD800x\uDC00`.repeat(12);
    const rows = [
      activation(),
      ...['a', 'b', 'c', 'd'].map((id) => text(id, id.repeat(3))),
      text('long', long),
      ...settledToolRows('empty', 6, '', '{"success":true}'),
    ];
    const probes: Array<{ ranges: ParsedSourceRange[]; cost: number }> = [];
    const sent: SummaryInput[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const provider = recordingProvider({
      contextWindowTokens: 10_000,
      serialize: (input) => {
        const ranges = sourceRanges(input);
        const cost = sourceByteCount(input) + ranges.length * 10;
        probes.push({ ranges, cost });
        return serialization(input, cost > 60 ? 10_000 : 1);
      },
      complete: async (input) => {
        maxInFlight = Math.max(maxInFlight, ++inFlight);
        sent.push(input);
        await Promise.resolve();
        inFlight--;
        return `genuine-${sent.length}`;
      },
    });
    await createSequentialRefineAccumulator({
      conversation: validateConversation(SESSION, rows),
      inheritedHistory: null,
      preparedBlocks: [],
      summarizerProvider: provider,
      budget: BUDGET,
      signal: new AbortController().signal,
    }).materializeThrough(rows.length);
    expect(sourceRanges(sent[0]!).map(({ source }) => source)).toEqual(['a', 'b', 'c', 'd']);
    expect(
      probes.some(
        ({ ranges, cost }) =>
          ranges.length === 5 &&
          ranges.at(-1)!.source === 'long' &&
          ranges.at(-1)!.end === 1 &&
          cost > 60,
      ),
    ).toBe(true);
    const ranges = sent.flatMap(sourceRanges);
    const expected = [
      ...['a', 'b', 'c', 'd'].map((source) => ({ source, content: source.repeat(3) })),
      { source: 'long', content: long },
      { source: '11111111-1111-4111-8111-111111111111:empty:arguments', content: '' },
      { source: '11111111-1111-4111-8111-111111111111:empty:result', content: '{"success":true}' },
    ];
    expect(
      ranges
        .filter((range, index) => index === 0 || range.source !== ranges[index - 1]!.source)
        .map(({ source }) => source),
    ).toEqual(expected.map(({ source }) => source));
    for (const source of expected) {
      const parts = ranges.filter((range) => range.source === source.source);
      expect(parts[0]!.start).toBe(0);
      expect(parts.at(-1)!.end).toBe(Buffer.byteLength(source.content));
      expect(parts.map(({ content }) => content).join('')).toBe(source.content);
      parts.forEach((part, index) => {
        expect(part.end - part.start).toBe(Buffer.byteLength(part.content));
        if (index) expect(part.start).toBe(parts[index - 1]!.end);
      });
    }
    expect(ranges.filter(({ source }) => source === 'long').length).toBeGreaterThan(1);
    sent.forEach((input, index) => {
      const inherited = parseSummaryMessages(input).find(
        ({ label }) => label === '[kind=inherited_history]',
      );
      expect(inherited?.body ?? null).toBe(index === 0 ? null : `genuine-${index}`);
    });
    expect(maxInFlight).toBe(1);
  });

  it('stops at the first rejected growth probe, resumes at the admitted endpoint, and sends the exact admitted objects', async () => {
    const attempts: Array<{ input: SummaryInput; serialization: SummaryRequestSerialization; range: string }> = [];
    const completed: Array<{ input: SummaryInput; admitted: AdmittedSummaryRequest }> = [];
    const estimateForRange = (range: string): number => {
      const [start, end] = range.split(':').map(Number);
      return end! - start! > 3 ? 10_000 : 1;
    };
    const provider = recordingProvider({
      contextWindowTokens: 10_000,
      serialize: (input) => {
        const range = onlySourceRange(input);
        const result = serialization(input, estimateForRange(range));
        attempts.push({ input, serialization: result, range });
        return result;
      },
      completeTurn: async (input, admitted) => {
        completed.push({ input, admitted });
        return { result: { kind: 'message' as const, content: `summary-${completed.length}` }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion;
      },
    });
    const rows = [activation(), text('source', 'abcdefghi')];
    const accumulator = createSequentialRefineAccumulator({ conversation: validateConversation(SESSION, rows), inheritedHistory: null, preparedBlocks: [], summarizerProvider: provider, budget: BUDGET, signal: new AbortController().signal });

    await accumulator.materializeThrough(rows.length);

    expect(completed).toHaveLength(3);
    expect(completed.map(({ input }) => onlySourceRange(input))).toEqual(['0:3', '3:6', '6:9']);
    for (const completion of completed) {
      const winning = attempts.find(({ input }) => input === completion.input)!;
      expect(winning).toBeDefined();
      expect(completion.admitted).toMatchObject({
        ...winning.serialization,
        contextUtilizationFraction: 0.8,
        usableInputTokens: 6000,
      });
      expect(createHash('sha256').update(completion.admitted.serializedRequest).digest('hex')).toBe(
        winning.serialization.requestSha256,
      );
    }
    expect(
      attempts.find(({ range }) => range === '0:4')!.serialization.estimatedInputTokens,
    ).toBeGreaterThan(8_000 - 2_000);
  });

  it.each(['openai-chat-completions', 'openai-responses', 'openai-codex-backend'] as const)(
    'refines actual %s JSON wire admission across escaping, supplementary characters, and range-label digit transitions until the next code point rejects',
    async (protocol) => {
      const capabilities = {
        transportProtocol: protocol,
        imageInput: false,
        toolsMode: 'native' as const,
        exclusiveToolChoiceSupport: 'native' as const,
        contextWindowTokens: 4_000,
        maxOutputTokens: 10_000,
        quirks: [],
      };
      const attempts: Array<{
        range: ParsedSourceRange;
        serialization: SummaryRequestSerialization;
      }> = [];
      const sent: SummaryInput[] = [];
      const provider = recordingProvider({
        contextWindowTokens: capabilities.contextWindowTokens,
        serialize: (input) => {
          const plan = buildCandidateRequest({
            candidate: CANDIDATE,
            capabilities,
            adapter: selectLlmProtocolAdapter(capabilities.transportProtocol),
            systemPrompt: input.systemPrompt,
            providerConversation: input.providerConversation,
            options: {
              providerSessionId: 'synthetic-provider-session',
              inputId: input.inputId,
              temperature: 0,
              max_tokens: 2_000,
              tools: [],
              tool_choice: 'auto',
              contract_id: 'internal-compaction-summary.v1',
              contractName: 'internal-compaction-summary',
              terminalToolOffered: [],
            },
          });
          const result = {
            imageCount: plan.request.imageCount,
            serializedRequest: plan.request.serializedBody,
            requestSha256: plan.request.requestHash,
            estimatedInputTokens: plan.request.estimatedWireInputTokens,
          };
          const ranges = sourceRanges(input);
          if (ranges.length === 1) attempts.push({ range: ranges[0]!, serialization: result });
          return result;
        },
        complete: async (input) => {
          sent.push(input);
          return `summary-${sent.length}`;
        },
      });
      const source = `ASCII "quoted" \\ slash\ncontrol\té漢🙂\uD800-${'x'.repeat(31)}|`.repeat(180);
      const rows = [activation(), text('source', source)];

      await createSequentialRefineAccumulator({
        conversation: validateConversation(SESSION, rows),
        inheritedHistory: null,
        preparedBlocks: [],
        summarizerProvider: provider,
        budget: BUDGET,
        signal: new AbortController().signal,
      }).materializeThrough(rows.length);

      const admittedRanges = sent.flatMap(sourceRanges);
      expect(admittedRanges.length).toBeGreaterThan(1);
      expect(admittedRanges.map(({ content }) => content).join('')).toBe(source);
      expect(attempts.some(({ range }) => range.start === 0 && range.end === 8)).toBe(true);
      expect(attempts.some(({ range }) => range.start === 0 && range.end >= 10)).toBe(true);
      const inputCapacity = Math.floor(0.8 * capabilities.contextWindowTokens) - 2_000;
      for (const admitted of admittedRanges.slice(0, -1)) {
        const prefix = Buffer.from(source, 'utf8').subarray(0, admitted.end).toString('utf8');
        const nextPoint = source.codePointAt(prefix.length)!;
        const nextEnd = admitted.end + Buffer.byteLength(String.fromCodePoint(nextPoint), 'utf8');
        const rejection = attempts.find(
          ({ range }) => range.start === admitted.start && range.end === nextEnd,
        );
        expect(rejection?.serialization.estimatedInputTokens).toBeGreaterThan(inputCapacity);
      }
      for (const start of new Set(attempts.map(({ range }) => range.start))) {
        const prefixes = attempts
          .filter(({ range }) => range.start === start)
          .sort((left, right) => left.range.end - right.range.end);
        for (let index = 1; index < prefixes.length; index++) {
          expect(prefixes[index]!.serialization.estimatedInputTokens).toBeGreaterThanOrEqual(
            prefixes[index - 1]!.serialization.estimatedInputTokens,
          );
          expect(
            Buffer.byteLength(prefixes[index]!.serialization.serializedRequest),
          ).toBeGreaterThanOrEqual(
            Buffer.byteLength(prefixes[index - 1]!.serialization.serializedRequest),
          );
        }
      }
    },
  );

  it.each([7, 8])(
    'reuses the rejected whole endpoint at a %i-code-point EOF with deterministic admission',
    async (length) => {
      const attempts: Array<{ input: SummaryInput; serialization: SummaryRequestSerialization }> =
        [];
      const completed: Array<{ input: SummaryInput; admitted: AdmittedSummaryRequest }> = [];
      const provider = recordingProvider({
        contextWindowTokens: 10_000,
        serialize: (input) => {
          const result = serialization(input, sourceByteCount(input) > length - 1 ? 10_000 : 1);
          attempts.push({ input, serialization: result });
          return result;
        },
        completeTurn: async (input, admitted) => {
          completed.push({ input, admitted });
          return {
            result: { kind: 'message' as const, content: 'summary' },
            chatFinishControl: 'absent',
            provider_exchanges: [],
          } satisfies ProviderTurnCompletion;
        },
      });
      const source = 'abcdefgh'.slice(0, length);
      const rows = [activation(), text('source', source)];

      await createSequentialRefineAccumulator({
        conversation: validateConversation(SESSION, rows),
        inheritedHistory: null,
        preparedBlocks: [],
        summarizerProvider: provider,
        budget: BUDGET,
        signal: new AbortController().signal,
      }).materializeThrough(rows.length);

      expect(completed).toHaveLength(2);
      expect(completed.map(({ input }) => onlySourceRange(input))).toEqual([
        `0:${length - 1}`,
        `${length - 1}:${length}`,
      ]);
      expect(
        completed
          .flatMap(({ input }) => sourceRanges(input))
          .map(({ content }) => content)
          .join(''),
      ).toBe(source);
      expect(attempts.filter(({ input }) => onlySourceRange(input) === `0:${length}`)).toHaveLength(
        1,
      );
      for (const completion of completed) {
        const winning = attempts.find(({ input }) => input === completion.input)!;
        expect(completion.admitted).toMatchObject({
          ...winning.serialization,
          contextUtilizationFraction: 0.8,
          usableInputTokens: 6000,
        });
      }
    },
  );

  it('allows sixteen logical calls and rejects a needed seventeenth before invoking it', async () => {
    const completeTurn = jest.fn(async () => ({ result: { kind: 'message' as const, content: 'a' }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion));
    const provider = recordingProvider({
      contextWindowTokens: 10_000,
      serialize: (input) => serialization(input, sourceByteCount(input) > 1 ? 10_000 : 1),
      completeTurn,
    });
    const rows = [activation(), text('source', 'abcdefghijklmnopq')];
    const accumulator = createSequentialRefineAccumulator({ conversation: validateConversation(SESSION, rows), inheritedHistory: null, preparedBlocks: [], summarizerProvider: provider, budget: BUDGET, signal: new AbortController().signal });
    const failure = await accumulator.materializeThrough(rows.length).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(SummaryConstructionLimitError);
    expect(failure).toMatchObject({ reason: 'fold_limit', invocationCount: MAX_REFINE_INVOCATIONS, invocationLimit: MAX_REFINE_INVOCATIONS });
    expect(completeTurn).toHaveBeenCalledTimes(MAX_REFINE_INVOCATIONS);
  });

  it.each([
    ['empty', 'No nonblank summary was returned.'],
    ['tools', 'Tool calls instead of prose.'],
    ['length', 'Output hit the limit.'],
    ['length with tools', 'Output hit the limit.'],
  ] satisfies Array<[string, string]>)('regenerates one invalid fold (%s) from identical source and pre-fold inheritance', async (kind, cue) => {
    const inputs: SummaryInput[] = [];
    const provider = recordingProvider({
      contextWindowTokens: 10_000,
      completeTurn: async (input): Promise<ProviderTurnCompletion> => {
        inputs.push(input);
        if (inputs.length > 1)
          return { result: { kind: 'message', content: 'corrected' }, chatFinishControl: 'absent', provider_exchanges: [] };
        return {
          result: kind === 'tools' || kind === 'length with tools'
            ? { kind: 'tool_calls', tool_calls: [{ id: 'REJECTED_SENTINEL', type: 'function', function: { name: 'REJECTED_SENTINEL', arguments: '{"value":"REJECTED_SENTINEL"}' } }] }
            : { kind: 'message', content: kind === 'empty' ? '   ' : 'REJECTED_SENTINEL partial text' },
          chatFinishControl: kind === 'tools' ? 'tool_stop' : kind === 'empty' ? 'absent' : 'output_limit',
          provider_exchanges: [],
        };
      },
    });
    const rows = [activation(), text('source', 'exact source')];
    const inheritedHistory = compactedHistorySchema.parse({
      summaryText: 'The result of the earlier check was omitted; its effects remain unknown.',
      protectedPrompts: [],
      requiredModelFacts: { latestRecovery: null, latestContentPolicyRefusal: null, latestRecordObservations: [] },
    });
    const accumulator = createSequentialRefineAccumulator({ conversation: validateConversation(SESSION, rows), inheritedHistory, preparedBlocks: [], summarizerProvider: provider, budget: BUDGET, signal: new AbortController().signal });

    await expect(accumulator.materializeThrough(rows.length)).resolves.toBe('corrected');
    expect(accumulator.invocationCount).toBe(2);
    expect(accumulator.correctionCount).toBe(1);
    expectCorrection(inputs[0]!, inputs[1]!, cue);
    expect(parseSummaryMessages(inputs[1]!)).toContainEqual({ label: '[kind=inherited_history]', body: inheritedHistory.summaryText });
  });

  it('regenerates once on typed provider output pressure and propagates the second failure unchanged', async () => {
    const inputs: SummaryInput[] = [];
    const failure = (input: SummaryInput) => new ProviderTurnFailure({
      failure_phase: 'provider_attempt', candidate: CANDIDATE,
      provider_exchanges: [{ ...summaryAttempt(input.inputId), status: 'error', error: { name: 'LlmRequestError', message: 'REJECTED_SENTINEL provider detail' } }],
      originalFailure: new LlmRequestError({
        kind: 'output_token_limit_exceeded', provider: 'test', status: 400, message: 'REJECTED_SENTINEL provider detail',
      }),
    });
    let second!: ProviderTurnFailure;
    const provider = recordingProvider({
      contextWindowTokens: 10_000,
      completeTurn: async input => {
        inputs.push(input);
        if (inputs.length === 1) throw failure(input);
        second = failure(input);
        throw second;
      },
    });
    const rows = [activation(), text('source', 'exact source')];
    const accumulator = createSequentialRefineAccumulator({ conversation: validateConversation(SESSION, rows), inheritedHistory: null, preparedBlocks: [], summarizerProvider: provider, budget: BUDGET, signal: new AbortController().signal });
    const rejection = await accumulator.materializeThrough(rows.length).catch(error => error);
    expect(rejection).toBeInstanceOf(ProviderTurnFailure);
    expect(rejection).toBe(second);
    expect(inputs).toHaveLength(2);
    expect(accumulator.correctionCount).toBe(1);
    expectCorrection(inputs[0]!, inputs[1]!, 'Provider output token limit exceeded.');
  });

  it('gives normal and corrective refinement the same evidence and state distinctions without copying prepared context', async () => {
    const inputs: SummaryInput[] = [];
    const provider = recordingProvider({
      contextWindowTokens: 10_000,
      completeTurn: async (input) => {
        inputs.push(input);
        return { result: { kind: 'message' as const, content: inputs.length === 1 ? ' ' : 'corrected' }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion;
      },
    });
    const rows = [activation(), text('source', 'Owner constraint and an unrecorded observed finding.')];
    const accumulator = createSequentialRefineAccumulator({
      conversation: validateConversation(SESSION, rows),
      inheritedHistory: null,
      preparedBlocks: [{ id: 'node', role: 'system', content: 'CURRENT NODE', storage: 'activation_local', replacement: { kind: 'retain' }, audience: 'primary_and_summarizer', evidence: { kind: 'none' } }],
      summarizerProvider: provider,
      budget: BUDGET,
      signal: new AbortController().signal,
    });

    await expect(accumulator.materializeThrough(rows.length)).resolves.toBe('corrected');
    expect(inputs).toHaveLength(2);
    for (const input of inputs) {
      expect(parseSummaryMessages(input).filter(({ label }) => label === '[kind=prepared_context source=node]').map(({ body }) => body)).toEqual(['CURRENT NODE']);
    }
    expectCorrection(inputs[0]!, inputs[1]!, 'No nonblank summary was returned.');
  });

  it('orients normal and corrective folds with protected instructions while folding a released instruction exactly once', async () => {
    const inputs: SummaryInput[] = [];
    const provider = recordingProvider({
      contextWindowTokens: 10_000,
      completeTurn: async (input) => {
        inputs.push(input);
        return { result: { kind: 'message' as const, content: inputs.length === 1 ? ' ' : 'corrected release' }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion;
      },
    });
    const retained = protectedText('retained-instruction', 'CURRENT EXACT INSTRUCTION', 'workflow.rule');
    const released = protectedText('released-instruction', 'RELEASED OLD INSTRUCTION', 'workflow.rule');
    const rows = [activation(), retained];
    const accumulator = createSequentialRefineAccumulator({
      conversation: validateConversation(SESSION, rows),
      inheritedHistory: null,
      preparedBlocks: [],
      summarizerProvider: provider,
      budget: BUDGET,
      signal: new AbortController().signal,
      protectedPrompts: [{ source: { segmentVersion: 1, rowIndex: 1 }, message: retained }],
      releasedInheritedMessages: [released],
    });

    await expect(accumulator.materializeThrough(rows.length)).resolves.toBe('corrected release');
    expect(inputs).toHaveLength(2);
    for (const input of inputs) {
      const messages = parseSummaryMessages(input);
      expect(messages.filter(({ label, body }) => label === '[kind=protected_instruction source=1:1:retained-instruction]' && body === retained.content)).toHaveLength(1);
      expect(messages.filter(({ label, body }) => label.includes('kind=new_source') && body === retained.content)).toHaveLength(0);
      expect(messages.filter(({ label, body }) => label.includes('source_kind=released_protected_instruction') && body === released.content)).toHaveLength(1);
    }
    expect(accumulator.correctionCount).toBe(1);
  });

  it('corrects the last genuine fold when its output blocks the next minimum source range and resumes at the unconsumed cursor', async () => {
    const sent: SummaryInput[] = [];
    const provider = recordingProvider({
      contextWindowTokens: 10_000,
      serialize: (input) => {
        const inherited = input.providerConversation.messages.find((message) => message.content.includes('[kind=inherited_history]'))?.content ?? '';
        const sourceBytes = sourceByteCount(input);
        return serialization(input, inherited.includes('X'.repeat(100)) && sourceBytes > 0 ? 10_000 : sourceBytes > 1 ? 10_000 : 1);
      },
      completeTurn: async (input) => {
        sent.push(input);
        return { result: { kind: 'message' as const, content: input.systemPrompt.includes('6000 UTF-8 bytes') ? 'short' : 'X'.repeat(100) }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion;
      },
    });
    const rows = [activation(), text('source', 'ab')];
    const accumulator = createSequentialRefineAccumulator({ conversation: validateConversation(SESSION, rows), inheritedHistory: null, preparedBlocks: [], summarizerProvider: provider, budget: BUDGET, signal: new AbortController().signal });

    await expect(accumulator.materializeThrough(rows.length)).resolves.toBe('X'.repeat(100));
    expect(accumulator.correctionCount).toBe(1);
    expect(sent.map(onlySourceRange)).toEqual(['0:1', '0:1', '1:2']);
    expectCorrection(sent[0]!, sent[1]!, 'Next source chunk did not fit with the summary.');
    expect(sent[1]!.systemPrompt).not.toContain('X'.repeat(100));
    expect(sent[2]!.systemPrompt).toBe(SUMMARY_REFINE_INSTRUCTION);
    expect(parseSummaryMessages(sent[2]!)).toContainEqual({ label: '[kind=inherited_history]', body: 'short' });
  });

  it('counts fifteen normal folds plus one incomplete fold and blocks its correction before a seventeenth send', async () => {
    let calls = 0;
    const completeTurn = jest.fn(async () => ({ result: { kind: 'message' as const, content: ++calls === 16 ? ' ' : `summary-${calls}` }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion));
    const provider = recordingProvider({ contextWindowTokens: 10_000, serialize: (input) => serialization(input, sourceByteCount(input) > 1 ? 10_000 : 1), completeTurn });
    const rows = [activation(), text('source', 'abcdefghijklmnop')];
    const accumulator = createSequentialRefineAccumulator({ conversation: validateConversation(SESSION, rows), inheritedHistory: null, preparedBlocks: [], summarizerProvider: provider, budget: BUDGET, signal: new AbortController().signal });
    const failure = await accumulator.materializeThrough(rows.length).catch((error: unknown) => error);
    expect(failure).toMatchObject({ reason: 'fold_limit', invocationCount: 16, invocationLimit: 16 });
    expect(accumulator.correctionCount).toBe(1);
    expect(completeTurn).toHaveBeenCalledTimes(16);
  });

  it('consumes the one correction but sends nothing when its fresh stronger request is not admitted', async () => {
    const completeTurn = jest.fn(async () => ({ result: { kind: 'message' as const, content: ' ' }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion));
    const provider = recordingProvider({
      contextWindowTokens: 10_000,
      serialize: (input) => serialization(input, input.systemPrompt.includes('6000 UTF-8 bytes') ? 10_000 : 1),
      completeTurn,
    });
    const rows = [activation(), text('source', 'a')];
    const accumulator = createSequentialRefineAccumulator({ conversation: validateConversation(SESSION, rows), inheritedHistory: null, preparedBlocks: [], summarizerProvider: provider, budget: BUDGET, signal: new AbortController().signal });
    const failure = await accumulator.materializeThrough(rows.length).catch((error: unknown) => error);
    expect(failure).toMatchObject({ reason: 'request_context_capacity', invocationCount: 1 });
    expect(accumulator.correctionCount).toBe(1);
    expect(completeTurn).toHaveBeenCalledTimes(1);
  });

  it('reports request context capacity only after the concrete next code point fails and sends nothing', async () => {
    const completeTurn = jest.fn(async () => ({ result: { kind: 'message' as const, content: 'unexpected' }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion));
    const provider = recordingProvider({ contextWindowTokens: 10_000, serialize: (input) => serialization(input, 10_000), completeTurn });
    const rows = [activation(), text('source', '🙂rest')];
    const accumulator = createSequentialRefineAccumulator({ conversation: validateConversation(SESSION, rows), inheritedHistory: null, preparedBlocks: [], summarizerProvider: provider, budget: BUDGET, signal: new AbortController().signal });
    const failure = await accumulator.materializeThrough(rows.length).catch((error: unknown) => error);
    expect(failure).toMatchObject({ reason: 'request_context_capacity', invocationCount: 0, invocationLimit: MAX_REFINE_INVOCATIONS });
    expect(completeTurn).not.toHaveBeenCalled();
  });

  it('rejects an already-aborted advance before a would-be minimum-range capacity failure or any effect', async () => {
    const reason = new Error('cancel before materialization');
    const controller = new AbortController();
    controller.abort(reason);
    const serializeSummaryRequest = jest.fn((input: SummaryInput) => serialization(input, 10_000));
    const completeTurn = jest.fn(async () => ({ result: { kind: 'message' as const, content: 'unexpected' }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion));
    const projectProviderExchange = jest.fn();
    const foldStarted = jest.fn();
    const foldCompleted = jest.fn();
    const rows = [activation(), text('source', 'valid nonempty source')];
    const accumulator = createAccumulatorWithoutProgress({
      conversation: validateConversation(SESSION, rows),
      inheritedHistory: null,
      preparedBlocks: [],
      summarizerProvider: { materializeImage: async () => { throw new Error('Unexpected image.'); }, candidate: CANDIDATE, contextWindowTokens: 10_000, maxOutputTokens: 10_000, serializeSummaryRequest, completeTurn, projectProviderExchange },
      budget: BUDGET,
      signal: controller.signal,
      progress: { foldStarted, foldCompleted, foldFailed: jest.fn() },
    });

    await expect(accumulator.materializeThrough(rows.length)).rejects.toBe(reason);
    expect(serializeSummaryRequest).not.toHaveBeenCalled();
    expect(completeTurn).not.toHaveBeenCalled();
    expect(projectProviderExchange).not.toHaveBeenCalled();
    expect(foldStarted).not.toHaveBeenCalled();
    expect(foldCompleted).not.toHaveBeenCalled();
    expect(accumulator.materializedThrough).toBe(0);
    expect(accumulator.invocationCount).toBe(0);
  });

  it.each(['whole', 'fine'] as const)(
    'propagates exact synchronous cancellation during a %s probe without another probe, send, or cutoff commit',
    async (phase) => {
      const controller = new AbortController();
      const reason = new Error(`cancel during ${phase}`);
      const serialize = jest.fn((input: SummaryInput) => {
        if (phase === 'whole' || sourceByteCount(input) === 2) controller.abort(reason);
        return serialization(input, sourceByteCount(input) > 3 ? 10_000 : 1);
      });
      const completeTurn = jest.fn<SummarizerProviderPort['completeTurn']>();
      const rows = [activation(), text('source', 'abcdefghij')];
      const accumulator = createSequentialRefineAccumulator({
        conversation: validateConversation(SESSION, rows),
        inheritedHistory: null,
        preparedBlocks: [],
        summarizerProvider: recordingProvider({
          contextWindowTokens: 10_000,
          serialize,
          completeTurn,
        }),
        budget: BUDGET,
        signal: controller.signal,
      });
      await expect(accumulator.materializeThrough(rows.length)).rejects.toBe(reason);
      expect(serialize).toHaveBeenCalledTimes(phase === 'whole' ? 1 : 3);
      expect(completeTurn).not.toHaveBeenCalled();
      expect(accumulator.materializedThrough).toBe(0);
      expect(accumulator.invocationCount).toBe(0);
    },
  );

  it('does not resume packing after the first completed fold callback aborts', async () => {
    const reason = new Error('cancel from fold completion');
    const controller = new AbortController();
    let capacityFailureEnabled = false;
    const serializeSummaryRequest = jest.fn((input: SummaryInput) => serialization(
      input,
      capacityFailureEnabled || sourceByteCount(input) > 1 ? 10_000 : 1,
    ));
    const completeTurn = jest.fn(async (input: SummaryInput) => ({ result: { kind: 'message' as const, content: 'first summary' }, chatFinishControl: 'absent', provider_exchanges: [{ ...summaryAttempt(input.inputId), status: 'ok' }] } satisfies ProviderTurnCompletion));
    const projectProviderExchange = jest.fn();
    const foldStarted = jest.fn();
    let serializationCountAtAbort = -1;
    const foldCompleted = jest.fn(() => {
      capacityFailureEnabled = true;
      serializationCountAtAbort = serializeSummaryRequest.mock.calls.length;
      controller.abort(reason);
    });
    const rows = [activation(), text('source', 'ab')];
    const accumulator = createAccumulatorWithoutProgress({
      conversation: validateConversation(SESSION, rows),
      inheritedHistory: null,
      preparedBlocks: [],
      summarizerProvider: { materializeImage: async () => { throw new Error('Unexpected image.'); }, candidate: CANDIDATE, contextWindowTokens: 10_000, maxOutputTokens: 10_000, serializeSummaryRequest, completeTurn, projectProviderExchange },
      budget: BUDGET,
      signal: controller.signal,
      progress: { foldStarted, foldCompleted, foldFailed: jest.fn() },
    });

    await expect(accumulator.materializeThrough(rows.length)).rejects.toBe(reason);
    expect(foldStarted).toHaveBeenCalledTimes(1);
    expect(foldCompleted).toHaveBeenCalledTimes(1);
    expect(completeTurn).toHaveBeenCalledTimes(1);
    expect(projectProviderExchange).toHaveBeenCalledTimes(1);
    expect(serializationCountAtAbort).toBeGreaterThan(0);
    expect(serializeSummaryRequest).toHaveBeenCalledTimes(serializationCountAtAbort);
    expect(accumulator.materializedThrough).toBe(0);
    expect(accumulator.invocationCount).toBe(1);
  });

  it('uses the existing post-await summarizer fence when a cancelled pending provider settles successfully', async () => {
    const reason = new Error('cancel while provider is pending');
    const controller = new AbortController();
    const serializeSummaryRequest = jest.fn((input: SummaryInput) => serialization(input, sourceByteCount(input) > 1 ? 10_000 : 1));
    let settleProvider!: () => void;
    const completeTurn = jest.fn((input: SummaryInput) => new Promise<Awaited<ReturnType<SummarizerProviderPort['completeTurn']>>>((resolve) => {
      settleProvider = () => resolve({ result: { kind: 'message' as const, content: 'settled summary' }, chatFinishControl: 'absent', provider_exchanges: [{ ...summaryAttempt(input.inputId), status: 'ok' }] } satisfies ProviderTurnCompletion);
    }));
    const projectProviderExchange = jest.fn();
    const foldStarted = jest.fn();
    const foldCompleted = jest.fn();
    const rows = [activation(), text('source', 'ab')];
    const accumulator = createAccumulatorWithoutProgress({
      conversation: validateConversation(SESSION, rows),
      inheritedHistory: null,
      preparedBlocks: [],
      summarizerProvider: { materializeImage: async () => { throw new Error('Unexpected image.'); }, candidate: CANDIDATE, contextWindowTokens: 10_000, maxOutputTokens: 10_000, serializeSummaryRequest, completeTurn, projectProviderExchange },
      budget: BUDGET,
      signal: controller.signal,
      progress: { foldStarted, foldCompleted, foldFailed: jest.fn() },
    });

    const pending = accumulator.materializeThrough(rows.length);
    expect(completeTurn).toHaveBeenCalledTimes(1);
    const serializationCountAtAbort = serializeSummaryRequest.mock.calls.length;
    controller.abort(reason);
    settleProvider();

    await expect(pending).rejects.toBe(reason);
    expect(foldStarted).toHaveBeenCalledTimes(1);
    expect(foldCompleted).not.toHaveBeenCalled();
    expect(completeTurn).toHaveBeenCalledTimes(1);
    expect(projectProviderExchange).toHaveBeenCalledTimes(1);
    expect(serializeSummaryRequest).toHaveBeenCalledTimes(serializationCountAtAbort);
    expect(accumulator.materializedThrough).toBe(0);
    expect(accumulator.invocationCount).toBe(1);
  });

  it('advances structural-only coverage with zero count without retaining the coverage sentinel', async () => {
    const completedInputs: SummaryInput[] = [];
    const completeTurn = jest.fn(async (input: SummaryInput) => {
      completedInputs.push(input);
      return { result: { kind: 'message' as const, content: 'genuine summary' }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion;
    });
    const provider = recordingProvider({ contextWindowTokens: 10_000, completeTurn });
    const rows = [activation(), text('source', 'later source')];
    const accumulator = createSequentialRefineAccumulator({ conversation: validateConversation(SESSION, rows), inheritedHistory: null, preparedBlocks: [], summarizerProvider: provider, budget: BUDGET, signal: new AbortController().signal });
    await expect(accumulator.materializeThrough(1)).resolves.toBe(EMPTY_COVERAGE_SUMMARY);
    expect(accumulator.materializedThrough).toBe(1);
    expect(accumulator.invocationCount).toBe(0);
    expect(completeTurn).not.toHaveBeenCalled();
    await expect(accumulator.materializeThrough(2)).resolves.toBe('genuine summary');
    expect(accumulator.materializedThrough).toBe(2);
    expect(accumulator.invocationCount).toBe(1);
    expect(completeTurn).toHaveBeenCalledTimes(1);
    const completedInput = completedInputs[0];
    if (!completedInput) throw new Error('Expected one completed summary input.');
    expect(completedInput.providerConversation.messages.some((message) => message.content.includes(EMPTY_COVERAGE_SUMMARY))).toBe(false);
  });
});

function recordingProvider(args: {
  contextWindowTokens: number;
  serialize?: SummarizerProviderPort['serializeSummaryRequest'];
  complete?: (input: Parameters<SummarizerProviderPort['completeTurn']>[0]) => Promise<string>;
  completeTurn?: SummarizerProviderPort['completeTurn'];
}): SummarizerProviderPort {
  return {
    candidate: CANDIDATE,
    contextWindowTokens: args.contextWindowTokens,
    maxOutputTokens: 10_000,
    materializeImage: async () => { throw new Error('Unexpected image materialization.'); },
    serializeSummaryRequest: args.serialize ?? ((input) => serialization(input, Buffer.byteLength(JSON.stringify(input.providerConversation.messages), 'utf8') / 4)),
    completeTurn: args.completeTurn ?? (async (input) => ({ result: { kind: 'message' as const, content: await args.complete!(input) }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion)),
    projectProviderExchange: jest.fn(),
  };
}

function realSerialization(
  input: Pick<SummaryInput, 'systemPrompt' | 'providerConversation' | 'inputId'>,
  protocol: 'openai-chat-completions' | 'openai-responses' | 'openai-codex-backend',
): SummaryRequestSerialization {
  const capabilities = {
    transportProtocol: protocol,
    imageInput: protocol !== 'openai-chat-completions',
    toolsMode: 'native' as const,
    exclusiveToolChoiceSupport: 'native' as const,
    contextWindowTokens: 1_000_000,
    maxOutputTokens: 10_000,
    quirks: [],
  };
  const plan = buildCandidateRequest({
    candidate: CANDIDATE,
    capabilities,
    adapter: selectLlmProtocolAdapter(protocol),
    systemPrompt: input.systemPrompt,
    providerConversation: input.providerConversation,
    options: {
      providerSessionId: 'fixed-summary-session',
      inputId: input.inputId,
      temperature: 0,
      max_tokens: 2_000,
      tools: [],
      tool_choice: 'auto',
      contract_id: 'internal-compaction-summary.v1',
      contractName: 'internal-compaction-summary',
      terminalToolOffered: [],
    },
  });
  return {
    imageCount: plan.request.imageCount,
    serializedRequest: plan.request.serializedBody,
    requestSha256: plan.request.requestHash,
    estimatedInputTokens: plan.request.estimatedWireInputTokens,
  };
}

function serialization(input: Parameters<SummarizerProviderPort['serializeSummaryRequest']>[0], estimatedInputTokens: number): SummaryRequestSerialization {
  const serializedRequest = JSON.stringify({ systemPrompt: input.systemPrompt, messages: input.providerConversation.messages });
  return { imageCount: 0, serializedRequest, requestSha256: createHash('sha256').update(serializedRequest).digest('hex'), estimatedInputTokens };
}

function sourceByteCount(input: Parameters<SummarizerProviderPort['serializeSummaryRequest']>[0]): number {
  return input.providerConversation.messages.reduce((total, item) => total + (item.content.includes('[kind=new_source ') ? Buffer.byteLength(item.content.split('\n').slice(1).join('\n'), 'utf8') : 0), 0);
}

function sourceRanges(input: SummaryInput): ParsedSourceRange[] {
  return messageRanges(input.providerConversation.messages);
}

function messageRanges(messages: readonly { role: string; content: string }[]): ParsedSourceRange[] {
  return messages.flatMap((message) => {
    const wrapper = /^\[order \d+\/\d+\] ([^\n]+)\n([\s\S]*)$/u.exec(message.content);
    if (!wrapper?.[1].startsWith('[kind=new_source ')) return [];
    const label = /^\[kind=new_source source=(\S+) source_kind=(\S+) range=(\d+):(\d+) total_bytes=(\d+) omitted_source_bytes=0\]$/u.exec(wrapper[1]);
    if (!label) throw new Error(`Invalid new-source label: ${wrapper[1]}`);
    if (message.role !== 'system' && message.role !== 'user' && message.role !== 'assistant') throw new Error(`Invalid new-source role: ${message.role}`);
    return [{
      source: label[1]!,
      sourceKind: label[2]!,
      start: Number(label[3]),
      end: Number(label[4]),
      totalBytes: Number(label[5]),
      role: message.role,
      content: wrapper[2]!,
    }];
  });
}

function onlySourceRange(input: SummaryInput): string {
  const ranges = sourceRanges(input);
  if (ranges.length !== 1) throw new Error(`Expected one source range, received ${ranges.length}.`);
  return `${ranges[0]!.start}:${ranges[0]!.end}`;
}

function activation(inputId = '11111111-1111-4111-8111-111111111111'): AgentMessage {
  const timestamp = '2026-09-08T00:00:00.000Z';
  return agentMessageSchema.parse({ id: 'activation', session_id: SESSION, role: 'system', kind: 'activity', context_policy: ACTIVITY_ROW_POLICY, content: JSON.stringify({ event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' }, agent_name: 'planner', card_id: 'project', input_id: inputId, timestamp }), round_id: `r-pre-${'0'.repeat(32)}`, message_index: 0, block_index: 0, timestamp });
}

function text(id: string, content: string): AgentMessage {
  return agentMessageSchema.parse({ id, session_id: SESSION, role: 'user', kind: 'text', context_policy: TEXT_ROW_POLICY, content, round_id: `r-user-${'1'.repeat(32)}`, message_index: 1, block_index: 0, timestamp: '2026-09-08T00:00:01.000Z' });
}

function marked(row: AgentMessage, show_once: { start: number; end: number }[]): AgentMessage {
  return agentMessageSchema.parse({ ...row, context_policy: { ...row.context_policy, show_once } });
}

function protectedText(id: string, content: string, compactionKey?: string): AgentMessage {
  return agentMessageSchema.parse({ id, session_id: SESSION, role: 'user', kind: 'text', context_policy: { ...TEXT_ROW_POLICY, compactable: false, ...(compactionKey === undefined ? {} : { compaction_key: compactionKey }) }, content, round_id: `r-user-${'1'.repeat(32)}`, message_index: 1, block_index: 0, timestamp: '2026-09-08T00:00:01.000Z' });
}

function settledToolRows(callId: string, firstMessageIndex: number, argumentsJson: string, resultContent: string, tool = 'empty_tool', policies = toolRowPolicies({ content: resultContent }), sourceInputId = '11111111-1111-4111-8111-111111111111'): AgentMessage[] {
  const roundId = `r-user-${'1'.repeat(32)}`;
  return [
    agentMessageSchema.parse({
      id: `${sourceInputId}:tool-call:${callId}`,
      session_id: SESSION,
      role: 'assistant',
      kind: 'tool_call',
      tool,
      tool_call_id: callId,
      context_policy: policies.call,
      content: JSON.stringify({ role: 'assistant', tool_calls: [{ id: callId, type: 'function', function: { name: tool, arguments: argumentsJson } }] }),
      round_id: roundId,
      message_index: firstMessageIndex,
      block_index: 0,
      timestamp: '2026-09-08T00:00:02.000Z',
    }),
    agentMessageSchema.parse({
      id: `${sourceInputId}:tool-result:${callId}`,
      session_id: SESSION,
      role: 'tool',
      kind: 'tool_result',
      tool,
      tool_call_id: callId,
      context_policy: policies.result,
      content: resultContent,
      round_id: roundId,
      message_index: firstMessageIndex + 1,
      block_index: 0,
      timestamp: '2026-09-08T00:00:03.000Z',
    }),
  ];
}
