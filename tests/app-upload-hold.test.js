const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

test('app wires shouldHold to the uploader so unuploaded local photos never push shell metadata', () => {
  const stored = {};
  const mockWx = {
    env: { USER_DATA_PATH: '/data' },
    getStorageSync: (key) => (key in stored ? stored[key] : ''),
    setStorageSync: (key, value) => { stored[key] = value; },
    getFileSystemManager: () => ({
      accessSync() {},
      mkdirSync() {},
      statSync() { return { size: 0 }; },
      readdirSync() { return []; },
      unlinkSync() {},
      copyFileSync() {}
    }),
    showToast() {},
    reLaunch() {}
  };
  const syncPath = require.resolve(path.join(ROOT, 'utils/sync.js'));
  const prevSync = require.cache[syncPath];
  const prevApp = global.App;
  const prevWx = global.wx;
  let syncOpts = null;
  const syncStub = { start() {}, stop() {}, state: () => 'local', pending: () => 0, subscribe: () => () => {}, retryNow() {} };
  require.cache[syncPath] = {
    id: syncPath,
    filename: syncPath,
    loaded: true,
    exports: {
      createSync(opts) {
        syncOpts = opts;
        return syncStub;
      }
    }
  };
  const appPath = require.resolve(path.join(ROOT, 'app.js'));
  let appCfg = null;
  try {
    global.wx = mockWx;
    global.App = (cfg) => { appCfg = cfg; };
    delete require.cache[appPath];
    require(appPath);
    assert.ok(appCfg && appCfg.globalData, 'app must register');
    appCfg.onLaunch.call(appCfg);
    const store = appCfg.globalData.store;
    const uploader = appCfg.globalData.uploader;
    assert.ok(syncOpts && typeof syncOpts.shouldHold === 'function', 'createSync must receive shouldHold');
    assert.equal(typeof syncOpts.onRetryNow, 'function', 'createSync must receive onRetryNow to reset bounded thumb retries');
    assert.ok(uploader && typeof uploader.needsUpload === 'function');

    const album = store.createAlbum({ title: '壳防护' });
    const [local] = store.addPhotos(album.id, [{ path: '/data/ca-photos/a.jpg', media: 'image' }]);
    const [remote] = store.addPhotos(album.id, [{ path: 'media/c/comp', media: 'image' }]);
    const ops = store.takeOutbox(100);
    const localOp = ops.find((o) => o.entity === 'photo' && o.id === local.id);
    const remoteOp = ops.find((o) => o.entity === 'photo' && o.id === remote.id);
    const albumOp = ops.find((o) => o.entity === 'album');
    assert.ok(localOp && remoteOp && albumOp);

    assert.equal(syncOpts.shouldHold(localOp), true, 'unuploaded local photo upsert must be held');
    assert.equal(syncOpts.shouldHold(remoteOp), false, 'non-local media ops must keep pushing');
    assert.equal(syncOpts.shouldHold(albumOp), false, 'non-photo ops are never held');

    store.patchLocalPhoto(local.id, { remoteUploaded: true });
    assert.equal(syncOpts.shouldHold(localOp), false, 'uploaded photo metadata is released on the next push');
    store.patchLocalPhoto(local.id, { remoteUploaded: false, ossUploaded: true });
    assert.equal(syncOpts.shouldHold(localOp), false, 'oss-delivered photos are not held');
    store.deletePhoto(local.id);
    assert.equal(syncOpts.shouldHold(localOp), false, 'deleted photos must not leave a stuck upsert op');
  } finally {
    delete require.cache[appPath];
    if (prevSync) require.cache[syncPath] = prevSync;
    else delete require.cache[syncPath];
    if (prevApp === undefined) delete global.App;
    else global.App = prevApp;
    if (prevWx === undefined) delete global.wx;
    else global.wx = prevWx;
  }
});
