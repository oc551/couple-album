const test = require('node:test');
const assert = require('node:assert');
const { chooseBgFit } = require('../utils/bg-fit.js');

// 手机竖屏 390x844 (0.462)
const PHONE = [390, 844];
// 平板横屏 1180x820 (1.44)
const TABLET_L = [1180, 820];

test('竖图配竖屏：失配度 1 附近，cover 铺满', () => {
  assert.strictEqual(chooseBgFit(1600, 3464, ...PHONE), 'cover'); // bg-01 0.46
  assert.strictEqual(chooseBgFit(1080, 1920, ...PHONE), 'cover'); // bg-02 0.56 (m≈1.22)
});

test('横图配竖屏：失配度超过 1.5，contain 保完整', () => {
  assert.strictEqual(chooseBgFit(1920, 905, ...PHONE), 'contain'); // bg-04/05/06 2.12
  assert.strictEqual(chooseBgFit(1920, 1315, ...PHONE), 'contain'); // bg-03 1.46
});

test('方图在竖屏：失配度 2.16，contain', () => {
  assert.strictEqual(chooseBgFit(1080, 1080, ...PHONE), 'contain'); // bg-07
});

test('横图配横屏：近比例 cover', () => {
  assert.strictEqual(chooseBgFit(1920, 1315, ...TABLET_L), 'cover'); // m≈1.01
  assert.strictEqual(chooseBgFit(1920, 905, ...TABLET_L), 'cover'); // m≈1.48
});

test('竖图配横屏：失配度大，contain', () => {
  assert.strictEqual(chooseBgFit(1600, 3464, ...TABLET_L), 'contain');
});

test('阈值边界：失配度恰好 1.5 仍走 cover', () => {
  assert.strictEqual(chooseBgFit(150, 100, 100, 100), 'cover'); // m=1.5
  assert.strictEqual(chooseBgFit(151, 100, 100, 100), 'contain'); // m=1.51
});

test('非法尺寸回退 cover（保持铺满不破坏旧视觉）', () => {
  assert.strictEqual(chooseBgFit(0, 0, ...PHONE), 'cover');
  assert.strictEqual(chooseBgFit(undefined, 905, ...PHONE), 'cover');
  assert.strictEqual(chooseBgFit(1920, 905, 0, 0), 'cover');
});

test('manifest 逐图 fit/focus 已完整写入 dims', () => {
  const manifest = require('../theme/starry/backgrounds/manifest.js');
  const dims = require('../theme/starry/backgrounds/opt/dims.js');
  assert.ok(manifest.length > 0);
  for (const b of manifest) {
    const base = b.file.split('/').pop();
    const d = dims[base];
    assert.ok(d && d.w > 0 && d.h > 0, '缺少 dims: ' + base);
    const wantFit = b.fit === 'cover' || b.fit === 'contain' ? b.fit : 'auto';
    assert.strictEqual(d.fit, wantFit, base + ' fit 未同步');
    assert.match(d.focus, /^\d{1,3}% \d{1,3}%$/, base + ' focus 格式不合法');
    if (b.focus) assert.strictEqual(d.focus, b.focus, base + ' focus 未同步');
  }
});
