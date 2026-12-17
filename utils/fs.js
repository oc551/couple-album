const { uid } = require('./id.js');

const THUMB_MAX = 960;
const THUMB_QUALITY = 0.9;
const THUMB320_MAX = 320;
const THUMB320_QUALITY = 0.85;
const THUMB480_MAX = 480;
const THUMB480_QUALITY = 0.85;
const COMP_MAX = 1920;
const COMP_QUALITY = 0.8;
let photoRoot = '';

function fs() {
  return wx.getFileSystemManager();
}

function photoDir() {
  return photoRoot || wx.env.USER_DATA_PATH + '/ca-photos';
}

function setPhotoRoot(root) {
  photoRoot = root || '';
}

function ensureDir() {
  const manager = fs();
  try {
    manager.accessSync(photoDir());
  } catch (e) {
    manager.mkdirSync(photoDir(), true);
  }
}

function extOf(tempPath) {
  const m = String(tempPath).match(/\.(jpg|jpeg|png|webp|gif|mp4|mov|m4v|3gp|webm)$/i);
  return m ? m[1].toLowerCase() : 'jpg';
}

function isOwnPhoto(p) {
  return typeof p === 'string' && p.indexOf(photoDir() + '/') === 0;
}

function persistPhoto(tempPath) {
  ensureDir();
  const dest = photoDir() + '/' + uid('img') + '.' + extOf(tempPath);
  fs().copyFileSync(tempPath, dest);
  return dest;
}

function renderResized(srcPath, max, quality) {
  return new Promise((resolve) => {
    try {
      const canvas = wx.createOffscreenCanvas({ type: '2d', width: max, height: max });
      const ctx = canvas.getContext('2d');
      const img = canvas.createImage();
      img.onload = () => {
        const scale = Math.min(max / img.width, max / img.height, 1);
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        canvas.width = w;
        canvas.height = h;
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        wx.canvasToTempFilePath({
          canvas: canvas,
          fileType: 'jpg',
          quality: quality,
          success(res) {
            resolve(res.tempFilePath);
          },
          fail() {
            resolve('');
          }
        });
      };
      img.onerror = () => resolve('');
      img.src = srcPath;
    } catch (e) {
      resolve('');
    }
  });
}

async function makeThumb(srcPath) {
  const tmp = await renderResized(srcPath, THUMB_MAX, THUMB_QUALITY);
  if (!tmp) return srcPath;
  try {
    return persistPhoto(tmp);
  } catch (e) {
    return srcPath;
  }
}

function makeCompTemp(srcPath) {
  return renderResized(srcPath, COMP_MAX, COMP_QUALITY);
}

async function makeThumbs(srcPath, options) {
  const opts = options || {};
  const full = opts.full !== false;
  const out = {};
  const specs = [
    ['thumb320', THUMB320_MAX, THUMB320_QUALITY],
    ['thumb480', THUMB480_MAX, THUMB480_QUALITY]
  ];
  if (full) specs.push(['thumb', THUMB_MAX, THUMB_QUALITY]);
  for (const spec of specs) {
    const tmp = await renderResized(srcPath, spec[1], spec[2]);
    if (!tmp) continue;
    try {
      out[spec[0]] = persistPhoto(tmp);
    } catch (e) {}
  }
  if (full && !out.thumb) out.thumb = srcPath;
  return out;
}

async function makeComp(srcPath) {
  const tmp = await renderResized(srcPath, COMP_MAX, COMP_QUALITY);
  if (!tmp) return '';
  try {
    return persistPhoto(tmp);
  } catch (e) {
    return '';
  }
}

function imageInfo(srcPath) {
  return new Promise((resolve) => {
    wx.getImageInfo({
      src: srcPath,
      success(res) {
        resolve({ width: res.width, height: res.height });
      },
      fail() {
        resolve({ width: 0, height: 0 });
      }
    });
  });
}

function removePhotoFiles(photo) {
  const manager = fs();
  [photo.path, photo.thumb320, photo.thumb480, photo.thumb, photo.compPath].forEach((p) => {
    if (p && p.indexOf(wx.env.USER_DATA_PATH) === 0) {
      try {
        manager.unlinkSync(p);
      } catch (e) {}
    }
  });
}

// 注入版与 mp 版语义差异（故意）：mp makeThumb 失败回退 srcPath，注入版让失败响亮抛出，由 web 壳给可见文案。
function createFs(deps) {
  const d = deps || {};
  if (!d.resize || !d.persist || !d.info || !d.remove || !d.isOwn) {
    throw new Error('createFs requires resize/persist/info/remove/isOwn');
  }
  const root = d.root || '';
  return {
    photoDir: () => root,
    isOwnPhoto: (p) => d.isOwn(p),
    extOf,
    async makeThumb(src) {
      const handle = await d.resize(src, THUMB_MAX, THUMB_QUALITY);
      return d.persist(handle, extOf(src));
    },
    async makeThumbs(src, options) {
      const opts = options || {};
      const out = {};
      const specs = [
        ['thumb320', THUMB320_MAX, THUMB320_QUALITY],
        ['thumb480', THUMB480_MAX, THUMB480_QUALITY]
      ];
      if (opts.full !== false) specs.push(['thumb', THUMB_MAX, THUMB_QUALITY]);
      for (const spec of specs) {
        const handle = await d.resize(src, spec[1], spec[2]);
        out[spec[0]] = await d.persist(handle, extOf(src));
      }
      return out;
    },
    makeCompTemp(src) { return d.resize(src, COMP_MAX, COMP_QUALITY); },
    async makeComp(src) {
      const handle = await d.resize(src, COMP_MAX, COMP_QUALITY);
      return d.persist(handle, extOf(src));
    },
    imageInfo(src) { return d.info(src); },
    persistPhoto(src) { return d.persist(src, extOf(src)); },
    async removePhotoFiles(photo) {
      const targets = [photo.path, photo.thumb320, photo.thumb480, photo.thumb, photo.compPath].filter((p) => d.isOwn(p));
      if (targets.length) await d.remove(targets);
    }
  };
}

module.exports = {
  persistPhoto,
  makeThumb,
  makeThumbs,
  makeCompTemp,
  makeComp,
  imageInfo,
  removePhotoFiles,
  photoDir,
  isOwnPhoto,
  extOf,
  setPhotoRoot,
  THUMB_MAX,
  THUMB_QUALITY,
  THUMB320_MAX,
  THUMB320_QUALITY,
  THUMB480_MAX,
  THUMB480_QUALITY,
  COMP_MAX,
  COMP_QUALITY,
  createFs
};