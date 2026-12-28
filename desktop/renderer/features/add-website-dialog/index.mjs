function hostnameFor(value) {
  const source = String(value || '').trim();
  if (!source) return '';
  const candidate = /^(?:https?:)?\/\//iu.test(source) ? source : `https://${source}`;
  try {
    const parsed = new URL(candidate.startsWith('//') ? `https:${candidate}` : candidate);
    return ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password
      ? parsed.hostname : '';
  } catch { return ''; }
}

export function create({
  api,
  document: doc,
  translate,
  getResources,
  getGroups,
  getContext,
  capturePublication,
  publishResult,
  publishRead,
  toast = () => {},
  setTimeoutFn,
  clearTimeoutFn,
} = {}) {
  for (const dependency of [translate, getResources, getGroups, getContext, capturePublication, publishResult, publishRead,
    toast, setTimeoutFn, clearTimeoutFn]) {
    if (typeof dependency !== 'function') throw new TypeError('add website dependencies are incomplete');
  }
  if (!api || typeof api.previewRoutingTarget !== 'function' ||
      typeof api.createFavoriteResource !== 'function' ||
      typeof api.openResource !== 'function' || typeof api.getState !== 'function' ||
      typeof doc?.getElementById !== 'function' || typeof doc?.createElement !== 'function') {
    throw new TypeError('add website environment is incomplete');
  }
  const $ = (id) => doc.getElementById(id);
  const dialog = $('addWebsiteDialog');
  const fields = ['addWebsiteUrl', 'addWebsiteName', 'addWebsiteGroup', 'addWebsiteRoute',
    'submitAddWebsite', 'cancelAddWebsite', 'closeAddWebsite'];
  const required = ['addWebsite', 'addWebsiteForm', 'addWebsiteDialog', ...fields];
  if (required.map($).concat(doc).some(node => !node?.addEventListener || !node.removeEventListener)) {
    throw new TypeError('add website markup is incomplete');
  }
  let started = false;
  let disposed = false;
  const removals = [];
  let busy = false;
  let previewRevision = 0;
  let previewTimer = null;
  let nameEdited = false;
  let submission = null;
  let modelRevision = 0;

  // A retired save still committed in Main. Read current data instead of
  // publishing its old response; another publication invalidates this read.
  async function reconcileResources() {
    if (disposed) return;
    const revision = ++modelRevision;
    const context = getContext();
    const publication = capturePublication();
    const resources = getResources(), groups = getGroups();
    try {
      const state = await api.getState();
      if (disposed || context !== getContext() || revision !== modelRevision || getResources() !== resources || getGroups() !== groups ||
          !Array.isArray(state?.campusResources) || !Array.isArray(state?.resourceGroups)) return;
      await publishRead(state, publication, () => !disposed);
    } catch { /* The committed resource remains available on the next state refresh. */ }
  }

  function groupOptions(selected = '') {
    const options = [{ id: '', name: translate('addWebsite.noGroup') }, ...getGroups()];
    $('addWebsiteGroup').replaceChildren(...options.map(({ id, name }) => {
      const option = doc.createElement('option');
      option.value = id;
      option.textContent = name;
      option.selected = id === selected;
      return option;
    }));
  }

  function setBusy(next) {
    busy = next === true;
    for (const id of fields) $(id).disabled = busy;
    $('submitAddWebsite').textContent = translate(
      busy ? 'addWebsite.submitting' : 'addWebsite.submit',
    );
  }

  function clearPreview() {
    previewRevision += 1;
    clearTimeoutFn(previewTimer);
    previewTimer = null;
    $('addWebsitePreview').hidden = true;
    $('addWebsitePreview').textContent = '';
    $('addWebsiteConflict').hidden = true;
    $('addWebsiteConflict').textContent = '';
  }

  function routeSourceLabel(source) {
    const key = `routing.source.${source || 'default'}`;
    const translated = translate(key);
    return translated === key ? translate('routing.source.default') : translated;
  }

  function conflictFor(host) {
    if (!host) return [];
    return getResources().filter((resource) => !resource.builtin && hostnameFor(resource.url) === host);
  }

  async function preview(forSubmission = false) {
    if (!started || disposed || (busy && !forSubmission)) return null;
    const value = $('addWebsiteUrl').value.trim();
    if (!value) { clearPreview(); return null; }
    const revision = ++previewRevision;
    const context = getContext();
    const result = await api.previewRoutingTarget(value).catch(() => null);
    if (disposed || context !== getContext() || revision !== previewRevision) return null;
    if (!result?.ok || !result.target) {
      $('addWebsitePreview').textContent = result?.error || translate('addWebsite.invalidUrl');
      $('addWebsitePreview').classList.add('error');
      $('addWebsitePreview').hidden = false;
      return null;
    }
    $('addWebsitePreview').classList.remove('error');
    const route = translate(result.resolution?.route === 'direct'
      ? 'resources.routeDirect' : 'resources.routeCampus');
    $('addWebsitePreview').textContent = translate('addWebsite.preview', {
      host: result.target.host,
      route,
      source: routeSourceLabel(result.resolution?.source),
    });
    $('addWebsitePreview').hidden = false;
    if (!nameEdited && !$('addWebsiteName').value.trim()) {
      $('addWebsiteName').value = result.target.host.slice(0, 40);
    }
    const sameHost = conflictFor(result.target.host);
    const fixed = $('addWebsiteRoute').value !== 'auto';
    $('addWebsiteRouteHint').textContent = translate(fixed
      ? 'addWebsite.routeFixedHint' : 'addWebsite.routeHint');
    if (fixed) {
      $('addWebsiteConflict').textContent = translate(sameHost.length
        ? 'addWebsite.sameHostWarning' : 'addWebsite.fixedHostWarning', {
        count: sameHost.length, host: result.target.host,
      });
      $('addWebsiteConflict').hidden = false;
    } else {
      $('addWebsiteConflict').hidden = true;
      $('addWebsiteConflict').textContent = '';
    }
    return result;
  }

  function resetFields() {
    clearPreview();
    nameEdited = false;
    $('addWebsiteForm').reset();
    $('addWebsiteRoute').value = 'auto';
    $('addWebsiteRouteHint').textContent = translate('addWebsite.routeHint');
    $('addWebsiteError').textContent = '';
    groupOptions('');
    setBusy(false);
  }

  function reset() {
    if (!started || disposed) return false;
    submission = null;
    resetFields();
    return true;
  }

  function resetContext() {
    if (!started || disposed) return false;
    submission = null; modelRevision += 1; busy = false;
    const errors = [], attempt = action => { try { action(); } catch (error) { errors.push(error); } };
    attempt(resetFields);
    attempt(() => { if (dialog.open) dialog.close(); });
    if (errors.length) throw new AggregateError(errors, 'add website context cleanup failed');
    return true;
  }

  function open() {
    if (!started || disposed) return false;
    reset();
    if (!dialog.open) dialog.showModal();
    $('addWebsiteUrl').focus();
    return true;
  }

  async function submit(event) {
    event.preventDefault();
    if (!started || disposed || busy || !dialog.open) return;
    const operation = { closed: false, context: getContext() };
    submission = operation;
    const current = () => !disposed && submission === operation && operation.context === getContext();
    const editing = () => current() && dialog.open;
    $('addWebsiteError').textContent = '';
    clearTimeoutFn(previewTimer);
    previewTimer = null;
    setBusy(true);
    try {
      const checked = await preview(true);
      if (!editing()) return;
      if (!checked?.ok) {
        $('addWebsiteError').textContent = checked?.error || translate('addWebsite.invalidUrl');
        setBusy(false);
        $('addWebsiteUrl').focus();
        return;
      }
      if (!$('addWebsiteName').value.trim()) {
        $('addWebsiteName').value = checked.target.host.slice(0, 40);
      }
      const publication = capturePublication();
      const result = await api.createFavoriteResource({
        name: $('addWebsiteName').value,
        url: $('addWebsiteUrl').value,
        description: '',
        groupId: $('addWebsiteGroup').value || null,
        routePreference: $('addWebsiteRoute').value,
      });
      if (!result?.ok || !result.resource) {
        if (editing()) $('addWebsiteError').textContent = result?.error || translate('addWebsite.failed');
        return;
      }
      if (!editing()) { void reconcileResources(); return; }
      modelRevision += 1;
      const published = publishResult(result, publication, () => !disposed);
      if ((published?.then ? await published : published) !== true) return;
      if (!current()) return;
      // This close completes our save intent; a user close/reopen retires it.
      operation.closed = true;
      dialog.close();
      toast(translate(result.affectedResourceIds?.length
        ? 'addWebsite.savedSameHost' : 'addWebsite.saved'));
      if (!current()) return;
      const openingPublication = capturePublication();
      const opened = await api.openResource(result.resource.id);
      if (!current()) { if (opened?.ok) void reconcileResources(); return; }
      if (Array.isArray(opened?.resources)) {
        modelRevision += 1;
        const publishedOpen = publishResult({ resources: opened.resources }, openingPublication, () => !disposed);
        if ((publishedOpen?.then ? await publishedOpen : publishedOpen) !== true) return;
        if (!current()) return;
      }
      if (!opened?.ok) toast(opened?.error || translate('quick.browserOpenFailed'), 'error');
    } catch (error) {
      if (current()) $('addWebsiteError').textContent = error?.message || translate('addWebsite.failed');
    } finally {
      if (current()) setBusy(false);
    }
  }

  function listen(node, type, handler) {
    const owned = event => { if (!disposed) return handler(event); };
    node.addEventListener(type, owned);
    removals.push(() => node.removeEventListener(type, owned));
  }

  function start() {
    if (started || disposed) return false;
    started = true;
    listen($('addWebsite'), 'click', open);
    listen($('closeAddWebsite'), 'click', () => !busy && dialog.close());
    listen($('cancelAddWebsite'), 'click', () => !busy && dialog.close());
    listen($('addWebsiteName'), 'input', () => { nameEdited = true; });
    listen($('addWebsiteRoute'), 'change', () => { void preview(); });
    listen($('addWebsiteUrl'), 'input', () => {
      clearPreview();
      $('addWebsiteError').textContent = '';
      if (!nameEdited) $('addWebsiteName').value = '';
      previewTimer = setTimeoutFn(() => { if (!disposed) { previewTimer = null; void preview(); } }, 180);
    });
    listen($('addWebsiteUrl'), 'blur', () => { void preview(); });
    listen($('addWebsiteForm'), 'submit', submit);
    listen(dialog, 'close', () => {
      if (dialog.open) return; // Native close events may arrive after a reopen.
      if (submission?.closed) resetFields();
      else reset();
    });
    listen(doc, 'app-locale-changed', () => {
      if (dialog.open) groupOptions($('addWebsiteGroup').value);
    });
    return true;
  }

  function dispose() {
    if (disposed) return false;
    disposed = true;
    submission = null;
    modelRevision++;
    busy = false;
    const errors = [];
    const attempt = action => { try { action(); } catch (error) { errors.push(error); } };
    previewRevision++;
    const timer = previewTimer;
    previewTimer = null;
    if (timer !== null) attempt(() => clearTimeoutFn(timer));
    for (const id of ['addWebsitePreview', 'addWebsiteConflict']) attempt(() => {
      $(id).hidden = true;
      $(id).textContent = '';
    });
    for (const remove of removals.splice(0).reverse()) attempt(remove);
    if (dialog.open) attempt(() => dialog.close());
    attempt(() => $('addWebsiteForm').reset());
    attempt(() => $('addWebsiteGroup').replaceChildren());
    for (const id of fields) attempt(() => { $(id).disabled = false; });
    attempt(() => { $('addWebsiteError').textContent = ''; });
    if (errors.length) throw new AggregateError(errors, 'add website cleanup failed');
    return true;
  }

  return Object.freeze({ open, preview, reset, resetContext, start, dispose });
}
