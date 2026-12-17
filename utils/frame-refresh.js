function createRefreshGate(opts) {
  const d = opts || {};
  const canRun = d.canRun;
  const canFire = d.canFire || canRun;
  const defer = d.defer || function () {};
  const run = d.run;
  let pending = false;
  let timer = null;
  function request() {
    if (!canRun()) {
      defer();
      return;
    }
    if (pending) return;
    pending = true;
    timer = setTimeout(() => {
      pending = false;
      timer = null;
      if (!canFire()) {
        defer();
        return;
      }
      run();
    }, 0);
  }
  function cancel() {
    if (timer) clearTimeout(timer);
    timer = null;
    pending = false;
  }
  return { request: request, cancel: cancel };
}

module.exports = { createRefreshGate };
