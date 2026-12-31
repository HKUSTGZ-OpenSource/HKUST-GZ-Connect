'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { create: addWebsite } = require('../../../renderer/features/add-website-dialog/index.mjs');
const { create: favorite } = require('../../../renderer/features/official-favorites/index.mjs');
const { create: category } = require('../../../renderer/features/category-dialog/index.mjs');
const tick = () => new Promise(resolve => setImmediate(resolve));

const { fixture } = require('./fixtures/resource-dialogs');

for (const kind of ['addWebsite', 'favorite', 'category']) {
  test(`${kind}: production construction requires explicit context and publication providers`, () => {
    const h = fixture(kind); h.owner.dispose();
    for (const capability of ['getContext', 'capturePublication', 'publishResult', ...(kind === 'addWebsite' ? ['publishRead'] : [])]) {
      const missing = { ...h.options }; delete missing[capability];
      assert.throws(() => ({ addWebsite, favorite, category })[kind](missing), /(?:dependencies|capabilities).*incomplete/u);
    }
  });

  test(`${kind}: an old context save cannot replace the new directory or issue a follow-up action`, async () => {
    const h = fixture(kind); h.open(); await h.submit(); assert.equal(h.pending.length, 1);
    h.changeContext(); h.node(h.ids[3]).value = 'Replacement draft'; h.node(h.ids[2]).disabled = true;
    h.pending[0].resolve({ ok: true, resource: { id: 'old-context-site' }, resources: [{ id: 'old-context-site' }], groups: [{ id: 'old-context-group' }] });
    await tick(); await tick();
    assert.deepEqual(h.resources, [{ id: 'new-context-site' }]); assert.deepEqual(h.groups, [{ id: 'new-context-group' }]);
    assert.equal(h.calls.length, 1); assert.deepEqual(h.toasts, []);
    assert.equal(h.node(h.ids[3]).value, 'Replacement draft'); assert.equal(h.node(h.ids[2]).disabled, true);
    h.owner.dispose();
  });

  test(`${kind}: context retirement clears its own draft and a late reply cannot unlock the next save`, async () => {
    const h = fixture(kind); h.open(); await h.submit();
    h.changeContext(); assert.equal(h.owner.resetContext(), true);
    assert.equal(h.node(h.ids[0]).open, false); assert.equal(h.node(h.ids[3]).value, '');
    h.open(); await h.submit(); assert.equal(h.pending.length, 2);
    h.pending[0].resolve({ ok: false, error: 'Retired failure' }); await tick();
    assert.equal(h.node(h.ids[0]).open, true); assert.equal(h.node(h.ids[2]).disabled, true);
    assert.equal(h.node(h.ids[3]).value, 'Synthetic draft'); assert.deepEqual(h.toasts, []);
    h.pending[1].resolve({ ok: false, error: 'Current failure' }); await tick();
    assert.equal(h.node(h.ids[2]).disabled, false);
    h.owner.dispose(); assert.equal(h.owner.resetContext(), false);
  });
}

test('add website preview captures its context before awaiting routing presentation', async () => {
  const h = fixture('addWebsite'), pending = Promise.withResolvers();
  h.options.api.previewRoutingTarget = () => pending.promise;
  h.open(); const work = h.owner.preview(); h.changeContext();
  h.node('addWebsitePreview').textContent = 'Replacement preview';
  pending.resolve({ ok: true, target: { host: 'old.example.edu' }, resolution: { route: 'campus' } }); await work;
  assert.equal(h.node('addWebsitePreview').textContent, 'Replacement preview'); h.owner.dispose();
});

test('category focus queued after a successful save cannot target a later context', async () => {
  const h = fixture('category'); h.open(); await h.submit();
  h.pending[0].resolve({ ok: true, groups: [{ id: 'saved-group', name: 'Synthetic draft' }] }); await tick();
  assert.equal(h.frames.size, 1); const focus = [...h.frames.values()][0]; h.changeContext(); focus();
  assert.equal(h.calls.some(([name]) => name === 'focus'), false); h.owner.dispose();
});
