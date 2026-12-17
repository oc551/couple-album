const test = require('node:test');
const assert = require('node:assert');
const { bookSpreads } = require('../utils/book-view.js');

test('bookSpreads builds cover plus page view models without mutating photos', () => {
  const photos = [
    {
      id: 'p1',
      path: '/a.jpg',
      thumb: '/a-thumb.jpg',
      media: 'video',
      duration: 3.5,
      caption: '标题',
      note: '正文',
      tags: ['海边'],
      place: '示例市',
      takenAt: new Date(2026, 4, 2, 10, 20).getTime(),
      favorite: true
    },
    { id: 'p2', path: '/b.jpg', takenAt: new Date(2026, 5, 3, 8, 0).getTime() }
  ];
  const before = JSON.stringify(photos);
  const spreads = bookSpreads(photos);
  assert.strictEqual(JSON.stringify(photos), before, 'must not mutate store photos');
  assert.deepStrictEqual(spreads[0], { type: 'cover' });
  assert.deepStrictEqual(spreads[1], {
    type: 'page',
    id: 'p1',
    path: '/a.jpg',
    media: 'video',
    thumb: '/a-thumb.jpg',
    duration: 3.5,
    caption: '标题',
    note: '正文',
    tags: ['海边'],
    place: '示例市',
    dateText: '2026.05.02',
    dateValue: '2026-05-02',
    favorite: true
  });
  assert.strictEqual(spreads[2].media, 'image');
  assert.strictEqual(spreads[2].thumb, undefined);
  assert.strictEqual(spreads[2].caption, '');
  assert.strictEqual(spreads[2].favorite, false);
  assert.strictEqual(spreads.length, 3);
});

test('bookSpreads handles empty and missing photo lists', () => {
  assert.deepStrictEqual(bookSpreads([]), [{ type: 'cover' }]);
  assert.deepStrictEqual(bookSpreads(null), [{ type: 'cover' }]);
});
