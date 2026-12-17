const test = require('node:test');
const assert = require('node:assert/strict');
const { friendlyError, friendlyMessage, failureMessage, describeOp, authErrorOf } = require('../utils/errors.js');

test('friendlyError maps server and network failures to Chinese copy without technical codes', () => {
  const mk = (status, code) => {
    const e = new Error('http-' + status);
    e.statusCode = status;
    if (code) e.code = code;
    return e;
  };
  const cases = [
    mk(401, 'revoked'),
    mk(401, 'expired'),
    mk(401, 'unauthorized'),
    mk(409, 'invalid code'),
    mk(409, 'already bound'),
    mk(409, 'cannot join own invite'),
    mk(503, 'invite code exhausted'),
    mk(404, 'not bound'),
    mk(500),
    mk(503),
    mk(504),
    mk(403),
    mk(409),
    mk(413),
    mk(429),
    new Error('no-server'),
    new Error('request:fail timeout'),
    { errMsg: 'downloadFile:fail network error' }
  ];
  for (const err of cases) {
    const out = friendlyError(err);
    assert.ok(out.message && out.message.length > 0, 'message required for ' + JSON.stringify(err.message || err.errMsg));
    assert.ok(out.action && out.action.length > 0, 'actionable next step required');
    assert.doesNotMatch(out.message + out.action, /http-\d+|ER_|statusCode|request:fail|downloadFile/i);
  }
  assert.equal(friendlyError(mk(401, 'revoked')).message, '已在其他设备退出登录');
  assert.equal(friendlyMessage(mk(409, 'invalid code')), '邀请码不正确或已失效');
  assert.deepEqual(friendlyError(mk(503, 'invite code exhausted')), {
    message: '暂时无法生成邀请码',
    action: '稍后点「重试」再试一次'
  });
});

test('authErrorOf distinguishes revoked, expired, unauthorized and legacy http-401', () => {
  const mk = (code) => Object.assign(new Error('http-401'), { statusCode: 401, code });
  assert.equal(authErrorOf(mk('revoked')), 'revoked');
  assert.equal(authErrorOf(mk('expired')), 'expired');
  assert.equal(authErrorOf(mk('unauthorized')), 'unauthorized');
  assert.equal(authErrorOf(new Error('http-401')), 'unauthorized', 'legacy plain 401 stays reauthable');
  assert.equal(authErrorOf(Object.assign(new Error('http-401'), { statusCode: 401, data: { error: 'revoked' } })), 'revoked');
  assert.equal(authErrorOf(mk('wx login failed')), '', 'login failures are not session expiry');
  assert.equal(authErrorOf(new Error('http-409')), '');
  assert.equal(authErrorOf(new Error('network')), '');
  assert.equal(authErrorOf(null), '');
});

test('describeOp maps failed ops to labels and friendly failure text', () => {
  const d = describeOp({ entity: 'photo', op: 'upsert', error: 'ER_DATA_TOO_LONG' });
  assert.equal(d.label, '照片 · 更新');
  assert.ok(d.message.length > 0);
  assert.doesNotMatch(d.message, /ER_DATA_TOO_LONG/);
  const invalid = describeOp({ entity: 'album', op: 'delete', error: 'invalid_op' });
  assert.equal(invalid.label, '相册 · 删除');
  assert.match(invalid.message, /丢弃/);
  assert.equal(describeOp({ error: 'unknown' }).label, '改动 · 同步');
  assert.ok(failureMessage('whatever').length > 0);
  assert.doesNotMatch(failureMessage('ER_SOMETHING_BAD'), /ER_SOMETHING_BAD/);
});
