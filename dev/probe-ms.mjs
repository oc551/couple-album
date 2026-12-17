// dev 探针：组件作用域内 kit 是否生效（组件自身 createSelectorQuery 取 ms-btn 尺寸）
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

function readButtons(mini) {
  return evalRetry(mini, function () {
    const pages = getCurrentPages();
    const sw = pages[pages.length - 1].selectComponent('#modeSwitcher');
    if (!sw) return { error: 'component missing' };
    return new Promise(function (resolve) {
      sw.createSelectorQuery()
        .selectAll('.ms-btn')
        .boundingClientRect(function (r) {
          resolve({
            probe: !!sw.data.probe,
            rects: (r || []).map(function (x) {
              return { width: Math.round(x.width * 100) / 100, left: Math.round(x.left * 100) / 100 };
            })
          });
        })
        .exec();
    });
  });
}

(async () => {
  const mini = await connect();
  try {
    await mini.reLaunch('/pages/gallery/gallery');
    await sleep(2000);
    const before = await readButtons(mini);
    await evalRetry(mini, function () {
      const pages = getCurrentPages();
      const sw = pages[pages.length - 1].selectComponent('#modeSwitcher');
      sw.setData({ probe: true });
      return true;
    });
    await sleep(600);
    const after = await readButtons(mini);
    await evalRetry(mini, function () {
      const pages = getCurrentPages();
      const sw = pages[pages.length - 1].selectComponent('#modeSwitcher');
      sw.setData({ probe: false });
      return true;
    });
    const ratio = before.rects.length && after.rects.length ? before.rects[1].width / after.rects[1].width : 0;
    console.log('MS_COMPONENT', JSON.stringify({ before, after, ratio: Math.round(ratio * 1000) / 1000 }));
    if (!before.rects.length || !after.rects.length) throw new Error('ms-btn rects missing');
    if (!(ratio > 1.05 && ratio < 1.15)) throw new Error('k-press-sm style not applied in component scope, ratio=' + ratio);
    console.log('COMPONENT_KIT_OK');
  } finally {
    try {
      mini.disconnect();
    } catch (e) {}
  }
})().catch((e) => {
  console.error('MS_PROBE_FAIL', e && e.message);
  process.exit(1);
});
