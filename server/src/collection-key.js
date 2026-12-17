// G 方案收件箱密钥派生（spec §14.2 增补）：同一 collectionKey 下按 coupleId 派生独立密钥，
// 单对情侣的 inbox 对象泄露不会牵连其他情侣的密文。旧实现（base 密钥直投）作遗留兜底。
const crypto = require('crypto');

function deriveCollectionKey(base, coupleId) {
  const raw = String(base || '').trim();
  const id = String(coupleId || '').trim();
  if (!raw || !id) return raw;
  const bytes = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  if (bytes.length !== 32) return raw;
  return crypto.createHmac('sha256', bytes).update('ca-inbox:' + id).digest('base64');
}

module.exports = { deriveCollectionKey };
