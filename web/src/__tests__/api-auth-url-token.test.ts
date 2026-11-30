import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAuthToken } from '../api/auth';
import { issueWebSocketTicket } from '../api/client';

describe('Browser operator authentication', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
    window.history.replaceState({}, '', '/');
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('reads exact local values afresh and does not fall back when emptied or removed', () => {
    vi.stubEnv('VITE_SAIVAGE_API_TOKEN', 'synthetic-former-build-token');
    for (const value of ['  synthetic-local-token  ', '   ']) {
      localStorage.setItem('saivage_api_token', value);
      expect(getAuthToken()).toBe(value);
    }
    localStorage.setItem('saivage_api_token', '');
    expect(getAuthToken()).toBeNull();
    localStorage.removeItem('saivage_api_token');
    expect(getAuthToken()).toBeNull();
  });

  it('sends only the stored bearer in the ticket POST header and ignores URL query tokens', async () => {
    window.history.replaceState({}, '', '/?token=synthetic-query-token');
    const fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ticket: 'synthetic-ticket', expiresAt: '2026-10-21T00:00:00.000Z' }),
    });
    vi.stubGlobal('fetch', fetch);
    const ticketUrl = new URL('/api/auth/ws-ticket', window.location.origin).toString();

    localStorage.setItem('saivage_api_token', 'synthetic-local-token');
    await issueWebSocketTicket();
    expect(fetch).toHaveBeenNthCalledWith(1, ticketUrl, expect.objectContaining({
      method: 'POST',
      headers: { Authorization: 'Bearer synthetic-local-token' },
    }));
    expect(localStorage.getItem('saivage_api_token')).toBe('synthetic-local-token');

    localStorage.removeItem('saivage_api_token');
    expect(getAuthToken()).toBeNull();
    await issueWebSocketTicket();
    expect(fetch).toHaveBeenNthCalledWith(2, ticketUrl, expect.objectContaining({
      method: 'POST',
      headers: {},
    }));
    expect(localStorage.getItem('saivage_api_token')).toBeNull();
  });
});
