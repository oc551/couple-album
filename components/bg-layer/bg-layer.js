const { chooseBgFit } = require('../../utils/bg-fit.js');
const META = require('../../theme/starry/backgrounds/opt/dims.js');

const REVEAL_FALLBACK_MS = 1500;

function windowSize() {
  try {
    const info = wx.getWindowInfo();
    return { w: info.windowWidth, h: info.windowHeight };
  } catch (e) {
    return { w: 0, h: 0 };
  }
}

function metaOf(src) {
  const base = String(src || '').split('/').pop();
  return META[base] || null;
}

function eventSrc(e) {
  const node = e && (e.currentTarget || e.target);
  return node && node.dataset ? node.dataset.src : undefined;
}

Component({
  properties: {
    src: {
      type: String,
      value: '',
      observer(v) {
        this.applySrc(v);
      }
    }
  },
  data: {
    blurSrc: '',
    mainSize: 'cover',
    mainPos: '50% 50%',
    mainReady: false
  },
  lifetimes: {
    attached() {
      if (this._src === undefined) this.applySrc(this.data.src);
    },
    detached() {
      this.clearReveal();
    }
  },
  pageLifetimes: {
    resize() {
      this.applyFit();
    }
  },
  methods: {
    applySrc(v) {
      const next = v || '';
      const same = next === this._src;
      this._src = next;
      this._meta = metaOf(next);
      const style = this.mainStyle(this._meta);
      const patch = Object.assign({
        blurSrc: next ? next.replace(/\.(png|jpe?g)$/i, '-blur.jpg') : ''
      }, style);
      if (!same) {
        patch.mainReady = false;
        this.armReveal();
      }
      this.setData(patch);
    },
    mainStyle(meta) {
      if (!meta) return { mainSize: 'cover', mainPos: '50% 50%' };
      if (meta.fit === 'contain') return { mainSize: 'contain', mainPos: '50% 50%' };
      if (meta.fit === 'cover') return { mainSize: 'cover', mainPos: meta.focus || '50% 50%' };
      const win = windowSize();
      const auto = chooseBgFit(meta.w, meta.h, win.w, win.h);
      return { mainSize: auto, mainPos: auto === 'cover' ? (meta.focus || '50% 50%') : '50% 50%' };
    },
    clearReveal() {
      if (this._revealTimer) {
        clearTimeout(this._revealTimer);
        this._revealTimer = null;
      }
    },
    armReveal() {
      this.clearReveal();
      const token = (this._revealToken = (this._revealToken || 0) + 1);
      this._revealTimer = setTimeout(() => {
        this._revealTimer = null;
        if (token !== this._revealToken || !this._src || this.data.mainReady) return;
        this.setData({ mainReady: true });
      }, REVEAL_FALLBACK_MS);
    },
    onMainLoad(e) {
      const from = eventSrc(e);
      if (from !== undefined && this._src && from !== this._src) return;
      const current = this._src || (this.data && this.data.src) || from || '';
      this.clearReveal();
      const patch = { mainReady: !!current };
      if (!this._meta) {
        const d = e && e.detail;
        if (d && d.width > 0 && d.height > 0) {
          this._meta = { w: d.width, h: d.height, fit: 'auto', focus: '50% 50%' };
          Object.assign(patch, this.mainStyle(this._meta));
        }
      }
      this.setData(patch);
    },
    onMainError(e) {
      const from = eventSrc(e);
      if (from !== undefined && this._src && from !== this._src) return;
      this.clearReveal();
      if (this.data.mainReady) this.setData({ mainReady: false });
    },
    applyFit() {
      if (!this._meta) return;
      const style = this.mainStyle(this._meta);
      if (style.mainSize !== this.data.mainSize || style.mainPos !== this.data.mainPos) this.setData(style);
    }
  }
});
