require('./helpers/prng.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('../utils/crypto.js');
const { createOssUploader } = require('../utils/oss-upload.js');
const { createPuller, groupSessions, relPathFor, compExt } = require('../server/src/oss-puller.js');
const { parseListXml } = require('../server/src/oss-http.js');
const { deriveCollectionKey } = require('../server/src/collection-key.js');
const { createStore, memoryStorage } = require('../utils/store.js');

const KEY = crypto.newKey();
const KEY_B64 = Buffer.from(KEY).toString('base64');

function xmlEscape(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// 假 OSS：内存 bucket + List/Get/Del，List 走真实 parseListXml 口径（含 LastModified）
function fakeOss() {
  const bucket = new Map();
  const mtimes = new Map();
  return {
    bucket,
    mtimes,
    async list(prefix) {
      const keys = Array.from(bucket.keys())
        .filter((k) => k.indexOf(prefix) === 0)
        .sort();
      const xml = '<ListBucketResult>' + keys.map((k) => {
        const when = mtimes.has(k) ? '<LastModified>' + new Date(mtimes.get(k)).toISOString() + '</LastModified>' : '';
        return '<Contents><Key>' + xmlEscape(k) + '</Key><Size>' + bucket.get(k).length + '</Size>' + when + '</Contents>';
      }).join('') + '</ListBucketResult>';
      return parseListXml(xml);
    },
    async get(key) {
      const v = bucket.get(key);
      if (!v) throw new Error('not found ' + key);
      return v;
    },
    async del(keys) {
      const failedKeys = [];
      const list = keys || [];
      list.forEach((k) => {
        if (!bucket.delete(k)) failedKeys.push(k);
      });
      return { deleted: list.length - failedKeys.length, failed: failedKeys.length, failedKeys: failedKeys };
    }
  };
}

function policy(dir) {
  return {
    host: 'couple-inbox.oss-cn-hangzhou.aliyuncs.com',
    dir: dir,
    fields: { 'x-oss-signature': 'sig' },
    expiresAt: Date.now() + 3600000
  };
}

async function uploadToBucket(oss, opId, meta, files, dir) {
  const store = createStore(memoryStorage());
  store.setMeta({ collectionKey: KEY_B64 });
  store.addOssPolicies([policy(dir)]);
  const uploader = createOssUploader({
    store,
    uploadFile: async (args) => {
      const bytes = Buffer.from(store.__lastTemp || []);
      oss.bucket.set(args.formData.key, bytes);
      return { statusCode: 200 };
    },
    writeTemp: async (bytes) => {
      store.__lastTemp = bytes;
      return '/tmp/tmp.enc';
    }
  });
  return uploader.uploadSession({ opId: opId, meta: meta, files: files });
}

test('groupSessions only groups inbox/{couple}/{op}/ prefixes', () => {
  const groups = groupSessions([
    { key: 'inbox/c-1/op-a/meta.enc' },
    { key: 'inbox/c-1/op-a/comp.enc' },
    { key: 'inbox/c-2/op-b/meta.enc' },
    { key: 'other/x/y' }
  ]);
  assert.deepEqual(groups.map((g) => g.dir), ['inbox/c-1/op-a/', 'inbox/c-2/op-b/']);
  assert.equal(groups[0].objects.length, 2);
});

test('relPathFor keeps the storage layout used by the download/file route', () => {
  assert.equal(relPathFor('comp', { id: 'ph-1', media: 'image' }), 'photos/comp/ph-1.jpg');
  assert.equal(relPathFor('comp', { id: 'ph-2', media: 'video', compExt: 'mov' }), 'photos/comp/ph-2.mov');
  assert.equal(relPathFor('comp', { id: 'ph-3', media: 'gif' }), 'photos/comp/ph-3.gif');
  assert.equal(relPathFor('thumb', { id: 'ph-1' }), 'photos/thumb/ph-1.jpg');
  assert.equal(relPathFor('orig', { id: 'ph-1' }), 'photos/orig/ph-1.orig');
});

test('puller decrypts an uploaded session, writes three versions, applies DB and deletes objects', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-puller-'));
  const oss = fakeOss();
  const compBytes = Uint8Array.from([7, 7, 7, 7]);
  const thumbBytes = Uint8Array.from([1, 2, 3]);
  await uploadToBucket(oss, 'op-1', { id: 'ph-pull-1', caption: '海边', media: 'image' }, {
    comp: { bytes: compBytes },
    thumb: { bytes: thumbBytes }
  }, 'inbox/c-1/op-1/');
  assert.equal(oss.bucket.size, 3, 'comp/thumb/meta objects exist before pull');

  const applied = [];
  const puller = createPuller({
    oss,
    storageRoot: root,
    collectionKey: KEY_B64,
    applySession: async (meta, written, session) => {
      applied.push({ meta, written, session });
    }
  });
  const result = await puller.pullOnce();
  assert.deepEqual(result.errors, []);
  assert.equal(result.pulled, 1);
  assert.equal(result.deleted, 3);
  assert.equal(applied.length, 1);
  assert.equal(applied[0].meta.caption, '海边');
  assert.equal(applied[0].meta.id, 'ph-pull-1');
  assert.equal(applied[0].session.hashes.comp.length, 64, 'plaintext sha256 is reported to the DB layer');
  assert.equal(applied[0].session.nonces.comp.length, 24, 'cipher nonce is reported to the DB layer');
  assert.equal(applied[0].session.opId, 'op-1');
  assert.deepEqual(Array.from(fs.readFileSync(path.join(root, 'photos/comp/ph-pull-1.jpg'))), Array.from(compBytes));
  assert.deepEqual(Array.from(fs.readFileSync(path.join(root, 'photos/thumb/ph-pull-1.jpg'))), Array.from(thumbBytes));
  assert.equal(oss.bucket.size, 0, 'inbox objects are removed after success');
  assert.deepEqual(fs.readdirSync(path.join(root, 'photos/comp')).filter((f) => f.indexOf('.part-') >= 0), [], 'no temp files left');
  fs.rmSync(root, { recursive: true, force: true });
});

test('a tampered object is rejected without deleting it and without applying the DB row', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-puller-tamper-'));
  const oss = fakeOss();
  await uploadToBucket(oss, 'op-2', { id: 'ph-pull-2', media: 'image' }, {
    comp: { bytes: Uint8Array.from([5, 5, 5]) }
  }, 'inbox/c-1/op-2/');
  const compKey = 'inbox/c-1/op-2/comp.enc';
  const tampered = Buffer.from(oss.bucket.get(compKey));
  tampered[tampered.length - 1] ^= 0xff;
  oss.bucket.set(compKey, tampered);

  let applied = 0;
  const puller = createPuller({
    oss,
    storageRoot: root,
    collectionKey: KEY_B64,
    applySession: async () => { applied += 1; }
  });
  const result = await puller.pullOnce();
  assert.equal(result.pulled, 0);
  assert.equal(result.failed, 1);
  assert.match(result.errors[0].reason, /sha256 mismatch|decrypt failed/);
  assert.equal(applied, 0);
  assert.equal(oss.bucket.size, 2, 'tampered session stays in the bucket for evidence');
  assert.equal(fs.existsSync(path.join(root, 'photos/comp/ph-pull-2.jpg')), false);
  fs.rmSync(root, { recursive: true, force: true });
});

test('sessions without meta stay for ILM and are reported, never half-applied', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-puller-orphan-'));
  const oss = fakeOss();
  oss.bucket.set('inbox/c-1/op-3/comp.enc', Buffer.from([1, 2, 3]));
  let applied = 0;
  const puller = createPuller({ oss, storageRoot: root, collectionKey: KEY_B64, applySession: async () => { applied += 1; } });
  const result = await puller.pullOnce();
  assert.equal(result.failed, 1);
  assert.equal(result.errors[0].reason, 'missing meta');
  assert.equal(applied, 0);
  assert.equal(oss.bucket.size, 1);
  fs.rmSync(root, { recursive: true, force: true });
});

test('a missing collection key fails soft with a visible reason', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-puller-nokey-'));
  const puller = createPuller({ oss: fakeOss(), storageRoot: root, collectionKey: '', applySession: async () => {} });
  const result = await puller.pullOnce();
  assert.deepEqual(result.errors, [{ reason: 'no-collection-key' }]);
  assert.equal(result.pulled, 0);
  fs.rmSync(root, { recursive: true, force: true });
});

test('delete failures are reported while the session still counts as pulled', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-puller-delfail-'));
  const oss = fakeOss();
  await uploadToBucket(oss, 'op-4', { id: 'ph-pull-4', media: 'image' }, { comp: { bytes: Uint8Array.from([2, 2]) } }, 'inbox/c-1/op-4/');
  oss.del = async () => ({ deleted: 0, failed: 3 });
  const puller = createPuller({ oss, storageRoot: root, collectionKey: KEY_B64, applySession: async () => {} });
  const result = await puller.pullOnce();
  assert.equal(result.pulled, 1);
  assert.equal(result.deleted, 0);
  assert.equal(result.errors[0].reason, 'delete-failed');
  assert.equal(result.errors[0].remaining, 3);
  fs.rmSync(root, { recursive: true, force: true });
});

test('client-controlled meta.id or compExt cannot escape the storage root', async () => {
  // compExt 白名单：非法扩展名回落到媒体类型的默认值
  assert.equal(compExt({ id: 'ph-1', compExt: 'jpg/../../x' }), 'jpg');
  assert.equal(compExt({ id: 'ph-1', media: 'video', compExt: 'exe' }), 'mp4');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-puller-evil-'));
  const oss = fakeOss();
  const evil = { id: '../../evil', media: 'image', files: {} };
  const comp = crypto.encryptFile(Uint8Array.from([1, 2, 3]), KEY);
  evil.files.comp = { sha256: crypto.sha256Hex(comp) };
  oss.bucket.set('inbox/c-1/op-evil/comp.enc', Buffer.from(comp));
  oss.bucket.set('inbox/c-1/op-evil/meta.enc', Buffer.from(crypto.encryptMeta(evil, KEY)));
  let applied = 0;
  const puller = createPuller({ oss, storageRoot: root, collectionKey: KEY_B64, applySession: async () => { applied += 1; } });
  const result = await puller.pullOnce();
  assert.equal(result.pulled, 0);
  assert.equal(result.failed, 1);
  assert.match(result.errors[0].reason, /bad meta id/);
  assert.equal(applied, 0, 'must reject before touching the DB');
  assert.equal(fs.existsSync(path.join(root, '..', 'evil.jpg')), false, 'no write outside the storage root');
  fs.rmSync(root, { recursive: true, force: true });
});

test('inbox ciphertext uses the per-couple derived key; DB paths stay relative to photos/', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-puller-derived-'));
  const oss = fakeOss();
  const derived = deriveCollectionKey(KEY_B64, 'c-1');
  const store = createStore(memoryStorage());
  store.setMeta({ collectionKey: derived });
  store.addOssPolicies([policy('inbox/c-1/op-derived/')]);
  const uploader = createOssUploader({
    store,
    uploadFile: async (args) => {
      oss.bucket.set(args.formData.key, Buffer.from(store.__lastTemp || []));
      return { statusCode: 200 };
    },
    writeTemp: async (bytes) => {
      store.__lastTemp = bytes;
      return '/tmp/tmp.enc';
    }
  });
  await uploader.uploadSession({
    opId: 'op-derived',
    meta: { id: 'ph-derived', media: 'image', caption: '派生密钥' },
    files: { comp: { bytes: Uint8Array.from([9, 9, 9]) } }
  });
  const applied = [];
  const puller = createPuller({ oss, storageRoot: root, collectionKey: KEY_B64, applySession: async (meta, written) => { applied.push({ meta, written }); } });
  const result = await puller.pullOnce();
  assert.deepEqual(result.errors, []);
  assert.equal(result.pulled, 1);
  assert.equal(applied[0].meta.id, 'ph-derived');
  assert.equal(applied[0].written.comp, 'comp/ph-derived.jpg', 'DB path must match the direct-upload convention');
  assert.ok(fs.readFileSync(path.join(root, 'photos', 'comp', 'ph-derived.jpg')).length > 0);
  assert.equal(oss.bucket.size, 0);
  fs.rmSync(root, { recursive: true, force: true });
});

test('half sessions older than a day are cleaned instead of erroring every poll', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-puller-orphanage-'));
  const oss = fakeOss();
  oss.bucket.set('inbox/c-1/op-old/comp.enc', Buffer.from([1]));
  oss.bucket.set('inbox/c-1/op-fresh/comp.enc', Buffer.from([2]));
  // 走真实 XML + parseListXml 的 LastModified 解析（毫秒），防止假 list 直接注入字段造成假绿
  oss.mtimes.set('inbox/c-1/op-old/comp.enc', Date.now() - 25 * 60 * 60 * 1000);
  oss.mtimes.set('inbox/c-1/op-fresh/comp.enc', Date.now());
  const listed = await oss.list('inbox/');
  assert.ok(listed.every((o) => typeof o.lastModified === 'number' && o.lastModified > 0), 'list timestamps must come through parseListXml');
  const puller = createPuller({ oss, storageRoot: root, collectionKey: KEY_B64, applySession: async () => {} });
  const result = await puller.pullOnce();
  assert.equal(result.deleted, 1, 'stale orphan is removed');
  assert.ok(result.errors.some((e) => e.reason === 'orphan-cleaned' && e.deleted === 1));
  assert.ok(result.errors.some((e) => e.dir === 'inbox/c-1/op-fresh/' && e.reason === 'missing meta'), 'fresh half session stays and is reported');
  assert.equal(oss.bucket.size, 1);
  fs.rmSync(root, { recursive: true, force: true });
});

test('purged or already-applied sessions leave no plaintext files, restore existing files and still delete inbox objects', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-puller-skip-'));
  const oss = fakeOss();
  await uploadToBucket(oss, 'op-skip', { id: 'ph-pull-skip', caption: 'ghost', media: 'image' }, {
    comp: { bytes: Uint8Array.from([4, 4, 4]) },
    thumb: { bytes: Uint8Array.from([1, 1]) }
  }, 'inbox/c-1/op-skip/');
  const compPath = path.join(root, 'photos/comp/ph-pull-skip.jpg');
  fs.mkdirSync(path.dirname(compPath), { recursive: true });
  fs.writeFileSync(compPath, Buffer.from('KEEP-OLD'));

  let seenCheckOnly = false;
  const puller = createPuller({
    oss,
    storageRoot: root,
    collectionKey: KEY_B64,
    applySession: async (meta, written, session) => {
      if (session && session.checkOnly) seenCheckOnly = true;
      return { skipped: true, reason: 'purged' };
    }
  });
  const result = await puller.pullOnce();
  assert.deepEqual(result.errors, []);
  assert.equal(result.pulled, 1);
  assert.equal(result.deleted, 3, 'objects are still removed for purged sessions');
  assert.equal(oss.bucket.size, 0);
  assert.equal(seenCheckOnly, false);
  assert.equal(fs.readFileSync(compPath, 'utf8'), 'KEEP-OLD', 'existing file must be restored when the session is skipped');
  assert.equal(fs.existsSync(path.join(root, 'photos/thumb/ph-pull-skip.jpg')), false, 'new thumb must not remain after skip');
  assert.deepEqual(fs.readdirSync(path.join(root, 'photos/comp')).filter((f) => f.indexOf('.part-') >= 0 || f.indexOf('.bak-') >= 0), []);
  fs.rmSync(root, { recursive: true, force: true });
});

test('failed applySession rolls back freshly written files, cleans temp files and keeps inbox objects for retry', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-puller-applyfail-'));
  const oss = fakeOss();
  await uploadToBucket(oss, 'op-fail', { id: 'ph-pull-fail', caption: 'retry', media: 'image' }, {
    comp: { bytes: Uint8Array.from([8, 8, 8]) }
  }, 'inbox/c-1/op-fail/');
  const puller = createPuller({
    oss,
    storageRoot: root,
    collectionKey: KEY_B64,
    applySession: async () => { throw new Error('db down'); }
  });
  const result = await puller.pullOnce();
  assert.equal(result.pulled, 0);
  assert.equal(result.failed, 1);
  assert.match(result.errors[0].reason, /db down/);
  assert.equal(oss.bucket.size, 2, 'objects stay in the inbox for the next retry');
  assert.equal(fs.existsSync(path.join(root, 'photos/comp/ph-pull-fail.jpg')), false);
  assert.deepEqual(fs.readdirSync(path.join(root, 'photos/comp')).filter((f) => f.indexOf('.part-') >= 0 || f.indexOf('.bak-') >= 0), []);
  fs.rmSync(root, { recursive: true, force: true });
});

test('partially deleted sessions converge on the next poll using the applySession checkOnly probe', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-puller-partial-'));
  const oss = fakeOss();
  await uploadToBucket(oss, 'op-part', { id: 'ph-pull-part', caption: 'partial', media: 'image' }, {
    comp: { bytes: Uint8Array.from([6, 6]) },
    thumb: { bytes: Uint8Array.from([2, 2]) }
  }, 'inbox/c-1/op-part/');
  const originalDel = oss.del.bind(oss);
  let first = true;
  oss.del = async (keys) => {
    if (first) {
      first = false;
      // 模拟第一次删除：comp 成功，thumb/meta 失败（meta 保留）
      const compKey = keys.find((k) => k.endsWith('/comp.enc'));
      oss.bucket.delete(compKey);
      const failedKeys = keys.filter((k) => k !== compKey);
      return { deleted: 1, failed: failedKeys.length, failedKeys: failedKeys };
    }
    return originalDel(keys);
  };
  const probeCalls = [];
  const puller = createPuller({
    oss,
    storageRoot: root,
    collectionKey: KEY_B64,
    applySession: async (meta, written, session) => {
      if (session && session.checkOnly) {
        probeCalls.push(meta.id);
        return { skipped: true, reason: 'already-applied' };
      }
      return { skipped: false, seq: 1 };
    }
  });
  const r1 = await puller.pullOnce();
  assert.equal(r1.pulled, 1);
  assert.equal(r1.errors[0].reason, 'delete-failed');
  assert.equal(oss.bucket.size, 2, 'thumb + meta remain after partial delete');
  const compPath = path.join(root, 'photos/comp/ph-pull-part.jpg');
  const statBefore = fs.statSync(compPath);
  const r2 = await puller.pullOnce();
  assert.deepEqual(probeCalls, ['ph-pull-part'], 'missing file session is probed via applySession before cleanup');
  assert.equal(r2.failed, 0);
  assert.equal(r2.deleted, 2);
  assert.equal(oss.bucket.size, 0);
  assert.equal(fs.statSync(compPath).mtimeMs, statBefore.mtimeMs, 'replay probe must not re-write already-applied files');
  assert.deepEqual(fs.readdirSync(path.dirname(compPath)).filter((f) => f.indexOf('.part-') >= 0 || f.indexOf('.bak-') >= 0), []);
  fs.rmSync(root, { recursive: true, force: true });
});
