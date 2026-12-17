const crypto = require('node:crypto');
const { signingRegion } = require('./oss-region.js');

// OSS 拉取/删除客户端（spec §14.7 最小权限：List/Get/Delete 仅 inbox 前缀）。
// 采用 V4 Authorization 头；字段与 canonical request 按阿里云文档实现，真实 bucket 仍未复核（§14.14）。
function isoDate(d) {
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/[-:]/g, '');
}

function hmac(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function signingKey(secret, dateShort, region) {
  return hmac(hmac(hmac(hmac('aliyun_v4' + secret, dateShort), region), 'oss'), 'aliyun_v4_request');
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data || '').digest('hex');
}

// canonical request：METHOD\nURI\nquery\nheaders\nsignedHeaders\npayloadHash
// OSS V4 实际口径（按服务端回显校正）：canonical URI 带 /{bucket} 前缀；签名头只含 x-oss-*，不含 host
function signRequest(opt) {
  const o = opt || {};
  const now = o.now instanceof Date ? o.now : new Date();
  const dateShort = isoDate(now).slice(0, 8);
  const region = signingRegion(o.region);
  const signedHeaders = Object.assign({ 'x-oss-date': isoDate(now), 'x-oss-content-sha256': o.payloadHash }, o.headers || {});
  const names = Object.keys(signedHeaders).map((k) => k.toLowerCase()).sort();
  const headerBlock = names.map((k) => k + ':' + String(signedHeaders[k]).trim() + '\n').join('');
  // 实测（OSS 回显 CanonicalRequest）：SignedHeaders 段为空字符串，而 headerBlock 仍含 x-oss-*
  const signed = '';
  const canonical = [o.method || 'GET', o.uri || '/', o.query || '', headerBlock, signed, o.payloadHash].join('\n');
  const stringToSign = ['OSS4-HMAC-SHA256', isoDate(now), dateShort + '/' + region + '/oss/aliyun_v4_request', sha256Hex(canonical)].join('\n');
  const signature = crypto.createHmac('sha256', signingKey(o.secret, dateShort, region)).update(stringToSign).digest('hex');
  const authorization = 'OSS4-HMAC-SHA256 Credential=' + o.accessKeyId + '/' + dateShort + '/' + region + '/oss/aliyun_v4_request, Signature=' + signature;
  const headers = Object.assign({}, o.headers || {}, { 'x-oss-date': isoDate(now), 'x-oss-content-sha256': o.payloadHash, authorization: authorization });
  return { headers: headers, signedHeaders: names, signature: signature, canonical: canonical };
}

function parseListXml(xml) {
  const out = [];
  const re = /<Contents>([\s\S]*?)<\/Contents>/g;
  let m = re.exec(xml);
  while (m) {
    const block = m[1];
    const key = /<Key>([\s\S]*?)<\/Key>/.exec(block);
    const size = /<Size>(\d+)<\/Size>/.exec(block);
    const last = /<LastModified>([\s\S]*?)<\/LastModified>/.exec(block);
    let lastModified = 0;
    if (last) {
      const ms = Date.parse(decodeXml(last[1]).trim());
      if (Number.isFinite(ms)) lastModified = ms;
    }
    if (key) out.push({ key: decodeXml(key[1]), size: size ? Number(size[1]) : 0, lastModified: lastModified });
    m = re.exec(xml);
  }
  return out;
}

function decodeXml(s) {
  return String(s)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

// 拉取凭证优先；未配置独立 pull 凭证时回退主凭证（shared=true，启动会告警）
function resolveOssCreds(oss) {
  const o = oss || {};
  const hasPull = !!(o.pullAccessKeyId && o.pullSecret);
  if (hasPull) return { accessKeyId: o.pullAccessKeyId, secret: o.pullSecret, shared: false };
  return { accessKeyId: o.accessKeyId, secret: o.secret, shared: !!(o.accessKeyId && o.secret) };
}

function createOssClient(opt) {
  const o = opt || {};
  const fetchImpl = o.fetch || fetch;
  const base = 'https://' + o.bucket + '.' + o.endpoint;
  const clock = typeof o.now === 'function' ? o.now : () => new Date();

  async function request(method, key, query, extraHeaders, payload) {
    // OSS V4 头部签名只接受 UNSIGNED-PAYLOAD（服务端会拒绝真实 body 哈希）
    const payloadHash = 'UNSIGNED-PAYLOAD';
    const path = key ? '/' + key.split('/').map(encodeURIComponent).join('/') : '/';
    // 签名用 canonical URI 带 bucket；实际请求仍走 virtual-host 路径
    const signedUri = '/' + o.bucket + path;
    const signed = signRequest({
      method: method,
      uri: signedUri,
      query: query || '',
      accessKeyId: o.accessKeyId,
      secret: o.secret,
      region: o.region,
      payloadHash: payloadHash,
      now: clock()
    });
    const headers = Object.assign({}, signed.headers, extraHeaders || {});
    const res = await fetchImpl(base + path + (query ? '?' + query : ''), {
      method: method,
      headers: headers,
      body: payload || undefined
    });
    if (!res.ok) throw new Error('oss ' + method + ' ' + res.status + ' ' + path);
    return { res: res, hash: payloadHash };
  }

  return {
    async list(prefix) {
      const query = 'list-type=2&max-keys=1000&prefix=' + encodeURIComponent(prefix || '');
      const r = await request('GET', '', query);
      const xml = await r.res.text();
      // 控制台“新建目录”会生成 0 字节的 xxx/ 对象，不是会话，直接忽略
      return parseListXml(xml).filter((o) => !String(o.key).endsWith('/'));
    },
    async get(key) {
      const r = await request('GET', key, '');
      const buf = await r.res.arrayBuffer();
      return new Uint8Array(buf);
    },
    async del(keys) {
      const raw = Array.isArray(keys) ? keys : [];
      const list = Array.from(new Set(raw.filter((k) => typeof k === 'string' && k)));
      const isMeta = (k) => /(^|\/)meta\.enc$/.test(k);
      // meta.enc 是会话墓碑：最后删；任何非 meta 删除失败时保留 meta，供下一轮对账清理收敛
      const ordered = list.filter((k) => !isMeta(k)).concat(list.filter((k) => isMeta(k)));
      let deleted = 0;
      const failedKeys = [];
      let nonMetaFailed = false;
      for (const key of ordered) {
        const meta = isMeta(key);
        if (meta && nonMetaFailed) continue;
        try {
          await request('DELETE', key, '');
          deleted += 1;
        } catch (e) {
          failedKeys.push(key);
          if (!meta) nonMetaFailed = true;
        }
      }
      return { deleted: deleted, failed: failedKeys.length, failedKeys: failedKeys };
    }
  };
}

module.exports = { createOssClient, resolveOssCreds, signRequest, parseListXml, isoDate, sha256Hex, signingKey };
