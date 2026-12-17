const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const { buildRuntime } = require('../../server/src/index.js');

const dsn = process.env.MYSQL_TEST_DSN;

function parseDsn(s) {
  const u = new URL(s);
  return { DB_HOST: u.hostname, DB_PORT: u.port, DB_USER: u.username, DB_PASS: u.password, DB_NAME: u.pathname.slice(1) };
}

test('runtime boots pool, migrates and mounts api routes', { skip: !dsn && 'MYSQL_TEST_DSN 未提供' }, async () => {
  const env = parseDsn(dsn);
  env.STORAGE_ROOT = path.join(os.tmpdir(), 'ca-runtime-' + Date.now());
  env.FILE_SIG_SECRET = 'runtime-secret';
  const app = await buildRuntime(env);
  try {
    const anon = await app.inject({ method: 'POST', url: '/api/v1/sync/push', payload: { ops: [] } });
    assert.strictEqual(anon.statusCode, 401, 'api routes must be mounted (401, not 404)');
    const health = await app.inject({ method: 'GET', url: '/health' });
    assert.strictEqual(health.statusCode, 200);
    assert.strictEqual(health.json().ok, true);
  } finally {
    await app.close();
    await app.pool.end();
  }
});

test('runtime closes the pool when migrations fail and keeps the original error', async () => {
  let ended = 0;
  const fakePool = { end: async () => { ended += 1; } };
  const env = { STORAGE_ROOT: path.join(os.tmpdir(), 'ca-runtime-fail-' + Date.now()), FILE_SIG_SECRET: 'runtime-secret', WX_APPID: 'wx', WX_SECRET: 's' };
  await assert.rejects(() => buildRuntime(env, {
    createPool: () => fakePool,
    migrate: async () => { throw new Error('migrate boom'); }
  }), /migrate boom/);
  assert.strictEqual(ended, 1, 'pool.end() must run on migration failure');
});

test('runtime keeps the migration error even if pool.end() also fails', async () => {
  let ended = 0;
  const fakePool = { end: async () => { ended += 1; throw new Error('end boom'); } };
  const env = { STORAGE_ROOT: path.join(os.tmpdir(), 'ca-runtime-fail2-' + Date.now()), FILE_SIG_SECRET: 'runtime-secret', WX_APPID: 'wx', WX_SECRET: 's' };
  await assert.rejects(() => buildRuntime(env, {
    createPool: () => fakePool,
    migrate: async () => { throw new Error('migrate boom'); }
  }), /migrate boom/);
  assert.strictEqual(ended, 1);
});
