const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createPool, migrate } = require('../../server/src/db.js');

const dsn = process.env.MYSQL_TEST_DSN;

test('migrate creates all tables idempotently', { skip: !dsn && 'MYSQL_TEST_DSN 未提供' }, async () => {
  const pool = createPool({ db: parseDsn(dsn) });
  await migrate(pool, require('path').join(__dirname, '../../server/migrations'));
  await migrate(pool, require('path').join(__dirname, '../../server/migrations'));
  const [rows] = await pool.query('SHOW TABLES');
  const names = rows.map((r) => Object.values(r)[0]);
  ['users', 'couples', 'sessions', 'photos', 'albums', 'likes', 'comments', 'anniversaries', 'wishes', 'checkins', 'changes', 'pushed_ops', 'upload_sessions', 'schema_migrations'].forEach((t) => assert.ok(names.includes(t), t));
  await pool.end();
});

function parseDsn(s) {
  const u = new URL(s);
  return { host: u.hostname, port: Number(u.port || 3306), user: u.username, password: u.password, database: u.pathname.slice(1) };
}

function tempMigrations(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-mig-'));
  for (const [name, sql] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), sql, 'utf8');
  return dir;
}

function fakeMigratePool(opts) {
  const o = opts || {};
  const state = { applied: new Map(), log: [], released: 0, connections: 0, alters: 0 };
  const conn = {
    query: async (sql, params) => {
      const p = params || [];
      state.log.push({ sql, params: p });
      if (/GET_LOCK/i.test(sql)) return [[{ got: o.lock === undefined ? 1 : o.lock }]];
      if (/RELEASE_LOCK/i.test(sql)) return [[{ released: 1 }]];
      if (/CREATE TABLE IF NOT EXISTS schema_migrations/i.test(sql)) return [{}];
      if (/SELECT name FROM schema_migrations/i.test(sql)) return [state.applied.has(p[0]) ? [{ name: p[0] }] : []];
      if (/INSERT INTO schema_migrations/i.test(sql)) {
        state.applied.set(p[0], p[1]);
        return [{}];
      }
      if (/information_schema\.COLUMNS/i.test(sql)) return [o.columns || []];
      if (/information_schema\.STATISTICS/i.test(sql)) return [o.indexes || []];
      if (/information_schema\.TABLES/i.test(sql)) return [o.tables || []];
      if (/^ALTER TABLE/i.test(sql)) {
        state.alters += 1;
        if (o.onAlter) return o.onAlter(sql, state);
        return [{}];
      }
      return [{}];
    },
    beginTransaction: async () => { state.log.push({ sql: 'BEGIN' }); },
    commit: async () => { state.log.push({ sql: 'COMMIT' }); },
    rollback: async () => {
      state.log.push({ sql: 'ROLLBACK' });
      if (o.rollbackError) throw o.rollbackError;
    },
    release: () => {
      state.released += 1;
      state.log.push({ sql: 'RELEASE' });
    }
  };
  const pool = {
    getConnection: async () => {
      state.connections += 1;
      return conn;
    }
  };
  return { pool, state };
}

test('migrate serializes with GET_LOCK and verifies duplicate DDL before recording it', async () => {
  const dir = tempMigrations({
    '001_init.sql': 'CREATE TABLE IF NOT EXISTS photos (id VARCHAR(40) PRIMARY KEY);\n',
    '002_add_cols.sql': "ALTER TABLE photos ADD COLUMN media VARCHAR(8) NOT NULL DEFAULT 'image', ADD COLUMN duration INT NOT NULL DEFAULT 0;\n",
    '003_add_idx.sql': 'ALTER TABLE photos ADD INDEX idx_test (couple_id, taken_at);\n',
    '004_modify.sql': "ALTER TABLE photos MODIFY COLUMN orig_status ENUM('pending','done','skipped') NOT NULL DEFAULT 'pending';\n"
  });
  const dupErr = (errno, code) => {
    const e = new Error('duplicate');
    e.errno = errno;
    e.code = code;
    return e;
  };
  const { pool, state } = fakeMigratePool({
    columns: [{ COLUMN_NAME: 'media' }, { COLUMN_NAME: 'duration' }],
    indexes: [{ INDEX_NAME: 'idx_test' }],
    onAlter: async (sql) => {
      if (/ADD COLUMN/i.test(sql)) throw dupErr(1060, 'ER_DUP_FIELDNAME');
      if (/ADD INDEX/i.test(sql)) throw dupErr(1061, 'ER_DUP_KEYNAME');
      return [{}];
    }
  });
  try {
    await migrate(pool, dir);
    assert.deepEqual([...state.applied.keys()].sort(), ['001_init.sql', '002_add_cols.sql', '003_add_idx.sql', '004_modify.sql']);
    assert.ok(state.log.some((x) => /GET_LOCK\('ca_migrate', 30\)/.test(x.sql)), 'migration must acquire advisory lock');
    assert.ok(state.log.some((x) => /RELEASE_LOCK\('ca_migrate'\)/.test(x.sql)), 'migration must release advisory lock');
    assert.equal(state.released, 1, 'connection must always be released');
    assert.ok(state.log.some((x) => /information_schema\.COLUMNS/i.test(x.sql)), 'duplicate column must be verified against INFORMATION_SCHEMA');
    assert.ok(state.log.some((x) => /information_schema\.STATISTICS/i.test(x.sql)), 'duplicate index must be verified against INFORMATION_SCHEMA');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('migrate fails fast when the migration lock is not granted', async () => {
  const dir = tempMigrations({ '001_init.sql': 'CREATE TABLE IF NOT EXISTS t (id INT);\n' });
  const { pool, state } = fakeMigratePool({ lock: 0 });
  try {
    await assert.rejects(() => migrate(pool, dir), /migrate lock timeout/);
    assert.equal(state.released, 1);
    assert.ok(!state.log.some((x) => /RELEASE_LOCK/i.test(x.sql)), 'must not release a lock it never held');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a rollback failure never masks the original migration error', async () => {
  const dir = tempMigrations({ '001_boom.sql': 'ALTER TABLE photos ADD COLUMN x INT;\n' });
  const { pool, state } = fakeMigratePool({
    rollbackError: new Error('rollback failed'),
    onAlter: async () => { throw new Error('ddl boom'); }
  });
  try {
    await assert.rejects(() => migrate(pool, dir), (e) => {
      assert.match(e.message, /001_boom\.sql#1: ddl boom/);
      assert.ok(!/rollback failed/.test(e.message), 'original error must win');
      return true;
    });
    assert.equal(state.released, 1);
    assert.ok(state.log.some((x) => /RELEASE_LOCK/i.test(x.sql)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
