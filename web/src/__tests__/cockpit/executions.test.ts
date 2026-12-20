import { mount, flushPromises } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CardExecutionsFacet from '../../components/cockpit/CardExecutionsFacet.vue';
const api = vi.hoisted(() => ({ listCardExecutions: vi.fn(), getCardExecution: vi.fn(), getCardExecutionFile: vi.fn(), downloadCardExecutionFile: vi.fn() }));
vi.mock('../../api/client', () => api);
const row = { family: 'action', row_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', invocation_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', timestamp: '2026-10-19T00:00:00Z', operation: 'shell.run', contract_version: 1, binding: { kind: 'node', node_id: 'check', ordinal: 1, activation_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' }, kind: 'invocation_started', disposition: null };
const detail = { family: 'action', invocation_id: row.invocation_id, operation: 'shell.run', contract_version: 1, provider: { kind: 'builtin', name: 'shell' }, output_source: 'command-stdout', artifact_paths: ['absent.txt'], output: null, binding: row.binding, completion: 'no completion retained; effects unknown', started_at: row.timestamp, finished_at: null, shell: null, disposition: null, summary: null, outcome: null, leader_exit: null, leader_error: null, interruption: null, timeout_reason: null, process: null, input: [], values: [], processes: [], processes_truncated: false, files: [{ key: `${row.row_id}:0`, label: 'stdout', source: 'capture', observed_at: null, size: null }], absent_artifacts: ['absent.txt'], external_effects: 'unknown' };
describe('card execution reader', () => {
  beforeEach(() => { vi.resetAllMocks(); api.listCardExecutions.mockResolvedValue({ rows: [row], next_cursor: null }); api.getCardExecution.mockResolvedValue(detail); });
  it('shows unknown completion without inventing live status; file content stays escaped and absent artifact has no link', async () => {
    const content = '\uFEFFapi_key: ordinary-execution-canary\r\n<img src=x onerror=alert(1)>\r\n';
    api.getCardExecutionFile.mockResolvedValue({ content, source: 'capture' });
    const wrapper = mount(CardExecutionsFacet, { props: { cardId: 'project' } });
    await flushPromises();
    await wrapper.findAll('button').find(button => button.text().includes('invocation_started'))!.trigger('click'); await flushPromises();
    expect(wrapper.get('[data-testid="execution-detail"]').text()).toContain('no completion retained; effects unknown');
    expect(wrapper.text()).not.toContain('running');
    expect(wrapper.findAll('button').some(button => button.text() === 'absent.txt')).toBe(false);
    await wrapper.findAll('button').find(button => button.text() === 'stdout')!.trigger('click'); await flushPromises();
    expect(wrapper.get('[data-testid="execution-file-preview"]').element.textContent).toBe(content);
    expect(wrapper.findAll('img')).toHaveLength(0);
    expect(wrapper.findAll('button').some(button => button.text() === 'Download text')).toBe(true);
    expect(api.getCardExecutionFile).toHaveBeenCalledWith('project', row.invocation_id, detail.files[0].key, expect.any(AbortSignal));
    expect(wrapper.find('[data-testid="execution-file-preview"] span, .shell-text').exists()).toBe(false);
    expect(wrapper.findAll('dd').filter(node => node.text() === 'not observed')).toHaveLength(2);
    expect(wrapper.get('dd pre').element.textContent).toBe('none retained');
    expect(wrapper.findAll('.json-text').map(node => node.element.textContent)).toEqual([JSON.stringify({ input: [], values: [] }, null, 2)]);
    wrapper.unmount();
  });
  it('distinguishes the literal script from serialized argv, capture facts and retained fields', async () => {
    const script = '\tprintf "<img src=x> $1 🚀"\r\n# end  ';
    const shell = { script, cwd: '/work', argv: ['bash', '-c', script] };
    const leader_exit = { exit_code: 1, signal: null, observed_at: row.timestamp };
    const leader_error = { diagnostic: '<img src=x>', observed_at: row.timestamp };
    const process = { id: 'proc', group: 'absent', group_diagnostic: null, stdout: 'closed', stderr: 'closed', stdout_error: null, stderr_error: null };
    const input = [{ name: 'note', type: 'string', value: '<b>literal</b>' }];
    const values = [{ name: 'count', type: 'integer', value: 7 }];
    api.getCardExecution.mockResolvedValue({ ...detail, shell, leader_exit, leader_error, process, input, values, completion: 'retained', finished_at: row.timestamp });
    const wrapper = mount(CardExecutionsFacet, { props: { cardId: 'project' } });
    await flushPromises();
    await wrapper.findAll('button').find(button => button.text().includes('invocation_started'))!.trigger('click');
    await flushPromises();
    expect(wrapper.get('.shell-text').element.textContent).toBe(script);
    expect(wrapper.get('.shell-token-command').text()).toBe('printf');
    expect(wrapper.text()).toContain('Cwd: /work');
    expect(wrapper.findAll('pre').map(node => node.element.textContent)).toContain(`Argv: ${JSON.stringify(shell.argv)}`);
    expect(wrapper.findAll('.json-text').map(node => node.element.textContent)).toEqual([
      JSON.stringify(leader_exit), JSON.stringify(leader_error), JSON.stringify(process, null, 2),
      JSON.stringify(shell.argv), JSON.stringify({ input, values }, null, 2),
    ]);
    expect(wrapper.find('img, b, .code-block__copy, pre button, dd button').exists()).toBe(false);
    wrapper.unmount();
  });
  it('uses exact row cursors and never carries a previous card detail across selection', async () => {
    api.listCardExecutions.mockResolvedValueOnce({ rows: [row], next_cursor: row.row_id }).mockResolvedValue({ rows: [], next_cursor: null });
    const wrapper = mount(CardExecutionsFacet, { props: { cardId: 'project' } }); await flushPromises();
    await wrapper.findAll('button').find(button => button.text() === 'More rows')!.trigger('click'); await flushPromises();
    expect(api.listCardExecutions).toHaveBeenLastCalledWith('project', row.row_id, expect.any(AbortSignal));
    await wrapper.setProps({ cardId: 'card-a' }); await flushPromises();
    expect(wrapper.find('[data-testid="execution-detail"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('No retained execution evidence');
    expect(api.listCardExecutions).toHaveBeenLastCalledWith('card-a', undefined, expect.any(AbortSignal));
    wrapper.unmount();
  });
  it('reports unavailable selected content rather than fabricating a file preview', async () => {
    api.getCardExecutionFile.mockRejectedValue(new Error('Selected file unavailable.'));
    const wrapper = mount(CardExecutionsFacet, { props: { cardId: 'project' } }); await flushPromises();
    await wrapper.findAll('button').find(button => button.text().includes('invocation_started'))!.trigger('click'); await flushPromises();
    await wrapper.findAll('button').find(button => button.text() === 'stdout')!.trigger('click'); await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toBe('Selected file unavailable.');
    expect(wrapper.find('[data-testid="execution-file-preview"]').exists()).toBe(false);
    wrapper.unmount();
  });
  it('does not present a failed list read as accepted absence', async () => {
    api.listCardExecutions.mockRejectedValue(new Error('Execution evidence unavailable.'));
    const wrapper = mount(CardExecutionsFacet, { props: { cardId: 'project' } }); await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toBe('Execution evidence unavailable.');
    expect(wrapper.text()).not.toContain('No retained execution evidence.');
    wrapper.unmount();
  });
  it.each(['activation', 'bootstrap'])('labels incomplete native %s activity without fabricated ownership', async (origin) => {
    const binding = origin === 'bootstrap' ? { origin } : { origin, activation_id: row.binding.activation_id, parent_card_id: 'project', node: { node_id: 'git-rebase-correction', ordinal: 3 } };
    const step = origin === 'bootstrap' ? 'commission' : 'captureRebase';
    api.listCardExecutions.mockResolvedValue({ rows: [{ family: 'native', row_id: row.row_id, invocation_id: row.invocation_id,
      timestamp: row.timestamp, kind: 'native_started', step, binding, disposition: null }], next_cursor: null });
    const { operation, contract_version, provider, shell, input, values, output, output_source, leader_exit, leader_error, process, processes, ...common } = detail;
    const facts = origin === 'bootstrap' ? null : { source: null, parent: null, base_oid: null, original_tip: null, retained_original_ref: null, parent_before: null, preserved_source: null, rebase_observation: null };
    const commands = ['first', 'second'].map(process_id => ({
      process_id, timestamp: row.timestamp, allowed_exit_codes: [0], finished_at: null, status: null, disposition: null,
      leader_exit, leader_error, process, interruption: null, timeout_reason: null,
    }));
    api.getCardExecution.mockResolvedValue({ ...common, family: 'native', step, commands,
      binding, effects: [], facts, source_return: 'unknown' });
    const wrapper = mount(CardExecutionsFacet, { props: { cardId: 'card-a' } }); await flushPromises();
    await wrapper.findAll('button').find(button => button.text().includes('native_started'))!.trigger('click'); await flushPromises();
    const text = wrapper.get('[data-testid="execution-detail"]').text();
    expect(text).toContain(`Native Git ${step}`);
    expect(text).toContain(origin === 'bootstrap' ? 'Initial project bootstrap (no activation)' : 'git-rebase-correction · ordinal 3');
    if (origin === 'bootstrap') expect(text).not.toContain('Activation');
    expect(text).toContain('no completion retained; effects unknown');
    expect(text).not.toContain('shell.run');
    expect(text).not.toContain('contract v');
    expect(wrapper.findAll('.json-text').map(node => node.element.textContent)).toEqual([facts, ...commands].map(value => JSON.stringify(value, null, 2)));
    if (facts === null) expect(wrapper.get('.json-token-null').text()).toBe('null');
    expect(wrapper.find('.shell-text, .code-block__copy').exists()).toBe(false);
    wrapper.unmount();
  });
});
