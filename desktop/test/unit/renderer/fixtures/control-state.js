'use strict';
const { create } = require('../../../../renderer/features/control-state/index.mjs');
const snapshot = (profile = 'hkustgz', extra = {}) => ({
  schoolProfile:{ profileId:profile }, loggedIn:true, connected:false, connecting:false,
  locale:'en', version:'2.2.0', notice:'', settings:{ username:'syn***', closeAction:'ask', language:'auto',
    port:1080, maxAttempts:3, strictProxyAuth:false, proxyAuthMigrationPending:true,
    autoReconnect:true, startAtLogin:false, autoConnect:true, browserNewTabUrl:'https://old.example.test/' },
  campusResources:[{ id:'one', favorite:false }, { id:'two', favorite:false }], resourceGroups:[],
  serviceDesk:{ schemaVersion:1, applications:[] }, ...extra,
});

function fixture(overrides = {}, { start = true } = {}) {
  const nodes = new Map(), reads = [], saves = [], calls = [], updates = [], errors = [],
    subscriptions = { status:new Set(), telemetry:new Set() }, captured = {};
  let page = 'connect', owner;
  class Element extends EventTarget {
    value = ''; textContent = ''; hidden = false; disabled = false; checked = false; dataset = {};
    attributes = new Map();
    classList = { add() {}, remove() {}, toggle() {} };
    setAttribute(name, value) { this.attributes.set(name, String(value)); }
    getAttribute(name) { return this.attributes.get(name); }
    focus() { document.activeElement = this; }
    click() { this.dispatchEvent(new Event('click', { cancelable:true })); }
  }
  const node = id => { if (!nodes.has(id)) nodes.set(id, new Element()); return nodes.get(id); };
  const document = new Element(), target = new EventTarget();
  document.documentElement = { lang:'zh-CN' }; document.getElementById = node;
  document.querySelectorAll = selector => selector === '[data-copy]' ? [] : [];
  document.querySelector = selector => selector === '.page.active' ? { dataset:{ page } } : null;
  const subscribe = kind => callback => {
    subscriptions[kind].add(callback); captured[kind] = callback;
    return () => subscriptions[kind].delete(callback);
  };
  const options = { document, target, platform:'Win32',
    api: {
      getState: () => { const request = Promise.withResolvers(); reads.push(request); return request.promise; },
      save: patch => { const request = { ...Promise.withResolvers(), patch }; saves.push(request); return request.promise; },
      openLog: () => calls.push(['log']), onStatus:subscribe('status'), onTelemetry:subscribe('telemetry'),
    },
    resources: { capturePublication:() => Object.freeze({}), updateContext:value => calls.push(['context',value]),
      publishState:value => { calls.push(['resources', value, document.documentElement.lang, owner.translate('workspace.scheduleToday')]); return true; } },
    statusConsumers:[value => calls.push(['status',value])], telemetryConsumers:[value => calls.push(['telemetry',value])],
    settingsConsumers:[(value, config) => calls.push(['settings',value,config])], retireSettings:[() => calls.push(['retire-settings'])],
    dispatchLocale:() => { calls.push(['locale']); document.dispatchEvent(new Event('app-locale-changed')); },
    dispatchState:detail => { calls.push(['state-event',detail]); document.dispatchEvent(new CustomEvent('app-state-refreshed', { detail })); },
    onUpdate:value => updates.push(value), refreshEnvironment:value => calls.push(['environment',value]),
    reportError:value => errors.push(value), ...overrides,
  };
  owner = create(options); if (start) owner.start();
  return { owner, options, document, target, nodes, node, reads, saves, calls, updates, errors, subscriptions, captured,
    setPage:value => { page = value; },
    emit(kind, value) { for (const callback of subscriptions[kind]) callback(value); },
    async initialize(value = snapshot()) { const pending = owner.refreshState(); reads.at(-1).resolve(value); return await pending; },
  };
}
module.exports = { fixture, snapshot };
