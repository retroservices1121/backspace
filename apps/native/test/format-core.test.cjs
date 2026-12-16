// Relative time, compact counts and media URLs. Runs against the CommonJS build of src/lib/format-core.ts
// and src/lib/media/media-url-core.ts (see tsconfig.test.json).
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const { compactCount, relativeTime } = require('../dist/test-build/lib/format-core.js');
const { isVideoMedia, mediaBucket, mediaUrl, supabaseSignedUrl, supabaseSignRequest } = require('../dist/test-build/lib/media/media-url-core.js');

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

test('mediaUrl resolves R2, URL and legacy Firebase hosts', () => {
  const r2 = (origin) => ({ r2: origin });
  assert.equal(mediaUrl({ host: 'R2', path: '/posts/u/1.jpg' }, r2('https://media.example.com/')), 'https://media.example.com/posts/u/1.jpg');
  assert.equal(mediaUrl({ host: 'R2', path: 'a.jpg' }, r2('')), null, 'no origin configured');
  assert.equal(mediaUrl({ host: 'R2', path: 'a.jpg' }, r2('ftp://x')), null);
  assert.equal(mediaUrl({ host: 'URL', path: 'https://cdn.example.com/a.png' }, {}), 'https://cdn.example.com/a.png');
  assert.equal(mediaUrl({ host: 'URL', path: 'javascript:alert(1)' }, {}), null);
  assert.equal(
    mediaUrl({ host: 'FIREBASE', path: 'avatars/u 1/a.png' }, { firebaseBucket: 'demo.appspot.com' }),
    'https://firebasestorage.googleapis.com/v0/b/demo.appspot.com/o/avatars%2Fu%201%2Fa.png?alt=media',
  );
  assert.equal(mediaUrl({ host: 'FIREBASE', path: 'avatars/a.png' }, { r2: 'https://m.example.com' }), null, 'no bucket configured');
  assert.equal(mediaUrl({ host: 'FIREBASE', path: 'a.png' }, { firebaseBucket: 'evil.com/x?' }), null);
  assert.equal(mediaUrl({ host: 'SUPABASE', path: 'a.png' }, { r2: 'https://m.example.com' }), null, 'needs signing');
  assert.equal(mediaUrl({ host: 'NONE', path: 'a.png' }, { r2: 'https://m.example.com' }), null);
  assert.equal(mediaUrl(null, r2('https://m.example.com')), null);
});

test('legacy Supabase media signing', () => {
  assert.equal(mediaBucket('COMMUNITY_AVATAR'), 'avatars');
  assert.equal(mediaBucket('POST'), 'posts');
  assert.equal(mediaBucket(undefined), 'errors');
  const request = supabaseSignRequest({ host: 'SUPABASE', path: 'u1/a b.png', type: 'AVATAR' }, 'https://p.supabase.co/');
  assert.deepEqual(request, { url: 'https://p.supabase.co/storage/v1/object/sign/avatars/u1/a%20b.png', storageBase: 'https://p.supabase.co/storage/v1' });
  assert.equal(supabaseSignRequest({ host: 'R2', path: 'a.png' }, 'https://p.supabase.co'), null);
  assert.equal(supabaseSignRequest({ host: 'SUPABASE', path: 'a.png' }, ''), null);
  assert.equal(supabaseSignedUrl('https://p.supabase.co/storage/v1', { signedURL: '/object/sign/avatars/a.png?token=t' }), 'https://p.supabase.co/storage/v1/object/sign/avatars/a.png?token=t');
  assert.equal(supabaseSignedUrl('https://p.supabase.co/storage/v1', { signedURL: 'https://cdn.example/a.png' }), 'https://cdn.example/a.png');
  assert.equal(supabaseSignedUrl('https://p.supabase.co/storage/v1', { error: 'nope' }), null);
  assert.equal(supabaseSignedUrl('https://p.supabase.co/storage/v1', null), null);
});

test('isVideoMedia', () => {
  assert.equal(isVideoMedia({ path: 'posts/a/b.mp4' }), true);
  assert.equal(isVideoMedia({ path: 'x', fileExtension: 'MOV' }), true);
  assert.equal(isVideoMedia({ path: 'posts/a/b.jpg', fileExtension: 'jpg' }), false);
});

const { postMediaItems } = require('../dist/test-build/lib/media/media-url-core.js');

test('postMediaItems keeps videos (a video-only post is not empty) and drops unresolvable rows', () => {
  const video = { path: 'posts/a/clip.mp4' };
  const image = { path: 'posts/a/pic.jpg', fileExtension: 'jpg' };
  const broken = { path: 'posts/a/missing.png' };
  const all = () => true;
  assert.deepEqual(postMediaItems([video], all), [{ media: video, kind: 'video' }]);
  assert.deepEqual(postMediaItems([image, video, broken], (m) => m !== broken), [{ media: image, kind: 'image' }, { media: video, kind: 'video' }]);
  assert.deepEqual(postMediaItems(undefined, all), []);
  assert.deepEqual(postMediaItems(null, all), []);
});
