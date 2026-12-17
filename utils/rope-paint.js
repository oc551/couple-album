// 绳页绘制：夹子景深与轨道位移。
// legacy（clipStyles 内联字符串）与 worklet（shared 数值）共用同一组公式，禁止页面另写一份。
function sceneStyles(clips, offset, width, albumW, reduced) {
  const styles = {};
  if (reduced) return styles;
  const winW = width || 375;
  const album = albumW || 100;
  (clips || []).forEach((item) => {
    const delta = (item.left + offset - winW / 2) / album;
    const depth = Math.min(Math.abs(delta), 2);
    const rotate = Math.max(-10, Math.min(10, delta * 6));
    const z = -Math.min(Math.abs(delta) * 28, 56);
    const scale = 1 - Math.min(depth * 0.025, 0.08);
    styles[item.id] = 'transform:translate3d(0,0,' + z.toFixed(2) + 'px) rotateY(' + rotate.toFixed(2) + 'deg) scale(' + scale.toFixed(3) + ');';
  });
  return styles;
}

function trackTransform(offset) {
  return 'translateX(' + offset + 'px)';
}

module.exports = { sceneStyles, trackTransform };
