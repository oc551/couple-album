const { getStore } = require('../../utils/store.js');
const { icon } = require('../../utils/icons.js');
const { togetherDays, nextAnniversary, dateKey, lastYearToday } = require('../../utils/format.js');
const sound = require('../../utils/sound.js');
const theme = require('../../theme/starry/theme.js');
const fsu = require('../../utils/fs.js');
const layout = require('../../utils/layout.js');
const motion = require('../../utils/motion/index.js');
const viewState = require('../../utils/view-state.js');
const { switchMode } = require('../../utils/route.js');
const { diffPatch, reuseJson, reuseKey } = require('../../utils/render-diff.js');
const { createWorklet } = require('../../utils/worklet.js');
const config = require('../../utils/config.js');
const { createDragHandlers } = require('./drag-handlers.js');
const { createRefreshGate } = require('../../utils/frame-refresh.js');
const sheet = require('../../utils/upload-sheet.js');

Page(Object.assign({}, createDragHandlers(), {
  data: {
    bgUrl: theme.bgUrl('bg-01'),
    days: 0,
    anniText: '',
    syncState: 'local',
    pending: 0,
    clips: [],
    clipStyles: {},
    trackW: 0,
    offset: 0,
    maxOffset: 0,
    panSpring: false,
    ropeSway: 0,
    empty: true,
    ropeSvg: '',
    emptyPins: [],
    drag: { id: null, x: 0, y: 0, left: 0, top: 0, active: false, moved: false },
    dragStyle: '',
    dragShadowStyle: '',
    dragHighlightStyle: '',
    dragItem: { tilt: 0, title: '', count: 0, cover: '', coverId: null, coverMedia: 'image' },
    trashActive: false,
    dropHint: null,
    dropId: null,
    pickerOpen: false,
    sheetOpen: false,
    sheetAlbum: '',
    pickerList: [],
    pickerSel: [],
    soundOn: true,
    reduceMotion: false,
    uploadPend: 0,
    lastYear: [],
    recent: [],
    pad: false,
    layoutStyle: '',
    useWorklet: false,
    dragWorklet: false,
    icons: {
      bow: icon('bow', theme.tokens.accentDeep),
      plus: icon('plus', theme.tokens.surface),
      clip: icon('clip', theme.tokens.ink),
      trash: icon('trash', theme.tokens.surface),
      soundOn: icon('soundOn', theme.tokens.ink),
      soundOff: icon('soundOff', theme.tokens.inkSoft),
      check: icon('check', theme.tokens.accentDeep),
      play: icon('play', theme.tokens.surface),
      us: icon('heart', theme.tokens.accentDeep)
    }
  },
  onLoad() {
    this._layout = layout.attach(this);
    this._memo = { clips: {}, styles: {}, svg: {}, pins: {}, lastYear: {}, recent: {} };
    this._sway = 0;
    this._lastSway = 0;
    this._visible = true;
    this._dirty = false;
    this._sceneShared = null;
    this._trackHandle = null;
    this._dragHandles = null;
    this._sceneOffset = null;
    this._dragVisible = false;
    this._workletBroken = false;
    this._dragWlBroken = false;
    const store = getStore();
    this.store = store;
    const meta = store.snapshot().meta;
    const fastOn = !!(config.workletFast || meta.workletFast);
    const runtime = typeof wx === 'undefined' ? null : wx;
    this._wl = createWorklet({ instance: this, runtime: runtime, enabled: fastOn });
    this._dragWl = createWorklet({ instance: this, runtime: runtime, enabled: fastOn });
    this._wlAvailable = this._wl.available();
    this._dragWlAvailable = this._dragWl.available();
    this._useWorkletNow = this._wlAvailable;
    this._dragWorkletNow = this._dragWlAvailable;
    if (this._useWorkletNow || this._dragWorkletNow) {
      this.setData({ useWorklet: this._useWorkletNow, dragWorklet: this._dragWorkletNow });
    }
    this._clock = motion.createPageClock({ frame: (dt) => this.tickMotion(dt) });
    this.setData({ offset: viewState.readMode('rope').offset });
    if (this._useWorkletNow || this._dragWorkletNow) {
      wx.nextTick(() => {
        if (this._useWorkletNow) this._bindTrack();
        if (this._dragWorkletNow) this._bindDrag();
      });
    }
    this.sync = getApp().globalData.sync;
    this._refreshGate = createRefreshGate({
      canRun: () => this._visible,
      defer: () => { this._dirty = true; },
      run: () => this.refresh()
    });
    this.unsub = store.subscribe(() => this._refreshGate.request());
    this.unsubSync = this.sync.subscribe((s) => {
      this.setData({ syncState: s, pending: this.sync.pending(), uploadPend: this.uploadCount() }, () => this.measure());
    });
    this.refresh();
  },
  onReady() {
    this.measure();
  },
  onShow() {
    this._visible = true;
    if (this._dirty) {
      this._dirty = false;
      this.refresh();
    }
    if (this.data.ropeSway !== 0) this.setData({ ropeSway: 0 });
    // 回来时要等横幅/回忆条等 setData 渲染落定后再重测绳区与纸篓位置
    this.setData(
      { syncState: this.sync.state(), pending: this.sync.pending(), uploadPend: this.uploadCount() },
      () => this.measure()
    );
  },
  onUnload() {
    this._visible = false;
    viewState.writeMode('rope', { offset: this._sceneOffset != null ? this._sceneOffset : this.data.offset });
    this.stopScene();
    this._unbindDrag();
    if (this._dropTimer) {
      clearTimeout(this._dropTimer);
      this._dropTimer = null;
    }
    if (this._wl) this._wl.dispose();
    if (this._dragWl) this._dragWl.dispose();
    if (this.unsub) this.unsub();
    if (this.unsubSync) this.unsubSync();
  },
  onHide() {
    this._visible = false;
    viewState.writeMode('rope', { offset: this._sceneOffset != null ? this._sceneOffset : this.data.offset });
    this.stopScene();
    this.resetDrag();
  },
  onResize(res) {
    if (this.applyLayout) this.applyLayout(res);
  },
  onLayoutChange(m) {
    this._layout = m;
    this.windowHeight = m.height;
    this.windowWidth = m.width;
    this.panning = false;
    this.stopScene();
    this.setData({
      panSpring: false,
      ropeSway: 0,
      drag: { id: null, x: 0, y: 0, left: 0, top: 0, active: false, moved: false },
      dragStyle: '',
      dragShadowStyle: '',
      dragHighlightStyle: '',
      dragItem: { tilt: 0, title: '', count: 0, cover: '', coverId: null, coverMedia: 'image' },
      trashActive: false,
      dropHint: null
    }, () => this.measure());
    this.refresh();
  },
  measure() {
    const q = wx.createSelectorQuery();
    q.select('#ropeArea').boundingClientRect((rect) => {
      if (rect) this.ropeRect = rect;
    });
    q.select('.trashzone').boundingClientRect((rect) => {
      if (rect) this.trashRect = rect;
    });
    q.exec();
  },
  refresh() {
    const store = this.store;
    const state = store.snapshot();
    const albums = store.ropeAlbums();
    const L = this._layout || layout.current();
    const winW = L.width;
    const unit = L.unit;
    const g = layout.ropeGeometry(winW, unit, albums.length);
    const trackW = g.trackW;
    this.ropeG = g;
    this.layout = { winW: winW, albumW: g.albumW, trackW: trackW };
    this.windowHeight = L.height;
    this.windowWidth = winW;
    const maxOffset = Math.min(0, winW - trackW);
    const reduced = !!state.meta.reduceMotion;
    const nextUse = !reduced && this._wlAvailable && !this._workletBroken;
    const nextDrag = !reduced && this._dragWlAvailable && !this._workletBroken && !this._dragWlBroken;
    if (nextUse !== this._useWorkletNow || nextDrag !== this._dragWorkletNow) {
      const wasUse = this._useWorkletNow;
      this._useWorkletNow = nextUse;
      this._dragWorkletNow = nextDrag;
      if (!nextDrag) this._unbindDrag();
      if (!nextUse && wasUse && this._wl && this._trackHandle) {
        this._wl.dispose();
        this._trackHandle = null;
      }
      this.setData({ useWorklet: nextUse, dragWorklet: nextDrag });
      if (nextUse && !wasUse) wx.nextTick(() => this._bindTrack());
    }
    const live = this._sceneOffset != null ? this._sceneOffset : this.data.offset;
    const offset = Math.min(0, Math.max(maxOffset, live));
    this._sceneOffset = offset;
    if (this._useWorkletNow) {
      const shared = this._ensureSceneShared();
      if (shared) shared.offset.value = offset;
    }
    const memo = this._memo;
    const clips = albums.map((a) => {
      const photos = store.albumPhotos(a.id);
      const cover = photos.find((p) => p.id === a.coverId) || photos[0];
      const pt = layout.ropePoint(a.order, g, unit);
      const tilt = layout.ropeTilt(a.id);
      return {
        id: a.id,
        title: a.title,
        count: photos.length,
        cover: cover ? (cover.thumb480 || cover.thumb) : '',
        coverId: cover ? cover.id : null,
        coverMedia: cover ? (cover.media || 'image') : 'image',
        t: pt.t,
        left: pt.left,
        top: pt.top,
        tilt: tilt,
        swayFactor: 4 * pt.t * (1 - pt.t),
        delay: (tilt + 6) * 0.21
      };
    });
    const photos = store.livePhotos();
    const anni = nextAnniversary(state.meta);
    const next = {
      bgUrl: theme.bgUrl(state.meta.bgId),
      days: togetherDays(state.meta),
      anniText: anni ? (anni.days === 0 ? '今天就是纪念日 ♡' : '距纪念日 ' + anni.days + ' 天') : '',
      clips: reuseJson(memo.clips, clips),
      clipStyles: reuseKey(memo.styles, offset + '|' + winW + '|' + reduced + '|' + clips.map((c) => c.id + ':' + c.left).join(','), () => this.sceneStyles(clips, offset, reduced)),
      trackW: trackW,
      ropeSvg: reuseKey(memo.svg, trackW + '|' + unit, () => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(layout.ropeSvg(g, unit, null, 0))),
      ropeSway: this._sway,
      emptyPins: reuseKey(memo.pins, String(unit), () => [0.25, 0.5, 0.75].map((t) => ({ left: t * 100, top: layout.ropeY(t) * unit, swayFactor: 4 * t * (1 - t) }))),
      offset: offset,
      maxOffset: maxOffset,
      empty: clips.length === 0,
      soundOn: state.meta.sound,
      reduceMotion: reduced,
      pending: this.sync ? this.sync.pending() : 0,
      uploadPend: this.uploadCount(),
      lastYear: reuseJson(memo.lastYear, lastYearToday(photos).map((p) => ({
        id: p.id,
        thumb: p.thumb,
        thumb320: p.thumb320 || '',
        caption: p.caption
      }))),
      recent: reuseJson(memo.recent, photos
        .slice()
        .sort((a, b) => (b.takenAt || b.createdAt) - (a.takenAt || a.createdAt))
        .slice(0, 6)
        .map((p) => ({ id: p.id, thumb: p.thumb, thumb320: p.thumb320 || '' })))
    };
    const patch = diffPatch(this.data, next);
    const keys = Object.keys(patch);
    if (!keys.length) return;
    const layoutAffect = keys.some((k) => k === 'empty' || k === 'lastYear' || k === 'recent' || k === 'uploadPend');
    if (layoutAffect) this.setData(patch, () => this.measure());
    else this.setData(patch);
  },
  uploadCount() {
    const meta = this.store && this.store.snapshot ? this.store.snapshot().meta : null;
    if (!meta || !meta.serverUrl) return 0;
    const app = typeof getApp === 'function' ? getApp() : null;
    const up = app && app.globalData ? app.globalData.uploader : null;
    return up && typeof up.pending === 'function' ? up.pending() : 0;
  },
  retryUpload() {
    const sync = getApp().globalData.sync;
    if (sync) sync.retryNow();
    wx.showToast({ title: '已触发上传重试', icon: 'none' });
  },
  toggleSound() {
    const store = this.store;
    store.setMeta({ sound: !store.snapshot().meta.sound });
  },
  openBook(id) {
    this.store.setMeta({ lastAlbumId: id });
    switchMode('/pages/book/book?album=' + id);
  },
  onClipLongPress(e) {
    if (this._drag) this._drag.longPressed = true;
    const id = e.currentTarget.dataset.id;
    const store = this.store;
    const album = store.albumById(id);
    if (!album) return;
    const ropeAlbums = store.ropeAlbums();
    const pos = ropeAlbums.findIndex((a) => a.id === id);
    const items = ['重命名这一夹'];
    if (pos > 0) items.push('左移一位');
    if (pos >= 0 && pos < ropeAlbums.length - 1) items.push('右移一位');
    items.push('夹入更多照片', '移下绳子（保留相册）', '删除整夹');
    wx.showActionSheet({
      itemList: items,
      success: (res) => {
        const label = items[res.tapIndex];
        if (label === '重命名这一夹') {
          wx.showModal({
            title: '重命名',
            editable: true,
            placeholderText: album.title,
            success: (r) => {
              if (r.confirm && r.content) store.renameAlbum(id, r.content);
            }
          });
        } else if (label === '左移一位') {
          this.shiftAlbum(id, -1);
        } else if (label === '右移一位') {
          this.shiftAlbum(id, 1);
        } else if (label === '夹入更多照片') {
          this.appendToAlbum(id);
        } else if (label === '移下绳子（保留相册）') {
          store.setAlbumOnRope(id, false);
        } else if (label === '删除整夹') {
          wx.showModal({
            title: '删除整夹？',
            content: '照片进入回收站，可恢复',
            confirmColor: '#D9534F',
            success: (r) => {
              if (r.confirm) this.deleteAlbumWithUndo(id);
            }
          });
        }
      }
    });
  },
  // 与相邻夹交换 order：先取两端再落值，避免中间态被订阅者读到相同 order 而叠点
  shiftAlbum(id, dir) {
    const albums = this.store.ropeAlbums();
    const i = albums.findIndex((a) => a.id === id);
    if (i < 0) return;
    const j = i + dir;
    if (j < 0 || j >= albums.length) return;
    const a = albums[i].order;
    const b = albums[j].order;
    this.store.setAlbumOrder(albums[j].id, a);
    this.store.setAlbumOrder(id, b);
    sound.play('clip', this.store.snapshot().meta.sound);
    wx.showToast({ title: dir < 0 ? '已左移' : '已右移', icon: 'none' });
  },
  deleteAlbumWithUndo(id) {
    const photoIds = this.store.albumPhotos(id).map((p) => p.id);
    this.store.deleteAlbum(id);
    this._undoAlbum = id;
    this._undoPhotos = photoIds;
    const toast = this.selectComponent('#undoToast');
    if (toast) toast.show({ text: '已删除整夹 ' + photoIds.length + ' 张' });
  },
  onUndoDelete() {
    if (!this._undoAlbum) return;
    this.store.restoreAlbum(this._undoAlbum);
    if (this._undoPhotos && this._undoPhotos.length) this.store.restorePhotos(this._undoPhotos);
    this._undoAlbum = null;
    this._undoPhotos = [];
    wx.showToast({ title: '已恢复', icon: 'none' });
  },
  // 上传统一走半屏：九宫格预览 + 逐张进度/重试 + 文案/日期/位置/补传开关
  openUploadSheet(albumId) {
    this.setData({ sheetOpen: true, sheetAlbum: albumId || '' });
  },
  upload() {
    this.openUploadSheet('');
  },
  appendToAlbum(albumId) {
    this.openUploadSheet(albumId);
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
    let albumId = d.albumId;
    if (!albumId) {
      const album = store.createAlbum({ title: store.nextAlbumTitle() });
      albumId = album.id;
      store.setMeta({ lastAlbumId: albumId });
    }
    const existing = store.albumById(albumId);
    if (!existing || existing.isDeleted) {
      items.forEach((it) => {
        try { fsu.removePhotoFiles(it); } catch (e) {}
      });
      wx.showToast({ title: '这个相册已不存在，照片未加入', icon: 'none' });
      return;
    }
    const created = store.addPhotos(albumId, items);
    const album = store.albumById(albumId);
    if (!created.length || (album && album.isDeleted)) {
      // 夹入的相册可能已被 purge/删除：不能静默吞掉，否则文件成了孤儿
      items.forEach((it) => {
        try { fsu.removePhotoFiles(it); } catch (e) {}
      });
      wx.showToast({ title: '这个相册已不存在，照片未加入', icon: 'none' });
      return;
    }
    sound.play('clip', store.snapshot().meta.sound);
    // 提交后立即推进上传；PC 不可达时走 G 方案密文信箱（spec §14.6）
    sheet.kickUploads(store, typeof getApp === 'function' ? getApp() : null);
    this.flashDrop(albumId);
  },
  flashDrop(albumId) {
    if (this._dropTimer) clearTimeout(this._dropTimer);
    this.setData({ dropId: albumId });
    this._dropTimer = setTimeout(() => {
      this._dropTimer = null;
      this.setData({ dropId: null });
    }, 600);
  },
  openPicker() {
    const photos = this.store.livePhotos();
    this.setData({
      pickerOpen: true,
      pickerSel: [],
      pickerList: photos.map((p) => ({ id: p.id, thumb: p.thumb320 || p.thumb, caption: p.caption }))
    });
  },
  closePicker() {
    this.setData({ pickerOpen: false });
  },
  togglePick(e) {
    const id = e.currentTarget.dataset.id;
    const sel = this.data.pickerSel.slice();
    const idx = sel.indexOf(id);
    if (idx >= 0) sel.splice(idx, 1);
    else sel.push(id);
    this.setData({ pickerSel: sel });
  },
  confirmPick() {
    const sel = this.data.pickerSel;
    if (!sel.length) {
      wx.showToast({ title: '先选几张照片', icon: 'none' });
      return;
    }
    const store = this.store;
    const hasSample = sel.some((id) => {
      const photo = store.photoById(id);
      return !!(photo && photo.sample === true);
    });
    if (hasSample) {
      wx.showToast({ title: '示例照片仅保存在本机，不能夹到绳子上', icon: 'none' });
      return;
    }
    const album = store.createAlbum({ title: '夹入 · ' + dateKey(Date.now()) });
    sel.forEach((id) => store.updatePhoto(id, { albumId: album.id }));
    store.setMeta({ lastAlbumId: album.id });
    sound.play('clip', store.snapshot().meta.sound);
    this.setData({ pickerOpen: false });
    this.flashDrop(album.id);
  },
  seed() {
    wx.showModal({
      title: '载入示例回忆？',
      content: '示例照片仅保存在本机，不会同步给 TA',
      confirmText: '载入',
      success: (res) => {
        if (!res.confirm) return;
        const added = this.store.seedDemo();
        if (!added) {
          wx.showToast({ title: '示例回忆已载入过', icon: 'none' });
          return;
        }
        sound.play('pop', this.store.snapshot().meta.sound);
      }
    });
  },
  onImgError(e) {
    getApp().globalData.rehydrate(e.currentTarget.dataset.id);
  },
  goUs() {
    wx.navigateTo({ url: '/pages/us/us' });
  }
}));