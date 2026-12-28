import { createSnapshotState } from './snapshot.mjs';
import { createView } from './view.mjs';

export function create({ document, target, platform = '', api, resources,
  statusConsumers = [], telemetryConsumers = [], settingsConsumers = [], retireSettings = [],
  dispatchLocale, dispatchState, onUpdate, refreshEnvironment, reportError } = {}) {
  if ([document?.getElementById, document?.querySelector, document?.addEventListener, document?.removeEventListener,
    target?.addEventListener, target?.removeEventListener, api?.getState, api?.save, api?.openLog, api?.onStatus,
    api?.onTelemetry, resources?.capturePublication, resources?.publishState, resources?.updateContext,
    dispatchLocale, dispatchState, onUpdate, refreshEnvironment, reportError].some(value => typeof value !== 'function') ||
      [statusConsumers, telemetryConsumers, settingsConsumers, retireSettings].some(list =>
        !Array.isArray(list) || list.some(value => typeof value !== 'function'))) {
    throw new TypeError('control state capabilities are incomplete');
  }
  const $ = id => document.getElementById(id), cleanup = [], preferences = new Map();
  let started = false, disposed = false;
  const active = () => started && !disposed;
  const model = createSnapshotState({ active });
  const view = createView({ document, platform, active, dispatchLocale, dispatchState,
    statusConsumers, telemetryConsumers, settingsConsumers, onUpdate });

  function retireContext() {
    preferences.clear();
    const errors = [];
    for (const retire of retireSettings) {
      try { retire(); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, 'settings context cleanup failed');
  }

  function receiveStatus(patch) {
    const accepted = model.receiveStatus(patch);
    if (!accepted) return;
    const errors = [];
    if (typeof patch.locale === 'string') view.applyLocale(patch.locale);
    if (accepted.changed) { try { retireContext(); } catch (error) { errors.push(error); } }
    try { resources.updateContext(patch); } catch (error) { errors.push(error); }
    if (active()) view.renderStatus(patch);
    if (errors.length) throw new AggregateError(errors, 'control context cleanup failed');
  }

  async function refreshState({ preserveTower = false, isCurrent = () => true } = {}) {
    if (!active()) return undefined;
    const read = model.captureRead(), publication = resources.capturePublication();
    const current = snapshot => active() && model.readCurrent(read, snapshot) && isCurrent(snapshot);
    const snapshot = await api.getState();
    if (!current(snapshot)) return undefined;
    view.applyLocale(model.localeForRead(read, snapshot));
    if (!current(snapshot)) return undefined;
    const admitted = resources.publishState(snapshot, publication, () => current(snapshot));
    if ((admitted?.then ? await admitted : admitted) !== true || !current(snapshot)) return undefined;
    const accepted = model.commitRead(read, snapshot);
    if (!accepted) return undefined;
    const context = model.context();
    // Accepting a new context can itself retire the caller's settings ticket.
    // Finish the admitted snapshot's presentation, but return no success to a
    // retired caller that would otherwise show its old save feedback.
    const published = () => active() && model.ownsRead(read) && model.context() === context;
    if (accepted.changed) retireContext();
    if (!published()) return undefined;
    view.renderSnapshot(accepted.snapshot, { preserveTower, pendingPreferences:[...preferences.keys()] });
    if (!published()) return undefined;
    if (document.querySelector('.page.active')?.dataset.page === 'connect') refreshEnvironment(accepted.snapshot.loggedIn === true);
    return published() && isCurrent(accepted.snapshot) ? accepted.snapshot : undefined;
  }

  async function savePreference(field) {
    if (!active()) return;
    const value = $(field).value, ticket = model.captureSettings({ [field]:value });
    const request = { ticket }; preferences.set(field, request);
    const current = () => active() && preferences.get(field) === request && model.isSettingsCurrent(ticket);
    try {
      const result = await api.save({ [field]:value });
      if (!current()) return;
      if (!model.publishSettings(ticket, result)) {
        view.renderPreference(field, model.getSettings());
        reportError(result?.error || view.translate('tower.saveFailed')); return;
      }
      view.renderPreference(field, model.getSettings());
      if (field === 'language') await refreshState({ preserveTower:true, isCurrent:current });
    } catch {
      if (current()) { view.renderPreference(field, model.getSettings()); reportError(view.translate('tower.saveFailed')); }
    } finally {
      if (preferences.get(field) === request) preferences.delete(field);
    }
  }

  function listen(node, type, callback) {
    const owned = (...args) => active() ? callback(...args) : undefined;
    cleanup.push(() => node.removeEventListener(type, owned));
    node.addEventListener(type, owned);
  }

  function subscribe(register, callback) {
    const owned = (...args) => active() ? callback(...args) : undefined;
    const unsubscribe = register(owned);
    if (typeof unsubscribe !== 'function') throw new TypeError('control subscription must return its unsubscribe');
    cleanup.push(unsubscribe);
  }

  function start() {
    if (started || disposed) return false;
    started = true;
    subscribe(api.onStatus, receiveStatus);
    subscribe(api.onTelemetry, view.renderTelemetry);
    for (const field of ['closeAction','language']) listen($(field), 'change', () => savePreference(field));
    listen($('openLog2'), 'click', () => api.openLog());
    listen($('openLogLink'), 'click', event => { event.preventDefault(); return api.openLog(); });
    listen(document, 'visibilitychange', async () => {
      if (document.hidden) return;
      try {
        const snapshot = await refreshState({ preserveTower:true });
        if (active() && snapshot) refreshEnvironment(model.getState().loggedIn === true);
      } catch { if (active()) reportError(view.translate('tower.saveFailed')); }
    });
    return true;
  }

  function dispose() {
    if (disposed) return false;
    disposed = true; preferences.clear(); model.dispose();
    const errors = [];
    for (const retire of cleanup.splice(0).reverse()) {
      try { retire(); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, 'control state cleanup failed');
    return true;
  }
  return Object.freeze({ start, dispose, refreshState, translate:view.translate, showView:view.showView,
    getConnectionState:model.getState, getSettings:model.getSettings,
    captureSettings:model.captureSettings, isSettingsCurrent:model.isSettingsCurrent, publishSettings:model.publishSettings });
}
