#!/usr/bin/env node
// G 方案密文探针（spec §14.11）：直接读 OSS inbox 对象，断言没有明文图片/视频头。
// 需要真实 bucket；无 OSS 环境时用单元测试的假客户端验证判定逻辑。
const { createOssClient } = require('../server/src/oss-http.js');

const PLAIN_HEADERS = [
  { name: 'jpeg', bytes: [0xff, 0xd8, 0xff] },
  { name: 'png', bytes: [0x89, 0x50, 0x4e, 0x47] },
  { name: 'gif', bytes: [0x47, 0x49, 0x46, 0x38] },
  { name: 'mp4', bytes: [0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70] },
  { name: 'zip', bytes: [0x50, 0x4b, 0x03, 0x04] }
];
const CIPHER_MAGIC = [0x43, 0x41, 0x45, 0x31]; // "CAE1"

function looksPlain(bytes) {
  const b = bytes || [];
  for (const h of PLAIN_HEADERS) {
    if (h.bytes.every((v, i) => b[i] === v)) return h.name;
  }
  return '';
}

function looksCipher(bytes) {
  const b = bytes || [];
  return CIPHER_MAGIC.every((v, i) => b[i] === v);
}

async function probe(client, prefix) {
  const objects = await client.list(prefix || 'inbox/');
  const result = { checked: 0, cipher: 0, plain: [], failed: [] };
  for (const obj of objects) {
    try {
      const bytes = await client.get(obj.key);
      result.checked += 1;
      const plain = looksPlain(bytes);
      if (plain) result.plain.push({ key: obj.key, kind: plain });
      else if (looksCipher(bytes)) result.cipher += 1;
    } catch (e) {
      result.failed.push({ key: obj.key, reason: (e && e.message) || 'get-failed' });
    }
  }
  return result;
}

async function main() {
  const env = process.env;
  // 探针是只读操作：必须用拉取凭证（List/Get），签发 AK 只有 PutObject 会 403
  const accessKeyId = env.OSS_PULL_ACCESS_KEY_ID || env.OSS_ACCESS_KEY_ID;
  const secret = env.OSS_PULL_ACCESS_KEY_SECRET || env.OSS_ACCESS_KEY_SECRET;
  if (!accessKeyId || !secret || !env.OSS_BUCKET || !env.OSS_REGION) {
    console.error('missing OSS_PULL_ACCESS_KEY_ID/SECRET (or fallback OSS_ACCESS_KEY_*) / OSS_BUCKET / OSS_REGION');
    process.exit(2);
  }
  const client = createOssClient({
    accessKeyId: accessKeyId,
    secret: secret,
    region: env.OSS_REGION,
    bucket: env.OSS_BUCKET,
    endpoint: env.OSS_ENDPOINT || 'oss-cn-hangzhou.aliyuncs.com'
  });
  const result = await probe(client, env.OSS_INBOX_PREFIX || 'inbox/');
  console.log('OSS-CIPHER-PROBE', JSON.stringify(result));
  process.exit(result.plain.length || result.failed.length ? 1 : 0);
}

if (require.main === module) {
  main().catch((e) => {
    console.error('probe failed:', (e && e.message) || e);
    process.exit(1);
  });
}

module.exports = { looksPlain, looksCipher, probe, PLAIN_HEADERS };
