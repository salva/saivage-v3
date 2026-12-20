<template>
  <span class="shell-text"><template v-if="oversized">{{ text }}</template><template v-else><span v-for="(token, index) in tokens" :key="index" :class="tokenClasses[token.kind]">{{ token.text }}</span></template></span>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { HIGHLIGHT_LIMIT } from '../../utils/highlight-limit';
import { shellTokens, type ShellTokenKind } from '../../utils/shell-tokens';

const props = defineProps<{ text: string }>();
const oversized = computed(() => props.text.length > HIGHLIGHT_LIMIT);
const tokens = computed(() => oversized.value ? [] : shellTokens(props.text));
const tokenClasses: Record<ShellTokenKind, string> = {
  command: 'shell-token-command', control: 'shell-token-control', quote: 'shell-token-quote',
  parameter: 'shell-token-parameter', operator: 'shell-token-operator',
  comment: 'shell-token-comment', plain: 'shell-token-plain',
};
</script>

<style scoped>
.shell-text { font-family:var(--font-mono); font-size:15px; line-height:1.5; color:var(--text); }
.shell-token-command { color:var(--shell-command); }
.shell-token-control { color:var(--shell-control); }
.shell-token-quote { color:var(--shell-quote); }
.shell-token-parameter { color:var(--shell-parameter); }
.shell-token-operator { color:var(--shell-operator); }
.shell-token-comment { color:var(--shell-comment); font-style:italic; }
</style>
