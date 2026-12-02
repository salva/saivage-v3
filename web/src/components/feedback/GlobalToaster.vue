<template>
  <div class="global-toaster" aria-live="polite" aria-atomic="true">
    <FeedbackToastItem
      v-for="toast in feedback.toasts"
      :key="toast.id"
      :toast="toast"
      @dismiss="feedback.dismiss"
    />
  </div>
</template>

<script setup lang="ts">
import { useFeedbackStore } from '../../stores/feedback';
import FeedbackToastItem from './FeedbackToastItem.vue';

const feedback = useFeedbackStore();
</script>

<style scoped>
.global-toaster { position: fixed; right: 20px; bottom: 20px; display: flex; flex-direction: column; gap: 8px; z-index: 1000; pointer-events: none; }
</style>
