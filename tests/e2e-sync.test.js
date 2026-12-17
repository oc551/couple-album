const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');
const { buildApp } = require('../server/src/app.js');
const { createPool, migrate } = require('../server/src/db.js');
const { createStore, memoryStorage } = require('../utils/store.js');
const { createSync } = require('../utils/sync.js');
const { createCache } = require('../utils/cache.js');
const { createUploader } = require('../utils/photo-upload.js');
const { createMaterializer } = require('../utils/materialize.js');
const { createApi } = require('../utils/api.js');

const dsn = process.env.MYSQL_TEST_DSN;
const run = Date.now().toString(36);

function parseDsn(s) {
  const u = new URL(s);
  return { host: u.hostname, port: Number(u.port || 3306), user: u.username, password: u.password, database: u.pathname.slice(1) };
}

function nodeFs() {
  return {
    mkdirSync: (p, r) => fs.mkdirSync(p, { recursive: !!r }),
    accessSync: (p) => fs.accessSync(p),
    statSync: (p) => fs.statSync(p),
    unlinkSync: (p) => fs.unlinkSync(p),
    copyFileSync: (s, d) => fs.copyFileSync(s, d),
    readdirSync: (p) => fs.readdirSync(p)
  };
}

function requestAdapter(o) {
  const init = { method: o.method, headers: o.header || {} };
  if (o.data !== undefined && o.data !== null) {
    if (Buffer.isBuffer(o.data) || typeof o.data === 'string') init.body = o.data;
    else init.body = JSON.stringify(o.data);
  }
  fetch(o.url, init)
    .then(async (res) => {
      const text = await res.text();
      let data = text;
      try { data = JSON.parse(text); } catch (e) {}
      o.success({ statusCode: res.status, data: data });
    })
    .catch((e) => o.fail({ errMsg: e.message }));
}

function uploadAdapter(o) {
  const fd = new FormData();
  Object.keys(o.formData || {}).forEach((k) => fd.append(k, o.formData[k]));
  fd.append(o.name, new Blob([fs.readFileSync(o.filePath)], { type: 'image/jpeg' }), 'comp.jpg');
  fetch(o.url, { method: 'POST', headers: o.header || {}, body: fd })
    .then(async (res) => o.success({ statusCode: res.status, data: await res.text() }))
    .catch((e) => o.fail({ errMsg: e.message }));
}

function waitFor(label, fn, ms) {
  const deadline = Date.now() + (ms || 20000);
  return new Promise((resolve, reject) => {
    const tick = async () => {
      try {
        if (await fn()) return resolve();
      } catch (e) {}
      if (Date.now() > deadline) return reject(new Error('timeout: ' + label));
      setTimeout(tick, 200);
    };
    tick();
  });
}

test('client store to server to cache chain closes end to end', { skip: !dsn && 'MYSQL_TEST_DSN 未提供' }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-e2e-'));
  const pool = createPool({ db: parseDsn(dsn) });
  await migrate(pool, path.join(__dirname, '../server/migrations'));
  const app = buildApp({
    pool,
    config: { storageRoot: path.join(tmp, 'storage'), fileSigSecret: 'e2e-secret', moderation: false },
    code2Session: async (code) => ({ openid: 'openid-' + code })
  });
  let syncA = null;
  let syncB = null;
  try {
    await app.listen({ port: 0, host: '127.0.0.1' });
    const base = 'http://127.0.0.1:' + app.server.address().port;
    const login = async (code) => {
      const res = await fetch(base + '/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: code }) });
      return res.json();
    };
    const a = await login('e2e-a-' + run);
    const b = await login('e2e-b-' + run);
    const invRes = await fetch(base + '/api/v1/couple/invite', { method: 'POST', headers: { authorization: 'Bearer ' + a.token } });
    const inv = await invRes.json();
    assert.strictEqual(invRes.status, 200, JSON.stringify(inv));
    const join = await fetch(base + '/api/v1/couple/join', { method: 'POST', headers: { authorization: 'Bearer ' + b.token, 'content-type': 'application/json' }, body: JSON.stringify({ code: inv.inviteCode }) });
    const joinBody = await join.text();
    assert.strictEqual(join.status, 200, joinBody);

    const compBuf = await sharp({ create: { width: 1800, height: 1200, channels: 3, background: { r: 80, g: 140, b: 200 } } }).jpeg({ quality: 88 }).toBuffer();
    const compPath = path.join(tmp, 'comp.jpg');
    fs.writeFileSync(compPath, compBuf);

    const storeA = createStore(memoryStorage());
    storeA.setMeta({ serverUrl: base, token: a.token, coupleId: inv.coupleId });
    const album = storeA.createAlbum({ title: '链路闭环' });
    const [photoA] = storeA.addPhotos(album.id, [{ path: '/local/a.jpg', thumb: '/local/a-thumb.jpg', width: 1800, height: 1200, media: 'image' }]);
    const apiA = createApi({ baseUrl: base, request: requestAdapter, uploadFile: uploadAdapter });
    const purgedA = [];
    const uploader = createUploader({
      store: storeA,
      makeComp: async () => compPath,
      isLocal: () => true,
      uploadPhoto: (args) => apiA.uploadPhoto(Object.assign({}, args, { token: a.token }))
    });
    syncA = createSync({ store: storeA, api: apiA, getBaseUrl: () => base, beforePush: async () => { await uploader.flush(); }, onPurge: (photo, id) => purgedA.push([photo && photo.id, id]) });
    syncA.start();
    await waitFor('A upload', () => storeA.photoById(photoA.id).remoteUploaded === true);
    await waitFor('A push', () => syncA.pending() === 0 && syncA.state() === 'online');
    assert.strictEqual(storeA.photoById(photoA.id).path, '/local/a.jpg', 'uploader keeps its own local path');

    const storeB = createStore(memoryStorage());
    storeB.setMeta({ serverUrl: base, token: b.token });
    const cacheB = createCache({ fs: nodeFs(), storage: memoryStorage(), root: path.join(tmp, 'cacheB'), getLimit: () => 50 * 1024 * 1024 });
    let dl = 0;
    const materializer = createMaterializer({
      store: storeB,
      cache: cacheB,
      fs: nodeFs(),
      download: async (url) => {
        const res = await fetch(url);
        if (res.status !== 200) throw new Error('download ' + res.status);
        const p = path.join(tmp, 'dl-' + dl++ + '.jpg');
        fs.writeFileSync(p, Buffer.from(await res.arrayBuffer()));
        return p;
      },
      absUrl: (u) => (u.charAt(0) === '/' ? base + u : u),
      isLocal: () => false
    });
    const apiB = createApi({ baseUrl: base, request: requestAdapter, uploadFile: uploadAdapter });
    syncB = createSync({ store: storeB, api: apiB, getBaseUrl: () => base, materialize: (changes) => materializer.materialize(changes) });
    syncB.start();
    await waitFor('B pull', () => {
      const p = storeB.photoById(photoA.id);
      return !!(p && p.thumb);
    });
    assert.strictEqual(storeB.photoById(photoA.id).path, '', 'comp must stay lazy after pull');
    await materializer.ensureComp(photoA.id);

    const photoB = storeB.photoById(photoA.id);
    assert.strictEqual(photoB.media, 'image');
    assert.ok(photoB.thumb.indexOf(path.join(tmp, 'cacheB')) === 0);
    assert.ok(photoB.path.indexOf(path.join(tmp, 'cacheB')) === 0);
    assert.strictEqual(fs.existsSync(photoB.thumb), true);
    assert.strictEqual(fs.existsSync(photoB.path), true);
    assert.ok(!JSON.stringify(photoB).includes('/local/a.jpg'), 'local path must not leak');
    assert.strictEqual(storeB.snapshot().meta.token, b.token, 'meta/token must stay local');
    const want = crypto.createHash('sha256').update(compBuf).digest('hex');
    const got = crypto.createHash('sha256').update(fs.readFileSync(photoB.path)).digest('hex');
    assert.strictEqual(got, want, 'comp bytes match the upload');
    const thumbMeta = await sharp(fs.readFileSync(photoB.thumb)).metadata();
    assert.strictEqual(thumbMeta.width, 960);

    fs.unlinkSync(photoB.thumb);
    await materializer.rehydrate(photoA.id);
    const restored = storeB.photoById(photoA.id);
    assert.strictEqual(fs.existsSync(restored.thumb), true, 'rehydrate restores the evicted thumb');

    const removed = cacheB.removeFor(photoA.id);
    assert.strictEqual(removed.length, 2);
    assert.strictEqual(fs.existsSync(restored.thumb), false);
    assert.strictEqual(fs.existsSync(restored.path), false);
    storeB.purgePhoto(photoA.id);
    assert.strictEqual(storeB.photoById(photoA.id), null);
    await waitFor('B push purge', () => syncB.pending() === 0, 20000);
    await waitFor('A hard delete', () => storeA.photoById(photoA.id) === null, 20000);
    assert.deepStrictEqual(purgedA[0], [photoA.id, photoA.id], 'A must clean up before removing the record');
    assert.strictEqual(fs.existsSync(path.join(tmp, 'storage', 'photos', 'thumb', photoA.id + '.jpg')), false, 'server thumb must be deleted');
    assert.strictEqual(fs.existsSync(path.join(tmp, 'storage', 'photos', 'comp', photoA.id + '.jpg')), false, 'server comp must be deleted');
  } finally {
    if (syncA) syncA.stop();
    if (syncB) syncB.stop();
    await app.close();
    await pool.end();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
