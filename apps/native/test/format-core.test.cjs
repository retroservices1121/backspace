// Relative time, compact counts and media URLs. Runs against the CommonJS build of src/lib/format-core.ts
// and src/lib/media/media-url-core.ts (see tsconfig.test.json).
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const { compactCount, relativeTime } = require('../dist/test-build/lib/format-core.js');
const { isVideoMedia, mediaUrl } = require('../dist/test-build/lib/media/media-url-core.js');

test('relativeTime abbreviates like the web post header', () => {
  const now = new Date(2026, 11, 15, 12, 0, 0).getTime();
  const ago = (ms) => new Date(now - ms).toISOString();
  assert.equal(relativeTime(ago(10_000), now), 'now');
  assert.equal(relativeTime(ago(-60_000), now), 'now', 'future (clock skew)');
  assert.equal(relativeTime(ago(5 * 60_000), now), '5m');
  assert.equal(relativeTime(ago(3 * 3_600_000), now), '3h');
  assert.equal(relativeTime(ago(2 * 86_400_000), now), '2d');
  assert.equal(relativeTime(new Date(2026, 2, 4, 9), now), 'Mar 4');
  assert.equal(relativeTime(new Date(2025, 2, 4, 9), now), 'Mar 4, 2025');
  assert.equal(relativeTime('not a date', now), '');
});

test('compactCount', () => {
  assert.equal(compactCount(0), '0');
  assert.equal(compactCount(-3), '0');
  assert.equal(compactCount(Number.NaN), '0');
  assert.equal(compactCount(999), '999');
  assert.equal(compactCount(1000), '1K');
  assert.equal(compactCount(1250), '1.2K');
  assert.equal(compactCount(12_900), '12K');
  assert.equal(compactCount(1_550_000), '1.5M');
  assert.equal(compactCount(25_000_000), '25M');
  assert.equal(compactCount(2_000_000_000), '2B');
});

test('mediaUrl resolves R2 and URL hosts only', () => {
  assert.equal(mediaUrl({ host: 'R2', path: '/posts/u/1.jpg' }, 'https://media.example.com/'), 'https://media.example.com/posts/u/1.jpg');
  assert.equal(mediaUrl({ host: 'R2', path: 'a.jpg' }, ''), null, 'no origin configured');
  assert.equal(mediaUrl({ host: 'R2', path: 'a.jpg' }, 'ftp://x'), null);
  assert.equal(mediaUrl({ host: 'URL', path: 'https://cdn.example.com/a.png' }, undefined), 'https://cdn.example.com/a.png');
  assert.equal(mediaUrl({ host: 'URL', path: 'javascript:alert(1)' }, undefined), null);
  assert.equal(mediaUrl({ host: 'FIREBASE', path: 'avatars/a.png' }, 'https://m.example.com'), null);
  assert.equal(mediaUrl(null, 'https://m.example.com'), null);
});

test('isVideoMedia', () => {
  assert.equal(isVideoMedia({ path: 'posts/a/b.mp4' }), true);
  assert.equal(isVideoMedia({ path: 'x', fileExtension: 'MOV' }), true);
  assert.equal(isVideoMedia({ path: 'posts/a/b.jpg', fileExtension: 'jpg' }), false);
});
