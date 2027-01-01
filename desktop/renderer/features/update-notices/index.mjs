import { createReminder } from './reminder.mjs';

function create({ document, translate, checkUpdate, openExternal, preferences } = {}) {
  if (!document || typeof document.getElementById !== 'function' ||
      typeof document.addEventListener !== 'function' ||
      typeof document.removeEventListener !== 'function' ||
      typeof translate !== 'function' || typeof checkUpdate !== 'function' ||
      typeof openExternal !== 'function') {
    throw new TypeError('update notice dependencies are incomplete');
  }
  const reminder = createReminder({ document, translate, openExternal, preferences });
  const hint = document.getElementById('updateHint');
  const message = document.getElementById('updateMessage');
  const downloadButton = document.getElementById('updateDownload');
  const checkButton = document.getElementById('checkUpdateBtn');
  if (!hint || !message || [downloadButton, checkButton].some(button =>
    !button || typeof button.addEventListener !== 'function' ||
    typeof button.removeEventListener !== 'function')) {
    throw new TypeError('update notice elements are unavailable');
  }

  const unlisten = [];
  let started = false, disposed = false, sequence = 0;
  let notice = null, knownUpdate = null, manualRequest = null;

  function listen(target, type, handler) {
    target.addEventListener(type, handler);
    unlisten.push(() => target.removeEventListener(type, handler));
  }

  function render(view = null) {
    if (disposed || !notice) return;
    // Only an explicit check may reveal its feedback. A later reply must not
    // reclaim the scroll position or focus after the user has moved elsewhere.
    const reveal = view && document.activeElement === view.focus &&
      (!view.scrollport || view.scrollport.scrollTop === view.scrollTop);
    const key = notice.kind === 'available' ? 'settings.updateAvailable' :
      notice.kind === 'checking' ? 'settings.updateChecking' :
      notice.kind === 'latest' ? 'settings.updateLatest' : 'settings.updateFailed';
    const text = translate(key, notice.kind === 'available' ? { version: notice.version } : undefined);
    if (message.textContent !== text) message.textContent = text;
    const downloadLabel = translate('settings.updateDownload');
    if (downloadButton.textContent !== downloadLabel) downloadButton.textContent = downloadLabel;
    downloadButton.hidden = notice.kind !== 'available';
    hint.hidden = false;
    if (reveal && hint.getClientRects().length) {
      hint.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
      if (view.scrollport) view.scrollTop = view.scrollport.scrollTop;
    }
  }

  function renderResult(result, { manual = false, view = null } = {}) {
    if (disposed || (!manual && manualRequest)) return;
    if (result && result.updateAvailable) {
      const next = { kind: 'available', version: String(result.latestVersion || ''), url: String(result.url || '') };
      // Main's unchanged cached snapshot must not replace a newer manual answer.
      if (!manual && knownUpdate?.version === next.version && knownUpdate.url === next.url) return;
      knownUpdate = next;
      notice = next;
      reminder.receive(next, manual);
    } else if (manual) {
      notice = { kind: result ? 'latest' : 'failed' };
      reminder.receive(null, true);
    } else return;
    render(view);
  }

  function setBusy(busy) {
    // Keep the native button focusable while pending; the request guard handles
    // repeated mouse and keyboard activation without dropping keyboard focus.
    for (const attribute of ['aria-busy', 'aria-disabled']) {
      if (busy) checkButton.setAttribute(attribute, 'true');
      else checkButton.removeAttribute(attribute);
    }
  }

  function runCheck(manual = false) {
    if (disposed) return Promise.resolve();
    if (manualRequest) return manualRequest.promise;
    const isManual = manual === true;
    const scrollport = isManual ? hint.closest('.content') : null;
    const request = { sequence: ++sequence, view: isManual ? {
      focus: document.activeElement, scrollport, scrollTop: scrollport?.scrollTop,
    } : null };
    if (isManual) {
      manualRequest = request;
      setBusy(true);
      notice = { kind: 'checking' };
      render(request.view);
    }
    request.promise = (async () => {
      try {
        const result = await checkUpdate(isManual);
        if (!disposed && request.sequence === sequence) {
          renderResult(result, { manual: isManual, view: request.view });
        }
      } catch {
        if (!disposed && request.sequence === sequence && isManual) {
          renderResult(null, { manual: true, view: request.view });
        }
      } finally {
        if (!disposed && manualRequest === request) {
          manualRequest = null;
          setBusy(false);
        }
      }
    })();
    return request.promise;
  }

  function onDownloadClick() {
    if (!disposed && notice?.kind === 'available' && notice.url) openExternal(notice.url);
  }

  function start() {
    if (started || disposed) return false;
    started = true;
    reminder.start();
    setBusy(Boolean(manualRequest));
    if (!notice) {
      hint.hidden = true;
      downloadButton.hidden = true;
      message.textContent = '';
    }
    listen(downloadButton, 'click', onDownloadClick);
    listen(checkButton, 'click', () => runCheck(true));
    listen(document, 'app-locale-changed', () => render());
    return true;
  }

  function dispose() {
    if (disposed) return false;
    disposed = true;
    started = false;
    sequence++;
    manualRequest = notice = knownUpdate = null;
    const errors = [];
    try { reminder.dispose(); } catch (error) { errors.push(error); }
    try { setBusy(false); } catch (error) { errors.push(error); }
    for (const remove of unlisten.splice(0).reverse()) {
      try { remove(); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, 'update notice cleanup failed');
    return true;
  }

  return Object.freeze({ dispose, renderResult, renderSettings: reminder.renderSettings, runCheck, start });
}

export { create };
