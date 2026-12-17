const { swipeDir } = require('../../utils/gesture.js');
const { dragAngle, leftLeafIntent, sampleVelocity, releaseFlip, stepSpring, stepCancelSpring, flipLight } = require('../../utils/flip.js');
const bookPaint = require('../../utils/book-paint.js');
const { DEPTH, stackWindow, stackReveal } = require('../../utils/book-stack.js');
const sound = require('../../utils/sound.js');
const viewState = require('../../utils/view-state.js');

function createFlipHandlers() {
  return {
  flipTo(target) {
    const max = this._spreads.length - 1;
    const i = Math.max(0, Math.min(max, target));
    if (i === this.data.index) return;
    if (this.data.reduceMotion) {
      this._commitPage(i);
      return;
    }
    this.beginFlip(i, { velocity: 0.55, settle: true });
  },
  beginFlip(target, opts) {
    const o = opts || {};
    const max = this._spreads.length - 1;
    const i = Math.max(0, Math.min(max, target));
    const dir = o.dir || (i > this.data.index ? 'next' : 'prev');
    const blocked = i === this.data.index;
    if (blocked && !o.fromDrag) return false;
    if (this._flip) this._stopFlip(true);
    if (this._landTimer) {
      clearTimeout(this._landTimer);
      this._landTimer = null;
    }
    const page = this.data.spread;
    const cover = !!(page && page.type === 'cover' && dir === 'next');
    const angle = o.angle || 0;
    const previewOpacity = cover && !blocked ? 1 : 0;
    const light = flipLight(angle);
    const reveal = stackReveal(this._spreads, this.data.index, dir, DEPTH, this._coverCard());
    this._flip = {
      target: i,
      dir: dir,
      blocked: blocked,
      cover: cover,
      springScale: cover ? 0.8 : 1,
      angle: angle,
      velocity: o.velocity || 0,
      targetAngle: 180,
      commitOnCross: false,
      committed: false,
      settling: false,
      quick: false,
      pendingCross: false,
      reveal: reveal
    };
    this._paintedAngle = angle;
    this._paintedBack = angle > 90;
    this._paintedPreview = previewOpacity;
    this._lastPaintFlush = 0;
    this.setData({
      following: true,
      followDir: dir,
      followStyle: this._followStyle(angle, dir),
      followShade: light.shade,
      followGloss: light.gloss,
      followBack: angle > 90,
      flipPage: page,
      flipCover: cover,
      preview: blocked ? null : this._spreads[i],
      previewOpacity: previewOpacity,
      landing: false,
      shadowStyle: this._shadowStyle(angle),
      stackUnder: reveal
    }, () => {
      if (this._useWorkletNow) this._bindPaint();
    });
    if (o.settle) this._settle(true, angle, o.velocity || 0);
    return true;
  },
  onTouchStart(e) {
    this._takeOverSettle();
    if (this.data.following) return;
    const t = e.touches[0];
    this._swipe = { x: t.clientX, y: t.clientY, t: Date.now() };
  },
  onTouchEnd(e) {
    if (!this._swipe || this.data.following) {
      this._swipe = null;
      return;
    }
    const t = e.changedTouches[0];
    const dx = t.clientX - this._swipe.x;
    const dy = t.clientY - this._swipe.y;
    const ms = Math.max(16, Date.now() - this._swipe.t);
    this._swipe = null;
    const dir = swipeDir(dx, dy, 50);
    if (!dir) return;
    const target = this.data.index + (dir === 'left' ? 1 : -1);
    const max = this._spreads.length - 1;
    if (target < 0 || target > max) return;
    if (this.data.reduceMotion) {
      this.flipTo(target);
      return;
    }
    const speed = Math.min(0.85, Math.max(0.35, Math.abs(dx) / ms * 180 / (this._leafHalfRight || 187)));
    this.beginFlip(target, { dir: dir === 'left' ? 'next' : 'prev', velocity: speed, settle: true });
  },
  onLeafStart(e) {
    this._takeOverSettle();
    if (this.data.following || this._flipTimer || this._flipRaf) return;
    const t = e.touches[0];
    this._leaf = { x: t.clientX, y: t.clientY, t: Date.now() };
    this._leafReduced = !!this.data.reduceMotion;
    this._leafEngaged = false;
    this._leafAxis = null;
    this._leafBlocked = false;
    this._leafEdge = false;
    this._leafSamples = [{ t: Date.now(), a: 0 }];
  },
  onLeafMove(e) {
    if (!this._leaf || this._leafReduced) return;
    const t = e.touches[0];
    const dx = t.clientX - this._leaf.x;
    const dy = t.clientY - this._leaf.y;
    const half = this._leafHalf || 187;
    if (!this._leafEngaged) {
      if (Math.abs(dx) < 8) return;
      if (Math.abs(dy) > Math.abs(dx) * 1.15) {
        this._leafAxis = 'v';
        return;
      }
      if (this._leafAxis === 'v') return;
      const edge = leftLeafIntent(dx) === 'edge';
      const angle = dragAngle(dx, half, edge);
      if (!this.beginFlip(edge ? this.data.index : this.data.index - 1, { dir: 'prev', fromDrag: true, angle: angle })) return;
      this._leafEngaged = true;
      this._leafBlocked = edge;
      this._leafEdge = edge;
      return;
    }
    const angle = dragAngle(dx, half, this._leafBlocked);
    this._leafSamples.push({ t: Date.now(), a: angle });
    if (this._leafSamples.length > 8) this._leafSamples.shift();
    this.paintNow(angle);
  },
  onLeafEnd(e) {
    if (!this._leaf) return;
    const t = e.changedTouches && e.changedTouches[0];
    const startT = this._leaf.t;
    const dx = t ? t.clientX - this._leaf.x : 0;
    const dy = t ? t.clientY - this._leaf.y : 0;
    const ms = Math.max(16, Date.now() - (startT || Date.now()));
    const engaged = this._leafEngaged;
    const blocked = this._leafBlocked;
    const edge = this._leafEdge;
    const reduced = this._leafReduced;
    this._leaf = null;
    if (reduced) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) {
        this.openLightbox();
        return;
      }
      const dir = swipeDir(dx, dy, 50);
      if (dir === 'left') this.flipTo(this.data.index + 1);
      else if (dir === 'right') this.flipTo(this.data.index - 1);
      return;
    }
    if (!engaged) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) this.openLightbox();
      return;
    }
    const angle = dragAngle(dx, this._leafHalf || 187, blocked);
    this._leafSamples.push({ t: Date.now(), a: angle });
    const velocity = sampleVelocity(this._leafSamples);
    if (edge) {
      const flick = swipeDir(dx, dy, 50) === 'left' && Math.abs(dx) / ms >= 0.35;
      if (flick && this.data.index < this._spreads.length - 1) {
        const speed = Math.min(0.85, Math.max(0.35, Math.abs(dx) / ms * 180 / (this._leafHalf || 187)));
        this.beginFlip(this.data.index + 1, { dir: 'next', velocity: speed, settle: true });
        return;
      }
      this._settle(false, angle, velocity);
      return;
    }
    this._settle(releaseFlip({ angle: angle, velocity: velocity, blocked: blocked }) === 'commit', angle, velocity);
  },
  onPageStart(e) {
    this._takeOverSettle();
    if (this.data.following || this._flipTimer || this._flipRaf) return;
    const t = e.touches[0];
    const ds = e.target && e.target.dataset;
    if (ds && ds.nodrag) {
      this._page = null;
      return;
    }
    this._page = { x: t.clientX, y: t.clientY };
    this._pageReduced = !!this.data.reduceMotion;
    this._pageEngaged = false;
    this._pageAxis = null;
    this._pageBlocked = false;
    this._pageSamples = [{ t: Date.now(), a: 0 }];
  },
  onPageMove(e) {
    if (!this._page || this._pageReduced) return;
    const t = e.touches[0];
    const dx = t.clientX - this._page.x;
    const dy = t.clientY - this._page.y;
    if (!this._pageEngaged) {
      if (dx > -8) return;
      if (Math.abs(dy) > Math.abs(dx) * 1.15) {
        this._pageAxis = 'v';
        return;
      }
      if (this._pageAxis === 'v') return;
      const max = this._spreads.length - 1;
      const target = this.data.index + 1;
      const blocked = target > max;
      const angle = dragAngle(dx, this._leafHalfRight || 187, blocked);
      if (!this.beginFlip(blocked ? this.data.index : target, { dir: 'next', fromDrag: true, angle: angle })) return;
      this._pageEngaged = true;
      this._pageBlocked = blocked;
      return;
    }
    const angle = dragAngle(dx, this._leafHalfRight || 187, this._pageBlocked);
    this._pageSamples.push({ t: Date.now(), a: angle });
    if (this._pageSamples.length > 8) this._pageSamples.shift();
    this.paintNow(angle);
  },
  onPageEnd(e) {
    if (!this._page) return;
    const t = e.changedTouches && e.changedTouches[0];
    const dx = t ? t.clientX - this._page.x : 0;
    const dy = t ? t.clientY - this._page.y : 0;
    const engaged = this._pageEngaged;
    const blocked = this._pageBlocked;
    const reduced = this._pageReduced;
    this._page = null;
    if (reduced || !engaged) {
      const dir = swipeDir(dx, dy, 50);
      if (dir === 'left') this.flipTo(this.data.index + 1);
      else if (dir === 'right') this.flipTo(this.data.index - 1);
      return;
    }
    const angle = dragAngle(dx, this._leafHalfRight || 187, blocked);
    this._pageSamples.push({ t: Date.now(), a: angle });
    const velocity = sampleVelocity(this._pageSamples);
    this._settle(releaseFlip({ angle: angle, velocity: velocity, blocked: blocked }) === 'commit', angle, velocity);
  },
  onCoverStart(e) {
    this._takeOverSettle();
    if (this.data.following || this._flipTimer || this._flipRaf) return;
    const t = e.touches[0];
    this._cover = { x: t.clientX, y: t.clientY };
    this._coverReduced = !!this.data.reduceMotion;
    this._coverEngaged = false;
    this._coverAxis = null;
    this._coverBlocked = false;
    this._coverSamples = [{ t: Date.now(), a: 0 }];
  },
  onCoverMove(e) {
    if (!this._cover || this._coverReduced) return;
    const t = e.touches[0];
    const dx = t.clientX - this._cover.x;
    const dy = t.clientY - this._cover.y;
    if (!this._coverEngaged) {
      if (dx > -8) return;
      if (Math.abs(dy) > Math.abs(dx) * 1.15) {
        this._coverAxis = 'v';
        return;
      }
      if (this._coverAxis === 'v') return;
      const max = this._spreads.length - 1;
      const target = this.data.index + 1;
      const blocked = target > max;
      const angle = dragAngle(dx, (this._stageHalf || 374), blocked);
      if (!this.beginFlip(blocked ? this.data.index : target, { dir: 'next', fromDrag: true, angle: angle })) return;
      this._coverEngaged = true;
      this._coverBlocked = blocked;
      return;
    }
    const angle = dragAngle(dx, (this._stageHalf || 374), this._coverBlocked);
    this._coverSamples.push({ t: Date.now(), a: angle });
    if (this._coverSamples.length > 8) this._coverSamples.shift();
    this.paintNow(angle);
  },
  onCoverEnd(e) {
    if (!this._cover) return;
    const t = e.changedTouches && e.changedTouches[0];
    const dx = t ? t.clientX - this._cover.x : 0;
    const dy = t ? t.clientY - this._cover.y : 0;
    const engaged = this._coverEngaged;
    const blocked = this._coverBlocked;
    const reduced = this._coverReduced;
    this._cover = null;
    if (reduced || !engaged) {
      if (swipeDir(dx, dy, 50) === 'left') this.flipTo(this.data.index + 1);
      return;
    }
    const angle = dragAngle(dx, (this._stageHalf || 374), blocked);
    this._coverSamples.push({ t: Date.now(), a: angle });
    const velocity = sampleVelocity(this._coverSamples);
    this._settle(releaseFlip({ angle: angle, velocity: velocity, blocked: blocked }) === 'commit', angle, velocity);
  },
  onStageCancel() {
    this._swipe = null;
  },
  onLeafCancel() {
    this._cancelGesture('leaf');
  },
  onPageCancel() {
    this._cancelGesture('page');
  },
  onCoverCancel() {
    this._cancelGesture('cover');
  },
  // 手机竖屏层叠卡：整卡双向跟手，物理全部来自 utils/flip.js；不调用 leftLeafIntent（那是双页左叶语义）
  onCardStart(e) {
    this._takeOverSettle();
    if (this.data.following || this._flipTimer || this._flipRaf) return;
    const ds = e.target && e.target.dataset;
    if (ds && ds.nodrag) {
      this._card = null;
      return;
    }
    const t = e.touches[0];
    this._card = { x: t.clientX, y: t.clientY };
    this._cardReduced = !!this.data.reduceMotion;
    this._cardEngaged = false;
    this._cardAxis = null;
    this._cardBlocked = false;
    this._cardSamples = [{ t: Date.now(), a: 0 }];
  },
  onCardMove(e) {
    if (!this._card || this._cardReduced) return;
    const t = e.touches[0];
    const dx = t.clientX - this._card.x;
    const dy = t.clientY - this._card.y;
    const half = this._stageHalf || 374;
    if (!this._cardEngaged) {
      if (Math.abs(dx) < 8) return;
      if (Math.abs(dy) > Math.abs(dx) * 1.15) {
        this._cardAxis = 'v';
        return;
      }
      if (this._cardAxis === 'v') return;
      const max = this._spreads.length - 1;
      const dir = dx < 0 ? 'next' : 'prev';
      const target = this.data.index + (dir === 'next' ? 1 : -1);
      const blocked = target < 0 || target > max;
      const angle = dragAngle(dx, half, blocked);
      if (!this.beginFlip(blocked ? this.data.index : target, { dir: dir, fromDrag: true, angle: angle })) return;
      this._cardEngaged = true;
      this._cardBlocked = blocked;
      return;
    }
    const angle = dragAngle(dx, half, this._cardBlocked);
    this._cardSamples.push({ t: Date.now(), a: angle });
    if (this._cardSamples.length > 8) this._cardSamples.shift();
    this.paintNow(angle);
  },
  onCardEnd(e) {
    if (!this._card) return;
    const t = e.changedTouches && e.changedTouches[0];
    const dx = t ? t.clientX - this._card.x : 0;
    const dy = t ? t.clientY - this._card.y : 0;
    const engaged = this._cardEngaged;
    const blocked = this._cardBlocked;
    const reduced = this._cardReduced;
    this._card = null;
    if (reduced || !engaged) {
      const dir = swipeDir(dx, dy, 50);
      if (dir === 'left') this.flipTo(this.data.index + 1);
      else if (dir === 'right') this.flipTo(this.data.index - 1);
      return;
    }
    const angle = dragAngle(dx, this._stageHalf || 374, blocked);
    this._cardSamples.push({ t: Date.now(), a: angle });
    const velocity = sampleVelocity(this._cardSamples);
    this._settle(releaseFlip({ angle: angle, velocity: velocity, blocked: blocked }) === 'commit', angle, velocity);
  },
  onCardCancel() {
    this._card = null;
    if (this._flip && !this._flip.settling) this._settle(false, this._flip.angle, 0, { quick: true });
  },
  _cancelGesture(kind) {
    this['_' + kind] = null;
    if (this._flip && !this._flip.settling) this._settle(false, this._flip.angle, 0, { quick: true });
  },
  // 落位阶段的新触摸：先把旧弹簧落到逻辑终态（保留已提交 index 与揭示窗口转空闲窗口语义），再交给新手势。
  _takeOverSettle() {
    if (!this._flip || !this._flip.settling) return false;
    this._finishFlip();
    return true;
  },
  _clearPaintTimer() {
    if (this._paintTimer) clearTimeout(this._paintTimer);
    this._paintTimer = null;
  },
  _scheduleFlipTick() {
    if (this._flipTimer || (this._flipRaf !== null && this._flipRaf !== undefined)) return;
    if (typeof globalThis !== 'undefined' && typeof globalThis.requestAnimationFrame === 'function') {
      try {
        this._flipRaf = globalThis.requestAnimationFrame(() => {
          this._flipRaf = null;
          this._tickFlip();
        });
        return;
      } catch (error) {
        this._flipRaf = null;
      }
    }
    this._flipTimer = setTimeout(() => {
      this._flipTimer = null;
      this._tickFlip();
    }, 16);
  },
  _cancelFlipTick() {
    if (this._flipTimer) {
      clearTimeout(this._flipTimer);
      this._flipTimer = null;
    }
    if (this._flipRaf !== null && this._flipRaf !== undefined) {
      if (typeof globalThis !== 'undefined' && typeof globalThis.cancelAnimationFrame === 'function') {
        try {
          globalThis.cancelAnimationFrame(this._flipRaf);
        } catch (error) {
          // 取消失败不阻塞收尾。
        }
      }
      this._flipRaf = null;
    }
  },
  queueFlipPaint(angle) {
    if (!this._flip) return;
    this._flip.angle = angle;
    if (this._paintTimer) return;
    this._paintTimer = setTimeout(() => {
      this._paintTimer = null;
      if (this._flip) this._paintFlip(this._flip.angle);
    }, 16);
  },
  // 拖动帧：worklet 直接写 shared；legacy 当帧立即下发（前缘），高刷设备用 10ms 尾部合并避免刷爆 setData。
  paintNow(angle) {
    if (!this._flip) return;
    this._flip.angle = angle;
    if (this._useWorkletNow) {
      this._paintFlip(angle);
      return;
    }
    const now = Date.now();
    const wait = 10 - (now - (this._lastPaintFlush || 0));
    if (wait <= 0) {
      this._clearPaintTimer();
      this._lastPaintFlush = now;
      this._paintFlip(angle);
      return;
    }
    if (this._paintTimer) return;
    this._paintTimer = setTimeout(() => {
      this._paintTimer = null;
      this._lastPaintFlush = Date.now();
      if (this._flip) this._paintFlip(this._flip.angle);
    }, wait);
  },
  _settle(commit, angle, velocity, opts) {
    const f = this._flip;
    if (!f) return;
    this._clearPaintTimer();
    f.angle = angle;
    f.velocity = velocity || 0;
    f.targetAngle = commit && !f.blocked ? 180 : 0;
    f.commitOnCross = !!(commit && !f.blocked);
    f.committed = false;
    f.settling = true;
    f.quick = !!(opts && opts.quick);
    f.pendingCross = !!(f.commitOnCross && angle >= 90);
    this._flipLast = Date.now();
    this._tickFlip();
  },
  _tickFlip() {
    const f = this._flip;
    if (!f) return;
    const now = Date.now();
    const dt = now - this._flipLast;
    this._flipLast = now;
    const state = { angle: f.angle, velocity: f.velocity, target: f.targetAngle };
    const st = f.quick ? stepCancelSpring(state, dt, f.springScale) : stepSpring(state, dt, f.springScale);
    f.angle = st.angle;
    f.velocity = st.velocity;
    if ((f.commitOnCross && st.angle >= 178) || (!f.commitOnCross && st.angle <= 5) || st.done) {
      this._finishFlip();
      return;
    }
    const crossing = f.commitOnCross && !f.committed && (st.angle >= 90 || f.pendingCross);
    f.pendingCross = false;
    if (crossing) {
      this._commitCross(this._paintPatch(st.angle));
    } else {
      this._paintFlip(st.angle);
    }
    this._scheduleFlipTick();
  },
  _paintPatch(angle) {
    const f = this._flip;
    if (!f) return null;
    const back = angle > 90;
    const preview = !f.blocked && !f.committed && (f.cover || angle >= 90) ? 1 : 0;
    const patch = {};
    if (Math.abs(angle - this._paintedAngle) >= 0.2 || back !== this._paintedBack || preview !== this._paintedPreview) {
      if (this._useWorkletNow) {
        this._writePaint(angle);
      } else {
        const light = flipLight(angle);
        patch.followStyle = this._followStyle(angle, f.dir);
        patch.followShade = light.shade;
        patch.followGloss = light.gloss;
        patch.shadowStyle = this._shadowStyle(angle);
      }
      if (back !== this._paintedBack) {
        patch.followBack = back;
        this._paintedBack = back;
      }
      if (preview !== this._paintedPreview) {
        patch.previewOpacity = preview;
        this._paintedPreview = preview;
      }
      this._paintedAngle = angle;
    }
    return patch;
  },
  _paintFlip(angle, extra) {
    if (!this._flip) return;
    const patch = this._paintPatch(angle);
    if (!patch) return;
    if (extra) Object.assign(patch, extra);
    if (Object.keys(patch).length) this.setData(patch);
  },
  _ensurePaintShared() {
    if (!this._paintShared && this._wl) {
      this._paintShared = {
        rotate: this._wl.shared(0),
        shade: this._wl.shared(0),
        gloss: this._wl.shared(0),
        shadowOpacity: this._wl.shared(1),
        shadowScale: this._wl.shared(1)
      };
    }
    return this._paintShared;
  },
  _bindPaint() {
    if (this._paintHandles || !this._useWorkletNow || !this._wl) return;
    const shared = this._ensurePaintShared();
    if (!shared || !this._wl.available()) {
      this._fallbackPaint();
      return;
    }
    const dir = this._flip ? this._flip.dir : this.data.followDir;
    const paint = bookPaint.flipPaint(this._paintedAngle, dir);
    shared.rotate.value = paint.rotate;
    shared.shade.value = paint.shade;
    shared.gloss.value = paint.gloss;
    shared.shadowOpacity.value = paint.shadowOpacity;
    shared.shadowScale.value = paint.shadowScale;
    const rotate = shared.rotate;
    const shade = shared.shade;
    const gloss = shared.gloss;
    const shadowOpacity = shared.shadowOpacity;
    const shadowScale = shared.shadowScale;
    const handles = [
      this._wl.bind('.follow-leaf', () => {
        'worklet';
        return { transform: 'rotateY(' + rotate.value + 'deg)' };
      }),
      this._wl.bind('.follow-shade', () => {
        'worklet';
        return { opacity: shade.value };
      }),
      this._wl.bind('.follow-gloss', () => {
        'worklet';
        return { opacity: gloss.value };
      }),
      this._wl.bind('.book-shadow', () => {
        'worklet';
        return { opacity: shadowOpacity.value, transform: 'scaleX(' + shadowScale.value + ')' };
      })
    ];
    if (handles.some((handle) => !handle)) {
      this._unbindPaint();
      this._fallbackPaint();
      return;
    }
    this._paintHandles = handles;
  },
  _unbindPaint() {
    if (this._wl && this._paintHandles) this._wl.dispose();
    this._paintHandles = null;
  },
  _writePaint(angle) {
    const f = this._flip;
    const shared = this._paintShared;
    if (!f || !shared) return;
    const paint = bookPaint.flipPaint(angle, f.dir);
    shared.rotate.value = paint.rotate;
    shared.shade.value = paint.shade;
    shared.gloss.value = paint.gloss;
    shared.shadowOpacity.value = paint.shadowOpacity;
    shared.shadowScale.value = paint.shadowScale;
  },
  // 绑定失败时必须显式落回 legacy 帧：否则节点停在绑定失效的样式上，翻页呈现静止。
  _fallbackPaint() {
    this._useWorkletNow = false;
    this._paintBroken = true;
    if (this.data.useWorklet) this.setData({ useWorklet: false });
    const f = this._flip;
    if (!f) return;
    const light = flipLight(f.angle);
    this.setData({
      followStyle: this._followStyle(f.angle, f.dir),
      followShade: light.shade,
      followGloss: light.gloss,
      shadowStyle: this._shadowStyle(f.angle)
    });
  },
  _commitPatch(f, extra) {
    const patch = Object.assign({}, extra || {}, this.spreadPatch(f.target));
    if (f.reveal) patch.stackUnder = f.reveal;
    return Object.assign(patch, {
      preview: null,
      previewOpacity: 0,
      landing: true
    });
  },
  _commitEffects(f) {
    viewState.writeMode('book', { [this.albumId]: { index: f.target } });
    this._landTimer = setTimeout(() => {
      this._landTimer = null;
      if (this.data.landing) this.setData({ landing: false });
    }, 300);
    sound.play('clip', this.store.snapshot().meta.sound);
  },
  _commitCross(extra) {
    const f = this._flip;
    if (!f || f.committed) return;
    f.committed = true;
    this._paintedPreview = 0;
    if (this._landTimer) clearTimeout(this._landTimer);
    this.setData(this._commitPatch(f, extra));
    this._commitEffects(f);
  },
  _commitPage(i) {
    if (i == null || i === this.data.index) return;
    this.setData(Object.assign(this.spreadPatch(i), { preview: null, previewOpacity: 0 }));
    sound.play('clip', this.store.snapshot().meta.sound);
  },
  _finishFlip() {
    this._cancelFlipTick();
    this._clearPaintTimer();
    const f = this._flip;
    const finish = {
      following: false,
      followStyle: '',
      followShade: 0,
      followGloss: 0,
      followBack: false,
      preview: null,
      previewOpacity: 0,
      shadowStyle: '',
      stackUnder: stackWindow(this._spreads, this.data.index, DEPTH),
      flipPage: null,
      flipCover: false
    };
    if (f && f.commitOnCross && !f.committed) {
      f.committed = true;
      this._paintedPreview = 0;
      if (this._landTimer) clearTimeout(this._landTimer);
      const patch = Object.assign(this._commitPatch(f, null), finish, {
        stackUnder: stackWindow(this._spreads, f.target, DEPTH)
      });
      this.setData(patch, () => this._unbindPaint());
      this._commitEffects(f);
    } else {
      this.setData(finish, () => this._unbindPaint());
    }
    this._flip = null;
    this._paintedAngle = 0;
    this._paintedBack = false;
    this._paintedPreview = 0;
  },
  _stopFlip(clearData) {
    this._cancelFlipTick();
    this._clearPaintTimer();
    if (this._landTimer) clearTimeout(this._landTimer);
    this._landTimer = null;
    this._flip = null;
    this._leaf = null;
    this._page = null;
    this._cover = null;
    this._card = null;
    this._paintedAngle = 0;
    this._paintedBack = false;
    this._paintedPreview = 0;
    if (clearData && this.data.following) {
      this.setData({
        following: false,
        followStyle: '',
        followShade: 0,
        followBack: false,
        preview: null,
        previewOpacity: 0,
        landing: false,
        shadowStyle: '',
        stackUnder: stackWindow(this._spreads, this.data.index, DEPTH),
        flipPage: null,
        flipCover: false
      }, () => this._unbindPaint());
      return;
    }
    this._unbindPaint();
  },
  _shadowStyle(angle) {
    return bookPaint.shadowStyle(angle);
  },
  _signedAngle(angle, dir) {
    return bookPaint.signedAngle(angle, dir);
  },
  _followStyle(angle, dir) {
    return bookPaint.leafStyle(angle, dir);
  },

  };
}

module.exports = { createFlipHandlers };
