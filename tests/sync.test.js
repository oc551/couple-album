const test = require('node:test');
const assert = require('node:assert');
const { createStore, memoryStorage } = require('../utils/store.js');
const { createSync } = require('../utils/sync.js');

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

test('local mode when no server configured', async () => {
  const store = createStore(memoryStorage());
  const sync = createSync({ store, api: { baseUrl: '', health: async () => ({}) } });
  sync.start();
  await sleep(20);
  assert.strictEqual(sync.state(), 'local');
  sync.stop();
});

test('online sync pushes outbox and pulls changes with bearer token', async () => {
  const store = createStore(memoryStorage());
  store.setMeta({ token: 'tk-test' });
  const album = store.createAlbum({ title: '夹' });
  store.addPhotos(album.id, [{ path: '/a.jpg' }]);
  const pushed = [];
  const tokens = [];
  const api = {
    baseUrl: 'http://localhost',
    health: async () => ({ ok: true }),
    push: async (ops, token) => {
      tokens.push(token);
      pushed.push(...ops);
      return { ok: true };
    },
    pull: async (since, token) => {
      tokens.push(token);
      return {
        changes: [
          { seq: since + 100, entity: 'comment', id: 'cm-r', op: 'upsert', payload: { id: 'cm-r', photoId: 'x', authorId: 'u-her', authorName: '她', body: '远程评论', isDeleted: false, createdAt: 1 } }
        ]
      };
    }
  };
  const sync = createSync({ store, api });
  sync.start();
  await sleep(60);
  assert.strictEqual(sync.state(), 'online');
  assert.ok(pushed.length >= 2);
  assert.ok(tokens.length >= 2);
  assert.strictEqual(tokens[0], 'tk-test');
  assert.strictEqual(tokens[1], 'tk-test');
  assert.strictEqual(store.takeOutbox(100).length, 0);
  assert.strictEqual(store.snapshot().cursor, 100);
  assert.strictEqual(store.snapshot().comments.length, 1);
  assert.strictEqual(sync.pending(), 0);
  sync.stop();
});

test('purge change cleans local copies before hard deleting the record', async () => {
  const store = createStore(memoryStorage());
  const album = store.createAlbum({});
  const [p] = store.addPhotos(album.id, [{ path: '/a.jpg' }]);
  const seen = [];
  const api = {
    baseUrl: 'http://localhost',
    health: async () => ({ ok: true }),
    push: async () => ({ ok: true }),
    pull: async () => ({ changes: [{ seq: 9, entity: 'photo', id: p.id, op: 'purge', payload: null }] })
  };
  const sync = createSync({
    store,
    api,
    onPurge: (photo, id) => seen.push([photo && photo.id, id])
  });
  sync.start();
  await sleep(40);
  assert.deepStrictEqual(seen, [[p.id, p.id]], 'onPurge must receive the local photo before removal');
  assert.strictEqual(store.photoById(p.id), null, 'purge must remove the record');
  assert.strictEqual(sync.state(), 'online');
  sync.stop();
});

test('offline when health fails, keeps outbox', async () => {
  const store = createStore(memoryStorage());
  store.createAlbum({});
  const api = {
    baseUrl: 'http://localhost',
    health: async () => {
      throw new Error('network');
    },
    push: async () => ({ ok: true }),
    pull: async () => ({ changes: [] })
  };
  const sync = createSync({ store, api });
  sync.start();
  await sleep(40);
  assert.strictEqual(sync.state(), 'offline');
  assert.ok(sync.pending() >= 1);
  sync.stop();
});

test('subscribe notifies state changes', async () => {
  const store = createStore(memoryStorage());
  const seen = [];
  const api = {
    baseUrl: 'http://localhost',
    health: async () => ({ ok: true }),
    push: async () => ({ ok: true }),
    pull: async () => ({ changes: [] })
  };
  const sync = createSync({ store, api });
  sync.subscribe((s) => seen.push(s));
  sync.start();
  await sleep(40);
  assert.ok(seen.includes('online'));
  sync.stop();
});

test('401 triggers one reauthenticate and retries push/pull with the fresh token', async () => {
  const store = createStore(memoryStorage());
  store.setMeta({ token: 'old-token' });
  const album = store.createAlbum({});
  store.addPhotos(album.id, [{ path: '/a.jpg' }]);
  const pushTokens = [];
  const pullTokens = [];
  let reauth = 0;
  const api = {
    baseUrl: 'http://localhost',
    health: async () => ({ ok: true }),
    push: async (ops, token) => {
      pushTokens.push(token);
      if (token === 'old-token') throw new Error('http-401');
      return { ok: true };
    },
    pull: async (since, token) => {
      pullTokens.push(token);
      if (token === 'old-token') throw new Error('http-401');
      return { changes: [{ seq: 5, entity: 'album', id: 'al-r', op: 'upsert', payload: { id: 'al-r', title: '远端', isDeleted: false } }] };
    }
  };
  const sync = createSync({
    store,
    api,
    reauthenticate: async () => {
      reauth += 1;
      store.setMeta({ token: 'fresh-token' });
      return 'fresh-token';
    }
  });
  sync.start();
  await sleep(80);
  assert.strictEqual(reauth, 1, 'must reauthenticate exactly once per tick');
  assert.deepStrictEqual(pushTokens, ['old-token', 'fresh-token'], 'push retries with the fresh token');
  assert.deepStrictEqual(pullTokens, ['fresh-token'], 'pull runs after the retried push with the fresh token');
  assert.strictEqual(store.takeOutbox(100).length, 0, 'outbox must be acked only after a successful push');
  assert.strictEqual(sync.state(), 'online');
  assert.strictEqual(store.albumById('al-r').title, '远端');
  sync.stop();
});

test('401 with failed reauthenticate stays offline and keeps outbox', async () => {
  const store = createStore(memoryStorage());
  store.setMeta({ token: 'old-token' });
  store.createAlbum({});
  const api = {
    baseUrl: 'http://localhost',
    health: async () => ({ ok: true }),
    push: async () => {
      throw new Error('http-401');
    },
    pull: async () => ({ changes: [] })
  };
  const sync = createSync({ store, api, reauthenticate: async () => '' });
  sync.start();
  await sleep(60);
  assert.strictEqual(sync.state(), 'offline');
  assert.ok(sync.pending() >= 1, 'failed reauthentication must not drop queued ops');
  sync.stop();
});

test('serverUrl switch leaves and returns to local', async () => {
  const store = createStore(memoryStorage());
  const api = { baseUrl: '', health: async () => ({ ok: true }), push: async () => ({ ok: true }), pull: async () => ({ changes: [] }) };
  const sync = createSync({ store, getBaseUrl: () => store.snapshot().meta.serverUrl, api });
  assert.strictEqual(sync.state(), 'local');
  sync.start();
  await sleep(10);
  store.setMeta({ serverUrl: 'http://pc' });
  sync.retryNow();
  await sleep(30);
  assert.notStrictEqual(sync.state(), 'local');
  store.setMeta({ serverUrl: '' });
  sync.retryNow();
  await sleep(30);
  assert.strictEqual(sync.state(), 'local');
  sync.stop();
});

function httpErr(status, code) {
  const e = new Error('http-' + status);
  e.statusCode = status;
  if (code) e.code = code;
  return e;
}

// 单个 op 被服务端拒绝时进入持久化未同步箱：不静默丢失、可重试、可丢弃
test('rejected ops move into the persistent failed box, survive restart and can be retried', async () => {
  const st = memoryStorage();
  const store = createStore(st);
  store.createAlbum({});
  const rejected = [];
  let rejectFirst = true;
  const api = {
    baseUrl: 'http://localhost',
    health: async () => ({ ok: true }),
    push: async (ops) => {
      if (rejectFirst) {
        rejectFirst = false;
        return { results: ops.map((o) => ({ opId: o.opId, error: 'ER_DATA_TOO_LONG' })) };
      }
      return { results: ops.map((o) => ({ opId: o.opId, seq: 1 })) };
    },
    pull: async () => ({ changes: [] })
  };
  const sync = createSync({ store, api, onRejected: (list) => rejected.push(...list) });
  sync.start();
  await sleep(60);
  assert.strictEqual(sync.state(), 'online');
  assert.strictEqual(rejected.length, 1, 'exactly the rejected op is reported once');
  assert.strictEqual(rejected[0].error, 'ER_DATA_TOO_LONG');
  assert.strictEqual(store.snapshot().outbox.length, 0, 'rejected op leaves the retry outbox');
  assert.strictEqual(store.snapshot().failed.length, 1, 'rejected op is kept in the failed box');
  assert.strictEqual(sync.pending(), 1, 'pending must count unsynced failed ops');
  assert.strictEqual(sync.failed().length, 1);
  const opId = store.snapshot().failed[0].opId;
  sync.stop();

  const store2 = createStore(st);
  assert.strictEqual(store2.snapshot().failed.length, 1, 'failed box must survive restart');
  assert.strictEqual(store2.snapshot().failed[0].opId, opId);
  assert.strictEqual(store2.snapshot().failed[0].error, 'ER_DATA_TOO_LONG');

  const pushedAfter = [];
  const api2 = {
    baseUrl: 'http://localhost',
    health: async () => ({ ok: true }),
    push: async (ops) => {
      pushedAfter.push(ops.map((o) => ({ opId: o.opId, hasError: 'error' in o })));
      return { results: ops.map((o) => ({ opId: o.opId, seq: 9 })) };
    },
    pull: async () => ({ changes: [] })
  };
  const sync2 = createSync({ store: store2, api: api2 });
  sync2.start();
  await sleep(40);
  assert.strictEqual(pushedAfter.length, 0, 'failed ops are not auto replayed until the user retries');
  assert.strictEqual(sync2.pending(), 1);
  assert.strictEqual(sync2.retryFailed(), 1);
  await sleep(60);
  assert.strictEqual(pushedAfter.length, 1);
  assert.deepStrictEqual(pushedAfter[0], [{ opId: opId, hasError: false }], 'retry keeps opId and drops failure metadata');
  assert.strictEqual(store2.snapshot().failed.length, 0);
  assert.strictEqual(store2.snapshot().outbox.length, 0);
  assert.strictEqual(sync2.pending(), 0);
  assert.strictEqual(sync2.state(), 'online');
  sync2.stop();
});

test('discarding failed ops removes them permanently without re-pushing', async () => {
  const st = memoryStorage();
  const store = createStore(st);
  store.createAlbum({});
  let pushCalls = 0;
  const api = {
    baseUrl: 'http://localhost',
    health: async () => ({ ok: true }),
    push: async (ops) => {
      pushCalls += 1;
      return { results: ops.map((o) => ({ opId: o.opId, error: 'invalid_op' })) };
    },
    pull: async () => ({ changes: [] })
  };
  const sync = createSync({ store, api });
  sync.start();
  await sleep(60);
  assert.strictEqual(store.snapshot().failed.length, 1);
  const opId = store.snapshot().failed[0].opId;
  assert.strictEqual(sync.discardFailed([opId]), 1);
  assert.strictEqual(sync.pending(), 0);
  assert.strictEqual(store.snapshot().failed.length, 0);
  const reloaded = createStore(st);
  assert.strictEqual(reloaded.snapshot().failed.length, 0, 'discard must persist');
  const callsBefore = pushCalls;
  sync.retryNow();
  await sleep(40);
  assert.strictEqual(pushCalls, callsBefore, 'discarded ops must not be replayed');
  sync.stop();
});

test('partial push results ack successes and keep only failed ops in the failed box', async () => {
  const store = createStore(memoryStorage());
  store.createAlbum({ title: 'ok' });
  store.createAlbum({ title: 'bad' });
  const ops = store.takeOutbox(100);
  assert.strictEqual(ops.length, 2);
  const badId = ops[1].opId;
  const api = {
    baseUrl: 'http://localhost',
    health: async () => ({ ok: true }),
    push: async () => ({ results: [{ opId: ops[0].opId, seq: 11 }, { opId: badId, error: 'ER_DATA_TOO_LONG' }] }),
    pull: async () => ({ changes: [] })
  };
  const sync = createSync({ store, api });
  sync.start();
  await sleep(60);
  assert.strictEqual(sync.state(), 'online');
  assert.strictEqual(store.snapshot().outbox.length, 0);
  assert.strictEqual(store.snapshot().failed.length, 1);
  assert.strictEqual(store.snapshot().failed[0].opId, badId);
  assert.strictEqual(sync.pending(), 1);
  sync.stop();
});

test('revoked 401 stops auto reauth, persists loggedOut, clears token and keeps queued ops', async () => {
  const st = memoryStorage();
  const store = createStore(st);
  store.setMeta({ token: 'tk-old', coupleId: 'c-old' });
  store.createAlbum({});
  let reauth = 0;
  let revokedHook = 0;
  const api = {
    baseUrl: 'http://localhost',
    health: async () => ({ ok: true }),
    push: async () => { throw httpErr(401, 'revoked'); },
    pull: async () => ({ changes: [] })
  };
  const sync = createSync({
    store,
    api,
    reauthenticate: async () => {
      reauth += 1;
      return 'tk-fresh';
    },
    onRevoked: () => { revokedHook += 1; }
  });
  sync.start();
  await sleep(60);
  assert.strictEqual(reauth, 0, 'revoked must not trigger silent reauth');
  assert.strictEqual(revokedHook, 1, 'revoked hook fires once');
  assert.strictEqual(sync.state(), 'offline');
  const meta = store.snapshot().meta;
  assert.strictEqual(meta.loggedOut, true, 'loggedOut gate must persist');
  assert.strictEqual(meta.token, '', 'session token must be cleared');
  assert.strictEqual(meta.coupleId, '', 'pairing binding cleared like logout-all');
  assert.ok(sync.pending() >= 1, 'queued ops stay pending after revoke');
  sync.stop();

  const store2 = createStore(st);
  assert.strictEqual(store2.snapshot().meta.loggedOut, true, 'loggedOut survives restart');
  assert.strictEqual(store2.snapshot().meta.token, '');
  let healthCalls = 0;
  let reauth2 = 0;
  const api2 = {
    baseUrl: 'http://localhost',
    health: async () => {
      healthCalls += 1;
      return { ok: true };
    },
    push: async () => ({ ok: true }),
    pull: async () => ({ changes: [] })
  };
  const sync2 = createSync({
    store: store2,
    api: api2,
    reauthenticate: async () => {
      reauth2 += 1;
      return 'tk-fresh';
    }
  });
  sync2.start();
  await sleep(40);
  assert.strictEqual(reauth2, 0, 'persisted loggedOut gate blocks automatic wx.login');
  assert.strictEqual(healthCalls, 0, 'logged-out device must not keep polling');
  assert.strictEqual(sync2.state(), 'offline');
  assert.ok(sync2.pending() >= 1);
  sync2.stop();
});

test('expired and unauthorized 401 still perform exactly one reauth and retry', async () => {
  for (const code of ['expired', 'unauthorized']) {
    const store = createStore(memoryStorage());
    store.setMeta({ token: 'tk-old' });
    store.createAlbum({});
    let reauth = 0;
    const pushTokens = [];
    const api = {
      baseUrl: 'http://localhost',
      health: async () => ({ ok: true }),
      push: async (ops, token) => {
        pushTokens.push(token);
        if (token === 'tk-old') throw httpErr(401, code);
        return { ok: true };
      },
      pull: async () => ({ changes: [] })
    };
    const sync = createSync({
      store,
      api,
      reauthenticate: async () => {
        reauth += 1;
        store.setMeta({ token: 'tk-fresh' });
        return 'tk-fresh';
      }
    });
    sync.start();
    await sleep(60);
    assert.strictEqual(reauth, 1, code + ' must still reauth exactly once');
    assert.deepStrictEqual(pushTokens, ['tk-old', 'tk-fresh']);
    assert.strictEqual(sync.state(), 'online');
    assert.strictEqual(sync.pending(), 0);
    assert.ok(!store.snapshot().meta.loggedOut);
    sync.stop();
  }
});

// 反复点「重试」时在途 tick 不能被叠加成多条并行定时链
test('retryNow during an in-flight tick does not spawn parallel chains', async () => {
  const store = createStore(memoryStorage());
  store.setMeta({ token: 'tk-retry' });
  let healthCalls = 0;
  let release = null;
  const gate = new Promise((r) => { release = r; });
  const api = {
    baseUrl: 'http://localhost',
    health: async () => {
      healthCalls += 1;
      if (healthCalls === 1) await gate;
      return { ok: true };
    },
    push: async () => ({ ok: true }),
    pull: async () => ({ changes: [] })
  };
  const sync = createSync({ store, api });
  sync.start();
  await sleep(10);
  sync.retryNow();
  sync.retryNow();
  sync.retryNow();
  release();
  await sleep(40);
  assert.strictEqual(healthCalls, 1, 'in-flight tick must gate duplicate retries');
  assert.strictEqual(sync.state(), 'online');
  sync.stop();
});

// I-1：冷启动 App.onShow 的 retryNow 早于首帧后的 start，start 前 retryNow 必须直接返回，只允许一条轮询链
test('retryNow before start is ignored and start creates exactly one polling chain', async () => {
  const store = createStore(memoryStorage());
  store.setMeta({ token: 'tk-gate' });
  let healthCalls = 0;
  const api = {
    baseUrl: 'http://localhost',
    health: async () => {
      healthCalls += 1;
      return { ok: true };
    },
    push: async () => ({ ok: true }),
    pull: async () => ({ changes: [] })
  };
  const sync = createSync({ store, api });
  sync.retryNow();
  assert.strictEqual(healthCalls, 0, 'retryNow before start must not tick (onShow fires before the first-frame delay)');
  sync.start();
  await sleep(50);
  assert.ok(healthCalls > 0, 'start must run the initial sync');
  assert.strictEqual(healthCalls, 1, 'start must keep a single polling chain without an orphan timer');
  assert.strictEqual(sync.state(), 'online');
  sync.stop();
});

// M-1：在途 tick 失败期间被 retryNow 唤醒后，下一次尝试立即重排而不是等翻倍退避
test('retryNow during a failing in-flight tick reschedules immediately with min backoff', async () => {
  const store = createStore(memoryStorage());
  store.setMeta({ token: 'tk-m1' });
  let healthCalls = 0;
  let release = null;
  const gate = new Promise((r) => { release = r; });
  const api = {
    baseUrl: 'http://localhost',
    health: async () => {
      healthCalls += 1;
      if (healthCalls === 1) await gate;
      throw new Error('network');
    },
    push: async () => ({ ok: true }),
    pull: async () => ({ changes: [] })
  };
  const sync = createSync({ store, api });
  sync.start();
  await sleep(10);
  sync.retryNow();
  release();
  await sleep(50);
  assert.strictEqual(healthCalls, 2, 'pending retry must fire right after the failed tick instead of waiting out doubled backoff');
  assert.strictEqual(sync.state(), 'offline');
  sync.stop();
});

test('retryNow clears bounded thumb retries through the onRetryNow hook once started', async () => {
  const store = createStore(memoryStorage());
  let hookCalls = 0;
  const api = {
    baseUrl: 'http://localhost',
    health: async () => ({ ok: true }),
    push: async () => ({ ok: true }),
    pull: async () => ({ changes: [] })
  };
  const sync = createSync({ store, api, onRetryNow: () => { hookCalls += 1; } });
  sync.retryNow();
  assert.strictEqual(hookCalls, 0, 'ignored early retry must not reset retry state');
  sync.start();
  await sleep(20);
  assert.strictEqual(hookCalls, 0, 'initial start is not a manual retry');
  sync.retryNow();
  assert.strictEqual(hookCalls, 1, 'manual retry must reset thumb retry counters');
  await sleep(20);
  sync.stop();
});
test('steady online refresh stays silent without flashing syncing', async () => {
  const store = createStore(memoryStorage());
  const states = [];
  let pulls = 0;
  const api = {
    baseUrl: 'http://localhost',
    health: async () => ({ ok: true }),
    push: async () => ({ ok: true }),
    pull: async () => { pulls += 1; return { changes: [] }; }
  };
  const sync = createSync({ store, api });
  sync.subscribe((s) => states.push(s));
  sync.start();
  await sleep(40);
  assert.strictEqual(sync.state(), 'online');
  const before = states.length;
  sync.retryNow();
  await sleep(40);
  assert.ok(pulls >= 2, 'retryNow should run another sync cycle');
  assert.strictEqual(sync.state(), 'online');
  assert.deepStrictEqual(states.slice(before), [], 'routine refresh must not emit transient syncing (banner would jump)');
  sync.stop();
});

// ---- Task 4：空壳防护（shouldHold 跳过被持有的照片 metadata，不阻塞其他 op） ----

test('shouldHold skips a held photo upsert at the outbox head without blocking later ops', async () => {
  const store = createStore(memoryStorage());
  store.setMeta({ token: 'tk-hold' });
  const album = store.createAlbum({ title: '头阻塞' });
  store.ackOutbox(store.takeOutbox(100).map((o) => o.opId));
  const [photo] = store.addPhotos(album.id, [{ path: '/local/a.jpg', media: 'image' }]);
  const queued = store.takeOutbox(1000);
  assert.deepStrictEqual(queued.map((o) => o.entity + ':' + o.op), ['photo:upsert', 'album:upsert'], 'photo op must be at the head');
  const pushed = [];
  const api = {
    baseUrl: 'http://localhost',
    health: async () => ({ ok: true }),
    push: async (ops) => {
      pushed.push(...ops);
      return { results: ops.map((o) => ({ opId: o.opId, seq: 1 })) };
    },
    pull: async () => ({ changes: [] })
  };
  const sync = createSync({
    store,
    api,
    shouldHold: (op, p) => op.entity === 'photo' && op.op === 'upsert' && !!p && !p.remoteUploaded
  });
  sync.start();
  await sleep(50);
  assert.strictEqual(sync.state(), 'online');
  assert.deepStrictEqual(pushed.map((o) => o.entity + ':' + o.op), ['album:upsert'], 'held head op must be skipped while the album op still goes out');
  assert.strictEqual(store.snapshot().outbox.length, 1);
  assert.strictEqual(store.snapshot().outbox[0].entity, 'photo');
  assert.strictEqual(sync.pending(), 1, 'held ops still count as pending');

  sync.retryNow();
  await sleep(50);
  assert.strictEqual(pushed.filter((o) => o.entity === 'photo').length, 0, 'still held on the next tick');

  store.patchLocalPhoto(photo.id, { remoteUploaded: true });
  sync.retryNow();
  await sleep(50);
  assert.deepStrictEqual(pushed.map((o) => o.entity + ':' + o.op), ['album:upsert', 'photo:upsert'], 'uploaded photo metadata is pushed on the next tick');
  assert.strictEqual(store.snapshot().outbox.length, 0);
  assert.strictEqual(sync.pending(), 0);
  sync.stop();
});

test('more than 100 held ops at the head do not hide pushable ops behind them', async () => {
  const store = createStore(memoryStorage());
  store.setMeta({ token: 'tk-hold' });
  const album = store.createAlbum({ title: '批量' });
  store.ackOutbox(store.takeOutbox(100).map((o) => o.opId));
  const items = [];
  for (let i = 0; i < 105; i += 1) items.push({ path: '/local/' + i + '.jpg', media: 'image' });
  store.addPhotos(album.id, items);
  const pushed = [];
  const api = {
    baseUrl: 'http://localhost',
    health: async () => ({ ok: true }),
    push: async (ops) => {
      pushed.push(...ops);
      return { ok: true };
    },
    pull: async () => ({ changes: [] })
  };
  const sync = createSync({
    store,
    api,
    shouldHold: (op) => op.entity === 'photo' && op.op === 'upsert'
  });
  sync.start();
  await sleep(50);
  assert.strictEqual(pushed.length, 1, 'the album op after 105 held photo ops must still be pushed');
  assert.strictEqual(pushed[0].entity, 'album');
  assert.strictEqual(store.snapshot().outbox.length, 105, 'held photo ops stay queued for later');
  assert.strictEqual(sync.state(), 'online');
  sync.stop();
});

test('failed upload holds local photo metadata until retry succeeds, then pushes it once', async () => {
  const { createUploader } = require('../utils/photo-upload.js');
  const store = createStore(memoryStorage());
  store.setMeta({ token: 'tk-up' });
  const album = store.createAlbum({ title: '壳' });
  const [photo] = store.addPhotos(album.id, [{ path: '/local/a.jpg', media: 'image' }]);
  let failUpload = true;
  const uploads = [];
  const uploader = createUploader({
    store,
    isLocal: () => true,
    makeComp: async () => '/tmp/comp.jpg',
    uploadPhoto: async (args) => {
      uploads.push(args.id);
      if (failUpload) {
        const e = new Error('http-507');
        e.statusCode = 507;
        throw e;
      }
      return {};
    }
  });
  const pushed = [];
  const api = {
    baseUrl: 'http://localhost',
    health: async () => ({ ok: true }),
    push: async (ops) => {
      pushed.push(...ops);
      return { results: ops.map((o) => ({ opId: o.opId, seq: 1 })) };
    },
    pull: async () => ({ changes: [] })
  };
  const sync = createSync({
    store,
    api,
    shouldHold: (op, p) => op.entity === 'photo' && op.op === 'upsert' && !!p && uploader.needsUpload(p),
    beforePush: async () => { await uploader.flush(); }
  });
  sync.start();
  await sleep(60);
  assert.strictEqual(sync.state(), 'online');
  assert.strictEqual(pushed.some((o) => o.entity === 'photo'), false, 'shell photo upsert must not reach the server while media is not ready');
  assert.strictEqual(store.snapshot().outbox.some((o) => o.entity === 'photo' && o.id === photo.id), true, 'metadata op stays held in outbox');
  assert.strictEqual(sync.pending(), 1);
  const item = uploader.items()[0];
  assert.strictEqual(item.id, photo.id);
  assert.strictEqual(item.state, 'failed');
  assert.match(item.error, /空间不足/);
  assert.notEqual(store.photoById(photo.id).remoteUploaded, true);
  assert.strictEqual(store.photoById(photo.id).uploadState, 'failed');

  sync.retryNow();
  await sleep(50);
  assert.strictEqual(pushed.some((o) => o.entity === 'photo'), false, 'still failing uploads must not leak metadata');
  assert.ok(uploads.length >= 2, 'beforePush keeps retrying the failed upload');

  failUpload = false;
  const retried = await uploader.retry(photo.id);
  assert.strictEqual(retried.uploaded, 1);
  assert.strictEqual(store.photoById(photo.id).remoteUploaded, true);
  sync.retryNow();
  await sleep(60);
  assert.strictEqual(pushed.filter((o) => o.entity === 'photo').length, 1, 'metadata is pushed exactly once after upload succeeds');
  assert.strictEqual(pushed.find((o) => o.entity === 'photo').id, photo.id);
  assert.strictEqual(store.snapshot().outbox.length, 0);
  assert.strictEqual(sync.pending(), 0);
  assert.strictEqual(sync.state(), 'online');
  sync.stop();
});
