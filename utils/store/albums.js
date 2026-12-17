const { uid } = require('../id.js');

function createAlbums(ctx) {
  const state = ctx.state;
  const commit = ctx.commit;
  const commitMany = ctx.commitMany;
  const findAlbum = ctx.findAlbum;
  const now = ctx.now;
  const nextAlbumTitle = ctx.nextAlbumTitle;
  const nextRopeOrder = ctx.nextRopeOrder;
  const derivedCaches = ctx.derivedCaches;
  return {
    createAlbum(input) {
      const album = {
        id: uid('al'),
        title: (input && input.title) || nextAlbumTitle(),
        coverId: null,
        order: typeof (input && input.order) === 'number' ? input.order : nextRopeOrder(),
        onRope: input && input.onRope === false ? false : true,
        isDeleted: false,
        createdAt: now(),
        updatedAt: now()
      };
      state.albums.push(album);
      commit('upsert', 'album', album.id, album);
      return album;
    },

    renameAlbum(id, title) {
      const a = findAlbum(id);
      if (!a) return null;
      a.title = title;
      a.updatedAt = now();
      commit('upsert', 'album', a.id, a);
      return a;
    },

    setAlbumOrder(id, order) {
      const a = findAlbum(id);
      if (!a) return null;
      a.order = order;
      a.updatedAt = now();
      commit('upsert', 'album', a.id, a);
      return a;
    },

    setAlbumOnRope(id, onRope) {
      const a = findAlbum(id);
      if (!a) return null;
      a.onRope = !!onRope;
      a.updatedAt = now();
      commit('upsert', 'album', a.id, a);
      return a;
    },

    deleteAlbum(id) {
      const a = findAlbum(id);
      if (!a) return null;
      a.isDeleted = true;
      a.updatedAt = now();
      const ops = [{ op: 'delete', entity: 'album', id: id, payload: null }];
      state.photos.forEach((p) => {
        if (p.albumId === id && !p.isDeleted) {
          p.isDeleted = true;
          p.deletedAt = now();
          p.updatedAt = now();
          ops.push({ op: 'delete', entity: 'photo', id: p.id, payload: null });
        }
      });
      commitMany(ops);
      return a;
    },

    // 只恢复相册记录本身；照片由调用方用 restorePhoto 精确恢复，避免复活此前单独删掉的照片。
    restoreAlbum(id) {
      const a = findAlbum(id);
      if (!a || !a.isDeleted) return null;
      a.isDeleted = false;
      a.updatedAt = now();
      commit('upsert', 'album', a.id, a);
      return a;
    },

    albumPhotos(albumId) {
      const list = derivedCaches().albumGroup.get(albumId);
      return list ? list.slice() : [];
    },

    ropeAlbums() {
      return state.albums
        .filter((a) => !a.isDeleted && a.onRope)
        .sort((a, b) => a.order - b.order);
    },

    liveAlbums() {
      return state.albums.filter((a) => !a.isDeleted);
    },
  };
}

module.exports = { createAlbums };
