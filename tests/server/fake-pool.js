// 服务端路由单测用的最小 fake pool：按 SQL 模式派发，支持事务/锁顺序记录
function createFakePool(opts) {
  const o = opts || {};
  const user = o.user || { id: 'u-1', openid: 'oid-1', nickname: '我', avatar_url: '' };
  const couple = o.couple === undefined
    ? { id: 'c-1', invite_code: 'CODE1234', member_a: user.id, member_b: 'u-2', status: 'active', together_since: null }
    : o.couple;
  const calls = [];
  const events = [];
  let connSeq = 0;
  let seq = 100;

  async function handle(sql, args, st) {
    const text = String(sql).trim();
    const entry = { sql: text, args: args || [], conn: st ? st.id : 0, inTx: !!(st && st.inTx) };
    calls.push(entry);
    if (o.handler) {
      const r = await o.handler(text, entry.args, st, entry);
      if (r !== undefined) return r;
    }
    if (text.indexOf('FROM sessions') >= 0) {
      if (o.session === null) return [[]];
      return [[{ user_id: user.id, expires_at: Date.now() + 60000, revoked_at: null }]];
    }
    if (text.indexOf('FROM users') >= 0) return [[user]];
    if (text.indexOf("FROM couples WHERE status='active'") >= 0) return [couple ? [couple] : []];
    if (text.indexOf('FROM couples WHERE id=? FOR UPDATE') >= 0) return [[{ id: entry.args[0] }]];
    if (/^INSERT\b/i.test(text)) {
      seq += 1;
      return [{ affectedRows: 1, insertId: seq }];
    }
    if (/^(UPDATE|DELETE)\b/i.test(text)) return [{ affectedRows: 1, insertId: 0 }];
    return [[]];
  }

  function makeConn() {
    const st = { id: ++connSeq, inTx: false };
    return {
      query: (sql, args) => handle(sql, args, st),
      beginTransaction: async () => { st.inTx = true; events.push({ type: 'begin', conn: st.id }); },
      commit: async () => { st.inTx = false; events.push({ type: 'commit', conn: st.id }); },
      rollback: async () => { st.inTx = false; events.push({ type: 'rollback', conn: st.id }); },
      release: () => { events.push({ type: 'release', conn: st.id }); }
    };
  }

  const pool = {
    query: (sql, args) => handle(sql, args, null),
    getConnection: async () => makeConn(),
    end: async () => {}
  };
  return { pool, calls, events, user, couple };
}

function findCalls(calls, re) {
  return calls.filter((c) => re.test(c.sql));
}

module.exports = { createFakePool, findCalls };
