const test = require('node:test');
const assert = require('node:assert/strict');
const { parsePhotoCursor } = require('../server/src/routes/photos.js');
const { deriveCollectionKey } = require('../server/src/collection-key.js');

test('photo cursor keeps legacy numeric form and adds id tie-breaker', () => {
  assert.deepEqual(parsePhotoCursor(undefined), { takenAt: 0, id: '' });
  assert.deepEqual(parsePhotoCursor(''), { takenAt: 0, id: '' });
  assert.deepEqual(parsePhotoCursor('1700000000000'), { takenAt: 1700000000000, id: '' });
  assert.deepEqual(parsePhotoCursor('1700000000000:ph-2'), { takenAt: 1700000000000, id: 'ph-2' });
  assert.deepEqual(parsePhotoCursor('abc'), { takenAt: 0, id: '' });
  assert.deepEqual(parsePhotoCursor('-5'), { takenAt: 0, id: '' });
});

test('collection key derives per couple and never echoes the base key', () => {
  const base = Buffer.alloc(32, 7).toString('base64');
  const a = deriveCollectionKey(base, 'c-1');
  const b = deriveCollectionKey(base, 'c-2');
  assert.notEqual(a, base);
  assert.notEqual(a, b, 'different couples must get different inbox keys');
  assert.equal(Buffer.from(a, 'base64').length, 32, 'derived key must stay 32 bytes');
  assert.equal(deriveCollectionKey(base, 'c-1'), a, 'derivation must be deterministic');
  const hex = Buffer.alloc(32, 9).toString('hex');
  assert.equal(Buffer.from(deriveCollectionKey(hex, 'c-1'), 'base64').length, 32, '64-hex base is accepted');
  assert.equal(deriveCollectionKey('', 'c-1'), '', 'missing base key stays empty');
  assert.equal(deriveCollectionKey('short', 'c-1'), 'short', 'invalid base key falls through untouched');
});
