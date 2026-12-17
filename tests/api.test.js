const test = require('node:test');
const assert = require('node:assert');
const { createApi } = require('../utils/api.js');

test('qrcode downloads with bearer header and keeps token out of the url', async () => {
  let captured = null;
  const api = createApi({
    baseUrl: 'http://pc:3000',
    downloadFile(options) {
      captured = options;
      options.success({ statusCode: 200, tempFilePath: '/tmp/qr.png' });
    }
  });
  const dest = await api.qrcode('tk-secret');
  assert.strictEqual(dest, '/tmp/qr.png');
  assert.strictEqual(captured.url, 'http://pc:3000/api/v1/couple/invite/qrcode');
  assert.strictEqual(captured.header.authorization, 'Bearer tk-secret');
  assert.ok(captured.url.indexOf('tk-secret') < 0, 'session token must not leak into the url');
});

test('qrcode fails visibly for http errors and missing downloader', async () => {
  const denied = createApi({
    baseUrl: 'http://pc:3000',
    downloadFile(options) {
      options.success({ statusCode: 401 });
    }
  });
  await assert.rejects(() => denied.qrcode('expired'), /http-401/);

  const offline = createApi({ baseUrl: 'http://pc:3000' });
  await assert.rejects(() => offline.qrcode('tk'), /no-server/);

  const network = createApi({
    baseUrl: 'http://pc:3000',
    downloadFile(options) {
      options.fail({ errMsg: 'downloadFile:fail timeout' });
    }
  });
  await assert.rejects(() => network.qrcode('tk'), /timeout/);
});

test('api errors keep http-<status> message and attach server error code for auth distinction', async () => {
  const api = createApi({
    baseUrl: 'http://pc:3000',
    request(opts) {
      if (opts.url.endsWith('/api/v1/sync/push')) opts.success({ statusCode: 401, data: { error: 'revoked' } });
      else opts.success({ statusCode: 409, data: { error: 'invalid code' } });
    }
  });
  await assert.rejects(() => api.push([], 'tk'), (e) => {
    assert.strictEqual(e.message, 'http-401');
    assert.strictEqual(e.statusCode, 401);
    assert.strictEqual(e.code, 'revoked');
    assert.deepStrictEqual(e.data, { error: 'revoked' });
    return true;
  });
  await assert.rejects(() => api.join('000000', 'tk'), (e) => {
    assert.strictEqual(e.message, 'http-409');
    assert.strictEqual(e.statusCode, 409);
    assert.strictEqual(e.code, 'invalid code');
    return true;
  });
});
