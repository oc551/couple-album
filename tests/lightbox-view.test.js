const test = require('node:test');
const assert = require('node:assert');
const { decoratePhoto, displayPath } = require('../utils/lightbox-view.js');

test('displayPath prefers the persisted comp and falls back to the poster while lazy comp loads', () => {
  assert.strictEqual(displayPath({ media: 'image', path: '/orig/a.jpg', compPath: '/comp/a.jpg' }), '/comp/a.jpg');
  assert.strictEqual(displayPath({ media: 'image', path: '/orig/a.jpg' }), '/orig/a.jpg');
  assert.strictEqual(displayPath({ media: 'image', path: '', thumb: '/thumb/a.jpg' }), '/thumb/a.jpg');
  assert.strictEqual(displayPath({ media: 'gif', path: '/orig/a.gif', compPath: '/unused.gif' }), '/orig/a.gif');
  assert.strictEqual(displayPath({ media: 'video', path: '/orig/a.mp4', compPath: '/unused.mp4' }), '/orig/a.mp4');
  assert.strictEqual(displayPath({ media: 'video', path: '', thumb: '/thumb/a.jpg' }), '/thumb/a.jpg');
});

test('decoratePhoto keeps source fields and adds date/time/displayPath', () => {
  const source = {
    id: 'p1',
    media: 'image',
    path: '/orig/a.jpg',
    compPath: '/comp/a.jpg',
    takenAt: new Date(2026, 4, 2, 10, 20).getTime(),
    caption: '标题'
  };
  const before = JSON.stringify(source);
  const view = decoratePhoto(source);
  assert.strictEqual(JSON.stringify(source), before, 'must not mutate the store photo');
  assert.strictEqual(view.displayPath, '/comp/a.jpg');
  assert.strictEqual(view.dateText, '2026.05.02');
  assert.strictEqual(view.timeText, '10:20');
  assert.strictEqual(view.caption, '标题');
  assert.strictEqual(view.id, 'p1');
});
