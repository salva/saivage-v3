<template>
  <div class="tree-container">
    <div v-if="tree.length === 0" class="tree-empty">No cards available.</div>
    <ul v-else class="tree-list" :style="{ '--levels': renderedTree.levels }">
      <li v-for="node in renderedTree.rows" :key="node.card.id" :style="{ '--depth': node.depth }">
        <div
          class="tree-node"
          :class="{ selected: selectedCardId === node.card.id, shallow: node.depth === 1 || node.depth === 2 }"
        >
          <button
            v-if="canDiscoverChildren(node)"
            type="button"
            class="node-toggle"
            :disabled="isRouteForced(node.card.id) || loadStateFor(node.card.id).status === 'loading'"
            :aria-label="toggleLabel(node)"
            :aria-expanded="childrenShown(node)"
            :aria-describedby="diagnosticId(node.card.id)"
            @click="toggle($event, node.card.id)"
          >{{ loadStateFor(node.card.id).status === 'loading' ? '…' : childrenShown(node) ? '▾' : '▸' }}</button>
          <span v-else class="node-toggle placeholder" aria-hidden="true"></span>
          <SelectableRow
            class="node-select"
            :selected="selectedCardId === node.card.id"
            :aria-label="selectionLabel(node)"
            :title="selectionLabel(node)"
            :aria-describedby="diagnosticId(node.card.id)"
            @select="emit('select', node.card.id)"
          >
            <span class="state-ball" :class="`card-status-${node.card.status}`" aria-hidden="true"></span>
            <span class="node-title">{{ node.card.title }}</span>
            <span v-if="node.logicalPath" class="node-path">{{ node.logicalPath }}</span>
            <span class="node-kind">{{ labelForCardType(node.card.type) }}</span>
          </SelectableRow>
          <button
            v-if="loadStateFor(node.card.id).status === 'error' || loadStateFor(node.card.id).staleReason === 'refresh-failed'"
            type="button"
            class="node-retry"
            :aria-label="`Retry children of ${node.card.title}`"
            :aria-describedby="diagnosticId(node.card.id)"
            @click="retry($event, node.card.id)"
          >Retry</button>
        </div>
        <div v-if="diagnosticId(node.card.id)" :id="diagnosticId(node.card.id)" class="node-error">
          <span v-if="loadStateFor(node.card.id).stale" class="node-stale">Stale: </span>
          {{ loadStateFor(node.card.id).status === 'error'
            ? loadStateFor(node.card.id).error
            : loadStateFor(node.card.id).refreshError ?? 'Refreshing card branch.' }}
        </div>
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { computed, useId } from 'vue';
import type { CardTreeNode, ChildrenLoadState } from '../../stores/cards';
import { labelForCardType } from '../../utils/status';
import SelectableRow from '../ui/SelectableRow.vue';

const props = defineProps<{
  tree: readonly CardTreeNode[];
  expandedIds: Set<string>;
  forcedExpandedIds: Set<string>;
  selectedCardId: string | null;
  loadStateFor: (id: string) => ChildrenLoadState;
}>();
const emit = defineEmits<{ toggle: [id: string]; retry: [id: string]; select: [id: string] }>();

interface RenderedNode extends CardTreeNode { depth: number }
function isEffectivelyExpanded(id: string): boolean { return props.expandedIds.has(id); }
function isRouteForced(id: string): boolean { return props.forcedExpandedIds.has(id); }
function canDiscoverChildren(node: RenderedNode): boolean { return node.card.permitted_child_types.length > 0 && props.loadStateFor(node.card.id).status !== 'confirmed-leaf'; }
function childrenShown(node: RenderedNode): boolean {
  return isEffectivelyExpanded(node.card.id) && props.loadStateFor(node.card.id).status === 'loaded-nonempty' && node.childNodes.length > 0;
}
function toggleLabel(node: RenderedNode): string {
  const { id, title } = node.card;
  const status = props.loadStateFor(id).status;
  if (status === 'loading') return `Loading children of ${title}`;
  if (isRouteForced(id)) return `${title}: Expanded to show selected card`;
  if (status === 'undiscovered') return `Discover children of ${title}`;
  if (status === 'error') {
    return isEffectivelyExpanded(id) ? `Keep ${title} closed after retry` : `Show children of ${title} if retry succeeds`;
  }
  return childrenShown(node) ? `Collapse ${title}` : `Expand ${title}`;
}
function selectionLabel(node: RenderedNode): string {
  const path = node.logicalPath ? `, Path ${node.logicalPath}` : '';
  return `${node.card.title}${path}, ${labelForCardType(node.card.type)}`;
}
const diagnosticPrefix = useId();
function diagnosticId(id: string): string | undefined {
  const state = props.loadStateFor(id);
  return state.status === 'error' || state.stale ? `${diagnosticPrefix}-branch-${id}` : undefined;
}
function focusSelection(event: MouseEvent): void {
  const control = event.currentTarget as HTMLButtonElement;
  if (control === control.ownerDocument.activeElement) {
    control.closest('.tree-node')!.querySelector<HTMLButtonElement>('.node-select')!.focus();
  }
}
function toggle(event: MouseEvent, id: string): void {
  if (props.loadStateFor(id).status === 'undiscovered' && !isEffectivelyExpanded(id)) focusSelection(event);
  emit('toggle', id);
}
function retry(event: MouseEvent, id: string): void {
  focusSelection(event);
  emit('retry', id);
}
const renderedTree = computed(() => {
  const rows: RenderedNode[] = [];
  let levels = 1;
  const walk = (nodes: readonly CardTreeNode[], depth: number): void => {
    for (const node of nodes) {
      const state = props.loadStateFor(node.card.id);
      rows.push({ ...node, depth });
      levels = Math.max(levels, depth);
      if (isEffectivelyExpanded(node.card.id) && state.status === 'loaded-nonempty') walk(node.childNodes, depth + 1);
    }
  };
  walk(props.tree, 0);
  return { rows, levels };
});
</script>

<style scoped>
.tree-container { --tree-font-size:.8125rem; container:tree / inline-size; padding:4px 0; font-size:var(--tree-font-size); }
.tree-empty { padding:32px; text-align:center; color:var(--border-strong); font-size:13px; }
.tree-list {
  /* Reserve row chrome and title space at the deepest displayed level. */
  --step:clamp(3px, round(down, (100cqi - 40px - 3.5 * var(--tree-font-size)) / var(--levels), 1px), 8px);
  list-style:none; padding:0; margin:0;
}
.tree-list > li { --indent:calc(2px + var(--depth) * var(--step)); --disclosure-width:16px; --row-gap:3px; }
.tree-node { position:relative; display:flex; flex-wrap:wrap; align-items:stretch; gap:var(--row-gap); padding:0 2px 0 var(--indent); transition:background .1s; line-height:1.4; border-left:3px solid transparent; }
.tree-node.selected { background:var(--entry-user-bg); border-left-color:var(--accent-2); }
.node-toggle { align-self:center; border:0; padding:0; background:transparent; width:var(--disclosure-width); min-height:24px; display:flex; align-items:center; justify-content:center; font:inherit; font-size:.8em; color:var(--text-muted); cursor:pointer; flex-shrink:0; border-radius:3px; }
.node-toggle:disabled { cursor:default; }
.node-toggle:hover { color:var(--text); background:var(--surface-3); }
.node-toggle:focus-visible, .node-retry:focus-visible { outline:2px solid var(--accent-2); outline-offset:-2px; }
.node-toggle.placeholder { visibility:hidden; }
.tree-node > .node-select {
  --state-size:8px; --selection-gap:3px;
  /* Keep selection beside disclosure; only Retry may start a new line. */
  flex:1 1 min(calc(100% - var(--disclosure-width) - var(--row-gap)), calc(4.25em + var(--state-size) + 3 * var(--selection-gap) + 2px));
  container:selection / inline-size;
  min-width:0; min-height:32px; padding:3px 1px; gap:var(--selection-gap);
}
.state-ball { width:var(--state-size); height:var(--state-size); border-radius:999px; flex-shrink:0; }
.state-ball.card-status-backlog { background:var(--card-status-backlog); border:1px solid var(--border-strong); }
.state-ball.card-status-running { background:var(--card-status-running); }
.state-ball.card-status-blocked { background:var(--card-status-blocked); }
.state-ball.card-status-changed { background:var(--card-status-changed); }
.state-ball.card-status-stopped { background:var(--card-status-stopped); }
.state-ball.card-status-done { background:var(--card-status-done); }
.state-ball.card-status-failed { background:var(--card-status-failed); }
.state-ball.card-status-cancelled { background:var(--card-status-cancelled); }
.node-path, .node-kind, .node-title { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.node-title { flex:1; color:var(--text); }
.node-path, .node-kind { max-width:min(28%, max(0px, (100% - 6em) / 2)); font-size:.85em; }
.node-path { color:var(--accent-2); font-family:'SF Mono',monospace; font-weight:600; }
.node-kind { color:var(--text-muted); }
.node-retry { align-self:center; flex-shrink:0; margin-left:auto; max-width:100%; overflow-wrap:anywhere; border:1px solid var(--border); background:var(--surface-2); color:var(--text); border-radius:4px; cursor:pointer; font:inherit; font-size:.85em; padding:2px; }
.node-stale { color:var(--warn); }
.node-error { color:var(--danger); font-size:.85em; padding:2px 3px 4px calc(3px + var(--indent) + var(--disclosure-width) + var(--row-gap)); overflow-wrap:anywhere; }
/* Once two capped metadata slots cannot each fit an ellipsis, keep path first. */
@container selection (width < 6.8em) {
  .tree-node:not(.shallow) .node-kind { display:none; }
  .tree-node:not(.shallow) .node-path { max-width:min(28%, max(0px, 100% - 6em)); }
}
@container selection (width < 6em) {
  .tree-node:not(.shallow) .node-path { display:none; }
}
@container tree (max-width:165px) {
  .shallow > .node-select { --title-reserve:min(calc(4.25 * var(--tree-font-size)), 55%); }
  .shallow .node-title { min-width:var(--title-reserve); }
  .shallow .node-kind { max-width:none; }
  /* Prefer the path to the type, but leave room for the title, dot and three gaps. */
  .shallow .node-path {
    flex-shrink:0;
    max-width:max(0px, calc(100% - var(--title-reserve) - var(--state-size) - 3 * var(--selection-gap)));
  }
}
@container tree (max-width:10.3125rem) {
  .tree-list > li { --row-gap: 2px; }
  .node-retry { padding-inline:1px; }
}
</style>
