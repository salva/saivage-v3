import { afterEach, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  appendConversationBatch,
  initializeConversation,
  inspectConversationSegment,
  publishCompactedConversationSegment,
  readConversation,
  readCurrentConversationSegment,
  readHistoricalConversationSegment,
  restartConversation,
} from '../../src/persistence/conversation-file.js';
import { versionFilename } from '../../src/persistence/canonical-conversation-artifacts.js';
import {
  cardConversationsRoot,
  cardConversationVersionFile,
} from '../../src/persistence/layout.js';
import { appendActivationMarker } from '../../src/runtime/actors/conversation-session.js';
import { responsesTurn } from '../helpers/responses-producer-fixture.js';

const sessionId = 'agent:planner:project';
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture(card: 'project' | 'card-a' = 'project') {
  const sessionId = `agent:planner:${card}` as const;
  const projectRoot = mkdtempSync(join(tmpdir(), 'conversation-turn-'));
  roots.push(projectRoot);
  mkdirSync(cardConversationsRoot(projectRoot, card), { recursive: true });
  initializeConversation(projectRoot, sessionId);
  const files = { projectRoot };
  const inputId = randomUUID();
  const marker = appendActivationMarker(files, sessionId, {
    event: 'activation_open',
    agent_name: 'planner',
    card_id: card,
    input_id: inputId,
    instructions: { kind: 'unavailable', reason: 'not_recorded' },
  });
  const segment = readCurrentConversationSegment(projectRoot, sessionId)!;
  const path = cardConversationVersionFile(
    projectRoot,
    card,
    'planner',
    segment.entry.filename,
  );
  return { files, projectRoot, path, inputId, marker, index: segment.index };
}

it('refuses restart until all outstanding slots settle, truncating only an unterminated suffix', () => {
  const { files, projectRoot, path, inputId } = fixture('card-a');
  const child = 'agent:planner:card-a';
  const { privateRow, calls, results } = responsesTurn(child, inputId, 3);
  appendConversationBatch(files, [privateRow, ...calls]);
  for (const result of results) {
    const bytes = readFileSync(path, 'utf8');
    writeFileSync(path, bytes + 'torn');
    expect(restartConversation(files, child)).toEqual({kind:'outstanding_calls'});
    expect(readFileSync(path, 'utf8')).toBe(bytes);
    appendConversationBatch(files, [result]);
  }
  expect(restartConversation(files, child)).toMatchObject({kind:'restarted'});
  expect(readConversation(projectRoot, child)).toMatchObject({sourceRows:[], calls:[], rounds:[], outstandingCalls:[]});
  expect(readHistoricalConversationSegment(projectRoot, child, 1).rows.slice(1)).toEqual([privateRow, ...calls, ...results]);
});

it.each([1, 2])(
  'rejects a declaration split after row %i in current, historical and repair reads before torn truncation',
  (split) => {
    const { files, projectRoot, path, inputId, index } = fixture();
    const { privateRow, calls, results } = responsesTurn(sessionId, inputId, 3);
    const rows = [privateRow, ...calls, ...results];
    const before = readFileSync(path, 'utf8');
    expect(() => appendConversationBatch(files, rows.slice(0, split))).toThrow();
    expect(readFileSync(path, 'utf8')).toBe(before);
    const corrupt =
      before +
      [rows.slice(0, split), rows.slice(split)]
        .map(
          (part) =>
            JSON.stringify({ version: 17, type: 'conversation-segment', rows: part }) + '\n',
        )
        .join('') +
      '{torn';
    writeFileSync(path, corrupt);
    expect(() => inspectConversationSegment(projectRoot, sessionId, index)).toThrow(/split/);
    expect(() => readHistoricalConversationSegment(projectRoot, sessionId, 1)).toThrow();
    expect(() => readConversation(projectRoot, sessionId)).toThrow(/split/);
    expect(readFileSync(path, 'utf8')).toBe(corrupt);
  },
);

it('preserves minute-precision rows across an ordered private batch without rewriting its envelope', () => {
  const { files, projectRoot, path, inputId } = fixture();
  const { privateRow, calls, results } = responsesTurn(sessionId, inputId, 2);
  const rows = [privateRow, ...calls, ...results].map(row => ({ ...row, timestamp: '2024-02-29T23:59Z' }));
  appendConversationBatch(files, rows);
  const bytes = readFileSync(path);
  expect(readCurrentConversationSegment(projectRoot, sessionId)!.rows.slice(-rows.length)).toEqual(rows);
  expect(readFileSync(path)).toEqual(bytes);
});

it('permits only next results until closure, then a different turn even on the same line', () => {
  const { files, projectRoot, path, inputId, marker } = fixture();
  const { privateRow, calls, results } = responsesTurn(sessionId, inputId, 3);
  const next = responsesTurn(sessionId, randomUUID(), 1);
  appendConversationBatch(files, [privateRow, ...calls]);
  appendConversationBatch(files, results.slice(0, 1));
  const before = readFileSync(path);
  for (const bad of [
    [results[2]!],
    [results[1]!, { ...marker, id: 'later' }],
    [next.privateRow, ...next.calls],
  ])
    expect(() => appendConversationBatch(files, bad)).toThrow();
  expect(readFileSync(path)).toEqual(before);
  appendConversationBatch(files, [
    ...results.slice(1),
    next.privateRow,
    ...next.calls,
    ...next.results,
  ]);
  const current = readConversation(projectRoot, sessionId);
  expect(current.safeSourcePrefixEnds).toEqual([1, 8, 11]);
  expect(current.outstandingCalls).toEqual([]);
  expect(readHistoricalConversationSegment(projectRoot, sessionId, 1).rows).toEqual(
    current.sourceRows,
  );
});

it('publishes the whole private declaration, forbids holes and settles just the remainder in one envelope at actual use', async () => {
  const { settleOutstandingToolSuffix } =
    await import('../../src/runtime/actors/conversation-recovery.js');
  const { appendLlmTurnToolCallBatch, selectInvocationResultPolicy } =
    await import('../../src/runtime/actors/llm-delivery-log.js');
  const { files, projectRoot, path, inputId, marker } = fixture();
  const { privateRow, calls, results } = responsesTurn(sessionId, inputId, 16);
  const input = {
    inputId,
    sessionId,
    terminalToolNames: [],
    compiledToolContracts: [],
  } as unknown as Parameters<typeof appendLlmTurnToolCallBatch>[1];
  const slots = calls.map((row) => ({
    toolCall: JSON.parse(row.content).tool_calls[0],
    resultPolicy: selectInvocationResultPolicy(input, row.tool!),
  }));
  const { producer_account_id, provider, model, output } = JSON.parse(privateRow.content);
  const visible = appendLlmTurnToolCallBatch(files, input, slots, {
    kind: 'openai_responses',
    source_input_id: inputId,
    producer_account_id,
    provider,
    model,
    output,
  });
  const declaration = JSON.parse(readFileSync(path, 'utf8').trimEnd().split('\n')[1]!).rows;
  expect(declaration.slice(1)).toEqual(visible);
  expect(JSON.parse(declaration[0].content).projection_message_ids).toEqual(
    visible.map((row) => row.id),
  );
  appendConversationBatch(files, results.slice(0, 2));
  appendConversationBatch(files, results.slice(2, 4));
  const before = readFileSync(path, 'utf8');
  for (const bad of [results[5]!, { ...marker, id: 'later' }, { ...results[4]!, block_index: 0 }])
    expect(() => appendConversationBatch(files, [bad])).toThrow();
  expect(readFileSync(path, 'utf8')).toBe(before);
  settleOutstandingToolSuffix(files, sessionId);
  expect(readConversation(projectRoot, sessionId).outstandingCalls).toEqual([]);
  const after = readFileSync(path, 'utf8');
  expect(after.startsWith(before)).toBe(true);
  const suffix = JSON.parse(after.slice(before.length)).rows;
  expect(suffix.map((row: { id: string }) => row.id)).toEqual(
    results.slice(4).map((row) => row.id),
  );
  for (const [index, row] of suffix.entries()) {
    expect(row).toMatchObject({
      block_index: index + 4,
      context_policy: {
        settlement_origin: 'execution_failed',
        evidence: { kind: 'none' },
        call_policy_sha256: declaration[index + 5].context_policy.template_sha256,
      },
    });
    expect(JSON.parse(row.content).data).toEqual({ outcome_unknown: true });
  }
  settleOutstandingToolSuffix(files, sessionId);
  expect(readFileSync(path, 'utf8')).toBe(after);
});

it('preserves a partial private turn through two successors and closes it before the interrupted-chain notice', async () => {
  const { files, projectRoot, inputId, marker } = fixture();
  const first = responsesTurn(sessionId, inputId, 2);
  const next = responsesTurn(sessionId, randomUUID(), 3);
  const tail = [next.privateRow, ...next.calls, next.results[0]!];
  appendConversationBatch(files, [first.privateRow, ...first.calls, ...first.results, ...tail]);
  function compact(version: number, cutoffSourceIndex: number) {
    const source = readConversation(projectRoot, sessionId);
    const entryId = randomUUID();
    return publishCompactedConversationSegment(files, sessionId, {
      identity: {
        entryId,
        genesisId: randomUUID(),
        timestamp: marker.timestamp,
        segmentVersion: version,
        filename: versionFilename(version, entryId),
      },
      cutoffSourceIndex,
      cutoffMessageId: source.sourceRows[cutoffSourceIndex]!.id,
      continuation: {
        kind: 'inherited_open_round',
        activation: { marker_id: marker.id, input_id: inputId },
        active_segment_kind: 'initial',
      },
      history: {
        summaryText: 'Summary',
        protectedPrompts: [],
        requiredModelFacts: source.effectiveRequiredModelFacts,
      },
    });
  }
  expect(() => compact(2, 4)).toThrow(/split/);
  compact(2, 0);
  expect(() => compact(3, 9)).toThrow(/split/);
  expect(compact(3, 4).sourceRows).toEqual(tail);
  const { stabilizeAgentSession } =
    await import('../../src/runtime/actors/conversation-recovery.js');
  const stabilize = () =>
    stabilizeAgentSession({
      conversations: files,
      sessionId,
      terminalToolNames: new Set(['emit_result']),
    });
  stabilize();
  const closed = readConversation(projectRoot, sessionId);
  expect(closed.sourceRows.slice(0, tail.length)).toEqual(tail);
  expect(closed.sourceRows.slice(tail.length).map((row) => row.id)).toEqual([
    next.results[1]!.id,
    next.results[2]!.id,
    `${inputId}:model-recovered`,
  ]);
  expect(closed.outstandingCalls).toHaveLength(0);
  stabilize();
  expect(readConversation(projectRoot, sessionId).sourceRows).toEqual(closed.sourceRows);
});
