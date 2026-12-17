'use strict';

const { monthKey } = require('./format.js');
const { galleryCols } = require('./layout.js');

function buildGalleryView(input) {
  const opts = input || {};
  const list = Array.isArray(opts.list) ? opts.list : [];
  const groups = Array.isArray(opts.groups) ? opts.groups : [];
  const selected = Array.isArray(opts.selected) ? opts.selected : [];
  const layout = opts.layout || {};
  const rawCols = Math.round(Number(opts.baseCols));
  const baseCols = Math.min(5, Math.max(2, Number.isFinite(rawCols) ? rawCols : 3));
  const unit = Number(layout.unit);
  const scale = Number.isFinite(unit) && unit > 0 ? unit : 1;

  const counts = Object.create(null);
  list.forEach(function (photo) {
    const key = monthKey(photo && (photo.takenAt || photo.createdAt));
    counts[key] = (counts[key] || 0) + 1;
  });

  const displayCols = galleryCols(baseCols, !!layout.pad, !!layout.landscape);
  const gridGapPx = layout.pad ? 10 : Math.round(5 * scale);
  const vertical = layout.pad ? 6 : Math.round(3 * scale);
  const gutter = Number.isFinite(Number(layout.gutter)) ? Math.round(Number(layout.gutter)) : 12;
  const viewport = Number.isFinite(Number(layout.width)) && Number(layout.width) > 0 ? Number(layout.width) : 375;
  const gridWidth = Math.min(viewport, 1100) - gutter * 2;
  const gridItemPx = Math.max(1, Math.floor((gridWidth - gridGapPx * (displayCols - 1)) / displayCols));

  const viewGroups = groups.map(function (group) {
    const items = Array.isArray(group.items) ? group.items : [];
    return {
      key: group.key,
      label: group.label,
      total: counts[group.key] || items.length,
      items: items.map(function (photo) {
        return {
          id: photo.id,
          thumb: photo.thumb320 || photo.thumb,
          media: photo.media || 'image',
          favorite: !!photo.favorite,
          isDeleted: !!photo.isDeleted,
          selected: selected.indexOf(photo.id) >= 0
        };
      })
    };
  });

  return {
    groups: viewGroups,
    displayCols: displayCols,
    gridGapPx: gridGapPx,
    gridPadding: [vertical, gutter, vertical, gutter],
    gridItemPx: gridItemPx
  };
}

module.exports = { buildGalleryView };
