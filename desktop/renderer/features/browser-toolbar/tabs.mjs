export function createTabs({ document, tabs, getText, isActive }) {
  const t = (...args) => getText()(...args);
  const tabControls = new Map();

  function createTabControl(id) {
    const button = document.createElement('button');
    button.className = 'tab';
    button.type = 'button';
    button.dataset.tabId = String(id);
    button.setAttribute('role', 'tab');
    const title = document.createElement('span');
    title.className = 'tab-title';
    const close = document.createElement('span');
    close.className = 'tab-close';
    close.dataset.closeTabId = String(id);
    close.textContent = '×';
    button.append(title, close);
    return { button, title, close, loading: null };
  }

  function updateTabLabels(control) {
    const { button, title, close } = control;
    const label = control.name || t('browser.newTabFallback');
    if (button.title !== label) {
      button.title = label;
      title.textContent = label;
    }
    const closeLabel = t('browser.closeTab');
    if (close.title !== closeLabel) {
      close.title = closeLabel;
      close.setAttribute('aria-label', closeLabel);
    }
  }

  function update(items, activeTabId) {
    const live = new Set((items || []).map(item => item.id));
    for (const [id, control] of tabControls) {
      if (live.has(id)) continue;
      control.button.remove();
      tabControls.delete(id);
    }
    let index = 0;
    for (const item of items || []) {
      let control = tabControls.get(item.id);
      if (!control || control.name !== item.title) {
        if (!control) {
          control = createTabControl(item.id);
          tabControls.set(item.id, control);
        }
        control.name = item.title;
        updateTabLabels(control);
      }
      const { button } = control;
      const selected = item.id === activeTabId;
      if (control.selected !== selected) {
        control.selected = selected;
        button.classList.toggle('active', selected);
        button.setAttribute('aria-selected', String(selected));
      }
      if (item.loading && !control.loading) {
        const loading = document.createElement('span');
        loading.className = 'tab-loading';
        loading.setAttribute('aria-hidden', 'true');
        button.prepend(loading);
        control.loading = loading;
      } else if (!item.loading && control.loading) {
        control.loading.remove();
        control.loading = null;
      }
      const position = tabs.children[index++] || null;
      if (position !== button) {
        if (button.parentNode === tabs) tabs.moveBefore(button, position);
        else tabs.insertBefore(button, position);
      }
    }
    tabControls.get(activeTabId)?.button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  return Object.freeze({
    update: (...args) => { if (isActive()) update(...args); },
    localize: () => { if (isActive()) tabControls.forEach(updateTabLabels); },
    dispose() { tabControls.clear(); tabs.replaceChildren(); },
  });
}
