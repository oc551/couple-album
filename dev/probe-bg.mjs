// dev 探针：切换背景并截图（bg-02 新素材 → bg-01 蕾丝紫幕，最终停在 bg-01）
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
  cp.spawn('cmd.exe', ['/d', '/c', CLI, 'auto', '--project', PROJECT, '--auto-port', String(port)], {
    stdio: ['ignore', 'pipe', 'pipe']
  });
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
  if (!mini) throw new Error('connect timeout');
  await sleep(2500);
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

async function setBg(mini, bgId) {
  return evalRetry(
    mini,
    function (id) {
      const app = getApp();
      const store = app.globalData.store;
      if (!store) return { error: 'store missing' };
      store.setMeta({ bgId: id });
      return { bgId: store.snapshot().meta.bgId };
    },
    bgId
  );
}

(async () => {
  const mini = await connect();
  fs.mkdirSync(SHOTS, { recursive: true });
  try {
    const b2 = await setBg(mini, 'bg-02');
    console.log('SET_BG_02', JSON.stringify(b2));
    await mini.reLaunch('/pages/rope/rope');
    await sleep(1800);
    await shot(mini, path.join(SHOTS, 'bg02-inapp.png'));

    const b1 = await setBg(mini, 'bg-01');
    console.log('SET_BG_01', JSON.stringify(b1));
    await mini.reLaunch('/pages/rope/rope');
    await sleep(1800);
    await shot(mini, path.join(SHOTS, 'bg01-inapp.png'));
    console.log('BG_PROBE_OK');
  } finally {
    try {
      mini.disconnect();
    } catch (e) {}
  }
})().catch((e) => {
  console.error('BG_PROBE_FAIL', e && e.message);
  process.exit(1);
});
