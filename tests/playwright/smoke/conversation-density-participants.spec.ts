import { expect, test, type Locator, type Page } from '@playwright/test';
import { projectCanonicalConversationRow } from '../../../src/application/read-models/canonical-conversation-outbound.js';
import { parseOperatorResponse } from '../../../src/contracts/operator-api.js';
import { STRUCTURAL_ROW_POLICY } from '../../../src/schemas/context-policy.js';
import { installOperatorRestRoutes, smokeCardId } from './fixtures/operator-rest-fixtures.js';
import { assertPreviewRequestFailures, observePreviewRequestFailures, seedTokenBeforeNavigation } from './fixtures/operator-preview-sync.js';
import { expectStableReading, installScrollTranscript, paintedPosition } from './fixtures/conversation-scroll.js';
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

test('selected Participants transcript keeps its narrow reading width and native scrolling across arrivals', async ({ page, baseURL }) => {
  const failures = observePreviewRequestFailures(page, baseURL!);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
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
  expect((await paintedPosition(pane, 'Participants narrow baseline')).gap).toBeLessThanOrEqual(1);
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
  expect(scrollDistance).toBeLessThan(0);
  await page.mouse.wheel(0, scrollDistance);
  await expect.poll(() => pane.evaluate(el => el.scrollTop)).toBeLessThan(startingOffset);
  await expect(earlier).toHaveText('Participant turn 24.');
  await expect.poll(() => readable(earlier)).toBe(true);
  expect(await surroundingScroll()).toEqual(surroundingBefore);
  const reading = await paintedPosition(pane, 'Participants before narrow append', 'participant-24');

  arrived = true;
  await page.evaluate(({ id, segment_id, visible_message_id }) => window.__saivageWsFixture!.emit({
    t: 'invalidate', resource: 'conversation', id, segment_id, segment_version: 1, visible_message_id,
  }), { id: session, segment_id: segment, visible_message_id: arrival.id });
  const latest = pane.locator(`[data-entry-id="${arrival.id}"] .msg-body`);
  await expect(latest).toHaveText(arrival.content);
  expect(incrementalReads).toEqual([baseline.at(-1)!.id]);
  expectStableReading(reading, await paintedPosition(pane, 'Participants after narrow append', reading.anchor));
  await expect.poll(() => readable(earlier)).toBe(true);
  const remaining = await pane.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop);
  await page.mouse.wheel(0, remaining);
  await expect.poll(() => pane.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThanOrEqual(1);
  await paintedPosition(pane, 'Participants narrow return', arrival.id);
  await expect.poll(() => readable(latest)).toBe(true);
  expect(await surroundingScroll()).toEqual(surroundingBefore);
  expect(rest.unknown).toEqual([]);
  assertPreviewRequestFailures(failures);
  expect(errors).toEqual([]);
});

test('System selected Conversation follows from the actual bottom', async ({ page, baseURL }) => {
  const failures = observePreviewRequestFailures(page, baseURL!);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 1600 });
  await seedTokenBeforeNavigation(page, 'synthetic-participants-scroll-token');
  await installOperatorWebSocketShim(page, { autoAcknowledge: false });
  const rest = await installOperatorRestRoutes(page);
  const exercise = await installScrollTranscript(page, session);
  await page.goto('/system?section=participants');
  await acknowledge(page, 'agents');
  await page.locator('.agent-debug-session').filter({ hasText: session }).click();
  await acknowledge(page, 'conversation', session);
  const detail = page.locator(`.agent-debug-detail[data-session-id="${session}"][data-detail-kind="conversation"]`);
  await exercise(detail, detail.locator('.agent-debug-conversation'));
  expect(rest.unknown).toEqual([]);
  assertPreviewRequestFailures(failures);
  expect(errors).toEqual([]);
});

test('Participants reads prepared evidence inline on its own narrow scrollport', async ({ page }) => {
  await page.setViewportSize({ width: 620, height: 1200 });
  await seedTokenBeforeNavigation(page, 'synthetic-participants-activation-token');
  await installOperatorWebSocketShim(page, { autoAcknowledge: false });
  const rest = await installOperatorRestRoutes(page);
  const inputId = '33333333-3333-4333-8333-333333333333';
  const markerId = 'participant-prepared-entry';
  const timestamp = '2026-05-19T13:00:00.000Z';
  const lastLine = 'Last prepared role line §';
  const roleText = `${Array.from({ length: 28 }, (_, i) =>
    `Instruction ${i + 1}: read the whole recorded line, even when it needs to wrap in this narrow pane.`).join('\n')}\n${lastLine}`;
  const entry = projectCanonicalConversationRow({
    id: markerId, session_id: session, role: 'system', kind: 'activity', timestamp,
    context_policy: STRUCTURAL_ROW_POLICY.activation_boundary,
    round_id: `r-pre-${inputId.replaceAll('-', '')}`, message_index: 0, block_index: 0,
    content: JSON.stringify({
      event: 'activation_open', agent_name: 'executor', card_id: smokeCardId, input_id: inputId, timestamp,
      instructions: {
        kind: 'prepared', role_text: roleText, activation_id: inputId,
        caller: { kind: 'parent', cardId: 'project', sessionId: 'agent:planner:project',
          sourceInputId: '44444444-4444-4444-8444-444444444444', toolCallId: 'participants-parent', toolName: 'activate_card' },
        card: { cardId: smokeCardId, cardType: 'code', title: 'Recorded Participants card' },
        node: { node_id: 'execute', text: 'Recorded Participants node instructions.' },
        parent_direction: { text: 'Recorded Participants parent direction.' },
      },
    }),
  }, () => { throw new Error('The Participants preparation fixture has no tool invocations.'); });
  const fixture = parseOperatorResponse('agents.conversation', 200, {
    session_id: session, segment_id: segment, segment_version: 1, segment_context: null, entries: [entry],
    cursor: { segment_id: segment, segment_version: 1, message_id: entry.id },
  });
  await page.route(url => decodeURIComponent(url.pathname) === `/api/agents/${session}/conversation`, route =>
    route.fulfill({ json: fixture }));
  await page.goto('/system?section=participants');
  await acknowledge(page, 'agents');
  await page.locator('.agent-debug-session').filter({ hasText: session }).click();
  await acknowledge(page, 'conversation', session);
  const pane = page.locator(`.agent-debug-detail[data-session-id="${session}"][data-detail-kind="conversation"] .agent-debug-conversation`);
  const marker = pane.locator(`.activation-marker[data-entry-id="${markerId}"]`);
  const summaries = marker.locator('.activation-evidence > details > summary');
  await expect(pane).toBeVisible();
  await expect(marker).toContainText('not proof of model delivery or interpretation.', { useInnerText: true });
  await expect(summaries).toHaveText([
    'Role instructions', 'Node execute instructions', 'Parent activation direction', 'Caller and card orientation', 'Recorded activation details',
  ]);
  await expect(marker.locator('details[open]')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  expect(await pane.evaluate(el => el.clientWidth > 0 && el.clientWidth < 400)).toBe(true);

  const closedLabels = await summaries.evaluateAll(labels => {
    const owner = labels[0]!.closest<HTMLElement>('.agent-debug-conversation')!;
    const pane = owner.getBoundingClientRect();
    const system = owner.closest('.system-content')!.getBoundingClientRect();
    const left = Math.max(0, pane.left + owner.clientLeft);
    const right = Math.min(innerWidth, pane.left + owner.clientLeft + owner.clientWidth);
    const top = Math.max(0, pane.top + owner.clientTop, system.top);
    const bottom = Math.min(innerHeight, pane.top + owner.clientTop + owner.clientHeight, system.bottom);
    const bounds = labels.map(label => label.getBoundingClientRect());
    const fitted = labels.every((label, index) => {
      const range = document.createRange();
      range.selectNodeContents(label);
      const fragments = Array.from(range.getClientRects());
      const box = bounds[index]!;
      return fragments.length > 0 && fragments.every(rect => rect.width > 0
        && rect.left >= Math.max(left, box.left) - 1 && rect.right <= Math.min(right, box.right) + 1
        && rect.top >= Math.max(top, box.top) - 1 && rect.bottom <= Math.min(bottom, box.bottom) + 1
        && label.contains(document.elementFromPoint((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2)));
    });
    const ordered = bounds.slice(1).every((box, index) =>
      box.top >= bounds[index]!.bottom - 1 || (box.top >= bounds[index]!.top - 1 && box.left >= bounds[index]!.right - 1));
    const wrapped = bounds.some((box, index) => index > 0 && box.top >= bounds[index - 1]!.bottom - 1);
    return { fitted, ordered, wrapped };
  });
  expect(closedLabels).toEqual({ fitted: true, ordered: true, wrapped: true });

  const surroundingScroll = () => pane.evaluate(el => {
    const offsets = [scrollX, scrollY];
    for (let parent = el.parentElement; parent; parent = parent.parentElement) offsets.push(parent.scrollTop, parent.scrollLeft);
    return offsets;
  });
  const surroundingBefore = await surroundingScroll();
  const position = () => summaries.first().evaluate(async label => {
    await document.fonts.ready;
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const owner = label.closest<HTMLElement>('.agent-debug-conversation')!;
    const pane = owner.getBoundingClientRect();
    const system = owner.closest('.system-content')!.getBoundingClientRect();
    const left = Math.max(0, pane.left + owner.clientLeft, system.left);
    const right = Math.min(innerWidth, pane.left + owner.clientLeft + owner.clientWidth, system.right);
    const top = Math.max(0, pane.top + owner.clientTop, system.top);
    const bottom = Math.min(innerHeight, pane.top + owner.clientTop + owner.clientHeight, system.bottom);
    const summary = label.getBoundingClientRect();
    const x = (summary.left + summary.right) / 2;
    const y = (summary.top + summary.bottom) / 2;
    return {
      scrollTop: owner.scrollTop, clientHeight: owner.clientHeight, scrollHeight: owner.scrollHeight,
      gap: owner.scrollHeight - owner.clientHeight - owner.scrollTop,
      clip: { left, right, top, bottom }, focused: document.activeElement === label,
      summaryOffset: summary.top - top, x, y, hit: label.contains(document.elementFromPoint(x, y)),
      summaryVisible: summary.top >= top - 1 && summary.bottom <= bottom + 1
        && summary.left >= left - 1 && summary.right <= right + 1,
      nextTop: label.closest('.activation-evidence')!.querySelectorAll('details > summary')[1]!.getBoundingClientRect().top,
    };
  });
  await marker.focus();
  await page.keyboard.press('Tab');
  await expect(summaries.first()).toBeFocused();
  expect(await summaries.first().evaluate(el => el.matches(':focus-visible'))).toBe(true);
  const closed = await position();
  console.log('Prepared closed', { ...closed, outer: await surroundingScroll() });
  expect(closed).toMatchObject({ focused: true, summaryVisible: true, hit: true });
  expect(closed.scrollHeight).toBe(closed.clientHeight);
  expect(Math.abs(closed.gap)).toBeLessThanOrEqual(1);

  await page.keyboard.press('Enter');
  await expect(summaries.first()).toBeFocused();
  const role = marker.locator('details[open]');
  await expect(role).toHaveCount(1);
  const code = role.locator('pre code');
  expect(await code.textContent()).toBe(roleText);
  const textGeometry = (clip: Awaited<ReturnType<typeof position>>['clip']) => code.evaluate((el, { lastLine, clip }) => {
    const owner = el.closest<HTMLElement>('.agent-debug-conversation')!;
    const marker = el.closest('.activation-marker')!;
    const group = marker.querySelector('.activation-evidence')!.getBoundingClientRect();
    const opened = el.closest('details')!.getBoundingClientRect();
    const next = marker.querySelectorAll('details > summary')[1]!.getBoundingClientRect();
    const { top, bottom, left, right } = clip;
    const full = el.textContent!;
    if (!full.endsWith(lastLine)) throw new Error('Missing final prepared role line');
    const start = full.length - lastLine.length;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let leading: Text | undefined;
    let offset = 0;
    let first: Text | undefined;
    let localStart = 0;
    let end: Text | undefined;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!(node instanceof Text) || !node.length) continue;
      leading ??= node;
      const nextOffset = offset + node.length;
      if (offset <= start && start < nextOffset) {
        first = node;
        localStart = start - offset;
      }
      end = node;
      offset = nextOffset;
    }
    if (!leading || !first || !end) throw new Error('Missing prepared role line endpoints');
    const range = document.createRange();
    range.setStart(leading, 0);
    range.setEnd(leading, 1);
    const startRect = range.getBoundingClientRect();
    range.setStart(first, localStart);
    range.setEnd(end, end.length);
    if (range.toString() !== lastLine) throw new Error('Wrong prepared role line selection');
    const last = range.getBoundingClientRect();
    if (!last.width || !last.height) throw new Error('Missing prepared role line area');
    const fits = (rect: DOMRect) => rect.width > 0 && rect.top >= top - 1 && rect.bottom <= bottom + 1
      && rect.left >= left - 1 && rect.right <= right + 1;
    return {
      firstTop: startRect.top, firstBottom: startRect.bottom, firstVisible: fits(startRect),
      lastTop: last.top, lastBottom: last.bottom, lastVisible: fits(last), nextVisible: fits(next),
      distanceToLast: last.bottom - (top + bottom) / 2,
      distanceToNext: next.bottom - (top + bottom) / 2,
      inline: last.bottom <= next.top + 1 && Math.abs(opened.left - group.left) <= 1 && Math.abs(opened.right - group.right) <= 1,
      noHorizontalScroll: owner.scrollWidth <= owner.clientWidth + 1 && owner.scrollLeft === 0,
      noNestedScroll: Array.from(marker.querySelectorAll<HTMLElement>('*')).every(child => {
        const style = getComputedStyle(child);
        return (!['scroll', 'auto'].includes(style.overflowX) || child.scrollWidth <= child.clientWidth + 1)
          && (!['scroll', 'auto'].includes(style.overflowY) || child.scrollHeight <= child.clientHeight + 1);
      }),
    };
  }, { lastLine, clip });
  const geometry = async (phase: string) => {
    const reading = await position();
    const sample = { ...reading, ...await textGeometry(reading.clip), outer: await surroundingScroll() };
    console.log(phase, sample);
    return sample;
  };

  const initial = await geometry('Prepared open');
  expect(initial).toMatchObject({ focused: true, summaryVisible: true, hit: true, firstVisible: true,
    lastVisible: false, inline: true, noHorizontalScroll: true, noNestedScroll: true });
  expect(Math.abs(initial.scrollTop - closed.scrollTop)).toBeLessThanOrEqual(1);
  expect(initial.gap).toBeGreaterThan(1);
  expect(initial.lastTop).toBeGreaterThan(initial.clip.bottom);
  expect(initial.distanceToLast).toBeGreaterThan(0);
  expect(initial.outer).toEqual(surroundingBefore);
  await page.mouse.move(initial.x, initial.y);
  const beforeWheel = await geometry('Prepared before wheel');
  expect(beforeWheel.scrollTop).toBe(initial.scrollTop);
  expect(beforeWheel.outer).toEqual(surroundingBefore);
  await page.mouse.wheel(0, initial.distanceToLast);
  await expect.poll(async () => (await geometry('Prepared wheel')).lastVisible).toBe(true);
  const afterLast = await geometry('Prepared last line');
  expect(afterLast.scrollTop).toBeGreaterThan(beforeWheel.scrollTop);
  expect(afterLast.outer).toEqual(surroundingBefore);
  if (!afterLast.nextVisible) await page.mouse.wheel(0, afterLast.distanceToNext);
  await expect.poll(async () => (await geometry('Prepared next summary')).nextVisible).toBe(true);
  expect(await geometry('Prepared final')).toMatchObject({ inline: true, noHorizontalScroll: true, noNestedScroll: true });
  expect(await surroundingScroll()).toEqual(surroundingBefore);
  expect(rest.unknown).toEqual([]);
});
