const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const wxml = fs.readFileSync(path.join(ROOT, 'pages/rope/rope.wxml'), 'utf8');
const wxss = fs.readFileSync(path.join(ROOT, 'pages/rope/rope.wxss'), 'utf8');

function cssBlock(sel) {
  const i = wxss.indexOf(sel + ' {');
  assert.ok(i >= 0, 'missing css block ' + sel);
  return wxss.slice(i, wxss.indexOf('}', i));
}

test('rope empty copy is constrained so Skyline wraps it inside the card', () => {
  const block = cssBlock('.empty-copy');
  assert.match(block, /(width:\s*100%|align-self:\s*stretch)/, '.empty-copy must constrain its width under align-items:center');
});

test('empty rope shrinks the rope stage so the empty card clears the bottom controls', () => {
  const empty = cssBlock('.rope-area-empty');
  const base = cssBlock('.rope-area');
  const baseH = Number((base.match(/height:\s*([\d.]+)rpx/) || [])[1]);
  const emptyH = Number((empty.match(/height:\s*([\d.]+)rpx/) || [])[1]);
  assert.ok(Number.isFinite(baseH) && Number.isFinite(emptyH), 'rope area heights must be declared in rpx');
  assert.ok(emptyH <= baseH - 120, 'empty rope stage must free at least 120rpx for the empty card');
  assert.match(wxml, /class="rope-area[^"]*rope-area-empty/, 'rope area must switch to the empty modifier');
});

test('empty rope hides the floating action row and offers all CTAs inside the empty card', () => {
  assert.match(wxml, /<view[^>]*wx:if="\{\{!empty\}\}"[^>]*class="fabrow\b/, 'fabrow must not float over the empty card');
  const start = wxml.indexOf('class="empty-card"');
  const end = wxml.indexOf('class="trashzone', start);
  assert.ok(start > 0 && end > start, 'empty card block must exist');
  const card = wxml.slice(start, end);
  assert.match(card, /bindtap="upload"/, 'empty card keeps upload CTA');
  assert.match(card, /bindtap="seed"/, 'empty card keeps seed CTA');
  assert.match(card, /bindtap="openPicker"/, 'empty card must expose the gallery picker entry');
  assert.match(cssBlock('.empty-actions'), /flex-wrap:\s*wrap/, 'three empty actions must wrap on narrow cards');
});
