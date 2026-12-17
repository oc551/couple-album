const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

// 回归守卫：全局注册会被 lazyCodeLoading 判定为影响按需注入并告警；
// 组件必须按页声明，漏声明的页会静默渲染失败。
test('every component a page uses is registered in that page json', () => {
  const app = JSON.parse(read('app.json'));
  const global = app.usingComponents || {};
  const pages = app.pages || [];
  assert.ok(pages.length >= 6, 'app.json must list all pages');

  const components = fs
    .readdirSync(path.join(root, 'components'))
    .filter((dir) => fs.existsSync(path.join(root, 'components', dir, dir + '.js')));
  assert.ok(components.length >= 7, 'component directory must be discoverable, got ' + components.length);

  for (const page of pages) {
    const name = page.split('/')[1];
    const wxml = read('pages/' + name + '/' + name + '.wxml');
    const json = JSON.parse(read('pages/' + name + '/' + name + '.json'));
    const declared = Object.assign({}, global, json.usingComponents || {});
    for (const comp of components) {
      if (wxml.indexOf('<' + comp) < 0) continue;
      assert.ok(declared[comp], name + ' uses <' + comp + '> but never declares it in ' + name + '.json');
    }
  }
});

test('app.json keeps lazy loading on and does not fall back to global components', () => {
  const app = JSON.parse(read('app.json'));
  assert.equal(app.lazyCodeLoading, 'requiredComponents', 'lazyCodeLoading must stay requiredComponents');
  assert.ok(!app.usingComponents || !Object.keys(app.usingComponents).length, 'global usingComponents defeats lazy loading and triggers the perf warning');
});
