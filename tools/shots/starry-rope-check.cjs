// 单次 evaluate 内在页面上下文完成"拖拽 → 取消 → 弹簧归位"校验，避免 automator 反复往返在逐帧时钟下挂起。
const automator = require('miniprogram-automator');
const cp = require('child_process');
const net = require('net');
const path = require('path');
const fs = require('fs');

const CLI = process.env.WX_DEVTOOLS_CLI || process.env.WX_CLI || '';
if (!CLI) throw new Error('WX_DEVTOOLS_CLI is required (WeChat DevTools cli.bat path)');
const PROJECT = path.join(__dirname, '..', '..');
const OUT = __dirname;
const PORT_FILE = path.join(OUT, '.devtools-port');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function withTimeout(promise, ms, label) {
  let timer;
  const guard = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('step timeout: ' + label)), ms);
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
  await sleep(4500);
  return mini;
}

(async () => {
  const report = {};
  let mini;
  try {
    mini = await connect();
    await withTimeout(mini.reLaunch('/pages/rope/rope'), 20000, 'reLaunch');
    await sleep(1800);
    report.result = await withTimeout(mini.evaluate(function () {
      return new Promise(function (resolve) {
        const page = getCurrentPages().pop();
        const clip = page.data.clips[0];
        if (!clip) { resolve({ error: 'no clip' }); return; }
        const rect = page.ropeRect || { left: 0, top: 80 };
        const x = rect.left + clip.left + 50;
        const y = rect.top + clip.top + 90;
        page.onClipTouchStart({ touches: [{ clientX: x, clientY: y, identifier: 0 }], currentTarget: { dataset: { id: clip.id } } });
        page.onPageTouchMove({ touches: [{ clientX: x + 60, clientY: y + 40, identifier: 0 }] });
        const movedStyle = page.data.dragStyle;
        page.onPageTouchCancel();
        const cancelStyle = page.data.dragStyle;
        const t0 = Date.now();
        const poll = function () {
          const now = page.data.dragStyle;
          if (now === '') {
            resolve({ movedStyle: movedStyle, cancelStyle: cancelStyle, clearedMs: Date.now() - t0, dragActive: page.data.drag.active });
            return;
          }
          if (Date.now() - t0 > 4000) {
            resolve({ movedStyle: movedStyle, cancelStyle: cancelStyle, clearedMs: -1, stuckStyle: now, dragActive: page.data.drag.active });
            return;
          }
          setTimeout(poll, 100);
        };
        setTimeout(poll, 100);
      });
    }), 20000, 'rope cancel check');
  } catch (error) {
    report.fatal = (error && error.stack) || String(error);
  } finally {
    fs.writeFileSync(path.join(OUT, 'starry-rope-check.json'), JSON.stringify(report, null, 2), 'utf8');
    console.log(JSON.stringify(report, null, 2));
    process.exit(0);
  }
})();
