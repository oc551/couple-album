const test = require('node:test');
const assert = require('node:assert/strict');
const { createStore, memoryStorage } = require('../utils/store.js');
const { createUploader } = require('../utils/photo-upload.js');
const { parseCity, placeFromChoose, cityOrCoords } = require('../utils/geo.js');
const { toClientPhoto } = require('../server/src/routes/photos.js');

test('parseCity prefers direct municipalities and keeps autonomous prefecture names', () => {
  assert.equal(parseCity('浙江省杭州市西湖区文三路'), '杭州');
  assert.equal(parseCity('北京市朝阳区望京街道'), '北京');
  assert.equal(parseCity('上海市浦东新区'), '上海');
  assert.equal(parseCity('重庆市渝中区'), '重庆');
  assert.equal(parseCity('云南省大理白族自治州大理市'), '大理白族自治州');
  assert.equal(parseCity('内蒙古自治区锡林郭勒盟'), '锡林郭勒盟');
  assert.equal(parseCity('广东省'), '广东');
  assert.equal(parseCity(''), '');
  assert.equal(parseCity('某个没有行政后缀的地方'), '');
});

test('placeFromChoose derives lat/lng/place/city from a map pick and never fakes coordinates', () => {
  const full = placeFromChoose({ name: '西湖', address: '浙江省杭州市西湖区', latitude: 30.25, longitude: 120.15 });
  assert.deepEqual(full, { lat: 30.25, lng: 120.15, place: '西湖', city: '杭州' });
  const bare = placeFromChoose({ address: '' });
  assert.equal(bare.lat, null);
  assert.equal(bare.lng, null);
  assert.equal(bare.place, '');
  assert.equal(bare.city, '');
});

test('addPhotos persists coordinates and the uploader forwards them to the server meta', async () => {
  const store = createStore(memoryStorage());
  const album = store.createAlbum({ title: '定位' });
  const [photo] = store.addPhotos(album.id, [{ path: '/local/a.jpg', media: 'image', lat: 31.23, lng: 121.47, city: '上海', place: '外滩' }]);
  assert.equal(store.photoById(photo.id).lat, 31.23);
  assert.equal(store.photoById(photo.id).lng, 121.47);
  const calls = [];
  const uploader = createUploader({
    store,
    isLocal: () => true,
    makeComp: async () => '/tmp/comp.jpg',
    uploadPhoto: async (args) => { calls.push(args); }
  });
  const r = await uploader.flush();
  assert.equal(r.uploaded, 1);
  assert.equal(calls[0].meta.lat, 31.23);
  assert.equal(calls[0].meta.lng, 121.47);
  assert.equal(calls[0].meta.city, '上海');
});

test('photos without coordinates stay null instead of borrowing the previous photo location', () => {
  const store = createStore(memoryStorage());
  const album = store.createAlbum({});
  store.addPhotos(album.id, [{ path: '/local/a.jpg', lat: 1.5, lng: 2.5 }]);
  const [plain] = store.addPhotos(album.id, [{ path: '/local/b.jpg' }]);
  assert.equal('lat' in plain, false, 'unlocated photos must not carry a coordinate field');
  assert.equal('lng' in plain, false);
});

test('toClientPhoto keeps sync payload coordinates so the partner device can plot the map', () => {
  const row = {
    id: 'ph-1',
    album_id: 'al-1',
    uploader_id: 'u-1',
    taken_at: 1,
    created_at: 1,
    updated_at: 1,
    lat: '31.230000',
    lng: '121.470000'
  };
  const photo = toClientPhoto(row);
  assert.equal(photo.lat, 31.23);
  assert.equal(photo.lng, 121.47);
  assert.equal(toClientPhoto(Object.assign({}, row, { lat: null, lng: null })).lat, null);
});

test('cityOrCoords groups coordinate-only photos instead of dropping them', () => {
  assert.equal(cityOrCoords({ city: '杭州' }), '杭州');
  assert.equal(cityOrCoords({ lat: 30.123, lng: 120.456 }), '30.12,120.46');
  assert.equal(cityOrCoords({}), '');
});
