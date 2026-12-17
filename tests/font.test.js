const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT_FAMILY, DEFAULT_PATH, fontUrl, loadDisplayFont } = require('../utils/font.js');

test('fontUrl joins the server origin without doubling slashes', () => {
  assert.equal(fontUrl('https://pc.example.com', '/fonts/a.woff2'), 'https://pc.example.com/fonts/a.woff2');
  assert.equal(fontUrl('https://pc.example.com/', '/fonts/a.woff2'), 'https://pc.example.com/fonts/a.woff2');
  assert.equal(fontUrl('', DEFAULT_PATH), DEFAULT_PATH);
  assert.equal(fontUrl('https://pc.example.com', 'https://cdn.example.com/x.woff2'), 'https://cdn.example.com/x.woff2', 'absolute urls win');
});

test('loadDisplayFont passes global/family/url source and resolves on success', async () => {
  const calls = [];
  const res = await loadDisplayFont({
    serverUrl: 'https://pc.example.com',
    loadFontFace: (o) => {
      calls.push(o);
      o.success();
    }
  });
  assert.equal(res.loaded, true);
  assert.equal(res.family, DEFAULT_FAMILY);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].global, true);
  assert.equal(calls[0].source, 'url("https://pc.example.com' + DEFAULT_PATH + '")');
});

test('loadDisplayFont degrades to system fonts without throwing', async () => {
  const unsupported = await loadDisplayFont({});
  assert.deepEqual(unsupported, { loaded: false, reason: 'unsupported' });

  const failed = await loadDisplayFont({
    serverUrl: 'https://pc.example.com',
    loadFontFace: (o) => o.fail({ errMsg: 'downloadFontFace:fail' })
  });
  assert.equal(failed.loaded, false);
  assert.equal(failed.reason, 'downloadFontFace:fail');

  const thrown = await loadDisplayFont({
    loadFontFace: () => { throw new Error('boom'); }
  });
  assert.equal(thrown.loaded, false);
  assert.equal(thrown.reason, 'boom');
});
