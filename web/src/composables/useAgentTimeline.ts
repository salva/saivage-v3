import { computed, nextTick, onScopeDispose, ref, watch, type Ref, type InjectionKey } from 'vue';
import type { AgentConversationEntry } from '../api/types';
import { entriesToTimeline } from '../utils/agent-timeline';
export const revealConversationEntry: InjectionKey<(id: string, scroll?: boolean) => Promise<boolean>> = Symbol('revealConversationEntry');

export function useAgentTimeline(
  entries: Ref<readonly AgentConversationEntry[]>,
  identity: Ref<string | null>,
  navigationOwnsPosition: () => boolean = () => false,
) {
  const expandedIds = ref(new Set<string>());
  const scrollAreaRef = ref<HTMLElement | null>(null);
  const pinnedToLatest = ref(true);
  const unseenCount = ref(0);
  const inspectingImage = ref(false);
  const timeline = computed(() => entriesToTimeline(entries.value));
  let pending: (() => void) | undefined;

  function atBottom(el: HTMLElement | null): boolean {
    // A mobile pane with display:none has no position to measure.
    return el?.clientHeight ? el.scrollHeight - el.clientHeight - el.scrollTop <= 1 : pinnedToLatest.value;
  }

  function cancelWrite(): void {
    pending?.();
    pending = undefined;
  }

  onScopeDispose(cancelWrite);
  watch(scrollAreaRef, (_, previous) => { if (previous) cancelWrite(); }, { flush: 'sync' });
  watch([inspectingImage, navigationOwnsPosition], cancelWrite, { flush: 'sync' });

  function handleTimelineScroll(): void {
    const el = scrollAreaRef.value;
    if (!el?.clientHeight) return;
    pinnedToLatest.value = atBottom(el);
    if (pinnedToLatest.value) unseenCount.value = 0;
    else cancelWrite();
  }

  async function jumpToLatest(): Promise<void> {
    cancelWrite();
    if (inspectingImage.value || navigationOwnsPosition()) return;
    pinnedToLatest.value = true;
    unseenCount.value = 0;
    let observer: ResizeObserver | undefined;
    const cancel = () => observer?.disconnect();
    pending = cancel;
    await nextTick();
    if (pending !== cancel) return;
    const el = scrollAreaRef.value;
    if (!el) return cancelWrite();
    function deliver() {
      if (pending !== cancel || !el?.clientHeight) return;
      cancelWrite();
      el.scrollTop = el.scrollHeight;
    }
    if (el.clientHeight) deliver();
    else if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(deliver);
      observer.observe(el);
    } else cancelWrite();
  }

  function resetScrollState(): void {
    unseenCount.value = 0;
    void jumpToLatest();
  }

  function toggleExpanded(id: string): void {
    const next = new Set(expandedIds.value);
    next.has(id) ? next.delete(id) : next.add(id);
    expandedIds.value = next;
  }
  function expandAll(): void {
    const ids = new Set<string>();
    for (const round of timeline.value.rounds) {
      for (const { entry } of round.rows) {
        if (entry.kind === 'tool_call' || entry.kind === 'tool_result') ids.add(entry.id);
      }
    }
    expandedIds.value = ids;
  }
  function collapseAll(): void {
    expandedIds.value = new Set();
  }

  async function revealEntry(id: string, scroll = true): Promise<boolean> {
    if (!entries.value.some(entry => entry.id === id)) return false;
    if (scroll) cancelWrite();
    for (const round of timeline.value.rounds) {
      const row = round.rows.find(row => row.entry.id === id || row.mate?.id === id);
      if (row && (row.entry.kind === 'tool_call' || row.entry.kind === 'tool_result')) {
        expandedIds.value = new Set([...expandedIds.value, row.entry.id]);
        break;
      }
    }
    await nextTick();
    const owner = scrollAreaRef.value;
    const element = [...(owner?.querySelectorAll<HTMLElement>('[data-entry-id]') ?? [])].find(element => element.dataset.entryId === id);
    if (!owner || !element) return false;
    if (element instanceof HTMLDetailsElement) element.open = true;
    element.querySelectorAll<HTMLDetailsElement>(':scope > .diagnostic-row, .recorded-system-context').forEach(details => { details.open = true; });
    await nextTick();
    owner.querySelectorAll('.targeted-conversation-entry').forEach(row => row.classList.remove('targeted-conversation-entry'));
    element.classList.add('targeted-conversation-entry');
    if (scroll) {
      owner.scrollTop += element.getBoundingClientRect().top - owner.getBoundingClientRect().top - owner.clientHeight / 3;
      element.tabIndex = -1;
      element.focus({ preventScroll: true });
    }
    return true;
  }

  watch(
    [identity, () => entries.value.length, () => entries.value.at(-1)?.id, () => entries.value.at(-1)?.content],
    ([selection, length], [previous, oldLength]) => {
      cancelWrite();
      const replacement = selection !== previous;
      if (replacement) {
        collapseAll();
        unseenCount.value = 0;
        if (selection === null) return;
      } else if (length < oldLength) return;

      // Measure before this owner's render. A scroll event may still be queued.
      pinnedToLatest.value = (replacement && previous === null) || atBottom(scrollAreaRef.value);
      if (pinnedToLatest.value && !navigationOwnsPosition() && !inspectingImage.value) {
        void jumpToLatest();
      } else {
        if (!replacement) unseenCount.value += length - oldLength;
        if (pinnedToLatest.value) {
          // Suppressed growth can leave a gap without producing a scroll event.
          void nextTick(() => { pinnedToLatest.value = atBottom(scrollAreaRef.value); });
        }
      }
    },
    { flush: 'pre' },
  );

  return {
    timeline,
    expandedIds,
    scrollAreaRef,
    pinnedToLatest,
    unseenCount,
    inspectingImage,
    toggleExpanded,
    expandAll,
    collapseAll,
    handleTimelineScroll,
    jumpToLatest,
    resetScrollState,
    revealEntry,
  };
}
