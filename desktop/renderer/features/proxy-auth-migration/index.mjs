export function create({ api, document: doc, translate, getSettings, captureSettings, isSettingsCurrent, publishSettings, isTowerBusy, flash } = {}) {
  if ([api?.save, doc?.getElementById, translate, getSettings, captureSettings, isSettingsCurrent, publishSettings, isTowerBusy, flash]
    .some(dependency => typeof dependency !== 'function')) {
    throw new TypeError('proxy authentication migration capabilities are required');
  }
  const $ = id => doc.getElementById(id);
  const banner = $('proxyAuthMigration');
  const controls = ['strictProxyAuth', 'towerSave', 'proxyAuthMigrationEnable', 'proxyAuthMigrationKeep'].map($);
  const listeners = [
    [$('proxyAuthMigrationEnable'), 'click', () => { void applyStrict(true); }],
    [$('proxyAuthMigrationKeep'), 'click', () => { void keepCompatibility(); }],
  ];
  if (!banner || controls.some(control => !control) || listeners.some(([node]) =>
    typeof node.addEventListener !== 'function' || typeof node.removeEventListener !== 'function')) {
    throw new TypeError('proxy authentication migration markup is incomplete');
  }
  let started = false, disposed = false, operation = null;
  const live = () => started && !disposed;
  const current = request => live() && operation === request && isSettingsCurrent(request.ticket);

  function render() {
    if (!live()) return false;
    const settings = getSettings();
    banner.hidden = settings.proxyAuthMigrationPending !== true;
    $('proxyAuthMigrationEnable').disabled = operation !== null || isTowerBusy();
    $('proxyAuthMigrationKeep').disabled = operation !== null || isTowerBusy();
    return true;
  }

  function begin(intent) {
    const request = { ticket: captureSettings(intent), controls: controls.map(node => ({ node, disabled: node.disabled })) };
    operation = request;
    for (const node of controls) node.disabled = true;
    render();
    return request;
  }

  function finish(request) {
    if (!request || operation !== request) return;
    operation = null;
    for (const { node, disabled } of request.controls) node.disabled = disabled;
    render();
  }

  async function applyStrict(requested) {
    if (!live()) return { ok: false, stale: true };
    const checkbox = $('strictProxyAuth');
    const settings = getSettings();
    const previous = settings.strictProxyAuth === true;
    if (operation || isTowerBusy()) {
      checkbox.checked = previous;
      return { ok: false, busy: true };
    }
    if (requested === previous && settings.proxyAuthMigrationPending !== true) {
      return { ok: true, unchanged: true };
    }

    const request = begin({ strictProxyAuth: requested, proxyAuthMigrationPending: false });
    try {
      flash(translate('tower.proxyAuthSwitching'));
      if (!current(request)) return { ok: false, stale: true };
      // Main owns the narrow migration transaction. Retirement only stops
      // this Renderer owner from publishing its eventual settings/DOM result.
      const result = await api.save({ strictProxyAuth: requested });
      if (!current(request)) return { ok: false, stale: true };
      if (!result?.ok) {
        checkbox.checked = previous;
        flash(result?.error || translate('tower.saveFailed'), true);
        return result || { ok: false };
      }
      if (!publishSettings(request.ticket, result)) return { ok:false, stale:true };
      const next = getSettings();
      if (!current(request)) return { ok: false, stale: true };
      checkbox.checked = next.strictProxyAuth === true;
      const stateLabel = translate(checkbox.checked ? 'tower.proxyAuthOn' : 'tower.proxyAuthOff');
      flash(result.warning || translate(
        result.reconnected ? 'tower.proxyAuthReconnected' : 'tower.proxyAuthApplied',
        { state: stateLabel },
      ), !!result.warning);
      return result;
    } catch (error) {
      if (!current(request)) return { ok: false, stale: true };
      checkbox.checked = previous;
      flash(error?.message || translate('tower.saveFailed'), true);
      return { ok: false };
    } finally {
      finish(request);
    }
  }

  async function keepCompatibility() {
    if (!live()) return { ok: false, stale: true };
    const settings = getSettings();
    if (operation || isTowerBusy() || settings.proxyAuthMigrationPending !== true) {
      return { ok: false, unchanged: true };
    }
    const request = begin({ proxyAuthMigrationPending: false });
    try {
      const result = await api.save({ proxyAuthMigrationAcknowledged: true });
      if (!current(request)) return { ok: false, stale: true };
      if (!result?.ok) {
        flash(result?.error || translate('tower.saveFailed'), true);
        return result || { ok: false };
      }
      if (!publishSettings(request.ticket, result)) return { ok:false, stale:true };
      if (!current(request)) return { ok: false, stale: true };
      flash(translate('tower.proxyAuthOff'));
      return result;
    } catch (error) {
      if (!current(request)) return { ok: false, stale: true };
      flash(error?.message || translate('tower.saveFailed'), true);
      return { ok: false };
    } finally {
      finish(request);
    }
  }

  function start() {
    if (started || disposed) return false;
    started = true;
    for (const [node, type, handler] of listeners) node.addEventListener(type, handler);
    render();
    return true;
  }

  function resetContext() {
    if (!live()) return false;
    finish(operation); render(); return true;
  }

  function dispose() {
    if (disposed) return false;
    disposed = true;
    for (const [node, type, handler] of listeners) node.removeEventListener(type, handler);
    finish(operation);
    banner.hidden = true;
    return true;
  }

  return Object.freeze({ applyStrict, isBusy: () => operation !== null, keepCompatibility, render, start, resetContext, dispose });
}
