import { expect, test, type Locator, type Page, type Response } from '@playwright/test';
import { parseOperatorResponse } from '../../../src/contracts/operator-api.js';
import { installOperatorRestRoutes, publicToolPolicies, retainedInstructionContext, smokeCardId } from './fixtures/operator-rest-fixtures.js';
import { assertPreviewRequestFailures, observePreviewRequestFailures, seedTokenBeforeNavigation } from './fixtures/operator-preview-sync.js';
import { installOperatorWebSocketShim } from './fixtures/operator-websocket-shim.js';

const card = `agent:executor:${smokeCardId}`;
const analyst = 'agent:analyst:global';
const globalSession = 'agent:oversight:global';
const now = '2026-10-10T00:00:00.000Z';
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const path = (session: string) => `/agents/${encodeURIComponent(session)}`;
const summary = `${'Historical <context> & repeated text.\n'.repeat(160)}SUMMARY-END`;
const instruction = `${'Keep <literal> text intact.\n'.repeat(120)}INSTRUCTION-END`;
const boundary = '.selected-context[data-compaction-version]';
const physical = '[data-entry-id]:not(.inherited-notice)';
const older = '.history-edge button';

function message(session: string, id: string, n: number, content = 'Repeated text. '.repeat(12)) {
  return { session_id: session, id, role: 'assistant', kind: 'text', timestamp: now, content,
    context_policy: { kind: 'content', compactable: true }, message_index: 0, block_index: 0,
    round_id: `r-assistant-${uuid(n).replaceAll('-', '')}` };
}

function batch(session: string, version: number) {
  const input = uuid(1000 + version);
  const base = { ...message(session, '', 1000 + version), tool: 'read', tool_call_id: 'same' };
  return [
    ...Array.from({ length: 12 }, (_, i) => message(session, `m${version}-${i}`, version * 20 + i)),
    { ...base, id: `${input}:tool-call:same`, kind: 'tool_call', context_policy: publicToolPolicies.call,
      content: JSON.stringify({ role: 'assistant', tool_calls: [{ id: 'same', type: 'function',
        function: { name: 'read', arguments: JSON.stringify({ path: 'README.md' }) } }] }) },
    { ...base, id: `${input}:tool-result:same`, role: 'tool', kind: 'tool_result', block_index: 1,
      context_policy: publicToolPolicies.result, content: JSON.stringify({ success: true, data: 'Repeated result.' }) },
  ];
}

type Row = { id: string };
function segment(session: string, version: number, entries: Row[], context: unknown) {
  return parseOperatorResponse('agents.conversationVersions.get', 200, {
    session_id: session, entry_id: uuid(version), version, published_at: now, entries, segment_context: context,
  });
}
type Segment = ReturnType<typeof segment>;

function successor(previous: Segment, keep: number, appended: Row[], protectedPrompts: unknown[] = []) {
  const { session_id, version, entries } = previous;
  const end = entries.length - keep;
  return segment(session_id, version + 1, [...entries.slice(end), ...appended], {
    ...retainedInstructionContext(session_id), source_version: version,
    covered_through_message_id: entries[end - 1]!.id,
    timeline: { source_segment_id: previous.entry_id, retained_entry_count: keep, notice_ids: [] },
    protected_prompts: protectedPrompts, summary_text: summary,
    continuation: keep ? { kind: 'inherited_open_round', activation: { marker_id: 'initial-activation', input_id: uuid(500) },
      active_segment_kind: 'initial' } : { kind: 'between_rounds' },
  });
}

function generations(session: string) {
  const prompt = retainedInstructionContext(session).protected_prompts[0]!;
  prompt.message.content = instruction;
  const activation = {
    ...message(session, 'initial-activation', 500), kind: 'activity', role: 'system',
    round_id: `r-pre-${uuid(500).replaceAll('-', '')}`,
    context_policy: { kind: 'structural', behavior: 'activation_boundary' },
    content: JSON.stringify({ event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' },
      agent_name: 'executor', card_id: smokeCardId, input_id: uuid(500), timestamp: now }),
  };
  const first = [activation, prompt.message, message(session, 'first', 1), ...batch(session, 1)];
  const pages = [segment(session, 1, first, null)];
  const order = first.map(row => row.id);
  for (let version = 2; version <= 21; version++) {
    const rows = batch(session, version);
    // Repeated carry crosses earlier boundaries, with a complete cutoff every fifth page.
    const keep = version === 2 ? 10 : version === 3 ? 18 : [0, 10, 18, 24, 28][version % 5]!;
    const previous = pages.at(-1)!;
    pages.push(successor(previous, keep, rows, [prompt]));
    order.push(`|${version}|`, ...rows.map(row => row.id));
  }
  return { pages, order };
}

function gate() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}

async function preview(page: Page, baseURL: string, pages: Segment[], initial = pages.at(-1)!) {
  const id = initial.session_id;
  const endpoint = `/api/agents/${id}/conversation`;
  const failures = observePreviewRequestFailures(page, baseURL);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await seedTokenBeforeNavigation(page, 'synthetic-compaction');
  await installOperatorWebSocketShim(page);
  const rest = await installOperatorRestRoutes(page);
  const history: number[] = [];
  const cursors: (string | null)[] = [];
  const completed: number[] = [];
  let live = initial;
  const hold = new Map<number | 'current', Promise<void>>();
  await page.route(url => decodeURIComponent(url.pathname).startsWith(endpoint), async route => {
    const url = new URL(route.request().url());
    const suffix = decodeURIComponent(url.pathname).slice(endpoint.length);
    if (route.request().method() !== 'GET') return route.fallback();
    if (suffix === '/versions') {
      const versions = pages.slice(0, live.version).map(({ entry_id, version, published_at, segment_context }) => ({
        entry_id, version, published_at, genesis_kind: segment_context ? 'compacted' : 'ordinary',
        source_version: segment_context?.source_version ?? null,
      }));
      return route.fulfill({ json: parseOperatorResponse('agents.conversationVersions.list', 200,
        { session_id: id, versions, total: versions.length }) });
    }
    if (suffix) {
      const version = Number(/^\/versions\/(\d+)$/.exec(suffix)?.[1]);
      const selected = pages[version - 1];
      if (!selected || version > live.version) {
        errors.push(`Unexpected history request ${suffix}`);
        return route.abort();
      }
      history.push(version);
      await hold.get(version);
      await route.fulfill({ json: selected });
      completed.push(version);
      return;
    }
    const since = url.searchParams.get('since');
    cursors.push(since);
    const index = live.entries.findIndex(entry => entry.id === since);
    if (since !== null && index < 0) errors.push('Cursor absent from current page');
    const identity = { segment_id: live.entry_id, segment_version: live.version };
    await hold.get('current');
    return route.fulfill({ json: parseOperatorResponse('agents.conversation', 200, {
      session_id: id, ...identity, segment_context: live.segment_context, entries: live.entries.slice(index + 1),
      cursor: { ...identity, message_id: live.entries.at(-1)?.id ?? null },
    }) });
  });
  return {
    history, cursors, hold, completed,
    async publish(next: Segment) {
      live = next;
      pages[live.version - 1] = live;
      await page.evaluate(frame => window.__saivageWsFixture!.emit(frame), {
        t: 'invalidate', resource: 'conversation', id, segment_id: live.entry_id,
        segment_version: live.version, visible_message_id: live.entries.at(-1)?.id ?? null,
      });
    },
    check() {
      expect(errors).toEqual([]);
      expect(rest.unknown).toEqual([]);
      assertPreviewRequestFailures(failures);
    },
  };
}

function append(source: Segment, row: Row) {
  return segment(source.session_id, source.version, [...source.entries, row], source.segment_context);
}
function orderOf(pane: Locator) {
  return pane.locator(`${physical}, ${boundary}`).evaluateAll(nodes =>
    nodes.map(node => node.getAttribute('data-entry-id') ?? `|${node.getAttribute('data-compaction-version')}|`));
}
const gap = (pane: Locator) => pane.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight);
const offset = (row: Locator) => row.evaluate(el =>
  el.getBoundingClientRect().top - el.closest('.conv-rounds')!.getBoundingClientRect().top);
async function stay(row: Locator, before: number) {
  await expect.poll(async () => Math.abs(await offset(row) - before)).toBeLessThanOrEqual(1);
}
async function position(row: Locator) {
  await row.evaluate(el => {
    const pane = el.closest('.conv-rounds')!;
    pane.scrollTop += el.getBoundingClientRect().top - pane.getBoundingClientRect().top - 40;
    pane.dispatchEvent(new Event('scroll'));
  });
  await expect(row).toBeInViewport();
  return offset(row);
}

async function paint(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
}

async function expandedReader(page: Page, fixture: Awaited<ReturnType<typeof preview>>, isolateShell = false) {
  const pane = page.locator('.conv-rounds');
  const last = pane.locator(`${boundary}[data-compaction-version="21"]`);
  const line = last.locator(':scope > summary');
  const responses: string[] = [];
  const recordResponse = (response: Response) => {
    const url = decodeURIComponent(new URL(response.url()).pathname);
    if (url === `/api/cards/${smokeCardId}`) responses.push('card');
    if (url === `/api/cards/${smokeCardId}/agent-sessions`) responses.push('rail');
    if (url.startsWith('/api/workflows/') && url.endsWith('/presentation')) responses.push('workflow');
    if (url === `/api/agents/${card}`) responses.push('session');
    if (url === `/api/agents/${card}/conversation`) responses.push('conversation');
  };
  page.on('response', recordResponse);
  let stage = 'navigation';
  const initial = isolateShell ? gate() : null;
  try {
    if (initial) {
      fixture.hold.set('current', initial.wait);
      try {
        await page.goto(path(card));
        stage = 'shell before initial response';
        await expect.poll(() => fixture.cursors).toEqual([null]);
        const rail = page.locator('.participant-rail');
        const selected = rail.locator('.rail-session.selected');
        await expect(selected.locator('.rail-session-identity')).toHaveText(card);
        const group = rail.locator('.rail-group').filter({ has: page.locator('.rail-session.selected') });
        await expect(group.locator('.rail-node-label .mono')).toHaveText('execute');
        await expect(page.locator('.focused-reader .conv-header h2')).toHaveText('executor');
        await paint(page);
        expect(fixture.cursors).toEqual([null]);
        expect(await pane.locator(boundary).count()).toBe(0);
        expect(fixture.history).toEqual([]);
      } finally {
        fixture.hold.delete('current');
        initial.release();
      }
    } else {
      await page.goto(path(card));
    }
    stage = 'closed compaction';
    await expect(line).toHaveText('Compaction');
    await expect(last).not.toHaveAttribute('open', '');
    stage = 'automatic bottom';
    await expect.poll(() => gap(pane)).toBeLessThanOrEqual(1);
    expect(fixture.history).toEqual([]);
    if (isolateShell) {
      stage = 'unassisted bottom after paint';
      await paint(page);
      await expect(pane).toBeVisible();
      expect(await pane.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
      expect(await page.locator('.conv-jump-latest').count()).toBe(0);
      expect(await gap(pane)).toBeLessThanOrEqual(1);
      expect(fixture.history).toEqual([]);
    }
    stage = 'expand compaction and instructions';
    const before = await position(line);
    await line.click();
    await expect(line).toBeFocused();
    await stay(line, before);
    await expect(last).toContainText('inherited open round');
    expect(await last.getByTestId('compacted-summary').locator('pre').textContent()).toBe(summary);
    await line.press('Space');
    await expect(last).not.toHaveAttribute('open', '');
    await stay(line, before);
    await line.press('Enter');
    await expect(line).toBeFocused();
    await stay(line, before);
    const protectedContext = last.getByTestId('retained-instruction-context');
    await protectedContext.locator(':scope > summary').click();
    await protectedContext.locator('li summary').click();
    expect(await protectedContext.locator('li pre').last().textContent()).toBe(instruction);
    expect(await pane.evaluate(el => [...el.querySelectorAll('.conversation-timeline, .round-card, .selected-context, .selected-context pre')]
      .filter(node => /auto|scroll/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight + 1).length)).toBe(0);
    return { pane, last, protectedContext };
  } catch (error) {
    const geometry = await page.evaluate(() => {
      const pane = document.querySelector('.conv-rounds');
      const bounds = (selector: string) => document.querySelector(selector)?.getBoundingClientRect().toJSON();
      return {
        clientHeight: pane?.clientHeight, scrollHeight: pane?.scrollHeight, scrollTop: pane?.scrollTop,
        rail: bounds('.participant-rail'), header: bounds('.conv-header'), jump: !!document.querySelector('.conv-jump-latest'),
      };
    });
    console.error('Reader setup failed', { stage, responses, geometry });
    throw error;
  } finally {
    page.off('response', recordResponse);
  }
}

for (const width of [1440, 390]) {
  test(`reads twenty overlapping compactions on demand at ${width}px`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: 844 });
    const { pages, order } = generations(card);
    const fixture = await preview(page, baseURL!, pages);
    const { pane, last, protectedContext } = await expandedReader(page, fixture);

    const pending = gate();
    fixture.hold.set(20, pending.wait);
    await pane.evaluate(el => { el.scrollTop = 0; el.dispatchEvent(new Event('scroll')); });
    await expect(pane.locator('.history-edge')).toContainText('Loading');
    await expect.poll(() => fixture.history).toEqual([20]);
    const anchor = pane.locator('[data-entry-id="m21-3"]');
    const atSettlement = await position(anchor);
    const tail = pages.at(-1)!;
    const updated = append(tail, message(card, 'arrival', 900));
    fixture.hold.set('current', pending.wait);
    await fixture.publish(updated);
    await expect.poll(() => fixture.cursors.at(-1)).toBe(tail.entries.at(-1)!.id);
    pending.release();
    await expect(pane.locator(boundary)).toHaveCount(2);
    await expect(pane.locator('[data-entry-id="arrival"]')).toHaveCount(1);
    await stay(anchor, atSettlement);
    await expect(last).toHaveAttribute('open', '');
    await expect(protectedContext).toHaveAttribute('open', '');
    const jump = page.locator('.conv-header .conv-jump-latest');
    await expect(jump).toHaveText('Jump to latest · 1 new');
    await jump.click();
    await expect.poll(() => gap(pane)).toBeLessThanOrEqual(1);
    await fixture.publish(append(updated, message(card, 'follow', 901)));
    await expect(pane.locator('[data-entry-id="follow"]')).toBeInViewport();
    await expect.poll(() => gap(pane)).toBeLessThanOrEqual(1);
    await expect(jump).toHaveCount(0);

    for (let v = 19; v >= 1; v--) {
      // Avoid scrolling to the button (a second, independent demand).
      await pane.locator(older).evaluate((button: HTMLButtonElement) => button.click());
      await expect(pane.locator('.history-edge')).toHaveCount(v === 1 ? 0 : 1);
      if (v !== 1) await expect(pane.locator(older)).toHaveText('Load older messages');
      expect(fixture.history).toEqual(Array.from({ length: 21 - v }, (_, i) => 20 - i));
    }
    await expect(pane.locator('[data-entry-id="initial-activation"]')).toHaveCount(1);
    await expect(pane.locator(boundary)).toHaveCount(20);
    await expect(pane.locator('.tool-chip-toggle')).toHaveCount(21);
    await pane.locator('.tool-chip-toggle').evaluateAll(nodes => nodes.forEach(node => (node as HTMLButtonElement).click()));
    await expect(pane.locator('.tool-result')).toHaveCount(21);
    expect(await orderOf(pane)).toEqual([...order, 'arrival', 'follow']);
    await expect(last).toHaveAttribute('open', '');
    await last.getByRole('link', { name: 'Inspect source segment 20' }).click();
    await expect(pane).toContainText('Conversation · exact segment 20');
    await expect(pane.locator('.history-edge')).toHaveCount(0);
    await expect(pane.locator(boundary)).toHaveCount(0);
    await page.reload();
    await expect(pane).toContainText('Conversation · exact segment 20');
    await page.goBack();
    await expect(pane).toContainText('Conversation · current segment 21');
    await expect(pane.locator(boundary)).toHaveCount(1);
    fixture.check();
  });
}

async function checkNarrowCue(cue: Locator) {
  const layout = await cue.evaluate(el => {
    const section = el.closest('.segment-context')!;
    const pane = section.closest('.conv-rounds')!;
    const label = [...section.querySelector('strong')!.getClientRects()];
    const disclosure = section.querySelector('summary')!.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(el);
    const text = [...range.getClientRects()];
    return {
      wrapped: text.some(rect => rect.top >= label[0]!.bottom),
      overlaps: text.some(rect => [...label, disclosure].some(other =>
        rect.left < other.right && rect.right > other.left && rect.top < other.bottom && rect.bottom > other.top)),
      paneOverflow: pane.scrollWidth - pane.clientWidth,
      sectionOverflow: section.scrollWidth - section.clientWidth,
    };
  });
  expect(layout).toEqual({ wrapped: true, overlaps: false, paneOverflow: 0, sectionOverflow: 0 });
}

for (const width of [1440, 390]) {
  for (const first of ['history', 'live']) {
    test(`held refresh across prepend: ${first} first at ${width}px`, async ({ page, baseURL }) => {
      await page.setViewportSize({ width, height: 844 });
      const { pages } = generations(card);
      const fixture = await preview(page, baseURL!, pages);
      const { pane, last, protectedContext } = await expandedReader(page, fixture, width === 390);
      const history = gate();
      const live = gate();
      fixture.hold.set(20, history.wait);
      try {
        await pane.evaluate(el => { el.scrollTop = 0; el.dispatchEvent(new Event('scroll')); });
        const edge = pane.locator('.history-edge');
        await expect(edge).toHaveText('Loading earlier history…');
        await expect.poll(() => fixture.history).toEqual([20]);
        const anchor = pane.locator('[data-entry-id="m21-3"]');
        const atSettlement = await position(anchor);
        const orientation = pane.locator('section.segment-context').filter({ hasText: 'Conversation · current segment 21' });
        const status = orientation.getByRole('status');
        const cue = status.locator('span');
        const messageText = 'Refreshing conversation…';
        async function sample(stage: string, joined: boolean, refresh: 'idle' | 'pending' | 'arrived') {
          const refreshing = refresh === 'pending';
          await expect(pane.locator(boundary)).toHaveCount(joined ? 2 : 1);
          await expect(edge).toHaveText(joined ? 'Load older messages' : 'Loading earlier history…');
          await expect(pane.locator('[data-entry-id="arrival"]')).toHaveCount(refresh === 'arrived' ? 1 : 0);
          await expect(cue).toHaveText(messageText);
          await expect(cue).toBeVisible({ visible: refreshing });
          const accessible = await status.ariaSnapshot();
          expect(accessible.includes(messageText), stage).toBe(refreshing);
          await paint(page);
          const measurement = await anchor.evaluate(el => {
            const pane = el.closest('.conv-rounds')!;
            const top = pane.getBoundingClientRect().top;
            return {
              offset: el.getBoundingClientRect().top - top,
              origin: pane.querySelector('.conversation-timeline')!.getBoundingClientRect().top - top + pane.scrollTop,
            };
          });
          return { stage, ...measurement };
        }

        const before = await sample('before publish', false, 'idle');
        const tail = pages.at(-1)!;
        fixture.hold.set('current', live.wait);
        await fixture.publish(append(tail, message(card, 'arrival', 900)));
        await expect.poll(() => fixture.cursors.at(-1)).toBe(tail.entries.at(-1)!.id);
        const held = await sample('both held', false, 'pending');
        if (width === 390) await checkNarrowCue(cue);

        const historyFirst = first === 'history';
        (historyFirst ? history : live).release();
        const partial = await sample(`${first} rendered`, historyFirst, historyFirst ? 'pending' : 'arrived');
        (historyFirst ? live : history).release();
        const settled = await sample('both settled', true, 'arrived');
        for (const point of [before, held, partial, settled]) {
          expect(Math.abs(point.offset - atSettlement), point.stage).toBeLessThanOrEqual(1);
        }
        expect(held.origin).toBe(before.origin);
        if (historyFirst) expect(settled.origin).toBe(partial.origin);
        else expect(partial.origin).toBe(held.origin);
        await stay(anchor, atSettlement);
        await expect(pane.locator(`${boundary}[data-compaction-version="20"]`)).toHaveCount(1);
        await expect(last).toHaveAttribute('open', '');
        await expect(protectedContext).toHaveAttribute('open', '');
        await expect(protectedContext.locator('li > details')).toHaveAttribute('open', '');
        await expect(page.locator('.conv-header .conv-jump-latest')).toHaveText('Jump to latest · 1 new');
        expect(fixture.history).toEqual([20]);
        fixture.check();
      } finally {
        history.release();
        live.release();
      }
    });
  }
}

async function navigate(page: Page, query: string) {
  await page.evaluate(search => {
    window.history.pushState({}, '', search);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, query);
}

test('a complete cached predecessor preserves a carried anchor without a history request', async ({ page, baseURL }) => {
  const first = segment(card, 1, Array.from({ length: 60 }, (_, i) => message(card, `row-${i}`, i + 1)), null);
  const fixture = await preview(page, baseURL!, [first]);
  const pane = page.locator('.conv-rounds');
  await page.goto(path(card));
  const carried = pane.locator('[data-entry-id="row-31"]');
  const top = await position(carried);
  await fixture.publish(successor(first, 40, [message(card, 'after', 61)]));
  await expect(pane.locator(boundary)).toHaveCount(1);
  await expect(pane.locator('.history-edge')).toHaveCount(0);
  await stay(carried, top);
  expect(await orderOf(pane)).toEqual([...first.entries.map(row => row.id), '|2|', 'after']);
  expect(fixture.history).toEqual([]);
  await expect(page.locator('.conv-jump-latest')).toHaveText('Jump to latest');
  fixture.check();
});

for (const depart of [false, true]) {
  test(`live successor does not wait for missing final append; depart=${depart}`, async ({ page, baseURL }) => {
    const session = globalSession;
    const rows = [...'ABCDE'].map((id, i) => message(session, id, i + 1, `${id} ` + 'Repeated text. '.repeat(240)));
    const initial = segment(session, 1, rows.slice(0, 2), null);
    const complete = append(initial, rows[2]!);
    const next = successor(complete, 2, [rows[3]!]);
    const fixture = await preview(page, baseURL!, [complete], initial);
    const pending = gate();
    fixture.hold.set(1, pending.wait);
    const pane = page.locator('.conv-rounds');
    await page.goto(path(session));
    await expect.poll(() => orderOf(pane)).toEqual(['A', 'B']);
    await expect.poll(() => gap(pane)).toBeLessThanOrEqual(1);
    await fixture.publish(next);
    await expect(pane.locator('.history-edge')).toContainText('Loading');
    await expect.poll(() => fixture.history).toEqual([1]);
    expect(await orderOf(pane)).toEqual(['B', 'C', '|2|', 'D']);
    await expect(pane.locator('[data-entry-id="D"]')).toBeInViewport();
    await expect.poll(() => gap(pane)).toBeLessThanOrEqual(1);
    const withE = append(next, rows[4]!);
    await fixture.publish(withE);
    await expect(pane.locator('[data-entry-id="E"]')).toBeInViewport();
    await expect.poll(() => gap(pane)).toBeLessThanOrEqual(1);
    expect(fixture.cursors.at(-1)).toBe('D');
    await navigate(page, '?entry=A');
    await expect(pane).toContainText('not found in the current segment');
    await navigate(page, '?entry=D');
    const target = pane.locator('[data-entry-id="D"].targeted-conversation-entry');
    await expect(target).toBeFocused();
    const top = await offset(target);
    if (depart) {
      await navigate(page, '?segment=2');
      await expect(pane).toContainText('Conversation · exact segment 2');
      pending.release();
      await expect.poll(() => fixture.completed).toEqual([2, 1]);
      await expect(pane.locator('.history-edge')).toHaveCount(0);
      expect(await orderOf(pane)).toEqual(['B', 'C', 'D', 'E']);
      expect(fixture.history).toEqual([1, 2]);
    } else {
      pending.release();
      await expect.poll(() => orderOf(pane)).toEqual(['A', 'B', 'C', '|2|', 'D', 'E']);
      await expect(target).toBeFocused();
      await stay(target, top);
      await expect(page.locator('.conv-jump-latest')).toHaveText('Jump to latest');
      await fixture.publish(append(withE, message(session, 'F', 6)));
      await expect(pane.locator('[data-entry-id="F"]')).toHaveCount(1);
      expect(fixture.cursors.at(-1)).toBe('E');
      await expect(page.locator('.conv-jump-latest')).toHaveText('Jump to latest · 1 new');
      expect(fixture.history).toEqual([1]);
    }
    fixture.check();
  });
}

for (const chat of [true, false]) {
  test(`context-only current page in ${chat ? 'Analyst' : 'System'}`, async ({ page, baseURL }) => {
    const session = chat ? analyst : card;
    const source = segment(session, 1, [message(session, 'original', 1)], null);
    const fixture = await preview(page, baseURL!, [source, successor(source, 0, [])]);
    await page.goto(chat ? '/dashboard' : '/system?section=participants');
    if (!chat) await page.locator('.agent-debug-session').filter({ hasText: session }).click();
    const pane = chat ? page.getByTestId('chat-scroll-container') : page.locator('.agent-debug-conversation');
    const line = pane.locator(`${boundary} > summary`);
    await expect(line).toHaveText('Compaction');
    expect(fixture.history).toEqual([]);
    await pane.locator(older).click();
    await expect.poll(() => orderOf(pane)).toEqual(['original', '|2|']);
    expect(fixture.history).toEqual([1]);
    await line.click();
    await expect(pane.locator('.carried-entries > summary')).toHaveText('Retained entries (0)');
    fixture.check();
  });
}
