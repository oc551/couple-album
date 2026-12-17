const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { buildApp } = require('../../server/src/app.js');
const { renderLanding } = require('../../server/src/landing.js');
const { startHttpRedirect } = require('../../server/src/index.js');

test('root serves a static non-interactive landing page', async () => {
  const app = buildApp({});
  try {
    const res = await app.inject({ method: 'GET', url: '/' });
    assert.strictEqual(res.statusCode, 200);
    assert.match(res.headers['content-type'], /^text\/html/);
    assert.match(res.body, /回忆相册/);
    assert.match(res.body, /个人非经营性生活记录展示页/);
    assert.doesNotMatch(res.body, /<form|<input|<button|<textarea|<script/i, 'landing must stay non-interactive');
  } finally {
    await app.close();
  }
});

test('landing footer renders configured ICP and police numbers as links', async () => {
  const app = buildApp({ config: { icpNo: '京ICP备12345678号-1', policeNo: '京公网安备11010002000001号' } });
  try {
    const res = await app.inject({ method: 'GET', url: '/' });
    assert.match(res.body, /href="https:\/\/beian\.miit\.gov\.cn\/"[^>]*>京ICP备12345678号-1<\/a>/);
    assert.match(res.body, /href="https:\/\/beian\.mps\.gov\.cn\/"[^>]*>京公网安备11010002000001号<\/a>/);
  } finally {
    await app.close();
  }
});

test('landing escapes record values before inserting into HTML', () => {
  const html = renderLanding({ icpNo: '<script>alert(1)</script>' });
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

test('http redirect sends 301 to public origin preserving path and query', async () => {
  const server = await startHttpRedirect({ host: '127.0.0.1', publicOrigin: 'https://www.example.com/', httpRedirectPort: 0 }, 0);
  assert.ok(server);
  try {
    const port = server.address().port;
    const res = await new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: '/health?x=1' }, (r) => { r.resume(); resolve(r); }).on('error', reject);
    });
    assert.strictEqual(res.statusCode, 301);
    assert.strictEqual(res.headers.location, 'https://www.example.com/health?x=1');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('http redirect is disabled without public origin', async () => {
  assert.strictEqual(await startHttpRedirect({ host: '127.0.0.1', publicOrigin: '', httpRedirectPort: 80 }), null);
});
