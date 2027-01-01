'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const { createStoreWorkspace, profile } = require('../support/profile-workspace-store-fixture');
const { loadActiveProfileWorkspaceAuthority } = require('../../../../lib/persistence/runtime/profile-workspace-runtime-authority');
const { projectRuntimeSettings } = require('../../../../lib/persistence/settings/profile-workspace-settings-bundle');
const { ProfileWorkspaceSettingsStore } = require('../../../../lib/persistence/settings/profile-workspace-settings-store');

// Exact historical reader from v2.2.1 (16e4f695d4a7ba0ebe99626211ca7e0c11d16673).
// Kept as fixture text: it is neither a packaged module nor another production policy.
function previousReader() {
  const source = fs.readFileSync(path.resolve(__dirname,
    '../../../../e2e/fixtures/2.2.1-profile-workspace-documents.js.txt'));
  assert.equal(createHash('sha256').update(source).digest('hex'),
    '481efb09aee8d59a07ff502e8015c92404fcef93c6df6cf3149ce430f0a7893b');
  const filename = require.resolve('../../../../lib/persistence/schema/profile-workspace-documents');
  const historical = new Module(filename, module);
  historical.filename = filename;
  historical.paths = Module._nodeModulePaths(path.dirname(filename));
  historical._compile(source.toString('utf8'), filename);
  return historical.exports.validateGlobalSettingsDocument;
}

function fixture(t) {
  const value = createStoreWorkspace(t, 'update-reminder-upgrade-');
  const loadAuthority = () => loadActiveProfileWorkspaceAuthority({ userData: value.userData, profile: profile() });
  return { ...value, loadAuthority, store: new ProfileWorkspaceSettingsStore({ loadAuthority }) };
}

test('2.2.1 settings upgrade reads without rewriting then saves and reloads reminder preferences', t => {
  const value = fixture(t), oldReader = previousReader();
  const before = fs.readFileSync(value.layout.global.settings);
  const oldDocument = JSON.parse(before);
  assert.doesNotThrow(() => oldReader(oldDocument));
  const initial = projectRuntimeSettings(value.loadAuthority());
  assert.equal(initial.updateReminders, true);
  assert.equal(initial.skippedUpdateVersion, '');
  assert.deepEqual(fs.readFileSync(value.layout.global.settings), before, 'reading does not migrate files');
  const accountBefore = fs.readFileSync(value.layout.account.document);
  value.store.save({ ...initial, updateReminders: false, skippedUpdateVersion: '2.2.3' });
  assert.equal(fs.existsSync(value.layout.global.settingsTransaction), false);
  const saved = JSON.parse(fs.readFileSync(value.layout.global.settings));
  assert.equal(saved.schemaVersion, 1);
  assert.equal(saved.activeProfileKey, oldDocument.activeProfileKey);
  assert.equal(saved.activeAccountKey, oldDocument.activeAccountKey);
  assert.deepEqual(fs.readFileSync(value.layout.account.document), accountBefore);
  assert.throws(() => oldReader(saved), { name: 'TypeError', message: 'global settings has an invalid schema' });

  const restarted = JSON.parse(execFileSync(process.execPath, ['-e', `
    const {loadActiveProfileWorkspaceAuthority}=require(process.argv[1]);
    const {projectRuntimeSettings}=require(process.argv[2]);
    process.stdout.write(JSON.stringify(projectRuntimeSettings(loadActiveProfileWorkspaceAuthority({
      userData:process.argv[3],profile:JSON.parse(process.argv[4])}))));
  `, require.resolve('../../../../lib/persistence/runtime/profile-workspace-runtime-authority'),
  require.resolve('../../../../lib/persistence/settings/profile-workspace-settings-bundle'),
  value.userData, JSON.stringify(profile())], { encoding: 'utf8' }));
  assert.equal(restarted.updateReminders, false);
  assert.equal(restarted.skippedUpdateVersion, '2.2.3');
  assert.equal(restarted.port, initial.port);
  assert.deepEqual(restarted.routeDomains, initial.routeDomains);
  value.store.save({ ...restarted, updateReminders: true, skippedUpdateVersion: '' });
  const restored = JSON.parse(fs.readFileSync(value.layout.global.settings));
  assert.equal(Object.hasOwn(restored, 'updateReminders'), false);
  assert.equal(Object.hasOwn(restored, 'skippedUpdateVersion'), false);
  assert.doesNotThrow(() => oldReader(restored), 'restoring defaults removes the extension');
});

test('a successful timestamp-only save remains readable by the published 2.2.1 reader', t => {
  const value = fixture(t), oldReader = previousReader();
  const initial = projectRuntimeSettings(value.loadAuthority());
  value.store.save({ ...initial, updateCheckedAt: 1_800_000_000_000 });
  const saved = JSON.parse(fs.readFileSync(value.layout.global.settings));
  assert.equal(Object.hasOwn(saved, 'updateReminders'), false);
  assert.equal(Object.hasOwn(saved, 'skippedUpdateVersion'), false);
  assert.doesNotThrow(() => oldReader(saved));
  assert.equal(value.loadAuthority().globalUpdateState.checkedAt, 1_800_000_000_000);
});
