import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseOperatorResponse } from '../../../src/contracts/operator-api.js';
import { RecordMutationSuccessSchema } from '../../../src/contracts/record-mutation.js';
import { validateProcessToolResult, type ObservedResult } from '../../../src/contracts/index.js';
import { installOperatorRestRoutes, smokeCardId, publicToolPolicies } from './fixtures/operator-rest-fixtures.js';
import { installOperatorWebSocketShim } from './fixtures/operator-websocket-shim.js';
import { seedTokenBeforeNavigation } from './fixtures/operator-preview-sync.js';

const executor = `agent:executor:${smokeCardId}`;
const analyst = 'agent:analyst:global';
const guidance = '<button>Open</button> [note](project:///file) · 😀';
const segment = '11111111-1111-4111-8111-111111111111';
const timestamp = '2026-10-07T12:00:00.000Z';
const processId = 'proc-012345abcdef';
const command = `printf "%s" "$name" | sort\n\t# recorded 🚀\nnpm test -- ${'long_unbroken_argument_'.repeat(160)} --final-character-Z`;
const stdout = JSON.stringify({ output: Array.from({ length: 4 }, () => 'Recorded stdout head '.repeat(20)), end: 'last stdout character Z' }, null, 2);
const stderr = 'Recorded failure: assertion mismatch\nlast stderr character Q';
const recordUrl = `record:///status.md?card=${smokeCardId}`;
const rowId = (id: string, result = false) => `${segment}:tool-${result ? 'result' : 'call'}:${id}`;
function text(session: string, id: string, content: string) {
  return { id, session_id: session, role: 'assistant', kind: 'text', content,
    context_policy: { kind: 'content', compactable: true },
    round_id: `r-assistant-${segment.replaceAll('-', '')}`, message_index: 0, block_index: 0, timestamp };
}
function pair(session: string, id: string, tool: string, args: object, result: object) {
  const content = JSON.stringify(result), policy = publicToolPolicies;
  const base = { session_id: session, tool, tool_call_id: id, message_index: 0, block_index: 0, timestamp, round_id: `r-assistant-${segment.replaceAll('-', '')}` };
  return [
    { ...base, id: rowId(id), role: 'assistant', kind: 'tool_call', context_policy: policy.call,
      content: JSON.stringify({ role: 'assistant', tool_calls: [{ id, type: 'function', function: { name: tool, arguments: JSON.stringify(args) } }] }) },
    { ...base, id: rowId(id, true), role: 'tool', kind: 'tool_result', context_policy: policy.result, content },
  ];
}
function rows(session: string) {
  const output = validateProcessToolResult({ process_id: processId, status: 'exited', exit_code: 0, stdout, stderr, stdout_bytes: Buffer.byteLength(stdout) + 1000, stderr_bytes: Buffer.byteLength(stderr), stdout_complete: false, stderr_complete: true,
    stdout_url: `work:///processes/${processId}/stdout.log`, stderr_url: `work:///processes/${processId}/stderr.log` });
  const run = pair(session, 'run', 'run_command', { command, wait: false }, { success: true, data: output, guidance });
  const draft = RecordMutationSuccessSchema.parse({ kind: 'applied', data: { card_id: smokeCardId, name: 'status.md', state: 'open', surface: 'card_agent', version: 5, target_version: 5, revision: 7,
    head_id: '33333333-3333-4333-8333-333333333333', current_url: recordUrl, accepted_version_url: `${recordUrl}&v=4`, bytes: 14, written: true } }).data;
  const accepted = RecordMutationSuccessSchema.parse({ kind: 'applied', data: { ...draft, state: 'closed', surface: 'analyst', version: 5, target_version: null, revision: 8, head_id: '44444444-4444-4444-8444-444444444444', accepted_version_url: `${recordUrl}&v=5`, bytes: 17, propagation: { ok: false, partial: true, error: 'Ancestor notification refused' } } }).data;
  return [run[0]!, text(session, 'intervening-prose', 'Correction before the process observation.'), run[1]!,
    ...pair(session, 'wait', 'wait_process', { process_id: processId, timeout_ms: 0 }, { success: true, data: { ...output, exit_code: 1 } }),
    ...pair(session, 'edit', 'edit', { path: 'src/example.ts', old_string: 'old supplied text', new_string: 'new supplied text', replace_all: true }, { success: true, data: { path: 'src/example.ts', replacements: 2, bytes: 38, edited: true } }),
    ...pair(session, 'draft', 'write', { path: recordUrl, content: 'Draft content.' }, { success: true, data: draft }),
    ...pair(session, 'accept', 'write', { path: recordUrl, content: 'Accepted content.' }, { success: true, data: accepted }),
    ...pair(session, 'notice', 'queue_notification', { card_id: smokeCardId, kind: 'context', urgency: 'urgent', body: 'Full notice.' }, { success: true, data: { queued: true, card_id: smokeCardId, notification_id: '55555555-5555-4555-8555-555555555555', body: 'Full notice.', interruption: { status: 'pending_tool_settlement' } } }),
    ...pair(session, 'restart', 'restart_server', {}, { success: true, data: { restart: 'confirmation_required', confirmationMessage: 'RESTART SERVER' } }),
    ...pair(session, 'uncertain', 'edit', { path: 'src/uncertain.ts', old_string: 'before', new_string: 'after' }, { success: false, data: { outcome_unknown: true }, error: 'Prior effects may or may not have occurred.' }),
    ...pair(session, 'missing', 'read', { path: 'missing.txt' }, { success: false, error: 'File not found: missing.txt', guidance }),
    pair(session, 'unmatched', 'wait_process', { process_id: processId }, { success: true })[0]!,
    pair(session, 'retained-result', 'wait_process', {}, { success: true, data: output })[1]!,
    ...pair(session, 'image', 'view_image', { path: 'screen.png', max_dimension: 1600 }, { success: true, content: [{ type: 'image', image: { id: segment, mime_type: 'image/png', width: 1600, height: 800, byte_length: 1000, sha256: 'a'.repeat(64) } }], data: { source_path: 'screen.png', source_dimensions: { width: 2048, height: 1024 }, oriented_dimensions: { width: 2048, height: 1024 }, sent_dimensions: { width: 1600, height: 800 }, orientation_applied: false, resized: true, scale: { x: 0.78125, y: 0.78125 }, max_dimension: 1600 } }),
    ...Array.from({ length: 24 }, (_, i) => text(session, `tail-${i}`, `Retained tail row ${i}: ${'observational context '.repeat(12)}`)),
  ];
}
function chip(reader: Locator, id: string) { return reader.locator(`[data-tool-entry-id="${rowId(id)}"]`); }
async function expand(row: Locator) { await row.locator('.tool-chip-toggle').click(); await expect(row.locator('.tool-chip-toggle')).toHaveAttribute('aria-expanded', 'true'); }

// The disclosure alone no longer includes either the target or the outcome.
async function summaryGeometry(row: Locator) {
  return row.evaluate(el => {
    const main = el.querySelector<HTMLElement>('.tool-chip-main')!;
    const status = main.querySelector<HTMLElement>('.tool-chip-status')!;
    const owner = el.closest<HTMLElement>('.conversation-reading-surface, .chat-scroll-area, .agent-debug-conversation')!;
    const target = el.querySelector<HTMLElement>('.tool-chip-target')!;
    const rect = (e: Element) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom }; };
    const parts = [...main.children].map(rect);
    const lineHeight = parseFloat(getComputedStyle(target).lineHeight);
    const rgba = (value: string) => value.match(/[\d.]+/g)!.map(Number);
    const luminance = (rgb: number[]) => rgb.slice(0, 3).map(value => value / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index]!, 0);
    const labels = [...main.querySelectorAll<HTMLElement>('.tool-chip-action, .inline-part')];
    const contrast = labels.map(part => {
      const layers: number[][] = [];
      for (let ancestor: HTMLElement | null = part; ancestor; ancestor = ancestor.parentElement) layers.unshift(rgba(getComputedStyle(ancestor).backgroundColor));
      let bg = [255, 255, 255];
      for (const layer of layers) bg = bg.map((value, index) => layer[index]! * (layer[3] ?? 1) + value * (1 - (layer[3] ?? 1)));
      const fg = luminance(rgba(getComputedStyle(part).color)), back = luminance(bg);
      return (Math.max(fg, back) + 0.05) / (Math.min(fg, back) + 0.05);
    });
    const inside = (parent: Element, r: DOMRect) => {
      const box = parent.getBoundingClientRect();
      return r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
    };
    const range = document.createRange();
    range.selectNodeContents(status);
    const fragments = [...range.getClientRects()];
    const action = main.querySelector<HTMLElement>('.tool-chip-toggle')!;
    const textWidth = (part: HTMLElement) => {
      const context = document.createElement('canvas').getContext('2d')!;
      const style = getComputedStyle(part);
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      return context.measureText(part.textContent!.trim()).width;
    };
    const naturalWidth = textWidth(action.querySelector<HTMLElement>('strong')!) + textWidth(status)
      + Math.max(64, textWidth(target)) + parseFloat(getComputedStyle(main).columnGap) * 2
      + parseFloat(getComputedStyle(action).paddingLeft) + parseFloat(getComputedStyle(action).paddingRight);
    const links = [...target.querySelectorAll('a')].map(link => {
      const r = link.getBoundingClientRect();
      const start = document.createRange();
      start.selectNodeContents(link);
      start.setEnd(link.firstChild!, 1);
      return { bounds: rect(link), contained: inside(target, r) && inside(main, r) && inside(link, start.getBoundingClientRect()),
        hit: link.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) };
    });
    return { paneWidth: owner.clientWidth,
      row: rect(el), summary: rect(main), target: rect(target), parts, lineHeight, links, naturalWidth,
      fonts: labels.map(label => getComputedStyle(label).fontSize), contrast,
      auxiliary: [...el.querySelectorAll('.later-result, .image-actions')].map(rect),
      overflow: main.scrollWidth > main.clientWidth + 1 || owner.scrollWidth > owner.clientWidth + 1
        || !fragments.length || fragments.some(r => !inside(status, r) || !inside(main, r))
        || labels.some(label => !target.contains(label) && (getComputedStyle(label).overflow !== 'visible' || getComputedStyle(label).visibility !== 'visible')),
      overlap: parts.some((a, i) => parts.slice(i + 1).some(b => Math.min(a.right, b.right) - Math.max(a.x, b.x) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y) > 1)) };
  });
}
async function captureCompact(page: Page, owner: Locator, row: Locator, following: Locator, directory: string, name: string) {
  await row.evaluate(el => {
    const owner = el.closest<HTMLElement>('.conversation-reading-surface, .chat-scroll-area')!;
    owner.scrollTop += el.getBoundingClientRect().top - owner.getBoundingClientRect().top - 12;
  });
  const visible = await owner.evaluate((el, ids) => {
    const bounds = el.getBoundingClientRect();
    return ids.map(id => { const r = el.querySelector(`[data-${id[0]}="${id[1]}"]`)!.getBoundingClientRect(); return r.top >= bounds.top - 1 && r.bottom <= bounds.bottom + 1; });
  }, [['tool-entry-id', (await row.getAttribute('data-tool-entry-id'))!], ['entry-id', (await following.getAttribute('data-entry-id'))!]]);
  expect(visible, 'whole closed row and following message visible').toEqual([true, true]);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, `${name}.geometry.json`), JSON.stringify(await summaryGeometry(row), null, 2));
  await page.screenshot({ path: join(directory, `${name}.png`), animations: 'disabled' });
}

const report = 'work:///reports/summary.md';
const reportPath = '.saivage/work/reports/summary.md';
const retainedRecord = `${recordUrl}&v=4`;
function comparison(session: string) {
  const hits = [report, retainedRecord].map((path, i) => ({ path, line: i + 1, preview: `needle ${i}` }));
  const position = { item_index: 0, item_byte_offset: 0 };
  const page = { position, returned: 2, total: 9, next: { item_index: 2, item_byte_offset: 0 } };
  return [
    ...pair(session, 'card', 'get_card', { id: smokeCardId, section: 'summary' }, { success: true,
      data: { card_id: smokeCardId, section: 'summary', card: { id: smokeCardId, title: 'Build index', status: 'stopped' } } }),
    ...pair(session, 'workflow', 'get_card', { id: smokeCardId, section: 'workflow' }, { success: true,
      data: { card_id: smokeCardId, section: 'workflow' } }),
    ...pair(session, 'file', 'read', { path: report }, { success: true, data: { path: report, total_bytes: 320,
      content: { content: 'a'.repeat(320), utf8_bytes: 320, offset_bytes: 0, next_offset_bytes: 320 } } }),
    ...pair(session, 'search', 'grep', { pattern: 'needle'.repeat(30), path: report }, { success: true,
      data: { matches: { ...page, items: hits }, content_truncated: true } }),
    ...pair(session, 'paths', 'glob', { pattern: '*.md', directory: 'work:///reports' }, { success: true,
      data: { matches: { ...page, items: [report, retainedRecord] } } }),
    ...pair(session, 'version', 'read_record_version', { card_id: smokeCardId, record_name: 'status.md', version: 4 },
      { success: true, data: { card_id: smokeCardId, version: 4, record_name: 'status.md', version_url: retainedRecord,
        total_bytes: 9, content: { content: 'first', utf8_bytes: 5, offset_bytes: 0, next_offset_bytes: 5 } } }),
    ...pair(session, 'reopen', 'reopen_card', { card_id: smokeCardId }, { success: true, data: { card_id: smokeCardId, status: 'changed' } }),
    ...pair(session, 'unchanged', 'edit', { path: report, old_string: 'old', new_string: 'new' },
      { success: true, data: { path: report, edited: false, replacements: 0 } }),
    ...pair(session, 'stop', 'stop_project', {}, { success: true, data: { contained: false } }),
    ...pair(session, 'opaque', 'mcp_tool_call', { serverName: 'local', toolName: 'sample' }, { success: true, data: { result: {} } }),
    ...rows(session),
  ];
}

async function installComparison(page: Page) {
  await seedTokenBeforeNavigation(page, 'synthetic-semantic-token');
  await installOperatorWebSocketShim(page);
  const rest = await installOperatorRestRoutes(page);
  await page.route('**/api/agents/*/conversation**', route => {
    const url = new URL(route.request().url()), session = decodeURIComponent(url.pathname.split('/')[3]!);
    if (![executor, analyst].includes(session) || url.pathname.endsWith('/versions')) return route.fallback();
    const entries = comparison(session);
    return route.fulfill({ json: url.pathname.endsWith('/versions/1')
      ? parseOperatorResponse('agents.conversationVersions.get', 200, { session_id: session, version: 1, entry_id: segment, published_at: timestamp, segment_context: null, entries })
      : parseOperatorResponse('agents.conversation', 200, { session_id: session, segment_id: segment, segment_version: 1, segment_context: null, entries, cursor: { segment_id: segment, segment_version: 1, message_id: entries.at(-1)!.id } }) });
  });
  return rest;
}

const surfaces = ['card', 'card exact', 'global', 'global exact', 'Analyst', 'System'] as const;
async function openComparison(page: Page, surface: typeof surfaces[number]) {
  if (surface === 'System') {
    await page.goto('/system?section=participants');
    await page.locator('.agent-debug-session').filter({ hasText: executor }).click();
    return page.locator(`.agent-debug-detail[data-session-id="${executor}"][data-detail-kind="conversation"] .agent-debug-conversation`);
  }
  if (surface === 'Analyst') {
    await page.goto('/');
    if (page.viewportSize()!.width <= 880) await analystTab(page).click();
    return page.locator('#analyst-chat-panel .chat-scroll-area');
  }
  const session = surface.startsWith('card') ? executor : analyst;
  await page.goto(`/agents/${session}${surface.endsWith('exact') ? '?segment=1' : ''}`);
  return page.getByTestId('route-cockpit').locator('.conversation-reading-surface');
}

test('restart selection and absent or uncertain receipts remain distinct in current and exact inspection', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const rest = await installComparison(page);
  const tool = 'restart_child_conversation';
  const args = { card_id: `${smokeCardId}-a`, agent_name: 'design-reviewer' };
  const receipt = { success: true, data: { ...args, session_id: `agent:design-reviewer:${args.card_id}`,
    previous_segment_id: '22222222-2222-4222-8222-222222222222', previous_segment_version: 2,
    segment_id: '33333333-3333-4333-8333-333333333333', segment_version: 3 } };
  const entries = [
    ...pair(executor, 'selected', tool, args, receipt),
    ...pair(executor, 'malformed', tool, args, { success: true, data: { ...receipt.data, previous_segment_id: receipt.data.segment_id } }),
    ...pair(executor, 'denied', tool, args, { success: false, error: 'Target has an activation owner.' }),
    ...pair(executor, 'uncertain', tool, args, { success: false, error: 'Unknown effects.', data: { outcome_unknown: true } }),
    pair(executor, 'missing', tool, args, {})[0]!,
  ];
  await page.route('**/api/agents/*/conversation**', route => {
    const url = new URL(route.request().url());
    if (decodeURIComponent(url.pathname.split('/')[3]!) !== executor || url.pathname.endsWith('/versions')) return route.fallback();
    return route.fulfill({ json: url.pathname.endsWith('/versions/1')
      ? parseOperatorResponse('agents.conversationVersions.get', 200, { session_id: executor, version: 1, entry_id: segment, published_at: timestamp, segment_context: null, entries })
      : parseOperatorResponse('agents.conversation', 200, { session_id: executor, segment_id: segment, segment_version: 1, segment_context: null, entries, cursor: { segment_id: segment, segment_version: 1, message_id: entries.at(-1)!.id } }) });
  });
  for (const surface of ['card', 'card exact'] as const) {
    const owner = await openComparison(page, surface);
    const selected = chip(owner, 'selected');
    await expect(selected).toContainText('Selected segment 3 · No launch');
    await expect(selected).toContainText(args.agent_name);
    await expect(chip(owner, 'malformed').locator('.tool-chip-status')).toHaveText('Presentation unavailable');
    await expect(chip(owner, 'denied')).toContainText('Failed');
    await expect(chip(owner, 'uncertain')).toContainText('Effects uncertain');
    await expect(chip(owner, 'missing')).toContainText('No result recorded');
    await expand(selected);
    await expect(selected).toContainText(receipt.data.previous_segment_id);
    const raw = selected.locator('.tool-result .safe-original');
    await raw.locator('summary').click();
    await raw.getByRole('button', { name: 'copy', exact: true }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(JSON.stringify(receipt));
  }
  expect(rest.unknown).toEqual([]);
});

function analystTab(page: Page) {
  return page.getByRole('navigation', { name: 'Switch pane' }).getByRole('button', { name: 'Analyst', exact: true });
}

for (const viewport of [{ width: 1920, height: 1080 }, { width: 900, height: 700 }, { width: 390, height: 844 }, { width: 620, height: 1200 }]) {
  for (const surface of surfaces) {
    if (viewport.width === 620 && surface !== 'System') continue;
    test(`shared tool evidence in ${surface} at ${viewport.width}`, async ({ page }, testInfo) => {
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.setViewportSize(viewport);
      const rest = await installComparison(page);
      const owner = await openComparison(page, surface);
      await expect(owner).toBeVisible();
      await expect(owner.locator('.tool-chip')).toHaveCount(22);
      await expect(owner).not.toContainText('Observation recorded');
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      const outcomes = {
        card: 'Summary · stopped', workflow: 'Workflow', file: '320 source bytes',
        search: '2 of 9 selected matches · Partial coverage · Line content truncated',
        paths: '2 of 9 selected matches · Partial coverage', run: 'Exited · exit 0', wait: 'Process failed · exit 1',
        version: 'Version 4 · 9 source bytes · Partial content coverage', reopen: 'changed', unchanged: 'Not applied',
        edit: 'Applied', draft: 'Draft updated', accept: 'Record accepted · Partial propagation',
        notice: 'Delivery not reported', restart: 'Confirmation required', stop: 'Not contained',
        uncertain: 'Effects uncertain', missing: 'Failed', unmatched: 'No result recorded',
        opaque: 'Effects opaque', image: 'Image snapshot recorded',
      };
      for (const [id, outcome] of Object.entries(outcomes)) {
        await expect(chip(owner, id).locator('.tool-chip-status')).toContainText(outcome);
      }
      await expect(owner.locator(`[data-tool-entry-id="${rowId('retained-result', true)}"]`)).toContainText('Requested context unavailable');
      await expect(chip(owner, 'card').getByRole('link')).toHaveText('Build index');
      await expect(chip(owner, 'workflow').getByRole('link')).toHaveText(smokeCardId);
      await expect(chip(owner, 'stop').locator('.tool-chip-target')).toHaveCount(0);
      await expect(chip(owner, 'run').locator('.later-result')).toBeVisible();
      await expect(chip(owner, 'image').locator('.image-actions button')).toBeVisible();
      const measurements = [];
      for (const id of ['card', 'file', 'search', 'paths', 'version', 'accept']) {
        const row = chip(owner, id);
        await row.locator('.tool-chip-target a').evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
        const m = await summaryGeometry(row);
        measurements.push({ id, ...m });
        expect(m.overlap || m.overflow, id).toBe(false);
        expect(m.target.width).toBeGreaterThanOrEqual(64);
        expect(m.target.height).toBeLessThanOrEqual(m.lineHeight + 1);
        expect(new Set(m.fonts)).toEqual(new Set(['15px']));
        expect(Math.min(...m.contrast)).toBeGreaterThanOrEqual(4.5);
        expect(m.links).toHaveLength(1);
        expect(m.links[0]).toMatchObject({ contained: true, hit: true });
        expect(m.links[0]!.bounds.width).toBeGreaterThanOrEqual(32);
        if (m.summary.width >= m.naturalWidth + 2) {
          expect(m.summary.height).toBeLessThanOrEqual(m.lineHeight + 15);
        }
        if (id === 'card' || id === 'search') await page.screenshot({ path: testInfo.outputPath(`${id}.png`), animations: 'disabled' });
      }
      await testInfo.attach('summary geometry', { body: JSON.stringify(measurements), contentType: 'application/json' });
      const run = chip(owner, 'run');
      await expect(run.locator('.shell-text')).toHaveCount(0);
      const toggle = run.locator('.tool-chip-toggle');
      await toggle.focus();
      await toggle.press('Enter');
      await expect(toggle).toBeFocused();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      const script = run.locator('.tool-request .semantic-section .language-shell code');
      await expect(script.locator('.shell-token-parameter')).toHaveText('$name');
      expect(await script.textContent()).toBe(command);
      await expect(run.locator('.tool-result .shell-text')).toHaveCount(0);
      const start = script.locator('.shell-token-command').first();
      await start.evaluate(el => el.scrollIntoView({ block: 'center' }));
      await expect(start).toBeInViewport();
      await testInfo.attach(`${surface}-script-${viewport.width}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
      const card = chip(owner, 'card');
      await expect(chip(owner, 'version').getByRole('link')).toHaveAttribute('href', `/cards/${smokeCardId}`);
      await expand(card);
      await expect(card.locator('.tool-request')).toContainText(smokeCardId);
      await expect(card.locator('.tool-result').getByRole('link', { name: 'Build index' })).toHaveAttribute('href', `/cards/${smokeCardId}`);
      await expand(chip(owner, 'paths'));
      await expect(chip(owner, 'paths').locator('.tool-result a')).toHaveText([report, retainedRecord]);
      await expand(chip(owner, 'search'));
      await expect(chip(owner, 'search').locator('.tool-request')).toContainText('needle'.repeat(30));
      await expect(chip(owner, 'search').locator('.tool-result a')).toHaveText([report, retainedRecord]);
      await page.screenshot({ path: testInfo.outputPath('expanded.png'), animations: 'disabled' });
      expect(await owner.evaluate(el => ({
        horizontal: el.scrollWidth > el.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth + 1,
        nested: [...el.querySelectorAll('*')].filter(e => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1).map(e => e.className),
      }))).toEqual({ horizontal: false, nested: [] });
      expect(errors).toEqual([]);
      expect(rest.unknown).toEqual([]);
    });
  }
}

for (const width of [1440, 390]) {
  for (const activation of ['keyboard', 'pointer'] as const) {
    test(`Analyst tool resource navigation by ${activation} at ${width}`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 844 });
      const rest = await installComparison(page);
      const recordReads: string[] = [];
      await page.route('**/api/files**', route => {
        const url = new URL(route.request().url()), path = url.searchParams.get('path');
        if (path !== retainedRecord && path !== recordUrl) return route.fallback();
        if (url.pathname === '/api/files') return route.fulfill({ status: 400,
          json: parseOperatorResponse('files.list', 400, { error: 'Path is not a directory', path }) });
        if (url.pathname !== '/api/files/content') return route.fallback();
        recordReads.push(path);
        const content = path === retainedRecord ? 'Retained accepted fourth version' : 'Current record selection';
        return route.fulfill({ json: parseOperatorResponse('files.content', 200, {
          path, size: Buffer.byteLength(content), contentType: 'text/markdown', content, redacted: false, sensitivity: 'normal',
        }) });
      });
      const owner = await openComparison(page, 'Analyst');
      const card = chip(owner, 'card'), toggle = card.locator('.tool-chip-toggle');
      await expect(toggle).toBeVisible();
      const start = page.url();
      const original = await toggle.elementHandle();
      const activate = async (link: Locator) => {
        if (activation === 'keyboard') await link.press('Enter');
        else await link.click();
        await expect(page.locator('#main-content')).toBeVisible();
        if (width === 390) {
          await expect(owner).toBeHidden();
          if (activation === 'keyboard') await expect(page.locator('#main-content')).toBeFocused();
        }
      };
      const back = async () => {
        await page.goBack();
        await expect(page).toHaveURL(start);
        if (width === 390) await analystTab(page).click();
        await expect(owner).toBeVisible();
        expect(await toggle.evaluate((el, prior) => el === prior, original)).toBe(true);
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      };
      await toggle.focus();
      await toggle.press('Enter');
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(card.locator('.tool-chip-detail')).toHaveAttribute('id', (await toggle.getAttribute('aria-controls'))!);
      await toggle.press('Space');
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await page.keyboard.press('Tab');
      const title = card.getByRole('link', { name: 'Build index' });
      await expect(title).toBeFocused();
      await expect(title).toHaveCSS('outline-style', 'solid');
      await expect(title).toHaveCSS('outline-width', '2px');
      await expect(title).toHaveAttribute('title', smokeCardId);
      await page.screenshot({ path: testInfo.outputPath('focused-title.png') });
      await activate(title);
      await expect(page).toHaveURL(`/cards/${smokeCardId}`);
      await expect(page.getByTestId('card-flow-id')).toHaveText(smokeCardId);
      await expect(page.getByTestId('card-flow-title')).toHaveText('Synthetic dashboard smoke card');
      if (width === 390) {
        await analystTab(page).click();
        await activate(title);
        await expect(page.getByTestId('card-flow-title')).toBeVisible();
      }
      await back();
      const draft = chip(owner, 'draft');
      for (const [row, path, visible] of [
        [chip(owner, 'search'), reportPath, 'Directory deep-link content.'],
        [draft, recordUrl, 'Current record selection'],
        [draft, retainedRecord, 'Retained accepted fourth version'],
      ] as const) {
        const historical = path === retainedRecord;
        if (historical) {
          await expand(draft);
          expect(recordReads).toEqual([recordUrl]);
        }
        const link = historical ? draft.locator('.tool-result').getByRole('link', { name: retainedRecord, exact: true })
          : row.locator('.tool-chip-target a');
        await activate(link);
        await expect(page).toHaveURL(url => url.pathname === '/files' && url.searchParams.get('path') === path
          && url.searchParams.get('root') === (path === reportPath ? 'output' : 'meta'));
        const viewer = page.getByTestId('files-viewer');
        await expect(viewer).toBeVisible();
        await expect(viewer).toContainText(visible);
        await back();
        await expect(row.locator('.tool-chip-toggle')).toHaveAttribute('aria-expanded', String(historical));
      }
      expect(recordReads).toEqual([recordUrl, retainedRecord]);
      expect(rest.unknown).toEqual([]);
    });
  }
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 1296, height: 899 }, { width: 900, height: 700 }, { width: 390, height: 844 }]) {
  for (const surface of ['inspector', 'analyst'] as const) {
    test(`compact summaries ${surface} ${viewport.width}x${viewport.height}`, async ({ page, context }, testInfo) => {
      test.setTimeout(120_000);
      await page.setViewportSize(viewport);
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await seedTokenBeforeNavigation(page, 'synthetic-semantic-token');
      const requests: string[] = [];
      page.on('request', request => requests.push(new URL(request.url()).pathname));
      await installOperatorWebSocketShim(page);
      const rest = await installOperatorRestRoutes(page);
      // The mobile card header + participant rail leave too little height for
      // a whole row and following prose simultaneously. Use the existing global
      // inspector at this width, not a hidden/modified rail or a synthetic pane.
      const session = surface === 'inspector' && viewport.width !== 390 ? executor : analyst;
      const exitedProcess = validateProcessToolResult({ process_id: processId, status: 'exited', exit_code: 0, stdout: '', stderr: '', stdout_bytes: 0, stderr_bytes: 0, stdout_complete: true, stderr_complete: true,
        stdout_url: `work:///processes/${processId}/stdout.log`, stderr_url: `work:///processes/${processId}/stderr.log` });
      const cases = [12, 160].flatMap(size => {
        const command = `npm test -- ${'long_unbroken_argument_'.repeat(size)} FINAL-COMMAND-Z`;
        const path = `src/${'shared_scope/'.repeat(size)}meaningful-filename.ts`;
        const query = `specific query ${'retained_query_'.repeat(size)} FINAL-QUERY-Q`;
        const error = `File not found: ${'retained_error_'.repeat(size)} FINAL-ERROR-E`;
        const accepted = JSON.parse(rows(session).find(e => e.id === rowId('accept', true))!.content);
        accepted.data.propagation.error = `Ancestor notification refused: ${'retained_reason_'.repeat(size)} FINAL-PROPAGATION-P`;
        accepted.data = RecordMutationSuccessSchema.parse({ kind: 'applied', data: accepted.data }).data;
        return [
          { id: `command-${size}`, tool: 'run_command', args: { command }, result: { success: true, data: exitedProcess }, full: command, simple: true },
          { id: `path-${size}`, tool: 'read', args: { path }, result: { success: false, error }, full: path, simple: false },
          { id: `query-${size}`, tool: 'websearch', args: { query }, result: { success: true, data: { query, results: [] } }, full: query, simple: false },
          { id: `uncertain-${size}`, tool: 'edit', args: { path, old_string: 'before', new_string: 'after' }, result: { success: false, data: { outcome_unknown: true }, error }, full: error, simple: false },
          { id: `accept-${size}`, tool: 'write', args: { path: recordUrl, content: 'Accepted content.' }, result: accepted, full: accepted.data.propagation.error as string, simple: false },
        ];
      });
      const control = pair(session, 'control', 'run_command', { command: 'npm test' }, { success: true, data: exitedProcess });
      const entries = [...control, text(session, 'following-control', 'Following short command.'),
        ...cases.flatMap(c => [...pair(session, c.id, c.tool, c.args, c.result), text(session, `following-${c.id}`, `Following ${c.id}.`)]),
        ...rows(session).filter(e => e.id === rowId('accept') || e.id === rowId('accept', true) || e.id === rowId('image') || e.id === rowId('image', true)),
        text(session, 'following-image', 'Following image metadata.'),
        ...Array.from({ length: 8 }, (_, i) => text(session, `compact-tail-${i}`, `Following retained context ${i}.`))];
      await page.route('**/api/agents/*/conversation**', async route => {
        const url = new URL(route.request().url());
        if (decodeURIComponent(url.pathname.split('/')[3]!) !== session || url.pathname.endsWith('/versions')) return route.fallback();
        const history = url.pathname.endsWith('/versions/1');
        await route.fulfill({ contentType: 'application/json', body: JSON.stringify(history
          ? parseOperatorResponse('agents.conversationVersions.get', 200, { session_id: session, version: 1, entry_id: segment, published_at: timestamp, segment_context: null, entries })
          : parseOperatorResponse('agents.conversation', 200, { session_id: session, segment_id: segment, segment_version: 1, segment_context: null, entries, cursor: { segment_id: segment, segment_version: 1, message_id: entries.at(-1)!.id } })) });
      });
      await page.goto(surface === 'inspector' ? `/agents/${session}?segment=1` : '/');
      if (surface === 'analyst' && viewport.width === 390) await page.getByRole('navigation', { name: 'Switch pane' }).getByRole('button', { name: 'Analyst', exact: true }).click();
      const owner = page.locator(surface === 'inspector' ? '.conversation-reading-surface' : '.analyst-chat-panel .chat-scroll-area');
      await expect(chip(owner, 'command-160')).toBeAttached();
      // The exact Analyst inspector owns the transcript without interactive
      // Analyst navigation; other surfaces retain the ordinary pane switch.
      await expect(page.locator('.mobile-pane-switch')).toHaveCount(surface === 'inspector' && session === analyst ? 0 : 1);
      const directory = testInfo.outputPath('compact-summary');
      mkdirSync(directory, { recursive: true });
      if (surface === 'inspector' && viewport.width === 390) await expect(page.locator('.global-session-reader')).toBeVisible();
      writeFileSync(join(directory, `${surface}-context.json`), JSON.stringify({ surface, session, route: page.url(), inspectorContext: surface === 'inspector' ? viewport.width === 390 ? 'existing global Analyst session inspector' : 'child card inspector' : null }, null, 2));
      const metrics = new Map<string, Awaited<ReturnType<typeof summaryGeometry>>>();
      for (const id of ['control', ...cases.map(c => c.id)]) {
        const row = chip(owner, id), metric = await summaryGeometry(row);
        metrics.set(id, metric);
        expect(new Set(metric.fonts)).toEqual(new Set(['15px']));
        expect(metric.contrast.every(ratio => ratio >= 4.5)).toBe(true);
        expect(metric.target.height).toBeLessThanOrEqual(metric.lineHeight + 1);
        expect(metric.target.width).toBeGreaterThanOrEqual(64);
        expect(metric.overlap).toBe(false); expect(metric.overflow).toBe(false);
        if (id === 'control' && metric.summary.width >= metric.naturalWidth + 2) {
          expect(metric.summary.height).toBeLessThanOrEqual(metric.lineHeight + 15);
        }
        if (id === 'control' || id.startsWith('command-')) {
          const lines = metric.paneWidth >= 450 ? 2 : 3;
          expect(metric.summary.height).toBeLessThanOrEqual(lines * metric.lineHeight + 14 + (lines - 1) * 2 + 1);
        }
      }
      for (const family of ['command', 'path', 'query', 'uncertain', 'accept']) {
        expect(Math.abs(metrics.get(`${family}-12`)!.summary.height - metrics.get(`${family}-160`)!.summary.height), `${family}: payload-length independent summary`).toBeLessThan(1);
        expect(Math.abs(metrics.get(`${family}-12`)!.row.height - metrics.get(`${family}-160`)!.row.height), `${family}: payload-length independent whole row`).toBeLessThan(1);
      }
      writeFileSync(join(directory, `${surface}-all-summaries.geometry.json`), JSON.stringify(Object.fromEntries(metrics), null, 2));
      await expect(chip(owner, 'control').locator('.tool-chip-target')).toHaveText('npm test');
      await expect(chip(owner, 'command-160').locator('.tool-chip-target')).toContainText('npm test -- long_unbroken_argument_');
      await expect(chip(owner, 'accept')).toContainText('Record accepted');
      await expect(chip(owner, 'accept')).toContainText('Partial propagation');
      await expect(chip(owner, 'accept-160')).toContainText('Record accepted');
      await expect(chip(owner, 'accept-160')).toContainText('Partial propagation');
      await expect(chip(owner, 'uncertain-160')).toContainText('Effects uncertain');
      for (const [id, name] of [['control', 'short-control'], ['command-12', 'default-hundreds'], ['command-160', 'default'], ['path-160', 'failure'], ['uncertain-160', 'uncertainty'], ['image', 'image']] as const) {
        await captureCompact(page, owner, chip(owner, id), owner.locator(`[data-entry-id="following-${id}"]`), directory, `${surface}-${name}`);
      }
      for (const c of cases.filter(c => c.id.endsWith('-160'))) {
        const row = chip(owner, c.id), toggle = row.locator('.tool-chip-toggle');
        await toggle.focus(); await toggle.press('Enter');
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        const focus = await toggle.evaluate(el => ({ width: getComputedStyle(el).outlineWidth, style: getComputedStyle(el).outlineStyle }));
        expect(focus).toEqual({ width: '2px', style: 'solid' });
        writeFileSync(join(directory, `${surface}-${c.id}-focus.json`), JSON.stringify(focus, null, 2));
        await row.locator('.semantic-section details').evaluateAll(es => es.forEach(e => { (e as HTMLDetailsElement).open = true; }));
        await expect(row.locator('.semantic-section').filter({ hasText: c.full }).first()).toBeAttached();
        expect(await row.locator('.semantic-section').allTextContents()).toEqual(expect.arrayContaining([expect.stringContaining(c.full)]));
        await expect(row.locator('[data-entry-id]')).toHaveCount(2);
        for (const half of ['request', 'result'] as const) {
          const raw = row.locator(`.tool-${half} .safe-original`);
          await raw.locator('summary').click();
          await expect(raw.locator('pre')).toHaveClass(/language-json/);
          await raw.getByRole('button', { name: 'copy', exact: true }).click();
          const exact = entries.find(e => e.id === rowId(c.id, half === 'result'))!.content;
          await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(exact);
        }
        if (c.id === 'command-160') {
          await toggle.scrollIntoViewIfNeeded();
          await page.screenshot({ path: join(directory, `${surface}-expanded-detail.png`), animations: 'disabled' });
          const commandBlock = row.locator('.tool-request .semantic-section').filter({ has: page.getByRole('heading', { name: 'command', exact: true }) }).locator('.code-block pre code');
          expect(await commandBlock.textContent()).toBe(c.full);
          for (const edge of ['start', 'end'] as const) {
            // Scroll only the actual reading owner to a range in the semantic
            // command, never a RAW block, body or an unconstrained ancestor.
            const geometry = await commandBlock.evaluate(async (code, { full, edge }) => {
              if (code.textContent !== full) throw new Error('Semantic command is not the complete exact supplied string');
              const owner = code.closest<HTMLElement>('.conversation-reading-surface, .chat-scroll-area')!;
              const range = document.createRange();
              const start = edge === 'start' ? 0 : full.length - 'FINAL-COMMAND-Z'.length;
              const end = edge === 'start' ? Math.min(24, full.length) : full.length;
              const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
              let offset = 0;
              for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                const next = offset + node.textContent!.length;
                if (offset <= start && start < next) range.setStart(node, start - offset);
                if (offset < end && end <= next) {
                  range.setEnd(node, end - offset);
                  break;
                }
                offset = next;
              }
              const before = range.getBoundingClientRect(), bounds = owner.getBoundingClientRect();
              owner.scrollTop += before.top - bounds.top - owner.clientTop - (owner.clientHeight - before.height) / 2;
              await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
              const ownerBounds = owner.getBoundingClientRect();
              const top = ownerBounds.top + owner.clientTop;
              const footer = document.querySelector('.mobile-pane-switch')?.getBoundingClientRect();
              const bottom = Math.min(top + owner.clientHeight, innerHeight, footer && footer.height > 0 ? footer.top : innerHeight);
              const fragments = [...range.getClientRects()].map(r => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }));
              return { edge, excerpt: range.toString(), fullCharacterCount: full.length,
                owner: { classes: owner.className, top, bottom, width: owner.clientWidth, scrollTop: owner.scrollTop, scrollHeight: owner.scrollHeight },
                font: getComputedStyle(code).fontSize, fragments,
                visible: fragments.length > 0 && fragments.every(r => r.width > 0 && r.height > 0 && r.top >= top && r.bottom <= bottom && r.left >= ownerBounds.left && r.right <= ownerBounds.right),
                nestedScrollOwners: [...owner.querySelectorAll('*')].filter(el => /auto|scroll/.test(getComputedStyle(el).overflowY)).map(el => el.className) };
            }, { full: c.full, edge });
            expect(geometry.excerpt).toBe(edge === 'start' ? c.full.slice(0, 24) : 'FINAL-COMMAND-Z');
            expect(geometry.visible, `${surface}: semantic command ${edge} characters visible in the reading owner`).toBe(true);
            expect(geometry.nestedScrollOwners).toEqual([]);
            expect(geometry.font).toBe('15px');
            writeFileSync(join(directory, `${surface}-expanded-detail-${edge}.geometry.json`), JSON.stringify(geometry, null, 2));
            await page.screenshot({ path: join(directory, `${surface}-expanded-detail-${edge}.png`), animations: 'disabled' });
          }
        }
        await toggle.focus(); await toggle.press('Space');
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      }
      await expect(chip(owner, 'image').locator('a, img, canvas, video')).toHaveCount(0);
      expect(await owner.evaluate(el => [...el.querySelectorAll('*')].filter(e => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1).map(e => e.className))).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)).toBe(false);
      // Exact reveal remains the inspector route's owner, including global sessions.
      for (const result of [false, true]) {
        await page.goto(`/agents/${session}?segment=1&entry=${encodeURIComponent(rowId('command-160', result))}`);
        const revealed = page.locator('.conversation-reading-surface .targeted-conversation-entry');
        await expect(revealed).toHaveAttribute('data-entry-id', rowId('command-160', result));
        await expect(revealed).toBeFocused();
      }
      expect(rest.unknown).toEqual([]);
      expect(requests.some(path => /\/images\/|screen\.png/.test(path))).toBe(false);
    });
  }
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 1296, height: 899 }, { width: 900, height: 700 }, { width: 390, height: 844 }]) {
  test(`combined safe semantic inspection and exact-half navigation ${viewport.width}`, async ({ page, context }, testInfo) => {
    await page.setViewportSize(viewport);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await seedTokenBeforeNavigation(page, 'synthetic-semantic-token');
    await installOperatorWebSocketShim(page);
    const rest = await installOperatorRestRoutes(page);
    await page.route('**/api/agents/*/conversation**', async route => {
      const url = new URL(route.request().url()), session = decodeURIComponent(url.pathname.split('/')[3]!);
      if (![executor, analyst].includes(session) || url.pathname.endsWith('/versions')) return route.fallback();
      const entries = rows(session), history = url.pathname.endsWith('/versions/1');
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(history
        ? parseOperatorResponse('agents.conversationVersions.get', 200, { session_id: session, version: 1, entry_id: segment, published_at: timestamp, segment_context: null, entries })
        : parseOperatorResponse('agents.conversation', 200, { session_id: session, segment_id: segment, segment_version: 1, segment_context: null, entries, cursor: { segment_id: segment, segment_version: 1, message_id: entries.at(-1)!.id } })) });
    });
    await page.goto(`/agents/${executor}?segment=1`);
    const reader = page.locator('.conversation-reading-surface');
    await expect(reader.locator('.tool-chip')).toHaveCount(12);
    for (const [id, meaning] of [['run', 'Exited · exit 0'], ['wait', 'Process failed · exit 1'], ['draft', 'Draft updated'], ['accept', 'Partial propagation'], ['notice', 'Delivery not reported'], ['restart', 'Confirmation required'], ['uncertain', 'Effects uncertain'], ['missing', 'File not found'], ['unmatched', 'No result recorded'], ['image', 'Image snapshot recorded']] as const) await expect(chip(reader, id)).toContainText(meaning);
    await expect(chip(reader, 'run')).toContainText('Result recorded later');
    await expect(chip(reader, 'run').locator('.tool-chip-status')).not.toContainText('stdout');
    await expand(chip(reader, 'run'));
    const run = chip(reader, 'run');
    await expect(run.locator('[data-entry-id]')).toHaveCount(2);
    const semantic = run.locator('.tool-request .semantic-section .code-block--shell');
    await expect(semantic.locator('code')).toBeVisible();
    expect(await semantic.locator('code').textContent()).toBe(command);
    await semantic.getByRole('button', { name: 'copy', exact: true }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(command);
    await expect(run).toContainText('1 retained entries between request and result');
    await expand(chip(reader, 'missing'));
    for (const entry of [run, chip(reader, 'missing')]) {
      const prose = entry.locator('.tool-result .semantic-section').filter({ has: page.getByRole('heading', { name: 'Returned guidance' }) });
      await expect(prose.locator('code')).toHaveText(guidance);
      await expect(prose.locator('code *')).toHaveCount(0);
      await expect(entry.locator('.tool-chip-status')).not.toContainText(guidance);
      await expect(entry).not.toContainText('show_once');
    }
    for (const half of ['request', 'result'] as const) {
      const raw = run.locator(`.tool-${half} .safe-original`);
      await raw.locator('summary').click();
      await raw.getByRole('button', { name: 'copy', exact: true }).click();
      const expected = rows(executor).find(entry => entry.id === rowId('run', half === 'result'))!.content;
      expect(expected).not.toBe(command);
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(expected);
    }
    await run.getByText('Show stdout', { exact: true }).click();
    const output = run.locator('.tool-result .semantic-section code').filter({ hasText: 'last stdout character Z' });
    expect(await output.textContent()).toBe(stdout);
    await expect(output.locator('*')).toHaveCount(0);
    await expect(run).toContainText('last stdout character Z');
    await expect(run.getByRole('link', { name: 'stdout Files', exact: true })).toHaveAttribute('href', /stdout.log/);
    await expand(chip(reader, 'edit')); await expect(chip(reader, 'edit')).toContainText('new supplied text');
    await expand(chip(reader, 'draft')); await expect(chip(reader, 'draft')).toContainText('Retained accepted version');
    await expand(chip(reader, 'image'));
    const image = chip(reader, 'image');
    await expect(image.locator('a, img, canvas, video')).toHaveCount(0);
    await image.getByText('Show Typed image descriptor · content 1', { exact: true }).click();
    await expect(image).toContainText('sha256');
    await page.screenshot({ path: testInfo.outputPath(`combined-expanded-${viewport.width}.png`) });
    const geometry = await reader.evaluate(owner => ({
      nested: [...owner.querySelectorAll<HTMLElement>('*')].filter(el => ['auto', 'scroll'].includes(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1).map(el => el.className),
      horizontal: document.documentElement.scrollWidth > innerWidth + 1,
      bodyFont: getComputedStyle(owner.querySelector('.msg-body')!).fontSize,
      actionFont: getComputedStyle(owner.querySelector('.tool-chip-action')!).fontSize,
    }));
    expect(geometry).toEqual({ nested: [], horizontal: false, bodyFont: '15px', actionFont: '15px' });
    const contrast = await reader.evaluate(owner => {
      const rgba = (value: string) => value.match(/[\d.]+/g)!.map(Number);
      const luminance = (rgb: number[]) => rgb.slice(0, 3).map(value => value / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index]!, 0);
      return [...owner.querySelectorAll<HTMLElement>('.msg-body, .round-head, .tool-chip-action, .tool-chip-status, summary, .semantic-section a, .semantic-section dt')].filter(el => el.getBoundingClientRect().height > 0).map(el => {
        const layers: number[][] = [];
        for (let ancestor: HTMLElement | null = el; ancestor; ancestor = ancestor.parentElement) layers.unshift(rgba(getComputedStyle(ancestor).backgroundColor));
        let bg = [255, 255, 255];
        for (const layer of layers) bg = bg.map((value, index) => layer[index]! * (layer[3] ?? 1) + value * (1 - (layer[3] ?? 1)));
        const fg = luminance(rgba(getComputedStyle(el).color)), back = luminance(bg);
        return { label: el.className || el.tagName, ratio: (Math.max(fg, back) + 0.05) / (Math.min(fg, back) + 0.05) };
      });
    });
    expect(contrast.filter(sample => sample.ratio < 4.5)).toEqual([]);
    for (const half of ['call', 'result'] as const) {
      await page.goto(`/agents/${executor}?segment=1&entry=${encodeURIComponent(rowId('run', half === 'result'))}`);
      const anchor = reader.locator('.targeted-conversation-entry');
      await expect(anchor).toHaveAttribute('data-entry-id', rowId('run', half === 'result'));
      await expect(anchor).toBeFocused();
      await expect(chip(reader, 'run').locator('.tool-chip-toggle')).toHaveAttribute('aria-expanded', 'true');
      await page.reload(); await expect(anchor).toBeFocused();
    }
    await page.goBack();
    await expect(reader.locator('.targeted-conversation-entry')).toBeFocused();
    expect(rest.unknown).toEqual([]);
  });
}

test('workspace URL resolution remains inert recorded text', async ({ page }) => {
  const tool = 'resolve_workspace_url';
  const id = 'workspace-resolution';
  const url = 'work:///demo%20folder/a%3F%23%24.txt';
  const directory = '/synthetic/demo  folder';
  const path = `${directory}/a?#$.txt`;
  const entries = pair(executor, id, tool, { url }, { success: true, data: { kind: 'file', path, directory } });
  const inspection = `/agents/${executor}?segment=1`;
  const filesRequests: string[] = [];
  page.on('request', request => {
    const pathname = new URL(request.url()).pathname;
    if (pathname.startsWith('/api/files/')) filesRequests.push(pathname);
  });
  await seedTokenBeforeNavigation(page, 'synthetic-semantic-token');
  await installOperatorWebSocketShim(page);
  const rest = await installOperatorRestRoutes(page);
  await page.route('**/api/agents/*/conversation**', async route => {
    const requestUrl = new URL(route.request().url());
    if (decodeURIComponent(requestUrl.pathname.split('/')[3]!) !== executor || !requestUrl.pathname.endsWith('/versions/1')) return route.fallback();
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(
      parseOperatorResponse('agents.conversationVersions.get', 200, { session_id: executor, version: 1, entry_id: segment, published_at: timestamp, segment_context: null, entries }),
    ) });
  });

  await page.goto(inspection);
  const row = chip(page.locator('.conversation-reading-surface'), id);
  await expect(row.locator('.tool-chip-status')).toHaveText('Resolution recorded');
  await expand(row);
  const request = row.locator('.tool-request .semantic-section');
  const result = row.locator('.tool-result .semantic-section');
  await expect(request.getByRole('heading', { name: 'Requested workspace URL' })).toBeVisible();
  await expect(result.getByRole('heading', { name: 'Recorded workspace resolution' })).toBeVisible();
  expect(await request.locator('dd').allTextContents()).toEqual([url]);
  expect(await result.locator('dd').allTextContents()).toEqual(['file', path, directory]);
  await expect(row.locator('a')).toHaveCount(0);
  await expect(row.locator('.semantic-section').getByRole('button')).toHaveCount(0);
  await expect(page).toHaveURL(url => `${url.pathname}${url.search}` === inspection);
  expect(filesRequests).toEqual([]);
  expect(rest.unknown).toEqual([]);
});

test('observed result opens exact Files source preview', async ({ page }) => {
  const path = 'docs/guide.md';
  const excerpt = 'api_key: ordinary-indexed-guide-canary';
  const original = 'api_key: ordinary-original-guide-canary Ω';
  const protectedPath = '.saivage/auth-profiles.json';
  const token = 'synthetic-semantic-token';
  const callId = 'observed-guide';
  const data: ObservedResult = {
    collections: [{
      name: 'docs', purpose: 'Project documentation', kind: 'documentation',
      queryability: 'available', coverage: 'incomplete', limitations: ['semantic_fields_absent'],
    }],
    hits: [{
      rank: 1, memberships: [{ collection: 'docs', path }], excerpt,
      transformed: false, excerpt_truncated: false, location: 'unavailable', channels: ['lexical'],
    }],
    coverage: {
      exhaustive: false, failed_channels: [], unavailable_channels: ['neural'],
      candidate_limit_reached: true, postfilter_removals: true, output_truncated: false,
      limitations: ['observations_may_be_stale', 'embedding_coverage_unknown', 'eligible_results_may_be_starved'],
    },
  };
  const entries = pair(analyst, callId, 'query_observed_collections',
    { collections: ['docs'], query: 'guide', intent: 'identifier', limit: 1 },
    { success: true, data });

  await seedTokenBeforeNavigation(page, token);
  await installOperatorWebSocketShim(page);
  const rest = await installOperatorRestRoutes(page);
  await page.route('**/api/agents/*/conversation**', async route => {
    const url = new URL(route.request().url());
    if (decodeURIComponent(url.pathname.split('/')[3]!) !== analyst || url.pathname.endsWith('/versions')) return route.fallback();
    const history = url.pathname.endsWith('/versions/1');
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(history
      ? parseOperatorResponse('agents.conversationVersions.get', 200, { session_id: analyst, version: 1, entry_id: segment, published_at: timestamp, segment_context: null, entries })
      : parseOperatorResponse('agents.conversation', 200, { session_id: analyst, segment_id: segment, segment_version: 1, segment_context: null, entries, cursor: { segment_id: segment, segment_version: 1, message_id: rowId(callId, true) } })) });
  });
  await page.route('**/api/files/content?**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() !== 'GET' || url.searchParams.size !== 1 || url.searchParams.get('path') !== path) return route.fallback();
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(parseOperatorResponse('files.content', 200, {
      path, size: Buffer.byteLength(original), contentType: 'text/markdown', content: original, redacted: false, sensitivity: 'normal',
    })) });
  });

  await page.goto(`/agents/${analyst}?segment=1`);
  const row = chip(page.locator('.conversation-reading-surface'), callId);
  await expand(row);
  const result = row.locator('.tool-result');
  const attributed = result.locator('.semantic-section').filter({
    has: page.getByRole('heading', { name: 'Attributable excerpt', exact: true }),
  });
  await expect(attributed.getByText(excerpt, { exact: true })).toBeVisible();
  const coverage = result.locator('.semantic-section').filter({
    has: page.getByRole('heading', { name: 'Non-exhaustive coverage', exact: true }),
  });
  await expect(coverage.locator('code')).toBeVisible();
  expect(JSON.parse((await coverage.locator('code').textContent())!)).toMatchObject({
    candidate_limit_reached: true, postfilter_removals: true, output_truncated: false,
    limitations: expect.arrayContaining(['eligible_results_may_be_starved']),
  });
  const source = result.locator('.semantic-section').filter({
    has: page.getByRole('heading', { name: 'Read original source', exact: true }),
  });
  await expect(source.getByRole('link')).toHaveCount(1);
  await expect(result).not.toContainText(protectedPath);
  await expect(result.getByRole('link', { name: protectedPath, exact: true })).toHaveCount(0);
  const link = source.getByRole('link', { name: path, exact: true });
  const previewRoute = '/files?path=docs/guide.md&preview=source';
  await expect(link).toHaveAttribute('href', previewRoute);
  const contentRead = page.waitForRequest(request => new URL(request.url()).pathname === '/api/files/content');
  await link.click();

  const request = await contentRead;
  expect(request.method()).toBe('GET');
  expect(await request.headerValue('authorization')).toBe(`Bearer ${token}`);
  expect([...new URL(request.url()).searchParams]).toEqual([['path', path]]);
  await expect(page).toHaveURL(url => `${url.pathname}${url.search}` === previewRoute);
  await expect(page.getByTestId('files-source-preview')).toBeVisible();
  const viewer = page.getByTestId('files-viewer');
  await expect(viewer.getByText(original, { exact: true })).toBeVisible();
  await expect(viewer).not.toContainText(excerpt);
  expect(rest.unknown).toEqual([]);
});
