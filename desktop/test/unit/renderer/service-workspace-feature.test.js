'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { create } = require('../../../renderer/features/service-workspace/index.mjs');
const { harness } = require('./service-workspace-fixture.cjs');

test('service workspace owns each listener once and terminal disposal permits a fresh owner', () => {
  const h = harness(create, {}, { start: false });
  assert.equal(h.listenerCount(), 0);
  assert.equal(h.feature.start(), true);
  const count = h.listenerCount();
  assert.ok(count >= 15);
  assert.equal(h.feature.start(), false);
  assert.equal(h.listenerCount(), count);
  assert.equal(h.feature.dispose(), true);
  assert.equal(h.feature.dispose(), false);
  assert.equal(h.feature.start(), false);
  assert.equal(h.listenerCount(), 0);
  const replacement = create(h.options);
  assert.equal(replacement.start(), true);
  assert.equal(h.listenerCount(), count);
  h.$('createCategory').dispatch('click');
  assert.deepEqual(h.calls, [['create']]);
  replacement.dispose();
  assert.equal(h.listenerCount(), 0);
});

test('disposal clears only owned search/catalog state without scrolling or stealing focus', () => {
  const h = harness(create);
  h.$('resourceSearch').value = 'synthetic query'; h.$('resourceSearch').dispatch('input');
  h.openCatalog();
  h.$('servicePersonalView').innerHTML = 'separately owned card board';
  h.content.scrollTop = 87;
  const external = h.element('unrelated'); external.focus();
  h.feature.dispose();
  assert.equal(h.$('resourceSearch').value, '');
  assert.equal(h.$('searchResults').innerHTML, '');
  assert.equal(h.$('searchMeta').textContent, '');
  assert.equal(h.$('officialMainDeck').innerHTML, '');
  assert.equal(h.$('officialCatalogList').innerHTML, '');
  assert.equal(h.$('officialCatalogDialog').open, false);
  assert.equal(h.$('serviceSearchView').hidden, true);
  assert.equal(h.feature.isSearching(), false);
  assert.equal(h.content.scrollTop, 87);
  assert.equal(h.doc.activeElement, external);
  assert.equal(h.$('servicePersonalView').innerHTML, 'separately owned card board');
});

test('captured events and public commands from a retired owner cannot alter a replacement view', () => {
  const h = harness(create);
  const input = h.$('resourceSearch'), staleInput = input.handlers.get('input');
  const staleCreate = h.$('createCategory').handlers.get('click');
  const staleClose = h.$('officialCatalogDialog').handlers.get('close');
  h.feature.dispose();
  const replacement = create(h.options); replacement.start(); replacement.setTab('personal', { focus: false });
  input.value = 'replacement'; input.dispatch('input'); input.focus();
  const markup = h.$('searchResults').innerHTML;
  staleInput(); staleCreate(); staleClose();
  h.feature.render(); h.feature.clearSearch(); h.feature.setTab('official'); h.feature.focusSearch();
  assert.equal(replacement.activeTab(), 'personal');
  assert.equal(replacement.isSearching(), true);
  assert.equal(input.value, 'replacement');
  assert.equal(h.$('searchResults').innerHTML, markup);
  assert.equal(h.doc.activeElement, input);
  assert.deepEqual(h.calls, []);
  replacement.dispose();
});

test('a queued close event cannot clear the newly reopened catalog selection', () => {
  const h = harness(create);
  h.setDesk({ applications: [{ id: 'app', name: 'Application' }], serviceItems: [{ id: 'service', name: 'Service' }] });
  h.openCatalog('apps');
  h.$('closeOfficialCatalog').dispatch('click');
  h.openCatalog('desk');
  h.$('officialCatalogDialog').dispatch('close');
  h.setDesk({ applications: [], serviceItems: [{ id: 'latest-service', name: 'Current Service' }] });
  h.feature.render();
  assert.equal(h.$('officialCatalogDialog').open, true);
  assert.match(h.$('officialCatalogList').innerHTML, /Current Service/u);
});

test('disposal cancels owned catalog motion without touching preexisting animations', () => {
  let ownedCancelled = 0, externalCancelled = 0;
  const owned = { cancel() { ownedCancelled++; } };
  const external = { cancel() { externalCancelled++; } };
  const h = harness(create, { animateSwitch(container) { container.animations.push(owned); return new Promise(() => {}); } });
  h.$('officialCatalogDialog').animations.push(external);
  h.openCatalog();
  h.feature.dispose();
  assert.equal(ownedCancelled, 1);
  assert.equal(externalCancelled, 0);
});

test('cleanup continues after a native close or animation cancellation fails', () => {
  const h = harness(create, { animateSwitch(container) {
    container.animations.push({ cancel() { throw new Error('synthetic cancellation failure'); } });
    return new Promise(() => {});
  } });
  h.openCatalog();
  h.$('officialCatalogDialog').close = () => { throw new Error('synthetic close failure'); };
  assert.doesNotThrow(() => h.feature.dispose());
  assert.equal(h.listenerCount(), 0);
  assert.equal(h.$('officialCatalogList').innerHTML, '');
  assert.equal(h.$('resourceSearch').value, '');
  assert.equal(h.feature.start(), false);
});

test('disposal before start is terminal and installs no events', () => {
  const h = harness(create, {}, { start: false });
  assert.equal(h.feature.dispose(), true);
  assert.equal(h.feature.start(), false);
  assert.equal(h.listenerCount(), 0);
  h.feature.render(); h.feature.setTab('personal'); h.feature.focusSearch();
  assert.equal(h.doc.activeElement, null);
});
