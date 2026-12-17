const { getStore } = require('../../utils/store.js');
const { createApi } = require('../../utils/api.js');
const { icon } = require('../../utils/icons.js');
const { dateLabel } = require('../../utils/format.js');
const sound = require('../../utils/sound.js');
const { saveSource } = require('../../utils/lightbox-view.js');
const geo = require('../../utils/geo.js');

function isLocalFile(p) {
  return !!p && typeof wx !== 'undefined' && !!wx.env && p.indexOf(wx.env.USER_DATA_PATH) === 0;
}

function dateInput(takenAt) {
  return dateLabel(takenAt).replace(/\./g, '-');
}

function toast(inst, title) {
  if (typeof wx !== 'undefined' && typeof wx.showToast === 'function') {
    wx.showToast({ title: title, icon: 'none' });
  }
}

function resetMetaEdit(inst) {
  inst._place = null;
  inst._metaDate = null;
  inst._metaBase = null;
  inst._metaEditing = false;
}

function metaBase(inst) {
  if (inst._metaBase) return inst._metaBase;
  const p = inst.data.current || {};
  return {
    caption: p.caption || '',
    takenAt: dateInput(p.takenAt),
    place: p.place || ''
  };
}

function isMetaDirty(inst) {
  if (!inst.data.current) return false;
  const pendingTag = String(inst.data.tagInput || '').trim().length > 0;
  if (inst._place) return true;
  // 抽屉从未打开且没有待保存标签/选点时，默认空草稿不能覆盖照片已有标注。
  const active = inst.data.showMeta === true || inst._metaEditing === true;
  if (!active) return pendingTag;
  const base = metaBase(inst);
  const draft = inst.data.draft || {};
  if ((draft.caption || '') !== (base.caption || '')) return true;
  if ((draft.place || '') !== (base.place || '')) return true;
  if ((draft.takenAt || '') !== (base.takenAt || '')) return true;
  return pendingTag;
}

function flushMetaDraft(inst) {
  const cur = inst.data.current;
  if (!cur) return false;
  if (!isMetaDirty(inst)) {
    resetMetaEdit(inst);
    return false;
  }
  const base = metaBase(inst);
  const d = inst.data.draft || {};
  const patch = {};
  if ((d.caption || '') !== (base.caption || '')) patch.caption = d.caption || '';
  if ((d.place || '') !== (base.place || '')) patch.place = d.place || '';
  if (d.takenAt && d.takenAt !== base.takenAt) {
    patch.takenAt = new Date(d.takenAt.replace(/-/g, '/')).getTime();
  }
  if (inst._place) {
    patch.lat = inst._place.lat;
    patch.lng = inst._place.lng;
    if (inst._place.city) patch.city = inst._place.city;
  }
  const tag = String(inst.data.tagInput || '').trim();
  const store = getStore();
  if (Object.keys(patch).length) store.updatePhoto(cur.id, patch);
  if (tag) store.addTag(cur.id, tag);
  resetMetaEdit(inst);
  if (tag) inst.setData({ tagInput: '' });
  return Object.keys(patch).length > 0 || !!tag;
}

function createLightboxActions() {
  return {
    like() {
      if (!this.data.current) return;
      const store = getStore();
      const on = store.toggleLike(this.data.current.id);
      sound.play(on ? 'pop' : 'clip', store.snapshot().meta.sound);
    },
    favorite() {
      if (!this.data.current) return;
      const store = getStore();
      store.updatePhoto(this.data.current.id, { favorite: !this.data.current.favorite });
    },
    isMetaDirty() {
      return isMetaDirty(this);
    },
    // 关闭抽屉/切线/关闭灯箱前把未保存的文字、日期、地点、标签落盘到当前照片；返回是否真的写入。
    flushMetaDraft() {
      return flushMetaDraft(this);
    },
    toggleComments() {
      const opening = !this.data.showComments;
      if (opening && this.data.showMeta && isMetaDirty(this)) {
        const saved = flushMetaDraft(this);
        if (saved) toast(this, '已自动保存标注');
      }
      this.setData({ showComments: opening, showMeta: false });
    },
    closeDrawer() {
      if (this.data.showMeta) {
        this.toggleMeta();
        return;
      }
      if (this.data.showComments) this.toggleComments();
    },
    onCommentInput(e) {
      this.setData({ commentBody: e.detail.value });
    },
    sendComment() {
      if (!this.data.current) return;
      const store = getStore();
      const created = store.addComment(this.data.current.id, this.data.commentBody);
      if (created) {
        sound.play('pop', store.snapshot().meta.sound);
        this.setData({ commentBody: '' });
      }
    },
    delComment(e) {
      const id = e.currentTarget.dataset.id;
      const store = getStore();
      const comment = store.snapshot().comments.find((c) => c.id === id);
      if (!comment) return;
      if (comment.authorId !== store.snapshot().meta.me.id) {
        toast(this, '只能删除自己的评论');
        return;
      }
      store.deleteComment(id);
    },
    toggleMeta() {
      const p = this.data.current;
      if (!p) return;
      if (this.data.showMeta) {
        const saved = flushMetaDraft(this);
        this._metaEditing = false;
        this.setData({ showMeta: false });
        if (saved) toast(this, '已自动保存标注');
        return;
      }
      const dateStr = dateInput(p.takenAt);
      this._place = null;
      this._metaDate = dateStr;
      this._metaBase = { caption: p.caption || '', takenAt: dateStr, place: p.place || '' };
      this._metaEditing = true;
      this.setData({
        showMeta: true,
        showComments: false,
        draft: { caption: p.caption || '', takenAt: dateStr, place: p.place || '' }
      });
    },
    // 位置/城市唯一采集口：地图选点后写 lat/lng/city，随 store 走 outbox 同步与足迹页分组
    pickPlace() {
      const proceed = () => {
        wx.chooseLocation({
          success: (res) => {
            const loc = geo.placeFromChoose(res);
            this._place = loc;
            this.setData({ draft: Object.assign({}, this.data.draft, { place: loc.place || this.data.draft.place }) });
            if (!loc.city) wx.showToast({ title: '已选地点，但未能识别城市', icon: 'none' });
          },
          fail: (err) => {
            if (err && /cancel/i.test(err.errMsg || '')) return;
            wx.showToast({ title: '选位置失败：' + ((err && err.errMsg) || '未知错误'), icon: 'none' });
          }
        });
      };
      if (wx.requirePrivacyAuthorize) {
        wx.requirePrivacyAuthorize({ success: proceed, fail: () => wx.showToast({ title: '需要位置授权', icon: 'none' }) });
      } else {
        proceed();
      }
    },
    onDraft(e) {
      const field = e.currentTarget.dataset.field;
      const draft = Object.assign({}, this.data.draft);
      draft[field] = e.detail.value;
      this.setData({ draft: draft });
    },
    saveMeta() {
      const cur = this.data.current;
      if (!cur) return;
      const store = getStore();
      const d = this.data.draft || {};
      const patch = { caption: d.caption || '', place: d.place || '' };
      if (d.takenAt && d.takenAt !== this._metaDate) {
        patch.takenAt = new Date(d.takenAt.replace(/-/g, '/')).getTime();
      }
      if (this._place) {
        patch.lat = this._place.lat;
        patch.lng = this._place.lng;
        if (this._place.city) patch.city = this._place.city;
      }
      store.updatePhoto(cur.id, patch);
      const tag = String(this.data.tagInput || '').trim();
      if (tag) store.addTag(cur.id, tag);
      resetMetaEdit(this);
      sound.play('clip', store.snapshot().meta.sound);
      this.setData({ showMeta: false, tagInput: '' });
    },
    onTagInput(e) {
      this.setData({ tagInput: e.detail.value });
    },
    addTag() {
      if (!this.data.current) return;
      const store = getStore();
      store.addTag(this.data.current.id, this.data.tagInput);
      this.setData({ tagInput: '' });
    },
    removeTag(e) {
      if (!this.data.current) return;
      const store = getStore();
      store.removeTag(this.data.current.id, e.currentTarget.dataset.tag);
    },
    save() {
      const p = this.data.current;
      if (!p) return;
      const store = getStore();
      const serverUrl = store.snapshot().meta.serverUrl || '';
      const src = saveSource(p, isLocalFile);
      const saver = p.media === 'video' ? wx.saveVideoToPhotosAlbum : wx.saveImageToPhotosAlbum;
      const run = (filePath) => {
        saver({
          filePath: filePath,
          success() {
            wx.showToast({ title: '已保存到手机', icon: 'success' });
          },
          fail(err) {
            if (err && /auth|privacy|deny/i.test(err.errMsg || '')) {
              wx.showModal({
                title: '需要相册权限',
                content: '请在设置中允许保存照片到相册',
                confirmText: '去设置',
                success(res) {
                  if (res.confirm) wx.openSetting({});
                }
              });
            } else {
              wx.showToast({ title: '保存失败', icon: 'none' });
            }
          }
        });
      };
      const downloadRemote = (rawUrl, attempt) => {
        const url = rawUrl.charAt(0) === '/' ? serverUrl + rawUrl : rawUrl;
        wx.downloadFile({
          url: url,
          success(res) {
            if (res.statusCode === 200 && res.tempFilePath) {
              wx.hideLoading();
              run(res.tempFilePath);
              return;
            }
            // 签名 URL 只有 300s：过期/无权限时换新签名重试一次
            if (attempt === 0 && (res.statusCode === 403 || res.statusCode === 401)) {
              refreshAndRetry(rawUrl);
              return;
            }
            wx.hideLoading();
            wx.showToast({ title: '原图下载失败', icon: 'none' });
          },
          fail(err) {
            if (attempt === 0) {
              refreshAndRetry(rawUrl);
              return;
            }
            wx.hideLoading();
            wx.showToast({ title: '原图下载失败：' + ((err && err.errMsg) || '网络'), icon: 'none' });
          }
        });
      };
      const refreshAndRetry = (rawUrl) => {
        const token = store.snapshot().meta.token;
        if (!token || !serverUrl) {
          wx.hideLoading();
          wx.showToast({ title: '原图在电脑上，先连上电脑再保存', icon: 'none' });
          return;
        }
        createApi({ baseUrl: serverUrl })
          .photoUrls(p.id, token)
          .then((r) => {
            const fresh = (r && r.remoteUrls && r.remoteUrls.orig) || '';
            if (!fresh) throw new Error('no-orig-url');
            if (typeof store.patchLocalPhoto === 'function') {
              store.patchLocalPhoto(p.id, { remoteUrls: Object.assign({}, p.remoteUrls || {}, r.remoteUrls) });
            }
            downloadRemote(fresh, 1);
          })
          .catch(() => {
            wx.hideLoading();
            wx.showToast({ title: '原图下载失败', icon: 'none' });
          });
      };
      const proceed = () => {
        if (src.kind === 'remote') {
          if (src.url.charAt(0) === '/' && !serverUrl) {
            wx.showToast({ title: '原图在电脑上，先连上电脑再保存', icon: 'none' });
            return;
          }
          wx.showLoading({ title: '下载原图…' });
          downloadRemote(src.url, 0);
          return;
        }
        if (!src.path) {
          wx.showToast({ title: '这一版还在电脑上，开机后可保存', icon: 'none' });
          return;
        }
        run(src.path);
      };
      if (wx.requirePrivacyAuthorize) {
        wx.requirePrivacyAuthorize({ success: proceed, fail: () => wx.showToast({ title: '需要隐私授权', icon: 'none' }) });
      } else {
        proceed();
      }
    },
    remove() {
      if (!this.data.current) return;
      const store = getStore();
      const id = this.data.current.id;
      wx.showModal({
        title: '删除这张照片？',
        content: '会进入回收站，可恢复',
        confirmColor: '#D9534F',
        success: (res) => {
          if (res.confirm) {
            store.deletePhoto(id);
            this.triggerEvent('deleted', { id: id });
            this.rebuild(
              this.data.ids.filter((x) => x !== id),
              this.data.index
            );
          }
        }
      });
    }

  };
}

module.exports = { createLightboxActions };
