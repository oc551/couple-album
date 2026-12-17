// 截图取证：逐页 reLaunch + screenshot（DOM 查询在本版工具不可用，截图可用）
const { spawn } = require('node:child_process');
const automator = require('miniprogram-automator');
const path = require('node:path');

const cliPath = process.env.WX_DEVTOOLS_CLI || process.env.WX_CLI || '';
if (!cliPath) throw new Error('WX_DEVTOOLS_CLI is required (WeChat DevTools cli.bat path)');
const projectPath = process.env.WX_PROJECT || process.cwd();
const port = 64000 + Math.floor(Math.random() * 900);

function startAuto() {
  return new Promise((resolve, reject) => {
    const p = spawn('cmd.exe', ['/c', cliPath, 'auto', '--project', projectPath, '--auto-port', String(port)], { windowsHide: true });
    let out = '';
    const timer = setTimeout(() => reject(new Error('auto timeout')), 180000);
    p.stdout.on('data', (d) => { out += d.toString(); if (out.includes('autoPort')) { clearTimeout(timer); resolve(p); } });
    p.stderr.on('data', (d) => { out += d.toString(); });
    p.on('exit', (c) => { if (c) { clearTimeout(timer); reject(new Error('auto exit ' + c)); } });
  });
}

(async () => {
  const child = await startAuto();
  await new Promise((r) => setTimeout(r, 5000));
  const mini = await automator.connect({ wsEndpoint: 'ws://127.0.0.1:' + port });
  for (let i = 0; i < 30; i += 1) {
    try { await mini.systemInfo(); break; } catch (e) { await new Promise((r) => setTimeout(r, 1000)); }
  }
  const routes = ['rope', 'book', 'gallery', 'us'];
  for (const name of routes) {
    const url = '/pages/' + name + '/' + name;
    try {
      await mini.reLaunch(url);
      await new Promise((r) => setTimeout(r, 2500));
      const out = path.join(process.env.TEMP || '.', 'page-' + name + '.png');
      await mini.screenshot({ path: out });
      console.log('SHOT_OK', name, out);
    } catch (e) {
      console.log('SHOT_FAIL', name, e.message);
    }
  }
  child.kill();
  process.exit(0);
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
