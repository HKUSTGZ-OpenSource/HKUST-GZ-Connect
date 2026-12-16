'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { protectWindowsFileOwnerOnly, verifyWindowsFileOwnerOnly } =
  require('../../../../lib/platform/storage/windows-private-file');
const desktopRoot = path.resolve(__dirname, '..', '..', '..', '..');
const {
  createProfileAccountWorkspaceLayout,
} = require('../../../../lib/persistence/paths/profile-workspace-layout');

const PROFILE_KEY = `profile-${'11'.repeat(16)}`;
const ACCOUNT_KEY = `account-${'22'.repeat(16)}`;
const WORKSPACE_KEY = `workspace-${'33'.repeat(16)}`;

function profile() {
  return JSON.parse(fs.readFileSync(
    path.join(desktopRoot, 'assets', 'profiles', 'hkustgz', 'school-profile.json'),
    'utf8',
  ));
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, `${JSON.stringify(value)}\n`, { mode: 0o600 });
  // Only synthetic fixture files: POSIX mode does not establish a Windows private ACL.
  if (process.platform === 'win32') {
    assert.equal(protectWindowsFileOwnerOnly(file), true);
    assert.equal(verifyWindowsFileOwnerOnly(file), true);
  }
}

function createStoreWorkspace(t, prefix) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(userData, { recursive: true, force: true }));
  const layout = createProfileAccountWorkspaceLayout({
    userData,
    profileKey: PROFILE_KEY,
    accountKey: ACCOUNT_KEY,
    workspaceKey: WORKSPACE_KEY,
    adoptLegacyHkustBrowserPartition: true,
  });
  writeJson(layout.global.settings, {
    schemaVersion: 1,
    activeProfileKey: PROFILE_KEY,
    activeAccountKey: ACCOUNT_KEY,
    port: 6180,
    strictProxyAuth: true,
    proxySecurityVersion: 3,
    proxyAuthMigrationPending: false,
    closeAction: 'ask',
    language: 'zh',
    startAtLogin: false,
  });
  writeJson(layout.global.updateState, { schemaVersion: 1, checkedAt: 0 });
  writeJson(layout.profile.settings, {
    schemaVersion: 1,
    profileId: 'hkustgz',
    profileRevision: 1,
    primaryAccountKey: ACCOUNT_KEY,
  });
  writeJson(layout.profile.state, {
    schemaVersion: 1,
    migrationId: `migration-${'44'.repeat(16)}`,
    profileId: 'hkustgz',
    profileRevision: 1,
    profileCredentialBindingRevision: 1,
    gatewayOrigin: 'https://remote.hkust-gz.edu.cn',
    protocolFamily: 'easyconnect-password-modern-l3-v1',
  });
  writeJson(layout.account.document, {
    schemaVersion: 1,
    accountKey: ACCOUNT_KEY,
    accountRevision: 1,
    accountCredentialRevision: 1,
    role: 'primary',
    state: 'enabled',
    profileId: 'hkustgz',
    profileRevision: 1,
    gatewayOrigin: 'https://remote.hkust-gz.edu.cn',
    protocolFamily: 'easyconnect-password-modern-l3-v1',
    workspaceKey: WORKSPACE_KEY,
    activeCredentialVersion: null,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
  });
  writeJson(layout.workspace.settings, {
    schemaVersion: 1,
    autoReconnect: true,
    maxAttempts: 3,
    autoConnect: false,
    routeDomains: ['hkust-gz.edu.cn'],
  });
  writeJson(layout.workspace.state, {
    schemaVersion: 1,
    profileId: 'hkustgz',
    profileRevision: 1,
    accountKey: ACCOUNT_KEY,
    accountRevision: 1,
    workspaceKey: WORKSPACE_KEY,
    activeContextEpoch: 1,
  });
  writeJson(layout.workspace.localResources, { schemaVersion: 1, resources: [] });
  return { userData, layout };
}

module.exports = { createStoreWorkspace, profile, writeJson };
