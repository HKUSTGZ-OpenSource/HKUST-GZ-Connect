import { collectionFromResult, normalizeRoutingHostInput, operationError, routeStackSlots, routingRulesForView } from './model.mjs';
import { createStackView } from './stack-view.mjs';
export { normalizeRoutingHostInput, routeStackSlots, routingGroups, routingRulesForView } from './model.mjs';

export function create({
  api, document: doc, translate, openTower,
  setTimeoutFn, clearTimeoutFn, requestAnimationFrameFn, cancelAnimationFrameFn,
  createResizeObserver, prefersReducedMotion,
} = {}) {
  if (!api || !doc || [translate, openTower, setTimeoutFn, clearTimeoutFn,
    requestAnimationFrameFn, cancelAnimationFrameFn, createResizeObserver, prefersReducedMotion]
    .some((dependency) => typeof dependency !== 'function')) {
    throw new TypeError('routing manager dependencies are required');
  }
  const $ = (id) => doc.getElementById(id);
  const dialog = $('routingRulesDialog');
  const cleanups = [];
  let rules = [], busy = false, preferredRoute = 'campus', routePreferenceChosen = false;
  let started = false, disposed = false, viewRevision = 0, readRevision = 0;
  let pendingDeleteKey = '', deleteRevision = 0, pendingDeleteTimer = null;
  let previewRevision = 0, previewTimer = null, reorderRevision = 0, reorderTimer = null;
  let resizeFrame = null, scrollFrame = null, scrollRevision = 0;
  let busyControls = null, previousBusyAttribute = null;
  const stackView = createStackView({ document: doc, translate,
    getState: () => ({ rules, busy, preferredRoute }) });
  const renderStacks = (options) => stackView.renderStacks(options);
  const isDraft = (revision) => !disposed && dialog.open && revision === viewRevision;
  const ruleKey = (rule) => `${rule.host}|${rule.includeSubdomains === true ? '1' : '0'}`;
  const currentRule = () => rules.find((rule) => (
    rule.host === $('routingOriginalHost').value &&
    rule.includeSubdomains === ($('routingOriginalScope').value === 'subdomains')
  )) || null;
  function listen(target, type, callback) {
    target.addEventListener(type, callback);
    cleanups.push(() => target.removeEventListener(type, callback));
  }
  function disarmDelete() {
    deleteRevision += 1;
    pendingDeleteKey = '';
    clearTimeoutFn(pendingDeleteTimer);
    pendingDeleteTimer = null;
    $('deleteRoutingRule').textContent = translate('routing.delete');
  }
  function clearPreview() {
    previewRevision += 1;
    clearTimeoutFn(previewTimer);
    previewTimer = null;
    $('routingRulePreview').textContent = '';
    $('routingRulePreview').hidden = true;
  }
  async function previewTarget() {
    if (disposed || !dialog.open) return;
    clearTimeoutFn(previewTimer);
    previewTimer = null;
    const value = $('routingRuleHost').value.trim();
    if (!value) { clearPreview(); return; }
    const revision = ++previewRevision, draft = viewRevision;
    const result = await api.previewRoutingTarget(value).catch(() => null);
    if (!isDraft(draft) || revision !== previewRevision) return;
    if (!result?.ok || !result.target) {
      $('routingRulePreview').textContent = translate('routing.previewInvalid');
    } else {
      const route = translate(result.resolution?.route === 'direct'
        ? 'routing.routeDirect' : 'routing.routeCampus');
      const source = translate(`routing.source.${result.resolution?.source || 'default'}`);
      $('routingRulePreview').textContent = translate('routing.preview', {
        host: result.target.host, route, source,
      });
    }
    $('routingRulePreview').hidden = false;
  }
  function updateFormMode() {
    const host = $('routingOriginalHost').value;
    const editing = !!host;
    $('saveRoutingRule').textContent = editing ? translate('routing.save') : translate('routing.add');
    $('cancelRoutingRule').textContent = editing ? translate('routing.cancelEdit') : translate('routing.clear');
    $('routingRuleEditHint').textContent = editing ? translate('routing.editing', { host }) : '';
    $('deleteRoutingRule').hidden = !editing;
    if (!editing) disarmDelete();
  }
  function clearForm({ keepMessages = false } = {}) {
    $('routingOriginalHost').value = '';
    $('routingOriginalScope').value = '';
    $('routingRuleHost').value = '';
    $('routingRuleScope').value = 'exact';
    $('routingRuleRoute').value = preferredRoute;
    if (!keepMessages) {
      $('routingRuleError').textContent = '';
      $('routingRuleSaved').textContent = '';
    }
    updateFormMode();
  }
  function editRule(rule) {
    if (disposed || busy) return;
    viewRevision += 1;
    disarmDelete();
    $('routingOriginalHost').value = rule.host;
    $('routingOriginalScope').value = rule.includeSubdomains ? 'subdomains' : 'exact';
    $('routingRuleHost').value = rule.host;
    $('routingRuleScope').value = rule.includeSubdomains ? 'subdomains' : 'exact';
    $('routingRuleRoute').value = rule.route;
    $('routingRuleError').textContent = '';
    $('routingRuleSaved').textContent = '';
    clearPreview();
    updateFormMode();
    if (!dialog.open) dialog.showModal();
    $('routingRuleHost').focus();
  }
  function restoreControls() {
    if (!busyControls) return;
    for (const [control, disabled] of busyControls) control.disabled = disabled;
    busyControls = null;
    if (previousBusyAttribute === null) $('routingRuleForm').removeAttribute('aria-busy');
    else $('routingRuleForm').setAttribute('aria-busy', previousBusyAttribute);
  }
  function setBusy(nextBusy) {
    busy = nextBusy === true;
    if (busy) {
      const controls = [...$('routingRuleForm').querySelectorAll('input, select, button'), $('manageRoutingRules')];
      busyControls = controls.map((control) => [control, control.disabled]);
      previousBusyAttribute = $('routingRuleForm').getAttribute('aria-busy');
      $('routingRuleForm').setAttribute('aria-busy', 'true');
      controls.forEach((control) => { control.disabled = true; });
    } else restoreControls();
    renderStacks();
  }
  function readCollection(result) {
    if (result?.ok === false) throw new Error(operationError(result, translate('routing.loadFailed')));
    const next = collectionFromResult(result, 'rules');
    if (!next) throw new Error(translate('routing.loadFailed'));
    return routingRulesForView(next);
  }
  async function load() {
    if (disposed || busy) return false;
    const revision = ++readRevision;
    $('routingRuleStackStatus').textContent = translate('routing.loading');
    try {
      const result = await api.listRoutingRules();
      if (disposed || revision !== readRevision) return false;
      rules = readCollection(result);
      if (!routePreferenceChosen && !rules.some((rule) => rule.route === preferredRoute)) {
        preferredRoute = rules.some((rule) => rule.route === 'direct') ? 'direct' : 'campus';
      }
      $('routingRuleStackStatus').textContent = '';
      renderStacks();
      return true;
    } catch (error) {
      if (disposed || revision !== readRevision) return false;
      rules = [];
      renderStacks();
      $('routingRuleStackStatus').textContent = error?.message || translate('routing.loadFailed');
      return false;
    }
  }
  function openNew(route = preferredRoute) {
    if (disposed || busy) return;
    viewRevision += 1;
    preferredRoute = route === 'direct' ? 'direct' : 'campus';
    routePreferenceChosen = true;
    clearPreview();
    clearForm();
    if (!dialog.open) dialog.showModal();
    $('routingRuleHost').focus();
  }
  async function mutateRule(request, successKey, errorKey, route) {
    const draft = viewRevision;
    readRevision += 1;
    setBusy(true);
    $('routingRuleError').textContent = '';
    $('routingRuleSaved').textContent = '';
    try {
      const result = await request();
      if (disposed) return;
      if (result?.ok === false) throw new Error(operationError(result, translate(errorKey)));
      const next = collectionFromResult(result, 'rules');
      const listed = next ? null : await api.listRoutingRules();
      if (disposed) return;
      rules = next ? routingRulesForView(next) : readCollection(listed);
      if (route) { preferredRoute = route; routePreferenceChosen = true; }
      $('routingRuleStackStatus').textContent = '';
      // A committed mutation still updates the inline model after closing its draft.
      if (isDraft(draft)) {
        viewRevision += 1;
        clearPreview();
        clearForm({ keepMessages: true });
        $('routingRuleSaved').textContent = translate(successKey);
      }
      renderStacks();
    } catch (error) {
      if (disposed) return;
      $(isDraft(draft) ? 'routingRuleError' : 'routingRuleStackStatus').textContent = error?.message || translate(errorKey);
    } finally { if (!disposed) setBusy(false); }
  }
  async function deleteCurrentRule() {
    if (disposed || !dialog.open || busy) return;
    const rule = currentRule();
    if (!rule) return;
    if (pendingDeleteKey !== ruleKey(rule)) {
      disarmDelete();
      pendingDeleteKey = ruleKey(rule);
      const revision = deleteRevision;
      $('deleteRoutingRule').textContent = translate('routing.confirmDelete');
      pendingDeleteTimer = setTimeoutFn(() => {
        if (!disposed && revision === deleteRevision) disarmDelete();
      }, 4000);
      return;
    }
    disarmDelete();
    void previewTarget();
    await mutateRule(() => api.deleteRoutingRule({
      host: rule.host, includeSubdomains: rule.includeSubdomains,
    }), 'routing.deleted', 'routing.deleteFailed');
  }
  async function saveRule(event) {
    event.preventDefault();
    if (disposed || !dialog.open || busy) return;
    $('routingRuleError').textContent = '';
    $('routingRuleSaved').textContent = '';
    try { normalizeRoutingHostInput($('routingRuleHost').value, translate); }
    catch (error) {
      $('routingRuleError').textContent = error?.message || translate('routing.invalidHost');
      $('routingRuleHost').focus();
      return;
    }
    const scope = $('routingRuleScope').value, route = $('routingRuleRoute').value;
    if (!['exact', 'subdomains'].includes(scope) || !['campus', 'direct'].includes(route)) {
      $('routingRuleError').textContent = translate('routing.saveFailed');
      return;
    }
    const payload = { target: $('routingRuleHost').value, includeSubdomains: scope === 'subdomains', route };
    if ($('routingOriginalHost').value && ['exact', 'subdomains'].includes($('routingOriginalScope').value)) {
      payload.previous = { host: $('routingOriginalHost').value,
        includeSubdomains: $('routingOriginalScope').value === 'subdomains' };
    }
    await mutateRule(() => api.saveRoutingRule(payload), 'routing.saved', 'routing.saveFailed', route);
  }
  function handleStackClick(event) {
    if (disposed) return;
    const tab = event.target.closest('[data-routing-stack-activate]');
    if (tab) {
      preferredRoute = tab.dataset.routingStackActivate;
      routePreferenceChosen = true;
      $('routingRuleStacks').classList.add('reordering');
      renderStacks({ focusRouteId: preferredRoute });
      clearTimeoutFn(reorderTimer);
      const revision = ++reorderRevision;
      reorderTimer = setTimeoutFn(() => {
        if (disposed || revision !== reorderRevision) return;
        reorderTimer = null;
        $('routingRuleStacks').classList.remove('reordering');
      }, 280);
      return;
    }
    const row = event.target.closest('[data-routing-index]');
    const rule = row ? rules[Number(row.dataset.routingIndex)] : null;
    if (rule) editRule(rule);
  }
  function openFromBrowser() {
    if (disposed) return;
    const revision = ++scrollRevision;
    cancelAnimationFrameFn(scrollFrame);
    scrollFrame = null;
    openTower();
    if (disposed) return;
    void load().then(() => {
      if (disposed || revision !== scrollRevision) return;
      scrollFrame = requestAnimationFrameFn(() => {
        if (disposed || revision !== scrollRevision) return;
        scrollFrame = null;
        const section = $('towerRoutingSection');
        if (!section.closest('[hidden]')) section.scrollIntoView({
          behavior: prefersReducedMotion() ? 'instant' : 'smooth', block: 'start',
        });
      });
    });
  }
  function start() {
    if (started || disposed) return false;
    started = true;
    listen($('manageRoutingRules'), 'click', () => openNew());
    listen($('closeRoutingRulesDialog'), 'click', () => { if (!disposed) dialog.close(); });
    listen($('cancelRoutingRule'), 'click', () => { if (!disposed) { viewRevision += 1; clearPreview(); clearForm(); } });
    listen($('deleteRoutingRule'), 'click', deleteCurrentRule);
    listen($('routingRuleForm'), 'submit', saveRule);
    listen($('routingRuleHost'), 'input', () => {
      if (disposed) return;
      clearPreview();
      const revision = previewRevision, draft = viewRevision;
      previewTimer = setTimeoutFn(() => {
        if (!isDraft(draft) || revision !== previewRevision) return;
        previewTimer = null;
        void previewTarget();
      }, 180);
    });
    listen($('routingRuleHost'), 'blur', previewTarget);
    listen(dialog, 'close', () => {
      if (disposed || dialog.open) return;
      viewRevision += 1;
      disarmDelete(); clearPreview(); clearForm();
    });
    listen($('routingRuleStacks'), 'click', handleStackClick);
    const unsubscribe = api.onOpenRoutingRules(openFromBrowser);
    if (typeof unsubscribe !== 'function') throw new TypeError('routing subscription cleanup is required');
    cleanups.push(unsubscribe);
    listen(doc, 'app-locale-changed', () => {
      if (disposed) return;
      renderStacks();
      if (dialog.open) updateFormMode();
    });
    const observer = createResizeObserver(([entry]) => {
      if (disposed || !entry) return;
      const width = entry.contentRect.width;
      if (!width || resizeFrame !== null || routeStackSlots(width) === stackView.columns()) return;
      resizeFrame = requestAnimationFrameFn(() => {
        if (disposed) return;
        resizeFrame = null;
        if (!entry.target.closest('[hidden]')) renderStacks();
      });
    });
    if (observer) {
      cleanups.push(() => observer.disconnect());
      observer.observe($('routingRuleStacks'));
    }
    renderStacks();
    void load();
    return true;
  }
  function dispose() {
    if (disposed) return false;
    disposed = true;
    viewRevision += 1; readRevision += 1; scrollRevision += 1;
    const errors = [], clean = (callback) => { try { callback(); } catch (error) { errors.push(error); } };
    for (const cleanup of cleanups.splice(0).reverse()) clean(cleanup);
    for (const timer of [pendingDeleteTimer, previewTimer, reorderTimer]) clean(() => clearTimeoutFn(timer));
    for (const frame of [resizeFrame, scrollFrame]) clean(() => cancelAnimationFrameFn(frame));
    clean(restoreControls);
    clean(() => { if (dialog.open) dialog.close(); });
    clean(() => { clearPreview(); clearForm(); });
    clean(() => { $('routingRuleStacks').classList.remove('reordering'); $('routingRuleStackStatus').textContent = ''; });
    clean(() => stackView.dispose());
    rules = []; busy = false;
    if (errors.length) throw new AggregateError(errors, 'routing manager cleanup failed');
    return true;
  }
  return { load, open: openNew, renderStacks, start, dispose };
}
