const test = require('node:test');
const assert = require('node:assert/strict');
const nodeCrypto = require('node:crypto');
const { buildPolicy, buildPolicies, MAX_TTL_SECONDS } = require('../../server/src/oss-policy.js');

const now = new Date('2026-12-11T02:00:00.000Z');
const base = {
  accessKeyId: 'AKIDEXAMPLE',
  secret: 'SECRETEXAMPLE',
  region: 'oss-cn-hangzhou',
  host: 'couple-a.oss-cn-hangzhou.aliyuncs.com',
  key: 'inbox/c-1/op-1/',
  now: now,
  ttlSeconds: 3600,
  maxBytes: 8 * 1024 * 1024
};

test('policy encodes starts-with prefix, size range and a <=7d expiry', () => {
  const p = buildPolicy(base);
  const doc = JSON.parse(Buffer.from(p.policy, 'base64').toString('utf8'));
  assert.equal(doc.expiration, '2026-12-11T03:00:00.000Z');
  assert.deepEqual(doc.conditions[0], ['starts-with', '$key', 'inbox/c-1/op-1/']);
  assert.deepEqual(doc.conditions[1], ['content-length-range', 0, 8 * 1024 * 1024]);
  assert.deepEqual(doc.conditions[2], ['eq', '$x-oss-signature-version', 'OSS4-HMAC-SHA256']);
  assert.deepEqual(doc.conditions[3], ['eq', '$x-oss-credential', 'AKIDEXAMPLE/20261211/cn-hangzhou/oss/aliyun_v4_request']);
  assert.deepEqual(doc.conditions[4], ['eq', '$x-oss-date', '20261211T020000Z']);
  assert.equal(p.fields['x-oss-signature-version'], 'OSS4-HMAC-SHA256');
  assert.equal(p.fields['success_action_status'], '200');
  assert.match(p.fields.key, /^inbox\/c-1\/op-1\/\$\{filename\}$/);
  assert.equal(p.expiresAt - now.getTime(), 3600 * 1000);
});

test('ttl is capped at seven days even if asked for more', () => {
  const p = buildPolicy(Object.assign({}, base, { ttlSeconds: 30 * 24 * 3600 }));
  assert.equal(p.expiresAt - now.getTime(), MAX_TTL_SECONDS * 1000);
});

test('signature equals an independent V4 HMAC chain over the base64 policy', () => {
  const p = buildPolicy(base);
  const hmac = (key, data) => nodeCrypto.createHmac('sha256', key).update(data).digest();
  const date = '20261211';
  const k1 = hmac('aliyun_v4' + base.secret, date);
  const k2 = hmac(k1, 'cn-hangzhou');
  const k3 = hmac(k2, 'oss');
  const k4 = hmac(k3, 'aliyun_v4_request');
  const expected = nodeCrypto.createHmac('sha256', k4).update(p.policy).digest('hex');
  assert.equal(p.signature, expected);
  assert.equal(p.fields['x-oss-signature'], expected);
  assert.equal(p.fields['x-oss-credential'], 'AKIDEXAMPLE/20261211/cn-hangzhou/oss/aliyun_v4_request');
  assert.equal(p.fields['x-oss-date'], '20261211T020000Z');
});

test('signature changes when key prefix, secret or clock changes', () => {
  const a = buildPolicy(base);
  const b = buildPolicy(Object.assign({}, base, { key: 'inbox/c-1/op-2/' }));
  const c = buildPolicy(Object.assign({}, base, { secret: 'OTHER' }));
  const d = buildPolicy(Object.assign({}, base, { now: new Date(now.getTime() + 1000) }));
  const sigs = [a.signature, b.signature, c.signature, d.signature];
  assert.equal(new Set(sigs).size, sigs.length, 'every dimension must be signed');
});

test('buildPolicies issues one non-overlapping prefix per client op id', () => {
  const list = buildPolicies({
    accessKeyId: base.accessKeyId,
    secret: base.secret,
    region: base.region,
    host: base.host,
    coupleId: 'c-1',
    opIds: ['op-a', 'op-b', 'op-c'],
    ttlSeconds: 600,
    maxBytes: 1024,
    now: now
  });
  assert.equal(list.length, 3);
  assert.deepEqual(list.map((p) => p.dir), ['inbox/c-1/op-a/', 'inbox/c-1/op-b/', 'inbox/c-1/op-c/']);
  assert.equal(new Set(list.map((p) => p.signature)).size, 3);
  assert.equal(buildPolicies({ coupleId: 'c-1', opIds: ['op-a'], count: 0, accessKeyId: 'a', secret: 's', region: 'r', now: now }).length, 0);
});

test('non-positive or non-finite ttl/maxBytes fall back to safe defaults', () => {
  const defaults = [3600, 8 * 1024 * 1024];
  for (const bad of [-1, 0, NaN, Infinity, -Infinity, '600', null, undefined]) {
    const p = buildPolicy(Object.assign({}, base, { ttlSeconds: bad, maxBytes: bad }));
    assert.equal(p.expiresAt - now.getTime(), defaults[0] * 1000, 'ttl fallback for ' + String(bad));
    const doc = JSON.parse(Buffer.from(p.policy, 'base64').toString('utf8'));
    assert.deepEqual(doc.conditions[1], ['content-length-range', 0, defaults[1]], 'maxBytes fallback for ' + String(bad));
    assert.ok(p.expiresAt > now.getTime(), 'policy must not already be expired');
  }
});

test('buildPolicies clamps count instead of slicing negative or dropping items', () => {
  const call = (count) => buildPolicies({
    accessKeyId: base.accessKeyId,
    secret: base.secret,
    region: base.region,
    host: base.host,
    coupleId: 'c-1',
    opIds: ['op-a', 'op-b', 'op-c'],
    count,
    ttlSeconds: 600,
    maxBytes: 1024,
    now: now
  });
  assert.equal(call(-1).length, 0, 'negative count must not drop the last item');
  assert.equal(call(-100).length, 0);
  assert.equal(call(0).length, 0);
  assert.equal(call(2).length, 2);
  assert.equal(call(99).length, 3);
  assert.equal(call('abc').length, 3, 'non-numeric count falls back to all opIds');
  assert.equal(call(NaN).length, 3);
  assert.equal(call(undefined).length, 3);
  assert.equal(call(null).length, 3);
  assert.equal(call('2').length, 2);
});
