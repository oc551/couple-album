const automator = require('miniprogram-automator');
const cp = require('child_process');
const fs = require('fs');
const net = require('net');
const path = require('path');
const sharp = require('sharp');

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
  child.stdout.on('data', (data) => process.stdout.write(data));
  child.stderr.on('data', (data) => process.stderr.write(data));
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
  if (!mini) throw new Error('DevTools automation connect timeout');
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
      const current = String((page && page.path) || '').replace(/^\//, '');
      if (!current || current === want) return page;
      last = new Error('stale page: got ' + current + ' want ' + want);
    } catch (e) { last = e; }
    await sleep(1000);
  }
  throw last || new Error('reLaunch failed: ' + url);
}

(async () => {
  const { mini } = await connect();
  const page = await go(mini, '/pages/rope/rope');
  await page.waitFor(800);
  await page.callMethod('seed');
  await page.waitFor(600);
  await mini.evaluate(function () {
    var p = getCurrentPages().pop();
    p.store.setMeta({ reduceMotion: true });
    p.refresh();
    return true;
  });
  await sleep(500);
  const shots = path.join(__dirname, 'shots');
  fs.mkdirSync(shots, { recursive: true });
  const beforePath = path.join(shots, 'worklet-probe-before.png');
  const afterPath = path.join(shots, 'worklet-probe-after.png');
  await mini.screenshot({ path: beforePath });
  const result = await mini.evaluate(function () {
    return new Promise(function (resolve) {
      var p = getCurrentPages().pop();
      var base = wx.getAppBaseInfo ? wx.getAppBaseInfo() : {};
      var system = wx.getSystemInfoSync ? wx.getSystemInfoSync() : {};
      var skyline = wx.getSkylineInfoSync ? wx.getSkylineInfoSync() : null;
      var info = {
        sdk: base.SDKVersion || '',
        renderer: system.renderer || '',
        skyline: skyline,
        worklet: !!(wx.worklet && wx.worklet.shared),
        apply: !!(p && p.applyAnimatedStyle)
      };
      if (!info.worklet || !info.apply) {
        info.ok = false;
        info.reason = 'missing worklet or applyAnimatedStyle';
        resolve(info);
        return;
      }
      var value = wx.worklet.shared(0);
      var uiFlag = wx.worklet.shared(0);
      p._probeValue = value;
      p._probeUiFlag = uiFlag;
      var styleId = null;
      try {
        p.applyAnimatedStyle('.herocard', function () {
          'worklet';
          return { transform: 'translateX(' + value.value + 'px)' };
        }, { immediate: true, flush: 'async' }, function (res) {
          styleId = res && res.styleId;
          info.styleId = styleId;
        });
      } catch (error) {
        info.ok = false;
        info.reason = String((error && error.message) || error);
        resolve(info);
        return;
      }
      function read(tag, done) {
        var query = wx.createSelectorQuery();
        query.select('.herocard').boundingClientRect(function (rect) {
          done({ tag: tag, rect: rect || null });
        });
        query.exec();
      }
      setTimeout(function () {
        read('before', function (before) {
          try {
            wx.worklet.runOnUI(function () {
              'worklet';
              uiFlag.value = 1;
              value.value = 90;
            })();
          } catch (error) {
            info.runOnUIError = String((error && error.message) || error);
          }
          setTimeout(function () {
            read('after', function (after) {
              info.before = before;
              info.after = after;
              info.uiFlag = uiFlag.value;
              info.sharedValue = value.value;
              info.ok = !!(info.styleId !== null && info.styleId !== undefined);
              resolve(info);
            });
          }, 300);
        });
      }, 80);
    });
  });
  await sleep(300);
  await mini.screenshot({ path: afterPath });
  await mini.evaluate(function () {
    var p = getCurrentPages().pop();
    if (p._probeValue) p._probeValue.value = 0;
    p.setData({ offset: 120 });
    return p.data.offset;
  });
  await sleep(300);
  const controlPath = path.join(shots, 'worklet-probe-control.png');
  await mini.screenshot({ path: controlPath });
  async function diffRatio(aPath, bPath) {
    const a = await sharp(aPath).raw().toBuffer({ resolveWithObject: true });
    const b = await sharp(bPath).raw().toBuffer({ resolveWithObject: true });
    if (a.info.width !== b.info.width || a.info.height !== b.info.height) return -1;
    let changed = 0;
    for (let i = 0; i < a.data.length; i += a.info.channels) {
      if (Math.abs(a.data[i] - b.data[i]) > 8 || Math.abs(a.data[i + 1] - b.data[i + 1]) > 8 || Math.abs(a.data[i + 2] - b.data[i + 2]) > 8) changed += 1;
    }
    return changed / (a.info.width * a.info.height);
  }
  result.diffRatio = await diffRatio(beforePath, afterPath);
  result.controlDiffRatio = await diffRatio(beforePath, controlPath);
  result.beforeShot = beforePath;
  result.afterShot = afterPath;
  result.controlShot = controlPath;
  console.log('WORKLET_PROBE ' + JSON.stringify(result));
  try { await mini.close(); } catch (e) {}
  if (!result.ok || !(result.diffRatio > 0.01)) process.exit(1);
})().catch((e) => {
  console.error('WORKLET_PROBE_FAIL ' + (e && e.message ? e.message : String(e)));
  process.exit(1);
});
