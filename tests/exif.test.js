const test = require('node:test');
const assert = require('node:assert/strict');
const { readJpegTime } = require('../utils/exif.js');

// 组装一个最小 JPEG：SOI + APP1(Exif, IFD0 只有 DateTime 0x0132) + EOI
function jpegWithDateTime(text, littleEndian) {
  const tiff = [];
  const stamp = Buffer.from(text + '\0', 'ascii');
  // TIFF header(8) + IFD0(count2 + entry12 + next4) = 26，字符串紧跟在 26
  const ifd0 = 8;
  const strAt = 26;
  const h = littleEndian ? ['I', 'I'] : ['M', 'M'];
  tiff.push(...h.map((c) => c.charCodeAt(0)));
  const w16 = (v) => (littleEndian ? [v & 0xff, (v >> 8) & 0xff] : [(v >> 8) & 0xff, v & 0xff]);
  const w32 = (v) => (littleEndian
    ? [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff]
    : [(v >> 24) & 0xff, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff]);
  tiff.push(...w16(42), ...w32(ifd0));
  tiff.push(...w16(1)); // entry count
  tiff.push(...w16(0x0132), ...w16(2), ...w32(20), ...w32(strAt));
  tiff.push(...w32(0)); // next IFD
  tiff.push(...stamp);
  const tiffBuf = Buffer.from(tiff);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1]), Buffer.alloc(2), Buffer.from('Exif\0\0', 'ascii'), tiffBuf]);
  app1.writeUInt16BE(app1.length - 2, 2);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app1, Buffer.from([0xff, 0xd9])]);
}

test('readJpegTime reads EXIF DateTime in both byte orders', () => {
  const le = jpegWithDateTime('2024:05:06 07:08:09', true);
  assert.equal(new Date(readJpegTime(le)).getFullYear(), 2024);
  const d = new Date(readJpegTime(le));
  assert.deepEqual([d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()], [4, 6, 7, 8]);
  const be = jpegWithDateTime('2021:12:31 23:59:58', false);
  assert.equal(new Date(readJpegTime(be)).getDate(), 31);
});

test('readJpegTime fails soft for non-jpeg, missing exif and truncated buffers', () => {
  assert.equal(readJpegTime(Buffer.from('not-an-image')), 0);
  assert.equal(readJpegTime(Buffer.from([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02])), 0);
  assert.equal(readJpegTime(Buffer.alloc(0)), 0);
  assert.equal(readJpegTime(null), 0);
  const truncated = jpegWithDateTime('2024:05:06 07:08:09', true).slice(0, 12);
  assert.equal(readJpegTime(truncated), 0);
});

test('readJpegTime accepts ArrayBuffer and Uint8Array views with offsets', () => {
  const src = jpegWithDateTime('2019:01:02 03:04:05', true);
  const ab = src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength);
  assert.ok(readJpegTime(ab) > 0);
  const padded = Buffer.concat([Buffer.from([0, 0, 0]), src]);
  const view = new Uint8Array(padded.buffer, padded.byteOffset + 3, src.length);
  assert.ok(readJpegTime(view) > 0);
});
