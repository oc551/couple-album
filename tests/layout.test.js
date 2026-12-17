const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { computeLayout, galleryCols, bookLeafHalf, ropeUnit, ropeY, ropeTilt, ropeGeometry, ropePoint, ropeOrderFromX, ropeSvg, ropeBoxH, ropeGrabOffset, ropeDragPosition, pointInRect, sampleDragVelocity } = require('../utils/layout.js');

test('ropeSvg default bytes stay identical while injected colors only replace the two strokes', () => {
  const cases = [
    [375, 0.5, 5, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 712.8 120" preserveAspectRatio="none"><path d="M0,30 Q356.4,104 712.8,30" fill="none" stroke="#241f26" stroke-width="2.2"/><path d="M0,32.8 Q356.4,106.8 712.8,32.8" fill="none" stroke="#8f7fa8" stroke-width="1" stroke-dasharray="1.6 1.2"/></svg>'],
    [834, 0.8, 12, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2471.04 192" preserveAspectRatio="none"><path d="M0,48 Q1235.52,166.4 2471.04,48" fill="none" stroke="#241f26" stroke-width="3.52"/><path d="M0,52.48 Q1235.52,170.88 2471.04,52.48" fill="none" stroke="#8f7fa8" stroke-width="1.6" stroke-dasharray="2.56 1.92"/></svg>'],
    [390, 0.52, 3, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 624 124.8" preserveAspectRatio="none"><path d="M0,31.2 Q312,108.16 624,31.2" fill="none" stroke="#241f26" stroke-width="2.288"/><path d="M0,34.112 Q312,111.072 624,34.112" fill="none" stroke="#8f7fa8" stroke-width="1.04" stroke-dasharray="1.664 1.248"/></svg>']
  ];
  for (const [width, unit, count, before] of cases) {
    const g = ropeGeometry(width, unit, count);
    assert.strictEqual(ropeSvg(g, unit), before);
    const colored = ropeSvg(g, unit, { rope: '#0b1026', stitch: '#f5b942' });
    assert.strictEqual(colored, before.replace('#241f26', '#0b1026').replace('#8f7fa8', '#f5b942'));
    assert.doesNotMatch(colored, /#241f26|#8f7fa8/);
    assert.strictEqual(ropeSvg(g, unit), before, 'injection must not mutate the default');
  }
});

function win(width, height, status, safeBottom, screenHeight) {
  return {
    windowWidth: width,
    windowHeight: height,
    screenWidth: width,
    screenHeight: screenHeight || height,
    statusBarHeight: status,
    safeArea: { top: status, bottom: safeBottom === undefined ? height : safeBottom }
  };
}

test('phone 360 uses compact layout and capsule-safe header', () => {
  const l = computeLayout(win(360, 800, 28, 776), { bottom: 64 });
  assert.strictEqual(l.pad, false);
  assert.strictEqual(l.landscape, false);
  assert.strictEqual(l.headerTop, 74);
  assert.strictEqual(l.safeBottom, 24);
  assert.strictEqual(l.gutter, 12);
  assert.strictEqual(l.unit, 0.48);
  assert.strictEqual(galleryCols(3, l.pad, l.landscape), 3);
  assert.ok(Math.abs(bookLeafHalf(l) - 170.4) < 0.01);
  assert.ok(Math.abs(ropeUnit(l) - 0.48) < 0.0001);
});

test('phone 390 uses iPhone notch insets', () => {
  const l = computeLayout(win(390, 844, 47, 810), { bottom: 83 });
  assert.strictEqual(l.pad, false);
  assert.strictEqual(l.headerTop, 93);
  assert.strictEqual(l.safeBottom, 34);
  assert.strictEqual(l.gutter, 12);
  assert.ok(Math.abs(l.unit - 0.52) < 0.0001);
});

test('wide phone 448 stays compact and gets a larger gutter', () => {
  const l = computeLayout(win(448, 924, 24, 900), { bottom: 60 });
  assert.strictEqual(l.pad, false);
  assert.strictEqual(l.headerTop, 70);
  assert.strictEqual(l.gutter, 14);
  assert.strictEqual(l.safeBottom, 24);
});

test('iPad 11 portrait is tablet with 6 default columns', () => {
  const l = computeLayout(win(834, 1210, 20, 1210), { bottom: 56 });
  assert.strictEqual(l.pad, true);
  assert.strictEqual(l.landscape, false);
  assert.strictEqual(l.headerTop, 66);
  assert.strictEqual(l.safeBottom, 0);
  assert.strictEqual(l.gutter, 24);
  assert.strictEqual(l.unit, 0.8);
  assert.strictEqual(galleryCols(3, l.pad, l.landscape), 6);
  assert.strictEqual(bookLeafHalf(l), 393);
});

test('iPad 11 landscape is tablet with 7 default columns', () => {
  const l = computeLayout(win(1210, 834, 20, 834), { bottom: 56 });
  assert.strictEqual(l.pad, true);
  assert.strictEqual(l.landscape, true);
  assert.strictEqual(galleryCols(3, l.pad, l.landscape), 7);
  assert.strictEqual(bookLeafHalf(l), 450);
});

test('750 wide Android tablet portrait is tablet', () => {
  const l = computeLayout(win(750, 1060, 24, 1060), { bottom: 60 });
  assert.strictEqual(l.pad, true);
  assert.strictEqual(l.landscape, false);
  assert.strictEqual(l.headerTop, 70);
  assert.strictEqual(galleryCols(3, l.pad, l.landscape), 6);
});

test('599/600 is the compact/tablet boundary', () => {
  const compact = computeLayout(win(599, 900, 24, 878), { bottom: 60 });
  const tablet = computeLayout(win(600, 900, 24, 878), { bottom: 60 });
  assert.strictEqual(compact.pad, false);
  assert.strictEqual(tablet.pad, true);
  assert.strictEqual(tablet.gutter, 24);
  assert.strictEqual(tablet.unit, 0.8);
});

test('missing system info falls back without NaN or negative values', () => {
  const l = computeLayout({}, null);
  assert.strictEqual(l.width, 375);
  assert.strictEqual(l.height, 667);
  assert.strictEqual(l.safeTop, 0);
  assert.strictEqual(l.headerTop, 44);
  assert.strictEqual(l.safeBottom, 0);
  assert.strictEqual(l.gutter, 12);
  assert.strictEqual(l.unit, 0.5);
  assert.ok(Number.isFinite(l.headerTop) && Number.isFinite(l.safeBottom));
});

test('galleryCols keeps phone preference and caps tablet density', () => {
  assert.strictEqual(galleryCols(3, false, false), 3);
  assert.strictEqual(galleryCols(5, false, true), 5);
  assert.strictEqual(galleryCols(2, true, false), 5);
  assert.strictEqual(galleryCols(2, true, true), 6);
  assert.strictEqual(galleryCols(5, true, false), 8);
  assert.strictEqual(galleryCols(5, true, true), 8);
  assert.strictEqual(galleryCols(0, false, false), 2);
  assert.strictEqual(galleryCols(99, false, false), 5);
});

test('layout style exposes px css variables', () => {
  const l = computeLayout(win(834, 1210, 20, 1210), { bottom: 56 });
  assert.match(l.style, /--hdr:66px/);
  assert.match(l.style, /--sab:0px/);
  assert.match(l.style, /--gut:24px/);
});

test('layout reserves the mode switcher plus an 8px clearance above the safe area', () => {
  const phone = computeLayout(win(390, 844, 47, 810), { bottom: 83 });
  assert.strictEqual(phone.modeBottom, 46);
  close(phone.modeHeight, 63.44);
  close(phone.modeTop, 734.56);
  close(phone.bottomReserve, 117.44);
  assert.match(phone.style, /--ms-bottom:46px/);
  assert.match(phone.style, /--ms-height:63\.44px/);
  assert.match(phone.style, /--bottom-reserve:117\.44px/);

  const tablet = computeLayout(win(834, 1210, 20, 1210), { bottom: 56 });
  assert.strictEqual(tablet.modeBottom, 16);
  assert.strictEqual(tablet.modeHeight, 92);
  assert.strictEqual(tablet.modeTop, 1102);
  assert.strictEqual(tablet.bottomReserve, 116);
  assert.ok(tablet.bottomReserve >= tablet.modeBottom + tablet.modeHeight + 8);
});

function close(a, b) {
  assert.ok(Math.abs(a - b) < 1e-9, a + ' != ' + b);
}

test('rope helpers are exported', () => {
  assert.strictEqual(typeof ropeY, 'function');
  assert.strictEqual(typeof ropeTilt, 'function');
  assert.strictEqual(typeof ropeGeometry, 'function');
  assert.strictEqual(typeof ropePoint, 'function');
  assert.strictEqual(typeof ropeOrderFromX, 'function');
});

test('ropeY follows the shared sag curve', () => {
  close(ropeY(0), 60);
  close(ropeY(1), 60);
  close(ropeY(0.5), 134);
});

test('rope sway keeps endpoints fixed and moves clip and svg from one curve', () => {
  close(ropeY(0, 12), 60);
  close(ropeY(1, 12), 60);
  close(ropeY(0.5, 12), 146);
  const g = ropeGeometry(375, 0.5, 2);
  close(ropePoint(0.5, g, 0.5, 12).top, 73);
  const svg = decodeURIComponent(ropeSvg(g, 0.5, null, 12));
  assert.match(svg, /Q300,116 /);
  assert.strictEqual(ropeY(0.5, 100), ropeY(0.5, 22), 'sway is clamped');
});

test('ropeTilt is deterministic and bounded', () => {
  const a = ropeTilt('al-mwiv56yy-ydztj1002');
  assert.strictEqual(a, ropeTilt('al-mwiv56yy-ydztj1002'));
  assert.ok(Number.isInteger(a));
  assert.ok(a >= -6 && a <= 6);
});

test('ropeGeometry keeps the rope longer than the viewport so panning always travels', () => {
  for (const [w, u] of [[834, 0.8], [375, 0.5], [390, 0.52]]) {
    for (let n = 0; n <= 3; n++) {
      const g = ropeGeometry(w, u, n);
      assert.ok(g.trackW > w, 'track must extend past the viewport at n=' + n + ' w=' + w);
    }
  }
  const tablet = ropeGeometry(834, 0.8, 2);
  close(tablet.albumW, 140.8);
  close(tablet.trackW, 1334.4);
  const phone = ropeGeometry(375, 0.5, 2);
  close(phone.albumW, 88);
  close(phone.trackW, 600);
});

test('ropeGeometry grows with clip count and keeps neighbours apart', () => {
  const g = ropeGeometry(834, 0.8, 12);
  close(g.trackW, 13 * 140.8 * 1.35);
  let prev = null;
  for (let i = 0; i < 12; i++) {
    const left = ropePoint((i + 1) / 13, g, 0.8).left;
    if (prev !== null) assert.ok(left - prev >= g.albumW * 1.15, 'clips must not overlap at 12 albums');
    prev = left;
  }
  assert.ok(g.trackW > ropeGeometry(834, 0.8, 2).trackW);
});

test('ropePoint hangs the clip on the shared curve across the whole track', () => {
  const g = ropeGeometry(834, 0.8, 2);
  const mid = ropePoint(0.22, g, 0.8);
  close(mid.t, 0.22);
  close(mid.left, 0.22 * g.trackW);
  close(mid.top, ropeY(0.22) * 0.8);
  const lo = ropePoint(-1, g, 0.8);
  close(lo.t, g.tMin);
  close(lo.left, g.albumW / 2 + 8);
  const hi = ropePoint(2, g, 0.8);
  close(hi.t, g.tMax);
  close(hi.left, g.trackW - (g.albumW / 2 + 8));
  assert.ok(lo.left >= g.albumW / 2, 'first clip must stay fully on screen');
});

test('ropeOrderFromX inverts ropePoint and clamps to the track', () => {
  const g = ropeGeometry(834, 0.8, 2);
  close(ropeOrderFromX(ropePoint(0.3, g, 0.8).left, g), 0.3);
  close(ropeOrderFromX(-999, g), g.tMin);
  close(ropeOrderFromX(99999, g), g.tMax);
});

test('rope grab offset keeps the touched point stable when a clip becomes fixed', () => {
  assert.strictEqual(typeof ropeGrabOffset, 'function');
  assert.strictEqual(typeof ropeDragPosition, 'function');
  const anchor = { left: 200, top: 100 };
  const grab = ropeGrabOffset({ clientX: 180, clientY: 130 }, anchor, 88);
  assert.deepStrictEqual(grab, { x: 24, y: 30 });
  assert.deepStrictEqual(ropeDragPosition({ clientX: 260, clientY: 180 }, grab), { left: 236, top: 150 });
});

test('drag velocity uses only the latest 100ms window and returns zero without two samples', () => {
  assert.strictEqual(typeof sampleDragVelocity, 'function');
  assert.deepStrictEqual(sampleDragVelocity([{ t: 0, x: 0, y: 0 }]), { x: 0, y: 0 });
  const samples = [
    { t: 0, x: 0, y: 0 },
    { t: 50, x: 10, y: 5 },
    { t: 80, x: 20, y: 10 },
    { t: 180, x: 40, y: 20 }
  ];
  assert.deepStrictEqual(sampleDragVelocity(samples, 100), { x: 200, y: 100 });
});

test('pointInRect includes edges and rejects missing or outside rectangles', () => {
  assert.strictEqual(typeof pointInRect, 'function');
  const rect = { left: 10, top: 20, width: 100, height: 50 };
  assert.strictEqual(pointInRect(10, 20, rect), true);
  assert.strictEqual(pointInRect(110, 70, rect), true);
  assert.strictEqual(pointInRect(110.01, 70, rect), false);
  assert.strictEqual(pointInRect(60, 19.99, rect), false);
  assert.strictEqual(pointInRect(60, 40, null), false);
});

test('ropeSvg draws exactly the ropeY curve the clips hang from', () => {
  for (const [w, u, pad] of [[834, 0.8, true], [375, 0.5, false]]) {
    const g = ropeGeometry(w, u, 5);
    const svg = ropeSvg(g, u);
    const vb = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
    assert.ok(vb, 'viewBox must be expressed in track pixels');
    close(Number(vb[1]), g.trackW);
    close(Number(vb[2]), ropeBoxH(pad, u));
    const d = svg.match(/d="M0,([\d.]+) Q([\d.]+),([\d.]+) ([\d.]+),([\d.]+)"/);
    assert.ok(d, 'rope must be a single exact quadratic path');
    const y0 = Number(d[1]);
    const cx = Number(d[2]);
    const cy = Number(d[3]);
    const W = Number(d[4]);
    assert.ok(Math.abs(cx - W / 2) < 0.001, 'quadratic control x must sit at mid-track');
    close(Number(d[5]), y0);
    for (let i = 0; i <= 10; i++) {
      const s = i / 10;
      const y = (1 - s) * (1 - s) * y0 + 2 * s * (1 - s) * cy + s * s * y0;
      assert.ok(Math.abs(y - ropeY(s) * u) < 0.01, 'svg y drifts from ropeY at s=' + s);
      if (s >= g.tMin && s <= g.tMax) {
        assert.ok(Math.abs(y - ropePoint(s, g, u).top) < 0.01, 'svg must pass through the clip anchor at s=' + s);
      }
    }
  }
});

const wxss = fs.readFileSync(path.join(__dirname, '..', 'pages', 'rope', 'rope.wxss'), 'utf8');
function cssBlock(sel) {
  const i = wxss.indexOf(sel + ' {');
  assert.ok(i >= 0, 'missing css block ' + sel);
  return wxss.slice(i, wxss.indexOf('}', i));
}

test('wxss rope box and hook centering stay locked to the shared geometry', () => {
  assert.ok(/height:\s*240rpx/.test(cssBlock('.rope-svg')), 'phone rope box must equal ropeBoxH');
  assert.ok(/height:\s*192px/.test(cssBlock('.tablet .rope-svg')), 'tablet rope box must equal ropeBoxH');
  close(ropeBoxH(false, 0.5), 120);
  close(ropeBoxH(true, 0.8), 192);
  const hook = cssBlock('.hook').match(/margin-top:\s*(-?[\d.]+)rpx/);
  const ring = cssBlock('.hook-ring').match(/height:\s*([\d.]+)rpx/);
  assert.ok(hook && ring, 'phone hook must be pulled up by half its ring');
  close(-Number(hook[1]), Number(ring[1]) / 2);
  const tHook = cssBlock('.tablet .hook').match(/margin-top:\s*(-?[\d.]+)px/);
  const tRing = cssBlock('.tablet .hook-ring').match(/height:\s*([\d.]+)px/);
  assert.ok(tHook && tRing, 'tablet hook must be pulled up by half its ring');
  close(-Number(tHook[1]), Number(tRing[1]) / 2);
});

test('rope drag uses top-left coordinates and hides the fab row while dragging', () => {
  const drag = cssBlock('.clip-drag');
  assert.doesNotMatch(drag, /margin-(left|top)/, 'fixed drag must not add a second visual offset');
  assert.match(drag, /position:\s*fixed/, 'drag layer must be viewport-fixed');
  const hidden = cssBlock('.fabrow-hidden');
  assert.match(hidden, /opacity:\s*0/, 'fab row must visually leave during drag');
  assert.match(hidden, /pointer-events:\s*none/, 'hidden fab row must not intercept touches');
});

test('rope drag overlay lives outside the transformed rope track', () => {
  const wxml = fs.readFileSync(path.join(__dirname, '..', 'pages', 'rope', 'rope.wxml'), 'utf8');
  const ropeArea = wxml.match(/<view class="rope-area\b[^"]*"[\s\S]*?<\/view>\s*<\/view>/);
  assert.ok(ropeArea, 'rope area block must exist');
  assert.doesNotMatch(ropeArea[0], /clip-drag/, 'drag overlay must not inherit rope-track transform or clipping');
  assert.match(wxml, /id="clipDrag" class="clip-drag\b/, 'page-root drag overlay must exist');
  assert.match(wxml, /trashzone-hidden/, 'trash zone must stay measurable while hidden');
});

test('rope memory strips keep their thumbnails visible in Skyline', () => {
  const wxml = fs.readFileSync(path.join(__dirname, '..', 'pages', 'rope', 'rope.wxml'), 'utf8');
  assert.match(wxml, /class="lastyear-strip" scroll-x>/, 'memory strips use a plain horizontal scroll-view');
  assert.doesNotMatch(wxml, /lastyear-row/, 'memory strips must not wrap thumbs in a flex row that collapses to 0 height');
  const strip = cssBlock('.lastyear-strip');
  assert.match(strip, /height:\s*\d+rpx/, 'memory strip needs an explicit height in Skyline');
  const thumb = cssBlock('.lastyear-thumb');
  assert.match(thumb, /display:\s*inline-block/, 'memory thumbs lay out inline so the scroll-view sizes them');
});

test('gallery scroll padding includes the bottom safe area', () => {
  const gallery = fs.readFileSync(path.join(__dirname, '..', 'pages', 'gallery', 'gallery.wxss'), 'utf8');
  assert.match(gallery, /\.g-bottompad\s*\{[^}]*height:\s*calc\(200rpx\s*\+\s*var\(--sab,\s*0px\)\)/, 'gallery bottom padding must clear the gesture area');
});

test('short book viewports scroll instead of collapsing the cover stage', () => {
  const book = fs.readFileSync(path.join(__dirname, '..', 'pages', 'book', 'book.wxss'), 'utf8');
  assert.match(book, /\.page\.short\s*\{[^}]*overflow-y:\s*auto/, 'short book page must scroll vertically');
  assert.match(book, /\.page\.short\s+\.book-stage\s*\{[^}]*height:\s*420rpx/, 'short book inner pages must keep a usable height');
  assert.match(book, /\.page\.short\s+\.leaf-right\s*\{[^}]*overflow-y:\s*auto/, 'short book journal leaf must scroll internally');
  assert.match(book, /\.page\.short-inner\s+\.book-foot\s*\{[^}]*position:\s*fixed/, 'short inner-page CTA must stay above the mode switcher');
  assert.match(book, /\.page\.short\s+\.book-stage\.compact-stage\s*\{[^}]*height:\s*80px/, 'only the short cover stage may collapse');
});

test('bind tablet layout keeps the shared capsule-safe header inset', () => {
  const bind = fs.readFileSync(path.join(__dirname, '..', 'pages', 'bind', 'bind.wxss'), 'utf8');
  assert.match(bind, /\.page\.tablet\s*\{[^}]*padding:\s*calc\(var\(--hdr,\s*64px\)/, 'bind tablet page must not replace the safe header inset with 24px');
});