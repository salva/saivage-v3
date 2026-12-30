import { expect, test, type Page, type Request, type Route } from '@playwright/test';
import { parseOperatorResponse } from '../../../src/contracts/operator-api.js';
import { installOperatorRestRoutes, smokeCardId } from './fixtures/operator-rest-fixtures.js';
import { installOperatorWebSocketShim } from './fixtures/operator-websocket-shim.js';

const token = 'synthetic-cards-bootstrap-order-token';
const analystSessionId = 'agent:analyst:global';
const linkedSessionId = `agent:executor:${smokeCardId}`;
const exactAnalystPath = '/api/chat';
const exactAnalystConversationPath = `/api/agents/${encodeURIComponent(analystSessionId)}/conversation`;

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((accept) => { resolve = accept; });
  return { promise, resolve };
}

function outboundConversationSubscribe(page: Page, sessionId: string) {
  return page.evaluate((id) => {
    const frames = (window.__saivageWsFixture?.outbound ?? []).map((frame) => JSON.parse(frame) as Record<string, unknown>);
    return frames.filter((frame) => frame.t === 'subscribe' && frame.resource === 'conversation' && frame.id === id).at(-1) ?? null;
  }, sessionId);
}

function outboundAgentsSubscribe(page: Page) {
  return page.evaluate(() => {
    const frames = (window.__saivageWsFixture?.outbound ?? []).map((frame) => JSON.parse(frame) as Record<string, unknown>);
    return frames.filter((frame) => frame.t === 'subscribe' && frame.resource === 'agents').at(-1) ?? null;
  });
}

function outboundCardSessionsSubscribe(page: Page, cardId: string) {
  return page.evaluate((id) => {
    const frames = (window.__saivageWsFixture?.outbound ?? []).map((frame) => JSON.parse(frame) as Record<string, unknown>);
    return frames.filter((frame) => frame.t === 'subscribe' && frame.resource === 'card-agent-sessions' && frame.id === id).at(-1) ?? null;
  }, cardId);
}

async function acknowledgeCurrentConversationLease(page: Page, sessionId: string, lease: string): Promise<void> {
  await page.evaluate(({ id, currentLease }) => window.__saivageWsFixture?.emit({
    t: 'subscribed',
    resource: 'conversation',
    id,
    lease: currentLease,
  }), { id: sessionId, currentLease: lease });
}

test('card membership waits for the visible facet lease and follows its invalidations', async ({ page }) => {
  const ticketObserved = deferred();
  const ticketRelease = deferred();
  const baselineObserved = deferred();
  const baselineRelease = deferred();
  let reads = 0;
  const member = {
    id: `agent:reviewer:${smokeCardId}`, agent_name: 'reviewer', session_scope: 'card',
    card_id: smokeCardId, started_at: '2026-05-19T12:00:00.000Z',
    status: 'inactive', activity: 'idle', compaction: null,
  };
  await page.addInitScript((value) => window.localStorage.setItem('saivage_api_token', value), token);
  await installOperatorWebSocketShim(page, { autoAcknowledge: false });
  const rest = await installOperatorRestRoutes(page);
  await page.route('**/api/auth/ws-ticket', async (route) => {
    ticketObserved.resolve();
    await ticketRelease.promise;
    await route.fallback();
  });
  await page.route(`**/api/cards/${smokeCardId}/agent-sessions`, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const baseline = ++reads === 1;
    if (baseline) {
      baselineObserved.resolve();
      await baselineRelease.promise;
    }
    await route.fulfill({ json: parseOperatorResponse('agents.cardSessions', 200, {
      card_id: smokeCardId, sessions: baseline ? [] : [member],
    }) });
  });

  const acknowledge = (lease: string) => page.evaluate(({ id, lease }) => {
    window.__saivageWsFixture?.emit({ t: 'subscribed', resource: 'card-agent-sessions', id, lease });
  }, { id: smokeCardId, lease });
  const overview = page.getByTestId('facet-overview');
  const rail = page.locator('.participant-rail');
  async function expectPending(surface: typeof rail) {
    await expect(surface).toContainText('Loading card sessions');
    await expect(surface).not.toContainText('No published sessions');
  }

  try {
    await page.goto(`/cards/${smokeCardId}`);
    await ticketObserved.promise;
    await expectPending(overview);
    expect(rest.counts.get(`GET /api/cards/${smokeCardId}`)).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.__saivageWsFixture?.sockets.length)).toBe(0);
    expect(reads).toBe(0);

    ticketRelease.resolve();
    await expect.poll(() => outboundCardSessionsSubscribe(page, smokeCardId)).toMatchObject({
      resource: 'card-agent-sessions', id: smokeCardId, lease: expect.any(String),
    });
    const old = await outboundCardSessionsSubscribe(page, smokeCardId) as { lease: string };
    await expectPending(overview);
    expect(reads).toBe(0);

    await page.getByTestId('cockpit-facet-nav').getByRole('link', { name: 'Conversations' }).click();
    await expect.poll(() => page.evaluate((id) =>
      (window.__saivageWsFixture?.outbound ?? []).map((raw) => JSON.parse(raw))
        .filter((frame) => frame.resource === 'card-agent-sessions' && frame.id === id)
        .map(({ t, lease }) => ({ t, lease })), smokeCardId)).toEqual([
      { t: 'subscribe', lease: old.lease },
      { t: 'unsubscribe', lease: old.lease },
      { t: 'subscribe', lease: expect.any(String) },
    ]);
    const current = await outboundCardSessionsSubscribe(page, smokeCardId) as { lease: string };
    expect(current.lease).not.toBe(old.lease);
    await acknowledge(old.lease);
    await expectPending(rail);
    expect(reads).toBe(0);

    await acknowledge(current.lease);
    await baselineObserved.promise;
    await expectPending(rail);
    expect(reads).toBe(1);
    baselineRelease.resolve();
    await expect(rail).toContainText('No published sessions');
    await page.evaluate((id) => window.__saivageWsFixture?.emit({
      t: 'invalidate', resource: 'agent-membership', scope: 'card', card_id: id,
    }), smokeCardId);
    await expect(rail.locator('button.rail-session')).toHaveAttribute('title', member.id);
    await expect(rail).not.toContainText('No published sessions');
    await expect(page).toHaveURL(`/cards/${smokeCardId}?facet=conversations`);
    expect(reads).toBe(2);
    expect(rest.unknown).toEqual([]);
  } finally {
    ticketRelease.resolve();
    baselineRelease.resolve();
  }
});

test('reconnect cancels the pending rail baseline and waits for the new lease before choosing a session', async ({ page }) => {
  const observed = deferred();
  const release = deferred();
  const completed = deferred();
  const path = `/cards/${smokeCardId}?facet=conversations`;
  const rail = page.locator('.participant-rail');
  const reads: Request[] = [];
  let failure: string | undefined;
  const active = (agent: string) => parseOperatorResponse('agents.cardSessions', 200, {
    card_id: smokeCardId,
    sessions: [{
      id: `agent:${agent}:${smokeCardId}`, agent_name: agent, session_scope: 'card',
      card_id: smokeCardId, started_at: '2026-05-19T12:00:00.000Z',
      status: 'active', activity: 'busy', compaction: null,
    }],
  });
  const obsolete = active('reviewer');
  const current = active('executor');
  await page.addInitScript((value) => window.localStorage.setItem('saivage_api_token', value), token);
  await installOperatorWebSocketShim(page, { autoAcknowledge: false });
  const rest = await installOperatorRestRoutes(page);
  page.on('requestfailed', (request) => {
    if (request === reads[0]) failure = request.failure()?.errorText;
  });
  await page.route(`**/api/cards/${smokeCardId}/agent-sessions`, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    reads.push(route.request());
    if (reads.length !== 1) return route.fulfill({ json: current });
    observed.resolve();
    await release.promise;
    await route.fulfill({ json: obsolete });
    completed.resolve();
  });
  async function nextLease(previous?: string) {
    await expect.poll(async () => {
      const frame = await outboundCardSessionsSubscribe(page, smokeCardId);
      return frame?.lease === previous ? null : frame?.lease;
    }).toEqual(expect.any(String));
    const frame = await outboundCardSessionsSubscribe(page, smokeCardId) as { lease: string };
    return frame.lease;
  }
  const acknowledge = (lease: string) => page.evaluate(({ id, lease }) => {
    window.__saivageWsFixture?.emit({ t: 'subscribed', resource: 'card-agent-sessions', id, lease });
  }, { id: smokeCardId, lease });
  async function expectPending() {
    await expect(rail).toContainText('Loading card sessions');
    await expect(rail.locator('button.rail-session')).toHaveCount(0);
    await expect(rail).not.toContainText('No published sessions');
    await expect(rail).not.toContainText('Card sessions unavailable');
    await expect(page).toHaveURL(path);
    expect(reads).toHaveLength(1);
  }
  try {
    await page.goto(path);
    const first = await nextLease();
    expect(reads).toHaveLength(0);
    await acknowledge(first);
    await observed.promise;
    await expectPending();
    await page.evaluate(() => window.__saivageWsFixture!.closeAll());
    const replacement = await nextLease(first);
    await expect.poll(() => failure).toBe('net::ERR_ABORTED');
    release.resolve();
    await completed.promise;
    await acknowledge(first);
    await expectPending();

    await acknowledge(replacement);
    await expect(page).toHaveURL(`/agents/${linkedSessionId}`);
    const selected = await nextLease(replacement);
    expect(reads).toHaveLength(2);
    await acknowledge(selected);
    await expect(rail.locator('button.rail-session[aria-pressed="true"]')).toHaveAttribute('title', linkedSessionId);
    expect(reads).toHaveLength(3);
    expect(rest.unknown).toEqual([]);
  } finally {
    release.resolve();
  }
});

test('Cards bootstrap and Analyst identity start independently while transcript acknowledgement and Agents visibility gate their reads', async ({ page }) => {
  const rootRelease = deferred();
  const agentRelease = deferred();
  const rootObserved = deferred();
  const agentObserved = deferred();
  const requestLedger: string[] = [];
  const eventLedger: string[] = [];
  let rootReleased = false;
  let rootRequests = 0;
  let agentRequests = 0;
  let analystIdentityReads = 0;
  let analystConversationReads = 0;

  // Every transport and response control is installed before the real AppShell is navigated.
  await page.addInitScript((value) => window.localStorage.setItem('saivage_api_token', value), token);
  await installOperatorWebSocketShim(page, { autoAcknowledge: false });
  const rest = await installOperatorRestRoutes(page);
  await page.route('**/api/**', async (route: Route) => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    if (request.method() === 'GET' && pathname === '/api/cards/project/children') {
      rootRequests += 1;
      requestLedger.push('cards:root');
      rootObserved.resolve();
      await rootRelease.promise;
      return route.fallback();
    }
    if (request.method() === 'GET' && pathname === '/api/agents') {
      if (!rootReleased) {
        await route.abort('failed');
        throw new Error(`GET /api/agents started before Cards root settlement: ${requestLedger.join(', ')}`);
      }
      agentRequests += 1;
      requestLedger.push('agents:list');
      if (agentRequests !== 1) {
        await route.abort('failed');
        throw new Error(`Expected exactly one held GET /api/agents, observed ${agentRequests}`);
      }
      agentObserved.resolve();
      await agentRelease.promise;
      return route.fallback();
    }
    if (request.method() === 'GET' && pathname === '/api/chats') {
      await route.abort('failed');
      throw new Error('Unexpected removed aggregate request GET /api/chats');
    }
    if (request.method() === 'GET' && pathname === exactAnalystPath) {
      analystIdentityReads += 1;
      requestLedger.push(`analyst:identity:${analystIdentityReads}`);
    }
    if (request.method() === 'GET' && pathname === exactAnalystConversationPath) {
      analystConversationReads += 1;
      requestLedger.push(`analyst:conversation:${analystConversationReads}`);
    }
    return route.fallback();
  });

  await page.goto('/cards');
  await rootObserved.promise;
  await expect.poll(() => analystIdentityReads).toBe(1);
  const socketChip = page.getByTestId('strip-socket');
  await expect(socketChip).toHaveText('Connected');
  await expect(socketChip).toHaveAttribute('title', 'WebSocket invalidations are connected; displayed runtime data still comes from REST.');
  await expect.poll(() => page.evaluate(() => window.__saivageWsFixture?.sockets.length ?? 0)).toBe(1);
  expect(rootRequests).toBe(1);
  expect(rest.counts.get('GET /api/chats') ?? 0).toBe(0);
  expect(agentRequests).toBe(0);
  expect(analystIdentityReads).toBe(1);
  expect(analystConversationReads).toBe(0);
  expect(requestLedger).toHaveLength(2);
  expect(requestLedger).toEqual(expect.arrayContaining(['cards:root', 'analyst:identity:1']));
  await expect(page.getByText('Synthetic Project', { exact: true })).toHaveCount(0);

  await expect.poll(() => outboundConversationSubscribe(page, analystSessionId)).toMatchObject({
    t: 'subscribe',
    resource: 'conversation',
    id: analystSessionId,
  });
  const analystSubscribe = await outboundConversationSubscribe(page, analystSessionId) as { lease: string };
  eventLedger.push('analyst:subscribe');
  expect(analystSubscribe.lease).toMatch(/^[0-9a-f]{32}$/);

  eventLedger.push('analyst:ack:settled');
  await acknowledgeCurrentConversationLease(page, analystSessionId, analystSubscribe.lease);
  await expect.poll(() => analystConversationReads).toBe(1);
  eventLedger.push('analyst:invalidate:settled');
  await page.evaluate((id) => window.__saivageWsFixture?.emit({ t: 'invalidate', resource: 'conversation', id, segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1, visible_message_id: 'newer-opaque-id' }), analystSessionId);
  await expect.poll(() => analystConversationReads).toBe(2);

  rootReleased = true;
  eventLedger.push('cards:root:release');
  rootRelease.resolve();
  await expect(page.getByText('Synthetic Project', { exact: true })).toBeVisible();
  expect(eventLedger).toEqual([
    'analyst:subscribe',
    'analyst:ack:settled',
    'analyst:invalidate:settled',
    'cards:root:release',
  ]);

  await page.locator('.strip-nav-link').filter({ hasText: 'System' }).click();
  await page.getByRole('button', { name: 'Agent sessions', exact: true }).click();
  await expect.poll(() => outboundAgentsSubscribe(page)).toMatchObject({ t: 'subscribe', resource: 'agents' });
  const agentsSubscribe = await outboundAgentsSubscribe(page) as { lease: string };
  await page.evaluate((lease) => window.__saivageWsFixture?.emit({
    t: 'subscribed',
    resource: 'agents',
    lease,
  }), agentsSubscribe.lease);
  await agentObserved.promise;
  agentRelease.resolve();
  await expect(page).toHaveURL('/system?section=participants');
  await expect(page.getByTestId('route-system')).toContainText('analyst');
  await expect(page.locator('.agent-debug-session').filter({ hasText: 'executor' })).toBeVisible();

  await page.evaluate((path) => {
    window.history.pushState({}, '', path);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, `/cards/${smokeCardId}?facet=conversations`);
  await expect(page).toHaveURL(`/cards/${smokeCardId}?facet=conversations`);
  await expect.poll(() => outboundCardSessionsSubscribe(page, smokeCardId)).toMatchObject({
    t: 'subscribe',
    resource: 'card-agent-sessions',
    id: smokeCardId,
  });
  const cardSessionsSubscribe = await outboundCardSessionsSubscribe(page, smokeCardId) as { lease: string };
  await page.evaluate(({ id, lease }) => window.__saivageWsFixture?.emit({
    t: 'subscribed',
    resource: 'card-agent-sessions',
    id,
    lease,
  }), { id: smokeCardId, lease: cardSessionsSubscribe.lease });
  await expect(page).toHaveURL(`/agents/${linkedSessionId}`);
  await expect.poll(() => outboundCardSessionsSubscribe(page, smokeCardId)).not.toEqual(cardSessionsSubscribe);
  const selectedCardSessionsSubscribe = await outboundCardSessionsSubscribe(page, smokeCardId) as { lease: string };
  await page.evaluate(({ id, lease }) => window.__saivageWsFixture?.emit({
    t: 'subscribed',
    resource: 'card-agent-sessions',
    id,
    lease,
  }), { id: smokeCardId, lease: selectedCardSessionsSubscribe.lease });
  const rail = page.locator('.participant-rail');
  await expect(rail).toContainText('executor');
  await expect(rail.locator('.rail-session').filter({ hasText: 'executor' })).toHaveAttribute('aria-pressed', 'true');

  await expect.poll(() => outboundConversationSubscribe(page, linkedSessionId)).toMatchObject({
    t: 'subscribe',
    resource: 'conversation',
    id: linkedSessionId,
  });
  const linkedSubscribe = await outboundConversationSubscribe(page, linkedSessionId) as { lease: string };
  expect(linkedSubscribe.lease).toMatch(/^[0-9a-f]{32}$/);
  const linkedConversationKey = `GET /api/agents/${encodeURIComponent(linkedSessionId)}/conversation`;
  const linkedReadsBeforeAcknowledgement = rest.counts.get(linkedConversationKey) ?? 0;
  await acknowledgeCurrentConversationLease(page, linkedSessionId, linkedSubscribe.lease);
  await expect.poll(() => rest.counts.get(linkedConversationKey) ?? 0).toBe(linkedReadsBeforeAcknowledgement + 1);
  await expect(page.getByTestId('route-cockpit').getByText('Synthetic agent transcript.', { exact: true })).toBeVisible();

  expect(rootRequests).toBe(1);
  expect(agentRequests).toBe(1);
  expect(analystIdentityReads).toBe(1);
  // Agent sessions defaults to the first session (analyst) and its conversation view reads that transcript once.
  expect(analystConversationReads).toBe(3);
  expect(rest.counts.get('GET /api/chats') ?? 0).toBe(0);
  expect(rest.unknown).toEqual([]);
});
