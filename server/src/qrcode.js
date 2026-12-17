const QRCode = require('qrcode');

function generateQrPng(text) {
  return QRCode.toBuffer(String(text), { type: 'png', margin: 1, width: 320 });
}

module.exports = { generateQrPng };