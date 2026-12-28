import { OTHER_PROFILE, MAX_CONFIRMATION_DELAY_MS, text, profileView, confirmationView } from './model.mjs';
import { renderActiveProfile, renderConfirmation as drawConfirmation } from './view.mjs';
export { OTHER_PROFILE, confirmationView, profileView } from './model.mjs';

export function create({
  api,
  document,
  translate,
  locale = 'zh',
  getLocale = () => locale,
  now,
  setTimeoutFn,
  clearTimeoutFn,
} = {}) {
  for (const method of [
    'listSchoolProfiles', 'probeCustomGateway', 'confirmCustomGateway',
    'cancelCustomGateway', 'switchSchoolProfile', 'deleteSchoolProfile',
  ]) {
    if (typeof api?.[method] !== 'function') {
      throw new TypeError('school selector API is incomplete');
    }
  }
  if (!document || typeof document.getElementById !== 'function' ||
      typeof document.createElement !== 'function' || typeof translate !== 'function' ||
      typeof now !== 'function' || typeof setTimeoutFn !== 'function' ||
      typeof clearTimeoutFn !== 'function' || typeof getLocale !== 'function') {
    throw new TypeError('school selector environment is incomplete');
  }
  const ids = [
    'schoolProfileSelect', 'switchSchoolProfile', 'schoolProfileStatus',
    'customSchoolPanel', 'customSchoolName', 'customGatewayOrigin',
    'probeCustomGateway', 'cancelCustomGateway', 'customGatewayConfirmation',
    'customGatewaySummary', 'confirmCustomGateway', 'backCustomGateway',
    'schoolProfileError', 'brandLogo', 'brandFallback', 'brandTitle', 'brandSub',
    'titlebarText', 'connectSchoolName', 'gatewaySchoolName', 'gwName', 'settingsGateway',
    'schoolPicker', 'lgUser', 'lgPass', 'lgBtn', 'profileTrustBadge', 'settingsTrustBadge',
    'deleteSchoolProfile',
  ];
  const elements = Object.fromEntries(ids.map((id) => [id, document.getElementById(id)]));
  if (Object.values(elements).some((element) => !element)) {
    throw new TypeError('school selector markup is incomplete');
  }
  const leafInput = document.getElementById('customGatewayLeafSha256');
  const trustNotice = document.getElementById('gatewayTrustNotice');
  const trustDetails = document.getElementById('gatewayCertificateDetails');
  const trustFingerprint = document.getElementById('gatewayObservedFingerprint');
  let t = translate;
  let currentLocale = locale;
  let listRevision = 0;
  let profiles = [];
  let active = null;
  let activeContext = null;
  let confirmation = null;
  let expiryTimer = null;
  let busy = false;
  let bound = false, disposed = false, operationRevision = 0, confirmationRevision = 0, probePending = false;
  const cleanups = [];
  const currentOperation = (revision) => !disposed && revision === operationRevision;
  function listen(target, type, callback) {
    target.addEventListener(type, callback);
    cleanups.push(() => target.removeEventListener(type, callback));
  }
  function cancelProbe() {
    try { Promise.resolve(api.cancelCustomGateway()).catch(() => {}); } catch {}
  }

  function renderConfirmation() {
    if (!disposed) drawConfirmation({ elements, confirmation, translate: t, trustNotice, trustDetails, trustFingerprint });
  }
  let customGatewayEnabled = false;
  let deleteArmedProfileId = null;

  function setError(message = '') { if (!disposed) elements.schoolProfileError.textContent = message; }
  function codeMessage(code) {
    const known = new Set([
      'GATEWAY_PROBE_ALREADY_RUNNING', 'GATEWAY_PROBE_CANCELLED', 'GATEWAY_PROBE_FAILED',
      'GATEWAY_PROBE_OUTPUT_INVALID', 'GATEWAY_PROBE_START_FAILED', 'GATEWAY_PROBE_TIMEOUT',
      'GATEWAY_PROBE_UNSUPPORTED', 'PROFILE_CONFIRMATION_STALE',
      'PROFILE_ONBOARDING_NOT_READY', 'PROFILE_ONBOARDING_DISABLED',
      'PROFILE_PROVISIONING_FAILED', 'PROFILE_LIST_FAILED',
      'PROFILE_ALREADY_ACTIVE', 'PROFILE_UNAVAILABLE', 'PROFILE_SWITCH_NOT_READY',
      'PROFILE_SWITCH_FAILED', 'PROFILE_DELETE_NOT_ALLOWED', 'PROFILE_DELETE_INCOMPLETE',
    ]);
    if (/^ACTIVE_CONTEXT_SWITCH_[A-Z_]{1,64}$/u.test(String(code || ''))) {
      return t('school.error.PROFILE_SWITCH_FAILED');
    }
    return t(`school.error.${known.has(code) ? code : 'generic'}`);
  }
  function clearExpiry() {
    confirmationRevision += 1;
    if (expiryTimer !== null) clearTimeoutFn(expiryTimer);
    expiryTimer = null;
  }
  function clearConfirmation() {
    clearExpiry();
    confirmation = null;
    elements.customGatewayConfirmation.hidden = true;
    elements.customGatewaySummary.textContent = '';
    if (trustFingerprint) trustFingerprint.textContent = '';
    if (trustDetails) trustDetails.hidden = true;
  }
  function setBusy(value, status = '') {
    if (disposed) return;
    busy = value === true;
    if (leafInput) leafInput.disabled = busy;
    for (const element of [
      elements.schoolProfileSelect, elements.switchSchoolProfile,
      elements.deleteSchoolProfile,
      elements.customSchoolName, elements.customGatewayOrigin,
      elements.probeCustomGateway, elements.cancelCustomGateway,
      elements.confirmCustomGateway, elements.backCustomGateway,
    ]) element.disabled = busy;
    elements.schoolProfileStatus.textContent = status;
    if (!busy) updateSelection();
    else updateCredentialGate();
  }
  function applyActiveProfile(raw) {
    if (disposed) return false;
    const view = profileView({ ...raw, active: true });
    if (!view) return false;
    active = view;
    renderActiveProfile({ document, elements, view, translate: t });
    return true;
  }
  function option(value, label) {
    const item = document.createElement('option');
    item.value = value;
    item.textContent = label;
    return item;
  }
  function renderProfiles(preferred = null) {
    if (disposed) return;
    const items = profiles.map((profile) => option(
      profile.profileId,
      `${profile.schoolName}${profile.active ? ` · ${t('school.current')}` : ''}` +
        `${profile.unverified ? ` · ${t('school.unverified')}` : ''}`,
    ));
    if (customGatewayEnabled) items.push(option(OTHER_PROFILE, t('school.other')));
    elements.schoolProfileSelect.replaceChildren(...items);
    elements.schoolPicker.hidden = profiles.length === 1 && !customGatewayEnabled;
    const available = (customGatewayEnabled && preferred === OTHER_PROFILE) ||
      profiles.some((profile) => profile.profileId === preferred);
    elements.schoolProfileSelect.value = available
      ? preferred
      : profiles.find((profile) => profile.active)?.profileId ||
        (customGatewayEnabled ? OTHER_PROFILE : '');
    updateSelection();
  }
  function credentialProfileId() {
    if (disposed || busy || confirmation) return null;
    const selected = profiles.find((candidate) => (
      candidate.profileId === elements.schoolProfileSelect.value
    ));
    return selected?.active ? selected.profileId : null;
  }
  function updateCredentialGate() {
    const enabled = credentialProfileId() !== null;
    elements.lgUser.disabled = !enabled;
    elements.lgPass.disabled = !enabled;
    elements.lgBtn.disabled = !enabled;
  }
  function updateSelection() {
    if (disposed) return;
    const selected = elements.schoolProfileSelect.value;
    const other = customGatewayEnabled && selected === OTHER_PROFILE;
    const profile = profiles.find((candidate) => candidate.profileId === selected) || null;
    elements.customSchoolPanel.hidden = !other || confirmation !== null;
    elements.switchSchoolProfile.hidden = other || profile?.active === true;
    elements.switchSchoolProfile.disabled = busy || !profile || profile.active;
    elements.switchSchoolProfile.textContent = t('school.switch');
    const deletable = profile?.unverified === true && profile.active !== true;
    elements.deleteSchoolProfile.hidden = !deletable;
    elements.deleteSchoolProfile.disabled = busy || !deletable;
    elements.deleteSchoolProfile.textContent = deleteArmedProfileId === profile?.profileId
      ? t('school.confirmDelete') : t('school.delete');
    if (profile?.active) applyActiveProfile(profile);
    updateCredentialGate();
  }
  function preserveActiveContext(list) {
    if (!activeContext || list.find((profile) => profile.active)?.profileId === activeContext.profileId) return list;
    // A pending inventory can predate the first accepted Main state. Its active
    // flag cannot replace that context or reopen credentials for the old school.
    return [activeContext, ...list.filter((profile) => profile.profileId !== activeContext.profileId)
      .map((profile) => Object.freeze({ ...profile, active: false }))].slice(0, 64);
  }
  async function refresh(preferred = null, { preserveInteraction = false } = {}) {
    if (disposed) return false;
    const revision = ++listRevision;
    let result;
    try { result = await api.listSchoolProfiles(); }
    catch { result = { ok: false, code: 'PROFILE_LIST_FAILED' }; }
    if (disposed || revision !== listRevision) return false;
    if (!result?.ok || !Array.isArray(result.profiles)) {
      profiles = [];
      customGatewayEnabled = false;
      setError(codeMessage(result?.code || 'PROFILE_LIST_FAILED'));
      renderProfiles(OTHER_PROFILE);
      return false;
    }
    customGatewayEnabled = result.customGatewayEnabled === true;
    profiles = result.profiles.map(profileView).filter(Boolean);
    if (profiles.length !== result.profiles.length || profiles.length > 64) {
      profiles = [];
      setError(codeMessage('PROFILE_LIST_FAILED'));
      renderProfiles(OTHER_PROFILE);
      return false;
    }
    profiles = preserveActiveContext(profiles);
    const current = profiles.find((profile) => profile.active);
    if (current) applyActiveProfile(current);
    if (!preserveInteraction) {
      elements.schoolProfileStatus.textContent = '';
      setError();
    }
    renderProfiles(preserveInteraction ? elements.schoolProfileSelect.value : preferred);
    return true;
  }
  async function cancel({ closePanel = true } = {}) {
    if (disposed) return;
    const revision = ++operationRevision;
    probePending = false;
    clearConfirmation();
    try { await api.cancelCustomGateway(); } catch {}
    if (!currentOperation(revision)) return;
    if (closePanel) {
      elements.schoolProfileSelect.value = profiles.find((profile) => profile.active)?.profileId ||
        (customGatewayEnabled ? OTHER_PROFILE : '');
      updateSelection();
    } else if (customGatewayEnabled) {
      elements.customSchoolPanel.hidden = false;
    }
    setBusy(false);
  }
  async function probe() {
    if (disposed || busy || !customGatewayEnabled) return;
    const origin = elements.customGatewayOrigin.value.trim();
    if (!origin) { setError(t('school.error.gatewayRequired')); return; }
    const leafSha256 = (leafInput?.value || '').replace(/[:\s]/gu, '').toLowerCase();
    if (leafSha256 && !/^[a-f0-9]{64}$/u.test(leafSha256)) {
      setError(t('school.error.fingerprintInvalid')); return;
    }
    clearConfirmation();
    setError();
    setBusy(true, t('school.checking'));
    const revision = ++operationRevision;
    probePending = true;
    let result;
    try {
      result = await api.probeCustomGateway({
        origin,
        schoolLabel: elements.customSchoolName.value.trim(),
        ...(leafSha256 ? { leafSha256 } : {}),
      });
    } catch { result = { ok: false, code: 'generic' }; }
    if (!currentOperation(revision)) return;
    probePending = false;
    if (!result?.ok) {
      setBusy(false);
      setError(codeMessage(result?.code));
      return;
    }
    confirmation = confirmationView(result.confirmation);
    if (!confirmation) {
      setBusy(false);
      setError(codeMessage('generic'));
      return;
    }
    elements.customSchoolPanel.hidden = true;
    elements.customGatewayConfirmation.hidden = false;
    renderConfirmation();
    const remaining = Math.min(MAX_CONFIRMATION_DELAY_MS,
      Math.max(0, confirmation.expiresAt - now()));
    const expiryRevision = confirmationRevision;
    expiryTimer = setTimeoutFn(() => {
      if (!currentOperation(revision) || expiryRevision !== confirmationRevision) return;
      operationRevision += 1;
      clearConfirmation();
      cancelProbe();
      elements.customSchoolPanel.hidden = false;
      setBusy(false);
      setError(codeMessage('PROFILE_CONFIRMATION_STALE'));
    }, remaining);
    expiryTimer?.unref?.();
    setBusy(false);
  }
  async function confirm() {
    if (disposed || busy || !confirmation) return;
    const revision = ++operationRevision;
    clearExpiry();
    const handle = confirmation.confirmationHandle;
    setError();
    setBusy(true, t('school.creating'));
    let created;
    try { created = await api.confirmCustomGateway({ confirmationHandle: handle,
      ...(confirmation.requiresTrust ? { trustCertificate: true } : {}),
    }); }
    catch { created = { ok: false, code: 'generic' }; }
    if (!currentOperation(revision)) return;
    clearConfirmation();
    if (!created?.ok || !text(created.profileId, 80)) {
      elements.customSchoolPanel.hidden = false;
      setBusy(false);
      setError(codeMessage(created?.code));
      return;
    }
    elements.schoolProfileStatus.textContent = t('school.switching');
    let switched;
    try { switched = await api.switchSchoolProfile({ profileId: created.profileId }); }
    catch { switched = { ok: false, code: 'generic' }; }
    if (!currentOperation(revision)) return;
    if (!switched?.ok) {
      await refresh(created.profileId);
      if (!currentOperation(revision)) return;
      setBusy(false);
      setError(codeMessage(switched?.code));
    }
  }
  async function switchExisting() {
    if (disposed || busy) return;
    const profile = profiles.find((candidate) => (
      candidate.profileId === elements.schoolProfileSelect.value
    ));
    if (!profile || profile.active) return;
    const revision = ++operationRevision;
    setError();
    setBusy(true, t('school.switching'));
    let result;
    try { result = await api.switchSchoolProfile({ profileId: profile.profileId }); }
    catch { result = { ok: false, code: 'generic' }; }
    if (!currentOperation(revision)) return;
    if (!result?.ok) {
      setBusy(false);
      setError(codeMessage(result?.code));
    }
  }
  async function deleteExisting() {
    if (disposed || busy) return;
    const profile = profiles.find((candidate) => (
      candidate.profileId === elements.schoolProfileSelect.value
    ));
    if (!profile?.unverified || profile.active) return;
    if (deleteArmedProfileId !== profile.profileId) {
      deleteArmedProfileId = profile.profileId;
      updateSelection();
      return;
    }
    deleteArmedProfileId = null;
    const revision = ++operationRevision;
    setBusy(true, t('school.deleting'));
    let result;
    try { result = await api.deleteSchoolProfile({ profileId: profile.profileId }); }
    catch { result = { ok: false, code: 'PROFILE_DELETE_INCOMPLETE' }; }
    if (!currentOperation(revision)) return;
    if (!result?.ok) {
      setBusy(false);
      setError(codeMessage(result?.code));
      return;
    }
    await refresh(active?.profileId || null);
    if (currentOperation(revision)) setBusy(false);
  }
  function bind() {
    if (bound) return;
    bound = true;
    listen(elements.schoolProfileSelect, 'change', () => {
      if (disposed) return;
      operationRevision += 1;
      probePending = false;
      deleteArmedProfileId = null;
      clearConfirmation();
      cancelProbe();
      setError();
      setBusy(false);
    });
    listen(elements.switchSchoolProfile, 'click', switchExisting);
    listen(elements.deleteSchoolProfile, 'click', deleteExisting);
    listen(elements.probeCustomGateway, 'click', probe);
    listen(elements.confirmCustomGateway, 'click', confirm);
    listen(elements.cancelCustomGateway, 'click', () => cancel());
    listen(elements.backCustomGateway, 'click', () => cancel({ closePanel: false }));
    listen(elements.customGatewayOrigin, 'keydown', (event) => {
      if (!disposed && event.key === 'Enter') { event.preventDefault(); void probe(); }
    });
    listen(document, 'app-locale-changed', () => {
      if (!disposed) void setTranslator(translate, getLocale());
    });
    listen(document, 'app-state-refreshed', (event) => {
      if (!disposed) setActiveProfile(event.detail?.schoolProfile);
    });
  }
  function setTranslator(next, nextLocale = currentLocale) {
    if (disposed || typeof next !== 'function') return;
    t = next;
    renderConfirmation();
    renderProfiles(elements.schoolProfileSelect.value);
    if (active) applyActiveProfile(active);
    if (nextLocale === currentLocale) return;
    currentLocale = nextLocale;
    return refresh(null, { preserveInteraction: true });
  }
  function setActiveProfile(value) {
    if (disposed) return false;
    const previousId = active?.profileId;
    const selected = elements.schoolProfileSelect.value;
    if (!applyActiveProfile(value)) return false;
    activeContext = active;
    const activeChanged = previousId && previousId !== active.profileId;
    if (activeChanged) {
      listRevision += 1;
      operationRevision += 1;
      if (probePending || confirmation) cancelProbe();
      probePending = false;
      clearConfirmation();
    }
    profiles = profiles.map((profile) => profile.profileId === active.profileId
      ? active : Object.freeze({ ...profile, active: false }));
    renderProfiles(previousId === active.profileId ? selected : active.profileId);
    if (activeChanged) setBusy(false);
    return true;
  }
  function start() {
    if (bound || disposed) return false;
    bind();
    setBusy(false);
    elements.schoolProfileStatus.textContent = t('school.loading');
    refresh().catch(() => {
      if (disposed) return;
      setError(codeMessage('PROFILE_LIST_FAILED'));
      setBusy(false);
    });
    return true;
  }
  function dispose() {
    if (disposed) return false;
    disposed = true;
    listRevision += 1; operationRevision += 1;
    const errors = [], clean = (callback) => { try { callback(); } catch (error) { errors.push(error); } };
    for (const cleanup of cleanups.splice(0).reverse()) clean(cleanup);
    if (probePending || confirmation) cancelProbe();
    probePending = false;
    clean(clearConfirmation);
    for (const element of [elements.customSchoolName, elements.customGatewayOrigin, leafInput]) {
      if (element) clean(() => { element.value = ''; });
    }
    clean(() => { elements.schoolProfileSelect.replaceChildren(); elements.schoolProfileSelect.value = ''; });
    clean(() => { elements.customSchoolPanel.hidden = true; elements.schoolProfileError.textContent = ''; elements.schoolProfileStatus.textContent = ''; });
    for (const id of ['lgUser', 'lgPass', 'lgBtn']) clean(() => { elements[id].disabled = true; });
    profiles = []; active = null; activeContext = null; confirmation = null; deleteArmedProfileId = null; busy = false;
    if (errors.length) throw new AggregateError(errors, 'school selector cleanup failed');
    return true;
  }
  return Object.freeze({
    cancel,
    confirm,
    credentialProfileId,
    deleteExisting,
    dispose,
    probe,
    refresh,
    setActiveProfile,
    setTranslator,
    start,
    switchExisting,
  });
}
