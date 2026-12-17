import { networkInterfaces } from 'node:os';
import { expect, test, type Page, type Route } from '@playwright/test';
import { installOperatorRestRoutes, smokeCardId } from './fixtures/operator-rest-fixtures.js';
import { installOperatorWebSocketShim } from './fixtures/operator-websocket-shim.js';
import { parseOperatorResponse, type OperatorApiSuccess } from '../../../src/contracts/operator-api.js';

const token = 'synthetic-http-live-sync-token';
const sessionId = 'agent:planner:project';
const port = Number(process.env.SAIVAGE_PLAYWRIGHT_WEB_PORT ?? 4177);
const progressCardA = 'card-a';
const progressCardB = 'card-b';
const progressSessionA = `agent:executor:${progressCardA}`;
const progressSessionB = `agent:executor:${progressCardB}`;
const fixtureNow = '2026-09-09T12:00:00.000Z';
type Detail = OperatorApiSuccess<'agents.detail'>;

function gate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
}

function json(route: Route, payload: unknown) {
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload) });
}

type Subscription = { resource: string; id?: string; lease: string };
async function subscription(page: Page, resource: string, id?: string, except?: string): Promise<Subscription> {
  const lookup = () => page.evaluate(({ resource, id, except }) => {
    const frames = (window.__saivageWsFixture?.outbound ?? []).map((value) => JSON.parse(value) as Subscription & { t: string });
    return frames.reverse().find((frame) => frame.t === 'subscribe' && frame.resource === resource && frame.id === id && frame.lease !== except) ?? null;
  }, { resource, id, except }) as Promise<Subscription | null>;
  await expect.poll(lookup).toMatchObject({ resource, lease: expect.any(String) });
  return (await lookup())!;
}
function acknowledge(page: Page, subscribed: Subscription) {
  return page.evaluate((frame) => window.__saivageWsFixture?.emit({ ...frame, t: 'subscribed' }), subscribed);
}

function nonInternalIpv4Address(): string {
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === 'IPv4' && !address.internal) return address.address;
    }
  }
  throw new Error('HTTP live-sync browser prerequisite failed: no non-internal IPv4 interface is available to local Chromium');
}

test('conversation leases work on a real non-loopback plain-HTTP origin', async ({ page }) => {
  const address = nonInternalIpv4Address();
  const origin = `http://${address}:${port}`;
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.addInitScript((value) => window.localStorage.setItem('saivage_api_token', value), token);
  await installOperatorWebSocketShim(page, { autoAcknowledge: false });
  const rest = await installOperatorRestRoutes(page);

  await page.goto(`${origin}/agents/${encodeURIComponent(sessionId)}`);
  expect(new URL(page.url()).hostname).toBe(address);
  expect(await page.evaluate(() => ({
    secure: window.isSecureContext,
    randomUUID: typeof globalThis.crypto.randomUUID,
    getRandomValues: typeof globalThis.crypto.getRandomValues,
  }))).toEqual({ secure: false, randomUUID: 'undefined', getRandomValues: 'function' });

  const socketChip = page.getByTestId('strip-socket');
  await expect(socketChip).toHaveText(/Live|Connected/i);
  await expect.poll(() => page.evaluate((id) => {
    const frames = (window.__saivageWsFixture?.outbound ?? []).map((frame) => JSON.parse(frame) as Record<string, unknown>);
    return frames.find((frame) => frame.t === 'subscribe' && frame.resource === 'conversation' && frame.id === id) ?? null;
  }, sessionId)).toMatchObject({ t: 'subscribe', resource: 'conversation', id: sessionId });

  const subscribe = await page.evaluate((id) => {
    const frames = (window.__saivageWsFixture?.outbound ?? []).map((frame) => JSON.parse(frame) as Record<string, unknown>);
    return frames.find((frame) => frame.t === 'subscribe' && frame.resource === 'conversation' && frame.id === id)!;
  }, sessionId) as { lease: string };
  expect(subscribe.lease).toMatch(/^[0-9a-f]{32}$/);

  const conversationKey = `GET /api/agents/${encodeURIComponent(sessionId)}/conversation`;
  const readsBeforeAcknowledgement = rest.counts.get(conversationKey) ?? 0;
  await page.evaluate(({ id, lease }) => window.__saivageWsFixture?.emit({
    t: 'subscribed',
    resource: 'conversation',
    id,
    lease,
  }), { id: sessionId, lease: subscribe.lease });
  await expect.poll(() => rest.counts.get(conversationKey) ?? 0).toBe(readsBeforeAcknowledgement + 1);
  const compactedContext = page.getByTestId('conversation-segment-context');
  await expect(compactedContext).not.toHaveAttribute('open', '');
  await compactedContext.locator(':scope > summary').click();
  const retained = page.getByTestId('retained-instruction-context');
  await expect(retained.locator(':scope > summary')).toHaveText('Retained instructions (1)');
  await expect(retained).not.toHaveAttribute('open', '');
  const instruction = retained.locator('li > details');
  await expect(instruction).not.toHaveAttribute('open', '');
  await retained.locator(':scope > summary').click();
  await instruction.locator('summary').click();
  await expect(instruction.locator('pre').filter({ hasText: 'Preserve this exact operator constraint.' })).toBeVisible();
  await expect(instruction.locator('pre').filter({ hasText: 'Preserve this exact operator constraint.' })).toHaveText('Preserve this exact operator constraint.');
  await expect(instruction.locator('.declaration')).toBeVisible();
  await expect(instruction.locator('.declaration')).toHaveText('compactable: false · key: smoke.constraint');

  await page.evaluate(() => {
    window.history.pushState({}, '', '/cards');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page).toHaveURL(`${origin}/cards`);
  await expect.poll(() => page.evaluate(({ id, lease }) => {
    const frames = (window.__saivageWsFixture?.outbound ?? []).map((frame) => JSON.parse(frame) as Record<string, unknown>);
    return frames.some((frame) => frame.t === 'unsubscribe' && frame.resource === 'conversation' && frame.id === id && frame.lease === lease);
  }, { id: sessionId, lease: subscribe.lease })).toBe(true);

  expect(rest.unknown).toEqual([]);
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('direct Cockpit reads live provider waits and requires fresh acknowledged detail after reconnect', async ({ page }) => {
  const analyst = 'agent:analyst:global';
  const analystPath = `/api/agents/${encodeURIComponent(analyst)}`;
  const switched = `agent:reviewer:${smokeCardId}`;
  const switchedPath = `/api/agents/${encodeURIComponent(switched)}`;
  const reevaluateAt = '2026-09-09T12:01:00.000Z';
  const eligibleAt = '2026-09-09T12:02:00.000Z';
  const primary = { purpose: 'primary', reason: 'rate_limit', reevaluate_at: reevaluateAt,
    outage: { attempts: 3, elapsed_ms: 90000, last_failure: 'body_read_error', eligible_at: eligibleAt } } as const;
  const summary = { purpose: 'internal-summary', reason: 'outage', reevaluate_at: reevaluateAt,
    outage: { attempts: 2, elapsed_ms: 150250, last_failure: 'inactivity', eligible_at: reevaluateAt } } as const;
  let authoritativeWait: Detail['provider_wait'] = primary;
  let held: ReturnType<typeof gate> | null = null;
  let detailReads = 0;
  let oldClearSettled = false;
  let heldReads = 0;
  const freshBaseline = gate();
  const oldClear = gate();

  await page.addInitScript((value) => window.localStorage.setItem('saivage_api_token', value), token);
  await installOperatorWebSocketShim(page, { autoAcknowledge: false });
  const rest = await installOperatorRestRoutes(page, { terminalPosition: true });
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    if (request.method() !== 'GET' || new URL(request.url()).pathname !== analystPath) return route.fallback();
    ++detailReads;
    const pending = held;
    const provider_wait = authoritativeWait;
    if (pending) {
      held = null;
      ++heldReads;
      await pending.promise;
    }
    await json(route, parseOperatorResponse('agents.detail', 200, {
      provider_wait,
      session: {
        id: analyst, agent_name: 'analyst', session_scope: 'global', card_id: null,
        started_at: fixtureNow, status: 'active', activity: 'busy',
        compaction: provider_wait?.purpose === 'internal-summary'
          ? { strategy: 'preventive', started_at: fixtureNow, folds_done: 2, fold_in_flight: true }
          : null,
      },
    }));
    if (pending === oldClear) oldClearSettled = true;
  });
  const hint = () => page.evaluate((session_id) => window.__saivageWsFixture?.emit({
    t: 'invalidate', resource: 'agent-membership', scope: 'global-session', session_id,
  }), analyst);

  try {
    await page.goto(`/agents/${encodeURIComponent(analyst)}`);
    const wait = page.getByTestId('provider-wait');
    const progress = page.getByTestId('compaction-progress');
    const first = await subscription(page, 'agents');
    expect(detailReads).toBe(1); // Existing exact-route scope read is not selected status.
    await expect(wait).toHaveCount(0);
    await acknowledge(page, await subscription(page, 'conversation', analyst));
    await expect.poll(() => rest.counts.get(`GET ${analystPath}/conversation`)).toBe(1);
    await expect(wait).toHaveCount(0);

    await acknowledge(page, first);
    await expect(wait).toContainText('Waiting for provider');
    await expect(wait).toContainText(`Source session ${analyst} · Global session`);
    await expect(wait).toContainText('Ordinary request · Provider rate limit');
    await expect(wait.locator('time').first()).toHaveAttribute('datetime', reevaluateAt);
    await expect(wait.locator('time').last()).toHaveAttribute('datetime', eligibleAt);
    await expect(wait).toContainText(`Outage eligibility check: ${eligibleAt}`);
    await expect(wait).toContainText('Latest failure: Response read failed');
    await expect(wait).toContainText(`Scheduled reevaluation: ${reevaluateAt}`);
    expect(detailReads).toBe(2);

    authoritativeWait = summary;
    await hint();
    await expect(wait).toContainText('Compacting history · Provider outage');
    await expect(wait).toContainText('Latest failure: Request inactivity');
    await expect(wait).toContainText('Consecutive failed attempts: 2');
    await expect(wait).toContainText('Elapsed at observation: 150.25 s');
    await expect(progress).toContainText('2 summary calls completed');
    await expect(progress).toContainText('Logical summary call waiting for provider');
    await expect(progress).not.toContainText('Summary call in flight');
    expect(detailReads).toBe(3);
    expect(rest.counts.get(`GET ${analystPath}/conversation`)).toBe(1);
    expect(rest.counts.get('GET /api/agents') ?? 0).toBe(0);

    await page.evaluate(() => window.__saivageWsFixture?.closeAll());
    await expect(wait).toContainText('Last-known provider wait');
    await expect(progress).toContainText('Last-known progress');
    const replacement = await subscription(page, 'agents', undefined, first.lease);
    await expect(page.getByTestId('strip-socket')).toHaveText(/Live|Connected/i);
    await acknowledge(page, first);
    await expect(wait).toContainText('Last-known provider wait');
    expect(detailReads).toBe(3);

    authoritativeWait = null;
    held = freshBaseline;
    await acknowledge(page, replacement);
    await expect.poll(() => heldReads).toBe(1);
    await expect(wait).toContainText('Last-known provider wait');
    await expect(wait).toContainText('Compacting history · Provider outage');
    await expect(wait).toContainText('Elapsed at observation: 150.25 s');
    freshBaseline.release();
    await expect(wait).toHaveCount(0);
    await expect(progress).toHaveCount(0);
    expect(detailReads).toBe(4);
    expect(rest.counts.get(`GET ${analystPath}/conversation`)).toBe(1);

    authoritativeWait = primary;
    await hint();
    await expect(wait).toContainText('Waiting for provider');
    authoritativeWait = null;
    held = oldClear;
    await hint();
    await expect.poll(() => heldReads).toBe(2);
    await page.evaluate((path) => {
      window.history.pushState({}, '', path);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }, `/agents/${encodeURIComponent(switched)}`);
    await expect(page.getByTestId('card-flow-position')).toContainText('At a configured terminal; this is not lifecycle acceptance.');
    await acknowledge(page, await subscription(page, 'card-agent-sessions', smokeCardId));
    await expect(page.locator(`[title="${switched}"] [data-liveness="inactive-idle"]`)).toBeVisible();
    // The wire lease may survive the Vue switch; a fresh per-consumer baseline must still run.
    const currentAgents = await subscription(page, 'agents');
    await acknowledge(page, currentAgents);
    await expect.poll(() => rest.counts.get(`GET ${switchedPath}`)).toBe(2);
    await expect(page.locator('.conv-header')).toContainText('reviewer');
    await expect(wait).toHaveCount(0);
    oldClear.release();
    await expect.poll(() => oldClearSettled).toBe(true);
    await expect(page.locator('.conv-header')).toContainText('reviewer');
    await expect(wait).toHaveCount(0);
    expect(detailReads).toBe(6);
    expect(rest.counts.get('GET /api/agents') ?? 0).toBe(0);
    expect(rest.unknown).toEqual([]);
  } finally {
    freshBaseline.release();
    oldClear.release();
  }
});

test('Participants reads and clears selected wait while unrelated inventory and transcript are held', async ({ page }) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.addInitScript((value) => window.localStorage.setItem('saivage_api_token', value), token);
  await installOperatorWebSocketShim(page, { autoAcknowledge: false });
  const rest = await installOperatorRestRoutes(page);

  const compacting = {
    strategy: 'preventive' as const,
    started_at: fixtureNow,
    folds_done: 2,
    fold_in_flight: true,
  };
  // Participants initially opens the first sorted session. Keep that baseline
  // separate from the explicit selection of A during B's held refresh.
  const defaultSession: Detail['session'] = {
    id: 'agent:auditor:project',
    agent_name: 'auditor',
    session_scope: 'card',
    card_id: 'project',
    started_at: fixtureNow,
    status: 'inactive',
    activity: 'idle',
    compaction: null,
  };
  const defaultPath = `/api/agents/${encodeURIComponent(defaultSession.id)}`;
  const sessionA: Detail['session'] = {
    id: progressSessionA,
    agent_name: 'executor',
    session_scope: 'card',
    card_id: progressCardA,
    started_at: fixtureNow,
    status: 'active',
    activity: 'busy',
    compaction: compacting as typeof compacting | null,
  };
  const sessionB = {
    ...sessionA,
    id: progressSessionB,
    card_id: progressCardB,
    compaction: null,
  };
  const updatedPartitionMember = { ...sessionB, agent_name: 'reviewer', id: `agent:reviewer:${progressCardB}` };
  const observed = {
    inventory: 0,
    inventoryCompleted: 0,
    cardB: 0,
    cardBCompleted: 0,
    defaultDetail: 0,
    detailA: 0,
    detailB: 0,
    transcript: 0,
  };
  const heldCardB = gate();
  const heldTranscript = gate();
  let authoritativeCompaction: typeof compacting | null = compacting;
  let authoritativeWait: Detail['provider_wait'] = {
    purpose: 'internal-summary', reason: 'overload', reevaluate_at: '2026-09-09T12:01:00.000Z',
    outage: { attempts: 1, elapsed_ms: 0, last_failure: 'server_overloaded', eligible_at: '2026-09-09T12:01:00.000Z' },
  };
  const conversationPath = `/api/agents/${encodeURIComponent(progressSessionA)}/conversation`;

  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    if (request.method() !== 'GET') return route.fallback();
    if (pathname === '/api/agents') {
      observed.inventory += 1;
      await json(route, parseOperatorResponse('agents.list', 200, {
        sessions: [defaultSession, { ...sessionA, compaction: authoritativeCompaction }, sessionB,
          ...(observed.inventory === 1 ? [] : [updatedPartitionMember])],
      }));
      observed.inventoryCompleted += 1;
      return;
    }
    if (pathname === `/api/cards/${progressCardB}/agent-sessions`) {
      observed.cardB += 1;
      await heldCardB.promise;
      await json(route, parseOperatorResponse('agents.cardSessions', 200, { card_id: progressCardB, sessions: [sessionB] }));
      observed.cardBCompleted += 1;
      return;
    }
    if (pathname === defaultPath) {
      observed.defaultDetail += 1;
      return json(route, parseOperatorResponse('agents.detail', 200, { session: defaultSession, provider_wait: null }));
    }
    if (pathname === `/api/agents/${encodeURIComponent(progressSessionA)}`) {
      observed.detailA += 1;
      return json(route, parseOperatorResponse('agents.detail', 200, {
        session: { ...sessionA, compaction: authoritativeCompaction }, provider_wait: authoritativeWait,
      }));
    }
    if (pathname === `/api/agents/${encodeURIComponent(progressSessionB)}`) {
      observed.detailB += 1;
      return json(route, parseOperatorResponse('agents.detail', 200, { session: sessionB, provider_wait: null }));
    }
    if (pathname === conversationPath) {
      observed.transcript += 1;
      await heldTranscript.promise;
    }
    return route.fallback();
  });

  const emitCard = (card_id: string) => page.evaluate((id) => window.__saivageWsFixture?.emit({
    t: 'invalidate', resource: 'agent-membership', scope: 'card', card_id: id,
  }), card_id);

  try {
    await page.goto('/system?section=participants');
    const agents = await subscription(page, 'agents');
    expect(observed.inventory).toBe(0);
    await acknowledge(page, agents);
    await expect.poll(() => observed.inventoryCompleted).toBe(1);
    await expect.poll(() => observed.defaultDetail).toBe(1);
    await acknowledge(page, await subscription(page, 'conversation', defaultSession.id));
    const defaultReader = page.locator(`.agent-debug-detail[data-session-id="${defaultSession.id}"]`);
    await expect(defaultReader.locator('.agent-debug-conversation').getByText('Synthetic agent transcript.', { exact: true })).toBeVisible();
    expect(observed.detailA).toBe(0);
    expect(observed.detailB).toBe(0);
    await emitCard(progressCardB);
    await expect.poll(() => observed.cardB).toBe(1);
    expect(observed.cardBCompleted).toBe(0);
    expect(observed.detailA).toBe(0);
    expect(observed.detailB).toBe(0);

    await page.locator('.agent-debug-session').filter({ hasText: progressSessionA }).click();
    await acknowledge(page, await subscription(page, 'conversation', progressSessionA));
    const banner = page.getByTestId('compaction-progress');
    const waitBanner = page.getByTestId('provider-wait');
    await expect.poll(() => observed.detailA).toBe(1);
    await expect.poll(() => observed.transcript).toBe(1);
    await expect(waitBanner).toContainText('Waiting for provider');
    await expect(waitBanner).toContainText(progressSessionA);
    await expect(waitBanner).toContainText('Compacting history · Provider overloaded');
    await expect(waitBanner).toContainText('Elapsed at observation: 0 s');
    await expect(banner).toContainText('Compacting history — 2 summary calls completed');
    await expect(banner).toContainText('Logical summary call waiting for provider');
    await expect(banner).not.toContainText('Summary call in flight');
    await expect(banner).toContainText('Elapsed');

    authoritativeWait = null;
    authoritativeCompaction = null;
    await emitCard(progressCardA);
    await expect.poll(() => observed.detailA).toBe(2);
    await expect(waitBanner).toHaveCount(0);
    await expect(banner).toHaveCount(0);
    expect(rest.counts.get(`GET ${conversationPath}`) ?? 0).toBe(0);
    expect(observed.cardBCompleted).toBe(0);
    expect(observed.inventory).toBe(1);
    const newMember = page.locator('.agent-debug-session').filter({ hasText: updatedPartitionMember.id });
    await expect(newMember).toHaveCount(0);
    await emitCard(progressCardB);

    heldCardB.release();
    await expect.poll(() => ({ started: observed.inventory, completed: observed.inventoryCompleted })).toEqual({
      started: 2,
      completed: 2,
    });
    await expect(newMember).toBeVisible();
    expect(observed.cardB).toBe(1);
    expect(observed.cardBCompleted).toBe(1);
    expect(observed.defaultDetail).toBe(1);
    expect(observed.detailB).toBe(0);
    expect(observed.detailA).toBe(2);
    expect(observed.transcript).toBe(1);
    heldTranscript.release();
    await expect(page.locator('.agent-debug-conversation').getByText('Synthetic agent transcript.', { exact: true })).toBeVisible();
    expect(rest.counts.get(`GET ${conversationPath}`)).toBe(1);
    expect(rest.counts.get(`GET ${defaultPath}/conversation`)).toBe(1);
    expect(rest.unknown).toEqual([]);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  } finally {
    heldCardB.release();
    heldTranscript.release();
  }
});
