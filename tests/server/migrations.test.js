const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '../../server/migrations');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();

function statements(sql) {
  return sql.split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
}

test('every migration parses into expected statements and is ordered 001..', () => {
  assert.ok(files.length >= 3);
  files.forEach((f, i) => assert.ok(f.indexOf(String(i + 1).padStart(3, '0') + '_') === 0, 'migration order prefix: ' + f));
  files.forEach((f) => {
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.ok(sql.trim().endsWith(';'), f + ' must end with a statement terminator');
    assert.ok(statements(sql).length > 0, f + ' must contain at least one statement');
  });
});

test('non-idempotent DDL (ALTER) is limited to one statement per file', () => {
  // MySQL DDL 隐式提交，事务回滚挡不住；一个文件多条 ALTER 失败后重跑必撞 duplicate column
  files.forEach((f) => {
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    const list = statements(sql);
    if (/^\s*ALTER/im.test(sql)) {
      assert.equal(list.length, 1, f + ' must contain exactly one ALTER statement');
    }
  });
});

test('CREATE TABLE statements are idempotent so a half-applied file can be re-run', () => {
  files.forEach((f) => {
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    statements(sql)
      .filter((s) => /^CREATE\s+TABLE/i.test(s))
      .forEach((s) => assert.match(s, /IF NOT EXISTS/i, f + ' has a non-idempotent CREATE TABLE'));
  });
});

test('005 extends photos.orig_status enum with skipped without touching applied 001', () => {
  const name = '005_photo_orig_skipped.sql';
  assert.ok(files.includes(name), 'missing ' + name);
  const sql = fs.readFileSync(path.join(dir, name), 'utf8');
  assert.match(sql, /ALTER\s+TABLE\s+photos\s+MODIFY\s+COLUMN\s+orig_status/i);
  ['pending', 'uploading', 'done', 'failed', 'skipped'].forEach((v) => {
    assert.ok(sql.includes("'" + v + "'"), 'enum must keep ' + v);
  });
  const init = fs.readFileSync(path.join(dir, '001_init.sql'), 'utf8');
  assert.ok(!init.includes("'skipped'"), 'applied 001 must stay historical');
});
