const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createStore, memoryStorage } = require('../utils/store.js');

const ROOT = path.join(__dirname, '..');

function loadRopePage() {
  const prevPage = global.Page;
  let captured = null;
  global.Page = (cfg) => { captured = cfg; };
  try {
    delete require.cache[require.resolve(path.join(ROOT, 'pages/rope/rope.js'))];
    delete require.cache[require.resolve(path.join(ROOT, 'pages/rope/drag-handlers.js'))];
    require(path.join(ROOT, 'pages/rope/rope.js'));
  } finally {
    global.Page = prevPage;
  }
  assert.ok(captured, 'rope page must register');
  return captured;
}

function makeRopePage(overrides) {
  const cfg = overrides && overrides.cfg ? overrides.cfg : loadRopePage();
  const patches = [];
  const page = Object.assign({}, cfg, {
    data: JSON.parse(JSON.stringify(cfg.data)),
    _layout: { unit: 0.5 },
    _memo: { clips: {}, styles: {}, svg: {}, pins: {}, lastYear: {}, recent: {} },
    _clock: {
      starts: 0,
      cancels: 0,
      start() { this.starts += 1; },
      cancel() { this.cancels += 1; },
      isRunning: () => false
    },
    _sceneShared: null,
    _useWorkletNow: false,
    _dragWorkletNow: false,
    _dragVisible: false,
    _sceneOffset: 0,
    _sway: 0,
    _lastSway: 0,
    panning: false,
    _pan: null,
    _panInertia: null,
    _swaySpring: null,
    ropeRect: { left: 0, top: 100, right: 390, bottom: 400, width: 390, height: 300 },
    ropeG: { albumW: 88, slot: 118, trackW: 500, tMin: 0.07, tMax: 0.93 },
    trashRect: { left: 100, top: 700, width: 190, height: 40 },
    windowWidth: 390,
    layout: { albumW: 88, trackW: 500, winW: 390 },
    store: {
      albumById: (id) => (id === 'a' ? { id: 'a', title: '夹A' } : null),
      ropeAlbums: () => [{ id: 'a', order: 0.5 }],
      snapshot: () => ({ meta: { sound: false, serverUrl: '' } }),
      setMeta() {},
      setAlbumOrder() {}
    },
    setData(patch, cb) {
      patches.push(patch);
      Object.assign(this.data, patch);
      if (cb) cb();
    }
  }, overrides && overrides.page ? overrides.page : {});
  page.data.clips = [{ id: 'a', left: 100, top: 40, swayFactor: 1 }];
  return { page, patches };
}

function withWx(stub, fn) {
  const prev = global.wx;
  global.wx = Object.assign({
    nextTick(cb) { cb(); },
    createSelectorQuery() {
      return {
        select() { return this; },
        boundingClientRect() { return this; },
        exec() { return this; }
      };
    }
  }, stub || {});
  try {
    return fn();
  } finally {
    if (prev === undefined) delete global.wx;
    else global.wx = prev;
  }
}

function withGetApp(app, fn) {
  const prev = global.getApp;
  global.getApp = () => app;
  try {
    return fn();
  } finally {
    if (prev === undefined) delete global.getApp;
    else global.getApp = prev;
  }
}

test('releasing a long-pressed clip must not open the album or keep dragging after the action sheet', () => {
  const sheets = [];
  withWx({
    showActionSheet(o) { sheets.push(o); }
  }, () => {
    let opened = 0;
    const { page } = makeRopePage({ page: { openBook() { opened += 1; } } });
    page.onClipTouchStart({ currentTarget: { dataset: { id: 'a' } }, touches: [{ clientX: 120, clientY: 160 }] });
    page.onClipLongPress({ currentTarget: { dataset: { id: 'a' } } });
    assert.equal(sheets.length, 1, 'long press opens the action sheet');
    page.onPageTouchMove({ touches: [{ clientX: 150, clientY: 220 }] });
    page.onPageTouchEnd({ changedTouches: [{ clientX: 150, clientY: 220 }] });
    assert.equal(opened, 0, 'long press release must not navigate to the book');
    assert.strictEqual(page._drag, null, 'long press gesture must be dropped without springing');

    const second = makeRopePage({ page: { openBook() { opened += 1; } } });
    second.page.onClipTouchStart({ currentTarget: { dataset: { id: 'a' } }, touches: [{ clientX: 120, clientY: 160 }] });
    second.page.onClipLongPress({ currentTarget: { dataset: { id: 'a' } } });
    second.page.onPageTouchEnd({ changedTouches: [{ clientX: 120, clientY: 160 }] });
    assert.equal(opened, 0, 'long press release without movement must not navigate either');
    assert.strictEqual(second.page._drag, null);
  });
});

test('long press on a clip whose album vanished does not throw or open menus', () => {
  let sheets = 0;
  withWx({
    showActionSheet() { sheets += 1; }
  }, () => {
    const { page } = makeRopePage({
      page: {
        store: {
          albumById: () => null,
          ropeAlbums: () => [],
          snapshot: () => ({ meta: { sound: false, serverUrl: '' } }),
          setMeta() {}
        }
      }
    });
    page.onClipTouchStart({ currentTarget: { dataset: { id: 'ghost' } }, touches: [{ clientX: 120, clientY: 160 }] });
    assert.doesNotThrow(() => page.onClipLongPress({ currentTarget: { dataset: { id: 'ghost' } } }));
    assert.equal(sheets, 0);
    page.resetDrag();
  });
});

test('rope sheet confirm rejects a deleted album without inserting ghost photos', () => {
  const toasts = [];
  const removed = [];
  let addCalls = 0;
  const fsu = require('../utils/fs.js');
  const origRemove = fsu.removePhotoFiles;
  fsu.removePhotoFiles = (p) => { removed.push(p); };
  try {
    withWx({
      showToast(o) { toasts.push(o.title); }
    }, () => {
      const { page } = makeRopePage({
        page: {
          store: {
            createAlbum: () => ({ id: 'new-album' }),
            albumById: () => ({ id: 'al-dead', isDeleted: true }),
            addPhotos: () => { addCalls += 1; return [{ id: 'ghost' }]; },
            snapshot: () => ({ meta: { sound: false, serverUrl: '' } })
          }
        }
      });
      page.onSheetConfirm({ detail: { albumId: 'al-dead', items: [{ path: '/tmp/a.jpg', thumb: '/tmp/a.jpg' }] } });
      assert.equal(addCalls, 0, 'must not add photos to a deleted album');
      assert.equal(removed.length, 1, 'picked files must be reclaimed');
      assert.ok(toasts.some((t) => /照片未加入/.test(t)));
    });
  } finally {
    fsu.removePhotoFiles = origRemove;
  }
});

test('rope sheet confirm creates the default album title through the store rule', () => {
  const store = createStore(memoryStorage(), { legacyBgMigration: null });
  store.setMeta({ sound: false });
  withWx({ showToast() {} }, () => {
    withGetApp({ globalData: {} }, () => {
      const { page } = makeRopePage({
        page: {
          store,
          setData(patch, cb) { Object.assign(this.data, patch); if (cb) cb(); }
        }
      });
      page.onSheetConfirm({ detail: { albumId: '', items: [{ path: '/tmp/a.jpg', thumb: '/tmp/a.jpg' }] } });
      page.onSheetConfirm({ detail: { albumId: '', items: [{ path: '/tmp/b.jpg', thumb: '/tmp/b.jpg' }] } });
      const titles = store.liveAlbums().map((a) => a.title);
      assert.equal(titles.length, 2);
      assert.match(titles[0], /^回忆 · \d{4}-\d{2}-\d{2}$/);
      assert.notEqual(titles[0], titles[1], 'two same-day albums must not share the exact same default title');
      assert.match(titles[1], /（2）$/);
    });
  });
});

test('worklet pan release starts inertia from the live scene offset instead of the stale data offset', () => {
  const { page } = makeRopePage({});
  page._useWorkletNow = true;
  page._sceneShared = {
    offset: { value: 0 },
    dragX: { value: 0 },
    dragY: { value: 0 },
    tilt: { value: '' },
    shadowT: { value: '' },
    shadowO: { value: 0 },
    hlT: { value: '' },
    hlO: { value: 0 }
  };
  page.data.maxOffset = -300;
  page._sceneOffset = 0;
  page.onTrackStart({ touches: [{ clientX: 300, clientY: 180 }] });
  page.onPageTouchMove({ touches: [{ clientX: 240, clientY: 180 }] });
  assert.equal(page._sceneOffset, -60);
  assert.equal(page.data.offset, 0, 'worklet pan keeps data.offset untouched while dragging');
  page._pan.samples = [{ t: 0, x: 240 }];
  page.releasePan(false);
  assert.ok(page._panInertia, 'release must create inertia');
  const state = page._panInertia.getState();
  assert.ok(Math.abs(state.value - (-60)) < 1e-6, 'inertia origin must be the live offset, got ' + state.value);
  assert.ok(Math.abs(state.target - (-60)) < 1e-6, 'zero-velocity inertia must stay at the live offset');
});

test('rope drop animation rejects repeats and clears its timer on unload', () => {
  const cfg = loadRopePage();
  const prevSetTimeout = global.setTimeout;
  const prevClearTimeout = global.clearTimeout;
  let nextId = 0;
  const scheduled = [];
  const cleared = [];
  global.setTimeout = (fn, ms) => { const id = ++nextId; scheduled.push({ id, fn, ms }); return id; };
  global.clearTimeout = (id) => { cleared.push(id); };
  try {
    const { page } = makeRopePage({ cfg, page: { _visible: true } });
    page.flashDrop('a');
    assert.equal(page.data.dropId, 'a');
    assert.equal(scheduled.length, 1);
    assert.equal(scheduled[0].ms, 600);
    page.flashDrop('b');
    assert.equal(scheduled.length, 2);
    assert.deepEqual(cleared, [1], 'a second drop animation must cancel the pending timer');
    assert.equal(page.data.dropId, 'b');
    page.onUnload();
    assert.deepEqual(cleared, [1, 2], 'unload must cancel the pending drop animation timer');
  } finally {
    global.setTimeout = prevSetTimeout;
    global.clearTimeout = prevClearTimeout;
  }
});

test('rope sheet confirm reports failed offline delivery instead of swallowing it', async () => {
  const store = createStore(memoryStorage(), { legacyBgMigration: null });
  store.setMeta({ sound: false, serverUrl: 'http://pc:3000' });
  const toasts = [];
  let flushed = 0;
  const prevWx = global.wx;
  const prevApp = global.getApp;
  global.wx = { showToast(o) { toasts.push(o.title); } };
  global.getApp = () => ({
    globalData: {
      sync: { state: () => 'offline' },
      ossFlush: () => { flushed += 1; return Promise.resolve({ uploaded: 0, queued: 0, failed: 1, errors: [{ id: 'x', reason: 'upload-failed' }] }); }
    }
  });
  try {
    const { page } = makeRopePage({
      page: {
        store,
        setData(patch, cb) { Object.assign(this.data, patch); if (cb) cb(); }
      }
    });
    page.onSheetConfirm({ detail: { albumId: '', items: [{ path: '/tmp/a.jpg', thumb: '/tmp/a.jpg' }] } });
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.equal(flushed, 1);
    assert.ok(toasts.some((t) => /离线投递失败 1 张/.test(t)), 'failed offline delivery must be visible: ' + JSON.stringify(toasts));
  } finally {
    if (prevWx === undefined) delete global.wx; else global.wx = prevWx;
    if (prevApp === undefined) delete global.getApp; else global.getApp = prevApp;
  }
});

test('rope uploadCount ignores local photos when no server is configured', () => {
  withGetApp({ globalData: { uploader: { pending: () => 4 } } }, () => {
    const { page } = makeRopePage({});
    page.store = { snapshot: () => ({ meta: { sound: false, serverUrl: '' } }) };
    assert.equal(page.uploadCount(), 0, 'local mode must not advertise uploads');
  });
  withGetApp({ globalData: { uploader: { pending: () => 2 } } }, () => {
    const { page } = makeRopePage({});
    page.store = { snapshot: () => ({ meta: { sound: false, serverUrl: 'http://pc' } }) };
    assert.equal(page.uploadCount(), 2, 'server mode reports the upload queue count');
  });
  const wxml = require('node:fs').readFileSync(path.join(ROOT, 'pages/rope/rope.wxml'), 'utf8');
  assert.match(wxml, /bindtap="retryUpload"/);
  assert.match(wxml, /待上传 \{\{uploadPend\}\} 张 · 点此重试/);
  assert.match(wxml, /<sync-banner[^>]*state="\{\{syncState\}\}"/, 'rope mounts the shared banner for upload queue status');
});

test('rope top bar hides the footprint entry and keeps the us entry', () => {
  const wxml = require('node:fs').readFileSync(path.join(ROOT, 'pages/rope/rope.wxml'), 'utf8');
  const js = require('node:fs').readFileSync(path.join(ROOT, 'pages/rope/rope.js'), 'utf8');
  const cfg = loadRopePage();
  assert.equal(typeof cfg.goFootprint, 'undefined', 'goFootprint must be removed with its chip');
  assert.doesNotMatch(wxml, /goFootprint|footprint|足迹/i, 'rope top bar must not expose footprint');
  assert.doesNotMatch(js, /goFootprint|footprint|足迹/i, 'rope script must not keep footprint navigation');
  assert.match(wxml, /bindtap="goUs"[\s\S]*?aria-label="打开我们的页面"/, 'us chip stays reachable');
  assert.equal(typeof cfg.goUs, 'function');
  assert.equal(cfg.data.icons.pin, undefined, 'unused footprint pin icon removed');
  assert.ok(cfg.data.icons.us, 'us icon remains for the top chip');
});

test('rope seed asks for confirmation and only writes local sample data', () => {
  const store = createStore(memoryStorage(), { legacyBgMigration: null });
  store.setMeta({ sound: false });
  const modals = [];
  const toasts = [];
  const cfg = loadRopePage();
  withWx({
    showModal(o) { modals.push(o); },
    showToast(o) { toasts.push(o.title); }
  }, () => {
    withGetApp({ globalData: {} }, () => {
      const { page } = makeRopePage({
        cfg,
        page: {
          store,
          setData(patch, cb) { Object.assign(this.data, patch); if (cb) cb(); }
        }
      });
      page.seed();
      assert.equal(modals.length, 1, 'seed must ask before writing');
      assert.match(modals[0].content, /仅保存在本机/);
      assert.match(modals[0].content, /不会同步给 TA/);
      modals[0].success({ confirm: false, cancel: true });
      assert.equal(store.liveAlbums().length, 0, 'cancel writes nothing');
      assert.equal(store.snapshot().meta.seeded, false);
      assert.deepStrictEqual(store.takeOutbox(), []);
      assert.equal(store.snapshot().seq, 0);

      page.seed();
      modals[1].success({ confirm: true });
      const snap = store.snapshot();
      assert.deepStrictEqual(snap.albums.map((a) => a.title), ['第一次旅行 · 海边', '日常碎片 · 十一月']);
      assert.deepStrictEqual(snap.photos.map((p) => p.caption).slice(0, 2), ['趴在一起看海的那天', '笑到停不下来']);
      assert.ok(snap.albums.every((a) => a.sample === true) && snap.photos.every((p) => p.sample === true));
      assert.ok(snap.comments.every((c) => c.sample === true) && snap.likes.every((l) => l.sample === true));
      assert.deepStrictEqual(snap.outbox, [], 'seeded sample data never enters outbox');
      assert.equal(snap.seq, 0, 'seeded sample data never advances seq');
      assert.equal(snap.meta.seeded, true);
      assert.equal(toasts.length, 0);

      page.seed();
      modals[2].success({ confirm: true });
      assert.equal(store.liveAlbums().length, 2, 'seeding twice does not duplicate albums');
      assert.deepStrictEqual(toasts, ['示例回忆已载入过']);
    });
  });
});

test('rope submit flushes uploads immediately and triggers sync when online', async () => {
  const store = createStore(memoryStorage(), { legacyBgMigration: null });
  store.setMeta({ sound: false, serverUrl: 'http://pc' });
  let flushed = 0;
  let retried = 0;
  await withWx({ showToast() {} }, async () => {
    await withGetApp({
      globalData: {
        sync: { state: () => 'online', retryNow() { retried += 1; } },
        uploader: { flush() { flushed += 1; return Promise.resolve({ uploaded: 1, failed: 0 }); } }
      }
    }, async () => {
      const { page } = makeRopePage({
        page: {
          store,
          setData(patch, cb) { Object.assign(this.data, patch); if (cb) cb(); }
        }
      });
      page.onSheetConfirm({ detail: { albumId: '', items: [{ path: '/tmp/a.jpg', thumb: '/tmp/a.jpg' }] } });
      await new Promise((r) => setImmediate(r));
      assert.equal(flushed, 1, 'online submit must flush right away');
      assert.equal(retried, 1, 'sync retry follows the flush so metadata can be pushed');
    });
  });
});

test('rope confirmPick refuses sample photos and keeps normal clips working', () => {
  const store = createStore(memoryStorage(), { legacyBgMigration: null });
  store.setMeta({ sound: false });
  assert.equal(store.seedDemo(), true);
  const albumsBefore = store.liveAlbums().length;
  const toasts = [];
  withWx({ showToast(o) { toasts.push(o.title); } }, () => {
    withGetApp({ globalData: {} }, () => {
      const { page } = makeRopePage({
        page: {
          store,
          flashDrop() {},
          setData(patch, cb) { Object.assign(this.data, patch); if (cb) cb(); }
        }
      });
      const sample = store.livePhotos()[0];
      page.data.pickerOpen = true;
      page.data.pickerSel = [sample.id];
      page.confirmPick();
      assert.equal(page.data.pickerOpen, true, 'rejected sample pick keeps the picker open');
      assert.ok(toasts.some((t) => /示例/.test(t) && /本机/.test(t)));
      assert.equal(store.liveAlbums().length, albumsBefore, 'no empty normal album may be created');
      assert.equal(store.takeOutbox(100).length, 0, 'no album op may enter the outbox');
      assert.equal(store.snapshot().seq, 0);
      assert.equal(store.photoById(sample.id).albumId, sample.albumId, 'sample photo stays in its sample album');

      const realAlbum = store.createAlbum({ title: '真实' });
      const [real] = store.addPhotos(realAlbum.id, [{ path: '/local/r.jpg', thumb: '/local/r.jpg', media: 'image' }]);
      store.ackOutbox(store.takeOutbox(100).map((o) => o.opId));
      page.data.pickerOpen = true;
      page.data.pickerSel = [real.id];
      page.confirmPick();
      assert.equal(page.data.pickerOpen, false);
      assert.equal(store.liveAlbums().length, albumsBefore + 2, 'normal selection still creates a new album');
      const created = store.liveAlbums().find((a) => a.id !== realAlbum.id && a.title.indexOf('夹入') === 0);
      assert.ok(created, 'clip album created');
      assert.equal(store.photoById(real.id).albumId, created.id);
    });
  });
});
