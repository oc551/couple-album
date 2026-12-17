const test = require('node:test');
const assert = require('node:assert');
const { createStore, memoryStorage } = require('../utils/store.js');
const { createUploader, describeUploadError } = require('../utils/photo-upload.js');

function httpErr(status, code) {
  const e = new Error('http-' + status);
  e.statusCode = status;
  if (code) e.code = code;
  return e;
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup(uploadImpl) {
  const store = createStore(memoryStorage());
  const album = store.createAlbum({ title: '上传' });
  const [photo] = store.addPhotos(album.id, [{ path: '/local/a.jpg', media: 'image' }]);
  const calls = [];
  const uploader = createUploader({
    store: store,
    isLocal: () => true,
    makeComp: async () => '/tmp/comp.jpg',
    uploadPhoto: async (args) => {
      calls.push(args);
      return uploadImpl(args);
    }
  });
  return { store, album, photo, calls, uploader };
}

test('flush uploads local images and marks remoteUploaded', async () => {
  const { store, photo, calls, uploader } = setup(async () => ({ photo: {} }));
  assert.strictEqual(uploader.pending(), 1);
  const r = await uploader.flush();
  assert.strictEqual(r.uploaded, 1);
  assert.strictEqual(r.failed, 0);
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].id, photo.id);
  assert.strictEqual(calls[0].meta.albumId, photo.albumId);
  assert.strictEqual(store.photoById(photo.id).remoteUploaded, true);
  assert.strictEqual(uploader.pending(), 0);
});

test('uploader reuses a persisted compPath instead of regenerating it', async () => {
  const store = createStore(memoryStorage());
  const album = store.createAlbum({});
  const [photo] = store.addPhotos(album.id, [{ path: '/local/a.jpg', compPath: '/local/a-comp.jpg', media: 'image' }]);
  const comps = [];
  const calls = [];
  const uploader = createUploader({
    store,
    isLocal: () => true,
    makeComp: async (src) => { comps.push(src); return '/tmp/comp.jpg'; },
    uploadPhoto: async (args) => { calls.push(args); }
  });
  const r = await uploader.flush();
  assert.strictEqual(r.uploaded, 1);
  assert.deepStrictEqual(comps, [], 'persisted comp must avoid another canvas encode');
  assert.strictEqual(calls[0].id, photo.id);
  assert.strictEqual(calls[0].compPath, '/local/a-comp.jpg');
});

test('legacy images reuse the generated comp across failed retries', async () => {
  const store = createStore(memoryStorage());
  const album = store.createAlbum({});
  store.addPhotos(album.id, [{ path: '/local/legacy.jpg', media: 'image' }]);
  let comps = 0;
  let attempts = 0;
  const uploader = createUploader({
    store,
    isLocal: () => true,
    reuseComp: true,
    makeComp: async () => { comps += 1; return '/tmp/comp.jpg'; },
    uploadPhoto: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('network');
      return {};
    }
  });
  const first = await uploader.flush();
  assert.strictEqual(first.failed, 1);
  const second = await uploader.flush();
  assert.strictEqual(second.uploaded, 1);
  assert.strictEqual(comps, 1, 'comp is generated once and reused on retry');
  assert.strictEqual(attempts, 2);
});

test('flush reports failures without marking uploaded', async () => {
  const { store, photo, uploader } = setup(async () => {
    throw new Error('network');
  });
  const r = await uploader.flush();
  assert.strictEqual(r.uploaded, 0);
  assert.strictEqual(r.failed, 1);
  assert.notStrictEqual(store.photoById(photo.id).remoteUploaded, true);
  assert.strictEqual(uploader.pending(), 1);
});

test('flush uploads gif and video with playable originals and poster', async () => {
  const store = createStore(memoryStorage());
  const album = store.createAlbum({});
  const [gif] = store.addPhotos(album.id, [{ path: '/local/a.gif', thumb: '/local/a-thumb.jpg', media: 'gif' }]);
  const [vid] = store.addPhotos(album.id, [{ path: '/local/v.MOV', thumb: '/local/v-poster.jpg', media: 'video', duration: 6 }]);
  const comps = [];
  const uploaded = [];
  const thumbs = [];
  const uploader = createUploader({
    store,
    isLocal: () => true,
    makeComp: async (src) => {
      comps.push(src);
      return '/tmp/comp.jpg';
    },
    uploadPhoto: async (args) => {
      uploaded.push(args);
    },
    uploadThumb: async (args) => {
      thumbs.push(args);
    }
  });
  const r = await uploader.flush();
  assert.strictEqual(r.uploaded, 2);
  assert.strictEqual(r.failed, 0);
  assert.deepStrictEqual(comps, [], 'gif/video must not be re-encoded to jpeg');
  const g = uploaded.find((u) => u.id === gif.id);
  const v = uploaded.find((u) => u.id === vid.id);
  assert.strictEqual(g.compPath, '/local/a.gif');
  assert.strictEqual(g.meta.media, 'gif');
  assert.strictEqual(g.meta.ext, 'gif');
  assert.strictEqual(v.compPath, '/local/v.MOV');
  assert.strictEqual(v.meta.media, 'video');
  assert.strictEqual(v.meta.ext, 'mov');
  assert.deepStrictEqual(thumbs.map((t) => [t.id, t.thumbPath]), [[vid.id, '/local/v-poster.jpg']]);
  assert.strictEqual(store.photoById(gif.id).remoteUploaded, true);
  assert.strictEqual(store.photoById(vid.id).remoteUploaded, true);
});

test('video stays pending when poster upload fails', async () => {
  const store = createStore(memoryStorage());
  const album = store.createAlbum({});
  const [vid] = store.addPhotos(album.id, [{ path: '/local/v.mp4', thumb: '/local/v-poster.jpg', media: 'video' }]);
  const uploader = createUploader({
    store,
    isLocal: () => true,
    makeComp: async () => '/tmp/comp.jpg',
    uploadPhoto: async () => ({}),
    uploadThumb: async () => {
      throw new Error('network');
    }
  });
  const r = await uploader.flush();
  assert.strictEqual(r.uploaded, 0);
  assert.strictEqual(r.failed, 1);
  assert.notStrictEqual(store.photoById(vid.id).remoteUploaded, true);
  assert.strictEqual(uploader.pending(), 1);
});

test('uploader skips already uploaded and deleted photos', async () => {
  const store = createStore(memoryStorage());
  const album = store.createAlbum({});
  const [vid] = store.addPhotos(album.id, [{ path: '/local/v.mp4', media: 'video' }]);
  const [img] = store.addPhotos(album.id, [{ path: '/local/b.jpg', media: 'image' }]);
  const [gone] = store.addPhotos(album.id, [{ path: '/local/c.gif', media: 'gif' }]);
  store.updatePhoto(vid.id, { remoteUploaded: true });
  store.updatePhoto(img.id, { remoteUploaded: true });
  store.deletePhoto(gone.id);
  const calls = [];
  const uploader = createUploader({
    store,
    isLocal: () => true,
    makeComp: async () => '/tmp/comp.jpg',
    uploadPhoto: async (args) => {
      calls.push(args);
    }
  });
  assert.strictEqual(uploader.pending(), 0);
  const r = await uploader.flush();
  assert.strictEqual(r.uploaded, 0);
  assert.strictEqual(calls.length, 0);
});

// ---- T19：Web 装配的守卫臂（无懒回退，wx.env 不许被触到）----

test('remote photos never upload back: isLocal false keeps them pending forever', async () => {
  const store = createStore(memoryStorage());
  const album = store.createAlbum({});
  store.addPhotos(album.id, [{ path: 'media/abc/ph-9/comp?v=1', thumb: 'media/abc/ph-9/thumb?v=1', media: 'image', caption: '远端来的' }]);
  const calls = [];
  const uploader = createUploader({
    store,
    isLocal: () => false,
    makeComp: async () => { throw new Error('must-not-be-called'); },
    uploadPhoto: async (args) => { calls.push(args); }
  });
  assert.strictEqual(uploader.pending(), 0);
  const r = await uploader.flush();
  assert.strictEqual(r.uploaded, 0);
  assert.strictEqual(r.failed, 0);
  assert.strictEqual(calls.length, 0);
});

test('makeComp throwing counts as failed and never marks remoteUploaded', async () => {
  const store = createStore(memoryStorage());
  const album = store.createAlbum({});
  const [photo] = store.addPhotos(album.id, [{ path: '/local/x.jpg', media: 'image' }]);
  const calls = [];
  const uploader = createUploader({
    store,
    isLocal: () => true,
    makeComp: async () => { throw new Error('canvas-oom'); },
    uploadPhoto: async (args) => { calls.push(args); }
  });
  const r = await uploader.flush();
  assert.strictEqual(r.failed, 1);
  assert.strictEqual(r.uploaded, 0);
  assert.strictEqual(calls.length, 0, 'a broken derivative must not reach the wire');
  assert.notStrictEqual(store.photoById(photo.id).remoteUploaded, true);
});

test('a 409 upload_pending round reports failed and does not mark remoteUploaded', async () => {
  const { store, photo, uploader } = setup(async () => { throw new Error('upload_pending'); });
  const r = await uploader.flush();
  assert.strictEqual(r.failed, 1);
  assert.notStrictEqual(store.photoById(photo.id).remoteUploaded, true, 'pending must stay pending');
  assert.strictEqual(uploader.pending(), 1);
});

test('a successful upload marks the photo locally without enqueueing a new op', async () => {
  const { store, photo, uploader } = setup(async () => ({ photo: {} }));
  const before = store.takeOutbox(100).length;
  const r = await uploader.flush();
  assert.strictEqual(r.uploaded, 1);
  assert.strictEqual(store.takeOutbox(100).length, before, 'remoteUploaded must stay device-local');
  assert.strictEqual(store.photoById(photo.id).remoteUploaded, true);
});

test('a second flush with nothing new does not re-upload', async () => {
  const { calls, uploader } = setup(async () => ({ photo: {} }));
  const first = await uploader.flush();
  assert.strictEqual(first.uploaded, 1);
  const second = await uploader.flush();
  assert.strictEqual(second.uploaded, 0, 'nothing is pending after the first flush');
  assert.strictEqual(second.failed, 0);
  assert.strictEqual(calls.length, 1, 'no duplicate upload');
});

// ---- Task 4：两段状态、逐张健康度与失败原因 ----

test('describeUploadError maps process/network/timeout/server/disk failures to readable copy', () => {
  assert.match(describeUploadError(new Error('canvas-oom'), 'process'), /处理失败/);
  assert.match(describeUploadError(httpErr(507)), /空间不足/);
  assert.match(describeUploadError(httpErr(401)), /登录/);
  assert.match(describeUploadError(httpErr(413)), /太大/);
  assert.match(describeUploadError(httpErr(500)), /服务异常|暂时无法处理/);
  assert.match(describeUploadError(httpErr(403)), /权限/);
  assert.match(describeUploadError(new Error('request:fail timeout')), /超时/);
  assert.match(describeUploadError(new Error('network')), /网络/);
  assert.match(describeUploadError(new Error('no-server')), /电脑端/);
  assert.match(describeUploadError(new Error('upload_pending')), /仍在处理/);
});

test('describeUploadError prefers auth codes over the 401 status fallback and matches errors.js copy', () => {
  const { friendlyError } = require('../utils/errors.js');
  const revoked = describeUploadError(httpErr(401, 'revoked'));
  assert.match(revoked, /其他设备退出登录/);
  assert.match(revoked, new RegExp(friendlyError(httpErr(401, 'revoked')).message));
  assert.doesNotMatch(revoked, /登录已过期/);
  const expired = describeUploadError(httpErr(401, 'expired'));
  assert.match(expired, /登录已过期/);
  assert.match(expired, new RegExp(friendlyError(httpErr(401, 'expired')).message));
  const unauthorized = describeUploadError(httpErr(401, 'unauthorized'));
  assert.match(unauthorized, /需要重新登录/);
  assert.match(unauthorized, new RegExp(friendlyError(httpErr(401, 'unauthorized')).message));
  assert.doesNotMatch(unauthorized, /登录已过期/);
  assert.match(describeUploadError(httpErr(401)), /登录已过期/, 'bare 401 still falls back to the status copy');
});

test('uploader items expose pending/uploading/failed states with readable errors', async () => {
  const store = createStore(memoryStorage());
  const album = store.createAlbum({ title: '队列' });
  const [ok, diskFull, timeout] = store.addPhotos(album.id, [
    { path: '/local/ok.jpg', media: 'image' },
    { path: '/local/full.jpg', media: 'image' },
    { path: '/local/slow.jpg', media: 'image' }
  ]);
  const before = store.takeOutbox(1000).length;
  const uploader = createUploader({
    store,
    isLocal: () => true,
    makeComp: async () => '/tmp/comp.jpg',
    uploadPhoto: async (args) => {
      if (args.id === diskFull.id) throw httpErr(507);
      if (args.id === timeout.id) throw new Error('request:fail timeout');
      return {};
    }
  });
  assert.equal(uploader.pending(), 3);
  assert.deepEqual(uploader.items().map((it) => it.state), ['pending', 'pending', 'pending']);
  const r = await uploader.flush();
  assert.equal(r.uploaded, 1);
  assert.equal(r.failed, 2);
  const items = uploader.items();
  assert.equal(items.length, 2, 'uploaded photos leave the queue');
  assert.ok(!items.some((it) => it.id === ok.id));
  const full = items.find((it) => it.id === diskFull.id);
  assert.equal(full.state, 'failed');
  assert.match(full.error, /空间不足/);
  const slow = items.find((it) => it.id === timeout.id);
  assert.equal(slow.state, 'failed');
  assert.match(slow.error, /超时/);
  assert.deepEqual(uploader.stats(), { pending: 0, uploading: 0, failed: 2, total: 2 });
  assert.equal(uploader.pending(), 2, 'pending() keeps counting failed photos as not uploaded');
  assert.equal(store.photoById(diskFull.id).uploadState, 'failed');
  assert.match(store.photoById(diskFull.id).uploadError, /空间不足/);
  assert.notEqual(store.photoById(diskFull.id).remoteUploaded, true);
  assert.equal(store.takeOutbox(1000).length, before, 'upload state must stay device-local, never outbox noise');
});

test('uploader exposes uploading state while a request is in flight', async () => {
  const store = createStore(memoryStorage());
  const album = store.createAlbum({});
  const [photo] = store.addPhotos(album.id, [{ path: '/local/a.jpg', media: 'image' }]);
  const gate = deferred();
  const calls = [];
  let sawUploading = null;
  const uploader = createUploader({
    store,
    isLocal: () => true,
    makeComp: async () => '/tmp/comp.jpg',
    uploadPhoto: async (args) => {
      calls.push(args);
      sawUploading = uploader.items().map((it) => it.state);
      await gate.promise;
      return {};
    }
  });
  const task = uploader.flush();
  await new Promise((r) => setImmediate(r));
  assert.equal(calls.length, 1);
  assert.deepEqual(sawUploading, ['uploading']);
  assert.equal(uploader.items()[0].state, 'uploading');
  assert.equal(store.photoById(photo.id).uploadState, 'uploading');
  gate.resolve();
  const r = await task;
  assert.equal(r.uploaded, 1);
  assert.equal(uploader.items().length, 0);
  assert.equal(store.photoById(photo.id).uploadState, 'uploaded');
  assert.equal(store.photoById(photo.id).uploadError, '');
});

test('failed upload state survives restart and the next flush resumes it', async () => {
  const st = memoryStorage();
  const store1 = createStore(st);
  const album1 = store1.createAlbum({ title: '重启' });
  const [photo1] = store1.addPhotos(album1.id, [{ path: '/local/a.jpg', media: 'image' }]);
  let fail = true;
  const uploader1 = createUploader({
    store: store1,
    isLocal: () => true,
    makeComp: async () => '/tmp/comp.jpg',
    uploadPhoto: async () => {
      if (fail) throw new Error('network');
      return {};
    }
  });
  const first = await uploader1.flush();
  assert.equal(first.failed, 1);
  const outboxBefore = store1.takeOutbox(1000).length;
  fail = false;

  const store2 = createStore(st);
  const restored = store2.photoById(photo1.id);
  assert.equal(restored.uploadState, 'failed', 'failure state persists across restart');
  assert.match(restored.uploadError, /网络/);
  const calls = [];
  const uploader2 = createUploader({
    store: store2,
    isLocal: () => true,
    makeComp: async () => '/tmp/comp.jpg',
    uploadPhoto: async (args) => { calls.push(args); return {}; }
  });
  assert.equal(uploader2.pending(), 1);
  assert.deepEqual(uploader2.items().map((it) => [it.id, it.state]), [[photo1.id, 'failed']]);
  const second = await uploader2.flush();
  assert.equal(second.uploaded, 1);
  assert.equal(second.failed, 0);
  assert.equal(calls.length, 1);
  const done = store2.photoById(photo1.id);
  assert.equal(done.remoteUploaded, true);
  assert.equal(done.uploadState, 'uploaded');
  assert.equal(done.uploadError, '');
  assert.equal(uploader2.pending(), 0);
  assert.equal(store2.takeOutbox(1000).length, outboxBefore, 'resume must not enqueue extra sync ops');
});

test('single-photo retry uploads only the failed photo and clears its error', async () => {
  const store = createStore(memoryStorage());
  const album = store.createAlbum({});
  const [bad, good, other] = store.addPhotos(album.id, [
    { path: '/local/bad.jpg', media: 'image' },
    { path: '/local/good.jpg', media: 'image' },
    { path: '/local/other.jpg', media: 'image' }
  ]);
  const calls = [];
  let failBad = true;
  const uploader = createUploader({
    store,
    isLocal: () => true,
    makeComp: async () => '/tmp/comp.jpg',
    uploadPhoto: async (args) => {
      calls.push(args.id);
      if ((args.id === bad.id || args.id === other.id) && failBad) throw httpErr(507);
      return {};
    }
  });
  const first = await uploader.flush();
  assert.equal(first.uploaded, 1);
  assert.equal(first.failed, 2);
  assert.deepEqual(calls, [bad.id, good.id, other.id]);
  assert.equal(store.photoById(bad.id).uploadState, 'failed');
  assert.equal(store.photoById(other.id).uploadState, 'failed');
  assert.equal(store.photoById(good.id).remoteUploaded, true);

  failBad = false;
  const retried = await uploader.retry(bad.id);
  assert.equal(retried.uploaded, 1);
  assert.equal(retried.failed, 0);
  assert.deepEqual(calls, [bad.id, good.id, other.id, bad.id], 'only the retried photo is uploaded again');
  assert.equal(store.photoById(bad.id).remoteUploaded, true);
  assert.equal(store.photoById(bad.id).uploadState, 'uploaded');
  assert.equal(store.photoById(bad.id).uploadError, '');
  assert.equal(store.photoById(other.id).remoteUploaded, undefined, 'other failed photos wait for their own retry');
  assert.deepEqual(uploader.items().map((it) => it.id), [other.id]);
});

test('retryAll clears every failed item and uploads them', async () => {
  const store = createStore(memoryStorage());
  const album = store.createAlbum({});
  const [a, b] = store.addPhotos(album.id, [
    { path: '/local/a.jpg', media: 'image' },
    { path: '/local/b.gif', media: 'gif' }
  ]);
  let fail = true;
  const calls = [];
  const uploader = createUploader({
    store,
    isLocal: () => true,
    makeComp: async () => '/tmp/comp.jpg',
    uploadPhoto: async (args) => {
      calls.push(args.id);
      if (fail) throw new Error('network');
      return {};
    }
  });
  const first = await uploader.flush();
  assert.equal(first.failed, 2);
  fail = false;
  const again = await uploader.retryAll();
  assert.equal(again.uploaded, 2);
  assert.equal(again.failed, 0);
  assert.deepEqual(calls, [a.id, b.id, a.id, b.id]);
  assert.equal(uploader.items().length, 0);
  assert.equal(store.photoById(a.id).uploadError, '');
  assert.equal(store.photoById(b.id).uploadError, '');
});

test('concurrent flush and retry taps never upload the same photo twice', async () => {
  const store = createStore(memoryStorage());
  const album = store.createAlbum({});
  const [photo] = store.addPhotos(album.id, [{ path: '/local/a.jpg', media: 'image' }]);
  const gate = deferred();
  const calls = [];
  const uploader = createUploader({
    store,
    isLocal: () => true,
    makeComp: async () => '/tmp/comp.jpg',
    uploadPhoto: async (args) => {
      calls.push(args.id);
      await gate.promise;
      return {};
    }
  });
  const p1 = uploader.flush();
  const p2 = uploader.flush();
  assert.strictEqual(p1, p2, 'in-flight flush must be shared, not duplicated');
  await new Promise((r) => setImmediate(r));
  const p3 = uploader.retry(photo.id);
  gate.resolve();
  await Promise.all([p1, p2, p3]);
  assert.deepEqual(calls, [photo.id], 'one upload per photo even with repeated taps');
  assert.equal(store.photoById(photo.id).remoteUploaded, true);
  assert.equal(uploader.pending(), 0);
});

test('makeComp failure records a process failure reason instead of a generic upload error', async () => {
  const store = createStore(memoryStorage());
  const album = store.createAlbum({});
  const [photo] = store.addPhotos(album.id, [{ path: '/local/a.jpg', media: 'image' }]);
  const uploader = createUploader({
    store,
    isLocal: () => true,
    makeComp: async () => { throw new Error('canvas-oom'); },
    uploadPhoto: async () => {}
  });
  const r = await uploader.flush();
  assert.equal(r.failed, 1);
  assert.match(store.photoById(photo.id).uploadError, /处理失败/);
  assert.equal(uploader.items()[0].state, 'failed');
});

test('needsUpload only matches local photos whose media still needs uploading', () => {
  const store = createStore(memoryStorage());
  const album = store.createAlbum({});
  const [local, oss, remote, gone] = store.addPhotos(album.id, [
    { path: '/own/a.jpg', media: 'image' },
    { path: '/own/b.jpg', media: 'image' },
    { path: 'media/c/comp', media: 'image' },
    { path: '/own/d.jpg', media: 'image' }
  ]);
  store.patchLocalPhoto(oss.id, { ossUploaded: true });
  store.deletePhoto(gone.id);
  const uploader = createUploader({
    store,
    isLocal: (p) => typeof p === 'string' && p.indexOf('/own/') === 0,
    uploadPhoto: async () => {}
  });
  assert.equal(uploader.needsUpload(local), true);
  assert.equal(uploader.needsUpload(oss), false, 'ossUploaded photos are already delivered');
  assert.equal(uploader.needsUpload(remote), false, 'remote/cached photos must not be held');
  assert.equal(uploader.needsUpload(gone), false, 'deleted photos must not block delete ops forever');
  store.patchLocalPhoto(local.id, { remoteUploaded: true });
  assert.equal(uploader.needsUpload(local.id), false);
});
