const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { buildApp } = require('../../server/src/app.js');
const { createPool, migrate } = require('../../server/src/db.js');

const dsn = process.env.MYSQL_TEST_DSN;
const run = Date.now().toString(36);

function parseDsn(s) {
  const u = new URL(s);
  return { host: u.hostname, port: Number(u.port || 3306), user: u.username, password: u.password, database: u.pathname.slice(1) };
}

test('pending invite is reused, qrcode works before pairing, and joiner polling sees active couple', { skip: !dsn && 'MYSQL_TEST_DSN 未提供' }, async () => {
  const pool = createPool({ db: parseDsn(dsn) });
  await migrate(pool, path.join(__dirname, '../../server/migrations'));
  const app = buildApp({ pool, code2Session: async (code) => ({ openid: 'openid-' + code }) });
  const login = async (code) => (await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { code } })).json();
  try {
    const a = await login('pair-a-' + run);
    const inv1 = await app.inject({ method: 'POST', url: '/api/v1/couple/invite', headers: { authorization: 'Bearer ' + a.token } });
    assert.strictEqual(inv1.statusCode, 200);
    const inv2 = await app.inject({ method: 'POST', url: '/api/v1/couple/invite', headers: { authorization: 'Bearer ' + a.token } });
    assert.strictEqual(inv2.statusCode, 200);
    assert.strictEqual(inv2.json().inviteCode, inv1.json().inviteCode, 're-entering invite screen must reuse the pending code');
    assert.strictEqual(inv2.json().coupleId, inv1.json().coupleId);

    const [pendRows] = await pool.query("SELECT id FROM couples WHERE member_a=? AND status='pending' AND member_b IS NULL", [a.user.id]);
    assert.strictEqual(pendRows.length, 1, 'only one pending couple row may exist per inviter');

    const qr = await app.inject({ method: 'GET', url: '/api/v1/couple/invite/qrcode', headers: { authorization: 'Bearer ' + a.token } });
    assert.strictEqual(qr.statusCode, 200, 'pending invite qrcode must not 404: ' + qr.body);
    assert.match(qr.headers['content-type'], /^image\/png/);

    const b = await login('pair-b-' + run);
    const bInv = await app.inject({ method: 'POST', url: '/api/v1/couple/invite', headers: { authorization: 'Bearer ' + b.token } });
    assert.strictEqual(bInv.statusCode, 200);
    const join = await app.inject({ method: 'POST', url: '/api/v1/couple/join', headers: { authorization: 'Bearer ' + b.token }, payload: { code: inv1.json().inviteCode } });
    assert.strictEqual(join.statusCode, 200);
    const coupleId = join.json().coupleId;

    const [leftPending] = await pool.query("SELECT id FROM couples WHERE member_a=? AND status='pending'", [b.user.id]);
    assert.strictEqual(leftPending.length, 0, 'joiner pending invite should be cleaned');

    const polled = await app.inject({ method: 'POST', url: '/api/v1/couple/invite', headers: { authorization: 'Bearer ' + a.token } });
    assert.strictEqual(polled.statusCode, 200);
    assert.strictEqual(polled.json().couple && polled.json().couple.id, coupleId, 'inviter polling must receive the active couple');

    const changes = await app.inject({ method: 'GET', url: '/api/v1/sync/changes?since=0', headers: { authorization: 'Bearer ' + a.token } });
    assert.strictEqual(changes.statusCode, 200);
  } finally {
    await app.close();
    await pool.end();
  }
});

function coupleHarness(opts) {
  const o = opts || {};
  const log = [];
  let connections = 0;
  const pool = {
    query: async (sql, params) => {
      log.push({ where: 'pool', sql, params: params || [] });
      if (/FROM sessions/.test(sql)) return [[{ user_id: o.userId || 'u-2', expires_at: Date.now() + 60000, revoked_at: null }]];
      if (/FROM users WHERE id=\?/.test(sql)) return [[{ id: o.userId || 'u-2', openid: 'oid', nickname: '', avatar_url: '' }]];
      if (/FROM couples WHERE status='active'/.test(sql)) return [o.authCouple ? [o.authCouple] : []];
      throw new Error('unexpected pool sql: ' + sql);
    },
    getConnection: async () => {
      connections += 1;
      const idx = connections;
      return {
        query: async (sql, params) => {
          log.push({ where: 'conn' + idx, sql, params: params || [] });
          return o.onConnQuery(sql, params || [], idx);
        },
        beginTransaction: async () => { log.push({ where: 'conn' + idx, sql: 'BEGIN' }); },
        commit: async () => { log.push({ where: 'conn' + idx, sql: 'COMMIT' }); },
        rollback: async () => { log.push({ where: 'conn' + idx, sql: 'ROLLBACK' }); },
        release: () => { log.push({ where: 'conn' + idx, sql: 'RELEASE' }); }
      };
    }
  };
  return { pool, log, connections: () => connections };
}

test('invite runs in a transaction, locks the user row and inserts one pending code', async () => {
  const inserts = [];
  const h = coupleHarness({
    userId: 'u-1',
    onConnQuery: async (sql, params) => {
      if (/SELECT id FROM users WHERE id=\? FOR UPDATE/.test(sql)) {
        assert.deepEqual(params, ['u-1']);
        return [[{ id: 'u-1' }]];
      }
      if (/^SELECT .*FROM couples WHERE status='active'/.test(sql)) return [[]];
      if (/FROM couples WHERE member_a=\? AND member_b IS NULL AND status='pending'/.test(sql) && /^SELECT/.test(sql)) return [[]];
      if (/^SELECT id FROM couples WHERE invite_code=\?/.test(sql)) return [[]];
      if (/^INSERT INTO couples/.test(sql)) {
        inserts.push(params);
        return [{}];
      }
      throw new Error('unexpected conn sql: ' + sql);
    }
  });
  const app = buildApp({ pool: h.pool, code2Session: async () => ({ openid: 'x' }) });
  try {
    const res = await app.inject({ method: 'POST', url: '/api/v1/couple/invite', headers: { authorization: 'Bearer tk' } });
    assert.strictEqual(res.statusCode, 200, res.body);
    assert.match(res.json().inviteCode, /^\d{6}$/);
    assert.strictEqual(inserts.length, 1);
    assert.strictEqual(inserts[0][2], 'u-1');
    const sqls = h.log.map((x) => x.sql);
    assert.ok(sqls.indexOf('BEGIN') >= 0 && sqls.indexOf('COMMIT') >= 0);
    assert.strictEqual(sqls[sqls.length - 1], 'RELEASE');
    const lockIdx = h.log.findIndex((x) => /FROM users WHERE id=\? FOR UPDATE/.test(x.sql));
    const insertIdx = h.log.findIndex((x) => /^INSERT INTO couples/.test(x.sql));
    assert.ok(lockIdx >= 0 && lockIdx < insertIdx, 'user lock must precede insert to serialize concurrent invites');
  } finally {
    await app.close();
  }
});

test('invite reuses the single pending row and cleans stale duplicates', async () => {
  let insertCount = 0;
  let deleteCalled = false;
  const h = coupleHarness({
    userId: 'u-1',
    onConnQuery: async (sql, params) => {
      if (/FROM users WHERE id=\? FOR UPDATE/.test(sql)) return [[{ id: 'u-1' }]];
      if (/^SELECT .*FROM couples WHERE status='active'/.test(sql)) return [[]];
      if (/FROM couples WHERE member_a=\? AND member_b IS NULL AND status='pending'/.test(sql) && /^SELECT/.test(sql)) {
        return [[{ id: 'c-old', invite_code: '654321' }]];
      }
      if (/^DELETE FROM couples WHERE member_a=\? AND member_b IS NULL AND status='pending' AND id<>\?/.test(sql)) {
        deleteCalled = true;
        assert.deepEqual(params, ['u-1', 'c-old']);
        return [{}];
      }
      if (/^INSERT INTO couples/.test(sql)) { insertCount += 1; return [{}]; }
      throw new Error('unexpected conn sql: ' + sql);
    }
  });
  const app = buildApp({ pool: h.pool, code2Session: async () => ({ openid: 'x' }) });
  try {
    const res = await app.inject({ method: 'POST', url: '/api/v1/couple/invite', headers: { authorization: 'Bearer tk' } });
    assert.strictEqual(res.statusCode, 200, res.body);
    assert.strictEqual(res.json().inviteCode, '654321');
    assert.strictEqual(res.json().coupleId, 'c-old');
    assert.strictEqual(insertCount, 0, 'pending invite must not insert a second row');
    assert.strictEqual(deleteCalled, true, 'stale duplicate pending rows must be cleaned');
  } finally {
    await app.close();
  }
});

test('invite code collision retries on ER_DUP_ENTRY instead of returning 500', async () => {
  let attempts = 0;
  const h = coupleHarness({
    userId: 'u-1',
    onConnQuery: async (sql) => {
      if (/FROM users WHERE id=\? FOR UPDATE/.test(sql)) return [[{ id: 'u-1' }]];
      if (/^SELECT .*FROM couples WHERE status='active'/.test(sql)) return [[]];
      if (/FROM couples WHERE member_a=\? AND member_b IS NULL AND status='pending'/.test(sql) && /^SELECT/.test(sql)) return [[]];
      if (/^SELECT id FROM couples WHERE invite_code=\?/.test(sql)) return [[]];
      if (/^INSERT INTO couples/.test(sql)) {
        attempts += 1;
        if (attempts === 1) {
          const e = new Error("Duplicate entry '123456' for key 'invite_code'");
          e.code = 'ER_DUP_ENTRY';
          e.errno = 1062;
          throw e;
        }
        return [{}];
      }
      throw new Error('unexpected conn sql: ' + sql);
    }
  });
  const app = buildApp({ pool: h.pool, code2Session: async () => ({ openid: 'x' }) });
  try {
    const res = await app.inject({ method: 'POST', url: '/api/v1/couple/invite', headers: { authorization: 'Bearer tk' } });
    assert.strictEqual(res.statusCode, 200, res.body);
    assert.strictEqual(attempts, 2, 'collision must be retried');
    assert.ok(h.log.some((x) => x.sql === 'COMMIT'));
  } finally {
    await app.close();
  }
});

test('join locks both users in fixed order, checks both for active couples and cleans pending invites', async () => {
  const h = coupleHarness({
    userId: 'u-2',
    onConnQuery: async (sql, params) => {
      if (/^SELECT member_a FROM couples WHERE invite_code=\? LIMIT 1$/.test(sql)) return [[{ member_a: 'u-1' }]];
      if (/^SELECT id FROM users WHERE id IN \(\?,\?\) ORDER BY id FOR UPDATE$/.test(sql)) {
        assert.deepEqual(params, ['u-1', 'u-2']);
        return [[{ id: 'u-1' }, { id: 'u-2' }]];
      }
      if (/^SELECT id, invite_code, member_a, member_b, status FROM couples WHERE invite_code=\? FOR UPDATE$/.test(sql)) {
        return [[{ id: 'c-1', invite_code: '123456', member_a: 'u-1', member_b: null, status: 'pending' }]];
      }
      if (/status='active' AND \(member_a IN \(\?,\?\) OR member_b IN \(\?,\?\)\)/.test(sql)) {
        assert.match(sql, /FOR UPDATE/);
        assert.deepEqual(params, ['u-1', 'u-2', 'u-1', 'u-2']);
        return [[]];
      }
      if (/^UPDATE couples SET member_b=\?, status='active'/.test(sql)) return [{}];
      if (/^DELETE FROM couples WHERE member_a IN \(\?,\?\) AND member_b IS NULL AND status='pending'/.test(sql)) {
        assert.deepEqual(params, ['u-1', 'u-2', 'c-1']);
        return [{}];
      }
      throw new Error('unexpected conn sql: ' + sql);
    }
  });
  const app = buildApp({ pool: h.pool, code2Session: async () => ({ openid: 'x' }) });
  try {
    const res = await app.inject({ method: 'POST', url: '/api/v1/couple/join', headers: { authorization: 'Bearer tk' }, payload: { code: '123456' } });
    assert.strictEqual(res.statusCode, 200, res.body);
    assert.strictEqual(res.json().coupleId, 'c-1');
    assert.strictEqual(res.json().partnerId, 'u-1', 'join returns the inviter id so the joiner can persist partnerId');
    const userLockIdx = h.log.findIndex((x) => /FROM users WHERE id IN/.test(x.sql));
    const coupleLockIdx = h.log.findIndex((x) => /FROM couples WHERE invite_code=\? FOR UPDATE/.test(x.sql));
    assert.ok(userLockIdx >= 0 && userLockIdx < coupleLockIdx, 'user locks must be acquired before the couple row');
    assert.ok(h.log.some((x) => x.sql === 'COMMIT'));
    assert.strictEqual(h.log[h.log.length - 1].sql, 'RELEASE');
  } finally {
    await app.close();
  }
});

test('join rejects when the inviter already has an active couple', async () => {
  let updated = false;
  const h = coupleHarness({
    userId: 'u-2',
    onConnQuery: async (sql) => {
      if (/^SELECT member_a FROM couples WHERE invite_code=\? LIMIT 1$/.test(sql)) return [[{ member_a: 'u-1' }]];
      if (/FROM users WHERE id IN/.test(sql)) return [[{ id: 'u-1' }, { id: 'u-2' }]];
      if (/FROM couples WHERE invite_code=\? FOR UPDATE/.test(sql)) return [[{ id: 'c-1', invite_code: '123456', member_a: 'u-1', member_b: null, status: 'pending' }]];
      if (/status='active'/.test(sql)) return [[{ id: 'c-existing' }]];
      if (/^UPDATE couples/.test(sql)) { updated = true; return [{}]; }
      throw new Error('unexpected conn sql: ' + sql);
    }
  });
  const app = buildApp({ pool: h.pool, code2Session: async () => ({ openid: 'x' }) });
  try {
    const res = await app.inject({ method: 'POST', url: '/api/v1/couple/join', headers: { authorization: 'Bearer tk' }, payload: { code: '123456' } });
    assert.strictEqual(res.statusCode, 409);
    assert.strictEqual(res.json().error, 'already bound');
    assert.strictEqual(updated, false);
    assert.ok(h.log.some((x) => x.sql === 'ROLLBACK'));
  } finally {
    await app.close();
  }
});

test('join retries once on ER_LOCK_DEADLOCK and caps at one retry', async () => {
  const makeHandler = (alwaysDeadlock) => async (sql, params, idx) => {
    if (/status='active'/.test(sql)) {
      if (alwaysDeadlock || idx === 1) {
        const e = new Error('Deadlock found');
        e.code = 'ER_LOCK_DEADLOCK';
        e.errno = 1213;
        throw e;
      }
      return [[]];
    }
    if (/^SELECT member_a FROM couples WHERE invite_code=\? LIMIT 1$/.test(sql)) return [[{ member_a: 'u-1' }]];
    if (/FROM users WHERE id IN/.test(sql)) return [[{ id: 'u-1' }, { id: 'u-2' }]];
    if (/FROM couples WHERE invite_code=\? FOR UPDATE/.test(sql)) return [[{ id: 'c-1', invite_code: '123456', member_a: 'u-1', member_b: null, status: 'pending' }]];
    if (/^UPDATE couples/.test(sql)) return [{}];
    if (/^DELETE FROM couples/.test(sql)) return [{}];
    throw new Error('unexpected conn sql: ' + sql);
  };
  const h = coupleHarness({ userId: 'u-2', onConnQuery: makeHandler(false) });
  const app = buildApp({ pool: h.pool, code2Session: async () => ({ openid: 'x' }) });
  try {
    const res = await app.inject({ method: 'POST', url: '/api/v1/couple/join', headers: { authorization: 'Bearer tk' }, payload: { code: '123456' } });
    assert.strictEqual(res.statusCode, 200, res.body);
    assert.strictEqual(h.connections(), 2, 'deadlock must trigger exactly one retry');
    assert.strictEqual(h.log.filter((x) => x.sql === 'ROLLBACK').length, 1);
    assert.strictEqual(h.log.filter((x) => x.sql === 'COMMIT').length, 1);
  } finally {
    await app.close();
  }

  const h2 = coupleHarness({ userId: 'u-2', onConnQuery: makeHandler(true) });
  const app2 = buildApp({ pool: h2.pool, code2Session: async () => ({ openid: 'x' }) });
  const origError = console.error;
  console.error = () => {};
  try {
    const res = await app2.inject({ method: 'POST', url: '/api/v1/couple/join', headers: { authorization: 'Bearer tk' }, payload: { code: '123456' } });
    assert.strictEqual(res.statusCode, 500);
    assert.deepEqual(res.json(), { error: 'internal' });
    assert.strictEqual(h2.connections(), 2, 'must stop after one retry');
  } finally {
    console.error = origError;
    await app2.close();
  }
});

test('join rejects non-string or missing code before taking a transaction connection', async () => {
  const h = coupleHarness({ userId: 'u-2', onConnQuery: async () => { throw new Error('must not query'); } });
  const app = buildApp({ pool: h.pool, code2Session: async () => ({ openid: 'x' }) });
  try {
    for (const payload of [{}, { code: '' }, { code: 123456 }, { code: { a: 1 } }, { code: 'abc' }]) {
      const res = await app.inject({ method: 'POST', url: '/api/v1/couple/join', headers: { authorization: 'Bearer tk' }, payload });
      assert.strictEqual(res.statusCode, 400, JSON.stringify(payload) + ' => ' + res.statusCode + ' ' + res.body);
    }
    assert.strictEqual(h.connections(), 0, 'invalid input must not open a transaction');
  } finally {
    await app.close();
  }
});

test('concurrent mutual joins yield one active couple and no 500', { skip: !dsn && 'MYSQL_TEST_DSN 未提供' }, async () => {
  const pool = createPool({ db: parseDsn(dsn) });
  await migrate(pool, path.join(__dirname, '../../server/migrations'));
  const app = buildApp({ pool, code2Session: async (code) => ({ openid: 'openid-' + code }) });
  const login = async (code) => (await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { code } })).json();
  try {
    const a = await login('mutual-a-' + run);
    const b = await login('mutual-b-' + run);
    const invA = await app.inject({ method: 'POST', url: '/api/v1/couple/invite', headers: { authorization: 'Bearer ' + a.token } });
    const invB = await app.inject({ method: 'POST', url: '/api/v1/couple/invite', headers: { authorization: 'Bearer ' + b.token } });
    const [ra, rb] = await Promise.all([
      app.inject({ method: 'POST', url: '/api/v1/couple/join', headers: { authorization: 'Bearer ' + a.token }, payload: { code: invB.json().inviteCode } }),
      app.inject({ method: 'POST', url: '/api/v1/couple/join', headers: { authorization: 'Bearer ' + b.token }, payload: { code: invA.json().inviteCode } })
    ]);
    const codes = [ra.statusCode, rb.statusCode].sort();
    assert.deepEqual(codes, [200, 409], 'one join wins, the other fails cleanly: ' + ra.body + ' | ' + rb.body);
    const [active] = await pool.query("SELECT id FROM couples WHERE status='active' AND (member_a IN (?,?) OR member_b IN (?,?))", [a.user.id, b.user.id, a.user.id, b.user.id]);
    assert.strictEqual(active.length, 1, 'two users must never end up in multiple active couples');
    const [left] = await pool.query("SELECT id FROM couples WHERE member_a IN (?,?) AND status='pending'", [a.user.id, b.user.id]);
    assert.strictEqual(left.length, 0, 'both residual pending invites must be cleaned');
  } finally {
    await app.close();
    await pool.end();
  }
});
