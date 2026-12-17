const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const { createLightboxGestures } = require('../components/lightbox/lightbox-gestures.js');
const { createLightboxActions } = require('../components/lightbox/lightbox-actions.js');
const { decoratePhoto } = require('../utils/lightbox-view.js');
const { createViewCache } = require('../utils/view-cache.js');
const { getStore } = require('../utils/store.js');

function withGlobals(patch, fn) {
  const prev = {};
  Object.keys(patch).forEach((k) => { prev[k] = global[k]; });
  Object.keys(patch).forEach((k) => { global[k] = patch[k]; });
  try {
    return fn();
  } finally {
    Object.keys(patch).forEach((k) => {
      if (prev[k] === undefined) delete global[k];
      else global[k] = prev[k];
    });
  }
}

function loadLightboxComponent() {
  const prev = global.Component;
  let captured = null;
  global.Component = (cfg) => { captured = cfg; };
  try {
    delete require.cache[require.resolve(path.join(ROOT, 'components/lightbox/lightbox.js'))];
    require(path.join(ROOT, 'components/lightbox/lightbox.js'));
  } finally {
    global.Component = prev;
  }
  assert.ok(captured, 'lightbox component must register');
  return captured;
}

function makeStorePhoto(id, extra) {
  return Object.assign({ path: '/x/' + id + '.jpg', thumb: '/t/' + id + '.jpg' }, extra || {});
}

test('ensureCurrentComp fetches the comp for GIF photos as well as image and video', () => {
  const calls = [];
  withGlobals({ getApp: () => ({ globalData: { ensureComp: (id) => calls.push(id) } }) }, () => {
    const gestures = createLightboxGestures();
    gestures.ensureCurrentComp.call({}, { id: 'gif-1', media: 'gif', remoteUrls: { comp: '/files/comp/gif-1.gif' } });
    gestures.ensureCurrentComp.call({}, { id: 'img-1', media: 'image', remoteUrls: { comp: '/files/comp/img-1.jpg' } });
    gestures.ensureCurrentComp.call({}, { id: 'mp4-1', media: 'video', remoteUrls: { comp: '/files/comp/mp4-1.mp4' } });
    gestures.ensureCurrentComp.call({}, { id: 'local-1', media: 'gif', path: '/own/a.gif' });
  });
  assert.deepStrictEqual(calls, ['gif-1', 'img-1', 'mp4-1'], 'remote GIF comp must download on demand like image/video');
});

test('lightbox actions ignore taps while the current photo is not ready', () => {
  const actions = createLightboxActions();
  const inst = {
    data: { current: null, draft: { caption: '', takenAt: '', place: '' }, showMeta: true, commentBody: '', tagInput: '' },
    setData(patch, cb) { Object.assign(this.data, patch); if (cb) cb(); }
  };
  const evt = { currentTarget: { dataset: { id: 'cm-1', tag: 't' } }, detail: { value: 'x' } };
  for (const name of ['like', 'favorite', 'toggleMeta', 'saveMeta', 'addTag', 'removeTag', 'sendComment', 'save', 'remove']) {
    assert.doesNotThrow(() => actions[name].call(inst, evt), name + ' must no-op without a current photo');
  }
});

test('lightbox saveMeta keeps the original time-of-day when only other fields change', () => {
  const store = getStore();
  store.resetAll();
  store.setMeta({ sound: false });
  const album = store.createAlbum({ title: '测试' });
  const timestamp = new Date(2026, 4, 2, 10, 20).getTime();
  const [photo] = store.addPhotos(album.id, [makeStorePhoto('p1', { caption: '旧标题', place: '旧地点', takenAt: timestamp })]);
  const actions = createLightboxActions();
  const inst = {
    data: { current: store.photoById(photo.id), draft: { caption: '', takenAt: '', place: '' }, showMeta: false, commentBody: '', tagInput: '' },
    setData(patch, cb) { Object.assign(this.data, patch); if (cb) cb(); }
  };
  actions.toggleMeta.call(inst);
  assert.equal(inst.data.draft.takenAt, '2026-05-02');
  actions.onDraft.call(inst, { currentTarget: { dataset: { field: 'caption' } }, detail: { value: '新标题' } });
  actions.saveMeta.call(inst);
  const saved = store.photoById(photo.id);
  assert.equal(saved.caption, '新标题');
  assert.equal(saved.place, '旧地点');
  assert.equal(saved.takenAt, timestamp, 'editing caption must not truncate takenAt to midnight');
});

test('lightbox saveMeta writes a new timestamp when the date picker changes the day', () => {
  const store = getStore();
  store.resetAll();
  store.setMeta({ sound: false });
  const album = store.createAlbum({ title: '测试' });
  const timestamp = new Date(2026, 4, 2, 10, 20).getTime();
  const [photo] = store.addPhotos(album.id, [makeStorePhoto('p2', { caption: '标题', place: '', takenAt: timestamp })]);
  const actions = createLightboxActions();
  const inst = {
    data: { current: store.photoById(photo.id), draft: { caption: '', takenAt: '', place: '' }, showMeta: false, commentBody: '', tagInput: '' },
    setData(patch, cb) { Object.assign(this.data, patch); if (cb) cb(); }
  };
  actions.toggleMeta.call(inst);
  actions.onDraft.call(inst, { currentTarget: { dataset: { field: 'takenAt' } }, detail: { value: '2026-06-03' } });
  actions.saveMeta.call(inst);
  assert.equal(store.photoById(photo.id).takenAt, new Date(2026, 5, 3).getTime());
});

test('switching photos resets stale meta/comment drafts instead of applying them to the next photo', () => {
  const store = getStore();
  store.resetAll();
  store.setMeta({ sound: false });
  const album = store.createAlbum({ title: '测试' });
  const [pa, pb] = store.addPhotos(album.id, [
    makeStorePhoto('pa', { caption: 'capA', place: 'placeA', takenAt: new Date(2026, 4, 2, 10, 20).getTime() }),
    makeStorePhoto('pb', { caption: 'capB', place: 'placeB', takenAt: new Date(2026, 4, 3, 9, 0).getTime() })
  ]);
  withGlobals({ getApp: () => ({ globalData: { ensureComp() {} } }) }, () => {
    const cfg = loadLightboxComponent();
    const inst = {
      data: Object.assign({}, cfg.data),
      setData(patch, cb) { Object.assign(this.data, patch); if (cb) cb(); },
      triggerEvent() {},
      _attached: true,
      _entryStarted: true,
      _viewCache: createViewCache(decoratePhoto),
      _ids: [pa.id, pb.id],
      _flipAnim: null,
      _clock: null
    };
    Object.assign(inst, cfg.methods);
    inst.rebuild(inst._ids, 0);
    assert.equal(inst.data.current.id, pa.id);
    inst.data.showMeta = true;
    inst.data.showComments = true;
    inst.data.commentBody = '写给 A 的评论';
    inst.data.tagInput = '海边';
    inst.data.draft = { caption: 'capA', takenAt: '2026-05-02', place: 'placeA' };
    inst._place = { lat: 30, lng: 120 };
    inst._settingWindow = false;
    const slotB = inst.data.slots.findIndex((s) => s.globalIndex === 1);
    assert.ok(slotB >= 0, 'second photo must be in the swiper window');
    inst.onSwiper({ detail: { current: slotB } });
    assert.equal(inst.data.current.id, pb.id);
    assert.equal(inst.data.showMeta, false, 'meta drawer must close when the photo changes');
    assert.equal(inst.data.showComments, false, 'comment drawer must close when the photo changes');
    assert.equal(inst.data.commentBody, '', 'half-typed comment must not leak to the next photo');
    assert.equal(inst.data.tagInput, '', 'half-typed tag must not leak to the next photo');
    assert.equal(inst.data.draft.caption, '', 'stale meta draft must not survive the photo change');
    assert.equal(inst._place, null);
  });
});

test('lightbox close returns cleanly when the current photo is not ready yet', () => {
  const store = getStore();
  store.resetAll();
  const cfg = loadLightboxComponent();
  const events = [];
  const inst = {
    data: {
      sourceRect: { left: 0, top: 0, width: 100, height: 100 },
      sourceId: 'p1',
      current: null,
      playingId: '',
      entryStyle: 'transform:translate3d(0,0,0) scale(.5);opacity:0;',
      veilOpacity: 0,
      chromeOpacity: 0
    },
    setData(patch, cb) { Object.assign(this.data, patch); if (cb) cb(); },
    triggerEvent(name, detail) { events.push({ name, detail }); },
    _clock: null,
    _flipAnim: null,
    _attached: true
  };
  Object.assign(inst, cfg.methods);
  assert.doesNotThrow(() => inst.close());
  assert.equal(events.length, 1);
  assert.equal(events[0].name, 'close');
  assert.equal(inst.data.entryStyle, '', 'closing without a current photo must clear leftover entry styles');
});
