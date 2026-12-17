const { getStore } = require('../../utils/store.js');
const { icon } = require('../../utils/icons.js');
const theme = require('../../theme/starry/theme.js');
const sound = require('../../utils/sound.js');
const layout = require('../../utils/layout.js');

Component({
  properties: {
    // 页头内联：不再 fixed 悬浮，避免压住同步横幅/首块卡片
    inline: { type: Boolean, value: false }
  },
  data: {
    pad: false,
    bgTop: 145,
    sheetTop: 201,
    sheetMaxH: 480,
    open: false,
    currentId: 'bg-01',
    palette: icon('palette'),
    closeIcon: icon('close'),
    checkIcon: icon('check', theme.tokens.accentDeep),
    list: theme.backgrounds.map((b) => ({
      id: b.id,
      name: b.name,
      url: theme.bgPreviewUrl(b.id)
    }))
  },
  lifetimes: {
    attached() {
      this.applyLayout();
      const store = getStore();
      this.setData({ currentId: store.snapshot().meta.bgId });
      this.unsub = store.subscribe((state) => {
        if (state.meta.bgId !== this.data.currentId) {
          this.setData({ currentId: state.meta.bgId });
        }
      });
    },
    detached() {
      if (this.unsub) this.unsub();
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
      const bgTop = m.headerTop + (m.pad ? 64 : 52);
      const sheetTop = bgTop + (m.pad ? 64 : 56);
      const sheetMaxH = Math.max(120, Math.floor(m.height - sheetTop - m.safeBottom - 12));
      this.setData({ pad: m.pad, bgTop: bgTop, sheetTop: sheetTop, sheetMaxH: sheetMaxH });
    },
    toggle() {
      this.setData({ open: !this.data.open });
    },
    pick(e) {
      const id = e.currentTarget.dataset.id;
      const store = getStore();
      store.setMeta({ bgId: id });
      sound.play('pop', store.snapshot().meta.sound);
      this.setData({ open: false, currentId: id });
    }
  }
});