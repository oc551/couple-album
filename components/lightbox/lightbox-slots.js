const EDGE_PREFIX = 'edge:';

function edgeId(photoId) {
  return EDGE_PREFIX + photoId;
}

function isEdgeId(id) {
  return typeof id === 'string' && id.indexOf(EDGE_PREFIX) === 0;
}

function decorateSlot(entry, relSlot, decorate) {
  const view = decorate(entry.photo);
  if (!view) return null;
  return Object.assign({}, view, {
    photoId: entry.photo,
    slot: relSlot,
    globalIndex: entry.index
  });
}

// 边界回弹占位：显示当前照片本身，滑到边界外时像橡皮筋一样回到同一张，不暴露空白页。
function edgeSlot(curView, relSlot, globalIndex) {
  return Object.assign({}, curView, {
    id: edgeId(curView.id),
    photoId: curView.id,
    slot: relSlot,
    globalIndex: globalIndex,
    edge: true
  });
}

// 返回按 swiper 物理槽位排列的 slots：
// total>=3 时 3 槽环形布局（circular swiper），当前照片固定在 position，
// 下一张在 (position+1)%3，上一张在 (position+2)%3；缺失的邻居用当前照片占位。
// total===2 时按全局顺序排列两张，total===1 时只有当前照片。
function buildSlots(win, position, decorate, currentView) {
  const total = win.total;
  const g = win.globalIndex;
  const curEntry = win.slots.find((entry) => entry.index === g);
  if (!curEntry) return [];
  const curView = currentView || decorate(curEntry.photo);
  if (!curView) return [];
  const current = Object.assign({}, curView, { photoId: curEntry.photo, slot: 0, globalIndex: g });
  if (total <= 1) return [current];
  if (total === 2) {
    const out = [];
    win.slots
      .slice()
      .sort((a, b) => a.index - b.index)
      .forEach((entry) => {
        const view = entry.index === g ? current : decorateSlot(entry, entry.index - g, decorate);
        if (view) out.push(view);
      });
    return out;
  }
  let p = Number.isInteger(position) ? position : 1;
  p = ((p % 3) + 3) % 3;
  const arr = new Array(3);
  arr[p] = current;
  const nextEntry = win.slots.find((entry) => entry.index === g + 1);
  arr[(p + 1) % 3] = (nextEntry && decorateSlot(nextEntry, 1, decorate)) || edgeSlot(curView, 1, g);
  const prevEntry = win.slots.find((entry) => entry.index === g - 1);
  arr[(p + 2) % 3] = (prevEntry && decorateSlot(prevEntry, -1, decorate)) || edgeSlot(curView, -1, g);
  return arr;
}

function centerPosition(slots) {
  const list = Array.isArray(slots) ? slots : [];
  for (let i = 0; i < list.length; i += 1) {
    if (list[i] && list[i].slot === 0 && !list[i].edge) return i;
  }
  return -1;
}

function slotsSignature(slots) {
  return (Array.isArray(slots) ? slots : [])
    .map((s) => [
      s.id,
      s.photoId,
      s.slot,
      s.globalIndex,
      s.edge ? 1 : 0,
      s.media || '',
      s.displayPath || '',
      s.path || '',
      s.thumb || '',
      s.compPath || '',
      s.duration || 0
    ].join('~'))
    .join('|');
}

module.exports = { EDGE_PREFIX, edgeId, isEdgeId, buildSlots, centerPosition, slotsSignature };
