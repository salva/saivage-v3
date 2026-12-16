import {
  canonicalJson,
  conversationSessionIdentity,
  publicRecordSelection,
  recordObservationKey,
  sameRecordSelection,
  sha256Hex,
  type AgentMessage,
  type ConversationSessionId,
  type LatestRecordObservation,
  type RecordSelectionObservation,
} from '../../../schemas/index.js';
import {
  writeWorkspaceInputSchema,
  type PreparedRecordProjection,
} from '../../../contracts/index.js';
import {
  ordinaryRecordField,
  renderRecordPrompt,
  RECORD_PROMPT_BODY_LIMIT_BYTES,
} from '../../records/record-prompt-content.js';

type Feed = {
  host: PreparedRecordProjection;
  prior?: RecordSelectionObservation;
  visibleHead?: RecordSelectionObservation['head'];
};

// Require the original two-string object, including key order. Only insignificant
// whitespace can differ; parsing alone would silently collapse duplicate keys.
function writeArguments(raw: string) {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
  const parsed = writeWorkspaceInputSchema.safeParse(value);
  if (!parsed.success) return null;
  const compact = raw.replace(/"(?:[^"\\]|\\.)*"|[ \t\r\n]+/gu, (part) =>
    part[0] === '"' ? part : '',
  );
  return compact === JSON.stringify(value) ? parsed.data : null;
}

/** Call-local evidence from this primary suffix only. Covered facts seed rendering, never visibility. */
export function primaryRecordProjection(
  session: ConversationSessionId,
  hosts: readonly PreparedRecordProjection[],
  inherited: readonly LatestRecordObservation[],
) {
  const feeds = new Map<string, Feed>(hosts.map((host) => [host.key, { host }]));
  const { cardId } = conversationSessionIdentity(session);
  let pending: AgentMessage | undefined;
  let proven: { mutation: RecordSelectionObservation; value: string } | undefined;

  function observe(observed: RecordSelectionObservation) {
    if (observed.selection_kind !== 'current') return;
    const feed = feeds.get(recordObservationKey(observed));
    if (feed) feed.prior = observed;
  }
  for (const { observation } of inherited) observe(observation.observed);

  function clearWriteEvidence() {
    pending = proven = undefined;
  }

  function beginCall(row: AgentMessage, call: { id: string; name: string }) {
    if (row.tool !== 'write' && call.name !== 'write') return;
    clearWriteEvidence();
    if (row.tool === 'write' && call.name === 'write' && call.id === row.tool_call_id)
      pending = row;
  }

  function settled(call: AgentMessage, row: AgentMessage, raw: string) {
    if (pending !== call) return;
    pending = undefined;
    if (
      !row.record_observations ||
      row.context_policy.kind !== 'tool_result' ||
      row.context_policy.settlement_origin !== 'executed'
    )
      return;
    const args = writeArguments(raw);
    if (!args || Buffer.byteLength(args.content) > RECORD_PROMPT_BODY_LIMIT_BYTES) return;
    for (const { source, observed } of row.record_observations) {
      const draft = observed.selection;
      if (
        source.kind === 'mutation' &&
        source.tool_name === 'write' &&
        observed.card_id === cardId &&
        observed.selection_kind === 'current' &&
        observed.view === 'effective' &&
        draft.kind === 'draft' &&
        draft.version > 0 &&
        args.path === `record:///${observed.record_name}?card=${cardId}` &&
        draft.content_sha256 === sha256Hex(args.content)
      ) {
        proven = { mutation: observed, value: canonicalJson(args.content) };
        break;
      }
    }
  }

  function prompt(row: AgentMessage): AgentMessage {
    if (
      row.kind !== 'record_prompt' ||
      row.record_observations?.length !== 1 ||
      row.context_policy.kind !== 'content'
    )
      return row;
    const current = row.record_observations[0]!.observed;
    const selection = current.selection;
    const feed = feeds.get(recordObservationKey(current));
    if (
      !feed ||
      current.selection_kind !== 'current' ||
      selection.kind !== 'accepted' ||
      row.record_prompt?.reference !== feed.host.reference
    )
      return row;
    const { host, prior } = feed;
    if (row.record_prompt.reason !== (prior ? 'changed' : 'initial')) return row;
    const snapshot = host.accepted;
    const selected =
      snapshot &&
      sameRecordSelection(snapshot.observed, current) &&
      snapshot.observed.exposure.kind === current.exposure.kind;
    const draft = prior?.selection;
    const write =
      row.context_policy.compactable &&
      proven &&
      prior === proven.mutation &&
      draft?.kind === 'draft' &&
      current.exposure.kind === 'full_body' &&
      draft.target_version === selection.version &&
      draft.content_sha256 === selection.content_sha256
        ? proven.value
        : undefined;
    const value = selected ? snapshot.preparedValue : write;
    if (value === undefined) return row;
    const ordinary = renderRecordPrompt(host, current, prior, value);
    if (ordinary.text !== row.content) return row;
    if (selected && !sameHead(feed.visibleHead, snapshot.observed.head))
      feed.visibleHead = current.head;
    if (write !== value) return row;
    const stored = row.context_policy.show_once;
    if (stored) {
      if (stored.length === 1 && stored[0]!.start === 0 && stored[0]!.end === row.content.length)
        return row;
      if (!ordinary.show_once || canonicalJson(ordinary.show_once) !== canonicalJson(stored))
        return row;
    }
    const alternate = renderRecordPrompt(host, current, prior, value, true);
    const content = alternate.text;
    if (
      Buffer.byteLength(JSON.stringify(content)) >= Buffer.byteLength(JSON.stringify(row.content))
    )
      return row;
    if (!stored) return { ...row, content };
    const spans = alternate.show_once;
    if (
      !spans ||
      spans.length !== stored.length ||
      stored.some(({ start, end }, index) => {
        const next = spans[index]!;
        return row.content.slice(start, end) !== content.slice(next.start, next.end);
      })
    )
      return row;
    return { ...row, content, context_policy: { ...row.context_policy, show_once: spans } };
  }

  function supplements() {
    const blocks = [];
    for (const { host, visibleHead } of feeds.values()) {
      if (!host.accepted) continue;
      const { observed, preparedValue } = host.accepted;
      if (sameHead(visibleHead, observed.head)) continue;
      const matchedHeadId = visibleHead?.head_id;
      const publicSelectionJson = canonicalJson(publicRecordSelection(observed));
      const ordinaryField = ordinaryRecordField(preparedValue);
      const content = matchedHeadId
        ? `Accepted record selection current at preparation (head refresh, not a new acceptance): ${publicSelectionJson}\nUnchanged data: the record prompt whose current selection has this same card, record, view, accepted entry_id, version and locator, with head_id ${matchedHeadId}.`
        : `Accepted record selection current at preparation (not a new acceptance): ${publicSelectionJson}\n${ordinaryField}`;
      blocks.push({ id: `current-accepted:${host.key}`, content });
    }
    return blocks;
  }
  return { clearWriteEvidence, beginCall, settled, prompt, observe, supplements };
}

function sameHead(visible: Feed['visibleHead'], selected: RecordSelectionObservation['head']) {
  return visible?.head_id === selected?.head_id && visible?.revision === selected?.revision;
}
