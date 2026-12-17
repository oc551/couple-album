function clonePayload(payload) {
  if (payload === undefined || payload === null) return null;
  return JSON.parse(JSON.stringify(payload));
}

const LOCAL_ENTITIES = ['photo', 'album', 'comment', 'like', 'anniversary', 'wish', 'checkin'];

function createOutbox(ctx) {
  const state = ctx.state;
  const persist = ctx.persist;
  const notify = ctx.notify;
  const SYNCED_META = Array.isArray(ctx.SYNCED_META) ? ctx.SYNCED_META : [];

  function toFailedEntry(op) {
    return {
      opId: op.opId,
      op: op.op,
      entity: op.entity,
      id: op.id,
      payload: clonePayload(op.payload),
      seq: op.seq,
      createdAt: op.createdAt,
      error: typeof op.error === 'string' ? op.error : String(op.error || 'apply_failed'),
      failedAt: op.failedAt || Date.now()
    };
  }

  function toOutboxOp(entry, payload) {
    return {
      opId: entry.opId,
      op: entry.op,
      entity: entry.entity,
      id: entry.id,
      payload: clonePayload(payload === undefined ? entry.payload : payload),
      seq: entry.seq,
      createdAt: entry.createdAt
    };
  }

  function findLocalEntity(entity, id, payload) {
    if (entity === 'photo') return state.photos.find((p) => p.id === id) || null;
    if (entity === 'album') return state.albums.find((a) => a.id === id) || null;
    if (entity === 'comment') return state.comments.find((c) => c.id === id) || null;
    if (entity === 'anniversary') return state.anniversaries.find((a) => a.id === id) || null;
    if (entity === 'wish') return state.wishes.find((w) => w.id === id) || null;
    if (entity === 'checkin') return state.checkins.find((c) => c.id === id) || null;
    if (entity === 'like') {
      const src = payload && typeof payload === 'object' ? payload : {};
      const cut = typeof id === 'string' ? id.indexOf(':') : -1;
      const photoId = src.photoId || (cut > 0 ? id.slice(0, cut) : '');
      const userId = src.userId || (cut > 0 ? id.slice(cut + 1) : '');
      if (!photoId || !userId) return null;
      return state.likes.find((l) => l.photoId === photoId && l.userId === userId) || null;
    }
    return null;
  }

  function rebuildMetaPayload(payload) {
    const src = payload && typeof payload === 'object' ? payload : {};
    const out = {};
    SYNCED_META.forEach((k) => {
      if (Object.prototype.hasOwnProperty.call(src, k) && state.meta && state.meta[k] !== undefined) {
        out[k] = state.meta[k];
      }
    });
    return Object.keys(out).length ? out : null;
  }

  function hasNewerOutboxOp(entity, id, seq) {
    const floor = typeof seq === 'number' ? seq : 0;
    return (state.outbox || []).some((o) => o.entity === entity && o.id === id && o.seq > floor);
  }

  // 失败快照可能落后于本地最新编辑：upsert 用当前本地实体重建；已删/被更新 op 取代的旧 upsert 直接丢弃
  function reviveFailed(entry) {
    if (!entry || !entry.opId) return null;
    if (entry.entity === 'meta' && entry.op === 'upsert') {
      const payload = rebuildMetaPayload(entry.payload);
      if (!payload) return null;
      const floor = typeof entry.seq === 'number' ? entry.seq : 0;
      const covered = (state.outbox || []).some(
        (o) =>
          o &&
          o.entity === 'meta' &&
          o.id === entry.id &&
          o.op === 'upsert' &&
          o.seq > floor &&
          o.payload &&
          typeof o.payload === 'object' &&
          Object.keys(payload).every((k) => Object.prototype.hasOwnProperty.call(o.payload, k))
      );
      return covered ? null : toOutboxOp(entry, payload);
    }
    if (entry.op === 'delete') {
      if (hasNewerOutboxOp(entry.entity, entry.id, entry.seq)) return null;
      if (LOCAL_ENTITIES.indexOf(entry.entity) >= 0) {
        const local = findLocalEntity(entry.entity, entry.id, entry.payload);
        if (local && !local.isDeleted) return null;
      }
      return toOutboxOp(entry);
    }
    if (entry.op !== 'upsert') return toOutboxOp(entry);
    if (hasNewerOutboxOp(entry.entity, entry.id, entry.seq)) return null;
    if (LOCAL_ENTITIES.indexOf(entry.entity) >= 0) {
      const local = findLocalEntity(entry.entity, entry.id, entry.payload);
      if (!local || local.isDeleted) return null;
      return toOutboxOp(entry, local);
    }
    return toOutboxOp(entry);
  }

  return {
    takeOutbox(limit) {
      return state.outbox.slice(0, limit || 100);
    },

    ackOutbox(opIds) {
      const set = new Set(opIds || []);
      state.outbox = state.outbox.filter((o) => !set.has(o.opId));
      persist(['outbox']);
      notify();
    },

    failOutbox(entries) {
      const list = (entries || []).filter((e) => e && e.opId);
      if (!list.length) return 0;
      const set = new Set(list.map((e) => e.opId));
      state.outbox = state.outbox.filter((o) => !set.has(o.opId));
      const keep = (state.failed || []).filter((f) => !set.has(f.opId));
      state.failed = keep.concat(list.map(toFailedEntry));
      persist(['outbox', 'failed']);
      notify();
      return list.length;
    },

    failedOutbox() {
      return (state.failed || []).slice();
    },

    retryFailed(opIds) {
      const failed = state.failed || [];
      if (!failed.length) return 0;
      const set = Array.isArray(opIds) ? new Set(opIds) : null;
      const moved = [];
      const keep = [];
      let matched = 0;
      failed.forEach((f) => {
        if (set && !set.has(f.opId)) {
          keep.push(f);
          return;
        }
        matched += 1;
        const op = reviveFailed(f);
        if (op) moved.push(op);
      });
      if (!matched) return 0;
      state.failed = keep;
      if (moved.length) {
        state.outbox = state.outbox.concat(moved).sort((a, b) => a.seq - b.seq);
      }
      persist(['outbox', 'failed']);
      notify();
      return moved.length;
    },

    discardFailed(opIds) {
      const failed = state.failed || [];
      if (!failed.length) return 0;
      const set = Array.isArray(opIds) ? new Set(opIds) : null;
      const keep = set ? failed.filter((f) => !set.has(f.opId)) : [];
      const removed = failed.length - keep.length;
      if (!removed) return 0;
      state.failed = keep;
      persist(['failed']);
      notify();
      return removed;
    },

    setCursor(seq) {
      state.cursor = seq;
      persist(['cursor']);
    },
  };
}

module.exports = { createOutbox };
