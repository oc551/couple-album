const { getStore } = require('../../utils/store.js');
const { icon } = require('../../utils/icons.js');
const fsu = require('../../utils/fs.js');
const { getCache } = require('../../utils/cache.js');
const sound = require('../../utils/sound.js');
const theme = require('../../theme/starry/theme.js');
const { dateKey } = require('../../utils/format.js');
const layout = require('../../utils/layout.js');
const viewState = require('../../utils/view-state.js');
const { photoWindow } = require('../../utils/photo-window.js');
const { buildGalleryView } = require('../../utils/gallery-view.js');
const { diffPatch, reuseJson } = require('../../utils/render-diff.js');
const { createRefreshGate } = require('../../utils/frame-refresh.js');
const sheet = require('../../utils/upload-sheet.js');

const PAGE_SIZE = 60;

Page({
  data: {
    bgUrl: theme.bgUrl('bg-01'),
    segment: 'all',
    search: '',
    cols: 3,
    selectMode: false,
    selected: [],
    groups: [],
    flatIds: [],
    total: 0,
    visibleCount: PAGE_SIZE,
    hasMore: false,
    enter: true,
    lightboxOpen: false,
    lightboxIds: [],
    lightboxStart: 0,
    lightboxRect: null,
    lightboxSourceId: '',
    scrollTop: 0,
    emptyTitle: '',
    emptyCopy: '',
    canUploadEmpty: false,
    moreOpen: false,
    sheetOpen: false,
    sheetAlbum: '',
    syncState: 'local',
    pending: 0,
    pad: false,
    layoutStyle: '',
    displayCols: 3,
    gridGapPx: 5,
    gridPadding: [3, 12, 3, 12],
    gridItemPx: 110,
    icons: {
      bow: icon('bow', theme.tokens.accentDeep),
      search: icon('search', theme.tokens.inkSoft),
      heart: icon('heart', theme.tokens.accentDeep),
      check: icon('check', theme.tokens.surface),
      plus: icon('plus', theme.tokens.ink),
      minus: icon('close', theme.tokens.ink),
      clip: icon('clip', theme.tokens.surface),
      trash: icon('trash', theme.tokens.surface),
      restore: icon('restore', theme.tokens.surface),
      more: icon('plus', theme.tokens.ink),
      play: icon('play', theme.tokens.surface)
    }
  },
  onLoad() {
    this._layout = layout.attach(this);
    this._memo = { groups: {}, flatIds: {}, gridPadding: {} };
    this.store = getStore();
    const saved = viewState.readMode('gallery');
    this._visibleCount = Math.max(PAGE_SIZE, Number(saved.visibleCount) || PAGE_SIZE);
    this.setData({
      segment: ['all', 'fav', 'trash'].includes(saved.segment) ? saved.segment : 'all',
      search: typeof saved.search === 'string' ? saved.search : '',
      scrollTop: Number(saved.scrollTop) || 0
    });
    this.sync = getApp().globalData.sync;
    this._visible = true;
    this._dirty = false;
    this._refreshGate = createRefreshGate({
      canRun: () => this._visible && !this._scrolling && !this.data.lightboxOpen,
      canFire: () => this._visible && !this.data.lightboxOpen,
      defer: () => { this._dirty = true; },
      run: () => this.refresh()
    });
    this._cancelPendingRefresh = () => this._refreshGate.cancel();
    this.unsub = this.store.subscribe(() => {
      this._filterCache = null;
      this._refreshGate.request();
    });
    this.unsubSync = this.sync.subscribe((s) => {
      this.setData({ syncState: s, pending: this.sync.pending() });
    });
    this.refresh();
    // 首屏入场只播一次：动画结束后清标记，refresh/loadMore/onShow 不再重播
    this._enterTimer = setTimeout(() => {
      this._enterTimer = null;
      this.setData({ enter: false });
    }, 800);
  },
  onShow() {
    this._visible = true;
    this._filterCache = null;
    if (this._dirty && !this.data.lightboxOpen) {
      this._dirty = false;
      this.refresh();
    }
    this.setData({ syncState: this.sync.state(), pending: this.sync.pending() });
  },
  onHide() {
    this._visible = false;
    this._scrolling = false;
    this.persistView();
  },
  onResize(res) {
    if (this.applyLayout) this.applyLayout(res);
  },
  onLayoutChange(m) {
    this._layout = m;
    this.refresh();
  },
  onUnload() {
    this._visible = false;
    if (this._enterTimer) clearTimeout(this._enterTimer);
    if (this._cancelPendingRefresh) this._cancelPendingRefresh();
    if (this._afterScrollTimer) clearTimeout(this._afterScrollTimer);
    if (this._loadMoreTimer) clearTimeout(this._loadMoreTimer);
    this.persistView();
    if (this._searchTimer) clearTimeout(this._searchTimer);
    if (this.unsub) this.unsub();
    if (this.unsubSync) this.unsubSync();
  },
  persistView() {
    const scrollTop = typeof this._scrollTop === 'number' ? this._scrollTop : (Number(this.data.scrollTop) || 0);
    viewState.writeMode('gallery', {
      segment: this.data.segment,
      search: this.data.search,
      scrollTop: scrollTop,
      visibleCount: this._visibleCount || PAGE_SIZE
    });
  },
  refreshNow() {
    if (this._cancelPendingRefresh) this._cancelPendingRefresh();
    this.refresh();
  },
  filtered() {
    const store = this.store;
    const segment = this.data.segment;
    const search = this.data.search.trim().toLowerCase();
    const cache = this._filterCache;
    if (cache && cache.segment === segment && cache.search === search) return cache.list;
    let list =
      segment === 'trash'
        ? store.deletedPhotos()
        : segment === 'fav'
        ? store.livePhotos().filter((p) => p.favorite)
        : store.livePhotos();
    if (search) {
      list = list.filter(
        (p) =>
          (p.caption || '').toLowerCase().indexOf(search) >= 0 ||
          (p.place || '').toLowerCase().indexOf(search) >= 0 ||
          (p.tags || []).some((t) => t.toLowerCase().indexOf(search) >= 0)
      );
    }
    this._filterCache = { segment, search, list };
    return list;
  },
  emptyState() {
    if (this.data.search.trim()) return { title: '没有找到相关回忆', copy: '换个关键词，或清空搜索后再看看' };
    if (this.data.segment === 'trash') return { title: '回收站是空的', copy: '删除的照片会在这里等待恢复或彻底删除' };
    if (this.data.segment === 'fav') return { title: '还没有收藏', copy: '打开照片，在灯箱右上角点爱心即可收藏' };
    return { title: '相册还空着', copy: '点下方上传第一张照片，或到右上角 ⋯ 载入示例回忆' };
  },
  decorateGroups(groups, items) {
    const byId = new Map();
    (items || []).forEach((p) => { if (p && p.id) byId.set(p.id, p); });
    return (groups || []).map((g) => Object.assign({}, g, {
      items: (g.items || []).map((it) => {
        const p = byId.get(it.id);
        const remoteThumb = !!(p && p.remoteUrls && p.remoteUrls.thumb);
        return Object.assign({}, it, { remoteThumb: !it.thumb && remoteThumb });
      })
    }));
  },
  triggerPendingThumbs(items) {
    const app = typeof getApp === 'function' ? getApp() : null;
    const rehydrate = app && app.globalData ? app.globalData.rehydrate : null;
    if (typeof rehydrate !== 'function') return;
    const now = Date.now();
    if (!this._thumbRetryAt) this._thumbRetryAt = {};
    (items || []).forEach((p) => {
      if (!p) return;
      if (p.thumb320 || p.thumb) {
        delete this._thumbRetryAt[p.id];
        return;
      }
      if (!p.remoteUrls || !p.remoteUrls.thumb) return;
      const last = this._thumbRetryAt[p.id] || 0;
      if (now - last < 5000) return;
      this._thumbRetryAt[p.id] = now;
      try {
        const task = rehydrate(p.id);
        if (task && typeof task.catch === 'function') task.catch(() => {});
      } catch (e) {
        this._thumbRetryAt[p.id] = 0;
      }
    });
  },
  onThumbRetry(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset ? e.currentTarget.dataset.id : '';
    if (!id) return;
    if (this._thumbRetryAt) this._thumbRetryAt[id] = 0;
    const app = typeof getApp === 'function' ? getApp() : null;
    const rehydrate = app && app.globalData ? app.globalData.rehydrate : null;
    if (typeof rehydrate !== 'function') return;
    try {
      const task = rehydrate(id);
      if (task && typeof task.catch === 'function') task.catch(() => {});
    } catch (e) {}
  },
  refresh() {
    const store = this.store;
    const list = this.filtered();
    this._visibleCount = Math.max(PAGE_SIZE, this._visibleCount || PAGE_SIZE);
    const win = photoWindow(list, this._visibleCount);
    const L = this._layout || layout.current();
    const baseCols = store.snapshot().meta.cols;
    const view = buildGalleryView({
      list: list,
      groups: store.groups(win.items),
      selected: this.data.selected,
      baseCols: baseCols,
      layout: L
    });
    const empty = this.emptyState();
    const memo = this._memo;
    const next = {
      bgUrl: theme.bgUrl(store.snapshot().meta.bgId),
      cols: baseCols,
      displayCols: view.displayCols,
      gridGapPx: view.gridGapPx,
      gridPadding: reuseJson(memo.gridPadding, view.gridPadding),
      gridItemPx: view.gridItemPx,
      reduceMotion: store.snapshot().meta.reduceMotion,
      groups: reuseJson(memo.groups, this.decorateGroups(view.groups, win.items)),
      flatIds: reuseJson(memo.flatIds, win.items.map((p) => p.id)),
      total: win.total,
      visibleCount: win.visibleCount,
      hasMore: win.hasMore,
      emptyTitle: empty.title,
      emptyCopy: empty.copy,
      canUploadEmpty: !this.data.search.trim() && this.data.segment === 'all'
    };
    const patch = diffPatch(this.data, next);
    if (Object.keys(patch).length) this.setData(patch);
    this.triggerPendingThumbs(win.items);
  },
  loadMore() {
    if (!this.data.hasMore || this._loadMoreLock) return;
    this._loadMoreLock = true;
    this._visibleCount = Math.max(this._visibleCount || PAGE_SIZE, PAGE_SIZE) + PAGE_SIZE;
    this.refresh();
    this.persistView();
    if (this._loadMoreTimer) clearTimeout(this._loadMoreTimer);
    this._loadMoreTimer = setTimeout(() => {
      this._loadMoreTimer = null;
      this._loadMoreLock = false;
    }, 300);
  },
  setSegment(e) {
    const segment = e.currentTarget.dataset.seg;
    this._visibleCount = PAGE_SIZE;
    this.setData({ segment, selected: [], selectMode: false, scrollTop: 0 });
    this._scrollTop = 0;
    viewState.writeMode('gallery', { segment, scrollTop: 0, visibleCount: PAGE_SIZE });
    this.refresh();
  },
  onSearch(e) {
    const search = e.detail.value;
    this._visibleCount = PAGE_SIZE;
    this.setData({ search });
    viewState.writeMode('gallery', { search, visibleCount: PAGE_SIZE });
    if (this._searchTimer) clearTimeout(this._searchTimer);
    this._searchTimer = setTimeout(() => this.refresh(), 160);
  },
  // scroll-top 绑定同值不会触发 Skyline 回顶，滚动结束时把实测位移同步进 data，切分段才能从非零变回 0
  _syncScrollTop(top) {
    this._scrollTop = top;
    if (this.data.scrollTop !== top) this.setData({ scrollTop: top });
  },
  onScrollStart() {
    this._scrolling = true;
  },
  onScrollEnd(e) {
    this._scrolling = false;
    const detail = e && e.detail;
    if (detail && typeof detail.scrollTop === 'number') {
      this._syncScrollTop(detail.scrollTop);
      this.persistView();
    } else {
      wx.createSelectorQuery()
        .select('.g-scroll')
        .scrollOffset((res) => {
          if (res && typeof res.scrollTop === 'number') {
            this._syncScrollTop(res.scrollTop);
            this.persistView();
          }
        })
        .exec();
    }
    if (this._dirty && this._visible && !this.data.lightboxOpen) {
      if (this._afterScrollTimer) clearTimeout(this._afterScrollTimer);
      this._afterScrollTimer = setTimeout(() => {
        this._afterScrollTimer = null;
        if (!this._dirty || !this._visible || this.data.lightboxOpen) return;
        this._dirty = false;
        this.refreshNow();
      }, 150);
    }
  },
  onImgError(e) {
    getApp().globalData.rehydrate(e.currentTarget.dataset.id);
  },
  colsMinus() {
    const cols = Math.max(2, this.data.cols - 1);
    this.store.setMeta({ cols: cols });
  },
  colsPlus() {
    const cols = Math.min(5, this.data.cols + 1);
    this.store.setMeta({ cols: cols });
  },
  toggleSelectMode() {
    const selectMode = !this.data.selectMode;
    const patch = { selectMode, selected: [] };
    this.data.groups.forEach((group, gi) => {
      group.items.forEach((item, ii) => {
        if (item.selected) patch['groups[' + gi + '].items[' + ii + '].selected'] = false;
      });
    });
    this.setData(patch);
  },
  paintSelection(id, selected) {
    const patch = { selected };
    this.data.groups.forEach((group, gi) => {
      group.items.forEach((item, ii) => {
        if (item.id === id) patch['groups[' + gi + '].items[' + ii + '].selected'] = selected.indexOf(id) >= 0;
      });
    });
    this.setData(patch);
  },
  tapItem(e) {
    const id = e.currentTarget.dataset.id;
    if (this.data.selectMode) {
      const selected = this.data.selected.slice();
      const idx = selected.indexOf(id);
      if (idx >= 0) selected.splice(idx, 1);
      else selected.push(id);
      this.paintSelection(id, selected);
      return;
    }
    if (this.data.segment === 'trash') {
      wx.showActionSheet({
        itemList: ['恢复这张', '彻底删除'],
        success: (res) => {
          if (res.tapIndex === 0) this.store.restorePhoto(id);
          else if (res.tapIndex === 1) this.purge([id]);
        }
      });
      return;
    }
    this.openLightbox(id);
  },
  openLightbox(id) {
    const open = (rect) => this.setData({
      lightboxOpen: true,
      lightboxIds: this.data.flatIds,
      lightboxStart: Math.max(0, this.data.flatIds.indexOf(id)),
      lightboxRect: rect || null,
      lightboxSourceId: id
    });
    wx.createSelectorQuery().select('#g-' + id).boundingClientRect((rect) => open(rect)).exec();
  },
  closeLightbox() {
    this.setData({ lightboxOpen: false, lightboxRect: null, lightboxSourceId: '' });
    if (this._dirty) {
      this._dirty = false;
      this.refreshNow();
    }
  },
  onLightboxDeleted() {},
  openUploadSheet(albumId) {
    this.setData({ sheetOpen: true, sheetAlbum: albumId || '' });
  },
  uploadPhotos() {
    this.openUploadSheet('');
  },
  onSheetClose() {
    this.setData({ sheetOpen: false });
  },
  onSheetConfirm(e) {
    const d = e.detail || {};
    const items = d.items || [];
    this.setData({ sheetOpen: false });
    if (!items.length) return;
    const store = this.store;
    const album = store.createAlbum({ title: store.nextAlbumTitle() });
    const created = store.addPhotos(album.id, items);
    if (!created.length) {
      items.forEach((it) => {
        try { fsu.removePhotoFiles(it); } catch (err) {}
      });
      wx.showToast({ title: '照片未加入，请稍后重试', icon: 'none' });
      return;
    }
    store.setMeta({ lastAlbumId: album.id });
    sound.play('clip', store.snapshot().meta.sound);
    const patch = {};
    if (this.data.segment !== 'all') patch.segment = 'all';
    if (this.data.search) patch.search = '';
    if (this.data.selectMode) {
      patch.selectMode = false;
      patch.selected = [];
    }
    if (Object.keys(patch).length) this.setData(patch);
    this._filterCache = null;
    this.refreshNow();
    sheet.kickUploads(store, typeof getApp === 'function' ? getApp() : null);
  },
  bulkClip() {
    const sel = this.data.selected;
    if (!sel.length) return;
    const hasSample = sel.some((id) => {
      const photo = this.store.photoById(id);
      return !!(photo && photo.sample === true);
    });
    if (hasSample) {
      wx.showToast({ title: '示例照片仅保存在本机，不能夹到绳子上', icon: 'none' });
      return;
    }
    wx.showModal({
      title: '夹到绳上',
      content: '会新建一个相册并把这 ' + sel.length + ' 张夹到绳子上',
      confirmText: '夹上绳子',
      success: (res) => {
        if (!res.confirm) return;
        const album = this.store.createAlbum({ title: '夹入 · ' + dateKey(Date.now()) });
        sel.forEach((id) => this.store.updatePhoto(id, { albumId: album.id }));
        this.store.setMeta({ lastAlbumId: album.id });
        sound.play('clip', this.store.snapshot().meta.sound);
        wx.showToast({ title: '已夹上绳子', icon: 'success' });
        this.setData({ selectMode: false, selected: [] });
      }
    });
  },
  bulkDelete() {
    const sel = this.data.selected;
    if (!sel.length) return;
    wx.showModal({
      title: '删除 ' + sel.length + ' 张？',
      content: '进入回收站，可恢复',
      confirmColor: '#D9534F',
      success: (res) => {
        if (res.confirm) {
          const ids = sel.slice();
          this.store.deletePhotos(ids);
          this.setData({ selectMode: false, selected: [] });
          this.refreshNow();
          this.showUndo(ids, '已移入回收站 ' + ids.length + ' 张');
        }
      }
    });
  },
  showUndo(ids, text) {
    this._undoIds = ids || [];
    const toast = this.selectComponent('#undoToast');
    if (toast) toast.show({ text: text });
  },
  onUndoDelete() {
    const ids = this._undoIds || [];
    if (!ids.length) return;
    this.store.restorePhotos(ids);
    this._undoIds = [];
    this.refreshNow();
    wx.showToast({ title: '已恢复', icon: 'none' });
  },
  bulkRestore() {
    this.store.restorePhotos(this.data.selected);
    this.setData({ selectMode: false, selected: [] });
    this.refreshNow();
  },
  purge(ids) {
    wx.showModal({
      title: '彻底删除 ' + ids.length + ' 张？',
      content: '不可恢复，本地文件一并移除',
      confirmColor: '#D9534F',
      success: (res) => {
        if (res.confirm) {
          ids.forEach((id) => {
            const photo = this.store.photoById(id);
            if (photo) fsu.removePhotoFiles(photo);
            getCache().removeFor(id);
          });
          this.store.purgePhotos(ids);
          this.setData({ selectMode: false, selected: [] });
          this.refreshNow();
        }
      }
    });
  },
  bulkPurge() {
    this.purge(this.data.selected);
  },
  more() {
    this.setData({ moreOpen: true });
  },
  closeMore() {
    if (!this.data.moreOpen) return;
    this.setData({ moreOpen: false });
  },
  menuUpload() {
    this.setData({ moreOpen: false });
    this.uploadPhotos();
  },
  seedSample() {
    this.setData({ moreOpen: false });
    wx.showModal({
      title: '载入示例回忆？',
      content: '示例照片仅保存在本机，不会同步给 TA',
      confirmText: '载入',
      success: (res) => {
        if (!res.confirm) return;
        const added = this.store.seedDemo();
        this.refreshNow();
        if (!added) wx.showToast({ title: '示例回忆已载入过', icon: 'none' });
      }
    });
  },
  cacheManage() {
    this.setData({ moreOpen: false });
    const cache = getCache();
    const usedMB = (cache.usage() / 1024 / 1024).toFixed(1);
    const limitMB = Math.round(cache.limit() / 1024 / 1024);
    wx.showModal({
      title: '缓存 ' + usedMB + ' / ' + limitMB + ' MB',
      content: '清空仅移除远端照片的本地副本，不会删除你自己上传的原图；下次查看会重新下载。',
      confirmText: '清空',
      confirmColor: '#D9534F',
      success: (r) => {
        if (r.confirm) {
          cache.clear();
          wx.showToast({ title: '缓存已清空', icon: 'success' });
        }
      }
    });
  },
  clearTrash() {
    this.setData({ moreOpen: false });
    const ids = this.store.deletedPhotos().map((p) => p.id);
    if (!ids.length) {
      wx.showToast({ title: '回收站是空的', icon: 'none' });
      return;
    }
    this.purge(ids);
  },
  goUs() {
    this.setData({ moreOpen: false });
    wx.navigateTo({ url: '/pages/us/us' });
  }
});