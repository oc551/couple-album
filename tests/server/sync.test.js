const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildApp } = require('../../server/src/app.js');
const { createPool, migrate } = require('../../server/src/db.js');
const { pickSharedMeta } = require('../../server/src/routes/sync.js');

const dsn = process.env.MYSQL_TEST_DSN;
const run = Date.now().toString(36);

test('shared meta whitelist keeps bgId/togetherSince/profiles and strips device secrets', () => {
  assert.deepStrictEqual(pickSharedMeta({ bgId: 'bg-07', token: 'secret', serverUrl: 'http://pc' }), { bgId: 'bg-07' });
  assert.strictEqual(pickSharedMeta({ token: 'secret' }), null);
  assert.strictEqual(pickSharedMeta({ bgId: '' }), null);
  assert.strictEqual(pickSharedMeta({ bgId: 7 }), null);
  assert.strictEqual(pickSharedMeta({ bgId: 'x'.repeat(33) }), null);
  assert.strictEqual(pickSharedMeta(null), null);

  assert.deepStrictEqual(pickSharedMeta({ togetherSince: '2022-02-22' }), { togetherSince: '2022-02-22' });
  assert.deepStrictEqual(pickSharedMeta({ togetherSince: '2024-02-29' }), { togetherSince: '2024-02-29' }, 'leap day is a real date');
  for (const bad of ['2026-02-29', '2026-02-30', '2026-13-01', '2024-2-3', '20220222', '', 20220222, null]) {
    assert.strictEqual(pickSharedMeta({ togetherSince: bad }), null, 'invalid togetherSince must be rejected: ' + JSON.stringify(bad));
  }

  const profiles = {
    'u-a': { name: '小美', avatar: 'https://x/a.png' },
    'u-b': { name: '阿明' }
  };
  assert.deepStrictEqual(
    pickSharedMeta({ profiles, token: 't', serverUrl: 's', me: { id: 'u-evil' }, partner: { id: 'u-evil2' }, openid: 'oid' }),
    { profiles },
    'profiles pass through while identity/device fields are stripped'
  );
  assert.deepStrictEqual(
    pickSharedMeta({
      profiles: {
        'u-a': { name: ' 小美 ', avatar: '/usr/ca-photos/local.png', evil: 1 },
        'u-b': { name: 'x'.repeat(41) },
        'u-c': { avatar: 'javascript:alert(1)', name: '标签' },
        'u-d': 'not-object',
        'bad key': { name: 'x' },
        'u-e': { evil: 1 }
      }
    }),
    { profiles: { 'u-a': { name: '小美' }, 'u-c': { name: '标签' } } },
    'unknown fields, local paths, oversized names and bad keys are filtered'
  );
  const maxAvatar = 'https://x/' + 'a'.repeat(502);
  assert.strictEqual(maxAvatar.length, 512);
  assert.strictEqual(pickSharedMeta({ profiles: { 'u-a': { name: 'a', avatar: 'https://x/' + 'a'.repeat(503) } } }).profiles['u-a'].avatar, undefined);
  assert.strictEqual(pickSharedMeta({ profiles: { 'u-a': { name: 'a', avatar: maxAvatar } } }).profiles['u-a'].avatar, maxAvatar);
  const nine = {};
  for (let i = 0; i < 9; i++) nine['u-' + i] = { name: 'n' + i };
  assert.strictEqual(pickSharedMeta({ profiles: nine }), null, 'more than 8 profile keys must be rejected');
  assert.strictEqual(pickSharedMeta({ profiles: [] }), null, 'arrays are not valid profiles');
  assert.strictEqual(pickSharedMeta({ profiles: { 'u-a': { name: 'x'.repeat(41) } } }), null);
  const proto = JSON.parse('{"__proto__":{"name":"evil"},"u-a":{"name":"ok"}}');
  assert.deepStrictEqual(pickSharedMeta({ profiles: proto }), { profiles: { 'u-a': { name: 'ok' } } }, 'prototype keys are ignored');
  assert.deepStrictEqual(
    pickSharedMeta({ bgId: 'bg-01', togetherSince: '2022-02-22', profiles: { 'u-a': { name: '小美' } }, token: 'x', openid: 'o' }),
    { bgId: 'bg-01', togetherSince: '2022-02-22', profiles: { 'u-a': { name: '小美' } } }
  );
});

test('togetherSince and profiles roundtrip between client store and server whitelist', () => {
  const { createStore, memoryStorage } = require('../../utils/store.js');
  const sender = createStore(memoryStorage());
  sender.setMeta({
    token: 'secret-token',
    serverUrl: 'http://pc',
    openid: 'oid-secret',
    me: { id: 'u-a', name: '小美', avatar: '/usr/ca-photos/me.png' },
    partner: { id: 'u-b', name: '阿明', avatar: '/usr/ca-photos/partner.png' }
  });
  sender.setMeta({ togetherSince: '2023-05-20' });
  sender.setMeta({ profiles: { 'u-a': { name: '小美', avatar: '/usr/ca-photos/me.png' }, 'u-b': { name: '阿明' } } });
  const ops = sender.takeOutbox(10);
  assert.strictEqual(ops.length, 2);
  const sharedTogether = pickSharedMeta(ops[0].payload);
  const sharedProfiles = pickSharedMeta(ops[1].payload);
  assert.deepStrictEqual(sharedTogether, { togetherSince: '2023-05-20' });
  assert.deepStrictEqual(sharedProfiles, { profiles: { 'u-a': { name: '小美' }, 'u-b': { name: '阿明' } } });
  const wire = JSON.stringify([sharedTogether, sharedProfiles]);
  for (const secret of ['secret-token', 'http://pc', 'oid-secret', 'ca-photos']) {
    assert.strictEqual(wire.includes(secret), false, secret + ' must never reach the shared meta stream');
  }
  const receiver = createStore(memoryStorage());
  receiver.setMeta({ token: 'receiver-token', serverUrl: 'http://receiver', me: { id: 'u-b', name: '本地名', avatar: '/usr/ca-photos/b.png' } });
  receiver.applyRemote([
    { seq: 1, entity: 'meta', id: 'meta', op: 'upsert', payload: sharedTogether },
    { seq: 2, entity: 'meta', id: 'meta', op: 'upsert', payload: sharedProfiles }
  ]);
  const meta = receiver.snapshot().meta;
  assert.strictEqual(meta.togetherSince, '2023-05-20');
  assert.deepStrictEqual(meta.profiles, { 'u-a': { name: '小美' }, 'u-b': { name: '阿明' } });
  assert.strictEqual(meta.token, 'receiver-token', 'remote meta must not overwrite local token');
  assert.strictEqual(meta.serverUrl, 'http://receiver');
  assert.strictEqual(meta.me.name, '本地名', 'remote meta must not overwrite local me');
  assert.strictEqual(meta.me.avatar, '/usr/ca-photos/b.png');
});

function parseDsn(s) {
  const u = new URL(s);
  return { host: u.hostname, port: Number(u.port || 3306), user: u.username, password: u.password, database: u.pathname.slice(1) };
}

test('meta push with togetherSince/profiles is sanitized and reaches the partner change stream', { skip: !dsn && 'MYSQL_TEST_DSN 未提供' }, async () => {
  const pool = createPool({ db: parseDsn(dsn) });
  await migrate(pool, path.join(__dirname, '../../server/migrations'));
  const app = buildApp({ pool, code2Session: async (code) => ({ openid: 'openid-' + code }) });
  try {
    const login = async (c) => (await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { code: c } })).json();
    const a = await login('meta-a-' + run);
    const b = await login('meta-b-' + run);
    const inv = await app.inject({ method: 'POST', url: '/api/v1/couple/invite', headers: { authorization: 'Bearer ' + a.token } });
    const join = await app.inject({ method: 'POST', url: '/api/v1/couple/join', headers: { authorization: 'Bearer ' + b.token }, payload: { code: inv.json().inviteCode } });
    assert.strictEqual(join.statusCode, 200, join.body);
    const auth = { authorization: 'Bearer ' + a.token };
    const push = (ops) => app.inject({ method: 'POST', url: '/api/v1/sync/push', headers: auth, payload: { ops } });
    const r = await push([
      {
        opId: 'op-meta-shared-' + run,
        op: 'upsert',
        entity: 'meta',
        id: 'meta',
        payload: {
          togetherSince: '2024-05-20',
          profiles: {
            [a.user.id]: { name: '小美' },
            [b.user.id]: { name: '阿明', avatar: '/usr/ca-photos/x.png', evil: 1 }
          },
          token: 'must-not-leak',
          serverUrl: 'http://pc',
          openid: 'oid',
          me: { id: a.user.id, name: '黑' }
        }
      },
      { opId: 'op-meta-bad-' + run, op: 'upsert', entity: 'meta', id: 'meta', payload: { togetherSince: '2026-02-30', profiles: 'bad', token: 'only-local' } }
    ]);
    assert.strictEqual(r.statusCode, 200, r.body);
    const results = r.json().results;
    assert.ok(results[0].seq, 'valid shared meta op applies: ' + r.body);
    assert.strictEqual(results[1].skipped, true, 'meta op with no valid shared field is skipped');
    const pull = await app.inject({ method: 'GET', url: '/api/v1/sync/changes?since=0', headers: { authorization: 'Bearer ' + b.token } });
    const metaChanges = pull.json().changes.filter((c) => c.entity === 'meta');
    assert.strictEqual(metaChanges.length, 1);
    assert.deepStrictEqual(metaChanges[0].payload, {
      togetherSince: '2024-05-20',
      profiles: { [a.user.id]: { name: '小美' }, [b.user.id]: { name: '阿明' } }
    });
  } finally {
    await app.close();
    await pool.end();
  }
});

test('purge deletes row, interactions, server files and blocks stale upserts', { skip: !dsn && 'MYSQL_TEST_DSN 未提供' }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-purge-'));
  const pool = createPool({ db: parseDsn(dsn) });
  await migrate(pool, path.join(__dirname, '../../server/migrations'));
  const app = buildApp({ pool, config: { storageRoot: tmp, fileSigSecret: 'purge-secret' }, code2Session: async (code) => ({ openid: 'openid-' + code }) });
  try {
    const login = async (c) => (await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { code: c } })).json();
    const a = await login('purge-a-' + run);
    const b = await login('purge-b-' + run);
    const inv = await app.inject({ method: 'POST', url: '/api/v1/couple/invite', headers: { authorization: 'Bearer ' + a.token } });
    const join = await app.inject({ method: 'POST', url: '/api/v1/couple/join', headers: { authorization: 'Bearer ' + b.token }, payload: { code: inv.json().inviteCode } });
    assert.strictEqual(join.statusCode, 200, join.body);
    const auth = { authorization: 'Bearer ' + a.token };
    const coupleId = join.json().coupleId;
    const photoId = 'ph-purge-' + run;
    const push = (ops) => app.inject({ method: 'POST', url: '/api/v1/sync/push', headers: auth, payload: { ops } });
    const up = await push([{ opId: 'op-purge-up-' + run, op: 'upsert', entity: 'photo', id: photoId, payload: { id: photoId, caption: '待彻底删除' } }]);
    assert.strictEqual(up.statusCode, 200, up.body);
    const like = await app.inject({ method: 'POST', url: '/api/v1/photos/' + photoId + '/like', headers: auth });
    assert.strictEqual(like.statusCode, 200, like.body);
    const comment = await app.inject({ method: 'POST', url: '/api/v1/photos/' + photoId + '/comments', headers: auth, payload: { body: '一起删' } });
    assert.strictEqual(comment.statusCode, 200, comment.body);
    await pool.query('INSERT INTO upload_sessions (id, photo_id, user_id, offset, total, status, updated_at) VALUES (?,?,?,?,?,?,?)', [photoId, photoId, a.user.id, 10, 10, 'done', Date.now()]);
    const wishId = 'wi-purge-' + run;
    const checkinId = 'ck-purge-' + run;
    await pool.query("INSERT INTO wishes (id, couple_id, title, note, status, done_at, done_photo_id, created_by, is_deleted, created_at, updated_at) VALUES (?,?,?,?, 'done', ?, ?, ?, 0, ?, ?)", [wishId, coupleId, '去看海', '', Date.now(), photoId, a.user.id, Date.now(), Date.now()]);
    await pool.query('INSERT INTO checkins (id, couple_id, user_id, date, note, photo_id, created_at) VALUES (?,?,?,?,?,?,?)', [checkinId, coupleId, a.user.id, '2020-01-01', '', photoId, Date.now()]);
    ['orig', 'comp', 'thumb'].forEach((k) => fs.mkdirSync(path.join(tmp, 'photos', k), { recursive: true }));
    const files = {
      orig: path.join(tmp, 'photos', 'orig', photoId + '.orig'),
      comp: path.join(tmp, 'photos', 'comp', photoId + '.jpg'),
      thumb: path.join(tmp, 'photos', 'thumb', photoId + '.jpg')
    };
    Object.keys(files).forEach((k) => fs.writeFileSync(files[k], Buffer.from('purge-me')));
    await pool.query('UPDATE photos SET orig_path=?, comp_path=?, thumb_path=? WHERE id=?', ['orig/' + photoId + '.orig', 'comp/' + photoId + '.jpg', 'thumb/' + photoId + '.jpg', photoId]);

    const purge = await push([{ opId: 'op-purge-del-' + run, op: 'purge', entity: 'photo', id: photoId, payload: null }]);
    assert.strictEqual(purge.statusCode, 200, purge.body);
    const [rows] = await pool.query('SELECT id FROM photos WHERE id=?', [photoId]);
    assert.strictEqual(rows.length, 0, 'purge must delete the photo row');
    const [likes] = await pool.query('SELECT photo_id FROM likes WHERE photo_id=?', [photoId]);
    assert.strictEqual(likes.length, 0, 'purge must delete likes');
    const [comments] = await pool.query('SELECT id FROM comments WHERE photo_id=?', [photoId]);
    assert.strictEqual(comments.length, 0, 'purge must delete comments');
    const [sessions] = await pool.query('SELECT id FROM upload_sessions WHERE photo_id=?', [photoId]);
    assert.strictEqual(sessions.length, 0, 'purge must delete upload sessions');
    const [purgedWish] = await pool.query('SELECT done_photo_id FROM wishes WHERE id=?', [wishId]);
    assert.strictEqual(purgedWish[0].done_photo_id, null, 'purge must not leave a dangling wish photo');
    const [purgedCheckin] = await pool.query('SELECT photo_id FROM checkins WHERE id=?', [checkinId]);
    assert.strictEqual(purgedCheckin[0].photo_id, null, 'purge must not leave a dangling checkin photo');
    Object.keys(files).forEach((k) => assert.strictEqual(fs.existsSync(files[k]), false, 'purge must delete server ' + k + ' file'));

    const stale = await push([{ opId: 'op-purge-stale-' + run, op: 'upsert', entity: 'photo', id: photoId, payload: { id: photoId, caption: '复活' } }]);
    assert.strictEqual(stale.statusCode, 200, stale.body);
    assert.strictEqual(stale.json().results[0].skipped, true, 'upsert after purge must be skipped');
    const [again] = await pool.query('SELECT id FROM photos WHERE id=?', [photoId]);
    assert.strictEqual(again.length, 0, 'stale upsert must not resurrect the photo');

    const pull = await app.inject({ method: 'GET', url: '/api/v1/sync/changes?since=0', headers: { authorization: 'Bearer ' + b.token } });
    const purged = pull.json().changes.filter((c) => c.entity === 'photo' && c.id === photoId && c.op === 'purge');
    assert.strictEqual(purged.length, 1, 'partner must see exactly one purge tombstone');
  } finally {
    await app.close();
    await pool.end();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('like delete only removes the authenticated user like', { skip: !dsn && 'MYSQL_TEST_DSN 未提供' }, async () => {
  const pool = createPool({ db: parseDsn(dsn) });
  await migrate(pool, path.join(__dirname, '../../server/migrations'));
  const app = buildApp({ pool, code2Session: async (code) => ({ openid: 'openid-' + code }) });
  try {
    const login = async (c) => (await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { code: c } })).json();
    const a = await login('like-a-' + run);
    const b = await login('like-b-' + run);
    const inv = await app.inject({ method: 'POST', url: '/api/v1/couple/invite', headers: { authorization: 'Bearer ' + a.token } });
    await app.inject({ method: 'POST', url: '/api/v1/couple/join', headers: { authorization: 'Bearer ' + b.token }, payload: { code: inv.json().inviteCode } });
    const auth = { authorization: 'Bearer ' + a.token };
    const photoId = 'ph-like-' + run;
    const push = (ops) => app.inject({ method: 'POST', url: '/api/v1/sync/push', headers: auth, payload: { ops } });
    const photoUp = await push([{ opId: 'op-like-photo-' + run, op: 'upsert', entity: 'photo', id: photoId, payload: { id: photoId, media: 'image' } }]);
    assert.strictEqual(photoUp.statusCode, 200, photoUp.body);
    await pool.query('INSERT INTO likes (photo_id, user_id, created_at) VALUES (?,?,?)', [photoId, 'u-her', Date.now()]);
    await pool.query('INSERT INTO likes (photo_id, user_id, created_at) VALUES (?,?,?)', [photoId, a.user.id, Date.now()]);
    const r1 = await push([{ opId: 'op-like-payload-' + run, op: 'delete', entity: 'like', id: photoId + ':u-her', payload: { photoId: photoId, userId: 'u-her' } }]);
    assert.strictEqual(r1.statusCode, 200, r1.body);
    const [l1] = await pool.query('SELECT photo_id FROM likes WHERE photo_id=? AND user_id=?', [photoId, a.user.id]);
    assert.strictEqual(l1.length, 0, 'payload delete removes the session user like');
    const [l1Other] = await pool.query('SELECT photo_id FROM likes WHERE photo_id=? AND user_id=?', [photoId, 'u-her']);
    assert.strictEqual(l1Other.length, 1, 'spoofed payload userId must not delete another user like');

    await pool.query('INSERT INTO likes (photo_id, user_id, created_at) VALUES (?,?,?)', [photoId, a.user.id, Date.now()]);
    const r2 = await push([{ opId: 'op-like-id-' + run, op: 'delete', entity: 'like', id: photoId + ':u-her', payload: null }]);
    assert.strictEqual(r2.statusCode, 200, r2.body);
    const [l2] = await pool.query('SELECT photo_id FROM likes WHERE photo_id=? AND user_id=?', [photoId, a.user.id]);
    assert.strictEqual(l2.length, 0, 'null payload delete removes the session user like using photoId from id');
    const [l2Other] = await pool.query('SELECT photo_id FROM likes WHERE photo_id=? AND user_id=?', [photoId, 'u-her']);
    assert.strictEqual(l2Other.length, 1, 'like row of the other user stays intact');
  } finally {
    await app.close();
    await pool.end();
  }
});

test('album delete cascades live photos server-side', { skip: !dsn && 'MYSQL_TEST_DSN 未提供' }, async () => {
  const pool = createPool({ db: parseDsn(dsn) });
  await migrate(pool, path.join(__dirname, '../../server/migrations'));
  const app = buildApp({ pool, code2Session: async (code) => ({ openid: 'openid-' + code }) });
  try {
    const login = async (c) => (await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { code: c } })).json();
    const a = await login('cascade-a-' + run);
    const b = await login('cascade-b-' + run);
    const inv = await app.inject({ method: 'POST', url: '/api/v1/couple/invite', headers: { authorization: 'Bearer ' + a.token } });
    await app.inject({ method: 'POST', url: '/api/v1/couple/join', headers: { authorization: 'Bearer ' + b.token }, payload: { code: inv.json().inviteCode } });
    const auth = { authorization: 'Bearer ' + a.token };
    const albumId = 'al-cascade-' + run;
    const photoId = 'ph-cascade-' + run;
    const push = (ops) => app.inject({ method: 'POST', url: '/api/v1/sync/push', headers: auth, payload: { ops } });
    await push([
      { opId: 'op-al-up-' + run, op: 'upsert', entity: 'album', id: albumId, payload: { id: albumId, title: '待删夹' } },
      { opId: 'op-ph-up-' + run, op: 'upsert', entity: 'photo', id: photoId, payload: { id: photoId, albumId: albumId, caption: '夹内照片' } }
    ]);
    const del = await push([{ opId: 'op-al-del-' + run, op: 'delete', entity: 'album', id: albumId, payload: null }]);
    assert.strictEqual(del.statusCode, 200, del.body);
    const [rows] = await pool.query('SELECT is_deleted, deleted_at FROM photos WHERE id=?', [photoId]);
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(Number(rows[0].is_deleted), 1, 'album delete must soft-delete its photos');
    assert.ok(Number(rows[0].deleted_at) > 0);
  } finally {
    await app.close();
    await pool.end();
  }
});

test('social entities apply to tables and reach the change stream', { skip: !dsn && 'MYSQL_TEST_DSN 未提供' }, async () => {
  const pool = createPool({ db: parseDsn(dsn) });
  await migrate(pool, path.join(__dirname, '../../server/migrations'));
  const app = buildApp({ pool, code2Session: async (code) => ({ openid: 'openid-' + code }) });
  try {
    const login = async (c) => (await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { code: c } })).json();
    const a = await login('social-a-' + run);
    const b = await login('social-b-' + run);
    const inv = await app.inject({ method: 'POST', url: '/api/v1/couple/invite', headers: { authorization: 'Bearer ' + a.token } });
    await app.inject({ method: 'POST', url: '/api/v1/couple/join', headers: { authorization: 'Bearer ' + b.token }, payload: { code: inv.json().inviteCode } });
    const auth = { authorization: 'Bearer ' + a.token };
    const anId = 'an-sync-' + run;
    const wishId = 'wi-sync-' + run;
    const checkinId = 'ck-sync-' + run;
    const push = (ops) => app.inject({ method: 'POST', url: '/api/v1/sync/push', headers: auth, payload: { ops } });
    const up = await push([
      { opId: 'op-an-' + run, op: 'upsert', entity: 'anniversary', id: anId, payload: { id: anId, title: '在一起', date: '2022-02-22', repeatYearly: true, remind: true } },
      { opId: 'op-wi-' + run, op: 'upsert', entity: 'wish', id: wishId, payload: { id: wishId, title: '去看海', note: '夏天', status: 'wish', createdBy: a.user.id, createdAt: 111, updatedAt: 222 } },
      { opId: 'op-ck-' + run, op: 'upsert', entity: 'checkin', id: checkinId, payload: { id: checkinId, date: '2026-11-01', note: '打卡', createdBy: a.user.id, createdAt: 333 } }
    ]);
    assert.strictEqual(up.statusCode, 200, up.body);
    const [an] = await pool.query('SELECT title, DATE_FORMAT(date, "%Y-%m-%d") AS d, remind FROM anniversaries WHERE id=?', [anId]);
    assert.deepStrictEqual(an[0], { title: '在一起', d: '2022-02-22', remind: 1 });
    const [wi] = await pool.query('SELECT title, note, status FROM wishes WHERE id=?', [wishId]);
    assert.deepStrictEqual(wi[0], { title: '去看海', note: '夏天', status: 'wish' });
    const [ck] = await pool.query('SELECT note, DATE_FORMAT(date, "%Y-%m-%d") AS d FROM checkins WHERE id=?', [checkinId]);
    assert.deepStrictEqual(ck[0], { note: '打卡', d: '2026-11-01' });

    const pull = await app.inject({ method: 'GET', url: '/api/v1/sync/changes?since=0', headers: { authorization: 'Bearer ' + b.token } });
    const changes = pull.json().changes;
    assert.ok(changes.some((c) => c.entity === 'anniversary' && c.id === anId && c.payload.title === '在一起'));
    assert.ok(changes.some((c) => c.entity === 'wish' && c.id === wishId && c.payload.status === 'wish'));
    assert.ok(changes.some((c) => c.entity === 'checkin' && c.id === checkinId && c.payload.note === '打卡'));

    const del = await push([
      { opId: 'op-an-del-' + run, op: 'delete', entity: 'anniversary', id: anId, payload: null },
      { opId: 'op-wi-del-' + run, op: 'delete', entity: 'wish', id: wishId, payload: null }
    ]);
    assert.strictEqual(del.statusCode, 200, del.body);
    const [anAfter] = await pool.query('SELECT id FROM anniversaries WHERE id=?', [anId]);
    assert.strictEqual(anAfter.length, 0);
    const [wiAfter] = await pool.query('SELECT is_deleted FROM wishes WHERE id=?', [wishId]);
    assert.strictEqual(Number(wiAfter[0].is_deleted), 1);
  } finally {
    await app.close();
    await pool.end();
  }
});

test('push is idempotent and changes isolate by couple', { skip: !dsn && 'MYSQL_TEST_DSN 未提供' }, async () => {
  const pool = createPool({ db: parseDsn(dsn) });
  await migrate(pool, path.join(__dirname, '../../server/migrations'));
  const app = buildApp({ pool, code2Session: async (code) => ({ openid: 'openid-' + code }) });
  const login = async (c) => (await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { code: c } })).json();
  const a = await login('sync-a-' + run);
  const b = await login('sync-b-' + run);
  const inv = await app.inject({ method: 'POST', url: '/api/v1/couple/invite', headers: { authorization: 'Bearer ' + a.token } });
  const code = inv.json().inviteCode;
  await app.inject({ method: 'POST', url: '/api/v1/couple/join', headers: { authorization: 'Bearer ' + b.token }, payload: { code } });
  const auth = { authorization: 'Bearer ' + a.token };
  const push = (ops) => app.inject({ method: 'POST', url: '/api/v1/sync/push', headers: auth, payload: { ops } });
  const photo1 = 'ph-sync1-' + run;
  const photo2 = 'ph-sync2-' + run;
  const r1 = await push([
    { opId: 'op-1-' + run, op: 'upsert', entity: 'photo', id: photo1, payload: { id: photo1, caption: 'hi' } },
    { opId: 'op-2-' + run, op: 'upsert', entity: 'photo', id: photo2, payload: { id: photo2, caption: 'yo' } }
  ]);
  assert.strictEqual(r1.statusCode, 200);
  assert.ok(r1.json().results.every((r) => r.seq), 'unique photo upserts must apply: ' + r1.body);
  const pull1 = await app.inject({ method: 'GET', url: '/api/v1/sync/changes?since=0', headers: auth });
  const c1 = pull1.json().changes;
  assert.ok(c1.length >= 2, 'pull should include pushed ops');
  const countBefore = c1.length;
  const metaPush = await push([{ opId: 'op-meta-' + run, op: 'upsert', entity: 'meta', id: 'meta', payload: { token: 'must-not-leak' } }]);
  assert.strictEqual(metaPush.statusCode, 200);
  assert.strictEqual(metaPush.json().results[0].skipped, true);
  const pullMeta = await app.inject({ method: 'GET', url: '/api/v1/sync/changes?since=0', headers: auth });
  assert.strictEqual(pullMeta.json().changes.length, countBefore, 'meta ops must not enter the change stream');
  const r2 = await push([{ opId: 'op-1-' + run, op: 'upsert', entity: 'photo', id: photo1, payload: { id: photo1, caption: 'hi' } }]);
  assert.strictEqual(r2.json().results[0].dup, true, 'replay must be marked duplicate');
  const pull2 = await app.inject({ method: 'GET', url: '/api/v1/sync/changes?since=0', headers: auth });
  assert.strictEqual(pull2.json().changes.length, countBefore, 'replay must not add changes');
  const metaBg = await push([{ opId: 'op-meta-bg-' + run, op: 'upsert', entity: 'meta', id: 'meta', payload: { bgId: 'bg-07', token: 'must-not-leak' } }]);
  assert.strictEqual(metaBg.statusCode, 200);
  assert.ok(!metaBg.json().results[0].skipped, 'bgId is a shared meta field');
  const pullBg = await app.inject({ method: 'GET', url: '/api/v1/sync/changes?since=0', headers: auth });
  const metaChanges = pullBg.json().changes.filter((c) => c.entity === 'meta');
  assert.strictEqual(metaChanges.length, 1);
  assert.deepStrictEqual(metaChanges[0].payload, { bgId: 'bg-07' }, 'shared meta payload must strip token');
  await push([{ opId: 'op-3-' + run, op: 'delete', entity: 'photo', id: photo1, payload: { id: photo1 } }]);
  const pull3 = await app.inject({ method: 'GET', url: '/api/v1/sync/changes?since=0', headers: auth });
  const tomb = pull3.json().changes.find((c) => c.id === photo1 && c.op === 'delete');
  assert.ok(tomb, 'delete must appear as tombstone');
  const other = await login('sync-c-' + run);
  const otherPull = await app.inject({ method: 'GET', url: '/api/v1/sync/changes?since=0', headers: { authorization: 'Bearer ' + other.token } });
  assert.deepStrictEqual(otherPull.json().changes, [], 'unbound user must not see couple changes');
  await app.close();
  await pool.end();
});

// 毒丸隔离：单条 op 写入失败只回该条的 error，同批其他 op 仍落地，不能让客户端整批重放
test('a failing op reports its own error and does not abort the batch', { skip: !dsn && 'MYSQL_TEST_DSN 未提供' }, async () => {
  const pool = createPool({ db: parseDsn(dsn) });
  await migrate(pool, path.join(__dirname, '../../server/migrations'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-poison-'));
  const app = buildApp({ pool, config: { storageRoot: tmp, fileSigSecret: 'poison-secret' }, code2Session: async (code) => ({ openid: 'openid-' + code }) });
  try {
    const login = async (c) => (await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { code: c } })).json();
    const a = await login('poison-a-' + run);
    const b = await login('poison-b-' + run);
    const inv = await app.inject({ method: 'POST', url: '/api/v1/couple/invite', headers: { authorization: 'Bearer ' + a.token } });
    assert.strictEqual(inv.statusCode, 200, inv.body);
    const join = await app.inject({ method: 'POST', url: '/api/v1/couple/join', headers: { authorization: 'Bearer ' + b.token }, payload: { code: inv.json().inviteCode } });
    assert.strictEqual(join.statusCode, 200, join.body);
    const auth = { authorization: 'Bearer ' + a.token };
    const badId = 'ph-' + 'x'.repeat(60);
    const goodId = 'ph-poison-good-' + run;
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/sync/push',
      headers: auth,
      payload: { ops: [
        { opId: 'op-poison-bad-' + run, op: 'upsert', entity: 'photo', id: badId, payload: { id: badId, caption: 'x'.repeat(600) } },
        { opId: 'op-poison-good-' + run, op: 'upsert', entity: 'photo', id: goodId, payload: { id: goodId, caption: 'ok' } }
      ] }
    });
    assert.strictEqual(res.statusCode, 200, res.body);
    const results = res.json().results;
    const bad = results.find((r) => r.opId === 'op-poison-bad-' + run);
    const good = results.find((r) => r.opId === 'op-poison-good-' + run);
    assert.ok(bad && bad.error, 'failing op must be reported: ' + JSON.stringify(results));
    assert.ok(good && good.seq, 'later op must still apply: ' + JSON.stringify(results));
    const [rows] = await pool.query('SELECT id FROM photos WHERE id=?', [goodId]);
    assert.strictEqual(rows.length, 1, 'good op must be persisted');
    const [badRows] = await pool.query('SELECT id FROM photos WHERE id=?', [badId]);
    assert.strictEqual(badRows.length, 0, 'failed op must not persist');
  } finally {
    await app.close();
    await pool.end();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});