const { uid } = require('../id.js');
const { monthGroups } = require('../format.js');

function createPhotos(ctx) {
  const state = ctx.state;
  const commit = ctx.commit;
  const commitMany = ctx.commitMany;
  const persist = ctx.persist;
  const notify = ctx.notify;
  const findPhoto = ctx.findPhoto;
  const findAlbum = ctx.findAlbum;
  const removePhotoData = ctx.removePhotoData;
  const now = ctx.now;
  const derivedCaches = ctx.derivedCaches;
  const photoIndex = ctx.photoIndex;
  return {
    addPhotos(albumId, items) {
      const album = findAlbum(albumId);
      if (!album || album.isDeleted) return [];
      const created = (items || []).map((item) => {
        const photo = {
          id: uid('ph'),
          albumId: albumId,
          path: item.path,
          thumb: item.thumb || item.path,
          width: item.width || 0,
          height: item.height || 0,
          media: item.media || 'image',
          duration: item.duration || 0,
          origStatus: item.origStatus || 'pending',
          origPath: item.origPath || '',
          caption: item.caption || '',
          takenAt: item.takenAt || now(),
          place: item.place || '',
          city: item.city || '',
          tags: item.tags || [],
          note: item.note || '',
          favorite: false,
          uploaderId: state.meta.me.id,
          isDeleted: false,
          deletedAt: null,
          createdAt: now(),
          updatedAt: now()
        };
        if (item.compPath) photo.compPath = item.compPath;
        // 只有真正取到坐标时才写字段：老照片/未定位照片保持无字段，避免污染既有种子基准
        if (typeof item.lat === 'number' && typeof item.lng === 'number') {
          photo.lat = item.lat;
          photo.lng = item.lng;
        }
        if (item.thumb320) photo.thumb320 = item.thumb320;
        if (item.thumb480) photo.thumb480 = item.thumb480;
        if (album.sample === true) photo.sample = true;
        return photo;
      });
      if (!created.length) return created;
      created.forEach((photo) => {
        state.photos.push(photo);
        photoIndex().set(photo.id, photo);
      });
      const entries = created.map((photo) => ({ op: 'upsert', entity: 'photo', id: photo.id, payload: photo }));
      if (!album.coverId) {
        album.coverId = created[0].id;
        album.updatedAt = now();
        entries.push({ op: 'upsert', entity: 'album', id: album.id, payload: album });
      }
      commitMany(entries);
      return created;
    },

    updatePhoto(id, patch) {
      const p = findPhoto(id);
      if (!p) return null;
      Object.assign(p, patch);
      p.updatedAt = now();
      commit('upsert', 'photo', p.id, p);
      return p;
    },

    // 仅本机派生路径（缓存 comp/缩略图）使用：持久化实体但不产生 outbox，避免每次灯箱按需下载都抬升远端 revision。
    patchLocalPhoto(id, patch) {
      const p = findPhoto(id);
      if (!p) return null;
      Object.assign(p, patch);
      p.updatedAt = now();
      persist(['photos']);
      notify();
      return p;
    },

    addTag(id, tag) {
      const p = findPhoto(id);
      const clean = String(tag || '').trim();
      if (!p || !clean || p.tags.indexOf(clean) >= 0) return p;
      p.tags.push(clean);
      p.updatedAt = now();
      commit('upsert', 'photo', p.id, p);
      return p;
    },

    removeTag(id, tag) {
      const p = findPhoto(id);
      if (!p) return null;
      p.tags = p.tags.filter((t) => t !== tag);
      p.updatedAt = now();
      commit('upsert', 'photo', p.id, p);
      return p;
    },

    deletePhotos(ids) {
      const changed = [];
      const entries = [];
      Array.from(new Set(ids || [])).forEach((id) => {
        const p = findPhoto(id);
        if (!p) return;
        p.isDeleted = true;
        p.deletedAt = now();
        p.updatedAt = now();
        changed.push(p);
        entries.push({ op: 'delete', entity: 'photo', id: id, payload: null });
      });
      if (entries.length) commitMany(entries);
      return changed;
    },

    restorePhotos(ids) {
      const changed = [];
      const entries = [];
      Array.from(new Set(ids || [])).forEach((id) => {
        const p = findPhoto(id);
        if (!p) return;
        p.isDeleted = false;
        p.deletedAt = null;
        p.updatedAt = now();
        changed.push(p);
        entries.push({ op: 'upsert', entity: 'photo', id: p.id, payload: p });
      });
      if (entries.length) commitMany(entries);
      return changed;
    },

    purgePhotos(ids) {
      const purged = [];
      const entries = [];
      Array.from(new Set(ids || [])).forEach((id) => {
        const photo = findPhoto(id);
        if (!photo) return;
        const sample = photo.sample === true;
        removePhotoData(id);
        purged.push(id);
        const entry = { op: 'purge', entity: 'photo', id: id, payload: null };
        if (sample) entry.sample = true;
        entries.push(entry);
      });
      if (entries.length) commitMany(entries, ['comments', 'likes', 'albums', 'wishes', 'checkins']);
      return purged;
    },

    deletePhoto(id) {
      const changed = this.deletePhotos([id]);
      return changed.length ? changed[0] : null;
    },

    restorePhoto(id) {
      const changed = this.restorePhotos([id]);
      return changed.length ? changed[0] : null;
    },

    purgePhoto(id) {
      return this.purgePhotos([id]).length > 0;
    },

    livePhotos() {
      return derivedCaches().liveCache.slice();
    },

    deletedPhotos() {
      return derivedCaches().deletedCache.slice();
    },

    groups(list) {
      return monthGroups(list || this.livePhotos());
    },
  };
}

module.exports = { createPhotos };
