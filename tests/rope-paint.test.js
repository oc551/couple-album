const test = require('node:test');
const assert = require('node:assert/strict');
const { sceneStyles, trackTransform } = require('../utils/rope-paint.js');

test('sceneStyles centers clips at offset with depth rotation and scale', () => {
  const clips = [
    { id: 'a', left: 100 },
    { id: 'b', left: 400 },
    { id: 'c', left: 700 }
  ];
  const styles = sceneStyles(clips, 0, 800, 160, false);
  assert.deepEqual(Object.keys(styles), ['a', 'b', 'c']);
  // delta = (left - 400) / 160 => a=-1.875 c=1.875；z=-52.5，rotate 截断 ±10，scale=1-1.875*0.025=0.953
  assert.equal(styles.a, 'transform:translate3d(0,0,-52.50px) rotateY(-10.00deg) scale(0.953);');
  assert.equal(styles.b, 'transform:translate3d(0,0,0.00px) rotateY(0.00deg) scale(1.000);');
  assert.equal(styles.c, 'transform:translate3d(0,0,-52.50px) rotateY(10.00deg) scale(0.953);');
});

test('sceneStyles moves the depth center with offset', () => {
  const clips = [{ id: 'a', left: 400 }];
  const base = sceneStyles(clips, 0, 800, 160, false).a;
  const shifted = sceneStyles(clips, -400, 800, 160, false).a;
  assert.equal(base, 'transform:translate3d(0,0,0.00px) rotateY(0.00deg) scale(1.000);');
  assert.equal(shifted, 'transform:translate3d(0,0,-56.00px) rotateY(-10.00deg) scale(0.950);');
});

test('sceneStyles returns empty map for reduced motion or empty clips', () => {
  assert.deepEqual(sceneStyles([{ id: 'a', left: 10 }], 0, 800, 160, true), {});
  assert.deepEqual(sceneStyles([], 0, 800, 160, false), {});
  assert.deepEqual(sceneStyles(null, 0, 800, 160, false), {});
});

test('trackTransform keeps pixel unit stable', () => {
  assert.equal(trackTransform(0), 'translateX(0px)');
  assert.equal(trackTransform(-123.5), 'translateX(-123.5px)');
});
