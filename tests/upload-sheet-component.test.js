const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const media = require('../utils/media.js');

function loadUploadSheet() {
  const prevComponent = global.Component;
  let captured = null;
  global.Component = (cfg) => { captured = cfg; };
  try {
    delete require.cache[require.resolve(path.join(ROOT, 'components/upload-sheet/upload-sheet.js'))];
    require(path.join(ROOT, 'components/upload-sheet/upload-sheet.js'));
  } finally {
    global.Component = prevComponent;
  }
  assert.ok(captured, 'upload-sheet component must register');
  return captured;
}

function makeSheet(cfg, data) {
  const events = [];
  const inst = {
    data: Object.assign({}, cfg.data, data || {}),
    events: events,
    setData(patch, cb) {
      Object.assign(this.data, patch);
      if (cb) cb();
    },
    triggerEvent(name, detail) {
      events.push({ name: name, detail: detail });
    }
  };
  return Object.assign(inst, cfg.methods);
}

async function withWx(patch, fn) {
  const prev = global.wx;
  global.wx = patch;
  try {
    return await fn();
  } finally {
    if (prev === undefined) delete global.wx;
    else global.wx = prev;
  }
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('upload sheet ignores choose taps while a batch is still processing', async () => {
  const cfg = loadUploadSheet();
  const toasts = [];
  const picks = [];
  const origPickRaw = media.pickRaw;
  media.pickRaw = (count) => { picks.push(count); return Promise.resolve({ files: [], cancelled: true }); };
  try {
    await withWx({ showToast(o) { toasts.push(o.title); } }, async () => {
      const inst = makeSheet(cfg, { busy: true, items: [] });
      cfg.methods.choose.call(inst);
      await new Promise((r) => setImmediate(r));
      assert.equal(picks.length, 0, 'busy sheet must not open the picker again');
      assert.ok(toasts.some((t) => /还在处理/.test(t)), 'busy tap must explain why nothing happened');
    });
  } finally {
    media.pickRaw = origPickRaw;
  }
});

test('upload sheet ignores retry taps while another item is processing', async () => {
  const cfg = loadUploadSheet();
  const toasts = [];
  const runs = [];
  const origProcess = media.processFile;
  media.processFile = async () => { runs.push('process'); return { item: { path: '/x/a.jpg', thumb: '/x/a.jpg' } }; };
  try {
    await withWx({ showToast(o) { toasts.push(o.title); } }, async () => {
      const inst = makeSheet(cfg, {
        busy: true,
        items: [{ key: 'k1', status: 'failed', failed: true, error: 'boom', item: null }]
      });
      cfg.methods.retry.call(inst, { currentTarget: { dataset: { key: 'k1' } } });
      await new Promise((r) => setImmediate(r));
      assert.equal(runs.length, 0, 'retry must not run concurrently with an active batch');
      assert.ok(toasts.some((t) => /还在处理/.test(t)));
    });
  } finally {
    media.processFile = origProcess;
  }
});

test('upload sheet copies distinguish local processing from saving to device', () => {
  const wxml = fs.readFileSync(path.join(ROOT, 'components/upload-sheet/upload-sheet.wxml'), 'utf8');
  assert.match(wxml, /先在本机压缩处理/, 'sheet must explain that processing is local');
  assert.match(wxml, /保存到本机/, 'submit copy must say photos are saved on this device first');
  assert.match(wxml, /本机处理中/, 'busy copy must say local processing');
  assert.match(wxml, /\{\{item\.error\}\}/, 'failed cell must render the concrete error summary');
  assert.match(wxml, /处理失败/);
  assert.match(wxml, /class="us-mask"[^>]*bindtap="close"/, 'mask tap must route through the busy-confirm close handler');
});

test('failed processing shows the summarized error in the cell', async () => {
  const cfg = loadUploadSheet();
  const toasts = [];
  const origProcess = media.processFile;
  media.processFile = async () => { throw new Error('ENOSPC: no space left on device'); };
  try {
    await withWx({ showToast(o) { toasts.push(o.title); } }, async () => {
      const inst = makeSheet(cfg, {
        items: [{ key: 'k1', status: 'processing', failed: false, error: '', item: null, file: { path: '/tmp/a.jpg' } }]
      });
      await inst.runOne(inst.data.items[0]);
      assert.equal(inst.data.items[0].failed, true);
      assert.equal(inst.data.items[0].error, '存储空间不足');
      assert.ok(toasts.some((t) => /处理失败/.test(t)));
    });
  } finally {
    media.processFile = origProcess;
  }
});

test('busy close asks for confirmation; cancelling keeps processing, confirming aborts and cleans files', async () => {
  const cfg = loadUploadSheet();
  const fsu = require('../utils/fs.js');
  const origRemove = fsu.removePhotoFiles;
  const removed = [];
  fsu.removePhotoFiles = (photo) => { removed.push(photo); };
  const modals = [];
  const item = {
    key: 'k1',
    status: 'ready',
    failed: false,
    item: { path: '/p/a.jpg', thumb: '/p/a960.jpg', thumb320: '/p/a320.jpg', thumb480: '/p/a480.jpg', compPath: '/p/ac.jpg' }
  };
  const pending = { key: 'k2', status: 'processing', failed: false, item: null };
  try {
    await withWx({
      showToast() {},
      showModal(o) { modals.push(o); }
    }, async () => {
      const inst = makeSheet(cfg, { busy: true, items: [item, pending] });
      inst.close();
      assert.equal(modals.length, 1, 'closing while busy must explain and ask');
      assert.equal(inst.events.length, 0, 'close must wait for confirmation');
      assert.equal(inst.data.busy, true);
      modals[0].success({ confirm: false, cancel: true });
      assert.equal(inst.events.length, 0, 'cancelling the modal keeps processing');
      assert.equal(inst.data.items.length, 2);
      assert.equal(removed.length, 0);

      inst.close();
      assert.equal(modals.length, 2);
      modals[1].success({ confirm: true });
      assert.equal(inst.data.busy, false);
      assert.equal(inst.data.items.length, 0, 'aborting clears the batch');
      assert.equal(inst.events[0].name, 'close');
      assert.equal(removed.length, 1, 'already processed files are reclaimed');
      assert.equal(removed[0].path, '/p/a.jpg');
      assert.equal(removed[0].compPath, '/p/ac.jpg');

      const idle = makeSheet(cfg, { busy: false, items: [] });
      idle.close();
      assert.equal(idle.events[0].name, 'close', 'idle close still emits close without modal');
    });
  } finally {
    fsu.removePhotoFiles = origRemove;
  }
});

test('confirming close stops remaining items and reclaims files that finish late', async () => {
  const cfg = loadUploadSheet();
  const fsu = require('../utils/fs.js');
  const origRemove = fsu.removePhotoFiles;
  const removed = [];
  fsu.removePhotoFiles = (photo) => { removed.push(photo); };
  const origProcess = media.processFile;
  const gate = deferred();
  let processCalls = 0;
  media.processFile = () => {
    processCalls += 1;
    return gate.promise;
  };
  try {
    await withWx({
      showToast() {},
      showModal(o) { o.success({ confirm: true }); }
    }, async () => {
      const inst = makeSheet(cfg, {
        busy: true,
        items: [
          { key: 'k1', status: 'processing', failed: false, item: null, file: { path: '/tmp/a.jpg' } },
          { key: 'k2', status: 'processing', failed: false, item: null, file: { path: '/tmp/b.jpg' } }
        ]
      });
      const run = inst.runAll();
      await new Promise((r) => setImmediate(r));
      assert.equal(processCalls, 1, 'first item is processing when the user closes');
      inst.close();
      assert.equal(inst.data.busy, false);
      assert.equal(inst.data.items.length, 0);
      assert.equal(inst.events[0].name, 'close');

      gate.resolve({ item: { path: '/late/a.jpg', thumb: '/late/a960.jpg', compPath: '/late/ac.jpg' } });
      await run;
      assert.equal(processCalls, 1, 'items after the cancelled one must not start processing');
      assert.equal(inst.data.items.length, 0, 'a late result must not repopulate the closed sheet');
      assert.ok(removed.some((p) => p.path === '/late/a.jpg'), 'a late processed file must be reclaimed');
      assert.ok(removed.some((p) => p.compPath === '/late/ac.jpg'));
      assert.equal(inst.data.busy, false);
    });
  } finally {
    media.processFile = origProcess;
    fsu.removePhotoFiles = origRemove;
  }
});

test('busy remove gives visible feedback instead of silently doing nothing', async () => {
  const cfg = loadUploadSheet();
  const toasts = [];
  await withWx({ showToast(o) { toasts.push(o.title); } }, async () => {
    const inst = makeSheet(cfg, {
      busy: true,
      items: [{ key: 'k1', status: 'processing', failed: false, item: null }]
    });
    inst.remove({ currentTarget: { dataset: { key: 'k1' } } });
    assert.equal(inst.data.items.length, 1, 'busy remove must not drop an item mid-processing');
    assert.ok(toasts.some((t) => /还在处理/.test(t)), 'busy remove must explain why nothing happened');
  });
});

test('retry of a failed item succeeds, clears the error and resets busy', async () => {
  const cfg = loadUploadSheet();
  const origProcess = media.processFile;
  media.processFile = async () => ({ item: { path: '/x/a.jpg', thumb: '/x/a.jpg' } });
  try {
    await withWx({ showToast() {} }, async () => {
      const inst = makeSheet(cfg, {
        busy: false,
        items: [{ key: 'k1', status: 'failed', failed: true, error: '处理超时', item: null, file: { path: '/tmp/a.jpg' } }]
      });
      inst.retry({ currentTarget: { dataset: { key: 'k1' } } });
      await new Promise((r) => setImmediate(r));
      assert.equal(inst.data.items[0].status, 'ready');
      assert.equal(inst.data.items[0].failed, false);
      assert.equal(inst.data.items[0].error, '');
      assert.equal(inst.data.items[0].item.path, '/x/a.jpg');
      assert.equal(inst.data.busy, false);
    });
  } finally {
    media.processFile = origProcess;
  }
});
