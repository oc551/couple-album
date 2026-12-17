const test = require('node:test');
const assert = require('node:assert');
const { buildApp } = require('../../server/src/app.js');

test('health returns ok', async () => {
  const app = buildApp({});
  const res = await app.inject({ method: 'GET', url: '/health' });
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.json().ok, true);
  await app.close();
});

test('health pings DB and turns red when the database is down', async () => {
  const up = buildApp({ pool: { query: async () => [[{ 1: 1 }]] } });
  const ok = await up.inject({ method: 'GET', url: '/health' });
  assert.strictEqual(ok.statusCode, 200);
  assert.strictEqual(ok.json().db, 'up');
  await up.close();

  const down = buildApp({ pool: { query: async () => { throw new Error('db down'); } } });
  const bad = await down.inject({ method: 'GET', url: '/health' });
  assert.strictEqual(bad.statusCode, 503);
  assert.strictEqual(bad.json().ok, false);
  assert.strictEqual(bad.json().db, 'down');
  await down.close();
});

test('health carries the disk watermark so the client can pause original backfill', async () => {
  const low = buildApp({ diskState: () => ({ freeMb: 5000, lowDisk: true }) });
  const res = await low.inject({ method: 'GET', url: '/health' });
  assert.strictEqual(res.json().lowDisk, true);
  assert.strictEqual(res.json().diskFreeMb, 5000);
  await low.close();

  const okDisk = buildApp({ diskState: () => ({ freeMb: 50000, lowDisk: false }) });
  const res2 = await okDisk.inject({ method: 'GET', url: '/health' });
  assert.strictEqual(res2.json().lowDisk, false);
  await okDisk.close();
});