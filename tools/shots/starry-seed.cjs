// 把取证用测试照片灌入小程序：写进 USER_DATA_PATH，再用 store 公开 API 建相册 + 加照片。
// 仅用于 DevTools 取证，不触碰 seedDemo 真源，不入库。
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
const FIXTURES = path.join(OUT, 'fixtures');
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
  console.error('[devtools] launched on port ' + port);
  await sleep(4500);
  return mini;
}

(async () => {
  const report = {};
  let mini;
  try {
    mini = await connect();
    const files = fs.readdirSync(FIXTURES).filter((f) => /^test-photo-\d+\.png$/.test(f)).sort();
    report.files = files;
    // 单张 base64 约 80KB，逐张 evaluate 避免单条消息过大；写入仍只走 USER_DATA_PATH。
    const written = [];
    for (const name of files) {
      const b64 = fs.readFileSync(path.join(FIXTURES, name)).toString('base64');
      const one = await withTimeout(mini.evaluate(function (item) {
        return new Promise(function (resolve) {
          const fsm = wx.getFileSystemManager();
          const dir = wx.env.USER_DATA_PATH + '/starry-fixtures';
          try { fsm.mkdirSync(dir, true); } catch (e) {}
          const target = dir + '/' + item.name;
          try {
            fsm.writeFileSync(target, item.b64, 'base64');
            resolve({ target, size: fsm.statSync(target).size });
          } catch (e) {
            resolve({ error: 'write failed: ' + item.name + ' ' + (e && e.message) });
          }
        });
      }, { name, b64 }), 30000, 'write ' + name);
      if (!one || one.error) { report.writeError = one; throw new Error('fixture write failed: ' + JSON.stringify(one)); }
      written.push(one.target);
    }
    report.written = written;
    report.result = await withTimeout(mini.evaluate(function (paths) {
      return new Promise(function (resolve) {
        const store = require('utils/store.js').getStore();
        const album = store.createAlbum({ title: '取证 · 3D 动效验证', order: 0.1 });
        const photos = paths.map((p, i) => ({
          path: p,
          caption: '测试照片 ' + (i + 1),
          takenAt: Date.now() - (paths.length - i) * 86400000,
          place: '成都 · 取证',
          tags: ['取证']
        }));
        const added = store.addPhotos(album.id, photos);
        store.setMeta({ lastAlbumId: album.id });
        resolve({ albumId: album.id, photoIds: added.map((p) => p.id) });
      });
    }, written), 30000, 'seed album');
  } catch (error) {
    report.fatal = error.stack || String(error);
  } finally {
    fs.writeFileSync(path.join(OUT, 'starry-seed.json'), JSON.stringify(report, null, 2), 'utf8');
    console.log(JSON.stringify(report, null, 2));
    process.exit(0);
  }
})();
