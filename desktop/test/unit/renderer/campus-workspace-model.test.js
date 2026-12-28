'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const model = require('../../../renderer/components/workspace-model/index.mjs');

const resources = [
  { id: 'portal', name: 'Portal', category: 'gateway', favorite: false, lastOpenedAt: null, keywords: [] },
  { id: 'sis', name: 'SIS', category: 'courses', favorite: true, lastOpenedAt: 30, keywords: ['选课'] },
  { id: 'canvas', name: 'Canvas', category: 'courses', favorite: false, lastOpenedAt: 20, keywords: ['作业'] },
  { id: 'lims', name: 'LIMS', category: 'labs', favorite: false, lastOpenedAt: null, keywords: ['实验'] },
  { id: 'grade', name: 'Grade Reporting', category: 'staff', favorite: false, lastOpenedAt: null, keywords: ['教师'] },
];

test('Workspace navigation has one service screen, one organizer, and a transient search', () => {
  assert.deepEqual(model.normalizeNavigation({ screen: 'catalog', category: 'courses' }), {
    screen: 'home', query: '',
  });
  assert.deepEqual(model.normalizeNavigation({ screen: 'home', category: 'courses', query: ' SIS ' }), {
    screen: 'home', query: 'sis',
  });
});

test('Official cards follow task order, keep gateways separate and retain the original sites', () => {
  const cards = model.officialCategories(resources, (id, labelKey) => labelKey || 'starter');
  assert.deepEqual(cards.map(({ id }) => id), ['gateway', 'courses', 'labs', 'staff']);
  assert.deepEqual(cards[1].items.map(({ id }) => id), ['sis', 'canvas']);
  assert.equal(cards[1].items[0], resources[1]);
  assert.ok(Object.isFrozen(cards) && cards.every(card => Object.isFrozen(card) && Object.isFrozen(card.items)));
  assert.deepEqual(model.officialCategories([], String), []);
});

test('Personal cards retain empty groups, shared membership and ordered unassigned favorites', () => {
  const sites = Object.freeze(resources.map(site => Object.freeze({ ...site, favorite: site.id !== 'grade' })));
  const groups = Object.freeze([
    { id: 'a', name: 'Class', resourceIds: ['canvas', 'sis', 'grade', 'missing'] },
    { id: 'b', name: 'Class 2', resourceIds: ['sis'] },
    { id: 'c', name: 'Later', resourceIds: [] },
  ]);
  const cards = model.personalCategories(sites, groups, 'Unsorted');
  assert.deepEqual(cards.map(({ id }) => id), ['ungrouped-favorites', 'a', 'b', 'c']);
  assert.deepEqual(cards.map(card => card.items.map(({ id }) => id)),
    [['portal', 'lims'], ['canvas', 'sis'], ['sis'], []]);
  assert.equal(cards[0].name, 'Unsorted');
  assert.equal(cards[1].items[1], cards[2].items[0]);
  assert.ok(Object.isFrozen(cards) && cards.every(card => Object.isFrozen(card) && Object.isFrozen(card.items)));
});

test('Search uses real task vocabulary without changing primary categories', () => {
  assert.deepEqual(model.searchResources(resources, '选课').map(({ id }) => id), ['sis']);
  assert.deepEqual(model.searchResources(resources, '实验').map(({ id }) => id), ['lims']);
  assert.equal(model.categoryOf(resources[1]), 'courses');
});

test('Search keys leave IME, shortcuts, native activation and unowned targets alone', () => {
  const order = () => ['back', 'first', 'second'];
  const noLookup = () => assert.fail('unrelated key resolved a focus order');
  const event = { key: 'ArrowDown', target: 'first' };
  for (const flag of ['defaultPrevented', 'isComposing', 'ctrlKey', 'metaKey', 'altKey', 'shiftKey']) {
    for (const key of ['Escape', 'ArrowUp', 'ArrowDown']) {
      assert.equal(model.searchNavigation({ ...event, key, [flag]: true }, noLookup), null);
    }
  }
  for (const key of ['Tab', 'Enter', ' ', 'ArrowLeft', 'ArrowRight']) {
    assert.equal(model.searchNavigation({ ...event, key }, noLookup), null);
  }
  assert.equal(model.searchNavigation({ ...event, target: 'star' }, order), null);
  assert.equal(model.searchNavigation(event, () => ['first']), null);
  assert.deepEqual(model.searchNavigation({ key: 'Escape' }, noLookup), { clear: true });
  assert.deepEqual(model.searchNavigation(event, order), { next: 'second' });
  assert.deepEqual(model.searchNavigation({ ...event, key: 'ArrowUp' }, order), { next: 'back' });
  assert.deepEqual(model.searchNavigation({ ...event, target: 'second' }, order), { next: undefined });
});
