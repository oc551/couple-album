// 常驻拉起 DevTools auto（只开一次窗口），打印端口供 WX_AUTO_PORT 复用
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');

const CLI = process.env.WX_DEVTOOLS_CLI || process.env.WX_CLI || '';
if (!CLI) throw new Error('WX_DEVTOOLS_CLI is required (WeChat DevTools cli.bat path)');
const PROJECT = process.env.WX_PROJECT ? path.resolve(process.env.WX_PROJECT) : path.join(__dirname, '..');
const PORT = Number(process.env.WX_AUTO_PORT || 0) || 0;

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

(async () => {
  const port = PORT || await freePort();
  const child = spawn('cmd.exe', ['/d', '/c', CLI, 'auto', '--project', PROJECT, '--auto-port', String(port)], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true
  });
  child.unref();
  console.log('DEVTOOLS_AUTO_PORT=' + port);
  process.exit(0);
})().catch((e) => { console.error('DEVTOOLS_FAIL', e.message); process.exit(1); });
