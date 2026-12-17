const test = require('node:test');
const assert = require('node:assert');
const { createStore } = require('../utils/store.js');

test('store load reads small keys before photos and outbox', () => {
  const reads = [];
  const storage = {
    get(key) {
      reads.push(key);
      return null;
    },
    set() {}
  };
  createStore(storage, { legacyBgMigration: null });
  assert.deepStrictEqual(reads, [
    'ca.v1.meta',
    'ca.v1.seq',
    'ca.v1.cursor',
    'ca.v1.albums',
    'ca.v1.comments',
    'ca.v1.likes',
    'ca.v1.anniversaries',
    'ca.v1.wishes',
    'ca.v1.checkins',
    'ca.v1.failed',
    'ca.v1.outbox',
    'ca.v1.photos',
    'ca.v1.ossPool'
  ]);
});
