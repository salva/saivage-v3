import {
  AgentConversationResponseSchema,
  AgentDetailResponseSchema,
  AgentSessionSummarySchema,
  CardAgentSessionsResponseSchema,
  agentOperatorApiContracts,
} from '../../src/contracts/operator-api-agents.js';
import { ChatIdentityResponseSchema } from '../../src/contracts/operator-api-chats.js';
import {
  LiveSyncClientFrameSchema,
  LiveSyncInvalidateFrameSchema,
} from '../../src/contracts/operator-events.js';
import { describe, expect, it } from '@jest/globals';
describe('changeset C contracts', () => {
  const summary = {
    id: 'agent:analyst:global',
    agent_name: 'analyst',
    session_scope: 'global',
    compaction: null,
    card_id: null,
    started_at: '2026-07-24T00:00:00.000Z',
    status: 'active',
    activity: 'busy',
  };
  it('keeps wait required and detail-only, rejecting unsafe or impossible observations', () => {
    const primary = { purpose: 'primary', reason: 'standard', reevaluate_at: summary.started_at, outage: null };
    const outage = { attempts: 1, elapsed_ms: 0, last_failure: 'server_overloaded', eligible_at: summary.started_at };
    const internal = { ...primary, purpose: 'internal-summary', reason: 'overload', outage };
    const fold = { strategy: 'preventive', started_at: summary.started_at, folds_done: 2, fold_in_flight: true };
    const idle = { ...summary, status: 'inactive', activity: 'idle' };
    for (const [session, provider_wait] of [[idle, null], [summary, primary], [{ ...summary, compaction: fold }, internal]]) {
      expect(AgentDetailResponseSchema.parse({ session, provider_wait })).toEqual({ session, provider_wait });
    }
    for (const invalid of [
      { session: summary },
      { session: { ...summary, provider_wait: primary }, provider_wait: null },
      { session: idle, provider_wait: primary },
      { session: summary, provider_wait: internal },
      { session: { ...summary, compaction: { ...fold, fold_in_flight: false } }, provider_wait: internal },
      { session: summary, provider_wait: { ...primary, candidate: 'private' } },
      { session: summary, provider_wait: { ...primary, reason: 'provider error text' } },
      { session: summary, provider_wait: { ...primary, purpose: 'transport-attempt' } },
      { session: summary, provider_wait: { ...primary, reevaluate_at: 'not a datetime' } },
    ]) expect(AgentDetailResponseSchema.safeParse(invalid).success).toBe(false);
  });
  it('distinguishes outage-owned sleeps from earlier checks and rejects inconsistent streaks', () => {
    const later = '2026-07-24T00:02:00.000Z';
    const outage = { attempts: 3, elapsed_ms: 90000, last_failure: 'body_read_error', eligible_at: later };
    const wait = { purpose: 'primary', reason: 'outage', reevaluate_at: later, outage };
    const earlier = { ...wait, reason: 'rate_limit', reevaluate_at: summary.started_at };
    for (const provider_wait of [wait, earlier]) {
      expect(AgentDetailResponseSchema.parse({ session: summary, provider_wait }).provider_wait).toEqual(provider_wait);
    }
    for (const provider_wait of [
      { purpose: 'primary', reason: 'standard', reevaluate_at: later },
      { ...wait, outage: null },
      { ...wait, reason: 'overload' },
      { ...wait, reevaluate_at: summary.started_at },
      { ...earlier, reevaluate_at: later, outage: { ...outage, eligible_at: summary.started_at } },
      ...[
        { attempts: 0 }, { attempts: 1.5 }, { elapsed_ms: -1 }, { elapsed_ms: 0.5 },
        { last_failure: 'server_overloaded' }, { last_failure: 'unknown' },
        { eligible_at: undefined }, { eligible_at: 'later' }, { code: 'private' },
      ].map((fields) => ({ ...wait, outage: { ...outage, ...fields } })),
    ]) expect(AgentDetailResponseSchema.safeParse({ session: summary, provider_wait }).success).toBe(false);
  });
  it('has singular strict live summaries and transcript cursors', () => {
    expect(AgentSessionSummarySchema.parse(summary)).toEqual(summary);
    expect(AgentSessionSummarySchema.safeParse({ ...summary, status: undefined }).success).toBe(false);
    expect(AgentSessionSummarySchema.safeParse({ ...summary, compaction: undefined }).success).toBe(false);
    expect(AgentSessionSummarySchema.safeParse({ ...summary, compaction: { strategy: 'preventive', started_at: summary.started_at, folds_done: 2, fold_in_flight: true } }).success).toBe(true);
    expect(AgentSessionSummarySchema.safeParse({ ...summary, status: 'inactive', activity: 'idle', compaction: { strategy: 'preventive', started_at: summary.started_at, folds_done: 2, fold_in_flight: true } }).success).toBe(false);
    expect(AgentSessionSummarySchema.safeParse({ ...summary, compaction: { strategy: 'preventive', startedAt: summary.started_at, foldsDone: 2, foldInFlight: true } }).success).toBe(false);
    expect(AgentSessionSummarySchema.safeParse({ ...summary, activity: undefined }).success).toBe(false);
    expect(AgentSessionSummarySchema.safeParse({ ...summary, status: 'inactive', activity: 'idle' }).success).toBe(true);
    expect(AgentSessionSummarySchema.safeParse({ ...summary, status: 'active', activity: 'idle' }).success).toBe(false);
    expect(AgentSessionSummarySchema.safeParse({ ...summary, status: 'running' }).success).toBe(false);
    expect(AgentSessionSummarySchema.safeParse({ ...summary, extra: true }).success).toBe(false);
    expect(
      AgentConversationResponseSchema.parse({ session_id: summary.id, segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1, segment_context: null, entries: [], cursor: { segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1, message_id: 'z' } })
        .cursor,
    ).toEqual({ segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1, message_id: 'z' });
    expect(ChatIdentityResponseSchema.parse({ session_id: summary.id, mode: 'internal', internal_enabled: true, external_enabled: false })).toEqual({
      session_id: summary.id,
      mode: 'internal', internal_enabled: true, external_enabled: false,
    });
    expect(CardAgentSessionsResponseSchema.parse({ card_id: 'card-a', sessions: [] })).toEqual({
      card_id: 'card-a',
      sessions: [],
    });
  });
  it('has exact independent leases and watermarks', () => {
    for (const resource of ['conversation', 'llm-exchange'] as const)
      expect(
        LiveSyncClientFrameSchema.safeParse({
          t: 'subscribe',
          resource,
          id: summary.id,
          lease: 'x',
        }).success,
      ).toBe(true);
    expect(
      LiveSyncClientFrameSchema.safeParse({
        t: 'subscribe',
        resource: 'agents',
        lease: 'x',
        id: summary.id,
      }).success,
    ).toBe(false);
    expect(
      LiveSyncInvalidateFrameSchema.safeParse({
        t: 'invalidate',
        resource: 'conversation',
        id: summary.id,
      }).success,
    ).toBe(false);
    expect(
      LiveSyncInvalidateFrameSchema.safeParse({
        t: 'invalidate',
        resource: 'conversation',
        id: summary.id,
        segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1,
        visible_message_id: 'a',
      }).success,
    ).toBe(true);
  });
  it('requires exact ID/version cursor queries and matching response cursor identity', () => {
    const segmentId = '11111111-1111-4111-8111-111111111111';
    const query = agentOperatorApiContracts['agents.conversation'].query;
    expect(query.parse({})).toEqual({});
    expect(query.parse({ segment_id: segmentId, segment_version: '3', since: 'retained' })).toEqual({
      segment_id: segmentId, segment_version: 3, since: 'retained',
    });
    expect(query.safeParse({ segment_version: '3', since: 'retained' }).success).toBe(false);
    expect(query.safeParse({ segment_id: segmentId, since: 'retained' }).success).toBe(false);
    expect(AgentConversationResponseSchema.safeParse({
      session_id: summary.id, segment_id: segmentId, segment_version: 3, segment_context: null, entries: [],
      cursor: { segment_id: '22222222-2222-4222-8222-222222222222', segment_version: 3, message_id: 'retained' },
    }).success).toBe(false);
  });
});
