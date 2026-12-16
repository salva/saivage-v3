import { expect, type Locator, type Page } from '@playwright/test';
import { parseOperatorResponse } from '../../../../src/contracts/operator-api.js';

const segment = '11111111-1111-4111-8111-111111111111';
const snapshotHint = '22222222-2222-4222-8222-222222222222';

export async function paintedPosition(owner: Locator, scenario: string, anchor?: string) {
  const position = await owner.evaluate(async (el, anchor) => {
    await document.fonts.ready;
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const bounds = el.getBoundingClientRect();
    const rows = [...el.querySelectorAll<HTMLElement>('article[data-entry-id]')];
    const row = rows.find(row => {
      if (anchor) return row.dataset.entryId === anchor;
      const rect = row.getBoundingClientRect();
      return rect.top >= Math.max(0, bounds.top) && rect.bottom <= Math.min(innerHeight, bounds.bottom);
    });
    if (!row) throw new Error('No reading anchor');
    const rect = row.getBoundingClientRect();
    const outer = [scrollX, scrollY];
    for (let parent = el.parentElement; parent; parent = parent.parentElement) outer.push(parent.scrollTop);
    return {
      gap: el.scrollHeight - el.clientHeight - el.scrollTop, top: el.scrollTop, height: el.scrollHeight,
      anchor: row.dataset.entryId!, offset: rect.top - bounds.top, outer,
      visible: rect.bottom > Math.max(0, bounds.top) && rect.top < Math.min(innerHeight, bounds.bottom),
    };
  }, anchor);
  console.log(`[scroll] ${scenario} gap=${position.gap} top=${position.top} height=${position.height} ${position.anchor}@${position.offset}`);
  expect(position.visible).toBe(true);
  return position;
}

export function expectStableReading(before: Awaited<ReturnType<typeof paintedPosition>>, after: Awaited<ReturnType<typeof paintedPosition>>) {
  expect(after.anchor).toBe(before.anchor);
  expect(Math.abs(after.offset - before.offset)).toBeLessThan(3);
  expect(after.outer).toEqual(before.outer);
  expect(after.gap).toBeGreaterThan(1);
}

export async function installScrollTranscript(page: Page, session: string) {
  function row(n: number) {
    return {
      id: `scroll-row-${n}`, session_id: session, role: 'assistant', kind: 'text',
      content: `Reading passage ${n}. A synthetic line retained in this conversation.`,
      context_policy: { kind: 'content', compactable: true },
      round_id: 'r-assistant-00000000000000000000000000000001',
      message_index: n, block_index: 0, timestamp: '2026-05-19T12:00:00.000Z',
    };
  }
  const rows = Array.from({ length: 80 }, (_, i) => row(i));
  const reads: (string | null)[] = [];
  await page.route(url => decodeURIComponent(url.pathname) === `/api/agents/${session}/conversation`, route => {
    const since = new URL(route.request().url()).searchParams.get('since');
    reads.push(since);
    return route.fulfill({ json: parseOperatorResponse('agents.conversation', 200, {
      session_id: session, segment_id: segment, segment_version: 1, segment_context: null,
      entries: rows.slice(rows.findIndex(row => row.id === since) + 1),
      cursor: { segment_id: segment, segment_version: 1, message_id: rows.at(-1)!.id },
    }) });
  });

  return async (pane: Locator, owner: Locator, mobile = false) => {
    const jump = pane.getByRole('button', { name: /Jump to latest/ });
    const switchPane = (name: string) => page.getByRole('navigation', { name: 'Switch pane' }).getByRole('button', { name, exact: true }).click();
    const gap = () => owner.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop);
    const accepted = async (text: string) => {
      await expect(owner.locator(`[data-entry-id="${rows.at(-1)!.id}"]`)).toContainText(text);
      await expect(owner.locator('article[data-entry-id]')).toHaveCount(rows.length);
    };
    const measure = (name: string, anchor?: string) => paintedPosition(owner, `${session}${mobile ? ' mobile' : ''} ${name}`, anchor);
    await accepted(rows.at(-1)!.content);
    if (mobile) {
      await expect(owner).toBeHidden();
      await switchPane('Analyst');
    }
    await expect(owner).toBeVisible();
    await expect(pane.getByLabel('Pause auto-scroll')).toHaveCount(0);
    await owner.scrollIntoViewIfNeeded();
    await expect.poll(gap).toBeLessThanOrEqual(1);
    const initial = await measure('baseline');
    expect(initial.top).toBeGreaterThan(64);
    expect(initial.gap).toBeLessThanOrEqual(1);
    expect(reads).toEqual([null]);
    const bottom = async (name: string) => {
      await expect.poll(gap).toBeLessThanOrEqual(1);
      await expect(jump).toHaveCount(0);
      const current = await measure(name);
      expect(current.outer).toEqual(initial.outer);
      expect(current.gap).toBeLessThanOrEqual(1);
      return current;
    };
    const update = async (label: string, snapshot = false) => {
      const prior = rows.at(-1)!;
      const count = reads.length;
      let text: string;
      if (snapshot) {
        // Fixture-only reprojection of the same identity, not a canonical edit.
        text = `Growth ${label} complete.`;
        prior.content += `\n\n${'Another paragraph in the same entry.\n\n'.repeat(7)}${text}`;
      } else {
        for (let i = 0; i < 12; i++) rows.push(row(rows.length));
        text = rows.at(-1)!.content;
      }
      await page.evaluate(frame => window.__saivageWsFixture!.emit(frame), {
        t: 'invalidate', resource: 'conversation', id: session, segment_id: snapshot ? snapshotHint : segment,
        segment_version: 1, visible_message_id: rows.at(-1)!.id,
      });
      await accepted(text);
      expect(reads.slice(count)).toEqual([snapshot ? null : prior.id]);
    };
    const away = async (label: string) => {
      await owner.hover();
      await page.mouse.wheel(0, -12);
      await expect(jump).toBeVisible();
      const current = await measure(label);
      expect(current.outer).toEqual(initial.outer);
      expect(current.gap).toBeGreaterThan(1);
      expect(current.gap).toBeLessThan(64);
      return current;
    };
    if (mobile) {
      const before = await away('before hide');
      await switchPane('Workspace');
      await expect(owner).toBeHidden();
      await update('hidden');
      await switchPane('Analyst');
      await expect(jump).toContainText('12 new');
      expectStableReading(before, await measure('shown after hidden arrival', before.anchor));
      await jump.click();
      await bottom('mobile Jump');
      return;
    }
    let previous = initial;
    for (const label of ['append 1', 'append 2', 'pinned snapshot']) {
      await update(label, label === 'pinned snapshot');
      const current = await bottom(label);
      expect(current.height - previous.height).toBeGreaterThan(64);
      previous = current;
    }
    const reading = await away('before away snapshot');
    await update('away', true);
    await expect(jump).toHaveText('Jump to latest');
    const grown = await measure('away snapshot', reading.anchor);
    expectStableReading(reading, grown);
    expect(grown.gap - reading.gap).toBeGreaterThan(64);
    await update('away append');
    await expect(jump).toContainText('12 new');
    const appended = await measure('away append', reading.anchor);
    expectStableReading(grown, appended);
    await page.mouse.wheel(0, appended.gap);
    await bottom('manual return');
    await update('after return');
    await bottom('after manual return');
    const near = await away('before near append');
    await update('near append');
    await expect(jump).toContainText('12 new');
    const held = await measure('near append', near.anchor);
    expectStableReading(near, held);
    expect(held.gap - near.gap).toBeGreaterThan(64);
    await jump.click();
    await bottom('Jump');
    await update('after Jump');
    await bottom('after Jump append');
  };
}
