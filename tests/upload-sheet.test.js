const test = require('node:test');
const assert = require('node:assert/strict');
const { ringSvg, readyCount, canSubmit, toStoreItems, orphanPhotos } = require('../utils/upload-sheet.js');
const { processFile, createPicker } = require('../utils/media.js');

const limits = { videoMaxBytes: 50 * 1024 * 1024, gifMaxBytes: 8 * 1024 * 1024, imageMaxBytes: null };
const allow = ['image', 'gif', 'video'];

test('orphanPhotos lists every local derivative of processed items so closing cannot leak files', () => {
  const items = [
    { item: { path: '/p/a.jpg', thumb: '/p/a960.jpg', thumb320: '/p/a320.jpg', thumb480: '/p/a480.jpg', compPath: '/p/ac.jpg' } },
    { item: { path: '/p/b.jpg', thumb: '/p/b960.jpg' }, failed: false },
    { item: null, failed: false },
    { item: { path: '/p/c.jpg' }, failed: true }
  ];
  const orphans = orphanPhotos(items);
  assert.equal(orphans.length, 2, 'failed or unprocessed items are not cleaned blindly');
  assert.deepEqual(orphans[0], { path: '/p/a.jpg', thumb: '/p/a960.jpg', thumb320: '/p/a320.jpg', thumb480: '/p/a480.jpg', compPath: '/p/ac.jpg' });
  assert.equal(orphans[1].path, '/p/b.jpg');
  assert.deepEqual(orphanPhotos([]), []);
  assert.deepEqual(orphanPhotos(undefined), []);
});

test('ringSvg draws a full-circle dash length and clamps out-of-range values', () => {
  const full = decodeURIComponent(ringSvg(100, 56));
  assert.match(full, /stroke-dashoffset="0"/);
  const empty = decodeURIComponent(ringSvg(0, 56));
  assert.match(empty, /stroke-dashoffset="[1-9][\d.]*"/);
  assert.equal(decodeURIComponent(ringSvg(-30, 56)).match(/stroke-dashoffset="([\d.]+)"/)[1], decodeURIComponent(ringSvg(0, 56)).match(/stroke-dashoffset="([\d.]+)"/)[1]);
  assert.equal(decodeURIComponent(ringSvg(180, 56)).match(/stroke-dashoffset="([\d.]+)"/)[1], '0');
  assert.match(decodeURIComponent(ringSvg(50, 56, '#123456')), /stroke="#123456"/);
});

test('canSubmit blocks empty, processing and failed batches', () => {
  assert.equal(canSubmit([]), false);
  assert.equal(canSubmit([{ item: null }]), false);
  assert.equal(canSubmit([{ item: { path: '/a' } }, { item: null }]), false);
  assert.equal(canSubmit([{ item: { path: '/a' }, failed: true }]), false);
  assert.equal(canSubmit([{ item: { path: '/a' } }, { item: { path: '/b' } }]), true);
  assert.equal(readyCount([{ item: { path: '/a' } }, { item: null }]), 1);
});

test('toStoreItems applies caption/date/location and the wifi backfill switch', () => {
  const items = [
    { item: { path: '/a.jpg', takenAt: 111, media: 'image' } },
    { item: { path: '/b.gif', media: 'gif' }, failed: false }
  ];
  const out = toStoreItems(items, {
    caption: '  海边  ',
    takenAt: 999,
    wifiOrig: false,
    location: { lat: 30.2, lng: 120.1, city: '杭州', place: '西湖' }
  });
  assert.equal(out.length, 2);
  assert.equal(out[0].caption, '海边');
  assert.equal(out[1].caption, '海边');
  assert.equal(out[0].takenAt, 999, 'explicit batch date overrides EXIF');
  assert.equal(out[0].lat, 30.2);
  assert.equal(out[0].city, '杭州');
  assert.equal(out[0].place, '西湖');
  assert.equal(out[0].origStatus, 'skipped', 'wifi off must not queue original backfill');
  assert.equal(out[1].origStatus, 'skipped');
});

test('toStoreItems keeps EXIF dates when the batch date is untouched and drops failed items', () => {
  const out = toStoreItems([
    { item: { path: '/a.jpg', takenAt: 111 } },
    { item: { path: '/b.jpg' }, failed: true }
  ], { caption: '', takenAt: 0, location: { lat: null, lng: null } });
  assert.equal(out.length, 1);
  assert.equal(out[0].takenAt, 111);
  assert.equal(out[0].origStatus, 'pending');
  assert.equal('lat' in out[0], false, 'unset map pick must not inject coordinates');
  assert.equal('caption' in out[0], false);
});

test('processFile reports progress steps and builds the store-ready item', async () => {
  const steps = [];
  const calls = [];
  const deps = {
    persist: async (p) => { calls.push(['persist', p]); return '/usr/ca-photos/' + p.split('/').pop(); },
    makeThumbs: async () => ({ thumb: '/usr/960.jpg', thumb320: '/usr/320.jpg', thumb480: '/usr/480.jpg' }),
    makeThumb: async () => '/usr/960.jpg',
    makeComp: async () => '/usr/comp.jpg',
    imageInfo: async () => ({ width: 100, height: 80 }),
    exifTime: async () => 1700000000000
  };
  const r = await processFile({ path: '/tmp/a.jpg', size: 1024 }, deps, allow, limits, (p) => steps.push(p));
  assert.equal(r.skip, undefined);
  assert.equal(r.item.thumb320, '/usr/320.jpg');
  assert.equal(r.item.thumb480, '/usr/480.jpg');
  assert.equal(r.item.compPath, '/usr/comp.jpg');
  assert.equal(r.item.takenAt, 1700000000000);
  assert.equal(r.item.media, 'image');
  assert.deepEqual(steps, [0.4, 0.7, 0.9, 1]);
  assert.deepEqual(calls.map((c) => c[0]), ['persist']);
});

test('processFile skips unsupported and oversize files without touching the filesystem', async () => {
  let persisted = 0;
  const deps = {
    persist: async () => { persisted += 1; return '/x'; },
    makeThumb: async () => '/x',
    imageInfo: async () => ({ width: 1, height: 1 })
  };
  const unsupported = await processFile({ path: '/tmp/a.txt', media: 'image', size: 1 }, deps, ['gif'], limits);
  assert.equal(unsupported.skip, 'unsupported');
  const oversize = await processFile({ path: '/tmp/b.mp4', size: 60 * 1024 * 1024 }, deps, allow, limits);
  assert.equal(oversize.skip, 'oversize');
  assert.equal(persisted, 0);
});

test('processFile reclaims every persisted derivative when a later step fails', async () => {
  const removed = [];
  const deps = {
    persist: async () => '/usr/ca-photos/a.jpg',
    makeThumbs: async () => ({
      thumb: '/usr/ca-photos/a-960.jpg',
      thumb320: '/usr/ca-photos/a-320.jpg',
      thumb480: '/usr/ca-photos/a-480.jpg'
    }),
    makeThumb: async () => '/usr/ca-photos/a-960.jpg',
    makeComp: async () => '/usr/ca-photos/a-comp.jpg',
    imageInfo: async () => { throw new Error('decode-failed'); },
    removeFiles: (paths) => removed.push(paths)
  };
  await assert.rejects(
    () => processFile({ path: '/tmp/a.jpg', size: 10 }, deps, allow, limits),
    /decode-failed/,
    'the original error must propagate to the caller'
  );
  assert.equal(removed.length, 1);
  assert.deepEqual(removed[0].slice().sort(), [
    '/usr/ca-photos/a-320.jpg',
    '/usr/ca-photos/a-480.jpg',
    '/usr/ca-photos/a-960.jpg',
    '/usr/ca-photos/a.jpg'
  ], 'persisted original and generated thumbs must be reclaimed, never the temp source');
});

test('processFile keeps comp in the cleanup set when a post-comp step throws', async () => {
  const removed = [];
  const deps = {
    persist: async () => '/usr/ca-photos/a.jpg',
    makeThumbs: async () => ({ thumb: '/usr/ca-photos/a-960.jpg' }),
    makeThumb: async () => '/usr/ca-photos/a-960.jpg',
    makeComp: async () => '/usr/ca-photos/a-comp.jpg',
    imageInfo: async () => ({ width: 10, height: 10 }),
    removeFiles: (paths) => removed.push(paths)
  };
  await assert.rejects(
    () => processFile({ path: '/tmp/a.jpg', size: 10 }, deps, allow, limits, (p) => { if (p === 1) throw new Error('ui-step'); }),
    /ui-step/
  );
  assert.equal(removed.length, 1);
  assert.ok(removed[0].indexOf('/usr/ca-photos/a-comp.jpg') >= 0, 'compPath must be reclaimed');
  assert.ok(removed[0].indexOf('/usr/ca-photos/a-960.jpg') >= 0);
  assert.ok(removed[0].indexOf('/usr/ca-photos/a.jpg') >= 0);
  assert.ok(removed[0].every((p) => p !== '/tmp/a.jpg'));
});

test('processFile reclaims the persisted video when poster persistence fails', async () => {
  const removed = [];
  let persists = 0;
  const deps = {
    persist: async () => {
      persists += 1;
      if (persists === 2) throw new Error('poster-disk-full');
      return '/usr/ca-photos/v.mp4';
    },
    makeThumb: async () => '',
    imageInfo: async () => ({ width: 0, height: 0 }),
    removeFiles: (paths) => removed.push(paths)
  };
  await assert.rejects(
    () => processFile({ path: '/tmp/v.mp4', media: 'video', size: 10, thumbTempFilePath: '/tmp/v-poster.jpg' }, deps, allow, limits),
    /poster-disk-full/
  );
  assert.deepEqual(removed, [['/usr/ca-photos/v.mp4']]);
});

test('createPicker batch failure reclaims files of already processed items', async () => {
  const removed = [];
  const calls = [];
  let persists = 0;
  const picker = createPicker({
    choose: async () => ({
      files: [
        { path: '/tmp/a.jpg', media: 'image', size: 10 },
        { path: '/tmp/b.jpg', media: 'image', size: 10 }
      ]
    }),
    toast: (m) => calls.push('toast:' + m),
    loading: (on) => calls.push(on ? 'show' : 'hide'),
    allow: allow,
    limits: limits,
    persist: async (p) => {
      persists += 1;
      if (persists === 2) throw new Error('disk-full-on-second');
      return '/usr/ca-photos/a.jpg';
    },
    makeThumbs: async (p) => ({
      thumb: p.replace('.jpg', '-960.jpg'),
      thumb320: p.replace('.jpg', '-320.jpg'),
      thumb480: p.replace('.jpg', '-480.jpg')
    }),
    makeThumb: async (p) => p.replace('.jpg', '-960.jpg'),
    makeComp: async (p) => p.replace('.jpg', '-comp.jpg'),
    imageInfo: async () => ({ width: 10, height: 10 }),
    removeFiles: (paths) => removed.push(paths)
  });
  await assert.rejects(() => picker.pick({}), /disk-full-on-second/);
  assert.deepEqual(calls, ['show', 'hide']);
  assert.equal(removed.length, 1);
  assert.deepEqual(removed[0].slice().sort(), [
    '/usr/ca-photos/a-320.jpg',
    '/usr/ca-photos/a-480.jpg',
    '/usr/ca-photos/a-960.jpg',
    '/usr/ca-photos/a-comp.jpg',
    '/usr/ca-photos/a.jpg'
  ], 'previously processed items must not leak when a later file fails');
});

// ---- Task 4：半屏失败摘要与提交后立即触发上传 ----

const { errorSummary, kickUploads } = require('../utils/upload-sheet.js');

test('errorSummary turns processing failures into short user-readable text', () => {
  assert.equal(errorSummary(new Error('ENOSPC: no space left on device')), '存储空间不足');
  assert.equal(errorSummary(new Error('disk full')), '存储空间不足');
  assert.equal(errorSummary(new Error('render timeout')), '处理超时');
  assert.equal(errorSummary(new Error('user cancelled')), '已取消');
  assert.equal(errorSummary(new Error('decode-failed')), 'decode-failed');
  const long = errorSummary(new Error('x'.repeat(60)));
  assert.equal(long.length, 31, 'long technical errors are truncated with an ellipsis');
  assert.equal(errorSummary(null), '处理失败');
});

function withWx(patch, fn) {
  const prev = global.wx;
  global.wx = patch;
  try {
    return fn();
  } finally {
    if (prev === undefined) delete global.wx;
    else global.wx = prev;
  }
}

async function withWxAsync(patch, fn) {
  const prev = global.wx;
  global.wx = patch;
  try {
    return await fn();
  } finally {
    if (prev === undefined) delete global.wx;
    else global.wx = prev;
  }
}

test('kickUploads does nothing without a configured server', async () => {
  let flushed = 0;
  let synced = 0;
  const store = { snapshot: () => ({ meta: { serverUrl: '' } }) };
  const app = {
    globalData: {
      sync: { state: () => 'online', retryNow() { synced += 1; } },
      uploader: { flush() { flushed += 1; return Promise.resolve({}); } },
      ossFlush() { flushed += 1; return Promise.resolve({}); }
    }
  };
  assert.equal(kickUploads(store, app), null);
  await new Promise((r) => setImmediate(r));
  assert.equal(flushed, 0);
  assert.equal(synced, 0);
});

test('kickUploads flushes immediately when online and then kicks sync for metadata', async () => {
  const order = [];
  let release;
  const gate = new Promise((r) => { release = r; });
  const store = { snapshot: () => ({ meta: { serverUrl: 'http://pc' } }) };
  const app = {
    globalData: {
      sync: { state: () => 'online', retryNow() { order.push('sync'); } },
      uploader: { flush() { order.push('flush'); return gate; } },
      ossFlush() { order.push('oss'); return Promise.resolve({}); }
    }
  };
  const task = kickUploads(store, app);
  assert.deepEqual(order, ['flush'], 'online submit must start the uploader immediately');
  release({ uploaded: 1, failed: 0 });
  await task;
  assert.deepEqual(order, ['flush', 'sync'], 'sync retry runs after flush so metadata can be pushed');
});

test('kickUploads falls back to the offline G mailbox and surfaces failures', async () => {
  const toasts = [];
  const calls = [];
  const store = { snapshot: () => ({ meta: { serverUrl: 'http://pc' } }) };
  const app = {
    globalData: {
      sync: { state: () => 'offline', retryNow() { calls.push('sync'); } },
      uploader: { flush() { calls.push('flush'); return Promise.resolve({}); } },
      ossFlush() { calls.push('oss'); return Promise.resolve({ uploaded: 0, queued: 0, failed: 2 }); }
    }
  };
  const r = await withWxAsync({ showToast(o) { toasts.push(o.title); } }, () => kickUploads(store, app));
  assert.deepEqual(calls, ['oss'], 'offline submit must use the G mailbox instead of the online uploader');
  assert.equal(r.failed, 2);
  assert.ok(toasts.some((t) => /离线投递失败 2 张/.test(t)), 'failed offline delivery must be visible');

  toasts.length = 0;
  app.globalData.ossFlush = () => Promise.resolve({ uploaded: 0, queued: 1, failed: 0 });
  await withWxAsync({ showToast(o) { toasts.push(o.title); } }, () => kickUploads(store, app));
  assert.ok(toasts.some((t) => /需要电脑开机补充上传凭证/.test(t)));
});
