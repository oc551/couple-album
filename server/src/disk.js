const fs = require('fs');

// 磁盘水位：STORAGE_ROOT 所在盘剩余 <10GB 时只收压缩图，拒绝新原图补传（spec §8）
const LOW_DISK_MB = 10 * 1024;

function diskState(root, limitMb) {
  const limit = typeof limitMb === 'number' ? limitMb : LOW_DISK_MB;
  let bytes = -1;
  try {
    const st = fs.statfsSync(root || '.');
    bytes = Number(st.bavail) * Number(st.bsize);
  } catch (e) {
    bytes = -1;
  }
  const freeMb = bytes < 0 ? -1 : Math.floor(bytes / 1024 / 1024);
  // 读不到盘位（-1）时不拦截，避免误伤；只有确知低于阈值才算 lowDisk
  return { freeMb: freeMb, lowDisk: freeMb >= 0 && freeMb < limit };
}

module.exports = { diskState, LOW_DISK_MB };
