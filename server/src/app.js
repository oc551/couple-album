const fs = require('fs');
const Fastify = require('fastify');
const { loadConfig } = require('./config.js');
const { registerAuth } = require('./plugins/auth.js');
const { registerAuthRoutes, wxCode2Session } = require('./routes/auth.js');
const { registerCoupleRoutes } = require('./routes/couple.js');
const multipart = require('@fastify/multipart');
const { registerPhotoRoutes, registerFileRoute } = require('./routes/photos.js');
const { registerSyncRoutes } = require('./routes/sync.js');
const { registerSocialRoutes } = require('./routes/social.js');
const { registerAggregateRoutes } = require('./routes/aggregate.js');
const { registerOssRoutes } = require('./routes/oss.js');
const rateLimit = require('@fastify/rate-limit');
const { diskState } = require('./disk.js');
const { renderLanding } = require('./landing.js');

function buildApp(opts) {
  const o = opts || {};
  const config = Object.assign(loadConfig(), o.config);
  let https = o.https;
  if (!https && config.certPath && config.keyPath) {
    https = { cert: fs.readFileSync(config.certPath), key: fs.readFileSync(config.keyPath) };
  }
  const app = Fastify(https ? { logger: false, https } : { logger: false });
  app.decorate('config', config);
  app.setErrorHandler((err, req, reply) => {
    const status = Number(err && err.statusCode);
    if (status >= 400 && status < 500) {
      return reply.code(status).send({ error: (err && err.message) || 'bad request' });
    }
    const route = req && req.routeOptions && req.routeOptions.url
      ? req.routeOptions.url
      : String((req && req.url) || '').split('?')[0];
    const kind = err && (err.code || err.name) ? String(err.code || err.name) : 'Error';
    console.error('[error] ' + ((req && req.method) || '') + ' ' + route + ' -> 500 ' + kind);
    return reply.code(500).send({ error: 'internal' });
  });
  // orig 补传是二进制分片：不注册解析器时 Fastify 会直接 415
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (req, body, done) => done(null, body));
  const readDisk = o.diskState || (() => diskState(config.storageRoot));
  app.decorate('diskState', readDisk);
  app.get('/', async (req, reply) => {
    reply.type('text/html; charset=utf-8');
    return renderLanding(config);
  });
  // 客户端用 /health 判定 online/offline；必须真 ping DB，否则 DB 挂了还会报「在线」
  app.get('/health', async (req, reply) => {
    const disk = readDisk();
    if (!app.pool) return { ok: true, version: 1, db: 'skipped', diskFreeMb: disk.freeMb, lowDisk: disk.lowDisk };
    try {
      await app.pool.query('SELECT 1');
      return { ok: true, version: 1, db: 'up', diskFreeMb: disk.freeMb, lowDisk: disk.lowDisk };
    } catch (e) {
      reply.code(503);
      return { ok: false, version: 1, db: 'down', diskFreeMb: disk.freeMb, lowDisk: disk.lowDisk };
    }
  });
  registerFileRoute(app, { config });
  if (o.pool) {
    app.decorate('pool', o.pool);
    registerAuth(app, { pool: o.pool });
    app.register(multipart, { limits: { fileSize: 50 * 1024 * 1024, files: 2 } });
    app.register(rateLimit, { global: false });
    const code2Session = o.code2Session || wxCode2Session(config);
    app.after(() => {
      registerAuthRoutes(app, { pool: o.pool, code2Session });
      registerCoupleRoutes(app, { pool: o.pool });
      registerPhotoRoutes(app, { pool: o.pool, config, diskState: readDisk });
      registerSyncRoutes(app, { pool: o.pool, config });
      registerSocialRoutes(app, { pool: o.pool });
      registerAggregateRoutes(app, { pool: o.pool });
      registerOssRoutes(app, { config });
    });
  }
  return app;
}

module.exports = { buildApp };