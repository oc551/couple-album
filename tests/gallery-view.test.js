const test = require('node:test');
const assert = require('node:assert/strict');
const { buildGalleryView } = require('../utils/gallery-view.js');

const list = [
  { id: 'a', thumb: 'a.jpg', thumb320: 'a-320.jpg', favorite: true, takenAt: '2026-05-02T10:00:00' },
  { id: 'b', thumb: 'b.jpg', takenAt: '2026-05-03T10:00:00' },
  { id: 'c', thumb: 'c.jpg', takenAt: '2026-04-03T10:00:00', isDeleted: true }
];
const groups = [
  { key: '2026-05', label: '2026 年 5 月', items: [list[0], list[1]] },
  { key: '2026-04', label: '2026 年 4 月', items: [list[2]] }
];

test('phone model keeps month totals from the full list, not the window', () => {
  const view = buildGalleryView({
    list: list,
    groups: groups,
    selected: ['b'],
    baseCols: 3,
    layout: { width: 390, pad: false, landscape: false, unit: 1, gutter: 14 }
  });
  assert.equal(view.displayCols, 3);
  assert.equal(view.gridGapPx, 5);
  assert.deepEqual(view.gridPadding, [3, 14, 3, 14]);
  assert.equal(view.gridItemPx, 117);
  assert.equal(view.groups[0].total, 2);
  assert.equal(view.groups[1].total, 1);
  assert.equal(view.groups[0].items[1].selected, true);
  assert.equal(view.groups[0].items[0].favorite, true);
  assert.equal(view.groups[0].items[0].thumb, 'a-320.jpg', 'gallery prefers the 320 variant');
  assert.equal(view.groups[0].items[1].thumb, 'b.jpg', 'legacy photos fall back to the 960 thumb');
  assert.equal(view.groups[1].items[0].isDeleted, true);
});

test('tablet model derives columns and px spacing without mutating inputs', () => {
  const view = buildGalleryView({
    list: list,
    groups: groups,
    selected: [],
    baseCols: 3,
    layout: { width: 800, pad: true, landscape: true, unit: 0.8, gutter: 24 }
  });
  assert.equal(view.displayCols, 7);
  assert.equal(view.gridGapPx, 10);
  assert.deepEqual(view.gridPadding, [6, 24, 6, 24]);
  assert.equal(view.gridItemPx, 98);
  assert.equal(list.length, 3);
  assert.equal(groups[0].items.length, 2);
});

test('empty groups and invalid input remain safe', () => {
  const view = buildGalleryView({
    list: null,
    groups: [{ key: '2026-01', label: 'x', items: [] }],
    selected: null,
    baseCols: 99,
    layout: {}
  });
  assert.equal(view.groups[0].total, 0);
  assert.equal(view.displayCols >= 2 && view.displayCols <= 8, true);
  assert.ok(Array.isArray(view.gridPadding));
});
