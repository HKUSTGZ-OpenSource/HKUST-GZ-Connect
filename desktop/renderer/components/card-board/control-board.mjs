import * as workspaceModel from '../workspace-model/index.mjs';
import * as controller from './card-board-controller.mjs';
import * as cardBoardModel from './card-board-model.mjs';

export function createControlBoard({ window, document, layout: layoutApi = {},
  onAddSite = null, onRenameCard = null, toast = null, controller: cardBoardController = controller } = {}) {
  if (!window || !document || !cardBoardController?.create) {
    throw new TypeError('control board dependencies are incomplete');
  }
  let current = null;
  const layout = {};
  const documentNode = document;
  let disposed = false;
  const cleanups = [];
  let personalController = null;
  let connectController = null;
  let started = false;

  function personalCategoryProjection(resources, groups, translate = String) {
    return workspaceModel.personalCategories(resources, groups, translate('browser.ungrouped'));
  }

  function categoryTranslationKey(labelKey) {
    const value = String(labelKey || 'custom');
    return `resources.category${value.charAt(0).toUpperCase()}${value.slice(1)}`;
  }

  // The pinned Connection copy can reference official categories, so its data
  // still projects the reviewed catalog alongside the personal collections.
  function officialCategoryProjection(resources, translate) {
    const reviewed = (Array.isArray(resources) ? resources : []).filter(({ reviewed }) => reviewed === true);
    return workspaceModel.officialCategories(reviewed, (id, labelKey) =>
      translate(id === 'gateway' ? 'browser.gatewayCategory' : categoryTranslationKey(labelKey)));
  }

  function syncManageButton(editing) {
    if (disposed) return;
    const button = documentNode?.getElementById('manageResources');
    if (!button) return;
    button.setAttribute('aria-pressed', String(editing));
    button.textContent = current?.translate?.(editing ? 'workspace.organizeDone' : 'resources.manage')
      || (editing ? '完成' : '整理分类与网站');
  }

  function adapterForMainWindow() {
    const api = layoutApi;
    if (![api?.get, api?.commit, api?.reset]
      .every((method) => typeof method === 'function')) return null;
    return Object.freeze({
      get: () => disposed ? null : api.get(),
      commit: (payload) => disposed ? null : api.commit(payload),
      reset: (payload) => disposed ? null : api.reset(payload),
    });
  }

  function syncDocument(nextDocument, source) {
    if (disposed || !nextDocument) return;
    const documentRef = cardBoardModel.cloneDocument(nextDocument);
    if (source !== 'browser-personal') personalController?.setDocument(documentRef);
    if (source !== 'connect') connectController?.setDocument(documentRef);
    const connectBoard = documentNode?.getElementById('connectCardBoard');
    if (connectBoard) {
      connectBoard.hidden = !documentRef.placements.some((placement) =>
        placement.boardId === 'connect' && placement.hidden !== true && placement.card.kind !== 'system-widget');
    }
  }

  function createController({ host, toolbar = null, pager = null, boardId,
    autoPlace = true, autoStack = false, pageSize = 0, pagerByCard = false }) {
    return cardBoardController.create({
      container: host,
      toolbar,
      boardId,
      autoPlace,
      autoStack,
      pager,
      pageSize,
      pagerByCard,
      switchStyle: boardId === 'browser-personal' ? 'service' : 'draw',
      renameCards: boardId === 'browser-personal',
      adapter: adapterForMainWindow(),
      layout,
      escapeHtml: current?.escapeHtml || ((value) => String(value)),
      translate: (key, vars) => current?.translate?.(key, vars) || key,
      onDocument: syncDocument,
      onEditingChange: syncManageButton,
      onAddSite: () => { if (!disposed) current?.onAddSite?.(); },
      onRenameCard: (payload) => { if (!disposed) current?.onRenameCard?.(payload); },
      externalDropTargets: boardId === 'connect' ? [] : [{
        selector: '.nav[data-page="connect"]',
        boardId: 'connect',
      }],
      toast: (message, tone) => { if (!disposed) toast?.(message, tone); },
    });
  }

  function ensureControllers() {
    if (disposed || personalController || !documentNode) return;
    const personalWrap = documentNode.createElement('div');
    personalWrap.className = 'cb-board-view cb-personal-board';
    const toolbar = documentNode.createElement('div');
    toolbar.className = 'cb-edit-toolbar';
    toolbar.dataset.cardEditToolbar = '';
    toolbar.hidden = true;
    const host = documentNode.createElement('div');
    host.className = 'cb-board-host';
    const pager = documentNode.createElement('div');
    pager.id = 'personalCategoryPager';
    pager.className = 'portal-pager personal-category-pager';
    pager.setAttribute('role', 'navigation');
    pager.setAttribute('aria-label', current?.translate?.('workspace.personalPagination') || '我的分类分页');
    pager.hidden = true;
    personalWrap.append(toolbar, host, pager);
    const container = documentNode.getElementById('campusResources');
    container.replaceChildren(personalWrap);
    personalController = createController({
      host, toolbar, pager, boardId: 'browser-personal', autoStack: true,
      pageSize: 2, pagerByCard: true,
    });
    const connectHost = documentNode.getElementById('connectCardBoardHost');
    if (connectHost) connectController = createController({ host: connectHost, boardId: 'connect', autoPlace: false });
  }

  function performRender() {
    if (disposed || !current?.translate || !started) return;
    ensureControllers();
    const { resources, groups, translate, scope } = current;
    const personal = personalCategoryProjection(resources, groups, translate);
    personalController.setData({ categories: personal, scope });
    connectController?.setData({ categories: [...officialCategoryProjection(resources, translate), ...personal], scope });
    void personalController.load({ ifNeeded: true });
  }

  function render(options = {}) {
    if (disposed) return false;
    if (typeof options.translate !== 'function' || typeof options.escapeHtml !== 'function') {
      throw new TypeError('category board dependencies are incomplete');
    }
    current = { ...current, ...options };
    performRender();
  }

  function start() {
    if (started || disposed) return false;
    if (!documentNode?.getElementById('campusResources')) throw new TypeError('category board container is missing');
    current = { ...current, onAddSite, onRenameCard };
    started = true;
    const unsubscribe = layoutApi.onChanged?.(syncDocument);
    if (typeof unsubscribe === 'function') cleanups.push(unsubscribe);
    performRender();
    return true;
  }

  function dispose() {
    if (disposed) return false;
    disposed = true;
    const errors = [], clean = callback => { try { callback(); } catch (error) { errors.push(error); } };
    for (const cleanup of cleanups.splice(0).reverse()) clean(cleanup);
    clean(() => personalController?.destroy());
    clean(() => connectController?.destroy());
    for (const id of ['campusResources', 'connectCardBoardHost']) clean(() => documentNode.getElementById(id)?.replaceChildren());
    current = null; personalController = null; connectController = null;
    if (errors.length) throw new AggregateError(errors, 'control board cleanup failed');
    return true;
  }

  const api = Object.freeze({
    activeController: () => disposed ? null : personalController,
    cancelEdit: () => disposed ? false : personalController?.cancelEdit(),
    focusCard: (kind, id) => !disposed && personalController?.focusCard(kind, id) === true,
    isEditing: () => !disposed && personalController?.isEditing() === true,
    officialCategoryProjection,
    personalCategoryProjection,
    render,
    start,
    dispose,
    toggleEdit: () => disposed ? false : personalController?.toggleEdit(),
  });
  return api;
}
