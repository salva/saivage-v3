import { writeFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page, type Route, type TestInfo } from '@playwright/test';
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
const projectTitle = 'Scale fixture project';
const sqlGoalId = bulkParentIds[17]!;
const sqlGoalTitle = 'Verify SQL compiler results for SELECT and grouped queries';
const sqlChildTitles = [
  'Compare SELECT result columns',
  'Check grouped query output',
  'Resolve aliases in ORDER BY',
  'Lower compound SELECT expressions',
  'ValidateSQLCompiler.select(grouped_queries)::result_columns[42].expected_output',
];

function hierarchyEntry(id: string, title: string, status: string, permitted: boolean) {
  return { id, type: id === 'project' ? 'project' : id.startsWith('card-p') && bulkParentIds.includes(id) ? 'goal' : 'code', title, status, permitted_child_types: permitted ? ['code'] as const : [] as const };
}

const childrenByParent = new Map<string, Array<ReturnType<typeof hierarchyEntry>>>();
childrenByParent.set('project', [
  hierarchyEntry(chainIds[0]!, 'Deep chain root', 'backlog', true),
  hierarchyEntry(wideId, 'Wide sibling parent', 'backlog', true),
  ...bulkParentIds.map((id, index) => hierarchyEntry(id, id === sqlGoalId ? sqlGoalTitle : `Bulk parent ${index + 1}`, 'backlog', true)),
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
  childrenByParent.set(parent, Array.from({ length: BULK_CHILDREN }, (_, index) => {
    const title = parent === sqlGoalId ? sqlChildTitles[index] ?? `Validate SQL compiler case ${index + 1}` : `Bulk ${parentIndex + 1}.${index + 1}`;
    return hierarchyEntry(`${parent}-${segment(index + 1)}`, title, 'backlog', false);
  }));
});

const totalCards = 1 + chainIds.length + 1 + wideChildIds.length + bulkParentIds.length + bulkChildIds.length;
const hierarchy = new Map([...childrenByParent.values()].flat().map((card) => [card.id, card]));
hierarchy.set('project', hierarchyEntry('project', projectTitle, 'backlog', true));
const titles = new Map([...hierarchy].map(([id, card]) => [id, card.title]));

function mixedOrdinals() {
  const children = new Map(childrenByParent);
  const cards = new Map(hierarchy);
  const chain = ['project', ...chainIds].map((id, depth) => ({
    title: titles.get(id)!,
    depth,
    path: [1, 1, 1, 10, 1, 1, 1, 1, 10, 1, 1, 1].slice(0, depth).join('.'),
  }));
  const siblings: typeof chain = [];
  for (const depth of [4, 9, 12]) {
    const parent = chainIds[depth - 2]!;
    const continuing = children.get(parent)![0]!;
    const leaves = Array.from({ length: 10 }, (_, index) => {
      const id = `${parent}-${segment(index + 2)}`;
      const leaf = hierarchyEntry(id, `Sibling ${depth}-${index + 1}`, 'backlog', false);
      cards.set(id, leaf);
      children.set(id, []);
      const ordinal = depth === 12 ? index + 2 : index === 9 ? 11 : index + 1;
      siblings.push({ title: leaf.title, depth, path: `${chain[depth - 1]!.path}.${ordinal}` });
      return leaf;
    });
    leaves.splice(depth === 12 ? 0 : 9, 0, continuing);
    children.set(parent, leaves);
  }
  return { children, cards, chain, siblings };
}

function detailProjection({ id, title, type, status }: ReturnType<typeof hierarchyEntry>) {
  return {
    source: { mode: 'off', facts: null },
    head_id: '11111111-1111-4111-8111-111111111111',
    id,
    type,
    title,
    lifecycle: { status, result: null, error: null, completed_at: null },
    created_at: now,
    updated_at: now,
    allowedActions: [] as string[],
    version_seq: 1,
  };
}

async function json(route: Route, payload: unknown, status = 200) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
}

async function installScaleFixture(page: Page, { children: slices, cards } = { children: childrenByParent, cards: hierarchy }) {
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
      const children = slices.get(parentId);
      if (!children) return json(route, { error: 'Card not found', cardId: parentId }, 404);
      return json(route, parseOperatorResponse('cards.children', 200, {
        parent: cards.get(parentId)!,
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
      return json(route, parseOperatorResponse('cards.get', 200, { card: detailProjection(cards.get(id)!) }));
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

function evidence(testInfo: TestInfo) {
  return {
    async attachGeometry(name: string, value: unknown) {
      const path = testInfo.outputPath(`${name}.json`);
      await writeFile(path, JSON.stringify(value, null, 2));
      await testInfo.attach(name, { contentType: 'application/json', path });
    },
    async captureRow(name: string, target: Locator) {
      const path = testInfo.outputPath(`${name}.png`);
      await target.screenshot({ path, scale: 'css', animations: 'disabled' });
      await testInfo.attach(name, { contentType: 'image/png', path });
    },
  };
}

async function settleTree(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
}

async function anchorTree(page: Page, title: string) {
  await treeRow(page, title).evaluate((row) => {
    const pane = row.closest<HTMLElement>('.cockpit-tree-scroll')!;
    pane.scrollTop += row.getBoundingClientRect().top - pane.getBoundingClientRect().top - pane.clientTop - 4;
  });
  await settleTree(page);
}

function comparisonGeometry(scroller: Locator, rowTitles: string[]) {
  return scroller.evaluate((element, rowTitles) => {
    const pane = element.getBoundingClientRect();
    const x = pane.left + element.clientLeft;
    const y = pane.top + element.clientTop;
    const paneRight = Math.min(x + element.clientWidth, innerWidth);
    const paneBottom = Math.min(y + element.clientHeight, innerHeight);
    const box = ({ left, top, right, bottom, width, height }: DOMRect) =>
      ({ left: left - x, top: top - y, right: right - x, bottom: bottom - y, width, height });
    const rows = [...element.querySelectorAll<HTMLElement>('.tree-node')];
    return {
      clientWidth: element.clientWidth,
      scrollWidth: element.scrollWidth,
      scrollLeft: element.scrollLeft,
      scrollTop: element.scrollTop,
      pane: { x, y, height: element.clientHeight },
      center: document.querySelector('.cockpit-center')!.getBoundingClientRect().toJSON(),
      viewportHeight: innerHeight,
      pageScroll: { left: scrollX, documentWidth: document.documentElement.scrollWidth, viewportWidth: innerWidth },
      devicePixelRatio,
      rootFontPx: parseFloat(getComputedStyle(document.documentElement).fontSize),
      rows: rowTitles.map((rowTitle) => {
        const row = rows.find((row) => row.querySelector('.node-title')!.textContent === rowTitle)!;
        const rowRect = row.getBoundingClientRect();
        const toggle = row.querySelector<HTMLElement>('.node-toggle')!;
        const select = row.querySelector<HTMLButtonElement>('.node-select')!;
        const selectRect = select.getBoundingClientRect();
        const state = select.querySelector<HTMLElement>('.state-ball')!;
        const stateWidth = state.getBoundingClientRect().width;
        const selectStyle = getComputedStyle(select);
        const hit = (target: HTMLElement, clientX: number, clientY: number) =>
          target.contains(document.elementFromPoint(clientX, clientY));
        const control = (target: HTMLElement) => {
          const rect = target.getBoundingClientRect();
          const retry = target.classList.contains('node-retry');
          const text = document.createRange();
          if (retry) text.selectNodeContents(target);
          return {
            ...box(rect),
            retry,
            retryText: retry ? [...text.getClientRects()].map(box) : [],
            placeholder: target.classList.contains('placeholder'),
            visibility: getComputedStyle(target).visibility,
            focused: target === document.activeElement,
            focusVisible: target.matches(':focus-visible'),
            fits: rect.left >= Math.max(x, rowRect.left, 0) - 0.5 && rect.right <= Math.min(rowRect.right, paneRight) + 0.5
              && rect.top >= Math.max(y, rowRect.top, 0) - 0.5 && rect.bottom <= Math.min(rowRect.bottom, paneBottom) + 0.5,
            hit: hit(target, (rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2),
          };
        };
        const field = (selector: string) => {
          const field = select.querySelector<HTMLElement>(selector);
          if (!field) return null;
          const rect = field.getBoundingClientRect();
          const style = getComputedStyle(field);
          const left = Math.max(rect.left + field.clientLeft + parseFloat(style.paddingLeft), selectRect.left, rowRect.left, x, 0);
          const right = Math.min(rect.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight), selectRect.right, rowRect.right, paneRight);
          const top = Math.max(rect.top, selectRect.top, rowRect.top, y, 0);
          const bottom = Math.min(rect.bottom, selectRect.bottom, rowRect.bottom, paneBottom);
          const range = document.createRange();
          range.selectNodeContents(field);
          const fullText = field.textContent!;
          const lines = [...range.getClientRects()];
          const fullTextWidth = range.getBoundingClientRect().width;
          const firstLine = lines[0];
          const startHit = firstLine !== undefined && firstLine.left >= left - 0.5
            && firstLine.left + 1 < Math.min(right, firstLine.right)
            && firstLine.top >= top - 0.5 && firstLine.bottom <= bottom + 0.5
            && hit(field, firstLine.left + 1, (firstLine.top + firstLine.bottom) / 2);
          const fits = (part: DOMRect) => part.width > 0 && part.left >= left - 0.5 && part.right <= right + 0.5
            && part.top >= top - 0.5 && part.bottom <= bottom + 0.5
            && hit(field, (part.left + part.right) / 2, (part.top + part.bottom) / 2);
          const canvas = document.createElement('canvas').getContext('2d')!;
          canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
          const ellipsisWidth = canvas.measureText('…').width;
          const overflow = field.scrollWidth > field.clientWidth;
          // Measure contiguous starts, reserving the ellipsis even when Chromium
          // returns an untrimmed layout rectangle alongside the painted extent.
          const prefixes: Array<{ text: string; required: number; visible: boolean }> = [];
          if (selector === '.node-title') {
            for (let end = 1; end <= fullText.length; end++) {
              range.setEnd(field.firstChild!, end);
              const part = range.getBoundingClientRect();
              const required = part.width + (overflow ? ellipsisWidth : 0);
              const visible = fits(part) && part.left + required <= right + 0.5
                && lines.every((line) => part.right <= line.right + 0.5)
                && hit(field, part.right - 1, (part.top + part.bottom) / 2);
              prefixes.push({ text: fullText.slice(0, end), required, visible });
            }
          }
          return {
            fullText, fullTextWidth, maxWidth: style.maxWidth, textOverflow: style.textOverflow,
            whiteSpace: style.whiteSpace, overflowX: style.overflowX, overflow, ellipsisWidth,
            lineHeight: parseFloat(style.lineHeight), lineTops: [...new Set(lines.map((line) => line.top - y))],
            font: { family: style.fontFamily, size: style.fontSize, weight: style.fontWeight },
            rangeStart: firstLine ? firstLine.left - x : null, startHit,
            fittingText: prefixes.filter(({ visible }) => visible).at(-1)?.text ?? '', prefixes,
            lines: lines.map(box), fullTextFits: !overflow && lines.length > 0 && lines.every(fits),
            bounds: box(rect),
            clip: { left: left - x, right: right - x, top: top - y, bottom: bottom - y, width: Math.max(0, right - left) },
          };
        };
        const title = field('.node-title')!;
        const path = field('.node-path');
        const kind = field('.node-kind')!;
        const selectionGapWidth = parseFloat(selectStyle.columnGap) * ([...select.children].filter((child) => child.getClientRects().length).length - 1);
        const selectionEdges = parseFloat(selectStyle.paddingLeft) + parseFloat(selectStyle.paddingRight)
          + parseFloat(selectStyle.borderLeftWidth) + parseFloat(selectStyle.borderRightWidth);
        // Pool for the three fields before any individual metadata cap is applied.
        const selectionWidth = Math.min(selectRect.right, rowRect.right, paneRight) - Math.max(selectRect.left, rowRect.left, x);
        const fieldBudget = selectionWidth - selectionEdges - stateWidth - selectionGapWidth;
        return {
          row: box(rowRect), inset: parseFloat(getComputedStyle(row).paddingLeft),
          outerGap: parseFloat(getComputedStyle(row).columnGap),
          disclosure: control(toggle), selection: control(select), stateWidth,
          controls: Array.from(row.querySelectorAll('button'), control),
          status: [...state.classList].find((name) => name.startsWith('card-status-')),
          selected: select.getAttribute('aria-current') === 'true',
          label: select.getAttribute('aria-label'), tooltip: select.title,
          hasToggle: !!row.querySelector('button.node-toggle'),
          title, path, kind,
          budget: {
            selectionWidth, selectionEdges, selectionGapWidth, fieldBudget,
            fullMetadataWidth: (path?.fullTextWidth ?? 0) + kind.fullTextWidth,
          },
        };
      }),
    };
  }, rowTitles);
}

type TreeGeometry = Awaited<ReturnType<typeof comparisonGeometry>>;
type TreeRowGeometry = TreeGeometry['rows'][number];

function expectPane(stage: Omit<TreeGeometry, 'rows'>, width: number, textScale: number) {
  const clientWidth = width === 390 ? 149 : 209;
  expect(stage).toMatchObject({
    clientWidth, scrollWidth: clientWidth, scrollLeft: 0, viewportHeight: 900,
    rootFontPx: 16 * textScale / 100,
    pageScroll: { left: 0, documentWidth: width, viewportWidth: width },
    center: width === 390 ? { x: 150, width: 240 } : { x: 210, width: 870 },
  });
  expect(Math.abs(stage.center.y - stage.pane.y)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(stage.center.height - stage.pane.height)).toBeLessThanOrEqual(0.5);
}

function deepStep(width: number, textScale: number) {
  return width === 390 ? (textScale === 100 ? 5 : 3) : (textScale === 100 ? 8 : 6);
}

function expectOffset(parent: TreeRowGeometry, child: TreeRowGeometry, offset: number) {
  expect(parent.title.rangeStart).not.toBeNull();
  expect(child.title.rangeStart).not.toBeNull();
  for (const delta of [
    child.disclosure.left - parent.disclosure.left,
    child.title.rangeStart! - parent.title.rangeStart!,
  ]) expect(Math.abs(delta - offset), `${parent.title.fullText} → ${child.title.fullText}`).toBeLessThanOrEqual(0.5);
}

function expectMixedRows(groups: TreeGeometry[], fixture: ReturnType<typeof mixedOrdinals>, width: number, textScale: number, selected: string) {
  const step = deepStep(width, textScale);
  const rows = new Map(groups.flatMap((group) => group.rows.map((row) => [row.title.fullText, row] as const)));
  const chain = fixture.chain.map(({ title }) => rows.get(title)!);
  const root = chain[0]!;
  for (const group of groups) {
    expectPane(group, width, textScale);
    for (const row of group.rows) {
      expectSingleLine(row, textScale);
      expect(row.selected).toBe(row.title.fullText === selected);
    }
  }
  for (const [depth, row] of chain.entries()) {
    if (depth) expectOffset(chain[depth - 1]!, row, step);
    expectOffset(root, row, depth * step);
    expect(row.disclosure.placeholder).toBe(depth === CHAIN_DEPTH);
    if (depth >= CHAIN_DEPTH - 1) expectDeepPrefix(row, width, textScale);
  }
  for (const { title, depth, path } of [...fixture.chain, ...fixture.siblings]) {
    const row = rows.get(title)!;
    const label = depth ? `${title}, Path ${path}, Code` : `${title}, Project`;
    expect(row.path?.fullText ?? '').toBe(path);
    expect(row.label).toBe(label);
    expect(row.tooltip).toBe(label);
    if (row !== chain[depth]) {
      expect(row.disclosure.placeholder).toBe(true);
      expectOffset(chain[depth]!, row, 0);
    }
  }
  for (const id of [wideId, ...bulkParentIds]) expectOffset(root, rows.get(titles.get(id)!)!, step);
  expect(chain[3]!.title).toMatchObject({ fittingText: 'Elm', fullTextFits: true, overflow: false });
}

function stripGeometry(page: Page) {
  return page.getByTestId('global-strip').evaluate((strip) => {
    const box = (element: Element) => {
      const { left, top, right, bottom, width, height } = element.getBoundingClientRect();
      const { clientWidth, scrollWidth, clientHeight, scrollHeight, scrollLeft } = element;
      return { left, top, right, bottom, width, height, centerY: top + height / 2,
        clientWidth, scrollWidth, clientHeight, scrollHeight, scrollLeft };
    };
    const row = strip.querySelector('.strip-row')!;
    const groups = [...row.children].map((group) => ({
      name: group.className,
      ...box(group),
      items: [...group.querySelectorAll('.strip-brand, .strip-project, .strip-chip, a, button, summary')].map((item) => {
        const bounds = box(item);
        const range = document.createRange();
        range.selectNodeContents(item);
        const center = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.centerY);
        return {
          name: item.getAttribute('data-testid') ?? item.tagName,
          text: item.textContent?.trim(),
          textBounds: range.getBoundingClientRect().toJSON(),
          visible: item.checkVisibility({ opacityProperty: true, visibilityProperty: true })
            && (!(item instanceof HTMLImageElement) || item.naturalWidth > 0),
          hit: item.contains(center),
          ...bounds,
        };
      }),
    }));
    return {
      workspace: box(strip.closest('.workspace-shell')!),
      strip: box(strip),
      row: box(row),
      bands: new Set(groups.map(({ centerY }) => Math.round(centerY))).size,
      groups,
    };
  });
}

function expectClosedStrip(layout: Awaited<ReturnType<typeof stripGeometry>>, pane: TreeGeometry, width: number) {
  const { workspace, strip, row, groups, bands } = layout;
  expect(bands).toBe(width === 390 ? 4 : 1);
  expect(workspace.left).toBeGreaterThanOrEqual(0);
  expect(workspace.right).toBeLessThanOrEqual(width);
  expect(strip.top).toBe(workspace.top);
  expect(Math.abs(strip.bottom - pane.center.y)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(strip.bottom - pane.pane.y)).toBeLessThanOrEqual(0.5);
  const items = groups.flatMap(group => group.items);
  expect(items.map(item => item.text)).toEqual([
    '', 'project', 'Running', 'Runtime guidance', deepLeafId, 'Cockpit', 'Files', 'System',
    'REST Observed', 'Connected', 'Oversight waiting', 'Project notice…', 'Updates',
  ]);
  expect(items[0]).toMatchObject({ name: 'IMG', width: 32, height: 32 });
  expect(items[3]?.name).toBe('SUMMARY');
  expect(items.slice(4, 8).map(item => item.name)).toEqual(['A', 'A', 'A', 'A']);
  expect(items.at(-2)?.name).toBe('BUTTON');
  expect(items.at(-1)?.name).toBe('SUMMARY');
  for (const box of [workspace, strip, row, ...groups, ...items]) {
    expect(box.scrollLeft).toBe(0);
    expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth);
    expect(box.left).toBeGreaterThanOrEqual(workspace.left);
    expect(box.right).toBeLessThanOrEqual(workspace.right);
  }
  for (const [index, item] of items.entries()) {
    expect(item.visible, item.text).toBe(true);
    expect(item.hit, item.text).toBe(true);
    expect(item.top).toBeGreaterThanOrEqual(strip.top);
    expect(item.bottom).toBeLessThanOrEqual(strip.bottom);
    if (item.text) {
      const text = item.textBounds;
      expect(text.width).toBeGreaterThan(0);
      expect(text.height).toBeGreaterThan(0);
      expect(text.left).toBeGreaterThanOrEqual(item.left - 0.5);
      expect(text.right).toBeLessThanOrEqual(item.right + 0.5);
      expect(text.top).toBeGreaterThanOrEqual(item.top - 0.5);
      expect(text.bottom).toBeLessThanOrEqual(item.bottom + 0.5);
    }
    for (const other of items.slice(index + 1)) {
      expect(item.right <= other.left || other.right <= item.left || item.bottom <= other.top || other.bottom <= item.top,
        `${item.text} overlaps ${other.text}`).toBe(true);
    }
  }
}

async function mountedGroups(scroller: Locator) {
  return scroller.evaluate((pane) => {
    const groups: string[][] = [];
    let start = -Infinity;
    for (const row of pane.querySelectorAll('.tree-node')) {
      const rect = row.getBoundingClientRect();
      if (rect.bottom - start > pane.clientHeight - 8) {
        start = rect.top;
        groups.push([]);
      }
      groups.at(-1)!.push(row.querySelector('.node-title')!.textContent!);
    }
    return groups;
  });
}

for (const width of [1440, 390]) {
  for (const textScale of [100, 200]) {
    test(`mixed ordinal tree at ${width}px / ${textScale}% text`, async ({ page, browser }, testInfo) => {
      const { attachGeometry, captureRow } = evidence(testInfo);
      await page.setViewportSize({ width, height: 900 });
      await page.addInitScript((value) => localStorage.setItem('saivage_api_token', value), token);
      await installOperatorWebSocketShim(page);
      const rest = await installOperatorRestRoutes(page);
      const fixture = mixedOrdinals();
      const { childrenReads } = await installScaleFixture(page, fixture);
      await page.goto(`/cards/${wideId}`);
      const scroller = page.locator('.cockpit-tree-scroll');
      const detail = page.getByTestId('card-flow-title');
      await expect(detail).toHaveText(titles.get(wideId)!);
      await expect(treeRow(page, titles.get(wideId)!)).toBeVisible();
      await expect(page.getByTestId('strip-rest')).toHaveText('REST Observed');
      await expect(page.getByTestId('strip-socket')).toHaveText('Connected');
      await expect(page.getByTestId('strip-current-work').locator('a')).toHaveAttribute('href', `/cards/${deepLeafId}`);
      await settleTree(page);
      const baseline = await comparisonGeometry(scroller, [projectTitle, titles.get(wideId)!]);
      const baselineStrip = await stripGeometry(page);
      if (textScale === 200) {
        await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
        await settleTree(page);
      }
      const initial = await comparisonGeometry(scroller, [projectTitle, titles.get(wideId)!]);
      const captureWorkspace = async (stage: string) => {
        const geometry = await stripGeometry(page);
        const name = `mixed-strip-and-panes-${stage}`;
        const path = testInfo.outputPath(`${name}.png`);
        await page.screenshot({ path, scale: 'device' });
        await testInfo.attach(name, { contentType: 'image/png', path });
        return geometry;
      };
      const initialStrip = await captureWorkspace('initial');
      for (const id of chainIds.slice(0, -1)) {
        await scroller.getByRole('button', { name: `Discover children of ${titles.get(id)}`, exact: true }).click();
      }
      const leaf = treeRow(page, titles.get(deepLeafId)!);
      await expect(leaf).toBeVisible();
      const measure = async (stage: string) => {
        await settleTree(page);
        const origin = await comparisonGeometry(scroller, []);
        const strip = await captureWorkspace(stage);
        const groups = [];
        for (const [index, group] of (await mountedGroups(scroller)).entries()) {
          await anchorTree(page, group[0]!);
          groups.push(await comparisonGeometry(scroller, group));
          await captureRow(`mixed-${stage}-${index}`, scroller);
        }
        const rows = new Map(groups.flatMap(({ rows }) => rows.map((row) => [row.title.fullText, row] as const)));
        const starts = ({ title, depth, path }: typeof fixture.chain[number]) => {
          const row = rows.get(title)!;
          return {
            title, depth, expectedPath: path, actualPath: row.path?.fullText,
            slot: row.disclosure.left, text: row.title.rangeStart, hit: row.title.startHit,
            prefix: row.title.fittingText, selected: row.selected,
          };
        };
        const chain = fixture.chain.map(starts);
        const deltas = chain.slice(1).map(({ slot, text }, index) => {
          const parent = chain[index]!;
          return { slot: slot - parent.slot, text: text === null || parent.text === null ? null : text - parent.text };
        });
        return { origin, strip, chain, deltas, siblings: fixture.siblings.map(starts), groups };
      };
      const before = await measure('before');
      const chainRoot = treeRow(page, titles.get(chainIds[0]!)!);
      const toggle = chainRoot.locator('.node-toggle');
      await anchorTree(page, projectTitle);
      await chainRoot.locator('.node-select').focus();
      await page.keyboard.press('Shift+Tab');
      await expectVisibleFocus(toggle);
      const reflow = async (expanded: boolean) => {
        await page.keyboard.press('Enter');
        await expect(toggle).toHaveAttribute('aria-expanded', String(expanded));
        await expect(leaf).toHaveCount(expanded ? 1 : 0);
        await expectVisibleFocus(toggle);
        await expect(page).toHaveURL(`/cards/${wideId}`);
        await expect(detail).toHaveText(titles.get(wideId)!);
        await expect(treeRow(page, titles.get(wideId)!).locator('.node-select')).toHaveAttribute('aria-current', 'true');
        expect(childrenReads).toEqual(['project', ...chainIds.slice(0, -1)]);
        await settleTree(page);
        const top = await comparisonGeometry(scroller, [projectTitle, titles.get(chainIds[0]!)!, titles.get(expanded ? chainIds[1]! : wideId)!]);
        await captureRow(expanded ? 'mixed-reopened' : 'mixed-collapsed', scroller);
        return top;
      };
      const collapsed = await reflow(false);
      const reopened = await reflow(true);
      await anchorTree(page, titles.get(deepParentId)!);
      await leaf.locator('.node-select').click();
      await expect(page).toHaveURL(`/cards/${deepLeafId}`);
      await expect(detail).toHaveText(titles.get(deepLeafId)!);
      await expect(detail).toBeVisible();
      await expect(leaf.locator('.node-select')).toHaveAttribute('aria-current', 'true');
      const after = await measure('after');
      await attachGeometry('mixed-geometry', {
        width, height: 900, textScale, browserVersion: browser.version(), baseline, baselineStrip, initial, initialStrip,
        before, collapsed, reopened, after,
      });
      expectPane(baseline, width, 100);
      expectClosedStrip(baselineStrip, baseline, width);
      expectClosedStrip(initialStrip, initial, width);
      for (const stage of [before, after]) expectClosedStrip(stage.strip, stage.origin, width);
      expectSingleLine(baseline.rows[0]!, 100);
      for (const row of initial.rows) expectSingleLine(row, textScale);
      if (textScale === 200) {
        expect(initial.rows[0]!.title.lines[0]!.height).toBeGreaterThanOrEqual(1.8 * baseline.rows[0]!.title.lines[0]!.height);
      }
      for (const stage of [initial, before.origin, collapsed, reopened, after.origin]) {
        expectPane(stage, width, textScale);
        expect(Math.abs(stage.center.y - (width === 390 ? 164.390625 : 45))).toBeLessThanOrEqual(0.5);
        expect(Math.abs(stage.center.bottom - (width === 390 ? 868 : 900))).toBeLessThanOrEqual(0.5);
      }
      expectOffset(initial.rows[0]!, initial.rows[1]!, 8);
      for (const stage of [collapsed, reopened]) {
        const [root, first, next] = stage.rows;
        const step = stage === collapsed ? 8 : deepStep(width, textScale);
        for (const row of stage.rows) expectSingleLine(row, textScale);
        expect(first!.disclosure).toMatchObject({ focused: true, focusVisible: true });
        expectOffset(root!, first!, step);
        expectOffset(first!, next!, stage === collapsed ? 0 : step);
      }
      expectMixedRows(before.groups, fixture, width, textScale, titles.get(wideId)!);
      expectMixedRows(after.groups, fixture, width, textScale, titles.get(deepLeafId)!);
      expect(childrenReads).toEqual(['project', ...chainIds.slice(0, -1)]);
      expect(rest.unknown).toEqual([]);
    });
  }

  test(`ordinary SQL tree comparison at ${width}x900`, async ({ page, browser }, testInfo) => {
    const { attachGeometry, captureRow } = evidence(testInfo);

    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript((value) => localStorage.setItem('saivage_api_token', value), token);
    await installOperatorWebSocketShim(page);
    const rest = await installOperatorRestRoutes(page);
    const { childrenReads } = await installScaleFixture(page);
    await page.goto('/cards/project');
    const scroller = page.locator('.cockpit-tree-scroll');
    const detail = page.getByTestId('card-flow-title');
    const discover = scroller.getByRole('button', { name: `Discover children of ${sqlGoalTitle}`, exact: true });
    const firstChildTitle = sqlChildTitles[0]!;
    const firstChildName = `${firstChildTitle}, Path 20.1, Code`;
    const childSelect = scroller.getByRole('button', { name: firstChildName, exact: true });
    const [previousGoal, nextGoal] = [titles.get(bulkParentIds[16]!)!, titles.get(bulkParentIds[18]!)!];
    const branchTitles = [previousGoal, sqlGoalTitle, ...sqlChildTitles];
    const firstChildId = childrenByParent.get(sqlGoalId)![0]!.id;
    const lastChildren = childrenByParent.get(sqlGoalId)!.slice(-3).map(({ title }) => title);
    const settle = () => settleTree(page);
    // Sample at the untouched origin before the first capture; later anchors
    // move only vertically, without scrollIntoView or a horizontal reset.
    const anchor = (title: string) => anchorTree(page, title);
    const capture = (name: string) => captureRow(name, scroller);
    await expect(detail).toHaveText(projectTitle);
    await expect(discover).toHaveCount(1);
    await expect(childSelect).toHaveCount(0);
    await settle();
    const initial = await comparisonGeometry(scroller, [projectTitle, 'Deep chain root', 'Wide sibling parent']);
    await capture('tree-top');

    await anchor(previousGoal);
    const beforeDiscovery = await comparisonGeometry(scroller, [previousGoal, sqlGoalTitle, nextGoal]);
    await discover.click();
    await expect(childSelect).toHaveCount(1);
    await expect(scroller.getByRole('button', { name: `Collapse ${sqlGoalTitle}`, exact: true })).toHaveAttribute('aria-expanded', 'true');
    await expect(detail).toHaveText(projectTitle);
    await settle();
    const beforeSelection = await comparisonGeometry(scroller, branchTitles);
    await childSelect.click();
    await expect(page).toHaveURL(`/cards/${firstChildId}`);
    await expect(detail).toHaveText(firstChildTitle);
    await expect(childSelect).toHaveAttribute('aria-current', 'true');
    await expect(childSelect).toHaveAttribute('title', firstChildName);
    await expect(scroller.getByRole('button', { name: `${sqlGoalTitle}, Path 20, Goal`, exact: true }))
      .toHaveAttribute('title', `${sqlGoalTitle}, Path 20, Goal`);
    for (const [index, title] of sqlChildTitles.entries()) {
      const name = `${title}, Path 20.${index + 1}, Code`;
      const button = scroller.getByRole('button', { name, exact: true });
      await expect(button).toHaveAttribute('title', name);
      expect(await button.locator('.node-title').textContent()).toBe(title);
    }
    await settle();
    const afterSelection = await comparisonGeometry(scroller, branchTitles);
    await anchor(previousGoal);
    const branch = await comparisonGeometry(scroller, branchTitles);
    await capture('tree-branch');

    await anchor(lastChildren[0]!);
    const boundary = await comparisonGeometry(scroller, [...lastChildren, nextGoal]);
    await capture('tree-boundary');

    const geometry = { width, height: 900, browserVersion: browser.version(), initial, beforeDiscovery, beforeSelection, afterSelection, branch, boundary };
    await attachGeometry('tree-geometry', geometry);
    expect(childrenReads).toEqual(['project', sqlGoalId]);
    expect(rest.unknown).toEqual([]);

    expect(initial.scrollTop).toBe(0);
    for (const stage of [initial, beforeDiscovery, beforeSelection, afterSelection, branch, boundary]) {
      expectPane(stage, width, 100);
    }
    // Clicks leave the pane at its ordinary vertical position. Require fit
    // there for each action's target, not for unanchored neighboring rows.
    for (const row of [
      ...initial.rows, beforeDiscovery.rows[1]!, beforeSelection.rows[2]!, afterSelection.rows[2]!,
      ...branch.rows, ...boundary.rows,
    ]) {
      expect(row.disclosure.fits, row.title.fullText).toBe(true);
      if (!row.disclosure.placeholder) expect(row.disclosure.hit).toBe(true);
      expect(row.selection).toMatchObject({ fits: true, hit: true });
      expect(row.disclosure.right).toBeLessThanOrEqual(row.selection.left);
      expectSingleLine(row, 100);
    }
    const root = initial.rows[0]!;
    const [previous, goal, child, secondChild] = branch.rows;
    for (const [ancestor, descendant] of [[root, goal!], [goal!, child!]] as const) {
      expectOffset(ancestor, descendant, 8);
      expect(descendant.disclosure.left - ancestor.disclosure.left).toBeGreaterThanOrEqual(root.stateWidth - 0.5);
      expect(descendant.title.rangeStart! - ancestor.title.rangeStart!).toBeGreaterThanOrEqual(root.stateWidth - 0.5);
    }
    expect([goal!.path?.fullText, child!.path?.fullText, secondChild!.path?.fullText]).toEqual(['20', '20.1', '20.2']);
    expect([goal!.kind.fullText, child!.kind.fullText]).toEqual(['Goal', 'Code']);
    expect(goal!.path!.fullTextFits).toBe(true);
    expect(goal!.kind.fullTextFits).toBe(true);
    expect(child!.path!.fullTextFits).toBe(true);
    expect(goal!.title.overflow).toBe(true);
    expect(branch.rows.at(-1)!.title.overflow).toBe(true);
    for (const [index, phrase] of ['Verify SQL', 'Compare', 'Check', 'Resolve', 'Lower', 'Validate'].entries()) {
      const row = branch.rows[index + 1]!;
      for (const start of index === 0 ? ['Verify', phrase] : [phrase]) {
        const prefix = row.title.prefixes[start.length - 1]!;
        expect(prefix.text).toBe(start);
        if (width === 1440) expect(prefix.visible, start).toBe(true);
        else if (!prefix.visible) expect(prefix.required, start).toBeGreaterThan(row.title.clip.width);
      }
      if (index > 0) {
        expect(row.path!.fullTextFits).toBe(true);
        if (width === 1440) expect(row.kind.fullTextFits).toBe(true);
      }
    }
    if (!child!.kind.fullTextFits) {
      const { fieldBudget, fullMetadataWidth } = child!.budget;
      const compareWidth = child!.title.prefixes['Compare'.length - 1]!.required;
      expect(compareWidth + fullMetadataWidth).toBeGreaterThan(fieldBudget);
      expect(child!.kind.clip.width).toBeCloseTo(fieldBudget - child!.path!.clip.width - child!.title.clip.width, 0);
    }
    expect(child!.disclosure.placeholder).toBe(true);
    expect(child!.selected).toBe(true);
    for (const neighbor of [previous!, boundary.rows.at(-1)!]) {
      expect(neighbor.disclosure.left).toBeCloseTo(goal!.disclosure.left, 1);
      expect(neighbor.title.rangeStart!).toBeCloseTo(goal!.title.rangeStart!, 1);
    }
    expect(secondChild!.disclosure.left).toBeCloseTo(child!.disclosure.left, 1);
    expect(secondChild!.title.rangeStart!).toBeCloseTo(child!.title.rangeStart!, 1);
  });
}

test('narrow tree bounds a wide sibling ordinal at doubled text size', async ({ page }, testInfo) => {
  const { attachGeometry, captureRow } = evidence(testInfo);
  await page.setViewportSize({ width: 390, height: 900 });
  await page.addInitScript((value) => localStorage.setItem('saivage_api_token', value), token);
  await installOperatorWebSocketShim(page);
  const rest = await installOperatorRestRoutes(page);
  const { childrenReads } = await installScaleFixture(page);
  await page.goto(`/cards/${wideId}`);
  const scroller = page.locator('.cockpit-tree-scroll');
  await scroller.getByRole('button', { name: 'Discover children of Wide sibling parent', exact: true }).click();
  const childTitle = `Wide child ${WIDE_CHILDREN}`;
  const name = `${childTitle}, Path 2.${WIDE_CHILDREN}, Code`;
  const row = treeRow(page, childTitle);
  const selection = row.getByRole('button', { name, exact: true });
  await expect(selection).toHaveAttribute('title', name);
  const measure = async () => {
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const origin = await scroller.evaluate(({ scrollLeft, scrollWidth, clientWidth }) => ({ scrollLeft, scrollWidth, clientWidth }));
    await row.evaluate((node) => {
      const pane = node.closest<HTMLElement>('.cockpit-tree-scroll')!;
      pane.scrollTop += node.getBoundingClientRect().top - pane.getBoundingClientRect().top - pane.clientTop - 4;
    });
    await settleTree(page);
    const { rows: [target], ...pane } = await comparisonGeometry(scroller, [childTitle]);
    return { origin, pane, target: target! };
  };
  const normal = await measure();
  await captureRow('wide-ordinal', row);
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  const enlarged = await measure();
  await captureRow('wide-ordinal-enlarged', row);
  await attachGeometry('wide-ordinal-geometry', { normal, enlarged });
  console.log(`WIDE_ORDINAL ${JSON.stringify([normal, enlarged].map(({ origin, target }) => ({
    ...origin,
    titlePx: parseFloat(target.title.font.size),
    titleWidth: target.title.clip.width,
    titleStartHit: target.title.startHit,
    selectionFits: target.selection.fits,
    path: target.path!.fullText,
    pathWidth: target.path!.fullTextWidth,
    pathVisibleWidth: target.path!.clip.width,
    fieldBudget: target.budget.fieldBudget,
  })))}`);
  for (const measurement of [normal, enlarged]) {
    const { origin, pane, target } = measurement;
    expectPane(pane, 390, measurement === normal ? 100 : 200);
    expectSingleLine(target, measurement === normal ? 100 : 200);
    expect(target.title.overflow).toBe(true);
    expect(origin).toEqual({ clientWidth: normal.pane.clientWidth, scrollWidth: normal.pane.clientWidth, scrollLeft: 0 });
    expect(pane).toMatchObject(origin);
    expect(pane.pageScroll).toMatchObject({ left: 0, documentWidth: 390 });
    expect(target.disclosure).toMatchObject({ placeholder: true, fits: true });
    expect(target.selection).toMatchObject({ fits: true, hit: true });
    expect(target.title.startHit).toBe(true);
    expect(target.title.clip.width).toBeGreaterThanOrEqual(2 * parseFloat(target.title.font.size));
    expect(target.path!.fullText).toBe(`2.${WIDE_CHILDREN}`);
  }
  expect(parseFloat(enlarged.target.title.font.size)).toBeCloseTo(2 * parseFloat(normal.target.title.font.size), 1);
  expect(enlarged.target.path!.fullTextWidth).toBeCloseTo(2 * normal.target.path!.fullTextWidth, 0);
  expect(normal.target.path!.fullTextFits).toBe(true);
  expect(enlarged.target.path!.fullTextFits).toBe(false);
  const { path, title, budget } = enlarged.target;
  expect(path!.fullTextWidth + title.clip.width).toBeGreaterThan(budget.fieldBudget);
  expect(path!.clip.width).toBeCloseTo(budget.fieldBudget - title.clip.width, 0);
  await selection.click();
  await expect(page).toHaveURL(`/cards/${wideChildIds.at(-1)!}`);
  await expect(selection).toHaveAttribute('aria-current', 'true');
  await captureRow('wide-ordinal-selected-enlarged', row);
  expect(await scroller.evaluate(({ scrollLeft, scrollWidth, clientWidth }) => ({ scrollLeft, scrollWidth, clientWidth })))
    .toEqual(enlarged.origin);
  expect(childrenReads).toEqual(['project', wideId]);
  expect(rest.unknown).toEqual([]);
});

async function titleGeometry(row: Locator, prefixLength = 4) {
  await settleTree(row.page());
  const text = await row.locator('.node-title').textContent();
  const { rows, ...pane } = await comparisonGeometry(row.page().locator('.cockpit-tree-scroll'), [text!]);
  const target = rows[0]!;
  const { lines, prefixes } = target.title;
  const point = {
    x: pane.pane.x + lines[0]!.left + prefixes[Math.min(prefixLength, text!.length) - 1]!.required / 2,
    y: pane.pane.y + (lines[0]!.top + lines[0]!.bottom) / 2,
  };
  const hitTitle = await row.locator('.node-title').evaluate((title, { x, y }) =>
    title.contains(document.elementFromPoint(x, y)), point);
  return { ...pane, target, point, hitTitle };
}

async function renderedTextSize(text: Locator) {
  return text.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return { px: parseFloat(getComputedStyle(element).fontSize), height: range.getBoundingClientRect().height };
  });
}

function expectSingleLine(target: TreeRowGeometry, textScale: number) {
  const { title, row, controls, disclosure, selection } = target;
  expect(parseFloat(title.font.size)).toBe(13 * textScale / 100);
  expect(title.rangeStart).not.toBeNull();
  expect(title).toMatchObject({ whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflowX: 'hidden', startHit: true });
  expect(title.lineTops).toHaveLength(1);
  expect(Math.abs(title.bounds.height - title.lineHeight)).toBeLessThanOrEqual(0.5);
  expect(title.clip.bottom - title.clip.top).toBeGreaterThanOrEqual(title.lineHeight - 0.5);
  const length = Math.min(title.fullText.length, textScale === 100 ? 4 : 1);
  expect(title.prefixes[length - 1]!.visible, title.fullText).toBe(true);
  expect(target.hasToggle).toBe(!disclosure.placeholder);
  expect(target.stateWidth).toBe(8);
  expect(disclosure).toMatchObject({
    width: 16, fits: true, visibility: disclosure.placeholder ? 'hidden' : 'visible', hit: !disclosure.placeholder,
  });
  expect(disclosure.right).toBeLessThanOrEqual(selection.left);
  expect(disclosure.top).toBeGreaterThanOrEqual(selection.top);
  expect(disclosure.bottom).toBeLessThanOrEqual(selection.bottom);
  expect(selection.top).toBe(row.top);
  if (textScale === 100) expect(selection.height).toBe(32);
  else expect(Math.abs(selection.height - (title.lineHeight + 6))).toBeLessThanOrEqual(0.5);
  const retry = controls.find((button) => button.retry);
  if (retry) {
    expect(retry.retryText.length).toBeGreaterThan(0);
    for (const fragment of retry.retryText) {
      expect(fragment.width).toBeGreaterThan(0);
      expect(fragment.left).toBeGreaterThanOrEqual(retry.left);
      expect(fragment.right).toBeLessThanOrEqual(retry.right);
      expect(fragment.top).toBeGreaterThanOrEqual(retry.top);
      expect(fragment.bottom).toBeLessThanOrEqual(retry.bottom);
    }
    expect(retry.left >= selection.right || retry.top >= selection.bottom).toBe(true);
  }
  if (!retry || retry.top < selection.bottom) expect(row.height).toBe(selection.height);
  else expect(row.bottom).toBe(retry.bottom);
  for (const [index, control] of controls.entries()) {
    expect(control).toMatchObject({ visibility: 'visible', fits: true, hit: true });
    for (const prior of controls.slice(0, index)) {
      expect(control.left >= prior.right || control.top >= prior.bottom).toBe(true);
    }
  }
}

function deepPrefix(width: number, textScale: number) {
  return width === 390 && textScale === 200 ? 'Dee' : 'Deep';
}

function expectDeepPrefix(row: TreeRowGeometry, width: number, textScale: number) {
  const prefix = deepPrefix(width, textScale);
  const part = row.title.prefixes[prefix.length - 1]!;
  expect(part).toMatchObject({ text: prefix, visible: true });
  expect(row.title.clip.width).toBeGreaterThanOrEqual(part.required);
  if (width === 390 && textScale === 200) {
    expect(row.budget.selectionGapWidth).toBe(3);
    expect(row.title.clip.width).toBeCloseTo(row.budget.fieldBudget, 1);
  }
}

function expectTitleFit(geometry: Awaited<ReturnType<typeof titleGeometry>>, width: number, textScale: number) {
  expectPane(geometry, width, textScale);
  expectSingleLine(geometry.target, textScale);
  expectDeepPrefix(geometry.target, width, textScale);
  expect(geometry.hitTitle).toBe(true);
  expect(geometry.scrollWidth).toBe(geometry.clientWidth);
  expect(geometry.scrollLeft).toBe(0);
}

async function expectVisibleFocus(control: Locator) {
  await expect(control).toBeFocused();
  await expect.poll(() => control.evaluate((element) => {
    const style = getComputedStyle(element);
    return element.matches(':focus-visible') && (style.boxShadow !== 'none'
      || (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0));
  })).toBe(true);
}

for (const { width, textScale } of [{ width: 1440, textScale: 100 }, { width: 390, textScale: 100 }, { width: 1440, textScale: 200 }, { width: 390, textScale: 200 }]) {
  test(`deep stale branch and leaf stay readable and independently operable at ${width}px / ${textScale}% text`, async ({ page, browser }, testInfo) => {
    const { attachGeometry, captureRow } = evidence(testInfo);
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript((value) => localStorage.setItem('saivage_api_token', value), token);
    await installOperatorWebSocketShim(page);
    const rest = await installOperatorRestRoutes(page);
    const { childrenReads, failingChildren } = await installScaleFixture(page);
    await page.goto(`/cards/${wideId}`);
    const scroller = page.locator('.cockpit-tree-scroll');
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
    const shallowGeometry = await comparisonGeometry(scroller, ['Wide sibling parent']);
    expectPane(shallowGeometry, width, 100);
    await attachGeometry('selected-shallow-geometry', { width, textScale, metadata: shallowMetadata, ...shallowGeometry });
    if (textScale === 100) await captureRow('selected-shallow-row', shallow);
    for (const metadata of shallowMetadata) {
      expect(metadata.scrollWidth).toBeLessThanOrEqual(metadata.clientWidth);
      expect(metadata.textRangeWidth).toBeLessThanOrEqual(metadata.clientWidth + 0.5);
    }

    for (const id of chainIds.slice(0, -1)) {
      await page.getByRole('button', { name: `Discover children of ${titles.get(id)}`, exact: true }).click();
    }
    if (textScale === 100) {
      const elm = treeRow(page, titles.get(chainIds[2]!)!);
      const elmDisclosure = elm.getByRole('button', { name: 'Collapse Elm', exact: true });
      await elm.scrollIntoViewIfNeeded();
      await elm.locator('.node-select').focus();
      await page.keyboard.press('Shift+Tab');
      await expectVisibleFocus(elmDisclosure);
      const elmTitle = await titleGeometry(elm);
      const elmGeometry = await comparisonGeometry(scroller, ['Deep level 2', 'Elm']);
      const [elmParent, elmRow] = elmGeometry.rows;
      await attachGeometry('focused-elm-geometry', { width, textScale, ...elmGeometry, title: elmTitle });
      await captureRow('focused-elm-disclosure', elm);
      await expectVisibleFocus(elmDisclosure);
      await expect(elmDisclosure).toHaveAttribute('aria-expanded', 'true');
      if (width === 390) expect(elmGeometry.clientWidth).toBeLessThanOrEqual(165);
      else expect(elmGeometry.clientWidth).toBeGreaterThanOrEqual(200);
      expect(elmRow!.row.height).toBe(32);
      expect(elmRow!.disclosure.height).toBe(24);
      expect(elmRow!.disclosure.top - elmRow!.row.top).toBe(4);
      expect(elmRow!.disclosure.left).toBeGreaterThan(elmParent!.disclosure.left);
      expectSingleLine(elmTitle.target, textScale);
      expect(elmTitle.target.title).toMatchObject({ fittingText: 'Elm', fullTextFits: true, overflow: false });
    }
    const parentTitle = titles.get(deepParentId)!;
    const leafTitle = titles.get(deepLeafId)!;
    const parent = treeRow(page, parentTitle);
    const parentItem = page.locator('.tree-list > li').filter({ has: parent });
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
      for (const control of [toggle, parentSelect, retry]) {
        await expect(control).toHaveAccessibleDescription('Stale: Internal server error');
      }
      await expect(parentItem.locator('.node-error')).toHaveText('Stale: Internal server error');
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
      await settleTree(page);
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
      return titleGeometry(row, deepPrefix(width, textScale).length);
    };
    await settleTree(page);
    const beforeDeepMeasurement = await comparisonGeometry(scroller, []);
    await anchorTree(page, projectTitle);
    const top = await comparisonGeometry(scroller, [projectTitle, titles.get(chainIds[0]!)!]);
    await anchorTree(page, titles.get(chainIds[9]!)!);
    const staleGroup = await comparisonGeometry(scroller, [titles.get(chainIds[9]!)!, parentTitle, leafTitle]);
    const parentGeometry = await measureTitle(parent, CHAIN_DEPTH - 1, parentTitle);
    const leafGeometry = await measureTitle(leaf, CHAIN_DEPTH, leafTitle);
    const diagnostic = await parentItem.evaluate((item) => {
      const message = item.querySelector<HTMLElement>('.node-error')!;
      const rect = message.getBoundingClientRect();
      const pane = item.closest('.cockpit-tree-scroll')!.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(message);
      const fragments = [...range.getClientRects()];
      return {
        lineTops: [...new Set(fragments.map(({ top }) => top))],
        bounds: rect.toJSON(),
        inPane: rect.left >= pane.left && rect.right <= pane.right && rect.top >= pane.top && rect.bottom <= pane.bottom,
        fits: message.scrollHeight <= message.clientHeight && message.scrollWidth <= message.clientWidth
          && fragments.every((part) => part.top >= rect.top - 0.5 && part.bottom <= rect.bottom + 0.5
            && part.left >= rect.left - 0.5 && part.right <= rect.right + 0.5),
        rowBottom: item.querySelector('.tree-node')!.getBoundingClientRect().bottom,
        top: rect.top, bottom: rect.bottom, nextTop: item.nextElementSibling!.getBoundingClientRect().top,
      };
    });
    await attachGeometry('deep-tree-geometry', {
      width, textScale, browserVersion: browser.version(), baseline, enlarged, beforeDeepMeasurement, top, staleGroup, parentGeometry, leafGeometry, diagnostic,
    });
    await captureRow('deep-stale-pane', scroller);
    await captureRow('deep-stale-parent', parent);
    await captureRow('deep-stale-item', parentItem);
    await captureRow('deep-leaf', leaf);
    expect(diagnostic.fits).toBe(true);
    expect(diagnostic.inPane).toBe(true);
    expect(diagnostic.top).toBeGreaterThanOrEqual(diagnostic.rowBottom);
    expect(diagnostic.bottom).toBeLessThanOrEqual(diagnostic.nextTop);
    if (width === 390 || textScale === 200) expect(diagnostic.lineTops.length).toBeGreaterThan(1);
    if (enlarged) {
      for (const [index, before] of baseline.entries()) {
        expect(enlarged[index]!.px).toBeCloseTo(before.px * 2, 1);
        expect(enlarged[index]!.height).toBeGreaterThanOrEqual(before.height * 1.8);
      }
    }
    for (const stage of [beforeDeepMeasurement, top, staleGroup]) expectPane(stage, width, textScale);
    for (const row of [...top.rows, ...staleGroup.rows]) expectSingleLine(row, textScale);
    const step = deepStep(width, textScale);
    expectOffset(top.rows[0]!, top.rows[1]!, step);
    expectOffset(top.rows[0]!, parentGeometry.target, 11 * step);
    expectOffset(staleGroup.rows[0]!, parentGeometry.target, step);
    expectOffset(parentGeometry.target, leafGeometry.target, step);
    expectTitleFit(parentGeometry, width, textScale);
    expectTitleFit(leafGeometry, width, textScale);
    expect(parentGeometry.target.controls).toHaveLength(3);
    expect(parentGeometry.target.title.overflow).toBe(true);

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
    await settleTree(page);
    const focusedRetry = await comparisonGeometry(scroller, [parentTitle, leafTitle]);
    expectPane(focusedRetry, width, textScale);
    expectSingleLine(focusedRetry.rows[0]!, textScale);
    await captureRow('focused-stale-pane', scroller);
    await captureRow('focused-stale-retry', parentItem);
    await page.keyboard.press('Enter');
    await expectVisibleFocus(parentSelect);
    await expectStaleExpanded();
    await settleTree(page);
    const focusedSelection = await comparisonGeometry(scroller, [parentTitle, leafTitle]);
    await attachGeometry('focused-stale-geometry', { focusedRetry, focusedSelection });
    expectPane(focusedSelection, width, textScale);
    expectSingleLine(focusedSelection.rows[0]!, textScale);
    await captureRow('focused-stale-selection', parentItem);
    await expectOtherSelected();
    expect(childrenReads).toEqual([...acceptedAndFailed, deepParentId]);
    await page.keyboard.press('Tab');
    await expectVisibleFocus(retry);
    await page.keyboard.press('Tab');
    await expectVisibleFocus(leafSelect);
    const leafClickGeometry = await measureTitle(leaf, CHAIN_DEPTH, leafTitle);
    expectTitleFit(leafClickGeometry, width, textScale);
    const { point } = leafClickGeometry;
    await page.mouse.click(point.x, point.y);
    await expect(page).toHaveURL(`/cards/${deepLeafId}`);
    await expect(detail).toHaveText(leafTitle);
    await expect(page.getByTestId('card-flow-id')).toHaveText(deepLeafId);
    await expect(current).toHaveCount(1);
    await expect(leafSelect).toHaveAttribute('aria-current', 'true');
    await expect(leaf.locator('.node-toggle.placeholder')).toBeHidden();
    await settleTree(page);
    const selectedLeafGeometry = await comparisonGeometry(scroller, [leafTitle, parentTitle]);
    await attachGeometry('selected-leaf-geometry', { width, textScale, ...selectedLeafGeometry });
    await captureRow('selected-leaf-pane', scroller);
    await captureRow('selected-leaf-row', leaf);
    expect(selectedLeafGeometry.rows[0]).toMatchObject({ selected: true, disclosure: { placeholder: true } });
    for (const row of selectedLeafGeometry.rows) {
      expectSingleLine(row, textScale);
      expectDeepPrefix(row, width, textScale);
    }
    expectOffset(selectedLeafGeometry.rows[1]!, selectedLeafGeometry.rows[0]!, step);
    expectOffset(leafGeometry.target, selectedLeafGeometry.rows[0]!, 0);
    expectPane(selectedLeafGeometry, width, textScale);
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
    notice: page.getByRole('button', { name: 'Project notice…', exact: true }),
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
  expect(reached.get('notice')).toBeLessThan(reached.get('updates')!);
  expect(reached.get('selection')).toBe(reached.get('disclosure')! + 1);

  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await expect(page.getByTestId('card-flow-title')).toBeVisible();
  await expect(page.getByTestId('strip-project')).toBeVisible();
  await expect.poll(async () => page.getByRole('region', { name: 'Analyst chat' }).evaluate((el, viewportHeight) => el.getBoundingClientRect().height <= viewportHeight, await page.evaluate(() => window.innerHeight))).toBe(true);

  expect(rest.unknown).toEqual([]);
});
