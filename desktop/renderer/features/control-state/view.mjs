import { createT, resolveLocale, applyStatic } from '../localization/index.mjs';

export function createView({ document, platform, active, dispatchLocale, dispatchState,
  statusConsumers, telemetryConsumers, settingsConsumers, onUpdate }) {
  const $ = id => document.getElementById(id);
  let translator = createT('zh', platform), appliedLocale = null;
  const translate = (key, vars) => translator(key, vars);

  function applyLocale(rawLocale) {
    if (!active()) return;
    const locale = resolveLocale(rawLocale);
    if (locale === appliedLocale) return;
    translator = createT(locale, platform);
    document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
    applyStatic(translator, document);
    appliedLocale = locale;
    dispatchLocale();
  }

  function renderStatus(snapshot) {
    if (!active()) return;
    if (typeof snapshot.locale === 'string') applyLocale(snapshot.locale);
    for (const consume of statusConsumers) {
      if (!active()) return;
      consume(snapshot, translate);
    }
    if (!active()) return;
    $('settingsNotice').hidden = !snapshot.notice;
    $('settingsNotice').textContent = snapshot.notice || '';
    if (snapshot.update) onUpdate(snapshot.update);
  }

  function renderPreference(field, settings) {
    if (!active()) return;
    if (field === 'closeAction') $('closeAction').value = ['ask', 'minimize', 'quit'].includes(settings.closeAction) ? settings.closeAction : 'ask';
    if (field === 'language') $('language').value = ['auto', 'zh', 'en'].includes(settings.language) ? settings.language : 'auto';
  }
  function renderPreferences(settings, pending = []) {
    for (const field of ['closeAction','language']) if (!pending.includes(field)) renderPreference(field, settings);
  }

  function renderSnapshot(snapshot, { preserveTower = false, pendingPreferences = [] } = {}) {
    if (!active()) return;
    applyLocale(snapshot.locale);
    dispatchState({ schoolProfile:snapshot.schoolProfile, loggedIn:snapshot.loggedIn });
    if (!active()) return;
    renderStatus(snapshot);
    if (!active()) return;
    $('acct').textContent = snapshot.settings.username || '—';
    $('ver').textContent = snapshot.version ? `v${snapshot.version}` : '—';
    renderPreferences(snapshot.settings, pendingPreferences);
    for (const consume of settingsConsumers) {
      if (!active()) return;
      consume(snapshot.settings, { preserve:preserveTower });
    }
  }

  function renderTelemetry(telemetry) {
    if (!active()) return;
    for (const consume of telemetryConsumers) {
      if (!active()) return;
      consume(telemetry, translate);
    }
  }

  function showView(name) {
    if (!active()) return;
    $('login').hidden = name !== 'login'; $('dash').hidden = name !== 'dash';
  }
  return Object.freeze({ translate, applyLocale, renderStatus, renderSnapshot, renderTelemetry, renderPreferences, renderPreference, showView });
}
