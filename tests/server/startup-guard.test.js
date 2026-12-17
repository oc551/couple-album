const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { checkConfig, assertConfig, collectionKeyOk } = require('../../server/src/startup-guard.js');

const good = {
  storageRoot: 'C:\\data',
  wxAppId: 'wx1',
  wxSecret: 'secret',
  fileSigSecret: 'strong-secret',
  db: { password: 'db-pass' },
  moderation: true
};

test('a fully configured server reports no errors or warnings', () => {
  const r = checkConfig(good, {});
  assert.deepEqual(r, { errors: [], warnings: [] });
});

test('dev defaults and missing secrets are hard errors', () => {
  const r = checkConfig(Object.assign({}, good, { fileSigSecret: 'dev-secret', wxSecret: '' }), {});
  assert.ok(r.errors.some((x) => x.includes('FILE_SIG_SECRET')));
  assert.ok(r.errors.some((x) => x.includes('WX_SECRET')));
  assert.ok(r.errors.some((x) => x.includes('WX_APPID')) === false, 'wxAppId itself is present');
  assert.ok(checkConfig({}, {}).errors.length >= 3);
});

test('partial OSS config, missing or malformed collection key are rejected', () => {
  const partial = checkConfig(Object.assign({}, good, { oss: { accessKeyId: 'ak' } }), {});
  assert.ok(partial.errors.some((x) => x.includes('OSS config is partial')));

  const oss = { accessKeyId: 'ak', secret: 'sk', bucket: 'ok-bucket', region: 'oss-cn-hangzhou', policyTtlSeconds: 600 };
  const noKey = checkConfig(Object.assign({}, good, { oss: oss }), {});
  assert.ok(noKey.errors.some((x) => x.includes('COLLECTION_KEY missing')));

  const badKey = checkConfig(Object.assign({}, good, { oss: oss, collectionKey: Buffer.alloc(16).toString('base64') }), {});
  assert.ok(badKey.errors.some((x) => x.includes('32 bytes')));

  const okKey = checkConfig(Object.assign({}, good, { oss: oss, collectionKey: crypto.randomBytes(32).toString('base64') }), {});
  assert.deepEqual(okKey.errors, []);
  assert.ok(okKey.warnings.some((w) => w.includes('OSS_PULL_ACCESS_KEY_ID')), 'single-AK fallback must warn');

  const partialPull = checkConfig(Object.assign({}, good, { oss: Object.assign({ pullAccessKeyId: 'pk' }, oss), collectionKey: crypto.randomBytes(32).toString('base64') }), {});
  assert.ok(partialPull.errors.some((x) => x.includes('OSpull') || x.includes('pull credentials')), 'half pull credentials must fail');

  const split = checkConfig(Object.assign({}, good, {
    oss: Object.assign({ pullAccessKeyId: 'pk', pullSecret: 'ps' }, oss),
    collectionKey: crypto.randomBytes(32).toString('base64')
  }), {});
  assert.deepEqual(split.errors, []);
  assert.ok(!split.warnings.some((w) => w.includes('OSS_PULL_ACCESS_KEY_ID')), 'split credentials need no warning');
});

test('bucket name and endpoint/region consistency are validated before boot', () => {
  const oss = { accessKeyId: 'ak', secret: 'sk', bucket: 'Bad_Bucket', region: 'oss-cn-hangzhou', policyTtlSeconds: 600 };
  const r = checkConfig(Object.assign({}, good, { oss: oss, collectionKey: crypto.randomBytes(32).toString('base64') }), {});
  assert.ok(r.errors.some((x) => x.includes('OSS_BUCKET looks invalid')));

  const mixed = checkConfig(Object.assign({}, good, {
    oss: { accessKeyId: 'ak', secret: 'sk', bucket: 'ok-bucket', region: 'oss-cn-hangzhou', endpoint: 'oss-cn-beijing.aliyuncs.com', policyTtlSeconds: 600 },
    collectionKey: crypto.randomBytes(32).toString('base64')
  }), {});
  assert.ok(mixed.errors.some((x) => x.includes('does not contain OSS_REGION')));
});

test('collectionKeyOk accepts base64 and hex 32-byte values only', () => {
  const key = crypto.randomBytes(32);
  assert.equal(collectionKeyOk(key.toString('base64')), true);
  assert.equal(collectionKeyOk(key.toString('hex')), true);
  assert.equal(collectionKeyOk(Buffer.alloc(16).toString('base64')), false);
  assert.equal(collectionKeyOk(''), false);
  assert.equal(collectionKeyOk(null), false);
});

test('STRICT_CONFIG turns errors into a startup failure while default only reports', () => {
  const bad = Object.assign({}, good, { fileSigSecret: 'dev-secret' });
  const soft = assertConfig(bad, {});
  assert.equal(soft.errors.length, 1);
  assert.throws(() => assertConfig(bad, { STRICT_CONFIG: '1' }), /config invalid.*FILE_SIG_SECRET/);
});

test('production without moderation is warned, not failed', () => {
  const r = checkConfig(Object.assign({}, good, { moderation: false }), { NODE_ENV: 'production' });
  assert.deepEqual(r.errors, []);
  assert.ok(r.warnings.some((x) => x.includes('MODERATION off')));
});

test('non-positive or non-finite numeric config fields are hard errors', () => {
  const bad = checkConfig(Object.assign({}, good, {
    port: 0,
    db: { password: 'db-pass', port: Number.NaN },
    httpRedirectPort: -1
  }), {});
  assert.ok(bad.errors.some((x) => x.includes('PORT')));
  assert.ok(bad.errors.some((x) => x.includes('DB_PORT')));
  assert.ok(bad.errors.some((x) => x.includes('HTTP_REDIRECT_PORT')));

  const badOss = checkConfig(Object.assign({}, good, {
    oss: {
      accessKeyId: 'ak',
      secret: 'sk',
      bucket: 'ok-bucket',
      region: 'oss-cn-hangzhou',
      policyTtlSeconds: -60,
      maxObjectBytes: Infinity
    },
    collectionKey: crypto.randomBytes(32).toString('base64')
  }), {});
  assert.ok(badOss.errors.some((x) => x.includes('OSS_POLICY_TTL')));
  assert.ok(badOss.errors.some((x) => x.includes('OSS_MAX_OBJECT_BYTES')));
  assert.ok(!badOss.warnings.some((x) => x.includes('OSS_POLICY_TTL')), 'must not claim fallback warning');

  const badRedirect = checkConfig(Object.assign({}, good, { port: 70000, db: { password: 'db-pass', port: 1.5 }, httpRedirectPort: Number.NaN }), {});
  assert.ok(badRedirect.errors.some((x) => x.includes('PORT')));
  assert.ok(badRedirect.errors.some((x) => x.includes('DB_PORT')));
  assert.ok(badRedirect.errors.some((x) => x.includes('HTTP_REDIRECT_PORT')));
});

test('valid ports, redirect disabled 0 and positive OSS limits produce no errors', () => {
  const ok = checkConfig(Object.assign({}, good, {
    port: 3000,
    db: { password: 'db-pass', port: 3306 },
    httpRedirectPort: 0,
    oss: {
      accessKeyId: 'ak',
      secret: 'sk',
      bucket: 'ok-bucket',
      region: 'oss-cn-hangzhou',
      policyTtlSeconds: 600,
      maxObjectBytes: 1024 * 1024
    },
    collectionKey: crypto.randomBytes(32).toString('base64')
  }), {});
  assert.deepEqual(ok.errors, []);
});
