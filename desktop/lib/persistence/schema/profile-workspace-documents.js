'use strict';

const net = require('node:net');
const { validateCustomResourceDocument } = require('../../resources/schema/campus-resource-contract');
const {
  normalizeGatewayOrigin,
  validateOpaqueKey,
  validateProfileId,
  validateProtocolFamily,
} = require('../../profiles/schema/school-profile-schema');

const PROFILE_WORKSPACE_DOCUMENT_VERSION = 1;

function plainObject(value, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.getPrototypeOf(value) !== Object.prototype) {
    throw new TypeError(`${name} must be a plain object`);
  }
  return value;
}

// Object.keys returns distinct enumerable string keys. Check the count before
// testing membership in the small, fixed schemas, without sorting untrusted keys.
function exactKeys(value, keys, name, mismatch = 'has an invalid schema') {
  const source = plainObject(value, name);
  const actual = Object.keys(source);
  const expected = [...keys];
  if (actual.length !== expected.length || actual.some((key) => !expected.includes(key))) {
    throw new TypeError(`${name} ${mismatch}`);
  }
  return source;
}

function positive(value, name) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive safe integer`);
  }
  return value;
}

// The VPN envelope and the rollback record each check their complete key set
// before projecting the same six fields in canonical order.
function normalizeCredentialBindingFields(source) {
  return {
    profileId: validateProfileId(source.profileId),
    profileCredentialBindingRevision: positive(
      source.profileCredentialBindingRevision,
      'profileCredentialBindingRevision',
    ),
    accountKey: validateOpaqueKey(source.accountKey, 'accountKey'),
    accountCredentialRevision: positive(
      source.accountCredentialRevision,
      'accountCredentialRevision',
    ),
    gatewayOrigin: normalizeGatewayOrigin(source.gatewayOrigin).origin,
    protocolFamily: validateProtocolFamily(source.protocolFamily),
  };
}

function sameReceipt(left, right) {
  return left.present === right.present && left.bytes === right.bytes && left.sha256 === right.sha256;
}

// Bindings and state documents have already been projected into canonical field order.
function sameDocument(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function boolean(value, name) {
  if (typeof value !== 'boolean') throw new TypeError(`${name} must be boolean`);
  return value;
}

function documentVersion(value, name) {
  if (value !== PROFILE_WORKSPACE_DOCUMENT_VERSION) {
    throw new TypeError(`${name} schema version is unsupported`);
  }
  return PROFILE_WORKSPACE_DOCUMENT_VERSION;
}

// Credential and migration checks need neither settings storage nor PAC.
// Resolve each module once when a document first needs its rules.
let settingsStore;
let routePolicy;

function settingsRules() {
  if (!settingsStore) settingsStore = require('../settings/settings-store');
  return settingsStore;
}

function validateGlobalSettingsDocument(value) {
  const {
    DEFAULT_BROWSER_NEW_TAB_URL,
    PROXY_SECURITY_VERSION,
    isValidPort,
    normalizeBrowserNewTabUrl,
    parseSkippedUpdateVersion,
  } = settingsRules();
  const input = plainObject(value, 'global settings');
  const legacyKeys = [
    'schemaVersion', 'activeProfileKey', 'activeAccountKey', 'port', 'strictProxyAuth',
    'proxySecurityVersion', 'proxyAuthMigrationPending', 'closeAction', 'language',
    'startAtLogin',
  ];
  const source = exactKeys({ browserNewTabUrl: DEFAULT_BROWSER_NEW_TAB_URL,
    underlaySourceAddress: '', updateReminders: true, skippedUpdateVersion: '', ...input },
    [...legacyKeys, 'browserNewTabUrl', 'underlaySourceAddress', 'updateReminders', 'skippedUpdateVersion'], 'global settings');
  if (!isValidPort(source.port) || source.proxySecurityVersion !== PROXY_SECURITY_VERSION ||
      !['ask', 'minimize', 'quit'].includes(source.closeAction) ||
      !['auto', 'zh', 'en'].includes(source.language) ||
      source.browserNewTabUrl !== normalizeBrowserNewTabUrl(source.browserNewTabUrl)) {
    throw new TypeError('global settings contain an unsupported value');
  }
  if (source.underlaySourceAddress !== '' && !net.isIP(source.underlaySourceAddress)) {
    throw new TypeError('global underlay source address is invalid');
  }
  const strictProxyAuth = boolean(source.strictProxyAuth, 'strictProxyAuth');
  const proxyAuthMigrationPending = boolean(
    source.proxyAuthMigrationPending,
    'proxyAuthMigrationPending',
  );
  if (strictProxyAuth && proxyAuthMigrationPending) {
    throw new TypeError('strict proxy authentication cannot have a pending compatibility decision');
  }
  return Object.freeze({
    schemaVersion: documentVersion(source.schemaVersion, 'global settings'),
    activeProfileKey: validateOpaqueKey(source.activeProfileKey, 'activeProfileKey'),
    activeAccountKey: validateOpaqueKey(source.activeAccountKey, 'activeAccountKey'),
    port: source.port,
    strictProxyAuth,
    proxySecurityVersion: PROXY_SECURITY_VERSION,
    proxyAuthMigrationPending,
    closeAction: source.closeAction,
    language: source.language,
    browserNewTabUrl: source.browserNewTabUrl,
    underlaySourceAddress: source.underlaySourceAddress,
    startAtLogin: boolean(source.startAtLogin, 'startAtLogin'),
    updateReminders: boolean(source.updateReminders, 'updateReminders'),
    skippedUpdateVersion: parseSkippedUpdateVersion(source.skippedUpdateVersion),
  });
}

function validateGlobalUpdateStateDocument(value) {
  const source = exactKeys(value, ['schemaVersion', 'checkedAt'], 'global update state');
  if (!Number.isSafeInteger(source.checkedAt) || source.checkedAt < 0) {
    throw new TypeError('global update timestamp is invalid');
  }
  return Object.freeze({
    schemaVersion: documentVersion(source.schemaVersion, 'global update state'),
    checkedAt: source.checkedAt,
  });
}

// Keep default settings readable by pre-reminder clients. Every global writer
// uses this projection; read-time defaults must never become implicit opt-ins
// to an on-disk schema extension during a timestamp or school-switch save.
function globalSettingsForStorage(value) {
  const { updateReminders, skippedUpdateVersion, ...document } = validateGlobalSettingsDocument(value);
  if (updateReminders !== true) document.updateReminders = updateReminders;
  if (skippedUpdateVersion !== '') document.skippedUpdateVersion = skippedUpdateVersion;
  return Object.freeze(document);
}

function validateProfileSettingsDocument(value) {
  const source = exactKeys(value, [
    'schemaVersion', 'profileId', 'profileRevision', 'primaryAccountKey',
  ], 'profile settings');
  return Object.freeze({
    schemaVersion: documentVersion(source.schemaVersion, 'profile settings'),
    profileId: validateProfileId(source.profileId),
    profileRevision: positive(source.profileRevision, 'profileRevision'),
    primaryAccountKey: validateOpaqueKey(source.primaryAccountKey, 'primaryAccountKey'),
  });
}

function validateProfileStateDocument(value) {
  const source = exactKeys(value, [
    'schemaVersion', 'migrationId', 'profileId', 'profileRevision',
    'profileCredentialBindingRevision', 'gatewayOrigin', 'protocolFamily',
  ], 'profile state');
  return Object.freeze({
    schemaVersion: documentVersion(source.schemaVersion, 'profile state'),
    migrationId: validateOpaqueKey(source.migrationId, 'migrationId'),
    profileId: validateProfileId(source.profileId),
    profileRevision: positive(source.profileRevision, 'profileRevision'),
    profileCredentialBindingRevision: positive(
      source.profileCredentialBindingRevision,
      'profileCredentialBindingRevision',
    ),
    gatewayOrigin: normalizeGatewayOrigin(source.gatewayOrigin).origin,
    protocolFamily: validateProtocolFamily(source.protocolFamily),
  });
}

function validateWorkspaceSettingsDocument(value) {
  if (!routePolicy) routePolicy = require('../../routing/policy/campus-route');
  const source = exactKeys(value, [
    'schemaVersion', 'autoReconnect', 'maxAttempts', 'autoConnect', 'routeDomains',
  ], 'workspace settings');
  if (!Number.isSafeInteger(source.maxAttempts) || source.maxAttempts < 0 ||
      source.maxAttempts > 10 || !Array.isArray(source.routeDomains) ||
      source.routeDomains.length > 64) {
    throw new TypeError('workspace settings contain an unsupported value');
  }
  const routeDomains = routePolicy.normalizeRouteDomains(source.routeDomains, []);
  if (routeDomains.length !== source.routeDomains.length ||
      routeDomains.some((domain, index) => domain !== source.routeDomains[index])) {
    throw new TypeError('workspace route domains are not canonical');
  }
  return Object.freeze({
    schemaVersion: documentVersion(source.schemaVersion, 'workspace settings'),
    autoReconnect: boolean(source.autoReconnect, 'autoReconnect'),
    maxAttempts: source.maxAttempts,
    autoConnect: boolean(source.autoConnect, 'autoConnect'),
    routeDomains: Object.freeze(routeDomains),
  });
}

function validateLocalResourcesDocument(value) {
  const { normalizeHiddenBuiltinResourceIds } = settingsRules();
  const input = plainObject(value, 'local resources');
  const legacy = Object.keys(input).sort().join(',') === 'resources,schemaVersion';
  const source = legacy
    ? { ...input, hiddenBuiltinResourceIds: [] }
    : exactKeys(
      input,
      ['schemaVersion', 'resources', 'hiddenBuiltinResourceIds'],
      'local resources',
    );
  const resources = validateCustomResourceDocument(source.resources).map((resource) => Object.freeze({
    id: resource.id,
    name: resource.name,
    description: resource.description,
    url: resource.url,
    route: resource.route,
    category: resource.category,
    keywords: resource.keywords,
    ...(resource.favoriteOnly === true ? { favoriteOnly: true } : {}),
  }));
  const hiddenBuiltinResourceIds = normalizeHiddenBuiltinResourceIds(
    source.hiddenBuiltinResourceIds,
  );
  if (!Array.isArray(source.hiddenBuiltinResourceIds) ||
      hiddenBuiltinResourceIds.length !== source.hiddenBuiltinResourceIds.length ||
      hiddenBuiltinResourceIds.some((id, index) => id !== source.hiddenBuiltinResourceIds[index])) {
    throw new TypeError('hidden builtin resource IDs are not canonical');
  }
  return Object.freeze({
    schemaVersion: documentVersion(source.schemaVersion, 'local resources'),
    resources: Object.freeze(resources),
    hiddenBuiltinResourceIds: Object.freeze(hiddenBuiltinResourceIds),
  });
}

module.exports = {
  PROFILE_WORKSPACE_DOCUMENT_VERSION,
  exactKeys,
  globalSettingsForStorage,
  normalizeCredentialBindingFields,
  plainObject,
  positive,
  sameDocument,
  sameReceipt,
  validateGlobalSettingsDocument,
  validateGlobalUpdateStateDocument,
  validateLocalResourcesDocument,
  validateProfileSettingsDocument,
  validateProfileStateDocument,
  validateWorkspaceSettingsDocument,
};
