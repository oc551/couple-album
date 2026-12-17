const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { buildApp } = require('../../server/src/app.js');
const { signUrl } = require('../../server/src/files.js');

test('file endpoint rejects missing signature and forged signature', async () => {
  const app = buildApp({ config: { storageRoot: path.join(__dirname, '..', '..', 'tmp-test-storage'), fileSigSecret: 's' } });
  const noSig = await app.inject({ method: 'GET', url: '/files/thumb/x1' });
  assert.strictEqual(noSig.statusCode, 403);
  const forged = await app.inject({ method: 'GET', url: '/files/evil/x1?exp=9999999999999&sig=' + 'a'.repeat(64) });
  assert.strictEqual(forged.statusCode, 403);
  await app.close();
});

test('file endpoint rejects traversal ids and unknown kinds even with a valid signature', async () => {
  const app = buildApp({ config: { storageRoot: path.join(__dirname, '..', '..', 'tmp-test-storage'), fileSigSecret: 's' } });
  const exp = Date.now() + 60000;
  const evilId = '../../evil';
  const sig = signUrl('s', 'thumb', evilId, exp).sig;
  const traversal = await app.inject({
    method: 'GET',
    url: '/files/thumb/' + encodeURIComponent(evilId) + '?exp=' + exp + '&sig=' + sig
  });
  assert.strictEqual(traversal.statusCode, 400);
  assert.strictEqual(traversal.json().error, 'bad photo id');

  const badKindSig = signUrl('s', 'evil', 'x1', exp).sig;
  const badKind = await app.inject({ method: 'GET', url: '/files/evil/x1?exp=' + exp + '&sig=' + badKindSig });
  assert.strictEqual(badKind.statusCode, 400);
  assert.strictEqual(badKind.json().error, 'bad kind');
  await app.close();
});