function registerAggregateRoutes(app, { pool }) {
  const { nextUpcomingAnniversary } = require('../../../utils/format.js');
  const { toClientPhoto, remoteUrlsFor } = require('./photos.js');
  const config = app.config || {};
  app.get('/api/v1/map/footprint', { preHandler: app.authenticate }, async (req) => {
    if (!req.couple) return { cities: [] };
    const [rows] = await pool.query(
      "SELECT p.city, COUNT(*) AS count, MIN(p.taken_at) AS firstAt, MAX(p.taken_at) AS lastAt, (SELECT p2.id FROM photos p2 WHERE p2.couple_id=? AND p2.city=p.city AND p2.is_deleted=0 AND p2.thumb_path<>'' ORDER BY p2.taken_at DESC, p2.id DESC LIMIT 1) AS coverId FROM photos p WHERE p.couple_id=? AND p.is_deleted=0 AND p.city<>'' GROUP BY p.city ORDER BY count DESC, p.city ASC",
      [req.couple.id, req.couple.id]
    );
    return {
      cities: rows.map((r) => ({
        city: r.city,
        count: Number(r.count),
        firstAt: r.firstAt === null || r.firstAt === undefined ? null : Number(r.firstAt),
        lastAt: r.lastAt === null || r.lastAt === undefined ? null : Number(r.lastAt),
        cover: r.coverId ? remoteUrlsFor({ id: r.coverId, hasComp: false, hasThumb: true, origStatus: 'done' }, config).thumb : null
      }))
    };
  });

  app.get('/api/v1/stats/home', { preHandler: app.authenticate }, async (req) => {
    if (!req.couple) return { days: 0, anniversary: null, recent: [] };
    const [cps] = await pool.query('SELECT together_since FROM couples WHERE id=?', [req.couple.id]);
    const since = cps[0] && cps[0].together_since ? new Date(cps[0].together_since).getTime() : null;
    const days = since ? Math.floor((Date.now() - since) / 86400000) : 0;
    const [annis] = await pool.query("SELECT id, title, DATE_FORMAT(date,'%Y-%m-%d') AS date, repeat_yearly FROM anniversaries WHERE couple_id=?", [req.couple.id]);
    const next = nextUpcomingAnniversary(
      annis.map((a) => ({ id: a.id, title: a.title, date: a.date, repeatYearly: !!Number(a.repeat_yearly) })),
      new Date()
    );
    const [recent] = await pool.query('SELECT * FROM photos WHERE couple_id=? AND is_deleted=0 ORDER BY taken_at DESC, id DESC LIMIT 6', [req.couple.id]);
    return {
      days: days,
      anniversary: next,
      recent: recent.map((row) => {
        const photo = toClientPhoto(row);
        photo.remoteUrls = remoteUrlsFor(photo, config);
        return photo;
      })
    };
  });
}

module.exports = { registerAggregateRoutes };
