const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const KIT = path.join(ROOT, 'styles', 'kit.wxss');
const PRESS_CLASSES = ['k-press', 'k-press-sm', 'k-press-fade'];

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function walk(dir, out) {
  const list = fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true });
  for (const entry of list) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      walk(rel, out);
    } else out.push(rel);
  }
  return out;
}

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '');
}

function tags(text) {
  const out = [];
  let i = 0;
  while (i < text.length) {
    const start = text.indexOf('<', i);
    if (start < 0) break;
    let j = start + 1;
    let quote = '';
    while (j < text.length) {
      const ch = text[j];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '>') break;
      j++;
    }
    out.push(text.slice(start, j + 1));
    i = j + 1;
  }
  return out;
}

const wxssFiles = walk('pages', [])
  .concat(walk('components', []))
  .concat(walk('styles', []))
  .filter((f) => f.endsWith('.wxss'))
  .concat(['app.wxss']);

const wxmlFiles = walk('pages', [])
  .concat(walk('components', []))
  .filter((f) => f.endsWith('.wxml'));

test('press classes are defined only in styles/kit.wxss', () => {
  for (const file of wxssFiles) {
    if (path.resolve(ROOT, file) === path.resolve(KIT)) continue;
    const css = stripComments(read(file));
    for (const cls of PRESS_CLASSES.concat('k-tap')) {
      const standalone = new RegExp('(?:^|[,\\s}])\\.' + cls + '\\s*\\{');
      assert.ok(!standalone.test(css), file + ' must not redefine .' + cls);
    }
  }
});

test('every hover-class is a single known press class', () => {
  const allow = PRESS_CLASSES.concat('none');
  for (const file of wxmlFiles) {
    const text = read(file);
    const hits = text.match(/hover-class="[^"]*"/g) || [];
    for (const hit of hits) {
      const value = hit.slice('hover-class="'.length, -1);
      assert.ok(!/\s/.test(value), file + ' hover-class must be a single class, got: ' + value);
      assert.ok(allow.indexOf(value) >= 0, file + ' uses unknown hover-class: ' + value);
    }
  }
});

test('every tag using k-tap also declares hover-class', () => {
  for (const file of wxmlFiles) {
    const text = read(file);
    for (const tag of tags(text)) {
      if (!/class="[^"]*\bk-tap\b/.test(tag)) continue;
      assert.ok(/hover-class="/.test(tag), file + ' has k-tap without hover-class: ' + tag.slice(0, 80));
      assert.ok(/hover-start-time="0"/.test(tag), file + ' has k-tap without hover-start-time=0: ' + tag.slice(0, 80));
    }
  }
});

test('no wxss uses the unsupported :active pseudo class', () => {
  for (const file of wxssFiles) {
    const css = stripComments(read(file));
    assert.ok(!/:active\b/.test(css), file + ' still uses :active (unsupported by Skyline)');
  }
});

test('component styles that use press classes import the kit first', () => {
  const needKit = new Set();
  for (const file of wxmlFiles) {
    if (!file.startsWith('components')) continue;
    if (!/\bk-tap\b/.test(read(file))) continue;
    needKit.add(file.replace(/\.wxml$/, '.wxss'));
  }
  assert.ok(needKit.size >= 6, 'expected at least six components to use press classes');
  for (const file of needKit) {
    const lines = read(file).split(/\r?\n/);
    assert.strictEqual(lines[0].trim(), '@import "../../styles/kit.wxss";', file + ' must import kit first');
  }
  const kit = read(path.join('styles', 'kit.wxss'));
  assert.ok(!/@import/.test(kit), 'kit must stay flat (no nested @import)');
});

test('no will-change, backdrop-filter or blur filter in wxss', () => {
  for (const file of wxssFiles) {
    const css = stripComments(read(file));
    assert.ok(!/will-change\s*:/.test(css), file + ' must not use will-change');
    assert.ok(!/backdrop-filter\s*:/.test(css), file + ' must not use backdrop-filter');
    const filters = css.match(/(^|[^-\w])filter\s*:[^;]+;/g) || [];
    for (const decl of filters) {
      assert.ok(/filter\s*:\s*invert\(/.test(decl), file + ' uses a paint-expensive filter: ' + decl.trim());
    }
  }
});

test('transitions only animate transform or opacity', () => {
  for (const file of wxssFiles) {
    const css = stripComments(read(file));
    const decls = css.match(/transition\s*:[^;]+;/g) || [];
    for (const decl of decls) {
      assert.ok(
        !/(box-shadow|background|width|height|left|top|margin|padding)\b/.test(decl),
        file + ' transitions a paint/layout property: ' + decl.trim()
      );
    }
  }
});

test('all keyframes live only in app.wxss', () => {
  for (const file of wxssFiles) {
    const css = stripComments(read(file));
    const hits = css.match(/@keyframes\s+[\w-]+/g) || [];
    if (!hits.length) continue;
    assert.strictEqual(path.resolve(ROOT, file), path.resolve(ROOT, 'app.wxss'), file + ' defines @keyframes outside app.wxss');
  }
  const app = read('app.wxss');
  for (const name of ['k-settle', 'k-rise', 'k-drop3d', 'k-page-land', 'k-item-in']) {
    assert.ok(new RegExp('@keyframes\\s+' + name + '\\b').test(app), 'app.wxss must define ' + name);
  }
});

test('bezier curves are declared only as tokens or var() fallbacks', () => {
  const appPath = path.resolve(ROOT, 'app.wxss');
  for (const file of wxssFiles) {
    if (path.resolve(ROOT, file) === appPath) continue;
    const lines = stripComments(read(file)).split(/\r?\n/);
    for (const line of lines) {
      if (!/cubic-bezier\(/.test(line)) continue;
      assert.ok(
        /var\(--k-ease-[\w-]+\s*,\s*cubic-bezier\(/.test(line),
        file + ' has a bare cubic-bezier: ' + line.trim()
      );
    }
  }
});

test('elastic overshoot stays within bounds', () => {
  for (const file of wxssFiles) {
    const lines = stripComments(read(file)).split(/\r?\n/);
    for (const line of lines) {
      const scale = line.match(/scale\((1\.[0-9]+)\)/);
      if (scale) assert.ok(Number(scale[1]) <= 1.04, file + ' overshoots above 1.04: ' + line.trim());
      if (/(k-press|active)/i.test(line)) {
        const shift = line.match(/translateY\(-([0-9.]+)rpx\)/);
        if (shift) assert.ok(Number(shift[1]) <= 4, file + ' lifts above 4rpx: ' + line.trim());
      }
    }
  }
});

test('primary buttons share the single canonical gradient token', () => {
  const canon = 'linear-gradient(180deg, #bd4b85 0%, #a83a6c 100%)';
  const appPath = path.resolve(ROOT, 'app.wxss');
  const app = stripComments(read('app.wxss'));
  const def = app.match(/--k-btn-primary-bg\s*:\s*([^;]+);/);
  assert.ok(def, 'app.wxss must define --k-btn-primary-bg');
  const defined = def[1].replace(/\s+/g, ' ').trim();
  assert.strictEqual(defined, canon, '--k-btn-primary-bg must stay the canonical primary gradient');
  const literals = app.match(/linear-gradient\(180deg,\s*#bd4b85\s+0%,\s*#a83a6c\s+100%\)/gi) || [];
  assert.strictEqual(literals.length, 1, 'app.wxss must write the canonical primary gradient exactly once');
  let uses = 0;
  for (const file of wxssFiles) {
    if (path.resolve(ROOT, file) === appPath) continue;
    const css = stripComments(read(file));
    assert.ok(!/#bd4b85|#a83a6c/i.test(css), file + ' must consume --k-btn-primary-bg instead of copying the primary gradient');
    uses += (css.match(/var\(--k-btn-primary-bg\)/g) || []).length;
  }
  assert.ok(uses >= 8, 'expected the canonical primary gradient across primary buttons, got ' + uses + ' token uses');
});

test('legacy pink/purple gradient stops are gone', () => {
  const banned = ['#c65b91', '#8b6d9c'];
  for (const file of wxssFiles) {
    if (path.resolve(ROOT, file) === path.resolve(ROOT, 'app.wxss')) continue;
    const css = stripComments(read(file));
    for (const color of banned) {
      assert.ok(css.toLowerCase().indexOf(color) < 0, file + ' still uses legacy color ' + color);
    }
  }
});

test('app.wxss keeps every color token declared in theme.js', () => {
  const theme = read(path.join('theme', 'starry', 'theme.js'));
  const app = read('app.wxss');
  const entries = [];
  const re = /(\w+)\s*:\s*'(#[0-9a-fA-F]{3,8})'/g;
  let hit = re.exec(theme);
  while (hit) {
    entries.push({ key: hit[1], value: hit[2] });
    hit = re.exec(theme);
  }
  assert.ok(entries.length >= 10, 'theme token list looks empty');
  for (const { key, value } of entries) {
    const cssVar = '--k-' + key.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
    const decl = app.match(new RegExp(cssVar + '\\s*:\\s*(#[0-9a-fA-F]{3,8})\\s*;'));
    assert.ok(decl, 'app.wxss is missing ' + cssVar);
    assert.strictEqual(decl[1].toLowerCase(), value.toLowerCase(), 'app.wxss ' + cssVar + ' drifted from theme.js ' + key);
  }
});

test('reduce-motion zeroes every duration token', () => {
  const app = stripComments(read('app.wxss'));
  const block = app.match(/\.reduce-motion\s*\{[\s\S]*?\}/);
  assert.ok(block, 'app.wxss must define a .reduce-motion variable block');
  for (const key of ['tap', 'release', 'settle', 'drop', 'fade']) {
    assert.match(block[0], new RegExp('--k-dur-' + key + '\\s*:\\s*0ms'), 'reduce-motion must zero --k-dur-' + key);
  }
});

test('box-shadow layers only ratchet down', () => {
  // Skyline 的 box-shadow 不支持多个叠加，多写的层不会渲染；基线 2026-12-12 = 21。
  const budget = 21;
  let count = 0;
  for (const file of wxssFiles) {
    const css = stripComments(read(file));
    const decls = css.match(/box-shadow\s*:[^;]+;/g) || [];
    for (const decl of decls) {
      const stripped = decl.replace(/rgba?\([^)]*\)/g, 'C');
      if (stripped.split(',').length > 1) count += 1;
    }
  }
  assert.ok(count <= budget, 'multi-layer box-shadow grew to ' + count + ' (budget ' + budget + ')');
});

test('hardcoded hex only ratchets down', () => {
  // 基线 2026-12-12 = 213；2026-12-17 token 收口后实测 = 19（余量为 var() 回退值与非 token 一次性色）。新颜色一律走 app.wxss 的 --k-* token。
  const budget = 19;
  let count = 0;
  for (const file of wxssFiles) {
    if (path.resolve(ROOT, file) === path.resolve(ROOT, 'app.wxss')) continue;
    const css = stripComments(read(file));
    count += (css.match(/#[0-9a-fA-F]{3,8}\b/g) || []).length;
  }
  assert.ok(count <= budget, 'hardcoded hex grew to ' + count + ' (budget ' + budget + ')');
});
