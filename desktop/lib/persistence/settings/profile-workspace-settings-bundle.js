'use strict';

const { isDeepStrictEqual } = require('node:util');
const { parseCredentialField } = require('./settings-update');
const { DEFAULTS, normalizeSettings } = require('./settings-store');
const {
  globalSettingsForStorage,
  plainObject,
  validateGlobalSettingsDocument,
  validateGlobalUpdateStateDocument,
  validateLocalResourcesDocument,
  validateWorkspaceSettingsDocument,
} = require('../schema/profile-workspace-documents');

const LEGACY_SETTINGS_KEYS = Object.freeze(Object.keys(DEFAULTS).sort());

function profileRouteDomains(authority) {
  return Array.isArray(authority?.profile?.browser?.campusDomains)
    ? authority.profile.browser.campusDomains
    : DEFAULTS.routeDomains;
}

function exactLegacySettings(value, defaultRouteDomains) {
  const source = plainObject(value, 'runtime settings projection');
  const compatibilitySource = { updateReminders: DEFAULTS.updateReminders,
    skippedUpdateVersion: DEFAULTS.skippedUpdateVersion, ...source,
    browserNewTabUrl: source.browserNewTabUrl ?? DEFAULTS.browserNewTabUrl };
  const keys = Object.keys(compatibilitySource).sort();
  if (keys.length !== LEGACY_SETTINGS_KEYS.length ||
      keys.some((key, index) => key !== LEGACY_SETTINGS_KEYS[index])) {
    throw new TypeError('runtime settings projection has an invalid schema');
  }
  const normalized = normalizeSettings(compatibilitySource, { defaultRouteDomains });
  if (!isDeepStrictEqual(compatibilitySource, normalized)) {
    throw new TypeError('runtime settings projection is not canonical');
  }
  if (source.username.length > 256) {
    throw new TypeError('runtime account label is too long');
  }
  parseCredentialField(source.username, 'account');
  return normalized;
}

function validateAuthority(value) {
  const authority = plainObject(value, 'active workspace authority');
  for (const key of [
    'globalSettings', 'globalUpdateState', 'workspaceSettings', 'localResources',
  ]) {
    if (!authority[key]) throw new TypeError(`active workspace authority lacks ${key}`);
  }
  return authority;
}

function projectRuntimeSettings(authorityValue, { accountLabel = '' } = {}) {
  const authority = validateAuthority(authorityValue);
  const global = validateGlobalSettingsDocument(authority.globalSettings);
  const update = validateGlobalUpdateStateDocument(authority.globalUpdateState);
  const workspace = validateWorkspaceSettingsDocument(authority.workspaceSettings);
  const local = validateLocalResourcesDocument(authority.localResources);
  const username = parseCredentialField(accountLabel, 'account');
  if (username.length > 256) throw new TypeError('runtime account label is too long');
  return Object.freeze(normalizeSettings({
    username,
    port: global.port,
    autoReconnect: workspace.autoReconnect,
    maxAttempts: workspace.maxAttempts,
    startAtLogin: global.startAtLogin,
    autoConnect: workspace.autoConnect,
    strictProxyAuth: global.strictProxyAuth,
    proxySecurityVersion: global.proxySecurityVersion,
    proxyAuthMigrationPending: global.proxyAuthMigrationPending,
    closeAction: global.closeAction,
    language: global.language,
    browserNewTabUrl: global.browserNewTabUrl,
    underlaySourceAddress: global.underlaySourceAddress,
    updateCheckedAt: update.checkedAt,
    updateReminders: global.updateReminders,
    skippedUpdateVersion: global.skippedUpdateVersion,
    routeDomains: workspace.routeDomains,
    customResources: local.resources,
    hiddenBuiltinResourceIds: local.hiddenBuiltinResourceIds,
  }, { defaultRouteDomains: profileRouteDomains(authority) }));
}

function splitRuntimeSettings(authorityValue, settingsValue) {
  const authority = validateAuthority(authorityValue);
  const settings = exactLegacySettings(settingsValue, profileRouteDomains(authority));
  return Object.freeze({
    globalSettings: globalSettingsForStorage({
      ...authority.globalSettings,
      port: settings.port,
      strictProxyAuth: settings.strictProxyAuth,
      proxySecurityVersion: settings.proxySecurityVersion,
      proxyAuthMigrationPending: settings.proxyAuthMigrationPending,
      closeAction: settings.closeAction,
      language: settings.language,
      browserNewTabUrl: settings.browserNewTabUrl,
      underlaySourceAddress: settings.underlaySourceAddress,
      startAtLogin: settings.startAtLogin,
      updateReminders: settings.updateReminders,
      skippedUpdateVersion: settings.skippedUpdateVersion,
    }),
    globalUpdateState: validateGlobalUpdateStateDocument({
      schemaVersion: 1,
      checkedAt: settings.updateCheckedAt,
    }),
    workspaceSettings: validateWorkspaceSettingsDocument({
      schemaVersion: 1,
      autoReconnect: settings.autoReconnect,
      maxAttempts: settings.maxAttempts,
      autoConnect: settings.autoConnect,
      routeDomains: settings.routeDomains,
    }),
    localResources: validateLocalResourcesDocument({
      schemaVersion: 1,
      resources: settings.customResources,
      hiddenBuiltinResourceIds: settings.hiddenBuiltinResourceIds,
    }),
  });
}

module.exports = {
  LEGACY_SETTINGS_KEYS,
  projectRuntimeSettings,
  splitRuntimeSettings,
};
