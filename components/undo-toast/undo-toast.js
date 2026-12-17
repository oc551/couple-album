const layout = require('../../utils/layout.js');

Component({
  properties: {
    text: { type: String, value: '已移入回收站' },
    duration: { type: Number, value: 5000 }
  },
  data: {
    visible: false,
    pad: false,
    bottom: 100
  },
  lifetimes: {
    attached() {
      this.applyLayout();
      this._timer = null;
    },
    detached() {
      this.clearTimer();
    }
  },
  pageLifetimes: {
    resize() {
      this.applyLayout();
    }
  },
  methods: {
    applyLayout() {
      const m = layout.current();
      this.setData({ pad: m.pad, bottom: m.bottomReserve + 8 });
    },
    clearTimer() {
      if (this._timer) {
        clearTimeout(this._timer);
        this._timer = null;
      }
    },
    show(options) {
      const opts = options || {};
      this.clearTimer();
      this.setData({
        visible: true,
        text: opts.text || this.data.text,
        duration: typeof opts.duration === 'number' ? opts.duration : this.data.duration
      });
      this._timer = setTimeout(() => {
        this._timer = null;
        this.setData({ visible: false });
        this.triggerEvent('expire');
      }, this.data.duration);
    },
    hide() {
      this.clearTimer();
      this.setData({ visible: false });
    },
    onUndo() {
      this.clearTimer();
      this.setData({ visible: false });
      this.triggerEvent('undo');
    }
  }
});
