const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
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
  assert.ok(captured, 'book page must register a Page config');
  return captured;
}

function pageSpread(id, idx) {
  return {
    type: 'page',
    id,
    media: 'image',
    thumb: '/t/' + id + '.jpg',
    duration: 0,
    caption: 'cap-' + id,
    note: idx === 2 ? 'note-' + id : '',
    tags: [],
    place: 'place-' + id,
    dateText: '2026-05-0' + idx,
    dateValue: '2026-05-0' + idx,
    favorite: false,
    liked: id === 'p2',
    likeCount: id === 'p2' ? 3 : 0
  };
}

const SPREADS = [{ type: 'cover' }].concat([
  pageSpread('p1', 1),
  pageSpread('p2', 2),
  pageSpread('p3', 3),
  pageSpread('p4', 4)
]);

function makePage(cfg, startIndex) {
  const spreads = SPREADS.map((s) => Object.assign({}, s));
  const data = Object.assign({}, cfg.data, {
    index: startIndex,
    spread: spreads[startIndex],
    stackUnder: stackWindow(spreads, startIndex, DEPTH),
    following: false,
    portrait: true,
    albumId: 'album-test',
    albumTitle: '测试相册',
    coverThumb: '/cover.jpg',
    coverId: 'p1',
    coverMedia: 'image',
    spreadCount: spreads.length,
    rangeText: '2026.05.01 — 2026.05.04',
    liked: false,
    likeCount: 0,
    captionDraft: spreads[startIndex] && spreads[startIndex].caption || '',
    noteDraft: spreads[startIndex] && spreads[startIndex].note || '',
    placeDraft: spreads[startIndex] && spreads[startIndex].place || '',
    comments: []
  });
  const page = Object.assign({}, cfg, {
    data,
    _spreads: spreads,
    _visible: true,
    _useWorkletNow: false,
    _wl: { available: () => false },
    _memo: {},
    _drafts: Object.create(null),
    _draftTimers: Object.create(null),
    _paintBroken: true,
    _paintTimer: null,
    _flipTimer: null,
    _landTimer: null,
    _paintedAngle: 0,
    _paintedBack: false,
    _paintedPreview: 0,
    store: {
      likeCount: (id) => (id === 'p2' ? 3 : 0),
      likedBy: (id) => id === 'p2',
      commentsFor: () => [],
      snapshot: () => ({ meta: { sound: false } }),
      updatePhoto: () => null
    },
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

function installManualClock(options) {
  const useRaf = !!(options && options.raf);
  const prevNow = Date.now;
  const prevSetTimeout = global.setTimeout;
  const prevClearTimeout = global.clearTimeout;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCaf = globalThis.cancelAnimationFrame;
  let now = 1000;
  let seq = 0;
  let rafSeq = 0;
  const timers = new Map();
  const rafs = new Map();
  Date.now = () => now;
  global.setTimeout = (fn, ms) => {
    const id = ++seq;
    timers.set(id, { fn, at: now + Math.max(0, Number(ms) || 0) });
    return id;
  };
  global.clearTimeout = (id) => { timers.delete(id); };
  if (useRaf) {
    globalThis.requestAnimationFrame = (fn) => {
      const id = ++rafSeq;
      rafs.set(id, fn);
      return id;
    };
    globalThis.cancelAnimationFrame = (id) => { rafs.delete(id); };
  } else {
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
  }
  return {
    advance(ms) {
      now += ms;
      const due = [...timers.entries()].filter(([, t]) => t.at <= now).sort((a, b) => a[1].at - b[1].at);
      for (const [id, timer] of due) {
        if (!timers.has(id)) continue;
        timers.delete(id);
        timer.fn();
      }
      if (useRaf) {
        const frames = [...rafs.entries()];
        rafs.clear();
        frames.forEach(([, fn]) => fn());
      }
    },
    rafCount: () => rafs.size,
    restore() {
      Date.now = prevNow;
      global.setTimeout = prevSetTimeout;
      global.clearTimeout = prevClearTimeout;
      if (prevRaf === undefined) delete globalThis.requestAnimationFrame; else globalThis.requestAnimationFrame = prevRaf;
      if (prevCaf === undefined) delete globalThis.cancelAnimationFrame; else globalThis.cancelAnimationFrame = prevCaf;
    }
  };
}

function flipAndCommit(page, target, dir, startIndex) {
  if (startIndex !== undefined) {
    page.data.index = startIndex;
    page.data.spread = page._spreads[startIndex];
    page.data.stackUnder = stackWindow(page._spreads, startIndex, DEPTH);
  }
  const started = page.beginFlip(target, { dir, fromDrag: true, angle: 100 });
  assert.equal(started, true, 'flip should start');
  page._settle(true, 100, 0);
}

test('portrait next flip keeps the target card revealed while the leaf finishes turning', () => {
  const cfg = loadBookPage();
  const page = makePage(cfg, 1);
  flipAndCommit(page, 2, 'next', 1);
  assert.equal(page.data.index, 2, 'commit switches index at 90 degrees');
  assert.equal(page.data.spread.id, 'p2', 'commit mounts the target spread');
  assert.equal(page.data.following, true, 'leaf is still turning after commit');
  assert.deepEqual(ids(page.data.stackUnder), ['p2@1', 'p3@2'], 'reveal layer must stay on the target page, not jump to p3');
  page._stopFlip(true);
  assert.deepEqual(ids(page.data.stackUnder), ['p3@1', 'p4@2'], 'idle window after finish shows cards behind p2');
});

test('portrait prev flip keeps the revealed previous page across commit', () => {
  const cfg = loadBookPage();
  const page = makePage(cfg, 2);
  flipAndCommit(page, 1, 'prev', 2);
  assert.equal(page.data.index, 1);
  assert.equal(page.data.spread.id, 'p1');
  assert.equal(page.data.following, true);
  assert.deepEqual(ids(page.data.stackUnder), ['p1@1'], 'prev reveal must stay on p1 until the leaf lands');
});

test('portrait cover flip reveals page one under the turning cover instead of another cover', () => {
  const cfg = loadBookPage();
  const page = makePage(cfg, 0);
  flipAndCommit(page, 1, 'next', 0);
  assert.equal(page.data.spread.id, 'p1');
  assert.equal(page.data.following, true);
  assert.deepEqual(ids(page.data.stackUnder), ['p1@1', 'p2@2'], 'cover flip reveal must stay on page one after commit');
});

test('portrait prev-to-cover keeps the synthesized cover card across commit', () => {
  const cfg = loadBookPage();
  const page = makePage(cfg, 1);
  flipAndCommit(page, 0, 'prev', 1);
  assert.equal(page.data.spread.type, 'cover');
  assert.equal(page.data.following, true);
  assert.deepEqual(ids(page.data.stackUnder), ['cover@1'], 'cover reveal must survive commit until the leaf lands');
});

test('portrait under cards and flip face mirror the top card content (note + actions)', () => {
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/book/book.wxml'), 'utf8');
  const underStart = wxml.indexOf('wx:for="{{stackUnder}}"');
  const underEnd = wxml.indexOf('class="stack-top', underStart);
  assert.ok(underStart > 0 && underEnd > underStart, 'stack-under block must exist before stack-top');
  const under = wxml.slice(underStart, underEnd);
  assert.match(under, /class="stack-note"/, 'under card must render note to keep strip height identical');
  assert.match(under, /class="journal-actions"/, 'under card must render the action row footprint');
  assert.match(under, /card\.isCover/, 'under card must render the real cover frame when revealing the cover');

  const faceStart = wxml.indexOf('class="stack-flip-face"');
  const faceEnd = wxml.indexOf('class="follow-reverse', faceStart);
  assert.ok(faceStart > 0 && faceEnd > faceStart, 'stack-flip-face block must exist');
  const face = wxml.slice(faceStart, faceEnd);
  assert.match(face, /class="stack-note"/, 'flip face must render note');
  assert.match(face, /class="journal-actions"/, 'flip face must render the action row');

  const coverStart = wxml.indexOf('class="follow-cover-face"');
  const coverEnd = wxml.indexOf('class="stack-flip-face"', coverStart);
  const coverFace = wxml.slice(coverStart, coverEnd);
  assert.match(coverFace, /class="cover-copy"/, 'cover flip face must use the same cover-copy wrapper as the cover spread');
  assert.match(coverFace, /class="cover-hint"/, 'cover flip face must keep the cover hint line');
});

test('legacy drag paint flushes on the touchmove turn instead of waiting for a timer', () => {
  const cfg = loadBookPage();
  const page = makePage(cfg, 1);
  let sets = 0;
  const baseSetData = page.setData;
  page.setData = function (patch, cb) {
    sets += 1;
    return baseSetData.call(this, patch, cb);
  };
  page.beginFlip(2, { dir: 'next', fromDrag: true, angle: 0 });
  const afterBegin = sets;
  page.paintNow(30);
  assert.equal(sets, afterBegin + 1, 'paintNow must emit the new angle synchronously');
  assert.match(page.data.followStyle, /rotateY\(-30(\.0)?deg\)/);
  page._stopFlip(true);
});

test('portrait stack faces share one card chrome and action-row padding', () => {
  const css = fs.readFileSync(path.join(ROOT, 'pages/book/book.wxss'), 'utf8');
  const follow = css.match(/\.page\.stack\s+\.follow-leaf\s*\{[^}]*\}/);
  assert.ok(follow, '.page.stack .follow-leaf rule must exist');
  assert.match(follow[0], /border:\s*4rpx\s+solid/, 'portrait flip leaf must carry the same 4rpx card border as stack-top');
  assert.match(css, /\.page\.stack\s+\.stack-card\s+\.journal-actions/, 'under card action row must share stack-top padding');
  assert.match(css, /\.page\.stack\s+\.stack-flip-face\s+\.journal-actions/, 'flip face action row must share stack-top padding');
  const coverCard = css.match(/\.stack-card\.stack-cover\s*\{[^}]*\}/);
  assert.ok(coverCard, 'cover under card needs its own cover surface rule');
  assert.match(coverCard[0], /background:\s*var\(--k-cover-bg\)/, 'cover under card must reuse the cover gradient token');
});

test('a new touch during settle finishes the old flip and is not swallowed', () => {
  const clock = installManualClock();
  try {
    const cfg = loadBookPage();
    const page = makePage(cfg, 1);
    assert.equal(page.beginFlip(2, { dir: 'next', fromDrag: true, angle: 70 }), true);
    page._settle(true, 70, 0);
    assert.equal(page.data.following, true);
    assert.equal(page.data.index, 1, 'commit has not crossed 90 yet');
    assert.deepEqual(ids(page.data.stackUnder), ['p2@1', 'p3@2'], 'settle keeps the forward reveal window');
    assert.ok(page._flipTimer, 'legacy settle schedules a timer');
    let frames = 0;
    while (page.data.index === 1 && frames < 30) {
      clock.advance(16);
      frames++;
    }
    assert.equal(page.data.index, 2, 'spring must cross 90 and commit the target');
    assert.equal(page.data.following, true, 'leaf still lands after crossing');
    assert.deepEqual(ids(page.data.stackUnder), ['p2@1', 'p3@2'], 'reveal window stays on the committed target mid-settle');
    page.onCardStart({ touches: [{ clientX: 120, clientY: 200 }] });
    assert.ok(page._card, 'new touch must start a gesture instead of being ignored');
    assert.equal(page._card.x, 120);
    assert.equal(page._flip, null, 'old spring must be finalized');
    assert.equal(page._flipTimer, null);
    assert.equal(page.data.following, false);
    assert.equal(page.data.index, 2, 'committed index must survive takeover');
    assert.equal(page.data.spread.id, 'p2');
    assert.deepEqual(ids(page.data.stackUnder), ['p3@1', 'p4@2'], 'reveal window hands over to idle window at the committed index');
    page.onCardMove({ touches: [{ clientX: 100, clientY: 200 }] });
    assert.equal(page._cardEngaged, true, 'the new gesture engages on its first drag');
    assert.equal(page._flip && page._flip.target, 3, 'new drag targets the page after the committed one');
    page._stopFlip(true);
  } finally {
    clock.restore();
  }
});

test('takeover during a cancel settle keeps the index and accepts leaf, page, cover and stage touches', () => {
  const clock = installManualClock();
  try {
    const cfg = loadBookPage();
    let page = makePage(cfg, 2);
    page.beginFlip(1, { dir: 'prev', fromDrag: true, angle: 30 });
    page._settle(false, 30, 0);
    assert.deepEqual(ids(page.data.stackUnder), ['p1@1'], 'prev settle reveals the previous page');
    page.onCardStart({ touches: [{ clientX: 80, clientY: 90 }] });
    assert.ok(page._card && page._card.x === 80);
    assert.equal(page._flip, null);
    assert.equal(page._flipTimer, null);
    assert.equal(page.data.following, false);
    assert.equal(page.data.index, 2, 'cancelled settle must not move the index');
    assert.deepEqual(ids(page.data.stackUnder), ['p3@1', 'p4@2'], 'takeover restores idle window at the unchanged index');

    page = makePage(cfg, 2);
    page.beginFlip(1, { dir: 'prev', fromDrag: true, angle: 30 });
    page._settle(false, 30, 0);
    page.onLeafStart({ touches: [{ clientX: 50, clientY: 60 }] });
    assert.ok(page._leaf && page._leaf.x === 50, 'leaf touch must be accepted during settle');
    assert.equal(page._flip, null);
    assert.equal(page.data.following, false);

    page = makePage(cfg, 2);
    page.beginFlip(1, { dir: 'prev', fromDrag: true, angle: 30 });
    page._settle(false, 30, 0);
    page.onPageStart({ touches: [{ clientX: 70, clientY: 80 }] });
    assert.ok(page._page && page._page.x === 70, 'page touch must be accepted during settle');
    assert.equal(page._flip, null);

    page = makePage(cfg, 0);
    page.beginFlip(1, { dir: 'next', fromDrag: true, angle: 60 });
    page._settle(true, 60, 0);
    page.onCoverStart({ touches: [{ clientX: 100, clientY: 120 }] });
    assert.ok(page._cover && page._cover.x === 100, 'cover touch must be accepted during settle');
    assert.equal(page.data.index, 1, 'pending commit settle finalizes to the target on takeover');
    assert.equal(page.data.spread.id, 'p1');
    assert.equal(page._flip, null);
    assert.deepEqual(ids(page.data.stackUnder), ['p2@1', 'p3@2']);

    page = makePage(cfg, 1);
    page.beginFlip(2, { dir: 'next', fromDrag: true, angle: 50 });
    page._settle(true, 50, 0);
    page.onTouchStart({ touches: [{ clientX: 200, clientY: 100 }] });
    assert.ok(page._swipe && page._swipe.x === 200, 'stage swipe must be accepted during settle');
    assert.equal(page.data.index, 2);
    assert.equal(page._flip, null);
    assert.equal(page.data.following, false);
    page.onTouchEnd({ changedTouches: [{ clientX: 100, clientY: 100 }] });
    assert.equal(page._flip && page._flip.target, 3, 'new swipe after takeover drives the next page');
    page._stopFlip(true);
  } finally {
    clock.restore();
  }
});

test('settle takeover cancels a pending requestAnimationFrame tick and preserves the index', () => {
  const clock = installManualClock({ raf: true });
  try {
    const cfg = loadBookPage();
    const page = makePage(cfg, 2);
    page.beginFlip(1, { dir: 'prev', fromDrag: true, angle: 30 });
    page._settle(false, 30, 0);
    assert.ok(page._flipRaf !== null && page._flipRaf !== undefined, 'settle uses rAF when available');
    assert.equal(clock.rafCount(), 1);
    page.onCardStart({ touches: [{ clientX: 40, clientY: 50 }] });
    assert.ok(page._card && page._card.x === 40);
    assert.equal(page._flip, null);
    assert.equal(page._flipRaf, null);
    assert.equal(clock.rafCount(), 0, 'pending rAF must be cancelled on takeover');
    assert.equal(page.data.following, false);
    assert.equal(page.data.index, 2);
  } finally {
    clock.restore();
  }
});

test('touchcancel during drag settles back with a short bounce instead of the long spring', () => {
  const clock = installManualClock();
  try {
    const cfg = loadBookPage();
    const page = makePage(cfg, 2);
    page.beginFlip(1, { dir: 'prev', fromDrag: true, angle: 60 });
    page.onCardCancel();
    assert.ok(page._flip, 'cancel settle must be running');
    assert.equal(page._flip.quick, true, 'touchcancel must use the short cancel spring');
    assert.equal(page._flip.commitOnCross, false);
    assert.equal(page._flip.targetAngle, 0);
    assert.equal(page.data.index, 2, 'touchcancel never commits');
    let frames = 0;
    let sawIntermediate = false;
    while (page._flip && frames < 100) {
      clock.advance(16);
      frames++;
      if (page._flip && page._flip.angle > 0) sawIntermediate = true;
    }
    assert.equal(page._flip, null);
    assert.ok(sawIntermediate, 'cancel must animate a bounce, not finish in one tick');
    assert.ok(frames > 4 && frames < 30, 'cancel bounce must be short, got ' + frames + ' frames');
    assert.equal(page.data.following, false);
    assert.equal(page.data.index, 2);
    assert.equal(page._flipTimer, null);

    const leafPage = makePage(cfg, 1);
    leafPage.beginFlip(2, { dir: 'next', fromDrag: true, angle: 50 });
    leafPage.onLeafCancel();
    assert.equal(leafPage._flip.quick, true);
    assert.equal(leafPage._flip.targetAngle, 0);
    assert.equal(leafPage.data.index, 1);
    leafPage._stopFlip(true);
  } finally {
    clock.restore();
  }
});

test('legacy settle merges paint fields into one setData per frame and merges the 90 degree commit frame', () => {
  const clock = installManualClock();
  try {
    const cfg = loadBookPage();
    const page = makePage(cfg, 1);
    const patches = [];
    const base = page.setData;
    page.setData = function (patch, cb) {
      patches.push(patch);
      return base.call(this, patch, cb);
    };
    page.beginFlip(2, { dir: 'next', fromDrag: true, angle: 70 });
    patches.length = 0;
    page._settle(true, 70, 0);
    assert.equal(patches.length, 1, 'first settle tick emits one merged setData');
    const first = patches[0];
    ['followStyle', 'followShade', 'followGloss', 'shadowStyle'].forEach((key) => {
      assert.ok(key in first, 'merged paint patch must include ' + key);
    });
    assert.match(first.followStyle, /rotateY\(-7\d/);
    let crossing = null;
    let frames = 0;
    while (page.data.index === 1 && frames < 40) {
      const mark = patches.length;
      clock.advance(16);
      frames++;
      assert.ok(patches.length - mark <= 1, 'each legacy settle frame may emit at most one setData');
      if (page.data.index === 2) crossing = patches.slice(mark);
    }
    assert.equal(page.data.index, 2, 'spring must cross 90 degrees');
    assert.ok(crossing && crossing.length === 1, 'crossing frame must emit a single merged setData, got ' + (crossing && crossing.length));
    const merged = crossing[0];
    assert.equal(merged.index, 2, 'commit patch mounts the target spread');
    assert.equal(merged.preview, null);
    assert.equal(merged.previewOpacity, 0);
    const deg = Number((String(merged.followStyle).match(/rotateY\((-?[\d.]+)deg\)/) || [])[1]);
    assert.ok(deg <= -90 && deg > -178, 'crossing frame must carry the same-frame leaf angle, got ' + merged.followStyle);
    assert.ok('followShade' in merged && 'followGloss' in merged && 'shadowStyle' in merged, 'crossing frame must keep merged paint fields');
    assert.deepEqual(ids(merged.stackUnder), ['p2@1', 'p3@2'], 'commit frame must keep the reveal window');
    page._stopFlip(true);

    const finalPage = makePage(cfg, 1);
    const finalPatches = [];
    const baseFinal = finalPage.setData;
    finalPage.setData = function (patch, cb) {
      finalPatches.push(patch);
      return baseFinal.call(this, patch, cb);
    };
    finalPage.beginFlip(2, { dir: 'next', fromDrag: true, angle: 179 });
    finalPatches.length = 0;
    finalPage._settle(true, 179, 0);
    assert.equal(finalPatches.length, 1, 'a finish frame with a pending commit must still emit one merged setData');
    const last = finalPatches[0];
    assert.equal(last.following, false);
    assert.equal(last.index, 2);
    assert.equal(last.landing, true);
    assert.equal(last.preview, null);
    assert.equal(last.previewOpacity, 0);
    assert.deepEqual(ids(last.stackUnder), ['p3@1', 'p4@2'], 'finish frame must land on the idle window at the committed target');
    assert.equal(finalPage._flip, null);
    if (finalPage._landTimer) clearTimeout(finalPage._landTimer);
    finalPage._landTimer = null;
  } finally {
    clock.restore();
  }
});

test('legacy drag moves coalesce rapid paintNow calls into a trailing frame and stop clears the timer', () => {
  const clock = installManualClock();
  try {
    const cfg = loadBookPage();
    const page = makePage(cfg, 1);
    const patches = [];
    const base = page.setData;
    page.setData = function (patch, cb) {
      patches.push(patch);
      return base.call(this, patch, cb);
    };
    page.beginFlip(2, { dir: 'next', fromDrag: true, angle: 0 });
    patches.length = 0;
    page.paintNow(10);
    page.paintNow(20);
    page.paintNow(30);
    assert.equal(patches.length, 1, 'a burst of moves inside 10ms emits only the leading frame');
    assert.match(patches[0].followStyle, /rotateY\(-10(\.0)?deg\)/);
    clock.advance(10);
    assert.equal(patches.length, 2, 'burst must collapse into one trailing frame');
    const trailing = patches[patches.length - 1];
    assert.match(trailing.followStyle, /rotateY\(-30(\.0)?deg\)/, 'trailing frame must carry the latest angle');
    ['followStyle', 'followShade', 'followGloss', 'shadowStyle'].forEach((key) => {
      assert.ok(key in trailing, 'trailing paint patch must keep merged fields: ' + key);
    });
    page.paintNow(40);
    assert.ok(page._paintTimer, 'a move inside the next window schedules a trailing frame');
    page._stopFlip(true);
    assert.equal(page._paintTimer, null, 'stopping the flip must clear the pending paint timer');
    const afterStop = patches.length;
    clock.advance(20);
    assert.equal(patches.length, afterStop, 'no setData may fire after the flip stops');
  } finally {
    clock.restore();
  }
});
