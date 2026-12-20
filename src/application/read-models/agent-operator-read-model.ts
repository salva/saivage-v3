import {
  AgentConversationResponseSchema,
  AgentCurrentInstructionsResponseSchema,
  AgentDetailResponseSchema,
  AgentListResponseSchema,
  AgentSessionSummarySchema,
  CardAgentSessionsResponseSchema,
  ConversationVersionContentResponseSchema,
  ConversationVersionListResponseSchema,
  throwIfPublicationOutcomeUnknown,
  ToolResultSchema,
  type AgentSessionSummary,
  type OperatorApiQuery,
} from '../../contracts/index.js';
import {
  ConversationHistoricalVersionNotFoundError,
  ConversationHistoricalVersionUnavailableError,
  readConversationCatalog,
  readHistoricalConversationSegment,
  listCards,
  readCard,
  readCommittedCardCurrent,
} from '../../persistence/index.js';
import {
  ConversationCursorNotFoundError,
  ConversationSegmentChangedError,
  foldConversation,
  readConversationNavigation,
  foldHistoricalConversationRows,
  segmentContext,
  segmentTimeline,
  coveredRequiredFactRows,
} from './agent-conversation-read-model.js';
import {
  cardAgentSessionId,
  conversationSessionIdentity,
  globalAgentSessionId,
  type ConversationSessionId,
} from '../../schemas/index.js';
import type { CardId } from '../../schemas/index.js';
import type { CompiledProjectWorkflows } from '../../runtime/runtime-api.js';
import type { ExecutingLlmSnapshot } from '../../runtime/runtime-api.js';
import { describeNodeResultContract } from '../../runtime/runtime-api.js';
import { createPromptTemplateRegistry } from '../../utils/prompt-api.js';
import { formatVocabularySnippet } from '../../tools/prompt-api.js';
import { readConversationImageBytes } from '../../persistence/session-api.js';

export class ConversationImageNotFoundError extends Error {}
export class ConversationImageSegmentChangedError extends Error {}

export class AgentSessionNotFoundError extends Error {}
export class CardAgentScopeNotFoundError extends Error {}
export class AgentCurrentStateUnavailableError extends Error {
  constructor(
    readonly resource: 'card' | 'conversation',
    readonly ownerId: string,
    options?: ErrorOptions,
  ) {
    super(`Current ${resource} state for '${ownerId}' is unavailable.`, options);
  }
}

export class AgentOperatorReadModelService {
  constructor(
    private readonly projectRoot: string,
    private readonly workflows: CompiledProjectWorkflows,
    private readonly captureExecutingLlmSnapshots: () => ReadonlyMap<
      ConversationSessionId,
      ExecutingLlmSnapshot
    >,
  ) {}

  listSessions() {
    const snapshots = this.captureExecutingLlmSnapshots();
    if (
      this.workflows.selectedGlobalParticipants.get(this.workflows.analyst.name)?.agent !==
        this.workflows.analyst ||
      this.workflows.analyst.session !== 'global'
    )
      throw new AgentSessionNotFoundError(
        `Agent session '${globalAgentSessionId(this.workflows.analyst.name)}' not found.`,
      );
    const candidates: ConversationSessionId[] = [
      ...this.workflows.selectedGlobalParticipants.values(),
    ].map(({ agent }) => globalAgentSessionId(agent.name));
    for (const card of listCards(this.projectRoot))
      candidates.push(...this.cardCandidates(card.id, card.type));
    if (new Set(candidates).size !== candidates.length)
      throw new Error('Agent session candidate identities must be unique.');
    const sessions: AgentSessionSummary[] = [];
    for (const id of candidates) {
      const summary = this.catalogSummary(id, snapshots);
      if (summary) sessions.push(summary);
    }
    sessions.sort((a, b) => a.id.localeCompare(b.id));
    return AgentListResponseSchema.parse({ sessions });
  }

  listCardSessions(cardId: CardId) {
    const snapshots = this.captureExecutingLlmSnapshots();
    const card = readCard(this.projectRoot, cardId);
    if (!card) throw new CardAgentScopeNotFoundError(`Card '${cardId}' not found.`);
    return CardAgentSessionsResponseSchema.parse({
      card_id: cardId,
      sessions: this.summaries(this.cardCandidates(cardId, card.type), snapshots),
    });
  }

  getSession(sessionId: ConversationSessionId) {
    const snapshots = this.captureExecutingLlmSnapshots();
    this.admitSession(sessionId);
    const summary = this.summary(sessionId, snapshots);
    if (!summary) throw new AgentSessionNotFoundError(`Agent session '${sessionId}' not found.`);
    const wait = snapshots.get(sessionId)?.providerWait;
    return AgentDetailResponseSchema.parse({
      session: summary,
      provider_wait: wait
        ? {
            purpose: wait.purpose,
            reason: wait.reason,
            reevaluate_at: wait.reevaluateAt,
            outage:
              wait.outage === null
                ? null
                : {
                    attempts: wait.outage.attempts,
                    elapsed_ms: wait.outage.elapsedMs,
                    last_failure: wait.outage.lastFailure,
                    eligible_at: wait.outage.eligibleAt,
                  },
          }
        : null,
    });
  }

  getConversation(
    sessionId: ConversationSessionId,
    query: OperatorApiQuery<'agents.conversation'> = {},
  ) {
    this.admitSession(sessionId);
    try {
      const conversation = foldConversation(
        this.projectRoot,
        sessionId,
        query.since === undefined
          ? {}
          : {
              segmentVersion: query.segment_version,
              segmentId: query.segment_id,
              since: query.since,
            },
      );
      const { segmentContext: context, timeline } = conversation;
      if (
        query.since === undefined &&
        timeline &&
        timeline.retained_entry_count + timeline.notice_ids.length > conversation.entries.length
      )
        throw new Error('Conversation timeline exceeds the current segment.');
      return AgentConversationResponseSchema.parse({
        session_id: conversation.sessionId,
        segment_id: conversation.segmentId,
        segment_version: conversation.segmentVersion,
        segment_context: context && { ...context, timeline },
        entries: conversation.entries,
        cursor: {
          segment_id: conversation.segmentId,
          segment_version: conversation.segmentVersion,
          message_id: conversation.cursor,
        },
      });
    } catch (error) {
      throwIfPublicationOutcomeUnknown(error);
      if (error instanceof ConversationHistoricalVersionNotFoundError)
        throw new AgentSessionNotFoundError(`Agent session '${sessionId}' not found.`);
      if (
        error instanceof ConversationSegmentChangedError ||
        error instanceof ConversationCursorNotFoundError
      )
        throw error;
      throw new AgentCurrentStateUnavailableError('conversation', sessionId, { cause: error });
    }
  }
  getCurrentInstructions(sessionId: ConversationSessionId) {
    const resolved = this.resolveSessionScope(sessionId);
    const { agentName } = conversationSessionIdentity(sessionId);
    const templates = createPromptTemplateRegistry(this.workflows);
    const bindings =
      resolved.kind === 'global'
        ? [
            {
              kind: 'global' as const,
              instructions: templates.render({ kind: 'global-agent' }, agentName, {
                vocabularySnippet: formatVocabularySnippet(this.workflows.cardTypeVocabulary),
              }).text,
            },
          ]
        : [...resolved.workflow.states].flatMap(([nodeId, state]) =>
            state.kind === 'node' &&
            state.execution.kind === 'agent' &&
            state.execution.agent.session === 'card' &&
            state.execution.agent.name === agentName
              ? [
                  {
                    kind: 'workflow_node' as const,
                    node_id: state.nodeId,
                    instructions: templates.render(
                      { kind: 'workflow-agent', cardType: resolved.workflow.cardType },
                      agentName,
                      {
                        contractDescription: describeNodeResultContract(resolved.workflow, nodeId),
                      },
                    ).text,
                  },
                ]
              : [],
          );
    return AgentCurrentInstructionsResponseSchema.parse({
      session_id: sessionId,
      basis: 'server_loaded_configuration',
      scope: resolved.scope,
      bindings,
    });
  }
  admitConversationCatalog(sessionId: ConversationSessionId) {
    const ownership = this.admitSession(sessionId);
    try {
      return Object.freeze({ ...readConversationCatalog(this.projectRoot, sessionId), ownership });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        throw new AgentSessionNotFoundError(`Agent session '${sessionId}' not found.`);
      throw new AgentCurrentStateUnavailableError('conversation', sessionId, { cause: error });
    }
  }

  listConversationVersions(sessionId: ConversationSessionId) {
    const catalog = this.admitConversationCatalog(sessionId);
    const versions = catalog.versions.map((entry) => ({
      entry_id: entry.entry_id,
      version: entry.version,
      published_at: entry.created_at,
      genesis_kind: entry.genesis.kind,
      source_version: entry.genesis.kind === 'compacted' ? entry.genesis.source_version : null,
    }));
    return ConversationVersionListResponseSchema.parse({
      session_id: sessionId,
      versions,
      total: versions.length,
    });
  }
  getConversationVersion(sessionId: ConversationSessionId, version: number) {
    this.admitSession(sessionId);
    let segment;
    try {
      segment = readHistoricalConversationSegment(this.projectRoot, sessionId, version);
    } catch (error) {
      throwIfPublicationOutcomeUnknown(error);
      if (
        error instanceof ConversationHistoricalVersionNotFoundError ||
        error instanceof ConversationHistoricalVersionUnavailableError
      )
        throw error;
      throw new AgentCurrentStateUnavailableError('conversation', sessionId, { cause: error });
    }
    const context = segmentContext(segment.genesis);
    return ConversationVersionContentResponseSchema.parse({
      session_id: sessionId,
      version,
      entry_id: segment.entry.entry_id,
      published_at: segment.entry.created_at,
      segment_context: context && { ...context, timeline: segmentTimeline(segment, []) },
      entries: foldHistoricalConversationRows(segment.rows),
    });
  }

  async getConversationImage(
    sessionId: ConversationSessionId,
    locator: OperatorApiQuery<'agents.conversationImage'>,
  ) {
    this.admitSession(sessionId);
    let segment;
    try {
      segment = readHistoricalConversationSegment(
        this.projectRoot,
        sessionId,
        locator.segment_version,
      );
    } catch (error) {
      throwIfPublicationOutcomeUnknown(error);
      if (
        error instanceof ConversationHistoricalVersionNotFoundError ||
        error instanceof ConversationHistoricalVersionUnavailableError
      )
        throw error;
      throw new AgentCurrentStateUnavailableError('conversation', sessionId, { cause: error });
    }
    if (segment.entry.entry_id !== locator.segment_id)
      throw new ConversationImageSegmentChangedError();
    const row = [...coveredRequiredFactRows(segment), ...segment.rows].find(
      (row) => row.id === locator.message_id,
    );
    if (
      !row ||
      row.kind !== 'tool_result' ||
      row.context_policy.kind !== 'tool_result' ||
      row.context_policy.settlement_origin !== 'executed'
    )
      throw new ConversationImageNotFoundError();
    const result = ToolResultSchema.parse(JSON.parse(row.content));
    const part = result.success ? result.content?.[locator.content_index] : undefined;
    if (!part || part.type !== 'image' || part.image.id !== locator.image_id)
      throw new ConversationImageNotFoundError();
    const sourceSession = segment.conversation.sourceSessionId;
    if (sourceSession === null) throw new Error('Selected image has no canonical source session.');
    try {
      return await readConversationImageBytes(this.projectRoot, sourceSession, part.image);
    } catch (error) {
      throwIfPublicationOutcomeUnknown(error);
      const code = (error as NodeJS.ErrnoException).code;
      throw new ConversationHistoricalVersionUnavailableError(
        locator.segment_version,
        code === 'ENOENT' ? 'missing' : code ? 'io_error' : 'corrupt',
      );
    }
  }

  readCurrentSegmentTail(sessionId: ConversationSessionId, lastN: number) {
    return this.readCurrentSelection(sessionId, () => {
      const { timeline: _timeline, ...tail } = foldConversation(this.projectRoot, sessionId, {
        lastN,
      });
      return tail;
    });
  }

  readCurrentNavigation(
    sessionId: ConversationSessionId,
    query: Parameters<typeof readConversationNavigation>[2],
  ) {
    return this.readCurrentSelection(sessionId, () =>
      readConversationNavigation(this.projectRoot, sessionId, query),
    );
  }

  private readCurrentSelection<T>(sessionId: ConversationSessionId, read: () => T) {
    const snapshots = this.captureExecutingLlmSnapshots();
    const catalog = this.admitConversationCatalog(sessionId);
    const identity = conversationSessionIdentity(sessionId);
    const ownership = catalog.ownership;
    const snapshot = snapshots.get(sessionId);
    const session = AgentSessionSummarySchema.parse({
      id: sessionId,
      agent_name: identity.agentName,
      session_scope: identity.cardId === null ? 'global' : 'card',
      card_id: identity.cardId,
      started_at: catalog.createdAt,
      status: snapshot ? 'active' : 'inactive',
      activity: snapshot ? 'busy' : 'idle',
      compaction: projectCompaction(snapshot),
    });
    if (catalog.currentVersion === null) return { kind: 'empty' as const, ownership, session };
    try {
      return {
        kind: 'populated' as const,
        ownership,
        session,
        conversation: read(),
      };
    } catch (error) {
      throwIfPublicationOutcomeUnknown(error);
      throw new AgentCurrentStateUnavailableError('conversation', sessionId, { cause: error });
    }
  }

  private cardCandidates(
    cardId: CardId,
    type: Parameters<CompiledProjectWorkflows['cardTypes']['get']>[0],
  ): ConversationSessionId[] {
    const workflow = this.workflows.cardTypes.get(type);
    if (!workflow) throw new Error(`No compiled workflow for '${type}'.`);
    const names = [...workflow.cardSessionAgentNames].sort();
    return names.map((name) => cardAgentSessionId(name, cardId));
  }

  private admitSession(sessionId: ConversationSessionId): 'active' | 'retained_tombstone' {
    const { scope } = this.resolveSessionScope(sessionId);
    return scope.kind === 'global' ? 'active' : scope.ownership;
  }

  private resolveSessionScope(sessionId: ConversationSessionId) {
    const identity = conversationSessionIdentity(sessionId);
    if (identity.cardId === null) {
      const participant = this.workflows.selectedGlobalParticipants.get(identity.agentName);
      if (
        !participant ||
        participant.agent.session !== 'global' ||
        sessionId !== globalAgentSessionId(participant.agent.name)
      )
        throw new AgentSessionNotFoundError(`Agent session '${sessionId}' not found.`);
      return { kind: 'global' as const, scope: { kind: 'global' as const } };
    }
    let cardResult;
    try {
      cardResult = readCommittedCardCurrent(this.projectRoot, identity.cardId);
    } catch (error) {
      throwIfPublicationOutcomeUnknown(error);
      throw new AgentCurrentStateUnavailableError('card', identity.cardId, { cause: error });
    }
    if (cardResult.kind === 'card-not-found')
      throw new AgentSessionNotFoundError(`Agent session '${sessionId}' not found.`);
    const head = cardResult.value.artifact;
    const card = head.kind === 'card-version' ? head.card : head.final_card;
    const workflow = this.workflows.cardTypes.get(card.type);
    if (!workflow) throw new Error(`No compiled workflow for '${card.type}'.`);
    if (!workflow.cardSessionAgentNames.has(identity.agentName))
      throw new AgentSessionNotFoundError(`Agent session '${sessionId}' not found.`);
    return {
      kind: 'card' as const,
      scope: {
        kind: 'card' as const,
        card_id: identity.cardId,
        card_type: card.type,
        ownership:
          head.kind === 'card-tombstone' ? ('retained_tombstone' as const) : ('active' as const),
      },
      workflow,
    };
  }

  private summaries(
    candidates: readonly ConversationSessionId[],
    snapshots: ReadonlyMap<ConversationSessionId, ExecutingLlmSnapshot>,
  ): AgentSessionSummary[] {
    if (new Set(candidates).size !== candidates.length)
      throw new Error('Agent session candidate identities must be unique.');
    return candidates
      .flatMap((id) => {
        const summary = this.summary(id, snapshots);
        return summary ? [summary] : [];
      })
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  private catalogSummary(
    sessionId: ConversationSessionId,
    snapshots: ReadonlyMap<ConversationSessionId, ExecutingLlmSnapshot>,
  ): AgentSessionSummary | null {
    let catalog;
    try {
      catalog = readConversationCatalog(this.projectRoot, sessionId);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw new AgentCurrentStateUnavailableError('conversation', sessionId, { cause: error });
    }
    if (catalog.currentVersion === null) return null;
    const identity = conversationSessionIdentity(sessionId);
    const snapshot = snapshots.get(sessionId);
    return AgentSessionSummarySchema.parse({
      id: sessionId,
      agent_name: identity.agentName,
      session_scope: identity.cardId === null ? 'global' : 'card',
      card_id: identity.cardId,
      started_at: catalog.createdAt,
      status: snapshot ? 'active' : 'inactive',
      activity: snapshot ? 'busy' : 'idle',
      compaction: projectCompaction(snapshot),
    });
  }

  private summary(
    sessionId: ConversationSessionId,
    snapshots: ReadonlyMap<ConversationSessionId, ExecutingLlmSnapshot>,
  ): AgentSessionSummary | null {
    this.admitSession(sessionId);
    return this.catalogSummary(sessionId, snapshots);
  }
}

function projectCompaction(snapshot: ExecutingLlmSnapshot | undefined) {
  const progress = snapshot?.compaction;
  return progress
    ? {
        strategy: progress.strategy,
        started_at: progress.startedAt,
        folds_done: progress.foldsDone,
        fold_in_flight: progress.foldInFlight,
      }
    : null;
}
