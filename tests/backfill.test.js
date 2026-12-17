const test = require('node:test');
const assert = require('node:assert');
const { createStore, memoryStorage } = require('../utils/store.js');
const { createBackfill } = require('../utils/backfill.js');

function setup(network) {
  const s = createStore(memoryStorage());
  const album = s.createAlbum({});
  const p = s.addPhotos(album.id, [{ path: '/a.jpg' }])[0];
  const calls = [];
  const api = {
    uploadOrig: async (id, offset, chunk, total) => {
      if (api.fail) throw new Error('upload failed');
      const bytes = chunk instanceof ArrayBuffer ? new Uint8Array(chunk) : chunk;
      calls.push({ id: id, offset: offset, len: bytes.length, total: total, bytes: Array.from(bytes) });
    }
  };
  const bf = createBackfill({
    store: s,
    api: api,
    getNetworkType: () => (typeof network === 'function' ? network() : network),
    readFile: async () => Buffer.alloc(10),
    chunkSize: 4
  });
  return { s: s, p: p, api: api, calls: calls, bf: bf };
}

test('wifi uploads in chunks and marks original done', async () => {
  const c = setup('wifi');
  const r = await c.bf.run();
  assert.strictEqual(r.uploaded, 1);
  assert.strictEqual(c.s.photoById(c.p.id).origStatus, 'done');
  assert.deepStrictEqual(c.calls.map((x) => x.offset), [0, 4, 8]);
  assert.deepStrictEqual(c.calls.map((x) => x.len), [4, 4, 2]);
});

test('cellular skips upload and keeps pending', async () => {
  const c = setup('cellular');
  const r = await c.bf.run();
  assert.strictEqual(r.skipped, 1);
  assert.strictEqual(c.s.photoById(c.p.id).origStatus, 'pending');
  assert.strictEqual(c.calls.length, 0);
});

test('failure marks failed and retry succeeds on wifi', async () => {
  let net = 'cellular';
  const c = setup(() => net);
  await c.bf.run();
  assert.strictEqual(c.s.photoById(c.p.id).origStatus, 'pending');
  net = 'wifi';
  c.api.fail = true;
  await c.bf.run();
  assert.strictEqual(c.s.photoById(c.p.id).origStatus, 'failed');
  c.api.fail = false;
  const r = await c.bf.run();
  assert.strictEqual(r.uploaded, 1);
  assert.strictEqual(c.s.photoById(c.p.id).origStatus, 'done');
});

test('backfill progress stays local instead of enqueueing an op per chunk', async () => {
  const c = setup('wifi');
  const before = c.s.takeOutbox(1000).length;
  const r = await c.bf.run();
  assert.strictEqual(r.uploaded, 1);
  assert.strictEqual(c.s.takeOutbox(1000).length, before, 'chunk progress must not create outbox ops');
  assert.strictEqual(c.s.photoById(c.p.id).origStatus, 'done');
});

test('an unreadable original fails visibly instead of being marked done', async () => {
  const s = createStore(memoryStorage());
  const album = s.createAlbum({});
  const [p] = s.addPhotos(album.id, [{ path: '/a.jpg' }]);
  const bf = createBackfill({
    store: s,
    api: {
      uploadOrig: async () => {
        throw new Error('must-not-upload');
      }
    },
    getNetworkType: () => 'wifi',
    readFile: async () => {
      throw new Error('read-fail');
    }
  });
  const r = await bf.run();
  assert.strictEqual(r.failed, 1);
  assert.strictEqual(r.uploaded, 0);
  assert.strictEqual(s.photoById(p.id).origStatus, 'failed');
});

test('an empty read counts as failed, never as a completed original', async () => {
  const s = createStore(memoryStorage());
  const album = s.createAlbum({});
  const [p] = s.addPhotos(album.id, [{ path: '/a.jpg' }]);
  const bf = createBackfill({ store: s, api: { uploadOrig: async () => {} }, getNetworkType: () => 'wifi', readFile: async () => Buffer.alloc(0) });
  const r = await bf.run();
  assert.strictEqual(r.failed, 1);
  assert.strictEqual(s.photoById(p.id).origStatus, 'failed');
});

test('ArrayBuffer reads are chunked with correct offsets and byte counts', async () => {
  const s = createStore(memoryStorage());
  const album = s.createAlbum({});
  const [p] = s.addPhotos(album.id, [{ path: '/big.jpg' }]);
  const calls = [];
  const backing = Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const bf = createBackfill({
    store: s,
    api: {
      uploadOrig: async (id, offset, chunk, total) => {
        const bytes = chunk instanceof ArrayBuffer ? new Uint8Array(chunk) : chunk;
        calls.push({ offset: offset, total: total, bytes: Array.from(bytes) });
      }
    },
    getNetworkType: () => 'wifi',
    readFile: async () => backing.buffer,
    chunkSize: 4
  });
  const r = await bf.run();
  assert.strictEqual(r.uploaded, 1);
  assert.deepStrictEqual(calls.map((c) => c.offset), [0, 4, 8]);
  assert.deepStrictEqual(calls.map((c) => c.bytes), [[0, 1, 2, 3], [4, 5, 6, 7], [8, 9]]);
  assert.ok(calls.every((c) => c.total === 10), 'total is the array byte length, not undefined');
  assert.strictEqual(s.photoById(p.id).origStatus, 'done');
});

test('a Uint8Array view is uploaded without leaking the surrounding buffer', async () => {
  const s = createStore(memoryStorage());
  const album = s.createAlbum({});
  const [p] = s.addPhotos(album.id, [{ path: '/view.jpg' }]);
  const calls = [];
  const backing = Uint8Array.from([99, 99, 1, 2, 3, 4, 5, 99, 99]);
  const view = new Uint8Array(backing.buffer, 2, 5);
  const bf = createBackfill({
    store: s,
    api: {
      uploadOrig: async (id, offset, chunk) => {
        const bytes = chunk instanceof ArrayBuffer ? new Uint8Array(chunk) : chunk;
        calls.push(Array.from(bytes));
      }
    },
    getNetworkType: () => 'wifi',
    readFile: async () => view,
    chunkSize: 3
  });
  const r = await bf.run();
  assert.strictEqual(r.uploaded, 1);
  assert.deepStrictEqual(calls, [[1, 2, 3], [4, 5]]);
  assert.strictEqual(s.photoById(p.id).origStatus, 'done');
});

test('non-image originals stay pending until G7', async () => {
  const s = createStore(memoryStorage());
  const album = s.createAlbum({});
  const photos = s.addPhotos(album.id, [
    { path: '/a.mp4', media: 'video' },
    { path: '/a.gif', media: 'gif' }
  ]);
  const calls = [];
  const bf = createBackfill({
    store: s,
    api: { uploadOrig: async () => calls.push(1) },
    getNetworkType: () => 'wifi',
    readFile: async () => Buffer.alloc(4)
  });
  assert.strictEqual(bf.pending(), 0);
  const r = await bf.run();
  assert.strictEqual(r.uploaded, 0);
  assert.strictEqual(calls.length, 0);
  photos.forEach((p) => assert.strictEqual(s.photoById(p.id).origStatus, 'pending'));
});

test('a 409 offset response resumes from the server position instead of double-appending', async () => {
  const c = setup('wifi');
  const inner = c.api.uploadOrig;
  let injected = false;
  c.api.uploadOrig = async (id, offset, chunk, total) => {
    // 模拟：offset=4 的分片已落地但响应丢失，服务端告知当前进度是 8
    if (!injected && offset === 4) {
      injected = true;
      const err = new Error('http-409');
      err.statusCode = 409;
      err.data = { error: 'offset mismatch', offset: 8 };
      throw err;
    }
    return inner(id, offset, chunk, total);
  };
  const r = await c.bf.run();
  assert.strictEqual(r.uploaded, 1);
  assert.deepStrictEqual(c.calls.map((x) => x.offset), [0, 8], 'client resumes at the server offset instead of re-sending chunk 4');
  assert.strictEqual(c.s.photoById(c.p.id).origStatus, 'done');
});
