const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { bookSpreads } = require('../utils/book-view.js');
const { DEPTH, stackWindow } = require('../utils/book-stack.js');

const ROOT = path.join(__dirname, '..');
const WXML = path.join(ROOT, 'pages/book/book.wxml');
const WXSS = path.join(ROOT, 'pages/book/book.wxss');

function loadBookPage() {
  const prevPage = global.Page;
  const prevGetApp = global.getApp;
  let captured = null;
  global.Page = (cfg) => { captured = cfg; };
  global.getApp = () => ({ globalData: {} });
  try {
    delete require.cache[require.resolve(path.join(ROOT, 'pages/book/book.js'))];
    delete require.cache[require.resolve(path.join(ROOT, 'pages/book/flip-handlers.js'))];
    require(path.join(ROOT, 'pages/book/book.js'));
  } finally {
    global.Page = prevPage;
    global.getApp = prevGetApp;
  }
  assert.ok(captured, 'book page must register');
  return captured;
}

function photosFixture(ids) {
  const list = ids || ['p1', 'p2', 'p3', 'p4'];
  return list.map((id, i) => ({
    id,
    path: '/x/' + id + '.jpg',
    media: 'image',
    thumb: '/t/' + id + '.jpg',
    caption: 'cap-' + id,
    note: '',
    tags: [],
    place: 'place-' + id,
    takenAt: new Date(2026, 4, i + 1).getTime()
  }));
}

function makeStore(photos) {
  const state = { list: photos.map((p) => Object.assign({}, p)) };
  return {
    state,
    albumById: (id) => (id === 'album-test' ? { id: 'album-test', title: '测试相册', isDeleted: false } : null),
    albumPhotos: () => state.list.filter((p) => !p.isDeleted).slice(),
    snapshot: () => ({ meta: { bgId: 'bg-01', reduceMotion: false, sound: false } }),
    likeCount: () => 0,
    likedBy: () => false,
    commentsFor: () => [],
    photoById: (id) => state.list.find((p) => p.id === id && !p.isDeleted) || null,
    updatePhoto: () => null
  };
}

function makeBookPage(cfg, opts) {
  const o = opts || {};
  const photos = o.photos || photosFixture();
  const spreads = bookSpreads(photos);
  const startIndex = o.index === undefined ? 1 : o.index;
  const startSpread = spreads[startIndex] || null;
  const data = Object.assign({}, cfg.data, {
    index: startIndex,
    spread: startSpread,
    stackUnder: stackWindow(spreads, startIndex, DEPTH),
    following: false,
    portrait: o.portrait === undefined ? false : o.portrait,
    albumTitle: '测试相册',
    coverThumb: '/t/p1.jpg',
    coverId: 'p1',
    coverMedia: 'image',
    spreadCount: spreads.length,
    rangeText: '2026.05.01 — 2026.05.04',
    liked: false,
    likeCount: 0,
    captionDraft: startSpread && startSpread.caption || '',
    noteDraft: startSpread && startSpread.note || '',
    placeDraft: startSpread && startSpread.place || '',
    comments: [],
    tagInput: '',
    commentBody: ''
  });
  return Object.assign({}, cfg, {
    data,
    albumId: o.albumId || 'album-test',
    _spreads: spreads,
    _current: startSpread && startSpread.type === 'page' ? startSpread : null,
    _visible: true,
    _useWorkletNow: false,
    _wl: { available: () => false },
    _memo: { spread: {}, comments: {}, stackUnder: {}, preload: {} },
    _drafts: Object.create(null),
    _draftTimers: Object.create(null),
    _paintBroken: true,
    _paintTimer: null,
    _flipTimer: null,
    _landTimer: null,
    _paintedAngle: 0,
    _paintedBack: false,
    _paintedPreview: 0,
    _flip: null,
    _swipe: null,
    _leafHalfRight: 100,
    store: o.store || makeStore(photos),
    setData(patch, cb) {
      Object.assign(this.data, patch);
      if (cb) cb();
    }
  });
}

function withWx(mock, fn) {
  const prev = global.wx;
  global.wx = mock;
  try {
    return fn();
  } finally {
    if (prev === undefined) delete global.wx; else global.wx = prev;
  }
}

function rectQueryStub(rect, selectors) {
  const q = {
    select(sel) {
      if (selectors) selectors.push(sel);
      return q;
    },
    boundingClientRect(cb) {
      if (cb) cb(rect);
      return q;
    },
    exec() { return q; }
  };
  return { createSelectorQuery: () => q };
}

test('book refresh preloads the adjacent page thumbs around the current spread on double-page layouts', () => {
  const cfg = loadBookPage();
  const page = makeBookPage(cfg, { index: 2, portrait: false });
  page.refresh();
  assert.equal(page.data.spread.id, 'p2');
  assert.deepEqual(page.data.preload.map((p) => [p.id, p.direction, p.src]), [
    ['p1', 'prev', '/t/p1.jpg'],
    ['p3', 'next', '/t/p3.jpg']
  ]);
});

test('book preload stays safe on cover, last page, single-page and empty albums', () => {
  const cfg = loadBookPage();

  const cover = makeBookPage(cfg, { index: 0, portrait: false });
  cover.refresh();
  assert.deepEqual(cover.data.preload.map((p) => [p.id, p.direction]), [['p1', 'next']]);

  const last = makeBookPage(cfg, { index: 4, portrait: false });
  last.refresh();
  assert.deepEqual(last.data.preload.map((p) => [p.id, p.direction]), [['p3', 'prev']]);

  const legacy = photosFixture();
  legacy[0].thumb = '';
  legacy[0].compPath = '/c/p1.jpg';
  legacy[1].thumb = '';
  const legacyStore = makeStore(legacy);
  const legacyPage = makeBookPage(cfg, { photos: legacy, index: 1, portrait: false, store: legacyStore });
  legacyPage.refresh();
  assert.deepEqual(legacyPage.data.preload.map((p) => [p.id, p.src]), [['p2', '/x/p2.jpg']], 'old photos fall back to compPath then path');

  const legacyCover = makeBookPage(cfg, { photos: legacy, index: 0, portrait: false, store: makeStore(legacy) });
  legacyCover.refresh();
  assert.deepEqual(legacyCover.data.preload.map((p) => [p.id, p.src]), [['p1', '/c/p1.jpg']], 'raw photo compPath is used when the spread has no thumb');

  const single = makeBookPage(cfg, { photos: photosFixture(['only']), index: 1, portrait: false });
  single.refresh();
  assert.deepEqual(single.data.preload, [], 'a lone page has no neighbours');

  const singleCover = makeBookPage(cfg, { photos: photosFixture(['only']), index: 0, portrait: false });
  singleCover.refresh();
  assert.deepEqual(singleCover.data.preload.map((p) => [p.id, p.direction]), [['only', 'next']]);

  const empty = makeBookPage(cfg, { photos: [], index: 0, portrait: false });
  empty.refresh();
  assert.equal(empty.data.empty, true);
  assert.deepEqual(empty.data.preload, []);
});

test('book preload updates after flipping, deleting a page and refreshing changed thumbs', () => {
  const cfg = loadBookPage();
  const page = makeBookPage(cfg, { index: 2, portrait: false });
  page.refresh();
  assert.deepEqual(page.data.preload.map((p) => p.id), ['p1', 'p3']);

  page.data.reduceMotion = true;
  page.flipTo(3);
  assert.equal(page.data.index, 3);
  assert.equal(page.data.spread.id, 'p3');
  assert.deepEqual(page.data.preload.map((p) => p.id), ['p2', 'p4'], 'flip commit recomputes neighbours');

  const p4 = page.store.state.list.find((p) => p.id === 'p4');
  p4.isDeleted = true;
  page.refresh();
  assert.equal(page.data.index, 3);
  assert.equal(page.data.spread.id, 'p3');
  assert.deepEqual(page.data.preload.map((p) => p.id), ['p2'], 'deleted page must drop out of the preload list');

  const p2 = page.store.state.list.find((p) => p.id === 'p2');
  p2.thumb = '/t/p2-new.jpg';
  page.refresh();
  assert.deepEqual(page.data.preload.map((p) => [p.id, p.src]), [['p2', '/t/p2-new.jpg']], 'refresh picks up a changed thumb');
});

test('book portrait stack mode skips neighbours already rendered by stackUnder', () => {
  const cfg = loadBookPage();
  const page = makeBookPage(cfg, { index: 2, portrait: true });
  page.refresh();
  assert.equal(page.data.portrait, true);
  assert.deepEqual(page.data.stackUnder.map((c) => c.id), ['p3', 'p4']);
  assert.deepEqual(page.data.preload.map((p) => [p.id, p.direction]), [['p1', 'prev']]);
  assert.equal(
    page.data.preload.some((p) => page.data.stackUnder.some((c) => c.id === p.id)),
    false,
    'preload must not duplicate cards stackUnder already renders'
  );

  const cover = makeBookPage(cfg, { index: 0, portrait: true });
  cover.refresh();
  assert.deepEqual(cover.data.preload.map((p) => [p.id, p.direction]), [['p1', 'next']], 'cover mounts no stackUnder so the first page is preloaded');

  const last = makeBookPage(cfg, { index: 4, portrait: true });
  last.refresh();
  assert.deepEqual(last.data.preload.map((p) => [p.id, p.direction]), [['p3', 'prev']]);
});

test('book layout change recomputes preload between portrait stack and double-page layouts', () => {
  const cfg = loadBookPage();
  const page = makeBookPage(cfg, { index: 2, portrait: true });
  page.refresh();
  assert.deepEqual(page.data.preload.map((p) => p.id), ['p1']);
  page.onLayoutChange({ width: 800, height: 400, pad: true, landscape: true, unit: 1 });
  assert.equal(page.data.portrait, false);
  assert.deepEqual(page.data.preload.map((p) => [p.id, p.direction]), [['p1', 'prev'], ['p3', 'next']]);
  page.onLayoutChange({ width: 375, height: 812, pad: false, landscape: false, unit: 1 });
  assert.equal(page.data.portrait, true);
  assert.deepEqual(page.data.preload.map((p) => [p.id, p.direction]), [['p1', 'prev']]);
});

test('book wxml renders an invisible aria-hidden preload host without gesture bindings', () => {
  const wxml = fs.readFileSync(WXML, 'utf8');
  const marker = wxml.indexOf('class="book-preload"');
  assert.ok(marker > 0, 'preload host must exist in book.wxml');
  const open = wxml.lastIndexOf('<view', marker);
  const close = wxml.indexOf('</view>', marker);
  assert.ok(open >= 0 && close > open, 'preload host must be a closed view block');
  const block = wxml.slice(open, close + '</view>'.length);
  assert.match(block, /aria-hidden="true"/);
  assert.match(block, /wx:if="\{\{preload\.length\}\}"/);
  assert.match(block, /wx:for="\{\{preload\}\}"/);
  assert.match(block, /wx:key="id"/);
  assert.match(block, /<image[^>]*class="book-preload-img"[^>]*src="\{\{pre\.src\}\}"/);
  assert.doesNotMatch(block, /bind(tap|touchstart|touchmove|touchend)|catch(tap|touchstart)/, 'preload host must not bind gestures');
  assert.doesNotMatch(block, /\bk-tap\b/);

  const stackStart = wxml.indexOf('class="stack-top"');
  const leafStart = wxml.indexOf('<view class="leaf leaf-right"');
  assert.ok(marker < stackStart && marker < leafStart, 'preload host stays outside the guarded stack/leaf slices');

  const css = fs.readFileSync(WXSS, 'utf8');
  const rule = css.match(/\.book-preload\s*\{([^}]*)\}/);
  assert.ok(rule, '.book-preload rule must exist');
  assert.match(rule[1], /position:\s*absolute/);
  assert.match(rule[1], /pointer-events:\s*none/);
  assert.match(rule[1], /opacity:\s*0\b/);
  assert.match(rule[1], /width:\s*1px/);
  assert.match(rule[1], /height:\s*1px/);
  const img = css.match(/\.book-preload-img\s*\{([^}]*)\}/);
  assert.ok(img, '.book-preload-img rule must exist');
  assert.match(img[1], /pointer-events:\s*none/);
});

test('book openLightbox measures the visible portrait card and passes source rect/id', () => {
  const cfg = loadBookPage();
  const page = makeBookPage(cfg, { index: 2, portrait: true });
  const selectors = [];
  const rect = { left: 12, top: 34, width: 150, height: 190 };
  withWx(rectQueryStub(rect, selectors), () => page.openLightbox());
  assert.deepEqual(selectors, ['#bookStackPhoto'], 'portrait reads the top stacked card photo');
  assert.equal(page.data.lightboxOpen, true);
  assert.deepEqual(page.data.lightboxIds, ['p1', 'p2', 'p3', 'p4']);
  assert.equal(page.data.lightboxStart, 1);
  assert.equal(page.data.lightboxSourceId, 'p2');
  assert.deepEqual(page.data.lightboxRect, rect);
});

test('book openLightbox measures the left leaf photo on double-page layouts', () => {
  const cfg = loadBookPage();
  const page = makeBookPage(cfg, { index: 2, portrait: false });
  const selectors = [];
  const rect = { left: 8, top: 16, width: 180, height: 220 };
  withWx(rectQueryStub(rect, selectors), () => page.openLightbox());
  assert.deepEqual(selectors, ['#bookLeafPhoto'], 'double-page spread reads the left leaf photo');
  assert.equal(page.data.lightboxOpen, true);
  assert.equal(page.data.lightboxSourceId, 'p2');
  assert.deepEqual(page.data.lightboxRect, rect);
});

test('book openLightbox source ids and lightbox bindings match book.wxml', () => {
  const wxml = fs.readFileSync(WXML, 'utf8');
  const stackIdx = wxml.indexOf('id="bookStackPhoto"');
  assert.ok(stackIdx > 0, 'stack-top photo must carry #bookStackPhoto');
  const stackTag = wxml.slice(wxml.lastIndexOf('<view', stackIdx), wxml.indexOf('>', stackIdx) + 1);
  assert.match(stackTag, /class="stack-photo-wrap k-tap"/);
  assert.match(stackTag, /bindtap="openLightbox"/);

  const leafIdx = wxml.indexOf('id="bookLeafPhoto"');
  assert.ok(leafIdx > 0, 'current left leaf photo must carry #bookLeafPhoto');
  const leafTag = wxml.slice(wxml.lastIndexOf('<image', leafIdx), wxml.indexOf('>', leafIdx) + 1);
  assert.match(leafTag, /class="leaf-photo"/);
  assert.match(leafTag, /src="\{\{spread\.thumb\}\}"/);

  const lbIdx = wxml.indexOf('<lightbox ');
  assert.ok(lbIdx > 0);
  const lbTag = wxml.slice(lbIdx, wxml.indexOf('>', lbIdx) + 1);
  assert.match(lbTag, /source-rect="\{\{lightboxRect\}\}"/);
  assert.match(lbTag, /source-id="\{\{lightboxSourceId\}\}"/);
});

test('book openLightbox still opens when wx is missing, the query fails or returns null', async () => {
  const cfg = loadBookPage();
  const prevWx = global.wx;
  delete global.wx;
  try {
    const page = makeBookPage(cfg, { index: 2, portrait: false });
    assert.doesNotThrow(() => page.openLightbox());
    assert.equal(page.data.lightboxOpen, true);
    assert.equal(page.data.lightboxRect, null);
    assert.equal(page.data.lightboxSourceId, 'p2');
    assert.equal(page.data.lightboxStart, 1);
  } finally {
    if (prevWx !== undefined) global.wx = prevWx;
  }

  const nullPage = makeBookPage(cfg, { index: 2, portrait: true });
  withWx(rectQueryStub(null), () => nullPage.openLightbox());
  assert.equal(nullPage.data.lightboxOpen, true);
  assert.equal(nullPage.data.lightboxRect, null);
  assert.equal(nullPage.data.lightboxSourceId, 'p2');

  const throwPage = makeBookPage(cfg, { index: 2, portrait: true });
  withWx({ createSelectorQuery() { throw new Error('no view layer'); } }, () => {
    assert.doesNotThrow(() => throwPage.openLightbox());
  });
  assert.equal(throwPage.data.lightboxOpen, true);
  assert.equal(throwPage.data.lightboxRect, null);
  assert.equal(throwPage.data.lightboxSourceId, 'p2');

  const throwingSelect = makeBookPage(cfg, { index: 2, portrait: true });
  withWx({
    createSelectorQuery() {
      return {
        select() { throw new Error('selector failed'); },
        exec() { return this; }
      };
    }
  }, () => assert.doesNotThrow(() => throwingSelect.openLightbox()));
  assert.equal(throwingSelect.data.lightboxOpen, true);
  assert.equal(throwingSelect.data.lightboxRect, null);

  const silentPage = makeBookPage(cfg, { index: 2, portrait: true });
  withWx({
    createSelectorQuery() {
      const q = {
        select() { return q; },
        boundingClientRect() { return q; },
        exec() { return q; }
      };
      return q;
    }
  }, () => silentPage.openLightbox());
  assert.equal(silentPage.data.lightboxOpen, false, 'pending selector waits for the rect before mounting');
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(silentPage.data.lightboxOpen, true, 'silent selector must fall back to opening without rect');
  assert.equal(silentPage.data.lightboxRect, null);
  assert.equal(silentPage.data.lightboxSourceId, 'p2');
});

test('book openLightbox accepts an asynchronous boundingClientRect callback', () => {
  const cfg = loadBookPage();
  const page = makeBookPage(cfg, { index: 2, portrait: true });
  let pending = null;
  const rect = { left: 5, top: 6, width: 70, height: 90 };
  withWx({
    createSelectorQuery() {
      const q = {
        select() { return q; },
        boundingClientRect(cb) { pending = cb; return q; },
        exec() { return q; }
      };
      return q;
    }
  }, () => page.openLightbox());
  assert.equal(typeof pending, 'function');
  assert.equal(page.data.lightboxOpen, false);
  pending(rect);
  assert.equal(page.data.lightboxOpen, true);
  assert.equal(page.data.lightboxSourceId, 'p2');
  assert.deepEqual(page.data.lightboxRect, rect);
});

test('book closeLightbox and lightbox deletion clear the stored source rect and id', () => {
  const cfg = loadBookPage();
  const page = makeBookPage(cfg, { index: 2, portrait: true });
  const rect = { left: 0, top: 0, width: 100, height: 100 };
  withWx(rectQueryStub(rect), () => page.openLightbox());
  assert.deepEqual(page.data.lightboxRect, rect);
  assert.equal(page.data.lightboxSourceId, 'p2');
  page.closeLightbox();
  assert.equal(page.data.lightboxOpen, false);
  assert.equal(page.data.lightboxRect, null);
  assert.equal(page.data.lightboxSourceId, '');

  withWx(rectQueryStub(rect), () => page.openLightbox());
  assert.equal(page.data.lightboxSourceId, 'p2');
  page.onLightboxDeleted({ detail: { id: 'p2' } });
  assert.equal(page.data.lightboxRect, null);
  assert.equal(page.data.lightboxSourceId, '');
});
