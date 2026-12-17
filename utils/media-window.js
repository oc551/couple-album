function clampIndex(length, index) {
  if (!length) return 0;
  const n = Number.isFinite(Number(index)) ? Math.round(Number(index)) : 0;
  return Math.max(0, Math.min(length - 1, n));
}

function mediaWindow(list, index) {
  const photos = Array.isArray(list) ? list : [];
  const globalIndex = clampIndex(photos.length, index);
  const slots = [];
  for (let slot = -1; slot <= 1; slot++) {
    const photoIndex = globalIndex + slot;
    if (photoIndex < 0 || photoIndex >= photos.length) continue;
    slots.push({ slot, index: photoIndex, photo: photos[photoIndex] });
  }
  return {
    slots,
    globalIndex,
    current: photos[globalIndex] || null,
    total: photos.length
  };
}

function nextPreloadId(list, index, direction) {
  const photos = Array.isArray(list) ? list : [];
  if (!photos.length) return null;
  const step = direction === 'prev' ? -1 : 1;
  const next = clampIndex(photos.length, index) + step;
  return photos[next] ? photos[next].id : null;
}

function defaultPreloadSrc(item) {
  return item.thumb || item.compPath || item.path || '';
}

// spreads 视图模型（封面 + 真实 page）：只取前后相邻的真实 page，跳过封面/越界/已渲染的 id
function preloadNeighbors(list, index, opts) {
  const spreads = Array.isArray(list) ? list : [];
  if (!spreads.length) return [];
  const o = opts || {};
  const at = clampIndex(spreads.length, index);
  const skip = o.skipIds ? new Set(o.skipIds) : null;
  const resolve = typeof o.resolve === 'function' ? o.resolve : defaultPreloadSrc;
  const seen = new Set();
  const out = [];
  const push = (id, direction) => {
    if (!id || seen.has(id)) return;
    if (skip && skip.has(id)) return;
    const page = spreads.find((item) => item && item.type === 'page' && item.id === id);
    if (!page) return;
    const src = resolve(page) || '';
    if (!src) return;
    seen.add(id);
    out.push({ id: id, src: src, direction: direction });
  };
  push(nextPreloadId(spreads, at, 'prev'), 'prev');
  push(nextPreloadId(spreads, at, 'next'), 'next');
  return out;
}

module.exports = { clampIndex, mediaWindow, nextPreloadId, preloadNeighbors };
