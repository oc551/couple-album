'use strict';

function needsThumbs(photo) {
  return !!(
    photo &&
    (photo.media || 'image') === 'image' &&
    photo.path &&
    (!photo.thumb320 || !photo.thumb480)
  );
}

function planThumbMigration(photos, limit) {
  const max = Number.isFinite(Number(limit)) ? Math.max(1, Math.floor(Number(limit))) : 20;
  return (photos || []).filter(needsThumbs).slice(0, max);
}

async function migrateThumbs(options) {
  const opts = options || {};
  const store = opts.store;
  const makeThumbs = opts.makeThumbs;
  const isLocal = opts.isLocal || (() => true);
  if (!store || typeof store.photoById !== 'function') throw new Error('migrateThumbs requires store');
  if (typeof makeThumbs !== 'function') throw new Error('migrateThumbs requires makeThumbs');
  const candidates = planThumbMigration(store.livePhotos(), opts.limit).filter(function (photo) {
    return isLocal(photo.path);
  });
  const result = { scanned: candidates.length, migrated: 0, failed: 0 };
  for (const photo of candidates) {
    const current = store.photoById(photo.id);
    if (!current || !needsThumbs(current)) continue;
    try {
      const thumbs = await makeThumbs(current.path, { full: !current.thumb });
      const patch = {};
      if (thumbs && thumbs.thumb320) patch.thumb320 = thumbs.thumb320;
      if (thumbs && thumbs.thumb480) patch.thumb480 = thumbs.thumb480;
      if (!current.thumb && thumbs && thumbs.thumb) patch.thumb = thumbs.thumb;
      if (!patch.thumb320 && !patch.thumb480) {
        result.failed += 1;
        continue;
      }
      if (typeof store.patchLocalPhoto === 'function') store.patchLocalPhoto(current.id, patch);
      else store.updatePhoto(current.id, patch);
      result.migrated += 1;
    } catch (e) {
      result.failed += 1;
    }
  }
  return result;
}

module.exports = { needsThumbs, planThumbMigration, migrateThumbs };
