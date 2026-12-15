import instance from '../../src/lib/axios';
import { currentAccessToken, signInWithGoogleIdToken, signOut } from '../../src/lib/auth/client';

function login(sub: string, sid: string, version: number) {
  const payload = Buffer.from(JSON.stringify({ sub, sid })).toString('base64url');
  return {
    accessToken: `header.${payload}.${version}`,
    principal: { id: sub, email: null },
    accessTokenExpiresAt: new Date(Date.now() + 900000).toISOString(),
  };
}

test.each([
  { sub: 'a', sid: 'one', allowed: true },
  { sub: 'b', sid: 'one', allowed: false },
  { sub: 'a', sid: 'two', allowed: false },
])('POST retry after refresh into $sub/$sid', async ({ sub, sid, allowed }) => {
  const originalFetch = global.fetch;
  const reload = jest.fn();
  const location = jest.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, reload });
  const original = login('a', 'one', 1);
  const replacement = login(sub, sid, 2);
  global.fetch = jest.fn()
    .mockResolvedValueOnce({ ok: true, json: async () => original })
    .mockResolvedValueOnce({ ok: true, json: async () => replacement })
    .mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
  try {
    await signInWithGoogleIdToken('test');
    const client = instance();
    const sent: string[] = [];
    client.defaults.adapter = async config => {
      sent.push(String(config.headers?.Authorization));
      if (sent.length === 1) return Promise.reject({ config, response: { status: 401 } });
      return { status: 200, statusText: 'OK', data: {}, headers: {}, config };
    };
    const request = client.post('/user', {});
    if (allowed) await expect(request).resolves.toMatchObject({ status: 200 });
    else await expect(request).rejects.toMatchObject({ response: { status: 401 } });
    const expected = allowed ? [original, replacement] : [original];
    expect(sent).toEqual(expected.map(body => `Bearer ${body.accessToken}`));
    expect(reload).toHaveBeenCalledTimes(allowed ? 0 : 1);
    expect(currentAccessToken()).toBe(allowed ? replacement.accessToken : null);
  } finally {
    await signOut();
    location.mockRestore();
    global.fetch = originalFetch;
  }
});
