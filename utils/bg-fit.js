function chooseBgFit(imgW, imgH, winW, winH) {
  const w = Number(imgW);
  const h = Number(imgH);
  const vw = Number(winW);
  const vh = Number(winH);
  if (!(w > 0 && h > 0 && vw > 0 && vh > 0)) return 'cover';
  const ri = w / h;
  const rv = vw / vh;
  const mismatch = Math.max(ri / rv, rv / ri);
  return mismatch <= 1.5 ? 'cover' : 'contain';
}

module.exports = { chooseBgFit };
