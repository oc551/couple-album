const test = require('node:test');
const assert = require('node:assert/strict');
const { lastYearToday } = require('../utils/format.js');

const now = new Date(2026, 11, 11, 20, 0, 0);

test('lastYearToday only matches the same month/day one year back', () => {
  const photos = [
    { id: 'hit-a', takenAt: new Date(2025, 11, 11, 9, 0).getTime() },
    { id: 'hit-b', takenAt: new Date(2025, 11, 11, 18, 0).getTime() },
    { id: 'this-year', takenAt: new Date(2026, 11, 11, 9, 0).getTime() },
    { id: 'other-day', takenAt: new Date(2025, 11, 12, 9, 0).getTime() },
    { id: 'older', takenAt: new Date(2024, 11, 11, 9, 0).getTime() }
  ];
  const hits = lastYearToday(photos, now);
  assert.deepEqual(hits.map((p) => p.id), ['hit-b', 'hit-a'], 'newest first, only last year today');
});

test('lastYearToday falls back to createdAt and tolerates empty input', () => {
  const photos = [{ id: 'c', createdAt: new Date(2025, 11, 11, 7, 0).getTime() }];
  assert.deepEqual(lastYearToday(photos, now).map((p) => p.id), ['c']);
  assert.deepEqual(lastYearToday([], now), []);
  assert.deepEqual(lastYearToday(undefined, now), []);
});
