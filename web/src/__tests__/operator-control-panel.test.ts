import { describe, expect, it } from 'vitest';
import { mount, RouterLinkStub } from '@vue/test-utils';
import OperatorControlPanel from '../components/debug/OperatorControlPanel.vue';
import { noCurrentRuntimeStatus } from './cockpit/fixtures';

describe('Runtime diagnostics panel', () => {
  it('presents current diagnostic and project lifecycle guidance and emits Refresh', async () => {
    const wrapper = mount(OperatorControlPanel, {
      props: {
        statusSnapshot: noCurrentRuntimeStatus(), runtimeUnauthorized: false, runtimeLoading: false, runtimeError: null,
        runtimeRefreshError: null, runtimeLastFetchedAt: null, lastKnownStatusAt: null, operatorPanelBusy: false,
      },
      global: { stubs: { RouterLink: RouterLinkStub } },
    });
    const text = wrapper.text().replace(/\s+/g, ' ');
    expect(text).toContain('Ask the Analyst to run, pause, resume, or stop the project');
    const guidance = wrapper.get('[role="note"]').text().replace(/\s+/g, ' ');
    expect(guidance).toContain('System is diagnostic-only.');
    expect(guidance).toContain('Project lifecycle changes are Analyst-owned; stopping the project does not shut down the server.');
    expect(guidance).toContain('Cockpit shows current runtime and activation ownership.');
    expect(guidance).not.toMatch(/command errors|next-action guidance|System > Errors/i);

    const expectErrorsReferral = () => {
      const links = wrapper.findAllComponents(RouterLinkStub);
      expect(links).toHaveLength(1);
      const link = links[0]!;
      expect(link.text()).toBe('System > Errors');
      expect(link.props('to')).toEqual({ name: 'system', query: { section: 'errors' } });
      expect(wrapper.get('.operator-subtitle').text().replace(/\s+/g, ' ')).toContain(
        'System > Errors for durable command, precondition, activation, and actionable-error evidence, with next-action guidance where available.',
      );
    };
    expectErrorsReferral();
    const refresh = wrapper.get('button');
    expect(refresh.text()).toBe('Refresh');
    await refresh.trigger('click');
    expect(wrapper.emitted('refresh')).toEqual([[]]);
    await wrapper.setProps({ operatorPanelBusy: true });
    expect(refresh.attributes('disabled')).toBeDefined();
    await wrapper.setProps({ statusSnapshot: null });
    expect(wrapper.text()).toContain('Runtime state not loaded.');
    expect(wrapper.find('[role="note"]').exists()).toBe(false);
    expectErrorsReferral();
    wrapper.unmount();
  });
});
