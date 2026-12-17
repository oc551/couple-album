const { uid } = require('../id.js');

function createSocial(ctx) {
  const state = ctx.state;
  const commit = ctx.commit;
  const derivedCaches = ctx.derivedCaches;
  const now = ctx.now;
  return {
    toggleLike(photoId, userId) {
      const uidLocal = userId || state.meta.me.id;
      const idx = state.likes.findIndex((l) => l.photoId === photoId && l.userId === uidLocal);
      if (idx >= 0) {
        state.likes.splice(idx, 1);
        commit('delete', 'like', photoId + ':' + uidLocal, { photoId: photoId, userId: uidLocal });
        return false;
      }
      state.likes.push({ photoId: photoId, userId: uidLocal, createdAt: now() });
      commit('upsert', 'like', photoId + ':' + uidLocal, { photoId: photoId, userId: uidLocal });
      return true;
    },

    addComment(photoId, body, author) {
      const text = String(body || '').trim();
      if (!text) return null;
      const who = author || state.meta.me;
      const comment = {
        id: uid('cm'),
        photoId: photoId,
        authorId: who.id,
        authorName: who.name,
        body: text.slice(0, 500),
        createdAt: now(),
        isDeleted: false
      };
      state.comments.push(comment);
      commit('upsert', 'comment', comment.id, comment);
      return comment;
    },

    deleteComment(id) {
      const c = state.comments.find((x) => x.id === id);
      if (!c) return null;
      c.isDeleted = true;
      commit('delete', 'comment', id, null);
      return c;
    },

    commentsFor(photoId) {
      const list = derivedCaches().commentsGroup.get(photoId);
      return list ? list.slice() : [];
    },

    likeCount(photoId) {
      return derivedCaches().likesCount.get(photoId) || 0;
    },

    likedBy(photoId, userId) {
      const who = userId || state.meta.me.id;
      return state.likes.some((l) => l.photoId === photoId && l.userId === who);
    },
  };
}

module.exports = { createSocial };
