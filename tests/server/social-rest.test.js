const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const { buildApp } = require('../../server/src/app.js');
const { createFakePool, findCalls } = require('./fake-pool.js');

const AUTH = { authorization: 'Bearer tk' };
const CONFIG = { storageRoot: path.join(os.tmpdir(), 'ca-fake-social'), fileSigSecret: 'fake-secret' };

function makeApp(opts) {
  const fake = createFakePool(opts);
  const app = buildApp({ pool: fake.pool, config: CONFIG });
  return { app, fake };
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

function albumRow(over) {
  return Object.assign({
    id: 'al-1', couple_id: 'c-1', title: '夹', cover_id: null, sort: 0.5,
    on_rope: 1, is_deleted: 0, created_at: 100, updated_at: 200
  }, over || {});
}

function wishRow(over) {
  return Object.assign({
    id: 'wi-1', couple_id: 'c-1', title: '愿望', note: '', status: 'wish', done_at: null,
    done_photo_id: null, created_by: 'u-1', is_deleted: 0, created_at: 10, updated_at: 20
  }, over || {});
}

test('social request authenticates once and keeps 401/409 semantics', async () => {
  const { app, fake } = makeApp({
    handler: async (sql, args) => {
      if (sql.indexOf('SELECT * FROM albums WHERE id=? AND couple_id=?') === 0) return [[albumRow({ id: args[0], title: 't' })]];
      return undefined;
    }
  });
  try {
    const ok = await app.inject({ method: 'POST', url: '/api/v1/albums', headers: AUTH, payload: { title: 't' } });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.equal(findCalls(fake.calls, /FROM sessions/).length, 1, 'authenticate must run once per social request');
    const anon = await app.inject({ method: 'POST', url: '/api/v1/albums', payload: { title: 't' } });
    assert.equal(anon.statusCode, 401);
  } finally {
    await app.close();
  }
  const { app: unbound, fake: fake2 } = makeApp({ couple: null });
  try {
    const r = await unbound.inject({ method: 'POST', url: '/api/v1/albums', headers: AUTH, payload: { title: 't' } });
    assert.equal(r.statusCode, 409);
    assert.equal(r.json().error, 'couple required');
    assert.equal(findCalls(fake2.calls, /FROM sessions/).length, 1, 'unbound request must also authenticate once');
    const read = await unbound.inject({ method: 'GET', url: '/api/v1/checkins?month=2026-12', headers: AUTH });
    assert.equal(read.statusCode, 200);
    assert.deepEqual(read.json(), { checkins: [] });
  } finally {
    await unbound.close();
  }
});

test('every social write transaction locks the couple row first', async () => {
  const cases = [
    {
      name: 'like POST', method: 'POST', url: '/api/v1/photos/ph-1/like',
      handler: async (sql) => {
        if (sql.indexOf('SELECT id FROM photos WHERE id=? AND couple_id=?') === 0) return [[{ id: 'ph-1' }]];
        if (sql.indexOf('SELECT photo_id FROM likes WHERE photo_id=? AND user_id=?') === 0) return [[]];
        return undefined;
      }
    },
    {
      name: 'comment POST', method: 'POST', url: '/api/v1/photos/ph-1/comments', payload: { body: 'hi' },
      handler: async (sql) => {
        if (sql.indexOf('SELECT id FROM photos WHERE id=? AND couple_id=?') === 0) return [[{ id: 'ph-1' }]];
        return undefined;
      }
    },
    {
      name: 'comment DELETE', method: 'DELETE', url: '/api/v1/comments/cm-1',
      handler: async (sql) => {
        if (sql.indexOf('SELECT id FROM comments WHERE id=? AND couple_id=?') === 0) return [[{ id: 'cm-1' }]];
        return undefined;
      }
    },
    {
      name: 'album POST', method: 'POST', url: '/api/v1/albums', payload: { title: 't' },
      handler: async (sql, args) => {
        if (sql.indexOf('SELECT * FROM albums WHERE id=? AND couple_id=?') === 0) return [[albumRow({ id: args[0], title: 't' })]];
        return undefined;
      }
    },
    {
      name: 'album PATCH', method: 'PATCH', url: '/api/v1/albums/al-1', payload: { title: '新' },
      handler: async (sql) => {
        if (/^SELECT id FROM albums WHERE id=\? AND couple_id=\?/.test(sql)) return [[{ id: 'al-1' }]];
        if (sql.indexOf('SELECT * FROM albums WHERE id=? AND couple_id=?') === 0) return [[albumRow({ title: '新' })]];
        return undefined;
      }
    },
    {
      name: 'album DELETE', method: 'DELETE', url: '/api/v1/albums/al-1',
      handler: async (sql) => {
        if (/^SELECT id FROM albums WHERE id=\? AND couple_id=\?/.test(sql)) return [[{ id: 'al-1' }]];
        return undefined;
      }
    },
    {
      name: 'anniversary POST', method: 'POST', url: '/api/v1/anniversaries', payload: { title: 'a', date: '2026-01-01' }
    },
    {
      name: 'anniversary PATCH', method: 'PATCH', url: '/api/v1/anniversaries/an-1', payload: { title: 'b' },
      handler: async (sql) => {
        if (/^SELECT id FROM anniversaries WHERE id=\? AND couple_id=\?/.test(sql)) return [[{ id: 'an-1' }]];
        if (sql.indexOf("SELECT id, title, DATE_FORMAT(date,'%Y-%m-%d') AS date, repeat_yearly, remind, created_at FROM anniversaries WHERE id=? AND couple_id=?") === 0) {
          return [[{ id: 'an-1', title: 'b', date: '2026-01-01', repeat_yearly: 1, remind: 0, created_at: 1 }]];
        }
        return undefined;
      }
    },
    {
      name: 'anniversary DELETE', method: 'DELETE', url: '/api/v1/anniversaries/an-1',
      handler: async (sql) => {
        if (/^SELECT id FROM anniversaries WHERE id=\? AND couple_id=\?/.test(sql)) return [[{ id: 'an-1' }]];
        return undefined;
      }
    },
    {
      name: 'wish POST', method: 'POST', url: '/api/v1/wishes', payload: { title: 'w' }
    },
    {
      name: 'wish done', method: 'POST', url: '/api/v1/wishes/wi-1/done', payload: {},
      handler: async (sql) => {
        if (/^SELECT id FROM wishes WHERE id=\? AND couple_id=\?/.test(sql)) return [[{ id: 'wi-1' }]];
        if (sql.indexOf("SELECT id, user_id, DATE_FORMAT(date,'%Y-%m-%d') AS date, note, photo_id, created_at FROM checkins WHERE id=? AND couple_id=?") === 0) return [[]];
        if (sql.indexOf('SELECT * FROM wishes WHERE id=? AND couple_id=?') === 0) return [[wishRow({ status: 'done', done_at: 123, updated_at: 123 })]];
        return undefined;
      }
    },
    {
      name: 'wish DELETE', method: 'DELETE', url: '/api/v1/wishes/wi-1',
      handler: async (sql) => {
        if (/^SELECT id FROM wishes WHERE id=\? AND couple_id=\?/.test(sql)) return [[{ id: 'wi-1' }]];
        return undefined;
      }
    },
    {
      name: 'checkin POST', method: 'POST', url: '/api/v1/checkins', payload: { date: '2026-11-14', note: 'x' },
      handler: async (sql) => {
        if (sql.indexOf('SELECT id FROM checkins WHERE couple_id=? AND user_id=? AND date=?') === 0) return [[]];
        return undefined;
      }
    }
  ];
  for (const c of cases) {
    const { app, fake } = makeApp({ handler: c.handler });
    try {
      const res = await app.inject({ method: c.method, url: c.url, headers: AUTH, payload: c.payload });
      assert.equal(res.statusCode, 200, c.name + ' => ' + res.statusCode + ' ' + res.body);
      assertLockFirst(fake.calls);
    } finally {
      await app.close();
    }
  }
});

test('comment POST validates photo ownership and uses session user id', async () => {
  const { app: missApp, fake: missFake } = makeApp({
    handler: async (sql) => {
      if (sql.indexOf('SELECT id FROM photos WHERE id=? AND couple_id=?') === 0) return [[]];
      return undefined;
    }
  });
  try {
    const miss = await missApp.inject({ method: 'POST', url: '/api/v1/photos/ph-x/comments', headers: AUTH, payload: { body: 'hi' } });
    assert.equal(miss.statusCode, 404, miss.body);
    assert.equal(findCalls(missFake.calls, /^INSERT INTO comments/).length, 0);
    assert.equal(findCalls(missFake.calls, /^INSERT INTO changes/).length, 0);
  } finally {
    await missApp.close();
  }
  const { app, fake } = makeApp({
    handler: async (sql) => {
      if (sql.indexOf('SELECT id FROM photos WHERE id=? AND couple_id=?') === 0) return [[{ id: 'ph-1' }]];
      return undefined;
    }
  });
  try {
    const empty = await app.inject({ method: 'POST', url: '/api/v1/photos/ph-1/comments', headers: AUTH, payload: { body: '   ' } });
    assert.equal(empty.statusCode, 400);
    const ok = await app.inject({ method: 'POST', url: '/api/v1/photos/ph-1/comments', headers: AUTH, payload: { body: 'hi' } });
    assert.equal(ok.statusCode, 200, ok.body);
    const body = ok.json();
    assert.match(body.id, /^cm/);
    assert.equal(body.photoId, 'ph-1');
    assert.equal(body.authorId, 'u-1');
    assert.equal(body.body, 'hi');
    assert.equal(typeof body.createdAt, 'number');
    const ins = findCalls(fake.calls, /^INSERT INTO comments/)[0];
    assert.equal(ins.args[2], 'ph-1');
    assert.equal(ins.args[3], 'u-1');
    const ch = findCalls(fake.calls, /^INSERT INTO changes/)[0];
    assert.deepEqual(JSON.parse(ch.args[4]), body);
    assertLockFirst(fake.calls);
  } finally {
    await app.close();
  }
});

test('anniversary POST validates date/title and PATCH broadcasts the stored row', async () => {
  const { app, fake } = makeApp({
    handler: async (sql) => {
      if (/^SELECT id FROM anniversaries WHERE id=\? AND couple_id=\?/.test(sql)) return [[{ id: 'an-1' }]];
      if (sql.indexOf("SELECT id, title, DATE_FORMAT(date,'%Y-%m-%d') AS date, repeat_yearly, remind, created_at FROM anniversaries WHERE id=? AND couple_id=?") === 0) {
        return [[{ id: 'an-1', title: '新标题', date: '2026-05-20', repeat_yearly: 0, remind: 1, created_at: 10 }]];
      }
      return undefined;
    }
  });
  try {
    for (const bad of ['2026-02-30', '2026-13-01', '2026-1-1', '', undefined, 20260101]) {
      const r = await app.inject({ method: 'POST', url: '/api/v1/anniversaries', headers: AUTH, payload: { title: 'a', date: bad } });
      assert.equal(r.statusCode, 400, 'date ' + String(bad) + ' => ' + r.body);
    }
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/anniversaries', headers: AUTH, payload: { title: 'x'.repeat(129), date: '2026-01-01' } })).statusCode, 400);
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/anniversaries', headers: AUTH, payload: { title: 123, date: '2026-01-01' } })).statusCode, 400);
    assert.equal(findCalls(fake.calls, /^INSERT INTO anniversaries/).length, 0);

    const ok = await app.inject({ method: 'POST', url: '/api/v1/anniversaries', headers: AUTH, payload: { title: '在一起', date: '2024-02-29', repeatYearly: false, remind: true } });
    assert.equal(ok.statusCode, 200, ok.body);
    const body = ok.json();
    assert.match(body.id, /^an/);
    assert.equal(body.title, '在一起');
    assert.equal(body.date, '2024-02-29');
    assert.equal(body.repeatYearly, false);
    assert.equal(body.remind, true);
    assert.equal(typeof body.createdAt, 'number');
    const ch = findCalls(fake.calls, /^INSERT INTO changes/).pop();
    assert.deepEqual(JSON.parse(ch.args[4]), body);
    const ins = findCalls(fake.calls, /^INSERT INTO anniversaries/)[0];
    assert.deepEqual(ins.args, [body.id, 'c-1', '在一起', '2024-02-29', 0, 1, body.createdAt]);

    const patchBad = await app.inject({ method: 'PATCH', url: '/api/v1/anniversaries/an-1', headers: AUTH, payload: { date: '2026-02-31' } });
    assert.equal(patchBad.statusCode, 400);
    const patchLong = await app.inject({ method: 'PATCH', url: '/api/v1/anniversaries/an-1', headers: AUTH, payload: { title: 'x'.repeat(129) } });
    assert.equal(patchLong.statusCode, 400);

    const before = findCalls(fake.calls, /^INSERT INTO changes/).length;
    const patch = await app.inject({ method: 'PATCH', url: '/api/v1/anniversaries/an-1', headers: AUTH, payload: { title: '新标题' } });
    assert.equal(patch.statusCode, 200, patch.body);
    const pbody = patch.json();
    assert.deepEqual(pbody, { id: 'an-1', title: '新标题', date: '2026-05-20', repeatYearly: false, remind: true, createdAt: 10 });
    const changes = findCalls(fake.calls, /^INSERT INTO changes/);
    assert.equal(changes.length, before + 1);
    assert.deepEqual(JSON.parse(changes[changes.length - 1].args[4]), pbody, 'PATCH change must carry the full stored row, not the raw body');
    assertLockFirst(fake.calls);
  } finally {
    await app.close();
  }
  const { app: missApp } = makeApp({
    handler: async (sql, args) => {
      if (/^SELECT id FROM anniversaries WHERE id=\? AND couple_id=\?/.test(sql)) return [[]];
      return undefined;
    }
  });
  try {
    const r = await missApp.inject({ method: 'PATCH', url: '/api/v1/anniversaries/nope', headers: AUTH, payload: { title: 'x' } });
    assert.equal(r.statusCode, 404);
    const d = await missApp.inject({ method: 'DELETE', url: '/api/v1/anniversaries/nope', headers: AUTH });
    assert.equal(d.statusCode, 404);
  } finally {
    await missApp.close();
  }
});

test('wish POST truncates fields and wish done validates photo ownership', async () => {
  const { app, fake } = makeApp({
    handler: async (sql, args) => {
      if (/^SELECT id FROM wishes WHERE id=\? AND couple_id=\?/.test(sql)) return [[{ id: 'wi-1' }]];
      if (sql.indexOf('SELECT id FROM photos WHERE id=? AND couple_id=?') === 0) {
        return args[0] === 'ph-1' ? [[{ id: 'ph-1' }]] : [[]];
      }
      if (sql.indexOf('SELECT * FROM wishes WHERE id=? AND couple_id=?') === 0) {
        return [[wishRow({ status: 'done', done_at: 123, done_photo_id: 'ph-1', updated_at: 123 })]];
      }
      return undefined;
    }
  });
  try {
    const created = await app.inject({ method: 'POST', url: '/api/v1/wishes', headers: AUTH, payload: { title: 'x'.repeat(200), note: 'n'.repeat(600) } });
    assert.equal(created.statusCode, 200, created.body);
    const w = created.json();
    assert.equal(w.title.length, 128);
    assert.equal(w.note.length, 500);
    assert.equal(w.status, 'wish');
    assert.equal(w.donePhotoId, null);
    assert.equal(w.createdBy, 'u-1');
    assert.equal(w.isDeleted, false);
    assert.equal(typeof w.createdAt, 'number');
    assert.equal(w.updatedAt, w.createdAt);
    const ins = findCalls(fake.calls, /^INSERT INTO wishes/)[0];
    assert.equal(ins.args[2], 'x'.repeat(128));
    assert.equal(ins.args[3], 'n'.repeat(500));
    assert.equal(ins.args[4], 'u-1');

    const badPhoto = await app.inject({ method: 'POST', url: '/api/v1/wishes/wi-1/done', headers: AUTH, payload: { photoId: 'ph-other' } });
    assert.equal(badPhoto.statusCode, 400, badPhoto.body);
    assert.equal(findCalls(fake.calls, /^UPDATE wishes/).length, 0);

    const done = await app.inject({ method: 'POST', url: '/api/v1/wishes/wi-1/done', headers: AUTH, payload: { photoId: 'ph-1' } });
    assert.equal(done.statusCode, 200, done.body);
    const d = done.json();
    assert.equal(d.id, 'wi-1');
    assert.equal(d.status, 'done');
    assert.equal(d.doneAt, 123);
    assert.equal(d.donePhotoId, 'ph-1');
    assert.equal(d.createdAt, 10);
    const upd = findCalls(fake.calls, /^UPDATE wishes/)[0];
    assert.equal(upd.args[1], 'ph-1');

    const del = await app.inject({ method: 'DELETE', url: '/api/v1/wishes/wi-1', headers: AUTH });
    assert.equal(del.statusCode, 200);
    assert.deepEqual(del.json(), { deleted: true });
    assertLockFirst(fake.calls);
  } finally {
    await app.close();
  }
  const { app: missApp, fake: missFake } = makeApp({
    handler: async (sql) => {
      if (/^SELECT id FROM wishes WHERE id=\? AND couple_id=\?/.test(sql)) return [[]];
      if (sql.indexOf('SELECT id FROM photos WHERE id=? AND couple_id=?') === 0) return [[]];
      return undefined;
    }
  });
  try {
    assert.equal((await missApp.inject({ method: 'POST', url: '/api/v1/wishes/wi-x/done', headers: AUTH, payload: {} })).statusCode, 404);
    assert.equal((await missApp.inject({ method: 'DELETE', url: '/api/v1/wishes/wi-x', headers: AUTH })).statusCode, 404);
  } finally {
    await missApp.close();
    assert.equal(findFakeWrites(missFake), 0);
  }
});

function findFakeWrites(fake) {
  return fake.calls.filter((c) => /^(INSERT INTO (wishes|changes)|UPDATE wishes|DELETE FROM wishes)/.test(c.sql)).length;
}

test('checkin POST validates date and maps duplicate/unique-conflict to 409', async () => {
  const { app, fake } = makeApp({
    handler: async (sql) => {
      if (sql.indexOf('SELECT id FROM checkins WHERE couple_id=? AND user_id=? AND date=?') === 0) return [[{ id: 'ck-old' }]];
      return undefined;
    }
  });
  try {
    for (const bad of ['2026-02-30', '2026-13-01', '2026/11/14', '', undefined]) {
      const r = await app.inject({ method: 'POST', url: '/api/v1/checkins', headers: AUTH, payload: { date: bad, note: 'x' } });
      assert.equal(r.statusCode, 400, 'date ' + String(bad) + ' => ' + r.body);
    }
    const dup = await app.inject({ method: 'POST', url: '/api/v1/checkins', headers: AUTH, payload: { date: '2026-11-14', note: 'dup' } });
    assert.equal(dup.statusCode, 409, dup.body);
    assert.equal(dup.json().error, 'already checked in');
    assert.equal(findCalls(fake.calls, /^INSERT INTO checkins/).length, 0);
    assertLockFirst(fake.calls);
  } finally {
    await app.close();
  }
  const { app: raceApp } = makeApp({
    handler: async (sql) => {
      if (sql.indexOf('SELECT id FROM checkins WHERE couple_id=? AND user_id=? AND date=?') === 0) return [[]];
      if (/^INSERT INTO checkins/.test(sql)) {
        const e = new Error('dup');
        e.code = 'ER_DUP_ENTRY';
        throw e;
      }
      return undefined;
    }
  });
  try {
    const race = await raceApp.inject({ method: 'POST', url: '/api/v1/checkins', headers: AUTH, payload: { date: '2026-11-14', note: 'x' } });
    assert.equal(race.statusCode, 409, 'unique key race must be 409, not 500: ' + race.body);
  } finally {
    await raceApp.close();
  }
  const { app: okApp, fake: okFake } = makeApp({
    handler: async (sql) => {
      if (sql.indexOf('SELECT id FROM checkins WHERE couple_id=? AND user_id=? AND date=?') === 0) return [[]];
      return undefined;
    }
  });
  try {
    const ok = await okApp.inject({ method: 'POST', url: '/api/v1/checkins', headers: AUTH, payload: { date: '2026-11-14', note: 'x' } });
    assert.equal(ok.statusCode, 200, ok.body);
    const body = ok.json();
    assert.match(body.id, /^ck/);
    assert.equal(body.date, '2026-11-14');
    assert.equal(body.note, 'x');
    assert.equal(body.photoId, null);
    assert.equal(body.createdBy, 'u-1');
    assert.equal(typeof body.createdAt, 'number');
    const ins = findCalls(okFake.calls, /^INSERT INTO checkins/)[0];
    assert.equal(ins.args[2], 'u-1');
    const ch = findCalls(okFake.calls, /^INSERT INTO changes/).pop();
    assert.deepEqual(JSON.parse(ch.args[4]), body);
    assertLockFirst(okFake.calls);
  } finally {
    await okApp.close();
  }
});

test('album REST emits full payload, validates input, 404s and cascades on delete', async () => {
  const { app, fake } = makeApp({
    handler: async (sql, args) => {
      if (/^SELECT id FROM albums WHERE id=\? AND couple_id=\?/.test(sql)) return [[{ id: 'al-1' }]];
      if (sql.indexOf('SELECT * FROM albums WHERE id=? AND couple_id=?') === 0) {
        if (args[0] === 'al-order') return [[albumRow({ id: 'al-order', title: 'a', sort: 0, created_at: 1, updated_at: 2 })]];
        return [[albumRow({ id: args[0], title: 't', created_at: 100, updated_at: 100 })]];
      }
      return undefined;
    }
  });
  try {
    const created = await app.inject({ method: 'POST', url: '/api/v1/albums', headers: AUTH, payload: { title: 't' } });
    assert.equal(created.statusCode, 200, created.body);
    const a = created.json();
    assert.match(a.id, /^al/);
    assert.equal(a.title, 't');
    assert.equal(a.coverId, null);
    assert.equal(a.order, 0.5);
    assert.equal(a.onRope, true);
    assert.equal(a.isDeleted, false);
    assert.equal(typeof a.createdAt, 'number');
    assert.equal(typeof a.updatedAt, 'number');
    const ch = findCalls(fake.calls, /^INSERT INTO changes/).pop();
    assert.deepEqual(JSON.parse(ch.args[4]), a);

    for (const bad of ['abc', '0.5', null, true]) {
      const r = await app.inject({ method: 'PATCH', url: '/api/v1/albums/al-1', headers: AUTH, payload: { order: bad } });
      assert.equal(r.statusCode, 400, 'order ' + JSON.stringify(bad) + ' => ' + r.body);
    }
    assert.equal((await app.inject({ method: 'PATCH', url: '/api/v1/albums/al-1', headers: AUTH, payload: { title: 'x'.repeat(129) } })).statusCode, 400);
    assert.equal((await app.inject({ method: 'PATCH', url: '/api/v1/albums/al-1', headers: AUTH, payload: { title: 7 } })).statusCode, 400);

    const zeroOrder = await app.inject({ method: 'PATCH', url: '/api/v1/albums/al-order', headers: AUTH, payload: { order: 0 } });
    assert.equal(zeroOrder.statusCode, 200, zeroOrder.body);
    assert.equal(zeroOrder.json().order, 0);
    const upd = findCalls(fake.calls, /^UPDATE albums SET title=/).pop();
    assert.equal(upd.args[2], 0, 'order 0 must be persisted, not coalesced away');

    const del = await app.inject({ method: 'DELETE', url: '/api/v1/albums/al-1', headers: AUTH });
    assert.equal(del.statusCode, 200, del.body);
    assert.deepEqual(del.json(), { deleted: true });
    const cascade = findCalls(fake.calls, /^UPDATE photos SET is_deleted=1/);
    assert.equal(cascade.length, 1, 'album delete must soft-delete its photos');
    assert.match(cascade[0].sql, /WHERE album_id=\? AND couple_id=\? AND is_deleted=0$/);
    assert.equal(cascade[0].args[2], 'al-1');
    assert.equal(cascade[0].args[3], 'c-1');
    assertLockFirst(fake.calls);
  } finally {
    await app.close();
  }

  const { app: missApp, fake: missFake } = makeApp({
    handler: async (sql) => {
      if (/^SELECT id FROM (albums|comments) WHERE id=\? AND couple_id=\?/.test(sql)) return [[]];
      if (sql.indexOf('SELECT id FROM photos WHERE id=? AND couple_id=?') === 0) return [[]];
      return undefined;
    }
  });
  try {
    assert.equal((await missApp.inject({ method: 'PATCH', url: '/api/v1/albums/nope', headers: AUTH, payload: { title: 'x' } })).statusCode, 404);
    assert.equal((await missApp.inject({ method: 'DELETE', url: '/api/v1/albums/nope', headers: AUTH })).statusCode, 404);
    assert.equal((await missApp.inject({ method: 'DELETE', url: '/api/v1/comments/nope', headers: AUTH })).statusCode, 404);
    assert.equal((await missApp.inject({ method: 'POST', url: '/api/v1/photos/ph-x/like', headers: AUTH })).statusCode, 404);
    const writes = missFake.calls.filter((c) => /^(INSERT INTO (albums|comments|likes|changes)|UPDATE (albums|photos|comments)|DELETE FROM (albums|photos|comments|likes))/.test(c.sql));
    assert.equal(writes.length, 0, '404 paths must not write: ' + JSON.stringify(writes));
  } finally {
    await missApp.close();
  }
});
