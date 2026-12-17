const { finite, round } = require('./motion/transform.js');

function validRect(rect) {
  return !!rect && finite(rect.width) > 0 && finite(rect.height) > 0;
}

function croppedBounds(rect, imageWidth, imageHeight) {
  if (!validRect(rect) || finite(imageWidth) <= 0 || finite(imageHeight) <= 0) return null;
  const width = finite(rect.width);
  const height = finite(rect.height);
  const hRatio = width / imageWidth;
  const vRatio = height / imageHeight;
  const fillZoom = Math.max(hRatio, vRatio);
  const offsetX = (width - imageWidth * fillZoom) / 2;
  const offsetY = (height - imageHeight * fillZoom) / 2;
  return {
    x: finite(rect.left) + offsetX,
    y: finite(rect.top) + offsetY,
    w: imageWidth * fillZoom,
    h: imageHeight * fillZoom,
    innerRect: { x: offsetX, y: offsetY, w: width, h: height }
  };
}

function flipFromRect(rect, viewport) {
  const view = viewport || {};
  const vw = finite(view.width);
  const vh = finite(view.height);
  if (!validRect(rect) || vw <= 0 || vh <= 0) return 'transform:translate3d(0,0,0) scale(.96);opacity:0;';
  const x = finite(rect.left) + rect.width / 2 - vw / 2;
  const y = finite(rect.top) + rect.height / 2 - vh / 2;
  const sx = rect.width / vw;
  const sy = rect.height / vh;
  return 'transform:translate3d(' + round(x) + 'px,' + round(y) + 'px,0) scale(' + round(sx, 10000) + ',' + round(sy, 10000) + ');opacity:1;';
}

function canReturnToRect(rect, viewport) {
  const view = viewport || {};
  if (!validRect(rect)) return false;
  return finite(rect.left) < finite(view.width) && finite(rect.left) + rect.width > 0 &&
    finite(rect.top) < finite(view.height) && finite(rect.top) + rect.height > 0;
}

module.exports = { validRect, croppedBounds, flipFromRect, canReturnToRect };
