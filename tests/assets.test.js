const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const theme = require('../theme/starry/theme.js');

const bgRoot = path.join(__dirname, '..', 'theme', 'starry', 'backgrounds');

test('background manifest points to optimized runtime assets', () => {
  let total = 0;
  for (const bg of theme.backgrounds) {
    assert.match(bg.file, /^opt\//, bg.id + ' must use opt/ runtime asset');
    const file = path.join(bgRoot, bg.file);
    assert.ok(fs.existsSync(file), bg.id + ' optimized file must exist');
    total += fs.statSync(file).size;
  }
  assert.ok(total < 1.5 * 1024 * 1024, 'optimized backgrounds must stay under 1.5MB');
});

test('bgUrl resolves the optimized background path', () => {
  assert.strictEqual(theme.bgUrl('bg-01'), '/theme/starry/backgrounds/opt/bg-01.jpg');
});

test('every background ships a small preview asset', async () => {
  let total = 0;
  for (const bg of theme.backgrounds) {
    assert.match(bg.preview || '', /^opt\/.+\.(png|jpe?g)$/i, bg.id + ' must declare an opt/ preview asset');
    const file = path.join(bgRoot, bg.preview);
    assert.ok(fs.existsSync(file), bg.id + ' preview file must exist');
    const size = fs.statSync(file).size;
    assert.ok(size <= 40 * 1024, bg.id + ' preview must stay under 40KB, got ' + size);
    const m = await sharp(file).metadata();
    assert.ok(m.width <= 320, bg.id + ' preview width must stay under 320, got ' + m.width);
    total += size;
  }
  assert.ok(total <= 200 * 1024, 'preview assets total must stay under 200KB');
});

test('bgPreviewUrl resolves the preview path', () => {
  assert.strictEqual(theme.bgPreviewUrl('bg-01'), '/theme/starry/backgrounds/opt/bg-01-preview.jpg');
});

const sharp = require('sharp');
const config = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'project.config.json'), 'utf8'));

test('packOptions excludes dev folders and every background source', () => {
  const rules = config.packOptions.ignore;
  const folders = rules.filter((r) => r.type === 'folder').map((r) => r.value);
  for (const f of ['server', 'docs', 'tools', 'tests', 'node_modules', '相册存储文件夹']) {
    assert.ok(folders.includes(f), f + ' must be pack-ignored');
  }
  const files = rules.filter((r) => r.type === 'file').map((r) => r.value);
  for (const bg of theme.backgrounds) {
    const src = 'theme/starry/backgrounds/' + path.basename(bg.file);
    assert.ok(files.includes(src), src + ' must be pack-ignored');
  }
});

test('every background ships a pre-blurred fill asset', () => {
  for (const bg of theme.backgrounds) {
    const base = path.basename(bg.file).replace(/\.(png|jpe?g)$/i, '-blur.jpg');
    const file = path.join(bgRoot, 'opt', base);
    assert.ok(fs.existsSync(file), bg.id + ' must ship opt/' + base);
    assert.ok(fs.statSync(file).size <= 40 * 1024, base + ' blur fill must stay under 40KB');
  }
});

test('optimized backgrounds stay within size and dimension budgets', async () => {
  let total = 0;
  for (const bg of theme.backgrounds) {
    const file = path.join(bgRoot, bg.file);
    const size = fs.statSync(file).size;
    assert.ok(size <= 300 * 1024, bg.id + ' must stay under 300KB');
    const m = await sharp(file).metadata();
    assert.ok(m.width <= 1920, bg.id + ' width must stay under 1920');
    total += size;
  }
  assert.ok(total <= 1024 * 1024, 'optimized backgrounds total must stay under 1MB');
});

test('png runtime asset keeps alpha iff source has meaningful transparency', async () => {
  for (const bg of theme.backgrounds.filter((b) => /\.png$/i.test(b.file))) {
    const src = path.join(bgRoot, path.basename(bg.file));
    const st = await sharp(src).stats();
    const meaningful = st.channels.length === 4 && st.channels[3].min < 255;
    const m = await sharp(path.join(bgRoot, bg.file)).metadata();
    assert.strictEqual(!!m.hasAlpha, meaningful, bg.id + ' alpha must match source transparency');
  }
});

test('pack-size gate passes and extraction is non-empty', () => {
  const { execFileSync } = require('child_process');
  const out = execFileSync(process.execPath, [path.join(__dirname, '..', 'tools', 'pack-size.js')], { encoding: 'utf8' });
  assert.match(out, /PACK_OK/);
  const count = Number(/PACK_FILES (\d+)/.exec(out)[1]);
  const bytes = Number(/PACK_BYTES (\d+)/.exec(out)[1]);
  assert.ok(count >= 50, 'pack walk must not silently shrink');
  assert.ok(bytes > 100 * 1024, 'pack bytes lower bound');
  assert.ok(bytes <= 2 * 1024 * 1024, 'main package must stay under 2MB');
});