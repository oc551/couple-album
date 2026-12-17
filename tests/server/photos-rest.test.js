const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildApp } = require('../../server/src/app.js');
const { createPool, migrate } = require('../../server/src/db.js');

const dsn = process.env.MYSQL_TEST_DSN;
const run = Date.now().toString(36);

function parseDsn(s) {
  const u = new URL(s);
  return { host: u.hostname, port: Number(u.port || 3306), user: u.username, password: u.password, database: u.pathname.slice(1) };
}

test('photo REST list/patch/delete/restore stay couple-scoped and write changes', { skip: !dsn && 'MYSQL_TEST_DSN 未提供' }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-rest-'));
  const pool = createPool({ db: parseDsn(dsn) });
  await migrate(pool, path.join(__dirname, '../../server/migrations'));
  const app = buildApp({
    pool,
    config: { storageRoot: tmp, fileSigSecret: 'rest-secret' },
    code2Session: async (code) => ({ openid: 'openid-' + code }),
    diskState: () => ({ freeMb: 50000, lowDisk: false })
  });
  try {
    const login = async (c) => (await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { code: c } })).json();
    const a = await login('rest-a-' + run);
    const b = await login('rest-b-' + run);
    const inv = await app.inject({ method: 'POST', url: '/api/v1/couple/invite', headers: { authorization: 'Bearer ' + a.token } });
    const join = await app.inject({ method: 'POST', url: '/api/v1/couple/join', headers: { authorization: 'Bearer ' + b.token }, payload: { code: inv.json().inviteCode } });
    assert.strictEqual(join.statusCode, 200, join.body);
    const auth = { authorization: 'Bearer ' + a.token };
    const photoId = 'ph-rest-' + run;
    const push = await app.inject({
      method: 'POST',
      url: '/api/v1/sync/push',
      headers: auth,
      payload: { ops: [{ opId: 'op-rest-up-' + run, op: 'upsert', entity: 'photo', id: photoId, payload: { id: photoId, caption: '原始', takenAt: Date.now() } }] }
    });
    assert.strictEqual(push.statusCode, 200, push.body);

    const list = await app.inject({ method: 'GET', url: '/api/v1/photos?limit=10', headers: auth });
    assert.strictEqual(list.statusCode, 200, list.body);
    assert.strictEqual(list.json().photos.length, 1);
    assert.strictEqual(list.json().photos[0].caption, '原始');

    const patch = await app.inject({
      method: 'PATCH',
      url: '/api/v1/photos/' + photoId,
      headers: auth,
      payload: { caption: '改过', lat: 30.1, lng: 120.2, tags: ['海边'], favorite: true }
    });
    assert.strictEqual(patch.statusCode, 200, patch.body);
    const after = await app.inject({ method: 'GET', url: '/api/v1/photos', headers: auth });
    const row = after.json().photos[0];
    assert.strictEqual(row.caption, '改过');
    assert.strictEqual(row.lat, 30.1);
    assert.deepStrictEqual(row.tags, ['海边']);
    assert.strictEqual(row.favorite, true);

    const changes1 = await app.inject({ method: 'GET', url: '/api/v1/sync/changes?since=0', headers: auth });
    assert.ok(changes1.json().changes.some((c) => c.id === photoId && c.op === 'upsert' && c.payload.caption === '改过'), 'PATCH must land in the change stream');

    const del = await app.inject({ method: 'DELETE', url: '/api/v1/photos/' + photoId, headers: auth });
    assert.strictEqual(del.statusCode, 200, del.body);
    const hidden = await app.inject({ method: 'GET', url: '/api/v1/photos', headers: auth });
    assert.strictEqual(hidden.json().photos.length, 0, 'soft-deleted rows leave the list');
    const changes2 = await app.inject({ method: 'GET', url: '/api/v1/sync/changes?since=0', headers: auth });
    assert.ok(changes2.json().changes.some((c) => c.id === photoId && c.op === 'delete'), 'DELETE must leave a tombstone');

    const restore = await app.inject({ method: 'POST', url: '/api/v1/photos/' + photoId + '/restore', headers: auth });
    assert.strictEqual(restore.statusCode, 200, restore.body);
    const back = await app.inject({ method: 'GET', url: '/api/v1/photos', headers: auth });
    assert.strictEqual(back.json().photos.length, 1, 'restore brings the row back');

    const outsider = await login('rest-c-' + run);
    const other = await app.inject({ method: 'GET', url: '/api/v1/photos', headers: { authorization: 'Bearer ' + outsider.token } });
    assert.deepStrictEqual(other.json().photos, [], 'unbound user sees an empty list');
  } finally {
    await app.close();
    await pool.end();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
