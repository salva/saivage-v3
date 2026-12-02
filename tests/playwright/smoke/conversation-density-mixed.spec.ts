import { expect, test, type Locator } from '@playwright/test';
import { parseOperatorResponse } from '../../../src/contracts/operator-api.js';
import { installOperatorRestRoutes, smokeCardId } from './fixtures/operator-rest-fixtures.js';
import { seedTokenBeforeNavigation } from './fixtures/operator-preview-sync.js';
import { installOperatorWebSocketShim } from './fixtures/operator-websocket-shim.js';

const session = `agent:executor:${smokeCardId}`;
const segment = '11111111-1111-4111-8111-111111111111';
const beforeLink = 'The complete opening paragraph includes a ';
const afterLink = ` and keeps all of its prose at the normal reading width. ${'Extra words make this paragraph wrap naturally. '.repeat(5)}End of the selectable paragraph.`;
const prose = `${beforeLink}[fixture card](/cards/${smokeCardId})${afterLink}`;
const rich = [
  '- First readable item\n- Last readable item',
  '| Item | State |\n| --- | --- |\n| Example | Ready |',
  `\`\`\`text\nFirst code line\n${'wide_code_'.repeat(12)}END-CODE\n\`\`\``,
].join('\n\n');
const entries = [
  { role: 'user', content: 'Start of mixed transcript.' },
  { role: 'assistant', content: prose },
  { role: 'assistant', content: prose },
  { role: 'user', content: rich },
].map(({ role, content }, index) => ({
  session_id: session, id: `mixed-${index}`, role, kind: 'text', content,
  context_policy: { kind: 'content', compactable: true },
  round_id: `r-${role}-${(index + 1).toString(16).padStart(32, '0')}`,
  message_index: 0, block_index: 0, timestamp: '2026-05-19T12:00:00.000Z',
}));

async function expectReadableBlock(block: Locator) {
  await block.scrollIntoViewIfNeeded();
  await expect.poll(() => block.evaluate(el => {
    const pane = el.closest<HTMLElement>('.conversation-reading-surface')!;
    const bounds = pane.getBoundingClientRect();
    const left = bounds.left + pane.clientLeft;
    const top = bounds.top + pane.clientTop;
    const range = document.createRange();
    range.selectNodeContents(el);
    const fragments = [...range.getClientRects()];
    return fragments.length > 0 && fragments.every(rect => rect.left >= left - 1
      && rect.right <= left + pane.clientWidth + 1 && rect.top >= top - 1 && rect.bottom <= top + pane.clientHeight + 1);
  })).toBe(true);
}

for (const { name, width, height, scale } of [
  { name: 'desktop', width: 1440, height: 900, scale: 1 },
  { name: 'narrow', width: 390, height: 844, scale: 1 },
  // 1280×1440 at 200%: half the CSS viewport in both axes, at two device pixels per CSS pixel.
  { name: '200% reflow', width: 640, height: 720, scale: 2 },
]) {
  test.describe(name, () => {
    test.use({ viewport: { width, height }, deviceScaleFactor: scale });
    test('opening Markdown wraps at the same full width as continuation prose', async ({ page }) => {
      await seedTokenBeforeNavigation(page, 'synthetic-mixed-density-token');
      await installOperatorWebSocketShim(page);
      const rest = await installOperatorRestRoutes(page);
      const response = parseOperatorResponse('agents.conversation', 200, {
        session_id: session, segment_id: segment, segment_version: 1, segment_context: null, entries,
        cursor: { segment_id: segment, segment_version: 1, message_id: entries.at(-1)!.id },
      });
      await page.route(url => decodeURIComponent(url.pathname) === `/api/agents/${session}/conversation`, route =>
        route.fulfill({ json: response }));
      await page.goto(`/agents/${session}`);
      if (width <= 640) {
        const switcher = page.getByRole('navigation', { name: 'Switch pane' });
        if (await switcher.isVisible()) await switcher.getByRole('button', { name: 'Workspace', exact: true }).click();
      }
      const pane = page.locator('.conversation-container .conversation-reading-surface');
      await expect(pane).toBeVisible();
      const row = (index: number) => pane.locator(`[data-entry-id="mixed-${index}"]`);
      await expect(pane.locator('article[data-entry-id]')).toHaveCount(entries.length);
      await expect(row(1).locator('.round-head')).toHaveText('assistant');
      await expect(row(2).locator('.round-head')).toHaveCount(0);
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await expect.poll(() => pane.evaluate(el => {
        const opening = el.querySelector('[data-entry-id="mixed-1"]')!;
        const label = opening.querySelector('.round-head')!.getBoundingClientRect();
        const body = opening.querySelector('.msg-body')!.getBoundingClientRect();
        const continuation = el.querySelector('[data-entry-id="mixed-2"] .msg-body')!.getBoundingClientRect();
        return {
          stacked: label.height > 0 && body.top >= label.bottom - 1,
          fullWidth: Math.abs(body.left - continuation.left) <= 1 && Math.abs(body.right - continuation.right) <= 1,
          noHorizontalOverflow: el.scrollWidth <= el.clientWidth + 1,
        };
      })).toEqual({ stacked: true, fullWidth: true, noHorizontalOverflow: true });

      const paragraph = row(1).locator('.msg-body > p');
      const expected = `${beforeLink}fixture card${afterLink}`;
      await expect(paragraph).toHaveText(expected);
      await expect(row(2).locator('.msg-body > p')).toHaveText(expected);
      // The final painted line is independently reachable even if the whole paragraph is taller than the pane.
      expect(await paragraph.evaluate(el => {
        const pane = el.closest<HTMLElement>('.conversation-reading-surface')!;
        const last = document.createRange();
        last.setStart(el.lastChild!, el.lastChild!.textContent!.length - 1);
        last.setEndAfter(el.lastChild!);
        const finalGlyph = last.getBoundingClientRect();
        pane.scrollTop += finalGlyph.bottom - (pane.getBoundingClientRect().top + pane.clientTop + pane.clientHeight) + 10;
        const rect = last.getBoundingClientRect();
        const clip = pane.getBoundingClientRect();
        const selection = window.getSelection()!;
        const entire = document.createRange();
        entire.selectNodeContents(el);
        selection.removeAllRanges();
        selection.addRange(entire);
        const selected = selection.toString();
        selection.removeAllRanges();
        return {
          selected,
          finalLineInBounds: rect.width > 0 && rect.top >= clip.top + pane.clientTop && rect.bottom <= clip.top + pane.clientTop + pane.clientHeight
            && rect.left >= clip.left && rect.right <= clip.left + pane.clientWidth,
          userSelectable: getComputedStyle(el).userSelect !== 'none',
        };
      })).toEqual({ selected: expected, finalLineInBounds: true, userSelectable: true });

      const richRow = row(3);
      await expect(richRow.locator('details')).toHaveCount(0);
      await expect(richRow.locator('li')).toHaveText(['First readable item', 'Last readable item']);
      await expect(richRow.locator('th, td')).toHaveText(['Item', 'State', 'Example', 'Ready']);
      await expect(richRow.locator('pre code')).toHaveText(`First code line ${'wide_code_'.repeat(12)}END-CODE`);
      expect(await richRow.evaluate(el => {
        const body = el.querySelector('.msg-body')!;
        const boxes = [...el.querySelectorAll('.round-head, .msg-body > ul, .msg-body > table, .msg-body > pre')]
          .map(block => block.getBoundingClientRect());
        return boxes.every((box, index) => box.height > 0 && (index === 0 || box.top >= boxes[index - 1]!.bottom - 1))
          && [...body.querySelectorAll('*')].every(block => {
            const style = getComputedStyle(block);
            return style.overflowX === 'visible' && style.overflowY === 'visible';
          });
      })).toBe(true);
      for (const block of await richRow.locator('li, th, td, pre code').all()) await expectReadableBlock(block);

      const link = row(1).getByRole('link', { name: 'fixture card', exact: true });
      await pane.focus();
      for (let tabs = 0; tabs < 12 && !(await link.evaluate(el => el === document.activeElement)); tabs++) {
        await page.keyboard.press('Tab');
      }
      await expect(link).toBeFocused();
      expect(await link.evaluate(el => el.matches(':focus-visible'))).toBe(true);
      await expectReadableBlock(link);
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(`/cards/${smokeCardId}`);
      expect(rest.unknown).toEqual([]);
    });
  });
}
