const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const { buildApp } = require('../../server/src/app.js');
const { createFakePool, findCalls } = require('./fake-pool.js');

const AUTH = { authorization: 'Bearer tk' };
const CONFIG = { storageRoot: path.join(os.tmpdir(), 'ca-fake-aggregate'), fileSigSecret: 'agg-secret' };

function photoRow(over) {
  return Object.assign({
    id: 'ph-1', album_id: 'al-1', uploader_id: 'u-1', caption: '', taken_at: 1000, place: '', city: '杭州',
    lat: 30, lng: 120, orig_path: '', comp_path: 'comp/ph-1.jpg', thumb_path: 'thumb/ph-1.jpg',
    orig_status: 'pending', width: 10, height: 10, exif: null, tags: [], note: '', favorite: 0,
    is_deleted: 0, deleted_at: null, revision: 1, created_at: 1, updated_at: 2, media: 'image', duration: 0
  }, over || {});
}

test('map footprint returns camelCase cities with signed cover urls', async () => {
  const fake = createFakePool({
    handler: async (sql) => {
      if (sql.indexOf('SELECT p.city, COUNT(*) AS count') === 0) {
        return [[
          { city: '杭州', count: 3, firstAt: 100, lastAt: 300, coverId: 'ph-9' },
          { city: '上海', count: 1, firstAt: 50, lastAt: 50, coverId: null }
        ]];
      }
      return undefined;
    }
  });
  const app = buildApp({ pool: fake.pool, config: CONFIG });
  try {
    const res = await app.inject({ method: 'GET', url: '/api/v1/map/footprint', headers: AUTH });
    assert.equal(res.statusCode, 200, res.body);
    const cities = res.json().cities;
    assert.equal(cities.length, 2);
    assert.deepEqual(Object.keys(cities[0]).sort(), ['city', 'count', 'cover', 'firstAt', 'lastAt']);
    assert.equal(cities[0].city, '杭州');
    assert.equal(cities[0].count, 3);
    assert.equal(cities[0].firstAt, 100);
    assert.equal(cities[0].lastAt, 300);
    assert.match(cities[0].cover, /^\/files\/thumb\/ph-9\?exp=\d+&sig=[0-9a-f]{64}$/);
    assert.equal(cities[1].city, '上海');
    assert.equal(cities[1].cover, null);
    assert.ok(!JSON.stringify(res.json()).includes('thumb_path'), 'raw thumb_path must not leak');
    const sql = findCalls(fake.calls, /SELECT p.city, COUNT\(\*\) AS count/)[0];
    assert.match(sql.sql, /p2\.thumb_path<>''/, 'cover subquery must exclude empty thumbs');
    assert.match(sql.sql, /ORDER BY p2\.taken_at DESC, p2\.id DESC/, 'cover subquery needs stable tie-break');
    assert.deepEqual(sql.args, ['c-1', 'c-1']);
  } finally {
    await app.close();
  }
});

test('stats home returns camelCase recent photos with signed urls', async () => {
  const since = Date.now() - 10 * 86400000;
  const future = new Date(Date.now() + 5 * 86400000);
  const futureDate = future.getFullYear() + '-' + String(future.getMonth() + 1).padStart(2, '0') + '-' + String(future.getDate()).padStart(2, '0');
  const fake = createFakePool({
    handler: async (sql) => {
      if (sql === 'SELECT together_since FROM couples WHERE id=?') return [[{ together_since: since }]];
      if (sql.indexOf('SELECT id, title, DATE_FORMAT(date') === 0) {
        return [[{ id: 'an-1', title: '纪念', date: futureDate, repeat_yearly: 1 }]];
      }
      if (sql.indexOf('SELECT * FROM photos WHERE couple_id=? AND is_deleted=0') === 0) {
        return [[photoRow({ id: 'ph-1', taken_at: 1000 }), photoRow({ id: 'ph-2', taken_at: 900, thumb_path: '', city: '' })]];
      }
      return undefined;
    }
  });
  const app = buildApp({ pool: fake.pool, config: CONFIG });
  try {
    const res = await app.inject({ method: 'GET', url: '/api/v1/stats/home', headers: AUTH });
    assert.equal(res.statusCode, 200, res.body);
    const body = res.json();
    assert.ok(Math.abs(body.days - 10) <= 1, 'days should derive from together_since, got ' + body.days);
    assert.deepEqual(body.anniversary, { id: 'an-1', title: '纪念', date: futureDate, days: 5 });
    assert.equal(body.recent.length, 2);
    const first = body.recent[0];
    assert.equal(first.id, 'ph-1');
    assert.equal(first.takenAt, 1000);
    assert.equal(first.taken_at, undefined);
    assert.equal(first.thumb_path, undefined);
    assert.match(first.remoteUrls.thumb, /^\/files\/thumb\/ph-1\?exp=\d+&sig=[0-9a-f]{64}$/);
    assert.match(first.remoteUrls.comp, /^\/files\/comp\/ph-1\?exp=/);
    assert.equal(body.recent[1].remoteUrls.thumb, undefined, 'empty thumb must not produce a thumb url');
    assert.ok(!JSON.stringify(body.recent[1]).includes('/files/thumb/ph-2'), 'empty thumb url must be absent');
    const sql = findCalls(fake.calls, /SELECT \* FROM photos WHERE couple_id=\? AND is_deleted=0/)[0];
    assert.match(sql.sql, /ORDER BY taken_at DESC, id DESC LIMIT 6$/);
    assert.ok(!JSON.stringify(body).includes('thumb_path'), 'raw thumb_path must not leak');
    assert.ok(!JSON.stringify(body).includes('taken_at'), 'snake_case taken_at must not leak');
  } finally {
    await app.close();
  }
});

test('aggregate endpoints stay empty for unbound users', async () => {
  const fake = createFakePool({ couple: null });
  const app = buildApp({ pool: fake.pool, config: CONFIG });
  try {
    const fp = await app.inject({ method: 'GET', url: '/api/v1/map/footprint', headers: AUTH });
    assert.equal(fp.statusCode, 200);
    assert.deepEqual(fp.json(), { cities: [] });
    const home = await app.inject({ method: 'GET', url: '/api/v1/stats/home', headers: AUTH });
    assert.equal(home.statusCode, 200);
    assert.deepEqual(home.json(), { days: 0, anniversary: null, recent: [] });
  } finally {
    await app.close();
  }
});
