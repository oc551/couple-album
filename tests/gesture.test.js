const test = require('node:test');
const assert = require('node:assert');
const { swipeDir } = require('../utils/gesture.js');

test('swipeDir detects horizontal swipes past threshold', () => {
  assert.strictEqual(swipeDir(-120, 8, 50), 'left');
  assert.strictEqual(swipeDir(120, -8, 50), 'right');
});

test('swipeDir rejects below threshold, vertical-dominant and zero', () => {
  assert.strictEqual(swipeDir(-30, 0, 50), null);
  assert.strictEqual(swipeDir(-120, 200, 50), null);
  assert.strictEqual(swipeDir(0, 0, 50), null);
  assert.strictEqual(swipeDir(50, 0, 50), 'right');
});