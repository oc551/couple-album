const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const { execFileSync } = require('node:child_process');
const { selectTls, startServer } = require('../../server/src/index.js');
const { buildApp } = require('../../server/src/app.js');
const { generateQrPng } = require('../../server/src/qrcode.js');

test('selectTls requires both cert and key', () => {
  assert.strictEqual(selectTls({ certPath: 'a', keyPath: 'b' }), true);
  assert.strictEqual(selectTls({ certPath: 'a', keyPath: '' }), false);
  assert.strictEqual(selectTls({}), false);
  assert.strictEqual(selectTls(null), false);
});

test('buildApp with configured cert/key actually serves HTTPS', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-tls-'));
  const certPath = path.join(dir, 'cert.pem');
  const keyPath = path.join(dir, 'key.pem');
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes',
      '-keyout', keyPath, '-out', certPath, '-days', '1', '-subj', '/CN=127.0.0.1',
      '-addext', 'subjectAltName=IP:127.0.0.1'], { stdio: 'ignore' });
    const app = buildApp({ config: { certPath, keyPath, port: 0, host: '127.0.0.1' } });
    try {
      await startServer(app);
      const address = app.server.address();
      const res = await new Promise((resolve, reject) => {
        https.get({ host: '127.0.0.1', port: address.port, path: '/health', ca: fs.readFileSync(certPath) }, (r) => {
          let body = '';
          r.setEncoding('utf8');
          r.on('data', (d) => { body += d; });
          r.on('end', () => resolve({ status: r.statusCode, body }));
        }).on('error', reject);
      });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(JSON.parse(res.body).ok, true);
    } finally {
      await app.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('generateQrPng returns a PNG buffer', async () => {
  const buf = await generateQrPng(JSON.stringify({ inviteCode: '123456' }));
  assert.ok(Buffer.isBuffer(buf) && buf.length > 100, 'qr buffer should be non-trivial');
  assert.strictEqual(buf.slice(1, 4).toString('ascii'), 'PNG', 'png signature');
});