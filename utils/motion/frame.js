function createPageClock(options) {
  const opts = options || {};
  const frame = typeof opts.frame === 'function' ? opts.frame : () => false;
  const onStop = typeof opts.onStop === 'function' ? opts.onStop : () => {};
  let timer = null;
  let rafId = null;
  let running = false;
  let last = 0;

  function hasRaf() {
    return typeof globalThis !== 'undefined' && typeof globalThis.requestAnimationFrame === 'function';
  }

  function clearScheduled() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (rafId !== null) {
      if (typeof globalThis !== 'undefined' && typeof globalThis.cancelAnimationFrame === 'function') {
        try {
          globalThis.cancelAnimationFrame(rafId);
        } catch (error) {
          // 取消失败不阻塞停机；节点/页面隐藏后系统会回收帧回调。
        }
      }
      rafId = null;
    }
  }

  function schedule() {
    if (!running || timer !== null || rafId !== null) return;
    if (hasRaf()) {
      try {
        rafId = globalThis.requestAnimationFrame(() => {
          rafId = null;
          tick();
        });
        return;
      } catch (error) {
        rafId = null;
      }
    }
    timer = setTimeout(() => {
      timer = null;
      tick();
    }, 16);
  }

  function stop(reason) {
    clearScheduled();
    const wasRunning = running;
    running = false;
    last = 0;
    if (wasRunning) onStop(reason || 'cancel');
  }

  function tick() {
    if (!running) return;
    const now = Date.now();
    const dt = last ? Math.min(32, Math.max(0, now - last)) : 16;
    last = now;
    let keepGoing;
    try {
      keepGoing = frame(dt, now);
    } catch (error) {
      // 帧回调抛错必须停表：否则 running 仍为 true、isRunning() 说谎，时钟卡成"假运行"且没有任何可见报错。
      stop('error');
      throw error;
    }
    if (keepGoing === false) {
      stop('rest');
      return;
    }
    if (running) schedule();
  }

  function start() {
    if (running) return;
    running = true;
    last = 0;
    schedule();
  }

  return {
    start,
    cancel: stop,
    isRunning: () => running
  };
}

module.exports = { createPageClock };
