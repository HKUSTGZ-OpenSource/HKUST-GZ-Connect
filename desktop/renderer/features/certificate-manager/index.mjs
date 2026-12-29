// Shared view helpers, local to this manager (the legacy shared module is gone).
function escapeHtml(value) {
  return String(value).replace(/[&<>"]/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;',
  }[character]));
}

function operationError(result, fallback) {
  const message = typeof result?.error === 'string' ? result.error.trim() : '';
  return message ? message.slice(0, 300) : fallback;
}

function collectionFromResult(result, key) {
  if (Array.isArray(result)) return result;
  return Array.isArray(result?.[key]) ? result[key] : null;
}

function formatManagerTime(value, translate, doc) {
  const numeric = value === null || value === undefined || value === ''
    ? Number.NaN
    : Number(value);
  const instant = Number.isFinite(numeric) ? new Date(numeric) : new Date(String(value || ''));
  if (!Number.isFinite(instant.getTime())) return translate('common.unknownTime');
  try {
    return new Intl.DateTimeFormat(doc.documentElement.lang || 'zh-CN', {
      dateStyle: 'medium', timeStyle: 'short',
    }).format(instant);
  } catch {
    return instant.toLocaleString();
  }
}

export function certificatePinsForView(input) {
  return (Array.isArray(input) ? input : []).filter((pin) => (
    pin && typeof pin.origin === 'string' && pin.origin.length <= 2048
    && typeof pin.fingerprint === 'string' && /^[a-f0-9]{64}$/iu.test(pin.fingerprint)
  )).slice(0, 32).map((pin) => ({
    origin: pin.origin,
    fingerprint: pin.fingerprint.toLowerCase(),
    updatedAt: pin.updatedAt,
  }));
}

export function create({ api, document: doc, translate, setTimeoutFn, clearTimeoutFn } = {}) {
  if ([api?.listCertificatePins, api?.deleteCertificatePin, doc?.getElementById, translate,
    setTimeoutFn, clearTimeoutFn].some(dependency => typeof dependency !== 'function')) {
    throw new TypeError('certificate manager capabilities are required');
  }
  const $ = id => doc.getElementById(id);
  const dialog = $('certificatePinsDialog');
  const list = $('certificatePinList');
  const listeners = [
    [$('manageCertificatePins'), 'click', open],
    [$('closeCertificatePinsDialog'), 'click', () => { if (!disposed) dialog.close(); }],
    [dialog, 'close', closed],
    [list, 'click', onAction],
    [doc, 'app-locale-changed', () => { if (!disposed && dialog.open) renderList(); }],
  ];
  if (listeners.some(([node]) => !node?.addEventListener || !node.removeEventListener) ||
      ['certificatePinStatus', 'certificatePinError', 'certificatePinSaved'].some(id => !$(id))) {
    throw new TypeError('certificate manager markup is incomplete');
  }
  let pins = [], busy = false, pendingOrigin = '', pendingTimer = null;
  let started = false, disposed = false, viewRevision = 0, confirmationRevision = 0;
  const live = () => started && !disposed;
  const current = revision => live() && dialog.open && revision === viewRevision;

  function disarmDelete() {
    confirmationRevision++;
    pendingOrigin = '';
    if (pendingTimer !== null) clearTimeoutFn(pendingTimer);
    pendingTimer = null;
  }

  function renderList() {
    if (!live()) return;
    const esc = escapeHtml;
    list.innerHTML = pins.map((pin, index) => {
      const pending = pendingOrigin === pin.origin;
      const disabled = busy ? ' disabled' : '';
      const actions = pending
        ? `<button class="mini confirm-action" type="button" data-certificate-action="delete" data-certificate-index="${index}"${disabled}>${esc(translate('certificates.confirmRevoke'))}</button>`
          + `<button class="mini" type="button" data-certificate-action="cancel-delete" data-certificate-index="${index}"${disabled}>${esc(translate('certificates.cancelRevoke'))}</button>`
        : `<button class="mini danger-action" type="button" data-certificate-action="delete" data-certificate-index="${index}"${disabled}>${esc(translate('certificates.revoke'))}</button>`;
      return `<div class="manager-item certificate-pin-item" role="listitem">`
        + `<div class="manager-item-main"><div class="manager-item-title">${esc(pin.origin)}</div>`
        + `<code class="certificate-fingerprint">${esc(pin.fingerprint)}</code>`
        + `<span class="manager-time">${esc(translate('certificates.updated', { time: formatManagerTime(pin.updatedAt, translate, doc) }))}</span></div>`
        + `<div class="manager-item-actions">${actions}</div></div>`;
    }).join('');
    $('certificatePinStatus').textContent = pins.length ? '' : translate('certificates.empty');
  }

  function setBusy(nextBusy) {
    busy = nextBusy;
    list.setAttribute('aria-busy', String(nextBusy));
    renderList();
  }

  async function load(revision) {
    if (!current(revision)) return false;
    list.innerHTML = '';
    $('certificatePinStatus').textContent = translate('certificates.loading');
    $('certificatePinError').textContent = '';
    $('certificatePinSaved').textContent = '';
    try {
      const result = await api.listCertificatePins();
      if (!current(revision)) return false;
      if (result?.ok === false) throw new Error(operationError(result, translate('certificates.loadFailed')));
      const next = collectionFromResult(result, 'pins');
      if (!next) throw new Error(translate('certificates.loadFailed'));
      pins = certificatePinsForView(next);
      renderList();
      return true;
    } catch (error) {
      if (!current(revision)) return false;
      pins = [];
      list.innerHTML = '';
      $('certificatePinStatus').textContent = '';
      $('certificatePinError').textContent = error?.message || translate('certificates.loadFailed');
      return false;
    }
  }

  async function open() {
    if (!live() || (dialog.open && busy)) return false;
    const revision = ++viewRevision;
    disarmDelete();
    if (!dialog.open) dialog.showModal();
    setBusy(true);
    try {
      const loaded = await load(revision);
      if (current(revision)) $('closeCertificatePinsDialog').focus();
      return current(revision) && loaded;
    } finally {
      if (current(revision)) setBusy(false);
    }
  }

  function clearView() {
    pins = [];
    busy = false;
    list.innerHTML = '';
    list.setAttribute('aria-busy', 'false');
    for (const id of ['certificatePinStatus', 'certificatePinError', 'certificatePinSaved']) $(id).textContent = '';
  }

  function closed() {
    if (!live() || dialog.open) return;
    viewRevision++;
    disarmDelete();
    clearView();
  }

  async function onAction(event) {
    if (!live() || !dialog.open) return;
    const button = event.target?.closest?.('[data-certificate-action]');
    const index = Number(button?.dataset.certificateIndex);
    const pin = Number.isInteger(index) ? pins[index] : null;
    if (!button || !pin || busy) return;
    if (button.dataset.certificateAction === 'cancel-delete') {
      disarmDelete();
      renderList();
      return;
    }
    if (button.dataset.certificateAction !== 'delete') return;
    const revision = viewRevision;
    if (pendingOrigin !== pin.origin) {
      disarmDelete();
      pendingOrigin = pin.origin;
      const confirmation = confirmationRevision;
      pendingTimer = setTimeoutFn(() => {
        if (!current(revision) || confirmation !== confirmationRevision) return;
        disarmDelete();
        renderList();
      }, 4000);
      renderList();
      return;
    }
    disarmDelete();
    setBusy(true);
    $('certificatePinError').textContent = '';
    $('certificatePinSaved').textContent = '';
    try {
      const result = await api.deleteCertificatePin({ origin: pin.origin, fingerprint: pin.fingerprint });
      if (!current(revision)) return;
      if (result?.ok === false) throw new Error(operationError(result, translate('certificates.deleteFailed')));
      const next = collectionFromResult(result, 'pins');
      if (next) {
        pins = certificatePinsForView(next);
        renderList();
      } else {
        await load(revision);
      }
      if (current(revision)) $('certificatePinSaved').textContent = translate('certificates.revoked');
    } catch (error) {
      if (current(revision)) $('certificatePinError').textContent = error?.message || translate('certificates.deleteFailed');
    } finally {
      if (current(revision)) setBusy(false);
    }
  }

  function start() {
    if (started || disposed) return false;
    started = true;
    for (const [node, type, handler] of listeners) node.addEventListener(type, handler);
    return true;
  }

  function dispose() {
    if (disposed) return false;
    disposed = true;
    viewRevision++;
    confirmationRevision++;
    pendingOrigin = '';
    pins = [];
    busy = false;
    const errors = [];
    const attempt = operation => { try { operation(); } catch (error) { errors.push(error); } };
    const timer = pendingTimer;
    pendingTimer = null;
    if (timer !== null) attempt(() => clearTimeoutFn(timer));
    for (const [node, type, handler] of listeners) attempt(() => node.removeEventListener(type, handler));
    if (dialog.open) attempt(() => dialog.close());
    attempt(() => { list.innerHTML = ''; });
    attempt(() => list.setAttribute('aria-busy', 'false'));
    for (const id of ['certificatePinStatus', 'certificatePinError', 'certificatePinSaved']) {
      attempt(() => { $(id).textContent = ''; });
    }
    if (errors.length) throw new AggregateError(errors, 'certificate manager cleanup failed');
    return true;
  }

  return Object.freeze({ open, renderList, start, dispose });
}
