const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, setupStore, makeLightbox, releaseWindow, boot } = require('./helpers/lightbox-harness.js');

function positionOf(inst, photoId) {
  return inst.data.slots.findIndex((s) => s.photoId === photoId && !s.edge);
}

function currentSlot(inst) {
  return inst.data.slots[inst.data.swiperCurrent];
}

test('slots ring uses stable photo ids as keys and keeps swiper current aligned after every swipe', () => {
  const { photos } = setupStore([{ caption: 'A' }, { caption: 'B' }, { caption: 'C' }, { caption: 'D' }]);
  const ids = photos.map((p) => p.id);
  const { inst } = makeLightbox();
  boot(inst, ids, 0);

  assert.equal(inst.data.slots.length, 3);
  assert.equal(inst.data.swiperCircular, true);
  assert.equal(inst.data.swiperCurrent, 0);
  assert.equal(currentSlot(inst).id, ids[0]);
  assert.equal(currentSlot(inst).slot, 0);
  for (const slot of inst.data.slots) {
    assert.ok(slot.photoId, 'every slot carries a stable photoId');
    if (!slot.edge) assert.equal(slot.id, slot.photoId, 'real slots are keyed by the photo id');
    assert.notEqual(slot.id, slot.photoId + ':' + slot.slot, 'key must never embed the relative slot');
  }

  // forward a -> b: a/b stay at their physical positions, c replaces the old edge clone
  const posB = positionOf(inst, ids[1]);
  inst.onSwiper({ detail: { current: posB } });
  releaseWindow(inst);
  assert.equal(inst.data.current.id, ids[1]);
  assert.equal(inst.data.index, 1);
  assert.equal(inst.data.swiperCurrent, posB);
  assert.equal(inst.data.swiperCurrent, 1);
  assert.equal(inst.data.slots[0].id, ids[0]);
  assert.equal(inst.data.slots[1].id, ids[1]);
  assert.equal(inst.data.slots[2].id, ids[2]);
  assert.equal(currentSlot(inst).id, ids[1]);
  assert.equal(currentSlot(inst).slot, 0);

  // forward b -> c: b/c stay, d replaces a at the wrapped slot
  const posC = positionOf(inst, ids[2]);
  assert.equal(posC, 2);
  inst.onSwiper({ detail: { current: posC } });
  releaseWindow(inst);
  assert.equal(inst.data.current.id, ids[2]);
  assert.equal(inst.data.index, 2);
  assert.equal(inst.data.swiperCurrent, posC);
  assert.equal(inst.data.slots[0].id, ids[3], 'next photo lands in the wrapped slot ahead of the current position');
  assert.equal(inst.data.slots[1].id, ids[1], 'previous photo keeps its node');
  assert.equal(inst.data.slots[2].id, ids[2], 'current photo keeps its node');
  assert.equal(currentSlot(inst).id, ids[2]);
  assert.equal(currentSlot(inst).slot, 0);
  assert.equal(new Set(inst.data.slots.map((s) => s.id)).size, 3);
});

test('boundary bounce at the tail keeps the current photo, zoom, playingId and drafts', () => {
  const { photos } = setupStore([{ caption: 'A' }, { caption: 'B' }, { caption: 'C' }, { caption: 'D' }]);
  const ids = photos.map((p) => p.id);
  const { inst, patches } = makeLightbox();
  boot(inst, ids, 3);
  assert.equal(inst.data.current.id, ids[3]);
  assert.equal(inst.data.index, 3);
  const edgePos = inst.data.slots.findIndex((s) => s.edge);
  assert.ok(edgePos >= 0, 'tail must expose an edge clone next to the last photo');
  assert.equal(inst.data.slots[edgePos].photoId, ids[3]);
  assert.equal(inst.data.slots[edgePos].slot, 1);

  inst.data.zoom = 2;
  inst._zoom = 2;
  inst.data.playingId = ids[3];
  inst.data.showMeta = true;
  inst.data.draft = { caption: '尾图草稿', takenAt: '2026-05-02', place: '旧地点' };
  inst.data.tagInput = '尾巴';
  patches.length = 0;
  inst.onSwiper({ detail: { current: edgePos } });
  releaseWindow(inst);

  assert.equal(inst.data.current.id, ids[3], 'bounce must not switch photo');
  assert.equal(inst.data.index, 3);
  assert.equal(inst.data.swiperCurrent, edgePos, 'swiper current must follow the native bounce slot');
  assert.equal(currentSlot(inst).id, ids[3]);
  assert.equal(currentSlot(inst).slot, 0);
  assert.equal(inst.data.zoom, 2);
  assert.equal(inst._zoom, 2);
  assert.equal(inst.data.playingId, ids[3]);
  assert.equal(inst.data.showMeta, true);
  assert.deepEqual(inst.data.draft, { caption: '尾图草稿', takenAt: '2026-05-02', place: '旧地点' });
  assert.equal(inst.data.tagInput, '尾巴');
  const merged = Object.assign({}, ...patches);
  assert.ok(!('zoom' in merged) && !('playingId' in merged) && !('draft' in merged), 'bounce must not reset drafts or zoom');

  // after the bounce the previous photo is reachable in the other direction
  const posC = positionOf(inst, ids[2]);
  assert.ok(posC >= 0);
  inst.onSwiper({ detail: { current: posC } });
  releaseWindow(inst);
  assert.equal(inst.data.current.id, ids[2]);
  assert.equal(inst.data.index, 2);
  assert.equal(inst.data.swiperCurrent, posC);
  assert.equal(currentSlot(inst).id, ids[2]);
});

test('swiping back to the first photo and bouncing at the head stays consistent', () => {
  const { photos } = setupStore([{ caption: 'A' }, { caption: 'B' }, { caption: 'C' }]);
  const ids = photos.map((p) => p.id);
  const { inst } = makeLightbox();
  boot(inst, ids, 0);
  inst.onSwiper({ detail: { current: positionOf(inst, ids[1]) } });
  releaseWindow(inst);
  inst.onSwiper({ detail: { current: positionOf(inst, ids[2]) } });
  releaseWindow(inst);
  assert.equal(inst.data.current.id, ids[2]);

  inst.onSwiper({ detail: { current: positionOf(inst, ids[1]) } });
  releaseWindow(inst);
  assert.equal(inst.data.current.id, ids[1]);
  inst.onSwiper({ detail: { current: positionOf(inst, ids[0]) } });
  releaseWindow(inst);
  assert.equal(inst.data.current.id, ids[0]);
  assert.equal(inst.data.index, 0);
  const edgePos = inst.data.slots.findIndex((s) => s.edge);
  assert.ok(edgePos >= 0, 'head must expose an edge clone before the first photo');
  assert.equal(inst.data.slots[edgePos].slot, -1);

  inst.onSwiper({ detail: { current: edgePos } });
  releaseWindow(inst);
  assert.equal(inst.data.current.id, ids[0]);
  assert.equal(inst.data.index, 0);
  assert.equal(inst.data.swiperCurrent, edgePos);
  assert.equal(currentSlot(inst).id, ids[0]);

  // forward from the bounced layout still lands on the second photo
  inst.onSwiper({ detail: { current: positionOf(inst, ids[1]) } });
  releaseWindow(inst);
  assert.equal(inst.data.current.id, ids[1]);
});

test('two-photo list keeps a sorted pair with circular off and matching current', () => {
  const { photos } = setupStore([{ caption: 'A' }, { caption: 'B' }]);
  const ids = photos.map((p) => p.id);
  const { inst } = makeLightbox();
  boot(inst, ids, 1);
  assert.equal(inst.data.current.id, ids[1]);
  assert.equal(inst.data.slots.length, 2);
  assert.equal(inst.data.swiperCircular, false);
  assert.deepEqual(inst.data.slots.map((s) => s.id), [ids[0], ids[1]]);
  assert.equal(inst.data.swiperCurrent, 1);
  assert.equal(currentSlot(inst).id, ids[1]);

  inst.onSwiper({ detail: { current: 0 } });
  releaseWindow(inst);
  assert.equal(inst.data.current.id, ids[0]);
  assert.equal(inst.data.index, 0);
  assert.equal(inst.data.swiperCurrent, 0);
  assert.deepEqual(inst.data.slots.map((s) => s.id), [ids[0], ids[1]]);

  inst.onSwiper({ detail: { current: 1 } });
  releaseWindow(inst);
  assert.equal(inst.data.current.id, ids[1]);
  assert.equal(inst.data.swiperCurrent, 1);
  assert.equal(currentSlot(inst).id, ids[1]);
});

test('single-photo list renders one circular-off slot and ignores out-of-range swiper events', () => {
  const { photos } = setupStore([{ caption: 'A' }]);
  const ids = photos.map((p) => p.id);
  const { inst } = makeLightbox();
  boot(inst, ids, 0);
  assert.equal(inst.data.slots.length, 1);
  assert.equal(inst.data.swiperCircular, false);
  assert.equal(inst.data.swiperCurrent, 0);
  assert.equal(inst.data.slots[0].id, ids[0]);
  inst.onSwiper({ detail: { current: 3 } });
  assert.equal(inst.data.current.id, ids[0]);
});

test('adjacent deletion is pruned so the ring skips it instead of faking a boundary', () => {
  const { store, photos } = setupStore([{ caption: 'A' }, { caption: 'B' }, { caption: 'C' }, { caption: 'D' }]);
  const ids = photos.map((p) => p.id);
  const { inst } = makeLightbox();
  boot(inst, ids, 0);
  store.deletePhoto(ids[1]);
  inst.refresh();
  releaseWindow(inst);
  assert.equal(inst.data.total, 3);
  assert.equal(inst.data.current.id, ids[0]);
  assert.equal(currentSlot(inst).id, ids[0]);
  assert.equal(inst.data.slots[(inst.data.swiperCurrent + 1) % 3].id, ids[2], 'next slot must skip the deleted photo');
  assert.equal(inst.data.slots.filter((s) => s.edge).length, 1, 'only the head boundary should carry an edge clone');

  inst.onSwiper({ detail: { current: positionOf(inst, ids[2]) } });
  releaseWindow(inst);
  assert.equal(inst.data.current.id, ids[2]);
  assert.equal(inst.data.index, 1);
  assert.equal(currentSlot(inst).id, ids[2]);
});

test('swiper markup keys items by stable id and binds the computed circular flag', () => {
  const wxml = fs.readFileSync(path.join(ROOT, 'components/lightbox/lightbox.wxml'), 'utf8');
  assert.match(wxml, /<swiper-item[^>]*wx:key="id"/);
  assert.match(wxml, /<swiper[^>]*circular="\{\{swiperCircular\}\}"/);
  assert.ok(!/wx:key="key"/.test(wxml), 'old relative-slot composite key must be gone');
});
