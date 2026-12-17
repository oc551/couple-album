const layout = require('../../utils/layout.js');
const { getStore } = require('../../utils/store.js');
const { describeOp } = require('../../utils/errors.js');

function buildFailedItems(failed) {
  return (failed || []).map((f) => {
    const d = describeOp(f);
    return { opId: f.opId, label: d.label, message: d.message };
  });
}

function buildUploadItems(raw) {
  return (raw || []).map((it) => {
    const kind = it.media === 'video' ? '视频' : it.media === 'gif' ? 'GIF' : '照片';
    const cap = String(it.caption || '').trim();
    const shortCap = cap.length > 10 ? cap.slice(0, 10) + '…' : cap;
    const label = kind + (shortCap ? ' · ' + shortCap : '');
    const message =
      it.state === 'failed'
        ? it.error || '上传失败，稍后会自动重试'
        : it.state === 'uploading'
        ? '正在上传…'
        : '等待上传';
    return { id: it.id, label: label, message: message, state: it.state, failed: it.state === 'failed' };
  });
}

function uploaderOf() {
  try {
    const app = typeof getApp === 'function' ? getApp() : null;
    return app && app.globalData ? app.globalData.uploader : null;
  } catch (e) {
    return null;
  }
}

function toast(title) {
  if (typeof wx !== 'undefined' && wx.showToast) wx.showToast({ title: title, icon: 'none' });
}

Component({
  properties: {
    state: { type: String, value: 'local' },
    pending: { type: Number, value: 0 }
  },
  data: {
    pad: false,
    lowDisk: false,
    loggedOut: false,
    pendingCount: 0,
    failedCount: 0,
    failedOpen: false,
    failedItems: [],
    uploadCount: 0,
    failedUploadCount: 0,
    uploadTitle: '',
    uploadOpen: false,
    uploadItems: []
  },
  observers: {
    state() {
      if (this._refresh) this._refresh();
    }
  },
  lifetimes: {
    attached() {
      this.applyLayout();
      const store = getStore();
      this._uploadItems = () => {
        const state = this.data.state || 'local';
        if (state === 'local') return [];
        const up = uploaderOf();
        return up && typeof up.items === 'function' ? up.items() : [];
      };
      this._refresh = () => {
        const snap = store.snapshot();
        const failed = snap.failed || [];
        const pendingCount = (snap.outbox ? snap.outbox.length : 0) + failed.length;
        const patch = {};
        const low = !!snap.meta.lowDisk;
        if (low !== this.data.lowDisk) patch.lowDisk = low;
        const loggedOut = !!(snap.meta.loggedOut && !snap.meta.token);
        if (loggedOut !== this.data.loggedOut) patch.loggedOut = loggedOut;
        if (pendingCount !== this.data.pendingCount) patch.pendingCount = pendingCount;
        if (failed.length !== this.data.failedCount) patch.failedCount = failed.length;
        if (this.data.failedOpen || patch.failedCount !== undefined) {
          const items = buildFailedItems(failed);
          if (JSON.stringify(items) !== JSON.stringify(this.data.failedItems)) patch.failedItems = items;
        }
        if (this.data.failedOpen && !failed.length) patch.failedOpen = false;

        const uploadItems = buildUploadItems(this._uploadItems());
        const uploadCount = uploadItems.length;
        const failedUploads = uploadItems.filter((it) => it.failed).length;
        let uploadTitle = '';
        if (uploadCount) {
          if (failedUploads > 0) {
            uploadTitle =
              failedUploads +
              ' 张照片上传失败' +
              (uploadCount > failedUploads ? '，' + (uploadCount - failedUploads) + ' 张待上传' : '');
          } else {
            uploadTitle = uploadCount + ' 张照片待上传';
          }
        }
        if (uploadCount !== this.data.uploadCount) patch.uploadCount = uploadCount;
        if (failedUploads !== this.data.failedUploadCount) patch.failedUploadCount = failedUploads;
        if (uploadTitle !== this.data.uploadTitle) patch.uploadTitle = uploadTitle;
        if (JSON.stringify(uploadItems) !== JSON.stringify(this.data.uploadItems)) patch.uploadItems = uploadItems;
        const syncState = this.data.state || 'local';
        if (this.data.uploadOpen && (!uploadCount || syncState !== 'online' || loggedOut)) patch.uploadOpen = false;
        if (Object.keys(patch).length) this.setData(patch);
      };
      this._refresh();
      this.unsub = store.subscribe(this._refresh);
    },
    detached() {
      if (this.unsub) this.unsub();
    }
  },
  pageLifetimes: {
    resize() {
      this.applyLayout();
    }
  },
  methods: {
    applyLayout() {
      this.setData({ pad: layout.current().pad });
    },
    retry() {
      if ((this.data.state || 'local') === 'local') {
        if (typeof wx !== 'undefined' && typeof wx.reLaunch === 'function') {
          wx.reLaunch({ url: '/pages/bind/bind' });
        }
        return;
      }
      const app = getApp();
      if (app && app.globalData.sync) app.globalData.sync.retryNow();
    },
    relogin() {
      if (typeof wx !== 'undefined' && typeof wx.reLaunch === 'function') {
        wx.reLaunch({ url: '/pages/bind/bind' });
      }
    },
    toggleFailed() {
      const next = !this.data.failedOpen;
      const patch = { failedOpen: next };
      if (next) patch.failedItems = buildFailedItems(getStore().snapshot().failed);
      this.setData(patch);
    },
    toggleUpload() {
      const next = !this.data.uploadOpen;
      const patch = { uploadOpen: next };
      if (next) {
        if (this.data.failedCount > 0) patch.failedOpen = true;
        patch.uploadItems = buildUploadItems(this._uploadItems());
      }
      this.setData(patch);
    },
    retryUploadOne(e) {
      const id = e && e.currentTarget && e.currentTarget.dataset ? e.currentTarget.dataset.id : '';
      if (!id) return;
      const g = this.globalData();
      if (!g) return;
      let task = null;
      if (g.uploader && typeof g.uploader.retry === 'function') task = g.uploader.retry(id);
      else if (g.uploader && typeof g.uploader.flush === 'function') task = g.uploader.flush();
      if (task && typeof task.catch === 'function') task.catch(() => toast('上传重试失败，稍后再试'));
      if (g.sync && typeof g.sync.retryNow === 'function') g.sync.retryNow();
    },
    retryAllUpload() {
      const g = this.globalData();
      if (!g) return;
      let task = null;
      if (g.uploader && typeof g.uploader.retryAll === 'function') task = g.uploader.retryAll();
      else if (g.uploader && typeof g.uploader.flush === 'function') task = g.uploader.flush();
      if (task && typeof task.catch === 'function') task.catch(() => toast('上传重试失败，稍后再试'));
      if (g.sync && typeof g.sync.retryNow === 'function') g.sync.retryNow();
    },
    globalData() {
      try {
        const app = typeof getApp === 'function' ? getApp() : null;
        return app && app.globalData ? app.globalData : null;
      } catch (e) {
        return null;
      }
    },
    retryOne(e) {
      const id = e && e.currentTarget && e.currentTarget.dataset ? e.currentTarget.dataset.id : '';
      if (id) this.retryFailedIds([id]);
    },
    discardOne(e) {
      const id = e && e.currentTarget && e.currentTarget.dataset ? e.currentTarget.dataset.id : '';
      if (!id) return;
      const store = getStore();
      if (store.discardFailed) store.discardFailed([id]);
    },
    retryAll() {
      this.retryFailedIds(null);
    },
    discardAll() {
      const store = getStore();
      if (store.discardFailed) store.discardFailed();
    },
    retryFailedIds(ids) {
      const store = getStore();
      const moved = store.retryFailed ? store.retryFailed(ids || undefined) : 0;
      if (moved > 0) {
        const app = getApp();
        if (app && app.globalData.sync) app.globalData.sync.retryNow();
      }
    }
  }
});
