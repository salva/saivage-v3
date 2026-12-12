import { createPinia, setActivePinia } from 'pinia';
import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import ErrorsPanel from '../components/debug/ErrorsPanel.vue';
import ConfigurationPanel from '../components/system/ConfigurationPanel.vue';
import { useSystemResourcesStore } from '../stores/systemResources';
import { projectErrorRecord } from '../stores/debug-read-model';
import { formatTimestamp } from '../utils/timestamp';

describe('dedicated JSON inspectors', () => {
  it('renders recorded advice and message literally while preserving the formatted JSON copy source', async ({ onTestFinished }) => {
    const recordedAdvice = '<a href="/system">Inspect logs</a>\n**Do not retry yet.**';
    const error = projectErrorRecord({
      kind: 'runtime_actionable_error',
      id: 'synthetic-error',
      timestamp: '2026-10-07T00:00:00Z',
      actionable_error: { code: 'blocked', message: '{"message":"literal prose"}', nextAction: recordedAdvice },
    });
    const errorsObservedAt = '2026-10-08T11:30:45.123Z';
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    onTestFinished(() => { vi.unstubAllGlobals(); });
    const wrapper = mount(ErrorsPanel, { props: { errorsLoading: false, errorsError: null, errorsObservedAt, errorsTotal: 1, errors: [error], errorSourceEntries: [{ source: error.source, errors: [error] }] } });
    expect(wrapper.get('code').element.textContent).toBe(error.details);
    expect(wrapper.get('.json-token-key').text()).toBe('"actionable_error"');
    expect(wrapper.get('.error-message').text()).toBe(error.message);
    expect(wrapper.get('.error-message').find('.json-text').exists()).toBe(false);
    const advice = wrapper.get('.error-item > .error-next-action');
    expect(advice.text()).toBe(`Recorded next action: ${recordedAdvice}`);
    expect(advice.get('strong').text()).toBe('Recorded next action:');
    expect(advice.get('span').element.textContent).toBe(recordedAdvice);
    expect(advice.find('a, button, code').exists()).toBe(false);
    expect(wrapper.text()).toContain('Recorded advice is not permission to perform or repeat a control action.');

    expect(wrapper.get('.errors-observation').text()).toBe(`Last successful read: ${formatTimestamp(errorsObservedAt)}`);
    expect(wrapper.get('.errors-observation time').attributes('datetime')).toBe(errorsObservedAt);
    expect(wrapper.get('.error-time').text()).toBe(`Event time: ${formatTimestamp(error.timestamp)}`);
    expect(wrapper.get('.error-time time').attributes('datetime')).toBe(error.timestamp);

    await wrapper.get('button.code-block__copy').trigger('click');
    expect(writeText).toHaveBeenCalledExactlyOnceWith(error.details);
  });

  it('retains the initially open read-only configuration disclosure and producer formatting', () => {
    setActivePinia(createPinia());
    const store = useSystemResourcesStore();
    // Synthetic public projection; no configuration file is read.
    const route = { candidates: ['synthetic'], temperature: 0, max_tokens: 200 };
    store.config = { config: {
      server: { host: 'synthetic-host', port: 8080 },
      models: { routes: { planner: { ...route, reasoning_effort: 'max' }, analyst: route } },
    }, warnings: ['Synthetic warning'] } as unknown as NonNullable<typeof store.config>;
    const fetch = vi.spyOn(store, 'fetchConfig');
    const wrapper = mount(ConfigurationPanel);
    expect((wrapper.get('details').element as HTMLDetailsElement).open).toBe(true);
    expect(wrapper.get('code').element.textContent).toBe(JSON.stringify(store.config.config, null, 2));
    expect(wrapper.get('code').text().match(/"reasoning_effort": "max"/g)).toHaveLength(1);
    expect(wrapper.find('.json-token-key').exists()).toBe(true);
    expect(wrapper.text()).toContain('Synthetic warning');
    expect(wrapper.text()).toContain('No editor');
    expect(fetch).not.toHaveBeenCalled();
  });
});
