'use strict';

const { searchNavigation } = require('../../../renderer/components/workspace-model/index.mjs');
const { siteIcon } = require('../../../renderer/components/card-board/card-board-icons.mjs');

function harness(create, overrides = {}, { start = true } = {}) {
  let desk = { applications: [], serviceItems: [], applicationGroups: [], serviceGroups: [] };
  const nodes = new Map(), all = [], calls = [];
  const doc = { documentElement: { lang: 'en' }, activeElement: null,
    defaultView: { matchMedia: () => ({ matches: true }) } };
  function element(id = '') {
    const attributes = new Map(), listeners = new Map();
    const node = { id, hidden: false, value: '', innerHTML: '', textContent: '', dataset: {},
      tabIndex: -1, scrollTop: 0, open: false, animations: [], children: [], handlers: new Map(),
      classList: { add() {}, remove() {}, toggle() {} },
      addEventListener(name, handler) {
        if (!listeners.has(name)) listeners.set(name, new Set());
        listeners.get(name).add(handler); this.handlers.set(name, handler);
      },
      removeEventListener(name, handler) {
        listeners.get(name)?.delete(handler);
        if (this.handlers.get(name) === handler) this.handlers.delete(name);
      },
      dispatch(name, event = {}) {
        for (const callback of [...(listeners.get(name) || [])]) callback({ target: this, ...event });
      },
      listenerCount() { return [...listeners.values()].reduce((sum, set) => sum + set.size, 0); },
      setAttribute(name, value) { attributes.set(name, String(value)); },
      getAttribute(name) { return attributes.get(name); },
      hasAttribute(name) { return attributes.has(name); },
      removeAttribute(name) { attributes.delete(name); },
      replaceChildren(...children) { this.children = children; this.innerHTML = ''; },
      querySelector() { return null; }, querySelectorAll() { return []; },
      contains() { return false; }, closest() { return null; },
      focus() { doc.activeElement = this; }, blur() { doc.activeElement = null; },
      getAnimations() { return this.animations; },
      showModal() { this.open = true; }, close() { this.open = false; },
    };
    all.push(node);
    return node;
  }
  doc.getElementById = id => {
    if (!nodes.has(id)) nodes.set(id, element(id));
    return nodes.get(id);
  };
  doc.createElement = () => element();
  const tablist = element('tablist'), content = element('content');
  doc.querySelector = selector => selector === '.ws-tabs' ? tablist : selector === '.content' ? content : null;
  const $ = doc.getElementById, chip = element('official-chip');
  $('serviceOfficialView').querySelector = selector => selector === '.chip' ? chip : null;
  $('servicePersonalView').querySelector = selector => selector === '.pbtn' ? $('createCategory') : null;
  const options = { document: doc, translate: key => key, escapeHtml: String,
    getServiceDesk: () => desk, getPersonalCategories: () => [],
    openEntryUrl: value => calls.push(['open', value]), openDeepLink: value => calls.push(['deep-link', value]),
    isEntryFavorite: () => false, onFavoriteEntry: value => calls.push(['favorite', value]),
    onCreateCategory: () => calls.push(['create']), onToggleOrganize: () => calls.push(['organize']),
    focusPersonalCard: () => false, searchNavigation, siteIcon, animateSwitch: () => Promise.resolve(),
    ...overrides,
  };
  const feature = create(options);
  if (start) feature.start();
  return { feature, doc, $, tabs: { official: $('serviceTabOfficial'), personal: $('serviceTabPersonal') },
    chip, content, nodes, all, calls, options, element, tablist, setDesk: value => { desk = value; },
    listenerCount: () => all.reduce((sum, node) => sum + node.listenerCount(), 0),
    key(key, target = doc.activeElement) {
      let prevented = false;
      tablist.dispatch('keydown', { key, target, preventDefault() { prevented = true; } });
      return prevented;
    },
    openCatalog(region = 'apps') {
      const target = element(); target.dataset.officialMore = region;
      target.closest = selector => selector === '[data-official-more]' ? target : null;
      $('officialMainDeck').dispatch('click', { target });
    },
  };
}

module.exports = { harness };
