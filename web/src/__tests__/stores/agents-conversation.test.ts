import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import type { AgentConversationEntry, AgentSession } from '../../api/types';
import { DURABLE_PRIMARY_CONTENT_POLICY } from '../../api/contracts';
import { useAgentStore } from '../../stores/agents';

vi.mock('../../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/client')>()),
  listAgentSessions: vi.fn(),
  getAgentSession: vi.fn(),
  getCardAgentSessions: vi.fn(),
  getAgentConversation: vi.fn(),
  getAgentConversationVersion: vi.fn(),
  getAgentLlmExchange: vi.fn(),
}));

import {
  OperatorApiError,
  getAgentConversation,
  getAgentConversationVersion,
  getAgentLlmExchange,
  getAgentSession,
  getCardAgentSessions,
  listAgentSessions,
} from '../../api/client';

const S1 = 'agent:planner:project' as const;
const S2 = 'agent:reviewer:project' as const;
const session: AgentSession = {
  id: S1,
  agent_name: 'planner',
  session_scope: 'card',
  compaction: null,
  card_id: 'project',
  started_at: '2026-01-01T00:00:00.000Z',
  status: 'active',
  activity: 'busy',
};
const reviewerSession: AgentSession = {
  ...session,
  id: S2,
  agent_name: 'reviewer',
  status: 'inactive',
  activity: 'idle',
};
const analystSession: AgentSession = {
  id: 'agent:analyst:global',
  agent_name: 'analyst',
  session_scope: 'global',
  compaction: null,
  card_id: null,
  started_at: '2026-01-01T00:00:00.000Z',
  status: 'inactive',
  activity: 'idle',
};
const entry = {
  id: 'm1',
  session_id: S1,
  role: 'assistant',
  kind: 'text',
  content: 'hello',
  context_policy: DURABLE_PRIMARY_CONTENT_POLICY,
  round_id: 'r-assistant-00000000000000000000000000000001',
  message_index: 0,
  block_index: 0,
  timestamp: '2026-01-01T00:00:01.000Z',
} as const;
const exchange = { provider: 'provider-one' } as any;
const listDenied = () => new OperatorApiError('agents.list', 401, { error: 'Unauthorized', statusCode: 401 });

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function conversation(entries: AgentConversationEntry[] = [entry], cursor = entries.at(-1)?.id ?? null) {
  return { session_id: S1, segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1, segment_context: null, entries, cursor: { segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1, message_id: cursor } };
}

describe('useAgentStore singular agent resource ownership', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    vi.mocked(listAgentSessions).mockReset();
    vi.mocked(getAgentSession).mockReset();
    vi.mocked(getCardAgentSessions).mockReset();
    vi.mocked(getAgentConversation).mockReset();
    vi.mocked(getAgentConversationVersion).mockReset();
    vi.mocked(getAgentLlmExchange).mockReset();
    vi.mocked(getAgentSession).mockResolvedValue({ session, provider_wait: null });
  });

  it('treats an accepted empty baseline as loaded and preserves it on refresh failure', async () => {
    vi.mocked(listAgentSessions)
      .mockResolvedValueOnce({ sessions: [] })
      .mockRejectedValueOnce(new Error('refresh failed'));
    const store = useAgentStore();
    await store.fetchSessions();
    const refresh = store.fetchSessions();
    expect(store.sessionsRefreshing).toBe(true);
    await expect(refresh).rejects.toThrow('refresh failed');
    expect(store.sessions).toEqual([]);
    expect(store.sessionsLoaded).toBe(true);
    expect(store.sessionsError).toBeNull();
    expect(store.sessionsRefreshError).toBe('refresh failed');
  });

  it('exposes accepted response metadata and reads explicit current-equal versions without changing the current reader', async () => {
    const store = useAgentStore();
    const owner = store.beginConversationSelection(S1);
    vi.mocked(getAgentConversation).mockResolvedValue(conversation([]));
    await store.fetchConversation(owner);
    expect(store.conversationPage?.segment_version).toBe(1);
    vi.mocked(getAgentConversationVersion).mockResolvedValue({ session_id: S1, version: 1, entry_id: '11111111-1111-4111-8111-111111111111', published_at: entry.timestamp, segment_context: null, entries: [entry] });
    await store.selectConversationVersion(owner, 1);
    expect(getAgentConversationVersion).toHaveBeenCalledWith(S1, 1, expect.any(AbortSignal));
    expect(store.selectedConversationVersion?.entries).toEqual([entry]);
    expect(store.entries).toEqual([]);
    await store.selectConversationVersion(owner, null);
    expect(store.selectedConversationVersion).toBeNull();
    expect(store.conversationPage?.segment_version).toBe(1);
  });

  it('keeps inventory, conversation, and exchange request state independent', async () => {
    const list = deferred<{ sessions: AgentSession[] }>();
    const detail = deferred<{ session: AgentSession; provider_wait: null }>();
    const transcript = deferred<ReturnType<typeof conversation>>();
    const raw = deferred<any>();
    vi.mocked(listAgentSessions).mockReturnValue(list.promise);
    vi.mocked(getAgentSession).mockReturnValue(detail.promise);
    vi.mocked(getAgentConversation).mockReturnValue(transcript.promise);
    vi.mocked(getAgentLlmExchange).mockReturnValue(raw.promise);
    const store = useAgentStore();
    const conversationToken = store.beginConversationSelection(S1);
    const exchangeToken = store.beginLlmExchangeSelection(S1);
    const requests = [
      store.fetchSessions(),
      store.fetchConversation(conversationToken),
      store.selectedDetailHint(conversationToken, null, 'lease'),
      store.fetchLlmExchange(exchangeToken),
    ];
    expect(store.sessionsLoading).toBe(true);
    expect(store.conversationLoading).toBe(true);
    expect(store.llmExchangeLoading).toBe(true);
    list.resolve({ sessions: [session] });
    detail.resolve({ session, provider_wait: null });
    transcript.resolve(conversation());
    raw.resolve({ session_id: S1, exchange });
    await Promise.all(requests);
    expect(store.currentSession).toEqual(session);
    expect(store.entries).toEqual([entry]);
    expect(store.currentLlmExchange).toEqual(exchange);
  });

  it('aborts a superseded inventory request and ignores its late completion', async () => {
    const oldRequest = deferred<{ sessions: AgentSession[] }>();
    let oldSignal: AbortSignal | undefined;
    vi.mocked(listAgentSessions)
      .mockImplementationOnce((signal) => {
        oldSignal = signal;
        return oldRequest.promise;
      })
      .mockResolvedValueOnce({ sessions: [reviewerSession] });
    const store = useAgentStore();
    const oldFetch = store.fetchSessions();
    await store.fetchSessions();
    expect(oldSignal?.aborted).toBe(true);
    oldRequest.resolve({ sessions: [session] });
    await expect(oldFetch).resolves.toBe(false);
    expect(store.sessions.map(({ id }) => id)).toEqual([S2]);
  });

  it('ignores a superseded 401 and its finalizer while the new inventory is pending', async () => {
    const old = deferred<{ sessions: AgentSession[] }>();
    const next = deferred<{ sessions: AgentSession[] }>();
    vi.mocked(listAgentSessions).mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
    const store = useAgentStore();
    const obsolete = store.fetchSessions();
    const current = store.fetchSessions();
    expect(vi.mocked(listAgentSessions).mock.calls[0][0]?.aborted).toBe(true);
    old.reject(listDenied());
    await expect(obsolete).resolves.toBe(false);
    expect(store.sessionsLoading).toBe(true);
    expect(store.sessionsUnauthorized).toBe(false);
    expect(store.sessionsError).toBeNull();
    next.resolve({ sessions: [reviewerSession] });
    await expect(current).resolves.toBe(true);
    expect(store.sessionsLoading).toBe(false);
    expect(store.sessions).toEqual([reviewerSession]);
  });

  it('replaces denial with ordinary list failure even when its text suggests denial', async () => {
    const denied = listDenied();
    const ordinary = new Error('Unauthorized');
    vi.mocked(listAgentSessions).mockRejectedValueOnce(denied).mockRejectedValueOnce(ordinary);
    const store = useAgentStore();
    await expect(store.fetchSessions()).rejects.toBe(denied);
    const retry = store.fetchSessions();
    expect(store.sessionsUnauthorized).toBe(true);
    await expect(retry).rejects.toBe(ordinary);
    expect(store.sessionsUnauthorized).toBe(false);
    expect(store.sessionsError).toBe(ordinary.message);
    expect(store.sessionsRefreshError).toBeNull();
  });

  it('allows scoped updates after denial but only a full baseline, even empty, clears it', async () => {
    const denied = listDenied();
    vi.mocked(listAgentSessions).mockRejectedValueOnce(denied).mockResolvedValueOnce({ sessions: [] });
    vi.mocked(getCardAgentSessions).mockResolvedValueOnce({ card_id: 'project', sessions: [session] });
    const store = useAgentStore();
    await expect(store.fetchSessions()).rejects.toBe(denied);
    await store.reconcileMembership({ t: 'invalidate', resource: 'agent-membership', scope: 'card', card_id: 'project' });
    expect(store.sessions).toEqual([session]);
    expect(store.sessionsLoaded).toBe(false);
    expect(store.sessionsUnauthorized).toBe(true);
    expect(store.sessionsError).toBe(denied.message);
    const baseline = store.reconcileMembership(null);
    expect(store.sessionsLoading).toBe(true);
    expect(store.sessionsRefreshing).toBe(false);
    await baseline;
    expect(store.sessions).toEqual([]);
    expect(store.sessionsLoaded).toBe(true);
    expect(store.sessionsUnauthorized).toBe(false);
    expect(store.sessionsError).toBeNull();
    expect(store.sessionsRefreshError).toBeNull();
  });

  it.each([false, true])('release immediately clears ownership and feedback (loaded: %s)', async (loaded) => {
    const pending = deferred<{ sessions: AgentSession[] }>();
    const store = useAgentStore();
    if (loaded) {
      vi.mocked(listAgentSessions).mockResolvedValueOnce({ sessions: [session] });
      await store.fetchSessions();
    }
    const denied = listDenied();
    vi.mocked(listAgentSessions).mockRejectedValueOnce(denied).mockReturnValueOnce(pending.promise);
    await expect(store.fetchSessions()).rejects.toBe(denied);
    const request = store.fetchSessions();
    expect(store.sessionsUnauthorized).toBe(true);
    expect(store.sessionsRefreshing).toBe(loaded);
    expect(store.sessionsLoading).toBe(!loaded);
    store.releaseSessions();
    expect(vi.mocked(listAgentSessions).mock.lastCall?.[0]?.aborted).toBe(true);
    expect(store.sessionsLoading).toBe(false);
    expect(store.sessionsRefreshing).toBe(false);
    expect(store.sessionsLoaded).toBe(false);
    expect(store.sessions).toEqual([]);
    expect(store.sessionsError).toBeNull();
    expect(store.sessionsRefreshError).toBeNull();
    expect(store.sessionsUnauthorized).toBe(false);
    if (loaded) pending.reject(denied);
    else pending.resolve({ sessions: [session] });
    await expect(request).resolves.toBe(false);
    expect(store.sessionsUnauthorized).toBe(false);
    expect(store.sessionsLoaded).toBe(false);
    expect(store.sessions).toEqual([]);
    vi.mocked(getAgentSession).mockResolvedValueOnce({ session: analystSession, provider_wait: null });
    await store.reconcileMembership({ t: 'invalidate', resource: 'agent-membership', scope: 'global-session', session_id: 'agent:analyst:global' });
    expect(store.sessions).toEqual([analystSession]);
  });

  it('replaces only the affected card partition and removes it on authoritative 404', async () => {
    vi.mocked(listAgentSessions).mockResolvedValue({ sessions: [session] });
    vi.mocked(getCardAgentSessions)
      .mockResolvedValueOnce({ card_id: 'project', sessions: [reviewerSession] })
      .mockRejectedValueOnce(new OperatorApiError('agents.cardSessions', 404, { error: 'Card not found', cardId: 'project' }));
    const store = useAgentStore();
    await store.fetchSessions();
    const frame = {
      t: 'invalidate',
      resource: 'agent-membership',
      scope: 'card',
      card_id: 'project',
    } as const;
    await store.reconcileMembership(frame);
    expect(store.sessions).toEqual([reviewerSession]);
    await store.reconcileMembership(frame);
    expect(store.sessions).toEqual([]);
    expect(listAgentSessions).toHaveBeenCalledTimes(1);
  });

  it('retains strict pairs through baseline, card, and global partition replacement', async () => {
    vi.mocked(listAgentSessions).mockResolvedValue({ sessions: [session, analystSession] });
    vi.mocked(getCardAgentSessions).mockResolvedValue({ card_id: 'project', sessions: [reviewerSession] });
    vi.mocked(getAgentSession).mockResolvedValue({ session: { ...analystSession, status: 'active', activity: 'busy' }, provider_wait: null });
    const store = useAgentStore();
    await store.fetchSessions();
    expect(store.sessions).toEqual(expect.arrayContaining([session, analystSession]));
    await store.reconcileMembership({ t: 'invalidate', resource: 'agent-membership', scope: 'card', card_id: 'project' });
    expect(store.sessions).toContainEqual(reviewerSession);
    await store.reconcileMembership({ t: 'invalidate', resource: 'agent-membership', scope: 'global-session', session_id: 'agent:analyst:global' });
    expect(store.sessions).toContainEqual(expect.objectContaining({ id: 'agent:analyst:global', status: 'active', activity: 'busy' }));
  });

  it('retains accepted transcript data and records only a same-session refresh error', async () => {
    vi.mocked(getAgentConversation)
      .mockResolvedValueOnce(conversation())
      .mockRejectedValueOnce(new Error('conversation refresh failed'));
    const store = useAgentStore();
    const token = store.beginConversationSelection(S1);
    await store.selectedDetailHint(token, null, 'lease');
    await store.fetchConversation(token);
    const refresh = store.refetchConversation(token);
    expect(store.conversationRefreshing).toBe(true);
    await expect(refresh).rejects.toThrow('conversation refresh failed');
    expect(store.entries).toEqual([entry]);
    expect(store.conversationError).toBeNull();
    expect(store.conversationRefreshError).toBe('conversation refresh failed');
  });

  it('classifies initial and refresh 401 separately and clears authorization on success and selection reset', async () => {
    const unauthorized = new OperatorApiError('agents.conversation', 401, {
      statusCode: 401,
      error: 'Unauthorized',
    });
    vi.mocked(getAgentConversation).mockRejectedValueOnce(unauthorized);
    const store = useAgentStore();
    const initialToken = store.beginConversationSelection(S1);
    await expect(store.fetchConversation(initialToken)).rejects.toBe(unauthorized);
    expect(store.currentSession).toBeNull();
    expect(store.conversationError).toBe('Unauthorized');
    expect(store.conversationRefreshError).toBeNull();
    expect(store.conversationUnauthorized).toBe(true);

    const token = store.beginConversationSelection(S1);
    expect(store.conversationUnauthorized).toBe(false);
    expect(store.conversationError).toBeNull();
    expect(store.conversationRefreshError).toBeNull();
    expect(store.conversationVersionsError).toBeNull();
    expect(store.selectedConversationVersionError).toBeNull();
    vi.mocked(getAgentConversation)
      .mockResolvedValueOnce(conversation())
      .mockRejectedValueOnce(unauthorized)
      .mockRejectedValueOnce(new Error('ordinary refresh failure'))
      .mockResolvedValueOnce(conversation([{ ...entry, id: 'm2' }], 'm2'));
    await store.selectedDetailHint(token, null, 'lease');
    await store.fetchConversation(token);
    await expect(store.fetchConversation(token)).rejects.toBe(unauthorized);
    expect(store.currentSession).toEqual(session);
    expect(store.entries).toEqual([entry]);
    expect(store.conversationError).toBeNull();
    expect(store.conversationRefreshError).toBe('Unauthorized');
    expect(store.conversationUnauthorized).toBe(true);
    await expect(store.fetchConversation(token)).rejects.toThrow('ordinary refresh failure');
    expect(store.entries).toEqual([entry]);
    expect(store.conversationRefreshError).toBe('ordinary refresh failure');
    expect(store.conversationUnauthorized).toBe(false);
    await store.fetchConversation(token);
    expect(store.conversationUnauthorized).toBe(false);
    expect(store.conversationError).toBeNull();
    expect(store.conversationRefreshError).toBeNull();
    expect(store.conversationVersionsError).toBeNull();
    expect(store.selectedConversationVersionError).toBeNull();

    store.clearConversationSelection(token);
    expect(store.conversationUnauthorized).toBe(false);
    expect(store.conversationError).toBeNull();
    expect(store.conversationRefreshError).toBeNull();
  });

  it('preserves aggregate model warning when a cursor tail has no model issue', async () => {
    const modelIssue = { ...entry, id: 'issue', kind: 'model_issue' as const, content: 'issue' };
    const tail = { ...entry, id: 'tail', content: 'recovered', message_index: 1 };
    vi.mocked(getAgentConversation)
      .mockResolvedValueOnce(conversation([modelIssue], 'issue'))
      .mockResolvedValueOnce(conversation([tail], 'tail'));
    const store = useAgentStore();
    const token = store.beginConversationSelection(S1);
    await store.fetchConversation(token);
    await store.fetchConversation(token);
    expect(store.entries.map(({ id }) => id)).toEqual(['issue', 'tail']);
    expect(store.conversationWarning).toContain('model/tool recovery events');
  });

  it('retains rows through a cursor 409 and atomically replaces them from one cursorless retry', async () => {
    const retry = deferred<ReturnType<typeof conversation>>();
    const conflict = new OperatorApiError('agents.conversation', 409, {
      error: 'conversation_segment_changed',
      session_id: S1,
      requested_segment_id: '11111111-1111-4111-8111-111111111111', requested_segment_version: 1,
      current_segment_id: '22222222-2222-4222-8222-222222222222', current_segment_version: 2,
    });
    const replacement = { ...entry, id: 'replacement', content: 'replacement' };
    vi.mocked(getAgentConversation)
      .mockResolvedValueOnce(conversation())
      .mockRejectedValueOnce(conflict)
      .mockReturnValueOnce(retry.promise);
    const store = useAgentStore();
    const token = store.beginConversationSelection(S1);
    await store.fetchConversation(token);
    const recovery = store.fetchConversation(token);
    await vi.waitFor(() => expect(getAgentConversation).toHaveBeenCalledTimes(3));
    expect(store.entries).toEqual([entry]);
    expect(getAgentConversation).toHaveBeenLastCalledWith(S1, expect.any(AbortSignal), undefined);
    retry.resolve(conversation([replacement], 'replacement'));
    await recovery;
    expect(store.entries).toEqual([replacement]);
  });

  it('retains accepted rows and reports refresh failure when the cursorless 409 retry fails', async () => {
    const conflict = new OperatorApiError('agents.conversation', 409, {
      error: 'conversation_segment_changed',
      session_id: S1,
      requested_segment_id: '11111111-1111-4111-8111-111111111111', requested_segment_version: 1,
      current_segment_id: '22222222-2222-4222-8222-222222222222', current_segment_version: 2,
    });
    vi.mocked(getAgentConversation)
      .mockResolvedValueOnce(conversation())
      .mockRejectedValueOnce(conflict)
      .mockRejectedValueOnce(new Error('retry failed'));
    const store = useAgentStore();
    const token = store.beginConversationSelection(S1);
    await store.fetchConversation(token);
    await expect(store.fetchConversation(token)).rejects.toThrow('retry failed');
    expect(store.entries).toEqual([entry]);
    expect(store.conversationRefreshError).toBe('retry failed');
  });

  it('does not retry a cursorless or repeated conversation conflict', async () => {
    const conflict = new OperatorApiError('agents.conversation', 409, {
      error: 'conversation_segment_changed',
      session_id: S1,
      requested_segment_id: '11111111-1111-4111-8111-111111111111', requested_segment_version: 1,
      current_segment_id: '22222222-2222-4222-8222-222222222222', current_segment_version: 2,
    });
    vi.mocked(getAgentConversation).mockRejectedValueOnce(conflict);
    const initialStore = useAgentStore();
    const initialToken = initialStore.beginConversationSelection(S1);
    await expect(initialStore.fetchConversation(initialToken)).rejects.toBe(conflict);
    expect(getAgentConversation).toHaveBeenCalledOnce();
    expect(initialStore.conversationError).toBe(conflict.message);
    expect(initialStore.conversationRefreshError).toBeNull();

    setActivePinia(createPinia());
    vi.mocked(getAgentConversation).mockReset();
    vi.mocked(getAgentConversation)
      .mockResolvedValueOnce(conversation())
      .mockRejectedValueOnce(conflict)
      .mockRejectedValueOnce(conflict);
    const refreshStore = useAgentStore();
    const refreshToken = refreshStore.beginConversationSelection(S1);
    await refreshStore.fetchConversation(refreshToken);
    await expect(refreshStore.fetchConversation(refreshToken)).rejects.toBe(conflict);
    expect(getAgentConversation).toHaveBeenCalledTimes(3);
    expect(getAgentConversation).toHaveBeenLastCalledWith(S1, expect.any(AbortSignal), undefined);
    expect(refreshStore.entries).toEqual([entry]);
    expect(refreshStore.conversationError).toBeNull();
    expect(refreshStore.conversationRefreshError).toBe(conflict.message);
  });

  it('appends cursor deltas without reordering or pair expansion', async () => {
    const result = { ...entry, id: 'm2', kind: 'tool_result' as const, role: 'tool' as const, context_policy: { kind: 'tool_result', settlement_origin: 'executed', result_content_sha256: '0'.repeat(64), call_policy_sha256: '0'.repeat(64), evidence: { kind: 'none' } } as const };
    vi.mocked(getAgentConversation)
      .mockResolvedValueOnce(conversation([entry], 'm1'))
      .mockResolvedValueOnce(conversation([result], 'm2'));
    const store = useAgentStore();
    const token = store.beginConversationSelection(S1);
    await store.fetchConversation(token);
    await store.fetchConversation(token);
    expect(getAgentConversation).toHaveBeenNthCalledWith(2, S1, expect.any(AbortSignal), { segmentId: '11111111-1111-4111-8111-111111111111', segmentVersion: 1, messageId: 'm1' });
    expect(store.entries.map(({ id }) => id)).toEqual(['m1', 'm2']);
  });

  it('replaces physical messages with a rowless restart on a null-message hint', async () => {
    const session_id = 'agent:executor:card-a';
    const store = useAgentStore();
    const token = store.beginConversationSelection(session_id);
    const first = { ...conversation(), session_id, entries: [{ ...entry, session_id }] } as const;
    const next = { segment_id: '22222222-2222-4222-8222-222222222222', segment_version: 2 };
    vi.mocked(getAgentConversation).mockResolvedValueOnce({ ...first, entries: [...first.entries] })
      .mockResolvedValueOnce({ ...next, session_id, entries: [], cursor: { ...next, message_id: null },
        segment_context: { kind: 'restarted', source_version: 1, protected_prompts: [],
          timeline: { source_segment_id: first.segment_id, retained_entry_count: 0, notice_ids: [] },
          required_model_facts: { latestRecovery: null, latestContentPolicyRefusal: null, latestRecordObservations: [] } } });
    await store.fetchConversation(token);
    await store.fetchConversation(token, { ...next, visible_message_id: null });
    expect(store.conversationPage).toMatchObject({ ...next, entries: [], notices: [], context: { kind: 'restarted' } });
  });

  it('never sends a synthesized-only cursor and rejects inconsistent pages without committing them', async () => {
    const store = useAgentStore();
    const token = store.beginConversationSelection(S1);
    const notice = { ...entry, role: 'user' as const };
    const initial = {
      ...conversation([notice]), segment_version: 2,
      cursor: { ...conversation().cursor, segment_version: 2 },
      segment_context: {
        kind: 'compacted' as const, source_version: 1, covered_through_message_id: 'm1', summary_text: 'Context',
        timeline: { source_segment_id: '22222222-2222-4222-8222-222222222222', retained_entry_count: 0, notice_ids: ['m1'] },
        continuation: { kind: 'between_rounds' as const }, protected_prompts: [],
        required_model_facts: { latestContentPolicyRefusal: null, latestRecordObservations: [], latestRecovery: null },
      },
    };
    vi.mocked(getAgentConversation).mockResolvedValueOnce(initial)
      .mockResolvedValueOnce({ ...initial, session_id: S2 })
      .mockResolvedValueOnce({ ...initial, segment_context: { ...initial.segment_context,
        timeline: { ...initial.segment_context.timeline, retained_entry_count: 1 } } })
      .mockResolvedValueOnce({ ...initial, entries: [{ ...notice, id: 'other' }] });
    await store.fetchConversation(token);
    expect(store.entries).toEqual([]);
    const accepted = store.conversationPage;
    expect(accepted?.notices).toEqual([notice]);
    for (let i = 0; i < 3; i++) {
      await expect(store.fetchConversation(token)).rejects.toThrow('Inconsistent conversation page');
      expect(getAgentConversation).toHaveBeenLastCalledWith(S1, expect.any(AbortSignal), undefined);
      expect(store.conversationPage).toBe(accepted);
    }
    store.clearConversationSelection(token);
    expect(store.conversationPage).toBeNull();
  });

  it('replaces N through rollback and a new N identity even when all retain the same cursor', async () => {
    const oldId = '11111111-1111-4111-8111-111111111111';
    const predecessorId = '22222222-2222-4222-8222-222222222222';
    const newId = '33333333-3333-4333-8333-333333333333';
    const baseline = (id: string, version: number, content: string) => ({
      ...conversation([{ ...entry, content }], 'm1'), segment_id: id, segment_version: version,
      cursor: { segment_id: id, segment_version: version, message_id: 'm1' },
    });
    vi.mocked(getAgentConversation)
      .mockResolvedValueOnce(baseline(oldId, 3, 'old N'))
      .mockResolvedValueOnce(baseline(predecessorId, 2, 'rollback'))
      .mockResolvedValueOnce(baseline(newId, 3, 'new N'));
    const store = useAgentStore();
    const token = store.beginConversationSelection(S1);
    await store.fetchConversation(token);
    await store.fetchConversation(token, { segment_id: predecessorId, segment_version: 2, visible_message_id: 'm1' });
    expect(store.entries.map(row => row.content)).toEqual(['rollback']);
    await store.fetchConversation(token, { segment_id: newId, segment_version: 3, visible_message_id: 'm1' });
    expect(store.entries.map(row => row.content)).toEqual(['new N']);
    expect(getAgentConversation).toHaveBeenNthCalledWith(2, S1, expect.any(AbortSignal), undefined);
    expect(getAgentConversation).toHaveBeenNthCalledWith(3, S1, expect.any(AbortSignal), undefined);
  });

  it('rebases an old N cursor after missed rollback hints and same-number recompaction', async () => {
    const oldId = '11111111-1111-4111-8111-111111111111';
    const newId = '33333333-3333-4333-8333-333333333333';
    const conflict = new OperatorApiError('agents.conversation', 409, {
      error: 'conversation_segment_changed', session_id: S1,
      requested_segment_id: oldId, requested_segment_version: 1,
      current_segment_id: newId, current_segment_version: 1,
    });
    vi.mocked(getAgentConversation)
      .mockResolvedValueOnce(conversation())
      .mockRejectedValueOnce(conflict)
      .mockResolvedValueOnce({ ...conversation([{ ...entry, content: 'new incarnation' }]), segment_id: newId,
        cursor: { segment_id: newId, segment_version: 1, message_id: 'm1' } });
    const store = useAgentStore();
    const token = store.beginConversationSelection(S1);
    await store.fetchConversation(token);
    await store.fetchConversation(token);
    expect(getAgentConversation).toHaveBeenNthCalledWith(2, S1, expect.any(AbortSignal), { segmentId: oldId, segmentVersion: 1, messageId: 'm1' });
    expect(getAgentConversation).toHaveBeenNthCalledWith(3, S1, expect.any(AbortSignal), undefined);
    expect(store.entries.map(row => row.content)).toEqual(['new incarnation']);
  });

  it('makes stale transcript tokens, completions, refetches, and clears inert', async () => {
    const oldRequest = deferred<any>();
    const oldSummaryRequest = deferred<{ session: AgentSession; provider_wait: null }>();
    vi.mocked(getAgentConversation)
      .mockReturnValueOnce(oldRequest.promise)
      .mockResolvedValueOnce({
        session_id: S2,
        entries: [{ ...entry, session_id: S2, id: 'm2' }],
        cursor: { segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1, message_id: 'm2' }, segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1, segment_context: null,
      });
    vi.mocked(getAgentSession)
      .mockReturnValueOnce(oldSummaryRequest.promise)
      .mockResolvedValueOnce({ session: reviewerSession, provider_wait: null });
    const store = useAgentStore();
    const oldToken = store.beginConversationSelection(S1);
    const oldFetch = store.fetchConversation(oldToken);
    const oldSummaryFetch = store.selectedDetailHint(oldToken, null, 'lease');
    const newToken = store.beginConversationSelection(S2);
    await Promise.all([store.fetchConversation(newToken), store.selectedDetailHint(newToken, null, 'lease')]);
    expect(getAgentSession).toHaveBeenNthCalledWith(1, S1, expect.any(AbortSignal));
    expect(getAgentSession).toHaveBeenNthCalledWith(2, S2, expect.any(AbortSignal));
    await store.refetchConversation(oldToken);
    store.clearConversationSelection(oldToken);
    oldRequest.resolve(conversation());
    oldSummaryRequest.resolve({ session, provider_wait: null });
    await Promise.all([oldFetch, oldSummaryFetch]);
    expect(store.currentSession?.id).toBe(S2);
    expect(store.entries[0]?.session_id).toBe(S2);
  });

  it('keeps a stale selected-summary error and finalizer from changing the new owner', async () => {
    const oldSummaryRequest = deferred<{ session: AgentSession; provider_wait: null }>();
    vi.mocked(getAgentSession)
      .mockReturnValueOnce(oldSummaryRequest.promise)
      .mockResolvedValueOnce({ session: reviewerSession, provider_wait: null });
    const store = useAgentStore();
    const oldToken = store.beginConversationSelection(S1);
    const oldSummaryFetch = store.selectedDetailHint(oldToken, null, 'lease');
    const newToken = store.beginConversationSelection(S2);

    await store.selectedDetailHint(newToken, null, 'lease');
    expect(getAgentSession).toHaveBeenNthCalledWith(1, S1, expect.any(AbortSignal));
    expect(getAgentSession).toHaveBeenNthCalledWith(2, S2, expect.any(AbortSignal));
    oldSummaryRequest.reject(new Error('stale detail failure'));
    await oldSummaryFetch;

    expect(store.currentSession?.id).toBe(S2);
    expect(store.sessionSummaryError).toBeNull();
    expect(store.sessionSummaryRefreshError).toBeNull();
    expect(store.sessionSummaryLoading).toBe(false);
    expect(store.sessionSummaryRefreshing).toBe(false);
  });

  it('keeps transcript fetches from writing selected detail', async () => {
    vi.mocked(getAgentConversation).mockResolvedValue(conversation());
    const store = useAgentStore();
    const token = store.beginConversationSelection(S1);
    await store.fetchConversation(token);
    expect(getAgentSession).not.toHaveBeenCalled();
    expect(store.currentSession).toBeNull();
    expect(store.entries).toEqual([entry]);
  });

  it('coalesces rapid relevant hints into one trailing exact summary read and retains last-known detail on failure', async () => {
    const first = deferred<{ session: AgentSession; provider_wait: null }>();
    const second = deferred<{ session: AgentSession; provider_wait: null }>();
    vi.mocked(getAgentSession).mockReset();
    vi.mocked(getAgentSession)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockRejectedValueOnce(new Error('detail refresh failed'));
    const store = useAgentStore();
    const token = store.beginConversationSelection(S1);
    const request = store.selectedDetailHint(token, null, 'lease');
    const hint = { t: 'invalidate', resource: 'agent-membership', scope: 'card', card_id: 'other-card' } as const;
    void store.selectedDetailHint(token, hint, 'lease');
    void store.selectedDetailHint(token, hint, 'lease');
    first.resolve({ session: { ...session, compaction: { strategy: 'preventive', started_at: '2026-09-08T10:00:00.000Z', folds_done: 1, fold_in_flight: true } }, provider_wait: null });
    await vi.waitFor(() => expect(getAgentSession).toHaveBeenCalledTimes(2));
    second.resolve({ session: { ...session, compaction: null }, provider_wait: null });
    await request;
    expect(getAgentSession).toHaveBeenCalledTimes(2);
    expect(store.currentSession?.compaction).toBeNull();

    await store.fetchSelectedSession(token);
    expect(store.currentSession).toEqual({ ...session, compaction: null });
    expect(store.sessionSummaryRefreshError).toBe('detail refresh failed');
    expect(store.selectedDetail?.current).toBe(false);
    await store.selectedDetailHint(token, { ...hint, card_id: 'unrelated' }, 'lease');
    expect(getAgentSession).toHaveBeenCalledTimes(3);
  });

  it('treats a null Agents baseline as selected-summary dirtiness and coalesces it into one trailing read', async () => {
    const first = deferred<{ session: AgentSession; provider_wait: null }>();
    const trailing = deferred<{ session: AgentSession; provider_wait: null }>();
    const compacting = {
      ...session,
      compaction: {
        strategy: 'preventive' as const,
        started_at: '2026-09-09T10:00:00.000Z',
        folds_done: 3,
        fold_in_flight: true,
      },
    };
    vi.mocked(getAgentSession)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(trailing.promise);
    const store = useAgentStore();
    const token = store.beginConversationSelection(S1);
    const initial = store.selectedDetailHint(token, null, 'lease');

    void store.selectedDetailHint(token, null, 'lease');
    void store.selectedDetailHint(token, null, 'lease');
    first.resolve({ session: compacting, provider_wait: null });
    await vi.waitFor(() => expect(getAgentSession).toHaveBeenCalledTimes(2));
    trailing.resolve({ session: { ...session, compaction: null }, provider_wait: null });
    await initial;

    expect(getAgentSession).toHaveBeenCalledTimes(2);
    expect(store.currentSession?.compaction).toBeNull();
    expect(store.sessionSummaryRefreshError).toBeNull();
  });

  it('does not fetch detail before acknowledgement or for a released selection', async () => {
    const store = useAgentStore();
    const token = store.beginConversationSelection(S1);
    await store.fetchSelectedSession(token);
    store.clearConversationSelection(token);
    await store.selectedDetailHint(token, null, 'lease');
    expect(getAgentSession).not.toHaveBeenCalled();
    expect(store.currentSession).toBeNull();
  });

  it('clears authoritative selected progress even when the independent baseline inventory request rejects', async () => {
    const compacting = {
      ...session,
      compaction: {
        strategy: 'preventive' as const,
        started_at: '2026-09-09T10:00:00.000Z',
        folds_done: 1,
        fold_in_flight: false,
      },
    };
    vi.mocked(getAgentSession)
      .mockResolvedValueOnce({ session: compacting, provider_wait: null })
      .mockResolvedValueOnce({ session: { ...session, compaction: null }, provider_wait: null });
    vi.mocked(listAgentSessions).mockRejectedValueOnce(new Error('inventory refresh failed'));
    const store = useAgentStore();
    const token = store.beginConversationSelection(S1);
    await store.selectedDetailHint(token, null, 'lease');
    expect(store.currentSession?.compaction).toEqual(compacting.compaction);

    const selected = store.selectedDetailHint(token, null, 'lease');
    await expect(store.reconcileMembership(null)).rejects.toThrow('inventory refresh failed');
    await selected;
    expect(store.currentSession?.compaction).toBeNull();
    expect(getAgentSession).toHaveBeenCalledTimes(2);
    expect(store.sessionSummaryRefreshError).toBeNull();
  });

  it('clear aborts and generation-invalidates an in-flight transcript', async () => {
    const request = deferred<any>();
    let signal: AbortSignal | undefined;
    vi.mocked(getAgentConversation).mockImplementation((_id, requestSignal) => {
      signal = requestSignal;
      return request.promise;
    });
    const store = useAgentStore();
    const token = store.beginConversationSelection(S1);
    const fetch = store.fetchConversation(token);
    await Promise.resolve();
    store.clearConversationSelection(token);
    expect(signal?.aborted).toBe(true);
    request.resolve(conversation());
    await fetch;
    expect(store.selectedConversationSessionId).toBeNull();
    expect(store.currentSession).toBeNull();
  });

  it('accepts only the exact no-exchange 404 as loaded empty', async () => {
    vi.mocked(getAgentLlmExchange).mockRejectedValueOnce(
      new OperatorApiError('agents.llmExchange', 404, { error: 'llm_exchange_not_found' }),
    );
    const store = useAgentStore();
    const token = store.beginLlmExchangeSelection(S1);
    await store.fetchLlmExchange(token);
    expect(store.llmExchangeLoaded).toBe(true);
    expect(store.currentLlmExchange).toBeNull();
    expect(store.llmExchangeError).toBeNull();

    const missingSession = store.beginLlmExchangeSelection(S1);
    vi.mocked(getAgentLlmExchange).mockRejectedValueOnce(
      new OperatorApiError('agents.llmExchange', 404, { error: 'Agent session not found' }),
    );
    await store.fetchLlmExchange(missingSession);
    expect(store.llmExchangeLoaded).toBe(false);
    expect(store.llmExchangeError).toBe('Agent session not found');

    const failed = store.beginLlmExchangeSelection(S1);
    vi.mocked(getAgentLlmExchange).mockRejectedValueOnce(
      new OperatorApiError('agents.llmExchange', 500, { error: 'InternalServerError', message: 'Internal server error' }),
    );
    await store.fetchLlmExchange(failed);
    expect(store.llmExchangeLoaded).toBe(false);
    expect(store.llmExchangeError).toBe('Internal server error');
  });

  it('retains accepted exchange state on a non-404 refresh failure', async () => {
    vi.mocked(getAgentLlmExchange)
      .mockResolvedValueOnce({ session_id: S1, exchange })
      .mockRejectedValueOnce(new Error('refresh failed'));
    const store = useAgentStore();
    const token = store.beginLlmExchangeSelection(S1);
    await store.fetchLlmExchange(token);
    await store.fetchLlmExchange(token);
    expect(store.currentLlmExchange).toEqual(exchange);
    expect(store.llmExchangeRefreshError).toBe('refresh failed');
  });

  it('aborts and ignores late exchange completion and stale same-session cleanup', async () => {
    const oldRequest = deferred<any>();
    let oldSignal: AbortSignal | undefined;
    vi.mocked(getAgentLlmExchange)
      .mockImplementationOnce((_id, signal) => {
        oldSignal = signal;
        return oldRequest.promise;
      })
      .mockResolvedValueOnce({ session_id: S1, exchange: { provider: 'new' } as any });
    const store = useAgentStore();
    const oldToken = store.beginLlmExchangeSelection(S1);
    const oldFetch = store.fetchLlmExchange(oldToken);
    await Promise.resolve();
    const newToken = store.beginLlmExchangeSelection(S1);
    expect(oldSignal?.aborted).toBe(true);
    await store.fetchLlmExchange(newToken);
    store.clearLlmExchange(oldToken);
    oldRequest.resolve({ session_id: S1, exchange: { provider: 'old' } });
    await oldFetch;
    expect(store.currentLlmExchange).toEqual({ provider: 'new' });
  });
});
