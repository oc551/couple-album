const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

test('missing-photo toast adapts copy to connection state and throttles repeats', async () => {
  const toasts = [];
  const files = new Map();
  const stored = {
    'ca.v1.meta': { serverUrl: 'http://pc', token: '', coupleId: 'c-1', me: { id: 'u-me', name: '我' } },
    'ca.v1.photos': [
      {
        id: 'ph-miss',
        albumId: 'al-1',
        media: 'image',
        path: '',
        thumb: '',
        isDeleted: false,
        tags: [],
        remoteUrls: { thumb: '/files/thumb/ph-miss?exp=1&sig=old' }
      }
    ]
  };
  const fsm = {
    accessSync(p) {
      if (!files.has(p)) throw new Error('ENOENT ' + p);
    },
    mkdirSync() {},
    statSync(p) {
      if (!files.has(p)) throw new Error('ENOENT ' + p);
      return { size: files.get(p) };
    },
    unlinkSync(p) { files.delete(p); },
    copyFileSync(src, dest) { files.set(dest, files.get(src) || 0); },
    readdirSync() { return []; }
  };
  const prevWx = global.wx;
  const prevApp = global.App;
  const prevGetApp = global.getApp;
  const realNow = Date.now;
  let now = 1000000;
  Date.now = () => now;
  let app = null;
  let syncState = 'offline';
  global.wx = {
    env: { USER_DATA_PATH: '/data' },
    getStorageSync: (key) => (key in stored ? stored[key] : ''),
    setStorageSync: (key, value) => { stored[key] = value; },
    getFileSystemManager: () => fsm,
    downloadFile: (o) => o.fail({ errMsg: 'downloadFile:fail offline' }),
    request: (o) => o.fail({ errMsg: 'request:fail offline' }),
    showToast: (o) => toasts.push(o)
  };
  global.App = (cfg) => { app = cfg; };
  global.getApp = () => ({ globalData: { sync: { state: () => syncState } } });
  const appPath = require.resolve(path.join(ROOT, 'app.js'));
  try {
    delete require.cache[appPath];
    require(appPath);
    assert.ok(app && app.globalData, 'app must register');

    const store = require('../utils/store.js').getStore();
    store.setMeta({ serverUrl: '' });
    await app.globalData.rehydrate('ph-miss');
    assert.equal(toasts.length, 1, 'first failure must surface a toast');
    assert.match(toasts[0].title, /连上电脑后可看/);
    assert.equal(toasts[0].icon, 'none');

    now += 11000;
    store.setMeta({ serverUrl: 'http://pc' });
    syncState = 'offline';
    await app.globalData.rehydrate('ph-miss');
    assert.equal(toasts.length, 2);
    assert.match(toasts[1].title, /当前离线，连上电脑或网络后可看/);
    assert.doesNotMatch(toasts[1].title, /照片还在电脑上，开机后可看/);

    await app.globalData.rehydrate('ph-miss');
    await app.globalData.rehydrate('ph-miss');
    assert.equal(toasts.length, 2, 'repeat failures within 10s must be throttled');

    now += 11000;
    syncState = 'online';
    await app.globalData.rehydrate('ph-miss');
    assert.equal(toasts.length, 3);
    assert.match(toasts[2].title, /稍后会自动重试/, 'online failure must promise an automatic retry');

    now += 11000;
    syncState = 'syncing';
    await app.globalData.rehydrate('ph-miss');
    assert.equal(toasts.length, 4);
    assert.match(toasts[3].title, /正在同步回忆，稍后会自动重试/);
  } finally {
    Date.now = realNow;
    delete require.cache[appPath];
    if (prevWx === undefined) delete global.wx;
    else global.wx = prevWx;
    if (prevApp === undefined) delete global.App;
    else global.App = prevApp;
    if (prevGetApp === undefined) delete global.getApp;
    else global.getApp = prevGetApp;
  }
});
