const path = require('node:path');

function loadConfig(env) {
  const e = env || process.env;
  return {
    port: Number(e.PORT || 3000),
    host: e.HOST || '127.0.0.1',
    storageRoot: e.STORAGE_ROOT || path.join(__dirname, '..', '..', '相册存储文件夹'),
    db: {
      host: e.DB_HOST || '127.0.0.1',
      port: Number(e.DB_PORT || 3306),
      user: e.DB_USER || 'couple',
      password: e.DB_PASS || '',
      database: e.DB_NAME || 'couplealbum'
    },
    wxAppId: e.WX_APPID || '',
    wxSecret: e.WX_SECRET || '',
    wxApiBase: e.WX_API_BASE || 'https://api.weixin.qq.com',
    fileSigSecret: e.FILE_SIG_SECRET || 'dev-secret',
    certPath: e.CERT_PATH || '',
    keyPath: e.KEY_PATH || '',
    icpNo: e.ICP_NO || '',
    policeNo: e.POLICE_NO || '',
    httpRedirectPort: Number(e.HTTP_REDIRECT_PORT || 0),
    publicOrigin: e.PUBLIC_ORIGIN || '',
    moderation: e.MODERATION === 'on',
    // G 方案（spec §14）：AK/collectionKey 只进 server/.env，不进 git、不进 DB 明文
    oss: {
      accessKeyId: e.OSS_ACCESS_KEY_ID || '',
      secret: e.OSS_ACCESS_KEY_SECRET || '',
      // 拉取用独立 RAM 凭证（List/Get/Delete）；未填时回退主凭证但会告警
      pullAccessKeyId: e.OSS_PULL_ACCESS_KEY_ID || '',
      pullSecret: e.OSS_PULL_ACCESS_KEY_SECRET || '',
      region: e.OSS_REGION || '',
      bucket: e.OSS_BUCKET || '',
      endpoint: e.OSS_ENDPOINT || 'oss-cn-hangzhou.aliyuncs.com',
      policyTtlSeconds: Number(e.OSS_POLICY_TTL || 3600),
      maxObjectBytes: Number(e.OSS_MAX_OBJECT_BYTES || 8 * 1024 * 1024)
    },
    collectionKey: e.COLLECTION_KEY || ''
  };
}
module.exports = { loadConfig };