const test = require('node:test');
const assert = require('node:assert');
const { createStore, memoryStorage } = require('../utils/store.js');
const { needsThumbs, planThumbMigration, migrateThumbs } = require('../utils/thumb-migrate.js');

test('planThumbMigration selects only local still images missing a variant and respects limit', () => {
  const photos = [
    { id: 'a', media: 'image', path: '/p/a.jpg' },
    { id: 'b', media: 'image', path: '/p/b.jpg', thumb320: '/320.jpg', thumb480: '/480.jpg' },
    { id: 'c', media: 'video', path: '/p/c.mp4' },
    { id: 'd', media: 'gif', path: '/p/d.gif' },
    { id: 'e', media: 'image', path: '', thumb: '/remote.jpg' }
  ];
  assert.deepStrictEqual(planThumbMigration(photos, 10).map((p) => p.id), ['a']);
  assert.deepStrictEqual(planThumbMigration(photos, 1).map((p) => p.id), ['a']);
  assert.strictEqual(needsThumbs(photos[0]), true);
  assert.strictEqual(needsThumbs(photos[1]), false);
});

test('migrateThumbs writes variants only for local candidates and reports failures', async () => {
  const store = createStore(memoryStorage());
  const album = store.createAlbum({ title: 'migrate' });
  const [a, b, c] = store.addPhotos(album.id, [
    { path: '/local/a.jpg' },
    { path: '/local/b.jpg' },
    { path: '/remote/c.jpg' }
  ]);
  const calls = [];
  const outboxBefore = store.takeOutbox(1000).length;
  const result = await migrateThumbs({
    store,
    limit: 10,
    isLocal: (p) => String(p).indexOf('/local/') === 0,
    makeThumbs: async (path, opts) => {
      calls.push([path, opts && opts.full]);
      if (path.endsWith('b.jpg')) throw new Error('canvas');
      return { thumb320: path + '.320', thumb480: path + '.480', thumb: path + '.960' };
    }
  });
  assert.deepStrictEqual(calls, [['/local/a.jpg', false], ['/local/b.jpg', false]], 'existing thumb skips 960 regeneration');
  assert.deepStrictEqual(result, { scanned: 2, migrated: 1, failed: 1 });
  assert.strictEqual(store.photoById(a.id).thumb320, '/local/a.jpg.320');
  assert.strictEqual(store.photoById(a.id).thumb480, '/local/a.jpg.480');
  assert.strictEqual(store.photoById(a.id).thumb, '/local/a.jpg', 'existing 960 thumb is preserved');
  assert.strictEqual(store.photoById(b.id).thumb320, undefined);
  assert.strictEqual(store.photoById(c.id).thumb320, undefined);
  assert.strictEqual(store.takeOutbox(1000).length, outboxBefore, 'local variants must not create sync ops');
});

test('migrateThumbs validates required dependencies', async () => {
  await assert.rejects(() => migrateThumbs({}), /requires store/);
  await assert.rejects(() => migrateThumbs({ store: createStore(memoryStorage()) }), /requires makeThumbs/);
});
