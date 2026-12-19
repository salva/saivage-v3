<template>
  <header class="global-strip" data-testid="global-strip">
    <div class="strip-row">
      <div class="strip-identity">
        <img class="strip-brand" src="/saivage-original.svg" alt="Saivage" width="32" height="32">
        <span class="strip-project" data-testid="strip-project">{{ projectId ?? 'saivage' }}</span>
        <span id="strip-lifecycle" class="strip-chip" :class="`lifecycle-${unauthorized ? 'unknown' : statusLabel}`" :title="lifecycleGuidance?.description" :aria-description="lifecycleGuidance?.description" data-testid="strip-lifecycle">{{ unauthorized ? 'Unavailable' : runtimeModeLabel }}</span>
        <details v-if="lifecycleGuidance" class="strip-guidance" data-testid="strip-runtime-guidance">
          <summary aria-describedby="strip-lifecycle">Runtime guidance</summary>
          <div class="strip-guidance-body">
            <p>{{ lifecycleGuidance.description }}</p>
            <p>{{ lifecycleGuidance.detail }}</p>
          </div>
        </details>
        <span class="strip-current" data-testid="strip-current-work">
          <template v-if="lastKnownStatusAt">Last observed <time :datetime="lastKnownStatusAt">{{ formatTimestamp(lastKnownStatusAt) }}</time>: </template>
          <router-link v-if="loaded && !unauthorized && currentCardId" :to="{ name: 'card-detail', params: { id: currentCardId } }">{{ currentWorkLabel }}</router-link>
          <template v-else>{{ currentWorkLabel }}</template>
        </span>
      </div>

      <nav class="strip-nav" aria-label="Primary navigation">
        <router-link v-for="item in navItems" :key="item.id" :to="item.to" class="strip-nav-link" :aria-current="isNavActive(item) ? 'page' : undefined">
          {{ item.label }}
        </router-link>
      </nav>

      <div class="strip-observations">
        <span class="strip-chip" :class="`rest-${restState}`" :title="restTitle" data-testid="strip-rest">REST {{ restLabel }}</span>
        <span class="strip-chip" :class="`ws-${connectionState}`" :title="socketDetail" data-testid="strip-socket">{{ socketLabel }}</span>
        <span v-if="!unauthorized" class="strip-chip" :title="oversightTitle" data-testid="strip-oversight">Oversight {{ oversightView.state }}</span>
      </div>

      <div class="strip-controls">
        <button type="button" class="strip-command" aria-haspopup="dialog"
          @click="noticeDialogOpen = true">Project notice…</button>
        <button v-if="unauthorized || refreshError || runtimeError" type="button" class="strip-command"
          data-testid="strip-runtime-retry" :disabled="loading || refreshing" @click="retryRuntime">Retry runtime observation</button>
        <button
          v-if="restartServerAvailable"
          type="button"
          class="strip-command danger"
          data-testid="strip-restart"
          @click="restartDialogOpen = true"
        >Restart server…</button>
        <details class="strip-updates" data-testid="strip-updates">
          <summary>Updates</summary>
          <div class="strip-updates-body">
            <p>Cards, conversations, and records refresh through permitted WebSocket invalidation hints and reconnect snapshots of eligible mounted/accepted resources. Hints are not data or guaranteed delivery; reconnect does not certify a successful REST observation.</p>
            <p>Files has no invalidation resource or polling. Navigation and explicit Refresh read files; while mounted, connection-open and connected-registration refresh attempts read the represented directory and still-selected preview. An attempt does not guarantee a successful read.</p>
            <p>Processes and Events have no invalidation resource: use their explicit Refresh to observe changes.</p>
          </div>
        </details>
      </div>
    </div>

    <div v-if="problemNotices.length > 0" class="strip-problems" role="alert" data-testid="strip-problems">
      <span v-for="notice in problemNotices" :key="notice" class="strip-problem">{{ notice }}</span>
    </div>

    <ProjectNoticeDialog :visible="noticeDialogOpen" @close="noticeDialogOpen = false" />
    <RestartServerDialog
      :visible="restartDialogOpen"
      :sending="restartSending"
      :error="restartError"
      @close="restartDialogOpen = false"
      @confirmed="restartServer"
    />
  </header>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { formatOversightWait } from '../../utils/oversight';
import { formatTimestamp } from '../../utils/timestamp';
import { useRoute } from 'vue-router';
import { storeToRefs } from 'pinia';
import { useRuntimeStore } from '../../stores/runtime';
import { useSyncStore } from '../../stores/sync';
import { selectSocketDetail, selectSocketLabel } from '../../stores/runtime-read-model';
import { useCurrentCardOrientation } from '../../composables/useCurrentCardOrientation';
import RestartServerDialog from '../cockpit/RestartServerDialog.vue';
import ProjectNoticeDialog from './ProjectNoticeDialog.vue';

const runtimeStore = useRuntimeStore();
const syncStore = useSyncStore();
const route = useRoute();
const {
  projectId,
  loaded,
  loading,
  refreshing,
  refreshError,
  lastKnownStatusAt,
  error: runtimeError,
  unauthorized,
  status,
  statusLabel,
  runtimeModeLabel,
  lifecycleGuidance,
  availabilityDetail,
  currentCardId,
  oversight,
  restartServerAvailable,
} = storeToRefs(runtimeStore);
const { connectionState } = storeToRefs(syncStore);

const navItems = [
  { id: 'cockpit', label: 'Cockpit', to: { name: 'home' }, routeNames: ['home', 'cards', 'card-detail', 'agent-detail'] },
  { id: 'files', label: 'Files', to: { name: 'files' }, routeNames: ['files'] },
  { id: 'system', label: 'System', to: { name: 'system' }, routeNames: ['system'] },
] as const;

function isNavActive(item: (typeof navItems)[number]): boolean {
  return item.routeNames.includes(route.name as never);
}

const noticeDialogOpen = ref(false);
const restartDialogOpen = ref(false);
const restartSending = ref(false);
const restartError = ref<string | null>(null);

const connectionStateLabel = computed(() => connectionState.value ?? 'offline');
const socketLabel = computed(() => selectSocketLabel(connectionStateLabel.value));
const socketDetail = computed(() => selectSocketDetail(connectionStateLabel.value));

const currentWorkLabel = computed(() => {
  if (unauthorized.value) return 'Current work unavailable';
  if (!loaded.value) return 'Current work unknown';
  if (lastKnownStatusAt.value) return currentCardId.value ?? 'no current card was observed';
  return currentCardId.value ?? 'No current work';
});

const restState = computed(() => {
  if (unauthorized.value) return 'unauthorized';
  if (!loaded.value && loading.value) return 'loading';
  if (!loaded.value) return runtimeError.value ? 'error' : 'not-loaded';
  if (refreshError.value) return 'refresh-failed';
  if (refreshing.value) return 'refreshing';
  return 'loaded';
});
const restLabel = computed(() => ({
  loading: 'Loading',
  'not-loaded': 'Not loaded',
  error: 'Failed',
  unauthorized: 'Unauthorized',
  refreshing: 'Refreshing',
  'refresh-failed': 'Refresh failed',
  loaded: 'Observed',
}[restState.value]));
const restTitle = computed(() => {
  if (restState.value === 'refresh-failed') return `Last successful observation is retained; the latest refresh failed: ${refreshError.value}`;
  if (restState.value === 'error') return `The initial runtime observation failed: ${runtimeError.value}`;
  return 'Runtime REST observation condition (independent of the socket connection).';
});

const oversightView = computed(() => oversight.value ?? {
  agent_name: 'oversight',
  session_id: '',
  enabled: false,
  eligible: false,
  eligibility_reason: null,
  state: 'unavailable',
  remaining_wait_ms: null,
  last_attempt: null,
  last_successful_at: null,
  service_epoch: '',
});
const oversightTitle = computed(() => {
  if (!loaded.value) return 'Oversight diagnostics have not been observed yet.';
  const base = `Oversight is ${oversightView.value.state} (epoch diagnostics, not session liveness).`;
  return `${base} Remaining timer wait at last observation: ${formatOversightWait(oversightView.value.remaining_wait_ms)}. Sampled server monotonic time, not a live countdown; host sleep can pause this wait. No wall-clock check deadline or catch-up is promised.`;
});

const problemNotices = computed<string[]>(() => {
  const notices: string[] = [];
  if (loaded.value && !unauthorized.value && status.value === 'error') notices.push('Runtime reported an error state. Inspect System for recovery evidence.');
  if (loaded.value && availabilityDetail.value && !unauthorized.value) {
    notices.push(availabilityDetail.value);
  }
  if (currentCardNotice.value) notices.push(currentCardNotice.value);
  if (currentCardProblem.value) notices.push(currentCardProblem.value);
  return notices;
});

const currentCardOrientation = useCurrentCardOrientation(() => currentCardId.value, () => loaded.value && !unauthorized.value);
const detailUnauthorized = computed(() => unauthorized.value || currentCardOrientation.outcome.value === 'unauthorized');
const currentCardNotice = computed<string | null>(() => {
  if (detailUnauthorized.value) return 'Current card details unavailable (unauthorized).';
  if (!loaded.value || currentCardId.value === null) return null;
  const prefix = `${lastKnownStatusAt.value ? 'Last-known card' : 'Current card'} ${currentCardId.value} details`;
  switch (currentCardOrientation.outcome.value) {
    case 'loading': return `${prefix} loading.`;
    case 'not-found': return `${prefix} unavailable (card not found).`;
    case 'failed': return `${prefix} could not be loaded.`;
    default: return null;
  }
});
const currentCardProblem = computed<string | null>(() => {
  if (detailUnauthorized.value) return null;
  const detail = currentCardOrientation.detail.value;
  if (!detail) return null;
  const attribution = loaded.value && !lastKnownStatusAt.value && currentCardId.value === detail.id && currentCardOrientation.outcome.value === 'observed'
    ? 'Current card' : 'Last-known card';
  if (detail.lifecycle.error) return `${attribution} ${detail.id}: ${detail.lifecycle.error}`;
  if (['failed', 'blocked', 'cancelled'].includes(detail.lifecycle.status)) {
    return `${attribution} ${detail.id} is ${detail.lifecycle.status}.`;
  }
  return null;
});

function retryRuntime(): void { void runtimeStore.fetchState().catch(() => {}); }

async function restartServer(): Promise<void> {
  restartError.value = null;
  restartSending.value = true;
  try {
    await runtimeStore.restartServer();
    restartDialogOpen.value = false;
  } catch (error) {
    restartError.value = error instanceof Error ? error.message : String(error);
  } finally {
    restartSending.value = false;
  }
}
</script>

<style scoped>
.global-strip {
  display: flex;
  flex-direction: column;
  background: var(--surface-1);
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}
.strip-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 16px 6px;
  padding: 6px 8px;
  min-height: 44px;
  flex-wrap: wrap;
}
.strip-identity { display: flex; align-items: center; flex-wrap: wrap; gap: 10px 6px; min-width: 0; }
.strip-guidance { min-width: 0; max-width: 42rem; font-size: 12px; color: var(--text-muted); }
.strip-guidance > summary { cursor: pointer; padding: 4px; }
.strip-guidance-body { line-height: 1.5; overflow-wrap: anywhere; }
.strip-guidance-body p { margin: 6px 0; }
.strip-brand { width: 32px; height: 32px; flex: 0 0 32px; image-rendering: pixelated; }
.strip-project { font-size: 13px; font-weight: 700; color: var(--text); overflow-wrap: anywhere; }
.strip-current { font-size: 12px; color: var(--text-muted); overflow-wrap: anywhere; }
.strip-current a { color: var(--accent-2); text-decoration: underline; }
.strip-nav { display: flex; gap: 2px; }
.strip-nav-link {
  display: inline-flex; align-items: center;
  padding: 4px 5px; border-radius: 6px;
  font-size: 12px; font-weight: 600; color: var(--text-muted);
  text-decoration: none;
}
.strip-nav-link:hover { color: var(--text); background: var(--surface-3); }
.strip-nav-link.router-link-active { color: var(--accent-2); background: var(--entry-user-bg); }
.strip-observations { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-left: auto; }
.strip-chip {
  display: inline-flex; align-items: center; padding: 2px 4px; border-radius: 10px;
  font-size: 11px; font-weight: 600; line-height: 1.4; white-space: nowrap;
  border: 1px solid var(--border-strong); background: var(--surface-3); color: var(--text-muted);
}
.lifecycle-running, .rest-loaded, .ws-connected { color: var(--accent); border-color: var(--accent); }
.lifecycle-paused, .rest-refreshing, .rest-refresh-failed, .ws-connecting { color: var(--warn); border-color: var(--entry-warn-border); }
.lifecycle-error, .rest-error, .rest-unauthorized, .ws-unauthorized { color: var(--danger); border-color: var(--danger); }
.lifecycle-stopped, .lifecycle-unknown, .rest-loading, .rest-not-loaded, .ws-offline { color: var(--text-muted); }
.strip-controls { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; margin-left: auto; gap: 8px; }
.strip-command {
  padding: 4px 8px; border: 1px solid var(--border-strong); border-radius: 6px;
  background: var(--surface-2); color: var(--text); font: inherit; font-size: 12px; font-weight: 600; cursor: pointer;
}
.strip-command.danger { color: var(--danger); border-color: var(--danger); }
.strip-updates > summary {
  list-style: none; cursor: pointer; font-size: 11px; color: var(--text-muted);
  padding: 4px 8px; border-radius: 6px; border: 1px solid var(--border);
}
.strip-updates > summary::-webkit-details-marker { display: none; }
.strip-updates[open] > summary { color: var(--text); background: var(--surface-3); }
.strip-updates-body {
  position: absolute; right: 8px; top: calc(100% + 6px); z-index: 40;
  width: min(380px, 100% - 16px); padding: 12px; border: 1px solid var(--border); border-radius: 8px;
  background: var(--surface-2); color: var(--text-muted); font-size: 12px; line-height: 1.5;
  box-shadow: 0 8px 24px rgba(0,0,0,0.35);
}
.strip-updates-body p { margin: 0 0 8px; }
.strip-updates-body p:last-child { margin: 0; }
.strip-problems {
  display: flex; flex-direction: column; gap: 2px; padding: 6px 16px;
  border-top: 1px solid var(--entry-warn-border);
  background: var(--entry-warn-bg);
}
.strip-problem { font-size: 12px; color: var(--text); overflow-wrap: anywhere; }
@media (max-width: 600px) {
  .strip-row { gap: 10px 16px; padding: 5px 16px; }
  .strip-identity { column-gap: 10px; }
  .strip-nav { margin-left: 8px; }
  .strip-nav-link { padding-inline: 10px; }
  .strip-chip { padding-inline: 8px; }
  .strip-command { padding-inline: 12px; }
}
</style>
