const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { buildApp } = require('../../server/src/app.js');
const { createPool, migrate } = require('../../server/src/db.js');
const { applySession } = require('../../server/src/oss-ingest.js');

const dsn = process.env.MYSQL_TEST_DSN;
const run = Date.now().toString(36);

function parseDsn(s) {
  const u = new URL(s);
  return { host: u.hostname, port: Number(u.port || 3306), user: u.username, password: u.password, database: u.pathname.slice(1) };
}

test('ingest writes photo + change + pushed_ops once and skips replays/purged ids', { skip: !dsn && 'MYSQL_TEST_DSN 未提供' }, async () => {
  const pool = createPool({ db: parseDsn(dsn) });
  await migrate(pool, path.join(__dirname, '../../server/migrations'));
  const app = buildApp({ pool, code2Session: async (code) => ({ openid: 'openid-' + code }) });
  try {
    const login = async (c) => (await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { code: c } })).json();
    const a = await login('ingest-a-' + run);
    const b = await login('ingest-b-' + run);
    const inv = await app.inject({ method: 'POST', url: '/api/v1/couple/invite', headers: { authorization: 'Bearer ' + a.token } });
    const join = await app.inject({ method: 'POST', url: '/api/v1/couple/join', headers: { authorization: 'Bearer ' + b.token }, payload: { code: inv.json().inviteCode } });
    assert.strictEqual(join.statusCode, 200, join.body);
    const coupleId = join.json().coupleId;
    const photoId = 'ph-oss-' + run;
    const session = {
      coupleId: coupleId,
      opId: 'op-oss-' + run,
      dir: 'inbox/' + coupleId + '/op-oss-' + run + '/',
      hashes: { comp: 'a'.repeat(64) },
      nonces: { comp: Uint8Array.from(new Array(24).fill(7)) }
    };
    const meta = { id: photoId, albumId: 'al-1', caption: '投递来的', takenAt: 1700000000000, city: '杭州', lat: 30.2, lng: 120.1, media: 'image' };
    const written = { comp: 'photos/comp/' + photoId + '.jpg', thumb: 'photos/thumb/' + photoId + '.jpg' };

    const first = await applySession(pool, session, meta, written);
    assert.strictEqual(first.skipped, false);
    assert.ok(first.seq > 0);
    const [rows] = await pool.query('SELECT caption, comp_path, thumb_path, orig_status, city, lat FROM photos WHERE id=?', [photoId]);
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].caption, '投递来的');
    assert.strictEqual(rows[0].comp_path, written.comp);
    assert.strictEqual(rows[0].thumb_path, written.thumb);
    assert.strictEqual(rows[0].orig_status, 'pending');
    assert.strictEqual(Number(rows[0].lat), 30.2);
    const [cipherCols] = await pool.query('SELECT plain_sha256, encrypted, oss_inbox_key, cipher_nonce FROM photos WHERE id=?', [photoId]);
    assert.strictEqual(cipherCols[0].plain_sha256, 'a'.repeat(64));
    assert.strictEqual(Number(cipherCols[0].encrypted), 1);
    assert.strictEqual(cipherCols[0].oss_inbox_key, '', 'inbox key is cleared after the object is consumed');
    assert.strictEqual(Buffer.from(cipherCols[0].cipher_nonce).length, 24);
    const [changes] = await pool.query("SELECT payload FROM changes WHERE couple_id=? AND entity='photo' AND entity_id=? AND op='upsert'", [coupleId, photoId]);
    assert.strictEqual(changes.length, 1);
    const payload = changes[0].payload;
    const parsed = typeof payload === 'string' ? JSON.parse(payload) : payload;
    assert.strictEqual(parsed.id, photoId);
    const [ops] = await pool.query('SELECT client_op_id FROM pushed_ops WHERE client_op_id=?', [session.opId]);
    assert.strictEqual(ops.length, 1);

    const replay = await applySession(pool, session, meta, written);
    assert.deepStrictEqual(replay, { skipped: true, reason: 'already-applied' });
    const [rows2] = await pool.query('SELECT caption FROM photos WHERE id=?', [photoId]);
    assert.strictEqual(rows2.length, 1, 'replay must not duplicate rows');

    const purgedId = 'ph-oss-purged-' + run;
    await pool.query('INSERT INTO changes (couple_id, entity, entity_id, op, payload, created_at) VALUES (?,?,?,?,?,?)', [coupleId, 'photo', purgedId, 'purge', null, Date.now()]);
    const purged = await applySession(pool, { coupleId: coupleId, opId: 'op-oss-purged-' + run, dir: 'inbox/x/' }, { id: purgedId }, {});
    assert.deepStrictEqual(purged, { skipped: true, reason: 'purged' });
    const [noRows] = await pool.query('SELECT id FROM photos WHERE id=?', [purgedId]);
    assert.strictEqual(noRows.length, 0, 'purged ids must not be resurrected by a stale inbox upload');
  } finally {
    await app.close();
    await pool.end();
  }
});
