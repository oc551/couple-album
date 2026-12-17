const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { buildApp } = require('../../server/src/app.js');
const { createPool, migrate } = require('../../server/src/db.js');

const dsn = process.env.MYSQL_TEST_DSN;
const run = Date.now().toString(36);

function parseDsn(s) {
  const u = new URL(s);
  return { host: u.hostname, port: Number(u.port || 3306), user: u.username, password: u.password, database: u.pathname.slice(1) };
}

test('like toggle and checkin uniqueness', { skip: !dsn && 'MYSQL_TEST_DSN 未提供' }, async () => {
  const pool = createPool({ db: parseDsn(dsn) });
  await migrate(pool, path.join(__dirname, '../../server/migrations'));
  const app = buildApp({ pool, code2Session: async (code) => ({ openid: 'openid-' + code }) });
  const login = async (c) => (await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { code: c } })).json();
  const a = await login('soc-a-' + run);
  const b = await login('soc-b-' + run);
  const inv = await app.inject({ method: 'POST', url: '/api/v1/couple/invite', headers: { authorization: 'Bearer ' + a.token } });
  const code = inv.json().inviteCode;
  await app.inject({ method: 'POST', url: '/api/v1/couple/join', headers: { authorization: 'Bearer ' + b.token }, payload: { code } });
  const auth = { authorization: 'Bearer ' + a.token };
  const album = await app.inject({ method: 'POST', url: '/api/v1/albums', headers: auth, payload: { title: 't' } });
  assert.strictEqual(album.statusCode, 200);
  const like1 = await app.inject({ method: 'POST', url: '/api/v1/photos/px/like', headers: auth });
  assert.strictEqual(like1.statusCode, 404, 'unknown photo like must 404');
  const ck1 = await app.inject({ method: 'POST', url: '/api/v1/checkins', headers: auth, payload: { date: '2026-11-14', note: 'x' } });
  assert.strictEqual(ck1.statusCode, 200);
  const ck2 = await app.inject({ method: 'POST', url: '/api/v1/checkins', headers: auth, payload: { date: '2026-11-14', note: 'dup' } });
  assert.strictEqual(ck2.statusCode, 409, 'same-day checkin must conflict');
  await app.close();
  await pool.end();
});