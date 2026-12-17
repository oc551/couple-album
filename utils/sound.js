function createSound(deps) {
  const d = deps || {};
  if (!d.theme || typeof d.theme.sfxUrl !== 'function' || typeof d.createAudio !== 'function') {
    throw new Error('createSound requires theme.sfxUrl and createAudio');
  }
  const theme = d.theme;
  const createAudio = d.createAudio;
  // 未注入 onError 时把失败抛回调用方：默认空函数会把播放失败变成静默吞错。
  const onError = typeof d.onError === 'function' ? d.onError : function (e) { throw e; };
  const contexts = {};
  return {
    play(name, enabled) {
      if (enabled === false) return;
      try {
        if (!contexts[name]) {
          contexts[name] = createAudio();
          contexts[name].src = theme.sfxUrl(name);
          contexts[name].volume = 0.6;
        }
        const ctx = contexts[name];
        ctx.stop();
        ctx.play();
      } catch (e) { onError(e); }
    }
  };
}

let mpSound = null;

function play(name, enabled) {
  if (!mpSound) {
    const mp = require('./platform/mp.js');
    mpSound = createSound(mp.soundDeps());
  }
  mpSound.play(name, enabled);
}

module.exports = { createSound, play };