const STARTUP_DEFER_MS = 300;

function scheduleAfterFirstFrame(fn, delay, timer) {
  const raw = Number(delay);
  const wait = Number.isFinite(raw) && raw >= 0 ? raw : STARTUP_DEFER_MS;
  const schedule = typeof timer === 'function' ? timer : setTimeout;
  return schedule(fn, wait);
}

module.exports = { scheduleAfterFirstFrame, STARTUP_DEFER_MS };
