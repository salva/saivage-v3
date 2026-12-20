import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import ImagePreviewDialog from '../files/ImagePreviewDialog.vue';
import ConversationTimeline from '../components/conversation/ConversationTimeline.vue';
import { conversationImages } from '../utils/conversation-images';
import { entriesToTimeline, projectWindow, type ConversationPage } from '../utils/agent-timeline';
import type { AgentConversationEntry } from '../api/types';
import { getConversationImage, getFileImage } from '../api/client';
import { effectScope, nextTick, ref } from 'vue';
import { useAgentTimeline } from '../composables/useAgentTimeline';
import { call, result as toolResult } from './tool-presenters/fixtures';
import { buildToolDisplay } from '../utils/tool-friendly';
vi.mock('../utils/tool-friendly', async importOriginal => {
  const original = await importOriginal<typeof import('../utils/tool-friendly')>();
  return { ...original, buildToolDisplay: vi.fn(original.buildToolDisplay) };
});
vi.mock('../utils/conversation-images', async importOriginal => {
  const original = await importOriginal<typeof import('../utils/conversation-images')>();
  return { ...original, conversationImages: vi.fn(original.conversationImages) };
});
vi.mock('../api/client', () => ({ getConversationImage: vi.fn(), getFileImage: vi.fn(), OperatorApiError: class extends Error {} }));
const context = { session_id: 'agent:analyst:global' as const, segment_version: 3, segment_id: '00000000-0000-4000-8000-000000000003' };
const image = { id: '00000000-0000-4000-8000-000000000001', mime_type: 'image/png', width: 800, height: 1600, byte_length: 100, sha256: '0'.repeat(64) };
const entry = (content: unknown): AgentConversationEntry => ({ id: 'source:tool-result:call', session_id: context.session_id, round_id: `r-assistant-${'0'.repeat(32)}`, message_index: 1, block_index: 0, role: 'tool', kind: 'tool_result', content: JSON.stringify(content), timestamp: '2026-10-08T00:00:00Z', tool: 'synthetic_typed_producer', tool_call_id: 'call' } as unknown as AgentConversationEntry);
const result = { success: true, data: { image_url: 'https://invalid', image }, content: [{ type: 'text', text: 'before' }, { type: 'image', image }, { type: 'text', text: 'between' }, { type: 'image', image }] };
describe('caller-local selected image preview', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:synthetic'), revokeObjectURL: vi.fn() });
    vi.mocked(getConversationImage).mockResolvedValue(new Blob(['png']));
    vi.mocked(getFileImage).mockResolvedValue(new Blob(['png']));
    HTMLElement.prototype.scrollTo = vi.fn();
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.clearAllMocks(); document.body.innerHTML = ''; });
  it('scopes duplicate image results and controls to each contributing slice and reuses the historical presenter', async () => {
    const source: ConversationPage = { ...context, context: null, notices: [], entries: [entry(result)] };
    const current: ConversationPage = {
      ...source, segment_version: 4, segment_id: '00000000-0000-4000-8000-000000000004',
      context: {
        kind: 'compacted', source_version: 3, covered_through_message_id: source.entries[0].id, summary_text: 'Context',
        timeline: { source_segment_id: source.segment_id, retained_entry_count: 0, notice_ids: [] },
        continuation: { kind: 'between_rounds' }, protected_prompts: [],
        required_model_facts: { latestContentPolicyRefusal: null, latestRecordObservations: [], latestRecovery: null },
      },
    };
    const prefix = [{ page: source, end: 1 }];
    const cache = new WeakMap();
    const timeline = projectWindow(prefix, current, cache);
    const wrapper = mount(ConversationTimeline, { props: { timeline, expandedIds: new Set([timeline.rounds[0].rows[0].key!]) } });
    const controls = wrapper.findAll('.tool-chip-toggle');
    expect(new Set(controls.map(control => control.attributes('aria-controls'))).size).toBe(2);
    expect(controls.map(control => control.attributes('aria-expanded'))).toEqual(['true', 'false']);
    await wrapper.findAll('.image-actions button')[0].trigger('click'); await flushPromises();
    expect(getConversationImage).toHaveBeenLastCalledWith({ ...context, message_id: entry(result).id, content_index: 1, image_id: image.id }, expect.any(AbortSignal));
    await wrapper.setProps({ timeline: projectWindow(prefix, { ...current, entries: [...current.entries, call('read')] }, cache) });
    expect(vi.mocked(conversationImages).mock.calls.map(args => args[1]?.segment_version)).toEqual([3, 4, 4, 4]);
    expect(getConversationImage).toHaveBeenCalledOnce();
    wrapper.unmount();
  });
  it('derives each ordinary tool row once, reuses it on expansion/inspection and pins selection across reprojection', async () => {
    const display = vi.mocked(buildToolDisplay);
    const images = vi.mocked(conversationImages);
    const c = call('synthetic_typed_producer');
    const r = toolResult('synthetic_typed_producer', {}, { content: JSON.stringify(result) });
    const unmatched = call('unmatched', {}, 'unmatched');
    const orphan = { ...r, id: 'orphan:tool-result:orphan', tool_call_id: 'orphan' };
    const timeline = entriesToTimeline([c, r, unmatched, orphan]);
    timeline.rounds.push({ ...timeline.rounds[0], id: 'hidden', kind: 'compacted', entries: [] });
    const wrapper = mount(ConversationTimeline, { props: { timeline, expandedIds: new Set<string>(), imageContext: context } });
    expect(display).toHaveBeenCalledTimes(3);
    expect(images).toHaveBeenCalledTimes(3);
    expect(images.mock.calls.map(args => args[0])).toEqual([r, null, orphan]);
    expect(wrapper.findAll('.tool-chip-detail, .semantic-section, .code-block')).toHaveLength(0);
    expect(getConversationImage).not.toHaveBeenCalled();
    const chips = wrapper.findAll('.tool-chip');
    expect(chips.map(chip => chip.attributes('data-tool-entry-id'))).toEqual([c.id, unmatched.id, orphan.id]);
    await wrapper.setProps({ expandedIds: new Set([c.id, unmatched.id, orphan.id]) });
    expect(wrapper.findAll('[data-entry-id]').map(node => node.attributes('data-entry-id'))).toEqual([c.id, r.id, unmatched.id, orphan.id]);
    expect(wrapper.text()).toContain('No result recorded');
    expect(wrapper.text()).toContain('Requested context unavailable');
    await chips[0].findAll('.image-actions button')[1].trigger('click'); await flushPromises();
    expect(display).toHaveBeenCalledTimes(3); expect(images).toHaveBeenCalledTimes(3);
    const oldLocator = { ...context, message_id: r.id, content_index: 3, image_id: image.id };
    expect(getConversationImage).toHaveBeenLastCalledWith(oldLocator, expect.any(AbortSignal));
    const newContext = { ...context, segment_version: 4, segment_id: '00000000-0000-4000-8000-000000000004' };
    await wrapper.setProps({ imageContext: newContext });
    expect(display).toHaveBeenCalledTimes(6); expect(images).toHaveBeenCalledTimes(6);
    const replacement = { ...r, id: `replacement:tool-result:${r.tool_call_id}` };
    await wrapper.setProps({ timeline: entriesToTimeline([replacement]) }); await flushPromises();
    expect(display).toHaveBeenCalledTimes(7); expect(images).toHaveBeenCalledTimes(7);
    expect(getConversationImage).toHaveBeenCalledTimes(1);
    const refresh = [...document.querySelectorAll('button')].find(button => button.textContent === 'Refresh image')!;
    refresh.click(); await flushPromises();
    expect(getConversationImage).toHaveBeenLastCalledWith(oldLocator, expect.any(AbortSignal));
    const close = [...document.querySelectorAll('button')].find(button => button.textContent?.startsWith('Close / Return'))!;
    close.click(); await flushPromises();
    await wrapper.findAll('.image-actions button')[0].trigger('click'); await flushPromises();
    expect(getConversationImage).toHaveBeenLastCalledWith({ ...newContext, message_id: replacement.id, content_index: 1, image_id: image.id }, expect.any(AbortSignal));
    expect(display).toHaveBeenCalledTimes(7); expect(images).toHaveBeenCalledTimes(7);
    wrapper.unmount();
  });
  it('keeps strict typed admission independent of optional metadata and opaque image-looking values', async () => {
    const values = [
      result,
      { ...result, data: { images: 'malformed optional metadata' } },
      { success: false, error: 'failed', content: result.content },
      { success: true, content: [{ type: 'image', image: { ...image, width: '800' } }] },
      { success: true, data: { image, image_url: 'https://invalid' } },
      { success: true, content: [{ type: 'text', text: JSON.stringify(image) }] },
    ];
    const wrapper = mount(ConversationTimeline, { props: { timeline: entriesToTimeline(values.map((value, i) => ({ ...entry(value), id: `source:tool-result:orphan-${i}`, tool_call_id: `orphan-${i}` }))), expandedIds: new Set<string>(), imageContext: context } });
    expect(wrapper.findAll('.tool-chip').map(chip => chip.findAll('.image-actions button').length)).toEqual([2, 2, 0, 0, 0, 0]);
    await wrapper.setProps({ imageContext: undefined });
    expect(wrapper.findAll('.image-actions button')).toHaveLength(0);
    wrapper.unmount();
  });
  it('uses actual ordered references without producer metadata, never nested JSON or URLs', async () => {
    const selections = conversationImages(entry(result), context, 'synthetic_typed_producer');
    expect(selections.map(s => s.locator)).toEqual([1, 3].map(content_index => ({ ...context, message_id: entry(result).id, content_index, image_id: image.id })));
    expect(selections[0].metadata).toBe('Original dimensions not recorded');
    expect(conversationImages(entry({ success: true, data: { image, image_url: 'https://invalid' } }), context, 'view_image')).toEqual([]);
    const wrapper = mount(ConversationTimeline, { props: { timeline: entriesToTimeline([entry(result)]), expandedIds: new Set<string>(), imageContext: context } });
    expect(wrapper.findAll('.image-actions button').map(b => b.text())).toEqual(['Inspect image · content 2 · 800 × 1600', 'Inspect image · content 4 · 800 × 1600']);
    await wrapper.findAll('.image-actions button')[1].trigger('click');
    await flushPromises();
    expect(getConversationImage).toHaveBeenCalledWith(selections[1].locator, expect.any(AbortSignal));
    await wrapper.setProps({ timeline: entriesToTimeline([entry(result), { ...entry(result), id: 'arrival', kind: 'text', role: 'assistant', content: 'Fresh arrival' }]) });
    await flushPromises();
    expect(getConversationImage).toHaveBeenCalledTimes(1); // same-selection refresh does not reset viewer mode/read
    wrapper.unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:synthetic');
  });
  it.each([[80, 600], [400, 600], [400, 500]])('does not catch up after inspection (top %i, height %i)', async (top, height) => {
    const scope = effectScope();
    const entries = ref<AgentConversationEntry[]>([]);
    const controls = scope.run(() => useAgentTimeline(entries, ref(context.segment_id)))!;
    const area = document.createElement('div');
    let rendered = 500;
    let position = top;
    Object.defineProperties(area, {
      scrollHeight: { get: () => rendered }, clientHeight: { value: 100 },
      scrollTop: { get: () => position, set: (value: number) => { position = Math.min(value, rendered - 100); } },
    });
    controls.scrollAreaRef.value = area;
    controls.handleTimelineScroll();
    controls.inspectingImage.value = true;
    entries.value = [entry(result)]; await nextTick();
    rendered = height;
    expect(area.scrollTop).toBe(top);
    expect(controls.unseenCount.value).toBe(1);
    controls.inspectingImage.value = false; await nextTick();
    expect(area.scrollTop).toBe(top);
    entries.value = [...entries.value, { ...entry(result), id: 'later:tool-result:call' }]; await nextTick();
    rendered += 200;
    await nextTick();
    expect(area.scrollTop).toBe(top === height - 100 ? rendered - 100 : top);
    scope.stop();
  });
  it('pins paired nonadjacent historical result identity and treats branded metadata as optional enrichment', () => {
    const metadata = { source_path: 'source.png', source_dimensions: { width: 1600, height: 3200 }, oriented_dimensions: { width: 1600, height: 3200 }, sent_dimensions: { width: 800, height: 1600 }, orientation_applied: false, resized: true, scale: { x: .5, y: .5 }, max_dimension: 1600 };
    const branded = entry({ success: true, data: metadata, content: [{ type: 'image', image }] });
    const details = 'Source 1600 × 3200 · Orientation-adjusted 1600 × 3200 · Sent 800 × 1600 · Resized';
    expect(conversationImages(branded, context, 'view_image')[0].metadata).toBe(`source.png · ${details}`);
    const { source_path: _path, ...nativeMetadata } = metadata;
    const native = entry({ ...result, data: { images: [{ content_index: 1, ...nativeMetadata }] } });
    expect(conversationImages(native, context, 'mcp_tool_call')[0].metadata).toBe(`Native MCP capture · ${details}`);
    expect(conversationImages(native, context, 'mcp_tool_call')[1].metadata).toBe('Original dimensions not recorded');
    const call = { ...branded, id: 'source:tool-call:call', role: 'assistant' as const, kind: 'tool_call' as const, content: JSON.stringify({ role: 'assistant', tool_calls: [{ id: 'call', type: 'function', function: { name: 'view_image', arguments: '{}' } }] }) };
    const between = { ...branded, id: 'between', role: 'assistant' as const, kind: 'text' as const, content: 'Before result' };
    const timeline = entriesToTimeline([call, between, branded]);
    const row = timeline.rounds[0].rows[0];
    expect(conversationImages(row.mate, context, 'view_image')[0].locator).toEqual({ ...context, message_id: branded.id, content_index: 0, image_id: image.id });
  });
  it('rejects only optional enrichment for missing, invalid, mismatched and foreign facts, preserving mixed-content actions and exact locators', async () => {
    const facts = { source_dimensions: { width: 1600, height: 3200 }, oriented_dimensions: { width: 1600, height: 3200 }, sent_dimensions: { width: 800, height: 1600 }, orientation_applied: false, resized: true, scale: { x: .5, y: .5 }, max_dimension: 1600 };
    const invalid = [
      undefined,
      { ...facts, resized: false },
      { ...facts, extra: true },
      { ...facts, source_dimensions: { ...facts.source_dimensions, extra: true } },
      { ...facts, sent_dimensions: { width: 400, height: 800 }, scale: { x: .25, y: .25 } },
    ];
    const cases = [
      ...invalid.map(data => ({ tool: 'view_image', data: data ? { ...data, source_path: 'source.png' } : data })),
      { tool: 'view_image', data: facts },
      ...[...invalid, { ...facts, source_path: 'foreign.png' }].map(capture => ({ tool: 'mcp_tool_call', data: { images: capture ? [{ content_index: 1, ...capture }] : [] } })),
    ];
    const entries = cases.map(({ tool, data }, i) => ({ ...entry({ ...result, data }), tool, id: `source:tool-result:facts-${i}`, tool_call_id: `facts-${i}` }));
    for (const [i, { tool }] of cases.entries()) {
      const selections = conversationImages(entries[i], context, tool);
      expect(selections.map(s => s.metadata)).toEqual(['Original dimensions not recorded', 'Original dimensions not recorded']);
      expect(selections.map(s => s.locator)).toEqual([1, 3].map(content_index => ({ ...context, message_id: entries[i].id, content_index, image_id: image.id })));
    }
    const wrapper = mount(ConversationTimeline, { props: { timeline: entriesToTimeline(entries), expandedIds: new Set<string>(), imageContext: context } });
    expect(wrapper.findAll('.tool-chip').map(chip => chip.findAll('.image-actions button').length)).toEqual(cases.map(() => 2));
    expect(getConversationImage).not.toHaveBeenCalled();
    wrapper.unmount();
  });
  it('selects the exact result-owned image for each expanded repeated-ID exchange', async () => {
    const a = call('synthetic_typed_producer', { target: 'A' }, 'a', 'call_0');
    const b = call('synthetic_typed_producer', { target: 'B' }, 'b', 'call_0');
    const secondImage = { ...image, id: '00000000-0000-4000-8000-000000000002', sha256: 'b'.repeat(64) };
    const ar = toolResult('synthetic_typed_producer', {}, { tool_call_id: 'call_0', content: JSON.stringify({ success: true, content: [{ type: 'image', image }] }) }, 'a');
    const br = toolResult('synthetic_typed_producer', {}, { tool_call_id: 'call_0', content: JSON.stringify({ success: true, content: [{ type: 'text', text: 'B only' }, { type: 'image', image: secondImage }] }) }, 'b');
    const wrapper = mount(ConversationTimeline, { props: { timeline: entriesToTimeline([a, ar, b, br]), expandedIds: new Set([a.id, b.id]), imageContext: context } });
    expect(wrapper.findAll('[data-entry-id]').map(node => node.attributes('data-entry-id'))).toEqual([a.id, ar.id, b.id, br.id]);
    for (const [index, r, descriptor, content_index] of [[0, ar, image, 0], [1, br, secondImage, 1]] as const) {
      await wrapper.findAll('.tool-chip')[index].get('.image-actions button').trigger('click'); await flushPromises();
      expect(getConversationImage).toHaveBeenLastCalledWith({ ...context, message_id: r.id, content_index, image_id: descriptor.id }, expect.any(AbortSignal));
      const close = [...document.querySelectorAll('button')].find(button => button.textContent?.startsWith('Close / Return'))!;
      close.click(); await flushPromises();
    }
    wrapper.unmount();
  });
  it('clears replaced pixels, aborts and ignores departed successes; unmount revokes accepted URLs', async () => {
    const selections = conversationImages(entry(result), context, 'mcp_tool_call');
    const wrapper = mount(ImagePreviewDialog, { props: { selection: { kind: 'conversation', image: selections[0] } }, attachTo: document.body });
    await flushPromises();
    expect(document.querySelector('img')?.src).toBe('blob:synthetic');
    let late!: (blob: Blob) => void;
    vi.mocked(getConversationImage).mockImplementationOnce(() => new Promise(resolve => { late = resolve; }));
    const oldSignal = vi.mocked(getConversationImage).mock.calls[0][1]!;
    await wrapper.setProps({ selection: { kind: 'conversation', image: selections[1] } });
    expect(oldSignal.aborted).toBe(true);
    expect(document.querySelector('img')).toBeNull();
    await wrapper.setProps({ selection: { kind: 'file', path: 'fresh.png' } });
    await flushPromises();
    late(new Blob(['late'])); await flushPromises();
    expect(URL.createObjectURL).toHaveBeenCalledTimes(2);
    expect(getFileImage).toHaveBeenCalledWith('fresh.png', expect.any(AbortSignal));
    wrapper.unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
  });
  it('fails explicitly without retaining old pixels and reports dimensions of fetched Files bytes', async () => {
    const wrapper = mount(ImagePreviewDialog, { props: { selection: { kind: 'file', path: 'fresh.png' } }, attachTo: document.body });
    await flushPromises();
    const img = document.querySelector('img')!;
    Object.defineProperties(img, { naturalWidth: { value: 13 }, naturalHeight: { value: 7 } });
    img.dispatchEvent(new Event('load')); await flushPromises();
    expect(document.body.textContent).toContain('Decoded 13 × 7');
    vi.mocked(getFileImage).mockRejectedValueOnce(new Error('failed'));
    await wrapper.setProps({ selection: { kind: 'file', path: 'missing.png' } }); await flushPromises();
    expect(document.querySelector('img')).toBeNull();
    expect(document.body.textContent).toContain('Image preview failed');
    wrapper.unmount();
  });
});
