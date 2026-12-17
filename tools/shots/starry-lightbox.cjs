const automator = require('miniprogram-automator');
const cp = require('child_process');
const net = require('net');
const path = require('path');
const fs = require('fs');

const CLI = process.env.WX_DEVTOOLS_CLI || process.env.WX_CLI || '';
if (!CLI) throw new Error('WX_DEVTOOLS_CLI is required (WeChat DevTools cli.bat path)');
const PROJECT = path.join(__dirname, '..', '..');
const OUT = __dirname;
const STEP_MS = 20000;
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

// 复用常驻 DevTools：优先连上次记录的自动化端口，连得上就不再拉起 cli（避免反复弹窗）。
const PORT_FILE = path.join(OUT, '.devtools-port');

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
  let last = null;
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

async function go(mini, url) {
  const want = url.replace(/^\//, '').split('?')[0];
  const deadline = Date.now() + 30000;
  let last = null;
  while (Date.now() < deadline) {
    try {
      const page = await withTimeout(mini.reLaunch(url), STEP_MS, 'reLaunch ' + want);
      await page.waitFor(900);
      const current = String((page && page.path) || '').replace(/^\//, '');
      if (!current || current === want) {
        const readyDeadline = Date.now() + 15000;
        while (Date.now() < readyDeadline) {
          const ok = await withTimeout(page.$('.page').then((el) => el && el.size()).then((s) => !!(s && s.width > 0 && s.height > 0)).catch(() => false), 5000, 'root-size').catch(() => false);
          // 栈顶门槛：根节点有尺寸后 automator 页面栈可能仍未刷新（page is not on top of page stack），
          // 用 page.data() 轻探一次，通过才视为真正可操作。
          const stacked = ok ? await withTimeout(page.data('pad').then(() => true).catch(() => false), 5000, 'stack-top').catch(() => false) : false;
          if (stacked) return page;
          await sleep(300);
        }
        return page;
      }
      last = new Error('stale page: ' + current + ' want ' + want);
    } catch (error) {
      last = error;
    }
    await sleep(1000);
  }
  throw last || new Error('reLaunch failed: ' + url);
}

(async () => {
  const report = { steps: [], errors: [] };
  let mini;
  const step = async (label, fn) => {
    report.steps.push(label);
    try {
      return await withTimeout(Promise.resolve().then(fn), STEP_MS, label);
    } catch (error) {
      report.errors.push(label + ' :: ' + (error.message || String(error)));
      return null;
    }
  };
  try {
    mini = await connect();
    const page = await go(mini, '/pages/gallery/gallery');
    await sleep(800);
    report.gallery = await step('gallery summary', () => page.data('groups').then((g) => g.map((x) => ({ n: x.items.length, first: x.items[0] && x.items[0].id }))));
    const firstId = report.gallery && report.gallery[0] && report.gallery[0].first;
    if (!firstId) throw new Error('no photo in gallery');
    // 宫格节点必须已布局（非零尺寸）再 tap，否则 openLightbox 的 boundingClientRect 回传 null，FLIP 入场无从计算。
    const gridReady = await step('grid node laid out', async () => {
      const deadline = Date.now() + 12000;
      while (Date.now() < deadline) {
        const el = await page.$('#g-' + firstId);
        const size = el ? await el.size() : null;
        if (size && size.width > 0 && size.height > 0) return size;
        await sleep(300);
      }
      throw new Error('grid node never laid out: ' + firstId);
    });
    report.gridSize = gridReady;
    const tapOk = await step('tap first photo', async () => {
      const el = await page.$('#g-' + firstId);
      if (!el) throw new Error('photo node missing: ' + firstId);
      await el.tap();
      return true;
    });
    if (tapOk) {
      const snap = () => step('lightbox snapshot', async () => {
        const lb = await page.$('lightbox');
        if (!lb) return { present: false };
        const data = await lb.data();
        const probe = await lb.callMethod('__probeClock').catch(() => null);
        return {
          present: true,
          visible: data.visible,
          slots: (data.slots || []).map((s) => ({ slot: s.slot, id: s.id, media: s.media })),
          index: data.index,
          swiperCurrent: data.swiperCurrent,
          entryStyle: data.entryStyle,
          chromeOpacity: data.chromeOpacity,
          veilOpacity: data.veilOpacity,
          zoom: data.zoom,
          sourceRect: data.sourceRect,
          sourceId: data.sourceId,
          probe: probe
        };
      });
      await sleep(120);
      report.lightboxEarly = await snap();
      await sleep(900);
      report.lightboxSettled = await snap();
      report.imageProbe = await step('image node probe', async () => {
        const lb = await page.$('lightbox');
        const data = await lb.data();
        const activeSlot = (data.slots || []).find((s) => s.slot === 0);
        // 只查当前槽（slot===0）：相邻槽被 swiper 放在视口外，size() 会回 0，不代表布局塌陷。
        const items = await lb.$$('swiper-item');
        const perItem = [];
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          const img = await it.$('.lb-image');
          const area = await it.$('.lb-zoom-area');
          perItem.push({
            i,
            item: await it.size(),
            area: area ? await area.size() : null,
            image: img ? await img.size() : null
          });
        }
        const cur = activeSlot || {};
        return { itemCount: items.length, perItem, src: cur.path, thumb: cur.thumb, media: cur.media };
      });
      await sleep(600);
      report.openShot = path.join(OUT, 'starry-10-lightbox-open.png');
      await step('screenshot lightbox open', () => mini.screenshot({ path: report.openShot }));
      report.close = await step('lightbox close', async () => {
        const lb = await page.$('lightbox');
        await lb.callMethod('close');
        await sleep(1000);
        const open = await page.data('lightboxOpen');
        return { lightboxOpen: open };
      });
      report.galleryAfterClose = await step('gallery intact', () => page.data('groups').then((g) => g.reduce((a, x) => a + x.items.length, 0)));
    }
  } catch (error) {
    report.fatal = error.stack || String(error);
  } finally {
    // 不 disconnect：保留 DevTools 常驻与自动化端口，下次脚本直接复用，避免反复拉起弹窗。
    fs.writeFileSync(path.join(OUT, 'starry-lightbox.json'), JSON.stringify(report, null, 2), 'utf8');
    console.log(JSON.stringify(report, null, 2));
    process.exit(0);
  }
})();
