function swipeDir(dx, dy, threshold) {
  const t = threshold || 50;
  if (Math.abs(dx) < t) return null;
  if (Math.abs(dx) <= Math.abs(dy)) return null;
  return dx < 0 ? 'left' : 'right';
}
module.exports = { swipeDir };