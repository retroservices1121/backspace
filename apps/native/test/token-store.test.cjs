const { Buffer } = require('node:buffer');
const test = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');

// Load the actual store with device and HTTP adapters replaced for Node.
function setup() {
  let disk = null;
  let finish;
  const adapters = {
    '@backspace/shared': shared,
    'react-native': { Platform: { OS: 'ios' } },
    'expo-secure-store': {
      getItemAsync: async () => disk,
      setItemAsync: async (_, value) => { disk = value; },
      deleteItemAsync: async () => { disk = null; },
    },
    'expo/fetch': {
      fetch: async url => url.endsWith('/logout') ? { ok: true, json: async () => ({}) }
        : new Promise(resolve => { finish = (body, status) => resolve({ ok: status === 200, status, json: async () => body }); }),
    },
  };
  const source = fs.readFileSync(require.resolve('../src/auth/token-store.ts'), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } });
  const store = {};
  new Function('exports', 'require', outputText)(store, name => adapters[name]);
  return { store, respond: (...args) => finish(...args) };
}

const login = id => ({ accessToken: id, refreshToken: id, principal: { id, email: null }, accessTokenExpiresAt: new Date(1000).toISOString() });

for (const replacement of [null, 'new']) {
  for (const status of [200, 401]) {
    test(`late refresh (${status}) cannot undo ${replacement ? 'a new login' : 'logout'}`, async () => {
      const { store, respond } = setup();
      await store.applyLogin(login('old'));
      const pending = store.getAccessToken();
      if (replacement) await store.applyLogin(login(replacement));
      else await store.clearSession();
      respond(login('late'), status);
      assert.equal(await pending, null);
      assert.equal(store.currentSession()?.accessToken ?? null, replacement);
      assert.equal((await store.loadSession())?.accessToken ?? null, replacement);
    });
  }
}

const shared = {};
const source = fs.readFileSync(require.resolve('@backspace/shared/src/session.ts'), 'utf8');
new Function('exports', 'require', ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(shared, require('node:module').createRequire(require.resolve('@backspace/shared')));

function session(sub, sid, version) {
  return { ...login(sub), accessToken: 'header.' + Buffer.from(JSON.stringify({ sub, sid })).toString('base64url') + '.' + version };
}

for (const [sub, sid, allowed] of [['a', 'one', true], ['b', 'one', false], ['a', 'two', false]]) {
  test(`401 retry after rotation or login to ${sub}/${sid}`, async () => {
    const { store, respond } = setup();
    const original = session('a', 'one', 1);
    const next = session(sub, sid, 2);
    await store.applyLogin(original);
    const pending = store.refreshAfterUnauthorized(original.accessToken);
    respond(next, 200);
    assert.equal(await pending, allowed ? next.accessToken : null);
    // Another 401 from the original batch arrives after the replacement.
    assert.equal(await store.refreshAfterUnauthorized(original.accessToken), allowed ? next.accessToken : null);
  });
}

test('a bound email code can replace a pending Google signup with a legacy session', async () => {
  const { store, respond } = setup();
  await store.applyLogin({ ...login('pending'), accessTokenExpiresAt: new Date(Date.now() + 600000).toISOString() });
  const pending = store.linkEmail('alice@example.com', '123456');
  await new Promise(resolve => setImmediate(resolve));
  respond(login('legacy'), 200);
  await pending;
  assert.equal(store.currentSession().principal.id, 'legacy');
  assert.equal((await store.loadSession()).refreshToken, 'legacy');
});
