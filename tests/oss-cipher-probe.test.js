require('./helpers/prng.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('../utils/crypto.js');
const { looksPlain, looksCipher, probe } = require('../tools/oss-cipher-probe.js');

const KEY = crypto.newKey();

function fakeClient(map) {
  return {
    async list() {
      return Object.keys(map).map((key) => ({ key: key, size: map[key].length }));
    },
    async get(key) {
      if (!map[key]) throw new Error('not found');
      return map[key];
    }
  };
}

test('looksPlain detects real image/video magic and ignores ciphertext', () => {
  assert.equal(looksPlain(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0])), 'jpeg');
  assert.equal(looksPlain(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d])), 'png');
  assert.equal(looksPlain(Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39])), 'gif');
  assert.equal(looksPlain(Uint8Array.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70])), 'mp4');
  const cipher = crypto.encryptFile(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]), KEY);
  assert.equal(looksPlain(cipher), '');
  assert.equal(looksCipher(cipher), true);
  assert.equal(looksCipher(Uint8Array.from([0xff, 0xd8, 0xff])), false);
});

test('probe passes encrypted objects and flags plaintext leftovers', async () => {
  const cipherA = crypto.encryptFile(Uint8Array.from([1, 2, 3]), KEY);
  const cipherB = crypto.encryptFile(Uint8Array.from([4, 5, 6]), KEY);
  const ok = await probe(fakeClient({ 'inbox/c/op/a.enc': cipherA, 'inbox/c/op/b.enc': cipherB }), 'inbox/');
  assert.equal(ok.checked, 2);
  assert.equal(ok.cipher, 2);
  assert.deepEqual(ok.plain, []);
  assert.deepEqual(ok.failed, []);

  const bad = await probe(fakeClient({
    'inbox/c/op/a.enc': cipherA,
    'inbox/c/op/leak.jpg': Uint8Array.from([0xff, 0xd8, 0xff, 0x00])
  }), 'inbox/');
  assert.equal(bad.checked, 2);
  assert.deepEqual(bad.plain, [{ key: 'inbox/c/op/leak.jpg', kind: 'jpeg' }]);
});

test('probe reports unreadable objects instead of silently passing', async () => {
  const res = await probe(fakeClient({}), 'inbox/');
  assert.deepEqual(res, { checked: 0, cipher: 0, plain: [], failed: [] });
  const broken = {
    list: async () => [{ key: 'inbox/c/op/x.enc' }],
    get: async () => { throw new Error('403'); }
  };
  const out = await probe(broken, 'inbox/');
  assert.deepEqual(out.failed, [{ key: 'inbox/c/op/x.enc', reason: '403' }]);
});
