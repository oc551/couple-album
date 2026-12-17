const { getStore, partnerIdFromCouple } = require('../../utils/store.js');
const { createApi } = require('../../utils/api.js');
const { icon } = require('../../utils/icons.js');
const theme = require('../../theme/starry/theme.js');
const layout = require('../../utils/layout.js');
const { friendlyError, authErrorOf, codeOf } = require('../../utils/errors.js');

const DETERMINISTIC_JOIN_ERRORS = ['invalid code', 'cannot join own invite', 'already bound'];

function kickSync() {
  const app = typeof getApp === 'function' ? getApp() : null;
  const sync = app && app.globalData ? app.globalData.sync : null;
  if (sync && sync.retryNow) sync.retryNow();
}

function mergeLoginMe(current, user) {
  if (!user || typeof user.id !== 'string' || !user.id) return null;
  return Object.assign({}, current || {}, { id: user.id });
}

function normalizeServerUrl(raw) {
  return String(raw || '').trim().replace(/\/+$/, '');
}

Page({
  data: {
    bgUrl: theme.bgUrl('bg-02'),
    pad: false,
    layoutStyle: '',
    localMode: true,
    welcome: false,
    serverInput: '',
    inviteCode: '',
    codeInput: '',
    sharedCode: '',
    qrcodeSrc: '',
    loading: false,
    reduceMotion: false,
    syncState: 'local',
    pending: 0,
    loggedOut: false,
    hasToken: false,
    authHint: '',
    bindError: '',
    bindErrorAction: '',
    inviteError: '',
    inviteErrorAction: '',
    qrError: '',
    qrErrorAction: '',
    waiting: false,
    waitError: '',
    waitErrorAction: '',
    joinError: '',
    joinErrorAction: '',
    icons: { bow: icon('bow', theme.tokens.accentDeep) }
  },
  onLoad(options) {
    this._layout = layout.attach(this);
    this.store = getStore();
    const meta = this.store.snapshot().meta;
    const sharedRaw = options && options.code ? String(options.code).trim().slice(0, 8) : '';
    const pendingRaw = meta.pendingInviteCode ? String(meta.pendingInviteCode).trim().slice(0, 8) : '';
    const pending = sharedRaw || pendingRaw;
    // 邀请码属于设备本地待办（深链配置前不能丢），只落 meta 不发 outbox
    if (sharedRaw && !meta.coupleId && meta.pendingInviteCode !== sharedRaw && typeof this.store.setMeta === 'function') {
      this.store.setMeta({ pendingInviteCode: sharedRaw });
    }
    this.setData({
      bgUrl: theme.bgUrl(meta.bgId),
      localMode: !meta.serverUrl,
      welcome: !!(options && (options.welcome === '1' || options.welcome === 1)),
      serverInput: meta.serverUrl || '',
      reduceMotion: !!meta.reduceMotion,
      codeInput: pending,
      sharedCode: sharedRaw || (meta.serverUrl ? '' : pending),
      loggedOut: !!meta.loggedOut,
      hasToken: !!meta.token
    });
    const sync = getApp().globalData.sync;
    if (sync) this.unsubSync = sync.subscribe((s) => this.setData({ syncState: s, pending: sync.pending() }));
    this.unsubStore = this.store.subscribe(() => {
      const m = this.store.snapshot().meta;
      const patch = {};
      const bg = theme.bgUrl(m.bgId);
      if (bg !== this.data.bgUrl) patch.bgUrl = bg;
      if (!!m.loggedOut !== this.data.loggedOut) patch.loggedOut = !!m.loggedOut;
      if (!!m.token !== this.data.hasToken) patch.hasToken = !!m.token;
      if (!m.serverUrl !== this.data.localMode) patch.localMode = !m.serverUrl;
      if (Object.keys(patch).length) this.setData(patch);
    });
    // 主动退出后不自动重登（wx.login 是可静默的）；只有用户点「重新登录」才清闸门
    if (meta.serverUrl && !meta.loggedOut) this.ensureBind();
  },
  onShow() {
    const sync = getApp().globalData.sync;
    if (sync) this.setData({ syncState: sync.state(), pending: sync.pending() });
    const meta = this.store.snapshot().meta;
    if (meta.serverUrl && meta.token && !meta.coupleId && !meta.loggedOut) this.checkPaired();
  },
  onUnload() {
    this.stopWait();
    if (this.unsubSync) this.unsubSync();
    if (this.unsubStore) this.unsubStore();
  },
  onResize(res) {
    if (this.applyLayout) this.applyLayout(res);
  },
  api() {
    return createApi({ baseUrl: this.store.snapshot().meta.serverUrl });
  },
  applyRevoked() {
    this.stopWait();
    this.store.setMeta({ token: '', coupleId: '', loggedOut: true });
    this.setData({
      loggedOut: true,
      hasToken: false,
      authHint: '已在其他设备退出登录，请重新登录',
      inviteCode: '',
      qrcodeSrc: '',
      inviteError: '',
      inviteErrorAction: '',
      qrError: '',
      qrErrorAction: '',
      waitError: '',
      waitErrorAction: ''
    });
  },
  applySessionExpired() {
    this.stopWait();
    this.store.setMeta({ token: '' });
    this.setData({
      hasToken: false,
      authHint: '登录已过期，请重新登录',
      inviteCode: '',
      qrcodeSrc: '',
      qrError: '',
      qrErrorAction: '',
      waitError: '',
      waitErrorAction: ''
    });
  },
  async ensureBind() {
    if (this.data.loading) return;
    try {
      this.setData({
        loading: true,
        bindError: '',
        bindErrorAction: '',
        inviteError: '',
        inviteErrorAction: '',
        qrError: '',
        qrErrorAction: '',
        waitError: '',
        waitErrorAction: '',
        joinError: '',
        joinErrorAction: ''
      });
      let meta = this.store.snapshot().meta;
      if (!meta.serverUrl) return;
      if (!meta.token) {
        const code = await new Promise((res, rej) => wx.login({ success: (r) => res(r.code), fail: rej }));
        const r = await this.api().login(code);
        if (!r || !r.token) throw new Error('登录响应缺少 token');
        const patch = { token: r.token, loggedOut: false, onboarded: true };
        const me = mergeLoginMe(meta.me, r.user);
        if (me) patch.me = me;
        if (r.couple && r.couple.id) {
          patch.coupleId = r.couple.id;
          const myId = (r.user && r.user.id) || (me && me.id) || (meta.me && meta.me.id) || '';
          const pid = partnerIdFromCouple(r.couple, myId);
          if (pid) patch.partnerId = pid;
          if (meta.pendingInviteCode) patch.pendingInviteCode = '';
          this.store.setMeta(patch);
          kickSync();
          wx.reLaunch({ url: '/pages/rope/rope' });
          return;
        }
        this.store.setMeta(patch);
        kickSync();
        this.setData({ loggedOut: false, hasToken: true, authHint: '' });
        meta = this.store.snapshot().meta;
      }
      // 深链待加入邀请码在配置/登录后自动续上，避免用户绕路丢失
      const pendingCode = String(this.store.snapshot().meta.pendingInviteCode || '').trim();
      if (pendingCode && !this.store.snapshot().meta.coupleId) {
        const outcome = await this.tryJoin(pendingCode);
        if (outcome === 'ok' || outcome === 'auth') return;
      }
      let inv;
      try {
        inv = await this.api().invite(meta.token);
      } catch (e) {
        const auth = authErrorOf(e);
        if (auth === 'revoked') {
          this.applyRevoked();
          return;
        }
        if (auth) {
          this.applySessionExpired();
          return;
        }
        const info = friendlyError(e);
        this.setData({ inviteError: info.message, inviteErrorAction: info.action });
        wx.showToast({ title: info.message, icon: 'none' });
        return;
      }
      if (inv && inv.couple && inv.couple.id) {
        this.stopWait();
        const nowMeta = this.store.snapshot().meta;
        const patch = { coupleId: inv.couple.id, loggedOut: false };
        const pid = partnerIdFromCouple(inv.couple, (nowMeta.me && nowMeta.me.id) || '');
        if (pid) patch.partnerId = pid;
        if (nowMeta.pendingInviteCode) patch.pendingInviteCode = '';
        this.store.setMeta(patch);
        kickSync();
        wx.reLaunch({ url: '/pages/rope/rope' });
        return;
      }
      if (!inv || !inv.inviteCode) {
        this.setData({ inviteError: '暂时没有拿到邀请码', inviteErrorAction: '点「重试获取邀请码」再试一次' });
        return;
      }
      let qrcodeSrc = '';
      let qrError = '';
      let qrErrorAction = '';
      try {
        qrcodeSrc = await this.api().qrcode(meta.token);
      } catch (e) {
        const auth = authErrorOf(e);
        if (auth === 'revoked') {
          this.applyRevoked();
          return;
        }
        if (auth) {
          this.applySessionExpired();
          return;
        }
        const info = friendlyError(e);
        qrError = info.message;
        qrErrorAction = info.action;
      }
      this.setData({
        inviteCode: inv.inviteCode || '',
        qrcodeSrc: qrcodeSrc,
        qrError: qrError,
        qrErrorAction: qrErrorAction
      });
      this.startWait();
    } catch (e) {
      const info = friendlyError(e);
      this.setData({ bindError: info.message, bindErrorAction: info.action });
      wx.showToast({ title: info.message, icon: 'none' });
    } finally {
      this.setData({ loading: false });
    }
  },
  async tryJoin(code) {
    const meta = this.store.snapshot().meta;
    if (!meta.token) return 'fail';
    try {
      const r = await this.api().join(code, meta.token);
      if (!r || !r.coupleId) throw new Error('bad-json');
      this.stopWait();
      const patch = { coupleId: r.coupleId, loggedOut: false, onboarded: true, pendingInviteCode: '' };
      if (r.partnerId) patch.partnerId = r.partnerId;
      this.store.setMeta(patch);
      kickSync();
      wx.showToast({ title: '配对成功', icon: 'success' });
      wx.reLaunch({ url: '/pages/rope/rope' });
      return 'ok';
    } catch (e) {
      const auth = authErrorOf(e);
      if (auth === 'revoked') {
        this.applyRevoked();
        wx.showToast({ title: '已在其他设备退出登录', icon: 'none' });
        return 'auth';
      }
      if (auth) {
        this.applySessionExpired();
        wx.showToast({ title: '登录已过期，请重新登录', icon: 'none' });
        return 'auth';
      }
      const info = friendlyError(e);
      if (DETERMINISTIC_JOIN_ERRORS.indexOf(codeOf(e)) >= 0 && this.store.snapshot().meta.pendingInviteCode) {
        this.store.setMeta({ pendingInviteCode: '' });
      }
      this.setData({ joinError: info.message, joinErrorAction: info.action });
      wx.showToast({ title: info.message, icon: 'none' });
      return 'fail';
    }
  },
  startWait() {
    this.stopWait();
    this.setData({ waiting: true });
    this._waitTimer = setInterval(() => this.checkPaired(), 4000);
  },
  stopWait() {
    if (this._waitTimer) {
      clearInterval(this._waitTimer);
      this._waitTimer = null;
    }
    if (this.data.waiting) this.setData({ waiting: false });
  },
  async checkPaired() {
    const meta = this.store.snapshot().meta;
    if (!meta.token || meta.coupleId || meta.loggedOut || this._checking || this.data.loading) return;
    this._checking = true;
    try {
      const inv = await this.api().invite(meta.token);
      if (this.data.waitError || this.data.waitErrorAction) this.setData({ waitError: '', waitErrorAction: '' });
      if (inv && inv.couple && inv.couple.id) {
        this.stopWait();
        const nowMeta = this.store.snapshot().meta;
        const patch = { coupleId: inv.couple.id, loggedOut: false };
        const pid = partnerIdFromCouple(inv.couple, (nowMeta.me && nowMeta.me.id) || '');
        if (pid) patch.partnerId = pid;
        if (nowMeta.pendingInviteCode) patch.pendingInviteCode = '';
        this.store.setMeta(patch);
        kickSync();
        wx.showToast({ title: '配对成功', icon: 'success' });
        wx.reLaunch({ url: '/pages/rope/rope' });
      }
    } catch (e) {
      const auth = authErrorOf(e);
      if (auth === 'revoked') {
        this.applyRevoked();
        return;
      }
      if (auth) {
        this.applySessionExpired();
        return;
      }
      const info = friendlyError(e);
      if (this.data.waitError !== info.message || this.data.waitErrorAction !== info.action) {
        this.setData({ waitError: info.message, waitErrorAction: info.action });
      }
    } finally {
      this._checking = false;
    }
  },
  retryPairCheck() {
    const meta = this.store.snapshot().meta;
    if (!meta.token || meta.coupleId || meta.loggedOut) return;
    this.setData({ waitError: '', waitErrorAction: '' });
    this.startWait();
    this.checkPaired();
  },
  retryInvite() {
    if (this.data.loading) return;
    this.ensureBind();
  },
  async retryQrcode() {
    const meta = this.store.snapshot().meta;
    if (!meta.token || meta.loggedOut || this._qrLoading) return;
    this._qrLoading = true;
    try {
      const src = await this.api().qrcode(meta.token);
      this.setData({ qrcodeSrc: src, qrError: '', qrErrorAction: '' });
    } catch (e) {
      const auth = authErrorOf(e);
      if (auth === 'revoked') {
        this.applyRevoked();
        return;
      }
      if (auth) {
        this.applySessionExpired();
        return;
      }
      const info = friendlyError(e);
      this.setData({ qrError: info.message, qrErrorAction: info.action });
      wx.showToast({ title: info.message, icon: 'none' });
    } finally {
      this._qrLoading = false;
    }
  },
  relogin() {
    if (this.data.loading) return;
    this.setData({ authHint: '' });
    this.ensureBind();
  },
  onCode(e) {
    this.setData({ codeInput: e.detail.value });
  },
  onServerInput(e) {
    this.setData({ serverInput: e.detail.value });
  },
  startSync() {
    if (this.data.loading) return;
    const url = normalizeServerUrl(this.data.serverInput);
    if (!url) {
      wx.showToast({ title: '请先填写电脑端地址', icon: 'none' });
      return;
    }
    if (!/^https?:\/\/\S+$/i.test(url)) {
      wx.showToast({ title: '地址要以 http:// 或 https:// 开头', icon: 'none' });
      return;
    }
    const meta = this.store.snapshot().meta;
    const patch = { serverUrl: url, onboarded: true };
    if (url !== meta.serverUrl) {
      patch.token = '';
      patch.coupleId = '';
      patch.partnerId = '';
      patch.loggedOut = false;
      patch.profiles = {};
    }
    const typedCode = String(this.data.codeInput || '').trim().slice(0, 8);
    if (typedCode) patch.pendingInviteCode = typedCode;
    this.store.setMeta(patch);
    this.setData({
      localMode: false,
      welcome: false,
      loggedOut: false,
      hasToken: !!this.store.snapshot().meta.token,
      authHint: '',
      bindError: '',
      bindErrorAction: '',
      inviteError: '',
      inviteErrorAction: '',
      qrError: '',
      qrErrorAction: '',
      waitError: '',
      waitErrorAction: '',
      joinError: '',
      joinErrorAction: ''
    });
    return this.ensureBind();
  },
  localFirst() {
    if (this.data.loading) return;
    const typedCode = String(this.data.codeInput || '').trim().slice(0, 8);
    const patch = { onboarded: true };
    if (typedCode) patch.pendingInviteCode = typedCode;
    this.store.setMeta(patch);
    wx.reLaunch({ url: '/pages/rope/rope' });
  },
  join() {
    if (this.data.loading) return;
    const code = String(this.data.codeInput || '').trim();
    if (!code) {
      wx.showToast({ title: '请输入邀请码', icon: 'none' });
      return;
    }
    if (this.data.localMode) {
      wx.showToast({ title: '先配置电脑端地址再绑定', icon: 'none' });
      return;
    }
    const meta = this.store.snapshot().meta;
    if (!meta.token) {
      wx.showToast({ title: '请先重新登录', icon: 'none' });
      return;
    }
    this.setData({ loading: true, joinError: '', joinErrorAction: '' });
    this.api()
      .join(code, meta.token)
      .then((r) => {
        this.stopWait();
        const patch = { coupleId: r.coupleId, loggedOut: false, onboarded: true, pendingInviteCode: '' };
        if (r && r.partnerId) patch.partnerId = r.partnerId;
        this.store.setMeta(patch);
        kickSync();
        wx.showToast({ title: '配对成功', icon: 'success' });
        wx.reLaunch({ url: '/pages/rope/rope' });
      })
      .catch((e) => {
        const auth = authErrorOf(e);
        if (auth === 'revoked') {
          this.applyRevoked();
          wx.showToast({ title: '已在其他设备退出登录', icon: 'none' });
          return;
        }
        if (auth) {
          this.applySessionExpired();
          wx.showToast({ title: '登录已过期，请重新登录', icon: 'none' });
          return;
        }
        const info = friendlyError(e);
        this.setData({ joinError: info.message, joinErrorAction: info.action });
        wx.showToast({ title: info.message, icon: 'none' });
      })
      .then(() => this.setData({ loading: false }));
  },
  copyCode() {
    if (!this.data.inviteCode) return;
    wx.setClipboardData({ data: this.data.inviteCode });
  },
  saveQrcode() {
    if (!this.data.qrcodeSrc) {
      wx.showToast({ title: '还没有二维码，先点「重新获取二维码」', icon: 'none' });
      return;
    }
    if (this._savingQr) return;
    if (typeof wx.saveImageToPhotosAlbum !== 'function') {
      wx.showToast({ title: '当前环境不能保存图片，可以先复制邀请码发给 TA', icon: 'none' });
      return;
    }
    this._savingQr = true;
    const done = () => {
      this._savingQr = false;
    };
    const save = () => {
      wx.saveImageToPhotosAlbum({
        filePath: this.data.qrcodeSrc,
        success: () => {
          done();
          wx.showToast({ title: '二维码已保存到相册', icon: 'success' });
        },
        fail: (err) => {
          done();
          const msg = String((err && err.errMsg) || '');
          if (/auth|deny|denied|permission|privacy/i.test(msg)) {
            this.promptAlbumSetting();
            return;
          }
          wx.showToast({ title: '保存失败，请稍后重试', icon: 'none' });
        }
      });
    };
    if (typeof wx.requirePrivacyAuthorize === 'function') {
      wx.requirePrivacyAuthorize({
        success: save,
        fail: () => {
          done();
          wx.showToast({ title: '需要先同意隐私保护指引才能保存', icon: 'none' });
        }
      });
    } else {
      save();
    }
  },
  promptAlbumSetting() {
    wx.showModal({
      title: '需要相册权限',
      content: '保存二维码需要相册权限，请在设置里允许「添加到相册」后重试',
      confirmText: '去设置',
      cancelText: '取消',
      success: (r) => {
        if (!r || !r.confirm) return;
        if (typeof wx.openSetting === 'function') {
          wx.openSetting({
            success: () => wx.showToast({ title: '开启权限后再点保存二维码', icon: 'none' }),
            fail: () => wx.showToast({ title: '打开设置失败，请手动在系统设置里开启相册权限', icon: 'none' })
          });
        } else {
          wx.showToast({ title: '请在系统设置里允许访问相册', icon: 'none' });
        }
      }
    });
  },
  toConfig() {
    wx.navigateTo({ url: '/pages/us/us' });
  },
  toRope() {
    wx.reLaunch({ url: '/pages/rope/rope' });
  },
  onShareAppMessage() {
    return { title: '来和我一起用情侣相册', path: '/pages/bind/bind?code=' + (this.data.inviteCode || '') };
  }
});
