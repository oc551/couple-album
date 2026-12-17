// 性能探针：store 热路径 / 缓存驱逐。修改前后各跑一次对比。
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
globalThis.wx = { env: { USER_DATA_PATH: '/data' } };
const { createStore, memoryStorage } = require('../utils/store.js');
const { createCache, memoryFs } = require('../utils/cache.js');

function hr() { return process.hrtime.bigint(); }
function ms(a, b) { return (Number(b - a) / 1e6).toFixed(1); }

// 造 50 夹 × 60 张 = 3000 张照片
const store = createStore(memoryStorage());
const albums = [];
for (let a = 0; a < 50; a++) albums.push(store.createAlbum({ title: 'A' + a }));
for (let a = 0; a < 50; a++) {
  const items = [];
  for (let i = 0; i < 60; i++) items.push({ path: '/p/' + a + '-' + i + '.jpg', caption: 'c' + i, thumb: '/t/' + a + '-' + i + '.jpg' });
  store.addPhotos(albums[a].id, items);
}
const ids = store.snapshot().photos.map((p) => p.id);
console.log('dataset: ' + ids.length + ' photos / ' + albums.length + ' albums');

// 1) photoById（灯箱/补传/物化每处都在调）
let t0 = hr();
let sink = 0;
for (let i = 0; i < 20000; i++) sink += store.photoById(ids[i % ids.length]) ? 1 : 0;
let t1 = hr();
console.log('photoById x20000: ' + ms(t0, t1) + 'ms');

// 2) applyRemote：一次拉 500 条照片 change（同步 pull 的常规批）
const changes = ids.slice(0, 500).map((id, i) => ({
  seq: 100000 + i,
  entity: 'photo',
  id: id,
  op: 'upsert',
  payload: { id: id, caption: 'sync' + i, isDeleted: false, tags: [] }
}));
t0 = hr();
store.applyRemote(changes);
t1 = hr();
console.log('applyRemote 500 photo changes: ' + ms(t0, t1) + 'ms');

// 3) rope 刷新：每个夹 diff 一次照片列表
t0 = hr();
for (let round = 0; round < 20; round++) {
  let total = 0;
  store.ropeAlbums().forEach((a) => { total += store.albumPhotos(a.id).length; });
  sink += total;
}
t1 = hr();
console.log('rope refresh x20 (50 albums): ' + ms(t0, t1) + 'ms');

// 4) 缓存驱逐：8000 条旧条目 + 持续 admit 大文件触发 LRU
const fs = memoryFs();
const cache = createCache({ fs: fs, storage: memoryStorage(), root: '/c', getLimit: () => 50 * 1024 * 1024 });
for (let i = 0; i < 8000; i++) {
  const p = '/c/thumb-x' + i + '.jpg';
  fs.writeFake(p, 10 * 1024);
  cache.admit(p, 10 * 1024, 'thumb');
}
t0 = hr();
for (let i = 0; i < 200; i++) {
  const p = '/c/thumb-y' + i + '.jpg';
  fs.writeFake(p, 1024 * 1024);
  cache.admit(p, 1024 * 1024, 'thumb');
}
t1 = hr();
console.log('cache admit+evict x200 (8k entries): ' + ms(t0, t1) + 'ms');
console.log('sink=' + sink);

