(function initializeCampusServiceWorkspace(root, factory) {
  const api = factory(
    typeof module !== 'undefined' && module.exports ? require('./campus-search-presenter') : root.campusSearchPresenter,
    typeof module !== 'undefined' && module.exports ? require('./campus-workspace-model') : root.campusWorkspaceModel,
    typeof module !== 'undefined' && module.exports ? require('./components/card-board/card-board-motion') : root.cardBoardMotion,
    typeof module !== 'undefined' && module.exports ? require('./components/card-board/card-board-icons') : root.cardBoardIcons,
  );
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.campusServiceWorkspace = api;
})(typeof self !== 'undefined' ? self : globalThis, function campusServiceWorkspaceFactory(searchPresenter, workspaceModel, motion, icons) {
  'use strict';

  if (!searchPresenter?.scoreEntry || !searchPresenter?.highlight || !workspaceModel?.searchNavigation) {
    throw new TypeError('campus service workspace search dependencies are required');
  }

  // §5: the tab state is private to the sites-and-services module; the
  // schedule/loans/news modules are never rebuilt on a switch.
  const APP_GROUPS = ['collab', 'teach', 'life', 'ai'];
  const DESK_GROUPS = ['academic', 'research', 'life'];
  const APP_GROUP_KEYS = { collab: 'workspace.groupCollab', teach: 'workspace.groupTeach', life: 'workspace.groupLife', ai: 'workspace.groupAi' };
  const DESK_GROUP_KEYS = { academic: 'workspace.groupAcademic', research: 'workspace.groupResearch', life: 'workspace.groupLife' };
  const DESK_PAGE_SIZE = 6;
  const APPS_PAGE_SIZE = 12;
  const SEARCH_RESULT_LIMIT = 10;

  function create({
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
  } = {}) {
    for (const dependency of [translate, escapeHtml, getServiceDesk, getPersonalCategories,
      openEntryUrl, openDeepLink, isEntryFavorite, onFavoriteEntry, onCreateCategory,
      onToggleOrganize, focusPersonalCard]) {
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
    const rowMarkup = new WeakMap();
    let expandedRegion = null;
    let expandedFilter = 'all';
    let started = false;

    const english = () => String(doc.documentElement.lang || '').toLowerCase().startsWith('en');
    const localized = (entry, field) => {
      const bag = entry?.[`localized${field}`];
      const plainField = `${field.charAt(0).toLowerCase()}${field.slice(1)}`;
      return (english() ? bag?.en : bag?.zh) || entry?.[plainField] || entry?.[field] || '';
    };
    const isReduced = () => doc.defaultView
      ?.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

    /* ---------------- official service desk (§6/§7, option A) ---------------- */

    function favoriteButtonHtml(entry) {
      const favorite = isEntryFavorite(entry) === true;
      const label = translate(favorite
        ? 'workspace.favoriteManage' : 'workspace.favoriteToCategory');
      return `<button class="orow-favorite${favorite ? ' active' : ''}" type="button"`
        + ` data-favorite-entry="${escapeHtml(entry.id)}" aria-pressed="${favorite}"`
        + ` aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">${favorite ? '★' : '☆'}</button>`;
    }

    const categoryIcons = new Map([
      ['app-myportal', 'gateway'], ['app-library', 'library'], ['app-sis', 'staff'],
      ['app-hpc2', 'terminal'], ['app-hpc-docs', 'documents'], ['app-eform', 'documents'],
      ['app-teams', 'people'], ['app-outlook', 'mail'], ['app-sfs', 'student-finance'],
      ['app-klms', 'layers'], ['app-exam', 'diploma'], ['app-calendar', 'calendar'],
      ['app-class-schedule', 'calendar'], ['svc-offcampus-research', 'research'], ['svc-graduation', 'diploma'],
      ['svc-reimbursement', 'expenses'], ['svc-transcript', 'documents'], ['svc-travel', 'career'],
      ['svc-enrollment-cert', 'staff'], ['svc-supervisor-change', 'newcomer'],
      ['academic', 'courses'], ['teach', 'courses'], ['life', 'campus-life'], ['ai', 'labs'],
      ['collab', 'tools'], ['research', 'research'],
    ]);

    function rowHtml(entry, { region, term, subtitle } = {}) {
      const category = categoryIcons.get(entry.id) || categoryIcons.get(entry.group || entry.groups?.[0]) || 'documents';
      const name = localized(entry, 'Name');
      const useCase = subtitle || localized(entry, 'UseCase');
      const label = [name, useCase].filter(Boolean).join(english() ? ', ' : '，');
      return `<div class="orow${region ? ' srow' : ''}" data-entry-id="${escapeHtml(entry.id)}">`
        + `<button class="orow-open" type="button" data-entry-open="${escapeHtml(entry.id)}"`
        + ` aria-label="${escapeHtml(label)}">`
        + `<span class="orow-icon" aria-hidden="true">${icons.siteIcon({ category })}</span>`
        + `<span class="orow-main"><span class="orow-name">${searchPresenter.highlight(name, term, escapeHtml)}</span>`
        + `<span class="orow-sub">${searchPresenter.highlight(useCase, term, escapeHtml)}</span></span></button>`
        + (region ? `<span class="srow-aud">${escapeHtml(localized(entry, 'Audience'))}</span>`
          + `<span class="srow-region">${escapeHtml(translate(region))}</span>` : '')
        + favoriteButtonHtml(entry)
        + '</div>';
    }

    function entryById(entryId) {
      const desk = getServiceDesk();
      return [...(desk?.applications || []), ...(desk?.serviceItems || [])]
        .find((candidate) => candidate.id === entryId) || null;
    }

    function fallbackGroups(groups, keyMap) {
      return groups.map((id) => ({ id, name: translate(keyMap[id]) }));
    }

    function renderChips(el, groups, active) {
      const defs = [['all', translate('workspace.groupAll')],
        ...groups.map((group) => [group.id, group.name])];
      const chips = [...(el.children || [])];
      if (chips.length === defs.length && chips.every((chip, index) =>
        chip.dataset.group === defs[index][0] && chip.textContent === defs[index][1])) {
        for (const chip of chips) {
          const pressed = String(chip.dataset.group === active);
          if (chip.getAttribute('aria-pressed') !== pressed) chip.setAttribute('aria-pressed', pressed);
        }
        return;
      }
      el.replaceChildren(...defs.map(([key, label]) => {
        const chip = doc.createElement('button');
        chip.type = 'button';
        chip.className = 'chip';
        chip.textContent = label;
        chip.dataset.group = key;
        chip.setAttribute('aria-pressed', String(key === active));
        return chip;
      }));
    }

    function renderPager(element, total, page, pageSize) {
      const pageCount = Math.ceil(total / pageSize);
      if (element.children?.length === pageCount) {
        for (const button of element.children) {
          const selected = Number(button.dataset.pageIndex) === page;
          if (selected && !button.hasAttribute('aria-current')) button.setAttribute('aria-current', 'page');
          if (!selected && button.hasAttribute('aria-current')) button.removeAttribute('aria-current');
        }
        return;
      }
      element.hidden = pageCount <= 1;
      element.replaceChildren(...Array.from({ length: pageCount }, (_, index) => {
        const button = doc.createElement('button');
        button.type = 'button';
        button.className = 'portal-page';
        button.dataset.pageIndex = String(index);
        button.setAttribute('aria-label', translate('workspace.page', {
          page: index + 1, count: pageCount,
        }));
        if (index === page) button.setAttribute('aria-current', 'page');
        return button;
      }));
    }

    function renderRows(element, entries) {
      const html = entries.length ? entries.map(entry => rowHtml(entry)).join('')
        : `<div class="olist-empty">${escapeHtml(translate('workspace.emptyList'))}</div>`;
      if (rowMarkup.get(element) === html) return;
      refreshEntryFocus(element, input, () => { element.innerHTML = html; });
      rowMarkup.set(element, html);
    }

    function mainCardHtml({ region, title, count, apps = false }) {
      const front = officialFront === region;
      const body = `<div class="official-main-card-body"><div class="chips" id="${region}Chips" role="group"></div>`
        + `<div class="orow-list${apps ? ' orow-list-apps' : ' orow-list-desk'}" id="${region}List">`
        + `</div><div class="portal-pager" id="${region}Pager" role="navigation"`
        + ` aria-label="${escapeHtml(translate(apps ? 'workspace.appsPagination' : 'workspace.deskPagination'))}" hidden></div></div>`;
      return `<article class="official-main-card${front ? ' is-front' : ' is-back'}" data-official-region="${region}">`
        + `<header class="official-main-card-head"><button class="official-main-tab" type="button" role="tab"`
        + ` aria-selected="${front}" data-official-main-action="${region}"><span>${escapeHtml(title)}</span>`
        + `<small>${count}</small></button>`
        + `<button class="ocard-more" type="button" data-official-more="${region}">${escapeHtml(translate('workspace.more'))}</button>`
        + `</header>${body}</article>`;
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
      void motion.animateSwitch(deck, { front: deck.querySelector('.is-front'), back: deck.querySelector('.is-back') });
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
        const appCard = mainCardHtml({ region: 'apps', title: translate('workspace.apps'), count: apps.length, apps: true });
        const deskCard = mainCardHtml({ region: 'desk', title: translate('workspace.desk'), count: items.length });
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

    function refreshEntryFocus(container, fallback, redraw) {
      const focus = doc.activeElement;
      const owned = container.contains?.(focus);
      const attribute = ['data-entry-open', 'data-favorite-entry', 'data-personal-category', 'data-personal-site']
        .find(name => focus?.hasAttribute?.(name));
      const key = attribute && focus.getAttribute(attribute);
      redraw();
      if (!owned) return;
      const replacement = attribute && [...container.querySelectorAll('[' + attribute + ']')]
        .find(node => node.getAttribute(attribute) === key);
      (replacement || fallback).focus({ preventScroll: true });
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
      void motion.animateSwitch(dialog, { front: dialog });
      $('closeOfficialCatalog').focus({ preventScroll: true });
    }

    /* ---------------- tabs (§5) ---------------- */

    function updatePlaceholder() {
      input.placeholder = translate(tab === 'official' ? 'workspace.searchOfficial' : 'workspace.searchPersonal');
    }

    function setTab(next, { focus = true } = {}) {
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
      // Toggling hidden restarts the entry transition without a forced layout.
      if (!isReduced()) showEl.classList.add('ws-view-enter');
      else showEl.classList.remove('ws-view-enter');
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

    function resultRowHtml(result) {
      if (result.entry) return rowHtml(result.entry, result);
      const { site, category, term } = result;
      const item = site || category;
      const subtitle = site ? category.name
        : translate('workspace.categoryResult', { count: (category.items || []).length });
      return `<button type="button" class="orow srow" data-personal-${site ? 'site' : 'category'}="${escapeHtml(item.id)}">`
        + `<span class="orow-icon" aria-hidden="true">${icons.siteIcon({ category: site ? site.category : 'layers' })}</span>`
        + `<span class="orow-main"><span class="orow-name">${searchPresenter.highlight(item.name, term, escapeHtml)}</span>`
        + `<span class="orow-sub">${escapeHtml(subtitle)}</span></span>`
        + `<span class="srow-region">${escapeHtml(translate('workspace.regionPersonal'))}</span>`
        + '</button>';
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
      searching = false;
      if (clear) input.value = '';
      searchView.hidden = true;
      (tab === 'official' ? view : personalView).hidden = false;
      if (restore) {
        const content = doc.querySelector('.content');
        if (content) content.scrollTop = savedScrollTop;
      }
    }

    function clearSearch() {
      if (!searching) return;
      exitSearch();
      input.focus();
    }

    function onSearchKey(event) {
      if (!searching) return;
      const action = workspaceModel.searchNavigation(event, () =>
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
      if (started) return false;
      started = true;
      $('serviceTabOfficial').addEventListener('click', () => setTab('official'));
      $('serviceTabPersonal').addEventListener('click', () => setTab('personal'));
      doc.querySelector('.ws-tabs')?.addEventListener('keydown', (event) => {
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
      $('createCategory').addEventListener('click', () => onCreateCategory());
      $('manageResources').addEventListener('click', () => onToggleOrganize());
      $('officialMainDeck').addEventListener('click', (event) => {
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
      $('searchResults').addEventListener('click', (event) => {
        if (handleOfficialClick(event)) return;
        const row = event.target.closest('.srow');
        if (row) activateResult(row);
      });
      $('closeOfficialCatalog').addEventListener('click', () => $('officialCatalogDialog').close());
      $('officialCatalogChips').addEventListener('click', (event) => {
        const chip = event.target.closest('.chip');
        if (!chip) return;
        expandedFilter = chip.dataset.group;
        renderExpanded();
      });
      $('officialCatalogList').addEventListener('click', handleOfficialClick);
      $('officialCatalogDialog').addEventListener('close', () => {
        expandedRegion = null;
        expandedFilter = 'all';
      });
      $('clearServiceSearch').addEventListener('click', clearSearch);
      $('searchResults').addEventListener('keydown', onSearchKey);
      input.addEventListener('input', () => {
        const query = input.value.trim();
        if (!query) { exitSearch(); return; }
        if (!searching || query !== searchQuery) runSearch(query);
      });
      input.addEventListener('keydown', onSearchKey);
      render();
      return true;
    }

    return Object.freeze({
      activeTab: () => tab,
      clearSearch,
      focusSearch: () => input.focus(),
      isSearching: () => searching,
      render,
      setTab,
      start,
    });
  }

  return Object.freeze({ create });
});
