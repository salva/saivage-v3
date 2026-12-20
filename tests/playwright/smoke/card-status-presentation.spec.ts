import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { parseOperatorResponse } from '../../../src/contracts/operator-api.js';
import { installOperatorRestRoutes, smokeServerAvailability } from './fixtures/operator-rest-fixtures.js';
import { installOperatorWebSocketShim } from './fixtures/operator-websocket-shim.js';

const token = 'synthetic-card-status-token';
const now = '2026-07-24T12:00:00.000Z';
const goalId = 'card-a';
const stoppedId = 'card-a-a';
const runningId = 'card-a-b';
const doneId = 'card-a-c';
const cancelledId = 'card-a-d';
type FixtureStatus = 'running' | 'stopped' | 'done' | 'cancelled' | 'changed' | 'failed' | 'blocked' | 'backlog';

function card(id: string, title: string, status: FixtureStatus, children: string[] = []) {
  const completed = status === 'done' || status === 'failed' ? now : null;
  const error = status === 'blocked' || status === 'failed' ? `${status} fixture` : null;
  return {
    id,
    type: id === 'project' ? 'project' : id === goalId ? 'goal' : 'code',
    child_membership: children,
    active_child_order: children,
    title,
    lifecycle: {
      status,
      result: status === 'done' || status === 'failed' || status === 'blocked' ? {
        kind: 'workflow-result', terminal: status.toUpperCase(), executor: { kind: 'agent', agent: 'executor' },
        node_id: 'execute', outcome: status, summary: `${status} fixture`, records: [],
      } : null,
      error,
      completed_at: completed,
    },
    operator_summary: { blocked: status === 'blocked', hasError: error !== null, error, completedAt: completed, stale: false },
    created_by: 'analyst', created_at: now, updated_at: now,
    git: null, status_text: null, status_text_updated_at: null,
    allowedActions: [], version_seq: 1,
  };
}

const children = [
  card(runningId, 'Running child', 'running'),
  card(doneId, 'Done child', 'done'),
  card(stoppedId, 'Stopped child', 'stopped'),
  card('card-a-e', 'Changed child', 'changed'),
  card('card-a-f', 'Failed child', 'failed'),
  card('card-a-g', 'Blocked child', 'blocked'),
  card('card-a-h', 'Second changed child', 'changed'),
  card(cancelledId, 'Cancelled child', 'cancelled'),
  card('card-a-i', 'Backlog child', 'backlog'),
];
const childTitles = children.map((child) => child.title);
const goal = card(goalId, 'Representative status goal', 'running', children.map((child) => child.id));
const project = card('project', 'Status fixture project', 'running', [goalId]);
const hierarchy=(value:ReturnType<typeof card>)=>({id:value.id,type:value.type,title:value.title,status:value.lifecycle.status,permitted_child_types:value.type==='project'||value.type==='goal'?['code'] as const:[]});
const detailProjection=(value:ReturnType<typeof card>)=>({source:{mode:'off',facts:null},head_id:'11111111-1111-4111-8111-111111111111',id:value.id,type:value.type,title:value.title,lifecycle:value.lifecycle,version_seq:value.version_seq,created_at:value.created_at,updated_at:value.updated_at,allowedActions:value.allowedActions});
const descriptors=[{name:'brief.md',format:'markdown' as const,schema:'brief.v1',bootstrap:true,current:null}];

async function json(route: Route, payload: unknown): Promise<void> {
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload) });
}

async function install(page: Page): Promise<string[]> {
  await page.addInitScript((value) => localStorage.setItem('saivage_api_token', value), token);
  await installOperatorWebSocketShim(page);
  await installOperatorRestRoutes(page);
  const requests: string[] = [];

  await page.route('**/api/state', (route) => json(route, parseOperatorResponse('runtime.getState', 200, {
    projectId: 'project',
    runtime: { status: 'running', project_id: 'project', pid: 4242, started_at: now, current_card_id: goalId, updated_at: now },
    serverAvailability: smokeServerAvailability,
  })));
  await page.route('**/api/runtime/status', (route) => json(route, parseOperatorResponse('runtime.status', 200, {
    runtime: 'running', currentCardId: goalId, started_at: now, pid: 4242,
    actorRuntime: { pauseMode: 'running', cards: [{ cardId: goalId, actorState: 'running', processState: { cardType: 'goal', stateId: 'node:plan', kind: 'node', nodeId: 'plan', executionOrdinal: 0 } }] },
    oversight: { agent_name: 'oversight', session_id: 'agent:oversight:global', enabled: true, eligible: true, eligibility_reason: null, state: 'waiting', remaining_wait_ms: 7_200_000, last_attempt: null, last_successful_at: null, service_epoch: now },
    restart_server_available: false,
    serverAvailability: smokeServerAvailability,
  })));
  await page.route('**/api/cards**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    requests.push(`${request.method()} ${url.pathname}`);
    if (request.method() !== 'GET') return route.fallback();
    if (url.pathname === '/api/cards/project/children') {
      return json(route, parseOperatorResponse('cards.children', 200, { parent: hierarchy(project), children: [hierarchy(goal)] }));
    }
    if (url.pathname === `/api/cards/${goalId}/children`) {
      return json(route, parseOperatorResponse('cards.children', 200, { parent: hierarchy(goal), children: children.map(hierarchy) }));
    }
    const recordsId=url.pathname.match(/^\/api\/cards\/([^/]+)\/records$/)?.[1];
    if(recordsId)return json(route,parseOperatorResponse('cards.records.list',200,{card_id:decodeURIComponent(recordsId),records:descriptors}));
    const recordMatch=url.pathname.match(/^\/api\/cards\/([^/]+)\/records\/([^/]+)$/);
    if(recordMatch){const id=decodeURIComponent(recordMatch[1]!);const name=decodeURIComponent(recordMatch[2]!);return json(route,parseOperatorResponse('cards.records.get',200,{card_id:id,record:{head_id:'11111111-1111-4111-8111-111111111111',name,revision:1,current_url:`record:///${name}?card=${id}`,accepted_version_url:`record:///${name}?card=${id}&v=1`,state:'closed',baseline:null,accepted:{source_version:1,source_entry_id:'11111111-1111-4111-8111-111111111111',committed_at:now,author:{kind:'runtime',purpose:'bootstrap'},card_version_seq:1,card_history_version:1,card_history_entry_id:'11111111-1111-4111-8111-111111111111',content:'Brief',content_sha256:'a'.repeat(64),size_bytes:5},draft:null,effective_content_source:'accepted'}}));}
    const detailId = url.pathname.match(/^\/api\/cards\/([^/]+)$/)?.[1];
    if (detailId) {
      const detail = [project, goal, ...children].find((entry) => entry.id === decodeURIComponent(detailId));
      if (detail) return json(route, parseOperatorResponse('cards.get', 200, { card: detailProjection(detail) }));
    }
    return route.fallback();
  });
  return requests;
}

function treeRow(page: Page, title: string): Locator {
  return page.locator('.tree-node').filter({ has: page.locator('.node-title').filter({ hasText: new RegExp(`^${title}$`) }) });
}

async function resolvedBackground(page: Page, value: string): Promise<string> {
  return page.evaluate((backgroundColor) => {
    const element = document.createElement('span');
    element.style.backgroundColor = backgroundColor;
    document.body.append(element);
    const resolved = getComputedStyle(element).backgroundColor;
    element.remove();
    return resolved;
  }, value);
}

async function expectPaintFits(marker: Locator, container: Locator): Promise<void> {
  const geometry = await marker.evaluate((element, parent) => {
    const markerRect = element.getBoundingClientRect();
    const containerRect = (parent as Element).getBoundingClientRect();
    return {
      fits: markerRect.left >= containerRect.left && markerRect.top >= containerRect.top
        && markerRect.right <= containerRect.right && markerRect.bottom <= containerRect.bottom,
      markerOverflow: getComputedStyle(element).overflow,
      containerOverflow: getComputedStyle(parent as Element).overflow,
    };
  }, await container.elementHandle());
  expect(geometry.fits).toBe(true);
  expect(geometry.markerOverflow).toBe('visible');
  expect(geometry.containerOverflow).toBe('visible');
}

async function discoverChildren(page: Page) {
  const requests = await install(page);
  await page.goto('/cards');
  const goalResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'GET' && url.pathname === `/api/cards/${goalId}/children` && response.status() === 200;
  });
  await page.getByRole('button', { name: 'Discover children of Representative status goal', exact: true }).click();
  await goalResponse;

  expect(requests.filter((entry) => entry === `GET /api/cards/${goalId}/children`)).toHaveLength(1);
  const representativeRows = page.locator('.tree-node').filter({ has: page.locator('.node-title').filter({ hasText: / child$/ }) });
  await expect(representativeRows).toHaveCount(9);
  await expect(representativeRows.locator('.node-title')).toHaveText(childTitles);
  return { requests, representativeRows };
}

for (const scheme of ['light', 'dark'] as const) {
  test(`adjacent tree status dots retain their semantic fills under ${scheme} preference`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.emulateMedia({ colorScheme: scheme });
    const { representativeRows } = await discoverChildren(page);
    expect(await page.evaluate((preference) => ({
      matches: matchMedia(`(prefers-color-scheme: ${preference})`).matches,
      dpr: devicePixelRatio,
      scale: visualViewport!.scale,
    }), scheme)).toEqual({ matches: true, dpr: 1, scale: 1 });

    const tree = page.locator('.tree-container');
    const expected = await Promise.all(children.map(async ({ lifecycle: { status } }) => ({
      status, fill: await resolvedBackground(page, `var(--card-status-${status})`),
      hidden: 'true', width: 8, height: 8, radius: '999px', shadow: 'none',
    })));
    async function capture(name: string) {
      await page.mouse.move(0, 0);
      await expect(tree).toBeInViewport({ ratio: 1 });
      await tree.evaluate(async (element) => {
        await document.fonts.ready;
        await Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished));
      });
      const dots = await representativeRows.locator('.node-select .state-ball').evaluateAll((balls) => balls.map((ball) => {
        const style = getComputedStyle(ball);
        const { width, height } = ball.getBoundingClientRect();
        return {
          status: [...ball.classList].find((name) => name.startsWith('card-status-'))?.slice('card-status-'.length),
          fill: style.backgroundColor, hidden: ball.getAttribute('aria-hidden'), width, height,
          radius: style.borderRadius, shadow: style.boxShadow,
        };
      }));
      expect(dots).toEqual(expected);
      await tree.screenshot({ path: testInfo.outputPath(`${scheme}-${name}.png`), scale: 'css' });
    }

    await expect(representativeRows.locator('.node-select[aria-current]')).toHaveCount(0);
    await expect(representativeRows.and(page.locator('.selected'))).toHaveCount(0);
    await capture('unselected');
    await treeRow(page, goal.title).locator('.node-select').press('Tab');
    const running = treeRow(page, 'Running child').locator('.node-select');
    await expect(running).toBeFocused();
    await expect(running).toHaveCSS('box-shadow', /inset/);
    await capture('focus');

    for (const { id, title, lifecycle: { status } } of children) {
      if (status === 'cancelled' || status === 'backlog') continue;
      const row = treeRow(page, title);
      const select = row.locator('.node-select');
      await select.click();
      await expect(page).toHaveURL(`/cards/${id}`);
      await expect(row).toHaveClass(/\bselected\b/);
      await expect(select).toHaveAttribute('aria-current', 'true');
      await expect(tree.locator('.tree-node.selected')).toHaveCount(1);
      await expect(tree.locator('.node-select[aria-current]')).toHaveCount(1);
      await expect(page.locator('.card-flow-header .status-badge')).toHaveText(status);
      await capture(id);
    }
  });
}

test('stopped card presentation is purple and unringed across tree, detail, and Dashboard', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const { requests } = await discoverChildren(page);

  const expectedStopped = await resolvedBackground(page, 'var(--card-status-stopped)');
  const expectedRunning = await resolvedBackground(page, 'var(--card-status-running)');
  const expectedGray = await resolvedBackground(page, 'var(--card-status-cancelled)');
  const stoppedRow = treeRow(page, 'Stopped child');
  const stoppedBall = stoppedRow.locator('.state-ball');
  const runningBall = treeRow(page, 'Running child').locator('.state-ball');
  const cancelledBall = treeRow(page, 'Cancelled child').locator('.state-ball');
  expect(expectedStopped).toBe('rgb(111, 66, 193)');
  expect(expectedStopped).not.toBe(expectedRunning);
  await expect(stoppedBall).toHaveCSS('background-color', expectedStopped);
  await expect(runningBall).toHaveCSS('background-color', expectedRunning);
  await expect(cancelledBall).toHaveCSS('background-color', expectedGray);
  await expect(stoppedBall).toHaveCSS('box-shadow', 'none');
  await expect(runningBall).toHaveCSS('box-shadow', 'none');
  await expect(cancelledBall).toHaveCSS('box-shadow', 'none');
  for (const ball of [stoppedBall, runningBall, cancelledBall]) {
    const geometry = await ball.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { width: rect.width, height: rect.height, radius: getComputedStyle(element).borderRadius };
    });
    expect(geometry).toEqual({ width: 8, height: 8, radius: '999px' });
  }
  await expectPaintFits(stoppedBall, stoppedRow);
  expect(await page.locator('.tree-container').evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);

  await stoppedRow.locator('.node-select').click();
  await expect(page).toHaveURL(`/cards/${stoppedId}`);
  const detailBadge = page.locator('.card-flow-header .status-badge');
  const detailDot = detailBadge.locator('.status-badge__dot');
  await expect(detailBadge).toHaveClass(/tone-success/);
  await expect(detailDot).toHaveClass(/status-badge__dot--stopped/);
  await expect(detailDot).toHaveCSS('background-color', expectedStopped);
  await expect(detailDot).toHaveCSS('box-shadow', 'none');
  await expect(detailDot).toHaveCSS('width', '6px');
  await expect(detailDot).toHaveCSS('height', '6px');
  await expectPaintFits(detailDot, detailBadge);

  await page.goBack();
  await treeRow(page, goal.title).locator('.node-select').click();
  await expect(page).toHaveURL(`/cards/${goalId}`);
  const overviewList = page.getByTestId('overview-children');
  await expect(overviewList.locator('a')).toHaveText(childTitles);
  await expect(overviewList.locator('.overview-card-status')).toHaveText(children.map((child) => child.lifecycle.status));
  const stoppedChildStatus = overviewList.locator('li').filter({ has: page.getByRole('link', { name: 'Stopped child', exact: true }) }).locator('.overview-card-status');
  await expect(stoppedChildStatus).toHaveText('stopped');
  expect(requests.filter((entry) => entry === `GET /api/cards/${goalId}/children`)).toHaveLength(1);
});
