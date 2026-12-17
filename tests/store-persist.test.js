const test = require('node:test');
const assert = require('node:assert');
const { createStore, memoryStorage } = require('../utils/store.js');

function countingStorage() {
  const backing = memoryStorage();
  const writes = [];
  return {
    writes,
    get: (key) => backing.get(key),
    set: (key, value) => {
      writes.push(key);
      backing.set(key, value);
    },
    takeWrites() {
      return new Set(writes.splice(0, writes.length));
    }
  };
}

test('local meta changes persist only the meta key', () => {
  const st = countingStorage();
  const s = createStore(st, { legacyBgMigration: null });
  st.takeWrites();
  s.setMeta({ sound: false });
  const writes = st.takeWrites();
  assert.deepStrictEqual([...writes].sort(), ['ca.v1.meta']);
});

test('outbox-backed mutations persist only their entity key plus outbox and seq', () => {
  const st = countingStorage();
  const s = createStore(st, { legacyBgMigration: null });
  st.takeWrites();

  const album = s.createAlbum({ title: '脏写' });
  assert.deepStrictEqual([...st.takeWrites()].sort(), ['ca.v1.albums', 'ca.v1.outbox', 'ca.v1.seq']);

  const [photo] = s.addPhotos(album.id, [{ path: '/a.jpg', caption: 'a' }]);
  assert.deepStrictEqual([...st.takeWrites()].sort(), [
    'ca.v1.albums', 'ca.v1.outbox', 'ca.v1.photos', 'ca.v1.seq'
  ], 'first photo also updates the album cover');

  s.updatePhoto(photo.id, { note: '只写照片' });
  assert.deepStrictEqual([...st.takeWrites()].sort(), ['ca.v1.outbox', 'ca.v1.photos', 'ca.v1.seq']);

  s.toggleLike(photo.id, 'u-her');
  assert.deepStrictEqual([...st.takeWrites()].sort(), ['ca.v1.likes', 'ca.v1.outbox', 'ca.v1.seq']);

  s.addComment(photo.id, '好看');
  assert.deepStrictEqual([...st.takeWrites()].sort(), ['ca.v1.comments', 'ca.v1.outbox', 'ca.v1.seq']);

  s.setMeta({ bgId: 'bg-03' });
  assert.deepStrictEqual([...st.takeWrites()].sort(), ['ca.v1.meta', 'ca.v1.outbox', 'ca.v1.seq']);
});

test('addPhotos emits one notification and keeps the album-cover op last', () => {
  const st = countingStorage();
  const s = createStore(st, { legacyBgMigration: null });
  const album = s.createAlbum({ title: '批量' });
  s.ackOutbox(s.takeOutbox(100).map((op) => op.opId));
  st.takeWrites();
  let notifications = 0;
  s.subscribe(() => { notifications += 1; });

  const photos = s.addPhotos(album.id, [{ path: '/a.jpg' }, { path: '/b.jpg' }, { path: '/c.jpg' }]);
  assert.strictEqual(photos.length, 3);
  assert.strictEqual(notifications, 1, 'three photos plus cover must notify once');
  assert.deepStrictEqual([...st.takeWrites()].sort(), [
    'ca.v1.albums', 'ca.v1.outbox', 'ca.v1.photos', 'ca.v1.seq'
  ]);
  const ops = s.takeOutbox(100).filter((op) => op.entity === 'photo' || op.entity === 'album');
  assert.deepStrictEqual(ops.map((op) => op.entity), ['photo', 'photo', 'photo', 'album']);
  assert.deepStrictEqual(ops.slice(0, 3).map((op) => op.id), photos.map((p) => p.id));
  assert.strictEqual(ops[3].payload.coverId, photos[0].id, 'album cover update stays in the same batch');
});

test('applyRemote persists only the touched entity keys plus cursor', () => {
  const st = countingStorage();
  const s = createStore(st, { legacyBgMigration: null });
  const album = s.createAlbum({ title: '远端' });
  const [p1] = s.addPhotos(album.id, [{ path: '/a.jpg' }]);
  s.toggleLike(p1.id, 'u-her');
  s.addComment(p1.id, '本地评论');
  s.ackOutbox(s.takeOutbox(100).map((op) => op.opId));
  st.takeWrites();

  s.applyRemote([{ seq: 1, entity: 'photo', id: p1.id, op: 'upsert', payload: { caption: '远端标题' } }]);
  assert.deepStrictEqual([...st.takeWrites()].sort(), ['ca.v1.cursor', 'ca.v1.photos']);

  s.applyRemote([{ seq: 2, entity: 'comment', id: 'cm-r', op: 'upsert', payload: { id: 'cm-r', photoId: p1.id, body: '远端评论', authorId: 'u-her', authorName: '她', createdAt: 1 } }]);
  assert.deepStrictEqual([...st.takeWrites()].sort(), ['ca.v1.comments', 'ca.v1.cursor']);

  s.applyRemote([{ seq: 3, entity: 'like', id: p1.id + ':u-me', op: 'upsert', payload: { photoId: p1.id, userId: 'u-me' } }]);
  assert.deepStrictEqual([...st.takeWrites()].sort(), ['ca.v1.cursor', 'ca.v1.likes']);

  s.applyRemote([{ seq: 4, entity: 'meta', id: 'meta', op: 'upsert', payload: { bgId: 'bg-03' } }]);
  assert.deepStrictEqual([...st.takeWrites()].sort(), ['ca.v1.cursor', 'ca.v1.meta']);

  s.applyRemote([{ seq: 5, entity: 'album', id: album.id, op: 'upsert', payload: Object.assign({}, s.albumById(album.id), { title: '远端改名' }) }]);
  assert.deepStrictEqual([...st.takeWrites()].sort(), ['ca.v1.albums', 'ca.v1.cursor']);
});

test('applyRemote purge and album delete persist only cascaded entity keys', () => {
  const st = countingStorage();
  const s = createStore(st, { legacyBgMigration: null });
  const album = s.createAlbum({ title: '级联' });
  const [p] = s.addPhotos(album.id, [{ path: '/a.jpg' }]);
  s.toggleLike(p.id, 'u-her');
  s.addComment(p.id, '评论');
  s.ackOutbox(s.takeOutbox(100).map((op) => op.opId));
  st.takeWrites();

  s.applyRemote([{ seq: 1, entity: 'photo', id: p.id, op: 'purge', payload: null }]);
  assert.deepStrictEqual([...st.takeWrites()].sort(), [
    'ca.v1.albums', 'ca.v1.checkins', 'ca.v1.comments', 'ca.v1.cursor', 'ca.v1.likes', 'ca.v1.photos', 'ca.v1.wishes'
  ]);

  const album2 = s.createAlbum({ title: '整夹远端删' });
  s.addPhotos(album2.id, [{ path: '/b.jpg' }]);
  s.ackOutbox(s.takeOutbox(100).map((op) => op.opId));
  st.takeWrites();
  s.applyRemote([{ seq: 2, entity: 'album', id: album2.id, op: 'delete', payload: null }]);
  assert.deepStrictEqual([...st.takeWrites()].sort(), ['ca.v1.albums', 'ca.v1.cursor', 'ca.v1.photos']);
});

test('deletePhotos and restorePhotos batch one write and one notification', () => {
  const st = countingStorage();
  const s = createStore(st, { legacyBgMigration: null });
  const album = s.createAlbum({ title: '批量删除' });
  const photos = s.addPhotos(album.id, [{ path: '/a.jpg' }, { path: '/b.jpg' }, { path: '/c.jpg' }]);
  s.ackOutbox(s.takeOutbox(100).map((op) => op.opId));
  st.takeWrites();
  let notifications = 0;
  s.subscribe(() => { notifications += 1; });

  const ids = photos.map((p) => p.id);
  const deleted = s.deletePhotos(ids.concat(ids[0]));
  assert.deepStrictEqual(deleted.map((p) => p.id).slice().sort(), ids.slice().sort());
  assert.strictEqual(notifications, 1, 'duplicate ids still notify once');
  assert.deepStrictEqual([...st.takeWrites()].sort(), ['ca.v1.outbox', 'ca.v1.photos', 'ca.v1.seq']);
  assert.ok(photos.every((p) => p.isDeleted));
  const delOps = s.takeOutbox(100).filter((op) => op.entity === 'photo' && op.op === 'delete');
  assert.strictEqual(delOps.length, 3, 'duplicate ids must not duplicate outbox ops');

  st.takeWrites();
  const restored = s.restorePhotos(ids);
  assert.deepStrictEqual(restored.map((p) => p.id).slice().sort(), ids.slice().sort());
  assert.strictEqual(notifications, 2);
  assert.deepStrictEqual([...st.takeWrites()].sort(), ['ca.v1.outbox', 'ca.v1.photos', 'ca.v1.seq']);
  assert.ok(photos.every((p) => p.isDeleted === false));
  const upOps = s.takeOutbox(100).filter((op) => op.entity === 'photo' && op.op === 'upsert');
  assert.strictEqual(upOps.length, 3);
});

test('purgePhotos batches cascade keys and notifications', () => {
  const st = countingStorage();
  const s = createStore(st, { legacyBgMigration: null });
  const album = s.createAlbum({ title: '批量硬删' });
  const [p] = s.addPhotos(album.id, [{ path: '/a.jpg' }]);
  s.toggleLike(p.id, 'u-her');
  s.addComment(p.id, '评论');
  s.ackOutbox(s.takeOutbox(100).map((op) => op.opId));
  st.takeWrites();
  let notifications = 0;
  s.subscribe(() => { notifications += 1; });

  const purged = s.purgePhotos([p.id, p.id]);
  assert.deepStrictEqual(purged, [p.id]);
  assert.strictEqual(notifications, 1, 'duplicate ids still notify once');
  assert.deepStrictEqual([...st.takeWrites()].sort(), [
    'ca.v1.albums', 'ca.v1.checkins', 'ca.v1.comments', 'ca.v1.likes', 'ca.v1.outbox', 'ca.v1.photos', 'ca.v1.seq', 'ca.v1.wishes'
  ]);
  assert.strictEqual(s.photoById(p.id), null);
  assert.strictEqual(s.snapshot().comments.length, 0);
  assert.strictEqual(s.snapshot().likes.length, 0);
  assert.strictEqual(s.albumById(album.id).coverId, null);
  const ops = s.takeOutbox(100).filter((op) => op.entity === 'photo' && op.op === 'purge');
  assert.deepStrictEqual(ops.map((op) => op.id), [p.id]);
});

test('purgePhoto persists the same cascaded keys as purgePhotos', () => {
  const st = countingStorage();
  const s = createStore(st, { legacyBgMigration: null });
  const album = s.createAlbum({ title: '单条硬删' });
  const [p] = s.addPhotos(album.id, [{ path: '/a.jpg' }]);
  s.toggleLike(p.id, 'u-her');
  s.addComment(p.id, '评论');
  s.ackOutbox(s.takeOutbox(100).map((op) => op.opId));
  st.takeWrites();
  assert.strictEqual(s.purgePhoto(p.id), true);
  assert.deepStrictEqual([...st.takeWrites()].sort(), [
    'ca.v1.albums', 'ca.v1.checkins', 'ca.v1.comments', 'ca.v1.likes', 'ca.v1.outbox', 'ca.v1.photos', 'ca.v1.seq', 'ca.v1.wishes'
  ]);
});

test('batch delete/restore ignore unknown ids without writing or notifying', () => {
  const st = countingStorage();
  const s = createStore(st, { legacyBgMigration: null });
  st.takeWrites();
  let notifications = 0;
  s.subscribe(() => { notifications += 1; });
  assert.deepStrictEqual(s.deletePhotos(['missing']), []);
  assert.deepStrictEqual(s.restorePhotos(['missing']), []);
  assert.strictEqual(notifications, 0);
  assert.deepStrictEqual([...st.takeWrites()], []);
});

test('store revision advances per notify and stays out of the snapshot payload', () => {
  const s = createStore(memoryStorage(), { legacyBgMigration: null });
  const start = s.revision();
  assert.strictEqual(typeof start, 'number');
  s.setMeta({ sound: false });
  assert.strictEqual(s.revision(), start + 1);
  s.setMeta({ bgId: 'bg-03' });
  assert.strictEqual(s.revision(), start + 2);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(s.snapshot(), 'revision'), false);
});

test('ackOutbox and setCursor persist only their own keys', () => {
  const st = countingStorage();
  const s = createStore(st, { legacyBgMigration: null });
  const album = s.createAlbum({ title: 'ack' });
  s.addPhotos(album.id, [{ path: '/a.jpg' }]);
  const ops = s.takeOutbox(100);
  st.takeWrites();

  s.ackOutbox(ops.map((op) => op.opId));
  assert.deepStrictEqual([...st.takeWrites()].sort(), ['ca.v1.outbox']);

  s.setCursor(7);
  assert.deepStrictEqual([...st.takeWrites()].sort(), ['ca.v1.cursor']);
});

test('applyRemote writes the cursor last and rolls it back when an entity write fails', () => {
  const backing = {};
  let failPhotos = true;
  const storage = {
    get: (key) => (key in backing ? JSON.parse(JSON.stringify(backing[key])) : null),
    set: (key, value) => {
      if (failPhotos && key === 'ca.v1.photos') throw new Error('quota');
      backing[key] = JSON.parse(JSON.stringify(value));
    }
  };
  const s = createStore(storage, { legacyBgMigration: null });
  const change = {
    seq: 5,
    entity: 'photo',
    id: 'ph-remote-retry',
    op: 'upsert',
    payload: { id: 'ph-remote-retry', albumId: 'al-1', caption: '远端', isDeleted: false, tags: [] }
  };
  assert.throws(() => s.applyRemote([change]), /quota/);
  assert.strictEqual(backing['ca.v1.cursor'], undefined, 'cursor must not persist ahead of the failed entity key');
  assert.strictEqual(s.snapshot().cursor, 0, 'in-memory cursor must roll back so the next pull retries the batch');
  assert.strictEqual(backing['ca.v1.photos'], undefined);

  failPhotos = false;
  s.applyRemote([change]);
  assert.strictEqual(s.snapshot().cursor, 5);
  assert.strictEqual(backing['ca.v1.cursor'], 5);
  assert.strictEqual(backing['ca.v1.photos'].filter((p) => p.id === 'ph-remote-retry').length, 1, 'retry keeps a single record');
  const reloaded = createStore(storage, { legacyBgMigration: null });
  assert.strictEqual(reloaded.snapshot().cursor, 5);
  assert.strictEqual(reloaded.photoById('ph-remote-retry').caption, '远端');
});
