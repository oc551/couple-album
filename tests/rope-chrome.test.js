const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

// 回归守卫：背景切换按钮必须内联在页头，不能再 fixed 悬浮压住同步横幅/首块卡片
test('bg-switcher docks inline in every page header that renders it', () => {
  for (const name of ['rope', 'gallery', 'book']) {
    const wxml = read('pages/' + name + '/' + name + '.wxml');
    const tags = wxml.match(/<bg-switcher[^>]*>/g) || [];
    assert.equal(tags.length, 1, name + ' must render exactly one bg-switcher');
    assert.match(tags[0], /\binline\b/, name + ' bg-switcher must pass inline');
  }
  const css = read('components/bg-switcher/bg-switcher.wxss');
  const inline = css.match(/\.bg-btn\.inline\s*\{[^}]*\}/);
  assert.ok(inline, '.bg-btn.inline rule must exist');
  assert.match(inline[0], /position:\s*relative/, 'inline mode must cancel fixed positioning');
  assert.doesNotMatch(inline[0], /top:\s*calc\(/, 'inline mode must not keep the floating offset');
});

test('content blocks no longer reserve 64px for a floating button', () => {
  const banner = read('components/sync-banner/sync-banner.wxss');
  const bannerPad = banner.match(/\.banner\s*\{[^}]*padding:\s*([^;]+);/);
  assert.ok(bannerPad, '.banner padding must be declared');
  assert.ok(!/64px/.test(bannerPad[1]), 'sync banner must not reserve 64px: ' + bannerPad[1]);

  const rope = read('pages/rope/rope.wxss');
  const heroPad = rope.match(/\.herocard\s*\{[^}]*padding:\s*([^;]+);/);
  assert.ok(heroPad, '.herocard padding must be declared');
  assert.ok(!/64px/.test(heroPad[1]), 'herocard must not reserve 64px: ' + heroPad[1]);
});
