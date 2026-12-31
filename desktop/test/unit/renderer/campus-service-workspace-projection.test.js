'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { create } = require('../../../renderer/features/service-workspace/index.mjs');

const { harness: createHarness } = require('./service-workspace-fixture.cjs');
const harness = overrides => createHarness(create, overrides);

test('render reprojects an active search without clearing its query or moving input focus', () => {
  const h=harness(),input=h.$('resourceSearch');
  h.setDesk({applications:[{id:'synthetic-old',name:'Synthetic Portal',aliases:['retirement']}],
    serviceItems:[],applicationGroups:[],serviceGroups:[]});
  input.value='retirement'; input.focus(); input.handlers.get('input')();
  assert.match(h.$('searchResults').innerHTML,/Synthetic Portal/u);
  h.setDesk({applications:[],serviceItems:[],applicationGroups:[],serviceGroups:[]});
  h.feature.render();
  assert.doesNotMatch(h.$('searchResults').innerHTML,/Synthetic Portal/u);
  assert.equal(input.value,'retirement');
  assert.equal(h.feature.isSearching(),true);
  assert.equal(h.doc.activeElement,input);
});

test('equivalent trimmed input retains results but refreshed data must update the same query', () => {
  const h = harness();
  const input = h.$('resourceSearch');
  const rows = h.$('searchResults');
  let writes = 0, markup = '';
  Object.defineProperty(rows, 'innerHTML', {
    set(value) { writes++; markup = value; }, get() { return markup; },
  });
  const search = query => { input.value = query; input.handlers.get('input')(); };
  h.setDesk({ applications: [{ id: 'one', name: 'Synthetic Site', aliases: ['rare'] }] });
  search('rare');
  assert.match(markup, /Synthetic Site/u);
  search(' rare ');
  assert.equal(writes, 1);
  h.setDesk({ applications: [{ id: 'two', name: 'Current Site', aliases: ['rare'] }] });
  h.feature.render();
  assert.match(markup, /Current Site/u);
  h.feature.clearSearch();
  search('rare');
  assert.equal(h.feature.isSearching(), true);
  assert.equal(input.value, 'rare');
});
