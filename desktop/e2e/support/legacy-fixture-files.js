'use strict';

const assert = require('node:assert/strict');
const {
  protectWindowsFileOwnerOnly,
  verifyWindowsFileOwnerOnly,
} = require('../../lib/platform/storage/windows-private-file');

// Only for files just created in a disposable E2E profile. Elevated Windows
// processes may otherwise create them with Administrators as the owner.
function protectNewLegacyFiles(...files) {
  if (process.platform !== 'win32') return;
  for (const file of files) {
    assert.equal(protectWindowsFileOwnerOnly(file), true, 'protect synthetic legacy input');
    assert.equal(verifyWindowsFileOwnerOnly(file), true, 'verify synthetic legacy input');
  }
}

module.exports = { protectNewLegacyFiles };
