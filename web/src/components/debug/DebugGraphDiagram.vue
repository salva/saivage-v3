<template>
  <div class="graph-inspector">
    <div class="graph-canvas" data-testid="debug-graph-svg">
      <svg
        :viewBox="`0 0 ${layout.width} ${layout.height}`"
        role="group"
        :aria-labelledby="titleId"
        :aria-describedby="descriptionId"
      >
        <title :id="titleId">{{ graph.card_type }} compiled workflow</title>
        <desc :id="descriptionId">
          Lifecycle entries lead to agent or action nodes and the DONE, BLOCKED, and FAILED terminal
          states. Select an entry, node, or terminal here, or an exact route in the adjoining key.
        </desc>
        <defs>
          <marker
            :id="markerId"
            viewBox="0 0 10 10"
            refX="12"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" />
          </marker>
        </defs>

        <g v-for="(entry, index) in graph.entries" :key="entry.entry">
          <path
            class="graph-link entry-link"
            :d="entryPath(index, entry.node_id)"
            :marker-end="`url(#${markerId})`"
          />
          <g
            class="graph-element graph-entry"
            role="button"
            tabindex="0"
            :aria-label="entryDescription(entry)"
            :aria-pressed="isSelected('entry', index)"
            @click="select('entry', index)"
            @keydown.enter.prevent="select('entry', index)"
            @keydown.space.prevent="select('entry', index)"
          >
            <rect x="20" :y="entryY(index)" width="180" height="48" rx="7" />
            <text x="110" :y="entryY(index) + 29" text-anchor="middle">{{ entry.entry }}</text>
          </g>
        </g>

        <path
          v-for="[key, members] in connections"
          :key="key"
          class="graph-link route-connection"
          :class="connectionClasses(members)"
          :d="edgePath(graph.edges[members[0]!]!)"
          :marker-end="`url(#${markerId})`"
        />

        <g
          v-for="(node, index) in graph.nodes"
          :key="node.node_id"
          class="graph-element graph-node"
          role="button"
          tabindex="0"
          :aria-label="nodeDescription(node)"
          :aria-pressed="isSelected('node', index)"
          @click="select('node', index)"
          @keydown.enter.prevent="select('node', index)"
          @keydown.space.prevent="select('node', index)"
        >
          <rect
            :x="nodePoint(node.node_id).x"
            :y="nodePoint(node.node_id).y"
            width="230"
            height="112"
            rx="9"
          />
          <text
            :x="nodePoint(node.node_id).x + 12"
            :y="nodePoint(node.node_id).y + 23"
            class="node-title"
          >
            {{ node.node_id }} ·
            {{
              node.execution.kind === 'agent' ? node.execution.agent_name : node.execution.action
            }}
          </text>
          <text :x="nodePoint(node.node_id).x + 12" :y="nodePoint(node.node_id).y + 44">
            {{
              node.execution.kind === 'agent'
                ? `route: ${node.execution.model.route}`
                : `contract: ${node.execution.contract_version}`
            }}
          </text>
          <text :x="nodePoint(node.node_id).x + 12" :y="nodePoint(node.node_id).y + 63">
            {{
              node.execution.kind === 'agent'
                ? `tools: ${node.execution.capabilities.grants.flatMap((grant) => grant.tools).length}`
                : `${node.execution.provider.kind}: ${node.execution.provider.name}`
            }}
          </text>
          <text :x="nodePoint(node.node_id).x + 12" :y="nodePoint(node.node_id).y + 82">
            records: {{ requirementLabel(node) }}
          </text>
          <text :x="nodePoint(node.node_id).x + 12" :y="nodePoint(node.node_id).y + 101">
            children: {{ childLabel(node) }}
          </text>
        </g>

        <g
          v-for="(terminal, index) in graph.terminals"
          :key="terminal.terminal"
          class="graph-element graph-terminal"
          role="button"
          tabindex="0"
          :aria-label="`${terminal.terminal} terminal node`"
          :aria-pressed="isSelected('terminal', index)"
          @click="select('terminal', index)"
          @keydown.enter.prevent="select('terminal', index)"
          @keydown.space.prevent="select('terminal', index)"
        >
          <rect :x="layout.terminalX" :y="terminalY(index)" width="150" height="54" rx="27" />
          <text :x="layout.terminalX + 75" :y="terminalY(index) + 33" text-anchor="middle">
            {{ terminal.terminal }}
          </text>
        </g>
      </svg>
    </div>
    <section class="route-key" :aria-labelledby="`${titleId}-key`">
      <h5 :id="`${titleId}-key`">Route key</h5>
      <p>These are installed possibilities, not observed transitions. Lines show connections; the key selects exact routes.</p>
      <p>Dashed singleton lines: cycle (long), runtime-owned (short), pending notifications (long–short). Shared connections use solid lines.</p>
      <div class="route-buttons">
        <button
          v-for="(route, index) in routes"
          :key="index"
          type="button"
          class="route-button"
          :aria-pressed="isSelected('edge', index)"
          :aria-describedby="route.description ? `${titleId}-route-${index}` : undefined"
          @click="select('edge', index)"
        >
          <span>{{ route.identity }}</span>
          <span class="route-selected-cue" aria-hidden="true">Selected</span>
          <span v-if="route.description" :id="`${titleId}-route-${index}`" hidden>{{ route.description }}</span>
        </button>
      </div>
      <p class="selection-summary" role="status">Selected: {{ selectedSummary }}</p>
    </section>
    <aside class="graph-details">
      <h5>Graph details</h5>
      <dl class="graph-summary">
        <dt>Permitted children</dt>
        <dd>{{ graph.permitted_child_types.join(', ') || 'none' }}</dd>
        <dt>Notification recipient</dt>
        <dd>{{ graph.notification_recipient }}</dd>
        <dt>Records</dt>
        <dd>
          <span v-for="record in graph.records" :key="record.name"
            >{{ record.name }} · {{ record.schema
            }}<template v-if="record.bootstrap"> · bootstrap</template
            ><template v-if="record.initialization">
              · node-entry template (format {{ record.initialization.format_version }})
              <details>
                <summary>Configured initializer template</summary>
                <pre>{{ record.initialization.template }}</pre>
              </details></template
            ><br
          /></span>
        </dd>
        <dt>Node initialization</dt>
        <dd>
          <span v-for="node in graph.nodes" :key="node.node_id"
            >{{ node.node_id }}: {{ node.initialize_records.join(', ') || 'none' }}<br
          /></span>
        </dd>
      </dl>
      <h5>Selected element details</h5>
      <pre><JsonText :text="detailJson" /></pre>
    </aside>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, type DeepReadonly } from 'vue';
import type { DebugGraph } from '../../api/types';
import JsonText from '../content/JsonText.vue';

type Graph = DeepReadonly<DebugGraph>;
type Edge = Graph['edges'][number];
const props = defineProps<{ graph: Graph }>();
type Selection = { kind: 'entry' | 'node' | 'edge' | 'terminal'; index: number };
const selection = ref<Selection>({ kind: 'node', index: 0 });
const titleId = computed(() => `debug-graph-title-${props.graph.card_type}`);
const descriptionId = computed(() => `${titleId.value}-description`);
const markerId = computed(() => `${titleId.value}-arrow`);

const connections = computed(() => {
  const grouped = new Map<string, number[]>();
  props.graph.edges.forEach((edge, index) => {
    const key = JSON.stringify([edge.source_node_id, edge.target.kind, targetName(edge)]);
    const members = grouped.get(key);
    if (members) members.push(index);
    else grouped.set(key, [index]);
  });
  return [...grouped];
});

const layout = computed(() => {
  const layers = new Map<string, number>();
  const queue: string[] = [];
  for (const entry of props.graph.entries)
    if (!layers.has(entry.node_id)) {
      layers.set(entry.node_id, 0);
      queue.push(entry.node_id);
    }
  while (queue.length) {
    const source = queue.shift()!;
    const nextLayer = (layers.get(source) ?? 0) + 1;
    for (const edge of props.graph.edges) {
      if (
        edge.runtime_owned ||
        edge.source_node_id !== source ||
        edge.target.kind !== 'node' ||
        layers.has(edge.target.node_id)
      )
        continue;
      layers.set(edge.target.node_id, nextLayer);
      queue.push(edge.target.node_id);
    }
  }
  const points = new Map<string, { x: number; y: number; layer: number }>();
  props.graph.nodes.forEach((node, index) => {
    const layer = layers.get(node.node_id) ?? 0;
    points.set(node.node_id, { x: 280 + layer * 300, y: 70 + index * 150, layer });
  });
  const maximumLayer = Math.max(0, ...Array.from(points.values(), (point) => point.layer));
  return {
    points,
    terminalX: 280 + (maximumLayer + 1) * 300,
    width: 780 + maximumLayer * 300,
    height: Math.max(560, props.graph.nodes.length * 150 + 100),
  };
});

watch(
  () => props.graph.card_type,
  () => {
    selection.value = { kind: 'node', index: 0 };
  },
);
function select(kind: Selection['kind'], index: number): void {
  selection.value = { kind, index };
}
function isSelected(kind: Selection['kind'], index: number): boolean {
  return selection.value.kind === kind && selection.value.index === index;
}
function connectionClasses(members: number[]) {
  const edge = props.graph.edges[members[0]!]!;
  const singleton = members.length === 1;
  const pending = edge.condition === 'pending_notifications';
  return {
    cycle: singleton && !edge.runtime_owned && !pending && isCycle(edge),
    'runtime-edge': singleton && edge.runtime_owned,
    'conditional-edge': singleton && pending,
    'selected-connection': selection.value.kind === 'edge' && members.includes(selection.value.index),
  };
}
function nodePoint(nodeId: string) {
  return layout.value.points.get(nodeId)!;
}
function entryY(index: number): number {
  return 60 + index * 75;
}
function terminalY(index: number): number {
  return 90 + index * 160;
}
function entryPath(index: number, targetId: string): string {
  const target = nodePoint(targetId);
  return `M 200 ${entryY(index) + 24} C 235 ${entryY(index) + 24}, 245 ${target.y + 56}, ${target.x} ${target.y + 56}`;
}
function edgePath(edge: Edge): string {
  const source = nodePoint(edge.source_node_id);
  const right = source.x + 230;
  let sx = right;
  const sy = source.y + 56;
  let tx: number;
  let ty: number;
  if (edge.target.kind === 'node') {
    const target = nodePoint(edge.target.node_id);
    if (edge.target.node_id === edge.source_node_id)
      return `M ${right - 25} ${source.y} C ${right + 50} ${source.y - 65}, ${source.x - 50} ${source.y - 65}, ${source.x + 25} ${source.y}`;
    if (target.layer === source.layer) {
      const controlX = right + (target.y < source.y ? 32 : 62);
      return `M ${right} ${source.y + 45} C ${controlX} ${source.y + 45}, ${controlX} ${target.y + 67}, ${right} ${target.y + 67}`;
    }
    const backward = target.layer < source.layer;
    sx = backward ? source.x : right;
    tx = backward ? target.x + 230 : target.x;
    ty = target.y + 56;
  } else {
    const terminal = edge.target.terminal;
    const index = props.graph.terminals.findIndex((candidate) => candidate.terminal === terminal);
    tx = layout.value.terminalX;
    ty = terminalY(index) + 27;
  }
  const middle = (sx + tx) / 2;
  return `M ${sx} ${sy} C ${middle} ${sy}, ${middle} ${ty}, ${tx} ${ty}`;
}
function isCycle(edge: Edge): boolean {
  return (
    edge.target.kind === 'node' &&
    nodePoint(edge.target.node_id).layer <= nodePoint(edge.source_node_id).layer
  );
}
function requirementLabel(node: Graph['nodes'][number]): string {
  return node.requirements.length
    ? node.requirements.map((item) => `${item.record_name}:${item.mode}/${item.gate}`).join(', ')
    : 'none';
}
function childLabel(node: Graph['nodes'][number]): string {
  const values = [...new Set([...node.child_creation_types, ...node.child_activation_types])];
  return values.length ? values.join(', ') : 'none';
}
function nodeDescription(node: Graph['nodes'][number]): string {
  const execution = node.execution;
  return execution.kind === 'agent'
    ? `${node.node_id} node, agent ${execution.agent_name}, model route ${execution.model.route}, ${execution.capabilities.grants.flatMap((grant) => grant.tools).length} tools, requirements ${requirementLabel(node)}`
    : `${node.node_id} action node, ${execution.action}, contract ${execution.contract_version}, ${execution.provider.kind} ${execution.provider.name}, requirements ${requirementLabel(node)}`;
}
function entryDescription(entry: Graph['entries'][number]): string {
  return `${entry.entry} lifecycle entry targets ${entry.node_id}${entry.prompt ? ` with prompt ${entry.prompt.reference}` : ''}`;
}
function targetName(edge: Edge): string {
  return edge.target.kind === 'node' ? edge.target.node_id : edge.target.terminal;
}
function edgeIdentity(edge: Edge): string {
  const branch = edge.route_id === edge.outcome ? edge.outcome : `${edge.outcome} (${edge.route_id})`;
  const runtime = edge.runtime_owned ? ' · runtime-owned' : '';
  const pending = edge.condition === 'pending_notifications' ? ' · pending notifications' : '';
  return `${edge.source_node_id} → ${branch} → ${targetName(edge)}${runtime}${pending}`;
}
function edgeDescription(edge: Edge): string {
  const facts = [];
  if (edge.export_records.length) facts.push(`exports ${edge.export_records.join(', ')}`);
  if (edge.promotion)
    facts.push(`promotion ${edge.promotion.kind}${edge.promotion.kind === 'latest-node' ? ` ${edge.promotion.node_id}` : ''}`);
  if (edge.test) facts.push(`when ${edge.test.field} ${edge.test.op} ${JSON.stringify(edge.test.value)}`);
  return facts.join('; ');
}
const routes = computed(() => props.graph.edges.map((edge) => ({
  identity: edgeIdentity(edge),
  description: edgeDescription(edge),
})));
const selectedDetail = computed(() => {
  const selected = selection.value;
  if (selected.kind === 'entry') return props.graph.entries[selected.index];
  if (selected.kind === 'node') return props.graph.nodes[selected.index];
  if (selected.kind === 'edge') return props.graph.edges[selected.index];
  return props.graph.terminals[selected.index];
});
const selectedSummary = computed(() => {
  const { kind, index } = selection.value;
  if (kind === 'entry') {
    const entry = props.graph.entries[index]!;
    return `${entry.entry} entry → ${entry.node_id}`;
  }
  if (kind === 'node') return `${props.graph.nodes[index]!.node_id} node`;
  if (kind === 'edge') return routes.value[index]!.identity;
  return `${props.graph.terminals[index]!.terminal} terminal`;
});
const detailJson = computed(() => JSON.stringify(selectedDetail.value, null, 2));
</script>

<style scoped>
.graph-inspector {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
}
.graph-canvas {
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-1);
  min-height: 630px;
}
svg {
  display: block;
  min-width: 720px;
  width: 100%;
  height: auto;
}
.graph-link {
  fill: none;
  stroke: var(--border-strong);
  stroke-width: 1.8;
  pointer-events: none;
}
.graph-link.cycle {
  stroke: var(--warn);
  stroke-dasharray: 7 5;
}
.graph-link.runtime-edge {
  stroke: var(--danger);
  stroke-dasharray: 3 5;
}
.graph-link.conditional-edge {
  stroke: var(--accent-2);
  stroke-dasharray: 9 4 2 4;
}
.graph-link.selected-connection {
  stroke: var(--accent);
  stroke-width: 3;
}
marker path {
  fill: context-stroke;
}
.graph-element {
  cursor: pointer;
  outline: none;
}
.graph-element rect {
  fill: var(--bg);
  stroke: var(--border-strong);
  stroke-width: 1.5;
}
.graph-element:focus rect,
.graph-element:hover rect {
  stroke: var(--accent-2);
  stroke-width: 3;
}
.graph-element[aria-pressed='true'] rect {
  stroke-width: 3;
  stroke-dasharray: 8 3;
}
.graph-entry rect {
  fill: var(--entry-user-bg);
}
.graph-terminal rect {
  fill: var(--surface-3);
}
text {
  fill: var(--text);
  font-size: 12px;
  font-family: 'SF Mono', monospace;
  pointer-events: none;
}
.node-title {
  fill: var(--accent-2);
  font-weight: 700;
}
.route-key {
  min-width: 0;
  overflow-wrap: anywhere;
}
.route-key h5,
.route-key p {
  margin: 0 0 6px;
}
.route-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.route-button {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
  max-width: 100%;
  padding: 6px 8px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--surface-1);
  color: var(--text);
  text-align: left;
  font: inherit;
  cursor: pointer;
  overflow-wrap: anywhere;
}
.route-button:focus-visible {
  outline: 2px solid var(--accent-2);
  outline-offset: 2px;
}
.route-button[aria-pressed='true'] {
  border-color: var(--accent);
}
.route-selected-cue {
  flex: none;
  visibility: hidden;
  font-weight: 700;
}
.route-button[aria-pressed='true'] .route-selected-cue {
  visibility: visible;
}
.route-key .selection-summary {
  margin: 8px 0 0;
}
.graph-details {
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-1);
  padding: 12px;
}
.graph-details h5 {
  margin: 0 0 10px;
  color: var(--text-muted);
  text-transform: uppercase;
  font-size: 11px;
}
.graph-summary {
  margin: 0 0 18px;
  font-size: 11px;
}
.graph-summary dt {
  color: var(--text-muted);
  font-weight: 700;
  margin-top: 8px;
}
.graph-summary dd {
  margin: 3px 0 0;
  color: var(--text);
}
.graph-details pre {
  margin: 0;
  color: var(--text);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
