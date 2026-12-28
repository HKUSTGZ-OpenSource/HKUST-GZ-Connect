import * as searchPresenter from './search.mjs';

export function createView({ document: doc, translate, escapeHtml, isEntryFavorite, siteIcon, animateSwitch }) {
  const $ = (id) => doc.getElementById(id);
  const input = $('resourceSearch');
  const rowMarkup = new WeakMap();
  const animations = new Set();
  let disposed = false;
  const english = () => String(doc.documentElement.lang || '').toLowerCase().startsWith('en');
  const localized = (entry, field) => {
    const bag = entry?.[`localized${field}`];
    const plainField = `${field.charAt(0).toLowerCase()}${field.slice(1)}`;
    return (english() ? bag?.en : bag?.zh) || entry?.[plainField] || entry?.[field] || '';
  };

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
      + `<span class="orow-icon" aria-hidden="true">${siteIcon({ category })}</span>`
      + `<span class="orow-main"><span class="orow-name">${searchPresenter.highlight(name, term, escapeHtml)}</span>`
      + `<span class="orow-sub">${searchPresenter.highlight(useCase, term, escapeHtml)}</span></span></button>`
      + (region ? `<span class="srow-aud">${escapeHtml(localized(entry, 'Audience'))}</span>`
        + `<span class="srow-region">${escapeHtml(translate(region))}</span>` : '')
      + favoriteButtonHtml(entry)
      + '</div>';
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

  function mainCardHtml({ region, title, count, apps = false, front }) {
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

  function resultRowHtml(result) {
    if (result.entry) return rowHtml(result.entry, result);
    const { site, category, term } = result;
    const item = site || category;
    const subtitle = site ? category.name
      : translate('workspace.categoryResult', { count: (category.items || []).length });
    return `<button type="button" class="orow srow" data-personal-${site ? 'site' : 'category'}="${escapeHtml(item.id)}">`
      + `<span class="orow-icon" aria-hidden="true">${siteIcon({ category: site ? site.category : 'layers' })}</span>`
      + `<span class="orow-main"><span class="orow-name">${searchPresenter.highlight(item.name, term, escapeHtml)}</span>`
      + `<span class="orow-sub">${escapeHtml(subtitle)}</span></span>`
      + `<span class="srow-region">${escapeHtml(translate('workspace.regionPersonal'))}</span>`
      + '</button>';
  }

  function playSwitch(container, layout) {
    if (disposed) return;
    const before = new Set(container.getAnimations?.({ subtree: true }) || []);
    const result = animateSwitch(container, layout);
    const owned = (container.getAnimations?.({ subtree: true }) || []).filter(animation => !before.has(animation));
    for (const animation of owned) animations.add(animation);
    const settled = () => { for (const animation of owned) animations.delete(animation); };
    void Promise.resolve(result).then(settled, settled);
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const animation of animations) { try { animation.cancel(); } catch {} }
    animations.clear();
  }
  return Object.freeze({ localized, rowHtml, renderChips, renderPager, renderRows,
    mainCardHtml, refreshEntryFocus, resultRowHtml, playSwitch, dispose });
}
