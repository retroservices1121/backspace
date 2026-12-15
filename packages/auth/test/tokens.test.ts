import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import test from 'node:test';
import { createLocalJWKSet, SignJWT } from 'jose';
import {
  ACCESS_TOKEN_TTL_SECONDS, AUTH_AUDIENCE, AUTH_ISSUER, AuthNotConfiguredError, decodePem, loadSigningKey, publicJwks,
  resetSigningKeyCache, signAccessToken, signingKeyFromPrivateKey, verifyAccessToken,
} from '../src';

function newKey(kid = 'test-kid') {
  return signingKeyFromPrivateKey(generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey, kid);
}

test('signs and verifies an ES256 access token with sub, sid, iss, aud and a 15 minute expiry', async () => {
  const key = newKey();
  const now = Date.now();
  const { token, expiresAt } = await signAccessToken(key, { sub: 'bs_123', sid: 'fam-1' }, now);
  assert.equal(expiresAt.getTime(), (Math.floor(now / 1000) + ACCESS_TOKEN_TTL_SECONDS) * 1000);
  const claims = await verifyAccessToken(token, key.publicKey);
  assert.equal(claims.sub, 'bs_123');
  assert.equal(claims.sid, 'fam-1');
  assert.equal(claims.exp - claims.iat, 15 * 60);
  const header = JSON.parse(Buffer.from(token.split('.')[0]!, 'base64url').toString());
  assert.deepEqual([header.alg, header.kid], ['ES256', 'test-kid']);
});

test('verifies through the published JWKS (the admin path)', async () => {
  const key = newKey();
  const { token } = await signAccessToken(key, { sub: 'bs_abc', sid: 's' });
  const jwks = createLocalJWKSet(publicJwks(key) as never);
  assert.equal((await verifyAccessToken(token, jwks)).sub, 'bs_abc');
});

test('rejects expired tokens, other keys, wrong audience/issuer and missing sid', async () => {
  const key = newKey();
  const other = newKey('other');
  const past = Date.now() - 16 * 60 * 1000;
  const { token: expired } = await signAccessToken(key, { sub: 'a', sid: 's' }, past);
  await assert.rejects(verifyAccessToken(expired, key.publicKey));
  const { token } = await signAccessToken(other, { sub: 'a', sid: 's' });
  await assert.rejects(verifyAccessToken(token, key.publicKey));
  const iat = Math.floor(Date.now() / 1000);
  const wrongAud = await new SignJWT({ sid: 's' }).setProtectedHeader({ alg: 'ES256' }).setSubject('a').setIssuer(AUTH_ISSUER).setAudience('nope').setIssuedAt(iat).setExpirationTime(iat + 60).sign(key.privateKey);
  await assert.rejects(verifyAccessToken(wrongAud, key.publicKey));
  const wrongIss = await new SignJWT({ sid: 's' }).setProtectedHeader({ alg: 'ES256' }).setSubject('a').setIssuer('https://evil').setAudience(AUTH_AUDIENCE).setIssuedAt(iat).setExpirationTime(iat + 60).sign(key.privateKey);
  await assert.rejects(verifyAccessToken(wrongIss, key.publicKey));
  const noSid = await new SignJWT({}).setProtectedHeader({ alg: 'ES256' }).setSubject('a').setIssuer(AUTH_ISSUER).setAudience(AUTH_AUDIENCE).setIssuedAt(iat).setExpirationTime(iat + 60).sign(key.privateKey);
  await assert.rejects(verifyAccessToken(noSid, key.publicKey));
});

test('loads the key from PEM, PEM with literal \\n, or base64 PEM; refuses to run keyless in production', () => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pem = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  assert.equal(decodePem(pem), pem.trim());
  assert.equal(decodePem(pem.trim().replace(/\n/g, '\\n')), pem.trim());
  assert.equal(decodePem(Buffer.from(pem).toString('base64')), pem.trim());

  resetSigningKeyCache();
  const loaded = loadSigningKey({ AUTH_JWT_PRIVATE_KEY: Buffer.from(pem).toString('base64'), AUTH_JWT_KID: 'k1', NODE_ENV: 'production' });
  assert.equal(loaded.kid, 'k1');
  assert.equal(loaded.ephemeral, false);

  resetSigningKeyCache();
  assert.throws(() => loadSigningKey({ NODE_ENV: 'production' }), AuthNotConfiguredError);
  resetSigningKeyCache();
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  assert.throws(() => loadSigningKey({ AUTH_JWT_PRIVATE_KEY: rsa, NODE_ENV: 'production' }), AuthNotConfiguredError);

  resetSigningKeyCache();
  const originalWarn = console.warn;
  console.warn = () => undefined;
  try {
    assert.equal(loadSigningKey({ NODE_ENV: 'development' }).ephemeral, true);
  } finally {
    console.warn = originalWarn;
    resetSigningKeyCache();
  }
});
