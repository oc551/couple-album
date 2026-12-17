const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

function loadUsPage() {
  const prevPage = global.Page;
  let captured = null;
  global.Page = (cfg) => { captured = cfg; };
  try {
    delete require.cache[require.resolve(path.join(ROOT, 'pages/us/us.js'))];
    require(path.join(ROOT, 'pages/us/us.js'));
  } finally {
    global.Page = prevPage;
  }
  assert.ok(captured, 'us page must register');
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

test('us onAvatar persists the chosen avatar with the sync fs API and reports failures', async () => {
  const cfg = loadUsPage();
  const fsu = require('../utils/fs.js');
  const origPersist = fsu.persistPhoto;
  const metaCalls = [];
  const toasts = [];
  const inst = {
    data: { meAvatar: '' },
    store: {
      snapshot: () => ({ meta: { me: { id: 'u-me', name: '我' } } }),
      setMeta: (patch) => metaCalls.push(patch)
    },
    refreshCount: 0,
    refresh() { this.refreshCount += 1; },
    setData(patch) { Object.assign(this.data, patch); }
  };
  await withGlobals({ wx: { showToast: (o) => toasts.push(o.title) } }, async () => {
    try {
      fsu.persistPhoto = (url) => '/usr/ca-photos/avatar-' + url.split('/').pop();
      cfg.onAvatar.call(inst, { detail: { avatarUrl: '/tmp/avatar.png' } });
      await new Promise((r) => setImmediate(r));
      assert.equal(metaCalls.length, 1, 'avatar meta must be written once');
      assert.equal(metaCalls[0].me.avatar, '/usr/ca-photos/avatar-avatar.png');
      assert.equal(inst.refreshCount, 1);

      fsu.persistPhoto = () => { throw new Error('disk full'); };
      assert.doesNotThrow(() => cfg.onAvatar.call(inst, { detail: { avatarUrl: '/tmp/b.png' } }));
      await new Promise((r) => setImmediate(r));
      assert.ok(toasts.some((t) => /头像保存失败/.test(t)), 'persist failure must be visible');
      assert.equal(metaCalls.length, 1, 'failed persist must not write meta');
    } finally {
      fsu.persistPhoto = origPersist;
    }
  });
});

test('us retryBackfill ignores repeated taps while a run is in flight', async () => {
  const cfg = loadUsPage();
  const toasts = [];
  const inst = {
    data: { backfillPending: 0 },
    store: { snapshot: () => ({ meta: { serverUrl: 'http://pc:3000' } }) },
    setData(patch) { Object.assign(this.data, patch); }
  };
  let runs = 0;
  let release;
  const pending = new Promise((r) => { release = r; });
  inst.bf = () => ({
    run: () => { runs += 1; return pending; },
    pending: () => 2
  });
  await withGlobals({ wx: { showToast: (o) => toasts.push(o.title) } }, async () => {
    cfg.retryBackfill.call(inst);
    cfg.retryBackfill.call(inst);
    assert.equal(runs, 1, 'second tap must not start a parallel backfill');
    assert.ok(toasts.some((t) => /正在补传/.test(t)));
    release({ uploaded: 2, skipped: 0, failed: 0 });
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.equal(inst.data.backfillPending, 2);
    assert.ok(toasts.some((t) => /补传完成/.test(t)));
    cfg.retryBackfill.call(inst);
    assert.equal(runs, 2, 'a new run is allowed after the previous one settles');
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
  });
});

test('us saveServer trims trailing slashes and applies the server switch in one store patch', async () => {
  const cfg = loadUsPage();
  const calls = [];
  const relaunch = [];
  let retried = 0;
  const meta = { serverUrl: '', token: 'tk-old', coupleId: 'c-old', loggedOut: false };
  const store = {
    snapshot: () => ({ meta: Object.assign({}, meta) }),
    setMeta: (patch) => { calls.push(patch); Object.assign(meta, patch); }
  };
  const inst = {
    data: { serverInput: ' http://192.168.1.2:3000/ ' },
    store,
    setData() {}
  };
  await withGlobals({
    wx: { reLaunch(o) { relaunch.push(o.url); }, showToast() {} },
    getApp: () => ({ globalData: { sync: { retryNow() { retried += 1; } } } })
  }, () => {
    cfg.saveServer.call(inst);
    assert.equal(calls.length, 1, 'serverUrl and token/coupleId reset must be one atomic patch');
    assert.equal(calls[0].serverUrl, 'http://192.168.1.2:3000');
    assert.equal(calls[0].token, '');
    assert.equal(calls[0].coupleId, '');
    assert.deepStrictEqual(relaunch, ['/pages/bind/bind']);
    assert.equal(retried, 0);
  });

  const sameCalls = [];
  const sameRelaunch = [];
  let sameRetried = 0;
  const sameMeta = { serverUrl: 'http://pc:3000', token: 'tk', coupleId: 'c1', loggedOut: false };
  const sameInst = {
    data: { serverInput: 'http://pc:3000/' },
    store: {
      snapshot: () => ({ meta: Object.assign({}, sameMeta) }),
      setMeta: (patch) => { sameCalls.push(patch); Object.assign(sameMeta, patch); }
    },
    setData() {}
  };
  await withGlobals({
    wx: { reLaunch(o) { sameRelaunch.push(o.url); }, showToast() {} },
    getApp: () => ({ globalData: { sync: { retryNow() { sameRetried += 1; } } } })
  }, () => {
    cfg.saveServer.call(sameInst);
    assert.equal(sameCalls.length, 1);
    assert.equal('token' in sameCalls[0], false, 'unchanged server must keep the existing session');
    assert.equal('coupleId' in sameCalls[0], false);
    assert.equal(sameRelaunch.length, 0);
    assert.equal(sameRetried, 1);
  });
});

test('us onTogetherSince persists a valid date, updates days immediately and rejects invalid dates', async () => {
  const { createStore, memoryStorage } = require('../utils/store.js');
  const format = require('../utils/format.js');
  const cfg = loadUsPage();
  const store = createStore(memoryStorage());
  store.setMeta({ token: 'local-secret', serverUrl: 'http://pc' });
  const toasts = [];
  const inst = bindMethods(cfg, {
    _memo: { anniversaries: {}, wishes: {}, checkinDays: {} },
    data: Object.assign({}, cfg.data),
    store,
    setData(patch) { Object.assign(this.data, patch); }
  });
  await withGlobals({ wx: { showToast: (o) => toasts.push(o.title) } }, () => {
    cfg.onTogetherSince.call(inst, { detail: { value: '2025-05-20' } });
  });
  assert.equal(store.snapshot().meta.togetherSince, '2025-05-20');
  const expectedDays = format.togetherDays({ togetherSince: '2025-05-20' });
  assert.equal(inst.data.days, expectedDays, 'days must update immediately after saving the date');
  assert.equal(inst.data.togetherSince, '2025-05-20');
  const ops = store.takeOutbox(10);
  assert.equal(ops.length, 1);
  assert.deepEqual(ops[0].payload, { togetherSince: '2025-05-20' });
  assert.equal(JSON.stringify(ops[0].payload).includes('local-secret'), false);

  await withGlobals({ wx: { showToast: (o) => toasts.push(o.title) } }, () => {
    cfg.onTogetherSince.call(inst, { detail: { value: '2026-02-30' } });
  });
  assert.equal(store.snapshot().meta.togetherSince, '2025-05-20', 'invalid calendar date must be rejected');
  assert.equal(inst.data.days, expectedDays, 'days must stay unchanged on invalid input');
  assert.ok(toasts.some((t) => /日期不正确/.test(t)));
  assert.equal(store.takeOutbox(10).length, 1, 'invalid date must not enqueue another meta op');
});

test('us onName updates local me and shared profiles[me.id] without leaking local identity fields', async () => {
  const { createStore, memoryStorage } = require('../utils/store.js');
  const cfg = loadUsPage();
  const store = createStore(memoryStorage());
  store.setMeta({ token: 'tk', serverUrl: 'http://pc', me: { id: 'u-a', name: '我', avatar: '/usr/ca-photos/a.png' }, profiles: { 'u-b': { name: '阿明' } } });
  store.ackOutbox(store.takeOutbox(100).map((o) => o.opId));
  const inst = bindMethods(cfg, {
    _memo: { anniversaries: {}, wishes: {}, checkinDays: {} },
    data: Object.assign({}, cfg.data),
    store,
    setData(patch) { Object.assign(this.data, patch); }
  });
  await withGlobals({ wx: { showToast() {} } }, () => {
    cfg.onName.call(inst, { detail: { value: ' 小美 ' } });
  });
  const meta = store.snapshot().meta;
  assert.equal(meta.me.name, '小美');
  assert.equal(meta.me.avatar, '/usr/ca-photos/a.png', 'local avatar must be preserved');
  assert.deepEqual(meta.profiles, { 'u-b': { name: '阿明' }, 'u-a': { name: '小美' } });
  assert.equal(inst.data.meName, '小美');
  const ops = store.takeOutbox(10);
  assert.equal(ops.length, 1);
  assert.deepEqual(ops[0].payload, { profiles: { 'u-b': { name: '阿明' }, 'u-a': { name: '小美' } } });
  const dump = JSON.stringify(ops[0].payload);
  assert.equal(/ca-photos|"me"|avatar|token|serverUrl/.test(dump), false, 'shared profile op must exclude local me/avatar/device fields');
});

test('us onName skips unchanged names and only writes meta/outbox when the display name actually changes', async () => {
  const { createStore, memoryStorage } = require('../utils/store.js');
  const cfg = loadUsPage();
  const store = createStore(memoryStorage());
  store.setMeta({
    token: 'tk',
    serverUrl: 'http://pc',
    me: { id: 'u-a', name: '小美' },
    profiles: { 'u-a': { name: '小美' }, 'u-b': { name: '阿明' } }
  });
  store.ackOutbox(store.takeOutbox(100).map((o) => o.opId));
  const seqBefore = store.snapshot().seq;
  const inst = bindMethods(cfg, {
    _memo: { anniversaries: {}, wishes: {}, checkinDays: {} },
    data: Object.assign({}, cfg.data),
    store,
    setData(patch) { Object.assign(this.data, patch); }
  });
  await withGlobals({ wx: { showToast() {} } }, () => {
    cfg.onName.call(inst, { detail: { value: '  小美  ' } });
  });
  assert.equal(store.snapshot().seq, seqBefore, 'unchanged name must not enqueue a meta op');
  assert.equal(store.takeOutbox(100).length, 0);
  assert.deepEqual(store.snapshot().meta.profiles, { 'u-a': { name: '小美' }, 'u-b': { name: '阿明' } });

  const store2 = createStore(memoryStorage());
  store2.setMeta({ me: { id: 'u-a', name: '我' } });
  const inst2 = bindMethods(cfg, {
    _memo: { anniversaries: {}, wishes: {}, checkinDays: {} },
    data: Object.assign({}, cfg.data),
    store: store2,
    setData(patch) { Object.assign(this.data, patch); }
  });
  await withGlobals({ wx: { showToast() {} } }, () => {
    cfg.onName.call(inst2, { detail: { value: ' 我 ' } });
  });
  assert.equal(store2.snapshot().seq, 0, 'legacy me.name dirty check must work without a profile entry');
  assert.equal(store2.takeOutbox(100).length, 0);
  await withGlobals({ wx: { showToast() {} } }, () => {
    cfg.onName.call(inst2, { detail: { value: '小美' } });
  });
  const ops = store2.takeOutbox(10);
  assert.equal(ops.length, 1, 'a real name change still writes the shared profile op');
  assert.deepEqual(ops[0].payload, { profiles: { 'u-a': { name: '小美' } } });
});

test('us refresh merges shared profiles for both sides and falls back to neutral TA', async () => {
  const { createStore, memoryStorage } = require('../utils/store.js');
  const cfg = loadUsPage();
  const store = createStore(memoryStorage());
  store.setMeta({
    serverUrl: 'http://pc',
    token: 'tk',
    coupleId: 'c1',
    partnerId: 'u-b',
    togetherSince: '2022-02-22',
    me: { id: 'u-a', name: '本地我', avatar: '/usr/ca-photos/me.png' },
    partner: { id: 'u-her', name: '她', avatar: '' },
    profiles: { 'u-a': { name: '小美' }, 'u-b': { name: '阿明' } }
  });
  const inst = bindMethods(cfg, {
    _memo: { anniversaries: {}, wishes: {}, checkinDays: {} },
    data: Object.assign({}, cfg.data),
    store,
    setData(patch) { Object.assign(this.data, patch); }
  });
  cfg.refresh.call(inst);
  assert.equal(inst.data.meName, '小美', 'own display name merges shared profiles');
  assert.equal(inst.data.partnerName, '阿明', 'partner name comes from profiles[partnerId]');
  assert.equal(inst.data.meAvatar, '/usr/ca-photos/me.png');
  assert.equal(inst.data.togetherSince, '2022-02-22');

  store.applyRemote([{ seq: 1, entity: 'meta', id: 'meta', op: 'upsert', payload: { profiles: { 'u-b': { name: '阿强' } } } }]);
  cfg.refresh.call(inst);
  assert.equal(inst.data.partnerName, '阿强', 'remote profile update reaches the page on refresh');

  const store2 = createStore(memoryStorage());
  const inst2 = bindMethods(cfg, {
    _memo: { anniversaries: {}, wishes: {}, checkinDays: {} },
    data: Object.assign({}, cfg.data),
    store: store2,
    setData(patch) { Object.assign(this.data, patch); }
  });
  cfg.refresh.call(inst2);
  assert.equal(inst2.data.partnerName, 'TA', 'unknown partner must not show the legacy fixed 她');
  assert.equal(inst2.data.partnerAvatar, '');
  assert.equal(inst2.data.meName, '我');

  store2.setMeta({ partner: { id: 'u-her', name: '小明', avatar: '/usr/ca-photos/p.png' } });
  cfg.refresh.call(inst2);
  assert.equal(inst2.data.partnerName, '小明', 'non-placeholder local partner name remains a fallback');
  assert.equal(inst2.data.partnerAvatar, '/usr/ca-photos/p.png');
});

test('us recoverPartner restores partnerId from the invite couple and reports friendly failures', async () => {
  const { createStore, memoryStorage } = require('../utils/store.js');
  const cfg = loadUsPage();
  const store = createStore(memoryStorage());
  store.setMeta({ serverUrl: 'http://pc', token: 'tk', coupleId: 'c1', me: { id: 'u-a', name: '我' }, partnerId: '' });
  const requests = [];
  let respond = 'ok';
  const mockWx = {
    requirePrivacyAuthorize: () => {},
    showToast() {},
    request: (o) => {
      requests.push(o);
      if (respond === 'ok') o.success({ statusCode: 200, data: { couple: { id: 'c1', member_a: 'u-a', member_b: 'u-b' } } });
      else o.fail({ errMsg: 'request:fail timeout' });
    }
  };
  const inst = bindMethods(cfg, {
    _memo: { anniversaries: {}, wishes: {}, checkinDays: {} },
    data: Object.assign({}, cfg.data),
    store,
    setData(patch) { Object.assign(this.data, patch); }
  });
  await withGlobals({ wx: mockWx, getApp: () => ({ globalData: { sync: { state: () => 'online' } } }) }, async () => {
    cfg.recoverPartner.call(inst);
    await new Promise((r) => setImmediate(r));
    assert.equal(requests.length, 1);
    assert.match(requests[0].url, /\/api\/v1\/couple\/invite$/);
    assert.equal(requests[0].header.authorization, 'Bearer tk');
    assert.equal(store.snapshot().meta.partnerId, 'u-b');
  });
  assert.equal(store.snapshot().outbox.length, 0, 'partnerId stays device-local');

  const store2 = createStore(memoryStorage());
  store2.setMeta({ serverUrl: 'http://pc', token: 'tk', coupleId: 'c1', me: { id: 'u-a', name: '我' }, partnerId: '' });
  const toasts2 = [];
  respond = 'fail';
  const inst2 = bindMethods(cfg, {
    _memo: { anniversaries: {}, wishes: {}, checkinDays: {} },
    data: Object.assign({}, cfg.data),
    store: store2,
    setData(patch) { Object.assign(this.data, patch); }
  });
  await withGlobals(
    { wx: Object.assign({}, mockWx, { showToast: (o) => toasts2.push(o.title) }), getApp: () => ({ globalData: { sync: { state: () => 'online' } } }) },
    async () => {
      cfg.recoverPartner.call(inst2);
      await new Promise((r) => setImmediate(r));
    }
  );
  assert.equal(store2.snapshot().meta.partnerId, '');
  assert.ok(toasts2.some((t) => /超时|失败|网络/.test(t)));
  assert.equal(toasts2.some((t) => /http-|request:fail/i.test(t)), false, 'failure toast must not leak technical codes');
});

test('us recoverPartner waits for an online sync state instead of requesting and toasting offline', async () => {
  const { createStore, memoryStorage } = require('../utils/store.js');
  const cfg = loadUsPage();
  const store = createStore(memoryStorage());
  store.setMeta({ serverUrl: 'http://pc', token: 'tk', coupleId: 'c1', me: { id: 'u-a', name: '我' }, partnerId: '' });
  let requests = 0;
  let syncState = 'offline';
  const toasts = [];
  const inst = bindMethods(cfg, {
    _memo: { anniversaries: {}, wishes: {}, checkinDays: {} },
    data: Object.assign({}, cfg.data),
    store,
    setData(patch) { Object.assign(this.data, patch); }
  });
  const mockWx = {
    showToast: (o) => toasts.push(o.title),
    request: (o) => {
      requests += 1;
      o.success({ statusCode: 200, data: { couple: { id: 'c1', member_a: 'u-a', member_b: 'u-b' } } });
    }
  };
  await withGlobals({ wx: mockWx, getApp: () => ({ globalData: { sync: { state: () => syncState } } }) }, async () => {
    cfg.recoverPartner.call(inst);
    await new Promise((r) => setImmediate(r));
    assert.equal(requests, 0, 'offline onShow must not hit the network');
    assert.deepEqual(toasts, [], 'offline recovery must stay silent');
    assert.equal(store.snapshot().meta.partnerId, '');
    syncState = 'online';
    cfg.recoverPartner.call(inst);
    await new Promise((r) => setImmediate(r));
    assert.equal(requests, 1, 'online recovery still fetches the invite couple');
    assert.equal(store.snapshot().meta.partnerId, 'u-b');
    assert.equal(store.snapshot().outbox.length, 0, 'partnerId stays device-local');
  });
});

test('us onShow triggers partner recovery for a bound account missing partnerId', async () => {
  const cfg = loadUsPage();
  let recovered = 0;
  const inst = {
    refresh() {},
    bf: () => ({ pending: () => 0 }),
    recoverPartner() { recovered += 1; },
    setData() {},
    store: { snapshot: () => ({ meta: {} }) }
  };
  await withGlobals({ wx: {}, getApp: () => ({ globalData: {} }) }, () => {
    cfg.onShow.call(inst);
  });
  assert.equal(recovered, 1);
});

test('us saveServer preserves a pending invite code so bind can resume the join', async () => {
  const { createStore, memoryStorage } = require('../utils/store.js');
  const cfg = loadUsPage();
  const store = createStore(memoryStorage());
  store.setMeta({ token: 'tk-old', coupleId: 'c-old', partnerId: 'u-old', pendingInviteCode: '123456' });
  const inst = {
    data: { serverInput: ' http://192.168.1.2:3000/ ' },
    store,
    setData() {}
  };
  const relaunched = [];
  await withGlobals({
    wx: { reLaunch: (o) => relaunched.push(o.url), showToast() {} },
    getApp: () => ({ globalData: { sync: { retryNow() { throw new Error('must not retry while re-launching to bind'); } } } })
  }, () => {
    cfg.saveServer.call(inst);
  });
  const meta = store.snapshot().meta;
  assert.equal(meta.serverUrl, 'http://192.168.1.2:3000');
  assert.equal(meta.token, '');
  assert.equal(meta.coupleId, '');
  assert.equal(meta.partnerId, '');
  assert.equal(meta.pendingInviteCode, '123456', 'pending invite must survive the server switch');
  assert.equal(meta.onboarded, true);
  assert.deepEqual(relaunched, ['/pages/bind/bind']);
  assert.equal(store.snapshot().outbox.length, 0, 'server config and pending code stay device-local');
});

test('us saveServer clears old-server profiles locally while keeping local photos', async () => {
  const { createStore, memoryStorage } = require('../utils/store.js');
  const cfg = loadUsPage();
  const store = createStore(memoryStorage());
  store.setMeta({
    serverUrl: 'http://old:3000',
    token: 'tk-old',
    coupleId: 'c-old',
    partnerId: 'u-old',
    profiles: { 'u-old': { name: '旧名' }, 'u-old2': { name: '旧二' } }
  });
  const album = store.createAlbum({ title: '旧相册' });
  store.addPhotos(album.id, [{ path: '/local/a.jpg', thumb: '/local/a.jpg', media: 'image' }]);
  store.ackOutbox(store.takeOutbox(100).map((o) => o.opId));
  const inst = {
    data: { serverInput: ' http://192.168.1.2:3000/ ' },
    store,
    setData() {}
  };
  const relaunched = [];
  await withGlobals({
    wx: { reLaunch: (o) => relaunched.push(o.url), showToast() {} },
    getApp: () => ({ globalData: { sync: { retryNow() { throw new Error('must not retry while re-launching to bind'); } } } })
  }, () => {
    cfg.saveServer.call(inst);
  });
  const meta = store.snapshot().meta;
  assert.equal(meta.serverUrl, 'http://192.168.1.2:3000');
  assert.deepEqual(meta.profiles, {}, 'old-server profile ids must not eat the 8-key cap on the new server');
  assert.equal(store.livePhotos().length, 1, 'server switch must keep local photos');
  assert.equal(store.snapshot().outbox.length, 0, 'clearing local profiles must not queue a shared op');
  assert.deepEqual(relaunched, ['/pages/bind/bind']);
});

test('us backfill only targets own ca-photos originals, never remote cache copies', async () => {
  const cfg = loadUsPage();
  const store = {
    snapshot: () => ({ meta: { serverUrl: 'http://pc:3000', token: 'tk', lowDisk: false } }),
    livePhotos: () => [
      { id: 'own', media: 'image', path: '/usr/ca-photos/a.jpg', origStatus: 'pending' },
      { id: 'remote', media: 'image', path: '/usr/ca-cache/comp-r.jpg', origStatus: 'pending' },
      { id: 'seed', media: 'image', path: '/theme/starry/backgrounds/opt/bg-01.jpg', origStatus: 'pending' },
      { id: 'done', media: 'image', path: '/usr/ca-photos/done.jpg', origStatus: 'done' }
    ]
  };
  const inst = { store };
  await withGlobals({
    wx: {
      env: { USER_DATA_PATH: '/usr' },
      getFileSystemManager: () => ({}),
      request() {}
    }
  }, async () => {
    const bf = cfg.bf.call(inst);
    assert.equal(bf.pending(), 1, 'only own ca-photos pending originals are eligible for backfill');
  });
});

test('us backfill pending stays countable when lowDisk pauses uploads so the pause reason is visible', async () => {
  const cfg = loadUsPage();
  const store = {
    snapshot: () => ({ meta: { serverUrl: 'http://pc:3000', token: 'tk', lowDisk: true } }),
    livePhotos: () => [{ id: 'own', media: 'image', path: '/usr/ca-photos/a.jpg', origStatus: 'pending' }]
  };
  await withGlobals({
    wx: {
      env: { USER_DATA_PATH: '/usr' },
      getFileSystemManager: () => ({}),
      request() {}
    }
  }, () => {
    const bf = cfg.bf.call({ store });
    assert.equal(bf.pending(), 1, 'lowDisk must not hide pending originals behind a 0 count');
  });
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/us/us.wxml'), 'utf8');
  assert.match(wxml, /空间不足已暂停/, 'backfill row must name the lowDisk pause reason');
});

test('us deletes anniversaries and wishes only after the confirm modal is accepted', async () => {
  const { createStore, memoryStorage } = require('../utils/store.js');
  const cfg = loadUsPage();
  const store = createStore(memoryStorage());
  const anni = store.addAnniversary({ title: '第一次见面', date: '2022-02-22' });
  const wish = store.addWish({ title: '一起看海' });
  store.ackOutbox(store.takeOutbox(100).map((o) => o.opId));
  const modals = [];
  let refreshCount = 0;
  let confirm = false;
  const inst = bindMethods(cfg, {
    _memo: { anniversaries: {}, wishes: {}, checkinDays: {} },
    data: Object.assign({}, cfg.data),
    store,
    setData(patch) { Object.assign(this.data, patch); },
    refresh() { refreshCount += 1; }
  });
  const mockWx = {
    showModal: (o) => {
      modals.push(o);
      if (o.success) o.success({ confirm: confirm, cancel: !confirm });
    }
  };

  await withGlobals({ wx: mockWx }, () => {
    cfg.delAnni.call(inst, { currentTarget: { dataset: { id: anni.id } } });
  });
  assert.equal(store.anniversaries().length, 1, 'cancelling must keep the anniversary');
  assert.equal(refreshCount, 0, 'cancelling must not refresh as if deleted');
  assert.match(modals[0].content, /第一次见面/);
  assert.equal(store.takeOutbox(10).length, 0, 'cancelling must not enqueue a delete op');

  confirm = true;
  await withGlobals({ wx: mockWx }, () => {
    cfg.delAnni.call(inst, { currentTarget: { dataset: { id: anni.id } } });
  });
  assert.equal(store.anniversaries().length, 0, 'confirming must delete the anniversary');
  assert.equal(refreshCount, 1);
  let ops = store.takeOutbox(10);
  assert.equal(ops.length, 1);
  assert.equal(ops[0].entity, 'anniversary');
  assert.equal(ops[0].op, 'delete');
  store.ackOutbox(ops.map((o) => o.opId));

  confirm = false;
  await withGlobals({ wx: mockWx }, () => {
    cfg.delWish.call(inst, { currentTarget: { dataset: { id: wish.id } } });
  });
  assert.equal(store.wishes().length, 1, 'cancelling must keep the wish');
  assert.equal(refreshCount, 1);
  assert.match(modals[modals.length - 1].content, /一起看海/);
  assert.equal(store.takeOutbox(10).length, 0);

  confirm = true;
  await withGlobals({ wx: mockWx }, () => {
    cfg.delWish.call(inst, { currentTarget: { dataset: { id: wish.id } } });
  });
  assert.equal(store.wishes().length, 0, 'confirming must remove the wish');
  assert.equal(refreshCount, 2);
  ops = store.takeOutbox(10);
  assert.equal(ops.length, 1);
  assert.equal(ops[0].entity, 'wish');
  assert.equal(ops[0].op, 'delete');
});

test('us remindAnni shows coming-soon copy without template and clear auth feedback when configured', async () => {
  const cfg = loadUsPage();
  const config = require('../utils/config.js');
  const prevTemplate = config.anniTemplateId;
  const toasts = [];
  let subscribeCalls = 0;
  let subscriber = null;
  const mockWx = {
    showToast: (o) => toasts.push(o),
    requestSubscribeMessage: (o) => {
      subscribeCalls += 1;
      subscriber = o;
    }
  };
  try {
    config.anniTemplateId = '';
    await withGlobals({ wx: mockWx }, () => {
      cfg.remindAnni.call({});
      assert.equal(subscribeCalls, 0, 'unconfigured reminder must not call the subscribe API');
      assert.ok(toasts.some((t) => /纪念日提醒即将上线/.test(t.title)));
      assert.equal(
        toasts.some((t) => /模板|config|template/i.test(t.title)),
        false,
        'coming-soon copy must not expose configuration terms'
      );
    });

    config.anniTemplateId = 'tmpl-anni';
    toasts.length = 0;
    await withGlobals({ wx: mockWx }, () => {
      cfg.remindAnni.call({});
      assert.equal(subscribeCalls, 1);
      subscriber.success({ 'tmpl-anni': 'accept' });
      subscriber.success({ 'tmpl-anni': 'reject' });
      subscriber.fail({ errMsg: 'requestSubscribeMessage:fail system error' });
    });
    assert.ok(toasts.some((t) => /已开启纪念日提醒/.test(t.title)));
    assert.ok(toasts.some((t) => /拒绝/.test(t.title)), 'reject must give explicit feedback');
    assert.ok(toasts.some((t) => /失败/.test(t.title)), 'failure must be visible');
    assert.equal(
      toasts.some((t) => /requestSubscribeMessage|system error/.test(t.title)),
      false,
      'failure copy must not leak raw error codes'
    );
  } finally {
    config.anniTemplateId = prevTemplate;
  }
});

test('us onCache explains regenerable cache cleanup and confirms when nothing is evicted', async () => {
  const { createStore, memoryStorage } = require('../utils/store.js');
  const cacheMod = require('../utils/cache.js');
  const prevGetCache = cacheMod.getCache;
  let evicted = ['/cache/thumb-a.jpg'];
  cacheMod.getCache = () => ({ trim: () => evicted });
  let cfg;
  try {
    cfg = loadUsPage();
  } finally {
    cacheMod.getCache = prevGetCache;
  }
  const store = createStore(memoryStorage());
  const toasts = [];
  const inst = bindMethods(cfg, {
    data: Object.assign({}, cfg.data),
    store,
    setData(patch) { Object.assign(this.data, patch); }
  });
  await withGlobals({ wx: { showToast: (o) => toasts.push(o.title) } }, () => {
    cfg.onCache.call(inst, { detail: { value: 300 } });
  });
  assert.equal(store.snapshot().meta.cacheLimitMB, 300);
  assert.equal(inst.data.cacheLimitMB, 300);
  assert.ok(
    toasts.some((t) => /已清理 1 个.*缓存副本/.test(t) && /原图/.test(t)),
    'eviction toast must say originals are preserved'
  );

  evicted = [];
  toasts.length = 0;
  await withGlobals({ wx: { showToast: (o) => toasts.push(o.title) } }, () => {
    cfg.onCache.call(inst, { detail: { value: 200 } });
  });
  assert.equal(store.snapshot().meta.cacheLimitMB, 200);
  assert.equal(toasts.length, 1, 'saving without eviction must still confirm visibly');
  assert.match(toasts[0], /暂无可清理|未删除/);
  assert.match(toasts[0], /原图|本地照片/);

  const wxml = fs.readFileSync(path.join(ROOT, 'pages/us/us.wxml'), 'utf8');
  assert.match(wxml, /只清理可再生的远端缓存副本/);
  assert.match(wxml, /自传原图与本地照片始终保留/);
});

test('us retryBackfill reports nothing to backfill instead of running an empty 0/0/0 pass', async () => {
  const cfg = loadUsPage();
  const toasts = [];
  let runs = 0;
  const inst = {
    data: { backfillPending: 0 },
    store: { snapshot: () => ({ meta: { serverUrl: 'http://pc:3000', lowDisk: false } }) },
    setData(patch) { Object.assign(this.data, patch); },
    bf: () => ({
      pending: () => 0,
      run: () => {
        runs += 1;
        return Promise.resolve({ uploaded: 0, skipped: 0, failed: 0 });
      }
    })
  };
  await withGlobals({ wx: { showToast: (o) => toasts.push(o.title) } }, () => {
    cfg.retryBackfill.call(inst);
  });
  assert.equal(runs, 0, 'empty backfill must not run');
  assert.ok(toasts.some((t) => /没有需要补传的原图/.test(t)));
  assert.equal(toasts.some((t) => /补传完成：成功0|0\/0\/0/.test(t)), false);
});

test('us retryBackfill explains lowDisk pause and non-WiFi skip instead of silent or misleading results', async () => {
  const cfg = loadUsPage();
  const toasts = [];
  let runs = 0;
  const lowInst = {
    data: { backfillPending: 3 },
    store: { snapshot: () => ({ meta: { serverUrl: 'http://pc:3000', lowDisk: true } }) },
    setData(patch) { Object.assign(this.data, patch); },
    bf: () => ({
      pending: () => 3,
      run: () => {
        runs += 1;
        return Promise.resolve({ uploaded: 0, skipped: 0, failed: 0 });
      }
    })
  };
  await withGlobals({ wx: { showToast: (o) => toasts.push(o.title) } }, () => {
    cfg.retryBackfill.call(lowInst);
  });
  assert.equal(runs, 0, 'lowDisk must pause backfill before running');
  assert.ok(toasts.some((t) => /空间不足/.test(t) && /暂停/.test(t) && /清理空间后会自动恢复/.test(t)));

  toasts.length = 0;
  const wifiInst = {
    data: { backfillPending: 2 },
    store: { snapshot: () => ({ meta: { serverUrl: 'http://pc:3000', lowDisk: false } }) },
    setData(patch) { Object.assign(this.data, patch); },
    bf: () => ({
      pending: () => 2,
      run: () => {
        runs += 1;
        return Promise.resolve({ uploaded: 0, skipped: 2, failed: 0 });
      }
    })
  };
  await withGlobals({ wx: { showToast: (o) => toasts.push(o.title) } }, async () => {
    cfg.retryBackfill.call(wifiInst);
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
  });
  assert.equal(runs, 1);
  assert.ok(toasts.some((t) => /不是 WiFi/.test(t) && /连上 WiFi/.test(t)));
});

test('us help, privacy, about and feedback sheets explain sync, privacy and version without dev terms', async () => {
  const cfg = loadUsPage();
  const modals = [];
  const toasts = [];
  let copied = '';
  let clipboardFails = false;
  const mockWx = {
    showModal: (o) => {
      modals.push(o);
      if (o.success) o.success({ confirm: true });
    },
    showToast: (o) => toasts.push(o.title),
    setClipboardData: (o) => {
      if (clipboardFails) {
        if (o.fail) o.fail({ errMsg: 'fail' });
      } else {
        copied = o.data;
        if (o.success) o.success();
      }
    },
    getAccountInfoSync: () => ({ miniProgram: { envVersion: 'trial', version: '1.2.3' } })
  };
  await withGlobals({ wx: mockWx }, () => {
    cfg.showHelp.call({});
    cfg.showPrivacy.call({});
    cfg.showAbout.call({});
    cfg.showFeedback.call({});
  });
  assert.equal(modals.length, 4);

  const help = modals[0];
  assert.equal(help.title, '帮助与说明');
  assert.match(help.content, /本机/);
  assert.match(help.content, /电脑/);
  assert.match(help.content, /同步/);
  assert.equal(/server|API|config|templateId/i.test(help.content), false, 'help must stay user-facing');

  const privacy = modals[1];
  assert.equal(privacy.title, '隐私说明');
  assert.match(privacy.content, /不会提供给第三方/);
  assert.match(privacy.content, /征得你的同意/);
  assert.match(privacy.content, /电脑上/);

  const about = modals[2];
  assert.equal(about.title, '关于情侣相册');
  assert.match(about.content, /版本：体验版 1\.2\.3/);
  assert.match(about.content, /本机与你们自己的电脑/);

  const feedback = modals[3];
  assert.equal(feedback.title, '意见反馈');
  assert.match(feedback.content, /截图/);
  assert.match(feedback.content, /反馈与投诉/);
  assert.match(feedback.content, /版本：体验版 1\.2\.3/);
  assert.match(copied, /遇到问题或有建议/);
  assert.ok(toasts.some((t) => /已复制反馈要点/.test(t)));

  clipboardFails = true;
  toasts.length = 0;
  await withGlobals({ wx: mockWx }, () => {
    cfg.showFeedback.call({});
  });
  assert.ok(toasts.some((t) => /复制失败/.test(t)), 'clipboard failure must be visible');

  const wxml = fs.readFileSync(path.join(ROOT, 'pages/us/us.wxml'), 'utf8');
  for (const label of ['帮助与说明', '隐私说明', '关于情侣相册', '意见反馈']) {
    assert.ok(wxml.includes(label), label + ' entry must exist in us.wxml');
  }
  assert.match(wxml, /bindtap="showHelp"/);
  assert.match(wxml, /bindtap="showPrivacy"/);
  assert.match(wxml, /bindtap="showAbout"/);
  assert.match(wxml, /bindtap="showFeedback"/);
});
