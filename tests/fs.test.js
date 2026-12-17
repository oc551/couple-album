const test = require('node:test');
const assert = require('node:assert');
const { extOf, photoDir, isOwnPhoto, setPhotoRoot, THUMB_MAX, THUMB_QUALITY } = require('../utils/fs.js');

test('extOf preserves media extensions and defaults jpg', () => {
  assert.strictEqual(extOf('/tmp/a.MP4'), 'mp4');
  assert.strictEqual(extOf('/tmp/a.gif'), 'gif');
  assert.strictEqual(extOf('/tmp/a.jpeg'), 'jpeg');
  assert.strictEqual(extOf('/tmp/a.webp'), 'webp');
  assert.strictEqual(extOf('/tmp/noext'), 'jpg');
});

test('thumbnail config is 960px at quality 0.9', () => {
  assert.strictEqual(THUMB_MAX, 960);
  assert.strictEqual(THUMB_QUALITY, 0.9);
});

test('photo root can be redirected to a temporary directory', () => {
  setPhotoRoot('/tmp/couple-test-photos');
  assert.strictEqual(photoDir(), '/tmp/couple-test-photos');
  setPhotoRoot('');
});

test('isOwnPhoto only claims ca-photos files, not cache copies', () => {
  setPhotoRoot('/tmp/couple-test-photos');
  assert.strictEqual(isOwnPhoto('/tmp/couple-test-photos/a.jpg'), true);
  assert.strictEqual(isOwnPhoto('/tmp/ca-cache/comp-a.jpg'), false);
  assert.strictEqual(isOwnPhoto(''), false);
  assert.strictEqual(isOwnPhoto(null), false);
  setPhotoRoot('');
});

const { createFs, COMP_MAX, COMP_QUALITY, makeComp, removePhotoFiles } = require('../utils/fs.js');

test('comp config remains 1920px at quality 0.8', () => {
  assert.strictEqual(COMP_MAX, 1920);
  assert.strictEqual(COMP_QUALITY, 0.8);
  assert.strictEqual(typeof makeComp, 'function');
});

test('createFs makeThumbs renders 320/480/960 through injected deps', async () => {
  const calls = [];
  const f = createFs({
    root: 'web-photos',
    resize: async (src, max, quality) => { calls.push(['resize', max, quality]); return 'h' + max; },
    persist: async (handle, ext) => { calls.push(['persist', handle, ext]); return 'web-photos/' + handle + '.' + ext; },
    info: async () => ({ width: 1, height: 1 }),
    remove: async () => {},
    isOwn: () => true
  });
  const thumbs = await f.makeThumbs('src.jpg');
  assert.deepStrictEqual(thumbs, {
    thumb320: 'web-photos/h320.jpg',
    thumb480: 'web-photos/h480.jpg',
    thumb: 'web-photos/h960.jpg'
  });
  assert.deepStrictEqual(calls.map((c) => c[1]), [320, 'h320', 480, 'h480', 960, 'h960']);
});

test('createFs makeThumbs full:false skips the 960 re-encode', async () => {
  const resized = [];
  const f = createFs({
    root: 'web-photos',
    resize: async (src, max) => { resized.push(max); return 'h' + max; },
    persist: async (handle, ext) => 'web-photos/' + handle + '.' + ext,
    info: async () => ({ width: 1, height: 1 }),
    remove: async () => {},
    isOwn: () => true
  });
  const thumbs = await f.makeThumbs('src.jpg', { full: false });
  assert.deepStrictEqual(thumbs, {
    thumb320: 'web-photos/h320.jpg',
    thumb480: 'web-photos/h480.jpg'
  });
  assert.deepStrictEqual(resized, [320, 480]);
});

test('createFs routes every operation through injected deps and never touches wx', async () => {
  const calls = [];
  const deps = {
    root: 'web-photos',
    resize: async (src, max, quality) => { calls.push(['resize', src, max, quality]); return 'handle:thumb'; },
    persist: async (handle, ext) => { calls.push(['persist', handle, ext]); return 'web-photos/' + ext + '-1'; },
    info: async (src) => { calls.push(['info', src]); return { width: 2400, height: 1600 }; },
    remove: async (paths) => { calls.push(['remove', paths.join('|')]); },
    isOwn: (p) => typeof p === 'string' && p.indexOf('web-photos/') === 0
  };
  const f = createFs(deps);
  assert.strictEqual(await f.makeThumb('src.jpg'), 'web-photos/jpg-1', 'thumb persisted through deps');
  assert.deepStrictEqual(calls[0], ['resize', 'src.jpg', THUMB_MAX, THUMB_QUALITY], 'thumb uses the shared 960/0.9 spec');
  const comp = await f.makeCompTemp('src.jpg');
  assert.strictEqual(typeof comp, 'string', 'comp MUST be a string handle: createUploader passes it straight into uploadPhoto({compPath})');
  assert.strictEqual(comp, 'handle:thumb');
  // brief 原稿写 calls[1]，但 makeThumb 的 persist 占了 calls[1]，comp 的 resize 实为 calls[2]（实跑确诊）。
  assert.deepStrictEqual(calls[1], ['persist', 'handle:thumb', 'jpg'], 'thumb handle persisted with the source extension');
  assert.deepStrictEqual(calls[2], ['resize', 'src.jpg', COMP_MAX, COMP_QUALITY], 'comp uses the shared 1920/0.8 spec');
  const persistedComp = await f.makeComp('src.jpg');
  assert.strictEqual(persistedComp, 'web-photos/jpg-1', 'persisted comp routed through resize+persist');
  assert.deepStrictEqual(calls[calls.length - 2], ['resize', 'src.jpg', COMP_MAX, COMP_QUALITY], 'makeComp uses 1920/0.8');
  assert.deepStrictEqual(calls[calls.length - 1], ['persist', 'handle:thumb', 'jpg'], 'makeComp persists the resized handle');
  assert.deepStrictEqual(await f.imageInfo('src.jpg'), { width: 2400, height: 1600 });
  assert.strictEqual(f.isOwnPhoto('web-photos/jpg-1'), true);
  assert.strictEqual(f.isOwnPhoto('/other/x.jpg'), false);
  const persisted = await f.persistPhoto('blob:source');
  assert.strictEqual(persisted, 'web-photos/jpg-1');
  assert.deepStrictEqual(calls.find((c) => c[0] === 'persist' && c[1] === 'blob:source'), ['persist', 'blob:source', 'jpg'], 'persistPhoto passes the SOURCE handle, not a null-blob object');
  await f.removePhotoFiles({
    path: 'web-photos/jpg-1',
    thumb320: 'web-photos/jpg-320',
    thumb480: 'web-photos/jpg-480',
    thumb: 'web-photos/jpg-2',
    compPath: 'web-photos/jpg-3'
  });
  assert.ok(calls.some((c) => c[0] === 'remove'), 'remove routed through deps');
  assert.deepStrictEqual(calls[calls.length - 1], ['remove', 'web-photos/jpg-1|web-photos/jpg-320|web-photos/jpg-480|web-photos/jpg-2|web-photos/jpg-3'], 'remove carries original, three thumbs and comp');
  assert.strictEqual(f.photoDir(), 'web-photos', 'photoDir comes from the injected root');
  assert.strictEqual(f.extOf('/x/a.PNG'), 'png', 'extOf is the shared mp helper, not a second copy');
  assert.strictEqual(typeof globalThis.wx, 'undefined', 'injected arm must not need wx at all');
});

// 语义差异（故意）：mp 版 makeThumb 失败回退返回 srcPath；注入版必须响亮抛出（AGENTS.md 禁静默吞错），web 壳负责可见文案。
test('createFs failure arm: resize rejection surfaces, not silently swallowed', async () => {
  const f = createFs({
    root: 'r', resize: async () => { throw new Error('canvas-failed'); },
    persist: async () => 'x', info: async () => ({ width: 0, height: 0 }),
    remove: async () => {}, isOwn: () => false
  });
  await assert.rejects(() => f.makeCompTemp('src.jpg'), /canvas-failed/, 'must reject, not resolve empty');
  await assert.rejects(() => f.makeThumb('src.jpg'), /canvas-failed/, 'injected makeThumb must NOT fall back to srcPath like the mp arm');
});

test('createFs rejects incomplete deps and skips remove for foreign paths', async () => {
  assert.throws(() => createFs({}), /requires resize\/persist\/info\/remove\/isOwn/, 'missing deps must throw, not yield a half-wired fs');
  assert.throws(() => createFs(), /requires resize\/persist\/info\/remove\/isOwn/, 'no deps at all must throw');
  const removed = [];
  const f = createFs({
    root: 'web-photos',
    resize: async () => 'h', persist: async () => 'web-photos/x.jpg',
    info: async () => ({ width: 1, height: 1 }),
    remove: async (paths) => { removed.push(paths.join('|')); },
    isOwn: (p) => typeof p === 'string' && p.indexOf('web-photos/') === 0
  });
  await f.removePhotoFiles({ path: 'https://cdn.example/remote.jpg', thumb: 'web-photos/own.jpg' });
  assert.deepStrictEqual(removed, ['web-photos/own.jpg'], 'only own files are deleted, remote copies untouched');
  await f.removePhotoFiles({ path: 'https://cdn.example/a.jpg', thumb: 'https://cdn.example/b.jpg' });
  assert.strictEqual(removed.length, 1, 'no remove call when nothing is own');
});