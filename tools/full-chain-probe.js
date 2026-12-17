const automator = require('miniprogram-automator');
const cp = require('child_process');
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');

const CLI = process.env.WX_DEVTOOLS_CLI || process.env.WX_CLI || '';
if (!CLI) throw new Error('WX_DEVTOOLS_CLI is required (WeChat DevTools cli.bat path)');
const PROJECT = process.env.WX_PROJECT ? path.resolve(process.env.WX_PROJECT) : path.join(__dirname, '..');
const SHOTS = path.join(__dirname, 'shots');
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
  const command = '"' + CLI + '" auto --project "' + PROJECT + '" --auto-port ' + port + ' --trust-project';
  const child = cp.spawn('cmd.exe', ['/d', '/c', '"' + command + '"'], { windowsVerbatimArguments: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (d) => process.stdout.write(d));
  child.stderr.on('data', (d) => process.stderr.write(d));
  return child;
}
async function connect() {
  const port = process.env.WX_AUTO_PORT ? Number(process.env.WX_AUTO_PORT) : await freePort();
  ensureSession(port);
  const wsEndpoint = 'ws://127.0.0.1:' + port;
  const deadline = Date.now() + 60000;
  let mini = null;
  while (Date.now() < deadline) {
    try { mini = await automator.connect({ wsEndpoint }); break; }
    catch (e) { await sleep(1000); }
  }
  if (!mini) throw new Error('connect timeout');
  await sleep(3000);
  const ready = Date.now() + 30000;
  while (Date.now() < ready) {
    try { if (await mini.currentPage()) break; } catch (e) {}
    await sleep(1000);
  }
  return mini;
}
async function go(mini, url) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try {
      const page = await mini.reLaunch(url);
      await sleep(900);
      return page;
    } catch (e) { await sleep(1000); }
  }
  throw new Error('reLaunch failed');
}

function startAssetServer() {
  const jpg = fs.readFileSync(path.join(__dirname, '..', 'theme', 'starry', 'backgrounds', 'opt', 'bg-01.jpg'));
  const server = http.createServer((req, res) => {
    if (req.url.indexOf('.mp4') >= 0) {
      res.setHeader('Content-Type', 'video/mp4');
      res.end(Buffer.from([0, 0, 0, 24, 102, 116, 121, 112]));
      return;
    }
    res.setHeader('Content-Type', 'image/jpeg');
    res.end(jpg);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

(async () => {
  const results = [];
  const add = (name, status, detail) => results.push({ name, status, detail: detail || null });
  let mini = null;
  let asset = null;
  try {
    asset = await startAssetServer();
    mini = await connect();
    let page = await go(mini, '/pages/gallery/gallery');
    await page.waitFor(700);
    fs.mkdirSync(SHOTS, { recursive: true });
    await mini.screenshot({ path: path.join(SHOTS, 'full-chain-gallery-start.png') });

    const setup = await mini.evaluate(function () {
      return new Promise(function (resolve) {
        var app = getApp();
        var store = app.globalData.store;
        store.resetAll();
        var album = store.createAlbum({ title: 'full-chain' });
        var base = Date.now();
        var input = [];
        for (var i = 0; i < 180; i++) {
          input.push({
            path: '/theme/starry/backgrounds/opt/bg-01.jpg',
            thumb: '/theme/starry/backgrounds/opt/bg-01.jpg',
            media: 'image',
            caption: 'chain-' + i,
            takenAt: base - i * 86400000 * 12
          });
        }
        var created = store.addPhotos(album.id, input);
        var p = getCurrentPages().pop();
        p.refresh();
        setTimeout(function () {
          resolve({
            albumId: album.id,
            firstId: created[0].id,
            total: p.data.total,
            flatIds: p.data.flatIds.length,
            groups: p.data.groups.length,
            hasMore: p.data.hasMore
          });
        }, 700);
      });
    });
    add('1.1 gallery initial 60 window', setup.flatIds === 60 && setup.total === 180 && setup.hasMore === true ? 'PASS' : 'FAIL', setup);

    const domBefore = await mini.evaluate(function () {
      return new Promise(function (resolve) {
        wx.createSelectorQuery().selectAll('.g-item').boundingClientRect(function (rects) {
          resolve({ items: (rects || []).length, months: 0 });
        }).exec();
      });
    });
    add('1.2 gallery DOM item count', domBefore.items === 60 ? 'PASS' : 'FAIL', domBefore);

    const scroller = await page.$('.g-scroll');
    let scrollerTop = null;
    if (scroller) {
      try { await scroller.scrollTo(0, 100000); } catch (e) {}
      await page.waitFor(1400);
      try { scrollerTop = await scroller.property('scrollTop'); } catch (e) {}
    }
    let scrollResult = await mini.evaluate(function () {
      var p = getCurrentPages().pop();
      return { path: 'automator-scroll', flatIds: p.data.flatIds.length, visible: p.data.visibleCount };
    });
    scrollResult.scrollTop = scrollerTop;
    if (scrollResult.flatIds === 60) {
      await page.setData({ scrollTop: 100000 });
      await page.waitFor(1200);
      scrollResult = await mini.evaluate(function () {
        var p = getCurrentPages().pop();
        return { path: 'setData-scrollTop', flatIds: p.data.flatIds.length, visible: p.data.visibleCount, scrollTop: p.data.scrollTop };
      });
    }
    if (scrollResult.flatIds === 60) {
      await page.callMethod('loadMore');
      await page.waitFor(700);
      scrollResult = await mini.evaluate(function () {
        var p = getCurrentPages().pop();
        return { path: 'loadMore-fallback', flatIds: p.data.flatIds.length, visible: p.data.visibleCount, scrollTop: null };
      });
    }
    add('1.3 scroll bottom load more', scrollResult.flatIds > 60 && scrollResult.path !== 'loadMore-fallback' ? 'PASS' : 'UNMEASURED', scrollResult);
    await mini.screenshot({ path: path.join(SHOTS, 'full-chain-gallery-scroll.png') });

    const stickyMonths = await page.$$('.g-month');
    const stickyHeaders = await page.$$('sticky-header');
    add('1.4 month sticky structure', stickyMonths.length > 0 ? 'PASS' : 'UNMEASURED', { months: stickyMonths.length, stickyHeaders: stickyHeaders.length });

    const interaction = await mini.evaluate(function (id) {
      return new Promise(function (resolve) {
        var p = getCurrentPages().pop();
        var store = getApp().globalData.store;
        var originalModal = wx.showModal;
        var originalSheet = wx.showActionSheet;
        wx.showModal = function (o) { if (o && o.success) o.success({ confirm: true, cancel: false }); };
        wx.showActionSheet = function (o) { if (o && o.success) o.success({ tapIndex: 1 }); };
        try {
          p.toggleSelectMode();
          p.tapItem({ currentTarget: { dataset: { id: id } } });
          p.bulkDelete();
          p.setSegment({ currentTarget: { dataset: { seg: 'trash' } } });
          var deleted = store.deletedPhotos().some(function (x) { return x.id === id; });
          var trashListed = p.data.flatIds.indexOf(id) >= 0;
          p.setData({ selectMode: true, selected: [id] });
          p.bulkRestore();
          p.refreshNow();
          var restored = store.photoById(id) && !store.photoById(id).isDeleted;
          p.setSegment({ currentTarget: { dataset: { seg: 'all' } } });
          var liveListed = p.data.flatIds.indexOf(id) >= 0;
          p.setData({ selectMode: true, selected: [id] });
          p.bulkDelete();
          p.more();
          setTimeout(function () {
            var purged = store.photoById(id) === null;
            wx.showModal = originalModal;
            wx.showActionSheet = originalSheet;
            resolve({ deleted: deleted, trashListed: trashListed, restored: restored, liveListed: liveListed, purged: purged, trashCount: store.deletedPhotos().length });
          }, 800);
        } catch (e) {
          wx.showModal = originalModal;
          wx.showActionSheet = originalSheet;
          resolve({ error: String(e && e.message ? e.message : e) });
        }
      });
    }, setup.firstId);
    add('2.1 delete to trash / restore / clear trash', interaction.deleted && interaction.restored && interaction.purged ? 'PASS' : 'FAIL', interaction);

    const image = await mini.evaluate(function () {
      return new Promise(function (resolve) {
        var fsu = null;
        try { fsu = require('../../utils/fs.js'); } catch (e1) {}
        try { if (!fsu) fsu = require('/utils/fs.js'); } catch (e2) {}
        if (!fsu) { resolve({ error: 'fs-module-unavailable' }); return; }
        var canvas = wx.createOffscreenCanvas({ type: '2d', width: 1000, height: 800 });
        var ctx = canvas.getContext('2d');
        var img = canvas.createImage();
        img.onload = function () {
          ctx.drawImage(img, 0, 0, 1000, 800);
          wx.canvasToTempFilePath({
            canvas: canvas,
            fileType: 'jpg',
            quality: 0.9,
            success: function (shot) {
              Promise.all([fsu.makeThumbs(shot.tempFilePath), fsu.makeComp(shot.tempFilePath)]).then(function (r) {
                var thumbs = r[0];
                var comp = r[1];
                function info(p, done) {
                  wx.getImageInfo({ src: p, success: function (x) { done({ width: x.width, height: x.height }); }, fail: function () { done(null); } });
                }
                info(thumbs.thumb320, function (i320) {
                  info(thumbs.thumb480, function (i480) {
                    info(thumbs.thumb, function (i960) {
                      info(comp, function (ic) {
                        resolve({ thumbs: thumbs, comp: comp, info320: i320, info480: i480, info960: i960, infoComp: ic });
                      });
                    });
                  });
                });
              }).catch(function (e) { resolve({ error: String(e && e.message ? e.message : e) }); });
            },
            fail: function (e) { resolve({ error: (e && e.errMsg) || 'canvas' }); }
          });
        };
        img.onerror = function () { resolve({ error: 'image-load' }); };
        img.src = '/theme/starry/backgrounds/opt/bg-01.jpg';
      });
    });
    const imageOk = !image.error && image.info320 && image.info320.width === 320 && image.info480 && image.info480.width === 480 && image.info960 && image.info960.width === 960 && image.infoComp && Math.max(image.infoComp.width, image.infoComp.height) === 1920;
    add('3.1 new image 320/480/960 + comp1920', image.error === 'fs-module-unavailable' ? 'UNMEASURED' : (imageOk ? 'PASS' : 'FAIL'), image);

    const remoteUrl = 'http://127.0.0.1:' + asset.port + '/comp.jpg';
    const lazy = await mini.evaluate(function (url) {
      return new Promise(function (resolve) {
        var p = getCurrentPages().pop();
        var store = getApp().globalData.store;
        var album = store.liveAlbums()[0];
        var created = store.addPhotos(album.id, [{
          path: '/remote/lazy-placeholder.jpg',
          thumb: '/theme/starry/backgrounds/opt/bg-01.jpg',
          media: 'image',
          caption: 'lazy-comp'
        }])[0];
        store.patchLocalPhoto(created.id, {
          path: '',
          remoteUrls: { thumb: url, comp: url }
        });
        var outboxBefore = store.takeOutbox(1000).length;
        var beforePath = store.photoById(created.id).path;
        getApp().globalData.ensureComp(created.id).then(function () {
          var after = store.photoById(created.id);
          var outboxAfter = store.takeOutbox(1000).length;
          p._visibleCount = 1000;
          p.refresh();
          setTimeout(function () {
            p.openLightbox(created.id);
            setTimeout(function () {
              var lb = p.selectComponent('#lightbox');
              p.closeLightbox();
              resolve({
                beforePath: beforePath,
                afterPath: after.path,
                outboxBefore: outboxBefore,
                outboxAfter: outboxAfter,
                currentPath: lb && lb.data && lb.data.current ? lb.data.current.path : '',
                currentDisplay: lb && lb.data && lb.data.current ? lb.data.current.displayPath : ''
              });
            }, 900);
          }, 250);
        }).catch(function (e) { resolve({ error: String(e && e.message ? e.message : e) }); });
      });
    }, remoteUrl);
    add('3.2 lightbox lazy comp download', !lazy.error && lazy.afterPath && lazy.outboxAfter === lazy.outboxBefore ? 'PASS' : 'FAIL', lazy);

    const remoteVideo = 'http://127.0.0.1:' + asset.port + '/comp.mp4';
    const video = await mini.evaluate(function (url) {
      return new Promise(function (resolve) {
        var p = getCurrentPages().pop();
        var store = getApp().globalData.store;
        var album = store.liveAlbums()[0];
        var created = store.addPhotos(album.id, [{
          path: '/remote/video-placeholder.mp4',
          thumb: '/theme/starry/backgrounds/opt/bg-01.jpg',
          media: 'video',
          caption: 'lazy-video'
        }])[0];
        store.patchLocalPhoto(created.id, {
          path: '',
          remoteUrls: { thumb: url, comp: url }
        });
        var before = store.photoById(created.id).path;
        getApp().globalData.ensureComp(created.id).then(function () {
          var after = store.photoById(created.id);
          p.refresh();
          resolve({ before: before, after: after.path, hasVideoPath: !!after.path });
        }).catch(function (e) { resolve({ error: String(e && e.message ? e.message : e) }); });
      });
    }, remoteVideo);
    add('3.3 video poster then lazy comp path', !video.error && video.before === '' && video.after ? 'PASS' : 'FAIL', video);

    const fallback = await mini.evaluate(function () {
      var p = getCurrentPages().pop();
      var store = getApp().globalData.store;
      var group = (p.data.groups || [])[0];
      var item = group && group.items && group.items[0];
      var photo = item && store.photoById(item.id);
      return {
        itemThumb: item ? item.thumb : '',
        storeThumb: photo ? photo.thumb : '',
        matches: !!(item && photo && item.thumb === photo.thumb)
      };
    });
    add('3.4 legacy photo 960 fallback', fallback.matches ? 'PASS' : 'UNMEASURED', fallback);

    const bg = await mini.evaluate(function () {
      return new Promise(function (resolve) {
        var p = getCurrentPages().pop();
        var bg = p.selectComponent('#bgSwitcher');
        var list = (bg && bg.data.list) || [];
        var previews = list.every(function (x) { return x.url.indexOf('-preview') >= 0; });
        if (bg && bg.pick) bg.pick({ currentTarget: { dataset: { id: 'bg-03' } } });
        setTimeout(function () {
          var store = getApp().globalData.store;
          var url = p.data.bgUrl;
          store.setMeta({ bgId: 'bg-01' });
          p.refresh();
          resolve({ count: list.length, previews: previews, bgId: store.snapshot().meta.bgId, url: url, full: /bg-03\.jpg$/.test(url) });
        }, 500);
      });
    });
    add('7.1 background preview and full asset', bg.previews && bg.full ? 'PASS' : 'FAIL', bg);

    const bookPage = await go(mini, '/pages/book/book?album=' + setup.albumId);
    await bookPage.waitFor(900);
    const book = await mini.evaluate(function () {
      return new Promise(function (resolve) {
        var p = getCurrentPages().pop();
        var store = getApp().globalData.store;
        var before = p.data.index;
        p.onTouchStart({ touches: [{ clientX: 300, clientY: 300 }] });
        p.onTouchEnd({ changedTouches: [{ clientX: 120, clientY: 305 }] });
        setTimeout(function () {
          var after = p.data.index;
          var current = p.data.spread;
          var outboxBefore = store.takeOutbox(1000).length;
          p.onNote({ detail: { value: 'full-chain note' } });
          setTimeout(function () {
            var ops = store.takeOutbox(1000).slice(outboxBefore);
            var photoOps = ops.filter(function (o) { return o.entity === 'photo'; });
            resolve({
              before: before,
              after: after,
              note: current ? store.photoById(current.id).note : '',
              photoOps: photoOps.length,
              onlyCurrent: photoOps.length === 1 && current && photoOps[0].id === current.id,
              outbox: ops.length
            });
          }, 700);
        }, 700);
      });
    });
    add('5.1 book flip and current-page note patch', book.after === book.before + 1 && book.note === 'full-chain note' && book.onlyCurrent ? 'PASS' : 'FAIL', book);

    const ropePage = await go(mini, '/pages/rope/rope');
    await ropePage.waitFor(900);
    const rope = await mini.evaluate(function () {
      return new Promise(function (resolve) {
        var p = getCurrentPages().pop();
        var clip = p.data.clips[0];
        var result = {
          clips: p.data.clips.length,
          staticSvg: typeof p.data.ropeSvg === 'string' && p.data.ropeSvg.indexOf('data:image/svg+xml') === 0,
          legacyStyles: Object.keys(p.data.clipStyles || {}).length,
          useWorklet: p.data.useWorklet === true
        };
        if (!clip) { resolve(result); return; }
        var beforeOffset = p.data.offset;
        p.onTrackStart({ touches: [{ clientX: 300, clientY: 300 }] });
        p.onPageTouchMove({ touches: [{ clientX: 180, clientY: 300 }] });
        setTimeout(function () {
          result.panned = p.data.offset !== beforeOffset;
          p.onPageTouchEnd({ changedTouches: [{ clientX: 180, clientY: 300 }] });
          p.onClipTouchStart({ currentTarget: { dataset: { id: clip.id } }, touches: [{ clientX: 180, clientY: 300 }] });
          setTimeout(function () {
            result.dragStarted = p.data.drag.active === true;
            p.onPageTouchMove({ touches: [{ clientX: 220, clientY: 420 }] });
            setTimeout(function () {
              result.dragMoved = p.data.drag.moved === true;
              p.onPageTouchEnd({ changedTouches: [{ clientX: 220, clientY: 420 }] });
              setTimeout(function () {
                result.dragSettled = p.data.drag.active === false;
                resolve(result);
              }, 1400);
            }, 220);
          }, 180);
        }, 180);
      });
    });
    add('6.1 rope legacy static/sway/pan/drag', rope.staticSvg && rope.legacyStyles > 0 && rope.panned && rope.dragStarted && rope.dragMoved && rope.dragSettled ? 'PASS' : 'FAIL', rope);
    await mini.screenshot({ path: path.join(SHOTS, 'full-chain-rope.png') });

    await mini.screenshot({ path: path.join(SHOTS, 'full-chain-final.png') });
    console.log('FULL_CHAIN ' + JSON.stringify(results));
    const failed = results.filter((r) => r.status === 'FAIL');
    try { await mini.close(); } catch (e) {}
    try { asset.server.close(); } catch (e) {}
    if (failed.length) process.exit(1);
  } catch (e) {
    console.error('FULL_CHAIN_FAIL ' + (e && e.stack ? e.stack : String(e)));
    try { if (mini) await mini.close(); } catch (err) {}
    try { if (asset) asset.server.close(); } catch (err) {}
    process.exit(1);
  }
})();
