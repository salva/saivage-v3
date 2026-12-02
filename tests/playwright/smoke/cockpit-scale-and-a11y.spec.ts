import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { parseOperatorResponse } from '../../../src/contracts/operator-api.js';
import { cardRecords, installOperatorRestRoutes, smokeServerAvailability } from './fixtures/operator-rest-fixtures.js';
import { installOperatorWebSocketShim } from './fixtures/operator-websocket-shim.js';

const token = 'synthetic-cockpit-scale-token';
const now = '2026-09-24T12:00:00.000Z';

function segment(index: number): string {
  let value = index;
  let output = '';
  while (value > 0) { value -= 1; output = String.fromCharCode(97 + (value % 26)) + output; value = Math.floor(value / 26); }
  return output;
}

const CHAIN_DEPTH = 12;
const WIDE_CHILDREN = 280;
const BULK_PARENTS = 20;
const BULK_CHILDREN = 60;

const chainIds = ['card-da'];
for (let level = 1; level < CHAIN_DEPTH; level += 1) chainIds.push(`${chainIds[level - 1]}-a`);
const deepLeafId = chainIds[CHAIN_DEPTH - 1]!;
const deepParentId = chainIds[CHAIN_DEPTH - 2]!;
const wideId = 'card-w';
const wideChildIds = Array.from({ length: WIDE_CHILDREN }, (_, index) => `card-w-${segment(index + 1)}`);
const bulkParentIds = Array.from({ length: BULK_PARENTS }, (_, index) => `card-p${segment(index + 1)}`);
const bulkChildIds = bulkParentIds.flatMap((parent) => Array.from({ length: BULK_CHILDREN }, (_, index) => `${parent}-${segment(index + 1)}`));

function hierarchyEntry(id: string, title: string, status: string, permitted: boolean) {
  return { id, type: id === 'project' ? 'project' : id.startsWith('card-p') && bulkParentIds.includes(id) ? 'goal' : 'code', title, status, permitted_child_types: permitted ? ['code'] as const : [] as const };
}

const childrenByParent = new Map<string, Array<ReturnType<typeof hierarchyEntry>>>();
childrenByParent.set('project', [
  hierarchyEntry(chainIds[0]!, 'Deep chain root', 'backlog', true),
  hierarchyEntry(wideId, 'Wide sibling parent', 'backlog', true),
  ...bulkParentIds.map((id, index) => hierarchyEntry(id, `Bulk parent ${index + 1}`, 'backlog', true)),
]);
chainIds.forEach((id, level) => {
  childrenByParent.set(id, level < chainIds.length - 1
    ? [hierarchyEntry(chainIds[level + 1]!, level + 2 === CHAIN_DEPTH ? 'Deep leaf current work' : `Deep level ${level + 2}`, 'running', level + 2 < CHAIN_DEPTH)]
    : []);
});
childrenByParent.set(wideId, wideChildIds.map((id, index) => hierarchyEntry(id, `Wide child ${index + 1}`, 'backlog', false)));
bulkParentIds.forEach((parent, parentIndex) => {
  childrenByParent.set(parent, Array.from({ length: BULK_CHILDREN }, (_, index) => hierarchyEntry(`${parent}-${segment(index + 1)}`, `Bulk ${parentIndex + 1}.${index + 1}`, 'backlog', false)));
});

const totalCards = 1 + chainIds.length + 1 + wideChildIds.length + bulkParentIds.length + bulkChildIds.length;

function detailProjection(id: string, title: string) {
  return {
    source: { mode: 'off', facts: null },
    head_id: '11111111-1111-4111-8111-111111111111',
    id,
    type: id === 'project' ? 'project' : 'code',
    title,
    lifecycle: { status: id === deepLeafId ? 'running' : 'backlog', result: null, error: null, completed_at: null },
    created_at: now,
    updated_at: now,
    allowedActions: [] as string[],
    version_seq: 1,
  };
}

const titles = new Map<string, string>();
for (const [parent, children] of childrenByParent) for (const child of children) titles.set(child.id, child.title);
titles.set('project', 'Scale fixture project');
titles.set(deepLeafId, 'Deep leaf current work');

async function json(route: Route, payload: unknown, status = 200) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
}

async function installScaleFixture(page: Page) {
  const childrenReads: string[] = [];
  const failingChildren = new Set<string>();
  await page.route('**/api/state', (route) => json(route, parseOperatorResponse('runtime.getState', 200, {
    projectId: 'project',
    runtime: { status: 'running', project_id: 'project', pid: 4242, started_at: now, current_card_id: deepLeafId, updated_at: now },
    serverAvailability: smokeServerAvailability,
  })));
  await page.route('**/api/runtime/status', (route) => json(route, parseOperatorResponse('runtime.status', 200, {
    runtime: 'running',
    currentCardId: deepLeafId,
    started_at: now,
    pid: 4242,
    actorRuntime: { pauseMode: 'running', cards: [{ cardId: deepLeafId, actorState: 'running', processState: { cardType: 'code', stateId: 'node:execute', kind: 'node', nodeId: 'execute', executionOrdinal: 0 } }] },
    oversight: { agent_name: 'oversight', session_id: 'agent:oversight:global', enabled: true, eligible: true, eligibility_reason: null, state: 'waiting', remaining_wait_ms: 7_200_000, last_attempt: null, last_successful_at: null, service_epoch: now },
    restart_server_available: false,
    serverAvailability: smokeServerAvailability,
  })));
  await page.route('**/api/cards/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() !== 'GET') return route.fallback();
    const childrenMatch = url.pathname.match(/^\/api\/cards\/([^/]+)\/children$/);
    if (childrenMatch) {
      const parentId = decodeURIComponent(childrenMatch[1]!);
      childrenReads.push(parentId);
      if (failingChildren.has(parentId)) {
        return json(route, parseOperatorResponse('cards.children', 500, { error: 'InternalServerError', message: 'Internal server error' }), 500);
      }
      const children = childrenByParent.get(parentId);
      if (!children) return json(route, { error: 'Card not found', cardId: parentId }, 404);
      return json(route, parseOperatorResponse('cards.children', 200, {
        parent: hierarchyEntry(parentId, titles.get(parentId) ?? parentId, 'backlog', children.length > 0 || parentId === 'project'),
        children,
      }));
    }
    const agentSessionsMatch = url.pathname.match(/^\/api\/cards\/([^/]+)\/agent-sessions$/);
    if (agentSessionsMatch) {
      return json(route, parseOperatorResponse('agents.cardSessions', 200, { card_id: decodeURIComponent(agentSessionsMatch[1]!), sessions: [] }));
    }
    const recordsMatch = url.pathname.match(/^\/api\/cards\/([^/]+)\/records$/);
    if (recordsMatch) {
      return json(route, parseOperatorResponse('cards.records.list', 200, { card_id: decodeURIComponent(recordsMatch[1]!), records: cardRecords }));
    }
    const recordMatch = url.pathname.match(/^\/api\/cards\/([^/]+)\/records\/([^/]+)$/);
    if (recordMatch) {
      const cardId = decodeURIComponent(recordMatch[1]!);
      const name = decodeURIComponent(recordMatch[2]!);
      if (!cardRecords.some((descriptor) => descriptor.name === name)) return route.fallback();
      const content = name === 'brief.md' ? 'Exercise the synthetic scale fixture.' : 'Scale fixture work is in progress.';
      return json(route, parseOperatorResponse('cards.records.get', 200, {
        card_id: cardId,
        record: {
          head_id: '11111111-1111-4111-8111-111111111111',
          name,
          revision: 1,
          current_url: `record:///${name}?card=${cardId}`,
          accepted_version_url: `record:///${name}?card=${cardId}&v=1`,
          state: 'closed',
          accepted: {
            source_version: 1,
            source_entry_id: '11111111-1111-4111-8111-111111111111',
            committed_at: now,
            author: name === 'brief.md' ? { kind: 'runtime', purpose: 'bootstrap' } : { kind: 'agent', agent: 'executor' },
            card_version_seq: 1,
            card_history_version: 1,
            card_history_entry_id: '11111111-1111-4111-8111-111111111111',
            content,
            content_sha256: 'a'.repeat(64),
            size_bytes: content.length,
          },
          draft: null,
          baseline: null, effective_content_source: 'accepted',
        },
      }));
    }
    const detailMatch = url.pathname.match(/^\/api\/cards\/([^/]+)$/);
    if (detailMatch) {
      const id = decodeURIComponent(detailMatch[1]!);
      return json(route, parseOperatorResponse('cards.get', 200, { card: detailProjection(id, titles.get(id) ?? id) }));
    }
    return route.fallback();
  });
  return { childrenReads, failingChildren };
}

test('cockpit orients and stays bounded on a 1,500+ card fixture with deep chain and wide siblings', async ({ page }) => {
  expect(totalCards).toBeGreaterThanOrEqual(1500);
  await page.addInitScript((value) => localStorage.setItem('saivage_api_token', value), token);
  await installOperatorWebSocketShim(page);
  const rest = await installOperatorRestRoutes(page);
  const { childrenReads } = await installScaleFixture(page);

  await page.goto('/');
  await expect(page.getByTestId('card-flow-title')).toHaveText('Deep leaf current work');
  await expect(page.getByTestId('cockpit-inspecting')).toContainText('Inspecting Deep leaf current work');
  await expect(page.getByTestId('card-flow-position')).toContainText(/execute|Observed/i);

  await expect.poll(() => childrenReads).toEqual(expect.arrayContaining(['project', ...chainIds.slice(0, -1)]));
  expect(new Set(childrenReads).size).toBeLessThanOrEqual(CHAIN_DEPTH);
  for (const bulk of bulkParentIds.slice(0, 3)) expect(childrenReads).not.toContain(bulk);
  expect(childrenReads).not.toContain(wideId);

  const treeRows = page.locator('.tree-node');
  const cardTree = page.locator('aside[aria-label="Card tree"]');
  await expect(cardTree.getByRole('searchbox')).toHaveCount(0);
  await expect(treeRows.filter({ hasText: 'Deep leaf current work' })).toBeVisible();
  const treeScroller = page.locator('.cockpit-tree-scroll');
  await expect(treeScroller).toHaveJSProperty('isConnected', true);

  await page.getByRole('button', { name: 'Discover children of Wide sibling parent', exact: true }).click();
  await expect.poll(() => childrenReads).toContain(wideId);
  await expect(treeRows.filter({ hasText: 'Wide child 1' }).first()).toBeVisible();
  await expect.poll(async () => treeRows.filter({ hasText: /Wide child/ }).count()).toBeGreaterThanOrEqual(WIDE_CHILDREN);
  expect(await treeScroller.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  await expect(page.getByText(/descendants|total cards|1,\d{3}|completion/i)).toHaveCount(0);

  await page.getByRole('button', { name: 'Collapse Wide sibling parent', exact: true }).click();
  await expect(treeRows.filter({ hasText: /Wide child/ })).toHaveCount(0);
  await expect(treeRows.filter({ hasText: 'Deep leaf current work' })).toBeVisible();
  await expect(treeRows.filter({ has: page.locator('.node-title').filter({ hasText: /^Bulk parent 1$/ }) })).toBeVisible();

  await page.getByRole('button', { name: 'Expand Wide sibling parent', exact: true }).click();
  await expect.poll(async () => treeRows.filter({ hasText: /Wide child/ }).count()).toBeGreaterThanOrEqual(WIDE_CHILDREN);
  expect(childrenReads.filter((id) => id === wideId)).toHaveLength(1);

  expect(rest.unknown).toEqual([]);
});

function treeRow(page: Page, title: string) {
  return page.locator('.tree-node').filter({ has: page.getByText(title, { exact: true }).and(page.locator('.node-title')) });
}

async function titleGeometry(row: Locator) {
  await row.scrollIntoViewIfNeeded();
  return row.evaluate((element) => {
    const select = element.querySelector<HTMLElement>('button.node-select')!;
    const title = select.querySelector<HTMLElement>('.node-title')!;
    const scroller = element.closest<HTMLElement>('.cockpit-tree-scroll')!;
    const titleRect = title.getBoundingClientRect();
    const style = getComputedStyle(title);
    const rowRect = element.getBoundingClientRect();
    const pane = scroller.getBoundingClientRect();
    const buttonRect = select.getBoundingClientRect();
    const paneRight = pane.left + scroller.clientWidth;
    const paneBottom = pane.top + scroller.clientHeight;
    const left = Math.max(titleRect.left + parseFloat(style.paddingLeft) + title.clientLeft, buttonRect.left, rowRect.left, pane.left, 0);
    const right = Math.min(titleRect.left + title.clientLeft + title.clientWidth - parseFloat(style.paddingRight), buttonRect.right, rowRect.right, paneRight, innerWidth);
    const top = Math.max(titleRect.top, buttonRect.top, rowRect.top, pane.top, 0);
    const bottom = Math.min(titleRect.bottom, buttonRect.bottom, rowRect.bottom, paneBottom, innerHeight);
    const canvas = document.createElement('canvas').getContext('2d')!;
    canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const prefixWidth = canvas.measureText('Deep…').width;
    const point = { x: left + prefixWidth / 2, y: (top + bottom) / 2 };
    const controls = Array.from(element.querySelectorAll('button'), (button) => {
      const rect = button.getBoundingClientRect();
      const hit = document.elementFromPoint((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2);
      return { left: rect.left, right: rect.right, hit: button.contains(hit) };
    });
    return {
      available: right - left,
      prefixWidth,
      renderedFontPx: parseFloat(style.fontSize),
      paneWidth: scroller.clientWidth,
      indent: element.querySelector('.node-toggle')!.getBoundingClientRect().left - rowRect.left,
      hitTitle: bottom > top && title.contains(document.elementFromPoint(point.x, point.y)),
      controlsFit: controls.every((control, index) => control.hit && control.left >= pane.left
        && control.right <= Math.min(paneRight, innerWidth) + 0.5
        && (index === 0 || control.left >= controls[index - 1]!.right)),
      noHorizontalScroll: scroller.scrollWidth === scroller.clientWidth && scroller.scrollLeft === 0,
      point,
    };
  });
}

async function renderedTextSize(text: Locator) {
  return text.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return { px: parseFloat(getComputedStyle(element).fontSize), height: range.getBoundingClientRect().height };
  });
}

async function expectVisibleFocus(control: Locator) {
  await expect(control).toBeFocused();
  await expect.poll(() => control.evaluate((element) => {
    const style = getComputedStyle(element);
    return element.matches(':focus-visible') && (style.boxShadow !== 'none'
      || (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0));
  })).toBe(true);
}

for (const { width, textScale } of [{ width: 1440, textScale: 100 }, { width: 390, textScale: 100 }, { width: 1440, textScale: 200 }]) {
  test(`deep stale branch and leaf stay readable and independently operable at ${width}px / ${textScale}% text`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript((value) => localStorage.setItem('saivage_api_token', value), token);
    await installOperatorWebSocketShim(page);
    const rest = await installOperatorRestRoutes(page);
    const { childrenReads, failingChildren } = await installScaleFixture(page);
    await page.goto(`/cards/${wideId}`);
    const current = page.locator('.tree-node > .node-select[aria-current="true"]');
    const detail = page.getByTestId('card-flow-title');
    const expectOtherSelected = async () => {
      await expect(page).toHaveURL(`/cards/${wideId}`);
      await expect(current).toHaveCount(1);
      await expect(current.locator('.node-title')).toHaveText('Wide sibling parent');
      await expect(detail).toHaveText('Wide sibling parent');
      await expect(page.getByTestId('card-flow-id')).toHaveText(wideId);
    };
    await expectOtherSelected();
    const shallow = treeRow(page, 'Wide sibling parent');
    for (const [selector, value] of [['.node-path', '2'], ['.node-kind', 'Code']]) {
      const metadata = shallow.locator(selector!);
      await expect(metadata).toHaveText(value!);
      await expect(metadata).toBeVisible();
      expect(await metadata.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    }

    for (const id of chainIds.slice(0, -1)) {
      await page.getByRole('button', { name: `Discover children of ${titles.get(id)}`, exact: true }).click();
    }
    const parentTitle = titles.get(deepParentId)!;
    const leafTitle = titles.get(deepLeafId)!;
    const parent = treeRow(page, parentTitle);
    const leaf = treeRow(page, leafTitle);
    const toggle = parent.locator('.node-toggle');
    const parentSelect = parent.locator('.node-select');
    const retry = parent.locator('.node-retry');
    const leafSelect = leaf.locator('.node-select');
    await expect(leaf).toBeVisible();
    await expect(leaf.locator('button.node-toggle')).toHaveCount(0);
    failingChildren.add(deepParentId);
    await page.evaluate((id) => window.__saivageWsFixture?.emit({ t: 'invalidate', resource: 'cards', scope: 'children', card_id: id }), deepParentId);
    await expect(retry).toBeVisible();
    const expectStaleExpanded = async () => {
      await expect(toggle).toHaveAccessibleName(`Collapse ${parentTitle}`);
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(retry).toHaveAccessibleName(`Retry children of ${parentTitle}`);
      await expect(retry).toHaveAccessibleDescription('Stale: Internal server error');
      await expect(page.locator('.tree-list > li').filter({ has: parent }).locator('.node-error')).toHaveText('Stale: Internal server error');
      await expect(leaf).toBeVisible();
    };
    await expectStaleExpanded();
    await expectOtherSelected();
    const acceptedAndFailed = ['project', ...chainIds.slice(0, -1), deepParentId];
    expect(childrenReads).toEqual(acceptedAndFailed);

    const textLocators = [parent.locator('.node-title'), leaf.locator('.node-title'), toggle, retry];
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const baseline = await Promise.all(textLocators.map(renderedTextSize));
    if (textScale === 200) {
      await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
      const enlarged = await Promise.all(textLocators.map(renderedTextSize));
      for (const [index, before] of baseline.entries()) {
        expect(enlarged[index]!.px).toBeCloseTo(before.px * 2, 1);
        expect(enlarged[index]!.height).toBeGreaterThanOrEqual(before.height * 1.8);
      }
      await expect(detail).toBeVisible();
      await expect(page.getByTestId('strip-project')).toBeVisible();
    }
    const checkGeometry = async (row: Locator, depth: number, title: string) => {
      const selection = row.locator('.node-select');
      const path = Array<string>(depth).fill('1').join('.');
      await expect(row.locator('.node-path')).toHaveText(path);
      await expect(row.locator('.node-kind')).toHaveText('Code');
      await expect(selection).toHaveAccessibleName(`${title}, Path ${path}, Code`);
      await expect(selection).toHaveAttribute('title', `${title}, Path ${path}, Code`);
      const geometry = await titleGeometry(row);
      expect(geometry.available).toBeGreaterThanOrEqual(geometry.prefixWidth);
      expect(geometry.hitTitle).toBe(true);
      expect(geometry.controlsFit).toBe(true);
      expect(geometry.noHorizontalScroll).toBe(true);
      return geometry;
    };
    const parentGeometry = await checkGeometry(parent, CHAIN_DEPTH - 1, parentTitle);
    const leafGeometry = await checkGeometry(leaf, CHAIN_DEPTH, leafTitle);
    expect(leafGeometry.indent).toBeGreaterThan(parentGeometry.indent);
    await testInfo.attach('deep-tree geometry', { contentType: 'application/json', body: JSON.stringify({ width, textScale, baseline, parentGeometry, leafGeometry }) });

    await parentSelect.focus();
    await page.keyboard.press('Shift+Tab');
    await expectVisibleFocus(toggle);
    await page.keyboard.press('Enter');
    await expect(leaf).toHaveCount(0);
    await expectVisibleFocus(toggle);
    await expectOtherSelected();
    expect(childrenReads).toEqual(acceptedAndFailed);
    await page.keyboard.press('Space');
    await expectStaleExpanded();
    await expectVisibleFocus(toggle);
    await expectOtherSelected();
    expect(childrenReads).toEqual(acceptedAndFailed);

    await page.keyboard.press('Tab');
    await expectVisibleFocus(parentSelect);
    await page.keyboard.press('Tab');
    await expectVisibleFocus(retry);
    await page.keyboard.press('Enter');
    await expectVisibleFocus(parentSelect);
    await expectStaleExpanded();
    await expectOtherSelected();
    expect(childrenReads).toEqual([...acceptedAndFailed, deepParentId]);
    await page.keyboard.press('Tab');
    await expectVisibleFocus(retry);
    await page.keyboard.press('Tab');
    await expectVisibleFocus(leafSelect);
    const { point } = await checkGeometry(leaf, CHAIN_DEPTH, leafTitle);
    await page.mouse.click(point.x, point.y);
    await expect(page).toHaveURL(`/cards/${deepLeafId}`);
    await expect(detail).toHaveText(leafTitle);
    await expect(page.getByTestId('card-flow-id')).toHaveText(deepLeafId);
    await expect(current).toHaveCount(1);
    await expect(leafSelect).toHaveAttribute('aria-current', 'true');
    expect(childrenReads).toEqual([...acceptedAndFailed, deepParentId]);
    expect(rest.unknown).toEqual([]);
  });
}

test('cockpit core journeys stay keyboard-reachable, named, non-color, and legible at doubled text size', async ({ page }) => {
  await page.addInitScript((value) => localStorage.setItem('saivage_api_token', value), token);
  await installOperatorWebSocketShim(page);
  const rest = await installOperatorRestRoutes(page);
  await installScaleFixture(page);

  await page.goto('/');
  await expect(page.getByTestId('card-flow-title')).toHaveText('Deep leaf current work');

  await expect(page.locator('nav[aria-label="Primary navigation"]')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Analyst chat' })).toBeVisible();
  const tree = page.getByRole('complementary', { name: 'Card tree' });
  await expect(tree).toBeVisible();
  await expect(page.locator('nav[aria-label="Card facets"]')).toBeVisible();

  const selectedButton = page.locator('.tree-node > .node-select[aria-current="true"]');
  await expect(selectedButton).toContainText('Deep leaf current work');
  await expect(page.locator('.card-flow-header .status-badge')).toContainText('running');

  await expect(page.getByTestId('strip-stop')).toHaveCount(0);
  const updates = page.getByTestId('strip-updates').locator('summary');
  await expect(updates).toBeVisible();
  const leafName = `Deep leaf current work, Path ${Array<string>(CHAIN_DEPTH).fill('1').join('.')}, Code`;
  const tabStops = {
    updates,
    current: selectedButton.and(tree.getByRole('button', { name: leafName, exact: true })),
    disclosure: tree.getByRole('button', { name: 'Discover children of Wide sibling parent', exact: true }),
    selection: tree.getByRole('button', { name: 'Wide sibling parent, Path 2, Code', exact: true }),
    composer: page.getByRole('textbox', { name: 'Analyst chat composer' }),
  };
  const stops = Object.entries(tabStops);
  const focused = page.locator(':focus');
  const reached = new Map<string, number>();
  for (let index = 0; index < 100 && reached.size < stops.length; index += 1) {
    await page.keyboard.press('Tab');
    for (const [name, stop] of stops) {
      if (!reached.has(name) && await stop.and(focused).count()) reached.set(name, index);
    }
  }
  expect([...reached.keys()]).toEqual(expect.arrayContaining(Object.keys(tabStops)));
  expect(reached.get('selection')).toBe(reached.get('disclosure')! + 1);

  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await expect(page.getByTestId('card-flow-title')).toBeVisible();
  await expect(page.getByTestId('strip-project')).toBeVisible();
  await expect.poll(async () => page.getByRole('region', { name: 'Analyst chat' }).evaluate((el, viewportHeight) => el.getBoundingClientRect().height <= viewportHeight, await page.evaluate(() => window.innerHeight))).toBe(true);

  expect(rest.unknown).toEqual([]);
});
