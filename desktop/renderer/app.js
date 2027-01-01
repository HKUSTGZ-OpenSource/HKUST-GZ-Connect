import * as i18n from './features/localization/index.mjs';
import { siteIcon, animateSwitch } from './components/card-board/index.mjs';
import { createRendererFeatures } from './features/feature-host/index.mjs';
const rendererFeatures = createRendererFeatures({ target: window });
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let usabilityFeature = null, serviceWorkspace = null, groupDialogFeature = null, favoriteDialogFeature = null, campusDataFeature = null;
let proxyAuthFeature = null, browserNewTabSettings = null, addWebsiteFeature = null, connectionOverviewFeature = null;
let controlTowerFeature = null, accountFeature = null, resourceActions = null, notificationsFeature = null;
const controlState = rendererFeatures.mount('control-state', {
  document, target: window, platform: window.navigator?.platform || '',
  api: {
    getState: () => window.api.getState(), save: patch => window.api.save(patch), openLog: () => window.api.openLog(),
    onStatus: callback => window.api.onStatus(callback), onTelemetry: callback => window.api.onTelemetry(callback),
  },
  resources: {
    capturePublication: () => resourceActions.capturePublication(),
    publishState: (...args) => resourceActions.publishState(...args),
    updateContext: snapshot => resourceActions?.updateContext(snapshot),
  },
  statusConsumers: [snapshot => usabilityFeature?.updateConnection(snapshot),
    (snapshot, translate) => connectionOverviewFeature?.renderStatus(snapshot, translate),
    snapshot => notificationsFeature?.renderStatus(snapshot), snapshot => accountFeature?.renderStatus(snapshot)],
  telemetryConsumers: [(telemetry, translate) => connectionOverviewFeature?.renderTelemetry(telemetry, translate)],
  settingsConsumers: [(settings, options) => controlTowerFeature?.render(settings, options),
    settings => browserNewTabSettings?.render(settings), settings => updateNoticesFeature.renderSettings(settings)],
  retireSettings: [() => proxyAuthFeature?.resetContext(), () => controlTowerFeature?.resetContext(),
    () => browserNewTabSettings?.resetContext()],
  dispatchLocale: () => document.dispatchEvent(new window.Event('app-locale-changed')),
  dispatchState: detail => document.dispatchEvent(new window.CustomEvent('app-state-refreshed', { detail })),
  onUpdate: result => updateNoticesFeature.renderResult(result),
  refreshEnvironment: loggedIn => connectionOverviewFeature?.refreshEnvironment(loggedIn),
  reportError: message => usabilityFeature?.toast(message, 'error'),
});
const t = controlState.translate;
const refreshState = controlState.refreshState, show = controlState.showView;
const controlBoard = rendererFeatures.mount('card-board', {
  window, document,
  layout: {
    get: () => window.api.getCardBoardLayout(),
    commit: payload => window.api.commitCardBoardLayout(payload),
    reset: payload => window.api.resetCardBoardLayout(payload),
    onChanged: callback => window.api.onCardBoardLayoutChanged(callback),
  },
  onAddSite: () => addWebsiteFeature.open(),
  onRenameCard: ({ card }) => { if (card?.id) groupDialogFeature.open({ id: card.id, name: card.name }); },
  toast: (message, tone) => usabilityFeature?.toast(message, tone),
});
resourceActions = rendererFeatures.mount('resource-actions', {
  document, translate: (key, vars) => t(key, vars), escapeHtml: esc,
  api: {
    openResource: id => window.api.openResource(id),
    openCampusBrowser: request => window.api.openCampusBrowser(request),
    toggleResourceFavorite: id => window.api.toggleResourceFavorite(id),
    getState: () => window.api.getState(),
  },
  renderBoard: model => controlBoard.render(model), renderService: () => serviceWorkspace?.render(),
  toast: (message, tone) => usabilityFeature?.toast(message, tone),
  selectPersonal: () => serviceWorkspace?.setTab('personal', { focus: false }), focusCard: controlBoard.focusCard,
  requestAnimationFrame: callback => window.requestAnimationFrame(callback),
  cancelAnimationFrame: frame => window.cancelAnimationFrame(frame),
  retireContext: [() => addWebsiteFeature?.resetContext(), () => groupDialogFeature?.resetContext(),
    () => favoriteDialogFeature?.resetContext()],
});
['auth-challenge', 'integration-center'].forEach(id => rendererFeatures.mount(id, { api: window.api, document, i18n: i18n, target: window }));
const updateNoticesFeature = rendererFeatures.mount('update-notices', {
  document,
  translate: (key, vars) => t(key, vars),
  checkUpdate: (manual) => window.api.checkUpdate(manual),
  openExternal: (url) => window.api.openExternal(url),
  preferences: {
    read: controlState.getSettings, save: patch => window.api.save(patch),
    capture: controlState.captureSettings, isCurrent: controlState.isSettingsCurrent, publish: controlState.publishSettings,
  },
});
notificationsFeature = rendererFeatures.mount('notifications', {
  document,
  background: document.querySelectorAll('#dash > .sidebar, #dash > .content'),
  translate: (key, vars) => t(key, vars),
  getLogs: () => window.api.getLogs(),
  openPage: setPage,
  reconnect: () => accountFeature?.reconnect(),
  matchMedia: (query) => window.matchMedia(query),
  timers: {
    setTimeout: (callback, delay) => window.setTimeout(callback, delay),
    clearTimeout: (timer) => window.clearTimeout(timer),
    requestAnimationFrame: (callback) => window.requestAnimationFrame(callback),
    cancelAnimationFrame: (frame) => window.cancelAnimationFrame(frame),
  },
});
const schoolSelectorFeature = rendererFeatures.mount('school-selector', {
  document, translate: (key, vars) => t(key, vars),
  getLocale: () => document.documentElement.lang.startsWith('zh') ? 'zh' : 'en',
  api: {
    listSchoolProfiles: () => window.api.listSchoolProfiles(),
    probeCustomGateway: (request) => window.api.probeCustomGateway(request),
    confirmCustomGateway: (request) => window.api.confirmCustomGateway(request),
    cancelCustomGateway: () => window.api.cancelCustomGateway(),
    switchSchoolProfile: (request) => window.api.switchSchoolProfile(request),
    deleteSchoolProfile: (request) => window.api.deleteSchoolProfile(request),
  },
  now: () => Date.now(),
  setTimeoutFn: (callback, delay) => window.setTimeout(callback, delay),
  clearTimeoutFn: (handle) => window.clearTimeout(handle),
});

const shellNavigation = rendererFeatures.mount('shell-navigation', {
  document, target: window, translate: (key, vars) => t(key, vars),
  onOpenSettings: callback => window.api.onOpenSettings?.(callback),
  showDashboard: () => show('dash'), refreshState,
  renderResources: () => resourceActions.render(), ensureCampusData: () => campusDataFeature?.ensureLoaded(),
  checkUpdate: () => updateNoticesFeature.runCheck(false),
  refreshEnvironment: () => connectionOverviewFeature?.refreshEnvironment(controlState.getConnectionState().loggedIn === true),
});

function setPage(page) { return shellNavigation.openPage(page); }
const openCampus = resourceActions.openCampus, openDeepLink = resourceActions.openDeepLink;

proxyAuthFeature = rendererFeatures.mount('proxy-auth-migration', {
  api: { save: (patch) => window.api.save(patch) },
  document,
  translate: (key, vars) => t(key, vars),
  getSettings: controlState.getSettings,
  captureSettings: controlState.captureSettings, isSettingsCurrent: controlState.isSettingsCurrent,
  publishSettings: controlState.publishSettings,
  isTowerBusy: () => controlTowerFeature?.isSaving() === true,
  flash: (message, isError) => controlTowerFeature?.flash(message, isError),
});
controlTowerFeature = rendererFeatures.mount('control-tower', {
  document,
  api: window.api,
  translate: (key, vars) => t(key, vars),
  getSettings: controlState.getSettings,
  captureSettings: controlState.captureSettings, isSettingsCurrent: controlState.isSettingsCurrent,
  publishSettings: controlState.publishSettings,
  refreshState,
  getProxyAuth: () => proxyAuthFeature,
  timers: {
    setTimeout: (callback, delay) => window.setTimeout(callback, delay),
    clearTimeout: (handle) => window.clearTimeout(handle),
  },
});
rendererFeatures.mount('routing-manager', {
  document, translate: (key, vars) => t(key, vars),
  api: {
    listRoutingRules: () => window.api.listRoutingRules(),
    previewRoutingTarget: (target) => window.api.previewRoutingTarget(target),
    saveRoutingRule: (rule) => window.api.saveRoutingRule(rule),
    deleteRoutingRule: (identity) => window.api.deleteRoutingRule(identity),
    onOpenRoutingRules: (callback) => window.api.onOpenRoutingRules(callback),
  },
  openTower: () => { show('dash'); setPage('tower'); },
  setTimeoutFn: (callback, delay) => window.setTimeout(callback, delay),
  clearTimeoutFn: (handle) => window.clearTimeout(handle),
  requestAnimationFrameFn: (callback) => window.requestAnimationFrame(callback),
  cancelAnimationFrameFn: (frame) => window.cancelAnimationFrame(frame),
  createResizeObserver: (callback) => new window.ResizeObserver(callback),
  prefersReducedMotion: () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
});
rendererFeatures.mount('certificate-manager', {
  api: {
    listCertificatePins: () => window.api.listCertificatePins(),
    deleteCertificatePin: (identity) => window.api.deleteCertificatePin(identity),
  }, document, translate: (key, vars) => t(key, vars),
  setTimeoutFn: (callback, delay) => window.setTimeout(callback, delay),
  clearTimeoutFn: (timer) => window.clearTimeout(timer),
});
rendererFeatures.mount('browser-data-settings', {
  api: window.api, document, translate: (key) => t(key),
  onClearState: pending => campusDataFeature?.clearDisplay(pending),
});
browserNewTabSettings = rendererFeatures.mount('browser-new-tab-settings', {
  api: window.api, document, translate: (key) => t(key),
  getSettings: controlState.getSettings,
  captureSettings: controlState.captureSettings, isSettingsCurrent: controlState.isSettingsCurrent,
  publishSettings: controlState.publishSettings,
});
addWebsiteFeature = rendererFeatures.mount('add-website-dialog', {
  api: {
    previewRoutingTarget: (value) => window.api.previewRoutingTarget(value),
    createFavoriteResource: (resource) => window.api.createFavoriteResource(resource),
    openResource: (id) => window.api.openResource(id),
    getState: () => window.api.getState(),
  }, document, translate: (key, vars) => t(key, vars),
  getResources: resourceActions.getResources, getGroups: resourceActions.getGroups,
  getContext: resourceActions.context, capturePublication: resourceActions.capturePublication, publishResult: resourceActions.publishResult,
  publishRead: resourceActions.publishRead,
  toast: (message, tone) => usabilityFeature?.toast(message, tone),
  setTimeoutFn: (callback, delay) => window.setTimeout(callback, delay),
  clearTimeoutFn: (timer) => window.clearTimeout(timer),
});
groupDialogFeature = rendererFeatures.mount('category-dialog', {
  api: window.api, document, translate: (key, vars) => t(key, vars),
  getGroups: resourceActions.getGroups,
  getContext: resourceActions.context, capturePublication: resourceActions.capturePublication, publishResult: resourceActions.publishResult,
  onCreated: id => controlBoard.focusCard('user-collection', id),
  schedule: callback => window.requestAnimationFrame(callback), cancelFrame: id => window.cancelAnimationFrame(id),
  toast: (message, tone) => usabilityFeature?.toast(message, tone),
});
favoriteDialogFeature = rendererFeatures.mount('official-favorites', {
  api: window.api, document, translate: (key, vars) => t(key, vars),
  getResources: resourceActions.getResources, getGroups: resourceActions.getGroups,
  getContext: resourceActions.context, capturePublication: resourceActions.capturePublication, publishResult: resourceActions.publishResult,
  onSaved: resourceActions.focusFavorite,
  toast: (message, tone) => usabilityFeature?.toast(message, tone),
});
serviceWorkspace = rendererFeatures.mount('service-workspace', {
  document,
  translate: (key, vars) => t(key, vars),
  escapeHtml: esc,
  getServiceDesk: resourceActions.getServiceDesk,
  getPersonalCategories: () => controlBoard.personalCategoryProjection(resourceActions.getResources(), resourceActions.getGroups(), t),
  openEntryUrl: (url) => openCampus(url),
  openDeepLink,
  isEntryFavorite: (entry) => favoriteDialogFeature.isFavorite(entry),
  onFavoriteEntry: (entry) => favoriteDialogFeature.open(entry),
  onCreateCategory: () => groupDialogFeature.open(),
  onToggleOrganize: () => controlBoard.toggleEdit(),
  focusPersonalCard: controlBoard.focusCard,
  siteIcon: siteIcon,
  animateSwitch: animateSwitch,
});
campusDataFeature = rendererFeatures.mount('campus-data', {
  document,
  api: window.api,
  translate: (key, vars) => t(key, vars),
  escapeHtml: esc,
  openDeepLink,
  onCatalog: resourceActions.publishCatalog,
});
connectionOverviewFeature = rendererFeatures.mount('connection-overview', {
  document,
  translate: (key, vars) => t(key, vars),
  escapeHtml: esc,
  now: () => Date.now(),
  copy: (value) => window.api.copy(value),
  save: (patch) => window.api.save(patch),
  refresh: () => refreshState({ preserveTower: true }),
  getEnvironment: () => window.api.getNetworkEnvironment(),
  subscribeEnvironment: (callback) => window.api.onNetworkEnvironment?.(callback),
  timers: {
    setTimeout: (callback, delay) => window.setTimeout(callback, delay),
    clearTimeout: (handle) => window.clearTimeout(handle),
    setInterval: (callback, delay) => window.setInterval(callback, delay),
    clearInterval: (handle) => window.clearInterval(handle),
  },
});
usabilityFeature = rendererFeatures.mount('usability', { document, platform: window.navigator?.platform || '',
  translate: (key) => t(key), openPage: setPage, timers: {
    setTimeout: (callback, delay) => window.setTimeout(callback, delay),
    clearTimeout: (handle) => window.clearTimeout(handle),
  }, isSearching: () => serviceWorkspace?.isSearching(), clearSearch: () => serviceWorkspace?.clearSearch(),
  isOrganizing: () => controlBoard.isEditing(), cancelOrganize: () => controlBoard.cancelEdit(),
  openResourceManager: () => { setPage('browser'); serviceWorkspace?.setTab('personal', { focus: false }); controlBoard.toggleEdit(); }, openCampusWorkspace: () => window.api.openCampusBrowser() });
accountFeature = rendererFeatures.mount('account', {
  document, translate: (key, vars) => t(key, vars),
  api: {
    save: (patch) => window.api.save(patch),
    connect: () => window.api.connect(), disconnect: () => window.api.disconnect(),
    logout: () => window.api.logout(), getLoginAccount: () => window.api.getLoginAccount(),
  },
  getCredentialProfileId: () => schoolSelectorFeature.credentialProfileId(),
  getConnectionState: controlState.getConnectionState, refreshState, showView: show, openPage: setPage,
  toast: (message, kind) => usabilityFeature?.toast(message, kind),
  flash: (message, error) => controlTowerFeature?.flash(message, error),
});
