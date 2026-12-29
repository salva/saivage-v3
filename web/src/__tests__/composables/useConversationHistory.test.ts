import { effectScope, ref, shallowRef } from 'vue';
import { flushPromises } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getAgentConversationVersion, OperatorApiError } from '../../api/client';
import { useConversationHistory } from '../../composables/useConversationHistory';
import { occurrenceKey, type AgentTimeline, type ConversationPage } from '../../utils/agent-timeline';
import { call, entry, result } from '../tool-presenters/fixtures';

vi.mock('../../api/client', async importOriginal => ({
  ...await importOriginal<typeof import('../../api/client')>(),
  getAgentConversationVersion: vi.fn(),
}));
const read = vi.mocked(getAgentConversationVersion);
const uuid = (version: number) => `00000000-0000-4000-8000-${String(version).padStart(12, '0')}`;
function page(version: number, ids: string, cutoff = '', retained = 0): ConversationPage {
  return {
    session_id: 'agent:analyst:global', segment_id: uuid(version), segment_version: version,
    entries: [...ids].map(id => entry(id, 'text', 'Repeated content')), notices: [],
    context: !cutoff ? null : {
      kind: 'compacted', source_version: version - 1, covered_through_message_id: cutoff, summary_text: 'Context',
      timeline: { source_segment_id: uuid(version - 1), retained_entry_count: retained, notice_ids: [] },
      continuation: { kind: 'between_rounds' }, protected_prompts: [],
      required_model_facts: { latestContentPolicyRefusal: null, latestRecordObservations: [], latestRecovery: null },
    },
  };
}
function restart(version: number, ids: string): ConversationPage {
  return {
    ...page(version, ids), context: {
      kind: 'restarted', source_version: version - 1, protected_prompts: [],
      required_model_facts: { latestContentPolicyRefusal: null, latestRecordObservations: [], latestRecovery: null },
      timeline: { source_segment_id: uuid(version - 1), retained_entry_count: 0, notice_ids: [] },
    },
  };
}
function body(source: ConversationPage) {
  return { session_id: source.session_id, version: source.segment_version, entry_id: source.segment_id,
    entries: source.entries, segment_context: source.context, published_at: '2026-01-01T00:00:00.000Z' };
}
function order(timeline: AgentTimeline) {
  return timeline.rounds.flatMap(round => round.boundary ? [String(round.boundary.segment_version)] : round.entries.map(e => e.id)).join('');
}
function setup(initial: ConversationPage) {
  const current = shallowRef<ConversationPage | null>(initial);
  const denied = ref(false);
  const scope = effectScope();
  const history = scope.run(() => useConversationHistory(current, () => denied.value))!;
  return { denied, scope, ...history, visible: () => order(history.timeline.value) };
}

describe('mounted conversation window', () => {
  beforeEach(() => read.mockReset());

  it('fetches the final former current across restart and accepts zero-length sources between boundaries', async () => {
    const h = setup(page(1, 'A'));
    read.mockResolvedValueOnce(body(page(1, 'AB')));
    h.current.value = restart(2, '');
    expect(h.visible()).toBe('2');
    await flushPromises();
    expect(h.visible()).toBe('AB2');
    h.current.value = restart(2, 'C');
    h.current.value = page(3, '', 'C');
    expect(h.visible()).toBe('AB2C3');
    read.mockResolvedValueOnce(body(page(3, '', 'C')));
    h.current.value = restart(4, '');
    await flushPromises();
    expect(h.visible()).toBe('AB2C34');
    expect(h.edge.value).toBeNull();
    h.scope.stop();
  });

  it('refuses to reattach a former current whose boundary changed under the same identity', async () => {
    const h = setup(page(2, 'A', 'X'));
    read.mockResolvedValueOnce(body(restart(2, 'AB')));
    h.current.value = restart(3, '');
    await flushPromises();
    expect(h.visible()).toBe('3');
    expect(h.edge.value).toBe('changed');
    h.scope.stop();
  });

  it('joins on demand, places repeated carries in source time and keeps immutable historical rows stable', async () => {
    const first = page(1, 'ABC');
    const middle = page(2, 'BCD', 'A', 2);
    const last = page(3, 'CDE', 'B', 2);
    const h = setup(last);
    expect(h.visible()).toBe('CD3E');
    expect(read).not.toHaveBeenCalled();
    read.mockResolvedValueOnce(body(middle)).mockResolvedValueOnce(body(first));
    await h.load();
    expect(h.visible()).toBe('BC2D3E');
    expect(read).toHaveBeenCalledOnce();
    await h.load();
    expect(h.visible()).toBe('ABC2D3E');
    expect(h.timeline.value.aliases?.get(occurrenceKey(first, 'C'))).toBe(occurrenceKey(last, 'C'));
    const original = h.timeline.value.rounds[0].rows[0];
    h.current.value = page(3, 'CDEF', 'B', 2);
    expect(h.timeline.value.rounds[0].rows[0]).toBe(original);
    expect(h.visible()).toBe('ABC2D3EF');
    await h.load();
    expect(read).toHaveBeenCalledTimes(2);
    expect(h.edge.value).toBeNull();
    h.scope.stop();
  });

  it('uses a hidden cutoff, preserves unrelated namesakes, empty bodies and adjacent boundaries', () => {
    const first = page(1, 'AHB');
    first.entries[1] = entry('H', 'activity', '{"event":"llm_turn_started"}');
    const h = setup(first);
    h.current.value = page(2, 'BA', 'H', 1);
    expect(h.visible()).toBe('AB2A');
    const namesakes = h.timeline.value.rounds.flatMap(round => round.rows).filter(row => row.entry.id === 'A');
    expect(namesakes[0].key).not.toBe(namesakes[1].key);
    h.current.value = page(3, 'A', 'B', 1);
    h.current.value = page(4, '', 'A', 0);
    expect(h.visible()).toBe('AB2A34');
    expect(read).not.toHaveBeenCalled();
    h.scope.stop();
  });

  it('pairs only within the slice and keeps later-result provenance across a boundary', () => {
    const first = page(1, '');
    const request = call('read');
    const answer = result('read', {});
    first.entries = [request, answer, entry('cut', 'text', 'cut')];
    const h = setup(first);
    const second = page(2, '', 'cut', 1);
    second.entries = [request, entry('between', 'text', 'later'), answer];
    first.entries.push(request);
    h.current.value = second;
    const tools = h.timeline.value.rounds.flatMap(round => round.rows).filter(row => row.entry.kind === 'tool_call');
    expect(tools.map(row => [row.owner?.segment_version, row.interveningEntries])).toEqual([[1, 0], [2, 1]]);
    expect(tools[1].mate).toBe(answer);
    expect(tools[1].resultAfterCompaction).toBe(true);
    expect(tools[1].key).not.toBe(tools[0].key);
    h.scope.stop();
  });

  it.each(['session', 'ordinal', 'uuid', 'cutoff', 'value', 'order', 'length', 'projection'])('refuses changed %s atomically', async reason => {
    const h = setup(page(2, 'BCD', 'A', 2));
    const source = body(page(1, 'ABC'));
    if (reason === 'session') source.session_id = 'agent:oversight:global';
    if (reason === 'ordinal') source.version++;
    if (reason === 'uuid') source.entry_id = uuid(9);
    if (reason === 'cutoff') source.entries.shift();
    if (reason === 'value') source.entries[1].message_index++;
    if (reason === 'order') source.entries.reverse();
    if (reason === 'length') source.entries.pop();
    if (reason === 'projection') source.entries[0].round_id = 'invalid';
    read.mockResolvedValueOnce(source);
    await h.load();
    expect(h.edge.value).toBe('changed');
    expect(h.visible()).toBe('BC2D');
    h.demand();
    expect(read).toHaveBeenCalledOnce();
    h.scope.stop();
  });

  it('reattaches a verified earlier window only after extending the observed prefix and checking both seams', async () => {
    const h = setup(page(1, 'ABC'));
    h.current.value = page(2, 'BC', 'A', 2);
    const changed = page(2, 'BCD', 'A', 2);
    changed.entries[0].content = 'conflict';
    read.mockResolvedValueOnce(body(changed)).mockResolvedValueOnce(body(page(2, 'BCD', 'A', 2)));
    h.current.value = page(3, 'E', 'D', 0);
    expect(h.visible()).toBe('3E');
    await flushPromises();
    expect(h.edge.value).toBe('changed');
    h.current.value = page(3, 'EF', 'D', 0);
    await h.load();
    expect(h.visible()).toBe('ABC2D3EF');
    h.scope.stop();
  });

  it.each(['gap', 'rollback', 'replacement', 'reset', 'denial', 'unmount'])('aborts and fences pending joins on %s', async reason => {
    const h = setup(page(2, 'BC', 'A', 2));
    let resolve!: (value: ReturnType<typeof body>) => void;
    read.mockReturnValueOnce(new Promise(done => { resolve = done; }));
    h.demand(); h.demand();
    const signal = read.mock.calls[0][2]!;
    if (reason === 'gap') h.current.value = page(4, 'DE', 'C', 0);
    if (reason === 'rollback') h.current.value = page(1, 'X');
    if (reason === 'replacement') h.current.value = { ...page(2, 'X', 'C'), segment_id: uuid(8) };
    if (reason === 'reset') h.current.value = null;
    if (reason === 'denial') h.denied.value = true;
    if (reason === 'unmount') h.scope.stop();
    expect(signal.aborted).toBe(true);
    resolve(body(page(1, 'ABC')));
    await flushPromises();
    expect(h.visible()).not.toContain('A');
    expect(read).toHaveBeenCalledOnce();
    h.scope.stop();
  });

  it('clears loaded history on an authorization denial', async () => {
    const h = setup(page(3, 'CDE', 'B', 2));
    read.mockResolvedValueOnce(body(page(2, 'BCD', 'A', 2))).mockRejectedValueOnce(
      new OperatorApiError('agents.conversationVersions.get', 401, { error: 'Unauthorized', statusCode: 401 }));
    await h.load();
    await h.load();
    expect(h.visible()).toBe('CD3E');
    expect(h.edge.value).toBe('unauthorized');
    h.scope.stop();
  });
});
