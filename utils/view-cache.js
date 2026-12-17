function createViewCache(build) {
  const cache = new Map();
  return {
    get(source, revision) {
      const hit = cache.get(source.id);
      if (hit && hit.revision === revision && hit.updatedAt === source.updatedAt) return hit.view;
      const view = build(source);
      cache.set(source.id, { revision: revision, updatedAt: source.updatedAt, view: view });
      return view;
    },
    clear() {
      cache.clear();
    }
  };
}

module.exports = { createViewCache };
