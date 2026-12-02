import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { parseOperatorResponse } from '../../../src/contracts/operator-api.js';
import { installOperatorRestRoutes } from './fixtures/operator-rest-fixtures.js';
import { installOperatorWebSocketShim } from './fixtures/operator-websocket-shim.js';

const token = 'synthetic-cards-scroll-token';
const now = '2026-07-17T12:00:00.000Z';
const sourceId = 'card-a';
const goalId = 'card-b';
const targetId = 'card-b-c';
const newId = 'card-b-d';
const obsoleteId = 'card-z-z';

function card(id: string, title: string, children: string[] = [], status: 'backlog' | 'running' | 'blocked' = 'backlog') {
  return {
    id,
    type: id === 'project' ? 'project' : id === goalId ? 'goal' : 'code',
    child_membership: children,
    active_child_order: children,
    title,
    lifecycle: { status, result: status === 'blocked' ? { kind: 'workflow-result', terminal: 'BLOCKED', executor: { kind: 'agent', agent: 'executor' }, node_id: 'execute', outcome: 'blocked', summary: 'blocked', records: [] } : null, error: status === 'blocked' ? 'blocked' : null, completed_at: null },
    operator_summary: { blocked: status === 'blocked', hasError: false, error: null, completedAt: null, stale: false },
    created_by: 'analyst', created_at: now, updated_at: now,
    git: null, status_text: null, status_text_updated_at: null,
    allowedActions: [], version_seq: 1,
  };
}

function segment(index: number): string {
  let value = index;
  let output = '';
  while (value > 0) { value -= 1; output = String.fromCharCode(97 + (value % 26)) + output; value = Math.floor(value / 26); }
  return output;
}
const overflow = Array.from({ length: 28 }, (_, index) => card(`card-${segment(index + 5)}`, `Overflow ${index + 1}`));
const source = card(sourceId, 'Source card', [], 'running');
const goal = card(goalId, 'Collapsed ancestor goal', [targetId, newId]);
const target = { ...card(targetId, 'Deep linked target'), version_seq: 3 };
const targetPrior = { ...target, title: 'Earlier target', version_seq: 2 };
const newlyLinked = card(newId, 'Current detail outside retained slice');
const project = card('project', 'Cards fixture project', [sourceId, goalId, ...overflow.map((entry) => entry.id)], 'running');
const hierarchy=(value:ReturnType<typeof card>)=>({id:value.id,type:value.type,title:value.title,status:value.lifecycle.status,permitted_child_types:value.type==='project'||value.type==='goal'?['code'] as const:[]});
const detailProjection=(value:ReturnType<typeof card>)=>({source:{mode:'off',facts:null},head_id:'11111111-1111-4111-8111-111111111111',id:value.id,type:value.type,title:value.title,lifecycle:value.lifecycle,version_seq:value.version_seq,created_at:value.created_at,updated_at:value.updated_at,allowedActions:value.allowedActions});
const recordsFor = (id: string) => id === targetId ? [
  { name: 'brief.md', format: 'markdown' as const, schema: 'brief.v1', bootstrap: true,current:null },
  { name: 'status.md', format: 'markdown' as const, schema: 'status.v1', bootstrap: false,current:null },
  { name: 'review.md', format: 'markdown' as const, schema: 'review.v1', bootstrap: false,current:null },
  { name: 'decision.md', format: 'markdown' as const, schema: 'decision.v1', bootstrap: false,current:null },
] : id === goalId ? [
  { name: 'brief.md', format: 'markdown' as const, schema: 'brief.v1', bootstrap: true,current:null },
  { name: 'status.md', format: 'markdown' as const, schema: 'status.v1', bootstrap: false,current:null },
  { name: 'review.md', format: 'markdown' as const, schema: 'review.v1', bootstrap: false,current:null },
] : [
  { name: 'brief.md', format: 'markdown' as const, schema: 'brief.v1', bootstrap: true,current:null },
  { name: 'status.md', format: 'markdown' as const, schema: 'status.v1', bootstrap: false,current:null },
];

type RecordReply = { status: number; content?: string };
type BranchReply = { result: 'children' | 'empty' | 'failure'; pending?: Promise<void> };
type Fixture = { requests: string[]; omitNewEdge: boolean; missingDetails: Set<string>; detailDelay: Map<string, Promise<void>>; hierarchyDelay: Map<string, Promise<void>>; goalReplies: BranchReply[]; recordDelay: Map<string, Promise<void>>; historyDelay: Map<string, Promise<void>>; recordReplies: Map<string, RecordReply[]> };
async function json(route: Route, payload: unknown, status = 200) { await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) }); }

async function install(page: Page): Promise<Fixture> {
  await page.addInitScript((value) => localStorage.setItem('saivage_api_token', value), token);
  await installOperatorWebSocketShim(page);
  await installOperatorRestRoutes(page);
  const fixture: Fixture = { requests: [], omitNewEdge: false, missingDetails: new Set(), detailDelay: new Map(), hierarchyDelay: new Map(), goalReplies: [], recordDelay: new Map(), historyDelay: new Map(), recordReplies: new Map() };
  await page.route('**/api/cards**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    fixture.requests.push(`${request.method()} ${url.pathname}`);
    if (request.method() !== 'GET') return route.fallback();
    if (url.pathname === '/api/cards/project/children') {
      await fixture.hierarchyDelay.get('project');
      return json(route, parseOperatorResponse('cards.children', 200, { parent: hierarchy(project), children: [source, goal, ...overflow].map(hierarchy) }));
    }
    if (url.pathname === `/api/cards/${goalId}/children`) {
      const reply = fixture.goalReplies.shift();
      await reply?.pending;
      if (reply?.result === 'failure') return json(route, parseOperatorResponse('cards.children', 500, { error: 'InternalServerError', message: branchFailure }), 500);
      const children = reply?.result === 'empty' ? [] : fixture.omitNewEdge ? [target] : [target, newlyLinked];
      return json(route, parseOperatorResponse('cards.children', 200, { parent: hierarchy(goal), children: children.map(hierarchy) }));
    }
    if (url.pathname === `/api/cards/${targetId}/history`) {
      await fixture.historyDelay.get(targetId);
      return json(route, parseOperatorResponse('cards.history.list', 200, { card_id: targetId, versions: [{ entry_id: '11111111-1111-4111-8111-111111111111', version: 2, published_at: now, artifact_kind: 'card-version', change: { summary: 'title updated', changed_fields: ['title'], actor: 'planner' } }], total: 1 }));
    }
    if (url.pathname === `/api/cards/${targetId}/history/2`) {
      const { operator_summary: _operatorSummary, allowedActions: _allowedActions, ...snapshot } = targetPrior;
      return json(route, parseOperatorResponse('cards.history.get', 200, { card_id: targetId, version: 2, entry_id: '11111111-1111-4111-8111-111111111111', published_at: now, artifact: { kind: 'card-version', card: snapshot, change: { summary: 'title updated', changed_fields: ['title'], actor: 'planner' } } }));
    }
    if (url.pathname === `/api/cards/${targetId}/diff`) {
      return json(route, parseOperatorResponse('cards.diff', 200, { card_id: targetId, from: 2, to: { kind: 'current', head_id:'11111111-1111-4111-8111-111111111111', version_seq: 3, history_version: 3 }, diff: [{ field: 'title', before: 'Earlier target', after: target.title }] }));
    }
    const childrenMatch = url.pathname.match(/^\/api\/cards\/([^/]+)\/children$/);
    if (childrenMatch) {
      const id = decodeURIComponent(childrenMatch[1]!);
      const found = [source, target, newlyLinked, ...overflow].find((entry) => entry.id === id);
      return found ? json(route, parseOperatorResponse('cards.children', 200, { parent: hierarchy(found), children: [] })) : json(route, { error: 'Card not found', cardId: id }, 404);
    }
    const recordMatch=url.pathname.match(/^\/api\/cards\/([^/]+)\/records\/([^/]+)$/);
    if(recordMatch){const cardId=decodeURIComponent(recordMatch[1]!);const name=decodeURIComponent(recordMatch[2]!);const stem=name.replace(/\.md$/,'');const key=`${cardId}:${stem}`;await fixture.recordDelay.get(key);const queued=fixture.recordReplies.get(key)?.shift();if(queued&&queued.status!==200)return json(route,queued.status===404?{error:'card_record_not_found',cardId,name}:{error:'InternalServerError',message:'Internal server error'},queued.status);if(!queued&&name!=='brief.md')return json(route,{error:'card_record_not_found',cardId,name},404);const content=queued?.content??(cardId===targetId?`Continue with [[card:${sourceId}|Source card]].`:'Brief content');return json(route,parseOperatorResponse('cards.records.get',200,{card_id:cardId,record:{head_id:'11111111-1111-4111-8111-111111111111',name,revision:2,current_url:`record:///${name}?card=${cardId}`,accepted_version_url:`record:///${name}?card=${cardId}&v=2`,state:'closed',baseline:null,accepted:{source_version:2,source_entry_id:'11111111-1111-4111-8111-111111111111',committed_at:now,author:{kind:'agent',agent:'analyst'},card_version_seq:1,card_history_version:1,card_history_entry_id:'11111111-1111-4111-8111-111111111111',content,content_sha256:'a'.repeat(64),size_bytes:content.length},draft:null,effective_content_source:'accepted'}}));}
    const recordsMatch=url.pathname.match(/^\/api\/cards\/([^/]+)\/records$/);
    if(recordsMatch){const id=decodeURIComponent(recordsMatch[1]!);return json(route,parseOperatorResponse('cards.records.list',200,{card_id:id,records:recordsFor(id)}));}
    const detailMatch = url.pathname.match(/^\/api\/cards\/([^/]+)$/);
    if (detailMatch) {
      const id = decodeURIComponent(detailMatch[1]!);
      await fixture.detailDelay.get(id);
      if (fixture.missingDetails.has(id)) return json(route, { error: 'Card not found', cardId: id }, 404);
      const found = [project, source, goal, target, newlyLinked, ...overflow].find((entry) => entry.id === id);
      const detailCard = found && id === goalId ? { ...found, title: 'Detail authority goal' } : found;
      return detailCard ? json(route, parseOperatorResponse('cards.get', 200, { card: detailProjection(detailCard) })) : json(route, { error: 'Card not found', cardId: id }, 404);
    }
    return route.fallback();
  });
  await page.route('**/api/files/content**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.searchParams.get('path') ?? '';
    if (!path.startsWith('record:///')) return route.fallback();
    throw new Error(`Cards must not use generic Files record URL '${path}'.`);
  });
  return fixture;
}

const branchFailure = 'Internal server error';
const branchRequest = `GET /api/cards/${goalId}/children`;
function treeTitle(page: Page, title: string) {
  return page.getByText(title, { exact: true }).and(page.locator('.node-title'));
}
function treeButton(page: Page, title: string) {
  return page.locator('.node-select').filter({ has: treeTitle(page, title) });
}
function selected(page: Page) { return page.locator('.tree-node > .node-select[aria-current="true"]'); }
function flowTitle(page: Page) { return page.getByTestId('card-flow-title'); }
function holdGoalReply(fixture: Fixture, result: BranchReply['result']): () => void {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  fixture.goalReplies.push({ result, pending });
  return release;
}
async function expectVisibleKeyboardFocus(button: Locator): Promise<void> {
  await expect(button).toBeFocused();
  await expect.poll(() => button.evaluate((element) => {
    const style = getComputedStyle(element);
    return element.matches(':focus-visible') && (style.boxShadow !== 'none'
      || (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0));
  })).toBe(true);
}
async function expectInspected(page: Page, id: string, title: string): Promise<void> {
  await expect(page).toHaveURL(`/cards/${id}`);
  await expect(selected(page)).toHaveCount(1);
  await expect(selected(page).locator('.node-title')).toHaveText(title);
  await expect(flowTitle(page)).toHaveText(title);
  await expect(page.getByTestId('card-flow-id')).toHaveText(id);
}
function goalControls(page: Page) {
  const row = page.locator('.tree-node').filter({ has: treeTitle(page, goal.title) });
  return {
    toggle: row.locator('button.node-toggle'),
    choice: row.locator('button.node-select'),
    retry: row.locator('button.node-retry'),
    diagnostic: page.locator('.tree-list > li').filter({ has: row }).locator('.node-error'),
  };
}
function ownedReads(fixture: Fixture): string[] {
  return fixture.requests.filter((entry) => /^GET \/api\/cards\/[^/]+(?:\/children)?$/.test(entry));
}
async function invalidateGoal(page: Page): Promise<void> {
  await page.evaluate((id) => window.__saivageWsFixture?.emit({ t: 'invalidate', resource: 'cards', scope: 'children', card_id: id }), goalId);
}
async function navigateSpa(page: Page, path: string): Promise<void> {
  await page.evaluate((nextPath) => {
    window.history.pushState({}, '', nextPath);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

test('cold deep route requests only represented ancestor slices and separate detail', async ({ page }) => {
  const fixture = await install(page);
  await page.goto(`/cards/${targetId}`);
  await expect(selected(page)).toContainText('Deep linked target');
  await expect(flowTitle(page)).toContainText('Deep linked target');
  await expect.poll(() => fixture.requests).toEqual(expect.arrayContaining([
    'GET /api/cards/project/children',
    `GET /api/cards/${goalId}/children`,
    `GET /api/cards/${targetId}`,
  ]));
  expect(fixture.requests).not.toContain('GET /api/cards');
  expect(fixture.requests).not.toContain(`GET /api/cards/${sourceId}/children`);
});

test('collapsed branch is lazy, expands once in committed order, and never refreshes a successful slice', async ({ page }) => {
  const fixture = await install(page);
  await page.goto('/cards');
  await expect(page.locator('.tree-node').filter({ hasText: 'Collapsed ancestor goal' })).toBeVisible();
  expect(fixture.requests).not.toContain(`GET /api/cards/${goalId}/children`);
  await page.getByRole('button', { name: 'Discover children of Collapsed ancestor goal', exact: true }).click();
  await expect(page.locator('.tree-node').filter({ hasText: 'Deep linked target' })).toBeVisible();
  const branchRows = page.locator('.tree-node').filter({ hasText: /Deep linked target|Current detail outside retained slice/ });
  await expect(branchRows).toHaveCount(2);
  await page.getByRole('button', { name: 'Collapse Collapsed ancestor goal', exact: true }).click();
  await page.getByRole('button', { name: 'Expand Collapsed ancestor goal', exact: true }).click();
  expect(fixture.requests.filter((entry) => entry === `GET /api/cards/${goalId}/children`)).toHaveLength(1);
});

for (const activation of ['mouse', 'Enter', 'Space'] as const) {
  test(`branch actions and exact child selection are independent by ${activation}`, async ({ page }) => {
    const fixture = await install(page);
    const releaseDiscover = holdGoalReply(fixture, 'failure');
    const releaseRetry = holdGoalReply(fixture, 'children');
    const { toggle, choice, retry, diagnostic } = goalControls(page);
    const child = treeButton(page, target.title);
    const keyboard = activation !== 'mouse';
    const reader = activation === 'Enter' && process.env.SAIVAGE_TREE_SCREEN_READER === '1';

    await page.goto(`/cards/${sourceId}`);
    await expectInspected(page, sourceId, source.title);
    const baseline = ownedReads(fixture);
    expect(baseline).not.toContain(branchRequest);
    const checkBranchOnly = async (count: number) => {
      await expectInspected(page, sourceId, source.title);
      expect(ownedReads(fixture)).toEqual([...baseline, ...Array<string>(count).fill(branchRequest)]);
    };
    const activate = async (control: Locator, manual = false) => {
      if (!keyboard) return control.click();
      await expect(control).toBeFocused();
      if (reader && manual) await page.pause();
      else await page.keyboard.press(activation);
    };

    const forced = page.getByRole('button', { name: `${project.title}: Expanded to show selected card`, exact: true });
    await expect(forced).toBeDisabled();
    await expect(forced).toHaveAttribute('aria-expanded', 'true');
    await expect(toggle).toHaveAccessibleName(`Discover children of ${goal.title}`);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    if (keyboard) {
      await treeButton(page, project.title).focus();
      await page.keyboard.press('Tab');
      await expect(selected(page)).toBeFocused();
      await page.keyboard.press('Tab');
      await expectVisibleKeyboardFocus(toggle);
    }

    await activate(toggle, true);
    await expect(toggle).toBeDisabled();
    await expect(toggle).toHaveAccessibleName(`Loading children of ${goal.title}`);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(child).toHaveCount(0);
    await expect(retry).toHaveCount(0);
    if (keyboard) await expectVisibleKeyboardFocus(choice);
    await checkBranchOnly(1);
    if (reader) await page.pause();
    releaseDiscover();
    await expect(toggle).toHaveAccessibleName(`Keep ${goal.title} closed after retry`);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(child).toHaveCount(0);
    await expect(diagnostic).toContainText(branchFailure);
    await expect(retry).toHaveAccessibleName(`Retry children of ${goal.title}`);
    await expect(retry).toHaveAccessibleDescription(branchFailure);
    await expect(toggle).toHaveAccessibleDescription(branchFailure);
    if (keyboard) {
      await expectVisibleKeyboardFocus(choice);
      await page.keyboard.press('Shift+Tab');
    }
    await checkBranchOnly(1);

    for (const name of [`Show children of ${goal.title} if retry succeeds`, `Keep ${goal.title} closed after retry`]) {
      await activate(toggle, true);
      await expect(toggle).toHaveAccessibleName(name);
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(diagnostic).toContainText(branchFailure);
      await expect(retry).toBeVisible();
      await expect(child).toHaveCount(0);
      if (keyboard) await expectVisibleKeyboardFocus(toggle);
      await checkBranchOnly(1);
    }
    if (keyboard) {
      await page.keyboard.press('Tab');
      await expect(choice).toBeFocused();
      await page.keyboard.press('Tab');
      await expectVisibleKeyboardFocus(retry);
    }
    await activate(retry, true);
    await expect(retry).toHaveCount(0);
    await expect(toggle).toBeDisabled();
    if (keyboard) await expectVisibleKeyboardFocus(choice);
    await checkBranchOnly(2);
    if (reader) await page.pause();
    releaseRetry();
    await expect(child).toBeVisible();
    await expect(toggle).toHaveAccessibleName(`Collapse ${goal.title}`);
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(retry).toHaveCount(0);
    if (keyboard) {
      await expectVisibleKeyboardFocus(choice);
      await page.keyboard.press('Shift+Tab');
    }
    await checkBranchOnly(2);

    await activate(toggle);
    await expect(child).toHaveCount(0);
    await expect(toggle).toHaveAccessibleName(`Expand ${goal.title}`);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    if (keyboard) await expectVisibleKeyboardFocus(toggle);
    await checkBranchOnly(2);
    await activate(toggle);
    await expect(child).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    if (keyboard) await expectVisibleKeyboardFocus(toggle);
    await checkBranchOnly(2);

    if (keyboard) {
      await page.keyboard.press('Tab');
      await expect(choice).toBeFocused();
      await page.keyboard.press('Tab');
      await expectVisibleKeyboardFocus(child);
    }
    await activate(child, true);
    await expectInspected(page, targetId, target.title);
    expect(ownedReads(fixture)).toEqual([...baseline, branchRequest, branchRequest, `GET /api/cards/${targetId}`]);
    await page.goBack();
    await expectInspected(page, sourceId, source.title);
  });
}

for (const moveFocus of [false, true]) {
  test(`held Discover accepts empty without ${moveFocus ? 'reclaiming moved focus' : 'losing the handoff'}`, async ({ page }) => {
    const fixture = await install(page);
    const release = holdGoalReply(fixture, 'empty');
    const { toggle, choice, retry } = goalControls(page);
    await page.goto(`/cards/${sourceId}`);
    await expectInspected(page, sourceId, source.title);
    const baseline = ownedReads(fixture);
    await selected(page).focus();
    await page.keyboard.press('Tab');
    await expectVisibleKeyboardFocus(toggle);
    await page.keyboard.press('Enter');
    await expect(toggle).toBeDisabled();
    await expectVisibleKeyboardFocus(choice);
    await expectInspected(page, sourceId, source.title);
    expect(ownedReads(fixture)).toEqual([...baseline, branchRequest]);
    const focus = moveFocus ? treeButton(page, 'Overflow 1') : choice;
    if (moveFocus) await page.keyboard.press('Tab');
    await expectVisibleKeyboardFocus(focus);
    release();
    await expect(toggle).toHaveCount(0);
    await expect(retry).toHaveCount(0);
    await expect(treeButton(page, target.title)).toHaveCount(0);
    await expectVisibleKeyboardFocus(focus);
    await expectInspected(page, sourceId, source.title);
    expect(ownedReads(fixture)).toEqual([...baseline, branchRequest]);
  });
}

test.describe('held Retry on a failed refresh', () => {
  for (const moveFocus of [false, true]) {
    test(`accepts empty without ${moveFocus ? 'reclaiming moved focus' : 'losing the handoff'}`, async ({ page }) => {
      await retryFailedRefresh(page, moveFocus);
    });
  }
});

async function retryFailedRefresh(page: Page, moveFocus: boolean) {
  const fixture = await install(page);
  const { toggle, choice, retry, diagnostic } = goalControls(page);
  const child = treeButton(page, target.title);
  await page.goto(`/cards/${sourceId}`);
  await expectInspected(page, sourceId, source.title);
  const baseline = ownedReads(fixture);
  await toggle.click();
  await expect(child).toBeVisible();
  fixture.goalReplies.push({ result: 'failure' });
  await invalidateGoal(page);
  await expect(retry).toBeVisible();
  await expect(diagnostic).toContainText(`Stale: ${branchFailure}`);
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(child).toBeVisible();
  await expectInspected(page, sourceId, source.title);
  expect(ownedReads(fixture)).toEqual([...baseline, branchRequest, branchRequest]);

  const releaseFailure = holdGoalReply(fixture, 'failure');
  await choice.focus();
  await page.keyboard.press('Tab');
  await expectVisibleKeyboardFocus(retry);
  await page.keyboard.press('Space');
  await expect(retry).toHaveCount(0);
  await expectVisibleKeyboardFocus(choice);
  await expect(child).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expectInspected(page, sourceId, source.title);
  expect(ownedReads(fixture)).toEqual([...baseline, ...Array<string>(3).fill(branchRequest)]);
  releaseFailure();
  await expect(retry).toBeVisible();
  await expect(diagnostic).toContainText(branchFailure);
  await expectVisibleKeyboardFocus(choice);
  await expectInspected(page, sourceId, source.title);
  expect(ownedReads(fixture)).toEqual([...baseline, ...Array<string>(3).fill(branchRequest)]);

  const releaseEmpty = holdGoalReply(fixture, 'empty');
  await page.keyboard.press('Tab');
  await expect(retry).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(retry).toHaveCount(0);
  await expectVisibleKeyboardFocus(choice);
  await expect(child).toBeVisible();
  await expectInspected(page, sourceId, source.title);
  expect(ownedReads(fixture)).toEqual([...baseline, ...Array<string>(4).fill(branchRequest)]);
  const focus = moveFocus ? treeButton(page, 'Overflow 1') : choice;
  if (moveFocus) {
    for (const title of [target.title, newlyLinked.title, 'Overflow 1']) {
      await page.keyboard.press('Tab');
      await expectVisibleKeyboardFocus(treeButton(page, title));
    }
  }
  releaseEmpty();
  await expect(toggle).toHaveCount(0);
  await expect(retry).toHaveCount(0);
  await expect(diagnostic).toHaveCount(0);
  await expect(child).toHaveCount(0);
  await expectVisibleKeyboardFocus(focus);
  await expectInspected(page, sourceId, source.title);
  expect(ownedReads(fixture)).toEqual([...baseline, ...Array<string>(4).fill(branchRequest)]);
}

test('retained stale slice can leave current detail visible without a selected row', async ({ page }) => {
  const fixture = await install(page);
  fixture.omitNewEdge = true;
  await page.goto(`/cards/${targetId}`);
  await expect(selected(page)).toContainText('Deep linked target');
  const branchReads = fixture.requests.filter((entry) => entry === `GET /api/cards/${goalId}/children`).length;
  await navigateSpa(page, `/cards/${newId}`);
  await expect(page).toHaveURL(`/cards/${newId}`);
  await expect(flowTitle(page)).toContainText('Current detail outside retained slice');
  await expect(selected(page)).toHaveCount(0);
  expect(fixture.requests.filter((entry) => entry === `GET /api/cards/${goalId}/children`)).toHaveLength(branchReads);
  expect(fixture.requests).not.toContain(`GET /api/cards/${newId}/children`);
});

test('direct obsolete card URL explains terminal absence and retains the tree', async ({ page }) => {
  const fixture = await install(page);
  fixture.missingDetails.add(obsoleteId);
  await page.goto('/cards');
  const tree = page.locator('.tree-container');
  await expect(page.locator('.tree-node').filter({ hasText: 'Source card' })).toBeVisible();
  await tree.evaluate((element) => element.setAttribute('data-identity', 'obsolete-retained'));
  const rootReads = fixture.requests.filter((entry) => entry === 'GET /api/cards/project/children').length;
  await navigateSpa(page, `/cards/${obsoleteId}`);
  await expect(page.getByText('Card not found', { exact: true })).toBeVisible();
  await expect(page.getByText('This card is not available in the current hierarchy. This link may be obsolete after a reset.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0);
  await expect.poll(() => fixture.requests.filter((entry) => entry === `GET /api/cards/${obsoleteId}`).length).toBe(1);
  await expect(tree).toHaveAttribute('data-identity', 'obsolete-retained');
  await page.goBack(); await expect(page).toHaveURL('/cards'); await expect(tree).toHaveAttribute('data-identity', 'obsolete-retained');
  expect(fixture.requests.filter((entry) => entry === `GET /api/cards/${obsoleteId}`)).toHaveLength(1); expect(fixture.requests.filter((entry) => entry === 'GET /api/cards/project/children')).toHaveLength(rootReads);
  await page.goForward(); await expect(page).toHaveURL(`/cards/${obsoleteId}`); await expect.poll(() => fixture.requests.filter((entry) => entry === `GET /api/cards/${obsoleteId}`).length).toBe(2); await expect(page.getByText('Card not found', { exact: true })).toBeVisible();
  expect(fixture.requests.filter((entry) => entry === 'GET /api/cards/project/children')).toHaveLength(rootReads);
  await navigateSpa(page, `/cards/${sourceId}`); await expect(flowTitle(page)).toContainText('Source card'); expect(fixture.requests.filter((entry) => entry === `GET /api/cards/${sourceId}`)).toHaveLength(1);
});

test('refresh detail 404 aborts selected resources, blocks healing fan-out, and leaves hierarchy independently refreshable', async ({ page }) => {
  const fixture = await install(page); await page.goto(`/cards/${targetId}?facet=records`);
  await expect(flowTitle(page)).toContainText('Deep linked target');
  await expect(page.getByText('title updated', { exact: true }).first()).toBeVisible(); await expect(page.getByText('Changed by planner', { exact: true }).first()).toBeVisible(); await expect(page.getByText('Published at', { exact: true })).toBeVisible(); await expect(page.getByText('Diff vs current card', { exact: true })).toBeVisible();
  const tree = page.locator('.tree-container'); await tree.evaluate((element) => element.setAttribute('data-identity', 'refresh-404-retained'));
  let releaseRecord!: () => void; let releaseHistory!: () => void;
  fixture.recordDelay.set(`${targetId}:brief`, new Promise<void>((resolve) => { releaseRecord = resolve; })); fixture.historyDelay.set(targetId, new Promise<void>((resolve) => { releaseHistory = resolve; }));
  const briefPath = `GET /api/cards/${targetId}/records/brief.md`;
  const briefBefore = fixture.requests.filter((entry) => entry === briefPath).length; const historyBefore = fixture.requests.filter((entry) => entry === `GET /api/cards/${targetId}/history`).length;
  await page.evaluate((frames) => { for (const frame of frames) window.__saivageWsFixture?.emit(frame); }, [
    { t: 'invalidate', resource: 'cards', scope: 'record', card_id: targetId, record_name: 'brief.md' },
    { t: 'invalidate', resource: 'cards', scope: 'history', card_id: targetId },
  ]);
  await expect.poll(() => fixture.requests.filter((entry) => entry === briefPath).length).toBe(briefBefore + 1); await expect.poll(() => fixture.requests.filter((entry) => entry === `GET /api/cards/${targetId}/history`).length).toBe(historyBefore + 1);
  fixture.missingDetails.add(targetId); await page.evaluate((frame) => window.__saivageWsFixture?.emit(frame), { t: 'invalidate', resource: 'cards', scope: 'detail', card_id: targetId });
  await expect(page.getByText('Card not found', { exact: true })).toBeVisible(); await expect(flowTitle(page)).toHaveCount(0); await expect(page.getByText('title updated', { exact: true })).toHaveCount(0); await expect(page.getByText(/Continue with/)).toHaveCount(0);
  releaseRecord(); releaseHistory(); await page.evaluate(() => Promise.resolve()); await expect(page.getByText('Card not found', { exact: true })).toBeVisible();
  const selectedReads = () => fixture.requests.filter((entry) => entry === `GET /api/cards/${targetId}` || entry.startsWith(`GET /api/cards/${targetId}/records`) || entry.startsWith(`GET /api/cards/${targetId}/history`) || entry.startsWith(`GET /api/cards/${targetId}/diff`)).length;
  const selectedBaseline = selectedReads();
  await page.evaluate((frames) => { for (const frame of frames) window.__saivageWsFixture?.emit(frame); }, [
    { t: 'invalidate', resource: 'cards', scope: 'detail', card_id: targetId },
    { t: 'invalidate', resource: 'cards', scope: 'record', card_id: targetId, record_name: 'brief.md' },
    { t: 'invalidate', resource: 'cards', scope: 'history', card_id: targetId },
    { t: 'invalidate', resource: 'cards', scope: 'diff', card_id: targetId },
  ]); await page.evaluate(() => Promise.resolve()); expect(selectedReads()).toBe(selectedBaseline);
  const goalBefore = fixture.requests.filter((entry) => entry === `GET /api/cards/${goalId}/children`).length;
  await page.evaluate((frame) => window.__saivageWsFixture?.emit(frame), { t: 'invalidate', resource: 'cards', scope: 'children', card_id: goalId }); await expect.poll(() => fixture.requests.filter((entry) => entry === `GET /api/cards/${goalId}/children`).length).toBe(goalBefore + 1);
  const rootBefore = fixture.requests.filter((entry) => entry === 'GET /api/cards/project/children').length; const goalAfterInvalidate = fixture.requests.filter((entry) => entry === `GET /api/cards/${goalId}/children`).length;
  await page.evaluate(() => window.__saivageWsFixture?.closeAll()); await expect.poll(() => fixture.requests.filter((entry) => entry === 'GET /api/cards/project/children').length).toBe(rootBefore + 1); await expect.poll(() => fixture.requests.filter((entry) => entry === `GET /api/cards/${goalId}/children`).length).toBe(goalAfterInvalidate + 1);
  expect(selectedReads()).toBe(selectedBaseline); await expect(tree).toHaveAttribute('data-identity', 'refresh-404-retained'); await expect(page.getByText('Card not found', { exact: true })).toBeVisible();
});

test('rapid route navigation supersedes a pending deep reveal without cancelling shared root work', async ({ page }) => {
  const fixture = await install(page);
  let releaseRoot!: () => void;
  fixture.hierarchyDelay.set('project', new Promise<void>((resolve) => { releaseRoot = resolve; }));
  await page.goto(`/cards/${targetId}`);
  await expect(flowTitle(page)).toContainText('Deep linked target');
  await navigateSpa(page, `/cards/${sourceId}`);
  await expect(page).toHaveURL(`/cards/${sourceId}`);
  releaseRoot();
  await expect(flowTitle(page)).toContainText('Source card');
  await expect(selected(page)).toContainText('Source card');
  expect(fixture.requests).not.toContain(`GET /api/cards/${goalId}/children`);
  expect(fixture.requests.filter((entry) => entry === 'GET /api/cards/project/children')).toHaveLength(1);
  await page.goBack();
  await expect(page).toHaveURL(`/cards/${targetId}`);
  await expect(selected(page)).toContainText('Deep linked target');
  await page.goForward();
  await expect(page).toHaveURL(`/cards/${sourceId}`);
  await expect(selected(page)).toContainText('Source card');
  expect(fixture.requests.filter((entry) => entry === 'GET /api/cards/project/children')).toHaveLength(1);
});

test('canonical record links navigate to their exact card route', async ({ page }) => {
  await install(page);
  await page.goto(`/cards/${targetId}?facet=records`);
  await expect(page.getByRole('link', { name: 'Source card' })).toBeVisible();
  await page.getByRole('link', { name: 'Source card' }).click();
  await expect(page).toHaveURL(`/cards/${sourceId}`);
  await expect(flowTitle(page)).toContainText('Source card');
});

test('hierarchy rows and selected detail retain disjoint authority in both completion orders', async ({ page }) => {
  const fixture = await install(page);
  let releaseHierarchy!: () => void;
  fixture.hierarchyDelay.set('project', new Promise<void>((resolve) => { releaseHierarchy = resolve; }));
  await page.goto(`/cards/${goalId}`);
  await expect(flowTitle(page)).toContainText('Detail authority goal');
  releaseHierarchy();
  await expect(page.locator('.tree-node').filter({ hasText: 'Collapsed ancestor goal' })).toBeVisible();
  await expect(page.locator('.tree-node').filter({ hasText: 'Detail authority goal' })).toHaveCount(0);

  fixture.hierarchyDelay.clear();
  let releaseDetail!: () => void;
  fixture.detailDelay.set(goalId, new Promise<void>((resolve) => { releaseDetail = resolve; }));
  await page.reload();
  await expect(page.locator('.tree-node').filter({ hasText: 'Collapsed ancestor goal' })).toBeVisible();
  await expect(page.getByText('Loading card', { exact: true })).toBeVisible();
  releaseDetail();
  await expect(flowTitle(page)).toContainText('Detail authority goal');
  await expect(page.locator('.tree-node').filter({ hasText: 'Collapsed ancestor goal' })).toBeVisible();
});

test('tree remains mounted and independently scrollable while detail is delayed', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  const fixture = await install(page);
  await page.goto('/cards');
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  fixture.detailDelay.set(sourceId, pending);
  const tree = page.locator('.tree-container');
  await tree.evaluate((element) => element.setAttribute('data-identity', 'retained'));
  const sourceRow = page.locator('.tree-node').filter({ hasText: 'Source card' });
  await expect(sourceRow).toBeVisible();
  await sourceRow.locator('button.node-select').click();
  await expect(page.getByText('Loading card', { exact: true })).toBeVisible();
  await expect(tree).toHaveAttribute('data-identity', 'retained');
  release();
  await expect(flowTitle(page)).toContainText('Source card');
  const treePane = page.locator('.cockpit-tree-scroll');
  const detailPane = page.locator('.cockpit-center .overview-facet');
  await expect.poll(() => treePane.evaluate((element) => getComputedStyle(element).overflowY)).toBe('auto');
  await expect.poll(() => detailPane.evaluate((element) => getComputedStyle(element).overflowY)).toBe('auto');
});

test('narrow viewport keeps the structural tree beside the inspected card and browser Back returns to the listing', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 720 });
  await install(page);
  await page.goto('/cards');
  const sourceRow = page.locator('.tree-node').filter({ hasText: 'Source card' });
  await expect(sourceRow).toBeVisible();
  await sourceRow.locator('button.node-select').click();
  await expect(page).toHaveURL(`/cards/${sourceId}`);
  await expect(flowTitle(page)).toContainText('Source card');
  await expect(sourceRow).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL('/cards');
  await expect(page.locator('.tree-node').filter({ hasText: 'Source card' })).toBeVisible();
});

test('exact record invalidation retains failed content until one operator Retry', async ({ page }) => {
  const fixture = await install(page);
  fixture.recordReplies.set(`${targetId}:brief`, [
    { status: 200, content: 'Accepted brief remains visible.' },
    { status: 404 },
    { status: 503 },
    { status: 200, content: 'Retried brief replacement.' },
  ]);
  await page.goto(`/cards/${targetId}?facet=records`);
  await expect(page.getByText('Accepted brief remains visible.')).toBeVisible();
  const briefPath = `GET /api/cards/${targetId}/records/brief.md`;
  await page.evaluate((frame) => window.__saivageWsFixture?.emit(frame), { t: 'invalidate', resource: 'cards', scope: 'record', card_id: targetId, record_name: 'brief.md' });
  await expect(page.getByText('Accepted brief remains visible.')).toBeVisible();
  await expect(page.getByText('card_record_not_found')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
  const failedCount = fixture.requests.filter((entry) => entry === briefPath).length;
  await page.evaluate(() => Promise.resolve());
  expect(fixture.requests.filter((entry) => entry === briefPath)).toHaveLength(failedCount);
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('Accepted brief remains visible.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
  await page.evaluate(() => Promise.resolve());
  expect(fixture.requests.filter((entry) => entry === briefPath)).toHaveLength(failedCount + 1);
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('Retried brief replacement.')).toBeVisible();
  expect(fixture.requests.filter((entry) => entry === briefPath)).toHaveLength(failedCount + 2);
});

test('reconnect snapshots loaded scopes once and keeps accepted-empty optional records current on 404', async ({ page }) => {
  const fixture = await install(page);
  await page.goto(`/cards/${targetId}?facet=records`);
  await expect(page.getByText('No review.md record yet.')).toBeVisible();
  const rootBefore = fixture.requests.filter((entry) => entry === 'GET /api/cards/project/children').length;
  const reviewPath = `GET /api/cards/${targetId}/records/review.md`;
  const reviewBefore = fixture.requests.filter((entry) => entry === reviewPath).length;
  await page.evaluate(() => window.__saivageWsFixture?.closeAll());
  await expect.poll(() => fixture.requests.filter((entry) => entry === 'GET /api/cards/project/children').length).toBe(rootBefore + 1);
  await expect.poll(() => fixture.requests.filter((entry) => entry === reviewPath).length).toBe(reviewBefore + 1);
  await expect(page.getByText('No review.md record yet.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(0);
  expect(fixture.requests).not.toContain(`GET /api/cards/${sourceId}/children`);
});

test('switching cards aborts and excludes a late old-card record completion', async ({ page }) => {
  const fixture = await install(page);
  let release!: () => void;
  fixture.recordDelay.set(`${targetId}:brief`, new Promise<void>((resolve) => { release = resolve; }));
  fixture.recordReplies.set(`${targetId}:brief`, [{ status: 200, content: 'Late old-card brief.' }]);
  await page.goto(`/cards/${targetId}?facet=records`);
  await expect(flowTitle(page)).toContainText('Deep linked target');
  await navigateSpa(page, `/cards/${sourceId}`);
  await expect(flowTitle(page)).toContainText('Source card');
  release();
  await page.evaluate(() => Promise.resolve());
  await expect(page.getByText('Late old-card brief.')).toHaveCount(0);
});

test('unselected card history and diff invalidations do not reload the selected history surface', async ({ page }) => {
  const fixture = await install(page);
  await page.goto(`/cards/${targetId}?facet=records`);
  await expect(page.getByRole('heading', { name: 'Card history', exact: true })).toBeVisible();
  await expect(page.getByText('title updated', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Diff vs current card', { exact: true })).toBeVisible();
  const before = [...fixture.requests];
  await page.evaluate((frames) => { for (const frame of frames) window.__saivageWsFixture?.emit(frame); }, [
    { t: 'invalidate', resource: 'cards', scope: 'history', card_id: sourceId },
    { t: 'invalidate', resource: 'cards', scope: 'diff', card_id: sourceId },
  ]);
  await page.evaluate(() => Promise.resolve());
  expect(fixture.requests).toEqual(before);
});

test('exact-record close refreshes only that selected record and unselected targets are ignored', async ({ page }) => {
  const fixture = await install(page);
  fixture.recordReplies.set(`${targetId}:status`, [{ status: 404 }, { status: 200, content: 'Closed status replacement.' }]);
  await page.goto(`/cards/${targetId}?facet=records`);
  await expect(page.getByText('No status.md record yet.')).toBeVisible();
  const before = fixture.requests.length;
  await page.evaluate((frame) => window.__saivageWsFixture?.emit(frame), { t: 'invalidate', resource: 'cards', scope: 'record', card_id: sourceId, record_name: 'review.md' });
  await page.evaluate(() => Promise.resolve());
  expect(fixture.requests).toHaveLength(before);
  await page.evaluate((frame) => window.__saivageWsFixture?.emit(frame), { t: 'invalidate', resource: 'cards', scope: 'record', card_id: targetId, record_name: 'status.md' });
  await expect(page.getByText('Closed status replacement.')).toBeVisible();
  expect(fixture.requests.filter((entry) => entry === `GET /api/cards/${targetId}/records/review.md`)).toHaveLength(1);
});
