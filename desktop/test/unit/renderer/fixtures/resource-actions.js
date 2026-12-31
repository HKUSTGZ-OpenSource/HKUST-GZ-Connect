'use strict';
const { create } = require('../../../../renderer/features/resource-actions/index.mjs');
const snapshot = (profile = 'hkustgz', extra = {}) => ({ schoolProfile: { profileId: profile },
  loggedIn: true, settings: { username: 'syn***' }, campusResources: [{ id: 'one', favorite: false }, { id: 'two', favorite: false }],
  resourceGroups: [], serviceDesk: { schemaVersion: 1, applications: [] }, ...extra });

function fixture() {
  const nodes = new Map(), calls = [], pending = [], frames = new Map(), cancelled = [], boards = [], toasts = [], focuses = [], resets = [];
  let sequence = 0, serviceRenders = 0, personal = 0, modal = false, locale = 'en';
  class Element {
    constructor(dataset = {}) { this.dataset = dataset; this.listeners = new Map(); this.attributes = new Map(); }
    addEventListener(type, callback) { if (!this.listeners.has(type)) this.listeners.set(type, new Set()); this.listeners.get(type).add(callback); }
    removeEventListener(type, callback) { this.listeners.get(type)?.delete(callback); }
    emit(type, target = this) { for (const callback of [...(this.listeners.get(type) || [])]) callback({ target }); }
    setAttribute(key, value) { this.attributes.set(key, String(value)); }
    getAttribute(key) { return this.attributes.get(key); }
    removeAttribute(key) { this.attributes.delete(key); }
    closest(selector) { return selector === '[data-campus-id]' ? this.resource : selector === '[data-resource-action]' ? this : null; }
    contains(target) { return target === this || target.root === this; }
  }
  const node = id => { if (!nodes.has(id)) nodes.set(id, new Element()); return nodes.get(id); };
  const request = (kind, payload) => { calls.push([kind, payload]); const value = Promise.withResolvers(); pending.push({ kind, ...value }); return value.promise; };
  const options = { document: { getElementById: node, querySelector: () => modal ? {} : null },
    api: { openResource: id => request('open', id), openCampusBrowser: value => request('browser', value),
      toggleResourceFavorite: id => request('favorite', id), getState: () => request('state') },
    translate: key => `${locale}:${key}`, escapeHtml: value => String(value),
    renderBoard: value => boards.push(value), renderService: () => { serviceRenders++; },
    toast: (...value) => toasts.push(value), selectPersonal: () => { personal++; }, focusCard: (...value) => focuses.push(value),
    requestAnimationFrame: callback => { const id = ++sequence; frames.set(id, callback); return id; },
    cancelAnimationFrame: id => { cancelled.push(id); frames.delete(id); },
    retireContext: [() => resets.push('website'), () => resets.push('category'), () => resets.push('favorite')],
  };
  const owner = create(options); owner.start(); owner.publishSnapshot(snapshot());
  return { owner, options, nodes, node, calls, pending, frames, cancelled, boards, toasts, focuses, resets,
    get serviceRenders() { return serviceRenders; }, get personal() { return personal; },
    locale(value) { locale = value; }, modal(value) { modal = value; },
    click(id, action = 'favorite', host = 'campusResources') {
      const button = new Element({ resourceAction: action }); button.resource = new Element({ campusId: id }); button.root = node(host);
      node(host).emit('click', button); return button;
    },
  };
}

module.exports = { fixture, snapshot };
