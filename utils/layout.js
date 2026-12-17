const TABLET_MIN = 600;
const TABLET_UNIT = 0.8;
const PHONE_BASE = 750;
const MODE_BOTTOM_PHONE = 12;
const MODE_BOTTOM_TABLET = 16;
const MODE_HEIGHT_TABLET = 92;
const BOTTOM_GAP = 8;

function clamp(n, lo, hi) {
  return Math.min(hi, Math.max(lo, n));
}

function num(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function computeLayout(win, menu) {
  const info = win || {};
  const width = num(info.windowWidth, 375);
  const height = num(info.windowHeight, 667);
  const screenHeight = num(info.screenHeight, height);
  const statusBarHeight = num(info.statusBarHeight, 0);
  const safe = info.safeArea || {};
  const safeTop = Math.max(statusBarHeight, num(safe.top, 0));
  const bottomEdge = num(safe.bottom, screenHeight);
  const safeBottom = Math.max(0, screenHeight - bottomEdge);
  const menuBottom = menu && num(menu.bottom, 0) > 0 ? num(menu.bottom, 0) : 0;
  const headerTop = Math.max(safeTop + 44, menuBottom ? menuBottom + 10 : 0);
  const pad = width >= TABLET_MIN;
  const landscape = width > height;
  const gutter = pad ? 24 : clamp(Math.round(width * 0.032), 12, 16);
  const unit = pad ? TABLET_UNIT : width / PHONE_BASE;
  const modeBottom = safeBottom + (pad ? MODE_BOTTOM_TABLET : MODE_BOTTOM_PHONE);
  const modeHeight = pad ? MODE_HEIGHT_TABLET : 26 * unit + Math.max(96 * unit, 44);
  const modeTop = height - modeBottom - modeHeight;
  const bottomReserve = modeBottom + modeHeight + BOTTOM_GAP;
  const style = '--hdr:' + headerTop + 'px;--sab:' + safeBottom + 'px;--gut:' + gutter + 'px;--ms-bottom:' + modeBottom + 'px;--ms-height:' + r3(modeHeight) + 'px;--bottom-reserve:' + r3(bottomReserve) + 'px;';
  return {
    width,
    height,
    screenHeight,
    safeTop,
    safeBottom,
    headerTop,
    pad,
    landscape,
    gutter,
    unit,
    modeBottom,
    modeHeight,
    modeTop,
    bottomReserve,
    style
  };
}

function galleryCols(base, pad, landscape) {
  const b = clamp(Math.round(num(base, 3)), 2, 5);
  if (!pad) return b;
  return Math.min(8, b + (landscape ? 4 : 3));
}

// 竖屏书页给手账右页更多宽度（左叶 45% / 右叶 55%）；平板与横屏保持对半
const PORTRAIT_LEFT_RATIO = 0.45;

function bookLeafRatio(layout) {
  const l = layout || computeLayout({}, null);
  return l.pad || l.landscape ? 0.5 : PORTRAIT_LEFT_RATIO;
}

function bookLeafHalf(layout, ratio) {
  const l = layout || computeLayout({}, null);
  const stageW = l.pad ? Math.min(900, l.width - 48) : l.width - (40 * l.width) / PHONE_BASE;
  const r = typeof ratio === 'number' ? ratio : 0.5;
  return Math.max(0, stageW * r);
}

function ropeUnit(layout) {
  return (layout || computeLayout({}, null)).unit;
}

const ROPE_TOP = 60;
const ROPE_SAG = 74;
const ROPE_BOX_RPX = 240;
const ROPE_BOX_PAD_PX = 192;

function ropeSag(sway) {
  const n = Number(sway);
  return ROPE_SAG + (Number.isFinite(n) ? clamp(n, -22, 22) : 0);
}

function ropeY(t, sway) {
  return ROPE_TOP + ropeSag(sway) * 4 * t * (1 - t);
}

function ropeBoxH(pad, unit) {
  return pad ? ROPE_BOX_PAD_PX : ROPE_BOX_RPX * unit;
}

function ropeTilt(id) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 997;
  return (h % 13) - 6;
}

function ropeGeometry(width, unit, count) {
  const pad = width >= TABLET_MIN;
  const albumW = 176 * unit;
  const slot = albumW * 1.35;
  const trackW = Math.max(width * 1.6, (count + 1) * slot);
  const edge = albumW / 2 + 10 * unit;
  return { pad, albumW, slot, trackW, tMin: edge / trackW, tMax: 1 - edge / trackW };
}

function ropePoint(order, geometry, unit, sway) {
  const t = clamp(order, geometry.tMin, geometry.tMax);
  return {
    t,
    left: t * geometry.trackW,
    top: ropeY(t, sway) * unit
  };
}

function ropeOrderFromX(x, geometry) {
  return clamp(x / geometry.trackW, geometry.tMin, geometry.tMax);
}

function ropeGrabOffset(touch, anchor, albumW) {
  const t = touch || {};
  const a = anchor || {};
  const x = num(t.clientX, a.left || 0);
  const y = num(t.clientY, a.top || 0);
  return { x: x - (a.left || 0) + albumW / 2, y: y - (a.top || 0) };
}

function ropeDragPosition(pointer, grab) {
  const p = pointer || {};
  const g = grab || {};
  return { left: num(p.clientX, 0) - num(g.x, 0), top: num(p.clientY, 0) - num(g.y, 0) };
}

function pointInRect(x, y, rect) {
  if (!rect) return false;
  const left = num(rect.left, 0);
  const top = num(rect.top, 0);
  const width = Math.max(0, num(rect.width, 0));
  const height = Math.max(0, num(rect.height, 0));
  return x >= left && x <= left + width && y >= top && y <= top + height;
}

const ROPE_EDGE_ZONE = 48;
const ROPE_EDGE_SPEED = 520;
const ROPE_DRAG_KEEP = 44;
const ROPE_DRAG_TOP = 8;
const ROPE_DRAG_BOTTOM_KEEP = 48;

function edgePanInfo(x, width, zone) {
  const w = Math.max(0, num(width, 0));
  const z = Math.max(1, num(zone, ROPE_EDGE_ZONE));
  const px = num(x, 0);
  if (!w || px >= z && px <= w - z) return { active: false, direction: 0, depth: 0 };
  if (px < z) return { active: true, direction: 1, depth: Math.min(1, Math.max(0, (z - px) / z)) };
  return { active: true, direction: -1, depth: Math.min(1, Math.max(0, (px - (w - z)) / z)) };
}

function dragBounds(winW, winH, cardW, cardH) {
  const w = Math.max(0, num(winW, 0));
  const h = Math.max(0, num(winH, 0));
  const cw = Math.max(1, num(cardW, 88));
  const ch = Math.max(1, num(cardH, 220));
  const keep = Math.min(ROPE_DRAG_KEEP, cw);
  return {
    minLeft: -cw + keep,
    maxLeft: Math.max(-cw + keep, w - keep),
    minTop: ROPE_DRAG_TOP,
    maxTop: Math.max(ROPE_DRAG_TOP, h - Math.min(ROPE_DRAG_BOTTOM_KEEP, ch))
  };
}

function softClamp(value, min, max, resistance, cap) {
  const v = num(value, 0);
  const lo = num(min, v);
  const hi = Math.max(lo, num(max, v));
  const r = Number.isFinite(Number(resistance)) && Number(resistance) >= 0 ? Number(resistance) : 0.25;
  const c = Number.isFinite(Number(cap)) && Number(cap) >= 0 ? Number(cap) : 24;
  if (v < lo) return lo - Math.min(c, (lo - v) * r);
  if (v > hi) return hi + Math.min(c, (v - hi) * r);
  return v;
}

function trashHit(rect, x, y, sticky) {
  if (!rect) return false;
  const margin = sticky ? 10 : 0;
  return pointInRect(x, y, {
    left: num(rect.left, 0) - margin,
    top: num(rect.top, 0) - margin,
    width: Math.max(0, num(rect.width, 0)) + margin * 2,
    height: Math.max(0, num(rect.height, 0)) + margin * 2
  });
}

function sampleDragVelocity(samples, windowMs) {
  const list = Array.isArray(samples) ? samples : [];
  if (list.length < 2) return { x: 0, y: 0 };
  const last = list[list.length - 1];
  const windowSize = num(windowMs, 100);
  const recent = list.filter((sample) => last.t - sample.t <= windowSize);
  if (recent.length < 2) return { x: 0, y: 0 };
  const first = recent[0];
  const dt = last.t - first.t;
  if (!dt) return { x: 0, y: 0 };
  return { x: (last.x - first.x) * 1000 / dt, y: (last.y - first.y) * 1000 / dt };
}

function ropeNextOrder(orders) {
  const sorted = (orders || []).slice().sort((a, b) => a - b);
  if (!sorted.length) return 0.5;
  const bounds = [0.06].concat(sorted, [0.94]);
  let best = 0.5;
  let gap = -1;
  for (let i = 1; i < bounds.length; i++) {
    const g = bounds[i] - bounds[i - 1];
    if (g > gap) {
      gap = g;
      best = (bounds[i] + bounds[i - 1]) / 2;
    }
  }
  return best;
}

function r3(n) {
  return Math.round(n * 1000) / 1000;
}

// 二次贝塞尔在 x 上线性、y 上恰为 ropeY，保证画出的绳与夹子锚点是同一条曲线
function ropeSvg(geometry, unit, colors, sway) {
  const c = colors || { rope: '#241f26', stitch: '#8f7fa8' };
  const W = r3(geometry.trackW);
  const H = r3(ropeBoxH(geometry.pad, unit));
  const y0 = r3(ropeY(0) * unit);
  const yc = r3((ROPE_TOP + 2 * ropeSag(sway)) * unit);
  const cx = r3(W / 2);
  const off = r3(5.6 * unit);
  const d = 'M0,' + y0 + ' Q' + cx + ',' + yc + ' ' + W + ',' + y0;
  const d2 = 'M0,' + r3(y0 + off) + ' Q' + cx + ',' + r3(yc + off) + ' ' + W + ',' + r3(y0 + off);
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none">' +
    '<path d="' + d + '" fill="none" stroke="' + c.rope + '" stroke-width="' + r3(4.4 * unit) + '"/>' +
    '<path d="' + d2 + '" fill="none" stroke="' + c.stitch + '" stroke-width="' + r3(2 * unit) + '" stroke-dasharray="' + r3(3.2 * unit) + ' ' + r3(2.4 * unit) + '"/></svg>'
  );
}

function currentWindow(size) {
  let info = {};
  try {
    if (typeof wx !== 'undefined') {
      info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
    }
  } catch (e) {
    info = {};
  }
  if (size) info = Object.assign({}, info, size);
  return info;
}

function currentMenu() {
  try {
    if (typeof wx !== 'undefined' && wx.getMenuButtonBoundingClientRect) {
      return wx.getMenuButtonBoundingClientRect();
    }
  } catch (e) {}
  return null;
}

function current() {
  return computeLayout(currentWindow(), currentMenu());
}

function attach(page) {
  const apply = (size) => {
    const m = computeLayout(currentWindow(size), currentMenu());
    page._layout = m;
    page.setData({ pad: m.pad, layoutStyle: m.style });
    return m;
  };
  page.applyLayout = (res) => {
    const m = apply(res && res.size);
    if (typeof page.onLayoutChange === 'function') page.onLayoutChange(m);
    return m;
  };
  return apply();
}

module.exports = {
  TABLET_MIN,
  TABLET_UNIT,
  computeLayout,
  galleryCols,
  bookLeafHalf,
  bookLeafRatio,
  PORTRAIT_LEFT_RATIO,
  ropeUnit,
  ropeY,
  ropeBoxH,
  ropeTilt,
  ropeGeometry,
  ropePoint,
  ropeOrderFromX,
  ropeGrabOffset,
  ropeDragPosition,
  pointInRect,
  ROPE_EDGE_ZONE,
  ROPE_EDGE_SPEED,
  edgePanInfo,
  dragBounds,
  softClamp,
  trashHit,
  sampleDragVelocity,
  ropeNextOrder,
  ropeSvg,
  current,
  attach
};