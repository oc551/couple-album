const { buildPolicies } = require('../oss-policy.js');
const { deriveCollectionKey } = require('../collection-key.js');

const MAX_OP_IDS = 50;
const MAX_ACTIVE_POLICIES = 200;
const RATE_LIMIT_MAX = 30;

function ossReady(oss) {
  return !!(oss && oss.accessKeyId && oss.secret && oss.region && oss.bucket);
}

// G 方案：PC 在线时签发预签凭证（spec §14.4/§14.10）。凭证即授权，客户端不需要会话即可投递。
function registerOssRoutes(app, { config }) {
  const issued = new Map();
  app.post('/api/v1/oss/policy', { preHandler: app.authenticate, config: { rateLimit: { max: RATE_LIMIT_MAX, timeWindow: '1 minute' } } }, async (req, reply) => {
    if (!req.couple) return reply.code(409).send({ error: 'couple required' });
    const oss = config.oss || {};
    if (!ossReady(oss)) return reply.code(503).send({ error: 'oss not configured' });
    const body = req.body || {};
    if (!Array.isArray(body.opIds)) return reply.code(400).send({ error: 'opIds required' });
    if (body.opIds.length > MAX_OP_IDS) return reply.code(400).send({ error: 'too many opIds' });
    const opIds = body.opIds.filter((x) => typeof x === 'string' && /^[A-Za-z0-9_-]{4,64}$/.test(x));
    if (!opIds.length) return reply.code(400).send({ error: 'opIds required' });
    let count = opIds.length;
    if (body.count !== undefined && body.count !== null) {
      const n = Number(body.count);
      if (!Number.isFinite(n) || n < 1) return reply.code(400).send({ error: 'bad count' });
      count = Math.min(Math.floor(n), opIds.length);
    }
    if (!config.collectionKey) return reply.code(503).send({ error: 'collection key missing' });
    const now = new Date();
    const nowMs = now.getTime();
    const active = (issued.get(req.couple.id) || []).filter((exp) => exp > nowMs);
    if (active.length + count > MAX_ACTIVE_POLICIES) {
      issued.set(req.couple.id, active);
      return reply.code(429).send({ error: 'too many policies' });
    }
    const policies = buildPolicies({
      accessKeyId: oss.accessKeyId,
      secret: oss.secret,
      region: oss.region,
      host: oss.host || oss.bucket + '.' + oss.endpoint,
      coupleId: req.couple.id,
      opIds: opIds,
      count: count,
      ttlSeconds: oss.policyTtlSeconds,
      maxBytes: oss.maxObjectBytes,
      now: now
    });
    policies.forEach((p) => active.push(p.expiresAt));
    issued.set(req.couple.id, active);
    return {
      // 按 coupleId 派生：本对情侣只持有自己的 inbox 密钥（spec §14.2 增补）
      collectionKey: deriveCollectionKey(config.collectionKey, req.couple.id),
      policies: policies.map((p) => ({
        host: p.host,
        dir: p.dir,
        key: p.key,
        policy: p.policy,
        signature: p.signature,
        expiresAt: p.expiresAt,
        fields: p.fields
      }))
    };
  });
}

module.exports = { registerOssRoutes, ossReady };
