const test = require('node:test');
const assert = require('node:assert');
const { createViewCache } = require('../utils/view-cache.js');

test('view cache reuses the decorated object for the same revision and updatedAt', () => {
  const cache = createViewCache((p) => ({ id: p.id, label: p.caption }));
  const photo = { id: 'p1', caption: '旧', updatedAt: 1 };
  const first = cache.get(photo, 7);
  const second = cache.get(Object.assign({}, photo), 7);
  assert.strictEqual(second, first, 'same source/version must reuse the decorated view');
});

test('view cache invalidates on revision or updatedAt change without clearing other ids', () => {
  let built = 0;
  const cache = createViewCache((p) => { built += 1; return { id: p.id, label: p.caption }; });
  const p1 = { id: 'p1', caption: '甲', updatedAt: 1 };
  const p2 = { id: 'p2', caption: '乙', updatedAt: 1 };
  const first1 = cache.get(p1, 1);
  const first2 = cache.get(p2, 1);
  const nextRevision = cache.get(p1, 2);
  assert.notStrictEqual(nextRevision, first1, 'revision change recomputes the requested slot');
  assert.strictEqual(built, 3, 'revision change does not eagerly rebuild other ids');
  assert.strictEqual(cache.get(p2, 1), first2, 'unrequested ids keep their cached view until revisited');
  const nextUpdated = cache.get(Object.assign({}, p1, { caption: '甲2', updatedAt: 2 }), 2);
  assert.notStrictEqual(nextUpdated, nextRevision, 'updatedAt change recomputes the slot');
  assert.strictEqual(nextUpdated.label, '甲2');
});

test('view cache clear drops all decorated views', () => {
  let built = 0;
  const cache = createViewCache((p) => { built += 1; return { id: p.id }; });
  const photo = { id: 'p1', updatedAt: 1 };
  cache.get(photo, 1);
  cache.get(photo, 1);
  assert.strictEqual(built, 1);
  cache.clear();
  cache.get(photo, 1);
  assert.strictEqual(built, 2);
});
