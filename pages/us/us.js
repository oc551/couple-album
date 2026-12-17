const { getStore, partnerIdFromCouple } = require('../../utils/store.js');
const { togetherDays, daysUntilDate, isValidDateStr } = require('../../utils/format.js');
const { friendlyMessage } = require('../../utils/errors.js');
const { createApi } = require('../../utils/api.js');
const config = require('../../utils/config.js');
const { createBackfill } = require('../../utils/backfill.js');
const fsu = require('../../utils/fs.js');
const { getCache } = require('../../utils/cache.js');
const { icon } = require('../../utils/icons.js');
const theme = require('../../theme/starry/theme.js');
const layout = require('../../utils/layout.js');
const { diffPatch, reuseJson } = require('../../utils/render-diff.js');

function pad(n) {
  return String(n).padStart(2, '0');
}

function todayKey() {
  const d = new Date();
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

function versionLabel() {
  try {
    if (typeof wx.getAccountInfoSync === 'function') {
      const info = wx.getAccountInfoSync();
      const mp = info && info.miniProgram;
      if (mp) {
        const env = mp.envVersion === 'trial' ? '体验版' : mp.envVersion === 'develop' ? '内部预览版' : '正式版';
        const v = String(mp.version || '').trim();
        return v ? env + ' ' + v : env;
      }
    }
  } catch (e) {}
  return '微信小程序版';
}

Page({
  data: {
    bgUrl: theme.bgUrl('bg-05'),
    days: 0,
    togetherSince: '',
    anniversaries: [],
    wishes: [],
    monthLabel: '',
    checkinDays: [],
    newAnniTitle: '',
    newAnniDate: '',
    newWishTitle: '',
    pickingWish: null,
    pickPhotos: [],
    backfillPending: 0,
    syncState: 'local',
    pending: 0,
    serverInput: '',
    showAdvanced: false,
    nextAnniText: '',
    scrollTop: 0,
    cacheLimitMB: 500,
    sound: true,
    reduceMotion: false,
    lowDisk: false,
    remindReady: !!config.anniTemplateId,
    meAvatar: '',
    meName: '',
    partnerAvatar: '',
    partnerName: '',
    pad: false,
    layoutStyle: '',
    icons: {
      bow: icon('bow', theme.tokens.accentDeep),
      heart: icon('heart', theme.tokens.accentDeep),
      us: icon('skullheart', theme.tokens.accentDeep),
      pin: icon('pin', theme.tokens.accentDeep),
      check: icon('check', theme.tokens.accentDeep),
      info: icon('info', theme.tokens.inkSoft),
      save: icon('save', theme.tokens.accentDeep),
      book: icon('book', theme.tokens.accentDeep),
      comment: icon('comment', theme.tokens.accentDeep),
      soundOn: icon('soundOn', theme.tokens.accentDeep),
      soundOff: icon('soundOff', theme.tokens.lavMuted)
    }
  },
  onLoad() {
    this._layout = layout.attach(this);
    this._memo = { anniversaries: {}, wishes: {}, checkinDays: {} };
    this.store = getStore();
    const meta = this.store.snapshot().meta;
    this.setData({ serverInput: meta.serverUrl || '' });
    const sync = getApp().globalData.sync;
    if (sync) this.unsubSync = sync.subscribe((s) => this.setData({ syncState: s, pending: sync.pending(), lowDisk: !!this.store.snapshot().meta.lowDisk }));
    this.refresh();
  },
  onShow() {
    this.refresh();
    this.setData({ backfillPending: this.bf().pending() });
    const sync = getApp().globalData.sync;
    if (sync) this.setData({ syncState: sync.state(), pending: sync.pending() });
    this.recoverPartner();
  },
  onUnload() {
    if (this.unsubSync) this.unsubSync();
  },
  onResize(res) {
    if (this.applyLayout) this.applyLayout(res);
  },
  refresh() {
    const store = this.store;
    const st = store.snapshot();
    const now = new Date();
    const anniversaries = store.anniversaries().map((a) => ({ id: a.id, title: a.title, date: a.date, daysUntil: daysUntilDate(a.date, a.repeatYearly) }));
    const upcoming = anniversaries.filter((a) => a.daysUntil >= 0).sort((a, b) => a.daysUntil - b.daysUntil)[0];
    const nextAnniText = upcoming ? (upcoming.daysUntil === 0 ? '今天就是「' + upcoming.title + '」' : '距离「' + upcoming.title + '」还有 ' + upcoming.daysUntil + ' 天') : '';
    const monthKey = now.getFullYear() + '-' + pad(now.getMonth() + 1);
    const checkins = store.checkinMonth(monthKey);
    const memo = this._memo;
    const meta = st.meta || {};
    const profiles = meta.profiles && typeof meta.profiles === 'object' && !Array.isArray(meta.profiles) ? meta.profiles : {};
    const me = meta.me || {};
    const meId = me.id || '';
    const partnerId = meta.partnerId || '';
    const meProfile = meId && profiles[meId] && typeof profiles[meId] === 'object' ? profiles[meId] : null;
    const partnerProfile = partnerId && profiles[partnerId] && typeof profiles[partnerId] === 'object' ? profiles[partnerId] : null;
    let partnerName = (partnerProfile && partnerProfile.name) || '';
    if (!partnerName && meta.partner && meta.partner.name && meta.partner.name !== '她') partnerName = meta.partner.name;
    if (!partnerName) partnerName = 'TA';
    const next = {
      bgUrl: theme.bgUrl(meta.bgId),
      days: togetherDays(meta),
      togetherSince: meta.togetherSince || '',
      anniversaries: reuseJson(memo.anniversaries, anniversaries),
      nextAnniText: nextAnniText,
      wishes: reuseJson(memo.wishes, store.wishes().map((w) => ({ id: w.id, title: w.title, done: w.status === 'done' }))),
      monthLabel: now.getFullYear() + ' 年 ' + (now.getMonth() + 1) + ' 月',
      checkinDays: reuseJson(memo.checkinDays, checkins.map((c) => Number(String(c.date).slice(8, 10)))),
      cacheLimitMB: meta.cacheLimitMB,
      sound: meta.sound,
      reduceMotion: meta.reduceMotion,
      lowDisk: !!meta.lowDisk,
      meAvatar: me.avatar || '',
      meName: (meProfile && meProfile.name) || me.name || '',
      partnerAvatar: (meta.partner && meta.partner.avatar) || '',
      partnerName: partnerName
    };
    const patch = diffPatch(this.data, next);
    if (Object.keys(patch).length) this.setData(patch);
  },
  onTogetherSince(e) {
    const date = String((e && e.detail && e.detail.value) || '').trim();
    if (!isValidDateStr(date)) {
      wx.showToast({ title: '日期不正确，请重新选择', icon: 'none' });
      return;
    }
    const meta = this.store.snapshot().meta;
    if (meta.togetherSince === date) return;
    this.store.setMeta({ togetherSince: date });
    this.refresh();
  },
  recoverPartner() {
    const meta = this.store.snapshot().meta;
    if (!meta.serverUrl || !meta.token || !meta.coupleId || meta.partnerId || meta.loggedOut) return;
    if (this._recoveringPartner) return;
    const app = typeof getApp === 'function' ? getApp() : null;
    const sync = app && app.globalData ? app.globalData.sync : null;
    if (!sync || typeof sync.state !== 'function' || sync.state() !== 'online') return;
    this._recoveringPartner = true;
    createApi({ baseUrl: meta.serverUrl })
      .invite(meta.token)
      .then(
        (inv) => {
          const pid = partnerIdFromCouple(inv && inv.couple, (meta.me && meta.me.id) || '');
          if (!pid) return;
          this.store.setMeta({ partnerId: pid });
          this.refresh();
        },
        (e) => {
          wx.showToast({ title: friendlyMessage(e), icon: 'none' });
        }
      )
      .then(() => {
        this._recoveringPartner = false;
      });
  },
  onAnniTitle(e) {
    this.setData({ newAnniTitle: e.detail.value });
  },
  onAnniDate(e) {
    this.setData({ newAnniDate: e.detail.value });
  },
  addAnni() {
    const title = String(this.data.newAnniTitle || '').trim();
    const date = this.data.newAnniDate;
    if (!title || !date) {
      wx.showToast({ title: '先填标题和日期', icon: 'none' });
      return;
    }
    this.store.addAnniversary({ title: title, date: date });
    this.setData({ newAnniTitle: '', newAnniDate: '' });
    this.refresh();
  },
  delAnni(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset ? e.currentTarget.dataset.id : '';
    if (!id) return;
    const list = typeof this.store.anniversaries === 'function' ? this.store.anniversaries() : [];
    const item = list.filter((a) => a.id === id)[0];
    const name = item && item.title ? '「' + item.title + '」' : '这个纪念日';
    wx.showModal({
      title: '删除纪念日？',
      content: '删除' + name + '后，TA 那边也会同步移除',
      confirmText: '删除',
      confirmColor: '#D9534F',
      cancelText: '再想想',
      success: (r) => {
        if (!r || !r.confirm) return;
        this.store.deleteAnniversary(id);
        this.refresh();
      }
    });
  },
  onWishTitle(e) {
    this.setData({ newWishTitle: e.detail.value });
  },
  addWish() {
    const title = String(this.data.newWishTitle || '').trim();
    if (!title) {
      wx.showToast({ title: '写个愿望吧', icon: 'none' });
      return;
    }
    this.store.addWish({ title: title });
    this.setData({ newWishTitle: '' });
    this.refresh();
  },
  delWish(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset ? e.currentTarget.dataset.id : '';
    if (!id) return;
    const list = typeof this.store.wishes === 'function' ? this.store.wishes() : [];
    const item = list.filter((w) => w.id === id)[0];
    const name = item && item.title ? '「' + item.title + '」' : '这个愿望';
    wx.showModal({
      title: '删除愿望？',
      content: '删除' + name + '后，TA 那边也会同步移除',
      confirmText: '删除',
      confirmColor: '#D9534F',
      cancelText: '再想想',
      success: (r) => {
        if (!r || !r.confirm) return;
        this.store.deleteWish(id);
        this.refresh();
      }
    });
  },
  startComplete(e) {
    const id = e.currentTarget.dataset.id;
    const photos = this.store.livePhotos().map((p) => ({ id: p.id, thumb: p.thumb }));
    if (!photos.length) {
      wx.showToast({ title: '先去相册上传照片吧', icon: 'none' });
      return;
    }
    this.setData({ pickingWish: id, pickPhotos: photos });
  },
  pickWishPhoto(e) {
    this.store.completeWish(this.data.pickingWish, e.currentTarget.dataset.id);
    this.setData({ pickingWish: null, pickPhotos: [] });
    this.refresh();
  },
  cancelPick() {
    this.setData({ pickingWish: null, pickPhotos: [] });
  },
  checkinToday() {
    try {
      this.store.addCheckin(todayKey(), '', null);
      wx.showToast({ title: '打卡成功', icon: 'success' });
    } catch (e) {
      wx.showToast({ title: '今天已经打过卡啦', icon: 'none' });
    }
    this.refresh();
  },
  onServer(e) {
    this.setData({ serverInput: e.detail.value });
  },
  saveServer() {
    const url = String(this.data.serverInput || '').trim().replace(/\/+$/, '');
    const meta = this.store.snapshot().meta;
    const prev = meta.serverUrl;
    const patch = { serverUrl: url, onboarded: true };
    if (url !== prev) {
      patch.token = '';
      patch.coupleId = '';
      patch.partnerId = '';
      patch.loggedOut = false;
      patch.profiles = {};
    }
    this.store.setMeta(patch);
    if (url && !this.store.snapshot().meta.coupleId) {
      wx.reLaunch({ url: '/pages/bind/bind' });
      return;
    }
    const sync = getApp().globalData.sync;
    if (sync) sync.retryNow();
    wx.showToast({ title: url ? '已保存服务器地址' : '已切换本地模式', icon: 'success' });
  },
  onCache(e) {
    const v = Number(e.detail.value);
    const prev = Number(this.data.cacheLimitMB) || 0;
    this.store.setMeta({ cacheLimitMB: v });
    this.setData({ cacheLimitMB: v });
    const evicted = getCache().trim();
    if (evicted.length) {
      wx.showToast({ title: '已清理 ' + evicted.length + ' 个可再生的缓存副本，自传原图与本地照片保留', icon: 'none' });
    } else if (v < prev) {
      wx.showToast({ title: '上限已调低，暂无可清理的缓存副本，原图保留', icon: 'none' });
    } else {
      wx.showToast({ title: '上限已保存，未删除任何原图与本地照片', icon: 'none' });
    }
  },
  toggleSound() {
    this.store.setMeta({ sound: !this.data.sound });
    this.refresh();
  },
  toggleMotion() {
    this.store.setMeta({ reduceMotion: !this.data.reduceMotion });
    this.refresh();
  },
  toggleAdvanced() {
    this.setData({ showAdvanced: !this.data.showAdvanced });
  },
  // 订阅消息未配置时给用户向文案，不暴露配置项；配置后每次授权结果都要有可见反馈
  remindAnni() {
    if (!config.anniTemplateId) {
      wx.showToast({ title: '纪念日提醒即将上线，敬请期待', icon: 'none' });
      return;
    }
    wx.requestSubscribeMessage({
      tmplIds: [config.anniTemplateId],
      success: (res) => {
        const ans = res && res[config.anniTemplateId];
        if (ans === 'accept') {
          wx.showToast({ title: '已开启纪念日提醒', icon: 'success' });
        } else if (ans === 'reject') {
          wx.showToast({ title: '已拒绝提醒授权，需要时再点一次开启', icon: 'none' });
        } else {
          wx.showToast({ title: '未授权提醒，需要时再点一次开启', icon: 'none' });
        }
      },
      fail: () => {
        wx.showToast({ title: '开启提醒失败，请稍后重试', icon: 'none' });
      }
    });
  },
  // 头像/昵称属于设备本地资料（不进 changes 白名单）；头像落 ca-photos 后只存路径
  onAvatar(e) {
    const url = e && e.detail && e.detail.avatarUrl;
    if (!url) return;
    Promise.resolve()
      .then(() => fsu.persistPhoto(url))
      .then((path) => {
        const meta = this.store.snapshot().meta;
        this.store.setMeta({ me: Object.assign({}, meta.me, { avatar: path }) });
        this.refresh();
      })
      .catch((err) => wx.showToast({ title: '头像保存失败：' + ((err && err.message) || '未知错误'), icon: 'none' }));
  },
  onName(e) {
    const name = String((e && e.detail && e.detail.value) || '').trim();
    if (!name) return;
    const meta = this.store.snapshot().meta;
    const nextName = name.slice(0, 40);
    const me = meta.me || {};
    const profiles = meta.profiles && typeof meta.profiles === 'object' && !Array.isArray(meta.profiles) ? meta.profiles : {};
    const meProfile = me.id && profiles[me.id] && typeof profiles[me.id] === 'object' ? profiles[me.id] : null;
    const currentName = (meProfile && meProfile.name) || me.name || '';
    if (nextName === currentName) return;
    const nextMe = Object.assign({}, meta.me, { name: nextName });
    const patch = { me: nextMe };
    if (me.id) {
      const nextProfiles = Object.assign({}, profiles);
      const prev = nextProfiles[me.id] && typeof nextProfiles[me.id] === 'object' ? nextProfiles[me.id] : {};
      nextProfiles[me.id] = Object.assign({}, prev, { name: nextName });
      patch.profiles = nextProfiles;
    }
    this.store.setMeta(patch);
    this.refresh();
  },
  bf() {
    const store = this.store;
    const api = createApi({ baseUrl: store.snapshot().meta.serverUrl });
    const fs = wx.getFileSystemManager();
    return createBackfill({
      store: store,
      api: {
        uploadOrig: (id, offset, chunk, total) => api.uploadOrig(id, offset, chunk, total, store.snapshot().meta.token)
      },
      getNetworkType: () =>
        new Promise((res) => wx.getNetworkType({ success: (r) => res(r.networkType), fail: () => res('unknown') })),
      readFile: (p) =>
        new Promise((res, rej) => {
          fs.readFile({ filePath: p.path, success: (r) => res(r.data), fail: (e) => rej(new Error((e && e.errMsg) || 'read-fail')) });
        }),
      eligible: (p) => fsu.isOwnPhoto(p.path)
    });
  },
  retryBackfill() {
    if (this._backfilling) {
      wx.showToast({ title: '正在补传，请稍候', icon: 'none' });
      return;
    }
    const meta = this.store.snapshot().meta;
    if (!meta.serverUrl) {
      wx.showToast({ title: '先配置服务器地址', icon: 'none' });
      return;
    }
    if (meta.lowDisk) {
      wx.showToast({ title: '电脑备份空间不足，已暂停原图补传；清理空间后会自动恢复', icon: 'none' });
      return;
    }
    const bf = this.bf();
    const pending = bf.pending();
    if (!pending) {
      this.setData({ backfillPending: 0 });
      wx.showToast({ title: '没有需要补传的原图', icon: 'none' });
      return;
    }
    this._backfilling = true;
    bf.run()
      .then((r) => {
        if (r.uploaded === 0 && r.failed === 0 && r.skipped > 0) {
          wx.showToast({ title: '当前不是 WiFi，连上 WiFi 后会自动补传', icon: 'none' });
        } else if (r.failed > 0) {
          wx.showToast({ title: '补传完成：成功' + r.uploaded + ' 跳过' + r.skipped + ' 失败' + r.failed + '，失败的稍后点此重试', icon: 'none' });
        } else {
          wx.showToast({ title: '补传完成：成功' + r.uploaded + ' 跳过' + r.skipped + ' 失败' + r.failed, icon: 'none' });
        }
        this.setData({ backfillPending: this.bf().pending() });
      })
      .catch((e) => {
        wx.showToast({ title: '补传失败：' + ((e && e.message) || '未知错误') + '，稍后点此重试', icon: 'none' });
      })
      .finally(() => {
        this._backfilling = false;
      });
  },
  logoutAll() {
    const meta = this.store.snapshot().meta;
    if (!meta.serverUrl || !meta.token) {
      wx.showToast({ title: '先配置服务器并登录', icon: 'none' });
      return;
    }
    wx.showModal({
      title: '退出所有设备？',
      content: '本机与对方设备都会需要重新登录',
      confirmColor: '#D9534F',
      success: (r) => {
        if (!r.confirm) return;
        createApi({ baseUrl: meta.serverUrl })
          .logoutAll(meta.token)
          .then((out) => {
            // loggedOut 闸门：否则 bind 页/401 重登会当场把刚吊销的会话换回来
            this.store.setMeta({ token: '', coupleId: '', partnerId: '', loggedOut: true });
            wx.showToast({ title: '已退出 ' + ((out && out.revoked) || 0) + ' 个会话', icon: 'none' });
            wx.reLaunch({ url: '/pages/bind/bind' });
          })
          .catch((e) => {
            wx.showToast({ title: '退出失败：' + (e.message || '未知错误'), icon: 'none' });
          });
      }
    });
  },
  showHelp() {
    wx.showModal({
      title: '帮助与说明',
      content:
        '1. 照片只保存在本机和你们自己的电脑上。\n' +
        '2. 在「我们 - 高级设置」填好电脑地址并完成配对后，两台设备会自动同步；离线时的改动会在连上后自动补齐。\n' +
        '3. 相册页右上角「⋯」里可以清理缓存、管理回收站，也可以载入示例回忆看看效果。',
      showCancel: false,
      confirmText: '知道了'
    });
  },
  showPrivacy() {
    wx.showModal({
      title: '隐私说明',
      content:
        '你们的照片、评论和纪念日只保存在本机和配对的电脑上，仅用于你们两人之间的同步，不会提供给第三方，也不会用于其他用途。\n' +
        '选择照片、保存到相册、定位等操作前会先征得你的同意；拒绝授权只影响对应功能，也可以在微信设置里随时管理授权。',
      showCancel: false,
      confirmText: '知道了'
    });
  },
  showAbout() {
    wx.showModal({
      title: '关于情侣相册',
      content: '情侣相册 · 记录在一起的每一天\n照片只在本机与你们自己的电脑之间同步\n版本：' + versionLabel(),
      showCancel: false,
      confirmText: '知道了'
    });
  },
  showFeedback() {
    const content =
      '遇到问题或有建议：\n' +
      '1. 截图当前页面\n' +
      '2. 记下发生时间和刚才的操作\n' +
      '3. 发给 TA，或在小程序右上角「···」里选择「反馈与投诉」\n' +
      '版本：' + versionLabel();
    wx.showModal({
      title: '意见反馈',
      content: content,
      confirmText: '复制要点',
      cancelText: '关闭',
      success: (r) => {
        if (!r || !r.confirm) return;
        if (typeof wx.setClipboardData !== 'function') {
          wx.showToast({ title: '截图发给 TA 即可反馈', icon: 'none' });
          return;
        }
        wx.setClipboardData({
          data: content,
          success: () => wx.showToast({ title: '已复制反馈要点', icon: 'success' }),
          fail: () => wx.showToast({ title: '复制失败，截图发给 TA 即可', icon: 'none' })
        });
      }
    });
  },
  goBack() {
    wx.navigateBack({ delta: 1 });
  }
});