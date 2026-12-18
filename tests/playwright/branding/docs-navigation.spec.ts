import { expect, test } from '@playwright/test';

for (const prefix of ['/docs/', '/saivage-v3/']) {
  test(`${prefix} keyboard search reaches the publication uncertainty procedure`, async ({ page }) => {
    await page.goto(prefix);
    await expect(page.getByRole('button', { name: 'Search', exact: true })).toBeVisible();
    await page.keyboard.press('Control+k');
    const input = page.getByRole('searchbox');
    await expect(input).toBeFocused();
    await input.fill('publication uncertainty');

    const destination = `${prefix}runbook/diagnosis.html#publication-uncertainty`;
    const results = page.getByRole('listbox');
    const target = results.locator(`a[href="${destination}"]`);
    await expect(target).toBeVisible();
    const count = await results.getByRole('option').count();
    for (let step = 0; step < count; step++) {
      if (await target.evaluate((link) => link.closest('[aria-selected="true"]') !== null)) break;
      await page.keyboard.press('ArrowDown');
    }
    await expect(results.getByRole('option', { selected: true }).locator('a')).toHaveAttribute('href', destination);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(destination);
    await expect(page.locator('h2#publication-uncertainty')).toBeInViewport();
  });

  for (const [section, previous, current, next] of [
    ['runbook', 'diagnosis', 'analyst-recovery', 'evidence'],
    ['runbook', 'mcp', 'observed-collections', 'work-gc'],
    ['reference', 'configuration', 'quality-tool-qualification', 'agent-navigation'],
  ] as const) {
    test(`${prefix}${section}/${current} has an active sidebar link and adjacent pages`, async ({ page }) => {
      const href = (slug: string) => `${prefix}${section}/${slug}.html`;
      await page.goto(href(current));
      const active = page.locator('.VPSidebarItem.is-active a');
      await expect(active).toBeVisible();
      await expect(active).toHaveAttribute('href', href(current));
      await expect(page.locator('.VPDocFooter .prev')).toHaveAttribute('href', href(previous));
      await expect(page.locator('.VPDocFooter .next')).toHaveAttribute('href', href(next));
    });
  }

  for (const width of [320, 390]) {
    test(`${prefix} trial and directory fit at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 568 });
      await page.goto(prefix);
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      const trial = page.locator('.VPHero .brand');
      await expect(trial).toHaveAttribute('href', `${prefix}guides/getting-started.html`);
      await expect(trial).toBeInViewport({ ratio: 1 });
      await expect(page.locator('#choose-a-path + ul > li')).toHaveCount(4);
      const overflow = await page.evaluate(() => {
        const elements = document.querySelectorAll(
          'html, .VPNavBar .content-body, .VPHero .actions, #choose-a-path + *, #choose-a-path + * *',
        );
        return Array.from(elements).filter((el) => {
          const { left, right } = el.getBoundingClientRect();
          return left < 0 || right > innerWidth || el.scrollWidth > el.clientWidth;
        }).map((el) => el.tagName + '.' + el.className);
      });
      expect(overflow).toEqual([]);
    });
  }
}
