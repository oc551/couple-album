const MESSAGES = {
  revoked: { message: '已在其他设备退出登录', action: '点「重新登录」后可继续同步' },
  expired: { message: '登录已过期', action: '点「重新登录」重新连接' },
  unauthorized: { message: '需要重新登录', action: '点「重新登录」重新连接' },
  'wx login failed': { message: '微信登录失败', action: '稍后点「重试」，仍失败可重新打开小程序' },
  'code required': { message: '请先输入邀请码', action: '向 TA 要 6 位邀请码后再试' },
  'invalid code': { message: '邀请码不正确或已失效', action: '核对 TA 发来的 6 位邀请码，或让 TA 重新打开绑定页刷新' },
  'already bound': { message: '已经加入了一个相册', action: '回到相册继续使用，或让对方重新生成邀请码' },
  'cannot join own invite': { message: '这是你自己的邀请码', action: '把邀请码发给 TA 输入，或向 TA 要 TA 的邀请码' },
  'invite code exhausted': { message: '暂时无法生成邀请码', action: '稍后点「重试」再试一次' },
  'not bound': { message: '还没有可用的邀请码', action: '点「重试」重新获取邀请码' },
  'couple required': { message: '还没有完成配对', action: '回到绑定页输入对方的邀请码完成配对' },
  'ops required': { message: '同步内容有误', action: '稍后点「重试」' },
  'no-server': { message: '还没有配置电脑端地址', action: '先到「我们」页填写电脑端地址，再回来重试' },
  'bad-json': { message: '电脑端返回的数据看不懂', action: '确认手机和电脑端版本一致后点「重试」' },
  timeout: { message: '连接超时了', action: '确认电脑端已开机并联网后点「重试」' },
  network: { message: '网络连接失败', action: '检查网络是否可用后点「重试」' }
};

const ENTITY_LABEL = {
  photo: '照片',
  album: '相册',
  comment: '评论',
  like: '喜欢',
  anniversary: '纪念日',
  wish: '愿望',
  checkin: '打卡',
  meta: '设置'
};

const OP_LABEL = {
  upsert: '更新',
  delete: '删除',
  purge: '彻底删除'
};

const OP_FAILURE = {
  invalid_op: '服务器无法识别这条改动，重试通常无效，可以丢弃',
  'ER_DATA_TOO_LONG': '内容太长了，服务器没有接收，可以删减后重试或丢弃',
  ER_LOCK_DEADLOCK: '服务器繁忙，稍后点「重试」即可',
  ETIMEDOUT: '连接超时，稍后点「重试」即可'
};

function statusOf(err) {
  if (!err) return 0;
  const direct = Number(err.statusCode);
  if (Number.isFinite(direct) && direct >= 100 && direct < 600) return direct;
  const m = /^http-(\d{3})\b/.exec(String(err.message || ''));
  return m ? Number(m[1]) : 0;
}

function codeOf(err) {
  if (!err) return '';
  if (typeof err === 'string') return err;
  if (typeof err.code === 'string' && err.code) return err.code;
  const data = err.data;
  if (data && typeof data.error === 'string' && data.error) return data.error;
  const msg = String(err.message || err.errMsg || '');
  if (/^http-\d{3}$/.test(msg)) return '';
  if (/timeout|timed out/i.test(msg)) return 'timeout';
  if (/fail|network/i.test(msg)) return 'network';
  return msg;
}

function authErrorOf(err) {
  if (statusOf(err) !== 401) return '';
  const code = codeOf(err);
  if (code === 'revoked' || code === 'expired') return code;
  if (code === 'wx login failed' || code === 'code required') return '';
  return 'unauthorized';
}

function friendlyError(err) {
  const code = codeOf(err);
  if (code && MESSAGES[code]) return Object.assign({}, MESSAGES[code]);
  if (code === 'wx timeout') return Object.assign({}, MESSAGES.timeout);
  const status = statusOf(err);
  if (status === 401) return Object.assign({}, MESSAGES.unauthorized);
  if (status === 403) return { message: '没有权限完成这个操作', action: '确认登录的是同一个账号后再试' };
  if (status === 404) return { message: '服务器上没找到对应内容', action: '回到相册刷新后再试' };
  if (status === 409) return { message: '当前状态无法完成这个操作', action: '稍后点「重试」，或回到相册刷新后再试' };
  if (status === 413) return { message: '文件太大了', action: '换一张小一点的照片后重试' };
  if (status === 429) return { message: '操作太频繁了', action: '稍等一会儿再试' };
  if (status === 503 || status === 507) return { message: '电脑端暂时无法处理', action: '确认电脑端磁盘空间充足后点「重试」' };
  if (status === 504) return { message: '电脑端响应超时', action: '确认电脑端已开机并联网后点「重试」' };
  if (status >= 500) return { message: '电脑端服务暂时不可用', action: '确认电脑端已开机后点「重试」' };
  if (code === 'timeout') return Object.assign({}, MESSAGES.timeout);
  if (code === 'network') return Object.assign({}, MESSAGES.network);
  return { message: '连接服务器失败', action: '确认电脑端已开机并联网后点「重试」' };
}

function friendlyMessage(err) {
  return friendlyError(err).message;
}

function failureMessage(code) {
  const c = String(code || '');
  if (OP_FAILURE[c]) return OP_FAILURE[c];
  if (/^ER_/.test(c)) return '服务器没有保存这条改动，可以点「重试」或「丢弃」';
  return '服务器暂时无法保存这条改动，稍后可以点「重试」或「丢弃」';
}

function describeOp(entry) {
  const e = entry || {};
  const entity = ENTITY_LABEL[e.entity] || '改动';
  const op = OP_LABEL[e.op] || '同步';
  return { label: entity + ' · ' + op, message: failureMessage(e.error) };
}

module.exports = {
  statusOf,
  codeOf,
  authErrorOf,
  friendlyError,
  friendlyMessage,
  failureMessage,
  describeOp
};
