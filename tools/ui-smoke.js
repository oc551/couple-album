const automator = require('miniprogram-automator');
const assert = require('node:assert');
const cp = require('child_process');
const net = require('net');
const path = require('path');
const fs = require('fs');

const CLI = process.env.WX_DEVTOOLS_CLI || process.env.WX_CLI || '';
if (!CLI) throw new Error('WX_DEVTOOLS_CLI is required (WeChat DevTools cli.bat path)');
const PROJECT = process.env.WX_PROJECT ? path.resolve(process.env.WX_PROJECT) : path.join(__dirname, '..');
const SHOTS = path.join(__dirname, 'shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const step = (m) => { if (process.env.SMOKE_DEBUG === '1') console.log('SMOKE_STEP', m); };

// 刚连上时 appservice 可能还在忙，单个 evaluate 会等超时；重试吸收冷启动抖动
async function evalRetry(mini, fn) {
  const args = Array.prototype.slice.call(arguments, 2);
  let last = null;
  for (let i = 0; i < 6; i += 1) {
    try { return await mini.evaluate.apply(mini, [fn].concat(args)); } catch (e) { last = e; await sleep(1500); }
  }
  throw last;
}

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}

// Node>=18.20 禁止无 shell 直接 spawn .bat（BatBadBut），故经 cmd.exe 拉起 cli auto。
// 每次用空闲端口重开项目窗口：仅凭端口在听不能证明运行时存活（跨天遗留会话会假复用）。
function ensureSession(port) {
  // 与 dev 探针一致：cmd /c + 分段参数；整串引号在 Node24 下会被 cmd 吃坏（--auto-port 丢失）
  const child = cp.spawn('cmd.exe', ['/d', '/c', CLI, 'auto', '--project', PROJECT, '--auto-port', String(port)], { stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (data) => process.stdout.write(data));
  child.stderr.on('data', (data) => process.stderr.write(data));
  return child;
}

async function attach(port) {
  try { return await automator.connect({ wsEndpoint: 'ws://127.0.0.1:' + port }); } catch (e) { return null; }
}

async function connect() {
  const fixed = process.env.WX_AUTO_PORT ? Number(process.env.WX_AUTO_PORT) : 0;
  let mini = null;
  let child = null;
  let port = fixed;
  if (fixed) {
    // 常驻模式：只用已开的 auto 会话，不再拉起新 IDE 窗口
    mini = await attach(fixed);
    if (!mini) throw new Error('WX_AUTO_PORT=' + fixed + ' 没有可用的常驻 auto 会话；先跑 npm run devtools 拉起一次');
  } else {
    port = await freePort();
    child = ensureSession(port);
    const wsEndpoint = 'ws://127.0.0.1:' + port;
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) {
      mini = await attach(port);
      if (mini) break;
      await sleep(1000);
    }
    if (!mini) {
      throw new Error('DevTools automation connect timeout (port ' + port + ')；确认 IDE 已登录且服务端口开启');
    }
  }
  await sleep(2000);
  // 冷编译时 ws 已就绪但 appservice 还没跑起来，先等 systemInfo 能回，再等页面出现
  const sysDeadline = Date.now() + 120000;
  while (Date.now() < sysDeadline) {
    try { await mini.systemInfo(); break; } catch (e) { await sleep(1000); }
  }
  const readyDeadline = Date.now() + 90000;
  while (Date.now() < readyDeadline) {
    try { if (await mini.currentPage()) return { mini, child }; } catch (e) {}
    await sleep(1000);
  }
  // 页面出现后 appservice 仍可能在忙：先嗂一层 pageStack + 空 evaluate 把通道预热，再交给主流程
  try { await mini.pageStack(); } catch (e) {}
  try { await evalRetry(mini, function () { return 1; }); } catch (e) {}
  return { mini, child };
}

// 本版工具里嵌套 createSelectorQuery（callback 里再 qry）会永远不回调 → automator 超时；改成扁平两次
async function rectOf(mini, selector) {
  return evalRetry(mini, function (sel) {
    return new Promise(function (resolve) {
      wx.createSelectorQuery().select(sel).boundingClientRect(function (r) { resolve(r || null); }).exec();
    });
  }, selector);
}

async function rectsOf(mini, selector) {
  return evalRetry(mini, function (sel) {
    return new Promise(function (resolve) {
      wx.createSelectorQuery().selectAll(sel).boundingClientRect(function (r) { resolve(r || []); }).exec();
    });
  }, selector);
}

// 一次 exec 拿多个选择器结果（避免连续/嵌套 query 卡住）
async function queries(mini, selectors) {
  return evalRetry(mini, function (list) {
    return new Promise(function (resolve) {
      const q = wx.createSelectorQuery();
      list.forEach(function (s) { q.selectAll(s).boundingClientRect(); });
      q.exec(function (res) { resolve(res || []); });
    });
  }, selectors);
}

async function rectIn(mini, compSelector, selector) {
  return evalRetry(mini, function (c, sel) {
    return new Promise(function (resolve) {
      const comp = getCurrentPages().pop().selectComponent(c);
      if (!comp) { resolve(null); return; }
      wx.createSelectorQuery().in(comp).select(sel).boundingClientRect(function (r) { resolve(r || null); }).exec();
    });
  }, compSelector, selector);
}

async function rectsIn(mini, compSelector, selector) {
  return evalRetry(mini, function (c, sel) {
    return new Promise(function (resolve) {
      const comp = getCurrentPages().pop().selectComponent(c);
      if (!comp) { resolve([]); return; }
      wx.createSelectorQuery().in(comp).selectAll(sel).boundingClientRect(function (r) { resolve(r || []); }).exec();
    });
  }, compSelector, selector);
}

// 本版工具 Skyline 下 page.$$ 不可用（DOM 树调试缺失）；改用 appservice 里的选择器查询
async function countInPage(mini, selector) {
  return evalRetry(mini, function (sel) {
    return new Promise(function (resolve) {
      wx.createSelectorQuery().selectAll(sel).boundingClientRect(function (rects) {
        resolve((rects || []).length);
      }).exec();
    });
  }, selector);
}

// automator reLaunch 偶尔返回旧页面句柄；以 page.path 校验，不匹配则重试
// 单个 $$ / data / callMethod 在模拟器忙时会超时，包一层重试避免整体冒烟假红
function wrapPage(page) {
  const wrap = (name) => {
    const raw = page[name].bind(page);
    page[name] = async function () {
      const args = arguments;
      let last = null;
      for (let i = 0; i < 4; i += 1) {
        try { return await raw.apply(null, args); } catch (e) { last = e; await sleep(800); }
      }
      throw last;
    };
  };
  ['$$', 'data', 'callMethod'].forEach(wrap);
  return page;
}

async function go(mini, url) {
  const want = url.replace(/^\//, '').split('?')[0];
  const deadline = Date.now() + 60000;
  let last = null;
  while (Date.now() < deadline) {
    try {
      const page = await mini.reLaunch(url);
      await sleep(700);
      const path = String((page && page.path) || '').replace(/^\//, '');
      if (!path || path === want) return wrapPage(page);
      last = new Error('stale page: got ' + path + ' want ' + want);
    } catch (e) {
      last = e;
    }
    await sleep(1200);
  }
  throw last || new Error('reLaunch failed: ' + url);
}

// automator reLaunch 的 page 句柄数据可能滞后于路由切换，轮询至非空数组
// 本版工具页面句柄的 data() 也会超时；直接读当前页实例的 data
async function dataOf(mini, key) {
  return evalRetry(mini, function (k) {
    const pages = getCurrentPages();
    const page = pages[pages.length - 1];
    return page ? page.data[k] : undefined;
  }, key);
}

async function waitArray(mini, page, path, ms) {
  const deadline = Date.now() + (ms || 15000);
  let v;
  while (Date.now() < deadline) {
    v = await dataOf(mini, path);
    if (Array.isArray(v) && v.length) return v;
    await sleep(400);
  }
  return v || [];
}

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const { mini } = await connect();
  step('connected');
  if (process.env.SMOKE_RESET === '1') {
    await evalRetry(mini, function () {
      return new Promise(function (resolve) {
        var app = getApp();
        if (app && app.globalData && app.globalData.store) app.globalData.store.resetAll();
        setTimeout(resolve, 300);
      });
    });
  }
  const shot = async (n) => {
    const file = path.join(SHOTS, n + '.png');
    let last = null;
    for (let i = 0; i < 4; i += 1) {
      try { return await mini.screenshot({ path: file }); } catch (e) { last = e; await sleep(1200); }
    }
    throw last;
  };
  const win = await evalRetry(mini, function () { return wx.getWindowInfo(); });
  step('win');
  const menu = await evalRetry(mini, function () { return wx.getMenuButtonBoundingClientRect(); });
  step('menu');
  const expectPad = win.windowWidth >= 600;
  let page = await go(mini, '/pages/rope/rope');
  step('rope');
  await page.waitFor(800);
  step('wait');
  await evalRetry(mini, function () {
    return new Promise(function (resolve) {
      var p = getCurrentPages().pop();
      var orig = wx.showModal;
      var done = false;
      var finish = function () { if (!done) { done = true; resolve(true); } };
      wx.showModal = function (o) {
        wx.showModal = orig;
        if (o && o.success) o.success({ confirm: true, cancel: false });
        finish();
      };
      try { p.seed(); } catch (e) { wx.showModal = orig; finish(); }
      setTimeout(function () { wx.showModal = orig; finish(); }, 500);
    });
  });
  await page.waitFor(600);
  const clips = await waitArray(mini, page, 'clips');
  step('clips');
  const domClips = { length: await countInPage(mini, '.clip') };
  step('dom');
  assert.ok(clips.length >= 1, 'rope should render at least one clip after seed');
  assert.strictEqual(domClips.length, clips.length, 'rope .clip DOM count must match data.clips');
  assert.strictEqual(await dataOf(mini, 'pad'), expectPad, 'rope pad must follow window width breakpoint');
  step('pad');
  const layoutStyle = await dataOf(mini, 'layoutStyle');
  step('style');
  assert.match(layoutStyle, /--hdr:\d+(\.\d+)?px/, 'layoutStyle exposes header top');
  const headerTop = Number(layoutStyle.match(/--hdr:(\d+(?:\.\d+)?)px/)[1]);
  assert.ok(headerTop >= menu.bottom + 8, 'header must start below the WeChat capsule');
  assert.strictEqual(await countInPage(mini, '.tablet-deco'), expectPad ? 2 : 0, 'rope tablet deco only on tablet');
  step('deco');
  const ropeParts = await queries(mini, ['.brand', '.topchip']);
  const ropeActions = { brand: (ropeParts[0] || [])[0] || null, actions: ropeParts[1] || [] };
  assert.strictEqual(ropeActions.actions.length, 1, 'rope groups the remaining navigation icon');
  assert.ok(ropeActions.brand.width > 0, 'rope title keeps visible space');
  assert.ok(ropeActions.brand.right <= ropeActions.actions[0].left, 'rope title does not overlap navigation icons');
  const ropeFixed = {};
  ropeFixed.topbar = await rectOf(mini, '.topbar'); step('f1');
  ropeFixed.bg = await rectIn(mini, '#bgSwitcher', '.bg-btn'); step('f2');
  ropeFixed.fab = await rectOf(mini, '.fabrow'); step('f3');
  ropeFixed.hero = await rectOf(mini, '.herocard'); step('f4');
  ropeFixed.banner = await rectIn(mini, '#syncBanner', '.banner'); step('f5');
  ropeFixed.mode = await rectIn(mini, '#modeSwitcher', '.mode-switcher'); step('f6');
  assert.ok(ropeFixed.bg.top >= ropeFixed.topbar.top && ropeFixed.bg.bottom <= ropeFixed.topbar.bottom + 1, 'background switcher docks inside the rope top bar');
  assert.ok(ropeFixed.bg.right <= ropeActions.actions[0].left - 8 + 1, 'background switcher keeps an 8px gap before the nav icons');
  assert.ok(!ropeFixed.hero || ropeFixed.bg.bottom <= ropeFixed.hero.top, 'background switcher never covers the hero card');
  assert.ok(!ropeFixed.banner || !ropeFixed.hero || ropeFixed.banner.bottom <= ropeFixed.hero.top, 'sync banner never covers the hero card');
  assert.ok(ropeFixed.fab.bottom <= ropeFixed.mode.top - 8, 'rope fab row clears the mode switcher by 8px');
  await shot('01-rope');

  // 上传半屏：必须能挂载并露出九宫格/控制项（不触发选图，避免依赖媒体选择器）
  const sheetState = await evalRetry(mini, function () {
    return new Promise(function (resolve) {
      const p = getCurrentPages().pop();
      p.setData({ sheetOpen: true, sheetAlbum: '' });
      setTimeout(function () {
        const s = p.selectComponent('#uploadSheet');
        if (!s) { resolve(null); return; }
        resolve({ open: s.data.open, wifiOrig: s.data.wifiOrig });
      }, 300);
    });
  });
  const sheetRect = sheetState ? await rectIn(mini, '#uploadSheet', '.us-sheet') : null;
  const sheetRows = sheetState ? (await rectsIn(mini, '#uploadSheet', '.us-row')).length : 0;
  if (sheetState) { sheetState.sheet = sheetRect; sheetState.rows = sheetRows; }
  assert.ok(sheetState && sheetState.open === true, 'upload sheet mounts when opened');
  assert.ok(sheetState.sheet && sheetState.sheet.height > 200, 'upload sheet covers a usable height');
  assert.ok(sheetState.rows >= 3, 'upload sheet exposes caption/date/location/wifi controls');
  assert.strictEqual(sheetState.wifiOrig, true, 'original backfill defaults to on');
  await sleep(320);
  await shot('01b-upload-sheet');
  await evalRetry(mini, function () {
    const p = getCurrentPages().pop();
    p.setData({ sheetOpen: false });
    return true;
  });

  const albumId = clips[0].id;
  page = await go(mini, '/pages/book/book?album=' + albumId);
  await page.waitFor(800);
  const bookState = await evalRetry(mini, function () {
    const p = getCurrentPages().pop();
    return { path: p.route, options: p.options, albumId: p.albumId, spreadCount: p.data.spreadCount, keys: Object.keys(p.data) };
  });
  if (!(bookState.spreadCount >= 3)) console.log('BOOK DEBUG', JSON.stringify(bookState));
  assert.ok(bookState.spreadCount >= 3, 'book should have cover + >=2 pages');
  assert.ok(!bookState.keys.includes('spreads'), 'book data must not carry the full spreads array');
  assert.ok(!bookState.keys.includes('album'), 'book data must not carry the album object');
  assert.ok(!bookState.keys.includes('current'), 'book data must not duplicate the current page');
  assert.strictEqual(await dataOf(mini, 'pad'), expectPad, 'book pad must follow window width breakpoint');
  assert.strictEqual(await countInPage(mini, '.book-spine'), expectPad ? 1 : 0, 'book spine only on tablet');
  const stage = await evalRetry(mini, function () {
    return new Promise(function (resolve) {
      wx.createSelectorQuery().select('.book-stage').boundingClientRect(function (r) { resolve(r); }).exec();
    });
  });
  assert.ok(stage && stage.height > 0, 'book stage must have a measurable height');
  assert.ok(stage.height <= win.windowHeight, 'book stage must fit the window');
  if (expectPad) assert.ok(stage.width <= 900, 'tablet book stage is capped at 900px');
  console.log('LAYOUT', JSON.stringify({ width: win.windowWidth, height: win.windowHeight, pad: expectPad, headerTop: headerTop, stage: { width: stage.width, height: stage.height } }));
  const bookCover = await evalRetry(mini, function () {
    return new Promise(function (resolve) {
      const p = getCurrentPages().pop();
      const mode = p.selectComponent('#modeSwitcher');
      wx.createSelectorQuery().select('.cover-frame').boundingClientRect(function (frame) {
        wx.createSelectorQuery().select('.cover-photo').boundingClientRect(function (photo) {
          wx.createSelectorQuery().select('.book-foot .btn-primary').boundingClientRect(function (cta) {
            wx.createSelectorQuery().in(mode).select('.mode-switcher').boundingClientRect(function (modeRect) {
              resolve({ frame: frame, photo: photo, cta: cta, mode: modeRect });
            }).exec();
          }).exec();
        }).exec();
      }).exec();
    });
  });
  assert.ok(bookCover.frame && bookCover.frame.width > 0, 'book cover frame must be visible');
  assert.ok(bookCover.photo && bookCover.photo.width > 0, 'book cover uses the first photo as its main visual');
  assert.ok(bookCover.cta.bottom <= bookCover.mode.top - 8, 'book CTA clears the mode switcher by 8px');
  assert.notStrictEqual(await dataOf(mini, 'syncState'), 'online', 'book banner state must be local/offline');
  const idxBefore = await dataOf(mini, 'index');
  await page.callMethod('onTouchStart', { touches: [{ clientX: 300, clientY: 300 }] });
  await page.callMethod('onTouchEnd', { changedTouches: [{ clientX: 120, clientY: 305 }] });
  await page.waitFor(600);
  assert.strictEqual(await dataOf(mini, 'index'), idxBefore + 1, 'book touch swipe should flip forward');
  const actionSel = expectPad ? '.leaf-right .journal-actions .j-action' : '.stack-top .journal-actions .j-action';
  const journalActions = await evalRetry(mini, function (sel) {
    return new Promise(function (resolve) {
      wx.createSelectorQuery().selectAll(sel).boundingClientRect(function (rects) {
        resolve(rects || []);
      }).exec();
    });
  }, actionSel);
  assert.ok(journalActions.length >= 2, 'book renders journal action buttons');
  assert.ok(journalActions.every((r) => r.height >= 44), 'book icon actions keep 44px touch height');
  assert.ok(journalActions[1].left - journalActions[0].right >= 7.5, 'book icon actions keep an 8px gap within subpixel rounding');
  await shot('02-book');

  page = await go(mini, '/pages/gallery/gallery');
  await page.waitFor(800);
  let before = await waitArray(mini, page, 'flatIds', 4000);
  if (!before.length) {
    console.log('GALLERY RETRY');
    page = await go(mini, '/pages/gallery/gallery');
    await page.waitFor(800);
    before = await waitArray(mini, page, 'flatIds');
  }
  assert.ok(before.length >= 1, 'gallery should list at least one photo');
  const baseCols = await dataOf(mini, 'cols');
  const displayCols = await dataOf(mini, 'displayCols');
  if (expectPad) {
    assert.ok(displayCols > baseCols && displayCols <= 8, 'tablet gallery increases columns within cap');
    assert.ok((await countInPage(mini, '.g-month-bow')) >= 1, 'tablet month headers show bow');
  } else {
    assert.strictEqual(displayCols, baseCols, 'phone gallery keeps user columns');
    assert.strictEqual(await countInPage(mini, '.g-month-bow'), 0, 'phone month headers stay compact');
  }
  const firstId = before[0];
  const galleryControls = await evalRetry(mini, function () {
    return new Promise(function (resolve) {
      wx.createSelectorQuery().select('.g-segments').boundingClientRect(function (segments) {
        wx.createSelectorQuery().select('.g-headbtns').boundingClientRect(function (headbtns) {
          wx.createSelectorQuery().select('.g-search').boundingClientRect(function (search) {
            wx.createSelectorQuery().select('.g-cols').boundingClientRect(function (cols) {
              resolve({ segments: segments, headbtns: headbtns, search: search, cols: cols });
            }).exec();
          }).exec();
        }).exec();
      }).exec();
    });
  });
  const minHeadGap = expectPad ? 8 : 4;
  assert.ok(galleryControls.headbtns.left - galleryControls.segments.right >= minHeadGap, 'gallery filter and action groups keep the compact gap');
  assert.ok(galleryControls.search.width >= 120, 'gallery search keeps usable width');
  assert.ok(galleryControls.cols.top >= galleryControls.search.bottom || galleryControls.cols.left - galleryControls.search.right >= 12, 'gallery search and column controls never overlap');
  assert.ok(galleryControls.cols.right <= win.windowWidth, 'gallery column controls stay inside the viewport');
  await page.callMethod('openLightbox', firstId);
  const entryDeadline = Date.now() + 5000;
  while (Date.now() < entryDeadline) {
    const entryStyle = await evalRetry(mini, function () {
      const lightbox = getCurrentPages().pop().selectComponent('#lightbox');
      return lightbox && lightbox.data.entryStyle;
    });
    if (entryStyle === '') break;
    await sleep(100);
  }
  assert.strictEqual(await dataOf(mini, 'lightboxOpen'), true, 'gallery opens the lightbox');
  const lightboxActions = await evalRetry(mini, function () {
    return new Promise(function (resolve) {
      const lightbox = getCurrentPages().pop().selectComponent('#lightbox');
      wx.createSelectorQuery().in(lightbox).selectAll('.lb-action').boundingClientRect(function (rects) {
        resolve(rects || []);
      }).exec();
    });
  });
  assert.strictEqual(lightboxActions.length, 5, 'lightbox renders five actions');
  assert.ok(lightboxActions.every((r) => r.width >= 44 && r.height >= 44), 'lightbox actions keep 44px touch targets');
  for (let i = 1; i < lightboxActions.length; i++) {
    assert.ok(lightboxActions[i].left - lightboxActions[i - 1].right >= 7.5, 'lightbox actions keep an 8px gap within subpixel rounding');
  }
  await shot('04-gallery-lightbox');
  await page.callMethod('closeLightbox');
  page = await go(mini, '/pages/gallery/gallery');
  await page.waitFor(300);
  await page.callMethod('toggleSelectMode');
  await page.waitFor(300);
  await page.callMethod('tapItem', { currentTarget: { dataset: { id: firstId } } });
  await page.waitFor(300);
  assert.deepStrictEqual(await waitArray(mini, page, 'selected'), [firstId], 'gallery tapItem should select first photo');
  await shot('03-gallery-select');
  const afterDelete = await evalRetry(mini, function (id) {
    const p = getCurrentPages().pop();
    const orig = wx.showModal;
    wx.showModal = function (o) { if (o && o.success) o.success({ confirm: true, cancel: false }); };
    p.bulkDelete();
    wx.showModal = orig;
    return p.data.flatIds;
  }, firstId);
  assert.ok(!afterDelete.includes(firstId), 'bulkDelete should soft-delete selected photo');
  const afterRestore = await evalRetry(mini, function (id) {
    const p = getCurrentPages().pop();
    p.store.restorePhoto(id);
    p.refresh();
    return p.data.flatIds;
  }, firstId);
  assert.ok(afterRestore.includes(firstId), 'restorePhoto should bring the photo back');

  const cacheModal = await evalRetry(mini, function () {
    const p = getCurrentPages().pop();
    let cap = null;
    const orig = wx.showModal;
    wx.showModal = function (o) { cap = o; if (o && o.success) o.success({ confirm: true, cancel: false }); };
    p.cacheManage();
    wx.showModal = orig;
    return cap && { title: cap.title, content: cap.content, confirmText: cap.confirmText };
  });
  assert.ok(cacheModal && /^缓存 /.test(cacheModal.title), 'cache manage modal shows usage/limit MB');
  assert.ok(cacheModal.content.indexOf('原图') >= 0, 'cache clear must promise not deleting own originals');
  assert.strictEqual(cacheModal.confirmText, '清空');
  assert.notStrictEqual(await dataOf(mini, 'syncState'), 'online', 'gallery banner state must be local/offline');
  const pending = await dataOf(mini, 'pending');
  assert.ok(typeof pending === 'number' && pending >= 0, 'banner exposes pending count');
  const retried = await evalRetry(mini, function () {
    const p = getCurrentPages().pop();
    const banner = p.selectComponent && p.selectComponent('#syncBanner');
    if (!banner || typeof banner.retry !== 'function') return -1;
    if ((banner.data.state || 'local') === 'local') {
      const orig = wx.reLaunch;
      let url = '';
      wx.reLaunch = function (o) { url = o && o.url; };
      banner.retry();
      wx.reLaunch = orig;
      return url;
    }
    const s = getApp().globalData.sync;
    let n = 0;
    const orig = s.retryNow;
    s.retryNow = function () { n++; };
    banner.retry();
    s.retryNow = orig;
    return n;
  });
  assert.strictEqual(retried, '/pages/bind/bind', 'local sync-banner tap opens bind to configure server');

  const thumb = await evalRetry(mini, function () {
    return new Promise(function (resolve) {
      var MAX = 960;
      var QUALITY = 0.9;
      var canvas = wx.createOffscreenCanvas({ type: '2d', width: MAX, height: MAX });
      var ctx = canvas.getContext('2d');
      var img = canvas.createImage();
      img.onload = function () {
        var scale = Math.min(MAX / img.width, MAX / img.height);
        var w = Math.max(1, Math.round(img.width * scale));
        var h = Math.max(1, Math.round(img.height * scale));
        canvas.width = w;
        canvas.height = h;
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        wx.canvasToTempFilePath({
          canvas: canvas,
          fileType: 'jpg',
          quality: QUALITY,
          success: function (res) {
            var dest = wx.env.USER_DATA_PATH + '/thumb-probe.jpg';
            var fsm = wx.getFileSystemManager();
            try { fsm.copyFileSync(res.tempFilePath, dest); } catch (e) {}
            wx.getImageInfo({
              src: dest,
              success: function (info) {
                var size = 0;
                try { size = fsm.statSync(dest).size; } catch (e) {}
                try { fsm.unlinkSync(dest); } catch (e) {}
                resolve({ width: info.width, height: info.height, size: size });
              },
              fail: function (e) { resolve({ error: (e && e.errMsg) || 'getImageInfo' }); }
            });
          },
          fail: function (e) { resolve({ error: (e && e.errMsg) || 'canvasToTempFilePath' }); }
        });
      };
      img.onerror = function () { resolve({ error: 'image-load' }); };
      img.src = '/theme/starry/backgrounds/opt/bg-01.jpg';
    });
  });
  console.log('THUMB', JSON.stringify(thumb));
  assert.ok(!thumb.error, 'thumbnail probe must produce an image: ' + thumb.error);
  assert.strictEqual(Math.max(thumb.width, thumb.height), 960, 'thumbnail long edge must be 960');
  assert.ok(thumb.size > 0 && thumb.size <= 512 * 1024, 'thumbnail must fit the 512KB server limit');

  // 三模式转场：目标页正确、栈深受控、连点不卡死
  page = await go(mini, '/pages/rope/rope');
  await page.waitFor(600);
  const modeGo = async (mode) => {
    const ok = await evalRetry(mini, function (m) {
      const p = getCurrentPages().pop();
      const sw = p.selectComponent('#modeSwitcher');
      if (!sw || typeof sw.go !== 'function') return false;
      sw.go({ currentTarget: { dataset: { mode: m } } });
      return true;
    }, mode);
    assert.strictEqual(ok, true, 'mode-switcher exposes go()');
    await sleep(900);
  };
  const stackNow = () => evalRetry(mini, function () {
    const pages = getCurrentPages();
    return { len: pages.length, path: pages[pages.length - 1].route };
  });
  await modeGo('gallery');
  let stack = await stackNow();
  assert.strictEqual(stack.path, 'pages/gallery/gallery', 'mode switch reaches gallery');
  assert.ok(stack.len <= 4, 'mode switch keeps the stack shallow, got ' + stack.len);
  await modeGo('rope');
  stack = await stackNow();
  assert.strictEqual(stack.path, 'pages/rope/rope', 'mode switch returns to rope');
  assert.ok(stack.len <= 2, 'returning to an existing mode pops instead of pushing, got ' + stack.len);
  await modeGo('gallery');
  stack = await stackNow();
  assert.strictEqual(stack.path, 'pages/gallery/gallery', 'third switch reaches gallery again');
  assert.ok(stack.len <= 2, 'third switch keeps two pages at most, got ' + stack.len);
  await evalRetry(mini, function () {
    const p = getCurrentPages().pop();
    const sw = p.selectComponent('#modeSwitcher');
    ['gallery', 'book', 'gallery', 'rope', 'gallery'].forEach(function (m) {
      sw.go({ currentTarget: { dataset: { mode: m } } });
    });
    return true;
  });
  await sleep(1200);
  stack = await stackNow();
  assert.ok(stack.len <= 4, 'rapid taps must not grow the stack, got ' + stack.len);
  page = await go(mini, '/pages/rope/rope');
  await page.waitFor(400);

  page = await go(mini, '/pages/bind/bind');
  await page.waitFor(600);
  const bindRects = await evalRetry(mini, function () {
    return new Promise(function (resolve) {
      const p = getCurrentPages().pop();
      const comp = p.selectComponent('#syncBanner');
      wx.createSelectorQuery().select('.bind-card').boundingClientRect(function (c) {
        wx.createSelectorQuery().in(comp).select('.banner').boundingClientRect(function (b) {
          resolve({ banner: b, card: c });
        }).exec();
      }).exec();
    });
  });
  assert.ok(bindRects.banner && bindRects.banner.width > 0, 'bind page must show the sync banner');
  assert.ok(bindRects.banner.top >= menu.bottom, 'bind banner must sit below the WeChat capsule');
  assert.ok(bindRects.banner.left >= 0 && bindRects.banner.right <= win.windowWidth, 'bind banner must stay inside the viewport');
  assert.ok(bindRects.card && bindRects.card.top >= bindRects.banner.bottom - 1, 'bind banner must not overlap the card');
  console.log('BIND', JSON.stringify({ bannerTop: Math.round(bindRects.banner.top), bannerWidth: Math.round(bindRects.banner.width) }));

  // 我们页：双头像/昵称入口必须可见，且头像按钮走 chooseAvatar
  page = await go(mini, '/pages/us/us');
  await page.waitFor(600);
  const usChrome = await evalRetry(mini, function () {
    return new Promise(function (resolve) {
      wx.createSelectorQuery().selectAll('.us-avatar-btn').boundingClientRect(function (avatars) {
        wx.createSelectorQuery().select('.us-name').boundingClientRect(function (name) {
          resolve({ avatars: (avatars || []).length, name: name });
        }).exec();
      }).exec();
    });
  });
  assert.strictEqual(usChrome.avatars, 2, 'us page shows both avatar slots');
  assert.ok(usChrome.name && usChrome.name.width > 0, 'us page exposes the nickname input');
  await shot('05-us');

  console.log('UI-SMOKE PASS');
  try { await mini.close(); } catch (e) {}
  process.exit(0);
})().catch((e) => {
  console.error('UI-SMOKE FAIL', e && e.message ? e.message : String(e));
  if (e && e.stack) console.error(e.stack.split('\n').slice(1, 4).join('\n'));
  process.exit(1);
});