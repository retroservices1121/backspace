import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, type KeyObject } from 'node:crypto';
import test from 'node:test';
import { createLocalJWKSet, exportJWK, SignJWT } from 'jose';
import { APPLE_ISSUER, appleAudiencesFromEnv, googleAudiencesFromEnv, IdentityTokenError, verifyAppleIdentityToken, verifyGoogleIdToken } from '../src';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const attacker = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;

async function jwks() {
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  return createLocalJWKSet({ keys: [jwk] } as never);
}

async function idToken(claims: Record<string, unknown>, opts: { iss: string; aud: string; key?: KeyObject; expSeconds?: number }) {
  const iat = Math.floor(Date.now() / 1000);
  return new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(opts.iss).setAudience(opts.aud)
    .setSubject('001234.abcd').setIssuedAt(iat).setExpirationTime(iat + (opts.expSeconds ?? 600)).sign(opts.key ?? privateKey);
}

const raw = 'raw-nonce-0123456789abcdef';
const hashed = createHash('sha256').update(raw).digest('hex');

test('Apple: valid token with matching hashed nonce', async () => {
  const getKey = await jwks();
  const token = await idToken({ nonce: hashed, email: 'X@privaterelay.appleid.com', email_verified: 'true', is_private_email: 'true' }, { iss: APPLE_ISSUER, aud: 'to.backspace.app' });
  const id = await verifyAppleIdentityToken(token, { audiences: ['to.backspace.app'], rawNonce: raw, getKey });
  assert.deepEqual(id, { provider: 'apple', subject: '001234.abcd', email: 'x@privaterelay.appleid.com', emailVerified: true, isPrivateEmail: true });
});

test('Apple: missing or wrong nonce, wrong audience/issuer/signature, expired → rejected', async () => {
  const getKey = await jwks();
  const good = await idToken({ nonce: hashed }, { iss: APPLE_ISSUER, aud: 'to.backspace.app' });
  await assert.rejects(verifyAppleIdentityToken(good, { audiences: ['to.backspace.app'], rawNonce: undefined, getKey }), (e: unknown) => e instanceof IdentityTokenError && e.code === 'nonce_required');
  await assert.rejects(verifyAppleIdentityToken(good, { audiences: ['to.backspace.app'], rawNonce: 'another-raw-nonce-xxxxxxxx', getKey }), (e: unknown) => e instanceof IdentityTokenError && e.code === 'nonce_mismatch');
  // raw nonce in the token (client forgot to hash) must not pass
  const unhashed = await idToken({ nonce: raw }, { iss: APPLE_ISSUER, aud: 'to.backspace.app' });
  await assert.rejects(verifyAppleIdentityToken(unhashed, { audiences: ['to.backspace.app'], rawNonce: raw, getKey }));
  const noNonceClaim = await idToken({}, { iss: APPLE_ISSUER, aud: 'to.backspace.app' });
  await assert.rejects(verifyAppleIdentityToken(noNonceClaim, { audiences: ['to.backspace.app'], rawNonce: raw, getKey }));
  const wrongAud = await idToken({ nonce: hashed }, { iss: APPLE_ISSUER, aud: 'com.other.app' });
  await assert.rejects(verifyAppleIdentityToken(wrongAud, { audiences: ['to.backspace.app'], rawNonce: raw, getKey }));
  const wrongIss = await idToken({ nonce: hashed }, { iss: 'https://accounts.google.com', aud: 'to.backspace.app' });
  await assert.rejects(verifyAppleIdentityToken(wrongIss, { audiences: ['to.backspace.app'], rawNonce: raw, getKey }));
  const forged = await idToken({ nonce: hashed }, { iss: APPLE_ISSUER, aud: 'to.backspace.app', key: attacker });
  await assert.rejects(verifyAppleIdentityToken(forged, { audiences: ['to.backspace.app'], rawNonce: raw, getKey }));
  const expired = await idToken({ nonce: hashed }, { iss: APPLE_ISSUER, aud: 'to.backspace.app', expSeconds: -120 });
  await assert.rejects(verifyAppleIdentityToken(expired, { audiences: ['to.backspace.app'], rawNonce: raw, getKey }));
});

test('Apple: the web Services ID is an accepted audience when configured', async () => {
  const getKey = await jwks();
  const audiences = appleAudiencesFromEnv({ APPLE_WEB_SERVICE_ID: 'to.backspace.web' });
  assert.deepEqual(audiences, ['to.backspace.app', 'to.backspace.web']);
  const token = await idToken({ nonce: hashed, email: 'a@b.co', email_verified: true }, { iss: APPLE_ISSUER, aud: 'to.backspace.web' });
  assert.equal((await verifyAppleIdentityToken(token, { audiences, rawNonce: raw, getKey })).emailVerified, true);
});

test('Google: both issuers, configured audiences, email_verified, optional nonce', async () => {
  const getKey = await jwks();
  const audiences = googleAudiencesFromEnv({ GOOGLE_CLIENT_IDS: 'web.apps.googleusercontent.com, ios.apps.googleusercontent.com' });
  assert.equal(audiences.length, 2);
  for (const iss of ['accounts.google.com', 'https://accounts.google.com']) {
    const token = await idToken({ email: 'P@gmail.com', email_verified: true }, { iss, aud: 'web.apps.googleusercontent.com' });
    assert.deepEqual(await verifyGoogleIdToken(token, { audiences, getKey }), { provider: 'google', subject: '001234.abcd', email: 'p@gmail.com', emailVerified: true });
  }
  const unverified = await idToken({ email: 'p@gmail.com', email_verified: false }, { iss: 'accounts.google.com', aud: 'web.apps.googleusercontent.com' });
  assert.equal((await verifyGoogleIdToken(unverified, { audiences, getKey })).emailVerified, false);

  const withNonce = await idToken({ nonce: 'n-123' }, { iss: 'accounts.google.com', aud: 'web.apps.googleusercontent.com' });
  assert.ok(await verifyGoogleIdToken(withNonce, { audiences, nonce: 'n-123', getKey }));
  await assert.rejects(verifyGoogleIdToken(withNonce, { audiences, nonce: 'other', getKey }));
  const noNonce = await idToken({}, { iss: 'accounts.google.com', aud: 'web.apps.googleusercontent.com' });
  await assert.rejects(verifyGoogleIdToken(noNonce, { audiences, nonce: 'n-123', getKey }));

  const wrongAud = await idToken({}, { iss: 'accounts.google.com', aud: 'someone-else' });
  await assert.rejects(verifyGoogleIdToken(wrongAud, { audiences, getKey }));
  const wrongIss = await idToken({}, { iss: APPLE_ISSUER, aud: 'web.apps.googleusercontent.com' });
  await assert.rejects(verifyGoogleIdToken(wrongIss, { audiences, getKey }));
  await assert.rejects(verifyGoogleIdToken(noNonce, { audiences: [], getKey }), (e: unknown) => (e as { status?: number }).status === 503);
});

test('Google email authority requires verification and an exact Gmail or hosted domain', async () => {
  const getKey = await jwks();
  for (const [email, hd, verified, expected] of [
    ['p@GOOGLEMAIL.com', undefined, true, true],
    ['p@example.com', 'EXAMPLE.COM', true, true],
    ['p@example.com', undefined, true, false],
    ['p@example.com', 'other.example.com', true, false],
    ['p@example.com', 'example.com', false, false],
    ['p@notgmail.com', undefined, true, false],
    ['p@gmail.com', undefined, 'true', false],
    ['p@x@gmail.com', undefined, true, false],
  ] as const) {
    const token = await idToken({ email, hd, email_verified: verified }, { iss: 'accounts.google.com', aud: 'web' });
    const identity = await verifyGoogleIdToken(token, { audiences: ['web'], getKey });
    assert.equal(identity.emailVerified, expected, email);
  }
});
