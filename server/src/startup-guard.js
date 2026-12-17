// 启动前配置自检（spec §7.6 密钥治理）：只报告，不打印密钥值；STRICT_CONFIG=1 时硬失败。
const crypto = require('node:crypto');

function collectionKeyOk(value) {
  const raw = String(value || '').trim();
  if (!raw) return false;
  try {
    return /^[0-9a-fA-F]{64}$/.test(raw) ? true : Buffer.from(raw, 'base64').length === 32;
  } catch (e) {
    return false;
  }
}

function finitePositiveNumber(v) {
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}

function validPort(v) {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 65535;
}

function validOptionalPort(v) {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 65535;
}

function checkConfig(config, env) {
  const c = config || {};
  const e = env || process.env;
  const errors = [];
  const warnings = [];
  const oss = c.oss || {};
  const ossAny = !!(oss.accessKeyId || oss.secret || oss.bucket || oss.region);
  const ossAll = !!(oss.accessKeyId && oss.secret && oss.bucket && oss.region);
  const pullAny = !!(oss.pullAccessKeyId || oss.pullSecret);
  const pullAll = !!(oss.pullAccessKeyId && oss.pullSecret);

  if (!c.wxAppId) errors.push('WX_APPID missing: login cannot work');
  if (!c.wxSecret) errors.push('WX_SECRET missing: code2Session cannot work');
  if (!c.fileSigSecret || c.fileSigSecret === 'dev-secret') errors.push('FILE_SIG_SECRET is unset or the dev default: signed URLs would be forgeable');
  if (!c.db || !c.db.password) warnings.push('DB_PASS empty: only acceptable for a local throwaway database');
  if (!c.storageRoot) errors.push('STORAGE_ROOT missing');
  if (c.port !== undefined && !validPort(c.port)) errors.push('PORT must be a finite integer in 1..65535');
  if (c.db && c.db.port !== undefined && !validPort(c.db.port)) errors.push('DB_PORT must be a finite integer in 1..65535');
  if (c.httpRedirectPort !== undefined && !validOptionalPort(c.httpRedirectPort)) errors.push('HTTP_REDIRECT_PORT must be a finite integer in 0..65535 (0 disables redirect)');
  if (ossAny && !ossAll) errors.push('OSS config is partial: set ACCESS_KEY_ID/SECRET/REGION/BUCKET together');
  if (oss.bucket && !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(String(oss.bucket))) errors.push('OSS_BUCKET looks invalid (3-63 lowercase letters/digits/hyphen)');
  if (oss.region && oss.endpoint && String(oss.endpoint).indexOf(String(oss.region)) < 0) errors.push('OSS_ENDPOINT does not contain OSS_REGION: mixed-region config cannot sign');
  if (pullAny && !pullAll) errors.push('OSS pull credentials are partial: set OSS_PULL_ACCESS_KEY_ID/SECRET together');
  if (ossAll && !pullAll) warnings.push('OSS_PULL_ACCESS_KEY_ID/SECRET missing: puller will reuse the signer AK (spec §14.5 wants them split)');
  if (ossAll && !c.collectionKey) errors.push('COLLECTION_KEY missing: OSS inbox cannot decrypt');
  if (c.collectionKey && !collectionKeyOk(c.collectionKey)) errors.push('COLLECTION_KEY must be 32 bytes (base64 or 64-hex)');
  if (oss.policyTtlSeconds !== undefined && !finitePositiveNumber(oss.policyTtlSeconds)) errors.push('OSS_POLICY_TTL must be a finite positive number');
  if (oss.maxObjectBytes !== undefined && !finitePositiveNumber(oss.maxObjectBytes)) errors.push('OSS_MAX_OBJECT_BYTES must be a finite positive number');
  if (e.NODE_ENV === 'production' && c.moderation !== true) warnings.push('MODERATION off: publishing requires content safety on');

  return { errors, warnings };
}

function assertConfig(config, env) {
  const report = checkConfig(config, env);
  const e = env || process.env;
  const strict = String(e.STRICT_CONFIG || '') === '1';
  if (strict && report.errors.length) {
    const err = new Error('config invalid: ' + report.errors.join('; '));
    err.report = report;
    throw err;
  }
  return report;
}

module.exports = { checkConfig, assertConfig, collectionKeyOk };
