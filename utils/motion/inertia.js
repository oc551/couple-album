const { finite, clamp } = require('./transform.js');
const { createSpring } = require('./spring.js');

function createInertia(options) {
  const opts = options || {};
  const origin = finite(opts.origin);
  const velocity = finite(opts.velocity);
  const power = positive(opts.power, 0.75);
  const timeConstant = positive(opts.timeConstant, 280);
  const restDelta = positive(opts.restDelta, 0.35);
  const min = Number.isFinite(Number(opts.min)) ? Number(opts.min) : -Infinity;
  const max = Number.isFinite(Number(opts.max)) ? Number(opts.max) : Infinity;
  const snap = typeof opts.snap === 'function' ? opts.snap : value => value;
  const outside = origin < min || origin > max;
  const boundary = outside ? nearestBoundary(origin, min, max) : null;
  const ideal = origin + velocity * (timeConstant / 1000) * power;
  const target = outside ? boundary : clamp(finite(snap(ideal), ideal), min, max);
  const amplitude = target - origin;
  let elapsed = 0;
  let value = origin;
  let currentVelocity = velocity;
  let done = false;
  let spring = null;

  if (outside) {
    spring = createSpring({
      value: origin,
      target: boundary,
      velocity,
      stiffness: positive(opts.bounceStiffness, 320),
      damping: positive(opts.bounceDamping, 32),
      restDelta
    });
  }

  function next(dt) {
    if (done) return getState();
    if (spring) {
      const state = spring.next(dt);
      value = state.value;
      currentVelocity = state.velocity;
      done = state.done;
      return getState();
    }
    elapsed += clamp(dt, 0, 1000);
    const delta = -amplitude * Math.exp(-elapsed / timeConstant);
    value = target + delta;
    currentVelocity = amplitude * Math.exp(-elapsed / timeConstant) / (timeConstant / 1000);
    if (Math.abs(delta) <= restDelta) {
      value = target;
      currentVelocity = 0;
      done = true;
    }
    return getState();
  }

  function getState() {
    return { value, velocity: currentVelocity, target: spring ? spring.getState().target : target, done };
  }

  return { next, getState };
}

function positive(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function nearestBoundary(value, min, max) {
  if (min === -Infinity) return max;
  if (max === Infinity) return min;
  return Math.abs(value - min) < Math.abs(value - max) ? min : max;
}

module.exports = { createInertia };
