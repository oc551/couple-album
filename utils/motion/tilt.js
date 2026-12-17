const { finite, clamp, round, translate3d } = require('./transform.js');

const DEPTHS = { photo: 0.35, paper: 0.18, label: 0.55, bow: 0.75, clip: 0.9 };

function tiltFrame(input) {
  const opts = input || {};
  const rect = opts.rect || {};
  const width = finite(rect.width);
  const height = finite(rect.height);
  const rotateXMax = positive(opts.rotateXMax, 5);
  const rotateYMax = positive(opts.rotateYMax, 7);
  if (width <= 0 || height <= 0 || !Number.isFinite(Number(opts.x)) || !Number.isFinite(Number(opts.y))) {
    return identityFrame();
  }
  const nx = clamp((finite(opts.x) - finite(rect.left) - width / 2) / (width / 2), -1, 1);
  const ny = clamp((finite(opts.y) - finite(rect.top) - height / 2) / (height / 2), -1, 1);
  const rotateY = nx === 0 ? 0 : nx * rotateYMax;
  const rotateX = ny === 0 ? 0 : -ny * rotateXMax;
  const intensity = Math.max(Math.abs(nx), Math.abs(ny));
  const activeOffset = finite(opts.activeOffset, 14);
  const shadowOffset = positive(opts.shadowOffset, 24);
  const layers = {};
  Object.keys(DEPTHS).forEach(key => {
    const depth = DEPTHS[key];
    layers[key] = 'transform:' + translate3d(-nx * depth * 8, -ny * depth * 6, 0) + ';';
  });
  const motion = translate3d(0, -2 * intensity, activeOffset * intensity) +
    ' rotateX(' + round(rotateX) + 'deg) rotateY(' + round(rotateY) + 'deg) scale(' + round(1 + intensity * 0.018, 1000) + ')';
  const shadowTransform = translate3d(0, 8 * intensity, -shadowOffset) + ' scale(' + round(1 + intensity * 0.08, 1000) + ')';
  const highlightTransform = translate3d(-nx * 25, -ny * 25, 0);
  return {
    rotateStyle: 'transform:' + motion + ';',
    scaleStyle: 'transform:' + translate3d(0, 0, activeOffset * intensity) + ';',
    shadowStyle: 'transform:' + shadowTransform + ';opacity:' + round(0.16 + intensity * 0.12, 1000) + ';',
    highlightStyle: 'transform:' + highlightTransform + ';opacity:' + round(intensity * 0.28, 1000) + ';',
    highlightOpacity: round(intensity * 0.28, 1000),
    motion: motion,
    shadow: { transform: shadowTransform, opacity: round(0.16 + intensity * 0.12, 1000) },
    highlight: { transform: highlightTransform, opacity: round(intensity * 0.28, 1000) },
    layers,
    rotateX,
    rotateY,
    intensity
  };
}

function identityFrame() {
  return {
    rotateStyle: 'transform:translate3d(0,0,0) rotateX(0deg) rotateY(0deg) scale(1);',
    scaleStyle: 'transform:translate3d(0,0,0);',
    shadowStyle: 'transform:translate3d(0,0,0) scale(1);opacity:.16;',
    highlightStyle: 'transform:translate3d(0,0,0);opacity:0;',
    motion: 'translate3d(0,0,0) rotateX(0deg) rotateY(0deg) scale(1)',
    shadow: { transform: 'translate3d(0,0,0) scale(1)', opacity: 0.16 },
    highlight: { transform: 'translate3d(0,0,0)', opacity: 0 },
    highlightOpacity: 0,
    layers: {},
    rotateX: 0,
    rotateY: 0,
    intensity: 0
  };
}

function positive(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

module.exports = { tiltFrame, identityFrame, DEPTHS };
