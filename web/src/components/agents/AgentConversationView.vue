<template>
  <div class="conversation-container">
    <div v-if="currentSession || showJump" class="conv-header">
      <PanelHeader v-if="currentSession" :title="currentSession.agent_name" />
      <button v-if="showJump" type="button" class="conv-jump-latest" @click="jumpToLatest">
        Jump to latest<span v-if="timelineControls.unseenCount.value > 0"> · {{ timelineControls.unseenCount.value }} new</span>
      </button>
    </div>
    <div :ref="setTimelineScrollArea" class="conversation-reading-surface conv-rounds" tabindex="0" aria-label="Conversation" @scroll="timelineControls.handleTimelineScroll">
      <SelectedSessionStatus />
      <section class="segment-context">
        <strong>Conversation · {{ exactVersion === null ? 'current' : 'exact' }} segment {{ readerVersion ?? 'pending' }}</strong> <span
          v-if="exactVersion === null && !invalidSegment && readerAccepted" class="conversation-refresh" role="status">
          <span :style="{ visibility: conversationRefreshing ? 'visible' : 'hidden' }">Refreshing conversation…</span>
        </span>
        <details><summary>About this conversation</summary><p>Retained conversation and inherited context, not the exact original or current model request. Matched results are displayed with their earlier request. Prepared instructions are privacy-filtered historical evidence at recorded activation boundaries, not delivery receipts. Tool definitions, wire encoding, arbitrary dynamic context and private replay are not reconstructed. No inherited context does not mean no system prompt was supplied.</p></details>
      </section>
      <CurrentInstructions :session-id="props.sessionId" :historical="exactVersion !== null" />
      <details :key="`technical:${props.sessionId}`" class="technical-details" @toggle="rawPanelOpen = ($event.currentTarget as HTMLDetailsElement).open">
        <summary>Technical details</summary>
        <p>Session-scoped latest recorded provider exchange, not selected historical segment metadata or an exact request.</p>
        <RawLlmExchangePanel v-if="rawPanelOpen" :key="props.sessionId" :session-id="props.sessionId" />
      </details>
      <ViewState v-if="invalidSegment" state="error" title="Invalid segment selection" message="Select an exact positive safe integer segment. No replacement is searched." />
      <ViewState v-else-if="readerLoading" state="loading" title="Loading conversation" />
      <ViewState v-else-if="!segmentVersion && conversationUnauthorized && readerError" state="unauthorized" title="Conversation unavailable" message="This browser is not authorized for the operator API, so the conversation cannot be loaded." />
      <ViewState v-else-if="readerError" state="error" title="Could not load selected segment" :message="readerError" />
      <ViewState
        v-else-if="!readerAccepted"
        state="loading"
        title="Waiting for conversation"
        :message="socketWaitingMessage"
      />
      <template v-else>
        <SelectedSegmentContext v-if="exactVersion && readerContext" :key="readerIdentity!" :context="readerContext" :version="readerVersion" />
        <p v-if="exactVersion && readerContext">Earlier activation instructions are in indexed source history, not an active instruction block. <button class="conv-tb-btn" @click="selectVersion(readerContext.source_version)">Inspect source segment {{ readerContext.source_version }}</button></p>
       <details :key="`history:${readerIdentity}`" class="version-history" :open="segmentVersion !== null && segmentVersion !== undefined" @toggle="onVersionHistoryToggle">
        <summary>Segment history</summary>
        <ViewState v-if="conversationVersionsLoading" state="loading" title="Loading segment history" />
        <StatusBanner v-else-if="conversationVersionsError" tone="warning" :message="conversationVersionsError" />
        <div v-else class="version-list">
          <button v-for="version in conversationVersions" :key="version.entry_id" class="conv-tb-btn" @click="selectVersion(version.version)">Segment {{ version.version }}<span class="segment-genesis mono"> · {{ version.genesis_kind }}</span></button>
          <button class="conv-tb-btn" @click="selectVersion(null)">Current segment</button>
        </div>
      </details>
        <StatusBanner v-if="projection.error" tone="warning" :message="projection.error" />
        <details :key="`activations:${readerIdentity}`" class="activation-index segment-context" data-testid="activation-index">
         <summary>Activation entries · {{ projection.markers.length }}</summary>
        <span>Session {{ sessionId }} · segment {{ readerVersion }}{{ segmentVersion ? ' (exact selection)' : ' (current)' }}</span>
        <span>Markers retained in this segment only; inspect earlier segments for prior entries. Entry does not prove a provider call or completion.</span>
         <span v-if="!projection.error && projection.markers.length === 0">No activation markers retained in this segment</span>
        <ol v-else>
          <li v-for="marker in projection.markers" :key="marker.entry.id">
            Activation entry recorded · {{ marker.agentName }} · {{ marker.entry.timestamp }}
            <router-link :to="{ name: 'agent-detail', params: { id: sessionId }, query: { segment: String(readerVersion), entry: marker.entry.id } }">Open entry</router-link>
            <details><summary>Recorded identities</summary>
              <ExactValue :value="marker.entry.session_id" label="session ID" /> · <ExactValue :value="marker.entry.id" label="marker ID" /> · <ExactValue :value="marker.inputId" label="input ID" />
              <ExactValue v-if="marker.cardId" :value="marker.cardId" label="card ID" />
            </details>
          </li>
        </ol>
       </details>
      <StatusBanner v-if="!segmentVersion && conversationWarning" tone="warning" :message="conversationWarning" />
      <StatusBanner
        v-if="!segmentVersion && conversationRefreshError"
        tone="warning"
        :message="conversationRefreshError"
      />
      <StatusBanner v-if="entryId && entryTargetState === 'missing' && !projection.error" tone="warning" :message="`The requested conversation entry was not found in ${segmentVersion ? 'the selected exact' : 'the current'} segment.`" />
         <ConversationTimeline v-if="!projection.error" :key="exactVersion ? readerIdentity! : sessionId"
          :edge="history.edge.value" @older="history.load"
          :lost-position="timelineControls.lostPosition.value"
          :timeline="timelineControls.timeline.value"
          :expanded-ids="timelineControls.expandedIds.value"
          :image-context="imageContext"
          @inspecting="timelineControls.inspectingImage.value = $event"
          @toggle="timelineControls.toggleExpanded"
         />
       </template>
       </div>
  </div>
</template>
<script setup lang="ts">
import { computed, nextTick, provide, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { ComponentPublicInstance } from 'vue';
import { storeToRefs } from 'pinia';
import { useSelectedConversation } from '../../composables/useSelectedConversation';
import { useConversationHistory } from '../../composables/useConversationHistory';
import { pageKey } from '../../utils/agent-timeline';
import { useAgentStore } from '../../stores/agents';
import { useSyncStore } from '../../stores/sync';
import { revealConversationEntry, useAgentTimeline } from '../../composables/useAgentTimeline';
import ConversationTimeline from '../conversation/ConversationTimeline.vue';
import PanelHeader from '../ui/PanelHeader.vue';
import StatusBanner from '../ui/StatusBanner.vue';
import ViewState from '../ui/ViewState.vue';
import RawLlmExchangePanel from './RawLlmExchangePanel.vue';
import SelectedSessionStatus from './SelectedSessionStatus.vue';
import SelectedSegmentContext from './SelectedSegmentContext.vue';
import CurrentInstructions from './CurrentInstructions.vue';
import ExactValue from '../ui/ExactValue.vue';
import type { ConversationSessionId } from '../../api/contracts';
import { activationEntries } from '../../utils/agent-timeline/activation';
const props = defineProps<{ sessionId: ConversationSessionId; entryId: string | null; segmentVersion?: number | null; invalidSegment?: boolean }>();
const route = useRoute();
const router = useRouter();
const agentStore = useAgentStore();
const liveSync = useSyncStore();
const {
  currentSession,
  entries,
  conversationPage,
  conversationBaselineAccepted,
  conversationLoading: loading,
  conversationError: errorMsg,
  conversationRefreshError,
  conversationRefreshing,
  conversationUnauthorized,
  conversationWarning,
  conversationVersions,
  conversationVersionsLoading,
  conversationVersionsError,
  selectedConversationVersion,
  selectedConversationVersionLoading,
  selectedConversationVersionError,
} = storeToRefs(agentStore);
const exactVersion = computed(() => props.segmentVersion ?? null);
const selectedConversation = useSelectedConversation(props.sessionId, exactVersion);
const rawPanelOpen = ref(false);
const readerEntries = computed(() => exactVersion.value ? selectedConversationVersion.value?.entries ?? [] : entries.value);
const readerVersion = computed(() => exactVersion.value ? selectedConversationVersion.value?.version ?? null : conversationPage.value?.segment_version ?? null);
const readerContext = computed(() => selectedConversationVersion.value?.segment_context);
const readerIdentity = computed(() => exactVersion.value
  ? JSON.stringify(['exact', props.sessionId, exactVersion.value, selectedConversationVersion.value?.entry_id])
  : conversationPage.value && pageKey(conversationPage.value));
const imageContext = computed(() => {
  const segmentId = exactVersion.value && selectedConversationVersion.value?.entry_id;
  return segmentId && readerVersion.value ? { session_id: props.sessionId, segment_id: segmentId, segment_version: readerVersion.value } : undefined;
});
const readerLoading = computed(() => exactVersion.value ? selectedConversationVersionLoading.value : loading.value);
const readerError = computed(() => exactVersion.value ? selectedConversationVersionError.value : errorMsg.value);
const readerAccepted = computed(() => exactVersion.value ? selectedConversationVersion.value !== null : conversationBaselineAccepted.value);
const projection = computed(() => {
  try { return { markers: activationEntries(readerEntries.value), error: null }; }
  catch (error) { return { markers: [], error: error instanceof Error ? error.message : String(error) }; }
});
const displayEntries = computed(() => projection.value.error ? [] : readerEntries.value);
const history = useConversationHistory(computed(() =>
  exactVersion.value || props.invalidSegment || projection.value.error ? null : conversationPage.value),
  () => conversationUnauthorized.value || liveSync.connectionState === 'unauthorized');
const targetReleased = ref(false);
const timelineControls = useAgentTimeline(displayEntries, readerIdentity, () =>
  !!props.invalidSegment || exactVersion.value !== null || (!!props.entryId && !targetReleased.value), history);
watch([readerIdentity, exactVersion, () => props.entryId, () => props.invalidSegment], () => {
  targetReleased.value = false;
  timelineControls.invalidate();
}, { flush: 'sync' });
const showJump = computed(() => !props.invalidSegment && exactVersion.value === null &&
  (!timelineControls.pinnedToLatest.value || timelineControls.unseenCount.value > 0));
provide(revealConversationEntry, timelineControls.revealEntry);
const entryTargetState = ref<'idle' | 'found' | 'missing'>('idle');
const socketWaitingMessage = computed(() =>
  liveSync.connectionState === 'unauthorized'
    ? 'Live connection unauthorized. The conversation loads when an authorized browser connection is available.'
    : liveSync.connectionState === 'connected'
    ? 'Waiting for the live conversation subscription acknowledgement.'
    : 'Live sync is not connected. The conversation will load when the live connection is re-established.',
);
function onVersionHistoryToggle(event: Event): void { if ((event.currentTarget as HTMLDetailsElement).open) void selectedConversation.fetchVersions(); }
function selectVersion(version: number | null): void {
  const query = { ...route.query };
  delete query.entry;
  if (version === null) delete query.segment;
  else query.segment = String(version);
  void router.push({ name: 'agent-detail', params: { id: props.sessionId }, query });
}
function setTimelineScrollArea(el: Element | ComponentPublicInstance | null): void {
  timelineControls.scrollAreaRef.value = el instanceof HTMLElement ? el : null;
}
function jumpToLatest(): void {
  targetReleased.value = true;
  entryTargetState.value = 'idle';
  timelineControls.scrollAreaRef.value?.querySelector('.targeted-conversation-entry')?.classList.remove('targeted-conversation-entry');
  void timelineControls.jumpToLatest();
}
const target = computed(() => {
  if (!props.entryId || projection.value.error) return null;
  return readerEntries.value.find(entry => entry.id === props.entryId) ??
    history.current.value?.notices.find(entry => entry.id === props.entryId);
});
watch([target, readerIdentity, readerAccepted, readerLoading, readerError, () => props.sessionId, () => props.segmentVersion, () => props.entryId, () => props.invalidSegment], async (_values, previous, onCleanup) => {
  let cancelled = false;
  onCleanup(() => { cancelled = true; });
  const container = timelineControls.scrollAreaRef.value;
  const previousTarget = container?.querySelector<HTMLElement>('.targeted-conversation-entry')?.dataset.entryId;
  container?.querySelectorAll('.targeted-conversation-entry').forEach(row => row.classList.remove('targeted-conversation-entry'));
  if (!props.entryId || !readerAccepted.value || readerLoading.value || readerError.value || props.invalidSegment || projection.value.error || targetReleased.value) { entryTargetState.value = 'idle'; return; }
  const entryId = props.entryId;
  entryTargetState.value = 'idle';
  await nextTick();
  if (cancelled || targetReleased.value) return;
  const found = await timelineControls.revealEntry(entryId, previousTarget !== entryId || previous[1] !== readerIdentity.value);
  if (!cancelled && !targetReleased.value) entryTargetState.value = found ? 'found' : 'missing';
}, { flush: 'post', immediate: true });
</script>
<style scoped>
.conversation-container {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.conversation-container > :deep(.view-state) {
  padding: 32px;
  justify-content: center;
  text-align: center;
}
.conversation-container > :deep(.status-banner) {
  margin: 12px 16px 0;
}
.conv-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  min-block-size: 35px;
  padding: 3px 6px;
  background: var(--surface-1);
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}
.conv-header :deep(.ui-panel-header), .conv-jump-latest {
  min-inline-size: 0;
  max-inline-size: 100%;
  overflow-wrap: anywhere;
}
.conv-header :deep(.ui-panel-header) {
  margin-bottom: 0;
}
.conv-header :deep(.ui-panel-header__title) {
  text-transform: capitalize;
}
.conv-tb-btn {
  padding: 3px 8px;
  background: var(--surface-3);
  border: 1px solid var(--border);
  border-radius: 4px;
  color: var(--text);
  font-size: 15px;
  cursor: pointer;
  font-family: inherit;
}
.conv-rounds {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.segment-context, .version-history, .technical-details { margin:0; padding:6px; border:1px solid var(--border); border-radius:6px; background:var(--surface-2); color:var(--text); }
.conversation-refresh { color: var(--warn); overflow-wrap: anywhere; }
.conversation-reading-surface { font-size:15px; line-height:1.5; color:var(--text); }
.conversation-reading-surface > * { flex-shrink:0; min-width:0; }
.conversation-reading-surface summary { cursor:pointer; }
.conversation-reading-surface :deep(.code-block__pre) { max-height:none; overflow:visible; white-space:pre-wrap; overflow-wrap:anywhere; }
.conversation-reading-surface :deep(.code-block) { font-size:15px; }
.conversation-reading-surface :deep(p), .conversation-reading-surface :deep(summary) { color:var(--text); }
.activation-index { overflow-wrap: anywhere; }
.activation-index ol { margin: 4px 0; padding-left: 20px; }
.activation-index a { margin-left: 8px; color: var(--accent-2); }
.segment-genesis { font-size:15px; color:var(--text); }
.version-list { display:flex; flex-wrap:wrap; gap:6px; margin:8px 0; }
.conv-rounds :deep(.targeted-conversation-entry) { outline:2px solid var(--warn); outline-offset:2px; }
.conv-jump-latest {
  margin-inline-start: auto;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface-3);
  color: var(--accent-2);
  cursor: pointer;
  font: inherit;
  font-size: 12px;
  min-block-size: 28px;
  padding: 5px 8px;
}
.conv-jump-latest:focus-visible {
  outline: 2px solid var(--accent-2);
  outline-offset: 1px;
}
</style>
