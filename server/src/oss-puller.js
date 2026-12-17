const fs = require('fs');
const path = require('path');
const crypt = require('../../utils/crypto.js');
const { deriveCollectionKey } = require('./collection-key.js');
const { isSafePhotoId } = require('./values.js');

// G 方案 PC 侧拉取（spec §14.7）：List → Get → 校验密文 sha256 → 解密 → tmp+原子改名 → 落 DB → 删对象。
// OSS 与 DB 都通过注入，便于本地用假实现做完整链路测试。
const COMP_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'mp4', 'mov', 'm4v', '3gp', 'webm'];
const ORPHAN_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const FILE_KINDS = ['comp', 'thumb', 'orig'];

// meta.id / meta.compExt 来自客户端加密载荷，落盘前必须过白名单，否则可穿出 storageRoot
function photoIdOf(meta) {
  const raw = meta && meta.id;
  const id = typeof raw === 'string' ? raw : '';
  if (!isSafePhotoId(id)) throw new Error('bad meta id');
  return id;
}

function compExt(meta) {
  const ext = String((meta && meta.compExt) || '').toLowerCase();
  if (COMP_EXTS.indexOf(ext) >= 0) return ext;
  const media = (meta && meta.media) || 'image';
  if (media === 'gif') return 'gif';
  if (media === 'video') return 'mp4';
  return 'jpg';
}

function relPathFor(kind, meta) {
  const id = photoIdOf(meta);
  if (kind === 'orig') return 'photos/orig/' + id + '.orig';
  if (kind === 'thumb') return 'photos/thumb/' + id + '.jpg';
  return 'photos/comp/' + id + '.' + compExt(meta);
}

function groupSessions(objects) {
  const map = new Map();
  (objects || []).forEach((obj) => {
    const key = String(obj.key || '');
    const m = /^(inbox\/([^/]+)\/([^/]+))\/(.+)$/.exec(key);
    if (!m) return;
    const dir = m[1] + '/';
    if (!map.has(dir)) map.set(dir, { dir: dir, coupleId: decodeURIComponent(m[2]), opId: decodeURIComponent(m[3]), objects: [] });
    map.get(dir).objects.push(obj);
  });
  return Array.from(map.values());
}

function safeDestPath(storageRoot, rel) {
  const rootResolved = path.resolve(storageRoot);
  const dest = path.resolve(storageRoot, rel);
  if (!dest.startsWith(rootResolved + path.sep)) throw new Error('escape storage root');
  return dest;
}

function rollbackMoved(moved, backups) {
  moved.slice().reverse().forEach((file) => {
    try { fs.unlinkSync(file); } catch (e) {}
  });
  backups.slice().reverse().forEach((b) => {
    try {
      if (fs.existsSync(b.dest)) fs.unlinkSync(b.dest);
      fs.renameSync(b.bak, b.dest);
    } catch (e) {}
  });
}

function createPuller(deps) {
  const d = deps || {};
  const oss = d.oss;
  const storageRoot = d.storageRoot;
  const collectionKey = d.collectionKey;
  const applySession = d.applySession;
  const cryptImpl = d.crypto || crypt;
  const listPrefix = d.listPrefix || 'inbox/';
  const log = d.log || (() => {});

  async function pullSession(session, keys) {
    const keyList = Array.isArray(keys) ? keys.filter(Boolean) : [keys].filter(Boolean);
    const find = (name) => session.objects.find((o) => o.key === session.dir + name);
    const metaObj = find('meta.enc');
    if (!metaObj) throw new Error('missing meta');
    const metaCipher = await oss.get(metaObj.key);
    let meta = null;
    let metaErr = null;
    for (const k of keyList) {
      try {
        meta = cryptImpl.decryptMeta(metaCipher, k);
        break;
      } catch (e) {
        metaErr = e;
      }
    }
    if (!meta) throw metaErr || new Error('meta decrypt failed');
    photoIdOf(meta);
    const files = meta.files || {};
    const kinds = FILE_KINDS.filter((kind) => files[kind]);
    const missing = kinds.filter((kind) => !find(kind + '.enc'));
    if (missing.length) {
      // 可能是上次删除部分成功后的残留会话：已 applied/purged 时不再落盘，直接交给清理
      const check = await applySession(meta, {}, { coupleId: session.coupleId, opId: session.opId, dir: session.dir, hashes: {}, nonces: {}, checkOnly: true });
      if (check && check.skipped) return { skipped: true, reason: check.reason || 'skipped', written: {} };
      throw new Error('missing ' + missing[0]);
    }
    const temps = [];
    const written = {};
    const hashes = {};
    const nonces = {};
    try {
      for (const kind of kinds) {
        const info = files[kind];
        const obj = find(kind + '.enc');
        const cipher = await oss.get(obj.key);
        if (cryptImpl.sha256Hex(cipher) !== info.sha256) throw new Error('sha256 mismatch ' + kind);
        let plain = null;
        let fileErr = null;
        for (const k of keyList) {
          try {
            plain = cryptImpl.decryptFile(cipher, k);
            break;
          } catch (e) {
            fileErr = e;
          }
        }
        if (!plain) throw fileErr || new Error('decrypt failed ' + kind);
        const rel = relPathFor(kind, meta);
        const dest = safeDestPath(storageRoot, rel);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        const tmp = dest + '.part-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2);
        temps.push({ tmp: tmp, dest: dest, kind: kind, rel: rel });
        fs.writeFileSync(tmp, Buffer.from(plain));
        // DB 口径与直传一致（相对 photos/ 根）；落盘路径仍带 photos/ 前缀
        written[kind] = rel.replace(/^photos[\\/]/, '');
        hashes[kind] = cryptImpl.sha256Hex(plain);
        nonces[kind] = cipher.subarray(8, 8 + 24);
      }
      const backups = [];
      const moved = [];
      try {
        for (const t of temps) {
          if (fs.existsSync(t.dest)) {
            const bak = t.dest + '.bak-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2);
            fs.renameSync(t.dest, bak);
            backups.push({ dest: t.dest, bak: bak });
          }
          fs.renameSync(t.tmp, t.dest);
          moved.push(t.dest);
        }
      } catch (e) {
        rollbackMoved(moved, backups);
        throw e;
      }
      let applied = null;
      try {
        applied = await applySession(meta, written, { coupleId: session.coupleId, opId: session.opId, dir: session.dir, hashes: hashes, nonces: nonces });
      } catch (e) {
        rollbackMoved(moved, backups);
        throw e;
      }
      if (applied && applied.skipped) {
        rollbackMoved(moved, backups);
        return { skipped: true, reason: applied.reason || 'skipped', written: {} };
      }
      backups.forEach((b) => {
        try { fs.unlinkSync(b.bak); } catch (e) {}
      });
      return written;
    } finally {
      temps.forEach((t) => {
        try { fs.unlinkSync(t.tmp); } catch (e) {}
      });
    }
  }

  async function pullOnce() {
    const result = { pulled: 0, failed: 0, deleted: 0, errors: [] };
    if (!collectionKey) {
      result.errors.push({ reason: 'no-collection-key' });
      return result;
    }
    const key = cryptImpl.decodeKey ? cryptImpl.decodeKey(collectionKey) : null;
    if (!key) {
      result.errors.push({ reason: 'bad-collection-key' });
      return result;
    }
    const objects = await oss.list(listPrefix);
    const sessions = groupSessions(objects);
    const baseKey = key;
    for (const session of sessions) {
      try {
        // 每对情侣派生独立密钥；base 密钥兜底旧版本已投递的会话
        const derivedText = deriveCollectionKey(collectionKey, session.coupleId);
        const keys = [cryptImpl.decodeKey(derivedText), baseKey].filter(Boolean);
        const outcome = await pullSession(session, keys);
        const keysToDel = session.objects.map((o) => o.key);
        const del = await oss.del(keysToDel);
        const deleted = (del && del.deleted) || 0;
        result.deleted += deleted;
        if (del && del.failed) result.errors.push({ dir: session.dir, reason: 'delete-failed', remaining: del.failed, failedKeys: del.failedKeys || [] });
        result.pulled += 1;
        if (outcome && outcome.skipped) log('pull session skipped: ' + session.dir + ' ' + outcome.reason);
      } catch (e) {
        const reason = (e && e.message) || 'pull-failed';
        // 半截会话（缺 meta）超龄后主动清掉，否则每轮轮询都报错、对象永久残留
        if (reason === 'missing meta') {
          const newest = session.objects.reduce((max, o) => Math.max(max, Number(o.lastModified) || 0), 0);
          if (newest && Date.now() - newest > ORPHAN_MAX_AGE_MS) {
            const del = await oss.del(session.objects.map((o) => o.key));
            const deleted = (del && del.deleted) || 0;
            result.deleted += deleted;
            result.errors.push({ dir: session.dir, reason: 'orphan-cleaned', deleted: deleted });
            log('orphan session cleaned: ' + session.dir);
            continue;
          }
        }
        result.failed += 1;
        result.errors.push({ dir: session.dir, reason: reason });
        log('pull session failed: ' + session.dir + ' ' + ((e && e.message) || e));
      }
    }
    return result;
  }

  return { pullOnce, pullSession, groupSessions };
}

module.exports = { createPuller, groupSessions, relPathFor, compExt, photoIdOf };
