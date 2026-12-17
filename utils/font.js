// 展示字体加载（spec §3）：ZCOOL KuaiLe 子集由自己的服务器提供，离线/失败时回退系统字体。
// 不抛错：字体只是装饰，失败必须静默降级（但把原因交给调用方便于日志）。
const DEFAULT_FAMILY = 'ZCOOL KuaiLe';
const DEFAULT_PATH = '/fonts/zcool-kuaile-subset.woff2';

function fontUrl(serverUrl, path) {
  const p = path || DEFAULT_PATH;
  if (/^https?:\/\//.test(p)) return p;
  const base = String(serverUrl || '').replace(/\/+$/, '');
  return base ? base + p : p;
}

function loadDisplayFont(deps) {
  const d = deps || {};
  const load = d.loadFontFace;
  if (typeof load !== 'function') return Promise.resolve({ loaded: false, reason: 'unsupported' });
  const family = d.family || DEFAULT_FAMILY;
  const url = fontUrl(d.serverUrl, d.path);
  return new Promise((resolve) => {
    try {
      load({
        global: true,
        family: family,
        source: 'url("' + url + '")',
        success: () => resolve({ loaded: true, family: family, url: url }),
        fail: (e) => resolve({ loaded: false, reason: (e && e.errMsg) || 'load-failed', family: family, url: url })
      });
    } catch (e) {
      resolve({ loaded: false, reason: (e && e.message) || 'throw', family: family, url: url });
    }
  });
}

module.exports = { DEFAULT_FAMILY, DEFAULT_PATH, fontUrl, loadDisplayFont };
