const { getStore } = require('../../utils/store.js');
const { icon } = require('../../utils/icons.js');
const { switchMode } = require('../../utils/route.js');
const theme = require('../../theme/starry/theme.js');

const layout = require('../../utils/layout.js');

Component({
  properties: {
    current: { type: String, value: 'rope' }
  },
  data: {
    pad: false,
    bottom: 12,
    modeHeight: 60,
    items: [
      { mode: 'rope', label: '晾绳', icon: icon('rope', theme.tokens.modeIdle, 2.2), iconActive: icon('rope', theme.tokens.modeActive, 2.2) },
      { mode: 'book', label: '图书', icon: icon('book', theme.tokens.modeIdle, 2.2), iconActive: icon('book', theme.tokens.modeActive, 2.2) },
      { mode: 'gallery', label: '相册', icon: icon('grid', theme.tokens.modeIdle, 2.2), iconActive: icon('grid', theme.tokens.modeActive, 2.2) }
    ]
  },
  lifetimes: {
    attached() {
      this.applyLayout();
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
      this.setData({ pad: m.pad, bottom: m.modeBottom, modeHeight: m.modeHeight });
    },
    go(e) {
      const mode = e.currentTarget.dataset.mode;
      if (mode === this.data.current) return;
      const store = getStore();
      if (mode === 'book') {
        const ropeAlbums = store.ropeAlbums();
        const albums = ropeAlbums.length ? ropeAlbums : store.liveAlbums();
        const lastId = store.snapshot().meta.lastAlbumId;
        const last = lastId && typeof store.albumById === 'function' ? store.albumById(lastId) : null;
        const id = (last && !last.isDeleted ? last.id : null) || (albums[0] && albums[0].id);
        if (!id) {
          wx.showToast({ title: '先夹一夹回忆', icon: 'none' });
          return;
        }
        switchMode('/pages/book/book?album=' + id);
        return;
      }
      switchMode('/pages/' + mode + '/' + mode);
    }
  }
});