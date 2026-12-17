const { dateLabel, timeLabel } = require('./format.js');

function displayPath(photo) {
  if (!photo) return '';
  const media = photo.media || 'image';
  if (media === 'image') return photo.compPath || photo.path || photo.thumb || '';
  return photo.path || photo.thumb || '';
}

function decoratePhoto(photo) {
  if (!photo) return null;
  return Object.assign({}, photo, {
    dateText: dateLabel(photo.takenAt),
    timeText: timeLabel(photo.takenAt),
    displayPath: displayPath(photo)
  });
}

// 保存到手机的取图优先级：本地原图 > 远端原图（需下载）> 当前显示副本（comp/thumb）
// 远端照片的 path 是 ca-cache 里的压缩副本，直接用它保存会丢掉原图质量。
function saveSource(photo, isLocal) {
  const p = photo || {};
  const local = typeof isLocal === 'function' ? isLocal : () => false;
  if (p.media !== 'video' && p.origPath && local(p.origPath)) {
    return { kind: 'file', path: p.origPath };
  }
  if (p.media !== 'video' && p.remoteUrls && p.remoteUrls.orig) {
    return { kind: 'remote', url: p.remoteUrls.orig };
  }
  return { kind: 'file', path: p.path || p.compPath || p.thumb || '' };
}

module.exports = { displayPath, decoratePhoto, saveSource };
