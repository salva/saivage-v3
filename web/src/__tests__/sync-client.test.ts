import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import type {
  LiveSyncInvalidateFrame,
  LiveSyncSubscribedFrame,
  WsConnectionState,
} from '../api/types';
import type {
  WsConnectionManager,
  WsEventHandler,
  WsOpenHandler,
  WsStateHandler,
  WsSyncFrameHandler,
} from '../api/websocket';
import { SyncClient, type SyncResourceRegistration } from '../sync/client';

function deferred<T = void>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createConn(initial: WsConnectionState = 'offline') {
  const openHandlers = new Set<WsOpenHandler>();
  const stateHandlers = new Set<WsStateHandler>();
  const syncHandlers = new Set<WsSyncFrameHandler>();
  const eventHandlers = new Set<WsEventHandler>();
  const conn: WsConnectionManager = {
    state: { value: initial },
    connect: vi.fn(),
    sendRaw: vi.fn(() => true),
    onEvent: vi.fn((handler) => {
      eventHandlers.add(handler);
      return () => eventHandlers.delete(handler);
    }),
    onSyncFrame: vi.fn((handler) => {
      syncHandlers.add(handler);
      return () => syncHandlers.delete(handler);
    }),
    onOpen: vi.fn((handler) => {
      openHandlers.add(handler);
      return () => openHandlers.delete(handler);
    }),
    onState: vi.fn((handler) => {
      stateHandlers.add(handler);
      return () => stateHandlers.delete(handler);
    }),
  };
  return {
    conn,
    emitOpen() {
      for (const handler of openHandlers) handler();
    },
    emitSync(frame: LiveSyncInvalidateFrame | LiveSyncSubscribedFrame) {
      for (const handler of syncHandlers) handler(frame);
    },
    emitEvent(envelope: Parameters<WsEventHandler>[0]) {
      for (const handler of eventHandlers) handler(envelope);
    },
    setState(state: WsConnectionState) {
      conn.state.value = state;
      for (const handler of stateHandlers) handler(state);
    },
  };
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe('SyncClient', () => {
  let entropyCall = 0;
  let getRandomValues: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    setActivePinia(createPinia());
    entropyCall = 0;
    getRandomValues = vi.fn((bytes: Uint8Array) => {
      expect(bytes).toBeInstanceOf(Uint8Array);
      expect(bytes.byteLength).toBe(16);
      const offset = entropyCall++ * 16;
      bytes.forEach((_, index) => {
        bytes[index] = offset + index;
      });
      return bytes;
    });
    vi.stubGlobal('crypto', { getRandomValues });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('connects once, suppresses the Cards baseline open, then heals on reconnect', async () => {
    const { conn, emitOpen } = createConn();
    const client = new SyncClient(conn);
    const onReconnect = vi.fn();

    client.register({ resource: 'cards', onInvalidate: vi.fn(), onReconnect });
    client.start();
    client.start();
    emitOpen();
    await flush();

    expect(conn.connect).toHaveBeenCalledTimes(1);
    expect(onReconnect).not.toHaveBeenCalled();
    emitOpen();
    expect(onReconnect).toHaveBeenCalledTimes(1);
  });

  it('delivers every exact Cards invalidation immediately without trailing state', async () => {
    const { conn, emitSync } = createConn();
    const client = new SyncClient(conn);
    const onInvalidate = vi.fn();
    client.register({ resource: 'cards', onInvalidate, onReconnect: vi.fn() });
    client.start();

    emitSync({ t: 'invalidate', resource: 'cards', scope: 'detail', card_id: 'card-a' });
    emitSync({
      t: 'invalidate',
      resource: 'cards',
      scope: 'record',
      card_id: 'card-a',
      record_name: 'brief.md',
    });
    await flush();
    expect(onInvalidate.mock.calls.map(([target]) => target)).toEqual([
      { t: 'invalidate', resource: 'cards', scope: 'detail', card_id: 'card-a' },
      {
        t: 'invalidate',
        resource: 'cards',
        scope: 'record',
        card_id: 'card-a',
        record_name: 'brief.md',
      },
    ]);
  });

  it('suppresses only the first Cards open baseline and refreshes on natural reconnect', () => {
    const { conn, emitOpen } = createConn();
    const client = new SyncClient(conn);
    const onReconnect = vi.fn();
    client.register({ resource: 'cards', onInvalidate: vi.fn(), onReconnect });
    client.start();
    emitOpen();
    expect(onReconnect).not.toHaveBeenCalled();
    emitOpen();
    expect(onReconnect).toHaveBeenCalledTimes(1);
    emitOpen();
    expect(onReconnect).toHaveBeenCalledTimes(2);
  });

  it('replays the latest complete invocation after public registration replacement', async () => {
    const { conn, emitSync } = createConn('connected');
    const client = new SyncClient(conn);
    const first = deferred();
    const second = deferred();
    const refetchA = vi.fn(() => first.promise);
    const refetchB = vi.fn(() => second.promise);
    client.start();

    const disposeA = client.register({
      resource: 'runtime',
      refetch: refetchA,
    });
    client.register({
      resource: 'runtime',
      refetch: refetchB,
    });
    disposeA();
    emitSync({ t: 'invalidate', resource: 'runtime' });

    expect(refetchA).toHaveBeenCalledTimes(1);
    expect(refetchB).not.toHaveBeenCalled();

    first.resolve(undefined);
    await flush();
    expect(refetchA).toHaveBeenCalledTimes(1);
    expect(refetchB).toHaveBeenCalledTimes(1);

    second.resolve(undefined);
    await flush();
    expect(refetchA).toHaveBeenCalledTimes(1);
    expect(refetchB).toHaveBeenCalledTimes(1);
  });

  it('keeps only the latest complete invocation while a non-Cards refetch is active', async () => {
    const { conn, emitSync } = createConn();
    const client = new SyncClient(conn);
    const first = deferred();
    const second = deferred();
    const refetch = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    client.register({
      resource: 'runtime',
      refetch,
    });
    client.start();

    emitSync({ t: 'invalidate', resource: 'runtime' });
    emitSync({ t: 'invalidate', resource: 'runtime' });
    emitSync({ t: 'invalidate', resource: 'runtime' });
    await flush();
    expect(refetch).toHaveBeenCalledTimes(1);

    first.resolve(undefined);
    await flush();
    expect(refetch).toHaveBeenCalledTimes(2);

    second.resolve(undefined);
    await flush();
    expect(refetch).toHaveBeenCalledTimes(2);
  });

  it('starts the latest trailing non-Cards refetch after the active refetch rejects', async () => {
    const { conn, emitSync } = createConn();
    const client = new SyncClient(conn);
    const first = deferred();
    const trailing = vi.fn(async () => undefined);
    client.register({ resource: 'runtime', refetch: () => first.promise });
    client.start();
    emitSync({ t: 'invalidate', resource: 'runtime' });
    client.register({ resource: 'runtime', refetch: trailing });
    emitSync({ t: 'invalidate', resource: 'runtime' });

    first.reject(new Error('refresh failed'));
    await flush();
    expect(trailing).toHaveBeenCalledTimes(1);
  });

  it('uses a Cards-specific registration boundary', () => {
    const { conn } = createConn();
    const client = new SyncClient(conn);
    const cardsRegistration = {
      resource: 'cards',
      onInvalidate: vi.fn(),
      onReconnect: vi.fn(),
    } satisfies SyncResourceRegistration;
    const runtimeRegistration = {
      resource: 'runtime',
      refetch: async () => undefined,
    } satisfies SyncResourceRegistration;
    client.register(cardsRegistration)();
    client.register(runtimeRegistration)();
  });

  it('refreshes mounted Files registration on a genuine reconnect without a Files wire invalidation', async () => {
    const { conn, emitOpen } = createConn();
    const client = new SyncClient(conn);
    const refetch = vi.fn(async () => undefined);
    client.register({
      resource: 'files',
      refetch,
    });
    client.start();

    emitOpen();
    await flush();
    expect(refetch).toHaveBeenCalledTimes(1);

    emitOpen();
    await flush();
    expect(refetch).toHaveBeenCalledTimes(2);
  });

  it('subscribes without randomUUID, refetches on acknowledgement, and unsubscribes with the current opaque lease', async () => {
    const { conn, emitOpen, emitSync, setState } = createConn();
    const client = new SyncClient(conn);
    const refetch = vi.fn(async () => undefined);

    expect('randomUUID' in globalThis.crypto).toBe(false);

    const close = client.openConversation('agent:planner:project', refetch);
    await flush();
    expect(conn.sendRaw).not.toHaveBeenCalled();
    expect(refetch).not.toHaveBeenCalled();

    client.start();
    setState('connected');
    emitOpen();
    await flush();
    const subscribe = vi.mocked(conn.sendRaw).mock.calls.at(-1)![0] as {
      t: string;
      resource: string;
      id: string;
      lease: string;
    };
    expect(subscribe).toMatchObject({
      t: 'subscribe',
      resource: 'conversation',
      id: 'agent:planner:project',
    });
    expect(subscribe.lease).toBe('000102030405060708090a0b0c0d0e0f');
    expect(subscribe.lease).toMatch(/^[0-9a-f]{32}$/);
    expect(subscribe.lease).not.toContain('-');
    expect(getRandomValues).toHaveBeenCalledTimes(1);
    expect(client.connectionState.value).toBe('connected');
    emitSync({
      t: 'subscribed',
      resource: 'conversation',
      id: 'agent:planner:project',
      lease: subscribe.lease,
    });
    await flush();
    expect(refetch).toHaveBeenCalledTimes(1);

    emitSync({
      t: 'invalidate',
      resource: 'conversation',
      id: 'agent:planner:project',
      segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1, visible_message_id: 'z',
    });
    await flush();
    expect(refetch).toHaveBeenCalledTimes(2);

    close();
    expect(conn.sendRaw).toHaveBeenCalledWith({
      t: 'unsubscribe',
      resource: 'conversation',
      id: 'agent:planner:project',
      lease: subscribe.lease,
    });
  });

  it('shares one conversation subscription until its final consumer leaves', async () => {
    const { conn, emitOpen, emitSync } = createConn();
    const client = new SyncClient(conn);
    const first = vi.fn(async () => undefined);
    const second = vi.fn(async () => undefined);
    const closeFirst = client.openConversation('agent:planner:project', first);
    const closeSecond = client.openConversation('agent:planner:project', second);
    client.start();
    emitOpen();
    await flush();

    const subscriptions = vi
      .mocked(conn.sendRaw)
      .mock.calls.map(([frame]) => frame)
      .filter((frame: any) => frame.t === 'subscribe');
    expect(subscriptions).toHaveLength(1);
    const lease = (subscriptions[0] as any).lease;
    emitSync({ t: 'subscribed', resource: 'conversation', id: 'agent:planner:project', lease });
    await flush();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);

    closeFirst();
    expect(
      vi
        .mocked(conn.sendRaw)
        .mock.calls.map(([frame]) => frame)
        .filter((frame: any) => frame.t === 'unsubscribe'),
    ).toHaveLength(0);
    closeSecond();
    expect(conn.sendRaw).toHaveBeenLastCalledWith({
      t: 'unsubscribe',
      resource: 'conversation',
      id: 'agent:planner:project',
      lease,
    });
  });

  it('acknowledges a late same-key consumer from the current lease without resubscribing', async () => {
    const { conn, emitSync } = createConn('connected');
    const client = new SyncClient(conn);
    client.start();
    const first = vi.fn(async () => undefined);
    const second = vi.fn(async () => undefined);
    client.openConversation('agent:planner:project', first);
    const subscribe = vi.mocked(conn.sendRaw).mock.calls[0][0] as { lease: string };
    emitSync({ t: 'subscribed', resource: 'conversation', id: 'agent:planner:project', lease: subscribe.lease });
    await flush();

    client.openConversation('agent:planner:project', second);
    await flush();
    expect(vi.mocked(conn.sendRaw).mock.calls.filter(([frame]: any) => frame.t === 'subscribe')).toHaveLength(1);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenLastCalledWith(null);

    const frame = { t: 'invalidate', resource: 'conversation', id: 'agent:planner:project', segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1, visible_message_id: 'm1' } as const;
    emitSync(frame);
    await flush();
    expect(first).toHaveBeenCalledTimes(2);
    expect(second).toHaveBeenCalledTimes(2);
    expect(first).toHaveBeenLastCalledWith(frame);
    expect(second).toHaveBeenLastCalledWith(frame);
  });

  it('treats reused callback objects as distinct registrations with independent release', async () => {
    const { conn, emitSync } = createConn('connected');
    const client = new SyncClient(conn);
    client.start();
    const callback = vi.fn(async () => undefined);
    const closeFirst = client.openConversation('agent:planner:project', callback);
    const closeSecond = client.openConversation('agent:planner:project', callback);
    const subscribe = vi.mocked(conn.sendRaw).mock.calls[0][0] as { lease: string };
    emitSync({ t: 'subscribed', resource: 'conversation', id: 'agent:planner:project', lease: subscribe.lease });
    await flush();
    expect(callback).toHaveBeenCalledTimes(2);
    expect(callback.mock.calls).toEqual([[null], [null]]);

    closeFirst();
    const frame = { t: 'invalidate', resource: 'conversation', id: 'agent:planner:project', segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1, visible_message_id: 'm1' } as const;
    emitSync(frame);
    await flush();
    expect(callback).toHaveBeenCalledTimes(3);
    expect(vi.mocked(conn.sendRaw).mock.calls.filter(([value]: any) => value.t === 'unsubscribe')).toHaveLength(0);
    closeSecond();
    expect(vi.mocked(conn.sendRaw).mock.calls.filter(([value]: any) => value.t === 'unsubscribe')).toEqual([
      [{ t: 'unsubscribe', resource: 'conversation', id: 'agent:planner:project', lease: subscribe.lease }],
    ]);
  });

  it('drains each consumer after its own baseline and suppresses released pending work', async () => {
    const { conn, emitSync } = createConn('connected');
    const client = new SyncClient(conn);
    client.start();
    const firstFlight = deferred();
    const secondFlight = deferred();
    const first = vi.fn(() => firstFlight.promise);
    const second = vi.fn(() => secondFlight.promise);
    const released = vi.fn(async () => undefined);
    const closeFirst = client.openConversation('agent:planner:project', first);
    const subscribe = vi.mocked(conn.sendRaw).mock.calls[0][0] as { lease: string };
    emitSync({ t: 'subscribed', resource: 'conversation', id: 'agent:planner:project', lease: subscribe.lease });
    expect(first).toHaveBeenCalledWith(null);

    const closeSecond = client.openConversation('agent:planner:project', second);
    const closeReleased = client.openConversation('agent:planner:project', released);
    const frame = { t: 'invalidate', resource: 'conversation', id: 'agent:planner:project', segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1, visible_message_id: 'm1' } as const;
    emitSync(frame);
    closeReleased();
    expect(second).toHaveBeenCalledOnce();
    expect(second).toHaveBeenCalledWith(null);
    expect(first).toHaveBeenCalledTimes(1);
    expect(released.mock.calls).toEqual([[null]]);

    secondFlight.resolve(undefined);
    await vi.waitFor(() => expect(second).toHaveBeenCalledTimes(2));
    expect(second).toHaveBeenLastCalledWith(frame);
    expect(first).toHaveBeenCalledTimes(1);
    firstFlight.resolve(undefined);
    await vi.waitFor(() => expect(first).toHaveBeenCalledTimes(2));
    expect(first).toHaveBeenLastCalledWith(frame);
    expect(released).toHaveBeenCalledOnce();
    closeFirst();
    expect(vi.mocked(conn.sendRaw).mock.calls).toHaveLength(1);
    closeSecond();
    expect(conn.sendRaw).toHaveBeenLastCalledWith({
      t: 'unsubscribe', resource: 'conversation', id: 'agent:planner:project', lease: subscribe.lease,
    });
  });

  it('does not retroactively deliver an active frame to a consumer that joins its generation later', async () => {
    const { conn, emitSync } = createConn('connected');
    const client = new SyncClient(conn);
    client.start();
    const activeFrame = deferred();
    const first = vi.fn((frame: any) =>
      frame === null ? Promise.resolve() : activeFrame.promise,
    );
    const second = vi.fn(async () => undefined);
    client.openConversation('agent:planner:project', first);
    const subscribe = vi.mocked(conn.sendRaw).mock.calls[0][0] as { lease: string };
    emitSync({ t: 'subscribed', resource: 'conversation', id: 'agent:planner:project', lease: subscribe.lease });
    await flush();

    const frame = { t: 'invalidate', resource: 'conversation', id: 'agent:planner:project', segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1, visible_message_id: 'm1' } as const;
    emitSync(frame);
    await vi.waitFor(() => expect(first).toHaveBeenCalledTimes(2));
    expect(first).toHaveBeenLastCalledWith(frame);
    const pendingFrame = { ...frame, visible_message_id: 'pending-before-registration' };
    emitSync(pendingFrame);
    client.openConversation('agent:planner:project', second);
    expect(second).toHaveBeenCalledWith(null);

    activeFrame.resolve(undefined);
    await vi.waitFor(() => expect(second).toHaveBeenCalledOnce());
    expect(second).toHaveBeenCalledWith(null);
    expect(second).not.toHaveBeenCalledWith(frame);
    expect(second).not.toHaveBeenCalledWith(pendingFrame);

    const laterFrame = { ...frame, visible_message_id: 'm2' };
    emitSync(laterFrame);
    await flush();
    expect(second).toHaveBeenCalledTimes(2);
    expect(second).toHaveBeenLastCalledWith(laterFrame);
  });

  it('does not acknowledge late Agents consumers between disconnect and the exact replacement ack', async () => {
    const { conn, emitOpen, emitSync, setState } = createConn('connected');
    const client = new SyncClient(conn);
    client.start();
    const first = vi.fn(async () => undefined);
    client.openAgents(first);
    const initial = vi.mocked(conn.sendRaw).mock.calls[0]![0] as { lease: string };
    emitSync({ t: 'subscribed', resource: 'agents', lease: initial.lease });
    expect(first).toHaveBeenCalledWith(null, initial.lease);
    setState('offline');
    const late = vi.fn(async () => undefined);
    client.openAgents(late);
    expect(late).not.toHaveBeenCalled();
    setState('connected');
    emitOpen();
    const replacement = vi.mocked(conn.sendRaw).mock.calls[1]![0] as { lease: string };
    emitSync({ t: 'subscribed', resource: 'agents', lease: initial.lease });
    expect(late).not.toHaveBeenCalled();
    emitSync({ t: 'subscribed', resource: 'agents', lease: replacement.lease });
    expect(late).toHaveBeenCalledWith(null, replacement.lease);
  });

  it('subscribes every mounted conversation when the socket opens', () => {
    const { conn, emitOpen } = createConn();
    const client = new SyncClient(conn);
    client.openConversation('agent:planner:project', async () => undefined);
    client.openConversation('agent:analyst:global', async () => undefined);
    client.start();

    emitOpen();

    expect(vi.mocked(conn.sendRaw).mock.calls.map(([frame]) => frame)).toEqual([
      {
        t: 'subscribe',
        resource: 'conversation',
        id: 'agent:planner:project',
        lease: '000102030405060708090a0b0c0d0e0f',
      },
      {
        t: 'subscribe',
        resource: 'conversation',
        id: 'agent:analyst:global',
        lease: '101112131415161718191a1b1c1d1e1f',
      },
    ]);
  });

  it('ignores a stale acknowledgement and refetches only after the current lease is acknowledged', async () => {
    const { conn, emitOpen, emitSync } = createConn();
    const client = new SyncClient(conn);
    const refetch = vi.fn(async () => undefined);
    client.openConversation('agent:planner:project', refetch);
    client.start();
    emitOpen();
    await flush();
    const firstLease = (vi.mocked(conn.sendRaw).mock.calls.at(-1)![0] as any).lease;
    emitOpen();
    await flush();
    const currentLease = (vi.mocked(conn.sendRaw).mock.calls.at(-1)![0] as any).lease;

    expect(firstLease).toBe('000102030405060708090a0b0c0d0e0f');
    expect(currentLease).toBe('101112131415161718191a1b1c1d1e1f');
    expect(currentLease).not.toBe(firstLease);
    expect(getRandomValues).toHaveBeenCalledTimes(2);

    emitSync({
      t: 'subscribed',
      resource: 'conversation',
      id: 'agent:planner:project',
      lease: firstLease,
    });
    await flush();
    expect(refetch).not.toHaveBeenCalled();
    emitSync({
      t: 'subscribed',
      resource: 'conversation',
      id: 'agent:planner:project',
      lease: currentLease,
    });
    await flush();
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('keeps connected transport state after a failed send and makes a fresh attempt only on reconnect', async () => {
    const { conn, emitOpen, setState } = createConn();
    vi.mocked(conn.sendRaw).mockReturnValue(false);
    const client = new SyncClient(conn);
    const refetch = vi.fn(async () => undefined);
    const close = client.openConversation('agent:planner:project', refetch);
    client.start();
    setState('connected');

    emitOpen();
    await flush();
    const firstLease = (vi.mocked(conn.sendRaw).mock.calls.at(-1)![0] as any).lease;
    expect(refetch).not.toHaveBeenCalled();
    expect(client.connectionState.value).toBe('connected');

    emitOpen();
    await flush();
    const secondLease = (vi.mocked(conn.sendRaw).mock.calls.at(-1)![0] as any).lease;
    expect(secondLease).not.toBe(firstLease);
    expect(conn.sendRaw).toHaveBeenCalledTimes(2);
    expect(refetch).not.toHaveBeenCalled();
    expect(client.connectionState.value).toBe('connected');

    close();
    expect(conn.sendRaw).toHaveBeenLastCalledWith({
      t: 'unsubscribe',
      resource: 'conversation',
      id: 'agent:planner:project',
      lease: secondLease,
    });
  });

  it('refetches conversations only from canonical live-sync invalidate frames', async () => {
    const harness = createConn();
    const client = new SyncClient(harness.conn);
    const refetch = vi.fn(async () => undefined);
    client.openConversation('agent:analyst:global', refetch);
    client.start();
    harness.emitOpen();
    await flush();
    const lease = (vi.mocked(harness.conn.sendRaw).mock.calls.at(-1)![0] as { lease: string })
      .lease;
    harness.emitSync({
      t: 'subscribed',
      resource: 'conversation',
      id: 'agent:analyst:global',
      lease,
    });
    await flush();
    refetch.mockClear();

    harness.emitEvent({
      type: 'status',
      content: {
        event: 'connected', timestamp: '2026-10-01T00:00:00.000Z', clientCount: 1,
      },
    } as Parameters<WsEventHandler>[0]);
    await flush();
    expect(refetch).not.toHaveBeenCalled();

    harness.emitSync({
      t: 'invalidate',
      resource: 'conversation',
      id: 'agent:analyst:global',
      segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1, visible_message_id: 'a',
    });
    await flush();
    expect(refetch).toHaveBeenCalledTimes(1);
  });

});
