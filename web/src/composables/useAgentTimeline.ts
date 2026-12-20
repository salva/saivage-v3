import { computed, nextTick, onScopeDispose, ref, watch, type Ref, type InjectionKey } from 'vue';
import type { AgentConversationEntry } from '../api/types';
import { entriesToTimeline, occurrenceKey, pageKey, type AgentTimeline } from '../utils/agent-timeline';
import type { ImageContext } from '../utils/conversation-images';
import type { ConversationHistory } from './useConversationHistory';
export const revealConversationEntry: InjectionKey<(id: string, scroll?: boolean, owner?: ImageContext) => Promise<boolean>> = Symbol('revealConversationEntry');

export function useAgentTimeline(
  entries: Ref<readonly AgentConversationEntry[]>,
  identity: Ref<string | null>,
  navigationOwnsPosition: () => boolean = () => false,
  history?: ConversationHistory,
  optimistic?: Ref<AgentConversationEntry[]>,
) {
  const expandedIds = ref(new Set<string>());
  const scrollAreaRef = ref<HTMLElement | null>(null);
  const pinnedToLatest = ref(true);
  const unseenCount = ref(0);
  const inspectingImage = ref(false);
  const lostPosition = ref(false);
  const timeline = computed<AgentTimeline>(() => {
    const base = history?.current.value ? history.timeline.value : entriesToTimeline(entries.value);
    if (!optimistic?.value.length) return base;
    return { ...base, rounds: [...base.rounds, ...entriesToTimeline(optimistic.value).rounds] };
  });
  let pending: (() => void) | undefined;
  let intent = 0;
  let lastTop = 0;
  let lastHeight = 0;
  let lastViewport = 0;
  function remember(el: HTMLElement) {
    lastTop = el.scrollTop;
    lastHeight = el.scrollHeight;
    lastViewport = el.clientHeight;
  }

  function atBottom(el: HTMLElement | null): boolean {
    // A mobile pane with display:none has no position to measure.
    return el?.clientHeight ? el.scrollHeight - el.clientHeight - el.scrollTop <= 1 : pinnedToLatest.value;
  }

  // The shell can resize the scrollport after a tail write, even before
  // that write's queued scroll event. Compensate only for lost viewport:
  // an existing gap at the old size belongs to the content, not the shell.
  function followResize(el: HTMLElement) {
    if (el.clientHeight < lastViewport && pinnedToLatest.value && lastHeight - lastViewport - lastTop <= 1 &&
        el.scrollTop === lastTop && el.scrollHeight - lastViewport - el.scrollTop <= 1 &&
        !navigationOwnsPosition() && !inspectingImage.value) {
      el.scrollTop = el.scrollHeight;
    }
  }

  function cancelWrite(): void {
    pending?.();
    pending = undefined;
  }

  function invalidate() {
    intent++;
    cancelWrite();
  }
  onScopeDispose(invalidate);
  watch([inspectingImage, navigationOwnsPosition, identity], invalidate, { flush: 'sync' });
  watch(scrollAreaRef, (el, previous, cleanup) => {
    if (previous) invalidate();
    if (!el) return;
    remember(el);
    const events = new AbortController();
    const options = { signal: events.signal, passive: true };
    el.addEventListener('wheel', event => {
      invalidate();
      if (event.deltaY < 0 && el.scrollTop <= 80) history?.demand();
    }, options);
    el.addEventListener('touchstart', invalidate, options);
    el.addEventListener('keydown', event => {
      if (['ArrowDown', 'ArrowUp', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) invalidate();
    }, options);
    const viewport = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      if (!el.clientHeight || el.clientHeight === lastViewport || el !== scrollAreaRef.value) return;
      if (!pending) {
        followResize(el);
        if (pinnedToLatest.value && !atBottom(el)) pinnedToLatest.value = false;
      }
      remember(el);
    });
    viewport?.observe(el);
    cleanup(() => { events.abort(); viewport?.disconnect(); });
  }, { flush: 'sync' });

  function adjust(el: HTMLElement, anchor: Element, top: number) {
    const delta = anchor.getBoundingClientRect().top - el.getBoundingClientRect().top - top;
    if (delta) el.scrollTop += delta;
    remember(el);
    pinnedToLatest.value = atBottom(el);
  }

  function handleTimelineScroll(): void {
    const el = scrollAreaRef.value;
    if (!el?.clientHeight) return;
    followResize(el);
    // A disclosure can change content height without a scroll event. Ignore
    // clamping and anchoring from shrinkage, not the next actual upward move.
    const upward = lastTop - el.scrollTop > Math.max(0, lastHeight - el.scrollHeight) &&
      lastViewport === el.clientHeight && !atBottom(el);
    if (el.scrollTop !== lastTop) {
      invalidate();
      lostPosition.value = false;
    }
    remember(el);
    pinnedToLatest.value = !lostPosition.value && atBottom(el);
    if (pinnedToLatest.value) unseenCount.value = 0;
    else cancelWrite();
    if (upward && el.scrollTop <= 80) history?.demand();
  }

  function jumpToLatest(): Promise<void> {
    invalidate();
    return follow();
  }

  async function follow(): Promise<void> {
    if (inspectingImage.value || navigationOwnsPosition()) return;
    lostPosition.value = false;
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
      remember(el);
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

  function toggleExpanded(id: string, summary?: HTMLElement): void {
    invalidate();
    const el = scrollAreaRef.value;
    const token = intent;
    const offset = el && summary ? summary.getBoundingClientRect().top - el.getBoundingClientRect().top : 0;
    const next = new Set(expandedIds.value);
    next.has(id) ? next.delete(id) : next.add(id);
    expandedIds.value = next;
    if (el && summary) void nextTick(() => {
      if (intent === token && el.contains(summary)) adjust(el, summary, offset);
    });
  }
  function expandAll(): void {
    const ids = new Set<string>();
    for (const round of timeline.value.rounds) {
      for (const { entry, key } of round.rows) {
        if (entry.kind === 'tool_call' || entry.kind === 'tool_result') ids.add(key ?? entry.id);
      }
    }
    expandedIds.value = ids;
  }
  function collapseAll(): void {
    expandedIds.value = new Set();
  }

  async function revealEntry(id: string, scroll = true, source?: ImageContext): Promise<boolean> {
    const page = history?.current.value;
    const owner = scrollAreaRef.value;
    if (!owner) return false;
    const notice = !source && page?.notices.some(entry => entry.id === id);
    if (!source && !notice && !entries.value.some(entry => entry.id === id)) return false;
    const scope = source ?? page;
    const key = scope ? occurrenceKey(scope, id) : id;
    const visible = timeline.value.aliases?.get(key) ?? key;
    if (scroll) invalidate();
    let anchor = notice && page ? pageKey(page) : undefined;
    if (anchor) expandedIds.value = new Set([...expandedIds.value, anchor]);
    for (const round of timeline.value.rounds) {
      const row = round.rows.find(row => (row.key ?? row.entry.id) === visible ||
        (row.mate && (row.owner ? occurrenceKey(row.owner, row.mate.id) : row.mate.id) === visible));
      if (!row) continue;
      anchor = row.key ?? row.entry.id;
      if (row.entry.kind === 'tool_call' || row.entry.kind === 'tool_result') {
        expandedIds.value = new Set([...expandedIds.value, anchor]);
      }
      break;
    }
    const revealToken = intent;
    await nextTick();
    if (revealToken !== intent || owner !== scrollAreaRef.value) return false;
    const element = [...owner.querySelectorAll<HTMLElement>('[data-entry-id]')].find(element =>
      element.dataset.entryId === id && element.closest<HTMLElement>('[data-anchor]')?.dataset.anchor === anchor);
    if (!element) return false;
    if (element instanceof HTMLDetailsElement) element.open = true;
    element.querySelectorAll<HTMLDetailsElement>(':scope > .diagnostic-row, .recorded-system-context').forEach(details => { details.open = true; });
    await nextTick();
    if (intent !== revealToken || !owner.contains(element)) return false;
    owner.querySelectorAll('.targeted-conversation-entry').forEach(row => row.classList.remove('targeted-conversation-entry'));
    element.classList.add('targeted-conversation-entry');
    if (scroll) {
      owner.scrollTop += element.getBoundingClientRect().top - owner.getBoundingClientRect().top - owner.clientHeight / 3;
      lostPosition.value = false;
      remember(owner);
      element.tabIndex = -1;
      element.focus({ preventScroll: true });
    }
    return true;
  }

  function anchors(el: HTMLElement) {
    return [...el.querySelectorAll<HTMLElement>('[data-anchor]')];
  }

  // A new boundary can split a round, moving surviving rows under a new
  // parent even when their own keys persisted. Restore only verified copies.
  function preserveRowState(el: HTMLElement, replacement: boolean) {
    const active = document.activeElement;
    const controls = 'summary,button,a,[tabindex]';
    const saved = anchors(el).flatMap(row => {
      const focused = row.contains(active);
      const open = [...row.querySelectorAll('details')].flatMap((detail, i) => detail.open ? [i] : []);
      const target = !replacement && row.querySelector<HTMLElement>('.targeted-conversation-entry')?.dataset.entryId;
      if (!focused && !open.length && !target) return [];
      const focus = focused ? [...row.querySelectorAll(controls)].findIndex(node => node === active) : -1;
      return [{ row, focus, open, target }];
    });
    const token = intent;
    void nextTick(() => {
      if (token !== intent || !saved.length) return;
      const byKey = new Map(anchors(el).map(row => [row.dataset.anchor, row]));
      for (const { row, focus, open, target } of saved) {
        if (el.contains(row)) continue;
        const key = row.dataset.anchor!;
        const moved = byKey.get(timeline.value.aliases?.get(key) ?? key);
        if (!moved) continue;
        const details = moved.querySelectorAll('details');
        for (const index of open) if (details[index]) details[index].open = true;
        if (target) [...moved.querySelectorAll<HTMLElement>('[data-entry-id]')].find(node => node.dataset.entryId === target)
          ?.classList.add('targeted-conversation-entry');
        if (focus >= 0 && document.activeElement === document.body)
          moved.querySelectorAll<HTMLElement>(controls)[focus]?.focus({ preventScroll: true });
      }
    });
  }

  function keepPosition(replacement: boolean) {
    const el = scrollAreaRef.value;
    if (!el?.clientHeight) return;
    const top = el.getBoundingClientRect().top;
    const first = anchors(el).find(row => {
      const rect = row.getBoundingClientRect();
      return rect.bottom > top && rect.top < top + el.clientHeight;
    });
    const key = first?.dataset.anchor;
    const offset = first ? first.getBoundingClientRect().top - top : 0;
    const cancel = () => {};
    pending = cancel;
    void nextTick(() => {
      if (pending !== cancel) return;
      cancelWrite();
      const target = key && (timeline.value.aliases?.get(key) ?? key);
      const row = target && anchors(el).find(row => row.dataset.anchor === target);
      if (row) adjust(el, row, offset);
      else if (replacement && history?.current.value) {
        lostPosition.value = true;
        const edge = el.querySelector('.conversation-timeline');
        if (edge) adjust(el, edge, 0);
        pinnedToLatest.value = false;
      }
    });
  }

  watch(
    [identity, () => entries.value.length, () => entries.value.at(-1)?.id, () => entries.value.at(-1)?.content,
      () => history?.prefixLength.value, () => history?.edge.value, () => optimistic?.value.length, () => !!history?.current.value],
    ([selection, length, , , count, edge, , live], [previous, oldLength, , , oldCount, oldEdge, , wasLive]) => {
      cancelWrite();
      const replacement = selection !== previous;
      if (replacement) {
        lostPosition.value = false;
        const aliases = history?.current.value && expandedIds.value.size ? timeline.value.aliases : null;
        if (aliases) {
          const surviving = new Set(timeline.value.rounds.flatMap(round => round.boundary ? [round.id] : round.rows.map(row => row.key)));
          expandedIds.value = new Set([...expandedIds.value].map(key => aliases.get(key) ?? key).filter(key => surviving.has(key)));
        } else collapseAll();
        unseenCount.value = 0;
        if (selection === null) return;
      } else if (length < oldLength) return;

      // Measure before this owner's render. A scroll event may still be queued.
      const initial = replacement && (previous === null || (live && !wasLive));
      pinnedToLatest.value = initial || (!lostPosition.value && atBottom(scrollAreaRef.value));
      const splice = count !== oldCount || edge !== oldEdge || replacement;
      if (live && wasLive && scrollAreaRef.value && (count !== oldCount || replacement))
        preserveRowState(scrollAreaRef.value, replacement);
      if (pinnedToLatest.value && !navigationOwnsPosition() && !inspectingImage.value) {
        void follow();
      } else {
        if (!replacement) unseenCount.value += length - oldLength;
        if (splice && !initial && live && !inspectingImage.value) keepPosition(replacement);
        if (pinnedToLatest.value) {
          // Suppressed growth can leave a gap without producing a scroll event.
          const token = intent;
          void nextTick(() => {
            if (token === intent && !lostPosition.value) pinnedToLatest.value = atBottom(scrollAreaRef.value);
          });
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
    lostPosition,
    toggleExpanded,
    expandAll,
    collapseAll,
    handleTimelineScroll,
    jumpToLatest,
    resetScrollState,
    revealEntry,
    invalidate,
  };
}
