import { mount, type VueWrapper } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { nextTick } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import GlobalToaster from '../components/feedback/GlobalToaster.vue';
import { useFeedbackStore } from '../stores/feedback';

describe('GlobalToaster', () => {
  let wrapper: VueWrapper;
  let feedback: ReturnType<typeof useFeedbackStore>;

  beforeEach(() => {
    vi.useFakeTimers();
    const pinia = createPinia();
    feedback = useFeedbackStore(pinia);
    wrapper = mount(GlobalToaster, { attachTo: document.body, global: { plugins: [pinia] } });
  });

  afterEach(() => {
    if (wrapper.exists()) wrapper.unmount();
    vi.useRealTimers();
  });

  function show(title: string, autoDismissMs?: number): string {
    return feedback.notify({ tone: 'neutral', title, autoDismissMs });
  }

  function ids(): string[] {
    return feedback.toasts.map(({ id }) => id);
  }

  function titles(): string[] {
    return wrapper.findAll('.toast-title').map((title) => title.text());
  }

  async function advance(ms: number): Promise<void> {
    vi.advanceTimersByTime(ms);
    await nextTick();
  }

  it('keeps identical notices separate and evicts the held oldest without reordering survivors', async () => {
    show('Oldest');
    const first = show('Identical');
    const second = show('Identical');
    expect(first).not.toBe(second);
    await nextTick();
    expect(titles()).toEqual(['Oldest', 'Identical', 'Identical']);

    const [oldest, firstItem, secondItem] = wrapper.findAll('.toast');
    await oldest.trigger('mouseenter');
    const newest = show('Newest');
    await nextTick();
    expect(ids()).toEqual([first, second, newest]);
    expect(titles()).toEqual(['Identical', 'Identical', 'Newest']);
    expect(wrapper.findAll('.toast')[0].element).toBe(firstItem.element);
    expect(wrapper.findAll('.toast')[1].element).toBe(secondItem.element);

    firstItem.get('button').element.click();
    await nextTick();
    expect(ids()).toEqual([second, newest]);
    expect(titles()).toEqual(['Identical', 'Newest']);
    expect(wrapper.findAll('.toast')[0].element).toBe(secondItem.element);
  });

  it('expires at the configured delay or the 4000 ms default', async () => {
    show('Default');
    show('Configured', 1500);
    await nextTick();
    await advance(1499);
    expect(titles()).toEqual(['Default', 'Configured']);
    await advance(1);
    expect(titles()).toEqual(['Default']);
    await advance(2499);
    expect(titles()).toEqual(['Default']);
    await advance(1);
    expect(titles()).toEqual([]);
  });

  it.each(['hover', 'focus'] as const)('restarts the full delay after both holds leave (%s first)', async (first) => {
    show('Overlapping', 1000);
    await nextTick();
    const item = wrapper.get('.toast');
    const button = item.get('button').element;

    await advance(200);
    if (first === 'hover') await item.trigger('mouseenter');
    else button.focus();
    await advance(200);
    if (first === 'hover') button.focus();
    else await item.trigger('mouseenter');
    expect(document.activeElement).toBe(button);

    await advance(700);
    expect(titles()).toEqual(['Overlapping']); // Past the original deadline.
    let focusTarget: HTMLElement = button;
    if (first === 'hover') {
      await item.trigger('mouseleave');
      focusTarget = item.get<HTMLElement>('.toast-title').element;
      focusTarget.tabIndex = -1; // Exercise focus movement inside the item without adding a product tab stop.
      focusTarget.focus();
      expect(document.activeElement).toBe(focusTarget);
    } else {
      button.blur();
    }

    await advance(1100);
    expect(titles()).toEqual(['Overlapping']); // Still held by the second interaction.
    if (first === 'hover') focusTarget.blur();
    else await item.trigger('mouseleave');
    await advance(999);
    expect(titles()).toEqual(['Overlapping']);
    await advance(1);
    expect(titles()).toEqual([]);
  });

  it('does not rearm a held sibling or reset a running sibling on enqueue and dismissal', async () => {
    show('Held', 1000);
    show('Running', 1000);
    await nextTick();
    const button = wrapper.get<HTMLButtonElement>('.toast button').element;
    await advance(250);
    button.focus();

    await advance(150);
    const transient = show('Transient', 1000);
    await nextTick();
    expect(titles()).toEqual(['Held', 'Running', 'Transient']);
    await advance(100);
    feedback.dismiss(transient);
    await nextTick();
    expect(titles()).toEqual(['Held', 'Running']);
    expect(document.activeElement).toBe(button);

    await advance(499);
    expect(titles()).toEqual(['Held', 'Running']);
    await advance(1);
    expect(titles()).toEqual(['Held']);
    await advance(1000);
    expect(titles()).toEqual(['Held']);
    expect(document.activeElement).toBe(button);
  });

  it.each([0, -1])('opts out of automatic expiry with delay %d but allows manual dismissal', async (delay) => {
    show('Manual', delay);
    await nextTick();
    const item = wrapper.get('.toast');
    const button = item.get('button').element;
    await item.trigger('mouseenter');
    button.focus();
    await item.trigger('mouseleave');
    button.blur();
    await advance(10_000);
    expect(titles()).toEqual(['Manual']);

    button.click();
    await nextTick();
    expect(titles()).toEqual([]);
    expect(ids()).toEqual([]);
  });

  it('disposes pending expiry on unmount without dismissing the store notice later', async () => {
    const id = show('Pending');
    await nextTick();
    expect(vi.getTimerCount()).toBe(1);
    wrapper.unmount();
    expect(vi.getTimerCount()).toBe(0);
    await advance(5000);
    expect(ids()).toEqual([id]);
  });
});
