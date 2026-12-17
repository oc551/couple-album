// 书页翻页绘制：角度 -> 样式数值。
// legacy（WXML 内联字符串）与 worklet（shared 数值 + applyAnimatedStyle）共用同一组公式，禁止页面另写一份。
const { flipLight } = require('./flip.js');

function signedAngle(angle, dir) {
  return dir === 'next' ? -angle : angle;
}

function flipPaint(angle, dir) {
  const light = flipLight(angle);
  return {
    rotate: Number(signedAngle(angle, dir).toFixed(1)),
    shade: light.shade,
    gloss: light.gloss,
    shadowOpacity: light.shadowOpacity,
    shadowScale: light.shadowScale
  };
}

function leafStyle(angle, dir) {
  return 'transform:rotateY(' + flipPaint(angle, dir).rotate.toFixed(1) + 'deg)';
}

function shadowStyle(angle) {
  const paint = flipPaint(angle, 'next');
  return 'opacity:' + paint.shadowOpacity + ';transform:scaleX(' + paint.shadowScale + ')';
}

module.exports = { flipPaint, leafStyle, shadowStyle, signedAngle };
