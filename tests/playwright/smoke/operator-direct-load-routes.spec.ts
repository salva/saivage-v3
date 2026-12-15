import { expect, test, type Locator, type Page } from '@playwright/test';
import { installOperatorRestRoutes, smokeActionableError, workflowRouteDebugGraphs } from './fixtures/operator-rest-fixtures.js';
import { installOperatorWebSocketShim } from './fixtures/operator-websocket-shim.js';
import { assertPreviewRequestFailures, observePreviewRequestFailures, seedTokenBeforeNavigation, waitForRuntimePair } from './fixtures/operator-preview-sync.js';

declare global {
  interface Window {
    promiseFailures: string[];
    __vueRouter?: BrowserRouter;
  }
}

const syntheticToken = 'synthetic-direct-load-token';

test('REST Analyst send, reconnect and rejected UI actions leave multi-global inventory and browser promises intact', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.addInitScript(() => {
    window.promiseFailures = [];
    window.addEventListener('unhandledrejection', (event) => {
      window.promiseFailures.push(String(event.reason));
    });
  });
  await seedTokenBeforeNavigation(page, syntheticToken);
  await installOperatorWebSocketShim(page);
  const rest = await installOperatorRestRoutes(page);
  await page.goto('/system?section=participants');
  const inventory = page.getByRole('complementary', { name: 'Persisted agent sessions' });
  await expect(inventory).toContainText('agent:analyst:global');
  await expect(inventory).toContainText('agent:oversight:global');
  await inventory.getByRole('button', { name: /agent:oversight:global/ }).click();
  await page.evaluate(() => {
    window.__saivageWsFixture?.emit({ t: 'invalidate', resource: 'agent-membership', scope: 'global-session', session_id: 'agent:analyst:global' });
    window.__saivageWsFixture?.emit({ t: 'invalidate', resource: 'agent-membership', scope: 'global-session', session_id: 'agent:oversight:global' });
  });
  await expect.poll(() => rest.counts.get('GET /api/agents/agent%3Aanalyst%3Aglobal') ?? 0).toBeGreaterThan(0);
  await expect(inventory).toContainText('agent:analyst:global');
  await expect(inventory).toContainText('agent:oversight:global');
  await expect(inventory.getByRole('button', { name: /agent:oversight:global/ })).toHaveClass(/selected/);

  let rejectRefresh = true;
  let rejectSend = false;
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if ((rejectRefresh && request.method() === 'GET' && path === '/api/agents') ||
        (rejectSend && request.method() === 'POST' && path === '/api/chat')) {
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'InternalServerError', message: 'Internal server error' }) });
    }
    return route.fallback();
  });
  await page.getByTestId('route-system').getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByTestId('route-system')).toContainText('Internal server error');
  await expect(inventory).toContainText('agent:analyst:global');
  await expect(inventory).toContainText('agent:oversight:global');
  rejectRefresh = false;

  const composer = page.getByLabel('Analyst chat composer');
  await composer.fill('REST acceptance message');
  await composer.press('Enter');
  await expect.poll(() => rest.chatPosts.length).toBe(1);
  await expect(composer).toHaveValue('');
  expect(rest.chatPosts[0]!.body.content).toContain('REST acceptance message');
  const tickets = rest.counts.get('POST /api/auth/ws-ticket') ?? 0;
  const sockets = await page.evaluate(() => window.__saivageWsFixture?.sockets.length ?? 0);
  await page.evaluate(() => window.__saivageWsFixture?.closeAll());
  await expect.poll(() => rest.counts.get('POST /api/auth/ws-ticket') ?? 0).toBeGreaterThan(tickets);
  await expect.poll(() => page.evaluate(() => window.__saivageWsFixture?.sockets.length ?? 0)).toBeGreaterThan(sockets);
  await expect(page.getByTestId('strip-socket')).toHaveText(/Live|Connected/i);
  await expect.poll(() => page.evaluate(() => (window.__saivageWsFixture?.outbound ?? [])
    .map((frame) => JSON.parse(frame)).filter((frame) => frame.t === 'subscribe' && frame.resource === 'conversation' && frame.id === 'agent:analyst:global').length)).toBeGreaterThan(1);
  rejectSend = true;
  await composer.fill('Preserve rejected draft');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.chat-status-error')).toContainText('Internal server error');
  await expect(composer).toHaveValue('Preserve rejected draft');
  expect(await page.evaluate(() => (window.__saivageWsFixture?.outbound ?? []).map((frame) => JSON.parse(frame)).some((frame) => frame.type === 'message'))).toBe(false);
  expect(pageErrors).toEqual([]);
  expect(await page.evaluate(() => window.promiseFailures)).toEqual([]);
  expect(rest.unknown).toEqual([]);
});

const smokeCardId = 'card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa';

const directRouteCases = [
  { path: '/cards', root: '[data-testid="route-cockpit"]', bodyText: /Select a card to inspect|Synthetic Project/i },
  { path: `/cards/${smokeCardId}`, root: '[data-testid="route-cockpit"]', bodyText: /Inspecting|Synthetic dashboard smoke card/i },
  { path: '/agents/agent:analyst:global', root: '[data-testid="route-cockpit"]', bodyText: /Global session|analyst/i },
  { path: '/files', root: '[data-testid="route-files"]', bodyText: /Metadata|plan\.json/i },
  { path: '/', root: '[data-testid="route-cockpit"]', bodyText: /Inspecting|Synthetic dashboard smoke card/i },
] as const;

const systemSectionResources = [
  'GET /api/debug/errors',
  'GET /api/agents',
  'GET /api/mcp/tools',
  'GET /api/control-actions',
] as const;

async function expectSystemStripFits(strip: Locator) {
  const buttons = strip.getByRole('button');
  await expect(buttons).toHaveCount(12);
  for (const button of await buttons.all()) await expect(button).toBeVisible();
  const fit = await strip.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    return {
      stripFitsViewport: bounds.left >= 0 && bounds.right <= document.documentElement.clientWidth,
      overflow: element.scrollWidth - element.clientWidth,
      clippedLabels: Array.from(element.querySelectorAll('button')).flatMap(button => {
        const { left, right, top, bottom } = button.getBoundingClientRect();
        return left < bounds.left || right > bounds.right || top < bounds.top || bottom > bounds.bottom ||
          button.scrollWidth > button.clientWidth || button.scrollHeight > button.clientHeight
          ? [button.textContent?.trim()]
          : [];
      }),
    };
  });
  expect(fit).toEqual({ stripFitsViewport: true, overflow: 0, clippedLabels: [] });
}

type BrowserRouter = {
  currentRoute: {
    value: {
      path: string;
      fullPath: string;
      name: string | undefined;
      params: Record<string, string | string[]>;
      query: Record<string, unknown>;
      hash: string;
      matched: unknown[];
    };
  };
  replace(this: BrowserRouter, ...args: unknown[]): Promise<unknown>;
};

async function routerState(page: Page) {
  return page.evaluate(() => {
    const route = window.__vueRouter?.currentRoute.value;
    const { pathname, search, hash } = window.location;
    return {
      locationPath: pathname,
      locationFullPath: `${pathname}${search}${hash}`,
      routePath: route?.path,
      fullPath: route?.fullPath,
      name: route?.name,
      params: route?.params,
      query: route?.query,
      hash: route?.hash,
      matchedCount: route?.matched.length ?? 0,
    };
  });
}

async function expectExactRoute(page: Page, fullPath: string, decoded: {
  name: string;
  params: Record<string, string>;
  query: Record<string, string>;
  hash: string;
}) {
  const [pathname] = fullPath.split(/[?#]/, 1);
  await expect.poll(() => routerState(page), { message: `${fullPath} exact browser and router state` }).toStrictEqual({
    locationPath: pathname,
    locationFullPath: fullPath,
    routePath: pathname,
    fullPath,
    ...decoded,
    matchedCount: 1,
  });
}

test('production browser direct loads initialize router and render route-owned bodies', async ({ page, baseURL }) => {
  if (!baseURL) throw new Error('baseURL required'); const failures=observePreviewRequestFailures(page,baseURL);
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await seedTokenBeforeNavigation(page, syntheticToken);
  await installOperatorWebSocketShim(page);
  const rest = await installOperatorRestRoutes(page, {
    chatToolInvocations: [{ tool: 'navigate_back', params: {}, result: { success: true, data: { intent: 'navigate_back' } } }],
  });

  for (const routeCase of directRouteCases) {
    await waitForRuntimePair(page,()=>page.goto(routeCase.path,{waitUntil:'networkidle'}));

    const routeRoot = page.locator(routeCase.root);
    await expect(routeRoot, `${routeCase.path} route root`).toHaveCount(1);
    await expect(routeRoot, `${routeCase.path} route-owned body content`).toContainText(routeCase.bodyText);

    await expect.poll(() => routerState(page), { message: `${routeCase.path} router state` }).toMatchObject({
      locationPath: routeCase.path,
      routePath: routeCase.path,
    });
    expect((await routerState(page)).matchedCount, `${routeCase.path} router matched records`).toBeGreaterThan(0);
  }

  const cockpit = page.getByTestId('route-cockpit');
  async function expectHome() {
    await expectExactRoute(page, '/', { name: 'home', params: {}, query: {}, hash: '' });
    const inspecting = cockpit.getByTestId('cockpit-inspecting');
    await expect(inspecting).toHaveText('Inspecting Synthetic dashboard smoke card');
    await expect(inspecting).toBeVisible();
  }

  const deepPath = '/agents/agent%3Aoversight%3Aglobal?entry=msg-agent%3Aoversight%3Aglobal-1#an%63hor';
  const oversightSession = 'agent:oversight:global';
  const oversightEntry = 'msg-agent:oversight:global-1';
  async function expectOversight() {
    await expectExactRoute(page, deepPath, {
      name: 'agent-detail',
      params: { id: oversightSession },
      query: { entry: oversightEntry },
      hash: '#anchor',
    });
    const header = cockpit.getByTestId('session-global-header');
    await expect(header.getByRole('heading', { name: 'oversight — Global session', exact: true })).toBeVisible();
    await expect(header.getByText(oversightSession, { exact: true })).toBeVisible();
    const target = cockpit.locator('[aria-label="Exact session reader"] .targeted-conversation-entry');
    await expect(target).toHaveAttribute('data-entry-id', oversightEntry);
    await expect(target.getByText('Synthetic agent transcript.', { exact: true })).toBeVisible();
  }

  // The final matrix document is the immediate browser predecessor of this cold entry.
  await expectHome();
  await waitForRuntimePair(page, () => page.goto(deepPath));
  await expectOversight();

  const analyst = page.getByRole('region', { name: 'Analyst chat', exact: true });
  const composer = analyst.getByRole('textbox', { name: 'Analyst chat composer' });
  const send = analyst.getByRole('button', { name: 'Send', exact: true });
  const backMessage = 'Cold Oversight entry: go back in the workspace';
  await composer.fill(backMessage);
  const replaceObserver = await page.evaluateHandle(() => {
    const router = window.__vueRouter!;
    const originalReplace = router.replace;
    const observer = {
      calls: 0,
      restore: () => { router.replace = originalReplace; },
    };
    router.replace = function (this: BrowserRouter, ...args) {
      observer.calls++;
      return originalReplace.apply(this, args);
    };
    return observer;
  });
  try {
    await send.click();
    await expect.poll(() => rest.chatPosts.length).toBe(1);
    expect(rest.chatPosts[0]).toEqual({
      sessionId: 'agent:analyst:global',
      body: {
        content: backMessage,
        workspaceContext: { view: 'cockpit', entityId: oversightSession, refinement: { entry: oversightEntry } },
      },
    });
    await expect(analyst.getByText(`Synthetic analyst response to: ${backMessage}`, { exact: true })).toBeVisible();
    await composer.fill('Fresh unsent draft after cold-entry Back');
    await expect(send).toBeEnabled();
    // A phantom workspace entry calls replace before the Analyst refresh, without awaiting it.
    expect(await replaceObserver.evaluate(observer => observer.calls), 'workspace Back router replacements').toBe(0);
    await expectOversight();
  } finally {
    await replaceObserver.evaluate(observer => observer.restore());
    await replaceObserver.dispose();
  }

  await page.goBack();
  await expectHome();

  expect(rest.unknown).toEqual([]);
  assertPreviewRequestFailures(failures);
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('production browser directly loads System and preserves section-owned resources', async ({ page, baseURL }) => {
  if (!baseURL) throw new Error('baseURL required'); const failures=observePreviewRequestFailures(page,baseURL);
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await seedTokenBeforeNavigation(page, syntheticToken);
  await installOperatorWebSocketShim(page);
  const rest = await installOperatorRestRoutes(page);

  const system = page.getByTestId('route-system');
  const strip = system.getByRole('tablist', { name: 'System sections' });
  const sectionButton = (name: string) => strip.getByRole('button', { name, exact: true });
  const snapshotReads = () => new Map(systemSectionResources.map((key) => [key, rest.counts.get(key) ?? 0]));
  const expectSectionReads = (before: ReturnType<typeof snapshotReads>, section: string, selectedResource?: typeof systemSectionResources[number]) => {
    for (const key of systemSectionResources) {
      const expected = before.get(key)! + (key === selectedResource ? 1 : 0);
      expect(rest.counts.get(key) ?? 0, `${section} request ownership for ${key}`).toBe(expected);
    }
  };

  await page.setViewportSize({ width: 1280, height: 900 });
  const beforeDefaultSystem = snapshotReads();
  await waitForRuntimePair(page, () => page.goto('/system', { waitUntil: 'networkidle' }));
  await expect(page).toHaveURL('/system');
  await expect(sectionButton('State')).toHaveAttribute('aria-pressed', 'true');
  await expect(system.getByRole('heading', { name: 'Runtime State', exact: true })).toBeVisible();
  await expect(page.getByTestId('debug-oversight-state')).toContainText(/Project Oversight|waiting|agent:oversight:global/i);
  await expect(strip.getByRole('button')).toHaveText([
    'State',
    'Runtime diagnostics',
    'Agent sessions',
    'Errors',
    'Events',
    'Processes',
    'MCP',
    'Provider availability',
    'Configuration',
    'Installed workflows',
    'Control history',
    'Doctor',
  ]);
  await expectSystemStripFits(strip);
  expectSectionReads(beforeDefaultSystem, 'State');

  await page.setViewportSize({ width: 390, height: 844 });
  await expectSystemStripFits(strip);
  const beforeHistory = snapshotReads();
  await sectionButton('Control history').click();
  await expect(page).toHaveURL('/system?section=actions');
  await expect(sectionButton('Control history')).toHaveAttribute('aria-pressed', 'true');
  const historyPanel = system.getByTestId('system-actions');
  await expect(historyPanel.getByText('No settled control actions retained', { exact: true })).toBeVisible();
  await expect(historyPanel).toContainText('Missing audit evidence proves neither that no action happened nor permission to repeat one.');
  expectSectionReads(beforeHistory, 'Control history', 'GET /api/control-actions');
  await page.setViewportSize({ width: 1280, height: 900 });

  const selectedSystemSections = [
    { section: 'errors', label: 'Errors', resource: 'GET /api/debug/errors', bodyText: 'Synthetic provider failure redacted' },
    { section: 'participants', label: 'Agent sessions', resource: 'GET /api/agents', bodyText: 'agent:oversight:global' },
    { section: 'mcp', label: 'MCP', resource: 'GET /api/mcp/tools', bodyText: 'filesystem' },
  ] as const;
  for (const selected of selectedSystemSections) {
    const before = snapshotReads();
    const path = `/system?section=${selected.section}`;
    await waitForRuntimePair(page, () => page.goto(path, { waitUntil: 'networkidle' }));
    await expect(page).toHaveURL(path);
    await expect(sectionButton(selected.label)).toHaveAttribute('aria-pressed', 'true');
    await expect(system).toContainText(selected.bodyText);
    if (selected.section === 'errors') {
      const errorGroup = page.locator('.error-source-group').filter({ has: page.getByRole('heading', { level: 4, name: 'planner-smoke (1)', exact: true }) });
      await expect(errorGroup).toHaveCount(1);
      const errorItem = errorGroup.locator(':scope > .error-item');
      await expect(errorItem).toHaveCount(1);
      await expect(errorItem.locator(':scope > .error-message')).toHaveText('Synthetic provider failure redacted');
      const detailCode = errorItem.locator(':scope > .code-block .code-block__code');
      await expect(detailCode).toHaveCount(1);
      const detailText = await detailCode.textContent();
      expect(detailText).not.toBeNull();
      expect(JSON.parse(detailText as string)).toEqual({ phase: 'planner-smoke', error_message: 'Synthetic provider failure redacted' });
      await expect(errorItem.locator('.error-next-action')).toHaveCount(0);

      const actionable = system.locator('.error-item').filter({ has: page.getByText(smokeActionableError.actionable_error.message, { exact: true }) });
      await expect(actionable.locator(':scope > .error-next-action')).toHaveText(`Recorded next action: ${smokeActionableError.actionable_error.nextAction}`);
      const eventLabel = actionable.locator('.error-time');
      await expect(eventLabel).toContainText('Event time:');
      await expect(eventLabel.locator('time')).toHaveAttribute('datetime', smokeActionableError.timestamp);
      const readLabel = system.locator('.errors-observation');
      await expect(readLabel).toContainText('Last successful read:');
      const readTime = readLabel.locator('time');
      await expect(readTime).toBeVisible();
      await expect(readTime).toHaveAttribute('datetime', /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
      await expect(readTime).not.toHaveAttribute('datetime', smokeActionableError.timestamp);
      expectSectionReads(before, selected.label, selected.resource);

      const refresh = system.getByRole('button', { name: 'Refresh', exact: true });
      await refresh.focus();
      await expect(refresh).toBeFocused();
      await expect(refresh).toBeEnabled();
      const beforeRefresh = new Map(rest.counts);
      const [response] = await Promise.all([
        page.waitForResponse((response) =>
          response.request().method() === 'GET' && new URL(response.url()).pathname === '/api/debug/errors',
        ),
        page.keyboard.press('Enter'),
      ]);
      expect(response.status()).toBe(200);
      await expect(readLabel).toBeVisible();
      await expect(refresh).toBeEnabled();
      await expect(actionable).toBeVisible();
      const expected = new Map(beforeRefresh);
      expected.set(selected.resource, beforeRefresh.get(selected.resource)! + 1);
      expect(rest.counts).toEqual(expected);
    } else if (selected.section === 'participants') {
      const sessionId = selected.bodyText;
      const conversationKey = `GET /api/agents/${encodeURIComponent(sessionId)}/conversation`;
      const beforeConversation = rest.counts.get(conversationKey) ?? 0;
      const inventory = system.getByRole('complementary', { name: 'Persisted agent sessions' });
      await inventory.getByRole('button', { name: /agent:oversight:global/ }).click();
      const detail = system.locator(`.agent-debug-detail[data-session-id="${sessionId}"][data-detail-kind="conversation"]`);
      await expect(detail.getByText('Synthetic agent transcript.', { exact: true })).toBeVisible();
      expect(rest.counts.get(conversationKey)).toBe(beforeConversation + 1);
    }
    if (selected.section !== 'errors') expectSectionReads(before, selected.label, selected.resource);
  }

  const beforeDiagnostics = snapshotReads();
  await waitForRuntimePair(page, () => page.goto('/system?section=operator', { waitUntil: 'networkidle' }));
  await expect(page).toHaveURL('/system?section=operator');
  await expect(sectionButton('Runtime diagnostics')).toHaveAttribute('aria-pressed', 'true');
  const diagnosticsHeading = system.getByRole('heading', { name: 'Runtime Diagnostics', exact: true });
  await expect(diagnosticsHeading).toBeVisible();
  const errorsLink = system.getByRole('link', { name: 'System > Errors', exact: true });
  await expect(errorsLink).toHaveCount(1);
  await expect(errorsLink).toHaveAttribute('href', '/system?section=errors');
  await sectionButton('Doctor').focus();
  await page.keyboard.press('Tab');
  await expect(errorsLink).toBeFocused();
  await expect(errorsLink).toHaveCSS('outline-style', 'solid');
  expectSectionReads(beforeDiagnostics, 'Runtime diagnostics');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/system?section=errors');
  await expect(sectionButton('Errors')).toHaveAttribute('aria-pressed', 'true');
  await expect(system.getByText('Synthetic provider failure redacted', { exact: true })).toBeVisible();
  expectSectionReads(beforeDiagnostics, 'Errors from diagnostics', 'GET /api/debug/errors');
  const beforeBack = snapshotReads();
  await page.goBack();
  await expect(page).toHaveURL('/system?section=operator');
  await expect(sectionButton('Runtime diagnostics')).toHaveAttribute('aria-pressed', 'true');
  await expect(diagnosticsHeading).toBeVisible();
  await expect(errorsLink).toBeVisible();
  expectSectionReads(beforeBack, 'Back to runtime diagnostics');

  await waitForRuntimePair(page, () => page.goto('/system?section=workflows', { waitUntil: 'networkidle' }));
  await expect(page.getByTestId('debug-graphs-tab')).toContainText('Compiled Workflow Graphs');
  const graphCanvas = page.getByTestId('debug-graph-svg');
  await expect(graphCanvas.locator('svg')).toHaveCount(1);
  await expect(graphCanvas).toHaveCSS('min-height', '630px');
  const canvasBounds = (await graphCanvas.boundingBox())!;
  const detailsBounds = (await page.getByRole('complementary').filter({
    has: page.getByRole('heading', { name: 'Graph details', exact: true }),
  }).boundingBox())!;
  expect(detailsBounds.y).toBeGreaterThan(canvasBounds.y + canvasBounds.height);
  expect(detailsBounds.width).toBeCloseTo(canvasBounds.width);
  await expect(page.getByLabel('Card type')).toHaveValue('code');
  await expect(page.locator('.graph-details > pre')).toContainText('"recordDataOrWrite"');
  await expect(page.getByText('status.md · work-status.v1')).toBeVisible();
  await page.getByLabel('Card type').selectOption('goal');
  await expect(page.getByTestId('debug-graph-svg').locator('title')).toHaveText('goal compiled workflow');
  await expect(page.getByText('Permitted children').locator('..')).toContainText('code');
  expect(rest.counts.get('GET /api/debug/graphs')).toBe(1);
  expect(rest.unknown).toEqual([]);
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
  assertPreviewRequestFailures(failures);
});

function graphControlPosition(control: Locator) {
  return control.evaluate((element) => {
    const system = element.closest('.system-content')!;
    const canvas = element.closest('.graph-inspector')!.querySelector('.graph-canvas')!;
    const { x, y, width, height } = element.getBoundingClientRect();
    return {
      focused: element === document.activeElement,
      offsets: [system.scrollLeft, system.scrollTop, canvas.scrollLeft, canvas.scrollTop, window.scrollX, window.scrollY],
      bounds: [x, y, width, height],
    };
  });
}

async function clickGraphControlInPlace(page: Page, control: Locator) {
  await control.scrollIntoViewIfNeeded();
  const { x, y, width, height } = (await control.boundingBox())!;
  await page.mouse.move(x + width / 2, y + height / 2);
  const beforeDown = await graphControlPosition(control);
  await page.mouse.down();
  const beforeActivation = await graphControlPosition(control);
  await page.mouse.up();
  expect(beforeActivation).toEqual({ ...beforeDown, focused: true });
  expect(await graphControlPosition(control)).toEqual(beforeActivation);
}

async function tabToGraphControl(page: Page, control: Locator, limit: number) {
  for (let step = 0; step < limit; step++) {
    await page.keyboard.press('Tab');
    if (await control.evaluate((element) => element === document.activeElement)) return;
  }
  await expect(control, 'control reachable by forward Tab').toBeFocused();
}

async function pressGraphControlInPlace(page: Page, control: Locator, key: 'Enter' | 'Space') {
  const beforeActivation = await graphControlPosition(control);
  expect(beforeActivation.focused).toBe(true);
  await page.keyboard.press(key);
  expect(await graphControlPosition(control)).toEqual(beforeActivation);
}

async function expectWorkflowLayout(canvas: Locator, key: Locator, details: Locator, narrow: boolean) {
  await expect(canvas).toHaveCSS('min-height', '630px');
  const canvasBounds = (await canvas.boundingBox())!;
  const keyBounds = (await key.boundingBox())!;
  const detailBounds = (await details.boundingBox())!;
  expect(canvasBounds.height).toBeGreaterThanOrEqual(630);
  expect(keyBounds.y).toBeGreaterThan(canvasBounds.y + canvasBounds.height);
  expect(detailBounds.y).toBeGreaterThan(keyBounds.y + keyBounds.height);
  for (const bounds of [keyBounds, detailBounds]) {
    expect(bounds.x).toBeCloseTo(canvasBounds.x);
    expect(bounds.width).toBeCloseTo(canvasBounds.width);
  }
  const overflow = await canvas.evaluate((element) => {
    const system = element.closest('.system-content')!;
    const root = document.documentElement;
    return {
      canvas: element.scrollWidth - element.clientWidth,
      system: system.scrollWidth - system.clientWidth,
      page: root.scrollWidth - root.clientWidth,
    };
  });
  expect(overflow.system).toBe(0);
  expect(overflow.page).toBe(0);
  if (narrow) expect(overflow.canvas).toBeGreaterThan(0);
  else expect(overflow.canvas).toBe(0);
  const buttons = await key.getByRole('button').evaluateAll((elements) => elements.map((element) => {
    const { left, right, y } = element.getBoundingClientRect();
    return { left, right, y, overflow: element.scrollWidth - element.clientWidth };
  }));
  expect(new Set(buttons.map(({ y }) => y)).size).toBeGreaterThan(1);
  for (const button of buttons) {
    expect(button.left).toBeGreaterThanOrEqual(keyBounds.x);
    expect(button.right).toBeLessThanOrEqual(keyBounds.x + keyBounds.width + 0.1);
    expect(button.overflow).toBe(0);
  }
}

test('authenticated System workflows select exact routes in place without interactive strokes', async ({ page, baseURL }, testInfo) => {
  if (!baseURL) throw new Error('baseURL required');
  const failures = observePreviewRequestFailures(page, baseURL);
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedTokenBeforeNavigation(page, syntheticToken);
  await installOperatorWebSocketShim(page);
  const rest = await installOperatorRestRoutes(page, { inspectWorkflowRoutes: true });
  await waitForRuntimePair(page, () => page.goto('/system?section=workflows', { waitUntil: 'networkidle' }));

  const panel = page.getByTestId('debug-graphs-tab');
  const cardType = panel.getByLabel('Card type');
  await expect(cardType).toHaveValue('code');
  const canvas = page.getByTestId('debug-graph-svg');
  const diagram = canvas.getByRole('group', { name: 'code compiled workflow' });
  const key = panel.getByRole('region', { name: 'Route key' });
  const summary = key.getByRole('status');
  const details = panel.getByRole('complementary').filter({
    has: page.getByRole('heading', { name: 'Graph details', exact: true }),
  });
  const selectedJson = async () => JSON.parse((await details.locator(':scope > pre').textContent())!);
  const pressedRoutes = key.getByRole('button', { pressed: true });
  const codeGraph = workflowRouteDebugGraphs.graphs[0]!;
  await expectWorkflowLayout(canvas, key, details, false);
  await expect(key).toContainText('installed possibilities, not observed transitions');
  await expect(pressedRoutes).toHaveCount(0);
  await expect(summary).toHaveText('Selected: red node');
  expect(await selectedJson()).toEqual(codeGraph.nodes[0]);
  expect((await selectedJson()).execution.model.reasoning_effort).toBe('high');

  const green = diagram.getByRole('button', { name: /^green node, agent executor/ });
  const refactor = diagram.getByRole('button', { name: /^refactor node, agent executor/ });
  await green.locator('rect').evaluate((rect) => rect.scrollIntoView({ block: 'center', inline: 'nearest' }));
  const greenBounds = (await green.locator('rect').boundingBox())!;
  const refactorBounds = (await refactor.locator('rect').boundingBox())!;
  expect(greenBounds.x).toBe(refactorBounds.x);
  expect(await diagram.locator('.selected-connection').count()).toBe(0);
  const gutter = greenBounds.width * 70 / 230;
  const x = Math.floor(greenBounds.x - 6);
  const y = Math.floor(greenBounds.y - 6);
  const right = Math.ceil(greenBounds.x + greenBounds.width + gutter + 2);
  const bottom = Math.ceil(refactorBounds.y + refactorBounds.height + 6);
  const visibleCanvas = (await canvas.boundingBox())!;
  const visibleSystem = (await page.locator('.system-content').boundingBox())!;
  expect(x).toBeGreaterThan(Math.max(visibleCanvas.x, 0));
  expect(y).toBeGreaterThan(Math.max(visibleCanvas.y, visibleSystem.y, 0));
  expect(right).toBeLessThan(Math.min(visibleCanvas.x + visibleCanvas.width, 1280));
  expect(bottom).toBeLessThan(Math.min(visibleCanvas.y + visibleCanvas.height, visibleSystem.y + visibleSystem.height, 900));
  const crop = testInfo.outputPath('preselection-green-refactor-gutter.png');
  await page.screenshot({ path: crop, clip: { x, y, width: right - x, height: bottom - y } });
  await testInfo.attach('Preselection green/refactor and right gutter', { path: crop, contentType: 'image/png' });

  const routes = [
    { id: 'green', label: 'green → green → refactor', path: 2 },
    { id: 'green:case:fast', label: 'green → green (green:case:fast) → refactor', path: 2 },
    { id: 'green:case:full', label: 'green → green (green:case:full) → refactor', path: 2 },
    { id: 'still_red', label: 'green → still_red → green', path: 3 },
    { id: 'retry_check', label: 'green → retry_check → green', path: 3 },
    { id: 'regressed', label: 'refactor → regressed → green', path: 4 },
  ] as const;
  const buttonFor = (route: typeof routes[number]) => key.getByRole('button', { name: route.label, exact: true });
  const paths = diagram.locator('path.route-connection');
  async function expectExactRoute(route: typeof routes[number]) {
    const button = buttonFor(route);
    await expect(button).toHaveAccessibleName(route.label);
    await expect(pressedRoutes).toHaveCount(1);
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect(button.locator('.route-selected-cue')).toHaveText('Selected');
    await expect(button.locator('.route-selected-cue')).toBeInViewport();
    await expect(button.locator('.route-selected-cue')).toBeVisible();
    await expect(diagram.locator('.selected-connection')).toHaveCount(1);
    await expect(paths.nth(route.path)).toHaveClass(/selected-connection/);
    await expect(summary).toHaveText(`Selected: ${route.label}`);
    expect(await selectedJson()).toEqual(codeGraph.edges.find((edge) => edge.route_id === route.id));
  }
  for (const route of routes) {
    const button = buttonFor(route);
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    await clickGraphControlInPlace(page, button);
    await expectExactRoute(route);
  }
  await expect(buttonFor(routes[1])).toHaveAccessibleDescription('when count eq 1');
  await expect(buttonFor(routes[2])).toHaveAccessibleDescription('when count gt 1');

  const tabLimit = codeGraph.entries.length + codeGraph.nodes.length + codeGraph.terminals.length + codeGraph.edges.length;
  for (const keypress of ['Enter', 'Space'] as const) {
    await cardType.focus(); // Anchor before the SVG; reach each activated control by actual Tab.
    for (const route of routes) {
      const button = buttonFor(route);
      await tabToGraphControl(page, button, tabLimit);
      await button.scrollIntoViewIfNeeded();
      await expect(button).toHaveCSS('outline-style', 'solid');
      await expect(button).toHaveAttribute('aria-pressed', 'false');
      await pressGraphControlInPlace(page, button, keypress);
      await expectExactRoute(route);
    }
  }
  await page.keyboard.press('Tab');
  await expect(buttonFor(routes[5])).not.toBeFocused();
  await expectExactRoute(routes[5]);

  for (const keypress of ['Enter', 'Space'] as const) {
    await cardType.focus();
    await tabToGraphControl(page, green, tabLimit);
    await green.scrollIntoViewIfNeeded();
    await expect(green).toHaveAttribute('aria-pressed', 'false');
    await pressGraphControlInPlace(page, green, keypress);
    await expect(green).toHaveAttribute('aria-pressed', 'true');
    await expect(green.locator('rect')).toHaveCSS('stroke-dasharray', '8px, 3px');
    await expect(pressedRoutes).toHaveCount(0);
    await expect(summary).toHaveText('Selected: green node');
    expect(await selectedJson()).toEqual(codeGraph.nodes[1]);
    if (keypress === 'Enter') {
      await tabToGraphControl(page, refactor, tabLimit);
      await refactor.scrollIntoViewIfNeeded();
      await pressGraphControlInPlace(page, refactor, 'Enter');
      await expect(refactor).toHaveAttribute('aria-pressed', 'true');
    }
  }

  await page.setViewportSize({ width: 390, height: 780 });
  await expectWorkflowLayout(canvas, key, details, true);
  const sharedSegment = paths.nth(2);
  await expect(sharedSegment).toHaveCSS('stroke-dasharray', 'none');
  const hit = await sharedSegment.evaluate((element) => {
    const path = element as SVGPathElement;
    const system = path.closest('.system-content')!;
    const scroller = path.closest('.graph-canvas')!;
    const point = path.getPointAtLength(path.getTotalLength() / 2);
    const screenPoint = () => point.matrixTransform(path.getScreenCTM()!);
    system.scrollTop = 0;
    scroller.scrollLeft += screenPoint().x - scroller.getBoundingClientRect().left - scroller.clientWidth / 2;
    system.scrollTop += Math.max(0, screenPoint().y - (window.innerHeight - 45));
    const { x, y } = screenPoint();
    const hit = document.elementFromPoint(x, y);
    return { x, y, localScroll: scroller.scrollLeft, onIllustration: hit !== null && scroller.contains(hit) && !hit.closest('[role="button"]') };
  });
  expect(hit.localScroll).toBeGreaterThan(0);
  expect(hit.onIllustration).toBe(true);
  await expect(key).not.toBeInViewport();
  await page.mouse.click(hit.x, hit.y);
  await expect(pressedRoutes).toHaveCount(0);
  await expect(green).toHaveAttribute('aria-pressed', 'true');
  await expect(summary).toHaveText('Selected: green node');
  expect(await selectedJson()).toEqual(codeGraph.nodes[1]);
  await expect(key).not.toBeInViewport();

  await summary.scrollIntoViewIfNeeded();
  await clickGraphControlInPlace(page, buttonFor(routes[2]));
  await expectExactRoute(routes[2]);
  await expect(summary).toBeInViewport();
  await cardType.selectOption('goal');
  await expect(canvas.getByRole('group', { name: 'goal compiled workflow' })).toBeVisible();
  await expect(pressedRoutes).toHaveCount(0);
  await expect(summary).toHaveText('Selected: execute node');
  expect(await selectedJson()).toEqual(workflowRouteDebugGraphs.graphs[1]!.nodes[0]);
  await cardType.selectOption('project');
  await expect(canvas.getByRole('group', { name: 'project compiled workflow' })).toBeVisible();
  expect(await selectedJson()).toEqual(workflowRouteDebugGraphs.graphs[2]!.nodes[0]);
  expect(rest.counts.get('GET /api/debug/graphs')).toBe(1);
  expect(rest.authorizations.includes(`Bearer ${syntheticToken}`)).toBe(true);
  expect(rest.unknown).toEqual([]);
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
  assertPreviewRequestFailures(failures);
});
