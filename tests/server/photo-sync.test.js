const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');
const { buildApp } = require('../../server/src/app.js');
const { createPool, migrate } = require('../../server/src/db.js');

const dsn = process.env.MYSQL_TEST_DSN;
const run = Date.now().toString(36);

function parseDsn(s) {
  const u = new URL(s);
  return { host: u.hostname, port: Number(u.port || 3306), user: u.username, password: u.password, database: u.pathname.slice(1) };
}

function multipart(meta, comp, boundary) {
  return Buffer.concat([
    Buffer.from('--' + boundary + '\r\nContent-Disposition: form-data; name="meta"\r\n\r\n' + JSON.stringify(meta) + '\r\n'),
    Buffer.from('--' + boundary + '\r\nContent-Disposition: form-data; name="comp"; filename="comp.jpg"\r\nContent-Type: image/jpeg\r\n\r\n'),
    comp,
    Buffer.from('\r\n--' + boundary + '--\r\n')
  ]);
}

test('client photo id upload reaches partner with signed urls and server thumb', { skip: !dsn && 'MYSQL_TEST_DSN 未提供' }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-photo-'));
  const pool = createPool({ db: parseDsn(dsn) });
  await migrate(pool, path.join(__dirname, '../../server/migrations'));
  const app = buildApp({
    pool,
    config: { storageRoot: tmp, fileSigSecret: 'test-secret', moderation: false },
    code2Session: async (code) => ({ openid: 'openid-' + code })
  });
  try {
    const login = async (c) => (await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { code: c } })).json();
    const a = await login('photo-a-' + run);
    const b = await login('photo-b-' + run);
    const inv = await app.inject({ method: 'POST', url: '/api/v1/couple/invite', headers: { authorization: 'Bearer ' + a.token } });
    const code = inv.json().inviteCode;
    const join = await app.inject({ method: 'POST', url: '/api/v1/couple/join', headers: { authorization: 'Bearer ' + b.token }, payload: { code } });
    assert.strictEqual(join.statusCode, 200);

    const photoId = 'ph-' + run + '-a';
    const albumId = 'al-' + run;
    const comp = await sharp({ create: { width: 2000, height: 1500, channels: 3, background: { r: 120, g: 80, b: 160 } } }).jpeg({ quality: 90 }).toBuffer();
    const meta = { id: photoId, albumId: albumId, caption: '海边', takenAt: 1730000000000, width: 2000, height: 1500, media: 'image', tags: ['旅行'] };
    const boundary = '----ca' + run;
    const upload = await app.inject({
      method: 'POST',
      url: '/api/v1/photos',
      headers: { authorization: 'Bearer ' + a.token, 'content-type': 'multipart/form-data; boundary=' + boundary },
      payload: multipart(meta, comp, boundary)
    });
    assert.strictEqual(upload.statusCode, 200, upload.body);
    const up = upload.json();
    assert.strictEqual(up.photo.id, photoId, 'server must keep the client photo id');
    assert.strictEqual(up.photo.hasComp, true);
    assert.strictEqual(up.photo.hasThumb, true);
    assert.ok(up.urls.comp.indexOf('/files/comp/' + photoId) === 0);
    assert.ok(up.urls.thumb.indexOf('/files/thumb/' + photoId) === 0);

    const gifBuf = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64');
    const gifBoundary = '----gif' + run;
    const gifUpload = await app.inject({
      method: 'POST',
      url: '/api/v1/photos',
      headers: { authorization: 'Bearer ' + a.token, 'content-type': 'multipart/form-data; boundary=' + gifBoundary },
      payload: multipart(Object.assign({}, meta, { id: 'ph-' + run + '-g', media: 'gif', ext: 'gif' }), gifBuf, gifBoundary)
    });
    assert.strictEqual(gifUpload.statusCode, 200, gifUpload.body);
    const gif = gifUpload.json();
    assert.strictEqual(gif.photo.compExt, 'gif');
    assert.strictEqual(gif.photo.hasThumb, true);
    const gifComp = await app.inject({ method: 'GET', url: gif.urls.comp });
    assert.strictEqual(gifComp.statusCode, 200);
    assert.strictEqual(gifComp.headers['content-type'], 'image/gif');
    assert.deepStrictEqual(gifComp.rawPayload, gifBuf, 'gif bytes must be served unchanged');
    const gifThumb = await app.inject({ method: 'GET', url: gif.urls.thumb });
    assert.strictEqual(gifThumb.statusCode, 200);
    assert.strictEqual(gifThumb.headers['content-type'], 'image/jpeg');

    const localPayload = Object.assign({}, meta, { path: '/local/only/a.jpg', thumb: '/local/only/a-thumb.jpg' });
    const push = await app.inject({
      method: 'POST',
      url: '/api/v1/sync/push',
      headers: { authorization: 'Bearer ' + a.token },
      payload: { ops: [{ opId: 'op-photo-' + run, op: 'upsert', entity: 'photo', id: photoId, payload: localPayload }] }
    });
    assert.strictEqual(push.statusCode, 200);

    const pull = await app.inject({ method: 'GET', url: '/api/v1/sync/changes?since=0&limit=500', headers: { authorization: 'Bearer ' + b.token } });
    assert.strictEqual(pull.statusCode, 200);
    const changes = pull.json().changes.filter((c) => c.entity === 'photo' && c.id === photoId);
    assert.ok(changes.length >= 1, 'partner must receive the photo change');
    const last = changes[changes.length - 1];
    assert.strictEqual(last.payload.caption, '海边');
    assert.strictEqual(last.payload.albumId, albumId);
    assert.strictEqual(last.payload.path, '', 'local paths must never leak to the partner');
    assert.strictEqual(last.payload.thumb, '');
    assert.ok(!JSON.stringify(last.payload).includes('/local/only/'));
    assert.ok(last.payload.remoteUrls.comp.indexOf('/files/comp/') === 0);
    assert.ok(last.payload.remoteUrls.thumb.indexOf('/files/thumb/') === 0);

    const thumbRes = await app.inject({ method: 'GET', url: last.payload.remoteUrls.thumb });
    assert.strictEqual(thumbRes.statusCode, 200);
    assert.strictEqual(thumbRes.headers['content-type'], 'image/jpeg');
    const thumbBuf = thumbRes.rawPayload;
    assert.ok(thumbBuf.length > 0 && thumbBuf.length <= 512 * 1024);
    const thumbInfo = await sharp(thumbBuf).metadata();
    assert.strictEqual(thumbInfo.width, 960);

    const compRes = await app.inject({ method: 'GET', url: last.payload.remoteUrls.comp });
    assert.strictEqual(compRes.statusCode, 200);
    const want = crypto.createHash('sha256').update(comp).digest('hex');
    const got = crypto.createHash('sha256').update(compRes.rawPayload).digest('hex');
    assert.strictEqual(got, want, 'partner downloads the exact comp bytes');

    const other = await login('photo-c-' + run);
    const otherPull = await app.inject({ method: 'GET', url: '/api/v1/sync/changes?since=0', headers: { authorization: 'Bearer ' + other.token } });
    assert.deepStrictEqual(otherPull.json().changes, [], 'unbound user must not see the photo');
  } finally {
    await app.close();
    await pool.end();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('video upload keeps playable comp and accepts a poster thumb', { skip: !dsn && 'MYSQL_TEST_DSN 未提供' }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-video-'));
  const pool = createPool({ db: parseDsn(dsn) });
  await migrate(pool, path.join(__dirname, '../../server/migrations'));
  const app = buildApp({
    pool,
    config: { storageRoot: tmp, fileSigSecret: 'video-secret', moderation: false },
    code2Session: async (code) => ({ openid: 'openid-' + code })
  });
  try {
    const login = async (c) => (await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { code: c } })).json();
    const a = await login('video-a-' + run);
    const b = await login('video-b-' + run);
    const inv = await app.inject({ method: 'POST', url: '/api/v1/couple/invite', headers: { authorization: 'Bearer ' + a.token } });
    await app.inject({ method: 'POST', url: '/api/v1/couple/join', headers: { authorization: 'Bearer ' + b.token }, payload: { code: inv.json().inviteCode } });
    const auth = { authorization: 'Bearer ' + a.token };
    const photoId = 'ph-' + run + '-v';
    const bytes = Buffer.from('fake-mp4-payload-for-g7');
    const meta = { id: photoId, media: 'video', ext: 'mp4', duration: 7, width: 1280, height: 720 };
    const boundary = '----video' + run;
    const upload = await app.inject({
      method: 'POST',
      url: '/api/v1/photos',
      headers: Object.assign({ 'content-type': 'multipart/form-data; boundary=' + boundary }, auth),
      payload: multipart(meta, bytes, boundary)
    });
    assert.strictEqual(upload.statusCode, 200, upload.body);
    const up = upload.json();
    assert.strictEqual(up.photo.compExt, 'mp4');
    assert.strictEqual(up.photo.hasThumb, false, 'video thumb arrives through the poster endpoint');
    const compRes = await app.inject({ method: 'GET', url: up.urls.comp });
    assert.strictEqual(compRes.statusCode, 200);
    assert.strictEqual(compRes.headers['content-type'], 'video/mp4');
    assert.deepStrictEqual(compRes.rawPayload, bytes);

    const origRes = await app.inject({
      method: 'POST',
      url: '/api/v1/photos/' + photoId + '/orig',
      headers: Object.assign({ 'content-type': 'application/octet-stream', 'x-offset': '0', 'x-total': '4' }, auth),
      payload: Buffer.from('orig')
    });
    assert.strictEqual(origRes.statusCode, 415, 'orig backfill is image-only');

    const badBoundary = '----badext' + run;
    const badUpload = await app.inject({
      method: 'POST',
      url: '/api/v1/photos',
      headers: Object.assign({ 'content-type': 'multipart/form-data; boundary=' + badBoundary }, auth),
      payload: multipart(Object.assign({}, meta, { id: 'ph-' + run + '-x', ext: 'exe' }), bytes, badBoundary)
    });
    assert.strictEqual(badUpload.statusCode, 400, 'video ext must be whitelisted');

    const poster = await sharp({ create: { width: 400, height: 300, channels: 3, background: { r: 10, g: 20, b: 30 } } }).jpeg({ quality: 80 }).toBuffer();
    const thumbBoundary = '----poster' + run;
    const thumbUpload = await app.inject({
      method: 'POST',
      url: '/api/v1/photos/' + photoId + '/thumb',
      headers: Object.assign({ 'content-type': 'multipart/form-data; boundary=' + thumbBoundary }, auth),
      payload: Buffer.concat([
        Buffer.from('--' + thumbBoundary + '\r\nContent-Disposition: form-data; name="thumb"; filename="poster.jpg"\r\nContent-Type: image/jpeg\r\n\r\n'),
        poster,
        Buffer.from('\r\n--' + thumbBoundary + '--\r\n')
      ])
    });
    assert.strictEqual(thumbUpload.statusCode, 200, thumbUpload.body);
    assert.strictEqual(thumbUpload.json().photo.hasThumb, true);
    const thumbRes = await app.inject({ method: 'GET', url: thumbUpload.json().urls.thumb });
    assert.strictEqual(thumbRes.statusCode, 200);
    assert.strictEqual(thumbRes.headers['content-type'], 'image/jpeg');
    assert.ok(thumbRes.rawPayload.length > 0 && thumbRes.rawPayload.length <= 512 * 1024);

    const pull = await app.inject({ method: 'GET', url: '/api/v1/sync/changes?since=0', headers: { authorization: 'Bearer ' + b.token } });
    const changes = pull.json().changes.filter((c) => c.entity === 'photo' && c.id === photoId);
    const last = changes[changes.length - 1];
    assert.strictEqual(last.payload.media, 'video');
    assert.strictEqual(last.payload.compExt, 'mp4');
    assert.ok(last.payload.remoteUrls.comp.indexOf('/files/comp/') === 0);
    assert.ok(last.payload.remoteUrls.thumb.indexOf('/files/thumb/') === 0);
    assert.strictEqual(last.payload.remoteUrls.orig, undefined, 'video has no orig url');
  } finally {
    await app.close();
    await pool.end();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
