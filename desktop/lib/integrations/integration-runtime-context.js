'use strict';

const crypto = require('node:crypto');
const { clashRuleLines } = require('./generic-export-adapters');
const { availableSshProxyCommand, LOOPBACK_HOST } = require('./external-proxy-config');
const {
  createIntegrationBinding,
} = require('./integration-schema');
const {
  createProfileNetworkRules,
} = require('./profile-network-rules');
const {
  validateCampusAccountDocument,
  validateSchoolProfileDocument,
  validateWorkspaceScopeDocument,
} = require('../profiles/schema/school-profile-schema');

const EMPTY_DOMAIN_POLICY = Object.freeze({
  userExact: Object.freeze([]),
  userSubdomains: Object.freeze([]),
  customExact: Object.freeze([]),
  builtinSubdomains: Object.freeze([]),
  serverExact: Object.freeze([]),
});

function pacDigest(value) {
  if (typeof value !== 'string' || !value.includes('function FindProxyForURL') ||
      Buffer.byteLength(value, 'utf8') > 512 * 1024) {
    throw new TypeError('integration PAC source is invalid');
  }
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function validatedAccountAuthority(value) {
  const source = value && typeof value === 'object' && !Array.isArray(value) &&
      value.gatewayOrigin && typeof value.gatewayOrigin === 'object' &&
      typeof value.gatewayOrigin.origin === 'string'
    ? { ...value, gatewayOrigin: value.gatewayOrigin.origin }
    : value;
  return validateCampusAccountDocument(source);
}

function validateListenerSettings(settings) {
  if (typeof settings?.strictProxyAuth !== 'boolean' || !Number.isInteger(settings.port) ||
      settings.port < 1025 || settings.port > 65535) {
    throw Object.assign(new Error('invalid listener settings'), { code: 'INTEGRATION_LISTENER_UNAVAILABLE' });
  }
}

function validateIntegrationAuthority(authority, profileDocument, settings) {
  validateListenerSettings(settings);
  const profile = validateSchoolProfileDocument(profileDocument);
  const account = validatedAccountAuthority(authority?.account);
  const workspace = validateWorkspaceScopeDocument(authority?.workspaceState, { account });
  if (account.profileId !== profile.profileId || account.profileRevision !== profile.profileRevision ||
      account.gatewayOrigin.origin !== profile.gateway.origin.origin ||
      account.accountKey !== workspace.accountKey) {
    const error = new Error('integration runtime context is unavailable or incompatible');
    error.code = 'INTEGRATION_LISTENER_UNAVAILABLE';
    throw error;
  }
  return { profile, account, workspace };
}

// Only the helper reference can include local paths. No secret owner or PAC is needed.
function createNetworkGuideSnapshot({
  firstLaunch, authority, profileDocument, settings, domainPolicy, campusCidrs, listener, dnsMode, workspaceRoot,
  helperPath, credentialFile, privateStorageEffects,
}) {
  if (firstLaunch) validateListenerSettings(settings);
  else validateIntegrationAuthority(authority, profileDocument, settings);
  if (!domainPolicy || (firstLaunch ? authority !== null : authority.layout?.workspace?.root !== workspaceRoot)) {
    throw new Error('network guide context unavailable');
  }
  const rules = createProfileNetworkRules({ profileDocument, domainPolicy, campusCidrs });
  const ready = listener?.port === settings.port &&
    ['required', 'optional', 'none'].includes(listener.authentication) &&
    (listener.authentication === 'required') === settings.strictProxyAuth;
  return {
    schemaVersion: 1,
    listener: ready ? { protocol: 'SOCKS5', host: LOOPBACK_HOST, port: listener.port,
      authentication: listener.authentication } : null,
    dnsMode: ready && ['gateway', 'vpn_profile', 'gateway_profile', 'disabled', 'system_fallback'].includes(dnsMode)
      ? dnsMode : 'unknown',
    sshProxyCommand: ready && listener.authentication !== 'none'
      ? availableSshProxyCommand({ helperPath, credentialFile, profileId: rules.profileId, privateStorageEffects })
      : null,
    rules: clashRuleLines(rules, 'CAMPUS'),
    campusCidrs: rules.campusCidrs,
    unmatched: 'preserve-existing',
  };
}

function createIntegrationRuntimeContext({
  adapterId = 'clash_mihomo_yaml',
  authority,
  profileDocument,
  settings,
  userRules = [],
  domainPolicy = null,
  serverResources = [],
  campusCidrs = [],
  proxyCredential,
  pacSource,
  engineGeneration = null,
} = {}) {
  if (!['clash_mihomo_yaml', 'vscode_remote_ssh'].includes(adapterId)) {
    const error = new Error('integration adapter context is unavailable');
    error.code = 'INTEGRATION_ADAPTER_UNAVAILABLE';
    throw error;
  }
  const { profile, account, workspace } = validateIntegrationAuthority(authority, profileDocument, settings);
  if (!proxyCredential || typeof proxyCredential.reference !== 'function' ||
      typeof proxyCredential.withStrings !== 'function') {
    throw Object.assign(new Error('integration credentials unavailable'), { code: 'INTEGRATION_LISTENER_UNAVAILABLE' });
  }
  const networkRules = createProfileNetworkRules({
    profileDocument,
    domainPolicy: adapterId === 'clash_mihomo_yaml' ? domainPolicy : EMPTY_DOMAIN_POLICY,
    accountCampusDomains: adapterId === 'clash_mihomo_yaml' ? settings.routeDomains : [],
    userRules: adapterId === 'clash_mihomo_yaml' ? userRules : [],
    customResources: adapterId === 'clash_mihomo_yaml' ? settings.customResources : [],
    serverResources: adapterId === 'clash_mihomo_yaml' ? serverResources : [],
    campusCidrs: adapterId === 'clash_mihomo_yaml' ? campusCidrs : [],
  });
  const common = Object.freeze({
    profileId: profile.profileId,
    profileRevision: profile.profileRevision,
    profileCredentialBindingRevision: profile.profileCredentialBindingRevision,
    accountKey: account.accountKey,
    accountRevision: account.accountRevision,
    accountCredentialRevision: account.accountCredentialRevision,
    workspaceKey: workspace.workspaceKey,
    activeContextEpoch: workspace.activeContextEpoch,
    listenerKind: settings.strictProxyAuth
      ? 'socks5-authenticated'
      : 'socks5-optional-authentication',
    loopbackHost: '127.0.0.1',
    loopbackPort: settings.port,
    proxySecurityRevision: settings.proxySecurityVersion,
    credentialRef: proxyCredential.reference(),
    networkRulesDigest: networkRules.rulesDigest,
    pacDigest: adapterId === 'clash_mihomo_yaml'
      ? pacDigest(pacSource)
      : crypto.createHash('sha256').update(`vscode-remote-ssh:${profile.profileId}`, 'utf8').digest('hex'),
    engineGeneration,
  });
  return Object.freeze({
    networkRules,
    pacSource,
    port: settings.port,
    credential: proxyCredential,
    bindingFor(requestedAdapterId, recordRevision = 1) {
      if (requestedAdapterId !== adapterId) {
        const error = new Error('integration adapter context does not match');
        error.code = 'INTEGRATION_ADAPTER_UNAVAILABLE';
        throw error;
      }
      return createIntegrationBinding({
        ...common, adapterId: requestedAdapterId, adapterVersion: 1, recordRevision,
      });
    },
  });
}

module.exports = {
  createNetworkGuideSnapshot,
  createIntegrationRuntimeContext,
  integrationPacDigest: pacDigest,
  validateIntegrationAccountAuthority: validatedAccountAuthority,
};
