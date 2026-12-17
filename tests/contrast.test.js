const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { contrastRatio, readTokens } = require('../tools/contrast.js');

const ROOT = path.join(__dirname, '..');
const tokens = readTokens(path.join(ROOT, 'app.wxss'));

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '');
}

function readCss(rel) {
  return stripComments(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
}

function ruleBody(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('(?:^|\\n)\\s*' + escaped + '\\s*\\{([^}]*)\\}');
  const m = css.match(re);
  assert.ok(m, 'missing rule for ' + selector);
  return m[1];
}

function decl(body, prop) {
  const re = new RegExp('(?:^|[;{])\\s*' + prop + '\\s*:\\s*([^;]+);');
  const m = body.match(re);
  return m ? m[1].trim() : null;
}

function resolveHex(value) {
  let v = String(value || '').trim();
  const vm = v.match(/^var\((--k-[a-z0-9-]+)\)$/i);
  if (vm) v = tokens[vm[1].replace(/^--/, '')];
  assert.ok(v && /^#[0-9a-fA-F]{3,8}$/.test(v), 'expected a resolvable hex color, got: ' + value);
  return v;
}

function tokenValue(css, name) {
  const m = css.match(new RegExp('--' + name + '\\s*:\\s*([^;]+);'));
  return m ? m[1].trim() : null;
}

test('theme tokens meet WCAG contrast red lines', () => {
  assert.ok(tokens['k-ink'] && tokens['k-surface'], 'app.wxss exposes k-ink and k-surface');
  assert.ok(contrastRatio(tokens['k-ink'], tokens['k-surface']) >= 12, 'ink on surface must be >= 12:1');
  assert.ok(contrastRatio(tokens['k-surface'], tokens['k-accent-deep']) >= 4.5, 'surface text on accent-deep must be >= 4.5:1');
  assert.ok(contrastRatio(tokens['k-ink'], tokens['k-accent']) >= 4.5, 'ink on accent must be >= 4.5:1');
});

test('book date and meta pills clear 4.5:1 instead of the old 2.67:1 pink-on-pink', () => {
  const css = readCss('pages/book/book.wxss');
  for (const selector of ['.journal-date', '.preview-meta', '.follow-meta']) {
    const body = ruleBody(css, selector);
    const fg = resolveHex(decl(body, 'color'));
    const bg = resolveHex(decl(body, 'background'));
    const ratio = contrastRatio(fg, bg);
    assert.ok(ratio >= 4.5, selector + ' contrast ' + ratio.toFixed(2) + ':1 < 4.5:1 (' + fg + ' on ' + bg + ')');
  }
});

test('us text on soft surfaces clears 4.5:1', () => {
  const css = readCss('pages/us/us.wxss');
  const pairs = [
    ['.us-next-anni', '.us-next-anni'],
    ['.us-danger-text', '.us-danger'],
    ['.us-del-text', '.us-del'],
    ['.us-stamp-text', '.us-stamp'],
    ['.us-together-edit-text', '.us-together-edit'],
    ['.us-mini-text', '.us-mini'],
    ['.us-picker-text', '.us-picker'],
    ['.us-wish-check', '.us-wish-mark.is-done']
  ];
  for (const [fgSel, bgSel] of pairs) {
    const fg = resolveHex(decl(ruleBody(css, fgSel), 'color'));
    const bg = resolveHex(decl(ruleBody(css, bgSel), 'background'));
    const ratio = contrastRatio(fg, bg);
    assert.ok(ratio >= 4.5, fgSel + ' on ' + bgSel + ' contrast ' + ratio.toFixed(2) + ':1 < 4.5:1 (' + fg + ' on ' + bg + ')');
  }
});

test('gallery danger panel text clears 4.5:1', () => {
  const css = readCss('pages/gallery/gallery.wxss');
  const fg = resolveHex(decl(ruleBody(css, '.g-panel-danger-text'), 'color'));
  const bg = resolveHex(decl(ruleBody(css, '.g-panel-danger'), 'background'));
  const ratio = contrastRatio(fg, bg);
  assert.ok(ratio >= 4.5, '.g-panel-danger-text contrast ' + ratio.toFixed(2) + ':1 < 4.5:1 (' + fg + ' on ' + bg + ')');
});

test('book cover endpaper copy clears 4.5:1 against every gradient stop', () => {
  const css = readCss('pages/book/book.wxss');
  const fg = resolveHex(decl(ruleBody(css, '.endpaper-sub'), 'color'));
  const gradient = decl(ruleBody(css, '.follow-reverse-cover'), 'background');
  const stops = (gradient.match(/#[0-9a-fA-F]{3,8}\b/g) || []);
  assert.ok(stops.length >= 2, '.follow-reverse-cover must keep its gradient stops');
  for (const stop of stops) {
    const ratio = contrastRatio(fg, stop);
    assert.ok(ratio >= 4.5, '.endpaper-sub ' + fg + ' on ' + stop + ' is only ' + ratio.toFixed(2) + ':1');
  }
});

test('glass text backings keep ink readable even over a pure black background', () => {
  const appCss = readCss('app.wxss');
  const glass = tokenValue(appCss, 'k-glass-2');
  assert.ok(glass && /^linear-gradient\(/.test(glass), 'app.wxss must expose --k-glass-2 as a gradient');
  const stops = [];
  const re = /rgba?\(([^)]+)\)/g;
  let m;
  while ((m = re.exec(glass))) {
    const parts = m[1].split(',').map((s) => Number(s.trim()));
    if (parts.length >= 3) stops.push({ r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 });
  }
  assert.ok(stops.length >= 2, 'glass backing must declare at least two alpha stops');
  const ink = tokens['k-ink'];
  for (const over of [[0, 0, 0], [255, 255, 255]]) {
    for (const stop of stops) {
      const mixed = {
        r: Math.round(stop.r * stop.a + over[0] * (1 - stop.a)),
        g: Math.round(stop.g * stop.a + over[1] * (1 - stop.a)),
        b: Math.round(stop.b * stop.a + over[2] * (1 - stop.a))
      };
      const hex = '#' + [mixed.r, mixed.g, mixed.b].map((c) => c.toString(16).padStart(2, '0')).join('');
      const ratio = contrastRatio(ink, hex);
      assert.ok(ratio >= 4.5, 'ink on glass stops at ' + hex + ' is only ' + ratio.toFixed(2) + ':1');
    }
  }
  const bookCss = readCss('pages/book/book.wxss');
  const usCss = readCss('pages/us/us.wxss');
  assert.match(decl(ruleBody(usCss, '.us-title-pill'), 'background'), /var\(--k-glass-2\)/, 'us title pill needs a glass backing');
  assert.match(decl(ruleBody(bookCss, '.book-title-wrap'), 'background'), /var\(--k-glass-2\)/, 'book title pill needs a glass backing');
  assert.match(decl(ruleBody(bookCss, '.book-pageind'), 'background'), /var\(--k-glass-2\)/, 'book page badge needs a glass backing');
});
