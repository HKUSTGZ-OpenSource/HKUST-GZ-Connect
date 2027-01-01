'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// The same browser setup can be driven by Electron or a bounded offline layout
// runner. Production bootstrap scripts are removed; the real feature and CSS stay.
async function installFixture({ locale }) {
  const i18n = await import('./features/localization/index.mjs');
  const { create } = await import('./features/update-notices/index.mjs');
  let translate = i18n.createT(locale, navigator.platform);
  const setLocale = value => {
    translate = i18n.createT(value, navigator.platform);
    document.documentElement.lang = value === 'zh' ? 'zh-CN' : 'en';
    i18n.applyStatic(translate, document);
    document.dispatchEvent(new Event('app-locale-changed'));
  };
  setLocale(locale);
  document.getElementById('login').hidden = true;
  document.getElementById('dash').hidden = false;
  document.querySelectorAll('.page').forEach(page => {
    const active = page.dataset.page === 'settings';
    page.hidden = !active;
    page.classList.toggle('active', active);
  });
  document.getElementById('ver').textContent = 'v2.2.0';
  const requests = [], opened = [];
  let settings = { updateReminders: true, skippedUpdateVersion: '' }, settingsTicket = null;
  const dependencies = {
    document, translate: (key, values) => translate(key, values),
    checkUpdate: manual => new Promise((resolve, reject) => requests.push({ manual, resolve, reject, done: false })),
    openExternal: url => opened.push(url),
    preferences: {
      read: () => settings,
      capture: patch => { settingsTicket = { patch }; return settingsTicket; },
      isCurrent: ticket => ticket === settingsTicket,
      save: async patch => ({ ok: true, settings: { ...settings, ...patch } }),
      publish: (ticket, result) => {
        if (ticket !== settingsTicket || result?.ok !== true) return false;
        settings = { ...settings, ...ticket.patch }; return true;
      },
    },
    // Allows the regression fixture to run against the pre-fix owner too.
    escapeHtml: value => String(value).replaceAll('<', '&lt;'),
    timers: { setTimeout: (fn, delay) => setTimeout(fn, delay), clearTimeout: id => clearTimeout(id) },
  };
  let feature = create(dependencies);
  feature.start();
  feature.renderSettings(settings);
  const content = document.querySelector('.content');
  const hint = document.getElementById('updateHint');
  const check = document.getElementById('checkUpdateBtn');
  const download = document.getElementById('updateDownload');
  const geometry = element => {
    const rect = element.getBoundingClientRect(), clip = content.getBoundingClientRect();
    return {
      top: rect.top, bottom: rect.bottom, height: rect.height,
      fullyVisible: !element.hidden && rect.height > 0 &&
        rect.top >= clip.top - 1 && rect.bottom <= Math.min(clip.bottom, innerHeight) + 1 &&
        rect.left >= clip.left - 1 && rect.right <= Math.min(clip.right, innerWidth) + 1,
    };
  };
  window.updateFeedbackFixture = {
    setLocale,
    auto: () => { void feature.runCheck(false); },
    dispose: () => feature.dispose(),
    remount() { feature.dispose(); feature = create(dependencies); feature.start(); feature.renderSettings(settings); },
    finish(kind, version = '99.0.0') {
      const request = requests.find(item => !item.done);
      if (!request) throw new Error('No pending fixture update check');
      request.done = true;
      if (kind === 'reject') request.reject(new Error('Synthetic update request failure'));
      else request.resolve(kind === 'null' ? null : {
        updateAvailable: kind === 'available', latestVersion: version,
        url: 'https://github.com/synthetic/project/releases/tag/v' + version,
      });
    },
    snapshot() {
      return {
        width: innerWidth, height: innerHeight, reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
        scrollTop: content.scrollTop, focused: document.activeElement?.id,
        hint: geometry(hint), button: geometry(check), hidden: hint.hidden,
        text: document.getElementById('updateMessage')?.textContent || hint.textContent.trim(),
        busy: check.getAttribute('aria-busy'), ariaDisabled: check.getAttribute('aria-disabled'),
        role: hint.getAttribute('role'), live: hint.getAttribute('aria-live'),
        requestFlags: requests.map(item => item.manual), pending: requests.filter(item => !item.done).length,
        opened: [...opened], sameDownload: document.getElementById('updateDownload') === download,
        preferences: { ...settings }, reminderHidden: document.getElementById('updateReminder').hidden,
        reminderFitsViewport: (() => {
          const rect = document.getElementById('updateReminder').getBoundingClientRect();
          return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight;
        })(),
        overflow: Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth,
          content.scrollWidth - content.clientWidth),
      };
    },
  };
  await Promise.all(document.querySelector('.page.active').getAnimations({ subtree: true })
    .filter(animation => animation.effect?.getTiming().iterations !== Infinity)
    .map(animation => animation.finished.catch(() => {})));
}

async function exercise({ evaluate, press, locale, detailed = false, capture = async () => {} }) {
  const snapshot = () => evaluate(() => window.updateFeedbackFixture.snapshot());
  const settle = () => evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const waitFor = async predicate => {
    for (let attempt = 0; attempt < 100; attempt++) {
      const state = await snapshot();
      if (predicate(state)) return state;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error('Update feedback did not settle: ' + JSON.stringify(await snapshot()));
  };
  const activate = async key => {
    await evaluate(() => {
      const content = document.querySelector('.content');
      content.scrollTop = content.scrollHeight;
      document.getElementById('checkUpdateBtn').focus({ preventScroll: true });
    });
    await press(key);
    await settle();
  };
  const readable = (state, label) => {
    assert.equal(state.hidden, false, label + ': status is shown');
    assert.equal(state.hint.fullyVisible, true, label + ': all feedback is in the scrollport');
    assert.equal(state.button.fullyVisible, true, label + ': initiating button stays visible');
    assert.ok(state.hint.top - state.button.bottom <= 80, label + ': feedback remains near its button');
    assert.ok(state.overflow <= 1, label + ': no horizontal overflow');
  };

  await activate('Enter');
  await press('Enter');
  const loading = await waitFor(state => state.pending === 1);
  readable(loading, 'manual loading');
  assert.match(loading.text, locale === 'zh' ? /正在检查更新/u : /Checking for updates/u);
  assert.deepEqual(loading.requestFlags, [true], 'repeated Enter makes one manual request');
  assert.equal(loading.busy, 'true');
  assert.equal(loading.ariaDisabled, 'true');
  assert.equal(loading.focused, 'checkUpdateBtn');
  assert.equal(loading.role, 'status');
  assert.equal(loading.live, 'polite');

  await evaluate(() => window.updateFeedbackFixture.finish('available'));
  const available = await waitFor(state => state.pending === 0 && state.busy === null);
  readable(available, 'available update');
  assert.match(available.text, /99\.0\.0/u);
  assert.equal(available.focused, 'checkUpdateBtn');
  await press('Tab');
  assert.equal((await snapshot()).focused, 'updateDownload', 'Tab reaches the download action');
  await press('Space');
  assert.deepEqual((await snapshot()).opened, ['https://github.com/synthetic/project/releases/tag/v99.0.0']);

  await evaluate(other => window.updateFeedbackFixture.setLocale(other), locale === 'zh' ? 'en' : 'zh');
  await settle();
  const relocalized = await snapshot();
  assert.equal(relocalized.focused, 'updateDownload');
  assert.equal(relocalized.sameDownload, true, 'locale updates keep the live download control');
  await evaluate(value => window.updateFeedbackFixture.setLocale(value), locale);

  const outcomes = [];
  if (detailed) {
    for (const kind of ['latest', 'null', 'reject']) {
      await activate('Space');
      const started = await waitFor(state => state.pending === 1);
      readable(started, kind + ' loading');
      await evaluate(value => window.updateFeedbackFixture.finish(value), kind);
      const result = await waitFor(state => state.pending === 0 && state.busy === null);
      readable(result, kind + ' result');
      assert.match(result.text, kind === 'latest' ? /已是最新|Up to date/u : /检查失败|Check failed/u);
      outcomes.push(result.text);
    }
    await new Promise(resolve => setTimeout(resolve, 3600));
    const retained = await snapshot();
    readable(retained, 'failure after the former expiry');
    assert.equal(retained.text, outcomes.at(-1));
  }

  await evaluate(() => {
    document.querySelector('.content').scrollTop = 0;
    document.getElementById('language').focus({ preventScroll: true });
  });
  const beforeAuto = await snapshot();
  await evaluate(() => window.updateFeedbackFixture.auto());
  await waitFor(state => state.pending === 1);
  await evaluate(() => window.updateFeedbackFixture.finish('available', '99.1.0'));
  await settle();
  const automatic = await snapshot();
  assert.equal(automatic.scrollTop, beforeAuto.scrollTop, 'automatic results do not scroll');
  assert.equal(automatic.focused, beforeAuto.focused, 'automatic results do not take focus');
  assert.equal(automatic.busy, null);
  assert.equal(automatic.reminderHidden, false, 'background updates are visible outside the Settings scrollport');
  assert.equal(automatic.reminderFitsViewport, true, 'reminder fits the window and zoom');
  assert.deepEqual(automatic.opened, beforeAuto.opened, 'a reminder never opens a download automatically');
  await capture();

  await evaluate(() => document.getElementById('updateReminderSkip').focus());
  await press('Space'); await settle();
  const skipped = await snapshot();
  assert.equal(skipped.reminderHidden, true);
  assert.equal(skipped.preferences.skippedUpdateVersion, '99.1.0');
  await evaluate(() => document.getElementById('updateReminders').focus());
  await press('Space'); await settle();
  assert.equal((await snapshot()).preferences.updateReminders, false);
  await activate('Enter');
  await waitFor(state => state.pending === 1);
  await evaluate(() => window.updateFeedbackFixture.finish('available', '99.1.0'));
  const optedOutManual = await waitFor(state => state.pending === 0 && state.busy === null);
  readable(optedOutManual, 'manual check after opt-out and skip');
  assert.match(optedOutManual.text, /99\.1\.0/u);
  assert.equal(optedOutManual.reminderHidden, true, 'manual result does not force a background reminder');

  if (detailed) {
    await activate('Enter');
    const pending = await waitFor(state => state.pending === 1);
    await evaluate(() => window.updateFeedbackFixture.dispose());
    await settle();
    const retired = await snapshot();
    assert.equal(retired.text, pending.text);
    assert.equal(retired.scrollTop, pending.scrollTop);
    assert.equal(retired.busy, null, 'disposal clears its busy semantics');
    assert.equal(retired.ariaDisabled, null);
    await evaluate(() => window.updateFeedbackFixture.remount());
    const remounted = await snapshot();
    assert.equal(remounted.hidden, true, 'a new owner clears the retired progress');
    assert.equal(remounted.busy, null);
    await activate('Enter');
    const current = await waitFor(state => state.pending === 2);
    await evaluate(() => window.updateFeedbackFixture.finish('available', '99.2.0'));
    await settle();
    assert.equal((await snapshot()).text, current.text, 'the retired reply cannot change the new owner');
    await evaluate(() => window.updateFeedbackFixture.finish('latest'));
    const retried = await waitFor(state => state.pending === 0 && state.busy === null);
    readable(retried, 'remounted check');
    assert.match(retried.text, /已是最新|Up to date/u);
    await evaluate(() => window.updateFeedbackFixture.dispose());
  } else await evaluate(() => window.updateFeedbackFixture.dispose());
  return { locale, loading, available, outcomes, automatic };
}

async function main() {
  const { app, BrowserWindow } = require('electron');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hkustgz-update-feedback-'));
  fs.mkdirSync(path.join(root, 'profile'));
  app.setPath('userData', path.join(root, 'profile'));
  const renderer = path.join(root, 'renderer');
  fs.cpSync(path.join(__dirname, '..', 'renderer'), renderer, { recursive: true });
  const html = path.join(renderer, 'index.html');
  fs.writeFileSync(html, fs.readFileSync(html, 'utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/giu, ''));
  fs.mkdirSync(path.join(root, 'assets'));
  fs.copyFileSync(path.join(__dirname, '..', 'assets', 'logo.svg'), path.join(root, 'assets', 'logo.svg'));
  let window;
  let stage = 'Electron ready';
  const deadline = setTimeout(() => { console.error('Update feedback fixture deadline: ' + stage); app.exit(1); }, 30000);
  try {
    await app.whenReady();
    window = new BrowserWindow({ width: 1024, height: 576, show: true, webPreferences: {
      contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false,
    } });
    let deniedRequests = 0;
    window.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_details, reply) => {
      deniedRequests++; reply({ cancel: true });
    });
    window.webContents.debugger.attach('1.3');
    const evaluate = (fn, value) => window.webContents.executeJavaScript('(' + fn.toString() + ')(' + JSON.stringify(value) + ')');
    const press = async key => {
      const keyCode = key === 'Enter' ? 'Return' : key;
      window.focus(); window.webContents.focus();
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode });
      if (keyCode === 'Return' || keyCode === 'Space') {
        window.webContents.sendInputEvent({ type: 'char', keyCode: keyCode === 'Return' ? '\r' : ' ' });
      }
      window.webContents.sendInputEvent({ type: 'keyUp', keyCode });
      await new Promise(resolve => setTimeout(resolve, 20));
    };
    const results = [];
    for (const spec of [
      { width: 1024, height: 576, zoom: 1, locale: 'zh', reduced: false, detailed: true },
      { width: 440, height: 540, zoom: 1, locale: 'en', reduced: true },
      { width: 1024, height: 768, zoom: 2, locale: 'en', reduced: true },
      { width: 1440, height: 900, zoom: 1, locale: 'zh', reduced: false },
    ]) {
      stage = `${spec.locale}/${spec.width}/${spec.zoom}: load renderer`;
      window.setContentSize(spec.width, spec.height);
      window.webContents.setZoomFactor(spec.zoom);
      // CDP commands can wait for the first navigation; load the inert fixture
      // before configuring media and starting the feature under test.
      await window.loadFile(html);
      stage = `${spec.locale}/${spec.width}/${spec.zoom}: emulated media`;
      await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-motion', value: spec.reduced ? 'reduce' : 'no-preference' }],
      });
      window.show(); window.focus(); window.webContents.focus();
      stage = `${spec.locale}/${spec.width}/${spec.zoom}: install fixture`;
      await evaluate(installFixture, spec);
      stage = `${spec.locale}/${spec.width}/${spec.zoom}: exercise`;
      const result = await exercise({ evaluate, press, ...spec, capture: async () => {
        if (!process.env.HKUSTGZ_UPDATE_SCREENSHOT_DIR) return;
        fs.mkdirSync(process.env.HKUSTGZ_UPDATE_SCREENSHOT_DIR, { recursive: true });
        const name = `update-reminder-${spec.locale}-${spec.width}-zoom-${spec.zoom}.png`;
        fs.writeFileSync(path.join(process.env.HKUSTGZ_UPDATE_SCREENSHOT_DIR, name),
          (await window.webContents.capturePage()).toPNG());
      } });
      assert.ok(Math.abs(result.loading.width - spec.width / spec.zoom) <= 1, 'requested zoom is active');
      assert.equal(result.loading.reducedMotion, spec.reduced);
      results.push({ spec, ...result });
    }
    assert.equal(deniedRequests, 0, 'fixture makes no HTTP requests');
    console.log(JSON.stringify({ platform: process.platform, electron: process.versions.electron, results }));
  } finally {
    clearTimeout(deadline);
    window?.destroy();
    app.quit();
  }
}

module.exports = { installFixture, exercise };
// Electron's main-process loader does not always populate require.main. Keep
// ordinary Node imports side-effect free for the offline browser runner.
const isElectronEntry = process.type === 'browser' && Boolean(process.versions.electron) &&
  path.resolve(process.argv[1] || '') === __filename;
if (require.main === module || isElectronEntry) {
  main().catch(error => { console.error(error); require('electron').app.exit(1); });
}
