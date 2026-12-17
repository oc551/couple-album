require('./helpers/prng.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const nodeCrypto = require('node:crypto');
const crypto = require('../utils/crypto.js');
const { sha256Hex, utf8Encode, utf8Decode } = crypto;

function bytes(n, seed) {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) out[i] = (i * 31 + (seed || 0)) & 255;
  return out;
}

test('sha256 matches node:crypto for ascii, empty, long and unicode input', () => {
  const cases = ['', 'abc', 'a'.repeat(1000), '情侣相册 · 密文信箱', '😀 emoji'];
  for (const s of cases) {
    assert.equal(sha256Hex(s), nodeCrypto.createHash('sha256').update(Buffer.from(s, 'utf8')).digest('hex'), 'sha256 mismatch for ' + s.slice(0, 12));
  }
  const random = nodeCrypto.randomBytes(777);
  assert.equal(sha256Hex(new Uint8Array(random)), nodeCrypto.createHash('sha256').update(random).digest('hex'));
});

test('utf8 helpers round-trip CJK and astral characters', () => {
  for (const s of ['情侣相册', 'a😀b', '']) {
    assert.equal(utf8Decode(utf8Encode(s)), s);
  }
});

test('encryptFile/decryptFile round-trips frame boundaries and empty input', () => {
  const key = crypto.newKey();
  const sizes = [0, 1, 17, crypto.FRAME - 1, crypto.FRAME, crypto.FRAME + 1, crypto.FRAME * 2 + 5, 1024 * 1024];
  for (const size of sizes) {
    const plain = bytes(size, size % 7);
    const blob = crypto.encryptFile(plain, key);
    assert.notDeepEqual(blob.subarray(crypto.HEADER, crypto.HEADER + 4), plain.subarray(0, 4), 'ciphertext must not equal plaintext prefix');
    const back = crypto.decryptFile(blob, key);
    assert.deepEqual(back, plain, 'round-trip mismatch at size ' + size);
  }
});

test('each encryption uses a fresh nonce and never reuses ciphertext', () => {
  const key = crypto.newKey();
  const plain = bytes(4096, 3);
  const a = crypto.encryptFile(plain, key);
  const b = crypto.encryptFile(plain, key);
  assert.notDeepEqual(a.subarray(8, 8 + crypto.NONCE), b.subarray(8, 8 + crypto.NONCE), 'file nonce must be random per file');
  assert.notDeepEqual(a.subarray(crypto.HEADER), b.subarray(crypto.HEADER), 'ciphertext must differ');
});

test('frame nonces differ per frame and are deterministic from the base nonce', () => {
  const base = crypto.newNonce();
  const n0 = crypto.frameNonce(base, 0);
  const n1 = crypto.frameNonce(base, 1);
  assert.notDeepEqual(n0, n1);
  assert.deepEqual(crypto.frameNonce(base, 1), n1, 'must be deterministic');
  assert.deepEqual(n1.subarray(0, 20), base.subarray(0, 20), 'only the counter tail changes');
});

test('tampering, truncation and wrong keys fail closed', () => {
  const key = crypto.newKey();
  const blob = crypto.encryptFile(bytes(1000, 1), key);
  const flip = new Uint8Array(blob);
  flip[crypto.HEADER + 10] ^= 0xff;
  assert.throws(() => crypto.decryptFile(flip, key), /decrypt failed|truncated/);

  const badMagic = new Uint8Array(blob);
  badMagic[0] = 0;
  assert.throws(() => crypto.decryptFile(badMagic, key), /bad magic/);

  assert.throws(() => crypto.decryptFile(blob.subarray(0, blob.length - 3), key), /truncated|decrypt failed/);
  assert.throws(() => crypto.decryptFile(blob, crypto.newKey()), /decrypt failed/);
  assert.throws(() => crypto.decryptFile(new Uint8Array([1, 2, 3]), key), /cipher too short/);
});

test('encryptMeta/decryptMeta keeps metadata confidential and rejects tamper', () => {
  const key = crypto.newKey();
  const meta = { caption: '海边', takenAt: 1, city: '杭州', lat: 30.25, files: { comp: { sha256: 'a'.repeat(64) } } };
  const blob = crypto.encryptMeta(meta, key);
  assert.equal(blob.length, crypto.NONCE + crypto.TAG + Buffer.byteLength(JSON.stringify(meta)));
  assert.deepEqual(crypto.decryptMeta(blob, key), meta);
  const raw = Buffer.from(blob).toString('latin1');
  assert.ok(raw.indexOf('海边') < 0 && raw.indexOf('杭州') < 0, 'metadata must not leak plaintext');
  const flip = new Uint8Array(blob);
  flip[flip.length - 1] ^= 1;
  assert.throws(() => crypto.decryptMeta(flip, key), /meta decrypt failed/);
  assert.throws(() => crypto.decryptMeta(blob, crypto.newKey()), /meta decrypt failed/);
});

test('1MB encryption stays in a workable range (G0 budget probe)', () => {
  const key = crypto.newKey();
  const plain = bytes(1024 * 1024, 5);
  const t0 = Date.now();
  const blob = crypto.encryptFile(plain, key);
  const encryptMs = Date.now() - t0;
  const t1 = Date.now();
  const back = crypto.decryptFile(blob, key);
  const decryptMs = Date.now() - t1;
  assert.equal(back.length, plain.length);
  console.log('CRYPTO_BUDGET', JSON.stringify({ encryptMs, decryptMs, cipherBytes: blob.length }));
  assert.ok(encryptMs < 5000 && decryptMs < 5000, '1MB secretbox must stay well under 5s on desktop baseline');
});
