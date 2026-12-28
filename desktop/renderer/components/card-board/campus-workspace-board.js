(function initializeCampusWorkspaceCardBoard(root, factory) {
  const api = factory(root?.cardBoardController);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.campusWorkspaceCardBoard = api;
})(typeof self !== 'undefined' ? self : globalThis, function campusWorkspaceCardBoardFactory(controller) {
  'use strict';

  function create({
    window,
    document,
    workspaceModel,
    getState,
    getText,
    categoryLabel,
    mutate,
    command,
    layout = {},
    controller: boardController = controller,
  } = {}) {
    if (!window || !document || !workspaceModel || !boardController ||
        [getState, getText, categoryLabel, mutate, command].some((value) => typeof value !== 'function')) {
      throw new TypeError('Campus Workspace Card Board dependencies are incomplete');
    }
    const byId = (id) => document.getElementById(id);
    const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[character]));
    let catalogBoard = null;
    let personalBoard = null;
    let currentPrimaryView = 'workspace';
    let projected = null;
    let scope = {};
    let disposed = false;
    const cleanups = [];

    function adapter() {
      if (![layout.get, layout.commit, layout.reset].every(method => typeof method === 'function')) return null;
      return Object.freeze({
        get: () => disposed ? null : layout.get(),
        commit: payload => disposed ? null : layout.commit(payload),
        reset: payload => disposed ? null : layout.reset(payload),
      });
    }

    function syncDocument(nextDocument, source) {
      if (disposed) return;
      if (source !== 'browser-catalog') catalogBoard.setDocument(nextDocument);
      if (source !== 'browser-personal') personalBoard.setDocument(nextDocument);
    }

    function syncEditState(editing) {
      if (disposed) return;
      const text = getText();
      byId('openManage').textContent = editing ? text.save : text.manage;
      byId('openManage').setAttribute('aria-pressed', String(editing));
      document.querySelectorAll('[data-primary-view]').forEach((button) => { button.disabled = editing; });
    }

    function ensure() {
      if (disposed || catalogBoard) return;
      const shared = {
        adapter: adapter(),
        layout: {},
        escapeHtml,
        translate: (key) => {
          const text = getText();
          if (key === 'workspace.more') return text.more;
          if (key === 'resources.routeDirect') return text.direct;
          if (key === 'resources.routeCampus') return text.campus;
          if (key === 'resources.favorite') return text.favorite;
          if (key === 'resources.unfavorite') return text.unfavorite;
          return key;
        },
        onDocument: syncDocument,
        onEditingChange: syncEditState,
      };
      catalogBoard = boardController.create({
        ...shared,
        container: byId('workspaceCatalogBoardHost'),
        toolbar: byId('workspaceCatalogEditToolbar'),
        boardId: 'browser-catalog',
      });
      personalBoard = boardController.create({
        ...shared,
        container: byId('workspacePersonalBoardHost'),
        toolbar: byId('workspacePersonalEditToolbar'),
        boardId: 'browser-personal',
      });
      for (const host of [byId('workspaceCatalogBoardHost'), byId('workspacePersonalBoardHost')]) {
        const handler = (event) => {
          if (disposed) return;
          const resourceId = event.target.closest('[data-card-resource-id]')?.dataset.cardResourceId;
          const action = event.target.closest('[data-resource-action]')?.dataset.resourceAction;
          if (!resourceId || !action) return;
          if (action === 'open') command('open-resource', { resourceId });
          else if (action === 'favorite') void mutate('toggle-favorite', { resourceId });
        };
        host.addEventListener('click', handler);
        cleanups.push(() => host.removeEventListener('click', handler));
      }
      const unsubscribe = layout.onChanged?.(syncDocument);
      if (typeof unsubscribe === 'function') cleanups.push(unsubscribe);
    }

    function active(primaryView = currentPrimaryView) {
      return primaryView === 'catalog' ? catalogBoard : personalBoard;
    }

    function syncData() {
      if (disposed) return;
      const state = getState();
      if (!state || projected === state) return;
      // A page belongs to its own Workspace. Also retire projections if the
      // supplied profile presentation changes within this page.
      if (projected && ['schoolName', 'unverified', 'bundledAssetKey', 'officialPortalResourceId']
        .some(key => projected[key] !== state[key])) scope = {};
      projected = state;
      const builtins = state.resources.filter(({ builtin }) => builtin === true);
      const official = workspaceModel.officialCategories(builtins, categoryLabel);
      const personal = workspaceModel.personalCategories(state.resources, state.groups, getText().ungrouped);
      catalogBoard.setData({ categories: official, scope });
      personalBoard.setData({ categories: personal, scope });
    }

    function render(primaryView) {
      if (disposed) return false;
      currentPrimaryView = primaryView;
      ensure();
      syncData();
      const cardMode = primaryView !== 'recent';
      byId('workspaceCardBoard').hidden = !cardMode;
      byId('workspaceCardBoardCatalog').hidden = primaryView !== 'catalog';
      byId('workspaceCardBoardPersonal').hidden = primaryView !== 'workspace';
      if (cardMode) syncEditState(active(primaryView)?.isEditing() === true);
      return cardMode;
    }

    async function reload(options) {
      if (disposed) return null;
      ensure();
      syncData();
      if (catalogBoard.isEditing() || personalBoard.isEditing()) return null;
      const result = await catalogBoard.load(options);
      return disposed ? null : result;
    }

    return Object.freeze({
      active: primaryView => disposed ? null : active(primaryView),
      enterEdit() { if (disposed) return false; ensure(); active()?.enterEdit(); },
      focusPersonalCollection(groupId) { if (disposed) return false; ensure(); return personalBoard.focusCard('user-collection', groupId); },
      isEditing: () => catalogBoard?.isEditing() || personalBoard?.isEditing() || false,
      reload,
      render,
      dispose() {
        if (disposed) return false;
        disposed = true;
        const errors = [], clean = callback => { try { callback(); } catch (error) { errors.push(error); } };
        for (const cleanup of cleanups.splice(0).reverse()) clean(cleanup);
        clean(() => catalogBoard?.destroy());
        clean(() => personalBoard?.destroy());
        for (const id of ['workspaceCatalogBoardHost', 'workspacePersonalBoardHost', 'workspaceCatalogEditToolbar', 'workspacePersonalEditToolbar']) {
          clean(() => byId(id).replaceChildren());
        }
        projected = null; scope = {};
        if (errors.length) throw new AggregateError(errors, 'browser home board cleanup failed');
        return true;
      },
      toggleEdit() { if (disposed) return false; ensure(); return active()?.toggleEdit(); },
    });
  }

  return Object.freeze({ create });
});
