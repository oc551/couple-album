function photoWindow(list, visibleCount) {
  const all = Array.isArray(list) ? list : [];
  const total = all.length;
  const raw = Number(visibleCount);
  const requested = Number.isNaN(raw) ? 0 : Math.floor(raw);
  const count = Math.max(0, Math.min(total, requested));
  return {
    items: all.slice(0, count),
    total: total,
    visibleCount: count,
    hasMore: count < total
  };
}

module.exports = { photoWindow };
