function pad(n) {
  return String(n).padStart(2, '0');
}

function toDate(value) {
  if (value instanceof Date) return value;
  if (typeof value === 'number') return new Date(value);
  const str = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return new Date(str.replace(/-/g, '/'));
  const direct = new Date(str);
  if (!isNaN(direct.getTime())) return direct;
  const slashed = new Date(str.replace(/-/g, '/'));
  return isNaN(slashed.getTime()) ? new Date() : slashed;
}

function dateKey(value) {
  const d = toDate(value);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

function monthKey(value) {
  const d = toDate(value);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1);
}

function monthLabel(key) {
  const parts = String(key).split('-');
  return parts[0] + ' 年 ' + Number(parts[1]) + ' 月';
}

function dateLabel(value) {
  const d = toDate(value);
  return d.getFullYear() + '.' + pad(d.getMonth() + 1) + '.' + pad(d.getDate());
}

function timeLabel(value) {
  const d = toDate(value);
  return pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function isValidDateStr(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parts = value.split('-');
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  if (y < 1000 || y > 9999 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function daysBetween(from, to) {
  const a = toDate(from);
  const b = toDate(to);
  const ua = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const ub = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((ub - ua) / 86400000);
}

function togetherDays(meta, now) {
  if (!meta || !meta.togetherSince) return 0;
  return Math.max(0, daysBetween(meta.togetherSince, now || new Date()) + 1);
}

function nextAnniversary(meta, now) {
  if (!meta || !meta.togetherSince) return null;
  const base = toDate(meta.togetherSince);
  const today = toDate(now || new Date());
  let year = today.getFullYear();
  let target = new Date(year, base.getMonth(), base.getDate());
  const todayUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  if (Date.UTC(year, target.getMonth(), target.getDate()) < todayUtc) {
    year += 1;
    target = new Date(year, base.getMonth(), base.getDate());
  }
  const days = Math.round(
    (Date.UTC(target.getFullYear(), target.getMonth(), target.getDate()) - todayUtc) / 86400000
  );
  return { date: dateKey(target), days: days, years: year - base.getFullYear() };
}

function monthGroups(photos) {
  const map = new Map();
  photos.forEach((p) => {
    const key = monthKey(p.takenAt || p.createdAt);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(p);
  });
  return Array.from(map.entries())
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([key, items]) => ({
      key: key,
      label: monthLabel(key),
      items: items.sort((a, b) => toDate(b.takenAt || b.createdAt) - toDate(a.takenAt || a.createdAt))
    }));
}

// 「去年的今天」：同月同日、年份为上一年；按拍摄时间倒序返回
function lastYearToday(photos, now) {
  const today = toDate(now || new Date());
  const year = today.getFullYear() - 1;
  const month = today.getMonth();
  const date = today.getDate();
  return (photos || [])
    .filter((p) => {
      const d = toDate(p.takenAt || p.createdAt);
      return d.getFullYear() === year && d.getMonth() === month && d.getDate() === date;
    })
    .sort((a, b) => toDate(b.takenAt || b.createdAt) - toDate(a.takenAt || a.createdAt));
}

// 单条纪念日倒计时：repeatYearly=false 时如实返回过去天数（可为负），不再“年年循环”
function daysUntilDate(dateStr, repeatYearly, now) {
  const raw = String(dateStr || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const today = toDate(now || new Date());
  const mid = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const d = new Date(raw.replace(/-/g, '/'));
  if (isNaN(d.getTime())) return null;
  if (repeatYearly === false) {
    const target = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
    return Math.round((target - mid) / 86400000);
  }
  let target = Date.UTC(today.getFullYear(), d.getMonth(), d.getDate());
  if (target < mid) target = Date.UTC(today.getFullYear() + 1, d.getMonth(), d.getDate());
  return Math.round((target - mid) / 86400000);
}

// 即将到来的纪念日（只看 days>=0），重复年度与一次性共用同一口径
function nextUpcomingAnniversary(list, now) {
  let next = null;
  (list || []).forEach((a) => {
    const days = daysUntilDate(a && a.date, a && a.repeatYearly, now);
    if (days === null || days < 0) return;
    if (!next || days < next.days) next = { id: a.id, title: a.title, date: a.date, days: days };
  });
  return next;
}

module.exports = {
  pad: pad,
  toDate: toDate,
  lastYearToday: lastYearToday,
  daysUntilDate: daysUntilDate,
  nextUpcomingAnniversary: nextUpcomingAnniversary,
  dateKey: dateKey,
  monthKey: monthKey,
  monthLabel: monthLabel,
  dateLabel: dateLabel,
  timeLabel: timeLabel,
  isValidDateStr: isValidDateStr,
  daysBetween: daysBetween,
  togetherDays: togetherDays,
  nextAnniversary: nextAnniversary,
  monthGroups: monthGroups
};