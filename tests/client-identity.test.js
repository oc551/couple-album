const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createStore, memoryStorage } = require('../utils/store.js');
const { createUploader } = require('../utils/photo-upload.js');

const ROOT = path.join(__dirname, '..');

async function withGlobals(patch, fn) {
  const prev = {};
  Object.keys(patch).forEach((k) => { prev[k] = global[k]; });
  Object.keys(patch).forEach((k) => { global[k] = patch[k]; });
  try {
    return await fn();
  } finally {
    Object.keys(patch).forEach((k) => {
      if (prev[k] === undefined) delete global[k];
      else global[k] = prev[k];
    });
  }
}

function loadBindPage(store) {
  const storeMod = require('../utils/store.js');
  const prevGetStore = storeMod.getStore;
  storeMod.getStore = () => store;
  const prevPage = global.Page;
  let captured = null;
  global.Page = (cfg) => { captured = cfg; };
  const file = path.join(ROOT, 'pages/bind/bind.js');
  try {
    delete require.cache[require.resolve(file)];
    require(file);
  } finally {
    global.Page = prevPage;
    storeMod.getStore = prevGetStore;
    delete require.cache[require.resolve(file)];
  }
  assert.ok(captured, 'bind page must register');
  return captured;
}

function bindInstance(cfg, store, api) {
  return {
    data: Object.assign({}, cfg.data),
    store: store,
    setData(patch) { Object.assign(this.data, patch); },
    startWait() {},
    stopWait() {},
    api: () => api
  };
}

test('bind login writes server user.id into meta.me while keeping local name and avatar', async () => {
  const store = createStore(memoryStorage());
  store.setMeta({
    serverUrl: 'http://pc',
    loggedOut: false,
    me: { id: 'u-me', name: '小美', avatar: '/av/a.png' }
  });
  const cfg = loadBindPage(store);
  const apiCalls = [];
  const reLaunched = [];
  const api = {
    async login(code) {
      apiCalls.push(['login', code]);
      return {
        token: 'tk-real',
        user: { id: 'u-server-a', nickname: '服务端昵称', avatar_url: 'https://x/a.png' },
        couple: { id: 'c-1' }
      };
    },
    async invite() { throw new Error('must not call invite after paired login'); }
  };
  const inst = bindInstance(cfg, store, api);
  await withGlobals({
    wx: {
      login: (o) => o.success({ code: 'wx-code' }),
      reLaunch: (o) => reLaunched.push(o.url),
      showToast: () => {}
    },
    getApp: () => ({ globalData: {} })
  }, async () => {
    await cfg.ensureBind.call(inst);
  });
  const meta = store.snapshot().meta;
  assert.equal(meta.token, 'tk-real');
  assert.equal(meta.coupleId, 'c-1');
  assert.equal(meta.me.id, 'u-server-a', 'meta.me.id must come from the server user id');
  assert.equal(meta.me.name, '小美', 'local display name must be preserved');
  assert.equal(meta.me.avatar, '/av/a.png', 'local avatar must be preserved');
  assert.equal(meta.me.nickname, undefined, 'raw server user payload must not leak into meta.me');
  assert.equal(store.snapshot().outbox.length, 0, 'token/coupleId/me stay device-local and must not enqueue an op');
  assert.deepEqual(apiCalls, [['login', 'wx-code']]);
  assert.deepEqual(reLaunched, ['/pages/rope/rope']);
});

test('bind login persists partnerId from couple member ids while keeping identity local', async () => {
  const store = createStore(memoryStorage());
  store.setMeta({
    serverUrl: 'http://pc',
    loggedOut: false,
    me: { id: 'u-me', name: '小美', avatar: '/av/a.png' }
  });
  const cfg = loadBindPage(store);
  const reLaunched = [];
  const api = {
    async login() {
      return {
        token: 'tk-pair',
        user: { id: 'u-a', nickname: '服务端昵称' },
        couple: { id: 'c-1', member_a: 'u-a', member_b: 'u-b' }
      };
    },
    async invite() { throw new Error('must not call invite after paired login'); }
  };
  const inst = bindInstance(cfg, store, api);
  await withGlobals({
    wx: {
      login: (o) => o.success({ code: 'wx-code' }),
      reLaunch: (o) => reLaunched.push(o.url),
      showToast: () => {}
    },
    getApp: () => ({ globalData: {} })
  }, async () => {
    await cfg.ensureBind.call(inst);
  });
  const meta = store.snapshot().meta;
  assert.equal(meta.coupleId, 'c-1');
  assert.equal(meta.partnerId, 'u-b', 'partnerId must be derived from member_a/member_b');
  assert.equal(meta.token, 'tk-pair');
  assert.equal(meta.onboarded, true);
  assert.equal(store.snapshot().outbox.length, 0, 'partnerId/login fields must stay device-local');
  assert.deepEqual(reLaunched, ['/pages/rope/rope']);
});

test('bind login without r.user neither crashes nor resets meta.me', async () => {
  const store = createStore(memoryStorage());
  store.setMeta({ serverUrl: 'http://pc', loggedOut: false });
  const cfg = loadBindPage(store);
  const reLaunched = [];
  const api = {
    async login() {
      return { token: 'tk-no-user', couple: null };
    },
    async invite() {
      return { couple: { id: 'c-2' } };
    }
  };
  const inst = bindInstance(cfg, store, api);
  await withGlobals({
    wx: {
      login: (o) => o.success({ code: 'wx-code' }),
      reLaunch: (o) => reLaunched.push(o.url),
      showToast: () => {}
    },
    getApp: () => ({ globalData: {} })
  }, async () => {
    await cfg.ensureBind.call(inst);
  });
  const meta = store.snapshot().meta;
  assert.equal(meta.token, 'tk-no-user');
  assert.equal(meta.coupleId, 'c-2');
  assert.equal(meta.me.id, 'u-me', 'missing user must keep the existing identity');
  assert.equal(meta.me.name, '我');
  assert.deepEqual(reLaunched, ['/pages/rope/rope']);
});

test('app reauthenticate writes server user.id into meta.me and tolerates missing user', async () => {
  const stored = {
    'ca.v1.meta': {
      serverUrl: 'http://pc',
      token: 'tk-old',
      coupleId: 'c-1',
      loggedOut: false,
      me: { id: 'u-me', name: '小美', avatar: '/av/a.png' }
    }
  };
  const loginRequests = [];
  let loginPayload = { token: 'tk-new', user: { id: 'u-server-b' }, couple: { id: 'c-9', member_a: 'u-server-b', member_b: 'u-partner' } };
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
    login: (o) => o.success({ code: 'wx-code' }),
    loadFontFace: (o) => { if (o && o.success) o.success(); },
    request: (o) => {
      if (o.url !== 'http://pc/api/v1/auth/login') {
        o.fail({ errMsg: 'unexpected ' + o.url });
        return;
      }
      loginRequests.push(o);
      if (!loginPayload) {
        o.success({ statusCode: 200, data: {} });
        return;
      }
      o.success({ statusCode: 200, data: loginPayload });
    },
    showToast: () => {},
    reLaunch: () => {}
  };

  const syncPath = require.resolve(path.join(ROOT, 'utils/sync.js'));
  const prevSync = require.cache[syncPath];
  const prevApp = global.App;
  let syncOpts = null;
  const syncStub = {
    start() {},
    stop() {},
    state: () => 'offline',
    pending: () => 0,
    subscribe: () => () => {}
  };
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
    global.App = (cfg) => { appCfg = cfg; };
    delete require.cache[appPath];
    require(appPath);
  } finally {
    if (prevSync) require.cache[syncPath] = prevSync;
    else delete require.cache[syncPath];
    if (prevApp === undefined) delete global.App;
    else global.App = prevApp;
    delete require.cache[appPath];
  }
  assert.ok(appCfg && appCfg.globalData, 'app must register');

  await withGlobals({ wx: mockWx }, async () => {
    appCfg.onLaunch.call(appCfg);
    assert.ok(syncOpts && typeof syncOpts.reauthenticate === 'function', 'createSync must receive reauthenticate');
    const store = appCfg.globalData.store;

    const fresh = await syncOpts.reauthenticate();
    assert.equal(fresh, 'tk-new');
    assert.equal(loginRequests.length, 1);
    const meta = store.snapshot().meta;
    assert.equal(meta.token, 'tk-new');
    assert.equal(meta.coupleId, 'c-9');
    assert.equal(meta.partnerId, 'u-partner', 'reauth must persist partnerId from couple members');
    assert.equal(meta.me.id, 'u-server-b');
    assert.equal(meta.me.name, '小美');
    assert.equal(meta.me.avatar, '/av/a.png');
    assert.equal(store.snapshot().outbox.length, 0, 'reauth identity update must not enqueue a sync op');

    loginPayload = { token: 'tk-no-user' };
    const fresh2 = await syncOpts.reauthenticate();
    assert.equal(fresh2, 'tk-no-user');
    assert.equal(store.snapshot().meta.me.id, 'u-server-b', 'missing user must keep the existing identity');
    assert.equal(store.snapshot().meta.me.name, '小美');
    assert.equal(store.snapshot().meta.coupleId, 'c-9');
    assert.equal(store.snapshot().meta.partnerId, 'u-partner', 'missing couple must keep the existing partnerId');

    loginPayload = null;
    const fresh3 = await syncOpts.reauthenticate();
    assert.equal(fresh3, '', 'missing token must fail the reauth instead of storing undefined');
    assert.equal(store.snapshot().meta.token, 'tk-no-user', 'failed reauth must not corrupt the existing token');
  });
});

test('photo upload multipart meta carries origStatus skipped and defaults invalid values to pending', async () => {
  const store = createStore(memoryStorage());
  const album = store.createAlbum({ title: '上传' });
  const created = store.addPhotos(album.id, [
    { path: '/local/skip.jpg', media: 'image', origStatus: 'skipped' },
    { path: '/local/pend.jpg', media: 'image' },
    { path: '/local/bad.jpg', media: 'image', origStatus: 'not-a-status' }
  ]);
  const calls = [];
  const uploader = createUploader({
    store,
    isLocal: () => true,
    makeComp: async () => '/tmp/comp.jpg',
    uploadPhoto: async (args) => { calls.push(args); return {}; }
  });
  const r = await uploader.flush();
  assert.equal(r.uploaded, 3);
  assert.equal(r.failed, 0);
  assert.equal(calls.length, 3);
  const byId = new Map(calls.map((c) => [c.meta.id, c.meta]));
  assert.equal(byId.get(created[0].id).origStatus, 'skipped');
  assert.equal(byId.get(created[1].id).origStatus, 'pending');
  assert.equal(byId.get(created[2].id).origStatus, 'pending', 'unknown origStatus must fall back to pending');
  assert.equal(byId.get(created[0].id).albumId, album.id);
  assert.equal(byId.get(created[0].id).media, 'image');
  assert.equal(byId.get(created[0].id).ext, 'jpg');
});

test('remote photo partial upsert keeps previously known remoteUrls keys', () => {
  const store = createStore(memoryStorage());
  const compUrl = '/files/comp/ph-1?exp=1&sig=a';
  const thumbUrl = '/files/thumb/ph-1?exp=1&sig=b';
  store.applyRemote([
    {
      seq: 1,
      entity: 'photo',
      id: 'ph-1',
      op: 'upsert',
      payload: {
        id: 'ph-1',
        albumId: 'al-1',
        path: '',
        thumb: '/local/thumb-cache.jpg',
        media: 'image',
        origStatus: 'pending',
        hasComp: true,
        hasThumb: true,
        isDeleted: false,
        tags: [],
        takenAt: 1,
        remoteUrls: { comp: compUrl, thumb: thumbUrl }
      }
    }
  ]);
  assert.equal(store.snapshot().outbox.length, 0);

  const origUrl = '/files/orig/ph-1?exp=2&sig=c';
  store.applyRemote([
    { seq: 2, entity: 'photo', id: 'ph-1', op: 'upsert', payload: { id: 'ph-1', origStatus: 'done', remoteUrls: { orig: origUrl } } }
  ]);
  let photo = store.photoById('ph-1');
  assert.equal(photo.origStatus, 'done');
  assert.deepEqual(photo.remoteUrls, { comp: compUrl, thumb: thumbUrl, orig: origUrl });
  assert.equal(photo.hasComp, true);
  assert.equal(photo.hasThumb, true);
  assert.equal(photo.thumb, '/local/thumb-cache.jpg', 'local cached thumb must survive a partial payload');
  assert.equal(store.snapshot().cursor, 2);
  assert.equal(store.snapshot().outbox.length, 0, 'applyRemote must never enqueue outbox ops');

  const thumb2 = '/files/thumb/ph-1?exp=3&sig=d';
  store.applyRemote([
    { seq: 3, entity: 'photo', id: 'ph-1', op: 'upsert', payload: { id: 'ph-1', remoteUrls: { thumb: thumb2 } } }
  ]);
  photo = store.photoById('ph-1');
  assert.deepEqual(photo.remoteUrls, { comp: compUrl, thumb: thumb2, orig: origUrl });
});

test('app reauthenticate refuses silent wx.login after revoked loggedOut gate, and onShow/network recovery retry sync', async () => {
  const stored = {
    'ca.v1.meta': { serverUrl: 'http://pc', token: '', coupleId: '', loggedOut: true, me: { id: 'u-me', name: '我' } }
  };
  let wxLoginCalls = 0;
  let requestCalls = 0;
  let netCb = null;
  const toasts = [];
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
    login: (o) => {
      wxLoginCalls += 1;
      o.success({ code: 'wx-code' });
    },
    loadFontFace: (o) => { if (o && o.success) o.success(); },
    request: (o) => {
      requestCalls += 1;
      o.fail({ errMsg: 'unexpected ' + o.url });
    },
    showToast: (o) => toasts.push(o.title),
    reLaunch: () => {},
    onNetworkStatusChange: (cb) => { netCb = cb; }
  };

  const syncPath = require.resolve(path.join(ROOT, 'utils/sync.js'));
  const prevSync = require.cache[syncPath];
  const prevApp = global.App;
  let syncOpts = null;
  let retries = 0;
  const syncStub = {
    start() {},
    stop() {},
    state: () => 'offline',
    pending: () => 0,
    retryNow: () => { retries += 1; },
    subscribe: () => () => {}
  };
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
    global.App = (cfg) => { appCfg = cfg; };
    delete require.cache[appPath];
    require(appPath);
  } finally {
    if (prevSync) require.cache[syncPath] = prevSync;
    else delete require.cache[syncPath];
    if (prevApp === undefined) delete global.App;
    else global.App = prevApp;
    delete require.cache[appPath];
  }
  assert.ok(appCfg && appCfg.globalData, 'app must register');

  await withGlobals({ wx: mockWx }, async () => {
    appCfg.onLaunch.call(appCfg);
    assert.ok(syncOpts && typeof syncOpts.reauthenticate === 'function', 'createSync must receive reauthenticate');
    const store = appCfg.globalData.store;
    store.setMeta({ token: '', coupleId: '', loggedOut: true });
    const fresh = await syncOpts.reauthenticate();
    assert.equal(fresh, '', 'loggedOut gate must fail reauth without logging in');
    assert.equal(wxLoginCalls, 0, 'must not silently call wx.login after revoked/logout-all');
    assert.equal(requestCalls, 0, 'no login request may be sent');
    const meta = store.snapshot().meta;
    assert.equal(meta.loggedOut, true);
    assert.equal(meta.token, '');
    assert.equal(typeof syncOpts.onRevoked, 'function', 'app must react to revoked sessions');
    syncOpts.onRevoked();
    assert.ok(toasts.some((t) => /重新登录/.test(t)), 'revoked must surface a re-login hint');
    assert.equal(store.snapshot().meta.loggedOut, true);

    retries = 0;
    assert.equal(typeof appCfg.onShow, 'function');
    appCfg.onShow.call(appCfg);
    assert.equal(retries, 1, 'App.onShow must trigger immediate sync retry');
    assert.equal(typeof netCb, 'function', 'network listener must be registered');
    netCb({ isConnected: false });
    assert.equal(retries, 1, 'disconnect must not trigger retry');
    netCb({ isConnected: true });
    assert.equal(retries, 2, 'network recovery must trigger immediate sync retry');
  });
});
