const backgrounds = require('./backgrounds/manifest.js');

const tokens = {
  bg: '#F3EFF7',
  bgDeep: '#B9AECB',
  surface: '#FFFDFB',
  veil: 'rgba(255,253,251,0.82)',
  ink: '#3A3140',
  inkSoft: '#6E6478',
  accent: '#F2A7C3',
  accentDeep: '#B8447C',
  lace: '#241F26',
  lav: '#8F7FA8',
  success: '#7FBF8E',
  warn: '#E8B04B',
  danger: '#D9534F',
  info: '#7A9CC6',
  accentInk: '#A83A6C',
  dangerInk: '#C93F3B',
  lavInk: '#7A6A94',
  accentSoft: '#FBE6EF',
  lavSoft: '#F1EBF7',
  dangerSoft: '#FDECEA',
  goldSoft: '#FFF1D6',
  fieldBg: '#FFFDFB',
  warnInk: '#5A4310',
  lavMuted: '#9A8AA8',
  modeIdle: '#EFE7F5',
  modeActive: '#6E2F52'
};

function bgUrl(id) {
  const hit = backgrounds.find((b) => b.id === id) || backgrounds[0];
  return '/theme/starry/backgrounds/' + hit.file;
}

function bgPreviewUrl(id) {
  const hit = backgrounds.find((b) => b.id === id) || backgrounds[0];
  return '/theme/starry/backgrounds/' + (hit.preview || hit.file);
}

function sfxUrl(name) {
  return '/theme/starry/sfx/' + name + '.wav';
}

module.exports = { backgrounds, tokens, bgUrl, bgPreviewUrl, sfxUrl };