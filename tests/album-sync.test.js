const test = require('node:test');
const assert = require('node:assert/strict');
const { createStore, memoryStorage } = require('../utils/store.js');
const { toClientAlbum } = require('../server/src/routes/social.js');

test('toClientAlbum emits a complete camelCase payload for partial PATCHes', () => {
  const payload = toClientAlbum({
    id: 'al-1',
    title: '夹',
    cover_id: null,
    sort: '0.42',
    on_rope: 1,
    is_deleted: 0,
    created_at: 1,
    updated_at: 2
  });
  assert.deepEqual(payload, {
    id: 'al-1',
    title: '夹',
    coverId: null,
    order: 0.42,
    onRope: true,
    isDeleted: false,
    createdAt: 1,
    updatedAt: 2
  });
  assert.equal(typeof payload.order, 'number', 'sort must not arrive as a string');
});

test('a partial album change merges into the local album instead of wiping order/title', () => {
  const store = createStore(memoryStorage());
  const album = store.createAlbum({ title: '原名', order: 0.42 });
  store.applyRemote([{ seq: 3, entity: 'album', id: album.id, op: 'upsert', payload: { id: album.id, title: '远端改名' } }]);
  const after = store.albumById(album.id);
  assert.equal(after.title, '远端改名');
  assert.equal(after.order, 0.42, 'partial payload must not drop the rope order');
  assert.equal(after.onRope, true);
  assert.ok(after.createdAt > 0, 'createdAt must survive');
});

test('unknown albums from a payload are still inserted so a partner can see them', () => {
  const store = createStore(memoryStorage());
  store.applyRemote([{ seq: 4, entity: 'album', id: 'al-new', op: 'upsert', payload: { id: 'al-new', title: '新夹', order: 0.5, onRope: true } }]);
  assert.equal(store.albumById('al-new').title, '新夹');
});

