const KIND_PRIORITY = { orig: 0, comp: 1, thumb: 2 };

function memoryFs() {
  const files = new Map();
  return {
    files: files,
    mkdirSync() {},
    accessSync(p) {
      if (!files.has(p)) throw new Error('ENOENT ' + p);
    },
    statSync(p) {
      if (!files.has(p)) throw new Error('ENOENT ' + p);
      return { size: files.get(p) };
    },
    unlinkSync(p) {
      files.delete(p);
    },
    copyFileSync(src, dest) {
      files.set(dest, files.get(src) || 0);
    },
    readdirSync(p) {
      const prefix = String(p).replace(/\/$/, '') + '/';
      const names = [];
      files.forEach((v, key) => {
        if (key.indexOf(prefix) === 0) names.push(key.slice(prefix.length));
      });
      return names;
    },
    writeFake(p, bytes) {
      files.set(p, bytes);
    }
  };
}

function wxFs() {
  const m = wx.getFileSystemManager();
  return {
    mkdirSync: (p, r) => m.mkdirSync(p, r),
    accessSync: (p) => m.accessSync(p),
    statSync: (p) => m.statSync(p),
    unlinkSync: (p) => m.unlinkSync(p),
    copyFileSync: (s, d) => m.copyFileSync(s, d),
    readdirSync: (p) => m.readdirSync(p)
  };
}

function createCache(opts) {
  const fs = opts.fs;
  const storage = opts.storage;
  const root = opts.root;
  const getLimit = opts.getLimit || (() => 500 * 1024 * 1024);
  const KEY = 'ca.v1.cacheIndex';
  let index = storage.get(KEY) || [];
  let byPath = new Map(index.map((e) => [e.path, e]));
  let totalBytes = index.reduce((s, e) => s + e.bytes, 0);
  let lastAt = 0;

  function stamp() {
    lastAt = Math.max(Date.now(), lastAt + 1);
    return lastAt;
  }

  function persist() {
    storage.set(KEY, index);
  }
  function usage() {
    return totalBytes;
  }
  function ensureRoot() {
    try {
      fs.accessSync(root);
    } catch (e) {
      fs.mkdirSync(root, true);
    }
  }
  function evictTo(limitBytes) {
    const evicted = [];
    if (totalBytes <= limitBytes) return evicted;
    const ordered = index.slice().sort((a, b) => {
      const ka = KIND_PRIORITY[a.kind] === undefined ? 3 : KIND_PRIORITY[a.kind];
      const kb = KIND_PRIORITY[b.kind] === undefined ? 3 : KIND_PRIORITY[b.kind];
      if (ka !== kb) return ka - kb;
      return a.at - b.at;
    });
    const gone = new Set();
    for (const entry of ordered) {
      if (totalBytes <= limitBytes) break;
      try {
        fs.unlinkSync(entry.path);
      } catch (e) {}
      gone.add(entry.path);
      byPath.delete(entry.path);
      totalBytes -= entry.bytes;
      evicted.push(entry.path);
    }
    if (gone.size) index = index.filter((x) => !gone.has(x.path));
    if (evicted.length) persist();
    return evicted;
  }
  ensureRoot();
  return {
    root: root,
    usage: usage,
    limit: getLimit,
    entries: () => index.slice(),
    has(p) {
      return byPath.has(p);
    },
    touch(p) {
      const e = byPath.get(p);
      if (e) {
        e.at = stamp();
        persist();
      }
    },
    admit(p, bytes, kind) {
      const prev = byPath.get(p);
      if (prev) {
        totalBytes -= prev.bytes;
        index = index.filter((x) => x.path !== p);
      }
      const entry = { path: p, bytes: bytes, kind: kind, at: stamp() };
      index.push(entry);
      byPath.set(p, entry);
      totalBytes += bytes;
      persist();
      return evictTo(getLimit());
    },
    trim() {
      return evictTo(getLimit());
    },
    clear() {
      const targets = index.map((e) => e.path);
      if (typeof fs.readdirSync === 'function') {
        try {
          (fs.readdirSync(root) || []).forEach((name) => {
            const p = root + '/' + name;
            if (targets.indexOf(p) < 0) targets.push(p);
          });
        } catch (e) {}
      }
      targets.forEach((p) => {
        try {
          fs.unlinkSync(p);
        } catch (e) {}
      });
      index = [];
      byPath = new Map();
      totalBytes = 0;
      persist();
      return targets;
    },
    removeFor(id) {
      const prefix = root + '/';
      const prefixes = ['orig-' + id + '.', 'comp-' + id + '.', 'thumb-' + id + '.'];
      const match = (name) => prefixes.some((p) => name.indexOf(p) === 0);
      const removed = [];
      index = index.filter((e) => {
        const name = e.path.slice(prefix.length);
        if (!match(name)) return true;
        byPath.delete(e.path);
        totalBytes -= e.bytes;
        removed.push(e.path);
        return false;
      });
      if (typeof fs.readdirSync === 'function') {
        try {
          (fs.readdirSync(root) || []).forEach((name) => {
            const p = prefix + name;
            if (match(name) && removed.indexOf(p) < 0) removed.push(p);
          });
        } catch (e) {}
      }
      removed.forEach((p) => {
        try {
          fs.unlinkSync(p);
        } catch (err) {}
      });
      if (removed.length) persist();
      return removed;
    },
    pathFor(kind, id, ext) {
      return root + '/' + kind + '-' + id + '.' + (ext || 'jpg');
    }
  };
}

let singleton = null;
function getCache() {
  if (!singleton) {
    const { memoryStorage } = require('./store.js');
    singleton = createCache({
      fs: typeof wx !== 'undefined' ? wxFs() : memoryFs(),
      storage: typeof wx !== 'undefined' ? require('./store.js').wxStorage() : memoryStorage(),
      root: typeof wx !== 'undefined' ? wx.env.USER_DATA_PATH + '/ca-cache' : '/tmp/ca-cache',
      getLimit: () => {
        const store = require('./store.js').getStore();
        return (store.snapshot().meta.cacheLimitMB || 500) * 1024 * 1024;
      }
    });
  }
  return singleton;
}

module.exports = { createCache, getCache, memoryFs, KIND_PRIORITY };