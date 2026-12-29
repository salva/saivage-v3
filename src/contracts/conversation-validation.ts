import {
  canonicalJson,
  MAX_TOOL_BATCH_SIZE,
  conversationSessionIdentity,
  MODEL_RECOVERY_NOTICE_TEXT,
  parseCanonicalContentPolicyRefusal,
  parseActivationOpenPayload,
  type AgentMessage,
  type CompactedHistory,
  type RestartedContext,
  type ConversationSessionId,
  type RequiredModelFactSlots,
  type ProtectedPrompt,
} from '../schemas/index.js';
import { loggedToolCallIdentity, loggedToolResultIdentity } from '../schemas/index.js';
import { parseToolCallMessageForModel } from './persisted-tool-call.js';
import { ToolResultSchema, type ToolResult } from './tool-result.js';
import { assertViewImageResult } from './view-image.js';
import { isExclusiveTool } from './tool-turn.js';
import { validateResponsesPairs } from './responses-conversation.js';
import { recordObservationKey, type LatestRecordObservation } from '../schemas/index.js';

type SourceSegment = {
  readonly kind: 'initial' | 'repair';
  readonly rows: readonly AgentMessage[];
};
type ActivationCheckpoint =
  | { readonly source: 'row'; readonly message: AgentMessage }
  | { readonly source: 'compacted_genesis'; readonly marker_id: string; readonly input_id: string };
export type SourceRound = {
  readonly state: 'closed' | 'open';
  readonly label: string;
  readonly activation: ActivationCheckpoint;
  readonly rows: readonly AgentMessage[];
  readonly segments: readonly SourceSegment[];
};

type CanonicalConversationCall = {
  readonly sessionId: ConversationSessionId;
  readonly sourceInputId: string;
  readonly toolCallId: string;
  readonly toolName: string;
  readonly startedAt: string;
  readonly message: AgentMessage;
  readonly sourceIndex: number;
  readonly physicalIndex: number;
  readonly resultSourceIndex: number | null;
};

type CompactedGenesisIdentity = Readonly<{
  id: string;
  timestamp: string;
  sourceVersion: number;
  coveredThroughMessageId: string;
}>;

export type ValidatedConversation = {
  readonly segmentVersion: number;
  readonly latestRestartVersion: number | null;
  readonly inheritedContext: Pick<
    CompactedHistory,
    'protectedPrompts' | 'requiredModelFacts'
  > | null;
  readonly sourceSessionId: ConversationSessionId;
  readonly physicalRows: readonly AgentMessage[];
  readonly sourceRows: readonly AgentMessage[];
  readonly preamble: readonly AgentMessage[];
  readonly rounds: readonly SourceRound[];
  readonly safeSourcePrefixEnds: readonly number[];
  readonly calls: readonly CanonicalConversationCall[];
  readonly outstandingCalls: readonly CanonicalConversationCall[];
  readonly compactedGenesis: CompactedGenesisIdentity | null;
  readonly effectiveCompactedHistory: CompactedHistory | null;
  readonly effectiveRequiredModelFacts: RequiredModelFactSlots;
};

type ConversationProtectionSelection = Readonly<{
  protectedPrompts: readonly ProtectedPrompt[];
  activePrompts: readonly ProtectedPrompt[];
  releasedInheritedMessages: readonly AgentMessage[];
}>;

export function selectConversationProtection(args: {
  readonly inherited: readonly ProtectedPrompt[];
  readonly rows: readonly AgentMessage[];
  readonly sourceVersion: number;
  readonly cutoffCount: number;
}): ConversationProtectionSelection {
  const occurrences = [
    ...args.inherited.map((entry) => ({ entry, message: entry.message, inherited: true })),
    ...args.rows.map((message, rowIndex) => ({
      entry: { source: { segmentVersion: args.sourceVersion, rowIndex }, message },
      message,
      inherited: false,
    })),
  ];
  const selected = new Set<number>();
  const latestByKey = new Map<string, number>();
  occurrences.forEach((occurrence, index) => {
    const policy = occurrence.message.context_policy;
    if (policy.kind !== 'content' || policy.compactable) return;
    if (policy.compaction_key === undefined) selected.add(index);
    else latestByKey.set(policy.compaction_key, index);
  });
  for (const index of latestByKey.values()) selected.add(index);
  const activePrompts = occurrences
    .filter((_, index) => selected.has(index))
    .map(({ entry }) => entry);
  const protectedPrompts = occurrences.flatMap((occurrence, index) => {
    if (!selected.has(index)) return [];
    if (occurrence.inherited) return [occurrence.entry];
    const rowIndex = args.rows.indexOf(occurrence.message);
    return rowIndex < args.cutoffCount ? [occurrence.entry] : [];
  });
  const releasedInheritedMessages = occurrences
    .slice(0, args.inherited.length)
    .flatMap((occurrence, index) => (selected.has(index) ? [] : [occurrence.message]));
  return Object.freeze({
    protectedPrompts: Object.freeze(protectedPrompts),
    activePrompts: Object.freeze(activePrompts),
    releasedInheritedMessages: Object.freeze(releasedInheritedMessages),
  });
}

interface CanonicalConversationSegmentCheckpoint {
  readonly kind: 'initial' | 'repair';
  readonly start: number;
  end: number;
}
interface CanonicalConversationRoundCheckpoint {
  readonly label: string;
  readonly activationInputId: string;
  readonly activationOrdinal: number | null;
  readonly start: number;
  end: number;
  readonly segments: CanonicalConversationSegmentCheckpoint[];
}
interface CanonicalToolCallCheckpoint {
  readonly position: number;
  readonly toolName: string;
  readonly sourceInputId: string;
  readonly toolCallId: string;
  readonly templateSha256: string;
  readonly evidenceMode: 'none' | 'observational_query' | 'canonical_locator';
  readonly sourceOrdinal: number;
  readonly physicalOrdinal: number;
  resultOrdinal: number | null;
}

interface ToolTurnState {
  readonly inputs: Set<string>;
  readonly pending: CanonicalToolCallCheckpoint[];
  declaringSize: number;
}

interface CanonicalConversationValidationState extends ToolTurnState {
  readonly sessionId: ConversationSessionId;
  readonly physicalIds: Set<string>;
  readonly rounds: CanonicalConversationRoundCheckpoint[];
  readonly toolCalls: CanonicalToolCallCheckpoint[];
  readonly safeEnds: number[];
  readonly pendingInheritedActivation: InheritedConversationActivation | null;
}

export interface InheritedConversationActivation {
  readonly markerId: string;
  readonly inputId: string;
  readonly activeSegmentKind: 'initial' | 'repair';
  readonly startOrdinal: number;
}
export interface CompactedGenesisSeed {
  readonly latestRestartVersion: number | null;
  readonly id: string;
  readonly timestamp: string;
  readonly history: CompactedHistory;
  readonly sourceVersion: number;
  readonly coveredThroughMessageId: string;
}
export type SuccessorGenesisSeed =
  | CompactedGenesisSeed
  | {
      readonly sourceVersion: number;
      readonly retained: RestartedContext;
    };

function createCanonicalConversationValidationState(
  sessionId: ConversationSessionId,
  inheritedActivation?: InheritedConversationActivation,
): CanonicalConversationValidationState {
  const state: CanonicalConversationValidationState = {
    sessionId,
    physicalIds: new Set(),
    rounds: [],
    toolCalls: [],
    safeEnds: [],
    inputs: new Set(),
    pending: [],
    declaringSize: 0,
    pendingInheritedActivation: inheritedActivation ?? null,
  };
  return state;
}

function reduceCanonicalConversationRow(
  state: CanonicalConversationValidationState,
  row: AgentMessage,
  ordinal: number,
): void {
  if (row.session_id !== state.sessionId)
    throw new Error(
      `Conversation row '${row.id}' belongs to session '${row.session_id}', not source session '${state.sessionId}'.`,
    );
  if (state.physicalIds.has(row.id))
    throw new Error('Conversation contains duplicate message ids.');
  state.physicalIds.add(row.id);
  const inherited = state.pendingInheritedActivation;
  if (inherited && ordinal === inherited.startOrdinal)
    state.rounds.push({
      label: inherited.markerId,
      activationInputId: inherited.inputId,
      activationOrdinal: null,
      start: ordinal,
      end: ordinal,
      segments: [{ kind: inherited.activeSegmentKind, start: ordinal, end: ordinal }],
    });

  const toolResult = validateToolCallOrParseResult(row);
  const failedResult = toolResult?.success === false;
  const repairAnchor =
    row.kind === 'model_repair' || row.kind === 'content_policy_retry' || failedResult;
  const opensRound = validateActivationOpenMarker(state.sessionId, row);
  if (
    conversationSessionIdentity(state.sessionId).cardId === null &&
    state.rounds.length === 0 &&
    !opensRound
  ) {
    throw new Error(
      `Global-agent conversation '${state.sessionId}' must start with an exact activation_open marker and have an empty preamble.`,
    );
  }
  if (opensRound)
    state.rounds.push({
      label: row.id,
      activationInputId: JSON.parse(row.content).input_id as string,
      activationOrdinal: ordinal,
      start: ordinal,
      end: ordinal + 1,
      segments: [{ kind: 'initial', start: ordinal, end: ordinal + 1 }],
    });
  else if (state.rounds.length > 0) {
    const round = state.rounds.at(-1)!;
    round.end = ordinal + 1;
    if (repairAnchor) round.segments.push({ kind: 'repair', start: ordinal, end: ordinal + 1 });
    else round.segments.at(-1)!.end = ordinal + 1;
  }

  const call = advanceToolTurn(state, row, ordinal, toolResult);
  if (call) state.toolCalls.push(call);
  if (!state.pending.length && row.kind !== 'provider_private') state.safeEnds.push(ordinal + 1);
}

function checkDeclarationBoundary(previous: AgentMessage | undefined, state: ToolTurnState): void {
  if (previous?.kind === 'provider_private' || state.declaringSize)
    throw new Error('Conversation contains a split or incomplete provider declaration.');
}

export function validateConversationAppend(
  current: ValidatedConversation | undefined,
  rows: readonly AgentMessage[],
): void {
  const state: ToolTurnState = { inputs: new Set(), pending: [], declaringSize: 0 };
  if (current) {
    if (current.inheritedContext) validateDisjointRows(current.inheritedContext, rows);
    if (rows.some((row) => row.kind === 'tool_call' || row.provider_projection)) {
      for (const call of current.calls) state.inputs.add(call.sourceInputId);
      for (const row of current.sourceRows)
        if (row.kind === 'text' && row.provider_projection)
          state.inputs.add(row.provider_projection.source_input_id);
    }
    for (const call of current.outstandingCalls)
      state.pending.push(callCheckpoint(call.message, call.sourceInputId, call.sourceIndex));
  }
  validateResponsesPairs(rows[0]!.session_id, rows);
  rows.forEach((row, index) =>
    advanceToolTurn(state, row, index, validateToolCallOrParseResult(row)),
  );
  checkDeclarationBoundary(rows.at(-1), state);
}

export function validateConversation(
  sessionId: ConversationSessionId,
  physicalRows: readonly AgentMessage[],
  inheritedActivation?: InheritedConversationActivation,
  genesis?: SuccessorGenesisSeed,
  envelopeStarts?: ReadonlySet<number>,
): ValidatedConversation {
  if (genesis) {
    if ('retained' in genesis) {
      const { cardId } = conversationSessionIdentity(sessionId);
      if (
        cardId === null ||
        cardId === 'project' ||
        inheritedActivation ||
        genesis.retained.requiredModelFacts.latestRecordObservations.length
      )
        throw new Error('Invalid restarted conversation seed.');
    }
    validateInheritedContext(sessionId, genesis);
  }
  const state = createCanonicalConversationValidationState(sessionId, inheritedActivation);
  validateResponsesPairs(sessionId, physicalRows);
  physicalRows.forEach((row, index) => {
    if (envelopeStarts?.has(index)) checkDeclarationBoundary(physicalRows[index - 1], state);
    if (inheritedActivation?.startOrdinal === index)
      checkActivationBoundary(state, physicalRows[index - 1]);
    reduceCanonicalConversationRow(state, row, index);
  });
  checkDeclarationBoundary(physicalRows.at(-1), state);
  if (inheritedActivation && physicalRows.length === inheritedActivation.startOrdinal) {
    checkActivationBoundary(state, physicalRows.at(-1));
    state.rounds.push({
      label: inheritedActivation.markerId,
      activationInputId: inheritedActivation.inputId,
      activationOrdinal: null,
      start: inheritedActivation.startOrdinal,
      end: inheritedActivation.startOrdinal,
      segments: [
        {
          kind: inheritedActivation.activeSegmentKind,
          start: inheritedActivation.startOrdinal,
          end: inheritedActivation.startOrdinal,
        },
      ],
    });
  }
  return materializeValidatedConversation(state, physicalRows, genesis ?? null);
}

export function validateAtomicCoveredSourcePrefix(
  conversation: ValidatedConversation,
  coveredRows: readonly AgentMessage[],
): void {
  if (coveredRows.length === 0) throw new Error('Compaction coverage requires source rows.');
  for (const [index, row] of coveredRows.entries()) {
    const source = conversation.sourceRows[index];
    if (source !== row && (!source || canonicalJson(source) !== canonicalJson(row))) {
      if (!conversation.sourceRows.some((candidate) => candidate.id === row.id))
        throw new Error(`Covered row '${row.id}' is not a source row of the current conversation.`);
      throw new Error('Covered rows are not one exact contiguous canonical source prefix.');
    }
  }
  if (!conversation.safeSourcePrefixEnds.includes(coveredRows.length))
    throw new Error(
      'Compaction coverage would split a provider bundle or omit a complete settled exchange.',
    );
}

export function validateCompactedHistorySuccessor(args: {
  readonly source: ValidatedConversation;
  readonly sourceVersion: number;
  readonly successor: CompactedHistory;
  readonly coveredRows: readonly AgentMessage[];
}): void {
  const { source, successor } = args;
  validateAtomicCoveredSourcePrefix(source, args.coveredRows);
  const expected = deriveContext(source, args.coveredRows, args.sourceVersion);
  if (canonicalJson(expected.protectedPrompts) !== canonicalJson(successor.protectedPrompts))
    throw new Error(
      'Successor protected prompts do not exactly derive from the source protection selection.',
    );
  if (canonicalJson(expected.requiredModelFacts) !== canonicalJson(successor.requiredModelFacts))
    throw new Error(
      'Successor required model facts do not match the newest covered canonical occurrences.',
    );
}

function deriveContext(
  source: ValidatedConversation,
  coveredRows: readonly AgentMessage[],
  sourceVersion: number,
) {
  const { protectedPrompts } = selectConversationProtection({
    inherited: source.inheritedContext?.protectedPrompts ?? [],
    rows: source.sourceRows,
    sourceVersion,
    cutoffCount: coveredRows.length,
  });
  const requiredModelFacts = deriveRequiredModelFacts({
    inherited: source.inheritedContext?.requiredModelFacts ?? {
      latestRecovery: null,
      latestContentPolicyRefusal: null,
      latestRecordObservations: [],
    },
    coveredRows,
    source,
  });
  return { protectedPrompts, requiredModelFacts };
}

export function deriveRestartedContext(source: ValidatedConversation): RestartedContext {
  const { protectedPrompts, requiredModelFacts } = deriveContext(
    source,
    source.sourceRows,
    source.segmentVersion,
  );
  return {
    protectedPrompts: [...protectedPrompts],
    requiredModelFacts: { ...requiredModelFacts, latestRecordObservations: [] },
  };
}

export function deriveRequiredModelFacts(args: {
  readonly inherited: RequiredModelFactSlots;
  readonly coveredRows: readonly AgentMessage[];
  readonly source: ValidatedConversation;
}): RequiredModelFactSlots {
  let latestRecovery = args.inherited.latestRecovery;
  let latestContentPolicyRefusal = args.inherited.latestContentPolicyRefusal;
  for (const row of args.coveredRows) {
    if (row.kind === 'model_recovered') {
      validateCoveredRecoveryRow(row);
      latestRecovery = {
        sourceMessageId: row.id,
        activationInputId: row.id.slice(0, -':model-recovered'.length),
      };
    }
    if (row.kind === 'content_policy_refusal') {
      const payload = parseCanonicalContentPolicyRefusal(row.content);
      validateCoveredRefusalRow(args.source, row, payload.source_input_id);
      latestContentPolicyRefusal = { markerId: row.id, activationInputId: payload.source_input_id };
    }
  }
  return {
    latestRecovery,
    latestContentPolicyRefusal,
    latestRecordObservations: deriveLatestRecordObservations(
      args.inherited.latestRecordObservations,
      args.coveredRows,
      args.source.sourceRows,
      args.source.segmentVersion,
    ),
  };
}

function deriveLatestRecordObservations(
  inherited: readonly LatestRecordObservation[],
  rows: readonly AgentMessage[],
  sourceRows: readonly AgentMessage[],
  segmentVersion: number,
): LatestRecordObservation[] {
  const sourceOrdinals = new Map(sourceRows.map((row, index) => [row.id, index]));
  const latest = new Map(
    inherited.map((entry) => [recordObservationKey(entry.observation.observed), entry]),
  );
  for (const row of rows) {
    const rowIndex = sourceOrdinals.get(row.id);
    if (rowIndex === undefined)
      throw new Error('Record observation row is not in its canonical source.');
    for (const observation of row.record_observations ?? []) {
      if (observation.observed.selection_kind !== 'current') continue;
      const key = recordObservationKey(observation.observed);
      // Delete/reinsert preserves actual newest source occurrence order, not revision order.
      latest.delete(key);
      latest.set(key, {
        source: { segmentVersion, rowIndex, messageId: row.id, timestamp: row.timestamp },
        observation,
      });
    }
  }
  return [...latest.values()];
}

function validateCoveredRecoveryRow(row: AgentMessage): void {
  const activationInputId = row.id.slice(0, -':model-recovered'.length);
  if (!row.id.endsWith(':model-recovered') || row.content !== MODEL_RECOVERY_NOTICE_TEXT)
    throw new Error(
      `Covered recovery notice '${row.id}' does not carry the exact canonical recovery warning and identity.`,
    );
  if (!isCanonicalUuid(activationInputId))
    throw new Error(
      `Covered recovery notice '${row.id}' does not name a canonical activation input id.`,
    );
}

function validateCoveredRefusalRow(
  source: ValidatedConversation,
  row: AgentMessage,
  activationInputId: string,
): void {
  if (!isCanonicalUuid(row.id))
    throw new Error('Covered refusal marker does not have a canonical identity.');
  if (!isCanonicalUuid(activationInputId))
    throw new Error(
      `Covered refusal marker '${row.id}' does not name a canonical activation input id.`,
    );
  const round = source.rounds.find((candidate) =>
    candidate.rows.some((candidateRow) => candidateRow.id === row.id),
  );
  if (!round || round.rows.at(-1)!.id !== row.id)
    throw new Error(
      `Covered refusal marker '${row.id}' is not the terminal row of its activation.`,
    );
}

function validateInheritedContext(
  sessionId: ConversationSessionId,
  seed: SuccessorGenesisSeed,
): void {
  const history = 'history' in seed ? seed.history : seed.retained;
  for (const entry of history.requiredModelFacts.latestRecordObservations) {
    if (entry.source.segmentVersion > seed.sourceVersion)
      throw new Error('Compacted record observation source is later than its source segment.');
    const origin = entry.observation.source;
    if (
      (origin.kind === 'read' || origin.kind === 'mutation') &&
      entry.source.messageId !== `${origin.input_id}:tool-result:${origin.tool_call_id}`
    )
      throw new Error('Compacted record observation has mismatched tool source identity.');
  }
  const ids = inheritedNoticeIds(history);
  const keys = new Set<string>();
  let prior: ProtectedPrompt['source'] | null = null;
  for (const entry of history.protectedPrompts) {
    if (entry.message.session_id !== sessionId)
      throw new Error('Inherited protected prompt belongs to another session.');
    if (entry.message.context_policy.kind !== 'content' || entry.message.context_policy.compactable)
      throw new Error('Inherited protected prompt is not protected-capable content.');
    if (ids.has(entry.message.id))
      throw new Error('Inherited protected prompts contain duplicate message ids.');
    ids.add(entry.message.id);
    const key = entry.message.context_policy.compaction_key;
    if (key !== undefined) {
      if (keys.has(key)) throw new Error('Duplicate inherited protection key.');
      keys.add(key);
    }
    if (entry.source.segmentVersion > seed.sourceVersion)
      throw new Error('Inherited protected prompt source is later than its source segment.');
    if (
      prior &&
      (entry.source.segmentVersion < prior.segmentVersion ||
        (entry.source.segmentVersion === prior.segmentVersion &&
          entry.source.rowIndex <= prior.rowIndex))
    )
      throw new Error('Inherited protected prompt coordinates are not strictly ordered.');
    prior = entry.source;
  }
}

function inheritedNoticeIds(context: NonNullable<ValidatedConversation['inheritedContext']>) {
  const ids = new Set<string>();
  const { latestRecovery, latestContentPolicyRefusal } = context.requiredModelFacts;
  if (latestRecovery) ids.add(latestRecovery.sourceMessageId);
  if (latestContentPolicyRefusal) ids.add(latestContentPolicyRefusal.markerId);
  return ids;
}

function validateDisjointRows(
  context: NonNullable<ValidatedConversation['inheritedContext']>,
  rows: readonly AgentMessage[],
) {
  const ids = inheritedNoticeIds(context);
  for (const prompt of context.protectedPrompts) ids.add(prompt.message.id);
  if (rows.some((row) => ids.has(row.id)))
    throw new Error('Inherited message ids must be disjoint from retained canonical rows.');
}

function materializeValidatedConversation(
  state: CanonicalConversationValidationState,
  physicalRows: readonly AgentMessage[],
  seed: SuccessorGenesisSeed | null,
): ValidatedConversation {
  const physical = Object.freeze([...physicalRows]);
  const sourceRows = physical;
  const genesis = seed && 'history' in seed ? seed : null;
  const segmentVersion = seed ? seed.sourceVersion + 1 : 1;
  const inheritedContext = seed && ('history' in seed ? seed.history : seed.retained);
  if (inheritedContext) validateDisjointRows(inheritedContext, sourceRows);
  const preambleEnd = state.rounds[0]?.start ?? sourceRows.length;
  const preamble = Object.freeze(sourceRows.slice(0, preambleEnd));
  const rounds = Object.freeze(
    state.rounds.map((round, index): SourceRound =>
      Object.freeze({
        state: index === state.rounds.length - 1 ? ('open' as const) : ('closed' as const),
        label: round.label,
        activation:
          round.activationOrdinal === null
            ? {
                source: 'compacted_genesis' as const,
                marker_id: round.label,
                input_id: round.activationInputId,
              }
            : { source: 'row' as const, message: sourceRows[round.activationOrdinal]! },
        rows: Object.freeze(sourceRows.slice(round.start, round.end)),
        segments: Object.freeze(
          round.segments.map((segment) =>
            Object.freeze({
              kind: segment.kind,
              rows: Object.freeze(sourceRows.slice(segment.start, segment.end)),
            }),
          ),
        ),
      }),
    ),
  );
  const calls = Object.freeze(
    state.toolCalls.map((call): CanonicalConversationCall =>
      Object.freeze({
        sessionId: state.sessionId,
        sourceInputId: call.sourceInputId,
        toolCallId: call.toolCallId,
        toolName: call.toolName,
        startedAt: sourceRows[call.sourceOrdinal]!.timestamp,
        message: sourceRows[call.sourceOrdinal]!,
        sourceIndex: call.sourceOrdinal,
        physicalIndex: call.physicalOrdinal,
        resultSourceIndex: call.resultOrdinal,
      }),
    ),
  );
  const outstandingCalls = Object.freeze(calls.slice(calls.length - state.pending.length));
  const safeSourcePrefixEnds = Object.freeze(state.safeEnds);
  return Object.freeze({
    segmentVersion,
    latestRestartVersion: genesis ? genesis.latestRestartVersion : seed ? segmentVersion : null,
    inheritedContext,
    sourceSessionId: state.sessionId,
    physicalRows: physical,
    sourceRows,
    preamble,
    rounds,
    safeSourcePrefixEnds,
    calls,
    outstandingCalls,
    compactedGenesis: genesis
      ? Object.freeze({
          id: genesis.id,
          timestamp: genesis.timestamp,
          sourceVersion: genesis.sourceVersion,
          coveredThroughMessageId: genesis.coveredThroughMessageId,
        })
      : null,
    effectiveCompactedHistory: genesis?.history ?? null,
    effectiveRequiredModelFacts: Object.freeze({
      latestRecovery: inheritedContext?.requiredModelFacts.latestRecovery ?? null,
      latestContentPolicyRefusal:
        inheritedContext?.requiredModelFacts.latestContentPolicyRefusal ?? null,
      latestRecordObservations: deriveLatestRecordObservations(
        inheritedContext?.requiredModelFacts.latestRecordObservations ?? [],
        sourceRows,
        sourceRows,
        segmentVersion,
      ),
    }),
  });
}

function checkActivationBoundary(state: ToolTurnState, previous: AgentMessage | undefined): void {
  checkDeclarationBoundary(previous, state);
  if (state.pending.length) throw new Error('Tool turn crosses an inherited activation boundary.');
}

function callCheckpoint(
  row: AgentMessage,
  sourceInputId: string,
  ordinal: number,
): CanonicalToolCallCheckpoint {
  if (row.context_policy.kind !== 'tool_call')
    throw new Error(`Tool call '${row.id}' is missing its tool_call context policy.`);
  return {
    position: row.block_index,
    toolName: row.tool!,
    sourceInputId,
    toolCallId: row.tool_call_id!,
    templateSha256: row.context_policy.template_sha256,
    evidenceMode: row.context_policy.template.evidenceMode,
    sourceOrdinal: ordinal,
    physicalOrdinal: ordinal,
    resultOrdinal: null,
  };
}

function advanceToolTurn(
  state: ToolTurnState,
  row: AgentMessage,
  ordinal: number,
  toolResult: ToolResult | null,
): CanonicalToolCallCheckpoint | undefined {
  if (row.kind === 'tool_call') {
    const identity = loggedToolCallIdentity(row);
    if (!identity || !row.tool || row.context_policy.kind !== 'tool_call')
      throw new Error('Conversation tool call lacks identity or policy.');
    const size = row.context_policy.batch_size;
    if (
      !Number.isInteger(size) ||
      size < 1 ||
      size > MAX_TOOL_BATCH_SIZE ||
      (size > 1 && isExclusiveTool(row.tool, []))
    )
      throw new Error('Conversation contains an invalid tool batch size or mixed terminal call.');
    const input = identity.source_input_id;
    if (!state.pending.length) {
      if (state.inputs.has(input)) throw new Error('Conversation reuses a tool turn source input.');
      state.inputs.add(input);
      state.declaringSize = size;
    }
    if (
      size !== state.declaringSize ||
      row.block_index !== state.pending.length ||
      (state.pending.length && state.pending[0]!.sourceInputId !== input)
    )
      throw new Error(
        'Conversation contains a late, out-of-order or inconsistent tool declaration.',
      );
    const call = callCheckpoint(row, input, ordinal);
    state.pending.push(call);
    if (state.pending.length === size) state.declaringSize = 0;
    return call;
  }
  if (state.declaringSize) throw new Error('Conversation contains an incomplete tool declaration.');
  if (row.kind === 'tool_result') {
    if (row.context_policy.kind !== 'tool_result')
      throw new Error(`Tool result '${row.id}' is missing its tool_result context policy.`);
    const identity = loggedToolResultIdentity(row);
    const call = state.pending.shift();
    if (
      !call ||
      call.toolName !== row.tool ||
      call.sourceInputId !== identity?.source_input_id ||
      call.toolCallId !== identity.tool_call_id ||
      call.position !== row.block_index
    )
      throw new Error(
        'Conversation tool result has no matching earlier call with the same identity, position and tool name in request order.',
      );
    const policy = row.context_policy;
    if (policy.call_policy_sha256 !== call.templateSha256)
      throw new Error(
        `Tool result '${row.id}' does not commit to its call's policy template hash.`,
      );
    // A logged result identity exists only for the tool_result kind parsed in this reduction.
    const result = toolResult!;
    validateToolResultSemantics(row, result);
    if (result.success) {
      const expected = call.evidenceMode;
      if (policy.evidence.kind !== expected)
        throw new Error(
          `Successful tool result '${row.id}' must carry exactly its call's declared '${expected}' evidence.`,
        );
    } else if (policy.evidence.kind !== 'none') {
      throw new Error(`Failed tool result '${row.id}' must carry none evidence.`);
    }
    call.resultOrdinal = ordinal;
  } else if (state.pending.length) {
    throw new Error('Conversation contains a non-final unmatched tool turn.');
  } else if (row.kind === 'text' && row.provider_projection) {
    const input = row.provider_projection.source_input_id;
    if (state.inputs.has(input))
      throw new Error('Conversation reuses a provider turn source input.');
    state.inputs.add(input);
  }
  return undefined;
}

function validateToolResultSemantics(row: AgentMessage, result: ToolResult): void {
  try {
    if (result.success && row.tool === 'view_image') {
      if (result.content?.length !== 1 || result.content[0]?.type !== 'image')
        throw new Error('Successful view_image requires exactly one image block.');
      assertViewImageResult(result.data, result.content[0].image);
    }
    if (
      result.success &&
      result.content?.some((block) => block.type === 'image') &&
      row.context_policy.kind === 'tool_result' &&
      row.context_policy.settlement_origin !== 'executed'
    )
      throw new Error('Only executed successful results can select images.');
  } catch (error) {
    throw malformedToolContent(row, error);
  }
}

function validateToolCallOrParseResult(row: AgentMessage): ToolResult | null {
  if (row.kind === 'tool_call') {
    if (row.role !== 'assistant') throw new Error(`Tool call '${row.id}' must use assistant role.`);
    let embedded: ReturnType<typeof parseToolCallMessageForModel>;
    try {
      embedded = parseToolCallMessageForModel(JSON.parse(row.content));
    } catch (error) {
      throw malformedToolContent(row, error);
    }
    if (embedded.id !== row.tool_call_id || embedded.name !== row.tool)
      throw new Error(`Tool call '${row.id}' embedded identity does not match row metadata.`);
    return null;
  }
  if (row.kind === 'tool_result') {
    if (row.role !== 'tool') throw new Error(`Tool result '${row.id}' must use tool role.`);
    try {
      return ToolResultSchema.parse(JSON.parse(row.content));
    } catch (error) {
      throw malformedToolContent(row, error);
    }
  }
  return null;
}

function validateActivationOpenMarker(
  sourceSessionId: ConversationSessionId,
  message: AgentMessage,
): boolean {
  if (message.kind !== 'activity') return false;
  return parseActivationOpenPayload(message.content, sourceSessionId, message.timestamp) !== null;
}

function isCanonicalUuid(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
  );
}

function malformedToolContent(row: AgentMessage, error: unknown): Error {
  const detail = error instanceof Error ? error.message : String(error);
  return new Error(
    row.kind === 'tool_call'
      ? `Tool call '${row.id}' has malformed embedded content: ${detail}`
      : `Tool result '${row.id}' has malformed content: ${detail}`,
  );
}
