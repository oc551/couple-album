const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const config = JSON.parse(fs.readFileSync(path.join(root, 'project.config.json'), 'utf8'));
const ignore = (config.packOptions && config.packOptions.ignore) || [];
const LIMIT = 2 * 1024 * 1024;

function normalized(rel) {
  return rel.split(path.sep).join('/');
}

function ignored(rel) {
  const p = normalized(rel);
  return ignore.some((rule) => {
    const value = String(rule.value || '').replace(/\\/g, '/');
    if (rule.type === 'folder') return p === value || p.startsWith(value.replace(/\/$/, '') + '/');
    if (rule.type === 'file') return p === value;
    if (rule.type === 'suffix') return p.endsWith(value);
    if (rule.type === 'prefix') return p.startsWith(value);
    if (rule.type === 'regexp') return new RegExp(value).test(p);
    return false;
  });
}

const files = [];
function walk(dir, rel) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const childRel = rel ? path.join(rel, entry.name) : entry.name;
    if (ignored(childRel)) continue;
    const childAbs = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(childAbs, childRel);
    else {
      const size = fs.statSync(childAbs).size;
      files.push({ path: normalized(childRel), size });
    }
  }
}

walk(root, '');
const total = files.reduce((sum, f) => sum + f.size, 0);
files.sort((a, b) => b.size - a.size);
console.log('PACK_FILES', files.length, 'PACK_BYTES', total, 'PACK_MB', (total / 1024 / 1024).toFixed(2));
for (const f of files.slice(0, 8)) console.log('  ' + Math.round(f.size / 1024) + 'KB', f.path);
if (total > LIMIT) {
  console.error('PACK_OVER_LIMIT', 'main package > 2MB');
  process.exit(1);
}
console.log('PACK_OK');