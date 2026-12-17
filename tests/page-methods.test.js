const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

const CASES = [
  ['pages/bind/bind.js', 'pages/bind/bind.wxml'],
  ['pages/book/book.js', 'pages/book/book.wxml'],
  ['pages/footprint/footprint.js', 'pages/footprint/footprint.wxml'],
  ['pages/gallery/gallery.js', 'pages/gallery/gallery.wxml'],
  ['pages/rope/rope.js', 'pages/rope/rope.wxml'],
  ['pages/us/us.js', 'pages/us/us.wxml'],
  ['components/bg-layer/bg-layer.js', 'components/bg-layer/bg-layer.wxml'],
  ['components/bg-switcher/bg-switcher.js', 'components/bg-switcher/bg-switcher.wxml'],
  ['components/lightbox/lightbox.js', 'components/lightbox/lightbox.wxml'],
  ['components/mode-switcher/mode-switcher.js', 'components/mode-switcher/mode-switcher.wxml'],
  ['components/sync-banner/sync-banner.js', 'components/sync-banner/sync-banner.wxml'],
  ['components/undo-toast/undo-toast.js', 'components/undo-toast/undo-toast.wxml'],
  ['components/upload-sheet/upload-sheet.js', 'components/upload-sheet/upload-sheet.wxml']
];

function loadConfig(relJs) {
  const prevPage = global.Page;
  const prevComponent = global.Component;
  const prevBehavior = global.Behavior;
  const prevGetApp = global.getApp;
  let captured = null;
  global.Page = (cfg) => { captured = { kind: 'page', cfg: cfg }; };
  global.Component = (cfg) => { captured = { kind: 'component', cfg: cfg }; };
  global.Behavior = (cfg) => cfg;
  global.getApp = () => ({ globalData: {} });
  try {
    delete require.cache[require.resolve(path.join(ROOT, relJs))];
    require(path.join(ROOT, relJs));
  } finally {
    global.Page = prevPage;
    global.Component = prevComponent;
    global.Behavior = prevBehavior;
    global.getApp = prevGetApp;
  }
  assert.ok(captured, '未注册 Page/Component: ' + relJs);
  return captured;
}

function bindingNames(relWxml) {
  const text = fs.readFileSync(path.join(ROOT, relWxml), 'utf8');
  const names = new Set();
  const re = /(?<![-\w])(?:capture-)?(?:mut-)?(?:bind|catch)[\w:-]*\s*=\s*"([A-Za-z_$][\w$]*)"/g;
  let m;
  while ((m = re.exec(text))) names.add(m[1]);
  return names;
}

const NO_EVENT_FILES = new Set(['components/bg-layer/bg-layer.wxml']);

test('全部 WXML 事件绑定都能在注册配置中找到方法', () => {
  for (const pair of CASES) {
    const relJs = pair[0];
    const relWxml = pair[1];
    const captured = loadConfig(relJs);
    const scope = captured.kind === 'component' ? captured.cfg.methods || {} : captured.cfg;
    const names = bindingNames(relWxml);
    if (!NO_EVENT_FILES.has(relWxml)) {
      assert.ok(names.size > 0, relWxml + ' 未解析到任何事件绑定（提取器失效或绑定被清空）');
    }
    const missing = [];
    names.forEach((name) => {
      if (typeof scope[name] !== 'function') missing.push(name);
    });
    assert.deepStrictEqual(missing, [], relJs + ' 缺少方法: ' + missing.join(', '));
  }
});

const FLIP_METHODS = ['flipTo', 'beginFlip', 'onTouchStart', 'onTouchEnd', 'onLeafStart', 'onLeafMove', 'onLeafEnd', 'onLeafCancel', 'onPageStart', 'onPageMove', 'onPageEnd', 'onPageCancel', 'onCoverStart', 'onCoverMove', 'onCoverEnd', 'onCoverCancel', 'onCardStart', 'onCardMove', 'onCardEnd', 'onCardCancel', 'onStageCancel', '_cancelGesture', '_clearPaintTimer', 'queueFlipPaint', 'paintNow', '_settle', '_tickFlip', '_paintFlip', '_ensurePaintShared', '_bindPaint', '_unbindPaint', '_writePaint', '_fallbackPaint', '_commitCross', '_commitPage', '_finishFlip', '_stopFlip', '_shadowStyle', '_signedAngle', '_followStyle'];

test('book flip-handlers 工厂包含全部迁移方法', () => {
  const { createFlipHandlers } = require('../pages/book/flip-handlers.js');
  const keys = Object.keys(createFlipHandlers());
  const missing = FLIP_METHODS.filter((n) => keys.indexOf(n) < 0);
  assert.deepStrictEqual(missing, []);
});

const DRAG_METHODS = ['onTrackStart', 'onClipTouchStart', 'onPageTouchMove', 'panVelocity', 'dragVelocity', 'measureTrash', 'sceneStyles', 'queueSway', 'tickMotion', 'releasePan', 'finishDrag', 'resetDrag', 'stopScene', 'onPageTouchEnd', 'onPageTouchCancel', '_syncOffset', '_ensureSceneShared', '_bindTrack', '_bindDrag', '_unbindDrag', '_writeDragPaint', '_writeOffset', '_flushSceneOffset', '_fallbackScene', '_fallbackDrag', '_dragFrameData'];

test('rope drag-handlers 工厂包含全部迁移方法', () => {
  const { createDragHandlers } = require('../pages/rope/drag-handlers.js');
  const keys = Object.keys(createDragHandlers());
  const missing = DRAG_METHODS.filter((n) => keys.indexOf(n) < 0);
  assert.deepStrictEqual(missing, []);
});

const LIGHTBOX_GESTURES = ['ensureCurrentComp', 'onSwiper', 'pauseVideo', 'onVideoPlay', 'onVideoPause', 'onMediaTap', 'onZoom', 'onZoomEnd', 'flipStyle', 'startEntry', 'resetEntry', 'runFlip', 'tickFlip'];
const LIGHTBOX_ACTIONS = ['like', 'favorite', 'toggleComments', 'onCommentInput', 'sendComment', 'delComment', 'toggleMeta', 'pickPlace', 'onDraft', 'saveMeta', 'onTagInput', 'addTag', 'removeTag', 'save', 'remove'];

test('lightbox 手势/动作工厂包含全部迁移方法', () => {
  const { createLightboxGestures } = require('../components/lightbox/lightbox-gestures.js');
  const { createLightboxActions } = require('../components/lightbox/lightbox-actions.js');
  const gestureKeys = Object.keys(createLightboxGestures());
  const actionKeys = Object.keys(createLightboxActions());
  assert.deepStrictEqual(LIGHTBOX_GESTURES.filter((n) => gestureKeys.indexOf(n) < 0), []);
  assert.deepStrictEqual(LIGHTBOX_ACTIONS.filter((n) => actionKeys.indexOf(n) < 0), []);
});
