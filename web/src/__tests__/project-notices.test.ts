import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia } from 'pinia';
import ProjectNoticeDialog from '../components/layout/ProjectNoticeDialog.vue';

vi.mock('../api/auth', () => ({ getAuthToken: () => 'synthetic-notice-test' }));

let wrapper: VueWrapper;
const receipt = {
  published: true,
  notice_id: 'fa804111-c154-4139-8c48-6a634f201026',
  created_at: '2026-05-19T12:00:00.000Z',
};

function open() {
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  wrapper = mount(ProjectNoticeDialog, {
    props: { visible: true },
    global: { plugins: [createPinia()], stubs: { teleport: true } },
  });
  return request;
}

afterEach(() => {
  wrapper.unmount();
  vi.unstubAllGlobals();
});

describe('project notice publication', () => {
  it('validates UTF-16 text, preserves exact input and sends once until receipt', async () => {
    const request = open();
    let finish!: (response: Response) => void;
    request.mockReturnValue(new Promise<Response>(resolve => { finish = resolve; }));
    const submit = wrapper.get<HTMLButtonElement>('button[type="submit"]');
    const text = wrapper.get('textarea');
    for (const invalid of [' ', '😀'.repeat(513), '\ud800']) {
      await text.setValue(invalid);
      expect(submit.element.disabled).toBe(true);
      await wrapper.get('form').trigger('submit');
    }
    expect(request).not.toHaveBeenCalled();
    const body = '  update\nline two  '.padEnd(1024);
    await text.setValue(body);
    expect(submit.element.disabled).toBe(false);
    await wrapper.get('form').trigger('submit');
    expect(submit.element.disabled).toBe(true);
    await wrapper.get('form').trigger('submit');
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(`${window.location.origin}/api/notices`, expect.objectContaining({
      method: 'POST', body: JSON.stringify({ body }),
      headers: { Authorization: 'Bearer synthetic-notice-test', 'Content-Type': 'application/json' },
    }));
    finish(Response.json(receipt));
    await flushPromises();
    expect(wrapper.get('[role="status"]').text()).toContain(receipt.notice_id);
    expect(wrapper.text()).toContain('not delivery');
    expect(wrapper.find('textarea').exists()).toBe(false);
    await wrapper.get('button').trigger('click');
    expect(wrapper.emitted('close')).toHaveLength(1);
    expect(wrapper.get('textarea').element.value).toBe('');
  });

  it.each([
    [400, { error: 'ValidationError', message: 'raw diagnostic', issues: [] }, 'Notice rejected'],
    [401, { error: 'Unauthorized', statusCode: 401 }, 'Unauthorized'],
    [409, { error: 'WorkGcBusy', message: 'Work garbage collection is busy.' }, 'busy'],
    [500, { error: 'InternalServerError', message: 'Internal server error' }, 'unconfirmed'],
    [200, { ...receipt, body: 'raw diagnostic' }, 'unconfirmed'],
    [0, null, 'unconfirmed'],
  ] as const)('shows safe feedback without resubmitting for status %s', async (status, data, message) => {
    const request = open();
    if (status) request.mockResolvedValue(Response.json(data, { status }));
    else request.mockRejectedValue(new Error('raw diagnostic'));
    await wrapper.get('textarea').setValue('test');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain(message);
    expect(wrapper.text()).not.toContain('raw diagnostic');
    if (message === 'unconfirmed') {
      expect(wrapper.text()).toContain('may have been published');
      expect(wrapper.find('button[type="submit"]').exists()).toBe(false);
    }
    expect(request).toHaveBeenCalledTimes(1);
  });
});
