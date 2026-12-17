// dev: 两张 PNG 的像素差与变化包围盒（sharp 为根 devDependency）
const sharp = require('sharp');

async function load(file) {
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}

(async () => {
  const base = await load(process.argv[2]);
  const next = await load(process.argv[3]);
  if (base.width !== next.width || base.height !== next.height) {
    console.log(JSON.stringify({ sizeMismatch: [base.width, base.height, next.width, next.height] }));
    process.exit(2);
  }
  let changed = 0;
  let minX = base.width;
  let minY = base.height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < base.height; y += 1) {
    for (let x = 0; x < base.width; x += 1) {
      const i = (y * base.width + x) * base.channels;
      const d =
        Math.abs(base.data[i] - next.data[i]) +
        Math.abs(base.data[i + 1] - next.data[i + 1]) +
        Math.abs(base.data[i + 2] - next.data[i + 2]);
      if (d > 24) {
        changed += 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  console.log(
    JSON.stringify({
      width: base.width,
      height: base.height,
      changedPixels: changed,
      changedRatio: Math.round((changed / (base.width * base.height)) * 10000) / 100,
      box: maxX >= 0 ? { minX, minY, maxX, maxY, w: maxX - minX + 1, h: maxY - minY + 1 } : null
    })
  );
})();
