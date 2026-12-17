const test = require('node:test');
const assert = require('node:assert');
const { createCache, memoryFs } = require('../utils/cache.js');
const { memoryStorage } = require('../utils/store.js');

function setup(limitMB) {
  const fs = memoryFs();
  const storage = memoryStorage();
  const cache = createCache({ fs, storage, root: '/cache', getLimit: () => limitMB * 1024 * 1024 });
  return { fs, storage, cache };
}

test('admit tracks usage and persists index', () => {
  const { fs, storage, cache } = setup(1);
  fs.writeFake('/cache/a.jpg', 1000);
  cache.admit('/cache/a.jpg', 1000, 'thumb');
  assert.strictEqual(cache.usage(), 1000);
  assert.strictEqual(cache.has('/cache/a.jpg'), true);
  const again = createCache({ fs, storage, root: '/cache', getLimit: () => 1024 * 1024 });
  assert.strictEqual(again.usage(), 1000);
  assert.strictEqual(again.has('/cache/a.jpg'), true);
});

test('LRU eviction respects budget and kind priority', () => {
  const { fs, cache } = setup(1);
  const MB = 1024 * 1024;
  fs.writeFake('/cache/t.jpg', 0.4 * MB);
  fs.writeFake('/cache/c.jpg', 0.4 * MB);
  fs.writeFake('/cache/o.jpg', 0.4 * MB);
  cache.admit('/cache/t.jpg', 0.4 * MB, 'thumb');
  cache.admit('/cache/c.jpg', 0.4 * MB, 'comp');
  const evicted = cache.admit('/cache/o.jpg', 0.4 * MB, 'orig');
  assert.ok(cache.usage() <= MB);
  assert.deepStrictEqual(evicted, ['/cache/o.jpg']);
  assert.strictEqual(cache.has('/cache/t.jpg'), true);
  assert.strictEqual(cache.has('/cache/c.jpg'), true);
});

test('touch refreshes recency so LRU evicts oldest touched', () => {
  const { fs, cache } = setup(1.5);
  const MB = 1024 * 1024;
  fs.writeFake('/cache/1.jpg', 0.6 * MB);
  fs.writeFake('/cache/2.jpg', 0.6 * MB);
  cache.admit('/cache/1.jpg', 0.6 * MB, 'thumb');
  cache.admit('/cache/2.jpg', 0.6 * MB, 'thumb');
  cache.touch('/cache/1.jpg');
  fs.writeFake('/cache/3.jpg', 0.6 * MB);
  const evicted = cache.admit('/cache/3.jpg', 0.6 * MB, 'thumb');
  assert.deepStrictEqual(evicted, ['/cache/2.jpg']);
});

test('cache keys include media extension and removeFor cleans gif/mp4', () => {
  const { fs, cache } = setup(10);
  const gifPath = cache.pathFor('comp', 'ph-g', 'gif');
  const mp4Path = cache.pathFor('comp', 'ph-v', 'mp4');
  assert.ok(gifPath.endsWith('comp-ph-g.gif'));
  assert.ok(mp4Path.endsWith('comp-ph-v.mp4'));
  fs.writeFake(gifPath, 10);
  fs.writeFake(mp4Path, 10);
  cache.admit(gifPath, 10, 'comp');
  cache.admit(mp4Path, 10, 'comp');
  assert.deepStrictEqual(cache.removeFor('ph-g'), [gifPath]);
  assert.strictEqual(cache.has(mp4Path), true);
});

test('clear removes only cache files and resets usage', () => {
  const { fs, cache } = setup(1);
  fs.writeFake('/cache/a.jpg', 10);
  fs.writeFake('/primary/keep.jpg', 10);
  cache.admit('/cache/a.jpg', 10, 'thumb');
  const removed = cache.clear();
  assert.deepStrictEqual(removed, ['/cache/a.jpg']);
  assert.strictEqual(cache.usage(), 0);
  assert.strictEqual(fs.files.has('/primary/keep.jpg'), true);
  assert.strictEqual(fs.files.has('/cache/a.jpg'), false);
});

test('removeFor deletes only the given photo variants', () => {
  const { fs, cache } = setup(10);
  const MB = 1024 * 1024;
  const files = ['orig-ph-1.jpg', 'comp-ph-1.jpg', 'thumb-ph-1.jpg', 'thumb-ph-2.jpg'];
  files.forEach((name) => fs.writeFake('/cache/' + name, MB));
  cache.admit('/cache/orig-ph-1.jpg', MB, 'orig');
  cache.admit('/cache/comp-ph-1.jpg', MB, 'comp');
  cache.admit('/cache/thumb-ph-1.jpg', MB, 'thumb');
  cache.admit('/cache/thumb-ph-2.jpg', MB, 'thumb');
  fs.writeFake('/cache/orphan.jpg', MB);
  fs.writeFake('/cache/comp-ph-1.png', MB);
  const removed = cache.removeFor('ph-1').sort();
  assert.deepStrictEqual(removed, ['/cache/comp-ph-1.jpg', '/cache/comp-ph-1.png', '/cache/orig-ph-1.jpg', '/cache/thumb-ph-1.jpg']);
  assert.strictEqual(cache.has('/cache/thumb-ph-2.jpg'), true);
  assert.strictEqual(cache.usage(), MB);
  assert.strictEqual(fs.files.has('/cache/comp-ph-1.png'), false, 'unindexed leftovers of the same photo are removed');
  assert.strictEqual(fs.files.has('/cache/orphan.jpg'), true, 'non-indexed file is out of cache scope');
});

test('trim evicts immediately when limit is lowered', () => {
  const fs = memoryFs();
  const storage = memoryStorage();
  const MB = 1024 * 1024;
  let limitMB = 2;
  const cache = createCache({ fs, storage, root: '/cache', getLimit: () => limitMB * MB });
  fs.writeFake('/cache/a.jpg', 0.8 * MB);
  fs.writeFake('/cache/b.jpg', 0.8 * MB);
  cache.admit('/cache/a.jpg', 0.8 * MB, 'thumb');
  cache.admit('/cache/b.jpg', 0.8 * MB, 'thumb');
  assert.ok(cache.usage() <= 2 * MB);
  limitMB = 1;
  const evicted = cache.trim();
  assert.deepStrictEqual(evicted, ['/cache/a.jpg']);
  assert.ok(cache.usage() <= MB);
  assert.strictEqual(cache.has('/cache/b.jpg'), true);
});

test('clear removes orphan cache files that are not in the index', () => {
  const { fs, cache } = setup(1);
  fs.writeFake('/cache/known.jpg', 10);
  cache.admit('/cache/known.jpg', 10, 'thumb');
  fs.writeFake('/cache/orphan.jpg', 10);
  const removed = cache.clear().sort();
  assert.deepStrictEqual(removed, ['/cache/known.jpg', '/cache/orphan.jpg']);
  assert.strictEqual(fs.files.has('/cache/known.jpg'), false);
  assert.strictEqual(fs.files.has('/cache/orphan.jpg'), false);
  assert.strictEqual(cache.usage(), 0);
});

test('evicted files are actually unlinked from fs', () => {
  const { fs, cache } = setup(1);
  const MB = 1024 * 1024;
  fs.writeFake('/cache/a.jpg', 0.7 * MB);
  fs.writeFake('/cache/b.jpg', 0.7 * MB);
  cache.admit('/cache/a.jpg', 0.7 * MB, 'comp');
  cache.admit('/cache/b.jpg', 0.7 * MB, 'comp');
  assert.strictEqual(fs.files.has('/cache/a.jpg'), false);
  assert.strictEqual(fs.files.has('/cache/b.jpg'), true);
});