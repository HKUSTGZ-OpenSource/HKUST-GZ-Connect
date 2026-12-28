'use strict';
const { harness } = require('./browser-home-fixture.cjs');
const { create } = require('../../../renderer/features/browser-toolbar/index.mjs');

function fixture({ start = true, ...overrides } = {}) {
  const f = harness(undefined, {}, { start: false });
  const Element = f.window.Element, proto = Element.prototype;
  Object.defineProperty(proto, 'parentNode', { configurable: true, get() { return this.parentElement; } });
  const matches = proto.matches;
  proto.matches = function(selector) {
    const attr = /^\[data-([a-z-]+)\]$/u.exec(selector);
    if (attr) return this.dataset[attr[1].replace(/-([a-z])/gu, (_, c) => c.toUpperCase())] != null;
    return matches.call(this, selector);
  };
  proto.insertBefore = function(child, before) {
    child.remove(); child.parentElement = this;
    const index = before ? this.children.indexOf(before) : -1;
    if (index < 0) this.children.push(child); else this.children.splice(index, 0, child);
    child.connected(this.isConnected); return child;
  };
  proto.moveBefore = proto.insertBefore;
  proto.scrollIntoView = function() { this.scrolled = true; };
  proto.select = function() { this.selected = true; };
  proto.getBoundingClientRect = function() { return { width: this.width || 60 }; };
  f.document.documentElement = new Element('html', 'html');
  f.document.documentElement.lang = 'zh-CN';
  f.document.querySelectorAll = () => [];
  f.node('bookmarkItems').clientWidth = 250;
  const commands = [], subscriptions = { state: new Set(), locale: new Set(), focus: new Set() }, captured = {};
  const register = key => callback => {
    subscriptions[key].add(callback); captured[key] = callback;
    return () => subscriptions[key].delete(callback);
  };
  const options = { window: f.window, document: f.document, search: '?lang=en',
    platform: 'Win32', userAgent: 'Windows', command: (name, value) => { commands.push([name,value]); return true; },
    onState: register('state'), onLocale: register('locale'), onFocus: register('focus'), ...overrides };
  const owner = create(options);
  if (start) owner.start();
  const publish = (key, value) => { for (const callback of subscriptions[key]) callback(value); };
  const state = { tabs: [{ id: 1, title: 'First', loading: false }, { id: 2, title: 'Second', loading: false }],
    activeTabId: 1, url: 'https://synthetic.example.edu/', route: 'campus', routeSource: 'auto',
    canGoBack: true, canGoForward: false, workspace: false, canFavorite: true,
    bookmarks: [{ type: 'bookmark', id: 'course', name: 'Course' }] };
  return { ...f, owner, options, commands, subscriptions, captured, publish, state,
    emit: patch => publish('state', { ...state, ...patch }),
    flushFrames() { const callbacks = [...f.frames.values()]; f.frames.clear(); callbacks.forEach(callback => callback()); },
  };
}
module.exports = { fixture };
