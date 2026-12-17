const test = require('node:test');
const assert = require('node:assert/strict');
const { mediaWindow } = require('../utils/media-window.js');
const {
  EDGE_PREFIX,
  edgeId,
  isEdgeId,
  buildSlots,
  centerPosition,
  slotsSignature
} = require('../components/lightbox/lightbox-slots.js');

function makeDecorate() {
  return (id) => id && ({
    id: id,
    media: 'image',
    path: '/p/' + id + '.jpg',
    thumb: '/t/' + id + '.jpg',
    displayPath: '/p/' + id + '.jpg',
    caption: 'cap-' + id
  });
}

const LIST = ['a', 'b', 'c', 'd'];

test('ring layout for total>=3 puts current/next/prev at p, p+1 and p+2 for every position', () => {
  for (const g of [1, 2]) {
    for (const p of [0, 1, 2]) {
      const win = mediaWindow(LIST, g);
      const slots = buildSlots(win, p, makeDecorate());
      assert.strictEqual(slots.length, 3);
      const cur = LIST[g];
      const next = LIST[g + 1];
      const prev = LIST[g - 1];
      assert.strictEqual(slots[p].id, cur, 'current must sit at the requested physical position');
      assert.strictEqual(slots[p].slot, 0);
      assert.strictEqual(slots[p].globalIndex, g);
      assert.strictEqual(slots[(p + 1) % 3].id, next);
      assert.strictEqual(slots[(p + 1) % 3].slot, 1);
      assert.strictEqual(slots[(p + 2) % 3].id, prev);
      assert.strictEqual(slots[(p + 2) % 3].slot, -1);
      assert.strictEqual(slots.filter((s) => s.slot === 0).length, 1);
    }
  }
});

test('boundaries fill the missing neighbour with a bounce clone of the current photo', () => {
  const decorate = makeDecorate();
  const head = buildSlots(mediaWindow(LIST, 0), 1, decorate);
  assert.strictEqual(head.length, 3);
  assert.strictEqual(head[1].id, 'a');
  assert.strictEqual(head[2].id, 'b');
  assert.strictEqual(head[0].edge, true);
  assert.strictEqual(head[0].id, EDGE_PREFIX + 'a');
  assert.strictEqual(head[0].photoId, 'a');
  assert.strictEqual(head[0].slot, -1);
  assert.strictEqual(new Set(head.map((s) => s.id)).size, 3, 'edge key must stay unique in the wx:key list');

  const tail = buildSlots(mediaWindow(LIST, 3), 2, decorate);
  assert.strictEqual(tail[2].id, 'd');
  assert.strictEqual(tail[1].id, 'c');
  assert.strictEqual(tail[0].edge, true);
  assert.strictEqual(tail[0].id, edgeId('d'));
  assert.strictEqual(tail[0].photoId, 'd');
  assert.strictEqual(tail[0].slot, 1);
  assert.strictEqual(new Set(tail.map((s) => s.id)).size, 3);
});

test('total===2 keeps a sorted two-item list with stable photo ids and relative slots', () => {
  const decorate = makeDecorate();
  const win0 = mediaWindow(['a', 'b'], 0);
  const first = buildSlots(win0, 0, decorate);
  assert.deepStrictEqual(first.map((s) => [s.id, s.slot, s.globalIndex]), [['a', 0, 0], ['b', 1, 1]]);
  const win1 = mediaWindow(['a', 'b'], 1);
  const second = buildSlots(win1, 1, decorate);
  assert.deepStrictEqual(second.map((s) => [s.id, s.slot, s.globalIndex]), [['a', -1, 0], ['b', 0, 1]]);
  const only = buildSlots(mediaWindow(['a'], 0), 0, decorate);
  assert.deepStrictEqual(only.map((s) => [s.id, s.slot]), [['a', 0]]);
});

test('centerPosition finds the real current slot, never an edge clone', () => {
  const slots = buildSlots(mediaWindow(LIST, 0), 2, makeDecorate());
  assert.strictEqual(centerPosition(slots), 2);
  assert.strictEqual(centerPosition([]), -1);
  assert.strictEqual(centerPosition([{ id: edgeId('a'), slot: 0, edge: true }]), -1);
  assert.strictEqual(isEdgeId(edgeId('x')), true);
  assert.strictEqual(isEdgeId('x'), false);
});

test('slotsSignature changes when any rendered slot field or ordering changes', () => {
  const decorate = makeDecorate();
  const base = buildSlots(mediaWindow(LIST, 1), 1, decorate);
  const same = buildSlots(mediaWindow(LIST, 1), 1, decorate);
  assert.strictEqual(slotsSignature(base), slotsSignature(same));
  const moved = buildSlots(mediaWindow(LIST, 1), 2, decorate);
  assert.notStrictEqual(slotsSignature(base), slotsSignature(moved), 'physical position change must be detected');
  const comp = buildSlots(mediaWindow(LIST, 1), 1, (id) => {
    const view = decorate(id);
    if (id === 'b') view.displayPath = '/comp/b.jpg';
    return view;
  });
  assert.notStrictEqual(slotsSignature(base), slotsSignature(comp), 'comp arrival must update slots');
  const edge = buildSlots(mediaWindow(LIST, 0), 1, decorate);
  assert.notStrictEqual(slotsSignature(edge), slotsSignature(base), 'edge clone is part of the signature');
});
