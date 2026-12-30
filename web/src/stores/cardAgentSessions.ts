import { defineStore } from 'pinia';
import { markRaw, reactive, watch } from 'vue';
import { OperatorApiError, getCardAgentSessions } from '../api/client';
import type { AgentSession } from '../api/types';
import { useSyncStore } from './sync';
interface CardAgentSessionsState {
  sessions: AgentSession[];
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  generation: number;
  controller: AbortController | null;
}
export const useCardAgentSessionsStore = defineStore('card-agent-sessions', () => {
  const sync = useSyncStore();
  const scopes = new Map<string, CardAgentSessionsState>();
  function cancelPending(state: CardAgentSessionsState) {
    const controller = state.controller;
    if (!controller) return;
    ++state.generation;
    state.controller = null;
    state.refreshing = false;
    state.loading = state.sessions.length === 0 && state.error === null;
    controller.abort();
  }
  watch(
    () => sync.connectionState === 'connected',
    () => {
      for (const state of scopes.values()) cancelPending(state);
    },
    { flush: 'sync' },
  );
  function scope(cardId: string) {
    let state = scopes.get(cardId);
    if (!state) {
      state = reactive({
        sessions: [],
        loading: true,
        refreshing: false,
        error: null,
        generation: 0,
        controller: null,
      });
      scopes.set(cardId, state);
    }
    return state;
  }
  async function fetchScope(cardId: string) {
    const state = scope(cardId);
    const generation = ++state.generation;
    state.controller?.abort();
    const controller = markRaw(new AbortController());
    state.controller = controller;
    state.sessions.length ? (state.refreshing = true) : (state.loading = true);
    try {
      const response = await getCardAgentSessions(cardId, controller.signal);
      if (generation !== state.generation) return;
      state.sessions = response.sessions;
      state.error = null;
      return response.sessions;
    } catch (error) {
      if (generation !== state.generation) return;
      if (error instanceof OperatorApiError && error.isNotFound) state.sessions = [];
      state.error = error instanceof Error ? error.message : String(error);
      throw error;
    } finally {
      if (generation === state.generation) {
        state.controller = null;
        state.loading = false;
        state.refreshing = false;
      }
    }
  }
  function release(cardId: string) {
    const state = scopes.get(cardId);
    if (!state) return;
    cancelPending(state);
    scopes.delete(cardId);
  }
  return { scope, fetchScope, release };
});
