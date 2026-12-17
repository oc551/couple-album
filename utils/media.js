const VIDEO_LIMIT = 50 * 1024 * 1024;
const GIF_LIMIT = 8 * 1024 * 1024;

const KIND_LABEL = { image: '图片', gif: 'GIF', video: '视频' };

function kindLabel(kind) {
  return KIND_LABEL[kind] || '其他文件';
}

function megabytes(bytes) {
  const n = bytes / 1024 / 1024;
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

// 第三参可选：注入 limits 时按注入值判定；缺省保持既有语义（图片无上限）。
function oversize(media, size, limits) {
  if (typeof size !== 'number') return false;
  const l = limits || {};
  const videoMax = typeof l.videoMaxBytes === 'number' ? l.videoMaxBytes : VIDEO_LIMIT;
  const gifMax = typeof l.gifMaxBytes === 'number' ? l.gifMaxBytes : GIF_LIMIT;
  if (media === 'video') return size > videoMax;
  if (media === 'gif') return size > gifMax;
  if (media === 'image') return typeof l.imageMaxBytes === 'number' && size > l.imageMaxBytes;
  return false;
}

function kindFromPath(path) {
  if (/\.(mp4|mov|m4v|3gp|webm)$/i.test(path)) return 'video';
  if (/\.gif$/i.test(path)) return 'gif';
  return 'image';
}

function skipMessage(unsupported, overs, allow, limits) {
  const parts = [];
  if (unsupported.length) {
    parts.push('已跳过不支持的' + unsupported.join('、') + '（当前支持' + allow.map(kindLabel).join('、') + '）');
  }
  if (overs.length) {
    const caps = [];
    if (allow.indexOf('video') >= 0) caps.push('视频≤' + megabytes(limits.videoMaxBytes) + 'MB');
    if (allow.indexOf('gif') >= 0) caps.push('GIF≤' + megabytes(limits.gifMaxBytes) + 'MB');
    if (allow.indexOf('image') >= 0 && typeof limits.imageMaxBytes === 'number') caps.push('图片≤' + megabytes(limits.imageMaxBytes) + 'MB');
    parts.push('已跳过超限的' + overs.join('、') + (caps.length ? '（' + caps.join(' / ') + '）' : ''));
  }
  return parts.join('；');
}

// 单文件处理：持久化 + 缩略图/comp + EXIF。抽出来供上传半屏逐张重试，createPicker 行为不变。
function itemPaths(item) {
  const out = [];
  if (!item) return out;
  [item.path, item.thumb, item.thumb320, item.thumb480, item.compPath].forEach((p) => {
    if (typeof p === 'string' && p && out.indexOf(p) < 0) out.push(p);
  });
  return out;
}

function cleanupPersisted(d, paths, protect) {
  if (!paths || !paths.length || typeof d.removeFiles !== 'function') return;
  const list = paths.filter((p, i) => typeof p === 'string' && p && paths.indexOf(p) === i && (!protect || protect.indexOf(p) < 0));
  if (!list.length) return;
  try {
    d.removeFiles(list);
  } catch (e) {}
}

async function processFile(f, d, allow, limits, onStep) {
  const step = typeof onStep === 'function' ? onStep : function () {};
  const media = f.media || kindFromPath(f.path);
  if (allow.indexOf(media) < 0) return { skip: 'unsupported', media: media };
  if (oversize(media, f.size, limits)) return { skip: 'oversize', media: media };
  const created = [];
  const keep = (p) => {
    if (typeof p !== 'string' || !p) return;
    if (p === f.path || (f.thumbTempFilePath && p === f.thumbTempFilePath)) return;
    if (created.indexOf(p) < 0) created.push(p);
  };
  try {
    const path = await d.persist(f.path);
    keep(path);
    step(0.4);
    let thumb;
    let thumb320 = '';
    let thumb480 = '';
    let width;
    let height;
    let duration = 0;
    if (media === 'video') {
      let posterPath = '';
      if (f.thumbTempFilePath) {
        posterPath = await d.persist(f.thumbTempFilePath);
        keep(posterPath);
      }
      thumb = f.thumbTempFilePath ? posterPath : path;
      width = f.width || 0;
      height = f.height || 0;
      duration = f.duration || 0;
    } else {
      let thumbs = null;
      if (typeof d.makeThumbs === 'function') {
        try {
          thumbs = await d.makeThumbs(path);
        } catch (e) {
          thumbs = null;
        }
      }
      if (thumbs) {
        keep(thumbs.thumb);
        keep(thumbs.thumb320);
        keep(thumbs.thumb480);
      }
      thumb = thumbs && thumbs.thumb ? thumbs.thumb : await d.makeThumb(path);
      keep(thumb);
      thumb320 = (thumbs && thumbs.thumb320) || '';
      thumb480 = (thumbs && thumbs.thumb480) || '';
      step(0.7);
      const info = await d.imageInfo(path);
      width = info.width;
      height = info.height;
    }
    let compPath = '';
    if (media === 'image' && typeof d.makeComp === 'function') {
      try {
        compPath = await d.makeComp(path);
      } catch (e) {
        compPath = '';
      }
      keep(compPath);
      step(0.9);
    }
    const item = { path: path, thumb: thumb, width: width, height: height, media: media, duration: duration };
    // 静图默认用 EXIF 拍摄时间；拿不到就不填，由 addPhotos 回退当前时间
    if (media === 'image' && typeof d.exifTime === 'function') {
      try {
        const takenAt = await d.exifTime(path);
        if (takenAt) item.takenAt = takenAt;
      } catch (e) {}
    }
    if (thumb320) item.thumb320 = thumb320;
    if (thumb480) item.thumb480 = thumb480;
    if (compPath) item.compPath = compPath;
    step(1);
    return { item: item, media: media };
  } catch (err) {
    cleanupPersisted(d, created, [f.path, f.thumbTempFilePath]);
    throw err;
  }
}

function createPicker(deps) {
  const d = deps || {};
  ['choose', 'toast', 'loading', 'persist', 'makeThumb', 'imageInfo'].forEach((k) => {
    if (typeof d[k] !== 'function') throw new Error('createPicker requires ' + k);
  });
  if (!Array.isArray(d.allow) || !d.allow.length) throw new Error('createPicker requires a non-empty allow list');
  if (!d.limits || typeof d.limits !== 'object') throw new Error('createPicker requires limits');
  const allow = d.allow;
  const limits = d.limits;

  return {
    async pick(opts) {
      const res = await d.choose(opts || {});
      const files = (res && res.files) || [];
      try {
        // 用户取消不是错误：不 loading、不 toast、不 reject。
        if (res && res.cancelled) return { items: [], skipped: [] };
        const items = [];
        const skipped = [];
        const unsupported = [];
        const overs = [];
        try {
          d.loading(true);
          for (const f of files) {
            const r = await processFile(f, d, allow, limits);
            if (r.skip === 'unsupported') {
              skipped.push(kindLabel(r.media));
              unsupported.push(kindLabel(r.media));
              continue;
            }
            if (r.skip === 'oversize') {
              skipped.push(kindLabel(r.media));
              overs.push(kindLabel(r.media));
              continue;
            }
            items.push(r.item);
          }
        } catch (e) {
          d.loading(false);
          const protect = [];
          files.forEach((f) => {
            if (!f) return;
            if (f.path) protect.push(f.path);
            if (f.thumbTempFilePath) protect.push(f.thumbTempFilePath);
          });
          const paths = [];
          items.forEach((it) => {
            itemPaths(it).forEach((p) => {
              if (paths.indexOf(p) < 0) paths.push(p);
            });
          });
          cleanupPersisted(d, paths, protect);
          throw e;
        }
        d.loading(false);
        const message = skipMessage(unsupported, overs, allow, limits);
        if (message) d.toast(message);
        return { items: items, skipped: skipped };
      } finally {
        if (d.release) await d.release(files);
      }
    }
  };
}

function pickAndPersist(count) {
  const mp = require('./platform/mp.js');
  return createPicker(mp.pickerDeps()).pick({ count: count }).then((r) => r.items);
}

// 只选图不处理：上传半屏要先出九宫格，再逐张给出进度
function pickRaw(count) {
  const mp = require('./platform/mp.js');
  return mp.pickerDeps().choose({ count: count });
}

module.exports = { kindFromPath, oversize, pickAndPersist, pickRaw, processFile, VIDEO_LIMIT, GIF_LIMIT, createPicker };