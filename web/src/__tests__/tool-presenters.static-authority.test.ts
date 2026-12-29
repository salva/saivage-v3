import { describe, expect, it } from 'vitest';
import { presentToolCall, presentToolResult } from '../utils/tool-presenters';
import { TOOL_PRESENTERS } from '../utils/tool-presenters/presenters';
import { callEnvelope } from './tool-presenters/_helpers';
import { collection, slice } from './tool-presenters/fixtures';

const present = (tool: string, data: unknown, success = true) => presentToolResult(JSON.stringify(success ? { success, data } : { success, error: 'Recorded refusal', data }), { tool });
const details = (view: ReturnType<typeof present>) => JSON.stringify(view.sections);
const compact = { id: 'card-a', type: 'code', parent: 'project', status: 'stopped', title: 'Recorded title' };
const draft = { card_id: 'card-a', name: 'brief.md', state: 'open', surface: 'card_agent', revision: 7, head_id: '11111111-1111-4111-8111-111111111111', current_url: 'record:///brief.md?card=card-a', accepted_version_url: 'record:///brief.md?card=card-a&v=4', bytes: 10, written: true };

describe('current family semantic authority', () => {
  it('distinguishes a selected child segment from denied, uncertain and incomplete receipts', () => {
    const tool = 'restart_child_conversation';
    const args = { card_id: 'card-a', agent_name: 'design-reviewer' };
    const receipt = { ...args, session_id: 'agent:design-reviewer:card-a', previous_segment_version: 2, segment_version: 3,
      previous_segment_id: '22222222-2222-4222-8222-222222222222', segment_id: '33333333-3333-4333-8333-333333333333' };
    expect(JSON.stringify(presentToolCall(callEnvelope(tool, args)).headline)).toContain(args.agent_name);
    const selected = present(tool, receipt);
    expect(selected.outcome).toBe('Selected segment 3 · No launch');
    for (const value of Object.values(receipt)) expect(details(selected)).toContain(String(value));
    expect(present(tool, args).outcome).toBe('Presentation unavailable');
    for (const invalid of [
      { previous_segment_id: '' }, { segment_id: '' }, { segment_id: receipt.previous_segment_id },
      { segment_id: '33333333-3333-1333-8333-333333333333' },
      { previous_segment_version: 0, segment_version: 1 }, { previous_segment_version: 1 },
      { previous_segment_version: 1.5, segment_version: 2.5 },
      { previous_segment_version: Number.MAX_SAFE_INTEGER, segment_version: Number.MAX_SAFE_INTEGER + 1 },
      { session_id: 'agent:manager:card-a' }, { session_id: 'agent:design-reviewer:card-b' },
      { card_id: 'project', session_id: 'agent:design-reviewer:project' },
      { card_id: 'global', session_id: 'agent:design-reviewer:global' },
      { agent_name: 'Invalid', session_id: 'agent:Invalid:card-a' }, { unexpected: true },
    ]) {
      expect(present(tool, { ...receipt, ...invalid })).toMatchObject({
        status: 'error', outcome: 'Presentation unavailable', sections: [],
      });
    }
    expect(present(tool, undefined, false).outcome).toBe('Failed');
    expect(present(tool, { outcome_unknown: true }, false).outcome).toBe('Effects uncertain');
    const context = present('read_agent_session', { section: 'context', context: { total: 1, returned: 1, next: null,
      position: { item_index: 0, item_byte_offset: 0 }, items: [{ kind: 'restarted', source_version: 2, protected_prompts: [], required_model_facts: {} }] } });
    expect(details(context)).toContain('Conversation restarted');
    expect(details(context)).not.toContain('summary');
  });
  it.each([
    ['navigate_workspace', { intent: 'navigate_workspace' }],
    ['navigate_workspace', { intent: 'navigate_workspace', target: { kind: 'card', id: 'card-a', extra: true } }],
    ['navigate_back', { intent: 'navigate_back', extra: true }],
    ['navigate_workspace', { intent: 'navigate_back' }],
    ['navigate_back', { intent: 'navigate_workspace', target: { kind: 'card', id: 'card-a' } }],
  ] as const)('withholds publication for malformed or mismatched %s success: %j', (tool, data) => {
    const guidance = 'Recorded navigation guidance';
    const view = presentToolResult(JSON.stringify({ success: true, data, guidance }), { tool });
    expect(view.status).toBe('error');
    expect(view.outcome).toBe('Presentation unavailable');
    expect(view.sections).toEqual([{ title: 'Returned guidance', content: guidance, language: 'text' }]);
  });
  it('keeps shared navigation uncertainty and refusal detail without publication', () => {
    const uncertain = present('navigate_back', { intent: 'navigate_back', outcome_unknown: true });
    expect(uncertain.status).toBe('error');
    expect(uncertain.outcome).toBe('Effects uncertain · Presentation unavailable');
    expect(uncertain.sections).toEqual([]);
    const refused = present('navigate_workspace', { code: 'invalid_arguments', reason: 'Missing target' }, false);
    expect(refused.status).toBe('error');
    expect(refused.outcome).toBe('Failed');
    expect(refused.sections.map(section => section.title)).toEqual(['Error', 'Recorded refusal / error context']);
    expect(refused.sections[1]!.fields).toMatchObject([
      { label: 'code', parts: [{ text: 'invalid_arguments' }] },
      { label: 'reason', parts: [{ text: 'Missing target' }] },
    ]);
  });
  it('omits removed card fields from curated inspection while preserving opaque historical raw disclosure', () => {
    const args = { title: 'Recorded old card', type: 'code', priority: 42, urgency: 'high', depends_on: ['card-obsolete'] };
    const call = presentToolCall(callEnvelope('create_card', args));
    const edit = presentToolCall(callEnvelope('edit_card', { card_id: 'card-a', title: args.title, depends_on: args.depends_on }));
    const result = present('create_card', { card: { ...compact, ...args } });
    for (const view of [call, edit, result]) {
      const labels = view.sections.flatMap(section => section.fields?.map(field => field.label) ?? []);
      expect(labels).not.toContain('priority'); expect(labels).not.toContain('urgency');
      expect(JSON.stringify(view.sections)).not.toMatch(/depends[ _]on|card-obsolete/);
    }
  });
  it.each([
    ['read', undefined, 'Failed'],
    ['read', { code: 'file_not_found', path: 'missing.txt' }, 'Failed'],
    ['edit', { outcome_unknown: true }, 'Effects uncertain'],
  ] as const)('omits a routine %s fallback when failure supplies no known observation/effect', (tool, data, outcome) => {
    const error = `Recorded error ${'full detail '.repeat(100)}FINAL-ERROR`;
    const envelope = { success: false, error, data };
    const own = TOOL_PRESENTERS[tool].result({ name: tool, envelope, data, dataRecord: data ?? null });
    expect(own.outcome).toBeUndefined();
    const view = presentToolResult(JSON.stringify(envelope), { tool });
    expect(view.outcome).toBe(outcome);
    expect(view.sections.find(section => section.title === (outcome === 'Effects uncertain' ? 'Uncertainty' : 'Error'))?.content).toBe(error);
    if (data && 'path' in data) expect(details(view)).toContain(data.path);
  });
  it.each([
    ['read', { metadata_only: true, too_large: true }, 'Failed · Metadata only · Content omitted — too large'],
    ['read', { path: { content: 'selected-path', utf8_bytes: 13, offset_bytes: 2, next_offset_bytes: 15, total_bytes: 20 } }, 'Failed · Partial content coverage'],
    ['edit', { edited: true, outcome_unknown: true }, 'Effects uncertain · Applied'],
    ['edit', { edited: false }, 'Failed · Not applied'],
    ['write', { state: 'closed', surface: 'analyst', propagation: { ok: false, partial: true, error: 'full propagation error' } }, 'Failed · Record accepted · Partial propagation'],
    ['write', { state: 'closed', surface: 'card_acceptance', propagation: { ok: false, partial: true, error: 'full propagation error' } }, 'Failed · Record accepted · Partial propagation'],
  ] as const)('retains distinct parsed %s facts despite failed settlement', (tool, data, outcome) => {
    const view = present(tool, data, false);
    expect(view.outcome).toBe(outcome);
    expect(view.status).toBe('error');
    if ('propagation' in data) expect(details(view)).toContain('full propagation error');
    if ('path' in data) expect(details(view)).toContain('selected-path');
  });
  it('exposes current Analyst CardView lifecycle, operator errors and partial propagation without adding Planner facts', () => {
    const analyst = present('reopen_card', {
      card: { id: 'card-a', type: 'code', title: 'Recorded Analyst title', version_seq: 7, lifecycle: { status: 'changed', result: null, error: 'Recorded card failure', completed_at: null } },
      status: 'changed', parent: 'project', logical_path: '1',
      operator_summary: { blocked: false, hasError: true, error: 'Recorded card failure', completedAt: null, stale: true },
      propagation: { ok: false, partial: true, error: 'Known propagation failure' },
    });
    expect(analyst.outcome).toBe('changed · Card error recorded · Partial propagation');
    expect(JSON.stringify(analyst.headline)).toContain('Recorded card failure');
    expect(details(analyst)).toContain('Known propagation failure');
    const summary = analyst.sections.find((s) => s.title === 'Recorded Analyst operator summary')!;
    expect(summary.fields?.map((f) => f.label)).toEqual(['blocked', 'hasError', 'error', 'completedAt', 'stale']);
    expect(analyst.sections.find((s) => s.title === 'Recorded card lifecycle')?.fields?.map((f) => f.label)).toEqual(['status', 'result', 'error', 'completed at']);
    const planner = present('create_card', { card: compact });
    expect(planner.sections.find((s) => s.title === 'Recorded Analyst operator summary')?.fields).toEqual([]);
    expect(details(planner)).not.toContain('version seq');
    expect(details(planner)).not.toContain('hasError');
  });
  it('keeps structured refusal qualifiers visible and selected error context accessible for every family', () => {
    const denied = present('create_card', { action: 'card.create', reason: 'wrong_state' }, false);
    expect(details(denied)).toContain('wrong_state');
    const context = denied.sections.find((s) => s.title === 'Recorded refusal / error context')!;
    expect(context.fields?.map((f) => f.label)).toEqual(['reason', 'action']);
    const missing = present('get_card_version', { code: 'card_version_not_found', card_id: 'card-a', version: 9 }, false);
    expect(details(missing)).toContain('card_version_not_found');
    expect(details(missing)).toContain('card-a');
    expect(missing.sections.find((s) => s.title === 'Recorded refusal / error context')?.fields?.map((f) => f.label)).toEqual(['code', 'card id', 'version']);
    const unavailable = present('edit', { code: 'current_state_unavailable', resource: 'authored_record', owner_id: 'card-a:brief.md', operation: 'edit', restart_required: true }, false);
    expect(details(unavailable)).toContain('card-a:brief.md');
    expect(details(unavailable)).toContain('authored_record');
  });
  it('owns every actual tool through one full-envelope presenter', () => {
    const names = ['activate_card','apply_patch','cancel_card','create_card','delete_card','diff_card_versions','edit','edit_card','emit_result','get_card','get_card_version','get_status','get_tree','glob','grep','kill_process','list_agent_sessions','list_card_versions','list_cards','list_processes_tool','mcp_tool_call','navigate_back','navigate_workspace','pause_runtime','queue_notification','read','read_agent_session','read_control_actions','read_record_version','read_runtime_errors','read_runtime_events','reconfigure','reopen_card','restart_child_conversation','restart_server','resume_runtime','run_command','show_config','skill','start_project','stop_project','wait_process','webfetch','websearch','write'];
    names.push('view_image', 'mcp_server_control', 'mcp_tools', 'mcp_server_register', 'mcp_server_replace', 'mcp_server_unregister', 'mcp_server_set_scope', 'mcp_servers', 'mcp_catalog_refresh');
    names.push('list_observed_collections', 'query_observed_collections');
    names.push('checkpoint_source', 'resolve_workspace_url');
    names.push('code_quality_javascript_eslint', 'code_quality_typescript_eslint', 'code_quality_python_ruff');
    expect(Object.keys(TOOL_PRESENTERS).sort()).toEqual(names.sort());
    for (const tool of names) {
      expect(TOOL_PRESENTERS[tool].result).toBeTypeOf('function');
      expect(presentToolCall(callEnvelope(tool, {})).sections.length).toBeGreaterThan(0);
    }
  });
  it('displays retained reorder evidence as an opaque tool, not a supported card mutation', () => {
    const name = 'reorder_child';
    const args = { parentId: 'project', orderedChildIds: ['card-b', 'card-a'] };
    const data = { parent_id: 'project', changed: 2 };
    const call = presentToolCall(callEnvelope(name, args));
    const result = present(name, data);
    expect(call).toMatchObject({ name, sections: [{ title: 'Safe arguments (opaque tool)' }] });
    expect(JSON.parse(call.sections[0]!.content!)).toEqual(args);
    expect(result).toMatchObject({ name, outcome: 'Tool returned success', sections: [{ title: 'Safe result (opaque tool)' }] });
    expect(JSON.parse(result.sections[0]!.content!)).toEqual(data);
  });
  it('keeps projected workspace locators separate from inert recorded native paths', () => {
    const tool = 'resolve_workspace_url';
    const url = 'work:///demo%20folder/a%3F%23%24.txt';
    const directory = '/synthetic/demo  folder';
    const path = `${directory}/a?#$.txt`;
    const section = (title: string, entries: [string, string][]) => ({
      title, fields: entries.map(([label, text]) => ({ label, parts: [{ kind: 'text', text }] })),
    });
    const call = presentToolCall(callEnvelope(tool, { url }));
    expect(call.sections).toEqual([section('Requested workspace URL', [['URL', url]])]);
    expect(call.headline).toEqual([{ kind: 'text', text: url }]);
    const omitted = presentToolCall(callEnvelope(tool, {}));
    expect(omitted.sections).toEqual([section('Requested workspace URL', [['URL', 'URL omitted']])]);

    const file = { kind: 'file', path, directory };
    const fileResult = present(tool, file);
    expect(fileResult.outcome).toBe('Resolution recorded');
    expect(fileResult.target).toBeUndefined();
    expect(fileResult.sections).toEqual([section('Recorded workspace resolution', [['Kind', 'file'], ['Path', path], ['Parent directory', directory]])]);
    const directoryResult = present(tool, { kind: 'directory', path: directory });
    expect(directoryResult.outcome).toBe('Resolution recorded');
    expect(directoryResult.sections).toEqual([section('Recorded workspace resolution', [['Kind', 'directory'], ['Path', directory]])]);

    const failed = present(tool, file, false);
    expect(failed.status).toBe('error');
    expect(failed.outcome).toBe('Failed');
    expect(failed.sections).toEqual([{ title: 'Error', content: 'Recorded refusal' }]);
    for (const data of [{ kind: 'file', path }, { kind: 'directory', path, directory }]) {
      expect(present(tool, data)).toMatchObject({ status: 'error', outcome: 'Presentation unavailable', sections: [] });
    }
  });
  it('presents recorded refresh facts without inventing successful refresh or live readiness', () => {
    const facts = { serverName: 'one', bindingId: '11111111-1111-4111-8111-111111111111', catalogId: '22222222-2222-4222-8222-222222222222', toolCount: 0 };
    const call = presentToolCall(callEnvelope('mcp_catalog_refresh', facts));
    expect(call.name).toBe('mcp_catalog_refresh');
    expect(call.sections[0].fields).toEqual([
      { label: 'serverName', parts: [{ kind: 'text', text: facts.serverName, language: 'text' }] },
      { label: 'bindingId', parts: [{ kind: 'text', text: facts.bindingId, language: 'text' }] },
    ]);
    const result = present('mcp_catalog_refresh', facts);
    expect(result.outcome).toBe('Refresh recorded');
    expect(result.sections[0].fields?.map(field => [field.label, field.parts])).toEqual(
      Object.entries(facts).map(([label, value]) => [label, [{ kind: 'text', text: String(value), language: typeof value === 'string' ? 'text' : 'json' }]]),
    );
    for (const data of [undefined, {}, { ...facts, catalogId: undefined }, { ...facts, toolCount: '0' }, { ...facts, toolCount: -1 }]) {
      expect(present('mcp_catalog_refresh', data).outcome).not.toContain('Refresh recorded');
    }
    const error = 'Complete refresh error '.repeat(100);
    for (const data of [undefined, facts, { ...facts, outcome_unknown: true }]) {
      const failed = presentToolResult(JSON.stringify({ success: false, error, data }), { tool: 'mcp_catalog_refresh' });
      expect(failed.outcome).toBe(data && 'outcome_unknown' in data ? 'Effects uncertain' : 'Failed');
      expect(failed.status).toBe('error');
      expect(failed.sections.find(section => section.title === (data && 'outcome_unknown' in data ? 'Uncertainty' : 'Error'))?.content).toBe(error);
      expect(failed.outcome).not.toMatch(/Refresh recorded|ready|running/i);
      if (data) expect(details(failed)).toContain(facts.catalogId);
    }
    for (const catalogId of [undefined, facts.catalogId]) {
      const recorded = { serverName: facts.serverName, bindingId: facts.bindingId, ...(catalogId ? { catalogId } : {}) };
      const discovery = present('mcp_tools', { ...recorded, tools: [] });
      const invocation = presentToolCall(callEnvelope('mcp_tool_call', { ...recorded, toolName: 'ping' }));
      for (const view of [discovery, invocation]) {
        const fields = view.sections[0].fields!;
        expect(fields.find(field => field.label === 'bindingId')?.parts).toEqual([{ kind: 'text', text: facts.bindingId, language: 'text' }]);
        expect(fields.find(field => field.label === 'catalogId')?.parts).toEqual(catalogId ? [{ kind: 'text', text: catalogId, language: 'text' }] : undefined);
      }
    }
  });
  it('presents replacement as a recorded definition only, never a launch or an inferred failed publication', () => {
    const args = { serverName: 'one', connection: { transport: 'stdio', command: 'node', env: { CUSTOM: '[REDACTED]' } } };
    const call = presentToolCall(callEnvelope('mcp_server_replace', args));
    expect(call.name).toBe('mcp_server_replace');
    expect(JSON.stringify(call.sections)).toContain('Safe connection definition');
    const facts = { serverName: 'one', replaced: true, status: 'stopped' };
    const result = present('mcp_server_replace', facts);
    expect(result.outcome).toBe('Definition replaced · not launched');
    expect(result.sections[0].fields?.map(field => field.label)).toEqual(['serverName', 'replaced', 'status']);
    for (const data of [undefined, {}, { ...facts, replaced: false }, { ...facts, status: 'running' }])
      expect(present('mcp_server_replace', data).outcome).not.toContain('Definition replaced');
    expect(present('mcp_server_replace', facts, false).outcome).toBe('Failed');
    expect(present('mcp_server_replace', { ...facts, outcome_unknown: true }, false).outcome).toBe('Effects uncertain');
  });
  it('shows supplied edits and patches separately from measured effects', () => {
    const request = presentToolCall(callEnvelope('edit', { path: 'src/main.ts', old_string: 'before\n', new_string: 'after\n', replace_all: true }));
    expect(request.sections.map((s) => s.content).filter(Boolean)).toEqual(['before\n', 'after\n']);
    expect(JSON.stringify(request.sections)).toContain('not a full before/after snapshot');
    const edit = present('edit', { path: 'src/main.ts', replacements: 3, bytes: 50, edited: true });
    expect(edit.outcome).toBe('Applied');
    expect(details(edit)).toContain('replacements');
    expect(edit.headline).toEqual([{ kind: 'text', text: '3 replacements' }]);
    const patch = present('apply_patch', { changed_files: ['b.ts', 'a.ts'], applied: true });
    expect(patch.sections.find((s) => s.items)?.items?.map((s) => s.content)).toEqual(['b.ts', 'a.ts']);
    expect(details(present('write', { destination_kind: 'project_relative', target: 'out.txt', bytes: 5, written: true }))).toContain('out.txt');
  });
  it('distinguishes metadata, too-large content, text/path slices and partial collection items', () => {
    expect(present('read', { path: slice('project:///large'), metadata_only: true, size: 99 }).outcome).toBe('Metadata only');
    expect(details(present('read', { path: slice('project:///large'), metadata_only: true }))).toContain('Returned path slice');
    expect(present('read', { path: 'large', content: null, too_large: true, message: 'Not read inline' }).outcome).toContain('too large');
    expect(present('read', { path: 'notes', content: slice('exact\ntext', 4) }).sections.find((s) => s.title === 'Recorded content')?.content).toBe('exact\ntext');
    const fragment = { content_hex: '7b22', utf8_bytes: 2, offset_bytes: 0, next_offset_bytes: 2, total_bytes: 100 };
    const read = present('read', { entries: collection([fragment], 4) });
    expect(details(read)).toContain('not a complete observation');
    expect(read.sections.flatMap((s) => s.items ?? []).flatMap((s) => s.fields ?? []).flatMap((f) => f.parts).some((p) => p.kind === 'card')).toBe(false);
    expect(details(present('glob', { matches: collection(['src/a.ts']) }))).toContain('src/a.ts');
    expect(details(present('grep', { matches: collection([{ path: 'src/a.ts', line: 4, preview: 'needle' }]), content_truncated: true, max_line_chars: 2000 }))).toContain('needle');
  });
  it('uses compact Planner and nested Analyst facts without inventing revisions', () => {
    const planner = present('create_card', { card: compact });
    expect(details(planner)).toContain('Recorded title');
    expect(details(planner)).not.toContain('revision');
    expect(details(planner)).not.toContain('version seq');
    const analyst = present('create_card', { card: { ...compact, lifecycle: { status: 'stopped' }, version_seq: 3 }, status: 'stopped', parent: 'project' });
    expect(details(analyst)).toContain('version seq');
    expect(analyst.outcome).toBe('stopped');
    const activationResult = { kind: 'workflow-result', terminal: 'BLOCKED', executor: { kind: 'agent', agent: 'executor' }, node_id: 'execute', outcome: 'blocked', summary: 'Partial implementation; verification failed and worker release is unconfirmed.', records: [{ name: 'status.md', url: 'record:///status.md?card=card-a&v=3', version: 3 }] };
    const activation = present('activate_card', { card_id: 'card-a', outcome: 'blocked', result: activationResult });
    expect(activation.outcome).toBe('blocked');
    expect(details(activation)).toContain(activationResult.summary);
    expect(details(activation)).toContain(activationResult.records[0]!.url);
    expect(details(activation)).toContain('BLOCKED');
    for (const outcome of ['cancelled', 'stopped']) {
      const summary = 'Interrupted after partial effects; verification and release remain unconfirmed.';
      const interrupted = presentToolResult(JSON.stringify({ success: false, error: `Child card 'card-a' activation was ${outcome}.`, data: { card_id: 'card-a', outcome, summary } }), { tool: 'activate_card' });
      expect(interrupted.status).toBe('error');
      expect(interrupted.outcome).toContain(outcome);
      expect(details(interrupted)).toContain(summary);
      expect(details(interrupted)).toContain(`activation was ${outcome}.`);
    }
    const deleted = present('delete_card', { deleted: ['card-a-b', 'card-a'], top_level_deleted: ['card-a'] });
    expect(deleted.sections.find((s) => s.items)?.items?.map((s) => s.content)).toEqual(['card-a-b', 'card-a']);
  });
  it('keeps draft mutable revision 7 distinct from retained accepted v4 and partial acceptance', () => {
    const view = present('write', draft);
    expect(view.outcome).toBe('Draft updated');
    expect(details(view)).toContain('Retained accepted version');
    expect(details(view)).toContain('&v=4');
    expect(details(view)).toContain('Mutable revision');
    const accepted = present('edit', { ...draft, state: 'closed', surface: 'analyst', accepted_version_url: 'record:///brief.md?card=card-a&v=7', propagation: { ok: false, partial: true, error: 'Ancestor publication failed' } });
    expect(accepted.outcome).toBe('Record accepted · Partial propagation');
    expect(accepted.headline[0]).toMatchObject({ text: expect.stringContaining('Ancestor publication failed') });
    const refused = present('edit', { code: 'record_open_conflict', card_id: 'card-a', name: 'brief.md', current_head: 7 }, false);
    expect(refused.status).toBe('error');
    expect(details(refused)).toContain('current head');
  });
  it.each(['pending_tool_settlement', 'suppressed', 'interrupted', 'not_requested', 'not_applicable'])('preserves notification %s without delivery claims', (status) => {
    const view = present('queue_notification', { queued: true, card_id: 'card-a', notification_id: 'notice', body: 'full body', interruption: { status, reason: 'owner unavailable', stopped_card_ids: ['card-a-b'] } });
    expect(view.outcome).toBe(`Queued · Delivery not reported · Interruption ${status}`);
    expect(details(view)).toContain(status);
    expect(details(view)).toContain('card-a-b');
    expect(view.headline[0]).toMatchObject({ text: expect.stringContaining('owner unavailable') });
  });
  it('preserves queue refusal, control partial failure, confirmation and false containment', () => {
    expect(details(present('queue_notification', { queued: false, reason: 'activation_closed', card_id: 'card-a' }, false))).toContain('activation_closed');
    const start = present('start_project', { status: 'stopped', started: true, stopped: true }, false);
    expect(start.status).toBe('error');
    expect(details(start)).toContain('started');
    const restart = present('restart_server', { restart: 'confirmation_required', confirmationMessage: 'RESTART SERVER' });
    expect(restart.outcome).toBe('Confirmation required');
    expect(details(restart)).toContain('RESTART SERVER');
    expect(restart.headline).toEqual([]);
    expect(present('stop_project', { status: 'stopped', contained: false }).outcome).toBe('Stopped · Not contained');
    const proposed = presentToolCall(callEnvelope('emit_result', { outcome: 'done', summary: 'Proposed finish' }));
    expect(proposed.sections[0].title).toBe('Requested node result');
    expect(presentToolResult('{"success":true}', { tool: 'emit_result' }).outcome).toBe('Node result accepted');
    expect(present('emit_result', { code: 'stale_review' }, false).outcome).toBe('Failed · Node result rejected');
  });
  it('exposes inspection, immutable diff/content, selected observation coverage and safe config sections', () => {
    expect(details(present('get_card', { card_id: 'card-a', section: 'summary', head_id: 'head', version_seq: 7, card: compact }))).toContain('Recorded title');
    expect(details(present('list_card_versions', { card_id: 'card-a', versions: collection([{ version: 2, change: { kind: 'edit' } }, { version: 9 }]) }))).toContain('immutable');
    expect(present('diff_card_versions', { card_id: 'card-a', from_version: 2, to_version: 9, diff: slice('exact diff') }).sections.find((s) => s.title === 'Recorded diff (text slice)')?.content).toBe('exact diff');
    expect(details(present('read_record_version', { card_id: 'card-a', version: 4, content: slice('old accepted'), content_source: 'accepted' }))).toContain('old accepted');
    expect(details(present('read_agent_session', { section: 'messages', total_visible_entries: 100, messages: collection([{ id: 'entry', content: 'selected message' }], 10) }))).toContain('selected message');
    expect(details(present('read_runtime_errors', { total_lines: 100, errors: collection([{ id: 'event', kind: 'runtime_diagnostic', timestamp: '2026-10-07T00:00:00Z', error_message: 'real error' }], 10) }))).toContain('Full line count');
    expect(details(present('read_control_actions', { total_lines: 100, returned: 1, actions: [{ id: 'audit', actor: 'analyst', surface: 'analyst_tool', action: 'pause', target_kind: 'runtime', target_id: null, params_summary: '', outcome: 'ok', outcome_summary: 'paused', created_at: '2026-10-07T00:00:00Z' }] }))).toContain('paused');
    expect(details(present('get_status', { runtimeSummary: { status: 'stopped' }, counts: { total: 3 } }))).toContain('stopped');
    expect(details(present('show_config', { config: { server: { port: 8080 }, models: { routes: { default: 'model' } }, agents: { analyst: {} }, providers: { safe: { apiKey: '[REDACTED]' } } } }))).toContain('Model routing');
    expect(present('reconfigure', { applied: true, action: 'set_server_setting', key: 'port', value: 8080, requires_restart: true }).outcome).toBe('Action applied · Requires restart');
  });
  it('exposes actual tree, process, session, selected-context and search item fields', () => {
    const tree = present('get_tree', { root_id: 'project', depth: 2, nodes: collection([{ ...compact, depth: 2, descendants: 1, depth_omitted: true }]) });
    expect(details(tree)).toContain('depth omitted');
    const processes = present('list_processes_tool', { processes: collection([{ id: 'proc-0123456789ab', command: 'npm test', status: 'running', cwd: '.', timed_out: false, exit_code: null, owner_kind: 'agent', owner_id: 'agent:executor:card-a', session_id: 'agent:executor:card-a', card_id: 'card-a', logs: { stdout: null, stderr: null } }]) });
    expect(details(processes)).toContain('npm test');
    const sessions = present('list_agent_sessions', { sessions: collection([{ id: 'agent:executor:card-a', agent_name: 'executor', session_scope: 'card', card_id: 'card-a', status: 'inactive', activity: 'idle', compaction: null, started_at: '2026-10-07T00:00:00Z' }]) });
    expect(details(sessions)).toContain('agent name');
    expect(sessions.sections.flatMap((s) => s.items ?? []).flatMap((s) => s.fields ?? []).flatMap((f) => f.parts)).toContainEqual({ kind: 'session', id: 'agent:executor:card-a', label: 'agent:executor:card-a' });
    const context = present('read_agent_session', { section: 'context', total_visible_entries: 100, has_segment_context: true, context: collection([{ kind: 'compacted', source_version: 2, summary_text: 'Retained context summary', protected_prompts: [], required_model_facts: {}, continuation: { kind: 'between_rounds' } }]) });
    expect(details(context)).toContain('Retained context summary');
    expect(details(context)).toContain('source version');
    const search = present('websearch', { query: 'query', results: [{ title: 'Recorded web title', url: 'https://example.test/', snippet: 'Returned excerpt' }] });
    expect(details(search)).toContain('Returned excerpt');
    const navigation = present('navigate_workspace', { intent: 'navigate_workspace', target: { kind: 'card', id: 'card-a' } });
    expect(details(navigation)).toContain('navigate_workspace');
    expect(navigation.outcome).toContain('Browser receipt not reported');
    expect(details(present('cancel_card', { card_id: 'card-a', status: 'cancelled', cancelled_card_ids: ['card-a-b', 'card-a'] }))).toContain('card-a-b');
  });
  it('retains full-envelope uncertainty and rejects malformed public projections without green completion', () => {
    const unknown = present('write', { outcome_unknown: true, ...draft }, false);
    expect(unknown.outcome).toBe('Effects uncertain · Draft updated');
    expect(details(unknown)).toContain('Mutable revision');
    for (const raw of ['not json', 'null', '42', '{"success":true,"error":"bad"}', '{"success":false}', '{"success":true,"data":42}']) {
      const view = presentToolResult(raw, { tool: 'read' });
      expect(view.outcome).toBe('Presentation unavailable');
      expect(view.status).toBe('error');
    }
  });
});
