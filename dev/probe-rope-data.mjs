// dev 探针：rope 页数据体检（recent/lastYear 是否有内容、缩略图路径是否为空）
const { default: automator } = await import('miniprogram-automator');
const cp = await import('node:child_process');
const net = await import('node:net');
const path = await import('node:path');
const { fileURLToPath } = await import('node:url');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT = path.join(__dirname, '..');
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

async function evalRetry(mini, fn) {
  let last = null;
  for (let i = 0; i < 6; i += 1) {
    try {
      return await mini.evaluate(fn);
    } catch (e) {
      last = e;
      await sleep(1500);
    }
  }
  throw last;
}

(async () => {
  const mini = await connect();
  try {
    await mini.reLaunch('/pages/rope/rope');
    await sleep(2000);
    const data = await evalRetry(mini, function () {
      const p = getCurrentPages().pop();
      const d = p.data;
      const pick = (arr) => (arr || []).slice(0, 3).map((x) => ({ id: x.id, thumb320: x.thumb320, thumb: x.thumb }));
      return {
        recentLen: (d.recent || []).length,
        lastYearLen: (d.lastYear || []).length,
        clips: (d.clips || []).length,
        empty: d.empty,
        recent: pick(d.recent),
        lastYear: pick(d.lastYear),
        windowWidth: p.windowWidth,
        ropeRect: p.ropeRect || null
      };
    });
    console.log('ROPE_DATA', JSON.stringify(data, null, 2));
  } finally {
    try {
      mini.disconnect();
    } catch (e) {}
  }
})().catch((e) => {
  console.error('DATA_PROBE_FAIL', e && e.message);
  process.exit(1);
});
