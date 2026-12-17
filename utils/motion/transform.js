function finite(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : (fallback === undefined ? 0 : fallback);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, finite(value)));
}

function round(value, precision) {
  const p = precision === undefined ? 100 : precision;
  return Math.round(finite(value) * p) / p;
}

function px(value) {
  return round(value) + 'px';
}

function deg(value) {
  return round(value) + 'deg';
}

function translate3d(x, y, z) {
  return 'translate3d(' + px(x) + ',' + px(y) + ',' + px(z) + ')';
}

module.exports = { finite, clamp, round, px, deg, translate3d };
