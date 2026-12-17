const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const strip = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '');

function block(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('(?:^|\\}|\\n)\\s*' + escaped + '\\s*\\{([^}]*)\\}');
  const hit = css.match(re);
  assert.ok(hit, 'missing css block ' + selector);
  return hit[1];
}

const WXML = 'components/bg-layer/bg-layer.wxml';
const WXSS = 'components/bg-layer/bg-layer.wxss';
const JS = 'components/bg-layer/bg-layer.js';

test('bg-layer keeps blur under main and wires a non-intercepting load probe', () => {
  const wxml = read(WXML);
  const css = strip(read(WXSS));
  assert.match(wxml, /<view class="bg-layer" aria-hidden="true">/, 'decorative layer must be hidden from the accessibility tree');

  const iBlur = wxml.indexOf('class="bg-blur"');
  const iMain = wxml.indexOf('class="bg-main');
  const iProbe = wxml.indexOf('<image class="bg-probe"');
  assert.ok(iBlur > 0 && iBlur < iMain && iMain < iProbe, 'blur fallback must stay below main, probe last');

  const blurTag = wxml.slice(iBlur, wxml.indexOf('</view>', iBlur));
  assert.match(blurTag, /background-image:url\(\{\{blurSrc\}\}\)/);

  const mainTag = wxml.slice(iMain, wxml.indexOf('>', iMain) + 1);
  assert.match(mainTag, /\{\{mainReady \? 'bg-main-ready' : ''\}\}/, 'fade class is driven by mainReady');
  assert.match(mainTag, /background-image:url\(\{\{src\}\}\)/);
  assert.match(mainTag, /background-size:\{\{mainSize\}\}/, 'per-image fit must stay on background-size');
  assert.match(mainTag, /background-position:\{\{mainPos\}\}/, 'per-image focus must stay on background-position');

  const probeTag = wxml.slice(iProbe, wxml.indexOf('>', iProbe) + 1);
  assert.match(probeTag, /src="\{\{src\}\}"/);
  assert.match(probeTag, /data-src="\{\{src\}\}"/);
  assert.match(probeTag, /bindload="onMainLoad"/);
  assert.match(probeTag, /binderror="onMainError"/);
  assert.match(probeTag, /aria-hidden="true"/);
  assert.doesNotMatch(probeTag, /display:\s*none/, 'display:none probe may never decode on Skyline');

  const layer = block(css, '.bg-layer');
  assert.match(layer, /position:\s*fixed/);
  assert.match(layer, /width:\s*100vw/);
  assert.match(layer, /height:\s*100vh/);
  assert.match(layer, /pointer-events:\s*none/, 'background layer must never intercept touches');
  assert.match(layer, /background-color:\s*var\(--k-bg/);

  const probe = block(css, '.bg-probe');
  assert.match(probe, /position:\s*absolute/);
  assert.match(probe, /width:\s*1px/);
  assert.match(probe, /height:\s*1px/, 'probe needs a non-zero paint box so the image actually decodes');
  assert.match(probe, /opacity:\s*0/);
  assert.match(probe, /pointer-events:\s*none/);
});

test('bg-layer fade animates only opacity from 0 and snaps on src switch', () => {
  const css = strip(read(WXSS));
  const main = block(css, '.bg-main');
  assert.match(main, /opacity:\s*0/);
  assert.doesNotMatch(main, /transition\s*:/, 'base state must snap to 0 so a switched src cannot flash at full opacity');
  const ready = block(css, '.bg-main.bg-main-ready');
  assert.match(ready, /opacity:\s*1/);

  const transitions = css.match(/transition\s*:[^;]+;/g) || [];
  assert.equal(transitions.length, 1, 'only the fade-in transition may be declared');
  assert.match(transitions[0], /^transition:\s*opacity\s+var\(--k-dur-fade,\s*180ms\)/, 'fade must reuse --k-dur-fade so reduceMotion zeroes it');
  assert.doesNotMatch(transitions[0], /transform|background|width|height|left|top|filter/);
});

test('bg-layer stays inside Skyline limits and does not enable worklet or runtime filters', () => {
  const css = strip(read(WXSS));
  const js = read(JS);
  assert.doesNotMatch(css, /@media\b/, 'Skyline ignores width media queries');
  assert.doesNotMatch(css, /:active\b/);
  assert.doesNotMatch(css, /will-change\s*:/);
  assert.doesNotMatch(css, /backdrop-filter\s*:/);
  assert.doesNotMatch(css, /filter\s*:/, 'blur is baked into -blur.jpg, never a runtime filter');
  assert.doesNotMatch(css, /@keyframes\b/, 'no page-local keyframes');
  assert.doesNotMatch(js, /createWorklet|applyAnimatedStyle|createAnimation/);
  const config = require('../utils/config.js');
  assert.equal(config.workletFast, false, 'low-end profile work must not flip the frozen worklet fast path');
});
