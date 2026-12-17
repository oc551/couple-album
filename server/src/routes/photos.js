const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { id } = require('../ids.js');
const { signUrl, verifyUrl, safeJoin, contentType } = require('../files.js');
const { checkImage } = require('../moderation.js');
const { isSafePhotoId, origStatusOr } = require('../values.js');
const { lockCouple } = require('../locks.js');

const THUMB_MAX = 960;
const THUMB_QUALITY = 0.9;
const THUMB_LIMIT = 512 * 1024;
const COMP_LIMIT = 3 * 1024 * 1024;
const GIF_LIMIT = 8 * 1024 * 1024;
const VIDEO_LIMIT = 50 * 1024 * 1024;
const POSTER_LIMIT = 2 * 1024 * 1024;
const ORIG_LIMIT = 50 * 1024 * 1024;
const PHOTO_ID_RE = /^ph-[A-Za-z0-9-]{1,37}$/;
const FILE_KINDS = ['orig', 'comp', 'thumb'];

const MEDIA_EXT = Object.freeze({
  image: Object.freeze(['jpg']),
  gif: Object.freeze(['gif']),
  video: Object.freeze(['mp4', 'mov', 'm4v', '3gp', 'webm'])
});
const COMP_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'mp4', 'mov', 'm4v', '3gp', 'webm'];

function ensureDirs(root) {
  ['orig', 'comp', 'thumb'].forEach((k) => fs.mkdirSync(path.join(root, 'photos', k), { recursive: true }));
}

function fileNameFor(kind, photoId, ext) {
  if (kind === 'orig') return photoId + '.orig';
  return photoId + '.' + (ext || 'jpg');
}

function resolvePhotoFile(root, kind, photoId) {
  const exts = kind === 'comp' ? COMP_EXTS : kind === 'thumb' ? ['jpg'] : ['orig'];
  for (let i = 0; i < exts.length; i++) {
    const file = safeJoin(root, kind, fileNameFor(kind, photoId, exts[i]));
    if (file && fs.existsSync(file)) return file;
  }
  return null;
}

function extOfFile(rel) {
  const m = String(rel || '').match(/\.([a-z0-9]+)$/i);
  return m ? m[1].toLowerCase() : '';
}

function parseJson(raw, fallback) {
  try {
    // MySQL8 + mysql2 会把 JSON 列直接反序列化成对象/数组
    if (raw && typeof raw === 'object') return raw;
    return raw ? JSON.parse(raw) : fallback;
  } catch (e) {
    return fallback;
  }
}

function toClientPhoto(row) {
  return {
    id: row.id,
    albumId: row.album_id || '',
    path: '',
    thumb: '',
    width: row.width || 0,
    height: row.height || 0,
    media: row.media || 'image',
    duration: row.duration || 0,
    compExt: extOfFile(row.comp_path),
    origStatus: row.orig_status || 'pending',
    origPath: '',
    caption: row.caption || '',
    takenAt: row.taken_at,
    place: row.place || '',
    city: row.city || '',
    lat: row.lat === null || row.lat === undefined ? null : Number(row.lat),
    lng: row.lng === null || row.lng === undefined ? null : Number(row.lng),
    tags: parseJson(row.tags, []),
    note: row.note || '',
    favorite: !!row.favorite,
    uploaderId: row.uploader_id,
    isDeleted: !!row.is_deleted,
    deletedAt: row.deleted_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    hasComp: !!row.comp_path,
    hasThumb: !!row.thumb_path
  };
}

function fileUrl(config, kind, photoId) {
  const exp = Date.now() + 300000;
  const sig = signUrl(config.fileSigSecret, kind, photoId, exp).sig;
  return '/files/' + kind + '/' + encodeURIComponent(photoId) + '?exp=' + exp + '&sig=' + sig;
}

function remoteUrlsFor(photo, config) {
  const urls = {};
  if (photo.hasComp) urls.comp = fileUrl(config, 'comp', photo.id);
  if (photo.hasThumb) urls.thumb = fileUrl(config, 'thumb', photo.id);
  if (photo.origStatus === 'done') urls.orig = fileUrl(config, 'orig', photo.id);
  return urls;
}

async function makeThumb(buffer) {
  let quality = THUMB_QUALITY * 100;
  while (quality >= 70) {
    const out = await sharp(buffer)
      .rotate()
      .resize({ width: THUMB_MAX, height: THUMB_MAX, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: quality })
      .toBuffer();
    if (out.length <= THUMB_LIMIT) return out;
    quality -= 10;
  }
  return null;
}

// 相册分页：keyset 游标 (taken_at, id)，同毫秒照片不会在页边界被跳过；兼容旧纯数字游标
function parsePhotoCursor(raw) {
  const text = String(raw || '').trim();
  if (!text) return { takenAt: 0, id: '' };
  const cut = text.indexOf(':');
  const takenAt = Number(cut >= 0 ? text.slice(0, cut) : text);
  if (!Number.isFinite(takenAt) || takenAt <= 0) return { takenAt: 0, id: '' };
  return { takenAt: takenAt, id: cut >= 0 ? text.slice(cut + 1) : '' };
}

function boundedString(value, max) {
  if (value === undefined || value === null) return { ok: true, value: '' };
  if (typeof value !== 'string' || value.length > max) return { ok: false };
  return { ok: true, value: value };
}

function boundedNumber(value, min, max, def, integer) {
  if (value === undefined || value === null) return { ok: true, value: def };
  if (typeof value !== 'number' || !Number.isFinite(value)) return { ok: false };
  if (integer && !Number.isInteger(value)) return { ok: false };
  if (value < min || value > max) return { ok: false };
  return { ok: true, value: value };
}

function validTags(value) {
  if (value === undefined || value === null) return { ok: true, value: [] };
  if (!Array.isArray(value) || value.length > 100) return { ok: false };
  for (let i = 0; i < value.length; i++) {
    if (typeof value[i] !== 'string' || value[i].length > 200) return { ok: false };
  }
  let json = null;
  try {
    json = JSON.stringify(value);
  } catch (e) {
    return { ok: false };
  }
  if (json.length > 65536) return { ok: false };
  return { ok: true, value: value };
}

function validExif(value) {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== 'object' || Array.isArray(value)) return { ok: false };
  let json = null;
  try {
    json = JSON.stringify(value);
  } catch (e) {
    return { ok: false };
  }
  if (!json || json.length > 65536) return { ok: false };
  return { ok: true, value: json };
}

function normalizeUploadMeta(raw, now) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, status: 400, error: 'meta required' };
  const metaRaw = raw.media === undefined || raw.media === null || raw.media === '' ? 'image' : raw.media;
  if (typeof metaRaw !== 'string' || !Object.prototype.hasOwnProperty.call(MEDIA_EXT, metaRaw)) {
    return { ok: false, status: 415, error: 'unsupported media' };
  }
  const media = metaRaw;
  let ext = 'jpg';
  if (media !== 'image') {
    if (typeof raw.ext !== 'string') return { ok: false, status: 400, error: 'bad ext' };
    ext = raw.ext.toLowerCase();
    if (MEDIA_EXT[media].indexOf(ext) < 0) return { ok: false, status: 400, error: 'bad ext' };
  }
  let photoId;
  if (raw.id === undefined || raw.id === null || raw.id === '') photoId = id('ph');
  else if (typeof raw.id !== 'string') return { ok: false, status: 400, error: 'bad photo id' };
  else photoId = raw.id;
  if (!isSafePhotoId(photoId) || !PHOTO_ID_RE.test(photoId)) return { ok: false, status: 400, error: 'bad photo id' };

  const albumId = boundedString(raw.albumId, 40);
  const caption = boundedString(raw.caption, 500);
  const place = boundedString(raw.place, 128);
  const city = boundedString(raw.city, 64);
  const note = boundedString(raw.note, 2000);
  if (!albumId.ok) return { ok: false, status: 400, error: 'bad albumId' };
  if (!caption.ok) return { ok: false, status: 400, error: 'bad caption' };
  if (!place.ok) return { ok: false, status: 400, error: 'bad place' };
  if (!city.ok) return { ok: false, status: 400, error: 'bad city' };
  if (!note.ok) return { ok: false, status: 400, error: 'bad note' };

  const width = boundedNumber(raw.width, 0, 100000, 0, true);
  const height = boundedNumber(raw.height, 0, 100000, 0, true);
  const duration = boundedNumber(raw.duration, 0, 2147483647, 0, false);
  const lat = boundedNumber(raw.lat, -90, 90, null, false);
  const lng = boundedNumber(raw.lng, -180, 180, null, false);
  let takenAt = { ok: true, value: now };
  if (raw.takenAt !== undefined && raw.takenAt !== null && raw.takenAt !== 0) {
    takenAt = boundedNumber(raw.takenAt, 1, Number.MAX_SAFE_INTEGER, now, true);
  }
  if (!width.ok) return { ok: false, status: 400, error: 'bad width' };
  if (!height.ok) return { ok: false, status: 400, error: 'bad height' };
  if (!duration.ok) return { ok: false, status: 400, error: 'bad duration' };
  if (!lat.ok) return { ok: false, status: 400, error: 'bad lat' };
  if (!lng.ok) return { ok: false, status: 400, error: 'bad lng' };
  if (!takenAt.ok) return { ok: false, status: 400, error: 'bad takenAt' };

  const tags = validTags(raw.tags);
  const exif = validExif(raw.exif);
  if (!tags.ok) return { ok: false, status: 400, error: 'bad tags' };
  if (!exif.ok) return { ok: false, status: 400, error: 'bad exif' };

  let origStatus = 'pending';
  if (raw.origStatus !== undefined && raw.origStatus !== null && raw.origStatus !== '') {
    const checked = origStatusOr(raw.origStatus, null);
    if (!checked) return { ok: false, status: 400, error: 'bad origStatus' };
    origStatus = checked;
  }

  return {
    ok: true,
    value: {
      photoId: photoId,
      media: media,
      ext: ext,
      albumId: albumId.value,
      caption: caption.value,
      place: place.value,
      city: city.value,
      note: note.value,
      width: width.value,
      height: height.value,
      duration: Math.round(duration.value),
      lat: lat.value,
      lng: lng.value,
      takenAt: takenAt.value,
      tags: tags.value,
      exifJson: exif.value,
      origStatus: origStatus
    }
  };
}

function normalizePatchBody(body) {
  const out = {};
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: true, value: out };
  const strings = { caption: 500, place: 128, city: 64, note: 2000, albumId: 40 };
  const keys = Object.keys(strings);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (body[key] === undefined) continue;
    const checked = boundedString(body[key], strings[key]);
    if (!checked.ok) return { ok: false, error: 'bad ' + key };
    out[key] = checked.value;
  }
  if (body.lat !== undefined) {
    if (body.lat === null) out.lat = null;
    else {
      const checked = boundedNumber(body.lat, -90, 90, null, false);
      if (!checked.ok) return { ok: false, error: 'bad lat' };
      out.lat = checked.value;
    }
  }
  if (body.lng !== undefined) {
    if (body.lng === null) out.lng = null;
    else {
      const checked = boundedNumber(body.lng, -180, 180, null, false);
      if (!checked.ok) return { ok: false, error: 'bad lng' };
      out.lng = checked.value;
    }
  }
  if (body.tags !== undefined) {
    const checked = validTags(body.tags);
    if (!checked.ok) return { ok: false, error: 'bad tags' };
    out.tags = checked.value;
  }
  if (body.favorite !== undefined) out.favorite = body.favorite ? 1 : 0;
  if (body.takenAt !== undefined) {
    const checked = boundedNumber(body.takenAt, 1, Number.MAX_SAFE_INTEGER, null, true);
    if (!checked.ok) return { ok: false, error: 'bad takenAt' };
    out.takenAt = checked.value;
  }
  return { ok: true, value: out };
}

function stageFiles(entries) {
  const backups = [];
  const created = [];
  const temps = [];
  function restore() {
    temps.forEach((tmp) => {
      try { fs.unlinkSync(tmp); } catch (e) {}
    });
    created.slice().reverse().forEach((file) => {
      try { fs.unlinkSync(file); } catch (e) {}
    });
    backups.slice().reverse().forEach((b) => {
      try {
        if (fs.existsSync(b.file)) fs.unlinkSync(b.file);
        fs.renameSync(b.bak, b.file);
      } catch (e) {}
    });
  }
  try {
    entries.forEach((entry) => {
      const file = entry.file;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (fs.existsSync(file)) {
        const bak = file + '.bak-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2);
        fs.renameSync(file, bak);
        backups.push({ file: file, bak: bak });
      }
      const tmp = file + '.tmp-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2);
      temps.push(tmp);
      fs.writeFileSync(tmp, entry.data);
      fs.renameSync(tmp, file);
      created.push(file);
    });
  } catch (e) {
    restore();
    throw e;
  }
  let finished = false;
  return {
    commit() {
      if (finished) return;
      finished = true;
      backups.forEach((b) => {
        try { fs.unlinkSync(b.bak); } catch (e) {}
      });
      temps.forEach((tmp) => {
        try { fs.unlinkSync(tmp); } catch (e) {}
      });
    },
    rollback() {
      if (finished) return;
      finished = true;
      restore();
    }
  };
}

function parseOffsetHeader(raw) {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: 0 };
  const text = String(raw);
  if (!/^\d+$/.test(text)) return { ok: false };
  const n = Number(text);
  if (!Number.isSafeInteger(n) || n < 0) return { ok: false };
  return { ok: true, value: n };
}

function parseTotalHeader(raw) {
  if (raw === undefined || raw === null || raw === '') return { ok: false };
  const text = String(raw);
  if (!/^\d+$/.test(text)) return { ok: false };
  const n = Number(text);
  if (!Number.isSafeInteger(n) || n <= 0 || n > ORIG_LIMIT) return { ok: false };
  return { ok: true, value: n };
}

function registerPhotoRoutes(app, { pool, config, diskState }) {
  app.post('/api/v1/photos', { preHandler: app.authenticate, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) => {
    if (!req.couple) return reply.code(409).send({ error: 'couple required' });
    const parts = req.parts();
    const files = Object.create(null);
    let rawMeta = null;
    for await (const part of parts) {
      if (part.file) {
        const chunks = [];
        for await (const chunk of part.file) chunks.push(chunk);
        files[part.fieldname] = Buffer.concat(chunks);
      } else if (part.fieldname === 'meta') {
        try { rawMeta = JSON.parse(part.value); } catch (e) { rawMeta = null; }
      }
    }
    if (!rawMeta) return reply.code(400).send({ error: 'meta required' });
    const now = Date.now();
    const checked = normalizeUploadMeta(rawMeta, now);
    if (!checked.ok) return reply.code(checked.status).send({ error: checked.error });
    const meta = checked.value;
    const media = meta.media;
    const ext = meta.ext;
    const photoId = meta.photoId;
    const comp = files.comp;
    if (!comp) return reply.code(400).send({ error: 'comp required' });
    const compLimit = media === 'video' ? VIDEO_LIMIT : media === 'gif' ? GIF_LIMIT : COMP_LIMIT;
    if (comp.length > compLimit) return reply.code(413).send({ error: 'comp too large' });
    if (config.moderation && media !== 'video') {
      const ok = await checkImage(comp, config);
      if (!ok) return reply.code(422).send({ error: 'image rejected' });
    }
    let thumb = null;
    if (media !== 'video') {
      try {
        thumb = await makeThumb(comp);
      } catch (e) {
        return reply.code(422).send({ error: 'image rejected' });
      }
      if (!thumb) return reply.code(413).send({ error: 'thumb too large' });
    }
    const root = config.storageRoot;
    ensureDirs(root);
    const compFile = safeJoin(root, 'comp', fileNameFor('comp', photoId, ext));
    const thumbFile = thumb ? safeJoin(root, 'thumb', fileNameFor('thumb', photoId)) : null;
    if (!compFile || (thumb && !thumbFile)) return reply.code(400).send({ error: 'bad photo id' });
    const compRel = 'comp/' + fileNameFor('comp', photoId, ext);
    const thumbRel = thumb ? 'thumb/' + fileNameFor('thumb', photoId) : '';
    const conn = await pool.getConnection();
    let staged = null;
    try {
      await conn.beginTransaction();
      await lockCouple(conn, req.couple.id);
      const [owned] = await conn.query('SELECT couple_id FROM photos WHERE id=? FOR UPDATE', [photoId]);
      if (owned.length && owned[0].couple_id !== req.couple.id) {
        await conn.rollback();
        return reply.code(409).send({ error: 'photo id conflict' });
      }
      const [tomb] = await conn.query("SELECT seq FROM changes WHERE couple_id=? AND entity='photo' AND entity_id=? AND op='purge' LIMIT 1", [req.couple.id, photoId]);
      if (tomb.length) {
        await conn.rollback();
        return reply.code(410).send({ error: 'photo purged' });
      }
      const entries = [{ file: compFile, data: comp }];
      if (thumb) entries.push({ file: thumbFile, data: thumb });
      staged = stageFiles(entries);
      await conn.query(
        "INSERT INTO photos (id, couple_id, album_id, uploader_id, caption, taken_at, place, city, lat, lng, orig_path, comp_path, thumb_path, orig_status, width, height, exif, tags, note, favorite, is_deleted, deleted_at, revision, created_at, updated_at, media, duration) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE album_id=IF(couple_id=VALUES(couple_id), VALUES(album_id), album_id), caption=IF(couple_id=VALUES(couple_id), VALUES(caption), caption), taken_at=IF(couple_id=VALUES(couple_id), VALUES(taken_at), taken_at), place=IF(couple_id=VALUES(couple_id), VALUES(place), place), city=IF(couple_id=VALUES(couple_id), VALUES(city), city), width=IF(couple_id=VALUES(couple_id), VALUES(width), width), height=IF(couple_id=VALUES(couple_id), VALUES(height), height), media=IF(couple_id=VALUES(couple_id), VALUES(media), media), duration=IF(couple_id=VALUES(couple_id), VALUES(duration), duration), comp_path=IF(couple_id=VALUES(couple_id), VALUES(comp_path), comp_path), thumb_path=IF(couple_id=VALUES(couple_id), IF(VALUES(thumb_path)='', thumb_path, VALUES(thumb_path)), thumb_path), updated_at=IF(couple_id=VALUES(couple_id), VALUES(updated_at), updated_at), revision=IF(couple_id=VALUES(couple_id), revision+1, revision)",
        [photoId, req.couple.id, meta.albumId, req.user.id, meta.caption, meta.takenAt, meta.place, meta.city, meta.lat, meta.lng, '', compRel, thumbRel, meta.origStatus, meta.width, meta.height, meta.exifJson, JSON.stringify(meta.tags), meta.note, 0, 0, null, 1, now, now, media, meta.duration]
      );
      const [rows] = await conn.query('SELECT * FROM photos WHERE id=? AND couple_id=?', [photoId, req.couple.id]);
      if (!rows.length) {
        await conn.rollback();
        if (staged) { staged.rollback(); staged = null; }
        return reply.code(409).send({ error: 'photo id conflict' });
      }
      const photo = toClientPhoto(rows[0]);
      const [seqRows] = await conn.query('INSERT INTO changes (couple_id, entity, entity_id, op, payload, created_at) VALUES (?,?,?,?,?,?)', [req.couple.id, 'photo', photoId, 'upsert', JSON.stringify(photo), now]);
      await conn.commit();
      if (staged) { staged.commit(); staged = null; }
      const urls = remoteUrlsFor(photo, config);
      return { photo: Object.assign({}, photo, { remoteUrls: urls }), urls: urls, seq: seqRows.insertId };
    } catch (e) {
      try { await conn.rollback(); } catch (e2) {}
      if (staged) { staged.rollback(); staged = null; }
      throw e;
    } finally {
      conn.release();
    }
  });

  app.post('/api/v1/photos/:id/thumb', { preHandler: app.authenticate }, async (req, reply) => {
    if (!req.couple) return reply.code(409).send({ error: 'couple required' });
    const photoId = req.params.id;
    if (!isSafePhotoId(photoId)) return reply.code(400).send({ error: 'bad photo id' });
    const [existing] = await pool.query('SELECT id FROM photos WHERE id=? AND couple_id=?', [photoId, req.couple.id]);
    if (!existing.length) return reply.code(404).send({ error: 'not found' });
    let buf = null;
    for await (const part of req.parts()) {
      if (part.file && part.fieldname === 'thumb') {
        const chunks = [];
        for await (const chunk of part.file) chunks.push(chunk);
        buf = Buffer.concat(chunks);
      }
    }
    if (!buf) return reply.code(400).send({ error: 'thumb required' });
    if (buf.length > POSTER_LIMIT) return reply.code(413).send({ error: 'thumb too large' });
    let thumb;
    try {
      thumb = await makeThumb(buf);
    } catch (e) {
      return reply.code(422).send({ error: 'image rejected' });
    }
    if (!thumb) return reply.code(413).send({ error: 'thumb too large' });
    const root = config.storageRoot;
    ensureDirs(root);
    const now = Date.now();
    const thumbRel = 'thumb/' + fileNameFor('thumb', photoId);
    const thumbFile = safeJoin(root, 'thumb', fileNameFor('thumb', photoId));
    if (!thumbFile) return reply.code(400).send({ error: 'bad photo id' });
    const conn = await pool.getConnection();
    let staged = null;
    try {
      await conn.beginTransaction();
      await lockCouple(conn, req.couple.id);
      const [locked] = await conn.query('SELECT id FROM photos WHERE id=? AND couple_id=? FOR UPDATE', [photoId, req.couple.id]);
      if (!locked.length) {
        await conn.rollback();
        return reply.code(404).send({ error: 'not found' });
      }
      staged = stageFiles([{ file: thumbFile, data: thumb }]);
      const [upd] = await conn.query('UPDATE photos SET thumb_path=?, updated_at=?, revision=revision+1 WHERE id=? AND couple_id=?', [thumbRel, now, photoId, req.couple.id]);
      if (!upd || upd.affectedRows !== 1) {
        await conn.rollback();
        if (staged) { staged.rollback(); staged = null; }
        return reply.code(404).send({ error: 'not found' });
      }
      const [sel] = await conn.query('SELECT * FROM photos WHERE id=? AND couple_id=? FOR UPDATE', [photoId, req.couple.id]);
      if (!sel.length) {
        await conn.rollback();
        if (staged) { staged.rollback(); staged = null; }
        return reply.code(409).send({ error: 'photo purged' });
      }
      const photo = toClientPhoto(sel[0]);
      const [seqRows] = await conn.query('INSERT INTO changes (couple_id, entity, entity_id, op, payload, created_at) VALUES (?,?,?,?,?,?)', [req.couple.id, 'photo', photoId, 'upsert', JSON.stringify(photo), now]);
      await conn.commit();
      if (staged) { staged.commit(); staged = null; }
      return { photo: photo, urls: remoteUrlsFor(photo, config), seq: seqRows.insertId };
    } catch (e) {
      try { await conn.rollback(); } catch (e2) {}
      if (staged) { staged.rollback(); staged = null; }
      throw e;
    } finally {
      conn.release();
    }
  });

  // 磁盘水位低于 10GB 时拒绝新原图（压缩图仍收），失败臂可见：507
  app.post('/api/v1/photos/:id/orig', { preHandler: app.authenticate, bodyLimit: ORIG_LIMIT }, async (req, reply) => {
    if (!req.couple) return reply.code(409).send({ error: 'couple required' });
    const photoId = req.params.id;
    if (!isSafePhotoId(photoId)) return reply.code(400).send({ error: 'bad photo id' });
    const disk = diskState ? diskState() : { lowDisk: false };
    if (disk.lowDisk) return reply.code(507).send({ error: 'disk low', diskFreeMb: disk.freeMb });
    const offsetCheck = parseOffsetHeader(req.headers['x-offset']);
    if (!offsetCheck.ok) return reply.code(400).send({ error: 'bad offset' });
    const totalCheck = parseTotalHeader(req.headers['x-total']);
    if (!totalCheck.ok) return reply.code(400).send({ error: 'bad total' });
    const offset = offsetCheck.value;
    const total = totalCheck.value;
    if (offset > total) return reply.code(400).send({ error: 'bad offset' });
    const chunks = [];
    if (Buffer.isBuffer(req.body)) {
      chunks.push(req.body);
    } else if (req.raw) {
      for await (const chunk of req.raw) chunks.push(chunk);
    }
    const buf = Buffer.concat(chunks);
    if (!buf.length) return reply.code(400).send({ error: 'empty chunk' });
    if (offset + buf.length > total || offset + buf.length > ORIG_LIMIT) {
      return reply.code(413).send({ error: 'orig too large' });
    }
    const root = config.storageRoot;
    ensureDirs(root);
    const dest = safeJoin(root, 'orig', fileNameFor('orig', photoId));
    if (!dest) return reply.code(400).send({ error: 'bad photo id' });
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await lockCouple(conn, req.couple.id);
      const [rows] = await conn.query('SELECT * FROM photos WHERE id=? AND couple_id=? FOR UPDATE', [photoId, req.couple.id]);
      const photo = rows[0];
      if (!photo) {
        await conn.rollback();
        return reply.code(404).send({ error: 'not found' });
      }
      if ((photo.media || 'image') !== 'image') {
        await conn.rollback();
        return reply.code(415).send({ error: 'orig only for image' });
      }
      if (photo.orig_status === 'done' && fs.existsSync(dest)) {
        const size = fs.statSync(dest).size;
        await conn.rollback();
        return { offset: size, done: true };
      }
      const [sessRows] = await conn.query('SELECT offset, total, status FROM upload_sessions WHERE id=? AND photo_id=? FOR UPDATE', [photoId, photoId]);
      const sess = sessRows[0] || null;
      const dbOffset = sess ? Number(sess.offset) || 0 : 0;
      const diskLen = fs.existsSync(dest) ? fs.statSync(dest).size : 0;
      const written = !sess ? 0 : Math.min(dbOffset, diskLen);
      if (offset > 0) {
        // 分片幂等：响应超时后客户端会以旧 offset 重发；不得重复追加，返回当前进度让它复位
        if (!sess || offset !== written) {
          await conn.rollback();
          return reply.code(409).send({ error: 'offset mismatch', offset: written });
        }
        if (sess && Number(sess.total) > 0 && Number(sess.total) !== total) {
          await conn.rollback();
          return reply.code(409).send({ error: 'total mismatch', offset: written });
        }
      }
      const now = Date.now();
      if (offset === 0) {
        fs.writeFileSync(dest, buf);
      } else {
        if (diskLen > offset) fs.truncateSync(dest, offset);
        fs.appendFileSync(dest, buf);
      }
      const nextOffset = offset + buf.length;
      const complete = nextOffset === total;
      const status = complete ? 'done' : 'open';
      if (sess) {
        const [sessUpd] = await conn.query('UPDATE upload_sessions SET offset=?, total=?, status=?, updated_at=? WHERE id=? AND photo_id=? AND offset=?', [nextOffset, total, status, now, photoId, photoId, dbOffset]);
        if (!sessUpd || sessUpd.affectedRows !== 1) {
          await conn.rollback();
          return reply.code(409).send({ error: 'offset conflict', offset: dbOffset });
        }
      } else {
        await conn.query('INSERT INTO upload_sessions (id, photo_id, user_id, offset, total, status, updated_at) VALUES (?,?,?,?,?,?,?)', [photoId, photoId, req.user.id, nextOffset, total, status, now]);
      }
      if (complete) {
        const [upd] = await conn.query("UPDATE photos SET orig_status='done', orig_path=?, updated_at=?, revision=revision+1 WHERE id=? AND couple_id=?", ['orig/' + fileNameFor('orig', photoId), now, photoId, req.couple.id]);
        if (!upd || upd.affectedRows !== 1) {
          await conn.rollback();
          try { fs.unlinkSync(dest); } catch (e) {}
          return reply.code(404).send({ error: 'not found' });
        }
        const [sel] = await conn.query('SELECT * FROM photos WHERE id=? AND couple_id=? FOR UPDATE', [photoId, req.couple.id]);
        if (!sel.length) {
          await conn.rollback();
          try { fs.unlinkSync(dest); } catch (e) {}
          return reply.code(409).send({ error: 'photo purged' });
        }
        const clientPhoto = toClientPhoto(sel[0]);
        await conn.query('INSERT INTO changes (couple_id, entity, entity_id, op, payload, created_at) VALUES (?,?,?,?,?,?)', [req.couple.id, 'photo', photoId, 'upsert', JSON.stringify(clientPhoto), now]);
      }
      await conn.commit();
      return { offset: nextOffset, done: complete };
    } catch (e) {
      try { await conn.rollback(); } catch (e2) {}
      throw e;
    } finally {
      conn.release();
    }
  });

  app.get('/api/v1/photos', { preHandler: app.authenticate }, async (req) => {
    if (!req.couple) return { photos: [], nextCursor: null };
    const limit = Math.min(Math.max(Number(req.query.limit || 60) || 60, 1), 200);
    const album = String(req.query.album || '');
    const month = String(req.query.month || '');
    const cursor = parsePhotoCursor(req.query.cursor);
    const where = ['couple_id=?', 'is_deleted=0'];
    const args = [req.couple.id];
    if (album) {
      where.push('album_id=?');
      args.push(album);
    }
    if (/^\d{4}-\d{2}$/.test(month)) {
      where.push("DATE_FORMAT(FROM_UNIXTIME(taken_at/1000),'%Y-%m')=?");
      args.push(month);
    }
    if (cursor.takenAt > 0) {
      if (cursor.id) {
        where.push('(taken_at < ? OR (taken_at = ? AND id < ?))');
        args.push(cursor.takenAt, cursor.takenAt, cursor.id);
      } else {
        where.push('taken_at < ?');
        args.push(cursor.takenAt);
      }
    }
    const [rows] = await pool.query('SELECT * FROM photos WHERE ' + where.join(' AND ') + ' ORDER BY taken_at DESC, id DESC LIMIT ?', args.concat([limit]));
    const photos = rows.map((row) => {
      const p = toClientPhoto(row);
      p.remoteUrls = remoteUrlsFor(p, config);
      return p;
    });
    const last = rows.length === limit ? rows[rows.length - 1] : null;
    return { photos: photos, nextCursor: last ? last.taken_at + ':' + last.id : null };
  });

  const PATCHABLE = { caption: 'caption', place: 'place', city: 'city', lat: 'lat', lng: 'lng', note: 'note', tags: 'tags', favorite: 'favorite', takenAt: 'taken_at', albumId: 'album_id' };

  app.patch('/api/v1/photos/:id', { preHandler: app.authenticate }, async (req, reply) => {
    if (!req.couple) return reply.code(409).send({ error: 'couple required' });
    const photoId = req.params.id;
    if (!isSafePhotoId(photoId)) return reply.code(400).send({ error: 'bad photo id' });
    const checked = normalizePatchBody(req.body);
    if (!checked.ok) return reply.code(400).send({ error: checked.error });
    const body = checked.value;
    const sets = [];
    const args = [];
    Object.keys(PATCHABLE).forEach((key) => {
      if (body[key] === undefined) return;
      sets.push(PATCHABLE[key] + '=?');
      if (key === 'tags') args.push(JSON.stringify(body[key] || []));
      else args.push(body[key]);
    });
    if (!sets.length) return reply.code(400).send({ error: 'nothing to patch' });
    const now = Date.now();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await lockCouple(conn, req.couple.id);
      const [existing] = await conn.query('SELECT id FROM photos WHERE id=? AND couple_id=? FOR UPDATE', [photoId, req.couple.id]);
      if (!existing.length) {
        await conn.rollback();
        return reply.code(404).send({ error: 'not found' });
      }
      const [upd] = await conn.query('UPDATE photos SET ' + sets.join(', ') + ', updated_at=?, revision=revision+1 WHERE id=? AND couple_id=?', args.concat([now, photoId, req.couple.id]));
      if (!upd || upd.affectedRows !== 1) {
        await conn.rollback();
        return reply.code(404).send({ error: 'not found' });
      }
      const [rows] = await conn.query('SELECT * FROM photos WHERE id=? AND couple_id=? FOR UPDATE', [photoId, req.couple.id]);
      if (!rows.length) {
        await conn.rollback();
        return reply.code(409).send({ error: 'photo purged' });
      }
      const photo = toClientPhoto(rows[0]);
      const [ins] = await conn.query('INSERT INTO changes (couple_id, entity, entity_id, op, payload, created_at) VALUES (?,?,?,?,?,?)', [req.couple.id, 'photo', photoId, 'upsert', JSON.stringify(photo), now]);
      await conn.commit();
      return { photo: photo, seq: ins.insertId };
    } catch (e) {
      try { await conn.rollback(); } catch (e2) {}
      throw e;
    } finally {
      conn.release();
    }
  });

  app.delete('/api/v1/photos/:id', { preHandler: app.authenticate }, async (req, reply) => {
    if (!req.couple) return reply.code(409).send({ error: 'couple required' });
    const photoId = req.params.id;
    if (!isSafePhotoId(photoId)) return reply.code(400).send({ error: 'bad photo id' });
    const now = Date.now();
    const conn = await pool.getConnection();
    try {
      // 状态变更与 changes 同事务：否则崩溃窗口会让对端永久收不到删除
      await conn.beginTransaction();
      await lockCouple(conn, req.couple.id);
      const [existing] = await conn.query('SELECT id FROM photos WHERE id=? AND couple_id=? FOR UPDATE', [photoId, req.couple.id]);
      if (!existing.length) {
        await conn.rollback();
        return reply.code(404).send({ error: 'not found' });
      }
      const [upd] = await conn.query('UPDATE photos SET is_deleted=1, deleted_at=?, updated_at=?, revision=revision+1 WHERE id=? AND couple_id=?', [now, now, photoId, req.couple.id]);
      if (!upd || upd.affectedRows !== 1) {
        await conn.rollback();
        return reply.code(404).send({ error: 'not found' });
      }
      await conn.query('INSERT INTO changes (couple_id, entity, entity_id, op, payload, created_at) VALUES (?,?,?,?,?,?)', [req.couple.id, 'photo', photoId, 'delete', null, now]);
      await conn.commit();
      return { deleted: true };
    } catch (e) {
      try { await conn.rollback(); } catch (e2) {}
      throw e;
    } finally {
      conn.release();
    }
  });

  // 签名 URL 只有 300s；客户端缓存的 remoteUrls 过期后破图自愈靠这里换新（Bearer 鉴权，不依赖旧签名）
  app.get('/api/v1/photos/:id/urls', { preHandler: app.authenticate }, async (req, reply) => {
    if (!req.couple) return reply.code(409).send({ error: 'couple required' });
    const photoId = req.params.id;
    if (!isSafePhotoId(photoId)) return reply.code(400).send({ error: 'bad photo id' });
    const [rows] = await pool.query('SELECT * FROM photos WHERE id=? AND couple_id=?', [photoId, req.couple.id]);
    if (!rows.length) return reply.code(404).send({ error: 'not found' });
    const photo = toClientPhoto(rows[0]);
    return { photo: photo, remoteUrls: remoteUrlsFor(photo, config) };
  });

  app.post('/api/v1/photos/:id/restore', { preHandler: app.authenticate }, async (req, reply) => {
    if (!req.couple) return reply.code(409).send({ error: 'couple required' });
    const photoId = req.params.id;
    if (!isSafePhotoId(photoId)) return reply.code(400).send({ error: 'bad photo id' });
    const now = Date.now();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await lockCouple(conn, req.couple.id);
      const [existing] = await conn.query('SELECT id FROM photos WHERE id=? AND couple_id=? FOR UPDATE', [photoId, req.couple.id]);
      if (!existing.length) {
        await conn.rollback();
        return reply.code(404).send({ error: 'not found' });
      }
      const [upd] = await conn.query('UPDATE photos SET is_deleted=0, deleted_at=NULL, updated_at=?, revision=revision+1 WHERE id=? AND couple_id=?', [now, photoId, req.couple.id]);
      if (!upd || upd.affectedRows !== 1) {
        await conn.rollback();
        return reply.code(404).send({ error: 'not found' });
      }
      const [rows] = await conn.query('SELECT * FROM photos WHERE id=? AND couple_id=? FOR UPDATE', [photoId, req.couple.id]);
      if (!rows.length) {
        await conn.rollback();
        return reply.code(404).send({ error: 'not found' });
      }
      const photo = toClientPhoto(rows[0]);
      await conn.query('INSERT INTO changes (couple_id, entity, entity_id, op, payload, created_at) VALUES (?,?,?,?,?,?)', [req.couple.id, 'photo', photoId, 'upsert', JSON.stringify(photo), now]);
      await conn.commit();
      return { photo: photo };
    } catch (e) {
      try { await conn.rollback(); } catch (e2) {}
      throw e;
    } finally {
      conn.release();
    }
  });
}

function registerFileRoute(app, { config }) {
  app.get('/files/:kind/:id', async (req, reply) => {
    const { kind, id: photoId } = req.params;
    const exp = req.query.exp;
    const sig = req.query.sig;
    if (!isSafePhotoId(photoId)) return reply.code(400).send({ error: 'bad photo id' });
    if (!verifyUrl(config.fileSigSecret, kind, photoId, exp, sig)) return reply.code(403).send({ error: 'forbidden' });
    if (FILE_KINDS.indexOf(kind) < 0) return reply.code(400).send({ error: 'bad kind' });
    const file = resolvePhotoFile(config.storageRoot, kind, photoId);
    if (!file) return reply.code(404).send({ error: 'not found' });
    reply.header('content-type', contentType(file));
    return reply.send(fs.createReadStream(file));
  });
}

module.exports = { registerPhotoRoutes, registerFileRoute, fileNameFor, toClientPhoto, remoteUrlsFor, parsePhotoCursor, normalizeUploadMeta, stageFiles };
