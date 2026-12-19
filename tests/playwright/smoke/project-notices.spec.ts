import { expect, test, type Locator } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { parseOperatorResponse } from '../../../src/contracts/operator-api.js';
import { installOperatorRestRoutes, smokeCardId, smokeServerAvailability } from './fixtures/operator-rest-fixtures.js';
import { installOperatorWebSocketShim } from './fixtures/operator-websocket-shim.js';
import { seedTokenBeforeNavigation, waitForRuntimePair } from './fixtures/operator-preview-sync.js';

test('external-only operators can publish a project notice by keyboard without restarting work', async ({ page }) => {
  await seedTokenBeforeNavigation(page, 'synthetic-notice-test');
  await installOperatorWebSocketShim(page);
  await installOperatorRestRoutes(page);
  await page.route('**/api/chat', route => route.fulfill({ json: {
    session_id: 'agent:analyst:global', mode: 'external', internal_enabled: false, external_enabled: true,
  } }));
  const requests: string[] = [];
  const receipt = {
    published: true, notice_id: 'fa804111-c154-4139-8c48-6a634f201026', created_at: '2026-05-19T12:00:00.000Z',
  };
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/notices*', async route => {
    const request = route.request();
    expect(request.method()).toBe('POST');
    expect(new URL(request.url()).search).toBe('');
    requests.push(request.postData()!);
    if (requests.length === 1) {
      await pending;
      return route.fulfill({ json: receipt });
    }
    if (requests.length === 2) {
      return route.fulfill({ status: 409, json: { error: 'WorkGcBusy', message: 'Work garbage collection is busy.' } });
    }
    return route.abort('failed');
  });

  await waitForRuntimePair(page, () => page.goto('/'));
  await expect(page.locator('.app-shell')).toHaveClass(/analyst-pane-suppressed/);
  await expect(page.getByTestId('strip-restart')).toHaveCount(0);
  const launch = page.getByRole('button', { name: 'Project notice…' });
  const dialog = page.getByRole('dialog', { name: 'Project notice' });
  const text = dialog.getByLabel('Notice text');
  const publish = dialog.getByRole('button', { name: 'Publish to all agents' });
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(launch).toBeInViewport();
    await expect(page.getByTestId('strip-updates')).toBeInViewport();
    expect(await page.getByTestId('global-strip').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await launch.focus();
  await page.keyboard.press('Enter');
  await expect(text).toBeFocused();
  await expect(publish).toBeDisabled();
  const body = '  Heads up\nsecond line  ';
  await text.fill(body);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(publish).toBeFocused();
  await expect(publish).toBeInViewport();
  await page.keyboard.press('Enter');
  try {
    await expect(publish).toBeDisabled();
    await dialog.locator('form').evaluate(form => (form as HTMLFormElement).requestSubmit());
    await expect.poll(() => requests.length).toBe(1);
    expect(requests).toEqual([JSON.stringify({ body })]);
  } finally {
    release();
  }
  await expect(dialog.getByRole('status')).toContainText(receipt.notice_id);
  await expect(dialog).toContainText('not delivery');
  await page.keyboard.press('Escape');
  await expect(launch).toBeFocused();
  await expect(dialog).toHaveCount(0);

  await launch.click();
  await expect(text).toHaveValue('');
  await text.fill('Another notice');
  await publish.click();
  await expect(dialog.getByRole('alert')).toContainText('busy');
  await publish.click();
  await expect(dialog.getByRole('alert')).toContainText('may have been published');
  await expect(publish).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(launch).toBeFocused();
  expect(requests).toHaveLength(3);
});

function toolbarBounds(strip: Locator) {
  return strip.evaluate(header => {
    const bounds = (element: Element) => {
      const rect = element.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(element);
      const style = getComputedStyle(element);
      const center = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return {
        left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
        label: element.textContent?.trim(),
        lines: [...range.getClientRects()].map(line => line.toJSON()),
        hit: element.contains(center),
        centerElement: center && { tag: center.tagName, id: center.id, classes: [...center.classList] },
        focus: element.matches(':focus-visible') && (style.boxShadow !== 'none'
          || (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0)),
        clientWidth: element.clientWidth, scrollWidth: element.scrollWidth,
      };
    };
    const panel = header.querySelector('.strip-updates[open] .strip-updates-body');
    return {
      workspace: header.closest('.workspace-shell')!.getBoundingClientRect().toJSON(),
      strip: header.getBoundingClientRect().toJSON(),
      overflow: [header.closest('.workspace-shell')!, header, header.querySelector('.strip-row')!,
        header.querySelector('.strip-controls')!].map(el => el.scrollWidth - el.clientWidth),
      controls: [...header.querySelectorAll('.strip-controls button, .strip-updates > summary')].map(bounds),
      panel: panel && bounds(panel),
    };
  });
}

for (const viewport of [{ width: 1920, height: 1080 }, { width: 390, height: 900 }]) {
  test(`mounted Analyst keeps notice, recovery and Updates reachable at ${viewport.width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await seedTokenBeforeNavigation(page, 'synthetic-notice-test');
    await installOperatorWebSocketShim(page);
    const rest = await installOperatorRestRoutes(page);
    const posts: string[] = [];
    page.on('request', request => {
      const path = new URL(request.url()).pathname;
      if (request.method() === 'POST' && path !== '/api/auth/ws-ticket') posts.push(path);
    });
    const now = '2026-05-19T12:00:00.000Z';
    const status = parseOperatorResponse('runtime.status', 200, {
      runtime: 'running', currentCardId: smokeCardId, started_at: now, pid: 4242,
      actorRuntime: { pauseMode: 'running', cards: [{
        cardId: smokeCardId, actorState: 'running',
        processState: { cardType: 'code', stateId: 'node:execute', kind: 'node', nodeId: 'execute', executionOrdinal: 0 },
      }] },
      oversight: {
        agent_name: 'oversight', session_id: 'agent:oversight:global', enabled: true, eligible: true,
        eligibility_reason: null, state: 'waiting', remaining_wait_ms: 7_200_000, last_attempt: null,
        last_successful_at: null, service_epoch: now,
      },
      restart_server_available: true, serverAvailability: smokeServerAvailability,
    });
    let fail = false;
    await page.route('**/api/runtime/status', route => fail
      ? route.fulfill({ status: 500, json: { error: 'InternalServerError', message: 'Internal server error' } })
      : route.fulfill({ json: status }));
    await waitForRuntimePair(page, () => page.goto('/system'));
    await expect(page.locator('#analyst-pane')).toBeAttached();
    const strip = page.getByTestId('global-strip');
    const notice = strip.getByRole('button', { name: 'Project notice…', exact: true });
    const retry = strip.getByRole('button', { name: 'Retry runtime observation', exact: true });
    const restart = strip.getByRole('button', { name: 'Restart server…', exact: true });
    const updates = strip.getByTestId('strip-updates').locator('summary');
    await expect(restart).toBeVisible();
    await expect(strip.getByTestId('strip-socket')).toHaveText('Connected');
    await expect(strip.getByTestId('strip-rest')).toHaveText('REST Observed');
    fail = true;
    await page.evaluate(() => window.__saivageWsFixture!.emitRuntimeUpdate());
    await expect(strip.getByTestId('strip-rest')).toHaveText('REST Refresh failed');
    await expect(retry).toBeEnabled();
    await page.evaluate(async () => { await document.fonts.ready; });

    const capture = async (name: string) => {
      const geometry = await toolbarBounds(strip);
      const json = testInfo.outputPath(`${name}.json`);
      const png = testInfo.outputPath(`${name}-viewport.png`);
      await writeFile(json, JSON.stringify(geometry, null, 2));
      await testInfo.attach(name, { contentType: 'application/json', path: json });
      await page.screenshot({ path: png, scale: 'device' });
      await testInfo.attach(`${name}-viewport`, { contentType: 'image/png', path: png });
      return geometry;
    };
    const { workspace, strip: header, controls, overflow } = await capture('failed-refresh');
    expect(overflow).toEqual([0, 0, 0, 0]);
    expect(controls.map(control => control.label)).toEqual([
      'Project notice…', 'Retry runtime observation', 'Restart server…', 'Updates',
    ]);
    const checkBounds = (target: typeof controls[number]) => {
      expect(target.hit, target.label).toBe(true);
      expect(target.left).toBeGreaterThanOrEqual(workspace.left);
      expect(target.right).toBeLessThanOrEqual(workspace.right);
      expect(target.top).toBeGreaterThanOrEqual(workspace.top);
      expect(target.bottom).toBeLessThanOrEqual(workspace.bottom);
      expect(target.scrollWidth).toBeLessThanOrEqual(target.clientWidth);
      expect(target.lines.length).toBeGreaterThan(0);
      for (const line of target.lines) {
        expect(line.left).toBeGreaterThanOrEqual(target.left);
        expect(line.right).toBeLessThanOrEqual(target.right);
        expect(line.top).toBeGreaterThanOrEqual(target.top);
        expect(line.bottom).toBeLessThanOrEqual(target.bottom);
      }
    };
    for (const [index, control] of controls.entries()) {
      checkBounds(control);
      expect(control.bottom).toBeLessThanOrEqual(header.bottom);
      for (const other of controls.slice(index + 1)) {
        expect(control.right <= other.left || other.right <= control.left ||
          control.bottom <= other.top || other.bottom <= control.top).toBe(true);
      }
    }

    const tabTo = async (control: Locator, name: string, index: number) => {
      await page.keyboard.press('Tab');
      await expect(control).toBeFocused();
      const shot = await capture(`focus-${name}`);
      expect(shot.controls[index]?.focus).toBe(true);
    };
    await strip.getByRole('link', { name: 'System', exact: true }).focus();
    await tabTo(notice, 'notice', 0);
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Project notice' });
    await expect(dialog.getByLabel('Notice text')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(notice).toBeFocused();
    await expect(page.locator('.ui-dialog-overlay')).toHaveCount(0);
    await tabTo(retry, 'retry', 1);
    await tabTo(restart, 'restart', 2);
    await page.keyboard.press('Enter');
    const confirmation = page.getByRole('dialog', { name: 'Restart server' });
    await expect(confirmation).toBeVisible();
    await confirmation.getByRole('button', { name: 'Cancel' }).click();
    await expect(restart).toBeFocused();
    await expect(page.locator('.ui-dialog-overlay')).toHaveCount(0);
    await tabTo(updates, 'updates', 3);
    await page.keyboard.press('Enter');
    const body = strip.locator('.strip-updates-body');
    await expect(body).toBeVisible();
    await expect(body).toContainText('Processes and Events');
    const open = await capture('updates-open');
    expect(open.panel).not.toBeNull();
    checkBounds(open.panel!);
    expect(open.panel!.top).toBeGreaterThanOrEqual(Math.max(...open.controls.map(control => control.bottom)));
    await page.keyboard.press('Enter');
    await expect(body).toBeHidden();
    fail = false;
    await waitForRuntimePair(page, () => retry.click());
    await expect(strip.getByTestId('strip-rest')).toHaveText('REST Observed');
    await expect(retry).toHaveCount(0);
    await expect(restart).toBeVisible();
    expect(posts).toEqual([]);
    expect(rest.unknown).toEqual([]);
  });
}
