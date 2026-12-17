'use strict';

function createWorklet(options) {
  const opts = options || {};
  const instance = opts.instance || null;
  const runtime = opts.runtime || null;
  const reduceMotion = !!opts.reduceMotion;
  const enabled = opts.enabled !== false;
  const explicitPlatform = opts.platform === undefined || opts.platform === null ? null : String(opts.platform);
  const bindings = [];
  let usable = null;

  // 只认手机真机（ios/android）启用 fast path：DevTools 的 Skyline 模拟层对
  // applyAnimatedStyle 无视觉表现（spec 2026-12-04 §14/§15 实测），且模拟器
  // 的 getDeviceInfo().platform 在不同版本可能返回 devtools/windows/mac，
  // 一律按 legacy 处理；PC 微信同样走 legacy，避免动画静默失效。
  function isPhonePlatform() {
    let platform = explicitPlatform;
    if (platform === null) {
      try {
        const info = runtime && typeof runtime.getDeviceInfo === 'function' ? runtime.getDeviceInfo() : null;
        platform = info ? String(info.platform || '') : '';
      } catch (error) {
        platform = '';
      }
    }
    return platform === 'ios' || platform === 'android';
  }

  function available() {
    if (!enabled || reduceMotion) return false;
    if (usable !== null) return usable;
    usable = !!(runtime && runtime.worklet && typeof runtime.worklet.shared === 'function' &&
      instance && typeof instance.applyAnimatedStyle === 'function') && isPhonePlatform();
    return usable;
  }

  function shared(value) {
    if (!available()) return null;
    try {
      return runtime.worklet.shared(value);
    } catch (error) {
      usable = false;
      return null;
    }
  }

  function bind(selector, updater) {
    if (!available() || typeof selector !== 'string' || !selector || typeof updater !== 'function') return null;
    let styleId = null;
    try {
      instance.applyAnimatedStyle(selector, updater, { immediate: true, flush: 'async' }, function (res) {
        if (res && res.styleId !== undefined && res.styleId !== null) styleId = res.styleId;
      });
    } catch (error) {
      return null;
    }
    if (styleId === null) return null;
    const handle = { selector: selector, styleId: styleId };
    bindings.push(handle);
    return handle;
  }

  function set(sharedValue, value) {
    if (!sharedValue || typeof sharedValue !== 'object') return false;
    sharedValue.value = value;
    return true;
  }

  function dispose() {
    if (instance && typeof instance.clearAnimatedStyle === 'function') {
      bindings.forEach(function (handle) {
        try {
          instance.clearAnimatedStyle(handle.selector, [handle.styleId]);
        } catch (error) {
          // 节点移除时框架会自动释放；dispose 不阻塞页面收尾。
        }
      });
    }
    bindings.length = 0;
  }

  return {
    available: available,
    shared: shared,
    bind: bind,
    set: set,
    dispose: dispose
  };
}

module.exports = { createWorklet };
