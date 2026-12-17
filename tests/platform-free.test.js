const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const MODULES = ['utils/worklet.js', 'utils/gallery-view.js', 'utils/thumb-migrate.js'];

function loadWithoutWx(id) {
  const target = require.resolve(path.join(__dirname, '..', id));
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'wx');
  const touched = [];
  Object.defineProperty(globalThis, 'wx', {
    configurable: true,
    value: new Proxy({}, {
      get(_target, prop) { touched.push('get:' + String(prop)); throw new Error('wx get'); },
      has(_target, prop) { touched.push('has:' + String(prop)); throw new Error('wx has'); }
    })
  });
  try {
    delete require.cache[target];
    require(target);
  } finally {
    if (saved) Object.defineProperty(globalThis, 'wx', saved);
    else delete globalThis.wx;
  }
  assert.deepEqual(touched, [], id + ' touched wx while loading');
}

for (const id of MODULES) {
  test(id + ' loads without touching wx', function () { loadWithoutWx(id); });
}
