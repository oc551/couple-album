function createMaterializer(deps) {
  const d = deps || {};
  const store = d.store;
  const cache = d.cache;
  const fs = d.fs;
  const download = d.download;
  const absUrl = d.absUrl || ((u) => u);
  const isLocal = d.isLocal || ((p) => !!p && typeof wx !== 'undefined' && p.indexOf(wx.env.USER_DATA_PATH + '/ca-photos/') === 0);
  const now = typeof d.now === 'function' ? d.now : () => Date.now();
  const inflight = Object.create(null);
  // 预取缩略图失败的待重试集合：指数退避 + 最多 5 次，之后只由 rehydrate / retryNow(resetRetries) 重新触发
  const retryThumbs = new Map();
  const THUMB_RETRY_BACKOFF_MS = [1000, 5000, 15000, 60000];
  const MAX_THUMB_ATTEMPTS = THUMB_RETRY_BACKOFF_MS.length + 1;

  function compExt(p) {
    if (p.compExt) return p.compExt;
    if (p.media === 'gif') return 'gif';
    if (p.media === 'video') return 'mp4';
    return 'jpg';
  }

  function markThumbRetry(photoId) {
    if (!photoId) return;
    const cur = retryThumbs.get(photoId) || { attempts: 0 };
    cur.attempts = Math.min(cur.attempts + 1, MAX_THUMB_ATTEMPTS);
    cur.lastAt = now();
    const delay = THUMB_RETRY_BACKOFF_MS[cur.attempts - 1];
    cur.nextAt = delay === undefined ? Infinity : cur.lastAt + delay;
    retryThumbs.set(photoId, cur);
  }

  function clearThumbRetry(photoId) {
    retryThumbs.delete(photoId);
  }

  function thumbRetryDue(photoId) {
    const cur = retryThumbs.get(photoId);
    if (!cur) return false;
    if (cur.attempts >= MAX_THUMB_ATTEMPTS) return false;
    return now() >= (cur.nextAt || 0);
  }

  function resetRetries(photoId) {
    if (photoId) {
      if (!retryThumbs.has(photoId)) return;
      retryThumbs.set(photoId, { attempts: 0, lastAt: 0, nextAt: 0 });
      return;
    }
    retryThumbs.forEach((cur, id) => {
      retryThumbs.set(id, { attempts: 0, lastAt: 0, nextAt: 0 });
    });
  }

  function saveThumb(photoId, dest) {
    if (typeof store.patchLocalPhoto === 'function') store.patchLocalPhoto(photoId, { thumb: dest });
    else if (typeof store.updatePhoto === 'function') store.updatePhoto(photoId, { thumb: dest });
  }

  async function fetchIntoCache(kind, id, url, ext) {
    const dest = cache.pathFor(kind, id, ext);
    try {
      fs.accessSync(dest);
      if (cache.has(dest)) cache.touch(dest);
      else cache.admit(dest, fs.statSync(dest).size, kind);
      return cache.has(dest) ? dest : '';
    } catch (e) {}
    const tmp = await download(absUrl(url));
    const size = fs.statSync(tmp).size;
    fs.copyFileSync(tmp, dest);
    const evicted = cache.admit(dest, size, kind);
    if (evicted.indexOf(dest) >= 0 || !cache.has(dest)) return '';
    return dest;
  }

  // thumb 随 changes 预取；comp（含视频）只在灯箱/播放需要时由 ensureComp 下载。
  // 限并发并行下载：一次 pull 往往带回几十条 change，串行等待会把同步时间拉成 N 倍。
  const PREFETCH_CONCURRENCY = 4;

  async function materialize(changes) {
    const list = changes || [];
    const pendingBefore = Array.from(retryThumbs.keys());
    const changedIds = new Set();
    list.forEach((ch) => {
      if (ch && ch.entity === 'photo' && ch.id) changedIds.add(ch.id);
    });
    const out = new Array(list.length);
    let cursor = 0;
    async function worker() {
      while (cursor < list.length) {
        const i = cursor;
        cursor += 1;
        out[i] = await materializeOne(list[i]);
      }
    }
    const workers = [];
    for (let w = 0; w < Math.min(PREFETCH_CONCURRENCY, list.length); w += 1) workers.push(worker());
    await Promise.all(workers);
    // 上一轮失败的缩略图仅重试到期项；本轮已有新 change 的照片只按新 change 试一次
    const retryIds = pendingBefore.filter((id) => !changedIds.has(id) && thumbRetryDue(id));
    if (retryIds.length) {
      await Promise.all(retryIds.map((id) => retryThumb(id)));
    }
    return out;
  }

  async function retryThumb(photoId) {
    const p = store.photoById(photoId);
    if (!p || p.isDeleted || !p.remoteUrls || !p.remoteUrls.thumb) {
      clearThumbRetry(photoId);
      return '';
    }
    if (p.thumb) {
      try {
        fs.accessSync(p.thumb);
        clearThumbRetry(photoId);
        return p.thumb;
      } catch (e) {}
    }
    try {
      const dest = await fetchWithRefresh(photoId, 'thumb', p.remoteUrls.thumb);
      if (!dest) {
        markThumbRetry(photoId);
        return '';
      }
      saveThumb(photoId, dest);
      clearThumbRetry(photoId);
      return dest;
    } catch (e) {
      markThumbRetry(photoId);
      return '';
    }
  }

  async function materializeOne(ch) {
    if (ch.entity === 'photo' && ch.op === 'upsert' && ch.payload && ch.payload.remoteUrls) {
      const p = Object.assign({}, ch.payload);
      const local = store.photoById(p.id);
      const ownsLocal = !!(local && local.path && isLocal(local.path));
      const url = p.remoteUrls.thumb;
      if (url && !ownsLocal) {
        try {
          const dest = await fetchIntoCache('thumb', p.id, url, 'jpg');
          if (dest) {
            p.thumb = dest;
            clearThumbRetry(p.id);
          } else {
            markThumbRetry(p.id);
          }
        } catch (e) {
          markThumbRetry(p.id);
        }
      }
      if (p.hasComp) p.remoteUploaded = true;
      return Object.assign({}, ch, { payload: p });
    }
    return ch;
  }

  function runOnce(key, fn) {
    if (inflight[key]) return inflight[key];
    const task = Promise.resolve().then(fn).finally(function () {
      delete inflight[key];
    });
    inflight[key] = task;
    return task;
  }

  // 签名 URL 只有 300s：本地缓存的 remoteUrls 过期后向服务器换新；仅返回候选，不落盘
  async function refreshRemote(photoId, kind, currentUrl) {
    if (typeof d.refreshUrls !== 'function') throw new Error('no-refresh');
    const fresh = await d.refreshUrls(photoId);
    const urls = (fresh && fresh.remoteUrls) || null;
    if (!urls || !urls[kind] || urls[kind] === currentUrl) throw new Error('urls-unavailable');
    return { url: urls[kind], urls: urls };
  }

  // 下载真正成功后再写回 remoteUrls：失败不落盘、不 notify，避免每次失败都触发全页刷新
  function persistRemoteUrls(photoId, urls) {
    const p = store.photoById(photoId);
    const merged = Object.assign({}, (p && p.remoteUrls) || {}, urls);
    if (typeof store.patchLocalPhoto === 'function') store.patchLocalPhoto(photoId, { remoteUrls: merged });
    else store.updatePhoto(photoId, { remoteUrls: merged });
  }

  async function fetchWithRefresh(photoId, kind, url) {
    const ext = kind === 'comp' ? compExt(store.photoById(photoId) || {}) : 'jpg';
    try {
      return await fetchIntoCache(kind, photoId, url, ext);
    } catch (e) {
      const fresh = await refreshRemote(photoId, kind, url);
      const dest = await fetchIntoCache(kind, photoId, fresh.url, ext);
      if (dest) persistRemoteUrls(photoId, fresh.urls);
      return dest;
    }
  }

  async function rehydrate(photoId) {
    const p = store.photoById(photoId);
    if (!p || !p.remoteUrls || !p.remoteUrls.thumb) return;
    let missing = !p.thumb;
    if (!missing) {
      try {
        fs.accessSync(p.thumb);
      } catch (e) {
        missing = true;
      }
    }
    if (!missing) {
      clearThumbRetry(photoId);
      return;
    }
    resetRetries(photoId);
    try {
      const dest = await runOnce(photoId + ':thumb', function () {
        return fetchWithRefresh(photoId, 'thumb', p.remoteUrls.thumb);
      });
      if (dest) {
        saveThumb(photoId, dest);
        clearThumbRetry(photoId);
      } else {
        markThumbRetry(photoId);
      }
    } catch (e) {
      markThumbRetry(photoId);
      throw e;
    }
  }

  async function ensureComp(photoId) {
    const p = store.photoById(photoId);
    if (!p || p.isDeleted || !p.remoteUrls || !p.remoteUrls.comp) return '';
    if (isLocal(p.path)) return p.path;
    if (p.path) {
      try {
        fs.accessSync(p.path);
        return p.path;
      } catch (e) {}
    }
    const dest = await runOnce(photoId + ':comp', function () {
      return fetchWithRefresh(photoId, 'comp', p.remoteUrls.comp);
    });
    if (dest) {
      if (typeof store.patchLocalPhoto === 'function') store.patchLocalPhoto(photoId, { path: dest });
      else store.updatePhoto(photoId, { path: dest });
    }
    return dest;
  }

  return {
    fetchIntoCache,
    materialize,
    rehydrate,
    ensureComp,
    resetRetries,
    pendingRetries() {
      return Array.from(retryThumbs.keys());
    }
  };
}

module.exports = { createMaterializer };
