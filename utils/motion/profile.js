// 仅作为帧耗时降级判定纯函数；当前未接入渲染路径，启用前须有真机帧耗时证据。
const BALANCED_FEATURES = ['book', 'shadow', 'spring'];

function resolveProfile(options) {
  const opts = options && typeof options === 'object' ? options : {};
  if (opts.reduceMotion) return 'reduced';
  const dt = opts.averageDt;
  const slow = typeof dt === 'number' && isFinite(dt) && dt > 24;
  if (opts.current === 'balanced' || slow) return 'balanced';
  return 'full';
}

function allows(profile, feature) {
  if (profile === 'full') return true;
  if (profile === 'balanced') return BALANCED_FEATURES.indexOf(feature) >= 0;
  return false;
}

module.exports = { resolveProfile, allows };
