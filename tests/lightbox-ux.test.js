const test = require('node:test');
const assert = require('node:assert/strict');
const { setupStore, makeLightbox, releaseWindow, boot } = require('./helpers/lightbox-harness.js');
const { CLOSE_SPRING } = require('../components/lightbox/lightbox-gestures.js');

test('first frame with a valid source rect starts at the thumbnail entry state, never a full opaque veil', () => {
  const { photos } = setupStore([{ caption: 'A' }, { caption: 'B' }, { caption: 'C' }]);
  const ids = photos.map((p) => p.id);
  const { inst, patches } = makeLightbox({
    sourceRect: { left: 10, top: 20, width: 100, height: 80 },
    sourceId: ids[0]
  });
  inst._entryStarted = false;
  inst._entryArmedId = '';
  inst.rebuild(ids, 0);
  const first = patches[0];
  assert.ok(first, 'first render must setData');
  assert.equal(first.veilOpacity, 0, 'valid source rect must seed veilOpacity=0 before first paint');
  assert.equal(first.chromeOpacity, 0, 'chrome must not flash opaque before entry');
  assert.match(first.entryStyle, /^transform:translate3d\(/, 'entry transform must be pre-seeded at the thumbnail position');
  assert.match(first.entryStyle, /opacity:0\.000$/);
  const veilPatches = patches.filter((p) => Object.prototype.hasOwnProperty.call(p, 'veilOpacity'));
  assert.ok(veilPatches.length >= 1);
  assert.ok(veilPatches.every((p) => p.veilOpacity === 0), 'no pre-animation patch may jump back to opaque veil');
  assert.equal(inst.data.veilOpacity, 0);
  assert.equal(inst._entryStarted, true);
  assert.ok(inst._flipAnim, 'entry spring should be running');
  assert.equal(inst._flipAnim.target, 1);
  releaseWindow(inst);
});

test('entry without a source rect or with reduceMotion lands on the terminal state without residue', () => {
  const { store, photos } = setupStore([{ caption: 'A' }, { caption: 'B' }]);
  const ids = photos.map((p) => p.id);
  const noRect = makeLightbox();
  noRect.inst._entryStarted = false;
  noRect.inst.rebuild(ids, 0);
  assert.equal(noRect.patches[0].veilOpacity, 1);
  assert.equal(noRect.patches[0].chromeOpacity, 1);
  assert.equal(noRect.patches[0].entryStyle, '');
  assert.equal(noRect.inst._flipAnim, null);
  assert.equal(noRect.inst.data.entryStyle, '');
  assert.equal(noRect.inst.data.veilOpacity, 1);
  releaseWindow(noRect.inst);

  store.setMeta({ reduceMotion: true });
  const reduced = makeLightbox({
    sourceRect: { left: 10, top: 20, width: 100, height: 80 },
    sourceId: ids[0]
  });
  reduced.inst._entryStarted = false;
  reduced.inst.rebuild(ids, 0);
  assert.equal(reduced.patches[0].veilOpacity, 1, 'reduceMotion must skip the entry animation entirely');
  assert.equal(reduced.patches[0].entryStyle, '');
  assert.equal(reduced.inst._flipAnim, null);
  releaseWindow(reduced.inst);
});

test('entry with a mismatched sourceId falls back to the terminal state', () => {
  const { photos } = setupStore([{ caption: 'A' }, { caption: 'B' }]);
  const ids = photos.map((p) => p.id);
  const { inst, patches } = makeLightbox({
    sourceRect: { left: 10, top: 20, width: 100, height: 80 },
    sourceId: ids[1]
  });
  inst._entryStarted = false;
  inst.rebuild(ids, 0);
  assert.equal(patches[0].veilOpacity, 1);
  assert.equal(patches[0].entryStyle, '');
  assert.equal(inst._flipAnim, null);
  releaseWindow(inst);
});

test('closing keeps the snappy spring but settles within 260ms and still emits close', () => {
  const { photos } = setupStore([{ caption: 'A' }, { caption: 'B' }]);
  const ids = photos.map((p) => p.id);
  const { inst, events, patches } = makeLightbox({
    sourceRect: { left: 10, top: 20, width: 100, height: 80 },
    sourceId: ids[0]
  });
  boot(inst, ids, 0);
  inst._flipAnim = null;
  patches.length = 0;
  inst.close();
  assert.ok(inst._flipAnim, 'closing with a valid source rect must animate back');
  assert.equal(inst._flipAnim.target, 0);
  assert.ok(CLOSE_SPRING.restDelta > 0 && CLOSE_SPRING.restSpeed > 0);
  let elapsed = 0;
  while (inst._flipAnim && elapsed < 1000) {
    inst.tickFlip(16);
    elapsed += 16;
  }
  assert.equal(inst._flipAnim, null);
  assert.equal(events.filter((e) => e.name === 'close').length, 1, 'close event must fire exactly once');
  assert.ok(elapsed > 0 && elapsed <= 260, 'close animation should finish within 260ms, got ' + elapsed + 'ms');
  assert.match(inst.data.entryStyle, /opacity:0\.000$/);
  releaseWindow(inst);
});

test('closing without a valid source clears leftover entry state and closes immediately', () => {
  const { photos } = setupStore([{ caption: 'A' }]);
  const ids = photos.map((p) => p.id);
  const { inst, events } = makeLightbox();
  boot(inst, ids, 0);
  inst.data.entryStyle = 'transform:translate3d(0,0,0) scale(.5);opacity:0;';
  inst.data.veilOpacity = 0;
  inst.data.chromeOpacity = 0;
  inst.close();
  assert.equal(events.filter((e) => e.name === 'close').length, 1);
  assert.equal(inst.data.entryStyle, '');
  assert.equal(inst.data.veilOpacity, 1);
  assert.equal(inst.data.chromeOpacity, 1);
  assert.equal(inst._flipAnim, null);
  releaseWindow(inst);
});

test('same-photo store refresh keeps zoom/playingId and drafts, patching only material fields', () => {
  const { store, photos } = setupStore([{ caption: 'capA', place: 'placeA' }, { caption: 'capB' }]);
  const ids = photos.map((p) => p.id);
  const { inst, patches } = makeLightbox();
  boot(inst, ids, 0);
  inst.data.zoom = 2;
  inst._zoom = 2;
  inst.data.playingId = ids[0];
  inst.data.showMeta = true;
  inst.data.draft = { caption: '编辑中', takenAt: '2026-05-02', place: '' };
  inst.data.tagInput = '海边';
  inst.data.commentBody = '写一半';
  patches.length = 0;

  store.toggleLike(ids[0]);
  inst.refresh();
  assert.equal(inst.data.liked, true);
  assert.equal(inst.data.likeCount, 1);
  assert.equal(inst.data.zoom, 2, 'like refresh must not reset zoom');
  assert.equal(inst._zoom, 2, 'internal zoom tracker must not be reset either');
  assert.equal(inst.data.playingId, ids[0], 'like refresh must not clear playingId');
  assert.deepEqual(inst.data.draft, { caption: '编辑中', takenAt: '2026-05-02', place: '' });
  assert.equal(inst.data.tagInput, '海边');
  assert.equal(inst.data.commentBody, '写一半');
  const merged = Object.assign({}, ...patches);
  assert.ok(!('zoom' in merged), 'like refresh must not resend zoom');
  assert.ok(!('playingId' in merged), 'like refresh must not resend playingId');
  assert.ok(!('draft' in merged) && !('tagInput' in merged) && !('commentBody' in merged));
  assert.ok(!('slots' in merged) && !('swiperCurrent' in merged), 'unchanged window must not be resent');

  patches.length = 0;
  store.updatePhoto(ids[0], { favorite: true });
  inst.refresh();
  assert.equal(inst.data.zoom, 2);
  assert.equal(inst.data.playingId, ids[0]);
  assert.equal(inst.data.current.favorite, true, 'favorite flag must still reach the view');
  assert.ok(!('zoom' in Object.assign({}, ...patches)));

  patches.length = 0;
  store.patchLocalPhoto(ids[0], { path: '/cache/a-comp.jpg' });
  inst.refresh();
  assert.equal(inst.data.zoom, 2);
  assert.equal(inst.data.playingId, ids[0]);
  assert.equal(inst.data.current.displayPath, '/cache/a-comp.jpg');
  const mergedComp = Object.assign({}, ...patches);
  assert.ok('current' in mergedComp || 'slots' in mergedComp, 'comp arrival must refresh rendered media');

  patches.length = 0;
  store.addTag(ids[0], '新标签');
  inst.refresh();
  assert.equal(inst.data.zoom, 2);
  assert.equal(inst.data.playingId, ids[0]);
  assert.ok(inst.data.current.tags.includes('新标签'));
  assert.ok('current' in Object.assign({}, ...patches), 'in-place tag mutation must still push updated current to the view');
  assert.ok(!('zoom' in Object.assign({}, ...patches)) && !('playingId' in Object.assign({}, ...patches)));

  patches.length = 0;
  inst.refresh();
  assert.equal(patches.length, 0, 'refresh without material change must not setData');
  releaseWindow(inst);
});

test('meta drawer dirty state covers caption/date/place/tagInput/_place and clean close never writes', () => {
  const { store, photos } = setupStore([{ caption: '旧标题', place: '旧地点', takenAt: new Date(2026, 4, 2, 10, 20).getTime() }]);
  const ids = [photos[0].id];
  const { inst } = makeLightbox();
  boot(inst, ids, 0);
  const outboxBefore = store.snapshot().outbox.length;
  inst.toggleMeta();
  assert.equal(inst.data.showMeta, true);
  assert.equal(inst.isMetaDirty(), false);
  inst.toggleMeta();
  assert.equal(inst.data.showMeta, false);
  assert.equal(store.snapshot().outbox.length, outboxBefore, 'clean close must not write to store');

  inst.toggleMeta();
  inst.onDraft({ currentTarget: { dataset: { field: 'caption' } }, detail: { value: '新标题' } });
  assert.equal(inst.isMetaDirty(), true);
  inst.onDraft({ currentTarget: { dataset: { field: 'place' } }, detail: { value: '新地点' } });
  inst.onDraft({ currentTarget: { dataset: { field: 'takenAt' } }, detail: { value: '2026-06-03' } });
  inst.onTagInput({ detail: { value: ' 海边 ' } });
  inst.toggleMeta();
  assert.equal(inst.data.showMeta, false);
  const saved = store.photoById(ids[0]);
  assert.equal(saved.caption, '新标题');
  assert.equal(saved.place, '新地点');
  assert.equal(saved.takenAt, new Date(2026, 5, 3).getTime());
  assert.ok(saved.tags.includes('海边'));
  assert.equal(inst.data.tagInput, '');
  assert.equal(inst.isMetaDirty(), false);
  releaseWindow(inst);
});

test('tapping the mask closes a dirty meta drawer by auto-saving instead of dropping the draft', () => {
  const { store, photos } = setupStore([{ caption: '旧标题', place: '旧地点', takenAt: new Date(2026, 4, 2, 10, 20).getTime() }]);
  const ids = [photos[0].id];
  const { inst } = makeLightbox();
  boot(inst, ids, 0);
  inst.toggleMeta();
  inst.onDraft({ currentTarget: { dataset: { field: 'caption' } }, detail: { value: '遮罩关闭也要保存' } });
  inst.closeDrawer();
  assert.equal(inst.data.showMeta, false);
  const saved = store.photoById(ids[0]);
  assert.equal(saved.caption, '遮罩关闭也要保存');
  assert.equal(saved.takenAt, new Date(2026, 4, 2, 10, 20).getTime(), 'auto-save must keep original time-of-day');
  releaseWindow(inst);
});

test('switching photos auto-saves a dirty meta draft to the old photo and never leaks it into the next', () => {
  const { store, photos } = setupStore([
    { caption: 'capA', place: 'placeA', takenAt: new Date(2026, 4, 2, 10, 20).getTime() },
    { caption: 'capB', place: 'placeB', takenAt: new Date(2026, 4, 3, 9, 0).getTime() }
  ]);
  const ids = photos.map((p) => p.id);
  const { inst } = makeLightbox();
  boot(inst, ids, 0);
  inst.toggleMeta();
  inst.onDraft({ currentTarget: { dataset: { field: 'caption' } }, detail: { value: '只属于A' } });
  inst.onDraft({ currentTarget: { dataset: { field: 'place' } }, detail: { value: 'A的新地点' } });
  inst.onDraft({ currentTarget: { dataset: { field: 'takenAt' } }, detail: { value: '2026-06-09' } });
  inst.onTagInput({ detail: { value: 'A标签' } });
  inst._place = { lat: 30.5, lng: 120.2, city: '杭州' };
  const posB = inst.data.slots.findIndex((s) => s.globalIndex === 1);
  assert.ok(posB >= 0);
  inst.onSwiper({ detail: { current: posB } });

  const a = store.photoById(ids[0]);
  assert.equal(a.caption, '只属于A');
  assert.equal(a.place, 'A的新地点');
  assert.equal(a.takenAt, new Date(2026, 5, 9).getTime());
  assert.ok(a.tags.includes('A标签'));
  assert.equal(a.lat, 30.5);
  assert.equal(a.lng, 120.2);
  assert.equal(a.city, '杭州');

  const b = store.photoById(ids[1]);
  assert.equal(b.caption, 'capB', 'draft must not be applied to the next photo');
  assert.equal(b.place, 'placeB');
  assert.equal(b.takenAt, new Date(2026, 4, 3, 9, 0).getTime());
  assert.ok(!b.tags.includes('A标签'));
  assert.equal(typeof b.lat, 'undefined');
  assert.equal(b.city, '');

  assert.equal(inst.data.current.id, ids[1]);
  assert.equal(inst.data.showMeta, false);
  assert.equal(inst.data.tagInput, '');
  assert.deepEqual(inst.data.draft, { caption: '', takenAt: '', place: '' });
  assert.equal(inst._place, null);
  releaseWindow(inst);
});

test('closing the lightbox auto-saves a dirty meta draft before emitting close', () => {
  const { store, photos } = setupStore([{ caption: '旧标题', place: '', takenAt: new Date(2026, 4, 2, 10, 20).getTime() }]);
  const ids = [photos[0].id];
  const { inst, events } = makeLightbox();
  boot(inst, ids, 0);
  inst.toggleMeta();
  inst.onDraft({ currentTarget: { dataset: { field: 'caption' } }, detail: { value: '离开前保存' } });
  inst.close();
  assert.equal(events.filter((e) => e.name === 'close').length, 1);
  assert.equal(store.photoById(ids[0]).caption, '离开前保存');
  assert.equal(inst.data.showMeta, false);
  assert.equal(inst.data.showComments, false);
  releaseWindow(inst);
});

test('opening comments with a dirty meta draft flushes the draft first; tags stay instant but pending tagInput is saved', () => {
  const { store, photos } = setupStore([{ caption: '旧标题', place: '', takenAt: new Date(2026, 4, 2, 10, 20).getTime() }]);
  const ids = [photos[0].id];
  const { inst } = makeLightbox();
  boot(inst, ids, 0);
  inst.toggleMeta();
  inst.onDraft({ currentTarget: { dataset: { field: 'caption' } }, detail: { value: '切到评论前保存' } });
  inst.toggleComments();
  assert.equal(inst.data.showComments, true);
  assert.equal(inst.data.showMeta, false);
  assert.equal(store.photoById(ids[0]).caption, '切到评论前保存');

  inst.data.showComments = false;
  inst.toggleMeta();
  inst.onTagInput({ detail: { value: '回车前标签' } });
  assert.equal(inst.isMetaDirty(), true);
  inst.closeDrawer();
  assert.ok(store.photoById(ids[0]).tags.includes('回车前标签'));
  assert.equal(inst.data.tagInput, '');

  inst.toggleMeta();
  inst.onTagInput({ detail: { value: '即时标签' } });
  inst.addTag();
  assert.ok(store.photoById(ids[0]).tags.includes('即时标签'));
  assert.equal(inst.data.tagInput, '');
  assert.equal(inst.isMetaDirty(), false, 'instant tag save clears the pending draft');
  inst.removeTag({ currentTarget: { dataset: { tag: '即时标签' } } });
  assert.ok(!store.photoById(ids[0]).tags.includes('即时标签'));
  releaseWindow(inst);
});

test('switching photos without editing meta leaves existing captions/tags untouched', () => {
  const { store, photos } = setupStore([
    { caption: 'capA', place: 'placeA', tags: ['旧标签'], takenAt: new Date(2026, 4, 2, 10, 20).getTime() },
    { caption: 'capB', place: '', takenAt: new Date(2026, 4, 3, 9, 0).getTime() }
  ]);
  const ids = photos.map((p) => p.id);
  const { inst } = makeLightbox();
  boot(inst, ids, 0);
  const outboxBefore = store.snapshot().outbox.length;
  inst.onSwiper({ detail: { current: inst.data.slots.findIndex((s) => s.globalIndex === 1) } });
  const a = store.photoById(ids[0]);
  assert.equal(a.caption, 'capA', 'default empty draft must not overwrite a real caption');
  assert.equal(a.place, 'placeA');
  assert.deepEqual(a.tags, ['旧标签']);
  assert.equal(a.takenAt, new Date(2026, 4, 2, 10, 20).getTime());
  assert.equal(store.snapshot().outbox.length, outboxBefore, 'switching without edits must not emit metadata ops');
  assert.equal(inst.data.current.id, ids[1]);
  releaseWindow(inst);
});

test('comments carry mine flags from meta.me and only own comments can be deleted', () => {
  const { store, photos } = setupStore([{ caption: 'A' }]);
  const ids = [photos[0].id];
  store.addComment(ids[0], '我的评论');
  store.addComment(ids[0], 'TA 的评论', { id: 'u-other', name: 'TA' });
  const { inst } = makeLightbox();
  boot(inst, ids, 0);
  const mineComment = inst.data.comments.find((c) => c.body === '我的评论');
  const otherComment = inst.data.comments.find((c) => c.body === 'TA 的评论');
  assert.equal(mineComment.mine, true);
  assert.equal(otherComment.mine, false);

  inst.delComment({ currentTarget: { dataset: { id: otherComment.id } } });
  assert.ok(store.commentsFor(ids[0]).some((c) => c.body === 'TA 的评论'), 'other author comment must not be deleted');

  inst.delComment({ currentTarget: { dataset: { id: mineComment.id } } });
  assert.ok(!store.commentsFor(ids[0]).some((c) => c.body === '我的评论'));
  inst.refresh();
  assert.equal(inst.data.commentCount, 1);
  assert.equal(inst.data.comments[0].mine, false);
  releaseWindow(inst);
});
