require('./helpers/prng.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStore, memoryStorage } = require('../utils/store.js');
const crypto = require('../utils/crypto.js');
const { createOssUploader, buildFormFields, decodeKey, OBJECT_NAME } = require('../utils/oss-upload.js');

const KEY = crypto.newKey();
const KEY_B64 = Buffer.from(KEY).toString('base64');
const KEY_HEX = crypto.toHex(KEY);

function policy(dir, expiresIn) {
  return {
    host: 'couple-inbox.oss-cn-hangzhou.aliyuncs.com',
    dir: dir,
    fields: { 'x-oss-signature-version': 'OSS4-HMAC-SHA256', 'x-oss-signature': 'sig-' + dir, policy: 'doc' },
    expiresAt: Date.now() + (expiresIn === undefined ? 3600000 : expiresIn)
  };
}

function setup() {
  const store = createStore(memoryStorage());
  store.setMeta({ collectionKey: KEY_B64 });
  const uploads = [];
  const temps = [];
  const uploader = createOssUploader({
    store,
    now: () => Date.now(),
    uploadFile: async (args) => {
      uploads.push(args);
      return { statusCode: 200 };
    },
    writeTemp: async (bytes, name) => {
      temps.push({ name, bytes });
      return '/tmp/' + name;
    }
  });
  return { store, uploader, uploads, temps };
}

test('decodeKey accepts base64 and hex 32-byte keys and rejects everything else', () => {
  assert.deepEqual(Array.from(decodeKey(KEY_B64)), Array.from(KEY));
  assert.deepEqual(Array.from(decodeKey(KEY_HEX)), Array.from(KEY));
  assert.equal(decodeKey(''), null);
  assert.equal(decodeKey('short'), null);
  assert.equal(decodeKey(Buffer.alloc(16).toString('base64')), null);
});

test('buildFormFields pins the signed key to the session prefix', () => {
  const fields = buildFormFields(policy('inbox/c-1/op-1/'), OBJECT_NAME.comp);
  assert.equal(fields.key, 'inbox/c-1/op-1/comp.enc');
  assert.equal(fields['x-oss-signature'], 'sig-inbox/c-1/op-1/');
  assert.equal(buildFormFields(policy('inbox/c-1/op-1/'), 'orig.enc', 'inbox/c-1/op-1/raw/orig.enc').key, 'inbox/c-1/op-1/raw/orig.enc');
});

test('uploadSession encrypts comp/thumb/meta, signs the prefix and consumes one policy', async () => {
  const { store, uploader, uploads, temps } = setup();
  store.addOssPolicies([policy('inbox/c-1/op-1/')]);
  const comp = Uint8Array.from([1, 2, 3, 4, 5]);
  const thumb = Uint8Array.from([9, 9, 9]);
  const res = await uploader.uploadSession({
    opId: 'op-1',
    meta: { caption: '海边', takenAt: 1, coupleId: 'c-1' },
    files: { comp: { bytes: comp }, thumb: { bytes: thumb } }
  });
  assert.equal(res.uploaded, true);
  assert.equal(store.ossPolicies().length, 0, 'policy must be consumed');
  assert.equal(uploads.length, 3, 'comp + thumb + meta');
  assert.deepEqual(uploads.map((u) => u.formData.key), [
    'inbox/c-1/op-1/comp.enc',
    'inbox/c-1/op-1/thumb.enc',
    'inbox/c-1/op-1/meta.enc'
  ]);
  uploads.forEach((u) => {
    assert.equal(u.url, 'https://couple-inbox.oss-cn-hangzhou.aliyuncs.com');
    assert.equal(u.formData['x-oss-signature'], 'sig-inbox/c-1/op-1/');
  });
  const compCipher = temps.find((t) => t.name === 'comp.enc').bytes;
  assert.notDeepEqual(Array.from(compCipher.subarray(crypto.HEADER, crypto.HEADER + 5)), Array.from(comp), 'comp must be encrypted on the wire');
  assert.deepEqual(Array.from(crypto.decryptFile(compCipher, KEY)), Array.from(comp));
  const metaCipher = temps.find((t) => t.name === 'meta.enc').bytes;
  const meta = crypto.decryptMeta(metaCipher, KEY);
  assert.equal(meta.opId, 'op-1');
  assert.equal(meta.caption, '海边');
  assert.equal(meta.files.comp.sha256, crypto.sha256Hex(compCipher), 'meta carries ciphertext sha256 for server verification');
  assert.equal('meta' in meta.files, false, 'meta cannot hash itself; server hashes the object it downloads');
  assert.equal(res.files.comp.objectPath, 'inbox/c-1/op-1/comp.enc');
});

test('uploadSession stays queued without a policy or a collection key', async () => {
  const { store, uploader, uploads } = setup();
  const noPolicy = await uploader.uploadSession({ opId: 'op-x', files: { comp: { bytes: Uint8Array.from([1]) } } });
  assert.deepEqual(noPolicy, { queued: true, reason: 'no-policy' });
  assert.equal(uploads.length, 0);
  store.addOssPolicies([policy('inbox/c-1/op-y/')]);
  store.setMeta({ collectionKey: '' });
  const noKey = await uploader.uploadSession({ opId: 'op-y', files: { comp: { bytes: Uint8Array.from([1]) } } });
  assert.deepEqual(noKey, { queued: true, reason: 'no-key' });
  assert.equal(uploads.length, 0);
  assert.equal(store.ossPolicies().length, 1, 'no-key must not burn a policy');
});

test('refill stores the collection key and dedupes policies by prefix', async () => {
  const { store, uploader } = setup();
  const calls = [];
  const api = {
    ossPolicy: async (opIds, token) => {
      calls.push([opIds, token]);
      return {
        collectionKey: KEY_HEX,
        policies: [policy('inbox/c-1/op-a/'), policy('inbox/c-1/op-b/'), policy('inbox/c-1/op-a/')]
      };
    }
  };
  const added = await uploader.refill(api, 'tk', ['op-a', 'op-b'], 2);
  assert.equal(added, 3);
  assert.deepEqual(calls[0][0], ['op-a', 'op-b'], 'refill only asks for the ops it needs');
  assert.equal(store.ossPolicies().length, 2, 'duplicate prefixes are dropped');
  assert.deepEqual(Array.from(decodeKey(store.snapshot().meta.collectionKey)), Array.from(KEY));
});
