const test = require('node:test');
const assert = require('node:assert/strict');
const config = require('../utils/config.js');
const { createApi } = require('../utils/api.js');

function captured() {
  const calls = [];
  const api = createApi({
    baseUrl: 'https://pc.example.com',
    request: (o) => {
      calls.push({ kind: 'request', url: o.url, timeout: o.timeout });
      o.success({ statusCode: 200, data: {} });
    },
    uploadFile: (o) => {
      calls.push({ kind: 'upload', url: o.url, timeout: o.timeout });
      o.success({ statusCode: 200, data: '{}' });
    },
    downloadFile: (o) => {
      calls.push({ kind: 'download', url: o.url, timeout: o.timeout });
      o.success({ statusCode: 200, tempFilePath: '/tmp/x' });
    }
  });
  return { api, calls };
}

test('json calls keep the short health timeout, uploads get the long one', async () => {
  const { api, calls } = captured();
  await api.health();
  await api.push([], 'tk');
  await api.uploadPhoto({ id: 'p1', compPath: '/tmp/c.jpg', token: 'tk', meta: { id: 'p1' } });
  await api.uploadThumb('p1', '/tmp/t.jpg', 'tk');
  await api.uploadOrig('p1', 0, new ArrayBuffer(4), 4, 'tk');

  const byUrl = (frag) => calls.find((c) => c.url.indexOf(frag) >= 0);
  assert.equal(byUrl('/health').timeout, config.requestTimeout);
  assert.equal(byUrl('/sync/push').timeout, config.requestTimeout);
  assert.equal(byUrl('/api/v1/photos').timeout, config.uploadTimeout, '3MB comp cannot finish in 4s');
  assert.equal(byUrl('/thumb').timeout, config.uploadTimeout);
  assert.equal(byUrl('/orig').timeout, config.uploadTimeout);
  assert.ok(config.uploadTimeout >= 30000, 'long uploads need a generous ceiling');
  assert.ok(config.uploadTimeout > config.requestTimeout);
});

test('an explicit timeout still wins for both json and upload calls', async () => {
  const calls = [];
  const api = createApi({
    baseUrl: 'https://pc.example.com',
    timeout: 1234,
    request: (o) => {
      calls.push(o.timeout);
      o.success({ statusCode: 200, data: {} });
    },
    uploadFile: (o) => {
      calls.push(o.timeout);
      o.success({ statusCode: 200, data: '{}' });
    }
  });
  await api.health();
  await api.uploadPhoto({ id: 'p1', compPath: '/tmp/c.jpg', meta: { id: 'p1' } });
  assert.deepEqual(calls, [1234, 1234]);
});
