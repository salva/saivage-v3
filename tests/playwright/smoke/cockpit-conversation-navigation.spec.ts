import { expect, test, type Locator, type Page, type Route, type TestInfo } from '@playwright/test';
import { operatorApiContracts, parseOperatorResponse, type OperatorApiQuery } from '../../../src/contracts/operator-api.js';
import { installOperatorRestRoutes, smokeCardId, retainedInstructionContext, publicToolPolicies } from './fixtures/operator-rest-fixtures.js';
import { installOperatorWebSocketShim } from './fixtures/operator-websocket-shim.js';
import { installScrollTranscript } from './fixtures/conversation-scroll.js';
import { seedTokenBeforeNavigation } from './fixtures/operator-preview-sync.js';
import { MODEL_RECOVERY_NOTICE_TEXT } from '../../../src/schemas/context-policy.js';
import type { ActivationInstructions } from '../../../src/schemas/activation-instructions.js';

const token = 'synthetic-cockpit-conversation-token';
const executor = `agent:executor:${smokeCardId}`;
const reviewer = `agent:reviewer:${smokeCardId}`;
const marker = '99999999-9999-4999-8999-999999999999';
const now = '2026-09-28T12:00:00.000Z';
const evidenceScope = 'This card’s retained sources. See Conversations and Executions for details.';

function inspectorReading(scroller: Locator, id: string) {
  return scroller.evaluate((el, id) => {
    const body = el.querySelector(`[data-entry-id="${id}"] .msg-body > p`)!;
    const range = document.createRange();
    range.selectNodeContents(body);
    const fragments = [...range.getClientRects()];
    const box = el.getBoundingClientRect();
    const left = box.left + el.clientLeft;
    const top = box.top + el.clientTop;
    const bottom = top + el.clientHeight;
    return {
      readable: fragments.length > 0 && fragments.every(rect => rect.width > 0
        && rect.left >= left - 1 && rect.right <= left + el.clientWidth + 1
        && rect.top >= top - 1 && rect.bottom <= bottom + 1),
      textBottom: Math.max(...fragments.map(rect => rect.bottom)) - bottom,
      offset: el.scrollTop,
      gap: el.scrollHeight - el.clientHeight - el.scrollTop,
    };
  }, id);
}

async function readerLayout(pane: Locator, name: string, label: string | null) {
  const layout = await pane.evaluate(async el => {
    await document.fonts.ready;
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const reader = el.closest<HTMLElement>('.focused-reader')!;
    const header = reader.querySelector<HTMLElement>('.conv-header')!;
    const title = header.querySelector('h2')!;
    const jump = header.querySelector('button');
    const chrome = header.getBoundingClientRect();
    const frame = reader.getBoundingClientRect();
    const bounds = el.getBoundingClientRect();
    const top = bounds.top + el.clientTop;
    const left = bounds.left + el.clientLeft;
    const right = left + el.clientWidth;
    const bottom = top + el.clientHeight;
    const hitX = Math.floor((left + Math.min(right, bounds.right)) / 2);
    const hitTop = Math.ceil(top) + 1;
    const hitBottom = Math.floor(Math.min(bottom, bounds.bottom)) - 1;
    const inside = (box: DOMRect, container: DOMRect) => box.width > 0 && box.height > 0
      && box.left >= container.left - 1 && box.right <= container.right + 1
      && box.top >= container.top - 1 && box.bottom <= container.bottom + 1;
    const separate = (a: DOMRect, b: DOMRect) => a.bottom <= b.top || a.top >= b.bottom || a.right <= b.left || a.left >= b.right;
    const readable = (item: HTMLElement) => {
      const box = item.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(item);
      const fragments = [...range.getClientRects()].filter(rect => rect.width > 0);
      return inside(box, chrome) && fragments.length > 0 && fragments.every(rect =>
        inside(rect, box) && item.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)));
    };
    const outer = [scrollX, scrollY];
    for (let parent = el.parentElement; parent; parent = parent.parentElement) outer.push(parent.scrollLeft, parent.scrollTop);
    return {
      edges: [left, top, right, bottom], outer,
      gap: el.scrollHeight - el.clientHeight - el.scrollTop, offset: el.scrollTop,
      visible: inside(chrome, frame) && inside(bounds, frame) && chrome.bottom <= top
        && inside(frame, new DOMRect(0, 0, innerWidth, innerHeight))
        && hitTop < hitBottom
        && [hitTop, Math.floor((hitTop + hitBottom) / 2), hitBottom].every(y => el.contains(document.elementFromPoint(hitX, y)))
        && [...document.querySelectorAll('.participant-rail, .mobile-pane-switch')].every(other =>
          separate(chrome, other.getBoundingClientRect()) && separate(bounds, other.getBoundingClientRect())),
      fits: [document.documentElement, reader, header, el].every(node => node.scrollWidth <= node.clientWidth + 1),
      readable: readable(title) && (!jump || (readable(jump) && separate(title.getBoundingClientRect(), jump.getBoundingClientRect()))),
      title: title.textContent, label: jump?.textContent?.trim() ?? null,
    };
  });
  expect(layout).toMatchObject({ title: name, label, visible: true, fits: true, readable: true });
  return layout;
}

async function openReader(page: Page, session: string, rows: number) {
  await page.goto(`/agents/${session}`);
  const switcher = page.getByRole('navigation', { name: 'Switch pane' });
  if (page.viewportSize()!.width <= 640) await switcher.getByRole('button', { name: 'Workspace', exact: true }).click();
  const pane = page.locator('.focused-reader .conv-rounds');
  await expect(page.locator('.focused-reader .conv-header h2')).toHaveText(session.split(':')[1]!);
  await expect(pane.locator('article[data-entry-id]')).toHaveCount(rows);
  await expect(pane).toBeVisible();
  await expect(page.locator('.participant-rail .rail-session.selected')).toContainText(session);
  // Establish the geometry baseline after the independently loaded reader and rail have painted.
  await pane.evaluate(async el => {
    await document.fonts.ready;
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    el.scrollTop = el.scrollHeight;
  });
  await expect.poll(() => pane.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThanOrEqual(1);
  return pane;
}

for (const [width, height, scale] of [[1440, 900, 1], [390, 844, 1], [640, 720, 2]] as const) {
  test.describe(`Cockpit Jump ${width}×${height} DPR${scale}`, () => {
    test.use({ viewport: { width, height }, deviceScaleFactor: scale });
    test('preserves the reading surface across the bottom boundary and keyboard return', async ({ page }) => {
      const rest = await setup(page);
      await installScrollTranscript(page, executor);
      const pane = await openReader(page, executor, 80);
      const baseline = await readerLayout(pane, 'executor', null);
      expect(baseline.offset).toBeGreaterThan(64);
      expect(baseline.gap).toBeLessThanOrEqual(1);
      const check = async (gap: number) => {
        const layout = await readerLayout(pane, 'executor', gap > 1 ? 'Jump to latest' : null);
        expect(layout.gap).toBe(gap);
        expect(layout.outer).toEqual(baseline.outer);
        layout.edges.forEach((edge, i) => expect(Math.abs(edge - baseline.edges[i]!)).toBeLessThanOrEqual(1));
      };
      await pane.focus();
      for (const gap of [1, 2, 0, 2]) {
        await pane.evaluate((el, gap) => { el.scrollTop = el.scrollHeight - el.clientHeight - gap; }, gap);
        await check(gap);
      }
      await expect(pane).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      const jump = page.locator('.conv-header .conv-jump-latest');
      await expect(jump).toBeFocused();
      expect(await jump.evaluate(el => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle === 'solid'
        && parseFloat(getComputedStyle(el).outlineWidth) >= 2)).toBe(true);
      await page.keyboard.press('Enter');
      await check(0);
      expect(rest.unknown).toEqual([]);
    });
  });
}

test('empty restart remains visible in Cockpit and System; source entries are exact, not current targets', async ({ page }) => {
  const rest = await setup(page);
  const { timeline, protected_prompts, required_model_facts } = retainedInstructionContext(executor);
  const restarted = { kind: 'restarted', source_version: 1, timeline, protected_prompts, required_model_facts };
  const original = protected_prompts[0]!.message;
  const versions = [
    { entry_id: timeline.source_segment_id, version: 1, published_at: now, genesis_kind: 'ordinary', source_version: null },
    { entry_id: marker, version: 2, published_at: now, genesis_kind: 'restarted', source_version: 1 },
  ];
  await page.route('**/api/agents/*/conversation**', route => {
    const url = new URL(route.request().url());
    if (decodeURIComponent(url.pathname.split('/')[3]!) !== executor) return route.fallback();
    if (url.pathname.endsWith('/versions')) return route.fulfill({ json: parseOperatorResponse('agents.conversationVersions.list', 200, {
      session_id: executor, versions, total: 2,
    }) });
    const exact = versions.find(item => url.pathname.endsWith(`/versions/${item.version}`));
    if (exact) return route.fulfill({ json: parseOperatorResponse('agents.conversationVersions.get', 200, {
      session_id: executor, version: exact.version, entry_id: exact.entry_id, published_at: now,
      segment_context: exact.version === 1 ? null : restarted, entries: exact.version === 1 ? [original] : [],
    }) });
    return route.fulfill({ json: parseOperatorResponse('agents.conversation', 200, {
      session_id: executor, segment_version: 2, segment_id: marker, segment_context: restarted, entries: [],
      cursor: { segment_version: 2, segment_id: marker, message_id: null },
    }) });
  });
  await page.goto(`/agents/${executor}?entry=${original.id}`);
  const pane = page.locator('.conversation-container');
  const boundary = pane.locator('[data-restart-version="2"]');
  await expect(pane).toContainText('not found in the current segment');
  await boundary.locator(':scope > summary').click();
  await expect(boundary).toContainText('Conversation restarted');
  await expect(boundary).toContainText('Retained instructions (1)');
  await expect(boundary).not.toContainText(/Accumulated summary|Retained entries|Compaction/);
  await pane.getByRole('button', { name: 'Load older messages' }).click();
  await expect(pane.locator(`[data-entry-id="${original.id}"]`)).toHaveCount(1);
  await expect(pane.locator('.targeted-conversation-entry')).toHaveCount(0);
  await boundary.getByRole('link', { name: 'Inspect source segment 1' }).click();
  await expect(pane).toContainText('Conversation · exact segment 1');
  await page.goto(`/agents/${executor}?segment=1&entry=${original.id}`);
  await expect(pane.locator('.targeted-conversation-entry')).toHaveAttribute('data-entry-id', original.id);
  await page.goto(`/agents/${executor}?segment=2`);
  await expect(pane.getByTestId('conversation-segment-context').locator(':scope > summary')).toHaveText('Conversation restarted · from segment 1');
  await page.goto('/system?section=participants');
  await page.locator('.agent-debug-session').filter({ hasText: executor }).click();
  await expect(page.locator('.agent-debug-conversation [data-restart-version="2"] > summary')).toHaveText('Conversation restarted');
  expect(rest.unknown).toEqual([]);
});

test('narrow Cockpit wraps a full agent identity above a counted Jump', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const rest = await setup(page);
  const name = 'a'.repeat(64);
  const id = `agent:${name}:${smokeCardId}`;
  const session = { id, agent_name: name, session_scope: 'card', card_id: smokeCardId, started_at: now,
    status: 'active', activity: 'busy', compaction: null };
  await page.route(url => decodeURIComponent(url.pathname) === `/api/agents/${id}`, route =>
    route.fulfill({ json: parseOperatorResponse('agents.detail', 200, { session, provider_wait: null }) }));
  await page.route(`**/api/cards/${smokeCardId}/agent-sessions`, route =>
    route.fulfill({ json: parseOperatorResponse('agents.cardSessions', 200, { card_id: smokeCardId, sessions: [session] }) }));
  const segment = '11111111-1111-4111-8111-111111111111';
  const rows = Array.from({ length: 42 }, (_, index) => ({
    session_id: id, id: `passage-${index}`, role: 'assistant', kind: 'text', content: `Passage ${index}.`,
    context_policy: { kind: 'content', compactable: true }, round_id: 'r-assistant-00000000000000000000000000000001',
    message_index: index, block_index: 0, timestamp: now,
  }));
  let count = 30;
  await page.route(url => decodeURIComponent(url.pathname) === `/api/agents/${id}/conversation`, route => {
    const since = new URL(route.request().url()).searchParams.get('since');
    return route.fulfill({ json: parseOperatorResponse('agents.conversation', 200, {
      session_id: id, segment_id: segment, segment_version: 1, segment_context: null,
      entries: rows.slice(rows.findIndex(row => row.id === since) + 1, count),
      cursor: { segment_id: segment, segment_version: 1, message_id: rows[count - 1]!.id },
    }) });
  });
  const pane = await openReader(page, id, count);
  const initial = await readerLayout(pane, name, null);
  expect(initial.offset).toBeGreaterThan(64);
  await pane.evaluate(el => { el.scrollTop -= 64; });
  expect((await readerLayout(pane, name, 'Jump to latest')).gap).toBeGreaterThan(1);
  count = rows.length;
  await page.evaluate(frame => window.__saivageWsFixture!.emit(frame), {
    t: 'invalidate', resource: 'conversation', id, segment_id: segment, segment_version: 1, visible_message_id: rows.at(-1)!.id,
  });
  await expect(pane.locator('article[data-entry-id]')).toHaveCount(count);
  const counted = await readerLayout(pane, name, 'Jump to latest · 12 new');
  expect(counted.gap).toBeGreaterThan(64);
  expect(counted.outer).toEqual(initial.outer);
  await pane.evaluate(el => { el.scrollTop += 32; });
  expect((await readerLayout(pane, name, 'Jump to latest · 12 new')).offset).toBe(counted.offset + 32);
  await page.locator('.conv-header button').click();
  expect((await readerLayout(pane, name, null)).gap).toBeLessThanOrEqual(1);
  expect((await inspectorReading(pane, rows.at(-1)!.id)).readable).toBe(true);
  expect(rest.unknown).toEqual([]);
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 1296, height: 899 }, { width: 900, height: 700 }, { width: 390, height: 844 }]) {
  test(`selected genesis and recorded context remain independent and stable ${viewport.width}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const rest = await setup(page);
    let mode = 0;
    let reads = 0;
    const context = retainedInstructionContext(executor);
    context.summary_text = `${'Actual historical summary. '.repeat(150)} token=ordinary-summary-canary final-summary-Z`;
    context.protected_prompts = Array.from({ length: 7 }, (_, index) => ({
      source: { segment_version: 1, row_index: index },
      message: { ...context.protected_prompts[0]!.message, id: `protected-${index}`, content: `Instruction ${index} token=ordinary-instruction-canary final-instruction-Z` },
    }));
    context.covered_through_message_id = 'old-only-row';
    const inheritedContext = { ...context,
      required_model_facts: { latestRecordObservations: [], latestRecovery: { sourceMessageId: '11111111-1111-4111-8111-111111111111:model-recovered', activationInputId: '11111111-1111-4111-8111-111111111111' }, latestContentPolicyRefusal: { markerId: '33333333-3333-4333-8333-333333333333', activationInputId: '22222222-2222-4222-8222-222222222222' } },
      continuation: { kind: 'inherited_open_round', activation: { marker_id: 'real-inherited-marker', input_id: '11111111-1111-4111-8111-111111111111' }, active_segment_kind: 'initial' },
    };
    const pair = callRows('context-call', 'r-assistant-33333333333343338333333333333333', 0);
    const text = (id: string, content: string, role = 'assistant') => ({ ...context.protected_prompts[0]!.message, id, role, content,
      context_policy: { kind: 'content', compactable: true } });
    const turn = (index: number) => {
      const role = index % 2 ? 'assistant' : 'user';
      return { ...text(`ongoing-${index}`, `Ongoing work ${index}.`, role), kind: 'text',
        round_id: `r-${role}-${(index + 100).toString(16).padStart(32, '0')}` };
    };
    const rows = [pair[0], text('recorded-system-row', 'Recorded node-looking text, not current authority. final-system-Z', 'system'),
      text('interleaved-prose', 'Correction before the result'), pair[1],
      { ...text('visible-diagnostic', '{"message":"visible recovery issue"}', 'system'), kind: 'model_issue', context_policy: { kind: 'structural', behavior: 'provider_failure' } },
      ...Array.from({ length: 50 }, (_, index) => turn(index))];
    const firstArrival = turn(50);
    const pinnedArrivals = Array.from({ length: 24 }, (_, index) => turn(index + 51));
    const lastArrival = pinnedArrivals.at(-1)!;
    const currentSegment = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const replacementSegment = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const identity = () => mode === 3 ? replacementSegment : currentSegment;
    const incrementalReads: string[] = [];
    await page.route('**/api/agents/*/conversation**', async route => {
      const url = new URL(route.request().url());
      if (decodeURIComponent(url.pathname.split('/')[3]!) !== executor) return route.fallback();
      if (url.pathname.endsWith('/versions')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify(parseOperatorResponse('agents.conversationVersions.list', 200, {
        session_id: executor, versions: [
          { entry_id: '11111111-1111-4111-8111-111111111111', version: 1, published_at: now, genesis_kind: 'ordinary', source_version: null },
          { entry_id: identity(), version: 2, published_at: now, genesis_kind: 'compacted', source_version: 1 },
        ], total: 2,
      })) });
      if (url.pathname.endsWith('/versions/1')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify(parseOperatorResponse('agents.conversationVersions.get', 200, {
        session_id: executor, version: 1, entry_id: context.timeline.source_segment_id, published_at: now, segment_context: null,
        entries: [...context.protected_prompts.map(entry => entry.message), text('old-only-row', 'Exact old source, no current summary')],
      })) });
      reads++;
      const since = url.searchParams.get('since');
      if (since !== null) incrementalReads.push(since);
      const selected = mode === 2 ? [...rows, firstArrival, ...pinnedArrivals] : mode === 1 ? [...rows, firstArrival] : rows;
      const selectedRows = selected.slice(selected.findIndex(row => row?.id === since) + 1);
      const body = parseOperatorResponse('agents.conversation', 200, {
        session_id: executor, segment_id: identity(), segment_version: 2, segment_context: mode === 3 ? context : inheritedContext,
        entries: selectedRows, cursor: { segment_id: identity(), segment_version: 2, message_id: selected.at(-1)!.id },
      });
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
    });
    await page.goto(`/agents/${executor}`);
    const inspector = page.locator('.conversation-container');
    const genesis = inspector.locator('.conv-rounds .selected-context[data-compaction-version="2"]');
    await expect(genesis.locator(':scope > summary')).toHaveText('Compaction');
    if (viewport.width >= 1296) {
      const surface = inspector.locator('.conversation-reading-surface');
      await surface.evaluate(el => { el.scrollTop = 100; el.dispatchEvent(new Event('scroll')); });
      await expect.poll(() => surface.evaluate(el => {
        const owner = el.getBoundingClientRect();
        const action = el.querySelector('.tool-chip-main')!.getBoundingClientRect();
        return action.top >= owner.top && action.bottom <= owner.bottom;
      })).toBe(true);
    }
    await expect(inspector.getByRole('button', { name: 'Expand all', exact: true })).toHaveCount(0);
    await expect(inspector.getByRole('button', { name: 'Collapse all', exact: true })).toHaveCount(0);
    await expect(inspector.getByText('Pause auto-scroll', { exact: true })).toHaveCount(0);
    if (viewport.width === 390) await page.getByRole('navigation', { name: 'Switch pane' }).getByRole('button', { name: 'Analyst', exact: true }).click();
    await expect(page.getByLabel('Analyst chat composer')).toBeEnabled();
    await expect(page.getByRole('region', { name: 'Analyst chat', exact: true }).getByLabel('Pause auto-scroll')).toHaveCount(0);
    if (viewport.width === 390) await page.getByRole('navigation', { name: 'Switch pane' }).getByRole('button', { name: 'Workspace', exact: true }).click();
    await expect(genesis).not.toHaveAttribute('open', '');
    await genesis.locator(':scope > summary').click();
    await expect(genesis).toContainText('inherited open round');
    await expect(genesis.locator('details[open]')).toHaveCount(1);
    const summary = genesis.getByTestId('compacted-summary');
    await expect(summary).toHaveAttribute('open', '');
    await expect(summary.locator('pre')).toHaveText(context.summary_text);
    await expect(genesis.getByTestId('compacted-facts')).not.toHaveAttribute('open', '');
    const instructions = genesis.getByTestId('retained-instruction-context');
    await instructions.locator(':scope > summary').click();
    await instructions.locator('li').last().locator('summary').click();
    await expect(instructions.locator('li').last()).toContainText('Instruction 6 token=ordinary-instruction-canary final-instruction-Z');
    await genesis.getByTestId('compacted-facts').locator('summary').click();
    await expect(genesis.getByTestId('compacted-facts')).toContainText('33333333-3333-4333-8333-333333333333');
    await genesis.getByTestId('compacted-source').locator('summary').click();
    await expect(genesis.getByTestId('compacted-source')).toContainText('real-inherited-marker');
    const scroller = inspector.locator('.conv-rounds');
    await scroller.evaluate(el => { el.scrollTop = 100; el.dispatchEvent(new Event('scroll')); });
    const anchors = await scroller.locator('[data-entry-id]').evaluateAll(elements => elements.slice(0, 5).map(el => (el as HTMLElement).dataset.entryId));
    expect(anchors).toEqual(['recorded-system-row', 'interleaved-prose', 'visible-diagnostic', 'ongoing-0', 'ongoing-1']);
    const recorded = scroller.locator('[data-entry-id="recorded-system-row"]');
    await expect(recorded.locator('details')).not.toHaveAttribute('open', '');
    await recorded.locator('summary').click();
    await expect(recorded).toContainText('final-system-Z');
    await expect(scroller.locator('[data-entry-id="visible-diagnostic"]')).toBeVisible();
    const before = await scroller.evaluate(el => el.scrollTop);
    await summary.locator('summary').click();
    expect(await scroller.evaluate(el => el.scrollTop)).toBeLessThan(before + 80);
    await summary.locator('summary').click();
    const earlier = 'ongoing-16';
    await scroller.evaluate((el, id) => {
      const body = el.querySelector(`[data-entry-id="${id}"] .msg-body > p`)!;
      el.scrollTop += body.getBoundingClientRect().top - el.getBoundingClientRect().top - el.clientTop - 8;
      el.dispatchEvent(new Event('scroll'));
    }, earlier);
    const earlierBody = scroller.locator(`[data-entry-id="${earlier}"] .msg-body`);
    await expect(earlierBody).toHaveText('Ongoing work 16.');
    await expect.poll(async () => (await inspectorReading(scroller, earlier)).readable).toBe(true);
    const offBottom = await inspectorReading(scroller, earlier);
    expect(offBottom.gap).toBeGreaterThan(64);

    const invalidate = (segment_id: string, visible_message_id: string) => page.evaluate(
      frame => window.__saivageWsFixture!.emit(frame),
      { t: 'invalidate', resource: 'conversation', id: executor, segment_id, segment_version: 2, visible_message_id },
    );
    const priorReads = reads;
    mode = 1;
    await invalidate(currentSegment, firstArrival.id);
    await expect.poll(() => reads).toBeGreaterThan(priorReads);
    await expect(scroller.locator(`[data-entry-id="${firstArrival.id}"] .msg-body`)).toHaveText(firstArrival.content);
    await scroller.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    expect(incrementalReads.at(-1)).toBe(rows.at(-1)!.id);
    await expect(summary).toHaveAttribute('open', '');
    await expect(recorded.locator('details')).toHaveAttribute('open', '');
    const afterArrival = await inspectorReading(scroller, earlier);
    expect(afterArrival.readable).toBe(true);
    expect(Math.abs(afterArrival.offset - offBottom.offset)).toBeLessThanOrEqual(1);

    await readerLayout(scroller, 'executor', 'Jump to latest · 1 new');
    await inspector.getByRole('button', { name: /Jump to latest/ }).click();
    await expect.poll(async () => {
      const reading = await inspectorReading(scroller, firstArrival.id);
      return reading.readable && reading.gap <= 64;
    }).toBe(true);
    const pinned = await inspectorReading(scroller, firstArrival.id);
    expect(pinned.gap).toBeLessThanOrEqual(1);
    mode = 2;
    await invalidate(currentSegment, lastArrival.id);
    await expect(scroller.locator(`[data-entry-id="${lastArrival.id}"] .msg-body`)).toHaveText(lastArrival.content);
    await expect.poll(async () => {
      const reading = await inspectorReading(scroller, lastArrival.id);
      const advance = reading.offset - pinned.offset;
      return reading.readable && advance > 0 && reading.textBottom + advance > 1;
    }).toBe(true);
    expect(incrementalReads.at(-1)).toBe(firstArrival.id);

    mode = 3;
    await invalidate(replacementSegment, 'replacement');
    await expect(summary).toHaveCount(0);
    await expect(genesis).not.toHaveAttribute('open', '');
    await genesis.locator(':scope > summary').click();
    await expect(genesis).toContainText('between rounds');
    await inspector.locator('.version-history > summary').click();
    await inspector.getByRole('button', { name: /Segment 1/ }).click();
    await expect(scroller).toContainText('Exact old source, no current summary');
    await expect(inspector.getByTestId('conversation-segment-context')).toHaveCount(0);
    await expect(recorded).toHaveCount(0);
    await page.reload();
    await expect(scroller).toContainText('Exact old source, no current summary');
    await inspector.getByRole('button', { name: 'Current segment', exact: true }).click();
    await genesis.locator(':scope > summary').click();
    await expect(genesis).toContainText('between rounds');
    await page.goto(`/agents/${executor}?entry=recorded-system-row`);
    await expect(recorded).toBeFocused();
    await expect(recorded.locator('details')).toHaveAttribute('open', '');
    expect(rest.unknown).toEqual([]);
  });
}

function activationRow(sessionId: string, suffix: string) {
  return { id: `${sessionId}:activation:${suffix}`, session_id: sessionId, role: 'system', kind: 'activity',
    content: JSON.stringify({ event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' }, agent_name: sessionId.split(':')[1], ...(sessionId.endsWith(':global') ? {} : { card_id: smokeCardId }), input_id: '11111111-1111-4111-8111-111111111111', timestamp: now }),
    context_policy: { kind: 'structural', behavior: 'activation_boundary' }, round_id: 'r-pre-11111111111141118111111111111111', message_index: 0, block_index: 0, timestamp: now };
}

function callRows(id: string, round: string, index: number, tool = 'read') {
  const content = 'synthetic-raw-response-only';
  const resultContent = JSON.stringify({ success: true, data: { path: 'README.md', content: { content, utf8_bytes: Buffer.byteLength(content), offset_bytes: 0, next_offset_bytes: Buffer.byteLength(content) }, total_bytes: Buffer.byteLength(content) } });
  const policies = publicToolPolicies;
  const source = round.slice('r-assistant-'.length).replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5');
  const base = { session_id: executor, tool, tool_call_id: id, round_id: round, message_index: index, block_index: 0, timestamp: now };
  return [
    { ...base, id: `${source}:tool-call:${id}`, role: 'assistant', kind: 'tool_call', context_policy: policies.call, content: JSON.stringify({ role: 'assistant', tool_calls: [{ id: base.tool_call_id, type: 'function', function: { name: tool, arguments: JSON.stringify({ path: 'README.md' }) } }] }) },
    { ...base, id: `${source}:tool-result:${id}`, role: 'tool', kind: 'tool_result', block_index: 1, context_policy: policies.result, content: resultContent },
  ];
}

async function setup(page: Page, chatBack = false) {
  await seedTokenBeforeNavigation(page, token);
  await installOperatorWebSocketShim(page);
  return installOperatorRestRoutes(page, chatBack ? {
    chatToolInvocations: [{ tool: 'navigate_back', params: {}, result: { success: true, data: { intent: 'navigate_back' } } }],
  } : {});
}

async function sendAnalyst(page: Page, text: string): Promise<void> {
  const input = page.getByLabel('Analyst chat composer');
  await input.fill(text);
  await input.press('Enter');
  await expect(input).toBeEnabled();
}

async function screenshot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await page.screenshot({ path: testInfo.outputPath(name), fullPage: false });
}

const layoutCommand = `printf '%s\\n' ${'synthetic_unbroken_argument_'.repeat(7)} --full-raw-command-only`;
const layoutProcess = 'proc-012345abcdef';
const analyst = 'agent:analyst:global';

for (const sessionId of [executor, analyst]) {
  test(`historical preparation stays public, chronological and selectable: ${sessionId}`, async ({ page, context }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    const rest = await setup(page);
    const global = sessionId === analyst;
    const role = `${'Recorded historical role. '.repeat(100)} token=ordinary-role-canary FINAL-ROLE`;
    const node = 'Recorded execute node token=ordinary-node-canary FINAL-NODE';
    const parent = 'Exact activation advisory token=ordinary-parent-canary FINAL-PARENT';
    const instructions: ActivationInstructions = { kind: 'prepared', role_text: role,
      activation_id: global ? null : marker,
      caller: global ? { kind: 'global' } : { kind: 'parent', cardId: 'project', sessionId: 'agent:planner:project', sourceInputId: marker, toolCallId: 'recorded-parent-call', toolName: 'activate_card' },
      card: global ? null : { cardId: smokeCardId, cardType: 'code', title: 'Historical card title' },
      node: global ? null : { node_id: 'execute', text: node }, parent_direction: global ? null : { text: parent } };
    const prepared = activationRow(sessionId, 'prepared');
    prepared.content = JSON.stringify({ ...JSON.parse(prepared.content), instructions }, null, 2);
    const unavailable = activationRow(sessionId, 'unavailable');
    const pair = callRows('historical-read', 'r-assistant-33333333333343338333333333333333', 1).map(row => ({ ...row, session_id: sessionId }));
    const imagePair = callRows('historical-image', 'r-assistant-33333333333343338333333333333333', 2, 'view_image').map(row => ({ ...row, session_id: sessionId }));
    imagePair[1]!.content = JSON.stringify({ success: true, content: [{ type: 'image', image: { id: marker, mime_type: 'image/png', width: 16, height: 16, byte_length: 100, sha256: 'a'.repeat(64) } }], data: {
      source_path: 'screen.png', source_dimensions: { width: 16, height: 16 }, oriented_dimensions: { width: 16, height: 16 }, sent_dimensions: { width: 16, height: 16 }, orientation_applied: false, resized: false, scale: { x: 1, y: 1 }, max_dimension: 1600,
    } });
    const base = { ...prepared, round_id: pair[0]!.round_id, message_index: 3 };
    const refusal = { ...base, id: 'historical-refusal', kind: 'content_policy_refusal', content: JSON.stringify({
      candidate: { account: null, model: 'fixture-model', provider: 'fixture-provider' },
      source_input_id: '33333333-3333-4333-8333-333333333333',
      type: 'content_policy_refusal',
    }), context_policy: { kind: 'structural', behavior: 'content_policy_refusal' } };
    const diagnostic = { ...base, id: 'historical-diagnostic', kind: 'model_issue', content: 'Recorded provider issue', context_policy: { kind: 'structural', behavior: 'provider_failure' } };
    const entries = [prepared, ...pair, ...imagePair, refusal, diagnostic, unavailable];
    await page.route('**/api/agents/*/conversation**', async route => {
      const url = new URL(route.request().url());
      if (decodeURIComponent(url.pathname.split('/')[3]!) !== sessionId) return route.fallback();
      if (url.pathname.endsWith('/versions')) return route.fulfill({ json: parseOperatorResponse('agents.conversationVersions.list', 200, {
        session_id: sessionId, versions: [{ entry_id: marker, version: 1, published_at: now, genesis_kind: 'ordinary', source_version: null }], total: 1,
      }) });
      if (url.pathname.endsWith('/versions/1')) return route.fulfill({ json: parseOperatorResponse('agents.conversationVersions.get', 200, {
        session_id: sessionId, version: 1, entry_id: marker, published_at: now, segment_context: null, entries: [prepared],
      }) });
      return route.fulfill({ json: parseOperatorResponse('agents.conversation', 200, { session_id: sessionId, segment_id: marker, segment_version: 1, segment_context: null,
        entries, cursor: { segment_id: marker, segment_version: 1, message_id: unavailable.id } }) });
    });
    await page.goto(`/agents/${sessionId}`);
    const owner = page.locator('.conversation-container');
    const activation = owner.locator(`[data-entry-id="${prepared.id}"]`);
    await expect(owner.locator('.activation-marker')).toHaveCount(2);
    await expect(owner.locator(`[data-entry-id="${unavailable.id}"]`)).toContainText('Historical instructions unavailable — not recorded');
    await expect(owner).not.toContainText('activation start is outside this displayed');
    const expected = [['Role instructions', role], ...global ? [] : [['Node execute instructions', node], ['Parent activation direction', parent]],
      ['Caller and card orientation', JSON.stringify({ activation_id: instructions.activation_id, caller: instructions.caller, card: instructions.card }, null, 2)]];
    for (const [label, value] of expected) {
      const disclosure = activation.locator('.instruction-disclosure').filter({ has: page.locator('summary', { hasText: label }) });
      await expect(disclosure).not.toHaveAttribute('open', '');
      await disclosure.locator('summary').focus(); await disclosure.locator('summary').press('Enter');
      await expect(disclosure).toHaveAttribute('open', '');
      expect(await disclosure.locator('pre').textContent()).toBe(value);
      await disclosure.getByRole('button', { name: /copy/i }).click();
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(value);
      await disclosure.locator('summary').focus(); await disclosure.locator('summary').press('Space');
      await expect(disclosure).not.toHaveAttribute('open', '');
    }
    if (global) {
      await expect(activation).toContainText('No parent direction · global caller');
      await expect(activation).not.toContainText('Node execute instructions');
    } else await expect(activation).toContainText('Activation-scoped advisory direction, not acceptance');
    const raw = activation.locator('details').filter({ has: page.locator('summary', { hasText: 'Recorded activation details' }) });
    await raw.locator('summary').click();
    expect(await raw.locator('pre').textContent()).toBe(prepared.content);
    await expect(raw).toContainText(`system · ${now} · ${prepared.id} · source ${prepared.round_id}, message 0, block 0`);
    await expect(owner.locator('[data-entry-id="historical-refusal"]')).toContainText('repeated provider content-policy refusal');
    await expect(owner.locator('[data-entry-id="historical-refusal"]')).toContainText(`/agents/${encodeURIComponent(sessionId)}?entry=${refusal.id}`);
    await expect(owner.locator('[data-entry-id="historical-diagnostic"]')).toContainText('Model issue');
    const read = owner.locator('.tool-chip').first();
    await read.locator('.tool-chip-toggle').click();
    await expect(read.locator('.tool-result')).toContainText('synthetic-raw-response-only');
    const safeResult = read.locator('.tool-result .safe-original');
    await safeResult.locator('summary').click();
    await safeResult.getByRole('button', { name: /copy/i }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(pair[1]!.content);
    const image = owner.locator('.tool-chip').nth(1);
    await expect(image).toContainText('Image snapshot recorded');
    await image.locator('.tool-chip-toggle').click();
    await expect(image.locator('img, canvas, video')).toHaveCount(0);
    await expect(image.getByRole('button', { name: 'Inspect image · content 1 · 16 × 16', exact: true })).toBeVisible();
    expect(await owner.locator('[data-entry-id]').evaluateAll(elements => elements.map(el => el.getAttribute('data-entry-id')))).toEqual([prepared.id, pair[0]!.id, pair[1]!.id, imagePair[0]!.id, imagePair[1]!.id, refusal.id, diagnostic.id, unavailable.id]);
    await owner.locator('.version-history > summary').click();
    await owner.getByRole('button', { name: /Segment 1/ }).click();
    await expect(owner.locator('.activation-marker')).toHaveCount(1);
    await expect(owner.locator(`[data-entry-id="${unavailable.id}"]`)).toHaveCount(0);
    await page.reload();
    await expect(owner.locator('.activation-marker')).toHaveCount(1);
    await owner.getByRole('button', { name: 'Current segment', exact: true }).click();
    await expect(owner.locator('.activation-marker')).toHaveCount(2);
    expect(errors).toEqual([]);
    expect(rest.unknown).toEqual([]);
  });
}

function layoutRows(sessionId: string) {
  const cases = [
    { tool: 'run_command', args: { command: layoutCommand }, result: { success: true, data: {
      process_id: layoutProcess, exit_code: 0, status: 'exited', stdout: 'Synthetic stdout head', stderr: 'Synthetic stderr head', stdout_bytes: 21, stderr_bytes: 100, stdout_complete: true, stderr_complete: false,
      stdout_url: `work:///processes/${layoutProcess}/stdout.log`, stderr_url: `work:///processes/${layoutProcess}/stderr.log`,
    } } },
    { tool: 'wait_process', args: { process_id: layoutProcess }, result: { success: true, data: {
      process_id: layoutProcess, exit_code: 1, status: 'exited', stdout: 'Synthetic stdout head', stderr: 'Synthetic exit failure', stdout_bytes: 100, stderr_bytes: 22, stdout_complete: false, stderr_complete: true,
      stdout_url: `work:///processes/${layoutProcess}/stdout.log`, stderr_url: `work:///processes/${layoutProcess}/stderr.log`,
    } } },
    { tool: 'run_command', args: { command: layoutCommand }, result: { success: false, error: `Synthetic command failed: ${'unbroken_failure_'.repeat(6)}` } },
    { tool: 'wait_process', args: { process_id: layoutProcess }, result: null },
  ];
  return cases.flatMap(({ tool, args, result }, index) => {
    const rows = callRows(`layout-${index}`, 'r-assistant-44444444444444448444444444444444', index, tool);
    const content = JSON.stringify(result);
    const policies = publicToolPolicies;
    rows[0] = { ...rows[0]!, session_id: sessionId, context_policy: policies.call,
      content: JSON.stringify({ role: 'assistant', tool_calls: [{ id: `layout-${index}`, type: 'function', function: { name: tool, arguments: JSON.stringify(args) } }] }) };
    rows[1] = { ...rows[1]!, session_id: sessionId, context_policy: policies.result, content };
    return result === null ? rows.slice(0, 1) : rows;
  });
}

async function setupLayoutRows(page: Page) {
  const rest = await setup(page);
  await page.route('**/api/agents/*/conversation', async (route) => {
    const sessionId = decodeURIComponent(new URL(route.request().url()).pathname.split('/')[3]!);
    if (sessionId !== executor && sessionId !== analyst) return route.fallback();
    const entries = layoutRows(sessionId);
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(parseOperatorResponse('agents.conversation', 200, {
      session_id: sessionId, segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1,
      segment_context: null, entries, cursor: { segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1, message_id: entries.at(-1)!.id },
    })) });
  });
  return rest;
}

// Only the target may ellipsize. Its initial painted characters must remain
// readable; actions, critical outcomes, buttons and links may never be clipped.
async function expectReadableToolRow(chip: Locator) {
  await chip.scrollIntoViewIfNeeded();
  const geometry = await chip.evaluate((row) => {
    const failures: string[] = [];
    const tolerance = 1;
    const contains = (owner: DOMRect, child: DOMRect) => child.left >= owner.left - tolerance
      && child.right <= owner.right + tolerance && child.top >= owner.top - tolerance && child.bottom <= owner.bottom + tolerance;
    const intersects = (a: DOMRect, b: DOMRect) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > tolerance
      && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > tolerance;
    const main = row.querySelector<HTMLElement>('.tool-chip-main')!;
    const toggle = row.querySelector<HTMLElement>('.tool-chip-toggle')!;
    const target = row.querySelector<HTMLElement>('.tool-chip-target')!;
    const targetRect = target.getBoundingClientRect(), targetStyle = getComputedStyle(target.querySelector('.inline-part')!);
    const targetFont = parseFloat(targetStyle.fontSize), targetLine = parseFloat(targetStyle.lineHeight);
    if (targetRect.width < 64 || targetRect.height <= 1) failures.push('target has no readable nonzero slot');
    if (targetStyle.whiteSpace !== 'nowrap' || targetStyle.textOverflow !== 'ellipsis' || targetStyle.overflowX !== 'hidden') failures.push('target does not use the explicit single-line ellipsis policy');
    if (targetRect.height > targetLine + tolerance) failures.push('target occupies more than one line');
    if (targetFont !== 15) failures.push('target changed readable font size');
    if (!target.textContent?.trim()) failures.push('target has no meaningful text');
    let paintedPrefix = '';
    const targetWalker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
    while (targetWalker.nextNode()) {
      const text = targetWalker.currentNode;
      for (let offset = 0; offset < (text.textContent?.length ?? 0); offset++) {
        const range = document.createRange(); range.setStart(text, offset); range.setEnd(text, offset + 1);
        const rects = [...range.getClientRects()];
        if (rects.length && rects.every(rect => contains(targetRect, rect))) paintedPrefix += text.textContent![offset];
      }
    }
    if (paintedPrefix.trim().length < Math.min(4, target.textContent!.trim().length)) failures.push('target initial characters are not visibly readable');
    if (!paintedPrefix.trim().startsWith(target.textContent!.trim().slice(0, 4))) failures.push('target lost its meaningful initial text');
    if (main.scrollWidth > main.clientWidth + tolerance) failures.push('summary overflows');
    for (const owner of [main, toggle, target, ...row.querySelectorAll<HTMLElement>('.tool-chip-action, .tool-chip-status')]) {
      const children = [...owner.children] as HTMLElement[];
      children.forEach((child, index) => {
        const rect = child.getBoundingClientRect();
        if (!contains(owner.getBoundingClientRect(), rect)) failures.push(`${child.className} escapes ${owner.className}`);
        if (!contains(row.getBoundingClientRect(), rect)) failures.push(`${child.className} escapes row`);
        for (const sibling of children.slice(index + 1)) {
          if (intersects(rect, sibling.getBoundingClientRect())) failures.push(`${child.className} overlaps ${sibling.className}`);
        }
      });
    }
    for (const owner of row.querySelectorAll<HTMLElement>('.tool-chip-toggle, .tool-chip-action, .tool-chip-status')) {
      const font = parseFloat(getComputedStyle(owner).fontSize);
      if (font !== 15) failures.push(`${owner.className} changed readable font size`);
      for (const boundary of [owner, ...owner.querySelectorAll<HTMLElement>('*')].filter(el => el !== target && !target.contains(el))) {
        const style = getComputedStyle(boundary);
        const clamp = style.getPropertyValue('-webkit-line-clamp');
        if (['hidden', 'clip'].includes(style.overflowX) || ['hidden', 'clip'].includes(style.overflowY) || (clamp !== 'none' && clamp !== '')) failures.push(`${boundary.className} clips non-target summary`);
      }
      const walker = document.createTreeWalker(owner, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const text = walker.currentNode;
        if (target.contains(text)) continue;
        for (let offset = 0; offset < (text.textContent?.length ?? 0); offset++) {
          if (/\s/u.test(text.textContent![offset]!)) continue;
          const range = document.createRange();
          range.setStart(text, offset);
          range.setEnd(text, offset + 1);
          for (const rect of range.getClientRects()) {
            const boundaries: HTMLElement[] = [];
            for (let boundary = text.parentElement; boundary; boundary = boundary.parentElement) {
              boundaries.push(boundary);
              if (boundary === row) break;
            }
            if (!boundaries.every(boundary => contains(boundary.getBoundingClientRect(), rect))) {
              failures.push(`${owner.className} text fragment escapes its wrapping owners`);
              break;
            }
          }
        }
      }
    }
    const next = row.parentElement?.querySelectorAll('.tool-chip');
    const following = next && [...next][[...next].indexOf(row) + 1];
    if (following && following.getBoundingClientRect().top < row.getBoundingClientRect().bottom - tolerance) failures.push('following row overlaps preceding content');
    return { violations: [...new Set(failures)], targetText: target.textContent, paintedPrefix, targetFont, targetWidth: targetRect.width, targetHeight: targetRect.height, targetLine };
  });
  expect(geometry.violations).toEqual([]);
  return geometry;
}

for (const viewport of [{ width: 1296, height: 899 }, { width: 1440, height: 900 }, { width: 900, height: 700 }, { width: 1920, height: 1080 }]) {
  test(`compact tool targets ellipsize without overflow, overlap or clipped outcomes at ${viewport.width}x${viewport.height}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    const rest = await setupLayoutRows(page);
    await page.goto(`/agents/${executor}`);
    const chips = page.getByTestId('route-cockpit').locator('.tool-chip');
    await expect(chips).toHaveCount(4);
    await expect(chips.nth(0).locator('.tool-chip-status')).toContainText('Exited · exit 0');
    await expect(chips.nth(1).locator('.tool-chip-status')).toHaveAttribute('data-tone', 'error');
    await expect(chips.nth(2)).toContainText('Synthetic command failed');
    await expect(chips.nth(3).locator('.tool-chip-status')).toHaveText('No result recorded');
    await screenshot(page, testInfo, `tool-rows-${viewport.width}x${viewport.height}.png`);
    const inspectorGeometry = [];
    for (const chip of await chips.all()) inspectorGeometry.push(await expectReadableToolRow(chip));
    const analystChips = page.locator('.analyst-chat-panel .tool-chip');
    await expect(analystChips).toHaveCount(4);
    await screenshot(page, testInfo, `analyst-tool-rows-${viewport.width}x${viewport.height}.png`);
    const analystGeometry = [];
    for (const chip of await analystChips.all()) analystGeometry.push(await expectReadableToolRow(chip));
    await testInfo.attach('compact-summary-painted-text', { contentType: 'application/json', body: JSON.stringify({ inspectorGeometry, analystGeometry }, null, 2) });
    expect(rest.unknown).toEqual([]);
  });
}

test('tool disclosure and raw request retain native keyboard focus and separate output links', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1296, height: 899 });
  const rest = await setupLayoutRows(page);
  await page.goto(`/agents/${executor}`);
  const chip = page.getByTestId('route-cockpit').locator('.tool-chip').first();
  const toggle = chip.locator('button.tool-chip-toggle');
  await expect(toggle).toHaveAccessibleName('Expand tool run_command details');
  await toggle.focus();
  await toggle.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(toggle).toBeFocused();
  expect(await toggle.evaluate((element) => {
    const style = getComputedStyle(element);
    return element.matches(':focus-visible') && ((style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0) || style.boxShadow !== 'none');
  })).toBe(true);
  const detailsId = await toggle.getAttribute('aria-controls');
  await expect(chip.locator('.tool-chip-detail')).toHaveAttribute('id', detailsId!);
    const raw = chip.locator('.tool-request .safe-original > summary');
  for (let tabs = 0; tabs < 10 && !(await raw.evaluate((button) => button === document.activeElement)); tabs++) await page.keyboard.press('Tab');
  await expect(raw).toBeFocused();
  await raw.press('Enter');
  await expect(chip.locator('.tool-request .safe-original')).toContainText('synthetic_unbroken_argument_'.repeat(7));
  await expect(chip.locator('.tool-request .safe-original')).toContainText('--full-raw-command-only');
  await expect(toggle).toHaveAccessibleName('Collapse tool run_command details');
  await toggle.focus();
  await toggle.press('Space');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toBeFocused();
  await expect(chip.locator('.tool-chip-detail')).toHaveCount(0);
  const resultChip = page.getByTestId('route-cockpit').locator('.tool-chip').nth(1);
  await resultChip.locator('.tool-chip-toggle').focus();
  for (const stream of ['stdout', 'stderr']) {
    await page.keyboard.press('Tab');
    // Output links are semantic result evidence, not backdated call effects.
    if (stream === 'stdout') await resultChip.locator('.tool-chip-toggle').press('Enter');
    const link = resultChip.getByRole('link', { name: `${stream} Files`, exact: true });
    await link.focus();
    await expect(link).toBeFocused();
    await expect(link).toBeVisible();
    const href = new URL((await link.getAttribute('href'))!, page.url());
    expect(href.pathname).toBe('/files');
    expect(href.searchParams.get('root')).toBe('output');
    expect(href.searchParams.get('path')).toBe(`.saivage/work/processes/${layoutProcess}/${stream}.log`);
    expect(await link.evaluate((element) => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return element.matches(':focus-visible') && ((style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0) || style.boxShadow !== 'none')
        && (hit === element || element.contains(hit));
    })).toBe(true);
  }
  await screenshot(page, testInfo, 'tool-row-keyboard-output-focus.png');
  expect(rest.unknown).toEqual([]);
});

test('card conversations retain cockpit context through automatic, explicit, facet, and browser navigation', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const rest = await setup(page);
  await page.goto('/');
  await expect(page.getByTestId('facet-overview')).toBeVisible();
  const siblingToggle = page.getByRole('button', { name: 'Discover children of Synthetic sibling goal', exact: true });
  await siblingToggle.focus();
  await expect(siblingToggle).toBeFocused();
  await siblingToggle.click();
  const expandedSibling = page.locator('.tree-node').filter({ hasText: 'Expanded sibling child' });
  await expect(expandedSibling).toBeVisible();
  const conversationsTab = page.getByTestId('cockpit-facet-nav').getByRole('link', { name: 'Conversations', exact: true });
  await conversationsTab.focus();
  await expect(conversationsTab).toBeFocused();
  await conversationsTab.press('Enter');

  await expect(page).toHaveURL(`/agents/${executor}`);
  const cockpit = page.getByTestId('route-cockpit');
  await expect(cockpit).toHaveCount(1);
  await expect(cockpit.getByTestId('card-flow-id')).toHaveText(smokeCardId);
  await expect(cockpit.getByTestId('cockpit-facet-nav')).toContainText('OverviewConversationsExecutionsRecords & HistoryEvidence');
  await expect(cockpit.locator('.conversation-container')).toHaveCount(1);
  await expect(cockpit.locator('.tree-node.selected')).toContainText('Synthetic dashboard smoke card');
  await expect(expandedSibling).toBeVisible();
  await expect(cockpit.getByTestId('cockpit-facet-nav').getByRole('link', { name: 'Conversations', exact: true })).toHaveClass(/active/);
  await expect(page.getByLabel('Analyst chat composer')).toBeVisible();

  const reviewerButton = cockpit.getByRole('button', { name: new RegExp(reviewer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) });
  await reviewerButton.focus();
  await expect(reviewerButton).toBeFocused();
  await reviewerButton.press('Enter');
  await expect(page).toHaveURL(`/agents/${reviewer}`);
  await expect(cockpit.locator('.conversation-container')).toHaveCount(1);
  await expect(expandedSibling).toBeVisible();

  await cockpit.getByTestId('cockpit-facet-nav').getByRole('link', { name: 'Overview', exact: true }).click();
  await expect(page.getByTestId('facet-overview')).toBeVisible();
  await cockpit.getByTestId('cockpit-facet-nav').getByRole('link', { name: 'Records & History', exact: true }).click();
  await expect(page.getByTestId('facet-records')).toBeVisible();
  await cockpit.getByTestId('cockpit-facet-nav').getByRole('link', { name: 'Evidence', exact: true }).click();
  const index = page.getByTestId('facet-evidence');
  const heading = index.getByRole('heading', { name: 'Evidence index', exact: true });
  await expect(page).toHaveURL(`/cards/${smokeCardId}?facet=evidence`);
  await expect(heading).toBeVisible();
  await expect(index.getByText(evidenceScope, { exact: true })).toBeVisible();
  const executorEvidence = index.locator('.evidence-record').filter({ hasText: executor });
  await executorEvidence.getByRole('button', { name: 'Load segment catalog' }).click();
  await executorEvidence.getByRole('link', { name: /Segment 1/ }).click();
  await expect(page).toHaveURL(`/agents/${executor}?segment=1`);
  await expect(expandedSibling).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(`/cards/${smokeCardId}?facet=evidence`);
  await expect(heading).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(`/agents/${executor}?segment=1`);

  await screenshot(page, testInfo, 'cockpit-conversation-1440x900.png');
  expect(rest.unknown).toEqual([]);
});

test('cold Evidence entry shares pending declarations', async ({ page }) => {
  const rest = await setup(page);
  const detailPath = `/api/cards/${smokeCardId}`;
  const declarationsPath = `${detailPath}/records`;
  const briefHistoryPath = `${declarationsPath}/brief.md/history`;
  const segmentPath = `/api/agents/${executor}/conversation/versions`;
  const admission: string[] = [];
  const historyRequests: string[] = [];
  page.on('response', (response) => {
    if (response.ok() && response.request().method() === 'GET' && new URL(response.url()).pathname === detailPath)
      admission.push('detail');
  });
  page.on('request', (request) => {
    if (request.method() !== 'GET') return;
    const path = decodeURIComponent(new URL(request.url()).pathname);
    if (path === declarationsPath) admission.push('declarations');
    if ((path.startsWith(`${declarationsPath}/`) && path.endsWith('/history'))
      || (path.endsWith('/conversation/versions') && path.includes(`:${smokeCardId}/`)))
      historyRequests.push(path);
  });

  let releaseDeclarations!: () => void;
  const heldDeclarations = new Promise<void>((resolve) => { releaseDeclarations = resolve; });
  await page.route(`**${declarationsPath}`, async (route) => {
    if (route.request().method() === 'GET') await heldDeclarations;
    await route.fallback();
  });
  await page.route(`**${briefHistoryPath}`, (route) => route.fulfill({
    json: parseOperatorResponse('cards.records.history.list', 200, {
      card_id: smokeCardId, name: 'brief.md', versions: [], total: 0,
    }),
  }));

  const cockpit = page.getByTestId('route-cockpit');
  const index = cockpit.getByTestId('facet-evidence');
  const executorSession = index.locator('.evidence-record').filter({ hasText: executor });
  try {
    await page.goto(`/cards/${smokeCardId}?facet=evidence`);
    await expect(cockpit.getByTestId('card-flow-id')).toHaveText(smokeCardId);
    await expect(index.getByText('Reading record declarations', { exact: true })).toBeVisible();
    await expect(index.getByTestId('evidence-card-versions').getByRole('link', { name: /v2/ })).toBeVisible();
    await expect(executorSession.getByRole('button', { name: 'Load segment catalog', exact: true })).toBeVisible();
    expect(admission[0]).toBe('detail');
    expect(admission.filter((event) => event === 'declarations')).toHaveLength(1);
    expect(historyRequests).toEqual([]);
  } finally {
    releaseDeclarations();
  }

  const brief = index.locator('.evidence-record').filter({ has: page.getByRole('heading', { name: 'brief.md', exact: true }) });
  const history = brief.getByRole('button', { name: 'Load accepted versions', exact: true });
  await expect(history).toBeVisible();
  expect(admission.filter((event) => event === 'declarations')).toHaveLength(1);
  expect(historyRequests).toEqual([]);

  await history.click();
  await expect(brief.getByText('No accepted versions retained for this record.', { exact: true })).toBeVisible();
  expect(historyRequests).toEqual([briefHistoryPath]);
  await executorSession.getByRole('button', { name: 'Load segment catalog', exact: true }).click();
  await expect(executorSession.getByRole('link', { name: /Segment 1/ })).toBeVisible();
  expect(historyRequests).toEqual([briefHistoryPath, segmentPath]);
  expect(rest.unknown).toEqual([]);
});

for (const viewport of [{ width: 390, height: 844 }, { width: 1296, height: 899 }]) {
  test(`Evidence index fits its selected card workspace at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const rest = await setup(page);
    await page.goto(`/cards/${smokeCardId}`);
    await expect(page.getByTestId('facet-overview')).toBeVisible();
    const nav = page.locator('.cockpit-facet-nav');
    await expect(nav.getByRole('link')).toHaveText(['Overview', 'Conversations', 'Executions', 'Records & History', 'Evidence']);
    await expect(nav.getByRole('link', { name: 'Overview', exact: true })).toHaveClass(/active/);
    const evidence = nav.getByRole('link', { name: 'Evidence', exact: true });
    const row = () => nav.evaluate((el) => {
      const bounds = el.getBoundingClientRect();
      const tabs = [...el.querySelectorAll('a')].map((tab) => tab.getBoundingClientRect());
      const fits = (tab: DOMRect) => tab.left >= bounds.left - 1 && tab.right <= bounds.left + el.clientWidth + 1
        && tab.top >= bounds.top && tab.bottom <= bounds.top + el.clientHeight;
      return {
        overflow: el.scrollWidth > el.clientWidth,
        offset: el.scrollLeft,
        firstFits: fits(tabs[0]!),
        lastFits: fits(tabs.at(-1)!),
        singleRow: tabs.every((tab) => Math.abs(tab.top - tabs[0]!.top) < 1),
        height: bounds.height,
      };
    });
    if (viewport.width === 390) {
      expect(await row()).toMatchObject({ overflow: true, offset: 0, firstFits: true, lastFits: false, singleRow: true });
      await nav.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
      await expect.poll(row).toMatchObject({ overflow: true, lastFits: true, singleRow: true });
      expect((await row()).offset).toBeGreaterThan(0);
    } else {
      expect(await row()).toMatchObject({ overflow: false, offset: 0, firstFits: true, lastFits: true, singleRow: true });
      expect((await row()).height).toBeLessThanOrEqual(40);
    }

    await evidence.click();
    await expect(page).toHaveURL(`/cards/${smokeCardId}?facet=evidence`);
    await expect(evidence).toHaveClass(/active/);
    const index = page.getByTestId('facet-evidence');
    const header = index.locator('.evidence-header');
    const heading = header.getByRole('heading', { name: 'Evidence index', exact: true });
    const cue = header.getByText(evidenceScope, { exact: true });
    const group = index.getByRole('heading', { name: 'Accepted record versions', exact: true });
    const brief = index.locator('.evidence-record').filter({ has: page.getByRole('heading', { name: 'brief.md', exact: true }) });
    const loader = brief.getByRole('button', { name: 'Load accepted versions', exact: true });
    for (const element of [heading, cue, group, loader]) await expect(element).toBeVisible();
    await expect(loader).toBeEnabled();

    await expect.poll(() => heading.or(cue).or(group).or(loader).evaluateAll((elements) => {
      const facet = elements[0]!.closest<HTMLElement>('.evidence-facet')!;
      const pane = facet.getBoundingClientRect();
      const fits = (box: DOMRect) => box.width > 0 && box.height > 0
        && box.left >= Math.max(0, pane.left) - 1 && box.right <= Math.min(document.documentElement.clientWidth, pane.left + facet.clientWidth) + 1
        && box.top >= Math.max(0, pane.top) - 1 && box.bottom <= Math.min(document.documentElement.clientHeight, pane.top + facet.clientHeight) + 1;
      const boxes = elements.map((el) => el.getBoundingClientRect());
      return elements.length === 4 && document.documentElement.scrollWidth === document.documentElement.clientWidth
        && boxes.every((box, i) => fits(box) && (i === 0 || boxes[i - 1]!.bottom <= box.top))
        && elements.every((el) => {
          const text = document.createRange();
          text.selectNodeContents(el);
          const fragments = [...text.getClientRects()];
          return fragments.length > 0 && fragments.every((box) => {
            const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
            return fits(box) && el.contains(hit);
          });
        });
    })).toBe(true);
    if (viewport.width > 390) {
      expect((await header.boundingBox())!.height).toBeLessThanOrEqual(56);
      expect(await row()).toMatchObject({ overflow: false, firstFits: true, lastFits: true, singleRow: true });
    }
    expect(rest.unknown).toEqual([]);
  });
}

test('exact entry reload, unavailable card, global scope, narrow controls, and Analyst Back stay truthful', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 900, height: 700 });
  const rest = await setup(page, true);
  await page.route(`**/api/agents/${encodeURIComponent(executor)}/conversation`, async (route: Route) => {
    const entry = { id: marker, session_id: executor, role: 'assistant', kind: 'text', content: 'Exact marker transcript row', context_policy: { kind: 'content', compactable: true }, round_id: 'r-assistant-99999999999949998999999999999999', message_index: 0, block_index: 0, timestamp: now };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(parseOperatorResponse('agents.conversation', 200, { session_id: executor, segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1, segment_context: null, entries: [entry], cursor: { segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1, message_id: marker } })) });
  });
  await page.goto(`/agents/${encodeURIComponent(executor)}?entry=${marker}`);
  await expect(page.getByText('Exact marker transcript row')).toBeVisible();
  await expect(page.locator(`[data-entry-id="${marker}"]`)).toHaveClass(/targeted-conversation-entry/);
  await expect(page.getByTestId('cockpit-facet-nav')).toBeVisible();
  await page.reload();
  await expect(page.locator(`[data-entry-id="${marker}"]`)).toHaveClass(/targeted-conversation-entry/);

  const toolbarButtons = page.locator('.conv-toolbar button');
  await expect(toolbarButtons).toHaveCount(0);
  await expect(page.locator('.technical-details > summary')).toBeVisible();
  for (const button of await toolbarButtons.all()) await expect(button).toBeVisible();
  const toolbarFitsReader = await page.locator('.focused-reader').evaluate((reader) => {
    const boundary = reader.getBoundingClientRect();
    return [...reader.querySelectorAll<HTMLElement>('.conv-toolbar button')].every((button) => {
      const rect = button.getBoundingClientRect();
      return rect.left >= boundary.left && rect.right <= boundary.right && rect.top >= boundary.top && rect.bottom <= boundary.bottom;
    });
  });
  expect(toolbarFitsReader).toBe(true);
  await expect(page.getByTestId('back-to-card')).toHaveCount(0);
  await screenshot(page, testInfo, 'cockpit-conversation-900x700.png');

  await page.goto(`/agents/${encodeURIComponent(executor)}?entry=88888888-8888-4888-8888-888888888888`);
  await expect(page.getByText('The requested conversation entry was not found in the current segment.')).toBeVisible();

  await page.route(`**/api/cards/${smokeCardId}`, async (route: Route) => {
    await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'Card not found', cardId: smokeCardId }) });
  });
  await page.goto(`/agents/${encodeURIComponent(executor)}`);
  await expect(page.getByTestId('card-flow-unavailable')).toHaveText('Card flow unavailable');
  await expect(page.locator('.conversation-container')).toHaveCount(1);
  await expect(page.getByTestId('cockpit-facet-nav').locator('[aria-disabled="true"]')).toHaveCount(4);

  await page.goto('/agents/agent:oversight:global');
  await expect(page.getByTestId('session-global-header')).toContainText('Global session');
  await expect(page.getByTestId('cockpit-facet-nav')).toHaveCount(0);
  await expect(page.locator('.conversation-container')).toHaveCount(1);

  await page.unroute(`**/api/cards/${smokeCardId}`);
  await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link').filter({ hasText: 'Files' }).click();
  await expect(page).toHaveURL('/files');
  await page.getByTestId('strip-current-work').getByRole('link').click();
  await expect(page).toHaveURL(`/cards/${smokeCardId}`);
  await page.getByTestId('cockpit-facet-nav').getByRole('link', { name: 'Conversations', exact: true }).click();
  await expect(page).toHaveURL(`/agents/${executor}`);
  await page.getByRole('button', { name: new RegExp(reviewer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).click();
  await sendAnalyst(page, 'Back one');
  await expect(page).toHaveURL(`/agents/${executor}`);
  await sendAnalyst(page, 'Back two');
  await expect(page).toHaveURL(`/cards/${smokeCardId}`);
  await sendAnalyst(page, 'Back three');
  await expect(page).toHaveURL('/files');
  expect(rest.unknown).toEqual([]);
});

for (const sessionId of [executor, 'agent:oversight:global']) {
  test(`real marker-only exact navigation, reload, Back and current updates: ${sessionId}`, async ({ page }, testInfo) => {
    const rest = await setup(page);
    const global = sessionId.endsWith(':global');
    const first = activationRow(sessionId, global ? '11111111-1111-4111-8111-111111111111' : '0123456789abcdef');
    const second = activationRow(sessionId, global ? '22222222-2222-4222-8222-222222222222' : 'fedcba9876543210');
    const compacted = { ...retainedInstructionContext(sessionId), covered_through_message_id: first.id, protected_prompts: [] };
    let currentReads = 0;
    let updated = false;
    await page.route('**/api/agents/*/conversation**', async (route) => {
      const url = new URL(route.request().url());
      const id = decodeURIComponent(url.pathname.split('/')[3]!);
      if (id !== sessionId) return route.fallback();
      const version = url.pathname.endsWith('/versions/1') ? 1 : url.pathname.endsWith('/versions/2') ? 2 : null;
      if (version) return route.fulfill({ contentType: 'application/json', body: JSON.stringify(parseOperatorResponse('agents.conversationVersions.get', 200, {
        session_id: id, version, entry_id: version === 1 ? compacted.timeline.source_segment_id : '22222222-2222-4222-8222-222222222222', published_at: now,
        segment_context: version === 1 ? null : compacted, entries: [version === 1 ? first : second],
      })) });
      if (url.pathname.endsWith('/versions')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify(parseOperatorResponse('agents.conversationVersions.list', 200, {
        session_id: id, versions: [
          { entry_id: compacted.timeline.source_segment_id, version: 1, published_at: now, genesis_kind: 'ordinary', source_version: null },
          { entry_id: '22222222-2222-4222-8222-222222222222', version: 2, published_at: now, genesis_kind: 'compacted', source_version: 1 },
        ], total: 2,
      })) });
      currentReads++;
      const row = updated ? second : first;
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(parseOperatorResponse('agents.conversation', 200, {
        session_id: id, segment_id: updated ? '22222222-2222-4222-8222-222222222222' : '11111111-1111-4111-8111-111111111111', segment_version: updated ? 2 : 1, segment_context: updated ? compacted : null, entries: [row], cursor: { segment_id: updated ? '22222222-2222-4222-8222-222222222222' : '11111111-1111-4111-8111-111111111111', segment_version: updated ? 2 : 1, message_id: row.id },
      })) });
    });
    const target = () => page.locator('.conv-rounds .targeted-conversation-entry');
    if (!global) {
      await page.goto(`/cards/${smokeCardId}`);
      const tab = page.getByTestId('cockpit-facet-nav').getByRole('link', { name: 'Conversations', exact: true });
      await tab.focus();
      await tab.press('Enter');
      await expect(page).toHaveURL(`/agents/${sessionId}`);
      await expect(page.getByTestId('activation-index')).toContainText('Activation entry recorded');
      await page.getByTestId('activation-index').locator(':scope > summary').click();
      await expect(page.locator('.conv-rounds [data-entry-id]')).toHaveAttribute('data-entry-id', first.id);
      const open = page.getByRole('link', { name: 'Open entry', exact: true });
      await open.focus();
      await open.press('Enter');
    } else {
      await page.goto(`/agents/${encodeURIComponent(sessionId)}?segment=1&entry=${encodeURIComponent(first.id)}`);
      await expect(page.getByTestId('session-global-header')).toContainText('Global session');
    }
    await expect(target()).toHaveAttribute('data-entry-id', first.id);
    await expect(target()).toBeFocused();
    expect(new URL(page.url()).searchParams.get('entry')).toBe(first.id);
    await page.reload();
    await expect(target()).toHaveAttribute('data-entry-id', first.id);
    const segment2 = page.getByRole('button', { name: /Segment 2/ });
    await segment2.focus();
    await segment2.press('Enter');
    const open = page.getByRole('link', { name: 'Open entry', exact: true });
    await page.getByTestId('activation-index').locator(':scope > summary').click();
    await open.focus();
    await open.press('Enter');
    await expect(target()).toHaveAttribute('data-entry-id', second.id);
    const reads = currentReads;
    updated = true;
    await page.evaluate((id) => {
      window.__saivageWsFixture!.emit({ t: 'invalidate', resource: 'conversation', id, segment_id: '22222222-2222-4222-8222-222222222222', segment_version: 2, visible_message_id: 'new-current-marker' });
    }, sessionId);
    await expect.poll(() => currentReads).toBeGreaterThan(reads);
    await expect(target()).toHaveAttribute('data-entry-id', second.id);
    await expect(page.getByTestId('activation-index')).toContainText('segment 2 (exact selection)');
    await page.goBack(); // segment 2 without entry
    await page.goBack(); // exact segment 1 marker
    await expect(target()).toHaveAttribute('data-entry-id', first.id);
    expect(new URL(page.url()).searchParams.get('entry')).toBe(first.id);
    await screenshot(page, testInfo, `activation-${global ? 'global' : 'card'}-exact.png`);
    expect(rest.unknown).toEqual([]);
  });
}

test('exact call and result rows retain focus through direct/reload/change/Back and fail closed', async ({ page }, testInfo) => {
  const rest = await setup(page);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const opaqueSource = ' opaque "[] # % grouped call ';
  const opaque = `22222222-2222-4222-8222-222222222222:tool-call:${opaqueSource}`;
  const standalone = '11111111-1111-4111-8111-111111111111:tool-call:synthetic-standalone-call';
  const entries = [
    ...callRows('synthetic-standalone-call', 'r-assistant-11111111111141118111111111111111', 1, 'custom_probe'),
    ...callRows('group-first', 'r-assistant-22222222222242228222222222222222', 2),
    ...callRows(opaqueSource, 'r-assistant-22222222222242228222222222222222', 3),
    ...callRows('unrelated-first', 'r-assistant-33333333333343338333333333333333', 4),
    ...callRows('unrelated-second', 'r-assistant-33333333333343338333333333333333', 5),
  ];
  let exactReads = 0;
  let currentReads = 0;
  await page.route('**/api/agents/*/conversation**', async (route) => {
    const url = new URL(route.request().url());
    if (decodeURIComponent(url.pathname.split('/')[3]!) !== executor) return route.fallback();
    if (url.pathname.endsWith('/versions/1')) {
      exactReads++;
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(parseOperatorResponse('agents.conversationVersions.get', 200, {
        session_id: executor, version: 1, entry_id: '11111111-1111-4111-8111-111111111111', published_at: now, segment_context: null, entries,
      })) });
    }
    if (url.pathname.endsWith('/versions')) return route.fallback();
    currentReads++;
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(parseOperatorResponse('agents.conversation', 200, {
      session_id: executor, segment_id: '22222222-2222-4222-8222-222222222222', segment_version: 2,
      segment_context: { ...retainedInstructionContext(executor), covered_through_message_id: entries.at(-1)!.id, protected_prompts: [] },
      entries: [], cursor: { segment_id: '22222222-2222-4222-8222-222222222222', segment_version: 2, message_id: null },
    })) });
  });
  const link = (entry: string, segment = '1') => `/agents/${encodeURIComponent(executor)}?segment=${segment}&entry=${encodeURIComponent(entry)}`;
  const chip = () => page.locator('.tool-chip .targeted-conversation-entry');
  const assertTarget = async (entry: string) => {
    await expect(chip()).toHaveAttribute('data-entry-id', entry);
    await expect(chip()).toBeVisible();
    await expect(chip()).toBeFocused();
    await expect(page.getByText(/requested conversation entry was not found/)).toHaveCount(0);
    await expect(chip().locator('h4').first()).toHaveText(entry.includes(':tool-result:') ? 'Result' : 'Request');
  };
  await page.goto(link(opaque));
  await assertTarget(opaque);
  await expect(page.locator('.tool-chip')).toHaveCount(5);
  await expect(page.locator('.tool-group-toggle')).toHaveCount(0);
  await page.reload();
  await assertTarget(opaque);
  await page.goto(link(standalone));
  await assertTarget(standalone);
  await expect(page.locator('.tool-group-body')).toHaveCount(0);
  await page.goBack();
  await assertTarget(opaque);
  await expect(page.locator('.tool-chip')).toHaveCount(5);
  const reads = currentReads;
  await page.evaluate((id) => window.__saivageWsFixture!.emit({ t: 'invalidate', resource: 'conversation', id, segment_id: '22222222-2222-4222-8222-222222222222', segment_version: 2, visible_message_id: 'background-update' }), executor);
  await expect.poll(() => currentReads).toBeGreaterThan(reads);
  await assertTarget(opaque);
  await screenshot(page, testInfo, 'exact-call-focused.png');
  const resultId = `22222222-2222-4222-8222-222222222222:tool-result:${opaqueSource}`;
  await page.goto(link(resultId));
  await assertTarget(resultId);
  const acceptedReads = exactReads;
  for (const segment of ['0', 'bad', '1.5', '9007199254740992']) {
    await page.goto(link(opaque, segment));
    await expect(page.getByText('Invalid segment selection')).toBeVisible();
    await expect(page.locator('.tool-chip, .tool-group-body')).toHaveCount(0);
    await expect(page.getByText(/requested conversation entry was not found/)).toHaveCount(0);
  }
  expect(exactReads).toBe(acceptedReads);
  expect(errors).toEqual([]);
  expect(rest.unknown).toEqual([]);
});

test('System Events shows scheduled restart evidence without replacement readiness', async ({ page }, testInfo) => {
  const rest = await setup(page);
  await page.route('**/api/events?**', async (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(parseOperatorResponse('events.list', 200, {
    events: [{ id: '11111111-1111-4111-8111-111111111111', timestamp: now, kind: 'operator_runtime_control', actor: 'operator', surface: 'operator_api', result: { operation: 'restart_server', outcome: 'restart_scheduled' } }], total: 1,
  })) }));
  await page.goto('/system');
  const events = page.getByRole('button', { name: 'Events', exact: true });
  await events.focus();
  await events.press('Enter');
  await expect(page.locator('.events-summary')).toHaveText('Restart scheduled — shutdown and replacement readiness not established');
  await expect(page.locator('.events-panel')).toContainText('pre-handler denials, thrown failures and transport loss have no promised row');
  await screenshot(page, testInfo, 'runtime-control-event.png');
  expect(rest.unknown).toEqual([]);
});

for (const scoped of [false, true]) {
  test(`Events paging through ${scoped ? 'card Evidence' : 'System Events'}`, async ({ page }) => {
    const rest = await setup(page);
    const event = (number: number) => ({
      id: `event-${number}`,
      kind: 'runtime_diagnostic',
      // Interior timestamps 61 and 62 are inverted; the panel must keep physical order.
      timestamp: new Date(Date.UTC(2026, 8, 28, 12, 0, number === 61 ? 62 : number === 62 ? 61 : number)).toISOString(),
      card_id: number === 3 || number === 104 ? 'card-b' : smokeCardId,
      error_message: `Retained event ${number}`,
    });
    const retained = Array.from({ length: 107 }, (_, index) => event(index + 1));
    const reads: OperatorApiQuery<'events.list'>[] = [];
    await page.route(/\/api\/events(?:\?.*)?$/, async (route) => {
      expect(route.request().method()).toBe('GET');
      const { searchParams } = new URL(route.request().url());
      const query = operatorApiContracts['events.list'].query.parse(Object.fromEntries(searchParams));
      const { selection, limit, offset = 0, card_id, kind } = query;
      reads.push({ ...query, offset });
      const matching = retained.filter((row) => (!card_id || row.card_id === card_id) && (!kind || row.kind === kind));
      const size = limit ?? 50;
      const events = selection === 'newest_tail' ? matching.slice(-size) : matching.slice(offset, offset + size);
      return route.fulfill({ json: parseOperatorResponse('events.list', 200, { events, total: matching.length }) });
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    if (scoped) {
      await page.goto(`/cards/${smokeCardId}`);
      await page.getByTestId('cockpit-facet-nav').getByRole('link', { name: 'Evidence', exact: true }).click();
      await expect(page).toHaveURL(`/cards/${smokeCardId}?facet=evidence`);
      await expect(page.getByTestId('facet-evidence')).toBeVisible();
    } else {
      await page.goto('/system');
      await page.getByRole('button', { name: 'Events', exact: true }).click();
      await expect(page).toHaveURL('/system?section=events');
    }

    const panel = page.getByTestId(scoped ? 'evidence-events' : 'system-events');
    await expect(panel).toBeVisible();
    const button = (name: string) => panel.getByRole('button', { name, exact: true });
    const older = button('Older page');
    const newer = button('Newer page');
    const tail = button('Return to newest events');
    const expectedReads: typeof reads = [];
    const expectPage = async (selection: 'newest_tail' | 'oldest_page', offset: number, first: number, last: number) => {
      const expected = retained.slice(first - 1, last).filter((row) => !scoped || row.card_id === smokeCardId);
      const rows = panel.getByTestId('events-list').locator('li');
      await expect(rows.locator('.events-summary')).toHaveText(expected.map((row) => row.error_message));
      await expect(rows.locator('.events-time')).toHaveCount(expected.length);
      expect(await rows.locator('.events-time').evaluateAll((times) => times.map((time) => time.getAttribute('title'))))
        .toEqual(expected.map((row) => row.timestamp));
      const coverage = selection === 'newest_tail' ? 'the newest events' : `retained page at offset ${offset}`;
      const scopeLabel = scoped ? `card ${smokeCardId}` : 'no card filter';
      const total = retained.length - (scoped ? 2 : 0);
      await expect(panel.locator('.events-toolbar .events-coverage')).toHaveText(
        `Showing ${coverage}: ${expected.length} of ${total} retained events · ${scopeLabel}`,
      );
      expectedReads.push({ selection, offset, limit: 50, ...(scoped ? { card_id: smokeCardId } : {}) });
      expect(reads).toStrictEqual(expectedReads);
    };

    await expectPage('newest_tail', 0, scoped ? 57 : 58, 107);
    await button('Browse from the oldest page').click();
    await expectPage('oldest_page', 0, 1, scoped ? 51 : 50);
    await expect(older).toBeDisabled();
    await newer.click();
    await expectPage('oldest_page', 50, scoped ? 52 : 51, scoped ? 101 : 100);
    await newer.click();
    await expectPage('oldest_page', 100, scoped ? 102 : 101, 107);
    await expect(newer).toBeDisabled();
    await expect(tail).toBeEnabled();
    await older.click();
    await expectPage('oldest_page', 50, scoped ? 52 : 51, scoped ? 101 : 100);
    retained.push(event(108));
    await tail.click();
    await expectPage('newest_tail', 0, scoped ? 58 : 59, 108);
    expect(rest.unknown).toEqual([]);
  });
}

test('diagnostic exact targets open at source position and retain truth through refresh and Back', async ({ page }, testInfo) => {
  const rest = await setup(page);
  const pair = callRows('diagnostic-pair', 'r-assistant-33333333333343338333333333333333', 0);
  const base = { session_id: executor, role: 'system', round_id: pair[0]!.round_id, message_index: 1, block_index: 0, timestamp: now };
  const diagnostics = [
    { ...base, id: 'issue-row', kind: 'model_issue', content: `Provider request rejected. ${'Technical error '.repeat(100)}FINAL-ISSUE-Z`, context_policy: { kind: 'structural', behavior: 'provider_failure' } },
    { ...base, id: 'repair-row', role: 'user', kind: 'model_repair', content: 'Return a valid required result. FINAL-DIRECTIVE-Z', context_policy: { kind: 'content', compactable: true } },
    { ...base, id: 'recovery-row', kind: 'model_recovered', content: MODEL_RECOVERY_NOTICE_TEXT, context_policy: { kind: 'structural', behavior: 'model_recovery_notice' } },
  ];
  let reads = 0;
  await page.route('**/api/agents/*/conversation**', async route => {
    const url = new URL(route.request().url());
    if (decodeURIComponent(url.pathname.split('/')[3]!) !== executor || url.pathname.endsWith('/versions')) return route.fallback();
    reads++;
    const entries = url.searchParams.has('since') ? [] : [pair[0]!, ...diagnostics, pair[1]!];
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(parseOperatorResponse('agents.conversation', 200, { session_id: executor, segment_id: '33333333-3333-4333-8333-333333333333', segment_version: 1, segment_context: null, entries, cursor: { segment_id: '33333333-3333-4333-8333-333333333333', segment_version: 1, message_id: pair[1]!.id } })) });
  });
  await page.goto(`/agents/${executor}`);
  const owner = page.locator('.conversation-reading-surface');
  await expect(owner.locator('.diagnostic-row')).toHaveCount(3);
  await expect(owner.locator('.diagnostic-row[open]')).toHaveCount(0);
  await expect(owner.locator('[data-entry-id="repair-row"] > details > summary')).toHaveText('Repair instruction recorded');
  await expect(owner.locator('[data-entry-id="recovery-row"] > details > summary')).toHaveText('Interrupted activation · effects uncertain');
  await owner.locator('.tool-chip-toggle').focus();
  for (const id of ['issue-row', 'repair-row', 'recovery-row']) {
    await page.keyboard.press('Tab');
    const diagnostic = owner.locator(`[data-entry-id="${id}"]`);
    const disclosure = diagnostic.locator(':scope > details');
    const summary = disclosure.locator(':scope > summary');
    await expect(summary).toBeFocused();
    expect(await summary.evaluate(el => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle === 'solid' && parseFloat(getComputedStyle(el).outlineWidth) >= 2)).toBe(true);
    await expect(diagnostic).toHaveAttribute('tabindex', '-1');
    await expect(disclosure).not.toHaveAttribute('open', '');
    await summary.press('Enter');
    await expect(disclosure).toHaveAttribute('open', '');
    await summary.press('Enter');
    await expect(disclosure).not.toHaveAttribute('open', '');
  }
  await page.screenshot({ path: testInfo.outputPath('diagnostics-closed.png') });
  await page.goto(`/agents/${executor}?entry=issue-row`);
  const issue = owner.locator('[data-entry-id="issue-row"]');
  await expect(issue).toBeFocused(); await expect(issue.locator(':scope > details')).toHaveAttribute('open', '');
  await expect(issue.locator('pre')).toHaveText(diagnostics[0]!.content);
  const prior = reads;
  await page.evaluate(id => window.__saivageWsFixture!.emit({ t: 'invalidate', resource: 'conversation', id, segment_id: '33333333-3333-4333-8333-333333333333', segment_version: 1, visible_message_id: 'refresh-observation' }), executor);
  await expect.poll(() => reads).toBeGreaterThan(prior);
  await expect(issue.locator(':scope > details')).toHaveAttribute('open', '');
  await page.goto(`/agents/${executor}?entry=recovery-row`);
  await expect(owner.locator('[data-entry-id="recovery-row"]')).toBeFocused();
  await page.goBack(); await expect(issue).toBeFocused();
  await page.reload(); await expect(issue).toBeFocused();
  expect(await owner.evaluate(el => [...el.querySelectorAll<HTMLElement>('*')].filter(child => ['auto', 'scroll'].includes(getComputedStyle(child).overflowY) && child.scrollHeight > child.clientHeight + 1).length)).toBe(0);
  await page.screenshot({ path: testInfo.outputPath('diagnostics-expanded.png') });
  expect(rest.unknown).toEqual([]);
});
