const DEFAULTS = {
  rope: { offset: 0, albumId: null },
  book: { albumId: null, index: 0 },
  gallery: { segment: 'all', search: '', scrollTop: 0, visibleCount: 60 }
};

const states = {};

function readMode(mode) {
  return Object.assign({}, DEFAULTS[mode] || {}, states[mode] || {});
}

function writeMode(mode, patch) {
  states[mode] = Object.assign({}, readMode(mode), patch || {});
  return readMode(mode);
}

function clearMode(mode) {
  if (mode) delete states[mode];
  else Object.keys(states).forEach(key => delete states[key]);
}

module.exports = { readMode, writeMode, clearMode };
