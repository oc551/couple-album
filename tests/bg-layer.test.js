const test = require('node:test');
const assert = require('node:assert');

const FALLBACK_MS = 1500;
const BG = '/theme/starry/backgrounds/opt/';

function withShims(fn) {
  const prevComponent = global.Component;
  const prevWx = global.wx;
  let cfg = null;
  global.Component = (c) => { cfg = c; };
  global.wx = { getWindowInfo: () => ({ windowWidth: 390, windowHeight: 844 }) };
  try {
    delete require.cache[require.resolve('../components/bg-layer/bg-layer.js')];
    require('../components/bg-layer/bg-layer.js');
    cfg.__instances = [];
    return fn(cfg);
  } finally {
    const list = cfg && cfg.__instances ? cfg.__instances : [];
    list.forEach((inst) => {
      if (cfg && cfg.lifetimes && typeof cfg.lifetimes.detached === 'function') cfg.lifetimes.detached.call(inst);
    });
    global.Component = prevComponent;
    global.wx = prevWx;
  }
}

function make(cfg) {
  const inst = {
    data: Object.assign({}, cfg.data),
    setData(patch) { Object.assign(this.data, patch); }
  };
  Object.keys(cfg.methods).forEach((k) => { inst[k] = cfg.methods[k].bind(inst); });
  if (cfg.__instances) cfg.__instances.push(inst);
  return inst;
}

function load(inst, src, detail) {
  inst.onMainLoad({
    detail: detail || { width: 1600, height: 3464 },
    currentTarget: { dataset: { src: src } }
  });
}

function fail(inst, src) {
  inst.onMainError({ currentTarget: { dataset: { src: src } } });
}

test('逐图配置：bg-01 铺满且焦点偏下，bg-04 完整显示居中', () => withShims((cfg) => {
  const a = make(cfg);
  cfg.properties.src.observer.call(a, '/theme/starry/backgrounds/opt/bg-01.jpg');
  assert.strictEqual(a.data.mainSize, 'cover');
  assert.strictEqual(a.data.mainPos, '50% 62%');
  assert.strictEqual(a.data.blurSrc, '/theme/starry/backgrounds/opt/bg-01-blur.jpg');
  const b = make(cfg);
  cfg.properties.src.observer.call(b, '/theme/starry/backgrounds/opt/bg-04.jpg');
  assert.strictEqual(b.data.mainSize, 'contain');
  assert.strictEqual(b.data.mainPos, '50% 50%');
}));

test('未配置图走 bindload + auto 阈值，窗口变化后重算', () => withShims((cfg) => {
  const inst = make(cfg);
  cfg.properties.src.observer.call(inst, '/custom/wide.png');
  assert.strictEqual(inst.data.mainSize, 'cover', '未知尺寸先保底铺满');
  inst.onMainLoad({ detail: { width: 1920, height: 905 } });
  assert.strictEqual(inst.data.mainSize, 'contain', '竖屏宽图 auto 完整显示');
  assert.strictEqual(inst.data.mainPos, '50% 50%');
  global.wx.getWindowInfo = () => ({ windowWidth: 1180, windowHeight: 820 });
  inst.applyFit();
  assert.strictEqual(inst.data.mainSize, 'cover', '横屏同图变近比例，重算为铺满');
}));

test('主图默认未就绪，探针加载后淡入，切 src 重置并忽略旧事件', () => withShims((cfg) => {
  const inst = make(cfg);
  const srcA = BG + 'bg-01.jpg';
  cfg.properties.src.observer.call(inst, srcA);
  assert.strictEqual(inst.data.mainReady, false);
  assert.strictEqual(inst.data.mainSize, 'cover');
  assert.strictEqual(inst.data.mainPos, '50% 62%');
  assert.strictEqual(inst.data.blurSrc, BG + 'bg-01-blur.jpg');
  load(inst, srcA, { width: 1600, height: 3464 });
  assert.strictEqual(inst.data.mainReady, true, 'onLoad 后应淡入主图');
  assert.strictEqual(inst.data.mainSize, 'cover', '探针尺寸不得覆盖逐图配置');
  assert.strictEqual(inst.data.mainPos, '50% 62%');
  const srcB = BG + 'bg-04.jpg';
  cfg.properties.src.observer.call(inst, srcB);
  assert.strictEqual(inst.data.mainReady, false, '切 src 必须重置为 blur 兜底');
  assert.strictEqual(inst.data.mainSize, 'contain');
  load(inst, srcA, { width: 1600, height: 3464 });
  assert.strictEqual(inst.data.mainReady, false, '旧 src 的延迟 load 事件不得点亮新图');
  load(inst, srcB, { width: 1920, height: 905 });
  assert.strictEqual(inst.data.mainReady, true);
  assert.strictEqual(inst.data.mainSize, 'contain');
}));

test('加载失败保持 blur 兜底且不揭示主图，切 src 后恢复', () => withShims((cfg) => {
  const inst = make(cfg);
  const srcA = BG + 'bg-03.jpg';
  cfg.properties.src.observer.call(inst, srcA);
  fail(inst, srcA);
  assert.strictEqual(inst.data.mainReady, false);
  assert.strictEqual(inst.data.blurSrc, BG + 'bg-03-blur.jpg');
  const srcB = BG + 'bg-02.png';
  cfg.properties.src.observer.call(inst, srcB);
  assert.strictEqual(inst.data.blurSrc, BG + 'bg-02-blur.jpg');
  assert.strictEqual(inst.data.mainReady, false);
  load(inst, srcB, { width: 1080, height: 1920 });
  assert.strictEqual(inst.data.mainReady, true);
}));

test('探针无事件时超时兜底揭示主图，切 src 取消旧计时器', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  withShims((cfg) => {
    const a = make(cfg);
    cfg.properties.src.observer.call(a, BG + 'bg-01.jpg');
    assert.strictEqual(a.data.mainReady, false);
    t.mock.timers.tick(FALLBACK_MS - 1);
    assert.strictEqual(a.data.mainReady, false);
    t.mock.timers.tick(1);
    assert.strictEqual(a.data.mainReady, true, '超时后必须恢复显示主图，不得长期透明');

    const b = make(cfg);
    cfg.properties.src.observer.call(b, BG + 'bg-01.jpg');
    t.mock.timers.tick(1000);
    cfg.properties.src.observer.call(b, BG + 'bg-04.jpg');
    t.mock.timers.tick(1000);
    assert.strictEqual(b.data.mainReady, false, '旧 src 的兜底计时器不得提前揭示新 src');
    t.mock.timers.tick(FALLBACK_MS);
    assert.strictEqual(b.data.mainReady, true);
  });
});

test('失败后兜底计时器已取消，超时也不会揭示主图', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  withShims((cfg) => {
    const inst = make(cfg);
    const src = BG + 'bg-03.jpg';
    cfg.properties.src.observer.call(inst, src);
    fail(inst, src);
    t.mock.timers.tick(FALLBACK_MS + 100);
    assert.strictEqual(inst.data.mainReady, false, '失败后只能显示 blur 兜底');
  });
});

test('短屏与平板保持逐图 fit/focus，resize 与同值重设不重置已加载状态', () => withShims((cfg) => {
  global.wx.getWindowInfo = () => ({ windowWidth: 360, windowHeight: 560 });
  const a = make(cfg);
  const srcA = BG + 'bg-01.jpg';
  cfg.properties.src.observer.call(a, srcA);
  assert.strictEqual(a.data.mainSize, 'cover');
  assert.strictEqual(a.data.mainPos, '50% 62%');
  load(a, srcA);
  global.wx.getWindowInfo = () => ({ windowWidth: 834, windowHeight: 1210 });
  a.applyFit();
  assert.strictEqual(a.data.mainSize, 'cover');
  assert.strictEqual(a.data.mainPos, '50% 62%');
  assert.strictEqual(a.data.mainReady, true, 'resize 重算不得重置渐显状态');
  cfg.properties.src.observer.call(a, srcA);
  assert.strictEqual(a.data.mainReady, true, '同 src 重设不应把主图藏回 blur');

  const b = make(cfg);
  const srcContain = BG + 'bg-04.jpg';
  cfg.properties.src.observer.call(b, srcContain);
  assert.strictEqual(b.data.mainSize, 'contain');
  assert.strictEqual(b.data.mainPos, '50% 50%');
  load(b, srcContain);
  assert.strictEqual(b.data.mainReady, true);
  assert.strictEqual(b.data.blurSrc, BG + 'bg-04-blur.jpg');
}));

test('未知背景加载后按探针尺寸做 auto 适配，旧调用方式仍兼容', () => withShims((cfg) => {
  const a = make(cfg);
  const custom = '/custom/wide.png';
  cfg.properties.src.observer.call(a, custom);
  assert.strictEqual(a.data.mainReady, false);
  assert.strictEqual(a.data.mainSize, 'cover');
  load(a, custom, { width: 1920, height: 905 });
  assert.strictEqual(a.data.mainSize, 'contain');
  assert.strictEqual(a.data.mainPos, '50% 50%');
  assert.strictEqual(a.data.mainReady, true);

  const b = make(cfg);
  cfg.properties.src.observer.call(b, '/custom/tall.jpg');
  b.onMainLoad({ detail: { width: 1080, height: 3000 } });
  assert.strictEqual(b.data.mainReady, true, '无 currentTarget 的旧调用仍应点亮主图');
  assert.strictEqual(b.data.mainSize, 'cover', '手机竖屏下 1.28 失配度仍铺满');
}));

test('observer 未先触发时 attached 补算样式，探针事件仍可点亮主图', () => withShims((cfg) => {
  const a = make(cfg);
  a.data.src = BG + 'bg-06.jpg';
  cfg.lifetimes.attached.call(a);
  assert.strictEqual(a.data.blurSrc, BG + 'bg-06-blur.jpg');
  assert.strictEqual(a.data.mainSize, 'cover');
  assert.strictEqual(a.data.mainPos, '50% 45%');
  assert.strictEqual(a.data.mainReady, false);
  load(a, BG + 'bg-06.jpg');
  assert.strictEqual(a.data.mainReady, true);

  const b = make(cfg);
  b.data.src = BG + 'bg-07.jpg';
  b.onMainLoad({ currentTarget: { dataset: { src: BG + 'bg-07.jpg' } } });
  assert.strictEqual(b.data.mainReady, true, '缺少 observer 记录时用事件 src 判定就绪');
}));
