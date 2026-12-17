const test = require('node:test');
const assert = require('node:assert');
const { croppedBounds, flipFromRect, canReturnToRect } = require('../utils/lightbox-math');

test('croppedBounds reproduces cover cropping for a wide image', () => {
  const bounds = croppedBounds({ left: 20, top: 30, width: 100, height: 100 }, 200, 100);
  assert.deepStrictEqual(bounds, {
    x: -30,
    y: 30,
    w: 200,
    h: 100,
    innerRect: { x: -50, y: 0, w: 100, h: 100 }
  });
});

test('croppedBounds rejects missing dimensions instead of inventing a ratio', () => {
  assert.strictEqual(croppedBounds({ width: 100, height: 100 }, 0, 100), null);
  assert.strictEqual(croppedBounds(null, 100, 100), null);
});

test('flip transform uses source and viewport centers', () => {
  const style = flipFromRect({ left: 10, top: 20, width: 100, height: 50 }, { width: 400, height: 800 });
  assert.strictEqual(style, 'transform:translate3d(-140px,-355px,0) scale(0.25,0.0625);opacity:1;');
  assert.strictEqual(canReturnToRect({ left: 10, top: 20, width: 100, height: 50 }, { width: 400, height: 800 }), true);
  assert.strictEqual(canReturnToRect({ left: -200, top: 20, width: 100, height: 50 }, { width: 400, height: 800 }), false);
});
