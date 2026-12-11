const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInThisContext } = require('node:vm');
const ts = require('typescript');

const source = readFileSync(join(__dirname, '../src/pages/api/user/self.ts'), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
});
const loadHandler = runInThisContext(`(function(require, exports) { ${outputText}\n})`);

const serializerSource = readFileSync(join(__dirname, '../src/lib/sendJson.ts'), 'utf8');
const serializer = ts.transpileModule(serializerSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
});
const serializerExports = {};
runInThisContext(`(function(exports) { ${serializer.outputText}\n})`)(serializerExports);

async function getSelf(user) {
  let get;
  let body;
  const headers = {};
  const requireAuthMiddleware = () => {};
  const router = {
    use(middleware) {
      assert.equal(middleware, requireAuthMiddleware);
      return this;
    },
    get(callback) {
      get = callback;
      return this;
    },
  };
  const dependencies = {
    '@src/api2/private': { hasDateOfBirth: (privateRow) => Boolean(privateRow?.dob) },
    '@src/api2/user': {
      async getMyUser(query) {
        assert.deepEqual(query, { authId: 'signed-in-user' });
        return user;
      },
    },
    '@src/lib/sendJson': serializerExports,
    '@src/lib/nextconnect': { default: () => router, requireAuthMiddleware },
  };
  loadHandler((name) => dependencies[name], {});
  await get({ authId: 'signed-in-user' }, {
    status(code) {
      assert.equal(code, 200);
      return this;
    },
    setHeader(name, value) {
      headers[name] = value;
    },
    send(value) {
      body = value;
    },
  });
  assert.equal(headers['Content-Type'], 'application/json');
  return body;
}

test('GET /user/self sends a literal JSON null when the profile is missing', async () => {
  assert.equal(await getSelf(null), 'null');
});

test('GET /user/self serializes nested bigint IDs as strings', async () => {
  const body = await getSelf({ id: 9007199254740993n, private: { id: 42n, dob: '2000-01-01' } });
  assert.deepEqual(JSON.parse(body), {
    id: '9007199254740993',
    private: { id: '42', dob: '2000-01-01' },
    hasDateOfBirth: true,
  });
});
