const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');

function run(script, args) {
  return execFileSync(process.execPath, [path.join(ROOT, 'tools', script)].concat(args), { cwd: ROOT, encoding: 'utf8' });
}

test('optimize-backgrounds accepts --theme and defaults to starry', () => {
  const src = fs.readFileSync(path.join(ROOT, 'tools/optimize-backgrounds.js'), 'utf8');
  assert.match(src, /--theme|argv/, 'script must parse a theme argument');
  assert.match(src, /starry/, 'starry remains the default');
  const out = run('optimize-backgrounds.js', []);
  assert.match(out, /optimized backgrounds/, 'no-arg run prints the optimization summary');
  assert.ok(out.includes(path.join('theme', 'starry', 'backgrounds', 'opt')), 'summary targets the default starry opt dir');
  assert.ok(fs.existsSync(path.join(ROOT, 'theme/starry/backgrounds/opt/bg-01.jpg')), 'starry opt assets intact');
});

test('build-demo injects BGS from the manifest instead of a handwritten copy', () => {
  const tpl = fs.readFileSync(path.join(ROOT, 'tools/demo-template.html'), 'utf8');
  assert.match(tpl, /__BGS__/, 'template has a BGS placeholder');
  const handwritten = tpl.match(/(?:const|var)\s+BGS\s*=\s*\[\s*\{/);
  assert.strictEqual(handwritten, null, 'the handwritten BGS array must be gone');
  run('build-demo.js', []);
  const out = fs.readFileSync(path.join(ROOT, 'docs/demo-for-her.html'), 'utf8');
  const manifest = require('../theme/starry/backgrounds/manifest.js');
  const m = out.match(/var BGS = (\[[\s\S]*?\]);/);
  assert.ok(m, 'BGS array must exist');
  assert.deepStrictEqual(JSON.parse(m[1]), manifest.map((b) => ({ id: b.id, n: b.name })));
  assert.ok(!/__BGS__|__IMAGES__|__LAYOUT__|__FLIP__/.test(out), 'no placeholder left unresolved');
});

test('gen-sfx accepts --theme (contrast.js is a library, not a CLI)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'tools/gen-sfx.js'), 'utf8');
  assert.match(src, /--theme|argv/, 'gen-sfx must parse a theme argument');
  const c = require('../tools/contrast.js');
  assert.deepStrictEqual(Object.keys(c).sort(), ['contrastRatio', 'hexToRgb', 'readTokens', 'relLuminance'], 'contrast.js stays a pure library');
});

test('a minimal fixture theme can be driven through the pipeline (extractor non-empty)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'theme-probe-'));
  try {
    const name = 'probe';
    const dir = path.join(ROOT, 'theme', name, 'backgrounds');
    fs.mkdirSync(dir, { recursive: true });
    // 用 sharp 生成一张原创纯色源图，避免依赖任何既有素材
    const sharp = require('sharp');
    return sharp({ create: { width: 1200, height: 800, channels: 3, background: { r: 11, g: 16, b: 38 } } })
      .jpeg({ quality: 80 }).toFile(path.join(dir, 'bg-01.jpg'))
      .then(() => {
        fs.writeFileSync(path.join(dir, 'manifest.js'), 'module.exports = [{ id: "bg-01", file: "opt/bg-01.jpg", name: "探针" }];\n', 'utf8');
        run('optimize-backgrounds.js', ['--theme=' + name]);
        assert.ok(fs.existsSync(path.join(dir, 'opt/bg-01.jpg')), 'opt asset generated for the fixture theme');
        assert.ok(fs.existsSync(path.join(dir, 'opt/bg-01-blur.jpg')), 'blur fill generated too');
        assert.ok(fs.existsSync(path.join(dir, 'opt/bg-01-preview.jpg')), 'small preview generated too');
        assert.ok(fs.existsSync(path.join(ROOT, 'theme/starry/backgrounds/opt/bg-01.jpg')), 'starry untouched');
      })
      .finally(() => {
        fs.rmSync(path.join(ROOT, 'theme', name), { recursive: true, force: true });
        fs.rmSync(tmp, { recursive: true, force: true });
      });
  } catch (e) { fs.rmSync(tmp, { recursive: true, force: true }); throw e; }
});