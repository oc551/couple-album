const { createPageClock } = require('./frame.js');
const { createSpring, PRESETS } = require('./spring.js');
const { createInertia } = require('./inertia.js');
const { tiltFrame, identityFrame, DEPTHS } = require('./tilt.js');
const { resolveProfile, allows } = require('./profile.js');
const transform = require('./transform.js');

module.exports = {
  createPageClock,
  createSpring,
  createInertia,
  tiltFrame,
  identityFrame,
  resolveProfile,
  allows,
  PRESETS,
  DEPTHS,
  transform
};
