const { uid } = require('../id.js');

function createSeed(ctx) {
  const state = ctx.state;
  const persist = ctx.persist;
  const notify = ctx.notify;
  const rebuildPhotoIndex = ctx.rebuildPhotoIndex;
  const defaultMeta = ctx.defaultMeta;
  const nextAlbumTitle = ctx.nextAlbumTitle;
  const nextRopeOrder = ctx.nextRopeOrder;
  const now = ctx.now;
  return {
    // 示例回忆只属于本机：直接写实体与 meta，不走 commit，保证 outbox/seq 不变且不会同步给另一端。
    seedDemo(spec) {
      if (state.meta.seeded) return false;
      const seed = spec || require('../platform/mp-seed.js').defaultSeedSpec();
      const stamp = now();
      const albums = (seed.albums || []).map((a) => {
        const album = {
          id: uid('al'),
          title: a.title || nextAlbumTitle(),
          coverId: null,
          order: typeof a.order === 'number' ? a.order : nextRopeOrder(),
          onRope: true,
          isDeleted: false,
          createdAt: stamp,
          updatedAt: stamp,
          sample: true
        };
        state.albums.push(album);
        const photos = (a.photos || []).map((p) => {
          const path = seed.base + p.file;
          return {
            id: uid('ph'),
            albumId: album.id,
            path: path,
            thumb: path,
            width: 0,
            height: 0,
            media: 'image',
            duration: 0,
            origStatus: 'pending',
            origPath: '',
            caption: p.caption || '',
            takenAt: p.takenAt || stamp,
            place: p.place || '',
            city: p.city || '',
            tags: p.tags ? p.tags.slice() : [],
            note: p.note !== undefined ? p.note : '',
            favorite: p.favorite !== undefined ? p.favorite : false,
            uploaderId: state.meta.me.id,
            isDeleted: false,
            deletedAt: null,
            createdAt: stamp,
            updatedAt: stamp,
            sample: true
          };
        });
        photos.forEach((photo) => state.photos.push(photo));
        if (photos.length) album.coverId = photos[0].id;
        return { album: album, photos: photos };
      });
      (seed.comments || []).forEach((c) => {
        const entry = albums[c.albumIndex];
        const photo = entry && entry.photos[c.photoIndex];
        if (!photo) return;
        const text = String(c.body || '').trim();
        if (!text) return;
        const who = state.meta[c.author] || state.meta.me;
        state.comments.push({
          id: uid('cm'),
          photoId: photo.id,
          authorId: who.id,
          authorName: who.name,
          body: text.slice(0, 500),
          createdAt: stamp,
          isDeleted: false,
          sample: true
        });
      });
      (seed.likes || []).forEach((l) => {
        const entry = albums[l.albumIndex];
        const photo = entry && entry.photos[l.photoIndex];
        const who = state.meta[l.by];
        if (!photo || !who) return;
        const idx = state.likes.findIndex((x) => x.photoId === photo.id && x.userId === who.id);
        if (idx >= 0) {
          state.likes.splice(idx, 1);
          return;
        }
        state.likes.push({ photoId: photo.id, userId: who.id, createdAt: stamp, sample: true });
      });
      state.meta.seeded = true;
      state.meta.lastAlbumId = albums.length ? albums[0].album.id : null;
      rebuildPhotoIndex();
      persist(['meta', 'albums', 'photos', 'comments', 'likes']);
      notify();
      return true;
    },

    resetAll() {
      state.meta = defaultMeta();
      state.albums = [];
      state.photos = [];
      state.comments = [];
      state.likes = [];
      state.anniversaries = [];
      state.wishes = [];
      state.checkins = [];
      state.outbox = [];
      state.failed = [];
      state.seq = 0;
      state.cursor = 0;
      state.ossPool = [];
      rebuildPhotoIndex();
      persist();
      notify();
    }
  };
}

module.exports = { createSeed };
