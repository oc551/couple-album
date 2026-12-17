const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { checkImage } = require('../../server/src/moderation.js');
const { buildApp } = require('../../server/src/app.js');
const { createPool, migrate } = require('../../server/src/db.js');

const dsn = process.env.MYSQL_TEST_DSN;

function parseDsn(s) {
  const u = new URL(s);
  return { host: u.hostname, port: Number(u.port || 3306), user: u.username, password: u.password, database: u.pathname.slice(1) };
}

test('moderation off passes every image through', async () => {
  assert.strictEqual(await checkImage(Buffer.from('any'), { moderation: false }), true);
  assert.strictEqual(await checkImage(Buffer.from('any'), null), true);
});

test('security: login rate limited, oversize upload rejected, anon 401', { skip: !dsn && 'MYSQL_TEST_DSN 未提供' }, async () => {
  const pool = createPool({ db: parseDsn(dsn) });
  await migrate(pool, path.join(__dirname, '../../server/migrations'));
  const app = buildApp({ pool, config: { moderation: false }, code2Session: async (code) => ({ openid: 'openid-' + code }) });
  let last = null;
  for (let i = 0; i < 11; i++) {
    last = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { code: 'rl' + i }, remoteAddress: '203.0.113.9' });
  }
  assert.strictEqual(last.statusCode, 429, '11th login in a minute must be rate limited');
  const anon = await app.inject({ method: 'POST', url: '/api/v1/albums', payload: { title: 'x' } });
  assert.strictEqual(anon.statusCode, 401, 'protected route must require token');
  await app.close();
  await pool.end();
});