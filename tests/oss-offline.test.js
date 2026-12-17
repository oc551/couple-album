require('./helpers/prng.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStore, memoryStorage } = require('../utils/store.js');
const crypto = require('../utils/crypto.js');
const { createOfflineUploader } = require('../utils/oss-offline.js');
const { createUploader } = require('../utils/photo-upload.js');

const KEY = crypto.newKey();
const KEY_B64 = Buffer.from(KEY).toString('base64');

function policy(dir) {
  return { host: 'inbox.example.com', dir: dir, fields: { 'x-oss-signature': 'sig' }, expiresAt: Date.now() + 3600000 };
}

function setup(options) {
  const o = options || {};
  const store = createStore(memoryStorage());
  store.setMeta({ collectionKey: KEY_B64, coupleId: 'c-1' });
  const album = store.createAlbum({ title: '离线' });
  const [photo] = store.addPhotos(album.id, [
    { path: '/usr/ca-photos/a.jpg', compPath: '/usr/ca-photos/a-comp.jpg', thumb: '/usr/ca-photos/a-320.jpg', media: 'image' }
  ]);
  const op = store.takeOutbox(100).find((x) => x.entity === 'photo');
  if (o.withPolicy !== false) store.addOssPolicies([policy('inbox/c-1/' + op.opId + '/')]);
  const uploads = [];
  const temps = [];
  const uploader = createOfflineUploader({
    store,
    includeOrig: o.includeOrig === true,
    now: () => Date.now(),
    readFile: async (p) => Uint8Array.from([p.length, 1, 2, 3]),
    writeTemp: async (bytes, name) => {
      temps.push({ name, bytes });
      return '/tmp/' + name;
    },
    uploadFile: async (args) => {
      uploads.push(args);
      return { statusCode: 200 };
    }
  });
  return { store, photo, op, uploader, uploads, temps };
}

test('flush encrypts comp/thumb to the op-scoped prefix and marks ossUploaded', async () => {
  const { store, photo, op, uploader, uploads, temps } = setup();
  const res = await uploader.flush();
  assert.equal(res.uploaded, 1);
  assert.equal(res.failed, 0);
  assert.equal(res.queued, 0);
  assert.equal(uploads.length, 3, 'comp + thumb + meta');
  assert.equal(uploads[0].formData.key, 'inbox/c-1/' + op.opId + '/comp.enc');
  assert.equal(uploads[1].formData.key, 'inbox/c-1/' + op.opId + '/thumb.enc');
  assert.equal(uploads[2].formData.key, 'inbox/c-1/' + op.opId + '/meta.enc');
  assert.equal(store.photoById(photo.id).ossUploaded, true);
  assert.equal(store.ossPolicies().length, 0, 'policy consumed');
  assert.ok(store.takeOutbox(100).some((x) => x.opId === op.opId), 'photo op stays queued for the change stream');
  const meta = crypto.decryptMeta(temps.find((t) => t.name === 'meta.enc').bytes, KEY);
  assert.equal(meta.id, photo.id);
  assert.equal(meta.compExt, '');
  const comp = crypto.decryptFile(temps.find((t) => t.name === 'comp.enc').bytes, KEY);
  assert.deepEqual(Array.from(comp), ['/usr/ca-photos/a-comp.jpg'.length, 1, 2, 3]);
});

test('a second flush never re-delivers an already uploaded photo and the normal uploader skips it', async () => {
  const { store, photo, uploader, uploads } = setup();
  await uploader.flush();
  const second = await uploader.flush();
  assert.equal(second.uploaded, 0);
  assert.equal(uploads.length, 3, 'no duplicate delivery');
  const normal = createUploader({
    store,
    isLocal: () => true,
    makeComp: async () => '/tmp/comp.jpg',
    uploadPhoto: async () => { throw new Error('must not upload again'); }
  });
  assert.equal(normal.pending(), 0, 'oss uploaded photos are excluded from the H1 uploader');
  assert.equal(store.photoById(photo.id).ossUploaded, true);
});

test('without a matching policy the photo is queued with a reason and no bytes leave the device', async () => {
  const { uploader, uploads } = setup({ withPolicy: false });
  const res = await uploader.flush();
  assert.equal(res.uploaded, 0);
  assert.equal(res.queued, 1);
  assert.equal(res.errors[0].reason, 'no-policy');
  assert.equal(uploads.length, 0);
});

test('missing collection key or couple id reports a visible reason', async () => {
  const { store, uploader } = setup();
  store.setMeta({ collectionKey: '' });
  const noKey = await uploader.flush();
  assert.equal(noKey.errors[0].reason, 'no-key');
  const store2 = createStore(memoryStorage());
  store2.setMeta({ collectionKey: KEY_B64, coupleId: '' });
  const uploader2 = createOfflineUploader({ store: store2, readFile: async () => new Uint8Array(), writeTemp: async () => '/tmp/x', uploadFile: async () => ({ statusCode: 200 }) });
  const noCouple = await uploader2.flush();
  assert.equal(noCouple.errors[0].reason, 'no-couple');
});

test('a failed delivery returns the policy to the pool so the same session can retry', async () => {
  const store = createStore(memoryStorage());
  store.setMeta({ collectionKey: KEY_B64, coupleId: 'c-1' });
  const album = store.createAlbum({});
  const [photo] = store.addPhotos(album.id, [{ path: '/usr/ca-photos/a.jpg', compPath: '/usr/ca-photos/a-comp.jpg', thumb: '/usr/ca-photos/a-320.jpg' }]);
  const op = store.takeOutbox(100).find((x) => x.entity === 'photo');
  const pol = policy('inbox/c-1/' + op.opId + '/');
  store.addOssPolicies([pol]);
  let failNext = true;
  const uploader = createOfflineUploader({
    store,
    readFile: async () => Uint8Array.from([1, 2, 3]),
    writeTemp: async (bytes, name) => '/tmp/' + name,
    uploadFile: async () => {
      if (failNext) throw new Error('oss-500');
      return { statusCode: 200 };
    }
  });
  const first = await uploader.flush();
  assert.equal(first.failed, 1);
  assert.equal(store.photoById(photo.id).ossUploaded, undefined);
  assert.equal(store.ossPolicies().length, 1, 'policy must be restored, not burned');
  failNext = false;
  const second = await uploader.flush();
  assert.equal(second.uploaded, 1);
  assert.equal(store.photoById(photo.id).ossUploaded, true);
  assert.equal(store.ossPolicies().length, 0);
});

test('expired or duplicate policies are not restored', () => {
  const store = createStore(memoryStorage());
  const expired = { dir: 'inbox/c-1/op-x/', fields: {}, expiresAt: Date.now() - 1 };
  assert.equal(store.restoreOssPolicy(expired), false);
  const good = policy('inbox/c-1/op-y/');
  assert.equal(store.restoreOssPolicy(good), true);
  assert.equal(store.restoreOssPolicy(good), false, 'same prefix must not duplicate');
  assert.equal(store.ossPolicies().length, 1);
});

test('deleted photos are skipped and orig is only included when asked', async () => {
  const { store, photo, uploader, uploads } = setup({ includeOrig: true });
  const res = await uploader.flush();
  assert.equal(res.uploaded, 1);
  assert.deepEqual(uploads.map((u) => u.formData.key.split('/').pop()), ['comp.enc', 'thumb.enc', 'orig.enc', 'meta.enc']);

  const store2 = createStore(memoryStorage());
  store2.setMeta({ collectionKey: KEY_B64, coupleId: 'c-1' });
  const album = store2.createAlbum({});
  const [gone] = store2.addPhotos(album.id, [{ path: '/usr/gone.jpg', compPath: '/usr/gone-comp.jpg' }]);
  const op = store2.takeOutbox(100).find((x) => x.entity === 'photo');
  store2.addOssPolicies([policy('inbox/c-1/' + op.opId + '/')]);
  store2.deletePhoto(gone.id);
  let calls = 0;
  const uploader2 = createOfflineUploader({
    store: store2,
    readFile: async () => Uint8Array.from([1]),
    writeTemp: async () => '/tmp/x',
    uploadFile: async () => { calls += 1; return { statusCode: 200 }; }
  });
  const r2 = await uploader2.flush();
  assert.equal(r2.uploaded, 0);
  assert.equal(calls, 0);
  assert.equal(photo.id.length > 0, true);
});

test('an undecodable collection key queues without burning the policy', async () => {
  const { store, uploader, uploads } = setup();
  store.setMeta({ collectionKey: 'not-a-valid-32-byte-key' });
  const res = await uploader.flush();
  assert.equal(res.uploaded, 0);
  assert.equal(res.queued, 1);
  assert.equal(res.failed, 0);
  assert.equal(res.errors[0].reason, 'no-key');
  assert.equal(uploads.length, 0, 'no bytes leave the device without a usable key');
  assert.equal(store.ossPolicies().length, 1, 'no-key must not burn the policy');
});

test('remote cache copies and already server-uploaded photos never enter the OSS inbox', async () => {
  const store = createStore(memoryStorage());
  store.setMeta({ collectionKey: KEY_B64, coupleId: 'c-1' });
  const album = store.createAlbum({});
  const [remoteDone] = store.addPhotos(album.id, [{ path: '/usr/ca-cache/comp-remote-done.jpg', media: 'image' }]);
  store.updatePhoto(remoteDone.id, { remoteUploaded: true });
  const [remoteCached] = store.addPhotos(album.id, [{ path: '/usr/ca-cache/comp-remote-cached.jpg', media: 'image' }]);
  const [own] = store.addPhotos(album.id, [{ path: '/usr/ca-photos/own.jpg', compPath: '/usr/ca-photos/own-comp.jpg', media: 'image' }]);
  const ops = store.takeOutbox(1000).filter((x) => x.entity === 'photo' && x.op === 'upsert');
  const opFor = (id) => ops.find((x) => x.id === id);
  store.addOssPolicies([
    policy('inbox/c-1/' + opFor(remoteDone.id).opId + '/'),
    policy('inbox/c-1/' + opFor(remoteCached.id).opId + '/'),
    policy('inbox/c-1/' + opFor(own.id).opId + '/')
  ]);
  const uploads = [];
  const uploader = createOfflineUploader({
    store,
    isLocal: (p) => p.indexOf('/usr/ca-photos/') === 0,
    readFile: async () => Uint8Array.from([1, 2, 3]),
    writeTemp: async (bytes, name) => '/tmp/' + name,
    uploadFile: async (args) => { uploads.push(args); return { statusCode: 200 }; }
  });
  const res = await uploader.flush();
  assert.equal(res.uploaded, 1, 'only the own ca-photos photo is delivered');
  assert.equal(store.photoById(own.id).ossUploaded, true);
  assert.equal(store.photoById(remoteCached.id).ossUploaded, undefined);
  assert.equal(store.photoById(remoteDone.id).ossUploaded, undefined);
  assert.equal(store.ossPolicies().length, 2, 'skipped photos keep their policies');
  assert.ok(uploads.every((u) => u.formData.key.indexOf('inbox/c-1/') === 0 && u.formData.key.indexOf(opFor(own.id).opId) >= 0), 'bytes only go to the own photo prefix');
});
