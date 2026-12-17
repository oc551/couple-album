const test = require('node:test');
const assert = require('node:assert');
const { FULL_TURN, CROSS_ANGLE, dragAngle, leftLeafIntent, sampleVelocity, releaseFlip, releaseEdge, stepSpring, stepCancelSpring, flipLight } = require('../utils/flip.js');

test('left leaf owns the previous page, leftward drag is only a rubber band', () => {
  assert.strictEqual(leftLeafIntent(60), 'prev');
  assert.strictEqual(leftLeafIntent(1), 'prev');
  assert.strictEqual(leftLeafIntent(0), 'edge');
  assert.strictEqual(leftLeafIntent(-1), 'edge');
  assert.strictEqual(leftLeafIntent(-60), 'edge');
});

test('dragAngle maps half-width drag to 180 and clamps', () => {
  assert.strictEqual(dragAngle(0, 180, false), 0);
  assert.strictEqual(dragAngle(90, 180, false), 90);
  assert.strictEqual(dragAngle(180, 180, false), 180);
  assert.strictEqual(dragAngle(300, 180, false), 180);
});

test('dragAngle gives rubber-band resistance when no page exists', () => {
  const small = dragAngle(20, 180, true);
  const large = dragAngle(400, 180, true);
  assert.ok(small > 0 && small < 20, 'blocked drag must still follow a little');
  assert.ok(large < 30, 'blocked drag must never approach a full turn');
  assert.ok(large > small, 'blocked drag must stay monotonic');
  assert.ok(dragAngle(180, 180, true) < 180, 'blocked drag must stay below free drag');
});

test('sampleVelocity uses only the recent 120ms window', () => {
  assert.strictEqual(sampleVelocity([]), 0);
  assert.strictEqual(sampleVelocity([{ t: 0, a: 0 }]), 0);
  assert.ok(Math.abs(sampleVelocity([{ t: 0, a: 0 }, { t: 100, a: 80 }]) - 0.8) < 1e-9);
  const v = sampleVelocity([{ t: 0, a: 0 }, { t: 200, a: 100 }, { t: 240, a: 136 }]);
  assert.ok(Math.abs(v - 0.9) < 1e-9, 'stale samples must not slow the flick velocity');
});

test('releaseFlip needs angle or forward flick, and honours backward flicks', () => {
  assert.strictEqual(releaseFlip({ angle: 30, velocity: 0, blocked: false }), 'cancel');
  assert.strictEqual(releaseFlip({ angle: 50, velocity: 0, blocked: false }), 'cancel');
  assert.strictEqual(releaseFlip({ angle: 80, velocity: 0, blocked: false }), 'commit');
  assert.strictEqual(releaseFlip({ angle: 30, velocity: 0.5, blocked: false }), 'commit');
  assert.strictEqual(releaseFlip({ angle: 50, velocity: 0.3, blocked: false }), 'commit');
  assert.strictEqual(releaseFlip({ angle: 80, velocity: -0.4, blocked: false }), 'cancel');
  assert.strictEqual(releaseFlip({ angle: 140, velocity: -0.2, blocked: false }), 'commit');
  assert.strictEqual(releaseFlip({ angle: 20, velocity: 0.5, blocked: true }), 'cancel');
});

test('releaseEdge only commits on a fast left flick, never on a slow long drag', () => {
  assert.strictEqual(FULL_TURN, 180);
  assert.strictEqual(CROSS_ANGLE, 90);
  assert.strictEqual(releaseEdge({ angle: 30, velocity: 0.1, blocked: false }), 'cancel', 'slow short drag');
  assert.strictEqual(releaseEdge({ angle: 100, velocity: 0.1, blocked: false }), 'cancel', 'slow long drag must not turn the page');
  assert.strictEqual(releaseEdge({ angle: 48, velocity: 0.5, blocked: false }), 'commit', 'fast left flick');
  assert.strictEqual(releaseEdge({ angle: 100, velocity: -0.4, blocked: false }), 'cancel', 'reverse flick cancels');
  assert.strictEqual(releaseEdge({ angle: 100, velocity: 0.5, blocked: true }), 'cancel', 'blocked never commits');
});

test('stepSpring settles on target without leaving 0..180', () => {
  let s = { angle: 0, velocity: 0, target: 180 };
  let max = 0;
  for (let i = 0; i < 120; i++) {
    s = stepSpring(s, 16);
    max = Math.max(max, s.angle);
    assert.ok(s.angle >= 0 && s.angle <= 180, 'angle must stay in range');
    assert.ok(Number.isFinite(s.angle) && Number.isFinite(s.velocity), 'spring must stay finite');
  }
  assert.strictEqual(s.done, true);
  assert.strictEqual(s.angle, 180);
  assert.strictEqual(s.velocity, 0);
  assert.ok(max > 170, 'spring must actually travel');
});

test('stepSpring carries release velocity and closes back to zero', () => {
  let s = { angle: 90, velocity: -0.4, target: 0 };
  for (let i = 0; i < 120; i++) s = stepSpring(s, 16);
  assert.strictEqual(s.done, true);
  assert.strictEqual(s.angle, 0);
  assert.strictEqual(stepSpring({ angle: 12, velocity: 0, target: 180 }, 0).angle > 0, true);
});

test('stepSpring scale makes the cover settle heavier than a page', () => {
  function steps(scale) {
    let s = { angle: 0, velocity: 0, target: 180 };
    let n = 0;
    while (n < 200 && !s.done) {
      s = stepSpring(s, 16, scale);
      n++;
    }
    return n;
  }
  const page = steps(1);
  const cover = steps(0.8);
  assert.ok(cover > page, 'cover spring must take more frames than a page');
  assert.ok(cover < page * 1.5, 'cover spring must not become sluggish');
});

test('stepCancelSpring is a short bounce that still travels instead of snapping', () => {
  function run(step) {
    let s = { angle: 90, velocity: -0.3, target: 0 };
    let frames = 0;
    let previous = s.angle;
    let moved = 0;
    let firstStep = null;
    while (frames < 300 && !s.done) {
      s = step(s, 16);
      if (firstStep === null) firstStep = s.angle;
      assert.ok(s.angle >= 0 && s.angle <= 180, 'cancel angle must stay in range');
      assert.ok(s.angle <= previous + 1e-9, 'cancel bounce must return toward zero monotonically');
      if (s.angle < previous) moved++;
      previous = s.angle;
      frames++;
    }
    return { state: s, frames, moved, firstStep };
  }
  const normal = run((s, dt) => stepSpring(s, dt));
  const quick = run((s, dt) => stepCancelSpring(s, dt));
  assert.strictEqual(quick.state.done, true);
  assert.strictEqual(quick.state.angle, 0);
  assert.strictEqual(quick.state.velocity, 0);
  assert.ok(quick.frames < normal.frames * 0.6, 'cancel spring must settle markedly faster, got ' + quick.frames + ' vs ' + normal.frames);
  assert.ok(quick.frames > 4, 'cancel must remain a visible spring bounce, not an instant snap');
  assert.ok(quick.firstStep < 90 && quick.firstStep > 0, 'first cancel frame must move but not jump to zero');
  assert.ok(quick.moved > 2);
});
