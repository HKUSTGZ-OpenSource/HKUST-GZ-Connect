import * as i18n from '../localization/index.mjs';
import { createPresentation } from './model.mjs';
import { createTabs } from './tabs.mjs';
import { createBookmarks } from './bookmarks.mjs';

export function create({ window, document, search = '', platform = '', userAgent = '',
  command: sendCommand, onState, onLocale, onFocus } = {}) {
  if (!window || !document || [sendCommand, onState, onLocale, onFocus].some(value => typeof value !== 'function')) {
    throw new TypeError('browser toolbar dependencies are incomplete');
  }
  let started = false, disposed = false, locale = 'zh';
  let t = i18n.createT(locale, platform);
  const active = () => started && !disposed;
  const cleanups = [];
  const { launchQuery, profileName, profileUnverified, browserTitle } = createPresentation({ search, getText: () => t });
  const address = document.getElementById('address');
  const back = document.getElementById('back');
  const forward = document.getElementById('forward');
  const reload = document.getElementById('reload');
  const state = document.getElementById('state');
  const tabs = document.getElementById('tabs');
  const routeSelector = document.getElementById('routeSelector');
  const routeAutoOption = document.getElementById('routeAutoOption');
  const routeBadge = document.getElementById('routeBadge');
  const findBar = document.getElementById('findBar');
  const findInput = document.getElementById('findInput');
  const downloadStatus = document.getElementById('downloadStatus');
  const browserSettings = document.getElementById('browserSettings');
  const favoritePage = document.getElementById('favoritePage');
  const credential = document.getElementById('credential');
  const bookmarkBar = document.getElementById('bookmarkBar');
  const bookmarkItems = document.getElementById('bookmarkItems');
  const bookmarkMoreWrap = document.getElementById('bookmarkMoreWrap');
  const bookmarkMore = document.getElementById('bookmarkMore');
  const manageBookmarks = document.getElementById('manageBookmarks');
  const loadingBanner = document.getElementById('loadingBanner');
  const loadingBannerName = document.getElementById('loadingBannerName');
  const loadingBannerRoute = document.getElementById('loadingBannerRoute');
  const renderTabs = createTabs({ document, tabs, getText: () => t, isActive: active });
  const bookmarks = createBookmarks({ window, document, command, getText: () => t, isActive: active });
  function command(name, value = '') { return active() && sendCommand(name, value) === true; }
  function listen(target, type, handler) {
    const callback = event => { if (active()) return handler(event); };
    target.addEventListener(type, callback);
    cleanups.push(() => target.removeEventListener(type, callback));
  }
  function subscribe(register, handler) {
    const unsubscribe = register(handler);
    if (typeof unsubscribe === 'function') cleanups.push(unsubscribe);
  }
  function applyLang(lang) {
    locale = i18n.resolveLocale(lang);
    t = i18n.createT(locale, platform);
    document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
    i18n.applyStatic(t, document);
    document.title = browserTitle();
    const profile = document.getElementById('browserProfileName');
    if (profile) profile.textContent = profileName || t('browser.workspace');
  }

  function setLocale(lang) {
    if (!active()) return;
    applyLang(lang); renderTabs.localize(); bookmarks.localize();
  }
  function setState(next) {
    if (!active()) return;
    renderTabs.update(next.tabs, next.activeTabId);
    bookmarks.render(next.bookmarks);
    if (document.activeElement !== address) address.value = next.workspace ? '' : (next.url || '');
    back.disabled = !next.canGoBack;
    forward.disabled = !next.canGoForward;
    const fixed = next.routeSource === 'user-exact';
    routeSelector.value = fixed ? (next.route === 'direct' ? 'direct' : 'campus') : 'auto';
    routeAutoOption.textContent = t(next.route === 'direct'
      ? 'browser.routeFollowDirect' : 'browser.routeFollowCampus');
    routeSelector.disabled = next.workspace === true;
    credential.disabled = next.workspace === true;
    routeSelector.hidden = next.workspace === true;
    routeBadge.hidden = next.workspace !== true;
    credential.hidden = next.workspace === true;
    favoritePage.hidden = next.workspace === true;
    favoritePage.disabled = next.workspace === true || next.canFavorite !== true;
    favoritePage.classList.toggle('active', next.favorite === true);
    favoritePage.title = t(next.favorite ? 'browser.unfavoritePage' : 'browser.favoritePage');
    favoritePage.setAttribute('aria-label', favoritePage.title);
    routeBadge.textContent = next.workspace ? t('browser.badgeAutomatic')
      : next.route === 'direct' ? t('browser.badgeDirect') : t('browser.badgeCampus');
    routeBadge.title = next.workspace ? t('browser.workspace')
      : next.route === 'direct' ? t('browser.viaDirect') : t('browser.viaCampus');
    state.textContent = next.loading
      ? (next.slow ? t('browser.loadingSlow') : t('browser.loading'))
      : (next.routeLabel || t('browser.routeCampus'));
    state.classList.toggle('loading', !!next.loading);
    loadingBanner.hidden = !next.loading;
    loadingBannerName.textContent = next.loadingLabel || t('browser.loadingSite');
    loadingBannerRoute.textContent = t(next.route === 'direct'
      ? 'browser.loadingViaDirect' : 'browser.loadingViaCampus');
    const download = next.download && typeof next.download === 'object' ? next.download : null;
    downloadStatus.hidden = !download;
    downloadStatus.className = `download-status${download?.status ? ` ${download.status}` : ''}`;
    downloadStatus.textContent = download
      ? t(`browser.download.${download.status}`, {
        filename: download.filename || '',
        percent: Number.isInteger(download.percent) ? download.percent : '…',
      }) : '';
    findBar.hidden = !next.findOpen;
    document.title = browserTitle(next.title || '');
  }
  function focus(target) {
    if (!active()) return;
    if (target === 'find') { findInput.focus(); findInput.select(); }
    else if (target === 'address') { address.focus(); address.select(); }
  }
  function start() {
    if (started || disposed) return false;
    started = true;
    applyLang(launchQuery.get('lang'));
    if (/Macintosh|Mac OS X/.test(userAgent)) document.documentElement.classList.add('macos');
    else if (/Windows/.test(userAgent)) document.documentElement.classList.add('windows');
    document.getElementById('browserProfileTrust').hidden = !profileUnverified;
    bookmarks.start();
    listen(back, 'click', () => command('back'));
    listen(forward, 'click', () => command('forward'));
    listen(reload, 'click', () => command('reload'));
    listen(document.getElementById('home'), 'click', () => command('home'));
    listen(document.getElementById('credential'),
      'click',
      () => command('manage-credential'),
    );
    listen(document.getElementById('newTab'), 'click', () => command('new-tab'));
    listen(document.getElementById('addressForm'), 'submit', (event) => {
      event.preventDefault();
      command('navigate', address.value);
    });
    listen(routeSelector, 'change', () => command('set-route', routeSelector.value));
    listen(browserSettings,
      'click',
      () => command('open-settings'),
    );
    listen(favoritePage, 'click', () => command('toggle-favorite'));
    listen(manageBookmarks, 'click', () => command('manage-bookmarks'));
    listen(document, 'keydown', (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        command('focus-workspace');
      }
    });

    listen(findInput, 'input', () => command('find', findInput.value));
    listen(findInput, 'keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        command(event.shiftKey ? 'find-prev' : 'find-next');
      } else if (event.key === 'Escape') {
        event.preventDefault();
        command('find-close');
      }
    });
    listen(document.getElementById('findPrev'), 'click', () => command('find-prev'));
    listen(document.getElementById('findNext'), 'click', () => command('find-next'));
    listen(document.getElementById('findClose'), 'click', () => command('find-close'));

    listen(tabs, 'click', (event) => {
      const close = event.target.closest('[data-close-tab-id]');
      if (close) {
        command('close-tab', close.dataset.closeTabId);
        return;
      }
      const tab = event.target.closest('[data-tab-id]');
      if (tab) command('switch-tab', tab.dataset.tabId);
    });

    listen(bookmarkMore, 'click', () => command('open-bookmark-menu'));
    subscribe(onState, next => setState(next || {}));
    subscribe(onLocale, setLocale);
    subscribe(onFocus, focus);
    return true;
  }
  function dispose() {
    if (disposed) return false;
    disposed = true;
    const errors = [], clean = callback => { try { callback(); } catch (error) { errors.push(error); } };
    for (const cleanup of cleanups.splice(0).reverse()) clean(cleanup);
    clean(() => bookmarks.dispose());
    if (started) {
      clean(() => renderTabs.dispose());
      clean(() => { address.value = ''; findInput.value = ''; });
      for (const node of [state, downloadStatus, loadingBannerName, loadingBannerRoute]) clean(() => { node.textContent = ''; });
      for (const node of [findBar, downloadStatus, loadingBanner]) clean(() => { node.hidden = true; });
    }
    if (errors.length) throw new AggregateError(errors, 'browser toolbar cleanup failed');
    return true;
  }
  return Object.freeze({ start, dispose });
}
