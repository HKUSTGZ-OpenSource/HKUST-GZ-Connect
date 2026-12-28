import * as i18n from './features/localization/index.mjs';
import { siteIcon, animateSwitch } from './components/card-board/index.mjs';
import { createRendererFeatures } from './features/feature-host/index.mjs';
const rendererFeatures = createRendererFeatures({ target: window });
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Active UI language. Chinese until get-state reports the real system locale.
let t = i18n.createT('zh', window.navigator?.platform || '');
let appliedLocale = null;
let st = {
  connected: false,
  connecting: false,
  clientIp: null,
  dnsMode: 'unknown',
  lastError: null,
};
let settings = {};
let usabilityFeature = null, serviceWorkspace = null, groupDialogFeature = null, favoriteDialogFeature = null, campusDataFeature = null;
let proxyAuthFeature = null, browserNewTabSettings = null, addWebsiteFeature = null, connectionOverviewFeature = null;
let controlTowerFeature = null, accountFeature = null;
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
const resourceActions = rendererFeatures.mount('resource-actions', {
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
});
const notificationsFeature = rendererFeatures.mount('notifications', {
  document,
  background: document.querySelectorAll('#dash > .sidebar, #dash > .content'),
  translate: (key, vars) => t(key, vars),
  getLogs: () => window.api.getLogs(),
  openPage: setPage,
  reconnect: () => (!st.connected && !st.connecting ? window.api.connect() : null),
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
  renderResources, ensureCampusData: () => campusDataFeature?.ensureLoaded(),
  checkUpdate: () => updateNoticesFeature.runCheck(false),
  refreshEnvironment: () => connectionOverviewFeature?.refreshEnvironment(st.loggedIn === true),
});

function show(view) { $('login').hidden = view !== 'login'; $('dash').hidden = view !== 'dash'; }

function applyLocale(rawLocale) {
  const locale = i18n.resolveLocale(rawLocale);
  if (locale === appliedLocale) return;
  t = i18n.createT(locale, window.navigator?.platform || '');
  document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
  i18n.applyStatic(t, document);
  appliedLocale = locale;
  document.dispatchEvent(new Event('app-locale-changed'));
}
function setPage(page) { return shellNavigation.openPage(page); }

function renderConnect(s) {
  // Status pushes carry the effective locale so a language switch re-renders
  // live; locally constructed state has no locale and keeps the current one.
  if (typeof s.locale === 'string') applyLocale(s.locale);
  resourceActions.updateContext(s);
  st = { ...st, ...s };
  usabilityFeature?.updateConnection(s);
  connectionOverviewFeature?.renderStatus(s, t);
  $('settingsNotice').hidden = !s.notice;
  $('settingsNotice').textContent = s.notice || '';
  notificationsFeature.renderStatus(s);
  accountFeature?.renderStatus(s);
}

function renderTelemetry(tele) {
  connectionOverviewFeature?.renderTelemetry(tele, t);
}

function renderResources() { resourceActions.render(); }
function openCampus(selected) { return resourceActions.openCampus(selected); }
function openDeepLink(resourceId, fallbackUrl) { return resourceActions.openDeepLink(resourceId, fallbackUrl); }

async function refreshState({ preserveTower = false, isCurrent = () => true } = {}) {
  const s = await window.api.getState();
  if (!isCurrent(s)) return;
  applyLocale(s.locale);
  document.dispatchEvent(new CustomEvent('app-state-refreshed', { detail: { schoolProfile: s.schoolProfile, loggedIn: s.loggedIn } }));
  settings = s.settings || {};
  resourceActions.publishSnapshot(s);
  renderConnect(s);
  controlTowerFeature?.render(settings, { preserve: preserveTower });
  $('acct').textContent = settings.username || '—';
  $('ver').textContent = s.version ? `v${s.version}` : '—';
  if (s.update) updateNoticesFeature.renderResult(s.update);
  $('closeAction').value = ['ask', 'minimize', 'quit'].includes(settings.closeAction) ? settings.closeAction : 'ask';
  $('language').value = ['auto', 'zh', 'en'].includes(settings.language) ? settings.language : 'auto';
  browserNewTabSettings?.render(settings);
  if (document.querySelector('.page.active')?.dataset.page === 'connect') connectionOverviewFeature?.refreshEnvironment(s.loggedIn === true);
  return s;
}

$('closeAction').addEventListener('change', async () => {
  await window.api.save({ closeAction: $('closeAction').value });
  settings.closeAction = $('closeAction').value;
});
$('language').addEventListener('change', async () => {
  await window.api.save({ language: $('language').value });
  settings.language = $('language').value;
  // get-state returns the effective locale, so this repaints in the new
  // language even for 'auto'; main also pushes it via the status channel.
  await refreshState();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshState({ preserveTower: true }).then(() => connectionOverviewFeature?.refreshEnvironment(st.loggedIn === true));
});


$('openLog2').addEventListener('click', () => window.api.openLog());

// settings
$('openLogLink').addEventListener('click', (e) => { e.preventDefault(); window.api.openLog(); });
window.api.onStatus((s) => {
  renderConnect(s);
  if (s.update) updateNoticesFeature.renderResult(s.update);
});
window.api.onTelemetry(renderTelemetry);
proxyAuthFeature = rendererFeatures.mount('proxy-auth-migration', {
  api: { save: (patch) => window.api.save(patch) },
  document,
  translate: (key, vars) => t(key, vars),
  getSettings: () => settings,
  setSettings: (next) => { settings = next; },
  isTowerBusy: () => controlTowerFeature?.isSaving() === true,
  flash: (message, isError) => controlTowerFeature?.flash(message, isError),
});
controlTowerFeature = rendererFeatures.mount('control-tower', {
  document,
  api: window.api,
  translate: (key, vars) => t(key, vars),
  getSettings: () => settings,
  setSettings: (next) => { settings = next; },
  refreshState: () => refreshState(),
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
  getSettings: () => settings, setSettings: (next) => { settings = next; },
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
  }, clearResourceFilter: () => {
  if (serviceWorkspace?.isSearching()) serviceWorkspace.clearSearch();
  else if (controlBoard.isEditing()) controlBoard.cancelEdit();
}, openResourceManager: () => { setPage('browser'); serviceWorkspace?.setTab('personal', { focus: false }); controlBoard.toggleEdit(); }, openCampusWorkspace: () => window.api.openCampusBrowser() });
accountFeature = rendererFeatures.mount('account', {
  document, translate: (key, vars) => t(key, vars),
  api: {
    save: (patch) => window.api.save(patch),
    connect: () => window.api.connect(), disconnect: () => window.api.disconnect(),
    logout: () => window.api.logout(), getLoginAccount: () => window.api.getLoginAccount(),
  },
  getCredentialProfileId: () => schoolSelectorFeature.credentialProfileId(),
  getConnectionState: () => st, refreshState, showView: show, openPage: setPage,
  toast: (message, kind) => usabilityFeature?.toast(message, kind),
  flash: (message, error) => controlTowerFeature?.flash(message, error),
});
