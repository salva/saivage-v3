import type { AgentConversationEntry } from '../../api/types';
import { loggedToolCallIdentity, loggedToolResultIdentity, loggedToolCallKey } from '../../../../src/schemas/message-identity';
import { parseRoundId } from './round-id';
import type { AgentTimeline, TimelineRound } from './types';
import { activationEntry } from './activation';

function exchangeKey(entry: AgentConversationEntry): string | undefined {
  if (entry.kind !== 'tool_call' && entry.kind !== 'tool_result') return undefined;
  const identity = entry.kind === 'tool_call' ? loggedToolCallIdentity(entry) : loggedToolResultIdentity(entry);
  if (!identity) throw new Error(`Missing canonical tool identity for '${entry.id}'.`);
  return loggedToolCallKey(identity);
}
function visible(entry: AgentConversationEntry): boolean {
  return entry.kind === 'tool_call' || entry.kind === 'tool_result' || entry.kind === 'content_policy_refusal'
    || (entry.kind === 'text' && entry.content.trim().length > 0)
    || ['model_issue', 'model_repair', 'model_recovered'].includes(entry.kind)
    || entry.kind === 'record_prompt' || entry.kind === 'record_observation'
    || activationEntry(entry) !== null;
}
export function entriesToTimeline(entries: readonly AgentConversationEntry[], breaks?: ReadonlySet<number>): AgentTimeline {
  // Visual exchanges belong to the request; source entries and coordinates stay untouched.
  const calls = new Map<string, AgentConversationEntry>();
  const results = new Map<string, AgentConversationEntry>();
  const positions = new Map(entries.map((entry, index) => [entry.id, index]));
  for (const entry of entries) {
    if (entry.kind !== 'tool_call' && entry.kind !== 'tool_result') continue;
    const id = exchangeKey(entry);
    if (id) (entry.kind === 'tool_call' ? calls : results).set(id, entry);
  }
  const rounds: TimelineRound[] = [];
  let previousRoundId: string | null = null;
  let boundary = false;
  for (const [index, entry] of entries.entries()) {
    if (breaks?.has(index)) boundary = true;
    const kind = parseRoundId(entry.round_id).kind;
    const newRun = boundary || previousRoundId !== entry.round_id;
    previousRoundId = entry.round_id;
    if (kind !== 'compacted' && !visible(entry)) continue;
    const id = exchangeKey(entry);
    if (entry.kind === 'tool_result' && id && calls.has(id)) continue;
    boundary = false;
    let round = rounds.at(-1);
    if (!round || newRun || round.entries[0].round_id !== entry.round_id) {
      round = { id: `${entry.round_id}:${entry.id}`, kind, position: rounds.length + 1, entries: [], rows: [] };
      rounds.push(round);
    }
    round.entries.push(entry);
    const mate = id ? (entry.kind === 'tool_call' ? results : calls).get(id) ?? null : null;
    const resultIndex = mate ? positions.get(mate.id)! : index;
    round.rows.push({
      entry, mate, interveningEntries: Math.max(0, resultIndex - index - 1),
      resultAfterCompaction: !!mate && !!breaks && [...breaks].some(at => index < at && at <= resultIndex),
    });
  }
  return { rounds };
}
