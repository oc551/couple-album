const { statusOf, codeOf } = require('./errors.js');

const VIDEO_EXT = ['mp4', 'mov', 'm4v', '3gp', 'webm'];
const ORIG_STATUSES = ['pending', 'uploading', 'done', 'failed', 'skipped'];

function origStatusOf(value) {
  return typeof value === 'string' && ORIG_STATUSES.indexOf(value) >= 0 ? value : 'pending';
}

function mediaExt(path, media) {
  if (media === 'image') return 'jpg';
  if (media === 'gif') return 'gif';
  const m = String(path || '').match(/\.([a-z0-9]+)$/i);
  const ext = m ? m[1].toLowerCase() : '';
  return VIDEO_EXT.indexOf(ext) >= 0 ? ext : 'mp4';
}

function describeUploadError(err, phase) {
  if (phase === 'process') return '照片处理失败，请重试';
  const status = statusOf(err);
  const code = codeOf(err);
  const raw = String((err && (err.message || err.errMsg)) || err || '');
  if (code === 'revoked') return '已在其他设备退出登录，重新登录后会自动续传';
  if (code === 'expired') return '登录已过期，重新登录后会自动续传';
  if (code === 'unauthorized') return '需要重新登录，重新登录后会自动续传';
  if (code === 'no-server') return '还没连接电脑端，连接后会自动上传';
  if (code === 'upload_pending') return '电脑端仍在处理这张照片，稍后会自动重试';
  if (code === 'no-thumb-uploader') return '视频封面处理失败，请重试';
  if (code === 'bad-json') return '电脑端返回的数据看不懂，稍后会自动重试';
  if (code === 'timeout' || /timeout|timed out/i.test(raw)) return '上传超时，稍后会自动重试';
  if (code === 'network' || /fail|network/i.test(raw)) return '网络不稳定，稍后会自动重试';
  if (status === 401) return '登录已过期，重新登录后会自动续传';
  if (status === 403) return '没有权限上传到这台电脑';
  if (status === 404) return '电脑端找不到对应相册，稍后会自动重试';
  if (status === 409) return '电脑端仍在处理这张照片，稍后会自动重试';
  if (status === 413) return '照片太大，电脑端拒绝接收';
  if (status === 429) return '上传太频繁，稍后会自动重试';
  if (status === 507) return '电脑端磁盘空间不足，清理后会自动续传';
  if (status === 503) return '电脑端暂时无法处理，稍后会自动重试';
  if (status >= 500) return '电脑端服务异常，稍后会自动重试';
  if (status >= 400) return '电脑端拒绝接收这张照片，请检查后重试';
  if (/cancel/i.test(raw)) return '已取消';
  return '上传失败，稍后会自动重试';
}

function createUploader(deps) {
  const d = deps || {};
  const store = d.store;
  const uploadPhoto = d.uploadPhoto;
  const uploadThumb = d.uploadThumb;
  const makeComp = d.makeComp || (() => Promise.resolve(''));
  const isLocal = d.isLocal || ((p) => !!p && p.indexOf(wx.env.USER_DATA_PATH) === 0);
  const compCache = new Map();
  const reuseComp = d.reuseComp === true;
  const inflight = new Set();
  let running = null;
  let runningTarget = null;

  function needs(p) {
    return !!p && !p.isDeleted && !p.ossUploaded && ['image', 'gif', 'video'].indexOf(p.media || 'image') >= 0 && !p.remoteUploaded && isLocal(p.path);
  }

  function patchLocal(id, patch) {
    if (typeof store.patchLocalPhoto === 'function') store.patchLocalPhoto(id, patch);
    else store.updatePhoto(id, patch);
  }

  function findPhoto(id) {
    if (typeof store.photoById === 'function') return store.photoById(id);
    return (store.snapshot().photos || []).find((p) => p && p.id === id) || null;
  }

  function needsUpload(photoOrId) {
    const p = typeof photoOrId === 'string' ? findPhoto(photoOrId) : photoOrId;
    return needs(p);
  }

  function stateOf(p) {
    if (!p || p.isDeleted) return '';
    if (p.remoteUploaded || p.ossUploaded) return 'uploaded';
    if (!needs(p)) return '';
    if (inflight.has(p.id)) return 'uploading';
    if (p.uploadState === 'failed') return 'failed';
    return 'pending';
  }

  function items() {
    const out = [];
    (store.snapshot().photos || []).forEach((p) => {
      const state = stateOf(p);
      if (!state || state === 'uploaded') return;
      out.push({
        id: p.id,
        albumId: p.albumId || '',
        caption: p.caption || '',
        media: p.media || 'image',
        thumb: p.thumb320 || p.thumb || '',
        state: state,
        error: state === 'failed' ? (p.uploadError || describeUploadError(null)) : ''
      });
    });
    return out;
  }

  function stats() {
    const out = { pending: 0, uploading: 0, failed: 0, total: 0 };
    items().forEach((it) => {
      if (out[it.state] !== undefined) out[it.state] += 1;
      out.total += 1;
    });
    return out;
  }

  function buildMeta(p, media) {
    return {
      id: p.id,
      albumId: p.albumId,
      caption: p.caption,
      takenAt: p.takenAt,
      place: p.place,
      city: p.city,
      lat: p.lat,
      lng: p.lng,
      width: p.width,
      height: p.height,
      media: media,
      ext: mediaExt(p.path, media),
      duration: p.duration || 0,
      origStatus: origStatusOf(p.origStatus),
      tags: p.tags,
      note: p.note
    };
  }

  async function resolveComp(p, media) {
    if (media !== 'image') return p.path;
    if (p.compPath) return p.compPath;
    if (reuseComp && compCache.has(p.id)) return compCache.get(p.id);
    const comp = await makeComp(p.path);
    if (reuseComp && comp) compCache.set(p.id, comp);
    return comp;
  }

  async function uploadOne(photo) {
    const p = findPhoto(photo.id) || photo;
    if (!needs(p)) return 'skipped';
    const media = p.media || 'image';
    inflight.add(p.id);
    let result = 'failed';
    let finalPatch = null;
    patchLocal(p.id, { uploadState: 'uploading', uploadError: '' });
    try {
      let comp = '';
      try {
        comp = await resolveComp(p, media);
      } catch (e) {
        finalPatch = { uploadState: 'failed', uploadError: describeUploadError(e, 'process') };
      }
      if (!finalPatch && !comp) {
        finalPatch = { uploadState: 'failed', uploadError: describeUploadError(null, 'process') };
      }
      if (!finalPatch) {
        try {
          await uploadPhoto({ id: p.id, compPath: comp, meta: buildMeta(p, media) });
          if (media === 'video' && p.thumb && p.thumb !== p.path) {
            if (!uploadThumb) throw new Error('no-thumb-uploader');
            await uploadThumb({ id: p.id, thumbPath: p.thumb });
          }
          // 上传完成只是本机状态：走本地 patch，不制造 outbox/changes 噪声
          finalPatch = { remoteUploaded: true, uploadState: 'uploaded', uploadError: '' };
          result = 'uploaded';
        } catch (e) {
          finalPatch = { uploadState: 'failed', uploadError: describeUploadError(e) };
        }
      }
    } finally {
      inflight.delete(p.id);
    }
    patchLocal(p.id, finalPatch);
    if (result === 'uploaded') compCache.delete(p.id);
    return result;
  }

  async function run(targetId) {
    let photos = (store.snapshot().photos || []).filter(needs);
    if (targetId) photos = photos.filter((p) => p.id === targetId);
    const list = photos.slice(0, d.limit || 9);
    let uploaded = 0;
    let failed = 0;
    for (const p of list) {
      const res = await uploadOne(p);
      if (res === 'uploaded') uploaded += 1;
      else if (res === 'failed') failed += 1;
    }
    return { uploaded: uploaded, failed: failed };
  }

  function kick(targetId) {
    const task = run(targetId || '').finally(() => {
      running = null;
      runningTarget = null;
    });
    running = task;
    runningTarget = targetId || null;
    return task;
  }

  function flush() {
    if (running) {
      if (runningTarget) {
        const wait = running;
        return wait.then(() => flush());
      }
      return running;
    }
    return kick(null);
  }

  function clearFailure(id) {
    const p = findPhoto(id);
    if (!p) return false;
    if (p.uploadState === 'failed' || p.uploadError) {
      patchLocal(id, { uploadState: 'pending', uploadError: '' });
    }
    return needs(p);
  }

  function retry(id) {
    if (!clearFailure(id)) return Promise.resolve({ uploaded: 0, failed: 0 });
    if (running) {
      const wait = running;
      return wait.then(() => retry(id));
    }
    return kick(id);
  }

  function retryAll() {
    (store.snapshot().photos || []).forEach((p) => {
      if (p && p.uploadState === 'failed' && needs(p)) patchLocal(p.id, { uploadState: 'pending', uploadError: '' });
    });
    if (running) {
      const wait = running;
      return wait.then(() => flush());
    }
    return flush();
  }

  return {
    flush: flush,
    pending() {
      return (store.snapshot().photos || []).filter(needs).length;
    },
    items: items,
    stats: stats,
    needsUpload: needsUpload,
    retry: retry,
    retryAll: retryAll
  };
}

module.exports = { createUploader, mediaExt, describeUploadError };
