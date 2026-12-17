const automator = require('miniprogram-automator');
const assert = require('node:assert');
const cp = require('child_process');
const net = require('net');
const path = require('path');

const CLI = process.env.WX_DEVTOOLS_CLI || process.env.WX_CLI || '';
if (!CLI) throw new Error('WX_DEVTOOLS_CLI is required (WeChat DevTools cli.bat path)');
const PROJECT = path.join(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}

function ensureSession(port) {
  const child = cp.spawn('cmd.exe', ['/c', CLI, 'auto', '--project', PROJECT, '--auto-port', String(port), '--trust-project'], { stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  return child;
}

async function connect() {
  const port = process.env.WX_AUTO_PORT ? Number(process.env.WX_AUTO_PORT) : await freePort();
  const child = ensureSession(port);
  const wsEndpoint = 'ws://127.0.0.1:' + port;
  const deadline = Date.now() + 60000;
  let mini = null;
  while (Date.now() < deadline) {
    try { mini = await automator.connect({ wsEndpoint }); break; }
    catch (e) { await sleep(1000); }
  }
  if (!mini) throw new Error('DevTools automation connect timeout (port ' + port + ')；确认 IDE 已登录且服务端口开启');
  await sleep(3000);
  const readyDeadline = Date.now() + 30000;
  while (Date.now() < readyDeadline) {
    try { if (await mini.currentPage()) break; } catch (e) {}
    await sleep(1000);
  }
  return { mini, child };
}

async function go(mini, url) {
  const want = url.replace(/^\//, '').split('?')[0];
  const deadline = Date.now() + 30000;
  let last = null;
  while (Date.now() < deadline) {
    try {
      const page = await mini.reLaunch(url);
      await sleep(700);
      const p = String((page && page.path) || '').replace(/^\//, '');
      if (!p || p === want) return page;
      last = new Error('stale page: got ' + p + ' want ' + want);
    } catch (e) {
      last = e;
    }
    await sleep(1200);
  }
  throw last || new Error('reLaunch failed: ' + url);
}

async function waitArray(page, path, min, ms) {
  const deadline = Date.now() + (ms || 30000);
  let v;
  while (Date.now() < deadline) {
    v = await page.data(path);
    if (Array.isArray(v) && v.length >= min) return v;
    await sleep(400);
  }
  return v || [];
}

(async () => {
  const { mini } = await connect();
  let page = null;
  try {
    const seeded = await mini.evaluate(function () {
      const store = getApp().globalData.store;
      store.resetAll();
      const album = store.createAlbum({ title: '500图性能探针' });
      const items = [];
      const base = Date.now();
      for (let i = 0; i < 500; i++) {
        items.push({
          path: '/theme/starry/backgrounds/opt/bg-01.jpg',
          thumb: '/theme/starry/backgrounds/opt/bg-01.jpg',
          width: 1920,
          height: 1080,
          takenAt: base - i * 86400000,
          caption: 'perf-' + i
        });
      }
      const t0 = Date.now();
      store.addPhotos(album.id, items);
      return { count: store.snapshot().photos.length, seedMs: Date.now() - t0 };
    });
    console.log('PERF500 SEED', JSON.stringify(seeded));
    assert.strictEqual(seeded.count, 500, 'seed must create exactly 500 photos');

    const t0 = Date.now();
    page = await go(mini, '/pages/gallery/gallery');
    const ids = await waitArray(page, 'flatIds', 500, 30000);
    const firstRenderMs = Date.now() - t0;
    assert.strictEqual(ids.length, 500, 'gallery must flatten all 500 ids');
    const domItems = (await page.$$('.g-item')).length;
    assert.ok(domItems > 0 && domItems <= 500, 'rendered item count must stay within 500, got ' + domItems);
    const scroller = await page.$('.g-scroll');
    assert.ok(scroller, 'gallery scroll-view must exist');
    const scrollHeight = await scroller.scrollHeight();
    const win = await mini.evaluate(function () { return wx.getWindowInfo(); });
    assert.ok(scrollHeight > win.windowHeight, 'list must be taller than the viewport, got ' + scrollHeight);
    // rAF 采样走 globalThis（AppService 里裸调用会 Illegal invocation）
    const rafIdle = await mini.evaluate(function (ms) {
      return new Promise(function (resolve) {
        var stamps = [];
        function tick(ts) {
          stamps.push(ts);
          if (stamps.length === 1 || ts - stamps[0] < ms) return globalThis.requestAnimationFrame(tick);
          var ds = [];
          for (var i = 1; i < stamps.length; i++) ds.push(stamps[i] - stamps[i - 1]);
          ds.sort(function (a, b) { return a - b; });
          var sum = 0;
          for (var j = 0; j < ds.length; j++) sum += ds[j];
          resolve({
            frames: stamps.length,
            span: stamps[stamps.length - 1] - stamps[0],
            fps: Math.round((stamps.length - 1) * 10000 / (stamps[stamps.length - 1] - stamps[0])) / 10,
            avgMs: Math.round(sum / ds.length * 100) / 100,
            p95Ms: Math.round(ds[Math.min(ds.length - 1, Math.floor(ds.length * 0.95))] * 100) / 100,
            maxMs: Math.round(ds[ds.length - 1] * 100) / 100,
            over34: ds.filter(function (d) { return d > 34; }).length,
            over50: ds.filter(function (d) { return d > 50; }).length
          });
        }
        globalThis.requestAnimationFrame(tick);
      });
    }, 1200);
    assert.ok(rafIdle.frames >= 30, 'rAF idle sample must collect at least 30 frames, got ' + rafIdle.frames);
    assert.ok(rafIdle.fps > 1 && rafIdle.fps <= 240, 'rAF idle fps out of range: ' + rafIdle.fps);

    // 平滑滚动 + 同步 rAF 采样，用 Skyline ScrollViewContext，避免并发命令
    const targetTop = Math.round(scrollHeight * 0.6);
    const rafScroll = await mini.evaluate(function (top) {
      return new Promise(function (resolve) {
        var q = wx.createSelectorQuery();
        q.select('.g-scroll').node();
        q.exec(function (r) {
          var node = r && r[0] && r[0].node;
          if (!node || typeof node.scrollTo !== 'function') {
            return resolve({ error: 'scroll-view node unavailable; Skyline ScrollViewContext required' });
          }
          var stamps = [];
          function finish() {
            var q2 = wx.createSelectorQuery();
            q2.select('.g-scroll').scrollOffset();
            q2.exec(function (r2) {
              var ds = [];
              for (var i = 1; i < stamps.length; i++) ds.push(stamps[i] - stamps[i - 1]);
              ds.sort(function (a, b) { return a - b; });
              var sum = 0;
              for (var j = 0; j < ds.length; j++) sum += ds[j];
              resolve({
                frames: stamps.length,
                span: stamps[stamps.length - 1] - stamps[0],
                fps: Math.round((stamps.length - 1) * 10000 / (stamps[stamps.length - 1] - stamps[0])) / 10,
                avgMs: Math.round(sum / ds.length * 100) / 100,
                p95Ms: Math.round(ds[Math.min(ds.length - 1, Math.floor(ds.length * 0.95))] * 100) / 100,
                maxMs: Math.round(ds[ds.length - 1] * 100) / 100,
                over34: ds.filter(function (d) { return d > 34; }).length,
                over50: ds.filter(function (d) { return d > 50; }).length,
                offset: r2 && r2[0] ? r2[0].scrollTop : -1
              });
            });
          }
          function tick(ts) {
            stamps.push(ts);
            if (stamps.length === 1 || ts - stamps[0] < 1200) return globalThis.requestAnimationFrame(tick);
            finish();
          }
          globalThis.requestAnimationFrame(tick);
          node.scrollTo({ top: top, duration: 900, animated: true });
        });
      });
    }, targetTop);
    assert.ok(!rafScroll.error, 'scroll sampler failed: ' + rafScroll.error);
    assert.ok(rafScroll.frames >= 30, 'rAF scroll sample must collect at least 30 frames, got ' + rafScroll.frames);
    assert.ok(Math.abs(rafScroll.offset - targetTop) <= 4, 'smooth scroll must land at target ' + targetTop + ', got ' + rafScroll.offset);
    const after = (await page.$$('.g-item')).length;
    assert.ok(after > 0 && after <= 500, 'rendered items after scroll must stay within 500, got ' + after);
    console.log('PERF500', JSON.stringify({ seedMs: seeded.seedMs, firstRenderMs: firstRenderMs, domItems: domItems, domAfterScroll: after, scrollHeight: scrollHeight, viewport: win.windowHeight, windowWidth: win.windowWidth, scrollTarget: targetTop, rafIdle: rafIdle, rafScroll: rafScroll }));
    console.log('PERF500 PASS');
  } finally {
    try {
      await mini.evaluate(function () { getApp().globalData.store.resetAll(); });
      await go(mini, '/pages/rope/rope');
    } catch (e) {}
    try { await mini.close(); } catch (e) {}
  }
  process.exit(0);
})().catch((e) => {
  console.error('PERF500 FAIL', e && e.message ? e.message : String(e));
  if (e && e.stack) console.error(e.stack.split('\n').slice(1, 4).join('\n'));
  process.exit(1);
});
