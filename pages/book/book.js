const { getStore } = require('../../utils/store.js');
const { icon } = require('../../utils/icons.js');
const { dateLabel } = require('../../utils/format.js');
const sound = require('../../utils/sound.js');
const theme = require('../../theme/starry/theme.js');
const { draftPatch, TEXT_FIELDS } = require('../../utils/book-draft.js');
const { bookSpreads } = require('../../utils/book-view.js');
const { DEPTH, stackWindow } = require('../../utils/book-stack.js');
const { preloadNeighbors } = require('../../utils/media-window.js');
const fsu = require('../../utils/fs.js');
const sheet = require('../../utils/upload-sheet.js');
const layout = require('../../utils/layout.js');
const viewState = require('../../utils/view-state.js');
const { switchMode } = require('../../utils/route.js');
const { diffPatch, reuseJson } = require('../../utils/render-diff.js');
const { createWorklet } = require('../../utils/worklet.js');
const config = require('../../utils/config.js');
const { createFlipHandlers } = require('./flip-handlers.js');
const { createRefreshGate } = require('../../utils/frame-refresh.js');

Page(Object.assign({}, createFlipHandlers(), {
  data: {
    bgUrl: theme.bgUrl('bg-01'),
    albumTitle: '',
    albumId: '',
    empty: false,
    sheetOpen: false,
    spreadCount: 0,
    spread: null,
    index: 0,
    following: false,
    followDir: 'next',
    followStyle: '',
    followShade: 0,
    followGloss: 0,
    followBack: false,
    flipPage: null,
    flipCover: false,
    preview: null,
    previewOpacity: 0,
    landing: false,
    shadowStyle: '',
    stackUnder: [],
    noteSheet: false,
    lightboxOpen: false,
    lightboxIds: [],
    lightboxStart: 0,
    lightboxRect: null,
    lightboxSourceId: '',
    preload: [],
    likeCount: 0,
    liked: false,
    comments: [],
    commentBody: '',
    tagInput: '',
    noteDraft: '',
    captionDraft: '',
    placeDraft: '',
    rangeText: '',
    coverThumb: '',
    coverId: null,
    coverMedia: 'image',
    syncState: 'local',
    pending: 0,
    pad: false,
    short: false,
    landscape: false,
    layoutStyle: '',
    useWorklet: false,
    icons: {
      bow: icon('bow', theme.tokens.accentDeep),
      skull: icon('skullheart', theme.tokens.ink),
      skullOn: icon('skullheart', theme.tokens.accentDeep),
      plus: icon('plus', theme.tokens.surface),
      play: icon('play', theme.tokens.surface),
      trash: icon('trash', theme.tokens.danger),
      comment: icon('comment', theme.tokens.ink)
    }
  },
  onLoad(options) {
    this._layout = layout.attach(this);
    this.store = getStore();
    const meta = this.store.snapshot().meta;
    this._fastOn = !!(config.workletFast || meta.workletFast);
    this._wl = createWorklet({ instance: this, runtime: typeof wx === 'undefined' ? null : wx, enabled: this._fastOn });
    this._useWorkletNow = this._wl.available();
    this._paintShared = null;
    this._paintHandles = null;
    this._paintBroken = false;
    if (this._useWorkletNow) this.setData({ useWorklet: true });
    const ratio = layout.bookLeafRatio(this._layout);
    this.setData({
      short: this._layout.height < 560,
      landscape: this._layout.landscape,
      portrait: ratio !== 0.5
    });
    this._leafRatio = ratio;
    this._leafHalf = layout.bookLeafHalf(this._layout, ratio);
    this._leafHalfRight = layout.bookLeafHalf(this._layout, 1 - ratio);
    this._stageHalf = this._leafHalf + this._leafHalfRight;
    this.albumId = options.album;
    if (this.data.albumId !== this.albumId) this.setData({ albumId: this.albumId });
    this._memo = { spread: {}, comments: {}, stackUnder: {}, preload: {} };
    this._drafts = Object.create(null);
    this._draftTimers = Object.create(null);
    this._visible = true;
    this._dirty = false;
    this._paintTimer = null;
    this._spreads = [];
    this._current = null;
    this._album = null;
    const saved = viewState.readMode('book')[this.albumId];
    this._restoreIndex = saved && Number.isInteger(saved.index) ? saved.index : null;
    this.store.setMeta({ lastAlbumId: this.albumId });
    this.sync = getApp().globalData.sync;
    this._refreshGate = createRefreshGate({
      canRun: () => this._visible,
      defer: () => { this._dirty = true; },
      run: () => this.refresh()
    });
    this.unsub = this.store.subscribe(() => {
      if (this._suppressStoreRefresh) return;
      this._refreshGate.request();
    });
    this.unsubSync = this.sync.subscribe((s) => {
      this.setData({ syncState: s, pending: this.sync.pending() });
    });
    this.refresh();
  },
  onShow() {
    this._visible = true;
    if (this._dirty) {
      this._dirty = false;
      this.refresh();
    }
    this.setData({ syncState: this.sync.state(), pending: this.sync.pending() });
  },
  onHide() {
    this._visible = false;
    this.flushDrafts();
    this._stopFlip(true);
  },
  onResize(res) {
    if (this.applyLayout) this.applyLayout(res);
  },
  onLayoutChange(m) {
    this._layout = m;
    const ratio = layout.bookLeafRatio(m);
    const portrait = ratio !== 0.5;
    this.setData({
      short: m.height < 560,
      landscape: m.landscape,
      portrait: portrait,
      preload: this.preloadPatch(this.data.index, this.data.spread, this.data.stackUnder, portrait)
    });
    this._leafRatio = ratio;
    this._leafHalf = layout.bookLeafHalf(m, ratio);
    this._leafHalfRight = layout.bookLeafHalf(m, 1 - ratio);
    this._stageHalf = this._leafHalf + this._leafHalfRight;
    this._stopFlip(true);
  },
  onUnload() {
    this._visible = false;
    this.flushDrafts();
    viewState.writeMode('book', { [this.albumId]: { index: this.data.index } });
    if (this.unsub) this.unsub();
    if (this.unsubSync) this.unsubSync();
    Object.keys(this._draftTimers || {}).forEach((id) => clearTimeout(this._draftTimers[id]));
    if (this._landTimer) clearTimeout(this._landTimer);
    if (this._lightboxTimer) {
      clearTimeout(this._lightboxTimer);
      this._lightboxTimer = null;
    }
    this._lightboxSeq = (this._lightboxSeq || 0) + 1;
    this._stopFlip(false);
  },
  refresh() {
    const store = this.store;
    const album = store.albumById(this.albumId);
    if (!album || album.isDeleted) {
      switchMode('/pages/rope/rope');
      return;
    }
    const photos = store.albumPhotos(this.albumId);
    const spreads = bookSpreads(photos).map((s) => (
      s.type === 'page'
        ? Object.assign({}, s, { liked: store.likedBy(s.id), likeCount: store.likeCount(s.id) })
        : s
    ));
    this._spreads = spreads;
    this._album = album;
    const preloadSrc = {};
    photos.forEach((p) => {
      if (p && p.id) preloadSrc[p.id] = p.thumb || p.compPath || p.path || '';
    });
    this._preloadSource = (spread) => preloadSrc[spread.id] || spread.thumb || spread.compPath || spread.path || '';
    const wanted = this._restoreIndex == null ? this.data.index : this._restoreIndex;
    const index = Math.max(0, Math.min(wanted, spreads.length - 1));
    this._restoreIndex = null;
    const dates = photos.map((p) => p.takenAt).sort();
    const cover = photos.find((p) => p.id === album.coverId) || photos[0] || null;
    const reduced = !!store.snapshot().meta.reduceMotion;
    const nextUse = !reduced && !this._paintBroken && !!this._wl && this._wl.available();
    if (nextUse !== this._useWorkletNow) {
      this._useWorkletNow = nextUse;
      if (!nextUse) this._unbindPaint();
      if (this.data.useWorklet !== nextUse) this.setData({ useWorklet: nextUse });
    }
    const spreadState = this.spreadPatch(index);
    if (this.data.following && this._flip && this._flip.reveal) spreadState.stackUnder = this._flip.reveal;
    const next = Object.assign({
      bgUrl: theme.bgUrl(store.snapshot().meta.bgId),
      albumTitle: album.title,
      empty: photos.length === 0,
      spreadCount: spreads.length,
      reduceMotion: reduced,
      rangeText: dates.length ? dateLabel(dates[0]) + ' — ' + dateLabel(dates[dates.length - 1]) : '',
      coverThumb: cover ? cover.thumb : '',
      coverId: cover ? cover.id : null,
      coverMedia: cover ? (cover.media || 'image') : 'image'
    }, spreadState);
    const memo = this._memo;
    next.spread = reuseJson(memo.spread, next.spread);
    next.comments = reuseJson(memo.comments, next.comments);
    next.stackUnder = reuseJson(memo.stackUnder, next.stackUnder);
    if (!memo.preload) memo.preload = {};
    next.preload = reuseJson(memo.preload, next.preload);
    const patch = diffPatch(this.data, next);
    if (Object.keys(patch).length) this.setData(patch);
  },
  spreadPatch(i) {
    const spread = (this._spreads || [])[i] || null;
    const previous = this._current;
    const current = spread && spread.type === 'page' ? spread : null;
    this._current = current;
    const switched = !!previous && (!current || current.id !== previous.id);
    if (switched) this.flushDraft(previous.id);
    const draft = (current && this._drafts[current.id]) || {};
    const stackUnder = stackWindow(this._spreads, i, DEPTH);
    const patch = {
      index: i,
      spread: spread,
      noteDraft: current ? (draft.note === undefined ? current.note : draft.note) : '',
      captionDraft: current ? (draft.caption === undefined ? current.caption : draft.caption) : '',
      placeDraft: current ? (draft.place === undefined ? current.place : draft.place) : '',
      likeCount: current ? this.store.likeCount(current.id) : 0,
      liked: current ? this.store.likedBy(current.id) : false,
      comments: current ? this.store.commentsFor(current.id) : [],
      stackUnder: stackUnder,
      preload: this.preloadPatch(i, spread, stackUnder)
    };
    if (switched) {
      patch.tagInput = '';
      patch.commentBody = '';
    }
    return patch;
  },
  preloadPatch(i, spread, stackUnder, portrait) {
    // 竖屏层叠卡已经渲染后续 stackUnder 卡片，避免重复预加载同一批缩略图
    const stack = portrait === undefined ? this.data.portrait : portrait;
    const skipIds = stack && spread && spread.type === 'page'
      ? (stackUnder || []).map((card) => card && card.id).filter(Boolean)
      : [];
    return preloadNeighbors(this._spreads, i, { skipIds: skipIds, resolve: this._preloadSource });
  },
  _coverCard() {
    return {
      id: this.data.coverId,
      media: this.data.coverMedia,
      thumb: this.data.coverThumb,
      dateText: this.data.rangeText,
      caption: this.data.albumTitle
    };
  },
  openLightbox() {
    const pages = this._spreads.filter((s) => s.type === 'page').map((s) => s.id);
    if (!pages.length) return;
    const cur = this.data.spread;
    const isPage = !!(cur && cur.type === 'page');
    const sourceId = isPage ? cur.id : (this.data.coverId || '');
    const start = isPage ? Math.max(0, pages.indexOf(cur.id)) : 0;
    const selector = isPage ? (this.data.portrait ? '#bookStackPhoto' : '#bookLeafPhoto') : '.cover-frame';
    const seq = (this._lightboxSeq = (this._lightboxSeq || 0) + 1);
    const open = (rect) => {
      if (this._lightboxSeq !== seq) return;
      if (this._lightboxTimer) {
        clearTimeout(this._lightboxTimer);
        this._lightboxTimer = null;
      }
      this.setData({
        lightboxOpen: true,
        lightboxIds: pages,
        lightboxStart: start,
        lightboxRect: rect || null,
        lightboxSourceId: sourceId
      });
    };
    this.measureRect(selector, open);
  },
  measureRect(selector, done) {
    let finished = false;
    let timer = null;
    const finish = (rect) => {
      if (finished) return;
      finished = true;
      if (timer) {
        clearTimeout(timer);
        if (this._lightboxTimer === timer) this._lightboxTimer = null;
      }
      done(rect || null);
    };
    if (typeof wx === 'undefined' || !wx || typeof wx.createSelectorQuery !== 'function') {
      finish(null);
      return;
    }
    if (typeof setTimeout === 'function') {
      timer = setTimeout(() => finish(null), 80);
      this._lightboxTimer = timer;
    }
    try {
      const query = wx.createSelectorQuery();
      const node = query && typeof query.select === 'function' ? query.select(selector) : null;
      const rectQuery = node && typeof node.boundingClientRect === 'function'
        ? node.boundingClientRect((rect) => finish(rect))
        : null;
      const runner = rectQuery && typeof rectQuery.exec === 'function' ? rectQuery : query;
      if (runner && typeof runner.exec === 'function') {
        runner.exec((res) => {
          const hit = Array.isArray(res) ? res[0] : res;
          finish(hit || null);
        });
      } else {
        finish(null);
      }
    } catch (err) {
      finish(null);
    }
  },
  closeLightbox() {
    this._lightboxSeq = (this._lightboxSeq || 0) + 1;
    if (this._lightboxTimer) {
      clearTimeout(this._lightboxTimer);
      this._lightboxTimer = null;
    }
    this.setData({ lightboxOpen: false, lightboxRect: null, lightboxSourceId: '' });
  },
  openNote() {
    if (!this._current) return;
    this.setData({ noteSheet: true });
  },
  closeNote() {
    this.setData({ noteSheet: false });
  },
  onLightboxDeleted() {
    this.setData({ lightboxRect: null, lightboxSourceId: '' });
  },
  onImgError(e) {
    getApp().globalData.rehydrate(e.currentTarget.dataset.id);
  },
  rename() {
    wx.showModal({
      title: '重命名这一夹',
      editable: true,
      placeholderText: this.data.albumTitle,
      success: (res) => {
        if (res.confirm && res.content) this.store.renameAlbum(this.albumId, res.content);
      }
    });
  },
  queueDraft(field, value) {
    if (!this._current) return;
    const id = this._current.id;
    const draft = this._drafts[id] || (this._drafts[id] = {});
    draft[field] = value;
    const patch = {};
    patch[field + 'Draft'] = value;
    this.setData(patch);
    if (this._draftTimers[id]) clearTimeout(this._draftTimers[id]);
    this._draftTimers[id] = setTimeout(() => this.flushDraft(id), 450);
  },
  flushDraft(id) {
    if (!id || !this._drafts[id]) return;
    if (this._draftTimers[id]) clearTimeout(this._draftTimers[id]);
    delete this._draftTimers[id];
    const draft = this._drafts[id];
    delete this._drafts[id];
    if (Object.keys(draft).length) this.commitLocalPatch(id, draft);
  },
  flushDrafts() {
    Object.keys(this._drafts || {}).forEach((id) => this.flushDraft(id));
  },
  commitLocalPatch(id, patch) {
    if (typeof this.store.photoById === 'function') {
      const photo = this.store.photoById(id);
      if (!photo || photo.isDeleted) return;
    }
    const patchable = Object.keys(patch).every((key) => TEXT_FIELDS.indexOf(key) >= 0 || key === 'takenAt');
    const suppress = this._visible && patchable;
    this._suppressStoreRefresh = suppress;
    let updated = null;
    try {
      updated = this.store.updatePhoto(id, patch);
    } finally {
      this._suppressStoreRefresh = false;
    }
    if (suppress && this._visible && updated) this.applyDraftPatch(id, patch);
  },
  applyDraftPatch(id, draft) {
    const spreads = this._spreads || [];
    const index = spreads.findIndex((item) => item && item.id === id);
    if (index < 0) return;
    const { next, changed } = draftPatch(spreads[index], draft);
    if (!Object.keys(changed).length) return;
    const updated = Object.assign({}, spreads[index], next);
    spreads[index] = updated;
    if (this._current && this._current.id === id) {
      this._current = updated;
      this.setData({ spread: updated });
    }
  },
  onNote(e) {
    this.queueDraft('note', e.detail.value);
  },
  onTagInput(e) {
    this.setData({ tagInput: e.detail.value });
  },
  addTag() {
    if (!this._current) return;
    this.store.addTag(this._current.id, this.data.tagInput);
    this.setData({ tagInput: '' });
  },
  removeTag(e) {
    if (!this._current) return;
    this.store.removeTag(this._current.id, e.currentTarget.dataset.tag);
  },
  onCaption(e) {
    this.queueDraft('caption', e.detail.value);
  },
  onPlace(e) {
    this.queueDraft('place', e.detail.value);
  },
  onDate(e) {
    if (!this._current) return;
    this.commitLocalPatch(this._current.id, {
      takenAt: new Date(e.detail.value.replace(/-/g, '/')).getTime()
    });
  },
  like() {
    if (!this._current) return;
    const on = this.store.toggleLike(this._current.id);
    sound.play(on ? 'pop' : 'clip', this.store.snapshot().meta.sound);
  },
  onComment(e) {
    this.setData({ commentBody: e.detail.value });
  },
  sendComment() {
    if (!this._current) return;
    const created = this.store.addComment(this._current.id, this.data.commentBody);
    if (created) {
      sound.play('pop', this.store.snapshot().meta.sound);
      this.setData({ commentBody: '' });
    }
  },
  delComment(e) {
    const id = e.currentTarget.dataset.id;
    const comment = this.store.snapshot().comments.find((c) => c.id === id);
    if (!comment) return;
    if (comment.authorId !== this.store.snapshot().meta.me.id) {
      wx.showToast({ title: '只能删除自己的评论', icon: 'none' });
      return;
    }
    this.store.deleteComment(id);
  },
  addPhoto() {
    const open = () => this.setData({ sheetOpen: true });
    if (wx.requirePrivacyAuthorize) {
      wx.requirePrivacyAuthorize({ success: open, fail: () => wx.showToast({ title: '需要隐私授权', icon: 'none' }) });
    } else {
      open();
    }
  },
  onSheetClose() {
    this.setData({ sheetOpen: false });
  },
  onSheetConfirm(e) {
    const d = e.detail || {};
    const items = d.items || [];
    this.setData({ sheetOpen: false });
    if (!items.length) return;
    const reclaim = (list) => {
      list.forEach((it) => {
        try { fsu.removePhotoFiles(it); } catch (err) {}
      });
    };
    const album = this.store.albumById(this.albumId);
    if (!album || album.isDeleted) {
      reclaim(items);
      wx.showToast({ title: '这个相册已不存在，照片未加入', icon: 'none' });
      return;
    }
    const created = this.store.addPhotos(this.albumId, items);
    if (!created.length) {
      // 相册已被 purge/删除时 addPhotos 会静默返回空；不提示就是“看似加入成功、其实没入册”
      reclaim(items);
      wx.showToast({ title: '这个相册已不存在，照片未加入', icon: 'none' });
      return;
    }
    sound.play('clip', this.store.snapshot().meta.sound);
    this.refresh();
    this.flipTo(this._spreads.length - 1);
    sheet.kickUploads(this.store, typeof getApp === 'function' ? getApp() : null);
  },
  noop() {},
  deletePage() {
    if (!this._current) return;
    const id = this._current.id;
    wx.showModal({
      title: '删除这一页？',
      content: '照片进入回收站，可恢复',
      confirmColor: '#D9534F',
      success: (res) => {
        if (res.confirm) {
          this.store.deletePhoto(id);
          this.setData({
            index: Math.max(0, this.data.index - 1),
            lightboxRect: null,
            lightboxSourceId: ''
          });
        }
      }
    });
  }
}));