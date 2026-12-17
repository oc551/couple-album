// Node 侧测试专用：给 vendored tweetnacl 注入 CSPRNG（小程序侧靠 wx.getRandomValues 熵池）
const nodeCrypto = require('node:crypto');
const { setPRNG } = require('../../utils/crypto.js');

setPRNG(function (x, n) {
  const v = nodeCrypto.randomBytes(n);
  for (let i = 0; i < n; i += 1) x[i] = v[i];
});
