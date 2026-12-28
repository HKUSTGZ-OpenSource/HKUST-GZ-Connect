'use strict';

// Renderer asset packaging only: no Engine, login, installed app or school data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const asar = require('@electron/asar');
const { app, BrowserWindow } = require('electron');
const { exerciseBrowserHomeAsar } = require('./support/browser-home-asar');
const { exerciseBrowserToolbarAsar } = require('./support/browser-toolbar-asar');
const { exerciseAppCardBoard } = require('./support/card-board-app');
const { exerciseShellNavigationAsar } = require('./support/shell-navigation-asar');
const { assertCardBoardPackageEntries } = require('../build/verify-package');

const desktop = path.resolve(__dirname, '..');
const root = process.argv[2];
if (!root || !path.isAbsolute(root) || !path.basename(root).startsWith('campus renderer asar ') ||
    fs.realpathSync(path.dirname(root)) !== fs.realpathSync(os.tmpdir()) ||
    fs.lstatSync(root).isSymbolicLink() || !fs.lstatSync(root).isDirectory()) {
  throw new Error('Run this fixture through node e2e/renderer-module-asar.js');
}
process.env.HKUSTGZ_E2E_EMPTY_SCHEDULE = '1';
process.env.HKUSTGZ_E2E_INITIAL_AUTH = '1';
app.setPath('userData', path.join(root, 'user-data'));
// Both locale windows belong to this one fixture; only run() completion exits Electron.
app.on('window-all-closed', () => {});
let window;

async function run() {
  const staging = path.join(root, 'staging');
  for (const directory of ['renderer', 'assets']) {
    fs.cpSync(path.join(desktop, directory), path.join(staging, directory), { recursive: true });
  }
  const archive = path.join(root, 'app.asar');
  await asar.createPackage(staging, archive);
  assertCardBoardPackageEntries(new Set(asar.listPackage(archive).map(entry => entry.replaceAll("\\", "/"))));
  assert.equal(asar.listPackage(archive).some(entry =>
    entry.replaceAll('\\', '/') === '/lib/resources/presentation/resource-view.js'), false);
  assert.equal(asar.listPackage(archive).some(entry =>
    entry.replaceAll('\\', '/') === '/renderer/usability-controller.js'), false);
  assert.equal(asar.listPackage(archive).some(entry =>
    entry.replaceAll('\\', '/') === '/renderer/proxy-auth-migration.js'), false);
  assert.equal(asar.listPackage(archive).some(entry =>
    entry.replaceAll('\\', '/') === '/renderer/add-website-dialog.js'), false);
  assert.equal(asar.listPackage(archive).some(entry =>
    entry.replaceAll('\\', '/') === '/renderer/certificate-manager.js'), false);
  assert.equal(asar.listPackage(archive).some(entry =>
    entry.replaceAll('\\', '/') === '/renderer/routing-manager.js'), false);
  assert.equal(asar.listPackage(archive).some(entry =>
    entry.replaceAll('\\', '/') === '/renderer/school-profile-selector.js'), false);
  assert.equal(asar.listPackage(archive).some(entry =>
    entry.replaceAll('\\', '/') === '/lib/browser/auth/login-flow.js'), false);
  for (const retired of ['campus-service-workspace.js', 'campus-search-presenter.js', 'campus-workspace-model.js', 'i18n.js']) {
    assert.equal(asar.listPackage(archive).some(entry =>
      entry.replaceAll('\\', '/') === '/renderer/' + retired), false);
  }
  await app.whenReady();
  for (const locale of ['zh','en']) {
  process.env.HKUSTGZ_E2E_LOCALE = locale;
  window = new BrowserWindow({ show: false, width: 900, height: 800,
    webPreferences: { contextIsolation: true, nodeIntegration: false,
      preload: path.join(__dirname, 'resource-manager-layout-preload.js') } });
  window.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] },
    (_details, callback) => callback({ cancel: true }));
  await window.loadFile(path.join(archive, 'renderer/index.html'));
  const state = await window.webContents.executeJavaScript(`(async () => {
    const deadline = Date.now() + 5000;
    while (document.getElementById('dash').hidden && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    document.querySelector('.nav[data-page="browser"]').click();
    while (!document.querySelector('#scheduleBody .week-table') && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    while (document.querySelectorAll('[data-integration-adapter]').length !== 2 && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    const initialIntegrationRows = document.querySelectorAll('[data-integration-adapter]').length;
    const initialAuthOpen = document.getElementById('authChallengeDialog').open;
    const initialAuthDescription = document.getElementById('authChallengeDescription').textContent;
    const auth = await window.api.testEmitAuthChallenge(null);
    await window.api.testEmitAuthChallenge({kind:'otp',maskedDestination:'s***@example.test',
      attemptsRemaining:3,resendAvailable:true,expiresAtUnixMs:null,resendAfterUnixMs:null});
    const authOpen = document.getElementById('authChallengeDialog').open;
    const response = document.getElementById('authChallengeResponse');
    response.value = 'synthetic-response';
    document.getElementById('authChallengeForm').dispatchEvent(new Event('submit',{cancelable:true}));
    const inputCleared = response.value === '';
    const submitted = await window.api.testEmitAuthChallenge(null);
    const authClosed = !document.getElementById('authChallengeDialog').open;
    document.dispatchEvent(new KeyboardEvent('keydown', {key:'4',ctrlKey:true,cancelable:true}));
    const usabilityActive = document.querySelector('.nav.active')?.dataset.page === 'settings'
      && document.activeElement?.dataset.page === 'settings';
    document.querySelector('.nav[data-page="browser"]').click();
    const favorite = document.querySelector('#appsList [data-favorite-entry]');
    favorite?.click();
    const chooser = document.getElementById('officialFavoriteDialog');
    return { dashboard: !document.getElementById('dash').hidden,
      days: document.querySelectorAll('#scheduleBody .week-day-head').length,
      legacyGlobal: Object.hasOwn(window, 'campusDataModules'),
      legacyWorkspaceModel: Object.hasOwn(window, 'campusWorkspaceModel'),
      legacyResourceView: Object.hasOwn(window, 'resourceView'), authListeners: auth.listeners,
      legacyUsability: Object.hasOwn(window, 'usabilityController'), usabilityActive,
      legacyProxyAuth: Object.hasOwn(window, 'proxyAuthMigration'),
      legacyAddWebsite: Object.hasOwn(window, 'addWebsiteDialog'),
      legacyCertificate: Object.hasOwn(window, 'certificateManager'),
      legacyRouting: Object.hasOwn(window, 'routingManager'),
      legacySchool: Object.hasOwn(window, 'schoolProfileSelector') || Object.hasOwn(window, 'schoolProfileSelectorFeature'),
      legacyLogin: Object.hasOwn(window, 'loginFlow'),
      legacyService: Object.hasOwn(window, 'campusServiceWorkspace') || Object.hasOwn(window, 'campusSearchPresenter'),
      authOpen, inputCleared, authClosed, responseCount:submitted.responseCount,
      initialAuthOpen, initialAuthDescription, initialIntegrationRows,
      favoriteChooser: chooser.open,
      favoriteFactoryGlobal: typeof window.officialFavoriteDialog?.create,
      archive: location.pathname.includes('app.asar') };
  })()`);
  assert.deepEqual(state, { dashboard: true, days: 7, legacyGlobal: false, legacyWorkspaceModel: false,
    legacyResourceView: false, authListeners: 1,
    legacyUsability: false, usabilityActive: true,
    legacyProxyAuth: false,
    legacyAddWebsite: false,
    legacyCertificate: false, legacyRouting: false, legacySchool: false, legacyLogin: false, legacyService: false,
    authOpen:true, inputCleared:true, authClosed:true, responseCount:1,
    initialAuthOpen:true, initialIntegrationRows:2, initialAuthDescription:locale === 'zh'
      ? '网关要求一次性验证码。请输入当前验证响应。'
      : 'The gateway requires a one-time code. Enter the current verification response.',
    favoriteChooser: true, favoriteFactoryGlobal: 'undefined', archive: true });
  const localization = await window.webContents.executeJavaScript(`(async () => {
    const i18n = await import('./features/localization/index.mjs');
    return {
    legacyI18N: 'I18N' in window,
    language: document.documentElement.lang,
    schoolStarted: document.getElementById('schoolProfileSelect').options.length === 1 && document.getElementById('schoolProfileSelect').value === 'hkustgz',
    integrationStarted: document.querySelectorAll('[data-integration-adapter]').length === 2,
    legacyIntegration: 'integrationCenterFeature' in window || 'integrationCenter' in window,
    label: document.querySelector('[data-i18n="nav.browser"]')?.textContent,
    weeklyLabel: i18n.createT(document.documentElement.lang === 'en' ? 'en' : 'zh')('workspace.scheduleToday')
    };
  })()`);
  assert.equal(localization.language, locale === 'zh' ? 'zh-CN' : 'en');
  assert.equal(localization.legacyI18N, false);
  assert.equal(localization.schoolStarted,true,'deferred school initialization must not be skipped');
  assert.equal(localization.integrationStarted,true,'deferred integration initialization must not be skipped');
  assert.equal(localization.legacyIntegration,false);
  assert.equal(localization.label,locale === 'zh' ? '校园工作台' : 'Workspace');
  assert.equal(localization.weeklyLabel,locale === 'zh' ? '本周' : 'This week');
  await exerciseShellNavigationAsar({ window, locale });
  await exerciseAppCardBoard(window);
  const integration = await window.webContents.executeJavaScript(`(async () => {
    document.getElementById('officialFavoriteDialog').close();
    document.querySelector('.nav[data-page="tower"]').click();
    const until = async predicate => {
      const deadline=Date.now()+5000;
      while(!predicate() && Date.now()<deadline) await new Promise(resolve=>setTimeout(resolve,20));
      if(!predicate()) throw new Error('integration UI did not settle');
    };
    const manual = document.querySelector('.integration-manual');
    if (manual.open) throw new Error('manual controls opened automatically');
    document.getElementById('copyAiSetupPrompt').click();
    await until(() => document.getElementById('networkGuideStatus').dataset.kind === 'success');
    manual.querySelector('summary').click();
    const copy = document.querySelector('[data-integration-adapter="clash_mihomo_yaml"] [data-integration-action="copy"]');
    copy.focus(); copy.click();
    await until(()=>document.getElementById('integrationDialog').open);
    const previewOpen = document.getElementById('integrationDialog').open;
    const summary = document.getElementById('integrationPreviewSummary').textContent;
    document.getElementById('confirmIntegration').click();
    await until(()=>!document.getElementById('integrationDialog').open && /已复制|copied/i.test(document.getElementById('integrationStatus').textContent));
    const feedback = document.getElementById('integrationStatus').textContent;
    const copyBeforeRefresh = document.querySelector('[data-integration-adapter="clash_mihomo_yaml"] [data-integration-action="copy"]');
    const focusBeforeRefresh = document.activeElement?.dataset.integrationAction || document.activeElement?.id || document.activeElement?.tagName;
    document.dispatchEvent(new CustomEvent('app-state-refreshed',
      {detail:{loggedIn:true,schoolProfile:{profileId:'hkustgz'}}}));
    await until(()=>document.querySelector('[data-integration-adapter="clash_mihomo_yaml"] [data-integration-action="copy"]') !== copyBeforeRefresh);
    if(document.getElementById('integrationStatus').textContent !== feedback)
      throw new Error('background refresh erased export feedback');
    if(document.activeElement?.dataset.integrationAction !== 'copy')
      throw new Error('background refresh did not preserve export action focus: '
        + focusBeforeRefresh + ' -> ' + (document.activeElement?.id || document.activeElement?.tagName));
    document.querySelector('#appsList [data-favorite-entry]').click();
    return {previewOpen,summary,closed:!document.getElementById('integrationDialog').open,
      favoriteReopened:document.getElementById('officialFavoriteDialog').open,
      rows:document.querySelectorAll('[data-integration-adapter]').length,
      status:document.getElementById('integrationStatus').textContent,
      installButtons:document.querySelectorAll('[data-integration-action="install"]').length};
  })()`);
  assert.equal(integration.previewOpen,true); assert.equal(integration.closed,true);
  assert.equal(integration.favoriteReopened,true,'retain the existing favorite retirement coverage');
  assert.equal(integration.rows,2); assert.equal(integration.installButtons,0);
  assert.match(integration.status,/已复制|copied/i); assert.match(integration.summary,/512/);
  const contextChange = await window.webContents.executeJavaScript(`(async () => {
    document.getElementById('addWebsite').click();
    document.getElementById('createCategory').click();
    const ids = ['addWebsiteDialog','groupDialog','officialFavoriteDialog'];
    const opened = ids.map(id => document.getElementById(id).open);
    await window.api.save({ username:'replacement-synthetic-account' });
    await window.api.fixtureOpenSettings();
    const closed = ids.map(id => !document.getElementById(id).open);
    const account = document.getElementById('acct').textContent;
    document.querySelector('.nav[data-page="browser"]').click();
    document.querySelector('#appsList [data-favorite-entry]').click();
    return { opened, closed, account, favoriteReopened:document.getElementById('officialFavoriteDialog').open };
  })()`);
  assert.deepEqual(contextChange, { opened:[true,true,true], closed:[true,true,true],
    account:'replacement-synthetic-account', favoriteReopened:true },
    'a valid full read adopts the new visible account and retires all previous-context dialogs');
  const retired = await window.webContents.executeJavaScript(`(async () => {
    document.getElementById('resourceSearch').value = 'HPC2';
    document.getElementById('resourceSearch').dispatchEvent(new Event('input'));
    document.querySelector('[data-official-more="apps"]').click();
    if (!document.getElementById('officialCatalogDialog').open) throw new Error('service catalog did not load from ASAR');
    document.querySelector('[data-integration-adapter="clash_mihomo_yaml"] [data-integration-action="copy"]').click();
    const integrationDeadline=Date.now()+5000;
    while(!document.getElementById('integrationDialog').open && Date.now()<integrationDeadline) await new Promise(resolve=>setTimeout(resolve,20));
    if(!document.getElementById('integrationDialog').open) throw new Error('integration retirement fixture did not open');
    document.getElementById('addWebsite').click();
    document.getElementById('addWebsiteUrl').value = 'https://retired.example.edu/';
    document.getElementById('addWebsiteName').value = 'Retired draft';
    document.getElementById('manageCertificatePins').click();
    const certificateDeadline = Date.now() + 5000;
    while (!document.querySelector('#certificatePinList .certificate-pin-item') && Date.now() < certificateDeadline) {
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    if (!document.querySelector('#certificatePinList .certificate-pin-item')) throw new Error('certificate owner did not load from ASAR');
    await window.api.testEmitAuthChallenge({kind:'otp',maskedDestination:'s***@example.test',
      expiresAtUnixMs:Date.now()+30000,resendAfterUnixMs:null,resendAvailable:true});
    document.getElementById('authChallengeResponse').value = 'synthetic-response';
    document.getElementById('authChallengeForm').dispatchEvent(new Event('submit',{cancelable:true}));
    document.getElementById('manageRoutingRules').click();
    if (!document.getElementById('routingRulesDialog').open) throw new Error('routing retirement fixture did not open');
    document.getElementById('routingRuleHost').value = 'retired.example.edu';
    const resourceBefore = await window.api.testState();
    const favoriteBefore = (await window.api.fixtureRequestCounts()).favorites;
    await window.api.testHoldWebsiteRequest('state');
    const heldRead = window.api.fixtureOpenSettings();
    await window.api.testHoldWebsiteRequest('settings');
    const language = document.getElementById('language');
    language.value = document.documentElement.lang === 'en' ? 'zh' : 'en';
    language.dispatchEvent(new Event('change'));
    const stateDeadline = Date.now() + 5000;
    while ((await window.api.testPendingWebsiteRequests()).length !== 2 && Date.now() < stateDeadline) {
      await new Promise(resolve => setTimeout(resolve,20));
    }
    const held = await window.api.testPendingWebsiteRequests();
    if (held.length !== 2 || !held.includes('state') || !held.includes('settings')) throw new Error('control state requests did not enter their real owners');
    const controlBefore = { language:document.documentElement.lang, account:document.getElementById('acct').textContent,
      version:document.getElementById('ver').textContent, reads:(await window.api.fixtureRequestCounts()).state };
    window.dispatchEvent(new Event('pagehide'));
    window.dispatchEvent(new Event('pagehide'));
    await window.api.testFinishWebsiteRequest(0);
    await window.api.testFinishWebsiteRequest(0);
    await heldRead;
    const statusListeners = await window.api.fixtureEmitStatus({ locale:language.value, notice:'retired status' });
    const telemetryListeners = await window.api.fixtureEmitTelemetry({ connected:true, rxBytes:123, txBytes:456 });
    document.dispatchEvent(new CustomEvent('app-state-refreshed',{detail:{loggedIn:true}}));
    document.dispatchEvent(new Event('app-locale-changed'));
    await new Promise(resolve=>setTimeout(resolve,20));
    const auth = await window.api.testEmitAuthChallenge({kind:'otp',expiresAtUnixMs:null});
    const activePage = document.querySelector('.nav.active')?.dataset.page;
    const navigationState = () => JSON.stringify({
      navigation:[...document.querySelectorAll('.nav')].map(button =>
        [button.dataset.page, button.classList.contains('active'), button.getAttribute('aria-current')]),
      pages:[...document.querySelectorAll('.page')].map(page =>
        [page.dataset.page, page.classList.contains('active'), page.hidden]),
      focus:document.activeElement?.dataset.page || document.activeElement?.id || document.activeElement?.tagName,
    });
    const navigationBefore = navigationState();
    document.dispatchEvent(new KeyboardEvent('keydown', {key:'1',ctrlKey:true,cancelable:true}));
    const retiredBoardSubscriptions = await window.api.testEmitCardBoardLayout();
    document.querySelector('.nav[data-page="connect"]').click();
    document.getElementById('openAdvancedSettings').click();
    const openSettingsListeners = await window.api.fixtureOpenSettings();
    document.getElementById('openBrowser').click();
    const stale = document.createElement('div');
    stale.dataset.campusId = resourceBefore.resources[0].id;
    for (const action of ['favorite','open']) {
      const button = document.createElement('button'); button.dataset.resourceAction = action; stale.appendChild(button);
    }
    document.getElementById('campusResources').appendChild(stale);
    stale.querySelectorAll('button').forEach(button => button.click()); stale.remove();
    const resourceAfter = await window.api.testState();
    const resourceActionsRetired = (await window.api.fixtureRequestCounts()).favorites === favoriteBefore &&
      resourceAfter.workspaceOpenCount === resourceBefore.workspaceOpenCount &&
      JSON.stringify(resourceAfter.lastOpenRequest) === JSON.stringify(resourceBefore.lastOpenRequest);
    const navigationRetired = document.querySelector('.nav.active')?.dataset.page === activePage && navigationState() === navigationBefore;
    const controlStateRetired = document.documentElement.lang === controlBefore.language &&
      document.getElementById('acct').textContent === controlBefore.account &&
      document.getElementById('ver').textContent === controlBefore.version &&
      (await window.api.fixtureRequestCounts()).state === controlBefore.reads;
    return { calendarEmpty: document.getElementById('scheduleBody').innerHTML === '',
      boardEmpty: ['campusResources','connectCardBoardHost'].every(id => document.getElementById(id).innerHTML === ''),
      retiredBoardSubscriptions, openSettingsListeners, navigationRetired, resourceActionsRetired,
      controlStateRetired, statusListeners, telemetryListeners,
      usabilityRetired: document.querySelector('.nav.active')?.dataset.page === activePage,
      addWebsiteOpen: document.getElementById('addWebsiteDialog').open,
      addWebsiteDraft: document.getElementById('addWebsiteUrl').value + document.getElementById('addWebsiteName').value,
      routingOpen: document.getElementById('routingRulesDialog').open,
      routingDraft: document.getElementById('routingRuleHost').value,
      routingMarkup: document.getElementById('routingRuleStacks').innerHTML,
      routingListeners: await window.api.testEmitOpenRoutingRules(),
      schoolOptions: document.getElementById('schoolProfileSelect').options.length,
      schoolGateway: document.getElementById('customGatewayOrigin').value,
      schoolLoginDisabled: ['lgUser', 'lgPass', 'lgBtn'].every(id => document.getElementById(id).disabled),
      accountDraft: document.getElementById('lgUser').value + document.getElementById('lgPass').value,
      serviceSearchDraft: document.getElementById('resourceSearch').value,
      serviceCatalogOpen: document.getElementById('officialCatalogDialog').open,
      serviceMarkup: document.getElementById('officialMainDeck').innerHTML + document.getElementById('searchResults').innerHTML + document.getElementById('officialCatalogList').innerHTML,
      certificateOpen: document.getElementById('certificatePinsDialog').open,
      certificateMetadata: document.getElementById('certificatePinList').innerHTML,
      favoriteOpen: document.getElementById('officialFavoriteDialog').open,
      authOpen:document.getElementById('authChallengeDialog').open,
      authEmpty:document.getElementById('authChallengeResponse').value === '',
      authDisabled:document.getElementById('authChallengeSubmit').disabled,
      authListeners:auth.listeners, legacyAuth:Object.hasOwn(window,'authChallenge'),
      integrationOpen:document.getElementById('integrationDialog').open,
      integrationRows:document.querySelectorAll('[data-integration-adapter]').length,
      integrationPreview:document.getElementById('integrationPreviewName').textContent };
  })()`);
  assert.deepEqual(retired, { calendarEmpty:true, boardEmpty:true, retiredBoardSubscriptions:0, favoriteOpen:false, authOpen:false,
    usabilityRetired:true, openSettingsListeners:0, navigationRetired:true, resourceActionsRetired:true,
    controlStateRetired:true, statusListeners:0, telemetryListeners:0,
    addWebsiteOpen:false, addWebsiteDraft:'',
    certificateOpen:false, certificateMetadata:'',
    routingOpen:false, routingDraft:'', routingMarkup:'', routingListeners:0,
    schoolOptions:0, schoolGateway:'', schoolLoginDisabled:true, accountDraft:'',
    serviceSearchDraft:'', serviceCatalogOpen:false, serviceMarkup:'',
    authEmpty:true, authDisabled:true, authListeners:0, legacyAuth:false,
    integrationOpen:false,integrationRows:0,integrationPreview:'' },
    'the registered owners retire their DOM and dialog on pagehide');
  await exerciseBrowserHomeAsar({ window, archive, locale });
  await exerciseBrowserToolbarAsar({ window, archive, locale });
  window.destroy(); window = null;
  }
  console.log('renderer native modules in ASAR: PASS');
}

process.on('unhandledRejection', error => { console.error(error); app.exit(1); });
run().then(() => 0).catch(error => { console.error(error); return 1; }).then(code => {
  if (window && !window.isDestroyed()) window.destroy();
  app.exit(code);
});
