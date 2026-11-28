// Event Contracts order path and CDP custom-auth JWT / JWKS.
// Run with `pnpm --filter @backspace/markets test` (Node >= 18, CommonJS build).
//
// Keys here are generated per run; nothing is read from env or disk.

import assert from 'node:assert/strict';
import { createPublicKey, generateKeyPairSync, verify } from 'crypto';
import { test } from 'node:test';

import {
  CdpJwtNotConfiguredError,
  GateBrokerClient,
  accountRequest,
  cdpJwks,
  cdpJwtConfigFromKey,
  parseAccountProduct,
  parseGateOrder,
  readCdpJwtConfig,
  signCdpJwt,
  summarizeOrderAccept,
  type GateAccountRecord,
  type GateAccountStore,
  type GateOrderBody,
  type PlaceOrderAccept,
} from '../src/server';

const WALLET = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266';

const store: GateAccountStore = {
  async findByAuthId(): Promise<GateAccountRecord> {
    return {
      chain: 'evm', address: WALLET, gateUserId: 'u-1', brokerUid: '42', projectId: null,
      registeredAt: new Date(), resolvedAt: new Date(), active: true, signerProvider: 'cdp',
    };
  },
  async ownerOfAddress() { return null; },
  async save(_authId, record) { return record; },
};

function recordingClient() {
  const calls: Array<{ url: URL; method: string; headers: Record<string, string>; body?: string }> = [];
  const client = () => new GateBrokerClient({
    config: { apiKey: 'test-broker-key', apiSecret: 'test-broker-secret', baseUrl: 'https://example.invalid' },
    now: () => 1700000000,
    fetch: async (url, init) => {
      calls.push({ url: new URL(url), method: init.method, headers: init.headers, body: init.body });
      return { ok: true, status: 200, text: async () => JSON.stringify({ order_id: 'o-1', status: 'processing', created_at: 1700000000 }) };
    },
  });
  return { calls, client };
}

async function place(input: Record<string, unknown>) {
  const parsed = parseGateOrder(input);
  assert.ok('order' in parsed, 'order parses');
  const product = parseAccountProduct(input.product);
  const { calls, client } = recordingClient();
  const result = await accountRequest<PlaceOrderAccept>({ store, configured: () => true, client }, 'did:privy:a', product, 'orders', {
    method: 'POST', body: parsed.order,
  });
  return { calls, summary: summarizeOrderAccept(product, result, parsed.order as GateOrderBody) };
}

test('event_contracts orders are placed on /api/v4/broker/event_contracts/orders with the user wallet', async () => {
  const { calls, summary } = await place({
    product: 'event_contracts', tokenId: 'ec_yes', side: 'BUY', orderMode: 'MARKET', orderType: 'FOK', totalCost: '10.00', clientOrderId: 'c-1',
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.method, 'POST');
  assert.equal(calls[0]?.url.pathname, '/api/v4/broker/event_contracts/orders');
  assert.equal(calls[0]?.headers['X-User-Wallet-Address'], WALLET);
  assert.deepEqual(JSON.parse(calls[0]?.body || '{}'), {
    token_id: 'ec_yes', side: 'BUY', total_cost: '10.00', order_type: 'FOK', order_mode: 'MARKET', client_order_id: 'c-1',
  });
  assert.equal(summary.product, 'event_contracts');
  assert.equal(summary.accepted, true);
  assert.equal(summary.filled, false);
});

test('prediction stays the default order product', async () => {
  const { calls, summary } = await place({ tokenId: 'pm_yes', side: 'BUY', price: '0.42', size: '10', clientOrderId: 'c-2' });
  assert.equal(calls[0]?.url.pathname, '/api/v4/broker/prediction/orders');
  assert.equal(summary.product, 'prediction');
  assert.equal(parseAccountProduct('anything-else'), 'prediction');
  assert.equal(parseAccountProduct(['event_contracts']), 'event_contracts');
});

test('order validation is shared by both products', () => {
  assert.deepEqual(parseGateOrder({ tokenId: 't', side: 'BUY', orderMode: 'MARKET', clientOrderId: 'c' }), { error: 'A market buy needs totalCost.' });
  assert.ok('error' in parseGateOrder({ tokenId: 't', side: 'BUY', orderType: 'MARKET', orderMode: 'LIMIT', clientOrderId: 'c' }));
  assert.ok('error' in parseGateOrder({ tokenId: 't', side: 'HOLD', clientOrderId: 'c' }));
});

// ---------------------------------------------------------------------------
// CDP custom-auth JWT
// ---------------------------------------------------------------------------

function decode(part: string) {
  return JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
}

for (const kind of ['ec', 'rsa'] as const) {
  test(`${kind === 'ec' ? 'ES256' : 'RS256'} JWT verifies against the published JWKS and carries the required claims`, () => {
    const { privateKey } = kind === 'ec'
      ? generateKeyPairSync('ec', { namedCurve: 'P-256' })
      : generateKeyPairSync('rsa', { modulusLength: 2048 });
    const config = cdpJwtConfigFromKey(privateKey, { issuer: 'https://backspace.example', audience: 'cdp-test', keyId: 'k1', ttlSeconds: 600 });
    const { token, expiresAt } = signCdpJwt(config, 'user-uuid-1', 1700000000);
    const [h, p, s] = token.split('.');
    const header = decode(h || '');
    const payload = decode(p || '');
    assert.deepEqual(header, { alg: kind === 'ec' ? 'ES256' : 'RS256', typ: 'JWT', kid: 'k1' });
    assert.equal(payload.iss, 'https://backspace.example');
    assert.equal(payload.aud, 'cdp-test');
    assert.equal(payload.sub, 'user-uuid-1');
    assert.equal(payload.iat, 1700000000);
    assert.equal(payload.exp, 1700000600);
    assert.equal(expiresAt, 1700000600);

    const jwks = cdpJwks(config);
    assert.equal(jwks.keys.length, 1);
    const jwk = jwks.keys[0]!;
    assert.equal(jwk.kid, 'k1');
    assert.equal(jwk.use, 'sig');
    for (const privateMember of ['d', 'p', 'q', 'dp', 'dq', 'qi']) assert.equal(jwk[privateMember], undefined);
    const publicKey = createPublicKey({ key: jwk as never, format: 'jwk' });
    const signature = Buffer.from((s || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    const ok = kind === 'ec'
      ? verify('sha256', new Uint8Array(Buffer.from(`${h}.${p}`)), { key: publicKey, dsaEncoding: 'ieee-p1363' }, new Uint8Array(signature))
      : verify('sha256', new Uint8Array(Buffer.from(`${h}.${p}`)), publicKey, new Uint8Array(signature));
    assert.equal(ok, true);
  });
}

test('CDP JWT config fails closed and never echoes key material', () => {
  assert.throws(() => readCdpJwtConfig({}), CdpJwtNotConfiguredError);
  assert.throws(() => readCdpJwtConfig({ CDP_JWT_ISS: 'i', CDP_JWT_AUD: 'a', CDP_JWT_KID: 'k', CDP_JWT_PRIVATE_KEY: 'not a pem SECRETVALUE' }), (error: unknown) => {
    assert.ok(error instanceof CdpJwtNotConfiguredError);
    assert.ok(!String((error as Error).message).includes('SECRETVALUE'));
    return true;
  });
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pem = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString().replace(/\n/g, '\\n');
  const config = readCdpJwtConfig({ CDP_JWT_ISS: 'i', CDP_JWT_AUD: 'a', CDP_JWT_KID: 'k', CDP_JWT_PRIVATE_KEY: pem, CDP_JWT_TTL_SECONDS: '999999' });
  assert.equal(config.alg, 'ES256');
  assert.equal(config.ttlSeconds, 86400, 'TTL is clamped well under the CDP 7-day maximum');
  assert.ok(!JSON.stringify(config).includes('PRIVATE'), 'serializing the config does not print the key');
  const p384 = generateKeyPairSync('ec', { namedCurve: 'P-384' }).privateKey;
  assert.throws(() => cdpJwtConfigFromKey(p384, { issuer: 'i', audience: 'a', keyId: 'k' }), /P-256/);
});
