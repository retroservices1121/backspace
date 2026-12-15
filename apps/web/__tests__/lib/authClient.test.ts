import { getAccessToken, getSessionSnapshot, refreshAccessToken, signOut } from '../../src/lib/auth/client';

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
    request.mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({}) });
    expect(await refreshAccessToken()).toBeNull();
    expect(getSessionSnapshot().principal).toBeNull();
    expect(await getAccessToken()).toBeNull();
  } finally {
    await signOut();
    global.fetch = original;
  }
});
