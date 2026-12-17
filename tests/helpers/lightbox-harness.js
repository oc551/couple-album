const path = require('node:path');
const { getStore } = require('../../utils/store.js');
const { decoratePhoto } = require('../../utils/lightbox-view.js');
const { createViewCache } = require('../../utils/view-cache.js');

const ROOT = path.join(__dirname, '..', '..');
let cached = null;

function loadLightboxConfig() {
  if (cached) return cached;
  const prev = global.Component;
  let captured = null;
  global.Component = (cfg) => { captured = cfg; };
  try {
    delete require.cache[require.resolve(path.join(ROOT, 'components/lightbox/lightbox.js'))];
    require(path.join(ROOT, 'components/lightbox/lightbox.js'));
  } finally {
    global.Component = prev;
  }
  cached = captured;
  return captured;
}

function setupStore(items) {
  const store = getStore();
  store.resetAll();
  store.setMeta({ sound: false });
  const album = store.createAlbum({ title: '测试' });
  const photos = store.addPhotos(album.id, (items || []).map((item, i) => Object.assign({
    path: '/x/p' + i + '.jpg',
    thumb: '/t/p' + i + '.jpg'
  }, item || {})));
  return { store: store, album: album, photos: photos };
}

function makeLightbox(dataOverrides) {
  const cfg = loadLightboxConfig();
  const patches = [];
  const events = [];
  const inst = {
    data: Object.assign({}, JSON.parse(JSON.stringify(cfg.data)), { ids: [], start: 0, sourceRect: null, sourceId: '' }, dataOverrides || {}),
    setData(patch, cb) {
      patches.push(Object.assign({}, patch));
      Object.assign(this.data, patch);
      if (cb) cb();
    },
    triggerEvent(name, detail) { events.push({ name: name, detail: detail }); },
    _attached: true,
    _entryStarted: true,
    _entryArmedId: '',
    _settingWindow: false,
    _settingTimer: null,
    _flipAnim: null,
    _ids: [],
    _viewCache: createViewCache(decoratePhoto),
    _clock: { cancel() {}, start() {} }
  };
  Object.assign(inst, cfg.methods);
  return { inst: inst, patches: patches, events: events };
}

// 清理 programmatic current 的防误触计时器，避免测试进程等待 60ms 定时器。
function releaseWindow(inst) {
  inst._settingWindow = false;
  if (inst._settingTimer) {
    clearTimeout(inst._settingTimer);
    inst._settingTimer = null;
  }
}

function boot(inst, ids, start) {
  inst._ids = (ids || []).slice();
  inst.rebuild(ids || [], start || 0);
  releaseWindow(inst);
}

module.exports = { ROOT, loadLightboxConfig, setupStore, makeLightbox, releaseWindow, boot };
