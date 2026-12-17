const { getStore } = require('../../utils/store.js');
const { icon } = require('../../utils/icons.js');
const theme = require('../../theme/starry/theme.js');
const layout = require('../../utils/layout.js');
const { mediaWindow, clampIndex } = require('../../utils/media-window.js');
const { validRect, canReturnToRect } = require('../../utils/lightbox-math.js');
const motion = require('../../utils/motion/index.js');
const { createViewCache } = require('../../utils/view-cache.js');
const { decoratePhoto } = require('../../utils/lightbox-view.js');
const { buildSlots, centerPosition, slotsSignature } = require('./lightbox-slots.js');
const { createLightboxGestures } = require('./lightbox-gestures.js');
const { createLightboxActions } = require('./lightbox-actions.js');

Component({
  properties: {
    ids: { type: Array, value: [] },
    start: { type: Number, value: 0 },
    sourceRect: { type: Object, value: null },
    sourceId: { type: String, value: '' }
  },
  data: {
    list: [],
    slots: [],
    total: 0,
    swiperCurrent: 0,
    swiperCircular: false,
    index: 0,
    zoom: 1,
    entryStyle: '',
    veilOpacity: 1,
    chromeOpacity: 1,
    playingId: '',
    current: null,
    likeCount: 0,
    liked: false,
    comments: [],
    commentCount: 0,
    showComments: false,
    showMeta: false,
    commentBody: '',
    tagInput: '',
    draft: { caption: '', takenAt: '', place: '' },
    pad: false,
    headerTop: 64,
    safeBottom: 0,
    icons: {
      close: icon('close', theme.tokens.surface),
      heart: icon('heart', theme.tokens.surface),
      heartOn: icon('heart', theme.tokens.accent),
      skull: icon('skullheart', theme.tokens.surface),
      skullOn: icon('skullheart', theme.tokens.accent),
      comment: icon('comment', theme.tokens.surface),
      info: icon('info', theme.tokens.surface),
      save: icon('save', theme.tokens.surface),
      trash: icon('trash', theme.tokens.surface),
      plus: icon('plus', theme.tokens.accentDeep)
    }
  },
  observers: {
    'ids, start': function (ids, start) {
      if (!this._attached) return;
      const key = (ids || []).join(',');
      if (key === this._idsKey && start === this._startValue) return;
      this._idsKey = key;
      this._startValue = start;
      this.rebuild(ids, start);
    }
  },
  lifetimes: {
    attached() {
      this.applyLayout();
      this._attached = true;
      this._entryStarted = false;
      this._entryArmedId = '';
      this._settingWindow = false;
      this._settingTimer = null;
      this._visible = true;
      this._dirty = false;
      this._metaEditing = false;
      this._ids = [];
      this._viewCache = createViewCache(decoratePhoto);
      const store = getStore();
      this.unsub = store.subscribe(() => {
        if (!this._visible) {
          this._dirty = true;
          return;
        }
        this.refresh();
      });
      this._clock = motion.createPageClock({ frame: (dt) => this.tickFlip(dt) });
      this._idsKey = (this.data.ids || []).join(',');
      this._startValue = this.data.start;
      this.rebuild(this.data.ids, this.data.start);
    },
    detached() {
      this._attached = false;
      this.pauseVideo();
      if (this._clock) this._clock.cancel('detach');
      if (this._settingTimer) {
        clearTimeout(this._settingTimer);
        this._settingTimer = null;
      }
      this._flipAnim = null;
      if (this.unsub) this.unsub();
    }
  },
  pageLifetimes: {
    resize() {
      this.applyLayout();
    },
    show() {
      this._visible = true;
      if (this._dirty) {
        this._dirty = false;
        this.refresh();
      }
    },
    hide() {
      this._visible = false;
      this.pauseVideo();
      if (this._flipAnim) {
        const anim = this._flipAnim;
        this.resetEntry();
        if (anim.done) anim.done();
        return;
      }
      if (this._clock) this._clock.cancel('hide');
    }
  },
  methods: Object.assign({}, createLightboxGestures(), createLightboxActions(), {
    applyLayout() {
      const m = layout.current();
      const patch = {};
      if (this.data.pad !== m.pad) patch.pad = m.pad;
      if (this.data.headerTop !== m.headerTop) patch.headerTop = m.headerTop;
      if (this.data.safeBottom !== m.safeBottom) patch.safeBottom = m.safeBottom;
      if (Object.keys(patch).length) this.setData(patch);
    },
    rebuild(ids, start) {
      const store = getStore();
      this._ids = (ids || []).filter((id) => {
        const p = store.photoById(id);
        return p && !p.isDeleted;
      });
      if (this._viewCache) this._viewCache.clear();
      const index = clampIndex(this._ids.length, start);
      const patch = { total: this._ids.length, index: index };
      if (!this._entryStarted && this._ids[index]) {
        const entry = this.entryPatch(this._ids[index]);
        Object.keys(entry).forEach((key) => {
          patch[key] = entry[key];
        });
        this._entryArmedId = this.entryEligible(this._ids[index]) ? this._ids[index] : '';
      }
      this.setData(patch, () => this.refresh(index));
    },
    decorate(id, revision) {
      const p = getStore().photoById(id);
      if (!p || p.isDeleted) return null;
      if (!this._viewCache) this._viewCache = createViewCache(decoratePhoto);
      return this._viewCache.get(p, revision);
    },
    refresh(requestedIndex, opts) {
      const options = opts || {};
      const store = getStore();
      const revision = store.revision();
      const previousId = this.data.current && this.data.current.id;
      const fromSwiper = options.fromSwiper === true;
      if (this._ids.length) {
        const live = this._ids.filter((id) => {
          const p = store.photoById(id);
          return p && !p.isDeleted;
        });
        if (live.length !== this._ids.length) this._ids = live;
      }
      let wanted = requestedIndex === undefined ? this.data.index : requestedIndex;
      if (requestedIndex === undefined && previousId) {
        const same = this._ids.indexOf(previousId);
        if (same >= 0) wanted = same;
      }
      if (!this._ids.length) {
        this.triggerEvent('close');
        return;
      }
      const win = mediaWindow(this._ids, wanted);
      const index = win.globalIndex;
      const current = this.decorate(win.current, revision);
      if (!current) {
        this.rebuild(this._ids, index);
        return;
      }
      const total = this._ids.length;
      const photoChanged = previousId !== current.id;
      const existingSlots = Array.isArray(this.data.slots) ? this.data.slots : [];
      let position = 0;
      if (total >= 3) {
        if (fromSwiper && Number.isInteger(options.position)) {
          position = ((options.position % 3) + 3) % 3;
        } else {
          const prevPos = centerPosition(existingSlots);
          position = prevPos >= 0 && prevPos <= 2 ? prevPos : 0;
        }
      } else if (total === 2) {
        position = index;
      }
      const decorate = (id) => this.decorate(id, revision);
      const slots = buildSlots(win, position, decorate, current);
      let swiperCurrent = 0;
      if (total >= 3) swiperCurrent = position;
      else if (total === 2) swiperCurrent = Math.max(0, slots.findIndex((s) => s.slot === 0));
      else swiperCurrent = 0;

      const commentsRaw = store.commentsFor(current.id);
      const me = store.snapshot().meta.me || {};
      const comments = commentsRaw.map((c) => Object.assign({}, c, { mine: c.authorId === me.id }));
      const likeCount = store.likeCount(current.id);
      const liked = store.likedBy(current.id);

      const patch = {};
      if (slotsSignature(slots) !== slotsSignature(existingSlots)) patch.slots = slots;
      if (this.data.swiperCurrent !== swiperCurrent) patch.swiperCurrent = swiperCurrent;
      const circular = total >= 3;
      if (this.data.swiperCircular !== circular) patch.swiperCircular = circular;
      if (this.data.total !== total) patch.total = total;
      if (this.data.index !== index) patch.index = index;
      const currentSig = JSON.stringify(current);
      const previousSig = this._currentSig !== undefined ? this._currentSig : JSON.stringify(this.data.current);
      if (previousSig !== currentSig) patch.current = current;
      this._currentSig = currentSig;
      if (this.data.likeCount !== likeCount) patch.likeCount = likeCount;
      if (this.data.liked !== liked) patch.liked = liked;
      if (JSON.stringify(this.data.comments) !== JSON.stringify(comments)) patch.comments = comments;
      if (this.data.commentCount !== comments.length) patch.commentCount = comments.length;

      if (photoChanged) {
        this._lastMediaTap = 0;
        this._place = null;
        this._metaDate = null;
        this._metaBase = null;
        this._metaEditing = false;
        this._zoom = 1;
        patch.zoom = 1;
        patch.playingId = '';
        patch.showComments = false;
        patch.showMeta = false;
        patch.commentBody = '';
        patch.tagInput = '';
        patch.draft = { caption: '', takenAt: '', place: '' };
      }
      if (!this._entryStarted) {
        const entry = this.entryPatch(current);
        Object.keys(entry).forEach((key) => {
          if (this.data[key] !== entry[key]) patch[key] = entry[key];
        });
        if (this.entryEligible(current)) this._entryArmedId = current.id;
      }

      const lengthChanged = patch.slots !== undefined && patch.slots.length !== existingSlots.length;
      const programmatic = !fromSwiper && (patch.swiperCurrent !== undefined || patch.swiperCircular !== undefined || lengthChanged);
      if (programmatic) this._settingWindow = true;
      const apply = () => {
        if (programmatic) {
          if (this._settingTimer) clearTimeout(this._settingTimer);
          this._settingTimer = setTimeout(() => {
            this._settingTimer = null;
            this._settingWindow = false;
          }, 60);
        }
        if (this._attached) this.ensureCurrentComp(current);
        if (this._attached && !this._entryStarted) this.startEntry();
      };
      if (Object.keys(patch).length) this.setData(patch, apply);
      else apply();
    },
    close() {
      this.flushMetaDraft();
      if (this.data.showMeta || this.data.showComments) {
        this.setData({ showMeta: false, showComments: false });
      }
      const rect = this.data.sourceRect;
      const reduced = getStore().snapshot().meta.reduceMotion;
      const cur = this.data.current;
      const canAnimate = !reduced && validRect(rect) && !!cur && this.data.sourceId === cur.id && canReturnToRect(rect, layout.current());
      if (!canAnimate) {
        this.pauseVideo();
        if (this._clock) this._clock.cancel('close');
        this._flipAnim = null;
        this._entryArmedId = '';
        // 清掉残留入场态：组件可能在上次入场未完成时被直接关闭，下次打开不能继承半透明 transform。
        this.setData({ entryStyle: '', veilOpacity: 1, chromeOpacity: 1 }, () => this.triggerEvent('close'));
        return;
      }
      this.pauseVideo();
      const from = this._flipAnim ? this._flipAnim.spring.getState().value : 1;
      this.runFlip(from, 0, () => this.triggerEvent('close'));
    },
    noop() {},
    onImgError(e) {
      const id = e.currentTarget.dataset.id;
      const app = typeof getApp === 'function' ? getApp() : null;
      const current = this.data.current;
      if (current && current.id === id) this.ensureCurrentComp(current);
      if (app && app.globalData && typeof app.globalData.rehydrate === 'function') app.globalData.rehydrate(id);
    },
  })
});
