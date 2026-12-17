const test = require('node:test');
const assert = require('node:assert/strict');
const { saveSource } = require('../utils/lightbox-view.js');

test('saveSource prefers a local original over everything else', () => {
  const src = saveSource({ origPath: '/usr/ca-photos/a.jpg', path: '/usr/ca-cache/ph-1.jpg', remoteUrls: { orig: '/files/orig/ph-1' } }, (p) => p.indexOf('/usr/') === 0);
  assert.deepEqual(src, { kind: 'file', path: '/usr/ca-photos/a.jpg' });
});

test('saveSource downloads the remote original instead of saving the cached comp', () => {
  const src = saveSource({ path: '/usr/ca-cache/ph-1.jpg', remoteUrls: { orig: '/files/orig/ph-1' } }, () => true);
  assert.deepEqual(src, { kind: 'remote', url: '/files/orig/ph-1' });
});

test('saveSource falls back to the displayed copy when no original exists anywhere', () => {
  assert.deepEqual(saveSource({ path: '/usr/ca-cache/ph-1.jpg' }, () => true), { kind: 'file', path: '/usr/ca-cache/ph-1.jpg' });
  assert.deepEqual(saveSource({ compPath: '/usr/ca-photos/c.jpg' }, () => false), { kind: 'file', path: '/usr/ca-photos/c.jpg' });
  assert.deepEqual(saveSource({}, () => false), { kind: 'file', path: '' });
});

test('saveSource never routes videos through the original-image branch', () => {
  const src = saveSource({ media: 'video', path: '/usr/ca-photos/v.mp4', origPath: '/usr/v.orig', remoteUrls: { orig: '/files/orig/v' } }, () => true);
  assert.deepEqual(src, { kind: 'file', path: '/usr/ca-photos/v.mp4' });
});
