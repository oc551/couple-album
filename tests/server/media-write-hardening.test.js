const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');
const { buildApp } = require('../../server/src/app.js');
const { applySession } = require('../../server/src/oss-ingest.js');

let jpegPromise = null;
function tinyJpeg() {
  if (!jpegPromise) {
    jpegPromise = sharp({ create: { width: 16, height: 16, channels: 3, background: { r: 100, g: 120, b: 140 } } }).jpeg().toBuffer();
  }
  return jpegPromise;
}

function splitTop(text, sep) {
  const out = [];
  let depth = 0;
  let quote = null;
  let cur = '';
  for (const ch of String(text)) {
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === sep && depth === 0) {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim() !== '') out.push(cur);
  return out;
}

function photoRow(overrides) {
  return Object.assign({
    id: 'ph-1',
    couple_id: 'c-1',
    album_id: 'al-1',
    uploader_id: 'u-1',
    caption: '',
    taken_at: 1700000000000,
    place: '',
    city: '',
    lat: null,
    lng: null,
    orig_path: '',
    comp_path: 'comp/ph-1.jpg',
    thumb_path: 'thumb/ph-1.jpg',
    orig_status: 'pending',
    width: 1200,
    height: 800,
    exif: null,
    tags: '[]',
    note: '',
    favorite: 0,
    is_deleted: 0,
    deleted_at: null,
    revision: 1,
    created_at: 1700000000000,
    updated_at: 1700000000000,
    media: 'image',
    duration: 0
  }, overrides || {});
}

function fakePool(seed) {
  const s = seed || {};
  const db = {
    sessionRows: s.sessionRows || [{ user_id: 'u-1', expires_at: Date.now() + 60000, revoked_at: null }],
    users: s.users || [{ id: 'u-1', openid: 'oid-1', nickname: '', avatar_url: '' }],
    couples: s.couples || [{ id: 'c-1', invite_code: 'CODE1234', member_a: 'u-1', member_b: null, together_since: null, status: 'active' }],
    photos: new Map((s.photos || []).map((r) => [r.id, photoRow(r)])),
    uploadSessions: new Map((s.uploadSessions || []).map((r) => [r.id, Object.assign({}, r)])),
    changes: (s.changes || []).map((c) => Object.assign({}, c)),
    pushedOps: new Set(s.pushedOps || []),
    nextSeq: s.nextSeq || 1,
    log: [],
    beforeQuery: null,
    afterQuery: null
  };

  function snapshot() {
    return {
      photos: new Map(Array.from(db.photos, ([k, v]) => [k, Object.assign({}, v)])),
      uploadSessions: new Map(Array.from(db.uploadSessions, ([k, v]) => [k, Object.assign({}, v)])),
      changes: db.changes.map((c) => Object.assign({}, c)),
      pushedOps: new Set(Array.from(db.pushedOps)),
      nextSeq: db.nextSeq
    };
  }

  function restore(snap) {
    db.photos = snap.photos;
    db.uploadSessions = snap.uploadSessions;
    db.changes = snap.changes;
    db.pushedOps = snap.pushedOps;
    db.nextSeq = snap.nextSeq;
  }

  function insertColumns(sql) {
    const m = /^INSERT INTO ([a-z_]+) \(([^)]+)\) VALUES /.exec(sql);
    if (!m) throw new Error('fake unsupported insert: ' + sql);
    return splitTop(m[2], ',').map((x) => x.trim());
  }

  function insertRow(map, sql, params) {
    const cols = insertColumns(sql);
    const row = {};
    cols.forEach((col, i) => {
      row[col] = params[i];
    });
    map.set(row.id, row);
    return { affectedRows: 1 };
  }

  function insertPhoto(sql, params) {
    const cols = insertColumns(sql);
    const row = {};
    cols.forEach((col, i) => {
      row[col] = params[i];
    });
    const existing = db.photos.get(row.id);
    if (existing) {
      const sameCouple = existing.couple_id === row.couple_id;
      if (sameCouple) {
        const idx = sql.indexOf('ON DUPLICATE KEY UPDATE ');
        const assigns = splitTop(sql.slice(idx + 'ON DUPLICATE KEY UPDATE '.length), ',');
        assigns.forEach((part) => {
          const eq = part.indexOf('=');
          const lhs = part.slice(0, eq).trim();
          if (lhs === 'revision') existing.revision = (Number(existing.revision) || 1) + 1;
          else if (lhs === 'thumb_path') {
            if (row.thumb_path) existing.thumb_path = row.thumb_path;
          } else if (Object.prototype.hasOwnProperty.call(row, lhs)) {
            existing[lhs] = row[lhs];
          }
        });
      }
      return { affectedRows: sameCouple ? 1 : 0 };
    }
    if (row.orig_path === undefined) row.orig_path = '';
    if (row.thumb_path === undefined) row.thumb_path = '';
    if (row.orig_status === undefined) row.orig_status = 'pending';
    if (row.tags === undefined) row.tags = '[]';
    if (row.favorite === undefined) row.favorite = 0;
    if (row.is_deleted === undefined) row.is_deleted = 0;
    if (row.revision === undefined) row.revision = 1;
    if (row.media === undefined) row.media = 'image';
    if (row.duration === undefined) row.duration = 0;
    db.photos.set(row.id, row);
    return { affectedRows: 1 };
  }

  function updatePhoto(sql, params) {
    const m = /^UPDATE photos SET ([\s\S]+) WHERE id=\? AND couple_id=\?$/.exec(sql);
    if (!m) throw new Error('fake unsupported photo update: ' + sql);
    const whereCouple = params[params.length - 1];
    const whereId = params[params.length - 2];
    const setParams = params.slice(0, -2);
    const row = db.photos.get(whereId);
    if (!row || row.couple_id !== whereCouple) return { affectedRows: 0 };
    let pi = 0;
    splitTop(m[1], ',').forEach((part) => {
      const eq = part.indexOf('=');
      const lhs = part.slice(0, eq).trim();
      const rhs = part.slice(eq + 1).trim();
      if (rhs === 'revision+1') row.revision = (Number(row.revision) || 1) + 1;
      else if (rhs === 'NULL') row[lhs] = null;
      else if (rhs === '1' || rhs === '0') row[lhs] = Number(rhs);
      else if (/^'[^']*'$/.test(rhs)) row[lhs] = rhs.slice(1, -1);
      else if (rhs === '?') {
        row[lhs] = setParams[pi];
        pi += 1;
      } else throw new Error('fake unsupported update rhs: ' + rhs);
    });
    return { affectedRows: 1 };
  }

  function execute(sql, params) {
    if (/^SELECT 1$/.test(sql)) return [[{ 1: 1 }]];
    if (/^SELECT user_id, expires_at, revoked_at FROM sessions/.test(sql)) return [db.sessionRows];
    if (/^SELECT id, openid, nickname, avatar_url FROM users/.test(sql)) return [db.users];
    if (/^SELECT id, invite_code, member_a, member_b, together_since, status FROM couples WHERE status='active'/.test(sql)) {
      return [db.couples.filter((c) => c.status === 'active' && (c.member_a === params[0] || c.member_b === params[0]))];
    }
    if (/^SELECT id FROM couples WHERE id=\? FOR UPDATE$/.test(sql)) {
      return [db.couples.filter((c) => c.id === params[0]).map((c) => ({ id: c.id }))];
    }
    if (/^INSERT INTO photos /.test(sql)) return [insertPhoto(sql, params)];
    if (/^SELECT \* FROM photos WHERE couple_id=\? AND is_deleted=0/.test(sql)) {
      return [Array.from(db.photos.values()).filter((r) => r.couple_id === params[0] && !r.is_deleted)];
    }
    if (/^SELECT \* FROM photos WHERE id=\? AND couple_id=\? FOR UPDATE$/.test(sql)) {
      const row = db.photos.get(params[0]);
      return [row && row.couple_id === params[1] ? [Object.assign({}, row)] : []];
    }
    if (/^SELECT \* FROM photos WHERE id=\? AND couple_id=\?$/.test(sql)) {
      const row = db.photos.get(params[0]);
      return [row && row.couple_id === params[1] ? [Object.assign({}, row)] : []];
    }
    if (/^SELECT id FROM photos WHERE id=\? AND couple_id=\? FOR UPDATE$/.test(sql)) {
      const row = db.photos.get(params[0]);
      return [row && row.couple_id === params[1] ? [{ id: row.id }] : []];
    }
    if (/^SELECT id FROM photos WHERE id=\? AND couple_id=\?$/.test(sql)) {
      const row = db.photos.get(params[0]);
      return [row && row.couple_id === params[1] ? [{ id: row.id }] : []];
    }
    if (/^SELECT couple_id FROM photos WHERE id=\? FOR UPDATE$/.test(sql)) {
      const row = db.photos.get(params[0]);
      return [row ? [{ couple_id: row.couple_id }] : []];
    }
    if (/^UPDATE photos SET /.test(sql)) return [updatePhoto(sql, params)];
    if (/^SELECT seq FROM changes WHERE couple_id=\? AND entity='photo' AND entity_id=\? AND op='purge'/.test(sql)) {
      return [db.changes.filter((c) => c.couple_id === params[0] && c.entity === 'photo' && c.entity_id === params[1] && c.op === 'purge')];
    }
    if (/^INSERT INTO changes /.test(sql)) {
      const seq = db.nextSeq++;
      db.changes.push({
        seq: seq,
        couple_id: params[0],
        entity: params[1],
        entity_id: params[2],
        op: params[3],
        payload: params[4],
        created_at: params[5]
      });
      return [{ insertId: seq, affectedRows: 1 }];
    }
    if (/^SELECT client_op_id FROM pushed_ops WHERE client_op_id=\?$/.test(sql)) {
      return [db.pushedOps.has(params[0]) ? [{ client_op_id: params[0] }] : []];
    }
    if (/^INSERT INTO pushed_ops /.test(sql)) {
      db.pushedOps.add(params[0]);
      return [{ affectedRows: 1 }];
    }
    if (/^SELECT offset, total, status FROM upload_sessions WHERE id=\? AND photo_id=\? FOR UPDATE$/.test(sql)) {
      const row = db.uploadSessions.get(params[0]);
      return [row && row.photo_id === params[1] ? [Object.assign({}, row)] : []];
    }
    if (/^INSERT INTO upload_sessions /.test(sql)) return [insertRow(db.uploadSessions, sql, params)];
    if (/^UPDATE upload_sessions SET offset=\?, total=\?, status=\?, updated_at=\? WHERE id=\? AND photo_id=\? AND offset=\?$/.test(sql)) {
      const row = db.uploadSessions.get(params[4]);
      if (!row || row.photo_id !== params[5] || Number(row.offset) !== Number(params[6])) return [{ affectedRows: 0 }];
      row.offset = params[0];
      row.total = params[1];
      row.status = params[2];
      row.updated_at = params[3];
      return [{ affectedRows: 1 }];
    }
    throw new Error('fake unsupported sql: ' + sql);
  }

  async function run(sqlRaw, paramsRaw, ctx) {
    const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();
    const params = Array.isArray(paramsRaw) ? paramsRaw : [];
    db.log.push({ sql: sql, inTx: !!(ctx && ctx.tx) });
    if (db.beforeQuery) await db.beforeQuery(sql, params, ctx);
    const result = execute(sql, params);
    if (db.afterQuery) await db.afterQuery(sql, params, ctx);
    return result;
  }

  function createConn() {
    const conn = {
      tx: null,
      query: (sql, params) => run(sql, params, conn),
      beginTransaction: async () => {
        conn.tx = snapshot();
      },
      commit: async () => {
        conn.tx = null;
      },
      rollback: async () => {
        if (conn.tx) restore(conn.tx);
        conn.tx = null;
      },
      release: () => {}
    };
    return conn;
  }

  const pool = {
    db: db,
    query: (sql, params) => run(sql, params, null),
    getConnection: async () => createConn()
  };
  return pool;
}

async function makeEnv(seed) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-write-'));
  const pool = fakePool(seed);
  const app = buildApp({
    pool,
    config: { storageRoot: root, fileSigSecret: 'sig', moderation: false },
    diskState: () => ({ freeMb: 50000, lowDisk: false })
  });
  return {
    root: root,
    pool: pool,
    db: pool.db,
    app: app,
    close: async () => {
      await app.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  };
}

function multipart(boundary, meta, files) {
  const chunks = [];
  chunks.push(Buffer.from('--' + boundary + '\r\nContent-Disposition: form-data; name="meta"\r\n\r\n' + JSON.stringify(meta) + '\r\n'));
  files.forEach((f) => {
    chunks.push(Buffer.from(
      '--' + boundary + '\r\nContent-Disposition: form-data; name="' + f.name + '"; filename="' + f.filename + '"\r\nContent-Type: ' + (f.contentType || 'application/octet-stream') + '\r\n\r\n'
    ));
    chunks.push(Buffer.from(f.data));
    chunks.push(Buffer.from('\r\n'));
  });
  chunks.push(Buffer.from('--' + boundary + '--\r\n'));
  return Buffer.concat(chunks);
}

async function uploadPhoto(app, photoId, meta, comp) {
  const boundary = '----ca' + photoId + Date.now();
  return app.inject({
    method: 'POST',
    url: '/api/v1/photos',
    headers: { authorization: 'Bearer tk', 'content-type': 'multipart/form-data; boundary=' + boundary },
    payload: multipart(boundary, Object.assign({ id: photoId, media: 'image' }, meta || {}), [
      { name: 'comp', filename: 'comp.jpg', contentType: 'image/jpeg', data: comp || (await tinyJpeg()) }
    ])
  });
}

function hasLock(db) {
  return db.log.some((q) => q.inTx && q.sql === 'SELECT id FROM couples WHERE id=? FOR UPDATE');
}

test('encoded traversal ids are rejected on every photo route and file route', async () => {
  const env = await makeEnv({ photos: [photoRow({ id: 'ph-victim' })] });
  try {
    const evil = encodeURIComponent('ph-1/../../evil');
    const urls = await env.app.inject({ method: 'GET', url: '/api/v1/photos/' + evil + '/urls', headers: { authorization: 'Bearer tk' } });
    assert.equal(urls.statusCode, 400);
    assert.equal(urls.json().error, 'bad photo id');

    const orig = await env.app.inject({
      method: 'POST',
      url: '/api/v1/photos/' + evil + '/orig',
      headers: { authorization: 'Bearer tk', 'content-type': 'application/octet-stream', 'x-offset': '0', 'x-total': '10' },
      payload: Buffer.from('abc')
    });
    assert.equal(orig.statusCode, 400);
    assert.equal(orig.json().error, 'bad photo id');

    const dotdot = encodeURIComponent('../evil');
    const thumb = await env.app.inject({ method: 'POST', url: '/api/v1/photos/' + dotdot + '/thumb', headers: { authorization: 'Bearer tk' } });
    assert.equal(thumb.statusCode, 400);
    assert.equal(thumb.json().error, 'bad photo id');

    const patch = await env.app.inject({ method: 'PATCH', url: '/api/v1/photos/' + evil, headers: { authorization: 'Bearer tk' }, payload: { caption: 'x' } });
    assert.equal(patch.statusCode, 400);
    const del = await env.app.inject({ method: 'DELETE', url: '/api/v1/photos/' + evil, headers: { authorization: 'Bearer tk' } });
    assert.equal(del.statusCode, 400);
    const restore = await env.app.inject({ method: 'POST', url: '/api/v1/photos/' + evil + '/restore', headers: { authorization: 'Bearer tk' } });
    assert.equal(restore.statusCode, 400);

    const file = await env.app.inject({ method: 'GET', url: '/files/thumb/' + evil + '?exp=' + (Date.now() + 60000) + '&sig=' + 'a'.repeat(64) });
    assert.equal(file.statusCode, 400);
    assert.equal(file.json().error, 'bad photo id');

    assert.equal(env.db.log.filter((q) => q.inTx).length, 0, 'traversal must not open write transactions');
    assert.equal(fs.existsSync(path.join(env.root, 'evil.jpg')), false);
  } finally {
    await env.close();
  }
});

test('POST /photos refuses other-couple id conflicts and purge tombstones before writing files', async () => {
  const env = await makeEnv({
    photos: [photoRow({ id: 'ph-shared', couple_id: 'c-2', comp_path: 'comp/ph-shared.jpg' })],
    changes: [{ seq: 1, couple_id: 'c-1', entity: 'photo', entity_id: 'ph-purged', op: 'purge', payload: null, created_at: 1 }],
    nextSeq: 2
  });
  try {
    const compDir = path.join(env.root, 'photos', 'comp');
    const thumbDir = path.join(env.root, 'photos', 'thumb');
    fs.mkdirSync(compDir, { recursive: true });
    fs.mkdirSync(thumbDir, { recursive: true });
    const existing = path.join(compDir, 'ph-shared.jpg');
    fs.writeFileSync(existing, Buffer.from('OTHER-COUPLE'));

    const conflict = await uploadPhoto(env.app, 'ph-shared', { caption: 'hijack' });
    assert.equal(conflict.statusCode, 409, conflict.body);
    assert.equal(conflict.json().error, 'photo id conflict');
    assert.equal(fs.readFileSync(existing, 'utf8'), 'OTHER-COUPLE', 'existing comp file must not be replaced');
    assert.equal(fs.existsSync(path.join(thumbDir, 'ph-shared.jpg')), false);
    assert.equal(env.db.photos.get('ph-shared').couple_id, 'c-2');
    assert.equal(env.db.photos.get('ph-shared').caption, '');
    assert.equal(env.db.changes.length, 1, 'conflict must not append a change');

    const purged = await uploadPhoto(env.app, 'ph-purged', { caption: 'ghost' });
    assert.equal(purged.statusCode, 410, purged.body);
    assert.equal(purged.json().error, 'photo purged');
    assert.equal(fs.existsSync(path.join(compDir, 'ph-purged.jpg')), false);
    assert.equal(fs.existsSync(path.join(thumbDir, 'ph-purged.jpg')), false);
    assert.equal(env.db.photos.has('ph-purged'), false);
    assert.equal(env.db.changes.length, 1);

    const skipped = await uploadPhoto(env.app, 'ph-skip-ok', { origStatus: 'skipped', caption: '无原图' });
    assert.equal(skipped.statusCode, 200, skipped.body);
    assert.equal(env.db.photos.get('ph-skip-ok').orig_status, 'skipped');
    assert.equal(env.db.photos.get('ph-skip-ok').couple_id, 'c-1');
    const lastChange = env.db.changes[env.db.changes.length - 1];
    assert.equal(lastChange.op, 'upsert');
    assert.equal(JSON.parse(lastChange.payload).origStatus, 'skipped');
    assert.ok(hasLock(env.db), 'POST /photos must lock the couple row in its transaction');
    assert.deepEqual(fs.readdirSync(compDir).filter((f) => f.indexOf('.tmp-') >= 0 || f.indexOf('.bak-') >= 0), []);
  } finally {
    await env.close();
  }
});

test('POST /photos validates media/ext/tags/numeric fields without 500s or partial writes', async () => {
  const env = await makeEnv();
  try {
    const protoMedia = await uploadPhoto(env.app, 'ph-proto', { media: 'constructor' });
    assert.equal(protoMedia.statusCode, 415, protoMedia.body);
    assert.equal(protoMedia.json().error, 'unsupported media');

    const protoMedia2 = await uploadPhoto(env.app, 'ph-proto2', { media: '__proto__' });
    assert.equal(protoMedia2.statusCode, 415, protoMedia2.body);

    const badCases = [
      [{ media: 'gif', ext: 'jpg' }, 400, 'bad ext'],
      [{ tags: 'not-array' }, 400, 'bad tags'],
      [{ tags: new Array(101).fill('x') }, 400, 'bad tags'],
      [{ caption: 'x'.repeat(501) }, 400, 'bad caption'],
      [{ lat: 91 }, 400, 'bad lat'],
      [{ lng: -181 }, 400, 'bad lng'],
      [{ width: 1.5 }, 400, 'bad width'],
      [{ takenAt: -1 }, 400, 'bad takenAt'],
      [{ origStatus: 'bogus' }, 400, 'bad origStatus'],
      [{ media: 'video', ext: 'exe' }, 400, 'bad ext']
    ];
    for (let i = 0; i < badCases.length; i++) {
      const c = badCases[i];
      const res = await uploadPhoto(env.app, 'ph-bad-' + i, c[0]);
      assert.equal(res.statusCode, c[1], 'case ' + i + ' -> ' + res.body);
      assert.equal(res.json().error, c[2]);
    }

    const badId = await uploadPhoto(env.app, '../evil', {});
    assert.equal(badId.statusCode, 400);
    assert.equal(badId.json().error, 'bad photo id');

    assert.equal(env.db.photos.size, 0, 'invalid uploads must not insert rows');
    assert.equal(env.db.changes.length, 0);
    const compDir = path.join(env.root, 'photos', 'comp');
    assert.equal(fs.existsSync(compDir) ? fs.readdirSync(compDir).length : 0, 0, 'invalid uploads must not write comp files');
  } finally {
    await env.close();
  }
});

test('PATCH validates field types and ranges before touching the DB', async () => {
  const env = await makeEnv({ photos: [photoRow({ id: 'ph-patch', caption: 'before' })] });
  try {
    const badTags = await env.app.inject({
      method: 'PATCH',
      url: '/api/v1/photos/ph-patch',
      headers: { authorization: 'Bearer tk' },
      payload: { tags: 'nope' }
    });
    assert.equal(badTags.statusCode, 400, badTags.body);
    assert.equal(badTags.json().error, 'bad tags');

    const badLat = await env.app.inject({
      method: 'PATCH',
      url: '/api/v1/photos/ph-patch',
      headers: { authorization: 'Bearer tk' },
      payload: { lat: 95 }
    });
    assert.equal(badLat.statusCode, 400, badLat.body);
    assert.equal(badLat.json().error, 'bad lat');
    assert.equal(env.db.photos.get('ph-patch').caption, 'before');

    const ok = await env.app.inject({
      method: 'PATCH',
      url: '/api/v1/photos/ph-patch',
      headers: { authorization: 'Bearer tk' },
      payload: { caption: 'after', lat: 0, lng: 0, tags: ['a'] }
    });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.equal(env.db.photos.get('ph-patch').caption, 'after');
    assert.equal(env.db.photos.get('ph-patch').lat, 0, 'zero coordinate must survive, not be treated as missing');
    assert.equal(env.db.photos.get('ph-patch').lng, 0);
    const change = env.db.changes[env.db.changes.length - 1];
    const payload = JSON.parse(change.payload);
    assert.equal(payload.caption, 'after');
    assert.equal(payload.lat, 0);
    assert.deepEqual(payload.tags, ['a']);
    assert.ok(hasLock(env.db));
  } finally {
    await env.close();
  }
});

test('/orig accepts chunks larger than 1MB, resumes offsets, and writes a full change payload', async () => {
  const env = await makeEnv({ photos: [photoRow({ id: 'ph-orig-1', comp_path: 'comp/ph-orig-1.jpg', thumb_path: 'thumb/ph-orig-1.jpg', tags: '["海边"]' })] });
  try {
    const total = 2 * 1024 * 1024 + 123;
    const first = Buffer.alloc(1200 * 1024, 0x41);
    const second = Buffer.alloc(total - first.length, 0x42);
    const headers = { authorization: 'Bearer tk', 'content-type': 'application/octet-stream' };

    const r1 = await env.app.inject({
      method: 'POST',
      url: '/api/v1/photos/ph-orig-1/orig',
      headers: Object.assign({}, headers, { 'x-offset': '0', 'x-total': String(total) }),
      payload: first
    });
    assert.equal(r1.statusCode, 200, r1.body);
    assert.deepEqual(r1.json(), { offset: first.length, done: false });
    assert.equal(env.db.uploadSessions.get('ph-orig-1').status, 'open');
    assert.equal(env.db.changes.length, 0, 'partial upload must not emit a change yet');

    const r2 = await env.app.inject({
      method: 'POST',
      url: '/api/v1/photos/ph-orig-1/orig',
      headers: Object.assign({}, headers, { 'x-offset': String(first.length), 'x-total': String(total) }),
      payload: second
    });
    assert.equal(r2.statusCode, 200, r2.body);
    assert.deepEqual(r2.json(), { offset: total, done: true });

    const file = path.join(env.root, 'photos', 'orig', 'ph-orig-1.orig');
    assert.deepEqual(fs.readFileSync(file), Buffer.concat([first, second]));
    assert.equal(env.db.uploadSessions.get('ph-orig-1').status, 'done');
    const row = env.db.photos.get('ph-orig-1');
    assert.equal(row.orig_status, 'done');
    assert.equal(row.orig_path, 'orig/ph-orig-1.orig');
    assert.equal(row.revision, 2);
    assert.equal(env.db.changes.length, 1);

    const payload = JSON.parse(env.db.changes[0].payload);
    assert.equal(payload.id, 'ph-orig-1');
    assert.equal(payload.albumId, 'al-1');
    assert.equal(payload.path, '');
    assert.equal(payload.thumb, '');
    assert.equal(payload.compExt, 'jpg');
    assert.equal(payload.origStatus, 'done');
    assert.equal(payload.origPath, '');
    assert.equal(payload.hasComp, true);
    assert.equal(payload.hasThumb, true);
    assert.equal(payload.uploaderId, 'u-1');
    assert.equal(payload.width, 1200);
    assert.equal(payload.height, 800);
    assert.deepEqual(payload.tags, ['海边']);
    assert.equal(payload.isDeleted, false);
    assert.ok(hasLock(env.db), '/orig completion must lock the couple row in its transaction');
  } finally {
    await env.close();
  }
});

test('/orig rejects bad offset/total boundaries, duplicate chunks, and protects a completed file', async () => {
  const env = await makeEnv({ photos: [photoRow({ id: 'ph-orig-2' })] });
  try {
    const headers = { authorization: 'Bearer tk', 'content-type': 'application/octet-stream' };
    const send = (offset, total, body) => env.app.inject({
      method: 'POST',
      url: '/api/v1/photos/ph-orig-2/orig',
      headers: Object.assign({}, headers, offset === null ? {} : { 'x-offset': String(offset) }, total === null ? {} : { 'x-total': String(total) }),
      payload: body
    });

    const cases = [
      [null, null, Buffer.from('a'), 400, 'bad total'],
      [null, '0', Buffer.from('a'), 400, 'bad total'],
      [null, 'abc', Buffer.from('a'), 400, 'bad total'],
      [null, String(50 * 1024 * 1024 + 1), Buffer.from('a'), 400, 'bad total'],
      ['-1', '10', Buffer.from('a'), 400, 'bad offset'],
      ['1.5', '10', Buffer.from('a'), 400, 'bad offset'],
      [5, 10, Buffer.from('123456'), 413, 'orig too large'],
      [11, 10, Buffer.from('a'), 400, 'bad offset'],
      [0, 10, Buffer.alloc(0), 400, 'empty chunk']
    ];
    for (let i = 0; i < cases.length; i++) {
      const c = cases[i];
      const res = await send(c[0], c[1], c[2]);
      assert.equal(res.statusCode, c[3], 'case ' + i + ' -> ' + res.body);
      assert.equal(res.json().error, c[4]);
    }
    assert.equal(fs.existsSync(path.join(env.root, 'photos', 'orig', 'ph-orig-2.orig')), false);
    assert.equal(env.db.uploadSessions.size, 0);

    const first = await send(0, 15, Buffer.from('abcde'));
    assert.deepEqual(first.json(), { offset: 5, done: false });

    // offset=0 是明确的重传重启语义：覆盖文件并保持同一进度，不追加
    const restart = await send(0, 15, Buffer.from('abcde'));
    assert.deepEqual(restart.json(), { offset: 5, done: false });
    const dest = path.join(env.root, 'photos', 'orig', 'ph-orig-2.orig');
    assert.equal(fs.readFileSync(dest, 'utf8'), 'abcde');

    const wrongOffset = await send(3, 15, Buffer.from('x'));
    assert.equal(wrongOffset.statusCode, 409, wrongOffset.body);
    assert.equal(wrongOffset.json().error, 'offset mismatch');
    assert.equal(wrongOffset.json().offset, 5);
    assert.equal(fs.readFileSync(dest, 'utf8'), 'abcde');

    const wrongTotal = await send(5, 12, Buffer.from('f'));
    assert.equal(wrongTotal.statusCode, 409, wrongTotal.body);
    assert.equal(wrongTotal.json().error, 'total mismatch');

    // 磁盘比 DB 记录更长（上次写盘后事务未落库）：以 DB offset 为准截断后追加
    fs.appendFileSync(dest, Buffer.from('ZZZ'));
    const resumed = await send(5, 15, Buffer.from('fghij'));
    assert.deepEqual(resumed.json(), { offset: 10, done: false });
    assert.equal(fs.readFileSync(dest, 'utf8'), 'abcdefghij');

    // 重复发送同一分片（DB 已前进）不得重复追加
    const dup = await send(5, 15, Buffer.from('XXXXX'));
    assert.equal(dup.statusCode, 409, dup.body);
    assert.equal(dup.json().error, 'offset mismatch');
    assert.equal(dup.json().offset, 10);
    assert.equal(fs.readFileSync(dest, 'utf8'), 'abcdefghij');

    const done = await send(10, 15, Buffer.from('klmno'));
    assert.deepEqual(done.json(), { offset: 15, done: true });
    assert.equal(fs.readFileSync(dest, 'utf8'), 'abcdefghijklmno');
    assert.equal(env.db.changes.length, 1);

    // 已完成文件不可被迟到/重放分片覆盖
    const replay = await send(10, 15, Buffer.from('ZZZZZ'));
    assert.equal(replay.statusCode, 200, replay.body);
    assert.deepEqual(replay.json(), { offset: 15, done: true });
    assert.equal(fs.readFileSync(dest, 'utf8'), 'abcdefghijklmno');
    assert.equal(env.db.changes.length, 1);
  } finally {
    await env.close();
  }
});

test('/orig rejects missing and non-image photos without writing files or changes', async () => {
  const env = await makeEnv({ photos: [photoRow({ id: 'ph-video', media: 'video', comp_path: 'comp/ph-video.mp4', orig_status: 'skipped' })] });
  try {
    const missing = await env.app.inject({
      method: 'POST',
      url: '/api/v1/photos/ph-missing/orig',
      headers: { authorization: 'Bearer tk', 'content-type': 'application/octet-stream', 'x-offset': '0', 'x-total': '3' },
      payload: Buffer.from('abc')
    });
    assert.equal(missing.statusCode, 404);
    assert.equal(fs.existsSync(path.join(env.root, 'photos', 'orig', 'ph-missing.orig')), false);

    const video = await env.app.inject({
      method: 'POST',
      url: '/api/v1/photos/ph-video/orig',
      headers: { authorization: 'Bearer tk', 'content-type': 'application/octet-stream', 'x-offset': '0', 'x-total': '3' },
      payload: Buffer.from('abc')
    });
    assert.equal(video.statusCode, 415, video.body);
    assert.equal(video.json().error, 'orig only for image');
    assert.equal(fs.existsSync(path.join(env.root, 'photos', 'orig', 'ph-video.orig')), false);
    assert.equal(env.db.changes.length, 0);
  } finally {
    await env.close();
  }
});

test('/thumb and /orig do not emit purge-ghost changes and roll back files when the row vanishes', async () => {
  const env = await makeEnv({ photos: [photoRow({ id: 'ph-thumb-ghost', thumb_path: 'thumb/ph-thumb-ghost.jpg' })] });
  try {
    const oldThumb = path.join(env.root, 'photos', 'thumb', 'ph-thumb-ghost.jpg');
    fs.mkdirSync(path.dirname(oldThumb), { recursive: true });
    fs.writeFileSync(oldThumb, Buffer.from('OLD-THUMB'));

    env.db.beforeQuery = async (sql) => {
      if (sql.indexOf('UPDATE photos SET thumb_path=?') === 0) {
        env.db.photos.delete('ph-thumb-ghost');
      }
    };
    const boundary = '----ghostthumb';
    const thumb = await env.app.inject({
      method: 'POST',
      url: '/api/v1/photos/ph-thumb-ghost/thumb',
      headers: { authorization: 'Bearer tk', 'content-type': 'multipart/form-data; boundary=' + boundary },
      payload: multipart(boundary, {}, [{ name: 'thumb', filename: 'thumb.jpg', contentType: 'image/jpeg', data: await tinyJpeg() }])
    });
    assert.equal(thumb.statusCode, 404, thumb.body);
    assert.equal(fs.readFileSync(oldThumb, 'utf8'), 'OLD-THUMB', 'staged thumb must be rolled back');
    assert.equal(env.db.changes.length, 0);
    env.db.beforeQuery = null;

    const env2 = await makeEnv({ photos: [photoRow({ id: 'ph-orig-ghost' })] });
    try {
      env2.db.afterQuery = async (sql) => {
        if (sql.indexOf("UPDATE photos SET orig_status='done'") === 0) {
          env2.db.photos.delete('ph-orig-ghost');
        }
      };
      const orig = await env2.app.inject({
        method: 'POST',
        url: '/api/v1/photos/ph-orig-ghost/orig',
        headers: { authorization: 'Bearer tk', 'content-type': 'application/octet-stream', 'x-offset': '0', 'x-total': '3' },
        payload: Buffer.from('abc')
      });
      assert.equal(orig.statusCode, 409, orig.body);
      assert.equal(orig.json().error, 'photo purged');
      assert.equal(env2.db.changes.length, 0, 'vanished row must not leave a change payload');
      assert.equal(env2.db.uploadSessions.size, 0, 'upload session rolls back with the transaction');
      assert.equal(fs.existsSync(path.join(env2.root, 'photos', 'orig', 'ph-orig-ghost.orig')), false, 'purged ghost must not leave an orphan orig file');
    } finally {
      await env2.close();
    }
  } finally {
    await env.close();
  }
});

test('every photo write transaction locks the couple row', async () => {
  const env = await makeEnv({ photos: [photoRow({ id: 'ph-lock', comp_path: 'comp/ph-lock.jpg', thumb_path: 'thumb/ph-lock.jpg' })] });
  try {
    const patch = await env.app.inject({
      method: 'PATCH',
      url: '/api/v1/photos/ph-lock',
      headers: { authorization: 'Bearer tk' },
      payload: { caption: 'p' }
    });
    assert.equal(patch.statusCode, 200, patch.body);
    assert.ok(hasLock(env.db), 'PATCH must lock');

    env.db.log = [];
    const del = await env.app.inject({ method: 'DELETE', url: '/api/v1/photos/ph-lock', headers: { authorization: 'Bearer tk' } });
    assert.equal(del.statusCode, 200, del.body);
    assert.ok(hasLock(env.db), 'DELETE must lock');

    env.db.log = [];
    const restore = await env.app.inject({ method: 'POST', url: '/api/v1/photos/ph-lock/restore', headers: { authorization: 'Bearer tk' } });
    assert.equal(restore.statusCode, 200, restore.body);
    assert.ok(hasLock(env.db), 'restore must lock');

    env.db.log = [];
    const boundary = '----lockthumb';
    const thumb = await env.app.inject({
      method: 'POST',
      url: '/api/v1/photos/ph-lock/thumb',
      headers: { authorization: 'Bearer tk', 'content-type': 'multipart/form-data; boundary=' + boundary },
      payload: multipart(boundary, {}, [{ name: 'thumb', filename: 'thumb.jpg', contentType: 'image/jpeg', data: await tinyJpeg() }])
    });
    assert.equal(thumb.statusCode, 200, thumb.body);
    assert.ok(hasLock(env.db), '/thumb must lock');
  } finally {
    await env.close();
  }
});

test('applySession rejects bad ids, meta fields, and other-couple ownership without writes', async () => {
  const pool = fakePool({
    couples: [
      { id: 'c-1', invite_code: 'CODE1234', member_a: 'u-1', member_b: null, status: 'active' },
      { id: 'c-2', invite_code: 'CODE5678', member_a: 'u-2', member_b: null, status: 'active' }
    ],
    photos: [photoRow({ id: 'ph-stolen', couple_id: 'c-2', caption: 'keep' })]
  });
  const session = { coupleId: 'c-1', opId: 'op-bad', hashes: {}, nonces: {} };

  await assert.rejects(() => applySession(pool, Object.assign({}, session, { coupleId: '../x' }), { id: 'ph-x' }, {}), /bad couple id/);
  await assert.rejects(() => applySession(pool, Object.assign({}, session, { opId: '' }), { id: 'ph-x' }, {}), /bad op id/);
  await assert.rejects(() => applySession(pool, session, { id: 'ph-' + 'a'.repeat(38) }, {}), /bad meta id/);
  await assert.rejects(() => applySession(pool, session, { id: 'ph-x', caption: 'x'.repeat(501) }, {}), /bad meta caption/);
  await assert.rejects(() => applySession(pool, session, { id: 'ph-x', media: 'constructor' }, {}), /bad meta media/);
  await assert.rejects(() => applySession(pool, session, { id: 'ph-x', lat: 91 }, {}), /bad meta lat/);
  await assert.rejects(() => applySession(pool, session, { id: 'ph-x', width: 100001 }, {}), /bad meta width/);
  await assert.rejects(() => applySession(pool, session, { id: 'ph-x', tags: new Array(101).fill('x') }, {}), /bad meta tags/);
  await assert.rejects(() => applySession(pool, session, { id: 'ph-x', exif: [] }, {}), /bad meta exif/);

  const stolen = await applySession(pool, { coupleId: 'c-1', opId: 'op-stolen', hashes: { comp: 'a'.repeat(64) }, nonces: {} }, {
    id: 'ph-stolen',
    caption: 'hijack',
    media: 'image'
  }, { comp: 'comp/ph-stolen.jpg' });
  assert.deepEqual(stolen, { skipped: true, reason: 'other-couple' });
  const row = pool.db.photos.get('ph-stolen');
  assert.equal(row.couple_id, 'c-2');
  assert.equal(row.caption, 'keep');
  assert.equal(pool.db.changes.length, 0);
  assert.equal(pool.db.pushedOps.size, 0);
  assert.ok(pool.db.log.some((q) => q.inTx && q.sql === 'SELECT id FROM couples WHERE id=? FOR UPDATE'), 'applySession must lock the couple row');
});

test('applySession applies once, skips replays/purges, and supports checkOnly probes', async () => {
  const pool = fakePool();
  const meta = {
    id: 'ph-ing-ok',
    caption: '来自 PC',
    media: 'image',
    tags: ['x'],
    favorite: true,
    takenAt: 1700000000000,
    lat: 30.5,
    lng: 120.25
  };
  const session = {
    coupleId: 'c-1',
    opId: 'op-ing-ok',
    hashes: { comp: 'b'.repeat(64) },
    nonces: { comp: Uint8Array.from(new Array(24).fill(1)) }
  };
  const written = { comp: 'comp/ph-ing-ok.jpg', thumb: 'thumb/ph-ing-ok.jpg' };
  const first = await applySession(pool, session, meta, written);
  assert.equal(first.skipped, false);
  assert.ok(first.seq > 0);
  const row = pool.db.photos.get('ph-ing-ok');
  assert.equal(row.couple_id, 'c-1');
  assert.equal(row.orig_status, 'pending');
  assert.equal(row.comp_path, written.comp);
  assert.equal(row.thumb_path, written.thumb);
  assert.equal(row.favorite, 1);
  assert.equal(row.plain_sha256, 'b'.repeat(64));
  assert.equal(Buffer.from(row.cipher_nonce).length, 24);
  assert.equal(pool.db.changes.length, 1);
  const change = pool.db.changes[0];
  const payload = JSON.parse(change.payload);
  assert.equal(payload.id, 'ph-ing-ok');
  assert.equal(payload.caption, '来自 PC');
  assert.equal(payload.origStatus, 'pending');
  assert.equal(payload.compExt, 'jpg');
  assert.equal(payload.hasComp, true);
  assert.equal(payload.hasThumb, true);
  assert.equal(payload.favorite, true);
  assert.equal(payload.lat, 30.5);
  assert.equal(payload.lng, 120.25);
  assert.deepEqual(payload.tags, ['x']);
  assert.equal(pool.db.pushedOps.has('op-ing-ok'), true);

  const replay = await applySession(pool, session, meta, written);
  assert.deepEqual(replay, { skipped: true, reason: 'already-applied' });
  assert.equal(pool.db.changes.length, 1);

  const withOrig = await applySession(pool, { coupleId: 'c-1', opId: 'op-ing-orig', hashes: {}, nonces: {} }, {
    id: 'ph-ing-orig',
    media: 'image'
  }, { comp: 'comp/ph-ing-orig.jpg', orig: 'orig/ph-ing-orig.orig' });
  assert.equal(withOrig.skipped, false);
  assert.equal(pool.db.photos.get('ph-ing-orig').orig_status, 'done');

  pool.db.changes.push({ seq: pool.db.nextSeq++, couple_id: 'c-1', entity: 'photo', entity_id: 'ph-ing-purged', op: 'purge', payload: null, created_at: 1 });
  const purged = await applySession(pool, { coupleId: 'c-1', opId: 'op-ing-purged' }, { id: 'ph-ing-purged' }, {});
  assert.deepEqual(purged, { skipped: true, reason: 'purged' });
  assert.equal(pool.db.photos.has('ph-ing-purged'), false);
  assert.equal(pool.db.pushedOps.has('op-ing-purged'), true);

  assert.deepEqual(await applySession(pool, { coupleId: 'c-1', opId: 'op-ing-ok', checkOnly: true }, { id: 'ph-ing-ok' }, {}), { skipped: true, reason: 'already-applied' });
  assert.deepEqual(await applySession(pool, { coupleId: 'c-1', opId: 'op-check-purged', checkOnly: true }, { id: 'ph-ing-purged' }, {}), { skipped: true, reason: 'purged' });
  assert.equal(pool.db.pushedOps.has('op-check-purged'), false, 'checkOnly probe must not record applied ops');
  assert.deepEqual(await applySession(pool, { coupleId: 'c-1', opId: 'op-check-pending', checkOnly: true }, { id: 'ph-check-pending' }, {}), { skipped: false, pending: true });
  assert.equal(pool.db.photos.has('ph-check-pending'), false);
  assert.equal(pool.db.pushedOps.has('op-check-pending'), false);
});
