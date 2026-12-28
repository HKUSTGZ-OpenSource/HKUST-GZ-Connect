export function create({ document, api, translate, escapeHtml, renderBoard, renderService, toast,
  selectPersonal, focusCard, requestAnimationFrame, cancelAnimationFrame, retireContext } = {}) {
  if (!document || [api?.openResource, api?.openCampusBrowser, api?.toggleResourceFavorite, api?.getState,
    translate, escapeHtml, renderBoard, renderService, toast, selectPersonal, focusCard,
    requestAnimationFrame, cancelAnimationFrame].some(value => typeof value !== 'function') ||
      !Array.isArray(retireContext) || retireContext.some(value => typeof value !== 'function')) {
    throw new TypeError('resource action dependencies are required');
  }
  const boards = ['campusResources', 'connectCardBoardHost'].map(id => document.getElementById(id));
  const openButton = document.getElementById('openBrowser');
  if ([...boards, openButton].some(node => !node?.addEventListener || !node.removeEventListener)) {
    throw new TypeError('resource action markup is incomplete');
  }
  let started = false, disposed = false, published = false;
  let resources = [], groups = [], serviceDesk = null, portalServiceDesk = null;
  let token = Object.freeze({}), publicationRevision = 0, readRevision = 0;
  let openRequest = null, focusFrame = null, focusRevision = 0;
  const observed = {}, pendingFavorites = new Map(), removals = [];
  const active = () => started && !disposed;
  const context = () => token;
  const capturePublication = () => Object.freeze({ context: token, publication: publicationRevision });

  function contextFields(snapshot, full = false) {
    const fields = {};
    if (full || Object.hasOwn(snapshot, 'schoolProfile')) fields.profileId = snapshot.schoolProfile?.profileId || null;
    if (full || Object.hasOwn(snapshot.settings || {}, 'username')) fields.username = snapshot.settings?.username || '';
    if (full || typeof snapshot.loggedIn === 'boolean') fields.loggedIn = snapshot.loggedIn === true;
    return fields;
  }
  function matchesContext(snapshot) {
    const fields = contextFields(snapshot, true);
    return Object.keys(observed).every(key => observed[key] === fields[key]);
  }
  function render() {
    if (!active()) return;
    renderBoard({ resources, groups, translate, escapeHtml,
      scope: `${observed.profileId || ''}/${observed.loggedIn === true}` });
    if (active()) renderService();
  }
  function retireFocus() {
    focusRevision++;
    const frame = focusFrame; focusFrame = null;
    if (frame !== null) cancelAnimationFrame(frame);
  }
  function retireOperations(errors) {
    openRequest = null; readRevision++;
    const requests = [...pendingFavorites.values()]; pendingFavorites.clear();
    for (const { button } of requests) {
      try { button.removeAttribute('aria-disabled'); } catch (error) { errors.push(error); }
    }
    try { retireFocus(); } catch (error) { errors.push(error); }
  }
  function adoptContext(snapshot, full, repaint) {
    const fields = contextFields(snapshot, full);
    if (Object.entries(fields).every(([key, value]) => observed[key] === value)) return false;
    Object.assign(observed, fields);
    // This identity represents only context already visible through Main DTOs.
    // It never exposes account labels in DOM attributes or creates a wire key.
    token = Object.freeze({}); publicationRevision++;
    resources = []; groups = []; serviceDesk = null; portalServiceDesk = null;
    const errors = [];
    retireOperations(errors);
    for (const retire of retireContext) {
      try { retire(); } catch (error) { errors.push(error); }
    }
    if (repaint && published) {
      try { render(); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, 'resource context cleanup failed');
    return true;
  }
  function updateContext(snapshot, { repaint = true } = {}) {
    return active() && snapshot && typeof snapshot === 'object' ? adoptContext(snapshot, false, repaint) : false;
  }
  function publishSnapshot(snapshot) {
    if (!active() || !snapshot || typeof snapshot !== 'object') return;
    adoptContext(snapshot, true, false);
    if (!active() || !matchesContext(snapshot)) return;
    resources = Array.isArray(snapshot.campusResources) ? snapshot.campusResources : [];
    groups = Array.isArray(snapshot.resourceGroups) ? snapshot.resourceGroups : [];
    serviceDesk = snapshot.serviceDesk || null;
    published = true; publicationRevision++; render();
  }
  function publishState(snapshot, request, current) {
    if (!active() || !request || typeof current !== 'function' || !current() || !snapshot ||
        !Array.isArray(snapshot.campusResources) || !Array.isArray(snapshot.resourceGroups)) return false;
    if ((request.context === token && (request.publication === publicationRevision || !matchesContext(snapshot))) ||
        (!published && matchesContext(snapshot))) {
      publishSnapshot(snapshot); return active() && current();
    }
    return publishRead(snapshot, request, current);
  }
  function setResources(value) {
    if (!active() || !Array.isArray(value)) return;
    resources = value; publicationRevision++; render();
  }
  function setGroups(value) {
    if (!active() || !Array.isArray(value)) return;
    groups = value; publicationRevision++; render();
  }
  function publishCatalog(catalog) {
    if (!active() || (catalog !== null && catalog?.state !== 'ready')) return;
    portalServiceDesk = catalog === null ? null : {
      schemaVersion: 1, applicationGroups: catalog.applicationGroups, applications: catalog.applications,
      serviceGroups: catalog.serviceGroups, serviceItems: catalog.serviceItems,
    };
    renderService();
  }

  // Whole-directory mutation replies can arrive out of order. A fresh local
  // read reconciles a committed write only while its initiating context and
  // the publication it observed are still current; never relabel an old reply.
  async function reconcileResources(startingContext, current) {
    const revision = publicationRevision, read = ++readRevision;
    try {
      const snapshot = await api.getState();
      if (!current() || startingContext !== token || revision !== publicationRevision || read !== readRevision ||
          !snapshot || !matchesContext(snapshot) || !Array.isArray(snapshot.campusResources) || !Array.isArray(snapshot.resourceGroups)) return false;
      resources = snapshot.campusResources; groups = snapshot.resourceGroups; publicationRevision++; render(); return true;
    } catch { return false; /* A later explicit state refresh can display the committed change. */ }
  }
  function publishResult(result, request, current) {
    if (!active() || !request || token !== request.context || typeof current !== 'function' || !current()) return false;
    const nextResources = Array.isArray(result?.resources), nextGroups = Array.isArray(result?.groups);
    if (!nextResources && !nextGroups) return false;
    if (publicationRevision !== request.publication) return reconcileResources(request.context, current);
    if (nextResources) resources = result.resources;
    if (nextGroups) groups = result.groups;
    publicationRevision++; render(); return true;
  }
  function publishRead(snapshot, request, current) {
    if (!active() || !request || token !== request.context || typeof current !== 'function' || !current() ||
        !snapshot || !matchesContext(snapshot) || !Array.isArray(snapshot.campusResources) || !Array.isArray(snapshot.resourceGroups)) return false;
    return publishResult({ resources: snapshot.campusResources, groups: snapshot.resourceGroups }, request, current);
  }
  async function openCampus(selected) {
    if (!active() || openRequest) return;
    const request = { context: token, publication: publicationRevision }; openRequest = request;
    const current = () => active() && token === request.context && openRequest === request;
    try {
      const result = selected && typeof selected === 'object' && selected.id
        ? await api.openResource(selected.id)
        : await api.openCampusBrowser({ url: String(selected || '') });
      if (!current()) return;
      const admitted = await publishResult(result, request, current);
      if ((Array.isArray(result?.resources) || Array.isArray(result?.groups)) && admitted !== true) return;
      if (current() && !result?.ok) toast(result?.error || translate('quick.browserOpenFailed'), 'error');
    } catch {
      if (current()) toast(translate('quick.browserOpenFailed'), 'error');
    } finally {
      if (current()) openRequest = null;
    }
  }
  async function openDeepLink(resourceId, fallbackUrl) {
    if (!active()) return;
    if (resourceId && resources.some(resource => resource.id === resourceId)) {
      await openCampus({ id: resourceId }); return;
    }
    if (fallbackUrl) await openCampus(fallbackUrl);
  }
  async function toggleFavorite(resource, button) {
    if (!active() || pendingFavorites.has(resource.id)) return;
    const request = { button, context: token, publication: publicationRevision };
    pendingFavorites.set(resource.id, request); button.setAttribute('aria-disabled', 'true');
    const current = () => active() && token === request.context && pendingFavorites.get(resource.id) === request;
    try {
      const result = await api.toggleResourceFavorite(resource.id);
      if (!current()) return;
      if (!result?.ok) { toast(result?.error || translate('resources.favoriteFailed'), 'error'); return; }
      if (await publishResult(result, request, current) !== true) return;
      if (current()) toast(translate(resource.favorite ? 'resources.unfavoriteSaved' : 'resources.favoriteSaved'));
    } catch {
      if (current()) toast(translate('resources.favoriteFailed'), 'error');
    } finally {
      if (current()) { pendingFavorites.delete(resource.id); button.removeAttribute('aria-disabled'); }
    }
  }
  function handleResourceAction(event, root) {
    if (!active() || !root.contains(event.target)) return;
    const target = event.target.closest?.('[data-campus-id]');
    const resource = resources.find(item => item.id === target?.dataset.campusId);
    if (!resource) return;
    const button = event.target.closest?.('[data-resource-action]');
    if (button?.dataset.resourceAction === 'favorite') void toggleFavorite(resource, button);
    if (button?.dataset.resourceAction === 'open') void openCampus(resource);
  }
  function focusFavorite({ groupId }) {
    if (!active()) return;
    retireFocus(); const revision = focusRevision, startingContext = token;
    selectPersonal();
    if (!active() || token !== startingContext || revision !== focusRevision) return;
    focusFrame = requestAnimationFrame(() => {
      if (!active() || token !== startingContext || revision !== focusRevision) return;
      focusFrame = null;
      if (!document.querySelector('dialog[open]')) focusCard(groupId ? 'user-collection' : 'system-widget', groupId || 'ungrouped-favorites');
    });
  }
  function listen(node, type, callback) {
    const handler = event => { if (active()) return callback(event); };
    node.addEventListener(type, handler); removals.push(() => node.removeEventListener(type, handler));
  }
  function start() {
    if (started || disposed) return false;
    started = true;
    for (const board of boards) listen(board, 'click', event => handleResourceAction(event, board));
    listen(openButton, 'click', () => { void openCampus(); });
    return true;
  }
  function dispose() {
    if (disposed) return false;
    disposed = true; token = Object.freeze({}); publicationRevision++;
    resources = []; groups = []; serviceDesk = null; portalServiceDesk = null;
    const errors = []; retireOperations(errors);
    for (const remove of removals.splice(0).reverse()) {
      try { remove(); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, 'resource action cleanup failed');
    return true;
  }
  return Object.freeze({ start, dispose, context, capturePublication, publishResult, publishRead, updateContext, publishSnapshot, publishState, render,
    getResources: () => resources, getGroups: () => groups, getServiceDesk: () => portalServiceDesk || serviceDesk,
    setResources, setGroups, publishCatalog, openCampus, openDeepLink, focusFavorite });
}
