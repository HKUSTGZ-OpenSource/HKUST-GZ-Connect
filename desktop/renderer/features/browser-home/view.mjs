export function createView({ document, window, model, getState, text, command, mutate, mutations, siteIcon, isActive }) {
  const $ = id => document.getElementById(id);
  const scopes = new Map();
  let disposed = false;
  const active = () => !disposed && isActive();
  function retireScope(scope) {
    scope.alive = false;
    const errors = [];
    for (const remove of scope.cleanups.splice(0)) {
      try { remove(); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, 'browser home row cleanup failed');
  }
  function replaceScope(target) {
    const previous = scopes.get(target);
    if (previous) retireScope(previous);
    const scope = { alive: true, cleanups: [] };
    scopes.set(target, scope);
    return scope;
  }
  function listen(scope, target, type, handler) {
    const callback = event => { if (active() && scope.alive) return handler(event); };
    target.addEventListener(type, callback);
    scope.cleanups.push(() => target.removeEventListener(type, callback));
  }
  function routeText(resource) {
    return resource.route === 'direct' ? text().direct : text().campus;
  }

  function resourceIcon(resource) {
    const category = model.categoryOf(resource);
    const span = document.createElement('span');
    span.className = `resource-icon${category === 'custom' ? ' custom' : ''}`;
    span.setAttribute('aria-hidden', 'true');
    // Only the local icon dictionary produces markup. No site data becomes SVG.
    span.innerHTML = siteIcon({ category });
    return span;
  }

  function resourceItem(resource, { showLastOpened = false, scope } = {}) {
    const item = document.createElement('div');
    item.className = 'resource-item';
    item.dataset.resourceId = resource.id;

    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'resource-open';
    open.title = resource.name;
    open.appendChild(resourceIcon(resource));
    const copy = document.createElement('span');
    copy.className = 'resource-copy';
    const name = document.createElement('span');
    name.className = 'resource-name';
    name.textContent = resource.name;
    const route = document.createElement('span');
    route.className = `resource-route${resource.route === 'direct' ? ' direct' : ''}`;
    route.textContent = routeText(resource);
    copy.append(name, route);
    if (showLastOpened && Number.isSafeInteger(resource.lastOpenedAt)) {
      const opened = document.createElement('span'); opened.className = 'resource-last-opened';
      const formatted = new Intl.DateTimeFormat(getState().locale === 'en' ? 'en' : 'zh-CN', {
        month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
      }).format(resource.lastOpenedAt);
      opened.textContent = text().openedAt.replace('{time}', formatted);
      copy.appendChild(opened);
    }
    open.appendChild(copy);
    listen(scope, open, 'click', () => command('open-resource', { resourceId: resource.id }));
    item.appendChild(open);

    const star = document.createElement('button');
    star.type = 'button';
    star.className = `resource-star${resource.favorite ? ' active' : ''}`;
    star.textContent = resource.favorite ? '★' : '☆';
    star.setAttribute('aria-label', resource.favorite ? text().unfavorite : text().favorite);
    // Keep keyboard focus while the shared request is pending.
    const showPending = request => {
      star.setAttribute('aria-disabled', 'true');
      void request.finally(() => {
        if (active() && scope.alive && star.isConnected) star.removeAttribute('aria-disabled');
      });
    };
    const pending = mutations.pendingFavorite(resource.id);
    if (pending) showPending(pending);
    listen(scope, star, 'click', () => {
      if (star.hasAttribute('aria-disabled')) return;
      showPending(mutate('toggle-favorite', { resourceId: resource.id }));
    });
    item.appendChild(star);
    return item;
  }

  function pageCapacity() {
    if (window.innerWidth >= 1100) return 12;
    if (window.innerWidth >= 760) return 8;
    return 6;
  }

  function paged(items, page) {
    const size = pageCapacity();
    const pages = Math.max(1, Math.ceil(items.length / size));
    const current = Math.min(Math.max(0, page), pages - 1);
    const start = current * size;
    return {
      current, pages, size, total: items.length,
      start, end: Math.min(items.length, start + size),
      items: items.slice(start, start + size),
    };
  }

  function renderPager(target, page, selectPage) {
    const scope = replaceScope(target);
    target.hidden = page.pages <= 1;
    if (page.pages <= 1) { target.replaceChildren(); return; }
    const info = document.createElement('span'); info.className = 'pager-range';
    info.textContent = text().pageRange
      .replace('{start}', String(page.start + 1))
      .replace('{end}', String(page.end))
      .replace('{total}', String(page.total));
    const button = (direction, label, disabled, nextPage) => {
      const control = document.createElement('button'); control.type = 'button';
      control.className = 'pager-button'; control.textContent = direction;
      control.title = label; control.setAttribute('aria-label', label); control.disabled = disabled;
      listen(scope, control, 'click', () => selectPage(nextPage));
      return control;
    };
    target.replaceChildren(
      info,
      button('‹', text().previousPage, page.current === 0, page.current - 1),
      button('›', text().nextPage, page.current === page.pages - 1, page.current + 1),
    );
  }

  function renderGrid(grid, pager, results, current, selectPage, focusFirst) {
    const scope = replaceScope(grid);
    const recent = grid === $('serviceViewGrid');
    const active = document.activeElement;
    const previous = !focusFirst && grid.contains(active) && active.closest('[data-resource-id]');
    const pagerIndex = [...pager.children].indexOf(active);
    // Both grids follow the same site and action when items move between pages.
    const selected = previous ? results.findIndex(item => item.id === previous.dataset.resourceId) : -1;
    const page = paged(results, selected >= 0 ? Math.floor(selected / pageCapacity()) : current);
    grid.replaceChildren(...page.items.map(resource => resourceItem(resource, { showLastOpened: recent, scope })));
    renderPager(pager, page, selectPage);
    if (focusFirst || previous || pagerIndex >= 0 || (!recent && active === $('clearWorkspaceFilter'))) {
      const button = pager.children[pagerIndex];
      if (!results.length) $(recent ? 'primaryRecent' : 'clearWorkspaceFilter').focus();
      else if (previous && selected < 0) $(recent ? 'primaryRecent' : 'clearWorkspaceSearch').focus();
      else if (previous) {
        const selector = active.matches('.resource-star') ? '.resource-star' : '.resource-open';
        grid.children[selected - page.start].querySelector(selector).focus();
      } else if (!focusFirst && button && !button.disabled) button.focus();
      else grid.querySelector('.resource-open').focus();
    }
    return page.current;
  }


  return Object.freeze({
    pageCapacity,
    renderGrid,
    dispose() {
      if (disposed) return false;
      disposed = true;
      const errors = [];
      for (const scope of scopes.values()) {
        try { retireScope(scope); } catch (error) { errors.push(error); }
      }
      scopes.clear();
      if (errors.length) throw new AggregateError(errors, 'browser home view cleanup failed');
      return true;
    },
  });
}
