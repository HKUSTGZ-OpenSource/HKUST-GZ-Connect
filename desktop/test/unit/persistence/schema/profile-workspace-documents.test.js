'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const {
  exactKeys,
  validateGlobalSettingsDocument,
  validateGlobalUpdateStateDocument,
  validateProfileSettingsDocument,
  validateProfileStateDocument,
  validateWorkspaceSettingsDocument,
} = require('../../../../lib/persistence/schema/profile-workspace-documents');

const PROFILE_KEY = `profile-${'11'.repeat(16)}`;
const ACCOUNT_KEY = `account-${'22'.repeat(16)}`;

test('credential and journal schemas load without initializing settings storage or PAC', () => {
  // Probe a fresh module cache regardless of test discovery order.
  execFileSync(process.execPath, [
    '-r', require.resolve('../../../../lib/persistence/credentials/vpn-credential-envelope'),
    '-r', require.resolve('../../../../lib/persistence/credentials/profile-workspace-credential-transaction'),
    '-r', require.resolve('../../../../lib/persistence/migration/legacy-hkust/legacy-credential-rollback-state'),
    '-r', require.resolve('../../../../lib/persistence/migration/legacy-hkust/profile-workspace-migration-journal'),
    '-e', 'for (const file of process.argv.slice(1)) if (require.cache[file]) throw new Error(file);',
    require.resolve('../../../../lib/persistence/settings/settings-store'),
    require.resolve('../../../../lib/routing/pac/pac'),
  ]);
});

test('runtime storage documents are exact canonical and immutable', () => {
  const global = validateGlobalSettingsDocument({
    schemaVersion: 1,
    activeProfileKey: PROFILE_KEY,
    activeAccountKey: ACCOUNT_KEY,
    port: 6180,
    strictProxyAuth: true,
    proxySecurityVersion: 3,
    proxyAuthMigrationPending: false,
    closeAction: 'minimize',
    language: 'en',
    startAtLogin: true,
  });
  const update = validateGlobalUpdateStateDocument({ schemaVersion: 1, checkedAt: 0 });
  const profile = validateProfileSettingsDocument({
    schemaVersion: 1,
    profileId: 'hkustgz',
    profileRevision: 1,
    primaryAccountKey: ACCOUNT_KEY,
  });
  const state = validateProfileStateDocument({
    schemaVersion: 1,
    migrationId: `migration-${'33'.repeat(16)}`,
    profileId: 'hkustgz',
    profileRevision: 1,
    profileCredentialBindingRevision: 1,
    gatewayOrigin: 'https://remote.hkust-gz.edu.cn',
    protocolFamily: 'easyconnect-password-modern-l3-v1',
  });
  const workspace = validateWorkspaceSettingsDocument({
    schemaVersion: 1,
    autoReconnect: true,
    maxAttempts: 3,
    autoConnect: false,
    routeDomains: ['hkust-gz.edu.cn', 'hkust.edu.hk'],
  });
  for (const document of [global, update, profile, state, workspace]) {
    assert.equal(Object.isFrozen(document), true);
  }
  assert.equal(Object.isFrozen(workspace.routeDomains), true);
  assert.equal(state.gatewayOrigin, 'https://remote.hkust-gz.edu.cn');
  assert.deepEqual(validateWorkspaceSettingsDocument({
    schemaVersion: 1,
    autoReconnect: true,
    maxAttempts: 3,
    autoConnect: false,
    routeDomains: [],
  }).routeDomains, [], 'an unreviewed custom Profile starts without invented campus domains');
});

test('runtime storage documents reject drift instead of normalizing it silently', () => {
  const global = {
    schemaVersion: 1,
    activeProfileKey: PROFILE_KEY,
    activeAccountKey: ACCOUNT_KEY,
    port: 6180,
    strictProxyAuth: false,
    proxySecurityVersion: 3,
    proxyAuthMigrationPending: true,
    closeAction: 'ask',
    language: 'auto',
    startAtLogin: false,
  };
  assert.throws(() => validateGlobalSettingsDocument({ ...global, extra: true }), /schema/u);
  assert.throws(() => validateGlobalSettingsDocument({
    ...global,
    strictProxyAuth: true,
  }), /pending/u);
  assert.throws(() => validateGlobalUpdateStateDocument({
    schemaVersion: 1,
    checkedAt: -1,
  }), /timestamp/u);
  assert.throws(() => validateWorkspaceSettingsDocument({
    schemaVersion: 1,
    autoReconnect: true,
    maxAttempts: 3,
    autoConnect: true,
    routeDomains: ['*.HKUST-GZ.EDU.CN'],
  }), /canonical/u);
});

test('document keys are exact enumerable JSON fields on ordinary objects', () => {
  const valid = { checkedAt: 0, schemaVersion: 1 };
  for (const value of [null, [], 'text', Object.create(null), Object.create(valid),
    Object.assign(Object.create({}), valid)]) {
    assert.throws(() => validateGlobalUpdateStateDocument(value), {
      name: 'TypeError', message: 'global update state must be a plain object',
    });
  }
  for (const value of [{ schemaVersion: 1 }, { ...valid, extra: null },
    { schemaVersion: 1, ['__proto__']: 0 },
    Object.defineProperty({ ...valid }, 'checkedAt', { enumerable: false })]) {
    assert.throws(() => validateGlobalUpdateStateDocument(value), {
      name: 'TypeError', message: 'global update state has an invalid schema',
    });
  }
  const input = { ...valid, [Symbol('metadata')]: true };
  Object.defineProperty(input, 'hidden', { get() { assert.fail('must not read metadata'); } });
  assert.deepEqual(validateGlobalUpdateStateDocument(Object.freeze(input)), valid);
});

test('profile revisions require positive safe integers without numeric coercion', () => {
  const profile = { schemaVersion: 1, profileId: 'hkustgz', primaryAccountKey: ACCOUNT_KEY };
  for (const profileRevision of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '1', 1n]) {
    assert.throws(() => validateProfileSettingsDocument({ ...profile, profileRevision }), {
      name: 'TypeError', message: 'profileRevision must be a positive safe integer',
    });
  }
  const max = { ...profile, profileRevision: Number.MAX_SAFE_INTEGER };
  assert.deepEqual(validateProfileSettingsDocument(max), max);
});

test('schema keys keep their declared order and duplicate fields cannot stand in for missing ones', () => {
  const source = Object.freeze({ present: false, bytes: 0, sha256: null });
  const keys = Object.freeze(['sha256', 'present', 'bytes']);
  assert.equal(exactKeys(source, keys, 'receipt'), source);
  assert.equal(exactKeys(source, new Set(keys), 'receipt'), source);
  assert.throws(() => exactKeys(source, ['present', 'bytes', 'bytes'], 'receipt'), {
    name: 'TypeError', message: 'receipt has an invalid schema',
  });
});
