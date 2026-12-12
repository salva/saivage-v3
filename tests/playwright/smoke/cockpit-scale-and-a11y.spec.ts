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
        parent: hierarchy.get(parentId)!,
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
      return json(route, parseOperatorResponse('cards.get', 200, { card: detailProjection(hierarchy.get(id)!) }));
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
          return {
            ...box(rect),
            placeholder: target.classList.contains('placeholder'),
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
        const selectionGapWidth = parseFloat(selectStyle.columnGap) * (select.children.length - 1);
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

for (const width of [1440, 390]) {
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
    const settle = () => page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    });
    // Sample at the untouched origin before the first capture; later anchors
    // move only vertically, without scrollIntoView or a horizontal reset.
    const anchor = async (title: string) => {
      await treeRow(page, title).evaluate((row) => {
        const pane = row.closest<HTMLElement>('.cockpit-tree-scroll')!;
        pane.scrollTop += row.getBoundingClientRect().top - pane.getBoundingClientRect().top - pane.clientTop - 4;
      });
      await settle();
    };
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
      expect(stage).toMatchObject({ clientWidth: initial.clientWidth, scrollWidth: initial.clientWidth, scrollLeft: 0 });
      expect(stage.pageScroll).toMatchObject({ left: 0, documentWidth: width });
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

async function titleGeometry(row: Locator) {
  await row.scrollIntoViewIfNeeded();
  const text = await row.locator('.node-title').textContent();
  const { rows, ...pane } = await comparisonGeometry(row.page().locator('.cockpit-tree-scroll'), [text!]);
  const target = rows[0]!;
  const { clip, lines, prefixes } = target.title;
  const point = {
    x: pane.pane.x + clip.left + prefixes[Math.min(4, text!.length) - 1]!.required / 2,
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

function expectSingleLine(target: Awaited<ReturnType<typeof comparisonGeometry>>['rows'][number], textScale: number) {
  const { title, row, controls } = target;
  expect(title).toMatchObject({ whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflowX: 'hidden', startHit: true });
  expect(title.lineTops).toHaveLength(1);
  expect(Math.abs(title.bounds.height - title.lineHeight)).toBeLessThanOrEqual(0.5);
  expect(title.clip.bottom - title.clip.top).toBeGreaterThanOrEqual(title.lineHeight - 0.5);
  const length = Math.min(title.fullText.length, textScale === 100 ? 4 : 1);
  expect(title.prefixes[length - 1]!.visible, title.fullText).toBe(true);
  if (textScale === 100) expect(row.height).toBe(32);
  for (const [index, control] of controls.entries()) {
    expect(control).toMatchObject({ fits: true, hit: true });
    if (index) expect(control.left).toBeGreaterThanOrEqual(controls[index - 1]!.right);
  }
}

function expectTitleFit(geometry: Awaited<ReturnType<typeof titleGeometry>>, textScale: number) {
  expectSingleLine(geometry.target, textScale);
  const { title } = geometry.target;
  expect(title.prefixes[3]).toMatchObject({ text: 'Deep', visible: true });
  expect(title.clip.width).toBeGreaterThanOrEqual(title.prefixes[3]!.required);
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

for (const { width, textScale } of [{ width: 1440, textScale: 100 }, { width: 390, textScale: 100 }, { width: 1440, textScale: 200 }]) {
  test(`deep stale branch and leaf stay readable and independently operable at ${width}px / ${textScale}% text`, async ({ page }, testInfo) => {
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
    const beforeDeepMeasurement = await scroller.evaluate(({ clientWidth, scrollWidth, scrollLeft, scrollTop }) =>
      ({ clientWidth, scrollWidth, scrollLeft, scrollTop }));
    const parentGeometry = await measureTitle(parent, CHAIN_DEPTH - 1, parentTitle);
    const leafGeometry = await measureTitle(leaf, CHAIN_DEPTH, leafTitle);
    await parentItem.scrollIntoViewIfNeeded();
    const diagnostic = await parentItem.evaluate((item) => {
      const message = item.querySelector<HTMLElement>('.node-error')!;
      const rect = message.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(message);
      const fragments = [...range.getClientRects()];
      return {
        lineTops: [...new Set(fragments.map(({ top }) => top))],
        fits: message.scrollHeight <= message.clientHeight && message.scrollWidth <= message.clientWidth
          && fragments.every((part) => part.top >= rect.top - 0.5 && part.bottom <= rect.bottom + 0.5
            && part.left >= rect.left - 0.5 && part.right <= rect.right + 0.5),
        rowBottom: item.querySelector('.tree-node')!.getBoundingClientRect().bottom,
        top: rect.top, bottom: rect.bottom, nextTop: item.nextElementSibling!.getBoundingClientRect().top,
      };
    });
    await attachGeometry('deep-tree-geometry', { width, textScale, baseline, enlarged, beforeDeepMeasurement, parentGeometry, leafGeometry, diagnostic });
    await captureRow('deep-stale-parent', parent);
    await captureRow('deep-stale-item', parentItem);
    await captureRow('deep-leaf', leaf);
    expect(diagnostic.fits).toBe(true);
    expect(diagnostic.top).toBeGreaterThanOrEqual(diagnostic.rowBottom);
    expect(diagnostic.bottom).toBeLessThanOrEqual(diagnostic.nextTop);
    if (width === 390 || textScale === 200) expect(diagnostic.lineTops.length).toBeGreaterThan(1);
    if (enlarged) {
      for (const [index, before] of baseline.entries()) {
        expect(enlarged[index]!.px).toBeCloseTo(before.px * 2, 1);
        expect(enlarged[index]!.height).toBeGreaterThanOrEqual(before.height * 1.8);
      }
    }
    expectTitleFit(parentGeometry, textScale);
    expectTitleFit(leafGeometry, textScale);
    expect(beforeDeepMeasurement).toMatchObject({ scrollWidth: beforeDeepMeasurement.clientWidth, scrollLeft: 0 });
    expect(leafGeometry.target.disclosure.left).toBeGreaterThan(parentGeometry.target.disclosure.left);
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
    await captureRow('focused-stale-retry', parentItem);
    await page.keyboard.press('Enter');
    await expectVisibleFocus(parentSelect);
    await expectStaleExpanded();
    await captureRow('focused-stale-selection', parentItem);
    await expectOtherSelected();
    expect(childrenReads).toEqual([...acceptedAndFailed, deepParentId]);
    await page.keyboard.press('Tab');
    await expectVisibleFocus(retry);
    await page.keyboard.press('Tab');
    await expectVisibleFocus(leafSelect);
    const leafClickGeometry = await measureTitle(leaf, CHAIN_DEPTH, leafTitle);
    expectTitleFit(leafClickGeometry, textScale);
    const { point } = leafClickGeometry;
    await page.mouse.click(point.x, point.y);
    await expect(page).toHaveURL(`/cards/${deepLeafId}`);
    await expect(detail).toHaveText(leafTitle);
    await expect(page.getByTestId('card-flow-id')).toHaveText(deepLeafId);
    await expect(current).toHaveCount(1);
    await expect(leafSelect).toHaveAttribute('aria-current', 'true');
    await expect(leaf.locator('.node-toggle.placeholder')).toBeHidden();
    const selectedLeafGeometry = await comparisonGeometry(scroller, [leafTitle]);
    await attachGeometry('selected-leaf-geometry', { width, textScale, ...selectedLeafGeometry });
    await captureRow('selected-leaf-row', leaf);
    expect(selectedLeafGeometry.rows[0]).toMatchObject({ selected: true, disclosure: { placeholder: true } });
    expectSingleLine(selectedLeafGeometry.rows[0]!, textScale);
    expect(selectedLeafGeometry).toMatchObject({ scrollWidth: selectedLeafGeometry.clientWidth, scrollLeft: 0 });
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
