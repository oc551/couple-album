// 数值字段落库口径：0 是合法值（赤道纬度/本初子午线/order=0），不能用 `x || fallback` 吞掉。
function numOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function numOr(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

const ORIG_STATUSES = ['pending', 'uploading', 'done', 'failed', 'skipped'];

function isSafePhotoId(value) {
  return typeof value === 'string' && value.length >= 1 && value.length <= 40 && /^[A-Za-z0-9_-]+$/.test(value);
}

function origStatusOr(value, fallback) {
  return typeof value === 'string' && ORIG_STATUSES.indexOf(value) >= 0 ? value : fallback;
}

module.exports = { numOrNull, numOr, ORIG_STATUSES, isSafePhotoId, origStatusOr };
