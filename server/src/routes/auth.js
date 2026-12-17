const crypto = require('crypto');
const { id } = require('../ids.js');
const { sha256 } = require('../plugins/auth.js');

const DEFAULT_WX_TIMEOUT_MS = 8000;

function isDupEntry(e) {
  return !!e && (e.code === 'ER_DUP_ENTRY' || Number(e.errno) === 1062);
}

function wxCode2Session(config, fetchImpl) {
  const doFetch = fetchImpl || fetch;
  const configured = Number(config && config.wxTimeoutMs);
  const timeoutMs = Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_WX_TIMEOUT_MS;
  return async (code) => {
    const url = config.wxApiBase + '/sns/jscode2session?appid=' + encodeURIComponent(config.wxAppId) + '&secret=' + encodeURIComponent(config.wxSecret) + '&js_code=' + encodeURIComponent(code) + '&grant_type=authorization_code';
    let res;
    try {
      res = await doFetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      const timeout = !!(e && (e.name === 'TimeoutError' || e.name === 'AbortError' || e.timeout));
      const err = new Error(timeout ? 'wx timeout' : 'wx network failed');
      err.timeout = timeout;
      err.code = timeout ? 'WX_TIMEOUT' : 'WX_NETWORK';
      throw err;
    }
    if (!res || res.ok === false) {
      const err = new Error('wx http error');
      err.code = 'WX_HTTP';
      throw err;
    }
    let data;
    try {
      data = await res.json();
    } catch (e) {
      const err = new Error('wx bad response');
      err.code = 'WX_BAD_RESPONSE';
      throw err;
    }
    if (data && data.errcode) {
      const err = new Error('wx-' + data.errcode);
      err.code = 'WX_ERRCODE';
      err.wxErrcode = data.errcode;
      throw err;
    }
    return { openid: data && data.openid, sessionKey: data && data.session_key };
  };
}

function registerAuthRoutes(app, { pool, code2Session }) {
  app.post('/api/v1/auth/login', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const code = req.body && req.body.code;
    if (typeof code !== 'string' || !code.trim()) return reply.code(400).send({ error: 'code required' });
    let openid;
    try {
      const r = await code2Session(code);
      openid = r && r.openid;
    } catch (e) {
      if (e && (e.timeout || e.code === 'WX_TIMEOUT')) return reply.code(504).send({ error: 'wx timeout' });
      return reply.code(401).send({ error: 'wx login failed' });
    }
    if (typeof openid !== 'string' || !openid) return reply.code(401).send({ error: 'wx login failed' });
    const now = Date.now();
    const [existing] = await pool.query('SELECT id, openid, nickname, avatar_url FROM users WHERE openid=?', [openid]);
    let user = existing[0];
    if (!user) {
      user = { id: id('u'), openid: openid, nickname: '', avatar_url: '' };
      try {
        await pool.query('INSERT INTO users (id, openid, nickname, avatar_url, created_at) VALUES (?,?,?,?,?)', [user.id, openid, user.nickname, user.avatar_url, now]);
      } catch (e) {
        if (!isDupEntry(e)) throw e;
        const [again] = await pool.query('SELECT id, openid, nickname, avatar_url FROM users WHERE openid=?', [openid]);
        user = again[0];
        if (!user) throw e;
      }
    }
    const token = crypto.randomBytes(32).toString('hex');
    await pool.query('INSERT INTO sessions (token_hash, user_id, expires_at, revoked_at, device_label) VALUES (?,?,?,?,?)', [sha256(token), user.id, now + 30 * 24 * 3600 * 1000, null, '']);
    const [cps] = await pool.query("SELECT id, invite_code, member_a, member_b, together_since, status FROM couples WHERE status='active' AND (member_a=? OR member_b=?) LIMIT 1", [user.id, user.id]);
    const publicUser = { id: user.id, nickname: user.nickname || '', avatar_url: user.avatar_url || '' };
    return { token: token, user: publicUser, couple: cps[0] || null };
  });

  // 退出所有设备：吊销该用户全部未吊销会话；当前 token 也会立即失效
  app.post('/api/v1/auth/logout-all', { preHandler: app.authenticate }, async (req) => {
    const [out] = await pool.query('UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL', [Date.now(), req.user.id]);
    return { revoked: out.affectedRows || 0 };
  });
}

module.exports = { registerAuthRoutes, wxCode2Session };
