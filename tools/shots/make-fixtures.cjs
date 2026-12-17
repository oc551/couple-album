// 生成取证用测试照片：高对比、带编号与渐变，便于在晾绳/图书/相册/灯箱里肉眼区分卡片边界与层次。
// 产物只进 tools/shots/fixtures（gitignore），不触碰 seedDemo 真源。
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT = path.join(__dirname, 'fixtures');
const W = 1200;
const H = 1500;

const PALETTES = [
  { a: [212, 68, 124], b: [58, 49, 64] },
  { a: [143, 127, 168], b: [242, 167, 195] },
  { a: [36, 31, 38], b: [184, 68, 124] },
  { a: [255, 253, 251], b: [143, 127, 168] },
  { a: [242, 167, 195], b: [36, 31, 38] },
  { a: [110, 100, 120], b: [212, 203, 224] }
];

function crc32(buf) {
  let c;
  const table = crc32.table || (crc32.table = (() => {
    const t = [];
    for (let n = 0; n < 256; n++) {
      c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })());
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
  }
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// 5x7 点阵数字，用于在图上打序号，纯手写不引依赖。
const GLYPHS = {
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['11111', '00010', '00100', '00010', '00001', '10001', '01110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110']
};

function drawDigit(rgba, digit, ox, oy, scale, color) {
  const g = GLYPHS[digit];
  for (let r = 0; r < 7; r++) {
    for (let c = 0; c < 5; c++) {
      if (g[r][c] !== '1') continue;
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const x = ox + c * scale + dx;
          const y = oy + r * scale + dy;
          if (x < 0 || x >= W || y < 0 || y >= H) continue;
          const i = (y * W + x) * 4;
          rgba[i] = color[0];
          rgba[i + 1] = color[1];
          rgba[i + 2] = color[2];
          rgba[i + 3] = 255;
        }
      }
    }
  }
}

function makeImage(index) {
  const pal = PALETTES[index % PALETTES.length];
  const rgba = Buffer.alloc(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const t = (x / W + y / H) / 2;
      const d = Math.hypot(x - W / 2, y - H / 2) / Math.hypot(W / 2, H / 2);
      const v = Math.max(0, Math.min(1, t * 0.75 + d * 0.25));
      const i = (y * W + x) * 4;
      rgba[i] = Math.round(pal.a[0] + (pal.b[0] - pal.a[0]) * v);
      rgba[i + 1] = Math.round(pal.a[1] + (pal.b[1] - pal.a[1]) * v);
      rgba[i + 2] = Math.round(pal.a[2] + (pal.b[2] - pal.a[2]) * v);
      rgba[i + 3] = 255;
    }
  }
  const digit = String(index + 1);
  const scale = 28;
  const gx = 90;
  const gy = 90;
  drawDigit(rgba, digit, gx, gy, scale, [255, 253, 251]);
  drawDigit(rgba, digit, gx - 3, gy - 3, scale, [36, 31, 38]);
  return encodePng(W, H, rgba);
}

fs.mkdirSync(OUT, { recursive: true });
for (let i = 0; i < 6; i++) {
  const file = path.join(OUT, 'test-photo-' + (i + 1) + '.png');
  fs.writeFileSync(file, makeImage(i));
  console.log(file + ' ' + fs.statSync(file).size);
}
