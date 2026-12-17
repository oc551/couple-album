// 自己拉起 auto（顺带保留 IDE 窗口）→ 连上后抓 console/异常
const { spawn } = require('node:child_process');
const automator = require('miniprogram-automator');

const cliPath = process.env.WX_DEVTOOLS_CLI || process.env.WX_CLI || '';
if (!cliPath) throw new Error('WX_DEVTOOLS_CLI is required (WeChat DevTools cli.bat path)');
const projectPath = process.env.WX_PROJECT || process.cwd();
const port = 63000 + Math.floor(Math.random() * 1000);

function startAuto() {
  return new Promise((resolve, reject) => {
    const p = spawn('cmd.exe', ['/c', cliPath, 'auto', '--project', projectPath, '--auto-port', String(port)], { windowsHide: true });
    let out = '';
    const timer = setTimeout(() => reject(new Error('auto timeout ' + out.slice(-200))), 180000);
    p.stdout.on('data', (d) => {
      out += d.toString();
      if (out.includes('autoPort')) { clearTimeout(timer); resolve(p); }
    });
    p.stderr.on('data', (d) => { out += d.toString(); });
    p.on('exit', (c) => { if (c) { clearTimeout(timer); reject(new Error('auto exit ' + c)); } });
  });
}

(async () => {
  const child = await startAuto();
  await new Promise((r) => setTimeout(r, 4000));
  const mini = await automator.connect({ wsEndpoint: 'ws://127.0.0.1:' + port });
  try {
    const info = await mini.systemInfo();
    console.log('SDK', info.SDKVersion, 'platform', info.platform);
  } catch (e) { console.log('SDK_FAIL', e.message); }
  mini.on('console', (msg) => {
    const text = msg && msg.args ? msg.args.join(' ') : String(msg);
    console.log('CONSOLE', String(text).slice(0, 400));
    if (/crypto|Error|glass/i.test(String(text))) console.log('RAW', JSON.stringify(msg).slice(0, 1500));
  });
  mini.on('exception', (err) => console.log('EXCEPTION', JSON.stringify(err).slice(0, 500)));
  await new Promise((r) => setTimeout(r, 8000));
  try {
    const stack = await mini.pageStack();
    console.log('PAGE_STACK', JSON.stringify(stack.map((p) => p.path)));
  } catch (e) { console.log('PAGE_STACK_FAIL', e.message); }
  try {
    await mini.reLaunch('/pages/rope/rope');
    console.log('RELAUNCH_OK');
  } catch (e) { console.log('RELAUNCH_FAIL', e.message); }
  await new Promise((r) => setTimeout(r, 3000));
  try {
    const win = await mini.evaluate(function () { return wx.getWindowInfo(); });
    console.log('EVAL_OK', JSON.stringify(win).slice(0, 120));
  } catch (e) { console.log('EVAL_FAIL', e.message); }
  try {
    const p = await mini.currentPage();
    console.log('PAGE_OK', p.path);
  } catch (e) { console.log('PAGE_FAIL', e.message); }
  try {
    const shot = require('node:path').join(process.env.TEMP || '.', 'mp-shot.png');
    await mini.screenshot({ path: shot });
    console.log('SHOT_OK', shot);
  } catch (e) { console.log('SHOT_FAIL', e.message); }
  await new Promise((r) => setTimeout(r, 8000));
  console.log('PORT', port);
  process.exit(0);
})().catch((e) => { console.error('PROBE_FAIL', e.message); process.exit(1); });
