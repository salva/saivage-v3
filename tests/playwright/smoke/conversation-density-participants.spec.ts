import { expect, test, type Locator, type Page } from '@playwright/test';
import { parseOperatorResponse } from '../../../src/contracts/operator-api.js';
import { installOperatorRestRoutes, smokeCardId } from './fixtures/operator-rest-fixtures.js';
import { seedTokenBeforeNavigation } from './fixtures/operator-preview-sync.js';
import { installOperatorWebSocketShim } from './fixtures/operator-websocket-shim.js';

const session = `agent:executor:${smokeCardId}`;
const segment = '11111111-1111-4111-8111-111111111111';
const mixedProse = `${'Participants should read full-width prose rather than a squeezed column. '.repeat(5)}[Open the fixture card](/cards/${smokeCardId}). End of the paragraph.`;

async function acknowledge(page: Page, resource: string, id?: string) {
  const lookup = () => page.evaluate(({ resource, id }) =>
    (window.__saivageWsFixture?.outbound ?? []).map(value => JSON.parse(value))
      .find(frame => frame.t === 'subscribe' && frame.resource === resource && frame.id === id) ?? null, { resource, id });
  await expect.poll(lookup).toMatchObject({ resource, lease: expect.any(String) });
  await page.evaluate(frame => window.__saivageWsFixture!.emit({ ...frame, t: 'subscribed' }), await lookup());
}

async function readable(body: Locator) {
  return body.evaluate(el => {
    const pane = el.closest<HTMLElement>('.agent-debug-conversation')!;
    const clip = pane.getBoundingClientRect();
    const system = pane.closest('.system-content')!.getBoundingClientRect();
    const left = Math.max(0, clip.left + pane.clientLeft);
    const top = Math.max(0, system.top, clip.top + pane.clientTop);
    const right = Math.min(innerWidth, clip.left + pane.clientLeft + pane.clientWidth);
    const bottom = Math.min(innerHeight, system.bottom, clip.top + pane.clientTop + pane.clientHeight);
    const range = document.createRange();
    range.selectNodeContents(el.querySelector('p')!);
    const fragments = [...range.getClientRects()];
    return fragments.length > 0 && fragments.every(rect => rect.width > 0 && rect.left >= left - 1
      && rect.right <= right + 1 && rect.top >= top - 1 && rect.bottom <= bottom + 1);
  });
}

test('selected Participants transcript keeps its narrow reading width and native scrolling across arrivals', async ({ page }) => {
  await page.setViewportSize({ width: 620, height: 1200 });
  await seedTokenBeforeNavigation(page, 'synthetic-participants-density-token');
  await installOperatorWebSocketShim(page, { autoAcknowledge: false });
  const rest = await installOperatorRestRoutes(page);
  const entries = Array.from({ length: 64 }, (_, number) => {
    const role = number <= 2 ? (number === 0 ? 'user' : 'assistant') : (number % 2 ? 'user' : 'assistant');
    return {
      id: `participant-${number}`, session_id: session, role, kind: 'text',
      content: number === 1 || number === 2 ? mixedProse : `Participant turn ${number}.`,
      context_policy: { kind: 'content', compactable: true },
      round_id: `r-${role}-${(number + 1).toString(16).padStart(32, '0')}`,
      message_index: 0, block_index: 0, timestamp: '2026-05-19T12:00:00.000Z',
    };
  });
  let arrived = false;
  const arrival = entries.at(-1)!;
  const baseline = entries.slice(0, -1);
  const incrementalReads: string[] = [];
  await page.route(url => decodeURIComponent(url.pathname) === `/api/agents/${session}/conversation`, route => {
    const since = new URL(route.request().url()).searchParams.get('since');
    if (since !== null) incrementalReads.push(since);
    const current = arrived ? entries : baseline;
    return route.fulfill({ json: parseOperatorResponse('agents.conversation', 200, {
      session_id: session, segment_id: segment, segment_version: 1, segment_context: null,
      entries: current.slice(current.findIndex(entry => entry.id === since) + 1),
      cursor: { segment_id: segment, segment_version: 1, message_id: current.at(-1)!.id },
    }) });
  });

  await page.goto('/system?section=participants');
  await acknowledge(page, 'agents');
  await page.locator('.agent-debug-session').filter({ hasText: session }).click();
  await acknowledge(page, 'conversation', session);
  const detail = page.locator(`.agent-debug-detail[data-session-id="${session}"][data-detail-kind="conversation"]`);
  const pane = detail.locator('.agent-debug-conversation');
  await expect(pane).toBeVisible();
  const row = (number: number) => pane.locator(`[data-entry-id="participant-${number}"]`);
  await expect(pane.locator('article[data-entry-id]')).toHaveCount(baseline.length);
  for (const [number, author] of [[0, 'user'], [1, 'assistant'], [3, 'user'], [4, 'assistant']] as const) {
    await expect(row(number).locator('.round-head')).toHaveText(author);
    await expect(row(number)).toHaveClass(new RegExp(`\\brole-${author}\\b`));
  }
  await expect(row(2).locator('.round-head')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await expect.poll(() => pane.evaluate(el => {
    const label = el.querySelector('[data-entry-id="participant-1"] .round-head')!.getBoundingClientRect();
    const body = el.querySelector('[data-entry-id="participant-1"] .msg-body')!.getBoundingClientRect();
    const continuation = el.querySelector('[data-entry-id="participant-2"] .msg-body')!.getBoundingClientRect();
    return {
      narrowOverflowingPane: el.clientWidth > 0 && el.clientWidth < 400 && el.scrollHeight > el.clientHeight + 64
        && el.scrollWidth <= el.clientWidth + 1 && getComputedStyle(el).overflowY === 'auto',
      stackedFullWidth: label.height > 0 && body.top >= label.bottom - 1
        && Math.abs(body.left - continuation.left) <= 1 && Math.abs(body.right - continuation.right) <= 1,
    };
  })).toEqual({ narrowOverflowingPane: true, stackedFullWidth: true });

  await pane.hover();
  const surroundingScroll = () => pane.evaluate(el => {
    const offsets = [scrollX, scrollY];
    for (let parent = el.parentElement; parent; parent = parent.parentElement) offsets.push(parent.scrollTop);
    return offsets;
  });
  const surroundingBefore = await surroundingScroll();
  const earlier = row(24).locator('.msg-body');
  const startingOffset = await pane.evaluate(el => el.scrollTop);
  const scrollDistance = await earlier.evaluate(el =>
    el.getBoundingClientRect().top - el.closest('.agent-debug-conversation')!.getBoundingClientRect().top - 80);
  await page.mouse.wheel(0, scrollDistance);
  await expect.poll(() => pane.evaluate(el => el.scrollTop)).toBeGreaterThan(startingOffset);
  await expect(earlier).toHaveText('Participant turn 24.');
  await expect.poll(() => readable(earlier)).toBe(true);
  expect(await surroundingScroll()).toEqual(surroundingBefore);

  arrived = true;
  await page.evaluate(({ id, segment_id, visible_message_id }) => window.__saivageWsFixture!.emit({
    t: 'invalidate', resource: 'conversation', id, segment_id, segment_version: 1, visible_message_id,
  }), { id: session, segment_id: segment, visible_message_id: arrival.id });
  const latest = pane.locator(`[data-entry-id="${arrival.id}"] .msg-body`);
  await expect(latest).toHaveText(arrival.content);
  expect(incrementalReads).toEqual([baseline.at(-1)!.id]);
  await expect.poll(() => readable(earlier)).toBe(true);
  const remaining = await pane.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop);
  await page.mouse.wheel(0, remaining);
  await expect.poll(() => readable(latest)).toBe(true);
  expect(await surroundingScroll()).toEqual(surroundingBefore);
  expect(rest.unknown).toEqual([]);
});
