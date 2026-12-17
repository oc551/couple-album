const config = require('./config.js');
const { createApi } = require('./api.js');
const { authErrorOf } = require('./errors.js');

function createSync(options) {
  const opts = options || {};
  const store = opts.store;
  const getBaseUrl = opts.getBaseUrl || (() => (opts.api ? opts.api.baseUrl : config.baseUrl));
  const makeApi = opts.apiFactory || ((url) => createApi({ baseUrl: url }));
  let api = opts.api || makeApi(getBaseUrl());
  const listeners = new Set();
  let state = getBaseUrl() ? 'offline' : 'local';
  let timer = null;
  let backoff = config.syncBackoffMin;
  let started = false;
  let stopped = false;
  let running = false;
  let pendingRetry = false;

  function setState(next) {
    if (state === next) return;
    state = next;
    listeners.forEach((fn) => fn(state));
  }

  function pendingCount() {
    const snap = store.snapshot();
    return (snap.outbox ? snap.outbox.length : 0) + (snap.failed ? snap.failed.length : 0);
  }

  function failedEntries() {
    return (store.snapshot().failed || []).slice();
  }

  function handleRevoked() {
    if (typeof store.setMeta === 'function') store.setMeta({ token: '', coupleId: '', loggedOut: true });
    if (typeof opts.onRevoked === 'function') {
      try { opts.onRevoked(); } catch (e) {}
    }
  }

  function settlePush(ops, pushed) {
    const results = pushed && Array.isArray(pushed.results) ? pushed.results : null;
    if (!results) {
      // 旧服务端/旧测试桩只回 {ok:true}：整批视为成功
      store.ackOutbox(ops.map((o) => o.opId));
      return;
    }
    const byId = new Map();
    results.forEach((r) => {
      if (r && r.opId) byId.set(r.opId, r);
    });
    const acked = [];
    const rejected = [];
    ops.forEach((o) => {
      const r = byId.get(o.opId);
      if (!r) return;
      if (r.error) rejected.push(Object.assign({}, o, { error: String(r.error) }));
      else acked.push(o.opId);
    });
    if (acked.length && typeof store.ackOutbox === 'function') store.ackOutbox(acked);
    if (rejected.length && typeof store.failOutbox === 'function') store.failOutbox(rejected);
    if (rejected.length && typeof opts.onRejected === 'function') {
      try { opts.onRejected(rejected); } catch (e) {}
    }
  }

  async function syncOnce(token) {
    const all = store.takeOutbox(Number.MAX_SAFE_INTEGER);
    let ops;
    if (typeof opts.shouldHold === 'function') {
      ops = [];
      for (let i = 0; i < all.length && ops.length < 100; i += 1) {
        const op = all[i];
        const photo = op && op.entity === 'photo' && typeof store.photoById === 'function' ? store.photoById(op.id) : null;
        if (opts.shouldHold(op, photo)) continue;
        ops.push(op);
      }
    } else {
      ops = all.slice(0, 100);
    }
    if (ops.length) {
      const pushed = await api.push(ops, token);
      settlePush(ops, pushed);
    }
    const pulled = await api.pull(store.snapshot().cursor, token);
    let changes = (pulled && pulled.changes) || [];
    if (opts.materialize) changes = await opts.materialize(changes);
    if (changes.length) {
      if (opts.onPurge) {
        changes.forEach((ch) => {
          if (ch.entity !== 'photo' || ch.op !== 'purge') return;
          const photo = store.photoById ? store.photoById(ch.id) : null;
          try {
            opts.onPurge(photo, ch.id);
          } catch (e) {}
        });
      }
      store.applyRemote(changes);
    }
  }

  async function tick() {
    if (stopped || running) return;
    running = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    const url = getBaseUrl();
    if (url !== api.baseUrl) api = opts.api || makeApi(url);
    if (!url) {
      setState('local');
      running = false;
      pendingRetry = false;
      return;
    }
    const metaBefore = store.snapshot().meta || {};
    // 已退出所有设备（含被 revoked）：不自动 wx.login、不重放队列，等用户手动重新登录
    if (metaBefore.loggedOut && !metaBefore.token) {
      setState('offline');
      backoff = Math.min(config.syncBackoffMax, backoff * 2);
      running = false;
      pendingRetry = false;
      if (!stopped) timer = setTimeout(tick, backoff);
      return;
    }
    let failed = false;
    try {
      const health = await api.health();
      if (opts.onHealth) {
        try { opts.onHealth(health || {}); } catch (e) {}
      }
      if (state !== 'online') setState('syncing');
      if (opts.beforePush) {
        try {
          await opts.beforePush();
        } catch (e) {
          // 补池/上传失败的可见文案由 beforePush 自己发；这里只留可排查日志，不静默
          console.error('[sync] beforePush failed: ' + ((e && e.message) || e));
        }
      }
      const token = store.snapshot().meta.token;
      try {
        await syncOnce(token);
      } catch (e) {
        const auth = authErrorOf(e);
        if (!auth) throw e;
        if (auth === 'revoked') {
          handleRevoked();
          throw e;
        }
        const metaNow = store.snapshot().meta || {};
        if (metaNow.loggedOut || !opts.reauthenticate) throw e;
        const fresh = await opts.reauthenticate();
        if (!fresh) throw e;
        await syncOnce(fresh);
      }
      backoff = config.syncBackoffMin;
      setState('online');
    } catch (e) {
      failed = true;
      setState('offline');
      backoff = Math.min(config.syncBackoffMax, backoff * 2);
    } finally {
      running = false;
      if (stopped) {
        pendingRetry = false;
      } else if (pendingRetry && failed) {
        // 在途 tick 期间用户/回网显式重试过：失败后不等翻倍退避，立即以最短退避重排且不并发
        pendingRetry = false;
        backoff = config.syncBackoffMin;
        timer = setTimeout(tick, 0);
      } else {
        pendingRetry = false;
        timer = setTimeout(tick, url ? backoff : config.syncBackoffMax);
      }
    }
  }

  function retryNow() {
    if (!started || stopped) return;
    if (typeof opts.onRetryNow === 'function') {
      try { opts.onRetryNow(); } catch (e) {}
    }
    backoff = config.syncBackoffMin;
    if (timer) clearTimeout(timer);
    timer = null;
    // 在途 tick 不叠加：标记 pendingRetry，由本轮 finally 统一重排，不生长并行定时链
    if (running) {
      pendingRetry = true;
      return;
    }
    tick();
  }

  return {
    start() {
      stopped = false;
      started = true;
      pendingRetry = false;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      tick();
    },
    stop() {
      stopped = true;
      started = false;
      pendingRetry = false;
      if (timer) clearTimeout(timer);
      timer = null;
    },
    retryNow: retryNow,
    state() {
      return state;
    },
    pending() {
      return pendingCount();
    },
    failed() {
      return failedEntries();
    },
    retryFailed(opIds) {
      if (typeof store.retryFailed !== 'function') return 0;
      const moved = store.retryFailed(opIds);
      if (moved > 0) retryNow();
      return moved;
    },
    discardFailed(opIds) {
      if (typeof store.discardFailed !== 'function') return 0;
      return store.discardFailed(opIds);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    }
  };
}

module.exports = { createSync };
