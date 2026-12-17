const media = require('../../utils/media.js');
const mp = require('../../utils/platform/mp.js');
const sheet = require('../../utils/upload-sheet.js');
const geo = require('../../utils/geo.js');
const { icon } = require('../../utils/icons.js');
const theme = require('../../theme/starry/theme.js');
const fsu = require('../../utils/fs.js');

Component({
  properties: {
    open: { type: Boolean, value: false },
    albumId: { type: String, value: '' }
  },
  data: {
    items: [],
    caption: '',
    takenAt: '',
    useLocation: false,
    wifiOrig: true,
    busy: false,
    closeIcon: icon('close', theme.tokens.ink)
  },
  observers: {
    open(v) {
      if (!v) this.reset();
    }
  },
  methods: {
    reset() {
      this._token = (this._token || 0) + 1;
      // 未提交就关闭：把已生成的本地文件回收，避免 ca-photos 留孤儿
      if (!this._submitted && this.data.items.length) this.cleanup(this.data.items);
      this._submitted = false;
      this.setData({ items: [], caption: '', takenAt: '', useLocation: false, wifiOrig: true, busy: false });
    },
    cleanup(items) {
      sheet.orphanPhotos(items).forEach((photo) => {
        try { fsu.removePhotoFiles(photo); } catch (e) {}
      });
    },
    close() {
      if (!this.data.busy) {
        this.triggerEvent('close');
        return;
      }
      if (typeof wx === 'undefined' || typeof wx.showModal !== 'function') return;
      wx.showModal({
        title: '还在本机处理照片',
        content: '关闭会停止处理并清理已生成的文件，这批照片不会保存。',
        confirmText: '停止并关闭',
        cancelText: '继续处理',
        success: (res) => {
          if (res && res.confirm) this.abort();
        }
      });
    },
    abort() {
      this._token = (this._token || 0) + 1;
      const items = this.data.items.slice();
      this.cleanup(items);
      this._submitted = false;
      this.setData({ items: [], caption: '', takenAt: '', useLocation: false, wifiOrig: true, busy: false });
      this.triggerEvent('close');
    },
    ensurePrivacy(cb) {
      if (wx.requirePrivacyAuthorize) {
        wx.requirePrivacyAuthorize({ success: cb, fail: () => wx.showToast({ title: '需要隐私授权', icon: 'none' }) });
      } else {
        cb();
      }
    },
    choose() {
      if (this.data.busy) {
        wx.showToast({ title: '还在处理照片…', icon: 'none' });
        return;
      }
      const left = 9 - this.data.items.length;
      if (left <= 0) {
        wx.showToast({ title: '一次最多 9 张', icon: 'none' });
        return;
      }
      this.ensurePrivacy(() => {
        media
          .pickRaw(left)
          .then((res) => {
            if (res && res.cancelled) return;
            const files = (res && res.files) || [];
            if (!files.length) return;
            const stamp = Date.now();
            const added = files.map((f, i) => ({
              key: 'u' + stamp + '-' + i,
              file: f,
              thumb: f.thumbTempFilePath || f.path,
              percent: 0,
              ring: sheet.ringSvg(0),
              status: 'processing',
              failed: false,
              error: '',
              item: null
            }));
            this.setData({ items: this.data.items.concat(added) }, () => this.runAll());
          })
          .catch((e) => wx.showToast({ title: '选择失败：' + ((e && e.errMsg) || e.message || '未知错误'), icon: 'none' }));
      });
    },
    async runAll() {
      const token = (this._token = (this._token || 0) + 1);
      this.setData({ busy: true });
      const list = this.data.items.slice();
      for (const it of list) {
        if (this._token !== token) break;
        if (it.item || it.failed) continue;
        await this.runOne(it, token);
      }
      if (this._token === token) this.setData({ busy: false });
    },
    async runOne(target, token) {
      const tok = token === undefined ? this._token : token;
      const deps = mp.pickerDeps();
      this.patch(target.key, { status: 'processing', failed: false, error: '', percent: 0, ring: sheet.ringSvg(0) });
      try {
        const r = await media.processFile(target.file, deps, deps.allow, deps.limits, (p) => {
          if (tok !== this._token) return;
          this.patch(target.key, { percent: Math.round(p * 100), ring: sheet.ringSvg(p * 100) });
        });
        if (tok !== this._token) {
          if (r && r.item) this.cleanup([{ item: r.item }]);
          return;
        }
        if (r.skip) throw new Error(r.skip === 'oversize' ? '超出大小上限' : '不支持的格式');
        this.patch(target.key, {
          item: r.item,
          status: 'ready',
          percent: 100,
          ring: sheet.ringSvg(100),
          thumb: r.item.thumb320 || r.item.thumb || target.thumb
        });
      } catch (e) {
        if (tok !== this._token) return;
        this.patch(target.key, { status: 'failed', failed: true, error: sheet.errorSummary(e) });
        wx.showToast({ title: '有一张处理失败，可单张重试', icon: 'none' });
      }
    },
    patch(key, values) {
      const items = this.data.items.map((it) => (it.key === key ? Object.assign({}, it, values) : it));
      this.setData({ items: items });
    },
    retry(e) {
      if (this.data.busy) {
        wx.showToast({ title: '还在处理照片…', icon: 'none' });
        return;
      }
      const key = e.currentTarget.dataset.key;
      const it = this.data.items.find((x) => x.key === key);
      if (!it || it.status === 'processing') return;
      const token = (this._token = (this._token || 0) + 1);
      this.setData({ busy: true });
      const done = () => {
        if (this._token === token) this.setData({ busy: false });
      };
      this.runOne(it, token).then(done, done);
    },
    remove(e) {
      const key = e.currentTarget.dataset.key;
      if (this.data.busy) {
        wx.showToast({ title: '还在处理照片，稍后再移除', icon: 'none' });
        return;
      }
      const gone = this.data.items.find((it) => it.key === key);
      if (gone) this.cleanup([gone]);
      this.setData({ items: this.data.items.filter((it) => it.key !== key) });
    },
    onCaption(e) {
      this.setData({ caption: e.detail.value });
    },
    onDate(e) {
      this.setData({ takenAt: e.detail.value });
    },
    clearDate() {
      this.setData({ takenAt: '' });
    },
    toggleLocation() {
      this.setData({ useLocation: !this.data.useLocation });
    },
    toggleWifi() {
      this.setData({ wifiOrig: !this.data.wifiOrig });
    },
    submit() {
      if (this.data.busy) {
        wx.showToast({ title: '还在处理照片…', icon: 'none' });
        return;
      }
      if (!sheet.canSubmit(this.data.items)) {
        wx.showToast({ title: '先选照片（处理失败的请重试或删除）', icon: 'none' });
        return;
      }
      const opts = {
        caption: this.data.caption,
        takenAt: this.data.takenAt ? new Date(this.data.takenAt.replace(/-/g, '/')).getTime() : 0,
        wifiOrig: this.data.wifiOrig,
        location: null
      };
      const done = (loc) => {
        opts.location = loc;
        this._submitted = true;
        this.triggerEvent('confirm', { albumId: this.data.albumId, items: sheet.toStoreItems(this.data.items, opts) });
      };
      if (!this.data.useLocation) {
        done(null);
        return;
      }
      this.ensurePrivacy(() => {
        wx.chooseLocation({
          success: (res) => done(geo.placeFromChoose(res)),
          fail: (err) => {
            if (err && /cancel/i.test(err.errMsg || '')) return;
            wx.showToast({ title: '选位置失败：' + ((err && err.errMsg) || '未知错误'), icon: 'none' });
          }
        });
      });
    }
  }
});
