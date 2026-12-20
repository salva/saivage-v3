<template>
  <ul class="workflow-routes">
    <li v-for="edge in edges" :key="edge.route_id">
      <div class="route-facts">
        <strong>{{ edge.outcome }}</strong>
        <span v-if="edge.route_id !== edge.outcome"> · route {{ edge.route_id }}</span>
        <span> · {{ edge.condition }}</span>
        <span v-if="edge.test"> · when {{ edge.test.field }} {{ edge.test.op }} <JsonText :text="JSON.stringify(edge.test.value)" /></span>
      </div>
      <div class="route-target">
        <template v-if="edge.target.kind === 'node'">
          to node <strong>{{ edge.target.node_id }}</strong>
          <span v-if="edge.target.node_id === edge.source_node_id"> (same node)</span>
        </template>
        <template v-else>to terminal <strong>{{ edge.target.terminal }}</strong></template>
      </div>
    </li>
  </ul>
</template>

<script setup lang="ts">
import type { WorkflowPresentation } from '../../api/types';
import JsonText from '../content/JsonText.vue';

defineProps<{ edges: WorkflowPresentation['edges'] }>();
</script>

<style scoped>
.workflow-routes {
  margin: 4px 0;
  padding: 0;
  color: var(--text);
  overflow-wrap: anywhere;
}
li {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 12px;
  border-top: 1px solid var(--border);
  padding: 4px 0;
}
.route-facts {
  flex: 2 1 19em;
  min-width: 0;
  white-space: pre-wrap;
}
.route-target {
  flex: 1 1 13em;
  min-width: 0;
}
</style>
