<template>
  <header
    class="card-flow-header"
    :data-flow-unavailable="flowUnavailable ? 'true' : undefined"
    aria-label="Card workflow context and technical details"
    tabindex="0"
  >
    <div class="flow-title-row">
      <h2 class="flow-title" data-testid="card-flow-title">{{ admittedDetail?.title ?? cardId }}</h2>
      <span v-if="admittedDetail" class="flow-kind">{{ labelForCardType(admittedDetail.type) }}</span>
      <StatusBadge v-if="admittedDetail" :status="statusForCard(admittedDetail.lifecycle.status)" />
      <span class="flow-id mono" :title="cardId" data-testid="card-flow-id">{{ cardId }}</span>
      <span v-if="flowUnavailable" class="flow-unavailable" data-testid="card-flow-unavailable"
        >Card flow unavailable</span
      >
    </div>

    <nav
      v-if="!flowUnavailable && chainCards.length"
      class="flow-chain-nav"
      aria-label="Represented card path"
    >
      <ol class="flow-chain" data-testid="card-flow-chain">
        <li v-for="card in chainCards" :key="card.id">
          <router-link :to="{ name: 'card-detail', params: { id: card.id } }">{{
            card.title
          }}</router-link>
        </li>
      </ol>
    </nav>
    <p
      v-else-if="flowUnavailable"
      class="flow-unavailable-note"
      data-testid="card-flow-context-unavailable"
    >
      The represented chain for this card is unavailable. No hierarchy is inferred.
    </p>

    <p class="flow-position" data-testid="card-flow-position">
      <strong>{{ lastKnownStatusAt && position ? 'Last-observed workflow step:' : 'Observed workflow step:' }}</strong>
      {{ observedPosition }}
      <time v-if="position && lastKnownStatusAt" :datetime="lastKnownStatusAt"> · {{ formatTimestamp(lastKnownStatusAt) }}</time>
    </p>

    <details class="flow-technical" data-testid="card-flow-technical">
      <summary>Workflow &amp; technical details</summary>
      <div class="flow-technical-body">
        <section>
          <h3>{{ lastKnownStatusAt && position ? 'Exact last-observed workflow position' : 'Exact workflow observation' }}</h3>
          <p v-if="position" class="mono" data-testid="card-flow-exact-position">
            {{ exactPosition }}
          </p>
          <p v-else>
            No current workflow position is available. This does not mean idle or finished.
          </p>
          <p v-if="position && lastKnownStatusAt">
            Last observed <time :datetime="lastKnownStatusAt">{{ formatTimestamp(lastKnownStatusAt) }}</time>; not a current position.
          </p>
          <p>
            Workflow position is a runtime observation; it does not prove that an agent or session
            is currently busy.
          </p>
        </section>

        <section v-if="admittedDetail">
          <h3>Card publication</h3>
          <p>Card revision {{ admittedDetail.version_seq }} · updated {{ fmtDate(admittedDetail.updated_at) }}</p>
          <p>
            Card revision counts all mutations, including private queue selection changes; not every
            revision is retained ordinary history. It is not a measure of work completed.
          </p>
        </section>

        <section>
          <h3>Configured outcomes</h3>
          <template v-if="graph">
            <p v-if="position && !matchedPosition">The observation does not match this configured workflow.</p>
            <WorkflowRoutes
              v-else-if="observedGroup?.edges.length"
              :edges="observedGroup.edges"
              data-testid="card-flow-outcomes"
            />
            <p v-else-if="observedEntry" data-testid="card-flow-outcomes">
              Configured entry {{ observedEntry.entry }} activates node {{ observedEntry.node_id }}.
            </p>
            <p v-else-if="matchedPosition?.kind === 'terminal'">
              The observed terminal has no configured outgoing outcomes.
            </p>
            <p v-else>The observation is not pinned to configured outgoing outcomes.</p>
            <p v-if="matchedPosition && lastKnownStatusAt">These outcomes are conditional on the last-observed position.</p>
            <p>Configured outcomes are possibilities, not predictions or history.</p>
          </template>
          <ViewState
            v-else-if="graphsLoading"
            state="loading"
            title="Loading configured workflow"
          />
          <ViewState
            v-else-if="graphsError"
            state="error"
            title="Configured workflow unavailable"
            :message="graphsError"
          >
            <template #action><button type="button" @click="retryGraphs">Retry</button></template>
          </ViewState>
          <p v-else>No installed workflow is available for this card type.</p>
        </section>

        <section v-if="graph" class="flow-graph-details">
          <h3>Configured workflow ({{ graph.card_type }})</h3>
          <p>Installed possibilities, not history, execution order or predictions.</p>
          <section v-for="{ node, entries, edges } in groups" :key="node.node_id" class="flow-node" :data-node-id="node.node_id">
            <h4>
              Node <span class="mono">{{ node.node_id }}</span>
              <span
                v-if="observedGroup?.node === node && lastKnownStatusAt === null && !detailStale"
                class="observed-node"
              >Observed node</span>
            </h4>
            <p class="node-identity">
              <template v-if="node.execution.kind === 'agent'">Agent {{ node.execution.agent_name }}</template>
              <template v-else>Action {{ node.execution.action }} · contract {{ node.execution.contract_version }} · provider {{ node.execution.provider.kind }} {{ node.execution.provider.name }}</template>
              · {{ node.purpose === 'git-correction' ? 'Git correction' : 'Product' }}
            </p>
            <p v-if="entries.length" class="node-entries">Entries: {{ entries.map(item => item.entry).join(', ') }}</p>
            <WorkflowRoutes v-if="edges.length" :edges="edges" />
          </section>
          <h4>Terminals</h4>
          <ul class="flow-labels">
            <li v-for="terminal in graph.terminals" :key="terminal.terminal">{{ terminal.terminal }}</li>
          </ul>
          <h4>Records</h4>
          <ul class="flow-labels">
            <li v-for="record in graph.records" :key="record.name">{{ record.name }}{{ record.bootstrap ? ' (bootstrap)' : '' }}</li>
          </ul>
        </section>
      </div>
    </details>
  </header>
</template>

<script setup lang="ts">
import { computed, watch } from 'vue';
import type { CardDetail, CardWorkflowPosition, WorkflowPresentation } from '../../api/types';
import { cardRouteChain, useCardStore } from '../../stores/cards';
import { useWorkflowPresentationStore } from '../../stores/workflowPresentation';
import { formatRecentTimestamp, formatTimestamp } from '../../utils/timestamp';
import { labelForCardType, statusForCard } from '../../utils/status';
import { positionGloss } from '../../utils/legibility';
import StatusBadge from '../ui/StatusBadge.vue';
import ViewState from '../ui/ViewState.vue';
import WorkflowRoutes from './WorkflowRoutes.vue';

const props = defineProps<{
  cardId: string;
  detail: CardDetail | null;
  detailStale: boolean;
  flowUnavailable?: boolean;
  position: CardWorkflowPosition | null;
  lastKnownStatusAt: string | null;
}>();

const cardStore = useCardStore();
const presentations = useWorkflowPresentationStore();
const admittedDetail = computed(() => !props.flowUnavailable && props.detail?.id === props.cardId ? props.detail : null);
const presentation = computed(() => admittedDetail.value ? presentations.scope(admittedDetail.value.type) : null);
const graphsLoading = computed(() => presentation.value?.loading ?? false);
const graphsError = computed(() => presentation.value?.error ?? null);
watch(
  () => admittedDetail.value?.type,
  (type) => {
    if (type) void presentations.fetch(type);
  },
  { immediate: true },
);
function retryGraphs(): void {
  if (admittedDetail.value) void presentations.fetch(admittedDetail.value.type);
}
function fmtDate(ts: string): string {
  return formatRecentTimestamp(ts);
}

const chainCards = computed(() =>
  cardRouteChain(props.cardId)
    .map((id) => cardStore.hierarchyCardById(id))
    .filter((card): card is NonNullable<typeof card> => card !== null),
);

const graph = computed(() => presentation.value?.value ?? null);

interface NodeGroup {
  node: WorkflowPresentation['nodes'][number];
  entries: WorkflowPresentation['entries'];
  edges: WorkflowPresentation['edges'];
}

const groups = computed(() => {
  const workflow = graph.value;
  if (!workflow) return [];
  const ordered = workflow.nodes.map<NodeGroup>((node) => ({ node, entries: [], edges: [] }));
  const byId = new Map(ordered.map(group => [group.node.node_id, group]));
  for (const entry of workflow.entries) byId.get(entry.node_id)!.entries.push(entry);
  for (const edge of workflow.edges) byId.get(edge.source_node_id)!.edges.push(edge);
  return ordered;
});

const typedPosition = computed(() => props.position?.cardType === graph.value?.card_type ? props.position : null);
const observedGroup = computed(() => {
  const position = typedPosition.value;
  if (position?.kind !== 'node') return null;
  return groups.value.find(group => group.node.node_id === position.nodeId);
});
const matchedPosition = computed(() => {
  const position = typedPosition.value;
  return position?.kind === 'node' && !observedGroup.value ? null : position;
});
const observedEntry = computed(() => {
  const position = matchedPosition.value;
  if (position?.kind === 'entry') return graph.value?.entries.find(item => item.entry === position.entry);
});

const observedPosition = computed(() => {
  const position = props.position;
  if (!position) return 'No current workflow position is available.';
  if (position.kind === 'node')
    return (
      positionGloss(position, observedGroup.value ? graph.value : null) ??
      'Workflow details are unavailable for the observed node.'
    );
  if (position.kind === 'entry') return 'At a configured workflow entry.';
  if (position.kind === 'ready') return 'Ready for a configured workflow entry.';
  return 'At a configured terminal; this is not lifecycle acceptance.';
});

const exactPosition = computed(() => {
  const position = props.position;
  if (!position) return '';
  const identity = `type ${position.cardType}; state ${position.stateId}`;
  if (position.kind === 'node')
    return `${identity}; node ${position.nodeId}; execution ordinal ${position.executionOrdinal}`;
  if (position.kind === 'entry') return `${identity}; entry ${position.entry}`;
  if (position.kind === 'ready') return `${identity}; ready`;
  return `${identity}; terminal ${position.terminal}`;
});
</script>

<style scoped>
.card-flow-header {
  box-sizing: border-box;
  display: flex;
  flex: 0 1 auto;
  flex-direction: column;
  gap: 7px;
  min-height: 0;
  max-block-size: 45%;
  overflow-y: auto;
  padding: 10px 16px;
  background: var(--surface-1);
  border-bottom: 1px solid var(--border);
  overflow-wrap: anywhere;
}
.card-flow-header:focus-visible,
.flow-technical > summary:focus-visible,
.flow-technical-body button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.flow-title-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
}
.flow-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: var(--text);
}
.flow-id {
  font-size: 11px;
  color: var(--text-muted);
}
.flow-kind {
  font-size: 11px;
  padding: 1px 8px;
  border-radius: 999px;
  border: 1px solid var(--border-strong);
  color: var(--text-muted);
}
.flow-unavailable {
  font-size: 11px;
  font-weight: 700;
  color: var(--warn);
  border: 1px solid var(--entry-warn-border);
  padding: 2px 8px;
  border-radius: 6px;
}
.flow-chain {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  font-size: 11px;
}
.flow-chain li:not(:last-child)::after {
  content: '›';
  color: var(--border-strong);
  margin-left: 4px;
}
.flow-chain a {
  color: var(--accent-2);
  text-decoration: underline;
}
.flow-position,
.flow-unavailable-note {
  margin: 0;
  font-size: 12px;
  color: var(--text);
}
.flow-unavailable-note {
  color: var(--warn);
}
.flow-technical > summary {
  cursor: pointer;
  font-size: 12px;
  color: var(--text-muted);
  font-weight: 600;
}
.flow-technical-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-top: 8px;
  font-size: 13px;
  line-height: 1.45;
  color: var(--text);
}
.flow-technical-body section {
  min-width: 0;
}
.flow-technical-body h3,
.flow-technical-body h4 {
  margin: 0 0 4px;
  font-size: 14px;
  color: var(--text);
}
.flow-technical-body p {
  margin: 2px 0;
}
.flow-node {
  margin: 8px 0;
  padding: 8px 10px 2px;
  background: var(--surface-2);
  border: 1px solid var(--border-strong);
  border-radius: 6px;
}
.observed-node {
  display: inline-block;
  margin-left: 6px;
  padding: 1px 6px;
  border: 1px solid currentColor;
  color: var(--accent-2);
  font-size: 12px;
  border-radius: 4px;
}
.flow-labels {
  padding: 0;
  margin: 0 0 8px;
  list-style: none;
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
}
.flow-technical-body :deep(.view-state) {
  padding: 8px 0;
}
.mono {
  font-family: var(--font-mono);
}
</style>
