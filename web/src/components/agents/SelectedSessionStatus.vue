<template>
  <StatusBanner v-if="sessionSummaryLoading && !selectedDetail" tone="stale" message="Loading session status…" />
  <StatusBanner v-else-if="sessionSummaryUnauthorized && !selectedDetail" tone="warning" message="Session status unavailable: this browser is not authorized for the operator API." />
  <StatusBanner v-else-if="sessionSummaryError && !selectedDetail" tone="warning" :message="sessionSummaryError" />
  <StatusBanner v-else-if="!selectedDetail" tone="stale" message="Current session status unavailable." />
  <section v-if="wait && selectedDetail" class="provider-wait" role="status" data-testid="provider-wait">
    <strong>{{ selectedDetail.current ? 'Waiting for provider' : 'Last-known provider wait' }}</strong>
    <span>Source session {{ selectedDetail.response.session.id }} · {{ selectedDetail.response.session.card_id ?? 'Global session' }}</span>
    <span>{{ wait.purpose === 'primary' ? 'Ordinary request' : 'Compacting history' }} · {{ reasons[wait.reason] }}</span>
    <span>Scheduled reevaluation: <time :datetime="wait.reevaluate_at">{{ wait.reevaluate_at }}</time></span>
    <template v-if="wait.outage">
      <span>Pending outage · Consecutive failed attempts: {{ wait.outage.attempts }} · Elapsed at observation: {{ wait.outage.elapsed_ms / 1000 }} s</span>
      <span>Latest failure: {{ failures[wait.outage.last_failure] }}</span>
      <span>Outage eligibility check: <time :datetime="wait.outage.eligible_at">{{ wait.outage.eligible_at }}</time></span>
    </template>
    <span v-if="!selectedDetail.current">Current wait status unavailable.</span>
  </section>
  <StatusBanner v-else-if="selectedDetail && !selectedDetail.current" tone="stale" message="Last-known session status; current provider wait unavailable." />
  <CompactionProgressBanner
    v-if="selectedDetail?.response.session.compaction"
    :progress="selectedDetail.response.session.compaction"
    :last-known="!selectedDetail.current"
    :waiting-for-provider="wait?.purpose === 'internal-summary'"
  />
  <StatusBanner v-if="sessionSummaryRefreshError" tone="warning" :message="sessionSummaryRefreshError" />
  <StatusBanner v-if="sessionSummaryRefreshing" tone="stale" message="Refreshing session status…" />
</template>

<script setup lang="ts">
import { storeToRefs } from 'pinia';
import { computed } from 'vue';
import type { AgentProviderWait } from '../../api/types';
import { useAgentStore } from '../../stores/agents';
import StatusBanner from '../ui/StatusBanner.vue';
import CompactionProgressBanner from './CompactionProgressBanner.vue';

const {
  selectedDetail,
  sessionSummaryLoading,
  sessionSummaryRefreshing,
  sessionSummaryError,
  sessionSummaryRefreshError,
  sessionSummaryUnauthorized,
} = storeToRefs(useAgentStore());
const wait = computed(() => selectedDetail.value?.response.provider_wait);
const reasons: Record<AgentProviderWait['reason'], string> = {
  standard: 'Retry delay',
  overload: 'Provider overloaded',
  outage: 'Provider outage',
  rate_limit: 'Provider rate limit',
  availability: 'No eligible provider available',
};
const failures: Record<NonNullable<AgentProviderWait['outage']>['last_failure'], string> = {
  server_overloaded: 'Provider overloaded',
  body_read_error: 'Response read failed',
  transient_network: 'Temporary network failure',
  inactivity: 'Request inactivity',
  temporary_service: 'Service temporarily unavailable',
};
</script>

<style scoped>
.provider-wait {
  display: grid;
  gap: 3px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface-2);
  overflow-wrap: anywhere;
}
</style>
