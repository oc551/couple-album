const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const themeArg = process.argv.slice(2).find((a) => a.startsWith('--theme='));
const theme = themeArg ? themeArg.slice('--theme='.length) : 'starry';
const root = path.join(__dirname, '..', 'theme', theme, 'backgrounds');
const manifest = require(path.join(root, 'manifest.js'));
const outDir = path.join(root, 'opt');
const MAX = 1920;
const BLUR_W = 160;
const BLUR_SIGMA = 10;
const PREVIEW_W = 240;
const BUDGET = 1536 * 1024;

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  let total = 0;
  const dims = {};
  for (const b of manifest) {
    const base = path.basename(b.file);
    const src = path.join(root, base);
    const dst = path.join(outDir, base);
    let img = sharp(src).resize({ width: MAX, withoutEnlargement: true });
    if (/\.png$/i.test(base)) img = img.png({ compressionLevel: 9, palette: true, quality: 85, effort: 10 });
    else img = img.jpeg({ quality: 80, mozjpeg: true, progressive: true });
    await img.toFile(dst);
    const meta = await sharp(dst).metadata();
    const fit = b.fit === 'cover' || b.fit === 'contain' ? b.fit : 'auto';
    const focus = typeof b.focus === 'string' && /^\d{1,3}% \d{1,3}%$/.test(b.focus) ? b.focus : '50% 50%';
    dims[base] = { w: meta.width, h: meta.height, fit: fit, focus: focus };
    const blurDst = path.join(outDir, base.replace(/\.(png|jpe?g)$/i, '-blur.jpg'));
    const blurSize = await sharp(src)
      .resize({ width: BLUR_W, withoutEnlargement: true })
      .blur(BLUR_SIGMA)
      .jpeg({ quality: 70, mozjpeg: true })
      .toFile(blurDst)
      .then((r) => r.size);
    const isPng = /\.png$/i.test(base);
    const previewName = b.preview
      ? path.basename(b.preview)
      : base.replace(/\.(png|jpe?g)$/i, '-preview.' + (isPng ? 'png' : 'jpg'));
    let preview = sharp(src).resize({ width: PREVIEW_W, withoutEnlargement: true });
    preview = isPng
      ? preview.png({ compressionLevel: 9, palette: true, quality: 85, effort: 10 })
      : preview.jpeg({ quality: 76, mozjpeg: true, progressive: true });
    const previewSize = await preview.toFile(path.join(outDir, previewName)).then((r) => r.size);
    const size = fs.statSync(dst).size;
    total += size + blurSize + previewSize;
    console.log(
      base,
      Math.round(size / 1024) + 'KB',
      '+ blur', Math.ceil(blurSize / 1024) + 'KB',
      '+ preview', Math.ceil(previewSize / 1024) + 'KB'
    );
  }
  const dimsLines = Object.keys(dims).sort().map((k) => {
    const d = dims[k];
    return "  '" + k + "': { w: " + d.w + ', h: ' + d.h + ", fit: '" + d.fit + "', focus: '" + d.focus + "' }";
  });
  fs.writeFileSync(path.join(outDir, 'dims.js'), 'module.exports = {\n' + dimsLines.join(',\n') + '\n};\n', 'utf8');
  console.log('optimized backgrounds', Math.round(total / 1024) + 'KB', '->', outDir);
  if (total > BUDGET) process.exitCode = 1;
})().catch((e) => {
  console.error('optimize backgrounds failed:', e.message || e);
  process.exit(1);
});