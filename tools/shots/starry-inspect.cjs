const automator = require('miniprogram-automator');
const cp = require('child_process');
const net = require('net');
const path = require('path');
const fs = require('fs');

const CLI = process.env.WX_DEVTOOLS_CLI || process.env.WX_CLI || '';
if (!CLI) throw new Error('WX_DEVTOOLS_CLI is required (WeChat DevTools cli.bat path)');
const PROJECT = path.join(__dirname, '..', '..');
const OUT = __dirname;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const STEP_MS = 20000;

// 单步限时：DevTools 实例被关闭后 automator 调用会无限挂起，这里保证一步失败不拖垮整轮取证。
function withTimeout(promise, ms, label) {
  let timer;
  const guard = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('step timeout (' + ms + 'ms): ' + label)), ms);
  });
  return Promise.race([promise, guard]).finally(() => clearTimeout(timer));
}

function freePort() {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

const PORT_FILE = path.join(OUT, '.devtools-port');

async function tryConnect(port) {
  try {
    const mini = await withTimeout(automator.connect({ wsEndpoint: 'ws://127.0.0.1:' + port }), 5000, 'connect ' + port);
    await sleep(1200);
    return mini;
  } catch (error) {
    return null;
  }
}

async function connect() {
  let last = 0;
  try { last = Number(fs.readFileSync(PORT_FILE, 'utf8').trim()); } catch (error) { last = 0; }
  if (last) {
    const reused = await tryConnect(last);
    if (reused) { console.error('[devtools] reused port ' + last); return reused; }
  }
  const port = await freePort();
  const child = cp.spawn('cmd.exe', ['/c', CLI, 'auto', '--project', PROJECT, '--auto-port', String(port), '--trust-project'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let cliText = '';
  child.stdout.on('data', (chunk) => { cliText += chunk.toString(); });
  child.stderr.on('data', (chunk) => { cliText += chunk.toString(); });
  const deadline = Date.now() + 60000;
  let mini = null;
  while (Date.now() < deadline) {
    mini = await tryConnect(port);
    if (mini) break;
    await sleep(800);
  }
  if (!mini) throw new Error('automation connect failed: ' + cliText.slice(-1200));
  fs.writeFileSync(PORT_FILE, String(port), 'utf8');
  console.error('[devtools] launched on port ' + port);
  await sleep(4500);
  const readyDeadline = Date.now() + 30000;
  while (Date.now() < readyDeadline) {
    try { if (await withTimeout(mini.currentPage(), 5000, 'currentPage')) break; } catch (error) {}
    await sleep(800);
  }
  return mini;
}

async function go(mini, url) {
  const want = url.replace(/^\//, '').split('?')[0];
  const deadline = Date.now() + 30000;
  let last = null;
  while (Date.now() < deadline) {
    try {
      const page = await withTimeout(mini.reLaunch(url), STEP_MS, 'reLaunch ' + want);
      await page.waitFor(900);
      const current = String((page && page.path) || '').replace(/^\//, '');
      if (!current || current === want) {
        // webview 就绪门槛：冷启动时 reLaunch 已返回但渲染层尚未建好（getPageMetaByWebviewId 为 null），
        // 此时任何 DOM 查询都为空、截图空白。等到根节点有真实尺寸再交给调用方。
        const readyDeadline = Date.now() + 15000;
        while (Date.now() < readyDeadline) {
          const ok = await withTimeout(page.$('.page').then((el) => el && el.size()).then((s) => !!(s && s.width > 0 && s.height > 0)).catch(() => false), 5000, 'root-size').catch(() => false);
          if (ok) return page;
          await sleep(300);
        }
        return page;
      }
      last = new Error('stale page: ' + current + ' want ' + want);
    } catch (error) {
      last = error;
    }
    await sleep(1000);
  }
  throw last || new Error('reLaunch failed: ' + url);
}

(async () => {
  const report = { errors: [], shots: [], sections: {} };
  let mini;
  const step = async (label, fn) => withTimeout(fn(), STEP_MS, label);
  const shot = async (name) => {
    report.step = 'shot:' + name;
    const target = path.join(OUT, name + '.png');
    // 冷启动首帧常为空白（AGENTS「预览首帧常空白」）：等首个内容节点有非零尺寸再拍，而不是固定 sleep。
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const ready = await step('first-frame probe ' + name, () => mini.evaluate(function () {
        return new Promise(function (resolve) {
          wx.createSelectorQuery().select('.herocard, .book-head, .g-head').boundingClientRect(function (r) {
            resolve(!!(r && r.width > 0 && r.height > 0));
          }).exec();
        });
      })).catch(() => false);
      if (ready) break;
      await sleep(300);
    }
    await sleep(400);
    await step('screenshot ' + name, () => mini.screenshot({ path: target }));
    report.shots.push(target);
  };
  const section = async (name, fn) => {
    report.step = name;
    try {
      await fn();
      report.sections[name] = 'ok';
    } catch (error) {
      report.sections[name] = 'failed: ' + (error.message || error);
      report.errors.push(name + ' :: ' + (error.stack || String(error)));
    }
  };
  try {
    mini = await connect();
    mini.on('console', (message) => {
      if (message.type === 'error') report.errors.push(JSON.stringify(message));
    });
    mini.on('exception', (message) => report.errors.push(JSON.stringify(message)));
    let page;
    let clips = [];
    let albumId = null;
    // 优先用取证相册（starry-seed.json 由 starry-seed.cjs 写入）；没有则回退到晾绳第一个夹子。
    let seedAlbum = null;
    try { seedAlbum = JSON.parse(fs.readFileSync(path.join(OUT, 'starry-seed.json'), 'utf8')); } catch (error) { seedAlbum = null; }
    if (seedAlbum && seedAlbum.result && seedAlbum.result.albumId) {
      albumId = seedAlbum.result.albumId;
      await mini.evaluate(function (id) {
        require('utils/store.js').getStore().setMeta({ lastAlbumId: id });
      }, albumId);
    }
    await section('rope', async () => {
      page = await go(mini, '/pages/rope/rope');
      clips = await page.data('clips');
      report.rope = { clips: clips.length, reduceMotion: await page.data('reduceMotion') };
      await shot('starry-01-rope');
      if (!albumId) albumId = clips.length ? clips[0].id : null;
      if (!clips.length) return;
      const geometry = await mini.evaluate(function () {
        const p = getCurrentPages().pop();
        return { rect: p.ropeRect, clip: p.data.clips[0] };
      });
      if (!geometry.rect) return;
      const x = geometry.rect.left + geometry.clip.left + 50;
      const y = geometry.rect.top + geometry.clip.top + 90;
      const id = geometry.clip.id;
      await page.callMethod('onClipTouchStart', { touches: [{ clientX: x, clientY: y, identifier: 0 }], currentTarget: { dataset: { id } } });
      await page.callMethod('onPageTouchMove', { touches: [{ clientX: x + 52, clientY: y + 34, identifier: 0 }] });
      await page.waitFor(120);
      report.rope.dragStyle = await page.data('dragStyle');
      await page.callMethod('onPageTouchCancel');
      // 取消后走 rope 弹簧归位，落定才清 dragStyle；绳弹簧欠阻尼，700ms 不够。
      await page.waitFor(1800);
      report.rope.dragReset = (await page.data('dragStyle')) === '';
    });
    await section('book', async () => {
      if (!albumId) return;
      page = await go(mini, '/pages/book/book?album=' + albumId);
      report.book = { spreads: (await page.data('spreads')).length };
      await shot('starry-03-book-cover');
      if (report.book.spreads > 1) {
        await mini.evaluate(function () {
          const p = getCurrentPages().pop();
          p.beginFlip(1, { dir: 'next', fromDrag: true, angle: 58 });
        });
        await page.waitFor(80);
        report.book.coverBackfaces = (await page.$$('.follow-reverse')).length;
        report.book.coverGloss = await page.data('followGloss');
        await shot('starry-04-book-cover-flip');
        await mini.evaluate(function () {
          const p = getCurrentPages().pop();
          p._settle(true, p._flip ? p._flip.angle : 58, 0.2);
        });
        await page.waitFor(1300);
        await shot('starry-05-book-page');
      }
      if (report.book.spreads > 2) {
        await mini.evaluate(function () {
          const p = getCurrentPages().pop();
          p.beginFlip(2, { dir: 'next', fromDrag: true, angle: 62 });
        });
        await page.waitFor(80);
        report.book.pageBackfaces = (await page.$$('.follow-reverse')).length;
        report.book.pageGloss = await page.data('followGloss');
        await shot('starry-06-book-page-flip');
        await mini.evaluate(function () {
          const p = getCurrentPages().pop();
          p._settle(true, p._flip ? p._flip.angle : 62, 0.2);
        });
        await page.waitFor(1300);
      }
      report.book.index = await page.data('index');
      report.book.dateValue = await page.data('spread.dateValue');
      report.book.captionDraftBound = (await page.$$('.journal-caption')).length === 1;
    });
    await section('gallery+lightbox', async () => {
      page = await go(mini, '/pages/gallery/gallery');
      const ids = await page.data('flatIds');
      report.gallery = { total: ids.length, emptyTitle: await page.data('emptyTitle') };
      await shot('starry-07-gallery');
      if (!ids.length) return;
      await page.callMethod('toggleSelectMode');
      await page.waitFor(200);
      await page.callMethod('tapItem', { currentTarget: { dataset: { id: ids[0] } } });
      await page.waitFor(200);
      report.gallery.selection = await mini.evaluate(function () {
        const p = getCurrentPages().pop();
        const hit = [];
        p.data.groups.forEach(function (g) { g.items.forEach(function (it) { if (it.selected) hit.push(it.id); }); });
        return { selected: p.data.selected, painted: hit };
      });
      await page.callMethod('toggleSelectMode');
      await page.waitFor(200);
      await page.callMethod('openLightbox', ids[0]);
      await page.waitFor(900);
      report.lightbox = await mini.evaluate(function () {
        const lb = getCurrentPages().pop().selectComponent('#lightbox');
        return lb ? { slots: lb.data.slots.length, total: lb.data.total, index: lb.data.index, swiperCurrent: lb.data.swiperCurrent, entryStarted: !!lb._entryStarted } : null;
      });
      await shot('starry-08-lightbox');
      if (report.lightbox && report.lightbox.total > 1) {
        await mini.evaluate(function () {
          const lb = getCurrentPages().pop().selectComponent('#lightbox');
          lb._settingWindow = false;
          lb.onSwiper({ detail: { current: 1, source: 'touch' } });
        });
        await page.waitFor(500);
        report.lightbox.afterSwipe = await mini.evaluate(function () {
          const lb = getCurrentPages().pop().selectComponent('#lightbox');
          return { slots: lb.data.slots.length, index: lb.data.index, swiperCurrent: lb.data.swiperCurrent, firstSlot: lb.data.slots[0] && lb.data.slots[0].slot };
        });
      }
      await mini.evaluate(function () {
        const lb = getCurrentPages().pop().selectComponent('#lightbox');
        lb.onMediaTap();
        lb.onMediaTap();
      });
      await page.waitFor(150);
      report.lightbox.zoom = await mini.evaluate(function () {
        return getCurrentPages().pop().selectComponent('#lightbox').data.zoom;
      });
      await mini.evaluate(function () {
        const lb = getCurrentPages().pop().selectComponent('#lightbox');
        lb.setData({ zoom: 1 });
        lb.close();
      });
      await page.waitFor(800);
      report.lightbox.closed = !(await page.data('lightboxOpen'));
    });
  } catch (error) {
    report.fatal = error.stack || String(error);
  } finally {
    // 不 disconnect：保留 DevTools 常驻与自动化端口，下次脚本直接复用，避免反复拉起弹窗。
    fs.writeFileSync(path.join(OUT, 'starry-inspect.json'), JSON.stringify(report, null, 2), 'utf8');
    console.log(JSON.stringify(report, null, 2));
    process.exit(report.fatal ? 1 : 0);
  }
})();
