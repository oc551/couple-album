const test = require('node:test');
const assert = require('node:assert/strict');
const { daysUntilDate, nextUpcomingAnniversary } = require('../utils/format.js');

const now = new Date(2026, 11, 11, 10, 0, 0);

test('repeatYearly anniversaries count down to the next occurrence', () => {
  assert.equal(daysUntilDate('2020-12-11', true, now), 0, 'today counts as day 0');
  assert.equal(daysUntilDate('2020-12-12', true, now), 1);
  assert.equal(daysUntilDate('2020-01-01', true, now), 21, 'rolls into next year');
});

test('one-off anniversaries report real past/future days instead of looping forever', () => {
  assert.equal(daysUntilDate('2020-12-11', false, now), -2191, 'a past one-off stays in the past');
  assert.ok(daysUntilDate('2027-01-01', false, now) > 0);
  assert.equal(daysUntilDate('not-a-date', false, now), null);
  assert.equal(daysUntilDate('', true, now), null);
});

test('nextUpcomingAnniversary skips past one-offs and picks the nearest upcoming', () => {
  const list = [
    { id: 'a', title: '领证', date: '2020-05-20', repeatYearly: false },
    { id: 'b', title: '周年', date: '2024-12-20', repeatYearly: true },
    { id: 'c', title: '生日', date: '2024-12-12', repeatYearly: true }
  ];
  const next = nextUpcomingAnniversary(list, now);
  assert.equal(next.id, 'c');
  assert.equal(next.days, 1);
  assert.equal(nextUpcomingAnniversary([], now), null);
  assert.equal(nextUpcomingAnniversary([{ id: 'x', date: '2020-01-01', repeatYearly: false }], now), null, 'all-past list has no next');
});
