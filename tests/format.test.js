const test = require('node:test');
const assert = require('node:assert');
const f = require('../utils/format.js');

test('daysBetween ignores time of day', () => {
  assert.strictEqual(f.daysBetween('2026-01-01T23:00:00', '2026-01-02T01:00:00'), 1);
  assert.strictEqual(f.daysBetween('2026-01-01', '2026-01-01'), 0);
});

test('togetherDays counts inclusive', () => {
  const meta = { togetherSince: '2026-01-01' };
  assert.strictEqual(f.togetherDays(meta, '2026-01-01'), 1);
  assert.strictEqual(f.togetherDays(meta, '2026-01-31'), 31);
  assert.strictEqual(f.togetherDays({}, '2026-01-01'), 0);
});

test('nextAnniversary rolls to next year', () => {
  const meta = { togetherSince: '2022-02-22' };
  const before = f.nextAnniversary(meta, '2026-02-21');
  assert.strictEqual(before.days, 1);
  assert.strictEqual(before.years, 4);
  const on = f.nextAnniversary(meta, '2026-02-22');
  assert.strictEqual(on.days, 0);
  const after = f.nextAnniversary(meta, '2026-02-23');
  assert.strictEqual(after.date, '2027-02-22');
});

test('monthKey and label', () => {
  assert.strictEqual(f.monthKey('2026-11-14T08:00:00'), '2026-11');
  assert.strictEqual(f.monthLabel('2026-11'), '2026 年 11 月');
});

test('monthGroups orders newest first', () => {
  const groups = f.monthGroups([
    { takenAt: '2026-01-01' },
    { takenAt: '2026-11-02' },
    { takenAt: '2026-11-01' }
  ]);
  assert.strictEqual(groups[0].key, '2026-11');
  assert.strictEqual(groups[0].items[0].takenAt, '2026-11-02');
});

test('dateLabel pads', () => {
  assert.strictEqual(f.dateLabel('2026-01-02T03:04:00'), '2026.01.02');
  assert.strictEqual(f.timeLabel('2026-01-02T03:04:00'), '03:04');
});