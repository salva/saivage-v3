import { ref } from 'vue';
import { defineStore } from 'pinia';

type FeedbackTone = 'neutral' | 'success' | 'warning' | 'danger';

export interface FeedbackToast {
  id: string;
  tone: FeedbackTone;
  title: string;
  message?: string;
  autoDismissMs?: number;
}

export const useFeedbackStore = defineStore('feedback', () => {
  const toasts = ref<FeedbackToast[]>([]);
  let nextId = 0;

  function notify(toast: Omit<FeedbackToast, 'id'>): string {
    const id = `toast-${++nextId}`;
    toasts.value = [...toasts.value, { ...toast, id }].slice(-3);
    return id;
  }

  function notifyError(title: string, message?: string): string {
    return notify({ tone: 'danger', title, message, autoDismissMs: 8000 });
  }

  function dismiss(id: string): void {
    toasts.value = toasts.value.filter((toast) => toast.id !== id);
  }

  return { toasts, notify, notifyError, dismiss };
});
