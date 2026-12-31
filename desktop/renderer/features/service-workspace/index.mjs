import { searchNavigation } from '../../components/workspace-model/index.mjs';
import * as searchPresenter from './search.mjs';
import { createView } from './view.mjs';
export { highlight, normalized, scoreEntry, taskTerms } from './search.mjs';

// §5: the tab state is private to the sites-and-services module; the
// schedule/loans/news modules are never rebuilt on a switch.
const APP_GROUPS = ['collab', 'teach', 'life', 'ai'];
const DESK_GROUPS = ['academic', 'research', 'life'];
const APP_GROUP_KEYS = { collab: 'workspace.groupCollab', teach: 'workspace.groupTeach', life: 'workspace.groupLife', ai: 'workspace.groupAi' };
const DESK_GROUP_KEYS = { academic: 'workspace.groupAcademic', research: 'workspace.groupResearch', life: 'workspace.groupLife' };
const DESK_PAGE_SIZE = 6;
const APPS_PAGE_SIZE = 12;
const SEARCH_RESULT_LIMIT = 10;

export function create({
  document: doc,
  translate,
  escapeHtml,
  getServiceDesk,
  getPersonalCategories,
  openEntryUrl,
  openDeepLink,
  isEntryFavorite,
  onFavoriteEntry,
  onCreateCategory,
  onToggleOrganize,
  focusPersonalCard,
  siteIcon, animateSwitch,
} = {}) {
  for (const dependency of [translate, escapeHtml, getServiceDesk, getPersonalCategories,
    openEntryUrl, openDeepLink, isEntryFavorite, onFavoriteEntry, onCreateCategory,
    onToggleOrganize, focusPersonalCard, searchNavigation, siteIcon, animateSwitch]) {
    if (typeof dependency !== 'function') {
      throw new TypeError('campus service workspace dependencies are incomplete');
    }
  }
  if (!doc) throw new TypeError('campus service workspace document is incomplete');
  const $ = (id) => doc.getElementById(id);
  const view = $('serviceOfficialView');
  const personalView = $('servicePersonalView');
  const searchView = $('serviceSearchView');
  const input = $('resourceSearch');

  let tab = 'official';
  let searching = false;
  let searchQuery = '';
  let savedScrollTop = 0;
  let appsFilter = 'all';
  let deskFilter = 'all';
  let appsPage = 0;
  let deskPage = 0;
  let officialFront = 'apps';
  let deckHeader = null;
  let expandedRegion = null;
  let expandedFilter = 'all';
  let started = false, disposed = false;
  const cleanups = [];
  const projection = createView({ document: doc, translate, escapeHtml, isEntryFavorite, siteIcon, animateSwitch });
  const { localized, rowHtml, renderChips, renderPager, renderRows, mainCardHtml,
    refreshEntryFocus, resultRowHtml, playSwitch } = projection;
  const active = () => started && !disposed;
  function listen(target, type, handler) {
    if (!target) return;
    const callback = (event) => { if (active()) return handler(event); };
    target.addEventListener(type, callback);
    cleanups.push(() => target.removeEventListener(type, callback));
  }

  /* ---------------- official service desk (§6/§7, option A) ---------------- */

  function entryById(entryId) {
    const desk = getServiceDesk();
    return [...(desk?.applications || []), ...(desk?.serviceItems || [])]
      .find((candidate) => candidate.id === entryId) || null;
  }

  function fallbackGroups(groups, keyMap) {
    return groups.map((id) => ({ id, name: translate(keyMap[id]) }));
  }

  function drawOfficialCard(region) {
    const next = region === 'desk' ? 'desk' : 'apps';
    if (next === officialFront) return;
    officialFront = next;
    const deck = $('officialMainDeck');
    for (const card of deck.querySelectorAll('[data-official-region]')) {
      const front = card.dataset.officialRegion === next;
      card.classList.toggle('is-front', front);
      card.classList.toggle('is-back', !front);
      card.querySelector('.official-main-tab').setAttribute('aria-selected', String(front));
    }
    playSwitch(deck, { front: deck.querySelector('.is-front'), back: deck.querySelector('.is-back') });
  }

  function renderOfficial() {
    const desk = getServiceDesk();
    const apps = Array.isArray(desk?.applications) ? desk.applications : [];
    const items = Array.isArray(desk?.serviceItems) ? desk.serviceItems : [];
    const appGroups = Array.isArray(desk?.applicationGroups)
      ? desk.applicationGroups : fallbackGroups(APP_GROUPS, APP_GROUP_KEYS);
    const serviceGroups = Array.isArray(desk?.serviceGroups)
      ? desk.serviceGroups : fallbackGroups(DESK_GROUPS, DESK_GROUP_KEYS);
    if (appsFilter !== 'all' && !appGroups.some(({ id }) => id === appsFilter)) appsFilter = 'all';
    if (deskFilter !== 'all' && !serviceGroups.some(({ id }) => id === deskFilter)) deskFilter = 'all';
    const inGroup = (entry, group) => Array.isArray(entry.groups)
      ? entry.groups.includes(group) : entry.group === group;
    const appList = appsFilter === 'all' ? apps : apps.filter((entry) => inGroup(entry, appsFilter));
    const appPageCount = Math.max(1, Math.ceil(appList.length / APPS_PAGE_SIZE));
    appsPage = Math.min(appsPage, appPageCount - 1);
    const shownApps = appList.slice(appsPage * APPS_PAGE_SIZE, (appsPage + 1) * APPS_PAGE_SIZE);
    const itemList = deskFilter === 'all' ? items : items.filter((entry) => inGroup(entry, deskFilter));
    const deskPageCount = Math.max(1, Math.ceil(itemList.length / DESK_PAGE_SIZE));
    deskPage = Math.min(deskPage, deskPageCount - 1);
    const shown = itemList.slice(deskPage * DESK_PAGE_SIZE, (deskPage + 1) * DESK_PAGE_SIZE);
    // Replace the frame only when totals or labels change. Filtering and
    // favorite changes must not detach either tab or the user's focused chip.
    const header = JSON.stringify([doc.documentElement.lang, apps.length, items.length]);
    if (deckHeader !== header) {
      const appCard = mainCardHtml({ region: 'apps', front: officialFront === 'apps', title: translate('workspace.apps'), count: apps.length, apps: true });
      const deskCard = mainCardHtml({ region: 'desk', front: officialFront === 'desk', title: translate('workspace.desk'), count: items.length });
      $('officialMainDeck').innerHTML = officialFront === 'apps' ? deskCard + appCard : appCard + deskCard;
      deckHeader = header;
    }
    renderRows($('appsList'), shownApps);
    renderRows($('deskList'), shown);
    renderChips($('appsChips'), appGroups, appsFilter);
    renderPager($('appsPager'), appList.length, appsPage, APPS_PAGE_SIZE);
    renderChips($('deskChips'), serviceGroups, deskFilter);
    renderPager($('deskPager'), itemList.length, deskPage, DESK_PAGE_SIZE);
    if ($('officialCatalogDialog')?.open) renderExpanded();
  }

  function expandedDefinition() {
    const desk = getServiceDesk();
    const apps = expandedRegion === 'apps';
    return {
      entries: apps ? (desk?.applications || []) : (desk?.serviceItems || []),
      groups: apps
        ? (desk?.applicationGroups || fallbackGroups(APP_GROUPS, APP_GROUP_KEYS))
        : (desk?.serviceGroups || fallbackGroups(DESK_GROUPS, DESK_GROUP_KEYS)),
      title: translate(apps ? 'workspace.apps' : 'workspace.desk'),
    };
  }

  function renderExpanded() {
    if (!expandedRegion) return;
    const definition = expandedDefinition();
    if (expandedFilter !== 'all' &&
        !definition.groups.some(({ id }) => id === expandedFilter)) expandedFilter = 'all';
    $('officialCatalogTitle').textContent = definition.title;
    renderChips($('officialCatalogChips'), definition.groups, expandedFilter);
    const inGroup = (entry) => Array.isArray(entry.groups)
      ? entry.groups.includes(expandedFilter) : entry.group === expandedFilter;
    const entries = expandedFilter === 'all'
      ? definition.entries : definition.entries.filter(inGroup);
    $('officialCatalogCount').textContent = translate('workspace.expandedCount', {
      count: entries.length,
    });
    const list = $('officialCatalogList');
    refreshEntryFocus(list, $('closeOfficialCatalog'), () => {
      list.innerHTML = entries.length ? entries.map(entry => rowHtml(entry)).join('')
        : `<div class="olist-empty">${escapeHtml(translate('workspace.emptyList'))}</div>`;
    });
  }

  function openExpanded(region) {
    expandedRegion = region === 'desk' ? 'desk' : 'apps';
    expandedFilter = expandedRegion === 'apps' ? appsFilter : deskFilter;
    renderExpanded();
    const dialog = $('officialCatalogDialog');
    if (!dialog.open) dialog.showModal();
    playSwitch(dialog, { front: dialog });
    $('closeOfficialCatalog').focus({ preventScroll: true });
  }

  /* ---------------- tabs (§5) ---------------- */

  function updatePlaceholder() {
    input.placeholder = translate(tab === 'official' ? 'workspace.searchOfficial' : 'workspace.searchPersonal');
  }

  function setTab(next, { focus = true } = {}) {
    if (!active()) return;
    if (searching) exitSearch({ restore: false });
    tab = next === 'personal' ? 'personal' : 'official';
    const officialTab = $('serviceTabOfficial');
    const personalTab = $('serviceTabPersonal');
    officialTab.setAttribute('aria-selected', String(tab === 'official'));
    personalTab.setAttribute('aria-selected', String(tab === 'personal'));
    officialTab.tabIndex = tab === 'official' ? 0 : -1;
    personalTab.tabIndex = tab === 'personal' ? 0 : -1;
    const showEl = tab === 'official' ? view : personalView;
    const hideEl = tab === 'official' ? personalView : view;
    hideEl.hidden = true;
    showEl.hidden = false;
    updatePlaceholder();
    if (focus) {
      const target = tab === 'official'
        ? showEl.querySelector('.chip')
        : showEl.querySelector('.pbtn');
      target?.focus({ preventScroll: true });
    }
  }

  /* ---------------- search (§13) ---------------- */

  function officialResults(query) {
    const desk = getServiceDesk();
    const results = [];
    for (const [pool, region] of [
      [desk?.applications, 'workspace.regionApp'],
      [desk?.serviceItems, 'workspace.regionDesk'],
    ]) {
      for (const entry of Array.isArray(pool) ? pool : []) {
        const match = searchPresenter.scoreEntry({
          name: localized(entry, 'Name'),
          aliases: [...(entry.aliases || []), localized(entry, 'Name') === entry.name ? null : entry.name].filter(Boolean),
          useCase: localized(entry, 'UseCase'),
          audience: localized(entry, 'Audience'),
        }, query);
        if (match.value > 0) results.push({ score: match.value, term: match.term, entry, region });
      }
    }
    return results;
  }

  function personalResults(query) {
    const results = [];
    for (const category of getPersonalCategories()) {
      const categoryMatch = searchPresenter.scoreEntry({ name: category.name, aliases: [], useCase: '' }, query);
      if (categoryMatch.value > 0) {
        results.push({ score: categoryMatch.value - 5, term: categoryMatch.term, category });
      }
      for (const site of category.items || []) {
        const siteMatch = searchPresenter.scoreEntry({
          name: site.name,
          aliases: Array.isArray(site.keywords) ? site.keywords : [],
          useCase: site.description || '',
        }, query);
        if (siteMatch.value > 0) results.push({ score: siteMatch.value, term: siteMatch.term, site, category });
      }
    }
    return results;
  }

  function runSearch(query) {
    searchQuery = query;
    if (!searching) {
      searching = true;
      savedScrollTop = doc.querySelector('.content')?.scrollTop || 0;
      view.hidden = true;
      personalView.hidden = true;
      searchView.hidden = false;
    }
    const results = tab === 'official' ? officialResults(query) : personalResults(query);
    const shown = results.sort((a, b) => b.score - a.score).slice(0, SEARCH_RESULT_LIMIT);
    const message = !shown.length ? 'workspace.searchEmpty'
      : shown.length < results.length ? 'workspace.searchLimited' : 'workspace.searchMeta';
    $('searchMeta').textContent = translate(message, { query, count: results.length, shown: shown.length });
    if (results.length) {
      $('searchResults').innerHTML = shown.map(resultRowHtml).join('');
      return;
    }
    const portal = (getServiceDesk()?.applications || []).find((entry) => entry.id === 'app-myportal');
    $('searchResults').innerHTML = portal ? rowHtml(portal, {
      region: 'workspace.regionApp', subtitle: translate('workspace.portalFallback'),
    }) : '';
  }

  function exitSearch({ restore = true, clear = true } = {}) {
    if (!searching) return;
    // A zero offset works on the outgoing results. Nonzero offsets may be
    // clamped until the longer catalog is visible again.
    const content = restore && doc.querySelector('.content');
    if (content && !savedScrollTop) content.scrollTop = 0;
    searching = false;
    if (clear) input.value = '';
    searchView.hidden = true;
    (tab === 'official' ? view : personalView).hidden = false;
    if (content && savedScrollTop) content.scrollTop = savedScrollTop;
  }

  function clearSearch() {
    if (!active() || !searching) return;
    exitSearch();
    input.focus();
  }

  function onSearchKey(event) {
    if (!searching) return;
    const action = searchNavigation(event, () =>
      [input, ...$('searchResults').querySelectorAll('.orow-open, button.srow')]);
    if (!action) return;
    event.preventDefault();
    if (action.clear) clearSearch();
    else action.next?.focus();
  }

  function activateResult(target) {
    const entryId = target.dataset.entryOpen || target.dataset.entryId;
    if (entryId) {
      const entry = entryById(entryId);
      if (entry) openEntryUrl(entry.url);
      return;
    }
    const categoryId = target.dataset.personalCategory;
    if (categoryId) {
      const category = getPersonalCategories().find(item => item.id === categoryId);
      exitSearch();
      if (tab !== 'personal') setTab('personal', { focus: false });
      if (!category || !focusPersonalCard(category.kind, category.id)) input.focus();
      return;
    }
    const siteId = target.dataset.personalSite;
    if (siteId) openDeepLink(siteId, null);
  }

  /* ---------------- render + events ---------------- */

  function render() {
    if (!active()) return;
    updatePlaceholder();
    renderOfficial();
    if (searching) refreshEntryFocus($('searchResults'), input, () => runSearch(input.value.trim()));
  }

  function handleOfficialClick(event) {
    const favorite = event.target.closest('[data-favorite-entry]');
    if (favorite) {
      const entry = entryById(favorite.dataset.favoriteEntry);
      if (entry) onFavoriteEntry(entry);
      return true;
    }
    const open = event.target.closest('[data-entry-open]');
    if (open) {
      const entry = entryById(open.dataset.entryOpen);
      if (entry) openEntryUrl(entry.url);
      return true;
    }
    return false;
  }

  function start() {
    if (started || disposed) return false;
    started = true;
    listen($('serviceTabOfficial'), 'click', () => setTab('official'));
    listen($('serviceTabPersonal'), 'click', () => setTab('personal'));
    listen(doc.querySelector('.ws-tabs'), 'keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' &&
          event.key !== 'Home' && event.key !== 'End') return;
      const tabs = [$('serviceTabOfficial'), $('serviceTabPersonal')];
      const current = tabs.indexOf(event.target);
      if (current < 0) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1 - current;
      setTab(next === 0 ? 'official' : 'personal', { focus: false });
      tabs[next].focus({ preventScroll: true });
    });
    listen($('createCategory'), 'click', () => onCreateCategory());
    listen($('manageResources'), 'click', () => onToggleOrganize());
    listen($('officialMainDeck'), 'click', (event) => {
      const main = event.target.closest('[data-official-main-action]');
      if (main) {
        drawOfficialCard(main.dataset.officialMainAction);
        return;
      }
      const more = event.target.closest('[data-official-more]');
      if (more) { openExpanded(more.dataset.officialMore); return; }
      const chip = event.target.closest('.chip');
      if (chip) {
        const region = chip.closest('[data-official-region]')?.dataset.officialRegion;
        if (region === 'apps') { appsFilter = chip.dataset.group; appsPage = 0; }
        else { deskFilter = chip.dataset.group; deskPage = 0; }
        renderOfficial();
        return;
      }
      const page = event.target.closest('[data-page-index]');
      if (page) {
        const region = page.closest('[data-official-region]')?.dataset.officialRegion;
        if (region === 'apps') appsPage = Number(page.dataset.pageIndex);
        else deskPage = Number(page.dataset.pageIndex);
        renderOfficial();
        return;
      }
      handleOfficialClick(event);
    });
    listen($('searchResults'), 'click', (event) => {
      if (handleOfficialClick(event)) return;
      const row = event.target.closest('.srow');
      if (row) activateResult(row);
    });
    listen($('closeOfficialCatalog'), 'click', () => $('officialCatalogDialog').close());
    listen($('officialCatalogChips'), 'click', (event) => {
      const chip = event.target.closest('.chip');
      if (!chip) return;
      expandedFilter = chip.dataset.group;
      renderExpanded();
    });
    listen($('officialCatalogList'), 'click', handleOfficialClick);
    listen($('officialCatalogDialog'), 'close', () => {
      if ($('officialCatalogDialog').open) return;
      expandedRegion = null;
      expandedFilter = 'all';
    });
    listen($('clearServiceSearch'), 'click', clearSearch);
    listen($('searchResults'), 'keydown', onSearchKey);
    listen(input, 'input', () => {
      const query = input.value.trim();
      if (!query) { exitSearch(); return; }
      if (!searching || query !== searchQuery) runSearch(query);
    });
    listen(input, 'keydown', onSearchKey);
    render();
    setTab('official', { focus: false });
    return true;
  }

  function dispose() {
    if (disposed) return false;
    disposed = true;
    const errors = [], clean = callback => { try { callback(); } catch (error) { errors.push(error); } };
    for (const cleanup of cleanups.splice(0).reverse()) clean(cleanup);
    projection.dispose();
    const dialog = $('officialCatalogDialog');
    if (dialog.open) { try { dialog.close(); } catch {} }
    searching = false; searchQuery = ''; expandedRegion = null; expandedFilter = 'all'; deckHeader = null;
    clean(() => { input.value = ''; searchView.hidden = true; $('searchMeta').textContent = ''; });
    for (const id of ['officialMainDeck', 'searchResults', 'officialCatalogList', 'officialCatalogChips']) {
      clean(() => { $(id).replaceChildren(); });
    }
    if (errors.length) throw new AggregateError(errors, 'service workspace cleanup failed');
    return true;
  }

  return Object.freeze({
    activeTab: () => tab,
    clearSearch,
    focusSearch: () => { if (active()) input.focus(); },
    isSearching: () => searching,
    render,
    setTab,
    start,
    dispose,
  });
}
