const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { diskState, LOW_DISK_MB } = require('../../server/src/disk.js');

test('diskState reads the storage root and only flags lowDisk when space is known', () => {
  assert.equal(LOW_DISK_MB, 10 * 1024);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-disk-'));
  try {
    const now = diskState(dir);
    assert.equal(typeof now.freeMb, 'number');
    assert.equal(now.lowDisk, now.freeMb >= 0 && now.freeMb < LOW_DISK_MB, 'flag matches the measured free space');
    const forced = diskState(dir, Number.MAX_SAFE_INTEGER);
    if (now.freeMb >= 0) assert.equal(forced.lowDisk, true, 'an impossible threshold proves the comparison path');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const missing = diskState('Z:\\definitely-not-a-drive');
  assert.equal(missing.freeMb, -1);
  assert.equal(missing.lowDisk, false, 'unknown free space must never block uploads');
});
