const test = require('node:test');
const assert = require('node:assert/strict');
const { buildApp } = require('../../server/src/app.js');

test('unexpected errors become generic 500 and logs never include secrets or raw db messages', async () => {
  const secret = 'openid-super-secret-123';
  const token = 'bearer-token-secret-456';
  const pool = {
    query: async () => {
      const e = new Error("Duplicate entry '" + secret + "' for key 'users.openid' near 'SELECT *'");
      e.code = 'ER_DUP_ENTRY';
      throw e;
    }
  };
  const logged = [];
  const orig = console.error;
  console.error = (...args) => logged.push(args.map(String).join(' '));
  let res;
  try {
    const app = buildApp({ pool });
    res = await app.inject({
      method: 'GET',
      url: '/api/v1/sync/changes?since=0',
      headers: { authorization: 'Bearer ' + token }
    });
    await app.close();
  } finally {
    console.error = orig;
  }
  assert.strictEqual(res.statusCode, 500);
  assert.deepEqual(res.json(), { error: 'internal' });
  assert.ok(!res.body.includes(secret), 'response must not leak mysql message');
  assert.ok(!res.body.includes('ER_DUP_ENTRY'));
  assert.ok(logged.length >= 1, 'unexpected errors must be logged');
  const text = logged.join('\n');
  assert.ok(!text.includes(secret), 'log must not include openid from mysql error');
  assert.ok(!text.includes(token), 'log must not include authorization token');
  assert.ok(!text.includes('SELECT *'), 'log must not include raw sql');
});

test('business errors with 4xx statusCode pass through as {error: message}', async () => {
  const app = buildApp({});
  app.get('/__test4xx', async () => {
    const e = new Error('teapot');
    e.statusCode = 418;
    throw e;
  });
  app.get('/__test400', async () => {
    const e = new Error('bad input');
    e.statusCode = 400;
    throw e;
  });
  const r1 = await app.inject({ method: 'GET', url: '/__test4xx' });
  assert.strictEqual(r1.statusCode, 418);
  assert.deepEqual(r1.json(), { error: 'teapot' });
  const r2 = await app.inject({ method: 'GET', url: '/__test400' });
  assert.strictEqual(r2.statusCode, 400);
  assert.deepEqual(r2.json(), { error: 'bad input' });
  await app.close();
});
