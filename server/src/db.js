const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

function createPool(config) {
  return mysql.createPool(Object.assign({ waitForConnections: true, connectionLimit: 8, charset: 'utf8mb4' }, config.db));
}

const DDL_ALREADY_ERRNOS = { ER_DUP_FIELDNAME: 1060, ER_DUP_KEYNAME: 1061, ER_TABLE_EXISTS_ERROR: 1050 };

function ddlErrno(e) {
  if (!e) return 0;
  const n = Number(e.errno);
  if (n === 1060 || n === 1061 || n === 1050) return n;
  return DDL_ALREADY_ERRNOS[e.code] || 0;
}

function alterTargets(statement) {
  const tableMatch = /ALTER\s+TABLE\s+`?([A-Za-z0-9_]+)`?/i.exec(statement);
  const columns = [];
  const indexes = [];
  if (!tableMatch) return { table: null, columns, indexes };
  let m;
  const colRe = /ADD\s+COLUMN\s+`?([A-Za-z0-9_]+)`?/gi;
  while ((m = colRe.exec(statement))) columns.push(m[1]);
  const idxRe = /ADD\s+(?:UNIQUE\s+)?(?:INDEX|KEY)\s+`?([A-Za-z0-9_]+)`?/gi;
  while ((m = idxRe.exec(statement))) indexes.push(m[1]);
  return { table: tableMatch[1], columns, indexes };
}

function rowNames(rows, key) {
  const have = new Set();
  for (const r of rows || []) {
    if (r && r[key] !== undefined) have.add(String(r[key]));
    else if (r && Object.values(r).length) have.add(String(Object.values(r)[0]));
  }
  return have;
}

async function ddlAlreadyApplied(conn, statement, errno) {
  if (errno === 1050) {
    const m = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?([A-Za-z0-9_]+)`?/i.exec(statement);
    if (!m) return false;
    const [rows] = await conn.query('SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?', [m[1]]);
    return (rows || []).length > 0;
  }
  const targets = alterTargets(statement);
  if (!targets.table) return false;
  if (errno === 1060) {
    if (!targets.columns.length) return false;
    const [rows] = await conn.query('SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?', [targets.table]);
    const have = rowNames(rows, 'COLUMN_NAME');
    return targets.columns.every((c) => have.has(c));
  }
  if (errno === 1061) {
    if (!targets.indexes.length) return false;
    const [rows] = await conn.query('SELECT INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?', [targets.table]);
    const have = rowNames(rows, 'INDEX_NAME');
    return targets.indexes.every((i) => have.has(i));
  }
  return false;
}

async function migrate(pool, dir) {
  const lockConn = await pool.getConnection();
  let locked = false;
  try {
    const [lockRows] = await lockConn.query("SELECT GET_LOCK('ca_migrate', 30) AS got");
    if (!lockRows || !lockRows[0] || Number(lockRows[0].got) !== 1) {
      throw new Error('migrate lock timeout: another migration is running');
    }
    locked = true;
    await lockConn.query('CREATE TABLE IF NOT EXISTS schema_migrations (name VARCHAR(128) PRIMARY KEY, applied_at BIGINT NOT NULL)');
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    for (const f of files) {
      const [done] = await lockConn.query('SELECT name FROM schema_migrations WHERE name=?', [f]);
      if (done.length) continue;
      const sql = fs.readFileSync(path.join(dir, f), 'utf8');
      const statements = sql.split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
      try {
        await lockConn.beginTransaction();
        for (let i = 0; i < statements.length; i += 1) {
          try {
            await lockConn.query(statements[i]);
          } catch (e) {
            const errno = ddlErrno(e);
            let already = false;
            if (errno) {
              try {
                already = await ddlAlreadyApplied(lockConn, statements[i], errno);
              } catch (verifyErr) {
                already = false;
              }
            }
            if (already) continue;
            // DDL 会隐式提交事务；至少把失败语句定位到文件+序号
            e.message = f + '#' + (i + 1) + ': ' + e.message;
            throw e;
          }
        }
        await lockConn.query('INSERT INTO schema_migrations (name, applied_at) VALUES (?,?) ON DUPLICATE KEY UPDATE name=name', [f, Date.now()]);
        await lockConn.commit();
      } catch (e) {
        try {
          await lockConn.rollback();
        } catch (rollbackErr) {
          e.rollbackError = rollbackErr;
        }
        throw e;
      }
    }
  } finally {
    if (locked) {
      try {
        await lockConn.query("SELECT RELEASE_LOCK('ca_migrate')");
      } catch (releaseErr) {
        // 释放锁失败不覆盖原始错误
      }
    }
    lockConn.release();
  }
}

module.exports = { createPool, migrate };
