import { describe, expect, it } from 'vitest';
import {
  AgentConversationResponseSchema,
  AgentSessionSummarySchema,
  CardAgentSessionsResponseSchema,
  operatorApiContracts,
} from '@saivage/contracts/operator-api';
import {
  LiveSyncClientFrameSchema,
  LiveSyncInvalidateFrameSchema,
} from '@saivage/contracts/operator-events';
const session = {
  id: 'agent:analyst:global',
  agent_name: 'analyst',
  session_scope: 'global',
  compaction: null,
  card_id: null,
  started_at: '2026-07-24T00:00:00.000Z',
  status: 'active',
  activity: 'busy',
};
describe('changeset C browser contracts', () => {
  it('requires the valid status/activity pair and rejects unrelated telemetry', () => {
    expect(AgentSessionSummarySchema.safeParse(session).success).toBe(true);
    expect(AgentSessionSummarySchema.safeParse({ ...session, status: 'inactive', activity: 'idle' }).success).toBe(true);
    expect(AgentSessionSummarySchema.safeParse({ ...session, activity: 'idle' }).success).toBe(false);
    expect(AgentSessionSummarySchema.safeParse({ ...session, status: undefined }).success).toBe(false);
    expect(AgentSessionSummarySchema.safeParse({ ...session, model: 'x' }).success).toBe(false);
  });
  it('requires strict cursor transcript and card partition shapes', () => {
    expect(
      AgentConversationResponseSchema.safeParse({
        session_id: session.id,
        segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1,
        segment_context: null,
        entries: [],
        cursor: { segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1, message_id: 'z' },
      }).success,
    ).toBe(true);
    expect(
      CardAgentSessionsResponseSchema.safeParse({ card_id: 'card-a', sessions: [] }).success,
    ).toBe(true);
  });
  it('requires an exact nullable wait on detail only', () => {
    const AgentDetailResponseSchema = operatorApiContracts['agents.detail'].success;
    const reevaluate_at = '2026-07-24T00:01:00.000Z';
    const wait = { purpose: 'primary', reason: 'overload', reevaluate_at,
      outage: { attempts: 1, elapsed_ms: 0, last_failure: 'server_overloaded', eligible_at: reevaluate_at } };
    expect(AgentDetailResponseSchema.safeParse({ session }).success).toBe(false);
    expect(AgentDetailResponseSchema.safeParse({ session, provider_wait: null }).success).toBe(true);
    expect(AgentDetailResponseSchema.safeParse({ session, provider_wait: wait }).success).toBe(true);
    expect(AgentSessionSummarySchema.safeParse({ ...session, provider_wait: wait }).success).toBe(false);
    for (const provider_wait of [
      { purpose: 'primary', reason: 'standard', reevaluate_at },
      { ...wait, reason: 'outage' },
      { ...wait, outage: null },
      { ...wait, outage: { ...wait.outage, endpoint: 'synthetic' } },
      { ...wait, reason: 'arbitrary upstream message' },
      { ...wait, reevaluate_at: 'soon' },
      { ...wait, endpoint: 'synthetic' },
      { ...wait, purpose: 'internal-summary' },
    ]) expect(AgentDetailResponseSchema.safeParse({ session, provider_wait }).success).toBe(false);
    expect(AgentDetailResponseSchema.safeParse({
      session: { ...session, status: 'inactive', activity: 'idle' }, provider_wait: wait,
    }).success).toBe(false);
  });
  it('separates exact leases and opaque watermarks', () => {
    expect(
      LiveSyncClientFrameSchema.parse({
        t: 'subscribe',
        resource: 'llm-exchange',
        id: session.id,
        lease: 'l',
      }).resource,
    ).toBe('llm-exchange');
    expect(
      LiveSyncInvalidateFrameSchema.safeParse({
        t: 'invalidate',
        resource: 'conversation',
        id: session.id,
      }).success,
    ).toBe(false);
    expect(
      LiveSyncInvalidateFrameSchema.safeParse({
        t: 'invalidate',
        resource: 'conversation',
        id: session.id,
        segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1, visible_message_id: 'a',
      }).success,
    ).toBe(true);
  });
});
