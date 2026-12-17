const crypto = require('crypto');
const path = require('path');

const TYPES = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  m4v: 'video/x-m4v',
  '3gp': 'video/3gpp',
  webm: 'video/webm',
  orig: 'application/octet-stream'
};

function signUrl(secret, kind, id, exp) {
  const sig = crypto.createHmac('sha256', secret).update(kind + '|' + id + '|' + exp).digest('hex');
  return { exp: exp, sig: sig };
}

function verifyUrl(secret, kind, id, exp, sig) {
  if (!/^\d+$/.test(String(exp)) || Number(exp) < Date.now()) return false;
  if (!/^[a-f0-9]{64}$/.test(String(sig))) return false;
  const want = crypto.createHmac('sha256', secret).update(kind + '|' + id + '|' + exp).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig));
}

function safeJoin(root, kind, name) {
  if (!['orig', 'comp', 'thumb'].includes(kind)) return null;
  if (!/^[A-Za-z0-9._-]+$/.test(name)) return null;
  if (name === '.' || name === '..') return null;
  const base = path.join(root, 'photos');
  const p = path.join(base, kind, name);
  return p.startsWith(base) ? p : null;
}

function contentType(name) {
  const ext = path.extname(String(name || '')).slice(1).toLowerCase();
  return TYPES[ext] || 'application/octet-stream';
}

module.exports = { signUrl, verifyUrl, safeJoin, contentType };