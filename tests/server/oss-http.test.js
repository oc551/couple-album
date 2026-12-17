const test = require('node:test');
const assert = require('node:assert/strict');
const { createOssClient, signRequest, parseListXml, sha256Hex } = require('../../server/src/oss-http.js');

const fixed = new Date('2026-12-11T02:00:00.000Z');

test('parseListXml extracts keys/sizes/lastModified and unescapes entities', () => {
  const xml = '<ListBucketResult>' +
    '<Contents><Key>inbox/c-1/a/meta.enc</Key><Size>42</Size><LastModified>2026-12-11T02:00:00.000Z</LastModified></Contents>' +
    '<Contents><Key>inbox/c-1/a/%E4%B8%AD.enc</Key><Size>7</Size><LastModified>2026-12-10T10:20:30.000Z</LastModified></Contents>' +
    '<Contents><Key>inbox/c-1/a/no-date.enc</Key><Size>1</Size></Contents>' +
    '</ListBucketResult>';
  const list = parseListXml(xml);
  assert.deepEqual(list, [
    { key: 'inbox/c-1/a/meta.enc', size: 42, lastModified: Date.parse('2026-12-11T02:00:00.000Z') },
    { key: 'inbox/c-1/a/%E4%B8%AD.enc', size: 7, lastModified: Date.parse('2026-12-10T10:20:30.000Z') },
    { key: 'inbox/c-1/a/no-date.enc', size: 1, lastModified: 0 }
  ]);
  assert.deepEqual(parseListXml('<Empty/>'), []);
});

test('signRequest produces a stable V4 credential/date/signature triple', () => {
  const signed = signRequest({
    method: 'GET',
    uri: '/inbox/c-1/op-1/meta.enc',
    query: '',
    accessKeyId: 'AKID',
    secret: 'SECRET',
    region: 'oss-cn-hangzhou',
    payloadHash: sha256Hex(''),
    now: fixed
  });
  assert.equal(signed.headers['x-oss-date'], '20261211T020000Z');
  assert.match(signed.headers.authorization, /^OSS4-HMAC-SHA256 Credential=AKID\/20261211\/cn-hangzhou\/oss\/aliyun_v4_request, Signature=[0-9a-f]{64}$/);
  const again = signRequest({
    method: 'GET', uri: '/inbox/c-1/op-1/meta.enc', query: '', accessKeyId: 'AKID', secret: 'SECRET',
    region: 'oss-cn-hangzhou', payloadHash: sha256Hex(''), now: fixed
  });
  assert.equal(again.signature, signed.signature, 'same input must sign identically');
  const other = signRequest({
    method: 'GET', uri: '/inbox/c-1/op-1/comp.enc', query: '', accessKeyId: 'AKID', secret: 'SECRET',
    region: 'oss-cn-hangzhou', payloadHash: sha256Hex(''), now: fixed
  });
  assert.notEqual(other.signature, signed.signature);
});

test('client signs, lists, downloads and deletes with the expected request shapes', async () => {
  const calls = [];
  const fetchStub = async (url, init) => {
    calls.push({ url: url, method: init.method, auth: init.headers.authorization, date: init.headers['x-oss-date'] });
    if (String(url).indexOf('list-type=2') >= 0) {
      return {
        ok: true,
        status: 200,
        text: async () => '<ListBucketResult><Contents><Key>inbox/c-1/op-1/meta.enc</Key><Size>5</Size><LastModified>2026-12-11T02:00:00.000Z</LastModified></Contents></ListBucketResult>'
      };
    }
    if (init.method === 'DELETE') return { ok: true, status: 204 };
    return { ok: true, status: 200, arrayBuffer: async () => Uint8Array.from([1, 2, 3]).buffer };
  };
  const client = createOssClient({
    accessKeyId: 'AKID',
    secret: 'SECRET',
    region: 'oss-cn-hangzhou',
    bucket: 'couple-inbox',
    endpoint: 'oss-cn-hangzhou.aliyuncs.com',
    fetch: fetchStub,
    now: () => fixed
  });
  const list = await client.list('inbox/');
  assert.deepEqual(list, [{ key: 'inbox/c-1/op-1/meta.enc', size: 5, lastModified: Date.parse('2026-12-11T02:00:00.000Z') }]);
  const bytes = await client.get('inbox/c-1/op-1/meta.enc');
  assert.deepEqual(Array.from(bytes), [1, 2, 3]);
  const del = await client.del(['inbox/c-1/op-1/meta.enc', 'inbox/c-1/op-1/comp.enc']);
  assert.deepEqual(del, { deleted: 2, failed: 0, failedKeys: [] });
  calls.forEach((c) => {
    assert.match(c.auth, /^OSS4-HMAC-SHA256 Credential=AKID\//);
    assert.equal(c.date, '20261211T020000Z');
  });
  assert.equal(calls[0].url, 'https://couple-inbox.oss-cn-hangzhou.aliyuncs.com/?list-type=2&max-keys=1000&prefix=inbox%2F');
  assert.equal(calls[1].url, 'https://couple-inbox.oss-cn-hangzhou.aliyuncs.com/inbox/c-1/op-1/meta.enc');
  assert.equal(calls[1].method, 'GET');
  assert.equal(calls[2].method, 'DELETE');
});

test('client throws on non-2xx and counts per-key delete failures', async () => {
  const realFetch = globalThis.fetch;
  const client = createOssClient({
    accessKeyId: 'AKID',
    secret: 'SECRET',
    region: 'oss-cn-hangzhou',
    bucket: 'b',
    endpoint: 'e',
    fetch: async () => ({ ok: false, status: 403 }),
    now: () => fixed
  });
  await assert.rejects(() => client.get('inbox/c/op/x.enc'), /oss GET 403/);
  const del = await client.del(['a', 'b']);
  assert.deepEqual(del, { deleted: 0, failed: 2, failedKeys: ['a', 'b'] });
  assert.equal(realFetch !== undefined, true);
});

test('delete removes meta.enc last and keeps it when another object fails so the next poll can converge', async () => {
  const deleted = [];
  const fetchStub = async (url, init) => {
    if (init.method === 'DELETE') {
      const key = String(url).replace('https://b.e/', '');
      deleted.push(key);
      if (key === 'inbox/c/op/comp.enc') return { ok: false, status: 500 };
      return { ok: true, status: 204 };
    }
    return { ok: true, status: 200 };
  };
  const client = createOssClient({
    accessKeyId: 'AKID',
    secret: 'SECRET',
    region: 'oss-cn-hangzhou',
    bucket: 'b',
    endpoint: 'e',
    fetch: fetchStub,
    now: () => fixed
  });
  const del = await client.del([
    'inbox/c/op/meta.enc',
    'inbox/c/op/comp.enc',
    'inbox/c/op/thumb.enc'
  ]);
  assert.deepEqual(deleted, ['inbox/c/op/comp.enc', 'inbox/c/op/thumb.enc']);
  assert.deepEqual(del, { deleted: 1, failed: 1, failedKeys: ['inbox/c/op/comp.enc'] });
  assert.ok(deleted.indexOf('inbox/c/op/meta.enc') < 0, 'meta marker must stay when a sibling delete failed');

  deleted.length = 0;
  const okClient = createOssClient({
    accessKeyId: 'AKID',
    secret: 'SECRET',
    region: 'oss-cn-hangzhou',
    bucket: 'b',
    endpoint: 'e',
    fetch: async (url, init) => {
      if (init.method === 'DELETE') {
        deleted.push(String(url).replace('https://b.e/', ''));
        return { ok: true, status: 204 };
      }
      return { ok: true, status: 200 };
    },
    now: () => fixed
  });
  const okDel = await okClient.del(['inbox/c/op/meta.enc', 'inbox/c/op/comp.enc']);
  assert.deepEqual(deleted, ['inbox/c/op/comp.enc', 'inbox/c/op/meta.enc'], 'meta.enc is deleted last');
  assert.deepEqual(okDel, { deleted: 2, failed: 0, failedKeys: [] });
});
