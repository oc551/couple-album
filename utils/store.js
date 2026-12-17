const { uid } = require('./id.js');
const { dateKey, isValidDateStr } = require('./format.js');
const { ropeNextOrder } = require('./layout.js');
const { createOutbox } = require('./store/outbox.js');
const { createSocial } = require('./store/social.js');
const { createExtras } = require('./store/extras.js');
const { createOss } = require('./store/oss.js');
const { createSeed } = require('./store/seed.js');
const { createAlbums } = require('./store/albums.js');
const { createPhotos } = require('./store/photos.js');
const { createRemote, sanitizeProfiles } = require('./store/remote.js');

const KEYS = ['meta', 'albums', 'photos', 'comments', 'likes', 'anniversaries', 'wishes', 'checkins', 'outbox', 'failed', 'seq', 'cursor', 'ossPool'];
const LOAD_KEYS = ['meta', 'seq', 'cursor', 'albums', 'comments', 'likes', 'anniversaries', 'wishes', 'checkins', 'failed', 'outbox', 'photos', 'ossPool'];
const ENTITY_KEYS = {
  meta: 'meta',
  album: 'albums',
  photo: 'photos',
  comment: 'comments',
  like: 'likes',
  anniversary: 'anniversaries',
  wish: 'wishes',
  checkin: 'checkins'
};
const ENTITY_KEY_LIST = Array.from(new Set(Object.keys(ENTITY_KEYS).map((k) => ENTITY_KEYS[k])));
const SYNCED_META = ['bgId', 'togetherSince', 'profiles'];

function wxStorage() {
  return {
    get(key) {
      try {
        const v = wx.getStorageSync(key);
        return v === '' || v === undefined ? null : v;
      } catch (e) {
        return null;
      }
    },
    set(key, value) {
      wx.setStorageSync(key, value);
    }
  };
}

function memoryStorage() {
  const map = new Map();
  return {
    get(key) {
      return map.has(key) ? map.get(key) : null;
    },
    set(key, value) {
      map.set(key, value);
    }
  };
}

function defaultMeta() {
  return {
    togetherSince: '2022-02-22',
    bgId: 'bg-01',
    cols: 3,
    sound: true,
    reduceMotion: false,
    cacheLimitMB: 500,
    serverUrl: '',
    token: '',
    coupleId: '',
    partnerId: '',
    onboarded: false,
    pendingInviteCode: '',
    profiles: {},
    lastAlbumId: null,
    seeded: false,
    me: { id: 'u-me', name: '我' },
    partner: { id: 'u-her', name: '她' }
  };
}

function partnerIdFromCouple(couple, myId) {
  if (!couple || typeof couple !== 'object' || !myId) return '';
  const a = couple.member_a !== undefined ? couple.member_a : couple.memberA;
  const b = couple.member_b !== undefined ? couple.member_b : couple.memberB;
  if (a === myId && b) return b;
  if (b === myId && a) return a;
  return '';
}

function sanitizeMetaPatch(patch) {
  const clean = {};
  Object.keys(patch || {}).forEach((k) => {
    if (k === 'togetherSince') {
      if (isValidDateStr(patch.togetherSince)) clean.togetherSince = patch.togetherSince;
      return;
    }
    if (k === 'profiles') {
      const cleanProfiles = sanitizeProfiles(patch.profiles);
      if (cleanProfiles) clean.profiles = cleanProfiles;
      return;
    }
    clean[k] = patch[k];
  });
  return clean;
}

function cloneMetaValue(value) {
  return value && typeof value === 'object' ? JSON.parse(JSON.stringify(value)) : value;
}

function createStore(storage, opts) {
  const st = storage || memoryStorage();
  const listeners = new Set();
  let revision = 0;
  // 派生索引：不进入 snapshot、不落盘；revision 变化后惰性重建
  let photoIndex = new Map();
  let derivedRev = -1;
  let liveCache = null;
  let deletedCache = null;
  let albumGroup = null;
  let likesCount = null;
  let commentsGroup = null;
  const state = {
    meta: defaultMeta(),
    albums: [],
    photos: [],
    comments: [],
    likes: [],
    anniversaries: [],
    wishes: [],
    checkins: [],
    outbox: [],
    failed: [],
    seq: 0,
    cursor: 0,
    ossPool: []
  };

  function load() {
    LOAD_KEYS.forEach((k) => {
      const v = st.get('ca.v1.' + k);
      if (v !== null && v !== undefined) state[k] = v;
    });
    state.meta = Object.assign(defaultMeta(), state.meta || {});
    rebuildPhotoIndex();
    migrateLegacyBgPaths();
    migratePiledRopeOrders();
  }

  // 旧版种子把背景源图路径写进 path/thumb；源图已不入包，加载时必须改指 opt/
  function migrateLegacyBgPaths() {
    const migration = opts && opts.legacyBgMigration !== undefined
      ? opts.legacyBgMigration : require('./platform/mp-seed.js').legacyBgMigration();
    if (migration === null) return;
    const OLD = migration.oldPrefix;
    const NEW = migration.newPrefix;
    state.photos.forEach((p) => {
      let hit = false;
      ['path', 'thumb'].forEach((k) => {
        if (typeof p[k] === 'string' && p[k].indexOf(OLD) === 0) {
          p[k] = NEW + p[k].slice(OLD.length);
          hit = true;
        }
      });
      if (hit) commit('upsert', 'photo', p.id, p);
    });
  }

  // 旧版 nextRopeOrder 在 0.92 饱和，老数据里多夹同 order 会叠成一个点；加载时摊开一次
  function migratePiledRopeOrders() {
    const list = state.albums.filter((a) => !a.isDeleted && a.onRope).sort((a, b) => a.order - b.order);
    const seen = new Set();
    let piled = false;
    list.forEach((a) => {
      if (seen.has(a.order)) piled = true;
      seen.add(a.order);
    });
    if (!piled) return;
    list.forEach((a, i) => {
      a.order = (i + 1) / (list.length + 1);
      commit('upsert', 'album', a.id, a);
    });
  }

  function persist(keys) {
    const list = keys && keys.length ? Array.from(new Set(keys)) : KEYS;
    list.forEach((k) => st.set('ca.v1.' + k, state[k]));
  }

  // 队列先落盘：实体写失败时宁可重放 op，也不要本地改了却没进 outbox。
  function rebuildPhotoIndex() {
    photoIndex = new Map();
    state.photos.forEach((p) => photoIndex.set(p.id, p));
  }

  // 读多写少：一次全量扫描换掉每次查询 O(n)。mutation 后 revision 自增，下一次读取重建
  function ensureDerived() {
    if (derivedRev === revision) return;
    const live = [];
    const deleted = [];
    const byAlbum = new Map();
    state.photos.forEach((p) => {
      if (p.isDeleted) {
        deleted.push(p);
        return;
      }
      live.push(p);
      let list = byAlbum.get(p.albumId);
      if (!list) {
        list = [];
        byAlbum.set(p.albumId, list);
      }
      list.push(p);
    });
    byAlbum.forEach((list) => list.sort((a, b) => a.createdAt - b.createdAt));
    deleted.sort((a, b) => b.deletedAt - a.deletedAt);
    const counts = new Map();
    state.likes.forEach((l) => counts.set(l.photoId, (counts.get(l.photoId) || 0) + 1));
    const comments = new Map();
    state.comments.forEach((c) => {
      if (c.isDeleted) return;
      let list = comments.get(c.photoId);
      if (!list) {
        list = [];
        comments.set(c.photoId, list);
      }
      list.push(c);
    });
    comments.forEach((list) => list.sort((a, b) => a.createdAt - b.createdAt));
    liveCache = live;
    deletedCache = deleted;
    albumGroup = byAlbum;
    likesCount = counts;
    commentsGroup = comments;
    derivedRev = revision;
  }

  function derivedCaches() {
    ensureDerived();
    return {
      liveCache: liveCache,
      deletedCache: deletedCache,
      albumGroup: albumGroup,
      likesCount: likesCount,
      commentsGroup: commentsGroup
    };
  }

  function persistQueue() {
    st.set('ca.v1.outbox', state.outbox);
    st.set('ca.v1.seq', state.seq);
  }

  function persistEntities(keys) {
    const list = keys && keys.length ? Array.from(new Set(keys)) : ENTITY_KEY_LIST;
    list.forEach((k) => st.set('ca.v1.' + k, state[k]));
  }

  function notify() {
    revision += 1;
    listeners.forEach((fn) => fn(state));
  }

  function commit(op, entity, id, payload) {
    commitMany([{ op: op, entity: entity, id: id, payload: payload }]);
  }

  function isSamplePhotoId(photoId) {
    if (!photoId) return false;
    const photo = photoIndex.get(photoId);
    return !!(photo && photo.sample === true);
  }

  // 示例实体只属于本机：后续编辑/删除/互动仍改本地状态，但永不入 outbox/seq
  function isSampleEntry(e) {
    if (!e) return false;
    if (e.sample === true) return true;
    const payload = e.payload && typeof e.payload === 'object' ? e.payload : null;
    if (payload && payload.sample === true) return true;
    if (e.entity === 'photo') {
      const cur = photoIndex.get(e.id);
      return !!(cur && cur.sample === true);
    }
    if (e.entity === 'album') {
      const cur = state.albums.find((a) => a.id === e.id);
      return !!(cur && cur.sample === true);
    }
    if (e.entity === 'comment') {
      const cur = state.comments.find((c) => c.id === e.id);
      if (cur && cur.sample === true) return true;
      return isSamplePhotoId((payload && payload.photoId) || (cur && cur.photoId));
    }
    if (e.entity === 'like') {
      let photoId = payload && payload.photoId;
      if (!photoId && typeof e.id === 'string') {
        const cut = e.id.indexOf(':');
        photoId = cut > 0 ? e.id.slice(0, cut) : '';
      }
      return isSamplePhotoId(photoId);
    }
    if (e.entity === 'wish') {
      const cur = state.wishes.find((w) => w.id === e.id);
      if (cur && cur.sample === true) return true;
      return isSamplePhotoId((payload && payload.donePhotoId) || (cur && cur.donePhotoId));
    }
    if (e.entity === 'checkin') {
      const cur = state.checkins.find((c) => c.id === e.id);
      if (cur && cur.sample === true) return true;
      return isSamplePhotoId((payload && payload.photoId) || (cur && cur.photoId));
    }
    return false;
  }

  function outboxPayload(payload) {
    if (!payload || typeof payload !== 'object') return payload || null;
    if (!Object.prototype.hasOwnProperty.call(payload, 'sample')) return payload;
    const copy = Object.assign({}, payload);
    delete copy.sample;
    return copy;
  }

  function commitMany(entries, extraKeys) {
    const keys = (extraKeys || []).slice();
    let unknown = false;
    let queued = 0;
    entries.forEach((e) => {
      const key = ENTITY_KEYS[e.entity];
      if (key) {
        if (keys.indexOf(key) < 0) keys.push(key);
      } else {
        unknown = true;
      }
      if (isSampleEntry(e)) return;
      state.seq += 1;
      state.outbox.push({
        opId: uid('op'),
        op: e.op,
        entity: e.entity,
        id: e.id,
        payload: outboxPayload(e.payload),
        seq: state.seq,
        createdAt: Date.now()
      });
      queued += 1;
    });
    if (queued > 0) persistQueue();
    persistEntities(unknown ? null : keys);
    notify();
  }

  function now() {
    return Date.now();
  }

  function findPhoto(id) {
    return photoIndex.get(id) || null;
  }

  function removePhotoData(id) {
    state.photos = state.photos.filter((p) => p.id !== id);
    rebuildPhotoIndex();
    state.comments = state.comments.filter((c) => c.photoId !== id);
    state.likes = state.likes.filter((l) => l.photoId !== id);
    state.albums.forEach((a) => {
      if (a.coverId === id) a.coverId = null;
    });
    // 彻底删除后不能留下指向已不存在照片的引用（愿望完成照/打卡照）
    state.wishes.forEach((w) => {
      if (w.donePhotoId === id) {
        w.donePhotoId = null;
        w.updatedAt = now();
      }
    });
    state.checkins.forEach((c) => {
      if (c.photoId === id) c.photoId = null;
    });
  }

  function findAlbum(id) {
    return state.albums.find((a) => a.id === id) || null;
  }

  const ctx = {
    state: state,
    opts: opts,
    commit: commit,
    commitMany: commitMany,
    persist: persist,
    persistQueue: persistQueue,
    persistEntities: persistEntities,
    notify: notify,
    ensureDerived: ensureDerived,
    derivedCaches: derivedCaches,
    rebuildPhotoIndex: rebuildPhotoIndex,
    findPhoto: findPhoto,
    findAlbum: findAlbum,
    removePhotoData: removePhotoData,
    now: now,
    nextAlbumTitle: nextAlbumTitle,
    nextRopeOrder: nextRopeOrder,
    photoIndex: function () { return photoIndex; },
    SYNCED_META: SYNCED_META,
    defaultMeta: defaultMeta
  };
  const api = Object.assign({
    state: state,

    load: load,

    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    snapshot() {
      return state;
    },

    revision() {
      return revision;
    },

    setMeta(patch) {
      const clean = sanitizeMetaPatch(patch);
      Object.assign(state.meta, clean);
      const payload = {};
      SYNCED_META.forEach((k) => {
        if (clean[k] === undefined) return;
        // 与 server pickSharedMeta 同口径：空 profiles 不携带可同步内容，仅作设备本地清理
        if (k === 'profiles' && Object.keys(clean.profiles).length === 0) return;
        payload[k] = cloneMetaValue(state.meta[k]);
      });
      if (Object.keys(payload).length) {
        commit('upsert', 'meta', 'meta', payload);
        return;
      }
      persist(['meta']);
      notify();
    },

    nextAlbumTitle: nextAlbumTitle,

    photoById: findPhoto,

    albumById: findAlbum,
  }, createAlbums(ctx), createPhotos(ctx), createSocial(ctx), createExtras(ctx), createOss(ctx), createOutbox(ctx), createRemote(ctx), createSeed(ctx));

  // 相册默认标题唯一规则（rope/gallery/其它入口共用，禁止各自拼「回忆 · 日期」）。
  function nextAlbumTitle(nowValue) {
    const base = '回忆 · ' + dateKey(nowValue === undefined ? now() : nowValue);
    let title = base;
    for (let n = 2; state.albums.some((a) => !a.isDeleted && a.title === title); n += 1) {
      title = base + '（' + n + '）';
    }
    return title;
  }

  function nextRopeOrder() {
    return ropeNextOrder(state.albums.filter((a) => !a.isDeleted && a.onRope).map((a) => a.order));
  }

  load();
  return api;
}

let singleton = null;
function getStore() {
  if (!singleton) {
    singleton = createStore(typeof wx !== 'undefined' ? wxStorage() : memoryStorage());
  }
  return singleton;
}

module.exports = { createStore, getStore, wxStorage, memoryStorage, SYNCED_META, partnerIdFromCouple };

