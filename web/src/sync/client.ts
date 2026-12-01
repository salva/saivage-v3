import { readonly, ref } from 'vue';
import { getWsConnection, type WsConnectionManager } from '../api/websocket';
import type {
  LiveSyncCardInvalidateTarget,
  LiveSyncInvalidateFrame,
  LiveSyncSubscribedFrame,
  LiveSyncUnscopedResource,
  WsConnectionState,
} from '../api/types';
import {
  type ConversationSessionId,
} from '../api/contracts';
import { createLogger } from '../utils/logger';

type ReconnectResourceKey = LiveSyncUnscopedResource | 'files';
type SyncResourceKey = ReconnectResourceKey | 'cards';
type LeaseResource = 'agents' | 'card-agent-sessions' | 'conversation' | 'llm-exchange';
export type LeaseInvalidation = Extract<
  LiveSyncInvalidateFrame,
  { resource: 'agent-membership' | 'conversation' | 'llm-exchange' }
> | null;
export type ConversationInvalidation = Extract<LiveSyncInvalidateFrame, { resource: 'conversation' }> | null;

export type SyncResourceRegistration =
  | {
      resource: 'cards';
      onInvalidate: (target: LiveSyncCardInvalidateTarget) => void;
      onReconnect: () => void;
    }
  | {
      resource: Exclude<SyncResourceKey, 'cards'>;
      refetch: () => Promise<void>;
    };

interface FlightState {
  inFlight: boolean;
  trailing?: () => Promise<void>;
}

type LeaseCallback = (frame: LeaseInvalidation, lease: string) => Promise<void>;

interface LeaseConsumer {
  callback: LeaseCallback;
  acknowledgedGeneration: number | null;
  inFlight: boolean;
  trailingFrame: LeaseInvalidation | undefined;
}

interface LeaseEntry {
  resource: LeaseResource;
  id?: string;
  consumers: Set<LeaseConsumer>;
  lease: string | null;
  acknowledged: boolean;
  generation: number;
}

const log = createLogger('sync');

function createConversationLease(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export class SyncClient {
  private readonly conn: WsConnectionManager;
  private readonly resources = new Map<SyncResourceKey, SyncResourceRegistration>();
  private readonly leases = new Map<string, LeaseEntry>();
  private readonly flights = new Map<string, FlightState>();
  private started = false;
  private cardsBaselineOpenPending = true;

  private readonly connectionStateRef: ReturnType<typeof ref<WsConnectionState>>;

  readonly connectionState: Readonly<ReturnType<typeof ref<WsConnectionState>>>;

  constructor(conn: WsConnectionManager = getWsConnection()) {
    this.conn = conn;
    this.connectionStateRef = ref<WsConnectionState>(conn.state.value);
    this.connectionState = readonly(this.connectionStateRef);
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.conn.onState((state) => {
      if (state !== 'connected') {
        for (const entry of this.leases.values()) {
          entry.acknowledged = false;
          entry.lease = null;
        }
      }
      this.connectionStateRef.value = state;
    });
    this.conn.onOpen(() => {
      this.handleResourceOpen();
      const cards = this.resources.get('cards');
      if (this.cardsBaselineOpenPending) this.cardsBaselineOpenPending = false;
      else if (cards?.resource === 'cards') cards.onReconnect();
      this.resubscribeLeases();
    });
    this.conn.onSyncFrame((frame) => this.handleSyncFrame(frame));
    this.conn.connect();
  }

  register(registration: SyncResourceRegistration): () => void {
    this.resources.set(registration.resource, registration);
    if (registration.resource !== 'cards' && this.conn.state.value === 'connected')
      this.refetchResource(registration.resource);
    return () => {
      const current = this.resources.get(registration.resource);
      if (current === registration) {
        this.resources.delete(registration.resource);
      }
    };
  }

  openAgents(callback: LeaseCallback): () => void {
    return this.openLease('agents', undefined, callback);
  }
  openCardAgentSessions(
    cardId: string,
    callback: (frame: LeaseInvalidation) => Promise<void>,
  ): () => void {
    return this.openLease('card-agent-sessions', cardId, (frame) => callback(frame));
  }
  openConversation(
    sessionId: ConversationSessionId,
    callback: (frame: ConversationInvalidation) => Promise<void>,
  ): () => void {
    return this.openLease('conversation', sessionId, async (frame) => {
      if (frame !== null && frame.resource !== 'conversation') throw new Error('Conversation lease received a non-conversation invalidation.');
      await callback(frame);
    });
  }
  openLlmExchange(
    sessionId: ConversationSessionId,
    callback: (frame: LeaseInvalidation) => Promise<void>,
  ): () => void {
    return this.openLease('llm-exchange', sessionId, (frame) => callback(frame));
  }

  private handleSyncFrame(frame: LiveSyncInvalidateFrame | LiveSyncSubscribedFrame): void {
    if (frame.t === 'subscribed') {
      const key = leaseKey(frame.resource, 'id' in frame ? frame.id : undefined);
      const entry = this.leases.get(key);
      if (entry?.lease === frame.lease && !entry.acknowledged) {
        entry.acknowledged = true;
        for (const consumer of [...entry.consumers]) this.drainLease(key, entry, consumer);
      }
      return;
    }
    if (frame.resource === 'conversation' || frame.resource === 'llm-exchange') {
      const key = leaseKey(frame.resource, frame.id);
      const entry = this.leases.get(key);
      if (entry) this.queueLeaseFrame(key, entry, frame);
      return;
    }
    if (frame.resource === 'agent-membership') {
      const global = this.leases.get('agents');
      if (global) this.queueLeaseFrame('agents', global, frame);
      if (frame.scope === 'card') {
        const key = leaseKey('card-agent-sessions', frame.card_id);
        const card = this.leases.get(key);
        if (card) this.queueLeaseFrame(key, card, frame);
      }
      return;
    }
    if (frame.resource === 'cards') {
      const registration = this.resources.get('cards');
      if (registration?.resource === 'cards') registration.onInvalidate(frame);
      return;
    }
    if (frame.resource === 'runtime') this.refetchResource(frame.resource);
  }

  private handleResourceOpen(): void {
    for (const registration of this.resources.values()) {
      if (registration.resource === 'cards') continue;
      this.refetchResource(registration.resource);
    }
  }

  private resubscribeLeases(): void {
    for (const entry of this.leases.values()) {
      this.subscribeLease(entry);
    }
  }

  private refetchResource(resource: SyncResourceKey): void {
    const registration = this.resources.get(resource);
    if (!registration) return;
    if (registration.resource === 'cards') return;
    this.runSingleFlight(resource, registration.refetch);
  }

  private openLease(
    resource: LeaseResource,
    id: string | undefined,
    callback: LeaseCallback,
  ): () => void {
    const key = leaseKey(resource, id);
    const entry: LeaseEntry = this.leases.get(key) ?? {
      resource,
      id,
      consumers: new Set(),
      lease: null,
      acknowledged: false,
      generation: 0,
    };
    const consumer: LeaseConsumer = {
      callback, acknowledgedGeneration: null, inFlight: false, trailingFrame: undefined,
    };
    entry.consumers.add(consumer);
    this.leases.set(key, entry);
    if (entry.consumers.size === 1 && this.conn.state.value === 'connected')
      this.subscribeLease(entry);
    else if (entry.acknowledged)
      this.drainLease(key, entry, consumer);
    return () => {
      const current = this.leases.get(key);
      if (current !== entry) return;
      if (!current.consumers.delete(consumer)) return;
      if (current.consumers.size > 0) return;
      this.leases.delete(key);
      if (current.lease)
        this.conn.sendRaw(
          current.id === undefined
            ? { t: 'unsubscribe', resource: 'agents', lease: current.lease }
            : {
                t: 'unsubscribe',
                resource: current.resource as Exclude<LeaseResource, 'agents'>,
                id: current.id,
                lease: current.lease,
              },
        );
    };
  }
  private subscribeLease(entry: LeaseEntry): void {
    entry.generation += 1;
    entry.lease = createConversationLease();
    entry.acknowledged = false;
    for (const consumer of entry.consumers) {
      consumer.inFlight = false;
      consumer.trailingFrame = undefined;
      consumer.acknowledgedGeneration = null;
    }
    this.conn.sendRaw(
      entry.id === undefined
        ? { t: 'subscribe', resource: 'agents', lease: entry.lease }
        : {
            t: 'subscribe',
            resource: entry.resource as Exclude<LeaseResource, 'agents'>,
            id: entry.id,
            lease: entry.lease,
          },
    );
  }
  private queueLeaseFrame(
    key: string,
    entry: LeaseEntry,
    frame: Exclude<LeaseInvalidation, null>,
  ): void {
    const consumers = [...entry.consumers];
    for (const consumer of consumers) {
      const pending = consumer.trailingFrame;
      if (entry.resource === 'agents') {
        if (frame.resource !== 'agent-membership' || (pending && pending.resource !== 'agent-membership'))
          throw new Error('Agents lease received a non-membership invalidation.');
        consumer.trailingFrame = pending === undefined || (pending !== null && sameAgentMembershipScope(pending, frame))
          ? frame : null;
      } else {
        consumer.trailingFrame = frame;
      }
    }
    for (const consumer of consumers) this.drainLease(key, entry, consumer);
  }

  private drainLease(key: string, entry: LeaseEntry, consumer: LeaseConsumer): void {
    const { generation, lease } = entry;
    if (
      this.leases.get(key) !== entry ||
      !entry.consumers.has(consumer) ||
      lease === null ||
      !entry.acknowledged ||
      consumer.inFlight
    ) return;

    const baseline = consumer.acknowledgedGeneration !== generation;
    const frame = baseline ? null : consumer.trailingFrame;
    if (frame === undefined) return;
    if (baseline) consumer.acknowledgedGeneration = generation;
    else consumer.trailingFrame = undefined;
    consumer.inFlight = true;
    void (async () => {
      try {
        await consumer.callback(frame, lease);
      } catch (error) {
        log.warn(`Lease refresh failed for ${key}`, error);
      } finally {
        if (this.leases.get(key) === entry && entry.generation === generation &&
          entry.lease === lease && entry.consumers.has(consumer)) {
          consumer.inFlight = false;
          this.drainLease(key, entry, consumer);
        }
      }
    })();
  }

  private runSingleFlight(
    key: string,
    refetch: () => Promise<void>,
  ): void {
    const state = this.flights.get(key) ?? { inFlight: false };
    this.flights.set(key, state);
    if (state.inFlight) {
      state.trailing = refetch;
      return;
    }
    state.inFlight = true;
    void refetch()
      .catch((err) => log.warn(`Sync refetch failed for ${key}`, err))
      .finally(() => {
        state.inFlight = false;
        const trailing = state.trailing;
        state.trailing = undefined;
        if (trailing) {
          this.runSingleFlight(key, trailing);
          return;
        }
        this.flights.delete(key);
      });
  }
}

function sameAgentMembershipScope(
  left: Extract<LiveSyncInvalidateFrame, { resource: 'agent-membership' }>,
  right: Extract<LiveSyncInvalidateFrame, { resource: 'agent-membership' }>,
): boolean {
  return left.scope === 'card'
    ? right.scope === 'card' && left.card_id === right.card_id
    : right.scope === 'global-session' && left.session_id === right.session_id;
}


function leaseKey(resource: LeaseResource, id?: string): string {
  return id === undefined ? resource : `${resource}\u0000${id}`;
}

export const syncClient = new SyncClient();
