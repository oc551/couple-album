const crypto = require('node:crypto');
const { signingRegion } = require('./oss-region.js');

// G 方案预签凭证（spec §14.4）：OSS V4 POST policy 签名。
// 注意：字段名与算法按阿里云 V4 文档实现，§14.14 要求的真实 bucket 复核仍未做，单测只覆盖本地可验证部分。
const MAX_TTL_SECONDS = 7 * 24 * 3600;
const DEFAULT_TTL_SECONDS = 3600;
const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;

function positiveNumberOr(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

function isoDate(d) {
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/[-:]/g, '');
}

function shortDate(d) {
  return isoDate(d).slice(0, 8);
}

function hmac(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function signingKey(secret, dateShort, region) {
  const k1 = hmac('aliyun_v4' + secret, dateShort);
  const k2 = hmac(k1, region);
  const k3 = hmac(k2, 'oss');
  return hmac(k3, 'aliyun_v4_request');
}

function buildPolicy(opt) {
  const o = opt || {};
  const key = String(o.key || '');
  if (!key) throw new Error('key required');
  const ttl = Math.min(positiveNumberOr(o.ttlSeconds, DEFAULT_TTL_SECONDS), MAX_TTL_SECONDS);
  const now = o.now instanceof Date ? o.now : new Date();
  const expires = new Date(now.getTime() + ttl * 1000);
  const maxBytes = positiveNumberOr(o.maxBytes, DEFAULT_MAX_BYTES);
  const date = shortDate(now);
  const region = signingRegion(o.region);
  const credential = [o.accessKeyId, date, region, 'oss', 'aliyun_v4_request'].join('/');
  // OSS V4 POST 要求数组形式的 conditions，且 Must 显式 include 三个 x-oss-* 的 eq
  const conditions = [
    ['starts-with', '$key', key],
    ['content-length-range', 0, maxBytes],
    ['eq', '$x-oss-signature-version', 'OSS4-HMAC-SHA256'],
    ['eq', '$x-oss-credential', credential],
    ['eq', '$x-oss-date', isoDate(now)],
    ['eq', '$success_action_status', '200']
  ];
  const policyDoc = { expiration: expires.toISOString(), conditions };
  const policy = Buffer.from(JSON.stringify(policyDoc), 'utf8').toString('base64');
  const signature = crypto.createHmac('sha256', signingKey(o.secret, date, region)).update(policy).digest('hex');
  return {
    host: o.host,
    dir: key,
    key: key,
    policy: policy,
    policyDoc: policyDoc,
    signature: signature,
    expiresAt: expires.getTime(),
    fields: {
      key: key + '${filename}',
      'x-oss-signature-version': 'OSS4-HMAC-SHA256',
      'x-oss-credential': credential,
      'x-oss-date': isoDate(now),
      'x-oss-signature': signature,
      policy: policy,
      success_action_status: '200'
    }
  };
}

// 一次签发 N 张：每个 client_op_id 一张，前缀互不重叠
function buildPolicies(opt) {
  const o = opt || {};
  const ops = Array.isArray(o.opIds) ? o.opIds : [];
  let wanted = ops.length;
  if (o.count !== undefined && o.count !== null && o.count !== '') {
    const raw = Number(o.count);
    wanted = Number.isFinite(raw) ? raw : ops.length;
  }
  const max = Math.max(0, Math.min(Math.trunc(wanted), ops.length, 200));
  return ops.slice(0, max).map((opId) => {
    const prefix = 'inbox/' + o.coupleId + '/' + opId + '/';
    return buildPolicy({
      key: prefix,
      accessKeyId: o.accessKeyId,
      secret: o.secret,
      region: o.region,
      host: o.host,
      ttlSeconds: o.ttlSeconds,
      maxBytes: o.maxBytes,
      now: o.now
    });
  });
}

module.exports = { buildPolicy, buildPolicies, signingKey, isoDate, shortDate, MAX_TTL_SECONDS };
