const BLOCK_MAX = 26;
const WINDOW_MS = 120;
const FULL_TURN = 180;
const CROSS_ANGLE = 90;
const FLICK_V = 0.22;
const PROJECT_MS = 150;
const SPRING_K = 0.0001;
const SPRING_C = 0.02;
const CANCEL_SCALE = 6;

function dragAngle(dx, half, blocked) {
  const raw = Math.abs(dx) / Math.max(1, half) * 180;
  if (!blocked) return Math.min(180, raw);
  return BLOCK_MAX * (1 - Math.exp(-raw / 40));
}

// 左叶只负责把上一页翻回来：向右拖跟手翻上一页；向左拖只做橡皮筋，松手快速左滑才交给下一页弹簧
function leftLeafIntent(dx) {
  return dx > 0 ? 'prev' : 'edge';
}

function sampleVelocity(samples) {
  if (!samples || samples.length < 2) return 0;
  const last = samples[samples.length - 1];
  let first = samples[0];
  for (let i = 0; i < samples.length; i++) {
    if (last.t - samples[i].t <= WINDOW_MS) { first = samples[i]; break; }
    first = samples[i];
  }
  const dt = last.t - first.t;
  return dt > 0 ? (last.a - first.a) / dt : 0;
}

function isFlick(angle, velocity) {
  return velocity >= FLICK_V && angle + velocity * PROJECT_MS >= CROSS_ANGLE;
}

function releaseFlip({ angle, velocity, blocked }) {
  if (blocked) return 'cancel';
  if (angle >= 135) return velocity <= -0.45 ? 'cancel' : 'commit';
  if (velocity <= -0.35) return 'cancel';
  if (angle >= 70) return 'commit';
  if (isFlick(angle, velocity)) return 'commit';
  return 'cancel';
}

// 左叶“只翻上一页”：向左拖的下一页只允许快速左滑触发，慢速拖多远都不 commit。
function releaseEdge({ angle, velocity, blocked }) {
  if (blocked) return 'cancel';
  if (velocity <= -0.35) return 'cancel';
  return isFlick(angle, velocity) ? 'commit' : 'cancel';
}

function stepSpring(state, dt, scale) {
  const step = Math.min(32, Math.max(1, dt || 16));
  const k = SPRING_K * (scale || 1);
  const c = SPRING_C * Math.sqrt(scale || 1);
  const a = -k * (state.angle - state.target) - c * state.velocity;
  let velocity = state.velocity + a * step;
  let angle = state.angle + velocity * step;
  if (angle <= 0) { angle = 0; if (velocity < 0) velocity = 0; }
  if (angle >= FULL_TURN) { angle = FULL_TURN; if (velocity > 0) velocity = 0; }
  const done = Math.abs(angle - state.target) < 0.5 && Math.abs(velocity) < 0.02;
  return { angle: done ? state.target : angle, velocity: done ? 0 : velocity, target: state.target, done };
}

function stepCancelSpring(state, dt, scale) {
  return stepSpring(state, dt, (scale || 1) * CANCEL_SCALE);
}

function flipLight(angle) {
  const bounded = Math.min(FULL_TURN, Math.max(0, Number(angle) || 0));
  const fold = Math.sin(bounded / FULL_TURN * Math.PI);
  return {
    shade: +(fold * 0.34).toFixed(3),
    gloss: +(fold * 0.5).toFixed(3),
    shadowOpacity: +(0.7 + fold * 0.3).toFixed(3),
    shadowScale: +(1 + fold * 0.06).toFixed(3)
  };
}

module.exports = { FULL_TURN, CROSS_ANGLE, dragAngle, leftLeafIntent, sampleVelocity, releaseFlip, releaseEdge, stepSpring, stepCancelSpring, flipLight };
