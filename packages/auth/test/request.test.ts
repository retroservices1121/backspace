import assert from 'node:assert/strict';
import test from 'node:test';

import { authRequestError } from '../src/request';

const browser = {
  contentType: 'application/json',
  host: 'app.example',
  requiresOrigin: true,
};
const origin = 'https://app.example';

test('auth accepts only JSON, including charset parameters, before checking origin', () => {
  for (const contentType of [undefined, 'text/plain', 'application/x-www-form-urlencoded',
    'multipart/form-data', 'application/jsonp', 'application/json,text/plain']) {
    assert.equal(authRequestError({ ...browser, contentType }), 415);
  }
  assert.equal(authRequestError({ ...browser, origin, contentType: 'Application/JSON; charset=UTF-8' }), null);
});

test('browser requests require an exact trusted origin or a same-origin Referer', () => {
  assert.equal(authRequestError(browser), 403);
  assert.equal(authRequestError({ ...browser, origin }), null);
  const referer = origin + '/login?next=/';
  assert.equal(authRequestError({ ...browser, referer }), null);
  assert.equal(authRequestError({ ...browser, referer: 'https://evil.example/login' }), 403);
  for (const invalid of ['', 'null', 'invalid', origin + '.evil.example', origin + ':8443',
    origin + '/login', 'https://appleid.apple.com', 'ftp://app.example']) {
    assert.equal(authRequestError({ ...browser, origin: invalid, referer }), 403);
  }
});

test('configured public origin is trusted behind a proxy', () => {
  const request = { ...browser, host: 'internal', configuredOrigin: origin + '/' };
  assert.equal(authRequestError({ ...request, origin }), null);
  assert.equal(authRequestError({ ...request, origin: 'http://app.example' }), 403);
});

test('native and proxy requests may omit origin but cannot supply a foreign one', () => {
  const native = { ...browser, requiresOrigin: false };
  assert.equal(authRequestError(native), null);
  assert.equal(authRequestError({ ...native, origin: 'https://evil.example' }), 403);
  assert.equal(authRequestError({ ...native, contentType: 'text/plain' }), 415);
});
