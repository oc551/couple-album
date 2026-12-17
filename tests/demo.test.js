const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const tpl = fs.readFileSync(path.join(root, 'tools', 'demo-template.html'), 'utf8');
const build = fs.readFileSync(path.join(root, 'tools', 'build-demo.js'), 'utf8');
const page = fs.readFileSync(path.join(root, 'pages', 'rope', 'rope.js'), 'utf8') + '\n' +
  fs.readFileSync(path.join(root, 'pages', 'rope', 'drag-handlers.js'), 'utf8');
const out = fs.readFileSync(path.join(root, 'docs', 'demo-for-her.html'), 'utf8');

test('preview breakpoint is the shared 600 tablet minimum', () => {
  assert.ok(!/min-width:\s*720px/.test(tpl), 'no 720px media query may remain');
  assert.ok(!/>=\s*720\b/.test(tpl), 'no 720px JS breakpoint may remain');
  assert.ok(/min-width:\s*600px/.test(tpl), 'tablet media query must start at 600px');
  assert.ok(tpl.includes('Layout.TABLET_MIN'), 'wide() must read the shared breakpoint');
});

test('preview rope reuses the shared layout algorithm', () => {
  assert.ok(tpl.includes('__LAYOUT__'), 'template must reserve a layout injection slot');
  assert.ok(tpl.includes('Layout.ropeGeometry'), 'rope metrics must come from layout.ropeGeometry');
  assert.ok(tpl.includes('Layout.ropePoint'), 'clip positions must come from layout.ropePoint');
  assert.ok(tpl.includes('Layout.ropeOrderFromX'), 'drag order must come from layout.ropeOrderFromX');
  assert.ok(!tpl.includes('cw=wide()?141:118'), 'hard-coded rope widths must be gone');
  assert.ok(!tpl.includes('18+64*4*t*(1-t)'), 'hard-coded rope sag must be gone');
});

test('real rope page calls the shared helpers instead of local copies', () => {
  assert.ok(page.includes('layout.ropeGeometry('));
  assert.ok(page.includes('layout.ropePoint('));
  assert.ok(page.includes('layout.ropeOrderFromX('));
  assert.ok(page.includes('layout.ropeSvg('), 'the drawn rope must come from the shared curve');
  assert.ok(!page.includes('M0,9 C30,27'), 'hand-written rope path must be gone from the page');
  assert.ok(!page.includes('const ROPE_TOP'), 'local rope constants must move into layout.js');
  assert.ok(!page.includes('function ropeY('), 'local ropeY must move into layout.js');
  assert.ok(!page.includes('function tiltOf('), 'local tiltOf must move into layout.js');
});

test('preview rope draws from the shared curve too', () => {
  assert.ok(tpl.includes('Layout.ropeSvg('), 'preview rope must draw from layout.ropeSvg');
  assert.ok(!tpl.includes('M0,6 C30,24'), 'hand-written preview rope path must be gone');
  assert.ok(!tpl.includes('M0,9 C30,27'), 'hand-written preview rope path must be gone');
});

test('demo build injects the real layout module and resolves placeholders', () => {
  assert.ok(build.includes('layout.js'), 'build must read utils/layout.js');
  assert.ok(build.includes('__LAYOUT__'), 'build must replace the layout slot');
  assert.ok(!out.includes('__LAYOUT__'), 'built demo must not keep the layout slot');
  assert.ok(!out.includes('__IMAGES__'), 'built demo must not keep the image slot');
  assert.ok(out.includes('ropeGeometry'), 'built demo must contain the shared rope code');
  assert.ok(out.includes('TABLET_MIN'), 'built demo must contain the shared breakpoint');
});