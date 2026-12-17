const test = require('node:test');
const assert = require('node:assert');
const { createSpring, createInertia, tiltFrame, identityFrame, resolveProfile, allows, createPageClock } = require('../utils/motion');
const { returnVelocity, PRESETS } = require('../utils/motion/spring.js');
const motion = require('../utils/motion');

function settle(spring) {
  let state;
  for (let i = 0; i < 2000; i++) {
    state = spring.next(16);
    if (state.done) return { state, frames: i + 1 };
  }
  throw new Error('spring did not settle: ' + JSON.stringify(spring.getState()));
}

test('motion exports an exact surface; springs advance via next(), not a state property', () => {
  // 守护 API 误用：spring 是闭包控制器，必须 .next(dt)/.getState()，不存在 stepSpring，也没有 .value 字段。
  assert.deepStrictEqual(Object.keys(motion).sort(), [
    'DEPTHS', 'PRESETS', 'allows', 'createInertia', 'createPageClock', 'createSpring',
    'identityFrame', 'resolveProfile', 'tiltFrame', 'transform'
  ]);
  assert.strictEqual(typeof motion.stepSpring, 'undefined');
  const spring = createSpring({ value: 0, target: 1, preset: 'soft' });
  assert.strictEqual(spring.value, undefined);
  assert.strictEqual(spring.done, undefined);
  const state = spring.next(16);
  assert.ok(Number.isFinite(state.value) && state.value > 0, 'next() must advance the value');
  assert.strictEqual(spring.getState().value, state.value);
});

test('spring settles under, critical and over damping', () => {
  for (const damping of [10, 2 * Math.sqrt(240), 50]) {
    const spring = createSpring({ value: 0, target: 100, stiffness: 240, damping });
    const { state, frames } = settle(spring);
    assert.strictEqual(state.value, 100);
    assert.strictEqual(state.velocity, 0);
    assert.ok(frames > 5, 'spring must travel instead of jumping to target');
  }
});

test('spring retarget preserves current value and carries velocity', () => {
  const spring = createSpring({ value: 0, target: 100, preset: 'snappy', velocity: 20 });
  spring.next(80);
  const before = spring.getState();
  const after = spring.retarget(30);
  assert.strictEqual(after.value, before.value);
  assert.strictEqual(after.velocity, before.velocity);
  assert.strictEqual(after.target, 30);
  const final = settle(spring).state;
  assert.strictEqual(final.value, 30);
});

test('spring critical damping stays finite across cumulative frames', () => {
  const spring = createSpring({ value: 10, target: 0, stiffness: 100, damping: 20, velocity: 0 });
  let previous = spring.getState().value;
  for (let i = 0; i < 30; i++) {
    const state = spring.next(16);
    assert.ok(Number.isFinite(state.value) && Number.isFinite(state.velocity));
    assert.ok(state.value <= previous + 1e-8);
    previous = state.value;
  }
});

test('rope return preset is critically damped', () => {
  const preset = PRESETS.ropeReturn;
  assert.ok(preset, 'rope return preset must exist');
  const ratio = preset.damping / (2 * Math.sqrt(preset.stiffness * preset.mass));
  assert.ok(Math.abs(ratio - 1) < 1e-9, 'rope return must use critical damping');
});

test('rope cancel preset is critically damped and settles shorter than ropeReturn without overshoot', () => {
  const preset = PRESETS.ropeCancel;
  assert.ok(preset, 'rope cancel preset must exist');
  const ratio = preset.damping / (2 * Math.sqrt(preset.stiffness * preset.mass));
  assert.ok(Math.abs(ratio - 1) < 1e-9, 'rope cancel must use critical damping');
  const slow = settle(createSpring({ value: 0, target: 174, preset: 'ropeReturn' }));
  const cancelSpring = createSpring({ value: 0, target: 174, preset: 'ropeCancel' });
  let frames = 0;
  let previous = 0;
  let state = cancelSpring.getState();
  while (frames < 3000) {
    state = cancelSpring.next(16);
    frames++;
    assert.ok(state.value >= previous - 1e-9, 'cancel return must not rebound backward');
    assert.ok(state.value <= 174 + 1e-8, 'cancel return must not cross the anchor');
    previous = state.value;
    if (state.done) break;
  }
  assert.strictEqual(state.done, true);
  assert.strictEqual(state.value, 174);
  assert.ok(frames < slow.frames * 0.5, 'cancel return must be shorter than ropeReturn, got ' + frames + ' vs ' + slow.frames);
  assert.ok(frames > 2, 'cancel return must remain a short spring, not a snap');
});

test('returnVelocity caps toward-target speed so a critical spring never crosses the anchor', () => {
  assert.strictEqual(typeof returnVelocity, 'function');
  const cases = [
    { current: 300, target: 100, velocity: -2400 },
    { current: 100, target: 300, velocity: 2400 },
    { current: 300, target: 100, velocity: -20 },
    { current: 100, target: 300, velocity: 20 }
  ];
  for (const item of cases) {
    const velocity = returnVelocity(item.current, item.target, item.velocity, 240, 1);
    const spring = createSpring({
      value: item.current,
      target: item.target,
      stiffness: 240,
      damping: 2 * Math.sqrt(240),
      velocity
    });
    for (let i = 0; i < 1000; i++) {
      const state = spring.next(16);
      if (item.target > item.current) assert.ok(state.value <= item.target + 1e-8, 'return spring crossed above anchor');
      else assert.ok(state.value >= item.target - 1e-8, 'return spring crossed below anchor');
      if (state.done) break;
    }
  }
});

test('returnVelocity preserves release movement away from the anchor', () => {
  assert.strictEqual(typeof returnVelocity, 'function');
  assert.strictEqual(returnVelocity(100, 300, -80, 240, 1), -80);
  assert.strictEqual(returnVelocity(300, 100, 80, 240, 1), 80);
  assert.strictEqual(returnVelocity(100, 100, 80, 240, 1), 80);
});

test('inertia snaps a real velocity-derived destination and settles', () => {
  const inertia = createInertia({ origin: 0, velocity: 1000, min: 0, max: 500, snap: value => Math.round(value / 100) * 100 });
  assert.strictEqual(inertia.next(0).value, 0);
  assert.strictEqual(inertia.getState().target, 200);
  let state;
  for (let i = 0; i < 200; i++) {
    state = inertia.next(16);
    if (state.done) break;
  }
  assert.strictEqual(state.value, 200);
  assert.strictEqual(state.velocity, 0);
});

test('inertia outside the boundary returns with a spring', () => {
  const inertia = createInertia({ origin: 40, velocity: 20, min: 0, max: 0 });
  let state;
  for (let i = 0; i < 1000; i++) {
    state = inertia.next(16);
    if (state.done) break;
  }
  assert.strictEqual(state.value, 0);
  assert.strictEqual(state.done, true);
});

test('tilt uses normalized clamped coordinates and layered highlights', () => {
  const rect = { left: 10, top: 20, width: 200, height: 100 };
  const center = tiltFrame({ rect, x: 110, y: 70 });
  assert.strictEqual(center.rotateX, 0);
  assert.strictEqual(center.rotateY, 0);
  assert.strictEqual(center.highlightOpacity, 0);
  const corner = tiltFrame({ rect, x: 999, y: -999, rotateXMax: 6, rotateYMax: 8 });
  assert.strictEqual(corner.rotateX, 6);
  assert.strictEqual(corner.rotateY, 8);
  assert.ok(corner.highlightOpacity <= 0.28);
  assert.ok(corner.layers.photo.includes('translate3d'));
  assert.deepStrictEqual(tiltFrame({ rect: { width: 0, height: 0 }, x: 0, y: 0 }), identityFrame());
});

test('motion profile honours reduced motion and performance fallback', () => {
  assert.strictEqual(resolveProfile({ reduceMotion: true, averageDt: 10 }), 'reduced');
  assert.strictEqual(resolveProfile({ averageDt: 28 }), 'balanced');
  assert.strictEqual(resolveProfile({ averageDt: 17 }), 'full');
  assert.strictEqual(allows('balanced', 'tilt'), false);
  assert.strictEqual(allows('balanced', 'book'), true);
  assert.strictEqual(allows('reduced', 'book'), false);
});

test('page clock prefers requestAnimationFrame and cancels it on stop', () => {
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCaf = globalThis.cancelAnimationFrame;
  const frames = [];
  let cancelled = 0;
  globalThis.requestAnimationFrame = (cb) => { frames.push(cb); return frames.length; };
  globalThis.cancelAnimationFrame = () => { cancelled += 1; };
  try {
    let ticks = 0;
    const clock = createPageClock({ frame: () => { ticks += 1; return true; } });
    clock.start();
    assert.equal(frames.length, 1, 'start schedules the first frame through rAF');
    frames[0]();
    assert.equal(ticks, 1);
    assert.equal(frames.length, 2, 'a keep-going frame schedules the next rAF');
    clock.cancel('test');
    assert.equal(cancelled, 1, 'cancel releases the pending rAF');
    assert.equal(clock.isRunning(), false);
  } finally {
    if (prevRaf === undefined) delete globalThis.requestAnimationFrame; else globalThis.requestAnimationFrame = prevRaf;
    if (prevCaf === undefined) delete globalThis.cancelAnimationFrame; else globalThis.cancelAnimationFrame = prevCaf;
  }
});

test('page clock stops cleanly and never restarts after cancel', async () => {
  let frames = 0;
  const clock = createPageClock({ frame: () => { frames++; return frames < 2; } });
  clock.start();
  clock.start();
  await new Promise(resolve => setTimeout(resolve, 65));
  assert.strictEqual(frames, 2);
  assert.strictEqual(clock.isRunning(), false);
  clock.cancel('test');
  const stopped = frames;
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.strictEqual(frames, stopped);
});

test('motion profile boundaries: reduceMotion wins and only finite averageDt > 24 degrades', () => {
  assert.strictEqual(resolveProfile(), 'full');
  assert.strictEqual(resolveProfile(null), 'full');
  assert.strictEqual(resolveProfile('slow'), 'full', 'non-object options must not throw or coerce');
  assert.strictEqual(resolveProfile({}), 'full');
  assert.strictEqual(resolveProfile({ current: 'mystery', averageDt: 16 }), 'full', 'unknown current falls back to full');
  assert.strictEqual(resolveProfile({ current: 'balanced', averageDt: 16 }), 'balanced', 'already balanced stays balanced');
  assert.strictEqual(resolveProfile({ reduceMotion: true, current: 'balanced', averageDt: 60 }), 'reduced', 'reduceMotion overrides every performance hint');
  assert.strictEqual(resolveProfile({ reduceMotion: false, averageDt: 24 }), 'full', 'threshold is strictly greater than 24ms');
  assert.strictEqual(resolveProfile({ averageDt: 24.5 }), 'balanced');
  for (const bad of [NaN, Infinity, -Infinity, -30, '30', null, undefined, {}, []]) {
    assert.strictEqual(resolveProfile({ averageDt: bad }), 'full', 'invalid averageDt must not degrade: ' + String(bad));
  }
  assert.strictEqual(resolveProfile({ averageDt: { valueOf: () => 40 } }), 'full', 'objects must not coerce into a frame time');
});

test('motion profile allows matrix fails closed for reduced and unknown profiles', () => {
  const features = ['book', 'shadow', 'spring', 'tilt', 'parallax', 'loop'];
  for (const feature of features) {
    assert.strictEqual(allows('full', feature), true, 'full allows ' + feature);
  }
  for (const feature of ['book', 'shadow', 'spring']) {
    assert.strictEqual(allows('balanced', feature), true, 'balanced allows ' + feature);
  }
  for (const feature of ['tilt', 'parallax', 'loop', 'unknown']) {
    assert.strictEqual(allows('balanced', feature), false, 'balanced denies ' + feature);
  }
  for (const feature of features) {
    assert.strictEqual(allows('reduced', feature), false, 'reduced denies ' + feature);
    assert.strictEqual(allows('weird', feature), false, 'unknown profile must fail closed: ' + feature);
  }
  assert.strictEqual(allows(undefined, 'book'), false);
  assert.strictEqual(allows(null, 'book'), false);
  assert.strictEqual(allows({}, 'book'), false);
  assert.strictEqual(allows('BALANCED', 'book'), false, 'profile match is case sensitive');
});
