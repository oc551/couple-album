const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const argv = process.argv.slice(2);
const argVal = (name, def) => {
  const hit = argv.find((a) => a.startsWith('--' + name + '='));
  return hit ? hit.slice(name.length + 3) : def;
};
const theme = argVal('theme', 'starry');
const bgRoot = path.join(__dirname, '..', 'theme', theme, 'backgrounds');
const manifest = require(path.join(bgRoot, 'manifest.js'));

(async () => {
  const map = {};
  for (const b of manifest) {
    const buf = await sharp(path.join(bgRoot, b.file))
      .resize({ width: 1200, withoutEnlargement: true })
      .jpeg({ quality: 76 })
      .toBuffer();
    map[b.id] = 'data:image/jpeg;base64,' + buf.toString('base64');
  }
  const tpl = fs.readFileSync(path.join(__dirname, 'demo-template.html'), 'utf8');
  const layoutSrc = fs.readFileSync(path.join(__dirname, '..', 'utils', 'layout.js'), 'utf8');
  const flipSrc = fs.readFileSync(path.join(__dirname, '..', 'utils', 'flip.js'), 'utf8');
  const inline = (src) => '(function(){var module={exports:{}};var exports=module.exports;\n' + src + '\nreturn module.exports;})()';
  const bgs = JSON.stringify(manifest.map((b) => ({ id: b.id, n: b.name })));
  const out = tpl
    .replace('__BGS__', () => bgs)
    .replace('__IMAGES__', () => JSON.stringify(map))
    .replace('__LAYOUT__', () => inline(layoutSrc))
    .replace('__FLIP__', () => inline(flipSrc));
  const dest = path.resolve(argVal('out', path.join(__dirname, '..', 'docs', 'demo-for-her.html')));
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, out);
  console.log('demo written', dest, (fs.statSync(dest).size / 1024 / 1024).toFixed(2), 'MB');
})();