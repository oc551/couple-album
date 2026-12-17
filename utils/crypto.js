// G 方案加密内核（spec §14.2）：vendored tweetnacl secretbox = XSalsa20-Poly1305。
// 文件按 256KB 分块、每块 nonce = 文件随机 nonce + 帧号；元数据整包加密。纯 Uint8Array，小程序与 Node 共用。
const nacl = require('./vendor/tweetnacl.js');
const { sha256, sha256Hex, toHex } = require('./sha256.js');

const MAGIC = Uint8Array.from([0x43, 0x41, 0x45, 0x31]); // "CAE1"
const FRAME = 256 * 1024;
const NONCE = 24;
const TAG = 16;
const HEADER = MAGIC.length + 4 + NONCE;

function utf8Encode(str) {
  const s = String(str);
  const out = [];
  for (let i = 0; i < s.length; i += 1) {
    let code = s.charCodeAt(i);
    if (code < 0x80) out.push(code);
    else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 63));
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < s.length) {
      const next = s.charCodeAt(i + 1);
      const cp = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
      i += 1;
      out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
    } else out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
  }
  return Uint8Array.from(out);
}

function utf8Decode(bytes) {
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i];
    if (b0 < 0x80) { out += String.fromCharCode(b0); i += 1; continue; }
    if (b0 < 0xe0) { out += String.fromCharCode(((b0 & 31) << 6) | (bytes[i + 1] & 63)); i += 2; continue; }
    if (b0 < 0xf0) {
      out += String.fromCharCode(((b0 & 15) << 12) | ((bytes[i + 1] & 63) << 6) | (bytes[i + 2] & 63));
      i += 3;
      continue;
    }
    const cp = ((b0 & 7) << 18) | ((bytes[i + 1] & 63) << 12) | ((bytes[i + 2] & 63) << 6) | (bytes[i + 3] & 63);
    const v = cp - 0x10000;
    out += String.fromCharCode(0xd800 + (v >> 10), 0xdc00 + (v & 1023));
    i += 4;
  }
  return out;
}

function concat(list) {
  let total = 0;
  list.forEach((a) => { total += a.length; });
  const out = new Uint8Array(total);
  let off = 0;
  list.forEach((a) => { out.set(a, off); off += a.length; });
  return out;
}

function toBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (input && input.buffer) return new Uint8Array(input.buffer, input.byteOffset || 0, input.byteLength || input.length);
  return Uint8Array.from(input || []);
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function decodeBase64(text) {
  const clean = String(text || '').replace(/[^A-Za-z0-9+/]/g, '');
  const out = [];
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < clean.length; i += 1) {
    const v = B64.indexOf(clean[i]);
    if (v < 0) continue;
    buffer = (buffer << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >> bits) & 255);
    }
  }
  return Uint8Array.from(out);
}

// 服务端下发 base64 的 32B collectionKey；也接受 64 位 hex
function decodeKey(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    const bytes = new Uint8Array(32);
    for (let i = 0; i < 32; i += 1) bytes[i] = parseInt(raw.substr(i * 2, 2), 16);
    return bytes;
  }
  const bytes = decodeBase64(raw);
  return bytes.length === 32 ? bytes : null;
}

function newKey() {
  return randomBytes(32);
}

function newNonce() {
  return randomBytes(NONCE);
}

// 小程序无 node crypto 模块，nacl 没 PRNG；启动时用 wx.getRandomValues 预充熵池，这里同步取用
let entropy = new Uint8Array(0);

function pushEntropy(input) {
  const bytes = toBytes(input);
  const next = new Uint8Array(entropy.length + bytes.length);
  next.set(entropy, 0);
  next.set(bytes, entropy.length);
  entropy = next;
  return entropy.length;
}

function randomBytes(n) {
  try {
    return nacl.randomBytes(n);
  } catch (e) {
    // fall through to entropy pool
  }
  if (entropy.length < n) throw new Error('entropy not ready');
  const out = entropy.slice(0, n);
  entropy = entropy.slice(n);
  return out;
}

// 仅供 Node 侧（单测/脚本）注入 PRNG；小程序靠 wx.getRandomValues 预充熵池
function setPRNG(fn) {
  nacl.setPRNG(fn);
}

// 帧号写进 nonce 末 4 字节（大端），同文件内 nonce 不复用
function frameNonce(base, index) {
  const n = new Uint8Array(base);
  n[NONCE - 4] = (index >>> 24) & 255;
  n[NONCE - 3] = (index >>> 16) & 255;
  n[NONCE - 2] = (index >>> 8) & 255;
  n[NONCE - 1] = index & 255;
  return n;
}

function encryptFile(plain, key, opts) {
  const data = toBytes(plain);
  const frameSize = (opts && opts.frameSize) || FRAME;
  const nonce = (opts && opts.nonce) || newNonce();
  const header = new Uint8Array(HEADER);
  header.set(MAGIC, 0);
  new DataView(header.buffer).setUint32(4, frameSize);
  header.set(nonce, 8);
  const parts = [header];
  let index = 0;
  for (let off = 0; off < data.length || index === 0; off += frameSize) {
    const chunk = data.subarray(off, Math.min(data.length, off + frameSize));
    const ct = nacl.secretbox(chunk, frameNonce(nonce, index), key);
    const len = new Uint8Array(4);
    new DataView(len.buffer).setUint32(0, ct.length);
    parts.push(len, ct);
    index += 1;
    if (data.length === 0) break;
  }
  return concat(parts);
}

function decryptFile(blob, key) {
  const data = toBytes(blob);
  if (data.length < HEADER + 4) throw new Error('cipher too short');
  for (let i = 0; i < MAGIC.length; i += 1) {
    if (data[i] !== MAGIC[i]) throw new Error('bad magic');
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const frameSize = view.getUint32(4);
  if (frameSize <= 0) throw new Error('bad frame size');
  const nonce = data.subarray(8, 8 + NONCE);
  const parts = [];
  let off = HEADER;
  let index = 0;
  while (off < data.length) {
    if (off + 4 > data.length) throw new Error('truncated frame header');
    const len = view.getUint32(off);
    off += 4;
    if (len < TAG || off + len > data.length) throw new Error('truncated frame body');
    const plain = nacl.secretbox.open(data.subarray(off, off + len), frameNonce(nonce, index), key);
    if (!plain) throw new Error('decrypt failed');
    parts.push(plain);
    off += len;
    index += 1;
  }
  if (!parts.length) throw new Error('empty cipher');
  return concat(parts);
}

function encryptMeta(obj, key) {
  const nonce = newNonce();
  const ct = nacl.secretbox(utf8Encode(JSON.stringify(obj)), nonce, key);
  return concat([nonce, ct]);
}

function decryptMeta(blob, key) {
  const data = toBytes(blob);
  if (data.length <= NONCE + TAG) throw new Error('meta too short');
  const plain = nacl.secretbox.open(data.subarray(NONCE), data.subarray(0, NONCE), key);
  if (!plain) throw new Error('meta decrypt failed');
  return JSON.parse(utf8Decode(plain));
}

module.exports = {
  FRAME,
  NONCE,
  TAG,
  HEADER,
  MAGIC,
  newKey,
  newNonce,
  pushEntropy,
  randomBytes,
  setPRNG,
  frameNonce,
  encryptFile,
  decryptFile,
  encryptMeta,
  decryptMeta,
  sha256,
  sha256Hex,
  toHex,
  decodeKey,
  decodeBase64,
  utf8Encode,
  utf8Decode
};
