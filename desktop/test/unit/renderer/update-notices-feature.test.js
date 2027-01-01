'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { create } = require('../../../renderer/features/update-notices/index.mjs');

class Element {
  constructor(id) {
    this.id = id;
    this.hidden = false;
    this.innerHTML = '';
    this.textContent = '';
    this.disabled = false;
    this.rendered = true;
    this.listeners = new Map();
    this.attributes = new Map();
    this.scrolls = [];
  }
  addEventListener(type, callback) {
    this.listeners.set(type, [...(this.listeners.get(type) || []), callback]);
  }
  removeEventListener(type, callback) {
    this.listeners.set(type, (this.listeners.get(type) || []).filter(value => value !== callback));
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  removeAttribute(name) { this.attributes.delete(name); }
  closest(selector) {
    if (selector === '.content') return this.scrollport || null;
    return selector === '#' + this.id ? this : null;
  }
  getClientRects() { return this.rendered && !this.hidden ? [{}] : []; }
  scrollIntoView(options) {
    this.scrolls.push(options);
    if (this.scrollport) this.scrollport.scrollTop += 8;
  }
  dispatch(type, event = {}) {
    const payload = { target: this, ...event };
    const results = (this.listeners.get(type) || []).map(callback => callback(payload));
    if (type === 'click' && this.parentElement) results.push(...this.parentElement.dispatch(type, payload));
    return results;
  }
}

function fixture(overrides = {}) {
  const elements = Object.fromEntries(['updateHint', 'updateMessage', 'updateDownload', 'checkUpdateBtn',
    'updateReminders', 'updatePreferenceStatus', 'updateReminder', 'updateReminderTitle', 'updateReminderError',
    'updateReminderDownload', 'updateReminderLater', 'updateReminderSkip']
    .map(id => [id, new Element(id)]));
  const document = new Element('document');
  document.getElementById = id => elements[id] || null;
  document.activeElement = elements.checkUpdateBtn;
  const scrollport = { scrollTop: 100 };
  elements.updateHint.hidden = true;
  elements.updateHint.scrollport = scrollport;
  elements.updateDownload.parentElement = elements.updateHint;
  const checkCalls = [], opened = [], timers = new Map(), saved = [];
  let settings = { updateReminders: true, skippedUpdateVersion: '' };
  let currentTicket = null;
  const dependencies = {
    document,
    translate: (key, values = {}) => key + ':' + Object.values(values).join('|'),
    escapeHtml: value => String(value).replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
    checkUpdate: async manual => { checkCalls.push(manual); return null; },
    openExternal: url => opened.push(url),
    preferences: {
      read: () => settings,
      save: async patch => { saved.push(patch); return { ok: true, settings: { ...settings, ...patch } }; },
      capture: patch => { currentTicket = { patch }; return currentTicket; },
      isCurrent: ticket => ticket === currentTicket,
      publish: (ticket, result) => {
        if (ticket !== currentTicket || result?.ok !== true) return false;
        settings = { ...settings, ...ticket.patch }; return true;
      },
    },
    // Retain this observation port to catch the original 3.5-second expiry.
    timers: { setTimeout(callback, delay) { timers.set(callback, delay); return callback; },
      clearTimeout: id => timers.delete(id) },
    ...overrides,
  };
  const feature = create(dependencies);
  return { ...elements, document, scrollport, checkCalls, opened, timers, saved, dependencies, feature,
    settings: () => settings, setSettings: patch => { settings = { ...settings, ...patch }; },
    retireSettings: () => { currentTicket = null; },
    feedback: () => elements.updateMessage.textContent || elements.updateHint.innerHTML };
}

const available = (version = '99.0.0') => ({
  updateAvailable: true, latestVersion: version,
  url: 'https://github.com/synthetic/project/releases/tag/v' + version,
});

test('a background update is visible outside Settings without opening a page or taking focus', () => {
  const f = fixture();
  f.feature.start();
  f.feature.renderSettings(f.settings());
  const focused = f.document.activeElement;
  f.feature.renderResult(available());
  assert.equal(f.updateReminder.hidden, false);
  assert.match(f.updateReminderTitle.textContent, /99\.0\.0/u);
  assert.deepEqual(f.opened, []);
  assert.equal(f.document.activeElement, focused);
  assert.equal(f.updateHint.scrolls.length, 0);
  f.updateReminderLater.dispatch('click');
  f.feature.renderResult(available());
  assert.equal(f.updateReminder.hidden, true, 'status refresh does not reopen a dismissed reminder');
  f.feature.renderResult(available('99.1.0'));
  assert.equal(f.updateReminder.hidden, false, 'a later version can be presented');
  f.updateReminderDownload.dispatch('click');
  assert.deepEqual(f.opened, [available('99.1.0').url]);
  f.feature.dispose();
});

test('skip and opt-out persist only after a successful save and leave manual discovery available', async () => {
  const f = fixture({ checkUpdate: async () => available() });
  f.feature.start(); f.feature.renderSettings(f.settings());
  f.feature.renderResult(available());
  await Promise.all(f.updateReminderSkip.dispatch('click'));
  assert.deepEqual(f.saved, [{ skippedUpdateVersion: '99.0.0' }]);
  assert.equal(f.updateReminder.hidden, true);
  await f.feature.runCheck(true);
  assert.equal(f.updateDownload.hidden, false, 'a skipped version still appears in a manual check');
  f.updateReminders.checked = false;
  await Promise.all(f.updateReminders.dispatch('change'));
  assert.equal(f.settings().updateReminders, false);
  f.feature.renderResult(available('99.1.0'));
  assert.equal(f.updateReminder.hidden, true);
  await f.feature.runCheck(true);
  assert.equal(f.updateDownload.hidden, false);
  f.feature.dispose();
});

test('failed or retired preference writes cannot claim suppression succeeded', async () => {
  const f = fixture();
  f.dependencies.preferences.save = async () => ({ ok: false });
  f.feature.start(); f.feature.renderSettings(f.settings()); f.feature.renderResult(available());
  await Promise.all(f.updateReminderSkip.dispatch('click'));
  assert.equal(f.settings().skippedUpdateVersion, '');
  assert.equal(f.updateReminder.hidden, false);
  assert.match(f.updatePreferenceStatus.textContent, /saveFailed/u);
  let finish;
  f.dependencies.preferences.save = () => new Promise(resolve => { finish = resolve; });
  const pending = f.updateReminderSkip.dispatch('click');
  f.retireSettings();
  finish({ ok: true });
  await Promise.all(pending);
  assert.equal(f.settings().skippedUpdateVersion, '');
  assert.equal(f.updateReminder.hidden, false);
  f.feature.dispose();
});

test('update feedback requires explicit translation and its status controls', () => {
  const f = fixture();
  f.feature.dispose();
  assert.throws(() => create({ ...f.dependencies, translate: undefined }), /dependencies are incomplete/u);
  const getElementById = f.document.getElementById;
  f.document.getElementById = id => id === 'updateMessage' ? null : getElementById(id);
  assert.throws(() => create(f.dependencies), /elements are unavailable/u);
});

test('available feedback keeps one stable download control and uses only the current Main URL', () => {
  const f = fixture();
  assert.equal(f.feature.start(), true);
  assert.equal(f.feature.start(), false);
  const result = available('99.0.0<untrusted>');
  f.feature.renderResult(result);
  assert.equal(f.updateHint.hidden, false);
  assert.equal(f.updateDownload.hidden, false);
  assert.equal(f.updateMessage.textContent, 'settings.updateAvailable:99.0.0<untrusted>');
  assert.equal(f.updateMessage.innerHTML, '', 'version data is written as text');
  f.updateDownload.dispatch('click');
  assert.deepEqual(f.opened, [result.url]);
  assert.equal(f.timers.size, 0);
  assert.equal(f.feature.dispose(), true);
  assert.equal(f.feature.dispose(), false);
  f.updateDownload.dispatch('click');
  assert.deepEqual(f.opened, [result.url]);
});

test('manual checking is visible immediately, keeps focus, and coalesces repeated input', async () => {
  let finish;
  const f = fixture({ checkUpdate: manual => {
    f.checkCalls.push(manual);
    return new Promise(resolve => { finish = resolve; });
  } });
  f.feature.start();
  const [first] = f.checkUpdateBtn.dispatch('click');
  assert.equal(f.updateHint.hidden, false);
  assert.equal(f.feedback(), 'settings.updateChecking:');
  assert.equal(f.checkUpdateBtn.getAttribute('aria-busy'), 'true');
  assert.equal(f.checkUpdateBtn.getAttribute('aria-disabled'), 'true');
  assert.equal(f.checkUpdateBtn.disabled, false, 'native disabling would discard keyboard focus');
  assert.equal(f.document.activeElement, f.checkUpdateBtn);
  assert.equal(f.updateHint.scrolls.length, 1);
  const [second] = f.checkUpdateBtn.dispatch('click');
  f.feature.runCheck(false);
  assert.deepEqual(f.checkCalls, [true]);
  finish(available());
  await Promise.all([first, second]);
  assert.match(f.feedback(), /settings\.updateAvailable/u);
  assert.equal(f.checkUpdateBtn.getAttribute('aria-busy'), null);
  assert.equal(f.checkUpdateBtn.getAttribute('aria-disabled'), null);
  assert.equal(f.updateHint.scrolls.length, 2);
  assert.equal(f.document.activeElement, f.checkUpdateBtn);
  assert.equal(f.timers.size, 0);
  f.feature.dispose();
});

test('manual latest, null and rejected checks remain readable and clear the download action', async () => {
  for (const outcome of ['latest', 'null', 'reject']) {
    const f = fixture({ checkUpdate: async () => {
      if (outcome === 'reject') throw new Error('synthetic request failure');
      return outcome === 'latest' ? { updateAvailable: false } : null;
    } });
    f.feature.start();
    f.feature.renderResult(available());
    await f.feature.runCheck(true);
    const expected = outcome === 'latest' ? 'settings.updateLatest:' : 'settings.updateFailed:';
    assert.equal(f.feedback(), expected, outcome);
    assert.equal(f.updateHint.hidden, false, outcome);
    assert.equal(f.updateDownload.hidden, true, outcome);
    assert.equal(f.timers.size, 0, 'manual results do not expire after 3.5 seconds');
    f.updateDownload.dispatch('click');
    assert.deepEqual(f.opened, []);
    f.feature.renderResult(available());
    assert.equal(f.feedback(), expected, 'an unchanged cached snapshot cannot replace the manual answer');
    f.feature.dispose();
  }
});

test('a late background request and cached snapshots cannot replace a pending or newer manual answer', async () => {
  const pending = [];
  const f = fixture({ checkUpdate: manual => new Promise(resolve => pending.push({ manual, resolve })) });
  f.feature.start();
  const automatic = f.feature.runCheck(false);
  const manual = f.feature.runCheck(true);
  f.feature.renderResult(available('98.0.0'));
  assert.equal(f.feedback(), 'settings.updateChecking:');
  pending[1].resolve(available('99.0.0'));
  await manual;
  pending[0].resolve(available('98.0.0'));
  await automatic;
  assert.deepEqual(pending.map(request => request.manual), [false, true]);
  assert.equal(f.updateMessage.textContent, 'settings.updateAvailable:99.0.0');
  f.updateDownload.dispatch('click');
  assert.deepEqual(f.opened, [available('99.0.0').url]);
  f.feature.dispose();
});

test('automatic results never scroll or move focus and no-result preserves visible feedback', async () => {
  const f = fixture({ checkUpdate: async () => available() });
  f.feature.start();
  f.document.activeElement = new Element('another-control');
  const focused = f.document.activeElement;
  await f.feature.runCheck(false);
  assert.equal(f.updateHint.hidden, false);
  const shown = f.feedback();
  f.feature.renderResult(null);
  f.feature.renderResult({ updateAvailable: false });
  assert.equal(f.feedback(), shown);
  assert.deepEqual(f.updateHint.scrolls, []);
  assert.equal(f.document.activeElement, focused);
  assert.equal(f.checkUpdateBtn.getAttribute('aria-busy'), null);
  f.feature.dispose();
});

test('manual completion does not reclaim a view the user has scrolled, left, or hidden', async () => {
  for (const moved of ['scroll', 'focus', 'page']) {
    let finish;
    const f = fixture({ checkUpdate: () => new Promise(resolve => { finish = resolve; }) });
    f.feature.start();
    const pending = f.feature.runCheck(true);
    assert.equal(f.updateHint.scrolls.length, 1);
    if (moved === 'scroll') f.scrollport.scrollTop += 50;
    if (moved === 'focus') f.document.activeElement = new Element('another-control');
    if (moved === 'page') f.updateHint.rendered = false;
    const focused = f.document.activeElement;
    finish(available());
    await pending;
    assert.equal(f.updateHint.scrolls.length, 1, moved);
    assert.equal(f.document.activeElement, focused, moved);
    assert.equal(f.updateHint.hidden, false, 'the result remains available when the user returns');
    f.feature.dispose();
  }
});

test('locale changes refresh persistent feedback without replacing the focused download button', () => {
  let language = 'zh';
  const f = fixture({ translate: key => language + ':' + key });
  f.feature.start();
  f.feature.renderResult(available());
  f.document.activeElement = f.updateDownload;
  language = 'en';
  f.document.dispatch('app-locale-changed');
  assert.equal(f.updateMessage.textContent, 'en:settings.updateAvailable');
  assert.equal(f.updateDownload.textContent, 'en:settings.updateDownload');
  assert.equal(f.document.activeElement, f.updateDownload);
  assert.deepEqual(f.updateHint.scrolls, []);
  f.feature.dispose();
});

test('disposal removes listeners and fences pending replies from the retired controls', async () => {
  let finish;
  const f = fixture({ checkUpdate: () => new Promise(resolve => { finish = resolve; }) });
  f.feature.start();
  const pending = f.feature.runCheck(true);
  const shown = f.feedback();
  const scrolls = f.updateHint.scrolls.length;
  assert.equal(f.feature.dispose(), true);
  assert.equal(f.checkUpdateBtn.getAttribute('aria-busy'), null);
  assert.equal(f.checkUpdateBtn.getAttribute('aria-disabled'), null);
  finish(available());
  await pending;
  assert.equal(f.feedback(), shown);
  assert.equal(f.updateHint.scrolls.length, scrolls);
  assert.equal(f.checkUpdateBtn.getAttribute('aria-busy'), null, 'late finally must not touch retired DOM');
  assert.equal(f.checkUpdateBtn.listeners.get('click').length, 0);
  assert.equal(f.updateDownload.listeners.get('click').length, 0);
  assert.equal(f.document.listeners.get('app-locale-changed').length, 0);
  assert.equal(f.feature.start(), false);
});

test('remount on the same DOM clears retired progress and ignores its pending reply', async () => {
  let finishOld;
  const f = fixture({ checkUpdate: () => new Promise(resolve => { finishOld = resolve; }) });
  f.feature.start();
  const oldRequest = f.feature.runCheck(true);
  assert.equal(f.checkUpdateBtn.getAttribute('aria-busy'), 'true');
  f.feature.dispose();
  const replacement = create({ ...f.dependencies, checkUpdate: async () => ({ updateAvailable: false }) });
  replacement.start();
  assert.equal(f.checkUpdateBtn.getAttribute('aria-busy'), null);
  assert.equal(f.checkUpdateBtn.getAttribute('aria-disabled'), null);
  assert.equal(f.updateHint.hidden, true, 'the old in-flight message is not a new owner result');
  assert.equal(f.updateDownload.hidden, true);
  await Promise.all(f.checkUpdateBtn.dispatch('click'));
  assert.equal(f.feedback(), 'settings.updateLatest:');
  finishOld(available());
  await oldRequest;
  assert.equal(f.feedback(), 'settings.updateLatest:');
  assert.equal(f.checkUpdateBtn.getAttribute('aria-busy'), null);
  replacement.dispose();
});
