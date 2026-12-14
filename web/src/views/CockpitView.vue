<template>
  <div class="cockpit-route" data-testid="route-cockpit">
    <aside class="cockpit-tree" aria-label="Card tree">
      <ViewState v-if="rootLoadState.status === 'loading' || rootLoadState.status === 'undiscovered'" state="loading" title="Loading cards" />
      <ViewState v-else-if="rootLoadState.status === 'error'" state="error" title="Could not load cards" :message="rootLoadState.error ?? undefined">
        <template #action><button type="button" @click="retryRoot">Retry</button></template>
      </ViewState>
      <div v-else class="cockpit-tree-scroll">
        <CardsTreeView
          :tree="orderedCardTree"
          :expanded-ids="effectiveExpandedTreeIds"
          :forced-expanded-ids="representedSelectedAncestorIds"
          :selected-card-id="subjectCardId"
          :load-state-for="cardStore.childrenLoadState"
          @toggle="toggleTreeNode"
          @retry="retryChildren"
          @select="selectCard"
        />
      </div>
    </aside>

    <section class="cockpit-center" aria-label="Card cockpit">
      <template v-if="isAgentRoute && exactRoute.parsed.value.kind === 'invalid'">
        <ViewState state="error" title="Invalid agent session" message="The route does not contain a canonical agent session identity." data-testid="session-invalid" />
      </template>
      <template v-else-if="isAgentRoute && !exactRoute.summary.value">
        <ViewState v-if="exactRoute.loading.value" state="loading" title="Resolving exact session scope" />
        <ViewState v-else-if="exactRoute.error.value" state="error" title="Session scope unavailable" :message="exactRoute.error.value">
          <template #action><button type="button" @click="exactRoute.resolve">Retry</button></template>
        </ViewState>
      </template>

      <template v-else-if="globalSession">
        <header class="session-global-header" data-testid="session-global-header">
          <h2 class="session-global-title">{{ globalSession.agent_name }} — Global session</h2>
          <ExactValue :value="globalSession.id" label="session ID" truncate />
          <p>This session is global: it is not owned by a card flow.</p>
        </header>
        <div class="global-session-reader" aria-label="Exact session reader">
          <AgentConversationView :key="globalSession.id" :session-id="globalSession.id" :entry-id="exactRoute.entryId.value" :segment-version="exactRoute.segment.value.kind === 'exact' ? exactRoute.segment.value.version : null" :invalid-segment="exactRoute.segment.value.kind === 'invalid'" />
        </div>
      </template>

      <template v-else>
        <div v-if="subjectCardId" class="cockpit-subject-bar" data-testid="cockpit-subject-bar">
          <span class="cockpit-subject-title" data-testid="cockpit-inspecting">Inspecting {{ subjectTitle }}</span>
          <span v-if="runtimeUnauthorized" class="cockpit-current-note">
            Runtime observation unauthorized.
            <button type="button" class="cockpit-goto-current" :disabled="runtimeBusy" @click="retryRuntime">Retry runtime observation</button>
          </span>
          <span v-else-if="lastKnownStatusAt" class="cockpit-current-note" data-testid="cockpit-last-observed">
            Last observed {{ formatTimestamp(lastKnownStatusAt) }}:
            <template v-if="currentCardId">
              selected card {{ currentWorkTitle }}.
              <router-link :to="{ name: 'card-detail', params: { id: currentCardId } }">Inspect {{ currentWorkTitle }}</router-link>
            </template>
            <template v-else>no current card was observed.</template>
            Runtime refresh failed.
            <button type="button" class="cockpit-goto-current" :disabled="runtimeBusy" @click="retryRuntime">Retry runtime observation</button>
          </span>
          <span v-else-if="runtimeLoaded && currentCardId && currentCardId !== subjectCardId" class="cockpit-current-note">
            Current work: <router-link :to="{ name: 'card-detail', params: { id: currentCardId } }">{{ currentWorkTitle }}</router-link>
            <button type="button" class="cockpit-goto-current" data-testid="go-to-current-work" @click="goToCurrentWork">Go to current work</button>
          </span>
          <span v-else-if="runtimeLoaded && !currentCardId" class="cockpit-current-note">No current work.</span>
        </div>

        <nav v-if="showFacetNav" class="cockpit-facet-nav" aria-label="Card facets" data-testid="cockpit-facet-nav">
          <template v-for="item in facetItems" :key="item.id">
            <router-link v-if="item.enabled" class="cockpit-facet-link" :class="{ active: facet === item.id }" :to="facetLink(item.id)">{{ item.label }}</router-link>
            <span v-else class="cockpit-facet-link disabled" aria-disabled="true">{{ item.label }}</span>
          </template>
        </nav>

        <template v-if="routeMode === 'home' && !subjectCardId">
          <ViewState v-if="runtimeUnauthorized" state="unauthorized" title="Runtime observation unauthorized" message="The operator API rejected this browser. Runtime-controlled selection is unavailable.">
            <template #action><button type="button" :disabled="runtimeBusy" @click="retryRuntime">Retry runtime observation</button></template>
          </ViewState>
          <ViewState v-else-if="!runtimeLoaded && runtimeLoading" state="loading" title="Observing runtime" message="The current work selection appears once the runtime observation is accepted." />
          <ViewState v-else-if="!runtimeLoaded && runtimeError" state="error" title="Runtime observation failed" :message="runtimeError">
            <template #action><button type="button" @click="retryRuntime">Retry</button></template>
          </ViewState>
          <ViewState v-else-if="!runtimeLoaded" state="loading" title="Runtime observation not yet accepted" message="Current work is unknown until the runtime observation is accepted; absence is not guessed." />
          <ViewState v-else-if="lastKnownStatusAt" state="stale" title="No current card was observed" :message="`Last observed ${formatTimestamp(lastKnownStatusAt)}. Runtime refresh failed.`" data-testid="home-no-current">
            <template #action><button type="button" :disabled="runtimeBusy" @click="retryRuntime">Retry runtime observation</button></template>
          </ViewState>
          <ViewState v-else state="empty" title="No current work" message="The project is not executing a current card. This is accepted absence, not an executing root." data-testid="home-no-current" />
        </template>
        <ViewState v-else-if="routeMode === 'cards' && !subjectCardId" state="empty" title="Select a card to inspect" message="The tree is the cockpit's structural spine. Exact card URLs always take precedence over automatic selection." />

        <template v-else-if="subjectCardId && isCardSession">
          <CardFlowHeader
            v-if="subjectDetail || cardUnavailable"
            class="conversation-context-header"
            :card-id="subjectCardId"
            :detail="subjectDetail"
            :detail-stale="selectedDetailFreshness.stale"
            :flow-unavailable="cardUnavailable"
            :position="subjectPosition"
            :last-known-status-at="lastKnownStatusAt"
          />
          <StatusBanner v-if="selectedDetailFreshness.stale" tone="warning" title="Card detail is stale" :message="selectedDetailFreshness.refreshError ?? 'Refreshing card detail.'">
            <template #action><button v-if="selectedDetailFreshness.staleReason === 'refresh-failed'" type="button" @click="retryDetail">Retry</button></template>
          </StatusBanner>
          <StatusBanner v-else-if="routeLoading" tone="stale" title="Requesting admitted card context" message="The exact conversation remains available while its owning card context loads." />
          <StatusBanner v-else-if="detailError && !cardUnavailable" tone="danger" :title="detailErrorTitle" :message="detailError.message">
            <template #action><button type="button" @click="reloadDetail">Retry</button></template>
          </StatusBanner>
          <CardConversationsFacet
            :card-id="subjectCardId"
            :detail="subjectDetail"
            :selected-session-id="exactRoute.sessionId.value"
            :entry-id="exactRoute.entryId.value"
            :segment-version="exactRoute.segment.value.kind === 'exact' ? exactRoute.segment.value.version : null"
            :invalid-segment="exactRoute.segment.value.kind === 'invalid'"
            :rail-admitted="!!subjectDetail"
          />
        </template>

        <template v-else-if="subjectCardId">
          <ViewState v-if="routeLoading" state="loading" title="Loading card" />
          <ViewState v-else-if="showNotFound" state="error" title="Card not found" message="This card is not available in the current hierarchy. This link may be obsolete after a reset." />
          <StatusBanner v-else-if="detailError && !subjectDetail" tone="danger" :title="detailErrorTitle" :message="detailError.message">
            <template #action><button type="button" @click="reloadDetail">Retry</button></template>
          </StatusBanner>
          <template v-else-if="subjectDetail">
            <StatusBanner v-if="selectedDetailFreshness.stale" tone="warning" title="Card detail is stale" :message="selectedDetailFreshness.refreshError ?? 'Refreshing card detail.'">
              <template #action><button v-if="selectedDetailFreshness.staleReason === 'refresh-failed'" type="button" @click="retryDetail">Retry</button></template>
            </StatusBanner>
            <CardFlowHeader :card-id="subjectCardId" :detail="subjectDetail" :detail-stale="selectedDetailFreshness.stale" :position="subjectPosition" :last-known-status-at="lastKnownStatusAt" />
            <CardOverviewFacet v-if="facet === 'overview'" :card-id="subjectCardId" :detail="subjectDetail" />
            <CardConversationsFacet v-else-if="facet === 'conversations'" :card-id="subjectCardId" :detail="subjectDetail" :selected-session-id="null" :entry-id="null" :rail-admitted="true" />
            <CardExecutionsFacet v-else-if="facet === 'executions'" :card-id="subjectCardId" />
            <CardRecordsFacet v-else-if="facet === 'records'" :card-id="subjectCardId" :record-refinement="recordRefinement" />
            <CardEvidenceFacet v-else :card-id="subjectCardId" />
          </template>
        </template>
      </template>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { storeToRefs } from 'pinia';
import type { AgentSession, DetailErrorState } from '../api/types';
import { cardRouteChain, useCardStore } from '../stores/cards';
import { useRuntimeStore } from '../stores/runtime';
import { useCardBrowserReadModel } from '../composables/useCardBrowserReadModel';
import { useExactSessionRoute } from '../composables/useExactSessionRoute';
import { formatTimestamp } from '../utils/timestamp';
import CardsTreeView from '../components/cards/CardsTreeView.vue';
import AgentConversationView from '../components/agents/AgentConversationView.vue';
import CardFlowHeader from '../components/cockpit/CardFlowHeader.vue';
import CardOverviewFacet from '../components/cockpit/CardOverviewFacet.vue';
import CardConversationsFacet from '../components/cockpit/CardConversationsFacet.vue';
import CardExecutionsFacet from '../components/cockpit/CardExecutionsFacet.vue';
import CardRecordsFacet from '../components/cockpit/CardRecordsFacet.vue';
import CardEvidenceFacet from '../components/cockpit/CardEvidenceFacet.vue';
import ExactValue from '../components/ui/ExactValue.vue';
import ViewState from '../components/ui/ViewState.vue';
import StatusBanner from '../components/ui/StatusBanner.vue';

type Facet = 'overview' | 'conversations' | 'executions' | 'records' | 'evidence';
const route = useRoute();
const router = useRouter();
const cardStore = useCardStore();
const runtimeStore = useRuntimeStore();
const exactRoute = useExactSessionRoute();
const { selectedDetail, selectedDetailError, selectedDetailLoading, selectedDetailFreshness } = storeToRefs(cardStore);
const { loaded: runtimeLoaded, loading: runtimeLoading, refreshing: runtimeRefreshing, error: runtimeError, unauthorized: runtimeUnauthorized, currentCardId, lastKnownStatusAt } = storeToRefs(runtimeStore);
const runtimeBusy = computed(() => runtimeLoading.value || runtimeRefreshing.value);

const isAgentRoute = computed(() => route.name === 'agent-detail');
const routeMode = computed<'home' | 'cards' | 'agent'>(() => route.name === 'home' ? 'home' : isAgentRoute.value ? 'agent' : 'cards');
const cardSession = computed<AgentSession | null>(() => exactRoute.summary.value?.session_scope === 'card' ? exactRoute.summary.value : null);
const globalSession = computed<AgentSession | null>(() => exactRoute.summary.value?.session_scope === 'global' ? exactRoute.summary.value : null);
const isCardSession = computed(() => cardSession.value !== null);
const subjectCardId = computed<string | null>(() => {
  if (cardSession.value) return cardSession.value.card_id;
  if (routeMode.value === 'home') return runtimeLoaded.value && !runtimeUnauthorized.value ? currentCardId.value : null;
  if (routeMode.value === 'cards') return typeof route.params.id === 'string' ? route.params.id || null : null;
  return null;
});
const facet = computed<Facet>(() => {
  if (isCardSession.value) return 'conversations';
  const value = route.query.facet;
  return value === 'conversations' || value === 'executions' || value === 'records' || value === 'evidence' ? value : 'overview';
});
const recordRefinement = computed(() => ({
  record: typeof route.query.record === 'string' ? route.query.record : null,
  version: typeof route.query.version === 'string' && /^[1-9][0-9]*$/.test(route.query.version) ? Number(route.query.version) : null,
}));
const { orderedCardTree, rootLoadState, effectiveExpandedTreeIds, representedSelectedAncestorIds, toggleTreeNode } = useCardBrowserReadModel(cardStore, () => subjectCardId.value);
const ownsRoute = computed(() => cardStore.selectedCardId === subjectCardId.value);
const subjectDetail = computed(() => ownsRoute.value && selectedDetail.value?.cardId === subjectCardId.value ? selectedDetail.value.card : null);
const detailError = computed<DetailErrorState | null>(() => ownsRoute.value ? selectedDetailError.value : null);
const validRoute = computed(() => !subjectCardId.value || cardRouteChain(subjectCardId.value).length > 0);
const routeLoading = computed(() => validRoute.value && !subjectDetail.value && (!ownsRoute.value || selectedDetailLoading.value));
const showNotFound = computed(() => !validRoute.value || detailError.value?.kind === 'not-found');
const cardUnavailable = computed(() => isCardSession.value && detailError.value?.kind === 'not-found');
const showFacetNav = computed(() => !!subjectCardId.value && (isCardSession.value || !!subjectDetail.value));
const facetItems = computed<Array<{ id: Facet; label: string; enabled: boolean }>>(() => [
  { id: 'overview', label: 'Overview', enabled: !isCardSession.value || !!subjectDetail.value },
  { id: 'conversations', label: 'Conversations', enabled: true },
  { id: 'executions', label: 'Executions', enabled: !isCardSession.value || !!subjectDetail.value },
  { id: 'records', label: 'Records & History', enabled: !isCardSession.value || !!subjectDetail.value },
  { id: 'evidence', label: 'Evidence', enabled: !isCardSession.value || !!subjectDetail.value },
]);
const detailErrorTitle = computed(() => {
  switch (detailError.value?.kind) {
    case 'unauthorized': return 'Unauthorized';
    case 'not-found': return 'Card not found';
    case 'server': return 'Card detail unavailable';
    case 'network': return 'Network error';
    default: return 'Card detail error';
  }
});
const subjectPosition = computed(() => subjectCardId.value && !runtimeUnauthorized.value ? runtimeStore.cardWorkflowPosition(subjectCardId.value) : null);
const subjectTitle = computed(() => subjectDetail.value?.title ?? subjectCardId.value ?? '');
const currentWorkTitle = computed(() => currentCardId.value ? cardStore.hierarchyCardById(currentCardId.value)?.title ?? currentCardId.value : '');

watch(subjectCardId, (id) => {
  if (id && cardRouteChain(id).length > 0) {
    void cardStore.ensureRouteVisible(id);
    if (cardStore.selectedCardId !== id) void cardStore.fetchCardDetail(id).catch(() => {});
  } else if (!id && (!isAgentRoute.value || globalSession.value)) cardStore.clearCardSelection();
}, { immediate: true });
watch(() => cardStore.hierarchySlicesByParentId, (current, previous) => {
  const id = subjectCardId.value;
  if (!id) return;
  const ancestors = new Set(cardRouteChain(id).slice(0, -1));
  if (Object.keys(current).some((parentId) => ancestors.has(parentId) && current[parentId] !== previous?.[parentId] && !cardStore.childrenLoadState(parentId).stale)) void cardStore.ensureRouteVisible(id);
}, { deep: false });

function retryRoot(): void { void cardStore.retryChildren('project').catch(() => {}); }
function retryChildren(id: string): void { void cardStore.retryChildren(id).catch(() => {}); }
function selectCard(id: string): void { void router.push({ name: 'card-detail', params: { id } }); }
function facetLink(name: Facet) {
  if (name === 'conversations' && isCardSession.value) return route.fullPath;
  return { name: 'card-detail', params: { id: subjectCardId.value ?? '' }, query: name === 'overview' ? {} : { facet: name } };
}
function goToCurrentWork(): void { if (currentCardId.value) void router.push({ name: 'card-detail', params: { id: currentCardId.value } }); }
function retryRuntime(): void { void runtimeStore.fetchState().catch(() => {}); }
async function reloadDetail(): Promise<void> { if (subjectCardId.value) await cardStore.fetchCardDetail(subjectCardId.value).catch(() => {}); }
async function retryDetail(): Promise<void> { await cardStore.retryCardDetail(); }
</script>

<style scoped>
.cockpit-route { display: grid; grid-template-columns: minmax(210px, 1fr) minmax(0, 5fr); height: 100%; min-height: 0; min-width: 0; overflow: hidden; }
.cockpit-tree { display: flex; flex-direction: column; min-width: 0; min-height: 0; border-right: 1px solid var(--border); background: var(--bg); }
.cockpit-tree-scroll { flex: 1; overflow-y: auto; min-height: 0; }
.cockpit-tree > :deep(.view-state) { padding: 24px 12px; justify-content: center; text-align: center; }
.cockpit-center { display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; }
.cockpit-subject-bar { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; padding: 6px 16px; border-bottom: 1px solid var(--surface-3); background: var(--surface-2); font-size: 12px; color: var(--text-muted); flex-shrink: 0; }
.cockpit-subject-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cockpit-current-note a { color: var(--accent-2); text-decoration: underline; }
.cockpit-goto-current { margin-left: 8px; padding: 2px 10px; border: 1px solid var(--border-strong); border-radius: 6px; background: var(--surface-2); color: var(--text); font: inherit; font-size: 11px; cursor: pointer; }
.cockpit-facet-nav { display: flex; gap: 2px; padding: 4px 16px; border-bottom: 1px solid var(--border); background: var(--surface-1); flex-shrink: 0; overflow-x: auto; }
.cockpit-facet-link { flex: 0 0 auto; padding: 4px 12px; border-radius: 6px 6px 0 0; font-size: 12px; font-weight: 600; color: var(--text-muted); text-decoration: none; }
.cockpit-facet-link:hover { color: var(--text); background: var(--surface-3); }
.cockpit-facet-link.active { color: var(--accent-2); background: var(--entry-user-bg); }
.cockpit-facet-link.disabled { opacity: .45; cursor: not-allowed; }
.cockpit-center > :deep(.view-state) { padding: 32px; justify-content: center; text-align: center; }
.cockpit-center > :deep(.status-banner) { margin: 8px 16px; }
.cockpit-center > :deep(.overview-facet), .cockpit-center > :deep(.conversations-facet), .cockpit-center > :deep(.records-facet), .global-session-reader { flex: 1; min-height: 0; min-width: 0; }
.cockpit-center > :deep(.card-flow-header) { max-block-size: 32%; }
.cockpit-center > :deep(.conversation-context-header) { max-block-size: 21%; }
.cockpit-center > :deep(.overview-facet) { overflow-y: auto; }
.session-global-header { padding: 12px 16px; border-bottom: 1px solid var(--border); background: var(--surface-1); flex-shrink: 0; }
.session-global-title { margin: 0; font-size: 16px; text-transform: capitalize; }
.session-global-header p { margin: 6px 0 0; font-size: 11px; color: var(--text-muted); }
.global-session-reader { display: flex; flex-direction: column; overflow: hidden; }
@media (max-width: 680px) { .cockpit-route { grid-template-columns: minmax(150px, 2fr) minmax(0, 5fr); } .cockpit-facet-nav { padding-inline: 6px; } .cockpit-facet-link { padding-inline: 8px; } }
</style>
