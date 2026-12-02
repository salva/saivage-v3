/**
 * Pinia store for runtime state.
 *
 * Tracks the Saivage runtime snapshot and lifecycle status.
 * Live updates are driven by SyncClient invalidation + REST refetch.
 */

import { defineStore } from 'pinia';
import { ref, computed, readonly } from 'vue';
import type {
  RuntimeState,
  RuntimeStatus,
  RuntimeStatusResponse,
  ServerAvailability,
} from '../api/types';
import type { OperatorApiSuccess } from '../api/contracts';
import {
  getRuntimeState,
  getRuntimeStatus,
  restartServer as restartServerRequest,
  OperatorApiError,
} from '../api/client';
import { createLogger } from '../utils/logger';
import {
  selectAvailabilityDetail,
  selectLifecycleGuidance,
  selectRuntimeModeLabel,
  selectRuntimeStatusLabel,
  selectStatusCurrentCardId,
} from './runtime-read-model';

const log = createLogger('store:runtime');
function nowIso(): string {
  return new Date().toISOString();
}

export const useRuntimeStore = defineStore('runtime', () => {
  const runtime = ref<RuntimeState | null>(null);
  const projectId = ref<string | null>(null);
  const serverAvailability = ref<ServerAvailability | null>(null);
  const statusSnapshot = ref<RuntimeStatusResponse | null>(null);
  const loaded = ref(false);
  const loading = ref(false);
  const refreshing = ref(false);
  const refreshError = ref<string | null>(null);
  const error = ref<string | null>(null);
  const lastFetchedAt = ref<string | null>(null);
  const unauthorized = ref(false);
  const restartServerAvailable = ref(false);
  const oversight = ref<OperatorApiSuccess<'runtime.status'>['oversight'] | null>(null);
  let requestEpoch = 0;
  let requestController: AbortController | null = null;

  const status = computed<RuntimeStatus | null>(() => loaded.value && statusSnapshot.value ? statusSnapshot.value.runtime : null);
  const currentCardId = computed(() => selectStatusCurrentCardId(statusSnapshot.value));
  const lastKnownStatusAt = computed(() =>
    statusSnapshot.value && !unauthorized.value && refreshError.value ? lastFetchedAt.value : null,
  );
  const actorCards = computed<RuntimeStatusResponse['actorRuntime']['cards']>(() => statusSnapshot.value?.actorRuntime.cards ?? []);
  const statusLabel = computed<string>(() => selectRuntimeStatusLabel({ loaded: loaded.value, statusSnapshot: statusSnapshot.value }));

  const runtimeModeLabel = computed(() => selectRuntimeModeLabel({ statusLabel: statusLabel.value }));
  const availabilityDetail = computed(() => selectAvailabilityDetail(serverAvailability.value));
  const lifecycleGuidance = computed(() => selectLifecycleGuidance({
    loaded: loaded.value,
    unauthorized: unauthorized.value,
    status: status.value,
  }));
  async function fetchState(): Promise<void> {
    const epoch = ++requestEpoch;
    requestController?.abort();
    const controller = new AbortController();
    requestController = controller;
    const initial = !loaded.value;
    if (initial) loading.value = true; else refreshing.value = true;
    if (initial) error.value = null;
    // Either read can establish denial, including after the join reported its first failure.
    function observeDenial(err: unknown): never {
      if (epoch === requestEpoch && err instanceof OperatorApiError && err.isUnauthorized) {
        unauthorized.value = true;
        if (initial) projectId.value = null;
      }
      throw err;
    }
    try {
      const [response, liveStatus] = await Promise.all([
        getRuntimeState(controller.signal).catch(observeDenial),
        getRuntimeStatus(controller.signal).catch(observeDenial),
      ]);
      if (epoch !== requestEpoch) return;
      runtime.value = response.runtime;
      projectId.value = response.projectId;
      serverAvailability.value = response.serverAvailability;
      statusSnapshot.value = liveStatus;
      restartServerAvailable.value = liveStatus.restart_server_available;
      oversight.value = liveStatus.oversight;
      loaded.value = true;
      lastFetchedAt.value = nowIso();
      error.value = null;
      refreshError.value = null;
      unauthorized.value = false;
    } catch (err) {
      if (epoch !== requestEpoch || (err instanceof DOMException && err.name === 'AbortError')) return;
      const msg = err instanceof OperatorApiError ? err.message : 'Failed to fetch runtime state';
      if (initial) error.value = msg; else refreshError.value = msg;
      log.error('fetchState', msg);
      throw err;
    } finally {
      if (epoch === requestEpoch) {
        loading.value = false;
        refreshing.value = false;
      }
    }
  }
  const refetch = fetchState;

  async function restartServer(): Promise<void> { if (!restartServerAvailable.value) throw new Error('restart unavailable: operator authentication disabled'); await restartServerRequest(); }

  function cardWorkflowPosition(cardId: string): RuntimeStatusResponse['actorRuntime']['cards'][number]['processState'] {
    return statusSnapshot.value?.actorRuntime.cards.find((card) => card.cardId === cardId)?.processState ?? null;
  }

  return {
    runtime: readonly(runtime),
    projectId: readonly(projectId),
    loaded: readonly(loaded),
    statusSnapshot: readonly(statusSnapshot),
    restartServerAvailable: readonly(restartServerAvailable),
    oversight:readonly(oversight),
    loading: readonly(loading),
    refreshing: readonly(refreshing),
    refreshError: readonly(refreshError),
    error: readonly(error),
    lastFetchedAt: readonly(lastFetchedAt),
    lastKnownStatusAt,
    unauthorized: readonly(unauthorized),
    status,
    currentCardId,
    actorCards,
    statusLabel,
    runtimeModeLabel,
    lifecycleGuidance,
    availabilityDetail,
    cardWorkflowPosition,
    fetchState,
    refetch,
    restartServer,
  };
});
