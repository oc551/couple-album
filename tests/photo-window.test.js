const test = require('node:test');
const assert = require('node:assert');
const { photoWindow } = require('../utils/photo-window.js');

test('photoWindow returns an empty window for empty or non-array input', () => {
  for (const input of [[], null, undefined, 'nope']) {
    assert.deepStrictEqual(photoWindow(input, 60), {
      items: [],
      total: 0,
      visibleCount: 0,
      hasMore: false
    });
  }
});

test('photoWindow caps the requested count at the list length and keeps order', () => {
  const list = Array.from({ length: 500 }, (_, i) => ({ id: 'p' + i }));
  const win = photoWindow(list, 60);
  assert.strictEqual(win.total, 500);
  assert.strictEqual(win.visibleCount, 60);
  assert.strictEqual(win.items.length, 60);
  assert.strictEqual(win.items[0].id, 'p0');
  assert.strictEqual(win.items[59].id, 'p59');
  assert.strictEqual(win.hasMore, true);
  assert.strictEqual(list.length, 500, 'must not mutate the source list');
});

test('photoWindow reports no more pages when the list fits or the request exceeds it', () => {
  assert.deepStrictEqual(photoWindow([1, 2, 3], 60), {
    items: [1, 2, 3],
    total: 3,
    visibleCount: 3,
    hasMore: false
  });
  const big = photoWindow(new Array(20).fill(0), 999);
  assert.strictEqual(big.visibleCount, 20);
  assert.strictEqual(big.hasMore, false);
});

test('photoWindow treats invalid counts as zero instead of throwing', () => {
  const list = [1, 2, 3];
  for (const count of [undefined, null, NaN, 'abc', -5, Infinity, 2.9]) {
    const win = photoWindow(list, count);
    const expected = count === Infinity ? 3 : count === 2.9 ? 2 : 0;
    assert.strictEqual(win.visibleCount, expected, 'count=' + String(count));
    assert.strictEqual(win.items.length, expected);
    assert.strictEqual(win.hasMore, expected < list.length);
  }
});
