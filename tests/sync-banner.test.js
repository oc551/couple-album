const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createStore, memoryStorage } = require('../utils/store.js');

const ROOT = path.join(__dirname, '..');

function loadBanner(store) {
  const storeMod = require('../utils/store.js');
  const prevGetStore = storeMod.getStore;
  storeMod.getStore = () => store;
  const prevComponent = global.Component;
  const prevGetApp = global.getApp;
  let captured = null;
  global.Component = (cfg) => { captured = cfg; };
  global.getApp = () => ({ globalData: {} });
  try {
    delete require.cache[require.resolve(path.join(ROOT, 'components/sync-banner/sync-banner.js'))];
    require(path.join(ROOT, 'components/sync-banner/sync-banner.js'));
  } finally {
    global.Component = prevComponent;
    global.getApp = prevGetApp;
    storeMod.getStore = prevGetStore;
    delete require.cache[require.resolve(path.join(ROOT, 'components/sync-banner/sync-banner.js'))];
  }
  assert.ok(captured, 'sync-banner must register');
  return captured;
}

function attachInstance(cfg, app, overrides) {
  const inst = {
    data: Object.assign(JSON.parse(JSON.stringify(cfg.data)), overrides || {}),
    setData(patch) {
      Object.assign(this.data, patch);
    }
  };
  Object.keys(cfg.methods).forEach((k) => {
    inst[k] = cfg.methods[k].bind(inst);
  });
  global.getApp = () => app || { globalData: {} };
  cfg.lifetimes.attached.call(inst);
  return inst;
}

test('banner shows unsynced online state, exposes friendly details, and retries/discards', () => {
  const store = createStore(memoryStorage());
  store.createAlbum({ title: 'x' });
  const [op] = store.takeOutbox(100);
  store.failOutbox([Object.assign({}, op, { error: 'ER_DATA_TOO_LONG' })]);
  let retries = 0;
  const app = { globalData: { sync: { retryNow() { retries += 1; } } } };
  const cfg = loadBanner(store);
  const inst = attachInstance(cfg, app);
  assert.equal(inst.data.failedCount, 1);
  assert.equal(inst.data.pendingCount, 1, 'failed ops must count as pending');
  assert.equal(inst.data.lowDisk, false);

  inst.toggleFailed();
  assert.equal(inst.data.failedOpen, true);
  assert.equal(inst.data.failedItems.length, 1);
  assert.equal(inst.data.failedItems[0].label, '相册 · 更新');
  assert.doesNotMatch(inst.data.failedItems[0].message, /ER_DATA_TOO_LONG/);
  assert.match(inst.data.failedItems[0].message, /丢弃|重试/);

  inst.discardOne({ currentTarget: { dataset: { id: op.opId } } });
  assert.equal(inst.data.failedCount, 0, 'store notification refreshes the banner');
  assert.equal(inst.data.failedOpen, false, 'empty box collapses details');
  assert.equal(inst.data.pendingCount, 0);
  assert.equal(store.snapshot().failed.length, 0);

  store.failOutbox([Object.assign({}, op, { error: 'ER_DATA_TOO_LONG' })]);
  assert.equal(inst.data.failedCount, 1);
  inst.retryAll();
  assert.equal(store.snapshot().failed.length, 0);
  assert.equal(store.snapshot().outbox.length, 1);
  assert.equal(retries, 1, 'retry must trigger an immediate sync retry');
  assert.equal(inst.data.failedCount, 0);
  assert.equal(inst.data.pendingCount, 1, 'requeued op still counts as pending');
  inst.discardAll();
  assert.equal(inst.data.pendingCount, 1, 'discardAll with empty failed box is a no-op');
  store.ackOutbox([op.opId]);
  assert.equal(inst.data.pendingCount, 0);
});

test('banner wxml renders online unsynced copy and detail actions', () => {
  const wxml = fs.readFileSync(path.join(ROOT, 'components/sync-banner/sync-banner.wxml'), 'utf8');
  assert.match(wxml, /\{\{failedCount\}\} 项未同步 · \{\{failedOpen \? '收起' : '查看'\}\}/);
  assert.match(wxml, /bindtap="toggleFailed"/);
  assert.match(wxml, /bindtap="retryOne"/);
  assert.match(wxml, /bindtap="discardOne"/);
  assert.match(wxml, /bindtap="retryAll"/);
  assert.match(wxml, /bindtap="discardAll"/);
  assert.match(wxml, /state === 'online' \? '回忆已同步'/);
  assert.match(wxml, /state !== 'online' \|\| lowDisk/);
  assert.match(wxml, /state === 'online' && uploadCount > 0/, 'online upload backlog must get its own banner branch before the synced copy');
  assert.match(wxml, /bindtap="toggleUpload"/);
  assert.match(wxml, /bindtap="retryUploadOne"/);
  assert.match(wxml, /bindtap="retryAllUpload"/);
  assert.match(wxml, /\{\{item\.message\}\}/, 'upload panel must render the failure reason');
});

function fakeUploader(store) {
  const state = { single: [], all: 0 };
  const needs = (p) =>
    !!p &&
    !p.isDeleted &&
    !p.ossUploaded &&
    ['image', 'gif', 'video'].indexOf(p.media || 'image') >= 0 &&
    !p.remoteUploaded &&
    typeof p.path === 'string' &&
    p.path.indexOf('/local/') === 0;
  return Object.assign(state, {
    items: () =>
      store
        .snapshot()
        .photos.filter(needs)
        .map((p) => ({
          id: p.id,
          state: p.uploadState === 'failed' ? 'failed' : 'pending',
          error: p.uploadError || '',
          media: p.media || 'image',
          caption: p.caption || ''
        })),
    retry(id) {
      state.single.push(id);
      store.patchLocalPhoto(id, { uploadState: 'pending', uploadError: '' });
      return Promise.resolve({ uploaded: 0, failed: 0 });
    },
    retryAll() {
      state.all += 1;
      return Promise.resolve({ uploaded: 0, failed: 0 });
    }
  });
}

test('online upload backlog stays visible with failure reason and single/all retry', () => {
  const store = createStore(memoryStorage());
  const album = store.createAlbum({ title: '队列' });
  const [photo] = store.addPhotos(album.id, [{ path: '/local/a.jpg', media: 'image', caption: '海边' }]);
  store.patchLocalPhoto(photo.id, { uploadState: 'failed', uploadError: '电脑端磁盘空间不足，清理后会自动续传' });
  const uploader = fakeUploader(store);
  const sync = { retries: 0, retryNow() { sync.retries += 1; } };
  const app = { globalData: { sync, uploader } };
  const cfg = loadBanner(store);
  const inst = attachInstance(cfg, app, { state: 'online' });

  assert.equal(inst.data.uploadCount, 1);
  assert.equal(inst.data.failedUploadCount, 1);
  assert.match(inst.data.uploadTitle, /1 张照片上传失败/);
  assert.doesNotMatch(inst.data.uploadTitle, /已同步/, 'failed uploads must not read as synced');
  assert.equal(inst.data.uploadOpen, false);

  inst.toggleUpload();
  assert.equal(inst.data.uploadOpen, true);
  assert.equal(inst.data.uploadItems.length, 1);
  assert.match(inst.data.uploadItems[0].label, /照片/);
  assert.match(inst.data.uploadItems[0].message, /空间不足/, 'panel must show the concrete failure reason');
  assert.equal(inst.data.uploadItems[0].failed, true);

  inst.retryUploadOne({ currentTarget: { dataset: { id: photo.id } } });
  assert.deepEqual(uploader.single, [photo.id]);
  assert.equal(sync.retries, 1, 'single retry must kick sync');
  assert.equal(inst.data.failedUploadCount, 0, 'retry clears the failed state in place');
  assert.match(inst.data.uploadTitle, /1 张照片待上传/);

  inst.retryAllUpload();
  assert.equal(uploader.all, 1);
  assert.equal(sync.retries, 2, 'retry all must kick sync');

  store.patchLocalPhoto(photo.id, { remoteUploaded: true });
  assert.equal(inst.data.uploadCount, 0);
  assert.equal(inst.data.uploadTitle, '');
  assert.equal(inst.data.uploadOpen, false, 'empty upload queue collapses the panel');

  const [ossDone] = store.addPhotos(album.id, [{ path: '/local/oss.jpg', media: 'image' }]);
  store.patchLocalPhoto(ossDone.id, { ossUploaded: true });
  assert.equal(inst.data.uploadCount, 0, 'oss-uploaded photos are not pending uploads');
  const [trashed] = store.addPhotos(album.id, [{ path: '/local/trash.jpg', media: 'image' }]);
  store.deletePhoto(trashed.id);
  assert.equal(inst.data.uploadCount, 0, 'deleted photos are not pending uploads');
});

test('local mode never reports pending local photos as upload failures', () => {
  const store = createStore(memoryStorage());
  const album = store.createAlbum({});
  store.addPhotos(album.id, [{ path: '/local/a.jpg', media: 'image' }]);
  const uploader = { items: () => [{ id: 'ph-x', state: 'failed', error: '网络不稳定', media: 'image', caption: '' }] };
  const cfg = loadBanner(store);
  const inst = attachInstance(cfg, { globalData: { uploader, sync: { retryNow() {} } } }, { state: 'local' });
  assert.equal(inst.data.uploadCount, 0, 'local mode must ignore the upload queue');
  assert.equal(inst.data.failedUploadCount, 0);
  assert.equal(inst.data.uploadTitle, '');
  assert.equal(inst.data.uploadItems.length, 0);
  assert.ok(inst.data.pendingCount >= 1, 'local mode keeps the existing outbox copy');

  inst.data.state = 'online';
  cfg.observers.state.call(inst, 'online');
  assert.equal(inst.data.uploadCount, 1, 'switching sync state online must re-evaluate the upload queue');
  assert.match(inst.data.uploadTitle, /1 张照片上传失败/);
  assert.doesNotMatch(inst.data.uploadTitle, /已同步/);
});

test('offline state counts photos waiting to upload without claiming they are synced', () => {
  const store = createStore(memoryStorage());
  const album = store.createAlbum({});
  store.addPhotos(album.id, [{ path: '/local/a.jpg', media: 'image' }]);
  const uploader = { items: () => [{ id: 'ph-y', state: 'pending', error: '', media: 'image', caption: '' }] };
  const cfg = loadBanner(store);
  const inst = attachInstance(cfg, { globalData: { uploader, sync: { retryNow() {} } } }, { state: 'offline' });
  assert.equal(inst.data.uploadCount, 1);
  assert.equal(inst.data.failedUploadCount, 0);
  assert.equal(inst.data.uploadTitle, '1 张照片待上传');
  const wxml = fs.readFileSync(path.join(ROOT, 'components/sync-banner/sync-banner.wxml'), 'utf8');
  assert.match(wxml, /uploadCount > 0 \? ' · ' \+ uploadCount \+ ' 张照片待上传'/, 'offline/syncing copy must surface waiting uploads');
});

test('local banner tap jumps to bind for server config while non-local states retry sync', () => {
  const store = createStore(memoryStorage());
  let retries = 0;
  const cfg = loadBanner(store);
  const inst = attachInstance(cfg, { globalData: { sync: { retryNow() { retries += 1; } } } }, { state: 'local' });
  const launched = [];
  const prevWx = global.wx;
  global.wx = { reLaunch: (o) => launched.push(o.url) };
  try {
    inst.retry();
    assert.deepStrictEqual(launched, ['/pages/bind/bind'], 'local banner must jump to bind where sync can be configured');
    assert.equal(retries, 0, 'local mode has nothing to retry');
    inst.data.state = 'offline';
    inst.retry();
    assert.equal(launched.length, 1);
    assert.equal(retries, 1, 'non-local state keeps retrying sync');
  } finally {
    if (prevWx === undefined) delete global.wx;
    else global.wx = prevWx;
  }
});

test('logged-out banner offers re-login to the bind page instead of claiming offline', () => {
  const store = createStore(memoryStorage());
  store.setMeta({ loggedOut: true, token: '' });
  const cfg = loadBanner(store);
  const inst = attachInstance(cfg, { globalData: { sync: { retryNow() {} } } }, { state: 'offline' });
  assert.equal(inst.data.loggedOut, true);
  assert.equal(inst.data.failedCount, 0);

  const prevWx = global.wx;
  const launched = [];
  global.wx = { reLaunch: (o) => launched.push(o.url) };
  try {
    inst.relogin();
  } finally {
    if (prevWx === undefined) delete global.wx;
    else global.wx = prevWx;
  }
  assert.deepEqual(launched, ['/pages/bind/bind'], 'logged-out banner must jump to the bind page for re-login');

  store.setMeta({ token: 'tk-back', loggedOut: false });
  assert.equal(inst.data.loggedOut, false, 're-login clears the logged-out banner');

  const wxml = fs.readFileSync(path.join(ROOT, 'components/sync-banner/sync-banner.wxml'), 'utf8');
  assert.match(wxml, /已退出所有设备 · 重新登录/);
  assert.match(wxml, /bindtap="relogin"/);
  assert.ok(
    wxml.indexOf('wx:if="{{loggedOut}}"') >= 0 &&
      wxml.indexOf('wx:if="{{loggedOut}}"') < wxml.indexOf("wx:elif=\"{{state !== 'online' || lowDisk}}\""),
    'logged-out branch must take precedence over the offline/retry copy'
  );
});

test('logged-out flag requires an empty token so stale flags never hide a live session', () => {
  const store = createStore(memoryStorage());
  store.setMeta({ loggedOut: true, token: 'tk-live' });
  const cfg = loadBanner(store);
  const inst = attachInstance(cfg, { globalData: { sync: { retryNow() {} } } }, { state: 'online' });
  assert.equal(inst.data.loggedOut, false, 'loggedOut copy only when token is also empty');
  assert.match(
    fs.readFileSync(path.join(ROOT, 'components/sync-banner/sync-banner.wxml'), 'utf8'),
    /wx:if="\{\{loggedOut\}\}"/
  );
});

test('low-disk banner keeps an online-safe copy that names what still saves and auto-resume', () => {
  const wxml = fs.readFileSync(path.join(ROOT, 'components/sync-banner/sync-banner.wxml'), 'utf8');
  const hits = wxml.match(/备份空间不足，暂停原图备份（压缩图仍会保存，清理空间后自动恢复）/g) || [];
  assert.equal(hits.length, 2, 'both upload-backlog and general lowDisk branches must explain recovery');
});

test('failed ops stay reachable from offline, syncing, local, lowDisk and upload-backlog banners', () => {
  for (const state of ['offline', 'syncing', 'local']) {
    const store = createStore(memoryStorage());
    store.createAlbum({ title: 'x' });
    const [op] = store.takeOutbox(100);
    store.failOutbox([Object.assign({}, op, { error: 'ER_DATA_TOO_LONG' })]);
    const cfg = loadBanner(store);
    const inst = attachInstance(cfg, { globalData: { sync: { retryNow() {} } } }, { state: state });
    assert.equal(inst.data.failedCount, 1, state + ': failed op must stay counted');
    inst.toggleFailed();
    assert.equal(inst.data.failedOpen, true, state + ': failed details must open regardless of sync state');
    assert.equal(inst.data.failedItems.length, 1);
    assert.equal(inst.data.failedItems[0].opId, op.opId);
  }

  {
    const store = createStore(memoryStorage());
    store.setMeta({ lowDisk: true });
    store.createAlbum({ title: '低盘' });
    const [op] = store.takeOutbox(100);
    store.failOutbox([Object.assign({}, op, { error: 'ER_DATA_TOO_LONG' })]);
    const cfg = loadBanner(store);
    const inst = attachInstance(cfg, { globalData: { sync: { retryNow() {} } } }, { state: 'online' });
    assert.equal(inst.data.lowDisk, true);
    assert.equal(inst.data.failedCount, 1);
    inst.toggleFailed();
    assert.equal(inst.data.failedOpen, true, 'lowDisk + online must still open failed details');
    assert.equal(inst.data.failedItems.length, 1);
  }

  {
    const store = createStore(memoryStorage());
    const album = store.createAlbum({ title: '队列' });
    const [photo] = store.addPhotos(album.id, [{ path: '/local/a.jpg', media: 'image', caption: '上传中' }]);
    store.patchLocalPhoto(photo.id, { uploadState: 'failed', uploadError: '网络不稳定' });
    const [op] = store.takeOutbox(10);
    store.failOutbox([Object.assign({}, op, { error: 'ER_DATA_TOO_LONG' })]);
    const cfg = loadBanner(store);
    const inst = attachInstance(
      cfg,
      { globalData: { uploader: fakeUploader(store), sync: { retryNow() {} } } },
      { state: 'online' }
    );
    assert.equal(inst.data.uploadCount, 1);
    assert.equal(inst.data.failedCount, 1, 'rejected op sits in the failed box alongside the upload backlog');
    assert.doesNotMatch(inst.data.uploadTitle, /项未同步/, 'upload banner must not repeat the separate unsynced count');
    inst.toggleFailed();
    assert.equal(inst.data.failedOpen, true, 'failed details must open alongside the upload banner');
    assert.equal(inst.data.failedItems.length, 1);
    assert.doesNotMatch(inst.data.uploadTitle, /项未同步/, 'opening the failed panel must keep the unsynced count in one place');
  }

  const wxml = fs.readFileSync(path.join(ROOT, 'components/sync-banner/sync-banner.wxml'), 'utf8');
  assert.match(wxml, /<view wx:if="\{\{failedCount > 0\}\}"[^>]*bindtap="toggleFailed"/, 'failed entry must be independent of the sync-state branches');
  assert.doesNotMatch(wxml, /wx:elif="\{\{failedCount > 0\}\}"/, 'failed entry must not be hidden behind offline/online branches');
  const bannerJs = fs.readFileSync(path.join(ROOT, 'components/sync-banner/sync-banner.js'), 'utf8');
  assert.doesNotMatch(bannerJs, /项未同步/, 'unsynced counts must live only in the independent failed banner');
});
