function createOss(ctx) {
  const state = ctx.state;
  const persist = ctx.persist;
  const notify = ctx.notify;
  const now = ctx.now;
  return {
    // G 方案凭证池：设备本地配置，不进 outbox/changes
    ossPolicies() {
      return state.ossPool.slice();
    },

    pruneOssPolicies(nowValue) {
      const at = typeof nowValue === 'number' ? nowValue : Date.now();
      const before = state.ossPool.length;
      state.ossPool = state.ossPool.filter((p) => p && Number(p.expiresAt) > at);
      if (state.ossPool.length !== before) persist(['ossPool']);
      return before - state.ossPool.length;
    },

    addOssPolicies(list) {
      const incoming = Array.isArray(list) ? list.filter((p) => p && p.dir && p.fields) : [];
      if (!incoming.length) return 0;
      const seen = new Set(state.ossPool.map((p) => p.dir));
      incoming.forEach((p) => {
        if (!seen.has(p.dir)) {
          state.ossPool.push(p);
          seen.add(p.dir);
        }
      });
      if (state.ossPool.length > 200) state.ossPool = state.ossPool.slice(-200);
      persist(['ossPool']);
      notify();
      return incoming.length;
    },

    // 一张凭证服务一个 client_op_id；取走后即不再使用
    takeOssPolicy(nowValue) {
      this.pruneOssPolicies(nowValue);
      if (!state.ossPool.length) return null;
      const policy = state.ossPool.shift();
      persist(['ossPool']);
      notify();
      return policy;
    },

    // 按 couple + client_op_id 精确取用（offline 投递必须用对应前缀那张）
    takeOssPolicyFor(coupleId, opId, nowValue) {
      this.pruneOssPolicies(nowValue);
      const want = 'inbox/' + coupleId + '/' + opId + '/';
      const idx = state.ossPool.findIndex((p) => p && p.dir === want);
      if (idx < 0) return null;
      const policy = state.ossPool.splice(idx, 1)[0];
      persist(['ossPool']);
      notify();
      return policy;
    },

    // 投递失败时把凭证退回池里（同一次开机周期内还能重试）；过期的不回
    restoreOssPolicy(policy, nowValue) {
      if (!policy || !policy.dir || !policy.fields) return false;
      const at = typeof nowValue === 'number' ? nowValue : Date.now();
      if (!(Number(policy.expiresAt) > at)) return false;
      if (state.ossPool.some((p) => p && p.dir === policy.dir)) return false;
      state.ossPool.unshift(policy);
      persist(['ossPool']);
      notify();
      return true;
    },
  };
}

module.exports = { createOss };
