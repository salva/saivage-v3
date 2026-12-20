import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useAnalystChat } from '../stores/analystChat';
import { useWorkspaceRouteStore } from '../stores/workspaceRoute';
import { useFeedbackStore } from '../stores/feedback';
import type { AgentConversationEntry, AgentConversationResponse } from '../api/types';
import { DURABLE_PRIMARY_CONTENT_POLICY } from '../api/contracts';
import { OperatorApiError } from '../api/client';

const analystSessionId = 'agent:analyst:global' as const;

const apiMocks = vi.hoisted(() => ({
  getChatEntries: vi.fn(),
  getAgentConversation: vi.fn(),
  sendChatMessage: vi.fn(),
}));

vi.mock('../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/client')>()),
  getChatEntries: apiMocks.getChatEntries,
  getAgentConversation: apiMocks.getAgentConversation,
  sendChatMessage: apiMocks.sendChatMessage,
}));

function entry(overrides: Partial<AgentConversationEntry>): AgentConversationEntry {
  return {
    id: 'entry-1',
    session_id: analystSessionId,
    role: 'user',
    kind: 'text',
    content: 'message',
    context_policy: DURABLE_PRIMARY_CONTENT_POLICY,
    round_id: 'r-user-00000000000000000000000000000001',
    message_index: 0,
    block_index: 0,
    timestamp: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function chat(entries: AgentConversationEntry[] = []) {
  return { session_id: analystSessionId, segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1, segment_context: null, entries, cursor: { segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1, message_id: entries.at(-1)?.id ?? null } };
}

async function loadTranscript(store = useAnalystChat()) {
  await store.resolveIdentity();
  const handle = store.claimTranscriptLease(analystSessionId);
  await handle.onFrame(null);
  return handle;
}

describe('analyst chat store', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-01-01T00:00:00Z'));
    setActivePinia(createPinia());
    apiMocks.getChatEntries.mockReset();
    apiMocks.getAgentConversation.mockReset();
    apiMocks.sendChatMessage.mockReset();
    apiMocks.getChatEntries.mockResolvedValue({ session_id: analystSessionId, mode: 'internal', internal_enabled: true, external_enabled: false });
    apiMocks.getAgentConversation.mockResolvedValue(chat());
    apiMocks.sendChatMessage.mockResolvedValue({
      toolInvocations: [],
      restart: null,
    });
    await useAnalystChat().resolveIdentity();
  });

  it('applies successful navigation receipts in order and never treats failure data as an intent', async () => {
    const store = useAnalystChat();
    const apply = vi.spyOn(useWorkspaceRouteStore(), 'apply').mockImplementation(() => {});
    const open = { intent: 'navigate_workspace', target: { kind: 'card', id: 'card-a' } };
    const back = { intent: 'navigate_back' };
    apiMocks.sendChatMessage.mockResolvedValueOnce({
      restart: null,
      toolInvocations: [
        { tool: open.intent, result: { success: true, data: open } },
        { tool: back.intent, result: { success: true, data: back } },
        { tool: open.intent, result: { success: false, error: 'Skipped', data: open } },
      ],
    });
    store.setDraft('navigate');
    await store.sendMessage();
    expect(apply.mock.calls).toEqual([[open], [back]]);
  });

  it('resolves the fixed singleton Analyst identity without fetching its transcript', async () => {
    const store = useAnalystChat();

    apiMocks.getChatEntries.mockClear();
    await store.resolveIdentity();

    expect(apiMocks.getChatEntries).toHaveBeenLastCalledWith(expect.any(AbortSignal));
    expect(store.identityState).toEqual({ kind: 'resolved', sessionId: analystSessionId, mode: 'internal', internalEnabled: true });
    expect(store.activeSessionId).toBe(analystSessionId);
    expect(apiMocks.getAgentConversation).not.toHaveBeenCalled();
  });

  it('never submits or consumes a draft with disabled, pending or failed availability', async () => {
    const store = useAnalystChat(); store.setDraft('Preserve this draft');
    apiMocks.getChatEntries.mockResolvedValueOnce({ session_id: analystSessionId, mode: 'external', internal_enabled: false, external_enabled: true });
    await store.resolveIdentity();
    expect(store.activeSessionId).toBe(analystSessionId);
    await expect(store.sendMessage()).rejects.toThrow('unavailable');
    const held = deferred<never>(); apiMocks.getChatEntries.mockReturnValueOnce(held.promise);
    const pending = store.resolveIdentity();
    await expect(store.sendMessage()).rejects.toThrow('unavailable');
    held.reject(new Error('Availability failure')); await expect(pending).rejects.toThrow();
    await expect(store.sendMessage()).rejects.toThrow('unavailable');
    expect(apiMocks.sendChatMessage).not.toHaveBeenCalled();
    expect(store.draft).toBe('Preserve this draft');
    expect(store.messages).toEqual([]);
  });

  it('makes superseded identity success, failure, and abort inert', async () => {
    const store = useAnalystChat();
    const oldSuccess = deferred<{ session_id: typeof analystSessionId }>();
    let oldSuccessSignal!: AbortSignal;
    apiMocks.getChatEntries.mockImplementationOnce((signal) => {
      oldSuccessSignal = signal;
      return oldSuccess.promise;
    });
    const first = store.resolveIdentity();
    await store.resolveIdentity();
    expect(oldSuccessSignal.aborted).toBe(true);
    oldSuccess.resolve({ session_id: analystSessionId });
    await expect(first).resolves.toBeUndefined();
    expect(store.activeSessionId).toBe(analystSessionId);
    expect(store.messagesError).toBeNull();
    expect(store.messagesLoading).toBe(true);

    const oldFailure = deferred<never>();
    apiMocks.getChatEntries.mockReturnValueOnce(oldFailure.promise);
    const staleFailure = store.resolveIdentity();
    await store.resolveIdentity();
    oldFailure.reject(new Error('stale identity failure'));
    await expect(staleFailure).resolves.toBeUndefined();
    expect(store.activeSessionId).toBe(analystSessionId);
    expect(store.messagesError).toBeNull();
    expect(store.messagesLoading).toBe(true);
  });

  it('publishes only the current identity failure and keeps transcript fetching identity-only', async () => {
    const store = useAnalystChat();
    apiMocks.getChatEntries.mockClear();
    apiMocks.getAgentConversation.mockClear();
    const failure = new Error('identity failed');
    apiMocks.getChatEntries.mockRejectedValueOnce(failure);

    await expect(store.resolveIdentity()).rejects.toBe(failure);

    expect(store.identityState).toEqual({
      kind: 'failed',
      error: { kind: 'network', status: null, message: 'identity failed' },
    });
    expect(store.activeSessionId).toBeNull();
    await store.fetchMessages();
    expect(apiMocks.getChatEntries).toHaveBeenCalledTimes(1);
    expect(apiMocks.getAgentConversation).not.toHaveBeenCalled();
  });

  it('fails wrong-session claims and makes stale ownership inert across release and identity reset', async () => {
    const store = useAnalystChat();
    await store.resolveIdentity();
    expect(() => store.claimTranscriptLease('agent:planner:project')).toThrow(
      "Cannot claim Analyst transcript lease for non-current session 'agent:planner:project'.",
    );
    const first = store.claimTranscriptLease(analystSessionId);
    first.release();
    await first.onFrame(null);
    await first.onFrame({ segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1, visible_message_id: 'm1' });
    expect(apiMocks.getAgentConversation).not.toHaveBeenCalled();

    const second = store.claimTranscriptLease(analystSessionId);
    await store.resolveIdentity();
    await second.onFrame(null);
    expect(apiMocks.getAgentConversation).not.toHaveBeenCalled();
  });

  it('fully resets identity and transcript acquisition before a replacement identity commits', async () => {
    const accepted = entry({ id: 'accepted', role: 'assistant', content: 'accepted row' });
    apiMocks.getAgentConversation.mockResolvedValueOnce(chat([accepted]));
    const store = useAnalystChat();
    const oldHandle = await loadTranscript(store);
    apiMocks.getAgentConversation.mockRejectedValueOnce(new Error('retained refresh error'));
    await expect(store.fetchMessages()).rejects.toThrow('retained refresh error');

    const replacementIdentity = deferred<{ session_id: typeof analystSessionId }>();
    apiMocks.getChatEntries.mockReturnValueOnce(replacementIdentity.promise);
    const replacement = store.resolveIdentity();
    expect(store.activeSessionId).toBeNull();
    expect(store.messages).toEqual([]);
    expect(store.messagesError).toBeNull();
    expect(store.messagesLoading).toBe(true);
    await oldHandle.onFrame(null);
    expect(apiMocks.getAgentConversation).toHaveBeenCalledTimes(2);

    replacementIdentity.resolve({ session_id: analystSessionId });
    await replacement;
    expect(store.activeSessionId).toBe(analystSessionId);
    expect(store.messages).toEqual([]);
    expect(store.messagesError).toBeNull();
    expect(store.messagesLoading).toBe(true);
    await oldHandle.onFrame({ segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1, visible_message_id: 'late' });
    expect(apiMocks.getAgentConversation).toHaveBeenCalledTimes(2);
  });

  it('retains accepted and optimistic rows, refresh error, and loaded projection across lease handoff', async () => {
    const accepted = entry({ id: 'accepted', role: 'assistant', content: 'accepted row' });
    apiMocks.getAgentConversation.mockResolvedValueOnce(chat([accepted]));
    const store = useAnalystChat();
    const first = await loadTranscript(store);
    store.setDraft('pending row');
    apiMocks.getAgentConversation.mockResolvedValueOnce(chat([]));
    await store.sendMessage();
    apiMocks.getAgentConversation.mockRejectedValueOnce(new Error('refresh failed'));
    await expect(store.fetchMessages()).rejects.toThrow('refresh failed');
    expect(store.messages.map(({ content }) => content)).toEqual(['accepted row', 'pending row']);
    expect(store.messagesError?.message).toBe('refresh failed');

    first.release();
    expect(store.messagesLoading).toBe(false);
    expect(store.messagesError?.message).toBe('refresh failed');
    await first.onFrame(null);
    expect(apiMocks.getAgentConversation).toHaveBeenCalledTimes(3);

    const refresh = deferred<AgentConversationResponse>();
    apiMocks.getAgentConversation.mockReturnValueOnce(refresh.promise);
    const second = store.claimTranscriptLease(analystSessionId);
    const acquisition = second.onFrame(null);
    expect(store.messagesLoading).toBe(false);
    expect(store.messagesError).toBeNull();
    expect(store.messages.map(({ content }) => content)).toEqual(['accepted row', 'pending row']);
    second.release();
    refresh.resolve(chat([]));
    await acquisition;
    expect(store.messages.map(({ content }) => content)).toEqual(['accepted row', 'pending row']);
  });

  it('reconciles optimistic rows from the accepted response delta, not an older aggregate match', async () => {
    const oldMatch = entry({ id: 'old-match', content: 'repeat me' });
    apiMocks.getAgentConversation.mockResolvedValueOnce(chat([oldMatch]));
    const store = useAnalystChat();
    const handle = await loadTranscript(store);
    store.setDraft('repeat me');
    const unrelated = entry({ id: 'unrelated', role: 'assistant', content: 'other', message_index: 1 });
    apiMocks.getAgentConversation.mockResolvedValueOnce(chat([unrelated]));
    await store.sendMessage();
    expect(store.messages.map(({ id }) => id)).toEqual([
      'old-match',
      'unrelated',
      expect.stringContaining('optimistic'),
    ]);

    const newMatch = entry({ id: 'new-match', content: 'repeat me', message_index: 2 });
    apiMocks.getAgentConversation.mockResolvedValueOnce(chat([newMatch]));
    await store.fetchMessages();
    expect(store.messages.map(({ id }) => id)).toEqual(['old-match', 'unrelated', 'new-match']);

    const emptyDelta = chat([]);
    emptyDelta.cursor.message_id = newMatch.id;
    apiMocks.getAgentConversation.mockResolvedValueOnce(emptyDelta);
    await handle.onFrame(null);
    expect(apiMocks.getAgentConversation).toHaveBeenCalledTimes(4);
  });

  it('keeps sending as transport-only state', async () => {
    const pending = deferred<any>();
    apiMocks.sendChatMessage.mockReturnValueOnce(pending.promise);
    const store = useAnalystChat();
    store.setDraft('question');
    const send = store.sendMessage();
    expect(store.sending).toBe(true);
    pending.resolve({ toolInvocations: [], restart: null });
    await send;
  });

  it('preserves API entry order when fetching messages', async () => {
    const first = entry({
      id: 'newer-api-first',
      content: 'first in API response',
      timestamp: '2026-01-01T00:00:03.000Z',
    });
    const second = entry({
      id: 'older-api-second',
      content: 'second in API response',
      timestamp: '2026-01-01T00:00:01.000Z',
      round_id: 'r-user-00000000000000000000000000000002',
    });
    apiMocks.getAgentConversation.mockResolvedValueOnce(chat([first, second]));

    const store = useAnalystChat();
    await loadTranscript(store);

    expect(store.messages.map((message) => message.id)).toEqual([first.id, second.id]);
  });

  it('presents a confirmation-required response without adding a status transcript entry', async () => {
    apiMocks.sendChatMessage.mockResolvedValueOnce({
      toolInvocations: [],
      restart: { status: 'confirmation_required', confirmationMessage: 'RESTART SERVER' },
    });
    const store = useAnalystChat();
    store.setDraft('restart it');

    await store.sendMessage();

    expect(store.restartAcknowledgement).toEqual({
      status: 'confirmation_required',
      confirmationMessage: 'RESTART SERVER',
    });
    expect(store.messages.map((message) => message.content)).toEqual(['restart it']);
  });

  it.each([
    ['rejection', new Error('network down')],
    ['abort', new DOMException('Aborted', 'AbortError')],
  ])('retains confirmation acknowledgement on a response-less %s', async (_name, error) => {
    const store = useAnalystChat();
    apiMocks.sendChatMessage.mockResolvedValueOnce({ toolInvocations: [], restart: { status: 'confirmation_required', confirmationMessage: 'RESTART SERVER' } });
    store.setDraft('restart');
    await store.sendMessage();
    store.setDraft('RESTART SERVER');
    apiMocks.sendChatMessage.mockRejectedValueOnce(error);

    await expect(store.sendMessage()).rejects.toThrow();

    expect(store.restartAcknowledgement).toEqual({
      status: 'confirmation_required',
      confirmationMessage: 'RESTART SERVER',
    });
    expect(store.draft).toBe('RESTART SERVER');
    expect(store.messages.map((message) => message.content)).toEqual(['restart']);
  });

  it('updates confirmation state only after a successful response consumes the next turn', async () => {
    const store = useAnalystChat();
    apiMocks.sendChatMessage.mockResolvedValueOnce({ toolInvocations: [], restart: { status: 'confirmation_required', confirmationMessage: 'RESTART SERVER' } });
    store.setDraft('restart');
    await store.sendMessage();
    apiMocks.sendChatMessage.mockResolvedValueOnce({
      toolInvocations: [],
      restart: null,
    });
    store.setDraft('not the phrase');

    await store.sendMessage();

    expect(store.restartAcknowledgement).toBeNull();
  });

  it('preserves the scheduled acknowledgement and optimistic confirmation when shutdown interrupts refetch', async () => {
    const store = useAnalystChat();
    apiMocks.sendChatMessage.mockResolvedValueOnce({ toolInvocations: [], restart: { status: 'confirmation_required', confirmationMessage: 'RESTART SERVER' } });
    store.setDraft('restart');
    await store.sendMessage();
    apiMocks.sendChatMessage.mockResolvedValueOnce({
      toolInvocations: [],
      restart: { status: 'scheduled' },
    });
    apiMocks.getAgentConversation.mockRejectedValueOnce(new Error('server shutting down'));
    store.setDraft('RESTART SERVER');

    await store.sendMessage();

    expect(store.restartAcknowledgement).toBeNull();
    expect(store.draft).toBe('');
    expect(store.messages).toHaveLength(2);
    expect(store.messages[1].content).toBe('RESTART SERVER');
    expect(store.sendError).toBeNull();
    expect(useFeedbackStore().toasts).toContainEqual(
      expect.objectContaining({
        tone: 'warning',
        title: 'Server restart scheduled',
        message:
          'The server is shutting down. This does not confirm that a replacement is running.',
      }),
    );
  });

  it('retains a consumed acknowledgement when a non-scheduled response refetch fails', async () => {
    const store = useAnalystChat();
    await loadTranscript(store);
    apiMocks.sendChatMessage.mockResolvedValueOnce({
      toolInvocations: [],
      restart: { status: 'confirmation_required', confirmationMessage: 'RESTART SERVER' },
    });
    apiMocks.getAgentConversation.mockRejectedValueOnce(new Error('refetch failed'));
    store.setDraft('restart it');

    await expect(store.sendMessage()).resolves.toBeUndefined();

    expect(store.restartAcknowledgement).toEqual({
      status: 'confirmation_required',
      confirmationMessage: 'RESTART SERVER',
    });
    expect(store.sendError).toBeNull();
    expect(store.messagesError?.message).toBe('refetch failed');
    expect(store.messages.map((message) => message.content)).toEqual(['restart it']);
  });

  it('retains pending rows through stale and failed normal refreshes', async () => {
    const store = useAnalystChat();
    await loadTranscript(store);
    const stale = deferred<AgentConversationResponse>();
    apiMocks.getAgentConversation.mockReturnValueOnce(stale.promise);
    const staleFetch = store.fetchMessages();
    store.setDraft('pending');
    await store.sendMessage();
    expect(store.messages.map((message) => message.content)).toEqual(['pending']);

    stale.resolve(chat());
    await staleFetch;
    expect(store.messages.map((message) => message.content)).toEqual(['pending']);

    apiMocks.getAgentConversation.mockRejectedValueOnce(new Error('refresh failed'));
    await expect(store.fetchMessages()).rejects.toThrow('refresh failed');
    expect(store.messages.map((message) => message.content)).toEqual(['pending']);

    const accepted = entry({ id: 'accepted-later', content: 'pending' });
    apiMocks.getAgentConversation.mockResolvedValueOnce(chat([accepted]));
    await store.fetchMessages();
    expect(store.messages).toEqual([accepted]);
  });

  it('aborts superseded exact message requests', () => {
    const store = useAnalystChat();
    return store.resolveIdentity().then(() => {
      const handle = store.claimTranscriptLease(analystSessionId);
      apiMocks.getAgentConversation.mockReturnValue(new Promise(() => {}));
      void handle.onFrame(null);
      const firstMessageSignal = apiMocks.getAgentConversation.mock.calls[0][1] as AbortSignal;
      void store.fetchMessages();
      expect(firstMessageSignal.aborted).toBe(true);
    });
  });

  it('reconciles an accepted send only when an authoritative row proves it', async () => {
    const store = useAnalystChat();
    await loadTranscript(store);
    store.setDraft('accepted');
    apiMocks.getAgentConversation.mockResolvedValueOnce(chat());
    await store.sendMessage();
    expect(store.messages.map((message) => message.content)).toEqual(['accepted']);

    const accepted = entry({ id: 'server-user', content: 'accepted' });
    apiMocks.getAgentConversation.mockResolvedValueOnce(chat([accepted]));
    await store.fetchMessages();
    expect(store.messages).toEqual([accepted]);
  });

  it('lets the newest normal or send-owned refresh win in either request order', async () => {
    const store = useAnalystChat();
    await loadTranscript(store);
    const normalFirst = deferred<AgentConversationResponse>();
    apiMocks.getAgentConversation.mockReturnValueOnce(normalFirst.promise);
    const oldNormal = store.fetchMessages();
    store.setDraft('one');
    await store.sendMessage();
    normalFirst.resolve(chat([entry({ id: 'stale', content: 'stale' })]));
    await oldNormal;
    expect(store.messages.map((message) => message.content)).toEqual(['one']);

    const sendRefresh = deferred<AgentConversationResponse>();
    apiMocks.getAgentConversation.mockReturnValueOnce(sendRefresh.promise);
    store.setDraft('two');
    const send = store.sendMessage();
    await vi.waitFor(() => expect(apiMocks.getAgentConversation).toHaveBeenCalledTimes(3));
    apiMocks.getAgentConversation.mockResolvedValueOnce(
      chat([entry({ id: 'new', content: 'newest' })]),
    );
    await store.fetchMessages();
    sendRefresh.resolve(chat([entry({ id: 'old', content: 'old' })]));
    await send;
    expect(store.messages.map((message) => message.content)).toEqual(['newest', 'one', 'two']);
  });

  it('ignores a superseded initial error delivered after abort and preserves the newer complete tuple', async () => {
    const store = useAnalystChat();
    await loadTranscript(store);
    const initial = deferred<AgentConversationResponse>();
    apiMocks.getAgentConversation.mockReturnValueOnce(initial.promise);
    const old = store.fetchMessages();
    const newest = entry({ id: 'newest-after-abort', content: 'newest' });
    apiMocks.getAgentConversation.mockResolvedValueOnce(chat([newest]));
    await store.fetchMessages();
    initial.reject(new Error('late initial failure'));
    await expect(old).resolves.toBeUndefined();
    expect(store.messages).toEqual([newest]);
    expect(store.activeSessionId).toBe(analystSessionId);
    expect(store.messagesError).toBeNull();
    expect(store.messagesLoading).toBe(false);
  });

  it('isolates send failure cleanup and restores its draft only when unchanged', async () => {
    const store = useAnalystChat();
    await loadTranscript(store);
    const sendFailure = deferred<never>();
    apiMocks.sendChatMessage.mockReturnValueOnce(sendFailure.promise);
    store.setDraft('failed send');
    const send = store.sendMessage();
    store.setDraft('new edit');
    const authoritative = entry({ id: 'server-existing', content: 'existing' });
    apiMocks.getAgentConversation.mockResolvedValueOnce(chat([authoritative]));
    await store.fetchMessages();
    sendFailure.reject(new Error('send failed'));
    await expect(send).rejects.toThrow('send failed');
    expect(store.draft).toBe('new edit');
    expect(store.messages).toEqual([authoritative]);

    apiMocks.sendChatMessage.mockRejectedValueOnce(new Error('again'));
    store.setDraft('restore me');
    await expect(store.sendMessage()).rejects.toThrow('again');
    expect(store.draft).toBe('restore me');
    expect(store.messages).toEqual([authoritative]);
  });

  it('recognizes the declared chats.send 409 and removes only that send owner', async () => {
    const store = useAnalystChat();
    store.setDraft('accepted earlier');
    await store.sendMessage();
    expect(store.messages.map((message) => message.content)).toEqual(['accepted earlier']);

    apiMocks.sendChatMessage.mockRejectedValueOnce(new OperatorApiError(
      'chats.send',
      409,
      {
        error: 'analyst_turn_busy',
        message: 'Another Analyst turn is active. Retry after it finishes.',
},));
    store.setDraft('busy loser');

    await expect(store.sendMessage()).rejects.toThrow('Another Analyst turn is active');

    expect(store.messages.map((message) => message.content)).toEqual(['accepted earlier']);
    expect(store.draft).toBe('busy loser');
    expect(store.sendError).toEqual({
      kind: 'busy',
      status: 409,
      message: 'Another Analyst turn is active. Retry after it finishes.',
    });
    expect(useFeedbackStore().toasts.at(-1)).toEqual(expect.objectContaining({
      tone: 'danger',
      title: 'Failed to send Analyst message',
      message: 'Another Analyst turn is active. Retry after it finishes.',
    }));
  });

  it('does not overwrite a newer composer edit when an exact busy response arrives', async () => {
    const busy = deferred<never>();
    apiMocks.sendChatMessage.mockReturnValueOnce(busy.promise);
    const store = useAnalystChat();
    store.setDraft('captured draft');
    const send = store.sendMessage();
    store.setDraft('newer edit');
    busy.reject(new OperatorApiError('chats.send', 409, {
      error: 'analyst_turn_busy',
      message: 'Another Analyst turn is active. Retry after it finishes.',
    }));

    await expect(send).rejects.toThrow();
    expect(store.draft).toBe('newer edit');
    expect(store.messages).toEqual([]);
    expect(store.sendError?.kind).toBe('busy');
  });

  it.each([
    ['unknown', new OperatorApiError('chats.send', 409, { error: 'analyst_disabled', message: 'Internal Analyst interaction is disabled.' })],
    ['unauthorized', new OperatorApiError('chats.send', 401, { statusCode: 401, error: 'Unauthorized' })],
    ['unknown', new OperatorApiError('chats.send', 400, { error: 'ValidationError', message: 'Invalid request.', issues: [] })],
    ['server', new OperatorApiError('chats.send', 500, { error: 'InternalServerError', message: 'Internal server error' })],
    ['network', new Error('network down')],
  ] as const)('keeps %s send failures distinct from busy', async (kind, error) => {
    apiMocks.sendChatMessage.mockRejectedValueOnce(error);
    const store = useAnalystChat();
    store.setDraft('failed');

    await expect(store.sendMessage()).rejects.toThrow();

    expect(store.sendError?.kind).toBe(kind);
    expect(store.draft).toBe('failed');
    expect(store.messages).toEqual([]);
  });

  it('suppresses local duplicate sends while the current request is pending', async () => {
    const pending = deferred<{ toolInvocations: []; restart: null }>();
    apiMocks.sendChatMessage.mockReturnValueOnce(pending.promise);
    const store = useAnalystChat();
    store.setDraft('one local send');

    const first = store.sendMessage();
    await expect(store.sendMessage()).resolves.toBeUndefined();

    expect(apiMocks.sendChatMessage).toHaveBeenCalledTimes(1);
    expect(store.messages.map((message) => message.content)).toEqual(['one local send']);
    pending.resolve({ toolInvocations: [], restart: null });
    await first;
  });
});
