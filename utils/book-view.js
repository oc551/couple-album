const { dateLabel, dateKey } = require('./format.js');

function bookSpreads(photos) {
  return [{ type: 'cover' }].concat(
    (photos || []).map((p) => ({
      type: 'page',
      id: p.id,
      path: p.path,
      media: p.media || 'image',
      thumb: p.thumb,
      duration: p.duration || 0,
      caption: p.caption || '',
      note: p.note || '',
      tags: p.tags || [],
      place: p.place || '',
      dateText: dateLabel(p.takenAt),
      dateValue: dateKey(p.takenAt),
      favorite: !!p.favorite
    }))
  );
}

module.exports = { bookSpreads };
