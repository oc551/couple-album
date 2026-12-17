const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

test('ensureComp failures surface a throttled toast while keeping the empty fallback', async () => {
  const toasts = [];
  const files = new Map();
  const photo = {
    id: 'ph-offline',
    albumId: 'al-1',
    media: 'image',
    path: '',
    thumb: '',
    isDeleted: false,
    tags: [],
    remoteUrls: { comp: '/files/comp/ph-offline?exp=1&sig=old' }
  };
  const stored = {
    'ca.v1.meta': { serverUrl: 'http://pc', token: '', coupleId: 'c-1' },
    'ca.v1.photos': [photo]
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
  let app = null;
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
  const appPath = require.resolve(path.join(ROOT, 'app.js'));
  try {
    delete require.cache[appPath];
    require(appPath);
    assert.ok(app && app.globalData, 'app must register');
    const first = await app.globalData.ensureComp('ph-offline');
    assert.strictEqual(first, '', 'fallback return value must stay empty for the lightbox poster fallback');
    assert.equal(toasts.length, 1, 'a failed comp fetch must show a visible message');
    assert.match(toasts[0].title, /高清图加载失败/);
    assert.equal(toasts[0].icon, 'none');
    const second = await app.globalData.ensureComp('ph-offline');
    assert.strictEqual(second, '');
    assert.equal(toasts.length, 1, 'repeat failures must be throttled instead of spamming toasts');
  } finally {
    delete require.cache[appPath];
    if (prevWx === undefined) delete global.wx; else global.wx = prevWx;
    if (prevApp === undefined) delete global.App; else global.App = prevApp;
  }
});
