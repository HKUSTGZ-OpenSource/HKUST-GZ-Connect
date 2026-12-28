const PAGE_SHORTCUTS = Object.freeze({ 1: 'connect', 2: 'browser', 3: 'tower', 4: 'settings' });

export function create({ document, platform = '', translate, openPage, isSearching, clearSearch, isOrganizing, cancelOrganize,
  openResourceManager, openCampusWorkspace, timers } = {}) {
  if ([document?.getElementById, document?.querySelector, translate, openPage, isSearching, clearSearch, isOrganizing, cancelOrganize,
    openResourceManager, openCampusWorkspace, timers?.setTimeout, timers?.clearTimeout]
    .some(fn => typeof fn !== 'function')) {
    throw new TypeError('Usability controller capabilities are incomplete');
  }
  const element = document.getElementById('globalToast');
  const indicator = document.getElementById('navConnectionState');
  const nav = document.querySelector('.nav[data-page="connect"]');
  const listeners = [
    [document.getElementById('findCampusService'), 'click', focusResourceSearch],
    [document.getElementById('openCampusWorkspace'), 'click', openWorkspace],
    [document, 'keydown', onKeyDown],
    [document, 'click', onEmptyAction],
  ];
  if (!element || !indicator || !nav || !document.getElementById('dash') ||
      !document.getElementById('resourceSearch') ||
      listeners.some(([node]) => !node?.addEventListener || !node.removeEventListener)) {
    throw new TypeError('Usability controller markup is incomplete');
  }
  let started = false, disposed = false, toastTimer = null, toastRevision = 0;
  const live = () => started && !disposed;

  function retireToast() {
    toastRevision++;
    if (toastTimer !== null) timers.clearTimeout(toastTimer);
    toastTimer = null;
  }

  function toast(message, tone = 'success') {
    if (!live()) return;
    retireToast();
    element.textContent = String(message || '');
    element.dataset.tone = ['success', 'error', 'info'].includes(tone) ? tone : 'info';
    element.hidden = !element.textContent;
    if (!element.hidden) {
      const revision = toastRevision;
      toastTimer = timers.setTimeout(() => {
        if (!live() || revision !== toastRevision) return;
        toastTimer = null;
        element.hidden = true;
      }, 1800);
    }
  }

  function updateConnection(state = {}) {
    if (!live()) return;
    const mode = state.connected ? 'connected'
      : state.connecting ? 'busy' : state.lastError ? 'error' : 'disconnected';
    indicator.className = `nav-connection-state ${mode}`;
    const status = translate(mode === 'connected' ? 'connect.connected'
      : mode === 'busy' ? 'connect.connecting'
        : mode === 'error' ? 'feedback.connectionNeedsAttention' : 'connect.disconnected');
    const shortcut = /Mac|iPhone|iPad/u.test(platform) ? '⌘1' : 'Ctrl+1';
    const label = `${translate('nav.connect')} · ${status} (${shortcut})`;
    nav.title = label;
    nav.setAttribute('aria-label', label);
  }

  function focusResourceSearch() {
    if (!live() || document.getElementById('dash').hidden) return;
    openPage('browser');
    if (live()) document.getElementById('resourceSearch').focus();
  }

  async function openWorkspace() {
    if (!live()) return;
    try {
      const result = await openCampusWorkspace();
      if (live() && !result?.ok) toast(result?.error || translate('quick.browserOpenFailed'), 'error');
    } catch {
      if (live()) toast(translate('quick.browserOpenFailed'), 'error');
    }
  }

  function clearResourceFilter() {
    if (!live()) return;
    if (isSearching()) clearSearch();
    else if (isOrganizing()) cancelOrganize();
  }

  function onKeyDown(event) {
    if (!live() || event.defaultPrevented || event.isComposing ||
        document.querySelector('dialog[open], [aria-modal="true"]:not([hidden]):not(dialog)')) return;
    const command = event.metaKey || event.ctrlKey;
    if (command && PAGE_SHORTCUTS[event.key] && !event.altKey) {
      event.preventDefault();
      const page = PAGE_SHORTCUTS[event.key];
      if (!document.getElementById('dash').hidden && !document.querySelector(`.nav.active[data-page="${page}"]`)) {
        const trigger = openPage(page);
        if (live()) trigger?.focus({ preventScroll: true });
      }
    } else if (command && event.key.toLowerCase() === 'k' && !event.altKey) {
      event.preventDefault();
      focusResourceSearch();
    } else if (event.key === 'Escape' && !document.getElementById('dash').hidden &&
        document.querySelector('.page[data-page="browser"].active')) {
      clearResourceFilter();
    }
  }

  function onEmptyAction(event) {
    if (!live()) return;
    const action = event.target?.closest?.('[data-resource-empty-action]')?.dataset.resourceEmptyAction;
    if (action === 'clear') clearResourceFilter();
    else if (action === 'manage') openResourceManager();
  }

  function start() {
    if (started || disposed) return false;
    started = true;
    for (const [node, type, handler] of listeners) node.addEventListener(type, handler);
    return true;
  }

  function dispose() {
    if (disposed) return false;
    disposed = true;
    retireToast();
    for (const [node, type, handler] of listeners) node.removeEventListener(type, handler);
    element.hidden = true;
    element.textContent = '';
    return true;
  }

  return Object.freeze({ start, toast, updateConnection, dispose });
}
