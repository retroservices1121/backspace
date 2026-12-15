const test = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');

// Load the actual store with device and HTTP adapters replaced for Node.
function setup() {
  let disk = null;
  let finish;
  const adapters = {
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
