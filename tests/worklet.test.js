const test = require('node:test');
const assert = require('node:assert/strict');
const { createWorklet } = require('../utils/worklet.js');

function fakeRuntime() {
  return {
    getDeviceInfo() {
      return { platform: 'ios' };
    },
    worklet: {
      shared(value) {
        return { value: value };
      }
    }
  };
}

function fakeInstance(options) {
  const opts = options || {};
  const calls = [];
  return {
    calls: calls,
    applyAnimatedStyle(selector, updater, config, callback) {
      calls.push({ kind: 'apply', selector: selector, updater: updater, config: config });
      if (opts.throwApply) throw new Error('apply failed');
      if (callback) callback(opts.noStyleId ? {} : { styleId: calls.length });
    },
    clearAnimatedStyle(selector, styleIds) {
      calls.push({ kind: 'clear', selector: selector, styleIds: styleIds });
    }
  };
}

test('worklet adapter is unavailable without runtime, instance or with reduceMotion', () => {
  assert.equal(createWorklet({}).available(), false);
  assert.equal(createWorklet({ runtime: fakeRuntime() }).available(), false);
  assert.equal(createWorklet({ instance: fakeInstance() }).available(), false);
  const reduced = createWorklet({ runtime: fakeRuntime(), instance: fakeInstance(), reduceMotion: true });
  assert.equal(reduced.available(), false);
  assert.equal(reduced.shared(0), null);
  assert.equal(reduced.bind('#x', function () { return {}; }), null);
});

test('shared and bind use the runtime and pass the documented config', () => {
  const runtime = fakeRuntime();
  const instance = fakeInstance();
  const wl = createWorklet({ runtime: runtime, instance: instance });
  assert.equal(wl.available(), true);
  const value = wl.shared(3);
  assert.equal(value.value, 3);
  assert.equal(wl.set(value, 9), true);
  assert.equal(value.value, 9);
  const handle = wl.bind('#box', function updater() { return { opacity: 1 }; });
  assert.deepEqual(handle, { selector: '#box', styleId: 1 });
  assert.equal(instance.calls[0].kind, 'apply');
  assert.equal(instance.calls[0].selector, '#box');
  assert.deepEqual(instance.calls[0].config, { immediate: true, flush: 'async' });
});

test('bind and shared failure arms return null and do not throw', () => {
  const thrown = createWorklet({ runtime: fakeRuntime(), instance: fakeInstance({ throwApply: true }) });
  assert.equal(thrown.bind('#x', function () { return {}; }), null);
  const missing = createWorklet({ runtime: fakeRuntime(), instance: fakeInstance({ noStyleId: true }) });
  assert.equal(missing.bind('#x', function () { return {}; }), null);
  assert.equal(thrown.bind('', function () { return {}; }), null);
  assert.equal(thrown.bind('#x', null), null);
  const brokenRuntime = {
    worklet: {
      shared() {
        throw new Error('shared failed');
      }
    }
  };
  const broken = createWorklet({ runtime: brokenRuntime, instance: fakeInstance() });
  assert.equal(broken.shared(0), null);
  assert.equal(broken.available(), false);
});

test('only phone platforms enable the fast path; devtools/pc stay legacy', () => {
  ['devtools', 'windows', 'mac', 'ohos'].forEach((platform) => {
    const wl = createWorklet({ runtime: fakeRuntime(), instance: fakeInstance(), platform: platform });
    assert.equal(wl.available(), false, platform + ' must stay on legacy');
    assert.equal(wl.shared(0), null);
    assert.equal(wl.bind('#x', function () { return {}; }), null);
  });
  ['devtools', 'windows', 'mac'].forEach((platform) => {
    const runtime = fakeRuntime();
    runtime.getDeviceInfo = function () { return { platform: platform }; };
    assert.equal(createWorklet({ runtime: runtime, instance: fakeInstance() }).available(), false);
  });
  for (const platform of ['ios', 'android']) {
    const runtime = fakeRuntime();
    runtime.getDeviceInfo = function () { return { platform: platform }; };
    assert.equal(createWorklet({ runtime: runtime, instance: fakeInstance() }).available(), true, platform + ' must enable');
  }
  const missing = fakeRuntime();
  delete missing.getDeviceInfo;
  assert.equal(createWorklet({ runtime: missing, instance: fakeInstance() }).available(), false);
  const brokenInfo = fakeRuntime();
  brokenInfo.getDeviceInfo = function () { throw new Error('no device info'); };
  assert.equal(createWorklet({ runtime: brokenInfo, instance: fakeInstance() }).available(), false);
});

test('enabled false freezes the fast path even on phones', () => {
  const frozen = createWorklet({ runtime: fakeRuntime(), instance: fakeInstance(), enabled: false });
  assert.equal(frozen.available(), false);
  assert.equal(frozen.shared(0), null);
  assert.equal(frozen.bind('#x', function () { return {}; }), null);
  const explicit = createWorklet({ runtime: fakeRuntime(), instance: fakeInstance(), enabled: true });
  assert.equal(explicit.available(), true);
});

test('dispose clears every recorded style id', () => {
  const instance = fakeInstance();
  const wl = createWorklet({ runtime: fakeRuntime(), instance: instance });
  wl.bind('#a', function () { return {}; });
  wl.bind('#b', function () { return {}; });
  wl.dispose();
  const clears = instance.calls.filter(function (call) { return call.kind === 'clear'; });
  assert.deepEqual(clears, [
    { kind: 'clear', selector: '#a', styleIds: [1] },
    { kind: 'clear', selector: '#b', styleIds: [2] }
  ]);
});
