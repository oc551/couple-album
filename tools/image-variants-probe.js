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

(async () => {
  const mini = await connect();
  const out = await mini.evaluate(function () {
    return new Promise(function (resolve) {
      var source = '/theme/starry/backgrounds/opt/bg-01.jpg';
      var specs = [
        { max: 320, quality: 0.85 },
        { max: 480, quality: 0.85 },
        { max: 960, quality: 0.9 }
      ];
      var formats = ['jpg', 'webp'];
      var results = [];
      function render(spec, format, done) {
        var canvas = wx.createOffscreenCanvas({ type: '2d', width: spec.max, height: spec.max });
        var ctx = canvas.getContext('2d');
        var img = canvas.createImage();
        img.onload = function () {
          var scale = Math.min(spec.max / img.width, spec.max / img.height, 1);
          var w = Math.max(1, Math.round(img.width * scale));
          var h = Math.max(1, Math.round(img.height * scale));
          canvas.width = w;
          canvas.height = h;
          ctx.clearRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          wx.canvasToTempFilePath({
            canvas: canvas,
            fileType: format,
            quality: spec.quality,
            success: function (res) {
              var size = 0;
              try { size = wx.getFileSystemManager().statSync(res.tempFilePath).size; } catch (e) {}
              try { wx.getFileSystemManager().unlinkSync(res.tempFilePath); } catch (e) {}
              done({ max: spec.max, quality: spec.quality, format: format, width: w, height: h, bytes: size, ok: true });
            },
            fail: function (e) {
              done({ max: spec.max, quality: spec.quality, format: format, ok: false, error: (e && e.errMsg) || 'canvasToTempFilePath fail' });
            }
          });
        };
        img.onerror = function () { done({ max: spec.max, format: format, ok: false, error: 'image-load' }); };
        img.src = source;
      }
      var queue = [];
      specs.forEach(function (spec) {
        formats.forEach(function (format) { queue.push([spec, format]); });
      });
      function next() {
        if (!queue.length) {
          resolve(results);
          return;
        }
        var item = queue.shift();
        render(item[0], item[1], function (result) {
          results.push(result);
          next();
        });
      }
      next();
    });
  });
  console.log('IMAGE_VARIANTS_PROBE ' + JSON.stringify(out));
  try { await mini.close(); } catch (e) {}
})().catch((e) => { console.error('IMAGE_VARIANTS_PROBE_FAIL ' + (e.message || e)); process.exit(1); });
