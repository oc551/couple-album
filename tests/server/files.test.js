const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const path = require('node:path');
const { signUrl, verifyUrl, safeJoin } = require('../../server/src/files.js');

const SECRET = 'test-secret';

test('signUrl/verifyUrl roundtrip and reject exp past / tampered', () => {
  const exp = Date.now() + 300000;
  const { sig } = signUrl(SECRET, 'thumb', 'ph1', exp);
  assert.strictEqual(verifyUrl(SECRET, 'thumb', 'ph1', exp, sig), true);
  assert.strictEqual(verifyUrl(SECRET, 'comp', 'ph1', exp, sig), false, 'kind swap must fail');
  assert.strictEqual(verifyUrl(SECRET, 'thumb', 'ph1', Date.now() - 1000, sig), false, 'expired must fail');
  const tampered = sig.slice(0, -1) + (sig.slice(-1) === '0' ? '1' : '0');
  assert.notStrictEqual(tampered, sig, 'tampered sig must actually differ');
  assert.strictEqual(verifyUrl(SECRET, 'thumb', 'ph1', exp, tampered), false, 'tampered must fail');
  assert.strictEqual(verifyUrl(SECRET, 'thumb', 'ph1', exp, 'nothex'), false);
});

test('safeJoin rejects traversal and bad kind', () => {
  const root = path.join(os.tmpdir(), 'ca-files');
  assert.ok(safeJoin(root, 'orig', 'abc.jpg'));
  assert.strictEqual(safeJoin(root, 'orig', '../../etc/passwd'), null, 'traversal must be rejected');
  assert.strictEqual(safeJoin(root, 'evil', 'abc.jpg'), null, 'unknown kind must be rejected');
  assert.strictEqual(safeJoin(root, 'orig', 'a/b.jpg'), null, 'slash must be rejected');
});