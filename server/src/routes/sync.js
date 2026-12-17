const fs = require('fs');
const path = require('path');
const { toClientPhoto, remoteUrlsFor } = require('./photos.js');
const { toClientAlbum, toClientComment, toClientAnniversary, toClientWish, toClientCheckin, isValidDate } = require('./social.js');
const { numOrNull, numOr, isSafePhotoId, origStatusOr } = require('../values.js');
const { lockCouple } = require('../locks.js');

// 只有这些 meta 字段跨设备共享；token/serverUrl 等设备本地配置永不入 changes
const SHARED_META = ['bgId', 'togetherSince', 'profiles'];
const MAX_PROFILE_KEYS = 8;
const PROFILE_KEY_RE = /^[A-Za-z0-9_-]{1,40}$/;
const PROFILE_MAX_NAME = 40;
const PROFILE_MAX_AVATAR = 512;
const UNSAFE_PROFILE_KEYS = ['__proto__', 'prototype', 'constructor'];
const VALID_ENTITIES = ['photo', 'album', 'comment', 'like', 'anniversary', 'wish', 'checkin', 'meta'];
const VALID_OPS = ['upsert', 'delete', 'purge'];
const FATAL_DB_CODES = [
  'PROTOCOL_CONNECTION_LOST',
  'PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR',
  'PROTOCOL_ENQUEUE_AFTER_QUIT',
  'ECONNRESET',
  'ECONNREFUSED',
  'EPIPE',
  'ETIMEDOUT',
  'ER_SERVER_SHUTDOWN',
  'ER_CONNECTION_KILLED'
];

function isHttpAvatar(v) {
  return typeof v === 'string' && v.length <= PROFILE_MAX_AVATAR && /^https?:\/\/[^\s]+$/i.test(v);
}

// 严格校验共享昵称映射：plain object、最多 8 个安全 id 键、值只留 name(≤40) 与 http(s) avatar(≤512)
function sanitizeProfiles(raw) {
  if (!isPlainObject(raw) || Array.isArray(raw)) return null;
  const keys = Object.keys(raw);
  if (keys.length > MAX_PROFILE_KEYS) return null;
  const out = {};
  keys.forEach((key) => {
    if (UNSAFE_PROFILE_KEYS.indexOf(key) >= 0 || !PROFILE_KEY_RE.test(key)) return;
    const val = raw[key];
    if (!isPlainObject(val) || Array.isArray(val)) return;
    const entry = {};
    if (typeof val.name === 'string') {
      const name = val.name.trim();
      if (name && name.length <= PROFILE_MAX_NAME) entry.name = name;
    }
    if (isHttpAvatar(val.avatar)) entry.avatar = val.avatar;
    if (Object.keys(entry).length) out[key] = entry;
  });
  return out;
}

function pickSharedMeta(payload) {
  const src = isPlainObject(payload) ? payload : {};
  const out = {};
  if (typeof src.bgId === 'string' && src.bgId && src.bgId.length <= 32) out.bgId = src.bgId;
  if (isValidDate(src.togetherSince)) out.togetherSince = src.togetherSince;
  if (src.profiles !== undefined) {
    const profiles = sanitizeProfiles(src.profiles);
    if (profiles && Object.keys(profiles).length) out.profiles = profiles;
  }
  return Object.keys(out).length ? out : null;
}

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function isFatalDbError(e) {
  if (!e) return false;
  if (e.fatal) return true;
  return FATAL_DB_CODES.indexOf(e.code) >= 0;
}

function validateOp(op) {
  if (!isPlainObject(op)) return 'invalid_op';
  if (typeof op.opId !== 'string' || !op.opId || op.opId.length > 64) return 'invalid_op';
  if (VALID_ENTITIES.indexOf(op.entity) < 0) return 'invalid_op';
  if (VALID_OPS.indexOf(op.op) < 0) return 'invalid_op';
  if (op.entity === 'meta') return null;
  const opId = op.id === undefined || op.id === null ? '' : String(op.id);
  const data = isPlainObject(op.payload) ? op.payload : {};
  if (op.entity === 'photo') {
    if (op.op === 'upsert') {
      const pid = data.id === undefined || data.id === null ? '' : String(data.id);
      if (!isSafePhotoId(pid) || !opId || pid !== opId) return 'invalid_op';
      return null;
    }
    return opId ? null : 'invalid_op';
  }
  if (op.entity === 'like') {
    if (op.op === 'purge') return 'invalid_op';
    const photoId = data.photoId || opId.split(':')[0] || '';
    return photoId ? null : 'invalid_op';
  }
  if (op.op === 'purge') return 'invalid_op';
  if (op.op === 'delete') return opId ? null : 'invalid_op';
  if (!isPlainObject(op.payload)) return 'invalid_op';
  const pid = data.id === undefined || data.id === null ? '' : String(data.id);
  if (!opId && !pid) return 'invalid_op';
  if (opId && pid && opId !== pid) return 'invalid_op';
  return null;
}

async function ownedByOtherCouple(conn, table, rowId, coupleId) {
  const [rows] = await conn.query('SELECT couple_id FROM ' + table + ' WHERE id=? FOR UPDATE', [rowId]);
  return !!(rows[0] && rows[0].couple_id !== coupleId);
}

async function photoOwnedByCouple(conn, photoId, coupleId) {
  if (!photoId) return false;
  const [rows] = await conn.query('SELECT id FROM photos WHERE id=? AND couple_id=? LIMIT 1', [photoId, coupleId]);
  return rows.length > 0;
}

async function applyOp(conn, coupleId, op, ctx) {
  const entity = op.entity;
  const data = isPlainObject(op.payload) ? op.payload : {};
  const now = Date.now();
  const userId = ctx && ctx.userId;
  if (entity === 'photo') {
    if (op.op === 'delete') {
      await conn.query('UPDATE photos SET is_deleted=1, deleted_at=?, updated_at=?, revision=revision+1 WHERE id=? AND couple_id=?', [now, now, op.id, coupleId]);
      return {};
    }
    if (op.op === 'purge') {
      const photoId = String(op.id);
      const [rows] = await conn.query('SELECT orig_path, comp_path, thumb_path FROM photos WHERE id=? AND couple_id=? FOR UPDATE', [photoId, coupleId]);
      if (!rows.length) return { skipped: true };
      await conn.query('DELETE FROM photos WHERE id=? AND couple_id=?', [photoId, coupleId]);
      await conn.query('DELETE FROM likes WHERE photo_id=?', [photoId]);
      await conn.query('DELETE FROM comments WHERE photo_id=? AND couple_id=?', [photoId, coupleId]);
      await conn.query('DELETE FROM upload_sessions WHERE photo_id=?', [photoId]);
      // 不留悬空引用：愿望完成照、打卡照、相册封面一律置空
      await conn.query('UPDATE wishes SET done_photo_id=NULL, updated_at=? WHERE done_photo_id=? AND couple_id=?', [now, photoId, coupleId]);
      await conn.query('UPDATE checkins SET photo_id=NULL WHERE photo_id=? AND couple_id=?', [photoId, coupleId]);
      await conn.query('UPDATE albums SET cover_id=NULL WHERE cover_id=? AND couple_id=?', [photoId, coupleId]);
      if (ctx && ctx.purged) ctx.purged.add(photoId);
      const files = [];
      ['orig_path', 'comp_path', 'thumb_path'].forEach((k) => {
        // 旧 OSS 行存过双前缀 photos/photos/…；统一剥一层再拼，两边口径一致
        if (rows[0][k]) files.push(path.join('photos', String(rows[0][k]).replace(/^photos[\\/]/, '')));
      });
      return { purgeFiles: files };
    }
    const photoId = String(data.id);
    // ctx.purged 由整批预取 + 本批 purge 累积，避免每条 op 都查一次 changes
    if (ctx && ctx.purged && ctx.purged.has(photoId)) return { skipped: true };
    if (!ctx || !ctx.purged) {
      const [purged] = await conn.query("SELECT seq FROM changes WHERE couple_id=? AND entity='photo' AND entity_id=? AND op='purge' LIMIT 1", [coupleId, photoId]);
      if (purged.length) return { skipped: true };
    }
    if (await ownedByOtherCouple(conn, 'photos', photoId, coupleId)) return { skipped: true };
    await conn.query(
      "INSERT INTO photos (id, couple_id, album_id, uploader_id, caption, taken_at, place, city, lat, lng, orig_path, comp_path, thumb_path, orig_status, width, height, exif, tags, note, favorite, is_deleted, deleted_at, revision, created_at, updated_at, media, duration) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE album_id=VALUES(album_id), caption=VALUES(caption), taken_at=VALUES(taken_at), place=VALUES(place), city=VALUES(city), lat=VALUES(lat), lng=VALUES(lng), width=VALUES(width), height=VALUES(height), media=VALUES(media), duration=VALUES(duration), note=VALUES(note), favorite=VALUES(favorite), tags=VALUES(tags), is_deleted=VALUES(is_deleted), deleted_at=VALUES(deleted_at), orig_status=IF(orig_status='done','done',VALUES(orig_status)), revision=revision+1, updated_at=VALUES(updated_at)",
      [photoId, coupleId, data.albumId || '', userId || '', data.caption || '', data.takenAt || now, data.place || '', data.city || '', numOrNull(data.lat), numOrNull(data.lng), '', '', '', origStatusOr(data.origStatus, 'pending'), data.width || 0, data.height || 0, data.exif ? JSON.stringify(data.exif) : null, JSON.stringify(data.tags || []), data.note || '', data.favorite ? 1 : 0, data.isDeleted ? 1 : 0, data.deletedAt || null, data.revision || 1, data.createdAt || now, data.updatedAt || now, data.media || 'image', data.duration || 0]
    );
    return {};
  }
  if (entity === 'album') {
    if (op.op === 'delete') {
      await conn.query('UPDATE albums SET is_deleted=1, updated_at=? WHERE id=? AND couple_id=?', [now, op.id, coupleId]);
      await conn.query('UPDATE photos SET is_deleted=1, deleted_at=?, updated_at=?, revision=revision+1 WHERE album_id=? AND couple_id=? AND is_deleted=0', [now, now, op.id, coupleId]);
      return {};
    }
    const albumId = String(op.id || data.id);
    if (await ownedByOtherCouple(conn, 'albums', albumId, coupleId)) return { skipped: true };
    await conn.query(
      'INSERT INTO albums (id, couple_id, title, cover_id, sort, on_rope, is_deleted, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE title=VALUES(title), cover_id=VALUES(cover_id), sort=VALUES(sort), on_rope=VALUES(on_rope), is_deleted=VALUES(is_deleted), updated_at=VALUES(updated_at)',
      [albumId, coupleId, data.title || '', data.coverId || null, numOr(data.order, 0.5), data.onRope === false ? 0 : 1, data.isDeleted ? 1 : 0, data.createdAt || now, data.updatedAt || now]
    );
    const [rows] = await conn.query('SELECT * FROM albums WHERE id=? AND couple_id=?', [albumId, coupleId]);
    const payload = rows[0] ? toClientAlbum(rows[0]) : { id: albumId, title: data.title || '', coverId: data.coverId || null, order: numOr(data.order, 0.5), onRope: data.onRope !== false, isDeleted: !!data.isDeleted, createdAt: data.createdAt || now, updatedAt: data.updatedAt || now };
    return { entityId: albumId, changePayload: payload };
  }
  if (entity === 'comment') {
    if (op.op === 'delete') {
      await conn.query('UPDATE comments SET is_deleted=1 WHERE id=? AND couple_id=?', [op.id, coupleId]);
      return {};
    }
    const commentId = String(op.id || data.id);
    if (await ownedByOtherCouple(conn, 'comments', commentId, coupleId)) return { skipped: true };
    const photoId = String(data.photoId || '');
    if (!photoId || !(await photoOwnedByCouple(conn, photoId, coupleId))) return { skipped: true };
    const body = String(data.body || '').slice(0, 500);
    const createdAt = typeof data.createdAt === 'number' && Number.isFinite(data.createdAt) ? data.createdAt : now;
    await conn.query(
      'INSERT INTO comments (id, couple_id, photo_id, user_id, body, is_deleted, created_at) VALUES (?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE body=VALUES(body), is_deleted=VALUES(is_deleted)',
      [commentId, coupleId, photoId, userId || '', body, data.isDeleted ? 1 : 0, createdAt]
    );
    const [rows] = await conn.query('SELECT * FROM comments WHERE id=? AND couple_id=?', [commentId, coupleId]);
    const payload = rows[0] ? toClientComment(rows[0]) : { id: commentId, photoId: photoId, authorId: userId || '', body: body, isDeleted: !!data.isDeleted, createdAt: createdAt };
    if (typeof data.authorName === 'string' && data.authorName) payload.authorName = data.authorName.slice(0, 64);
    return { entityId: commentId, changePayload: payload };
  }
  if (entity === 'like') {
    const [idPhoto] = String(op.id || '').split(':');
    const photoId = String(data.photoId || idPhoto || '');
    if (!photoId || !userId) return { skipped: true };
    if (!(await photoOwnedByCouple(conn, photoId, coupleId))) return { skipped: true };
    if (op.op === 'delete') {
      await conn.query('DELETE FROM likes WHERE photo_id=? AND user_id=?', [photoId, userId]);
    } else {
      await conn.query('INSERT INTO likes (photo_id, user_id, created_at) VALUES (?,?,?) ON DUPLICATE KEY UPDATE created_at=created_at', [photoId, userId, now]);
    }
    return { entityId: photoId + ':' + userId, changePayload: { photoId: photoId, userId: userId } };
  }
  if (entity === 'anniversary') {
    if (op.op === 'delete') {
      await conn.query('DELETE FROM anniversaries WHERE id=? AND couple_id=?', [op.id, coupleId]);
      return {};
    }
    const anniversaryId = String(op.id || data.id);
    if (await ownedByOtherCouple(conn, 'anniversaries', anniversaryId, coupleId)) return { skipped: true };
    const date = isValidDate(data.date) ? data.date : new Date(now).toISOString().slice(0, 10);
    const title = String(data.title || '纪念日').slice(0, 128);
    const repeatYearly = data.repeatYearly !== false;
    const remind = !!data.remind;
    const createdAt = typeof data.createdAt === 'number' && Number.isFinite(data.createdAt) ? data.createdAt : now;
    await conn.query(
      'INSERT INTO anniversaries (id, couple_id, title, date, repeat_yearly, remind, created_at) VALUES (?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE title=VALUES(title), date=VALUES(date), repeat_yearly=VALUES(repeat_yearly), remind=VALUES(remind)',
      [anniversaryId, coupleId, title, date, repeatYearly ? 1 : 0, remind ? 1 : 0, createdAt]
    );
    const [rows] = await conn.query("SELECT id, title, DATE_FORMAT(date,'%Y-%m-%d') AS date, repeat_yearly, remind, created_at FROM anniversaries WHERE id=? AND couple_id=?", [anniversaryId, coupleId]);
    const payload = rows[0] ? toClientAnniversary(rows[0]) : { id: anniversaryId, title: title, date: date, repeatYearly: repeatYearly, remind: remind, createdAt: createdAt };
    return { entityId: anniversaryId, changePayload: payload };
  }
  if (entity === 'wish') {
    if (op.op === 'delete') {
      await conn.query('UPDATE wishes SET is_deleted=1, updated_at=? WHERE id=? AND couple_id=?', [now, op.id, coupleId]);
      return {};
    }
    const wishId = String(op.id || data.id);
    if (await ownedByOtherCouple(conn, 'wishes', wishId, coupleId)) return { skipped: true };
    const title = String(data.title || '愿望').slice(0, 128);
    const note = String(data.note || '').slice(0, 500);
    const status = data.status === 'done' ? 'done' : 'wish';
    let donePhotoId = data.donePhotoId || null;
    if (donePhotoId && !(await photoOwnedByCouple(conn, String(donePhotoId), coupleId))) donePhotoId = null;
    const createdAt = typeof data.createdAt === 'number' && Number.isFinite(data.createdAt) ? data.createdAt : now;
    const updatedAt = typeof data.updatedAt === 'number' && Number.isFinite(data.updatedAt) ? data.updatedAt : now;
    await conn.query(
      'INSERT INTO wishes (id, couple_id, title, note, status, done_at, done_photo_id, created_by, is_deleted, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE title=VALUES(title), note=VALUES(note), status=VALUES(status), done_at=VALUES(done_at), done_photo_id=VALUES(done_photo_id), is_deleted=VALUES(is_deleted), updated_at=VALUES(updated_at)',
      [wishId, coupleId, title, note, status, numOrNull(data.doneAt), donePhotoId, userId || '', data.isDeleted ? 1 : 0, createdAt, updatedAt]
    );
    const [rows] = await conn.query('SELECT * FROM wishes WHERE id=? AND couple_id=?', [wishId, coupleId]);
    const payload = rows[0] ? toClientWish(rows[0]) : { id: wishId, title: title, note: note, status: status, doneAt: numOrNull(data.doneAt), donePhotoId: donePhotoId, createdBy: userId || '', isDeleted: !!data.isDeleted, createdAt: createdAt, updatedAt: updatedAt };
    return { entityId: wishId, changePayload: payload };
  }
  if (entity === 'checkin') {
    if (op.op === 'delete') {
      await conn.query('DELETE FROM checkins WHERE id=? AND couple_id=?', [op.id, coupleId]);
      return {};
    }
    const requestedId = String(op.id || data.id);
    const date = isValidDate(data.date) ? data.date : new Date(now).toISOString().slice(0, 10);
    const note = String(data.note || '').slice(0, 200);
    let photoId = data.photoId || null;
    if (photoId && !(await photoOwnedByCouple(conn, String(photoId), coupleId))) photoId = null;
    const createdAt = typeof data.createdAt === 'number' && Number.isFinite(data.createdAt) ? data.createdAt : now;
    // 同人同日唯一键：先查既有行复用其 id，不能带新 id 触发 ON DUP 后广播新 id
    const [byDate] = await conn.query('SELECT id FROM checkins WHERE couple_id=? AND user_id=? AND date=? FOR UPDATE', [coupleId, userId || '', date]);
    let existingId = byDate[0] ? String(byDate[0].id) : '';
    if (!existingId) {
      if (await ownedByOtherCouple(conn, 'checkins', requestedId, coupleId)) return { skipped: true };
      const [byId] = await conn.query('SELECT id FROM checkins WHERE id=? FOR UPDATE', [requestedId]);
      if (byId[0]) existingId = requestedId;
    }
    const checkinId = existingId || requestedId;
    if (existingId) {
      await conn.query('UPDATE checkins SET note=?, photo_id=? WHERE id=? AND couple_id=?', [note, photoId, checkinId, coupleId]);
    } else {
      await conn.query('INSERT INTO checkins (id, couple_id, user_id, date, note, photo_id, created_at) VALUES (?,?,?,?,?,?,?)', [checkinId, coupleId, userId || '', date, note, photoId, createdAt]);
    }
    const [rows] = await conn.query("SELECT id, user_id, DATE_FORMAT(date,'%Y-%m-%d') AS date, note, photo_id, created_at FROM checkins WHERE id=? AND couple_id=?", [checkinId, coupleId]);
    const payload = rows[0] ? toClientCheckin(rows[0]) : { id: checkinId, date: date, note: note, photoId: photoId, createdBy: userId || '', createdAt: createdAt };
    return { entityId: checkinId, changePayload: payload };
  }
  return {};
}

function registerSyncRoutes(app, { pool, config }) {
  app.post('/api/v1/sync/push', { preHandler: app.authenticate }, async (req, reply) => {
    if (!req.couple) return reply.code(409).send({ error: 'couple required' });
    const rawOps = req.body ? req.body.ops : undefined;
    if (!Array.isArray(rawOps)) return reply.code(400).send({ error: 'ops required' });
    const validated = rawOps.map((op) => ({ op: op, error: validateOp(op) }));
    const validOps = validated.filter((v) => !v.error).map((v) => v.op);
    const results = [];
    // 整批预取：已应用 opId + 已 purge 的照片 id，避免逐条 SELECT
    const opIds = validOps.map((o) => o.opId);
    const photoIds = validOps.filter((o) => o.entity === 'photo' && o.op === 'upsert' && o.payload && o.payload.id).map((o) => String(o.payload.id));
    const seenOps = new Set();
    const purged = new Set();
    if (opIds.length) {
      const [dupRows] = await pool.query('SELECT client_op_id FROM pushed_ops WHERE client_op_id IN (?)', [opIds]);
      dupRows.forEach((r) => seenOps.add(r.client_op_id));
    }
    if (photoIds.length) {
      const [purgedRows] = await pool.query("SELECT DISTINCT entity_id FROM changes WHERE couple_id=? AND entity='photo' AND op='purge' AND entity_id IN (?)", [req.couple.id, photoIds]);
      purgedRows.forEach((r) => purged.add(String(r.entity_id)));
    }
    const ctx = { purged: purged, userId: req.user && req.user.id };
    // 整批共用一个连接：每条 op 仍是独立事务（毒丸隔离不变），省掉逐条借还连接的开销
    const conn = await pool.getConnection();
    try {
      for (const item of validated) {
        const op = item.op;
        if (item.error) {
          const badOpId = isPlainObject(op) && typeof op.opId === 'string' ? op.opId : null;
          results.push({ opId: badOpId, error: item.error });
          continue;
        }
        const sharedMeta = op.entity === 'meta' ? pickSharedMeta(op.payload) : null;
        if (op.entity === 'meta' && !sharedMeta) {
          results.push({ opId: op.opId, skipped: true });
          continue;
        }
        try {
          await conn.beginTransaction();
          await lockCouple(conn, req.couple.id);
          if (seenOps.has(op.opId)) {
            await conn.rollback();
            results.push({ opId: op.opId, dup: true });
            continue;
          }
          const outcome = (await applyOp(conn, req.couple.id, op, ctx)) || {};
          try {
            await conn.query('INSERT INTO pushed_ops (client_op_id, user_id, applied_at) VALUES (?,?,?)', [op.opId, req.user.id, Date.now()]);
          } catch (e) {
            // 只有 pushed_ops 主键冲突算重复投递；业务唯一键冲突必须走失败臂
            if (e && e.code === 'ER_DUP_ENTRY') {
              await conn.rollback();
              results.push({ opId: op.opId, dup: true });
              continue;
            }
            throw e;
          }
          if (outcome.skipped) {
            await conn.commit();
            seenOps.add(op.opId);
            results.push({ opId: op.opId, skipped: true });
            continue;
          }
          const changeOp = op.op === 'delete' || op.op === 'purge' ? op.op : 'upsert';
          const entityId = outcome.entityId !== undefined ? String(outcome.entityId) : String(op.id);
          let payload;
          if (op.entity === 'meta') payload = sharedMeta;
          else if (outcome.changePayload !== undefined) payload = outcome.changePayload;
          else payload = op.payload || null;
          if (op.entity === 'photo' && changeOp === 'upsert') {
            const [rows] = await conn.query('SELECT * FROM photos WHERE id=? AND couple_id=?', [entityId, req.couple.id]);
            if (rows[0]) payload = toClientPhoto(rows[0]);
          }
          const [ins] = await conn.query('INSERT INTO changes (couple_id, entity, entity_id, op, payload, created_at) VALUES (?,?,?,?,?,?)', [req.couple.id, op.entity, entityId, changeOp, payload ? JSON.stringify(payload) : null, Date.now()]);
          await conn.commit();
          seenOps.add(op.opId);
          if (outcome.purgeFiles) {
            outcome.purgeFiles.forEach((rel) => {
              try {
                fs.unlinkSync(path.join(config.storageRoot, rel));
              } catch (e) {
                if (e.code !== 'ENOENT') console.error('[purge] failed to remove ' + rel + ': ' + e.message);
              }
            });
          }
          results.push({ opId: op.opId, seq: ins.insertId });
        } catch (e) {
          try {
            await conn.rollback();
          } catch (e2) {}
          if (op.op === 'purge') ctx.purged.delete(String(op.id));
          if (isFatalDbError(e)) throw e;
          // 单条 op 失败隔离：整批 500 会让客户端无限重放同一批，把毒丸挡在这一条上
          results.push({ opId: op.opId, error: (e && e.code) || 'apply_failed' });
        }
      }
    } finally {
      try {
        conn.release();
      } catch (e) {}
    }
    return { results: results };
  });

  app.get('/api/v1/sync/changes', { preHandler: app.authenticate }, async (req) => {
    if (!req.couple) return { changes: [] };
    const rawSince = Number(req.query && req.query.since);
    const since = Number.isFinite(rawSince) && rawSince > 0 ? Math.floor(rawSince) : 0;
    const rawLimit = req.query && req.query.limit;
    const parsedLimit = Number(rawLimit);
    const limit = rawLimit !== undefined && rawLimit !== '' && Number.isFinite(parsedLimit) ? Math.min(Math.max(Math.floor(parsedLimit), 1), 500) : 500;
    const [rows] = await pool.query('SELECT seq, entity, entity_id, op, payload, created_at FROM changes WHERE couple_id=? AND seq>? ORDER BY seq ASC LIMIT ?', [req.couple.id, since, limit]);
    return {
      changes: rows.map((r) => {
        let payload = r.payload ? (typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload) : null;
        if (r.entity === 'meta') payload = pickSharedMeta(payload);
        if (r.entity === 'photo' && r.op === 'upsert' && payload) payload.remoteUrls = remoteUrlsFor(payload, config);
        return {
          seq: r.seq,
          entity: r.entity,
          id: r.entity_id,
          op: r.op,
          payload: payload
        };
      })
    };
  });
}

module.exports = { registerSyncRoutes, pickSharedMeta, sanitizeProfiles, SHARED_META };
