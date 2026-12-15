import { getAccessToken, getSessionSnapshot, linkEmail, refreshAccessToken, signOut } from '../../src/lib/auth/client';

test('browser refresh shares a single cookie rotation and drops the session on rejection', async () => {
  const original = global.fetch;
  const request = jest.fn();
  global.fetch = request;
  try {
    request.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        accessToken: 'access', accessTokenExpiresAt: new Date(Date.now() + 900000).toISOString(),
        principal: { id: 'bs_test', email: null }, hasProfile: false,
      }),
    });
    expect(await Promise.all([refreshAccessToken(), refreshAccessToken()])).toEqual(['access', 'access']);
    expect(await getAccessToken()).toBe('access');
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith('/api/auth/refresh', expect.objectContaining({
      credentials: 'same-origin', body: '{}', headers: expect.objectContaining({ 'X-Backspace-Client': 'web' }),
    }));
    expect(getSessionSnapshot().principal?.id).toBe('bs_test');
    const email = 'test@example.com';
    request.mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) });
    await linkEmail(email);
    expect(request).toHaveBeenLastCalledWith('/api/auth/email/start', expect.objectContaining({
      body: JSON.stringify({ email, link: true }),
      headers: expect.objectContaining({ Authorization: 'Bearer access' }),
    }));
    request.mockResolvedValueOnce({ ok: true, json: async () => ({ principal: { id: 'bs_test', email } }) });
    await linkEmail(email, '123456');
    expect(getSessionSnapshot().principal).toEqual({ id: 'bs_test', email });
    expect(await getAccessToken()).toBe('access');
    request.mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({}) });
    expect(await refreshAccessToken()).toBeNull();
    expect(getSessionSnapshot().principal).toBeNull();
    expect(await getAccessToken()).toBeNull();
  } finally {
    request.mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) });
    await signOut();
    global.fetch = original;
  }
});

test('failed logout suppresses refresh across page loads and retries revocation', async () => {
  const original = global.fetch;
  const request = jest.fn();
  global.fetch = request;
  try {
    request.mockRejectedValueOnce(new Error('offline'));
    await expect(signOut()).rejects.toThrow('reload to retry');
    expect(await refreshAccessToken()).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
    jest.resetModules();
    const reloaded = await import('../../src/lib/auth/client');
    request.mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) });
    reloaded.initSession();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(request).toHaveBeenLastCalledWith('/api/auth/logout', expect.anything());
    expect(reloaded.getSessionSnapshot().principal).toBeNull();
    expect(localStorage.getItem('backspace.logout.pending')).toBeNull();
  } finally {
    global.fetch = original;
  }
});
