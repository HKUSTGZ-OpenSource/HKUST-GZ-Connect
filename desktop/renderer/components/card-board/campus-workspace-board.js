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
  } = {}) {
    if (!window || !document || !workspaceModel || !controller ||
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

    function adapter() {
      if (![window.campusWorkspace?.getLayout, window.campusWorkspace?.commitLayout, window.campusWorkspace?.resetLayout]
        .every((method) => typeof method === 'function')) return null;
      return Object.freeze({
        get: () => window.campusWorkspace.getLayout(),
        commit: (payload) => window.campusWorkspace.commitLayout(payload),
        reset: (payload) => window.campusWorkspace.resetLayout(payload),
      });
    }

    function syncDocument(nextDocument, source) {
      if (source !== 'browser-catalog') catalogBoard.setDocument(nextDocument);
      if (source !== 'browser-personal') personalBoard.setDocument(nextDocument);
    }

    function syncEditState(editing) {
      const text = getText();
      byId('openManage').textContent = editing ? text.save : text.manage;
      byId('openManage').setAttribute('aria-pressed', String(editing));
      document.querySelectorAll('[data-primary-view]').forEach((button) => { button.disabled = editing; });
    }

    function ensure() {
      if (catalogBoard) return;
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
      catalogBoard = controller.create({
        ...shared,
        container: byId('workspaceCatalogBoardHost'),
        toolbar: byId('workspaceCatalogEditToolbar'),
        boardId: 'browser-catalog',
      });
      personalBoard = controller.create({
        ...shared,
        container: byId('workspacePersonalBoardHost'),
        toolbar: byId('workspacePersonalEditToolbar'),
        boardId: 'browser-personal',
      });
      for (const host of [byId('workspaceCatalogBoardHost'), byId('workspacePersonalBoardHost')]) {
        host.addEventListener('click', (event) => {
          const resourceId = event.target.closest('[data-card-resource-id]')?.dataset.cardResourceId;
          const action = event.target.closest('[data-resource-action]')?.dataset.resourceAction;
          if (!resourceId || !action) return;
          if (action === 'open') command('open-resource', { resourceId });
          else if (action === 'favorite') void mutate('toggle-favorite', { resourceId });
        });
      }
      window.campusWorkspace?.onLayoutChanged?.(syncDocument);
    }

    function active(primaryView = currentPrimaryView) {
      return primaryView === 'catalog' ? catalogBoard : personalBoard;
    }

    function syncData() {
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
      ensure();
      syncData();
      if (catalogBoard.isEditing() || personalBoard.isEditing()) return null;
      return catalogBoard.load(options);
    }

    return Object.freeze({
      active,
      enterEdit() { ensure(); active()?.enterEdit(); },
      focusPersonalCollection(groupId) { ensure(); return personalBoard.focusCard('user-collection', groupId); },
      isEditing: () => catalogBoard?.isEditing() || personalBoard?.isEditing() || false,
      reload,
      render,
      toggleEdit() { ensure(); return active()?.toggleEdit(); },
    });
  }

  return Object.freeze({ create });
});
