import { computed, ref, shallowRef, type Ref, type ShallowRef } from 'vue';
import type { ConversationPage } from '../utils/agent-timeline';
import type { AgentConversationEntry, AgentConversationResponse } from '../api/types';
import { getAgentConversation, isOperatorApiError } from '../api/client';

type ConversationCursor = AgentConversationResponse['cursor'];
export type ConversationFrame = {
  segment_id: string;
  segment_version: number;
  visible_message_id: string | null;
};

interface ConversationAcceptance {
  responseEntries: AgentConversationEntry[];
  acceptedEntries: AgentConversationEntry[];
}

interface ConversationFetchOptions<ErrorState> {
  session(): AgentConversationResponse['session_id'] | null | undefined;
  isOwnerCurrent(): boolean;
  projectError(error: unknown): ErrorState;
  onFailure(error: unknown): void;
  onAccepted(acceptance: ConversationAcceptance): void;
}

interface ConversationFetch<ErrorState> {
  page: ShallowRef<ConversationPage | null>;
  entries: Ref<AgentConversationEntry[]>;
  baselineAccepted: Ref<boolean>;
  cursor: Ref<ConversationCursor | null>;
  coldLoading: Ref<boolean>;
  refreshing: Ref<boolean>;
  initialError: ShallowRef<ErrorState | null>;
  refreshError: ShallowRef<ErrorState | null>;
  fetch(): Promise<void>;
  onFrame(frame: ConversationFrame): Promise<void>;
  cancel(): void;
  reset(): void;
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

export function createConversationFetch<ErrorState>(
  options: ConversationFetchOptions<ErrorState>,
): ConversationFetch<ErrorState> {
  const page = shallowRef<ConversationPage | null>(null);
  const entries = computed(() => page.value?.entries ?? []);
  const baselineAccepted = ref(false);
  const cursor = ref<ConversationCursor | null>(null);
  const coldLoading = ref(false);
  const refreshing = ref(false);
  const initialError = shallowRef<ErrorState | null>(null);
  const refreshError = shallowRef<ErrorState | null>(null);
  let controller: AbortController | null = null;
  let epoch = 0;

  function current(requestEpoch: number): boolean {
    return requestEpoch === epoch && options.isOwnerCurrent();
  }

  async function fetch(): Promise<void> {
    const requestEpoch = ++epoch;
    controller?.abort();
    const requestController = new AbortController();
    controller = requestController;
    const refresh = baselineAccepted.value;
    coldLoading.value = !refresh;
    refreshing.value = refresh;
    initialError.value = null;
    refreshError.value = null;
    const requestCursor = cursor.value?.message_id && entries.value.length ? cursor.value : null;
    let acceptedCursor = requestCursor;

    try {
      const session = options.session();
      if (!session) throw new Error('Conversation request has no session identity.');
      let response: AgentConversationResponse;
      try {
        response = await getAgentConversation(session, requestController.signal, requestCursor?.message_id ? {
          segmentId: requestCursor.segment_id, segmentVersion: requestCursor.segment_version, messageId: requestCursor.message_id,
        } : undefined);
      } catch (error) {
        if (!current(requestEpoch) || isAbortError(error)) return;
        if (!requestCursor || !isOperatorApiError(error, 'agents.conversation', 409)) throw error;
        acceptedCursor = null;
        response = await getAgentConversation(session, requestController.signal, undefined);
      }
      if (!current(requestEpoch)) return;
      const { session_id, segment_id, segment_version, segment_context: context, cursor: next } = response;
      const prior = acceptedCursor?.segment_id === segment_id && acceptedCursor.segment_version === segment_version
        ? page.value : null;
      const ids = context?.timeline.notice_ids ?? [];
      const notices = prior ? prior.notices.filter(entry => ids.includes(entry.id)) : response.entries.slice(0, ids.length);
      const responseEntries = prior ? response.entries : response.entries.slice(ids.length);
      const acceptedEntries = prior ? [...prior.entries, ...responseEntries] : responseEntries;
      const all = [...notices, ...acceptedEntries];
      if (session_id !== session || next.segment_id !== segment_id || next.segment_version !== segment_version ||
          next.message_id !== (all.at(-1)?.id ?? null) || all.some(entry => entry.session_id !== session_id) ||
          new Set(all.map(entry => entry.id)).size !== all.length || ids.some((id, i) => notices[i]?.id !== id) ||
          (context && (context.source_version !== segment_version - 1 || context.timeline.retained_entry_count > acceptedEntries.length)) ||
          (prior && (prior.context?.timeline.source_segment_id !== context?.timeline.source_segment_id ||
            prior.context?.timeline.retained_entry_count !== context?.timeline.retained_entry_count ||
            prior.context?.covered_through_message_id !== context?.covered_through_message_id)))
        throw new Error('Inconsistent conversation page.');
      page.value = { session_id, segment_id, segment_version, context, notices, entries: acceptedEntries };
      cursor.value = next;
      baselineAccepted.value = true;
      initialError.value = null;
      refreshError.value = null;
      options.onAccepted({ responseEntries, acceptedEntries });
    } catch (error) {
      if (!current(requestEpoch) || isAbortError(error)) return;
      const projected = options.projectError(error);
      if (refresh) refreshError.value = projected;
      else initialError.value = projected;
      options.onFailure(error);
      throw error;
    } finally {
      if (current(requestEpoch)) {
        coldLoading.value = false;
        refreshing.value = false;
        controller = null;
      }
    }
  }

  async function onFrame(frame: ConversationFrame): Promise<void> {
    if (cursor.value) {
      if (frame.segment_id !== cursor.value.segment_id || frame.segment_version !== cursor.value.segment_version) cursor.value = null;
      else if (frame.visible_message_id === cursor.value.message_id) return;
    }
    await fetch();
  }

  function cancel(): void {
    ++epoch;
    controller?.abort();
    controller = null;
    coldLoading.value = false;
    refreshing.value = false;
  }

  function reset(): void {
    cancel();
    page.value = null;
    baselineAccepted.value = false;
    cursor.value = null;
    initialError.value = null;
    refreshError.value = null;
  }

  return {
    page,
    entries,
    baselineAccepted,
    cursor,
    coldLoading,
    refreshing,
    initialError,
    refreshError,
    fetch,
    onFrame,
    cancel,
    reset,
  };
}
