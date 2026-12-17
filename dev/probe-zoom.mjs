// dev 探针：灯箱缩放期 setData 次数（P0 跟手度验收）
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

(async () => {
  const mini = await connect();
  try {
    await mini.reLaunch('/pages/gallery/gallery');
    await sleep(2000);
    const total = await evalRetry(mini, function () {
      return getCurrentPages()[0].data.total;
    });
    console.log('GALLERY_TOTAL', total);
    if (!total) {
      console.log('SKIP_NO_PHOTOS');
      return;
    }
    const opened = await evalRetry(mini, function () {
      const p = getCurrentPages().pop();
      const ids = p.data.flatIds || [];
      if (!ids.length) return false;
      p.setData({ lightboxOpen: true, lightboxIds: ids, lightboxStart: 0, lightboxSourceId: ids[0] });
      return true;
    });
    if (!opened) throw new Error('no photo ids');
    await sleep(1400);
    const result = await evalRetry(mini, function () {
      const pages = getCurrentPages();
      const lb = pages[pages.length - 1].selectComponent('#lightbox');
      if (!lb) return { error: 'lightbox missing' };
      let calls = 0;
      const orig = lb.setData.bind(lb);
      lb.setData = function (patch, cb) {
        calls += 1;
        return orig(patch, cb);
      };
      const before = lb.data.zoom;
      for (let i = 0; i < 60; i += 1) {
        lb.onZoom({ currentTarget: { dataset: { slot: 0 } }, detail: { scale: 1.2 + i * 0.01 } });
      }
      const mid = lb.data.zoom;
      const callsPinch = calls;
      lb.onZoomEnd({ currentTarget: { dataset: { slot: 0 } }, detail: { scale: 1.79 } });
      const callsEnd = calls - callsPinch;
      lb.onMediaTap();
      lb.onMediaTap();
      const afterTap = lb.data.zoom;
      lb.setData = orig;
      return { before, mid, callsPinch, callsEnd, afterTap };
    });
    console.log('ZOOM_SETDATA', JSON.stringify(result));
    if (result.error) throw new Error(result.error);
    if (result.callsPinch > 1) throw new Error('pinch must not setData per frame, got ' + result.callsPinch);
    if (result.callsEnd !== 1) throw new Error('scale end must sync exactly once, got ' + result.callsEnd);
    if (result.afterTap !== 1 && result.afterTap !== 2) throw new Error('double tap broken, zoom=' + result.afterTap);
    console.log('ZOOM_OK');
  } finally {
    try {
      mini.disconnect();
    } catch (e) {}
  }
})().catch((e) => {
  console.error('ZOOM_PROBE_FAIL', e && e.message);
  process.exit(1);
});
