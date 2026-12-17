const test = require('node:test');
const assert = require('node:assert/strict');
const { createStore, memoryStorage } = require('../utils/store.js');
const { createMaterializer } = require('../utils/materialize.js');

global.wx = { env: { USER_DATA_PATH: '/data' } };

function setup(opts) {
  const o = opts || {};
  const store = createStore(memoryStorage());
  const files = new Map();
  const cache = {
    pathFor: (kind, id, ext) => '/data/ca-cache/' + kind + '-' + id + '.' + ext,
    has: (p) => files.has(p),
    touch() {},
    admit(p, size) {
      files.set(p, size);
      return [];
    }
  };
  const fs = {
    accessSync(p) {
      if (!files.has(p)) throw new Error('ENOENT ' + p);
    },
    statSync(p) {
      if (!files.has(p)) throw new Error('ENOENT ' + p);
      return { size: files.get(p) };
    },
    copyFileSync(src, dest) {
      files.set(dest, files.get(src) || 0);
    }
  };
  const urls = [];
  let downloads = 0;
  const refreshed = [];
  const clock = { t: 1000000 };
  const materializer = createMaterializer({
    store,
    cache,
    fs,
    now: () => clock.t,
    download: async (url) => {
      urls.push(url);
      if (o.failUntil && url.indexOf(o.failUntil) >= 0) throw new Error('http-403');
      downloads += 1;
      const p = '/tmp/dl-' + downloads;
      files.set(p, 9);
      return p;
    },
    absUrl: (u) => 'http://pc' + u,
    refreshUrls: o.refresh === false ? undefined : async (id) => {
      refreshed.push(id);
      return o.refreshResult !== undefined ? o.refreshResult : { remoteUrls: { thumb: '/files/thumb/' + id + '?exp=2&sig=new', comp: '/files/comp/' + id + '?exp=2&sig=new' } };
    }
  });
  return { store, materializer, urls, refreshed, files, clock };
}

function seedPhoto(store, id, media) {
  store.applyRemote([
    {
      seq: 1,
      entity: 'photo',
      id: id,
      op: 'upsert',
      payload: {
        id,
        albumId: 'al-1',
        media: media || 'image',
        path: '',
        thumb: '',
        isDeleted: false,
        tags: [],
        remoteUrls: { thumb: '/files/thumb/' + id + '?exp=1&sig=old', comp: '/files/comp/' + id + '?exp=1&sig=old' }
      }
    }
  ]);
}

test('expired thumb signatures are refreshed once and the new URL is persisted', async () => {
  const { store, materializer, urls, refreshed } = setup({ failUntil: 'sig=old' });
  seedPhoto(store, 'ph-expired');
  await materializer.rehydrate('ph-expired');
  assert.deepEqual(urls, ['http://pc/files/thumb/ph-expired?exp=1&sig=old', 'http://pc/files/thumb/ph-expired?exp=2&sig=new']);
  assert.deepEqual(refreshed, ['ph-expired']);
  assert.equal(store.photoById('ph-expired').thumb, '/data/ca-cache/thumb-ph-expired.jpg');
  assert.match(store.photoById('ph-expired').remoteUrls.thumb, /sig=new/);
});

test('ensureComp follows the same refresh path for full-size copies', async () => {
  const { store, materializer, urls } = setup({ failUntil: 'sig=old' });
  seedPhoto(store, 'ph-comp', 'image');
  const dest = await materializer.ensureComp('ph-comp');
  assert.equal(dest, '/data/ca-cache/comp-ph-comp.jpg');
  assert.deepEqual(urls.map((u) => u.split('?')[1]), ['exp=1&sig=old', 'exp=2&sig=new']);
  assert.equal(store.photoById('ph-comp').path, dest);
});

test('a failed refresh propagates instead of silently caching nothing', async () => {
  const { store, materializer } = setup({ failUntil: 'sig=old', refreshResult: null });
  seedPhoto(store, 'ph-bad');
  await assert.rejects(() => materializer.rehydrate('ph-bad'), /urls-unavailable|http-403/);
  assert.equal(store.photoById('ph-bad').thumb, '');
});

test('without a refresh hook the original error still surfaces', async () => {
  const { store, materializer } = setup({ failUntil: 'sig=old', refresh: false });
  seedPhoto(store, 'ph-nohook');
  await assert.rejects(() => materializer.rehydrate('ph-nohook'), /no-refresh|http-403/);
});


test('failed broken-image rehydrate is queued for the next tick and heals on recovery', async () => {
  const opts = { failUntil: 'sig=old', refreshResult: null };
  const { store, materializer, clock } = setup(opts);
  seedPhoto(store, 'ph-retry');
  await assert.rejects(() => materializer.rehydrate('ph-retry'), /urls-unavailable|http-403/);
  assert.equal(store.photoById('ph-retry').thumb, '');
  assert.deepEqual(materializer.pendingRetries(), ['ph-retry'], 'failed rehydrate must be queued for retry');

  opts.failUntil = '';
  clock.t += 2000;
  await materializer.materialize([]);
  assert.equal(store.photoById('ph-retry').thumb, '/data/ca-cache/thumb-ph-retry.jpg');
  assert.deepEqual(materializer.pendingRetries(), [], 'recovered retry clears the queue');
  assert.equal(store.snapshot().outbox.length, 0, 'thumb recovery must not enqueue a sync op');
});

test('a refreshed URL whose download still fails is not persisted and does not notify', async () => {
  const { store, materializer, refreshed } = setup({ failUntil: 'sig=' });
  seedPhoto(store, 'ph-nopersist');
  const beforeRev = store.revision();
  const beforeUrls = Object.assign({}, store.photoById('ph-nopersist').remoteUrls);
  await assert.rejects(() => materializer.rehydrate('ph-nopersist'), /http-403/);
  assert.deepEqual(refreshed, ['ph-nopersist'], 'refresh must be attempted once');
  assert.deepEqual(store.photoById('ph-nopersist').remoteUrls, beforeUrls, 'failed download must not write remoteUrls');
  assert.equal(store.revision(), beforeRev, 'failed refresh must not notify subscribers');
  assert.deepEqual(materializer.pendingRetries(), ['ph-nopersist'], 'failed rehydrate stays queued for bounded retry');
});

test('repeated refresh+download failures across ticks stay bounded and stop patching local photo', async () => {
  const { store, materializer, urls, refreshed, clock } = setup({ failUntil: 'sig=' });
  seedPhoto(store, 'ph-refresh-bound');
  let patchCalls = 0;
  const origPatch = store.patchLocalPhoto.bind(store);
  store.patchLocalPhoto = (id, patch) => {
    patchCalls += 1;
    return origPatch(id, patch);
  };
  await assert.rejects(() => materializer.rehydrate('ph-refresh-bound'), /http-403/);
  const revAfterFirst = store.revision();
  assert.equal(urls.length, 2, 'one expired URL + one refreshed URL attempt');
  assert.equal(refreshed.length, 1);

  for (let i = 0; i < 12; i += 1) {
    clock.t += 100000;
    await materializer.materialize([]);
  }
  assert.equal(refreshed.length, 5, 'urls refresh must stop after 5 bounded attempts');
  assert.equal(urls.length, 10, 'download attempts stay bounded alongside urls refresh');
  assert.equal(patchCalls, 0, 'failed refresh/download must not patch remoteUrls or notify');
  assert.equal(store.revision(), revAfterFirst, 'no store notification during repeated failures');
  assert.deepEqual(materializer.pendingRetries(), ['ph-refresh-bound']);

  const revBeforeRecover = store.revision();
  await materializer.materialize([]);
  assert.equal(refreshed.length, 5, 'exhausted entry stays parked');
  assert.equal(store.revision(), revBeforeRecover);
});
