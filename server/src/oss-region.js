// OSS V4 签名用 region 是「cn-hangzhou」这种 ID，不带 oss- 前缀；endpoint 仍是 oss-cn-hangzhou.aliyuncs.com
function signingRegion(region) {
  return String(region || '').trim().replace(/^oss-/, '');
}

module.exports = { signingRegion };
