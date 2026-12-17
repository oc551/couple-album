const { isValidDateStr } = require('../format.js');

const MAX_PROFILE_KEYS = 8;
const PROFILE_KEY_RE = /^[A-Za-z0-9_-]{1,40}$/;
const PROFILE_MAX_NAME = 40;
const PROFILE_MAX_AVATAR = 512;
const UNSAFE_PROFILE_KEYS = ['__proto__', 'prototype', 'constructor'];

function isHttpUrl(v) {
  return typeof v === 'string' && v.length <= PROFILE_MAX_AVATAR && /^https?:\/\/[^\s]+$/i.test(v);
}

// 共享昵称映射：本地 ca-photos 路径、未知字段与超限值一律剔除，绝不透传本地身份
function sanitizeProfiles(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const keys = Object.keys(raw);
  if (keys.length > MAX_PROFILE_KEYS) return null;
  const out = {};
  keys.forEach((key) => {
    if (UNSAFE_PROFILE_KEYS.indexOf(key) >= 0 || !PROFILE_KEY_RE.test(key)) return;
    const val = raw[key];
    if (!val || typeof val !== 'object' || Array.isArray(val)) return;
    const entry = {};
    if (typeof val.name === 'string') {
      const name = val.name.trim();
      if (name && name.length <= PROFILE_MAX_NAME) entry.name = name;
    }
    if (isHttpUrl(val.avatar)) entry.avatar = val.avatar;
    if (Object.keys(entry).length) out[key] = entry;
  });
  return out;
}

function applySharedMeta(meta, payload) {
  if (!meta || !payload || typeof payload !== 'object') return;
  if (typeof payload.bgId === 'string' && payload.bgId && payload.bgId.length <= 32) meta.bgId = payload.bgId;
  if (isValidDateStr(payload.togetherSince)) meta.togetherSince = payload.togetherSince;
  if (payload.profiles !== undefined) {
    const incoming = sanitizeProfiles(payload.profiles);
    if (incoming && Object.keys(incoming).length) {
      const merged = Object.assign({}, meta.profiles && typeof meta.profiles === 'object' && !Array.isArray(meta.profiles) ? meta.profiles : {});
      Object.keys(incoming).forEach((key) => {
        const prev = merged[key] && typeof merged[key] === 'object' && !Array.isArray(merged[key]) ? merged[key] : {};
        merged[key] = Object.assign({}, prev, incoming[key]);
      });
      meta.profiles = merged;
    }
  }
}

function createRemote(ctx) {
  const state = ctx.state;
  const persist = ctx.persist;
  const notify = ctx.notify;
  const removePhotoData = ctx.removePhotoData;
  const now = ctx.now;
  const photoIndex = ctx.photoIndex;
  return {
    applyRemote(changes) {
      const dirty = new Set(['cursor']);
      const startCursor = state.cursor;
      // 游标位表一次构建：replace 不改位置，push 只追加；purge 结构性变更后整体重建
      const slot = new Map();
      state.photos.forEach((p, i) => slot.set(p.id, i));
      (changes || []).forEach((ch) => {
        if (ch.entity === 'photo') {
          dirty.add('photos');
          if (ch.op === 'purge') {
            removePhotoData(ch.id);
            slot.clear();
            state.photos.forEach((p, i) => slot.set(p.id, i));
            dirty.add('comments');
            dirty.add('likes');
            dirty.add('albums');
            dirty.add('wishes');
            dirty.add('checkins');
          } else if (ch.op === 'delete') {
            const local = photoIndex().get(ch.id);
            if (local) {
              local.isDeleted = true;
              if (!local.deletedAt) local.deletedAt = now();
            }
          } else if (ch.payload) {
            const idx = slot.has(ch.id) ? slot.get(ch.id) : -1;
            if (idx >= 0) {
              const local = state.photos[idx];
              const merged = Object.assign({}, local, ch.payload);
              if (!ch.payload.path) merged.path = local.path;
              if (!ch.payload.thumb) merged.thumb = local.thumb;
              if (!ch.payload.origPath) merged.origPath = local.origPath;
              if (local.remoteUrls || ch.payload.remoteUrls) {
                merged.remoteUrls = Object.assign({}, local.remoteUrls || {}, ch.payload.remoteUrls || {});
              }
              state.photos[idx] = merged;
              photoIndex().set(ch.id, merged);
            } else {
              state.photos.push(ch.payload);
              const key = ch.payload.id || ch.id;
              if (key) {
                slot.set(key, state.photos.length - 1);
                photoIndex().set(key, ch.payload);
              }
            }
          }
        } else if (ch.entity === 'album') {
          dirty.add('albums');
          const idx = state.albums.findIndex((a) => a.id === ch.id);
          if (ch.op === 'delete') {
            dirty.add('photos');
            if (idx >= 0) state.albums[idx].isDeleted = true;
            state.photos.forEach((p) => {
              if (p.albumId === ch.id && !p.isDeleted) {
                p.isDeleted = true;
                p.deletedAt = now();
                p.updatedAt = now();
              }
            });
          } else if (ch.payload) {
            // 合并而非整体替换：兼容历史/第三方写入的部分载荷，避免 order/createdAt 被清空
            if (idx >= 0) state.albums[idx] = Object.assign({}, state.albums[idx], ch.payload);
            else state.albums.push(ch.payload);
          }
        } else if (ch.entity === 'comment') {
          dirty.add('comments');
          const idx = state.comments.findIndex((c) => c.id === ch.id);
          if (ch.op === 'delete') {
            if (idx >= 0) state.comments[idx].isDeleted = true;
          } else if (ch.payload) {
            if (idx >= 0) state.comments[idx] = ch.payload;
            else state.comments.push(ch.payload);
          }
        } else if (ch.entity === 'like') {
          dirty.add('likes');
          const lp = ch.payload || {};
          let photoId = lp.photoId;
          let userId = lp.userId;
          if ((!photoId || !userId) && typeof ch.id === 'string') {
            const cut = ch.id.indexOf(':');
            if (cut > 0) {
              photoId = photoId || ch.id.slice(0, cut);
              userId = userId || ch.id.slice(cut + 1);
            }
          }
          if (photoId && userId) {
            state.likes = state.likes.filter((l) => !(l.photoId === photoId && l.userId === userId));
            if (ch.op !== 'delete') {
              state.likes.push(Object.assign({ createdAt: now() }, lp, { photoId: photoId, userId: userId }));
            }
          }
        } else if (ch.entity === 'anniversary') {
          dirty.add('anniversaries');
          const idx = state.anniversaries.findIndex((a) => a.id === ch.id);
          if (ch.op === 'delete') {
            if (idx >= 0) state.anniversaries.splice(idx, 1);
          } else if (ch.payload) {
            if (idx >= 0) state.anniversaries[idx] = Object.assign({}, state.anniversaries[idx], ch.payload);
            else state.anniversaries.push(ch.payload);
          }
        } else if (ch.entity === 'wish') {
          dirty.add('wishes');
          const idx = state.wishes.findIndex((w) => w.id === ch.id);
          if (ch.op === 'delete') {
            if (idx >= 0) state.wishes[idx] = Object.assign({}, state.wishes[idx], { isDeleted: true, updatedAt: now() });
          } else if (ch.payload) {
            if (idx >= 0) state.wishes[idx] = Object.assign({}, state.wishes[idx], ch.payload);
            else state.wishes.push(Object.assign({ isDeleted: false }, ch.payload));
          }
        } else if (ch.entity === 'checkin') {
          dirty.add('checkins');
          const idx = state.checkins.findIndex((c) => c.id === ch.id);
          if (ch.op === 'delete') {
            if (idx >= 0) state.checkins.splice(idx, 1);
          } else if (ch.payload) {
            if (idx >= 0) state.checkins[idx] = Object.assign({}, state.checkins[idx], ch.payload);
            else state.checkins.push(ch.payload);
          }
        } else if (ch.entity === 'meta' && ch.payload) {
          dirty.add('meta');
          applySharedMeta(state.meta, ch.payload);
        }
        if (ch.seq > state.cursor) state.cursor = ch.seq;
      });
      const keys = Array.from(dirty).filter((k) => k !== 'cursor').concat('cursor');
      try {
        persist(keys);
      } catch (e) {
        state.cursor = startCursor;
        throw e;
      }
      notify();
    },
  };
}

module.exports = { createRemote, sanitizeProfiles, applySharedMeta };
