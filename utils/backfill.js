// 小程序 readFile 不带 encoding 时返回 ArrayBuffer（没有 .length），
// 直接当 Buffer 用会静默算成“空文件”；这里统一成 Uint8Array 视图。
function toBytes(buf) {
  if (!buf) return new Uint8Array(0);
  if (buf instanceof Uint8Array) return buf;
  if (buf instanceof ArrayBuffer) return new Uint8Array(buf);
  if (buf.buffer) return new Uint8Array(buf.buffer, buf.byteOffset || 0, buf.byteLength || buf.length || 0);
  if (typeof buf.length === 'number') return Uint8Array.from(buf);
  return new Uint8Array(0);
}

function createBackfill(deps) {
  const store = deps.store;
  const api = deps.api;
  const net = deps.getNetworkType;
  const read = deps.readFile;
  const chunkSize = deps.chunkSize || 8 * 1024 * 1024;
  const eligible = deps.eligible || function () { return true; };

  function needs(p) {
    const image = !p.media || p.media === 'image';
    return !p.isDeleted && image && (p.origStatus === 'pending' || p.origStatus === 'failed') && eligible(p);
  }

  // 补传进度/结果只影响本机：走 patchLocalPhoto，避免每 8MB 分片就生成一条 outbox op
  function mark(id, patch) {
    if (typeof store.patchLocalPhoto === 'function') store.patchLocalPhoto(id, patch);
    else store.updatePhoto(id, patch);
  }

  async function uploadOne(p) {
    const bytes = toBytes(await read(p));
    if (!bytes.length) throw new Error('empty-file');
    const total = bytes.length;
    let offset = p.origOffset || 0;
    while (offset < total) {
      const view = bytes.subarray(offset, offset + chunkSize);
      // request 发二进制：交给它 ArrayBuffer，而不是 Uint8Array 视图
      const chunk = view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength);
      try {
        await api.uploadOrig(p.id, offset, chunk, total);
      } catch (e) {
        // 分片已落地但响应丢失：服务端回 409+当前 offset，按它的进度续传，不重复拼
        if (e && e.statusCode === 409 && e.data && Number.isFinite(Number(e.data.offset))) {
          offset = Number(e.data.offset);
          mark(p.id, { origOffset: offset });
          continue;
        }
        throw e;
      }
      offset += view.byteLength;
      mark(p.id, { origOffset: offset });
    }
    mark(p.id, { origStatus: 'done', origOffset: 0 });
  }

  async function run() {
    const result = { uploaded: 0, skipped: 0, failed: 0 };
    const network = typeof net === 'function' ? await net() : net;
    const queue = store.livePhotos().filter(needs);
    for (const p of queue) {
      if (network !== 'wifi') {
        result.skipped += 1;
        continue;
      }
      try {
        await uploadOne(p);
        result.uploaded += 1;
      } catch (e) {
        mark(p.id, { origStatus: 'failed' });
        result.failed += 1;
      }
    }
    return result;
  }

  function pending() {
    return store.livePhotos().filter(needs).length;
  }

  return { run: run, pending: pending };
}

module.exports = { createBackfill, toBytes };