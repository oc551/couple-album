const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const { buildApp } = require('../../server/src/app.js');
const { createFakePool, findCalls } = require('./fake-pool.js');

const AUTH = { authorization: 'Bearer tk' };
const CONFIG = { storageRoot: path.join(os.tmpdir(), 'ca-fake-sync'), fileSigSecret: 'fake-secret' };

function makeApp(opts) {
  const fake = createFakePool(opts);
  const app = buildApp({ pool: fake.pool, config: CONFIG });
  return { app, fake };
}

function push(app, ops) {
  return app.inject({ method: 'POST', url: '/api/v1/sync/push', headers: AUTH, payload: { ops: ops } });
}

function txCallsByConn(calls) {
  const map = new Map();
  calls.filter((c) => c.conn > 0 && c.inTx).forEach((c) => {
    if (!map.has(c.conn)) map.set(c.conn, []);
    map.get(c.conn).push(c);
  });
  return map;
}

function assertLockFirst(calls) {
  const byConn = txCallsByConn(calls);
  assert.ok(byConn.size > 0, 'expected at least one write transaction');
  byConn.forEach((list, connId) => {
    assert.match(list[0].sql, /^SELECT id FROM couples WHERE id=\? FOR UPDATE$/, 'conn ' + connId + ' must lock couple before writing, got: ' + list[0].sql);
  });
}

function photoRow(over) {
  return Object.assign({
    id: 'ph-1', album_id: '', uploader_id: 'u-1', caption: 'c', taken_at: 1, place: '', city: '',
    lat: 0, lng: 0, orig_path: '', comp_path: '', thumb_path: '', orig_status: 'pending', width: 0, height: 0,
    exif: null, tags: [], note: '', favorite: 0, is_deleted: 0, deleted_at: null, revision: 1,
    created_at: 1, updated_at: 1, media: 'image', duration: 0
  }, over || {});
}

const BAD_ENTITY_WRITES = /^(INSERT INTO (photos|albums|comments|anniversaries|wishes|checkins|changes)\b|UPDATE (photos|albums|comments|anniversaries|wishes|checkins)\b|DELETE FROM (photos|albums|comments|anniversaries|wishes|checkins|likes|upload_sessions)\b)/i;

test('cross-couple upserts are skipped for every entity and never write', async () => {
  const { app, fake } = makeApp({
    handler: async (sql) => {
      if (/^SELECT couple_id FROM (photos|albums|comments|anniversaries|wishes|checkins) WHERE id=\? FOR UPDATE$/.test(sql)) {
        return [[{ couple_id: 'c-other' }]];
      }
      return undefined;
    }
  });
  try {
    const res = await push(app, [
      { opId: 'op-ph', op: 'upsert', entity: 'photo', id: 'ph-1', payload: { id: 'ph-1', caption: 'hack' } },
      { opId: 'op-al', op: 'upsert', entity: 'album', id: 'al-1', payload: { id: 'al-1', title: 'hack' } },
      { opId: 'op-cm', op: 'upsert', entity: 'comment', id: 'cm-1', payload: { id: 'cm-1', photoId: 'ph-1', authorId: 'u-x', body: 'hack' } },
      { opId: 'op-an', op: 'upsert', entity: 'anniversary', id: 'an-1', payload: { id: 'an-1', title: 'hack', date: '2026-01-01' } },
      { opId: 'op-wi', op: 'upsert', entity: 'wish', id: 'wi-1', payload: { id: 'wi-1', title: 'hack', createdBy: 'u-x' } },
      { opId: 'op-ck', op: 'upsert', entity: 'checkin', id: 'ck-1', payload: { id: 'ck-1', date: '2026-01-02', note: 'hack' } }
    ]);
    assert.equal(res.statusCode, 200, res.body);
    const results = res.json().results;
    assert.equal(results.length, 6);
    results.forEach((r) => assert.equal(r.skipped, true, 'cross-couple op must be skipped: ' + JSON.stringify(r)));
    assert.equal(findCalls(fake.calls, BAD_ENTITY_WRITES).length, 0, 'no domain or change write may run: ' + JSON.stringify(findCalls(fake.calls, BAD_ENTITY_WRITES)));
    assertLockFirst(fake.calls);
  } finally {
    await app.close();
  }
});

test('purge from another couple is skipped without cascading deletes', async () => {
  const { app, fake } = makeApp({
    handler: async (sql) => {
      if (sql.indexOf('SELECT orig_path, comp_path, thumb_path FROM photos WHERE id=? AND couple_id=? FOR UPDATE') === 0) return [[]];
      return undefined;
    }
  });
  try {
    const res = await push(app, [{ opId: 'op-purge', op: 'purge', entity: 'photo', id: 'ph-1', payload: null }]);
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().results[0].skipped, true);
    assert.equal(findCalls(fake.calls, BAD_ENTITY_WRITES).length, 0, 'purge of foreign photo must not cascade');
    assert.match(findCalls(fake.calls, /SELECT orig_path, comp_path, thumb_path FROM photos WHERE id=\? AND couple_id=\? FOR UPDATE/)[0].sql, /FOR UPDATE$/);
    assertLockFirst(fake.calls);
  } finally {
    await app.close();
  }
});

test('purge of own photo cascades interactions and clears album covers', async () => {
  const { app, fake } = makeApp({
    handler: async (sql) => {
      if (sql.indexOf('SELECT orig_path, comp_path, thumb_path FROM photos WHERE id=? AND couple_id=? FOR UPDATE') === 0) {
        return [[{ orig_path: '', comp_path: '', thumb_path: '' }]];
      }
      return undefined;
    }
  });
  try {
    const res = await push(app, [{ opId: 'op-purge', op: 'purge', entity: 'photo', id: 'ph-1', payload: null }]);
    assert.equal(res.statusCode, 200, res.body);
    const r = res.json().results[0];
    assert.equal(r.skipped, undefined);
    assert.ok(r.seq);
    const sqls = fake.calls.map((c) => c.sql);
    assert.ok(sqls.some((s) => /^DELETE FROM photos WHERE id=\? AND couple_id=\?/.test(s)));
    assert.ok(sqls.some((s) => /^DELETE FROM likes WHERE photo_id=\?/.test(s)));
    assert.ok(sqls.some((s) => /^DELETE FROM comments WHERE photo_id=\? AND couple_id=\?/.test(s)));
    assert.ok(sqls.some((s) => /^DELETE FROM upload_sessions WHERE photo_id=\?/.test(s)));
    assert.ok(sqls.some((s) => /^UPDATE wishes SET done_photo_id=NULL/.test(s)));
    assert.ok(sqls.some((s) => /^UPDATE checkins SET photo_id=NULL/.test(s)));
    const coverClear = findCalls(fake.calls, /^UPDATE albums SET cover_id=NULL WHERE cover_id=\? AND couple_id=\?/);
    assert.equal(coverClear.length, 1, 'purge must clear album cover references');
    assert.deepEqual(coverClear[0].args, ['ph-1', 'c-1']);
    const change = findCalls(fake.calls, /^INSERT INTO changes/);
    assert.equal(change.length, 1);
    assert.equal(change[0].args[3], 'purge');
    assertLockFirst(fake.calls);
  } finally {
    await app.close();
  }
});

test('photo upsert keeps lat/lng, whitelists origStatus and uses authenticated uploader', async () => {
  const { app, fake } = makeApp({
    handler: async (sql, args) => {
      if (sql.indexOf('SELECT couple_id FROM photos WHERE id=? FOR UPDATE') === 0) return [[]];
      if (sql.indexOf('SELECT * FROM photos WHERE id=? AND couple_id=?') === 0) {
        if (args[0] === 'ph-1') return [[photoRow({ id: 'ph-1', orig_status: 'skipped', uploader_id: 'u-1' })]];
        return [[photoRow({ id: 'ph-2', orig_status: 'pending', lat: 12.5, lng: -3.5 })]];
      }
      return undefined;
    }
  });
  try {
    const res = await push(app, [
      { opId: 'op-ph1', op: 'upsert', entity: 'photo', id: 'ph-1', payload: { id: 'ph-1', caption: 'c', lat: 0, lng: 0, origStatus: 'skipped', uploaderId: 'u-spoof' } },
      { opId: 'op-ph2', op: 'upsert', entity: 'photo', id: 'ph-2', payload: { id: 'ph-2', lat: 12.5, lng: -3.5, origStatus: 'weird', uploaderId: 'u-spoof' } }
    ]);
    assert.equal(res.statusCode, 200, res.body);
    const insert = findCalls(fake.calls, /^INSERT INTO photos/);
    assert.equal(insert.length, 2);
    assert.match(insert[0].sql, /lat=VALUES\(lat\)/);
    assert.match(insert[0].sql, /lng=VALUES\(lng\)/);
    assert.match(insert[0].sql, /orig_status=IF\(orig_status='done','done',VALUES\(orig_status\)\)/);
    const a1 = insert[0].args;
    assert.equal(a1[3], 'u-1', 'uploader must come from session user');
    assert.equal(a1[8], 0, 'lat 0 must survive');
    assert.equal(a1[9], 0, 'lng 0 must survive');
    assert.equal(a1[13], 'skipped', 'whitelisted origStatus must be stored');
    const a2 = insert[1].args;
    assert.equal(a2[3], 'u-1');
    assert.equal(a2[8], 12.5);
    assert.equal(a2[9], -3.5);
    assert.equal(a2[13], 'pending', 'unknown origStatus must fall back to pending');
    const change = findCalls(fake.calls, /^INSERT INTO changes/)[0];
    const payload = JSON.parse(change.args[4]);
    assert.equal(payload.id, 'ph-1');
    assert.equal(payload.uploaderId, 'u-1');
    assert.equal(payload.lat, 0);
    assert.equal(payload.lng, 0);
    assertLockFirst(fake.calls);
  } finally {
    await app.close();
  }
});

test('invalid ops are isolated and valid ops still apply', async () => {
  const { app, fake } = makeApp({
    handler: async (sql) => {
      if (sql.indexOf('SELECT couple_id FROM photos WHERE id=? FOR UPDATE') === 0) return [[]];
      if (sql.indexOf('SELECT * FROM photos WHERE id=? AND couple_id=?') === 0) return [[photoRow({ id: 'ph-ok' })]];
      return undefined;
    }
  });
  try {
    const badBody1 = await app.inject({ method: 'POST', url: '/api/v1/sync/push', headers: AUTH, payload: { ops: 'nope' } });
    assert.equal(badBody1.statusCode, 400);
    const badBody2 = await app.inject({ method: 'POST', url: '/api/v1/sync/push', headers: AUTH, payload: { ops: null } });
    assert.equal(badBody2.statusCode, 400);
    const badBody3 = await app.inject({ method: 'POST', url: '/api/v1/sync/push', headers: AUTH, payload: {} });
    assert.equal(badBody3.statusCode, 400);

    const badId = 'ph-' + 'x'.repeat(60);
    const res = await push(app, [
      null,
      { opId: 'op-missing-id', op: 'upsert', entity: 'photo' },
      { opId: 'op-bad-id', op: 'upsert', entity: 'photo', id: badId, payload: { id: badId } },
      { opId: 'op-ok', op: 'upsert', entity: 'photo', id: 'ph-ok', payload: { id: 'ph-ok' } }
    ]);
    assert.equal(res.statusCode, 200, res.body);
    const rs = res.json().results;
    assert.equal(rs.length, 4);
    assert.equal(rs[0].error, 'invalid_op');
    assert.equal(rs[1].error, 'invalid_op');
    assert.equal(rs[2].error, 'invalid_op');
    assert.ok(rs[3].seq);
    const inserts = findCalls(fake.calls, /^INSERT INTO photos/);
    assert.equal(inserts.length, 1);
    assert.equal(inserts[0].args[0], 'ph-ok');
    assert.equal(findCalls(fake.calls, /^INSERT INTO changes/).length, 1);
  } finally {
    await app.close();
  }
});

test('fatal connection errors fail the push request instead of returning per-op error', async () => {
  const { app } = makeApp({
    handler: async (sql) => {
      if (/^INSERT INTO photos/.test(sql)) {
        const e = new Error('connection lost');
        e.fatal = true;
        throw e;
      }
      if (sql.indexOf('SELECT couple_id FROM photos WHERE id=? FOR UPDATE') === 0) return [[]];
      return undefined;
    }
  });
  const { app: app2 } = makeApp({
    handler: async (sql) => {
      if (/^INSERT INTO photos/.test(sql)) {
        const e = new Error('socket reset');
        e.code = 'PROTOCOL_CONNECTION_LOST';
        throw e;
      }
      if (sql.indexOf('SELECT couple_id FROM photos WHERE id=? FOR UPDATE') === 0) return [[]];
      return undefined;
    }
  });
  try {
    const op = { opId: 'op-fatal', op: 'upsert', entity: 'photo', id: 'ph-1', payload: { id: 'ph-1' } };
    const r1 = await push(app, [op]);
    assert.equal(r1.statusCode, 500, 'fatal db error must not be swallowed into 200 results: ' + r1.body);
    const r2 = await push(app2, [op]);
    assert.equal(r2.statusCode, 500, 'PROTOCOL_CONNECTION_LOST must not be swallowed into 200 results: ' + r2.body);
  } finally {
    await app.close();
    await app2.close();
  }
});

test('only pushed_ops duplicate counts as dup', async () => {
  const { app } = makeApp({
    handler: async (sql) => {
      if (/^INSERT INTO pushed_ops/.test(sql)) {
        const e = new Error('dup');
        e.code = 'ER_DUP_ENTRY';
        throw e;
      }
      if (sql.indexOf('SELECT couple_id FROM photos WHERE id=? FOR UPDATE') === 0) return [[]];
      return undefined;
    }
  });
  const { app: app2 } = makeApp({
    handler: async (sql) => {
      if (/^INSERT INTO photos/.test(sql)) {
        const e = new Error('dup');
        e.code = 'ER_DUP_ENTRY';
        throw e;
      }
      if (sql.indexOf('SELECT couple_id FROM photos WHERE id=? FOR UPDATE') === 0) return [[]];
      return undefined;
    }
  });
  try {
    const r1 = await push(app, [{ opId: 'op-dup', op: 'upsert', entity: 'photo', id: 'ph-1', payload: { id: 'ph-1' } }]);
    assert.equal(r1.statusCode, 200, r1.body);
    assert.equal(r1.json().results[0].dup, true, 'pushed_ops primary key clash is a dup');
    const r2 = await push(app2, [{ opId: 'op-other-dup', op: 'upsert', entity: 'photo', id: 'ph-1', payload: { id: 'ph-1' } }]);
    assert.equal(r2.statusCode, 200, r2.body);
    const res2 = r2.json().results[0];
    assert.equal(res2.dup, undefined, 'other ER_DUP_ENTRY must not be reported as dup');
    assert.equal(res2.error, 'ER_DUP_ENTRY');
  } finally {
    await app.close();
    await app2.close();
  }
});

test('checkin same-day conflict updates existing row and broadcasts its id', async () => {
  const { app, fake } = makeApp({
    handler: async (sql) => {
      if (sql.indexOf('SELECT id FROM checkins WHERE couple_id=? AND user_id=? AND date=? FOR UPDATE') === 0) {
        return [[{ id: 'ck-old' }]];
      }
      if (sql.indexOf("SELECT id, user_id, DATE_FORMAT(date,'%Y-%m-%d') AS date, note, photo_id, created_at FROM checkins WHERE id=? AND couple_id=?") === 0) {
        return [[{ id: 'ck-old', user_id: 'u-1', date: '2026-11-01', note: '新', photo_id: null, created_at: 500 }]];
      }
      return undefined;
    }
  });
  try {
    const res = await push(app, [{ opId: 'op-ck', op: 'upsert', entity: 'checkin', id: 'ck-new', payload: { id: 'ck-new', date: '2026-11-01', note: '新', createdBy: 'u-spoof' } }]);
    assert.equal(res.statusCode, 200, res.body);
    assert.ok(res.json().results[0].seq);
    assert.equal(findCalls(fake.calls, /^INSERT INTO checkins/).length, 0, 'must not insert duplicate-day row');
    const upd = findCalls(fake.calls, /^UPDATE checkins SET note=\?, photo_id=\?/);
    assert.equal(upd.length, 1);
    assert.deepEqual(upd[0].args, ['新', null, 'ck-old', 'c-1']);
    const change = findCalls(fake.calls, /^INSERT INTO changes/)[0];
    assert.equal(change.args[2], 'ck-old', 'change entity id must be the existing row id');
    const payload = JSON.parse(change.args[4]);
    assert.equal(payload.id, 'ck-old');
    assert.equal(payload.note, '新');
    assert.equal(payload.date, '2026-11-01');
    assert.equal(payload.createdBy, 'u-1');
    assertLockFirst(fake.calls);
  } finally {
    await app.close();
  }
});

test('social entities use authenticated identity for author/creator/checkin/like', async () => {
  const { app, fake } = makeApp({
    handler: async (sql, args) => {
      if (/^SELECT couple_id FROM (comments|wishes|anniversaries) WHERE id=\? FOR UPDATE$/.test(sql)) return [[]];
      if (sql.indexOf('SELECT id FROM photos WHERE id=? AND couple_id=?') === 0) {
        return args[0] === 'ph-1' && args[1] === 'c-1' ? [[{ id: 'ph-1' }]] : [[]];
      }
      if (sql.indexOf('SELECT * FROM comments WHERE id=? AND couple_id=?') === 0) {
        return [[{ id: 'cm-1', photo_id: 'ph-1', user_id: 'u-1', body: 'hello', is_deleted: 0, created_at: 10 }]];
      }
      if (sql.indexOf('SELECT * FROM wishes WHERE id=? AND couple_id=?') === 0) {
        return [[{ id: 'wi-1', title: 't', note: '', status: 'wish', done_at: null, done_photo_id: null, created_by: 'u-1', is_deleted: 0, created_at: 1, updated_at: 2 }]];
      }
      if (sql.indexOf("SELECT id, title, DATE_FORMAT(date,'%Y-%m-%d') AS date, repeat_yearly, remind, created_at FROM anniversaries WHERE id=? AND couple_id=?") === 0) {
        return [[{ id: 'an-1', title: '纪念', date: '2026-02-14', repeat_yearly: 1, remind: 1, created_at: 9 }]];
      }
      if (sql.indexOf("SELECT id, user_id, DATE_FORMAT(date,'%Y-%m-%d') AS date, note, photo_id, created_at FROM checkins WHERE id=? AND couple_id=?") === 0 && args[0] === 'ck-new') {
        return [[{ id: 'ck-new', user_id: 'u-1', date: '2026-11-01', note: '打卡', photo_id: null, created_at: 77 }]];
      }
      return undefined;
    }
  });
  try {
    const res = await push(app, [
      { opId: 'op-cm', op: 'upsert', entity: 'comment', id: 'cm-1', payload: { id: 'cm-1', photoId: 'ph-1', authorId: 'u-spoof', authorName: '她', body: 'hello', createdAt: 10 } },
      { opId: 'op-wi', op: 'upsert', entity: 'wish', id: 'wi-1', payload: { id: 'wi-1', title: 't', createdBy: 'u-spoof', createdAt: 1, updatedAt: 2 } },
      { opId: 'op-an', op: 'upsert', entity: 'anniversary', id: 'an-1', payload: { id: 'an-1', title: '纪念', date: '2026-02-14', repeatYearly: true, remind: true, createdAt: 9 } },
      { opId: 'op-ck', op: 'upsert', entity: 'checkin', id: 'ck-new', payload: { id: 'ck-new', date: '2026-11-01', note: '打卡', createdBy: 'u-spoof', createdAt: 77 } },
      { opId: 'op-like-up', op: 'upsert', entity: 'like', id: 'ph-1:u-spoof', payload: { photoId: 'ph-1', userId: 'u-spoof' } },
      { opId: 'op-like-del', op: 'delete', entity: 'like', id: 'ph-1:u-spoof', payload: { photoId: 'ph-1', userId: 'u-spoof' } }
    ]);
    assert.equal(res.statusCode, 200, res.body);
    res.json().results.forEach((r) => assert.ok(r.seq || r.skipped, JSON.stringify(r)));

    const commentIns = findCalls(fake.calls, /^INSERT INTO comments/)[0];
    assert.equal(commentIns.args[3], 'u-1', 'comment author must be session user');
    const commentChange = findCalls(fake.calls, /^INSERT INTO changes/).filter((c) => c.args[1] === 'comment')[0];
    const cp = JSON.parse(commentChange.args[4]);
    assert.equal(cp.authorId, 'u-1');
    assert.equal(cp.authorName, '她');
    assert.equal(cp.id, 'cm-1');

    const wishIns = findCalls(fake.calls, /^INSERT INTO wishes/)[0];
    assert.equal(wishIns.args[7], 'u-1', 'wish created_by must be session user');
    const wishChange = findCalls(fake.calls, /^INSERT INTO changes/).filter((c) => c.args[1] === 'wish')[0];
    assert.equal(JSON.parse(wishChange.args[4]).createdBy, 'u-1');

    const anChange = findCalls(fake.calls, /^INSERT INTO changes/).filter((c) => c.args[1] === 'anniversary')[0];
    assert.deepEqual(JSON.parse(anChange.args[4]), { id: 'an-1', title: '纪念', date: '2026-02-14', repeatYearly: true, remind: true, createdAt: 9 });

    const ckIns = findCalls(fake.calls, /^INSERT INTO checkins/)[0];
    assert.equal(ckIns.args[2], 'u-1', 'checkin user_id must be session user');
    const ckChange = findCalls(fake.calls, /^INSERT INTO changes/).filter((c) => c.args[1] === 'checkin')[0];
    const ckp = JSON.parse(ckChange.args[4]);
    assert.equal(ckp.createdBy, 'u-1');
    assert.equal(ckp.id, 'ck-new');

    const likeIns = findCalls(fake.calls, /^INSERT INTO likes/)[0];
    assert.deepEqual(likeIns.args.slice(0, 2), ['ph-1', 'u-1']);
    const likeDel = findCalls(fake.calls, /^DELETE FROM likes/)[0];
    assert.deepEqual(likeDel.args, ['ph-1', 'u-1']);
    const likeChanges = findCalls(fake.calls, /^INSERT INTO changes/).filter((c) => c.args[1] === 'like');
    assert.equal(likeChanges.length, 2);
    assert.equal(likeChanges[0].args[2], 'ph-1:u-1');
    assert.equal(likeChanges[0].args[3], 'upsert');
    assert.deepEqual(JSON.parse(likeChanges[0].args[4]), { photoId: 'ph-1', userId: 'u-1' });
    assert.equal(likeChanges[1].args[2], 'ph-1:u-1');
    assert.equal(likeChanges[1].args[3], 'delete');
    assertLockFirst(fake.calls);
  } finally {
    await app.close();
  }
});

test('sync interactions for foreign or missing photos are skipped without writes', async () => {
  const { app, fake } = makeApp({
    handler: async (sql) => {
      if (/^SELECT couple_id FROM (comments|wishes|anniversaries) WHERE id=\? FOR UPDATE$/.test(sql)) return [[]];
      if (sql.indexOf('SELECT id FROM photos WHERE id=? AND couple_id=?') === 0) return [[]];
      return undefined;
    }
  });
  try {
    const res = await push(app, [
      { opId: 'op-cm-ph', op: 'upsert', entity: 'comment', id: 'cm-x', payload: { id: 'cm-x', photoId: 'ph-other', body: 'x' } },
      { opId: 'op-like-ph', op: 'upsert', entity: 'like', id: 'ph-other:u-1', payload: { photoId: 'ph-other', userId: 'u-1' } }
    ]);
    assert.equal(res.statusCode, 200, res.body);
    res.json().results.forEach((x) => assert.equal(x.skipped, true, 'foreign/missing photo interaction must be skipped: ' + JSON.stringify(x)));
    assert.equal(findCalls(fake.calls, /^INSERT INTO (comments|likes)/).length, 0);
    assert.equal(findCalls(fake.calls, /^DELETE FROM likes/).length, 0);
  } finally {
    await app.close();
  }
});

test('changes since and limit are clamped to finite safe values', async () => {
  const { app, fake } = makeApp();
  try {
    const cases = [
      ['?since=abc&limit=-5', [0, 1]],
      ['?since=12.9&limit=9999', [12, 500]],
      ['', [0, 500]],
      ['?since=-3&limit=abc', [0, 500]],
      ['?since=7&limit=0', [7, 1]]
    ];
    for (const [qs, expected] of cases) {
      const res = await app.inject({ method: 'GET', url: '/api/v1/sync/changes' + qs, headers: AUTH });
      assert.equal(res.statusCode, 200, qs + ' => ' + res.body);
      const calls = findCalls(fake.calls, /^SELECT seq, entity, entity_id, op, payload, created_at FROM changes/);
      const last = calls[calls.length - 1];
      assert.deepEqual(last.args, ['c-1'].concat(expected), qs + ' args: ' + JSON.stringify(last.args));
    }
  } finally {
    await app.close();
  }
});

test('meta op also locks the couple before writing a change', async () => {
  const { app, fake } = makeApp();
  try {
    const res = await push(app, [{ opId: 'op-meta', op: 'upsert', entity: 'meta', id: 'meta', payload: { bgId: 'bg-07', token: 'secret' } }]);
    assert.equal(res.statusCode, 200, res.body);
    assert.ok(res.json().results[0].seq);
    assertLockFirst(fake.calls);
    const change = findCalls(fake.calls, /^INSERT INTO changes/)[0];
    assert.equal(change.args[1], 'meta');
    assert.deepEqual(JSON.parse(change.args[4]), { bgId: 'bg-07' });
  } finally {
    await app.close();
  }
});
