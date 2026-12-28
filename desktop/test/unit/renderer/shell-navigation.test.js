'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { create } = require('../../../renderer/features/shell-navigation/index.mjs');

function fixture({ start = true, unsubscribeError = null, refreshState } = {}) {
  const events = [], subscriptions = new Set(), captured = [], nodes = [];
  let language = 'zh';
  class Node {
    constructor(id) {
      this.id = id; this.dataset = {}; this.hidden = false; this.textContent = '';
      this.handlers = new Map(); this.captured = new Map(); this.attributes = new Map();
      const classes = new Set();
      this.classList = { contains: name => classes.has(name),
        toggle: (name, value = !classes.has(name)) => {
          events.push(['class', id, name, value]);
          if (value) classes.add(name); else classes.delete(name);
          return value;
        }, remove: name => classes.delete(name), add: name => classes.add(name) };
      nodes.push(this);
    }
    addEventListener(name, callback) {
      if (!this.handlers.has(name)) this.handlers.set(name, new Set());
      this.handlers.get(name).add(callback); this.captured.set(name, callback);
    }
    removeEventListener(name, callback) { this.handlers.get(name)?.delete(callback); }
    fire(name) { return Promise.all([...this.handlers.get(name) || []].map(callback => callback({ target: this }))); }
    setAttribute(name, value) { this.attributes.set(name, String(value)); }
    getAttribute(name) { return this.attributes.get(name); }
    removeAttribute(name) { this.attributes.delete(name); }
    focus(options) { document.activeElement = this; this.focusOptions = options; }
  }
  const document = new Node('document'), target = new Node('target'), content = new Node('content');
  Object.defineProperty(content, 'scrollTop', { set(value) { events.push(['scroll', value]); } });
  const nav = {}, pages = {};
  for (const name of ['connect','browser','tower','settings']) {
    nav[name] = new Node('nav-' + name); nav[name].dataset.page = name;
    pages[name] = new Node('page-' + name); pages[name].dataset.page = name;
    pages[name].hidden = name !== 'connect'; pages[name].classList.toggle('active', name === 'connect');
  }
  const advanced = new Node('openAdvancedSettings'), toggle = new Node('toggle'), panel = new Node('panel');
  toggle.dataset.toggleSection = 'details'; panel.hidden = true;
  document.getElementById = id => id === advanced.id ? advanced : null;
  document.querySelectorAll = selector => ({ '.nav':Object.values(nav), '.page':Object.values(pages),
    '[data-toggle-section]':[toggle] })[selector] || [];
  document.querySelector = selector => selector === '.content' ? content : selector === '.page.active'
    ? Object.values(pages).find(page => page.classList.contains('active'))
    : selector === '[data-collapsible="details"]' ? panel : null;
  const options = { document, target,
    translate: key => ({ zh: { 'section.expand':'展开', 'section.collapse':'收起' },
      en: { 'section.expand':'Expand', 'section.collapse':'Collapse' } })[language][key],
    onOpenSettings: callback => {
      subscriptions.add(callback); captured.push(callback);
      return () => { subscriptions.delete(callback); if (unsubscribeError) throw unsubscribeError; };
    },
    showDashboard: () => events.push(['dashboard']),
    refreshState: refreshState || (async ({ isCurrent }) => { if (isCurrent()) events.push(['state']); }),
    renderResources: () => events.push(['resources']), ensureCampusData: () => events.push(['campus']),
    checkUpdate: () => events.push(['update']), refreshEnvironment: () => events.push(['environment']),
  };
  const owner = create(options); if (start) owner.start();
  events.length = 0;
  return { owner, document, target, content, nav, pages, advanced, toggle, panel, subscriptions, captured, events,
    setLanguage: value => { language = value; },
    listenerCount: () => nodes.reduce((count, node) => count + [...node.handlers.values()].reduce((n, set) => n + set.size, 0), 0) };
}

test('navigation resets the outgoing scrollport before display changes and retains initiating focus', async () => {
  const f = fixture(); f.nav.browser.focus();
  await f.nav.browser.fire('click');
  assert.deepEqual(f.events[0], ['scroll', 0]);
  assert.equal(f.document.activeElement, f.nav.browser);
  assert.equal(f.nav.browser.getAttribute('aria-current'), 'page');
  assert.equal(f.nav.connect.getAttribute('aria-current'), undefined);
  assert.equal(f.pages.browser.hidden, false); assert.equal(f.pages.connect.hidden, true);
  assert.deepEqual(f.events.filter(([name]) => ['resources','campus'].includes(name)), [['resources'],['campus']]);
  assert.equal(f.owner.openPage('settings'), f.nav.settings);
  assert.equal(f.document.activeElement, f.nav.browser, 'state-driven page switches do not steal focus');
  assert.ok(f.events.some(([name]) => name === 'update'));
  f.owner.openPage('connect'); assert.ok(f.events.some(([name]) => name === 'environment'));
  f.owner.dispose();
});

test('sections preserve bilingual expanded labels and advanced settings focuses its own navigation control', async () => {
  const f = fixture();
  assert.equal(f.toggle.textContent, '展开'); assert.equal(f.toggle.getAttribute('aria-expanded'), 'false');
  await f.toggle.fire('click'); assert.equal(f.panel.hidden, false);
  assert.equal(f.toggle.textContent, '收起'); assert.equal(f.toggle.getAttribute('aria-expanded'), 'true');
  f.setLanguage('en'); await f.document.fire('app-locale-changed');
  assert.equal(f.toggle.textContent, 'Collapse'); assert.equal(f.panel.hidden, false);
  await f.toggle.fire('click'); assert.equal(f.toggle.textContent, 'Expand');
  assert.equal(f.toggle.getAttribute('aria-expanded'), 'false');
  await f.advanced.fire('click'); assert.equal(f.document.activeElement, f.nav.tower);
  assert.deepEqual(f.nav.tower.focusOptions, { preventScroll:true });
  assert.equal(f.content.classList.contains('tower-scroll'), true);
  f.owner.dispose();
});

test('start and disposal are terminal and retire exact callbacks while preserving foreign listeners', async () => {
  const f = fixture({ start:false }); let foreign = 0;
  f.nav.connect.addEventListener('click', () => foreign++);
  assert.equal(f.owner.openPage('settings'), null); assert.deepEqual(f.events, []);
  assert.equal(f.owner.start(), true); assert.equal(f.owner.start(), false);
  assert.equal(f.subscriptions.size, 1);
  const captured = [f.nav.browser.captured.get('click'), f.toggle.captured.get('click'),
    f.advanced.captured.get('click'), f.target.captured.get('focus'), f.document.captured.get('app-locale-changed'), f.captured[0]];
  f.owner.openPage('browser'); f.events.length = 0;
  await f.target.fire('focus'); assert.deepEqual(f.events, [['campus']]); f.events.length = 0;
  assert.equal(f.owner.dispose(), true); assert.equal(f.owner.dispose(), false); assert.equal(f.owner.start(), false);
  assert.equal(f.listenerCount(), 1); assert.equal(f.subscriptions.size, 0);
  for (const callback of captured) await callback();
  assert.equal(f.owner.openPage('tower'), null); f.owner.renderLocale();
  assert.deepEqual(f.events, []); assert.equal(f.panel.hidden, true);
  await f.nav.connect.fire('click'); assert.equal(foreign, 1);
});

test('the existing open-settings subscription fences an in-flight state refresh after disposal', async () => {
  let resolve, published = 0, guard;
  const waiting = new Promise(done => { resolve = done; });
  const f = fixture({ refreshState: async ({ isCurrent }) => {
    guard = isCurrent; await waiting; if (isCurrent()) published++;
  } });
  const pending = f.captured[0]();
  assert.equal(f.nav.settings.getAttribute('aria-current'), 'page');
  assert.ok(f.events.some(([name]) => name === 'dashboard')); assert.equal(guard(), true);
  f.owner.dispose(); assert.equal(guard(), false); resolve(); await pending;
  assert.equal(published, 0); assert.equal(f.subscriptions.size, 0);
  f.events.length = 0; await f.captured[0](); assert.deepEqual(f.events, []);
});

test('a subscription cleanup failure does not retain navigation or section listeners', async () => {
  const error = new Error('Synthetic unsubscribe failure'), f = fixture({ unsubscribeError:error });
  const captured = f.nav.browser.captured.get('click');
  assert.throws(() => f.owner.dispose(), value => value instanceof AggregateError && value.errors[0] === error);
  assert.equal(f.listenerCount(), 0); assert.equal(f.subscriptions.size, 0);
  assert.equal(f.owner.dispose(), false); assert.equal(f.owner.start(), false);
  f.events.length = 0; await captured(); await f.toggle.fire('click');
  assert.deepEqual(f.events, []); assert.equal(f.panel.hidden, true);
});
