const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const js = fs.readFileSync(path.join(root, 'pages/rope/rope.js'), 'utf8');

// 回归守卫：离开晾绳时 stopScene 只清了 JS 侧 _sway，data.ropeSway 会停在半路；
// 回到本页若不重测 #ropeArea 也不清摆动，相册夹会带着竖向残移错位、拖拽落点也按旧矩形算。
test('rope onShow re-measures the rope area and clears leftover sway', () => {
  const m = js.match(/onShow\(\)\s*\{([\s\S]*?)\n  \},/);
  assert.ok(m, 'rope onShow must exist');
  const body = m[1];
  assert.match(body, /this\.measure\(\)/, 'onShow must re-measure #ropeArea after returning');
  assert.match(body, /ropeSway:\s*0/, 'onShow must reset the leftover sway to exactly 0');
});

// 回归守卫：onLoad 里 refresh 的 setData 还没渲染就 measure 会缓存空态几何，
// 首次拖拽的锚点与 trashzone 命中区都会按旧矩形算；首屏渲染完成与显隐回忆条后必须重测。
test('rope measures only after layout-affecting data has rendered', () => {
  const onReady = js.match(/onReady\(\)\s*\{([\s\S]*?)\n  \},/);
  assert.ok(onReady && /this\.measure\(\)/.test(onReady[1]), 'onReady must measure after the first render');
  assert.match(js, /layoutAffect[\s\S]{0,220}this\.measure\(\)/, 'refresh must re-measure when empty/recent strips/upload chip change');
  const onLoad = js.match(/onLoad\(\)\s*\{([\s\S]*?)\n  \},/);
  assert.ok(onLoad, 'rope onLoad must exist');
  assert.doesNotMatch(onLoad[1], /this\.refresh\(\);\s*\n\s*this\.measure\(\);/, 'onLoad must not measure synchronously before refresh renders');
});
