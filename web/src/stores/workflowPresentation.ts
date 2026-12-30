import { defineStore } from 'pinia';
import { shallowReactive, shallowRef, watch } from 'vue';
import { getWorkflowPresentation } from '../api/client';
import type { WorkflowPresentation } from '../api/types';
import { useSyncStore } from './sync';

interface PresentationState {
  value: WorkflowPresentation | null;
  error: string | null;
  pending: Promise<void> | null;
}
export const useWorkflowPresentationStore = defineStore('workflowPresentation', () => {
  const sync = useSyncStore();
  const states = shallowRef(new Map<string, PresentationState>());
  watch(() => sync.connectionState, (connection) => {
    if (connection === 'connected') states.value = new Map();
  }, { flush: 'sync' });

  function scope(cardType: string): PresentationState {
    let state = states.value.get(cardType);
    if (!state) {
      state = shallowReactive<PresentationState>({ value: null, error: null, pending: null });
      states.value.set(cardType, state);
    }
    return state;
  }
  function fetch(cardType: string): Promise<void> {
    const state = scope(cardType);
    if (state.value) return Promise.resolve();
    if (state.pending) return state.pending;
    state.error = null;
    state.pending = getWorkflowPresentation(cardType).then((value) => {
      if (value.card_type !== cardType) throw new Error('Configured workflow type does not match the requested card type.');
      state.value = value;
    })
      .catch((error: unknown) => { state.error = error instanceof Error ? error.message : 'Configured workflow unavailable.'; })
      .finally(() => { state.pending = null; });
    return state.pending;
  }
  return { scope, fetch };
});
