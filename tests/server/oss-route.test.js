const test = require('node:test');
const assert = require('node:assert/strict');
const { buildApp } = require('../../server/src/app.js');
const { sha256 } = require('../../server/src/plugins/auth.js');
const { deriveCollectionKey } = require('../../server/src/collection-key.js');

// 用假 pool 只满足鉴权三连查（sessions/users/couples），不触 DB
function fakePool(couple) {
  return {
    query: async (sql) => {
      if (sql.indexOf('FROM sessions') >= 0) return [[{ user_id: 'u-1', expires_at: Date.now() + 60000, revoked_at: null }]];
      if (sql.indexOf('FROM users') >= 0) return [[{ id: 'u-1', openid: 'oid-1', nickname: '', avatar_url: '' }]];
      if (sql.indexOf('FROM couples') >= 0) return [couple ? [couple] : []];
      return [[]];
    }
  };
}

const ossConfig = {
  storageRoot: 'C:\\temp\\ca-oss',
  fileSigSecret: 'sig',
  collectionKey: Buffer.alloc(32, 5).toString('base64'),
  oss: {
    accessKeyId: 'AKID',
    secret: 'SECRET',
    region: 'oss-cn-hangzhou',
    bucket: 'couple-inbox',
    endpoint: 'oss-cn-hangzhou.aliyuncs.com',
    policyTtlSeconds: 600,
    maxObjectBytes: 1024 * 1024
  }
};

test('oss policy route refuses unbound users and bad payloads', async () => {
  const app = buildApp({ pool: fakePool(null), config: ossConfig });
  const res = await app.inject({ method: 'POST', url: '/api/v1/oss/policy', headers: { authorization: 'Bearer tk' }, payload: { opIds: ['op-1'] } });
  assert.equal(res.statusCode, 409);
  await app.close();
});

test('oss policy route issues one signed policy per client op id and ships the collection key', async () => {
  const app = buildApp({ pool: fakePool({ id: 'c-9', invite_code: 'CODE1234', member_a: 'u-1', status: 'active' }), config: ossConfig });
  const ok = await app.inject({
    method: 'POST',
    url: '/api/v1/oss/policy',
    headers: { authorization: 'Bearer tk' },
    payload: { opIds: ['op-aaa', 'op-bbb'] }
  });
  assert.equal(ok.statusCode, 200, ok.body);
  const body = ok.json();
  // 下发的是按 couple 派生的密钥，不再是全局 base 密钥
  assert.equal(body.collectionKey, deriveCollectionKey(ossConfig.collectionKey, 'c-9'));
  assert.notEqual(body.collectionKey, ossConfig.collectionKey, 'base key must never be shipped to clients');
  assert.equal(body.policies.length, 2);
  assert.match(body.policies[0].dir, /^inbox\/c-9\/op-aaa\/$/);
  const doc = JSON.parse(Buffer.from(body.policies[0].policy, 'base64').toString('utf8'));
  assert.deepEqual(doc.conditions[0], ['starts-with', '$key', 'inbox/c-9/op-aaa/']);
  assert.equal(body.policies[0].host, 'couple-inbox.oss-cn-hangzhou.aliyuncs.com');
  assert.equal(body.policies[0].fields['success_action_status'], '200');
  assert.ok(body.policies[0].expiresAt > Date.now());

  const bad = await app.inject({ method: 'POST', url: '/api/v1/oss/policy', headers: { authorization: 'Bearer tk' }, payload: { opIds: [] } });
  assert.equal(bad.statusCode, 400);
  await app.close();
});

test('oss policy route stays closed when OSS or the collection key is not configured', async () => {
  const pool = fakePool({ id: 'c-9', invite_code: 'CODE1234', member_a: 'u-1', status: 'active' });
  const noOss = buildApp({ pool, config: { storageRoot: 'C:\\temp', fileSigSecret: 'sig', collectionKey: 'k' } });
  const r1 = await noOss.inject({ method: 'POST', url: '/api/v1/oss/policy', headers: { authorization: 'Bearer tk' }, payload: { opIds: ['op-1'] } });
  assert.equal(r1.statusCode, 503);
  await noOss.close();

  const noKey = buildApp({ pool, config: Object.assign({}, ossConfig, { collectionKey: '' }) });
  const r2 = await noKey.inject({ method: 'POST', url: '/api/v1/oss/policy', headers: { authorization: 'Bearer tk' }, payload: { opIds: ['op-1'] } });
  assert.equal(r2.statusCode, 503);
  await noKey.close();
});

test('oss policy route enforces opIds limits, count validation and per-couple active quota', async () => {
  const app = buildApp({ pool: fakePool({ id: 'c-9', invite_code: 'CODE1234', member_a: 'u-1', status: 'active' }), config: ossConfig });
  const auth = { authorization: 'Bearer tk' };

  const tooMany = await app.inject({
    method: 'POST',
    url: '/api/v1/oss/policy',
    headers: auth,
    payload: { opIds: new Array(51).fill(null).map((_, i) => 'op-many-' + i) }
  });
  assert.equal(tooMany.statusCode, 400, tooMany.body);
  assert.equal(tooMany.json().error, 'too many opIds');

  const badCount = await app.inject({
    method: 'POST',
    url: '/api/v1/oss/policy',
    headers: auth,
    payload: { opIds: ['op-aaaa'], count: 0 }
  });
  assert.equal(badCount.statusCode, 400, badCount.body);
  assert.equal(badCount.json().error, 'bad count');

  for (let batch = 0; batch < 4; batch++) {
    const opIds = new Array(50).fill(null).map((_, i) => 'op-q-' + batch + '-' + i);
    const res = await app.inject({ method: 'POST', url: '/api/v1/oss/policy', headers: auth, payload: { opIds: opIds } });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().policies.length, 50);
  }
  const overQuota = await app.inject({ method: 'POST', url: '/api/v1/oss/policy', headers: auth, payload: { opIds: ['op-over'] } });
  assert.equal(overQuota.statusCode, 429, overQuota.body);
  assert.equal(overQuota.json().error, 'too many policies');
  await app.close();
});

test('oss policy route applies a per-route rate limit', async () => {
  const app = buildApp({ pool: fakePool({ id: 'c-9', invite_code: 'CODE1234', member_a: 'u-1', status: 'active' }), config: ossConfig });
  const auth = { authorization: 'Bearer tk' };
  let limited = 0;
  for (let i = 0; i < 31; i++) {
    const res = await app.inject({ method: 'POST', url: '/api/v1/oss/policy', headers: auth, payload: { opIds: ['op-rl-' + i] } });
    if (i < 30) assert.equal(res.statusCode, 200, 'request ' + i + ' -> ' + res.body);
    else {
      assert.equal(res.statusCode, 429, res.body);
      limited += 1;
    }
  }
  assert.equal(limited, 1);
  await app.close();
});

test('unknown tokens are rejected before any policy work', async () => {
  const app = buildApp({ pool: { query: async () => [[]] }, config: ossConfig });
  const res = await app.inject({ method: 'POST', url: '/api/v1/oss/policy', headers: { authorization: 'Bearer nope' }, payload: { opIds: ['op-1'] } });
  assert.equal(res.statusCode, 401);
  await app.close();
  assert.equal(sha256('tk').length, 64);
});
