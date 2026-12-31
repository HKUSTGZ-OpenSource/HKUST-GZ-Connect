'use strict';

const { create } = require('../../../renderer/features/browser-home/index.mjs');
const { createBrowserHomeBoard: createBoard } = require('../../../renderer/components/card-board/index.mjs');
const workspaceModel = require('../../../renderer/components/workspace-model/index.mjs');
const { siteIcon } = require('../../../renderer/components/card-board/card-board-icons.mjs');

function harness(request = async () => ({ ok: true }), overrides = {}, { start = true } = {}) {
  const nodes = new Map(), all = [], boards = [], commands = [], frames = new Map();
  const stateSubscribers = new Set(), focusSubscribers = new Set(), layoutSubscribers = new Set();
  let frameId = 0, document;
  class Element {
    constructor(tagName = 'div', id = '') {
      this.tagName = tagName.toUpperCase(); this.id = id; this.dataset = {};
      this.children = []; this.parentElement = null; this.isConnected = Boolean(id);
      this.hidden = false; this.disabled = false; this.open = false; this.value = '';
      this.innerHTML = ''; this.textContent = ''; this.className = '';
      this.attributes = new Map(); this.listeners = new Map(); this.captured = new Map();
      this.classList = {
        add: (...names) => { this.className = [...new Set([...this.className.split(/\s+/u), ...names])].filter(Boolean).join(' '); },
        remove: (...names) => { this.className = this.className.split(/\s+/u).filter(name => !names.includes(name)).join(' '); },
        contains: name => this.className.split(/\s+/u).includes(name),
        toggle: (name, force) => {
          const next = force ?? !this.classList.contains(name);
          if (next) this.classList.add(name); else this.classList.remove(name);
          return next;
        },
      };
      all.push(this);
    }
    addEventListener(type, callback) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(callback); this.captured.set(type, callback);
    }
    removeEventListener(type, callback) { this.listeners.get(type)?.delete(callback); }
    dispatch(type, event = {}) {
      const value = { target: this, preventDefault() {}, ...event };
      return Promise.all([...this.listeners.get(type) || []].map(callback => callback(value)));
    }
    listenerCount() { return [...this.listeners.values()].reduce((n, set) => n + set.size, 0); }
    setAttribute(name, value) { this.attributes.set(name, String(value)); }
    getAttribute(name) { return this.attributes.get(name); }
    removeAttribute(name) { this.attributes.delete(name); }
    hasAttribute(name) { return this.attributes.has(name); }
    connected(value) { this.isConnected = value; for (const child of this.children) child.connected(value); }
    appendChild(child) { child.remove(); child.parentElement = this; this.children.push(child); child.connected(this.isConnected); return child; }
    append(...children) { for (const child of children) this.appendChild(child); }
    prepend(child) { child.remove(); child.parentElement = this; this.children.unshift(child); child.connected(this.isConnected); }
    replaceChildren(...children) { for (const child of [...this.children]) child.remove(); this.append(...children); }
    remove() {
      if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(child => child !== this);
      this.parentElement = null; this.connected(false);
    }
    contains(target) { return target === this || this.children.some(child => child.contains(target)); }
    matches(selector) {
      return selector.split(',').some(part => {
        const s = part.trim();
        if (s.startsWith('.')) return this.classList.contains(s.slice(1));
        if (s === '[data-primary-view]') return Boolean(this.dataset.primaryView);
        if (s === '[data-resource-id]') return Boolean(this.dataset.resourceId);
        if (s === '[aria-current="page"]:enabled') return this.getAttribute('aria-current') === 'page' && !this.disabled;
        if (s === 'dialog[open]') return this.tagName === 'DIALOG' && this.open;
        return this.tagName.toLowerCase() === s;
      });
    }
    closest(selector) {
      if (selector === '.view-heading') return node('view-heading');
      return this.matches(selector) ? this : this.parentElement?.closest(selector) || null;
    }
    querySelectorAll(selector) {
      const result = [];
      for (const child of this.children) {
        if (child.matches(selector)) result.push(child);
        result.push(...child.querySelectorAll(selector));
      }
      return result;
    }
    querySelector(selector) {
      if (this.id === 'groupDialog' && selector === 'form') return node('groupDialog form', 'form');
      return this.querySelectorAll(selector)[0] || null;
    }
    focus() { document.activeElement = this; }
    showModal() { this.open = true; }
    close() { this.open = false; }
  }
  const node = (id, tag = 'div') => {
    const existing = all.find(value => value.id === id);
    if (existing) return existing;
    if (!nodes.has(id)) nodes.set(id, new Element(tag, id));
    return nodes.get(id);
  };
  document = new Element('document', 'document');
  document.documentElement = { lang: 'zh-CN' }; document.activeElement = null;
  document.getElementById = node;
  document.createElement = tag => new Element(tag);
  document.querySelector = selector => {
    if (selector === '.workspace-shell') return node('workspace-shell');
    if (selector === 'dialog[open]') return node('groupDialog').open ? node('groupDialog') : null;
    return selector.startsWith('#') ? node(selector.slice(1)) : null;
  };
  document.querySelectorAll = selector => selector === '[data-primary-view]'
    ? ['primaryWorkspace', 'primaryRecent', 'primaryCatalog'].map(id => node(id)) : [];
  node('groupDialog', 'dialog');
  for (const [id, value] of [['primaryWorkspace','workspace'], ['primaryRecent','recent'], ['primaryCatalog','catalog']]) {
    const tab = node(id, 'button'); tab.dataset.primaryView = value; node('primaryTabs').appendChild(tab);
  }
  const window = new Element('window', 'window');
  window.innerWidth = 1040; window.Element = Element;
  const observations = [];
  window.ResizeObserver = class {
    constructor(callback) { this.callback = callback; this.disconnected = false; observations.push(this); }
    observe() {} disconnect() { this.disconnected = true; }
  };
  window.requestAnimationFrame = callback => { const id = ++frameId; frames.set(id, callback); return id; };
  window.cancelAnimationFrame = id => frames.delete(id);
  const subscriptions = (set, key) => callback => {
    set.add(callback); captured[key] = callback; return () => set.delete(callback);
  };
  const captured = {};
  const controller = { create(options) {
    const record = { options, categories: [], destroyed: false }; boards.push(record);
    return {
      setData({ categories }) { record.categories = categories; },
      setDocument(value) { record.document = value; },
      isEditing: () => false, load: async () => null,
      enterEdit() {}, toggleEdit() {}, focusCard() { return true; },
      destroy() { record.destroyed = true; },
    };
  } };
  const options = {
    window, document, workspaceModel, siteIcon,
    createBoard: ports => createBoard({ ...ports, controller }),
    command: (name, payload) => { commands.push([name, payload]); return true; },
    request,
    onState: subscriptions(stateSubscribers, 'state'),
    onFocus: subscriptions(focusSubscribers, 'focus'),
    layout: { get: async () => null, commit: async () => null, reset: async () => null,
      onChanged: subscriptions(layoutSubscribers, 'layout') },
    ...overrides,
  };
  const feature = create(options);
  if (start) feature.start();
  const resources = [
    { id: 'synthetic-course', name: 'Synthetic Course', category: 'courses', route: 'campus', builtin: true, favorite: true, lastOpenedAt: null },
    { id: 'synthetic-tool', name: 'Synthetic Tool', category: 'tools', route: 'direct', builtin: true, favorite: false, lastOpenedAt: null },
  ];
  const repaint = (locale, sites = resources) => {
    const state = { locale, schoolName: 'Synthetic School', resources: sites,
      groups: [{ id: 'group_abcdefghijkl', name: 'Synthetic category', resourceIds: ['synthetic-course'] }] };
    for (const callback of stateSubscribers) callback(state);
    return state;
  };
  return { feature, document, window, boards, commands, frames, observations, nodes, all, captured,
    node, options, resources, mutate: feature.mutate, repaint,
    subscriptions: { state: stateSubscribers, focus: focusSubscribers, layout: layoutSubscribers },
    listenerCount: () => all.reduce((n, value) => n + value.listenerCount(), 0) };
}

module.exports = { harness };
