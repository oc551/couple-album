const { finite, clamp } = require('./transform.js');

const PRESETS = {
  silky: { stiffness: 240, damping: 34, mass: 1 },
  snappy: { stiffness: 380, damping: 30, mass: 1 },
  soft: { stiffness: 170, damping: 24, mass: 1 },
  rope: { stiffness: 190, damping: 20, mass: 1 },
  ropeReturn: { stiffness: 240, damping: 2 * Math.sqrt(240), mass: 1 },
  ropeCancel: { stiffness: 2400, damping: 2 * Math.sqrt(2400), mass: 1 }
};

function positive(value, fallback, allowZero) {
  const n = Number(value);
  if (Number.isFinite(n) && (allowZero ? n >= 0 : n > 0)) return n;
  return fallback;
}

function createSpring(options) {
  const opts = options || {};
  const preset = PRESETS[opts.preset] || PRESETS.silky;
  const stiffness = positive(opts.stiffness, preset.stiffness, false);
  const damping = positive(opts.damping, preset.damping, true);
  const mass = positive(opts.mass, preset.mass, false);
  const omega = Math.sqrt(stiffness / mass);
  const ratio = damping / (2 * Math.sqrt(stiffness * mass));
  let origin = finite(opts.value === undefined ? opts.origin : opts.value);
  let target = finite(opts.target, origin);
  let value = origin;
  let velocity = finite(opts.velocity);
  let elapsed = 0;
  let done = false;
  let restSpeed = positive(opts.restSpeed, 0.15, true);
  let restDelta = positive(opts.restDelta, 0.05, true);

  function thresholds() {
    const granular = Math.abs(target - origin) < 5;
    restSpeed = positive(opts.restSpeed, granular ? 0.04 : 0.15, true);
    restDelta = positive(opts.restDelta, granular ? 0.005 : 0.05, true);
  }

  function coefficients() {
    const delta = origin - target;
    if (ratio < 1) {
      const angular = omega * Math.sqrt(1 - ratio * ratio);
      const decay = ratio * omega;
      const a = (velocity + decay * delta) / angular;
      const sinC = -(decay * velocity + omega * omega * delta) / angular;
      return { kind: 0, delta, angular, decay, a, sinC, initialVelocity: velocity };
    }
    if (Math.abs(ratio - 1) < 1e-7) return { kind: 1, delta, c: velocity + omega * delta, initialVelocity: velocity };
    const decay = ratio * omega;
    const angular = omega * Math.sqrt(ratio * ratio - 1);
    const slow = decay - angular;
    const fast = decay + angular;
    const s = (velocity + fast * delta) / (2 * angular);
    return { kind: 2, delta, slow, fast, s, f: delta - s };
  }

  let c = coefficients();
  thresholds();

  function sample(t) {
    if (c.kind === 0) {
      const env = Math.exp(-c.decay * t);
      const sin = Math.sin(c.angular * t);
      const cos = Math.cos(c.angular * t);
      value = target + env * (c.a * sin + c.delta * cos);
      velocity = env * (c.initialVelocity * cos + c.sinC * sin);
      return;
    }
    if (c.kind === 1) {
      const env = Math.exp(-omega * t);
      value = target + env * (c.delta + c.c * t);
      velocity = env * (c.initialVelocity - omega * c.c * t);
      return;
    }
    const slow = Math.exp(-c.slow * t);
    const fast = Math.exp(-c.fast * t);
    value = target + c.s * slow + c.f * fast;
    velocity = -c.slow * c.s * slow - c.fast * c.f * fast;
  }

  function next(dt) {
    if (done) return getState();
    elapsed += clamp(dt, 0, 1000) / 1000;
    sample(elapsed);
    if (!Number.isFinite(value) || !Number.isFinite(velocity)) throw new Error('Spring produced a non-finite state');
    if (Math.abs(velocity) <= restSpeed && Math.abs(target - value) <= restDelta) {
      value = target;
      velocity = 0;
      done = true;
    }
    return getState();
  }

  function retarget(nextTarget, nextVelocity) {
    origin = value;
    target = finite(nextTarget, target);
    if (nextVelocity !== undefined) velocity = finite(nextVelocity);
    elapsed = 0;
    done = false;
    c = coefficients();
    thresholds();
    return getState();
  }

  function reset(nextValue) {
    origin = finite(nextValue, target);
    target = origin;
    value = origin;
    velocity = 0;
    elapsed = 0;
    done = true;
    c = coefficients();
    return getState();
  }

  function getState() {
    return { value, velocity, target, done };
  }

  return { next, retarget, reset, getState };
}

function returnVelocity(current, target, velocity, stiffness, mass) {
  const value = finite(current);
  const destination = finite(target);
  const speed = finite(velocity);
  const delta = destination - value;
  if (!delta || speed * delta <= 0) return speed;
  const omega = Math.sqrt(positive(stiffness, 240, false) / positive(mass, 1, false));
  const maxTowardTarget = omega * Math.abs(delta);
  return Math.sign(delta) * Math.min(Math.abs(speed), maxTowardTarget);
}

module.exports = { createSpring, returnVelocity, PRESETS };
