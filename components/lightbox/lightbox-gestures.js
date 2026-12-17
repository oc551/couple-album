const { getStore } = require('../../utils/store.js');
const layout = require('../../utils/layout.js');
const { validRect } = require('../../utils/lightbox-math.js');
const motion = require('../../utils/motion/index.js');

// 保持 snappy 的刚度/阻尼轨迹（欠阻尼 0.77），只收紧静止判据：关闭约 432ms -> 约 224ms（≤260ms）。
const CLOSE_SPRING = { restDelta: 0.04, restSpeed: 0.5 };

function createLightboxGestures() {
  return {
    ensureCurrentComp(photo) {
      const app = typeof getApp === 'function' ? getApp() : null;
      if (!photo || !app || !app.globalData || typeof app.globalData.ensureComp !== 'function') return;
      if (photo.media !== 'image' && photo.media !== 'gif' && photo.media !== 'video') return;
      if (!photo.remoteUrls || !photo.remoteUrls.comp) return;
      app.globalData.ensureComp(photo.id);
    },
    onSwiper(e) {
      if (this._settingWindow) return;
      const pos = Number(e && e.detail && e.detail.current);
      const slots = Array.isArray(this.data.slots) ? this.data.slots : [];
      if (!Number.isInteger(pos) || pos < 0 || pos >= slots.length) return;
      const item = slots[pos];
      if (!item) return;
      if (item.edge) {
        // 边界橡皮筋：落到当前照片的占位槽，只旋转环形槽位，不切换照片、不动草稿与缩放。
        if (pos === this.data.swiperCurrent) return;
        this.refresh(this.data.index, { fromSwiper: true, position: pos });
        return;
      }
      if (item.globalIndex === this.data.index) return;
      this.flushMetaDraft();
      this.pauseVideo();
      this.refresh(item.globalIndex, { fromSwiper: true, position: pos });
    },
    pauseVideo() {
      if (!this.data.current || this.data.current.media !== 'video') return;
      if (typeof wx !== 'undefined' && wx.createVideoContext) {
        const context = wx.createVideoContext('lbVideo', this);
        if (context) context.pause();
      }
      if (this._attached && this.data.playingId) this.setData({ playingId: '' });
    },
    onVideoPlay() {
      if (this._attached && this.data.current) this.setData({ playingId: this.data.current.id });
    },
    onVideoPause() {
      if (this._attached) this.setData({ playingId: '' });
    },
    onMediaTap() {
      const now = Date.now();
      if (now - (this._lastMediaTap || 0) < 300) {
        const next = (this._zoom || 1) > 1 ? 1 : 2;
        this._zoom = next;
        this.setData({ zoom: next });
        this._lastMediaTap = 0;
      } else {
        this._lastMediaTap = now;
      }
    },
    onZoom(e) {
      if (Number(e.currentTarget.dataset.slot) !== 0) return;
      const scale = Number(e.detail.scale) || 1;
      const wasZoomed = (this._zoom || 1) > 1;
      this._zoom = scale;
      // 只在跨越 1 倍阈值时回写：direction 依赖它，逐帧回写会与原生手势互相拉扯
      if (wasZoomed !== (scale > 1)) this.setData({ zoom: scale });
    },
    onZoomEnd(e) {
      if (Number(e.currentTarget.dataset.slot) !== 0) return;
      const scale = Number(e.detail.scale) || this._zoom || 1;
      this._zoom = scale;
      if (this.data.zoom !== scale) this.setData({ zoom: scale });
    },
    flipStyle(progress) {
      const rect = this.data.sourceRect;
      const m = layout.current();
      const t = Math.max(0, Math.min(1, progress));
      const remain = 1 - t;
      const x = (rect.left + rect.width / 2 - m.width / 2) * remain;
      const y = (rect.top + rect.height / 2 - m.height / 2) * remain;
      const sx = 1 + (rect.width / m.width - 1) * remain;
      const sy = 1 + (rect.height / m.height - 1) * remain;
      return 'transform:translate3d(' + x.toFixed(2) + 'px,' + y.toFixed(2) + 'px,0) scale(' + sx.toFixed(4) + ',' + sy.toFixed(4) + ');opacity:' + t.toFixed(3);
    },
    entryEligible(photo) {
      const id = typeof photo === 'string' ? photo : photo && photo.id;
      const rect = this.data.sourceRect;
      const reduced = getStore().snapshot().meta.reduceMotion;
      return !!id && !reduced && validRect(rect) && this.data.sourceId === id;
    },
    entryPatch(photo) {
      if (this.entryEligible(photo)) {
        return { entryStyle: this.flipStyle(0), veilOpacity: 0, chromeOpacity: 0 };
      }
      // 无来源矩形 / 减动效 / sourceId 不匹配：显式落到终态，避免继承上一次残留的半入场 transform。
      return { entryStyle: '', veilOpacity: 1, chromeOpacity: 1 };
    },
    startEntry() {
      this._entryStarted = true;
      const rect = this.data.sourceRect;
      const cur = this.data.current;
      const reduced = getStore().snapshot().meta.reduceMotion;
      if (!cur || reduced || !validRect(rect) || this.data.sourceId !== cur.id) {
        // 无有效来源矩形 / 减动效：必须显式落到终态，否则会继承上一次残留的半入场 transform 卡死在透明。
        this.resetEntry();
        return;
      }
      if (this._entryArmedId !== cur.id) {
        this.setData({ entryStyle: this.flipStyle(0), veilOpacity: 0, chromeOpacity: 0 });
      }
      this._entryArmedId = '';
      this.runFlip(0, 1);
    },
    resetEntry() {
      if (this._clock) this._clock.cancel('reset');
      this._flipAnim = null;
      this._entryArmedId = '';
      this.setData({ entryStyle: '', veilOpacity: 1, chromeOpacity: 1 });
    },
    runFlip(from, to, done) {
      if (this._clock) this._clock.cancel('retarget');
      const opts = { value: from, target: to, preset: 'snappy' };
      if (to === 0) Object.assign(opts, CLOSE_SPRING);
      this._flipAnim = {
        spring: motion.createSpring(opts),
        done: done || null,
        target: to
      };
      if (this._clock) this._clock.start();
    },
    tickFlip(dt) {
      const anim = this._flipAnim;
      if (!anim) return false;
      if (!validRect(this.data.sourceRect)) {
        // 来源矩形中途失效：不能静默停帧，否则关闭回调永不触发、组件卡在半透明态。
        this._flipAnim = null;
        this.setData({ entryStyle: '', veilOpacity: 1, chromeOpacity: 1 }, () => { if (anim.done) anim.done(); });
        return false;
      }
      const state = anim.spring.next(dt);
      const value = state.value;
      this.setData({
        entryStyle: this.flipStyle(value),
        veilOpacity: Math.max(0, Math.min(1, value)),
        chromeOpacity: Math.max(0, Math.min(1, value))
      });
      if (state.done) {
        this._flipAnim = null;
        const done = anim.done;
        this.setData({ entryStyle: anim.target === 1 ? '' : this.flipStyle(0) }, () => { if (done) done(); });
        return false;
      }
      return true;
    },

  };
}

module.exports = { createLightboxGestures, CLOSE_SPRING };
