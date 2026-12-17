const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { bookSpreads } = require('../utils/book-view.js');
const { DEPTH, stackWindow } = require('../utils/book-stack.js');

const ROOT = path.join(__dirname, '..');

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

function photosFixture() {
  return ['p1', 'p2', 'p3', 'p4'].map((id, i) => ({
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
  const list = photos.map((p) => Object.assign({}, p));
  return {
    albumById: (id) => (id === 'album-test' ? { id: 'album-test', title: '测试相册', isDeleted: false } : null),
    albumPhotos: () => list.slice(),
    snapshot: () => ({ meta: { bgId: 'bg-01', reduceMotion: false, sound: false } }),
    likeCount: (id) => (id === 'p2' ? 3 : 0),
    likedBy: (id) => id === 'p2',
    commentsFor: () => [],
    photoById: (id) => {
      const hit = list.find((p) => p.id === id);
      return hit || null;
    },
    updatePhoto: () => null
  };
}

function makeBookPage(cfg, opts) {
  const o = opts || {};
  const photos = o.photos || photosFixture();
  const spreads = bookSpreads(photos);
  const startIndex = o.index === undefined ? 1 : o.index;
  const data = Object.assign({}, cfg.data, {
    index: startIndex,
    spread: spreads[startIndex],
    stackUnder: stackWindow(spreads, startIndex, DEPTH),
    following: false,
    portrait: true,
    albumTitle: '测试相册',
    coverThumb: '/t/p1.jpg',
    coverId: 'p1',
    coverMedia: 'image',
    spreadCount: spreads.length,
    rangeText: '2026.05.01 — 2026.05.04',
    liked: false,
    likeCount: 0,
    captionDraft: spreads[startIndex] && spreads[startIndex].caption || '',
    noteDraft: spreads[startIndex] && spreads[startIndex].note || '',
    placeDraft: spreads[startIndex] && spreads[startIndex].place || '',
    comments: [],
    tagInput: '',
    commentBody: ''
  });
  const page = Object.assign({}, cfg, {
    data,
    albumId: o.albumId || 'album-test',
    _spreads: spreads,
    _current: spreads[startIndex] && spreads[startIndex].type === 'page' ? spreads[startIndex] : null,
    _visible: true,
    _useWorkletNow: false,
    _wl: { available: () => false },
    _memo: { spread: {}, comments: {}, stackUnder: {} },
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
  return page;
}

function ids(cards) {
  return (cards || []).map((c) => (c.isCover ? 'cover' : c.id) + '@' + c.depth);
}

test('a store refresh during a turn keeps the flip reveal window instead of jumping to the idle window', () => {
  const cfg = loadBookPage();
  const page = makeBookPage(cfg, { index: 1 });
  assert.equal(page.beginFlip(2, { dir: 'next', fromDrag: true, angle: 100 }), true);
  page._settle(true, 100, 0);
  assert.equal(page.data.following, true);
  assert.equal(page.data.index, 2);
  assert.deepEqual(ids(page.data.stackUnder), ['p2@1', 'p3@2']);
  page.refresh();
  assert.equal(page.data.index, 2, 'refresh must not rewind the committed index');
  assert.deepEqual(ids(page.data.stackUnder), ['p2@1', 'p3@2'], 'reveal must survive a store refresh while the leaf is still turning');
  page._stopFlip(true);
  assert.deepEqual(ids(page.data.stackUnder), ['p3@1', 'p4@2'], 'idle window returns only after the flip finishes');
});

test('book addPhoto surfaces a privacy-authorization denial and only opens the sheet when allowed', () => {
  const cfg = loadBookPage();
  const toasts = [];
  const prevWx = global.wx;
  let allow = false;
  global.wx = {
    requirePrivacyAuthorize(o) {
      if (!allow) {
        if (o && typeof o.fail === 'function') o.fail();
      } else if (o && typeof o.success === 'function') {
        o.success();
      }
    },
    showToast(o) { toasts.push(o.title); }
  };
  try {
    const page = makeBookPage(cfg, {});
    page.albumId = 'album-test';
    page.addPhoto();
    assert.ok(toasts.some((t) => /隐私/.test(t)), 'denying privacy must show a visible message, got ' + JSON.stringify(toasts));
    assert.equal(page.data.sheetOpen, false, 'denied privacy must not open the upload sheet');
    allow = true;
    page.addPhoto();
    assert.equal(page.data.sheetOpen, true, 'granted privacy opens the upload sheet');
    page.onSheetClose();
    assert.equal(page.data.sheetOpen, false, 'closing the sheet hides it');
  } finally {
    if (prevWx === undefined) delete global.wx; else global.wx = prevWx;
  }
});

test('book page routes addPhoto through the per-page upload-sheet component', () => {
  const json = JSON.parse(fs.readFileSync(path.join(ROOT, 'pages/book/book.json'), 'utf8'));
  assert.equal(json.usingComponents['upload-sheet'], '/components/upload-sheet/upload-sheet');
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/book/book.wxml'), 'utf8');
  assert.match(wxml, /<upload-sheet[^>]*open="\{\{sheetOpen\}\}"/);
  assert.match(wxml, /album-id="\{\{albumId\}\}"/);
  assert.match(wxml, /bind:confirm="onSheetConfirm"/);
  assert.match(wxml, /bind:close="onSheetClose"/);
  assert.match(wxml, /<sync-banner[^>]*state="\{\{syncState\}\}"/, 'book mounts the shared banner for upload queue status');
  assert.match(wxml, /pending="\{\{pending\}\}"/);
  const js = fs.readFileSync(path.join(ROOT, 'pages/book/book.js'), 'utf8');
  assert.doesNotMatch(js, /pickAndPersist/, 'legacy picker pipeline must be removed from the book page');
  const block = js.slice(js.indexOf('addPhoto()'), js.indexOf('deletePage()'));
  assert.match(block, /requirePrivacyAuthorize/);
  assert.match(block, /created\.length/);
  assert.match(block, /removePhotoFiles/);
  assert.match(block, /照片未加入/);
});

test('book upload sheet confirm refuses a deleted album and reclaims files', () => {
  const cfg = loadBookPage();
  const toasts = [];
  const removed = [];
  let addCalls = 0;
  const fsu = require('../utils/fs.js');
  const origRemove = fsu.removePhotoFiles;
  fsu.removePhotoFiles = (p) => { removed.push(p); };
  const prevWx = global.wx;
  global.wx = {
    showToast(o) { toasts.push(o.title); }
  };
  try {
    const page = makeBookPage(cfg, {});
    page.albumId = 'album-dead';
    page.store = Object.assign(makeStore(photosFixture()), {
      albumById: () => ({ id: 'album-dead', title: '已删', isDeleted: true }),
      addPhotos: () => { addCalls += 1; return [{ id: 'ghost' }]; }
    });
    page.refresh = () => {};
    page.flipTo = () => {};
    page.onSheetConfirm({ detail: { items: [{ path: '/tmp/a.jpg', thumb: '/tmp/a.jpg' }] } });
    assert.equal(addCalls, 0, 'photos must not be inserted into a deleted album');
    assert.equal(removed.length, 1, 'picked files must be reclaimed');
    assert.ok(toasts.some((t) => /照片未加入/.test(t)));
    assert.equal(page.data.sheetOpen, false, 'confirm always closes the sheet');
  } finally {
    fsu.removePhotoFiles = origRemove;
    if (prevWx === undefined) delete global.wx; else global.wx = prevWx;
  }
});

test('book upload sheet confirm inserts, flips to the new page and kicks uploads immediately', async () => {
  const cfg = loadBookPage();
  const fsu = require('../utils/fs.js');
  const origRemove = fsu.removePhotoFiles;
  fsu.removePhotoFiles = () => { throw new Error('must not cleanup a successful add'); };
  const prevWx = global.wx;
  const prevGetApp = global.getApp;
  let flipped = null;
  let refreshed = 0;
  let flushed = 0;
  let retried = 0;
  global.wx = { showToast() {} };
  const app = {
    globalData: {
      sync: { state: () => 'online', retryNow() { retried += 1; } },
      uploader: { flush() { flushed += 1; return Promise.resolve({ uploaded: 1, failed: 0 }); } }
    }
  };
  global.getApp = () => app;
  try {
    const page = makeBookPage(cfg, {});
    page.albumId = 'album-test';
    let addCalls = 0;
    page.store = Object.assign(makeStore(photosFixture()), {
      snapshot: () => ({ meta: { bgId: 'bg-01', reduceMotion: false, sound: false, serverUrl: 'http://pc' } }),
      addPhotos: () => { addCalls += 1; return [{ id: 'new1' }]; }
    });
    page.refresh = () => { refreshed += 1; };
    page.flipTo = (i) => { flipped = i; };
    page.setData({ sheetOpen: true });
    page.onSheetConfirm({ detail: { items: [{ path: '/tmp/a.jpg', thumb: '/tmp/a.jpg' }] } });
    await new Promise((r) => setImmediate(r));
    assert.equal(addCalls, 1);
    assert.equal(refreshed, 1, 'successful add refreshes the book');
    assert.equal(flipped, page._spreads.length - 1, 'successful add must flip to the newest page');
    assert.equal(page.data.sheetOpen, false);
    assert.equal(flushed, 1, 'server mode must flush the upload queue immediately after submit');
    assert.equal(retried, 1, 'sync retry follows the flush so metadata can be pushed');
  } finally {
    fsu.removePhotoFiles = origRemove;
    if (prevWx === undefined) delete global.wx; else global.wx = prevWx;
    if (prevGetApp === undefined) delete global.getApp; else global.getApp = prevGetApp;
  }
});

test('book draft flushes never write to a deleted photo', () => {
  const cfg = loadBookPage();
  const page = makeBookPage(cfg, {});
  let updates = 0;
  page.store = Object.assign(makeStore(photosFixture()), {
    photoById: (id) => ({ id, isDeleted: true }),
    updatePhoto: () => { updates += 1; return null; }
  });
  page.commitLocalPatch('p1', { caption: '草稿' });
  assert.equal(updates, 0, 'a flushed draft must not upsert a deleted photo');
});

test('switching pages clears tag and comment composers so drafts do not leak to the next page', () => {
  const cfg = loadBookPage();
  const page = makeBookPage(cfg, { index: 1 });
  const first = page.spreadPatch(1);
  assert.equal(first.index, 1);
  page.data.tagInput = '待添加的标签';
  page.data.commentBody = '写给 p1 的评论';
  const switched = page.spreadPatch(2);
  assert.equal(switched.tagInput, '', 'tag input must clear when the page changes');
  assert.equal(switched.commentBody, '', 'comment input must clear when the page changes');
  page.data.tagInput = '正在输入';
  const samePage = page.spreadPatch(2);
  assert.equal('tagInput' in samePage, false, 'refreshing the same page keeps in-progress input');
});

test('stage swipe honours reduceMotion by committing immediately without starting a flip animation', () => {
  const cfg = loadBookPage();
  const page = makeBookPage(cfg, { index: 1 });
  page.data.reduceMotion = true;
  page.onTouchStart({ touches: [{ clientX: 260, clientY: 200 }] });
  page.onTouchEnd({ changedTouches: [{ clientX: 100, clientY: 200 }] });
  assert.equal(page.data.index, 2, 'reduceMotion swipe must switch page immediately');
  assert.equal(page.data.following, false, 'no flip leaf may be mounted under reduceMotion');
  assert.equal(page._flip, null);
});

test('book portrait copy matches stacked cards and 手记 naming stays consistent', () => {
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/book/book.wxml'), 'utf8');
  const js = fs.readFileSync(path.join(ROOT, 'pages/book/book.js'), 'utf8');
  assert.doesNotMatch(wxml, /手账/, 'visible book copy must use 手记 consistently');
  assert.doesNotMatch(js, /手账/);
  const hints = wxml.match(/<text class="cover-hint">[^<]*<\/text>/g) || [];
  assert.equal(hints.length, 3, 'cover hint appears on cover spread, under cover and flip cover face');
  hints.forEach((tag) => {
    assert.match(tag, /\{\{portrait \? '[^']*' : '左右滑动翻页 · 右页写感受与标签'\}\}/, 'desktop copy may describe the right page, portrait must override it');
    const portraitCopy = tag.match(/\{\{portrait \? '([^']*)'/)[1];
    assert.ok(!/右页/.test(portraitCopy), 'portrait hint must not talk about a right page: ' + portraitCopy);
    assert.match(portraitCopy, /手记/);
  });
  const stackStart = wxml.indexOf('class="stack-top"');
  const stackEnd = wxml.indexOf('class="preview-half', stackStart);
  assert.ok(stackStart > 0 && stackEnd > stackStart, 'stack-top block must exist');
  const stack = wxml.slice(stackStart, stackEnd);
  assert.match(stack, /bindtap="openNote"[\s\S]*?aria-label="写手记和评论"[\s\S]*?<text class="j-text">手记<\/text>/, '手记 opens the note/comment sheet');
  assert.match(stack, /bindtap="openLightbox"[\s\S]*?aria-label="看大图并编辑标注"[\s\S]*?<text class="j-text">大图\/标注<\/text>/, 'annotation editing entry opens the lightbox');
  assert.match(wxml, /<text class="note-sheet-title">这一页的手记与评论<\/text>/);
  assert.match(wxml, /bindtap="closeNote"[\s\S]*?aria-label="收起手记"/);
});

test('book empty album renders an explicit empty state instead of a fake cover', () => {
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/book/book.wxml'), 'utf8');
  const emptyStart = wxml.indexOf('class="book-empty"');
  assert.ok(emptyStart > 0, 'empty state block must exist');
  const emptyEnd = wxml.indexOf('aria-label="加照片进这一夹"', emptyStart);
  const emptyBlock = wxml.slice(emptyStart, emptyEnd);
  assert.match(emptyBlock, /还没有照片/, 'empty state explains the album has no photos');
  assert.match(wxml, /bindtap="addPhoto"[\s\S]*?aria-label="加照片进这一夹"[\s\S]*?加照片进这一夹/);
  assert.match(wxml, /wx:if="\{\{spread\.type === 'cover' && !empty\}\}"/, 'fake cover must be hidden when empty');
  assert.match(wxml, /<text wx:if="\{\{!empty\}\}" class="book-pageind">/, 'page indicator must be hidden when empty');
  assert.match(wxml, /wx:if="\{\{!empty\}\}" class="book-foot"/, 'empty CTA merges with the bottom add button');
  assert.match(wxml, /wx:if="\{\{!empty\}\}" class="book-shadow"/);
  assert.match(wxml, /wx:if="\{\{portrait && !empty && \(spread\.type !== 'cover' \|\| following\)\}\}"/);

  const cfg = loadBookPage();
  const emptyPage = makeBookPage(cfg, { photos: [], index: 0 });
  emptyPage.refresh();
  assert.equal(emptyPage.data.empty, true, 'zero photos must switch to the empty state');
  assert.equal(emptyPage.data.spreadCount, 1);
  assert.equal(emptyPage.data.spread.type, 'cover', 'hidden cover spread keeps flip math stable');
  assert.equal(emptyPage.data.coverThumb, '');
  assert.equal(emptyPage.data.coverId, null);
  assert.equal(emptyPage.data.rangeText, '');
  assert.equal(emptyPage.data.index, 0);

  const fullPage = makeBookPage(cfg, { index: 1 });
  fullPage.refresh();
  assert.equal(fullPage.data.empty, false, 'albums with photos keep the normal book');
  assert.equal(fullPage.data.spreadCount, 5);
  assert.equal(fullPage.data.coverThumb, '/t/p1.jpg');
  assert.equal(fullPage.data.spread.id, 'p1');
});

test('book action and input containers swallow touchstart so child icons cannot start a gesture', () => {
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/book/book.wxml'), 'utf8');
  const leafStart = wxml.indexOf('<view class="leaf leaf-right"');
  const leafEnd = wxml.indexOf('<view class="page-edge"', leafStart);
  const leaf = wxml.slice(leafStart, leafEnd);
  const stackStart = wxml.indexOf('class="stack-top"');
  const stackEnd = wxml.indexOf('class="preview-half', stackStart);
  const stack = wxml.slice(stackStart, stackEnd);
  function containerHasGuard(text, cls) {
    const tags = (text.match(new RegExp('<view[^>]*class="[^"]*\\b' + cls + '\\b[^"]*"[^>]*>', 'g')) || []);
    assert.ok(tags.length >= 1, 'missing .' + cls);
    return tags.every((tag) => /catchtouchstart="noop"/.test(tag));
  }
  assert.equal(containerHasGuard(leaf, 'journal-actions'), true, 'right-page action row must stop gesture bubbling');
  assert.equal(containerHasGuard(leaf, 'journal-tags'), true, 'tag row must stop gesture bubbling');
  assert.equal(containerHasGuard(leaf, 'journal-inputrow'), true, 'comment input row must stop gesture bubbling');
  assert.equal(containerHasGuard(stack, 'journal-actions'), true, 'stacked-card action row must stop gesture bubbling');
  // 滚动评论区的深层文本才是事件 target；仅在外层挂 data-nodrag 不生效，必须覆盖到文本节点。
  const comments = leaf.slice(leaf.indexOf('<scroll-view class="journal-comments"'), leaf.indexOf('<view class="journal-inputrow"'));
  ["journal-comments", "j-comment", "j-comment-author", "j-comment-body", "j-comment-del"].forEach((cls) => {
    const tags = comments.match(new RegExp('<[a-z-]+[^>]*class="[^"]*\\b' + cls + '\\b[^"]*"[^>]*>', 'g')) || [];
    assert.ok(tags.length >= 1, 'missing .' + cls + ' in comment list');
    assert.equal(tags.every((t) => /data-nodrag="1"/.test(t)), true, '.' + cls + ' must carry data-nodrag so its text target cannot start a flip');
  });
  const cfg = loadBookPage();
  assert.equal(typeof cfg.noop, 'function', 'book page must provide the noop touch catcher');
});
