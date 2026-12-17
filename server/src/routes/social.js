const { id } = require('../ids.js');
const { lockCouple } = require('../locks.js');

// 相册变更一律发全量 camelCase 载荷：部分字段会让对端把 album 对象替换成残缺对象（order/createdAt 丢失）
function toClientAlbum(row) {
  return {
    id: row.id,
    title: row.title || '',
    coverId: row.cover_id || null,
    order: Number(row.sort),
    onRope: !!row.on_rope,
    isDeleted: !!row.is_deleted,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function toClientComment(row) {
  return {
    id: row.id,
    photoId: row.photo_id || '',
    authorId: row.user_id || '',
    body: row.body || '',
    isDeleted: !!row.is_deleted,
    createdAt: row.created_at
  };
}

function toClientAnniversary(row) {
  return {
    id: row.id,
    title: row.title || '',
    date: row.date,
    repeatYearly: !!row.repeat_yearly,
    remind: !!row.remind,
    createdAt: row.created_at
  };
}

function toClientWish(row) {
  return {
    id: row.id,
    title: row.title || '',
    note: row.note || '',
    status: row.status === 'done' ? 'done' : 'wish',
    doneAt: row.done_at === null || row.done_at === undefined ? null : Number(row.done_at),
    donePhotoId: row.done_photo_id || null,
    createdBy: row.created_by || '',
    isDeleted: !!row.is_deleted,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function toClientCheckin(row) {
  return {
    id: row.id,
    date: row.date,
    note: row.note || '',
    photoId: row.photo_id || null,
    createdBy: row.user_id || '',
    createdAt: row.created_at
  };
}

// YYYY-MM-DD 且必须是真实存在的日历日（2026-02-30 这类要被拒）
function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parts = value.split('-');
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  if (y < 1000 || y > 9999 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function fail(status, error) {
  return { fail: true, status: status, error: error };
}

async function change(conn, coupleId, entity, entityId, op, payload) {
  await conn.query('INSERT INTO changes (couple_id, entity, entity_id, op, payload, created_at) VALUES (?,?,?,?,?,?)', [coupleId, entity, String(entityId), op, payload ? JSON.stringify(payload) : null, Date.now()]);
}

async function tx(pool, coupleId, fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await lockCouple(conn, coupleId);
    const out = await fn(conn);
    await conn.commit();
    return out;
  } catch (e) {
    try {
      await conn.rollback();
    } catch (e2) {}
    throw e;
  } finally {
    conn.release();
  }
}

function registerSocialRoutes(app, { pool }) {
  // 所有互动/组织接口都要求已绑定：未绑定用户访问时返回 409（而不是因 req.couple 为 null 抛 500）
  app.register(async (scope) => {
    scope.addHook('preHandler', async (req, reply) => {
      // 鉴权只在这里跑一次：先认人才能区分 401（无 token）与 409（未绑定）
      await app.authenticate(req, reply);
      if (reply.sent) return;
      const openRead = req.method === 'GET' && String(req.url).indexOf('/api/v1/checkins') === 0;
      if (!req.couple && !openRead) return reply.code(409).send({ error: 'couple required' });
    });

    scope.post('/api/v1/photos/:id/like', async (req, reply) => {
      const photoId = req.params.id;
      const out = await tx(pool, req.couple.id, async (conn) => {
        const [ph] = await conn.query('SELECT id FROM photos WHERE id=? AND couple_id=? FOR UPDATE', [photoId, req.couple.id]);
        if (!ph.length) return fail(404, 'not found');
        const [exists] = await conn.query('SELECT photo_id FROM likes WHERE photo_id=? AND user_id=?', [photoId, req.user.id]);
        if (exists.length) {
          await conn.query('DELETE FROM likes WHERE photo_id=? AND user_id=?', [photoId, req.user.id]);
          await change(conn, req.couple.id, 'like', photoId + ':' + req.user.id, 'delete', { photoId: photoId, userId: req.user.id });
          return { liked: false };
        }
        await conn.query('INSERT INTO likes (photo_id, user_id, created_at) VALUES (?,?,?)', [photoId, req.user.id, Date.now()]);
        await change(conn, req.couple.id, 'like', photoId + ':' + req.user.id, 'upsert', { photoId: photoId, userId: req.user.id });
        return { liked: true };
      });
      if (out && out.fail) return reply.code(out.status).send({ error: out.error });
      return out;
    });

    scope.delete('/api/v1/photos/:id/like', async (req) => {
      const photoId = req.params.id;
      return tx(pool, req.couple.id, async (conn) => {
        await conn.query('DELETE FROM likes WHERE photo_id=? AND user_id=?', [photoId, req.user.id]);
        await change(conn, req.couple.id, 'like', photoId + ':' + req.user.id, 'delete', { photoId: photoId, userId: req.user.id });
        return { liked: false };
      });
    });

    scope.post('/api/v1/photos/:id/comments', async (req, reply) => {
      const photoId = req.params.id;
      const body = String((req.body && req.body.body) || '').trim();
      if (!body) return reply.code(400).send({ error: 'body required' });
      const text = body.slice(0, 500);
      const out = await tx(pool, req.couple.id, async (conn) => {
        const [ph] = await conn.query('SELECT id FROM photos WHERE id=? AND couple_id=? FOR UPDATE', [photoId, req.couple.id]);
        if (!ph.length) return fail(404, 'not found');
        const cid = id('cm');
        const now = Date.now();
        await conn.query('INSERT INTO comments (id, couple_id, photo_id, user_id, body, is_deleted, created_at) VALUES (?,?,?,?,?,0,?)', [cid, req.couple.id, photoId, req.user.id, text, now]);
        const payload = { id: cid, photoId: photoId, authorId: req.user.id, body: text, createdAt: now };
        await change(conn, req.couple.id, 'comment', cid, 'upsert', payload);
        return payload;
      });
      if (out && out.fail) return reply.code(out.status).send({ error: out.error });
      return out;
    });

    scope.delete('/api/v1/comments/:id', async (req, reply) => {
      const cid = req.params.id;
      const out = await tx(pool, req.couple.id, async (conn) => {
        const [rows] = await conn.query('SELECT id FROM comments WHERE id=? AND couple_id=? FOR UPDATE', [cid, req.couple.id]);
        if (!rows.length) return fail(404, 'not found');
        await conn.query('UPDATE comments SET is_deleted=1 WHERE id=? AND couple_id=?', [cid, req.couple.id]);
        await change(conn, req.couple.id, 'comment', cid, 'delete', null);
        return { deleted: true };
      });
      if (out && out.fail) return reply.code(out.status).send({ error: out.error });
      return out;
    });

    scope.post('/api/v1/albums', async (req) => {
      const title = String((req.body && req.body.title) || '').slice(0, 128);
      return tx(pool, req.couple.id, async (conn) => {
        const aid = id('al');
        const now = Date.now();
        await conn.query('INSERT INTO albums (id, couple_id, title, cover_id, sort, on_rope, is_deleted, created_at, updated_at) VALUES (?,?,?,NULL,0.5,1,0,?,?)', [aid, req.couple.id, title, now, now]);
        const [rows] = await conn.query('SELECT * FROM albums WHERE id=? AND couple_id=?', [aid, req.couple.id]);
        const payload = toClientAlbum(rows[0] || { id: aid, title: title, cover_id: null, sort: 0.5, on_rope: 1, is_deleted: 0, created_at: now, updated_at: now });
        await change(conn, req.couple.id, 'album', aid, 'upsert', payload);
        return payload;
      });
    });

    scope.patch('/api/v1/albums/:id', async (req, reply) => {
      const aid = req.params.id;
      const b = req.body || {};
      if (b.title !== undefined && (typeof b.title !== 'string' || b.title.length > 128)) return reply.code(400).send({ error: 'invalid title' });
      if (b.order !== undefined && (typeof b.order !== 'number' || !Number.isFinite(b.order))) return reply.code(400).send({ error: 'invalid order' });
      if (b.coverId !== undefined && b.coverId !== null && typeof b.coverId !== 'string') return reply.code(400).send({ error: 'invalid coverId' });
      const out = await tx(pool, req.couple.id, async (conn) => {
        const [exists] = await conn.query('SELECT id FROM albums WHERE id=? AND couple_id=? FOR UPDATE', [aid, req.couple.id]);
        if (!exists.length) return fail(404, 'not found');
        await conn.query('UPDATE albums SET title=COALESCE(?,title), cover_id=COALESCE(?,cover_id), sort=COALESCE(?,sort), on_rope=COALESCE(?,on_rope), updated_at=? WHERE id=? AND couple_id=?', [b.title || null, b.coverId || null, b.order === undefined ? null : b.order, b.onRope === undefined ? null : (b.onRope ? 1 : 0), Date.now(), aid, req.couple.id]);
        const [rows] = await conn.query('SELECT * FROM albums WHERE id=? AND couple_id=?', [aid, req.couple.id]);
        const payload = toClientAlbum(rows[0]);
        await change(conn, req.couple.id, 'album', aid, 'upsert', payload);
        return payload;
      });
      if (out && out.fail) return reply.code(out.status).send({ error: out.error });
      return out;
    });

    scope.delete('/api/v1/albums/:id', async (req, reply) => {
      const aid = req.params.id;
      const out = await tx(pool, req.couple.id, async (conn) => {
        const [exists] = await conn.query('SELECT id FROM albums WHERE id=? AND couple_id=? FOR UPDATE', [aid, req.couple.id]);
        if (!exists.length) return fail(404, 'not found');
        const now = Date.now();
        await conn.query('UPDATE albums SET is_deleted=1, updated_at=? WHERE id=? AND couple_id=?', [now, aid, req.couple.id]);
        await conn.query('UPDATE photos SET is_deleted=1, deleted_at=?, updated_at=?, revision=revision+1 WHERE album_id=? AND couple_id=? AND is_deleted=0', [now, now, aid, req.couple.id]);
        await change(conn, req.couple.id, 'album', aid, 'delete', null);
        return { deleted: true };
      });
      if (out && out.fail) return reply.code(out.status).send({ error: out.error });
      return out;
    });

    scope.post('/api/v1/anniversaries', async (req, reply) => {
      const b = req.body || {};
      if (b.title !== undefined && (typeof b.title !== 'string' || b.title.length > 128)) return reply.code(400).send({ error: 'invalid title' });
      if (!isValidDate(b.date)) return reply.code(400).send({ error: 'invalid date' });
      const title = b.title ? b.title : '纪念日';
      const date = b.date;
      const repeatYearly = b.repeatYearly !== false;
      const remind = !!b.remind;
      return tx(pool, req.couple.id, async (conn) => {
        const aid = id('an');
        const now = Date.now();
        await conn.query('INSERT INTO anniversaries (id, couple_id, title, date, repeat_yearly, remind, created_at) VALUES (?,?,?,?,?,?,?)', [aid, req.couple.id, title, date, repeatYearly ? 1 : 0, remind ? 1 : 0, now]);
        const payload = { id: aid, title: title, date: date, repeatYearly: repeatYearly, remind: remind, createdAt: now };
        await change(conn, req.couple.id, 'anniversary', aid, 'upsert', payload);
        return payload;
      });
    });

    scope.patch('/api/v1/anniversaries/:id', async (req, reply) => {
      const aid = req.params.id;
      const b = req.body || {};
      if (b.title !== undefined && (typeof b.title !== 'string' || b.title.length > 128)) return reply.code(400).send({ error: 'invalid title' });
      if (b.date !== undefined && !isValidDate(b.date)) return reply.code(400).send({ error: 'invalid date' });
      const out = await tx(pool, req.couple.id, async (conn) => {
        const [rows] = await conn.query('SELECT id FROM anniversaries WHERE id=? AND couple_id=? FOR UPDATE', [aid, req.couple.id]);
        if (!rows.length) return fail(404, 'not found');
        await conn.query('UPDATE anniversaries SET title=COALESCE(?,title), date=COALESCE(?,date), repeat_yearly=COALESCE(?,repeat_yearly), remind=COALESCE(?,remind) WHERE id=? AND couple_id=?', [b.title || null, b.date || null, b.repeatYearly === undefined ? null : (b.repeatYearly ? 1 : 0), b.remind === undefined ? null : (b.remind ? 1 : 0), aid, req.couple.id]);
        const [sel] = await conn.query("SELECT id, title, DATE_FORMAT(date,'%Y-%m-%d') AS date, repeat_yearly, remind, created_at FROM anniversaries WHERE id=? AND couple_id=?", [aid, req.couple.id]);
        const payload = toClientAnniversary(sel[0]);
        await change(conn, req.couple.id, 'anniversary', aid, 'upsert', payload);
        return payload;
      });
      if (out && out.fail) return reply.code(out.status).send({ error: out.error });
      return out;
    });

    scope.delete('/api/v1/anniversaries/:id', async (req, reply) => {
      const aid = req.params.id;
      const out = await tx(pool, req.couple.id, async (conn) => {
        const [rows] = await conn.query('SELECT id FROM anniversaries WHERE id=? AND couple_id=? FOR UPDATE', [aid, req.couple.id]);
        if (!rows.length) return fail(404, 'not found');
        await conn.query('DELETE FROM anniversaries WHERE id=? AND couple_id=?', [aid, req.couple.id]);
        await change(conn, req.couple.id, 'anniversary', aid, 'delete', null);
        return { deleted: true };
      });
      if (out && out.fail) return reply.code(out.status).send({ error: out.error });
      return out;
    });

    scope.post('/api/v1/wishes', async (req) => {
      const b = req.body || {};
      const title = String(b.title || '愿望').slice(0, 128);
      const note = String(b.note || '').slice(0, 500);
      return tx(pool, req.couple.id, async (conn) => {
        const wid = id('wi');
        const now = Date.now();
        await conn.query("INSERT INTO wishes (id, couple_id, title, note, status, done_at, done_photo_id, created_by, is_deleted, created_at, updated_at) VALUES (?,?,?,?, 'wish', NULL, NULL, ?, 0, ?, ?)", [wid, req.couple.id, title, note, req.user.id, now, now]);
        const payload = { id: wid, title: title, note: note, status: 'wish', doneAt: null, donePhotoId: null, createdBy: req.user.id, isDeleted: false, createdAt: now, updatedAt: now };
        await change(conn, req.couple.id, 'wish', wid, 'upsert', payload);
        return payload;
      });
    });

    scope.post('/api/v1/wishes/:id/done', async (req, reply) => {
      const wid = req.params.id;
      const photoId = req.body && req.body.photoId ? String(req.body.photoId) : null;
      const out = await tx(pool, req.couple.id, async (conn) => {
        const [rows] = await conn.query('SELECT id FROM wishes WHERE id=? AND couple_id=? FOR UPDATE', [wid, req.couple.id]);
        if (!rows.length) return fail(404, 'not found');
        if (photoId) {
          const [ph] = await conn.query('SELECT id FROM photos WHERE id=? AND couple_id=?', [photoId, req.couple.id]);
          if (!ph.length) return fail(400, 'invalid photo');
        }
        const now = Date.now();
        await conn.query("UPDATE wishes SET status='done', done_at=?, done_photo_id=?, updated_at=? WHERE id=? AND couple_id=?", [now, photoId, now, wid, req.couple.id]);
        const [sel] = await conn.query('SELECT * FROM wishes WHERE id=? AND couple_id=?', [wid, req.couple.id]);
        const payload = toClientWish(sel[0] || { id: wid, title: '', note: '', status: 'done', done_at: now, done_photo_id: photoId, created_by: req.user.id, is_deleted: 0, created_at: now, updated_at: now });
        await change(conn, req.couple.id, 'wish', wid, 'upsert', payload);
        return payload;
      });
      if (out && out.fail) return reply.code(out.status).send({ error: out.error });
      return out;
    });

    scope.delete('/api/v1/wishes/:id', async (req, reply) => {
      const wid = req.params.id;
      const out = await tx(pool, req.couple.id, async (conn) => {
        const [rows] = await conn.query('SELECT id FROM wishes WHERE id=? AND couple_id=? FOR UPDATE', [wid, req.couple.id]);
        if (!rows.length) return fail(404, 'not found');
        await conn.query('UPDATE wishes SET is_deleted=1, updated_at=? WHERE id=? AND couple_id=?', [Date.now(), wid, req.couple.id]);
        await change(conn, req.couple.id, 'wish', wid, 'delete', null);
        return { deleted: true };
      });
      if (out && out.fail) return reply.code(out.status).send({ error: out.error });
      return out;
    });

    scope.post('/api/v1/checkins', async (req, reply) => {
      const b = req.body || {};
      if (!isValidDate(b.date)) return reply.code(400).send({ error: 'invalid date' });
      const note = String(b.note || '').slice(0, 200);
      const photoId = b.photoId ? String(b.photoId) : null;
      let out;
      try {
        out = await tx(pool, req.couple.id, async (conn) => {
          const [dup] = await conn.query('SELECT id FROM checkins WHERE couple_id=? AND user_id=? AND date=? FOR UPDATE', [req.couple.id, req.user.id, b.date]);
          if (dup.length) return fail(409, 'already checked in');
          if (photoId) {
            const [ph] = await conn.query('SELECT id FROM photos WHERE id=? AND couple_id=?', [photoId, req.couple.id]);
            if (!ph.length) return fail(400, 'invalid photo');
          }
          const cid = id('ck');
          const now = Date.now();
          await conn.query('INSERT INTO checkins (id, couple_id, user_id, date, note, photo_id, created_at) VALUES (?,?,?,?,?,?,?)', [cid, req.couple.id, req.user.id, b.date, note, photoId, now]);
          const payload = { id: cid, date: b.date, note: note, photoId: photoId, createdBy: req.user.id, createdAt: now };
          await change(conn, req.couple.id, 'checkin', cid, 'upsert', payload);
          return payload;
        });
      } catch (e) {
        if (e && e.code === 'ER_DUP_ENTRY') return reply.code(409).send({ error: 'already checked in' });
        throw e;
      }
      if (out && out.fail) return reply.code(out.status).send({ error: out.error });
      return out;
    });

    scope.get('/api/v1/checkins', async (req) => {
      if (!req.couple) return { checkins: [] };
      const month = String(req.query.month || '').slice(0, 7);
      const [rows] = await pool.query("SELECT id, user_id, DATE_FORMAT(date,'%Y-%m-%d') AS date, note, photo_id, created_at FROM checkins WHERE couple_id=? AND DATE_FORMAT(date,'%Y-%m')=? ORDER BY date ASC", [req.couple.id, month]);
      return { checkins: rows };
    });
  });
}

module.exports = {
  registerSocialRoutes,
  toClientAlbum,
  toClientComment,
  toClientAnniversary,
  toClientWish,
  toClientCheckin,
  isValidDate
};
