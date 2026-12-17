const test = require('node:test');
const assert = require('node:assert');
const { draftPatch } = require('../utils/book-draft.js');

test('draftPatch maps only provided text fields and keeps empty strings', () => {
  const spread = { id: 'p1', caption: '旧标题', note: '旧正文', place: '旧地点' };
  const { next, changed } = draftPatch(spread, { caption: '新标题', note: '', place: undefined });
  assert.deepStrictEqual(changed, { caption: '新标题', note: '' });
  assert.deepStrictEqual(next, { caption: '新标题', note: '' });
  assert.strictEqual(spread.caption, '旧标题', 'must not mutate the spread');
});

test('draftPatch adds displayed date fields when takenAt changes', () => {
  const spread = { id: 'p1', takenAt: 1, dateText: '1970.01.01', dateValue: '1970-01-01' };
  const { next, changed } = draftPatch(spread, { takenAt: new Date(2026, 4, 2, 10, 20).getTime() });
  assert.strictEqual(changed.takenAt, new Date(2026, 4, 2, 10, 20).getTime());
  assert.strictEqual(changed.dateText, '2026.05.02');
  assert.strictEqual(changed.dateValue, '2026-05-02');
  assert.deepStrictEqual(next, changed);
});

test('draftPatch ignores unknown keys and missing spread', () => {
  assert.deepStrictEqual(draftPatch(null, { note: 'x' }), { next: {}, changed: {} });
  assert.deepStrictEqual(draftPatch({ id: 'p1' }, null), { next: {}, changed: {} });
  const { next, changed } = draftPatch({ id: 'p1' }, { albumId: 'other', note: 'x' });
  assert.deepStrictEqual(changed, { note: 'x' });
  assert.deepStrictEqual(next, { note: 'x' });
});
