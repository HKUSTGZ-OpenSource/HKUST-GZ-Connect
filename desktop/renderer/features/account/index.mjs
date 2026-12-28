import { evaluateLoginProgress } from './model.mjs';
export { evaluateLoginProgress } from './model.mjs';

export function create({
  document, api, translate: t, getCredentialProfileId: activeLoginProfileId,
  getConnectionState, refreshState, showView: show, openPage: setPage, toast, flash,
} = {}) {
  if (!document || [t, activeLoginProfileId, getConnectionState, refreshState, show, setPage, toast, flash]
    .some((dependency) => typeof dependency !== 'function') ||
    ['save', 'connect', 'disconnect', 'logout', 'getLoginAccount'].some((method) => typeof api?.[method] !== 'function')) {
    throw new TypeError('account feature dependencies are required');
  }
  const $ = (id) => document.getElementById(id);
  const cleanups = [];
  let started = false, disposed = false, activeLoginRequest = null, loginPending = false;
  let loginProfileId = null;
  let initialRequest = null, logoutRequest = null, powerRequest = null;
  const profileId = () => getConnectionState().schoolProfile?.profileId || null;
  const currentLogin = (request) => !disposed && activeLoginRequest === request;
  function listen(target, type, callback) {
    target.addEventListener(type, callback);
    cleanups.push(() => target.removeEventListener(type, callback));
  }
  function retireLoginRequest() { activeLoginRequest = null; loginPending = false; loginProfileId = null; }
  function renderStatus(s) {
    if (disposed || !loginPending) return;
    if (activeLoginProfileId() !== loginProfileId ||
        (profileId() !== null && profileId() !== loginProfileId) ||
        (s.schoolProfile?.profileId && s.schoolProfile.profileId !== loginProfileId)) {
      retireLoginRequest();
      return;
    }
    const next = evaluateLoginProgress(loginPending, s, t);
    $('lgBtn').disabled = next.pending || activeLoginProfileId() === null;
    $('lgBtn').textContent = next.pending ? t('connect.connecting') : t('login.submit');
    $('lgErr').textContent = next.error;
    if (next.pending) return;
    loginPending = false;
    loginProfileId = null;
    if (next.clearPassword) $('lgPass').value = '';
    show(next.view);
    if (next.view === 'dash') setPage('connect');
  }
  async function initialize() {
    const request = {}, initialProfileId = profileId();
    initialRequest = request;
    // The first state may establish an unknown context. Once Main has supplied
    // one, an earlier response cannot publish a different school's state.
    const isCurrent = (snapshot) => !disposed && initialRequest === request &&
      (initialProfileId === null || profileId() === initialProfileId) &&
      (!snapshot || profileId() === null || (snapshot.schoolProfile?.profileId || null) === profileId());
    try {
      const state = await refreshState({ isCurrent });
      if (!isCurrent() || !state) return;
      const expectedProfileId = state.schoolProfile?.profileId || null;
      const sameContext = () => isCurrent() && profileId() === expectedProfileId &&
        (typeof getConnectionState().loggedIn !== 'boolean' || getConnectionState().loggedIn === state.loggedIn);
      if (!state.loggedIn) {
        const account = await api.getLoginAccount().catch(() => null);
        if (!sameContext()) return;
        $('lgUser').value = account?.ok ? account.username : '';
      }
      if (sameContext()) show(state.loggedIn ? 'dash' : 'login');
    } catch (error) {
      if (!isCurrent()) return;
      $('lgErr').textContent = error?.message || t('login.connectFailed');
      show('login');
    } finally { if (initialRequest === request) initialRequest = null; }
  }
  async function login() {
    if (disposed || activeLoginRequest || loginPending || logoutRequest) return;
    const expectedProfileId = activeLoginProfileId();
    if (!expectedProfileId) {
      $('lgErr').textContent = t('school.activateBeforeLogin');
      return;
    }
    const u = $('lgUser').value.trim(), p = $('lgPass').value;
    if (!u) { $('lgErr').textContent = t('login.needAccount'); $('lgUser').focus(); return; }
    if (!p) { $('lgErr').textContent = t('login.needPassword'); $('lgPass').focus(); return; }
    // A status push can precede the save reply; only this request may continue it.
    const request = {};
    activeLoginRequest = request;
    const isCurrent = (snapshot) => currentLogin(request) && activeLoginProfileId() === expectedProfileId &&
      (profileId() === null || profileId() === expectedProfileId) &&
      (!snapshot || (snapshot.schoolProfile?.profileId || null) === expectedProfileId);
    initialRequest = null;
    $('lgBtn').disabled = true;
    let saved;
    try {
      saved = await api.save({ username: u, password: p, expectedProfileId });
      if (!isCurrent()) return;
      if (!saved?.ok) { $('lgErr').textContent = saved?.error || t('login.passwordSaveFailed'); return; }
      if (saved.outcome === 'saved_memory_only' && saved.warning) toast(saved.warning, 'info');
      if (!isCurrent()) return;
      loginPending = true;
      loginProfileId = expectedProfileId;
      $('lgBtn').textContent = t('connect.connecting');
      $('lgErr').textContent = t('login.connecting');
      await api.connect();
      if (isCurrent()) await refreshState({ isCurrent });
    } catch (error) {
      if (!currentLogin(request)) return;
      loginPending = false;
      loginProfileId = null;
      if (!isCurrent()) return;
      $('lgErr').textContent = error?.message || t(saved?.ok ? 'login.connectFailed' : 'login.passwordSaveFailed');
    } finally {
      if (currentLogin(request)) {
        const sameContext = isCurrent();
        activeLoginRequest = null;
        if (!sameContext) {
          loginPending = false;
          loginProfileId = null;
        } else {
          $('lgBtn').disabled = loginPending || activeLoginProfileId() === null;
          if (!loginPending) $('lgBtn').textContent = t('login.submit');
        }
      }
    }
  }
  function resetLoginForm(message = '', clearAccount = false) {
    if (clearAccount) $('lgUser').value = '';
    $('lgPass').value = '';
    $('lgErr').textContent = message;
    $('lgBtn').disabled = activeLoginProfileId() === null;
    $('lgBtn').textContent = t('login.submit');
    show('login');
  }
  async function logout() {
    if (disposed || logoutRequest) return;
    retireLoginRequest();
    initialRequest = null;
    const request = {}, expectedProfileId = profileId();
    logoutRequest = request;
    const isCurrent = (snapshot) => !disposed && logoutRequest === request && profileId() === expectedProfileId &&
      (!snapshot || (snapshot.schoolProfile?.profileId || null) === expectedProfileId);
    try {
      const result = await api.logout();
      if (!isCurrent()) return;
      if (!result?.ok) {
        const message = result?.error || t('settings.logoutFailed');
        const refreshed = await refreshState({ preserveTower: true, isCurrent });
        if (!isCurrent() || !refreshed) return;
        if (refreshed.loggedIn === false) resetLoginForm(message, true);
        else flash(message, true);
        return;
      }
      const refreshed = await refreshState({ isCurrent });
      if (isCurrent() && refreshed) resetLoginForm();
    } catch (error) {
      if (isCurrent()) flash(error?.message || t('settings.logoutFailed'), true);
    } finally { if (logoutRequest === request) logoutRequest = null; }
  }
  async function toggleConnection() {
    if (disposed || logoutRequest || powerRequest || getConnectionState().connecting) return;
    const request = {};
    powerRequest = request;
    try {
      if (getConnectionState().connected) await api.disconnect(); else await api.connect();
    } catch (error) {
      if (!disposed && powerRequest === request) toast(error?.message || t('login.connectFailed'), 'error');
    } finally { if (powerRequest === request) powerRequest = null; }
  }
  function reconnect() {
    if (!started || disposed || getConnectionState().connected) return;
    return toggleConnection();
  }
  function start() {
    if (started || disposed) return false;
    started = true;
    listen($('lgBtn'), 'click', login);
    listen($('logoutBtn'), 'click', logout);
    listen($('power'), 'click', toggleConnection);
    for (const field of [$('lgUser'), $('lgPass')]) {
      listen(field, 'keydown', (event) => {
        if (disposed || event.key !== 'Enter' || event.isComposing || event.repeat) return;
        event.preventDefault();
        if (field === $('lgUser')) $('lgPass').focus();
        else $('lgBtn').click();
      });
    }
    void initialize();
    return true;
  }
  function dispose() {
    if (disposed) return false;
    disposed = true;
    retireLoginRequest();
    initialRequest = null; logoutRequest = null; powerRequest = null;
    const errors = [], clean = (callback) => { try { callback(); } catch (error) { errors.push(error); } };
    for (const cleanup of cleanups.splice(0).reverse()) clean(cleanup);
    for (const id of ['lgUser', 'lgPass']) clean(() => { $(id).value = ''; });
    clean(() => { $('lgErr').textContent = ''; $('lgBtn').disabled = true; $('lgBtn').textContent = t('login.submit'); });
    if (errors.length) throw new AggregateError(errors, 'account feature cleanup failed');
    return true;
  }
  return Object.freeze({ start, dispose, renderStatus, reconnect });
}
