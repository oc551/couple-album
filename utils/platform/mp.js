function soundDeps() {
  const onError = (e) => {
    // toast 自身失败时并未显示错误，必须把原始播放错误交回调用方。
    try { wx.showToast({ title: '音效播放失败', icon: 'none' }); } catch (x) { throw e; }
  };
  return {
    theme: require('../../theme/starry/theme.js'),
    createAudio: () => {
      const context = wx.createInnerAudioContext();
      context.onError(onError);
      return context;
    },
    onError: onError
  };
}

function pickerDeps() {
  const media = require('../media.js');
  const fsu = require('../fs.js');
  return {
    choose: (opts) => new Promise((resolve, reject) => {
      wx.chooseMedia({
        count: opts.count || 9,
        mediaType: ['image', 'video'],
        sourceType: ['album', 'camera'],
        sizeType: ['original'],
        maxDuration: 60,
        camera: 'back',
        success: (res) => resolve({
          files: (res.tempFiles || []).map((f) => ({
            path: f.tempFilePath,
            size: f.size,
            media: f.fileType === 'video' ? 'video' : media.kindFromPath(f.tempFilePath),
            width: f.width || 0,
            height: f.height || 0,
            duration: f.duration || 0,
            thumbTempFilePath: f.thumbTempFilePath || ''
          }))
        }),
        // 现状语义：用户取消 resolve 空，不是 reject。
        fail: (err) => {
          if (err && /cancel/i.test(err.errMsg || '')) { resolve({ files: [], cancelled: true }); return; }
          const e = new Error((err && err.errMsg) || 'choose-failed');
          e.errMsg = err && err.errMsg;
          reject(e);
        }
      });
    }),
    toast: (m) => wx.showToast({ title: m, icon: 'none' }),
    loading: (on) => { if (on) wx.showLoading({ title: '处理中…' }); else wx.hideLoading(); },
    allow: ['image', 'gif', 'video'],
    limits: { videoMaxBytes: media.VIDEO_LIMIT, gifMaxBytes: media.GIF_LIMIT, imageMaxBytes: null },
    persist: (p) => fsu.persistPhoto(p),
    makeThumb: (p) => fsu.makeThumb(p),
    makeThumbs: (p) => fsu.makeThumbs(p),
    makeComp: (p) => fsu.makeComp(p),
    imageInfo: (p) => fsu.imageInfo(p),
    removeFiles: (paths) => {
      if (typeof fsu.removePhotoFiles !== 'function') return;
      (paths || []).forEach((p) => {
        try {
          fsu.removePhotoFiles({ path: p });
        } catch (e) {}
      });
    },
    // 只读头部 256KB：EXIF 在 APP1 段内，避免把整张原图读进内存
    exifTime: (p) => new Promise((resolve) => {
      wx.getFileSystemManager().readFile({
        filePath: p,
        position: 0,
        length: 256 * 1024,
        success: (r) => {
          try {
            resolve(require('../exif.js').readJpegTime(r.data));
          } catch (e) {
            resolve(0);
          }
        },
        fail: () => resolve(0)
      });
    })
  };
}

module.exports = { soundDeps, pickerDeps };