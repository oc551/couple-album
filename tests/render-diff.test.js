const test = require('node:test');
const assert = require('node:assert/strict');
const { diffPatch, reuseJson, reuseKey } = require('../utils/render-diff.js');

test('diffPatch emits only changed fields', () => {
  const current = { a: 1, b: 'x', c: { deep: true } };
  const sameRef = current.c;
  const next = { a: 1, b: 'y', c: sameRef, d: 0 };
  assert.deepStrictEqual(diffPatch(current, next), { b: 'y', d: 0 });
});

test('diffPatch treats a fresh but equal-looking object as changed', () => {
  const current = { c: { deep: true } };
  const patch = diffPatch(current, { c: { deep: true } });
  assert.deepStrictEqual(Object.keys(patch), ['c'], 'reference equality is the contract; callers must reuse identical refs');
});

test('diffPatch on identical data returns an empty patch', () => {
  const current = { a: 1, b: [1, 2], c: 'z' };
  const next = { a: 1, b: current.b, c: 'z' };
  assert.deepStrictEqual(diffPatch(current, next), {});
});

test('reuseJson keeps the previous reference while content is unchanged', () => {
  const memo = {};
  const first = [{ id: 'a', n: 1 }];
  assert.equal(reuseJson(memo, first), first);
  const equalCopy = [{ id: 'a', n: 1 }];
  assert.equal(reuseJson(memo, equalCopy), first, 'equal content must yield the cached reference');
  const changed = [{ id: 'a', n: 2 }];
  assert.equal(reuseJson(memo, changed), changed);
});

test('reuseJson does not confuse key orderings that serialize differently', () => {
  const memo = {};
  const a = reuseJson(memo, { x: 1, y: 2 });
  const b = reuseJson(memo, { y: 2, x: 1 });
  assert.notEqual(a, b, 'different key order serializes differently and must not be treated as identical silently');
  assert.deepStrictEqual(a, b);
});

test('reuseJson rejects a cached value that the page mutated in place', () => {
  const memo = {};
  const original = [{ id: 'a', selected: false }];
  assert.equal(reuseJson(memo, original), original);
  // 页面用路径 setData（groups[0].items[0].selected）原地改同一份引用
  original[0].selected = true;
  const fresh = [{ id: 'a', selected: false }];
  assert.notEqual(reuseJson(memo, fresh), original, 'a mutated cached value must not be reused, or the stale selection frame survives');
  assert.deepStrictEqual(reuseJson(memo, fresh), fresh);
});

test('reuseKey rebuilds only when the key changes', () => {
  const memo = {};
  let built = 0;
  const make = () => (built += 1, { v: built });
  const one = reuseKey(memo, 'a', make);
  assert.equal(reuseKey(memo, 'a', make), one);
  assert.equal(built, 1, 'same key must not rebuild');
  const two = reuseKey(memo, 'b', make);
  assert.notEqual(two, one);
  assert.equal(built, 2);
});
