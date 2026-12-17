const crypto = require('crypto');

function id(prefix) {
  return prefix + '-' + crypto.randomBytes(8).toString('hex');
}

module.exports = { id };