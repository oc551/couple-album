const test = require('node:test');
const assert = require('node:assert');
const { kindFromPath, oversize, VIDEO_LIMIT, GIF_LIMIT } = require('../utils/media.js');
const { createMaterializer } = require('../utils/materialize.js');
const { createCache, memoryFs } = require('../utils/cache.js');
const { createStore, memoryStorage } = require('../utils/store.js');

test('kindFromPath classifies image/gif/video case-insensitively', () => {
  assert.strictEqual(kindFromPath('/a.JPG'), 'image');
  assert.strictEqual(kindFromPath('/a.png'), 'image');
  assert.strictEqual(kindFromPath('/a.gif'), 'gif');
  assert.strictEqual(kindFromPath('/a.GIF'), 'gif');
  assert.strictEqual(kindFromPath('/a.mp4'), 'video');
  assert.strictEqual(kindFromPath('/a.MOV'), 'video');
  assert.strictEqual(kindFromPath('/a.webm'), 'video');
});

test('oversize rejects only video over 50MB and gif over 8MB', () => {
  assert.strictEqual(VIDEO_LIMIT, 50 * 1024 * 1024);
  assert.strictEqual(GIF_LIMIT, 8 * 1024 * 1024);
  assert.strictEqual(oversize('video', VIDEO_LIMIT), false);
  assert.strictEqual(oversize('video', VIDEO_LIMIT + 1), true);
  assert.strictEqual(oversize('gif', GIF_LIMIT), false);
  assert.strictEqual(oversize('gif', GIF_LIMIT + 1), true);
  assert.strictEqual(oversize('image', VIDEO_LIMIT * 2), false);
  assert.strictEqual(oversize('video', undefined), false);
});

test('materialize keeps gif/mp4 extensions in the cache', async () => {
  const mem = memoryFs();
  mem.writeFake('/tmp/source', 100);
  const cache = createCache({ fs: mem, storage: memoryStorage(), root: '/cache', getLimit: () => 50 * 1024 * 1024 });
  const store = createStore(memoryStorage());
  const materializer = createMaterializer({
    store,
    cache,
    fs: mem,
    download: async () => '/tmp/source',
    absUrl: (u) => u,
    isLocal: () => false
  });
  async function run(id, media, compExt) {
    const out = await materializer.materialize([
      {
        seq: 1,
        entity: 'photo',
        id: id,
        op: 'upsert',
        payload: { id: id, media: media, compExt: compExt, hasComp: true, hasThumb: true, path: '', thumb: '', remoteUrls: { comp: '/files/comp/' + id, thumb: '/files/thumb/' + id } }
      }
    ]);
    store.applyRemote(out);
    await materializer.ensureComp(id);
    return store.photoById(id);
  }
  const gif = await run('ph-g', 'gif', 'gif');
  assert.ok(gif.thumb.endsWith('/thumb-ph-g.jpg'), gif.thumb);
  assert.ok(gif.path.endsWith('/comp-ph-g.gif'), gif.path);
  const mp4 = await run('ph-v', 'video', 'mp4');
  assert.ok(mp4.path.endsWith('/comp-ph-v.mp4'), mp4.path);
  const jpg = await run('ph-i', 'image', 'jpg');
  assert.ok(jpg.path.endsWith('/comp-ph-i.jpg'), jpg.path);
});

// ---- mp 默认接缝守卫：pickAndPersist / play 的对外行为必须逐字不变 ----
const sound = require('../utils/sound.js');

function mpStub(opts) {
  const o = opts || {};
  const calls = [];
  const toasts = [];
  const contexts = [];
  const api = {
    chooseMedia(options) {
      calls.push('chooseMedia');
      api.chooseOptions = options;
      if (o.chooseFail) { options.fail(o.chooseFail); return; }
      options.success({ tempFiles: o.tempFiles || [] });
    },
    showLoading(options) { calls.push('showLoading:' + options.title); },
    hideLoading() { calls.push('hideLoading'); },
    showToast(options) { calls.push('showToast'); toasts.push(options); },
    createInnerAudioContext() {
      if (o.audioThrow) throw new Error('audio-unavailable');
      const ctx = {
        src: '', volume: null, events: [], errorHandlers: [],
        onError(handler) { this.errorHandlers.push(handler); },
        emitError(error) { this.errorHandlers.forEach((handler) => handler(error)); },
        stop() { this.events.push('stop'); },
        play() { this.events.push('play'); }
      };
      contexts.push(ctx);
      return ctx;
    },
    env: { USER_DATA_PATH: '/tmp/mp-user' }
  };
  return { api: api, calls: calls, toasts: toasts, contexts: contexts };
}

function fsStub(opts) {
  const o = opts || {};
  const persisted = [];
  const thumbed = [];
  const informed = [];
  const comped = [];
  const stub = {
    persisted: persisted, thumbed: thumbed, informed: informed, comped: comped,
    persistPhoto(p) {
      if (o.persistThrow) throw new Error('disk-full');
      persisted.push(p);
      return 'persisted:' + p;
    },
    makeThumb(p) { thumbed.push(p); return Promise.resolve('thumb:' + p); },
    imageInfo(p) { informed.push(p); return Promise.resolve({ width: 640, height: 480 }); }
  };
  if (o.comp) {
    stub.makeComp = (p) => {
      comped.push(p);
      if (o.compThrow) return Promise.reject(new Error('comp-failed'));
      if (o.compEmpty) return Promise.resolve('');
      return Promise.resolve('comp:' + p);
    };
  }
  return stub;
}

async function withMp(stub, fakeFs, fn) {
  const prevWx = global.wx;
  global.wx = stub.api;
  const resolved = require.resolve('../utils/fs.js');
  const prevMod = require.cache[resolved];
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports: fakeFs };
  try {
    return await fn();
  } finally {
    if (prevWx === undefined) delete global.wx; else global.wx = prevWx;
    if (prevMod) require.cache[resolved] = prevMod; else delete require.cache[resolved];
  }
}

test('mp pickAndPersist still returns the items array with the legacy shape and chooseMedia options', async () => {
  const stub = mpStub({ tempFiles: [
    { tempFilePath: '/tmp/a.jpg', size: 100, fileType: 'image' },
    { tempFilePath: '/tmp/b.mp4', size: 200, fileType: 'video', thumbTempFilePath: '/tmp/b-poster.jpg', width: 1920, height: 1080, duration: 12 }
  ] });
  const fakeFs = fsStub();
  await withMp(stub, fakeFs, async () => {
    const items = await require('../utils/media.js').pickAndPersist(3);
    assert.ok(Array.isArray(items), '对外仍是数组，不是 {items,skipped}');
    assert.deepStrictEqual(items, [
      { path: 'persisted:/tmp/a.jpg', thumb: 'thumb:persisted:/tmp/a.jpg', width: 640, height: 480, media: 'image', duration: 0 },
      { path: 'persisted:/tmp/b.mp4', thumb: 'persisted:/tmp/b-poster.jpg', width: 1920, height: 1080, media: 'video', duration: 12 }
    ], 'item 内容逐字不变');
    const opt = stub.api.chooseOptions;
    assert.deepStrictEqual(
      { count: opt.count, mediaType: opt.mediaType, sourceType: opt.sourceType, sizeType: opt.sizeType, maxDuration: opt.maxDuration, camera: opt.camera },
      { count: 3, mediaType: ['image', 'video'], sourceType: ['album', 'camera'], sizeType: ['original'], maxDuration: 60, camera: 'back' },
      'chooseMedia 参数逐字不变'
    );
    assert.deepStrictEqual(fakeFs.persisted, ['/tmp/a.jpg', '/tmp/b.mp4', '/tmp/b-poster.jpg'], '视频海报也落盘');
    assert.deepStrictEqual(fakeFs.thumbed, ['persisted:/tmp/a.jpg'], '只有静图走 makeThumb');
    assert.deepStrictEqual(fakeFs.informed, ['persisted:/tmp/a.jpg'], 'imageInfo 读落盘后的路径');
    assert.deepStrictEqual(stub.calls, ['chooseMedia', 'showLoading:处理中…', 'hideLoading'], 'loading 时机不变，无跳过则无 toast');
    assert.deepStrictEqual(stub.toasts, [], '没有跳过就没有 toast');
  });
});

test('mp pickAndPersist stores 320/480 variants when makeThumbs is available', async () => {
  const stub = mpStub({ tempFiles: [{ tempFilePath: '/tmp/a.jpg', size: 100, fileType: 'image' }] });
  const fakeFs = fsStub();
  fakeFs.makeThumbs = async (p) => ({ thumb: 't960:' + p, thumb320: 't320:' + p, thumb480: 't480:' + p });
  await withMp(stub, fakeFs, async () => {
    const items = await require('../utils/media.js').pickAndPersist(1);
    assert.strictEqual(items[0].thumb, 't960:persisted:/tmp/a.jpg');
    assert.strictEqual(items[0].thumb320, 't320:persisted:/tmp/a.jpg');
    assert.strictEqual(items[0].thumb480, 't480:persisted:/tmp/a.jpg');
    assert.deepStrictEqual(fakeFs.thumbed, [], 'makeThumbs replaces the single-spec makeThumb call');
  });
});

test('mp pickAndPersist persists an image comp when makeComp is available', async () => {
  const stub = mpStub({ tempFiles: [
    { tempFilePath: '/tmp/a.jpg', size: 100, fileType: 'image' },
    { tempFilePath: '/tmp/b.gif', size: 100, fileType: 'image' },
    { tempFilePath: '/tmp/c.mp4', size: 200, fileType: 'video', thumbTempFilePath: '/tmp/c-poster.jpg' }
  ] });
  const fakeFs = fsStub({ comp: true });
  await withMp(stub, fakeFs, async () => {
    const items = await require('../utils/media.js').pickAndPersist(9);
    assert.strictEqual(items[0].compPath, 'comp:persisted:/tmp/a.jpg', 'static image keeps a persisted comp');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(items[1], 'compPath'), false, 'gif keeps the animated original path');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(items[2], 'compPath'), false, 'video keeps the original path');
    assert.deepStrictEqual(fakeFs.comped, ['persisted:/tmp/a.jpg'], 'only static images generate comp');
  });
});

test('mp pickAndPersist falls back without compPath when comp generation fails', async () => {
  const stub = mpStub({ tempFiles: [{ tempFilePath: '/tmp/a.jpg', size: 100, fileType: 'image' }] });
  const fakeFs = fsStub({ comp: true, compThrow: true });
  await withMp(stub, fakeFs, async () => {
    const items = await require('../utils/media.js').pickAndPersist(1);
    assert.strictEqual(items.length, 1);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(items[0], 'compPath'), false);
    assert.strictEqual(items[0].thumb, 'thumb:persisted:/tmp/a.jpg', 'thumb remains usable');
  });
});

test('mp pickAndPersist defaults count to 9 and a posterless video uses its own path as thumb', async () => {
  const stub = mpStub({ tempFiles: [{ tempFilePath: '/tmp/c.mp4', size: 200, fileType: 'video' }] });
  await withMp(stub, fsStub(), async () => {
    const items = await require('../utils/media.js').pickAndPersist();
    assert.strictEqual(stub.api.chooseOptions.count, 9, 'count 缺省仍是 9');
    assert.deepStrictEqual(items, [
      { path: 'persisted:/tmp/c.mp4', thumb: 'persisted:/tmp/c.mp4', width: 0, height: 0, media: 'video', duration: 0 }
    ], '无海报时 thumb 回退自身路径，宽高时长缺省 0');
  });
});

test('mp user cancel resolves an empty array with no loading and no toast', async () => {
  const stub = mpStub({ chooseFail: { errMsg: 'chooseMedia:fail cancel' } });
  await withMp(stub, fsStub(), async () => {
    const items = await require('../utils/media.js').pickAndPersist(9);
    assert.deepStrictEqual(items, [], '取消是 resolve 空数组，不是 reject');
    assert.deepStrictEqual(stub.calls, ['chooseMedia'], '取消不 showLoading/hideLoading');
    assert.deepStrictEqual(stub.toasts, [], '取消不是错误，不 toast');
  });
});

test('mp oversize skips keep the exact legacy toast text, order and loading timing', async () => {
  const stub = mpStub({ tempFiles: [
    { tempFilePath: '/tmp/v.mp4', size: VIDEO_LIMIT + 1, fileType: 'video' },
    { tempFilePath: '/tmp/g.gif', size: GIF_LIMIT + 1, fileType: 'image' },
    { tempFilePath: '/tmp/big.jpg', size: 999 * 1024 * 1024, fileType: 'image' }
  ] });
  await withMp(stub, fsStub(), async () => {
    const items = await require('../utils/media.js').pickAndPersist(9);
    assert.deepStrictEqual(items.map((i) => i.path), ['persisted:/tmp/big.jpg'], '超限视频/GIF 跳过，图片无上限');
    assert.deepStrictEqual(stub.toasts, [{ title: '已跳过超限的视频、GIF（视频≤50MB / GIF≤8MB）', icon: 'none' }], '文案逐字不变');
    assert.deepStrictEqual(stub.calls, ['chooseMedia', 'showLoading:处理中…', 'hideLoading', 'showToast'], '先 hideLoading 再 toast');
  });
});

test('mp single-kind and repeated oversize skips keep the legacy parenthetical', async () => {
  const one = mpStub({ tempFiles: [{ tempFilePath: '/tmp/v.mp4', size: VIDEO_LIMIT + 1, fileType: 'video' }] });
  await withMp(one, fsStub(), async () => {
    const items = await require('../utils/media.js').pickAndPersist(9);
    assert.deepStrictEqual(items, [], '唯一一项被跳过');
    assert.deepStrictEqual(one.toasts, [{ title: '已跳过超限的视频（视频≤50MB / GIF≤8MB）', icon: 'none' }], '单种类也保留完整上限括注');
  });
  const many = mpStub({ tempFiles: [
    { tempFilePath: '/tmp/v1.mp4', size: VIDEO_LIMIT + 1, fileType: 'video' },
    { tempFilePath: '/tmp/v2.mp4', size: VIDEO_LIMIT + 2, fileType: 'video' }
  ] });
  await withMp(many, fsStub(), async () => {
    await require('../utils/media.js').pickAndPersist(9);
    assert.deepStrictEqual(many.toasts, [{ title: '已跳过超限的视频、视频（视频≤50MB / GIF≤8MB）', icon: 'none' }], '重复种类不去重（与现状一致）');
  });
});

test('mp failure path hides loading and rejects with the original error (no silent swallow)', async () => {
  const stub = mpStub({ tempFiles: [{ tempFilePath: '/tmp/a.jpg', size: 1, fileType: 'image' }] });
  await withMp(stub, fsStub({ persistThrow: true }), async () => {
    await assert.rejects(() => require('../utils/media.js').pickAndPersist(9), /disk-full/, '落盘失败必须 reject');
    assert.deepStrictEqual(stub.calls, ['chooseMedia', 'showLoading:处理中…', 'hideLoading'], '异常路径同样 hideLoading');
    assert.deepStrictEqual(stub.toasts, [], '错误交给页面 catch 出文案，不在这里吞掉');
  });
});

test('mp non-cancel choose failure rejects and preserves errMsg for the page toast', async () => {
  const stub = mpStub({ chooseFail: { errMsg: 'chooseMedia:fail auth deny' } });
  await withMp(stub, fsStub(), async () => {
    let caught = null;
    try { await require('../utils/media.js').pickAndPersist(9); } catch (e) { caught = e; }
    assert.ok(caught, '非取消失败必须 reject');
    assert.strictEqual(caught.errMsg, 'chooseMedia:fail auth deny', '页面 catch 读 e.errMsg，必须保留');
    assert.strictEqual(caught.message, 'chooseMedia:fail auth deny', 'e.message 回退臂也保留原文案');
    assert.deepStrictEqual(stub.calls, ['chooseMedia'], 'choose 失败不 showLoading');
  });
});

test('mp pickerDeps keep the full allow list and the existing named limits (image uncapped)', () => {
  const deps = require('../utils/platform/mp.js').pickerDeps();
  assert.strictEqual(deps.release, undefined, 'mp keeps its existing source ownership');
  assert.deepStrictEqual(deps.allow, ['image', 'gif', 'video'], 'mp 仍支持三种媒体');
  assert.deepStrictEqual(deps.limits, { videoMaxBytes: VIDEO_LIMIT, gifMaxBytes: GIF_LIMIT, imageMaxBytes: null }, '上限复用既有具名常量，图片无上限');
  assert.strictEqual(deps.limits.videoMaxBytes, 50 * 1024 * 1024);
  assert.strictEqual(deps.limits.gifMaxBytes, 8 * 1024 * 1024);
  ['choose', 'toast', 'loading', 'persist', 'makeThumb', 'makeComp', 'imageInfo'].forEach((k) => {
    assert.strictEqual(typeof deps[k], 'function', 'pickerDeps 必须提供 ' + k);
  });
  assert.strictEqual(typeof deps.removeFiles, 'function', 'pickerDeps 必须提供失败清理钩子');
});

test('mp pickerDeps cleanup removes every persisted path through fs.removePhotoFiles', async () => {
  const stub = mpStub();
  const fakeFs = fsStub();
  const removed = [];
  fakeFs.removePhotoFiles = (photo) => { removed.push(photo.path); };
  await withMp(stub, fakeFs, async () => {
    const deps = require('../utils/platform/mp.js').pickerDeps();
    deps.removeFiles(['persisted:/tmp/a.jpg', 'persisted:/tmp/a-320.jpg']);
    assert.deepStrictEqual(removed, ['persisted:/tmp/a.jpg', 'persisted:/tmp/a-320.jpg']);
    deps.removeFiles([]);
    assert.strictEqual(removed.length, 2);
  });
});

test('mp sound.play keeps the theme sfx path, volume 0.6, stop-then-play and context reuse', async () => {
  const stub = mpStub();
  await withMp(stub, fsStub(), async () => {
    sound.play('pop', true);
    sound.play('pop', true);
    sound.play('pop', false);
    assert.strictEqual(stub.contexts.length, 1, '同名复用同一个 context，禁用时不新建');
    const ctx = stub.contexts[0];
    assert.strictEqual(ctx.src, '/theme/starry/sfx/pop.wav', 'mp 默认仍指向 starry 音效');
    assert.strictEqual(ctx.volume, 0.6, '音量不变');
    assert.deepStrictEqual(ctx.events, ['stop', 'play', 'stop', 'play'], '每次播放前先 stop');
    assert.deepStrictEqual(stub.toasts, [], '成功路径不 toast');
  });
});

test('mp sound subscribes once and reports native asynchronous error events visibly', async () => {
  const stub = mpStub();
  await withMp(stub, fsStub(), async () => {
    const deps = require('../utils/platform/mp.js').soundDeps();
    const player = sound.createSound(deps);
    player.play('native-error', true);
    player.play('native-error', true);
    assert.strictEqual(stub.contexts.length, 1);
    const ctx = stub.contexts[0];
    assert.deepStrictEqual(ctx.events, ['stop', 'play', 'stop', 'play']);
    assert.deepStrictEqual(stub.toasts, [], 'play did not throw or report a spurious error');
    await new Promise((resolve) => setImmediate(resolve));
    ctx.emitError({ errCode: 10003, errMsg: 'audio decode failed' });
    assert.deepStrictEqual(stub.toasts, [{ title: '音效播放失败', icon: 'none' }], 'native event reaches the visible reporter');
    assert.deepStrictEqual(ctx.errorHandlers, [deps.onError], 'same reporter as synchronous failures, registered once');
    const failure = { errCode: 10002, errMsg: 'network failed' };
    stub.api.showToast = () => { throw new Error('toast-unavailable'); };
    assert.throws(() => ctx.emitError(failure), (e) => e === failure, 'event reporting failure preserves the native error');
  });
});

test('mp sound preserves the original failure when the toast itself throws', async () => {
  const stub = mpStub();
  const failure = new Error('audio-original-failure');
  stub.api.createInnerAudioContext = () => { throw failure; };
  stub.api.showToast = () => { throw new Error('toast-unavailable'); };
  await withMp(stub, fsStub(), async () => {
    assert.throws(() => sound.play('toast-failure', true), (e) => e === failure);
  });
});

test('mp showLoading failure still hides loading and rejects without persisting', async () => {
  const stub = mpStub({ tempFiles: [{ tempFilePath: '/tmp/a.jpg', size: 1, fileType: 'image' }] });
  const failure = new Error('show-loading-failed');
  stub.api.showLoading = () => { stub.calls.push('showLoading'); throw failure; };
  const fakeFs = fsStub();
  await withMp(stub, fakeFs, async () => {
    await assert.rejects(() => require('../utils/media.js').pickAndPersist(1), (e) => e === failure);
    assert.deepStrictEqual(stub.calls, ['chooseMedia', 'showLoading', 'hideLoading']);
    assert.deepStrictEqual(fakeFs.persisted, []);
  });
});

test('mp sound failure is user-visible instead of the legacy silent catch', async () => {
  const stub = mpStub({ audioThrow: true });
  await withMp(stub, fsStub(), async () => {
    sound.play('boom', true);
    assert.deepStrictEqual(stub.toasts, [{ title: '音效播放失败', icon: 'none' }], '失败必须有可见文案');
    assert.strictEqual(stub.contexts.length, 0, '后端不可用时没有 context 被创建');
  });
});