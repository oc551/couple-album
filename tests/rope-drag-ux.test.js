const test = require('node:test');
const assert = require('node:assert/strict');
const layout = require('../utils/layout.js');

test('edgePanInfo only activates inside the edge bands with proportional depth', () => {
  assert.deepEqual(layout.edgePanInfo(195, 390, 48), { active: false, direction: 0, depth: 0 });
  const left = layout.edgePanInfo(12, 390, 48);
  assert.equal(left.active, true);
  assert.equal(left.direction, 1);
  assert.ok(left.depth > 0.7 && left.depth <= 1);
  const right = layout.edgePanInfo(380, 390, 48);
  assert.equal(right.active, true);
  assert.equal(right.direction, -1);
  assert.ok(right.depth > 0.7 && right.depth <= 1);
  assert.equal(layout.edgePanInfo(-20, 390, 48).depth, 1);
  assert.equal(layout.edgePanInfo(410, 390, 48).depth, 1);
});

test('dragBounds keeps a visible strip and softClamp resists leaving it', () => {
  const b = layout.dragBounds(390, 844, 88, 220);
  assert.equal(b.minLeft, -44);
  assert.equal(b.maxLeft, 346);
  assert.equal(b.minTop, 8);
  assert.equal(b.maxTop, 796);
  assert.equal(layout.softClamp(100, b.minLeft, b.maxLeft), 100);
  const low = layout.softClamp(-80, b.minLeft, b.maxLeft, 0.25, 24);
  assert.ok(low < b.minLeft && low >= b.minLeft - 24, 'soft clamp may overshoot but stays capped');
  const high = layout.softClamp(400, b.minLeft, b.maxLeft, 0.25, 24);
  assert.ok(high > b.maxLeft && high <= b.maxLeft + 24);
});

test('trashHit uses a sticky margin only after the finger is already hot', () => {
  const rect = { left: 100, top: 700, width: 190, height: 40 };
  assert.equal(layout.trashHit(rect, 95, 720, false), false);
  assert.equal(layout.trashHit(rect, 95, 720, true), true);
  assert.equal(layout.trashHit(rect, 120, 720, false), true);
  assert.equal(layout.trashHit(rect, 120, 690, false), false);
  assert.equal(layout.trashHit(rect, 120, 690, true), true);
  assert.equal(layout.trashHit(null, 120, 720, true), false);
});
