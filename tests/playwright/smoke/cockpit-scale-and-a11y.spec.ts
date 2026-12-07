import { writeFile } from 'node:fs/promises';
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
  const child = chainIds[level + 1];
  if (!child) {
    childrenByParent.set(id, []);
    return;
  }
  const title = child === deepLeafId ? 'Deep leaf current work'
    : child === deepParentId ? 'Deep ash and oak lead the crew past the old stone gate into the wide field at dawn'
    : child === chainIds[2] ? 'Elm'
    : `Deep level ${level + 2}`;
  childrenByParent.set(id, [hierarchyEntry(child, title, 'running', child !== deepLeafId)]);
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

async function branchCueGeometry(row: Locator) {
  await row.scrollIntoViewIfNeeded();
  return row.evaluate((element) => {
    const bounds = ({ left, top, right, bottom, width, height }: DOMRect) => ({ left, top, right, bottom, width, height });
    const rowRect = element.getBoundingClientRect();
    const rowStyle = getComputedStyle(element);
    const disclosure = element.querySelector<HTMLElement>('.node-toggle')!;
    const canvas = document.createElement('canvas').getContext('2d')!;
    const alpha = (color: string) => {
      canvas.clearRect(0, 0, 1, 1);
      canvas.fillStyle = color;
      canvas.fillRect(0, 0, 1, 1);
      return canvas.getImageData(0, 0, 1, 1).data[3];
    };
    const elbows = (['::before', '::after'] as const).flatMap((pseudo) => {
      const style = getComputedStyle(element, pseudo);
      if (style.content === 'none' || style.content === 'normal' || style.display === 'none') return [];
      const width = parseFloat(style.width);
      const height = parseFloat(style.height);
      const left = rowRect.left + parseFloat(rowStyle.borderLeftWidth) + parseFloat(style.left);
      const bottom = rowRect.bottom - parseFloat(rowStyle.borderBottomWidth) - parseFloat(style.bottom);
      return [{
        pseudo,
        bounds: { left, top: bottom - height, right: left + width, bottom, width, height },
        strokeWidths: [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth],
        strokeStyles: [style.borderBottomStyle, style.borderLeftStyle],
        strokeColors: [style.borderBottomColor, style.borderLeftColor],
        strokeAlpha: [alpha(style.borderBottomColor), alpha(style.borderLeftColor)],
        boxSizing: style.boxSizing,
        position: style.position,
        transform: style.transform,
        outlineStyle: style.outlineStyle,
        boxShadow: style.boxShadow,
        visible: style.visibility === 'visible' && Number(style.opacity) > 0,
        pointerEvents: style.pointerEvents,
      }];
    });
    const scroller = element.closest<HTMLElement>('.cockpit-tree-scroll')!;
    return {
      row: bounds(rowRect),
      disclosure: bounds(disclosure.getBoundingClientRect()),
      elbows,
      inset: parseFloat(rowStyle.paddingLeft),
      paneWidth: scroller.clientWidth,
    };
  });
}

function expectBranchCues(geometry: Awaited<ReturnType<typeof branchCueGeometry>>, count: number) {
  const { row, disclosure, elbows } = geometry;
  expect(elbows).toHaveLength(count);
  for (const [index, elbow] of elbows.entries()) {
    expect(elbow).toMatchObject({
      boxSizing: 'border-box',
      position: 'absolute',
      transform: 'none',
      outlineStyle: 'none',
      boxShadow: 'none',
      bounds: { width: 6, height: 3 },
      strokeWidths: ['0px', '0px', '1px', '1px'],
      strokeStyles: ['solid', 'solid'],
      visible: true,
      pointerEvents: 'none',
    });
    for (const alpha of elbow.strokeAlpha) expect(alpha).toBeGreaterThan(0);
    expect(elbow.bounds.left - disclosure.left).toBeCloseTo(1 + index * 8, 2);
    expect(elbow.bounds.right).toBeLessThanOrEqual(disclosure.right);
    expect(elbow.bounds.left).toBeGreaterThan(row.left);
    expect(elbow.bounds.top).toBeGreaterThanOrEqual(row.top);
    expect(elbow.bounds.bottom).toBe(row.bottom);
  }
  if (count === 2) expect(elbows[1]!.bounds.left - elbows[0]!.bounds.right).toBeCloseTo(2, 2);
}

async function titleGeometry(row: Locator) {
  await row.scrollIntoViewIfNeeded();
  return row.evaluate((element) => {
    const bounds = ({ left, top, right, bottom, width, height }: DOMRect) => ({ left, top, right, bottom, width, height });
    const select = element.querySelector<HTMLElement>('button.node-select')!;
    const title = select.querySelector<HTMLElement>('.node-title')!;
    const scroller = element.closest<HTMLElement>('.cockpit-tree-scroll')!;
    const titleRect = title.getBoundingClientRect();
    const style = getComputedStyle(title);
    const rowRect = element.getBoundingClientRect();
    const pane = scroller.getBoundingClientRect();
    const buttonRect = select.getBoundingClientRect();
    const paneLeft = pane.left + scroller.clientLeft;
    const paneTop = pane.top + scroller.clientTop;
    const paneRight = paneLeft + scroller.clientWidth;
    const paneBottom = paneTop + scroller.clientHeight;
    const left = Math.max(titleRect.left + parseFloat(style.paddingLeft) + title.clientLeft, buttonRect.left, rowRect.left, paneLeft, 0);
    const right = Math.min(titleRect.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight), buttonRect.right, rowRect.right, paneRight, innerWidth);
    const top = Math.max(titleRect.top, buttonRect.top, rowRect.top, paneTop, 0);
    const bottom = Math.min(titleRect.bottom, buttonRect.bottom, rowRect.bottom, paneBottom, innerHeight);
    const clip = { left, right, top, bottom };
    const range = document.createRange();
    range.selectNodeContents(title);
    const lineFragments = Array.from(range.getClientRects());
    const firstLine = lineFragments[0]!;
    const text = title.firstChild as Text;
    const pointsToTitle = (x: number, y: number) => title.contains(document.elementFromPoint(x, y));
    const visibleWords = Array.from(text.data.matchAll(/[A-Za-z]{3,}/g)).flatMap((match) => {
      const start = match.index!;
      range.setStart(text, start);
      range.setEnd(text, start + match[0].length);
      const [rect, ...extra] = Array.from(range.getClientRects()).filter(({ width, height }) => width > 0 && height > 0);
      // Chromium can return both layout and ellipsis-trimmed rectangles on the last line.
      // Identical word rectangles paint the full word; a smaller fragment is not a duplicate.
      if (!rect || extra.some((part) => part.left !== rect.left || part.right !== rect.right
        || part.top !== rect.top || part.bottom !== rect.bottom)) return [];
      const rounding = 0.5;
      if (rect.left < left - rounding || rect.right > right + rounding
        || rect.top < top - rounding || rect.bottom > bottom + rounding) return [];
      // A word wholly past the ellipsis can have only its layout rectangle. Also
      // require it to fit the trimmed rectangle reported for the whole line.
      if (lineFragments.some((line) => line.top === rect.top && line.bottom === rect.bottom
        && (rect.left < line.left - rounding || rect.right > line.right + rounding))) return [];
      const hit = pointsToTitle((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2);
      return [{ word: match[0], rect: bounds(rect), hit }];
    });
    const canvas = document.createElement('canvas').getContext('2d')!;
    canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const prefixWidth = canvas.measureText('Deep…').width;
    const point = { x: left + prefixWidth / 2, y: (firstLine.top + firstLine.bottom) / 2 };
    const controls = Array.from(element.querySelectorAll('button'), (button) => {
      const rect = button.getBoundingClientRect();
      const hit = document.elementFromPoint((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2);
      return { name: button.getAttribute('aria-label'), bounds: bounds(rect), hit: button.contains(hit) };
    });
    return {
      available: right - left,
      prefixWidth,
      renderedFontPx: parseFloat(style.fontSize),
      lineHeight: parseFloat(style.lineHeight),
      titleHeight: titleRect.height,
      paneWidth: scroller.clientWidth,
      indent: element.querySelector('.node-toggle')!.getBoundingClientRect().left - rowRect.left,
      hitTitle: bottom > top && pointsToTitle(point.x, point.y),
      controls,
      controlsFit: controls.every(({ hit, bounds }, index) => hit && bounds.left >= paneLeft
        && bounds.right <= Math.min(paneRight, innerWidth) + 0.5
        && (index === 0 || bounds.left >= controls[index - 1]!.bounds.right)),
      noHorizontalScroll: scroller.scrollWidth === scroller.clientWidth && scroller.scrollLeft === 0,
      point,
      clip,
      visibleWords,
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

function expectTitleFit(geometry: Awaited<ReturnType<typeof titleGeometry>>) {
  expect(geometry.available).toBeGreaterThanOrEqual(geometry.prefixWidth);
  expect(geometry.hitTitle).toBe(true);
  expect(geometry.controlsFit).toBe(true);
  expect(geometry.noHorizontalScroll).toBe(true);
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
    const attachGeometry = async (name: string, value: unknown) => {
      const path = testInfo.outputPath(`${name}.json`);
      await writeFile(path, JSON.stringify(value, null, 2));
      await testInfo.attach(name, { contentType: 'application/json', path });
    };
    const captureRow = async (name: string, row: Locator) => {
      const path = testInfo.outputPath(`${name}.png`);
      await row.screenshot({ path, scale: 'css', animations: 'disabled' });
      await testInfo.attach(name, { contentType: 'image/png', path });
    };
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
    await expect(shallow.locator('.node-retry')).toHaveCount(0);
    await shallow.scrollIntoViewIfNeeded();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const shallowMetadata = [];
    for (const [selector, value] of [['.node-path', '2'], ['.node-kind', 'Code']]) {
      const metadata = shallow.locator(selector!);
      await expect(metadata).toHaveText(value!);
      await expect(metadata).toBeVisible();
      shallowMetadata.push(await metadata.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return {
          text: element.textContent,
          clientWidth: element.clientWidth,
          scrollWidth: element.scrollWidth,
          textRangeWidth: range.getBoundingClientRect().width,
        };
      }));
    }
    const shallowCue = await branchCueGeometry(shallow);
    await attachGeometry('selected-shallow-geometry', { width, textScale, metadata: shallowMetadata, ...shallowCue });
    if (textScale === 100) {
      await captureRow('selected-shallow-row', shallow);
      expectBranchCues(shallowCue, 1);
    }
    for (const metadata of shallowMetadata) {
      expect(metadata.scrollWidth).toBeLessThanOrEqual(metadata.clientWidth);
      expect(metadata.textRangeWidth).toBeLessThanOrEqual(metadata.clientWidth + 0.5);
    }

    for (const id of chainIds.slice(0, -1)) {
      await page.getByRole('button', { name: `Discover children of ${titles.get(id)}`, exact: true }).click();
    }
    if (textScale === 100) {
      const shallowLevels = [];
      for (const [depth, title] of ['Scale fixture project', 'Deep chain root', 'Deep level 2'].entries()) {
        const row = treeRow(page, title);
        shallowLevels.push(await branchCueGeometry(row));
        await captureRow(`tree-depth-${depth}`, row);
      }
      await attachGeometry('shallow-levels-geometry', { width, textScale, shallowLevels });
      for (const [depth, geometry] of shallowLevels.entries()) {
        expectBranchCues(geometry, depth);
        if (width === 390) expect(geometry.paneWidth).toBeLessThanOrEqual(165);
        else expect(geometry.paneWidth).toBeGreaterThanOrEqual(200);
        if (depth > 0) expect(geometry.disclosure.left).toBeGreaterThan(shallowLevels[depth - 1]!.disclosure.left);
      }

      const elm = treeRow(page, titles.get(chainIds[2]!)!);
      const elmDisclosure = elm.getByRole('button', { name: 'Collapse Elm', exact: true });
      await elm.scrollIntoViewIfNeeded();
      await elm.locator('.node-select').focus();
      await page.keyboard.press('Shift+Tab');
      await expectVisibleFocus(elmDisclosure);
      const cue = await branchCueGeometry(elm);
      const elmTitle = await titleGeometry(elm);
      const clearance = cue.elbows.length > 0 ? cue.elbows[0]!.bounds.top - cue.disclosure.bottom : null;
      await attachGeometry('focused-elm-geometry', { width, textScale, clearance, ...cue, title: elmTitle });
      await captureRow('focused-elm-disclosure', elm);
      await expectVisibleFocus(elmDisclosure);
      await expect(elmDisclosure).toHaveAttribute('aria-expanded', 'true');
      expectBranchCues(cue, 2);
      expect(cue.row.height).toBe(32);
      expect(cue.disclosure.height).toBe(24);
      expect(cue.disclosure.top - cue.row.top).toBe(4);
      expect(cue.disclosure.left).toBeGreaterThan(shallowLevels[2]!.disclosure.left);
      expect(clearance).toBeGreaterThanOrEqual(1);
      expect(elmTitle.visibleWords).toMatchObject([{ word: 'Elm', hit: true }]);
      expect(Math.abs(elmTitle.titleHeight - elmTitle.lineHeight)).toBeLessThanOrEqual(0.5);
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
    let enlarged: typeof baseline | undefined;
    if (textScale === 200) {
      await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
      enlarged = await Promise.all(textLocators.map(renderedTextSize));
      await expect(detail).toBeVisible();
      await expect(page.getByTestId('strip-project')).toBeVisible();
    }
    const measureTitle = async (row: Locator, depth: number, title: string) => {
      const selection = row.locator('.node-select');
      const path = Array<string>(depth).fill('1').join('.');
      await expect(row.locator('.node-path')).toHaveText(path);
      await expect(row.locator('.node-kind')).toHaveText('Code');
      await expect(selection).toHaveAccessibleName(`${title}, Path ${path}, Code`);
      await expect(selection).toHaveAttribute('title', `${title}, Path ${path}, Code`);
      return titleGeometry(row);
    };
    const parentGeometry = await measureTitle(parent, CHAIN_DEPTH - 1, parentTitle);
    const leafGeometry = await measureTitle(leaf, CHAIN_DEPTH, leafTitle);
    await attachGeometry('deep-tree-geometry', { width, textScale, baseline, enlarged, parentGeometry, leafGeometry });
    if (enlarged) {
      for (const [index, before] of baseline.entries()) {
        expect(enlarged[index]!.px).toBeCloseTo(before.px * 2, 1);
        expect(enlarged[index]!.height).toBeGreaterThanOrEqual(before.height * 1.8);
      }
    }
    expectTitleFit(parentGeometry);
    expectTitleFit(leafGeometry);
    expect(leafGeometry.indent).toBeGreaterThan(parentGeometry.indent);
    if (textScale === 100) {
      expect(parentGeometry.controls).toHaveLength(3);
      const hittableLineTops = new Set(parentGeometry.visibleWords.filter(({ hit }) => hit).map(({ rect }) => rect.top));
      expect(hittableLineTops.size).toBe(2);
      const [first, second] = [...hittableLineTops].sort((a, b) => a - b);
      expect(second! - first!).toBeGreaterThanOrEqual(parentGeometry.lineHeight - 0.5);
    }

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
    const leafClickGeometry = await measureTitle(leaf, CHAIN_DEPTH, leafTitle);
    expectTitleFit(leafClickGeometry);
    const { point } = leafClickGeometry;
    await page.mouse.click(point.x, point.y);
    await expect(page).toHaveURL(`/cards/${deepLeafId}`);
    await expect(detail).toHaveText(leafTitle);
    await expect(page.getByTestId('card-flow-id')).toHaveText(deepLeafId);
    await expect(current).toHaveCount(1);
    await expect(leafSelect).toHaveAttribute('aria-current', 'true');
    if (textScale === 100) {
      await expect(leaf.locator('.node-toggle.placeholder')).toBeHidden();
      const selectedLeafCue = await branchCueGeometry(leaf);
      await attachGeometry('selected-leaf-geometry', { width, textScale, ...selectedLeafCue });
      await captureRow('selected-leaf-row', leaf);
      expectBranchCues(selectedLeafCue, 2);
    }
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
