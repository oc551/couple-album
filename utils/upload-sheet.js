// 上传半屏的纯逻辑：提交载荷拼装、就绪判定、逐张进度环 SVG。
// 组件只负责渲染与 I/O，规则集中在这里以便测试。

const RING_COLOR = '#b8447c';

function ringSvg(percent, size, color) {
  const p = Math.max(0, Math.min(100, Number(percent) || 0));
  const s = Number(size) || 56;
  const r = (s - 6) / 2;
  const c = 2 * Math.PI * r;
  const off = c * (1 - p / 100);
  const half = s / 2;
  const raw =
    '<svg xmlns="http://www.w3.org/2000/svg" width="' + s + '" height="' + s + '" viewBox="0 0 ' + s + ' ' + s + '">' +
    '<circle cx="' + half + '" cy="' + half + '" r="' + r + '" fill="none" stroke="rgba(36,31,38,0.28)" stroke-width="3"/>' +
    '<circle cx="' + half + '" cy="' + half + '" r="' + r + '" fill="none" stroke="' + (color || RING_COLOR) + '" stroke-width="3" stroke-linecap="round" stroke-dasharray="' + c + '" stroke-dashoffset="' + off + '" transform="rotate(-90 ' + half + ' ' + half + ')"/></svg>';
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(raw);
}

function readyCount(items) {
  return (items || []).filter((it) => it && it.item && !it.failed).length;
}

// 还有任何一张在处理中/失败时不允许提交，避免半成品入 store
function canSubmit(items) {
  const list = items || [];
  if (!list.length) return false;
  return list.every((it) => it && it.item && !it.failed) && readyCount(list) === list.length;
}

// 把半屏条目拼成 store.addPhotos 的入参：文案/日期/位置/原图补传开关在这里落值
function toStoreItems(items, opts) {
  const o = opts || {};
  const caption = String(o.caption || '').trim().slice(0, 500);
  const wifiOrig = o.wifiOrig !== false;
  const loc = o.location && typeof o.location.lat === 'number' && typeof o.location.lng === 'number' ? o.location : null;
  return (items || [])
    .filter((it) => it && it.item && !it.failed)
    .map((it) => {
      const out = Object.assign({}, it.item);
      if (caption) out.caption = caption;
      if (o.takenAt) out.takenAt = o.takenAt;
      if (loc) {
        out.lat = loc.lat;
        out.lng = loc.lng;
        if (loc.city) out.city = loc.city;
        if (loc.place && !out.place) out.place = loc.place;
      }
      out.origStatus = wifiOrig ? 'pending' : 'skipped';
      return out;
    });
}

// 关闭/移除半屏条目时需回收的文件：只回已处理成功的条目（失败条目可能只落了部分文件）
function orphanPhotos(items) {
  return (items || [])
    .filter((it) => it && it.item && !it.failed)
    .map((it) => ({
      path: it.item.path,
      thumb: it.item.thumb,
      thumb320: it.item.thumb320,
      thumb480: it.item.thumb480,
      compPath: it.item.compPath
    }));
}

function errorSummary(err) {
  const text = String((err && (err.message || err.errMsg)) || err || '').trim();
  if (!text) return '处理失败';
  if (/space|disk|ENOSPC|storage|full/i.test(text)) return '存储空间不足';
  if (/timeout|timed out|超时/i.test(text)) return '处理超时';
  if (/cancel|取消/i.test(text)) return '已取消';
  return text.length > 30 ? text.slice(0, 30) + '…' : text;
}

// 提交后立即推进上传/同步：在线触发 flush 与 retryNow，离线走现有 G 方案密文信箱
function kickUploads(store, app) {
  const meta = store && typeof store.snapshot === 'function' ? store.snapshot().meta : null;
  const g = app && app.globalData ? app.globalData : null;
  if (!meta || !meta.serverUrl || !g) return null;
  const sync = g.sync;
  const online = !!(sync && typeof sync.state === 'function' && sync.state() === 'online');
  if (online) {
    const after = () => {
      if (sync && typeof sync.retryNow === 'function') sync.retryNow();
    };
    const up = g.uploader;
    if (up && typeof up.flush === 'function') {
      let task;
      try {
        task = up.flush();
      } catch (e) {
        task = Promise.reject(e);
      }
      return Promise.resolve(task).then(after, () => {
        after();
        return null;
      });
    }
    after();
    return null;
  }
  if (typeof g.ossFlush !== 'function') return null;
  let pending;
  try {
    pending = g.ossFlush();
  } catch (e) {
    pending = Promise.reject(e);
  }
  return Promise.resolve(pending)
    .then((r) => {
      if (!r) return r;
      if (!r.uploaded && r.queued) wx.showToast({ title: '需要电脑开机补充上传凭证', icon: 'none' });
      else if (r.failed) wx.showToast({ title: '离线投递失败 ' + r.failed + ' 张，稍后自动重试', icon: 'none' });
      return r;
    })
    .catch(() => {
      wx.showToast({ title: '离线投递失败，稍后自动重试', icon: 'none' });
      return null;
    });
}

module.exports = { ringSvg, readyCount, canSubmit, toStoreItems, orphanPhotos, errorSummary, kickUploads };
