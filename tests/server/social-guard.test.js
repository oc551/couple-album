const test = require('node:test');
const assert = require('node:assert/strict');
const { buildApp } = require('../../server/src/app.js');

// 未绑定用户：鉴权通过，但 users/couples 查不到 active 关系
function unboundPool() {
  return {
    query: async (sql) => {
      if (sql.indexOf('FROM sessions') >= 0) return [[{ user_id: 'u-1', expires_at: Date.now() + 60000, revoked_at: null }]];
      if (sql.indexOf('FROM users') >= 0) return [[{ id: 'u-1', openid: 'oid-1' }]];
      if (sql.indexOf('FROM couples') >= 0) return [[]];
      return [[]];
    },
    getConnection: async () => {
      throw new Error('guard must run before any connection is taken');
    }
  };
}

const config = { storageRoot: 'C:\\temp\\ca-social-guard', fileSigSecret: 'sig' };

test('social endpoints answer 409 for unbound users instead of throwing on req.couple', async () => {
  const app = buildApp({ pool: unboundPool(), config });
  const headers = { authorization: 'Bearer tk' };
  const cases = [
    ['DELETE', '/api/v1/photos/ph-1/like'],
    ['POST', '/api/v1/photos/ph-1/comments', { body: 'hi' }],
    ['DELETE', '/api/v1/comments/cm-1'],
    ['POST', '/api/v1/albums', { title: 'x' }],
    ['PATCH', '/api/v1/albums/al-1', { title: 'y' }],
    ['DELETE', '/api/v1/albums/al-1'],
    ['POST', '/api/v1/anniversaries', { title: 'a', date: '2026-01-01' }],
    ['POST', '/api/v1/wishes', { title: 'w' }],
    ['POST', '/api/v1/checkins', { date: '2026-12-11' }]
  ];
  for (const [method, url, payload] of cases) {
    const res = await app.inject({ method, url, headers, payload });
    assert.equal(res.statusCode, 409, method + ' ' + url + ' => ' + res.statusCode + ' ' + res.body);
    assert.equal(res.json().error, 'couple required');
  }
  await app.close();
});

test('checkins read stays open for unbound users (returns an empty list)', async () => {
  const app = buildApp({ pool: unboundPool(), config });
  const res = await app.inject({ method: 'GET', url: '/api/v1/checkins?month=2026-12', headers: { authorization: 'Bearer tk' } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { checkins: [] });
  await app.close();
});
