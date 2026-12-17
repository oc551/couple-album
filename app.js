const { getStore, partnerIdFromCouple } = require('./utils/store.js');
const { createSync } = require('./utils/sync.js');
const { getCache } = require('./utils/cache.js');
const { createApi } = require('./utils/api.js');
const fsu = require('./utils/fs.js');
const { createUploader } = require('./utils/photo-upload.js');
const { createMaterializer } = require('./utils/materialize.js');
const { createOfflineUploader } = require('./utils/oss-offline.js');
const { migrateThumbs } = require('./utils/thumb-migrate.js');
const { scheduleAfterFirstFrame } = require('./utils/startup.js');
const { loadDisplayFont } = require('./utils/font.js');
const cryptoCore = require('./utils/crypto.js');
const config = require('./utils/config.js');

// 小程序没有 node crypto 模块，nacl PRNG 为空；启动预热熵池供 OSS 加密同步取用
function warmEntropy() {
  if (typeof wx.getRandomValues !== 'function') return;
  try {
    wx.getRandomValues({
      length: 512,
      success(res) {
        if (res && res.randomValues) cryptoCore.pushEntropy(res.randomValues);
      },
      fail() {}
    });
  } catch (e) {
    // 熵池未就绪时加密会明确报 entropy not ready，不静默降级
  }
}

let lastUploadFailures = 0;
let lastRefillWarnAt = 0;
let materializer = null;
let lastMissingToastAt = 0;
let lastCompToastAt = 0;

// 破图自愈失败（缓存被驱逐/签名换不到/PC 关机）必须有可见文案，且节流避免刷屏
function currentSyncState() {
  try {
    const app = typeof getApp === 'function' ? getApp() : null;
    const sync = app && app.globalData ? app.globalData.sync : null;
    return sync && typeof sync.state === 'function' ? sync.state() : '';
  } catch (e) {
    return '';
  }
}

function missingPhotoMessage() {
  const meta = (getStore().snapshot().meta || {});
  if (!meta.serverUrl) return '照片未缓存在本机，连上电脑后可看';
  const state = currentSyncState();
  if (state === 'online') return '照片暂时没加载出来，稍后会自动重试';
  if (state === 'syncing') return '正在同步回忆，稍后会自动重试';
  return '当前离线，连上电脑或网络后可看';
}

function notifyPhotoMissing() {
  const now = Date.now();
  if (now - lastMissingToastAt < 10000) return;
  lastMissingToastAt = now;
  wx.showToast({ title: missingPhotoMessage(), icon: 'none' });
}

// 高清副本按需下载失败同样不能静默降级：保留 thumb/海报兜底，同时节流提示
function notifyCompMissing() {
  const now = Date.now();
  if (now - lastCompToastAt < 10000) return;
  lastCompToastAt = now;
  wx.showToast({ title: '高清图加载失败，稍后重试', icon: 'none' });
}

function mergeLoginMe(current, user) {
  if (!user || typeof user.id !== 'string' || !user.id) return null;
  return Object.assign({}, current || {}, { id: user.id });
}

function absUrl(url) {
  if (!url) return '';
  if (url.charAt(0) !== '/') return url;
  return getStore().snapshot().meta.serverUrl + url;
}

function download(url) {
  return new Promise((resolve, reject) => {
    wx.downloadFile({
      url: url,
      success(res) {
        if (res.statusCode === 200) resolve(res.tempFilePath);
        else reject(new Error('http-' + res.statusCode));
      },
      fail(err) {
        reject(new Error((err && err.errMsg) || 'download'));
      }
    });
  });
}

function getMaterializer() {
  if (!materializer) {
    materializer = createMaterializer({
      store: getStore(),
      cache: getCache(),
      fs: wx.getFileSystemManager(),
      download: download,
      absUrl: absUrl,
      isLocal: fsu.isOwnPhoto,
      // 签名 URL 300s 到期后换新，避免老图“永久破图”
      refreshUrls: async (photoId) => {
        const meta = getStore().snapshot().meta;
        if (!meta.serverUrl || !meta.token) return null;
        return createApi({ baseUrl: meta.serverUrl }).photoUrls(photoId, meta.token);
      }
    });
  }
  return materializer;
}

App({
  globalData: {
    store: null,
    sync: null,
    rehydrate: (photoId) => getMaterializer().rehydrate(photoId).catch(() => notifyPhotoMissing()),
    ensureComp: (photoId) => getMaterializer().ensureComp(photoId).catch(() => {
      notifyCompMissing();
      return '';
    }),
    // 手动迁移工具/开关：默认不自动运行；在开发者工具中按需调用，limit 控制本次批量。
    migrateThumbs: (limit) => migrateThumbs({
      store: getStore(),
      makeThumbs: (p, opts) => fsu.makeThumbs(p, opts),
      isLocal: fsu.isOwnPhoto,
      limit: limit
    })
  },
  onLaunch() {
    warmEntropy();
    const store = getStore();
    const uploader = createUploader({
      store: store,
      reuseComp: true,
      makeComp: (src) => fsu.makeCompTemp(src),
      isLocal: fsu.isOwnPhoto,
      uploadPhoto: (args) => {
        const meta = store.snapshot().meta;
        return createApi({ baseUrl: meta.serverUrl }).uploadPhoto(Object.assign({}, args, { token: meta.token }));
      },
      uploadThumb: (args) => {
        const meta = store.snapshot().meta;
        return createApi({ baseUrl: meta.serverUrl }).uploadThumb(args.id, args.thumbPath, meta.token);
      }
    });
    const offline = createOfflineUploader({
      store,
      includeOrig: false,
      isLocal: fsu.isOwnPhoto,
      readFile: (p) =>
        new Promise((resolve, reject) => {
          wx.getFileSystemManager().readFile({ filePath: p, success: (r) => resolve(new Uint8Array(r.data)), fail: reject });
        }),
      writeTemp: (bytes, name) =>
        new Promise((resolve, reject) => {
          const dir = wx.env.USER_DATA_PATH + '/ca-oss';
          try { wx.getFileSystemManager().mkdirSync(dir, true); } catch (e) {}
          const filePath = dir + '/' + name + '-' + Date.now() + '.enc';
          const data = bytes.buffer.slice(bytes.byteOffset || 0, (bytes.byteOffset || 0) + bytes.byteLength);
          wx.getFileSystemManager().writeFile({ filePath, data, success: () => resolve(filePath), fail: reject });
        }),
      uploadFile: (args) =>
        new Promise((resolve, reject) => {
          wx.uploadFile({
            url: args.url,
            filePath: args.filePath,
            name: args.name,
            formData: args.formData,
            success: (r) => {
              if (r.statusCode >= 200 && r.statusCode < 300) resolve(r);
              else reject(new Error('oss-' + r.statusCode));
            },
            fail: (e) => reject(new Error((e && e.errMsg) || 'oss-fail')),
            // 密文临时文件只服务于本次投递，完成后立即删，避免 ca-oss 目录无限增长
            complete: () => {
              try { wx.getFileSystemManager().unlinkSync(args.filePath); } catch (e) {}
            }
          });
        })
    });
    const sync = createSync({
      store: store,
      getBaseUrl: () => store.snapshot().meta.serverUrl || config.baseUrl,
      materialize: (changes) => getMaterializer().materialize(changes),
      // 回网/重新登录/手动重试时清零缩略图退避计数，让失败队列可再次自动重试
      onRetryNow: () => getMaterializer().resetRetries(),
      // 媒体尚未 ready 的本地照片不推 metadata，防止对方先看到空壳；上传成功后下一轮自然放行
      shouldHold: (op) => {
        if (!op || op.entity !== 'photo' || op.op !== 'upsert') return false;
        const p = store.photoById ? store.photoById(op.id) : null;
        if (!p || p.isDeleted) return false;
        return typeof uploader.needsUpload === 'function' && uploader.needsUpload(p);
      },
      onPurge: (photo, id) => {
        if (photo) fsu.removePhotoFiles(photo);
        getCache().removeFor(id);
      },
      reauthenticate: async () => {
        const meta = store.snapshot().meta;
        if (!meta.serverUrl || meta.loggedOut) return '';
        const code = await new Promise((resolve, reject) => {
          wx.login({ success: (r) => resolve(r.code), fail: reject });
        });
        const r = await createApi({ baseUrl: meta.serverUrl }).login(code);
        if (!r || !r.token) return '';
        const patch = { token: r.token };
        const me = mergeLoginMe(store.snapshot().meta.me, r.user);
        if (me) patch.me = me;
        if (r.couple && r.couple.id) {
          patch.coupleId = r.couple.id;
          const myId = (r.user && r.user.id) || (me && me.id) || (meta.me && meta.me.id) || '';
          const pid = partnerIdFromCouple(r.couple, myId);
          if (pid) patch.partnerId = pid;
        }
        store.setMeta(patch);
        return r.token;
      },
      beforePush: async () => {
        const meta = store.snapshot().meta;
        if (!meta.serverUrl || !meta.token) return;
        const r = await uploader.flush();
        if (r.failed > lastUploadFailures) {
          wx.showToast({ title: '有照片上传失败，稍后自动重试', icon: 'none' });
        }
        lastUploadFailures = r.failed;
        // G 方案补池：在线时按待同步的 photo op 签发凭证，PC 关后仍可投递
        if (store.ossPolicies().length < 5) {
          const opIds = store.takeOutbox(50).filter((o) => o.entity === 'photo' && o.op === 'upsert').map((o) => o.opId);
          if (opIds.length) {
            try {
              await offline.refill(createApi({ baseUrl: meta.serverUrl }), meta.token, opIds, 20);
            } catch (e) {
              // 令牌失效/5xx 时凭证池枯竭，离线投递永远排队：节流上报，不让用户被误导
              const nowAt = Date.now();
              if (nowAt - lastRefillWarnAt > 300000) {
                lastRefillWarnAt = nowAt;
                wx.showToast({ title: '离线投递凭证获取失败，稍后将自动重试', icon: 'none' });
              }
            }
          }
        }
      },
      // 磁盘水位随 health 下发：低于 10GB 时暂停原图补传，只收压缩图（spec §8）
      onHealth: (health) => {
        const low = !!(health && health.lowDisk);
        if (low !== !!store.snapshot().meta.lowDisk) store.setMeta({ lowDisk: low });
      },
      // 服务端已判定单条 op 无法落地：写入持久化未同步箱，提示一次，不再丢弃
      onRejected: (list) => {
        wx.showToast({ title: '有 ' + list.length + ' 项改动未同步，可在横幅查看', icon: 'none' });
      },
      onRevoked: () => {
        wx.showToast({ title: '已在其他设备退出登录，请重新登录', icon: 'none' });
      }
    });
    this.globalData.store = store;
    this.globalData.sync = sync;
    // 回网/回前台立即重试，兑现 PC 唤醒后 <=5s 恢复（不叠加在途 tick 由 sync.retryNow 保证）
    if (typeof wx.onNetworkStatusChange === 'function') {
      wx.onNetworkStatusChange((res) => {
        if (res && res.isConnected) sync.retryNow();
      });
    }
    this.globalData.uploader = uploader;
    this.globalData.ossUploader = offline;
    this.globalData.ossFlush = () => offline.flush();
    // 展示字体：随服务器提供，失败静默回退系统字体（spec §3）
    if (store.snapshot().meta.serverUrl) {
      loadDisplayFont({ loadFontFace: wx.loadFontFace, serverUrl: store.snapshot().meta.serverUrl }).catch(() => {});
    }
    // 首帧后再启同步，避免 health/push/comp 生成与首屏抢 JS。
    scheduleAfterFirstFrame(() => sync.start());
    const m = store.snapshot().meta;
    const snap = store.snapshot();
    const hasLocalData = (snap.albums && snap.albums.length > 0) || (snap.photos && snap.photos.length > 0);
    if (m.serverUrl && !m.coupleId) {
      wx.reLaunch({ url: '/pages/bind/bind' });
    } else if (!m.serverUrl && !m.coupleId && !m.onboarded && !m.seeded && !hasLocalData) {
      wx.reLaunch({ url: '/pages/bind/bind?welcome=1' });
    }
  },
  onShow() {
    const sync = this.globalData && this.globalData.sync;
    if (sync && sync.retryNow) sync.retryNow();
  }
});