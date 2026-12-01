import { onMounted, onUnmounted, watch, type Ref } from 'vue';
import type { ConversationSessionId } from '../api/contracts';
import { useAgentStore } from '../stores/agents';
import { useSyncStore } from '../stores/sync';

export function useSelectedConversation(sessionId: ConversationSessionId, version?: Ref<number | null>): {
  reload(): Promise<void>;
  fetchVersions(): Promise<void>;
  selectVersion(version: number | null): Promise<void>;
} {
  const agentStore = useAgentStore();
  const syncStore = useSyncStore();
  let token: ReturnType<typeof agentStore.beginConversationSelection>;
  let closeConversation: () => void;
  let closeAgents: () => void;
  let acknowledged = false;

  onMounted(() => {
    token = agentStore.beginConversationSelection(sessionId);
    if (version) watch(version, (value) => { void agentStore.selectConversationVersion(token, value); }, { immediate: true });
    watch(() => syncStore.connectionState, (state) => {
      if (state !== 'connected') agentStore.invalidateSelectedDetail(token);
    }, { flush: 'sync' });
    closeAgents = syncStore.openAgents((frame, lease) => agentStore.selectedDetailHint(token, frame, lease));
    closeConversation = syncStore.openConversation(sessionId, (frame) => {
      acknowledged = true;
      return agentStore.refetchConversation(token, frame);
    });
  });

  async function reload(): Promise<void> {
    await Promise.all([
      acknowledged ? agentStore.fetchConversation(token).catch(() => {}) : Promise.resolve(),
      agentStore.fetchSelectedSession(token),
    ]);
  }

  function fetchVersions(): Promise<void> {
    return agentStore.fetchConversationVersions(token);
  }

  function selectVersion(version: number | null): Promise<void> {
    return agentStore.selectConversationVersion(token, version);
  }

  onUnmounted(() => {
    closeConversation();
    closeAgents();
    agentStore.clearConversationSelection(token);
  });

  return { reload, fetchVersions, selectVersion };
}
