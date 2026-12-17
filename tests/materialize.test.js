const test = require('node:test');
const assert = require('node:assert');
const { createStore, memoryStorage } = require('../utils/store.js');
const { createMaterializer } = require('../utils/materialize.js');

global.wx = { env: { USER_DATA_PATH: '/data' } };

function setup() {
  const store = createStore(memoryStorage());
  const files = new Map();
  const cache = {
    pathFor(kind, id, ext) {
      return '/data/ca-cache/' + kind + '-' + id + '.' + ext;
    },
    has(p) {
      return files.has(p);
    },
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
  let downloads = 0;
  const materializer = createMaterializer({
    store: store,
    cache: cache,
    fs: fs,
    download: async () => {
      downloads += 1;
      const p = '/tmp/dl-' + downloads;
      files.set(p, 10);
      return p;
    },
    absUrl: (u) => 'http://pc' + u
  });
  return { store, materializer, downloads: () => downloads };
}

test('materialize prefetches only the thumb; comp waits for ensureComp', async () => {
  const { store, materializer, downloads } = setup();
  const id = 'ph-video-1';
  const base = { id: id, albumId: 'al-1', media: 'video', path: '', thumb: '', isDeleted: false, tags: [] };
  store.applyRemote([
    {
      seq: 1,
      entity: 'photo',
      id: id,
      op: 'upsert',
      payload: Object.assign({}, base, { remoteUrls: { comp: '/files/comp/' + id + '.mp4' } })
    }
  ]);
  let changes = await materializer.materialize([
    {
      seq: 1,
      entity: 'photo',
      id: id,
      op: 'upsert',
      payload: Object.assign({}, base, { remoteUrls: { comp: '/files/comp/' + id + '.mp4' } })
    }
  ]);
  store.applyRemote(changes);
  assert.strictEqual(store.photoById(id).thumb, '', 'first pass has no poster yet');
  assert.strictEqual(store.photoById(id).path, '', 'comp must not be prefetched');
  assert.strictEqual(downloads(), 0);

  changes = await materializer.materialize([
    {
      seq: 2,
      entity: 'photo',
      id: id,
      op: 'upsert',
      payload: Object.assign({}, base, {
        remoteUrls: { comp: '/files/comp/' + id + '.mp4', thumb: '/files/thumb/' + id + '.jpg' }
      })
    }
  ]);
  store.applyRemote(changes);
  assert.ok(store.photoById(id).thumb.endsWith('thumb-' + id + '.jpg'), 'poster thumb downloads with changes');
  assert.strictEqual(store.photoById(id).path, '', 'still no comp before lightbox');
  assert.strictEqual(downloads(), 1);

  const comp = await materializer.ensureComp(id);
  assert.ok(comp.endsWith('comp-' + id + '.mp4'), 'ensureComp downloads the video on demand');
  assert.strictEqual(store.photoById(id).path, comp);
  assert.strictEqual(downloads(), 2);
});

test('own ca-photos original is not replaced by remote copies', async () => {
  const { store, materializer, downloads } = setup();
  const album = store.createAlbum({});
  const [p] = store.addPhotos(album.id, [{ path: '/data/ca-photos/img-1.jpg', thumb: '/data/ca-photos/img-1-thumb.jpg' }]);
  const changes = await materializer.materialize([
    {
      seq: 3,
      entity: 'photo',
      id: p.id,
      op: 'upsert',
      payload: {
        id: p.id,
        albumId: album.id,
        path: '',
        thumb: '',
        isDeleted: false,
        tags: [],
        remoteUrls: { comp: '/files/comp/' + p.id + '.jpg', thumb: '/files/thumb/' + p.id + '.jpg' }
      }
    }
  ]);
  assert.strictEqual(downloads(), 0, 'own photo must not download remote copies');
  assert.strictEqual(changes[0].payload.path, '', 'payload keeps the remote-empty path so applyRemote preserves local files');
});

function flakySetup() {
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
  const state = { fail: true, downloads: 0, clock: 1000000 };
  const materializer = createMaterializer({
    store,
    cache,
    fs,
    now: () => state.clock,
    download: async () => {
      state.downloads += 1;
      if (state.fail) throw new Error('network');
      const p = '/tmp/dl-' + state.downloads;
      files.set(p, 12);
      return p;
    },
    absUrl: (u) => 'http://pc' + u
  });
  return { store, materializer, state };
}

test('failed thumb prefetch stays retryable on the next tick and does not block other changes', async () => {
  const { store, materializer, state } = flakySetup();
  const photoChange = {
    seq: 1,
    entity: 'photo',
    id: 'ph-fail',
    op: 'upsert',
    payload: {
      id: 'ph-fail',
      albumId: 'al-1',
      media: 'image',
      path: '',
      thumb: '',
      isDeleted: false,
      tags: [],
      remoteUrls: { thumb: '/files/thumb/ph-fail.jpg', comp: '/files/comp/ph-fail.jpg' }
    }
  };
  const commentChange = {
    seq: 2,
    entity: 'comment',
    id: 'cm-1',
    op: 'upsert',
    payload: { id: 'cm-1', photoId: 'ph-fail', body: 'hi', isDeleted: false, createdAt: 1 }
  };
  const changes = await materializer.materialize([photoChange, commentChange]);
  assert.strictEqual(changes.length, 2, 'failed thumb must not reject the batch');
  store.applyRemote(changes);
  assert.strictEqual(store.snapshot().cursor, 2, 'cursor must advance past a failed prefetch');
  assert.strictEqual(store.photoById('ph-fail').thumb, '');
  assert.strictEqual(store.snapshot().comments.length, 1, 'other changes in the same batch still apply');
  assert.deepStrictEqual(materializer.pendingRetries(), ['ph-fail']);
  assert.strictEqual(state.downloads, 1);

  state.clock += 2000;
  store.applyRemote(await materializer.materialize([]));
  assert.strictEqual(state.downloads, 2, 'next due tick retries the failed prefetch');
  assert.deepStrictEqual(materializer.pendingRetries(), ['ph-fail']);
  assert.strictEqual(store.snapshot().cursor, 2);

  state.fail = false;
  state.clock += 10000;
  store.applyRemote(await materializer.materialize([]));
  assert.strictEqual(state.downloads, 3);
  assert.deepStrictEqual(materializer.pendingRetries(), [], 'successful retry clears the queue');
  assert.strictEqual(store.photoById('ph-fail').thumb, '/data/ca-cache/thumb-ph-fail.jpg');
  assert.strictEqual(store.snapshot().outbox.length, 0, 'thumb repair stays device-local');

  await materializer.materialize([]);
  assert.strictEqual(state.downloads, 3, 'healed thumb is not downloaded again');
});

test('persistent thumb failures back off exponentially, stop after 5 attempts, and never patch the photo', async () => {
  const { store, materializer, state } = flakySetup();
  let patchCalls = 0;
  const origPatch = store.patchLocalPhoto.bind(store);
  store.patchLocalPhoto = (id, patch) => {
    patchCalls += 1;
    return origPatch(id, patch);
  };
  const change = {
    seq: 1,
    entity: 'photo',
    id: 'ph-bound',
    op: 'upsert',
    payload: {
      id: 'ph-bound',
      albumId: 'al-1',
      media: 'image',
      path: '',
      thumb: '',
      isDeleted: false,
      tags: [],
      remoteUrls: { thumb: '/files/thumb/ph-bound.jpg' }
    }
  };
  store.applyRemote(await materializer.materialize([change]));
  assert.strictEqual(state.downloads, 1, 'first prefetch fails once');
  assert.deepStrictEqual(materializer.pendingRetries(), ['ph-bound']);
  assert.strictEqual(patchCalls, 0, 'failed prefetch must not patch local photo');

  for (let i = 0; i < 20; i += 1) {
    state.clock += 100000;
    await materializer.materialize([]);
  }
  assert.strictEqual(state.downloads, 5, 'auto retries must stop after 5 bounded attempts');
  assert.strictEqual(patchCalls, 0, 'repeated failures must not keep patching local photo or notifying');
  assert.deepStrictEqual(materializer.pendingRetries(), ['ph-bound'], 'exhausted entry stays tracked for manual reset');

  state.fail = false;
  materializer.resetRetries();
  await materializer.materialize([]);
  assert.strictEqual(state.downloads, 6, 'resetRetries (sync.retryNow hook) makes the exhausted thumb retryable again');
  assert.strictEqual(patchCalls, 1, 'only the successful healing writes the thumb');
  assert.strictEqual(store.photoById('ph-bound').thumb, '/data/ca-cache/thumb-ph-bound.jpg');
  assert.deepStrictEqual(materializer.pendingRetries(), [], 'success clears the retry queue');
  assert.strictEqual(store.snapshot().outbox.length, 0);
});

test('rehydrate heals an exhausted thumb retry and clears its pending entry', async () => {
  const { store, materializer, state } = flakySetup();
  const change = {
    seq: 1,
    entity: 'photo',
    id: 'ph-manual',
    op: 'upsert',
    payload: {
      id: 'ph-manual',
      albumId: 'al-1',
      media: 'image',
      path: '',
      thumb: '',
      isDeleted: false,
      tags: [],
      remoteUrls: { thumb: '/files/thumb/ph-manual.jpg' }
    }
  };
  store.applyRemote(await materializer.materialize([change]));
  for (let i = 0; i < 10; i += 1) {
    state.clock += 100000;
    await materializer.materialize([]);
  }
  assert.strictEqual(state.downloads, 5, 'auto retries exhausted before manual rehydrate');
  await materializer.materialize([]);
  assert.strictEqual(state.downloads, 5, 'exhausted retries stay parked');

  state.fail = false;
  await materializer.rehydrate('ph-manual');
  assert.strictEqual(state.downloads, 6, 'rehydrate resets the retry budget for that photo');
  assert.strictEqual(store.photoById('ph-manual').thumb, '/data/ca-cache/thumb-ph-manual.jpg');
  assert.deepStrictEqual(materializer.pendingRetries(), [], 'rehydrate success clears the pending retry');
});

test('broken-image rehydrate heals a failed prefetch and clears the retry queue', async () => {
  const { store, materializer, state } = flakySetup();
  const change = {
    seq: 1,
    entity: 'photo',
    id: 'ph-re',
    op: 'upsert',
    payload: {
      id: 'ph-re',
      albumId: 'al-1',
      media: 'image',
      path: '',
      thumb: '',
      isDeleted: false,
      tags: [],
      remoteUrls: { thumb: '/files/thumb/ph-re.jpg' }
    }
  };
  store.applyRemote(await materializer.materialize([change]));
  assert.strictEqual(store.photoById('ph-re').thumb, '');
  assert.deepStrictEqual(materializer.pendingRetries(), ['ph-re']);

  state.fail = false;
  await materializer.rehydrate('ph-re');
  assert.strictEqual(store.photoById('ph-re').thumb, '/data/ca-cache/thumb-ph-re.jpg');
  assert.deepStrictEqual(materializer.pendingRetries(), [], 'rehydrate success clears the pending retry');
  assert.strictEqual(store.snapshot().outbox.length, 0);
});
