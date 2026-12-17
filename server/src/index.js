const path = require('path');
const http = require('http');
const { buildApp } = require('./app.js');
const { createPool, migrate } = require('./db.js');
const { loadConfig } = require('./config.js');
const { createOssClient, resolveOssCreds } = require('./oss-http.js');
const { createPuller } = require('./oss-puller.js');
const { applySession } = require('./oss-ingest.js');
const { assertConfig } = require('./startup-guard.js');

function selectTls(config) {
  return !!(config && config.certPath && config.keyPath);
}

function startServer(app) {
  const config = app.config;
  return app.listen({ port: config.port, host: config.host });
}

function startHttpRedirect(config, portOverride) {
  const port = portOverride !== undefined ? portOverride : config.httpRedirectPort;
  const origin = String(config.publicOrigin || '').replace(/\/+$/, '');
  if (!origin) return Promise.resolve(null);
  if (portOverride === undefined && !(port > 0)) return Promise.resolve(null);
  const server = http.createServer((req, res) => {
    const url = req.url && req.url.charAt(0) === '/' ? req.url : '/';
    res.writeHead(301, { Location: origin + url });
    res.end();
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, config.host || '127.0.0.1', () => resolve(server));
  });
}

async function buildRuntime(env, deps) {
  const source = env || process.env;
  const d = deps || {};
  const config = loadConfig(source);
  // 密钥治理：默认只报告（不打印值）；STRICT_CONFIG=1 时拒绝带 dev 默认值启动
  const report = assertConfig(config, source);
  report.warnings.forEach((w) => console.error('[config] ' + w));
  report.errors.forEach((e) => console.error('[config] ERROR ' + e));
  const makePool = d.createPool || createPool;
  const runMigrate = d.migrate || migrate;
  const pool = makePool({ db: config.db });
  try {
    await runMigrate(pool, path.join(__dirname, '../migrations'));
  } catch (e) {
    try {
      await pool.end();
    } catch (endErr) {
      // 保留原始迁移错误
    }
    throw e;
  }
  return buildApp({ pool, config: config });
}

// G 方案：PC 开机拉取 inbox（spec §14.7）。未配置 OSS/collectionKey 时完全不动。
function startOssPuller(app, intervalMs) {
  const c = app.config || {};
  const oss = c.oss || {};
  if (!app.pool || !oss.accessKeyId || !oss.secret || !oss.bucket || !c.collectionKey) return null;
  const creds = resolveOssCreds(oss);
  if (creds.shared) console.error('[config] WARN OSS_PULL_ACCESS_KEY_ID/SECRET missing: puller falls back to the signer AK (spec §14.5 wants them split)');
  const client = createOssClient({
    accessKeyId: creds.accessKeyId,
    secret: creds.secret,
    region: oss.region,
    bucket: oss.bucket,
    endpoint: oss.endpoint
  });
  const puller = createPuller({
    oss: client,
    storageRoot: c.storageRoot,
    collectionKey: c.collectionKey,
    applySession: (meta, written, session) => applySession(app.pool, session, meta, written),
    log: (m) => console.error('[oss] ' + m)
  });
  const tick = () => {
    puller.pullOnce().catch((e) => console.error('[oss] pull failed: ' + ((e && e.message) || e)));
  };
  tick();
  const timer = setInterval(tick, Number(intervalMs) || 60000);
  if (timer.unref) timer.unref();
  return { puller, timer };
}

if (require.main === module) {
  buildRuntime()
    .then((app) => {
      startOssPuller(app);
      return startServer(app).then(async (server) => {
        try {
          const redirect = await startHttpRedirect(app.config);
          if (redirect) console.error('[http] redirecting to ' + app.config.publicOrigin);
        } catch (e) {
          console.error('[http] redirect failed: ' + ((e && e.message) || e));
        }
        return server;
      });
    })
    .catch((e) => {
      console.error('server start failed:', e && e.message ? e.message : e);
      process.exit(1);
    });
}

module.exports = { startServer, startHttpRedirect, selectTls, buildRuntime, startOssPuller };
