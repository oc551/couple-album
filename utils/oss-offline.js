// G 方案离线投递编排（spec §14.6）：PC 不可达时，把本地待传照片加密投到 OSS inbox。
// 凭证按 client_op_id 精确匹配；没有凭证就排队并给出可见原因，不丢数据。
const crypto = require('./crypto.js');
const { createOssUploader } = require('./oss-upload.js');

function photoMeta(photo) {
  return {
    id: photo.id,
    albumId: photo.albumId,
    caption: photo.caption,
    takenAt: photo.takenAt,
    place: photo.place,
    city: photo.city,
    lat: photo.lat,
    lng: photo.lng,
    width: photo.width,
    height: photo.height,
    media: photo.media || 'image',
    duration: photo.duration || 0,
    tags: photo.tags || [],
    note: photo.note || '',
    compExt: photo.compExt || ''
  };
}

function createOfflineUploader(deps) {
  const d = deps || {};
  const store = d.store;
  const readFile = d.readFile;
  const writeTemp = d.writeTemp;
  const uploadFile = d.uploadFile;
  const crypt = d.crypto || crypto;
  const clock = typeof d.now === 'function' ? d.now : () => Date.now();
  const isLocal = typeof d.isLocal === 'function' ? d.isLocal : null;
  const oss = createOssUploader({ store, uploadFile, writeTemp, crypto: crypt, now: clock });

  async function flush() {
    const result = { uploaded: 0, queued: 0, failed: 0, errors: [] };
    const meta = store.snapshot().meta;
    if (!meta.collectionKey) {
      result.queued = 1;
      result.errors.push({ reason: 'no-key' });
      return result;
    }
    const coupleId = meta.coupleId;
    if (!coupleId) {
      result.queued = 1;
      result.errors.push({ reason: 'no-couple' });
      return result;
    }
    store.pruneOssPolicies(clock());
    const ops = store
      .takeOutbox(1000)
      .filter((op) => op.entity === 'photo' && op.op === 'upsert');
    for (const op of ops) {
      const photo = store.photoById(op.id);
      if (!photo || photo.isDeleted || photo.ossUploaded || photo.remoteUploaded) continue;
      const compPath = photo.compPath || photo.path || '';
      if (!compPath) continue;
      if (isLocal && !isLocal(compPath)) continue;
      const policy = store.takeOssPolicyFor(coupleId, op.opId, clock());
      if (!policy) {
        result.queued += 1;
        result.errors.push({ id: photo.id, reason: 'no-policy' });
        continue;
      }
      try {
        const files = { comp: { bytes: await readFile(compPath) } };
        if (photo.thumb && photo.thumb !== compPath) files.thumb = { bytes: await readFile(photo.thumb) };
        if (photo.media !== 'video' && photo.media !== 'gif' && d.includeOrig && photo.path) {
          files.orig = { bytes: await readFile(photo.path) };
        }
        const res = await oss.uploadSession({ opId: op.opId, meta: photoMeta(photo), files: files, policy: policy });
        if (!res.uploaded) {
          store.restoreOssPolicy(policy, clock());
          result.queued += 1;
          result.errors.push({ id: photo.id, reason: res.reason || 'not-uploaded' });
          continue;
        }
        // 本机标记：失败重试不重复投递；不进 outbox（本地派生字段）
        store.patchLocalPhoto(photo.id, { ossUploaded: true });
        result.uploaded += 1;
      } catch (e) {
        // 失败不烧凭证：这次开机周期里还能用同一张重试
        store.restoreOssPolicy(policy, clock());
        result.failed += 1;
        result.errors.push({ id: photo.id, reason: (e && e.message) || 'upload-failed' });
      }
    }
    return result;
  }

  return { flush, refill: (api, token, opIds, count) => oss.refill(api, token, opIds, count) };
}

module.exports = { createOfflineUploader, photoMeta };
