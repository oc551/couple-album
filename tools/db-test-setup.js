const path = require('path');
const mysql = require(require.resolve('mysql2/promise', { paths: [path.join(__dirname, '../server')] }));

function parseRootDsn(raw) {
  const s = String(raw == null ? '' : raw).trim();
  let u;
  try {
    u = new URL(s);
  } catch (e) {
    throw new Error('Invalid MYSQL_ROOT_DSN (expected mysql://user:pass@host:port, default port 3306): ' + (e && e.message));
  }
  if (u.protocol !== 'mysql:') throw new Error('MYSQL_ROOT_DSN must use mysql:// scheme: ' + u.protocol);
  const host = String(u.hostname || '').replace(/^\[|\]$/g, '');
  if (!host) throw new Error('MYSQL_ROOT_DSN is missing host');
  const port = u.port ? Number(u.port) : 3306;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid port in MYSQL_ROOT_DSN: ' + u.port);
  let user = '';
  let password = '';
  try {
    user = decodeURIComponent(u.username || '');
    password = decodeURIComponent(u.password || '');
  } catch (e) {
    throw new Error('MYSQL_ROOT_DSN username/password contain invalid percent-encoding: ' + (e && e.message));
  }
  return { host: host, port: port, user: user, password: password };
}

function formatTestDsn(host, port, user, password) {
  const h = host.indexOf(':') >= 0 && !host.startsWith('[') ? '[' + host + ']' : host;
  return 'mysql://' + encodeURIComponent(user) + ':' + encodeURIComponent(password) + '@' + h + ':' + port + '/couplealbum_test';
}

function grantHostFor(host) {
  if (host === 'localhost' || host === '::1') return host;
  return host;
}

async function main() {
  const root = parseRootDsn(process.env.MYSQL_ROOT_DSN || 'mysql://root:@127.0.0.1:3306');
  let conn;
  try {
    conn = await mysql.createConnection({
      host: root.host,
      port: root.port,
      user: root.user,
      password: root.password,
      multipleStatements: true
    });
  } catch (e) {
    throw new Error('Cannot connect to MySQL at ' + root.host + ':' + root.port + ' as ' + root.user + ' (MYSQL_ROOT_DSN must be a MySQL admin account; default port 3306): ' + (e && e.message));
  }
  const testUser = 'couple';
  const testPass = 'couple-test';
  try {
    const accountHost = grantHostFor(root.host);
    const acct = mysql.escape(testUser) + '@' + mysql.escape(accountHost);
    await conn.query('CREATE DATABASE IF NOT EXISTS couplealbum_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
    await conn.query('CREATE USER IF NOT EXISTS ' + acct + ' IDENTIFIED BY ' + mysql.escape(testPass));
    await conn.query('ALTER USER ' + acct + ' IDENTIFIED BY ' + mysql.escape(testPass));
    await conn.query('GRANT ALL PRIVILEGES ON `couplealbum\\_test`.* TO ' + acct);
    await conn.query('GRANT ALL PRIVILEGES ON `couplealbum\\_drill\\_%`.* TO ' + acct);
  } finally {
    await conn.end();
  }
  console.log('MYSQL_TEST_DSN=' + formatTestDsn(root.host, root.port, testUser, testPass));
  console.log('GRANTED couplealbum_test.* and couplealbum_drill_% .* (for ops-drill)');
}

if (require.main === module) {
  main().catch((e) => {
    console.error('DB-TEST-SETUP_FAIL ' + (e && e.message));
    process.exit(1);
  });
}

module.exports = { parseRootDsn, formatTestDsn, grantHostFor };
