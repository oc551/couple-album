const { togetherDays, nextAnniversary } = require('../format.js');
const { uid } = require('../id.js');

function createExtras(ctx) {
  const state = ctx.state;
  const commit = ctx.commit;
  const findPhoto = ctx.findPhoto;
  const now = ctx.now;
  return {
    statsHome() {
      return {
        days: togetherDays(state.meta),
        anniversary: nextAnniversary(state.meta),
        photoCount: this.livePhotos().length,
        albumCount: this.liveAlbums().length
      };
    },

    addAnniversary(input) {
      const it = input || {};
      const anni = {
        id: uid('an'),
        title: String(it.title || '纪念日'),
        date: it.date || '',
        repeatYearly: it.repeatYearly !== false,
        remind: !!it.remind,
        createdAt: now(),
        updatedAt: now()
      };
      state.anniversaries.push(anni);
      commit('upsert', 'anniversary', anni.id, anni);
      return anni;
    },

    updateAnniversary(id, patch) {
      const a = state.anniversaries.find((x) => x.id === id);
      if (!a) return null;
      Object.assign(a, patch);
      a.updatedAt = now();
      commit('upsert', 'anniversary', a.id, a);
      return a;
    },

    deleteAnniversary(id) {
      const idx = state.anniversaries.findIndex((x) => x.id === id);
      if (idx < 0) return false;
      state.anniversaries.splice(idx, 1);
      commit('delete', 'anniversary', id, null);
      return true;
    },

    anniversaries() {
      return state.anniversaries.slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
    },

    addWish(input) {
      const it = input || {};
      const wish = {
        id: uid('wi'),
        title: String(it.title || '愿望'),
        note: String(it.note || ''),
        status: 'wish',
        doneAt: null,
        donePhotoId: null,
        createdBy: state.meta.me.id,
        isDeleted: false,
        createdAt: now(),
        updatedAt: now()
      };
      state.wishes.push(wish);
      commit('upsert', 'wish', wish.id, wish);
      return wish;
    },

    completeWish(id, photoId) {
      const w = state.wishes.find((x) => x.id === id);
      if (!w) return null;
      if (photoId && !findPhoto(photoId)) return null;
      w.status = 'done';
      w.doneAt = now();
      w.donePhotoId = photoId || null;
      w.updatedAt = now();
      commit('upsert', 'wish', w.id, w);
      return w;
    },

    deleteWish(id) {
      const w = state.wishes.find((x) => x.id === id);
      if (!w) return null;
      w.isDeleted = true;
      w.updatedAt = now();
      commit('delete', 'wish', id, null);
      return w;
    },

    wishes() {
      return state.wishes.filter((w) => !w.isDeleted).sort((a, b) => a.createdAt - b.createdAt);
    },

    addCheckin(date, note, photoId) {
      const key = String(date || '');
      if (state.checkins.some((c) => c.date === key)) throw new Error('already checked in');
      const ck = {
        id: uid('ck'),
        date: key,
        note: String(note || '').slice(0, 200),
        photoId: photoId || null,
        createdBy: state.meta.me.id,
        createdAt: now()
      };
      state.checkins.push(ck);
      commit('upsert', 'checkin', ck.id, ck);
      return ck;
    },

    checkinMonth(monthKey) {
      const m = String(monthKey || '').slice(0, 7);
      return state.checkins.filter((c) => String(c.date).slice(0, 7) === m);
    },
  };
}

module.exports = { createExtras };
