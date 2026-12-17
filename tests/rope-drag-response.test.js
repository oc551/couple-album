const test = require('node:test');
const assert = require('node:assert/strict');
const { createDragHandlers } = require('../pages/rope/drag-handlers.js');

function makeDirPage() {
  const patches = [];
  const clock = {
    starts: 0,
    cancels: 0,
    start() { this.starts += 1; },
    cancel() { this.cancels += 1; },
    isRunning: () => false
  };
  const page = Object.assign({}, createDragHandlers(), {
    data: {
      clips: [{ id: 'a', left: 100, top: 40, swayFactor: 1 }],
      drag: { id: null, x: 0, y: 0, left: 0, top: 0, active: false, moved: false },
      dragItem: { tilt: 0, title: '', count: 0, cover: '', coverId: null, coverMedia: 'image' },
      trashActive: false,
      offset: 0,
      maxOffset: -100,
      reduceMotion: false,
      useWorklet: false,
      dragWorklet: false,
      trackW: 500
    },
    _layout: { unit: 0.5 },
    _clock: clock,
    _sceneShared: null,
    _useWorkletNow: false,
    _dragWorkletNow: false,
    _dragVisible: false,
    _sceneOffset: 0,
    _sway: 0,
    _lastSway: 0,
    panning: false,
    _pan: null,
    _panInertia: null,
    _swaySpring: null,
    ropeRect: { left: 0, top: 100, right: 390, bottom: 400, width: 390, height: 300 },
    ropeG: { albumW: 88, slot: 118, trackW: 500, tMin: 0.07, tMax: 0.93 },
    trashRect: { left: 100, top: 700, width: 190, height: 40 },
    windowWidth: 390,
    windowHeight: 844,
    layout: { albumW: 88, trackW: 500, winW: 390 },
    store: { albumById: () => null, setAlbumOrder: () => {}, snapshot: () => ({ meta: { sound: false } }) },
    setData(patch, cb) {
      patches.push(patch);
      Object.assign(this.data, patch);
      if (cb) cb();
    }
  });
  return { page, patches, clock };
}

function withStubWx(fn) {
  const prev = globalThis.wx;
  globalThis.wx = {
    nextTick(cb) { cb(); },
    createSelectorQuery() {
      return {
        select() { return this; },
        boundingClientRect() { return this; },
        exec() { return this; }
      };
    }
  };
  try {
    return fn();
  } finally {
    if (prev === undefined) delete globalThis.wx;
    else globalThis.wx = prev;
  }
}

async function withStubWxAsync(fn) {
  const prev = globalThis.wx;
  globalThis.wx = {
    nextTick(cb) { cb(); },
    createSelectorQuery() {
      return {
        select() { return this; },
        boundingClientRect() { return this; },
        exec() { return this; }
      };
    }
  };
  try {
    return await fn();
  } finally {
    if (prev === undefined) delete globalThis.wx;
    else globalThis.wx = prev;
  }
}

function driveFinishing(page) {
  let frames = 0;
  while (page._drag && frames < 500) {
    page.tickMotion(16);
    frames++;
  }
  return frames;
}

test('legacy rope drag paints on the touchmove turn instead of waiting for a clock tick', () => {
  withStubWx(() => {
    const { page, patches, clock } = makeDirPage();
    page.onClipTouchStart({ currentTarget: { dataset: { id: 'a' } }, touches: [{ clientX: 120, clientY: 160 }] });
    patches.length = 0;
    const startsBefore = clock.starts;
    page.onPageTouchMove({ touches: [{ clientX: 150, clientY: 160 }] });
    assert.equal(clock.starts, startsBefore, 'legacy drag follow must not wait for a clock tick');
    assert.ok(patches.length >= 1, 'touchmove must emit a drag frame synchronously');
    const patch = patches[patches.length - 1];
    assert.equal(patch.drag.moved, true, 'drag crosses slop on the same event turn');
    assert.ok(patch.dragStyle && /rotate/.test(patch.dragStyle), 'tilt style is emitted immediately');
    page._drag = null;
  });
});

test('legacy rope pan paints immediately and does not spin the clock per touchmove', () => {
  withStubWx(() => {
    const { page, patches, clock } = makeDirPage();
    page.onTrackStart({ touches: [{ clientX: 300, clientY: 180 }] });
    assert.equal(clock.starts, 0, 'touchstart must not schedule a pre-paint tick');
    patches.length = 0;
    page.onPageTouchMove({ touches: [{ clientX: 280, clientY: 180 }] });
    assert.equal(clock.starts, 0, 'legacy pan follow must not wait for a clock tick');
    const panPatch = patches[patches.length - 1];
    assert.ok(panPatch && panPatch.offset < 0, 'pan offset updates synchronously');
    assert.ok(panPatch.clipStyles && panPatch.clipStyles.a, 'depth styles update with the same frame');
    page.panning = false;
    page._pan = null;
  });
});

test('a sub-slop touchmove does not emit an identity drag frame', () => {
  withStubWx(() => {
    const { page, patches } = makeDirPage();
    page.onClipTouchStart({ currentTarget: { dataset: { id: 'a' } }, touches: [{ clientX: 120, clientY: 160 }] });
    patches.length = 0;
    page.onPageTouchMove({ touches: [{ clientX: 122, clientY: 161 }] });
    assert.equal(patches.length, 0, 'moves under the 6px slop must stay silent');
    page._drag = null;
  });
});

test('a finishing rope drag yields to a new clip touch immediately', () => {
  withStubWx(() => {
    const { page } = makeDirPage();
    page.onClipTouchStart({ currentTarget: { dataset: { id: 'a' } }, touches: [{ clientX: 120, clientY: 160 }] });
    page.onPageTouchMove({ touches: [{ clientX: 140, clientY: 170 }] });
    assert.equal(page._drag.moved, true);
    page.finishDrag(true);
    assert.equal(page._drag.finishing, true, 'drop should start returning');
    const oldDrag = page._drag;
    page.onClipTouchStart({ currentTarget: { dataset: { id: 'a' } }, touches: [{ clientX: 150, clientY: 165 }] });
    assert.ok(page._drag, 'new clip touch must create a fresh drag');
    assert.notEqual(page._drag, oldDrag, 'finishing drag must be replaced instead of swallowing the touch');
    assert.equal(page._drag.finishing, false);
    assert.equal(page._drag.startX, 150);
    assert.equal(page.data.drag.active, true);
    assert.equal(page.data.drag.x, 150);
    assert.equal(page.data.drag.moved, false);
    page.stopScene();
  });
});

test('a new track touch during drag finishing starts panning immediately', () => {
  withStubWx(() => {
    const { page } = makeDirPage();
    page.onClipTouchStart({ currentTarget: { dataset: { id: 'a' } }, touches: [{ clientX: 120, clientY: 160 }] });
    page.onPageTouchMove({ touches: [{ clientX: 140, clientY: 170 }] });
    page.finishDrag(false);
    assert.equal(page._drag.finishing, true);
    page.onTrackStart({ touches: [{ clientX: 300, clientY: 180 }] });
    assert.equal(page._drag, null, 'finishing drag must be cleared on takeover');
    assert.equal(page.panning, true, 'new pan must start immediately');
    assert.ok(page._pan && page._pan.startX === 300);
    assert.equal(page.data.drag.active, false);
    assert.equal(page.data.drag.id, null);
    assert.equal(page.data.trashActive, false);
    page.stopScene();
  });
});

test('touchcancel returns the drag with the short critical preset instead of ropeReturn', () => {
  withStubWx(() => {
    const quick = makeDirPage().page;
    quick.onClipTouchStart({ currentTarget: { dataset: { id: 'a' } }, touches: [{ clientX: 120, clientY: 160 }] });
    const prevNow = Date.now;
    const frozen = prevNow();
    let beforeCancel;
    Date.now = () => frozen;
    try {
      quick.onPageTouchMove({ touches: [{ clientX: 140, clientY: 170 }] });
      quick.onPageTouchMove({ touches: [{ clientX: 142, clientY: 170 }] });
      assert.ok(quick._moveFlushTimer, 'second move inside 10ms schedules a trailing flush');
      beforeCancel = quick._drag.left;
      quick.onPageTouchCancel();
    } finally {
      Date.now = prevNow;
    }
    assert.equal(quick._moveFlushTimer, null, 'touchcancel must clear the pending flush timer');
    assert.ok(quick._drag && quick._drag.finishing, 'touchcancel must start the return spring');
    assert.equal(quick._drag.finishPreset, 'ropeCancel');
    assert.equal(quick._drag.springX.getState().value, beforeCancel, 'return must start from the live drag position');
    assert.equal(quick._drag.springX.getState().target, 206, 'return must target the resting card left edge');
    const quickFrames = driveFinishing(quick);
    assert.ok(quick._drag === null);
    assert.equal(quick.data.drag.active, false);
    assert.ok(quickFrames > 3 && quickFrames < 30, 'cancel return must be a short bounce, got ' + quickFrames + ' frames');

    const normal = makeDirPage().page;
    normal.onClipTouchStart({ currentTarget: { dataset: { id: 'a' } }, touches: [{ clientX: 120, clientY: 160 }] });
    normal.onPageTouchMove({ touches: [{ clientX: 140, clientY: 170 }] });
    normal.finishDrag(false);
    assert.equal(normal._drag.finishing, true);
    assert.equal(normal._drag.finishPreset, 'ropeReturn');
    const normalFrames = driveFinishing(normal);
    assert.ok(quickFrames < normalFrames * 0.6, 'cancel must be markedly shorter than ropeReturn, got ' + quickFrames + ' vs ' + normalFrames);
    assert.ok(normalFrames > 10, 'ropeReturn must keep its long critical return');
  });
});

test('legacy rope drag coalesces a burst of touchmoves into one leading and one trailing frame', async () => {
  await withStubWxAsync(async () => {
    const { page, patches } = makeDirPage();
    page.onClipTouchStart({ currentTarget: { dataset: { id: 'a' } }, touches: [{ clientX: 120, clientY: 160 }] });
    patches.length = 0;
    const prevNow = Date.now;
    const frozen = prevNow();
    Date.now = () => frozen;
    try {
      for (let i = 0; i < 8; i++) {
        page.onPageTouchMove({ touches: [{ clientX: 130 + i * 5, clientY: 170 }] });
      }
    } finally {
      Date.now = prevNow;
    }
    assert.equal(patches.length, 1, 'burst of moves must emit only the leading frame synchronously');
    assert.equal(patches[0].drag.moved, true);
    assert.ok(patches[0].dragStyle && /rotate/.test(patches[0].dragStyle));
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(patches.length, 2, 'burst must collapse into one trailing frame');
    const trailing = patches[patches.length - 1];
    assert.equal(trailing.drag.x, 165);
    assert.equal(trailing.drag.y, 170);
    assert.notEqual(trailing.dragStyle, patches[0].dragStyle, 'trailing frame must carry the latest tilt');
    assert.equal(page._moveFlushTimer, null);
    page.stopScene();
  });
});

test('legacy rope pan coalesces a burst of touchmoves and keeps the live offset for release', async () => {
  await withStubWxAsync(async () => {
    const { page, patches } = makeDirPage();
    page.onTrackStart({ touches: [{ clientX: 300, clientY: 180 }] });
    patches.length = 0;
    const prevNow = Date.now;
    const frozen = prevNow();
    Date.now = () => frozen;
    try {
      for (let i = 1; i <= 8; i++) {
        page.onPageTouchMove({ touches: [{ clientX: 300 - i * 2, clientY: 180 }] });
      }
    } finally {
      Date.now = prevNow;
    }
    assert.equal(patches.length, 1, 'burst must emit only the leading pan frame synchronously');
    assert.equal(patches[0].offset, -2);
    assert.ok(patches[0].clipStyles && patches[0].clipStyles.a, 'leading frame must include depth styles');
    assert.equal(page._sceneOffset, -16, 'live offset must track the latest pan without waiting for a frame');
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(patches.length, 2, 'burst must collapse into one trailing pan frame');
    const trailing = patches[patches.length - 1];
    assert.equal(trailing.offset, -16);
    assert.equal(trailing.clipStyles.a, page.sceneStyles(page.data.clips, -16, false).a);
    assert.equal(page._moveFlushTimer, null);
    page.stopScene();
  });
});

test('stopping the scene or resetting a drag cancels pending legacy move flushes', async () => {
  await withStubWxAsync(async () => {
    const prevNow = Date.now;
    const pan = makeDirPage();
    const panFrozen = prevNow();
    let panCount;
    Date.now = () => panFrozen;
    try {
      pan.page.onTrackStart({ touches: [{ clientX: 300, clientY: 180 }] });
      pan.patches.length = 0;
      pan.page.onPageTouchMove({ touches: [{ clientX: 299, clientY: 180 }] });
      pan.page.onPageTouchMove({ touches: [{ clientX: 298, clientY: 180 }] });
    } finally {
      Date.now = prevNow;
    }
    assert.ok(pan.page._moveFlushTimer, 'second pan move inside 10ms schedules a trailing flush');
    pan.page.stopScene();
    assert.equal(pan.page._moveFlushTimer, null, 'stopScene must clear the trailing flush timer');
    panCount = pan.patches.length;
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(pan.patches.length, panCount, 'no pan frame may fire after stopScene');

    const drag = makeDirPage();
    const dragFrozen = prevNow();
    let dragCount;
    Date.now = () => dragFrozen;
    try {
      drag.page.onClipTouchStart({ currentTarget: { dataset: { id: 'a' } }, touches: [{ clientX: 120, clientY: 160 }] });
      drag.patches.length = 0;
      drag.page.onPageTouchMove({ touches: [{ clientX: 130, clientY: 170 }] });
      drag.page.onPageTouchMove({ touches: [{ clientX: 135, clientY: 170 }] });
    } finally {
      Date.now = prevNow;
    }
    assert.ok(drag.page._moveFlushTimer, 'second drag move inside 10ms schedules a trailing flush');
    drag.page.resetDrag();
    assert.equal(drag.page._moveFlushTimer, null, 'resetDrag must clear the trailing flush timer');
    dragCount = drag.patches.length;
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(drag.patches.length, dragCount, 'no drag frame may fire after resetDrag');
  });
});

test('dragging near a viewport edge auto-pans the rope and updates the drop hint', () => {
  withStubWx(() => {
    const { page } = makeDirPage();
    page.onClipTouchStart({ currentTarget: { dataset: { id: 'a' } }, touches: [{ clientX: 120, clientY: 160 }] });
    page.onPageTouchMove({ touches: [{ clientX: 380, clientY: 160 }] });
    page._cancelMoveFlush();
    assert.ok(page.data.dropHint && page.data.dropHint.left > 0, 'drop hint appears while over the rope');
    const hintBefore = page.data.dropHint.left;
    const offsetBefore = page.data.offset;
    page.tickMotion(16);
    assert.ok(page.data.offset < offsetBefore, 'right-edge drag must scroll the rope left');
    assert.ok(page._sceneOffset < 0, 'live scene offset carries the edge pan');
    assert.notEqual(page.data.dropHint.left, hintBefore, 'drop hint follows the moving rope');
    page.stopScene();
  });
});

test('a drag outside the rope band hides the drop hint', () => {
  withStubWx(() => {
    const { page } = makeDirPage();
    page.onClipTouchStart({ currentTarget: { dataset: { id: 'a' } }, touches: [{ clientX: 120, clientY: 160 }] });
    page.onPageTouchMove({ touches: [{ clientX: 150, clientY: 620 }] });
    page._cancelMoveFlush();
    assert.equal(page.data.dropHint, null, 'no target marker when the card cannot land on the rope');
    page.stopScene();
  });
});

test('dropping in the same order does not enqueue a redundant album update', () => {
  withStubWx(() => {
    const { page } = makeDirPage();
    let updates = 0;
    page.store = Object.assign({}, page.store, {
      albumById: () => ({ id: 'a', order: 0.5 }),
      setAlbumOrder: () => { updates += 1; },
      snapshot: () => ({ meta: { sound: false } })
    });
    page.onClipTouchStart({ currentTarget: { dataset: { id: 'a' } }, touches: [{ clientX: 120, clientY: 160 }] });
    page._drag.left = 206;
    page._drag.top = 140;
    page._drag.moved = true;
    page.finishDrag(true);
    assert.strictEqual(updates, 0, 'same order must not write store/outbox');
    page.stopScene();
  });
});

test('dropping at a new order writes once and aligns the card spring with the clip left edge', () => {
  withStubWx(() => {
    const { page } = makeDirPage();
    let updates = 0;
    page.store = Object.assign({}, page.store, {
      albumById: () => ({ id: 'a', order: 0.2 }),
      setAlbumOrder: (id, order) => { updates += 1; assert.strictEqual(id, 'a'); assert.ok(order > 0.2); },
      snapshot: () => ({ meta: { sound: false } })
    });
    page.onClipTouchStart({ currentTarget: { dataset: { id: 'a' } }, touches: [{ clientX: 120, clientY: 160 }] });
    page._drag.left = 306;
    page._drag.top = 140;
    page._drag.moved = true;
    page.finishDrag(true);
    assert.strictEqual(updates, 1, 'new drop position must persist once');
    const target = 350 - 44;
    assert.ok(Math.abs(page._drag.springX.getState().target - target) < 0.01, 'spring target must use card left edge, got ' + page._drag.springX.getState().target);
    page.stopScene();
  });
});
