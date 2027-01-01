// Preferences use the existing context-bound settings writer. This owner never
// stores browser state or invents a release URL; Main supplies the candidate.
export function createReminder({ document, translate, openExternal, preferences }) {
  if (['read', 'save', 'capture', 'isCurrent', 'publish'].some(key => typeof preferences?.[key] !== 'function')) {
    throw new TypeError('update reminder preferences are incomplete');
  }
  const ids = ['updateReminders', 'updatePreferenceStatus', 'updateReminder', 'updateReminderTitle', 'updateReminderError',
    'updateReminderDownload', 'updateReminderLater', 'updateReminderSkip'];
  const nodes = Object.fromEntries(ids.map(id => [id, document.getElementById(id)]));
  if (Object.values(nodes).some(node => !node)) throw new TypeError('update reminder elements are unavailable');
  const toggle = nodes.updateReminders, panel = nodes.updateReminder, cleanup = [];
  let disposed = false, started = false, ready = false, candidate = null, dismissedVersion = '', pending = null, failed = false;
  let returnFocus = null;

  function render() {
    if (disposed) return;
    const settings = { ...preferences.read(), ...(pending?.patch || {}) };
    toggle.checked = settings.updateReminders !== false;
    toggle.disabled = Boolean(pending);
    nodes.updateReminderSkip.disabled = Boolean(pending);
    nodes.updatePreferenceStatus.textContent = failed ? translate('tower.saveFailed') : '';
    nodes.updatePreferenceStatus.hidden = !failed;
    nodes.updateReminderError.textContent = nodes.updatePreferenceStatus.textContent;
    nodes.updateReminderError.hidden = !failed;
    const hidden = !ready || !candidate || settings.updateReminders === false ||
      candidate.version === settings.skippedUpdateVersion || candidate.version === dismissedVersion;
    if (panel.hidden && !hidden) returnFocus = document.activeElement;
    const restore = !panel.hidden && hidden && panel.contains?.(document.activeElement);
    panel.hidden = hidden;
    if (restore && returnFocus?.isConnected && !returnFocus.closest?.('[hidden]')) returnFocus.focus?.({ preventScroll: true });
    if (candidate) nodes.updateReminderTitle.textContent = translate('settings.updateAvailable', { version: candidate.version });
  }

  async function savePreference(patch) {
    if (disposed || pending) return;
    const ticket = preferences.capture(patch);
    if (!ticket || !preferences.isCurrent(ticket)) return;
    const request = { ticket, patch };
    pending = request; failed = false; render();
    const current = () => !disposed && pending === request && preferences.isCurrent(ticket);
    try {
      const result = await preferences.save(patch);
      if (current()) failed = !preferences.publish(ticket, result);
    } catch {
      if (current()) failed = true;
    } finally {
      if (!disposed && pending === request) { pending = null; render(); }
    }
  }

  function listen(node, type, callback) {
    node.addEventListener(type, callback);
    cleanup.push(() => node.removeEventListener(type, callback));
  }

  function start() {
    if (started || disposed) return false;
    started = true;
    panel.hidden = true;
    nodes.updatePreferenceStatus.hidden = true;
    listen(toggle, 'change', () => savePreference({ updateReminders: toggle.checked }));
    listen(nodes.updateReminderDownload, 'click', () => {
      if (!disposed && candidate && !panel.hidden) openExternal(candidate.url);
    });
    listen(nodes.updateReminderLater, 'click', () => {
      if (!disposed && candidate) { dismissedVersion = candidate.version; render(); }
    });
    listen(nodes.updateReminderSkip, 'click', () => candidate &&
      savePreference({ skippedUpdateVersion: candidate.version }));
    listen(document, 'app-locale-changed', render);
    return true;
  }

  function receive(next, manual) {
    if (disposed) return;
    candidate = next;
    if (manual && next) dismissedVersion = next.version;
    render();
  }

  function dispose() {
    if (disposed) return false;
    disposed = true; pending = candidate = null; panel.hidden = true;
    toggle.disabled = nodes.updateReminderSkip.disabled = false;
    const errors = [];
    for (const remove of cleanup.splice(0).reverse()) {
      try { remove(); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, 'update reminder cleanup failed');
    return true;
  }

  return Object.freeze({ start, dispose, receive, renderSettings: () => {
    ready = typeof preferences.read()?.updateReminders === 'boolean'; render();
  } });
}
