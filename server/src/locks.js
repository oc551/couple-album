// 同一情侣的写事务先锁 couples 行：changes.seq 的提交顺序与序号顺序一致，避免并发提交漏变更
async function lockCouple(conn, coupleId) {
  if (!coupleId) return;
  await conn.query('SELECT id FROM couples WHERE id=? FOR UPDATE', [coupleId]);
}

module.exports = { lockCouple };
