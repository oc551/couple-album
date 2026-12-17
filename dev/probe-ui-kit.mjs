// dev 探针：rope sceneStyles 单次成本 + 四页截图取证（不写业务数据、不 resetAll）
const { default: automator } = await import('miniprogram-automator');
const cp = await import('node:child_process');
const net = await import('node:net');
const path = await import('node:path');
const fs = await import('node:fs');
const { fileURLToPath } = await import('node:url');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT = path.join(__dirname, '..');
const SHOTS = path.join(PROJECT, 'tools', 'shots');
const CLI = process.env.WX_DEVTOOLS_CLI || process.env.WX_CLI || '';
if (!CLI) throw new Error('WX_DEVTOOLS_CLI is required (WeChat DevTools cli.bat path)');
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

async function connect() {
  const port = await freePort();
  const child = cp.spawn('cmd.exe', ['/d', '/c', CLI, 'auto', '--project', PROJECT, '--auto-port', String(port)], {
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  const deadline = Date.now() + 90000;
  let mini = null;
  while (Date.now() < deadline) {
    try {
      mini = await automator.connect({ wsEndpoint: 'ws://127.0.0.1:' + port });
      break;
    } catch (e) {
      await sleep(1000);
    }
  }
  if (!mini) throw new Error('automator connect timeout');
  await sleep(2500);
  const ready = Date.now() + 90000;
  while (Date.now() < ready) {
    try {
      if (await mini.currentPage()) break;
    } catch (e) {}
    await sleep(1000);
  }
  return mini;
}

async function evalRetry(mini, fn, arg) {
  let last = null;
  for (let i = 0; i < 6; i += 1) {
    try {
      return await mini.evaluate(fn, arg);
    } catch (e) {
      last = e;
      await sleep(1500);
    }
  }
  throw last;
}

async function shot(mini, file) {
  let last = null;
  for (let i = 0; i < 4; i += 1) {
    try {
      return await mini.screenshot({ path: file });
    } catch (e) {
      last = e;
      await sleep(1500);
    }
  }
  throw last;
}

async function go(mini, url) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try {
      const page = await mini.reLaunch(url);
      await sleep(1200);
      if (page) return page;
    } catch (e) {}
    await sleep(1000);
  }
  throw new Error('reLaunch failed ' + url);
}

(async () => {
  const mini = await connect();
  fs.mkdirSync(SHOTS, { recursive: true });
  try {
    await go(mini, '/pages/rope/rope');
    const bench = await evalRetry(mini, function () {
      const page = getCurrentPages().pop();
      const clips = [];
      for (let i = 0; i < 8; i += 1) clips.push({ id: 'probe-' + i, left: i * 90 });
      const t0 = Date.now();
      for (let j = 0; j < 5000; j += 1) page.sceneStyles(clips, -j);
      return { clips: clips.length, calls: 5000, totalMs: Date.now() - t0, perCallMs: (Date.now() - t0) / 5000 };
    });
    console.log('ROPE_SCENE', JSON.stringify(bench));
    await shot(mini, path.join(SHOTS, 'uikit-rope.png'));

    await go(mini, '/pages/gallery/gallery');
    await sleep(1600);
    await shot(mini, path.join(SHOTS, 'uikit-gallery.png'));

    await go(mini, '/pages/book/book');
    await sleep(1600);
    await shot(mini, path.join(SHOTS, 'uikit-book.png'));

    await go(mini, '/pages/us/us');
    await sleep(1600);
    await shot(mini, path.join(SHOTS, 'uikit-us.png'));
    console.log('SHOTS tools/shots/uikit-*.png');
  } finally {
    try {
      mini.disconnect();
    } catch (e) {}
  }
})().catch((e) => {
  console.error('PROBE_FAIL', e && e.message);
  process.exit(1);
});
