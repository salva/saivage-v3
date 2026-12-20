import { afterEach, describe, expect, it, vi } from 'vitest';
import { effectScope, nextTick, ref } from 'vue';
import { useAgentTimeline } from '../../composables/useAgentTimeline';
import { call, entry, result } from '../tool-presenters/fixtures';

const text = (id: string) => entry(id, 'text', `message ${id}`);
function setup(initial = [text('1')]) {
  const entries = ref(initial);
  const identity = ref<string | null>('selected');
  const targeted = ref(false);
  const scope = effectScope();
  const controls = scope.run(() => useAgentTimeline(entries, identity, () => targeted.value))!;
  const el = document.createElement('div');
  const layout = { height: 1000, viewport: 200, top: 800, writes: 0 };
  Object.defineProperties(el, {
    clientHeight: { get: () => layout.viewport },
    scrollHeight: { get: () => layout.height },
    scrollTop: {
      get: () => layout.top,
      set(value: number) {
        layout.writes++;
        layout.top = Math.min(value, layout.height - layout.viewport);
      },
    },
  });
  controls.scrollAreaRef.value = el;
  async function patch(growth = 300) {
    await nextTick(); // decision taken; supply the rendered size before the queued write
    layout.height += growth;
    await nextTick();
  }
  return { entries, identity, controls, scope, targeted, layout, patch };
}

function controlledResizes() {
  const observers: { deliver: () => void; disconnect: ReturnType<typeof vi.fn> }[] = [];
  vi.stubGlobal('ResizeObserver', class {
    disconnect = vi.fn();
    constructor(deliver: () => void) { observers.push({ deliver, disconnect: this.disconnect }); }
    observe() {}
  });
  return observers;
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('conversation position before render', () => {
  it('starts on an empty accepted segment and follows its first overflow and pinned replacement', async () => {
    const { entries, identity, layout, patch, controls } = setup([]);
    layout.height = layout.viewport;
    layout.top = 0;
    entries.value.push(text('1'));
    await patch();
    expect(layout.top).toBe(300);
    identity.value = 'next';
    entries.value = [text('2'), text('3')];
    await patch();
    expect(layout.top).toBe(600);
    expect(controls.unseenCount.value).toBe(0);
  });

  it.each([0.75, 1, 2, 20])('uses actual gap %s even with the opposite stale scroll flag', async gap => {
    const { entries, controls, layout, patch } = setup();
    layout.top = gap <= 1 ? 0 : 800;
    controls.handleTimelineScroll();
    layout.top = 800 - gap;
    entries.value.push(text('2'));
    await patch();
    expect(layout.top).toBe(gap <= 1 ? 1100 : 800 - gap);
    expect(controls.unseenCount.value).toBe(gap <= 1 ? 0 : 1);
    expect(controls.pinnedToLatest.value).toBe(gap <= 1);
  });

  it('batches same and new rounds, ignores equivalent refresh and decrease, resumes manually', async () => {
    const { entries, controls, layout, patch } = setup();
    layout.top = 350;
    entries.value.push(text('2'));
    entries.value.push(entry('3', 'text', 'new', { round_id: 'r-assistant-00000000000000000000000000000002' }));
    await patch();
    expect(controls.unseenCount.value).toBe(2);
    layout.top = 1100;
    controls.handleTimelineScroll();
    expect(controls.unseenCount.value).toBe(0);
    entries.value = entries.value.map(row => ({ ...row }));
    await patch(0);
    entries.value.pop();
    await patch(0);
    expect(layout.writes).toBe(0);
    entries.value.push(text('4'), text('5'));
    await patch();
    expect(layout).toMatchObject({ writes: 1, top: 1400 });
  });

  it('follows same-ID mutation and replacement but never counts chunks or equal-length swaps', async () => {
    const { entries, controls, layout, patch } = setup();
    entries.value[0].content += '\nmore';
    await patch();
    expect(layout.top).toBe(1100);
    entries.value = [text('1')];
    await patch();
    expect(layout.top).toBe(1400);
    layout.top = 1397;
    entries.value[0].content += '\nchunk';
    await patch();
    expect(controls.pinnedToLatest.value).toBe(false);
    entries.value = [text('accepted')];
    await patch();
    expect(layout).toMatchObject({ writes: 2, top: 1397 });
    expect(controls.unseenCount.value).toBe(0);
  });

  it('counts a paired result once, preserves expansion and follows after explicit Jump', async () => {
    const c = call('run_command', { command: 'npm test' });
    const { entries, controls, layout, patch } = setup([c]);
    controls.toggleExpanded(c.id);
    layout.top = 50;
    entries.value.push(result('run_command', { status: 'exited', exit_code: 0 }));
    await patch();
    expect(controls.timeline.value.rounds.flatMap(round => round.rows)).toHaveLength(1);
    expect(controls.expandedIds.value.has(c.id)).toBe(true);
    expect(controls.unseenCount.value).toBe(1);
    const jump = controls.jumpToLatest();
    expect(layout.top).toBe(50);
    layout.viewport += 30;
    await jump;
    expect(layout.top).toBe(1070);
    expect(controls.unseenCount.value).toBe(0);
    entries.value.push(text('3'));
    await patch();
    expect(layout.top).toBe(1370);
  });

  it.each(['scroll', 'navigation', 'inspection', 'detach', 'unmount'])('cancels a queued write on %s', async reason => {
    const { entries, controls, layout, scope, targeted } = setup();
    entries.value.push(text('2'));
    await nextTick();
    layout.height += 200;
    if (reason === 'scroll') controls.handleTimelineScroll();
    if (reason === 'navigation') targeted.value = true;
    if (reason === 'inspection') controls.inspectingImage.value = true;
    if (reason === 'detach') controls.scrollAreaRef.value = null;
    if (reason === 'unmount') scope.stop();
    await nextTick();
    expect(layout.writes).toBe(0);
  });

  for (const order of ['observer first', 'queued scroll first']) {
    it(`leaves a fitting reader at expanded evidence and counts only the next append (${order})`, async () => {
      const observers = controlledResizes();
      const { entries, controls, layout, patch } = setup();
      Object.assign(layout, { height: 297, viewport: 297, top: 0 });
      controls.handleTimelineScroll();
      expect(controls.pinnedToLatest.value).toBe(true);

      Object.assign(layout, { height: 2872, viewport: 840 });
      if (order === 'queued scroll first') controls.handleTimelineScroll();
      observers[0]!.deliver();
      expect(layout).toMatchObject({ writes: 0, top: 0 });
      expect(controls.pinnedToLatest.value).toBe(false);
      expect(controls.unseenCount.value).toBe(0);

      entries.value.push(text('2'));
      await patch();
      expect(layout).toMatchObject({ writes: 0, top: 0 });
      expect(controls.unseenCount.value).toBe(1);
      // Fitting the entire transcript again is not a scroll or a Jump.
      layout.viewport = layout.height;
      observers[0]!.deliver();
      expect(controls.unseenCount.value).toBe(1);
      expect(controls.pinnedToLatest.value).toBe(false);
      expect(layout.writes).toBe(0);
    });

    it(`corrects only the viewport lost after a pinned tail write (${order})`, async () => {
      const observers = controlledResizes();
      const { entries, controls, layout, patch } = setup();
      entries.value.push(text('2'));
      await patch();
      expect(layout).toMatchObject({ writes: 1, top: 1100 });
      layout.viewport = 150;
      if (order === 'queued scroll first') controls.handleTimelineScroll();
      observers[0]!.deliver();
      if (order === 'observer first') controls.handleTimelineScroll();
      expect(layout).toMatchObject({ writes: 2, top: 1150 });
      expect(controls.pinnedToLatest.value).toBe(true);
      expect(controls.unseenCount.value).toBe(0);
    });
  }

  it.each(['changed top', 'new content', 'navigation', 'inspection'])('does not pull on viewport loss with %s', reason => {
    const observers = controlledResizes();
    const { controls, layout, targeted } = setup();
    layout.viewport = 150;
    if (reason === 'changed top') layout.top = 801;
    if (reason === 'new content') layout.height += 30;
    if (reason === 'navigation') targeted.value = true;
    if (reason === 'inspection') controls.inspectingImage.value = true;
    const top = layout.top;
    observers[0]!.deliver();
    controls.handleTimelineScroll();
    expect(layout).toMatchObject({ writes: 0, top });
    expect(controls.pinnedToLatest.value).toBe(false);
  });

  it('does not chase simultaneous content growth when the scroll event beats resize delivery', () => {
    const observers = controlledResizes();
    const { controls, layout } = setup();
    layout.viewport = 150;
    layout.height += 30;
    controls.handleTimelineScroll();
    observers[0]!.deliver();
    expect(layout).toMatchObject({ writes: 0, top: 800 });
    expect(controls.pinnedToLatest.value).toBe(false);
    expect(controls.unseenCount.value).toBe(0);
  });

  it('defers a hidden follow once and never promotes a hidden away reader', async () => {
    const observers = controlledResizes();
    const { entries, controls, layout, patch, identity } = setup();
    layout.viewport = 0;
    entries.value.push(text('2'));
    await patch();
    expect(layout.writes).toBe(0);
    layout.viewport = 150;
    observers[0]!.deliver();
    expect(layout.writes).toBe(0);
    expect(controls.pinnedToLatest.value).toBe(true);
    observers[1]!.deliver();
    expect(observers[1]!.disconnect).toHaveBeenCalledOnce();
    expect(layout.top).toBe(1150);
    layout.top = 50;
    controls.handleTimelineScroll();
    layout.viewport = 0;
    entries.value.push(text('3'));
    await patch();
    expect(controls.unseenCount.value).toBe(1);
    identity.value = 'replacement';
    await patch();
    expect(controls.unseenCount.value).toBe(0);
    layout.viewport = 200;
    observers[0]!.deliver();
    observers[1]!.deliver();
    expect(controls.pinnedToLatest.value).toBe(false);
    expect(observers).toHaveLength(2);
    expect(layout.writes).toBe(1);
  });
});
