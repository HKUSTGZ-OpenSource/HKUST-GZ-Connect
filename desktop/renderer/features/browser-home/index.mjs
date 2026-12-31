import * as model from '../../components/workspace-model/index.mjs';
import { I18N } from './locales.mjs';
import { createMutations } from './mutations.mjs';
import { createView } from './view.mjs';

export function create({
  window, document, createBoard, siteIcon,
  command: sendCommand, request, onState, onFocus, layout = {},
} = {}) {
  if (!window || !document ||
      [createBoard, siteIcon, sendCommand, request, onState, onFocus].some(value => typeof value !== 'function')) {
    throw new TypeError('browser home dependencies are incomplete');
  }
  let state = null, started = false, disposed = false;
  let navigation = model.normalizeNavigation({ screen: 'home' });
  let editingGroupId = null, primaryView = 'workspace';
  let servicePage = 0, searchPage = 0, groupDialogRevision = 0;
  let workspaceBoardFeature = null, workspaceFeedback = null, pendingFocus = null;
  let observer = null, layoutRenderFrame = null, layoutRevision = 0, lastLayoutSignature = '';
  const cleanups = [];
  const active = () => started && !disposed;
  const $ = id => document.getElementById(id);
  const text = () => I18N[state?.locale === 'en' ? 'en' : 'zh'];
  const command = (name, payload = {}) => active() && sendCommand(name, payload) === true;
  const categoryLabel = (id, labelKey) => id === 'gateway' ? text().starter : text()[labelKey];
  const mutations = createMutations({
    request, getText: text, isActive: active,
    onFeedback(message) {
      if (!active() || !workspaceFeedback) return;
      workspaceFeedback.textContent = message || '';
      workspaceFeedback.hidden = !message;
    },
  });
  const { mutate } = mutations;
  const view = createView({ document, window, model, getState: () => state,
    text, command, mutate, mutations, siteIcon, isActive: active });
  const { pageCapacity, renderGrid } = view;
  function listen(target, type, handler) {
    const callback = event => { if (active()) return handler(event); };
    target.addEventListener(type, callback);
    cleanups.push(() => target.removeEventListener(type, callback));
  }
  function subscribe(register, handler) {
    const cleanup = register(handler);
    if (typeof cleanup === 'function') cleanups.push(cleanup);
  }
  function renderHome(focusFirst = false) {
    if (!active() || !state) return;
    const primaryLabels = {
      workspace: text().primaryWorkspace,
      recent: text().primaryRecent,
      catalog: text().primaryCatalog,
    };
    for (const control of document.querySelectorAll('[data-primary-view]')) {
      const active = control.dataset.primaryView === primaryView;
      control.textContent = primaryLabels[control.dataset.primaryView];
      control.classList.toggle('active', active);
      control.setAttribute('aria-current', active ? 'page' : 'false');
    }

    const cardMode = workspaceBoardFeature.render(primaryView);
    $('serviceViewGrid').hidden = cardMode;
    $('servicePager').hidden = cardMode;
    $('serviceViewTitle').closest('.view-heading').hidden = cardMode;
    $('openManage').hidden = primaryView === 'recent';
    if (cardMode) {
      $('quickCreateGroup').hidden = primaryView !== 'workspace';
      $('quickCreateGroup').textContent = text().createGroup;
      return;
    }

    const recent = state.resources.filter(({ category, lastOpenedAt }) =>
      category !== 'gateway' && Number.isSafeInteger(lastOpenedAt))
      .sort((left, right) => right.lastOpenedAt - left.lastOpenedAt);
    $('quickCreateGroup').hidden = true;
    $('serviceViewTitle').textContent = text().recent;
    $('serviceViewCount').textContent = String(recent.length);
    servicePage = renderGrid($('serviceViewGrid'), $('servicePager'), recent, servicePage, index => {
      servicePage = index; renderHome(true);
    }, focusFirst);
  }

  function renderSearch(focusFirst = false) {
    const results = model.searchResources(state.resources, navigation.query);
    $('searchTitle').textContent = text().searchResults.replace('{query}', () => navigation.query);
    $('workspaceEmpty').hidden = results.length > 0;
    searchPage = renderGrid($('searchGrid'), $('searchPager'), results, searchPage, index => {
      searchPage = index; renderSearch(true);
    }, focusFirst);
  }

  function syncText() {
    const strings = text();
    $('workspaceCrest').hidden = state.bundledAssetKey !== 'hkustgz-logo' || state.unverified !== false;
    document.documentElement.lang = state.locale === 'en' ? 'en' : 'zh-CN';
    document.title = `${strings.title} · ${state.schoolName}`;
    $('primaryTabs').setAttribute('aria-label', strings.title);
    $('servicePager').setAttribute('aria-label', strings.servicePages);
    $('searchPager').setAttribute('aria-label', strings.searchPages);
    $('clearWorkspaceSearch').textContent = strings.clear;
    $('emptyTitle').textContent = strings.noMatch;
    $('emptyHint').textContent = strings.noMatchHint;
    $('clearWorkspaceFilter').textContent = strings.clearSearch;
    $('groupNameLabel').textContent = strings.groupName;
    $('cancelGroup').textContent = strings.cancel;
    $('saveGroup').textContent = strings.save;
  }

  function render({ focusSearch = false } = {}) {
    if (!active() || !state) return;
    syncText();
    const searchMode = Boolean(navigation.query);
    $('searchScreen').hidden = !searchMode;
    $('homeScreen').hidden = searchMode;
    $('clearWorkspaceSearch').hidden = !navigation.query;
    if (searchMode) renderSearch(focusSearch);
    else renderHome();
  }

  function openGroupDialog(group = null) {
    if (!active()) return false;
    groupDialogRevision += 1;
    editingGroupId = group?.id || null;
    $('groupDialogTitle').textContent = group ? text().renameTitle : text().createTitle;
    $('groupName').value = group?.name || '';
    $('groupError').textContent = '';
    $('saveGroup').disabled = false;
    $('groupDialog').showModal();
    $('groupName').focus();
  }

  function clearSearch() {
    if (!active()) return;
    searchPage = 0;
    navigation = model.normalizeNavigation({ screen: 'home' }); render();
    const tab = $('primaryTabs').querySelector('[aria-current="page"]:enabled');
    (tab || $('openManage')).focus();
  }
  function receiveFocus({ target, query = '' }) {
    if (!active()) return;
    if (!state) { pendingFocus = { target, query }; return; }
    if (target === 'search') {
      const normalized = query.trim().toLocaleLowerCase();
      const group = normalized && state.groups.find(({ name }) =>
        name.toLocaleLowerCase().includes(normalized));
      if (group) {
        primaryView = 'workspace'; servicePage = 0;
        navigation = model.normalizeNavigation({ screen: 'home' });
        render();
        workspaceBoardFeature.focusPersonalCollection(group.id);
      } else if (query) {
        navigation = model.normalizeNavigation({ screen: 'home', query });
        searchPage = 0; render({ focusSearch: true });
      } else {
        command('focus-address');
      }
    } else if (target === 'manage') {
      navigation = model.normalizeNavigation({ screen: 'home' });
      render();
      workspaceBoardFeature.enterEdit();
    }
  }

  function scheduleLayoutRender() {
    if (!active()) return;
    const revision = ++layoutRevision;
    if (layoutRenderFrame !== null) window.cancelAnimationFrame(layoutRenderFrame);
    layoutRenderFrame = window.requestAnimationFrame(() => {
      if (!active() || revision !== layoutRevision) return;
      layoutRenderFrame = null;
      const signature = String(pageCapacity());
      if (!state || signature === lastLayoutSignature) return;
      lastLayoutSignature = signature;
      if (navigation.query) renderSearch();
      else if (primaryView === 'recent') renderHome();
    });
  }

  function start() {
    if (started || disposed) return false;
    started = true;
    workspaceBoardFeature = createBoard({ window, document,
      getState: () => state, getText: text, categoryLabel, mutate, command, layout });
    workspaceFeedback = document.createElement('p');
    workspaceFeedback.id = 'workspaceMutationFeedback';
    workspaceFeedback.setAttribute('role', 'alert');
    workspaceFeedback.setAttribute('aria-live', 'polite');
    workspaceFeedback.hidden = true;
    document.querySelector('.workspace-shell')?.prepend(workspaceFeedback);
    listen($('primaryTabs'), 'click', (event) => {
      const control = event.target.closest('[data-primary-view]');
      if (!control) return;
      primaryView = control.dataset.primaryView;
      servicePage = 0; renderHome();
    });
    listen($('openManage'), 'click', () => {
      workspaceBoardFeature.toggleEdit();
    });
    listen($('quickCreateGroup'), 'click', () => openGroupDialog());
    listen($('clearWorkspaceSearch'), 'click', clearSearch);
    listen($('clearWorkspaceFilter'), 'click', clearSearch);
    listen($('cancelGroup'), 'click', () => $('groupDialog').close('cancel'));
    listen($('groupDialog'), 'close', () => {
      if ($('groupDialog').open) return;
      groupDialogRevision += 1;
      editingGroupId = null;
    });
    listen($('groupDialog').querySelector('form'), 'submit', async (event) => {
      event.preventDefault();
      if (!$('groupDialog').open || $('saveGroup').disabled) return;
      const name = $('groupName').value.trim();
      if (!name || name.length > 30) {
        $('groupError').textContent = text().invalidGroupName;
        return;
      }
      const dialogRevision = groupDialogRevision;
      const groupId = editingGroupId;
      $('saveGroup').disabled = true;
      const result = await mutate(groupId ? 'rename-group' : 'create-group', groupId
        ? { groupId, name } : { name });
      if (!active() || dialogRevision !== groupDialogRevision || !$('groupDialog').open) return;
      $('saveGroup').disabled = false;
      if (result?.ok) $('groupDialog').close();
      else $('groupError').textContent = result?.error || text().mutationFailed;
    });
    listen(document, 'keydown', (event) => {
      if (event.defaultPrevented || event.isComposing || document.querySelector('dialog[open]')) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault(); command('focus-address'); return;
      }
      if (navigation.query) {
        const action = model.searchNavigation(event, () =>
          [$('clearWorkspaceSearch'), ...$('searchGrid').querySelectorAll('.resource-open')]);
        if (!action) return;
        event.preventDefault();
        if (action.clear) clearSearch();
        else action.next?.focus();
        return;
      }
      if (primaryView !== 'recent' || (event.target instanceof window.Element && event.target.closest('input, select, button, dialog'))) return;
      if (event.key === 'ArrowLeft' && servicePage > 0) {
        event.preventDefault(); servicePage -= 1; renderHome();
      } else if (event.key === 'ArrowRight') {
        const next = document.querySelector('#servicePager .pager-button:last-child:not(:disabled)');
        if (next) { event.preventDefault(); next.click(); }
      }
    });
    observer = new window.ResizeObserver(scheduleLayoutRender);
    observer.observe(document.querySelector('.workspace-shell'));
    listen(window, 'resize', scheduleLayoutRender);
    subscribe(onState, next => {
      if (!active()) return;
      state = next;
      render();
      void workspaceBoardFeature.reload({ ifNeeded: true });
      if (pendingFocus) { const focus = pendingFocus; pendingFocus = null; receiveFocus(focus); }
    });
    subscribe(onFocus, receiveFocus);
    command('ready');
    return true;
  }

  function dispose() {
    if (disposed) return false;
    disposed = true;
    groupDialogRevision += 1; layoutRevision += 1;
    pendingFocus = null;
    const errors = [], clean = callback => { try { callback(); } catch (error) { errors.push(error); } };
    for (const cleanup of cleanups.splice(0).reverse()) clean(cleanup);
    if (layoutRenderFrame !== null) clean(() => window.cancelAnimationFrame(layoutRenderFrame));
    layoutRenderFrame = null;
    clean(() => observer?.disconnect());
    clean(() => mutations.dispose());
    clean(() => view.dispose());
    clean(() => workspaceBoardFeature?.dispose());
    clean(() => { if ($('groupDialog').open) $('groupDialog').close(); });
    clean(() => { $('groupName').value = ''; $('groupError').textContent = ''; $('saveGroup').disabled = false; });
    clean(() => workspaceFeedback?.remove());
    for (const id of ['serviceViewGrid', 'servicePager', 'searchGrid', 'searchPager']) clean(() => $(id).replaceChildren());
    state = null; editingGroupId = null; workspaceBoardFeature = null;
    if (errors.length) throw new AggregateError(errors, 'browser home cleanup failed');
    return true;
  }
  return Object.freeze({ start, dispose, mutate, openGroupDialog });
}
