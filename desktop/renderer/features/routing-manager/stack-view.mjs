import { balancedPartitions, escapeHtml, routingGroups, routeStackSlots } from './model.mjs';

export function createStackView({ document: doc, translate, getState }) {
  const $ = (id) => doc.getElementById(id);
  let slots = 1, renderedContainer = null, renderSignature = '', disposed = false;
  function ruleRows(items, { rules, busy }) {
    const esc = escapeHtml;
    if (!items.length) return `<p class="category-empty">${esc(translate('routing.emptyGroup'))}</p>`;
    return items.map((rule) => {
      const index = rules.indexOf(rule);
      const scope = rule.includeSubdomains
        ? translate('routing.scopeSubdomains') : translate('routing.scopeExact');
      return `<button class="routing-rule-row" type="button" data-routing-index="${index}"${busy ? ' disabled' : ''}>`
        + `<span class="category-site-icon" aria-hidden="true">${rule.route === 'direct' ? '⇄' : '◇'}</span>`
        + `<span class="category-site-copy"><strong>${esc(rule.host)}</strong><small>${esc(scope)}</small></span>`
        + `<span class="routing-rule-edit">${esc(translate('routing.edit'))}</span></button>`;
    }).join('');
  }

  function renderStack(stack, index, state) {
    const esc = escapeHtml;
    const active = stack.find(({ id }) => id === state.preferredRoute) || stack[0];
    const panelId = `routing-stack-panel-${index}`;
    const headingId = `routing-stack-heading-${index}`;
    const tabs = stack.filter(({ id }) => id !== active.id).map((group) => (
      `<button class="stacked-category-tab" type="button" data-routing-stack-activate="${group.id}" aria-controls="${panelId}">`
      + `<span>${esc(group.name)}</span><small>${group.items.length}</small></button>`
    )).join('');
    return `<section class="category-stack${stack.length > 1 ? ' layered' : ''}" data-routing-stack-index="${index}" role="group" aria-labelledby="${headingId}">`
      + `<div class="category-stack-tabs">${tabs}</div>`
      + `<article id="${panelId}" class="category-card routing-rule-card" data-routing-group="${active.id}" role="region" aria-labelledby="${headingId}">`
      + `<header><h3 id="${headingId}" tabindex="-1" data-routing-heading="${active.id}">${esc(active.name)}</h3><span>${active.items.length}</span></header>`
      + `<div class="routing-rule-stack-list">${ruleRows(active.items, state)}</div></article></section>`;
  }

  function focusRoutingHeading(container, routeId) {
    if (!routeId) return false;
    const heading = [...container.querySelectorAll('[data-routing-heading]')]
      .find((candidate) => candidate.dataset.routingHeading === routeId);
    if (!heading) return false;
    heading.focus({ preventScroll: true });
    return true;
  }

  function renderStacks({ focusRouteId = null } = {}) {
    if (disposed) return false;
    const container = $('routingRuleStacks');
    const state = getState();
    const groups = routingGroups(state.rules, translate);
    // A resize frame can outlive this page. Measuring a hidden stack here
    // forces layout of the incoming page. The observer remeasures on reveal.
    const width = container.closest('[hidden]') ? 0 : container.getBoundingClientRect().width;
    if (width > 0) slots = routeStackSlots(width);
    const markup = balancedPartitions(groups, slots)
      .map((stack, index) => renderStack(stack, index, state)).join('');
    const nextSignature = `${slots}\u0000${state.busy ? 'busy' : 'ready'}\u0000${markup}`;
    const changed = renderedContainer !== container || renderSignature !== nextSignature;
    if (changed) {
      container.style.setProperty('--stack-columns', String(slots));
      container.dataset.stackColumns = String(slots);
      container.setAttribute('aria-busy', String(state.busy));
      container.innerHTML = markup;
      renderedContainer = container;
      renderSignature = nextSignature;
    }
    if (focusRouteId) focusRoutingHeading(container, focusRouteId);
    return changed;
  }


  function dispose() {
    if (disposed) return false;
    disposed = true;
    const container = $('routingRuleStacks');
    container.innerHTML = '';
    container.style.removeProperty('--stack-columns');
    delete container.dataset.stackColumns;
    container.removeAttribute('aria-busy');
    renderedContainer = null;
    renderSignature = '';
    return true;
  }
  return { renderStacks, columns: () => slots, dispose };
}
