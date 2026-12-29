import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue';
import { getAgentConversationVersion, OperatorApiError } from '../api/client';
import {
  directSource, extendsObserved, pageKey, projectWindow, seam,
  type ConversationPage, type HistorySlice, type SliceCache,
} from '../utils/agent-timeline/conversation-window';

type Status = 'ready' | 'loading' | 'failed' | 'unavailable' | 'changed' | 'unauthorized';

export function useConversationHistory(current: Ref<ConversationPage | null>, denied: () => boolean) {
  const history = shallowRef<HistorySlice[]>([]);
  const status = ref<Status>('ready');
  const oldest = computed(() => history.value[0]?.page ?? current.value);
  const cache: SliceCache = new WeakMap();
  const timeline = computed(() => current.value ? projectWindow(history.value, current.value, cache) : { rounds: [] });
  let flight: AbortController | null = null;
  let detached: { observed: ConversationPage; earlier: HistorySlice[] } | null = null;

  function clear(reason: Status) {
    flight?.abort();
    flight = null;
    detached = null;
    history.value = [];
    status.value = reason;
  }
  onScopeDispose(() => clear('ready'));

  function accept(prefix: HistorySlice[]) {
    projectWindow(prefix, current.value!, cache);
    history.value = prefix;
    detached = null;
    status.value = 'ready';
  }

  async function load() {
    const edge = oldest.value;
    if (!edge?.context || flight || denied() || status.value === 'unauthorized') return;
    const controller = flight = new AbortController();
    const active = () => flight === controller && oldest.value && pageKey(oldest.value) === pageKey(edge);
    status.value = 'loading';
    try {
      const body = await getAgentConversationVersion(edge.session_id, edge.context.source_version, controller.signal);
      if (!active()) return;
      try {
        const source = {
          session_id: body.session_id, segment_id: body.entry_id, segment_version: body.version,
          context: body.segment_context, entries: body.entries, notices: [],
        };
        if (source.entries.some(entry => entry.session_id !== edge.session_id) ||
            new Set(source.entries.map(entry => entry.id)).size !== source.entries.length ||
            (detached && !extendsObserved(detached.observed, source))) throw new Error('Changed history');
        const earlier = detached?.earlier ?? [];
        const prior = earlier.at(-1);
        const end = seam(source, oldest.value!);
        if (end === null || (prior && seam(prior.page, source) !== prior.end)) throw new Error('Incomplete history');
        accept([...earlier, { page: source, end }, ...history.value]);
      } catch {
        status.value = 'changed';
      }
    } catch (error) {
      if (!active()) return;
      if (error instanceof OperatorApiError && (error.isUnauthorized || error.status === 403)) clear('unauthorized');
      else status.value = error instanceof OperatorApiError && error.isNotFound ? 'unavailable' : 'failed';
    } finally {
      if (flight === controller) flight = null;
    }
  }

  watch([current, denied], ([page, unauthorized], [previous, wasDenied]) => {
    if (unauthorized) return clear('unauthorized');
    if (!page || !previous || wasDenied) return clear('ready');
    if (pageKey(page) === pageKey(previous)) return;
    const earlier = history.value;
    clear('ready');
    if (!directSource(previous, page)) return;
    detached = { observed: previous, earlier };
    try {
      // Restart has no cutoff to prove we saw the former current's final append.
      const end = page.context?.kind === 'restarted' ? null : seam(previous, page);
      if (end === null) void load();
      else accept([...earlier, { page: { ...previous, notices: [] }, end }]);
    } catch {
      status.value = 'changed';
    }
  }, { flush: 'sync', immediate: true });

  return {
    current, timeline, load,
    prefixLength: computed(() => history.value.length),
    edge: computed(() => oldest.value?.context ? status.value : null),
    demand() { if (status.value === 'ready') void load(); },
  };
}
export type ConversationHistory = ReturnType<typeof useConversationHistory>;
