const test = require('node:test');
const assert = require('node:assert');
const { DEPTH, stackWindow, stackReveal } = require('../utils/book-stack.js');

function page(id, extra) {
  return Object.assign(
    {
      type: 'page',
      id: id,
      media: 'image',
      thumb: '/t-' + id + '.jpg',
      dateText: '2026.05.0' + id,
      place: '',
      caption: ''
    },
    extra || {}
  );
}

const spreads = [{ type: 'cover' }, page('1'), page('2'), page('3'), page('4')];

test('stackWindow returns the next cards with depth and never mutates the source', () => {
  const before = JSON.stringify(spreads);
  const cards = stackWindow(spreads, 0, DEPTH);
  assert.strictEqual(JSON.stringify(spreads), before, 'must not mutate spreads');
  assert.strictEqual(cards.length, 2);
  assert.deepStrictEqual(cards[0], {
    id: '1',
    media: 'image',
    thumb: '/t-1.jpg',
    dateText: '2026.05.01',
    place: '',
    caption: '',
    note: '',
    liked: false,
    likeCount: 0,
    isCover: false,
    depth: 1
  });
  assert.deepStrictEqual(cards[1].id, '2');
  assert.strictEqual(cards[1].depth, 2);
});

test('stackWindow keeps the cover out of the under layer', () => {
  const list = [page('1'), { type: 'cover' }, page('2')];
  assert.deepStrictEqual(stackWindow(list, 0, 2).map((c) => c.id), ['2']);
});

test('stackWindow clamps at the edges instead of inventing cards', () => {
  assert.deepStrictEqual(stackWindow(spreads, spreads.length - 1, DEPTH), [], 'last page has nothing under it');
  assert.deepStrictEqual(stackWindow(spreads, 3, DEPTH).map((c) => c.id), ['4'], 'only one card left');
  assert.deepStrictEqual(stackWindow(spreads, 0, 0), [], 'size 0 yields no cards');
  assert.deepStrictEqual(stackWindow([], 0, DEPTH), []);
  assert.deepStrictEqual(stackWindow(null, 0, DEPTH), []);
  assert.deepStrictEqual(stackWindow(spreads, -1, DEPTH).map((c) => c.id), ['1'], 'negative index still walks forward');
  assert.deepStrictEqual(stackWindow(spreads, 99, DEPTH), [], 'index past the end yields nothing');
});

test('stackWindow carries media so the under card can show a video badge', () => {
  const list = [{ type: 'cover' }, page('1', { media: 'video', caption: '海边', place: '示例市' })];
  const cards = stackWindow(list, 0, 1);
  assert.strictEqual(cards[0].media, 'video');
  assert.strictEqual(cards[0].caption, '海边');
  assert.strictEqual(cards[0].place, '示例市');
});

test('under cards carry note and like state so the reveal matches the top card face', () => {
  const list = [{ type: 'cover' }, page('1', { note: '那天风很大', liked: true, likeCount: 2 })];
  const card = stackWindow(list, 0, 1)[0];
  assert.strictEqual(card.note, '那天风很大');
  assert.strictEqual(card.liked, true);
  assert.strictEqual(card.likeCount, 2);
  assert.strictEqual(card.isCover, false);
});

test('stackReveal forward matches the idle window', () => {
  assert.deepStrictEqual(stackReveal(spreads, 1, 'next', DEPTH), stackWindow(spreads, 1, DEPTH));
});

test('stackReveal backward exposes only the card being revealed', () => {
  const cards = stackReveal(spreads, 2, 'prev', DEPTH);
  assert.strictEqual(cards.length, 1);
  assert.strictEqual(cards[0].id, '1');
  assert.strictEqual(cards[0].depth, 1);
});

test('stackReveal backward from the first card reveals nothing', () => {
  assert.deepStrictEqual(stackReveal(spreads, 0, 'prev', DEPTH), []);
});

test('stackReveal never reveals a cover as an under card without a descriptor', () => {
  assert.deepStrictEqual(stackReveal(spreads, 1, 'prev', DEPTH), []);
});

test('stackReveal synthesises a cover card when flipping back onto the cover', () => {
  const cover = { id: 'c1', media: 'video', thumb: '/cover.jpg', dateText: '2026.01.01 — 2026.05.04', caption: '我们的相册' };
  const cards = stackReveal(spreads, 1, 'prev', DEPTH, cover);
  assert.strictEqual(cards.length, 1);
  assert.deepStrictEqual(cards[0], {
    id: 'c1',
    media: 'video',
    thumb: '/cover.jpg',
    dateText: '2026.01.01 — 2026.05.04',
    place: '',
    caption: '我们的相册',
    note: '',
    liked: false,
    likeCount: 0,
    isCover: true,
    depth: 1
  });
});

test('stackReveal keeps a missing cover descriptor empty instead of inventing a card', () => {
  assert.deepStrictEqual(stackReveal(spreads, 1, 'prev', DEPTH, null), []);
  assert.deepStrictEqual(stackReveal(spreads, 1, 'prev', DEPTH, {}), [{
    id: null,
    media: 'image',
    thumb: '',
    dateText: '',
    place: '',
    caption: '',
    note: '',
    liked: false,
    likeCount: 0,
    isCover: true,
    depth: 1
  }]);
});

test('stackReveal ignores the cover descriptor when flipping forward', () => {
  const cover = { id: 'c1', thumb: '/cover.jpg', caption: '我们的相册' };
  assert.deepStrictEqual(stackReveal(spreads, 1, 'next', DEPTH, cover), stackWindow(spreads, 1, DEPTH));
});

test('DEPTH is the documented window size', () => {
  assert.strictEqual(DEPTH, 2);
});
