import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { afterEach, expect, it, vi } from 'vitest';
import { createMemoryHistory } from 'vue-router';
import { getCardChildren, getRuntimeState, getRuntimeStatus, OperatorApiError } from '../api/client';
import type { RuntimeStateResponse } from '../api/types';
import { createOperatorRouter } from '../router';
import { useCardStore } from '../stores/cards';
import { useRuntimeStore } from '../stores/runtime';
import { formatTimestamp } from '../utils/timestamp';
import { hierarchyParent, hierarchyRecord, noCurrentRuntimeStatus, oversightSnapshot, runtimeStatusSnapshot, serverAvailability } from './cockpit/fixtures';

vi.mock('../api/client', async (original) => ({
  ...(await original<{ OperatorApiError: typeof OperatorApiError }>()),
  getRuntimeState: vi.fn(),
  getRuntimeStatus: vi.fn(),
  getCardChildren: vi.fn(),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

it('routes real accepted status to both diagnostics, independently of auxiliary process facts', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-09-24T12:15:00Z'));
  const startedAt = '2026-09-01T10:00:00Z';
  const state: RuntimeStateResponse = {
    projectId: 'system-fixture',
    serverAvailability: serverAvailability(),
    runtime: { status: 'stopped', project_id: 'project', current_card_id: 'card-a', pid: 1357, started_at: startedAt, updated_at: startedAt },
  };
  const status = runtimeStatusSnapshot({
    currentCardId: 'card-b',
    oversight: oversightSnapshot({ remaining_wait_ms: 60_001 }),
  });
  vi.mocked(getCardChildren).mockResolvedValue({
    parent: hierarchyParent('project'),
    children: [hierarchyRecord('card-b', { title: 'Hierarchy title B' })],
  });
  const pinia = createPinia();
  const runtime = useRuntimeStore(pinia);
  await useCardStore(pinia).ensureRoot();
  const router = createOperatorRouter(createMemoryHistory());
  await router.push('/system');
  const wrapper = mount({ template: '<RouterView />' }, { global: { plugins: [pinia, router] } });
  await flushPromises();
  const panel = () => wrapper.get('[data-testid="debug-runtime-state"]');
  const mainGrid = () => panel().get('.debug-grid');
  const section = async (label: string) => {
    await wrapper.findAll('button').find((button) => button.text() === label)!.trigger('click');
    await flushPromises();
  };
  const retryState = () => panel().findAll('button').find((button) => button.text() === 'Retry runtime observation')!;
  expect(panel().text()).toContain('Runtime state not loaded.');
  expect(panel().text()).not.toContain('Current Card:');
  await section('Runtime diagnostics');
  expect(wrapper.text()).toContain('Runtime state not loaded.');
  expect(wrapper.text()).not.toContain('Current Card:');
  await section('State');

  vi.mocked(getRuntimeState).mockRejectedValueOnce(new Error('initial fixture failure'));
  vi.mocked(getRuntimeStatus).mockResolvedValue(status);
  await expect(runtime.fetchState()).rejects.toThrow('initial fixture failure');
  await flushPromises();
  expect(panel().text()).toContain('Failed to load runtime state');
  expect(panel().text()).not.toContain('Runtime state not loaded.');
  expect(panel().text()).not.toContain('Current Card:');
  vi.mocked(getRuntimeState).mockResolvedValue(state);
  await retryState().trigger('click');
  await flushPromises();
  expect(mainGrid().text()).toContain('Status:running');
  expect(mainGrid().text()).toContain('PID:1357');
  expect(mainGrid().text()).toContain(`Started:${formatTimestamp(startedAt)}`);
  expect(mainGrid().text()).toContain('Current Card:Hierarchy title Bcard-b');
  expect(mainGrid().get('a').attributes('href')).toBe('/cards/card-b');
  expect(mainGrid().text()).not.toContain('card-a');

  vi.mocked(getRuntimeState).mockResolvedValueOnce({ ...state, runtime: null });
  await runtime.fetchState();
  await flushPromises();
  expect(mainGrid().text()).toContain('Status:running');
  expect(mainGrid().text()).toContain('Current Card:Hierarchy title Bcard-b');
  expect(mainGrid().text()).toContain('PID:unavailable');
  expect(mainGrid().text()).toContain('Started:unavailable');
  expect(panel().get('[data-testid="debug-oversight-state"]').text()).toContain('About 1m 1s');

  vi.mocked(getRuntimeStatus).mockRejectedValueOnce(new Error('refresh fixture failure'));
  await expect(runtime.fetchState()).rejects.toThrow('refresh fixture failure');
  await flushPromises();
  const retainedAt = formatTimestamp(runtime.lastFetchedAt);
  expect(panel().text()).toContain(`Last observed ${retainedAt}`);
  expect(mainGrid().text()).toContain('Status:running');
  await section('Runtime diagnostics');
  expect(wrapper.get('.operator-runtime-card').text()).toContain(`Last observed ${retainedAt}`);
  expect(wrapper.get('.operator-runtime-summary').text()).toMatch(/Status:\s*Running.*Current Card:card-b/i);
  expect(wrapper.text()).not.toContain('No live runtime');

  const denied = new OperatorApiError('runtime.status', 401, { error: 'Unauthorized', statusCode: 401 });
  vi.mocked(getRuntimeStatus).mockRejectedValueOnce(denied);
  await expect(runtime.fetchState()).rejects.toBe(denied);
  await flushPromises();
  expect(wrapper.text()).toContain('Runtime observation unauthorized');
  expect(wrapper.text()).not.toContain('Current Card:');
  await section('State');
  expect(panel().text()).toContain('Runtime observation unauthorized');
  expect(panel().text()).not.toContain('Current Card:');
  expect(panel().find('[data-testid="debug-oversight-state"]').exists()).toBe(false);

  vi.mocked(getRuntimeStatus).mockResolvedValue(noCurrentRuntimeStatus());
  const reads = [vi.mocked(getRuntimeState).mock.calls.length, vi.mocked(getRuntimeStatus).mock.calls.length];
  await retryState().trigger('click');
  await flushPromises();
  expect([vi.mocked(getRuntimeState).mock.calls.length, vi.mocked(getRuntimeStatus).mock.calls.length]).toEqual(reads.map((count) => count + 1));
  expect(mainGrid().text()).toContain('Status:stopped');
  expect(mainGrid().text()).toContain('Current Card:none');
  expect(mainGrid().text()).toContain('PID:1357');
  expect(mainGrid().find('a').exists()).toBe(false);
  await section('Runtime diagnostics');
  expect(wrapper.get('.operator-runtime-summary').text()).toMatch(/Status:\s*Stopped.*Current Card:none/i);
  wrapper.unmount();
});
