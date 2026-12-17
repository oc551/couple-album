const crypto = require('crypto');

function sha256(s) {
  return crypto.createHash('sha256').update(s).digest('hex');
}

function registerAuth(app, { pool }) {
  app.decorate('authenticate', async (req, reply) => {
    const header = req.headers.authorization || '';
    const m = /^Bearer\s+(.+)$/.exec(header);
    if (!m) return reply.code(401).send({ error: 'unauthorized' });
    const [sessions] = await pool.query('SELECT user_id, expires_at, revoked_at FROM sessions WHERE token_hash=?', [sha256(m[1])]);
    const s = sessions[0];
    if (!s) return reply.code(401).send({ error: 'unauthorized' });
    if (s.revoked_at) return reply.code(401).send({ error: 'revoked' });
    if (Number(s.expires_at) < Date.now()) return reply.code(401).send({ error: 'expired' });
    const [users] = await pool.query('SELECT id, openid, nickname, avatar_url FROM users WHERE id=?', [s.user_id]);
    const user = users[0];
    if (!user) return reply.code(401).send({ error: 'unauthorized' });
    const [cps] = await pool.query("SELECT id, invite_code, member_a, member_b, together_since, status FROM couples WHERE status='active' AND (member_a=? OR member_b=?) LIMIT 1", [user.id, user.id]);
    req.user = user;
    req.couple = cps[0] || null;
  });
}

module.exports = { registerAuth, sha256 };