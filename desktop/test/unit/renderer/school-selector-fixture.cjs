'use strict';
const assert = require('node:assert/strict');
const { OTHER_PROFILE, create: createSchoolProfileSelector } = require('../../../renderer/features/school-selector/index.mjs');

const IDS = [
  'schoolProfileSelect', 'switchSchoolProfile', 'schoolProfileStatus',
  'customSchoolPanel', 'customSchoolName', 'customGatewayOrigin',
  'probeCustomGateway', 'cancelCustomGateway', 'customGatewayConfirmation',
  'customGatewaySummary', 'confirmCustomGateway', 'backCustomGateway',
  'schoolProfileError', 'brandLogo', 'brandFallback', 'brandTitle', 'brandSub',
  'titlebarText', 'connectSchoolName', 'gatewaySchoolName', 'gwName', 'settingsGateway',
  'schoolPicker', 'lgUser', 'lgPass', 'lgBtn', 'profileTrustBadge', 'settingsTrustBadge',
  'deleteSchoolProfile', 'workspaceCrest',
  'customGatewayLeafSha256',
  'gatewayTrustNotice', 'gatewayCertificateDetails', 'gatewayObservedFingerprint',
];

function element() {
  return {
    hidden: false,
    disabled: false,
    value: '',
    textContent: '',
    children: [],
    listeners: new Map(),
    addEventListener(name, listener) { this.listeners.set(name, listener); },
    removeEventListener(name, listener) { if (this.listeners.get(name) === listener) this.listeners.delete(name); },
    replaceChildren(...children) { this.children = children; },
  };
}

function view(profileId, { active = false, custom = false } = {}) {
  return {
    schemaVersion: 1,
    profileId,
    profileRevision: 1,
    evidenceClass: custom ? 'custom-local' : 'builtin-reviewed',
    schoolName: custom ? 'Example University' : 'HKUST(GZ)',
    shortName: custom ? 'Example' : 'HKUST(GZ)',
    bundledAssetKey: custom ? null : 'hkustgz-logo',
    normalizedGatewayOrigin: custom
      ? 'https://vpn.example.edu'
      : 'https://remote.hkust-gz.edu.cn',
    sanitizedCompatibility: custom ? 'candidate' : 'reviewed',
    unverified: custom,
    active,
    profileKey: 'must-not-cross',
  };
}

function fixture(overrides = {}) {
  const elements = new Map(IDS.map((id) => [id, element()]));
  const calls = [];
  let expiryCallback = null;
  let expirySchedules = 0;
  const scheduledCallbacks = [];
  const profiles = overrides.profiles || [
    view('hkustgz', { active: true }),
    view(`custom-${'a'.repeat(32)}`, { custom: true }),
  ];
  const api = {
    listSchoolProfiles: async () => ({
      ok: true,
      profiles,
      customGatewayEnabled: overrides.customGatewayEnabled !== false,
    }),
    probeCustomGateway: async (request) => {
      calls.push(['probe', request]);
      return overrides.probeResult || {
        ok: true,
        confirmation: {
          confirmationHandle: `confirmation-${'b'.repeat(32)}`,
          normalizedOrigin: 'https://vpn.example.edu',
          reportedVersion: 'M7.6.8R2',
          expiresAt: 1_800_000_010_000,
          unverified: true,
        },
      };
    },
    confirmCustomGateway: async (request) => {
      calls.push(['confirm', request]);
      return overrides.confirmResult || { ok: true, profileId: `custom-${'c'.repeat(32)}` };
    },
    cancelCustomGateway: async () => { calls.push(['cancel']); return { ok: true }; },
    switchSchoolProfile: async (request) => {
      calls.push(['switch', request]);
      return overrides.switchResult || { ok: true, relaunching: true };
    },
    deleteSchoolProfile: async (request) => {
      calls.push(['delete', request]);
      return overrides.deleteResult || { ok: true };
    },
  };
  const document = Object.assign(new EventTarget(), {
    title: '',
    getElementById: (id) => elements.get(id),
    createElement: () => element(),
  });
  const options = {
    api,
    document,
    translate: (key, vars = {}) => `${key}${vars.origin ? `:${vars.origin}:${vars.version}` : ''}`,
    now: () => 1_800_000_000_000,
    setTimeoutFn: (callback) => { expirySchedules += 1; expiryCallback = callback; scheduledCallbacks.push(callback); return { unref() {} }; },
    clearTimeoutFn: () => { expiryCallback = null; },
  };
  const feature = createSchoolProfileSelector(options);
  return {
    api, calls, document, elements, feature, options, scheduledCallbacks,
    expirySchedules: () => expirySchedules,
    expire() { assert.equal(typeof expiryCallback, 'function'); expiryCallback(); },
  };
}

module.exports = { fixture, view, create: createSchoolProfileSelector };
