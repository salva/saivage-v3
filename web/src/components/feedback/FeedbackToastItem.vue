<template>
  <div
    class="toast"
    :class="`toast-${toast.tone}`"
    :role="toast.tone === 'danger' ? 'alert' : 'status'"
    @mouseenter="updateHold(true, focused)"
    @mouseleave="updateHold(false, focused)"
    @focusin="updateHold(hovered, true)"
    @focusout="releaseFocus"
  >
    <div class="toast-body">
      <strong class="toast-title">{{ toast.title }}</strong>
      <span v-if="toast.message" class="toast-message">{{ toast.message }}</span>
    </div>
    <button class="toast-close" type="button" :aria-label="`Dismiss ${toast.title}`" @click="dismiss">×</button>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue';
import type { FeedbackToast } from '../../stores/feedback';

const props = defineProps<{ toast: FeedbackToast }>();
const emit = defineEmits<{ dismiss: [id: string] }>();
let timer: ReturnType<typeof setTimeout> | undefined;
let hovered = false;
let focused = false;

function clearExpiry(): void {
  clearTimeout(timer);
  timer = undefined;
}

function dismiss(): void {
  clearExpiry();
  emit('dismiss', props.toast.id);
}

function armExpiry(): void {
  const delay = props.toast.autoDismissMs ?? 4000;
  if (delay > 0) timer = setTimeout(dismiss, delay);
}

function updateHold(nextHovered: boolean, nextFocused: boolean): void {
  const wasHeld = hovered || focused;
  hovered = nextHovered;
  focused = nextFocused;
  const held = hovered || focused;
  if (held === wasHeld) return;
  if (held) clearExpiry();
  else armExpiry();
}

function releaseFocus(event: FocusEvent): void {
  if (event.relatedTarget instanceof Node && (event.currentTarget as HTMLElement).contains(event.relatedTarget)) return;
  updateHold(hovered, false);
}

onMounted(armExpiry);
onUnmounted(clearExpiry);
</script>

<style scoped>
.toast { display:flex; align-items:flex-start; gap:10px; min-width:240px; max-width:420px; background: var(--surface-1); border: 1px solid var(--border); color: var(--text); padding: 10px 12px; border-radius: 8px; box-shadow: 0 6px 18px rgba(0,0,0,0.3); pointer-events:auto; }
.toast-danger { border-color: var(--danger); }
.toast-warning { border-color: var(--warn); }
.toast-success { border-color: var(--accent); }
.toast-body { display:flex; flex-direction:column; gap:3px; min-width:0; }
.toast-title { font-size:13px; }
.toast-message { color:var(--text-muted); font-size:12px; line-height:1.4; }
.toast-close { border:0; background:transparent; color:var(--text-muted); cursor:pointer; font-size:18px; line-height:1; margin-left:auto; }
.toast-close:hover { color:var(--text); }
</style>
