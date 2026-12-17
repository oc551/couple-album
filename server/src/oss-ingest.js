const { toClientPhoto } = require('./routes/photos.js');
const { isSafePhotoId } = require('./values.js');
const { lockCouple } = require('./locks.js');

const MEDIA_VALUES = ['image', 'gif', 'video'];

function strField(meta, key, max) {
  const v = meta[key];
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') throw new Error('bad meta ' + key);
  if (v.length > max) throw new Error('bad meta ' + key);
  return v;
}

function intField(value, name, fallback, min, max) {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('bad meta ' + name);
  const n = Math.round(value);
  if (n < min || n > max) throw new Error('bad meta ' + name);
  return n;
}

function coordField(value, name, limit) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < -limit || value > limit) throw new Error('bad meta ' + name);
  return value;
}

function normalizeMeta(meta, now) {
  const m = meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : {};
  const photoId = typeof m.id === 'string' ? m.id : '';
  if (!isSafePhotoId(photoId)) throw new Error('bad meta id');
  const albumId = strField(m, 'albumId', 40);
  const uploaderId = strField(m, 'uploaderId', 40);
  const caption = strField(m, 'caption', 500);
  const place = strField(m, 'place', 128);
  const city = strField(m, 'city', 64);
  const note = strField(m, 'note', 2000);
  let media = 'image';
  if (m.media !== undefined && m.media !== null && m.media !== '') {
    if (typeof m.media !== 'string' || MEDIA_VALUES.indexOf(m.media) < 0) throw new Error('bad meta media');
    media = m.media;
  }
  const width = intField(m.width, 'width', 0, 0, 100000);
  const height = intField(m.height, 'height', 0, 0, 100000);
  const duration = intField(m.duration, 'duration', 0, 0, 2147483647);
  const lat = coordField(m.lat, 'lat', 90);
  const lng = coordField(m.lng, 'lng', 180);
  let takenAt = now;
  if (m.takenAt !== undefined && m.takenAt !== null && m.takenAt !== 0) {
    if (typeof m.takenAt !== 'number' || !Number.isFinite(m.takenAt) || m.takenAt < 0 || m.takenAt > Number.MAX_SAFE_INTEGER) {
      throw new Error('bad meta takenAt');
    }
    takenAt = Math.round(m.takenAt);
  }
  let tags = [];
  if (m.tags !== undefined && m.tags !== null) {
    if (!Array.isArray(m.tags) || m.tags.length > 100) throw new Error('bad meta tags');
    for (let i = 0; i < m.tags.length; i++) {
      if (typeof m.tags[i] !== 'string' || m.tags[i].length > 200) throw new Error('bad meta tags');
    }
    tags = m.tags;
  }
  const tagsJson = JSON.stringify(tags);
  if (tagsJson.length > 65536) throw new Error('bad meta tags');
  let exifJson = null;
  if (m.exif !== undefined && m.exif !== null) {
    if (typeof m.exif !== 'object' || Array.isArray(m.exif)) throw new Error('bad meta exif');
    exifJson = JSON.stringify(m.exif);
    if (!exifJson || exifJson.length > 65536) throw new Error('bad meta exif');
  }
  return {
    photoId: photoId,
    albumId: albumId,
    uploaderId: uploaderId,
    caption: caption,
    place: place,
    city: city,
    note: note,
    media: media,
    width: width,
    height: height,
    duration: duration,
    lat: lat,
    lng: lng,
    takenAt: takenAt,
    tagsJson: tagsJson,
    exifJson: exifJson,
    favorite: m.favorite ? 1 : 0
  };
}

// 把拉取到落地的会话写入 DB：实体 + changes 同事务，pushed_ops 保证重投幂等（spec §14.7）。
async function applySession(pool, session, meta, written) {
  const s = session || {};
  const files = written || {};
  const now = Date.now();
  const coupleId = s.coupleId;
  if (typeof coupleId !== 'string' || !isSafePhotoId(coupleId)) throw new Error('bad couple id');
  const opId = s.opId;
  if (typeof opId !== 'string' || !opId || opId.length > 64) throw new Error('bad op id');
  const m = normalizeMeta(meta, now);
  const photoId = m.photoId;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await lockCouple(conn, coupleId);
    const [dup] = await conn.query('SELECT client_op_id FROM pushed_ops WHERE client_op_id=?', [opId]);
    if (dup.length) {
      await conn.rollback();
      return { skipped: true, reason: 'already-applied' };
    }
    const [purged] = await conn.query("SELECT seq FROM changes WHERE couple_id=? AND entity='photo' AND entity_id=? AND op='purge' LIMIT 1", [coupleId, photoId]);
    if (purged.length) {
      if (!s.checkOnly) {
        await conn.query('INSERT INTO pushed_ops (client_op_id, user_id, applied_at) VALUES (?,?,?)', [opId, m.uploaderId, now]);
      }
      await conn.commit();
      return { skipped: true, reason: 'purged' };
    }
    if (s.checkOnly) {
      await conn.rollback();
      return { skipped: false, pending: true };
    }
    const [owned] = await conn.query('SELECT couple_id FROM photos WHERE id=? FOR UPDATE', [photoId]);
    if (owned.length && owned[0].couple_id !== coupleId) {
      await conn.rollback();
      return { skipped: true, reason: 'other-couple' };
    }
    const origPath = files.orig || '';
    const compPath = files.comp || '';
    const thumbPath = files.thumb || '';
    const origStatus = origPath ? 'done' : 'pending';
    await conn.query(
      "INSERT INTO photos (id, couple_id, album_id, uploader_id, caption, taken_at, place, city, lat, lng, orig_path, comp_path, thumb_path, orig_status, width, height, exif, tags, note, favorite, is_deleted, deleted_at, revision, created_at, updated_at, media, duration, cipher_nonce, plain_sha256, oss_inbox_key, encrypted) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE caption=IF(couple_id=VALUES(couple_id), VALUES(caption), caption), taken_at=IF(couple_id=VALUES(couple_id), VALUES(taken_at), taken_at), place=IF(couple_id=VALUES(couple_id), VALUES(place), place), city=IF(couple_id=VALUES(couple_id), VALUES(city), city), lat=IF(couple_id=VALUES(couple_id), VALUES(lat), lat), lng=IF(couple_id=VALUES(couple_id), VALUES(lng), lng), comp_path=IF(couple_id=VALUES(couple_id), VALUES(comp_path), comp_path), thumb_path=IF(couple_id=VALUES(couple_id), VALUES(thumb_path), thumb_path), updated_at=IF(couple_id=VALUES(couple_id), VALUES(updated_at), updated_at), revision=IF(couple_id=VALUES(couple_id), revision+1, revision)",
      [
        photoId,
        coupleId,
        m.albumId,
        m.uploaderId,
        m.caption,
        m.takenAt,
        m.place,
        m.city,
        m.lat,
        m.lng,
        origPath,
        compPath,
        thumbPath,
        origStatus,
        m.width,
        m.height,
        m.exifJson,
        m.tagsJson,
        m.note,
        m.favorite,
        0,
        null,
        1,
        now,
        now,
        m.media,
        m.duration,
        s.nonces && s.nonces.comp ? Buffer.from(s.nonces.comp) : null,
        (s.hashes && s.hashes.comp) || null,
        '',
        1
      ]
    );
    const [rows] = await conn.query('SELECT * FROM photos WHERE id=? AND couple_id=? FOR UPDATE', [photoId, coupleId]);
    if (!rows.length) {
      await conn.rollback();
      return { skipped: true, reason: 'other-couple' };
    }
    const photo = toClientPhoto(rows[0]);
    const [ins] = await conn.query('INSERT INTO changes (couple_id, entity, entity_id, op, payload, created_at) VALUES (?,?,?,?,?,?)', [coupleId, 'photo', photoId, 'upsert', JSON.stringify(photo), now]);
    await conn.query('INSERT INTO pushed_ops (client_op_id, user_id, applied_at) VALUES (?,?,?)', [opId, m.uploaderId, now]);
    await conn.commit();
    return { skipped: false, seq: ins.insertId };
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

module.exports = { applySession };
