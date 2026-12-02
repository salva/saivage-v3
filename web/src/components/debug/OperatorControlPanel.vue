<template>
  <div class="debug-tab-content">
    <section class="debug-section">
      <div class="debug-section-header operator-header">
        <div>
          <h4 class="debug-section-title">Runtime Diagnostics</h4>
          <p class="operator-subtitle">
            Inspect runtime state here. Ask the Analyst to run, pause, resume, or stop the project; use
            System &gt; Errors for durable command, precondition, activation, and actionable-error
            evidence.
          </p>
        </div>
        <div class="operator-actions-inline">
          <button class="sv-fetch-btn" :disabled="operatorPanelBusy" @click="emit('refresh')">Refresh</button>
        </div>
      </div>

      <ViewState v-if="runtimeUnauthorized" state="unauthorized" title="Runtime observation unauthorized" />
      <ViewState v-else-if="runtimeLoading" state="loading" title="Loading runtime control state..." />
      <ViewState
        v-else-if="runtimeError"
        state="error"
        title="Failed to load runtime state"
        :message="runtimeError"
      />
      <ViewState v-else-if="!statusSnapshot" state="empty" title="Runtime state not loaded." />
      <div v-else class="operator-runtime-card">
        <StatusBanner v-if="lastKnownStatusAt && runtimeRefreshError" tone="warning" :title="`Runtime refresh failed · Last observed ${formatTimestamp(lastKnownStatusAt)}`" :message="runtimeRefreshError" />
        <div v-else-if="runtimeLastFetchedAt" class="operator-freshness" role="status">
          Last refreshed {{ formatTimestamp(runtimeLastFetchedAt) }}
        </div>
        <div class="operator-runtime-summary">
          <div class="debug-grid-item">
            <span class="dg-key">Status:</span><StatusBadge :status="statusForRuntimeStatus(statusSnapshot.runtime)" />
          </div>
          <div class="debug-grid-item">
            <span class="dg-key">Current Card:</span><span class="dg-value mono">{{ statusSnapshot.currentCardId ?? 'none' }}</span>
          </div>
        </div>
        <div class="operator-runtime-guidance" role="note">
          System is diagnostic-only. Project lifecycle changes are Analyst-owned; stopping the project
          does not shut down the server. Cockpit shows current runtime and activation ownership;
          System &gt; Errors is the durable error surface.
        </div>
      </div>
    </section>

    <section class="debug-section">
      <div class="debug-section-header operator-header">
        <div>
          <h4 class="debug-section-title">Actionable runtime issues</h4>
          <p class="operator-subtitle">
            Durable command, runtime precondition, activation, and actionable-error evidence is
            reported in System &gt; Errors with next-action guidance where available.
          </p>
        </div>
      </div>
      <ViewState state="empty" title="Open System > Errors for durable runtime issues." />
    </section>
  </div>
</template>

<script setup lang="ts">
import type { DeepReadonly } from 'vue';
import type { RuntimeStatusResponse } from '../../api/types';
import { statusForRuntimeStatus } from '../../utils/status';
import { formatTimestamp } from '../../utils/timestamp';
import StatusBadge from '../ui/StatusBadge.vue';
import StatusBanner from '../ui/StatusBanner.vue';
import ViewState from '../ui/ViewState.vue';

defineProps<{
  statusSnapshot: DeepReadonly<RuntimeStatusResponse> | null;
  runtimeUnauthorized: boolean;
  runtimeLoading: boolean;
  runtimeError: string | null;
  runtimeRefreshError: string | null;
  runtimeLastFetchedAt: string | null;
  lastKnownStatusAt: string | null;
  operatorPanelBusy: boolean;
}>();

const emit = defineEmits<{ refresh: [] }>();
</script>

<style scoped>
.dg-value.mono,
.mono {
  font-family: 'SF Mono', monospace;
  font-size: 11px;
  color: var(--accent-2);
}
.operator-freshness {
  margin-bottom: 10px;
  font-size: 12px;
  color: var(--text-muted);
}
.operator-runtime-card {
  background: var(--surface-1);
  border: 1px solid var(--surface-3);
  border-radius: 8px;
  padding: 16px;
}
.operator-runtime-summary {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 8px;
  margin-bottom: 12px;
}
</style>
