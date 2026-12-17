const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createStore, memoryStorage } = require('../utils/store.js');

const ROOT = path.join(__dirname, '..');

function loadFootprintPage() {
  const prevPage = global.Page;
  const prevGetApp = global.getApp;
  let captured = null;
  global.Page = (cfg) => { captured = cfg; };
  global.getApp = () => ({ globalData: {} });
  try {
    delete require.cache[require.resolve(path.join(ROOT, 'pages/footprint/footprint.js'))];
    require(path.join(ROOT, 'pages/footprint/footprint.js'));
  } finally {
    global.Page = prevPage;
    global.getApp = prevGetApp;
  }
  assert.ok(captured, 'footprint page must register');
  return captured;
}

test('footprint direct entry shows a coming-soon notice instead of the dev placeholder copy', () => {
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/footprint/footprint.wxml'), 'utf8');
  const json = JSON.parse(fs.readFileSync(path.join(ROOT, 'pages/footprint/footprint.json'), 'utf8'));
  assert.match(wxml, /足迹功能即将上线/, 'direct entry must explain the feature is not live yet');
  assert.match(wxml, /敬请期待/);
  assert.match(wxml, /aria-disabled="true"/, 'coming-soon badge must read as disabled');
  assert.doesNotMatch(wxml, /自动定位尚未接入/, 'development placeholder copy must be gone');
  assert.doesNotMatch(wxml, /<map\b/, 'disabled footprint page must not mount the live map');
  assert.match(json.usingComponents['bg-layer'], /bg-layer$/);
  assert.match(json.usingComponents['sync-banner'], /sync-banner$/);
});

test('footprint keeps geo data and city markers computed for the future map', () => {
  const cfg = loadFootprintPage();
  const store = createStore(memoryStorage(), { legacyBgMigration: null });
  const album = store.createAlbum({ title: '地图' });
  store.addPhotos(album.id, [
    { path: '/a.jpg', thumb: '/a.jpg', takenAt: new Date(2026, 4, 1).getTime(), city: '示例市', place: '示例栈桥', lat: 12.34, lng: 56.78 },
    { path: '/b.jpg', thumb: '/b.jpg', takenAt: new Date(2026, 4, 2).getTime(), city: '示例市', place: '示例海滩' },
    { path: '/c.jpg', thumb: '/c.jpg', takenAt: new Date(2026, 4, 3).getTime(), city: '上海', place: '外滩', lat: 31.23, lng: 121.47 }
  ]);
  const inst = {
    data: JSON.parse(JSON.stringify(cfg.data)),
    store,
    setData(patch) { Object.assign(this.data, patch); }
  };
  cfg.refresh.call(inst);
  assert.deepStrictEqual(inst.data.groups.map((g) => [g.city, g.count]), [['示例市', 2], ['上海', 1]]);
  const sampleCity = inst.data.groups.find((g) => g.city === '示例市');
  assert.equal(sampleCity.cover, '/b.jpg', 'city cover is the latest photo in that city');
  assert.equal(sampleCity.lat, 12.34);
  assert.equal(sampleCity.lng, 56.78);
  assert.equal(inst.data.markers.length, 2, 'each city with coordinates yields a marker');
  assert.equal(inst.data.markers[0].latitude, 12.34);
  assert.equal(inst.data.markers[1].latitude, 31.23);
  assert.match(inst.data.markers[0].callout.content, /示例市 · 2/);
  assert.equal(typeof inst.data.latitude, 'number');
  assert.equal(typeof inst.data.longitude, 'number');
});
