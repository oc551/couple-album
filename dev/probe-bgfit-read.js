const automator = require('miniprogram-automator');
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
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}
async function evalRetry(mini, fn) {
  let last = null;
  for (let i = 0; i < 8; i += 1) {
    try { return await mini.evaluate(fn); } catch (e) { last = e; await sleep(1500); }
  }
  throw last;
}

(async () => {
  const port = await freePort();
  cp.spawn('cmd.exe', ['/d', '/c', CLI, 'auto', '--project', PROJECT, '--auto-port', String(port)], { stdio: 'ignore' });
  let mini = null;
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    try { mini = await automator.connect({ wsEndpoint: 'ws://127.0.0.1:' + port }); break; } catch (e) {}
    await sleep(1000);
  }
  if (!mini) throw new Error('connect timeout');
  await sleep(2500);
  await evalRetry(mini, function () { return wx.getWindowInfo(); });
  await evalRetry(mini, function (id) { getApp().globalData.store.setMeta({ bgId: id }); return true; }, process.argv[2] || 'bg-06');
  await mini.reLaunch('/pages/us/us');
  await sleep(3000);
  const info = await evalRetry(mini, function () {
    return new Promise(function (resolve) {
      const p = getCurrentPages().pop();
      wx.createSelectorQuery().select('.bg-layer').fields({ dataset: true }, function (res) {
        resolve({ route: p.route, bgUrl: p.data.bgUrl, fit: res && res.dataset && res.dataset.fit });
      }).exec();
    });
  });
  console.log('FIT_INFO', JSON.stringify(info));
  await mini.close();
})().catch((e) => { console.error('FAIL', e && e.message); process.exit(1); });
