const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readMode, clearMode } = require('../utils/view-state.js');
const { createStore, memoryStorage } = require('../utils/store.js');

const ROOT = path.join(__dirname, '..');

function loadGalleryPage(store) {
  const prevPage = global.Page;
  const prevGetApp = global.getApp;
  const storeMod = require('../utils/store.js');
  const prevGetStore = storeMod.getStore;
  let captured = null;
  global.Page = (cfg) => { captured = cfg; };
  global.getApp = () => ({ globalData: {} });
  if (store) storeMod.getStore = () => store;
  try {
    delete require.cache[require.resolve(path.join(ROOT, 'pages/gallery/gallery.js'))];
    require(path.join(ROOT, 'pages/gallery/gallery.js'));
  } finally {
    global.Page = prevPage;
    global.getApp = prevGetApp;
    storeMod.getStore = prevGetStore;
  }
  assert.ok(captured, 'gallery page must register');
  return captured;
}

function makeGalleryInstance(cfg) {
  return Object.assign({}, cfg, {
    data: JSON.parse(JSON.stringify(cfg.data)),
    setData(patch, cb) {
      Object.assign(this.data, patch);
      if (cb) cb();
    }
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function queryStub() {
  const q = {
    select() { return q; },
    boundingClientRect(cb) { if (cb) cb({ left: 0, top: 0, width: 100, height: 100 }); return q; },
    scrollOffset(cb) { if (cb) cb({ scrollTop: 0 }); return q; },
    exec() { return q; }
  };
  return q;
}

test('gallery scroll end mirrors the measured offset so switching segments actually resets scroll-view', () => {
  const cfg = loadGalleryPage();
  clearMode('gallery');
  const inst = Object.assign({}, cfg, {
    data: { segment: 'all', search: '', scrollTop: 0, selected: [], selectMode: false },
    _scrollTop: 0,
    _visibleCount: 60,
    setData(patch, cb) { Object.assign(this.data, patch); if (cb) cb(); },
    refresh() {}
  });
  try {
    cfg.onScrollEnd.call(inst, { detail: { scrollTop: 420 } });
    assert.equal(inst.data.scrollTop, 420, 'measured scroll offset must be mirrored into data.scrollTop');
    cfg.setSegment.call(inst, { currentTarget: { dataset: { seg: 'fav' } } });
    assert.equal(inst.data.segment, 'fav');
    assert.equal(inst.data.scrollTop, 0, 'segment switch must change scrollTop from the measured offset so Skyline scrolls to top');
    assert.equal(readMode('gallery').scrollTop, 0);
  } finally {
    clearMode('gallery');
  }
});

test('gallery persistView keeps a real scroll-top of zero instead of falling back to the saved value', () => {
  const cfg = loadGalleryPage();
  clearMode('gallery');
  try {
    const inst = {
      data: { segment: 'all', search: '', scrollTop: 480 },
      _scrollTop: 0,
      _visibleCount: 60
    };
    cfg.persistView.call(inst);
    assert.equal(readMode('gallery').scrollTop, 0, 'scrolling back to the top must persist 0');

    const fallback = {
      data: { segment: 'fav', search: '海', scrollTop: 320 },
      _visibleCount: 60
    };
    cfg.persistView.call(fallback);
    assert.equal(readMode('gallery').scrollTop, 320, 'without a measured scrollTop the loaded value is kept');
    assert.equal(readMode('gallery').segment, 'fav');
    assert.equal(readMode('gallery').search, '海');
  } finally {
    clearMode('gallery');
  }
});

async function withGlobals(patch, fn) {
  const prev = {};
  Object.keys(patch).forEach((k) => { prev[k] = global[k]; });
  Object.keys(patch).forEach((k) => {
    if (patch[k] === undefined) delete global[k];
    else global[k] = patch[k];
  });
  try {
    return await fn();
  } finally {
    Object.keys(patch).forEach((k) => {
      if (prev[k] === undefined) delete global[k];
      else global[k] = prev[k];
    });
  }
}

function setupGalleryApp(rehydrate) {
  const ids = [];
  const sync = {
    subscribe() { return () => {}; },
    state: () => 'online',
    pending: () => 0,
    retryNow() {}
  };
  const app = {
    globalData: {
      sync,
      rehydrate: (id) => {
        ids.push(id);
        if (rehydrate) return rehydrate(id);
        return Promise.resolve();
      }
    }
  };
  return { app, rehydrated: ids };
}

test('gallery exposes upload in the empty state and the more menu, creating an album on confirm', async () => {
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/gallery/gallery.wxml'), 'utf8');
  const json = JSON.parse(fs.readFileSync(path.join(ROOT, 'pages/gallery/gallery.json'), 'utf8'));
  assert.equal(json.usingComponents['upload-sheet'], '/components/upload-sheet/upload-sheet');
  const empty = wxml.slice(wxml.indexOf('class="g-empty"'), wxml.indexOf('</sticky-section>'));
  assert.match(empty, /bindtap="uploadPhotos"/, 'empty state must offer an upload CTA');
  assert.match(wxml, /<sync-banner[^>]*state="\{\{syncState\}\}"/, 'gallery mounts the shared banner for upload queue status');
  assert.match(wxml, /pending="\{\{pending\}\}"/);
  assert.match(wxml, /<upload-sheet[^>]*open="\{\{sheetOpen\}\}"/);
  assert.match(wxml, /bind:confirm="onSheetConfirm"/);
  assert.match(wxml, /bind:close="onSheetClose"/);

  const cfg = loadGalleryPage();
  const store = createStore(memoryStorage(), { legacyBgMigration: null });
  store.setMeta({ sound: false });
  const sheets = [];
  let refreshed = 0;
  const toasts = [];
  const inst = makeGalleryInstance(cfg);
  inst.store = store;
  inst.refreshNow = () => { refreshed += 1; };
  await withGlobals({
    wx: {
      showActionSheet(o) { sheets.push(o); },
      showToast(o) { toasts.push(o.title); }
    },
    getApp: () => ({ globalData: {} })
  }, async () => {
    inst.more();
    assert.equal(inst.data.moreOpen, true, 'more opens the grouped panel');
    assert.equal(sheets.length, 0, 'more must not fall back to an action sheet');
    inst.menuUpload();
    assert.equal(inst.data.moreOpen, false, 'picking upload closes the panel');
    assert.equal(inst.data.sheetOpen, true);
    assert.equal(inst.data.sheetAlbum, '');

    inst.onSheetConfirm({ detail: { items: [{ path: '/tmp/a.jpg', thumb: '/tmp/a.jpg' }] } });
    assert.equal(inst.data.sheetOpen, false);
    const albums = store.liveAlbums();
    assert.equal(albums.length, 1);
    assert.match(albums[0].title, /^回忆 · \d{4}-\d{2}-\d{2}$/);
    assert.equal(store.livePhotos().length, 1);
    assert.equal(store.snapshot().meta.lastAlbumId, albums[0].id, 'new album becomes lastAlbumId');
    assert.equal(refreshed, 1);
    assert.equal(toasts.length, 0);
  });
});

test('gallery more panel groups actions by purpose and drops the footprint entry', async () => {
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/gallery/gallery.wxml'), 'utf8');
  const js = fs.readFileSync(path.join(ROOT, 'pages/gallery/gallery.js'), 'utf8');
  assert.doesNotMatch(wxml, /足迹|footprint/i, 'gallery must not expose a footprint entry');
  assert.doesNotMatch(js, /足迹|footprint/i, 'gallery script must not navigate to footprint');
  const panelStart = wxml.indexOf('class="g-panel"');
  assert.ok(panelStart > 0, 'more panel must exist');
  const panelEnd = wxml.indexOf('<lightbox', panelStart);
  assert.ok(panelEnd > panelStart, 'more panel must close before the lightbox');
  const panel = wxml.slice(panelStart, panelEnd);
  const labels = ['添加', '整理', '危险操作', '关于'];
  const gpos = labels.map((label) => panel.indexOf('>' + label + '<'));
  gpos.forEach((p, i) => assert.ok(p >= 0, 'missing group label ' + labels[i]));
  for (let i = 1; i < gpos.length; i += 1) assert.ok(gpos[i] > gpos[i - 1], 'groups must follow 添加→整理→危险操作→关于');
  const items = ['上传照片', '载入示例回忆', '缓存管理', '清空回收站', '我们'];
  const ipos = items.map((item) => panel.indexOf('>' + item + '<'));
  ipos.forEach((p, i) => assert.ok(p >= 0, 'missing panel item ' + items[i]));
  assert.ok(ipos[0] > gpos[0] && ipos[0] < gpos[1], '上传照片 belongs to 添加');
  assert.ok(ipos[1] > gpos[0] && ipos[1] < gpos[1], '载入示例回忆 belongs to 添加');
  assert.ok(ipos[2] > gpos[1] && ipos[2] < gpos[2], '缓存管理 belongs to 整理');
  assert.ok(ipos[3] > gpos[2] && ipos[3] < gpos[3], '清空回收站 belongs to 危险操作 and trails normal actions');
  assert.ok(ipos[4] > gpos[3], '我们 belongs to 关于');
  assert.match(panel, /g-panel-danger/, 'dangerous action must be visually separated');
  assert.match(panel, /bindtap="menuUpload"/);
  assert.match(panel, /bindtap="seedSample"/);
  assert.match(panel, /bindtap="cacheManage"/);
  assert.match(panel, /bindtap="clearTrash"/);
  assert.match(panel, /bindtap="goUs"/);
  assert.match(panel, /bindtap="closeMore"/);

  const cfg = loadGalleryPage();
  const navs = [];
  const inst = makeGalleryInstance(cfg);
  await withGlobals({
    wx: { navigateTo(o) { navs.push(o.url); } },
    getApp: () => ({ globalData: {} })
  }, async () => {
    inst.more();
    assert.equal(inst.data.moreOpen, true);
    inst.closeMore();
    assert.equal(inst.data.moreOpen, false);
    inst.more();
    inst.goUs();
    assert.equal(inst.data.moreOpen, false, 'leaving the panel closes it');
    assert.deepStrictEqual(navs, ['/pages/us/us']);
  });
});

test('gallery seed sample requires confirmation and writes only local sample data', async () => {
  const cfg = loadGalleryPage();
  const store = createStore(memoryStorage(), { legacyBgMigration: null });
  store.setMeta({ sound: false });
  const modals = [];
  const toasts = [];
  let refreshed = 0;
  const inst = makeGalleryInstance(cfg);
  inst.store = store;
  inst.refreshNow = () => { refreshed += 1; };
  await withGlobals({
    wx: {
      showModal(o) { modals.push(o); },
      showToast(o) { toasts.push(o.title); }
    },
    getApp: () => ({ globalData: {} })
  }, async () => {
    inst.more();
    inst.seedSample();
    assert.equal(inst.data.moreOpen, false, 'picking the seed action closes the more panel');
    assert.equal(modals.length, 1);
    assert.match(modals[0].content, /仅保存在本机/);
    assert.match(modals[0].content, /不会同步给 TA/);
    modals[0].success({ confirm: false, cancel: true });
    assert.equal(store.liveAlbums().length, 0, 'cancelled seed writes no album');
    assert.equal(store.livePhotos().length, 0, 'cancelled seed writes no photo');
    assert.equal(store.snapshot().meta.seeded, false);
    assert.deepStrictEqual(store.takeOutbox(), []);
    assert.equal(store.snapshot().seq, 0);
    assert.equal(refreshed, 0, 'cancelled seed does not refresh');

    inst.seedSample();
    modals[1].success({ confirm: true });
    assert.equal(refreshed, 1);
    const snap = store.snapshot();
    assert.deepStrictEqual(snap.albums.map((a) => a.title), ['第一次旅行 · 海边', '日常碎片 · 十一月']);
    assert.deepStrictEqual(snap.photos.map((p) => p.caption).slice(0, 2), ['趴在一起看海的那天', '笑到停不下来']);
    assert.ok(snap.albums.every((a) => a.sample === true) && snap.photos.every((p) => p.sample === true));
    assert.ok(snap.comments.every((c) => c.sample === true) && snap.likes.every((l) => l.sample === true));
    assert.strictEqual(snap.meta.seeded, true);
    assert.strictEqual(snap.meta.lastAlbumId, snap.albums[0].id);
    assert.deepStrictEqual(snap.outbox, [], 'seeded sample data never enters outbox');
    assert.strictEqual(snap.seq, 0, 'seeded sample data never advances seq');
    assert.equal(toasts.length, 0);

    inst.seedSample();
    modals[2].success({ confirm: true });
    assert.equal(store.liveAlbums().length, 2, 'seeding twice does not duplicate albums');
    assert.deepStrictEqual(toasts, ['示例回忆已载入过']);
  });
});

test('gallery bulkClip confirms creating a new album and cancel keeps photos in place', async () => {
  const cfg = loadGalleryPage();
  const store = createStore(memoryStorage(), { legacyBgMigration: null });
  store.setMeta({ sound: false });
  const album = store.createAlbum({ title: '原相册' });
  const [p1, p2] = store.addPhotos(album.id, [
    { path: '/local/a.jpg', thumb: '/local/a.jpg', media: 'image' },
    { path: '/local/b.jpg', thumb: '/local/b.jpg', media: 'image' }
  ]);
  const modals = [];
  const toasts = [];
  const inst = makeGalleryInstance(cfg);
  inst.store = store;
  inst.refreshNow = () => {};
  inst.setData({ selectMode: true, selected: [p1.id, p2.id] });
  await withGlobals({
    wx: {
      showModal(o) { modals.push(o); },
      showToast(o) { toasts.push(o.title); }
    },
    getApp: () => ({ globalData: {} })
  }, async () => {
    inst.bulkClip();
    assert.equal(modals.length, 1);
    assert.match(modals[0].content, /会新建一个相册并把这 2 张夹到绳子上/);
    modals[0].success({ confirm: false, cancel: true });
    assert.equal(store.liveAlbums().length, 1, 'cancel must not create a new album');
    assert.equal(store.photoById(p1.id).albumId, album.id);
    assert.equal(store.photoById(p2.id).albumId, album.id);
    assert.deepStrictEqual(inst.data.selected, [p1.id, p2.id], 'cancel keeps the selection');
    assert.equal(inst.data.selectMode, true);
    assert.equal(toasts.length, 0);

    inst.bulkClip();
    modals[1].success({ confirm: true });
    const albums = store.liveAlbums();
    assert.equal(albums.length, 2);
    const created = albums.find((a) => a.id !== album.id);
    assert.match(created.title, /^夹入 · \d{4}-\d{2}-\d{2}$/);
    assert.equal(store.photoById(p1.id).albumId, created.id);
    assert.equal(store.photoById(p2.id).albumId, created.id);
    assert.equal(store.snapshot().meta.lastAlbumId, created.id);
    assert.deepStrictEqual(inst.data.selected, []);
    assert.equal(inst.data.selectMode, false);
    assert.deepStrictEqual(toasts, ['已夹上绳子']);
  });
});

test('gallery bulkClip refuses sample photos instead of syncing an empty normal album', async () => {
  const cfg = loadGalleryPage();
  const store = createStore(memoryStorage(), { legacyBgMigration: null });
  store.setMeta({ sound: false });
  assert.equal(store.seedDemo(), true);
  const albumsBefore = store.liveAlbums().length;
  const sample = store.livePhotos()[0];
  const modals = [];
  const toasts = [];
  const inst = makeGalleryInstance(cfg);
  inst.store = store;
  inst.refreshNow = () => {};
  inst.setData({ selectMode: true, selected: [sample.id] });
  await withGlobals({
    wx: {
      showModal(o) { modals.push(o); },
      showToast(o) { toasts.push(o.title); }
    },
    getApp: () => ({ globalData: {} })
  }, async () => {
    inst.bulkClip();
  });
  assert.equal(modals.length, 0, 'sample-only selection must not proceed to album creation');
  assert.ok(toasts.some((t) => /示例/.test(t) && /本机/.test(t)), 'user must be told sample photos stay local');
  assert.equal(store.liveAlbums().length, albumsBefore, 'no empty normal album may be created');
  assert.equal(store.takeOutbox(100).length, 0, 'no album op may enter the outbox');
  assert.equal(store.snapshot().seq, 0);
  assert.equal(store.photoById(sample.id).albumId, sample.albumId, 'sample photo stays in its sample album');
});

test('gallery clear trash keeps a destructive confirmation and cancel leaves the bin intact', async () => {
  const cfg = loadGalleryPage();
  const store = createStore(memoryStorage(), { legacyBgMigration: null });
  store.setMeta({ sound: false });
  const modals = [];
  const toasts = [];
  const inst = makeGalleryInstance(cfg);
  inst.store = store;
  inst.refreshNow = () => {};
  await withGlobals({
    wx: {
      showModal(o) { modals.push(o); },
      showToast(o) { toasts.push(o.title); }
    },
    getApp: () => ({ globalData: {} })
  }, async () => {
    inst.clearTrash();
    assert.deepStrictEqual(toasts, ['回收站是空的'], 'empty bin reports visibly instead of a confirm dialog');
    assert.equal(modals.length, 0);

    const album = store.createAlbum({ title: '回收' });
    const [p] = store.addPhotos(album.id, [{ path: '/local/gone.jpg', thumb: '/local/gone.jpg', media: 'image' }]);
    store.deletePhoto(p.id);
    inst.clearTrash();
    assert.equal(modals.length, 1);
    assert.match(modals[0].title, /彻底删除 1 张/);
    assert.match(modals[0].content, /不可恢复/);
    assert.equal(modals[0].confirmColor, '#D9534F');
    modals[0].success({ confirm: false, cancel: true });
    assert.deepStrictEqual(store.deletedPhotos().map((x) => x.id), [p.id], 'cancel keeps the trashed photo');
    assert.ok(store.photoById(p.id), 'cancel must not purge the record');
  });
});

test('gallery submit flushes uploads immediately once a server is configured', async () => {
  const cfg = loadGalleryPage();
  const store = createStore(memoryStorage(), { legacyBgMigration: null });
  store.setMeta({ sound: false, serverUrl: 'http://pc' });
  const inst = makeGalleryInstance(cfg);
  inst.store = store;
  inst.refreshNow = () => {};
  let flushed = 0;
  let retried = 0;
  const app = {
    globalData: {
      sync: { state: () => 'online', retryNow() { retried += 1; } },
      uploader: { flush() { flushed += 1; return Promise.resolve({ uploaded: 1, failed: 0 }); } }
    }
  };
  await withGlobals({
    wx: { showToast() {} },
    getApp: () => app
  }, async () => {
    inst.uploadPhotos();
    assert.equal(inst.data.sheetOpen, true);
    inst.onSheetConfirm({ detail: { items: [{ path: '/tmp/a.jpg', thumb: '/tmp/a.jpg' }] } });
    await sleep(10);
    assert.equal(flushed, 1, 'online submit must flush right away');
    assert.equal(retried, 1, 'sync retry must follow the flush');
  });
});

test('gallery refresh gate pauses while the lightbox is open and merges one refresh on close', async () => {
  clearMode('gallery');
  const store = createStore(memoryStorage(), { legacyBgMigration: null });
  store.setMeta({ sound: false });
  const album = store.createAlbum({ title: '灯箱' });
  const [photo] = store.addPhotos(album.id, [{ path: '/local/a.jpg', thumb: '/local/a.jpg', media: 'image' }]);
  const cfg = loadGalleryPage(store);
  const { app } = setupGalleryApp();
  const inst = makeGalleryInstance(cfg);
  try {
    await withGlobals({
      wx: { createSelectorQuery: queryStub, showToast() {} },
      getApp: () => app
    }, async () => {
      inst.onLoad();
      assert.equal(inst.data.lightboxOpen, false);
      assert.equal(inst.data.total, 1);
      assert.equal(inst.data.groups.length, 1);
      const origRefresh = inst.refresh;
      let refreshes = 0;
      inst.refresh = function () {
        refreshes += 1;
        return origRefresh.call(this);
      };
      inst._dirty = false;

      // A pending gate timer must not refresh once the lightbox opens.
      store.updatePhoto(photo.id, { caption: '打开前' });
      inst.openLightbox(photo.id);
      assert.equal(inst.data.lightboxOpen, true);
      await sleep(15);
      assert.equal(refreshes, 0, 'scheduled refresh must defer while the lightbox is open');
      assert.equal(inst._dirty, true);

      // Further store changes while open only accumulate into one dirty refresh.
      store.updatePhoto(photo.id, { caption: '灯箱中 1' });
      store.updatePhoto(photo.id, { caption: '灯箱中 2' });
      assert.equal(refreshes, 0);
      assert.ok(inst.data.groups.length === 1 && inst.data.total === 1, 'rendered data stays intact while paused');
      assert.equal(inst.data.groups[0].items[0].id, photo.id);

      inst.closeLightbox();
      assert.equal(inst.data.lightboxOpen, false);
      assert.equal(refreshes, 1, 'closing merges pending changes into a single refresh');
      assert.equal(inst._dirty, false);
      assert.equal(inst.data.groups.length, 1);
      inst.closeLightbox();
      assert.equal(refreshes, 1, 'closing without pending changes must not refresh again');

      store.updatePhoto(photo.id, { caption: '关闭后' });
      await sleep(15);
      assert.equal(refreshes, 2, 'gate resumes after the lightbox closes');
      inst.onUnload();
    });
  } finally {
    clearMode('gallery');
  }
});

test('gallery placeholder shows loading/retry and rehydrates when remote thumb is not local yet', async () => {
  clearMode('gallery');
  const store = createStore(memoryStorage(), { legacyBgMigration: null });
  const album = store.createAlbum({ title: '远端' });
  store.applyRemote([
    {
      seq: 1,
      entity: 'photo',
      id: 'ph-remote',
      op: 'upsert',
      payload: {
        id: 'ph-remote',
        albumId: album.id,
        path: '',
        thumb: '',
        media: 'image',
        caption: '远端待下载',
        takenAt: 1700000000000,
        createdAt: 1700000000000,
        updatedAt: 1700000000000,
        isDeleted: false,
        remoteUrls: { thumb: '/files/thumb/ph-remote?exp=1&sig=a' }
      }
    },
    {
      seq: 2,
      entity: 'photo',
      id: 'ph-local-only',
      op: 'upsert',
      payload: {
        id: 'ph-local-only',
        albumId: album.id,
        path: '/theme/starry/backgrounds/opt/bg-01.jpg',
        thumb: '/theme/starry/backgrounds/opt/bg-01.jpg',
        media: 'image',
        caption: '仅本机',
        takenAt: 1700000001000,
        createdAt: 1700000001000,
        updatedAt: 1700000001000,
        isDeleted: false
      }
    }
  ]);
  const cfg = loadGalleryPage(store);
  const { app, rehydrated } = setupGalleryApp();
  const inst = makeGalleryInstance(cfg);
  try {
    await withGlobals({
      wx: { createSelectorQuery: queryStub, showToast() {} },
      getApp: () => app
    }, async () => {
      inst.onLoad();
      const items = inst.data.groups.reduce((out, g) => out.concat(g.items), []);
      const remote = items.find((it) => it.id === 'ph-remote');
      assert.ok(remote, 'remote photo must be rendered');
      assert.equal(remote.thumb, '');
      assert.equal(remote.remoteThumb, true, 'missing local thumb with remoteUrls.thumb must render loading/retry instead of "存于电脑"');
      const other = items.find((it) => it.id === 'ph-local-only');
      assert.equal(other.remoteThumb, false, 'photos without a remote thumb keep the offline placeholder');
      assert.deepEqual(rehydrated, ['ph-remote'], 'rendering the loading placeholder triggers rehydrate');

      inst.refresh();
      assert.equal(rehydrated.length, 1, 'repeat refreshes are throttled while rehydrate is in flight');
      inst.onThumbRetry({ currentTarget: { dataset: { id: 'ph-remote' } } });
      assert.deepEqual(rehydrated, ['ph-remote', 'ph-remote'], 'tapping the placeholder retries rehydrate');
      inst.onUnload();
    });
  } finally {
    clearMode('gallery');
  }
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/gallery/gallery.wxml'), 'utf8');
  assert.match(wxml, /wx:elif="\{\{ph\.remoteThumb\}\}"/);
  assert.match(wxml, /缩略图加载中 · 点此重试/);
  assert.match(wxml, /catchtap="onThumbRetry"/);
  assert.match(wxml, /存于电脑，开机后可看/);
});
