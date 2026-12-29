import type { AgentConversationEntry, AgentConversationResponse } from '../../api/types';
import type { ImageContext } from '../conversation-images';
import { entriesToTimeline } from './timeline';
import type { AgentTimeline, TimelineRound } from './types';

export interface ConversationPage extends ImageContext {
  context: AgentConversationResponse['segment_context'];
  notices: AgentConversationEntry[];
  entries: AgentConversationEntry[];
}

export function pageKey(page: ImageContext): string {
  return JSON.stringify([page.session_id, page.segment_version, page.segment_id]);
}
export function occurrenceKey(owner: ImageContext, id: string): string {
  return JSON.stringify([pageKey(owner), id]);
}

// Public JSON objects have no meaningful property order.
function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  return Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([key, value]) => Object.hasOwn(b, key) && equal(value, Reflect.get(b, key)));
}

export function sameBoundary(a: ConversationPage['context'], b: ConversationPage['context']): boolean {
  return a?.kind === b?.kind && a?.source_version === b?.source_version &&
    a?.timeline.source_segment_id === b?.timeline.source_segment_id &&
    a?.timeline.retained_entry_count === b?.timeline.retained_entry_count &&
    (a?.kind !== 'compacted' || (b?.kind === 'compacted' && a.covered_through_message_id === b.covered_through_message_id));
}

export function extendsObserved(observed: ConversationPage, complete: ConversationPage): boolean {
  return sameBoundary(observed.context, complete.context) &&
    observed.entries.every((entry, i) => equal(entry, complete.entries[i]));
}

export function directSource(source: ConversationPage, successor: ConversationPage): boolean {
  return source.session_id === successor.session_id && source.segment_version === successor.context?.source_version &&
    source.segment_version + 1 === successor.segment_version && source.segment_id === successor.context.timeline.source_segment_id;
}

// null means the observed source could still be missing a final append.
export function seam(source: ConversationPage, successor: ConversationPage): number | null {
  if (!directSource(source, successor)) throw new Error('Changed conversation source');
  const context = successor.context!;
  if (context.kind === 'restarted') return source.entries.length;
  const end = source.entries.findIndex(entry => entry.id === context.covered_through_message_id) + 1;
  if (!end) return null;
  const suffix = source.entries.slice(end);
  const count = context.timeline.retained_entry_count;
  if (suffix.length > count || !suffix.every((entry, index) => equal(entry, successor.entries[index])))
    throw new Error('Changed conversation overlap');
  return suffix.length === count ? end : null;
}

export interface HistorySlice { page: ConversationPage; end: number }
export type SliceCache = WeakMap<HistorySlice, { breaks: string; rounds: TimelineRound[] }>;

function sliceRounds({ page, end }: HistorySlice, breaks: number[]): TimelineRound[] {
  const { session_id, segment_id, segment_version } = page;
  const owner = { session_id, segment_id, segment_version };
  const { rounds } = entriesToTimeline(page.entries.slice(0, end), new Set(breaks));
  for (const round of rounds) {
    round.id = occurrenceKey(owner, round.rows[0].entry.id);
    for (const row of round.rows) {
      row.owner = owner;
      row.key = occurrenceKey(owner, row.entry.id);
    }
  }
  return rounds;
}

export function projectWindow(history: HistorySlice[], tail: ConversationPage, cache?: SliceCache): AgentTimeline {
  const slices = [...history, { page: tail, end: tail.entries.length }];
  const boundaries: { position: number; page: ConversationPage }[] = [];
  const occurrences: string[] = [];
  for (const { page, end } of slices) {
    if (page.context) boundaries.push({ position: occurrences.length + page.context.timeline.retained_entry_count, page });
    for (let i = 0; i < end; i++) occurrences.push(occurrenceKey(page, page.entries[i].id));
  }
  const rounds: TimelineRound[] = [];
  const aliases = new Map<string, string>();
  let offset = 0;
  let next = 0;
  function insertThrough(position: number) {
    while (next < boundaries.length && boundaries[next].position <= position) {
      const { page } = boundaries[next++];
      rounds.push({ boundary: page, id: pageKey(page), kind: page.context!.kind, entries: [], rows: [], position: rounds.length + 1 });
    }
  }
  for (const slice of slices) {
    const { page, end } = slice;
    // An overlap can outlive several generations. Its absolute position still
    // identifies the one contributing copy, without consulting other IDs.
    for (let i = end; i < page.entries.length; i++)
      aliases.set(occurrenceKey(page, page.entries[i].id), occurrences[offset + i]);
    const breaks: number[] = [];
    for (let i = next; i < boundaries.length && boundaries[i].position < offset + end; i++) {
      if (boundaries[i].position > offset) breaks.push(boundaries[i].position - offset);
    }
    const key = breaks.join(',');
    const cached = cache?.get(slice);
    const projected = cached?.breaks === key ? cached.rounds : sliceRounds(slice, breaks);
    if (cache && page !== tail && cached?.rounds !== projected) cache.set(slice, { breaks: key, rounds: projected });
    let index = 0;
    for (const round of projected) {
      while (page.entries[index] !== round.entries[0]) index++;
      insertThrough(offset + index);
      rounds.push({ ...round, position: rounds.length + 1 });
    }
    offset += end;
    insertThrough(offset);
  }
  return { rounds, aliases };
}
