const test = require('node:test');
const assert = require('node:assert/strict');
const { buildApp } = require('../../server/src/app.js');

function poolWithPhoto(row) {
  return {
    query: async (sql) => {
      if (sql.indexOf('FROM sessions') >= 0) return [[{ user_id: 'u-1', expires_at: Date.now() + 60000, revoked_at: null }]];
      if (sql.indexOf('FROM users') >= 0) return [[{ id: 'u-1', openid: 'oid-1' }]];
      if (sql.indexOf('FROM couples') >= 0) return [[{ id: 'c-1', invite_code: 'CODE1234', member_a: 'u-1', status: 'active' }]];
      if (sql.indexOf('FROM photos') >= 0) return [row ? [row] : []];
      return [[]];
    }
  };
}

const row = {
  id: 'ph-1',
  album_id: 'al-1',
  uploader_id: 'u-1',
  taken_at: 1,
  created_at: 1,
  updated_at: 1,
  media: 'image',
  orig_status: 'done',
  comp_path: 'comp/ph-1.jpg',
  thumb_path: 'thumb/ph-1.jpg'
};

const config = { storageRoot: 'C:\\temp\\ca-urls', fileSigSecret: 'secret' };

test('photo urls endpoint issues fresh signatures for cached clients', async () => {
  const app = buildApp({ pool: poolWithPhoto(row), config });
  const res = await app.inject({ method: 'GET', url: '/api/v1/photos/ph-1/urls', headers: { authorization: 'Bearer tk' } });
  assert.equal(res.statusCode, 200, res.body);
  const body = res.json();
  assert.match(body.remoteUrls.thumb, /^\/files\/thumb\/ph-1\?exp=\d+&sig=[0-9a-f]+$/);
  assert.match(body.remoteUrls.comp, /^\/files\/comp\/ph-1\?exp=/);
  assert.match(body.remoteUrls.orig, /^\/files\/orig\/ph-1\?exp=/);
  assert.equal(body.photo.id, 'ph-1');
  await app.close();
});

test('photo urls endpoint hides other couples and unbound users', async () => {
  const missing = buildApp({ pool: poolWithPhoto(null), config });
  const r1 = await missing.inject({ method: 'GET', url: '/api/v1/photos/ph-x/urls', headers: { authorization: 'Bearer tk' } });
  assert.equal(r1.statusCode, 404);
  await missing.close();

  const unboundPool = poolWithPhoto(row);
  const unbound = buildApp({
    pool: {
      query: async (sql) => {
        if (sql.indexOf('FROM sessions') >= 0) return [[{ user_id: 'u-1', expires_at: Date.now() + 60000, revoked_at: null }]];
        if (sql.indexOf('FROM users') >= 0) return [[{ id: 'u-1', openid: 'oid-1' }]];
        if (sql.indexOf('FROM couples') >= 0) return [[]];
        return [row ? [row] : []];
      }
    },
    config
  });
  const r2 = await unbound.inject({ method: 'GET', url: '/api/v1/photos/ph-1/urls', headers: { authorization: 'Bearer tk' } });
  assert.equal(r2.statusCode, 409);
  await unbound.close();
  assert.ok(unboundPool);
});
