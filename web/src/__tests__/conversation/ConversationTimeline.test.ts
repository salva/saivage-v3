import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { createRouter, createMemoryHistory } from 'vue-router';
import ConversationTimeline from '../../components/conversation/ConversationTimeline.vue';
import { entriesToTimeline } from '../../utils/agent-timeline';
import { call, result, entry, processData, refusalEntry } from '../tool-presenters/fixtures';

describe('ordered shared ConversationTimeline', () => {
  it('enriches the same open, focused disclosure when the exact summary arrives', async () => {
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/cards/:id', name: 'card-detail', component: { template: '<div />' } },
    ] });
    await router.push('/');
    const id = 'card-a';
    const c = call('get_card', { id, section: 'summary' });
    const r = result('get_card', { section: 'summary', card_id: id, card: { id, title: 'Build index', status: 'stopped' } });
    const wrapper = mount(ConversationTimeline, { attachTo: document.body, props: { timeline: entriesToTimeline([c]), expandedIds: new Set([c.id]) }, global: { plugins: [router] } });
    const toggle = wrapper.get<HTMLButtonElement>('.tool-chip-toggle');
    toggle.element.focus();
    const before = toggle.attributes('aria-controls');
    expect(wrapper.get('.tool-chip-target a').text()).toBe(id);
    await wrapper.setProps({ timeline: entriesToTimeline([c, entry('later', 'text', 'Later'), r]) });
    expect(wrapper.get('.tool-chip-toggle').element).toBe(toggle.element);
    expect(document.activeElement).toBe(toggle.element);
    expect(toggle.attributes('aria-expanded')).toBe('true');
    expect(wrapper.get('.tool-chip-detail').attributes('id')).toBe(before);
    expect(wrapper.get('.tool-result').attributes('data-entry-id')).toBe(r.id);
    expect(wrapper.get('.later-result').text()).toBe('Result recorded later');
    expect(wrapper.get('.tool-chip-target a').text()).toBe('Build index');
    expect(wrapper.get('.tool-chip-target a').attributes('title')).toBe(id);
    expect(wrapper.findAll('.tool-result a').some(a => a.text() === 'Build index' && a.attributes('href') === '/cards/card-a')).toBe(true);
    wrapper.unmount();
  });
  it('labels only matching opening prose at an author change, preserving full source row order', () => {
    const user = { role: 'user', round_id: 'r-user-0000000000000000000000000000000b' } as const;
    const assistant = { role: 'assistant', round_id: 'r-assistant-0000000000000000000000000000000c' } as const;
    const rows = [
      entry('user-start', 'text', 'First user paragraph.\n\nLast paragraph, still present.', user),
      entry('user-continued', 'text', 'Unlabeled user continuation.', { ...user, round_id: 'r-user-0000000000000000000000000000000d' }),
      entry('assistant-start', 'text', 'Assistant answer in full.', assistant),
      entry('recorded-system', 'text', 'Recorded system opening.', { ...user, role: 'system' }),
      entry('after-system', 'text', 'User prose after system context.', user),
      entry('recorded-instruction', 'text', 'Recorded workflow instruction body.', { ...assistant, instruction_origin: 'workflow_prompt' }),
      entry('after-instruction', 'text', 'Assistant prose after the instruction.', assistant),
    ];
    const wrapper = mount(ConversationTimeline, { props: { timeline: entriesToTimeline(rows), expandedIds: new Set<string>() } });
    expect(wrapper.findAll('.round-head').map(label => [label.text(), label.element.closest('article')?.dataset.entryId]))
      .toEqual([['user', 'user-start'], ['assistant', 'assistant-start'], ['user', undefined], ['assistant', undefined]]);
    expect(wrapper.findAll('[data-entry-id]').map(row => row.attributes('data-entry-id'))).toEqual(rows.map(row => row.id));
    const messages = wrapper.findAll('.msg-body p').map(p => p.text());
    expect(messages).toEqual([
      'First user paragraph.', 'Last paragraph, still present.', rows[1]!.content, rows[2]!.content, rows[4]!.content, rows[6]!.content,
    ]);
    expect(wrapper.get('[data-entry-id="recorded-system"] summary').text()).toBe('Recorded system context');
    expect(wrapper.get('[data-entry-id="recorded-instruction"] summary').text()).toBe('Recorded workflow instruction');
    wrapper.unmount();
  });

  it('renders one exchange at the call position with separate source anchors and chronological diagnostics', async () => {
    const c = call('run_command', { command: 'npm test' });
    const correction = entry('correction', 'text', 'Correction before settlement');
    const diagnostic = entry('diagnostic', 'model_issue', '{"message":"provider interruption"}');
    const r = result('run_command', { ...processData, exit_code: 1 }, { round_id: 'r-user-0000000000000000000000000000000b' });
    const read = call('read', { path: 'one' }, 'read-one');
    const other = call('read', { path: 'two' }, 'read-two');
    const timeline = entriesToTimeline([c, correction, diagnostic, r, read, other]);
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { template: '<div />' } }, { path: '/files', name: 'files', component: { template: '<div />' } }] });
    await router.push('/'); await router.isReady();
    const wrapper = mount(ConversationTimeline, { props: { timeline, expandedIds: new Set([c.id, read.id, other.id]) }, global: { plugins: [router] }, attachTo: document.body });
    expect(wrapper.findAll('[data-entry-id]').map((row) => row.attributes('data-entry-id'))).toEqual([c.id, r.id, 'correction', 'diagnostic', read.id, other.id]);
    expect(wrapper.findAll('.tool-chip')).toHaveLength(3);
    expect(wrapper.findAll('.tool-chip')[0].text()).toContain('Process failed · exit 1');
    expect(wrapper.findAll('.tool-chip')[0].text()).toContain('2 retained entries between request and result');
    expect(wrapper.find('.tool-result').text()).toContain(r.timestamp);
    expect(wrapper.find('.tool-request').text()).toContain('npm test');
    expect(wrapper.get('.round-card > .round-head').text()).toBe('assistant');
    expect(wrapper.find('article .round-head').exists()).toBe(false);
    wrapper.unmount();
  });
  it('renders unmatched results with no requested-context substitution and no grouping', () => {
    const r = result('read', { metadata_only: true });
    const wrapper = mount(ConversationTimeline, { props: { timeline: entriesToTimeline([r]), expandedIds: new Set([r.id]) } });
    expect(wrapper.find('.tool-result').attributes('data-entry-id')).toBe(r.id);
    expect(wrapper.text()).toContain('Requested context unavailable');
    expect(wrapper.text()).toContain('Metadata only');
    expect(wrapper.find('.tool-group').exists()).toBe(false);
  });
  it('discloses only typed recorded system text at its exact position, leaving refusal/diagnostic/activation status visible', async () => {
    const c = call('read', { path: 'one' });
    const system = { ...entry('recorded-node', 'text', 'Node-looking recorded prose final-Z'), role: 'system' as const };
    const diagnostic = { ...entry('diagnostic', 'model_issue', '{"message":"visible issue"}'), role: 'system' as const };
    const refusal = refusalEntry('refusal');
    const r = result('read', { metadata_only: true });
    const wrapper = mount(ConversationTimeline, { props: { timeline: entriesToTimeline([c, system, diagnostic, refusal, r]), expandedIds: new Set([c.id]) } });
    expect(wrapper.findAll('[data-entry-id]').map(row => row.attributes('data-entry-id'))).toEqual([c.id, r.id, 'recorded-node', 'diagnostic', 'refusal']);
    const details = wrapper.get('.recorded-system-context');
    expect((details.element as HTMLDetailsElement).open).toBe(false);
    expect(details.text()).toContain(system.id);
    expect(details.text()).toContain(system.content);
    expect(wrapper.find('[data-entry-id="diagnostic"] details.recorded-system-context').exists()).toBe(false);
    expect(wrapper.find('[data-entry-id="refusal"] details').exists()).toBe(false);
    const renderedRefusal = wrapper.get('[data-entry-id="refusal"]');
    expect(renderedRefusal.text()).toContain('A prior activation ended after repeated provider content-policy refusal.');
    expect(renderedRefusal.text()).toContain(`/agents/${encodeURIComponent(refusal.session_id)}?entry=${refusal.id}`);
    expect(renderedRefusal.text()).not.toContain('fixture-provider');
  });
});
