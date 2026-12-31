// Own shell navigation and only the callbacks registered by this instance.
export function create({ document, target, translate, onOpenSettings, showDashboard,
  refreshState, renderResources, ensureCampusData, checkUpdate, refreshEnvironment } = {}) {
  let started = false, disposed = false;
  const cleanup = [];
  const current = () => started && !disposed;
  const t = (key, vars) => translate(key, vars);

  function listen(node, type, callback) {
    const owned = (...args) => current() ? callback(...args) : undefined;
    cleanup.push(() => node.removeEventListener(type, owned));
    node.addEventListener(type, owned);
  }

  function openPage(page) {
    if (!current()) return null;
    // Reset the outgoing scrollport before changing display. Writing scrollTop
    // after showing a new page forces Chromium to lay it out inside this click.
    const content = document.querySelector('.content');
    if (content) content.scrollTop = 0;
    let activeButton;
    for (const button of document.querySelectorAll('.nav')) {
      const active = button.dataset.page === page;
      button.classList.toggle('active', active);
      if (active) {
        button.setAttribute('aria-current', 'page');
        activeButton = button;
      } else button.removeAttribute('aria-current');
    }
    document.querySelectorAll('.page').forEach((p) => { const on = p.dataset.page === page; p.classList.toggle('active', on); p.hidden = !on; });
    if (content) { content.classList.toggle('tower-scroll', page === 'tower'); content.classList.remove('user-scrolling'); }
    if (page === 'browser') {
      renderResources();
      void ensureCampusData();
    }
    if (page === 'settings') checkUpdate();
    if (page === 'connect') refreshEnvironment();
    // The initiating control owns focus. Status refreshes never redirect it.
    return activeButton;
  }

  function renderLocale() {
    if (!current()) return;
    document.querySelectorAll('[data-toggle-section]').forEach((button) => {
      const panel = document.querySelector(`[data-collapsible="${button.dataset.toggleSection}"]`);
      const expanded = panel ? !panel.hidden : false;
      button.textContent = expanded ? t('section.collapse') : t('section.expand');
      button.setAttribute('aria-expanded', String(expanded));
    });
  }

  function start() {
    if (started || disposed) return false;
    started = true;
    document.querySelectorAll('.nav').forEach((n) => listen(n, 'click', () => openPage(n.dataset.page)));
    document.querySelectorAll('[data-toggle-section]').forEach((button) => {
      listen(button, 'click', () => {
        const key = button.dataset.toggleSection;
        const panel = document.querySelector(`[data-collapsible="${key}"]`);
        if (!panel) return;
        const expanded = panel.hidden;
        panel.hidden = !expanded;
        button.textContent = expanded ? t('section.collapse') : t('section.expand');
        button.setAttribute('aria-expanded', String(expanded));
      });
    });
    listen(document.getElementById('openAdvancedSettings'), 'click', () => openPage('tower')?.focus({ preventScroll: true }));
    listen(document, 'app-locale-changed', renderLocale);
    listen(target, 'focus', () => {
      if (document.querySelector('.page.active')?.dataset.page === 'browser') {
        void ensureCampusData();
      }
    });
    if (onOpenSettings) {
      const unsubscribe = onOpenSettings(() => {
        if (!current()) return;
        showDashboard();
        openPage('settings');
        return refreshState({ isCurrent: current });
      });
      if (typeof unsubscribe === 'function') cleanup.push(unsubscribe);
    }
    renderLocale();
    return true;
  }

  function dispose() {
    if (disposed) return false;
    disposed = true;
    const errors = [];
    for (const retire of cleanup.splice(0).reverse()) {
      try { retire(); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, 'shell navigation cleanup failed');
    return true;
  }

  return Object.freeze({ start, dispose, openPage, renderLocale });
}
