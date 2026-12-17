const test = require('node:test');
const assert = require('node:assert/strict');
const { buildApp } = require('../../server/src/app.js');

// 只满足鉴权三连查；orig 路由在磁盘检查后才会查 photos，所以低水位臂不需要真表
function fakePool(couple) {
  const query = async (sql) => {
    if (sql.indexOf('FROM sessions') >= 0) return [[{ user_id: 'u-1', expires_at: Date.now() + 60000, revoked_at: null }]];
    if (sql.indexOf('FROM users') >= 0) return [[{ id: 'u-1', openid: 'oid-1', nickname: '', avatar_url: '' }]];
    if (sql.indexOf('FROM couples') >= 0) return [couple ? [couple] : []];
    return [[]];
  };
  return {
    query: query,
    getConnection: async () => ({
      query: query,
      beginTransaction: async () => {},
      commit: async () => {},
      rollback: async () => {},
      release: () => {}
    })
  };
}

const couple = { id: 'c-1', invite_code: 'CODE1234', member_a: 'u-1', status: 'active' };
const base = { storageRoot: 'C:\\temp\\ca-disk-up', fileSigSecret: 'sig' };

test('original backfill is rejected with 507 while the disk is low', async () => {
  const app = buildApp({ pool: fakePool(couple), config: base, diskState: () => ({ freeMb: 4096, lowDisk: true }) });
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/photos/ph-1/orig',
    headers: { authorization: 'Bearer tk', 'content-type': 'application/octet-stream', 'x-offset': '0', 'x-total': '100' },
    payload: Buffer.from('chunk')
  });
  assert.equal(res.statusCode, 507);
  assert.equal(res.json().error, 'disk low');
  assert.equal(res.json().diskFreeMb, 4096);
  await app.close();
});

test('with healthy disk the same route falls through to the normal not-found arm', async () => {
  const app = buildApp({ pool: fakePool(couple), config: base, diskState: () => ({ freeMb: 50000, lowDisk: false }) });
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/photos/ph-missing/orig',
    headers: { authorization: 'Bearer tk', 'content-type': 'application/octet-stream', 'x-offset': '0', 'x-total': '100' },
    payload: Buffer.from('chunk')
  });
  assert.equal(res.statusCode, 404);
  await app.close();
});

test('unbound users are turned away before any disk or file work', async () => {
  const app = buildApp({ pool: fakePool(null), config: base, diskState: () => ({ freeMb: 100, lowDisk: true }) });
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/photos/ph-1/orig',
    headers: { authorization: 'Bearer tk', 'content-type': 'application/octet-stream', 'x-offset': '0', 'x-total': '100' },
    payload: Buffer.from('chunk')
  });
  assert.equal(res.statusCode, 409);
  await app.close();
});
