const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createStore, memoryStorage } = require('../utils/store.js');

const ROOT = path.join(__dirname, '..');

function loadBindPage(getStoreImpl) {
  const storeMod = require('../utils/store.js');
  const prevGetStore = storeMod.getStore;
  if (getStoreImpl) storeMod.getStore = getStoreImpl;
  const prevPage = global.Page;
  let captured = null;
  global.Page = (cfg) => { captured = cfg; };
  try {
    delete require.cache[require.resolve(path.join(ROOT, 'pages/bind/bind.js'))];
    require(path.join(ROOT, 'pages/bind/bind.js'));
  } finally {
    global.Page = prevPage;
    storeMod.getStore = prevGetStore;
    delete require.cache[require.resolve(path.join(ROOT, 'pages/bind/bind.js'))];
  }
  assert.ok(captured, 'bind page must register');
  return captured;
}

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

function bindMethods(cfg, inst) {
  Object.keys(cfg).forEach((k) => {
    if (typeof cfg[k] === 'function' && typeof inst[k] !== 'function') inst[k] = cfg[k].bind(inst);
  });
  return inst;
}

test('bind relogin ignores taps while a login request is already in flight', () => {
  const cfg = loadBindPage();
  let ensured = 0;
  const inst = {
    data: Object.assign({}, cfg.data, { loading: true }),
    ensureBind() { ensured += 1; }
  };
  cfg.relogin.call(inst);
  assert.equal(ensured, 0, 'double tapping relogin must not start a second login');
});

test('bind join ignores taps while another request is loading', async () => {
  const cfg = loadBindPage();
  let joined = 0;
  const inst = {
    data: Object.assign({}, cfg.data, { loading: true, localMode: false, codeInput: 'ABC123' }),
    store: {
      snapshot: () => ({ meta: { token: 'tk', serverUrl: 'http://pc:3000' } }),
      setMeta() {}
    },
    api: () => ({ join: () => { joined += 1; return Promise.resolve({ coupleId: 'c1' }); } }),
    stopWait() {},
    setData() {}
  };
  await withGlobals({
    wx: { showToast() {}, reLaunch() {} },
    getApp: () => ({ globalData: {} })
  }, async () => {
    cfg.join.call(inst);
    await new Promise((r) => setImmediate(r));
    assert.equal(joined, 0, 'double tapping join must not fire two join requests');
  });
});

test('bind manual join saves partnerId and clears the pending invite code', async () => {
  const store = createStore(memoryStorage());
  store.setMeta({ serverUrl: 'http://pc', token: 'tk', coupleId: '', pendingInviteCode: '111111' });
  const cfg = loadBindPage(() => store);
  const reLaunched = [];
  const toasts = [];
  const calls = [];
  const api = {
    async join(code, token) {
      calls.push([code, token]);
      return { coupleId: 'c-3', partnerId: 'u-p' };
    }
  };
  const inst = bindMethods(cfg, {
    data: Object.assign({}, cfg.data, { localMode: false, loading: false, codeInput: '654321' }),
    store,
    api: () => api,
    setData(patch) { Object.assign(this.data, patch); }
  });
  await withGlobals({
    wx: { showToast: (o) => toasts.push(o.title), reLaunch: (o) => reLaunched.push(o.url) },
    getApp: () => ({ globalData: {} })
  }, async () => {
    cfg.join.call(inst);
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
  });
  assert.deepEqual(calls, [['654321', 'tk']]);
  const meta = store.snapshot().meta;
  assert.equal(meta.coupleId, 'c-3');
  assert.equal(meta.partnerId, 'u-p');
  assert.equal(meta.pendingInviteCode, '');
  assert.equal(meta.onboarded, true);
  assert.equal(inst.data.loading, false);
  assert.deepEqual(reLaunched, ['/pages/rope/rope']);
  assert.ok(toasts.some((t) => /配对成功/.test(t)));
  assert.equal(store.snapshot().outbox.length, 0);
});

test('bind page shows a login entry when the token is missing and tracks meta changes', async () => {
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/bind/bind.wxml'), 'utf8');
  assert.match(wxml, /loggedOut \|\| !hasToken/, 'login block must also cover a missing token');
  const meta = { bgId: 'bg-01', serverUrl: '', token: '', coupleId: '', loggedOut: false, reduceMotion: false };
  let listener = null;
  const fakeStore = {
    snapshot: () => ({ meta }),
    subscribe: (fn) => { listener = fn; return () => {}; }
  };
  const cfg = loadBindPage(() => fakeStore);
  const inst = {
    data: JSON.parse(JSON.stringify(cfg.data)),
    setData(patch, cb) {
      Object.assign(this.data, patch);
      if (cb) cb();
    }
  };
  await withGlobals({
    wx: {
      getWindowInfo: () => ({ windowWidth: 390, windowHeight: 844, statusBarHeight: 20, safeArea: { top: 20, bottom: 844 } }),
      getMenuButtonBoundingClientRect: () => ({ bottom: 60 }),
      showToast() {}
    },
    getApp: () => ({ globalData: {} })
  }, () => {
    cfg.onLoad.call(inst, {});
    assert.equal(inst.data.hasToken, false);
    assert.equal(inst.data.loggedOut, false);
    assert.ok(listener, 'store subscription must be registered');
    meta.token = 'tk-new';
    meta.loggedOut = true;
    meta.bgId = 'bg-02';
    listener();
    assert.equal(inst.data.hasToken, true, 'token set by login must reveal the invite UI');
    assert.equal(inst.data.loggedOut, true);
    assert.match(inst.data.bgUrl, /bg-02/);
  });
});

test('bind checkPaired surfaces polling failures with a retry path and clears them on recovery', async () => {
  const cfg = loadBindPage();
  let calls = 0;
  let failing = true;
  const meta = { serverUrl: 'http://pc', token: 'tk', coupleId: '', loggedOut: false };
  const inst = {
    data: Object.assign({}, cfg.data, { waiting: true }),
    store: { snapshot: () => ({ meta }), setMeta() {} },
    api: () => ({
      invite: async () => {
        calls += 1;
        if (failing) throw new Error('request:fail timeout');
        return { inviteCode: '123456', couple: null };
      }
    }),
    setData(patch) {
      Object.assign(this.data, patch);
    },
    startWait() {},
    stopWait() {}
  };
  await withGlobals({ wx: { showToast() {}, reLaunch() {} }, getApp: () => ({ globalData: {} }) }, async () => {
    await cfg.checkPaired.call(inst);
    assert.equal(calls, 1);
    assert.ok(inst.data.waitError, 'polling failure must stay visible');
    assert.ok(inst.data.waitErrorAction, 'polling failure must offer a next step');
    assert.doesNotMatch(inst.data.waitError + inst.data.waitErrorAction, /http-\d+|fail|request:/i);
    failing = false;
    await cfg.checkPaired.call(inst);
    assert.equal(calls, 2);
    assert.equal(inst.data.waitError, '', 'recovery must clear the visible error');
    assert.equal(inst.data.waitErrorAction, '');
  });
  const src = fs.readFileSync(path.join(ROOT, 'pages/bind/bind.js'), 'utf8');
  assert.doesNotMatch(src, /\.catch\(\(\)\s*=>\s*\{\s*\}\)/, 'polling failures must not be swallowed');
});

test('bind polling revoked response stops waiting and demands re-login', async () => {
  const cfg = loadBindPage();
  const meta = { serverUrl: 'http://pc', token: 'tk', coupleId: '', loggedOut: false };
  let stopped = 0;
  const inst = bindMethods(cfg, {
    data: Object.assign({}, cfg.data, { waiting: true }),
    store: {
      snapshot: () => ({ meta }),
      setMeta(patch) {
        Object.assign(meta, patch);
      }
    },
    api: () => ({
      invite: async () => {
        const e = new Error('http-401');
        e.statusCode = 401;
        e.code = 'revoked';
        throw e;
      }
    }),
    setData(patch) {
      Object.assign(this.data, patch);
    },
    startWait() {},
    stopWait() {
      stopped += 1;
    }
  });
  await withGlobals({ wx: { showToast() {}, reLaunch() {} }, getApp: () => ({ globalData: {} }) }, async () => {
    await cfg.checkPaired.call(inst);
  });
  assert.equal(meta.loggedOut, true, 'revoked must persist the loggedOut gate');
  assert.equal(meta.token, '', 'revoked must clear the session token');
  assert.ok(stopped >= 1, 'polling must stop after revoked');
  assert.equal(inst.data.loggedOut, true);
  assert.equal(inst.data.hasToken, false);
  assert.match(inst.data.authHint, /重新登录/);
});

test('bind invite and qrcode failures are friendly, retryable and free of technical codes', async () => {
  const store = createStore(memoryStorage());
  store.setMeta({ serverUrl: 'http://pc', token: 'tk', coupleId: '', loggedOut: false });
  const cfg = loadBindPage(store);
  let inviteFail = true;
  let qrFail = true;
  let invites = 0;
  let qrs = 0;
  const api = {
    async invite() {
      invites += 1;
      if (inviteFail) {
        const e = new Error('http-409');
        e.statusCode = 409;
        e.code = 'awaiting';
        throw e;
      }
      return { inviteCode: '654321' };
    },
    async qrcode() {
      qrs += 1;
      if (qrFail) {
        const e = new Error('http-503');
        e.statusCode = 503;
        throw e;
      }
      return '/tmp/qr.png';
    }
  };
  const inst = bindMethods(cfg, {
    data: JSON.parse(JSON.stringify(cfg.data)),
    store,
    setData(patch) {
      Object.assign(this.data, patch);
    },
    startWait() {},
    stopWait() {},
    api: () => api
  });
  const toasts = [];
  await withGlobals({
    wx: { showToast: (o) => toasts.push(o.title), reLaunch() {} },
    getApp: () => ({ globalData: {} })
  }, async () => {
    await cfg.ensureBind.call(inst);
    assert.equal(invites, 1);
    assert.ok(inst.data.inviteError, 'invite failure must be visible');
    assert.ok(inst.data.inviteErrorAction, 'invite failure must offer a next step');
    assert.doesNotMatch(inst.data.inviteError + inst.data.inviteErrorAction, /http-|409/i);
    assert.equal(inst.data.loading, false, 'retry must stay possible after failure');

    inviteFail = false;
    cfg.retryInvite.call(inst);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(invites, 2, 'retryInvite must refetch the invite code');
    assert.equal(inst.data.inviteError, '');
    assert.equal(inst.data.inviteCode, '654321');
    assert.ok(inst.data.qrError, 'qrcode failure must be visible next to the code');
    assert.ok(inst.data.qrErrorAction, 'qrcode failure must offer a next step');
    assert.doesNotMatch(inst.data.qrError + inst.data.qrErrorAction, /http-|503/i);

    qrFail = false;
    await cfg.retryQrcode.call(inst);
    assert.equal(qrs, 2);
    assert.equal(inst.data.qrcodeSrc, '/tmp/qr.png');
    assert.equal(inst.data.qrError, '');
    assert.equal(toasts.every((t) => !/http-\d+/i.test(t)), true, 'toasts must not leak technical codes');
  });
});

test('bind login failure shows a friendly message without raw error text', async () => {
  const store = createStore(memoryStorage());
  store.setMeta({ serverUrl: 'http://pc', token: '', coupleId: '', loggedOut: false });
  const cfg = loadBindPage(store);
  const inst = {
    data: JSON.parse(JSON.stringify(cfg.data)),
    store,
    setData(patch) {
      Object.assign(this.data, patch);
    },
    startWait() {},
    stopWait() {},
    api: () => ({
      async login() {
        const e = new Error('http-500');
        e.statusCode = 500;
        throw e;
      }
    })
  };
  const toasts = [];
  await withGlobals({
    wx: { login: (o) => o.success({ code: 'wx-code' }), showToast: (o) => toasts.push(o.title), reLaunch() {} },
    getApp: () => ({ globalData: {} })
  }, async () => {
    await cfg.ensureBind.call(inst);
  });
  assert.ok(inst.data.bindError);
  assert.ok(inst.data.bindErrorAction);
  assert.doesNotMatch(inst.data.bindError + inst.data.bindErrorAction, /http-\d+|500/);
  assert.equal(inst.data.hasToken, false);
  assert.equal(toasts.every((t) => !/http-\d+|500/.test(t)), true, 'toast must not leak technical codes');
});

test('bind clears a pending invite code on deterministic join failures but keeps it for transient errors', async () => {
  const store = createStore(memoryStorage());
  store.setMeta({ serverUrl: 'http://pc', token: 'tk', coupleId: '', loggedOut: false, pendingInviteCode: '123456' });
  const cfg = loadBindPage(() => store);
  let joinCalls = 0;
  let joinErr = null;
  const api = {
    async join() {
      joinCalls += 1;
      throw joinErr;
    },
    async invite() {
      return { inviteCode: '654321' };
    },
    async qrcode() {
      return '/tmp/qr.png';
    }
  };
  const inst = bindMethods(cfg, {
    data: JSON.parse(JSON.stringify(cfg.data)),
    store,
    setData(patch) {
      Object.assign(this.data, patch);
    },
    startWait() {},
    stopWait() {},
    api: () => api
  });
  const toasts = [];
  await withGlobals({
    wx: { showToast: (o) => toasts.push(o.title), reLaunch() {} },
    getApp: () => ({ globalData: {} })
  }, async () => {
    joinErr = new Error('request:fail timeout');
    await cfg.ensureBind.call(inst);
    assert.equal(joinCalls, 1);
    assert.equal(store.snapshot().meta.pendingInviteCode, '123456', 'network failure must keep the pending invite for retry');
    assert.ok(inst.data.joinError);

    joinErr = (() => {
      const e = new Error('http-503');
      e.statusCode = 503;
      return e;
    })();
    await cfg.ensureBind.call(inst);
    assert.equal(joinCalls, 2);
    assert.equal(store.snapshot().meta.pendingInviteCode, '123456', '5xx failure must keep the pending invite for retry');

    joinErr = (() => {
      const e = new Error('http-409');
      e.statusCode = 409;
      e.code = 'invalid code';
      return e;
    })();
    await cfg.ensureBind.call(inst);
    assert.equal(joinCalls, 3);
    assert.equal(store.snapshot().meta.pendingInviteCode, '', 'deterministic failure must clear the pending invite');
    assert.match(inst.data.joinError, /邀请码不正确/);

    await cfg.ensureBind.call(inst);
    assert.equal(joinCalls, 3, 'cleared pending code must not auto-join again');
    assert.equal(toasts.filter((t) => /邀请码不正确/.test(t)).length, 1, 'deterministic failure toast must not repeat');
    assert.equal(store.snapshot().outbox.length, 0, 'pending invite is device-local');
  });
});

test('bind server switch clears old-server profiles locally while keeping local photos', async () => {
  const store = createStore(memoryStorage());
  store.setMeta({
    serverUrl: 'http://old:3000',
    token: 'tk-old',
    coupleId: 'c-old',
    partnerId: 'u-old',
    profiles: { 'u-old': { name: '旧名' } }
  });
  const album = store.createAlbum({ title: '旧相册' });
  store.addPhotos(album.id, [{ path: '/local/a.jpg', thumb: '/local/a.jpg', media: 'image' }]);
  store.ackOutbox(store.takeOutbox(100).map((o) => o.opId));
  const cfg = loadBindPage(() => store);
  const api = {
    async login() {
      return { token: 'tk-new', user: { id: 'u-a' }, couple: null };
    },
    async invite() {
      return { inviteCode: '111111' };
    },
    async qrcode() {
      return '/tmp/qr.png';
    }
  };
  const inst = bindMethods(cfg, {
    data: Object.assign({}, cfg.data, { loading: false, serverInput: 'http://new:3000', codeInput: '' }),
    store,
    api: () => api,
    startWait() {},
    stopWait() {},
    setData(patch) {
      Object.assign(this.data, patch);
    }
  });
  await withGlobals({
    wx: { login: (o) => o.success({ code: 'wx-code' }), showToast() {}, reLaunch() {} },
    getApp: () => ({ globalData: {} })
  }, async () => {
    await inst.startSync();
  });
  const meta = store.snapshot().meta;
  assert.equal(meta.serverUrl, 'http://new:3000');
  assert.equal(meta.token, 'tk-new');
  assert.deepEqual(meta.profiles, {}, 'old-server profile ids must not eat the 8-key cap on the new server');
  assert.equal(store.livePhotos().length, 1, 'server switch must keep local photos');
});

test('bind ensureBind ignores duplicate calls while a request is already in flight', async () => {
  const cfg = loadBindPage();
  const meta = { serverUrl: 'http://pc', token: 'tk', coupleId: '', loggedOut: false };
  const calls = { setData: 0, snapshot: 0, setMeta: 0, api: 0 };
  const inst = {
    data: Object.assign({}, cfg.data, { loading: true, waiting: true }),
    store: {
      snapshot() {
        calls.snapshot += 1;
        return { meta };
      },
      setMeta() {
        calls.setMeta += 1;
      }
    },
    setData(patch) {
      calls.setData += 1;
      Object.assign(this.data, patch);
    },
    api() {
      calls.api += 1;
      return { invite: async () => ({ inviteCode: '123456' }) };
    },
    startWait() {},
    stopWait() {}
  };
  const before = JSON.stringify(inst.data);
  await withGlobals({
    wx: { showToast() {}, reLaunch() {} },
    getApp: () => ({ globalData: {} })
  }, async () => {
    await cfg.ensureBind.call(inst);
  });
  assert.equal(calls.setData, 0, 'in-flight ensureBind must not rewrite loading or error fields');
  assert.equal(calls.snapshot, 0, 'in-flight ensureBind must not read the store');
  assert.equal(calls.setMeta, 0, 'in-flight ensureBind must not mutate meta');
  assert.equal(calls.api, 0, 'in-flight ensureBind must not start a second request');
  assert.equal(JSON.stringify(inst.data), before, 'duplicate call must leave page data untouched');
  assert.equal(inst.data.loading, true, 'loading flag must stay set while the first request is running');
});

test('bind local deep link persists pendingInviteCode as device-local state, not an outbox op', async () => {
  const store = createStore(memoryStorage());
  const cfg = loadBindPage(() => store);
  const inst = bindMethods(cfg, {
    data: JSON.parse(JSON.stringify(cfg.data)),
    store,
    setData(patch) {
      Object.assign(this.data, patch);
    }
  });
  await withGlobals({
    wx: {
      getWindowInfo: () => ({ windowWidth: 390, windowHeight: 844, statusBarHeight: 20, safeArea: { top: 20, bottom: 844 } }),
      getMenuButtonBoundingClientRect: () => ({ bottom: 60 }),
      showToast() {}
    },
    getApp: () => ({ globalData: {} })
  }, () => {
    cfg.onLoad.call(inst, { code: '123456' });
  });
  const meta = store.snapshot().meta;
  assert.equal(inst.data.localMode, true);
  assert.equal(inst.data.codeInput, '123456');
  assert.equal(inst.data.sharedCode, '123456');
  assert.equal(meta.pendingInviteCode, '123456');
  assert.equal(store.snapshot().outbox.length, 0, 'pending invite code must stay device-local');
  assert.equal(JSON.stringify(store.snapshot().outbox).includes('123456'), false);
});

test('bind startSync from welcome normalizes the server url, clears stale identity and auto-joins a pending invite', async () => {
  const store = createStore(memoryStorage());
  store.setMeta({ token: 'tk-old', coupleId: 'c-old', partnerId: 'u-old', loggedOut: true });
  const cfg = loadBindPage(() => store);
  const calls = [];
  const reLaunched = [];
  const toasts = [];
  const api = {
    async login(code) {
      calls.push(['login', code]);
      return { token: 'tk-new', user: { id: 'u-a' }, couple: null };
    },
    async join(code, token) {
      calls.push(['join', code, token]);
      return { coupleId: 'c-new', partnerId: 'u-b' };
    },
    async invite() {
      calls.push(['invite']);
      return { inviteCode: '111111' };
    },
    async qrcode() {
      calls.push(['qrcode']);
      return '/tmp/qr.png';
    }
  };
  const inst = bindMethods(cfg, {
    data: JSON.parse(JSON.stringify(cfg.data)),
    store,
    api: () => api,
    setData(patch) {
      Object.assign(this.data, patch);
    }
  });
  await withGlobals({
    wx: {
      getWindowInfo: () => ({ windowWidth: 390, windowHeight: 844, statusBarHeight: 20, safeArea: { top: 20, bottom: 844 } }),
      getMenuButtonBoundingClientRect: () => ({ bottom: 60 }),
      login: (o) => o.success({ code: 'wx-code' }),
      reLaunch: (o) => reLaunched.push(o.url),
      showToast: (o) => toasts.push(o.title)
    },
    getApp: () => ({ globalData: {} })
  }, async () => {
    cfg.onLoad.call(inst, { welcome: '1', code: '654321' });
    assert.equal(inst.data.welcome, true);
    assert.equal(inst.data.codeInput, '654321');
    inst.data.serverInput = ' http://192.168.1.2:3000/ ';
    await inst.startSync();
  });
  const meta = store.snapshot().meta;
  assert.equal(meta.serverUrl, 'http://192.168.1.2:3000', 'server url must be trimmed and stripped of trailing slashes');
  assert.equal(meta.onboarded, true);
  assert.equal(meta.token, 'tk-new');
  assert.equal(meta.coupleId, 'c-new');
  assert.equal(meta.partnerId, 'u-b');
  assert.equal(meta.loggedOut, false);
  assert.equal(meta.pendingInviteCode, '', 'successful join must clear the pending invite code');
  assert.deepEqual(calls.map((c) => c[0]), ['login', 'join'], 'pending invite must be joined right after login');
  assert.equal(calls[1][1], '654321');
  assert.equal(calls[1][2], 'tk-new');
  assert.deepEqual(reLaunched, ['/pages/rope/rope']);
  assert.ok(toasts.some((t) => /配对成功/.test(t)));
  assert.equal(store.snapshot().outbox.length, 0, 'onboarding/login/join local fields must not enqueue sync ops');
});

test('bind restores a pending invite code after server config and auto-joins with the saved token', async () => {
  const store = createStore(memoryStorage());
  store.setMeta({ serverUrl: 'http://pc:3000', token: '', coupleId: '', pendingInviteCode: '123456', me: { id: 'u-a', name: '我' } });
  const cfg = loadBindPage(() => store);
  const calls = [];
  const reLaunched = [];
  let releaseRelaunch = null;
  const relaunchDone = new Promise((resolve) => { releaseRelaunch = resolve; });
  const api = {
    async login(code) {
      calls.push(['login', code]);
      return { token: 'tk-2', user: { id: 'u-a' }, couple: null };
    },
    async join(code, token) {
      calls.push(['join', code, token]);
      return { coupleId: 'c-9', partnerId: 'u-b' };
    },
    async invite() {
      calls.push(['invite']);
      return { inviteCode: '111111' };
    },
    async qrcode() {
      return '/tmp/qr.png';
    }
  };
  const inst = bindMethods(cfg, {
    data: JSON.parse(JSON.stringify(cfg.data)),
    store,
    api: () => api,
    setData(patch) {
      Object.assign(this.data, patch);
    }
  });
  await withGlobals({
    wx: {
      getWindowInfo: () => ({ windowWidth: 390, windowHeight: 844, statusBarHeight: 20, safeArea: { top: 20, bottom: 844 } }),
      getMenuButtonBoundingClientRect: () => ({ bottom: 60 }),
      login: (o) => o.success({ code: 'wx-code' }),
      reLaunch: (o) => {
        reLaunched.push(o.url);
        releaseRelaunch();
      },
      showToast() {}
    },
    getApp: () => ({ globalData: {} })
  }, async () => {
    cfg.onLoad.call(inst, {});
    assert.equal(inst.data.localMode, false);
    assert.equal(inst.data.codeInput, '123456', 'pending invite code must be restored into the input');
    await Promise.race([
      relaunchDone,
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout waiting for auto join')), 1000))
    ]);
  });
  const meta = store.snapshot().meta;
  assert.deepEqual(calls.map((c) => c[0]), ['login', 'join'], 'ensureBind must join the pending code instead of creating an invite');
  assert.equal(calls[1][1], '123456');
  assert.equal(meta.coupleId, 'c-9');
  assert.equal(meta.partnerId, 'u-b');
  assert.equal(meta.pendingInviteCode, '');
  assert.deepEqual(reLaunched, ['/pages/rope/rope']);
});

test('bind server-mode deep link stores the invite code locally and auto-joins with the existing token', async () => {
  const store = createStore(memoryStorage());
  store.setMeta({ serverUrl: 'http://pc:3000', token: 'tk-live', coupleId: '', me: { id: 'u-a', name: '我' } });
  const cfg = loadBindPage(() => store);
  const calls = [];
  const reLaunched = [];
  let releaseRelaunch = null;
  const relaunchDone = new Promise((resolve) => { releaseRelaunch = resolve; });
  const api = {
    async login() { calls.push(['login']); throw new Error('existing token must skip login'); },
    async join(code, token) { calls.push(['join', code, token]); return { coupleId: 'c-7', partnerId: 'u-b' }; },
    async invite() { calls.push(['invite']); return { inviteCode: '111111' }; }
  };
  const inst = bindMethods(cfg, {
    data: JSON.parse(JSON.stringify(cfg.data)),
    store,
    api: () => api,
    setData(patch) { Object.assign(this.data, patch); }
  });
  await withGlobals({
    wx: {
      getWindowInfo: () => ({ windowWidth: 390, windowHeight: 844, statusBarHeight: 20, safeArea: { top: 20, bottom: 844 } }),
      getMenuButtonBoundingClientRect: () => ({ bottom: 60 }),
      reLaunch: (o) => { reLaunched.push(o.url); releaseRelaunch(); },
      showToast() {}
    },
    getApp: () => ({ globalData: {} })
  }, async () => {
    cfg.onLoad.call(inst, { code: '123456' });
    assert.equal(inst.data.localMode, false);
    assert.equal(inst.data.codeInput, '123456');
    assert.equal(store.snapshot().meta.pendingInviteCode, '123456');
    await Promise.race([
      relaunchDone,
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout waiting for deep-link join')), 1000))
    ]);
  });
  assert.deepEqual(calls.map((c) => c[0]), ['join']);
  assert.deepEqual(calls[0], ['join', '123456', 'tk-live']);
  const meta = store.snapshot().meta;
  assert.equal(meta.coupleId, 'c-7');
  assert.equal(meta.partnerId, 'u-b');
  assert.equal(meta.pendingInviteCode, '');
  assert.deepEqual(reLaunched, ['/pages/rope/rope']);
});

test('bind localFirst persists onboarded and enters the rope without queuing an op', async () => {
  const store = createStore(memoryStorage());
  const cfg = loadBindPage(() => store);
  const inst = bindMethods(cfg, {
    data: Object.assign({}, cfg.data, { localMode: true, loading: false, codeInput: '' }),
    store,
    setData(patch) {
      Object.assign(this.data, patch);
    }
  });
  const reLaunched = [];
  await withGlobals({ wx: { reLaunch: (o) => reLaunched.push(o.url), showToast() {} } }, () => {
    cfg.localFirst.call(inst);
  });
  assert.equal(store.snapshot().meta.onboarded, true);
  assert.deepEqual(reLaunched, ['/pages/rope/rope']);
  assert.equal(store.snapshot().outbox.length, 0);
});

test('bind startSync rejects empty or non-http server addresses with friendly toasts', async () => {
  const store = createStore(memoryStorage());
  const cfg = loadBindPage(() => store);
  const toasts = [];
  const inst = {
    data: { loading: false, serverInput: 'pc.local:3000', codeInput: '' },
    store,
    setData() {}
  };
  await withGlobals({ wx: { showToast: (o) => toasts.push(o.title) } }, () => {
    cfg.startSync.call(inst);
    inst.data.serverInput = '   ';
    cfg.startSync.call(inst);
  });
  assert.equal(store.snapshot().meta.serverUrl, '');
  assert.equal(store.snapshot().outbox.length, 0);
  assert.ok(toasts.some((t) => /http/.test(t)));
  assert.ok(toasts.some((t) => /地址/.test(t)));
});

test('bind saveQrcode requires privacy authorization and handles success, denial and failure', async () => {
  const cfg = loadBindPage();
  const inst = bindMethods(cfg, {
    data: { qrcodeSrc: '/tmp/qr.png' },
    setData(patch) {
      Object.assign(this.data, patch);
    }
  });

  const ok = [];
  await withGlobals({
    wx: {
      requirePrivacyAuthorize: (o) => { ok.push('privacy'); o.success(); },
      saveImageToPhotosAlbum: (o) => { ok.push('save:' + o.filePath); o.success(); },
      showToast: (o) => ok.push('toast:' + o.title)
    }
  }, () => {
    cfg.saveQrcode.call(inst);
  });
  assert.deepEqual(ok.slice(0, 2), ['privacy', 'save:/tmp/qr.png'], 'privacy authorization must gate the album save');
  assert.ok(ok.some((c) => /已保存到相册/.test(c)));

  const denied = [];
  const toasts = [];
  const modals = [];
  let confirmSetting = true;
  await withGlobals({
    wx: {
      requirePrivacyAuthorize: (o) => o.success(),
      saveImageToPhotosAlbum: (o) => o.fail({ errMsg: 'saveImageToPhotosAlbum:fail auth deny' }),
      showModal: (o) => {
        modals.push(o);
        o.success({ confirm: confirmSetting });
      },
      openSetting: (o) => {
        denied.push('openSetting');
        o.success();
      },
      showToast: (o) => toasts.push(o.title)
    }
  }, () => {
    cfg.saveQrcode.call(inst);
    assert.equal(modals.length, 1);
    assert.match(modals[0].content, /权限/);
    assert.match(modals[0].confirmText, /去设置/);
    assert.deepEqual(denied, ['openSetting'], 'confirming the permission modal must open settings');
    confirmSetting = false;
    cfg.saveQrcode.call(inst);
  });
  assert.equal(modals.length, 2);
  assert.equal(denied.length, 1, 'cancelling the modal must not open settings');

  const failures = [];
  await withGlobals({
    wx: {
      requirePrivacyAuthorize: (o) => o.fail(),
      saveImageToPhotosAlbum: () => { failures.push('must-not-save'); },
      showToast: (o) => failures.push(o.title)
    }
  }, () => {
    cfg.saveQrcode.call(inst);
  });
  assert.equal(failures.includes('must-not-save'), false, 'denied privacy authorize must not call saveImageToPhotosAlbum');
  assert.ok(failures.some((t) => /隐私/.test(t)));

  const saveErrors = [];
  await withGlobals({
    wx: {
      saveImageToPhotosAlbum: (o) => o.fail({ errMsg: 'saveImageToPhotosAlbum:fail system error' }),
      showToast: (o) => saveErrors.push(o.title)
    }
  }, () => {
    cfg.saveQrcode.call(inst);
  });
  assert.ok(saveErrors.some((t) => /保存失败/.test(t)), 'generic save failure must be visible');
  assert.equal(saveErrors.some((t) => /errMsg|saveImageToPhotosAlbum|fail/i.test(t)), false, 'failure toast must not leak technical codes');
});

test('bind invite panel exposes share and qr save entries; share path carries the invite code', () => {
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/bind/bind.wxml'), 'utf8');
  assert.match(wxml, /open-type="share"/, 'invite panel must offer a native share button');
  assert.match(wxml, /bindtap="saveQrcode"/, 'qr panel must offer an album save entry');
  const cfg = loadBindPage();
  assert.equal(typeof cfg.saveQrcode, 'function');
  const out = cfg.onShareAppMessage.call({ data: { inviteCode: '654321' } });
  assert.match(out.path, /^\/pages\/bind\/bind\?code=654321$/);
  assert.ok(out.title.length > 0);
});

test('bind local mode with an invite deep link shows the input and server config entry', async () => {
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/bind/bind.wxml'), 'utf8');
  assert.match(wxml, /wx:if="\{\{sharedCode\}\}"/, 'deep link block must render in local mode');
  assert.match(wxml, /bindtap="toConfig"/, 'local deep link must offer a server config entry');
  const meta = { bgId: 'bg-01', serverUrl: '', token: '', coupleId: '', loggedOut: false, reduceMotion: false };
  const cfg = loadBindPage(() => ({ snapshot: () => ({ meta }), subscribe: () => () => {} }));
  const inst = {
    data: JSON.parse(JSON.stringify(cfg.data)),
    setData(patch) {
      Object.assign(this.data, patch);
    }
  };
  await withGlobals({
    wx: {
      getWindowInfo: () => ({ windowWidth: 390, windowHeight: 844, statusBarHeight: 20, safeArea: { top: 20, bottom: 844 } }),
      getMenuButtonBoundingClientRect: () => ({ bottom: 60 }),
      showToast() {}
    },
    getApp: () => ({ globalData: {} })
  }, () => {
    cfg.onLoad.call(inst, { code: '123456' });
  });
  assert.equal(inst.data.localMode, true);
  assert.equal(inst.data.codeInput, '123456');
  assert.equal(inst.data.sharedCode, '123456');
  const nav = [];
  await withGlobals({ wx: { navigateTo: (o) => nav.push(o.url) } }, () => {
    cfg.toConfig.call(inst);
  });
  assert.deepEqual(nav, ['/pages/us/us'], 'config entry must open the server settings page');
});
