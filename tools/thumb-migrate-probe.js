const automator = require('miniprogram-automator');
const cp = require('child_process');
const net = require('net');
const path = require('path');

const CLI = process.env.WX_DEVTOOLS_CLI || process.env.WX_CLI || '';
if (!CLI) throw new Error('WX_DEVTOOLS_CLI is required (WeChat DevTools cli.bat path)');
const PROJECT = process.env.WX_PROJECT ? path.resolve(process.env.WX_PROJECT) : path.join(__dirname, '..');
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

(async () => {
  const mini = await connect();
  await go(mini, '/pages/gallery/gallery');
  const result = await mini.evaluate(function () {
    return new Promise(function (resolve, reject) {
      var app = getApp();
      var store = app.globalData.store;
      var fs = wx.getFileSystemManager();
      var dir = wx.env.USER_DATA_PATH + '/ca-photos';
      try { fs.accessSync(dir); } catch (e) { fs.mkdirSync(dir, true); }
      var canvas = wx.createOffscreenCanvas({ type: '2d', width: 800, height: 600 });
      var ctx = canvas.getContext('2d');
      var img = canvas.createImage();
      img.onload = function () {
        ctx.drawImage(img, 0, 0, 800, 600);
        wx.canvasToTempFilePath({
          canvas: canvas,
          fileType: 'jpg',
          quality: 0.9,
          success: function (shot) {
            var original = dir + '/legacy-probe.jpg';
            var oldThumb = dir + '/legacy-probe-960.jpg';
            try {
              fs.copyFileSync(shot.tempFilePath, original);
              fs.copyFileSync(shot.tempFilePath, oldThumb);
            } catch (e) {
              reject(e);
              return;
            }
            store.resetAll();
            var album = store.createAlbum({ title: 'legacy migration probe' });
            var photo = store.addPhotos(album.id, [{
              path: original,
              thumb: oldThumb,
              media: 'image',
              caption: 'legacy migration probe'
            }])[0];
            var before = {
              thumb: photo.thumb,
              has320: !!photo.thumb320,
              has480: !!photo.thumb480,
              outbox: store.takeOutbox(1000).length
            };
            app.globalData.migrateThumbs(10).then(function (first) {
              var after = store.photoById(photo.id);
              var page = getCurrentPages().pop();
              page.refresh();
              var group = (page.data.groups || []).filter(function (g) {
                return g.items.some(function (item) { return item.id === photo.id; });
              })[0];
              var view = group && group.items.filter(function (item) { return item.id === photo.id; })[0];
              return app.globalData.migrateThumbs(10).then(function (second) {
                var final = store.photoById(photo.id);
                function size(p) {
                  try { return fs.statSync(p).size; } catch (e) { return -1; }
                }
                function info(p, done) {
                  wx.getImageInfo({ src: p, success: function (r) { done({ width: r.width, height: r.height }); }, fail: function () { done(null); } });
                }
                info(final.thumb320, function (i320) {
                  info(final.thumb480, function (i480) {
                    resolve({
                      before: before,
                      first: first,
                      second: second,
                      after: {
                        thumb: final.thumb,
                        thumb320: final.thumb320 || '',
                        thumb480: final.thumb480 || '',
                        info320: i320,
                        info480: i480,
                        outbox: store.takeOutbox(1000).length,
                        files: {
                          original: size(original),
                          oldThumb: size(oldThumb),
                          thumb320: size(final.thumb320 || ''),
                          thumb480: size(final.thumb480 || '')
                        },
                        galleryThumb: view ? view.thumb : '',
                        galleryUses320: !!(view && final.thumb320 && view.thumb === final.thumb320)
                      }
                    });
                  });
                });
              });
            }).catch(reject);
          },
          fail: function (e) { reject(new Error((e && e.errMsg) || 'canvasToTempFilePath')); }
        });
      };
      img.onerror = function () { reject(new Error('image-load')); };
      img.src = '/theme/starry/backgrounds/opt/bg-01.jpg';
    });
  });
  console.log('THUMB_MIGRATE_PROBE ' + JSON.stringify(result));
  try { await mini.close(); } catch (e) {}
})().catch((e) => {
  console.error('THUMB_MIGRATE_PROBE_FAIL ' + (e && e.message ? e.message : String(e)));
  process.exit(1);
});
