import { createHash } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { parseOperatorResponse } from '../../../src/contracts/operator-api.js';
import { installOperatorRestRoutes, smokeCardId } from './fixtures/operator-rest-fixtures.js';
import { assertPreviewRequestFailures, observePreviewRequestFailures, seedTokenBeforeNavigation, waitForRuntimePair } from './fixtures/operator-preview-sync.js';
import { installOperatorWebSocketShim } from './fixtures/operator-websocket-shim.js';

const executor = `agent:executor:${smokeCardId}`;
const analyst = 'agent:analyst:global';
const segmentId = '11111111-1111-4111-8111-111111111111';
const continuationSize = 40;
const fixture = Array.from({ length: continuationSize + 50 }, (_, index) => {
  const number = index + 1;
  const role = index < continuationSize || index % 2 !== 0 ? 'assistant' : 'user';
  return {
    id: `density-${number}`,
    role,
    kind: 'text' as const,
    content: `Short update ${number}.`,
    context_policy: { kind: 'content', compactable: true } as const,
    round_id: `r-${role}-${(index < continuationSize ? 1 : number).toString(16).padStart(32, '0')}`,
    message_index: index < continuationSize ? index : 0,
    block_index: 0,
    timestamp: '2026-05-19T12:00:00.000Z',
  };
});
const fixtureHash = createHash('sha256').update(JSON.stringify(fixture)).digest('hex');

async function installDensityConversations(page: Page) {
  for (const sessionId of [executor, analyst]) {
    const conversation = parseOperatorResponse('agents.conversation', 200, {
      session_id: sessionId, segment_id: segmentId, segment_version: 1, segment_context: null,
      entries: fixture.map(entry => ({ ...entry, session_id: sessionId })),
      cursor: { segment_id: segmentId, segment_version: 1, message_id: fixture.at(-1)!.id },
    });
    await page.route(url => decodeURIComponent(url.pathname) === `/api/agents/${sessionId}/conversation`, route => {
      const since = new URL(route.request().url()).searchParams.get('since');
      const offset = fixture.findIndex(entry => entry.id === since) + 1;
      return route.fulfill({ json: { ...conversation, entries: conversation.entries.slice(offset) } });
    });
  }
}

type Sample = 'alternating' | 'continuation' | 'first';

async function measure(scrollport: Locator, sample: Sample) {
  const anchorId = sample === 'alternating' ? 'density-51' : sample === 'continuation' ? 'density-6' : 'density-1';
  return scrollport.evaluate(async (owner, { sample, anchorId, fixture, continuationSize }) => {
    await document.fonts.ready;
    const timeline = owner.querySelector('.conversation-timeline')!;
    const articles = [...timeline.querySelectorAll<HTMLElement>('article[data-entry-id]')];
    if (JSON.stringify(articles.map(article => article.dataset.entryId)) !== JSON.stringify(fixture.map(entry => entry.id))) {
      throw new Error('Density fixture entry identities/order changed');
    }

    // Both stacked and inline attribution use the round-label class, in the same round as the entry.
    const rows = articles.map((article, index) => {
      const { id, role, content } = fixture[index]!;
      const body = article.querySelector<HTMLElement>('.msg-body')!;
      const startsRound = index === 0 || index >= continuationSize;
      const round = article.closest('.round-card')!;
      const labels = round.querySelectorAll<HTMLElement>('.round-head');
      const label = startsRound ? labels[0]! : null;
      if (!article.classList.contains(`role-${role}`) || body.textContent?.trim() !== content
          || labels.length !== 1 || (label && label.textContent?.trim().toLowerCase() !== role)
          || (!startsRound && round !== articles[0]!.closest('.round-card'))) {
        throw new Error(`Unexpected density fixture body/attribution for ${id}`);
      }
      return { id, article, body, label };
    });
    if (timeline.querySelectorAll('.round-head').length !== fixture.length - continuationSize + 1) {
      throw new Error('Density fixture does not have one header for the continuation run and one per alternating turn');
    }

    const anchorIndex = rows.findIndex(row => row.id === anchorId);
    const anchor = rows[anchorIndex]!;
    const anchorTop = () => sample === 'continuation' ? anchor.body.getBoundingClientRect().top
      : Math.min(anchor.article.getBoundingClientRect().top, anchor.label!.getBoundingClientRect().top);
    const clientBox = (element: HTMLElement) => {
      const rect = element.getBoundingClientRect();
      const left = rect.left + element.clientLeft;
      const top = rect.top + element.clientTop;
      return { top, left, right: left + element.clientWidth, bottom: top + element.clientHeight };
    };

    // Only the owning pane scrolls. Its Jump control can settle after the initial
    // scroll, so wait for stable alignment AND stable scrollport geometry.
    const tolerance = 0.75;
    let previous = '', stable = 0;
    for (let frame = 0; frame < 60 && stable < 3; frame++) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const bounds = clientBox(owner);
      const delta = anchorTop() - bounds.top;
      if (Math.abs(delta) > tolerance) {
        owner.scrollTop += delta;
        stable = 0;
      } else {
        const key = JSON.stringify([bounds, owner.scrollTop, owner.scrollHeight, delta]);
        stable = key === previous ? stable + 1 : 0;
        previous = key;
      }
    }
    const bounds = clientBox(owner);
    if (stable < 3 || owner.scrollHeight <= owner.clientHeight || owner.clientWidth === 0 || owner.clientHeight === 0
        || !['auto', 'scroll'].includes(getComputedStyle(owner).overflowY)
        || bounds.left < -tolerance || bounds.top < -tolerance
        || bounds.right > innerWidth + tolerance || bounds.bottom > innerHeight + tolerance) {
      throw new Error(`No stable visible overflowing scrollport for ${anchorId}: ${JSON.stringify(bounds)}`);
    }

    function textRects(element: HTMLElement) {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      const rects: { rect: DOMRect; source: HTMLElement }[] = [];
      while (walker.nextNode()) {
        const node = walker.currentNode;
        const text = node.textContent!;
        if (!text.trim()) continue;
        const range = document.createRange();
        range.setStart(node, text.length - text.trimStart().length);
        range.setEnd(node, text.trimEnd().length);
        const fragments = range.getClientRects();
        if (fragments.length === 0) return [];
        for (const rect of fragments) rects.push({ rect, source: node.parentElement! });
      }
      return rects;
    }

    const clips = (overflow: string) => overflow !== 'visible';
    const containsX = (box: typeof bounds, rect: DOMRect) => rect.left >= box.left - tolerance && rect.right <= box.right + tolerance;
    const containsY = (box: typeof bounds, rect: DOMRect) => rect.top >= box.top - tolerance && rect.bottom <= box.bottom + tolerance;
    function fullyPainted(element: HTMLElement, fragments: ReturnType<typeof textRects>) {
      // Check the actual text fragments, not the often full-width element box.
      // Ranges alone still report geometry for clipped and covered text.
      return fragments.length > 0 && fragments.every(({ rect, source }) => {
        if (rect.width <= 0 || rect.height <= 0 || !containsX(bounds, rect) || !containsY(bounds, rect)) return false;
        const ink = getComputedStyle(source).webkitTextFillColor;
        if (ink === 'transparent' || /^rgba\(.*,\s*0\)$/.test(ink)) return false;
        for (let parent: HTMLElement | null = source; parent; parent = parent.parentElement) {
          const style = getComputedStyle(parent);
          if (style.visibility !== 'visible' || Number(style.opacity) === 0 || style.contentVisibility === 'hidden') return false;
          if (clips(style.overflowX) || clips(style.overflowY)) {
            const box = clientBox(parent);
            if ((clips(style.overflowX) && !containsX(box, rect)) || (clips(style.overflowY) && !containsY(box, rect))) return false;
          }
        }
        return [0.05, 0.25, 0.5, 0.75, 0.95].every(x => [0.25, 0.5, 0.75].every(y => {
          const hit = document.elementFromPoint(rect.left + rect.width * x, rect.top + rect.height * y);
          return hit !== null && element.contains(hit);
        }));
      });
    }

    const canvas = document.createElement('canvas').getContext('2d')!;
    function naturalWidth(element: HTMLElement, source: HTMLElement) {
      const style = getComputedStyle(source);
      canvas.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      canvas.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing;
      const text = element.textContent!.trim();
      const rendered = style.textTransform === 'capitalize' ? text.replace(/\b\w/g, c => c.toUpperCase())
        : style.textTransform === 'uppercase' ? text.toUpperCase()
        : style.textTransform === 'lowercase' ? text.toLowerCase() : text;
      return canvas.measureText(rendered).width;
    }
    const px = (value: string) => parseFloat(value) || 0;
    const inScope = sample === 'first' ? rows.slice(0, 1)
      : rows.slice(anchorIndex, sample === 'continuation' ? continuationSize : rows.length);
    const bodies: string[] = [], completeTurns: string[] = [];
    const shortLine: { id: string; fits: boolean; inline: boolean; available: number; needed: number }[] = [];
    for (const { id, body, label, article } of inScope) {
      const bodyRects = textRects(body);
      if (!fullyPainted(body, bodyRects)) continue;
      bodies.push(id);
      if (!label) continue;
      const labelRects = textRects(label);
      if (!fullyPainted(label, labelRects)) continue;
      completeTurns.push(id);

      const bodyFragment = bodyRects[0]!, labelFragment = labelRects[0]!;
      const articleStyle = getComputedStyle(article);
      const available = article.clientWidth - px(articleStyle.paddingLeft) - px(articleStyle.paddingRight);
      const needed = naturalWidth(label, labelFragment.source) + naturalWidth(body, bodyFragment.source)
        + px(getComputedStyle(label.parentElement!).columnGap);
      const a = labelFragment.rect, b = bodyFragment.rect;
      shortLine.push({
        id, available, needed, fits: needed <= available - tolerance,
        inline: labelRects.length === 1 && bodyRects.length === 1 && a.right <= b.left + tolerance
          && Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2) < Math.min(a.height, b.height) / 2,
      });
    }

    function font(element: HTMLElement) {
      const style = getComputedStyle(element);
      return { family: style.fontFamily, size: style.fontSize, weight: style.fontWeight,
        lineHeight: style.lineHeight, letterSpacing: style.letterSpacing };
    }
    return {
      anchorId, anchorOffset: anchorTop() - bounds.top,
      scrollport: { ...bounds, width: owner.clientWidth, height: owner.clientHeight, scrollTop: owner.scrollTop, scrollHeight: owner.scrollHeight },
      counts: { completeTurns: completeTurns.length, bodies: bodies.length }, completeTurns, bodies, shortLine,
      fonts: { status: document.fonts.status, body: font(anchor.body.querySelector('p')!), label: font(anchor.label ?? rows[0]!.label!) },
      viewport: { width: innerWidth, height: innerHeight, devicePixelRatio,
        visualWidth: visualViewport!.width, visualHeight: visualViewport!.height, visualScale: visualViewport!.scale,
        documentZoom: getComputedStyle(document.documentElement).zoom, scrollportZoom: getComputedStyle(owner).zoom },
    };
  }, { sample, anchorId, fixture, continuationSize });
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`conversation density probe at ${viewport.width}x${viewport.height}`, async ({ page, baseURL, browser }, testInfo) => {
    const phase = process.env.SAIVAGE_DENSITY_PHASE ?? 'after';
    expect(['before', 'after']).toContain(phase);
    const failures = observePreviewRequestFailures(page, baseURL!);
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewportSize(viewport);
    await seedTokenBeforeNavigation(page, 'synthetic-conversation-density-token');
    await installOperatorWebSocketShim(page);
    const rest = await installOperatorRestRoutes(page);
    await installDensityConversations(page);
    await waitForRuntimePair(page, () => page.goto(`/agents/${executor}`));

    const build = {
      label: process.env.SAIVAGE_DENSITY_BUILD ?? null,
      assets: await page.evaluate(() => [...document.querySelectorAll('script[src], link[rel="stylesheet"]')]
        .map(el => new URL(el.getAttribute('src') ?? el.getAttribute('href')!, location.href).pathname)),
    };
    const switchPane = page.getByRole('navigation', { name: 'Switch pane' });
    for (const { reader, sessionId, pane, scrollport } of [
      { reader: 'inspector', sessionId: executor, pane: 'Workspace', scrollport: page.locator('.conversation-container .conversation-reading-surface') },
      { reader: 'analyst', sessionId: analyst, pane: 'Analyst', scrollport: page.getByRole('region', { name: 'Analyst chat' }).getByTestId('chat-scroll-container') },
    ]) {
      if (viewport.width === 390) await switchPane.getByRole('button', { name: pane, exact: true }).click();
      await expect(scrollport).toBeVisible();
      await expect(scrollport.locator('article[data-entry-id]')).toHaveCount(fixture.length);
      const alternating = await measure(scrollport, 'alternating');
      const continuation = await measure(scrollport, 'continuation');
      const first = await measure(scrollport, 'first');
      const report = { phase, build, browser: browser.version(), project: testInfo.project.name, reader, sessionId,
        route: new URL(page.url()).pathname, pane, segmentId, segmentVersion: 1, fixtureHash, alternating, continuation, first };
      await testInfo.attach(`${reader}-${viewport.width}x${viewport.height}-density`, {
        contentType: 'application/json', body: JSON.stringify({ ...report, fixture }, null, 2),
      });
      console.log(`CONVERSATION_DENSITY ${JSON.stringify(report)}`);

      for (const sample of [alternating, continuation, first]) {
        expect(sample.viewport).toEqual({ ...viewport, devicePixelRatio: 1,
          visualWidth: viewport.width, visualHeight: viewport.height, visualScale: 1, documentZoom: '1', scrollportZoom: '1' });
        expect(sample.fonts.status).toBe('loaded');
      }
      expect(first.completeTurns).toEqual(['density-1']);
      expect(alternating.completeTurns[0]).toBe('density-51');
      expect(continuation.bodies[0]).toBe('density-6');
      expect(alternating.counts.completeTurns).toBeGreaterThan(1);
      expect(continuation.counts.bodies).toBeGreaterThan(1);
      if (phase === 'after') {
        const fitting = alternating.shortLine.filter(row => row.fits);
        // These short rows have ample room at desktop width. Narrow panes may stack.
        if (viewport.width === 1440) expect(fitting.length).toBeGreaterThan(0);
        expect(fitting.filter(row => !row.inline), `${reader}: fitting label/body pairs must share a line`).toEqual([]);
      }
    }

    expect(rest.unknown).toEqual([]);
    assertPreviewRequestFailures(failures);
    expect(errors).toEqual([]);
  });
}
