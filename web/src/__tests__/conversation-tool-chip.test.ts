import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { createRouter, createMemoryHistory } from 'vue-router';
import ToolChip from '../components/conversation/ToolChip.vue';
import { buildToolDisplay } from '../utils/tool-friendly';
import type { TimelineRow } from '../utils/agent-timeline';
import { call, result, processData, collection } from './tool-presenters/fixtures';

async function mounted(row: TimelineRow, expanded = true) {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { template: '<div />' } }, { path: '/files', name: 'files', component: { template: '<div />' } }, { path: '/cards/:id', name: 'card-detail', component: { template: '<div />' } }] });
  await router.push('/'); await router.isReady();
  return mount(ToolChip, { props: { entryId: row.entry.kind === 'tool_call' ? row.entry.id : row.mate?.id ?? row.entry.id, resultEntryId: row.entry.kind === 'tool_result' ? row.entry.id : row.mate?.id, display: buildToolDisplay(row), callContent: row.entry.kind === 'tool_call' ? row.entry.content : row.mate?.content ?? null, resultContent: row.entry.kind === 'tool_result' ? row.entry.content : row.mate?.content ?? null, expanded, detailsId: `details-${row.entry.id}` }, global: { plugins: [router] } });
}
afterEach(() => { vi.restoreAllMocks(); Reflect.deleteProperty(navigator, 'clipboard'); });
describe('semantic ToolChip', () => {
  it('links only whole glob locators, preserving exact accepted versions and once-decoded punctuation', async () => {
    const record = 'record:///brief.md?card=card-a&v=4';
    const work = 'work:///tmp/%2523%3F%23.txt';
    const matches = collection([record, work, 'work:///tmp/a#b', 'record:///brief.md?card=card-a&v=0',
      'project:///a', [work], { content_hex: '7b', offset_bytes: 0, next_offset_bytes: 1, total_bytes: 2, utf8_bytes: 1 }]);
    const wrapper = await mounted({ entry: call('glob', { pattern: '*' }), mate: result('glob', { matches }) });
    const links = wrapper.findAll('.tool-result a[data-tool-resource]');
    expect(links.map(a => a.text())).toEqual([record, work]);
    expect(links.map(a => new URL(a.attributes('href')!, 'https://example.test').searchParams.get('path')))
      .toEqual([record, '.saivage/work/tmp/%23?#.txt']);
    expect(wrapper.get('.tool-result').text()).toContain('Partial JSON item');
    expect(wrapper.get('.tool-chip-status').text()).toContain('Partial JSON items');
  });
  it('keeps invalid request paths inert even with a valid returned path', async () => {
    for (const path of [['work:///tmp/file'], 'work:///tmp/%ZZ', '.saivage/work/../else', 'https://example.test']) {
      const wrapper = await mounted({ entry: call('read', { path }), mate: result('read', { path: 'work:///tmp/file', total_bytes: 0 }) });
      expect(wrapper.find('.tool-chip-main a, .tool-request a').exists()).toBe(false);
      expect(wrapper.get('.tool-result a').text()).toBe('work:///tmp/file');
      wrapper.unmount();
    }
  });
  it.each([
    ['navigate_workspace', 'rejected_before_execution', undefined, 'Failed', 'Missing required target.'],
    ['navigate_back', 'execution_failed', { outcome_unknown: true }, 'Effects uncertain', 'Back navigation interrupted.'],
    ['navigate_back', 'execution_failed', { intent: 'navigate_back' }, 'Failed', 'Back request failed.'],
  ] as const)('shows %s settlement without claiming publication: %s · %s', async (tool, origin, data, outcome, reason) => {
    const error = `${reason} ${'diagnostic '.repeat(100)}FINAL-NAVIGATION-ERROR`;
    const guidance = '<strong>Recorded guidance</strong>';
    const r = result(tool, data, {
      content: ` ${JSON.stringify({ success: false, error, data, guidance })}\n`,
      context_policy: { kind: 'tool_result', settlement_origin: origin },
    });
    const wrapper = await mounted({ entry: call(tool, {}), mate: r }, false);
    const status = wrapper.get('.tool-chip-status');
    expect(status.attributes('data-tone')).toBe('error');
    expect(status.text()).toContain(`${outcome} · ${reason}`);
    expect(status.text()).not.toMatch(/publish|publication|receipt|guidance|FINAL-NAVIGATION-ERROR/i);

    await wrapper.setProps({ expanded: true });
    const sections = wrapper.findAll('.tool-result .semantic-section');
    expect(sections.map(section => section.get('h4').text())).toEqual([
      outcome === 'Effects uncertain' ? 'Uncertainty' : 'Error', 'Returned guidance',
    ]);
    expect(sections[0]!.get('code').element.textContent).toBe(error);
    expect(sections[1]!.get('code').element.textContent).toBe(guidance);
    expect(sections[1]!.find('strong').exists()).toBe(false);
    expect(wrapper.get('.tool-result .safe-original code').element.textContent).toBe(r.content);
  });
  it.each(['navigate_workspace', 'navigate_back'])('shows %s publication without inferring browser receipt', async tool => {
    const workspace = tool === 'navigate_workspace';
    const target = { kind: 'card', id: 'card-a' };
    const args = workspace ? { target } : {};
    const r = result(tool, { intent: tool, ...args });
    const wrapper = await mounted({ entry: call(tool, args), mate: r }, false);
    expect(wrapper.get('.tool-chip-status').text()).toBe('Navigation intent published · Browser receipt not reported');

    await wrapper.setProps({ expanded: true });
    const section = wrapper.get('.tool-result .semantic-section');
    expect(section.get('h4').text()).toBe(workspace ? 'Published navigation intent' : 'Navigation publication');
    expect(section.findAll('dt').map(label => label.text())).toEqual(workspace ? ['intent', 'target'] : ['intent']);
    const values = section.findAll('dd');
    expect(values[0]!.text()).toBe(tool);
    if (workspace) expect(JSON.parse(values[1]!.text())).toEqual(target);
    expect(wrapper.get('.tool-result .safe-original code').element.textContent).toBe(r.content);
  });
  it.each([
    { tool: 'mcp_server_register', data: undefined, outcome: 'Failed' },
    { tool: 'mcp_server_unregister', data: undefined, outcome: 'Failed' },
    // Synthetic reported partial/uncertain facts, not current MCP binder output.
    { tool: 'mcp_server_unregister', data: { serverName: 'returned-server', unregistered: true, status: 'containment_failed' }, outcome: 'Failed · Removal recorded' },
    { tool: 'mcp_server_unregister', data: { serverName: 'returned-server', unregistered: true, outcome_unknown: true }, outcome: 'Effects uncertain · Removal recorded' },
  ])('keeps MCP settlement, reported facts and exact safe inspection without actions: $outcome', async ({ tool, data, outcome }) => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected network action'));
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const error = `MCP operation did not complete. ${'safe diagnostic '.repeat(100)}FINAL-MCP-ERROR`;
    const c = call(tool, { serverName: 'request-only-server' });
    const r = result(tool, {}, { content: ` ${JSON.stringify({ success: false, error, data })}\n` });
    const wrapper = await mounted({ entry: c, mate: r }, false);
    const status = wrapper.get('.tool-chip-status');
    expect(status.text()).toContain(outcome);
    expect(status.attributes('data-tone')).toBe('error');
    expect(status.text()).not.toMatch(/Definition recorded|not launched|Server stopped/);
    if (!data) expect(status.text()).not.toContain('Removal recorded');
    await wrapper.setProps({ expanded: true });
    expect(wrapper.get('.tool-result').text()).toContain(error);
    if (data) {
      const semantic = wrapper.findAll('.tool-result .semantic-section').map(section => section.text()).join(' ');
      expect(semantic).toContain('returned-server');
      expect(semantic).toContain('unregistered');
      expect(semantic).toContain('true');
      if ('status' in data) expect(semantic).toContain('containment_failed');
    }
    const raw = wrapper.get('.tool-result .safe-original');
    expect(raw.get('code').element.textContent).toBe(r.content);
    await raw.get('button.code-block__copy').trigger('click');
    expect(writeText).toHaveBeenLastCalledWith(r.content);
    expect(wrapper.findAll('a')).toHaveLength(0);
    expect(wrapper.findAll('button').every(button => button.classes().includes('tool-chip-toggle') || button.classes().includes('code-block__copy'))).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
    wrapper.unmount();
  });
  it('keeps opaque old card fields only in exact safe-original disclosures', async () => {
    const old = { title: 'Recorded old card', type: 'code', depends_on: ['card-historical'], priority: 42, urgency: 'high' };
    const c = call('create_card', old);
    const r = result('create_card', { card: { id: 'card-a', ...old } });
    const wrapper = await mounted({ entry: c, mate: r });
    expect(wrapper.findAll('.semantic-section').map(section => section.text()).join(' ')).not.toMatch(/priority|urgency|depends on|card-historical/);
    for (const [half, entry] of [['request', c], ['result', r]] as const) {
      const raw = wrapper.get(`.tool-${half} .safe-original`);
      (raw.element as HTMLDetailsElement).open = true;
      expect(raw.get('code').element.textContent).toBe(entry.content);
      expect(raw.text()).toContain('priority'); expect(raw.text()).toContain('urgency');
      expect(raw.text()).toContain('depends_on'); expect(raw.text()).toContain('card-historical');
    }
  });
  it('keeps native disclosure, exact name, opaque anchor, timestamp and independently focusable links', async () => {
    const c = call('read', { path: 'record:///brief.md?card=card-a' }, ' opaque "[] # % call ');
    const wrapper = await mounted({ entry: c, mate: result('read', {}) }, false);
    expect(wrapper.attributes('data-tool-entry-id')).toBe(c.id);
    expect(wrapper.find('.tool-chip-name').exists()).toBe(false);
    expect(wrapper.find('button.tool-chip-toggle a').exists()).toBe(false);
    expect(wrapper.find('.tool-chip-target').text()).toBe('record:///brief.md?card=card-a');
    const link = wrapper.get('.tool-chip-target a');
    expect(link.text()).toBe('record:///brief.md?card=card-a');
    await link.trigger('click');
    expect(wrapper.emitted('toggle')).toBeUndefined();
    expect(wrapper.find('button.tool-chip-toggle').attributes('aria-expanded')).toBe('false');
    expect(wrapper.find('.tool-chip-time').exists()).toBe(false);
    await wrapper.find('button.tool-chip-toggle').trigger('click');
    expect(wrapper.emitted('toggle')).toHaveLength(1);
  });
  it('opens semantic output coverage with independently disclosed stdout/stderr and actual Files links', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    const wrapper = await mounted({ entry: result('run_command', processData), mate: call('run_command', { command: 'npm test' }) });
    expect(wrapper.text()).toContain('Exited · exit 0');
    expect(wrapper.text()).toContain('Head complete');
    expect(wrapper.findAll('.semantic-section details summary').map((s) => s.text())).toEqual(['Show stdout', 'Show stderr']);
    expect(wrapper.findAll('.semantic-section a')).toHaveLength(2);
    expect(wrapper.find('.semantic-section a').attributes('href')).toContain('stdout.log');
    expect(wrapper.findAll('.safe-original')).toHaveLength(2);
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each(['request', 'result'] as const)('copies exact received safe original %s through final character, independently of semantic shortening', async (kind) => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const long = `prefix ${'long value '.repeat(200)}final\n`;
    const c = call('write', { path: 'output.txt', content: long });
    const r = result('write', { target: 'output.txt', written: true, bytes: long.length });
    const row = kind === 'request' ? { entry: c, mate: r } : { entry: { ...r, content: ` ${r.content}\n` }, mate: c };
    const wrapper = await mounted(row);
    const raw = wrapper.find(kind === 'request' ? '.tool-request .safe-original' : '.tool-result .safe-original');
    expect((raw.element as HTMLDetailsElement).open).toBe(false);
    (raw.element as HTMLDetailsElement).open = true;
    expect(raw.find('.json-token-key').exists()).toBe(true);
    expect(raw.find('code').element.textContent).toBe(row.entry.content);
    await raw.find('button.code-block__copy').trigger('click');
    expect(writeText).toHaveBeenLastCalledWith(row.entry.content);
    expect(raw.find('.code-block').classes()).toContain('code-block--wrap');
    await wrapper.setProps({ expanded: false });
    await wrapper.setProps({ expanded: true });
    expect((wrapper.find('.safe-original').element as HTMLDetailsElement).open).toBe(false);
  });
  it('keeps failure/uncertainty and known effects outside disclosures, while full error text stays accessible', async () => {
    const error = `Prior effects may or may not have happened. ${'detail '.repeat(100)}LAST`;
    const r = result('write', {}, { content: JSON.stringify({ success: false, error, data: { outcome_unknown: true, target: 'out', written: true, bytes: 4 } }) });
    const wrapper = await mounted({ entry: r, mate: call('write', { path: 'out', content: 'safe' }) }, false);
    expect(wrapper.find('.tool-chip-status').text()).toContain('Effects uncertain');
    expect(wrapper.find('.tool-chip-status').text()).toContain('Effects uncertain · Applied');
    expect(wrapper.find('.tool-chip-status').text()).toContain('Prior effects may or may not have happened');
    await wrapper.setProps({ expanded: true });
    expect(wrapper.text()).toContain('LAST');
    expect(wrapper.text()).toContain('written');
  });
  it('keeps a bounded closed command and full command/error through final characters in detail and both copies', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const command = `npm test -- ${'long_unbroken_argument_'.repeat(300)}\r\n\tprintf "<img src=x> $name 🚀" # FINAL-COMMAND  `;
    const error = `Process observation unavailable ${'reason '.repeat(300)}FINAL-ERROR`;
    const c = call('run_command', { command, cwd: 'src', timeout_ms: 1000 });
    const r = result('run_command', {}, { content: JSON.stringify({ success: false, error, data: { ...processData, outcome_unknown: true } }) });
    const wrapper = await mounted({ entry: c, mate: r }, false);
    expect(wrapper.get('.tool-chip-action').text()).toContain('Run command');
    expect(wrapper.get('.tool-chip-target').text().length).toBeLessThanOrEqual(48);
    expect(wrapper.get('.tool-chip-target').text()).toContain('npm test -- long_unbroken');
    expect(wrapper.get('.tool-chip-status').text()).toContain('Effects uncertain · Exited · exit 0 · Output head incomplete');
    expect(wrapper.text()).not.toContain('FINAL-COMMAND');
    expect(wrapper.find('.shell-text').exists()).toBe(false);
    await wrapper.setProps({ expanded: true });
    expect(wrapper.findAll('.shell-text')).toHaveLength(1);
    expect(wrapper.get('.tool-request .language-shell code').element.textContent).toBe(command);
    expect(wrapper.get('.shell-token-parameter').text()).toBe('$name');
    expect(wrapper.find('img, .safe-original .shell-text, .tool-result .shell-text').exists()).toBe(false);
    await wrapper.get('.tool-request .semantic-section .code-block__copy').trigger('click');
    expect(writeText).toHaveBeenLastCalledWith(command);
    expect(c.content).not.toContain(command);
    expect(wrapper.get('.tool-result').text()).toContain(error);
    expect(wrapper.findAll('[data-entry-id]').map(node => node.attributes('data-entry-id'))).toEqual([c.id, r.id]);
    for (const [half, entry] of [['request', c], ['result', r]] as const) {
      const raw = wrapper.get(`.tool-${half} .safe-original`);
      expect(raw.get('code').element.textContent).toBe(entry.content);
      expect(raw.find('.json-token-key').exists()).toBe(true);
      await raw.get('button.code-block__copy').trigger('click');
      expect(writeText).toHaveBeenLastCalledWith(entry.content);
    }
  });
  it('does not decorate a result-only process log or guidance as a command', async () => {
    const stdout = '{"command":"echo $x"}';
    const entry = result('run_command', {}, { content: JSON.stringify({ success: true, data: { ...processData, stdout }, guidance: 'echo $x' }) });
    const wrapper = await mounted({ entry, mate: null });
    expect(wrapper.find('.shell-text').exists()).toBe(false);
    expect(wrapper.findAll('.tool-result .language-text code').map(code => code.element.textContent)).toEqual(expect.arrayContaining([stdout, 'echo $x']));
  });
  it.each(['read', 'webfetch', 'grep'])('keeps full long %s selections in semantic fields and safe request copy', async tool => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const path = `work:///tmp/${'scope/'.repeat(300)}FINAL-PATH.md`;
    const query = `needle ${'query '.repeat(300)}FINAL-QUERY`;
    const url = `https://example.test/${'scope/'.repeat(300)}FINAL-URL.html?q=${query}`;
    const c = call(tool, { path, pattern: query, url });
    const wrapper = await mounted({ entry: c, mate: null }, false);
    expect(wrapper.get('.tool-chip-target').text().length).toBeLessThanOrEqual(48);
    await wrapper.setProps({ expanded: true });
    for (const selection of tool === 'read' ? [path] : tool === 'grep' ? [path, query] : [url]) {
      expect(wrapper.get('.tool-request .semantic-section').text()).toContain(selection);
    }
    await wrapper.get('.tool-request .safe-original button.code-block__copy').trigger('click');
    expect(writeText).toHaveBeenLastCalledWith(c.content);
  });
  it('uses received safe values in content, attributes, links and copies without current enrichment', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const c = call('write', { path: 'record:///brief.md?card=card-a', content: '[REDACTED]' });
    const before = c.content;
    const wrapper = await mounted({ entry: c, mate: null });
    await wrapper.find('.tool-request .safe-original button.code-block__copy').trigger('click');
    expect(wrapper.html()).not.toContain('CONFIDENTIALITY_CANARY');
    expect(writeText).toHaveBeenCalledWith(before);
    expect(c.content).toBe(before);
    expect(wrapper.text()).toContain('No result recorded');
  });
  it('keeps unexpected result projections non-green with secondary exact safe inspection', async () => {
    const r = result('read', {}, { content: '{"unexpected":true}' });
    const wrapper = await mounted({ entry: r, mate: null }, false);
    expect(wrapper.text()).toContain('Presentation unavailable');
    expect(wrapper.find('.tool-chip-status').attributes('data-tone')).toBe('error');
    await wrapper.setProps({ expanded: true });
    expect(wrapper.find('.tool-result .safe-original code').text()).toBe(r.content);
  });
});
