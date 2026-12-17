const test = require('node:test');
const assert = require('node:assert');
const { createRefreshGate } = require('../utils/frame-refresh.js');

const tick = () => new Promise((r) => setTimeout(r, 5));

test('canRun 为 false 时只置脏不刷新', () => {
  let runs = 0;
  let defers = 0;
  const gate = createRefreshGate({
    canRun: () => false,
    defer: () => { defers += 1; },
    run: () => { runs += 1; }
  });
  gate.request();
  assert.strictEqual(runs, 0);
  assert.strictEqual(defers, 1);
});

test('可见时同帧多次 request 合并为一次 run', async () => {
  let runs = 0;
  const gate = createRefreshGate({
    canRun: () => true,
    defer: () => {},
    run: () => { runs += 1; }
  });
  gate.request();
  gate.request();
  gate.request();
  assert.strictEqual(runs, 0);
  await tick();
  assert.strictEqual(runs, 1);
});

test('canFire 在延时后复查失败则置脏', async () => {
  let visible = true;
  let runs = 0;
  let defers = 0;
  const gate = createRefreshGate({
    canRun: () => visible,
    canFire: () => visible,
    defer: () => { defers += 1; },
    run: () => { runs += 1; }
  });
  gate.request();
  visible = false;
  await tick();
  assert.strictEqual(runs, 0);
  assert.strictEqual(defers, 1);
});

test('cancel 取消未触发的刷新，之后可再次 request', async () => {
  let runs = 0;
  const gate = createRefreshGate({
    canRun: () => true,
    defer: () => {},
    run: () => { runs += 1; }
  });
  gate.request();
  gate.cancel();
  await tick();
  assert.strictEqual(runs, 0);
  gate.request();
  await tick();
  assert.strictEqual(runs, 1);
});
