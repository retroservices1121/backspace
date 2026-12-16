// Post attachment rules tests. Runs against the CommonJS build of src/lib/media/post-media-core.ts.
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const { assetContentType, assetExtension, MAX_POST_IMAGE_BYTES, MAX_POST_VIDEO_BYTES, postAssetKind, postAssetLimit, postAssetSizeError } = require('../dist/test-build/lib/media/post-media-core.js');

test('postAssetKind tells images, GIFs and videos apart', () => {
  assert.equal(postAssetKind({ uri: 'file:///a/b.jpg', type: 'image' }), 'image');
  assert.equal(postAssetKind({ uri: 'file:///a/b.gif', type: 'image' }), 'gif');
  assert.equal(postAssetKind({ uri: 'file:///a/b', mimeType: 'image/gif' }), 'gif');
  assert.equal(postAssetKind({ uri: 'file:///a/b.mov', type: 'video' }), 'video');
  assert.equal(postAssetKind({ uri: 'file:///a/b', mimeType: 'video/mp4' }), 'video');
  assert.equal(postAssetKind({ uri: 'file:///a/clip.m4v' }), 'video');
});

test('extension and content type come from the file, name or MIME type', () => {
  assert.equal(assetExtension({ uri: 'file:///x/IMG_1.HEIC?x=1' }), 'heic');
  assert.equal(assetExtension({ uri: 'ph://asset', fileName: 'clip.MOV' }), 'mov');
  assert.equal(assetExtension({ uri: 'ph://asset', mimeType: 'video/quicktime' }), 'mov');
  assert.equal(assetExtension({ uri: 'ph://asset' }), 'jpg');
  assert.equal(assetContentType({ uri: 'file:///a.mov' }), 'video/quicktime');
  assert.equal(assetContentType({ uri: 'file:///a.mp4', mimeType: 'video/mp4' }), 'video/mp4');
  assert.equal(assetContentType({ uri: 'file:///a.gif' }), 'image/gif');
  assert.equal(assetContentType({ uri: 'file:///a.xyz' }), 'application/octet-stream');
});

test('size limits: 10 MB images and GIFs, 100 MB videos', () => {
  assert.equal(postAssetLimit('image'), MAX_POST_IMAGE_BYTES);
  assert.equal(postAssetLimit('gif'), MAX_POST_IMAGE_BYTES);
  assert.equal(postAssetLimit('video'), MAX_POST_VIDEO_BYTES);
  assert.equal(postAssetSizeError({ uri: 'a.jpg', fileSize: MAX_POST_IMAGE_BYTES }), null);
  assert.match(postAssetSizeError({ uri: 'a.jpg', fileSize: MAX_POST_IMAGE_BYTES + 1 }), /image is larger than 10 MB/);
  assert.match(postAssetSizeError({ uri: 'a.gif', fileSize: MAX_POST_IMAGE_BYTES + 1 }), /GIF is larger than 10 MB/);
  assert.equal(postAssetSizeError({ uri: 'a.mov', type: 'video', fileSize: 50_000_000 }), null);
  assert.match(postAssetSizeError({ uri: 'a.mov', type: 'video', fileSize: MAX_POST_VIDEO_BYTES + 1 }), /video is larger than 100 MB/);
  assert.equal(postAssetSizeError({ uri: 'a.mov', type: 'video' }), null);
});
