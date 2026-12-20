import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { presentToolCall, presentToolResult } from '../../utils/tool-presenters';
import ToolSemanticSection from '../../components/conversation/ToolSemanticSection.vue';
import { callEnvelope } from './_helpers';
import { collection, processData, slice } from './fixtures';

describe('producer-owned JSON presentation identity', () => {
  it('decorates only audit parameters, including incomplete received text', () => {
    const params = '\t{"key":"<img src=x>",\r\n ';
    const action = { id: 'act-1', actor: 'analyst', surface: 'web-chat', action: 'reopen_card', target_kind: 'card', target_id: 'card-a',
      params_summary: params, outcome: 'error', outcome_summary: '{"failed":true}', error: '{"error":1}', created_at: '2026-09-24T12:00:00.000Z' };
    const data = { actions: [action], returned: 1, total_lines: 1 };
    const view = presentToolResult(JSON.stringify({ success: true, data }), { tool: 'read_control_actions' });
    const section = view.sections.flatMap(section => section.items ?? [])[0];
    const wrapper = mount(ToolSemanticSection, { props: { section } });
    expect(wrapper.findAll('.json-text').map(node => node.element.textContent)).toEqual([params]);
    expect(wrapper.get('.json-token-key').text()).toBe('"key"');
    expect(wrapper.text()).toContain(action.outcome_summary);
    expect(wrapper.text()).toContain(action.error);
    expect(wrapper.find('button,img').exists()).toBe(false);
  });
  it('marks opaque arguments/results and bootstrap objects, but not shortened headlines', () => {
    const args = { payload: { items: [1, null, true], text: '<img src=x>' } };
    const call = presentToolCall(callEnvelope('unknown_tool', args));
    expect(call.sections[0]).toMatchObject({ language: 'json', content: JSON.stringify(args, null, 2) });
    expect(call.headline.every(part => part.kind === 'text' && part.language === undefined)).toBe(true);
    expect(presentToolResult('{"success":true,"data":[1,null]}', { tool: 'unknown_tool' }).sections[0]).toMatchObject({ language: 'json', content: '[\n  1,\n  null\n]' });
    const bootstrap = presentToolCall(callEnvelope('create_card', { title: 'Leaf', bootstrap_content: { 'brief.md': 'Literal instructions' } }));
    expect(bootstrap.sections[1]).toMatchObject({ language: 'json', content: '{\n  "brief.md": "Literal instructions"\n}' });
  });

  it('carries structured config and failure fields into inline JSON without changing serialization', () => {
    const config = { agents: { planner: 'worker' }, analyst_agent: 'analyst', card_types: ['leaf'] };
    const sections = presentToolResult(JSON.stringify({ success: true, data: { config } }), { tool: 'show_config' }).sections;
    const fields = sections[1].fields!;
    expect(fields.find(field => field.label === 'agents')!.parts).toEqual([{ kind: 'text', text: JSON.stringify(config.agents, null, 2), language: 'json' }]);
    expect(fields.find(field => field.label === 'analyst agent')!.parts).toEqual([{ kind: 'text', text: 'analyst', language: 'text' }]);
    const wrapper = mount(ToolSemanticSection, { props: { section: sections[1] } });
    expect(wrapper.findAll('.json-text')).toHaveLength(2);
    expect(wrapper.find('.json-token-key').text()).toBe('"planner"');
    const failed = presentToolResult('{"success":false,"error":"Refused","data":{"current_head":{"revision":3},"reason":"literal prose"}}', { tool: 'unknown_tool' });
    expect(failed.sections[0]).toMatchObject({ title: 'Error', content: 'Refused' });
    const context = failed.sections.find(section => section.title === 'Recorded refusal / error context')!;
    expect(context.fields!.find(field => field.label === 'current head')!.parts).toEqual([{ kind: 'text', text: '{"revision":3}', language: 'json' }]);
    expect(context.fields!.find(field => field.label === 'reason')!.parts[0]).toMatchObject({ language: 'text' });
  });

  it('preserves MCP JSON identity only for non-string bodies, including recursive sections', () => {
    const call = presentToolCall(callEnvelope('mcp_tool_call', { serverName: 'public', toolName: 'lookup', args: { input: [1, 2] } }));
    expect(call.sections[1].language).toBe('json');
    const structured = presentToolResult('{"success":true,"data":{"result":{"structuredContent":{"ok":true}}}}', { tool: 'mcp_tool_call' }).sections[0];
    const string = presentToolResult('{"success":true,"data":{"result":"{\\"ok\\":true}"}}', { tool: 'mcp_tool_call' }).sections[0];
    expect(structured.language).toBe('json');
    expect(string.language).toBe('text');
    const wrapper = mount(ToolSemanticSection, { props: { section: { title: 'Recursive', items: [{ ...structured, disclosure: true }, string] } } });
    expect(wrapper.findAll('.json-text')).toHaveLength(1);
    expect((wrapper.find('details').element as HTMLDetailsElement).open).toBe(false);
    expect(wrapper.findAll('code').map(code => code.element.textContent)).toEqual([structured.content, string.content]);
  });

  it('keeps stdout/stderr, patches, prose, slices and partial hex items uncolored', () => {
    const process = presentToolResult(JSON.stringify({ success: true, data: { ...processData, stdout: '{"ordinary log":true}' } }), { tool: 'run_command' });
    expect(process.sections.filter(section => section.content !== undefined).every(section => section.language === 'text')).toBe(true);
    const patch = presentToolCall(callEnvelope('apply_patch', { patch: '{"not": "a JSON data display"}' }));
    expect(patch.sections[1].language).toBe('text');
    const read = presentToolResult(JSON.stringify({ success: true, data: { content: slice('{"slice":1}') } }), { tool: 'read' });
    const recorded = read.sections.find(section => section.title === 'Recorded content');
    expect(recorded?.content).toBe('{"slice":1}');
    expect(recorded?.language).toBeUndefined();
    const page = presentToolResult(JSON.stringify({ success: true, data: { cards: collection([{ content_hex: '7b22', ...slice('') }]) } }), { tool: 'list_cards' });
    const partial = page.sections.find(section => section.items)?.items![0];
    expect(partial?.content).toBe('7b22');
    expect(partial?.language).toBeUndefined();
  });

  it('shows line page coverage in recorded order without inferring unavailable text or treating hex as a complete line', () => {
    const path = 'src/example.txt';
    const firstPosition = { item_index: 0, item_byte_offset: 0 };
    const next = { item_index: 1, item_byte_offset: 0 };
    const present = (lines: unknown) => presentToolResult(JSON.stringify({ success: true, data: { path, lines } }), { tool: 'read' });
    const coverage = (result: ReturnType<typeof present>) => result.sections.find(section => section.title === 'Lines — recorded coverage')!;
    const items = (result: ReturnType<typeof present>) => result.sections.find(section => section.title === 'Lines (returned order)')!;
    const ordinary = present(collection([{ line: 82, text: '  α\rliteral  ' }, { line: 83, text: '' }]));
    expect(ordinary.target).toEqual([{ kind: 'text', text: path }]);
    expect(items(ordinary).items).toEqual([
      { title: 'Line 82', content: '  α\rliteral  ', language: 'text' },
      { title: 'Line 83 (empty text)', content: '', language: 'text' },
    ]);
    expect(mount(ToolSemanticSection, { props: { section: items(ordinary) } }).text()).toContain('Line 83 (empty text)');
    const continued = present({ ...collection([{ line: 82, text: 'before' }], 2), next });
    expect(continued.outcome).toContain('Partial coverage');
    expect(coverage(continued).fields!.find(field => field.label === 'position')?.parts).toEqual([
      { kind: 'text', language: 'json', text: JSON.stringify(firstPosition, null, 2) },
    ]);
    expect(coverage(continued).fields!.find(field => field.label === 'next')?.parts).toEqual([
      { kind: 'text', language: 'json', text: JSON.stringify(next, null, 2) },
    ]);
    const fragment = present({ ...collection([{ content_hex: '227d', utf8_bytes: 2, offset_bytes: 250, next_offset_bytes: 252, total_bytes: 252 }]), position: { item_index: 0, item_byte_offset: 250 } });
    expect(fragment.outcome).toContain('Partial JSON items');
    expect(items(fragment).items![0]).toMatchObject({ title: 'Partial JSON hex item 1 (not a complete line)', content: '227d' });
    expect(items(fragment).items![0]!.fields?.map(field => field.label)).toEqual(['utf8 bytes', 'offset bytes', 'next offset bytes', 'total bytes']);
    expect(coverage(fragment).fields!.find(field => field.label === 'next')?.parts).toEqual([{ kind: 'text', language: 'json', text: 'null' }]);
    expect(present(collection([])).sections).toContainEqual({ title: 'No line items recorded', content: 'This page is empty.' });
  });
});
