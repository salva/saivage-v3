import { describe, expect, it } from 'vitest';
import { buildToolDisplay, inlinePartsText } from '../utils/tool-friendly';
import { call, result, processData, collection, slice } from './tool-presenters/fixtures';
import { presentToolResult } from '../utils/tool-presenters';
describe('single row tool display', () => {
  const id = 'card-a';
  const summary = { card_id: id, section: 'summary', card: { id, title: 'Build index', status: 'stopped' } };
  it('uses only agreeing summary identities and keeps the full recorded title in detail', () => {
    const title = `Build\n${'😀'.repeat(60)} index`;
    const mate = result('get_card', { ...summary, card: { ...summary.card, title } });
    const view = buildToolDisplay({ entry: call('get_card', { id }), mate });
    expect(view.target).toEqual([{ kind: 'card', id, fallbackLabel: `Build ${'😀'.repeat(41)}…` }]);
    expect(inlinePartsText(view.status)).toBe('Summary · stopped');
    expect(view.resultSections.flatMap(s => s.fields ?? []).find(f => f.label === 'title')?.parts)
      .toEqual([{ kind: 'card', id, fallbackLabel: title }]);
    const orphan = buildToolDisplay({ entry: mate, mate: null });
    expect(orphan.target).toEqual(view.target);
    expect(inlinePartsText(orphan.status)).toBe('Summary · stopped · Requested context unavailable');
  });
  it.each([
    [{ ...summary, card_id: 'card-b' }, 'Presentation unavailable'],
    [{ ...summary, card: { ...summary.card, id: 'card-b' } }, 'Presentation unavailable'],
    [{ ...summary, card_id: 'card-b', card: { ...summary.card, id: 'card-b' } }, 'Presentation unavailable'],
    [{ ...summary, card: { ...summary.card, title: '   ' } }, 'Summary · stopped'],
    [{ ...summary, outcome_unknown: true }, 'Effects uncertain'],
    [{ card_id: id, section: 'workflow' }, 'Workflow'],
    [{ card_id: id, section: 'children', content: collection([summary.card]) }, '1 of 1 selected children'],
  ] as const)('does not borrow a title for %j', (data, outcome) => {
    const display = buildToolDisplay({ entry: call('get_card', { id, card_id: 'card-b' }), mate: result('get_card', data) });
    expect(display.target).toEqual([{ kind: 'card', id, fallbackLabel: id }]);
    expect(inlinePartsText(display.status)).toBe(outcome);
    expect(display.resultSections.flatMap(s => s.fields ?? []).find(f => f.label === 'title')?.parts[0]?.kind).not.toBe('card');
  });
  it('does not turn aliases, malformed identities or failed summaries into title links', () => {
    for (const args of [{ card_id: id }, { id: [id] }, { id: 'card-A' }, { id: 'agent:planner:project' }]) {
      const view = buildToolDisplay({ entry: call('get_card', args), mate: result('get_card', summary) });
      expect(view.target[0].kind).toBe('text');
      expect(view.statusTone).toBe('error');
    }
    const mate = result('get_card', {}, { content: JSON.stringify({ success: false, error: 'failed', data: summary }) });
    expect(inlinePartsText(buildToolDisplay({ entry: call('get_card', { id }), mate }).target)).toBe(id);
    const orphan = result('get_card', { ...summary, card_id: 'card-b' });
    expect(buildToolDisplay({ entry: orphan, mate: null }).target).toEqual([]);
  });
  it('reserves the final accepted record card link under one Unicode budget', () => {
    const card_id = `card-${'a'.repeat(90)}`;
    const view = buildToolDisplay({ entry: call('read_record_version', { card_id, record_name: `${'s'.repeat(60)}.md` }), mate: null });
    expect(view.target.at(-1)).toMatchObject({ kind: 'card', id: card_id });
    expect(Array.from(inlinePartsText(view.target))).toHaveLength(48);
  });
  it.each([
    ['read', { total_bytes: 320, content: slice('text') }, '320 source bytes · Partial content coverage'],
    ['read', { total_bytes: 320, size: 320, metadata_only: true, path: slice('file') }, 'Metadata only · 320 source bytes'],
    ['read_record_version', { card_id: id, version: 3, total_bytes: 12, content: slice('first') }, 'Version 3 · 12 source bytes · Partial content coverage'],
    ['diff_card_versions', { card_id: id, from_version: 1, to_version: 3, diff: { ...slice('last', 8), total_bytes: 12 } }, 'Versions 1 → 3 · Partial content coverage'],
    ['get_card_version', { ...summary, version: 2 }, 'Version 2 · Summary · stopped'],
    ['get_tree', { root_id: id, nodes: collection([{ id, depth_omitted: true }]) }, '1 of 1 selected nodes · Depth omitted'],
    ['grep', { matches: { ...collection([{}, {}], 9), next: { item_index: 2, item_byte_offset: 0 } }, content_truncated: true }, '2 of 9 selected matches · Partial coverage · Line content truncated'],
    ['glob', { matches: collection([]) }, '0 of 0 selected matches'],
    ['glob', { matches: { items: [] } }, 'Presentation unavailable'],
    ['read_runtime_events', { total_lines: 20, events: collection([{}, {}]), parse_errors: 1 }, '2 of 2 selected events · Partial tail coverage · Parse errors recorded'],
    ['read_runtime_errors', { total_lines: 9, errors: { ...collection([{}], 9), position: { item_index: 8, item_byte_offset: 0 } } }, '1 of 9 selected errors · Partial coverage'],
    ['read_control_actions', { total_lines: 3, returned: 1, actions: [{}] }, '1 action returned · Partial tail coverage'],
    ['webfetch', { status: 200, binary: true, fetch_truncated: true }, 'HTTP 200 · Binary content omitted · Fetch truncated'],
    ['websearch', { results: [] }, '0 search results recorded'],
    ['mcp_servers', { servers: [] }, '0 servers recorded'],
    ['skill', { skill_name: 'example', skill_content: 'body' }, 'Instructions returned'],
    ['show_config', { config: {} }, 'Configuration returned'],
  ] as const)('composes %s facts once: %s', (tool, data, expected) => {
    const view = presentToolResult(result(tool, data).content, { tool });
    expect(view.outcome).toBe(expected);
    expect(view.headline).toEqual([]);
  });
  it.each(['read', 'skill', 'show_config', 'webfetch', 'get_card', 'grep', 'read_runtime_errors'])('keeps bare %s failure free of default observations', tool => {
    const error = '😀'.repeat(60);
    const view = presentToolResult(JSON.stringify({ success: false, error }), { tool });
    expect(view.outcome).toBe('Failed');
    expect(inlinePartsText(view.headline)).toBe(`${'😀'.repeat(55)}…`);
  });
  it.each(['view_image', 'emit_result', 'checkpoint_source', 'read', 'show_config', 'skill', 'webfetch'])('does not infer %s success from an uncertain envelope', tool => {
    expect(presentToolResult(result(tool, { outcome_unknown: true }).content, { tool }).outcome).toBe('Effects uncertain');
  });
  it.each(['start_project', 'stop_project', 'pause_runtime', 'resume_runtime', 'restart_server', 'navigate_back'])('omits synthetic %s targets', tool => {
    expect(buildToolDisplay({ entry: call(tool), mate: null }).target).toEqual([]);
    expect(inlinePartsText(buildToolDisplay({ entry: call('read'), mate: null }).target)).toBe('No target supplied');
  });
  it('presents guidance as plain returned text even on failure or unavailable named data', () => {
    const guidance = '<button>Open</button> [note](project:///file) · 😀';
    const section = { title: 'Returned guidance', content: guidance, language: 'text' };
    const success = presentToolResult(JSON.stringify({ success: true, guidance }));
    expect(success.sections).toEqual([section]);
    expect(success.outcome).toBe('Tool returned success');
    const failed = presentToolResult(JSON.stringify({ success: false, error: 'failed', guidance }));
    expect(failed.sections).toEqual([{ title: 'Error', content: 'failed' }, section]);
    expect(failed.status).toBe('error');
    const unavailable = presentToolResult(JSON.stringify({ success: true, guidance }), { tool: 'read' });
    expect(unavailable.outcome).toBe('Presentation unavailable');
    expect(unavailable.sections).toEqual([section]);
    expect(unavailable.target).toBeUndefined();
  });
  it('combines the observed outcome with its request, without stdout in the default', () => {
    const c = call('run_command', { command: 'npm test' });
    const r = result('run_command', { ...processData, exit_code: 1 });
    const requested = buildToolDisplay({ entry: c, mate: r });
    expect(requested.action).toBe('Run command');
    expect(requested.statusTone).toBe('error');
    expect(inlinePartsText(requested.status)).toContain('Process failed · exit 1');
    expect(inlinePartsText(requested.status)).not.toContain('stdout');
    expect(requested.requestSections!.length).toBeGreaterThan(0);
    expect(requested.resultSections!.length).toBeGreaterThan(0);
    const recorded = buildToolDisplay({ entry: r, mate: c });
    expect(recorded.action).toBe('Result · Run command');
    expect(inlinePartsText(recorded.status)).toContain('Process failed · exit 1');
    expect(recorded.statusTone).toBe('error');
    expect(inlinePartsText(recorded.target)).toContain('npm test');
  });
  it('renders unmatched calls and retained results honestly', () => {
    expect(inlinePartsText(buildToolDisplay({ entry: call('read'), mate: null }).status)).toBe('No result recorded');
    const recorded = buildToolDisplay({ entry: result('read', { metadata_only: true }), mate: null });
    expect(recorded.target).toEqual([]);
    expect(inlinePartsText(recorded.status).match(/Requested context unavailable/g)).toHaveLength(1);
    expect(inlinePartsText(recorded.status)).toContain('Metadata only');
  });
  it('keeps exact unknown tool names and opaque safe values', () => {
    const display = buildToolDisplay({ entry: call('custom_probe', { exact: 'received' }), mate: null });
    expect(display.toolName).toBe('custom_probe');
    expect(display.requestSections[0].content).toContain('received');
  });
  it('bounds the combined command target, not its detail, and leaves a short command exact', () => {
    const command = `npm test -- ${'long_unbroken_argument_'.repeat(200)}FINAL-COMMAND`;
    const c = call('run_command', { command });
    const display = buildToolDisplay({ entry: c, mate: result('run_command', processData) });
    const target = inlinePartsText(display.target);
    expect(target.length).toBeLessThanOrEqual(48);
    expect(target).toContain('npm test -- long_unbroken_argument_');
    expect(target.endsWith('…')).toBe(true);
    expect(display.requestSections.find(section => section.title === 'command')?.content).toBe(command);
    expect(inlinePartsText(display.status)).toBe('Exited · exit 0 · Output head incomplete');
    expect(inlinePartsText(buildToolDisplay({ entry: call('run_command', { command: 'npm test' }), mate: null }).target)).toBe('npm test');
    expect(JSON.parse(c.content).tool_calls[0].function.arguments).toContain('FINAL-COMMAND');
  });
  it('keeps distinct long path filenames and exact single-target link authority', () => {
    const targets = ['first-observation.png', 'second-observation.png'].map(filename => {
      const path = `work:///tmp/${'shared-parent/'.repeat(50)}${filename}`;
      const display = buildToolDisplay({ entry: call('read', { path }), mate: null });
      const target = inlinePartsText(display.target);
      expect(target.length).toBeLessThanOrEqual(48);
      expect(target).toContain('work:///tmp/');
      expect(target).toContain(filename);
      expect(display.target[0]).toMatchObject({ kind: 'file', path: `.saivage/work/tmp/${'shared-parent/'.repeat(50)}${filename}` });
      expect(JSON.stringify(display.requestSections)).toContain(path);
      return target;
    });
    expect(targets[0]).not.toBe(targets[1]);
  });
  it.each(['glob', 'grep'])('shares one budget between the %s query and scope with a visible separator', tool => {
    const pattern = `meaningful-query-${'x'.repeat(1000)}`;
    const path = `work:///tmp/${'parent/'.repeat(100)}scope.ts`;
    const display = buildToolDisplay({ entry: call(tool, { pattern, path, directory: path }), mate: null });
    const target = inlinePartsText(display.target);
    expect(target.length).toBeLessThanOrEqual(48);
    expect(target).toContain('meaningful-query-');
    expect(target).toContain(' · ');
    expect(target).toContain('scope.ts');
    expect(JSON.stringify(display.requestSections)).toContain(pattern);
    expect(JSON.stringify(display.requestSections)).toContain(path);
    expect(display.target.at(-1)).toMatchObject({ kind: 'file' });
  });
  it('keeps URL host and identifying tail, and moves the complete query into direct detail', () => {
    const url = `https://example.test/${'shared/'.repeat(100)}reference.html?query=${'q'.repeat(1000)}FINAL-QUERY`;
    const display = buildToolDisplay({ entry: call('webfetch', { url }), mate: null });
    const target = inlinePartsText(display.target);
    expect(target.length).toBeLessThanOrEqual(48);
    expect(target).toContain('example.test');
    expect(target).toContain('reference.html');
    expect(target).not.toContain('query=');
    expect(target.endsWith('…')).toBe(true);
    expect(JSON.stringify(display.requestSections)).toContain(url);
  });
  it('summarizes deletion lists as count plus a representative, preserving every supplied ID', () => {
    const ids = ['card-a', ...Array.from({ length: 80 }, (_, i) => `card-${'a'.repeat(i + 2)}`)];
    const display = buildToolDisplay({ entry: call('delete_card', { ids }), mate: null });
    expect(inlinePartsText(display.target)).toBe(`${ids.length} roots · card-a`);
    expect(display.target[0].kind).toBe('text');
    for (const id of ids) expect(JSON.stringify(display.requestSections)).toContain(id);
  });
  it.each([
    ['emit_result', { outcome: 'done', summary: 'full-summary-'.repeat(100) }, 'done'],
    ['navigate_workspace', { target: { kind: 'transcript', id: 'agent:executor:card-a' } }, 'transcript · agent:executor:card-a'],
    ['navigate_workspace', { target: { kind: 'card', id: 'card-a', refinement: 'records' } }, 'card · card-a · records'],
    ['navigate_workspace', { target: { kind: 'process_list', refinement: 'running' } }, 'process_list · running'],
    ['reconfigure', { action: 'set_server_setting', key: 'port', value: 8080 }, 'set_server_setting · port'],
  ] as const)('uses structured %s selections, not summary prose or serialized JSON', (tool, args, target) => {
    const display = buildToolDisplay({ entry: call(tool, args), mate: null });
    expect(inlinePartsText(display.target)).toBe(target);
    expect(display.requestSections).not.toHaveLength(0);
  });
  it('bounds custom action/opaque target without changing exact name or JSON detail', () => {
    const name = `custom_${'n'.repeat(200)}`;
    const args = { opaque: 'o'.repeat(2000) };
    const display = buildToolDisplay({ entry: call(name, args), mate: null });
    expect(display.action.length).toBeLessThanOrEqual(48);
    expect(inlinePartsText(display.target).length).toBeLessThanOrEqual(48);
    expect(display.toolName).toBe(name);
    expect(display.requestSections[0]).toMatchObject({ content: JSON.stringify(args, null, 2), language: 'json' });
  });
  it.each([
    ['write', { state: 'closed', surface: 'analyst', propagation: { partial: true, ok: false, error: 'p'.repeat(1000) } }, ['Failed', 'Record accepted', 'Partial propagation']],
    ['edit', { code: 'record_open_conflict', reason: 'r'.repeat(1000), restart_required: true }, ['Failed', 'Refused', 'Restart required']],
    ['write', { written: true, outcome_unknown: true }, ['Effects uncertain', 'Applied']],
    ['restart_server', { restart: 'confirmation_required', confirmationMessage: 'c'.repeat(1000) }, ['Failed', 'Confirmation required']],
    ['stop_project', { status: 'stopped', contained: false }, ['Failed', 'Stopped', 'Not contained']],
    ['start_project', { started: true, stopped: true, status: 'stopped' }, ['Failed', 'Project started', 'Subsequently stopped']],
    ['queue_notification', { queued: true, interruption: { status: 'pending_tool_settlement', reason: 'r'.repeat(1000) } }, ['Failed', 'Queued', 'Delivery not reported', 'pending_tool_settlement']],
    ['grep', { content_truncated: true, matches: { items: [{ content_hex: '7b' }], next: { item_index: 1 } } }, ['Failed', 'Line content truncated', 'Partial coverage', 'Partial JSON items']],
    ['webfetch', { head_complete: false, fetch_truncated: true }, ['Failed', 'Text head incomplete', 'Fetch truncated']],
  ] as const)('keeps parsed %s qualifications outside one bounded error excerpt', (tool, data, qualifications) => {
    const error = `Faithful envelope reason ${'very long prose '.repeat(200)}FINAL-ERROR`;
    const raw = JSON.stringify({ success: false, error, data: { ...data, ...(tool === 'edit' ? { code: 'LONG-CODE-'.repeat(100) } : {}), reason: 'LONG-REASON-'.repeat(100) } });
    const r = result(tool, {}, { content: raw });
    const display = buildToolDisplay({ entry: call(tool, { path: 'selected.txt' }), mate: r });
    const view = presentToolResult(raw, { tool });
    const status = inlinePartsText(display.status);
    for (const qualification of qualifications) expect(view.outcome).toContain(qualification);
    expect(status.startsWith(view.outcome)).toBe(true);
    expect(inlinePartsText(view.headline).length).toBeLessThanOrEqual(56);
    expect(status.slice(view.outcome.length + 3).length).toBeLessThanOrEqual(56);
    expect(status).toContain('Faithful envelope reason');
    expect(display.resultSections.find(section => section.title === ('outcome_unknown' in data && data.outcome_unknown ? 'Uncertainty' : 'Error'))?.content).toBe(error);
    expect(JSON.stringify(display.resultSections)).toContain('LONG-REASON-');
    expect(r.content).toBe(raw);
  });
  it.each([
    ['read', { path: 'work:///tmp/review.txt' }, 'work:///tmp/review.txt', 'file'],
    ['write', { path: 'record:///brief.md?card=card-a', content: 'supplied' }, 'record:///brief.md?card=card-a', 'file'],
    ['edit_card', { card_id: 'card-a' }, 'card-a', 'card'],
  ] as const)('keeps linked %s targets as the only resource action', (tool, args, target, kind) => {
    const display = buildToolDisplay({ entry: call(tool, args), mate: null });
    expect(inlinePartsText(display.target)).toBe(target);
    expect(display.target).toMatchObject([{ kind }]);
  });
  it.each([
    ['write', { path: 'unique-file-Z.txt', content: 'full supplied content' }, { target: 'unique-file-Z.txt', written: true, bytes: 21 }, 'unique-file-Z.txt'],
    ['edit', { path: 'unique-edit-Z.ts', old_string: 'old', new_string: 'new' }, { path: 'unique-edit-Z.ts', edited: true, replacements: 2 }, 'unique-edit-Z.ts'],
    ['write', { path: 'record:///status.md?card=card-a', content: 'full record' }, { card_id: 'card-a', name: 'status.md', current_url: 'record:///status.md?card=card-a', accepted_version_url: 'record:///status.md?card=card-a&v=4', state: 'open', surface: 'card_agent', revision: 7, head_id: '33333333-3333-4333-8333-333333333333', written: true, bytes: 11 }, 'status.md'],
    ['webfetch', { url: 'https://example.test/unique-fetch-Z' }, { redacted_url: 'https://example.test/unique-fetch-Z', metadata_only: true, status: 200, headers: {} }, 'unique-fetch-Z'],
    ['reconfigure', { action: 'set_server_setting', key: 'port', value: 8080 }, { action: 'set_server_setting', key: 'port', value: 8080, applied: true, requires_restart: true }, 'set_server_setting'],
  ] as const)('does not repeat %s targets in the outcome while preserving complete semantic evidence', (tool, args, data, target) => {
    const display = buildToolDisplay({ entry: call(tool, args), mate: result(tool, data) });
    expect(inlinePartsText(display.target)).toContain(target);
    expect(inlinePartsText(display.status)).not.toContain(target);
    expect(JSON.stringify(display.requestSections)).toContain(target);
    expect(JSON.stringify(display.resultSections)).toContain(target);
  });
  it.each([
    ['read', { path: 'file.md', position: 5 }, { total_bytes: 100, content: { content: 'FULL-SLICE-Z', utf8_bytes: 12, offset_bytes: 5, next_offset_bytes: 17 } }, ['position', 'FULL-SLICE-Z', 'next offset bytes']],
    ['grep', { path: 'src', pattern: 'needle', include: '*.ts' }, { matches: { items: [{ path: 'src/a.ts', line: 3, preview: 'FULL-MATCH-Z' }], total: 1, returned: 1, next: null }, content_truncated: true }, ['include', 'FULL-MATCH-Z', 'Line content truncated']],
    ['apply_patch', { patch: 'FULL-PATCH-Z' }, { applied: true, changed_files: ['src/a.ts', 'src/b.ts'] }, ['FULL-PATCH-Z', 'src/a.ts', 'src/b.ts']],
    ['create_card', { title: 'Requested card', type: 'task', parent: 'project', bootstrap_content: 'FULL-BOOTSTRAP-Z' }, { card: { id: 'card-a', title: 'Recorded card', status: 'BACKLOG' } }, ['FULL-BOOTSTRAP-Z', 'Recorded card', 'BACKLOG']],
    ['queue_notification', { card_id: 'card-a', body: 'FULL-NOTICE-Z', urgency: 'urgent' }, { queued: true, card_id: 'card-a', body: 'FULL-NOTICE-Z', interruption: { status: 'suppressed', reason: 'owner unavailable' } }, ['FULL-NOTICE-Z', 'owner unavailable', 'suppressed']],
    ['get_card_version', { card_id: 'card-a', version: 4, section: 'brief' }, { card_id: 'card-a', version: 4, content: { content: 'FULL-HISTORY-Z', utf8_bytes: 14, offset_bytes: 0, next_offset_bytes: 14 } }, ['Immutable history version', 'FULL-HISTORY-Z']],
    ['skill', { name: 'review' }, { skill_name: 'review', skill_content: 'FULL-INSTRUCTIONS-Z' }, ['FULL-INSTRUCTIONS-Z']],
    ['mcp_tool_call', { serverName: 'server', toolName: 'probe', args: { safe: 'FULL-ARGS-Z' } }, { result: { structuredContent: { opaque: 'FULL-OPAQUE-Z' } } }, ['FULL-ARGS-Z', 'FULL-OPAQUE-Z', 'Effects opaque']],
  ] as const)('provides useful %s selection/content/effect detail without requiring RAW', (tool, args, data, facts) => {
    const display = buildToolDisplay({ entry: call(tool, args), mate: result(tool, data) });
    const detail = JSON.stringify([...display.requestSections, ...display.resultSections]) + inlinePartsText(display.status);
    for (const fact of facts) expect(detail).toContain(fact);
    expect(display.requestSections.length).toBeGreaterThan(0);
    expect(display.resultSections.length).toBeGreaterThan(0);
  });
  it.each([
    ['queue_notification', { card_id: 'card-a', body: 'full notice' }, { queued: true, card_id: 'card-a', body: 'full notice' }, 'Delivery not reported'],
    ['write', { path: 'record:///brief.md?card=card-a', content: 'full content' }, { name: 'brief.md', state: 'open', surface: 'card_agent' }, 'Draft updated'],
    ['write', { path: 'record:///brief.md?card=card-a', content: 'full content' }, { name: 'brief.md', state: 'closed', surface: 'analyst', propagation: { ok: false, partial: true, error: 'ancestor refused' } }, 'Partial propagation'],
    ['restart_server', {}, { restart: 'confirmation_required', confirmationMessage: 'RESTART SERVER' }, 'Confirmation required'],
    ['start_project', {}, { started: false, stopped: false, status: 'running' }, 'Observed running'],
    ['read', { path: 'large.bin' }, { metadata_only: true }, 'Metadata only'],
    ['edit', { path: 'code.ts', old_string: 'old', new_string: 'new' }, { edited: true, replacements: 2 }, 'Applied'],
    ['reconfigure', { action: 'set' }, { applied: false, requires_restart: true }, 'Requires restart'],
  ] as const)('keeps %s domain meaning and both independent details', (tool, args, data, meaning) => {
    const display = buildToolDisplay({ entry: call(tool, args), mate: result(tool, data) });
    expect(inlinePartsText(display.status)).toContain(meaning);
    expect(display.requestSections.length).toBeGreaterThan(0);
    expect(display.resultSections.length).toBeGreaterThan(0);
    expect(inlinePartsText(display.status)).not.toMatch(/Passed|Delivered|started: false/);
  });
});
