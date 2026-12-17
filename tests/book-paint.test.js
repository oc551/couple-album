const test = require('node:test');
const assert = require('node:assert/strict');
const { flipPaint, leafStyle, shadowStyle, signedAngle } = require('../utils/book-paint.js');
const { flipLight } = require('../utils/flip.js');

test('flipPaint signs rotation by direction and exposes finite light values', () => {
  assert.equal(signedAngle(30, 'next'), -30);
  assert.equal(signedAngle(30, 'prev'), 30);
  const next = flipPaint(42, 'next');
  const prev = flipPaint(42, 'prev');
  assert.equal(next.rotate, -42);
  assert.equal(prev.rotate, 42);
  for (const key of ['shade', 'gloss', 'shadowOpacity', 'shadowScale']) {
    assert.equal(Number.isFinite(next[key]), true, key + ' must be finite');
  }
});

test('flipPaint matches flipLight at 0, 90 and 180 degrees', () => {
  [0, 90, 180].forEach((angle) => {
    const paint = flipPaint(angle, 'next');
    const light = flipLight(angle);
    assert.equal(paint.shade, light.shade);
    assert.equal(paint.gloss, light.gloss);
    assert.equal(paint.shadowOpacity, light.shadowOpacity);
    assert.equal(paint.shadowScale, light.shadowScale);
  });
  assert.equal(flipPaint(0, 'next').shade, 0);
  assert.equal(flipPaint(180, 'next').shade, 0);
});

test('leafStyle and shadowStyle keep the legacy css contract', () => {
  assert.equal(leafStyle(37.25, 'next'), 'transform:rotateY(-37.3deg)');
  assert.equal(leafStyle(12, 'prev'), 'transform:rotateY(12.0deg)');
  const light = flipLight(64);
  assert.equal(
    shadowStyle(64),
    'opacity:' + light.shadowOpacity + ';transform:scaleX(' + light.shadowScale + ')'
  );
});

test('flipPaint clamps invalid angles through flipLight', () => {
  const low = flipPaint(-20, 'next');
  const high = flipPaint(240, 'next');
  assert.equal(low.shade, 0);
  assert.equal(high.shade, 0);
  assert.equal(Number.isFinite(low.rotate), true);
  assert.equal(Number.isFinite(high.rotate), true);
});
