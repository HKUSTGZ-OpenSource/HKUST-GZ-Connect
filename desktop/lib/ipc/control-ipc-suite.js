'use strict';

const { registerControlDataIpc } = require('./control-data-ipc');
const { registerCoreControlIpc } = require('./core-control-ipc');
const { registerSettingsCredentialIpc } = require('./settings-credential-ipc');
const { createControlStateSnapshot } = require('./control-state-snapshot');
const { registerTrustedIpcHandlers } = require('./ipc-handlers');
const { createCardBoardRegistrar } = require('./card-board-ipc');
const { CustomProfileDeletionRuntime } = require('../profiles/runtime/school-profile-controller');
const {
  createSchoolProfileOnboardingRuntime,
} = require('../profiles/onboarding/school-profile-onboarding-suite');
const {
  createExternalIntegrationRuntime,
  createIntegrationTargetSelector,
} = require('./integration-center-suite');

function createTrustedControlRegistrar({ ipcMain, getWebContents, allowedFiles } = {}) {
  if (typeof ipcMain?.handle !== 'function' || typeof getWebContents !== 'function') {
    throw new TypeError('trusted Control registrar dependencies are incomplete');
  }
  return (channel, handler) => {
    registerTrustedIpcHandlers({ ipcMain, getWebContents, allowedFiles,
      handlers: { [channel]: handler } });
  };
}

module.exports = {
  createCardBoardRegistrar,
  createTrustedControlRegistrar,
  createCustomProfileDeletionRuntime: (options) => new CustomProfileDeletionRuntime(options),
  createControlStateSnapshot,
  createExternalIntegrationRuntime,
  createIntegrationTargetSelector,
  createSchoolProfileOnboardingRuntime,
  registerControlDataIpc,
  registerCoreControlIpc,
  registerSettingsCredentialIpc,
};
