import { expect, test } from '@playwright/test';
import { installOperatorRestRoutes } from './fixtures/operator-rest-fixtures.js';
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
