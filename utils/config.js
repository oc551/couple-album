module.exports = {
  baseUrl: '',
  healthPath: '/health',
  pushPath: '/api/v1/sync/push',
  pullPath: '/api/v1/sync/changes',
  requestTimeout: 4000,
  // 上传/下载大文件不能用探活超时：3MB comp 在弱网下 4s 必超时，会变成“永远失败的重试”
  uploadTimeout: 60000,
  syncBackoffMin: 5000,
  syncBackoffMax: 30000,
  cacheLimitMB: 500,
  // worklet 快路径总开关：当前 DevTools 模拟层与真机反馈均为样式不渲染（见 spec 2026-12-04 §15），
  // 默认关闭走 legacy；真机验证可用后在此改 true，或临时用 store meta.workletFast 打开。
  workletFast: false,
  // 纪念日订阅消息模板（公众后台申请后填入；空值时不发请求）
  anniTemplateId: ''
};