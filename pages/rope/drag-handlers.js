const sound = require('../../utils/sound.js');
const layout = require('../../utils/layout.js');
const motion = require('../../utils/motion/index.js');
const ropePaint = require('../../utils/rope-paint.js');
const { returnVelocity } = require('../../utils/motion/spring.js');

function createDragHandlers() {
  return {
  onTrackStart(e) {
    if (this._drag) {
      if (!this._drag.finishing) return;
      this._endDragFinishing(false);
    }
    this._cancelMoveFlush();
    this._lastMoveFlush = 0;
    const touch = e.touches[0];
    if (this._panInertia || (this._sceneOffset != null && this._sceneOffset !== this.data.offset)) {
      this._syncOffset(this._sceneOffset);
    }
    this.panning = true;
    this._panInertia = null;
    this._swaySpring = null;
    if (this._clock) this._clock.cancel('pan');
    this._pan = {
      startX: touch.clientX,
      currentX: touch.clientX,
      offset: this.data.offset,
      samples: [{ t: Date.now(), x: touch.clientX }],
      pending: false
    };
  },
  _syncOffset(value) {
    const offset = Number(value) || 0;
    this._sceneOffset = offset;
    if (this._sceneShared) this._sceneShared.offset.value = offset;
    if (offset !== this.data.offset) {
      this.setData({ offset: offset, clipStyles: this.sceneStyles(this.data.clips, offset) });
    }
  },
  onClipTouchStart(e) {
    if (this._drag) {
      if (!this._drag.finishing) return;
      this._endDragFinishing(false);
    }
    this._cancelMoveFlush();
    this._lastMoveFlush = 0;
    if (this._panInertia || (this._sceneOffset != null && this._sceneOffset !== this.data.offset)) {
      this._syncOffset(this._sceneOffset);
    }
    const id = e.currentTarget.dataset.id;
    const touch = e.touches[0];
    const unit = (this._layout || layout.current()).unit;
    const item = this.data.clips.find((clip) => clip.id === id);
    const rect = this.ropeRect;
    const albumW = this.ropeG ? this.ropeG.albumW : 176 * unit;
    const anchor = item && rect ? {
      left: rect.left + item.left + this.data.offset,
      top: rect.top + item.top + this._sway * item.swayFactor
    } : { left: touch.clientX, top: touch.clientY };
    const grab = layout.ropeGrabOffset(touch, anchor, albumW);
    const pos = layout.ropeDragPosition(touch, grab);
    this.panning = false;
    this._pan = null;
    this._panInertia = null;
    this._swaySpring = null;
    if (this._clock) this._clock.cancel('grab');
    this.trashRect = this.trashRect || null;
    this._dragVisible = false;
    this._drag = {
      id,
      startX: touch.clientX,
      startY: touch.clientY,
      x: touch.clientX,
      y: touch.clientY,
      left: pos.left,
      top: pos.top,
      grab,
      sway: this._sway,
      moved: false,
      pending: false,
      finishing: false,
      samples: [{ t: Date.now(), x: touch.clientX, y: touch.clientY }],
      rect: { left: pos.left, top: pos.top, width: albumW, height: 220 * unit }
    };
    if (this._dragWorkletNow && this._sceneShared) {
      this._sceneShared.dragX.value = pos.left;
      this._sceneShared.dragY.value = pos.top;
    }
    this.setData({
      drag: { id, x: touch.clientX, y: touch.clientY, left: pos.left, top: pos.top, active: true, moved: false },
      dragItem: item || this.data.dragItem,
      trashActive: false
    });
    if (!this.trashRect) this.measureTrash();
  },
  onPageTouchMove(e) {
    const touch = e.touches[0];
    if (!touch) return;
    if (this._drag && !this._drag.finishing) {
      if (this._drag.longPressed) return;
      this._drag.x = touch.clientX;
      this._drag.y = touch.clientY;
      const now = Date.now();
      this._drag.samples.push({ t: now, x: touch.clientX, y: touch.clientY });
      this._drag.samples = this._drag.samples.filter((sample) => now - sample.t <= 100);
      this._drag.pending = true;
      if (this._dragWorkletNow && this._sceneShared) {
        const pos = layout.ropeDragPosition(touch, this._drag.grab);
        this._drag.left = pos.left;
        this._drag.top = pos.top;
        this._sceneShared.dragX.value = pos.left;
        this._sceneShared.dragY.value = pos.top;
        this._clock.start();
        return;
      }
      this._scheduleLegacyMove();
      return;
    }
    if (this.panning && this._pan) {
      this._pan.currentX = touch.clientX;
      const now = Date.now();
      this._pan.samples.push({ t: now, x: touch.clientX });
      this._pan.samples = this._pan.samples.filter(sample => now - sample.t <= 120);
      this._pan.pending = true;
      if (this._useWorkletNow) {
        this._writeOffset(this._panOffset(this._pan));
        this._clock.start();
        return;
      }
      this._sceneOffset = this._panOffset(this._pan);
      this._scheduleLegacyMove();
    }
  },
  _panOffset(pan) {
    const dx = pan.currentX - pan.startX;
    const lo = this.data.maxOffset;
    let offset = pan.offset + dx;
    if (offset > 0) offset *= 0.35;
    else if (offset < lo) offset = lo + (offset - lo) * 0.35;
    return offset;
  },
  _sceneOffsetValue() {
    return this._sceneOffset != null ? this._sceneOffset : (Number(this.data.offset) || 0);
  },
  _haptic(kind) {
    try {
      if (typeof wx !== 'undefined' && typeof wx.vibrateShort === 'function') wx.vibrateShort({ type: kind || 'light' });
    } catch (e) {}
  },
  _clampDragVisual(d, left, top) {
    const winW = Number(this.windowWidth) || 0;
    const winH = Number(this.windowHeight) || 0;
    if (!d || !(winW > 0 && winH > 0)) return { left: left, top: top };
    const bounds = layout.dragBounds(winW, winH, d.rect.width, d.rect.height);
    return {
      left: layout.softClamp(left, bounds.minLeft, bounds.maxLeft),
      top: layout.softClamp(top, bounds.minTop, bounds.maxTop)
    };
  },
  _dropHintFor(d, offset, hot) {
    const rect = this.ropeRect;
    const g = this.ropeG;
    if (!d || !rect || !g || hot) return null;
    if (!(d.top >= rect.top - 40 && d.top <= rect.bottom + 60)) return null;
    const unit = (this._layout || layout.current()).unit;
    const dropX = d.left + g.albumW / 2;
    const order = layout.ropeOrderFromX(dropX - rect.left - offset, g);
    const pt = layout.ropePoint(order, g, unit, 0);
    return { left: Math.round(pt.left * 100) / 100, top: Math.round(pt.top * 100) / 100 };
  },
  _cancelMoveFlush() {
    if (this._moveFlushTimer) clearTimeout(this._moveFlushTimer);
    this._moveFlushTimer = null;
  },
  _scheduleLegacyMove() {
    const now = Date.now();
    const wait = 10 - (now - (this._lastMoveFlush || 0));
    if (wait <= 0) {
      this._cancelMoveFlush();
      this._lastMoveFlush = now;
      this.tickMotion(0);
      return;
    }
    if (this._moveFlushTimer) return;
    this._moveFlushTimer = setTimeout(() => {
      this._moveFlushTimer = null;
      this._lastMoveFlush = Date.now();
      if (this._drag || this._pan) this.tickMotion(0);
    }, wait);
  },
  panVelocity() {
    const samples = this._pan ? this._pan.samples : [];
    if (samples.length < 2) return 0;
    const first = samples[0];
    const last = samples[samples.length - 1];
    return last.t === first.t ? 0 : (last.x - first.x) * 1000 / (last.t - first.t);
  },
  dragVelocity() {
    return layout.sampleDragVelocity(this._drag ? this._drag.samples : [], 100);
  },
  measureTrash() {
    wx.nextTick(() => {
      wx.createSelectorQuery()
        .select('.trashzone')
        .boundingClientRect((rect) => {
          if (rect) this.trashRect = rect;
        })
        .exec();
    });
  },
  sceneStyles(clips, offset, reduced) {
    const use = reduced === undefined ? this.data.reduceMotion : reduced;
    const width = this.windowWidth || 375;
    const albumW = this.layout ? this.layout.albumW : 100;
    return ropePaint.sceneStyles(clips, offset, width, albumW, use);
  },
  _ensureSceneShared() {
    if (!this._sceneShared && this._wl) {
      this._sceneShared = {
        offset: this._wl.shared(Number(this.data.offset) || 0),
        dragX: this._wl.shared(0),
        dragY: this._wl.shared(0),
        tilt: this._wl.shared('translate3d(0,0,0)'),
        shadowT: this._wl.shared('translate3d(0,0,0)'),
        shadowO: this._wl.shared(0),
        hlT: this._wl.shared('translate3d(0,0,0)'),
        hlO: this._wl.shared(0)
      };
    }
    return this._sceneShared;
  },
  _bindTrack() {
    if (this._trackHandle || !this._wl || !this._wl.available()) return;
    const shared = this._ensureSceneShared();
    if (!shared) return;
    shared.offset.value = Number(this.data.offset) || 0;
    const offset = shared.offset;
    this._trackHandle = this._wl.bind('.rope-track', () => {
      'worklet';
      return { transform: 'translateX(' + offset.value + 'px)' };
    });
    if (!this._trackHandle) this._fallbackScene();
  },
  _bindDrag() {
    if (this._dragHandles || !this._dragWorkletNow || !this._dragWl) return;
    const shared = this._ensureSceneShared();
    if (!shared || !this._dragWl.available()) {
      this._fallbackDrag();
      return;
    }
    const dragX = shared.dragX;
    const dragY = shared.dragY;
    const tilt = shared.tilt;
    const shadowT = shared.shadowT;
    const shadowO = shared.shadowO;
    const hlT = shared.hlT;
    const hlO = shared.hlO;
    const handles = [
      this._dragWl.bind('#clipDrag', () => {
        'worklet';
        return { transform: 'translate3d(' + dragX.value + 'px,' + dragY.value + 'px,0)' };
      }),
      this._dragWl.bind('#clipDragMotion', () => {
        'worklet';
        return { transform: tilt.value };
      }),
      this._dragWl.bind('#clipDragShadow', () => {
        'worklet';
        return { transform: shadowT.value, opacity: shadowO.value };
      }),
      this._dragWl.bind('#clipDragHighlight', () => {
        'worklet';
        return { transform: hlT.value, opacity: hlO.value };
      })
    ];
    if (handles.some((handle) => !handle)) {
      this._dragWl.dispose();
      this._fallbackDrag();
      return;
    }
    this._dragHandles = handles;
  },
  _unbindDrag() {
    if (this._dragWl && this._dragHandles) this._dragWl.dispose();
    this._dragHandles = null;
  },
  _writeDragPaint(frame) {
    const shared = this._sceneShared;
    if (!shared) return;
    shared.tilt.value = frame.motion || 'translate3d(0,0,0)';
    shared.shadowT.value = frame.shadow ? frame.shadow.transform : 'translate3d(0,0,0)';
    shared.shadowO.value = frame.shadow ? frame.shadow.opacity : 0;
    shared.hlT.value = frame.highlight ? frame.highlight.transform : 'translate3d(0,0,0)';
    shared.hlO.value = frame.highlight ? frame.highlight.opacity : 0;
  },
  _writeOffset(value) {
    this._sceneOffset = value;
    if (this._sceneShared) this._sceneShared.offset.value = value;
  },
  // 惯性/回弹收尾时一次性补发景深与 sway，避免逐帧 setData。
  _flushSceneOffset(value) {
    this._sceneOffset = value;
    this._sway = 0;
    this._lastSway = 0;
    this.setData({
      offset: value,
      ropeSway: 0,
      clipStyles: this.sceneStyles(this.data.clips, value, false)
    });
  },
  // 整页回退：恢复 clipStyles/ropeSway/offset 逐帧数据路径，后续不再重试绑定。
  _fallbackScene() {
    this._useWorkletNow = false;
    this._dragWorkletNow = false;
    this._workletBroken = true;
    this._dragWlBroken = true;
    this._unbindDrag();
    this._trackHandle = null;
    if (this.data.useWorklet || this.data.dragWorklet) this.setData({ useWorklet: false, dragWorklet: false });
    this.refresh();
    if (this._clock && (this.panning || this._panInertia || this._drag)) this._clock.start();
  },
  // 浮层绑定失败：本次及后续拖拽用 legacy 样式更新，横向平移仍可走 worklet。
  _fallbackDrag() {
    this._dragVisible = false;
    this._dragWorkletNow = false;
    this._dragWlBroken = true;
    this._unbindDrag();
    const patch = {};
    if (this.data.dragWorklet) patch.dragWorklet = false;
    const d = this._drag;
    if (d) {
      const frame = motion.tiltFrame({ rect: d.rect, x: d.x, y: d.y, rotateXMax: 6, rotateYMax: 8, activeOffset: 18 });
      patch.drag = this._dragFrameData();
      patch.dragStyle = frame.rotateStyle;
      patch.dragShadowStyle = frame.shadowStyle;
      patch.dragHighlightStyle = frame.highlightStyle;
    }
    if (Object.keys(patch).length) this.setData(patch);
  },
  _dragFrameData() {
    const d = this._drag;
    return {
      id: d ? d.id : null,
      x: d ? d.x : 0,
      y: d ? d.y : 0,
      left: d ? d.left : 0,
      top: d ? d.top : 0,
      active: !!d,
      moved: d ? d.moved : false
    };
  },
  queueSway(patch) {
    if (!this.ropeG || Math.abs(this._sway - this._lastSway) < 0.02) return;
    this._lastSway = this._sway;
    patch.ropeSway = this._sway;
  },
  tickMotion(dt) {
    const patch = {};
    const wl = !!this._useWorkletNow;
    let active = false;
    if (this._pan && this._pan.pending) {
      const offset = this._panOffset(this._pan);
      if (wl) this._writeOffset(offset);
      else {
        patch.offset = offset;
        this._sceneOffset = offset;
      }
      const target = this.data.reduceMotion ? 0 : Math.max(-12, Math.min(12, -this.panVelocity() * 0.004));
      this._sway += (target - this._sway) * 0.38;
      this._pan.pending = false;
    }
    if (this._panInertia) {
      const state = this._panInertia.next(dt);
      if (wl) this._writeOffset(state.value);
      else {
        patch.offset = state.value;
        this._sceneOffset = state.value;
      }
      if (state.done) {
        this._panInertia = null;
        if (wl) this._flushSceneOffset(state.value);
      } else active = true;
    }
    if (!wl && patch.offset !== undefined) {
      if (patch.offset !== this.data.offset) patch.clipStyles = this.sceneStyles(this.data.clips, patch.offset);
      else delete patch.offset;
    }
    if (this._swaySpring) {
      const state = this._swaySpring.next(dt);
      this._sway = state.value;
      if (state.done) this._swaySpring = null;
      else active = true;
    }
    if (wl) this._lastSway = this._sway;
    else this.queueSway(patch);
    let dragHot = !!this.data.trashActive;
    if (this._drag && !this._drag.finishing) {
      const d = this._drag;
      if (d.pending) {
        d.moved = d.moved || Math.abs(d.x - d.startX) > 6 || Math.abs(d.y - d.startY) > 6;
        d.pending = false;
        if (d.moved) {
          const pos = layout.ropeDragPosition({ clientX: d.x, clientY: d.y }, d.grab);
          const clamped = this._clampDragVisual(d, pos.left, pos.top);
          d.left = clamped.left;
          d.top = clamped.top;
          if (!this.trashRect) this.measureTrash();
          const frame = motion.tiltFrame({ rect: d.rect, x: d.x, y: d.y, rotateXMax: 6, rotateYMax: 8, activeOffset: 18 });
          if (this._dragWorkletNow && !d.finishing) {
            if (this._sceneShared) {
              this._sceneShared.dragX.value = d.left;
              this._sceneShared.dragY.value = d.top;
            }
            this._writeDragPaint(frame);
            if (!this._dragVisible) {
              this._dragVisible = true;
              this.setData({ drag: { id: d.id, x: d.x, y: d.y, left: d.left, top: d.top, active: true, moved: true } });
            }
          } else {
            patch.drag = { id: d.id, x: d.x, y: d.y, left: d.left, top: d.top, active: true, moved: true };
            patch.dragStyle = frame.rotateStyle;
            patch.dragShadowStyle = frame.shadowStyle;
            patch.dragHighlightStyle = frame.highlightStyle;
          }
          if (!d.hapticMoved) {
            d.hapticMoved = true;
            this._haptic('light');
          }
        }
      }
      if (d.moved) {
        dragHot = layout.trashHit(this.trashRect, d.x, d.y, this.data.trashActive);
        if (dragHot !== this.data.trashActive) {
          patch.trashActive = dragHot;
          if (dragHot) this._haptic('light');
        }
        let offset = this._sceneOffsetValue();
        if (!dragHot && this.data.maxOffset < 0) {
          const edge = layout.edgePanInfo(d.x, this.windowWidth, layout.ROPE_EDGE_ZONE);
          const can = edge.active && (edge.direction > 0 ? offset < 0 : offset > this.data.maxOffset);
          if (can) {
            const step = edge.direction * layout.ROPE_EDGE_SPEED * edge.depth * Math.max(0, dt || 0) / 1000;
            const next = Math.max(this.data.maxOffset, Math.min(0, offset + step));
            if (next !== offset) {
              offset = next;
              this._sceneOffset = next;
              if (wl) {
                if (this._sceneShared) this._sceneShared.offset.value = next;
              } else {
                patch.offset = next;
                patch.clipStyles = this.sceneStyles(this.data.clips, next);
              }
            }
            if (this._clock) this._clock.start();
            active = true;
          }
        }
        const hint = this._dropHintFor(d, offset, dragHot);
        const hintKey = hint ? hint.left + ':' + hint.top : '';
        if (hintKey !== this._dropHintKey) {
          this._dropHintKey = hintKey;
          patch.dropHint = hint;
        }
      }
    }
    if (this._drag && this._drag.finishing) {
      const d = this._drag;
      const sx = d.springX.next(dt);
      const sy = d.springY.next(dt);
      d.left = sx.value;
      d.top = sy.value;
      d.x = d.left + d.grab.x;
      d.y = d.top + d.grab.y;
      if (this._dragWorkletNow) {
        if (this._sceneShared) {
          this._sceneShared.dragX.value = d.left;
          this._sceneShared.dragY.value = d.top;
        }
      } else {
        patch.drag = { id: d.id, x: d.x, y: d.y, left: d.left, top: d.top, active: true, moved: true };
      }
      if (sx.done && sy.done) {
        this._drag = null;
        this._dragVisible = false;
        this._swaySpring = motion.createSpring({ value: this._sway, target: 0, preset: 'rope' });
        Object.assign(patch, this._dragResetPatch());
        active = true;
      } else active = true;
    }
    if (Object.keys(patch).length) this.setData(patch);
    return active;
  },
  _dragResetPatch() {
    this._dropHintKey = '';
    return {
      drag: { id: null, x: 0, y: 0, left: 0, top: 0, active: false, moved: false },
      dragStyle: '',
      dragShadowStyle: '',
      dragHighlightStyle: '',
      dragItem: { tilt: 0, title: '', count: 0, cover: '', coverId: null, coverMedia: 'image' },
      trashActive: false,
      dropHint: null
    };
  },
  _endDragFinishing(settleSway) {
    const d = this._drag;
    if (!d || !d.finishing) return false;
    this._cancelMoveFlush();
    this._drag = null;
    this._dragVisible = false;
    if (settleSway) this._swaySpring = motion.createSpring({ value: this._sway, target: 0, preset: 'rope' });
    this.setData(this._dragResetPatch());
    return true;
  },
  releasePan(cancelled) {
    this._cancelMoveFlush();
    const velocity = cancelled ? 0 : this.panVelocity();
    let origin = this._sceneOffset != null ? this._sceneOffset : this.data.offset;
    if (this._pan && this._pan.pending && !this._useWorkletNow) {
      origin = this._panOffset(this._pan);
      this._sceneOffset = origin;
    }
    this.panning = false;
    this._pan = null;
    this._panInertia = motion.createInertia({
      origin: origin,
      velocity,
      min: this.data.maxOffset,
      max: 0,
      timeConstant: 280,
      power: 0.75
    });
    this._swaySpring = motion.createSpring({ value: this._sway, target: 0, preset: 'rope' });
    if (this.data.reduceMotion) {
      const offset = Math.max(this.data.maxOffset, Math.min(0, origin));
      this._panInertia = null;
      this._swaySpring = null;
      this._sway = 0;
      if (this._useWorkletNow) this._writeOffset(offset);
      const patch = { offset, ropeSway: 0, clipStyles: this.sceneStyles(this.data.clips, offset) };
      this.queueSway(patch);
      this.setData(patch);
      return;
    }
    this._clock.start();
  },
  finishDrag(commit, opts) {
    const d = this._drag;
    if (!d || d.finishing) return;
    this._cancelMoveFlush();
    const store = this.store;
    const rect = this.ropeRect;
    const g = this.ropeG;
    const album = store.albumById(d.id);
    const velocity = this.dragVelocity();
    const offset = this._sceneOffsetValue();
    const dropX = d.left + (g ? g.albumW / 2 : 0);
    let order = album ? album.order : 0.5;
    if (commit && rect && g && d.top >= rect.top - 40 && d.top <= rect.bottom + 60) {
      order = layout.ropeOrderFromX(dropX - rect.left - offset, g);
      if (!album || Math.abs(Number(album.order) - order) > 0.002) {
        store.setAlbumOrder(d.id, order);
        sound.play('clip', store.snapshot().meta.sound);
        this._haptic('light');
      }
    }
    if (this.data.dropHint) {
      this._dropHintKey = '';
      this.setData({ dropHint: null });
    }
    if (!rect || !g || this.data.reduceMotion) {
      this.resetDrag();
      return;
    }
    const quick = !!(opts && opts.quick);
    const presetName = quick ? 'ropeCancel' : 'ropeReturn';
    const preset = motion.PRESETS[presetName] || motion.PRESETS.ropeReturn;
    const unit = (this._layout || layout.current()).unit;
    const pt = layout.ropePoint(order, g, unit, d.sway / unit);
    const targetX = rect.left + pt.left + offset - g.albumW / 2;
    const targetY = rect.top + pt.top;
    d.pending = false;
    d.finishing = true;
    d.finishPreset = presetName;
    d.springX = motion.createSpring({
      value: d.left,
      target: targetX,
      preset: presetName,
      velocity: returnVelocity(d.left, targetX, velocity.x, preset.stiffness, preset.mass)
    });
    d.springY = motion.createSpring({
      value: d.top,
      target: targetY,
      preset: presetName,
      velocity: returnVelocity(d.top, targetY, velocity.y, preset.stiffness, preset.mass)
    });
    this._clock.start();
  },
  resetDrag() {
    this._cancelMoveFlush();
    this._dragVisible = false;
    this._drag = null;
    this.setData(this._dragResetPatch());
  },
  stopScene() {
    this._cancelMoveFlush();
    this._lastMoveFlush = 0;
    this.panning = false;
    this._pan = null;
    this._panInertia = null;
    this._swaySpring = null;
    this._drag = null;
    this.trashRect = null;
    this._sway = 0;
    this._lastSway = 0;
    this._dragVisible = false;
    const offset = this._sceneOffset != null ? this._sceneOffset : Number(this.data.offset) || 0;
    this._sceneOffset = offset;
    if (this._sceneShared) this._sceneShared.offset.value = offset;
    if (this._clock) this._clock.cancel('stop');
  },
  onPageTouchEnd(e) {
    if (this._drag) {
      const d = this._drag;
      if (d.finishing) return;
      this._cancelMoveFlush();
      if (d.longPressed) {
        this.resetDrag();
        return;
      }
      const touch = e && e.changedTouches && e.changedTouches[0];
      if (touch) {
        d.x = touch.clientX;
        d.y = touch.clientY;
        const now = Date.now();
        d.samples.push({ t: now, x: touch.clientX, y: touch.clientY });
        d.samples = d.samples.filter((sample) => now - sample.t <= 100);
        const pos = layout.ropeDragPosition(touch, d.grab);
        const clamped = this._clampDragVisual(d, pos.left, pos.top);
        d.left = clamped.left;
        d.top = clamped.top;
      }
      d.pending = false;
      d.moved = d.moved || Math.abs(d.x - d.startX) > 6 || Math.abs(d.y - d.startY) > 6;
      if (!d.moved) {
        const id = d.id;
        this.resetDrag();
        this.openBook(id);
        return;
      }
      if (layout.trashHit(this.trashRect, d.x, d.y, this.data.trashActive)) {
        const id = d.id;
        this.resetDrag();
        wx.showModal({
          title: '移下绳子并删除？',
          content: '整夹照片会进入回收站',
          confirmColor: '#D9534F',
          success: (res) => {
            if (res.confirm) {
              this.deleteAlbumWithUndo(id);
              sound.play('clip', this.store.snapshot().meta.sound);
            }
          }
        });
        return;
      }
      this.finishDrag(true);
      return;
    }
    if (this.panning) {
      this._cancelMoveFlush();
      if (!this._useWorkletNow && this._pan && this._pan.pending) this.tickMotion(0);
      this.releasePan(false);
    }
  },
  onPageTouchCancel() {
    this._cancelMoveFlush();
    if (this._drag) {
      if (this._drag.finishing) {
        this._endDragFinishing(true);
        if (this._clock) this._clock.start();
        return;
      }
      this.finishDrag(false, { quick: true });
      return;
    }
    if (this.panning) this.releasePan(true);
  },

  };
}

module.exports = { createDragHandlers };
