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
  const page = await go(mini, '/pages/gallery/gallery');
  await page.waitFor(700);
  await mini.evaluate(function () {
    var p = getCurrentPages().pop();
    p.store.seedDemo();
    p.refresh();
    return true;
  });
  await page.waitFor(900);
  const data = await mini.evaluate(function () {
    return new Promise(function (resolve) {
      var p = getCurrentPages().pop();
      wx.createSelectorQuery().selectAll('.g-item').boundingClientRect(function (items) {
        wx.createSelectorQuery().selectAll('grid-view').boundingClientRect(function (grids) {
          wx.createSelectorQuery().selectAll('.g-month').boundingClientRect(function (months) {
            resolve({
              displayCols: p.data.displayCols,
              gridItemPx: p.data.gridItemPx,
              gridPadding: p.data.gridPadding,
              groups: p.data.groups.map(function (g) { return { key: g.key, total: g.total, items: g.items.length }; }),
              items: (items || []).slice(0, 12),
              grids: grids || [],
              months: months || []
            });
          }).exec();
        }).exec();
      }).exec();
    });
  });
  console.log('GALLERY_PROBE ' + JSON.stringify(data));
  try { await mini.close(); } catch (e) {}
})().catch((e) => { console.error('GALLERY_PROBE_FAIL ' + (e.message || e)); process.exit(1); });
