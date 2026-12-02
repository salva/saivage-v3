<template>
  <div class="debug-tab-content">
    <section class="debug-section" data-testid="debug-runtime-state">
      <h4 class="debug-section-title">Runtime State</h4>
      <ViewState v-if="runtimeUnauthorized" state="unauthorized" title="Runtime observation unauthorized">
        <template #action><button type="button" class="sv-fetch-btn" :disabled="runtimeBusy" @click="emit('refresh')">Retry runtime observation</button></template>
      </ViewState>
      <ViewState v-else-if="runtimeLoading" state="loading" title="Loading runtime state..." />
      <ViewState
        v-else-if="runtimeError"
        state="error"
        title="Failed to load runtime state"
        :message="runtimeError"
      >
        <template #action><button type="button" class="sv-fetch-btn" @click="emit('refresh')">Retry runtime observation</button></template>
      </ViewState>
      <ViewState v-else-if="!statusSnapshot" state="empty" title="Runtime state not loaded." />
      <template v-else>
      <StatusBanner v-if="lastKnownStatusAt && runtimeRefreshError" tone="warning" :title="`Runtime refresh failed · Last observed ${formatTimestamp(lastKnownStatusAt)}`" :message="runtimeRefreshError">
        <template #action><button type="button" class="sv-fetch-btn" :disabled="runtimeBusy" @click="emit('refresh')">Retry runtime observation</button></template>
      </StatusBanner>
      <StatusBanner v-else-if="runtimeRefreshing" tone="stale" message="Refreshing runtime state…" />
      <div class="debug-grid">
        <div class="debug-grid-item">
          <span class="dg-key">Status:</span><span class="dg-value">{{ statusSnapshot.runtime }}</span>
        </div>
        <div class="debug-grid-item">
          <span class="dg-key">PID:</span><span class="dg-value">{{ runtime?.pid ?? 'unavailable' }}</span>
        </div>
        <div class="debug-grid-item">
          <span class="dg-key">Started:</span><span class="dg-value">{{ runtime ? fmtDate(runtime.started_at) : 'unavailable' }}</span>
        </div>
        <div class="debug-grid-item">
          <span class="dg-key">Current Card:</span><span class="dg-value">
            <router-link v-if="currentCardId" :to="{ name: 'card-detail', params: { id: currentCardId } }">{{ currentCardTitle ?? currentCardId }}</router-link>
            <span v-else>none</span>
            <span v-if="currentCardId" class="dg-value mono" :title="currentCardId">{{ currentCardId }}</span>
          </span>
        </div>
      </div>
      <section v-if="oversight" class="debug-section" data-testid="debug-oversight-state">
        <h4 class="debug-section-title">Project Oversight</h4>
        <div class="debug-grid">
          <div class="debug-grid-item"><span class="dg-key">State:</span><span class="dg-value">{{ oversight.state }}</span></div>
          <div class="debug-grid-item"><span class="dg-key">Agent:</span><span class="dg-value mono">{{ oversight.agent_name }}</span></div>
          <div class="debug-grid-item"><span class="dg-key">Session:</span><span class="dg-value"><ExactValue :value="oversight.session_id" label="Oversight session ID" truncate /></span></div>
          <div class="debug-grid-item"><span class="dg-key">Enabled:</span><span class="dg-value">{{ oversight.enabled ? 'yes' : 'no' }}</span></div>
          <div class="debug-grid-item"><span class="dg-key">Eligibility:</span><span class="dg-value">{{ oversight.eligible ? 'eligible' : oversight.eligibility_reason }}</span></div>
          <div class="debug-grid-item"><span class="dg-key">Service epoch:</span><span class="dg-value">{{ fmtDate(oversight.service_epoch) }}</span></div>
          <div class="debug-grid-item oversight-wait"><span class="dg-key">Remaining timer wait at last observation:</span><span class="dg-value">{{ formatOversightWait(oversight.remaining_wait_ms) }}</span>
            <p data-testid="oversight-wait-explanation">Sampled server monotonic time, not a live countdown. Host sleep can pause this wait; no wall-clock check deadline or catch-up is promised.</p>
          </div>
          <div class="debug-grid-item"><span class="dg-key">Last attempt:</span><span class="dg-value">{{ oversight.last_attempt ? `${oversight.last_attempt.outcome} · ${fmtDate(oversight.last_attempt.settled_at)}` : 'none' }}</span></div>
          <div class="debug-grid-item"><span class="dg-key">Last success:</span><span class="dg-value">{{ oversight.last_successful_at ? fmtDate(oversight.last_successful_at) : 'none' }}</span></div>
        </div>
      </section>
      </template>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, type DeepReadonly } from 'vue';
import ExactValue from '../ui/ExactValue.vue';
import type { RuntimeState, RuntimeStatusResponse } from '../../api/types';
import { formatRecentTimestamp, formatTimestamp } from '../../utils/timestamp';
import { formatOversightWait } from '../../utils/oversight';
import { useCardStore } from '../../stores/cards';
import StatusBanner from '../ui/StatusBanner.vue';
import ViewState from '../ui/ViewState.vue';

const props = defineProps<{
  runtime: RuntimeState | null;
  statusSnapshot: DeepReadonly<RuntimeStatusResponse> | null;
  runtimeUnauthorized: boolean;
  runtimeLoading: boolean;
  runtimeError: string | null;
  runtimeRefreshing: boolean;
  runtimeRefreshError: string | null;
  lastKnownStatusAt: string | null;
}>();
const emit = defineEmits<{ refresh: [] }>();

const cardStore = useCardStore();
const runtimeBusy = computed(() => props.runtimeLoading || props.runtimeRefreshing);
const currentCardId = computed(() => props.statusSnapshot?.currentCardId ?? null);
const currentCardTitle = computed(() => currentCardId.value ? cardStore.hierarchyCardById(currentCardId.value)?.title ?? null : null);
const oversight = computed(() => props.statusSnapshot?.oversight);

function fmtDate(timestamp: string): string {
  return formatRecentTimestamp(timestamp);
}
</script>

<style scoped>
.oversight-wait {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 6px 0;
  padding: 8px;
  background: var(--surface-1);
  color: var(--text);
  font-size: 12px;
  line-height: 1.5;
}
.oversight-wait p { flex-basis: 100%; margin: 0; white-space: normal; }
.dg-value.mono,
.mono {
  font-family: 'SF Mono', monospace;
  font-size: 11px;
  color: var(--accent-2);
}
</style>
