'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { create } = require('../../../renderer/campus-service-workspace');

function harness(overrides = {}) {
  const nodes = new Map();
  const doc = { documentElement: { lang: 'en' }, activeElement: null,
    defaultView: { matchMedia: () => ({ matches: true }) } };
  function element(id = '') {
    const attributes = new Map();
    return { id, hidden: false, value: '', dataset: {}, tabIndex: -1, scrollTop: 0,
      handlers: new Map(), classList: { add() {}, remove() {} },
      addEventListener(name, handler) { this.handlers.set(name, handler); },
      setAttribute(name, value) { attributes.set(name, value); },
      getAttribute(name) { return attributes.get(name); },
      replaceChildren(...children) { this.children = children; },
      querySelector() { return null; },
      focus() { doc.activeElement = this; }, blur() { doc.activeElement = null; },
    };
  }
  doc.getElementById = id => {
    if (!nodes.has(id)) nodes.set(id, element(id));
    return nodes.get(id);
  };
  doc.createElement = () => element();
  const tablist = element('tablist'), content = element('content');
  doc.querySelector = selector => selector === '.ws-tabs' ? tablist : selector === '.content' ? content : null;
  const $ = doc.getElementById;
  const chip = element('official-chip');
  $('serviceOfficialView').querySelector = selector => selector === '.chip' ? chip : null;
  $('servicePersonalView').querySelector = selector => selector === '.pbtn' ? $('createCategory') : null;
  const noop = () => {};
  const feature = create({ document: doc, translate: key => key, escapeHtml: String,
    getServiceDesk: () => ({ applications: [], serviceItems: [], applicationGroups: [], serviceGroups: [] }),
    getPersonalCategories: () => [], openEntryUrl: noop, openDeepLink: noop, isEntryFavorite: () => false,
    onFavoriteEntry: noop, onCreateCategory: noop, onToggleOrganize: noop, focusPersonalCard: noop,
    ...overrides,
  });
  const tabs = { official: $('serviceTabOfficial'), personal: $('serviceTabPersonal') };
  feature.start();
  return { feature, doc, $, tabs, chip, content,
    key(key, target = doc.activeElement) {
      let prevented = false;
      tablist.handlers.get('keydown')({ key, target, preventDefault() { prevented = true; } });
      return prevented;
    } };
}

function assertSelection(h, expected) {
  assert.equal(h.feature.activeTab(), expected);
  assert.equal(h.doc.activeElement, h.tabs[expected]);
  for (const name of ['official', 'personal']) {
    assert.equal(h.tabs[name].getAttribute('aria-selected'), String(name === expected));
    assert.equal(h.tabs[name].tabIndex, name === expected ? 0 : -1);
    assert.equal(h.$(name === 'official' ? 'serviceOfficialView' : 'servicePersonalView').hidden, name !== expected);
  }
}

for (const [from, key, expected] of [
  ['official', 'Home', 'official'], ['official', 'End', 'personal'],
  ['official', 'ArrowLeft', 'personal'], ['official', 'ArrowRight', 'personal'],
  ['personal', 'Home', 'official'], ['personal', 'End', 'personal'],
  ['personal', 'ArrowLeft', 'official'], ['personal', 'ArrowRight', 'official'],
]) {
  test(`${key} from ${from} selects and focuses ${expected}`, () => {
    const h = harness(); h.feature.setTab(from, { focus: false }); h.tabs[from].focus();
    assert.equal(h.key(key), true);
    assertSelection(h, expected);
  });
}

test('navigation uses the focused owned tab, supports repeated arrows, and ignores unrelated keys/targets', () => {
  const h = harness(); h.feature.setTab('official', { focus: false }); h.tabs.personal.focus();
  h.key('ArrowRight'); assertSelection(h, 'official');
  for (const expected of ['personal', 'official', 'personal', 'official']) {
    h.key('ArrowRight'); assertSelection(h, expected);
  }
  for (const key of ['Tab', 'ArrowUp', 'ArrowDown', 'Escape', 'a']) {
    assert.equal(h.key(key), false); assertSelection(h, 'official');
  }
  assert.equal(h.key('Home', h.$('resourceSearch')), false);
  assertSelection(h, 'official');
});

test('keyboard navigation exits search without changing mouse or explicit no-focus behavior', () => {
  const h = harness(); h.feature.setTab('official', { focus: false });
  h.content.scrollTop = 30;
  h.$('resourceSearch').value = 'synthetic query'; h.$('resourceSearch').handlers.get('input')();
  h.content.scrollTop = 90; h.tabs.official.focus();
  assert.equal(h.feature.isSearching(), true);
  h.key('End'); assertSelection(h, 'personal');
  assert.equal(h.feature.isSearching(), false);
  assert.equal(h.$('resourceSearch').value, '');
  assert.equal(h.$('serviceSearchView').hidden, true);
  assert.equal(h.content.scrollTop, 90);
  h.tabs.official.handlers.get('click')(); assert.equal(h.doc.activeElement, h.chip);
  h.tabs.personal.handlers.get('click')(); assert.equal(h.doc.activeElement, h.$('createCategory'));
  h.tabs.personal.focus();
  h.feature.setTab('official', { focus: false });
  assert.equal(h.doc.activeElement, h.tabs.personal);
});

test('service search supports arrow navigation, IME input and keyboard or pointer return', () => {
  const h = harness();
  const input = h.$('resourceSearch');
  const results = h.$('searchResults');
  const first = h.$('first-result'), second = h.$('second-result');
  const rows = [first, second];
  results.querySelectorAll = () => rows;
  const press = (key, extra = {}) => {
    const target = h.doc.activeElement;
    let prevented = false;
    (target === input ? input : results).handlers.get('keydown')({
      target, key, ...extra, preventDefault() { prevented = true; },
    });
    return prevented;
  };
  input.focus();
  assert.equal(press('ArrowDown'), false);
  h.content.scrollTop = 23;
  input.value = 'query';
  input.handlers.get('input')();
  assert.equal(press('ArrowDown', { isComposing: true }), false);
  assert.equal(press('Escape', { isComposing: true }), false);
  assert.equal(press('ArrowDown', { altKey: true }), false);
  assert.equal(h.doc.activeElement, input);
  assert.equal(press('ArrowDown'), true);
  assert.equal(h.doc.activeElement, first);
  assert.equal(press('ArrowDown'), true);
  assert.equal(h.doc.activeElement, second);
  assert.equal(press('ArrowUp'), true);
  assert.equal(h.doc.activeElement, first);
  assert.equal(press('ArrowUp'), true);
  assert.equal(h.doc.activeElement, input);
  press('ArrowDown');
  assert.equal(press('Escape'), true);
  assert.equal(h.doc.activeElement, input);
  assert.equal(h.feature.isSearching(), false);
  assert.equal(input.value, '');
  assert.equal(h.content.scrollTop, 23);
  input.value = 'again';
  input.handlers.get('input')();
  h.$('clearServiceSearch').focus();
  h.$('clearServiceSearch').handlers.get('click')();
  assert.equal(h.feature.isSearching(), false);
  assert.equal(h.doc.activeElement, input);
});

test('Escape from a search input retains focus so a new query can be typed immediately', () => {
  const h = harness();
  const input = h.$('resourceSearch');
  input.focus();
  input.value = 'query';
  input.handlers.get('input')();
  input.handlers.get('keydown')({ key: 'Escape', target: input, preventDefault() {} });
  assert.equal(input.value, '');
  assert.equal(h.doc.activeElement, input);
});

test('category search focuses the projected card kind and falls back to search for hidden cards', () => {
  const categories = [
    { id: 'ungrouped-favorites', kind: 'system-widget', name: 'Uncategorized' },
    { id: 'study', kind: 'user-collection', name: 'Study' },
  ];
  const calls = [];
  const h = harness({
    getPersonalCategories: () => categories,
    focusPersonalCard(kind, id) {
      calls.push([kind, id]);
      if (id === 'study') return false;
      h.$('card').focus();
      return true;
    },
  });
  h.feature.setTab('personal', { focus: false });
  const input = h.$('resourceSearch');
  for (const category of categories) {
    input.value = category.name;
    input.handlers.get('input')();
    const target = h.$('category-result');
    target.dataset.personalCategory = category.id;
    target.closest = selector => selector === '.srow' ? target : null;
    target.focus();
    h.$('searchResults').handlers.get('click')({ target });
    assert.equal(h.feature.isSearching(), false);
    assert.equal(h.doc.activeElement, category.id === 'study' ? input : h.$('card'));
  }
  assert.deepEqual(calls, categories.map(({ kind, id }) => [kind, id]));
});
