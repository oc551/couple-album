// 小程序运行时不提供 require('crypto')：vendored tweetnacl 必须容错，crypto.js 必须能走熵池
require('./helpers/prng.js');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

test('vendored tweetnacl has no module requires (miniprogram compiler scans them statically)', () => {
  const src = fs.readFileSync(path.join(root, 'utils/vendor/tweetnacl.js'), 'utf8');
  assert.ok(!/require\s*\(/.test(src), 'vendor must not call require at all');
  assert.ok(!/fromCharCode\(99, 114, 121, 112, 116, 111\)/.test(src), 'no dynamic crypto name hack either');
});

test('crypto core exposes entropy-pool fallback used when nacl has no PRNG', () => {
  const cryptoCore = require(path.join(root, 'utils/crypto.js'));
  assert.equal(typeof cryptoCore.pushEntropy, 'function');
  assert.equal(typeof cryptoCore.randomBytes, 'function');
  assert.equal(typeof cryptoCore.setPRNG, 'function');
  const before = cryptoCore.randomBytes(8);
  assert.equal(before.length, 8);
  assert.equal(cryptoCore.pushEntropy(Uint8Array.from([1, 2, 3])), 3);
});

test('app warms entropy from wx.getRandomValues before any encryption', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.match(app, /wx\.getRandomValues\(/);
  assert.match(app, /cryptoCore\.pushEntropy\(res\.randomValues\)/);
  assert.match(app, /onLaunch\(\) \{\s*\n\s*warmEntropy\(\);/, 'warmEntropy must run first in onLaunch');
});

test('app.json enables glassEaselWebview for skyline fallback', () => {
  const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
  assert.equal(app.glassEaselWebview, true);
  assert.equal(app.componentFramework, 'glass-easel');
});
