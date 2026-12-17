const test = require('node:test');
const assert = require('node:assert');
const { mediaWindow, nextPreloadId, preloadNeighbors } = require('../utils/media-window');

const list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];

test('media window keeps global indexes at head, middle and tail', () => {
  assert.deepStrictEqual(mediaWindow(list, 0).slots.map(slot => [slot.slot, slot.photo.id]), [[0, 'a'], [1, 'b']]);
  assert.deepStrictEqual(mediaWindow(list, 1).slots.map(slot => [slot.slot, slot.photo.id]), [[-1, 'a'], [0, 'b'], [1, 'c']]);
  assert.deepStrictEqual(mediaWindow(list, 3).slots.map(slot => [slot.slot, slot.photo.id]), [[-1, 'c'], [0, 'd']]);
  assert.strictEqual(mediaWindow(list, 3).total, 4);
  assert.strictEqual(mediaWindow(list, 99).current.id, 'd');
});

test('media window handles empty, one and deleted current media', () => {
  assert.deepStrictEqual(mediaWindow([], 0), { slots: [], globalIndex: 0, current: null, total: 0 });
  assert.strictEqual(mediaWindow([{ id: 'only' }], 0).slots.length, 1);
  assert.strictEqual(mediaWindow(list.slice(1), 0).current.id, 'b');
  assert.strictEqual(nextPreloadId(list, 1, 'next'), 'c');
  assert.strictEqual(nextPreloadId(list, 1, 'prev'), 'a');
  assert.strictEqual(nextPreloadId([], 0, 'next'), null);
});

function pageSpread(id, extra) {
  return Object.assign({
    type: 'page',
    id: id,
    thumb: '/t/' + id + '.jpg',
    path: '/o/' + id + '.jpg'
  }, extra || {});
}

function bookSpreadsFixture() {
  return [
    { type: 'cover' },
    pageSpread('p1'),
    pageSpread('p2'),
    pageSpread('p3'),
    pageSpread('p4')
  ];
}

test('preloadNeighbors picks the immediate prev and next real page with thumb src', () => {
  const spreads = bookSpreadsFixture();
  const before = JSON.stringify(spreads);
  const out = preloadNeighbors(spreads, 2);
  assert.deepStrictEqual(out, [
    { id: 'p1', src: '/t/p1.jpg', direction: 'prev' },
    { id: 'p3', src: '/t/p3.jpg', direction: 'next' }
  ]);
  assert.strictEqual(JSON.stringify(spreads), before, 'must not mutate spreads');
});

test('preloadNeighbors handles cover, first page, last page and clamps out-of-range indexes', () => {
  const spreads = bookSpreadsFixture();
  assert.deepStrictEqual(preloadNeighbors(spreads, 0), [
    { id: 'p1', src: '/t/p1.jpg', direction: 'next' }
  ]);
  assert.deepStrictEqual(preloadNeighbors(spreads, 1), [
    { id: 'p2', src: '/t/p2.jpg', direction: 'next' }
  ]);
  assert.deepStrictEqual(preloadNeighbors(spreads, 4), [
    { id: 'p3', src: '/t/p3.jpg', direction: 'prev' }
  ]);
  assert.deepStrictEqual(preloadNeighbors(spreads, 99), [
    { id: 'p3', src: '/t/p3.jpg', direction: 'prev' }
  ]);
  assert.deepStrictEqual(preloadNeighbors(spreads, -5), [
    { id: 'p1', src: '/t/p1.jpg', direction: 'next' }
  ]);
});

test('preloadNeighbors is safe for empty, cover-only and single-page albums', () => {
  assert.deepStrictEqual(preloadNeighbors([], 0), []);
  assert.deepStrictEqual(preloadNeighbors(null, 0), []);
  assert.deepStrictEqual(preloadNeighbors([{ type: 'cover' }], 0), []);
  const single = [{ type: 'cover' }, pageSpread('only')];
  assert.deepStrictEqual(preloadNeighbors(single, 0), [
    { id: 'only', src: '/t/only.jpg', direction: 'next' }
  ]);
  assert.deepStrictEqual(preloadNeighbors(single, 1), [], 'single page has no page neighbour on either side');
});

test('preloadNeighbors falls back from thumb to compPath to path and skips pages without any src', () => {
  const spreads = [
    { type: 'cover' },
    pageSpread('legacy', { thumb: '', path: '/o/legacy.jpg' }),
    pageSpread('cur'),
    pageSpread('comp', { thumb: '', compPath: '/c/comp.jpg', path: '/o/comp.jpg' }),
    pageSpread('empty', { thumb: '', path: '' })
  ];
  const out = preloadNeighbors(spreads, 2);
  assert.deepStrictEqual(out, [
    { id: 'legacy', src: '/o/legacy.jpg', direction: 'prev' },
    { id: 'comp', src: '/c/comp.jpg', direction: 'next' }
  ], 'thumb wins, then compPath, then path; empty src never renders a blank preload node');
  const noSrc = preloadNeighbors(spreads, 3);
  assert.deepStrictEqual(noSrc, [
    { id: 'cur', src: '/t/cur.jpg', direction: 'prev' }
  ], 'neighbour without any usable src is omitted');
});

test('preloadNeighbors skips ids already rendered and never repeats an id', () => {
  const spreads = bookSpreadsFixture();
  assert.deepStrictEqual(preloadNeighbors(spreads, 2, { skipIds: ['p3'] }), [
    { id: 'p1', src: '/t/p1.jpg', direction: 'prev' }
  ]);
  assert.deepStrictEqual(preloadNeighbors(spreads, 2, { skipIds: new Set(['p1', 'p3']) }), []);
  const dup = [pageSpread('dup'), pageSpread('cur'), pageSpread('dup')];
  assert.deepStrictEqual(preloadNeighbors(dup, 1), [
    { id: 'dup', src: '/t/dup.jpg', direction: 'prev' }
  ], 'same id on both sides appears once');
  const fakePage = [
    { type: 'cover', id: 'cover-id' },
    pageSpread('cur'),
    { type: 'cover', id: 'cover-next' }
  ];
  assert.deepStrictEqual(preloadNeighbors(fakePage, 1), [], 'only real page spreads are preloaded');
});
