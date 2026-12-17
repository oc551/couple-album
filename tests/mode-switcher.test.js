const test = require('node:test');
const assert = require('node:assert/strict');

function loadSwitcher(getStoreImpl) {
  const storeMod = require('../utils/store.js');
  const prevGetStore = storeMod.getStore;
  storeMod.getStore = getStoreImpl;
  const routePath = require.resolve('../utils/route.js');
  const compPath = require.resolve('../components/mode-switcher/mode-switcher.js');
  delete require.cache[routePath];
  delete require.cache[compPath];
  let cfg = null;
  const prevComponent = global.Component;
  global.Component = (c) => { cfg = c; };
  try {
    require(compPath);
  } finally {
    global.Component = prevComponent;
  }
  return {
    cfg,
    restore() {
      storeMod.getStore = prevGetStore;
      delete require.cache[routePath];
      delete require.cache[compPath];
    }
  };
}

function runGo(mode, store) {
  const loaded = loadSwitcher(() => store);
  const calls = [];
  const toasts = [];
  const prevWx = global.wx;
  const prevPages = global.getCurrentPages;
  global.wx = {
    navigateTo(o) { calls.push(o.url); },
    redirectTo(o) { calls.push(o.url); },
    navigateBack() {},
    showToast(o) { toasts.push(o.title); }
  };
  global.getCurrentPages = () => [{ route: 'pages/rope/rope' }];
  try {
    const inst = { data: { current: 'rope' } };
    loaded.cfg.methods.go.call(inst, { currentTarget: { dataset: { mode } } });
    return { calls, toasts };
  } finally {
    if (prevWx === undefined) delete global.wx; else global.wx = prevWx;
    if (prevPages === undefined) delete global.getCurrentPages; else global.getCurrentPages = prevPages;
    loaded.restore();
  }
}

function storeWith(meta, albums) {
  const map = {};
  albums.forEach((a) => { map[a.id] = a; });
  return {
    snapshot: () => ({ meta }),
    albumById: (id) => map[id] || null,
    ropeAlbums: () => albums.filter((a) => !a.isDeleted && a.onRope !== false),
    liveAlbums: () => albums.filter((a) => !a.isDeleted)
  };
}

test('mode switcher falls back when lastAlbumId is dangling or points at a deleted album', () => {
  const live = { id: 'al-live', title: '活夹', onRope: true, isDeleted: false };
  let result = runGo('book', storeWith({ lastAlbumId: 'al-gone' }, [live]));
  assert.deepStrictEqual(result.calls, ['/pages/book/book?album=al-live'], 'dangling lastAlbumId must fall back to the first rope album');

  result = runGo('book', storeWith({ lastAlbumId: 'al-dead' }, [{ id: 'al-dead', title: '死夹', onRope: true, isDeleted: true }, live]));
  assert.deepStrictEqual(result.calls, ['/pages/book/book?album=al-live'], 'deleted lastAlbumId must fall back');

  result = runGo('book', storeWith({ lastAlbumId: 'al-live' }, [live]));
  assert.deepStrictEqual(result.calls, ['/pages/book/book?album=al-live'], 'a live lastAlbumId still wins');

  result = runGo('book', storeWith({ lastAlbumId: 'al-gone' }, []));
  assert.deepStrictEqual(result.calls, []);
  assert.ok(result.toasts.some((t) => /先夹一夹回忆/.test(t)), 'no albums keeps the empty toast');
});
