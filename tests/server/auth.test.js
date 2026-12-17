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

test('login + bind flow', { skip: !dsn && 'MYSQL_TEST_DSN 未提供' }, async () => {
  const pool = createPool({ db: parseDsn(dsn) });
  await migrate(pool, path.join(__dirname, '../../server/migrations'));
  const app = buildApp({ pool, code2Session: async (code) => ({ openid: 'openid-' + code }) });
  const a = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { code: 'a-' + run } });
  assert.strictEqual(a.statusCode, 200);
  const tokA = a.json().token;
  const anon = await app.inject({ method: 'GET', url: '/api/v1/sync/changes?since=0' });
  assert.strictEqual(anon.statusCode, 401);
  const inv = await app.inject({ method: 'POST', url: '/api/v1/couple/invite', headers: { authorization: 'Bearer ' + tokA } });
  const code = inv.json().inviteCode;
  const b = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { code: 'b-' + run } });
  const join = await app.inject({ method: 'POST', url: '/api/v1/couple/join', headers: { authorization: 'Bearer ' + b.json().token }, payload: { code } });
  assert.strictEqual(join.statusCode, 200);
  const dup = await app.inject({ method: 'POST', url: '/api/v1/couple/join', headers: { authorization: 'Bearer ' + b.json().token }, payload: { code } });
  assert.strictEqual(dup.statusCode, 409);
  await app.close();
  await pool.end();
});

test('logout-all revokes every live session and the old token stops working', { skip: !dsn && 'MYSQL_TEST_DSN 未提供' }, async () => {
  const pool = createPool({ db: parseDsn(dsn) });
  await migrate(pool, path.join(__dirname, '../../server/migrations'));
  const app = buildApp({ pool, code2Session: async (code) => ({ openid: 'openid-' + code }) });
  try {
    const login = async (code) => (await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { code } })).json();
    const one = await login('logout-a-' + run);
    const two = await login('logout-a-' + run);
    const res = await app.inject({ method: 'POST', url: '/api/v1/auth/logout-all', headers: { authorization: 'Bearer ' + one.token } });
    assert.strictEqual(res.statusCode, 200, res.body);
    assert.ok(res.json().revoked >= 2, 'both sessions of the same user must be revoked: ' + res.body);
    for (const token of [one.token, two.token]) {
      const after = await app.inject({ method: 'GET', url: '/api/v1/sync/changes?since=0', headers: { authorization: 'Bearer ' + token } });
      assert.strictEqual(after.statusCode, 401, 'revoked token must fail closed');
      assert.strictEqual(after.json().error, 'revoked', 'other device receives a revoked 401 it can act on');
    }
  } finally {
    await app.close();
    await pool.end();
  }
});
const { wxCode2Session } = require('../../server/src/routes/auth.js');

function fakeLoginPool(queryImpl) {
  return { query: queryImpl };
}

test('login requires a non-empty string code and never calls code2Session for bad types', async () => {
  let calls = 0;
  let queried = 0;
  const app = buildApp({
    pool: fakeLoginPool(async () => { queried += 1; return [[]]; }),
    code2Session: async () => { calls += 1; return { openid: 'oid' }; }
  });
  try {
    for (const payload of [{}, { code: '' }, { code: '   ' }, { code: 123456 }, { code: { a: 1 } }, { code: ['x'] }]) {
      const res = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload });
      assert.strictEqual(res.statusCode, 400, JSON.stringify(payload) + ' => ' + res.body);
      assert.strictEqual(res.json().error, 'code required');
    }
    assert.strictEqual(calls, 0, 'code2Session must not be reached with invalid code');
    assert.strictEqual(queried, 0, 'DB must not be touched with invalid code');
  } finally {
    await app.close();
  }
});

test('login returns active couple member ids so the client can persist partnerId', async () => {
  const pool = {
    query: async (sql) => {
      if (/FROM users WHERE openid=\?/.test(sql)) return [[{ id: 'u-a', openid: 'oid-a', nickname: '', avatar_url: '' }]];
      if (/INSERT INTO sessions/.test(sql)) return [{}];
      if (/FROM couples WHERE status='active'/.test(sql)) {
        return [[{ id: 'c-1', invite_code: '123456', member_a: 'u-a', member_b: 'u-b', together_since: null, status: 'active' }]];
      }
      return [[]];
    }
  };
  const app = buildApp({ pool, code2Session: async () => ({ openid: 'oid-a' }) });
  try {
    const res = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { code: 'c' } });
    assert.strictEqual(res.statusCode, 200, res.body);
    const body = res.json();
    assert.strictEqual(body.user.id, 'u-a');
    assert.strictEqual(body.couple.id, 'c-1');
    assert.strictEqual(body.couple.member_a, 'u-a');
    assert.strictEqual(body.couple.member_b, 'u-b');
    assert.ok(!('openid' in body.user), 'login must not echo openid');
  } finally {
    await app.close();
  }
});

test('concurrent first login on the same openid resolves ER_DUP_ENTRY to the existing user', async () => {
  const state = { users: [], inserts: 0, selects: 0 };
  let releaseGate;
  const gate = new Promise((r) => { releaseGate = r; });
  const pool = {
    query: async (sql, params) => {
      if (/FROM users WHERE openid=\?/.test(sql)) {
        state.selects += 1;
        if (state.selects <= 2) {
          if (state.selects === 2) releaseGate();
          await gate;
          return [[]];
        }
        return [state.users.filter((u) => u.openid === params[0])];
      }
      if (/INSERT INTO users/.test(sql)) {
        state.inserts += 1;
        if (state.users.length === 0) {
          const user = { id: params[0], openid: params[1], nickname: params[2], avatar_url: params[3] };
          state.users.push(user);
          return [{}];
        }
        const e = new Error("Duplicate entry '" + params[1] + "' for key 'users.openid'");
        e.code = 'ER_DUP_ENTRY';
        e.errno = 1062;
        throw e;
      }
      if (/INSERT INTO sessions/.test(sql)) return [{}];
      if (/FROM couples/.test(sql)) return [[]];
      throw new Error('unexpected sql: ' + sql);
    }
  };
  const app = buildApp({ pool, code2Session: async () => ({ openid: 'same-openid' }) });
  try {
    const [r1, r2] = await Promise.all([
      app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { code: 'c1' } }),
      app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { code: 'c2' } })
    ]);
    assert.strictEqual(r1.statusCode, 200, r1.body);
    assert.strictEqual(r2.statusCode, 200, r2.body);
    assert.strictEqual(r1.json().user.id, r2.json().user.id, 'both concurrent logins must map to one user row');
    assert.notStrictEqual(r1.json().token, r2.json().token);
    assert.strictEqual(state.users.length, 1);
    assert.strictEqual(state.inserts, 2, 'second insert should collide and recover');
    assert.ok(!('openid' in r1.json().user), 'login must not echo openid');
    assert.ok(!('openid' in r2.json().user), 'login must not echo openid');
  } finally {
    await app.close();
  }
});

test('wx timeout maps to 504 and code2Session errors do not leak secret or URL', async () => {
  let queried = 0;
  const app = buildApp({
    pool: fakeLoginPool(async () => { queried += 1; return [[]]; }),
    code2Session: async () => {
      const e = new Error('wx timeout');
      e.timeout = true;
      e.code = 'WX_TIMEOUT';
      throw e;
    }
  });
  try {
    const res = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { code: 'slow' } });
    assert.strictEqual(res.statusCode, 504);
    assert.strictEqual(res.json().error, 'wx timeout');
    assert.strictEqual(queried, 0, 'timeout must not touch users/sessions');
  } finally {
    await app.close();
  }

  const hangingFetch = (url, opts) => new Promise((resolve, reject) => {
    opts.signal.addEventListener('abort', () => {
      const e = new Error('aborted');
      e.name = 'TimeoutError';
      reject(e);
    });
  });
  const session = wxCode2Session({
    wxApiBase: 'https://api.weixin.qq.com',
    wxAppId: 'wx-app',
    wxSecret: 'TOP-SECRET-VALUE',
    wxTimeoutMs: 10
  }, hangingFetch);
  await assert.rejects(() => session('js-code'), (e) => {
    assert.strictEqual(e.timeout, true);
    assert.ok(!e.message.includes('TOP-SECRET-VALUE'));
    assert.ok(!e.message.includes('jscode2session'));
    return true;
  });

  const okSession = wxCode2Session({
    wxApiBase: 'https://api.weixin.qq.com',
    wxAppId: 'wx-app',
    wxSecret: 's'
  }, async () => ({ json: async () => ({ openid: 'oid-1', session_key: 'sk' }) }));
  const got = await okSession('good-code');
  assert.strictEqual(got.openid, 'oid-1');
});

const { sha256 } = require('../../server/src/plugins/auth.js');

test('auth plugin distinguishes revoked, expired and unauthorized 401 responses', async () => {
  const now = Date.now();
  const sessions = new Map([
    [sha256('tok-ok'), { user_id: 'u-1', expires_at: now + 60000, revoked_at: null }],
    [sha256('tok-revoked'), { user_id: 'u-1', expires_at: now + 60000, revoked_at: now - 1000 }],
    [sha256('tok-expired'), { user_id: 'u-1', expires_at: now - 1000, revoked_at: null }],
    [sha256('tok-both'), { user_id: 'u-1', expires_at: now - 1000, revoked_at: now - 2000 }]
  ]);
  const pool = {
    query: async (sql, params) => {
      if (/FROM sessions/.test(sql)) {
        const row = sessions.get(params[0]);
        return [row ? [row] : []];
      }
      if (/FROM users/.test(sql)) return [[{ id: 'u-1', openid: 'oid-1', nickname: 'n', avatar_url: '' }]];
      if (/FROM couples/.test(sql)) return [[]];
      return [[]];
    }
  };
  const app = buildApp({ pool });
  try {
    const anon = await app.inject({ method: 'GET', url: '/api/v1/sync/changes?since=0' });
    assert.strictEqual(anon.statusCode, 401);
    assert.strictEqual(anon.json().error, 'unauthorized');

    const unknown = await app.inject({ method: 'GET', url: '/api/v1/sync/changes?since=0', headers: { authorization: 'Bearer tok-unknown' } });
    assert.strictEqual(unknown.statusCode, 401);
    assert.strictEqual(unknown.json().error, 'unauthorized');

    const revoked = await app.inject({ method: 'GET', url: '/api/v1/sync/changes?since=0', headers: { authorization: 'Bearer tok-revoked' } });
    assert.strictEqual(revoked.statusCode, 401);
    assert.strictEqual(revoked.json().error, 'revoked');

    const expired = await app.inject({ method: 'GET', url: '/api/v1/sync/changes?since=0', headers: { authorization: 'Bearer tok-expired' } });
    assert.strictEqual(expired.statusCode, 401);
    assert.strictEqual(expired.json().error, 'expired');

    const both = await app.inject({ method: 'GET', url: '/api/v1/sync/changes?since=0', headers: { authorization: 'Bearer tok-both' } });
    assert.strictEqual(both.statusCode, 401);
    assert.strictEqual(both.json().error, 'revoked', 'revoked takes precedence over expired');

    const ok = await app.inject({ method: 'GET', url: '/api/v1/sync/changes?since=0', headers: { authorization: 'Bearer tok-ok' } });
    assert.strictEqual(ok.statusCode, 200, ok.body);
    assert.deepStrictEqual(ok.json(), { changes: [] });
  } finally {
    await app.close();
  }
});
