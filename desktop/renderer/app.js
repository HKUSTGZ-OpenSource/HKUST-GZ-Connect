import { createRendererFeatures } from './features/feature-host/index.mjs';
const rendererFeatures = createRendererFeatures({ target: window });
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Active UI language. Chinese until get-state reports the real system locale.
let t = window.I18N.createT('zh', window.navigator?.platform || '');
let appliedLocale = null;
const { evaluateLoginProgress } = window.loginFlow;
let st = {
  connected: false,
  connecting: false,
  clientIp: null,
  dnsMode: 'unknown',
  lastError: null,
};
let settings = {};
let campusActionBusy = false;
const pendingFavorites = new Map();
let campusResources = [], resourceGroups = [], serviceDeskData = null, portalServiceDeskData = null;
let serviceDeskProfileId = null;
let activeLoginRequest = null;
let loginPending = false;
let usabilityFeature = null, serviceWorkspace = null, groupDialogFeature = null, favoriteDialogFeature = null, campusDataFeature = null;
let proxyAuthFeature = null, browserNewTabSettings = null, addWebsiteFeature = null, connectionOverviewFeature = null;
let controlTowerFeature = null;
['auth-challenge', 'integration-center'].forEach(id => rendererFeatures.mount(id, { api: window.api, document, i18n: window.I18N, target: window }));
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
function activeLoginProfileId() { return schoolSelectorFeature.credentialProfileId(); }

function show(view) { $('login').hidden = view !== 'login'; $('dash').hidden = view !== 'dash'; }

function applyLocale(rawLocale) {
  const locale = window.I18N.resolveLocale(rawLocale);
  if (locale === appliedLocale) return;
  t = window.I18N.createT(locale, window.navigator?.platform || '');
  document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
  window.I18N.applyStatic(t, document);
  // Labels whose text depends on runtime state, not just the locale.
  document.querySelectorAll('[data-toggle-section]').forEach((button) => {
    const panel = document.querySelector(`[data-collapsible="${button.dataset.toggleSection}"]`);
    const expanded = panel ? !panel.hidden : false;
    button.textContent = expanded ? t('section.collapse') : t('section.expand');
    button.setAttribute('aria-expanded', String(expanded));
  });
  appliedLocale = locale;
  document.dispatchEvent(new Event('app-locale-changed'));
}
function setPage(page) {
  // Reset the outgoing scrollport before changing display. Writing scrollTop
  // after showing a new page forces Chromium to lay it out inside this click.
  const content = document.querySelector('.content');
  if (content) content.scrollTop = 0;
  let current;
  for (const button of document.querySelectorAll('.nav')) {
    const active = button.dataset.page === page;
    button.classList.toggle('active', active);
    if (active) {
      button.setAttribute('aria-current', 'page');
      current = button;
    } else button.removeAttribute('aria-current');
  }
  document.querySelectorAll('.page').forEach((p) => { const on = p.dataset.page === page; p.classList.toggle('active', on); p.hidden = !on; });
  if (content) { content.classList.toggle('tower-scroll', page === 'tower'); content.classList.remove('user-scrolling'); }
  if (page === 'browser') {
    renderResources();
    void campusDataFeature?.ensureLoaded();
  }
  if (page === 'settings') updateNoticesFeature.runCheck(false);
  if (page === 'connect') connectionOverviewFeature?.refreshEnvironment(st.loggedIn === true);
  // The initiating control owns focus. Status refreshes never redirect it.
  return current;
}
window.api.onOpenSettings?.(() => { show('dash'); setPage('settings'); refreshState(); });

function updateLoginProgress(s) {
  if (!loginPending) return;
  const next = evaluateLoginProgress(loginPending, s, t);
  $('lgBtn').disabled = next.pending || activeLoginProfileId() === null;
  $('lgBtn').textContent = next.pending ? t('connect.connecting') : t('login.submit');
  $('lgErr').textContent = next.error;
  if (next.pending) return;
  loginPending = false;
  if (next.clearPassword) $('lgPass').value = '';
  show(next.view);
  if (next.view === 'dash') setPage('connect');
}

function retireCardFavorites() {
  for (const { button } of pendingFavorites.values()) button.removeAttribute('aria-disabled');
  pendingFavorites.clear();
}

function renderConnect(s) {
  // Status pushes carry the effective locale so a language switch re-renders
  // live; locally constructed state has no locale and keeps the current one.
  if (typeof s.locale === 'string') applyLocale(s.locale);
  if (typeof s.loggedIn === 'boolean' && st.loggedIn !== s.loggedIn) retireCardFavorites();
  st = { ...st, ...s };
  usabilityFeature?.updateConnection(s);
  connectionOverviewFeature?.renderStatus(s, t);
  $('settingsNotice').hidden = !s.notice;
  $('settingsNotice').textContent = s.notice || '';
  notificationsFeature.renderStatus(s);
  updateLoginProgress(s);
}

function renderTelemetry(tele) {
  connectionOverviewFeature?.renderTelemetry(tele, t);
}

function renderResources() {
  window.campusCategoryStacks.render({
    resources: campusResources, groups: resourceGroups, translate: t, escapeHtml: esc,
    scope: `${serviceDeskProfileId || ''}/${st.loggedIn === true}`,
  });
  serviceWorkspace?.render();
}

async function openDeepLink(resourceId, fallbackUrl) {
  if (resourceId && campusResources.some((resource) => resource.id === resourceId)) {
    await openCampus({ id: resourceId });
    return;
  }
  if (fallbackUrl) await openCampus(fallbackUrl);
}

async function refreshState({ preserveTower = false, loginRequest = null } = {}) {
  const s = await window.api.getState();
  if (loginRequest && loginRequest !== activeLoginRequest) return;
  applyLocale(s.locale);
  document.dispatchEvent(new CustomEvent('app-state-refreshed', { detail: { schoolProfile: s.schoolProfile, loggedIn: s.loggedIn } }));
  const nextProfileId = s.schoolProfile?.profileId || null;
  if (serviceDeskProfileId !== nextProfileId || settings.username !== s.settings?.username) retireCardFavorites();
  settings = s.settings || {};
  campusResources = Array.isArray(s.campusResources) ? s.campusResources : [];
  resourceGroups = Array.isArray(s.resourceGroups) ? s.resourceGroups : [];
  if (serviceDeskProfileId !== nextProfileId) portalServiceDeskData = null;
  serviceDeskProfileId = nextProfileId;
  serviceDeskData = s.serviceDesk || null;
  renderConnect(s);
  renderResources();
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

async function init() {
  const s = await refreshState();
  if (!s.loggedIn) {
    const account = await window.api.getLoginAccount().catch(() => null);
    $('lgUser').value = account?.ok ? account.username : '';
  }
  show(s.loggedIn ? 'dash' : 'login');
}

// login
function retireLoginRequest() {
  activeLoginRequest = null;
  loginPending = false;
}
window.addEventListener('pagehide', retireLoginRequest);
$('lgBtn').addEventListener('click', async () => {
  if (activeLoginRequest || loginPending) return;
  const expectedProfileId = activeLoginProfileId();
  if (!expectedProfileId) {
    $('lgErr').textContent = t('school.activateBeforeLogin');
    return;
  }
  const u = $('lgUser').value.trim(), p = $('lgPass').value;
  if (!u) { $('lgErr').textContent = t('login.needAccount'); $('lgUser').focus(); return; }
  if (!p) { $('lgErr').textContent = t('login.needPassword'); $('lgPass').focus(); return; }
  // A connection status push can arrive before this save returns.
  const request = {};
  activeLoginRequest = request;
  $('lgBtn').disabled = true;
  let saved;
  try {
    saved = await window.api.save({ username: u, password: p, expectedProfileId });
    if (activeLoginRequest !== request || activeLoginProfileId() !== expectedProfileId) return;
    if (!saved?.ok) { $('lgErr').textContent = saved?.error || t('login.passwordSaveFailed'); return; }
    if (saved.outcome === 'saved_memory_only' && saved.warning) {
      usabilityFeature?.toast(saved.warning, 'info');
    }
    loginPending = true;
    $('lgBtn').textContent = t('connect.connecting');
    $('lgErr').textContent = t('login.connecting');
    await window.api.connect();
    if (activeLoginRequest === request) await refreshState({ loginRequest: request });
  } catch (error) {
    if (activeLoginRequest !== request) return;
    loginPending = false;
    if (activeLoginProfileId() !== expectedProfileId) return;
    $('lgErr').textContent = error?.message || t(saved?.ok ? 'login.connectFailed' : 'login.passwordSaveFailed');
  } finally {
    if (activeLoginRequest === request) {
      activeLoginRequest = null;
      $('lgBtn').disabled = loginPending || activeLoginProfileId() === null;
      if (!loginPending) $('lgBtn').textContent = t('login.submit');
    }
  }
});
for (const field of [$('lgUser'), $('lgPass')]) {
  field.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing || event.repeat) return;
    event.preventDefault();
    if (field === $('lgUser')) $('lgPass').focus();
    else $('lgBtn').click();
  });
}

// nav + power
document.querySelectorAll('.nav').forEach((n) => n.addEventListener('click', () => setPage(n.dataset.page)));
$('power').addEventListener('click', async () => {
  if (st.connecting) return;
  if (st.connected) await window.api.disconnect(); else await window.api.connect();
});

document.querySelectorAll('[data-toggle-section]').forEach((button) => {
  button.addEventListener('click', () => {
    const key = button.dataset.toggleSection;
    const panel = document.querySelector(`[data-collapsible="${key}"]`);
    if (!panel) return;
    const expanded = panel.hidden;
    panel.hidden = !expanded;
    button.textContent = expanded ? t('section.collapse') : t('section.expand');
    button.setAttribute('aria-expanded', String(expanded));
  });
});

async function openCampus(selected) {
  if (campusActionBusy) return;
  campusActionBusy = true;
  try {
    const result = selected && typeof selected === 'object' && selected.id
      ? await window.api.openResource(selected.id)
      : await window.api.openCampusBrowser({ url: String(selected || '') });
    if (Array.isArray(result?.resources)) {
      campusResources = result.resources;
      renderResources();
    }
    if (!result || !result.ok) usabilityFeature?.toast(result?.error || t('quick.browserOpenFailed'), 'error');
  } finally {
    campusActionBusy = false;
  }
}
async function toggleCardFavorite(resource, button) {
  // The pinned and personal boards can point at the same resource.
  if (pendingFavorites.has(resource.id)) return;
  const request = { button };
  pendingFavorites.set(resource.id, request);
  button.setAttribute('aria-disabled', 'true');
  const current = () => pendingFavorites.get(resource.id) === request;
  try {
    const result = await window.api.toggleResourceFavorite(resource.id);
    if (!current()) return;
    if (!result?.ok) {
      usabilityFeature?.toast(result?.error || t('resources.favoriteFailed'), 'error');
      return;
    }
    campusResources = result.resources || campusResources;
    renderResources();
    usabilityFeature?.toast(t(resource.favorite ? 'resources.unfavoriteSaved' : 'resources.favoriteSaved'));
  } catch {
    if (current()) usabilityFeature?.toast(t('resources.favoriteFailed'), 'error');
  } finally {
    if (current()) {
      pendingFavorites.delete(resource.id);
      button.removeAttribute('aria-disabled');
    }
  }
}

function handleCardBoardResourceAction(event) {
  const target = event.target.closest('[data-campus-id]');
  const resource = campusResources.find((item) => item.id === target?.dataset.campusId);
  if (!resource) return;
  const button = event.target.closest('[data-resource-action]');
  const action = button?.dataset.resourceAction;
  if (action === 'favorite') void toggleCardFavorite(resource, button);
  if (action === 'open') openCampus(resource);
}
$('campusResources').addEventListener('click', handleCardBoardResourceAction);
$('connectCardBoardHost').addEventListener('click', handleCardBoardResourceAction);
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
window.addEventListener('focus', () => {
  if (document.querySelector('.page.active')?.dataset.page === 'browser') {
    void campusDataFeature?.ensureLoaded();
  }
});

$('openBrowser').addEventListener('click', () => openCampus());
$('openLog2').addEventListener('click', () => window.api.openLog());
$('openAdvancedSettings').addEventListener('click', () => setPage('tower').focus({ preventScroll: true }));

// settings
$('logoutBtn').addEventListener('click', async () => {
  retireLoginRequest();
  const result = await window.api.logout();
  if (!result?.ok) {
    const message = result?.error || t('settings.logoutFailed');
    const refreshed = await refreshState({ preserveTower: true });
    if (refreshed.loggedIn === false) {
      $('lgUser').value = '';
      $('lgPass').value = '';
      $('lgErr').textContent = message;
      $('lgBtn').disabled = activeLoginProfileId() === null;
      $('lgBtn').textContent = t('login.submit');
      show('login');
    } else {
      controlTowerFeature?.flash(message, true);
    }
    return;
  }
  await refreshState();
  $('lgPass').value = '';
  $('lgErr').textContent = '';
  $('lgBtn').disabled = activeLoginProfileId() === null;
  $('lgBtn').textContent = t('login.submit');
  show('login');
});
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
window.addEventListener('card-board-toast', (event) => {
  const { message, tone } = event.detail || {};
  if (message) usabilityFeature?.toast(message, tone);
});
addWebsiteFeature = rendererFeatures.mount('add-website-dialog', {
  api: {
    previewRoutingTarget: (value) => window.api.previewRoutingTarget(value),
    createFavoriteResource: (resource) => window.api.createFavoriteResource(resource),
    openResource: (id) => window.api.openResource(id),
    getState: () => window.api.getState(),
  }, document, translate: (key, vars) => t(key, vars),
  getResources: () => campusResources, setResources: (resources) => { campusResources = resources; renderResources(); },
  getGroups: () => resourceGroups, setGroups: (groups) => { resourceGroups = groups; renderResources(); },
  toast: (message, tone) => usabilityFeature?.toast(message, tone),
  setTimeoutFn: (callback, delay) => window.setTimeout(callback, delay),
  clearTimeoutFn: (timer) => window.clearTimeout(timer),
});
groupDialogFeature = rendererFeatures.mount('category-dialog', {
  api: window.api, document, translate: (key, vars) => t(key, vars),
  getGroups: () => resourceGroups, onChanged: groups => { resourceGroups = groups; renderResources(); },
  onCreated: id => window.campusCategoryStacks.focusCard('user-collection', id),
  schedule: callback => window.requestAnimationFrame(callback), cancelFrame: id => window.cancelAnimationFrame(id),
  toast: (message, tone) => usabilityFeature?.toast(message, tone),
});
favoriteDialogFeature = rendererFeatures.mount('official-favorites', {
  api: window.api, document, translate: (key, vars) => t(key, vars), getResources: () => campusResources, getGroups: () => resourceGroups,
  setResources: (resources) => { campusResources = resources; renderResources(); }, setGroups: (groups) => { resourceGroups = groups; renderResources(); },
  onSaved: ({ groupId }) => { serviceWorkspace?.setTab('personal', { focus: false }); requestAnimationFrame(() => window.campusCategoryStacks.focusCard(groupId ? 'user-collection' : 'system-widget', groupId || 'ungrouped-favorites')); },
  toast: (message, tone) => usabilityFeature?.toast(message, tone),
});
serviceWorkspace = window.campusServiceWorkspace.create({
  document,
  translate: (key, vars) => t(key, vars),
  escapeHtml: esc,
  getServiceDesk: () => portalServiceDeskData || serviceDeskData,
  getPersonalCategories: () => window.campusCategoryStacks.personalCategoryProjection(campusResources, resourceGroups, t),
  openEntryUrl: (url) => openCampus(url),
  openDeepLink,
  isEntryFavorite: (entry) => favoriteDialogFeature.isFavorite(entry),
  onFavoriteEntry: (entry) => favoriteDialogFeature.open(entry),
  onCreateCategory: () => groupDialogFeature.open(),
  onToggleOrganize: () => window.campusCategoryStacks.toggleEdit(),
  focusPersonalCard: window.campusCategoryStacks.focusCard,
});
serviceWorkspace.start();
campusDataFeature = rendererFeatures.mount('campus-data', {
  document,
  api: window.api,
  translate: (key, vars) => t(key, vars),
  escapeHtml: esc,
  openDeepLink,
  onCatalog: (catalog) => {
    if (catalog !== null && catalog?.state !== 'ready') return;
    portalServiceDeskData = catalog === null ? null : {
      schemaVersion: 1,
      applicationGroups: catalog.applicationGroups,
      applications: catalog.applications,
      serviceGroups: catalog.serviceGroups,
      serviceItems: catalog.serviceItems,
    };
    serviceWorkspace?.render();
  },
});
window.campusCategoryStacks.start({
  document,
  onAddSite: () => addWebsiteFeature.open(),
  onRenameCard: ({ card }) => { if (card?.id) groupDialogFeature.open({ id: card.id, name: card.name }); },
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
  else if (window.campusCategoryStacks.isEditing()) window.campusCategoryStacks.cancelEdit();
}, openResourceManager: () => { setPage('browser'); serviceWorkspace?.setTab('personal', { focus: false }); window.campusCategoryStacks.toggleEdit(); }, openCampusWorkspace: () => window.api.openCampusBrowser() });
init();
