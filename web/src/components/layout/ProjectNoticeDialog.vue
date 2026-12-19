<template>
  <Dialog :visible="visible" title-id="notice-title" @dismiss="close">
    <form class="notice-dialog" @submit.prevent="publish">
      <h2 id="notice-title">Project notice</h2>
      <p>All project agents, including future sessions, can see this notice on later model calls.
        Inactive sessions may never see it. Publishing does not start work, reopen cards or reload instructions.</p>
      <template v-if="!receipt && !unconfirmed">
        <label for="notice-text">Notice text</label>
        <textarea id="notice-text" v-model="body" rows="6" autocomplete="off" spellcheck="false"
          aria-describedby="notice-limit" :readonly="pending" />
        <small id="notice-limit">{{ body.length }} / 1,024 UTF-16 units. Use nonblank text. Do not include secrets.</small>
      </template>
      <p v-if="receipt" role="status">Published {{ receipt.created_at }} · {{ receipt.notice_id }}.
        This confirms publication, not delivery.</p>
      <p v-else-if="pending" role="status">Publishing… Closing does not cancel the request.</p>
      <p v-else-if="failure" role="alert">{{ failure }}</p>
      <div class="actions">
        <button ref="closeButton" type="button" @click="close">Close</button>
        <button v-if="!receipt && !unconfirmed" type="submit" :disabled="pending || !valid">
          Publish to all agents
        </button>
      </div>
    </form>
  </Dialog>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { isOperatorApiError } from '../../api/client';
import { operatorApiContracts, type OperatorApiSuccess } from '../../api/contracts';
import { useRuntimeStore } from '../../stores/runtime';
import Dialog from '../ui/Dialog.vue';

defineProps<{ visible: boolean }>();
const emit = defineEmits<{ close: [] }>();
const runtime = useRuntimeStore();
const body = ref('');
const valid = computed(() => operatorApiContracts['notices.broadcast'].body.safeParse({ body: body.value }).success);
const pending = ref(false);
const receipt = ref<OperatorApiSuccess<'notices.broadcast'> | null>(null);
const failure = ref('');
const unconfirmed = ref(false);
const closeButton = ref<HTMLButtonElement>();

function close() {
  body.value = '';
  receipt.value = null;
  failure.value = '';
  unconfirmed.value = false;
  emit('close');
}

async function publish() {
  if (pending.value || !valid.value || receipt.value || unconfirmed.value) return;
  pending.value = true;
  failure.value = '';
  closeButton.value?.focus();
  try {
    receipt.value = await runtime.publishProjectNotice(body.value);
    body.value = '';
  } catch (error) {
    if (isOperatorApiError(error, 'notices.broadcast', 400)) {
      failure.value = 'Notice rejected. Check the text and length.';
    } else if (isOperatorApiError(error, 'notices.broadcast', 401)) {
      failure.value = 'Unauthorized. Check operator authentication.';
    } else if (isOperatorApiError(error, 'notices.broadcast', 409)) {
      failure.value = 'Work garbage collection is busy. No notice was published.';
    } else {
      unconfirmed.value = true;
      body.value = '';
      failure.value = 'Publication unconfirmed. The notice may have been published. Sending again could create a duplicate.';
    }
  } finally {
    pending.value = false;
  }
}
</script>

<style scoped>
.notice-dialog {
  box-sizing: border-box; width: min(32rem, 94vw); max-height: 92dvh; overflow: auto;
  display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; padding: 20px;
  background: var(--surface-1); color: var(--text); border: 1px solid var(--border);
  border-radius: 10px; line-height: 1.5; overflow-wrap: anywhere;
}
h2, p { margin: 0; }
textarea, button {
  background: var(--surface-2); color: inherit; border: 1px solid var(--border-strong);
  border-radius: 6px; padding: 8px; font: inherit;
}
textarea { resize: vertical; min-width: 0; }
button { cursor: pointer; }
button:disabled { opacity: 0.55; cursor: default; }
.actions { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; }
</style>
