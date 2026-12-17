const test = require('node:test');
const assert = require('node:assert/strict');
const config = require('../utils/config.js');
const { LOW_DISK_MB } = require('../server/src/disk.js');
const layout = require('../utils/layout.js');

// 把 spec §8/§10 的验收口径钉成断言，避免以后调参悄悄改掉承诺
test('sync backoff meets the <=5s recovery promise and never spins faster than 5s', () => {
  assert.equal(config.syncBackoffMin, 5000, 'PC 唤醒后目标 <=5s 恢复 online（spec §10 N6）');
  assert.ok(config.syncBackoffMax >= config.syncBackoffMin, 'backoff must grow, not shrink');
  assert.ok(config.requestTimeout > 0 && config.requestTimeout <= 5000, 'health/接口超时不能长到拖过 5s 目标');
});

test('disk watermark threshold is exactly 10GB and lives in one place', () => {
  assert.equal(LOW_DISK_MB, 10 * 1024, 'spec §8 写的是剩余 <10GB 停原图');
  const fs = require('fs');
  const path = require('path');
  const script = fs.readFileSync(path.join(__dirname, '..', 'ops', 'healthcheck.ps1'), 'utf8');
  assert.match(script, /lowDisk/, 'ops healthcheck must surface the low-disk warning');
  assert.match(script, /HEALTH_WARN/, 'warning must be greppable in logs');
});

test('broken-image self-heal failures surface a throttled, state-aware user-visible message', () => {
  const fs = require('fs');
  const path = require('path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  assert.match(src, /rehydrate: \(photoId\) => getMaterializer\(\)\.rehydrate\(photoId\)\.catch/, 'rehydrate rejection must be handled');
  assert.match(src, /function missingPhotoMessage\(\)/, 'missing-photo copy must branch on connection state');
  assert.match(src, /连上电脑后可看/, 'no-server copy must tell the user to connect the computer');
  assert.match(src, /当前离线，连上电脑或网络后可看/, 'offline copy must tell the user to reconnect');
  assert.match(src, /稍后会自动重试/, 'online failure copy must promise an automatic retry');
  assert.doesNotMatch(
    src,
    /wx\.showToast\(\{ title: '照片还在电脑上，开机后可看'/,
    'must not always claim the computer is powered off'
  );
  assert.match(src, /lastMissingToastAt/, 'toasts must be throttled');
});

test('book addPhoto never swallows a vanished album or leaks the picked files', () => {
  const fs = require('fs');
  const path = require('path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'pages', 'book', 'book.js'), 'utf8');
  const block = src.slice(src.indexOf('addPhoto()'), src.indexOf('deletePage()'));
  assert.match(block, /created\.length/, 'must branch on the empty result');
  assert.match(block, /removePhotoFiles/, 'picked local files must be reclaimed');
  assert.match(block, /照片未加入/, 'the user must see why nothing was added');
});

test('rope sheet confirm reclaims files when the target album is gone', () => {
  const fs = require('fs');
  const path = require('path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'pages', 'rope', 'rope.js'), 'utf8');
  const block = src.slice(src.indexOf('onSheetConfirm'), src.indexOf('openPicker'));
  assert.match(block, /created\.length/, 'must branch on the empty addPhotos result');
  assert.match(block, /albumById\(albumId\)/, 'must verify the album record itself');
  assert.match(block, /isDeleted/, 'soft-deleted albums must block the append');
  assert.match(block, /removePhotoFiles/, 'orphan files must be reclaimed');
  assert.match(block, /照片未加入/, 'failure must be user-visible');
});

test('low-disk banner keeps an online-safe copy instead of claiming offline', () => {
  const fs = require('fs');
  const path = require('path');
  const wxml = fs.readFileSync(path.join(__dirname, '..', 'components', 'sync-banner', 'sync-banner.wxml'), 'utf8');
  assert.match(wxml, /state === 'online' \? '回忆已同步'/, 'online + lowDisk must not render the offline copy');
  assert.match(wxml, /state !== 'online' \|\| lowDisk/, 'banner must stay visible for lowDisk even when online');
});

test('tablet breakpoint still comes from layout.TABLET_MIN', () => {
  const fs = require('fs');
  const path = require('path');
  assert.equal(layout.TABLET_MIN, 600);
  const style = fs.readFileSync(path.join(__dirname, '..', 'pages', 'rope', 'rope.wxss'), 'utf8');
  assert.doesNotMatch(style, /@media\s*\(\s*min-width/, 'Skyline pages must not use width media queries');
});

test('shared meta whitelist stays aligned between client and server and excludes device-local fields', () => {
  const { SYNCED_META } = require('../utils/store.js');
  const { SHARED_META } = require('../server/src/routes/sync.js');
  assert.deepStrictEqual(SYNCED_META.slice().sort(), ['bgId', 'profiles', 'togetherSince']);
  assert.deepStrictEqual(SHARED_META.slice().sort(), SYNCED_META.slice().sort());
  for (const local of ['token', 'serverUrl', 'coupleId', 'partnerId', 'openid', 'me', 'partner', 'pendingInviteCode', 'onboarded']) {
    assert.equal(SYNCED_META.includes(local), false, local + ' must never enter the shared meta whitelist');
  }
});
