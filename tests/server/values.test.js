const test = require('node:test');
const assert = require('node:assert/strict');
const { numOrNull, numOr, ORIG_STATUSES, isSafePhotoId, origStatusOr } = require('../../server/src/values.js');

test('numOrNull keeps zero and rejects non-numbers', () => {
  assert.equal(numOrNull(0), 0, 'equator / prime meridian must survive');
  assert.ok(numOrNull(-0) === 0, '-0 is still a valid coordinate');
  assert.equal(numOrNull(30.25), 30.25);
  assert.equal(numOrNull('30.25'), null, 'strings are not silently cast');
  assert.equal(numOrNull(undefined), null);
  assert.equal(numOrNull(null), null);
  assert.equal(numOrNull(NaN), null);
  assert.equal(numOrNull(Infinity), null);
});

test('numOr keeps zero instead of falling back', () => {
  assert.equal(numOr(0, 0.5), 0, 'order 0 is legal');
  assert.equal(numOr(undefined, 0.5), 0.5);
  assert.equal(numOr('0', 0.5), 0.5);
  assert.equal(numOr(NaN, 1), 1);
});

test('origStatusOr accepts only known statuses including skipped', () => {
  assert.ok(ORIG_STATUSES.includes('skipped'));
  assert.equal(origStatusOr('skipped', 'pending'), 'skipped');
  assert.equal(origStatusOr('done', 'pending'), 'done');
  assert.equal(origStatusOr('bogus', 'pending'), 'pending');
  assert.equal(origStatusOr(null, 'failed'), 'failed');
  assert.equal(origStatusOr(1, 'pending'), 'pending');
});

test('isSafePhotoId accepts bounded safe ids and rejects traversal or non-strings', () => {
  assert.equal(isSafePhotoId('ph-1_A'), true);
  assert.equal(isSafePhotoId('a'.repeat(40)), true);
  assert.equal(isSafePhotoId('a'.repeat(41)), false);
  assert.equal(isSafePhotoId(''), false);
  assert.equal(isSafePhotoId('../x'), false);
  assert.equal(isSafePhotoId('a/b'), false);
  assert.equal(isSafePhotoId('a b'), false);
  assert.equal(isSafePhotoId(123), false);
  assert.equal(isSafePhotoId(null), false);
});
