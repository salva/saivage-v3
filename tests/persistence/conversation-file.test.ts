import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from '@jest/globals';

import { appendConversationBatch, inspectConversationIndex, inspectConversationSegment, restoreConversationIndex, initializeMissingConversation, isConversationCatalogEstablished, readConversation, readConversationCatalog, readCurrentConversationSegment, readHistoricalConversationSegment } from '../../src/persistence/conversation-file.js';
import { consumeGrowingFile } from '../../src/persistence/growing-file.js';
import { cardConversationVersionFile, cardConversationVersionIndexFile, conversationPreviousIndexFile, globalAgentConversationRoot } from '../../src/persistence/layout.js';
import { agentMessageSchema, type AgentMessage } from '../../src/schemas/index.js';
import { initProjectTree, CardService, TEST_WORKFLOWS } from '../helpers/canonical-project.js';
import { randomUUID } from 'node:crypto';
import { restartConversation, publishCompactedConversationSegment } from '../../src/persistence/session-api.js';
import { readWorkGcConversation } from '../../src/persistence/conversation-file.js';
import { versionFilename } from '../../src/persistence/canonical-conversation-artifacts.js';
import { initializeAndValidateCurrentGeneratedState } from '../../src/persistence/current-generated-graph.js';
import { TEXT_ROW_POLICY } from '../helpers/row-policy-fixtures.js';
import { PublicationOutcomeUnknownError } from '../../src/contracts/index.js';
import { toolRowPolicies } from '../helpers/row-policy-fixtures.js';
import { OPERATIONAL_RESULT_POLICY_TEMPLATE } from '../../src/tools/invocation.js';
import { RESPONSES_A, responsesBundle } from '../helpers/responses-producer-fixture.js';
import { foldHistoricalConversationRows } from '../../src/application/read-models/agent-conversation-read-model.js';
import { providerConversationProjection } from '../../src/runtime/actors/conversation-session.js';
import { appendRefineSources, type RefineSourceComponent } from '../../src/runtime/actors/context/composition-projector.js';

const roots: string[] = [];
afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });

describe('versioned conversation persistence', () => {
  const child = 'agent:executor:card-a';
  function childFixture() {
    const projectRoot = root();
    new CardService(projectRoot).create({ parent: 'project', type: 'code', title: 'Child', bootstrap_content: 'brief', created_by: 'analyst' });
    const files = { projectRoot };
    const current = () => readCurrentConversationSegment(projectRoot, child)!;
    const path = (filename: string) => cardConversationVersionFile(projectRoot, 'card-a', 'executor', filename);
    const row = (id: string): AgentMessage => ({ ...text(id), session_id: child });
    return { projectRoot, files, current, path, row };
  }

  it('selects only a fresh child boundary, preserves coordinates through compaction and forgets its empty-tail summary on restart', () => {
    const { projectRoot, files, current, path, row } = childFixture();
    expect(restartConversation(files, child)).toEqual({ kind: 'empty_catalog' });
    for (const invalid of [SESSION, 'agent:analyst:global'] as const)
      expect(() => restartConversation(files, invalid)).toThrow(/child/);
    const instruction = (id: string, key?: string): AgentMessage => ({
      ...row(id), instruction_origin: 'workflow_prompt',
      context_policy: { ...TEXT_ROW_POLICY, compactable: false, ...(key && { compaction_key: key }), show_once: [{ start: 0, end: 1 }] },
    });
    const anonymous = instruction('anonymous'), old = instruction('old', 'rule'), latest = instruction('latest', 'rule');
    appendConversationBatch(files, [anonymous, old, row('stale'), latest]);
    const first = current();
    const index = cardConversationVersionIndexFile(projectRoot, 'card-a', 'executor');
    const oldIndex = statSync(index);
    const selected = restartConversation(files, child);
    const second = current();
    expect(selected).toEqual({ kind: 'restarted', previous_segment_version: 1, previous_segment_id: first.entry.entry_id,
      segment_version: 2, segment_id: second.entry.entry_id });
    expect(statSync(conversationPreviousIndexFile(index)).ino).toBe(oldIndex.ino);
    expect(second.index.created_at).toBe(first.index.created_at);
    expect(second.index.versions[0]).toEqual(first.entry);
    expect(second.conversation).toMatchObject({ segmentVersion: 2, latestRestartVersion: 2,
      effectiveCompactedHistory: null, compactedGenesis: null, calls: [], rounds: [], preamble: [], physicalRows: [], sourceRows: [] });
    expect(second.conversation.inheritedContext!.protectedPrompts).toEqual([
      { source: { segmentVersion: 1, rowIndex: 0 }, message: anonymous },
      { source: { segmentVersion: 1, rowIndex: 3 }, message: latest },
    ]);
    const bytes = readFileSync(path(second.entry.filename), 'utf8');
    expect(bytes).toMatch(/^[^\n]+\n$/);
    expect(JSON.parse(bytes)).toEqual({version: 17, type: 'conversation-segment', rows: [second.genesis]});
    appendFileSync(path(second.entry.filename), 'torn');
    expect(restartConversation(files, child)).toEqual({kind: 'already_restarted'});
    expect(readFileSync(path(second.entry.filename), 'utf8')).toBe(bytes);
    expect(() => appendConversationBatch(files, [latest])).toThrow(/disjoint/);
    const next = instruction('next', 'rule');
    appendConversationBatch(files, [next, row('new')]);
    expect(current().firstEnvelopeRowCount).toBe(0);
    const gc = readWorkGcConversation(projectRoot, child);
    expect(gc.horizon).toBeNull();
    expect([...gc.references]).toEqual(['anonymous', 'latest', 'next', 'new'].map(value => ({kind: 'content', value})));
    const history = {
      summaryText: 'summary to forget',
      requiredModelFacts: second.conversation.effectiveRequiredModelFacts,
      protectedPrompts: [second.conversation.inheritedContext!.protectedPrompts[0]!, { source: { segmentVersion: 2, rowIndex: 0 }, message: next }],
    };
    const published = publishCompactedConversationSegment(files, child, {
      identity: { genesisId: randomUUID(), entryId: randomUUID(), filename: versionFilename(3, randomUUID()), segmentVersion: 3, timestamp: new Date().toISOString() },
      cutoffSourceIndex: 1, cutoffMessageId: 'new', history, continuation: { kind: 'between_rounds' },
    });
    expect(published).toEqual(current().conversation);
    expect(published.latestRestartVersion).toBe(2);
    expect(published.sourceRows).toEqual([]);
    expect(readWorkGcConversation(projectRoot, child).horizon).not.toBeNull();
    expect(restartConversation(files, child)).toMatchObject({kind: 'restarted', segment_version: 4});
    expect(current().conversation.latestRestartVersion).toBe(4);
    expect(current().conversation.inheritedContext!.protectedPrompts).toEqual(history.protectedPrompts);
    expect(JSON.stringify(current().genesis)).not.toContain(history.summaryText);
    expect([1, 2, 3, 4].map(v => readHistoricalConversationSegment(projectRoot, child, v).conversation.latestRestartVersion)).toEqual([null, 2, 2, 4]);
    const historical = path(second.entry.filename);
    const lines = readFileSync(historical, 'utf8').trimEnd().split('\n');
    const obsolete = JSON.parse(lines[0]!);
    obsolete.rows[0].format_version = 16;
    writeFileSync(historical, [JSON.stringify(obsolete), ...lines.slice(1), ''].join('\n'));
    expect(() => readHistoricalConversationSegment(projectRoot, child, 2)).toThrow();
    expect(() => inspectConversationSegment(projectRoot, child, current().index, 2)).toThrow();
    unlinkSync(path(first.entry.filename));
    unlinkSync(path(current().index.versions[2]!.filename));
    initializeAndValidateCurrentGeneratedState(projectRoot, TEST_WORKFLOWS);
    expect(() => readHistoricalConversationSegment(projectRoot, child, 3)).toThrow();
    appendConversationBatch(files, [row('fresh')]);
    expect(restartConversation(files, child)).toMatchObject({kind: 'restarted', segment_version: 5});
  });

  it('refuses corrupt restart bodies and catalog associations without salvaging complete rows or truncating a following suffix', () => {
    const { projectRoot, files, current, path, row } = childFixture();
    appendConversationBatch(files, [row('old')]);
    restartConversation(files, child);
    const selected = current();
    const file = path(selected.entry.filename);
    const index = cardConversationVersionIndexFile(projectRoot, 'card-a', 'executor');
    for (const session_id of [SESSION, 'agent:analyst:global'] as const) {
      const bad = { ...selected.index, session_id };
      expect(() => inspectConversationIndex(projectRoot, session_id, Buffer.from(JSON.stringify(bad) + '\n'))).toThrow(/malformed/);
    }
    for (const mutation of [{source_version: 2}, {source_filename: selected.entry.filename}, {kind: 'ordinary'}, {covered_through_message_id: 'old'}]) {
      const bad = structuredClone(selected.index);
      Object.assign(bad.versions[1]!.genesis, mutation);
      expect(() => inspectConversationIndex(projectRoot, child, Buffer.from(JSON.stringify(bad) + '\n'))).toThrow();
    }
    const envelope = JSON.parse(readFileSync(file, 'utf8'));
    const [g] = envelope.rows;
    const badRows = [
      [{...g, format_version: 16}], [{...g, entry_id: randomUUID()}], [{...g, session_id: SESSION}],
      [{...g, source: {...g.source, filename: selected.entry.filename}}], [{...g, continuation: {kind:'between_rounds'}}],
      [{...g, retained: {...g.retained, summaryText:'old'}}], [g, g], [g, row('transferred')],
      [{...g, retained: {...g.retained, requiredModelFacts: {...g.retained.requiredModelFacts, latestRecovery: { sourceMessageId:'bad', activationInputId:randomUUID() }}}}],
    ];
    for (const bad of [{...envelope, version:16}, ...badRows.map(rows => ({...envelope, rows}))]) {
      const bytes = JSON.stringify(bad) + '\ntorn';
      writeFileSync(file, bytes);
      expect(() => restartConversation(files, child)).toThrow();
      expect(() => readHistoricalConversationSegment(projectRoot, child, 2)).toThrow();
      expect(() => inspectConversationSegment(projectRoot, child, selected.index)).toThrow();
      expect(readFileSync(file, 'utf8')).toBe(bytes);
    }
    writeFileSync(file, (JSON.stringify(envelope) + '\n').repeat(2));
    expect(() => current()).toThrow(/non-initial/);
    unlinkSync(file);
    expect(() => restartConversation(files, child)).toThrow(/ENOENT/);
    unlinkSync(index);
    expect(() => restartConversation(files, child)).toThrow(/ENOENT/);
  });
  it('opens fixed unmarked format-17 selections without rewriting, canonicalizing or adding declarations', () => {
    const projectRoot = root();
    const indexPath = cardConversationVersionIndexFile(projectRoot, 'project', 'planner');
    const timestamp = '2026-09-11T00:00Z';
    const empty = {
      format_version: 17, kind: 'conversation-version-index', session_id: SESSION, created_at: timestamp,
      versions: [], current_version: null, current_filename: null,
    };
    const emptyBytes = JSON.stringify(empty) + '\n';
    writeFileSync(indexPath, emptyBytes);
    expect(readCurrentConversationSegment(projectRoot, SESSION)).toBeNull();
    expect(readFileSync(indexPath, 'utf8')).toBe(emptyBytes);

    const entry_id = '00000000-0000-4000-8000-000000000001';
    const filename = '1-00000000-0000-4000-8000-000000000002.jsonl';
    const entry = { entry_id, filename, version: 1, created_at: timestamp, genesis: { kind: 'ordinary' } };
    const indexBytes = JSON.stringify({ ...empty, versions: [entry], current_version: 1, current_filename: filename }) + '\n';
    const genesis = {
      format_version: 17, kind: 'ordinary_segment_genesis', id: '00000000-0000-4000-8000-000000000003',
      session_id: SESSION, segment_version: 1, entry_id, timestamp,
    };
    const base = { session_id: SESSION, timestamp, round_id: `r-assistant-${'0'.repeat(32)}`, message_index: 1, block_index: 0 };
    const prompt = {
      ...base, id: 'literal', role: 'user', kind: 'text', content: '{{show_once}}',
      context_policy: { kind: 'content', storage: 'durable', replacement: { kind: 'retain' }, audience: 'primary_and_summarizer', evidence: { kind: 'none' }, compactable: false },
    };
    const source = '00000000-0000-4000-8000-000000000004';
    const tool = { ...base, tool: 'fixture_tool', tool_call_id: 'a' };
    const template_bytes = '{"evidenceMode":"observational_query","replacement":{"kind":"retain"},"settledAudience":"summarizer_only","storage":"durable"}';
    const template_sha256 = '92a7c30b9b1b63baf8e9fbdfe0a83d035b0c4cc66f8d422d9d44068b7ced2bb7';
    const call = {
      ...tool, id: `${source}:tool-call:a`, role: 'assistant', kind: 'tool_call',
      content: '{"role":"assistant","tool_calls":[{"id":"a","type":"function","function":{"name":"fixture_tool","arguments":"{}"}}]}',
      context_policy: { kind: 'tool_call', batch_size: 1, template: JSON.parse(template_bytes), template_bytes, template_sha256 },
    };
    const result = {
      ...tool, id: `${source}:tool-result:a`, role: 'tool', kind: 'tool_result',
      content: '{ "success":true, "data":{"show_once":null,"guidance":"{{show_once}}"} }',
      context_policy: {
        kind: 'tool_result', settlement_origin: 'executed', call_policy_sha256: template_sha256,
        result_content_sha256: '350390fb9570061bebebeaab02529f27138767cea191aeb6b32e76570d82401a',
        evidence: { kind: 'observational_query', observedSha256: 'b69a05fb9d1966826acda87d1463c9965699001aa9e6ff1b3441fa187d137ed4' },
      },
    };
    const rows = [prompt, call, result];
    const bytes = JSON.stringify({ version: 17, type: 'conversation-segment', rows: [genesis, ...rows] }) + '\n';
    const path = cardConversationVersionFile(projectRoot, 'project', 'planner', filename);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
    writeFileSync(indexPath, indexBytes);
    for (const segment of [readCurrentConversationSegment(projectRoot, SESSION)!, readHistoricalConversationSegment(projectRoot, SESSION, 1)]) {
      expect(segment.rows).toStrictEqual(rows);
      expect(segment.conversation.physicalRows).toStrictEqual(rows);
    }
    expect(readFileSync(indexPath, 'utf8')).toBe(indexBytes);
    expect(readFileSync(path, 'utf8')).toBe(bytes);
    expect(existsSync(conversationPreviousIndexFile(indexPath))).toBe(false);

    const second = {
      entry_id: '00000000-0000-4000-8000-000000000005',
      filename: '2-00000000-0000-4000-8000-000000000006.jsonl', version: 2, created_at: timestamp,
      genesis: { kind: 'compacted', source_version: 1, source_filename: filename, covered_through_message_id: prompt.id },
    };
    const compacted = {
      ...genesis, kind: 'compacted_segment_genesis', segment_version: 2, entry_id: second.entry_id,
      id: '00000000-0000-4000-8000-000000000007',
      source: { version: 1, filename, covered_through_message_id: prompt.id },
      continuation: { kind: 'between_rounds' },
      compaction: {
        summaryText: 'Covered prefix.',
        requiredModelFacts: { latestRecordObservations: [], latestRecovery: null, latestContentPolicyRefusal: null },
        protectedPrompts: [{ source: { segmentVersion: 1, rowIndex: 0 }, message: prompt }],
      },
    };
    const nextPath = cardConversationVersionFile(projectRoot, 'project', 'planner', second.filename);
    const nextBytes = JSON.stringify({ version: 17, type: 'conversation-segment', rows: [compacted, call, result] }) + '\n';
    const nextIndex = JSON.stringify({ ...empty, versions: [entry, second], current_version: 2, current_filename: second.filename }) + '\n';
    writeFileSync(nextPath, nextBytes);
    writeFileSync(indexPath, nextIndex);
    for (const segment of [readCurrentConversationSegment(projectRoot, SESSION)!, readHistoricalConversationSegment(projectRoot, SESSION, 2)]) {
      expect(segment.genesis).toStrictEqual(compacted);
      expect(segment.rows).toStrictEqual([call, result]);
      expect(providerConversationProjection(segment.conversation, []).messages.slice(-3).map(item => item.content))
        .toEqual([prompt.content, call.content, result.content]);
      const components: RefineSourceComponent[] = [];
      appendRefineSources(SESSION, segment.rows, components);
      expect(components.map(item => item.content)).toEqual(['{}', result.content]);
      expect(components.every(item => !item.marks)).toBe(true);
    }
    expect(readFileSync(indexPath, 'utf8')).toBe(nextIndex);
    expect(readFileSync(nextPath, 'utf8')).toBe(nextBytes);
    expect(readFileSync(path, 'utf8')).toBe(bytes);
  });

  it('rejects invalid decoded guidance before append and on complete retained rows without truncation', () => {
    const projectRoot = root();
    const content = JSON.stringify({ guidance: '😀é\n"\\', success: true });
    const bundle = responsesBundle(SESSION, '00000000-0000-4000-8000-000000000001', RESPONSES_A, content);
    const result = bundle[2]!;
    if (result.context_policy.kind !== 'tool_result') throw new Error('Expected tool result');
    const policy = result.context_policy;
    appendConversationBatch({ projectRoot }, bundle.slice(0, 2));
    const segment = readCurrentConversationSegment(projectRoot, SESSION)!;
    const path = cardConversationVersionFile(projectRoot, 'project', 'planner', segment.entry.filename);
    const before = readFileSync(path, 'utf8');
    for (const show_once of [[{ start: 0, end: 1 }], [{ start: 2, end: 7 }]]) {
      const bad = { ...result, context_policy: { ...policy, show_once } };
      expect(() => appendConversationBatch({ projectRoot }, [bad])).toThrow(/show_once/);
      expect(readFileSync(path, 'utf8')).toBe(before);
      const complete = before + JSON.stringify({ version: 17, type: 'conversation-segment', rows: [bad] }) + '\n';
      for (const suffix of ['', '{"torn']) {
        writeFileSync(path, complete + suffix);
        expect(() => readCurrentConversationSegment(projectRoot, SESSION)).toThrow();
        expect(() => readHistoricalConversationSegment(projectRoot, SESSION, 1)).toThrow();
        expect(readFileSync(path, 'utf8')).toBe(complete + suffix);
      }
      writeFileSync(path, before);
    }
    const invalid = '{"guidance":"","success":true}';
    expect(() => appendConversationBatch({ projectRoot }, [{ ...result, content: invalid, context_policy: toolRowPolicies({ content: invalid }).result }])).toThrow(/guidance/);
    expect(readFileSync(path, 'utf8')).toBe(before);
    const good = { ...result, context_policy: { ...policy, show_once: [{ start: 0, end: 2 }, { start: 2, end: 3 }] } };
    appendConversationBatch({ projectRoot }, [good]);
    expect(readConversation(projectRoot, SESSION).physicalRows.at(-1)).toStrictEqual(good);
    expect(readHistoricalConversationSegment(projectRoot, SESSION, 1).rows.at(-1)).toStrictEqual(good);
    const another = (number: number, marks?: typeof good.context_policy.show_once) => {
      const pair = responsesBundle(SESSION, `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`, RESPONSES_A, content);
      if (marks) pair[2] = agentMessageSchema.parse({ ...pair[2], context_policy: { ...policy, show_once: marks } });
      return pair;
    };
    const unmarked = another(2);
    const changed = another(3, [{ start: 0, end: 2 }]);
    const repeated = another(4, good.context_policy.show_once);
    appendConversationBatch({ projectRoot }, [...unmarked, ...changed, ...repeated]);
    const reopened = readConversation(projectRoot, SESSION);
    const primary = providerConversationProjection(reopened, []).messages.slice(1);
    expect(primary.filter(item => item.kind !== 'tool_result')).toEqual(reopened.sourceRows.filter(item => item.kind !== 'tool_result'));
    const results = primary.flatMap(item => item.kind === 'tool_result' ? [item] : []);
    expect(results.map(item => JSON.parse(item.content).guidance)).toEqual(['😀é\n"\\', '😀é\n"\\', 'é\n"\\', '\n"\\']);
    for (const item of results) {
      expect(item.context_policy).not.toHaveProperty('show_once');
      expect(agentMessageSchema.parse(item)).toEqual(item);
    }
    expect(reopened.sourceRows.filter(item => item.kind === 'tool_result').map(item => item.content))
      .toEqual(Array(4).fill(content));
  });

  it('consumes conversation17 opaque old card arguments/results without current-schema re-admission', () => {
    const projectRoot = root();
    const oldArguments = { type: 'code', title: 'Recorded old card', bootstrap_content: 'old brief', priority: 42, urgency: 'high' };
    const content = JSON.stringify({ success: true, data: { card: { id: 'card-a', title: 'Recorded old card', priority: 42, urgency: 'high' } } });
    const bundle = responsesBundle(SESSION, '00000000-0000-4000-8000-000000000001', RESPONSES_A, content);
    const { provider_projection: _projection, ...base } = bundle[1]!;
    const call = agentMessageSchema.parse({ ...base, tool: 'create_card', content: JSON.stringify({ role: 'assistant', tool_calls: [{ id: base.tool_call_id, type: 'function', function: { name: 'create_card', arguments: JSON.stringify(oldArguments) } }] }) });
    const result = agentMessageSchema.parse({ ...bundle[2]!, tool: 'create_card' });
    appendConversationBatch({ projectRoot }, [call, result]);
    const segment = readCurrentConversationSegment(projectRoot, SESSION)!;
    expect(segment.index.format_version).toBe(17);
    expect(readConversation(projectRoot, SESSION).physicalRows).toEqual([call, result]);
    const projected = foldHistoricalConversationRows(segment.rows);
    expect(JSON.parse(JSON.parse(projected[0]!.content).tool_calls[0].function.arguments)).toEqual(oldArguments);
    expect(JSON.parse(projected[1]!.content)).toEqual(JSON.parse(content));
    expect(readHistoricalConversationSegment(projectRoot, SESSION, 1)!.rows).toEqual([call, result]);
  });
  it.each(['result-envelope', 'result-hash', 'template-commitment', 'private-content', 'empty-envelope', 'unknown-envelope', 'later-row'] as const)('rejects complete %s before a valid later row and torn suffix without changing canonical bytes', fault => {
    const projectRoot = root();
    const bundle = responsesBundle(SESSION, '00000000-0000-4000-8000-000000000001', RESPONSES_A, '{"success":true,"data":"settled"}').map(row => agentMessageSchema.parse(row));
    appendConversationBatch({ projectRoot }, [text('first'), ...bundle, text('later')]);
    const segment = readCurrentConversationSegment(projectRoot, SESSION)!;
    expect(segment.conversation.calls[0]!.resultSourceIndex).toBe(3);
    const path = cardConversationVersionFile(projectRoot, 'project', 'planner', segment.entry.filename);
    const indexPath = cardConversationVersionIndexFile(projectRoot, 'project', 'planner');
    const envelope = JSON.parse(readFileSync(path, 'utf8'));
    const result = envelope.rows.find((row: AgentMessage) => row.kind === 'tool_result');
    if (fault === 'result-envelope') {
      result.content = '{"success":true,"extra":1}';
      result.context_policy = toolRowPolicies({ content: result.content }).result;
      // This is strict row-valid: only the complete reducer rejects the embedded envelope.
      expect(agentMessageSchema.parse(result).content).toBe(result.content);
    } else if (fault === 'result-hash') result.content = '{"success":true,"data":"changed"}';
    else if (fault === 'template-commitment') result.context_policy.call_policy_sha256 = 'f'.repeat(64);
    else if (fault === 'private-content') envelope.rows.find((row: AgentMessage) => row.kind === 'provider_private').content = '{invalid';
    else if (fault === 'unknown-envelope') envelope.extra = true;
    else if (fault === 'later-row') envelope.rows.at(-1).unexpected = true;
    const complete = `${JSON.stringify(envelope)}\n${fault === 'empty-envelope' ? JSON.stringify({ version: 17, type: 'conversation-segment', rows: [] }) + '\n' : ''}`;
    const indexBefore = readFileSync(indexPath);
    for (const suffix of ['', '{torn']) {
      writeFileSync(path, complete + suffix);
      const before = readFileSync(path);
      expect(() => readCurrentConversationSegment(projectRoot, SESSION)).toThrow();
      expect(readFileSync(path)).toEqual(before);
      expect(() => readHistoricalConversationSegment(projectRoot, SESSION, 1)).toThrow();
      expect(readFileSync(path)).toEqual(before);
      expect(readFileSync(indexPath)).toEqual(indexBefore);
    }
  });

  it('rejects changed call template bytes at the actual row schema without a remembered commitment', () => {
    const bundle = responsesBundle(SESSION, '00000000-0000-4000-8000-000000000001', RESPONSES_A, '{"success":true}');
    const call = agentMessageSchema.parse(bundle[1]);
    expect(() => agentMessageSchema.parse({ ...call, context_policy: { ...call.context_policy, template_bytes: '{}' } })).toThrow(/canonical serialization/);
  });
  it('purely inspects supplied current and previous index candidates with a torn suffix, leaving all bytes untouched', () => {
    const projectRoot = root(); appendConversationBatch({projectRoot}, [text('first')]);
    const indexPath = cardConversationVersionIndexFile(projectRoot, 'project', 'planner');
    const indexBytes = readFileSync(indexPath); const index = inspectConversationIndex(projectRoot, SESSION, indexBytes);
    const healthy = inspectConversationSegment(projectRoot, SESSION, index)!;
    const torn = Buffer.concat([healthy.bytes, Buffer.from([0xff, 0xe2])]); writeFileSync(healthy.path, torn);
    for (const candidateBytes of [indexBytes, Buffer.from(indexBytes)]) {
      const reads: string[] = [];
      const candidate = inspectConversationIndex(projectRoot, SESSION, candidateBytes);
      const inspected = inspectConversationSegment(projectRoot, SESSION, candidate, undefined, {onRead:p=>reads.push(p)})!;
      expect(reads).toEqual([healthy.path]);
      expect(inspected).toMatchObject({retainedLength:healthy.bytes.length, tornSuffixLength:2});
      expect(inspected.projection.rows).toEqual(healthy.projection.rows);
      expect(readFileSync(healthy.path)).toEqual(torn); expect(readFileSync(indexPath)).toEqual(indexBytes);
    }
    // Explicit selector publication is separate from the later consented tail effect.
    restoreConversationIndex(projectRoot, SESSION, index, 'replacement');
    expect(readFileSync(conversationPreviousIndexFile(indexPath))).toEqual(indexBytes);
    expect(readFileSync(healthy.path)).toEqual(torn);
    expect(readCurrentConversationSegment(projectRoot, SESSION)!.rows).toEqual(healthy.projection.rows);
    expect(readFileSync(healthy.path)).toEqual(healthy.bytes);
  });
  it.each(['empty', 'no-prefix', 'complete-malformed', 'malformed-prefix-and-tail', 'wrong-owner'] as const)('pure inspection refuses %s without tail repair or selector mutation', fault => {
    const projectRoot = root(); appendConversationBatch({projectRoot}, [text('first')]);
    const indexPath = cardConversationVersionIndexFile(projectRoot, 'project', 'planner'); const indexBytes = readFileSync(indexPath);
    const index = inspectConversationIndex(projectRoot, SESSION, indexBytes); const selected = inspectConversationSegment(projectRoot, SESSION, index)!;
    const data = fault === 'empty' ? Buffer.alloc(0) : fault === 'no-prefix' ? Buffer.from('{unfinished') : fault === 'wrong-owner'
      ? Buffer.from(selected.bytes.toString().replaceAll(SESSION, 'agent:executor:project'))
      : Buffer.concat([selected.bytes, Buffer.from(fault === 'complete-malformed' ? '{bad}\n' : '{bad}\nsuffix')]);
    writeFileSync(selected.path, data);
    expect(() => inspectConversationSegment(projectRoot, SESSION, index)).toThrow();
    expect(readFileSync(selected.path)).toEqual(data); expect(readFileSync(indexPath)).toEqual(indexBytes);
    expect(() => inspectConversationIndex(projectRoot, 'agent:executor:project', indexBytes)).toThrow(/identity/);
  });
  it('retains an empty index inode on first ingress, ignores previous on normal reads, and never falls back', () => {
    const projectRoot = root(); const index = cardConversationVersionIndexFile(projectRoot, 'project', 'planner');
    const previous = conversationPreviousIndexFile(index); const before = readFileSync(index); const inode = statSync(index).ino;
    expect(existsSync(previous)).toBe(false);
    appendConversationBatch({projectRoot}, [text('first')]);
    expect(statSync(previous).ino).toBe(inode); expect(readFileSync(previous)).toEqual(before);
    // Replace (do not corrupt the hardlinked inode in place) to model unrelated previous damage.
    unlinkSync(previous); writeFileSync(previous, 'invalid previous');
    expect(readConversation(projectRoot, SESSION).physicalRows).toHaveLength(1);
    writeFileSync(index, 'invalid current'); expect(() => readConversation(projectRoot, SESSION)).toThrow();
  });
  it('freshly establishes only the exact catalog, including empty indexes, without consuming indexed content', () => {
    const projectRoot = root();
    const index = cardConversationVersionIndexFile(projectRoot, 'project', 'planner');
    const empty = readFileSync(index);
    expect(isConversationCatalogEstablished(projectRoot, SESSION)).toBe(true);
    unlinkSync(index);
    expect(isConversationCatalogEstablished(projectRoot, SESSION)).toBe(false);
    writeFileSync(index, empty);
    expect(isConversationCatalogEstablished(projectRoot, SESSION)).toBe(true);
    appendConversationBatch({ projectRoot }, [text('first')]);
    const segment = readCurrentConversationSegment(projectRoot, SESSION)!;
    unlinkSync(cardConversationVersionFile(projectRoot, 'project', 'planner', segment.entry.filename));
    expect(isConversationCatalogEstablished(projectRoot, SESSION)).toBe(true);
    expect(() => readConversation(projectRoot, SESSION)).toThrow(expect.objectContaining({ code: 'ENOENT' }));
  });

  it.each(['malformed', 'identity', 'not-directory'] as const)('propagates strict %s catalog failure without changing bytes', (fault) => {
    const projectRoot = root();
    const index = cardConversationVersionIndexFile(projectRoot, 'project', 'planner');
    if (fault === 'not-directory') {
      const target = globalAgentConversationRoot(projectRoot, 'oversight');
      writeFileSync(target, 'not a directory');
      expect(() => isConversationCatalogEstablished(projectRoot, 'agent:oversight:global')).toThrow(expect.objectContaining({ code: 'ENOTDIR' }));
      expect(readFileSync(target, 'utf8')).toBe('not a directory');
      return;
    }
    writeFileSync(index, fault === 'malformed' ? '{invalid' : JSON.stringify({ ...JSON.parse(readFileSync(index, 'utf8')), session_id: 'agent:executor:project' }));
    const before = readFileSync(index);
    expect(() => isConversationCatalogEstablished(projectRoot, SESSION)).toThrow();
    expect(readFileSync(index)).toEqual(before);
  });

  it.each([undefined, 123, null, 'A'.repeat(64), 'a'.repeat(63)])('rejects persisted invalid producer %p at exact consumption without rewriting complete bytes', (producer) => {
    const projectRoot = root();
    const marker = { ...text('activation'), role: 'system' as const, kind: 'activity' as const, context_policy: { kind: 'structural' as const, behavior: 'activation_boundary' as const }, content: JSON.stringify({ event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' }, agent_name: 'planner', card_id: 'project', input_id: '00000000-0000-4000-8000-000000000001', timestamp: '2026-08-11T00:00:00.000Z' }) };
    appendConversationBatch({ projectRoot }, [marker, text('first'), privateRow('private'), projectedText('second', 'private')]);
    const segment = readCurrentConversationSegment(projectRoot, SESSION)!;
    expect(segment.rows.filter(row => row.kind === 'provider_private')).toHaveLength(1);
    const path = cardConversationVersionFile(projectRoot, 'project', 'planner', segment.entry.filename);
    const indexPath = cardConversationVersionIndexFile(projectRoot, 'project', 'planner');
    const envelopes = readFileSync(path, 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
    const row = envelopes.flatMap(envelope => envelope.rows).find((row: AgentMessage) => row.kind === 'provider_private');
    const payload = JSON.parse(row.content);
    if (producer === undefined) delete payload.producer_account_id;
    else payload.producer_account_id = producer;
    row.content = JSON.stringify(payload);
    writeFileSync(path, `${envelopes.map(envelope => JSON.stringify(envelope)).join('\n')}\n`);
    const before = readFileSync(path); const indexBefore = readFileSync(indexPath);
    expect(() => readCurrentConversationSegment(projectRoot, SESSION)).toThrow(/invalid producer account identity/);
    expect(readFileSync(path)).toEqual(before);
    expect(readFileSync(indexPath)).toEqual(indexBefore);
  });
  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].flatMap(version => ['index', 'envelope', 'ordinary-genesis'].map(part => ({ version, part }))))('rejects format $version at the exact $part consumer without changing bytes', ({ version, part }) => {
    const projectRoot = root(); appendConversationBatch({ projectRoot }, [text('first')]);
    const segment = readCurrentConversationSegment(projectRoot, SESSION)!;
    const indexPath = cardConversationVersionIndexFile(projectRoot, 'project', 'planner');
    const segmentPath = cardConversationVersionFile(projectRoot, 'project', 'planner', segment.entry.filename);
    const index = JSON.parse(readFileSync(indexPath, 'utf8'));
    const envelope = JSON.parse(readFileSync(segmentPath, 'utf8'));
    expect(index.format_version).toBe(17);
    expect(envelope.version).toBe(17);
    expect(envelope.rows[0].format_version).toBe(17);
    const path = part === 'index' ? indexPath : segmentPath;
    if (part === 'index') index.format_version = version;
    else if (part === 'envelope') envelope.version = version;
    else envelope.rows[0].format_version = version;
    writeFileSync(path, `${JSON.stringify(part === 'index' ? index : envelope)}\n`);
    const before = readFileSync(path);
    expect(() => readCurrentConversationSegment(projectRoot, SESSION)).toThrow();
    expect(readFileSync(path)).toEqual(before);
  });

  it('lazy establishment tolerates EEXIST usable directory symlinks without a directory proof', () => {
    const projectRoot = root(); const session = 'agent:oversight:global' as const; const target = globalAgentConversationRoot(projectRoot, 'oversight'); const directory = join(projectRoot, 'oversight-directory'); mkdirSync(directory); symlinkSync(directory, target);
    expect(initializeMissingConversation(projectRoot, session)).toBe(true); expect(initializeMissingConversation(projectRoot, session)).toBe(false); expect(readConversationCatalog(projectRoot, session).currentVersion).toBeNull();
  });

  it('lazy establishment propagates non-EEXIST mkdir errors and unusable parent exact-use errors', () => {
    const projectRoot = root(); const session = 'agent:oversight:global' as const;
    expect(() => initializeMissingConversation(join(projectRoot, 'missing'), session)).toThrow(expect.objectContaining({ code: 'ENOENT' }));
    writeFileSync(globalAgentConversationRoot(projectRoot, 'oversight'), 'not a directory');
    expect(() => initializeMissingConversation(projectRoot, session)).toThrow(expect.objectContaining({ code: 'ENOTDIR' }));
  });

  it('rejects cross-session appends and orphan results without publication', () => {
    const projectRoot = root(); const invalid = { ...text('wrong-session'), session_id: 'agent:executor:project' as const };
    expect(() => appendConversationBatch({ projectRoot }, [text('first'), invalid])).toThrow(/one session/);
    appendConversationBatch({ projectRoot }, [text('first')]);
    const segment = readCurrentConversationSegment(projectRoot, SESSION)!;
    const content = JSON.stringify({ success: true, data: null });
    const malformed = agentMessageSchema.parse({ ...text('00000000-0000-4000-8000-000000000001:tool-result:orphan'), role: 'tool', kind: 'tool_result', tool: 'read', tool_call_id: 'orphan', content, context_policy: toolRowPolicies({ content, template: OPERATIONAL_RESULT_POLICY_TEMPLATE }).result });
    expect(() => appendConversationBatch({ projectRoot }, [malformed])).toThrow(/no matching earlier call/);
    expect(readConversation(projectRoot, SESSION).sourceRows).toEqual(segment.rows);
    expect(readConversationCatalog(projectRoot, SESSION).currentVersion).toBe(segment.entry.version);
  });
  it('retains a configured empty index and publishes ordinary v1 before membership', () => {
    const projectRoot = root(); const effects: unknown[] = [];
    expect(readConversationCatalog(projectRoot, SESSION).currentVersion).toBeNull();
    expect(readConversation(projectRoot, SESSION).physicalRows).toEqual([]);
    appendConversationBatch({ projectRoot, changes: { conversationChanged: (target) => { effects.push(target); }, agentMembershipChanged: (target) => { effects.push(target); } } }, [text('first')]);
    expect(effects).toEqual([{ session_id: SESSION, segment_id: readCurrentConversationSegment(projectRoot, SESSION)!.entry.entry_id, segment_version: 1, visible_message_id: 'first' }, { scope: 'card', cardId: 'project' }]);
    const segment = readCurrentConversationSegment(projectRoot, SESSION)!;
    expect(segment.genesis.kind).toBe('ordinary_segment_genesis');
    expect(segment.rows.map((row) => row.id)).toEqual(['first']);
    expect(readConversationCatalog(projectRoot, SESSION).versions).toHaveLength(1);
  });

  it('appends one conversation-segment envelope and emits the resulting visible tip', () => {
    const projectRoot = root(); appendConversationBatch({ projectRoot }, [text('first')]); const effects: unknown[] = [];
    appendConversationBatch({ projectRoot, changes: { conversationChanged: (target) => { effects.push(target); }, agentMembershipChanged() {} } }, [privateRow('private'), projectedText('second', 'private')]);
    expect(effects).toEqual([{ session_id: SESSION, segment_id: readCurrentConversationSegment(projectRoot, SESSION)!.entry.entry_id, segment_version: 1, visible_message_id: 'second' }]);
    const segment = readCurrentConversationSegment(projectRoot, SESSION)!; const lines = readFileSync(cardConversationVersionFile(projectRoot, 'project', 'planner', segment.entry.filename), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    expect(lines.map((line) => line.type)).toEqual(['conversation-segment', 'conversation-segment']);
    expect(lines[0].rows[0].kind).toBe('ordinary_segment_genesis');
    expect(lines[1].rows.map((row: AgentMessage) => row.id)).toEqual(['private', 'second']);
  });

  it.each([
    ['message first', 'must begin with exactly one genesis row.'],
    ['repeated genesis', 'contains a non-initial genesis row.'],
  ] as const)('rejects %s with its genesis placement diagnostic', (fault, diagnostic) => {
    const projectRoot = root();
    const message = text('first');
    appendConversationBatch({ projectRoot }, [message]);
    const segment = readCurrentConversationSegment(projectRoot, SESSION)!;
    const path = cardConversationVersionFile(projectRoot, 'project', 'planner', segment.entry.filename);
    const rows = fault === 'message first'
      ? [message, segment.genesis]
      : [segment.genesis, message, segment.genesis];
    writeFileSync(path, `${JSON.stringify({ version: segment.index.format_version, type: 'conversation-segment', rows })}\n`);
    expect(() => readCurrentConversationSegment(projectRoot, SESSION)).toThrow(`Conversation segment '${path}' ${diagnostic}`);
  });

  it('reports a later schema-invalid physical envelope before genesis placement without truncating the suffix', () => {
    const projectRoot = root();
    appendConversationBatch({ projectRoot }, [text('first')]);
    const segment = readCurrentConversationSegment(projectRoot, SESSION)!;
    const path = cardConversationVersionFile(projectRoot, 'project', 'planner', segment.entry.filename);
    const envelope = { version: segment.index.format_version, type: 'conversation-segment' };
    const repeatedGenesis = JSON.stringify({ ...envelope, rows: [segment.genesis] });
    const invalidMessage = JSON.stringify({ ...envelope, rows: [{ ...text('later'), content: 42 }] });
    appendFileSync(path, `${repeatedGenesis}\n${invalidMessage}\n{"unterminated":`);
    const before = readFileSync(path);
    expect(() => readCurrentConversationSegment(projectRoot, SESSION)).toThrow(`Conversation segment '${path}' envelope 3 is malformed.`);
    expect(readFileSync(path)).toEqual(before);
  });

  it('current-version historical consumption truncates and returns retained rows', () => {
    const projectRoot = root(); appendConversationBatch({ projectRoot }, [text('first')]); const segment = readCurrentConversationSegment(projectRoot, SESSION)!;
    const path = cardConversationVersionFile(projectRoot, 'project', 'planner', segment.entry.filename); const canonical = readFileSync(path); appendFileSync(path, '{"unterminated":');
    expect(readHistoricalConversationSegment(projectRoot, SESSION, 1).rows).toEqual(segment.rows);
    expect(readFileSync(path)).toEqual(canonical);
  });

  it('truncates only an unterminated suffix after validating the complete prefix', () => {
    const projectRoot = root(); appendConversationBatch({ projectRoot }, [text('first')]); const segment = readCurrentConversationSegment(projectRoot, SESSION)!;
    const path = cardConversationVersionFile(projectRoot, 'project', 'planner', segment.entry.filename); const canonical = readFileSync(path); appendFileSync(path, '{"unterminated":');
    readCurrentConversationSegment(projectRoot, SESSION);
    expect(readFileSync(path)).toEqual(canonical);
    expect(readConversation(projectRoot, SESSION).sourceRows.map((row) => row.id)).toEqual(['first']);
  });

  it.each(['complete-malformed', 'semantic-invalid', 'no-complete-prefix', 'missing-segment', 'genesis-mismatch', 'index-mismatch'] as const)('rejects %s current authority without changing indexed bytes', (fault) => {
    const projectRoot = root(); appendConversationBatch({ projectRoot }, [text('first')]); const segment = readCurrentConversationSegment(projectRoot, SESSION)!;
    const path = cardConversationVersionFile(projectRoot, 'project', 'planner', segment.entry.filename);
    const indexPath = cardConversationVersionIndexFile(projectRoot, 'project', 'planner');
    if (fault === 'complete-malformed') appendFileSync(path, '{"complete":"malformed"}\n');
    else if (fault === 'semantic-invalid') appendFileSync(path, `${JSON.stringify({ version: 17, type: 'conversation-segment', rows: [text('first')] })}\nsuffix`);
    else if (fault === 'no-complete-prefix') writeFileSync(path, '{"unterminated":');
    else if (fault === 'missing-segment') unlinkSync(path);
    else if (fault === 'genesis-mismatch') {
      const lines = readFileSync(path, 'utf8').trimEnd().split('\n'); const envelope = JSON.parse(lines[0]!) as { rows: Array<{ entry_id: string }> };
      envelope.rows[0]!.entry_id = '00000000-0000-4000-8000-000000000001'; lines[0] = JSON.stringify(envelope); writeFileSync(path, `${lines.join('\n')}\n`);
    }
    else {
      const index = JSON.parse(readFileSync(indexPath, 'utf8')) as { session_id: string };
      writeFileSync(indexPath, `${JSON.stringify({ ...index, session_id: 'agent:executor:project' })}\n`);
    }
    const beforeIndex = readFileSync(indexPath); const beforeSegment = fault === 'missing-segment' ? null : readFileSync(path);
    expect(() => readCurrentConversationSegment(projectRoot, SESSION)).toThrow();
    expect(readFileSync(indexPath)).toEqual(beforeIndex);
    if (beforeSegment) expect(readFileSync(path)).toEqual(beforeSegment);
  });

  it('uses exactly open, ftruncate, fsync, close on successful truncation and does not reread', () => {
    const projectRoot = root(); appendConversationBatch({ projectRoot }, [text('first')]); const segment = readCurrentConversationSegment(projectRoot, SESSION)!;
    const path = cardConversationVersionFile(projectRoot, 'project', 'planner', segment.entry.filename); appendFileSync(path, 'suffix');
    const trace: string[] = [];
    const result = consumeGrowingFile(path, readFileSync(path), () => segment, {
      open() { trace.push('open'); return 7; }, ftruncate() { trace.push('ftruncate'); }, fsync() { trace.push('fsync'); }, close() { trace.push('close'); },
    });
    expect(trace).toEqual(['open', 'ftruncate', 'fsync', 'close']);
    expect(result?.rows.map((row) => row.id)).toEqual(['first']);
  });

  it('keeps open failure direct and makes each post-truncation failure outcome-unknown and final', () => {
    const direct = new Error('open failed');
    const openFixture = truncationFixture();
    expect(() => consumeGrowingFile('exact', Buffer.from('prefix\nsuffix'), () => openFixture, { open() { throw direct; }, ftruncate() {}, fsync() {}, close() {} })).toThrow(direct);
    for (const failed of ['ftruncate', 'fsync', 'close'] as const) {
      const projectRoot = truncationFixture(); const trace: string[] = [];
      const failure = new Error(`${failed} injected`);
      const operation = (name: string): void => { trace.push(name); if (name === failed) throw failure; };
      let thrown: unknown;
      try { consumeGrowingFile('exact', Buffer.from('prefix\nsuffix'), () => projectRoot, {
        open() { trace.push('open'); return 7; }, ftruncate() { operation('ftruncate'); }, fsync() { operation('fsync'); }, close() { operation('close'); },
      }); } catch (error) { thrown = error; }
      expect(thrown).toBeInstanceOf(PublicationOutcomeUnknownError);
      expect((thrown as PublicationOutcomeUnknownError).cause).toBe(failure);
      expect(trace.at(-1)).toBe(failed);
    }
  });

  it('rejects an invalid append before publication', () => {
    const projectRoot = root(); const one = text('same'); const two = { ...text('other'), id: 'same' };
    expect(() => appendConversationBatch({ projectRoot }, [one, two])).toThrow(/duplicate message ids/);
    expect(readConversationCatalog(projectRoot, SESSION).currentVersion).toBeNull();
  });
});

const SESSION = 'agent:planner:project' as const;
function root(): string { const value = mkdtempSync(join(tmpdir(), 'saivage-conversation-file-')); roots.push(value); initProjectTree(value); return value; }
function truncationFixture(): string { const projectRoot = root(); appendConversationBatch({ projectRoot }, [text('first')]); const segment = readCurrentConversationSegment(projectRoot, SESSION)!; appendFileSync(cardConversationVersionFile(projectRoot, 'project', 'planner', segment.entry.filename), 'suffix'); return projectRoot; }
function text(id: string): AgentMessage { return agentMessageSchema.parse({ id, session_id: SESSION, role: 'user', kind: 'text', content: id, context_policy: { kind: 'content', storage: 'durable', replacement: { kind: 'retain' }, audience: 'primary_and_summarizer', evidence: { kind: 'none' }, compactable: true }, round_id: `r-user-${'0'.repeat(32)}`, message_index: 1, block_index: 0, timestamp: '2026-08-11T00:00:00.000Z' }); }
function projectedText(id: string, privateId: string): AgentMessage { return agentMessageSchema.parse({ ...text(id), role: 'assistant', round_id: `r-assistant-${'0'.repeat(32)}`, provider_projection: { kind: 'openai_responses', source_input_id: '00000000-0000-4000-8000-000000000001', private_message_id: privateId, projection_kind: 'assistant_message' } }); }
function privateRow(id: string): AgentMessage { return agentMessageSchema.parse({ id, session_id: SESSION, role: 'system', kind: 'provider_private', context_policy: { kind: 'structural', behavior: 'responses_private' }, content: JSON.stringify({ transport: 'openai-responses', producer_account_id: 'a'.repeat(64), source_input_id: '00000000-0000-4000-8000-000000000001', projection_message_ids: ['second'], provider: 'openai', model: 'test', output: [] }), round_id: `r-assistant-${'0'.repeat(32)}`, message_index: 1, block_index: 0, timestamp: '2026-08-11T00:00:00.000Z' }); }
