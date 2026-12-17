const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

test('gallery uses custom scroll, sticky sections and grid-view direct children', () => {
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/gallery/gallery.wxml'), 'utf8');
  assert.match(wxml, /type="custom"/);
  assert.match(wxml, /<sticky-section[^>]+wx:for="\{\{groups\}\}"/);
  assert.match(wxml, /<sticky-header class="g-month">/);
  assert.match(wxml, /<grid-view class="g-gridview" type="aligned"/);
  assert.match(wxml, /cross-axis-count="\{\{displayCols\}\}"/);
  assert.match(wxml, /main-axis-gap="\{\{gridGapPx\}\}"/);
  assert.match(wxml, /padding="\{\{gridPadding\}\}"/);
  assert.match(wxml, /style="height:\{\{gridItemPx\}\}px;"/);
  assert.doesNotMatch(wxml, /<view class="g-grid">/);
});

test('gallery CSS removes the old sticky month and flex grid', () => {
  const css = fs.readFileSync(path.join(ROOT, 'pages/gallery/gallery.wxss'), 'utf8');
  const month = css.match(/\.g-month\s*\{[\s\S]*?\}/);
  assert.ok(month, 'g-month block exists');
  assert.doesNotMatch(month[0], /position:\s*sticky/);
  const item = css.match(/\.g-item\s*\{[\s\S]*?\}/);
  assert.ok(item, 'g-item block exists');
  assert.match(item[0], /width:\s*100%/);
  assert.doesNotMatch(css, /\.g-grid\s*\{/);
});

test('gallery page refreshes through the shared view model', () => {
  const js = fs.readFileSync(path.join(ROOT, 'pages/gallery/gallery.js'), 'utf8');
  assert.match(js, /require\('\.\.\/\.\.\/utils\/gallery-view\.js'\)/);
  assert.match(js, /buildGalleryView\(/);
  assert.doesNotMatch(js, /monthKey\(/);
});
