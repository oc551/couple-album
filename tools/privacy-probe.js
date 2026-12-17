const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { buildApp } = require('../server/src/app.js');
const { createPool, migrate } = require('../server/src/db.js');
const { signUrl } = require('../server/src/files.js');

const dsn = process.env.MYSQL_TEST_DSN;
const results = [];

function report(ok, name, detail) {
  results.push({ ok: ok, name: name, detail: detail || '' });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' :: ' + detail : ''));
}

function parseDsn(s) {
  const u = new URL(s);
  return { host: u.hostname, port: Number(u.port || 3306), user: u.username, password: u.password, database: u.pathname.slice(1) };
}

async function main() {
  if (!dsn) {
    console.log('PRIVACY-SKIP 未提供 MYSQL_TEST_DSN（先启动 3307 便携实例并设置 DSN）');
    process.exit(0);
  }
  const run = Date.now().toString(36);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-probe-'));
  const secret = 'probe-secret';
  const pool = createPool({ db: parseDsn(dsn) });
  await migrate(pool, path.join(__dirname, '../server/migrations'));
  const app = buildApp({
    pool,
    config: { storageRoot: tmp, fileSigSecret: secret, moderation: false },
    code2Session: async (code) => ({ openid: 'openid-' + code })
  });
  try {
    await app.listen({ port: 0, host: '127.0.0.1' });
    const base = 'http://127.0.0.1:' + app.server.address().port;
    const call = async (url, options) => {
      const res = await fetch(base + url, options || {});
      const text = await res.text();
      let body = null;
      try { body = JSON.parse(text); } catch (e) { body = text; }
      return { status: res.status, body: body };
    };
    const login = async (code) => (await call('/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: code }) })).body;
    const bind = async (a, b) => {
      const inv = await call('/api/v1/couple/invite', { method: 'POST', headers: { authorization: 'Bearer ' + a.token } });
      await call('/api/v1/couple/join', { method: 'POST', headers: { authorization: 'Bearer ' + b.token, 'content-type': 'application/json' }, body: JSON.stringify({ code: inv.body.inviteCode }) });
    };
    const a = await login('probe-a-' + run);
    const b = await login('probe-b-' + run);
    const c = await login('probe-c-' + run);
    const d = await login('probe-d-' + run);
    await bind(a, b);
    await bind(c, d);

    const anon = await call('/api/v1/sync/changes?since=0');
    report(anon.status === 401, '无 token 访问同步接口返回 401', 'status=' + anon.status);
    const anonAlbum = await call('/api/v1/albums', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'x' }) });
    report(anonAlbum.status === 401, '无 token 写接口返回 401', 'status=' + anonAlbum.status);

    const photoId = 'ph-probe-' + run;
    const push = await call('/api/v1/sync/push', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + a.token, 'content-type': 'application/json' },
      body: JSON.stringify({ ops: [{ opId: 'op-probe-' + run, op: 'upsert', entity: 'photo', id: photoId, payload: { id: photoId, caption: '探针' } }] })
    });
    report(push.status === 200, '本情侣写入照片元数据', 'status=' + push.status);
    const compRel = 'comp/' + photoId + '.jpg';
    fs.mkdirSync(path.join(tmp, 'photos', 'comp'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'photos', compRel), Buffer.from('probe-image-bytes'));

    const foreignLike = await call('/api/v1/photos/' + photoId + '/like', { method: 'POST', headers: { authorization: 'Bearer ' + c.token } });
    report(foreignLike.status === 404, '他情侣 token 触碰照片返回 404', 'status=' + foreignLike.status);
    const foreignChanges = await call('/api/v1/sync/changes?since=0', { headers: { authorization: 'Bearer ' + c.token } });
    const foreignHas = (foreignChanges.body.changes || []).some((ch) => ch.id === photoId);
    report(foreignChanges.status === 200 && !foreignHas, '他情侣 changes 不含本情侣照片', 'status=' + foreignChanges.status);

    const exp = Date.now() + 60000;
    const sig = signUrl(secret, 'comp', photoId, exp);
    const okFile = await call('/files/comp/' + photoId + '?exp=' + exp + '&sig=' + sig.sig);
    report(okFile.status === 200, '合法签名可读文件', 'status=' + okFile.status);
    const noSig = await call('/files/comp/' + photoId);
    report(noSig.status === 403, '无签名读文件返回 403', 'status=' + noSig.status);
    const expiredExp = Date.now() - 1000;
    const expiredSig = signUrl(secret, 'comp', photoId, expiredExp);
    const expired = await call('/files/comp/' + photoId + '?exp=' + expiredExp + '&sig=' + expiredSig.sig);
    report(expired.status === 403, '过期签名返回 403', 'status=' + expired.status);
    const tampered = sig.sig.slice(0, -1) + (sig.sig.slice(-1) === 'a' ? 'b' : 'a');
    const tamperedRes = await call('/files/comp/' + photoId + '?exp=' + exp + '&sig=' + tampered);
    report(tamperedRes.status === 403, '篡改签名返回 403', 'status=' + tamperedRes.status);
    const traversalId = encodeURIComponent('../../server/.env');
    const traverseExp = Date.now() + 60000;
    const traverseSig = signUrl(secret, 'comp', '../../server/.env', traverseExp);
    const traverse = await call('/files/comp/' + traversalId + '?exp=' + traverseExp + '&sig=' + traverseSig.sig);
    report(traverse.status >= 400 && traverse.status < 500, '签名路径穿越被拒', 'status=' + traverse.status);
    const listing = await call('/files/comp/');
    report(listing.status === 403 || listing.status === 404, '无目录列表（403/404 拒绝）', 'status=' + listing.status);

    const pullB = await call('/api/v1/sync/changes?since=0', { headers: { authorization: 'Bearer ' + b.token } });
    const payload = (pullB.body.changes || []).find((ch) => ch.id === photoId);
    const pathsLeak = payload && payload.payload ? JSON.stringify(payload.payload) : '';
    report(!!payload && !payload.payload.path && !payload.payload.thumb && pathsLeak.indexOf('/local/') < 0, '对方看不到本机文件路径');

    const remote = await call('/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: 'probe-e-' + run }) });
    const orphan = await call('/api/v1/sync/changes?since=0', { headers: { authorization: 'Bearer ' + remote.body.token } });
    report(Array.isArray(orphan.body.changes) && orphan.body.changes.length === 0, '未绑定用户看不到情侣变更');

    const dbPort = parseDsn(dsn).port;
    const external = Object.keys(os.networkInterfaces())
      .map((k) => os.networkInterfaces()[k] || [])
      .reduce((all, list) => all.concat(list), [])
      .filter((it) => it && it.family === 'IPv4' && !it.internal)
      .map((it) => it.address);
    if (!external.length) {
      report(true, 'MySQL 外连拒绝', 'SKIP 本机无第二 IPv4');
    } else {
      const refused = await new Promise((resolve) => {
        const socket = net.connect({ host: external[0], port: dbPort });
        const done = (v) => { socket.destroy(); resolve(v); };
        socket.setTimeout(1500);
        socket.on('connect', () => done(false));
        socket.on('timeout', () => done(true));
        socket.on('error', () => done(true));
      });
      report(refused, 'MySQL 外连拒绝', external[0] + ':' + dbPort);
    }
  } finally {
    await app.close();
    await pool.end();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log('PRIVACY-PROBE ' + (failed ? 'FAIL ' + failed : 'PASS') + ' (' + results.length + ' checks)');
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error('PRIVACY-PROBE ERROR', e && e.message ? e.message : String(e));
  process.exit(1);
});
