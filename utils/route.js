const { getStore } = require('./store.js');

// 三模式平级切换的唯一入口：栈去重 + 防连点 + Skyline 预设路由。
// 预设 routeType 需要基础库 3.1.0，低版本由基础库自动降级为默认路由动画。
// MODE 改成 'plain' 即回到 redirectTo 的无动画行为（零栈风险回退）。
const MODE = 'route';
const LOCK_MS = 400;
const MAX_DEPTH = 4;
let locked = false;

function reduced() {
  try {
    return !!getStore().snapshot().meta.reduceMotion;
  } catch (e) {
    return false;
  }
}

function lock() {
  locked = true;
  setTimeout(() => {
    locked = false;
  }, LOCK_MS);
}

// 目标页已在栈中时回退到它，避免 navigateTo 造出重复页面
function switchMode(url) {
  if (!url || locked) return;
  const target = String(url).split('?')[0].replace(/^\//, '');
  const pages = getCurrentPages();
  const idx = pages.findIndex((p) => p.route === target);
  const fallback = () => wx.redirectTo({ url });
  lock();
  if (idx >= 0) {
    const delta = pages.length - 1 - idx;
    if (delta > 0) wx.navigateBack({ delta, fail: fallback });
    return;
  }
  if (MODE === 'plain' || reduced() || pages.length >= MAX_DEPTH) {
    wx.redirectTo({ url, fail: () => {} });
    return;
  }
  wx.navigateTo({ url, routeType: 'wx://zoom', fail: fallback });
}

module.exports = { switchMode };
