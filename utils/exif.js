// 从 JPEG 的 APP1(Exif) 段读拍摄时间；用 DataView 实现，小程序与 Node 测试共用同一份代码。
const APP1 = 0xe1;
const SOS = 0xda;
const EOI = 0xd9;

function ascii(view, start, end) {
  let out = '';
  for (let i = start; i < end && i < view.byteLength; i += 1) out += String.fromCharCode(view.getUint8(i));
  return out;
}

function readTime(view, start, end, le) {
  const u16 = (o) => (o + 2 <= end ? view.getUint16(o, le) : 0);
  const u32 = (o) => (o + 4 <= end ? view.getUint32(o, le) : 0);
  if (start + 8 > end) return 0;
  if (u16(start + 2) !== 42) return 0;
  const ifd0 = start + u32(start + 4);
  const scan = (ifdOff) => {
    if (ifdOff + 2 > end) return { time: 0, exif: 0 };
    const count = u16(ifdOff);
    let exifPtr = 0;
    for (let k = 0; k < count; k += 1) {
      const e = ifdOff + 2 + k * 12;
      if (e + 12 > end) break;
      const tag = u16(e);
      const type = u16(e + 2);
      const n = u32(e + 4);
      if (tag === 0x8769) {
        exifPtr = start + u32(e + 8);
        continue;
      }
      if (type !== 2 || (tag !== 0x0132 && tag !== 0x9003)) continue;
      const at = n > 4 ? start + u32(e + 8) : e + 8;
      if (at + 19 > end) continue;
      const m = ascii(view, at, at + 19).match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/);
      if (m) return { time: new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime(), exif: 0 };
    }
    return { time: 0, exif: exifPtr };
  };
  const first = scan(ifd0);
  if (first.time) return first.time;
  if (first.exif) return scan(first.exif).time;
  return 0;
}

// buf: ArrayBuffer / Uint8Array / Buffer；返回毫秒时间戳，读不到返回 0（调用方回退当前时间）
function readJpegTime(buf) {
  let view = null;
  try {
    if (!buf) return 0;
    if (buf instanceof ArrayBuffer) view = new DataView(buf);
    else if (buf.buffer) view = new DataView(buf.buffer, buf.byteOffset || 0, buf.byteLength || buf.length);
    else return 0;
  } catch (e) {
    return 0;
  }
  if (view.byteLength < 4 || view.getUint8(0) !== 0xff || view.getUint8(1) !== 0xd8) return 0;
  let i = 2;
  while (i + 4 <= view.byteLength) {
    if (view.getUint8(i) !== 0xff) { i += 1; continue; }
    const marker = view.getUint8(i + 1);
    if (marker === SOS || marker === EOI) return 0;
    const len = view.getUint16(i + 2);
    if (len < 2) return 0;
    const seg = i + 4;
    // 截断文件里段长可能超出实际字节数，必须夹到 buffer 末尾
    const segEnd = Math.min(view.byteLength, i + 2 + len);
    if (marker === APP1 && ascii(view, seg, seg + 6) === 'Exif\0\0') {
      const tiff = seg + 6;
      const le = ascii(view, tiff, tiff + 2) === 'II';
      const t = readTime(view, tiff, segEnd, le);
      if (t) return t;
    }
    i = segEnd;
  }
  return 0;
}

module.exports = { readJpegTime };
