const test = require('node:test');
const assert = require('node:assert/strict');
const { createStore, memoryStorage } = require('../utils/store.js');

test('purging a photo clears every local reference to it', () => {
  const store = createStore(memoryStorage());
  store.setMeta({ coupleId: 'c-1' });
  const album = store.createAlbum({ title: '夹' });
  const [gone] = store.addPhotos(album.id, [{ path: '/gone.jpg' }]);
  const [kept] = store.addPhotos(album.id, [{ path: '/kept.jpg' }]);
  const wish = store.addWish({ title: '去看海' });
  store.completeWish(wish.id, gone.id);
  const otherWish = store.addWish({ title: '去吃火锅' });
  store.completeWish(otherWish.id, kept.id);
  store.addCheckin('2026-12-10', '', gone.id);
  store.addCheckin('2026-12-11', '', kept.id);
  store.toggleLike(gone.id);
  store.addComment(gone.id, '好看');

  assert.equal(store.albumById(album.id).coverId, gone.id, 'first photo becomes the cover');

  store.purgePhotos([gone.id]);

  const w = store.snapshot().wishes.find((x) => x.id === wish.id);
  assert.equal(w.donePhotoId, null, 'wish completion must not dangle');
  const ck = store.snapshot().checkins.find((c) => c.date === '2026-12-10');
  assert.equal(ck.photoId, null, 'checkin photo must not dangle');
  assert.equal(store.snapshot().comments.filter((c) => c.photoId === gone.id).length, 0);
  assert.equal(store.snapshot().likes.filter((l) => l.photoId === gone.id).length, 0);
  assert.equal(store.albumById(album.id).coverId, null, 'cover pointing at the purged photo is cleared');

  const stillWish = store.snapshot().wishes.find((x) => x.id === otherWish.id);
  assert.equal(stillWish.donePhotoId, kept.id, 'other wishes stay untouched');
  const keptCheckin = store.snapshot().checkins.find((c) => c.date === '2026-12-11');
  assert.equal(keptCheckin.photoId, kept.id);
});

test('a remote purge applies the same reference cleanup on the partner device', () => {
  const store = createStore(memoryStorage());
  const album = store.createAlbum({});
  const [photo] = store.addPhotos(album.id, [{ path: '/a.jpg' }]);
  const wish = store.addWish({ title: 'w' });
  store.completeWish(wish.id, photo.id);
  store.addCheckin('2026-12-10', '', photo.id);

  store.applyRemote([{ seq: 9, entity: 'photo', id: photo.id, op: 'purge', payload: null }]);

  assert.equal(store.photoById(photo.id), null);
  assert.equal(store.snapshot().wishes.find((x) => x.id === wish.id).donePhotoId, null);
  assert.equal(store.snapshot().checkins.find((c) => c.date === '2026-12-10').photoId, null);
});
