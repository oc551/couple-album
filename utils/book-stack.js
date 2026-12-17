const DEPTH = 2;

function toCard(spread, depth) {
  return {
    id: spread.id,
    media: spread.media,
    thumb: spread.thumb,
    dateText: spread.dateText,
    place: spread.place || '',
    caption: spread.caption || '',
    note: spread.note || '',
    liked: !!spread.liked,
    likeCount: spread.likeCount || 0,
    isCover: false,
    depth: depth
  };
}

function toCoverCard(cover, depth) {
  const c = cover || {};
  return {
    id: c.id || null,
    media: c.media || 'image',
    thumb: c.thumb || '',
    dateText: c.dateText || '',
    place: '',
    caption: c.caption || '',
    note: '',
    liked: false,
    likeCount: 0,
    isCover: true,
    depth: depth
  };
}

// 空闲态下层窗口：index 之后 size 张照片卡；封面不产出卡；越界返回 []；不改动入参
function stackWindow(spreads, index, size) {
  const list = Array.isArray(spreads) ? spreads : [];
  const n = typeof size === 'number' ? size : DEPTH;
  const out = [];
  for (let k = 1; k <= n; k++) {
    const spread = list[index + k];
    if (!spread || spread.type !== 'page') continue;
    out.push(toCard(spread, k));
  }
  return out;
}

// 翻页态下层窗口：向后翻取之后 size 张；向前翻只揭示前一张（被翻走的旧卡不再露出）
// 向前翻到封面时用 cover 描述符合成一张下层卡，否则下层为空、露出的是当前页副本
function stackReveal(spreads, index, dir, size, cover) {
  const list = Array.isArray(spreads) ? spreads : [];
  if (dir === 'prev') {
    const spread = list[index - 1];
    if (!spread) return [];
    if (spread.type === 'cover') return cover ? [toCoverCard(cover, 1)] : [];
    return [toCard(spread, 1)];
  }
  return stackWindow(list, index, size);
}

module.exports = { DEPTH, stackWindow, stackReveal };
