const crypto = require('crypto');
const { id } = require('../ids.js');
const { generateQrPng } = require('../qrcode.js');

function isDupEntry(e) {
  return !!e && (e.code === 'ER_DUP_ENTRY' || Number(e.errno) === 1062);
}

function isDeadlock(e) {
  return !!e && (e.code === 'ER_LOCK_DEADLOCK' || Number(e.errno) === 1213);
}

async function safeRollback(conn) {
  try {
    await conn.rollback();
  } catch (e) {
    // 保留原始业务/数据库错误
  }
}

function registerCoupleRoutes(app, { pool }) {
  app.post('/api/v1/couple/invite', { preHandler: app.authenticate }, async (req, reply) => {
    if (req.couple) return { couple: req.couple, inviteCode: req.couple.invite_code };
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.query('SELECT id FROM users WHERE id=? FOR UPDATE', [req.user.id]);
      const [active] = await conn.query("SELECT id, invite_code, member_a, member_b, together_since, status FROM couples WHERE status='active' AND (member_a=? OR member_b=?) LIMIT 1 FOR UPDATE", [req.user.id, req.user.id]);
      if (active[0]) {
        await conn.commit();
        return { couple: active[0], inviteCode: active[0].invite_code };
      }
      const [pending] = await conn.query("SELECT id, invite_code FROM couples WHERE member_a=? AND member_b IS NULL AND status='pending' ORDER BY created_at DESC LIMIT 1 FOR UPDATE", [req.user.id]);
      if (pending[0]) {
        await conn.query("DELETE FROM couples WHERE member_a=? AND member_b IS NULL AND status='pending' AND id<>?", [req.user.id, pending[0].id]);
        await conn.commit();
        return { coupleId: pending[0].id, inviteCode: pending[0].invite_code };
      }
      let code = null;
      let cid = null;
      for (let i = 0; i < 10 && !code; i++) {
        const candidate = String(crypto.randomInt(100000, 1000000));
        const [dup] = await conn.query('SELECT id FROM couples WHERE invite_code=?', [candidate]);
        if (dup.length) continue;
        const nextCid = id('c');
        try {
          await conn.query("INSERT INTO couples (id, invite_code, member_a, member_b, together_since, status, bound_at, created_at) VALUES (?,?,?,NULL,NULL,'pending',NULL,?)", [nextCid, candidate, req.user.id, Date.now()]);
          code = candidate;
          cid = nextCid;
        } catch (e) {
          if (isDupEntry(e)) continue;
          throw e;
        }
      }
      if (!code) {
        await safeRollback(conn);
        return reply.code(503).send({ error: 'invite code exhausted' });
      }
      await conn.commit();
      return { inviteCode: code, coupleId: cid };
    } catch (e) {
      await safeRollback(conn);
      throw e;
    } finally {
      conn.release();
    }
  });

  app.post('/api/v1/couple/join', { preHandler: app.authenticate }, async (req, reply) => {
    const code = req.body && req.body.code;
    if (code === undefined || code === null || code === '') return reply.code(400).send({ error: 'code required' });
    if (typeof code !== 'string') return reply.code(400).send({ error: 'invalid code' });
    if (!/^\d{6}$/.test(code)) return reply.code(400).send({ error: 'invalid code' });
    if (req.couple) return reply.code(409).send({ error: 'already bound' });
    for (let attempt = 0; attempt < 2; attempt++) {
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        const [lookup] = await conn.query('SELECT member_a FROM couples WHERE invite_code=? LIMIT 1', [code]);
        const inviterId = lookup[0] && lookup[0].member_a;
        if (!inviterId) {
          await safeRollback(conn);
          return reply.code(409).send({ error: 'invalid code' });
        }
        if (inviterId === req.user.id) {
          await safeRollback(conn);
          return reply.code(409).send({ error: 'cannot join own invite' });
        }
        await conn.query('SELECT id FROM users WHERE id IN (?,?) ORDER BY id FOR UPDATE', [inviterId, req.user.id]);
        const [rows] = await conn.query('SELECT id, invite_code, member_a, member_b, status FROM couples WHERE invite_code=? FOR UPDATE', [code]);
        const c = rows[0];
        if (!c || c.status !== 'pending' || c.member_b || c.member_a !== inviterId) {
          await safeRollback(conn);
          return reply.code(409).send({ error: 'invalid code' });
        }
        if (c.member_a === req.user.id) {
          await safeRollback(conn);
          return reply.code(409).send({ error: 'cannot join own invite' });
        }
        const [active] = await conn.query("SELECT id FROM couples WHERE status='active' AND (member_a IN (?,?) OR member_b IN (?,?)) LIMIT 1 FOR UPDATE", [inviterId, req.user.id, inviterId, req.user.id]);
        if (active.length) {
          await safeRollback(conn);
          return reply.code(409).send({ error: 'already bound' });
        }
        await conn.query("UPDATE couples SET member_b=?, status='active', bound_at=? WHERE id=? AND status='pending' AND member_b IS NULL", [req.user.id, Date.now(), c.id]);
        await conn.query("DELETE FROM couples WHERE member_a IN (?,?) AND member_b IS NULL AND status='pending' AND id<>?", [inviterId, req.user.id, c.id]);
        await conn.commit();
        return { coupleId: c.id, partnerId: inviterId };
      } catch (e) {
        await safeRollback(conn);
        if (isDeadlock(e) && attempt === 0) continue;
        throw e;
      } finally {
        conn.release();
      }
    }
  });

  app.get('/api/v1/couple/invite/qrcode', { preHandler: app.authenticate }, async (req, reply) => {
    let code = req.couple ? req.couple.invite_code : null;
    if (!code) {
      const [pending] = await pool.query("SELECT invite_code FROM couples WHERE member_a=? AND member_b IS NULL AND status='pending' ORDER BY created_at DESC LIMIT 1", [req.user.id]);
      if (pending[0]) code = pending[0].invite_code;
    }
    if (!code) return reply.code(404).send({ error: 'not bound' });
    const png = await generateQrPng(JSON.stringify({ inviteCode: code }));
    reply.header('content-type', 'image/png');
    return reply.send(png);
  });
}

module.exports = { registerCoupleRoutes };
