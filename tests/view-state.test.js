const test = require('node:test');
const assert = require('node:assert');
const { readMode, writeMode, clearMode } = require('../utils/view-state');

test('view state is isolated by mode and returns defensive copies', () => {
  clearMode();
  writeMode('gallery', { search: '示例市', scrollTop: 480 });
  writeMode('book', { index: 4 });
  assert.strictEqual(readMode('gallery').search, '示例市');
  assert.strictEqual(readMode('gallery').scrollTop, 480);
  assert.strictEqual(readMode('book').index, 4);
  assert.strictEqual(readMode('book').search, undefined);
  const copy = readMode('gallery');
  copy.search = 'changed';
  assert.strictEqual(readMode('gallery').search, '示例市');
  clearMode('gallery');
  assert.strictEqual(readMode('gallery').search, '');
  assert.strictEqual(readMode('book').index, 4);
});
