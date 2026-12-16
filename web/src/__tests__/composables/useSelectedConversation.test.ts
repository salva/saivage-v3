import { mount } from '@vue/test-utils';
import { defineComponent, nextTick, reactive, ref } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationInvalidation, LeaseInvalidation } from '../../sync/client';
import { useSelectedConversation } from '../../composables/useSelectedConversation';

const harness = vi.hoisted(() => {
  const token = Object.freeze({ token: 'selected' });
  return {
    token,
    order: [] as string[],
    callback: null as null | ((frame: ConversationInvalidation) => Promise<void>),
    detailCallback: null as null | ((frame: LeaseInvalidation, lease: string) => Promise<void>),
    beginConversationSelection: vi.fn(() => token),
    refetchConversation: vi.fn(async () => undefined),
    fetchConversation: vi.fn(async () => undefined),
    fetchSelectedSession: vi.fn(async () => undefined),
    selectedDetailHint: vi.fn(async () => undefined),
    invalidateSelectedDetail: vi.fn(),
    fetchConversationVersions: vi.fn(async (_token: typeof token) => undefined),
    selectConversationVersion: vi.fn(async (_token: typeof token, _version: number | null) => undefined),
    clearConversationSelection: vi.fn<(_token: typeof token) => void>(),
    close: vi.fn(),
    openConversation: vi.fn(),
    openAgents: vi.fn(),
    closeAgents: vi.fn(),
  };
});

vi.mock('../../stores/agents', () => ({
  useAgentStore: () => ({
    beginConversationSelection: harness.beginConversationSelection,
    refetchConversation: harness.refetchConversation,
    fetchConversation: harness.fetchConversation,
    fetchSelectedSession: harness.fetchSelectedSession,
    selectedDetailHint: harness.selectedDetailHint,
    invalidateSelectedDetail: harness.invalidateSelectedDetail,
    fetchConversationVersions: harness.fetchConversationVersions,
    selectConversationVersion: harness.selectConversationVersion,
    clearConversationSelection: harness.clearConversationSelection,
  }),
}));

vi.mock('../../stores/sync', () => ({ useSyncStore: () => sync }));
const sync = reactive({ connectionState: 'connected', openConversation: harness.openConversation, openAgents: harness.openAgents });

let selectedConversation: ReturnType<typeof useSelectedConversation>;
const Host = defineComponent({
  setup() {
    selectedConversation = useSelectedConversation('agent:planner:project');
    return () => null;
  },
});

describe('useSelectedConversation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    harness.order.length = 0;
    harness.callback = null;
    harness.detailCallback = null;
    sync.connectionState = 'connected';
    harness.openAgents.mockImplementation((callback) => {
      harness.order.push('subscribe-agents');
      harness.detailCallback = callback;
      return () => {
        harness.order.push('close-agents');
        harness.closeAgents();
      };
    });
    harness.beginConversationSelection.mockImplementation(() => {
      harness.order.push('claim');
      return harness.token;
    });
    harness.openConversation.mockImplementation((_sessionId, callback) => {
      harness.order.push('subscribe');
      harness.callback = callback;
      return () => {
        harness.order.push('close');
        harness.close();
      };
    });
    harness.clearConversationSelection.mockImplementation(() => {
      harness.order.push('clear');
    });
  });

  it('claims before subscribing and delivers each acknowledged baseline independently', async () => {
    const wrapper = mount(Host);

    expect(harness.order).toEqual(['claim', 'subscribe-agents', 'subscribe']);
    expect(harness.beginConversationSelection).toHaveBeenCalledWith('agent:planner:project');
    expect(harness.openConversation).toHaveBeenCalledWith(
      'agent:planner:project',
      expect.any(Function),
    );
    expect(harness.refetchConversation).not.toHaveBeenCalled();
    expect(harness.selectedDetailHint).not.toHaveBeenCalled();
    await selectedConversation.reload();
    expect(harness.fetchConversation).not.toHaveBeenCalled();

    await harness.detailCallback!(null, 'acknowledged-nonce');
    expect(harness.selectedDetailHint).toHaveBeenCalledWith(harness.token, null, 'acknowledged-nonce');
    expect(harness.refetchConversation).not.toHaveBeenCalled();
    await harness.callback!(null);
    expect(harness.refetchConversation).toHaveBeenCalledWith(harness.token, null);
    expect(harness.selectedDetailHint).toHaveBeenCalledOnce();
    wrapper.unmount();
  });

  it('forwards typed invalidations with the captured token', async () => {
    const wrapper = mount(Host);
    const frame = {
      t: 'invalidate',
      resource: 'conversation',
      id: 'agent:planner:project',
      segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 3,
      visible_message_id: 'message-3',
    } as const;

    await harness.callback!(frame);

    expect(harness.refetchConversation).toHaveBeenCalledWith(harness.token, frame);
    expect(harness.fetchSelectedSession).toHaveBeenCalledTimes(0);
    wrapper.unmount();
  });

  it('propagates transcript callback failures without coupling the summary reader', async () => {
    const failure = new Error('recorded transcript failure');
    harness.refetchConversation.mockRejectedValueOnce(failure);
    const wrapper = mount(Host);

    await expect(harness.callback!(null)).rejects.toBe(failure);

    expect(harness.selectedDetailHint).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('invalidates detail synchronously on loss of connected state, not on reconnect', () => {
    const wrapper = mount(Host);
    sync.connectionState = 'offline';
    expect(harness.invalidateSelectedDetail).toHaveBeenCalledWith(harness.token);
    sync.connectionState = 'connected';
    expect(harness.invalidateSelectedDetail).toHaveBeenCalledOnce();
    expect(harness.selectedDetailHint).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('gates manual reload on acknowledgement and consumes its expected rejection', async () => {
    const wrapper = mount(Host);
    await selectedConversation.reload();
    expect(harness.fetchConversation).not.toHaveBeenCalled();
    await harness.callback!(null);
    harness.fetchConversation.mockRejectedValueOnce(new Error('recorded request failure'));

    await expect(selectedConversation.reload()).resolves.toBeUndefined();

    expect(harness.fetchConversation).toHaveBeenCalledWith(harness.token);
    expect(harness.fetchSelectedSession).toHaveBeenCalledWith(harness.token);
    wrapper.unmount();
  });

  it('watches exact and current versions under one claim until unmount', async () => {
    const version = ref<number | null>(4);
    harness.selectConversationVersion.mockImplementationOnce(async () => {
      harness.order.push('exact');
    });
    const wrapper = mount(defineComponent({
      setup() {
        selectedConversation = useSelectedConversation('agent:planner:project', version);
        return () => null;
      },
    }));

    expect(harness.order).toEqual(['claim', 'exact', 'subscribe-agents', 'subscribe']);
    expect(harness.beginConversationSelection).toHaveBeenCalledWith('agent:planner:project');
    expect(harness.refetchConversation).not.toHaveBeenCalled();
    expect(harness.fetchConversation).not.toHaveBeenCalled();
    const calls = harness.selectConversationVersion.mock.calls;
    expect(calls).toEqual([[harness.token, 4]]);
    await selectedConversation.fetchVersions();
    expect(harness.fetchConversationVersions).toHaveBeenCalledOnce();
    expect(harness.fetchConversationVersions.mock.calls[0]![0]).toBe(harness.token);

    version.value = 2;
    await nextTick();
    expect(calls).toEqual([[harness.token, 4], [harness.token, 2]]);
    version.value = null;
    await nextTick();
    expect(calls).toEqual([[harness.token, 4], [harness.token, 2], [harness.token, null]]);
    for (const [token] of calls) expect(token).toBe(harness.token);
    wrapper.unmount();
    expect(harness.order).toEqual(['claim', 'exact', 'subscribe-agents', 'subscribe', 'close', 'close-agents', 'clear']);
    expect(harness.clearConversationSelection.mock.calls[0]![0]).toBe(harness.token);

    version.value = 3;
    await nextTick();
    expect(harness.beginConversationSelection).toHaveBeenCalledOnce();
    expect(harness.selectConversationVersion).toHaveBeenCalledTimes(3);
  });

  it('closes before clearing and lets an in-flight guarded callback finish after unmount', async () => {
    let finish!: () => void;
    harness.refetchConversation.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (finish = resolve));
    });
    const wrapper = mount(Host);
    const callback = harness.callback!(null);

    wrapper.unmount();

    expect(harness.order).toEqual(['claim', 'subscribe-agents', 'subscribe', 'close', 'close-agents', 'clear']);
    expect(harness.clearConversationSelection).toHaveBeenCalledWith(harness.token);
    expect(harness.refetchConversation).toHaveBeenCalledOnce();
    finish();
    await callback;
    expect(harness.refetchConversation).toHaveBeenCalledOnce();
    expect(harness.close).toHaveBeenCalledOnce();
    expect(harness.closeAgents).toHaveBeenCalledOnce();
    expect(harness.clearConversationSelection).toHaveBeenCalledOnce();
  });
});
