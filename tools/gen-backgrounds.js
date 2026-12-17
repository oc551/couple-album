// 程序生成 8 张原创星夜主题背景源图（无外部素材，可重复运行）；随后跑 npm run opt-bg 生成 opt/ 运行时资产。
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const OUT = path.join(__dirname, '..', 'theme', 'starry', 'backgrounds');

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const r1 = (n) => Number(n).toFixed(1);

function sparkle(x, y, r, fill, opacity = 1, rot = 0) {
  const d = `M0 ${-r} Q0 0 ${r} 0 Q0 0 0 ${r} Q0 0 ${-r} 0 Q0 0 0 ${-r} Z`;
  return `<path d="${d}" transform="translate(${r1(x)} ${r1(y)}) rotate(${rot})" fill="${fill}" opacity="${opacity}"/>`;
}

function starPts(x, y, r, inner = 0.46, rot = -Math.PI / 2) {
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 === 0 ? r : r * inner;
    const a = rot + (i * Math.PI) / 5;
    pts.push(r1(x + Math.cos(a) * rad) + ',' + r1(y + Math.sin(a) * rad));
  }
  return pts.join(' ');
}

function star5(x, y, r, fill, opacity = 1, rotDeg = 0) {
  return `<polygon points="${starPts(x, y, r)}" fill="${fill}" opacity="${opacity}" transform="rotate(${rotDeg} ${r1(x)} ${r1(y)})"/>`;
}

const HEART_D = 'M0 0.42 C-0.12 0.24 -0.72 -0.06 -0.72 -0.6 C-0.72 -0.98 -0.28 -1.16 0 -0.86 C0.28 -1.16 0.72 -0.98 0.72 -0.6 C0.72 -0.06 0.12 0.24 0 0.42 Z';

function heart(x, y, s, fill, opacity = 1, rotDeg = 0) {
  return `<path d="${HEART_D}" transform="translate(${r1(x)} ${r1(y)}) rotate(${rotDeg}) scale(${s})" fill="${fill}" opacity="${opacity}"/>`;
}

function bow(x, y, s, fill, opacity = 1, rotDeg = 0) {
  return `<g transform="translate(${r1(x)} ${r1(y)}) rotate(${rotDeg}) scale(${s})" opacity="${opacity}">` +
    `<path d="M0 0 L-1.5 -0.85 L-1.5 0.85 Z" fill="${fill}"/>` +
    `<path d="M0 0 L1.5 -0.85 L1.5 0.85 Z" fill="${fill}"/>` +
    `<circle cx="0" cy="0" r="0.34" fill="${fill}"/>` +
    '</g>';
}

function cloud(x, y, w, fill, opacity = 0.6) {
  const h = w * 0.36;
  return `<g fill="${fill}" opacity="${opacity}" transform="translate(${r1(x)} ${r1(y)})">` +
    `<ellipse cx="0" cy="0" rx="${r1(w * 0.32)}" ry="${r1(h * 0.7)}"/>` +
    `<ellipse cx="${r1(-w * 0.2)}" cy="${r1(h * 0.16)}" rx="${r1(w * 0.24)}" ry="${r1(h * 0.5)}"/>` +
    `<ellipse cx="${r1(w * 0.22)}" cy="${r1(h * 0.14)}" rx="${r1(w * 0.26)}" ry="${r1(h * 0.52)}"/>` +
    `<rect x="${r1(-w * 0.42)}" y="${r1(h * 0.1)}" width="${r1(w * 0.84)}" height="${r1(h * 0.5)}" rx="${r1(h * 0.25)}"/>` +
    '</g>';
}

function crescentMask(id, W, H, cx, cy, r, cutDx, cutDy, cutR) {
  return `<mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}">` +
    `<rect width="${W}" height="${H}" fill="#fff"/>` +
    `<circle cx="${r1(cx + cutDx)}" cy="${r1(cy + cutDy)}" r="${r1(cutR)}" fill="#000"/>` +
    '</mask>';
}

function laceBottom(W, H, fill, r = 26, strip = 14, dotColor = '#fbe6ef') {
  let s = `<rect x="0" y="${H - strip}" width="${W}" height="${strip}" fill="${fill}"/>`;
  const step = r * 1.9;
  for (let cx = r * 0.5; cx < W + r; cx += step) {
    s += `<circle cx="${r1(cx)}" cy="${H - strip}" r="${r}" fill="${fill}"/>`;
    s += `<circle cx="${r1(cx)}" cy="${r1(H - strip - r * 0.12)}" r="${r1(r * 0.26)}" fill="${dotColor}" opacity="0.9"/>`;
  }
  return s;
}

function scatterStars(W, H, seed, count, opts = {}) {
  const r = rng(seed);
  const yMax = (opts.yMax || 0.92) * H;
  let s = '';
  for (let i = 0; i < count; i++) {
    const x = r() * W;
    const y = r() * yMax;
    const rad = 0.8 + r() * 2.4;
    const col = r() < 0.5 ? '#ffffff' : r() < 0.5 ? '#ffe9f4' : '#fff3cf';
    s += `<circle cx="${r1(x)}" cy="${r1(y)}" r="${r1(rad)}" fill="${col}" opacity="${(0.3 + r() * 0.5).toFixed(2)}"/>`;
  }
  if (opts.sparkles) {
    for (let i = 0; i < opts.sparkles; i++) {
      const x = r() * W;
      const y = r() * yMax * 0.95;
      s += sparkle(x, y, 5 + r() * 10, r() < 0.5 ? '#ffffff' : '#f9dcee', (0.45 + r() * 0.4).toFixed(2));
    }
  }
  return s;
}

function svgOpen(W, H, extraDefs = '') {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
    `<defs><radialGradient id="softglow" cx="0.5" cy="0.5" r="0.5">` +
    '<stop offset="0" stop-color="#ffffff" stop-opacity="0.8"/><stop offset="0.55" stop-color="#fbe6f4" stop-opacity="0.22"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/>' +
    `</radialGradient>${extraDefs}</defs>`;
}

/* ---------- bg-01 星夜紫幕 ---------- */
function bg01() {
  const W = 1024, H = 1792;
  let s = svgOpen(W, H,
    `<linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f0e7f9"/><stop offset="0.46" stop-color="#dccdf0"/><stop offset="1" stop-color="#b8a3da"/></linearGradient>` +
    crescentMask('moon', W, H, 700, 368, 118, 52, -52, 102));
  s += `<rect width="${W}" height="${H}" fill="url(#g)"/>`;
  s += `<ellipse cx="512" cy="600" rx="560" ry="700" fill="url(#softglow)"/>`;
  s += scatterStars(W, H, 101, 90, { sparkles: 14 });
  s += `<circle cx="700" cy="368" r="250" fill="url(#softglow)" opacity="0.9"/>`;
  s += `<circle cx="700" cy="368" r="118" fill="#fff8e6" mask="url(#moon)"/>`;
  s += sparkle(512, 880, 56, '#ffffff', 0.95);
  s += sparkle(428, 796, 20, '#ffe9f4', 0.9) + sparkle(606, 972, 24, '#fff3cf', 0.85);
  s += sparkle(606, 786, 14, '#ffffff', 0.8) + sparkle(414, 990, 12, '#f7d9ec', 0.8);
  for (let i = 0; i < 6; i++) s += heart(150 + i * 145, 1648 + (i % 2) * 14, 10, '#f2a7c3', 0.85, i % 2 ? 8 : -8);
  s += laceBottom(W, H, '#2e2640', 30, 18, '#fbe6ef');
  return s + '</svg>';
}

/* ---------- bg-02 星愿贴纸（透明底 PNG） ---------- */
function bg02() {
  const W = 1024, H = 1536;
  let maskDefs = '';
  const masks = [];
  let layer = '';
  const sSticker = (x, y, r, fill, rot = 0) => {
    const p = starPts(x, y, r);
    return `<g transform="rotate(${rot} ${r1(x)} ${r1(y)})"><polygon points="${p}" fill="#ffffff" stroke="#ffffff" stroke-width="${r1(r * 0.34)}" stroke-linejoin="round"/><polygon points="${p}" fill="${fill}"/><circle cx="${r1(x - r * 0.18)}" cy="${r1(y - r * 0.22)}" r="${r1(r * 0.1)}" fill="#ffffff" opacity="0.75"/></g>`;
  };
  const sHeart = (x, y, s, fill, rot = 0) => {
    const style = `stroke="#ffffff" stroke-width="0.4" stroke-linejoin="round"`;
    return `<g transform="translate(${r1(x)} ${r1(y)}) rotate(${rot}) scale(${s})"><path d="${HEART_D}" fill="#ffffff" ${style}/><path d="${HEART_D}" fill="${fill}"/><ellipse cx="-0.3" cy="-0.62" rx="0.14" ry="0.1" fill="#ffffff" opacity="0.75" transform="rotate(-28 -0.3 -0.62)"/></g>`;
  };
  const sBow = (x, y, s, fill, rot = 0) => {
    const style = `stroke="#ffffff" stroke-width="0.22" stroke-linejoin="round"`;
    return `<g transform="translate(${r1(x)} ${r1(y)}) rotate(${rot}) scale(${s})"><path d="M0 0 L-1.5 -0.85 L-1.5 0.85 Z" fill="#ffffff" stroke="#ffffff" stroke-width="0.5" stroke-linejoin="round"/><path d="M0 0 L1.5 -0.85 L1.5 0.85 Z" fill="#ffffff" stroke="#ffffff" stroke-width="0.5" stroke-linejoin="round"/><circle r="0.5" fill="#ffffff"/><path d="M0 0 L-1.5 -0.85 L-1.5 0.85 Z" fill="${fill}" ${style}/><path d="M0 0 L1.5 -0.85 L1.5 0.85 Z" fill="${fill}" ${style}/><circle r="0.34" fill="${fill}" stroke="#ffffff" stroke-width="0.14"/></g>`;
  };
  const sSpark = (x, y, r, fill) => `<g>${sparkle(x, y, r * 1.32, '#ffffff')}${sparkle(x, y, r, fill)}</g>`;
  const sMoon = (x, y, R, fill, rot = 0) => {
    const id = 'mk' + masks.length;
    masks.push(crescentMask(id, W, H, x, y, R, R * 0.4, -R * 0.2, R * 0.84));
    return `<g transform="rotate(${rot} ${r1(x)} ${r1(y)})"><circle cx="${r1(x)}" cy="${r1(y)}" r="${r1(R * 1.16)}" fill="#ffffff"/><circle cx="${r1(x)}" cy="${r1(y)}" r="${r1(R * 1.16)}" fill="#f6ecd2" opacity="0.5"/><circle cx="${r1(x)}" cy="${r1(y)}" r="${r1(R)}" fill="#f5d27a" mask="url(#${id})"/></g>`;
  };
  const sCloud = (x, y, w, fill, rot = 0) => `<g transform="rotate(${rot} ${r1(x)} ${r1(y)})">${cloud(x, y, w * 1.24, '#ffffff', 1)}${cloud(x, y, w, fill, 1)}${cloud(x, y + w * 0.05, w * 0.82, '#ffffff', 0.35)}</g>`;

  layer += sSticker(150, 150, 92, '#f7c8de', -12);
  layer += sSpark(420, 112, 52, '#ffe9a8');
  layer += sHeart(770, 186, 76, '#f2a7c3', 10);
  layer += sBow(894, 430, 80, '#c9b6e4', 14);
  layer += sCloud(136, 540, 140, '#dbe6f8', -4);
  layer += sSticker(886, 762, 68, '#ffe9a8', 18);
  layer += sMoon(126, 880, 82, '#f5d27a', -16);
  layer += sSpark(258, 1188, 46, '#f7c8de');
  layer += sBow(640, 1218, 66, '#f7c8de', -10);
  layer += sHeart(888, 1128, 62, '#c9b6e4', 12);
  layer += sSticker(486, 1362, 76, '#c9b6e4', 8);
  layer += sCloud(762, 1398, 122, '#e6dcf6', 5);
  layer += sHeart(160, 1342, 52, '#ffe9a8', -14);
  layer += sSpark(906, 1420, 36, '#ffe9a8');
  layer += sSticker(300, 240, 34, '#c9b6e4', 20);
  layer += sSpark(960, 980, 28, '#f7c8de');
  layer += sHeart(74, 1120, 32, '#f2a7c3', 16);

  const r = rng(202);
  for (let i = 0; i < 36; i++) {
    const x = r() * W, y = r() * H;
    if (x > 220 && x < 800 && y > 380 && y < 1040) continue;
    const rad = 3 + r() * 5;
    const col = ['#ffffff', '#f7c8de', '#ffe9a8', '#c9b6e4'][Math.floor(r() * 4)];
    layer += r() < 0.5 ? `<circle cx="${r1(x)}" cy="${r1(y)}" r="${r1(rad)}" fill="${col}"/>` : sparkle(x, y, rad * 1.6, col);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>${masks.join('')}</defs>${layer}</svg>`;
}

/* ---------- bg-03 流萤星帘 ---------- */
function bg03() {
  const W = 1536, H = 1024;
  let s = svgOpen(W, H,
    `<linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f5eefb"/><stop offset="0.55" stop-color="#e4d6f3"/><stop offset="1" stop-color="#cbb8e6"/></linearGradient>` +
    `<radialGradient id="fly" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#fffbe4" stop-opacity="0.95"/><stop offset="0.35" stop-color="#ffe9a8" stop-opacity="0.6"/><stop offset="1" stop-color="#ffe9a8" stop-opacity="0"/></radialGradient>`);
  s += `<rect width="${W}" height="${H}" fill="url(#g)"/>`;
  s += scatterStars(W, H, 303, 46, { sparkles: 8, yMax: 0.85 });
  // valance: 6 hanging arcs, back layer
  const step = 256;
  let back = '', front = '';
  for (let i = 0; i < 6; i++) {
    const x = i * step;
    back += `<path d="M${x} 0 A ${step / 2} 148 0 0 0 ${x + step} 0 Z" fill="#b7a2d9" opacity="0.92"/>`;
  }
  // front offset layer
  for (let i = -1; i < 6; i++) {
    const x = i * step + step / 2;
    front += `<path d="M${x} 0 A ${step / 2} 104 0 0 0 ${x + step} 0 Z" fill="#d3c1ec" opacity="0.9"/>`;
  }
  s += back + front;
  // scallop dots along back arcs
  for (let i = 0; i < 6; i++) {
    for (let k = 1; k <= 4; k++) {
      const t = k / 5;
      const cx = i * step + step * t;
      const cy = Math.sin(Math.PI * t) * 96 + 14;
      s += `<circle cx="${r1(cx)}" cy="${r1(cy)}" r="3.4" fill="#ffffff" opacity="0.8"/>`;
    }
  }
  // hanging strings + stars + fireflies
  const r = rng(304);
  for (let i = 0; i < 6; i++) {
    const cx = i * step + step / 2;
    const len = 120 + r() * 110;
    s += `<line x1="${cx}" y1="140" x2="${cx}" y2="${r1(140 + len)}" stroke="#8f7fa8" stroke-width="2" opacity="0.45"/>`;
    s += star5(cx, 140 + len + 8, 13, '#f2a7c3', 0.9, (r() - 0.5) * 30);
  }
  for (let i = 0; i < 30; i++) {
    const x = r() * W, y = 220 + r() * (H - 320);
    const rad = 18 + r() * 34;
    s += `<circle cx="${r1(x)}" cy="${r1(y)}" r="${r1(rad)}" fill="url(#fly)" opacity="${(0.5 + r() * 0.45).toFixed(2)}"/>`;
    s += `<circle cx="${r1(x)}" cy="${r1(y)}" r="2.2" fill="#fffdf2" opacity="0.9"/>`;
  }
  for (let i = 0; i < 5; i++) s += heart(210 + i * 280, 960, 9, '#f2a7c3', 0.6, i % 2 ? 6 : -6);
  s += laceBottom(W, H, '#2e2640', 20, 10, '#fbe6ef');
  return s + '</svg>';
}

/* ---------- bg-04 云端双星（宽幅 contain） ---------- */
function bg04() {
  const W = 2560, H = 1080;
  let s = svgOpen(W, H,
    `<linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#efe6f9"/><stop offset="0.55" stop-color="#d6c4ed"/><stop offset="1" stop-color="#ac96d0"/></linearGradient>`);
  s += `<rect width="${W}" height="${H}" fill="url(#g)"/>`;
  s += scatterStars(W, H, 404, 130, { sparkles: 22, yMax: 0.8 });
  // clouds
  s += cloud(360, 950, 760, '#ffffff', 0.5) + cloud(1280, 1000, 900, '#f6eefb', 0.45) + cloud(2140, 940, 720, '#ffffff', 0.42);
  s += cloud(900, 900, 520, '#e9dcf7', 0.35) + cloud(1780, 910, 560, '#e9dcf7', 0.35);
  // two glowing stars
  const starA = (cx, cy, r, fill) =>
    `<circle cx="${cx}" cy="${cy}" r="${r * 2.6}" fill="url(#softglow)"/>` +
    `<circle cx="${cx}" cy="${cy}" r="${r * 0.42}" fill="${fill}"/>` +
    sparkle(cx, cy, r, fill, 0.98);
  s += starA(740, 430, 128, '#fff2cc') + starA(1820, 460, 108, '#fbd5e8');
  // dotted constellation arc + heart between
  s += `<path d="M740 430 Q1280 140 1820 460" fill="none" stroke="#ffffff" stroke-width="5" stroke-linecap="round" stroke-dasharray="3 26" opacity="0.75"/>`;
  for (const t of [0.18, 0.34, 0.5, 0.66, 0.82]) {
    const u = 1 - t;
    const x = u * u * 740 + 2 * u * t * 1280 + t * t * 1820;
    const y = u * u * 430 + 2 * u * t * 140 + t * t * 460;
    s += sparkle(x, y, 11, '#ffffff', 0.9);
  }
  s += heart(1280, 322, 26, '#f2a7c3', 0.85, -4);
  for (let i = 0; i < 5; i++) s += heart(1180 + i * 50, 288 + (i % 2 ? 10 : 0), 7, '#f7c8de', 0.6, i % 2 ? 8 : -8);
  s += laceBottom(W, H, '#2e2640', 22, 12, '#fbe6ef');
  return s + '</svg>';
}

/* ---------- bg-05 月下星海（宽幅 contain） ---------- */
function bg05() {
  const W = 2560, H = 1080;
  let s = svgOpen(W, H,
    `<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e8dbf7"/><stop offset="0.5" stop-color="#c6b2e4"/><stop offset="1" stop-color="#a690cf"/></linearGradient>` +
    `<linearGradient id="sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8f7ab8"/><stop offset="1" stop-color="#665589"/></linearGradient>` +
    crescentMask('moon5', W, H, 1760, 300, 126, 56, -54, 106));
  s += `<rect width="${W}" height="660" fill="url(#sky)"/>`;
  s += `<rect y="640" width="${W}" height="${H - 640}" fill="url(#sea)"/>`;
  s += scatterStars(W, 640, 505, 90, { sparkles: 14, yMax: 0.82 });
  s += `<circle cx="1760" cy="300" r="280" fill="url(#softglow)"/>`;
  s += `<circle cx="1760" cy="300" r="126" fill="#fff8e6" mask="url(#moon5)"/>`;
  s += cloud(360, 590, 480, '#ffffff', 0.4) + cloud(1320, 610, 420, '#f6eefb', 0.35) + cloud(2260, 596, 380, '#ffffff', 0.32);
  // sea waves
  const r = rng(506);
  for (let row = 0; row < 14; row++) {
    const y = 668 + row * 29;
    for (let i = 0; i < 9; i++) {
      const x = r() * W;
      const w = 60 + r() * 190;
      s += `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="5" rx="2.5" fill="#c9b6e4" opacity="${(0.14 + r() * 0.22).toFixed(2)}"/>`;
    }
  }
  // moon reflection sparkles
  for (let i = 0; i < 42; i++) {
    const x = 1760 + (r() - 0.5) * 300;
    const y = 664 + r() * 380;
    const w = 8 + r() * 34;
    s += `<rect x="${r1(x - w / 2)}" y="${r1(y)}" width="${r1(w)}" height="${r1(4 + r() * 3)}" rx="3" fill="#fff3cf" opacity="${(0.35 + r() * 0.45).toFixed(2)}"/>`;
  }
  // tiny boat/heart floating
  s += heart(740, 820, 16, '#f7c8de', 0.7, -6) + heart(880, 900, 10, '#f7c8de', 0.5, 8);
  s += laceBottom(W, H, '#2e2640', 16, 8, '#fbe6ef');
  return s + '</svg>';
}

/* ---------- bg-06 晨星小径 ---------- */
function bg06() {
  const W = 1536, H = 1024;
  let s = svgOpen(W, H,
    `<linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f9ecf4"/><stop offset="0.5" stop-color="#ead9f5"/><stop offset="1" stop-color="#cdbbe9"/></linearGradient>` +
    `<radialGradient id="dawn" cx="0.24" cy="0.82" r="0.55"><stop offset="0" stop-color="#ffe4d2" stop-opacity="0.9"/><stop offset="0.55" stop-color="#fbd5e8" stop-opacity="0.35"/><stop offset="1" stop-color="#fbd5e8" stop-opacity="0"/></radialGradient>`);
  s += `<rect width="${W}" height="${H}" fill="url(#g)"/>`;
  s += `<rect width="${W}" height="${H}" fill="url(#dawn)"/>`;
  s += scatterStars(W, 700, 606, 42, { sparkles: 6, yMax: 0.8 });
  s += cloud(340, 520, 300, '#ffffff', 0.55) + cloud(1120, 470, 260, '#ffffff', 0.5) + cloud(820, 640, 200, '#f6eefb', 0.35);
  // winding dotted path
  s += `<path d="M760 1010 C600 850 920 760 760 610 C660 510 730 420 640 320" fill="none" stroke="#ffffff" stroke-width="7" stroke-linecap="round" stroke-dasharray="4 28" opacity="0.85"/>`;
  // stars along the path
  const pts = [[744, 950, 14, '#f2a7c3'], [672, 840, 10, '#fff2cc'], [800, 760, 12, '#fff2cc'], [724, 650, 9, '#f2a7c3'], [700, 480, 11, '#fff2cc'], [662, 360, 8, '#f2a7c3']];
  for (const [x, y, rad, col] of pts) s += star5(x, y, rad, col, 0.95, 12);
  for (let i = 0; i < 5; i++) s += heart(1090 + i * 62, 880 + (i % 2) * 16, 11, '#f2a7c3', 0.7, i % 2 ? 8 : -8);
  s += laceBottom(W, H, '#2e2640', 20, 10, '#fbe6ef');
  return s + '</svg>';
}

/* ---------- bg-07 星图小笺 ---------- */
function bg07() {
  const W = 1024, H = 1024;
  let s = svgOpen(W, H,
    `<linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f7f1fb"/><stop offset="1" stop-color="#e8ddf3"/></linearGradient>`);
  s += `<rect width="${W}" height="${H}" fill="url(#g)"/>`;
  // dot grid
  for (let y = 96; y < H - 60; y += 64) {
    for (let x = 96; x < W - 60; x += 64) {
      s += `<circle cx="${x}" cy="${y}" r="1.6" fill="#b7a2d9" opacity="0.35"/>`;
    }
  }
  // border with corner fans
  s += `<rect x="38" y="38" width="${W - 76}" height="${H - 76}" rx="26" fill="none" stroke="#b7a2d9" stroke-width="2.5" stroke-dasharray="2 12" stroke-linecap="round" opacity="0.7"/>`;
  for (const [cx, cy] of [[38, 38], [W - 38, 38], [38, H - 38], [W - 38, H - 38]]) {
    for (let k = 1; k <= 3; k++) {
      s += `<circle cx="${cx}" cy="${cy}" r="${k * 26}" fill="none" stroke="#b7a2d9" stroke-width="2" opacity="0.35"/>`;
    }
  }
  // constellation 1: heart (upper left)
  const heartPts = [[250, 380], [268, 300], [330, 262], [392, 300], [410, 380], [330, 486]];
  s += `<polyline points="${heartPts.map((p) => p.join(',')).join(' ')} 250,380" fill="none" stroke="#8f7fa8" stroke-width="2.4" stroke-dasharray="3 9" stroke-linecap="round" opacity="0.7"/>`;
  for (const [x, y] of heartPts) s += sparkle(x, y, 15, '#b98cc4', 0.95);
  s += heart(330, 366, 20, '#f2a7c3', 0.35);
  // constellation 2: crown/star (upper right)
  const crownPts = [[620, 380], [664, 286], [730, 330], [790, 262], [842, 366], [742, 420]];
  s += `<polyline points="${crownPts.map((p) => p.join(',')).join(' ')} 620,380" fill="none" stroke="#8f7fa8" stroke-width="2.4" stroke-dasharray="3 9" stroke-linecap="round" opacity="0.7"/>`;
  for (const [x, y] of crownPts) s += sparkle(x, y, 15, '#b98cc4', 0.95);
  s += star5(730, 336, 22, '#f7c8de', 0.6, 8);
  // constellation 3: arc/dipper (lower right)
  const dipPts = [[600, 660], [668, 600], [742, 636], [812, 585], [856, 690], [760, 742]];
  s += `<polyline points="${dipPts.map((p) => p.join(',')).join(' ')}" fill="none" stroke="#8f7fa8" stroke-width="2.4" stroke-dasharray="3 9" stroke-linecap="round" opacity="0.7"/>`;
  for (const [x, y] of dipPts) s += sparkle(x, y, 14, '#b98cc4', 0.95);
  // constellation 4: small triangle (lower left)
  const triPts = [[240, 640], [350, 610], [310, 730]];
  s += `<polygon points="${triPts.map((p) => p.join(',')).join(' ')}" fill="none" stroke="#8f7fa8" stroke-width="2.4" stroke-dasharray="3 9" stroke-linecap="round" opacity="0.7"/>`;
  for (const [x, y] of triPts) s += sparkle(x, y, 13, '#b98cc4', 0.95);
  // center compass star
  s += sparkle(512, 512, 40, '#c9b6e4', 0.85);
  s += `<circle cx="512" cy="512" r="64" fill="none" stroke="#b7a2d9" stroke-width="2" stroke-dasharray="2 10" opacity="0.6"/>`;
  for (const [x, y, rad] of [[512, 448, 4], [576, 512, 4], [512, 576, 4], [448, 512, 4]]) s += `<circle cx="${x}" cy="${y}" r="${rad}" fill="#8f7fa8" opacity="0.7"/>`;
  // scattered sparkles
  const r = rng(707);
  for (let i = 0; i < 16; i++) s += sparkle(100 + r() * 824, 100 + r() * 824, 4 + r() * 8, r() < 0.5 ? '#ffffff' : '#d8c4ea', 0.8);
  return s + '</svg>';
}

/* ---------- bg-08 满星夜纹 ---------- */
function bg08() {
  const W = 1024, H = 1792;
  let s = svgOpen(W, H,
    `<linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d9c9ef"/><stop offset="0.5" stop-color="#cab6e6"/><stop offset="1" stop-color="#b9a4da"/></linearGradient>`);
  s += `<rect width="${W}" height="${H}" fill="url(#g)"/>`;
  s += `<ellipse cx="512" cy="420" rx="520" ry="520" fill="url(#softglow)" opacity="0.75"/>`;
  const r = rng(808);
  const cols = 8, rows = 16;
  const cw = W / cols, rh = (H - 120) / rows;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x = col * cw + cw / 2 + (row % 2 ? cw / 2 : 0);
      const y = 60 + row * rh + rh / 2;
      const kind = (row * cols + col) % 5;
      const rot = (r() - 0.5) * 26;
      if (kind === 0) s += star5(x, y, 15, '#ffffff', 0.85, rot);
      else if (kind === 1) s += sparkle(x, y, 13, '#fff3cf', 0.85, rot);
      else if (kind === 2) s += star5(x, y, 9, '#fbd9ec', 0.85, rot);
      else if (kind === 3) s += heart(x, y, 9, '#f7c8de', 0.8, rot);
      else s += `<circle cx="${r1(x)}" cy="${r1(y)}" r="4.2" fill="#ffffff" opacity="0.75"/>`;
      s += `<circle cx="${r1(x - cw * 0.34)}" cy="${r1(y + rh * 0.3)}" r="2.2" fill="#ffffff" opacity="0.5"/>`;
      s += `<circle cx="${r1(x + cw * 0.32)}" cy="${r1(y - rh * 0.26)}" r="1.8" fill="#fff3cf" opacity="0.55"/>`;
    }
  }
  // top + bottom trim
  s += `<rect x="0" y="0" width="${W}" height="14" fill="#2e2640" opacity="0.9"/>`;
  for (let cx = 18; cx < W; cx += 38) s += `<circle cx="${cx}" cy="14" r="12" fill="#2e2640" opacity="0.9"/>`;
  s += laceBottom(W, H, '#2e2640', 28, 16, '#fbe6ef');
  return s + '</svg>';
}

const jobs = [
  ['bg-01.jpg', bg01(), 'jpeg'],
  ['bg-02.png', bg02(), 'png'],
  ['bg-03.jpg', bg03(), 'jpeg'],
  ['bg-04.jpg', bg04(), 'jpeg'],
  ['bg-05.jpg', bg05(), 'jpeg'],
  ['bg-06.jpg', bg06(), 'jpeg'],
  ['bg-07.jpg', bg07(), 'jpeg'],
  ['bg-08.jpg', bg08(), 'jpeg']
];

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  for (const [name, svg, fmt] of jobs) {
    const img = sharp(Buffer.from(svg));
    const file = path.join(OUT, name);
    if (fmt === 'png') await img.png({ compressionLevel: 9 }).toFile(file);
    else await img.jpeg({ quality: 92, chromaSubsampling: '4:4:4' }).toFile(file);
    const st = fs.statSync(file);
    console.log(name, (st.size / 1024).toFixed(0) + 'KB');
  }
  console.log('original backgrounds written to', OUT);
})().catch((e) => {
  console.error('gen-backgrounds failed:', e);
  process.exit(1);
});
