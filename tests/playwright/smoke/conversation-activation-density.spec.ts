import { createHash } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { projectCanonicalConversationRow } from '../../../src/application/read-models/canonical-conversation-outbound.js';
import { parseOperatorResponse } from '../../../src/contracts/operator-api.js';
import {
  conversationSessionIdentity, DURABLE_PRIMARY_CONTENT_POLICY, STRUCTURAL_ROW_POLICY,
  type ActivationInstructions, type AgentMessage, type ConversationSessionId,
} from '../../../src/schemas/index.js';
import { installOperatorRestRoutes, smokeCardId, smokeOperatorCard } from './fixtures/operator-rest-fixtures.js';
import {
  assertPreviewRequestFailures, observePreviewRequestFailures, seedTokenBeforeNavigation, waitForRuntimePair,
} from './fixtures/operator-preview-sync.js';
import { installOperatorWebSocketShim } from './fixtures/operator-websocket-shim.js';

const executor = `agent:executor:${smokeCardId}` as const;
const analyst = 'agent:analyst:global';
const cardSegmentId = '11111111-1111-4111-8111-111111111111';
const analystSegmentId = '22222222-2222-4222-8222-222222222222';
const firstCardInput = '33333333-3333-4333-8333-333333333333';
const secondCardInput = '44444444-4444-4444-8444-444444444444';
const analystInput = '55555555-5555-4555-8555-555555555555';
const parentInput = '66666666-6666-4666-8666-666666666666';
const markId = (inputId: string) => `density-${inputId}:activation`;

function preparedMarker(sessionId: ConversationSessionId, inputId: string, timestamp: string, instructions: ActivationInstructions): AgentMessage {
  const { agentName, cardId } = conversationSessionIdentity(sessionId);
  return {
    session_id: sessionId, id: markId(inputId), role: 'system', kind: 'activity', timestamp,
    context_policy: STRUCTURAL_ROW_POLICY.activation_boundary,
    round_id: `r-pre-${inputId.replaceAll('-', '')}`, message_index: 0, block_index: 0,
    content: JSON.stringify({
      event: 'activation_open', agent_name: agentName, input_id: inputId, timestamp,
      ...(cardId === null ? {} : { card_id: cardId }), instructions,
    }),
  };
}

function textRow(sessionId: ConversationSessionId, inputId: string, role: 'user' | 'assistant', timestamp: string, content: string): AgentMessage {
  return {
    session_id: sessionId, id: `density-${inputId}:${role}`, role, kind: 'text', timestamp, content,
    context_policy: DURABLE_PRIMARY_CONTENT_POLICY,
    round_id: `r-${role}-${inputId.replaceAll('-', '')}`, message_index: 0, block_index: 0,
  };
}

function cardOccurrence(inputId: string, timestamp: string, occurrence: number) {
  return [
    preparedMarker(executor, inputId, timestamp, {
      kind: 'prepared', activation_id: inputId,
      caller: {
        kind: 'parent', cardId: 'project', sessionId: 'agent:planner:project',
        sourceInputId: parentInput, toolCallId: `density-parent-call-${occurrence}`, toolName: 'activate_card',
      },
      card: { cardId: smokeCardId, cardType: 'code', title: smokeOperatorCard.title },
      role_text: `Recorded executor preparation ${occurrence}.\n\nRead the current brief before recording an outcome.\nLast executor role line ${occurrence}.`,
      node: { node_id: 'execute', text: `Recorded execute instructions ${occurrence}.\nLast execute node line ${occurrence}.` },
      parent_direction: { text: `Record the result of this synthetic occurrence.\nLast parent direction line ${occurrence}.` },
    }),
    textRow(executor, inputId, 'assistant', timestamp, `Executor update ${occurrence}.`),
  ];
}

const cardRows = [
  ...cardOccurrence(firstCardInput, '2026-05-19T12:00:00.000Z', 1),
  ...cardOccurrence(secondCardInput, '2026-05-19T12:01:00.000Z', 2),
];
const analystRows = [
  preparedMarker(analyst, analystInput, '2026-05-19T12:02:00.000Z', {
    kind: 'prepared', activation_id: null, caller: { kind: 'global' }, card: null, node: null,
    parent_direction: null, role_text: 'Recorded Analyst preparation.\nLast Analyst role line.',
  }),
  textRow(analyst, analystInput, 'user', '2026-05-19T12:02:00.000Z', 'What is the synthetic project status?'),
  textRow(analyst, analystInput, 'assistant', '2026-05-19T12:02:01.000Z', 'A synthetic project update.'),
];

function projectedConversation(sessionId: ConversationSessionId, segmentId: string, rows: readonly AgentMessage[]) {
  const entries = rows.map(row => projectCanonicalConversationRow(row, () => {
    throw new Error('The activation density fixture has no tool invocations.');
  }));
  return parseOperatorResponse('agents.conversation', 200, {
    session_id: sessionId, segment_id: segmentId, segment_version: 1, segment_context: null, entries,
    cursor: { segment_id: segmentId, segment_version: 1, message_id: entries.at(-1)!.id },
  });
}

const cardConversation = projectedConversation(executor, cardSegmentId, cardRows);
const analystConversation = projectedConversation(analyst, analystSegmentId, analystRows);

async function installActivationConversations(page: Page) {
  for (const conversation of [cardConversation, analystConversation]) {
    await page.route(url => decodeURIComponent(url.pathname) === `/api/agents/${conversation.session_id}/conversation`, route => {
      const since = new URL(route.request().url()).searchParams.get('since');
      const offset = conversation.entries.findIndex(entry => entry.id === since) + 1;
      return route.fulfill({ json: parseOperatorResponse('agents.conversation', 200, {
        ...conversation, entries: conversation.entries.slice(offset),
      }) });
    });
  }
}

async function measure(marker: Locator, scrollportSelector: string) {
  await marker.page().evaluate(() => document.fonts.ready.then(() => undefined));
  await marker.scrollIntoViewIfNeeded();
  return marker.evaluate((element, selector) => {
    const owner = element.closest<HTMLElement>(selector)!;
    const rect = element.getBoundingClientRect();
    const ownerRect = owner.getBoundingClientRect();
    const left = ownerRect.left + owner.clientLeft;
    const top = ownerRect.top + owner.clientTop;
    const right = left + owner.clientWidth;
    const bottom = top + owner.clientHeight;
    const visibleTop = Math.max(top, rect.top);
    const visibleBottom = Math.min(bottom, rect.bottom);
    const hit = document.elementFromPoint(rect.left + rect.width / 2, (visibleTop + visibleBottom) / 2);
    const tolerance = 1;

    function textFragments(root: Element, phrase?: string) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const fragments: DOMRect[] = [];
      while (walker.nextNode()) {
        const node = walker.currentNode;
        const text = node.textContent!;
        if (!text.trim() || (phrase && node.parentElement!.closest('details'))) continue;
        const start = phrase ? text.indexOf(phrase) : text.length - text.trimStart().length;
        if (start < 0) continue;
        const range = document.createRange();
        range.setStart(node, start);
        range.setEnd(node, phrase ? start + phrase.length : text.trimEnd().length);
        fragments.push(...Array.from(range.getClientRects()));
      }
      return fragments;
    }

    const sharesLine = (a: DOMRect, b: DOMRect) =>
      a.right <= b.left + tolerance && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0;
    const summaries = Array.from(element.querySelectorAll('details > summary'), summary => ({
      label: summary.textContent!.trim(), fragments: textFragments(summary),
    }));
    const status = textFragments(element, 'Activation entry recorded');
    const preparation = textFragments(element, 'Prepared instructions');
    return {
      marker: { width: rect.width, height: rect.height, visibleHeight: visibleBottom - visibleTop },
      scrollport: { width: ownerRect.width, clientWidth: owner.clientWidth, height: ownerRect.height,
        clientHeight: owner.clientHeight, scrollWidth: owner.scrollWidth },
      visibleReader: owner.clientWidth > 0 && owner.clientHeight > 0
        && ['auto', 'scroll'].includes(getComputedStyle(owner).overflowY)
        && left >= -tolerance && right <= innerWidth + tolerance && top >= -tolerance && bottom <= innerHeight + tolerance,
      visibleMarker: rect.width > 0 && visibleBottom > visibleTop
        && rect.left >= left - tolerance && rect.right <= right + tolerance && hit !== null && element.contains(hit),
      closedDetails: element.querySelectorAll('details:not([open])').length,
      lines: {
        statusSharesPreparation: status.some(a => preparation.some(b => sharesLine(a, b))),
        sharedSummaryPairs: summaries.slice(1).flatMap(({ label, fragments }, i) => {
          const previous = summaries[i]!;
          return previous.fragments.some(a => fragments.some(b => sharesLine(a, b))) ? [[previous.label, label]] : [];
        }),
      },
      fonts: { status: document.fonts.status, marker: getComputedStyle(element).font, summary: getComputedStyle(element.querySelector('summary')!).font },
      viewport: { width: innerWidth, height: innerHeight, devicePixelRatio,
        visualWidth: visualViewport!.width, visualHeight: visualViewport!.height, visualScale: visualViewport!.scale,
        documentZoom: getComputedStyle(document.documentElement).zoom, scrollportZoom: getComputedStyle(owner).zoom },
    };
  }, scrollportSelector);
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`closed activation density probe at ${viewport.width}x${viewport.height}`, async ({ page, baseURL, browser }, testInfo) => {
    const phase = process.env.SAIVAGE_DENSITY_PHASE ?? 'after';
    expect(['before', 'after']).toContain(phase);
    const failures = observePreviewRequestFailures(page, baseURL!);
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewportSize(viewport);
    await seedTokenBeforeNavigation(page, 'synthetic-activation-density-token');
    await installOperatorWebSocketShim(page);
    const rest = await installOperatorRestRoutes(page);
    await installActivationConversations(page);
    await waitForRuntimePair(page, () => page.goto(`/agents/${executor}`));

    const build = {
      label: process.env.SAIVAGE_DENSITY_BUILD ?? null,
      assets: await page.evaluate(() => Array.from(document.querySelectorAll('script[src], link[rel="stylesheet"]'),
        el => new URL(el.getAttribute('src') ?? el.getAttribute('href')!, location.href).pathname)),
    };
    const switchPane = page.getByRole('navigation', { name: 'Switch pane' });
    const analystRegion = page.getByRole('region', { name: 'Analyst chat' });
    for (const { reader, pane, scrollport, scope, conversation, target, agent, summaries } of [
      {
        reader: 'inspector', pane: 'Workspace', conversation: cardConversation, target: secondCardInput, agent: 'executor',
        scrollport: page.locator('.conversation-container .conversation-reading-surface'), scope: '.conversation-reading-surface',
        summaries: ['Role instructions', 'Node execute instructions', 'Parent activation direction', 'Caller and card orientation', 'Recorded activation details'],
      },
      {
        reader: 'analyst', pane: 'Analyst', conversation: analystConversation, target: analystInput, agent: 'analyst',
        scrollport: analystRegion.getByTestId('chat-scroll-container'), scope: '[data-testid="chat-scroll-container"]',
        summaries: ['Role instructions', 'Caller and card orientation', 'Recorded activation details'],
      },
    ]) {
      if (viewport.width === 390) {
        const button = switchPane.getByRole('button', { name: pane, exact: true });
        await button.click();
        await expect(button).toHaveAttribute('aria-pressed', 'true');
      }
      await expect(scrollport).toBeVisible();
      const markers = scrollport.locator('.conversation-timeline .activation-marker[data-entry-id]');
      const recorded = conversation.entries.filter(entry => entry.kind === 'activity');
      await expect(markers).toHaveCount(recorded.length);
      expect(await markers.evaluateAll(elements => elements.map(element => element.getAttribute('data-entry-id'))))
        .toEqual(recorded.map(entry => entry.id));
      for (const occurrence of await markers.all()) {
        await expect(occurrence.locator('details > summary')).toHaveText(summaries);
        await expect(occurrence.locator('details[open]')).toHaveCount(0);
      }
      const markerId = markId(target);
      const marker = scrollport.locator(`.activation-marker[data-entry-id="${markerId}"]`);
      const timestamp = recorded.find(entry => entry.id === markerId)!.timestamp;
      await expect(marker).toBeVisible();
      await expect(marker).toHaveAttribute('tabindex', '-1');
      for (const text of ['Activation entry recorded', 'Prepared instructions', agent, timestamp, 'not proof of model delivery or interpretation']) {
        await expect(marker).toContainText(text, { useInnerText: true });
      }
      if (reader === 'analyst') {
        await expect(analystRegion.getByRole('textbox', { name: 'Analyst chat composer' })).toBeVisible();
        await expect(marker).toContainText('No parent direction · global caller', { useInnerText: true });
      }

      const sample = await measure(marker, scope);
      expect(sample.visibleReader).toBe(true);
      expect(sample.visibleMarker).toBe(true);
      expect(sample.marker.height).toBeGreaterThan(0);
      expect(sample.closedDetails).toBe(summaries.length);
      expect(sample.fonts.status).toBe('loaded');
      expect(sample.viewport).toEqual({ ...viewport, devicePixelRatio: 1,
        visualWidth: viewport.width, visualHeight: viewport.height, visualScale: 1, documentZoom: '1', scrollportZoom: '1' });
      const report = {
        phase, build, browser: { name: browser.browserType().name(), version: browser.version() },
        project: testInfo.project.name, reader, pane, route: new URL(page.url()).pathname,
        sessionId: conversation.session_id, segmentId: conversation.segment_id, segmentVersion: conversation.segment_version,
        fixtureHash: createHash('sha256').update(JSON.stringify(conversation)).digest('hex'),
        markerId, sourceMarkerIds: recorded.map(entry => entry.id), timestamp, ...sample,
      };
      await testInfo.attach(`${reader}-${viewport.width}x${viewport.height}-activation-density`, {
        contentType: 'application/json', body: JSON.stringify({ ...report, fixture: conversation }, null, 2),
      });
      console.log(`CONVERSATION_ACTIVATION_DENSITY ${JSON.stringify(report)}`);
    }

    expect(rest.unknown).toEqual([]);
    assertPreviewRequestFailures(failures);
    expect(errors).toEqual([]);
  });
}

const inspectorPath = `/agents/${executor}`;
const inspectorSurface = '.conversation-container .conversation-reading-surface';
const activationLabels = [
  'Role instructions', 'Node execute instructions', 'Parent activation direction', 'Caller and card orientation', 'Recorded activation details',
];

function markerAt(pane: Locator, inputId: string) {
  return pane.locator(`.activation-marker[data-entry-id="${markId(inputId)}"]`);
}

function selectionGeometry(marker: Locator, endings: string[]) {
  return marker.evaluate((element, endings) => {
    const pane = element.closest<HTMLElement>('.conversation-reading-surface')!;
    const group = element.querySelector('.activation-evidence')!.getBoundingClientRect();
    const details = Array.from(element.querySelectorAll<HTMLDetailsElement>('.activation-evidence > details'));
    const summaries = details.map(detail => detail.querySelector('summary')!.getBoundingClientRect());
    const open = details.flatMap((detail, index) => {
      if (!detail.open) return [];
      const bounds = detail.getBoundingClientRect();
      const button = detail.querySelector('button')!.getBoundingClientRect();
      const explanation = detail.querySelector('p')!.getBoundingClientRect();
      const code = detail.querySelector('pre code')!;
      const full = document.createRange();
      full.selectNodeContents(code);
      const lines = Array.from(full.getClientRects());
      const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      let text: Text | undefined;
      let visualLines = 0;
      let lineBottom = -Infinity;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!(node instanceof Text) || !node.length) continue;
        text = node;
        range.selectNodeContents(node);
        for (const rect of Array.from(range.getClientRects())) {
          if (rect.width > 0 && rect.height > 0 && rect.top >= lineBottom) {
            visualLines++;
            lineBottom = rect.bottom;
          }
        }
      }
      if (!text) throw new Error(`Missing instruction text for disclosure ${index}`);
      range.setStart(text, text.length - 1);
      range.setEnd(text, text.length);
      if (range.toString() !== endings[index]) throw new Error(`Wrong instruction ending for disclosure ${index}`);
      const last = range.getBoundingClientRect();
      if (!last.width || !last.height) throw new Error(`Missing final glyph area for disclosure ${index}`);
      return [{
        fullWidth: Math.abs(bounds.left - group.left) <= 1 && Math.abs(bounds.right - group.right) <= 1,
        flows: summaries[index]!.bottom <= explanation.top + 1 && explanation.bottom <= button.top + 1
          && button.bottom <= lines[0]!.top + 1 && last.height > 0 && last.width > 0
          && last.bottom <= summaries[index + 1]!.top + 1,
        multiline: visualLines > 3 && lines.length > 3
          && lines.every(line => line.left >= bounds.left - 1 && line.right <= bounds.right + 1),
      }];
    });
    const noNestedScroll = Array.from(element.querySelectorAll<HTMLElement>('*')).every(child => {
      const style = getComputedStyle(child);
      return (!['scroll', 'auto'].includes(style.overflowX) || child.scrollWidth <= child.clientWidth + 1)
        && (!['scroll', 'auto'].includes(style.overflowY) || child.scrollHeight <= child.clientHeight + 1);
    });
    return {
      open, noNestedScroll, noHorizontalScroll: pane.scrollWidth <= pane.clientWidth + 1
        && document.documentElement.scrollWidth <= innerWidth + 1,
      ordered: summaries.every((summary, index) => {
        if (index === 0) return true;
        const previous = summaries[index - 1]!;
        return summary.top >= previous.bottom - 1
          || (summary.top >= previous.top - 1 && summary.left >= previous.right - 1);
      }),
    };
  }, endings);
}

for (const { name, width, height, scale } of [
  { name: 'narrow', width: 390, height: 844, scale: 1 },
  // 1280×1440 at 200% reflow: half the CSS dimensions at two device pixels per CSS pixel.
  { name: '200% reflow', width: 640, height: 720, scale: 2 },
]) {
  test.describe(name, () => {
    test.use({ viewport: { width, height }, deviceScaleFactor: scale });
    test('prepared instructions keep native Tab, inline expansion, and full copy in reading order', async ({ page, context }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await seedTokenBeforeNavigation(page, 'synthetic-activation-keyboard-token');
      await installOperatorWebSocketShim(page);
      const rest = await installOperatorRestRoutes(page);
      const recorded = JSON.parse(cardRows[0]!.content).instructions as Extract<ActivationInstructions, { kind: 'prepared' }>;
      const instructions = {
        ...recorded,
        role_text: `Role starts here.\n${'A recorded role line wraps at narrow reading widths. '.repeat(5)}\nEnd of role §`,
        node: { node_id: 'execute', text: `Node starts here.\n${'A recorded node line wraps at narrow reading widths. '.repeat(5)}\nEnd of node Ω` },
      };
      const row = preparedMarker(executor, firstCardInput, cardRows[0]!.timestamp, instructions);
      const fixture = projectedConversation(executor, cardSegmentId, [row, cardRows[1]!]);
      await page.route(url => decodeURIComponent(url.pathname) === `/api/agents/${executor}/conversation`, route =>
        route.fulfill({ json: fixture }));
      await page.goto(inspectorPath);
      const switcher = page.getByRole('navigation', { name: 'Switch pane' });
      if (await switcher.isVisible()) await switcher.getByRole('button', { name: 'Workspace', exact: true }).click();
      const pane = page.locator(inspectorSurface);
      const marker = markerAt(pane, firstCardInput);
      const summary = marker.locator('details > summary');
      const detail = marker.locator('details');
      await expect(summary).toHaveText(activationLabels);
      await expect(marker.locator('details[open]')).toHaveCount(0);
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      expect(await page.evaluate(() => ({ width: innerWidth, height: innerHeight, scale: devicePixelRatio }))).toEqual({ width, height, scale });
      const endings = [instructions.role_text.slice(-1), instructions.node.text.slice(-1)];
      expect(await selectionGeometry(marker, endings)).toEqual({ open: [], ordered: true, noNestedScroll: true, noHorizontalScroll: true });

      await marker.focus();
      for (let i = 0; i < activationLabels.length; i++) {
        await page.keyboard.press('Tab');
        await expect(summary.nth(i)).toBeFocused();
        expect(await summary.nth(i).evaluate(el => el.matches(':focus-visible'))).toBe(true);
      }
      for (let i = activationLabels.length - 2; i >= 0; i--) {
        await page.keyboard.press('Shift+Tab');
        await expect(summary.nth(i)).toBeFocused();
      }

      for (const [i, text] of [instructions.role_text, instructions.node.text].entries()) {
        await page.keyboard.press('Enter');
        await expect(summary.nth(i)).toBeFocused();
        await expect(detail.nth(i)).toHaveAttribute('open', '');
        const body = detail.nth(i).locator('pre code');
        await expect(body).toBeVisible();
        expect(await body.textContent()).toBe(text);
        await page.keyboard.press('Tab');
        const copy = detail.nth(i).getByRole('button', { name: 'copy', exact: true });
        await expect(copy).toBeFocused();
        await page.keyboard.press('Enter');
        await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(text);
        await page.keyboard.press('Tab');
        await expect(summary.nth(i + 1)).toBeFocused();
      }
      await expect(marker.locator('details[open] > summary')).toHaveText(activationLabels.slice(0, 2));
      expect(await selectionGeometry(marker, endings)).toEqual({
        open: [0, 1].map(() => ({ fullWidth: true, flows: true, multiline: true })),
        ordered: true, noNestedScroll: true, noHorizontalScroll: true,
      });

      await page.keyboard.press('Enter');
      await expect(detail.nth(2)).toContainText('Activation-scoped advisory direction, not acceptance', { useInnerText: true });
      expect(await detail.nth(2).locator('pre').textContent()).toBe(instructions.parent_direction!.text);
      await page.keyboard.press('Tab');
      await expect(detail.nth(2).getByRole('button', { name: 'copy', exact: true })).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(summary.nth(3)).toBeFocused();
      await page.keyboard.press('Enter');
      const orientation = JSON.stringify({ activation_id: instructions.activation_id, caller: instructions.caller, card: instructions.card }, null, 2);
      expect(await detail.nth(3).locator('pre').textContent()).toBe(orientation);
      await page.keyboard.press('Tab');
      await expect(detail.nth(3).getByRole('button', { name: 'copy', exact: true })).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(summary.nth(4)).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(detail.nth(4)).toContainText(`system · ${row.timestamp} · ${row.id} · source ${row.round_id}, message 0, block 0`, { useInnerText: true });
      expect(await detail.nth(4).locator('pre').textContent()).toBe(fixture.entries[0]!.content);
      await expect(detail.nth(4).getByRole('button')).toHaveCount(0);
      await expect(marker.locator('details[open] > summary')).toHaveText(activationLabels);
      expect(rest.unknown).toEqual([]);
    });
  });
}

test('prepared entries retain exact focus, native disclosures and scroll only within the selected identity', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedTokenBeforeNavigation(page, 'synthetic-activation-selection-token');
  await installOperatorWebSocketShim(page);
  const rest = await installOperatorRestRoutes(page);
  const historicalInput = '77777777-7777-4777-8777-777777777777';
  const replacementId = '88888888-8888-4888-8888-888888888888';
  const now = '2026-05-19T13:00:00.000Z';
  const historical = projectedConversation(executor, '99999999-9999-4999-8999-999999999999',
    cardOccurrence(historicalInput, '2026-05-19T11:00:00.000Z', 0));
  const segmentContext = {
    kind: 'compacted', source_version: 1, covered_through_message_id: historical.cursor.message_id,
    timeline: { source_segment_id: historical.segment_id, retained_entry_count: 0, notice_ids: [] },
    summary_text: 'Earlier turns were compacted.', protected_prompts: [],
    required_model_facts: { latestRecovery: null, latestContentPolicyRefusal: null, latestRecordObservations: [] },
    continuation: { kind: 'between_rounds' },
  };
  const filler = Array.from({ length: 60 }, (_, i) =>
    textRow(executor, `f${i.toString(16).padStart(31, '0')}`, i % 2 ? 'user' : 'assistant', now, `Recorded turn ${i + 1}.`));
  const firstArrival = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const pinnedArrival = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const awayRows = cardOccurrence(firstArrival, now, 3).slice(0, 1);
  const pinnedRows = cardOccurrence(pinnedArrival, now, 4).slice(0, 1);
  let segmentId = cardSegmentId;
  let rows = [...cardRows, ...filler];
  const reads: (string | null)[] = [];
  const endpoint = `/api/agents/${executor}/conversation`;
  await page.route(url => decodeURIComponent(url.pathname).startsWith(endpoint), route => {
    const url = new URL(route.request().url());
    const pathname = decodeURIComponent(url.pathname);
    const current = projectedConversation(executor, segmentId, rows);
    if (pathname === `${endpoint}/versions`) return route.fulfill({ json: parseOperatorResponse('agents.conversationVersions.list', 200, {
      session_id: executor, total: 2, versions: [
        { entry_id: historical.segment_id, version: 1, published_at: now, genesis_kind: 'ordinary', source_version: null },
        { entry_id: segmentId, version: 2, published_at: now, genesis_kind: 'compacted', source_version: 1 },
      ],
    }) });
    if (pathname === `${endpoint}/versions/1` || pathname === `${endpoint}/versions/2`) {
      const old = pathname.endsWith('/1');
      return route.fulfill({ json: parseOperatorResponse('agents.conversationVersions.get', 200, {
        session_id: executor, version: old ? 1 : 2, entry_id: old ? historical.segment_id : segmentId, published_at: now,
        segment_context: old ? null : segmentContext, entries: old ? historical.entries : current.entries,
      }) });
    }
    if (pathname !== endpoint) return route.fallback();
    const since = url.searchParams.get('since');
    reads.push(since);
    return route.fulfill({ json: parseOperatorResponse('agents.conversation', 200, {
      ...current, segment_version: 2, segment_context: segmentContext,
      entries: current.entries.slice(current.entries.findIndex(entry => entry.id === since) + 1),
      cursor: { ...current.cursor, segment_version: 2 },
    }) });
  });
  await page.goto(inspectorPath);
  const pane = page.locator(inspectorSurface);
  const first = markerAt(pane, firstCardInput);
  const second = markerAt(pane, secondCardInput);
  const currentLabel = pane.getByText('Conversation · current segment 2', { exact: true });
  const secondRole = second.locator('details').first();
  await expect(currentLabel).toBeVisible();
  await expect(first.getByText('Node execute instructions', { exact: true })).toBeVisible();
  await expect(second.getByText('Node execute instructions', { exact: true })).toBeVisible();
  const index = pane.getByTestId('activation-index');
  await index.locator('summary').first().click();
  const link = index.getByRole('link', { name: 'Open entry' }).nth(1);
  await expect.poll(() => link.evaluate(el => Object.fromEntries(new URL((el as HTMLAnchorElement).href).searchParams)))
    .toEqual({ segment: '2', entry: markId(secondCardInput) });
  await link.click();
  await expect(pane.getByText('Conversation · exact segment 2', { exact: true })).toBeVisible();
  await expect(second).toBeFocused();
  await expect(pane.locator('.targeted-conversation-entry')).toHaveCount(1);
  await expect(second).toHaveClass(/targeted-conversation-entry/);
  await expect(first).not.toHaveClass(/targeted-conversation-entry/);
  await expect(second.locator('details[open]')).toHaveCount(0);
  await page.goBack();
  await expect(currentLabel).toBeVisible();
  await expect(pane.locator('.targeted-conversation-entry')).toHaveCount(0);

  const scroll = () => second.evaluate(element => {
    const owner = element.closest<HTMLElement>('.conversation-reading-surface')!;
    return { top: owner.scrollTop, gap: owner.scrollHeight - owner.clientHeight - owner.scrollTop,
      markerTop: element.getBoundingClientRect().top - owner.getBoundingClientRect().top };
  });
  await secondRole.locator('summary').press('Enter');
  await expect(secondRole).toHaveAttribute('open', '');
  await expect(secondRole.locator('pre')).toContainText('Last executor role line 2.');
  const jump = page.getByRole('button', { name: /Jump to latest/ });
  await expect(jump).toBeVisible();
  const away = await scroll();
  expect(away.gap).toBeGreaterThan(64);
  const invalidate = () => page.evaluate(frame => window.__saivageWsFixture!.emit(frame), {
    t: 'invalidate', resource: 'conversation', id: executor, segment_id: segmentId,
    segment_version: 2, visible_message_id: rows.at(-1)!.id,
  });
  const lastBaseline = rows.at(-1)!.id;
  rows.push(...awayRows);
  await invalidate();
  const awayMarker = markerAt(pane, firstArrival);
  await expect(awayMarker).toHaveCount(1);
  await expect(jump).toHaveText('Jump to latest · 1 new');
  expect(reads.at(-1)).toBe(lastBaseline);
  await expect(secondRole).toHaveAttribute('open', '');
  await expect(secondRole.locator('summary')).toBeFocused();
  const after = await scroll();
  expect(Math.abs(after.top - away.top)).toBeLessThanOrEqual(1);
  expect(Math.abs(after.markerTop - away.markerTop)).toBeLessThanOrEqual(1);

  await jump.click();
  await expect.poll(async () => (await scroll()).gap).toBeLessThanOrEqual(1);
  const pinned = await scroll();
  rows.push(...pinnedRows);
  await invalidate();
  const pinnedMarker = markerAt(pane, pinnedArrival);
  await expect(pinnedMarker).toHaveCount(1);
  await expect.poll(async () => {
    const scrolling = await scroll();
    return scrolling.top > pinned.top && scrolling.gap <= 1;
  }).toBe(true);
  await expect(pinnedMarker).toBeInViewport();
  await expect(jump).toHaveCount(0);
  expect(reads.at(-1)).toBe(markId(firstArrival));
  await expect(secondRole).toHaveAttribute('open', '');

  segmentId = replacementId;
  rows = cardOccurrence(secondCardInput, now, 5);
  await invalidate();
  await expect(currentLabel).toBeVisible();
  await expect(first).toHaveCount(0);
  await expect(awayMarker).toHaveCount(0);
  await expect(pinnedMarker).toHaveCount(0);
  await expect(second.locator('details[open]')).toHaveCount(0);
  expect(reads.at(-1)).toBeNull();
  await secondRole.locator('summary').press('Enter');
  await expect(secondRole.locator('pre')).toHaveText(/Last executor role line 5\.$/);

  await pane.locator('.version-history > summary').click();
  await pane.getByRole('button', { name: /Segment 1 · ordinary/ }).click();
  await expect(pane.getByText('Conversation · exact segment 1', { exact: true })).toBeVisible();
  await expect(second).toHaveCount(0);
  const historicalRole = markerAt(pane, historicalInput).locator('details').first();
  await historicalRole.locator('summary').press('Enter');
  await expect(historicalRole.locator('pre')).toHaveText(/Last executor role line 0\.$/);
  await page.goBack();
  await expect(currentLabel).toBeVisible();
  await expect(historicalRole).toHaveCount(0);
  await expect(second).toHaveCount(1);
  await expect(second.locator('details[open]')).toHaveCount(0);
  expect(rest.unknown).toEqual([]);
});
