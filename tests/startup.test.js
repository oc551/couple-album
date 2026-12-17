const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { scheduleAfterFirstFrame, STARTUP_DEFER_MS } = require('../utils/startup.js');

const ROOT = path.join(__dirname, '..');

function launchApp(stored) {
  const store = stored || {};
  const relaunched = [];
  const mockWx = {
    env: { USER_DATA_PATH: '/data' },
    getStorageSync: (key) => (key in store ? store[key] : ''),
    setStorageSync: (key, value) => { store[key] = value; },
    getFileSystemManager: () => ({
      accessSync() {},
      mkdirSync() {},
      statSync() { return { size: 0 }; },
      readdirSync() { return []; },
      unlinkSync() {},
      copyFileSync() {}
    }),
    loadFontFace: (o) => { if (o && o.success) o.success(); },
    showToast() {},
    reLaunch: (arg) => relaunched.push(arg.url),
    onNetworkStatusChange() {}
  };
  const syncPath = require.resolve(path.join(ROOT, 'utils/sync.js'));
  const prevSync = require.cache[syncPath];
  const prevApp = global.App;
  const prevWx = global.wx;
  const storePath = require.resolve(path.join(ROOT, 'utils/store.js'));
  delete require.cache[storePath];
  require.cache[syncPath] = {
    id: syncPath,
    filename: syncPath,
    loaded: true,
    exports: {
      createSync() {
        return { start() {}, stop() {}, state: () => 'local', pending: () => 0, subscribe: () => () => {} };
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
    return { appCfg, relaunched, store: appCfg.globalData.store };
  } finally {
    delete require.cache[appPath];
    if (prevSync) require.cache[syncPath] = prevSync;
    else delete require.cache[syncPath];
    if (prevApp === undefined) delete global.App;
    else global.App = prevApp;
    if (prevWx === undefined) delete global.wx;
    else global.wx = prevWx;
    delete require.cache[storePath];
  }
}

test('startup defers work once with the shared default delay', () => {
  let scheduled = null;
  let calls = 0;
  const handle = scheduleAfterFirstFrame(() => { calls += 1; }, undefined, (fn, ms) => {
    scheduled = { fn: fn, ms: ms };
    return 42;
  });
  assert.strictEqual(handle, 42, 'returns the timer handle');
  assert.strictEqual(STARTUP_DEFER_MS, 300);
  assert.strictEqual(scheduled.ms, STARTUP_DEFER_MS);
  assert.strictEqual(calls, 0, 'must not run synchronously');
  scheduled.fn();
  assert.strictEqual(calls, 1);
});

test('startup accepts an explicit delay and falls back for invalid values', () => {
  const seen = [];
  const timer = (fn, ms) => { seen.push(ms); return 1; };
  scheduleAfterFirstFrame(() => {}, 0, timer);
  scheduleAfterFirstFrame(() => {}, 750, timer);
  scheduleAfterFirstFrame(() => {}, -1, timer);
  scheduleAfterFirstFrame(() => {}, NaN, timer);
  assert.deepStrictEqual(seen, [0, 750, STARTUP_DEFER_MS, STARTUP_DEFER_MS]);
});

test('app first launch routes fresh installs to bind welcome', () => {
  const fresh = launchApp({});
  assert.deepStrictEqual(fresh.relaunched, ['/pages/bind/bind?welcome=1']);
  assert.strictEqual(fresh.store.snapshot().meta.onboarded, false);
});

test('app first launch skips onboarding when onboarded, seeded or local data exists', () => {
  assert.deepStrictEqual(launchApp({ 'ca.v1.meta': { onboarded: true } }).relaunched, []);
  assert.deepStrictEqual(launchApp({ 'ca.v1.meta': { seeded: true } }).relaunched, []);
  assert.deepStrictEqual(launchApp({ 'ca.v1.albums': [{ id: 'a1', title: 'x', isDeleted: false }] }).relaunched, []);
  assert.deepStrictEqual(launchApp({ 'ca.v1.photos': [{ id: 'p1', albumId: 'a1', path: '/a.jpg' }] }).relaunched, []);
});

test('app launch keeps the bind redirect for unpaired servers and stays put for bound users', () => {
  assert.deepStrictEqual(
    launchApp({ 'ca.v1.meta': { serverUrl: 'http://pc', coupleId: '' } }).relaunched,
    ['/pages/bind/bind'],
    'configured but unpaired users go to bind without the welcome flag'
  );
  assert.deepStrictEqual(
    launchApp({ 'ca.v1.meta': { serverUrl: 'http://pc', coupleId: 'c-1' } }).relaunched,
    [],
    'bound users must not be pulled back to bind'
  );
});
